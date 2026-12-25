// LIVE: the real Claude Code and Codex CLIs through the remote gateway (opt-in, not in the default suite).
// One tiny read-only prompt each (plan mode / read-only sandbox). Uses the person's own subscriptions.
// Run: node test/remote-agents-live.mjs
//
// Real: the remote gateway, OAuth with PKCE, MCP over Streamable HTTP, the whiteboard
// service, SQLite, the display channel, the job runner, Emergency STOP.
// Stand-ins (and only these): an SDK MCP client plays ChatGPT; a scripted `claude` prints
// Claude Code's documented stream-json events with pauses; a WebSocket plays the TV page.
// The script follows the conversation from the brief, one spoken request at a time.

// 25/11 (tilstand-isoleret): en reserve, hvis en start nogensinde glemmer sin egen CMCP_STATE_DIR
import './egen-tilstand.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = (p) => mkdtempSync(join('/tmp', p));
const REMOTE_DIR = T('fx-r-'), WB_DIR = T('fx-w-');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const { signPayload, readJSON, PATHS } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const sdk = (p) => import(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', ...p.split('/')));
const { Client } = await sdk('client/index.js');
const { StreamableHTTPClientTransport } = await sdk('client/streamableHttp.js');

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 180) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };

// A project, and a `claude` that behaves like `claude -p --output-format stream-json`.
const PROJ = T('fx-p-'); const DEMO = join(PROJ, 'agent360'); mkdirSync(DEMO);
writeFileSync(join(DEMO, 'README.md'), '# Agent360\n');
execFileSync('git', ['-C', DEMO, 'init', '-q']);
const BIN = T('fx-b-');
writeFileSync(join(BIN, 'claude'), `#!/bin/sh
echo '{"type":"system","subtype":"init","session_id":"s-9"}'; sleep 1
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Reading the architecture"},{"type":"tool_use","name":"Read","input":{"file_path":"/x/src/gateway.ts"}}]}}'; sleep 1
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"npm test"}}]}}'; sleep 1
echo '{"type":"result","subtype":"success","is_error":false,"result":"Implemented the gateway module; 12 tests pass.","session_id":"s-9"}'
`);
chmodSync(join(BIN, 'claude'), 0o755);
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [PROJ], extraRedirectOrigins: ['http://127.0.0.1:1'] }));

const KEY = randomBytes(32);
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_WHITEBOARD_DIR: WB_DIR, CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1',
  CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATE_DIR: T('fx-s-'), CMCP_STATUS_IKON: '0', PATH: process.env.PATH };
let seq = 10; const approvals = {};
const control = (p) => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals, ...p })));

const gw = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: 'ignore' });
const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.port ? s : null; });
const base = `http://127.0.0.1:${st.port}`;
try {
  const reg = await (await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: ['http://127.0.0.1:1/cb'] }) })).json();
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = await (await fetch(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://127.0.0.1:1/cb', code_challenge: challenge, code_challenge_method: 'S256', state: 's' }))).text();
  const wait = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pend = await until(() => (readJSON(PATHS.status)?.pending || [])[0]);
  approvals[pend.requestId] = { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() };
  control({ terminalUntil: Date.now() + 900_000 });
  const loc = new URL(await until(async () => (await (await fetch(base + wait)).json()).location));
  const tok = await (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), code_verifier: verifier, redirect_uri: 'http://127.0.0.1:1/cb', client_id: reg.client_id, client_secret: reg.client_secret }) })).json();
  const c = new Client({ name: 'live', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  const run = async (name) => {
    const first = await c.callTool({ name, arguments: { project: 'agent360', prompt: 'Reply with exactly the word pong. Do not use any tools and do not change anything.', wait_seconds: 50 } }, undefined, { timeout: 120_000 });
    let t = first.content.map(x => x.text || '').join('\n');
    const id = t.match(/job_id (j_[0-9a-f]+)/)?.[1];
    for (let i = 0; id && /Still running/.test(t) && i < 6; i++) t = (await c.callTool({ name: 'job_status', arguments: { job_id: id, wait_seconds: 50 } }, undefined, { timeout: 120_000 })).content.map(x => x.text || '').join('\n');
    return t;
  };
  const cc = await run('claude_code_run');
  check('LIVE Claude Code (claude -p, plan mode) answers through the gateway', /pong/i.test(cc) && /exit code 0/.test(cc), cc.replace(/\s+/g, ' ').slice(0, 200));
  const cx = await run('codex_run');
  check('LIVE Codex (codex exec, read-only sandbox) answers through the gateway', /pong/i.test(cx) && /exit code 0/.test(cx), cx.replace(/\s+/g, ' ').slice(0, 300));
} catch (e) { check('no unexpected error', false, e.stack); }
finally { try { gw.kill('SIGKILL'); } catch { /* */ } }
console.log(fails.length ? `\nDUMPET: ${fails.length} - ${fails.join(' | ')}` : '\nALT BESTAAET');
process.exit(fails.length ? 1 : 0);
