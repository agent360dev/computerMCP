// The owner's required security tests (8 Nov), run against the real gateway process.
//
// The server's identity is the fixed address https://remote.example.com (tunnel "none" here, so nothing
// is exposed while testing). Credentials live in a REAL Keychain item under a test-only service name,
// deleted at the end - restart survival can only be measured with the real store.
//
//  1 no credential -> refused          5 approved connection visible in the panel's data
//  2 wrong credential -> refused       6 revoking an active connection cuts it off
//  3 revoked credential -> refused     7 closing the panel (its pipe) stops gateway AND tunnel
//  4 no secret in API, errors, logs    8 restart with the fixed address: the same login keeps working

// 25/11 (tilstand-isoleret): en reserve, hvis en start nogensinde glemmer sin egen CMCP_STATE_DIR
import './egen-tilstand.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = (p) => mkdtempSync(join('/tmp', p));
const REMOTE_DIR = T('sec-r-');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const { signPayload, readJSON, PATHS } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const sdk = (p) => import(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', ...p.split('/')));
const { Client } = await sdk('client/index.js');
const { StreamableHTTPClientTransport } = await sdk('client/streamableHttp.js');

const fails = [], results = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 200) : ''}`); results.push({ l, c }); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20_000) =>   // under heavy load (8/11: load 25) a gateway start can take >8 s
 { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

const FIXED = 'https://remote.example.com';
const SVC = `Computer MCP Remote TEST ${randomBytes(4).toString('hex')}`;
const PROJ = T('sec-p-'); mkdirSync(join(PROJ, 'demo')); execFileSync('git', ['-C', join(PROJ, 'demo'), 'init', '-q']);
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none', publicUrl: FIXED }, projectRoots: [PROJ], extraRedirectOrigins: ['http://127.0.0.1:1'] }));
const KEY = randomBytes(32);
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_REMOTE_KEYCHAIN_SERVICE: SVC, CMCP_REMOTE_TEST: '1', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'),
  CMCP_STATE_DIR: T('sec-s-'), CMCP_STATUS_IKON: '0', CMCP_WHITEBOARD_DIR: T('sec-w-') };
ENV.CMCP_REMOTE_KEYCHAIN = '0'; ENV.CMCP_REMOTE_TEST_STORE_KEY ||= randomBytes(32).toString('hex');                                     // the real Keychain
let seq = 10; const approvals = {}; let revoked = [];
const control = (p = {}) => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: revoked, approvals, ...p })));

const seen = [];                                                      // every HTTP answer, for the leak scan
// `issuing`: the answers whose JOB is to hand a credential to the client (register, token, the approval poll) are not scanned.
const http = async (url, init, issuing = false) => { const r = await fetch(url, init); const body = await r.text(); if (!issuing) seen.push(JSON.stringify([...r.headers]) + body); return { status: r.status, headers: r.headers, body, json: () => JSON.parse(body) }; };
let procOut = '';
async function start(args = ['--enable'], opts = {}) {
  try { execFileSync('rm', ['-f', PATHS.status]); } catch { /* none */ }
  const child = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', ...args], { env: { ...ENV, ...(opts.env || {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdout.on('data', d => { procOut += d; }); child.stderr.on('data', d => { procOut += d; });
  if (opts.key) child.stdin.write(opts.key + '\n');
  const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === child.pid && s.port ? s : null; });
  return { child, base: `http://127.0.0.1:${st.port}`, st };
}
async function connect(g, scopes = ['read', 'execute']) {
  const reg = (await http(`${g.base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: ['http://127.0.0.1:1/cb'] }) }, true)).json();
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = (await http(`${g.base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://127.0.0.1:1/cb', code_challenge: challenge, code_challenge_method: 'S256', state: 's', resource: `${FIXED}/mcp` }))).body;
  const wait = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pend = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id));
  approvals[pend.requestId] = { decision: 'approve', scopes, at: Date.now() }; control();
  const loc = new URL(await until(async () => (await http(g.base + wait, undefined, true)).json().location));
  const code = loc.searchParams.get('code');
  const tok = (await http(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: 'http://127.0.0.1:1/cb', client_id: reg.client_id, client_secret: reg.client_secret, resource: `${FIXED}/mcp` }) }, true)).json();
  return { reg, tok, code, pageWait: wait };
}
const mcpInit = (g, token, hdr = {}) => http(`${g.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}), ...hdr },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }) });
async function client(g, token) {
  const c = new Client({ name: 'chatgpt-stand-in', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${g.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}

let g;
try {
  g = await start();
  const A = await connect(g);
  check('setup: a real login through the approval flow', /^cmcpa_/.test(A.tok.access_token || ''), A.tok.scope);

  // 1. no credential
  const n1 = await mcpInit(g, null), n2 = await http(`${g.base}/mcp`), n3 = await mcpInit(g, null, { authorization: 'Basic dXNlcjpwYXNz' });
  check('1 no credential -> refused (401 + where to log in, nothing else)', [n1, n2, n3].every(r => r.status === 401) && /resource_metadata="https:\/\/remote\.example\.com\//.test(n1.headers.get('www-authenticate') || ''), n1.status);

  // 2. wrong credential
  const fake = 'cmcpa_' + randomBytes(32).toString('base64url');
  const tampered = A.tok.access_token.slice(0, -1) + (A.tok.access_token.endsWith('A') ? 'B' : 'A');
  const w = await Promise.all([mcpInit(g, fake), mcpInit(g, tampered), mcpInit(g, A.tok.refresh_token), mcpInit(g, ''), mcpInit(g, A.reg.client_secret)]);
  check('2 wrong credential -> refused (random, one character off, a refresh token, empty, the client secret)', w.every(r => r.status === 401), w.map(r => r.status).join(','));
  const badCode = await http(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: A.code, code_verifier: 'x'.repeat(43), redirect_uri: 'http://127.0.0.1:1/cb', client_id: A.reg.client_id, client_secret: A.reg.client_secret }) });
  check('2 a used authorization code cannot be used again', badCode.status === 400);
  const otherPage = (await http(`${g.base}${A.pageWait.replace(/k=[^&]+/, 'k=wrong')}`)).json();
  check('2 the approval page\'s poll does not answer without its own page key', otherPage.state === 'unknown' && !otherPage.location);

  // 5. visible in the panel's data
  const c1 = await client(g, A.tok.access_token);
  await c1.listTools();
  const vis = await until(() => (readJSON(PATHS.status)?.clients || []).find(c => c.clientId === A.reg.client_id && c.sessions >= 1));
  check('5 an approved connection is visible in the panel (name, permissions, active sessions)', !!vis && vis.name === 'ChatGPT' && vis.scopes.join('+') === 'read+execute', JSON.stringify(vis));

  // 3. revoked credential (the OAuth revoke endpoint)
  const B = await connect(g, ['read']);
  await http(`${g.base}/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: B.tok.access_token, client_id: B.reg.client_id, client_secret: B.reg.client_secret }) });
  check('3 a revoked token -> refused', (await mcpInit(g, B.tok.access_token)).status === 401);

  // 6. revoking an active connection from the panel
  revoked = [A.reg.client_id]; control();
  let cut = false; await until(async () => { try { await c1.listTools(); return false; } catch { cut = true; return true; } });
  check('6 revoking an active connection in the panel cuts it off at once', cut && (await mcpInit(g, A.tok.access_token)).status === 401);
  const ref = await http(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: A.tok.refresh_token, client_id: A.reg.client_id, client_secret: A.reg.client_secret }) });
  check('3/6 ...and its refresh token cannot bring it back', ref.status >= 400, ref.status);
  // 12/11: the panel list is written on the status tick - wait for it (up to 5 s) instead of reading the first snapshot
  const gone = await until(() => !(readJSON(PATHS.status)?.clients || []).some(c => c.clientId === A.reg.client_id), 5000);
  check('6 ...and it is gone from the panel', !!gone);

  // 8. restart with the fixed address: the same login keeps working
  const C = await connect(g);
  const meta1 = (await http(`${g.base}/.well-known/oauth-authorization-server`)).body, prm1 = (await http(`${g.base}/.well-known/oauth-protected-resource`)).body;
  g.child.kill('SIGTERM'); await until(() => g.child.exitCode !== null || g.child.signalCode !== null);
  g = await start();
  const meta2 = (await http(`${g.base}/.well-known/oauth-authorization-server`)).body, prm2 = (await http(`${g.base}/.well-known/oauth-protected-resource`)).body;
  check('8 after a restart the server has the same identity (issuer, resource) - ChatGPT\'s plugin stays valid', meta1 === meta2 && prm1 === prm2 && JSON.parse(prm2).resource === `${FIXED}/mcp`);
  const c2 = await client(g, C.tok.access_token);
  check('8 ...the existing login works without a new connect or Touch ID', (await c2.callTool({ name: 'computer_mcp_status', arguments: {} })).content[0].text.startsWith('Computer MCP online'));
  const r2 = (await http(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: C.tok.refresh_token, client_id: C.reg.client_id, client_secret: C.reg.client_secret }) }, true)).json();
  check('8 ...and ChatGPT can renew it after the restart (refresh)', /^cmcpa_/.test(r2.access_token || ''));

  // 4. no secret anywhere: API answers, error answers, logs, state files, process output
  await c2.callTool({ name: 'terminal_run', arguments: { command: `echo ${r2.access_token} ${C.reg.client_secret}` } });   // refused (terminal off)
  await c2.callTool({ name: 'project_read_file', arguments: { project: 'demo', path: `notes-${r2.access_token}.txt` } });   // refused - and logged WITH the path
  await http(`${g.base}/nope`); await http(`${g.base}/healthz`, { headers: { host: 'evil.example' } });
  if (process.env.SEC_CALIBRATE === '1') writeFileSync(join(REMOTE_DIR, 'planted-leak.txt'), `oops ${r2.access_token}`);   // calibration: must turn test 4 red
  const files = []; const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); } }; walk(REMOTE_DIR);
  const haystack = files.map(f => readFileSync(f).toString('latin1')).join('\n') + procOut + seen.join('\n');
  const secrets = { 'access token': [A.tok.access_token, C.tok.access_token, r2.access_token], 'refresh token': [A.tok.refresh_token, C.tok.refresh_token, r2.refresh_token],
    'client secret': [A.reg.client_secret, C.reg.client_secret], 'authorization code': [A.code, C.code], 'panel key': [KEY.toString('hex')] };
  const leaks = Object.entries(secrets).filter(([, v]) => v.filter(Boolean).some(x => haystack.includes(x))).map(([k]) => k);
  const where = (x) => [...files.filter(f => readFileSync(f).toString('latin1').includes(x)).map(f => f.split('/').pop()), ...(procOut.includes(x) ? ['process output'] : []), ...(seen.some(h => h.includes(x)) ? ['an HTTP answer'] : [])];
  check(`4 no secret in ${files.length} state/log files, ${seen.length} HTTP answers or the process output`, leaks.length === 0, leaks.map(k => `${k} in ${where(secrets[k].find(x => x && haystack.includes(x))).join('+')}`).join('; ') || files.map(f => f.split('/').pop()).join(' '));
  const act = readFileSync(PATHS.activity, 'utf8');
  check('4 a token pasted into a command is redacted in the activity log', act.includes('[REDACTED]') && !act.includes(r2.access_token));
  c2.close?.();

  // 7. closing the panel: its pipe ends -> gateway AND tunnel stop
  g.child.kill('SIGTERM'); await until(() => g.child.exitCode !== null || g.child.signalCode !== null);
  const bin = T('sec-cf-'); const cf = join(bin, 'cloudflared');
  writeFileSync(cf, '#!/bin/sh\necho "INF |  https://sec-test-tunnel.trycloudflare.com  |" >&2\necho "INF Registered tunnel connection" >&2\nexec sleep 300\n'); chmodSync(cf, 0o755);
  writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'quick' }, projectRoots: [PROJ] }));
  const panelKey = randomBytes(32).toString('hex');
  g = await start(['--control-stdin'], { key: panelKey, env: { CMCP_REMOTE_TEST: '1', CMCP_CLOUDFLARED: cf } });
  const tpid = await until(() => readJSON(PATHS.status)?.tunnel?.pid);
  check('7 setup: gateway and its tunnel run', alive(g.child.pid) && !!tpid && alive(tpid), `tunnel pid ${tpid}`);
  g.child.stdin.end();                                                  // = the panel window closes (the app quits, its pipe ends)
  const stopped = await until(() => !alive(g.child.pid) && !alive(tpid), 6000);
  check('7 closing the panel stops the gateway AND the tunnel', !!stopped);
} catch (e) { check('no unexpected error', false, e.stack); }
finally {
  try { g?.child.kill('SIGKILL'); } catch { /* */ }
  try { execFileSync('/usr/bin/security', ['delete-generic-password', '-s', SVC, '-a', 'store-key'], { stdio: 'ignore' }); } catch { /* none */ }
}
console.log(`\n${results.filter(r => r.c).length}/${results.length} passed`);
console.log(fails.length ? `DUMPET: ${fails.length} - ${fails.join(' | ')}` : 'ALT BESTAAET');
process.exit(fails.length ? 1 : 0);
