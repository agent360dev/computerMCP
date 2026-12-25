// K1 hotfix (#722/#747, 13/11-2026): a postbud that Claude still LISTS but that no longer runs must never block a new one.
// Measured 13/11: `claude agents --json` kept listing fdda7c5b ("blocked", no pid) after its first turn hit the weekly limit;
// `claude stop fdda7c5b` exited 1 ("couldn't confirm ... was stopped"); cli.js said "postbud already running" and exited 0;
// the gateway logged "ok" every 90 s for 22 h, and nothing woke idle or closed chats.
//
// Version C + K1 (c-k1, 13/11): C keeps its own stop rules - every postbud has an exact identity (--session-id, recorded
// before launch), a stop is VERIFIED (up to 3 tries, the listing checked after each), and the gateway adopts and stops a
// previous run's postbud at start. K1's rules hold on top: a listing counts only with a beat or while young, a dead listing
// never blocks a new uniquely named start, one start per 120 s, a failed start is an error with a 5-min backoff, and
// bridge_send tells the truth.
//
// Isolated: temp HOME, CMCP_REMOTE_DIR and CMCP_STATE_DIR; a stand-in `claude` first on PATH and in CMCP_CLAUDE_BIN (it never
// calls a model); C's isolation shim (test/remote-stop-isolation.cjs) in this process and every Node child; the gateway only
// on OS-assigned loopback ports. A pre-flight ABORTS (exit 2) before anything runs if the real ~/.local/state/computer-mcp or the
// real claude binary could be used.
//   T1a dead-postbud-listing-is-not-counted                 cli.js bridge postbud start, alone
//   T1b gateway-gets-a-working-postbud-past-a-dead-listing  the real gateway (port 0) and the real cli.js
//   T1c a-late-gateway-answer-is-no-shutdown              I4 (23/11): a gateway that answers /healthz late (busy) still gets its start
//   T2  failed-postbud-start-is-an-error-with-backoff       the real gateway (port 0); CMCP_TEST_POSTBUD_SCALE 0.02
//   T2b the-reason-reaches-the-log-whole                    re-read R5 4-A (25/11): Claude's error on two lines, a start that
//                                                           throws, and the gateway's own rule (the LAST outcome line; else the tail)
//   T3  send-reply-tells-the-truth-about-the-postbud        bridge_send over MCP (OAuth like ChatGPT), port 0
// K1 round 2 (1cc16a0, review REVIEW-K1-a5ae996), ported to C with the same numbers:
//   T4  stop-tries-the-short-id-first                       F1: Claude's short id first, the full id only if it fails
//   T5  a-start-counts-only-with-a-beat                     F2: exit 0 without a beat is a failed start; 3 per hour, then HELD (port 0)
//   T6  slow-stops-and-dead-listings                        F3: dead listings remembered; the claim held while stops run and
//                                                           checked before the launch; one launcher at a time (port 0)
//   T7  a-kick-during-the-pause-starts-nothing              MU1: bridge_send inside the 5-min pause (port 0)
//   T8  never-a-foreign-chat-and-one-name-rule              MU2 + F8 + §7.1: folder, kind, the name rule shared with K1, C's identity
//   T11 c-stop3-gateway-starts-despite-a-zombie-listing     C's gateway (port 0) with fdda7c5b listed and adopted at start
//   T12 k1-era-postbud-is-adopted-and-stopped               a postbud the K1 hotfix left running is ours to stop (port 0)
// C round 3 (K1 1cc16a0..ae90733 ported; REVIEW-C-K1-c20ea0c C, F, G):
//   T4c a-live-postbud-that-cannot-be-stopped-gets-no-second  review C: a stale postbud WITH a process whose verified stop
//                                                           fails -> no second postbud, exit 1 (C's rule, report §2c)
//   T9  switches-read-again-before-the-start                K1's D7 in C's form (review F): `postbud stop` given during the stops
//                                                           holds a hand-typed start; Terminal access off holds the gateway's
//                                                           start (--gateway-session). NOT ported: K1's «the gateway SIGKILLs its
//                                                           CLI» (review F: C's launcher exits by itself when its gateway stops)
//   T13 a-close-clears-live-postbude-before-the-dead-listing  review A: with fdda7c5b's stop taking 4 s, the close stops the
//                                                           new postbud first (< 5 s) and the gateway is gone within the panel's 30 s
//   T10 a-gateway-start-never-clears-a-stop                 K1's G3 (C already had it): a stop written before the gateway's CLI
//                                                           began holds that start and stays; a hand-typed start clears it
// C+1 (16/11, measured live: Claude 2.1.322 lists C's postbud under ANOTHER session id, as a 3-process tree):
//   T14 c-plus1-postbud-listed-under-another-id             C records Claude's real id + pid, the 15-s round keeps it, a close and
//                                                           a STOP (gateway dead) stop it and its whole tree; never a second beside a
//                                                           hung one; «stopped» = the process gone; never a postbud C did not start
// C+2 (17/11 14.53, measured live: the postbud runs in a CLAIMED SPARE `claude bg-spare` the daemon started before C's launch):
//   T15 c-plus2-pid-and-os-start-is-the-identity            the record carries the process's OS start (procStart) with its pid;
//                                                           STOP waits for a spare started 30 s before the launch (and says so
//                                                           when it still runs after 5 s); another process under the same pid is
//                                                           not ours; a record without procStart keeps C+1's launch rule; ps's
//                                                           start is read the same in any locale. No gateway, no port.
//       C+3 (review REVIEW-4b9d086): (f) the session moves to a new pid; (g) resumeBackground records pid + start (the real
//                                                           gateway on port 0 + the hook postbud-resume); (h) ps that cannot run,
//                                                           hangs or says «no such process»; (i) ps in another time zone; (j) a
//                                                           start later than startedAt + 2 s is not recorded; (k) a pid written
//                                                           as text; (l) a listing without a pid gets no start.
//       C+3c (review REVIEW-c27f891): (h2) a hanging ps costs ONE timeout; (h3/h3b) ps exit 1 while the pid lives is unknown;
//                                                           (h4) 4 records + a hanging ps: one 10-s deadline for the whole reap.
// the house's temp-folder cleanup and own-state guard (test/tilstand-isoleret.mjs); CMCP_STATE_DIR is set again below
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawnSync, execFileSync } from 'node:child_process';
import { testRuntime } from './fixtures/bro-runtime.mjs';
import { mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, readdirSync, openSync, writeSync, fsyncSync, closeSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { userInfo } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'mcp-server', 'remote');
const SHIM = join(ROOT, 'test', 'remote-stop-isolation.cjs');
const REAL_HOME = userInfo().homedir;                         // the account's real home, whatever HOME says
const REAL_STATE = join(REAL_HOME, '.local', 'state', 'computer-mcp');
const runtime = testRuntime('cmr-k1-', { isolate: false }), { spawn } = runtime;
const TMP = runtime.root;
const D = { home: join(TMP, 'home'), remote: join(TMP, 'remote'), state: join(TMP, 'state'), bin: join(TMP, 'bin'), postbud: join(TMP, 'postbud'),
  projects: join(TMP, 'projects'), codex: join(TMP, 'codex'), wb: join(TMP, 'wb'), proj: join(TMP, 'proj') };
for (const d of Object.values(D)) mkdirSync(d, { recursive: true });
writeFileSync(join(TMP, 'stop-e2e-fixture'), 'test');          // C's shim refuses to load outside a marked fixture root
const CLAUDE = join(D.bin, 'claude'), LIVE = join(TMP, 'live.json'), CALLS = join(TMP, 'calls.log'), MODE = join(TMP, 'stub-mode.json'), POLL = join(TMP, 'poll.json');
const PORTS = [0, 0];                                        // OS-assigned ports; concurrent work never shares a listener
const KEY = randomBytes(32);
const ENV = {};
for (const [k, v] of Object.entries(process.env)) if (!/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_|NODE_OPTIONS$|STOP_E2E_ROOT$)/.test(k)) ENV[k] = v;
Object.assign(ENV, { HOME: D.home, PATH: `${D.bin}:/usr/bin:/bin`, CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_CLAUDE_BIN: CLAUDE,
  CMCP_CLAUDE_PROJECTS: D.projects, CMCP_CODEX_SESSIONS: D.codex, CMCP_POSTBUD_DIR: D.postbud, CMCP_WHITEBOARD_DIR: D.wb, CMCP_REMOTE_TEST: '1',
  CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CMCP_TEST_TRUST_HOOK: '1',
  CLAUDE_CODE_ENTRYPOINT: 'cli', CMCP_HIDDEN_RUN: '', STOP_E2E_ROOT: TMP, NODE_OPTIONS: `--require ${JSON.stringify(SHIM)}` });
// this process lives in the temp world too: state.js and bridge.js read these when they are imported
for (const k of Object.keys(process.env)) if (/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_)/.test(k) && !(k in ENV)) delete process.env[k];
Object.assign(process.env, ENV);
createRequire(import.meta.url)(SHIM);                          // no real claude, no non-loopback socket, no desktop command - here too
const done = (code) => { runtime.close(); process.exit(code); };
const abort = (why) => { console.log(`PRE-FLIGHT ABORT: ${why} - nothing was run`); done(2); };

// the measured listing (13/11 13:3x), exactly as `claude agents --json` gave it - only its folder moved to this test's postbud folder
const ZOMBIE = { id: 'fdda7c5b', cwd: join(D.postbud, 'work'), kind: 'background', startedAt: 1794487303453,
  sessionId: 'fdda7c5b-5b71-4d93-a74d-edbc343dac68', name: 'computer-mcp-postbud', state: 'blocked' };

// zombie-flak (9/12-2026, measured on this Mac): the FIRST run of a file written a moment ago waits in the OS's check of a new
// executable (syspolicyd / XProtect - its log shows «GK performScan» and the XProtect analysis for each). 4,234 fresh scripts, one
// every ~3 s for 3 hours: 0.8 % waited over 15 s (up to 56 s, also at load 2-5), 2.5 % over 1 s; the SECOND run of the same file
// never took over 75 ms. The product's deadlines (ps 5 s, `claude agents` 15 s) are right for a file that has run before, so a
// stand-in or a fake ps this test writes and a product call then meets for the first time inside such a deadline fails the check
// (T1a «list of sessions could not be read» on c868f2b; T15 h2 «psCalls 0, ms 5065» and i «ps could not be read» on 39f1242).
// Every executable this test writes is therefore run once HERE (`--warm-exec`, nothing else happens), with no product deadline
// running. K1_FIRST_EXEC_STALL_MS (a test of this test) makes the first run of each fresh executable wait that long, as the OS does.
const warmExec = (file) => {
  const t = Date.now(), r = spawnSync(file, ['--warm-exec'], { timeout: 180_000, stdio: 'ignore' }), ms = Date.now() - t;
  if (r.error || r.status !== 0) console.log(`warm-up: ${file} was NOT warmed (${r.error?.message || `exit ${r.status}`})`);
  else if (ms > 1000) console.log(`warm-up: first run of ${file} took ${ms} ms (the OS's check of a new executable) - paid here, before any product deadline`);
  return file;
};
const FIRST_EXEC_SH = `if [ -n "$K1_FIRST_EXEC_STALL_MS" ] && [ ! -e "$0.seen" ]; then : > "$0.seen"; sleep $((K1_FIRST_EXEC_STALL_MS / 1000)); fi
[ "$1" = --warm-exec ] && exit 0
`;

// ---------- the stand-in claude: agents / stop / --bg; anything else is a model call and fails ----------
const SLOW = join(TMP, 'slow-stop');
// C+1 (16/11, measured live): Claude Code 2.1.322 runs a --bg session as a TREE - `claude` (its argv names the postbud) ->
// «claude bg-pty-host» -> «claude bg-spare» - and `claude agents` lists the LEAF's pid. The stand-in builds the same tree.
const TREE = `const { spawn } = require('child_process'), fs = require('fs');
const [role, pidFile, name] = process.argv.slice(1), next = { root: 'host', host: 'spare' }[role];
if (role === 'root') fs.appendFileSync(${JSON.stringify(runtime.groupsFile)}, process.pid + '\\n');
process.title = role === 'root' ? 'claude' : role === 'host' ? 'claude bg-pty-host' : 'claude bg-spare';
if (next) { const c = spawn(process.execPath, ['-e', process.env.CMCP_TEST_TREE, next, pidFile, name], { stdio: 'ignore' });
  c.on('exit', () => process.exit(0)); process.on('SIGTERM', () => { try { c.kill('SIGTERM'); } catch {} process.exit(0); }); }
else {
  // zombie-flak (full1d 9/12, load ~100): the pid file must never exist EMPTY. The stand-in claude polls for it every 50 ms and lists the
  // pid it reads; a leaf descheduled between creating and writing the file left pid 0 (T14 c: no listed process, «missing exact postbud
  // session identity»). It is written beside the file and renamed into place. K1_TREE_PIDFILE_NONATOMIC=1 (+ K1_TREE_PIDFILE_STALL_MS) is
  // the old write with the leaf held up between the two steps - the mutant.
  if (process.env.K1_TREE_PIDFILE_NONATOMIC === '1') { fs.closeSync(fs.openSync(pidFile, 'w')); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.K1_TREE_PIDFILE_STALL_MS) || 0); fs.writeFileSync(pidFile, String(process.pid)); }
  else { fs.writeFileSync(pidFile + '.tmp', String(process.pid)); fs.renameSync(pidFile + '.tmp', pidFile); }
  process.on('SIGTERM', () => process.exit(0)); }
setInterval(() => {}, 1 << 30);`;
const STUB = { tree: TREE, live: LIVE, calls: CALLS, mode: MODE, poll: POLL, slow: SLOW, hook: join(SRC, 'bridge-hook.js'), node: process.execPath, pid: process.pid, zombie: ZOMBIE.sessionId,
  // cli.js strips CMCP_* from the postbud it starts: the stand-in carries the test queue itself, as a real postbud's mod does
  env: { HOME: D.home, PATH: ENV.PATH, CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_CLAUDE_BIN: CLAUDE, CMCP_CLAUDE_PROJECTS: D.projects,
    CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0', CLAUDE_CODE_ENTRYPOINT: 'cli', CMCP_HIDDEN_RUN: '', STOP_E2E_ROOT: TMP, NODE_OPTIONS: ENV.NODE_OPTIONS } };
writeFileSync(CLAUDE, `#!${process.execPath}
// K1 test stand-in for Claude Code - it never calls a model and never reaches the real binary
const fs = require('fs'), cp = require('child_process'), crypto = require('crypto');
const C = ${JSON.stringify(STUB)}, a = process.argv.slice(2);
// the OS's wait for a fresh executable (K1_FIRST_EXEC_STALL_MS plays it) and the harness's own warm-up run: see warmExec in the test
if (process.env.K1_FIRST_EXEC_STALL_MS && !fs.existsSync(__filename + '.seen')) { fs.writeFileSync(__filename + '.seen', ''); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.K1_FIRST_EXEC_STALL_MS)); }
if (a[0] === '--warm-exec') process.exit(0);
const mode = (() => { try { return JSON.parse(fs.readFileSync(C.mode, 'utf8')); } catch { return {}; } })();
const log = (k) => fs.appendFileSync(C.calls, JSON.stringify({ at: Date.now(), k, argv: a }) + '\\n');
const live = () => JSON.parse(fs.readFileSync(C.live, 'utf8'));
if (a[0] === 'agents') { log('agents'); if (mode.agentsDelayMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, mode.agentsDelayMs); process.stdout.write(fs.readFileSync(C.live, 'utf8')); process.exit(0); }
const nap = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
if (a[0] === 'stop') {
  log('stop');
  // stopDelayMs: every stop takes that long; with slowOnce only the first stop after the marker file (K1 round 2's slow-stop)
  if (!mode.slowOnce) nap(mode.stopDelayMs); else if (fs.existsSync(C.slow)) { fs.unlinkSync(C.slow); nap(mode.stopDelayMs); }
  // the dead listing: exactly what Claude answered on 13/11, and it stays listed. A live session stops and leaves the list -
  // by Claude's short id or its full session id (mode.stopAccepts 'short' / 'full' accepts only that form)
  // zombieStopDelayMs (REVIEW-C-K1 A): only the dead listing's stop is slow - as a real claude stop of fdda7c5b may be
  if (a[1] === C.zombie || a[1] === C.zombie.slice(0, 8)) nap(mode.zombieStopDelayMs);
  if (a[1] === C.zombie || a[1] === C.zombie.slice(0, 8)) { process.stderr.write("couldn't confirm " + a[1] + " was stopped \\u2014 the background service may be restarting\\n"); process.exit(1); }
  const hit = live().find(x => x.id === a[1] || x.sessionId === a[1]), form = hit && (a[1] === hit.sessionId ? 'full' : 'short');
  if (!hit || (mode.stopAccepts && mode.stopAccepts !== form)) { process.stderr.write('no background session ' + a[1] + '\\n'); process.exit(1); }
  if (hit.root && !mode.stopLeavesProcess) { try { process.kill(-hit.root, 'SIGTERM'); } catch {} }   // C+1: the session's tree goes
  fs.writeFileSync(C.live, JSON.stringify(live().filter(x => x !== hit && x.sessionId !== hit.sessionId))); process.exit(0);
}
if (a[0] === '--bg' && !a.includes('--resume')) {
  log('start'); nap(mode.startDelayMs);
  if (mode.startFails) { process.stderr.write((mode.startStderr || 'stub: the background service refused the start') + '\\n'); process.exit(1); }
  const sid = a.includes('--session-id') ? a[a.indexOf('--session-id') + 1] : crypto.randomUUID(), l = live();
  // C+1: mode.realId - Claude 2.1.322 lists the session under ANOTHER id than --session-id (measured: 4ab8bd41 -> f3395592)
  const listed = mode.realId ? crypto.randomUUID() : sid, nm = a[a.indexOf('-n') + 1];
  let pid = C.pid, root = null;
  if (mode.tree) {
    const pf = C.live + '.leaf-' + listed;
    const r = cp.spawn(C.node, ['-e', C.tree, 'root', pf, nm], { detached: true, stdio: 'ignore', env: { ...process.env, CMCP_TEST_TREE: C.tree } }); r.unref(); root = r.pid;
    const end = Date.now() + 10000; while (!fs.existsSync(pf) && Date.now() < end) nap(50);
    pid = Number(fs.readFileSync(pf, 'utf8'));
  }
  l.push({ id: listed.slice(0, 8), cwd: process.cwd(), kind: 'background', startedAt: Date.now(), sessionId: listed, name: nm, pid, status: 'idle', ...(root ? { root } : {}) });
  fs.writeFileSync(C.live, JSON.stringify(l));
  // the new postbud's mod checks the queue the way a real one does: bridge-hook.js postbud-poll (it writes the beat)
  if (mode.beat) { const r = cp.spawnSync(C.node, ['--no-warnings', C.hook, 'postbud-poll'], { env: C.env, encoding: 'utf8', timeout: 20000 }); fs.writeFileSync(C.poll, r.stdout || ''); }
  nap(mode.afterBeatDelayMs); // I3 mutation proof: a beat does not mean the gateway's launcher has settled yet
  console.log('started (stub)'); process.exit(0);
}
// C+3 (T15 g): mode.resume - «claude --bg --resume <id> -n <name>» (resumeBackground) lists the session under its own id, in the
// real tree when mode.tree. Without mode.resume a resume stays a model call, as before.
if (a[0] === '--bg' && a.includes('--resume') && mode.resume) {
  log('resume');
  const sid = a[a.indexOf('--resume') + 1], nm = a[a.indexOf('-n') + 1], l = live();
  let pid = C.pid, root = null;
  if (mode.tree) {
    const pf = C.live + '.leaf-' + sid;
    const r = cp.spawn(C.node, ['-e', C.tree, 'root', pf, nm], { detached: true, stdio: 'ignore', env: { ...process.env, CMCP_TEST_TREE: C.tree } }); r.unref(); root = r.pid;
    const end = Date.now() + 10000; while (!fs.existsSync(pf) && Date.now() < end) nap(50);
    pid = Number(fs.readFileSync(pf, 'utf8'));
  }
  l.push({ id: sid.slice(0, 8), cwd: process.cwd(), kind: 'background', startedAt: Date.now(), sessionId: sid, name: nm, pid, status: 'idle', ...(root ? { root } : {}) });
  fs.writeFileSync(C.live, JSON.stringify(l)); console.log('resumed (stub)'); process.exit(0);
}
log('MODEL'); process.exit(99);
`);
chmodSync(CLAUDE, 0o755);
warmExec(CLAUDE);

// ---------- pre-flight: ABORT if the real state folder or the real claude binary could be used ----------
const under = (p, root) => p === root || String(p).startsWith(root + '/');
for (const [k, p] of Object.entries(D)) if (under(p, REAL_HOME) || under(p, REAL_STATE)) abort(`${k} ${p} lies in the real home`);
if (under(ENV.CMCP_STATE_DIR, REAL_STATE) || under(ENV.CMCP_REMOTE_DIR, REAL_STATE)) abort('a state folder is the real one');
let probe;
try {
  // what the code itself resolves, asked in a child with the exact environment the CLI and the gateway get
  probe = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
    const s = await import(${JSON.stringify(join(SRC, 'state.js'))}), b = await import(${JSON.stringify(join(SRC, 'bridge.js'))});
    const os = await import('node:os'), fs = await import('node:fs'), path = await import('node:path');
    const dirs = [...process.env.PATH.split(':').filter(p => p.startsWith('/')), '/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin'), '/usr/bin', '/bin'];
    console.log(JSON.stringify({ dir: s.DIR, home: os.homedir(), state: process.env.CMCP_STATE_DIR, claude: b.resolveClaude(), listing: dirs.map(d => path.join(d, 'claude')).find(f => fs.existsSync(f)) || null, shim: typeof process.env.STOP_E2E_ROOT === 'string' && /remote-stop-isolation/.test(process.env.NODE_OPTIONS || '') }));`],
    { env: ENV, encoding: 'utf8', timeout: 20_000 }));
} catch (e) { abort(`the probe failed: ${e.message.slice(0, 200)}`); }
if (probe.dir !== D.remote || under(probe.dir, REAL_STATE)) abort(`the queue would be ${probe.dir}`);
if (probe.home !== D.home || probe.state !== D.state) abort(`HOME ${probe.home} / CMCP_STATE_DIR ${probe.state} is not the temp one`);
if (probe.claude !== CLAUDE) abort(`resolveClaude() gives ${probe.claude}, not the stand-in`);
if (probe.listing !== CLAUDE) abort(`claude agents --json would run ${probe.listing}, not the stand-in`);
if (!probe.shim) abort('the isolation shim is not loaded in the children');
let which = ''; try { which = execFileSync('/usr/bin/which', ['claude'], { env: ENV, encoding: 'utf8' }).trim(); } catch { which = '?'; }
if (which !== CLAUDE) abort(`which claude = ${which}`);
const { signPayload, readJSON, PATHS, DIR, remoteState } = await import(join(SRC, 'state.js'));
const { Bridge, POSTBUD_NAME } = await import(join(SRC, 'bridge.js'));
const { isPostbudName } = await import(join(SRC, 'postbud.js'));
if (DIR !== D.remote) abort(`this process's queue is ${DIR}`);
console.log(`pre-flight ok: queue ${D.remote}, HOME ${D.home}, claude = stand-in ${CLAUDE}, isolation shim in every Node child, dynamic ports`);

// ---------- helpers ----------
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s+/g, ' ').slice(0, 400) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };
const lines = (f) => existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const calls = (k) => lines(CALLS).filter(x => !k || x.k === k);
const postbudActs = () => lines(PATHS.activity).filter(e => e.tool === 'postbud');
const errorLines = (re) => lines(PATHS.activity).filter(e => e.tool === 'error' && re.test(e.message || ''));
const beatAt = () => { const b = new Bridge(); try { return b.db.prepare("SELECT at FROM orchestration WHERE k = 'postbud'").get()?.at || 0; } finally { b.close(); } };
const UUID = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const NEW_NAME = new RegExp(`^computer-mcp-postbud-(${UUID})$`);   // C: the exact identity, also for a hand-typed start
const nameOf = (c) => c?.argv[c.argv.indexOf('-n') + 1];
const sidOf = (c) => c?.argv.includes('--session-id') ? c.argv[c.argv.indexOf('--session-id') + 1] : null;
const zombieStops = () => calls('stop').filter(c => c.argv[1] === ZOMBIE.sessionId || c.argv[1] === ZOMBIE.id);
const zombieId = (c) => c.argv[1] === ZOMBIE.sessionId || c.argv[1] === ZOMBIE.id;
/// review F1: every verified try is Claude's short id first, then the full id (both fail on the dead listing)
const shortThenFull = (st) => st.length >= 2 && st.length % 2 === 0 && st.every((c, i) => c.argv[1] === (i % 2 ? ZOMBIE.sessionId : ZOMBIE.id));

const A = 'aaaaaaaa-1111-4222-8333-0000000000a1';               // an idle registered chat: no mod, waits 0 min - only a postbud can start it
const CHAT_A = { pid: process.pid, cwd: D.proj, kind: 'interactive', startedAt: Date.now() - 3600_000, sessionId: A, name: 'chat-a', status: 'idle' };
const live = (l) => writeFileSync(LIVE, JSON.stringify(l));
/// One clean round: the dead listing, chat A, the dead postbud's last beat 22 h ago, and (withDelivery) D1 for chat A.
/// The postbud folder's mod is bound to THIS queue, as the live one is - so C's gateway adopts the dead listing at start.
function reset(mode = {}, withDelivery = true) {
  for (const f of [CALLS, POLL, PATHS.activity, PATHS.status]) rmSync(f, { force: true });
  writeFileSync(MODE, JSON.stringify(mode));
  live([ZOMBIE, CHAT_A]);
  rmSync(D.postbud, { recursive: true, force: true }); mkdirSync(join(D.postbud, 'work'), { recursive: true }); mkdirSync(join(D.postbud, 'mod'));
  writeFileSync(join(D.postbud, 'mod', 'local.json'), JSON.stringify({ postbud: true, postbudCwd: join(D.postbud, 'work'), remoteDir: D.remote }));   // it served THIS queue
  const b = new Bridge();
  try {
    b.db.prepare("DELETE FROM orchestration WHERE k IN ('postbud', 'postbud-start', 'postbud-fails', 'postbud-zombies')").run();
    b.db.prepare("INSERT INTO orchestration (k, v, at) VALUES ('postbud', '{}', ?)").run(Date.now() - 22 * 3600_000);
    b.db.prepare('DELETE FROM owned_background').run();        // nothing owned from an earlier round of this test
    for (const d of b.db.prepare("SELECT id FROM deliveries WHERE status = 'pending'").all()) b.fail(d.id, 'reset');
    b.register({ agent: 'claude', sessionId: A, label: 'chat A', waitMinutes: 0 });
    return withDelivery ? b.send({ sessionId: A, instruction: `Ordre til chat A (${Date.now()}).`, repeat: true }) : null;
  } finally { b.close(); }
}
const cli = (...args) => { const r = spawnSync(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'bridge', 'postbud', ...args], { env: ENV, encoding: 'utf8', timeout: 180_000 }); return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` }; };
/// the same CLI with the test clock (CMCP_TEST_POSTBUD_SCALE), synchronously or as a child that runs beside another
const cliS = (scale, ...args) => { const r = spawnSync(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'bridge', 'postbud', ...args], { env: { ...ENV, CMCP_TEST_POSTBUD_SCALE: String(scale) }, encoding: 'utf8', timeout: 180_000 }); return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` }; };
const cliAsync = (scale, ...args) => new Promise((res) => { let out = ''; const c = spawn(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'bridge', 'postbud', ...args], { env: { ...ENV, CMCP_TEST_POSTBUD_SCALE: String(scale) }, stdio: ['ignore', 'pipe', 'pipe'] }); c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); c.on('close', (code) => res({ code, out })); });
const dbRun = (sql) => { const b = new Bridge(); try { b.db.prepare(sql).run(); } finally { b.close(); } };
const oldBeat = () => dbRun(`UPDATE orchestration SET at = ${Date.now() - 22 * 3600_000} WHERE k = 'postbud'`);   // no postbud has checked the queue for 22 h
let seq = 1; const approvals = {};
const control = () => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: Date.now() + 3600_000, stopEpoch: 0, revokedClients: [], approvals })));
const SCALE = 0.02;                                            // the gateway's postbud windows: 90 s -> 1.8 s, 20 s -> 0.4 s, 5 min -> 6 s
let closed = null;                                             // how the last gateway ended: { code, signal, err }
const GATEWAY_START_MS = Number(process.env.K1_GATEWAY_START_MS) || 120_000;   // zombie-fix: K1_GATEWAY_START_MS=30000 is the old wait
const GATEWAY_CLOSE_MS = 120_000; // deadlock guard; T13/T14 assert the panel's separate 30 s contract
/// The real gateway (cli.js serve) on `port`, starting the postbud with the real `cli.js bridge postbud start`.
async function gateway(port, fn, extra = {}) {
  writeFileSync(PATHS.config, JSON.stringify({ port, tunnel: { mode: 'none' }, projectRoots: [D.proj], extraRedirectOrigins: ['http://127.0.0.1:1'], whiteboard: { controlBoard: false } }));
  control();
  let err = '';
  const g = spawn(process.execPath, [join(SRC, 'cli.js'), 'serve', '--enable'], { env: { ...ENV, CMCP_TEST_POSTBUD_REAL: '1', CMCP_POSTBUD_CHECK_MS: '250', CMCP_TEST_POSTBUD_SCALE: String(SCALE), ...extra }, stdio: ['pipe', 'ignore', 'pipe'] });
  closed = null;
  let exitedAt = null;
  g.once('exit', () => { exitedAt = performance.now(); });
  g.stderr.on('data', d => { err += d; });
  try {
    // zombie-fix (19/11, measured): a loaded Mac (load 64-98, 10-14 Claude sessions, swapping) took ~28 s from spawn to a
    // status with pid+port (17 s Node start + imports from the SanDisk, 10 s cleanup of the dead listing through the node
    // stand-in) - and more than the old 30 s in four runs. The deadline is the test's wait, not a product rule: 120 s.
    const t0 = Date.now();
    const st = await until(() => { if (g.exitCode !== null) throw new Error(`gateway exited ${g.exitCode}: ${err.slice(-400)}`); const s = readJSON(PATHS.status); return s?.pid === g.pid && s.port ? s : null; }, GATEWAY_START_MS);
    if (!st) { const s = readJSON(PATHS.status); throw new Error(`gateway did not start within ${GATEWAY_START_MS} ms (status: ${s ? `pid ${s.pid}, port ${s.port}` : 'none'}; ${calls().length} stand-in call(s)): ${err.slice(0, 300)}`); }
    console.log(`time gateway on ${port} started in ${Date.now() - t0} ms${Date.now() - t0 > 30_000 ? ' - over the old 30 s: red before zombie-fix' : ''}`);
    if (port && st.port !== port) throw new Error(`gateway listens on ${st.port}, not ${port}`);
    return await fn(`http://127.0.0.1:${st.port}`, g, Date.now() - t0);   // 3rd argument: this gateway's own measured start (T3's canary)
  } finally {
    const closeAt = Date.now(), closeClock = performance.now();
    g.kill('SIGTERM');
    const naturalExit = await until(() => g.exitCode !== null || g.signalCode !== null, GATEWAY_CLOSE_MS);
    if (!naturalExit) g.kill('SIGKILL');
    await until(() => g.exitCode !== null || g.signalCode !== null, 3000);
    const st = readJSON(PATHS.status);
    closed = { code: g.exitCode, signal: g.signalCode, err: err.slice(-600), closeAt,
      elapsedMs: exitedAt === null ? null : Math.round(exitedAt - closeClock), guardExpired: !naturalExit,
      shutdownAt: st?.pid === g.pid ? st.shuttingDownAt : null,
      shutdownReported: st?.pid === g.pid && st.remoteEnabled === false && st.shuttingDownAt >= closeAt };
  }
}
const sdk = (p) => import(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', ...p.split('/')));
/// ChatGPT's way in: dynamic registration, authorize (approved through the signed control file), token, MCP over HTTP.
async function connect(base, scopes) {
  const { Client } = await sdk('client/index.js'); const { StreamableHTTPClientTransport } = await sdk('client/streamableHttp.js');
  const reg = await (await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'] }) })).json();
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = await (await fetch(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', code_challenge: challenge, code_challenge_method: 'S256', state: 's' }))).text();
  const wait = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pend = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id));
  approvals[pend.requestId] = { decision: 'approve', scopes, at: Date.now() }; control();
  const loc = new URL(await until(async () => (await (await fetch(base + wait)).json()).location));
  const tok = await (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), code_verifier: verifier, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', client_id: reg.client_id, client_secret: reg.client_secret }) })).json();
  const c = new Client({ name: 'chatgpt-stand-in', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  return { c, call: async (name, args = {}) => { const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 90_000 }); return r.content.map(x => x.text || '').join('\n'); } };
}
const only = process.env.K1_ONLY ? new Set(process.env.K1_ONLY.split(',')) : null;   // K1_ONLY=T11,T12 runs those parts
const part = (id) => !only || only.has(id);
// zombie-flak (9/12): T15 (g) asks the resume hook again while it answers «waits» (see there). K1_G_TRIES (default 6) is how often;
// K1_G_STALL_MS (a test of this test) freezes the gateway (SIGSTOP) that long when the first attempt starts, as a loaded Mac can.
const G_TRIES = Number(process.env.K1_G_TRIES) || 6, G_STALL_MS = Number(process.env.K1_G_STALL_MS) || 0;

try {
  // ======== T1a dead-postbud-listing-is-not-counted ========
  if (part('T1a')) {
    reset({ beat: true });                                       // review F2: a start counts only when the new postbud beats
    writeFileSync(join(D.postbud, 'mod', 'stale.txt'), 'from the copy before');   // re-read R5 4-C: what the swap leaves
    const r = cli('start');
    const starts = calls('start'), stops = calls('stop');
    const name = nameOf(starts[0]), sid = sidOf(starts[0]);
    check('T1a dead-postbud-listing-is-not-counted: exactly one start, with a new unique name and that exact session id (C)',
      starts.length === 1 && NEW_NAME.test(name || '') && NEW_NAME.exec(name)[1] === sid, `${starts.length} start(s), name ${name}, --session-id ${sid} · ${r.out}`);
    check('T1a ...the dead listing is not reported as "already running", and the CLI exits 0 because it started one', !/already running/.test(r.out) && r.code === 0 && /postbud started in/.test(r.out), `exit ${r.code} · ${r.out}`);
    // re-read R5 4-C (25/11): the swap replaced the old copy whole (its extra file gone, the new mark in place), and nothing is left
    // beside it - no «mod.new-*» (a copy not swapped in) and no «mod.old-*» (the old copy moved aside)
    const modNow = (() => { try { return JSON.parse(readFileSync(join(D.postbud, 'mod', 'local.json'), 'utf8')); } catch { return null; } })(), beside = readdirSync(D.postbud).sort();
    check('T1a ...the old copy is replaced whole: its extra file is gone, the new one carries the mark and this queue, and nothing is left beside it',
      modNow?.postbud === true && modNow.remoteDir === D.remote && existsSync(join(D.postbud, 'mod', 'hooks')) && !existsSync(join(D.postbud, 'mod', 'stale.txt'))
      && JSON.stringify(beside) === JSON.stringify(['mod', 'work']), JSON.stringify({ beside, modNow }));
    check('T1a ...C\'s verified stop for the dead listing: 1-3 tries, each Claude\'s short id first and then the FULL session id, and the failure is reported with Claude\'s answer',
      stops.length <= 6 && shortThenFull(stops) && /could not stop .*fdda7c5b-5b71-4d93-a74d-edbc343dac68.*exit 1 couldn't confirm.*starting a new one anyway/.test(r.out),
      `${JSON.stringify(stops.map(s => s.argv))} · ${r.out}`);
    // the new postbud is listed now and younger than 120 s; with its beat taken back it has "not checked the queue yet"
    oldBeat();
    const again = cli('start');
    check('T1a ...a second start right after: the young postbud counts, nothing is started twice, and the exit is non-zero (no beat yet)',
      calls('start').length === 1 && again.code !== 0 && /postbud starting/.test(again.out), `${calls('start').length} start(s), exit ${again.code} · ${again.out}`);
    // even when the new one is not (yet) in Claude's list, a second start within 120 s cannot happen (the claim in the queue)
    live([ZOMBIE, CHAT_A]);
    const third = cli('start');
    check('T1a ...two starts within 120 s can never both happen: the claim holds although the new postbud is not listed',
      calls('start').length === 1 && third.code !== 0 && /never two at once/.test(third.out), `${calls('start').length} start(s), exit ${third.code} · ${third.out}`);
    // mine() knows every name: the old one, C's computer-mcp-postbud-<uuid> and the hotfix's computer-mcp-postbud-<base36 time>
    const listed = JSON.parse(readFileSync(LIVE, 'utf8'));
    const fresh = { id: 'n0000001', cwd: join(D.postbud, 'work'), kind: 'background', startedAt: Date.now() - 10_000, sessionId: 'b0b0b0b0-1111-4222-8333-0000000000b1', name: 'computer-mcp-postbud-b0b0b0b0-1111-4222-8333-0000000000b1', pid: process.pid, status: 'idle' };
    const k1era = { id: 'k1000001', cwd: join(D.postbud, 'work'), kind: 'background', startedAt: Date.now() - 20_000, sessionId: 'b0b0b0b0-1111-4222-8333-0000000000b2', name: 'computer-mcp-postbud-mweyybss', pid: process.pid, status: 'idle' };
    live([...listed, fresh, k1era]);
    { const b = new Bridge(); b.postbudBeat(); b.close(); }
    const st = cli('status');
    check('T1a ...mine() recognises the old, the C and the K1 hotfix name (status lists all three)', /postbud WORKING/.test(st.out) && st.out.includes('fdda7c5b') && st.out.includes('n0000001') && st.out.includes('k1000001'), st.out);
    // the stand-in start fails: the CLI neither started nor found a beating postbud -> non-zero
    reset({ startFails: true });
    const f = cli('start');
    check('T1a ...when the start fails: one attempt, no "already running", and a non-zero exit', calls('start').length === 1 && !/already running/.test(f.out) && f.code !== 0 && /did not start/.test(f.out), `exit ${f.code} · ${f.out}`);
    check('T1a ...no model call anywhere', calls('MODEL').length === 0, JSON.stringify(calls('MODEL')));
  }

  // ======== T1b gateway-gets-a-working-postbud-past-a-dead-listing ========
  if (part('T1b')) {
    const D1 = reset({ beat: true });
    const t0 = Date.now();
    const endAt = await gateway(PORTS[0], async () => {
      await until(() => postbudActs()[0], 20_000);
      await sleep(6000);                                       // > 3 retry windows at the test clock (90 s x 0.02): a loop would show here
      return Date.now();                                       // C's close (after this) reaps every owned session: not part of the loop
    });
    const starts = calls('start'), stops = calls('stop').filter(s => s.at <= endAt), acts = postbudActs(), beat = beatAt();
    let poll = {}; try { poll = JSON.parse(readFileSync(POLL, 'utf8')); } catch { poll = {}; }
    check('T1b gateway-gets-a-working-postbud-past-a-dead-listing: one start in the first round', starts.length >= 1 && acts.length >= 1 && starts[0].at <= acts[0].at, `${starts.length} start(s), ${acts.length} round(s) · ${JSON.stringify(acts.map(a => [a.outcome, a.detail]))}`);
    check('T1b ...the new postbud beat: a fresh check of the queue', beat > t0, `last beat ${new Date(beat).toISOString()}`);
    const last = starts[0]?.at || 0, before = stops.filter(s => s.at <= last), after = calls().filter(c => c.k === 'start' && c.at > last);
    // C: the gateway's startup cleanup tries the adopted dead listing (up to 3 verified tries, short id then full id); the new
    // start does not stop it again (tried within the hour); until the close: no further start and no further stop
    check('T1b ...then no further start or stop until the close (the loop has ended), and only the dead listing was stopped, by its own ids',
      starts.length === 1 && after.length === 0 && before.length >= 1 && before.length <= 6 && stops.length === before.length && stops.every(zombieId),
      `${starts.length} start(s), ${before.length} stop(s) before it, ${stops.length - before.length} after it before the close`);
    // The gateway logs the CLI's last OUTCOME line, at most 400 characters (25/11; before that a tail of 160, where a long TMPDIR
    // could remove "postbud started in" - and in staging, with the folder appended, the start of a failure's reason: T5, T2b).
    // Check the gateway's own verdict and correlate it with the actual start and queue beat.
    check('T1b ..."ok" is logged only for the round that really started one',
      acts.length === 1 && acts[0].outcome === 'ok' && /^started on demand -/.test(acts[0].detail)
      && starts.length === 1 && starts[0].at <= acts[0].at && beat >= starts[0].at,
      JSON.stringify(acts.map(a => [a.outcome, a.detail])));
    check('T1b ...and that postbud lists chat A\'s delivery for a wake', (poll.wake || []).some(w => w.delivery === D1?.id && w.sessionId === A), JSON.stringify(poll));
  }

  // ======== T1c a-late-gateway-answer-is-no-shutdown (I4, 23/11: T1b and T3 flapped under load) ========
  // Measured 23/11: under load the gateway's event loop answered /healthz after curl's 1 s (it runs `claude agents` synchronously);
  // the launcher's last check before the launch took that «could not be checked» for «its gateway shuts down», exited 0 without a
  // word and without a start (its claim kept), and the gateway logged «no start needed (a postbud checks the queue)». A late answer
  // is no proof of a close (state.js, review N1): the launcher reads its gateway's shutdown from files and PIDs, as everywhere else.
  if (part('T1c')) {
    const { gatewayFixture } = await import('./stop-gateway-fixture.mjs');
    const late = await runtime.groupSpawns(() => gatewayFixture({ answerAfterMs: 3000 }));   // alive, with its panel; answers after 3 s
    reset({ beat: true }); control();
    writeFileSync(PATHS.status, JSON.stringify({ ...late, terminalUntil: Date.now() + 3600_000 }));
    const r = cli('start', '--gateway-session', (await import('node:crypto')).randomUUID());
    check('T1c a-late-gateway-answer-is-no-shutdown: its gateway answers /healthz only after 3 s (busy, not closed) -> the gateway\'s start goes ahead, exit 0, and the new postbud checked the queue',
      calls('start').length === 1 && r.code === 0 && /postbud started in/.test(r.out), `${calls('start').length} start(s), exit ${r.code} · ${r.out}`);
  }

  // ======== T2 failed-postbud-start-is-an-error-with-backoff ========
  if (part('T2')) {
    reset({ startFails: true });
    await gateway(PORTS[1], async () => {
      await until(() => postbudActs()[0], 20_000);
      await until(() => postbudActs()[1], 25_000);              // the next try - after the backoff, or (without it) 1.8 s later
      await sleep(2500);
    });
    const acts = postbudActs(), gaps = acts.slice(1).map((e, i) => e.at - acts[i].at);
    check('T2 failed-postbud-start-is-an-error-with-backoff: every failed round is logged as an error, never ok',
      acts.length >= 1 && acts.every(e => e.outcome === 'error') && /FAILED \(next try in 5 min\)/.test(acts[0].detail) && /did not start/.test(acts[0].detail), JSON.stringify(acts.map(a => [a.outcome, a.detail])));
    check('T2 ...after a failed start the next try waits 5 min (6 s at the test clock), not 90 s (1.8 s)',
      acts.length === 2 && gaps[0] >= 5 * 60_000 * SCALE - 100, `${acts.length} round(s), gaps ${gaps.map(g => `${g} ms`).join(', ')}`);
  }

  // ======== T2b the-reason-reaches-the-log-whole (re-read R5 4-A, 25/11) ========
  // The gateway logs the CLI's outcome line («waited: …»). Claude Code's own error is seldom one line, and a start can throw:
  // both must reach the log as the reason - never as its second half, and never as «Node.js v22…».
  if (part('T2b')) {
    const TWO = 'Error: this folder is not trusted by Claude Code yet\nOpen it once with `claude` and answer the question, then start the postbud again.';
    // (a) the real CLI, Claude's error on two lines -> ONE outcome line with both, through the real gateway
    reset({ startFails: true, startStderr: TWO });
    await gateway(PORTS[0], async () => { await until(() => postbudActs()[0], 20_000); });
    const a = postbudActs()[0]?.detail || '';
    check('T2b the-reason-reaches-the-log-whole: Claude\'s error on two lines is logged whole, on one line, after «postbud did not start:»',
      /FAILED \(next try in 5 min\)/.test(a) && a.includes('waited: postbud did not start: Error: this folder is not trusted by Claude Code yet Open it once with `claude`') && a.includes(' · its folder: '), a);
    // (b) the real CLI, a start that throws (the postbud's folder cannot be written) -> its own outcome line, with the error
    reset({});
    chmodSync(D.postbud, 0o500);
    let rb; try { rb = cliS(SCALE, 'start'); } finally { chmodSync(D.postbud, 0o700); }
    const lastB = rb.out.trim().split('\n').pop();
    check('T2b ...a start that throws ends with its own outcome line (the error, then the folder), exit 1 - not node\'s stack and «Node.js v…»',
      rb.code === 1 && /^postbud start failed: EACCES: permission denied, mkdtemp /.test(lastB) && lastB.includes(' · its folder: ') && !/^Node\.js v/m.test(rb.out) && calls('start').length === 0,
      `exit ${rb.code} · ${rb.out.slice(-300)}`);
    // (c)+(d) the gateway's own rule, with a stand-in for its CLI (CMCP_TEST_POSTBUD_CMD): the LAST OUTCOME line is logged, not a
    // line printed after it; and with no outcome line at all (a crash), the tail on one line - so the error still names itself
    reset({});
    const N = join(TMP, 't2b-n'), CMD = join(TMP, 't2b-cli.sh');
    writeFileSync(N, '0');
    writeFileSync(CMD, `#!/bin/sh\n${FIRST_EXEC_SH}n=$(cat '${N}'); echo $((n + 1)) > '${N}'\nif [ "$n" = 0 ]; then\n  echo "stopped a postbud that did not check the queue (x)"\n  echo "postbud did not start: stub reason one · its folder: /f"\n  echo "(node:1) ExperimentalWarning: printed after the outcome"\nelse\n  printf '%s\\n' "node:fs:1" "Error: EACCES: permission denied, mkdir '/f/work'" "    at Object.mkdirSync (node:fs:1:1)" "{" "  code: 'EACCES'," "  syscall: 'mkdir'" "}" "" "Node.js v22.22.1" >&2\nfi\nexit 1\n`);
    chmodSync(CMD, 0o755); warmExec(CMD);
    await gateway(PORTS[1], async () => { await until(() => postbudActs()[1], 30_000); }, { CMCP_TEST_POSTBUD_CMD: CMD });
    const [c, d] = postbudActs().map(e => e.detail);
    check('T2b ...the gateway logs the CLI\'s LAST OUTCOME line, not a line printed after it',
      /waited: postbud did not start: stub reason one · its folder: \/f$/.test(c || '') && !/ExperimentalWarning/.test(c || ''), c);
    check('T2b ...and with no outcome line (a crash), the tail on one line: the error\'s code and call - not only «Node.js v…»',
      /waited: .*code: 'EACCES', syscall: 'mkdir' \} Node\.js v22\.22\.1$/.test(d || ''), d);
  }

  // ======== T3 send-reply-tells-the-truth-about-the-postbud ========
  if (part('T3')) {
    // only bridge_send's own kick starts a postbud here (the gateway's 30-s round would otherwise race it and start one first)
    const KICK_ONLY = { CMCP_POSTBUD_CHECK_MS: '600000' };
    // zombie-flak (9/12, measured at load 125-190 - the Mac restarting every chat): bridge_send reads the process list for at most
    // 3 s (RECEIPT_LIST_MS, tools.js). Where a cold Node start took 3-7 s (sampler: 5 of 165 starts over 3 s), that read is not
    // known in time and the reply is the product's designed fail-closed answer, «NOT decided yet: nothing is started ... on a list
    // that is not known» - it says nothing about the postbud, true or false, and the start follows once the list has been read.
    // That is not what T3 judges, so the test asks again (fresh queue, fresh gateway) up to T3_TRIES times and prints each retry;
    // a list that stays unknown in every try is still red. K1_T3_LIST_MS makes the FIRST try's list read that slow (the mutant's
    // way of playing the loaded Mac); K1_T3_TRIES=1 turns the retry off.
    // The control (zombie-flak, full1c 9/12, load 144-168): `bridge_send` waits `wait_seconds` for the delivery to start, and then says
    // whether a postbud has checked the queue. The stand-in's start is `node cli.js bridge postbud start` -> the stand-in claude ->
    // `node bridge-hook.js postbud-poll` (the first beat): two runs of the product's whole module graph, the graph this test's gateway
    // needed 17-21 s to bring up in that run (the sampler's bare `node -e 0` took 0.2-0.9 s in the same minute - it is the imports that
    // are slow, not Node). In 5 s no beat was there, and the product said so, truthfully: «a postbud start was requested, but no
    // postbud has checked the queue». That is its designed answer (its own default wait is 45 s), not a defect. The test does not
    // raise a number: the control's wait follows THIS gateway's measured start (5 s + twice the start), a late answer is asked again
    // with a fresh gateway and twice the wait (3 tries, capped at 60 s, each try printed), and a postbud that never checks the queue
    // is red after the last try. K1_T3_START_MS delays the stand-in's start (the mutant plays the loaded Mac); K1_T3_CTRL_FIXED=1 is
    // the old control (5 s, one ask); K1_T3_NO_BEAT=1 starts a postbud that never checks the queue (must stay red).
    const T3_TRIES = Number(process.env.K1_T3_TRIES) || 3, T3_LIST_MS = Number(process.env.K1_T3_LIST_MS) || 0;
    const T3_START_MS = Number(process.env.K1_T3_START_MS) || 0, T3_FIXED = process.env.K1_T3_CTRL_FIXED === '1', T3_NO_BEAT = process.env.K1_T3_NO_BEAT === '1';
    const t3 = async (mode, port, instruction, { scaled = false } = {}) => {
      let reply = '', tries = 0, late = 0; const waits = [];
      while (tries < T3_TRIES) {
        reset({ ...mode, agentsDelayMs: tries === 0 ? T3_LIST_MS : 0 }, false);   // nothing pending yet: the gateway's own round stays quiet until bridge_send
        tries++;
        let waitS = 5;
        reply = await gateway(port, async (base, _g, startMs) => {
          if (scaled && !T3_FIXED) waitS = Math.min(60, (5 + Math.ceil(2 * startMs / 1000)) * 2 ** late);
          waits.push(waitS);
          const ex = await connect(base, ['read', 'execute']);
          try { return await ex.call('bridge_send', { session_id: A, instruction, wait_seconds: waitS }); } finally { await ex.c.close(); }
        }, KICK_ONLY);
        if (/on a list that is not known/.test(reply)) {
          console.log(`T3: try ${tries}: the process list was not read within the product's 3 s (a loaded Mac) - the designed «NOT decided yet» answer${tries < T3_TRIES ? ' - asking again with a fresh gateway' : ' - no tries left'}`);
          continue;
        }
        if (scaled && !T3_FIXED && /no postbud has checked the queue/.test(reply) && tries < T3_TRIES) {
          console.log(`T3: try ${tries}: no postbud had checked the queue after the ${waitS} s wait (the postbud's start runs the product's module graph twice; a loaded Mac needs longer) - the designed «NOT verified yet» answer - asking again with a fresh gateway and ${Math.min(60, waitS * 2)} s`);
          late++;
          continue;
        }
        break;
      }
      return { reply, tries, waits };
    };
    // no start happens (the stand-in refuses it): the reply must not say a postbud was started
    const { reply: neg, tries: negTries } = await t3({ startFails: true }, PORTS[0], 'Ordre til chat A (T3).');
    check('T3 send-reply-tells-the-truth-about-the-postbud: no postbud started -> the reply does not say "the postbud was started"',
      !/postbud was started/.test(neg) && /no postbud has checked the queue/.test(neg) && calls('start').length === 1 && postbudActs().every(e => e.outcome === 'error'), `asked ${negTries} · ${neg}`);
    // control: a start that really happened and checked the queue is reported as started
    const { reply: pos, tries: posTries, waits: posWaits } = await t3({ beat: !T3_NO_BEAT, startDelayMs: T3_START_MS }, PORTS[1], 'Ordre til chat A (T3 kontrol).', { scaled: true });
    check('T3 ...control: a postbud that really started and checked the queue is reported as started', /\(the postbud was started for it\)/.test(pos) && calls('start').length === 1, `asked ${posTries} (waits ${posWaits.join('/')} s) · ${pos}`);
    check('T3 ...no model call anywhere', calls('MODEL').length === 0, JSON.stringify(calls('MODEL')));
  }

  // ======== T4 stop-tries-the-short-id-first (review K1 F1) ========
  // A postbud that runs but never checks the queue (#139, 8/11) must really be stopped before a new one starts: with Claude's
  // own short id first - the form proven live - and the full session id only as the fallback; every exit code checked.
  if (part('T4')) {
    const STALE = { id: 'bbbb0001', cwd: join(D.postbud, 'work'), kind: 'background', startedAt: Date.now() - 3 * 3600_000, sessionId: 'bbbb0001-1111-4222-8333-0000000000b3', name: 'computer-mcp-postbud', pid: process.pid, status: 'idle' };
    const run = (stopAccepts) => { reset({ beat: true, stopAccepts }); live([STALE, CHAT_A]); return cli('start'); };
    const r1 = run('short'), s1 = calls('stop').map(c => c.argv[1]), left1 = JSON.parse(readFileSync(LIVE, 'utf8'));
    check('T4 stop-tries-the-short-id-first: one stop with Claude\'s short id, the postbud is gone, then one start - the full id is never tried',
      JSON.stringify(s1) === JSON.stringify([STALE.id]) && !left1.some(x => x.sessionId === STALE.sessionId) && calls('start').length === 1 && r1.code === 0 && /stopped a postbud/.test(r1.out), `stops ${JSON.stringify(s1)}, exit ${r1.code} · ${r1.out}`);
    const r2 = run('full'), s2 = calls('stop').map(c => c.argv[1]), left2 = JSON.parse(readFileSync(LIVE, 'utf8'));
    check('T4 ...when Claude refuses the short id (exit code checked), the full session id is tried next, and the postbud is gone',
      JSON.stringify(s2) === JSON.stringify([STALE.id, STALE.sessionId]) && !left2.some(x => x.sessionId === STALE.sessionId) && calls('start').length === 1 && r2.code === 0 && /stopped a postbud/.test(r2.out), `stops ${JSON.stringify(s2)}, exit ${r2.code} · ${r2.out}`);
  }

  // ======== T4c a-live-postbud-that-cannot-be-stopped-gets-no-second (REVIEW-C-K1 C) ========
  if (part('T4c')) {
    const STALE = { id: 'cccc0001', cwd: join(D.postbud, 'work'), kind: 'background', startedAt: Date.now() - 3 * 3600_000, sessionId: 'cccc0001-1111-4222-8333-0000000000c3', name: 'computer-mcp-postbud', pid: process.pid, status: 'idle' };
    reset({ beat: true, stopAccepts: 'none' }); live([STALE, CHAT_A]);   // Claude refuses both id forms: the hung postbud stays
    const r = cli('start'), left = JSON.parse(readFileSync(LIVE, 'utf8'));
    check('T4c a-live-postbud-that-cannot-be-stopped-gets-no-second: a stale postbud WITH a process whose verified stop fails -> no second postbud is started, exit 1, and it says why',
      calls('stop').length >= 2 && calls('start').length === 0 && left.some(x => x.sessionId === STALE.sessionId) && r.code !== 0 && /still runs with a process and could not be stopped/.test(r.out),
      `${calls('stop').length} stop(s), ${calls('start').length} start(s), exit ${r.code} · ${r.out}`);
  }

  // ======== T5 a-start-counts-only-with-a-beat (review K1 F2) ========
  if (part('T5')) {
    reset({});                                                  // the stand-in starts (exit 0), but its postbud never checks the queue
    const r = cliS(SCALE, 'start');
    check('T5 a-start-counts-only-with-a-beat: a postbud that starts (exit 0) but never checks the queue is a failed start, non-zero, never "started"',
      calls('start').length === 1 && r.code !== 0 && /did not check the queue within/.test(r.out) && !/postbud started in/.test(r.out), `exit ${r.code} · ${r.out}`);
    reset({});
    await gateway(PORTS[1], async () => {
      await until(() => postbudActs().some(e => /HELD/.test(e.detail)), 60_000);
      await sleep(7000);                                        // > the 5-min pause at the test clock (6 s): a 4th start would show here
    });
    const acts = postbudActs(), held = acts.filter(e => /HELD/.test(e.detail));
    check('T5 ...through the gateway that round is an error with the 5-min pause, never "ok"',
      acts.length >= 1 && acts[0].outcome === 'error' && /FAILED \(next try in 5 min\)/.test(acts[0].detail) && /did not check the queue/.test(acts[0].detail), JSON.stringify(acts.map(a => [a.outcome, a.detail])));
    check('T5 ...after 3 such starts within the hour the gateway holds - no 4th start - and logs it once',
      calls('start').length === 3 && held.length === 1 && acts.every(e => e.outcome === 'error'), `${calls('start').length} start(s) · ${JSON.stringify(acts.map(a => [a.outcome, a.detail.slice(0, 110)]))}`);
  }

  // ======== T6 slow-stops-and-dead-listings (review K1 F3) ========
  if (part('T6')) {
    // (a) a dead listing that no stop removes is stopped once (C's verified stop: short + full, up to 3 tries) - not again
    reset({ beat: true });
    cli('start');
    const first = calls('stop').length;
    live([ZOMBIE, CHAT_A]); oldBeat(); dbRun("DELETE FROM orchestration WHERE k = 'postbud-start'");   // later: the new postbud was retired, its claim is long over
    const again = cli('start');
    check('T6 slow-stops-and-dead-listings: a dead listing that no stop removes is remembered and not stopped again at the next start',
      first >= 2 && calls('stop').length === first && calls('start').length === 2 && /not stopped again/.test(again.out), `${first} stop(s), then ${calls('stop').length} · ${calls('start').length} start(s) · ${again.out}`);
    // (b) C: the claim is renewed while the stops run - every stop takes 1.5 s (6 calls on the dead listing = 9 s) while the
    // claim's window is 2.4 s (x0.02); a second start 3 s in is refused outright
    reset({ beat: true, stopDelayMs: 1500 });
    const p1 = cliAsync(SCALE, 'start'); await sleep(3000);
    const p2 = cliAsync(SCALE, 'start');
    const [a1, a2] = await Promise.all([p1, p2]);
    check('T6 ...the claim is held while slow stops run: exactly one launch, and a second start meanwhile is refused (never two at once)',
      calls('start').length === 1 && a1.code === 0 && a2.code !== 0 && /never two at once/.test(a2.out), `${calls('start').length} launch(es) · first exit ${a1.code}: ${a1.out.trim().split('\n').pop()} · second exit ${a2.code}: ${a2.out.trim().split('\n').pop()}`);
    // (c) K1 round 2: A's stop hangs past its claim; B claims and starts in that moment; A must not start a second postbud
    reset({ beat: true, stopDelayMs: 8000, slowOnce: true }); writeFileSync(SLOW, '1');
    const pa = cliAsync(1, 'start');
    await until(() => calls('stop').length >= 1, 20_000);       // A is inside its first stop (it hangs 8 s)
    dbRun(`UPDATE orchestration SET at = at - ${3600_000} WHERE k = 'postbud-start'`);   // A's claim is older than 120 s now
    const B = cli('start');                                     // a start in that moment (the next round, or a hand-typed one)
    oldBeat();                                                  // B's postbud does not check again: only A's claim can stop A now
    const a = await pa;
    check('T6 ...a start whose stops outlast its claim does not start beside the start that took the claim over (never two at once)',
      calls('start').length === 1 && B.code === 0 && a.code !== 0 && /another start took over/.test(a.out), `${calls('start').length} start(s) · B: exit ${B.code} ${B.out.trim().split('\n').pop()} · A: exit ${a.code} ${a.out.trim().split('\n').pop()}`);
    // (d) the gateway never runs a second launcher while one runs: the stand-in launch takes 5 s, the round comes every 1.8 s
    reset({ beat: true, startDelayMs: 5000 }); live([CHAT_A]);
    await gateway(PORTS[1], async () => { await until(() => postbudActs()[0], 25_000); await sleep(2500); });
    const acts = postbudActs();
    check('T6 ...the gateway never starts a second launcher while one runs: one round while the slow launch ran, and it is ok',
      acts.length === 1 && acts[0].outcome === 'ok' && calls('start').length === 1, `${calls('start').length} launch(es) · ${JSON.stringify(acts.map(a => [a.outcome, a.detail.slice(-90)]))}`);
  }

  // ======== T7 a-kick-during-the-pause-starts-nothing (review K1 MU1) ========
  if (part('T7')) {
    reset({ startFails: true });                                // the first round fails: the 5-min pause begins
    const reply = await gateway(PORTS[0], async (base) => {
      await until(() => postbudActs()[0], 20_000);
      await sleep(2500);                                        // past the kick's own 20-s window (2 s at x0.1), inside the 5-min pause (30 s)
      const ex = await connect(base, ['read', 'execute']);
      try { const t = await ex.call('bridge_send', { session_id: A, instruction: 'Ordre til chat A (T7, under pausen).', wait_seconds: 3 }); await sleep(1500); return t; } finally { await ex.c.close(); }
    }, { CMCP_TEST_POSTBUD_SCALE: '0.1' });
    const acts = postbudActs();
    check('T7 a-kick-during-the-pause-starts-nothing: a bridge_send kick inside the 5-min pause after a failed start runs no launcher and starts nothing',
      acts.length === 1 && calls('start').length === 1 && !/postbud was started/.test(reply), `${acts.length} round(s), ${calls('start').length} start(s) · ${JSON.stringify(acts.map(a => [a.outcome, a.detail.slice(0, 100)]))} · ${reply}`);
  }

  // ======== T9 switches-read-again-before-the-start (K1 D7 in C's form, REVIEW-C-K1 F) ========
  if (part('T9')) {
    const OFF = join(D.remote, 'postbud-off');
    // Use an OS-assigned port AND a live identity: port 0 in status makes remoteHold() see a closed gateway and exit silently
    // before the Terminal recheck. The loopback responder also lets a mutant without that recheck reach the actual launch.
    const { gatewayFixture } = await import('./stop-gateway-fixture.mjs');
    const identity = await runtime.groupSpawns(() => gatewayFixture());
    // control(): a fresh signed control (Remote on, no STOP epoch) - an earlier part's gateway close published its STOP there
    const gw = (terminalUntil) => { control(); writeFileSync(PATHS.status, JSON.stringify({ ...identity, terminalUntil })); };
    // (a) a hand-typed start: `postbud stop` (its marker) arrives while the start is stopping an old listing (that stop takes 4 s)
    reset({ beat: true, stopDelayMs: 4000 });
    const pa = cliAsync(1, 'start');
    await until(() => calls('stop').length >= 1, 20_000);
    writeFileSync(OFF, new Date().toISOString() + '\n', { mode: 0o600 });
    const a = await pa;
    const offKept = existsSync(OFF); rmSync(OFF, { force: true });
    check('T9 switches-read-again-before-the-start: a `postbud stop` given while a hand-typed start was still stopping old listings -> nothing is started, the stop holds',
      calls('start').length === 0 && a.code !== 0 && /postbud stop was given meanwhile/.test(a.out) && offKept, `${calls('start').length} start(s), exit ${a.code}, marker kept ${offKept} · ${a.out}`);
    // (b) the gateway's start (--gateway-session): Terminal access is switched off (the gateway's status says so) during the stops
    reset({ beat: true, stopDelayMs: 4000 }); gw(Date.now() + 3600_000);
    const pb = cliAsync(1, 'start', '--gateway-session', (await import('node:crypto')).randomUUID());
    const stopping = await until(() => calls('stop').length >= 1, 20_000);
    gw(0);
    const r = await pb;
    check('T9 ...the gateway\'s start reads Terminal access again right before it starts: switched off meanwhile -> nothing is started, and it says why',
      stopping && calls('start').length === 0 && r.code !== 0 && /Terminal access was switched off meanwhile/.test(r.out),
      `stopping before Terminal off ${!!stopping}, ${calls('start').length} start(s), exit ${r.code} · ${r.out.trim().split('\n').at(-1)}`);
  }

  // ======== T10 a-gateway-start-never-clears-a-stop (K1 G3; C clears the marker only for a hand-typed start) ========
  if (part('T10')) {
    const OFF = join(D.remote, 'postbud-off');
    // (a) the gateway found no marker and started its CLI; in that moment the owner's `postbud stop` wrote it - before the CLI's first
    // line. The gateway is up (files and PIDs) and Terminal access is on, so only the stop can hold this start
    reset({ beat: true }); control();                           // a fresh signed control: Remote on, no STOP epoch
    writeFileSync(PATHS.status, JSON.stringify({ pid: process.pid, panelPid: process.pid, runId: 't10', port: PORTS[0], remoteEnabled: true, terminalUntil: Date.now() + 3600_000 }));
    writeFileSync(OFF, new Date().toISOString() + '\n', { mode: 0o600 });
    const r = cli('start', '--gateway-session', (await import('node:crypto')).randomUUID());
    const kept = existsSync(OFF);
    check('T10 a-gateway-start-never-clears-a-stop: a `postbud stop` written before the gateway\'s CLI began -> nothing is started, and the stop stays',
      calls('start').length === 0 && kept, `${calls('start').length} start(s), exit ${r.code}, marker kept ${kept} · ${r.out}`);
    // (b) guard: a HAND-TYPED start is the owner's own act at the Mac - it clears their earlier stop and starts
    reset({ beat: true });
    writeFileSync(OFF, new Date().toISOString() + '\n', { mode: 0o600 });
    const h = cli('start');
    const cleared = !existsSync(OFF); rmSync(OFF, { force: true });
    check('T10 ...guard: a hand-typed start clears the owner\'s earlier stop and starts (one start, it checked the queue)',
      calls('start').length === 1 && h.code === 0 && cleared && /postbud started in .* - it checked the queue/.test(h.out), `${calls('start').length} start(s), exit ${h.code}, cleared ${cleared} · ${h.out}`);
  }

  // ======== T8 never-a-foreign-chat-and-one-name-rule (review K1 MU2, F8, §7.1) ========
  if (part('T8')) {
    reset({ beat: true });
    const WORK = join(D.postbud, 'work'), old = Date.now() - 3 * 3600_000, C_ID = 'eeeeeeee-1111-4222-8333-0000000000e1';
    const INTERACTIVE = { id: 'cccccccc', cwd: WORK, kind: 'interactive', startedAt: old, sessionId: 'cccccccc-1111-4222-8333-0000000000c1', pid: process.pid, status: 'idle' };   // a chat opened in the postbud folder, no name
    const ELSEWHERE = { id: 'dddddddd', cwd: D.proj, kind: 'background', startedAt: old, sessionId: 'dddddddd-1111-4222-8333-0000000000d1', name: 'computer-mcp-postbud', pid: process.pid, status: 'idle' };   // the name, in another folder
    const C_POSTBUD = { id: 'eeeeeeee', cwd: WORK, kind: 'background', startedAt: old, sessionId: C_ID, name: `computer-mcp-postbud-${C_ID}`, pid: process.pid, status: 'idle' };   // version C's name (--session-id)
    const NAMELESS = { id: 'ffffffff', cwd: WORK, kind: 'background', startedAt: old, sessionId: 'ffffffff-1111-4222-8333-0000000000f1', pid: process.pid, status: 'idle' };   // C: a nameless background session there may be a chat the postbud resumed
    // review F8: the kind decides, not only the name - a VISIBLE chat in the postbud folder that carries a postbud name (the
    // postbud opened as a chat a moment ago keeps its name). Counted, it would block the start as a young postbud ("postbud
    // starting") and `bridge postbud stop` would stop it (a nameless chat alone never tests this: the name rule drops it first)
    const INTERACTIVE_NAMED = { id: 'c2c2c2c2', cwd: WORK, kind: 'interactive', startedAt: Date.now(), sessionId: 'c2c2c2c2-1111-4222-8333-0000000000c2', name: 'computer-mcp-postbud', pid: process.pid, status: 'idle' };
    const FOREIGN = /^(cccccccc|c2c2c2c2|dddddddd|ffffffff)/;
    live([ZOMBIE, CHAT_A, INTERACTIVE, INTERACTIVE_NAMED, ELSEWHERE, C_POSTBUD, NAMELESS]);
    const r = cli('start'), stopped = calls('stop').map(s => s.argv[1]);
    check('T8 never-a-foreign-chat: an interactive chat in the postbud folder (also one with a postbud name, opened just now), a postbud-named session in another folder and (C) a nameless session are never stopped and never block the start',
      stopped.length > 0 && !stopped.some(id => FOREIGN.test(id)) && calls('start').length === 1, `stopped ${JSON.stringify(stopped)} · ${r.out}`);
    check('T8 ...one name rule with K1: version C\'s postbud (computer-mcp-postbud-<session UUID>) is recognised and replaced', stopped.includes('eeeeeeee'), `stopped ${JSON.stringify(stopped)}`);
    // review F8 on the other path that counts postbuds: `bridge postbud stop` stops every listing it counts - never a chat
    const n0 = calls('stop').length, rs = cli('stop'), byStop = calls('stop').slice(n0).map(s => s.argv[1]);
    rmSync(join(D.remote, 'postbud-off'), { force: true });   // the stop's marker would hold the later parts' gateway starts
    check('T8 ...`bridge postbud stop` stops the postbud it started and never an interactive chat in the postbud folder, not even one with a postbud name',
      byStop.length > 0 && byStop.includes(sidOf(calls('start')[0])?.slice(0, 8)) && !byStop.some(id => FOREIGN.test(id)), `stopped ${JSON.stringify(byStop)} · ${rs.out.trim()}`);
    const names = { 'computer-mcp-postbud': true, 'computer-mcp-postbud-mweyybss': true, [`computer-mcp-postbud-${C_ID}`]: true,
      [`computer-mcp-resume-${C_ID}`]: false, 'computer-mcp-postbud-': false, 'x-computer-mcp-postbud': false, 'computer-mcp-postbud-a b': false, 'computer-mcp-postbud--x': false };
    const wrong = Object.entries(names).filter(([n, ok]) => !(POSTBUD_NAME instanceof RegExp) || POSTBUD_NAME.test(n) !== ok);
    check('T8 ...bridge.js exports ONE postbud name rule (POSTBUD_NAME) for K1 and C: the old, the K1 and the C names, nothing else',
      wrong.length === 0, wrong.length ? `wrong for ${JSON.stringify(wrong.map(w => w[0]))}` : `all ${Object.keys(names).length} names right`);
    check('T8 ...C\'s exactness on top: the uuid name is a postbud only for its OWN session id',
      isPostbudName(`computer-mcp-postbud-${C_ID}`, C_ID) && !isPostbudName(`computer-mcp-postbud-${C_ID}`, 'aaaaaaaa-0000-4000-8000-000000000000') && isPostbudName('computer-mcp-postbud-mweyybss', 'x') && isPostbudName('computer-mcp-postbud', 'x'),
      'isPostbudName(uuid name, own id) / (uuid name, another id) / K1 name / old name');
    check('T8 ...no model call anywhere', calls('MODEL').length === 0, JSON.stringify(calls('MODEL')));
  }

  // ======== T11 c-stop3-gateway-starts-despite-a-zombie-listing (DIAGNOSE-722 §6/§7) ========
  // C adopts a previous postbud bound to this queue at start and stops it before anything new starts (reapBackground). The
  // measured fdda7c5b cannot be stopped: C's gateway must still start, serve, and get a working postbud next to it.
  if (part('T11')) {
    const D1 = reset({ beat: true });
    const SLOW = 0.2;                                          // the dead listing's retry: 5 min -> 60 s; the cleanup round stays every 15 s
    const t0 = Date.now();
    let seen = null, startErr = null;
    try {
      seen = await gateway(PORTS[0], async (base, g) => {
        const health = await fetch(`${base}/healthz`).then(async x => ({ status: x.status, body: await x.json() })).catch(e => ({ error: e.message }));
        await until(() => calls('start')[0], 20_000);
        await until(() => beatAt() > t0, 20_000);
        // 9/12 (review R10, red once at load ~150): the postbud's poll is read while the gateway still runs. Read after the close, the stub's
        // LAST poll can be one made after the gateway wrote Terminal off at its shutdown (held: 'terminal access is off', wake []) - the
        // check then judged the close, not the start. A poll that never lists chat A's delivery for a wake still leaves `poll` without it.
        const pollUp = await until(() => { try { const p = JSON.parse(readFileSync(POLL, 'utf8')); return (p.wake || []).some(w => w.delivery === D1?.id && w.sessionId === A) ? p : null; } catch { return null; } }, 20_000);
        await sleep(Math.max(0, t0 + 34_000 - Date.now()));   // two of the gateway's 15-s cleanup rounds
        return { health, pid: g.pid, status: readJSON(PATHS.status), pollUp, endAt: Date.now() };   // the close (and its own last try) comes after endAt
      }, { CMCP_TEST_POSTBUD_SCALE: String(SLOW) });
    } catch (e) { startErr = e.message; }
    const starts = calls('start'), name = nameOf(starts[0]), sid = sidOf(starts[0]), zs = zombieStops(), acts = postbudActs();
    let poll = seen?.pollUp || {}; if (!seen?.pollUp) { try { poll = JSON.parse(readFileSync(POLL, 'utf8')); } catch { poll = {}; } }
    check('T11 c-stop3-gateway-starts-despite-a-zombie-listing: C\'s gateway starts and serves /healthz while fdda7c5b is listed',
      !startErr && seen?.health?.status === 200 && seen.health.body?.ok === true && seen.health.body.pid === seen.pid, startErr || JSON.stringify(seen?.health));
    const endAt = seen?.endAt || t0 + 34_000, warned = errorLines(/fdda7c5b-5b71-4d93-a74d-edbc343dac68/).filter(e => e.at <= endAt);
    check('T11 ...the startup cleanup reports the dead listing ONCE, as a warning that names it, and the gateway carries on',
      warned.length === 1 && /previous run's background cleanup did not finish/.test(warned[0]?.message || '') && /listed without a process/.test(warned[0]?.message || ''),
      `${warned.length} error line(s): ${JSON.stringify(warned.map(w => w.message))}`);
    check('T11 ...a working postbud: exactly one start, with an exact identity C recorded before the launch, a fresh beat, and chat A\'s delivery listed for a wake',
      starts.length === 1 && NEW_NAME.test(name || '') && NEW_NAME.exec(name)[1] === sid && (seen?.status?.postbudSessions || []).some(r => r.sessionId === sid)
        && beatAt() > t0 && (poll.wake || []).some(w => w.delivery === D1?.id && w.sessionId === A) && acts.length === 1 && acts[0].outcome === 'ok',
      `${starts.length} start(s), name ${name}, recorded ${JSON.stringify((seen?.status?.postbudSessions || []).map(r => r.sessionId))}, beat ${new Date(beatAt()).toISOString()}, rounds ${JSON.stringify(acts.map(a => [a.outcome, a.detail.slice(-80)]))}, poll ${JSON.stringify(poll).slice(0, 120)}`);
    // 3 verified tries at the start and 3 before the new postbud; the 15-s rounds at ~15 s and ~30 s leave it alone (next try after 60 s)
    const beforeClose = zs.filter(s => s.at <= endAt);
    check('T11 ...the dead listing is not retried every 15 s: one verified stop at the start (short id, then full id; at most 6 calls) in 34 s, and none from the new start',
      beforeClose.length <= 6 && shortThenFull(beforeClose), `${beforeClose.length} stop call(s) for fdda7c5b in 34 s: ${zs.map(s => `${s.argv[1].length > 8 ? 'full' : 'short'}@${s.at - t0}`).join(', ')} ms after start`);
    const after = JSON.parse(readFileSync(LIVE, 'utf8'));
    check('T11 ...close: the new postbud is stopped by its own id, the dead listing is tried again and stays listed, and the gateway exits',
      !!sid && calls('stop').some(s => s.argv[1] === sid || s.argv[1] === sid.slice(0, 8)) && !after.some(x => x.sessionId === sid) && after.some(x => x.sessionId === ZOMBIE.sessionId) && closed?.signal === null && closed?.code !== null,
      `exit ${closed?.code} signal ${closed?.signal}, left ${JSON.stringify(after.map(x => x.id))}`);
    check('T11 ...no model call anywhere', calls('MODEL').length === 0, JSON.stringify(calls('MODEL')));
  }

  // ======== T12 k1-era-postbud-is-adopted-and-stopped ========
  // If the K1 hotfix is installed before C, a postbud named computer-mcp-postbud-<base36 time> may run when C takes over.
  // C must adopt it (folder, name, background, the mod bound to this queue) - or a STOP or a close would leave it running.
  if (part('T12')) {
    reset({}, false);
    const K1ERA = { id: 'c1c1c1c1', cwd: join(D.postbud, 'work'), kind: 'background', startedAt: Date.now() - 600_000, sessionId: 'c1c1c1c1-1111-4222-8333-0000000000c1', name: 'computer-mcp-postbud-mweyybss', pid: process.pid, status: 'idle' };
    const ELSEWHERE = { ...K1ERA, id: 'e1e1e1e1', sessionId: 'e1e1e1e1-1111-4222-8333-0000000000e1', cwd: D.proj };   // same name, another folder: never ours
    live([K1ERA, ELSEWHERE, CHAT_A]);
    const k1Stop = (c) => c.argv[1] === K1ERA.sessionId || c.argv[1] === K1ERA.id;
    await gateway(PORTS[1], async () => { await until(() => calls('stop').some(k1Stop), 10_000); });
    const stops = calls('stop'), left = JSON.parse(readFileSync(LIVE, 'utf8'));
    check('T12 k1-era-postbud-is-adopted-and-stopped: a postbud the K1 hotfix started is ours - stopped like any previous run\'s postbud, by its own id',
      stops.some(k1Stop) && !left.some(x => x.sessionId === K1ERA.sessionId), `stops ${JSON.stringify(stops.map(s => s.argv[1]))}, left ${JSON.stringify(left.map(x => x.id))}`);
    check('T12 ...and nothing else: the same name in another folder and the chat stay untouched',
      !stops.some(c => [ELSEWHERE.sessionId, ELSEWHERE.id, A].includes(c.argv[1])) && left.some(x => x.sessionId === ELSEWHERE.sessionId) && left.some(x => x.sessionId === A), JSON.stringify(left.map(x => x.id)));
  }

  // ======== T13 a-close-clears-live-postbude-before-the-dead-listing (REVIEW-C-K1 A) ========
  // fdda7c5b is adopted at the gateway's start and has the lowest rowid; before the fix the close stopped it FIRST (3 verified tries
  // x 2 id forms, each up to 5 s live), and the panel SIGKILLs the gateway after 30 s - before the new postbud was stopped.
  if (part('T13')) {
    reset({ beat: true, afterBeatDelayMs: Number(process.env.K1_T13_AFTER_BEAT_MS) || 0 });
    const t0 = Date.now();
    let seen = null, err = null;
    try {
      seen = await gateway(PORTS[0], async () => {
        // Wait for the gateway's completed launch, not just the stub's first beat: shutdown awaits postbudStarts.
        // Also prove that startup cleanup remembered fdda7c5b, so shutdown owes it only one verified try.
        let observed;
        const ready = await until(() => {
          const sid = sidOf(calls('start')[0]), b = new Bridge();
          try {
            observed = { sid, beat: beatAt() > t0,
              settled: !!sid && b.ownedBackground().some(r => r.sessionId === sid && !r.launching),
              launched: postbudActs().some(e => e.at >= t0 && e.outcome === 'ok' && /^started on demand/.test(e.detail || '')),
              zombieRemembered: !!b.postbudStopTried(3_600_000 * SCALE)[ZOMBIE.sessionId] };
          } finally { b.close(); }
          return observed.sid && observed.beat && observed.settled && observed.launched && observed.zombieRemembered;
        }, GATEWAY_START_MS);
        check('T13 setup: gateway reports a settled working postbud and remembers the zombie', !!ready, JSON.stringify(observed));
        if (!ready) throw new Error(`T13 startup barrier timed out: ${JSON.stringify(observed)}`);
        writeFileSync(MODE, JSON.stringify({ beat: true, zombieStopDelayMs: 4000 }));   // from now on its stop takes 4 s, as live
        // 9/12 (review R10; red once at load ~150: 10 330 ms, with the gateway's own start taking 31-39 s): the 5-s ceiling was the test's own,
        // as in T14 (a) (a5cd847) - it now follows the test volume the same way: 5 s + 12 x the median of five 4-KB write+fsync probes, cap 12 s.
        // The order is unchanged and strict: the new postbud is stopped before any try on fdda7c5b. K1_T13_CLOSE_FIXED=1 is the old fixed 5 s.
        const probe = () => { const f = join(TMP, 'fsync-canary-t13'), ms = []; for (let i = 0; i < 5; i++) { const t0p = performance.now(); const fd = openSync(f, 'w'); writeSync(fd, 'x'.repeat(4096)); fsyncSync(fd); closeSync(fd); ms.push(performance.now() - t0p); } rmSync(f, { force: true }); return ms.sort((x, y) => x - y)[2]; };
        const fsyncMs = Math.round(probe()), limitMs = process.env.K1_T13_CLOSE_FIXED === '1' ? 5000 : Math.min(12_000, 5000 + 12 * fsyncMs);
        console.log(`T13: the close must stop the new postbud within ${limitMs} ms (5 s + 12 x the test volume's fsync probe, median ${fsyncMs} ms, cap 12 s)`);
        return { closeAt: Date.now(), fsyncMs, limitMs };                // the close (SIGTERM) comes right after this
      });
    } catch (e) { err = e.message; }
    const sid = sidOf(calls('start')[0]), closeAt = closed?.closeAt || seen?.closeAt || Date.now();
    const liveStop = calls('stop').find(c => c.at >= closeAt && (c.argv[1] === sid || c.argv[1] === sid?.slice(0, 8)));
    const zAfter = zombieStops().filter(c => c.at >= closeAt), after = JSON.parse(readFileSync(LIVE, 'utf8'));
    check('T13 a-close-clears-live-postbude-before-the-dead-listing: the close stops the new postbud first - within its ceiling (5 s on a quick volume, scaled by the volume\'s fsync, cap 12 s), before any try on fdda7c5b (whose stop takes 4 s)',
      !err && !!liveStop && liveStop.at - closeAt < (seen?.limitMs || 5000) && (!zAfter.length || liveStop.at <= zAfter[0].at) && !after.some(x => x.sessionId === sid),
      err || `new postbud stopped ${liveStop ? liveStop.at - closeAt : 'never'} ms after the close (ceiling ${seen?.limitMs} ms, fsync median ${seen?.fsyncMs} ms); fdda7c5b tries after the close at ${zAfter.map(z => z.at - closeAt).join(', ')} ms`);
    // The synthetic live pid is this still-running test: processGone can spend 5 s on it, then the zombie costs 2 x 4 s
    // (each stop is capped at 5 s), listing/identity calls and the final 300 ms flush. 15 s was the test's own kill, not
    // a gateway deadline. Observe shutdown + the real exit; keep the panel's actual <30 s requirement.
    check('T13 ...and fdda7c5b gets ONE verified try (short id, then full id); gateway reports shutdown and exits within the panel\'s 30 s',
      !err && shortThenFull(zAfter) && zAfter.length === 2 && closed?.shutdownReported && !closed.guardExpired &&
        closed.code === 1 && closed.signal === null && closed.elapsedMs !== null && closed.elapsedMs < 30_000,
      `${zAfter.length} fdda7c5b stop call(s) after the close, gateway exit ${closed?.code} signal ${closed?.signal} after ${closed?.elapsedMs} ms; shutdown reported ${!!closed?.shutdownReported}; guard expired ${closed?.guardExpired}`);
  }

  // ======== T14 c-plus1-postbud-listed-under-another-id (C+1, measured live 16/11) ========
  // Claude Code 2.1.322 lists `--bg --session-id X -n computer-mcp-postbud-X` under ANOTHER session id (4ab8bd41 -> f3395592), as
  // a 3-process tree whose LEAF pid is listed. C matched by X, found nothing, «verified» a stop that never happened and forgot the
  // record within one 15-s round: a close or a STOP never stopped the running postbud. The stand-in does exactly that here.
  if (part('T14')) {
    const { startedBy, stopPostbud } = await import(join(SRC, 'postbud.js'));
    const ownedRows = () => { const b = new Bridge(); try { return b.ownedBackground(); } finally { b.close(); } };
    const listedNow = () => JSON.parse(readFileSync(LIVE, 'utf8'));
    const gone = (pid) => { if (!(Number(pid) > 0)) return false; try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } };
    const killTree = (l) => { try { if (l?.root) process.kill(-l.root, 'SIGKILL'); } catch { /* gone */ } };
    const TREEMODE = { beat: true, realId: true, tree: true };
    // (a) the gateway's on-demand postbud, listed under another id, in the real tree - recorded, kept by the 15-s round, then the close
    reset(TREEMODE);
    let a = null, errA = null;
    try {
      a = await gateway(PORTS[1], async () => {
        const st = await until(() => calls('start')[0], 20_000);
        const chosen = sidOf(st), name = nameOf(st);
        const l = await until(() => listedNow().find(x => x.name === name && x.pid), 20_000);
        const rec = await until(() => ownedRows().find(r => r.name === name && r.sessionId === l?.sessionId && r.pid === l?.pid), 15_000);
        await sleep(16_500);                                            // one full 15-s round of the gateway's reaper
        const still = ownedRows().find(r => r.name === name && r.sessionId === l?.sessionId);
        // zombie-flak (t14fix/t14lock 9/12, load 45-70 but the test volume's fsync 10-40x slower than in the full runs: median 0.57-0.70 s,
        // sampler `io`): the close path writes the status, the stop mark and the queue (each a commit with an fsync) before it reads the
        // list and places `claude stop`; it took 7.3 s and 8.4 s there, against 0.3-1.4 s in the full runs at fsync medians of 16-231 ms.
        // The 5-s ceiling was the test's own. It now follows the volume the test runs on, measured right here: 5 s + 12 x the median of
        // five 4-KB write+fsync probes (about 11 fsync-bound steps were seen), never over 12 s (still under the reaper's 15-s round, and the
        // panel's 30-s hold is checked on its own below). K1_T14_CLOSE_LIST_MS makes the close-time `claude agents` that slow (the mutant:
        // a close that places its stop late); K1_T14_CLOSE_FIXED=1 is the old fixed 5 s.
        const probe = () => { const f = join(TMP, 'fsync-canary'), ms = []; for (let i = 0; i < 5; i++) { const t0 = performance.now(); const fd = openSync(f, 'w'); writeSync(fd, 'x'.repeat(4096)); fsyncSync(fd); closeSync(fd); ms.push(performance.now() - t0); } rmSync(f, { force: true }); return ms.sort((x, y) => x - y)[2]; };
        const fsyncMs = Math.round(probe()), limitMs = process.env.K1_T14_CLOSE_FIXED === '1' ? 5000 : Math.min(12_000, 5000 + 12 * fsyncMs);
        console.log(`T14: the close's stop must be placed within ${limitMs} ms (5 s + 12 x the test volume's fsync probe, median ${fsyncMs} ms, cap 12 s)`);
        if (Number(process.env.K1_T14_CLOSE_LIST_MS) > 0) writeFileSync(MODE, JSON.stringify({ ...TREEMODE, agentsDelayMs: Number(process.env.K1_T14_CLOSE_LIST_MS) }));
        return { chosen, name, l, rec, still, fsyncMs, limitMs, alive: !!l && !gone(l.pid) && !gone(l.root), closeAt: Date.now() };
      });
    } catch (e) { errA = e.message; }
    const doneA = Date.now();
    check('T14 c-plus1-records-the-real-identity: Claude lists C\'s postbud under ANOTHER session id - C records that id and the listed pid (the leaf of the real claude -> bg-pty-host -> bg-spare tree), C\'s chosen id kept as chosenId',
      !errA && !!a?.rec && a.l.sessionId !== a.chosen && a.rec.chosenId === a.chosen && a.rec.pid === a.l.pid && a.alive,
      errA || JSON.stringify({ chosen: a?.chosen, listed: a?.l?.sessionId, rec: a?.rec ? { sid: a.rec.sessionId, chosenId: a.rec.chosenId, pid: a.rec.pid } : null, alive: a?.alive }));
    check('T14 ...the 15-s round keeps it (9372350 «verified» a stop that never happened and forgot the record)', !!a?.still, JSON.stringify(a?.still || null));
    const stopA = a?.l && calls('stop').find(c => c.at >= a.closeAt && (c.argv[1] === a.l.id || c.argv[1] === a.l.sessionId));   // a red (a) must not throw here: (b) and (c) still run
    const goneA = a?.l ? !!(await until(() => gone(a.l.pid) && gone(a.l.root), 5000)) : false;
    check('T14 ...close: the gateway stops it by Claude\'s id within its ceiling (5 s on a quick volume, scaled by the volume\'s fsync, cap 12 s), the whole process tree is gone, the record too, and the gateway exits within the panel\'s 30 s',
      !!stopA && stopA.at - a.closeAt < (a.limitMs || 5000) && goneA && closed?.signal === null && doneA - a.closeAt < 30_000 && !ownedRows().some(r => r.name === a?.name),
      JSON.stringify({ stopMs: stopA ? stopA.at - a?.closeAt : null, limitMs: a?.limitMs, fsyncMs: a?.fsyncMs, treeGone: goneA, exit: closed?.code, signal: closed?.signal, ms: doneA - (a?.closeAt || doneA) }));
    killTree(a?.l);

    // (b) never a second: a hung postbud C started (listed under another id, WITH a process) whose stop does not take gets no second
    reset(TREEMODE, false);
    const first = cliS(SCALE, 'start');
    const l1 = listedNow().find(x => NEW_NAME.test(x.name || '') && x.pid);
    await sleep(3000);                                                  // past the start claim and «young» (120 s x 0.02)
    oldBeat();                                                          // it hangs: no check of the queue for 22 h
    writeFileSync(MODE, JSON.stringify({ ...TREEMODE, stopAccepts: 'none' }));
    const second = cliS(SCALE, 'start');
    check('T14 ...never a second: a hung postbud C started (listed under another id, with a process) that cannot be stopped gets NO second one beside it',
      first.code === 0 && !!l1 && l1.sessionId !== sidOf(calls('start')[0]) && calls('start').length === 1 && second.code === 1 && /never two postbude at once/.test(second.out) && !gone(l1.pid),
      JSON.stringify({ first: first.code, starts: calls('start').length, second: second.code, out: second.out.trim().slice(-220) }));
    killTree(l1);

    // (c) verified by pid: a `claude stop` that removes the listing but leaves the process is NOT a stop
    reset(TREEMODE, false);
    const t3 = Date.now(), third = cliS(SCALE, 'start'), s3 = calls('start')[0];
    const l3 = listedNow().find(x => x.name === nameOf(s3) && x.pid);
    writeFileSync(MODE, JSON.stringify({ ...TREEMODE, stopLeavesProcess: true }));
    let why = '';
    try { await stopPostbud({ sessionId: l3?.sessionId, chosenId: sidOf(s3), name: l3?.name, kind: 'postbud', cwd: l3?.cwd, pid: l3?.pid, startedAt: l3?.startedAt, launchAt: t3, claude: CLAUDE }); }
    catch (e) { why = e.message; }
    check('T14 ...verified by pid: a stop that takes the listing away but leaves the process running is reported, never counted as stopped',
      third.code === 0 && !!l3 && /still runs/.test(why) && !gone(l3.pid),
      // the setup's own facts first (full1d 9/12 gave only «missing exact postbud session identity» = no listed process was found)
      `${why || 'stopPostbud resolved'} · start exit ${third.code}, ${calls('start').length} start call(s), listed entry ${JSON.stringify((() => { const e = listedNow().find(x => x.name === nameOf(s3)); return e ? { pid: e.pid, id: e.id } : null; })())}${third.code === 0 ? '' : ` · ${third.out.trim().slice(-200)}`}`);
    killTree(l3);

    // (d) never a postbud C did not start: only C's own name, kind background, the record's folder, a start after C's launch
    const X = 'abababab-1111-4222-8333-0000000000ab', WORK = join(D.postbud, 'work');
    const rec = { sessionId: X, kind: 'postbud', name: `computer-mcp-postbud-${X}`, cwd: WORK, launchAt: Date.now() };
    const mk = (o = {}) => ({ id: 'f0f0f0f0', sessionId: 'f0f0f0f0-1111-4222-8333-0000000000f0', name: rec.name, kind: 'background', cwd: WORK, startedAt: rec.launchAt + 100, pid: 1, ...o });
    check('T14 ...never a postbud C did not start: another postbud name, a chat, another folder, a start BEFORE C\'s launch, or a resume record never match C\'s record',
      startedBy(rec, mk()) && !startedBy(rec, mk({ name: 'computer-mcp-postbud-cdcdcdcd-1111-4222-8333-0000000000cd' })) && !startedBy(rec, mk({ kind: 'interactive' }))
      && !startedBy(rec, mk({ cwd: D.proj })) && !startedBy(rec, mk({ startedAt: rec.launchAt - 60_000 })) && !startedBy({ ...rec, kind: 'resume' }, mk()),
      'startedBy(own) / other name / interactive / other folder / started before the launch / a resume record');
    check('T14 ...no model call anywhere', calls('MODEL').length === 0, JSON.stringify(calls('MODEL')));

    // (e) STOP: `cli.js stop` with the gateway already dead (it cannot reap) stops the postbud listed under another id - the tree goes
    reset(TREEMODE);
    let e5 = null, errE = null;
    try {
      e5 = await gateway(PORTS[0], async (base, g) => {
        const st = await until(() => calls('start')[0], 20_000), name = nameOf(st);
        const l = await until(() => listedNow().find(x => x.name === name && x.pid), 20_000);
        await until(() => ownedRows().find(r => r.name === name && r.pid === l?.pid), 15_000);
        g.kill('SIGKILL'); await until(() => g.signalCode !== null, 5000);   // a gateway that can no longer reap
        const t1 = Date.now(), r = spawnSync(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'stop'], { env: ENV, encoding: 'utf8', timeout: 60_000 });
        const treeGone = l ? !!(await until(() => gone(l.pid) && gone(l.root), 5000)) : false;
        return { l, code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, ms: Date.now() - t1, treeGone };
      });
    } catch (e) { errE = e.message; }
    check('T14 ...STOP (cli.js stop, the gateway already dead): the postbud listed under another id is stopped by Claude\'s id and its whole tree is gone - within 30 s',
      !errE && !!e5?.treeGone && e5.ms < 30_000 && calls('stop').some(c => c.argv[1] === e5.l.id || c.argv[1] === e5.l.sessionId),
      errE || JSON.stringify({ code: e5?.code, ms: e5?.ms, treeGone: e5?.treeGone, out: e5?.out?.trim().slice(-260) }));
    killTree(e5?.l);
  }

  // ======== T15 c-plus2-pid-and-os-start-is-the-identity (C+2, measured live 17/11 14.53) ========
  // Claude Code 2.1.322 runs C's postbud in a CLAIMED SPARE: `claude bg-spare` pid 33821 was started by its daemon at 14:07:31,
  // C launched at 14:07:18.5 and Claude listed the session as started at 14:07:36.2. That day the daemon was cold and C+1's rule
  // held; with a warm daemon the spare CAN be older than C's launch - 5 s (derived, not measured), and «started at or after the
  // launch» would then skip the process check: STOP would trust the listing alone.
  // A real process plays the spare here, and C's launch is put 30 s after its OS start. No model; only part (g) runs a gateway (port 0).
  if (part('T15')) {
    const { recordIdentity, stopPostbud, reapBackground } = await import(join(SRC, 'postbud.js'));
    const WORK = join(D.postbud, 'work');
    const lstart = (pid, locale = 'C') => execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: locale } }).trim();
    const osStart = (pid) => { try { return Date.parse(lstart(pid)) || 0; } catch { return 0; } };
    const gone = (pid) => { try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } };
    const spares = [];
    const spare = async () => { const c = spawn('/bin/sleep', ['600'], { stdio: 'ignore' }); spares.push(c); await until(() => osStart(c.pid) > 0, 5000); return { pid: c.pid, start: osStart(c.pid) }; };
    const CHOSEN = 'c2c2c2c2-1111-4222-8333-0000000000c2', REAL = 'd2d2d2d2-1111-4222-8333-0000000000d2', NAME = `computer-mcp-postbud-${CHOSEN}`;
    const base = { kind: 'postbud', name: NAME, cwd: WORK, claude: CLAUDE, launching: false };
    const listing = (pid, startedAt) => ({ id: REAL.slice(0, 8), sessionId: REAL, name: NAME, kind: 'background', cwd: WORK, startedAt, pid, status: 'idle' });
    const owned = () => { const b = new Bridge(); try { return b.ownedBackground().find(r => r.name === NAME) || null; } finally { b.close(); } };
    /// the record as the gateway left it, Claude's listing of it, and one round of recordIdentity (the 15-s round, a close, a STOP)
    const identify = (rec, l) => {
      const b = new Bridge();
      try { b.db.prepare('DELETE FROM owned_background').run(); b.ownBackground(rec); live([ZOMBIE, CHAT_A, l]); return recordIdentity(b, JSON.parse(readFileSync(LIVE, 'utf8'))); }
      finally { b.close(); }
    };
    /// STOP's last step: `claude stop` took the listing away - only the process can still tell. killAfterMs ends the spare meanwhile.
    const stop = async (rec, killAfterMs = null) => {
      live([ZOMBIE, CHAT_A]);
      const timer = killAfterMs != null ? setTimeout(() => { try { process.kill(rec.pid, 'SIGKILL'); } catch { /* gone */ } }, killAfterMs) : null;
      const t = Date.now(); let err = '';
      try { await stopPostbud(rec); } catch (e) { err = e.message; }
      const ms = Date.now() - t; clearTimeout(timer);
      return { ms, err, goneAtEnd: gone(rec.pid) };
    };
    reset({}, false);
    try {
      // (a) the claimed spare, started 30 s before C's launch: recorded with its OS start, waited for, reported while it runs
      const s1 = await spare(), launchAt = s1.start + 30_000;
      const n1 = identify({ ...base, sessionId: CHOSEN, launchAt }, listing(s1.pid, launchAt + 1500));
      const r1 = owned();
      check('T15 c-plus2-records-pid-and-os-start: the record gets Claude\'s real id, the listed pid AND that process\'s OS start (procStart)',
        n1 === 1 && r1?.sessionId === REAL && r1.chosenId === CHOSEN && r1.pid === s1.pid && r1.procStart === s1.start,
        JSON.stringify({ n1, rec: r1 && { sid: r1.sessionId, pid: r1.pid, procStart: r1.procStart }, osStart: s1.start }));
      const a2 = r1 ? await stop(r1) : { err: 'no record' };
      check('T15 ...a spare started 30 s BEFORE the launch that still runs after 5 s is reported, never counted as stopped (C+1 returned at once)',
        /still runs/.test(a2.err) && a2.ms >= 4900 && !gone(s1.pid), JSON.stringify(a2));
      const a1 = r1 ? await stop(r1, 1200) : { err: 'no record' };
      check('T15 ...the same spare, ended 1.2 s into the stop: STOP waits until its process is gone',
        !a1.err && a1.ms >= 1100 && a1.goneAtEnd === true, JSON.stringify(a1));

      // (b) another process under the recorded pid - another OS start - is not ours. C's launch is put 1 s before it started, so
      // C+1's launch rule WOULD take it for the postbud (wait 5 s for it and report it as the postbud still running)
      const s2 = await spare(), earlier = s2.start - 60_000;
      identify({ ...base, sessionId: REAL, chosenId: CHOSEN, pid: s2.pid, procStart: earlier, launchAt: s2.start - 1000, startedAt: s2.start - 500 }, listing(s2.pid, s2.start - 500));
      const r2 = owned();
      check('T15 ...recordIdentity never takes the start again for a pid it already has one for (a later look may meet a process that reuses the pid)',
        r2?.procStart === earlier && r2.pid === s2.pid, JSON.stringify(r2 && { pid: r2.pid, procStart: r2.procStart, osStart: s2.start }));
      const b1 = r2 ? await stop(r2) : { err: 'no record' };
      // (no error while it still runs = it was not judged: had STOP taken it for ours, it would have waited 5 s and reported it)
      check('T15 ...a different process that reuses the pid (another OS start) is NOT ours: STOP neither waits for it nor reports it, and leaves it running',
        !b1.err && !gone(s2.pid), JSON.stringify(b1));

      // (c) a record from before C+2 (no procStart), not listed: exactly C+1's launch rule
      const s3 = await spare(), legacy = { ...base, sessionId: REAL, chosenId: CHOSEN, pid: s3.pid };
      const c1 = await stop({ ...legacy, launchAt: s3.start + 30_000 });
      check('T15 ...a record without procStart keeps C+1\'s rule: a process started more than 5 s before the launch is not judged (no wait), as on e001080',
        !c1.err && !gone(s3.pid), JSON.stringify(c1));
      const c2 = await stop({ ...legacy, launchAt: s3.start - 1000 });
      check('T15 ...and one started after the launch - 5 s is waited for and reported after 5 s, as on e001080',
        /still runs/.test(c2.err) && c2.ms >= 4900 && !gone(s3.pid), JSON.stringify(c2));

      // (d) the record e001080 wrote for a running postbud (no procStart): while Claude still lists its pid, the next round takes the
      // start - so the postbud running when C+2 is installed is covered by the next close or STOP
      const s4 = await spare(), launch4 = s4.start + 30_000;
      identify({ ...legacy, pid: s4.pid, launchAt: launch4, startedAt: launch4 + 1500 }, listing(s4.pid, launch4 + 1500));
      const r4 = owned();
      check('T15 ...a record from e001080 whose pid Claude still lists gets that process\'s OS start at the next round',
        r4?.procStart === s4.start && r4.pid === s4.pid, JSON.stringify(r4 && { pid: r4.pid, procStart: r4.procStart, osStart: s4.start }));

      // (e) STOP from a process whose locale writes ps's start in words Date.parse cannot read. Measured 18/11 (this Mac: AppleLocale
      // da_DK): Danish reads in November but not «tor. 21 maj …» / «ons. 14 okt. …»; Russian never reads - so it stands in here
      const words = lstart(process.pid, 'ru_RU.UTF-8'), had = process.env.LC_ALL;
      process.env.LC_ALL = 'ru_RU.UTF-8';
      let e1;
      try { e1 = r4 ? await stop(r4, 1200) : { err: 'no record' }; } finally { if (had === undefined) delete process.env.LC_ALL; else process.env.LC_ALL = had; }
      check(`T15 ...in a locale whose start Date.parse cannot read (ps says «${words}») STOP still knows the spare and waits until it is gone`,
        Number.isNaN(Date.parse(words)) && !e1.err && e1.ms >= 1100 && e1.goneAtEnd === true, JSON.stringify(e1));
      // C+3: since an unreadable start counts as ours (h), the locale matters for RECORDING: the start must still be taken there
      const s4b = await spare(), launch4b = s4b.start + 30_000;
      process.env.LC_ALL = 'ru_RU.UTF-8';
      try { identify({ ...legacy, pid: s4b.pid, launchAt: launch4b, startedAt: launch4b + 1500 }, listing(s4b.pid, launch4b + 1500)); }
      finally { if (had === undefined) delete process.env.LC_ALL; else process.env.LC_ALL = had; }
      const r4b = owned();
      check('T15 ...and recorded there: in that locale the next round still takes the spare\'s OS start',
        r4b?.pid === s4b.pid && r4b.procStart === s4b.start, JSON.stringify(r4b && { pid: r4b.pid, procStart: r4b.procStart, osStart: s4b.start }));

      // ---- C+3 (REVIEW-4b9d086) ----
      // (f) review 2: Claude moves the session to a NEW process. The record has the old, ended spare's pid and start; the next round
      // takes the new process's start, and STOP waits for the new process. (A start in another second: the old one is 1.1 s older.)
      const s5 = await spare(), launch5 = s5.start + 30_000;
      process.kill(s5.pid, 'SIGKILL'); await until(() => gone(s5.pid), 5000); await sleep(1100);
      const s6 = await spare();
      identify({ ...legacy, pid: s5.pid, procStart: s5.start, launchAt: launch5, startedAt: launch5 + 1500 }, listing(s6.pid, launch5 + 1500));
      const r6 = owned();
      check('T15 ...review 2: Claude moved the session to a NEW process (another pid) - the next round takes the NEW process\'s OS start',
        s6.pid !== s5.pid && s6.start !== s5.start && r6?.pid === s6.pid && r6.procStart === s6.start,
        JSON.stringify({ old: { pid: s5.pid, start: s5.start }, now: { pid: s6.pid, start: s6.start }, rec: r6 && { pid: r6.pid, procStart: r6.procStart } }));
      const f1 = r6 ? await stop(r6, 1200) : { err: 'no record' };
      check('T15 ...and STOP waits for the new process until it is gone', !f1.err && f1.ms >= 1100 && f1.goneAtEnd === true, JSON.stringify(f1));

      // (g) review 5: resumeBackground (a closed chat reopened in the background) records the listed pid AND its OS start. Through
      // the real gateway (port 0 - the Remote and Terminal gates) and the real hook `postbud-resume`; the stand-in lists
      // `claude --bg --resume B` in the real tree. postbud-off holds the gateway's own postbud start, so only the resume runs.
      const B = 'bbbbbbbb-1111-4222-8333-0000000000b2';
      dbRun('DELETE FROM owned_background');
      { const b = new Bridge(); try { b.register({ agent: 'claude', sessionId: B, label: 'chat B', cwd: D.proj, waitMinutes: 0 }); b.send({ sessionId: B, instruction: `Ordre til chat B (${Date.now()}).`, repeat: true }); } finally { b.close(); } }
      writeFileSync(MODE, JSON.stringify({ tree: true, resume: true })); live([ZOMBIE, CHAT_A]);
      writeFileSync(join(D.remote, 'postbud-off'), 'T15 g\n');
      let g1 = null, errG = null;
      try {
        g1 = await gateway(PORTS[0], async (_base, gw) => {
          // zombie-flak (9/12): {"ok":false,"error":null} is the hook's «waits» answer, not a failure: the gateway did not answer
          // /healthz within the hook's 1 s («Computer MCP Remote could not be checked (no answer in time) - nothing is handed over now;
          // it waits»), or Claude's list could not be read in time - both before anything is claimed. The postbud asks again EVERY round
          // (bridge-mod register.ts: postbud-resume for each chat in out.resume). Measured 9/12: a gateway frozen 2.5 s gave exactly this
          // answer 4 of 4 times; one asked again 3 s later answers. So this part asks as the postbud does - once the gateway answers,
          // then up to K1_G_TRIES times, 3 s apart, and ONLY while the answer is that «waits» one (an error with a reason, or ok:true,
          // ends it: the chat was claimed). Nothing else is loosened: the record, its pid and its OS start are judged as before.
          await until(() => remoteState(DIR).hold === null, 30_000);
          if (G_STALL_MS) { gw.kill('SIGSTOP'); setTimeout(() => { try { gw.kill('SIGCONT'); } catch { /* gone */ } }, G_STALL_MS); }
          const answers = []; let out = '';
          for (let i = 0; i < G_TRIES; i++) {
            const r = spawnSync(process.execPath, ['--no-warnings', join(SRC, 'bridge-hook.js'), 'postbud-resume', B], { env: ENV, encoding: 'utf8', timeout: 60_000 });
            out = `${r.stdout || ''}${r.stderr || ''}`.trim().slice(-200); answers.push(out);
            if (!/"ok":\s*false,\s*"error":\s*null/.test(out)) break;
            await sleep(3000);
          }
          const l = JSON.parse(readFileSync(LIVE, 'utf8')).find(x => x.sessionId === B);
          const b = new Bridge(); let rec; try { rec = b.ownedBackground().find(x => x.sessionId === B); } finally { b.close(); }
          return { out, tries: answers.length, l, rec, os: l?.pid ? osStart(l.pid) : 0 };
        }, { CMCP_POSTBUD_CHECK_MS: '600000' });
      } catch (e) { errG = e.message; }
      finally { rmSync(join(D.remote, 'postbud-off'), { force: true }); writeFileSync(MODE, '{}'); try { if (g1?.l?.root) process.kill(-g1.l.root, 'SIGKILL'); } catch { /* gone */ } }
      check('T15 ...review 5: a closed chat resumed in the background (resumeBackground) is recorded with the listed pid AND its OS start',
        !errG && /"ok":\s*true/.test(g1?.out || '') && g1.rec?.kind === 'resume' && g1.os > 0 && g1.rec.pid === g1.l?.pid && g1.rec.procStart === g1.os,
        errG || JSON.stringify({ out: g1?.out, asked: g1?.tries, rec: g1?.rec && { kind: g1.rec.kind, pid: g1.rec.pid, procStart: g1.rec.procStart }, listedPid: g1?.l?.pid, os: g1?.os }));

      // (h) review 1: ps itself fails while the spare runs - its start is UNKNOWN, never «gone». CMCP_TEST_PS (test runs only).
      const PSDIR = join(TMP, 'ps'); mkdirSync(PSDIR, { recursive: true });
      const fake = (name, body) => { const f = join(PSDIR, name); writeFileSync(f, `#!/bin/sh\n${FIRST_EXEC_SH}${body}\n`); chmodSync(f, 0o755); return warmExec(f); };
      const withPs = async (ps, fn) => { process.env.CMCP_TEST_PS = ps; try { return await fn(); } finally { delete process.env.CMCP_TEST_PS; } };
      const s7 = await spare(), launch7 = s7.start + 30_000;
      identify({ ...legacy, pid: s7.pid, launchAt: launch7, startedAt: launch7 + 1500 }, listing(s7.pid, launch7 + 1500));
      const r7 = owned();                                                // procStart taken with the real ps
      const h1 = r7 ? await withPs(join(PSDIR, 'absent'), () => stop(r7)) : { err: 'no record' };
      check('T15 ...review 1: ps cannot start (ENOENT, as a fork failure) while the spare runs - STOP waits 5 s and reports it, never «stopped»',
        r7?.procStart === s7.start && /still runs \(its start could not be read\)/.test(h1.err) && h1.ms >= 4900 && !gone(s7.pid), JSON.stringify(h1));
      // C+3c (review c27f891, new 2): the verdict is the loop's last answer - no second 5-s ps call after it (C+3 measured 10 s here)
      // (the stand-in counts its calls: after a timeout the verdict must not call ps again - a time limit alone hides a 0.5-s call)
      const hangc = fake('hangc', 'echo x >> "$0.calls"; sleep 7');
      const h2 = r7 ? await withPs(hangc, () => stop(r7)) : { err: 'no record' };
      const h2calls = existsSync(`${hangc}.calls`) ? readFileSync(`${hangc}.calls`, 'utf8').trim().split('\n').length : 0;
      check('T15 ...ps does not answer within its 5 s (ETIMEDOUT): the same - reported, never «stopped» - with ONE ps call (no second one after the timeout)',
        /still runs \(its start could not be read\)/.test(h2.err) && h2.ms >= 4900 && h2.ms < 7500 && h2calls === 1 && !gone(s7.pid), JSON.stringify({ ...h2, psCalls: h2calls }));
      // C+3c (review c27f891, new 1): exit 1 is «no such process» only when ps printed nothing AND kill(pid, 0) says the pid is gone.
      // A LIVING pid with exit 1 (as a ps that dies with err(1, …) under memory pressure) is unknown - reported, never «stopped»
      const h3 = r7 ? await withPs(fake('none', 'exit 1'), () => stop(r7)) : { err: 'no record' };
      check('T15 ...review c27f891 new 1: ps exits 1 with nothing printed while the pid LIVES - unknown, reported, never «stopped»',
        /still runs \(its start could not be read\)/.test(h3.err) && h3.ms >= 4900 && !gone(s7.pid), JSON.stringify(h3));
      const h3b = r7 ? await withPs(fake('err1', 'echo "ps: sysctl: Cannot allocate memory" >&2; exit 1'), () => stop(r7)) : { err: 'no record' };
      check('T15 ...and ps exits 1 with an error on stderr (err(1, …)) - unknown, reported, never «stopped»',
        /still runs \(its start could not be read\)/.test(h3b.err) && h3b.ms >= 4900 && !gone(s7.pid), JSON.stringify(h3b));

      // (h4) review c27f891 new 2: a close or STOP with SEVERAL records while ps hangs - ONE 10-s deadline for all of them, so the
      // panel's 30 s hold: every record is reported (none «stopped», none forgotten) and the whole reap ends well inside 15 s
      // (C+3: 4 x 10 s; without the shared deadline: 4 x 5 s)
      const many = []; for (let i = 0; i < 4; i++) many.push(await spare());
      const sidOfI = (i) => `e4e4e4e${i}-1111-4222-8333-00000000000${i}`;
      dbRun('DELETE FROM owned_background'); live([ZOMBIE, CHAT_A]);
      { const b = new Bridge(); try { many.forEach((s, i) => b.ownBackground({ ...base, sessionId: sidOfI(i), chosenId: sidOfI(i), name: `computer-mcp-postbud-${sidOfI(i)}`, pid: s.pid, procStart: s.start, launchAt: s.start + 30_000, startedAt: s.start + 31_500 })); } finally { b.close(); } }
      const hangPs = fake('hang', 'sleep 7');                            // made and warmed BEFORE the clock starts
      let err4 = null; const t4 = Date.now();
      await withPs(hangPs, async () => { const b = new Bridge(); try { await reapBackground(b, { all: true }); } catch (e) { err4 = e; } finally { b.close(); } });
      const ms4 = Date.now() - t4, left4 = (() => { const b = new Bridge(); try { return b.ownedBackground().filter(r => /^e4e4e4e/.test(r.sessionId)).length; } finally { b.close(); } })();
      const reported4 = (String(err4?.message || '').match(/its start could not be read/g) || []).length;
      check('T15 ...review c27f891 new 2: a close with 4 records while ps hangs ends within 15 s (one 10-s deadline for all) - all 4 reported and kept, none «stopped»',
        ms4 < 15_000 && reported4 === 4 && left4 === 4 && many.every(s => !gone(s.pid)), JSON.stringify({ ms: ms4, reported: reported4, kept: left4 }));

      // (i) review 3: ps in another time zone than Node (the Mac's zone changed while the gateway runs) - C+3 runs ps in UTC
      const tzps = fake('tz', '[ "$TZ" = UTC ] || TZ=Pacific/Kiritimati; export TZ; exec /bin/ps "$@"');
      const s8 = await spare(), launch8 = s8.start + 30_000;
      identify({ ...legacy, pid: s8.pid, launchAt: launch8, startedAt: launch8 + 1500 }, listing(s8.pid, launch8 + 1500));
      const r8 = owned();
      const i1 = r8 ? await withPs(tzps, () => stop(r8, 1200)) : { err: 'no record' };
      check('T15 ...review 3: a ps that writes another time zone (Pacific/Kiritimati) gives the same start - STOP waits for the spare until it is gone',
        process.env.TZ !== 'UTC' && new Date().getTimezoneOffset() !== -840 && r8?.procStart === s8.start && !i1.err && i1.ms >= 1100 && i1.goneAtEnd === true,
        JSON.stringify({ ...i1, zone: process.env.TZ || '(system)', offset: new Date().getTimezoneOffset() }));

      // (j) review 4 (measured 18/11: OS start 0.5-5.2 s BEFORE startedAt, never after): a pid reused between Claude's listing and
      // ps - a process that started more than 2 s after the session's startedAt is not the listed one. Within 2 s it is taken.
      const s9 = await spare();
      identify({ ...legacy, pid: null, launchAt: s9.start - 12_000 }, listing(s9.pid, s9.start - 5_000));
      const r9 = owned();
      check('T15 ...review 4: a process that started 5 s AFTER the session\'s startedAt took the pid after the listing - no start is recorded',
        r9?.pid === s9.pid && (r9.procStart ?? null) === null, JSON.stringify(r9 && { pid: r9.pid, procStart: r9.procStart, osStart: s9.start }));
      identify({ ...legacy, pid: null, launchAt: s9.start - 12_000 }, listing(s9.pid, s9.start - 1_500));
      const r9b = owned();
      check('T15 ...and one that started 1.5 s after startedAt (inside the 2 s) is taken',
        r9b?.pid === s9.pid && r9b.procStart === s9.start, JSON.stringify(r9b && { pid: r9b.pid, procStart: r9b.procStart, osStart: s9.start }));

      // (k) review 7: Claude writes the pid as TEXT - it is the same pid, so the recorded start is kept and never taken again
      const s10 = await spare(), launch10 = s10.start + 30_000, before10 = s10.start - 60_000;
      identify({ ...legacy, pid: s10.pid, procStart: before10, launchAt: launch10, startedAt: launch10 + 1500 }, listing(String(s10.pid), launch10 + 1500));
      const r10 = owned();
      check('T15 ...review 7: a listing with the pid as text ("12345") is the same pid - the recorded start is kept',
        r10?.procStart === before10, JSON.stringify(r10 && { pid: r10.pid, procStart: r10.procStart, osStart: s10.start }));

      // (l) review 5: Claude lists the session WITHOUT a pid (it lost its process) - no start is taken for the pid C saw before,
      // which may be anyone's now
      const s11 = await spare(), launch11 = s11.start + 30_000;
      identify({ ...legacy, pid: s11.pid, launchAt: launch11, startedAt: launch11 + 1500 }, listing(null, launch11 + 1500));
      const r11 = owned();
      check('T15 ...review 5: a listing without a pid - no start is taken for the pid C saw before',
        r11?.pid === s11.pid && (r11.procStart ?? null) === null, JSON.stringify(r11 && { pid: r11.pid, procStart: r11.procStart, osStart: s11.start }));
      check('T15 ...no model call anywhere', calls('MODEL').length === 0, JSON.stringify(calls('MODEL')));
    } finally {
      for (const c of spares) try { c.kill('SIGKILL'); } catch { /* gone */ }
    }
  }
} catch (e) { check('no exception', false, e.stack); }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK');
done(fails.length ? 1 : 0);
