// B11's isolated Claude/hooks, with the actual CLI gateway and SDK HTTP client.
// Only fixture construction and clock advancement may access Bridge directly.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, realpathSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { createRequire } from 'node:module';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SRC = join(ROOT, 'mcp-server', 'remote');
const SHIM = join(ROOT, 'test', 'remote-stop-isolation.cjs');
if (!process.env.TMPDIR) throw new Error('Set TMPDIR to the worktree .tmp directory before running this test');
export const TMP = realpathSync(mkdtempSync(join(process.env.TMPDIR, 'koe-http-')));
export const D = Object.fromEntries(['home', 'remote', 'state', 'bin', 'postbud', 'projects', 'codex', 'wb', 'proj'].map(k => [k, join(TMP, k)]));
for (const p of Object.values(D)) mkdirSync(p, { recursive: true });
mkdirSync(join(D.postbud, 'work'), { recursive: true });
mkdirSync(join(D.postbud, 'mod'), { recursive: true });
writeFileSync(join(TMP, 'stop-e2e-fixture'), 'test');
const LIVE = join(TMP, 'live.json'), HOMES = join(TMP, 'homes.json'), CALLS = join(TMP, 'calls.log');
const CLAUDE = join(D.bin, 'claude'), OPENER = join(D.bin, 'open-stub'), KEY = randomBytes(32);
const children = new Set();
const clients = new Set();
let bridge, client, stopping, gatewayError = '', gateway, base;
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); }
  throw new Error(`Timed out after ${ms} ms`);
};
// 27/11 (0.5.2, MAALT at load 40-74: «Error: kill EPERM» from the SIGKILL after the children had closed - the run ended with exit 1
//    although its checks were done): macOS answers EPERM, not ESRCH, when the group holds only ended processes. Both mean «nothing left».
const killGroup = (p, sig) => { if (p.pid) { try { process.kill(-p.pid, sig); } catch (e) { if (e.code !== 'ESRCH' && e.code !== 'EPERM') throw e; } } };
export function cleanup() {
  return stopping ||= (async () => {
    const hardStop = setTimeout(() => { for (const p of children) killGroup(p, 'SIGKILL'); }, 3000);
    try {
      for (const p of children) killGroup(p, 'SIGTERM');
      await Promise.all([...children].map(p => p.exitCode !== null || p.signalCode !== null ? null : new Promise(r => p.once('close', r))));
      // Also terminate a descendant whose group leader has already exited.
      for (const p of children) killGroup(p, 'SIGKILL');
      try { await Promise.race([Promise.allSettled([...clients].map(c => c.close())), sleep(1000)]); } catch { /* gateway has closed */ }
      bridge?.close();
    } finally { clearTimeout(hardStop); children.clear(); rmSync(TMP, { recursive: true, force: true }); }
  })();
}
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(sig, () => { void cleanup().then(() => process.exit(code)); });
}
process.on('exit', () => { for (const p of children) killGroup(p, 'SIGKILL'); rmSync(TMP, { recursive: true, force: true }); });
// Allowlist inherited process environment; neither an installed Claude nor an inherited remote state may be used.
export const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_|NODE_OPTIONS$|STOP_E2E_ROOT$)/.test(k)));
Object.assign(ENV, {
  CMCP_LANGUAGE: 'da',   // #1199 D1: the tests on this fixture read the Danish texts (English is the default)
  HOME: D.home, PATH: `${D.bin}:/usr/bin:/bin`, CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state,
  CMCP_CLAUDE_BIN: CLAUDE, CMCP_CLAUDE_PROJECTS: D.projects, CMCP_CODEX_SESSIONS: D.codex,
  CMCP_POSTBUD_DIR: D.postbud, CMCP_WHITEBOARD_DIR: D.wb, CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0',
  CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0',
  CMCP_TEST_TRUST_HOOK: '1', CMCP_TEST_TRUST_ALL: '1', CMCP_TEST_OPEN_CMD: OPENER,
  CLAUDE_CODE_ENTRYPOINT: 'cli', CMCP_HIDDEN_RUN: '', STOP_E2E_ROOT: TMP, NODE_OPTIONS: `--require ${JSON.stringify(SHIM)}`,
});
for (const k of Object.keys(process.env)) if (/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_|NODE_OPTIONS$|STOP_E2E_ROOT$)/.test(k)) delete process.env[k];
Object.assign(process.env, ENV);
createRequire(import.meta.url)(SHIM); // denies external network, Keychain, real desktop/helper and real Claude
export const json = (s, fallback = {}) => { try { return JSON.parse(s); } catch { return fallback; } };
const atomic = (p, value) => { writeFileSync(`${p}.new`, JSON.stringify(value)); renameSync(`${p}.new`, p); };
export const live = l => atomic(LIVE, l);
export const listed = () => JSON.parse(readFileSync(LIVE, 'utf8'));
export const homes = m => atomic(HOMES, { ...JSON.parse(readFileSync(HOMES, 'utf8')), ...m });
export const calls = k => (existsSync(CALLS) ? readFileSync(CALLS, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []).filter(x => !k || x.k === k);
live([]); atomic(HOMES, {});
writeFileSync(CLAUDE, `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2);
const live = ${JSON.stringify(LIVE)}, homes = ${JSON.stringify(HOMES)}, log = ${JSON.stringify(CALLS)};
const record = k => fs.appendFileSync(log, JSON.stringify({ k, argv: a, cwd: process.cwd() }) + '\\n');
const read = () => JSON.parse(fs.readFileSync(live, 'utf8'));
if (a[0] === 'agents') { process.stdout.write(JSON.stringify(read())); process.exit(0); }
if (a[0] === 'stop') { record('stop'); fs.writeFileSync(live, JSON.stringify(read().filter(x => x.id !== a[1] && x.sessionId !== a[1]))); process.exit(0); }
if (a[0] === '--bg' && a.includes('--resume')) {
  record('resume'); const sid = a[a.indexOf('--resume') + 1], home = JSON.parse(fs.readFileSync(homes, 'utf8'))[sid];
  if (!home || fs.realpathSync(home) !== fs.realpathSync(process.cwd())) { console.error('No conversation found with session ID: ' + sid); process.exit(1); }
  fs.writeFileSync(live, JSON.stringify([...read(), { id: sid.slice(0, 8), sessionId: sid, name: a[a.indexOf('-n') + 1], cwd: process.cwd(), kind: 'background', status: 'idle', pid: ${process.pid}, startedAt: Date.now() }]));
  console.log('resumed (stub)'); process.exit(0);
}
record('MODEL'); process.exit(99);
`);
writeFileSync(OPENER, `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), u = new URL(a[1]);
if (a[0] !== '-g' || u.protocol !== 'agent360-ide:') process.exit(98);
fs.appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify({ k: 'open', argv: a }) + '\\n');
const p = ${JSON.stringify(LIVE)}, l = JSON.parse(fs.readFileSync(p, 'utf8')), sid = u.searchParams.get('session');
fs.writeFileSync(p, JSON.stringify([...l, { id: sid.slice(0, 8), sessionId: sid, name: 'IDE fixture', kind: 'interactive', status: 'idle', pid: ${process.pid}, startedAt: Date.now() }]));
`);
chmodSync(CLAUDE, 0o755); chmodSync(OPENER, 0o755);
const { signPayload, readJSON, PATHS, DIR } = await import(join(SRC, 'state.js'));
const { Bridge, resolveClaude } = await import(join(SRC, 'bridge.js'));
if (DIR !== D.remote || resolveClaude() !== CLAUDE || execFileSync('/usr/bin/which', ['claude'], { env: ENV, encoding: 'utf8' }).trim() !== CLAUDE) throw new Error('Fixture isolation failed');
bridge = new Bridge();
export const b = bridge;
export const sql = (q, ...p) => b.db.prepare(q).run(...p);
export const row = id => b.delivery(id);
export function runProcess(file, args, { env = ENV, input = '', timeout = 30000 } = {}) {
  if (stopping) return Promise.reject(new Error('Fixture is shutting down'));
  return new Promise((resolve, reject) => {
    const p = spawn(file, args, { env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    children.add(p);
    let stdout = '', stderr = '', expired = false;
    const timer = setTimeout(() => { expired = true; killGroup(p, 'SIGKILL'); }, timeout);
    p.stdout.on('data', d => { stdout += d; }); p.stderr.on('data', d => { stderr += d; });
    p.stdin.on('error', () => {}); p.stdin.end(input);
    p.once('error', e => { clearTimeout(timer); children.delete(p); reject(e); });
    p.once('close', (status, signal) => {
      clearTimeout(timer); killGroup(p, 'SIGKILL'); children.delete(p);
      if (expired || signal) reject(new Error(`Fixture child ${file} ${expired ? 'timed out' : signal}`));
      else resolve({ status, stdout, stderr });
    });
  });
}
// 27/11 (0.5.2): state.js's UNKNOWN_HOLD. A hook asks the gateway's /healthz with a 1-s limit; under load the answer comes late,
//    and the claim holds the chat's deliveries back fail-closed (it hands over nothing and writes this reason on them). A real chat
//    gets the delivery at its next prompt. Measured red for exactly this at load 98-164: K3plain, G7, T5 and «raw errors are
//    fenced». So a PROMPT that was held for this reason - and only this one - is the chat's next prompt here, up to 10 times.
//    The reason is cleared before each try, so only a hold from THIS try counts (a claim leaves it on the row until hand-over).
//    Other holds (closed, mod off, an older delivery first) and every other hook are untouched.
export const UNKNOWN_HOLD = 'could not be checked (no answer in time)';
const heldNow = sid => b.db.prepare("SELECT COUNT(*) AS n FROM deliveries WHERE session_id = ? AND status = 'pending' AND error LIKE ?").get(String(sid), `%${UNKNOWN_HOLD}%`).n > 0;
// 27/11 15.0x (G8b red at load 300: ["pending",null]): the test's OWN claims (b.claim, to set a scenario up) ask the gateway's /healthz
//    too, and were held the same way. The same rule, in this process: a claim that was held for exactly this reason is tried again,
//    up to 10 times, 1 s apart (claim is synchronous, so the wait is too; the gateway is another process). Any other answer is returned.
{
  const claim0 = Bridge.prototype.claim, pause = new Int32Array(new SharedArrayBuffer(4));
  Bridge.prototype.claim = function (sid, ...rest) {
    let d = null;
    for (let i = 0; i < 10; i++) {
      this.db.prepare("UPDATE deliveries SET error = NULL WHERE session_id = ? AND status = 'pending' AND error LIKE ?").run(String(sid), `%${UNKNOWN_HOLD}%`);
      d = claim0.call(this, sid, ...rest);
      if (d || !heldNow(sid)) return d;
      Atomics.wait(pause, 0, 0, 1000);
    }
    return d;
  };
}
export async function hook(mode, input = {}, args = [], env = {}) {
  const once = async () => {
    const r = await runProcess(process.execPath, ['--no-warnings', join(SRC, 'bridge-hook.js'), mode, ...args], {
      env: { ...ENV, ...env }, input: JSON.stringify(input),
    });
    return { code: r.status, out: r.stdout || '', err: r.stderr || '', j: json(r.stdout || '') };
  };
  // 27/11 14.0x: also a mod's claiming poll (K3entry red in the mutant control at load 31-55: «mod-poll did not take the delivery»,
  //    the same hold). mod-poll does not report this hold itself (its «held» is only «switched off»), so - as for the prompt - the
  //    reason the claim writes on the chat's waiting deliveries decides. A --beat-only poll claims nothing and is never repeated.
  const sid = mode === 'claude-prompt' ? input?.session_id : mode === 'mod-poll' && !args.includes('--beat-only') ? args[0] : null;
  if (!sid) return once();
  let r;
  for (let i = 0; i < 10; i++) {
    sql("UPDATE deliveries SET error = NULL WHERE session_id = ? AND status = 'pending' AND error LIKE ?", String(sid), `%${UNKNOWN_HOLD}%`);
    r = await once();
    // 15.5x (the injection caught it): mod-poll asks remoteState() BEFORE it claims - a late answer there is its «held», and no
    //    claim runs, so no reason is written on the deliveries. Both places count.
    if (!heldNow(sid) && !(mode === 'mod-poll' && String(r.j?.held || '').includes(UNKNOWN_HOLD))) return r;
    await sleep(1000);
  }
  return r;
}
export async function poll(args = []) {
  for (let i = 0; i < 6; i++) { const r = await hook('postbud-poll', {}, args); if (r.code !== 0) throw new Error(`postbud-poll exit ${r.code}: ${r.err}`); if (!r.j.held) return r; await sleep(1000); }
  throw new Error('postbud-poll was held in all six attempts');
}
export async function wakeClaim(id) {
  for (let i = 0; i < 6; i++) { const r = await hook('postbud-claim', {}, [String(id)]); if (!r.j.held) return r; await sleep(1000); }
  throw new Error('postbud-claim was held in all six attempts');
}
export const chatLine = (sid, cwd, type, text) => JSON.stringify({ type, sessionId: sid, cwd, timestamp: new Date().toISOString(), message: { role: type, content: type === 'user' ? text : [{ type: 'text', text }] } });
export function chat(name, { idle = false, transcript = true } = {}) {
  const sid = randomUUID(), cwd = join(D.proj, name); mkdirSync(cwd, { recursive: true });
  const dir = join(D.projects, cwd.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(dir, { recursive: true });
  const tx = join(dir, `${sid}.jsonl`);
  if (transcript) writeFileSync(tx, chatLine(sid, cwd, 'user', `Start ${name}`) + '\n');
  b.register({ agent: 'claude', sessionId: sid, label: `chat ${name}`, cwd, transcript: transcript ? tx : null, waitMinutes: 0 });
  if (idle) live([...listed(), { id: sid.slice(0, 8), sessionId: sid, name, cwd, kind: 'interactive', status: 'idle', pid: process.pid, startedAt: Date.now() - 3600000 }]);
  return { sid, cwd, tx };
}
let seq = 0, terminalUntil = Date.now() + 3600000;
const approvals = {};
export function control(until = terminalUntil) {
  terminalUntil = until;
  atomic(PATHS.control, signPayload(KEY, { v: 1, seq: ++seq, stopEpoch: 0, remoteEnabled: true, terminalUntil, revokedClients: [], approvals }));
}
export async function start(config = {}) {
  // Postbud steps are driven by the real hooks in each scenario, without model processes or competing automatic starts.
  atomic(PATHS.config, { ...config, port: 0, tunnel: { mode: 'none' }, projectRoots: [D.proj], postbud: { onDemand: false }, whiteboard: { controlBoard: false, agents: false }, events: { enabled: false } });
  control();
  gateway = spawn(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'serve', '--enable', '--port', '0'], { env: ENV, detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  children.add(gateway);
  gateway.on('error', e => { gatewayError = e.code || e.message; });
  gateway.stderr.on('data', d => { gatewayError = (gatewayError + d).slice(-4000); });
  const st = await until(() => {
    if (/listen (EPERM|EACCES)/.test(gatewayError)) throw Object.assign(new Error(gatewayError.match(/.*listen (?:EPERM|EACCES).*$/m)?.[0] || 'Local listener refused'), { code: 'LISTEN_DENIED' });
    if (gateway.exitCode !== null || gateway.signalCode !== null) throw new Error(`Gateway exited before listening: ${gatewayError}`);
    const s = readJSON(PATHS.status); return s?.pid === gateway.pid && s.port && s.terminalUntil > Date.now() ? s : null;
  }, 60000).catch(e => {
    const s = readJSON(PATHS.status) || {};
    // Only readiness fields, never OAuth tokens or the signed control payload/key.
    e.message += `; gateway readiness ${JSON.stringify({ pid: gateway.pid, statusPid: s.pid, port: s.port,
      remoteEnabled: s.remoteEnabled, terminalOn: s.terminalUntil > Date.now(), controlError: s.controlError || null,
      listening: gatewayError.includes('listening on 127.0.0.1:') })}`;
    throw e;
  });
  base = `http://127.0.0.1:${st.port}`;
  client = await connect();
  const names = (await client.listTools()).tools.map(t => t.name);
  for (const name of ['bridge_send', 'bridge_overview', 'bridge_delivery', 'bridge_open_visible']) if (!names.includes(name)) throw new Error(`HTTP tool missing: ${name}`);
  console.log('OK   HTTP setup: cli.js serve, port 0, OAuth read+execute, four bridge tools advertised');
}
export async function connect({ redirect = 'https://chatgpt.com/connector_platform_oauth_redirect', scopes = ['read', 'execute'] } = {}) {
  const request = (url, opts = {}) => fetch(url, { ...opts, signal: AbortSignal.timeout(10000) });
  const reg = await (await request(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: [redirect] }) })).json();
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = await (await request(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'koe-http' }))).text();
  const match = page.match(/var u=("[^"]+")/); if (!match) throw new Error('OAuth approval page missing');
  const pending = await until(() => readJSON(PATHS.status)?.pending?.find(p => p.clientId === reg.client_id));
  approvals[pending.requestId] = { decision: 'approve', scopes, at: Date.now() }; control();
  const location = new URL(await until(async () => (await (await request(base + JSON.parse(match[1]))).json()).location));
  if (location.searchParams.get('state') !== 'koe-http') throw new Error('OAuth state mismatch');
  const tok = await (await request(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: location.searchParams.get('code'), code_verifier: verifier, redirect_uri: redirect, client_id: reg.client_id, client_secret: reg.client_secret }) })).json();
  if (!tok.access_token) throw new Error('OAuth issued no access token');
  const sdk = p => import(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client', p));
  const { Client } = await sdk('index.js'), { StreamableHTTPClientTransport } = await sdk('streamableHttp.js');
  const c = new Client({ name: 'koe-http-test', version: '1' }); clients.add(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  return c;
}
export async function call(name, args = {}, { allowError = false, asClient = client } = {}) {
  if (stopping) throw new Error('Fixture is shutting down');
  const r = await asClient.callTool({ name, arguments: args }, undefined, { timeout: 30000 });
  const t = r.content.map(x => x.text || '').join('\n');
  if (r.isError && !allowError) throw new Error(`${name}: ${t}`);
  return { ...r, t };
}
export async function send(sid, instruction, extra = {}) {
  const r = await call('bridge_send', { session_id: sid, instruction, repeat: true, wait_seconds: 0, ...extra });
  const id = Number(r.t.match(/delivery #(\d+)/i)?.[1]);
  if (!id) throw new Error('bridge_send returned no delivery number');
  return { id, text: r.t };
}
export const unfence = (t) => { const m = String(t).match(/<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>$/); return m ? m[1] : t; };   // K3 review L2: bridge_delivery is fenced
export const delivery = async id => JSON.parse(unfence((await call('bridge_delivery', { delivery_id: id })).t));
export const deliveryRaw = async id => (await call('bridge_delivery', { delivery_id: id })).t;
export async function overview(args = {}) {
  const { t } = await call('bridge_overview', args), lines = t.split('\n');
  const begin = lines.findIndex(l => l.startsWith('<<<BEGIN DATA')), end = lines.findIndex(l => l.startsWith('<<<END DATA'));
  const jsonAt = lines.findIndex((l, i) => i > begin && l === '{');
  if (begin < 0 || jsonAt < 0 || end <= jsonAt) throw new Error('bridge_overview has no fenced JSON');
  return { text: t, lines, begin, jsonAt, data: JSON.parse(lines.slice(jsonAt, end).join('\n')) };
}
