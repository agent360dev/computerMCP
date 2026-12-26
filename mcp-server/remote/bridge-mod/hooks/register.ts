import type { Register } from 'claude-code'

// Computer MCP bridge mod (8/11). Runs INSIDE a visible Claude Code chat. When the owner has approved an instruction
// for this chat in ChatGPT, this chat's own engine submits it as the owner's prompt ($.prompt.submit, asUser): the same
// window, the same session id, no second process and no model call to deliver it. Idle chat: it starts at once.
// Working chat: Claude Code queues it and it starts when the current turn ends (a plugin's prompt runs once idle).
//
// The bridge (bridge-hook.js, next to this folder) decides: it claims atomically, so a delivery enters once; it
// answers nothing for a chat that is not registered, and nothing for a hidden run (CMCP_HIDDEN_RUN, sdk-cli).
// Cheap when nothing happens: one file check every 2 s; a beat to the bridge every 30 s (5 min when not registered).

const CHECK_MS = 2_000
const BEAT_MS = 30_000
const IDLE_BEAT_MS = 300_000

type Local = { remoteDir?: string; hook?: string; node?: string; postbud?: boolean; postbudCwd?: string; postbudOnly?: string; resumeClosed?: boolean; claude?: string }
type Wake = { delivery: number; sessionId: string; label?: string | null; cwd?: string; text?: string }
type Stop = { sessionId: string; id: string | null }
type Poll = { registered?: boolean; hidden?: boolean; delivery?: { id: number; text: string; returned?: boolean; returns?: number } | null; drop?: number }

type Check = 'ok' | 'revoked' | 'unknown'
const ALREADY = 'Computer MCP hand-off already entered in this chat'
// Delta review M1 (cf1b83a): how often the mod lifts its own «already entered» mark for one delivery the bridge gave back
// (`returned`). The bridge counts an API error that is no limit and gives up after 3; past this cap the mod lets it go (mod-drop:
// the bridge counts that too) - never round and round, whatever a bridge says. Runde 5 (mini-check M1): the count is the bridge's
// (`returns`, kept in the queue), so a restarted chat process (Claude Code restarted, the IDE reloaded) does not start over; this
// process's own count can only raise it
const RETURN_CAP = 3

export const register: Register = (on) => {
  let validate: ((id: string) => Promise<Check>) | undefined
  // review B11 F2/F4: the dispatch check - the bridge lets a delivery in ONCE (mod-enter) and from then on never gives it back
  let enter: ((id: string) => Promise<Check | 'entered'>) | undefined
  // Hand-overs this mod held back itself because Remote could not be checked: they never entered, so they are given back
  // with their yes intact (mod-return) - never dropped, which would burn the yes for good (review N1).
  const held = new Set<string>()
  // K2 (RC4): a delivery that already went in through this chat process never goes in a second time - also when a prompt the mod
  // let go of (it waited in Claude Code's queue for good) leaves that queue after the same delivery was handed to this mod again
  const entered = new Set<string>()
  const lifted = new Map<string, number>()
  // Runs when a queued prompt is dispatched, not only when it is enqueued.
  // Review B11 F4: the id is marked BEFORE anything is awaited - two copies dispatched at the same moment cannot both pass the
  // check while the first one waits for the bridge; a copy that turns out not to go in takes its mark back.
  on('prompt.submit', async ($, e, next) => {
    // the bridge's label counts on a line that is not quoted (the same rule as handoverId in handover.js, which a mod cannot
    // import): a label on a «> » line is the text of an instruction - of a new chat's first prompt, say - never a hand-over
    const id = /Computer MCP bridge, delivery #(\d+)/.exec(String(e.text || '').split(/\r\n|\r|\n/).filter(l => !l.startsWith('> ')).join('\n'))?.[1]
    if (id) {
      if (entered.has(id)) return { drop: ALREADY }
      entered.add(id)
      const v = enter ? await enter(id) : 'revoked'
      if (v === 'entered') return { drop: ALREADY }                  // another copy went in (also in another process): keep the mark
      if (v !== 'ok') entered.delete(id)
      if (v === 'unknown') { held.add(id); return { drop: 'Computer MCP hand-off held: Remote could not be checked' } }
      if (v !== 'ok') return { drop: 'Computer MCP hand-off revoked' }
    }
    return next(e)
  })
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (!e.isInteractive) return started                                  // a -p run or a host without a window: never
    const sid = await $.session.id()
    let local: Local = {}
    try { local = JSON.parse(String(await $.fs.read(`${$.plugin.root}/local.json`))) as Local } catch { /* none: defaults */ }
    const home = (await $.env.get('HOME')) ?? ''
    const dir = local.remoteDir ?? (await $.env.get('CMCP_REMOTE_DIR')) ?? `${home}/.local/state/computer-mcp/remote`
    const hook = local.hook ?? `${$.plugin.root}/../bridge-hook.js`
    const argv0 = local.node ? [local.node] : ['/usr/bin/env', 'node']   // env execs node: its parent is this chat's process
    const bridge = async (args: string[]): Promise<Poll> => {
      const r = await $.process.run([...argv0, hook, ...args], { env: { CMCP_REMOTE_DIR: dir }, timeoutMs: 20_000 })
      try { return r.exitCode === 0 ? (JSON.parse(r.stdout || '{}') as Poll) : {} } catch { return {} }
    }
    enter = async (id) => {
      try {
        const out = (await bridge(['mod-enter', id])) as { ok?: boolean; revoked?: boolean; entered?: boolean }
        return out.ok === true ? 'ok' : out.entered === true ? 'entered' : out.revoked === true ? 'revoked' : 'unknown'
      } catch { return 'unknown' }
    }
    // Only an explicit answer counts: ok, or revoked. No answer, a failed run or a late gateway is 'unknown'.
    validate = async (id) => {
      try {
        const out = (await bridge(['mod-validate', id])) as { ok?: boolean; revoked?: boolean }
        return out.ok === true ? 'ok' : out.revoked === true ? 'revoked' : 'unknown'
      } catch { return 'unknown' }
    }
    let lastBeat = 0
    let beatEvery = BEAT_MS
    let checking = false
    let delivering = false
    // K2 (RC4, DIAGNOSE-722 T9a): the prompt this mod waits for (its delivery id) and which hand-over that is (gen). A prompt that
    // never leaves Claude Code's queue no longer keeps the mod «delivering» for good (#578: a day of beat-only polls): each
    // beat names it (--holding), and when the bridge says it has given it back (drop), the mod lets go and polls normally again.
    // A late answer from that old submit then changes nothing here (its gen is gone; mod-done/mod-drop are checked by the bridge).
    let holding: string | null = null
    let gen = 0
    const giveBack = new Set<string>()          // a mod-return that did not get its answer yet: tried again at each check
    const giveBackNow = async (id: string) => {
      try { if (((await bridge(['mod-return', id])) as { ok?: boolean }).ok !== undefined) { giveBack.delete(id); return } } catch { /* next check */ }
      giveBack.add(id)
    }

    const deliver = async (d: { id: number; text: string; returned?: boolean; returns?: number }) => {
      delivering = true
      const id = String(d.id), mine = ++gen
      holding = id
      // delta review N4: it entered here before, but the chat's turn ended on an API error before the chat answered, and the bridge
      // gave it back (it never ran) - this new hand-over may go in; the bridge's mod-enter still lets it in only once
      try {
        if (d.returned === true) {
          // how often it has been given back so far: the bridge's count (it survives a restart); this process's own can only raise it
          const n = Math.max((lifted.get(id) ?? 0) + 1, Number(d.returns) || 0)
          if (n > RETURN_CAP) { await bridge(['mod-drop', id, `given back ${n} times after an API error - not let in again by this chat`]); return }
          lifted.set(id, n)
          entered.delete(id)
        }
        const v = await validate!(id)
        if (v === 'unknown') { await giveBackNow(id); return }
        if (v !== 'ok') { await bridge(['mod-drop', id, 'Computer MCP hand-off revoked']); return }
        let res: { drop?: unknown }
        try { res = await $.prompt.submit({ text: d.text, asUser: true }) }
        catch (err) { if (gen === mine) await bridge(['mod-drop', id, `submit failed: ${Array.from(String(err)).slice(0, 200).join('')}`]); return }
        // a submit the mod already let go of (K2): its drop is not reported - the bridge gave that hand-over back, and a newer one
        // may hold the same delivery now. A prompt that DID go in late is still confirmed (never left to run a second time).
        // review B11 F2: a copy dropped because the delivery already went in is no drop at all - the delivery RAN (through the other
        // copy). It is reported done, never mod-drop (which reached the bridge before the other copy's mod-done and gave back an
        // order that had run, until it failed with «a new request is needed»)
        if (res.drop === ALREADY) { for (let i = 0; i < 3; i++) if (((await bridge(['mod-done', id])) as { delivery?: unknown }).delivery !== undefined) break }
        else if (typeof res.drop === 'string') { if (gen === mine) await (held.has(id) ? giveBackNow(id) : bridge(['mod-drop', id, res.drop])) }
        else for (let i = 0; i < 3; i++) if (((await bridge(['mod-done', id])) as { delivery?: unknown }).delivery !== undefined) break
      } catch { /* a bridge call failed after the prompt went in: never given back (it may have run) */ } finally { if (gen === mine) { held.delete(id); delivering = false; holding = null } }
    }

    const check = async () => {
      if (checking) return
      checking = true
      try {
        for (const id of [...giveBack]) await giveBackNow(id)
        const now = await $.clock.now()
        const beat = now - lastBeat >= beatEvery
        const waiting = !delivering && (await $.fs.exists(`${dir}/inbox/${sid}`))
        if (!beat && !waiting) return
        lastBeat = now
        const out = await bridge(delivering ? ['mod-poll', sid, '--beat-only', ...(holding ? ['--holding', holding] : [])] : ['mod-poll', sid])
        if (out.hidden) return
        beatEvery = out.registered ? BEAT_MS : IDLE_BEAT_MS
        // the bridge gave the held prompt back (or it is no longer ours): let go of it - the next check polls normally
        if (delivering && holding && out.drop !== undefined && String(out.drop) === holding) { gen++; held.delete(holding); holding = null; delivering = false; lastBeat = 0 }
        if (out.delivery) void deliver(out.delivery)                      // not awaited: beats go on while it waits its turn
      } catch { /* the next check tries again */ } finally { checking = false }
    }

    // The postbud (8/11), only where local.json says "postbud": true - one session, no model calls: it wakes an idle
    // registered chat that has no mod of its own with a short peer message (Claude Code's own session.send). That
    // chat's prompt hook then takes the approved instruction into its own session, once.
    let wakeBusy = false
    const wake = async () => {
      if (wakeBusy) return
      wakeBusy = true
      try {
        const r = await $.process.run([...argv0, hook, 'postbud-poll', ...(local.postbudOnly ? ['--only', local.postbudOnly] : []), ...(local.resumeClosed ? ['--resume-closed'] : [])], { env: { CMCP_REMOTE_DIR: dir }, timeoutMs: 30_000 })
        const out = r.exitCode === 0 ? (JSON.parse(r.stdout || '{}') as { claude?: string; wake?: Wake[]; resume?: Wake[]; stop?: Stop[] }) : {}
        // A CLOSED chat: continue it in the background under the same id (same history); the next round wakes it.
        const claude = out.claude ?? local.claude ?? 'claude'   // the bridge names the newest Claude Code each round (8/11: a fixed path broke on an update)
        for (const c of out.resume ?? []) {
          // in the chat's OWN folder (8/11 live: resumed from here it ran in the postbud's folder); no folder, no resume - and no claim
          if (!c.cwd) continue
          // review 8/11 #5: ONE claim on reopening it - a visible reopen in the IDE that came first means: do nothing
          await bridge(['postbud-resume', c.sessionId])
        }
        // Cleanup is verified against durable ownership in the bridge, even
        // if the poll result was cached or a replacement chat has opened.
        await bridge(['postbud-cleanup'])
        for (const w of out.wake ?? []) {
          // 8/11 (test #82): claim the wake atomically first - a mod or hook that took the instruction a moment ago means no wake
          const claim = (await bridge(['postbud-claim', String(w.delivery)])) as unknown as { ok?: boolean }
          if (claim.ok !== true) continue
          // #1199 D1: the bridge words the wake in the chosen language (bridge-hook.js wakeLine); without it, the Danish line as before
          const text = typeof w.text === 'string' && w.text.startsWith(`Computer MCP: `) && w.text.includes(`delivery #${w.delivery}»`) && w.text.length <= 600 ? w.text
            : `Computer MCP: levering #${w.delivery} (godkendt i ChatGPT) venter på denne chat. Udfør kun den instruktion, der står i en blok med «Computer MCP bridge, delivery #${w.delivery}» i denne tur. Står den der ikke, så gør intet.`
          const sent = await $.session.send({ to: { sessionId: w.sessionId }, text })
          const ok = sent.isDelivered === true
          await bridge(['postbud-woke', String(w.delivery), ok ? 'ok' : 'no', ok ? '' : String((sent as { reason?: string }).reason ?? '')])
        }
      } catch { /* the next round tries again */ } finally { wakeBusy = false }
    }
    // Measured 8/11: background sessions share plugin folders - a mod given to one with --plugin-dir also loads in the
    // others. So the postbud role is bound to ONE working folder that only the postbud uses; anywhere else this mod is
    // an ordinary one.
    if (local.postbud === true && local.postbudCwd && e.cwd === local.postbudCwd) $.clock.every(5_000, () => { void wake() })

    $.clock.every(CHECK_MS, () => { void check() })
    void check()
    return started
  })
}
