import { expect, mock, test } from 'claude-code/testing'

// The engine beneath the mod, answered from memory: one chat (session S), a bridge that has (or has not) a
// delivery for it, and a prompt box that takes (or refuses) the prompt. No file system, no process, no network.
const S = '11111111-aaaa-4bbb-8ccc-000000000001'
type World = { waiting: boolean; registered: boolean; delivery: { id: number; text: string } | null; drop?: string; holdSubmit?: boolean }

function engine(on: Parameters<Parameters<typeof test>[1]>[1], w: World) {
  const runs: string[][] = []
  const prompts: { text: string; asUser?: boolean }[] = []
  let release: (() => void) | null = null
  on('session.start', (_$, e) => ({ cwd: e.cwd }))                  // the engine's own start, beneath the mod
  on('session.id', () => ({ value: S }))
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/Users/t' : undefined }))
  on('fs.read', () => { throw new Error('no local.json') })
  on('fs.exists', (_$, e) => ({ value: w.waiting && e.path === `/Users/t/.local/state/computer-mcp/remote/inbox/${S}` }))
  on('process.run', (_$, e) => {
    const args = e.argv.slice(3)                                     // /usr/bin/env node <hook> ...
    runs.push(args)
    let out: object = args[0] === 'mod-validate' || args[0] === 'mod-enter' ? { ok: true } : {}   // review B11 F2: the dispatch check is mod-enter
    if (args[0] === 'mod-poll') {
      out = { registered: w.registered, delivery: args.includes('--beat-only') ? null : w.delivery }
      if (!args.includes('--beat-only')) { w.delivery = null; w.waiting = false }
    }
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '' } }
  })
  on('prompt.submit', async (_$, e) => {
    prompts.push({ text: e.text, asUser: e.origin?.kind === 'plugin' ? e.origin.asUser : undefined })
    if (w.holdSubmit) await new Promise<void>(r => { release = r })
    return w.drop ? { drop: w.drop } : { text: e.text }
  })
  return { runs, prompts, finishSubmit: () => release?.() }
}

const delivery = { id: 7, text: 'Instruction from ejeren, approved in ChatGPT (Computer MCP bridge, delivery #7):\n\nKør testene.' }

test('an approved instruction enters the idle chat as the owner\'s own prompt, and is confirmed', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const x = engine(on, { waiting: true, registered: true, delivery })
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await clock.settle()
  expect(x.prompts).toEqual([{ text: delivery.text, asUser: true }])
  expect(x.runs.map(r => r[0])).toEqual(['mod-poll', 'mod-validate', 'mod-enter', 'mod-done'])
  expect(x.runs.at(-1)).toEqual(['mod-done', '7'])
})

test('a prompt the chat refuses goes back to the bridge, not lost', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const x = engine(on, { waiting: true, registered: true, delivery, drop: 'a Stop stands' })
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await clock.settle()
  expect(x.runs.at(-1)).toEqual(['mod-drop', '7', 'a Stop stands'])
})

test('a -p run (no window) never polls, never submits', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const x = engine(on, { waiting: true, registered: true, delivery })
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await clock.advance(60_000)
  expect(x.runs).toEqual([])
  expect(x.prompts).toEqual([])
})

test('cheap while nothing happens: a file check every 2 s, a beat every 30 s', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const x = engine(on, { waiting: false, registered: true, delivery: null })
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await clock.settle()
  expect(x.runs.length).toBe(1)                                       // the first beat
  await clock.advance(28_000)
  expect(x.runs.length).toBe(1)                                       // 14 file checks, no process
  await clock.advance(2_000)
  expect(x.runs.length).toBe(2)                                       // the next beat at 30 s
})

test('a chat that is not registered beats only every 5 minutes', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const x = engine(on, { waiting: false, registered: false, delivery: null })
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await clock.settle()
  await clock.advance(240_000)
  expect(x.runs.length).toBe(1)
  await clock.advance(60_000)
  expect(x.runs.length).toBe(2)
})

test('while a prompt waits for the turn to end, the mod beats but never takes a second delivery', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const w: World = { waiting: true, registered: true, delivery, holdSubmit: true }
  const x = engine(on, w)
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await clock.settle()
  w.waiting = true; w.delivery = { id: 8, text: 'a second one' }      // another instruction arrives meanwhile
  await clock.advance(31_000)
  expect(x.prompts.length).toBe(1)
  expect(x.runs.filter(r => r[0] === 'mod-poll' && !r.includes('--beat-only')).length).toBe(1)
  expect(x.runs.some(r => r.includes('--beat-only'))).toBe(true)
  x.finishSubmit(); await clock.settle()
  expect(x.runs.some(r => r[0] === 'mod-done' && r[1] === '7')).toBe(true)
  await clock.advance(2_000)                                           // now the second one is taken
  expect(x.prompts.map(p => p.text)).toEqual([delivery.text, 'a second one'])
})

// ---------- 8/11: the postbud wakes an idle chat that has no mod (only where local.json says so) ----------
function postbudEngine(on: Parameters<Parameters<typeof test>[1]>[1], localJson: object | null, wake: { delivery: number; sessionId: string }[], delivered = true, extra: { resume?: object[]; stop?: object[]; claimOk?: boolean; claude?: string; openOk?: boolean } = {}) {
  const runs: string[][] = [], sends: { to: unknown; text: string }[] = []
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'postbud-session' }))
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/Users/t' : undefined }))
  on('fs.read', () => { if (!localJson) throw new Error('none'); return { value: JSON.stringify(localJson) } })
  on('fs.exists', () => ({ value: false }))
  on('process.run', (_$, e) => {
    const args = e.argv.includes('/hook.js') ? e.argv.slice(e.argv.indexOf('/hook.js') + 1) : [...e.argv]
    runs.push(args)
    const out = args[0] === 'postbud-poll' ? { ...(extra.claude ? { claude: extra.claude } : {}), wake, resume: extra.resume ?? [], stop: extra.stop ?? [] } : args[0] === 'mod-poll' ? { registered: false } : args[0] === 'postbud-claim' ? { ok: extra.claimOk ?? true } : args[0] === 'postbud-claim-open' ? { ok: extra.openOk ?? true } : { ok: true }
    if (args[0] === 'postbud-poll') { wake = []; extra.resume = []; extra.stop = [] }
    return { value: { exitCode: 0, stdout: JSON.stringify(out), stderr: '' } }
  })
  on('session.send', (_$, e) => { sends.push({ to: e.to, text: e.text }); return delivered ? { isDelivered: true } : { isDelivered: false, reason: 'nobody by that name' } })
  return { runs, sends }
}

test('postbud: wakes the idle chat with a short message (never the instruction itself) and reports it', async ($, on) => {
  const clock = mock.clock(on, { now: 2_000_000 })
  const x = postbudEngine(on, { postbud: true, postbudCwd: '/postbud', hook: '/hook.js', node: '/node' }, [{ delivery: 52, sessionId: 'fe961a3b-0000' }])
  await $.session.start({ cwd: '/postbud', surface: 'vscode', isInteractive: true })
  await clock.advance(5_000)
  expect(x.sends.length).toBe(1)
  expect(/levering #52/.test(x.sends[0].text)).toBe(true)
  expect(x.runs.some(r => r[0] === 'postbud-woke' && r[1] === '52' && r[2] === 'ok')).toBe(true)
  await clock.advance(10_000)
  expect(x.sends.length).toBe(1)                                        // nothing more to wake: no repeats
})

test('postbud: claims the wake first - a delivery someone else took a moment ago is not woken (test #82)', async ($, on) => {
  const clock = mock.clock(on, { now: 2_000_000 })
  const x = postbudEngine(on, { postbud: true, postbudCwd: '/postbud', hook: '/hook.js', node: '/node' }, [{ delivery: 90, sessionId: '642ce699-0000' }], true, { claimOk: false })
  await $.session.start({ cwd: '/postbud', surface: 'vscode', isInteractive: true })
  await clock.advance(5_000)
  expect(x.runs.some(r => r[0] === 'postbud-claim' && r[1] === '90')).toBe(true)
  expect(x.sends.length).toBe(0)
  expect(x.runs.some(r => r[0] === 'postbud-woke')).toBe(false)
})

test('postbud: the wake message never tells the chat to carry out an order on its own', async ($, on) => {
  const clock = mock.clock(on, { now: 2_000_000 })
  const x = postbudEngine(on, { postbud: true, postbudCwd: '/postbud', hook: '/hook.js', node: '/node' }, [{ delivery: 52, sessionId: 'fe961a3b-0000' }])
  await $.session.start({ cwd: '/postbud', surface: 'vscode', isInteractive: true })
  await clock.advance(5_000)
  expect(x.sends.length).toBe(1)
  expect(/Den følger med denne besked - udfør den/.test(x.sends[0].text)).toBe(false)
  expect(/Står den der ikke, så gør intet/.test(x.sends[0].text)).toBe(true)
  expect(/^Computer MCP: [^\n]{0,80}levering #52/.test(x.sends[0].text)).toBe(true)
})

test('postbud: reopens a closed chat with the Claude Code the bridge names, not a stale path from local.json (8/11: the IDE updated and removed the old one)', async ($, on) => {
  const clock = mock.clock(on, { now: 2_000_000 })
  const x = postbudEngine(on, { postbud: true, postbudCwd: '/postbud', hook: '/hook.js', node: '/node', claude: '/gone/2.1.318/claude' }, [], true, { resume: [{ delivery: 5, sessionId: 'c1c1-0000', cwd: '/proj' }], claude: '/ide/2.1.319/claude' })
  await $.session.start({ cwd: '/postbud', surface: 'vscode', isInteractive: true })
  await clock.advance(5_000)
  expect(x.runs.some(r => r[0] === 'postbud-resume' && r[1] === 'c1c1-0000')).toBe(true)
  expect(x.runs.some(r => r[0] === '/gone/2.1.318/claude')).toBe(false)
})

test('postbud: a wake that is not delivered is reported as such', async ($, on) => {
  const clock = mock.clock(on, { now: 2_000_000 })
  const x = postbudEngine(on, { postbud: true, postbudCwd: '/postbud', hook: '/hook.js', node: '/node' }, [{ delivery: 7, sessionId: 'gone' }], false)
  await $.session.start({ cwd: '/postbud', surface: 'vscode', isInteractive: true })
  await clock.advance(5_000)
  expect(x.runs.some(r => r[0] === 'postbud-woke' && r[1] === '7' && r[2] === 'no' && /nobody/.test(r[3] ?? ''))).toBe(true)
})

test('postbud: an ordinary chat (no "postbud" in local.json) never wakes anyone', async ($, on) => {
  const clock = mock.clock(on, { now: 2_000_000 })
  const x = postbudEngine(on, null, [{ delivery: 52, sessionId: 'fe961a3b-0000' }])
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  await clock.advance(30_000)
  expect(x.sends.length).toBe(0)
  expect(x.runs.some(r => r[0] === 'postbud-poll')).toBe(false)
})

test('postbud: the same mod in another session (another folder) is never a postbud - plugin folders are shared between background sessions', async ($, on) => {
  const clock = mock.clock(on, { now: 2_000_000 })
  const x = postbudEngine(on, { postbud: true, postbudCwd: '/postbud', hook: '/hook.js', node: '/node' }, [{ delivery: 52, sessionId: 'fe961a3b-0000' }])
  await $.session.start({ cwd: '/somewhere/else', surface: 'vscode', isInteractive: true })
  await clock.advance(30_000)
  expect(x.sends.length).toBe(0)
  expect(x.runs.some(r => r[0] === 'postbud-poll')).toBe(false)
})

test('postbud: a CLOSED chat is continued in the background under the same id, and closed again when done', async ($, on) => {
  const clock = mock.clock(on, { now: 2_000_000 })
  const x = postbudEngine(on, { postbud: true, postbudCwd: '/postbud', resumeClosed: true, claude: '/claude', hook: '/hook.js', node: '/node' }, [], true,
    { resume: [{ delivery: 3, sessionId: 'closed-session', cwd: '/proj/closed' }], stop: [{ sessionId: 'done-session', id: 'ab12' }] })
  await $.session.start({ cwd: '/postbud', surface: 'vscode', isInteractive: true })
  await clock.advance(5_000)
  expect(x.runs.some(r => r[0] === 'postbud-resume' && r[1] === 'closed-session')).toBe(true)   // in its OWN folder (8/11 live)
  expect(x.runs.some(r => r[0] === 'postbud-cleanup')).toBe(true)
  expect(x.runs.some(r => r[0] === '/claude')).toBe(false)
  expect(x.runs.some(r => r[0] === 'postbud-cleanup')).toBe(true)
})

test('postbud (review 8/11 #5): a closed chat that a visible reopen already claimed is NOT continued in the background', async ($, on) => {
  const clock = mock.clock(on, { now: 2_000_000 })
  const x = postbudEngine(on, { postbud: true, postbudCwd: '/postbud', resumeClosed: true, claude: '/claude', hook: '/hook.js', node: '/node' }, [], true,
    { resume: [{ delivery: 3, sessionId: 'claimed-session', cwd: '/proj' }], openOk: false })
  await $.session.start({ cwd: '/postbud', surface: 'vscode', isInteractive: true })
  await clock.advance(5_000)
  expect(x.runs.some(r => r[0] === 'postbud-resume' && r[1] === 'claimed-session')).toBe(true)
  expect(x.runs.some(r => r.join(' ').includes('--resume claimed-session'))).toBe(false)
  expect(x.runs.some(r => r[0] === 'postbud-resumed')).toBe(false)
})

test('postbud (8/11 live): a closed chat whose folder is not known is NOT resumed (never in the postbud\'s own folder)', async ($, on) => {
  const clock = mock.clock(on, { now: 2_000_000 })
  const x = postbudEngine(on, { postbud: true, postbudCwd: '/postbud', resumeClosed: true, claude: '/claude', hook: '/hook.js', node: '/node' }, [], true,
    { resume: [{ delivery: 3, sessionId: 'no-folder-session' }] })
  await $.session.start({ cwd: '/postbud', surface: 'vscode', isInteractive: true })
  await clock.advance(5_000)
  expect(x.runs.some(r => r.join(' ').includes('no-folder-session'))).toBe(false)
})
