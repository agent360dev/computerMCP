#!/usr/bin/env node
// Computer MCP Remote - the two halves of staging.sh that are easier in node (B1: Diff -> Staging -> Prod).
//
//   node staging-run.mjs suite <copy> <state-dir> <log-dir> <out.json>
//       The whole suite of the frozen copy: every test/remote-*.mjs, test/rv-*.mjs and test/whiteboard*.mjs, except the
//       ones that act on live things (*-live.mjs, or a first line «// LIVE») or need a browser (whiteboard-browser.mjs). A test that names the test
//       ports 47396/47397 runs alone (one at a time, after the others); the rest run side by side (STAGING_PARALLEL, 6).
//       Every test gets its own TMPDIR and state folders under <state-dir>; its whole output is kept in <log-dir>.
//       Exit 0 only when every test passed (a test that says «SPRUNGET OVER» counts as skipped, never as passed).
//       The tests that need a real whiteboard (TAVLE_TESTS) get the release the live board runs, cloned (liveTavleRelease);
//       without one they are not run and are named UMÅLT - neither passed nor failed. A test with only one half that needs it
//       (TAVLE_HALF) runs either way and says «SPRUNGET OVER» for that half.
//   node staging-run.mjs probe <copy> <sha> <state-dir> <out.json>
//       The live-like check on the test ports: the copy's whiteboard starter (mcp-server/remote/whiteboard-starter/main.js, as
//       the panel starts it) on 47396 and the gateway (cli.js serve) on 47397, with the copy's own state. Green only when the
//       gateway's /healthz says commit <sha> and an MCP client that went through OAuth (the panel's part played with a signed
//       control.json, PROTOCOL.md §2) gets tools/list and projects_list answered. The whiteboard itself is NOT in the copy
//       (#1200: it is installed separately): the starter is given a release - TAVLE_RELEASE, else a clone of the one the live
//       board runs - and then its /healthz must say that release's sha and whiteboard_list must be answered. Without a release
//       the whiteboard half is NOT MEASURED (the record says so): the starter must then start nothing and say «not-installed»,
//       and whiteboard_list must be answered «not installed». A port in use is red, and nothing that is not ours is killed.
//
// Nothing here may write outside the folders it is given: the callers' pre-flight (staging.sh) has checked them.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, createWriteStream, chmodSync, realpathSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { createConnection, createServer } from 'node:net';
import { randomBytes, createHash, createHmac } from 'node:crypto';
// 4/12: the runner also runs as a lone copy - a reviewed runner kept outside the checkout (CMCP_STAGING_RUNNER_FROM, as the house
//    pins one) and the port-wait test's copy. Its only import beyond node's own is the EINVAL guard, so a copy without tos-vaern.js
//    beside it runs as before the guard and says so, instead of dying on the import (ERR_MODULE_NOT_FOUND, staging of 87b58fb).
const guardTypeOfService = await import('./tos-vaern.js').then(m => m.guardTypeOfService, e => {
  if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e;
  return () => { console.error('staging-run: tos-vaern.js is not beside this copy - running without the EINVAL guard (undici#5547)'); return false; };
});

const [cmd, ...args] = process.argv.slice(2);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 10_000, step = 150) => { const end = Date.now() + ms; while (Date.now() < end) { let v = null; try { v = await fn(); } catch { v = null; } if (v) return v; await sleep(step); } return null; };
const save = (file, obj) => writeFileSync(file, JSON.stringify(obj, null, 1) + '\n');

export const TEST_PORTS = [47396, 47397];
const PORT_RE = /4739[67]/;
/// review S3 (21/11): the tests staging leaves out, and why - a FIXED list here, not what the staged commit says about itself
/// (a commit could otherwise leave out its own red test with a «// LIVE» line or a -live name). A test the commit marks as live
/// (by its name or its first line) that is NOT on this list is neither run (it may act on live things) nor left out: the suite
/// is red until it is added here, in a reviewed change.
export const LEFT_OUT = {
  'remote-activation-live.mjs': 'live: the real activation of remote access', 'remote-agents-live.mjs': 'live: the real chats',
  'remote-claude-code-login-live.mjs': 'live: the real Claude Code CLI logs in (its own Keychain item; opt-in CMCP_LIVE_CLAUDE=1)',
  'remote-domain-live.mjs': 'live: the real domain', 'remote-lifecycle-live.mjs': 'live: the real gateway lifecycle',
  'remote-mod-live.mjs': 'live: the real Claude Code mod', 'remote-postbud-live.mjs': 'live: the real postbud',
  'remote-postbud-real-stop.mjs': 'live: starts a real Claude Code session', 'remote-start-live.mjs': 'live: the real start',
  'remote-tunnel-live.mjs': 'live: the real Cloudflare tunnel', 'whiteboard-browser.mjs': 'needs a browser (Playwright)',
};
/// Integration review 21/11 F2: the tests that need a War Room board release (TAVLE_RELEASE) - B8's two, and (#1200) the starter
/// and the live-like run against a real release. A fixed list, as LEFT_OUT.
/// They get the release the LIVE board runs: the realpath of ~/.local/share/warroom/current (CMCP_WARROOM_BASE in a test), only
/// read, by the starter's own rule for a release it runs (mcp-server/remote/whiteboard-starter/main.js chooseRelease: SHA 40 hex,
/// ROEGTEST_OK = that SHA, the server and its node_modules) - and CLONED into the state folder (cp -c), the way the integration ran
/// remote-tavle-mcp@79131f6: the test itself refuses a release under ~/.local/share/warroom, and nothing here writes there.
export const TAVLE_TESTS = new Set(['remote-tavle-mcp.mjs', 'remote-tavle-mcp-mutanter.mjs', 'whiteboard-starter-release.mjs', 'remote-staging-probe-release.mjs']);
/// #1200 (24/11): the whiteboard is installed separately, so a test with ONE half that needs a real one takes it from the same
/// clone. These run either way: with the release when there is one; without it they say «SPRUNGET OVER» for that half and count
/// as skipped (never as passed) - and the half that needs no whiteboard is still measured.
export const TAVLE_HALF = new Set(['remote-control-board.mjs']);
/// { rel, sha } = the release the live board runs, or { why } there is none.
export function liveTavleRelease(env = process.env) {
  const cur = join(env.CMCP_WARROOM_BASE || join(homedir(), '.local', 'share', 'warroom'), 'current');
  const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
  let rel; try { rel = realpathSync(cur); } catch (e) { return { why: `no whiteboard release: ${cur} is not there (${e.code || e.message})` }; }
  const sha = read(join(rel, 'SHA')).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) return { why: `${rel}: SHA is missing or is not 40 hex` };
  const ok = read(join(rel, 'ROEGTEST_OK')).split('\n')[0].trim();
  if (ok !== sha) return { why: `${rel}: ROEGTEST_OK ${ok ? `is for ${ok.slice(0, 12)}` : 'is missing'} - the live starter does not run that release` };
  for (const need of ['whiteboard/server/main.js', 'whiteboard/node_modules']) if (!existsSync(join(rel, need))) return { why: `${rel}: ${need} is missing` };
  return { rel, sha };
}

/// The suite: Remote's tests by name. 25/11 (release review R3): the language tests (i18n-*) and the name guard test Remote's
/// texts, scripts and panel and were outside the pattern - a candidate could pass staging with them red.
export const SUITE = /^(remote-.*|rv-.*|whiteboard.*|i18n-.*|ingen-personnavne)\.mjs$/;
/// Which tests the suite is, which are left out (by the list) and why, and which are marked live without being on the list.
export function suiteOf(copy, list = LEFT_OUT) {
  const dir = join(copy, 'test');
  const all = existsSync(dir) ? readdirSync(dir).filter(f => SUITE.test(f)).sort() : [];
  const run = [], left = [], unlisted = [];
  for (const f of all) {
    const text = readFileSync(join(dir, f), 'utf8');
    if (Object.hasOwn(list, f)) left.push({ file: f, why: `${list[f]} - not run in staging (the fixed list in staging-run.mjs)` });
    else if (/-live\.mjs$/.test(f) || /^\/\/ LIVE\b/.test(text)) unlisted.push({ file: f, why: 'marked live by the commit itself, but not on the fixed list in staging-run.mjs - neither run nor left out: the suite is red' });
    else run.push({ file: f, ports: PORT_RE.test(text) });
  }
  return { run, left, unlisted };
}

/// The environment a test inherits: this run's own settings and every «point the test at a copy» switch are left out - the
/// suite measures the frozen copy's own code with its own folders, never a mutant, a receipt folder or a live folder named
/// for this staging run (20/11: CMCP_STAGING_RECEIPTS reached deploy-local.sh inside remote-deploy-local-programmer.mjs).
/// 25/11 (release review R3): eight newer switches were not on the list (the starter's, update.sh's, the adapter's, the
/// gateway module's, the panel's build script ...): exported in the caller's shell, they pointed 11 suite tests at another file.
/// 25/11 (re-read R5 6-A, MEASURED through this runner): a list of names was still a list someone had to keep. B11_ROOT and
/// CLIP_ROOT (another checkout's code), CMCP_HELPER (another helper for the gateway under test), STOP_CHECK and the *_ONLY switches
/// (run a part and end green) reached the tests. Now EVERY CMCP_* name is left out - the runner gives each test the ones it gets
/// (TMPDIR, CMCP_STATE_DIR, CMCP_STATUS_IKON, CMCP_REMOTE_DIR, CMCP_WHITEBOARD_DIR, CMCP_STATE_ROOT, and TAVLE_RELEASE to the board's
/// tests) - and so are NODE_OPTIONS (it loads code into every test), the git switches and every test's own knob by its form.
/// test/remote-staging.mjs S9 reads every name a suite test reads, and is red for one that is neither left out here nor in
/// INHERIT_OK: a new switch cannot arrive unseen. 25/11 (R6 4-B): also the names the PROGRAMS a test starts take code or a
/// repository from - git (GIT_DIR beats `git -C`), bash (BASH_ENV, SHELLOPTS), node (NODE_PATH …), the loader (DYLD_*, LD_*),
/// python - which no test reads by name, so S9 cannot see them; the tests set every git name they need themselves.
/// 24/12: CI and COMPUTER_MCP_NO_HINTS decide whether the star hint is shown at all, so they are left out too.
export const LEAKS = /^(?:CMCP_|STARTER$|STARTER_SRC$|TAVLE_RELEASE$|NODE_|GIT_|DYLD_|LD_|BASH_ENV$|ENV$|SHELLOPTS$|BASHOPTS$|CDPATH$|PYTHONPATH$|PYTHONHOME$|PYTHONSTARTUP$|B11_ROOT$|CLIP_ROOT$|STOP_CHECK$|STOP_E2E_ROOT$|STOP_SUITE_ROOT$|MUTANT_|[A-Z0-9_]*_ONLY$|K1_|K2_|KEEP_|QUIT_|TIDSLOFT_MS$|SEC_CALIBRATE$|FAKE_OUT$|FALSK_|BRO_TEST_|STANDIN_|AGENTS_GATEWAY_|TOS_NODE$|TOS_GUARD$|TOS_SIGNAL_DIR$|TOS_TRACE$|TOS_RESET_PORT$|CI$|COMPUTER_MCP_NO_HINTS$)/;
/// What a suite test may read from the environment it inherits: the machine's own basics, nothing that chooses what is measured.
export const INHERIT_OK = new Set(['PATH', 'HOME', 'TMPDIR', 'TZ', 'LANG', 'LC_ALL', 'LC_CTYPE', 'USER', 'LOGNAME', 'SHELL', 'TERM']);
export function inherited(env = process.env) { return Object.fromEntries(Object.entries(env).filter(([k]) => !LEAKS.test(k))); }

const CLEANUP_WAIT_MS = 30_000;
const TERM_WAIT_MS = 5_000;
const groupAlive = (pgid) => {
  try { process.kill(-pgid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
};
const signalGroup = (pgid, sig) => { try { process.kill(-pgid, sig); } catch (e) { if (e.code !== 'ESRCH') throw e; } };
// A failed connection does not prove that a port is free (e.g. EPERM in a sandbox). Actually bind and release it.
const portBusy = (port) => new Promise(resolve => {
  const server = createServer();
  server.once('error', e => resolve({ port, error: e.code || e.message }));
  server.listen(port, '127.0.0.1', () => server.close(() => resolve(null)));
});

async function drainTest(pgid, ports, note) {
  const start = Date.now(), deadline = start + CLEANUP_WAIT_MS;
  const cleanup = { pgid, ready: false, forced: false, groupGone: false, busyPorts: [], messages: [] };
  let inspected = false;
  const fail = (message) => { cleanup.messages.push(message); note(`DUMP cleanup: ${message}`); };
  try {
    cleanup.groupGone = !!await until(() => !groupAlive(pgid), CLEANUP_WAIT_MS, 50);
    if (!cleanup.groupGone) {
      cleanup.forced = true;
      fail(`process group ${pgid} still alive after ${CLEANUP_WAIT_MS} ms; SIGTERM (test is failed)`);
      signalGroup(pgid, 'SIGTERM');
      cleanup.groupGone = !!await until(() => !groupAlive(pgid), TERM_WAIT_MS, 50);
      if (!cleanup.groupGone) {
        fail(`process group ${pgid} still alive after ${TERM_WAIT_MS} ms of SIGTERM; SIGKILL`);
        signalGroup(pgid, 'SIGKILL');
        cleanup.groupGone = !!await until(() => !groupAlive(pgid), TERM_WAIT_MS, 50);
        if (!cleanup.groupGone) fail(`process group ${pgid} survived SIGKILL; no next test`);
      }
    }
    // Only serial port tests claim these ports. Parallel tests still drain their own group before finishing.
    do {
      cleanup.busyPorts = (await Promise.all(ports.map(portBusy))).filter(Boolean);
      if (!cleanup.busyPorts.length) break;
      if (Date.now() >= deadline || cleanup.busyPorts.some(p => p.error !== 'EADDRINUSE')) {
        fail(`test ports not free: ${cleanup.busyPorts.map(p => `${p.port} ${p.error}`).join(', ')}; no next test (foreign holders are never killed)`);
        break;
      }
      await sleep(50);
    } while (true);
    inspected = true;
  } catch (e) { fail(`process group ${pgid}: ${e.code || e.message}; no next test`); }
  cleanup.ready = inspected && cleanup.groupGone && cleanup.busyPorts.length === 0;
  cleanup.ok = cleanup.ready && cleanup.messages.length === 0;
  cleanup.ms = Date.now() - start;
  return cleanup;
}

function runOne(copy, stateDir, logDir, t, timeoutMs) {
  const name = basename(t.file, '.mjs');
  const own = join(stateDir, 'suite', name);
  for (const d of ['tmp', 'cmcp', 'remote', 'whiteboard', 'root']) mkdirSync(join(own, d), { recursive: true });
  const log = join(logDir, `${name}.log`);
  const out = createWriteStream(log);
  const t0 = Date.now();
  return new Promise((resolve) => {
    // the same as test/run-all.sh gives each test (own TMPDIR, own CMCP_STATE_DIR, no menu-bar icon), plus own state folders:
    // a test that forgets to set one never reaches the person's real ones. A test that sets its own still wins.
    const env = { ...inherited(), TMPDIR: join(own, 'tmp') + '/', CMCP_STATE_DIR: join(own, 'cmcp'), CMCP_STATUS_IKON: '0',
      CMCP_REMOTE_DIR: join(own, 'remote'), CMCP_WHITEBOARD_DIR: join(own, 'whiteboard'), CMCP_STATE_ROOT: join(own, 'root'),
      ...(t.tavle ? { TAVLE_RELEASE: t.tavle } : {}) };
    const c = spawn(process.execPath, ['--no-warnings', join('test', t.file)], { cwd: copy, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    // 25/11 (release review R3): «SPRUNGET OVER» was looked for in the last 4,000 characters only, so a test that said it early
    // and wrote more after it counted as passed. Every line is looked at as it comes (a line can be split between two chunks).
    let tail = '', carry = '', saidSkip = false;
    const keep = (d) => { out.write(d); const text = d.toString(); tail = (tail + text).slice(-4000);
      // 25/11 (re-read R5 6-B): the unfinished line keeps its START - the words are looked for at a line's start, and a long
      // last line without a line break (or one that arrives in parts) lost them with the end kept instead
      const lines = (carry + text).split('\n'); carry = lines.pop().slice(0, 200);
      if (lines.some(l => l.startsWith('SPRUNGET OVER'))) saidSkip = true; };
    c.stdout.on('data', keep); c.stderr.on('data', keep);
    if (c.pid) running.add(c.pid);
    let timedOut = false, settled = false;
    let killTimer;
    const note = (line) => { console.log(`${t.file}: ${line}`); keep(Buffer.from(`${line}\n`)); };
    const group = (sig) => { if (c.pid) { try { signalGroup(c.pid, sig); } catch (e) { note(`DUMP cleanup: ${sig}: ${e.code || e.message}`); } } };
    const timer = setTimeout(() => { timedOut = true; note('DUMP test timeout; SIGTERM'); group('SIGTERM'); killTimer = setTimeout(() => {
      if (c.pid && groupAlive(c.pid)) { note('DUMP test timeout: process group still alive; SIGKILL'); group('SIGKILL'); }
    }, TERM_WAIT_MS); }, timeoutMs);
    const settle = async (code, sig) => {
      if (settled) return; settled = true;
      clearTimeout(timer);
      const cleanup = c.pid ? await drainTest(c.pid, t.ports ? TEST_PORTS : [], note) : { ok: false, ready: false, messages: ['test did not start'] };
      clearTimeout(killTimer);
      if (cleanup.groupGone) running.delete(c.pid);
      c.stdout.destroy(); c.stderr.destroy();
      await new Promise(done => out.end(done));
      const lines = tail.trim().split('\n');
      const skipped = code === 0 && (saidSkip || carry.startsWith('SPRUNGET OVER'));
      resolve({ file: t.file, ports: t.ports, code: timedOut ? null : code, signal: sig || null, ms: Date.now() - t0, log,
        outcome: timedOut ? 'timeout' : !cleanup.ok ? 'failed' : code === 0 ? (skipped ? 'skipped' : 'passed') : 'failed',
        cleanup, last: lines[lines.length - 1]?.slice(0, 300) || '' });
    };
    c.on('close', settle);
    // Descendants may inherit stdout: drain starts at the test's exit, without waiting for their pipes to close.
    c.on('exit', settle);
    c.on('error', e => { note(`DUMP spawn: ${e.code || e.message}`); void settle(null, null); });
  });
}
const running = new Set();   // the suite's test process groups
const procs = [];            // the probe's own processes
let foreign = false;         // a test port was held or taken by a process that is not ours (another chat's test)
let stopping = false;
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, async () => {
  if (stopping) return;
  stopping = true;
  for (const p of running) { try { process.kill(-p, 'SIGTERM'); } catch { /* gone */ } }
  for (const p of procs) { try { p.kill('SIGTERM'); } catch { /* gone */ } }
  const gone = () => [...running].every(p => !groupAlive(p)) && procs.every(p => p.exitCode != null || p.signalCode != null);
  if (!await until(gone, TERM_WAIT_MS, 50)) {
    for (const p of running) { try { process.kill(-p, 'SIGKILL'); } catch { /* gone */ } }
    for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
    await until(gone, TERM_WAIT_MS, 50);
  }
  process.exit(130);
});

async function suite([copy, stateDir, logDir, outFile]) {
  mkdirSync(logDir, { recursive: true });
  const { run: all, left, unlisted } = suiteOf(copy);
  // F2: the tests that need a real whiteboard, on a clone of the release the live board runs - or, without one, not run and
  // named UMÅLT (TAVLE_TESTS), or run without it (TAVLE_HALF: they say «SPRUNGET OVER» for the half that needs it)
  const needTavle = all.filter(t => TAVLE_TESTS.has(t.file) || TAVLE_HALF.has(t.file));
  let tavle = null, unmeasured = [];
  if (needTavle.length) {
    const r = liveTavleRelease();
    if (r.rel) {
      const dest = join(stateDir, `tavle-${r.sha.slice(0, 12)}`);
      try { if (existsSync(dest)) throw new Error(`${dest} is there already`); mkdirSync(stateDir, { recursive: true }); execFileSync('/bin/cp', ['-cR', r.rel, dest], { stdio: 'ignore', timeout: 900_000 }); tavle = dest; }
      catch (e) { r.why = `${r.rel} could not be copied (${String(e.message).split('\n')[0]})`; }
      if (tavle) console.log(`tavle: ${r.sha.slice(0, 12)}, the release the live board runs (${r.rel}), cloned to ${dest} for ${needTavle.map(t => t.file).join(', ')}`);
    }
    if (!tavle) unmeasured = needTavle.filter(t => TAVLE_TESTS.has(t.file)).map(t => ({ file: t.file, why: `UMÅLT: ${r.why} - not run, neither passed nor failed` }));
    for (const t of needTavle) t.tavle = tavle;
  }
  const run = tavle ? all : all.filter(t => !TAVLE_TESTS.has(t.file));
  for (const u of unmeasured) console.log(`UMÅLT     ${u.file} - ${u.why}`);
  const par = Math.max(1, Number(process.env.STAGING_PARALLEL) || 6);
  const timeoutMs = (Number(process.env.STAGING_TEST_TIMEOUT_MIN) || 20) * 60_000;
  const free = run.filter(t => !t.ports), serial = run.filter(t => t.ports);
  for (const l of left) console.log(`left out  ${l.file} - ${l.why}`);
  for (const u of unlisted) console.log(`UNLISTED  ${u.file} - ${u.why}`);
  console.log(`suite: ${run.length} tests (${free.length} side by side, ${par} at a time; ${serial.length} on the test ports, one at a time)`);
  const results = [];
  let blocked = false;
  const show = (r) => console.log(`${r.outcome.padEnd(8)} ${r.file.padEnd(42)} ${String(Math.round(r.ms / 1000)).padStart(4)} s  ${r.last}`);
  const record = (r) => { results.push(r); show(r); if (!r.cleanup.ready) blocked = true; };
  const queue = [...free];
  await Promise.all(Array.from({ length: par }, async () => {
    while (queue.length && !blocked && !stopping) { const t = queue.shift(); record(await runOne(copy, stateDir, logDir, t, timeoutMs)); }
  }));
  for (const t of serial) { if (blocked || stopping) break; record(await runOne(copy, stateDir, logDir, t, timeoutMs)); }
  if (stopping) return;
  const notRun = run.filter(t => !results.some(r => r.file === t.file)).map(t => t.file);
  if (notRun.length) console.log(`DUMP cleanup: no next test; not run: ${notRun.join(', ')}`);
  results.sort((a, b) => a.file.localeCompare(b.file));
  const n = (o) => results.filter(r => r.outcome === o).length;
  const summary = { total: results.length, passed: n('passed'), failed: n('failed') + n('timeout') + unlisted.length, skipped: n('skipped'), parallel: par,
    results: results.map(({ file, outcome, code, ms, last, log, ports, cleanup }) => ({ file, outcome, code, ms, last, log, ports, cleanup })), leftOut: left, unlisted, unmeasured, notRun };
  save(outFile, summary);
  console.log(`suite: ${summary.passed} passed, ${summary.failed} failed, ${summary.skipped} skipped (of ${summary.total})${unlisted.length ? ` - ${unlisted.length} marked live but not on the list` : ''}${unmeasured.length ? ` - ${unmeasured.length} UMÅLT: ${unmeasured.map(u => u.file).join(', ')}` : ''}`);
  process.exit(summary.failed === 0 && summary.total > 0 ? 0 : 1);
}

// ---------- the live-like check ----------

const portOpen = (port) => new Promise((res) => {
  const s = createConnection({ host: '127.0.0.1', port }); let done = false;
  const fin = (v) => { if (!done) { done = true; s.destroy(); res(v); } };
  s.once('connect', () => fin(true)); s.once('error', () => fin(false)); s.setTimeout(1500, () => fin(false));
});
const holder = (port) => { try { return execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'], { encoding: 'utf8', timeout: 5000 }).trim().replace(/\n/g, ' '); } catch { return 'unknown'; } };
const getJSON = async (url, ms = 3000) => { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); return r.ok ? r.json() : null; };

/// #1200: the whiteboard for the live-like run. It is installed separately and is never in the copy: TAVLE_RELEASE when the
/// caller names one (a copy - the live folder is refused, as the tests refuse it), else a clone of the release the live board
/// runs, made in the probe's own state folder (liveTavleRelease, as the suite does). { rel, sha }, or { why } there is none.
export function probeBoard(stateDir, env = process.env) {
  const sha40 = (rel) => { try { return readFileSync(join(rel, 'SHA'), 'utf8').trim(); } catch { return ''; } };
  if (env.TAVLE_RELEASE) {
    let rel; try { rel = realpathSync(env.TAVLE_RELEASE); } catch { return { why: `TAVLE_RELEASE ${env.TAVLE_RELEASE} is not there` }; }
    // the live folder itself, and the one a test names as it (CMCP_WARROOM_BASE): a release inside either is not a copy
    for (const f of [join(homedir(), '.local', 'share', 'warroom'), env.CMCP_WARROOM_BASE]) {
      let live = null; try { live = f ? realpathSync(f) : null; } catch { /* not there */ }
      if (live && (rel === live || rel.startsWith(live + '/'))) return { why: 'TAVLE_RELEASE is the live whiteboard folder - the probe only runs a copy' };
    }
    if (!/^[0-9a-f]{40}$/.test(sha40(rel))) return { why: `${rel}: SHA is missing or not 40 hex` };
    return { rel, sha: sha40(rel) };
  }
  const r = liveTavleRelease(env);
  if (!r.rel) return { why: r.why };
  const dest = join(stateDir, `tavle-${r.sha.slice(0, 12)}`);
  try { if (existsSync(dest)) throw new Error(`${dest} is already there`); mkdirSync(stateDir, { recursive: true }); execFileSync('/bin/cp', ['-cR', r.rel, dest], { stdio: 'ignore', timeout: 900_000 }); }
  catch (e) { return { why: `${r.rel} could not be copied (${String(e.message).split('\n')[0]})` }; }
  return { rel: dest, sha: r.sha };
}

async function probe([copy, sha, stateDir, outFile]) {
  const checks = [];
  let boardRel = null, boardNote = 'not measured: the probe stopped before the whiteboard';   // #1200: what the record says about the whiteboard
  const check = (label, ok, detail = '') => { checks.push({ label, ok: !!ok, detail: String(detail).slice(0, 400) }); console.log(`${ok ? 'OK  ' : 'DUMP'} ${label}${detail ? ' - ' + String(detail).slice(0, 300) : ''}`); };
  const finish = async (code) => {
    // our own processes only: the ones this probe started (and the board's service, a child of our starter, checked by its
    // command line naming this copy)
    for (const p of procs.reverse()) { try { if (p.exitCode == null && p.signalCode == null) p.kill('SIGTERM'); } catch { /* gone */ } }
    const svcPid = (() => { try { return JSON.parse(readFileSync(join(stateDir, 'whiteboard', 'service.json'), 'utf8')).pid; } catch { return null; } })();
    if (svcPid && boardRel) { try { const c = execFileSync('/bin/ps', ['-o', 'command=', '-p', String(svcPid)], { encoding: 'utf8' }); if (c.includes(join(boardRel, 'whiteboard', 'server'))) process.kill(svcPid, 'SIGTERM'); } catch { /* gone */ } }
    // ours are gone: every process this probe started has ended, and so has the board's service it ran
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
    // 21/11: up to 45 s - a gateway asked to stop may take its full 30 s to end its background sessions (seen under load)
    const gone = await until(() => procs.every(p => p.exitCode != null || p.signalCode != null) && !(svcPid && alive(svcPid)), 45_000, 300);
    for (const p of procs) { try { if (p.exitCode == null && p.signalCode == null) p.kill('SIGKILL'); } catch { /* gone */ } }
    checks.push({ label: 'cleanup: every process the probe started has ended (the board\'s service too)', ok: !!gone,
      detail: gone ? (await portOpen(47396) || await portOpen(47397) ? `a test port is held by another process now: 47396 ${holder(47396)} · 47397 ${holder(47397)}` : '') : `still running: ${procs.filter(p => p.exitCode == null && p.signalCode == null).map(p => p.pid).join(',')} ${svcPid && alive(svcPid) ? `service ${svcPid}` : ''}` });
    const ok = checks.every(c => c.ok) && code === 0;
    save(outFile, { ok, sha, ports: TEST_PORTS, foreign, whiteboard: boardNote, checks });
    console.log(`whiteboard: ${boardNote}`);
    console.log(ok ? 'probe: green' : 'probe: RED');
    process.exit(ok ? 0 : 1);
  };
  if (!/^[0-9a-f]{40}$/.test(sha || '')) { check('the probe got a full sha', false, sha); return finish(1); }
  for (const port of TEST_PORTS) {
    if (await portOpen(port)) { check(`test port ${port} is free before the probe`, false, `in use by ${holder(port)} - nothing was started and nothing was stopped`); save(outFile, { ok: false, sha, ports: TEST_PORTS, foreign: true, whiteboard: boardNote, checks }); process.exit(1); }
  }
  check('both test ports (47396, 47397) are free before the probe', true);

  const WB = join(stateDir, 'whiteboard'), RD = join(stateDir, 'remote'), BIN = join(stateDir, 'bin');
  for (const d of [WB, RD, BIN, join(stateDir, 'cmcp'), join(stateDir, 'tmp')]) mkdirSync(d, { recursive: true, mode: 0o700 });
  // no real Claude Code or Codex can be started by this gateway: stand-ins that only answer «no chats»
  writeFileSync(join(BIN, 'claude'), '#!/bin/sh\nif [ "$1" = agents ]; then echo "[]"; exit 0; fi\necho "staging stand-in: claude is not run here" >&2; exit 3\n');
  writeFileSync(join(BIN, 'codex'), '#!/bin/sh\necho "staging stand-in: codex is not run here" >&2; exit 3\n');
  chmodSync(join(BIN, 'claude'), 0o755); chmodSync(join(BIN, 'codex'), 0o755);
  writeFileSync(join(RD, 'config.json'), JSON.stringify({ port: 47397, tunnel: { mode: 'none' }, projectRoots: [copy], extraRedirectOrigins: ['http://127.0.0.1:1'],
    whiteboard: { controlBoard: false, agents: false }, postbud: { onDemand: false }, events: { enabled: false } }));
  const KEY = randomBytes(32);
  // #1200: the whiteboard for this run - a release folder that is a copy, or none (then that half is not measured)
  const starter = join(copy, 'mcp-server', 'remote', 'whiteboard-starter', 'main.js');
  const board = existsSync(starter) ? probeBoard(stateDir) : { why: 'the copy has no whiteboard starter (mcp-server/remote/whiteboard-starter/main.js)' };
  boardRel = board.rel || null;
  boardNote = board.rel ? `measured with release ${board.sha.slice(0, 12)} (${board.rel})` : `not measured: ${board.why}`;
  writeFileSync(join(WB, 'lanip'), '127.0.0.1');
  // 25/11 (re-read R5 6-A): the probe's gateway and starter get the same clean inheritance as the suite's tests - nothing the
  // caller's shell exported chooses their code or their behaviour; what they need is set here
  const env = { ...inherited(), CMCP_REMOTE_DIR: RD, CMCP_WHITEBOARD_DIR: WB, CMCP_STATE_DIR: join(stateDir, 'cmcp'), CMCP_STATUS_IKON: '0',
    CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), TMPDIR: join(stateDir, 'tmp') + '/',
    // the starter's release is the copy named above - never the live `current` (CMCP_WARROOM_BASE points into the state folder too);
    // the service's own files stay in the state folder: its data, its artifact store, the address it takes for the LAN
    CMCP_WHITEBOARD_RELEASE: board.rel || join(stateDir, 'no-release'), CMCP_WARROOM_BASE: join(stateDir, 'warroom'),
    CMCP_WARROOM_ARTIFACTS: join(stateDir, 'artifacts'), CMCP_WB_LANIP_FILE: join(WB, 'lanip'), CMCP_WHITEBOARD_VERIFY_MS: '120000',
    PATH: `${BIN}:${process.env.PATH}` };
  delete env.TAVLE_RELEASE; delete env.CMCP_WHITEBOARD_SHA;
  const logs = (name) => createWriteStream(join(stateDir, `${name}.log`));
  const start = (name, argv) => {
    const c = spawn(process.execPath, ['--no-warnings', ...argv], { cwd: copy, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const l = logs(name); c.stdout.pipe(l); c.stderr.pipe(l); procs.push(c); return c;
  };

  const record = () => { try { return JSON.parse(readFileSync(join(WB, 'starter.json'), 'utf8')); } catch { return null; } };
  if (board.rel) {
    // the board, as the panel starts it: the copy's starter, which runs the release it is given
    start('whiteboard', [starter, '--port', '47396', '--lan-port', '0']);
    // generous waits: this measures that it works, not how fast (20/11: the Mac stood at load 196, and a 30-s wait went red)
    const wbH = await until(() => getJSON('http://127.0.0.1:47396/healthz'), 120_000, 300);
    // ours = the pid in OUR state folder's service.json: another chat's test can take a test port between the check above and our
    // start (20/11: a stand-in gateway of test/remote-koe-791.mjs answered on 47397). Then nothing more is asked of it.
    const ourSvc = (() => { try { return JSON.parse(readFileSync(join(WB, 'service.json'), 'utf8')).pid; } catch { return null; } })();
    check('the board (the copy\'s starter + the release\'s service) answers /healthz on 47396, as our own service', wbH?.ok === true && wbH?.pid === ourSvc, JSON.stringify(wbH));
    if (wbH && wbH.pid !== ourSvc) { foreign = true; check('47396 is answered by another process than ours', false, `${holder(47396)} - the probe stops here; nothing was stopped`); return finish(1); }
    check(`...its /healthz says sha ${board.sha.slice(0, 12)} (the release's, which the starter handed it)`, wbH?.sha === board.sha, wbH?.sha);
    const cmd = (() => { try { return execFileSync('/bin/ps', ['-o', 'command=', '-p', String(ourSvc)], { encoding: 'utf8' }).trim(); } catch { return ''; } })();
    check('...and its code runs from the release (never from the copy): the service\'s own command line, and the starter\'s record «release»',
      cmd.includes(join(board.rel, 'whiteboard', 'server')) && record()?.state === 'release' && record().sha === board.sha, `${cmd.slice(-160)} · ${JSON.stringify(record())}`);
  } else if (existsSync(starter)) {
    // no whiteboard for this run: the copy's starter must start NOTHING and say so (exit 69, «not-installed») - measured here,
    // and the gateway below must answer «not installed» from that record
    const st = start('whiteboard', [starter, '--port', '47396', '--lan-port', '0']);
    await until(() => st.exitCode != null || st.signalCode != null, 60_000, 200);
    check('no whiteboard release for this run: the copy\'s starter starts nothing - exit 69, «not-installed» in starter.json, no service',
      st.exitCode === 69 && record()?.state === 'not-installed' && !existsSync(join(WB, 'service.json')) && !(await portOpen(47396)), `exit ${st.exitCode} · ${JSON.stringify(record())}`);
  }

  const gw = start('gateway', [join(copy, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable', '--port', '47397', '--tunnel', 'none']);
  const gH = await until(() => getJSON('http://127.0.0.1:47397/healthz'), 120_000, 300);
  check('the gateway (cli.js serve from the copy) answers /healthz on 47397, as our own process', gH?.ok === true && gH?.pid === gw.pid, JSON.stringify(gH));
  if (gH && gH.pid !== gw.pid) { foreign = true; check('47397 is answered by another process than ours', false, `${holder(47397)} - the probe stops here; nothing was stopped`); return finish(1); }
  check(`...its /healthz says commit ${sha.slice(0, 12)}`, gH?.commit === sha, gH ? `commit ${gH.commit === undefined ? '(no commit field)' : gH.commit}` : 'no answer');
  if (!gH) return finish(1);

  // OAuth as ChatGPT does it, with the panel's approval written as a signed control.json (PROTOCOL.md §2, §5)
  const base = 'http://127.0.0.1:47397';
  try {
    const b64u = (b) => Buffer.from(b).toString('base64url');
    const reg = await (await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'staging probe', redirect_uris: ['http://127.0.0.1:1/cb'], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'] }) })).json();
    const verifier = b64u(randomBytes(32)), challenge = b64u(createHash('sha256').update(verifier).digest());
    const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://127.0.0.1:1/cb', code_challenge: challenge,
      code_challenge_method: 'S256', state: b64u(randomBytes(8)), scope: 'read', resource: `${base}/mcp` });
    const page = await (await fetch(`${base}/authorize?${q}`, { redirect: 'manual' })).text();
    const waitPath = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
    const pending = await until(() => (JSON.parse(readFileSync(join(RD, 'status.json'), 'utf8')).pending || []).find(p => p.clientId === reg.client_id), 60_000);
    const payload = Buffer.from(JSON.stringify({ v: 1, seq: 1000, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [],
      approvals: { [pending.requestId]: { decision: 'approve', scopes: ['read'], at: Date.now() } } }), 'utf8').toString('base64');
    writeFileSync(join(RD, 'control.json'), JSON.stringify({ payload, sig: createHmac('sha256', KEY).update(payload, 'ascii').digest('hex') }), { mode: 0o600 });
    const loc = await until(async () => (await (await fetch(base + waitPath)).json()).location, 60_000);
    const u = new URL(loc);
    const tok = await (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: u.searchParams.get('code'), code_verifier: verifier, redirect_uri: 'http://127.0.0.1:1/cb',
        client_id: reg.client_id, client_secret: reg.client_secret, resource: `${base}/mcp` }) })).json();
    check('OAuth: registered, approved (signed control.json) and a token issued', !!tok.access_token, tok.error || '');
    const sdk = (p) => import(join(copy, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', ...p.split('/')));
    const { Client } = await sdk('client/index.js');
    const { StreamableHTTPClientTransport } = await sdk('client/streamableHttp.js');
    // a connection refused or reset under load is tried again (3 times, 2 s apart); an answer that is wrong is never retried
    let c = null, lastErr = null;
    for (let i = 0; i < 3 && !c; i++) {
      try {
        const x = new Client({ name: 'staging-probe', version: '1' });
        await x.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
        c = x;
      } catch (e) { lastErr = e; await sleep(2000); }
    }
    if (!c) throw lastErr;
    const names = (await c.listTools()).tools.map(t => t.name);
    if (board.rel) check('MCP tools/list is answered, with projects_list and whiteboard_list', names.includes('projects_list') && names.includes('whiteboard_list'), `${names.length} tools`);
    else check('MCP tools/list is answered, with projects_list - and without a whiteboard\'s tools (none is installed in this run)', names.includes('projects_list') && !names.includes('whiteboard_list'), `${names.length} tools`);
    const txt = (r) => (r.content || []).map(x => x.text || '').join('\n');
    const pl = await c.callTool({ name: 'projects_list', arguments: {} });
    check('MCP projects_list is answered (the gateway\'s own tool)', !pl.isError, txt(pl).slice(0, 200));
    const wl = await c.callTool({ name: 'whiteboard_list', arguments: {} });
    if (board.rel) check('MCP whiteboard_list is answered (through the gateway to the board on 47396)', !wl.isError, txt(wl).slice(0, 200));
    else check('MCP whiteboard_list is answered «not installed» (no whiteboard in this run) - not «no such tool», and the gateway runs on',
      wl.isError === true && /The whiteboard is not installed|Tavlen er ikke installeret/.test(txt(wl)) && gw.exitCode == null, txt(wl).slice(0, 200));
    await c.close().catch(() => {});
  } catch (e) {
    check('MCP through the gateway', false, `${e.message}${e.cause ? ` (${e.cause.code || ''} ${e.cause.message || e.cause})` : ''}`);
  }
  return finish(0);
}

// 3/12: before any outgoing connection - Node's own fetch must not take staging down on setTypeOfService EINVAL
// (tos-vaern.js, https://github.com/nodejs/undici/pull/5547)
guardTypeOfService();
if (cmd === 'suite') await suite(args);
else if (cmd === 'probe') await probe(args);
else if (cmd) { console.error('usage: staging-run.mjs suite <copy> <state> <logs> <out.json> | probe <copy> <sha> <state> <out.json>'); process.exit(2); }
