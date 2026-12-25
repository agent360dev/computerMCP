// 3/12-2026: the gateway died of «setTypeOfService EINVAL» inside Node's own fetch (undici 7.x writeH1, no try/catch; on macOS
// setsockopt(IP_TOS) answers EINVAL when the peer reset the connection between connect and the first write) - and every
// connection to ChatGPT, Cursor … went with it. The guard: mcp-server/remote/tos-vaern.js (https://github.com/nodejs/undici/pull/5547).
//   A/B/D  the guard itself, on Node's REAL setTypeOfService with a stand-in handle that answers an errno: EINVAL is swallowed;
//          EPERM, a wrong argument and an EINVAL from another syscall are thrown as before; a Node without the method (22) is
//          left as it is; a successful call returns the socket and passes its argument unchanged
//   R      a REAL reproduction: a server on 127.0.0.1 (free port) that accepts and resets (test/fixtures/tos-nulstil.cjs) and a
//          real fetch against it. The preload test/fixtures/tos-sonde.mjs puts the reset between connect and the first write
//          every time (measured 3/12: 40 of 40; with the server resetting at once and no help, 51 of 300). Without the guard
//          the process dies of exactly the logged error (the control); with it the process lives
//   C      the REAL `cli.js serve --enable` (temp state, port 0, no tunnel): the guard is on at its first outgoing socket, and its
//          agents round (POST to the whiteboard service = the reset server) meets real EINVALs and lives on, /healthz answers
//   T      the same for the board adapter of project chats (tavle-mcp.js): its fetch to the board is the same plain-TCP fetch
//   S      staging-run.mjs's unchanged getJSON helper and process entry, exposed in a temp copy: guarded before fetch, survives
// Needs mcp-server/node_modules and a Node whose net.Socket has setTypeOfService (24+); run with Node 22 it runs itself again
// with /opt/homebrew/bin/node or /usr/local/bin/node (or TOS_NODE), and says UMÅLT if there is none.
//   node --no-warnings test/remote-tos-vaern.mjs
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import net from 'node:net';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { testRuntime, sleep, until } from './fixtures/bro-runtime.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..');
const VAERN = join(ROOT, 'mcp-server', 'remote', 'tos-vaern.js');
const { guardTypeOfService } = await import(pathToFileURL(VAERN).href);
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const done = () => { console.log(fails.length ? `DUMPET: ${fails.join(' ')}` : 'alle tjek bestået'); process.exit(fails.length ? 1 : 0); };
const hasTos = (node) => spawnSync(node, ['-p', "typeof require('node:net').Socket.prototype.setTypeOfService"], { encoding: 'utf8', timeout: 30_000 }).stdout?.trim() === 'function';

// ---------- a Node without setTypeOfService (22): the guard changes nothing - then the rest on a Node that has it ----------
if (typeof net.Socket.prototype.setTypeOfService !== 'function') {
  const r = guardTypeOfService();
  check(`D0 this Node (${process.version}) has no setTypeOfService: the guard says so and adds nothing`,
    r === false && !Object.hasOwn(net.Socket.prototype, 'setTypeOfService'), `guardTypeOfService() = ${r}`);
  const NODE = [process.env.TOS_NODE, '/opt/homebrew/bin/node', '/usr/local/bin/node'].find(n => n && existsSync(n) && hasTos(n));
  if (!NODE) { console.log('UMÅLT: ingen Node med setTypeOfService på denne Mac - A/B/R/C/T/S kræver Node 24+ (TOS_NODE=<sti>)'); done(); }
  if (fails.length) done();
  const again = spawnSync(NODE, ['--no-warnings', fileURLToPath(import.meta.url)], { stdio: 'inherit', env: process.env });
  process.exit(again.status ?? 1);
}
const NODE = process.execPath;
console.log(`MÅLT Node ${process.version} · undici ${process.versions.undici} · ${NODE}`);

// ---------- A/B/D: the guard on Node's real setTypeOfService, with a stand-in handle ----------
const { errno } = os.constants;
const original = net.Socket.prototype.setTypeOfService;
const standIn = (code) => { const s = new net.Socket(); s._handle = { setTypeOfService: () => -code }; return s; };
const attempt = (fn) => { try { return { value: fn() }; } catch (e) { return { error: e }; } };
const ctl = attempt(() => original.call(standIn(errno.EINVAL), 0)).error;
check('A0 control: Node\'s own setTypeOfService throws the logged error for a handle that answers EINVAL (code EINVAL, syscall setTypeOfService)',
  ctl?.code === 'EINVAL' && ctl?.syscall === 'setTypeOfService' && ctl?.errno === -errno.EINVAL, `${ctl?.message} (${ctl?.code}/${ctl?.syscall}/${ctl?.errno})`);
const on = guardTypeOfService(), installed = net.Socket.prototype.setTypeOfService;
const sA = standIn(errno.EINVAL), a = attempt(() => sA.setTypeOfService(0));
check('A1 EINVAL from setTypeOfService is swallowed: the call returns the socket, as a call that worked does',
  on === true && !a.error && a.value === sA, a.error ? `${a.error.code} ${a.error.message}` : 'returned');
check('A2 a second install wraps nothing twice', guardTypeOfService() === true && net.Socket.prototype.setTypeOfService === installed);
const sOK = new net.Socket(), passed = [];
sOK._handle = { setTypeOfService: (tos) => { passed.push(tos); return 0; } };
const success = attempt(() => sOK.setTypeOfService(32));
check('A3 a successful call returns the original socket and passes its argument (32) unchanged',
  !success.error && success.value === sOK && passed.length === 1 && passed[0] === 32,
  `returns socket ${success.value === sOK} · arguments ${JSON.stringify(passed)} · error ${success.error?.message || 'none'}`);
const b1 = attempt(() => standIn(errno.EPERM).setTypeOfService(0)).error;
check('B1 EPERM from setTypeOfService is still thrown', b1?.code === 'EPERM' && b1?.syscall === 'setTypeOfService', b1 ? `${b1.code} ${b1.message}` : 'not thrown');
const b2 = attempt(() => standIn(errno.EINVAL).setTypeOfService(256)).error;
check('B2 a wrong argument is still thrown (ERR_OUT_OF_RANGE, before the handle)', b2?.code === 'ERR_OUT_OF_RANGE', b2 ? `${b2.code}` : 'not thrown');
const other = { setTypeOfService() { throw Object.assign(new Error('setsockopt EINVAL'), { code: 'EINVAL', syscall: 'setsockopt' }); } };
guardTypeOfService(other);
const b3 = attempt(() => other.setTypeOfService(0)).error;
check('B3 an EINVAL from another syscall is still thrown', b3?.syscall === 'setsockopt', b3 ? `${b3.code}/${b3.syscall}` : 'not thrown');
const bare = {};
check('D1 an object without setTypeOfService (Node 22\'s net.Socket): the guard says false and adds nothing', guardTypeOfService(bare) === false && !('setTypeOfService' in bare));

// ---------- the real processes ----------
const run = testRuntime('tos-vaern-'), { spawn } = run;
const SONDE = join(HERE, 'fixtures', 'tos-sonde.mjs'), NULSTIL = join(HERE, 'fixtures', 'tos-nulstil.cjs');
const SIG = join(run.root, 'signal'), TRACE = join(run.root, 'trace.jsonl');
mkdirSync(SIG);
const trace = () => (existsSync(TRACE) ? readFileSync(TRACE, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const einvals = (pid) => trace().filter(x => x.pid === pid && x.ev === 'tos-error' && x.code === 'EINVAL' && x.syscall === 'setTypeOfService').length;
const firstConnect = (pid) => trace().find(x => x.pid === pid && x.ev === 'first-connect');
const ended = (c) => c.exitCode !== null || c.signalCode !== null;
const collect = (c) => { const o = { out: '', err: '' }; c.stdout?.on('data', d => { o.out += d; }); c.stderr?.on('data', d => { o.err += d; }); return o; };
const PROBE_ENV = (port) => ({ ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import ${JSON.stringify(SONDE)}`,
  TOS_TRACE: TRACE, TOS_SIGNAL_DIR: SIG, TOS_RESET_PORT: String(port) });

const server = spawn(NODE, [NULSTIL], { env: { ...process.env, TOS_SIGNAL_DIR: SIG }, stdio: ['pipe', 'pipe', 'inherit'] });
run.defer(() => { try { server.stdin.end(); } catch { /* gone */ } });
const PORT = await new Promise((resolve, reject) => { server.once('error', reject); server.stdout.once('data', d => resolve(Number(String(d).trim()))); });
if (!Number.isInteger(PORT) || PORT <= 0) { check('the reset server started', false, String(PORT)); done(); }

// R: one real fetch in its own process - first without the guard (the control), then with it
const CLIENT = `const { guardTypeOfService } = await import(${JSON.stringify(pathToFileURL(VAERN).href)});
if (process.env.TOS_GUARD === '1') guardTypeOfService();
try { const r = await fetch('http://127.0.0.1:${PORT}/api/display/agents', { method: 'POST', body: '{}', signal: AbortSignal.timeout(10000) }); console.log(JSON.stringify({ status: r.status })); }
catch (e) { console.log(JSON.stringify({ rejected: e?.cause?.code || e?.name })); }`;
const client = async (guard) => {
  const c = spawn(NODE, ['--input-type=module', '-e', CLIENT], { env: { ...PROBE_ENV(PORT), TOS_GUARD: guard ? '1' : '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const o = collect(c);
  await until(() => ended(c), 20_000);
  if (!ended(c)) await run.stop(c);
  return { pid: c.pid, code: c.exitCode, signal: c.signalCode, ...o };
};
const r0 = await client(false);
const reproduced = r0.code !== 0 && /setTypeOfService EINVAL/.test(r0.err) && /writeH1/.test(r0.err) && einvals(r0.pid) >= 1;
check(`R0 control without the guard: a real fetch (Node ${process.version}) against a server that resets between connect and write dies of «setTypeOfService EINVAL» in writeH1`,
  reproduced, `exit ${r0.code} · ${(r0.err.match(/Error: setTypeOfService[^\n]*|at writeH1[^\n]*/g) || []).join(' | ') || r0.err.slice(-200)}`);
const r1 = await client(true);
const r1json = (() => { try { return JSON.parse(r1.out.trim().split('\n').pop()); } catch { return null; } })();
check('R1 the same fetch with the guard: the real handle gave EINVAL, the process lives, and the fetch fails the ordinary way (ECONNRESET/EPIPE/UND_ERR_SOCKET)',
  r1.code === 0 && einvals(r1.pid) >= 1 && ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(r1json?.rejected),
  `exit ${r1.code} · EINVAL ${einvals(r1.pid)} · ${r1.out.trim()} ${r1.err.slice(-200)}`);

// C: the real gateway. Its whiteboard service is the reset server (a live pid, its port); the agents round posts every 0.3 s
process.env.CMCP_REMOTE_DIR = run.dirs.remote;
const { signPayload, PATHS, readJSON } = await import(pathToFileURL(join(ROOT, 'mcp-server', 'remote', 'state.js')).href);
writeFileSync(join(run.dirs.wb, 'service.json'), JSON.stringify({ pid: server.pid, port: PORT, secret: randomBytes(16).toString('hex') }), { mode: 0o600 });
const KEY = randomBytes(32);
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [run.dirs.proj], whiteboard: { controlBoard: false },
  postbud: { onDemand: false }, events: { enabled: false } }));
writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: 1, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals: {} })));
const gw = spawn(NODE, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: { ...PROBE_ENV(PORT),
  CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_AGENTS_MS: '300', CMCP_AGENTS_BEAT_MS: '300' }, stdio: ['pipe', 'ignore', 'pipe'] });
const gwOut = collect(gw);
run.defer(() => { try { gw.kill('SIGKILL'); } catch { /* gone */ } });
const st = await until(() => { const s = readJSON(PATHS.status); return (s?.pid === gw.pid && s.port) ? s : ended(gw) ? 'ended' : null; }, 60_000);
if (!st || st === 'ended') { check('C0 the gateway started', false, `exit ${gw.exitCode} · ${gwOut.err.slice(-300)}`); done(); }
const fc = await until(() => firstConnect(gw.pid), 20_000);
check('C1 the guard is on in the real serve process before its first outgoing connection', fc?.guarded === true, JSON.stringify(fc));
await until(() => einvals(gw.pid) >= 3 || ended(gw), 30_000);
const n = einvals(gw.pid);
const hz = ended(gw) ? null : await fetch(`http://127.0.0.1:${st.port}/healthz`, { signal: AbortSignal.timeout(5000) }).then(r => r.status, e => e.message);
check('C2 the real gateway meets real EINVALs from setTypeOfService (its agents POST to a whiteboard that resets) and lives on: /healthz 200',
  n >= 3 && !ended(gw) && hz === 200, `EINVAL ${n} · ${ended(gw) ? `exited ${gw.exitCode ?? gw.signalCode}: ${(gwOut.err.match(/Error: [^\n]*/g) || []).slice(-1)}` : `running · /healthz ${hz}`}`);
await run.stop(gw);

// T: the board adapter of a project chat - a real stdio MCP server; tools/list makes it fetch the board (= the reset server)
const tv = spawn(NODE, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'tavle-mcp.js'), '--actor', 'tos-vaern'], { env: PROBE_ENV(PORT), stdio: ['pipe', 'pipe', 'pipe'] });
const tvOut = collect(tv);
run.defer(() => { try { tv.kill('SIGKILL'); } catch { /* gone */ } });
const rpc = (o) => tv.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
rpc({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'tos-vaern', version: '1' } } });
await until(() => /"id":1\b/.test(tvOut.out) || ended(tv), 20_000);
rpc({ method: 'notifications/initialized' });
rpc({ id: 2, method: 'tools/list', params: {} });
await until(() => (/"id":2\b/.test(tvOut.out) && einvals(tv.pid) >= 1) || ended(tv), 20_000);
await sleep(300);
const tfc = firstConnect(tv.pid);
check('T1 the guard is on in the board adapter (tavle-mcp.js) before its first outgoing connection', tfc?.guarded === true, JSON.stringify(tfc));
check('T2 the board adapter meets a real EINVAL on its fetch to the board, answers tools/list and lives on',
  einvals(tv.pid) >= 1 && /"id":2\b/.test(tvOut.out) && !ended(tv),
  `EINVAL ${einvals(tv.pid)} · ${ended(tv) ? `exited ${tv.exitCode ?? tv.signalCode}: ${(tvOut.err.match(/Error: [^\n]*/g) || []).slice(-1)}` : 'running'}`);
await run.stop(tv);

// S: expose staging's private helper without running its full suite/probe (fixed ports and a real board release).
// Copy the guard beside it so the process uses the same relative import and startup call as staging-run.mjs.
const STAGING = join(run.root, 'staging-export.mjs');
writeFileSync(STAGING, readFileSync(join(ROOT, 'mcp-server', 'remote', 'staging-run.mjs'), 'utf8') + '\nexport { getJSON };\n');
copyFileSync(VAERN, join(run.root, 'tos-vaern.js'));
const stagingCode = `const { getJSON } = await import(${JSON.stringify(pathToFileURL(STAGING).href)});
try { console.log(JSON.stringify({ value: await getJSON('http://127.0.0.1:${PORT}/healthz', 10000) })); }
catch (e) { console.log(JSON.stringify({ rejected: e?.cause?.code || e?.name })); }`;
const staging = spawn(NODE, ['--input-type=module', '-e', stagingCode], { env: PROBE_ENV(PORT), stdio: ['ignore', 'pipe', 'pipe'] });
const stagingOut = collect(staging);
await until(() => ended(staging), 20_000);
if (!ended(staging)) await run.stop(staging);
const sfc = firstConnect(staging.pid);
const stagingJSON = (() => { try { return JSON.parse(stagingOut.out.trim().split('\n').pop()); } catch { return null; } })();
check('S1 staging-run.mjs enables the guard before getJSON makes its first outgoing connection', sfc?.guarded === true, JSON.stringify(sfc));
check('S2 staging getJSON meets a real EINVAL, rejects the fetch normally and exits successfully',
  staging.exitCode === 0 && einvals(staging.pid) >= 1 && ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(stagingJSON?.rejected),
  `exit ${staging.exitCode} · EINVAL ${einvals(staging.pid)} · ${stagingOut.out.trim()} ${stagingOut.err.slice(-200)}`);
// S3 (4/12): a lone copy of staging-run.mjs - no tos-vaern.js beside it, as a reviewed runner kept outside the checkout
//    (CMCP_STAGING_RUNNER_FROM) and the port-wait test's copy - still loads, says it runs without the guard, and exits as before.
//    It died on the import (ERR_MODULE_NOT_FOUND) in the staging of 87b58fb.
const LONE = join(run.root, 'alene'); mkdirSync(LONE, { recursive: true });
copyFileSync(join(ROOT, 'mcp-server', 'remote', 'staging-run.mjs'), join(LONE, 'staging-run.mjs'));
const lone = spawn(NODE, ['--no-warnings', join(LONE, 'staging-run.mjs')], { env: PROBE_ENV(PORT), stdio: ['ignore', 'pipe', 'pipe'] });
const loneOut = collect(lone);
await until(() => ended(lone), 20_000);
if (!ended(lone)) await run.stop(lone);
check('S3 a lone copy of staging-run.mjs (no tos-vaern.js beside it) loads, says it runs without the guard, and exits 0',
  lone.exitCode === 0 && /running without the EINVAL guard/.test(loneOut.err) && !/ERR_MODULE_NOT_FOUND/.test(loneOut.err),
  `exit ${lone.exitCode} · ${loneOut.err.slice(-200)}`);

done();
