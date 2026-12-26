// B11 / K2 (masterplan v7 F1, ejeren: «køen er ærlig»): DIAGNOSE-722 §7 T4-T10 - the root causes RC2-RC5 behind the
// deliveries that waited without a word (#663 23 min, #578-#695 for days, #720 until the owner typed).
//   T4  unreachable-session-gets-a-final-state        RC3: a closed chat whose reopen fails is «kan ikke nås» after 3 tries (still
//                                                     queued), no longer offered, no postbud started for it, the reason is Claude's own
//   T5  resume-runs-in-the-conversations-folder       RC3: a chat whose last hook stood in …/sub/lyd is reopened where it was registered,
//                                                     and its delivery goes in through the prompt hook after the wake
//   T6  no-head-of-line-across-chats-on-reopen        RC3: a closed chat that cannot be reopened never holds another closed chat back
//   T7  parked-wake-is-a-failed-wake                  RC2: a wake accepted but answered by no turn within 60 s is a blocked receipt at
//                                                     once, at most 3 wakes, and bridge_delivery names the next step
//   T8  limit-stopped-chat-is-woken-after-the-reset   RC2: «You've hit your … limit · resets <t>» - no wake (and no hand-over) before the
//                                                     reset, ChatGPT is told the reset time, then exactly one wake
//   T8b limit-ends-the-turn-with-StopFailure          RC2 (review B11 F1): the command install-hooks writes for StopFailure, fired with that
//                                                     hook's input: what the wake handed over goes back in line, then a wake after the reset
//   T9a wedged-mod-submit-is-released                 RC4: the REAL mod (register.ts) holding a prompt that never goes in lets go after
//                                                     15 min, polls normally again, and the next ones go in, in order, each once
//   T9b held-mod-does-not-silence-the-hooks           RC4: a typed prompt in a chat whose mod is wedged gets the waiting instruction
//                                                     (oldest first), and the mod's late copy can never run as well
//   T10 queued-prompt-is-not-proof-of-entry           RC5: a prompt only in Claude Code's queue is neither started nor confirmed
// with guards that must stay green on 27ad04b too (G7 an answered wake, G9 a working chat's long hold, G10 a prompt that entered).
//
// Isolated as test/remote-postbud-zombie.mjs: temp HOME, CMCP_REMOTE_DIR and CMCP_STATE_DIR in $TMPDIR; a stand-in `claude` first
// on PATH and in CMCP_CLAUDE_BIN (it never calls a model); C's isolation shim in this process and every Node child; a loopback
// stand-in gateway identity for the hooks, and the real gateway (port 0) only in T4g. A pre-flight ABORTS (exit 2) before anything
// runs if the real ~/.local/state/computer-mcp, the real home or the real claude could be used.
// K2_ONLY=T4,T7 runs those parts. Exit 1 = DUMP.
process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the Danish texts (English is the default); children inherit it
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, realpathSync, utimesSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { userInfo } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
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
/// the postbud's claim on a wake, again when its hook could not check Remote in time (`held`) - as the postbud's next round would
const wakeClaim = (id) => { let r; for (let i = 0; i < 6; i++) { r = hook('postbud-claim', {}, [String(id)]); if (!r.j.held) return r; spawnSync('/bin/sleep', ['1']); } return r; };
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
const only = process.env.K2_ONLY ? new Set(process.env.K2_ONLY.split(',')) : null;
const part = (id) => !only || only.has(id);

try {
  gw = await fakeGateway();

  // ======== T4 unreachable-session-gets-a-final-state (RC3) ========
  let X4 = null, D4 = [];
  await guard(only && !only.has('T4') && only.has('T4g') ? 'T4g' : 'T4', async () => {
    X4 = chat('x4');                                             // closed: not in Claude's list; its reopen always fails (no home)
    D4 = [send(X4.sid, 'Ordre 1 til X4.').id, send(X4.sid, 'Ordre 2 til X4.').id];
    // rounds until 3 reopens have been tried (a poll a loaded Mac answers «held» offers nothing - the postbud just polls again),
    // then 2 rounds more: none of them may offer it again
    const offered = [], resumes = [];
    let after3 = 0;
    for (let round = 1; round <= 10 && after3 < 2; round++) {
      if (offered.length >= 3) after3++;
      const p = poll(['--resume-closed', '--only', 'chat x4']).j;
      const mine = (p.resume || []).find(r => r.sessionId === X4.sid);
      if (mine) { offered.push({ round, delivery: mine.delivery, after3: offered.length >= 3 }); resumes.push(hook('postbud-resume', {}, [X4.sid])); }
      // the clock: its reopen claim (2 min) and the pause after a failure (2 -> 10 min) have passed
      sql('UPDATE sessions SET opening_at = ? WHERE session_id = ?', Date.now() - 3 * 60_000, X4.sid);
      sqlTry('UPDATE sessions SET resume_failed_at = ? WHERE session_id = ?', Date.now() - 11 * 60_000, X4.sid);
    }
    const d1 = row(D4[0]), d2 = row(D4[1]), s = b.session(X4.sid);
    check('T4 unreachable-session-gets-a-final-state: the closed chat is offered for reopening at most 3 times, then no more (2 more rounds)',
      offered.length >= 1 && offered.length <= 3 && !offered.some(o => o.after3) && after3 === 2, JSON.stringify(offered));
    check('T4 ...a failed reopen says so, with Claude\'s own words (exit code + stderr), never a silent «ok»',
      resumes.length >= 1 && resumes.every(r => r.j.ok === false && /No conversation found/.test(r.j.error || '')) && /No conversation found/.test(s.resume_error || ''),
      JSON.stringify(resumes.map(r => r.out)) + ' · ' + s.resume_error);
    check('T4 ...after 3 failures both deliveries are blocked «unreachable», with the reason and the next step - and still queued (nothing lost)',
      [d1, d2].every(d => d.status === 'pending' && d.blocked_kind === 'unreachable' && /could not be reopened \(3 tries/.test(d.blocked_reason || '') && /No conversation found/.test(d.blocked_reason) && /bridge_open_visible/.test(d.blocked_reason)),
      JSON.stringify([d1, d2].map(d => [d.status, d.blocked_kind, d.blocked_reason])));
    const lc = delivery(D4[0]), need = tools.wakeNeeded();
    check('T4 ...bridge_delivery: blocked, the reason is «could not be reopened», never «the gateway starts it within about a minute»',
      lc.state === 'blocked' && lc.receipts.blocked_kind === 'unreachable' && /could not be reopened/.test(lc.receipts.reason) && !/within about a minute/.test(JSON.stringify(lc)), JSON.stringify(lc));
    check('T4 ...nothing asks the gateway to start a postbud for them (wakeNeeded)', !need.some(n => D4.includes(n.delivery)), JSON.stringify(need));
    // a takeover still moves them (still queued), and the chat seen running again clears the mark
    check('T4 ...the chat seen running again is reachable again: its own hook clears «unreachable»',
      (() => { const c = chat('x4b'); const dx = send(c.sid, 'Ordre til X4b.').id; if (!b.markUnreachable) return false; b.markUnreachable(c.sid, 'test'); hook('claude-stop', { session_id: c.sid, cwd: c.cwd, transcript_path: c.tx, last_assistant_message: 'Et trin.' }); return row(dx).blocked_kind !== 'unreachable'; })());
  });

  // ======== T5 resume-runs-in-the-conversations-folder (RC3) ========
  await guard('T5', async () => {
    const sid = randomUUID(), proj = join(D.proj, 'y5'), lyd = join(proj, 'sub', 'lyd'); mkdirSync(lyd, { recursive: true });
    const dir = join(D.projects, proj.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(dir, { recursive: true });
    const tx = join(dir, `${sid}.jsonl`); writeFileSync(tx, chatLine(sid, proj, 'user', 'Start y5') + '\n');
    homes({ [sid]: proj });
    hook('claude-start', { session_id: sid, cwd: proj, transcript_path: tx }, [], { CMCP_BRIDGE: '1', CMCP_BRIDGE_LABEL: 'chat y5', CMCP_BRIDGE_WAIT: '0' });
    hook('claude-stop', { session_id: sid, cwd: lyd, transcript_path: tx, last_assistant_message: 'Lydfilerne er lagt i sub/lyd.' });
    const drifted = b.session(sid)?.cwd;
    const d1 = send(sid, 'Ordre til Y5.').id;
    const p = poll(['--resume-closed', '--only', 'chat y5']).j, r = (p.resume || []).find(x => x.sessionId === sid);
    check('T5 resume-runs-in-the-conversations-folder: the chat\'s last hook stood in …/sub/lyd (setup), and the reopen is offered in its OWN folder',
      drifted === lyd && r?.cwd === proj, `last cwd ${drifted} · offered ${r?.cwd}`);
    const res = hook('postbud-resume', {}, [sid]);
    const resumedIn = calls('resume').filter(c => c.argv.includes(sid)).map(c => c.cwd);
    check('T5 ...claude --bg --resume runs in that folder, and the chat runs again', res.j.ok === true && resumedIn.length === 1 && realpathSync(resumedIn[0]) === realpathSync(proj) && listed().some(l => l.sessionId === sid),
      `${res.out} · ${JSON.stringify(resumedIn)}`);
    const w = poll(['--only', 'chat y5']).j, wk = (w.wake || []).find(x => x.sessionId === sid);
    const claimed = wk ? wakeClaim(d1).j.ok : false;
    if (claimed) hook('postbud-woke', {}, [String(d1), 'ok']);
    const pr = hook('claude-prompt', { session_id: sid, cwd: proj, transcript_path: tx, prompt: WAKE(d1) });
    const ctx = pr.j?.hookSpecificOutput?.additionalContext || '';
    check('T5 ...end to end: the reopened chat is woken for it, and its prompt hook takes delivery #N into that same conversation',
      wk?.delivery === d1 && claimed === true && ctx.includes(`delivery #${d1})`) && row(d1).status === 'handed_over' && row(d1).via === 'prompt-hook', `${JSON.stringify(wk)} · ${pr.out.slice(0, 200)} · ${JSON.stringify(row(d1))}`);
    live(listed().filter(l => l.sessionId !== sid));              // closed again (else the next part's reopen waits for it: one at a time)
  });

  // ======== T6 no-head-of-line-across-chats-on-reopen (RC3) ========
  await guard('T6', async () => {
    const X = chat('t6x'), Y = chat('t6y');            // label prefix «chat t6»: this part's two chats only
    homes({ [Y.sid]: Y.cwd });                                    // Y can be reopened, X cannot
    const d1 = send(X.sid, 'Ordre 1 til X6 (den ældste).').id, d2 = send(Y.sid, 'Ordre til Y6.').id, d3 = send(X.sid, 'Ordre 2 til X6.').id;
    const rounds = [];
    let resumedY = null;
    for (let round = 1; round <= 3 && !resumedY; round++) {
      const p = poll(['--resume-closed', '--only', 'chat t6']).j;
      rounds.push((p.resume || []).map(r => `${r.sessionId === X.sid ? 'X' : r.sessionId === Y.sid ? 'Y' : '?'}#${r.delivery}`));
      for (const r of p.resume || []) { const o = hook('postbud-resume', {}, [r.sessionId]).j; if (r.sessionId === Y.sid && o.ok) resumedY = round; }
    }
    check('T6 no-head-of-line-across-chats-on-reopen: Y (newer, reopenable) is reopened within 2 rounds although X (older) keeps failing',
      resumedY != null && resumedY <= 2, JSON.stringify(rounds));
    let handed = false;
    for (let round = 1; round <= 3 && !handed; round++) {
      const w = poll(['--only', 'chat t6']).j, wk = (w.wake || []).find(x => x.sessionId === Y.sid);
      if (wk && wakeClaim(wk.delivery).j.ok) {
        hook('postbud-woke', {}, [String(wk.delivery), 'ok']);
        hook('claude-prompt', { session_id: Y.sid, cwd: Y.cwd, transcript_path: Y.tx, prompt: WAKE(wk.delivery) });
      }
      handed = row(d2).status === 'handed_over';
    }
    check('T6 ...Y\'s delivery is handed over within 3 rounds', handed, JSON.stringify(row(d2)));
    live(listed().filter(l => l.sessionId !== Y.sid));
    check('T6 ...X\'s own order holds: only its oldest (#D1) is ever offered, and #D1 still comes before #D3',
      rounds.flat().filter(r => r.startsWith('X')).every(r => r === `X#${d1}`) && b.pendingFor(X.sid)?.id === d1 && row(d3).status === 'pending', JSON.stringify(rounds));
  });

  // ======== T7 parked-wake-is-a-failed-wake (RC2) ========
  await guard('T7', async () => {
    const E = chat('e7', { idle: true });
    const d1 = send(E.sid, 'Ordre til E7.').id;
    let claims = 0, afterFirst = null;
    for (let cycle = 1; cycle <= 4; cycle++) {
      const p = poll().j;
      const listedWake = (p.wake || []).some(w => w.delivery === d1);
      const ok = wakeClaim(d1).j.ok === true;
      if (ok) { claims++; hook('postbud-woke', {}, [String(d1), 'ok']); }   // the peer message was accepted ... and no prompt hook follows
      if (cycle === 1) {
        sql('UPDATE deliveries SET woken_at = ? WHERE id = ?', Date.now() - 61_000, d1);   // 61 s later, no turn
        tools.lifecycleSweep();
        afterFirst = { ...row(d1), listedWake };
      }
      sql('UPDATE deliveries SET woken_at = ? WHERE id = ?', Date.now() - 5 * 60_000 - 1000, d1);   // the next wake is due
    }
    check('T7 parked-wake-is-a-failed-wake: one sweep 60 s after an accepted wake that started no turn gives a blocked receipt «did not start a turn» (wake 1 of 3)',
      afterFirst?.listedWake && afterFirst.blocked_kind === 'delivery' && /did not start a turn/.test(afterFirst.blocked_reason || '') && /wake 1 of 3/.test(afterFirst.blocked_reason), JSON.stringify(afterFirst));
    check('T7 ...at most 3 wakes are claimed for the delivery (4 cycles)', claims === 3, `${claims} claims`);
    tools.lifecycleSweep();
    const lc = delivery(d1);
    check('T7 ...after the 3rd: bridge_delivery says blocked, why, and the next step (the owner writes in the chat, or bridge_open_visible)',
      lc.state === 'blocked' && /did not start a turn/.test(lc.receipts.reason) && /wake 3 of 3/.test(lc.receipts.reason) && /the owner writes in the chat/.test(lc.receipts.reason) && lc.receipts.status === 'pending', JSON.stringify(lc));
    check('T7 ...and the gateway is not asked to start a postbud for it any more', !tools.wakeNeeded().some(n => n.delivery === d1), JSON.stringify(tools.wakeNeeded()));
    // G7 (guard, green on 27ad04b too): a wake the chat ANSWERS within 60 s is no failed wake - no blocked receipt
    const E2 = chat('e7b', { idle: true });
    const g1 = send(E2.sid, 'Ordre til E7b.').id;
    poll(); wakeClaim(g1); hook('postbud-woke', {}, [String(g1), 'ok']);
    const pr = hook('claude-prompt', { session_id: E2.sid, cwd: E2.cwd, transcript_path: E2.tx, prompt: WAKE(g1) });
    sql('UPDATE deliveries SET woken_at = ? WHERE id = ?', Date.now() - 61_000, g1);
    tools.lifecycleSweep();
    check('G7 guard: a wake answered by the chat\'s prompt hook within 60 s is delivered, with no blocked receipt',
      row(g1).status === 'handed_over' && row(g1).via === 'prompt-hook' && !row(g1).blocked_at && /delivery #/.test(pr.out), JSON.stringify(row(g1)));
  });

  // ======== T8 limit-stopped-chat-is-woken-after-the-reset (RC2) ========
  await guard('T8', async () => {
    const L = chat('l8', { idle: true });
    const d0 = send(L.sid, 'Ordre der ventede, da grænsen ramte.').id;
    const reset = Date.now() + 2 * 60_000;
    const stop = hook('claude-stop', { session_id: L.sid, cwd: L.cwd, transcript_path: L.tx, last_assistant_message: `You've hit your 5-hour limit · resets ${fmt12(reset)}` });
    check('T8 limit-stopped-chat-is-woken-after-the-reset: the Stop hook of a turn that ended on the limit hands nothing over (it could not work on it)',
      row(d0).status === 'pending' && !/delivery #/.test(stop.out), `${row(d0).status} · ${stop.out.slice(0, 120)}`);
    const p1 = poll().j;
    const why = tools.waitingDeliveries().find(w => w.delivery === d0)?.why || '', lc = delivery(d0);
    check('T8 ...first poll before the reset: no wake, and the reason names the reset time',
      !(p1.wake || []).some(w => w.sessionId === L.sid) && /usage-limit reset at/.test(why) && why.includes(hhmm(reset)) && (lc.waits_because || '').includes(hhmm(reset)), `${JSON.stringify(p1.wake)} · ${why}`);
    // ChatGPT's own answer when it sends one more instruction to the limited chat: when it goes in - no «NOT verified yet»
    const sendR = (await tools.bridge_send({ session_id: L.sid, instruction: 'En ordre mere, mens grænsen gælder.', wait_seconds: 0 })).content.map(x => x.text).join('\n');
    check('T8 ...bridge_send to it says it waits for the usage-limit reset at HH:MM (not before), and starts nothing',
      /usage-limit reset at/.test(sendR) && sendR.includes(hhmm(reset)) && !/NOT verified yet/.test(sendR), sendR.slice(0, 400));
    // the clock: the reset was 2 min ago (the parser reads a time just passed as today, not tomorrow - checked below)
    sqlTry('UPDATE sessions SET limited_until = ? WHERE session_id = ?', Date.now() - 2 * 60_000, L.sid);
    const p2 = poll().j, w2 = (p2.wake || []).filter(w => w.sessionId === L.sid);
    const c2 = w2.length ? wakeClaim(w2[0].delivery).j.ok : false;
    const p3 = poll().j;
    check('T8 ...after the reset: exactly one wake', w2.length === 1 && w2[0].delivery === d0 && c2 === true && !(p3.wake || []).some(w => w.sessionId === L.sid), `${JSON.stringify(w2)} · claim ${c2} · then ${JSON.stringify(p3.wake)}`);
    const at = new Date(2026, 10, 20, 22, 30).getTime(), u = (t, a = at) => (limitResetOf ? limitResetOf(t, a) : undefined);
    check('T8 ...the reset is read as measured 11-12/11: «resets 11:10pm» at 22:30 = 23:10 today; «resets 6am» = 06:00 tomorrow; 2 min ago = just passed (not tomorrow); a date; an unknown time = 1 h; no limit = none',
      u("You've hit your 5-hour limit · resets 11:10pm")?.until === new Date(2026, 10, 20, 23, 10).getTime()
      && u("You've hit your weekly limit · resets 6am")?.until === new Date(2026, 10, 21, 6, 0).getTime()
      && u("You've hit your 5-hour limit · resets 10:28pm")?.until === new Date(2026, 10, 20, 22, 28).getTime()
      && u("You've hit your weekly limit · resets Nov 24, 6am")?.until === new Date(2026, 10, 24, 6, 0).getTime()
      && u("You've hit your limit · resets soon")?.known === false && u('Alt er bygget. 🟢') === null);
  });

  // ======== T8b limit-ends-the-turn-with-StopFailure (RC2, review B11 F1) ========
  // Claude Code 2.1.32x runs StopFailure INSTEAD of Stop when a usage limit ends the turn (its own hook list: «Fires instead of Stop
  // when an API error (rate limit, auth failure, etc.) ended the turn»; input error, error_details, last_assistant_message). This part
  // fires EXACTLY the command install-hooks writes for StopFailure, through a shell, with that input - never the Stop hook.
  await guard('T8b', async () => {
    const settings = join(TMP, 'settings.json');
    const inst = spawnSync(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'bridge', 'install-hooks'], { env: { ...ENV, CMCP_CLAUDE_SETTINGS: settings }, encoding: 'utf8', timeout: 60_000 });
    const hooksCfg = json(existsSync(settings) ? readFileSync(settings, 'utf8') : '{}').hooks || {};
    const ours = (ev) => (hooksCfg[ev] || []).flatMap(g => g.hooks || []).filter(h => /bridge-hook\.js/.test(h.command || ''));
    const sf = ours('StopFailure')[0]?.command || '';
    check('T8b limit-ends-the-turn-with-StopFailure: install-hooks puts ONE bridge hook on StopFailure (beside Stop, UserPromptSubmit, SessionStart)',
      inst.status === 0 && ours('StopFailure').length === 1 && / claude-stop-failure$/.test(sf) && ours('Stop').length === 1 && !/claude-stop-failure/.test(ours('Stop')[0].command), `${inst.status} · ${JSON.stringify(Object.fromEntries(Object.keys(hooksCfg).map(k => [k, ours(k).map(h => h.command.split(' ').pop())])))}`);
    const fireStopFailure = (c, text) => spawnSync('/bin/sh', ['-c', sf], { env: ENV, encoding: 'utf8', timeout: 60_000,
      input: JSON.stringify({ session_id: c.sid, transcript_path: c.tx, cwd: c.cwd, hook_event_name: 'StopFailure', error: 'rate_limit', error_details: text, last_assistant_message: text }) });
    const apiError = (c, text) => appendFileSync(c.tx, JSON.stringify({ type: 'assistant', sessionId: c.sid, cwd: c.cwd, timestamp: new Date(Date.now() + 500).toISOString(), isApiErrorMessage: true, message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n');
    // L: woken for its delivery, the prompt hook hands it over, and the very first API call meets the limit
    const L = chat('l8b', { idle: true });
    const d1 = send(L.sid, 'Ordre der ramte grænsen.').id;
    poll(['--only', 'chat l8b']); wakeClaim(d1); hook('postbud-woke', {}, [String(d1), 'ok']);
    const pr = hook('claude-prompt', { session_id: L.sid, cwd: L.cwd, transcript_path: L.tx, prompt: WAKE(d1) });
    const reset = Date.now() + 3 * 60_000, text = `You've hit your 5-hour limit · resets ${fmt12(reset)} (Europe/Copenhagen)`;
    apiError(L, text);
    const handed = { ...row(d1) };
    const r = fireStopFailure(L, text);
    const back = { ...row(d1) }, sl = b.session(L.sid);
    check('T8b ...the delivery the wake handed over in that turn goes back in line (pending, not started, its wakes start over), and the chat waits for the reset',
      handed.status === 'handed_over' && /delivery #/.test(pr.out) && r.status === 0 && back.status === 'pending' && !back.started_at && !back.delivered_at && (back.wake_count || 0) === 0
      && /usage-limit reset at/.test(back.error || '') && Math.abs((sl.limited_until || 0) - new Date(new Date(reset).setSeconds(0, 0)).getTime()) < 60_000,
      `${JSON.stringify({ handed: handed.status, back: [back.status, back.started_at, back.wake_count, back.error], limited: sl.limited_until && new Date(sl.limited_until).toISOString() })} · ${r.stderr.slice(0, 200)}`);
    const p1 = poll(['--only', 'chat l8b']).j, why = tools.waitingDeliveries().find(w => w.delivery === d1)?.why || '';
    check('T8b ...no wake before the reset, and ChatGPT is told the reset time', !(p1.wake || []).length && why.includes(hhmm(reset)), `${JSON.stringify(p1.wake)} · ${why}`);
    sqlTry('UPDATE sessions SET limited_until = ? WHERE session_id = ?', Date.now() - 2 * 60_000, L.sid);
    const p2 = poll(['--only', 'chat l8b']).j;
    check('T8b ...after the reset: it is woken for it again', (p2.wake || []).some(w => w.delivery === d1), JSON.stringify(p2.wake));
    // an approved action handed over in a turn that met the limit never ran: its yes stays good (not «a new request is needed»)
    const A = chat('a8b', { idle: true });
    b.register({ agent: 'claude', sessionId: A.sid, label: 'chat a8b', cwd: A.cwd, transcript: A.tx, waitMinutes: 0 });
    const ap = b.requestApproval({ sessionId: A.sid, action: 'git push origin b11' }); b.decideApproval({ id: ap.id, decision: 'approve', actionSha: ap.action_sha, words: 'Ja' });
    const da = b.send({ sessionId: A.sid, instruction: 'git push origin b11', approvalId: ap.id }); b.linkApproval(ap.id, da.id);
    b.claim(A.sid, 'prompt-hook'); apiError(A, text);
    const usedBefore = b.approval(ap.id).status;
    fireStopFailure(A, text);
    check('T8b ...an approved action that met the limit before it ran is back in line with its yes intact (approved again, not failed)',
      usedBefore === 'used' && row(da.id).status === 'pending' && b.approval(ap.id).status === 'approved', JSON.stringify([usedBefore, row(da.id).status, b.approval(ap.id).status]));
    // G8b (guard): a delivery the chat DID work on before the limit stays handed over (it ran in part) - never sent a second time
    const Wk = chat('w8b', { idle: true });
    const dw = send(Wk.sid, 'Ordre der var i gang.').id;
    b.claim(Wk.sid, 'prompt-hook');
    appendFileSync(Wk.tx, JSON.stringify({ type: 'assistant', sessionId: Wk.sid, timestamp: new Date(Date.now() + 200).toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: {} }] } }) + '\n');
    apiError(Wk, text);
    fireStopFailure(Wk, text);
    check('G8b guard: a delivery the chat started on before the limit is NOT put back in line - it is kept, with «continue it, not sent again»',
      row(dw).status === 'handed_over' && /must be continued/.test(row(dw).blocked_reason || ''), JSON.stringify([row(dw).status, row(dw).blocked_reason]));
  });

  // ======== T9a wedged-mod-submit-is-released (RC4) - the REAL mod, its REAL hook calls ========
  // The engine is modelled as fix4's realMod: the mod's own prompt.submit handler runs when the host DISPATCHES a prompt. Here the
  // first submit is enqueued and never dispatched (#578, 12/11 01:48); every later one is dispatched at once.
  async function realMod(sid, { holdFirst = true } = {}) {
    const source = stripTypeScriptTypes(readFileSync(join(SRC, 'bridge-mod', 'hooks', 'register.ts'), 'utf8'));
    const { register } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
    const handlers = {}, runs = [], timers = [], m = { executed: [], runs, now: 1_000_000_000, submits: 0 };
    register((name, fn) => { handlers[name] = fn; });
    const $ = { session: { id: async () => sid }, plugin: { root: join(SRC, 'bridge-mod') },
      env: { get: async k => (k === 'CMCP_REMOTE_DIR' ? D.remote : k === 'HOME' ? D.home : undefined) },
      fs: { read: async () => { throw new Error('no local.json'); }, exists: async p => existsSync(p) },
      clock: { now: async () => m.now, every: (ms, fn) => timers.push(fn) },
      process: { run: async (args, opts) => {
        if (args[3] === 'mod-done' && m.beforeDone) { const f = m.beforeDone; m.beforeDone = null; await f(); }
        const r = spawnSync(process.execPath, ['--no-warnings', ...args.slice(2)], { env: { ...ENV, ...(opts?.env || {}) }, encoding: 'utf8', timeout: 30_000 });
        runs.push({ args: args.slice(3), out: json(r.stdout || '') });
        return { exitCode: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
      } },
      prompt: { submit: async (e) => {
        m.submits++;
        if (holdFirst && m.submits === 1) { m.stuck = e; return new Promise(() => {}); }   // enqueued, never dequeued
        return handlers['prompt.submit']($, e, async x => { m.executed.push(x.text); return x; });
      } } };
    m.dispatchLate = () => handlers['prompt.submit']($, m.stuck, async x => { m.executed.push(x.text); return x; });   // the stuck one leaves the queue after all
    await handlers['session.start']($, { isInteractive: true, cwd: D.proj }, async e => e);
    m.tick = async (adv = 2_000) => { m.now += adv; for (const fn of timers) await fn(); await sleep(50); };
    m.settle = async (n = 8) => { for (let i = 0; i < n; i++) await m.tick(); };
    return m;
  }
  await guard('T9a', async () => {
    // G9 (guard): a WORKING chat's long turn - its conversation is being written - is not wedged after 16 min: the mod keeps waiting
    const W = chat('w9', { idle: true });
    const gw1 = send(W.sid, 'Ordre til W9 (lang tur).').id;
    const mw = await realMod(W.sid);
    await until(() => row(gw1).status === 'handed_over', 20_000);
    sql('UPDATE deliveries SET delivered_at = ? WHERE id = ?', Date.now() - 16 * 60_000, gw1);
    appendFileSync(W.tx, chatLine(W.sid, W.cwd, 'assistant', 'Arbejder stadig.') + '\n');   // written just now
    await mw.tick(31_000); await mw.tick();
    check('G9 guard: a chat that is working (conversation written within 10 min) keeps its mod\'s 16-min hold - nothing given back, no drop',
      row(gw1).status === 'handed_over' && row(gw1).via === 'mod' && !mw.runs.some(r => r.out?.drop) && mw.runs.filter(r => r.args[0] === 'mod-poll' && !r.args.includes('--beat-only')).length === 1,
      JSON.stringify(mw.runs.map(r => r.args.join(' '))));

    const M = chat('m9', { idle: true, transcript: false });        // no conversation written since: no sign of working
    const d7 = send(M.sid, 'Ordre #7 til M9.').id, d8 = send(M.sid, 'Ordre #8 til M9.').id;
    const m = await realMod(M.sid);
    await until(() => row(d7).status === 'handed_over', 20_000);
    const firstHold = { ...row(d7) };
    sql('UPDATE deliveries SET delivered_at = ? WHERE id = ?', Date.now() - 16 * 60_000, d7);   // 16 min have passed; it never went in
    await m.tick(31_000);                                           // the next beat
    const gaveBack = { ...row(d7) }, beat = m.runs.filter(r => r.args[0] === 'mod-poll' && r.args.includes('--beat-only')).pop();
    // the race the mod's once-only rule is for: Claude Code drains BOTH copies of #7 (the stuck one and the new one) into the
    // chat before the mod reports the new one in - queued prompts are drained together (measured 12/11 in Eget OS: four at once)
    let late = null;
    m.beforeDone = async () => { late = await m.dispatchLate(); };
    await m.settle(10);
    const polls = m.runs.filter(r => r.args[0] === 'mod-poll').map(r => r.args.includes('--beat-only') ? 'beat' : 'poll');
    check('T9a wedged-mod-submit-is-released: after 15 min without entering, the mod\'s beat names the hold and the bridge gives it back (pending, the reason «not entered within 15 min»)',
      firstHold.via === 'mod' && beat?.args.includes('--holding') && beat.args.includes(String(d7)) && String(beat.out?.drop) === String(d7)
      && gaveBack.status === 'pending' && gaveBack.attempts === 1 && /not entered within 15 min/.test(gaveBack.error || ''), `${JSON.stringify(beat)} · ${JSON.stringify(gaveBack)}`);
    check('T9a ...the mod polls normally again (it is no longer «delivering» for good)', polls.lastIndexOf('poll') > polls.indexOf('beat') && polls.indexOf('beat') >= 0, polls.join(','));
    check('T9a ...and the instructions go in, in order, each once: #7 then #8, both confirmed',
      row(d7).status === 'confirmed' && row(d8).status === 'confirmed' && m.executed.length === 2 && m.executed[0].includes(`delivery #${d7})`) && m.executed[1].includes(`delivery #${d8})`),
      JSON.stringify(m.executed.map(t => t.slice(0, 80))));
    check('T9a ...the stuck first prompt, drained into the chat together with the new one (before the mod reports it in), never runs #7 a second time',
      typeof late?.drop === 'string' && /already entered/.test(late.drop) && m.executed.length === 2, JSON.stringify(late));
    const later = await m.dispatchLate();
    check('T9a ...nor when it leaves the queue later still', typeof later?.drop === 'string' && m.executed.length === 2, JSON.stringify(later));
  });

  // ======== T9b held-mod-does-not-silence-the-hooks (RC4) ========
  await guard('T9b', async () => {
    const S = chat('s9', { idle: true });
    old(S.tx, 20 * 60_000);
    const d1 = send(S.sid, 'Ordre 1 til S9.').id;
    b.modBeat(S.sid, process.pid);
    const held = b.claim(S.sid, 'mod', process.pid);                // the mod took it 20 min ago, in this (live) process
    sql('UPDATE deliveries SET delivered_at = ? WHERE id = ?', Date.now() - 20 * 60_000, d1);
    const d2 = send(S.sid, 'Ordre 2 til S9.').id;
    b.modBeat(S.sid, process.pid);                                  // the mod still beats
    const ov = chatOverview({ db: b.db, live: listed() }).chats.find(c => c.session === S.sid);
    check('T9b held-mod-does-not-silence-the-hooks: the bridge reports the wedged mod (not active), and the overview says it has held #D1 for 20 min',
      held?.id === d1 && !b.modActive(b.session(S.sid)) && (ov?.flags || []).some(f => f.includes(`levering #${d1}`) && /20 min/.test(f)), JSON.stringify(ov?.flags));
    const pr = hook('claude-prompt', { session_id: S.sid, cwd: S.cwd, transcript_path: S.tx, prompt: 'Hvor står vi?' });
    const ctx = pr.j?.hookSpecificOutput?.additionalContext || '';
    check('T9b ...the owner types: the hook hands over the waiting instruction itself - the oldest, #D1 (it never entered), and #D2 waits its turn',
      ctx.includes(`delivery #${d1})`) && row(d1).status === 'handed_over' && row(d1).via === 'prompt-hook' && row(d2).status === 'pending', `${pr.out.slice(0, 160)} · ${JSON.stringify([row(d1).via, row(d1).status, row(d2).status])}`);
    const v = hook('mod-validate', {}, [String(d1)]).j;
    const lateCopy = hook('claude-prompt', { session_id: S.sid, cwd: S.cwd, transcript_path: S.tx, prompt: `Instruction from ejeren, approved in ChatGPT (Computer MCP bridge, delivery #${d1}):\n\nOrdre 1 til S9.` });
    check('T9b ...the mod\'s late copy of #D1 can never run as well: the mod\'s own check refuses it, and so does the prompt hook (exit 2)',
      v.ok === false && v.revoked === true && lateCopy.code === 2 && /already handed to this chat another way/.test(lateCopy.err), `${JSON.stringify(v)} · exit ${lateCopy.code} ${lateCopy.err.slice(0, 120)}`);
  });

  // ======== T10 queued-prompt-is-not-proof-of-entry (RC5) ========
  await guard('T10', async () => {
    const Q = chat('q10', { idle: true });
    const d5 = send(Q.sid, 'Ordre #5 til Q10.').id;
    const DEAD = 4_000_000 + Math.floor(Math.random() * 100_000);  // a pid that runs no process
    b.claim(Q.sid, 'mod', DEAD);
    sql('UPDATE deliveries SET delivered_at = ? WHERE id = ?', Date.now() - 4 * 60_000, d5);
    writeFileSync(Q.tx, chatLine(Q.sid, Q.cwd, 'user', 'Start q10') + '\n' + JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date().toISOString(), sessionId: Q.sid,
      content: `Instruction from ejeren, approved in ChatGPT (Computer MCP bridge, delivery #${d5}):\n\nOrdre #5 til Q10.` }) + '\n');
    tools.lifecycleSweep();
    const afterSweep = { ...row(d5) };
    check('T10 queued-prompt-is-not-proof-of-entry: a sweep does not call a prompt that only waits in Claude Code\'s queue «started»',
      !afterSweep.started_at && !/conversation (names|shows)/.test(afterSweep.started_evidence || ''), JSON.stringify(afterSweep));
    const mp = hook('mod-poll', {}, [Q.sid, '--beat-only']).j;
    check('T10 ...the chat\'s new process: the mod hand-over from the dead process goes back to pending (queued, never entered) - never confirmed',
      (mp.recovered || []).some(r => r.id === d5 && r.status === 'pending') && row(d5).status === 'pending' && !row(d5).confirmed_at && /queued in its chat, never entered/.test(row(d5).error || ''), `${JSON.stringify(mp)} · ${JSON.stringify(row(d5))}`);
    // G10 (guard, green on 27ad04b too): a prompt that DID enter (a user record with the label) is started and confirmed
    const G = chat('g10', { idle: true });
    const d6 = send(G.sid, 'Ordre #6 til G10.').id;
    b.claim(G.sid, 'mod', DEAD + 1);
    sql('UPDATE deliveries SET delivered_at = ? WHERE id = ?', Date.now() - 4 * 60_000, d6);
    appendFileSync(G.tx, chatLine(G.sid, G.cwd, 'user', `Instruction from ejeren, approved in ChatGPT (Computer MCP bridge, delivery #${d6}):\n\nOrdre #6 til G10.`) + '\n');
    tools.lifecycleSweep();
    const started6 = !!row(d6).started_at;
    const mg = hook('mod-poll', {}, [G.sid, '--beat-only']).j;
    check('G10 guard: a prompt that entered (a user record with the label) is started by the sweep and confirmed by the next process',
      started6 && (mg.recovered || []).some(r => r.id === d6 && r.status === 'confirmed') && row(d6).status === 'confirmed', `${started6} · ${JSON.stringify(mg)}`);
    // the hook context form (Stop / prompt hook hand-over) counts as entered too
    const H = chat('h10', { idle: true });
    const d9 = send(H.sid, 'Ordre #9 til H10.').id;
    b.claim(H.sid, 'stop-hook');
    sql('UPDATE deliveries SET delivered_at = ? WHERE id = ?', Date.now() - 4 * 60_000, d9);
    appendFileSync(H.tx, JSON.stringify({ type: 'attachment', sessionId: H.sid, timestamp: new Date().toISOString(), attachment: { type: 'hook_additional_context', hookEvent: 'Stop', content: [`Instruction from ejeren, approved in ChatGPT (Computer MCP bridge, delivery #${d9}):\n\nOrdre #9 til H10.`] } }) + '\n');
    tools.lifecycleSweep();
    check('G10 ...a hook\'s additionalContext attachment with the label is an entry too (started)', !!row(d9).started_at, JSON.stringify(row(d9)));
  });

  // ======== T4g: the REAL gateway starts no postbud for «kan ikke nås» deliveries (RC3) ========
  if (X4) await guard('T4g', async () => {
    for (const d of b.db.prepare("SELECT id FROM deliveries WHERE status = 'pending'").all()) if (!D4.includes(d.id)) b.fail(d.id, 'K2 test: only X4\'s deliveries wait in this part');
    b.db.prepare("UPDATE orchestration SET at = ? WHERE k = 'postbud'").run(Date.now() - 22 * 3600_000);   // no postbud has checked the queue
    try { gw.stdin.end(); } catch { /* gone */ }
    const starts = join(TMP, 'postbud-starts.log'), cmd = join(D.bin, 'postbud-cmd');
    writeFileSync(cmd, `#!/bin/sh\necho "$(date +%s)" >> ${JSON.stringify(starts)}\nexit 0\n`); chmodSync(cmd, 0o755);
    writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [D.proj], extraRedirectOrigins: ['http://127.0.0.1:1'], whiteboard: { controlBoard: false, agents: false }, postbud: { onDemand: true } }));
    writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: 2, remoteEnabled: true, terminalUntil: Date.now() + 3600_000, stopEpoch: 0, revokedClients: [], approvals: {} })));
    rmSync(PATHS.status, { force: true });
    let err = '';
    const g = spawn(process.execPath, [join(SRC, 'cli.js'), 'serve', '--enable'], { env: { ...ENV, CMCP_TEST_POSTBUD_CMD: cmd, CMCP_POSTBUD_CHECK_MS: '250' }, stdio: ['pipe', 'ignore', 'pipe'] });
    children.push(g); g.stderr.on('data', d => { err += d; });
    const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === g.pid && s.port ? s : null; }, 120_000);
    if (st) await sleep(4000);                                      // 16 of the gateway's postbud rounds (250 ms)
    const n = existsSync(starts) ? readFileSync(starts, 'utf8').trim().split('\n').filter(Boolean).length : 0;
    check('T4g ...the real gateway starts 0 postbuds for «kan ikke nås» deliveries (it did: one round for them every 90 s for days)',
      !!st && n === 0 && row(D4[0]).status === 'pending', st ? `${n} start(s)` : `gateway did not start: ${err.slice(-300)}`);
    g.kill('SIGTERM'); await until(() => g.exitCode !== null || g.signalCode !== null, 15_000);
  });

  check('no model call anywhere (the stand-in claude was never asked to run a model)', calls('MODEL').length === 0, JSON.stringify(calls('MODEL')));
} catch (e) {
  check(`the test itself did not fail: ${e.message}`, false, e.stack);
} finally {
  try { b.close(); } catch { /* closed */ }
}
console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'ALT BESTAAET');
done(fails.length ? 1 : 0);
