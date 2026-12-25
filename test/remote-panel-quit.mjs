// Panel Quit (applicationWillTerminate -> Panel.shutdownChild) is an ordinary close - never the Emergency STOP.
// Found 21/11 (OPGAVE-panel-quit-fix): shutdownChild advanced stopEpoch BEFORE it closed the gateway's stdin. A gateway whose
// tick read control.json before its stdin 'end' / SIGTERM ran emergencyStop() -> oauth.wipeAll(): every client and token gone
// (ChatGPT had to be approved again). The activity log since 7/11: 23 quits, 1 emergency stop.
//
// The REAL Panel.swift + Control.swift (compiled with test/remote-stop-harness.swift, as remote-stop-e2e.mjs does) against a
// REAL gateway in a sandbox. A test-only preload shortens the gateway's 400 ms tick to QUIT_TICK_MS (default 1 ms), so the old
// order loses the race in many quits instead of 1 in 23 - and the preload proves it ran in every gateway it touched.
//   M0  what the gateway does TODAY on remoteEnabled:false without a new stopEpoch (the measurement the fix rests on)
//   C   the real shutdownChild's file effect: Remote and Terminal off, stopEpoch untouched (deterministic)
//   Q   the panel's quit sequence QUIT_RUNS times (default 40): open -> logged-in client -> Quit -> the app exits at once.
//       Every login survives, gateway and tunnel are gone, and an unused yes is revoked by the gateway's own close.
//       Every second quit FORCES the order the old code lost: the same preload holds the gateway's stdin 'end' and
//       SIGTERM/SIGINT/SIGHUP handlers until the gateway's OWN status file says it applied the panel's write (its pid,
//       remoteEnabled:false, controlSeq at least the seq the file had when the close arrived) - a barrier, not a sleep: a
//       gateway whose loop is busy when the panel quits. The old order (stopEpoch += 1 in shutdownChild) is then an
//       Emergency STOP on the first forced quit, not 1 in 23 - at any load; the other quits keep the natural timing
//   H   a gateway that does not close: the panel's 30 s SIGKILL still stops it (panel alive) - proven on the PANEL'S clock
//       (harness `closewatch`: still stopped at its 25 s, no longer at its 30 s); with the app gone it closes by itself as
//       soon as it runs again (the kernel continues an orphaned stopped group) - an ordinary close, logins kept
//   O   a gateway outside the panel: Quit switches its remote access off (unsigned tightening), logins kept
//   S   Emergency STOP still deletes every credential, and the old token is dead after a restart
// 21/11 (prøver uden tidsloft): no fixed time window decides a result. Every wait is for a signal of the gateway or the panel
// (status file, exit, tick count, the panel's own reference checks), with a ceiling of LOFT (TIDSLOFT_MS, at least 90 s,
// default 120 s) that only ends a wait that would never end. Under load a run gets slower, never red.
// Run: node --no-warnings test/remote-panel-quit.mjs [--only M0|S]   Exit 0 = ALT BESTAAET · 1 = DUMP · 77 = SKIP (no swiftc)
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { testRuntime } from './fixtures/bro-runtime.mjs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'mcp-server/remote/cli.js');
const RUNS = Math.max(1, Number(process.env.QUIT_RUNS) || 40);
const TICK = Math.max(1, Number(process.env.QUIT_TICK_MS) || 1);
const LOFT = Math.max(90_000, Number(process.env.TIDSLOFT_MS) || 120_000);   // an emergency stop only, never a window
const ONLY = process.argv[2] === '--only' ? process.argv[3] : null;
const runtime = testRuntime('remote-panel-quit-', { isolate: false }), { spawn } = runtime;
const T = runtime.root;
const fixture = dir => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'stop-e2e-fixture'), 'isolated test\n'); };
fixture(T);
const json = (p, v) => writeFileSync(p, JSON.stringify(v));
const read = (p, fallback = null) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fallback; } };
const decode = raw => raw && JSON.parse(Buffer.from(raw.payload, 'base64').toString());
const pause = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = LOFT) => {
  const end = Date.now() + ms;
  do { const v = await fn(); if (v) return v; await pause(60); } while (Date.now() < end);
  return null;
};
const bounded = async (fn, label, ms = 3000) => {
  let timer;
  try { return await Promise.race([fn(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms); })]); }
  finally { clearTimeout(timer); }
};
const failures = [], skips = [];
const check = (label, ok, details = {}) => {
  console.log(`${ok ? 'OK  ' : 'DUMP'} ${label} ${JSON.stringify(details)}`);
  if (!ok) failures.push(label);
  return ok;
};
const requireCheck = (label, ok, details) => { if (!check(label, ok, details)) throw new Error(label); };
const exited = p => p.exitCode !== null || p.signalCode !== null;
const alive = pid => { if (!(pid > 1)) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const parentOf = pid => {
  try { return { pid: Number(execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8', timeout: 30_000 }).trim()) }; }
  catch (e) { return { pid: 0, error: e.code || e.status || e.message }; }
};
const isolation = join(ROOT, 'test/remote-stop-isolation.cjs');
const harness = join(T, 'panel-quit-harness');
const STORE_KEY = randomBytes(32).toString('hex');   // one sealed store for the whole run: logins must survive every restart
const harnesses = [];
const panelGatewayGroups = new Set(); // Foundation may put its child in a group separate from the harness
// Every process this test started, by pid AND start time: the cleanup never signals a reused pid.
const lstart = pid => { try { return execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }).trim() || null; } catch { return null; } };
const owned = new Map();
const own = pid => { if (pid > 1 && !owned.has(pid)) { const s = lstart(pid); if (s) owned.set(pid, s); } };

// The short tick: only the gateway's own 400 ms tick (gateway.js `setInterval(tick, 400)`, the only 400 ms interval) is
// shortened. Each process that shortens one writes its pid, so the test can prove the gateway under test really ran fast,
// and counts its ticks in <QUIT_TICK_MARK>.<pid> (every 50th), so M0 can wait for 1000 ticks instead of a time.
const tickPreload = join(T, 'short-tick.cjs');
writeFileSync(tickPreload, `const si = globalThis.setInterval;
// Foundation can create a separate gateway process group. Register it before imports/status, also for interrupted setup.
if (process.argv.includes('serve')) require('node:fs').appendFileSync(process.env.BRO_TEST_GROUPS, process.pid + '\\n');
globalThis.setInterval = function (fn, ms, ...a) {
  if (ms === 400) {
    try { require('node:fs').appendFileSync(process.env.QUIT_TICK_MARK, process.pid + '\\n'); } catch {}
    ms = ${TICK};
    const tick = fn, file = process.env.QUIT_TICK_MARK + '.' + process.pid; let n = 0;
    fn = function (...b) { if (++n % 50 === 0) { try { require('node:fs').writeFileSync(file, String(n)); } catch {} } return tick.apply(this, b); };
  }
  return si.call(this, fn, ms, ...a);
};
// The forced order (Q, every second quit): only in the gateway (cli.js serve), and only while QUIT_LATE_FILE exists when the
// close arrives. Its stdin 'end' and signal handlers then wait for a BARRIER - the gateway's own status file names this pid
// with remoteEnabled:false at a controlSeq of at least the seq control.json had when the close arrived (the panel wrote it
// before it closed stdin) - and leave «late <pid>», then «applied <pid>» (or «late-loft <pid>» if the ceiling ended the
// wait). The gateway's own code is unchanged; only WHEN its close handlers run moves, as when its loop is busy at the
// moment the panel quits.
if (process.argv.includes('serve') && process.env.QUIT_LATE_FILE) {
  const fs = require('node:fs'), path = require('node:path'), dir = process.env.CMCP_REMOTE_DIR;
  const mark = m => { try { fs.appendFileSync(process.env.QUIT_TICK_MARK, m + ' ' + process.pid + '\\n'); } catch {} };
  const seqNow = () => { try { const raw = JSON.parse(fs.readFileSync(path.join(dir, 'control.json'), 'utf8')); return Number(JSON.parse(Buffer.from(raw.payload, 'base64').toString()).seq); } catch { return NaN; } };
  const applied = seq => { try { const s = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); return s.pid === process.pid && s.remoteEnabled === false && s.controlSeq >= seq; } catch { return false; } };
  const late = fn => function (...a) {
    if (!fs.existsSync(process.env.QUIT_LATE_FILE)) return fn.apply(this, a);
    const seq = seqNow(), t0 = Date.now();
    mark('late');
    const wait = () => {
      if (applied(seq)) { mark('applied'); return fn.apply(this, a); }
      if (Date.now() - t0 > ${LOFT}) { mark('late-loft'); return fn.apply(this, a); }
      setTimeout(wait, 2);
    };
    wait();
  };
  const on = process.on;
  process.on = function (ev, fn) { return on.call(this, ev, /^SIG(TERM|INT|HUP)$/.test(ev) ? late(fn) : fn); };
  const d = Object.getOwnPropertyDescriptor(process, 'stdin');
  Object.defineProperty(process, 'stdin', { configurable: true, enumerable: d.enumerable, get() {
    const s = d.get.call(this);
    if (!s.quitLate) { s.quitLate = true; const son = s.on; s.on = function (ev, fn) { return son.call(this, ev, ev === 'end' ? late(fn) : fn); }; }
    return s;
  } });
}
`);
const marks = dir => existsSync(join(dir, 'tick-marks.txt')) ? readFileSync(join(dir, 'tick-marks.txt'), 'utf8').split('\n') : [];
const tickMarked = (dir, pid) => marks(dir).includes(String(pid));
const lateMarked = (dir, pid) => marks(dir).includes(`late ${pid}`);
const barrierMet = (dir, pid) => marks(dir).includes(`applied ${pid}`) && !marks(dir).includes(`late-loft ${pid}`);
const ticks = (dir, pid) => { try { return Number(readFileSync(join(dir, `tick-marks.txt.${pid}`), 'utf8')) || 0; } catch { return 0; } };
// The panel's own reference checks (harness closewatch/stopwatch): { at25: {pid: stat}, after30: … }
const watched = (dir, gw) => Object.fromEntries((existsSync(join(dir, `watch-${gw}.jsonl`)) ? readFileSync(join(dir, `watch-${gw}.jsonl`), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []).map(r => [r.at, r.stat]));
const stopped = st => typeof st === 'string' && st.includes('T');            // ps stat T: stopped (alive, SIGSTOP)
// the gateway applied the panel's Remote-off BEFORE its own close began (activity since t: «switched off», then «shutdown»)
const offBeforeClose = (dir, t) => {
  const rs = recent(dir).filter(r => r.at >= t).reverse();
  const off = rs.findIndex(r => r.tool === 'remote' && /switched off/.test(r.detail || '')), down = rs.findIndex(r => r.tool === 'shutdown');
  return off >= 0 && down > off;
};

// Explicit env, not the owner's CMCP_*, NODE_OPTIONS, Claude settings or credentials. HOME itself is never changed; the
// isolation preload (remote-stop-e2e.mjs's) keeps every child on loopback and away from Keychain, Claude and cloudflared.
function environment(dir) {
  const home = join(dir, 'home'), bin = join(dir, 'bin');
  for (const p of [home, bin, join(dir, 'claude'), join(dir, 'codex')]) mkdirSync(p, { recursive: true });
  return {
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    TMPDIR: dir, LANG: 'en_US.UTF-8', ZDOTDIR: home,
    STOP_E2E_ROOT: dir, NODE_OPTIONS: `--require ${JSON.stringify(isolation)} --require ${JSON.stringify(tickPreload)}`,
    BRO_TEST_GROUPS: runtime.groupsFile,
    QUIT_TICK_MARK: join(dir, 'tick-marks.txt'), QUIT_LATE_FILE: join(dir, 'close-late-ms'),
    CMCP_REMOTE_DIR: dir, CMCP_STATE_DIR: join(dir, 'state'), CMCP_REMOTE_TEST: '1',
    CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST_STORE_KEY: STORE_KEY,
    CMCP_CLAUDE_PROJECTS: join(dir, 'claude'), CMCP_CODEX_SESSIONS: join(dir, 'codex'),
    CMCP_CLAUDE_SETTINGS: join(home, 'settings.json'), CMCP_POSTBUD_DIR: join(dir, 'postbud'),
    CMCP_CLAUDE_BIN: join(bin, 'claude'), CMCP_CLOUDFLARED: join(bin, 'cloudflared'),
    CMCP_WHITEBOARD_DIR: join(dir, 'unused-board'), CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CLAUDE_CODE_ENTRYPOINT: 'cli',
  };
}
Object.assign(process.env, environment(T));
createRequire(import.meta.url)(isolation);
const { Bridge } = await import('../mcp-server/remote/bridge.js');
const { signPayload, redactSecrets } = await import('../mcp-server/remote/state.js');

function sandbox(name) {
  const dir = join(T, name); fixture(dir);
  const env = environment(dir);
  // a stand-in claude (no sessions) and a stand-in quick tunnel with a FIXED public address, so the OAuth resource - and with
  // it every token - is the same after each restart, as with the real fixed address
  writeFileSync(join(dir, 'bin/claude'), `#!${process.execPath}\nif (process.argv[2] === 'agents') { console.log('[]'); process.exit(0); }\nprocess.exit(2);\n`, { mode: 0o755 });
  writeFileSync(join(dir, 'bin/cloudflared'), `#!${process.execPath}
require('node:fs').appendFileSync(${JSON.stringify(join(dir, 'tunnel-pids.txt'))}, process.pid + '\\n');
console.error('INF | https://stop-e2e-fixture.trycloudflare.com |');
console.error('INF Registered tunnel connection');
setInterval(() => {}, 1000);
`, { mode: 0o755 });
  json(join(dir, 'config.json'), { port: 0, tunnel: { mode: 'quick' }, projectRoots: [join(dir, 'home')], extraRedirectOrigins: ['http://127.0.0.1:1'],
    postbud: { onDemand: false }, whiteboard: { controlBoard: false, agents: false }, events: { enabled: false } });
  return { dir, env };
}
const RESOURCE = 'https://stop-e2e-fixture.trycloudflare.com/mcp';
const files = dir => ({ tokens: existsSync(join(dir, 'tokens.json')), clients: existsSync(join(dir, 'clients.json')) });
const kept = dir => { const f = files(dir); return f.tokens && f.clients; };
const recent = dir => read(join(dir, 'status.json'))?.recent || [];
const stopRan = dir => recent(dir).some(r => r.tool === 'STOP');
const closeWhy = dir => recent(dir).filter(r => r.tool === 'shutdown').map(r => r.detail).pop() || null;
const control = dir => decode(read(join(dir, 'control.json')));
async function request(base, path, init = {}) {
  try {
    const r = await fetch(base + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    return { status: r.status, body: await r.text() };
  } catch (e) { return { status: 0, body: e.message }; }
}
// GET /mcp with the token: 400 «Start with an initialize request» = the bearer check passed (the login is valid);
// 401 = the token is unknown (wiped); 503 = remote access is off (remoteGate answers before the bearer check).
const jparse = t => { try { return JSON.parse(t); } catch { return {}; } };
const tokenCheck = async (base, token) => (await request(base, '/mcp', { headers: { authorization: `Bearer ${token}` } })).status;

async function startDirect(sb, enable = true) {
  // A gateway started OUTSIDE the panel (cli.js serve with its own key over stdin), as remote-stop-e2e.mjs's start()
  const prev = control(sb.dir) || {};
  const ctx = { key: randomBytes(32), payload: { v: 1, seq: (prev.seq || 0) + 1, stopEpoch: prev.stopEpoch || 0, remoteEnabled: enable,
    terminalUntil: 0, approvals: {}, revokedClients: prev.revokedClients || [] } };
  ctx.write = patch => { Object.assign(ctx.payload, patch, { seq: ctx.payload.seq + 1 }); json(join(sb.dir, 'control.json'), signPayload(ctx.key, ctx.payload)); };
  ctx.write({});
  const p = spawn(process.execPath, ['--no-warnings', CLI, 'serve', '--control-stdin'], { env: sb.env, stdio: ['pipe', 'pipe', 'pipe'] });
  const g = { p, ctx, output: '' };
  p.stdout.on('data', d => { g.output += d; }); p.stderr.on('data', d => { g.output += d; });
  p.stdin.on('error', () => {}); p.stdin.write(ctx.key.toString('hex') + '\n');
  own(p.pid);
  const st = await until(() => {
    const s = read(join(sb.dir, 'status.json'));
    if (s?.pid === p.pid && s.port && s.mcpUrl && s.tunnel?.pid && s.remoteEnabled === enable) return s;
    if (exited(p)) throw new Error(`gateway startup failed: ${g.output.trim()}`);
  });
  requireCheck('setup gateway outside the panel', !!st, { output: st ? undefined : g.output.slice(-400) });
  g.base = `http://127.0.0.1:${st.port}`; g.tunnelPid = st.tunnel.pid; own(st.tunnel.pid);
  return g;
}
async function login(sb, base, approve) {
  const redirect = 'http://127.0.0.1:1/cb';
  const reg = jparse((await request(base, '/register', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'QUIT fixture', redirect_uris: [redirect] }) })).body);
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirect,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'quit', resource: RESOURCE });
  const page = await request(base, `/authorize?${query}`);
  const match = page.body.match(/var u=("[^"]+")/);
  requireCheck('setup OAuth approval page', !!match, { http: page.status });
  const waitPath = JSON.parse(match[1]);
  const pending = await until(() => read(join(sb.dir, 'status.json'))?.pending?.find(c => c.clientId === reg.client_id));
  requireCheck('setup pending OAuth client', !!pending);
  await approve(pending.requestId);
  const location = await until(async () => jparse((await request(base, waitPath)).body).location);
  requireCheck('setup signed OAuth approval', !!location);
  const token = jparse((await request(base, '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(location).searchParams.get('code'), code_verifier: verifier,
      redirect_uri: redirect, client_id: reg.client_id, client_secret: reg.client_secret, resource: RESOURCE }) })).body);
  requireCheck('setup read+execute token', /^cmcpa_/.test(token.access_token || '') && token.scope === 'read execute');
  requireCheck('setup the token passes the bearer check', (await tokenCheck(base, token.access_token)) === 400);
  return { token: token.access_token, clientId: reg.client_id };
}
function panelProcess(sb) {
  const p = spawn(harness, [sb.dir, 'serve'], { env: sb.env, stdio: ['pipe', 'pipe', 'pipe'] });
  harnesses.push(p);
  let buf = '', err = ''; const waiting = [];
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); waiting.shift()?.resolve(JSON.parse(l)); } });
  p.stderr.on('data', d => { err += d; }); p.stdin.on('error', () => {});
  const lost = why => { for (const w of waiting.splice(0)) w.reject(new Error(why)); };
  p.on('exit', (code, signal) => lost(`panel exited: code ${code}, signal ${signal}`));
  p.on('error', e => lost(`panel failed: ${e.code || e.message}`));
  const send = (cmd, ms = LOFT) => bounded(() => new Promise((resolve, reject) => {
    if (exited(p)) return reject(new Error(`panel already exited: code ${p.exitCode}, signal ${p.signalCode}`));
    waiting.push({ resolve, reject }); p.stdin.write(cmd + '\n');
  }), `panel ${cmd}`, ms);
  // The real app exits right after applicationWillTerminate: its 30 s SIGKILL fallback never runs.
  const quitApp = async () => { p.stdin.write('exit\n'); await until(() => exited(p)); };
  return { p, send, quitApp, err: () => err };
}
// Open the panel and switch Remote on through the real Panel.setRemote(true) -> startGateway (its own child, its own key).
async function openPanel(sb) {
  const h = panelProcess(sb);
  const t0 = Date.now(), deadline = t0 + LOFT;
  let started = null, state = null, lastStatus = null, parent = null, st = null, reason = null;
  try {
    started = await h.send('start');
    // `start` is an acknowledgement, not readiness: its old one-second snapshot is never an ownership verdict.
    // Both the gateway's status and a CURRENT panel reply must name the same live child and the applied signed switch.
    st = await until(async () => {
      if (Date.now() >= deadline) return null;
      state = await h.send('state', Math.max(1, deadline - Date.now()));
      lastStatus = read(join(sb.dir, 'status.json'));
      const s = lastStatus;
      if (s?.panelPid === h.p.pid && s.pid > 1) {
        if (!panelGatewayGroups.has(s.pid)) { panelGatewayGroups.add(s.pid); runtime.ownGroup(s.pid); }
        own(s.pid); own(s.tunnel?.pid);
      }
      if (!(s?.pid && alive(s.pid) && s.port && s.mcpUrl && s.tunnel?.pid && alive(s.tunnel.pid) &&
          s.remoteEnabled === true && !s.shuttingDownAt && s.panelPid === h.p.pid &&
          s.controlSeq >= (control(sb.dir)?.seq ?? Infinity))) return null;
      parent = parentOf(s.pid);
      if (['EPERM', 'EACCES'].includes(parent.error)) throw new Error(`gateway parent lookup denied: ${parent.error}`);
      return state.childRunning && state.hasKey && state.gatewayPid === s.pid && parent.pid === h.p.pid && s;
    }, Math.max(1, deadline - Date.now()));
    if (!st) reason = 'gateway/panel readiness barrier timed out';
  } catch (e) { reason = e.message; }
  const owned = !!st && state.childRunning && state.hasKey && state.gatewayPid === st.pid && parent.pid === h.p.pid;
  // Only lifecycle fields and redacted tails; never dump the control payload, key, token or OAuth files.
  const tail = file => { try { return redactSecrets(readFileSync(file, 'utf8').slice(-2000)).replace(/\b[0-9a-f]{64}\b/gi, '[redacted]'); } catch { return null; } };
  const diagnostics = { reason, waitedMs: Date.now() - t0, panelPid: h.p.pid, panelExit: h.p.exitCode, panelSignal: h.p.signalCode,
    started, state, parent, status: lastStatus && { pid: lastStatus.pid, panelPid: lastStatus.panelPid, port: lastStatus.port,
      remoteEnabled: lastStatus.remoteEnabled, controlSeq: lastStatus.controlSeq, shuttingDownAt: lastStatus.shuttingDownAt,
      tunnelPid: lastStatus.tunnel?.pid, tunnelState: lastStatus.tunnel?.state, heartbeatAt: lastStatus.heartbeatAt },
    ...(!owned ? { gatewayLog: tail(join(sb.dir, 'gateway.log')), harnessError: redactSecrets(h.err()).slice(-1000) } : {}) };
  if (!owned) check('setup panel readiness barrier', false, diagnostics);
  return { h, st, owned, base: st && `http://127.0.0.1:${st.port}`, started, diagnostics };
}
function approved(b, sid, action) {
  const a = b.requestApproval({ sessionId: sid, action });
  b.decideApproval({ id: a.id, decision: 'approve', actionSha: a.action_sha, words: 'Yes, run this harmless fixture', decidedBy: 'quit-test' });
  const d = b.send({ sessionId: sid, instruction: action, approvalId: a.id });
  b.linkApproval(a.id, d.id);
  return { a, d };
}

let main, auth;
runtime.defer(() => {
  // Also on SIGTERM/SIGHUP: the runtime kills our process groups after this sweep, then removes its temp root.
  for (const p of harnesses) if (!exited(p)) { try { p.kill('SIGKILL'); } catch {} }
  if (existsSync(runtime.groupsFile)) for (const pid of readFileSync(runtime.groupsFile, 'utf8').split('\n').map(Number)) {
    if (pid > 1) { try { process.kill(-pid, 'SIGKILL'); } catch {} }
  }
  for (const [pid, s] of owned) if (lstart(pid) === s) { try { process.kill(pid, 'SIGCONT'); process.kill(pid, 'SIGKILL'); } catch {} }
  for (const dir of [main?.dir].filter(Boolean)) {
    const t = join(dir, 'tunnel-pids.txt');
    if (existsSync(t)) for (const pid of readFileSync(t, 'utf8').split('\n').filter(Boolean).map(Number)) {
      let cmd = ''; try { cmd = execFileSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 }); } catch {}
      if (cmd.includes(join(dir, 'bin/cloudflared'))) { try { process.kill(pid, 'SIGKILL'); } catch {} }
    }
  }
  // A killed child may finish an in-flight status-file rename; retry that transient ENOTEMPTY.
  rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
try {
  // ---------- M0: the gateway TODAY on remoteEnabled:false without a new stopEpoch ----------
  main = sandbox('main');
  {
    const g = await startDirect(main);
    auth = await login(main, g.base, async requestId => {
      g.ctx.payload.approvals[requestId] = { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() }; g.ctx.write({});
    });
    check('M0 positive control: the short tick ran in this gateway', tickMarked(main.dir, g.p.pid), { pid: g.p.pid, tickMs: TICK });
    const epoch = g.ctx.payload.stopEpoch;
    g.ctx.write({ remoteEnabled: false });                       // the panel's signed write, same stopEpoch
    const applied = await until(() => { const s = read(join(main.dir, 'status.json')); return s?.remoteEnabled === false && s.controlSeq === g.ctx.payload.seq && s; });
    const t0 = ticks(main.dir, g.p.pid);
    const ran = await until(() => exited(g.p) || ticks(main.dir, g.p.pid) >= t0 + 1050);   // ≥ 1000 of its own ticks with the file in place
    check('M0 positive control: the gateway ran 1000 ticks with Remote off in the file (counted, not timed)', !!ran && !exited(g.p), { from: t0, now: ticks(main.dir, g.p.pid) });
    const st = read(join(main.dir, 'status.json'));
    const m = { alive: !exited(g.p), authorize: (await request(g.base, '/authorize')).status, mcpWithToken: await tokenCheck(g.base, auth.token),
      credentials: files(main.dir), stopEpochSeen: st?.stopEpochSeen, epoch, switchedOff: recent(main.dir).some(r => r.tool === 'remote' && /switched off/.test(r.detail)),
      stopActivity: stopRan(main.dir), tunnelAlive: alive(g.tunnelPid) };
    console.log(`MAALT M0 (27ad04b's gateway.js, remoteEnabled:false without a new stopEpoch) ${JSON.stringify(m)}`);
    check('M0 applied: status says Remote off at the panel\'s seq', !!applied);
    check('M0 the gateway keeps running (remote-off is not a shutdown)', m.alive);
    check('M0 remote access is closed: /authorize and /mcp with a valid token answer 503', m.authorize === 503 && m.mcpWithToken === 503, m);
    check('M0 no Emergency STOP: credentials kept, no STOP activity, stopEpoch unchanged', m.credentials.tokens && m.credentials.clients && !m.stopActivity && m.stopEpochSeen === epoch, m);
    check('M0 the activity log says «remote access switched off»', m.switchedOff);
    g.ctx.write({ remoteEnabled: true });
    check('M0 signed Remote on again: the same login works', !!(await until(async () => (await tokenCheck(g.base, auth.token)) === 400)));
    if (ONLY !== 'M0') {
      g.p.stdin.end();                                           // the panel closed (the gateway's own fail-closed path)
      const gone = await until(() => exited(g.p) && !alive(g.tunnelPid));
      check('M0 stdin end: an ordinary close - gateway and tunnel gone, logins kept, no STOP', !!gone && kept(main.dir) && !stopRan(main.dir),
        { why: closeWhy(main.dir), credentials: files(main.dir) });
    } else {
      g.p.stdin.end(); await until(() => exited(g.p) && !alive(g.tunnelPid));
    }
  }
  if (ONLY === 'M0') throw Object.assign(new Error('only M0'), { done: true });

  // ---------- compile the real panel ----------
  const plist = join(T, 'harness-Info.plist');
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>` +
    `<key>CFBundleIdentifier</key><string>test.computer-mcp.quit-harness</string><key>CMCPNode</key><string>${process.execPath}</string><key>CMCPRemoteScript</key><string>${CLI}</string></dict></plist>\n`);
  const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', '-D', 'CMCP_STOP_HARNESS', '-module-cache-path', join(T, 'swift-cache'),
    join(ROOT, 'remote-panel/Sources/Control.swift'), join(ROOT, 'remote-panel/Sources/Panel.swift'), join(ROOT, 'remote-panel/Sources/ApprovalLogic.swift'), join(ROOT, 'remote-panel/Sources/TerminalLogic.swift'),
    join(ROOT, 'remote-panel/Sources/I18n.swift'), join(ROOT, 'remote-panel/Sources/GatewayStartLogic.swift'), join(ROOT, 'remote-panel/Sources/ConnLogic.swift'), join(ROOT, 'test/remote-stop-harness.swift'), '-o', harness, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist],
    { encoding: 'utf8', timeout: 900_000 });
  if (built.error?.code === 'ENOENT') { skips.push('swiftc missing'); throw Object.assign(new Error('swiftc missing'), { done: true }); }
  requireCheck('compile the real Control.swift + Panel.swift with the no-window harness', built.status === 0, { status: built.status, stderr: built.stderr?.trim().slice(-600) });

  if (ONLY !== 'S' && ONLY !== 'T') {
  // ---------- C: the real shutdownChild's file effect (deterministic) ----------
  {
    const dir = join(T, 'contract'); fixture(dir);
    json(join(dir, 'control.json'), signPayload(randomBytes(32), { v: 1, seq: 5, stopEpoch: 4, remoteEnabled: true, terminalUntil: Date.now() + 60_000, revokedClients: [], approvals: {} }));
    for (const n of ['tokens.json', 'clients.json']) writeFileSync(join(dir, n), 'fixture credential');
    execFileSync(harness, [dir, 'close'], { env: environment(dir), timeout: LOFT });
    const p = control(dir);
    check('C real Panel.shutdownChild: Remote and Terminal off, stopEpoch NOT advanced, credentials untouched',
      p.stopEpoch === 4 && p.remoteEnabled === false && p.terminalUntil === 0 && p.seq === 6 && kept(dir), { ...p, credentials: files(dir) });
  }

  // ---------- Q: Quit, many times, with a 1 ms tick ----------
  {
    const b = new Bridge(main.dir);
    const sid = '55555555-5555-4555-8555-555555555555';
    b.register({ agent: 'claude', sessionId: sid, waitMinutes: 0, cwd: join(main.dir, 'home') });
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const o = await openPanel(main);
      const r = { i, owned: o.owned, gateway: o.st?.pid };
      runs.push(r);
      if (!o.st) { r.error = `no gateway: ${o.h.err().slice(-200)}`; await o.h.quitApp(); break; }
      r.shortTick = tickMarked(main.dir, o.st.pid);
      r.late = i % 2 === 1;                                      // every second quit: the forced order
      r.before = await tokenCheck(o.base, auth.token);           // 400: the login works right before the Quit
      const yes = approved(b, sid, `QUIT FIXTURE UNUSED YES ${i}`);
      if (r.late) writeFileSync(join(main.dir, 'close-late-ms'), 'barrier');
      const t0 = Date.now();
      await o.h.send('close');                                   // applicationWillTerminate -> shutdownChild
      await o.h.quitApp();                                       // ... and the app is gone
      const gone = await until(() => !alive(o.st.pid) && !alive(o.st.tunnel.pid) && Date.now() - t0);
      rmSync(join(main.dir, 'close-late-ms'), { force: true });
      Object.assign(r, { closedMs: gone, kept: kept(main.dir), stop: stopRan(main.dir), why: closeWhy(main.dir),
        yes: b.approval(yes.a.id).status, delivery: b.delivery(yes.d.id).status,
        lateRan: lateMarked(main.dir, o.st.pid), barrier: barrierMet(main.dir, o.st.pid), offFirst: offBeforeClose(main.dir, t0) });
      if (!r.kept || r.stop || !gone) break;                     // the logins are gone (or the gateway hung): later runs prove nothing new
    }
    const bad = runs.filter(r => !r.kept || r.stop);
    const forced = runs.filter(r => r.late), natural = runs.filter(r => !r.late);
    for (const r of runs.filter(r => !r.kept || r.stop || !r.closedMs || r.before !== 400 || r.yes !== 'expired' || !r.owned || !r.shortTick || r.error ||
      r.late !== r.lateRan || (r.late && (!r.offFirst || !r.barrier)))) console.log(`     run ${JSON.stringify(r)}`);
    const n = runs.length;
    console.log(`INFO natural quits where the gateway applied Remote off before its close: ${natural.filter(r => r.offFirst).length} of ${natural.length}`);
    check(`Q ${RUNS} quits ran through the real panel (its own gateway child, ${TICK} ms tick in every one)`, n === RUNS && runs.every(r => r.owned && r.shortTick), { ran: n });
    check(`Q positive control: in every forced quit (${Math.floor(RUNS / 2)}) the gateway read the panel's write before its close ran (its close held until its own status showed the write applied: Remote off first)`,
      forced.length === Math.floor(RUNS / 2) && forced.every(r => r.lateRan && r.barrier && r.offFirst) && natural.every(r => !r.lateRan),
      { forced: forced.length, notForced: forced.filter(r => !r.lateRan || !r.barrier || !r.offFirst).map(r => [r.i, r.lateRan, r.barrier, r.offFirst]), lateInNatural: natural.filter(r => r.lateRan).map(r => r.i) });
    check(`Q the login worked right before every quit`, runs.every(r => r.before === 400), { notWorking: runs.filter(r => r.before !== 400).map(r => [r.i, r.before]) });
    check(`Q every login survives every quit (100 %): no Emergency STOP, tokens.json + clients.json kept`, bad.length === 0 && n === RUNS,
      { wipedAt: bad.map(r => r.i), wipedOf: n, closes: [...new Set(runs.map(r => r.why))] });
    check(`Q gateway and tunnel gone after every quit`, runs.every(r => r.closedMs), { slowestMs: Math.max(0, ...runs.map(r => r.closedMs || 0)) });
    check(`Q an unused yes never survives a quit (the gateway's own close revokes it)`, runs.every(r => r.yes === 'expired'),
      { notRevoked: runs.filter(r => r.yes !== 'expired').map(r => [r.i, r.yes]) });
    if (bad.length || n !== RUNS) throw Object.assign(new Error('logins gone'), { done: true });
    check('Q after the last quit: the same login still works in a new panel', await (async () => {
      const o = await openPanel(main); const ok = !!o.st && (await tokenCheck(o.base, auth.token)) === 400;
      await o.h.send('close'); await o.h.quitApp(); if (o.st) await until(() => !alive(o.st.pid)); return ok;
    })());
    b.close();
  }

  // ---------- H: a gateway that does not close ----------
  {
    // H1: the panel stays alive (the 30 s fallback can run): a hung gateway is SIGKILLed. WHEN is proven on the panel's own
    // clock (harness closewatch): a check due at its 25 s runs before the panel's 30 s SIGKILL and must see the gateway still
    // stopped (T); one due at its 30 s runs after it and must see it no longer stopped (killed: Z or gone). A wall-clock
    // window (28-38 s) would only measure how loaded the machine is.
    const o = await openPanel(main);
    requireCheck('H1 setup panel-owned gateway', o.owned);
    const epoch = control(main.dir)?.stopEpoch;
    process.kill(o.st.pid, 'SIGSTOP');
    const t0 = Date.now();
    await o.h.send(`closewatch ${o.st.pid}`);
    const p = control(main.dir);
    check('H1 Quit with a hung gateway writes Remote and Terminal off (any gateway that runs again applies it), no STOP epoch',
      p.remoteEnabled === false && p.terminalUntil === 0 && p.stopEpoch === epoch, p);
    const killed = await until(() => !alive(o.st.pid) && watched(main.dir, o.st.pid).after30 && Date.now() - t0);
    const w = watched(main.dir, o.st.pid), g = String(o.st.pid);
    check('H1 the hung gateway is still stopped: the panel\'s 30-second SIGKILL', !!killed && stopped(w.at25?.[g]) && !stopped(w.after30?.[g]),
      { panelAt25s: w.at25?.[g] ?? null, panelAt30s: w.after30?.[g] ?? null, killedAfterMs: killed });
    check('H1 a SIGKILLed gateway wipes nothing', kept(main.dir), files(main.dir));
    try { process.kill(o.st.tunnel.pid, 'SIGKILL'); } catch { /* gone */ }   // its tunnel stand-in lost its parent
    await o.h.quitApp();
  }
  {
    // H2: as the real app - Quit, the app exits at once, the hung gateway runs again later: it closes by itself, ordinarily
    const o = await openPanel(main);
    requireCheck('H2 setup panel-owned gateway', o.owned);
    process.kill(o.st.pid, 'SIGSTOP');
    await o.h.send('close'); await o.h.quitApp();
    await pause(500);
    // The kernel may already have continued it: once the app is gone its process group is orphaned, and a stopped member of
    // an orphaned group gets SIGHUP + SIGCONT (measured 21/11: gone before our SIGCONT). Either way it runs again here.
    try { process.kill(o.st.pid, 'SIGCONT'); } catch { /* already continued and closed */ }
    const gone = await until(() => !alive(o.st.pid) && !alive(o.st.tunnel.pid));
    check('H2 the orphaned gateway closes by itself once it runs: an ordinary close, logins kept, no STOP', !!gone && kept(main.dir) && !stopRan(main.dir),
      { why: closeWhy(main.dir), credentials: files(main.dir) });
  }

  // ---------- O: a gateway outside the panel ----------
  {
    const g = await startDirect(main);
    check('O setup the login works on the outside gateway', (await tokenCheck(g.base, auth.token)) === 400);
    const epoch = g.ctx.payload.stopEpoch;
    execFileSync(harness, [main.dir, 'close'], { env: main.env, timeout: LOFT });   // a panel with no child and no key quits
    const off = await until(() => read(join(main.dir, 'status.json'))?.remoteEnabled === false);
    await pause(500);
    const m = { off: !!off, authorize: (await request(g.base, '/authorize')).status, mcpWithToken: await tokenCheck(g.base, auth.token),
      stopEpoch: control(main.dir)?.stopEpoch, epoch, credentials: files(main.dir), stopActivity: stopRan(main.dir), gatewayAlive: !exited(g.p) };
    check('O Quit switches a gateway outside the panel off: /authorize and the token answer 503', m.off && m.authorize === 503 && m.mcpWithToken === 503, m);
    check('O ... with no Emergency STOP: logins kept, stopEpoch unchanged', kept(main.dir) && !m.stopActivity && m.stopEpoch === epoch, m);
    g.p.stdin.end();
    check('O cleanup: the outside gateway closes ordinarily', !!(await until(() => exited(g.p) && !alive(g.tunnelPid))) && kept(main.dir));
  }

  }
  // ---------- T: Terminal access after a gateway that died, and after Remote off (R8 F1, 25/11-2026) ----------
  // The panel kept its own Terminal end when its gateway died without a clean close (a crash, a SIGKILL under memory pressure),
  // and its first signed write to the next gateway carried that end again: with 30 days or «until I switch it off» the terminal
  // came back on at the next Remote on without Touch ID. Now Remote off ends it in the panel's own state, and a new gateway
  // starts with it off. The real Panel.swift, a real gateway, and a real SIGKILL.
  if (ONLY === null || ONLY === 'T') {
    const DAYS29 = 29 * 86_400_000;
    const o = await openPanel(main);
    requireCheck('T setup panel-owned gateway', o.owned, o.diagnostics);
    const on = await o.h.send('terminal 720');
    const applied = await until(() => (read(join(main.dir, 'status.json'))?.terminalUntil || 0) > Date.now() + DAYS29);
    requireCheck('T setup Terminal on for 30 days through the real Panel.setTerminal, applied by the gateway', !!applied && on.ownTerminalUntil > Date.now() + DAYS29, { own: on.ownTerminalUntil });
    const gw = o.st.pid, tunnel = o.st.tunnel?.pid;
    process.kill(gw, 'SIGKILL');                                 // no clean close: nothing writes Terminal 0 into control.json
    if (tunnel) { try { process.kill(tunnel, 'SIGTERM'); } catch {} }
    const dead = await until(async () => !alive(gw) && (await o.h.send('state')).childRunning === false && 1);
    // #1289: the end is the platform's own entry; the shared end stays 0 in everything this panel writes
    const fileEnd = () => control(main.dir)?.terminalByClient?.['harness-client'] || 0;
    requireCheck('T setup the gateway died without a clean close, and control.json still carries the 30-day end (the platform\'s entry)',
      !!dead && fileEnd() > Date.now() + DAYS29 && (control(main.dir)?.terminalUntil || 0) === 0, { file: control(main.dir)?.terminalByClient, shared: control(main.dir)?.terminalUntil });
    await o.h.send('start');                                     // Remote on again: the real setRemote(true) -> startGateway
    const st2 = await until(() => { const x = read(join(main.dir, 'status.json'));
      return x?.pid && x.pid !== gw && alive(x.pid) && x.remoteEnabled === true && x.controlSeq >= (control(main.dir)?.seq ?? Infinity) && x; });
    if (st2) { own(st2.pid); own(st2.tunnel?.pid); }
    const s2 = await o.h.send('state');
    check('T after a gateway that died, Remote on starts the new gateway with Terminal access OFF - no Touch ID, no terminal',
      !!st2 && (st2.terminalUntil || 0) === 0 && (control(main.dir)?.terminalUntil || 0) === 0 && fileEnd() === 0 && s2.ownTerminalUntil === 0
      && Object.keys(st2.terminalByClient || {}).length === 0,
      { status: st2?.terminalUntil, byClient: st2?.terminalByClient, file: control(main.dir)?.terminalByClient, own: s2.ownTerminalUntil });
    const on2 = await o.h.send('terminal 0');                    // «until I switch it off»
    const applied2 = await until(() => (read(join(main.dir, 'status.json'))?.terminalUntil || 0) >= Date.UTC(2100, 0, 1));
    requireCheck('T setup Terminal on «until I switch it off»', !!applied2 && on2.ownTerminalUntil >= Date.UTC(2100, 0, 1), { own: on2.ownTerminalUntil });
    const offr = await o.h.send('remoteoff');                    // the panel's Remote switch off - not STOP, not quit
    const offFile = await until(() => { const c = control(main.dir); return c && c.remoteEnabled === false && c.terminalUntil === 0 && Object.keys(c.terminalByClient || {}).length === 0 && c; });
    // R8 mini-round N3: the file says 0 without the fix too (the gateway's clean close writes it); the panel's own 0 is the measure
    check('T Remote off ends Terminal access too, in the panel\'s own state (the fix), and control.json says 0', !!offFile && offr.ownTerminalUntil === 0,
      { file: control(main.dir)?.terminalByClient, own: offr.ownTerminalUntil });
    // #1289: two platforms through the real Panel.setTerminal and a real gateway - each its own end; one taken away, the other
    //    stays; the shared end is never used
    // (R9 run 25/11: «start» right after «remoteoff» reached the old gateway while it was still closing - the panel signed Remote
    //  on to it and started none; wait until it is gone, as the first T step does)
    { await until(async () => (await o.h.send('state')).childRunning === false && 1);
      await o.h.send('start');
      const up = await until(() => { const x = read(join(main.dir, 'status.json'));
        return x?.pid && alive(x.pid) && x.remoteEnabled === true && x.controlSeq >= (control(main.dir)?.seq ?? Infinity) && x; });
      if (up) { own(up.pid); own(up.tunnel?.pid); }
      await o.h.send('terminal 720 plat-a'); await o.h.send('terminal 2 plat-b');
      const both = await until(() => { const b = read(join(main.dir, 'status.json'))?.terminalByClient || {};
        return b['plat-a'] > Date.now() + DAYS29 && b['plat-b'] > Date.now() + 1.9 * 3_600_000 && b['plat-b'] < Date.now() + 2.1 * 3_600_000 && b; });
      const offA = await o.h.send('terminaloff plat-a');
      const onlyB = await until(() => { const x = read(join(main.dir, 'status.json')); const b = x?.terminalByClient || {};
        return !('plat-a' in b) && b['plat-b'] > Date.now() && x.controlSeq >= (control(main.dir)?.seq ?? Infinity) && x; });
      const f = control(main.dir);
      check('T #1289: two platforms each get their own end from the real panel; taking one away leaves the other; the shared end stays 0',
        !!up && !!both && !!onlyB && offA.ownTerminalUntil === 0 && (f?.terminalUntil || 0) === 0 && !('plat-a' in (f?.terminalByClient || {})) && (f?.terminalByClient?.['plat-b'] || 0) > Date.now()
        && (onlyB.terminalUntil || 0) === onlyB.terminalByClient['plat-b'],
        { both, after: onlyB?.terminalByClient, file: f?.terminalByClient, shared: f?.terminalUntil, any: onlyB?.terminalUntil });
      const off2 = await o.h.send('remoteoff');
      const offF2 = await until(() => { const c = control(main.dir); return c && c.remoteEnabled === false && Object.keys(c.terminalByClient || {}).length === 0 && c; });
      check('T #1289: Remote off ends every platform\'s Terminal access in the panel and in control.json', !!offF2 && Object.keys(off2.ownTerminalByClient || {}).length === 0,
        { file: control(main.dir)?.terminalByClient, own: off2.ownTerminalByClient }); }
    // R8 mini-round N2: the end the panel SHOWS follows the gateway once it has read the panel's write (Snapshot.controlSeq): with a
    //    ceiling of 1 h in config.json, 30 days in the panel are 1 h in the gateway - and the panel shows the 1 h, not 30 days.
    const cfgFile = join(main.dir, 'config.json'), cfg0 = readFileSync(cfgFile, 'utf8');
    writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(cfg0), terminalMaxHours: 1 }));
    try {
      await until(async () => (await o.h.send('state')).childRunning === false && 1);   // the last remoteoff's gateway is gone first
      await o.h.send('start');                                   // a new gateway reads the ceiling
      const st4 = await until(() => { const x = read(join(main.dir, 'status.json'));
        return x?.pid && alive(x.pid) && x.remoteEnabled === true && x.controlSeq >= (control(main.dir)?.seq ?? Infinity) && x; });
      if (st4) { own(st4.pid); own(st4.tunnel?.pid); }
      await o.h.send('terminal 720 harness-client');
      const cut = await until(() => { const x = read(join(main.dir, 'status.json'));
        return x?.terminalUntil > Date.now() && x.terminalUntil <= Date.now() + 3_600_000 && x.controlSeq >= (control(main.dir)?.seq ?? Infinity) && x; });
      const s4 = cut && await until(async () => { const r = await o.h.send('state'); return r.terminalUntil === cut.terminalUntil && r; });
      check('T the panel shows the gateway\'s end once the gateway has read its write: a ceiling of 1 h cuts 30 days, and the panel says 1 h',
        !!st4 && !!cut && !!s4 && s4.ownTerminalUntil > Date.now() + DAYS29, { gateway: cut?.terminalUntil, shown: s4?.terminalUntil, own: s4?.ownTerminalUntil });
    } finally { writeFileSync(cfgFile, cfg0); }
    await o.h.send('close'); await o.h.quitApp();
    const st3 = read(join(main.dir, 'status.json'));
    await until(() => !(st3?.pid && alive(st3.pid)));
  }
  if (ONLY === 'T') throw Object.assign(new Error('only T'), { done: true });
  // ---------- S: Emergency STOP still deletes every credential ----------
  {
    const o = await openPanel(main);
    // 21/11 20.4x: once red in setup at load 10-14 with no detail ({}): wait for the login to answer (a barrier, ceiling LOFT),
    // and say what was seen, so a red here names the cause instead of {}.
    const tok = o.owned ? await until(async () => ((await tokenCheck(o.base, auth.token)) === 400 ? 400 : null)) : null;
    requireCheck('S setup panel-owned gateway with a working login', o.owned && tok === 400,
      { owned: o.owned, ...o.diagnostics, statusPid: o.st?.pid ?? null, token: tok ?? (o.base ? await tokenCheck(o.base, auth.token) : 'no base') });
    const epoch = control(main.dir)?.stopEpoch;
    const r = await o.h.send('stop');
    check('S the real emergencyStop advances stopEpoch and deletes tokens.json + clients.json at once',
      control(main.dir)?.stopEpoch > epoch && !files(main.dir).tokens && !files(main.dir).clients && /Emergency STOP/.test(r.notice || ''), { notice: r.notice, credentials: files(main.dir) });
    check('S the gateway and its tunnel are gone', !!(await until(() => !alive(o.st.pid) && !alive(o.st.tunnel.pid))));
    await o.h.quitApp();
    const o2 = await openPanel(main);
    check('S after a restart the old token is dead (401)', !!o2.st && (await tokenCheck(o2.base, auth.token)) === 401);
    await o2.h.send('close'); await o2.h.quitApp(); if (o2.st) await until(() => !alive(o2.st.pid));
  }
} catch (e) { if (!e.done) check('test setup/execution', false, { error: e.stack?.split('\n').slice(0, 4).join(' | ') }); }
finally {
  runtime.close();
}
console.log(failures.length ? `DUMPET PANEL-QUIT: ${failures.length} failing checks - ${failures.join(' | ')}` :
  skips.length ? `SKIP PANEL-QUIT: ${skips.join(', ')}` :
  ONLY === 'M0' ? 'MAALT PANEL-QUIT M0 (only the measurement)' :
  ONLY === 'S' ? 'ALT BESTAAET: PANEL-QUIT S (panel readiness, working login, STOP and restart)' :
  ONLY === 'T' ? 'ALT BESTAAET: PANEL-QUIT T (Terminal off after a gateway that died, and after Remote off)' :
  `ALT BESTAAET: PANEL-QUIT (${RUNS} quits through the real panel with a ${TICK} ms tick, ${Math.floor(RUNS / 2)} of them in the forced order: every login kept; STOP still wipes; a hung or outside gateway is still stopped or switched off; no time window, ceiling ${LOFT / 1000} s)`);
process.exitCode = failures.length ? 1 : skips.length ? 77 : 0;
