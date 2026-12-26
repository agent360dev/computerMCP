// LIVE, isolated (delivery #152): an approved instruction ACTIVATES its chat by itself. No postbud is started by hand: ChatGPT
// sends over MCP, the REAL gateway starts the REAL postbud on demand, and bridge_send's own answer carries the MEASURED receipt.
// (Header below shared with remote-lifecycle-live.mjs:) the three demonstrations the owner asked for, with REAL Claude Code, the REAL gateway
// (ChatGPT played over MCP with OAuth), the REAL hooks, the REAL postbud (the mod in postbud mode) and a test queue. Nothing
// live is touched: background sessions (no window), Haiku, plan mode, no MCP servers, none of the owner's settings; the target has
// only the bridge hooks on the test queue. The callback for events is a receiver on 127.0.0.1.
//   A. a spoken approval -> the right INACTIVE chat is activated -> receipted start and finish
//   B. blocked -> the owner's decision -> resumed (a CLOSED chat, same session, whole history)
//   C. a simulated crash (SIGKILL) -> safe recovery in a NEW session, no action done twice
//   CMCP_LIVE_CHAT_PARENT=<a trusted folder> node test/remote-lifecycle-live.mjs
// 25/11 (tilstand-isoleret): en reserve, hvis en start nogensinde glemmer sin egen CMCP_STATE_DIR
import './egen-tilstand.mjs';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, cpSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import http from 'node:http';
import { randomBytes, createHash, createHmac } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = process.env.CMCP_LIVE_SCRATCH || '/tmp';
const PARENT = process.env.CMCP_LIVE_CHAT_PARENT || SCRATCH; mkdirSync(PARENT, { recursive: true });
const TD = mkdtempSync(join(SCRATCH, 'life-state-'));
process.env.CMCP_REMOTE_DIR = TD;
const R = join(ROOT, 'mcp-server', 'remote');
const { Bridge, resolveClaude } = await import(join(R, 'bridge.js'));
const { signPayload, readJSON, PATHS } = await import(join(R, 'state.js'));
const SDK = (p) => join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', p);
const { Client } = await import(SDK('client/index.js'));
const { StreamableHTTPClientTransport } = await import(SDK('client/streamableHttp.js'));
const { ResultSchema } = await import(SDK('types.js'));
const CLAUDE = process.env.CMCP_TEST_CLAUDE || resolveClaude();
const HOOK = join(R, 'bridge-hook.js');

const fails = [], t0 = Date.now();
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 260) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms, every = 1000) => { const e = Date.now() + ms; while (Date.now() < e) { const v = await fn(); if (v) return v; await sleep(every); } return null; };
const agents = () => { try { return JSON.parse(execFileSync(CLAUDE, ['agents', '--json'], { cwd: '/tmp', encoding: 'utf8', timeout: 20_000 })); } catch { return []; } };

// ---------- the events receiver (ChatGPT's webhook stand-in) ----------
const RAW = randomBytes(32), SECRET = 'whsec_' + RAW.toString('base64');
const got = [];
const recv = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
  const id = req.headers['webhook-id'], ts = req.headers['webhook-timestamp'];
  const sigOk = req.headers['webhook-signature'] === 'v1,' + createHmac('sha256', RAW).update(`${id}.${ts}.${b}`).digest('base64');
  const body = JSON.parse(b); got.push({ id, sigOk, body, at: Date.now() });
  if (body.type === 'verification') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ challenge: body.challenge })); }
  res.writeHead(200); res.end(); }); });
await new Promise(r => recv.listen(0, '127.0.0.1', r));
const HOOK_URL = `http://127.0.0.1:${recv.address().port}/hook`;
const events = () => got.filter(x => x.body?.type !== 'verification');

// ---------- the gateway (events ON, Terminal access on), on the test queue ----------
const KEY = randomBytes(32);
const ENV = { ...process.env, CMCP_REMOTE_DIR: TD, CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_EVENTS_LOOPBACK: '1', CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'),
  CMCP_EVENTS_PER_MIN: '100', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATE_DIR: mkdtempSync(join(SCRATCH, 'life-cms-')), CMCP_STATUS_IKON: '0' };
delete ENV.CLAUDE_CODE_PLUGIN_DIRS;
const PBDIR = mkdtempSync(join(PARENT, 'act-postbud-'));
Object.assign(ENV, { CMCP_TEST_POSTBUD_REAL: '1', CMCP_POSTBUD_DIR: PBDIR, CMCP_POSTBUD_ONLY: 'Testchat', CMCP_POSTBUD_RESUME_CLOSED: '0', CMCP_POSTBUD_CHECK_MS: '5000' });
let seq = 100, approvals = {};
const writeControl = () => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: Date.now() + 3 * 3600_000, stopEpoch: 0, revokedClients: [], approvals })));
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [TD], extraRedirectOrigins: ['http://127.0.0.1:1'], events: { enabled: true } }));
writeControl();
const b64u = (b) => Buffer.from(b).toString('base64url');
async function startGateway() {
  const child = spawn(process.execPath, [join(R, 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; child.stderr.on('data', d => { err += d; });
  const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === child.pid && s.port ? s : null; }, 20_000, 200);
  if (!st) throw new Error('gateway did not start: ' + err);
  return { child, base: `http://127.0.0.1:${st.port}` };
}
async function login(g) {
  const reg = await (await fetch(`${g.base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT (lifecycle live)', redirect_uris: ['http://127.0.0.1:1/cb'], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  const verifier = b64u(randomBytes(32)), challenge = b64u(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://127.0.0.1:1/cb', code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'read execute', resource: `${g.base}/mcp` });
  const page = await (await fetch(`${g.base}/authorize?${q}`, { redirect: 'manual' })).text();
  const waitPath = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pending = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id), 10_000, 200);
  approvals = { ...approvals, [pending.requestId]: { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() } }; writeControl();
  const loc = new URL(await until(async () => (await (await fetch(g.base + waitPath)).json()).location, 10_000, 200));
  const tok = await (await fetch(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), code_verifier: verifier, redirect_uri: 'http://127.0.0.1:1/cb', client_id: reg.client_id, client_secret: reg.client_secret, resource: `${g.base}/mcp` }) })).json();
  const c = new Client({ name: 'chatgpt-lifecycle-live', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${g.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  return c;
}
const call = async (c, name, args = {}) => { const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 120_000 }); return { ...r, t: r.content.map(x => x.text || '').join('\n') }; };

// ---------- the chats: target(s) with only the bridge hooks, and the postbud (the mod in postbud mode) ----------
const NOMCP = join(TD, 'nomcp.json'); writeFileSync(NOMCP, '{"mcpServers":{}}');
const q = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;
const hookCmd = (m) => `CMCP_REMOTE_DIR=${q(TD)} ${q(process.execPath)} --no-warnings ${q(HOOK)} ${m}`;
const TSET = join(TD, 'target-settings.json');
writeFileSync(TSET, JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: hookCmd('claude-prompt'), timeout: 10 }] }],
  Stop: [{ hooks: [{ type: 'command', command: hookCmd('claude-stop'), timeout: 120 }] }] } }));
const MOD = join(TD, 'mod'); cpSync(join(R, 'bridge-mod'), MOD, { recursive: true });
const TCWD = mkdtempSync(join(PARENT, 'life-target-')), NCWD = mkdtempSync(join(PARENT, 'life-new-')), PCWD = mkdtempSync(join(PARENT, 'life-postbud-'));
writeFileSync(join(MOD, 'local.json'), JSON.stringify({ remoteDir: TD, hook: HOOK, node: process.execPath, postbud: true, postbudCwd: PCWD, postbudOnly: 'Testchat', resumeClosed: true, claude: CLAUDE }));
const cleanEnv = { ...process.env }; delete cleanEnv.CMCP_REMOTE_DIR; delete cleanEnv.CLAUDE_CODE_PLUGIN_DIRS;
const startBg = (cwd, extra, prompt) => spawnSync(CLAUDE, ['--bg', '--setting-sources', 'local', '--strict-mcp-config', '--mcp-config', NOMCP, '--model', 'haiku', '--permission-mode', 'plan', ...extra, prompt],
  { cwd, encoding: 'utf8', timeout: 60_000, env: cleanEnv });
const txOf = (sid) => { const d = join(homedir(), '.claude', 'projects'); for (const p of readdirSync(d)) { const f = join(d, p, `${sid}.jsonl`); if (existsSync(f)) return f; } return null; };
const said = (sid) => { const f = sid && txOf(sid); return f ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []; };
const txt = (e) => JSON.stringify(e.message?.content ?? '');
// an answer that DID it - not the chat's echo of its own approval request (which quotes the action text)
const answers = (sid, re) => said(sid).filter(e => e.type === 'assistant' && re.test(txt(e)) && !/cmcp-approval/.test(txt(e))).length;
const stopSession = (sid) => { const x = agents().find(y => y.sessionId === sid); if (x) spawnSync(CLAUDE, ['stop', x.id || sid.slice(0, 8)], { cwd: '/tmp', encoding: 'utf8', timeout: 60_000 }); };
const startPostbud = async () => { startBg(PCWD, ['-n', 'cmcp-life-postbud', '--plugin-dir', MOD], 'Svar kun med ordet OK.'); return until(async () => agents().find(x => x.cwd === PCWD && x.status === 'idle'), 120_000); };
const stopPostbud = async () => { for (const x of agents().filter(y => y.cwd === PCWD)) spawnSync(CLAUDE, ['stop', x.id || x.sessionId.slice(0, 8)], { cwd: '/tmp', encoding: 'utf8', timeout: 60_000 }); return until(async () => !agents().some(y => y.cwd === PCWD), 60_000); };

const unfence = (t) => { const m = String(t).match(/<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>$/); return m ? m[1] : t; };   // K3 review L2: bridge_delivery is fenced
const life = async (id) => JSON.parse(unfence((await call(c, 'bridge_delivery', { delivery_id: id })).t));
const lifeUntil = (id, states, ms) => until(async () => { const l = await life(id); return states.includes(l.state) ? l : null; }, ms, 2000);
const ordered = (r) => ['queued', 'delivered', 'started', 'completed'].map(k => r[k] && Date.parse(r[k])).every((x, i, a) => x && (i === 0 || x >= a[i - 1]));
const b = new Bridge(TD);
let g = null, c = null, T = null;
const pbCwd = join(PBDIR, 'work');
try {
  g = await startGateway();
  c = await login(g);
  startBg(TCWD, ['-n', 'cmcp-act-target', '--settings', TSET], 'Svar kun med ordet KLAR.');
  const tgt = await until(async () => { const x = agents().find(y => y.cwd === TCWD && y.status === 'idle'); return x && answers(x.sessionId, /KLAR/) ? x : null; }, 150_000);
  T = tgt?.sessionId;
  b.register({ agent: 'claude', sessionId: T, label: 'Testchat aktivering', cwd: TCWD, transcript: txOf(T), waitMinutes: 0 });
  check('D0: an existing chat, open and idle, no mod - and NO postbud running', !!T && !b.modActive(b.session(T)) && !agents().some(x => x.cwd === pbCwd));
  const t0s = Date.now();
  const r = await call(c, 'bridge_send', { session_id: T, instruction: 'Svar kun med denne tekst: **Testchat · 🟢 færdig** AKTIVERET-D', wait_seconds: 90 });
  const d = b.db.prepare('SELECT * FROM deliveries WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(T);
  check('D1: bridge_send activated the chat by itself (the gateway started the postbud) and its OWN answer carries the measured receipt',
    !r.isError && /Verified: delivery #\d+ (started|completed)/.test(r.t) && agents().some(x => x.cwd === pbCwd), `${Math.round((Date.now() - t0s) / 1000)} s · ${r.t.split('\n').find(l => /Verified|NOT/.test(l)) || r.t.slice(0, 200)}`);
  const l = await lifeUntil(d?.id, ['completed', 'blocked'], 180_000);
  check('D2: completed in its OWN session, once, one process - receipts in order', l?.state === 'completed' && ordered(l.receipts) && answers(T, /AKTIVERET-D/) === 1 && agents().filter(x => x.sessionId === T).length === 1, JSON.stringify(l).slice(0, 220));
  const r2 = await call(c, 'bridge_send', { session_id: T, instruction: 'Svar kun med denne tekst: **Testchat · 🟢 færdig** AKTIVERET-D', wait_seconds: 5 });
  check('D3: the same approved text again is NOT delivered twice', /Not sent again/.test(r2.t) && answers(T, /AKTIVERET-D/) === 1, r2.t.slice(0, 140));
} catch (e) { check('no unexpected error', false, e.stack); }
finally {
  for (const x of agents().filter(y => [TCWD, pbCwd].includes(y.cwd))) spawnSync(CLAUDE, ['stop', x.id || x.sessionId.slice(0, 8)], { cwd: '/tmp', encoding: 'utf8', timeout: 60_000 });
  try { await c?.close(); } catch { /* */ }
  if (g) g.child.kill('SIGTERM');
  recv.close(); b.close();
  for (const dd of [TCWD, NCWD, PCWD, PBDIR]) try { rmSync(dd, { recursive: true, force: true }); } catch {}
  console.log(`left: ${agents().filter(y => [TCWD, pbCwd].includes(y.cwd)).length} sessions`);
}
console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} s · target ${T} · state ${TD}`);
console.log(fails.length ? `DUMPET: ${fails.length} - ${fails.join(' | ')}` : 'ALT BESTAAET');
process.exit(fails.length ? 1 : 0);
