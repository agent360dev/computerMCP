// W2b: the same PKCE + signed panel approval as remote-questions-http.mjs.
// Every test owns one gateway on port 0 and all its data beneath TMPDIR.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync, renameSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { createRequire } from 'node:module';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const SRC = join(ROOT, 'mcp-server/remote');
const temp = process.env.TMPDIR || join(ROOT, '.tmp');
mkdirSync(temp, { recursive: true });
export const TMP = realpathSync(mkdtempSync(join(temp, 'k1-http-')));
export const D = Object.fromEntries(['home', 'remote', 'state', 'bin', 'claude', 'codex', 'projects', 'wb', 'postbud'].map(k => [k, join(TMP, k)]));
for (const p of Object.values(D)) mkdirSync(p, { recursive: true });
writeFileSync(join(TMP, 'fixture.json'), JSON.stringify(D));
writeFileSync(join(TMP, 'live.json'), '[]');
writeFileSync(join(TMP, 'calls.jsonl'), '');
writeFileSync(join(TMP, 'memory.json'), JSON.stringify({ pressure: 1, availableGB: 8 }));
const processSource = readFileSync(join(ROOT, 'test/fixtures/k1-http-process.cjs'), 'utf8');
for (const name of ['claude', 'codex', 'helper-stub', 'opener-stub']) {
  writeFileSync(join(D.bin, name), `#!${process.execPath}\n${processSource}`, { mode: 0o755 });
}
const KEY = randomBytes(32), shim = join(ROOT, 'test/fixtures/k1-http-isolation.cjs');
export const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CMCP_|K1_|CLAUDECODE$|CLAUDE_CODE_|NODE_OPTIONS$|NODE_PATH$|STOP_E2E_ROOT$)/.test(k)));
Object.assign(ENV, {
  HOME: D.home, TMPDIR: TMP, PATH: `${D.bin}:/usr/bin:/bin`, XDG_CONFIG_HOME: join(D.home, '.config'), XDG_STATE_HOME: join(D.home, '.local/state'),
  K1_HTTP_ROOT: TMP, NODE_OPTIONS: `--require ${JSON.stringify(shim)}`,
  CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_WHITEBOARD_DIR: D.wb, CMCP_POSTBUD_DIR: D.postbud,
  CMCP_CLAUDE_PROJECTS: D.claude, CMCP_CODEX_SESSIONS: D.codex, CMCP_CLAUDE_BIN: join(D.bin, 'claude'),
  CMCP_HELPER: join(D.bin, 'helper-stub'), CMCP_MODE: 'allow', CMCP_BACKGROUND: '1', CMCP_NO_PARENT_WATCH: '1',
  CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0',
  CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_TEST_TRUST_HOOK: '1', CMCP_TEST_TRUST_ALL: '1',
  CMCP_TEST_BY_PANEL: '1', CMCP_TEST_OPEN: join(D.bin, 'opener-stub'), CMCP_TEST_START_NO_MOD: '1',
  CMCP_TEST_MEMORY_FILE: join(TMP, 'memory.json'), CMCP_LANGUAGE: 'da',
});
for (const k of Object.keys(process.env)) if (/^(CMCP_|K1_|CLAUDECODE$|CLAUDE_CODE_|NODE_OPTIONS$|NODE_PATH$|STOP_E2E_ROOT$)/.test(k)) delete process.env[k];
Object.assign(process.env, ENV);
createRequire(import.meta.url)(shim);
const { signPayload, readJSON, PATHS } = await import(join(SRC, 'state.js'));
const { Bridge } = await import(join(SRC, 'bridge.js'));
export const b = new Bridge();
export const json = (s, fallback = null) => { try { return JSON.parse(s); } catch { return fallback; } };
export const unfence = t => String(t).match(/<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>$/)?.[1] ?? null;
export const data = r => json(unfence(r.t));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const result = await fn(); if (result) return result; await sleep(100); }
  throw new Error(`Fixture timed out after ${ms} ms`);
}
export const calls = kind => readFileSync(join(TMP, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse).filter(x => !kind || x.kind === kind);
const atomic = (p, value) => { writeFileSync(p + '.new', JSON.stringify(value)); renameSync(p + '.new', p); };
let seq = 0, terminal = {}, base, client, stopping;
const approvals = {}, children = new Set(), clients = new Set();
export function control(values = {}) {
  terminal = { ...terminal, ...values };
  atomic(PATHS.control, signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0,
    terminalByClient: terminal, stopEpoch: 0, revokedClients: [], approvals }));
}
export const status = () => readJSON(PATHS.status);
export const git = (cwd, ...args) => execFileSync('/usr/bin/git', ['-C', cwd, '-c', 'user.name=K1', '-c', 'user.email=k1@fixture.invalid', '-c', 'commit.gpgsign=false', ...args],
  { env: { ...ENV, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export function project(name) { const dir = join(D.projects, name); mkdirSync(dir); git(dir, 'init', '-q'); return dir; }
export function chat(name, { registered = true, agent = 'claude', cwd = D.projects } = {}) {
  const sid = randomUUID(), dir = join(D[agent], 'fixture'); mkdirSync(dir, { recursive: true });
  const tx = join(dir, agent === 'claude' ? `${sid}.jsonl` : `rollout-2026-12-03T10-00-00-${sid}.jsonl`);
  const lines = agent === 'claude' ? ['user', 'assistant'].map(type => ({ type, sessionId: sid, cwd, timestamp: new Date().toISOString(),
    message: { role: type, content: type === 'user' ? `<system-reminder>K1 PRIVATE SYSTEM</system-reminder>K1 user ${name}` : [{ type: 'text', text: `K1 assistant ${name}` }] } }))
    : [{ type: 'session_meta', payload: { id: sid, cwd } }, ...['developer', 'user', 'assistant'].map(role => ({ type: 'response_item',
      payload: { type: 'message', role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text: role === 'developer' ? 'K1 PRIVATE SYSTEM' : `K1 ${role} ${name}` }] } }))];
  writeFileSync(tx, lines.map(x => JSON.stringify(x)).join('\n') + '\n');
  if (registered) b.register({ agent, sessionId: sid, cwd, transcript: tx, label: name, waitMinutes: 0 });
  return { sid, tx, cwd, agent };
}
export async function hook(input) {
  const p = spawn(process.execPath, ['--no-warnings', join(SRC, 'bridge-hook.js'), 'claude-stop'], { env: ENV, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  children.add(p);
  let out = '', err = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
  p.stdin.end(JSON.stringify(input));
  const code = await new Promise((resolve, reject) => { p.once('error', reject); p.once('close', resolve); });
  children.delete(p);
  return { code, out, err };
}
export async function start() {
  atomic(PATHS.config, { port: 0, tunnel: { mode: 'none' }, projectRoots: [D.projects],
    postbud: { onDemand: false }, whiteboard: { controlBoard: false, agents: false }, events: { enabled: false } });
  control();
  const p = spawn(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'serve', '--enable', '--port', '0'], { env: ENV, detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  children.add(p); let err = '';
  p.stderr.on('data', d => { err = (err + d).slice(-6000); });
  p.on('error', e => { err += e.message; });
  const s = await until(() => {
    if (p.exitCode !== null || p.signalCode !== null) throw new Error(`Gateway exited: ${err}`);
    const s = status(); return s?.pid === p.pid && s.port ? s : null;
  }, 60000);
  if (s.port === 47321) throw new Error('Forbidden port');
  base = `http://127.0.0.1:${s.port}`;
  client = await connect();
  return client;
}
export async function connect({ scopes = ['read', 'execute'], terminalOn = true } = {}) {
  const request = (url, opts = {}) => fetch(url, { ...opts, signal: AbortSignal.timeout(15000) });
  const redirect = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const reg = await (await request(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: [redirect] }) })).json();
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = await (await request(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirect,
    code_challenge: challenge, code_challenge_method: 'S256', state: 'k1-http' }))).text();
  const match = page.match(/var u=("[^"]+")/); if (!match) throw new Error('OAuth approval page missing');
  const pending = await until(() => status()?.pending?.find(p => p.clientId === reg.client_id));
  approvals[pending.requestId] = { decision: 'approve', scopes, at: Date.now() };
  control();   // the approval only - as the panel's approve() (Panel.swift), which never writes Terminal
  const location = new URL(await until(async () => (await (await request(base + JSON.parse(match[1]))).json()).location));
  if (location.searchParams.get('state') !== 'k1-http') throw new Error('OAuth state mismatch');
  const tok = await (await request(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: location.searchParams.get('code'), code_verifier: verifier,
      redirect_uri: redirect, client_id: reg.client_id, client_secret: reg.client_secret }) })).json();
  if (!tok.access_token) throw new Error('OAuth token missing');
  // 9/12 (R3-0): Terminal only once the connection exists, as the owner does it in the panel. Signed before /token, the gateway's
  // exchangeAuthorizationCode ended it (oauth.js endTerminal, R2 F1) and kept the signed end, so every call was refused «Terminal
  // access is switched off» and remote-bridge-start-deadline went UMÅLT. A fresh end, and the gateway must show it before we go on.
  if (terminalOn) {
    control({ [reg.client_id]: Date.now() + 3600000 });
    await until(() => (status()?.terminalByClient?.[reg.client_id] || 0) > Date.now());
  }
  const sdk = p => import(join(ROOT, 'mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm/client', p));
  const { Client } = await sdk('index.js'), { StreamableHTTPClientTransport } = await sdk('streamableHttp.js');
  const c = new Client({ name: 'k1-http', version: '1' }); clients.add(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  return c;
}
export async function call(name, args = {}, asClient = client) {
  const r = await asClient.callTool({ name, arguments: args }, undefined, { timeout: 60000 });
  return { ...r, t: (r.content || []).map(x => x.text || '').join('\n') };
}
export function checks(name) {
  let passed = 0, failed = 0;
  return {
    check(label, ok, detail = '') {
      console.log(`${ok ? 'OK  ' : 'DUMP'} ${label}${detail ? ' - ' + String(detail).replace(/\s+/g, ' ').slice(0, 600) : ''}`);
      if (ok) passed++; else failed++;
    },
    finish() { console.log(`${name}: ${passed} OK, ${failed} fejl`); process.exitCode = failed ? 1 : 0; },
  };
}
const killGroup = (p, sig) => { if (p.pid) try { process.kill(-p.pid, sig); } catch (e) { if (!['ESRCH', 'EPERM'].includes(e.code)) throw e; } };
export function cleanup() {
  return stopping ||= (async () => {
    const hard = setTimeout(() => { for (const p of children) killGroup(p, 'SIGKILL'); }, 3000);
    try {
      for (const p of children) killGroup(p, 'SIGTERM');
      await Promise.all([...children].map(p => p.exitCode !== null || p.signalCode !== null ? null : new Promise(r => p.once('close', r))));
      for (const p of children) killGroup(p, 'SIGKILL');
      await Promise.race([Promise.allSettled([...clients].map(c => c.close())), sleep(1000)]);
      b.close();
    } finally { clearTimeout(hard); children.clear(); rmSync(TMP, { recursive: true, force: true }); }
  })();
}
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, () => { void cleanup().then(() => process.exit(code)); });
process.on('exit', () => { for (const p of children) killGroup(p, 'SIGKILL'); rmSync(TMP, { recursive: true, force: true }); });
