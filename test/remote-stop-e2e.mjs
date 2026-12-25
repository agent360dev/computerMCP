// ONE real-process proof: Swift button -> control + signals -> real loopback MCP
// gateway -> OAuth, job process group, SQLite queue/hooks and on-demand postbud.
// Run: node --no-warnings test/remote-stop-e2e.mjs
// Optional --scenario stop|close|cli|cli-zombie|panel isolates a mutation. Exit 1 = DUMP; 77 = SKIP.
// cli-zombie (C + K1, #722): the cli scenario with the dead postbud listing measured 13/11 (fdda7c5b, "blocked", no pid) in
// the postbud folder, bound to this queue, and `claude stop` failing on it - STOP must still stop everything.
// Never replace a denied socket/process probe with a stub. ps is supplementary;
// real kill(-pgid, 0) and kill(childPid, 0) must prove the fixture processes gone.
// 21/11 (prøver uden tidsloft): no fixed time window decides a result. Waits are for the gateway's and the panel's own signals
// (status file with the right pid, exit, the panel's reference checks on its own clock - harness `stopwatch`), with a
// ceiling of LOFT (TIDSLOFT_MS, at least 90 s, default 120 s) that only ends a wait that would never end. Where the test
// forces an order (a process holds the queue's lock across the STOP), the holder holds until the test releases it, not for
// a number of seconds. Under load a run gets slower, never red.
// 25/11 (tilstand-isoleret): en reserve, hvis en start nogensinde glemmer sin egen CMCP_STATE_DIR
import './egen-tilstand.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'mcp-server/remote/cli.js');
const HOOK = join(ROOT, 'mcp-server/remote/bridge-hook.js');
const T = mkdtempSync('/tmp/remote-stop-e2e-');
const fixture = dir => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'stop-e2e-fixture'), 'isolated test\n'); };
fixture(T);
const json = (p, v) => writeFileSync(p, JSON.stringify(v));
const read = (p, fallback = null) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fallback; } };
const lines = p => existsSync(p) ? readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
const pause = ms => new Promise(r => setTimeout(r, ms));
const LOFT = Math.max(90_000, Number(process.env.TIDSLOFT_MS) || 120_000);   // an emergency stop only, never a window
const until = async (fn, ms = LOFT) => {
  const end = Date.now() + ms;
  do { const v = await fn(); if (v) return v; await pause(80); } while (Date.now() < end);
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
const groupAlive = pgid => {
  if (!(pgid > 1)) throw new Error(`invalid process group ${pgid}`);
  try { process.kill(-pgid, 0); return true; }
  catch (e) { if (e.code === 'ESRCH') return false; throw e; }
};
// 0.5.5 (staging 1/12 13.5x at load 44-60: «close setup/execution blocked or failed {"error":"kill EPERM"}»): macOS answers EPERM, not
// ESRCH, while a group holds only ended processes nobody has reaped yet (test/fixtures/remote-koe-http.mjs, measured 27/11 at load 40-74).
// The wait for «the group is gone» takes that as «not gone yet» and goes on until kill(2) itself says ESRCH - gone is still proven by
// the real probe; only the throw that ended the whole scenario is gone. (groupAlive, for the setup's «the job runs», is unchanged.)
const groupGone = pgid => {
  if (!(pgid > 1)) throw new Error(`invalid process group ${pgid}`);
  try { process.kill(-pgid, 0); return false; }
  catch (e) { if (e.code === 'ESRCH') return true; if (e.code === 'EPERM') return false; throw e; }
};
const txt = result => (result.content || []).map(c => c.text || '').join('\n');
// Running = a live process that is not a zombie: a member of the group, or one of the given PIDs (needs ps).
const running = (pgid, ...pids) => canPs ? processes().some(p => !/Z/.test(p.stat) && (p.pgid === pgid || p.pid === pgid || pids.includes(p.pid)))
  : alive(pgid) || pids.some(alive);
const sq = s => `'${String(s).replaceAll("'", "'\\''")}'`;
const isolation = join(ROOT, 'test/remote-stop-isolation.cjs');
const harness = join(T, 'panel-stop');
const children = [], clients = [], queues = [], groups = new Set(), tunnelPids = new Set();
let canPs = false;

// Explicit env, not the owner's CMCP_*, NODE_OPTIONS, proxies, Claude settings,
// plugin paths, credentials or session markers. HOME itself is never changed.
function environment(dir) {
  const home = join(dir, 'home'), bin = join(dir, 'bin');
  for (const p of [home, bin, join(dir, 'claude'), join(dir, 'codex')]) mkdirSync(p, { recursive: true });
  return {
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    TMPDIR: dir, LANG: 'en_US.UTF-8', ZDOTDIR: home,
    STOP_E2E_ROOT: dir, NODE_OPTIONS: `--require ${JSON.stringify(isolation)}`,
    CMCP_REMOTE_DIR: dir, CMCP_STATE_DIR: join(dir, 'state'), CMCP_REMOTE_TEST: '1',
    CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'),
    CMCP_CLAUDE_PROJECTS: join(dir, 'claude'), CMCP_CODEX_SESSIONS: join(dir, 'codex'),
    CMCP_CLAUDE_SETTINGS: join(home, 'settings.json'), CMCP_POSTBUD_DIR: join(dir, 'postbud'),
    CMCP_CLAUDE_BIN: join(bin, 'claude'), CMCP_CLOUDFLARED: join(bin, 'cloudflared'),
    CMCP_WHITEBOARD_DIR: join(dir, 'unused-board'), CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0',
    CMCP_TEST_POSTBUD_REAL: '1', CMCP_POSTBUD_CHECK_MS: '250', CLAUDE_CODE_ENTRYPOINT: 'cli',
  };
}
// The test's own Bridge uses explicit per-scenario dirs. Isolate any fallback
// path before importing application modules; children get their own root.
Object.assign(process.env, environment(T));
createRequire(import.meta.url)(isolation);
const { Bridge } = await import('../mcp-server/remote/bridge.js');
const { signPayload } = await import('../mcp-server/remote/state.js');
const sdk = p => import(join(ROOT, 'mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm', p));
const { Client } = await sdk('client/index.js');
const { StreamableHTTPClientTransport } = await sdk('client/streamableHttp.js');

function processes() {
  // A real system process table, filtered by the known pgid. A denied ps is an
  // error, NEVER an empty process table. Include zombies in the strict check.
  return execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,pgid=,stat='], { encoding: 'utf8', timeout: 30_000 })
    .trim().split('\n').filter(Boolean).map(l => {
      const [pid, ppid, pgid, stat] = l.trim().split(/\s+/);
      return { pid: +pid, ppid: +ppid, pgid: +pgid, stat };
    });
}
async function request(base, path, init = {}) {
  const r = await fetch(base + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  const body = await r.text();
  return { status: r.status, body, json: () => JSON.parse(body) };
}
const ZOMBIE = { id: 'fdda7c5b', kind: 'background', startedAt: 1794487303453, sessionId: 'fdda7c5b-5b71-4d93-a74d-edbc343dac68', name: 'computer-mcp-postbud', state: 'blocked' };
function makeStubs(dir, { zombie = false } = {}) {
  const calls = join(dir, 'claude-calls.jsonl'), live = join(dir, 'live.json');
  const others = [
    { sessionId: '11111111-1111-4111-8111-111111111111', name: 'ordinary-test-chat', cwd: join(dir, 'postbud/work') },
    { sessionId: '22222222-2222-4222-8222-222222222222', name: 'computer-mcp-postbud', cwd: join(dir, 'elsewhere') },
    // the measured dead listing, in the postbud folder whose mod is bound to this queue (as live): the gateway adopts it
    ...(zombie ? [{ ...ZOMBIE, cwd: join(dir, 'postbud/work') }] : []),
  ];
  json(live, others);
  if (zombie) { mkdirSync(join(dir, 'postbud/mod'), { recursive: true }); json(join(dir, 'postbud/mod/local.json'), { postbud: true, postbudCwd: join(dir, 'postbud/work'), remoteDir: dir }); }
  // C + K1 (#722): a start counts only once the NEW postbud has checked the queue, so the stand-in postbud does what a real
  // postbud's mod does first - the real hook's postbud-poll, with this fixture's queue (cli.js strips CMCP_* from it)
  writeFileSync(join(dir, 'bin/claude'), `#!${process.execPath}
const fs = require('node:fs'), a = process.argv.slice(2);
const file = ${JSON.stringify(live)}, log = ${JSON.stringify(calls)};
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
if (a[0] === 'agents') { console.log(JSON.stringify(read())); process.exit(0); }
fs.appendFileSync(log, JSON.stringify(a) + '\\n');
if (a.includes('--bg')) {
  const sessionId = a[a.indexOf('--session-id') + 1];
  if (!a.includes('--session-id') || !/^[0-9a-f-]{36}$/.test(sessionId)) process.exit(2);
  fs.writeFileSync(file, JSON.stringify([...read(), { sessionId, name: a[a.indexOf('-n') + 1], cwd: process.cwd() }]));
  fs.writeFileSync(${JSON.stringify(join(dir, 'postbud-session'))}, sessionId);
  require('node:child_process').spawnSync(process.execPath, ['--no-warnings', ${JSON.stringify(HOOK)}, 'postbud-poll'], { env: ${JSON.stringify(environment(dir))}, stdio: 'ignore', timeout: 10000 });
  console.log('stub background session started');
} else if (a[0] === 'stop') {
  if (a[1] === ${JSON.stringify(ZOMBIE.sessionId)} || a[1] === ${JSON.stringify(ZOMBIE.id)}) { process.stderr.write("couldn't confirm " + a[1] + " was stopped \\u2014 the background service may be restarting\\n"); process.exit(1); }
  fs.writeFileSync(file, JSON.stringify(read().filter(s => s.sessionId !== a[1])));
} else process.exit(2);
`, { mode: 0o755 });
  writeFileSync(join(dir, 'bin/cloudflared'), `#!${process.execPath}
require('node:fs').appendFileSync(${JSON.stringify(join(dir, 'tunnel-pids.jsonl'))}, JSON.stringify(process.pid) + '\\n');
console.error('INF | https://stop-e2e-fixture.trycloudflare.com |');
console.error('INF Registered tunnel connection');
setInterval(() => {}, 1000);
`, { mode: 0o755 });
  return { calls, live, others };
}
async function start(ctx, enable = true) {
  ctx.key = randomBytes(32); // same in-memory-only, stdin key handoff as startGateway()
  ctx.payload = { v: 1, seq: (ctx.payload?.seq || 0) + 1, stopEpoch: ctx.epoch,
    remoteEnabled: enable, terminalUntil: 0, approvals: {}, revokedClients: [] };
  ctx.write = patch => {
    Object.assign(ctx.payload, patch, { seq: ctx.payload.seq + 1 });
    const p = join(ctx.dir, 'control.json');
    json(p, signPayload(ctx.key, ctx.payload));
  };
  // A restart with no new yes leaves the STOP control file byte-for-byte intact.
  if (enable) ctx.write({});
  const p = spawn(process.execPath, ['--no-warnings', CLI, 'serve', '--control-stdin'], {
    env: ctx.env, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const g = { p, output: '', base: null };
  children.push(g);
  p.on('error', e => { g.output += String(e); });
  p.stdout.on('data', d => { g.output += d; }); p.stderr.on('data', d => { g.output += d; });
  p.stdin.on('error', () => {}); p.stdin.write(ctx.key.toString('hex') + '\n');
  const st = await until(() => {
    const s = read(join(ctx.dir, 'status.json'));
    if (s?.pid === p.pid && s.port && s.mcpUrl && s.tunnel?.pid && s.remoteEnabled === enable) return s;
    if (exited(p)) throw new Error(`real gateway startup failed: ${g.output.trim()}`);
  });
  requireCheck(`${ctx.how} setup real gateway`, !!st, { output: st ? undefined : g.output });
  g.base = `http://127.0.0.1:${st.port}`;
  g.tunnelPid = st.tunnel.pid; tunnelPids.add(g.tunnelPid);
  requireCheck(`${ctx.how} setup tunnel stub alive`, alive(g.tunnelPid) && lines(join(ctx.dir, 'tunnel-pids.jsonl')).includes(g.tunnelPid), { pid: g.tunnelPid });
  return g;
}
async function login(ctx, g, approve = null) {
  const redirect = 'http://127.0.0.1:1/cb';
  const reg = (await request(g.base, '/register', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'STOP-E2E fixture', redirect_uris: [redirect] }) })).json();
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirect,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    state: 'stop-e2e', resource: 'https://stop-e2e-fixture.trycloudflare.com/mcp' });
  const page = await request(g.base, `/authorize?${query}`);
  const match = page.body.match(/var u=("[^"]+")/);
  requireCheck(`${ctx.how} setup OAuth approval page`, !!match, { http: page.status });
  const waitPath = JSON.parse(match[1]);
  const pending = await until(() => read(join(ctx.dir, 'status.json'))?.pending?.find(c => c.clientId === reg.client_id));
  requireCheck(`${ctx.how} setup pending OAuth client`, !!pending);
  if (approve) await approve(pending.requestId);
  else { ctx.payload.approvals[pending.requestId] = { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() }; ctx.write({}); }
  const location = await until(async () => (await request(g.base, waitPath)).json().location);
  requireCheck(`${ctx.how} setup signed OAuth approval`, !!location);
  const token = (await request(g.base, '/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(location).searchParams.get('code'),
      code_verifier: verifier, redirect_uri: redirect, client_id: reg.client_id, client_secret: reg.client_secret,
      resource: 'https://stop-e2e-fixture.trycloudflare.com/mcp' }) })).json();
  requireCheck(`${ctx.how} setup read+execute token`, /^cmcpa_/.test(token.access_token || '') && token.scope === 'read execute');
  const c = new Client({ name: 'stop-e2e', version: '1' });
  clients.push(c);
  await bounded(() => c.connect(new StreamableHTTPClientTransport(new URL(`${g.base}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token.access_token}` } },
  })), 'MCP connect', 30_000);
  const result = await c.callTool({ name: 'computer_mcp_permissions', arguments: {} }, undefined, { timeout: 30_000 });
  const visible = await until(() => read(join(ctx.dir, 'status.json'))?.clients?.find(x => x.clientId === reg.client_id && x.sessions === 1));
  requireCheck(`${ctx.how} setup authenticated tool works and client visible`, !result.isError && result.content.some(x => x.text?.includes('Terminal access')) &&
    visible?.scopes.join('+') === 'read+execute', { clientId: reg.client_id, sessions: visible?.sessions });
  return { c, clientId: reg.client_id, token: token.access_token };
}
function approved(b, sid, action) {
  const a = b.requestApproval({ sessionId: sid, action });
  b.decideApproval({ id: a.id, decision: 'approve', actionSha: a.action_sha, words: 'Yes, run this harmless fixture', decidedBy: 'stop-e2e' });
  const d = b.send({ sessionId: sid, instruction: action, approvalId: a.id });
  b.linkApproval(a.id, d.id);
  return { a, d };
}
function hook(ctx, mode, sid) {
  return execFileSync(process.execPath, ['--no-warnings', HOOK, mode], {
    env: ctx.env, timeout: LOFT, encoding: 'utf8',
    input: JSON.stringify({ session_id: sid, cwd: join(ctx.dir, 'home'), prompt: 'A normal fixture turn', last_assistant_message: 'Finished fixture turn.' }),
  });
}
const STOP_REASON = 'Emergency STOP: the yes no longer holds - ask again';
// The panel's OWN lifecycle, no window: the real Panel object (harness `serve`) starts its gateway child with its in-memory
// key, approves the client and opens Terminal with signed writes, presses its real emergencyStop() while that gateway
// HANGS (SIGSTOP: its own shutdown can do nothing), and restarts through setRemote(true). Covers the panel's job/tunnel
// kills, its 30-second gateway SIGKILL fallback, and restart/re-enable through the panel's code (review MEDIUM).
const decode = raw => JSON.parse(Buffer.from(raw.payload, 'base64').toString());
const parentOf = pid => Number(execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8', timeout: 30_000 }).trim());
// A second process holds the queue's writer lock (a hung writer) until the test releases it (closes its stdin) - a barrier,
// not a timer: what must happen while the lock is held is checked while it is held, however slow the machine is. Its own
// ceiling (LOFT) only ends a test that never releases it; then it exits 3, which the checks see.
function lockHolder(db) {
  const p = spawn(process.execPath, ['--no-warnings', '-e', `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(${JSON.stringify(db)});
    d.exec('BEGIN IMMEDIATE');console.log('held');const free=c=>{d.exec('COMMIT');process.exit(c)};
    process.stdin.on('data',()=>{});process.stdin.on('end',()=>free(0));setTimeout(()=>free(3),${LOFT}).unref();`], { stdio: ['pipe', 'pipe', 'inherit'] });
  p.stdin.on('error', () => {});
  return { p, held: new Promise(r => p.stdout.once('data', r)), release: () => { try { p.stdin.end(); } catch {} } };
}
// The panel's own reference checks (harness stopwatch/closewatch), by name: { 'after4.5': { '<pid>': 'T' | 'Z' | null }, … }
const watched = (dir, gw) => Object.fromEntries((existsSync(join(dir, `watch-${gw}.jsonl`)) ? readFileSync(join(dir, `watch-${gw}.jsonl`), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []).map(r => [r.at, r.stat]));
const stopped = st => typeof st === 'string' && st.includes('T');            // ps stat T: stopped (SIGSTOP), alive
const dead = st => st === null || (typeof st === 'string' && st.includes('Z'));   // gone, or killed and not reaped
const hungPids = new Set();
function panelProcess(dir, env) {
  const p = spawn(harness, [dir, 'serve'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', err = ''; const waiting = [];
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); waiting.shift()?.(JSON.parse(l)); } });
  p.stderr.on('data', d => { err += d; }); p.stdin.on('error', () => {});
  const send = cmd => bounded(() => new Promise(resolve => { waiting.push(resolve); p.stdin.write(cmd + '\n'); }), `panel ${cmd}`, LOFT);
  return { p, send, err: () => err };
}
async function panelScenario() {
  const how = 'panel', dir = join(T, how); fixture(dir);
  const ctx = { how, dir, env: environment(dir) };
  const stubs = makeStubs(dir);
  // A real executable NAMED cloudflared: the panel signals a tunnel only when its process name says cloudflared.
  const c = `#include <stdio.h>\n#include <unistd.h>\nint main(void){FILE*f=fopen(${JSON.stringify(join(dir, 'tunnel-pids.jsonl'))},"a");if(f){fprintf(f,"%d\\n",(int)getpid());fclose(f);}
fprintf(stderr,"INF | https://stop-e2e-fixture.trycloudflare.com |\\nINF Registered tunnel connection\\n");fflush(stderr);for(;;)pause();}\n`;
  const cc = spawnSync('/usr/bin/cc', ['-o', join(dir, 'bin/cloudflared'), '-x', 'c', '-'], { input: c, encoding: 'utf8', timeout: 900_000 });
  requireCheck('panel setup tunnel executable named cloudflared', cc.status === 0, { stderr: cc.stderr?.trim() });
  json(join(dir, 'config.json'), { port: 0, tunnel: { mode: 'quick' }, projectRoots: [join(dir, 'home')],
    extraRedirectOrigins: ['http://127.0.0.1:1'], postbud: { onDemand: true }, whiteboard: { controlBoard: false }, events: { enabled: false } });
  const h = panelProcess(dir, ctx.env); children.push({ p: h.p });
  const started = await h.send('start');
  const st = await until(() => { const x = read(join(dir, 'status.json')); return x?.pid && alive(x.pid) && x.port && x.mcpUrl && x.tunnel?.pid && x.remoteEnabled === true && x; });
  if (st) hungPids.add(st.pid);
  const raw0 = read(join(dir, 'control.json'));
  requireCheck('panel setup real Panel.startGateway owns the gateway and signs Remote on', !!st && started.childRunning && started.hasKey &&
    st.panelPid === h.p.pid && parentOf(st.pid) === h.p.pid && typeof raw0?.sig === 'string' && decode(raw0).remoteEnabled === true,
    { started, gateway: st?.pid, panelPid: st?.panelPid, harness: h.p.pid, signed: typeof raw0?.sig, stderr: h.err().slice(-300) });
  const g = { base: `http://127.0.0.1:${st.port}`, pid: st.pid, tunnelPid: st.tunnel.pid }; tunnelPids.add(g.tunnelPid);
  const auth = await login(ctx, g, async requestId => {
    const r = await h.send(`approve ${requestId}`);
    requireCheck('panel setup Panel.approve signs the pending client', r.found === true && typeof read(join(dir, 'control.json'))?.sig === 'string', r);
  });
  // #1289: Terminal access is per platform - the panel switches it on for THIS client's row, and the gateway applies it for it
  await h.send(`terminal 1 ${auth.clientId}`);
  requireCheck('panel setup Panel.setTerminal signed and applied (for this client)', !!(await until(() => {
    const x = read(join(dir, 'status.json')); return x?.terminalUntil > Date.now() && x?.terminalByClient?.[auth.clientId] > Date.now(); })));
  // #1289 P2: «keep connected until I remove it» through the real Panel.setKeep, a real gateway and the real OAuth grant - the
  //    gateway's list says kept, and back to normal makes it say so again
  { const row = () => read(join(dir, 'status.json'))?.clients?.find(c => c.clientId === auth.clientId);
    const before = row();
    await h.send(`keep on ${auth.clientId}`);
    const kept = await until(() => { const r = row(); return r?.keep === true && r; });
    await h.send(`keep off ${auth.clientId}`);
    const normal = await until(() => { const r = row(); return r && r.keep === false && r; });
    check('panel #1289 P2: Panel.setKeep keeps a real connection (signed) and lets go again (free); the list shows both, with the end',
      before?.keep === false && !!kept && kept.expiresAt > Date.now() && !!normal && normal.expiresAt > Date.now() && normal.expiresAt <= before.expiresAt + 1000,
      { before: before && { keep: before.keep, end: before.expiresAt }, kept: kept && { keep: kept.keep, end: kept.expiresAt }, normal: normal && { keep: normal.keep, end: normal.expiresAt } });
    // laundering: an UNSIGNED file with a «keep» request (someone else on the Mac) - the panel's next signed write must not carry it
    const cur = decode(read(join(dir, 'control.json')));
    cur.keepRequests = { ...(cur.keepRequests || {}), fremmed: { clientId: auth.clientId, keep: true, at: Date.now() } };
    writeFileSync(join(dir, 'control.json'), JSON.stringify({ payload: Buffer.from(JSON.stringify(cur)).toString('base64') }));
    await until(() => (read(join(dir, 'status.json'))?.controlSeq || 0) >= cur.seq);
    await h.send(`terminaloff ${auth.clientId}-ingen`);          // any signed write by the panel (another platform's switch-off)
    const signedAfter = await until(() => { const raw = read(join(dir, 'control.json')); return typeof raw?.sig === 'string' && decode(raw).seq > cur.seq && raw; });
    await pause(1500);
    check('panel #1289 P2: an unsigned «keep» in control.json is never signed on by the panel, and the connection is not kept',
      !!signedAfter && !decode(signedAfter).keepRequests?.fremmed && row()?.keep === false,
      { signed: !!signedAfter, carried: !!decode(signedAfter || { payload: 'e30=' }).keepRequests?.fremmed, keep: row()?.keep }); }
  const jobScript = join(T, 'job-panel.sh'), childFile = join(T, 'job-panel-child');
  writeFileSync(jobScript, `#!/bin/sh\ntrap '' TERM\nsleep 300 &\necho "$!" > ${sq(childFile)}\nwait\n`);
  const jobResult = await auth.c.callTool({ name: 'terminal_run', arguments: { command: `exec /bin/sh ${sq(jobScript)}`, wait_seconds: 0, timeout_minutes: 5 } }, undefined, { timeout: 30_000 });
  const jobId = txt(jobResult).match(/job_id (j_[0-9a-f]+)/)?.[1];
  const job = await until(() => read(join(dir, 'status.json'))?.jobs?.find(j => j.id === jobId && j.running));
  requireCheck('panel setup running gateway job', !!job && groupAlive(job.pgid), { jobId, response: txt(jobResult) });
  groups.add(job.pgid);
  const childPid = await until(() => existsSync(childFile) && Number(readFileSync(childFile, 'utf8')));
  requireCheck('panel setup surviving background child', childPid > 1 && alive(childPid), { childPid });
  const b = new Bridge(dir); queues.push(b);
  const sid = '33333333-3333-4333-8333-333333333333';
  b.register({ agent: 'claude', sessionId: sid, waitMinutes: 0, cwd: join(dir, 'home') });
  const old = approved(b, sid, 'STOP-E2E PANEL OLD APPROVED ACTION');
  const plain = b.send({ sessionId: sid, instruction: 'STOP-E2E PANEL PLAIN PENDING ACTION' });
  const pb = await until(() => {
    const records = read(join(dir, 'status.json'))?.postbudSessions || [], starts = lines(stubs.calls).filter(a => a.includes('--bg'));
    const own = existsSync(join(dir, 'postbud-session')) && readFileSync(join(dir, 'postbud-session'), 'utf8');
    const complete = read(join(dir, 'status.json'))?.recent?.some(x => x.tool === 'postbud' && x.outcome === 'ok');
    return complete && own && records.length === 1 && starts.length === 1 && records[0].sessionId === own && { own };
  });
  requireCheck('panel setup exact on-demand postbud identity', !!pb);
  requireCheck('panel setup client still works immediately before trigger', !(await auth.c.callTool({ name: 'computer_mcp_permissions', arguments: {} }, undefined, { timeout: 30_000 })).isError);

  // The gateway hangs - stopped outside any queue transaction, so what holds the queue below is known. Nothing the gateway
  // would do itself can happen now. A second process holds the queue's writer lock across the press (a hung writer).
  const { DatabaseSync } = await import('node:sqlite');
  const probe = new DatabaseSync(join(dir, 'bridge.sqlite')); probe.exec('PRAGMA busy_timeout=0');
  const lockFree = () => { try { probe.exec('BEGIN IMMEDIATE'); probe.exec('COMMIT'); return true; } catch { return false; } };
  let hung = false;
  for (const end = Date.now() + LOFT; Date.now() < end && !hung;) { process.kill(g.pid, 'SIGSTOP'); if (lockFree()) hung = true; else { process.kill(g.pid, 'SIGCONT'); await pause(30); } }
  probe.close();
  requireCheck('panel setup gateway hung outside a queue transaction', hung);
  const lock = lockHolder(join(dir, 'bridge.sqlite')), holder = lock.p;
  children.push({ p: holder });
  await lock.held;
  const before = decode(read(join(dir, 'control.json'))), t0 = Date.now();
  // The real emergencyStop() with the panel's own reference checks (stopwatch): the gateway, its tunnel, the job's group
  // leader and its surviving child, read with ps on the panel's main queue around the panel's own 1.5 s and 30 s SIGKILLs
  const w = String(g.pid), pressed = await h.send(`stopwatch ${g.pid} ${g.tunnelPid} ${job.pgid} ${childPid}`);
  const raw = read(join(dir, 'control.json')), p = decode(raw);
  check('panel 0 real Panel.emergencyStop with an owned gateway signs STOP with its own key and deletes credentials - while the queue is held', p.stopEpoch === before.stopEpoch + 1 &&
    p.remoteEnabled === false && p.terminalUntil === 0 && p.seq > before.seq && typeof raw.sig === 'string' && raw.sig !== raw0.sig && !exited(holder) &&
    !existsSync(join(dir, 'tokens.json')) && !existsSync(join(dir, 'clients.json')) && pressed.hasKey === false && /Emergency STOP/.test(pressed.notice || ''),
    { stopEpoch: p.stopEpoch, signed: typeof raw.sig, lockStillHeld: !exited(holder), pressMs: Date.now() - t0, hasKeyAfter: pressed.hasKey, notice: pressed.notice });
  // dead, not reaped: their parent - the hung gateway - cannot wait for them, so they stay zombies until it is killed
  // «while the gateway hangs» and «1.5 s» on the panel's clock: 3 s after its own 1.5 s block (which SIGKILLs the groups;
  // the tunnel had its SIGTERM in the press) the tunnel and the group are dead, and the gateway is still stopped
  const early = (await until(() => watched(dir, w)['after4.5'])) || {};
  const tunnelGone = await until(() => !running(g.tunnelPid) && Date.now() - t0);
  check('panel 1 tunnel gone while the gateway hangs (the panel signalled it)', !!tunnelGone && dead(early[String(g.tunnelPid)]) && stopped(early[w]),
    { afterMs: tunnelGone, panelAt4_5s: { tunnel: early[String(g.tunnelPid)] ?? null, gateway: early[w] ?? null } });
  const groupGone = await until(() => !running(job.pgid, childPid) && Date.now() - t0);
  check('panel 3 entire job group gone while the gateway hangs (the panel 1.5 s SIGKILL)', !!groupGone && dead(early[String(job.pgid)]) && dead(early[String(childPid)]) && stopped(early[w]),
    { afterMs: groupGone, pgid: job.pgid, childPid, panelAt4_5s: { leader: early[String(job.pgid)] ?? null, child: early[String(childPid)] ?? null, gateway: early[w] ?? null } });
  lock.release();
  await until(() => exited(holder));
  for (const mode of ['claude-prompt', 'claude-stop']) {
    const out = hook(ctx, mode, sid), d = b.delivery(plain.id);
    check(`panel 4 ${mode} holds the plain delivery while the gateway hangs`, out === '' && d.status === 'pending' && d.via === null && d.error === 'Emergency STOP is active', { output: out, status: d.status, reason: d.error });
  }
  check('panel 4 the first consumer revokes the old yes before anything can use it', b.delivery(old.d.id).status === 'failed' && b.approval(old.a.id).status === 'expired' && b.delivery(old.d.id).error === STOP_REASON,
    { delivery: b.delivery(old.d.id).status, approval: b.approval(old.a.id).status });
  // the 30 s fallback on the panel's clock: still stopped at its 25 s (due before the panel's own 28.5 s timer), no longer
  // stopped at its 30 s (due after it) - instead of 28-36 s on the wall clock, which only measures the machine's load
  const killed = await until(() => !alive(g.pid) && watched(dir, w).after30 && Date.now() - t0);
  const late = watched(dir, w);
  check('panel 1b hung gateway SIGKILLed by the panel 30-second fallback', !!killed && stopped(late.at25?.[w]) && !stopped(late.after30?.[w]),
    { panelAt25s: late.at25?.[w] ?? null, panelAt30s: late.after30?.[w] ?? null, killedAfterMs: killed });
  {
    let error; try { await auth.c.callTool({ name: 'computer_mcp_permissions', arguments: {} }, undefined, { timeout: 30_000 }); } catch (e) { error = e; }
    check('panel 2 existing MCP client refused after the panel STOP', !!error && /fetch failed|ECONNREFUSED|socket|terminated|closed|not connected|401|503/i.test(error.message), { failure: error?.message });
  }
  // Restart through the panel's own code: setRemote(true) -> startGateway -> new key -> signed Remote yes.
  const down = await until(async () => { const x = await h.send('state'); return !x.childRunning && x; });
  const again = await h.send('start');
  const st2 = await until(() => { const x = read(join(dir, 'status.json')); return x?.pid && x.pid !== g.pid && alive(x.pid) && x.remoteEnabled === true && x.tunnel?.pid && x; });
  if (st2) { hungPids.add(st2.pid); tunnelPids.add(st2.tunnel.pid); }
  const raw2 = read(join(dir, 'control.json')), p2 = decode(raw2);
  check('panel 6 restart through Panel.setRemote: a new owned gateway and a new signed yes; STOP epoch kept', !!down && !!st2 && again.hasKey &&
    st2.panelPid === h.p.pid && parentOf(st2.pid) === h.p.pid && typeof raw2.sig === 'string' && raw2.sig !== raw.sig && p2.remoteEnabled === true && p2.stopEpoch === p.stopEpoch,
    { newGateway: st2?.pid, panelPid: st2?.panelPid, stopEpoch: p2.stopEpoch, remoteEnabled: p2.remoteEnabled });
  const reaped = await until(() => { const stops = lines(stubs.calls).filter(a => a[0] === 'stop'); return stops.length === 1 && stops; });
  check('panel 5 the hung run postbud is stopped exactly once, by the restarted gateway; no other session', !!reaped && reaped[0][1] === pb.own &&
    JSON.stringify(read(stubs.live)) === JSON.stringify(stubs.others), { stops: lines(stubs.calls).filter(a => a[0] === 'stop'), survivors: read(stubs.live) });
  const base2 = `http://127.0.0.1:${st2.port}`;
  check('panel 6 old OAuth token rejected after the panel restart', (await request(base2, '/mcp', { headers: { authorization: `Bearer ${auth.token}` } })).status === 401);
  check('panel 6 restarted status lists no old client', !(read(join(dir, 'status.json'))?.clients || []).some(x => x.clientId === auth.clientId));
  check('panel 6 old approval cannot deliver after the panel restart', b.claim(sid, 'e2e-old-approval', null, old.d.id) === null && b.delivery(old.d.id).status === 'failed' && b.approval(old.a.id).status === 'expired');
  const freshSid = '44444444-4444-4444-8444-444444444444';
  b.register({ agent: 'claude', sessionId: freshSid, waitMinutes: 0, cwd: join(dir, 'home') });
  const fresh = approved(b, freshSid, 'STOP-E2E PANEL FRESH NEW YES ACTION');
  const out = hook(ctx, 'claude-prompt', freshSid);
  check('panel 6 a fresh approval delivers after the panel restart', out.includes(fresh.d.instruction) && b.delivery(fresh.d.id).status === 'handed_over' && b.approval(fresh.a.id).status === 'used');
  await h.send('close');
  check('panel close real Panel.shutdownChild stops the restarted gateway and its tunnel', !!(await until(() => !alive(st2.pid) && !alive(st2.tunnel.pid))));
  h.p.stdin.write('exit\n');
}

async function scenario(how) {
  const dir = join(T, how); fixture(dir);
  const ctx = { how, dir, env: environment(dir), epoch: 7 };
  const zombie = how === 'cli-zombie', cliLike = how === 'cli' || zombie;
  const stubs = makeStubs(dir, { zombie });
  json(join(dir, 'config.json'), { port: 0, tunnel: { mode: 'quick' }, projectRoots: [join(dir, 'home')],
    extraRedirectOrigins: ['http://127.0.0.1:1'], postbud: { onDemand: true }, whiteboard: { controlBoard: false }, events: { enabled: false } });
  let g = await start(ctx);
  const auth = await login(ctx, g);
  // Like remote-gateway.mjs: a fresh signed control write enables Terminal,
  // then wait until the gateway has actually applied that exact write.
  ctx.write({ terminalUntil: Date.now() + 600_000 });
  requireCheck(`${how} setup signed Terminal access applied`, !!(await until(() => {
    const st = read(join(dir, 'status.json'));
    return st?.controlSeq === ctx.payload.seq && st.terminalUntil > Date.now();
  })));
  // Shell remains running in the gateway's detached group. The child ignores
  // TERM (inherited disposition), so killing only its parent demonstrably fails.
  // Keep the command outside CMCP_REMOTE_DIR: terminal_run correctly refuses
  // commands that name the gateway's own control/state directory.
  // TAMPER is a substring check: /.../stop-job.sh still contains /.../stop!
  const jobScript = join(T, `job-${how}.sh`), childFile = join(T, `job-${how}-child`);
  writeFileSync(jobScript, `#!/bin/sh\ntrap '' TERM\nsleep 300 &\necho "$!" > ${sq(childFile)}\nwait\n`);
  const jobResult = await auth.c.callTool({ name: 'terminal_run', arguments: {
    command: `exec /bin/sh ${sq(jobScript)}`, wait_seconds: 0, timeout_minutes: 5,
  } }, undefined, { timeout: 30_000 });
  const jobId = txt(jobResult).match(/job_id (j_[0-9a-f]+)/)?.[1];
  requireCheck(`${how} setup terminal_run returned job ID`, !jobResult.isError && !!jobId, { response: txt(jobResult) });
  const job = await until(() => read(join(dir, 'status.json'))?.jobs?.find(j => j.id === jobId && j.running));
  requireCheck(`${how} setup running gateway job`, !!job && groupAlive(job.pgid), { jobId, pgid: job?.pgid, response: txt(jobResult) });
  groups.add(job.pgid);
  const childPid = await until(() => existsSync(childFile) && Number(readFileSync(childFile, 'utf8')));
  requireCheck(`${how} setup surviving background child`, childPid > 1 && childPid !== job.pgid && alive(childPid), { childPid, pgid: job.pgid });
  if (canPs) {
    const rows = processes().filter(p => p.pgid === job.pgid);
    requireCheck(`${how} setup both PIDs in known process group`, rows.some(p => p.pid === job.pgid) && rows.some(p => p.pid === childPid), { rows });
  }
  const b = new Bridge(dir); queues.push(b);
  const sid = '33333333-3333-4333-8333-333333333333';
  b.register({ agent: 'claude', sessionId: sid, waitMinutes: 0, cwd: join(dir, 'home') });
  const old = approved(b, sid, 'STOP-E2E OLD APPROVED ACTION');
  const plain = b.send({ sessionId: sid, instruction: 'STOP-E2E PLAIN PENDING ACTION' });
  const started = await until(() => {
    const records = read(join(dir, 'status.json'))?.postbudSessions || [];
    const starts = lines(stubs.calls).filter(a => a.includes('--bg'));
    const own = existsSync(join(dir, 'postbud-session')) && readFileSync(join(dir, 'postbud-session'), 'utf8');
    // Wait for launch completion as well: exact-once stop assertion is about a
    // fully started postbud, not the separate launch/shutdown race.
    const complete = read(join(dir, 'status.json'))?.recent?.some(x => x.tool === 'postbud' && x.outcome === 'ok');
    return complete && own && records.length === 1 && starts.length === 1 && records[0].sessionId === own &&
      starts[0][starts[0].indexOf('--session-id') + 1] === own && { own, records };
  });
  requireCheck(`${how} setup exact on-demand postbud identity`, !!started, { recorded: read(join(dir, 'status.json'))?.postbudSessions });
  requireCheck(`${how} setup both deliveries pending and approval approved`,
    b.delivery(old.d.id).status === 'pending' && b.approval(old.a.id).status === 'approved' && b.delivery(plain.id).status === 'pending' &&
    read(join(dir, 'status.json'))?.terminalUntil > Date.now(), { approvedDelivery: old.d.id, approval: old.a.id, plainDelivery: plain.id });
  // A final live call prevents a setup timeout/disconnected client from posing
  // as evidence that STOP cut off a working client.
  const lastCall = await auth.c.callTool({ name: 'computer_mcp_permissions', arguments: {} }, undefined, { timeout: 30_000 });
  requireCheck(`${how} setup client still works immediately before trigger`, !lastCall.isError);

  let cliStop = null;
  if (cliLike) {
    // Another process holds the queue's writer lock (a suspended writer) until the checks below are done. `cli.js stop` must
    // not wait for it: STOP, credentials, jobs and tunnel first; the rows are recorded once the lock is free (review N2).
    const lock = lockHolder(join(dir, 'bridge.sqlite')), holder = lock.p;
    children.push({ p: holder });
    await lock.held;
    const before = JSON.parse(Buffer.from(read(join(dir, 'control.json')).payload, 'base64')).stopEpoch, heldAt = Date.now();
    const run = spawn(process.execPath, ['--no-warnings', CLI, 'stop'], { env: ctx.env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push({ p: run });
    let out = ''; run.stdout.on('data', d => { out += d; }); run.stderr.on('data', d => { out += d; });
    cliStop = new Promise(r => run.on('close', code => r({ code, out })));
    const early = await until(() => {
      const raw = read(join(dir, 'control.json')), p = raw && JSON.parse(Buffer.from(raw.payload, 'base64').toString());
      // killed, not yet reaped: the gateway waits for the queue meanwhile, so its children may be zombies (kill(2) says EPERM)
      return p?.stopEpoch > before && p.remoteEnabled === false && !existsSync(join(dir, 'tokens.json')) && !existsSync(join(dir, 'clients.json')) &&
        !running(job.pgid, childPid) && !running(g.tunnelPid) && { afterMs: Date.now() - heldAt, p };
    });
    check(`${how} 0 STOP, credentials, job group and tunnel done while another process still holds the queue`, !!early && !exited(holder),
      { afterMs: early?.afterMs, lockStillHeld: !exited(holder), jobRunning: running(job.pgid, childPid), tunnelRunning: running(g.tunnelPid) });
    lock.release();                                         // only now: everything above happened while the lock was held
    if (early) { ctx.epoch = early.p.stopEpoch; ctx.payload.seq = early.p.seq; }
  } else if (how === 'stop') {
    const out = execFileSync(harness, [dir], { env: ctx.env, encoding: 'utf8', timeout: LOFT });
    const raw = read(join(dir, 'control.json')), p = JSON.parse(Buffer.from(raw.payload, 'base64').toString());
    check('stop trigger real Panel.emergencyStop', p.stopEpoch === 8 && p.remoteEnabled === false && p.terminalUntil === 0 &&
      p.seq === ctx.payload.seq + 1 && raw.sig === undefined && !existsSync(join(dir, 'tokens.json')) && !existsSync(join(dir, 'clients.json')),
    { stopEpoch: p.stopEpoch, seq: p.seq, unsignedKeylessPanel: raw.sig === undefined, notice: out.trim() });
    ctx.epoch = p.stopEpoch; ctx.payload.seq = p.seq;
  } else {
    g.p.stdin.end(); // The panel closed; no STOP file write and no test-side signal.
  }
  const gone = await until(() => (exited(g.p) || read(join(dir, 'status.json'))?.remoteEnabled === false) && !alive(g.tunnelPid));
  check(`${how} 1 gateway off and tunnel gone`, !!gone, { exited: exited(g.p), remoteEnabled: read(join(dir, 'status.json'))?.remoteEnabled, tunnelAlive: alive(g.tunnelPid) });
  {
    let error;
    try { await auth.c.callTool({ name: 'computer_mcp_permissions', arguments: {} }, undefined, { timeout: 30_000 }); }
    catch (e) { error = e; }
    const refused = error && (error.code === 401 || error.code === 503 || /401|temporarily_unavailable|closed|fetch failed|ECONNREFUSED|socket|terminated|not connected/i.test(error.message));
    const absent = await until(() => {
      const st = read(join(dir, 'status.json'));
      return Array.isArray(st?.clients) && !st.clients.some(c => c.clientId === auth.clientId) &&
        (how === 'close' || (!existsSync(join(dir, 'clients.json')) && !existsSync(join(dir, 'tokens.json'))));
    });
    check(`${how} 2 existing MCP client refused and credentials absent from active status`, !!refused && !!absent,
      { failure: error?.message, clientStillInStatus: read(join(dir, 'status.json'))?.clients?.some(c => c.clientId === auth.clientId),
        clientsFile: existsSync(join(dir, 'clients.json')), tokensFile: existsSync(join(dir, 'tokens.json')) });
  }
  const empty = await until(() => groupGone(job.pgid) && !alive(childPid) &&
    (!canPs || processes().every(p => p.pgid !== job.pgid)));
  check(`${how} 3 entire process group gone including child`, !!empty,
    { pgid: job.pgid, childPid, groupGone: groupGone(job.pgid), childAlive: alive(childPid),
      remaining: canPs ? processes().filter(p => p.pgid === job.pgid) : 'ps denied; real kill probes used' });

  // Read raw rows BEFORE any hook/Bridge constructor can repair a missed shutdown.
  const invalidated = await until(() => b.delivery(old.d.id).status === 'failed' && b.approval(old.a.id).status === 'expired');
  check(`${how} 4 approval invalidated by gateway before hooks`, !!invalidated && b.delivery(old.d.id).error === STOP_REASON &&
    b.delivery(old.d.id).delivered_at === null && !!b.delivery(old.d.id).failed_at,
    { delivery: b.delivery(old.d.id).status, approval: b.approval(old.a.id).status, reason: b.delivery(old.d.id).error });
  for (const mode of ['claude-prompt', 'claude-stop']) {
    const out = hook(ctx, mode, sid), d = b.delivery(plain.id);
    check(`${how} 4 ${mode} holds plain delivery`, out === '' && d.status === 'pending' && d.delivered_at === null && d.via === null &&
      ['Emergency STOP is active', 'Computer MCP Remote is closed'].includes(d.error),
      { output: out, plainStatus: d.status, via: d.via, reason: d.error });
  }
  await until(() => exited(g.p));
  if (cliStop) {
    const r = await cliStop;
    // cli-zombie: C's own rule - an owned session that will not stop makes `cli.js stop` exit 1 ("background cleanup failed");
    // the measurement is that everything else above and below still holds, and the revocation is recorded all the same
    check(`${how} 0 cli.js stop finished and recorded the revocation after the lock was freed${zombie ? ' (exit 1 only for the dead listing)' : ''}`,
      (zombie ? r.code === 1 && /background cleanup failed: owned background session did not stop: fdda7c5b-5b71-4d93-a74d-edbc343dac68 \(listed without a process/.test(r.out) : r.code === 0) && /every yes revoked/.test(r.out),
      { exit: r.code, output: r.out.trim().slice(-400) });
  }
  const stops = lines(stubs.calls).filter(a => a[0] === 'stop'), own = stops.filter(a => a[1] !== ZOMBIE.id && a[1] !== ZOMBIE.sessionId);
  check(`${how} 5 exactly one stop of recorded postbud and no other session${zombie ? ' (besides tries of the dead listing, which stays listed)' : ''}`,
    own.length === 1 && own[0].length === 2 && own[0][1] === started.own && (zombie || stops.length === 1) && JSON.stringify(read(stubs.live)) === JSON.stringify(stubs.others),
    { recorded: started.own, stops, survivors: read(stubs.live) });

  {
    ctx.epoch = JSON.parse(Buffer.from(read(join(dir, 'control.json')).payload, 'base64')).stopEpoch;
    requireCheck(`${how} restart old gateway exited`, exited(g.p));
    // A fresh process starts on the SAME state with Remote off. Restart alone
    // cannot deliver the plain queue or resurrect a revoked approval.
    const stoppedControl = readFileSync(join(dir, 'control.json'), 'utf8'), oldPid = g.p.pid;
    g = await start(ctx, false);
    check(`${how} 6 fresh process preserves STOP control until new yes`, g.p.pid !== oldPid &&
      readFileSync(join(dir, 'control.json'), 'utf8') === stoppedControl, { previousPid: oldPid, newPid: g.p.pid });
    for (const mode of ['claude-prompt', 'claude-stop']) {
      const out = hook(ctx, mode, sid);
      check(`${how} 6 restart without new yes holds ${mode}`, out === '' && b.delivery(plain.id).status === 'pending' &&
        b.delivery(old.d.id).status === 'failed' && b.approval(old.a.id).status === 'expired', { output: out, oldStatus: b.delivery(old.d.id).status, plainStatus: b.delivery(plain.id).status });
    }
    // Explicit NEW signed Remote yes. Keep Terminal off: no second postbud.
    ctx.write({ remoteEnabled: true });
    requireCheck(`${how} 6 new signed Remote yes applied`, !!(await until(() => read(join(dir, 'status.json'))?.remoteEnabled === true)));
    if (how === 'stop' || cliLike) {
      const rejected = await request(g.base, '/mcp', { headers: { authorization: `Bearer ${auth.token}` } });
      check(`${how} 6 old OAuth token still rejected after restart`, rejected.status === 401, { http: rejected.status });
    }
    // Target the OLD delivery explicitly, so the independent plain instruction
    // cannot obscure the assertion by becoming the oldest deliverable item.
    check(`${how} 6 old approval cannot deliver after Remote yes`, b.claim(sid, 'e2e-old-approval', null, old.d.id) === null &&
      b.delivery(old.d.id).status === 'failed' && b.approval(old.a.id).status === 'expired');
    const freshSid = '44444444-4444-4444-8444-444444444444';
    b.register({ agent: 'claude', sessionId: freshSid, waitMinutes: 0, cwd: join(dir, 'home') });
    const fresh = approved(b, freshSid, 'STOP-E2E FRESH NEW YES ACTION');
    const out = hook(ctx, 'claude-prompt', freshSid);
    check(`${how} 6 fresh approval delivers after new yes`, out.includes(fresh.d.instruction) && b.delivery(fresh.d.id).status === 'handed_over' &&
      b.delivery(fresh.d.id).via === 'prompt-hook' && b.approval(fresh.a.id).status === 'used', { delivery: fresh.d.id, status: b.delivery(fresh.d.id).status, approval: b.approval(fresh.a.id).status });
    g.p.stdin.end();
    requireCheck(`${how} restart cleanup gateway and tunnel exited`, !!(await until(() => exited(g.p) && !alive(g.tunnelPid))));
  }
}

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--scenario' || !['stop', 'close', 'cli', 'cli-zombie', 'panel'].includes(args[1]))) throw new Error('usage: remote-stop-e2e.mjs [--scenario stop|close|cli|cli-zombie|panel]');
  const compiler = spawnSync('swiftc', ['--version'], { encoding: 'utf8', timeout: 10_000 });
  let swiftOK = false;
  if (compiler.error?.code === 'ENOENT') { console.log('SKIP stop: swiftc missing; real panel STOP harness cannot be compiled'); skips.push('swiftc missing'); }
  else {
    // The keys startGateway() reads from the app's Info.plist, embedded the way a command-line tool carries one.
    const plist = join(T, 'harness-Info.plist');
    writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>` +
      `<key>CFBundleIdentifier</key><string>test.computer-mcp.stop-harness</string><key>CMCPNode</key><string>${process.execPath}</string><key>CMCPRemoteScript</key><string>${CLI}</string></dict></plist>\n`);
    const built = spawnSync('swiftc', ['-swift-version', '5', '-parse-as-library', '-D', 'CMCP_STOP_HARNESS', '-module-cache-path', join(T, 'swift-cache'),
      join(ROOT, 'remote-panel/Sources/Control.swift'), join(ROOT, 'remote-panel/Sources/Panel.swift'), join(ROOT, 'remote-panel/Sources/ApprovalLogic.swift'), join(ROOT, 'remote-panel/Sources/TerminalLogic.swift'),
      join(ROOT, 'remote-panel/Sources/I18n.swift'), join(ROOT, 'remote-panel/Sources/GatewayStartLogic.swift'), join(ROOT, 'remote-panel/Sources/ConnLogic.swift'), join(ROOT, 'test/remote-stop-harness.swift'), '-o', harness, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist], { encoding: 'utf8', timeout: 900_000 });
    swiftOK = check('compile actual Control.swift + Panel.swift + no-window Swift harness', built.status === 0,
      { status: built.status, error: built.error?.message, stderr: built.stderr?.trim() });
  }
  if (swiftOK) {
    // Independently runnable file-effect check, even in a sandbox that denies
    // sockets/ps. No status file and no PIDs: the harness cannot signal anyone.
    const dir = join(T, 'swift-files'); fixture(dir);
    const key = randomBytes(32);
    json(join(dir, 'control.json'), signPayload(key, { v: 1, seq: 41, stopEpoch: 6, remoteEnabled: true, terminalUntil: Date.now() + 60_000,
      revokedClients: ['revoked-fixture'], approvals: { denied: { decision: 'deny', scopes: [], at: Date.now() } } }));
    for (const n of ['clients.json', 'tokens.json']) writeFileSync(join(dir, n), 'fixture credential');
    execFileSync(harness, [dir], { env: environment(dir), encoding: 'utf8', timeout: LOFT });
    const raw = read(join(dir, 'control.json')), p = JSON.parse(Buffer.from(raw.payload, 'base64').toString());
    check('Swift real emergencyStop file effects (not an E2E substitute)', p.seq === 42 && p.stopEpoch === 7 && p.remoteEnabled === false && p.terminalUntil === 0 &&
      p.revokedClients.includes('revoked-fixture') && p.approvals.denied.decision === 'deny' && raw.sig === undefined &&
      !existsSync(join(dir, 'clients.json')) && !existsSync(join(dir, 'tokens.json')), { seq: p.seq, stopEpoch: p.stopEpoch, remoteEnabled: p.remoteEnabled, terminalUntil: p.terminalUntil });
  }
  if (swiftOK) {
    const dir = join(T, 'swift-close'); fixture(dir);
    const before = { seq: 5, stopEpoch: 4, remoteEnabled: true, terminalUntil: Date.now() + 60_000 };
    json(join(dir, 'control.json'), signPayload(randomBytes(32), before));
    execFileSync(harness, [dir, 'close'], { env: environment(dir), timeout: LOFT });
    const p = JSON.parse(Buffer.from(read(join(dir, 'control.json')).payload, 'base64'));
    // 21/11 (remote-panel-quit.mjs): Quit is an ordinary close - Remote and Terminal off, NO new stopEpoch (a new one raced the
    // gateway's stdin 'end' into an Emergency STOP that wiped every login). The gateway's own close advances revocation
    // (stop-regressions H3, scenario close 4 above).
    check('H3 real Panel.shutdownChild switches Remote and Terminal off without a STOP epoch', p.stopEpoch === 4 && p.remoteEnabled === false && p.terminalUntil === 0, p);
    // The claim lock is held across the WHOLE press (no 250 ms window): the real writer must wait for it - its busy timeout
    // for a STOP is 1 s, measured on the panel's own clock (PRESS_MS) - and then publish anyway (a STOP never waits on a hung
    // writer, review N2). A writer that does not share the lock publishes at once (PRESS_MS far below 1000).
    const b = new Bridge(dir); queues.push(b);
    b.db.exec('BEGIN IMMEDIATE');
    const child = spawn(harness, [dir], { env: environment(dir), stdio: ['ignore', 'pipe', 'ignore'] });
    let out = ''; child.stdout.on('data', d => { out += d; });
    await until(() => exited(child));
    const locked = JSON.parse(Buffer.from(read(join(dir, 'control.json')).payload, 'base64')).stopEpoch;
    b.db.exec('COMMIT');
    const pressMs = Number(out.match(/^PRESS_MS (\d+)$/m)?.[1] ?? NaN);
    check('H1 Swift control writer shares bridge claim lock', pressMs >= 1000 && locked === p.stopEpoch + 1 && child.exitCode === 0,
      { pressMsWhileClaimLocked: pressMs, publishedUnderTheHeldLock: locked, before: p.stopEpoch, exit: child.exitCode });
  }
  try { canPs = processes().some(p => p.pid === process.pid); requireCheck('preflight real ps can observe test process', canPs); }
  catch (e) {
    if (['EPERM', 'EACCES'].includes(e.code)) console.log(`INFO ps unavailable (${e.code}); using gateway job status and real process/group signal-zero probes`);
    else throw e;
  }
  for (const how of args.length ? [args[1]] : ['stop', 'close', 'cli', 'cli-zombie', 'panel']) {
    if ((how === 'stop' || how === 'panel') && !swiftOK) continue;
    try { await (how === 'panel' ? panelScenario() : scenario(how)); }
    catch (e) { check(`${how} setup/execution blocked or failed`, false, { error: e.message }); }
  }
} catch (e) { check('test setup', false, { error: e.stack }); }
finally {
  // Only PIDs/pgids started by THIS fixture, after assertions. Mutants may leave
  // the job child, tunnel or gateway alive; a failing test must still clean up.
  for (const c of clients) { try { await bounded(() => c.close(), 'MCP cleanup', 2000); } catch {} }
  for (const g of children) if (!exited(g.p)) { try { g.p.kill('SIGKILL'); } catch {} }
  for (const pid of hungPids) if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch {} }   // the panel's gateways
  for (const dir of ['stop', 'close', 'cli', 'cli-zombie', 'panel']) {
    const d = join(T, dir), st = read(join(d, 'status.json'));
    if (children.some(g => g.p.pid === st?.pid)) for (const j of st.jobs || []) if (j.pgid > 1) groups.add(j.pgid);
    for (const pid of lines(join(d, 'tunnel-pids.jsonl'))) tunnelPids.add(pid);
  }
  for (const pgid of groups) { try { process.kill(-pgid, 'SIGKILL'); } catch {} }
  for (const pid of tunnelPids) if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  for (const g of children) await until(() => exited(g.p), 2000);
  for (const b of queues) b.close();
  rmSync(T, { recursive: true, force: true });
}
console.log(failures.length ? `DUMPET STOP-E2E: ${failures.length} failing checks; no installation proof` :
  skips.length ? `SKIP STOP-E2E: ${skips.join(', ')}; no complete installation proof` : 'ALT BESTAAET: STOP-E2E (real Swift button + panel close + cli under a held queue + the panel lifecycle with a hung gateway)');
process.exitCode = failures.length ? 1 : skips.length ? 77 : 0;
