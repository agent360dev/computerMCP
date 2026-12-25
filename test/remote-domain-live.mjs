// LIVE: your fixed address (CMCP_REMOTE_HOST, e.g. remote.example.com) through your real named Cloudflare tunnel.
// A throwaway gateway (test state, fixture project only, Terminal off) runs behind the tunnel; every request
// goes to Cloudflare's own address for that host (resolved via 1.1.1.1, as any outside client does),
// so a stale DNS cache on this Mac cannot fake a result. Then STOP, and the domain must stop reaching the Mac.
//   CMCP_REMOTE_HOST=<your host> node test/remote-domain-live.mjs

import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import https from 'node:https';
import { Resolver } from 'node:dns/promises';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOST = process.env.CMCP_REMOTE_HOST, BASE = `https://${HOST}`;
if (!HOST) { console.log('SPRUNGET OVER: set CMCP_REMOTE_HOST to your fixed Remote hostname - proved nothing, not passed'); process.exit(0); }
const T = (p) => mkdtempSync(join('/tmp', p));
const REMOTE_DIR = T('dom-r-');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const { signPayload, readJSON, PATHS } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 200) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn().catch(() => null); if (v) return v; await sleep(1000); } return null; };

const r = new Resolver(); r.setServers(['1.1.1.1']);
const IP = (await r.resolve4(HOST))[0];
/// One HTTPS request to Cloudflare's address with SNI + Host = HOST.
function req(path, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const q = https.request({ host: IP, servername: HOST, port: 443, path, method, headers: { host: HOST, 'user-agent': 'computer-mcp-domain-test', ...headers }, timeout: 20_000 }, (res) => {
      let data = ''; res.on('data', d => { data += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    q.on('error', reject); q.on('timeout', () => q.destroy(new Error('timeout')));
    if (body) q.write(body); q.end();
  });
}
const form = (o) => new URLSearchParams(o).toString();
const rpc = async (token, sid, msg) => {
  const res = await req('/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(sid ? { 'mcp-session-id': sid } : {}) }, body: JSON.stringify(msg) });
  const text = res.body.includes('data:') ? res.body.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5)).pop() : res.body;
  return { res, json: text ? JSON.parse(text) : null };
};

const PROJ = T('dom-p-'); mkdirSync(join(PROJ, 'demo')); execFileSync('git', ['-C', join(PROJ, 'demo'), 'init', '-q']);
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'named', publicUrl: BASE }, projectRoots: [PROJ], extraRedirectOrigins: ['http://127.0.0.1:1'] }));
const KEY = randomBytes(32);
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'),
  CMCP_STATE_DIR: T('dom-s-'), CMCP_STATUS_IKON: '0', CMCP_WHITEBOARD_DIR: T('dom-w-') };
let seq = 10; const approvals = {};
const control = () => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals })));

const before = await req('/healthz').catch(e => ({ status: e.message }));
check(`before: ${HOST} exists at Cloudflare but reaches nothing`, before.status === 530, before.status);
const gw = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: 'ignore' });
try {
  const st = await until(async () => { const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.tunnel?.state === 'connected' ? s : null; }, 60_000);
  check('the named tunnel connects with the token from the Keychain', !!st, st ? `tunnel pid ${st.tunnel.pid}` : JSON.stringify(readJSON(PATHS.status)?.tunnel));
  const h = await until(async () => { const x = await req('/healthz'); return x.status === 200 ? x : null; }, 60_000);
  check(`${BASE} reaches the gateway behind the tunnel (health check ok)`, !!h && JSON.parse(h.body).ok === true, h?.body);
  const online = await until(async () => readJSON(PATHS.status)?.online === true, 60_000);
  check('the gateway sees itself ONLINE through the fixed address (its own end-to-end check, public resolvers)', !!online);
  const meta = JSON.parse((await req('/.well-known/oauth-authorization-server')).body);
  const prm = JSON.parse((await req('/.well-known/oauth-protected-resource')).body);
  check('through the domain: issuer and resource are the fixed address', meta.issuer === `${BASE}/` && prm.resource === `${BASE}/mcp` && meta.authorization_response_iss_parameter_supported === true);
  const noTok = await req('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  check('through the domain: no credential -> 401', noTok.status === 401 && (noTok.headers['www-authenticate'] || '').includes(`${BASE}/.well-known/oauth-protected-resource/mcp`));
  const bad = await rpc('cmcpa_' + randomBytes(32).toString('base64url'), null, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
  check('through the domain: wrong credential -> 401', bad.res.status === 401);
  // A real login through the domain, approved as the panel would (signed with the test key).
  const reg = JSON.parse((await req('/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT (domain test)', redirect_uris: ['http://127.0.0.1:1/cb'] }) })).body);
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = (await req('/authorize?' + form({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://127.0.0.1:1/cb', code_challenge: challenge, code_challenge_method: 'S256', state: 's', resource: `${BASE}/mcp` }))).body;
  const wait = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pend = await until(async () => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id), 15_000);
  check('through the domain: the connection request reaches the panel, with a code to compare', !!pend && /^\d{3} \d{3}$/.test(pend.code), pend?.code);
  approvals[pend.requestId] = { decision: 'approve', scopes: ['read'], at: Date.now() }; control();
  const loc = new URL(await until(async () => JSON.parse((await req(wait)).body).location, 15_000));
  check('through the domain: approval completes the login, iss = the fixed address', loc.searchParams.get('iss') === `${BASE}/`);
  const tok = JSON.parse((await req('/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), code_verifier: verifier, redirect_uri: 'http://127.0.0.1:1/cb', client_id: reg.client_id, client_secret: reg.client_secret, resource: `${BASE}/mcp` }) })).body);
  const init = await rpc(tok.access_token, null, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'domain-test', version: '1' } } });
  const sid = init.res.headers['mcp-session-id'];
  await rpc(tok.access_token, sid, { jsonrpc: '2.0', method: 'notifications/initialized' });
  const call = await rpc(tok.access_token, sid, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'computer_mcp_status', arguments: {} } });
  check('through the domain: an authenticated MCP call -> "Computer MCP online"', /^Computer MCP online/.test(call.json?.result?.content?.[0]?.text || ''), call.json?.result?.content?.[0]?.text?.split('\n')[0]);
  // Emergency STOP: the domain must stop reaching the Mac
  execFileSync(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'stop'], { env: ENV });
  const gone = await until(async () => { const x = await req('/healthz'); return x.status !== 200 ? x : null; }, 30_000);
  check(`after STOP, ${HOST} no longer reaches the Mac`, !!gone, gone?.status);
} catch (e) { check('no unexpected error', false, e.stack); }
finally { try { gw.kill('SIGKILL'); } catch { /* */ } }
console.log(fails.length ? `\nDUMPET: ${fails.length} - ${fails.join(' | ')}` : '\nALT BESTAAET');
process.exit(fails.length ? 1 : 0);
