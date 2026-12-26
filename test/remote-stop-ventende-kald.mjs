// R2 F3 (review 8/12): STOP, Remote off and Terminal off could be overtaken by a call that was already waiting. RemoteTools.call's
// gate runs once, when the call arrives; since Claude Code's list is read asynchronously (30/11), bridge_start, bridge_open_visible
// and claude_code_run (resume) wait up to 15 s for it - and then opened a Terminal window, an IDE tab or started a job without asking
// again. task_send waited for the board the same way, and a project chat's board write for displayGuard. Each now asks again right
// before its side effect (tools.js recheckFor), and the job runner refuses after shutdown (jobs.js close).
// The REAL RemoteTools, Jobs, Control (a signed control.json, as the panel writes it) and bridge.js's asynchronous list reader run in
// this process, with a scripted `claude` whose `agents` HOLDS until the test lets it go - so the switch is pressed while the call
// waits, never on a clock. Nothing real is opened or started: the window opener, the IDE opener and the job's program are scripts
// that only write a line (and test/remote-stop-isolation.cjs refuses /usr/bin/open and any other claude).
//   S0-S4  bridge_start          nothing pressed -> the window opener is called (positive control) · STOP · the gateway closing ·
//                                Remote off · Terminal off for this platform -> refused: no chat registered, no .command file, no window
//   R0-R4  claude_code_run       (resume_session_id: it waits for the list) the same -> refused, no job; O1 Terminal off for ANOTHER
//                                platform: this platform's job still starts (the check is per platform, as the gate)
//   V1     bridge_open_visible   STOP while it waits -> refused, the IDE opener is not called
//   T0-T1  task_send             Terminal off while the board answers -> refused, no approval request (T0: one is made)
//   W0-W1  project chat's board write: STOP while displayGuard reads the board -> refused, nothing written (W0: written)
//   J1-J2  Jobs.close(): start() refuses, nothing spawned · the gateway's shutdown closes the runner (gateway.js, read as text)
// Needs mcp-server/node_modules.   TMPDIR="$PWD/.tmp" node --no-warnings test/remote-stop-ventende-kald.mjs
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime, until } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..');
const run = testRuntime('stop-vent-');
const BIN = run.dirs.bin, PROJ = run.dirs.proj, F = join(run.root, 'fake');
mkdirSync(F);
const HOLD = join(F, 'hold'), FAIL = join(F, 'fail'), AGENTS = join(F, 'agents.log'), CALLS = join(F, 'calls.log'), OPENED = join(F, 'opened.log');
// The scripted Claude Code: `agents` waits while <fake>/hold exists (at most 60 s), then fails if <fake>/fail exists, else prints
// live.json. Every other call is a line in calls.log. The job's wrapper (tungt, as on the Mac) writes a line too: that is «started».
writeFileSync(join(BIN, 'claude'), `#!/bin/sh
D=${JSON.stringify(F)}
if [ "$1" = agents ]; then
  echo "start $$" >> "$D/agents.log"
  n=0; while [ -f "$D/hold" ] && [ $n -lt 1200 ]; do sleep 0.05; n=$((n+1)); done
  if [ -f "$D/fail" ]; then echo "end $$" >> "$D/agents.log"; exit 1; fi
  cat "$D/live.json"; echo "end $$" >> "$D/agents.log"; exit 0
fi
echo "claude $*" >> "$D/calls.log"
`, { mode: 0o755 });
// one line per start, whatever the prompt holds (the hand-over spans lines)
writeFileSync(join(BIN, 'tungt'), `#!/bin/sh\n{ printf 'tungt '; printf '%s ' "$@" | tr '\\n' ' '; echo; } >> ${JSON.stringify(CALLS)}\n`, { mode: 0o755 });
const OPENER = join(BIN, 'opener'), IDE = join(BIN, 'ide-opener');
for (const f of [OPENER, IDE]) writeFileSync(f, `#!/bin/sh\necho "$(basename "$0") $*" >> ${JSON.stringify(OPENED)}\n`, { mode: 0o755 });
writeFileSync(join(F, 'live.json'), '[]');
writeFileSync(join(F, 'memory.json'), JSON.stringify({ pressure: 1, availableGB: 8 }));
Object.assign(process.env, { CMCP_TEST_OPEN: OPENER, CMCP_TEST_OPEN_CMD: IDE, CMCP_TEST_TRUST_ALL: '1', CMCP_TEST_START_NO_MOD: '1',
  CMCP_TEST_MEMORY_FILE: join(F, 'memory.json') });

const { Control, PATHS, signPayload } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { RemoteTools } = await import(join(ROOT, 'mcp-server', 'remote', 'tools.js'));
const { Jobs } = await import(join(ROOT, 'mcp-server', 'remote', 'jobs.js'));
const { RefusedError } = await import(join(ROOT, 'mcp-server', 'remote', 'projects.js'));
const { startAgentsReader, stopAgentsReader, readClaudeSessionsNow } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { canonicalize, taskHash } = await import(join(ROOT, 'mcp-server', 'remote', 'tasks.js'));

const fails = [], umaalt = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s*\n\s*/g, ' ⏎ ').slice(0, 300) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const txt = (r) => (r?.content || []).map(c => c.text || '').join('\n');
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);
const heldReads = () => { const l = lines(AGENTS); return l.filter(x => x.startsWith('start')).length - l.filter(x => x.startsWith('end')).length; };
const REFUSED = { stop: /^Refused: STOP was pressed on the Mac \(or Remote is closing\) while this call waited/,
  remote: /^Refused: remote access was switched off on the Mac while this call waited/,
  terminal: /^Refused: Terminal access was switched off on the Mac while this call waited/ };

// ---------- the switches, as the panel writes them (signed control.json) ----------
const key = randomBytes(32), control = new Control({ key });
const CLIENT = 'client-chatgpt', OTHER = 'client-other', CC = 'client-claude-code';
let seq = 0, stopEpoch = 0, remote = true, ends = {}, bump = 0;
const write = () => { writeFileSync(PATHS.control, JSON.stringify(signPayload(key, { v: 1, seq: ++seq, remoteEnabled: remote, terminalUntil: 0,
  terminalByClient: ends, stopEpoch, revokedClients: [], approvals: {} }))); return control.poll(); };
const allOn = () => { remote = true; const u = Date.now() + 3600_000 + (++bump); ends = { [CLIENT]: u, [OTHER]: u, [CC]: u }; write(); };
const PRESS = {
  stop: () => { stopEpoch++; write(); },                                    // the stop alone: Remote and Terminal stay on
  closing: () => tools.rt.jobs.close(),                                     // shutdown (SIGTERM, the panel closed): gateway.js
  remote: () => { remote = false; write(); },
  terminal: () => { const { [CLIENT]: _, ...rest } = ends; ends = rest; write(); },   // this platform only - OTHER keeps it
  otherTerminal: () => { const { [OTHER]: _, ...rest } = ends; ends = rest; write(); },
};

// ---------- RemoteTools with the real job runner ----------
let taskGate = null, boardGate = null, taskAsked = false, boardAsked = false;
const tasks = new Map(), wbWrites = [];
const WB_TOOL = { name: 'whiteboard_update', scope: 'execute', annotations: {}, inputSchema: { type: 'object', properties: { whiteboard: {}, whose: {} } } };
const whiteboard = { dir: F, notInstalled: () => false, listTools: async () => [WB_TOOL],
  find: async (n) => (n === 'whiteboard_update' ? WB_TOOL : null),
  taskGet: async (id) => { taskAsked = true; await taskGate; return { status: 200, json: tasks.get(id) }; },
  call: async (n, args) => {
    if (n === 'board_map') { boardAsked = true; await boardGate; return { content: [{ type: 'text', text: JSON.stringify({ boards: [{ id: args.whiteboard, onDisplay: false, private: true }] }) }] }; }
    wbWrites.push(n); return { content: [{ type: 'text', text: 'ok' }] };
  } };
const tools = new RemoteTools({ control, jobs: new Jobs(), whiteboard, computer: null, version: 'test',
  status: { activity() {}, error() {}, set() {}, s: {} }, projects: { list: () => [], get: () => ({ name: 'proj', path: PROJ }) } });
const AUTH = { clientId: CLIENT, scopes: ['read', 'execute'], extra: { clientName: 'ChatGPT', clientKind: 'chatgpt' } };
const CC_AUTH = { clientId: CC, scopes: ['read', 'execute'], extra: { clientName: 'proj', clientKind: 'claude-code' } };

// A call that waits for Claude Code's list: held, the switch pressed (or not), let go. `held` is false when the call did not wait.
async function whileListing(name, args, auth, press) {
  writeFileSync(HOLD, '');
  const p = tools.call(name, args, auth);
  let settled = false; p.then(() => { settled = true; }, () => { settled = true; });
  const held = !!(await until(() => heldReads() > 0, 30_000)) && !settled;
  press?.();
  rmSync(HOLD, { force: true });
  return { r: await p, held };
}
// claude_code_run reads a list from the last 5 s if there is one: the last read is made a failed one, so it waits for a new read
async function staleList() {
  writeFileSync(FAIL, '');
  for (let i = 0; i < 6 && (await readClaudeSessionsNow()) !== null; i++) { /* a read that began before the flag: once more */ }
  rmSync(FAIL, { force: true });
}
const bridge = tools.bridge();
const sessionsLabelled = (label) => bridge.sessions().filter(s => s.label === label).length;
const commandFile = (id) => join(tmpdir(), `cmcp-chat-${id}.command`);
const openedFor = (id) => lines(OPENED).some(l => l.includes(`cmcp-chat-${id}`));

let exitCode = 1;
try {
  startAgentsReader();
  allOn();
  check('P1 precondition: Remote and Terminal are on for the test platforms', control.remoteEnabled && control.terminalOnFor(CLIENT) && control.terminalOnFor(OTHER), JSON.stringify(ends));

  // ---------- R: claude_code_run with resume_session_id ----------
  const RESUME = 'd4d4d4d4-aaaa-4bbb-8ccc-0000000000d4';
  const ccRun = async (tag, press) => {
    allOn(); tools.rt.jobs = new Jobs();
    await staleList();
    const before = tools.rt.jobs.map.size;
    const { r, held } = await whileListing('claude_code_run', { project: 'proj', prompt: `opgave ${tag}`, resume_session_id: RESUME, wait_seconds: 0 }, AUTH, press);
    return { r, held, jobs: tools.rt.jobs.map.size - before, ran: () => lines(CALLS).some(l => l.startsWith('tungt') && l.includes(`opgave ${tag}`)) };
  };
  { const x = await ccRun('r0');
    const ran = await until(x.ran, 20_000);
    check('R0 claude_code_run (resume) with nothing pressed while it waits: the job starts (the positive control)', x.held && !x.r.isError && x.jobs === 1 && !!ran, `${x.held ? '' : 'did not wait · '}${x.jobs} job(s) · ${txt(x.r).slice(0, 120)}`); }
  for (const [id, what, press, why] of [['R1', 'STOP', PRESS.stop, REFUSED.stop], ['R2', 'the gateway closing (shutdown closes the job runner)', PRESS.closing, REFUSED.stop],
    ['R3', 'Remote off', PRESS.remote, REFUSED.remote], ['R4', 'Terminal off for this platform (another keeps it)', PRESS.terminal, REFUSED.terminal]]) {
    const x = await ccRun(id.toLowerCase(), press);
    if (!x.held) { umaalt.push(`${id}: the call did not wait for the list - the switch was not pressed while it waited`); continue; }
    await new Promise(r => setTimeout(r, 300));   // a started job's wrapper writes its line within this (R0 measures that it does)
    check(`${id} claude_code_run (resume): ${what} while it waits for Claude Code's list - refused, no job started`, x.r.isError && why.test(txt(x.r)) && x.jobs === 0 && !x.ran(),
      `${x.jobs} job(s), program ran: ${x.ran()} · ${txt(x.r).slice(0, 140)}`);
  }
  { const x = await ccRun('o1', PRESS.otherTerminal);
    const ran = await until(x.ran, 20_000);
    check('O1 claude_code_run (resume): Terminal off for ANOTHER platform while it waits - this platform\'s job still starts', x.held && !x.r.isError && x.jobs === 1 && !!ran, txt(x.r).slice(0, 140)); }
  await until(() => !tools.rt.jobs.running().length, 20_000);

  // ---------- S: bridge_start (a new chat in its own Terminal window) ----------
  const start = async (tag, press) => {
    allOn(); tools.rt.jobs = new Jobs();
    const { r, held } = await whileListing('bridge_start', { project: 'proj', prompt: `ny chat ${tag} - skriv en plan`, request_id: `vent-${tag}`, label: `vent-${tag}`, wait_seconds: 3 }, AUTH, press);
    await new Promise(res => setTimeout(res, 300));   // the opener is started without waiting for it: its line comes within this
    return { r, held, registered: sessionsLabelled(`vent-${tag}`), file: existsSync(commandFile(`vent-${tag}`)), opened: openedFor(`vent-${tag}`) };
  };
  for (const [id, what, press, why] of [['S1', 'STOP', PRESS.stop, REFUSED.stop], ['S2', 'the gateway closing (shutdown closes the job runner)', PRESS.closing, REFUSED.stop],
    ['S3', 'Remote off', PRESS.remote, REFUSED.remote], ['S4', 'Terminal off for this platform (another keeps it)', PRESS.terminal, REFUSED.terminal]]) {
    const x = await start(id.toLowerCase(), press);
    if (!x.held) { umaalt.push(`${id}: the call did not wait for the list`); continue; }
    check(`${id} bridge_start: ${what} while it waits for Claude Code's list - refused, no chat registered, no .command file, no window`,
      x.r.isError && why.test(txt(x.r)) && !x.registered && !x.file && !x.opened, `registered ${x.registered}, file ${x.file}, opener called ${x.opened} · ${txt(x.r).slice(0, 140)}`);
  }

  // ---------- V: bridge_open_visible (a closed chat opened in the IDE) ----------
  { allOn(); tools.rt.jobs = new Jobs();
    const SID_V = 'e5e5e5e5-aaaa-4bbb-8ccc-0000000000e5';
    bridge.register({ agent: 'claude', sessionId: SID_V, label: 'lukket chat', waitMinutes: 0 });
    const { r, held } = await whileListing('bridge_open_visible', { session_id: SID_V }, AUTH, PRESS.stop);
    const opened = lines(OPENED).some(l => l.startsWith('ide-opener') && l.includes(SID_V));
    if (!held) umaalt.push('V1: the call did not wait for the list');
    else check('V1 bridge_open_visible: STOP while it waits for Claude Code\'s list - refused, the IDE opener is not called', r.isError && REFUSED.stop.test(txt(r)) && !opened, `opener called ${opened} · ${txt(r).slice(0, 140)}`); }

  // ---------- T: task_send (waits for the board's frozen task) ----------
  const SID_T = 'f6f6f6f6-aaaa-4bbb-8ccc-0000000000f6';
  bridge.register({ agent: 'claude', sessionId: SID_T, label: 'opgavechat', waitMinutes: 0 });
  const taskOf = (n) => { const t = { v: 1, board: 'b_0123456789ab', task_id: `t_00000000010${n}`, title: `Opgave ${n}`, text: 'Lav planen.', target_session: SID_T,
    artifact: { id: 'a_fedcba987654', commit: '0123456789abcdef0123456789abcdef01234567' }, decisions: [], accept: ['Planen er lavet'] };
    const canonical = canonicalize(t); tasks.set(t.task_id, { canonical, task_hash: taskHash(canonical), valid: true }); return t.task_id; };
  const approvalsFor = (id) => bridge.db.prepare('SELECT COUNT(*) n FROM approvals WHERE task_id = ?').get(id).n;
  const sendTask = async (n, press) => {
    allOn(); const id = taskOf(n);
    let open; taskGate = new Promise(r => { open = r; }); taskAsked = false;
    const p = tools.call('task_send', { task_id: id }, AUTH);
    const asked = !!(await until(() => taskAsked, 10_000));
    press?.(); open();
    return { r: await p, asked, approvals: approvalsFor(id) };
  };
  { const x = await sendTask(0);
    check('T0 task_send with nothing pressed while the board answers: the approval request is made (the positive control)', x.asked && !x.r.isError && x.approvals === 1, txt(x.r).slice(0, 120)); }
  { const x = await sendTask(1, PRESS.terminal);
    if (!x.asked) umaalt.push('T1: the board was not asked');
    else check('T1 task_send: Terminal off for this platform while the board answers - refused, no approval request', x.r.isError && REFUSED.terminal.test(txt(x.r)) && x.approvals === 0, `${x.approvals} request(s) · ${txt(x.r).slice(0, 140)}`); }

  // ---------- W: a project chat's write on the board (displayGuard reads the board first) ----------
  const boardWrite = async (press) => {
    allOn(); const before = wbWrites.length;
    let open; boardGate = new Promise(r => { open = r; }); boardAsked = false;
    const p = tools.call('whiteboard_update', { whiteboard: 'b_0123456789ab', elements: [] }, CC_AUTH);
    const asked = !!(await until(() => boardAsked, 10_000));
    press?.(); open();
    return { r: await p, asked, wrote: wbWrites.length - before };
  };
  { const x = await boardWrite();
    check('W0 a project chat\'s board write with nothing pressed: it is written (the positive control)', x.asked && !x.r.isError && x.wrote === 1, txt(x.r).slice(0, 120)); }
  { const x = await boardWrite(PRESS.stop);
    if (!x.asked) umaalt.push('W1: the board was not read');
    else check('W1 a project chat\'s board write: STOP while the board is read (displayGuard) - refused, nothing written', x.r.isError && REFUSED.stop.test(txt(x.r)) && x.wrote === 0, `${x.wrote} write(s) · ${txt(x.r).slice(0, 140)}`); }

  // ---------- J: the job runner itself ----------
  { const j = new Jobs(); j.close();
    let threw = null;
    try { j.start({ kind: 'terminal', summary: 'j1', cmd: join(BIN, 'tungt'), args: ['j1-efter-luk'], cwd: PROJ, env: { PATH: process.env.PATH }, timeoutMs: 5000 }); }
    catch (e) { threw = e; }
    await new Promise(r => setTimeout(r, 300));
    check('J1 Jobs.close() (STOP and shutdown): start() refuses and starts no process', threw instanceof RefusedError && j.map.size === 0 && !lines(CALLS).some(l => l.includes('j1-efter-luk')),
      threw ? threw.message : 'start() returned a job'); }
  { const src = readFileSync(join(ROOT, 'mcp-server', 'remote', 'gateway.js'), 'utf8');
    const body = src.slice(src.indexOf('const shutdown = async'), src.indexOf('const emergencyStop'));
    check('J2 the gateway\'s shutdown closes the job runner (gateway.js, read as text) - so a waiting call sees it', /\n\s*jobs\.close\(\);/.test(body) && !/jobs\.killAll\(/.test(body), body.split('\n').find(l => /jobs\./.test(l))?.trim()); }

  // ---------- S0 last: its verifyStart goes on looking for the window for 3 s, and nothing after it may share those reads ----------
  { allOn(); tools.rt.jobs = new Jobs();
    writeFileSync(HOLD, '');
    const p0 = tools.call('bridge_start', { project: 'proj', prompt: 'ny chat s0 - skriv en plan', request_id: 'vent-s0', label: 'vent-s0', wait_seconds: 3 }, AUTH);
    let settled = false; p0.then(() => { settled = true; }, () => { settled = true; });
    const held = !!(await until(() => heldReads() > 0, 30_000)) && !settled;
    rmSync(HOLD, { force: true });
    const opened = !!(await until(() => openedFor('vent-s0'), 20_000));   // not its answer: that waits 3 s for a window no one opens
    check('S0 bridge_start with nothing pressed while it waits: the chat is registered and the window opener is called (the positive control)', held && sessionsLabelled('vent-s0') === 1 && opened,
      `${held ? '' : 'did not wait · '}registered ${sessionsLabelled('vent-s0')}, opener ${opened}`); }
  exitCode = fails.length ? 1 : 0;
} catch (e) {
  check('X no exception', false, e.stack);
} finally {
  rmSync(HOLD, { force: true });
  stopAgentsReader();
  try { tools.rt.jobs.killAll(); } catch { /* none */ }
  for (const id of ['s0', 's1', 's2', 's3', 's4']) rmSync(commandFile(`vent-${id}`), { force: true });
}
for (const u of umaalt) console.log(`UMÅLT ${u}`);
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(' ')}` : umaalt.length ? `\nUMÅLT (remote-stop-ventende-kald): ${umaalt.length}` : '\nALL OK (remote-stop-ventende-kald: a call that waited never overtakes STOP, Remote off or Terminal off)');
process.exit(fails.length ? 1 : exitCode);
