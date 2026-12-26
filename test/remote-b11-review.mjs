// The independent review of B11 (07c2e32, OVERBLIK/REVIEW-B11.md) - its attacks, taken into the repo with the fixes (gl-47, 20/11).
// Red on 07c2e32 where the review found a fault; green after the fix of that finding. The reviewer's own words below, then the
// parts added with the fixes.
// Uafhængigt review af B11 (07c2e32). Angreb, som remote-koe-k2.mjs og remote-panel-varsel.mjs ikke dækker:
//   R1  mod-drop-race: et mod-hold gives tilbage efter 15 min, mens chatten ARBEJDER (lang tur - fx en subagent - og hovedsamtalen
//       er ikke skrevet i 10 min). Moddet tager leveringen igen og lægger kopi B i Claude Codes kø bag den gamle kopi A. Når turen
//       slutter, går A ind først (FIFO) og kører; B droppes «already entered», og B's deliver() kalder mod-drop. Når den mod-drop når
//       broen før A's mod-done (to node-processer, der kappes), gives en levering, der KØRTE, tilbage: pending, så igen og igen -> failed.
//   R1y samme, men A's mod-done når først (kontrol: så holder det).
//   R1b to kopier af samme levering dispatchet samtidig: prompt.submit-tjekket er check-then-act (entered.add efter await validate).
//   R3  forbrugsgrænsen: install-hooks lægger ingen krog på StopFailure (den eneste krog, der kører, når en grænse slutter turen).
//   R2  notifikationen tier, hvor broen selv skriver ejeren som næste skridt (vækninger opbrugt; kan ikke nås).
//   R1c (F4) the mod alone keeps two copies dispatched at once to ONE entry, also when its bridge answers «ok» to both
//   R2b (F3) guards: a wake the system still retries, and a 🟢 turn, give no notification
//   R4  (RC3 step 6) an instruction over 6 h old is held at reopen, shown to the owner, and goes in only when sent again
//   R5  (F6) the blocked receipt follows the wake's number
//   R6  (F7) the notification line of a question is the question
//   R1e (F2) the bridge: a mod-drop that reaches it before the entered copy's mod-done never gives the delivery back (also with
//       an approval: never «a new request is needed»); a second mod-enter of the same delivery is refused
// Isoleret som remote-koe-k2.mjs (samme preamble, kopieret). B11_ROOT = kodetræet, der prøves (standard: dette repo).
process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the Danish texts (English is the default); children inherit it
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, realpathSync, utimesSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { userInfo } from 'node:os';

const ROOT = process.env.B11_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
await import(join(ROOT, 'test', 'ryd-op.mjs')); await import(join(ROOT, 'test', 'egen-tilstand.mjs'));
const SRC = join(ROOT, 'mcp-server', 'remote'), HOOK = join(SRC, 'bridge-hook.js');
const SHIM = join(ROOT, 'test', 'remote-stop-isolation.cjs');
const REAL_HOME = userInfo().homedir, REAL_STATE = join(REAL_HOME, '.local', 'state', 'computer-mcp');
const TMP = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'k2-')));
const D = { home: join(TMP, 'home'), remote: join(TMP, 'remote'), state: join(TMP, 'state'), bin: join(TMP, 'bin'), postbud: join(TMP, 'postbud'),
  projects: join(TMP, 'projects'), codex: join(TMP, 'codex'), wb: join(TMP, 'wb'), proj: join(TMP, 'proj') };
for (const d of Object.values(D)) mkdirSync(d, { recursive: true });
mkdirSync(join(D.postbud, 'work'), { recursive: true }); mkdirSync(join(D.postbud, 'mod'), { recursive: true });
writeFileSync(join(TMP, 'stop-e2e-fixture'), 'test');
const CLAUDE = join(D.bin, 'claude'), LIVE = join(TMP, 'live.json'), CALLS = join(TMP, 'calls.log'), HOMES = join(TMP, 'homes.json');
const KEY = randomBytes(32);
const ENV = {};
for (const [k, v] of Object.entries(process.env)) if (!/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_|NODE_OPTIONS$|STOP_E2E_ROOT$)/.test(k)) ENV[k] = v;
Object.assign(ENV, { CMCP_LANGUAGE: 'da', HOME: D.home, PATH: `${D.bin}:/usr/bin:/bin`, CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_CLAUDE_BIN: CLAUDE,
  CMCP_CLAUDE_PROJECTS: D.projects, CMCP_CODEX_SESSIONS: D.codex, CMCP_POSTBUD_DIR: D.postbud, CMCP_WHITEBOARD_DIR: D.wb, CMCP_REMOTE_TEST: '1',
  CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CMCP_TEST_TRUST_HOOK: '1',
  CLAUDE_CODE_ENTRYPOINT: 'cli', CMCP_HIDDEN_RUN: '', STOP_E2E_ROOT: TMP, NODE_OPTIONS: `--require ${JSON.stringify(SHIM)}` });
for (const k of Object.keys(process.env)) if (/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_)/.test(k) && !(k in ENV)) delete process.env[k];
Object.assign(process.env, ENV);
createRequire(import.meta.url)(SHIM);
const children = [];
const done = (code) => { for (const c of children) { try { c.kill('SIGKILL'); } catch { /* gone */ } } if (process.env.KEEP_K2_TMP !== '1') rmSync(TMP, { recursive: true, force: true }); process.exit(code); };
const abort = (why) => { console.log(`PRE-FLIGHT ABORT: ${why} - nothing was run`); done(2); };

// ---------- the stand-in claude: agents / stop / --bg --resume (works only in the chat's own folder) / --bg; else a model call ----------
writeFileSync(CLAUDE, `#!${process.execPath}
// K2 test stand-in for Claude Code - never a model call, never the real binary
const fs = require('fs'), path = require('path'), a = process.argv.slice(2);
const C = ${JSON.stringify({ live: LIVE, calls: CALLS, homes: HOMES, pid: process.pid })};
const log = (k, extra = {}) => fs.appendFileSync(C.calls, JSON.stringify({ at: Date.now(), k, argv: a, ...extra }) + '\\n');
const live = () => JSON.parse(fs.readFileSync(C.live, 'utf8'));
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (a[0] === 'agents') { process.stdout.write(fs.readFileSync(C.live, 'utf8')); process.exit(0); }
if (a[0] === 'stop') { log('stop'); fs.writeFileSync(C.live, JSON.stringify(live().filter(x => x.id !== a[1] && x.sessionId !== a[1]))); process.exit(0); }
if (a[0] === '--bg' && a.includes('--resume')) {
  const sid = a[a.indexOf('--resume') + 1], nm = a[a.indexOf('-n') + 1], homes = JSON.parse(fs.readFileSync(C.homes, 'utf8'));
  log('resume', { cwd: process.cwd() });
  // as measured for one chat: a conversation is found only from the folder it belongs to
  if (!homes[sid] || real(homes[sid]) !== real(process.cwd())) { process.stderr.write('No conversation found with session ID: ' + sid + '\\n'); process.exit(1); }
  fs.writeFileSync(C.live, JSON.stringify([...live(), { id: sid.slice(0, 8), sessionId: sid, name: nm, cwd: process.cwd(), kind: 'background', status: 'idle', pid: C.pid, startedAt: Date.now() }]));
  console.log('resumed (stub)'); process.exit(0);
}
if (a[0] === '--bg') { log('start'); process.exit(0); }
log('MODEL'); process.exit(99);
`);
chmodSync(CLAUDE, 0o755);
writeFileSync(LIVE, '[]'); writeFileSync(HOMES, '{}');

// ---------- pre-flight ----------
const under = (p, root) => p === root || String(p).startsWith(root + '/');
for (const [k, p] of Object.entries(D)) if (under(p, REAL_HOME) || under(p, REAL_STATE)) abort(`${k} ${p} lies in the real home`);
let probe;
try {
  probe = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
    const s = await import(${JSON.stringify(join(SRC, 'state.js'))}), b = await import(${JSON.stringify(join(SRC, 'bridge.js'))}), os = await import('node:os');
    console.log(JSON.stringify({ dir: s.DIR, home: os.homedir(), claude: b.resolveClaude(), shim: /remote-stop-isolation/.test(process.env.NODE_OPTIONS || '') }));`], { env: ENV, encoding: 'utf8', timeout: 30_000 }));
} catch (e) { abort(`the probe failed: ${e.message.slice(0, 200)}`); }
if (probe.dir !== D.remote || under(probe.dir, REAL_STATE)) abort(`the queue would be ${probe.dir}`);
if (probe.home !== D.home) abort(`HOME ${probe.home} is not the temp one`);
if (probe.claude !== CLAUDE) abort(`resolveClaude() gives ${probe.claude}, not the stand-in`);
if (!probe.shim) abort('the isolation shim is not loaded in the children');
let which = ''; try { which = execFileSync('/usr/bin/which', ['claude'], { env: ENV, encoding: 'utf8' }).trim(); } catch { which = '?'; }
if (which !== CLAUDE) abort(`which claude = ${which}`);
const { signPayload, readJSON, PATHS, DIR } = await import(join(SRC, 'state.js'));
const { Bridge, limitResetOf } = await import(join(SRC, 'bridge.js'));
const { RemoteTools } = await import(join(SRC, 'tools.js'));
const { chatOverview } = await import(join(SRC, 'overview.js'));
if (DIR !== D.remote) abort(`this process's queue is ${DIR}`);
console.log(`pre-flight ok: queue ${D.remote}, HOME ${D.home}, claude = stand-in ${CLAUDE}, isolation shim in every Node child`);

// ---------- helpers ----------
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s+/g, ' ').slice(0, 500) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } return null; };
const lines = (f) => existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const calls = (k) => lines(CALLS).filter(x => !k || x.k === k);
const json = (s, d = {}) => { try { return JSON.parse(s); } catch { return d; } };
const b = new Bridge();
const sql = (q, ...p) => b.db.prepare(q).run(...p);
/// the same, but a column the old code does not have (the RED run on 27ad04b) is no crash: the check then says what is missing
const sqlTry = (q, ...p) => { try { return sql(q, ...p); } catch (e) { console.log(`note: ${e.message} (${q.slice(0, 60)})`); return null; } };
const guard = async (id, fn) => { if (!part(id)) return; try { await fn(); } catch (e) { check(`${id} ran to its checks (no crash)`, false, e.stack); } };
const row = (id) => b.delivery(id);
const live = (l) => writeFileSync(LIVE, JSON.stringify(l));
const listed = () => JSON.parse(readFileSync(LIVE, 'utf8'));
const homes = (m) => writeFileSync(HOMES, JSON.stringify({ ...JSON.parse(readFileSync(HOMES, 'utf8')), ...m }));
/// the real hook as its own process (its parent - "the chat's process" - is this test)
const hook = (mode, input = {}, args = [], env = {}) => {
  const r = spawnSync(process.execPath, ['--no-warnings', HOOK, mode, ...args], { env: { ...ENV, ...env }, input: JSON.stringify(input), encoding: 'utf8', timeout: 60_000 });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '', j: json(r.stdout || '') };
};
/// the postbud's poll, as the real postbud does it: again after a moment when the hook could not check Remote in time (`held`: its
/// 1-s look at the gateway, which a Mac at load 50-110 misses - measured 20/11), at most 6 times; it polls every 5 s anyway
const poll = (args = []) => { let r; for (let i = 0; i < 6; i++) { r = hook('postbud-poll', {}, args); if (!r.j.held) return r; spawnSync('/bin/sleep', ['1']); } return r; };
const tools = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, /* #1289 */ terminalOnFor() { return this.terminalOn(); }, terminalUntilFor() { return this.terminalUntil; }, terminalUntil: Date.now() + 3600_000 }, projects: { list: () => [] },
  status: { error() {}, activity() {}, set() {}, s: {} }, postbud: { onDemand: true }, version: 't' });
const unfence = (t) => { const m = String(t).match(/<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>$/); return m ? m[1] : t; };   // K3 review L2: bridge_delivery is fenced
const delivery = (id) => json(unfence(tools.bridge_delivery({ delivery_id: id }).content[0].text));
/// the gateway's sweep, as it runs every 15 s: again after a moment when Claude's list could not be read in time (a loaded Mac -
/// the sweep then decides nothing, by design), until `done` holds or 6 tries
const sweepUntil = async (done) => { for (let i = 0; i < 6; i++) { tools.lifecycleSweep(); if (done()) return true; await sleep(1000); } return false; };
const chatLine = (sid, cwd, type, text, extra = {}) => JSON.stringify({ type, sessionId: sid, cwd, timestamp: new Date().toISOString(), message: { role: type, content: type === 'user' ? text : [{ type: 'text', text }] }, ...extra });
/// a registered chat: its project folder, its conversation file (first line in that folder), optionally live in Claude's list
function chat(name, { idle = false, wait = 0, transcript = true } = {}) {
  const sid = randomUUID(), cwd = join(D.proj, name); mkdirSync(cwd, { recursive: true });
  const dir = join(D.projects, cwd.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(dir, { recursive: true });
  const tx = join(dir, `${sid}.jsonl`);
  if (transcript) writeFileSync(tx, chatLine(sid, cwd, 'user', `Start ${name}`) + '\n');
  b.register({ agent: 'claude', sessionId: sid, label: `chat ${name}`, cwd, transcript: transcript ? tx : null, waitMinutes: wait });
  if (idle) live([...listed(), { id: sid.slice(0, 8), sessionId: sid, name, cwd, kind: 'interactive', status: 'idle', pid: process.pid, startedAt: Date.now() - 3600_000 }]);
  return { sid, cwd, tx, name: `chat ${name}` };
}
const send = (sid, text) => b.send({ sessionId: sid, instruction: text, repeat: true });
const old = (f, ms) => { const t = (Date.now() - ms) / 1000; utimesSync(f, t, t); };
const WAKE = (id) => `Computer MCP: levering #${id} (godkendt af ejeren) venter på denne chat. Udfør kun den instruktion, der står i en blok «Instruction from ejeren … delivery #${id}» i denne tur. Står den der ikke, så gør intet.`;
const fmt12 = (t) => { const d = new Date(t); let h = d.getHours(); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return `${h}:${String(d.getMinutes()).padStart(2, '0')}${ap}`; };
const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// a loopback stand-in for the gateway's identity: the hooks ask it (status.json + /healthz), as they ask the real one
let gw = null;
async function fakeGateway() {
  const runId = randomUUID();
  const child = spawn(process.execPath, ['--no-warnings', '-e', `
    const http = require('node:http'), identity = { pid: process.pid, panelPid: process.ppid, runId: ${JSON.stringify(runId)}, remoteEnabled: true };
    const s = http.createServer((q, r) => r.end(JSON.stringify(identity)));
    s.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ ...identity, port: s.address().port })));
    process.stdin.resume(); process.stdin.on('end', () => process.exit(0));`], { env: ENV, stdio: ['pipe', 'pipe', 'inherit'] });
  children.push(child);
  const id = await new Promise((res, rej) => { child.once('error', rej); child.stdout.once('data', d => res(JSON.parse(String(d)))); });
  const until1h = Date.now() + 3600_000;
  writeFileSync(PATHS.status, JSON.stringify({ ...id, stopEpochSeen: 0, controlSeq: 1, terminalUntil: until1h }));
  writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: 1, stopEpoch: 0, remoteEnabled: true, terminalUntil: until1h, revokedClients: [], approvals: {} })));
  return child;
}
const { attentionOf } = await import(join(SRC, 'overview.js'));
const only = process.env.R_ONLY ? new Set(process.env.R_ONLY.split(',')) : null;
const part = (id) => !only || only.has(id);
// the REAL mod (register.ts) on a host with a real prompt QUEUE: submit() enqueues; dispatch(i) runs the mod's prompt.submit
// handler for the i-th prompt (as Claude Code does when it leaves the queue); resolve(i) then returns that result to submit()
async function hostMod(sid, { enterAlwaysOk = false } = {}) {
  const source = stripTypeScriptTypes(readFileSync(join(SRC, 'bridge-mod', 'hooks', 'register.ts'), 'utf8'));
  const { register } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const handlers = {}, timers = [], m = { executed: [], runs: [], now: 1_000_000_000, queue: [] };
  register((name, fn) => { handlers[name] = fn; });
  const $ = { session: { id: async () => sid }, plugin: { root: join(SRC, 'bridge-mod') },
    env: { get: async k => (k === 'CMCP_REMOTE_DIR' ? D.remote : k === 'HOME' ? D.home : undefined) },
    fs: { read: async () => { throw new Error('no local.json'); }, exists: async p => existsSync(p) },
    clock: { now: async () => m.now, every: (ms, fn) => timers.push(fn) },
    process: { run: async (args, opts) => {
      if (enterAlwaysOk && args[3] === 'mod-enter') { await sleep(80); m.runs.push({ args: args.slice(3), out: { ok: true } }); return { exitCode: 0, stdout: '{"ok":true}', stderr: '' }; }
      const r = spawnSync(process.execPath, ['--no-warnings', ...args.slice(2)], { env: { ...ENV, ...(opts?.env || {}) }, encoding: 'utf8', timeout: 30_000 });
      m.runs.push({ args: args.slice(3), out: json(r.stdout || '') });
      return { exitCode: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
    } },
    prompt: { submit: (e) => new Promise(res => { m.queue.push({ e, res, out: null }); }) } };
  m.dispatch = async (i) => { const q = m.queue[i]; q.out = await handlers['prompt.submit']($, q.e, async x => { m.executed.push(x.text); return x; }); return q.out; };
  m.resolve = async (i) => { m.queue[i].res(m.queue[i].out); await sleep(50); for (let k = 0; k < 40 && m.runs.length !== m._n; k++) { m._n = m.runs.length; await sleep(150); } };
  await handlers['session.start']($, { isInteractive: true, cwd: D.proj }, async e => e);
  m.tick = async (adv = 2_000) => { m.now += adv; for (const fn of timers) await fn(); await sleep(50); };
  return m;
}
/// a chat whose mod took delivery d, whose prompt A waits in Claude Code's queue (the chat works: a long turn, its main
/// conversation quiet for 11 min), 16 min later given back and taken again by the same mod: copy B queued behind A
async function twoCopies(name) {
  const M = chat(name, { idle: true });
  const d = send(M.sid, `Ordre ${name} (må kun køre én gang).`).id;
  const m = await hostMod(M.sid);
  for (let i = 0; i < 20 && m.queue.length < 1; i++) await m.tick();
  sql('UPDATE deliveries SET delivered_at = ? WHERE id = ?', Date.now() - 16 * 60_000, d);
  old(M.tx, 11 * 60_000);
  await m.tick(31_000);                                         // the beat names the hold; the bridge gives it back
  const gaveBack = { ...row(d) };
  for (let i = 0; i < 20 && m.queue.length < 2; i++) await m.tick();
  return { M, d, m, gaveBack };
}
try {
  gw = await fakeGateway();

  await guard('R1', async () => {
    const { d, m, gaveBack } = await twoCopies('r1');
    check('R1 setup: the hold was given back (pending), and the same mod took it again: two copies in the queue', gaveBack.status === 'pending' && m.queue.length === 2 && row(d).status === 'handed_over', JSON.stringify([gaveBack.status, m.queue.length, row(d).status]));
    const a = await m.dispatch(0), bq = await m.dispatch(1);    // the turn ends: A leaves the queue first (FIFO), then B
    check('R1 ...A enters (it runs), B is dropped «already entered» - the order runs once', !a?.drop && /already entered/.test(bq?.drop || '') && m.executed.length === 1, JSON.stringify([a?.drop, bq?.drop, m.executed.length]));
    await m.resolve(1);                                          // B's mod-drop reaches the bridge first ...
    await m.resolve(0);                                          // ... then A's mod-done
    for (let i = 0; i < 6; i++) { await m.tick(31_000); for (let k = 0; k < m.queue.length; k++) if (!m.queue[k].out) { await m.dispatch(k); await m.resolve(k); } }
    const f = row(d);
    check('R1 ...the copy dropped «already entered» is reported done, never mod-drop (the order ran through the other copy)',
      !m.runs.some(r => r.args[0] === 'mod-drop' && r.args[1] === String(d)), m.runs.map(r => r.args.slice(0, 2).join(' ')).join(','));
    check('R1 a delivery that RAN is never given back or failed by its late copy\'s mod-drop (it stays confirmed)', f.status === 'confirmed' && m.executed.length === 1,
      `${JSON.stringify({ status: f.status, attempts: f.attempts, error: f.error, executed: m.executed.length, copies: m.queue.length })} · runs ${m.runs.map(r => r.args[0]).join(',')}`);
  });

  await guard('R1y', async () => {
    const { d, m } = await twoCopies('r1y');
    await m.dispatch(0); await m.dispatch(1);
    await m.resolve(0); await m.resolve(1);                      // A's mod-done first
    const f = row(d);
    check('R1y control: when A\'s mod-done reaches the bridge first, the delivery stays confirmed', f.status === 'confirmed' && m.executed.length === 1, JSON.stringify([f.status, f.error, m.executed.length]));
  });

  await guard('R1b', async () => {
    const { m } = await twoCopies('r1b');
    await Promise.all([m.dispatch(0), m.dispatch(1)]);           // both copies drained at the same moment
    check('R1b two copies dispatched together run the order once', m.executed.length === 1, `${m.executed.length} executed`);
  });

  await guard('R1c', async () => {
    const M = chat('r1c', { idle: true });
    const d = send(M.sid, 'Ordre r1c (må kun køre én gang).').id;
    const m = await hostMod(M.sid, { enterAlwaysOk: true });
    for (let i = 0; i < 20 && m.queue.length < 1; i++) await m.tick();
    m.queue.push({ e: { ...m.queue[0].e }, res: () => {}, out: null });   // the same prompt twice in Claude Code's queue
    await Promise.all([m.dispatch(0), m.dispatch(1)]);                 // drained at the same moment
    check('R1c the mod alone: two copies dispatched at once, its bridge says «ok» to both - exactly one goes in (marked before any wait)',
      m.executed.length === 1 && row(d).status === 'handed_over', `${m.executed.length} executed`);
  });

  await guard('R1e', async () => {
    const M = chat('r1e', { idle: true });
    const ap = b.requestApproval({ sessionId: M.sid, action: 'git push origin r1e' }); b.decideApproval({ id: ap.id, decision: 'approve', actionSha: ap.action_sha, words: 'Ja' });
    const dd = b.send({ sessionId: M.sid, instruction: 'git push origin r1e', approvalId: ap.id }); b.linkApproval(ap.id, dd.id);
    const d = dd.id;
    b.claim(M.sid, 'mod', process.pid);
    const en = hook('mod-enter', {}, [String(d)]).j;                  // the copy that goes in
    const dr = hook('mod-drop', {}, [String(d), 'Computer MCP hand-off already entered in this chat']).j;   // a late copy's drop, FIRST
    const afterDrop = { ...row(d) }, apAfterDrop = b.approval(ap.id).status;
    const dn = hook('mod-done', {}, [String(d)]).j;
    const again = hook('mod-enter', {}, [String(d)]).j;               // one more copy, in any process
    check('R1e the bridge: a mod-drop that arrives before the entered copy\'s mod-done gives nothing back - the delivery stays handed over, its yes stays used (never «a new request is needed»)',
      en.ok === true && dr.delivery === null && afterDrop.status === 'handed_over' && !/new request/.test(afterDrop.error || '') && apAfterDrop === 'used', JSON.stringify({ en, dr, status: afterDrop.status, error: afterDrop.error, ap: apAfterDrop }));
    check('R1e ...then mod-done confirms it, and a second mod-enter of the same delivery is refused (it entered once)',
      row(d).status === 'confirmed' && dn.delivery?.status === 'confirmed' && again.ok === false && again.entered === true, JSON.stringify({ dn: dn.delivery?.status, again }));
  });

  await guard('R2', async () => {
    const E = chat('r2e', { idle: true });
    const d1 = send(E.sid, 'Ordre R2 (vækninger opbrugt).').id;
    sqlTry('UPDATE deliveries SET woken_at = ?, wake_count = 3 WHERE id = ?', Date.now() - 6 * 60_000, d1);
    b.postbudBeat();                                              // a postbud works: E is not «stuck» - the 3rd wake is what is the owner's
    await sweepUntil(() => /wake 3 of 3/.test(row(d1).blocked_reason || ''));
    const X = chat('r2x');
    const d2 = send(X.sid, 'Ordre R2 (kan ikke nås).').id;
    if (b.markUnreachable) b.markUnreachable(X.sid, b.unreachableWhy({ label: 'chat r2x', resume_attempts: 3, resume_failed_at: Date.now(), resume_error: 'exit 1: No conversation found' }));
    const ov = chatOverview({ db: b.db, live: listed() }), att = attentionOf(ov);
    const ce = ov.chats.find(c => c.session === E.sid), cx = ov.chats.find(c => c.session === X.sid);
    console.log(`note: E ${ce.state}/${ce.owner}: ${ce.reason} · next ${ce.next}`);
    console.log(`note: X ${cx.state}/${cx.owner}: ${cx.reason} · next ${cx.next}`);
    check('R2 a delivery whose 3 wakes started nothing («next step: the owner writes in the chat») gives the owner a notification', att.some(a => a.session === E.sid && /vækning 3 af 3/.test(a.line)), JSON.stringify({ state: ce.state, owner: ce.owner, reason: ce.reason, att }));
    check('R2 ...and so does a chat that «kan ikke nås» (owner the owner in the overview)', att.some(a => a.session === X.sid), JSON.stringify({ state: cx.state, owner: cx.owner, att }));
  });

  await guard('R2b', async () => {
    // guards for F3: what the system still retries is not the owner's, and an ordinary finished turn never is
    b.postbudBeat();                                              // a postbud checks the queue
    const W1 = chat('r2w1', { idle: true });
    const dw = send(W1.sid, 'Ordre R2b (første vækning gav ingen tur).').id;
    sqlTry('UPDATE deliveries SET woken_at = ?, wake_count = 1 WHERE id = ?', Date.now() - 2 * 60_000, dw);
    await sweepUntil(() => /wake 1 of 3/.test(row(dw).blocked_reason || ''));
    const G = chat('r2g', { idle: true });
    b.reportTurn({ agent: 'claude', sessionId: G.sid, body: '**Test · 🟢 færdig**\nAlt er bygget.', cwd: G.cwd });
    const ov = chatOverview({ db: b.db, live: listed() }), att = attentionOf(ov), cw = ov.chats.find(c => c.session === W1.sid);
    check('R2b guard: a delivery whose 1st wake started nothing (the postbud wakes it again) is the system\'s, not the owner\'s - no notification',
      /wake 1 of 3/.test(row(dw).blocked_reason || '') && cw.owner === 'systemet' && !att.some(a => a.session === W1.sid), JSON.stringify({ owner: cw.owner, state: cw.state, reason: cw.reason }));
    check('R2b ...and a finished turn (🟢) never gives one', !att.some(a => a.session === G.sid), JSON.stringify(att.map(a => a.chat)));
  });

  await guard('R5', async () => {
    // F6: the receipt follows the wake's number - «wake 2 of 3» replaces «wake 1 of 3» (only clock times and minute counts are not a change)
    const E = chat('r5', { idle: true });
    const d = send(E.sid, 'Ordre R5.').id;
    sqlTry('UPDATE deliveries SET woken_at = ?, wake_count = 1 WHERE id = ?', Date.now() - 2 * 60_000, d); await sweepUntil(() => !!row(d).blocked_reason);
    const r1 = row(d).blocked_reason || '';
    sqlTry('UPDATE deliveries SET woken_at = ?, wake_count = 2 WHERE id = ?', Date.now() - 2 * 60_000 - 7000, d); await sweepUntil(() => row(d).blocked_reason !== r1);
    const r2 = row(d).blocked_reason || '';
    check('R5 the blocked receipt follows the wake: «wake 1 of 3», then «wake 2 of 3»', /wake 1 of 3/.test(r1) && /wake 2 of 3/.test(r2), JSON.stringify([r1.slice(0, 60), r2.slice(0, 60)]));
  });

  await guard('R6', async () => {
    // F7: a question's notification line is the question, not the first 100 characters of the message
    const Q = chat('r6', { idle: true });
    b.reportTurn({ agent: 'claude', sessionId: Q.sid, body: 'Modulet er bygget, og prøverne er grønne.\nJeg har én ting tilbage, som kræver dit valg, og jeg har skrevet en lang forklaring om det her.\n\nSkal jeg deploye det til prod nu, eller vente til i morgen?', cwd: Q.cwd });
    const a = attentionOf(chatOverview({ db: b.db, live: listed() })).find(x => x.session === Q.sid);
    check('R6 the line for a question is the question itself', a?.line === 'Skal jeg deploye det til prod nu, eller vente til i morgen?', JSON.stringify(a));
  });

  await guard('R4', async () => {
    // RC3 step 6 (decided 20/11): an instruction older than 6 h is NOT run when its closed chat would be reopened for it - it is held
    // and shown to the owner («gammel levering, godkend eller afvis»); a fresh one is reopened for as before
    const X = chat('r4x'), Y = chat('r4y');
    homes({ [X.sid]: X.cwd, [Y.sid]: Y.cwd });                    // both could be reopened
    const dOld = send(X.sid, 'Ordre R4 fra i morges.').id;
    sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 7 * 3600_000, dOld);
    const dNew = send(Y.sid, 'Ordre R4 fra for en time siden.').id;
    sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 3600_000, dNew);
    const p = poll(['--resume-closed', '--only', 'chat r4x']).j, q = poll(['--resume-closed', '--only', 'chat r4y']).j;
    const o = row(dOld);
    check('R4 an instruction older than 6 h is not reopened for: held (still queued), «gammel levering, godkend eller afvis»',
      !(p.resume || []).length && o.status === 'pending' && o.blocked_kind === 'stale' && /^gammel levering, godkend eller afvis/.test(o.blocked_reason || ''), `${JSON.stringify(p.resume)} · ${JSON.stringify([o.status, o.blocked_kind, o.blocked_reason])}`);
    check('R4 guard: one sent an hour ago is reopened for as before', (q.resume || []).some(r => r.sessionId === Y.sid && r.delivery === dNew), JSON.stringify(q.resume));
    live([...listed(), { id: X.sid.slice(0, 8), sessionId: X.sid, name: 'r4x', cwd: X.cwd, kind: 'interactive', status: 'idle', pid: process.pid, startedAt: Date.now() }]);
    const pr = hook('claude-prompt', { session_id: X.sid, cwd: X.cwd, transcript_path: X.tx, prompt: 'Hvad mangler vi?' });
    check('R4 ...it is never handed over either - also not when the owner opens the chat and types; nothing wakes it',
      !/delivery #/.test(pr.out) && row(dOld).status === 'pending' && !tools.wakeNeeded().some(n => n.delivery === dOld) && !(poll(['--only', 'chat r4x']).j.wake || []).length, pr.out.slice(0, 160));
    const att = attentionOf(chatOverview({ db: b.db, live: listed() })).find(a => a.session === X.sid);
    check('R4 ...it stands under «Venter på dig» (a notification): «gammel levering, godkend eller afvis»', /^gammel levering, godkend eller afvis/.test(att?.line || ''), JSON.stringify(att));
    const fresh = b.send({ sessionId: X.sid, instruction: 'Ordre R4 fra i morges.', replaces: dOld, repeat: true }).id;   // the owner: godkend
    const pr2 = hook('claude-prompt', { session_id: X.sid, cwd: X.cwd, transcript_path: X.tx, prompt: 'Fortsæt.' });
    check('R4 ...godkend: ChatGPT sends it again (replaces) - the old one is withdrawn, the fresh copy goes in', row(dOld).status === 'superseded' && new RegExp(`delivery #${fresh}\\)`).test(pr2.out), `${row(dOld).status} · ${pr2.out.slice(0, 140)}`);
  });

  // ======== R3 (F1): a usage limit ends the turn with StopFailure, not Stop (Claude Code 2.1.328: «Fires instead of Stop when an API
  // error (rate limit …) ended the turn»). The bridge's limit parsing sits in claude-stop only; install-hooks must route StopFailure too ========
  await guard('R3', async () => {
    const settings = join(TMP, 'settings.json');
    const r = spawnSync(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'bridge', 'install-hooks'], { env: { ...ENV, CMCP_CLAUDE_SETTINGS: settings }, encoding: 'utf8', timeout: 60_000 });
    const hooks = json(existsSync(settings) ? readFileSync(settings, 'utf8') : '{}').hooks || {};
    const ours = (ev) => (hooks[ev] || []).flatMap(g => g.hooks || []).filter(h => /bridge-hook\.js/.test(h.command || ''));
    check('R3 install-hooks puts a bridge hook on StopFailure (the only hook Claude Code runs when a usage limit ends the turn)',
      ours('StopFailure').length === 1, `${r.status} · events with our hook: ${Object.keys(hooks).filter(ev => ours(ev).length).join(', ')}`);
  });

  check('no model call anywhere', calls('MODEL').length === 0, JSON.stringify(calls('MODEL')));
} catch (e) {
  check(`the test itself did not fail: ${e.message}`, false, e.stack);
} finally {
  try { b.close(); } catch { /* closed */ }
}
console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'ALT BESTAAET');
done(fails.length ? 1 : 0);
