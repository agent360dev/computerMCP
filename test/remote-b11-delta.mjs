// Delta-review af B11 (a5bdfa2): angreb på rettelserne og RC3 trin 6. Samme preamble som remote-b11-review.mjs.
//   D1  «gammel levering» (stale) holdes - men står den stadig hos ejeren efter 24 t, eller siger overblikket «på vej»?
//   D2  en chats ALMINDELIGE slutbesked, der citerer grænseteksten, må ikke tabe chattens rapport eller låse chatten
//   D3  Stop-krogen afleverer lige efter chattens sidste svar, og næste tur møder grænsen: leveringen skal tilbage i køen
//   D4  moddets levering går ind, og turen møder grænsen (StopFailure): må ikke stå som «startet», og vækkes efter nulstillingen
//   D5  en åben, ledig chat med en levering over 6 t: vækkes IKKE - holdt, under «Venter på dig» (besluttet: D5 + N7)
// Rettelserne (gl-47, runde 3 - nye fund fra delta-reviewet, hver med sin mutant i mutanter-b11.py):
//   N2  en Stop, hvis HELE besked er Claude Codes grænsetekst: chatten låses, intet afleveres, og beskeden står stadig som rapport
//   N4  det ægte modul (register.ts) lukker leveringen ind igen efter nulstillingen - ikke droppet som «allerede gået ind»
//   N5  en chat, der er stille, fordi et værktøjskald kører, er ikke «hængt?»; et hæng er ÉN notifikation (fast nøgle)
//   N6  en overtagelse flytter den holdte gamle levering MED holdet og nævner den; den næste venter bag den
//   N7  6 t-grænsen tjekkes ved hver indgang: prompt-krogen, Stop-krogen og modulets mod-enter (prompten i køen)
//   N8  en kort 429 låser chatten for retry-after (eller 5 min), ikke en time; den ægte grænse med tidspunkt er uændret
//   DA  køens linjer til ejeren (panelet, stemmen) er danske og i hverdagssprog - kvitteringerne fra broen siges på dansk
// Runde 4 (gl-47, delta-reviewet af cf1b83a: M1-M8, prøvehullet og ventetilstanden; tillæg gl-2e: spørgsmålets linje):
//   R4M1  en API-fejl, der ikke er en grænse (udløbet login): højst 3 forsøg med en kort pause imellem, så fejlet for ejeren på dansk
//   R4M2  en holdt gammel levering får ikke moddet til at kalde broen hvert 2. s
//   R4M3  en holdt levering står hos ejeren, også lige efter at chatten kørte en anden (og med et kørende postbud)
//   R4M4  et værktøjskald over 2 t uden svar er «muligvis hængt» (ejerens); under 2 t: «har kørt i N min» (ingen «siden for»)
//   R4M5  «Godkend» (send igen, replaces): den godkendte går ind på den gamles plads, før den nyere
//   R4M6  en enlinjet besked, der STARTER med grænseteksten og fortsætter med et spørgsmål, er chattens egne ord
//   R4M7  nødstoppets kvittering (den ægte revoke) siges på dansk som ejerens eget stop
//   R4M8  en kort 429: ChatGPT får «a short API rate limit (429) … tried again at», ejeren «kortvarig spærring (429), prøver igen kl.»
//   R4M9  et værktøjskald, der stod åbent i en tidligere tur, skjuler ikke et hæng, efter at ejeren har skrevet (overview.js:48)
//   R4M10 Claude Codes «waiting» (en tilladelse eller et svar i vinduet) står under «Venter på dig» med en notifikation - aldrig ledig
//   R4Q   spørgsmålets linje er selve spørgsmålet: ingen chattekst før det, heller ikke i samme sætning (kanarie), højst 100 tegn
// Runde 5 (gl-47, mini-check M1 på 9e976bf: X1/X2 - en `rate_limit`, der ikke går over af sig selv, kørte uden ende):
//   R5M1a moddets vej: «You're out of usage credits» (rate_limit, ingen tid): 3 gange inde, pause imellem, så fejlet for ejeren på dansk
//   R5M1b prompt-krogens vej (postbuddet vækker): «Usage credits required for 1M context»: 3 gange inde, så fejlet, ikke hvert ~6. min
//   R5M1c kun en grænse med LÆST tid fremme springer tællingen over (429 med retry-after, kvoten med tid); en passeret tid tæller
//   R5M1d moddets loft er broens tælling: en genstart af chatprocessen giver ikke 3 nye gange
//   R5S   (panel-review D2) en nøgle med markup inde i SPØRGSMÅLET («AKIA**…**», «ghp_**…**», link, «|», «__», «_»): hverken
//         notifikationen, overblikket eller ChatGPT's bridge_overview viser den - linjen er stadig spørgsmålet
process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the Danish texts (English is the default); children inherit it
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, realpathSync, utimesSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { userInfo } from 'node:os';

const ROOT = process.env.B11_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');   // the reviewer's B11_ROOT still works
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
const { Bridge, limitResetOf, isLimitMessage } = await import(join(SRC, 'bridge.js'));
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
async function hostMod(sid) {
  const source = stripTypeScriptTypes(readFileSync(join(SRC, 'bridge-mod', 'hooks', 'register.ts'), 'utf8'));
  const { register } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const handlers = {}, timers = [], m = { executed: [], runs: [], now: 1_000_000_000, queue: [] };
  register((name, fn) => { handlers[name] = fn; });
  const $ = { session: { id: async () => sid }, plugin: { root: join(SRC, 'bridge-mod') },
    env: { get: async k => (k === 'CMCP_REMOTE_DIR' ? D.remote : k === 'HOME' ? D.home : undefined) },
    fs: { read: async () => { throw new Error('no local.json'); }, exists: async p => existsSync(p) },
    clock: { now: async () => m.now, every: (ms, fn) => timers.push(fn) },
    process: { run: async (args, opts) => {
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
  const fmt12 = (t) => { const d = new Date(t); let h = d.getHours(); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return `${h}:${String(d.getMinutes()).padStart(2, '0')}${ap}`; };
  const apiErr = (c, text, dt = 500) => appendFileSync(c.tx, JSON.stringify({ type: 'assistant', sessionId: c.sid, cwd: c.cwd, timestamp: new Date(Date.now() + dt).toISOString(), isApiErrorMessage: true, message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n');
  const stopFailure = (c, text) => hook('claude-stop-failure', { session_id: c.sid, transcript_path: c.tx, cwd: c.cwd, hook_event_name: 'StopFailure', error: 'rate_limit', error_details: text, last_assistant_message: text });

  await guard('D1', async () => {
    const X = chat('d1x');                                         // closed; can be reopened
    homes({ [X.sid]: X.cwd });
    const d = send(X.sid, 'Ordre D1 fra i går.').id, d2 = send(X.sid, 'Ordre D1 nr. 2.').id;
    sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 7 * 3600_000, d);
    poll(['--resume-closed', '--only', 'chat d1x']);
    const o = row(d);
    const ov1 = chatOverview({ db: b.db, live: listed() }), c1 = ov1.chats.find(c => c.session === X.sid), a1 = attentionOf(ov1).some(a => a.session === X.sid);
    console.log(`note: D1 just held: ${o.blocked_kind} · ${c1.state}/${c1.owner} · attention ${a1}`);
    // a day later: the hold is still there (nothing decided), the chat said nothing since
    sql('UPDATE deliveries SET blocked_at = ? WHERE id = ?', Date.now() - 25 * 3600_000, d);
    const ov2 = chatOverview({ db: b.db, live: listed() }), c2 = ov2.chats.find(c => c.session === X.sid), a2 = attentionOf(ov2).some(a => a.session === X.sid);
    check('D1 a held old delivery is the owner\'s when it is held', o.blocked_kind === 'stale' && c1.owner === 'owner' && a1, JSON.stringify([o.blocked_kind, c1.state, c1.owner]));
    check('D1 ...and still ejeren\'s 25 h later (nothing decided) - never «waiting / på vej» while the chat\'s queue cannot move',
      c2.owner === 'owner' && a2 && row(d2).status === 'pending', JSON.stringify({ state: c2.state, owner: c2.owner, reason: c2.reason, next: c2.next }));
  });

  await guard('D2', async () => {
    const Q = chat('d2', { idle: true });
    const dq = send(Q.sid, 'Ordre D2 (venter).').id;
    const body = '🟡 Jeg har målt grænsen: Claude Code skriver «You\'ve hit your 5-hour limit · resets 11:10pm» i slutbeskeden, og vi læser den som 23.10.\n\nSkal jeg skrive det ind i rapporten?';
    const before = b.db.prepare('SELECT COUNT(*) n FROM items WHERE session_id = ?').get(Q.sid).n;
    const st = hook('claude-stop', { session_id: Q.sid, cwd: Q.cwd, transcript_path: Q.tx, last_assistant_message: body });
    const after = b.db.prepare('SELECT COUNT(*) n FROM items WHERE session_id = ?').get(Q.sid).n, s = b.session(Q.sid);
    check('D2 a normal 🟡 question that QUOTES the limit text is queued as the chat\'s report (the owner hears the question)', after === before + 1, `${before} -> ${after} · ${st.out.slice(0, 120)}`);
    check('D2 ...and does not mark the chat limited (its next instruction is handed over at the end of the turn as usual)', !s.limited_until && (row(dq).status !== 'pending' || /delivery #/.test(st.out)),
      JSON.stringify({ limited_until: s.limited_until && new Date(s.limited_until).toISOString(), dq: row(dq).status }));
  });

  await guard('D3', async () => {
    const S = chat('d3', { idle: true });
    const d = send(S.sid, 'Ordre D3.').id;
    appendFileSync(S.tx, chatLine(S.sid, S.cwd, 'assistant', 'Forrige opgave er færdig. 🟢') + '\n');   // the chat's last answer, just now
    const st = hook('claude-stop', { session_id: S.sid, cwd: S.cwd, transcript_path: S.tx, last_assistant_message: 'Forrige opgave er færdig. 🟢' });
    const handed = { ...row(d) };
    const reset = Date.now() + 3 * 60_000, text = `You've hit your 5-hour limit · resets ${fmt12(reset)} (Europe/Copenhagen)`;
    apiErr(S, text, 1500);
    stopFailure(S, text);
    const o = row(d);
    check('D3 a delivery the Stop hook handed over right after the chat\'s last answer, whose turn then met the limit, goes back in line (it never ran)',
      handed.status === 'handed_over' && handed.via === 'stop-hook' && o.status === 'pending', JSON.stringify({ handed: handed.status, via: handed.via, now: o.status, kind: o.blocked_kind, reason: o.blocked_reason }));
  });

  await guard('D3b', async () => {
    // the same, with the chat's last answer written 300 ms BEFORE the Stop hook's claim (deterministic - a fast hook on an idle Mac)
    const S = chat('d3b', { idle: true });
    const d = send(S.sid, 'Ordre D3b.').id;
    const st = hook('claude-stop', { session_id: S.sid, cwd: S.cwd, transcript_path: S.tx, last_assistant_message: 'Forrige opgave er færdig. 🟢' });
    const handed = { ...row(d) };
    appendFileSync(S.tx, JSON.stringify({ type: 'assistant', sessionId: S.sid, cwd: S.cwd, timestamp: new Date(handed.delivered_at - 300).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'Forrige opgave er færdig. 🟢' }] } }) + '\n');
    const reset = Date.now() + 3 * 60_000, text = `You've hit your 5-hour limit · resets ${fmt12(reset)} (Europe/Copenhagen)`;
    apiErr(S, text, 1500);
    stopFailure(S, text);
    const o = row(d);
    check('D3b ...also when the chat\'s last answer was written 300 ms before the hand-over: back in line, not «the chat started on it»',
      handed.status === 'handed_over' && o.status === 'pending', JSON.stringify({ handed: handed.status, now: o.status, kind: o.blocked_kind, reason: o.blocked_reason }));
  });

  await guard('D4', async () => {
    const M = chat('d4', { idle: true });
    const d = send(M.sid, 'Ordre D4 (via moddet).').id;
    b.claim(M.sid, 'mod', process.pid);
    const en = hook('mod-enter', {}, [String(d)]).j;
    appendFileSync(M.tx, chatLine(M.sid, M.cwd, 'user', `Instruction from the owner, approved in ChatGPT (Computer MCP bridge, delivery #${d}):\n\nOrdre D4 (via moddet).`) + '\n');
    const dn = hook('mod-done', {}, [String(d)]).j;
    const reset = Date.now() + 3 * 60_000, text = `You've hit your 5-hour limit · resets ${fmt12(reset)} (Europe/Copenhagen)`;
    apiErr(M, text, 1500);
    stopFailure(M, text);
    sql('UPDATE deliveries SET delivered_at = ? WHERE id = ?', Date.now() - 4 * 60_000, d);
    tools.lifecycleSweep();
    const o = row(d), lc = delivery(d);
    check('D4 a mod delivery that entered a turn which met the limit is not called «started» (the model never ran on it)',
      !o.started_at && lc.state !== 'started', JSON.stringify({ en: en.ok, dn: dn.delivery?.status, status: o.status, started: o.started_evidence, state: lc.state }));
    sqlTry('UPDATE sessions SET limited_until = ? WHERE session_id = ?', Date.now() - 2 * 60_000, M.sid);
    check('D4 ...and after the reset it is delivered again (or waits, said so) - not left «confirmed» for good', o.status === 'pending' || /limit/.test(o.blocked_reason || o.error || ''), JSON.stringify({ status: o.status, reason: o.blocked_reason, error: o.error }));
  });

  await guard('D5', async () => {
    const E = chat('d5', { idle: true });
    const d = send(E.sid, 'Ordre D5 fra i morges.').id;
    sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 8 * 3600_000, d);
    const p = poll(['--only', 'chat d5']).j, woken = (p.wake || []).some(w => w.delivery === d);
    console.log(`note: D5 an 8-h-old delivery to an OPEN idle chat is woken by the postbud: ${woken}`);
    // decided (D5 + N7): the 6 h hold applies to every delivery at the moment it would go in, its chat open or closed
    const att = attentionOf(chatOverview({ db: b.db, live: listed() })).find(a => a.session === E.sid), o = row(d);
    check('D5 (N7) an open, idle chat is not woken for an instruction over 6 h old: held, «gammel levering, godkend eller afvis», under «Venter på dig»',
      !woken && o.status === 'pending' && o.blocked_kind === 'stale' && /^gammel levering, godkend eller afvis/.test(att?.line || ''), JSON.stringify({ wake: p.wake, status: o.status, kind: o.blocked_kind, att }));
  });

  await guard('N2', async () => {
    const W = chat('n2', { idle: true });
    const dw = send(W.sid, 'Ordre N2 (venter).').id;
    const reset = Date.now() + 3 * 60_000, text = `You've hit your 5-hour limit · resets ${fmt12(reset)} (Europe/Copenhagen)`;
    const before = b.db.prepare('SELECT COUNT(*) n FROM items WHERE session_id = ?').get(W.sid).n;
    const st = hook('claude-stop', { session_id: W.sid, cwd: W.cwd, transcript_path: W.tx, last_assistant_message: text });
    const after = b.db.prepare('SELECT COUNT(*) n FROM items WHERE session_id = ?').get(W.sid).n, s = b.session(W.sid);
    check('N2 a Stop whose WHOLE message is Claude Code\'s limit text marks the chat limited and hands nothing over in it',
      Number(s.limited_until) > Date.now() && row(dw).status === 'pending' && !/delivery #/.test(st.out), JSON.stringify({ limited: s.limited_until, dw: row(dw).status, out: st.out.slice(0, 120) }));
    check('N2 ...and its message is still queued as the chat\'s report (the report is always queued)', after === before + 1, `${before} -> ${after}`);
  });

  await guard('N4', async () => {
    // the REAL mod: its prompt went in, the turn met the limit before the chat answered; after the reset the same mod must let it in
    // again - not drop it as «already entered in this chat» and report it done without running it
    const M = chat('n4', { idle: true });
    const d = send(M.sid, 'Ordre N4 (moddet, grænsen).').id;
    const m = await hostMod(M.sid);
    for (let i = 0; i < 20 && m.queue.length < 1; i++) await m.tick();
    await m.dispatch(0);
    appendFileSync(M.tx, chatLine(M.sid, M.cwd, 'user', `Instruction from ejeren, approved in ChatGPT (Computer MCP bridge, delivery #${d}):\n\nOrdre N4 (moddet, grænsen).`) + '\n');
    await m.resolve(0);
    const entered = { ...row(d) };
    const reset = Date.now() + 3 * 60_000, text = `You've hit your 5-hour limit · resets ${fmt12(reset)} (Europe/Copenhagen)`;
    apiErr(M, text, 1500);
    stopFailure(M, text);
    const back = { ...row(d) };
    sqlTry('UPDATE sessions SET limited_until = ? WHERE session_id = ?', Date.now() - 2 * 60_000, M.sid);   // the limit has reset
    for (let i = 0; i < 30 && m.queue.length < 2; i++) await m.tick();
    if (m.queue.length >= 2) { await m.dispatch(1); await m.resolve(1); }
    const o = row(d);
    check('N4 the same mod lets the delivery in again after the reset (it never ran) - not dropped as «already entered» and confirmed unrun',
      entered.status === 'confirmed' && back.status === 'pending' && m.queue.length >= 2 && m.executed.length === 2 && o.status === 'confirmed' && !!o.entered_at,
      JSON.stringify({ entered: entered.status, back: back.status, queued: m.queue.length, executed: m.executed.length, now: o.status, enteredAt: !!o.entered_at }));
  });

  await guard('N5', async () => {
    const T = chat('n5');
    live([...listed(), { id: T.sid.slice(0, 8), sessionId: T.sid, name: 'n5', cwd: T.cwd, kind: 'interactive', status: 'busy', pid: process.pid, startedAt: Date.now() - 3600_000 }]);
    const tu = `toolu_${randomBytes(8).toString('hex')}`;
    appendFileSync(T.tx, JSON.stringify({ type: 'assistant', sessionId: T.sid, cwd: T.cwd, timestamp: new Date(Date.now() - 40 * 60_000).toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id: tu, name: 'Agent', input: { prompt: 'en lang opgave' } }] } }) + '\n');
    old(T.tx, 40 * 60_000);
    const ov = chatOverview({ db: b.db, live: listed() }), c = ov.chats.find(x => x.session === T.sid);
    check('N5 a chat quiet for 40 min because a tool call runs (a subagent, no result yet) is working - not «hængt?», no notification',
      c.state === 'working' && !c.hung && !/hængt/.test(c.reason) && !attentionOf(ov).some(a => a.session === T.sid), JSON.stringify({ state: c.state, owner: c.owner, hung: c.hung, reason: c.reason }));
    // the result came back 30 min ago and nothing since, while the process says «busy»: that is a hang (guard) - announced ONCE
    appendFileSync(T.tx, JSON.stringify({ type: 'user', sessionId: T.sid, cwd: T.cwd, timestamp: new Date(Date.now() - 30 * 60_000).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tu, content: 'færdig' }] } }) + '\n');
    old(T.tx, 30 * 60_000);
    const t0 = Date.now(), at = (n) => { const ovn = chatOverview({ db: b.db, live: listed(), now: n }); return { a: attentionOf(ovn).find(x => x.session === T.sid), r: ovn.chats.find(x => x.session === T.sid).reason }; };
    const x1 = at(t0), x2 = at(t0 + 2 * 3600_000);
    check('N5 guard: with no tool call open, 30 min quiet while «busy» is a hang, and it is ejeren\'s', !!x1.a && /hængt/.test(x1.a.line), JSON.stringify(x1));
    check('N5 ...one hang is ONE notification: the same key 2 h later, though its words aged', !!x2.a && x1.a.key === x2.a.key && x1.r !== x2.r, JSON.stringify({ k1: x1.a?.key, k2: x2.a?.key, r1: x1.r, r2: x2.r }));
  });

  await guard('N6', async () => {
    const O = chat('n6');
    const d1 = send(O.sid, 'Ordre N6 fra i går.').id, d2 = send(O.sid, 'Ordre N6 nr. 2.').id;
    sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 7 * 3600_000, d1);
    poll(['--resume-closed', '--only', 'chat n6']);                // the reopen meets it: held
    old(O.tx, 20 * 60_000);
    const nid = randomUUID(), ndir = dirname(O.tx);                // the new chat's conversation, in the same project folder
    writeFileSync(join(ndir, `${nid}.jsonl`), chatLine(nid, O.cwd, 'user', `Du overtager ${O.sid}`) + '\n');
    const r = spawnSync(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'bridge', 'takeover', O.sid, nid], { env: { ...ENV, CMCP_TAKEOVER_QUIET_MS: '0' }, encoding: 'utf8', timeout: 60_000 });
    const h = row(d1), cl = b.claim(nid, 'prompt-hook');
    check('N6 a takeover moves the held old instruction WITH its hold and names it - the later one waits behind it in the new chat',
      h.blocked_kind === 'stale' && h.session_id === nid && row(d2).session_id === nid && !cl && row(d2).status === 'pending' && new RegExp(`HELD[^\\n]*#${d1}`).test(r.stdout),
      JSON.stringify({ kind: h.blocked_kind, moved: h.session_id === nid, d2: row(d2).session_id === nid, claimed: cl?.id, out: (r.stdout || r.stderr).slice(0, 300) }));
  });

  await guard('N7', async () => {
    // the prompt hook in an OPEN chat (the owner types) and the Stop hook at the end of a turn: over 6 h old, held - not carried in
    const P = chat('n7p', { idle: true }), S = chat('n7s', { idle: true });
    const dp = send(P.sid, 'Ordre N7 (prompt-krogen).').id, ds = send(S.sid, 'Ordre N7 (Stop-krogen).').id;
    sql('UPDATE deliveries SET created_at = ? WHERE id IN (?, ?)', Date.now() - 7 * 3600_000, dp, ds);
    const pr = hook('claude-prompt', { session_id: P.sid, cwd: P.cwd, transcript_path: P.tx, prompt: 'Hvad mangler vi?' });
    const st = hook('claude-stop', { session_id: S.sid, cwd: S.cwd, transcript_path: S.tx, last_assistant_message: 'Færdig. 🟢' });
    check('N7 the prompt hook does not hand over an instruction over 6 h old in an open chat: held for the owner',
      !/delivery #/.test(pr.out) && row(dp).status === 'pending' && row(dp).blocked_kind === 'stale', `${pr.out.slice(0, 120)} · ${row(dp).status}/${row(dp).blocked_kind}`);
    check('N7 ...nor does the Stop hook carry it in at the end of a turn', !/delivery #/.test(st.out) && row(ds).status === 'pending' && row(ds).blocked_kind === 'stale', `${st.out.slice(0, 120)} · ${row(ds).status}/${row(ds).blocked_kind}`);
    // the mod took it in time, but its prompt waited in Claude Code's queue behind a long turn: checked again where it would enter
    const M = chat('n7m', { idle: true });
    const dm = send(M.sid, 'Ordre N7 (moddet).').id;
    const m = await hostMod(M.sid);
    for (let i = 0; i < 20 && m.queue.length < 1; i++) await m.tick();
    sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 7 * 3600_000, dm);
    if (m.queue.length) { await m.dispatch(0); await m.resolve(0); }
    const o = row(dm), att = attentionOf(chatOverview({ db: b.db, live: listed() })).find(a => a.session === M.sid);
    check('N7 ...and the mod: when Claude Code dispatches the queued prompt over 6 h after it was sent, it does not enter - back in line and held',
      m.queue.length >= 1 && !m.executed.length && o.status === 'pending' && o.blocked_kind === 'stale' && !o.entered_at && /^gammel levering, godkend eller afvis/.test(att?.line || ''),
      JSON.stringify({ queued: m.queue.length, executed: m.executed.length, status: o.status, kind: o.blocked_kind, att }));
  });

  await guard('N8', async () => {
    const A = chat('n8a', { idle: true }), B = chat('n8b', { idle: true }), C = chat('n8c', { idle: true });
    const t0 = Date.now(), f429 = (c, details) => hook('claude-stop-failure', { session_id: c.sid, transcript_path: c.tx, cwd: c.cwd, hook_event_name: 'StopFailure', error: 'rate_limit', error_details: details, last_assistant_message: 'API Error: Request rejected (429) · rate limit' });
    f429(A, '429 {"type":"error","error":{"type":"rate_limit_error","message":"too many requests"}} retry-after: 30');
    f429(B, '429 {"type":"error","error":{"type":"rate_limit_error","message":"too many requests"}}');
    const reset = Date.now() + 3 * 3600_000, text = `You've hit your 5-hour limit · resets ${fmt12(reset)} (Europe/Copenhagen)`;
    stopFailure(C, text);
    const lu = (c) => Number(b.session(c.sid).limited_until || 0) - t0, minute = (t) => { const x = new Date(t); x.setSeconds(0, 0); return x.getTime(); };
    check('N8 a short 429 that says retry-after 30 holds the chat about 30 s, not an hour', lu(A) >= 25_000 && lu(A) <= 90_000, `${Math.round(lu(A) / 1000)} s`);
    check('N8 ...a 429 with no retry-after: 5 min', lu(B) >= 4.5 * 60_000 && lu(B) <= 6 * 60_000, `${Math.round(lu(B) / 1000)} s`);
    check('N8 guard: the usage limit with its reset time is read as before (to the minute)', Number(b.session(C.sid).limited_until) === minute(reset), `${new Date(Number(b.session(C.sid).limited_until)).toISOString()} vs ${new Date(minute(reset)).toISOString()}`);
  });

  await guard('DA', async () => {
    // The owner 20/11 (gl-2e): the queue's lines are shown in their Danish panel and read aloud - Danish, everyday words, no code words.
    // The bridge keeps its receipts in English (ChatGPT, logs); the overview says them in Danish. Real receipts, real producers:
    const Q = chat('da-q');                                       // closed, 6 min in line: the sweep's «queued for N min: …»
    const dq = send(Q.sid, 'Ordre DA (kø).').id;
    sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 6 * 60_000, dq);
    const W = chat('da-w', { idle: true });                       // three wakes that started nothing
    const dw = send(W.sid, 'Ordre DA (vækning).').id;
    sqlTry('UPDATE deliveries SET woken_at = ?, wake_count = 3 WHERE id = ?', Date.now() - 2 * 60_000, dw);
    const U = chat('da-u');                                       // could not be reopened, three times
    send(U.sid, 'Ordre DA (kan ikke nås).');
    for (let i = 0; i < 3; i++) b.resumeFailed(U.sid, 'No conversation found with session ID: x');
    tools.lifecycleSweep();
    const ov = chatOverview({ db: b.db, live: listed() }), shown = ov.chats.filter(c => c.owner === 'owner' && c.state !== 'needs');   // «needs»: the chat's own words
    const EN = /\b(the|queued|delivered|woken|wake|not delivered|could not|approval|postbud|mod|bridge_\w+|hand-over|reopen\w*|stale)\b/i;
    const lines = [...shown.flatMap(c => [c.reason, c.next]), ...attentionOf(ov).filter(a => shown.some(c => c.session === a.session)).map(a => a.line)];
    const bad = lines.filter(l => EN.test(l) || /\bi for \d/.test(l)), r = (sid) => ov.chats.find(c => c.session === sid)?.reason || '';
    check('DA the queue\'s lines for the owner are Danish everyday words: «sat i kø … intet har startet den», «vækning 3 af 3», «kunne ikke genåbnes» - no English receipt, no code word',
      shown.length >= 3 && !bad.length && /^sat i kø for \d+ min siden, men intet har startet den/.test(r(Q.sid)) && /vækning 3 af 3/.test(r(W.sid)) && /kunne ikke genåbnes/.test(r(U.sid)),
      JSON.stringify({ bad: bad.slice(0, 4), q: r(Q.sid), w: r(W.sid), u: r(U.sid) }));
  });

  // ======== runde 4: delta-reviewet af cf1b83a (M1-M8), prøvehullet, ventetilstanden og spørgsmålets linje ========
  const { daReason } = await import(join(SRC, 'overview.js'));
  const LOGIN = 'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired."}} · Please run /login';
  const authFail = (c) => hook('claude-stop-failure', { session_id: c.sid, transcript_path: c.tx, cwd: c.cwd, hook_event_name: 'StopFailure', error: 'authentication_failed', error_details: LOGIN, last_assistant_message: LOGIN });
  const entry = (c, d, text) => appendFileSync(c.tx, chatLine(c.sid, c.cwd, 'user', `Instruction from the owner, approved in ChatGPT (Computer MCP bridge, delivery #${d}):\n\n${text}`) + '\n');

  await guard('R4M1', async () => {
    // the REAL mod; each turn ends on an expired login (StopFailure authentication_failed, no limit) before the chat answers
    const M = chat('r4m1', { idle: true });
    const text = 'Ordre R4M1 (moddet, login udløbet).', d = send(M.sid, text).id;
    const m = await hostMod(M.sid);
    const seen = []; let paused = null;
    for (let cycle = 0; cycle < 5; cycle++) {
      for (let i = 0; i < 30 && m.queue.length < cycle + 1; i++) await m.tick();
      if (m.queue.length < cycle + 1) { seen.push({ cycle, notTaken: row(d).status }); break; }
      await m.dispatch(cycle); entry(M, d, text); await m.resolve(cycle);
      apiErr(M, LOGIN); authFail(M);
      const o = row(d); seen.push({ cycle, executed: m.executed.length, status: o.status, attempts: o.attempts, retry: o.retry_at ? Math.round((o.retry_at - Date.now()) / 1000) : null });
      if (o.status !== 'pending') break;
      if (cycle === 0) {
        // the pause: 20 s of the mod's 2-s checks take nothing, no inbox file keeps it polling, and it is the system's - no notification
        const q0 = m.queue.length; for (let i = 0; i < 10; i++) await m.tick();
        const ov = chatOverview({ db: b.db, live: listed() }), c = ov.chats.find(x => x.session === M.sid);
        paused = { taken: m.queue.length - q0, inbox: existsSync(join(D.remote, 'inbox', M.sid)), owner: c.owner, reason: c.reason, next: c.next, att: attentionOf(ov).some(a => a.session === M.sid), waitMs: Number(row(d).retry_at) - Date.now(), lc: delivery(d).state };
      }
      sqlTry('UPDATE deliveries SET retry_at = ? WHERE id = ?', Date.now() - 1000, d);   // the 2-min pause is over
    }
    const o = row(d), ov = chatOverview({ db: b.db, live: listed() }), c = ov.chats.find(x => x.session === M.sid), a = attentionOf(ov).find(x => x.session === M.sid);
    console.log(`note: R4M1 ${JSON.stringify(seen)} · paused ${JSON.stringify(paused)}`);
    check('R4M1 a mod delivery whose turns keep ending on an API error that is no limit (an expired login) goes in 3 times, not without end - then failed',
      m.executed.length === 3 && o.status === 'failed' && Number(o.attempts) === 3, JSON.stringify({ executed: m.executed.length, status: o.status, attempts: o.attempts, seen }));
    check('R4M1 ...and it is the owner\'s, a notification, with the reason in Danish (the error and what to do)',
      c.owner === 'owner' && /^fejl fra API'et \(loginnet virker ikke\): gik ind 3 gange uden svar - log ind igen med \/login/.test(a?.line || '') && /\/login/.test(c.reason), JSON.stringify({ owner: c.owner, reason: c.reason, line: a?.line }));
    check('R4M1 ...between the tries a short pause (2 min): the mod takes nothing, no 2-s polling, and it is the system\'s («prøves igen kl. …, forsøg 1 af 3»), not a notification',
      !!paused && paused.taken === 0 && !paused.inbox && paused.owner === 'systemet' && /prøves igen kl\. \d/.test(paused.reason) && /forsøg 1 af 3/.test(paused.reason) && !paused.att && paused.waitMs > 90_000 && paused.waitMs <= 120_000,
      JSON.stringify(paused));
    // guard: a usage limit counts no try (its reset is the wait) - the mod's delivery after a limit stays pending with 0 attempts
    const L = chat('r4m1l', { idle: true });
    const dl = send(L.sid, 'Ordre R4M1 (grænsen).').id;
    b.claim(L.sid, 'mod', process.pid); hook('mod-enter', {}, [String(dl)]); entry(L, dl, 'Ordre R4M1 (grænsen).'); hook('mod-done', {}, [String(dl)]);
    const reset = Date.now() + 3 * 60_000, lt = `You've hit your 5-hour limit · resets ${fmt12(reset)} (Europe/Copenhagen)`;
    apiErr(L, lt, 1500); stopFailure(L, lt);
    check('R4M1 guard: a usage limit counts no try - pending, 0 attempts, no pause of its own (the reset is the wait)', row(dl).status === 'pending' && !Number(row(dl).attempts) && !row(dl).retry_at,
      JSON.stringify({ status: row(dl).status, attempts: row(dl).attempts, retry: row(dl).retry_at }));
  });

  await guard('R4M2', async () => {
    const M = chat('r4m2', { idle: true });
    const d = send(M.sid, 'Ordre R4M2 (fra i går).').id;
    sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 7 * 3600_000, d);
    const m = await hostMod(M.sid);
    for (let i = 0; i < 3 && row(d).blocked_kind !== 'stale'; i++) await m.tick();
    const polls = () => m.runs.filter(r => r.args[0] === 'mod-poll').length, n0 = polls();
    for (let i = 0; i < 10; i++) await m.tick(2_000);                 // 20 s of its 2-s checks, inside one 30-s beat
    const n = polls() - n0, inbox = existsSync(join(D.remote, 'inbox', M.sid));
    check('R4M2 a held old delivery in a chat with the mod: the mod polls at its 30-s beat (at most 1 in 20 s), not at every 2-s check until the owner decides',
      row(d).blocked_kind === 'stale' && n <= 1 && !inbox, JSON.stringify({ kind: row(d).blocked_kind, polls: n, inbox }));
  });

  await guard('R4M3', async () => {
    const X = chat('r4m3', { idle: true });
    const d0 = send(X.sid, 'Ordre R4M3 nr. 0 (kørte lige).').id, d1 = send(X.sid, 'Ordre R4M3 nr. 1 (fra i går).').id;
    const t20 = Date.now() - 20 * 60_000;
    sql("UPDATE deliveries SET status = 'confirmed', via = 'stop-hook', delivered_at = ?, confirmed_at = ?, started_at = ?, started_evidence = 'the Stop hook of the chat (test)' WHERE id = ?", t20, t20, t20, d0);
    sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 7 * 3600_000, d1);
    hook('claude-stop', { session_id: X.sid, cwd: X.cwd, transcript_path: X.tx, last_assistant_message: 'Jeg har kigget på det, og det ser fint ud.' });
    b.postbudBeat();                                                // a postbud that works (the normal case)
    const ov = chatOverview({ db: b.db, live: listed() }), c = ov.chats.find(x => x.session === X.sid), a = attentionOf(ov).find(x => x.session === X.sid);
    check('R4M3 a held old delivery met right after the chat ran another one (no 🟢, the other one open and started) is the owner\'s at once, with a running postbud',
      row(d1).blocked_kind === 'stale' && c.owner === 'owner' && /^gammel levering/.test(a?.line || ''), JSON.stringify({ kind: row(d1).blocked_kind, state: c.state, owner: c.owner, reason: c.reason }));
  });

  await guard('R4M4', async () => {
    const tool = (c, ago, name) => { const tu = `toolu_${randomBytes(8).toString('hex')}`; appendFileSync(c.tx, JSON.stringify({ type: 'assistant', sessionId: c.sid, cwd: c.cwd, timestamp: new Date(Date.now() - ago).toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id: tu, name, input: {} }] } }) + '\n'); old(c.tx, ago); };
    const busy = (c, n) => live([...listed(), { id: c.sid.slice(0, 8), sessionId: c.sid, name: n, cwd: c.cwd, kind: 'interactive', status: 'busy', pid: process.pid, startedAt: Date.now() - 12 * 3600_000 }]);
    const H = chat('r4m4h'), W = chat('r4m4w'); busy(H, 'r4m4h'); busy(W, 'r4m4w');
    tool(H, 3 * 3600_000, 'Bash'); tool(W, 100 * 60_000, 'Agent');
    const ov = chatOverview({ db: b.db, live: listed() }), h = ov.chats.find(x => x.session === H.sid), w = ov.chats.find(x => x.session === W.sid), a = attentionOf(ov).find(x => x.session === H.sid);
    check('R4M4 a tool call that has run for 3 h without an answer is «muligvis hængt (værktøjskald i 3 t)» - ejeren\'s, a notification',
      h.hung && h.owner === 'owner' && /^muligvis hængt \(værktøjskald i 3 t\): Bash har ikke svaret/.test(h.reason) && !!a, JSON.stringify({ state: h.state, owner: h.owner, hung: h.hung, reason: h.reason, att: !!a }));
    check('R4M4 ...under 2 h it is work, said as a duration: «værktøjskaldet Agent har kørt i 100 min» - never «kører siden for … siden»',
      w.state === 'working' && !w.hung && /værktøjskaldet Agent har kørt i 100 min/.test(w.reason) && !/siden for/.test(w.reason + h.reason), JSON.stringify({ state: w.state, reason: w.reason }));
  });

  await guard('R4M5', async () => {
    const O = chat('r4m5', { idle: true });
    const d1 = send(O.sid, 'Ordre R4M5 nr. 1: byg pakken.').id, d2 = send(O.sid, 'Ordre R4M5 nr. 2: udgiv den byggede pakke.').id;
    sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 7 * 3600_000, d1);
    b.claim(O.sid, 'prompt-hook');                                  // meets d1: held - d2 waits behind it
    const held = row(d1).blocked_kind === 'stale' && row(d2).status === 'pending';
    const r = await tools.bridge_send({ session_id: O.sid, instruction: 'Ordre R4M5 nr. 1: byg pakken.', replaces: d1, repeat: true, wait_seconds: 0 });   // «Godkend»
    const t = r.content.map(x => x.text).join('\n'), d3 = Number(/delivery #(\d+)/.exec(t)?.[1]);
    const first = b.claim(O.sid, 'prompt-hook'), second = (b.confirmHandedOver(O.sid), b.claim(O.sid, 'prompt-hook'));
    check('R4M5 «Godkend» (send it again, replaces) puts the approved copy in the old one\'s place: it goes in before the later one that waited behind it',
      held && first?.id === d3 && second?.id === d2 && !/number 2 in that chat's line/.test(t), JSON.stringify({ held, d1: row(d1).status, d2, d3, first: first?.id, second: second?.id, t: t.slice(0, 160) }));
  });

  await guard('R4M6', async () => {
    const q = "You've hit your weekly limit · resets Nov 24 at 6pm (Europe/Copenhagen). Skal jeg vente med udrulningen til da?";
    const forms = ["You've hit your 5-hour limit · resets 11:10pm (Europe/Copenhagen)", "You've hit your weekly limit · resets Nov 24 at 6pm (Europe/Copenhagen)",
      "You've hit your session limit · resets 3:30am (Asia/Makassar)", "You've hit your review limit · resets 4pm (Europe/Copenhagen). Switch to another model to continue."];
    const W = chat('r4m6', { idle: true }); const dw = send(W.sid, 'Ordre R4M6 (venter).').id;
    const before = b.db.prepare('SELECT COUNT(*) n FROM items WHERE session_id = ?').get(W.sid).n;
    hook('claude-stop', { session_id: W.sid, cwd: W.cwd, transcript_path: W.tx, last_assistant_message: q });
    const s = b.session(W.sid), after = b.db.prepare('SELECT COUNT(*) n FROM items WHERE session_id = ?').get(W.sid).n;
    check('R4M6 a chat\'s one-line message that STARTS with the limit text and goes on with a question is its own words: reported, not locked, its delivery handed over',
      after === before + 1 && !s.limited_until && row(dw).status !== 'pending' && !isLimitMessage(q), JSON.stringify({ items: `${before}->${after}`, limited: s.limited_until || null, dw: row(dw).status }));
    check('R4M6 guard: the measured forms (with the tail «Switch to another model to continue.») are still Claude Code\'s own', forms.every(isLimitMessage), JSON.stringify(forms.map(isLimitMessage)));
  });

  await guard('R4M8', async () => {
    const R = chat('r4m8', { idle: true });
    hook('claude-stop-failure', { session_id: R.sid, transcript_path: R.tx, cwd: R.cwd, hook_event_name: 'StopFailure', error: 'rate_limit', error_details: '429 {"type":"error","error":{"type":"rate_limit_error","message":"too many requests"}} retry-after: 30', last_assistant_message: 'API Error: Request rejected (429) · rate limit' });
    const sr = (await tools.bridge_send({ session_id: R.sid, instruction: 'Ordre R4M8.', wait_seconds: 0 })).content.map(x => x.text).join('\n');
    const d = Number(/delivery #(\d+)/.exec(sr)?.[1]), why = tools.waitingDeliveries().find(w => w.delivery === d)?.why || '';
    check('R4M8 a short 429: ChatGPT is told «a short API rate limit (429) … tried again at HH:MM» - no «usage-limit reset»',
      /short API rate limit \(429\)/.test(sr) && /tried again at \d{2}:\d{2}/.test(sr) && !/usage-limit/.test(sr) && /short API rate limit \(429\) - it is tried again at \d{2}:\d{2}/.test(why) && !/usage-limit/.test(why), `${sr.slice(0, 300)} · ${why}`);
    check('R4M8 ...and ejeren «kortvarig spærring (429), prøver igen kl. HH.MM»', /^kortvarig spærring \(429\), prøver igen kl\. \d{2}\.\d{2}$/.test(daReason(why, d)), daReason(why, d));
  });

  await guard('R4M9', async () => {
    // a tool call left without a result in an earlier turn, then the owner typed; now «busy», 40 min silent, NO call open: a hang
    const T = chat('r4m9');
    live([...listed(), { id: T.sid.slice(0, 8), sessionId: T.sid, name: 'r4m9', cwd: T.cwd, kind: 'interactive', status: 'busy', pid: process.pid, startedAt: Date.now() - 3 * 3600_000 }]);
    const tu = `toolu_${randomBytes(8).toString('hex')}`, t = (min) => new Date(Date.now() - min * 60_000).toISOString();
    appendFileSync(T.tx, JSON.stringify({ type: 'assistant', sessionId: T.sid, cwd: T.cwd, timestamp: t(90), message: { role: 'assistant', content: [{ type: 'tool_use', id: tu, name: 'Bash', input: { command: 'npm test' } }] } }) + '\n');
    appendFileSync(T.tx, JSON.stringify({ type: 'user', sessionId: T.sid, cwd: T.cwd, timestamp: t(41), message: { role: 'user', content: 'Stop, gør noget andet.' } }) + '\n');
    old(T.tx, 40 * 60_000);
    const ov = chatOverview({ db: b.db, live: listed() }), c = ov.chats.find(x => x.session === T.sid);
    check('R4M9 a new prompt from the owner ends the tool call left open before it: «busy», 40 min silent, no call open -> «hængt?», ejeren\'s',
      c.hung && c.owner === 'owner' && /hængt\?/.test(c.reason), JSON.stringify({ state: c.state, hung: c.hung, reason: c.reason }));
  });

  await guard('R4M10', async () => {
    const A = chat('r4m10');
    live([...listed(), { id: A.sid.slice(0, 8), sessionId: A.sid, name: 'r4m10', cwd: A.cwd, kind: 'interactive', status: 'waiting', pid: process.pid, startedAt: Date.now() - 3600_000 }]);
    old(A.tx, 3 * 60_000);
    const ov = chatOverview({ db: b.db, live: listed() }), c = ov.chats.find(x => x.session === A.sid), a = attentionOf(ov).find(x => x.session === A.sid);
    check('R4M10 a chat Claude Code lists as «waiting» (a permission prompt or an answer in its window) is ejeren\'s with a notification - never «åben, ledig»',
      c.owner === 'owner' && c.state === 'needs' && c.observed.process === 'waiting' && /venter på dig i sit vindue/.test(a?.line || '') && !/ledig/.test(c.reason) && /^wait:/.test(a?.key || ''),
      JSON.stringify({ state: c.state, owner: c.owner, process: c.observed.process, reason: c.reason, att: a }));
  });

  await guard('R4Q', async () => {
    // gl-2e (the panel's Q3): a canary before the question, in the SAME sentence - the line is the question alone, at most 100 characters
    const SECRET = 'KANARIE-R4Q-9917';
    const Q = chat('r4q', { idle: true });
    b.reportTurn({ agent: 'claude', sessionId: Q.sid, body: `**X · 🟡 venter dit valg**\nAlt er bygget og testet.\n\n${SECRET} \`npm test\` er __grøn__ - se [rapporten](https://x.example/r), og skal jeg ${'så sende det hele videre til prod og '.repeat(4)}nu?`, cwd: Q.cwd });
    const ov = chatOverview({ db: b.db, live: listed() }), a = attentionOf(ov).find(x => x.session === Q.sid), c = ov.chats.find(x => x.session === Q.sid);
    check('R4Q the line of a question is the question itself: no chat text before it, not even in the same sentence (the canary), one line of at most 100 characters',
      !!a && /^Skal jeg så sende det hele videre til prod/.test(a.line) && !a.line.includes(SECRET) && !/rapporten|npm test/.test(a.line) && a.line.length <= 100 && !/\n/.test(a.line) && !String(c.selfReport?.ask || '').includes(SECRET),
      JSON.stringify({ line: a?.line, ask: c.selfReport?.ask }));
  });

  // ======== runde 5: mini-check M1 (9e976bf) - a limit with no reset time read counts as a try; the mod's cap is the bridge's ========
  const CREDITS_1M = 'API Error: Usage credits required for 1M context · run /usage-credits to turn them on, or /model to switch to standard context';
  const OUT_OF_CREDITS = "You're out of usage credits. /model to switch models.";
  const failWith = (c, error, text) => hook('claude-stop-failure', { session_id: c.sid, transcript_path: c.tx, cwd: c.cwd, hook_event_name: 'StopFailure', error, error_details: text, last_assistant_message: text });
  /// time passes: the chat's lock (the 429 guess + 60 s), the pause and the postbud's 5-min wake gap are over
  const later = (c, d) => { sqlTry('UPDATE sessions SET limited_until = ? WHERE session_id = ? AND limited_until IS NOT NULL', Date.now() - 120_000, c.sid); sqlTry('UPDATE deliveries SET retry_at = ? WHERE id = ? AND retry_at IS NOT NULL', Date.now() - 1000, d); sqlTry('UPDATE deliveries SET woken_at = ? WHERE id = ? AND woken_at IS NOT NULL', Date.now() - 6 * 60_000, d); };
  const LINE_NO_RESET = /^grænse fra API'et uden nulstillingstid \(fx usage credits\): gik ind 3 gange - se fejlen i chatten/;

  await guard('R5M1a', async () => {
    // the REAL mod; each turn ends on «out of usage credits», which Claude Code calls rate_limit with no time - the chat restarts once
    const M = chat('r5m1a', { idle: true });
    const text = 'Ordre R5M1a (moddet, ude af credits).', d = send(M.sid, text).id;
    let m = await hostMod(M.sid), executed = 0, paused = null; const seen = [];
    for (let cycle = 0; cycle < 6; cycle++) {
      if (cycle === 2) { executed += m.executed.length; m = await hostMod(M.sid); }   // Claude Code restarted: the mod's own marks are new
      const q0 = m.queue.length;
      for (let i = 0; i < 30 && m.queue.length < q0 + 1 && row(d).status !== 'failed'; i++) await m.tick();
      if (m.queue.length < q0 + 1) { seen.push({ cycle, notTaken: row(d).status }); break; }
      await m.dispatch(q0); entry(M, d, text); await m.resolve(q0);
      apiErr(M, OUT_OF_CREDITS); failWith(M, 'rate_limit', OUT_OF_CREDITS);
      const o = row(d); seen.push({ cycle, status: o.status, attempts: o.attempts, retry: o.retry_at ? Math.round((o.retry_at - Date.now()) / 1000) : null });
      if (o.status !== 'pending') break;
      if (cycle === 0) {
        const ov = chatOverview({ db: b.db, live: listed() }), c = ov.chats.find(x => x.session === M.sid);
        paused = { owner: c.owner, reason: c.reason, att: attentionOf(ov).some(a => a.session === M.sid), waitS: Math.round((Number(o.retry_at) - Date.now()) / 1000), lc: delivery(d).waits_because || delivery(d).state };
      }
      later(M, d);
    }
    executed += m.executed.length;
    const o = row(d), ov = chatOverview({ db: b.db, live: listed() }), c = ov.chats.find(x => x.session === M.sid), a = attentionOf(ov).find(x => x.session === M.sid);
    console.log(`note: R5M1a ${JSON.stringify(seen)} · paused ${JSON.stringify(paused)}`);
    check('R5M1a a rate_limit that names no reset time (out of usage credits) by the mod\'s way, with a chat restart: 3 entries, then failed - not without end',
      executed === 3 && o.status === 'failed' && Number(o.attempts) === 3, JSON.stringify({ executed, status: o.status, attempts: o.attempts, seen }));
    check('R5M1a ...between the tries it is the system\'s («forsøg 1 af 3»), at least the 429 guess (5 min + 60 s), no notification',
      !!paused && paused.owner === 'systemet' && /forsøg 1 af 3/.test(paused.reason) && /grænse uden nulstillingstid/.test(paused.reason) && !paused.att && paused.waitS >= 5 * 60 && paused.waitS <= 6 * 60 + 5, JSON.stringify(paused));
    check('R5M1a ...and then the owner\'s, a notification, the reason in Danish within the 100-character line (what it is and what to do)',
      c.owner === 'owner' && LINE_NO_RESET.test(a?.line || '') && (a?.line || '').length <= 100, JSON.stringify({ owner: c.owner, reason: c.reason, line: a?.line }));
  });

  await guard('R5M1b', async () => {
    // the prompt hook's way: the postbud wakes an idle chat without a mod; «Usage credits required for 1M context» (rate_limit, no time)
    const P = chat('r5m1b', { idle: true });
    const d = send(P.sid, 'Ordre R5M1b (vækning, 1M-kontekst kræver credits).').id;
    let entered = 0; const seen = [];
    for (let cycle = 0; cycle < 6; cycle++) {
      later(P, d);
      const w = (poll(['--only', P.name]).j.wake || []).find(x => x.delivery === d);
      if (!w) { seen.push({ cycle, wake: false, status: row(d).status }); continue; }
      if (!hook('postbud-claim', {}, [String(d)]).j.ok) { seen.push({ cycle, claim: false }); continue; }
      const pr = hook('claude-prompt', { session_id: P.sid, cwd: P.cwd, transcript_path: P.tx, prompt: WAKE(d) });
      if (new RegExp(`delivery #${d}\\b`).test(pr.out)) entered++;
      apiErr(P, CREDITS_1M, 300); failWith(P, 'rate_limit', CREDITS_1M);
      const o = row(d); seen.push({ cycle, entered, status: o.status, attempts: o.attempts, wakes: o.wake_count });
    }
    const o = row(d), ov = chatOverview({ db: b.db, live: listed() }), c = ov.chats.find(x => x.session === P.sid), a = attentionOf(ov).find(x => x.session === P.sid);
    console.log(`note: R5M1b ${JSON.stringify(seen)}`);
    check('R5M1b the same by the prompt hook\'s way (the postbud wakes it): 3 entries, then failed for the owner with a notification - not a wake every ~6 min without end',
      entered === 3 && o.status === 'failed' && Number(o.attempts) === 3 && c.owner === 'owner' && LINE_NO_RESET.test(a?.line || ''), JSON.stringify({ entered, status: o.status, attempts: o.attempts, owner: c.owner, line: a?.line, seen }));
  });

  await guard('R5M1c', async () => {
    // a limit whose reset was READ and lies ahead is a wait: no try counted, its wakes start over (a 429 with retry-after, the 5-hour
    // limit with its time); a reset time already passed when the turn failed is no wait (the reset did not come): it counts
    const one = (name, error, text) => {
      const P = chat(name, { idle: true });
      const d = send(P.sid, `Ordre ${name}.`).id;
      b.claim(P.sid, 'prompt-hook');
      sqlTry('UPDATE deliveries SET wake_count = 2 WHERE id = ?', d);
      apiErr(P, text, 300); failWith(P, error, text);
      const o = row(d); return { status: o.status, attempts: Number(o.attempts) || 0, wakes: Number(o.wake_count) || 0, retry: !!o.retry_at };
    };
    const ra = one('r5m1c-ra', 'rate_limit', 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"too many requests"}} retry-after: 30');
    const lim = one('r5m1c-lim', 'rate_limit', `You've hit your 5-hour limit · resets ${fmt12(Date.now() + 3 * 3600_000)} (Europe/Copenhagen)`);
    const past = one('r5m1c-past', 'rate_limit', `You've hit your 5-hour limit · resets ${fmt12(Date.now() - 5 * 60_000)} (Europe/Copenhagen)`);
    const guess = one('r5m1c-guess', 'rate_limit', 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"too many requests"}}');
    check('R5M1c guard: a limit with its reset time read and ahead counts no try and its wakes start over (429 with retry-after, the 5-hour limit with its time)',
      [ra, lim].every(x => x.status === 'pending' && x.attempts === 0 && x.wakes === 0 && !x.retry), JSON.stringify({ ra, lim }));
    check('R5M1c ...a reset time already passed when the turn failed counts as a try (its pause is the wait), as N8\'s 5-min guess does',
      [past, guess].every(x => x.status === 'pending' && x.attempts === 1 && x.wakes === 2 && x.retry), JSON.stringify({ past, guess }));
  });

  await guard('R5M1d', async () => {
    // the mod's own cap (3 give-backs) is the bridge's count: limits WITH a time (no try counted by the bridge) keep giving it back, and
    // the chat process restarts after 2 - the new process does not start its own count over (before: 4 per process, 3 more per restart)
    const M = chat('r5m1d', { idle: true });
    const text = 'Ordre R5M1d (moddet, grænsen igen og igen).', d = send(M.sid, text).id;
    let m = await hostMod(M.sid), executed = 0; const seen = [];
    for (let cycle = 0; cycle < 7; cycle++) {
      if (cycle === 2) { executed += m.executed.length; m = await hostMod(M.sid); }
      const q0 = m.queue.length;
      for (let i = 0; i < 30 && m.queue.length < q0 + 1 && row(d).status !== 'failed'; i++) await m.tick();
      if (m.queue.length < q0 + 1) { seen.push({ cycle, notTaken: row(d).status, attempts: row(d).attempts }); break; }
      await m.dispatch(q0); entry(M, d, text); await m.resolve(q0);
      const lt = `You've hit your 5-hour limit · resets ${fmt12(Date.now() + 3 * 60_000)} (Europe/Copenhagen)`;
      apiErr(M, lt, 1500); failWith(M, 'rate_limit', lt);
      const o = row(d); seen.push({ cycle, status: o.status, attempts: o.attempts, returns: o.mod_returns });
      sqlTry('UPDATE sessions SET limited_until = ? WHERE session_id = ?', Date.now() - 2 * 60_000, M.sid);   // the limit has reset
    }
    executed += m.executed.length;
    const o = row(d), ov = chatOverview({ db: b.db, live: listed() }), a = attentionOf(ov).find(x => x.session === M.sid);
    console.log(`note: R5M1d ${JSON.stringify(seen)} · ${JSON.stringify({ status: o.status, attempts: o.attempts, error: o.error, line: a?.line })}`);
    check('R5M1d the mod\'s cap is the bridge\'s count: with a chat restart after 2 entries it lets the delivery in 4 times in all (the first + 3 give-backs), not 5 or more',
      executed === 4 && Number(o.mod_returns) === 4, JSON.stringify({ executed, returns: o.mod_returns, status: o.status, seen }));
    check('R5M1d ...after the cap it is let go (mod-drop, counted by the bridge) and ends failed for the owner, said in Danish',
      o.status === 'failed' && /^fejl eller grænse fra API'et 4 gange, før chatten svarede - modulet lukker den ikke ind igen/.test(a?.line || ''), JSON.stringify({ status: o.status, error: o.error, line: a?.line }));
  });

  await guard('R5S', async () => {
    // panel review D2: askOf turned the marks into spaces before anything redacted - «AKIA**KEY**» became «AKIA KEY» in the line
    const keys = { akia_md: ['QWERTYUIOPASDFGH', (k) => `AKIA**${k}**`], ghp_md: ['Q1w2E3r4T5y6U7i8O9p0A1s2D3f4G5h6J7k8', (k) => `ghp_**${k}**`],
      akia_link: ['ZXCVBNMLKJHGFDSA', (k) => `AKIA[${k}](https://x.example)`], akia_pipe: ['POIUYTREWQLKJHGF', (k) => `AKIA|${k}`],
      akia_us: ['MNBVCXZASDFGHJKL', (k) => `AKIA__${k}__`], akia_it: ['LKJHGFDSAPOIUYTR', (k) => `AKIA_${k}_`] };
    const made = Object.entries(keys).map(([name, [k, form]]) => {
      const C = chat(`r5s-${name}`, { idle: true });
      b.reportTurn({ agent: 'claude', sessionId: C.sid, body: `**S · 🟡 venter dit valg**\nAlt er klar.\n\nSkal jeg bruge ${form(k)} til upload nu?`, cwd: C.cwd });
      return { name, k, sid: C.sid };
    });
    const ov = chatOverview({ db: b.db, live: listed() }), att = attentionOf(ov), said = tools.bridge_overview({}).content.map(x => x.text).join('\n');
    const seen = made.map(({ name, k, sid }) => {
      const c = ov.chats.find(x => x.session === sid), a = att.find(x => x.session === sid);
      return { name, line: a?.line, ask: c?.selfReport?.ask, inLine: (a?.line || '').includes(k), inOverview: JSON.stringify(c).includes(k), inChatGPT: said.includes(k) };
    });
    check('R5S a key with markup inside the QUESTION is redacted in the notification, the overview and ChatGPT\'s bridge_overview - for **, a link, |, __ and _',
      seen.every(x => !x.inLine && !x.inOverview && !x.inChatGPT), JSON.stringify(seen.filter(x => x.inLine || x.inOverview || x.inChatGPT)));
    check('R5S ...and the line is still the question itself, with the key as [REDACTED]',
      seen.every(x => x.line === 'Skal jeg bruge [REDACTED] til upload nu?' && x.ask === x.line), JSON.stringify(seen.map(x => x.line)));
  });

  await guard('R4M7', async () => {
    // LAST: the real emergency STOP (revocation.js revoke) fails every hand-over that has not started - in every chat of this queue
    const { revoke } = await import(join(SRC, 'revocation.js'));
    const X = chat('r4m7', { idle: true });
    const d = send(X.sid, 'Ordre R4M7 (før nødstoppet).').id;
    b.claim(X.sid, 'stop-hook');
    const epoch = Number(b.db.prepare("SELECT v FROM orchestration WHERE k = 'stop_epoch'").get()?.v || 0) + 1;
    b.db.exec('BEGIN IMMEDIATE'); try { revoke(b.db, epoch); b.db.exec('COMMIT'); } catch (e) { b.db.exec('ROLLBACK'); throw e; }
    const ov = chatOverview({ db: b.db, live: listed() }), c = ov.chats.find(x => x.session === X.sid), a = attentionOf(ov).find(x => x.session === X.sid);
    check('R4M7 after the owner\'s emergency STOP the queue says so in Danish, as their own stop - not «levering #N sidder fast»',
      row(d).status === 'failed' && /^Emergency STOP/.test(row(d).error || '') && /^du trykkede nødstop, så ja'et gælder ikke længere/.test(a?.line || '') && !/sidder fast/.test(c.reason), JSON.stringify({ status: row(d).status, error: row(d).error, reason: c.reason, line: a?.line }));
  });

  check('no model call anywhere', calls('MODEL').length === 0, JSON.stringify(calls('MODEL')));
} catch (e) {
  check(`the test itself did not fail: ${e.message}`, false, e.stack);
} finally {
  try { b.close(); } catch { /* closed */ }
}
console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'ALT BESTAAET');
done(fails.length ? 1 : 0);
