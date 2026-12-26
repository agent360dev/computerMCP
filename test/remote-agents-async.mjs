// 30/11 (measured live: pid 79342 listened on 127.0.0.1:47321 and answered nothing - /healthz silent 3 of 3, the public address 502,
// the panel «starting»; 1344 of 1760 main-thread samples in SyncProcessRunner::Spawn): the gateway read Claude Code's list of
// sessions with a SYNCHRONOUS `claude agents --json` (15-s timeout) from its timers, and under load one read took 24.6 s.
// This test runs the REAL gateway (cli.js serve --enable, test mode, port 0, its own temporary folders) with a scripted `claude`.
//   A  `claude agents` sleeps 20 s on every read: /healthz and /mcp answer within 1.5 s while it sleeps - at least 80 % of the
//      probes and never two slow ones in a row (red on e1c4da3: the event loop stood still 15 s at a time). A plain node HTTP
//      server is probed beside it: on a loaded Mac any process can stall now and then, and the control shows how often.
//   B  `claude agents` never answers (the list is unknown): nothing acts on it - no postbud start, no adoption of a resumed
//      session, no `claude stop`/`--bg` - with a positive control: the same queue with a list that answers does start the
//      postbud and adopt the session.
//      B6 (R18 2a): a gateway that exits by itself leaves no `claude agents` read running (it went on with ppid 1).
//   D  the gateway's own postbud guard (R18 4a): right after a start, until a list read after it exists, no second start - while
//      the list wakeNeeded reads still asks for one (red with the guard removed; the old code was held up by its blocking read).
//   C  bridge.js's reader in this process: an unknown or stale list is null at once (never a wait), ONE `claude agents` at a time,
//      and a stop is judged on a list read AFTER the stop - a list from before the session started never lets a running session
//      count as stopped; an unknown list stops nothing. C8 (R18 3b): a call takes a read that began just before it. C9 (R18 3a):
//      bridge_status and bridge_delivery read no list when the queue has no open delivery. C10 (R18 5): `postbud stop` with a list
//      that cannot be read says so and exits non-zero, never «0 left».
// Needs mcp-server/node_modules.   node --no-warnings test/remote-agents-async.mjs
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime, until, sleep } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..');
const run = testRuntime('agents-async-'), { spawn } = run;
const REMOTE_DIR = run.dirs.remote, BIN = run.dirs.bin, F = join(run.root, 'fake');
mkdirSync(F);
const { signPayload, PATHS, readJSON, remoteStopEpoch } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l.split(' ')[0]); };

// The scripted Claude Code: `agents` logs its start and end and does what <fake>/mode says (sleepN, hang, fast); every other call
// is logged in calls.log - that log is what «acted» means here. `exec sleep` for a hang: the reader's kill reaches the sleep itself.
const CLAUDE = join(BIN, 'claude'), LOG = join(F, 'agents.log'), CALLS = join(F, 'calls.log'), LIVE = join(F, 'live.json'), MODE = join(F, 'mode');
writeFileSync(CLAUDE, `#!/bin/sh
D=${JSON.stringify(F)}
if [ "$1" = agents ]; then
  echo "start $$" >> "$D/agents.log"
  m=$(cat "$D/mode" 2>/dev/null)
  case "$m" in
    hang) exec sleep 600 ;;
    fail) exit 1 ;;
    sleep*) sleep "\${m#sleep}" ;;
  esac
  cat "$D/live.json"
  echo "end $$" >> "$D/agents.log"
  exit 0
fi
echo "$*" >> "$D/calls.log"
if [ "$1" = stop ]; then [ -f "$D/live-after-stop.json" ] && cp "$D/live-after-stop.json" "$D/live.json"; exit 0; fi
echo "[]"
`, { mode: 0o755 });
const mode = (m) => writeFileSync(MODE, m);
const live = (v) => writeFileSync(LIVE, JSON.stringify(v));
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);
const asleep = () => { const l = lines(LOG); return l.filter(x => x.startsWith('start')).length > l.filter(x => x.startsWith('end')).length; };
live([]); mode('fast');

const KEY = randomBytes(32);
let seq = 1;
const control = (terminalUntil) => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil, stopEpoch: remoteStopEpoch(), revokedClients: [], approvals: {} })));
const STARTS = join(F, 'starts.txt'), STUB = join(BIN, 'postbud-start');
writeFileSync(STUB, `#!/bin/sh\necho started >> ${JSON.stringify(STARTS)}\necho "postbud started in ${F} - it checked the queue (stub)"\n`, { mode: 0o755 });
async function gateway(config, env = {}) {
  writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [REMOTE_DIR], whiteboard: { controlBoard: false }, ...config }));
  rmSync(PATHS.status, { force: true });
  const gw = spawn(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR,
    CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATUS_IKON: '0', CMCP_CLAUDE_BIN: CLAUDE,
    CMCP_TEST_POSTBUD_CMD: STUB, CMCP_POSTBUD_CHECK_MS: '400', ...env }, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; gw.stderr.on('data', d => { err += d; });
  // a loaded Mac took ~28 s to a status (remote-postbud-ondemand); the first cleanup may wait 15 s for the list here
  const st = await until(() => { if (gw.exitCode !== null) throw new Error(`gateway exited ${gw.exitCode}: ${err.slice(-300)}`); const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.port ? s : null; }, 120_000);
  if (!st) throw new Error(`gateway did not start: ${err.slice(-300)}`);
  return { gw, base: `http://127.0.0.1:${st.port}`, err: () => err };
}
const timed = async (url, opts = {}) => {
  const t = Date.now();
  try { const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(4000) }); await r.text(); return { ms: Date.now() - t, status: r.status }; }
  catch { return { ms: null, status: null }; }
};
const SID_X = 'a1a1a1a1-aaaa-4bbb-8ccc-0000000000a1', SID_R = 'b2b2b2b2-aaaa-4bbb-8ccc-0000000000b2', SID_S = 'c3c3c3c3-aaaa-4bbb-8ccc-0000000000c3';
const R_CWD = join(run.root, 'r-folder'); mkdirSync(R_CWD);

let gwA = null, gwB = null, gwD = null, ctl = null;
const aliveP = (p) => { try { process.kill(p, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
try {
  // the queue: X is closed and has an approved instruction waiting (the lifecycle sweep and the postbud on demand read the list
  // for it); R was continued in the background by an older postbud (resumed_at) - adopted only when Claude lists it
  { const b = new Bridge();
    try {
      b.register({ agent: 'claude', sessionId: SID_X, label: 'lukket chat', waitMinutes: 0 });
      b.send({ sessionId: SID_X, instruction: 'Ordre til en lukket chat.', repeat: true });
      b.register({ agent: 'claude', sessionId: SID_R, label: 'genoptaget chat', cwd: R_CWD, waitMinutes: 0 });
      b.markResumed(SID_R);
    } finally { b.close(); } }

  // ---------- A: every `claude agents` sleeps 20 s ----------
  mode('sleep20'); control(0);
  gwA = await gateway({ postbud: { onDemand: false } }, { CMCP_AGENTS_REFRESH_MS: '1000' });
  ctl = spawn(process.execPath, ['-e', "require('http').createServer((q, s) => s.end('ok')).listen(0, '127.0.0.1', function () { console.log(this.address().port); })"], { stdio: ['ignore', 'pipe', 'ignore'] });
  const ctlPort = await new Promise((res, rej) => { ctl.stdout.once('data', d => res(Number(String(d).trim()))); ctl.once('exit', () => rej(new Error('control server exited'))); });
  const probes = [];
  const endA = Date.now() + 35_000;
  while (Date.now() < endA) {
    const before = asleep();
    const h = await timed(`${gwA.base}/healthz`);
    const m = await timed(`${gwA.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const c = await timed(`http://127.0.0.1:${ctlPort}/`);
    probes.push({ h, m, c, asleep: before && asleep() });
    await sleep(1000);
  }
  const during = probes.filter(p => p.asleep), isSlow = (x) => x.ms == null || x.ms >= 1500;
  const slow = during.filter(p => isSlow(p.h) || isSlow(p.m)), ctlSlow = probes.filter(p => isSlow(p.c)).length;
  const inRow = during.some((p, i) => i > 0 && (isSlow(p.h) || isSlow(p.m)) && (isSlow(during[i - 1].h) || isSlow(during[i - 1].m)));
  const show = (ps) => ps.slice(0, 14).map(p => `${p.h.ms ?? 'none'}/${p.m.ms ?? 'none'}/${p.c.ms ?? 'none'}${p.asleep ? 'z' : ''}`).join(' ');
  check('A0 the scripted `claude agents` was asleep (a read started, not ended) during at least 10 probes over 35 s',
    during.length >= 10, `${during.length} of ${probes.length} probes · ${lines(LOG).filter(x => x.startsWith('start')).length} reads started`);
  check('A1 while `claude agents` sleeps, /healthz and /mcp answer within 1.5 s in at least 80 % of the probes and never twice slow in a row (healthz/mcp/control ms, z = during a sleeping read)',
    during.length >= 10 && slow.length <= Math.floor(during.length / 5) && !inRow, `${slow.length} slow of ${during.length}${inRow ? ', two in a row' : ''} · the control server was slow ${ctlSlow} of ${probes.length} · ${show(slow.length ? slow : during)}`);
  check('A2 /mcp is answered (401 without a token) every time', probes.every(p => p.m.status === 401), [...new Set(probes.map(p => p.m.status))].join(','));
  await run.stop(gwA.gw); gwA = null; await run.stop(ctl); ctl = null;

  // ---------- B: `claude agents` never answers - the list is unknown ----------
  mode('hang'); rmSync(CALLS, { force: true }); rmSync(STARTS, { force: true }); control(Date.now() + 3600_000);
  live([{ pid: 4242, sessionId: SID_R, name: 'genoptaget', kind: 'background', status: 'idle', cwd: R_CWD }]);   // only seen once agents answers
  const readsB0 = lines(LOG).filter(x => x.startsWith('start')).length, logB0 = lines(LOG).length;
  // a read that hangs is killed after 20 s here: one is always running, also when the gateway exits (B6)
  gwB = await gateway({ postbud: { onDemand: true } }, { CMCP_AGENTS_TIMEOUT_MS: '20000', CMCP_AGENTS_REFRESH_MS: '1000' });
  const hB = await timed(`${gwB.base}/healthz`);
  await sleep(12_000);
  const ownedB = (() => { const b = new Bridge(); try { return b.ownedBackground(); } finally { b.close(); } })();
  const readsB = lines(LOG).filter(x => x.startsWith('start')).length - readsB0;
  check('B0 the list stayed unknown: `claude agents` was asked and never answered', readsB >= 1 && !lines(LOG).slice(logB0).some(x => x.startsWith('end')), `${readsB} reads`);
  check('B1 unknown list: the gateway answers /healthz at once', hB.ms != null && hB.ms < 1500, `${hB.ms} ms`);
  check('B2 unknown list: NO postbud start for the waiting instruction (postbud on demand, Terminal on, 30 rounds of 0.4 s)', !existsSync(STARTS), lines(STARTS).join(','));
  check('B3 unknown list: the resumed session is NOT adopted and nothing is owned', ownedB.length === 0, JSON.stringify(ownedB).slice(0, 200));
  check('B4 unknown list: no `claude` call that acts (stop, --bg, --resume)', !lines(CALLS).some(l => /^(stop|--bg|--resume)\b/.test(l)), lines(CALLS).slice(0, 5).join(' | '));
  // R18 2a: the gateway closes by itself (SIGTERM to its pid only, as the panel does) - its read in flight must not live on
  const pidsB = () => lines(LOG).slice(logB0).filter(x => x.startsWith('start')).map(x => Number(x.split(' ')[1])).filter(Boolean);
  const runningB = pidsB().filter(aliveP);
  process.kill(gwB.gw.pid, 'SIGTERM');
  const exitedB = await until(() => gwB.gw.exitCode !== null || gwB.gw.signalCode !== null, 60_000);
  await sleep(1000);
  const leftB = pidsB().filter(aliveP);
  check('B6 (R18 2a) the gateway exits by itself and leaves no `claude agents` read running', !!exitedB && runningB.length >= 1 && leftB.length === 0,
    `running before the close: ${runningB.join(',') || 'none'} · still running after the exit: ${leftB.join(',') || 'none'}`);
  for (const p of leftB) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }   // the gateway's own (ours) left behind
  try { await run.stop(gwB.gw); } catch { /* its group is gone with it (EPERM after its leader exited) */ }
  gwB = null;

  // the positive control: the same queue, a list that answers at once - the same gateway acts
  mode('fast'); control(Date.now() + 3600_000);
  gwB = await gateway({ postbud: { onDemand: true } }, { CMCP_AGENTS_REFRESH_MS: '1000' });
  const acted = await until(() => existsSync(STARTS) && lines(CALLS).some(l => l.startsWith(`stop ${SID_R}`)), 30_000);
  check('B5 control: with a list that answers, the same queue gets its postbud started on demand AND the resumed session adopted (its first cleanup stops it)',
    !!acted, `starts ${lines(STARTS).length} · calls ${lines(CALLS).slice(0, 4).join(' | ')}`);
  await run.stop(gwB.gw); gwB = null;

  // ---------- D: the gateway's own postbud guard (R18 4a) ----------
  // The stub start makes every later `claude agents` take 8 s. Right after the start, the only list is from BEFORE it: it lists no
  // postbud, and wakeNeeded (which takes any list read within 30 s) still asks for one. Only the guard - a list read after the
  // last launch settled - holds a second start back. Test clock 0.01: the gateway may try again 0.9 s after a start.
  const STARTS_D = join(F, 'starts-d.txt'), STUB_D = join(BIN, 'postbud-start-d');
  writeFileSync(STUB_D, `#!/bin/sh\necho started >> ${JSON.stringify(STARTS_D)}\necho sleep8 > ${JSON.stringify(MODE)}\necho "postbud started in ${F} - it checked the queue (stub)"\n`, { mode: 0o755 });
  mode('fast'); live([]); control(Date.now() + 3600_000);
  gwD = await gateway({ postbud: { onDemand: true } }, { CMCP_TEST_POSTBUD_CMD: STUB_D, CMCP_TEST_POSTBUD_SCALE: '0.01', CMCP_POSTBUD_CHECK_MS: '200', CMCP_AGENTS_REFRESH_MS: '1000' });
  const firstD = await until(() => lines(STARTS_D).length >= 1, 30_000);
  await sleep(6000);
  const nD = lines(STARTS_D).length;
  check('D1 (R18 4a) right after a postbud start, the gateway starts NO second one until a list read after it exists (6 s, a try every 0.2 s)',
    !!firstD && nD === 1, `${nD} start(s) in the 6 s after the first`);
  const secondD = await until(() => lines(STARTS_D).length >= 2, 30_000);
  check('D2 control: once a list read after the start exists (and lists no postbud), the gateway starts again - the hold was the guard',
    !!secondD, `${lines(STARTS_D).length} start(s)`);
  mode('fast'); await run.stop(gwD.gw); gwD = null;

  // ---------- C: the reader in this process ----------
  // generous waits: on a loaded Mac a two-second script can take many seconds (measured 30/11: >8 s at load ~65)
  Object.assign(process.env, { CMCP_AGENTS_FRESH_MS: '3000', CMCP_AGENTS_TIMEOUT_MS: '20000', CMCP_AGENTS_REFRESH_MS: '60000' });
  const B = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
  const P = await import(join(ROOT, 'mcp-server', 'remote', 'postbud.js'));
  live([]); mode('sleep2'); rmSync(CALLS, { force: true });
  const log0 = lines(LOG).length;
  B.startAgentsReader?.();
  const t0 = Date.now(), v0 = B.liveClaudeSessions({ fresh: true }), dt0 = Date.now() - t0;
  for (let i = 0; i < 50; i++) B.liveClaudeSessions({ fresh: true });
  check('C1 nothing read yet: a fresh call returns null (unknown) at once - it never waits for `claude agents`', v0 === null && dt0 < 100, `${JSON.stringify(v0)} in ${dt0} ms`);
  const v1 = await B.freshClaudeSessions?.({ waitMs: 45_000 });
  const own = lines(LOG).slice(log0);
  let open = 0, most = 0; for (const l of own) { open += l.startsWith('start') ? 1 : -1; most = Math.max(most, open); }
  check('C2 a fresh list arrives without blocking, and 51 calls during a read started ONE `claude agents` at a time', Array.isArray(v1) && most === 1,
    `${JSON.stringify(v1)} · at most ${most} at once · ${own.length} log lines`);
  check('C3 ...and now a fresh call has it', Array.isArray(B.liveClaudeSessions({ fresh: true })));
  mode('hang'); await sleep(3500);
  check('C4 a list older than its freshness (3 s here, 30 s live) while `claude agents` hangs is unknown: null, at once', B.liveClaudeSessions({ fresh: true }) === null);
  mode('fast');
  check('C5 ...and the hung read is killed after its timeout (20 s here, 60 s live) and the next read answers', Array.isArray(await B.freshClaudeSessions?.({ waitMs: 45_000 })));
  // the session S starts AFTER the newest list was read: a stop judged on that older list would call it «gone» and forget it
  live([{ pid: 0, sessionId: SID_S, name: 'genoptaget-s', kind: 'background', status: 'idle' }]);
  writeFileSync(join(F, 'live-after-stop.json'), '[]');
  let stopErr = null; try { await P.stopPostbud({ sessionId: SID_S, kind: 'resume', claude: CLAUDE }, { waitMs: 30_000 }); } catch (e) { stopErr = e.message; }
  check('C6 a session that started after the last list is really stopped - `claude stop` was called, and the stop verified on a list read after it',
    lines(CALLS).some(l => l === `stop ${SID_S}`) && !stopErr, `${lines(CALLS).join(' | ')} · ${stopErr || 'verified'}`);
  // unknown during a stop: nothing is stopped and nothing is called «stopped»
  live([{ pid: 0, sessionId: SID_S, name: 'genoptaget-s', kind: 'background', status: 'idle' }]); rmSync(CALLS, { force: true });
  mode('hang');
  let unknownErr = null; try { await P.stopPostbud({ sessionId: SID_S, kind: 'resume', claude: CLAUDE }, { waitMs: 1500 }); } catch (e) { unknownErr = e.message; }
  check('C7 unknown list during a stop: it throws «cannot verify» (the owner keeps it) and calls no `claude stop`',
    /cannot verify/.test(unknownErr || '') && !lines(CALLS).some(l => l.startsWith('stop')), `${unknownErr} · ${lines(CALLS).join(' | ')}`);
  mode('fast'); await B.freshClaudeSessions?.({ waitMs: 45_000 });   // the hung read is killed before C8

  // C8 (R18 3b): reads take 9 s; a tool call 1 s into one takes it - the old synchronous read answered in 9 s too.
  // First no read may run: the read a returned list asks for (over 1 s old) is a fast one, done before the reads turn slow.
  await B.freshClaudeSessions?.({ since: Date.now(), waitMs: 45_000 }); await sleep(2500);
  mode('sleep9'); await sleep(6000);                                   // the newest list is older than the 5-s slack
  const log8 = lines(LOG).length;
  void B.liveClaudeSessions({ fresh: true });                          // a timer starts a read
  await sleep(1000);
  const t8 = Date.now(), v8 = await B.freshClaudeSessions?.(), dt8 = Date.now() - t8;
  check('C8 (R18 3b) a call 1 s into a 9-s read takes that read: a list after about 8 s, not «not known» after 15 s', Array.isArray(v8) && dt8 < 14_500,
    `${JSON.stringify(v8)} after ${dt8} ms · reads since: ${lines(LOG).slice(log8).join(', ')}`);

  // C9 (R18 3a): bridge_status and bridge_delivery through RemoteTools.call, on a queue of their own
  const { RemoteTools } = await import(join(ROOT, 'mcp-server', 'remote', 'tools.js'));
  const QD = join(run.root, 'queue-c9'); mkdirSync(QD);
  const qb = new Bridge(QD);
  const tools = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, terminalOnFor() { return true; }, terminalUntilFor() { return 0; } },
    projects: { roots: [QD] }, jobs: null, status: { activity() {}, error() {}, set() {}, flush() {} }, computer: null, whiteboard: null, version: 'test', postbud: { onDemand: false } });
  tools.bridge = () => qb;
  const AUTH = { clientId: 'agents-async-test', scopes: ['read', 'execute'], extra: { clientName: 'ChatGPT' } };
  const SID_Q = 'd4d4d4d4-aaaa-4bbb-8ccc-0000000000d4';
  qb.register({ agent: 'claude', sessionId: SID_Q, label: 'kø-chat', waitMinutes: 0 });
  const dq = qb.send({ sessionId: SID_Q, instruction: 'Ordre (afvist).', repeat: true }); qb.fail(dq.id, 'test: not open any more');
  mode('sleep2'); await B.freshClaudeSessions?.({ since: Date.now(), waitMs: 60_000 }); await sleep(10_000);   // no read runs, the newest list is 10 s old
  const reads = () => lines(LOG).filter(x => x.startsWith('start')).length;
  const callTimed = async (name, args) => { const n = reads(), t = Date.now(); const r = await tools.call(name, args, AUTH); const ms = Date.now() - t; await sleep(500); return { ms, read: reads() - n, err: !!r.isError, text: (r.content || []).map(c => c.text || '').join('').slice(0, 120) }; };
  const st9 = await callTimed('bridge_status', {}), dl9 = await callTimed('bridge_delivery', { delivery_id: dq.id });
  check('C9 (R18 3a) no open delivery: bridge_status and bridge_delivery read no list and answer at once', st9.read === 0 && dl9.read === 0 && st9.ms < 1000 && dl9.ms < 1000 && !st9.err && !dl9.err,
    `status ${st9.ms} ms, ${st9.read} read(s) · delivery ${dl9.ms} ms, ${dl9.read} read(s)`);
  qb.send({ sessionId: SID_Q, instruction: 'Ordre (venter).', repeat: true });
  const st9b = await callTimed('bridge_status', {});
  check('C9 control: with an instruction waiting, bridge_status does read the list before it answers', st9b.read >= 1 && !st9b.err, `${st9b.ms} ms, ${st9b.read} read(s)`);
  qb.close();

  // C10 (R18 5): `cli.js bridge postbud stop` while Claude Code's list cannot be read - and the control with a list that answers
  const QD2 = join(run.root, 'queue-c10'); mkdirSync(QD2);
  const { spawnSync } = await import('node:child_process');
  const stopCli = () => spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', 'postbud', 'stop'],
    { env: { ...process.env, CMCP_REMOTE_DIR: QD2, CMCP_CLAUDE_BIN: CLAUDE }, encoding: 'utf8', timeout: 90_000 });
  mode('fail'); const c10 = stopCli();
  check('C10 (R18 5) `postbud stop` with a list that cannot be read: says so, confirms nothing, exits non-zero - never «0 left»',
    c10.status !== 0 && /could not be read/.test(c10.stdout) && !/0 left/.test(c10.stdout), `exit ${c10.status} · ${String(c10.stdout).trim().slice(0, 200)}`);
  mode('fast'); live([]); const c10b = stopCli();
  check('C10 control: with a list that answers and no postbud, it says «0 left» and exits 0', c10b.status === 0 && /postbud stopped \(0 left\)/.test(c10b.stdout), `exit ${c10b.status} · ${String(c10b.stdout).trim().slice(0, 200)}`);
  await B.freshClaudeSessions?.({ since: Date.now(), waitMs: 45_000 }); await sleep(3000);   // nothing of ours runs when this process ends
  // R18b: two source contracts (the behaviour is a 5 s window and a failed start - a contract keeps them from sliding back)
  const TOOLS = readFileSync(join(ROOT, 'mcp-server', 'remote', 'tools.js'), 'utf8'), GW = readFileSync(join(ROOT, 'mcp-server', 'remote', 'gateway.js'), 'utf8');
  const ov = TOOLS.slice(TOOLS.indexOf('async bridge_open_visible('), TOOLS.indexOf('claimOpen(', TOOLS.indexOf('async bridge_open_visible(')));
  check('E1 (R18b) bridge_open_visible decides «already open?» only on a list read after the call (since: Date.now())', /freshClaudeSessions\(\{ since: Date\.now\(\) \}\)/.test(ov) && !/freshClaudeSessions\(\)/.test(ov), ov.slice(0, 120));
  check('E2 (R18b) the reader is stopped on exit from the moment it starts, also if serve() fails before it listens', /startAgentsReader\(\);\s*\n\s*process\.once\('exit', stopAgentsReader\)/.test(GW));
} catch (e) { check('no exception', false, e.stack); }
finally { if (gwA) await run.stop(gwA.gw); if (gwB) await run.stop(gwB.gw); if (gwD) await run.stop(gwD.gw); if (ctl) await run.stop(ctl); run.close(); }
console.log(`\n${fails.length ? `DUMPET ${fails.length}: ${fails.join(' ')}` : 'ALLE OK'} (remote-agents-async: the gateway answers while claude agents is slow; unknown = do not act)`);
process.exit(fails.length ? 1 : 0);
