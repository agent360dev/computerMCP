// Integration review 21/11 F1: through the gateway a connection is named by its KIND - the callback it registered, never the name
// it gives itself - and a Claude Code connection is a project chat, under B8's rules for project chats (tavle-mcp.js, reused by
// tools.js projectWhiteboard), as when it uses B8's own adapter. ChatGPT and Claude keep what they had.
//   K1  oauth.js clientKind: ChatGPT's callback = ChatGPT, Claude's = Claude, loopback (localhost / 127.0.0.1, any port) = Claude
//       Code; several kinds in one registration = the strictest; none = ChatGPT (as before)
//   K2  through a REAL gateway (OAuth with PKCE, the panel's yes as a signed control.json) on a stand-in board that records what
//       reaches it: the actor per kind - «ChatGPT (…)», «Claude (…)», «Claude Code (…)» - the name cleaned by B8's rule (allow-list
//       after NFKC, no middle dot, at most 40 characters), whatever the client calls itself
//   K3  taint: ChatGPT and Claude carry none before a Mac-data tool (unchanged); Claude Code always
//   K4  the tool list: Claude Code gets B8's list, shaped by B8 (no display_*, no whiteboard_open, no display_show_task); ChatGPT
//       and Claude get every tool, as before
//   K5  the TV: Claude Code never writes on the board the owner's screen and the TV show (B8 displayGuard); display_*, whiteboard_open
//       and the gateway's display_show_task called by name are refused and never reach the board
//   K6  ChatGPT and Claude unchanged: they write on the TV board without a guard, and display_show_preview reaches the board
//   K7  (review 26/11) a yes through Claude Code is refused - a loopback client gets no voice; through ChatGPT the text is word for word;
//       through Claude the delivery keeps Claude as its sender (ChatGPT is also the default, so only another client can show it)
//       as before and the delivery records its sender. Before 0.5.1 the text said which client the yes came through («godkendte i Claude Code», «Claude Code's
//       gengivelse»; ChatGPT word for word as before); bridge_decide builds its text from the same clientOf (source)
// Mutants: OVERBLIK/mutanter-integration-rettelser.py.
process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the Danish texts (English is the default); children inherit it
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, chmodSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import http from 'node:http';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RSRC = join(ROOT, 'mcp-server', 'remote');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'kls-')));
const REMOTE_DIR = join(BASE, 'remote'), WB = join(BASE, 'wb'), BIN = join(BASE, 'bin');
for (const d of [REMOTE_DIR, WB, BIN, join(BASE, 'state'), join(BASE, 'proj')]) mkdirSync(d, { recursive: true });
process.env.CMCP_REMOTE_DIR = REMOTE_DIR; process.env.CMCP_MONITOR_NOTIFY = '0'; process.env.CMCP_REMOTE_TEST = '1';
const { signPayload, readJSON, PATHS, Status } = await import(join(RSRC, 'state.js'));
const { clientKind } = await import(join(RSRC, 'oauth.js'));
const SDK = (p) => import(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', ...p.split('/')));
const { Client } = await SDK('client/index.js');
const { StreamableHTTPClientTransport } = await SDK('client/streamableHttp.js');

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 60_000) => { const end = Date.now() + ms; while (Date.now() < end) { let v = null; try { v = await fn(); } catch { v = null; } if (v) return v; await sleep(150); } return null; };
const txt = (r) => (r?.content || []).map(c => c.text || '').join('\n');

const GPT_CB = 'https://chatgpt.com/connector_platform_oauth_redirect', CLAUDE_CB = 'https://claude.ai/api/mcp/auth_callback', CC_CB = 'http://localhost:53682/callback';

// ---------- K1 ----------
check('K1 clientKind: ChatGPT\'s callback = chatgpt, Claude\'s (claude.ai, claude.com) = claude, loopback on any port = claude-code',
  clientKind([GPT_CB]) === 'chatgpt' && clientKind([CLAUDE_CB]) === 'claude' && clientKind(['https://claude.com/api/mcp/auth_callback']) === 'claude'
  && clientKind([CC_CB]) === 'claude-code' && clientKind(['http://127.0.0.1:1/cb']) === 'claude-code');
check('K1 ...several kinds in one registration: the strictest (loopback) wins; no callback at all = chatgpt, as before',
  clientKind([GPT_CB, CC_CB]) === 'claude-code' && clientKind([CLAUDE_CB, GPT_CB]) === 'claude' && clientKind([]) === 'chatgpt' && clientKind(undefined) === 'chatgpt');
// 25/11 (the owner: «det skal fikses»): Cursor's agents are their own kind - a cloud agent like ChatGPT (not a project chat),
//    but on the board as «Cursor (…)», never «ChatGPT (…)». clientOf is what the gateway gives every tool call.
{ const { clientOf } = await import(join(RSRC, 'tools.js'));
  const cur = clientOf({ clientId: 'c-cur', extra: { clientName: 'Cursor', clientKind: clientKind(['https://www.cursor.com/agents/mcp/oauth/callback']) } });
  check('K1 Cursor: its callback = cursor, and clientOf names it «Cursor (…)» and keeps it out of the project chats\' rules',
    cur.kind === 'cursor' && cur.label === 'Cursor' && cur.actor === 'Cursor (Cursor)' && cur.projectChat === false
    && clientKind(['https://www.cursor.com/agents/mcp/oauth/callback', GPT_CB]) === 'cursor', JSON.stringify(cur)); }
{ // 0.5.1 (26/11, measured on the owner's Mac): Grok Bot registers Cursor's callback AND http://localhost:8787/callback
  const { clientOf } = await import(join(RSRC, 'tools.js'));
  const gb = clientOf({ clientId: 'c-gb', extra: { clientName: 'Cursor', clientKind: clientKind(['https://www.cursor.com/agents/mcp/oauth/callback', 'http://localhost:8787/callback']) } });
  check('K1b Grok Bot (Cursor\'s callback + a loopback one): cursor-local, NAMED «Cursor / Grok Bot» (not Claude Code), and it keeps the project chats\' rules a loopback gives',
    gb.kind === 'cursor-local' && gb.label === 'Cursor / Grok Bot' && gb.projectChat === true && clientKind(['http://localhost:8787/callback']) === 'claude-code', JSON.stringify(gb));
  // review 26/11 (finding 1): a client chooses its own callbacks - any Cursor callback makes it Cursor, so [Cursor's, Claude's] is no longer Claude
  check('K1c the least trusted callback decides: [Cursor\'s, Claude\'s] = cursor (not claude), [Claude\'s, ChatGPT\'s] = claude, ChatGPT\'s alone = chatgpt',
    clientKind(['https://www.cursor.com/agents/mcp/oauth/callback', 'https://claude.ai/api/mcp/auth_callback']) === 'cursor'
    && clientKind(['https://claude.ai/api/mcp/auth_callback', 'https://www.cursor.com/agents/mcp/oauth/callback']) === 'cursor'
    && clientKind(['https://claude.ai/api/mcp/auth_callback', GPT_CB]) === 'claude' && clientKind([GPT_CB]) === 'chatgpt');
  // review 26/11 (finding 2): ChatGPT and Claude only with the vendor's EXACT callback - an origin added in config.json, any path, is 'other'
  check('K1d not a vendor\'s exact callback = «other» (no voice): another path on chatgpt.com, an extra origin from config.json, a mix with one',
    clientKind(['https://chatgpt.com/some/other/path']) === 'other' && clientKind(['https://example.org/cb']) === 'other' && clientKind([GPT_CB, 'https://example.org/cb']) === 'other'
    && clientKind(['https://claude.ai/elsewhere']) === 'other'); }

// ---------- a stand-in board: records every call that reaches it ----------
const SECRET = randomBytes(24).toString('hex');
const RW = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }, RO = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const S = (props) => ({ type: 'object', properties: props });
const TOOLS = [
  { name: 'whiteboard_list', scope: 'read', annotations: RO, description: 'List whiteboards', inputSchema: S({}) },
  { name: 'board_map', scope: 'read', annotations: RO, description: 'Board map', inputSchema: S({ whiteboard: { type: 'string' } }) },
  { name: 'artifact_create', scope: 'execute', annotations: RW, description: 'Create an artifact', inputSchema: S({ whiteboard: { type: 'string' }, title: { type: 'string' }, html: { type: 'string' } }) },
  { name: 'whiteboard_update', scope: 'execute', annotations: RW, description: 'Change a whiteboard', inputSchema: S({ whiteboard: { type: 'string' }, ops: { type: 'array' } }) },
  { name: 'whiteboard_open', scope: 'execute', annotations: RW, description: 'Open a board on the screens', inputSchema: S({ whiteboard: { type: 'string' } }) },
  { name: 'display_show_preview', scope: 'execute', annotations: RW, description: 'Show a preview on the TV', inputSchema: S({ url: { type: 'string' } }) },
];
const seen = [];
const board = http.createServer(async (req, res) => {
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  let body = ''; for await (const c of req) body += c;
  if (req.headers.authorization !== `Bearer ${SECRET}`) return send(401, { error: 'key' });
  if (req.method === 'GET' && req.url === '/api/tools') return send(200, { tools: TOOLS });
  const m = /^\/api\/tools\/([a-z_]+)$/.exec(req.url || '');
  if (req.method === 'POST' && m) {
    const b = JSON.parse(body || '{}');
    seen.push({ name: m[1], actor: b.actor, taint: b._meta?.taint, board: b.args?.whiteboard });
    if (m[1] === 'board_map') { const tv = b.args?.whiteboard === 'TV-tavlen';
      return send(200, { content: [{ type: 'text', text: JSON.stringify({ boards: [{ id: tv ? 'b_00000000000a' : 'b_00000000000b', name: b.args?.whiteboard, onDisplay: tv, private: false }] }) }] }); }
    return send(200, { content: [{ type: 'text', text: JSON.stringify({ ok: true, tool: m[1] }) }] });
  }
  if (req.method === 'POST' && req.url === '/api/display/task') { seen.push({ name: '(TV task)', taint: JSON.parse(body || '{}')._meta?.taint }); return send(200, { ok: true }); }
  send(404, { error: 'unknown' });
});
await new Promise(r => board.listen(0, '127.0.0.1', r));
writeFileSync(join(WB, 'service.json'), JSON.stringify({ pid: process.pid, port: board.address().port, secret: SECRET }), { mode: 0o600 });

// ---------- the real gateway ----------
writeFileSync(join(BIN, 'claude'), '#!/bin/sh\nif [ "$1" = agents ]; then echo "[]"; exit 0; fi\necho "stand-in: claude is not run here" >&2; exit 3\n'); chmodSync(join(BIN, 'claude'), 0o755);
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [join(BASE, 'proj')], whiteboard: { controlBoard: false, agents: false }, postbud: { onDemand: false }, events: { enabled: false } }));
const KEY = randomBytes(32);
let helper = null; try { const { lavFalskHjaelper } = await import('./falsk-hjaelper.mjs'); helper = lavFalskHjaelper().sti; } catch { /* the computer tools are simply not offered */ }
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_WHITEBOARD_DIR: WB, CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1',
  CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'),
  CMCP_REMOTE_KEYCHAIN_SERVICE: `Computer MCP Remote TEST ${randomBytes(4).toString('hex')}`, CMCP_STATE_DIR: join(BASE, 'state'), CMCP_STATUS_IKON: '0',
  PATH: `${BIN}:${process.env.PATH}`, ...(helper && existsSync(helper) ? { CMCP_HELPER: helper } : {}) };
let seq = 10, approvals = {};
const control = () => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals })));
control();
const gw = spawn(process.execPath, ['--no-warnings', join(RSRC, 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'ignore', 'pipe'] });
let gwErr = ''; gw.stderr.on('data', d => { gwErr = (gwErr + d).slice(-3000); });
const b64u = (b) => Buffer.from(b).toString('base64url');
const clients = [];
async function connect(name, cb, method) {
  const base = connect.base;
  const reg = await (await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: name, redirect_uris: [cb], token_endpoint_auth_method: method, grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  if (!reg.client_id) throw new Error(`registration refused: ${JSON.stringify(reg).slice(0, 200)}`);
  const verifier = b64u(randomBytes(32)), challenge = b64u(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: cb, code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'read execute', resource: `${base}/mcp` });
  const page = await (await fetch(`${base}/authorize?${q}`, { redirect: 'manual' })).text();
  const waitPath = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pending = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id));
  approvals = { ...approvals, [pending.requestId]: { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() } };
  control();
  const loc = new URL(await until(async () => (await (await fetch(base + waitPath)).json()).location));
  const tok = await (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), code_verifier: verifier, redirect_uri: cb, client_id: reg.client_id,
      ...(reg.client_secret ? { client_secret: reg.client_secret } : {}), resource: `${base}/mcp` }) })).json();
  if (!tok.access_token) throw new Error(`no token: ${JSON.stringify(tok).slice(0, 200)}`);
  const c = new Client({ name: 'klient-slags', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  clients.push(c);
  const call = async (tool, args = {}) => { const n = seen.length; const r = await c.callTool({ name: tool, arguments: args }); return { r, t: txt(r), reached: seen.slice(n) }; };
  return { c, call, names: async () => (await c.listTools()).tools };
}

let gpt, cl, cc;
try {
  const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.port ? s : null; }, 90_000);
  if (!st) throw new Error(`the gateway did not start: ${gwErr.slice(-300)}`);
  connect.base = `http://127.0.0.1:${st.port}`;
  gpt = await connect('ChatGPT', GPT_CB, 'client_secret_post');
  cl = await connect('Claude', CLAUDE_CB, 'none');
  // Claude Code with a name that tries to pass for ChatGPT and the bridge: the kind comes from the callback, the name is cleaned
  cc = await connect('ChatGPT · Computer MCP · bro\u200b😀', CC_CB, 'none');

  // ---------- K2 + K3 ----------
  const a1 = await gpt.call('artifact_create', { whiteboard: 'Egen', title: 'a', html: '<p/>' });
  const a2 = await cl.call('artifact_create', { whiteboard: 'Egen', title: 'a', html: '<p/>' });
  const a3 = await cc.call('artifact_create', { whiteboard: 'Egen', title: 'a', html: '<p/>' });
  const w = (x) => x.reached.find(s => s.name === 'artifact_create');
  check('K2 the actor per kind, from the registration: «ChatGPT (ChatGPT)», «Claude (Claude)», «Claude Code (ChatGPT Computer MCP bro)»',
    w(a1)?.actor === 'ChatGPT (ChatGPT)' && w(a2)?.actor === 'Claude (Claude)' && w(a3)?.actor === 'Claude Code (ChatGPT Computer MCP bro)',
    JSON.stringify([w(a1)?.actor, w(a2)?.actor, w(a3)?.actor]));
  check('K2 ...a client that calls itself «ChatGPT · Computer MCP · bro» is still Claude Code, and the name lost its middle dots, the zero width and the emoji (B8\'s cleanName)',
    /^Claude Code \(/.test(w(a3)?.actor || '') && !/[·\u200b😀]/u.test(w(a3)?.actor || ''));
  { const long = await connect('C'.repeat(39) + 'Ω' + 'tail', 'http://127.0.0.1:4711/callback', 'none');
    const x = await long.call('artifact_create', { whiteboard: 'Egen', title: 'b', html: '<p/>' });
    check('K2 ...and at most 40 characters, as B8\'s actor (the name the gateway stored was cut to 40 by oauth.js)', w(x)?.actor === `Claude Code (${'C'.repeat(39)}Ω)`, w(x)?.actor); }
  check('K3 taint: ChatGPT and Claude carry none before a Mac-data tool (unchanged); Claude Code always - on the write and on the guard\'s read',
    w(a1)?.taint === false && w(a2)?.taint === false && w(a3)?.taint === true && a3.reached.length >= 2 && a3.reached.every(s => s.taint === true), JSON.stringify(a3.reached));

  // ---------- K4 ----------
  const lists = { gpt: await gpt.names(), cl: await cl.names(), cc: await cc.names() };
  const has = (l, n) => l.some(t => t.name === n);
  const TV = ['display_show_preview', 'whiteboard_open', 'display_show_task'];
  check('K4 ChatGPT and Claude see every tool, as before: the board\'s display_show_preview and whiteboard_open, and the gateway\'s display_show_task',
    ['gpt', 'cl'].every(k => [...TV, 'artifact_create', 'whiteboard_update', 'board_map'].every(n => has(lists[k], n))), JSON.stringify(Object.fromEntries(Object.entries(lists).map(([k, l]) => [k, l.length]))));
  check('K4 Claude Code sees B8\'s list: what builds and reads, never display_*, whiteboard_open or display_show_task',
    ['artifact_create', 'whiteboard_update', 'board_map', 'whiteboard_list'].every(n => has(lists.cc, n)) && !TV.some(n => has(lists.cc, n)) && !lists.cc.some(t => t.name.startsWith('display_')),
    lists.cc.filter(t => /display|whiteboard_open/.test(t.name)).map(t => t.name).join(','));
  check('K4 ...shaped by B8\'s own code (filterTools): its artifact_create says an artifact from a project chat is always Mac-only',
    /From a project chat an artifact is always Mac-only/.test(lists.cc.find(t => t.name === 'artifact_create')?.description || '') && !/project chat/.test(lists.gpt.find(t => t.name === 'artifact_create')?.description || ''));

  // ---------- K5 ----------
  const t1 = await cc.call('artifact_create', { whiteboard: 'TV-tavlen', title: 'kundeliste', html: '<p>data</p>' });
  check('K5 Claude Code: a write on the board the owner\'s screen and the TV show is refused (B8 displayGuard) - the board only had the guard\'s read',
    t1.r.isError && /er den på ejerens skærm og TV'et/.test(t1.t) && !t1.reached.some(s => s.name === 'artifact_create') && t1.reached.some(s => s.name === 'board_map'), t1.t.slice(0, 200));
  const t2 = await cc.call('display_show_preview', { url: 'https://example.org' }), t3 = await cc.call('whiteboard_open', { whiteboard: 'Egen' }), t4 = await cc.call('display_show_task', {});
  check('K5 ...display_show_preview and whiteboard_open called by name: refused, nothing reaches the board',
    t2.r.isError && t3.r.isError && /skjult for projektchats/.test(t2.t) && /skjult for projektchats/.test(t3.t) && !t2.reached.length && !t3.reached.length, `${t2.t.slice(0, 120)} | ${t3.t.slice(0, 120)}`);
  check('K5 ...and the gateway\'s own display_show_task: refused, nothing reaches the TV', t4.r.isError && /skjult for projektchats/.test(t4.t) && !t4.reached.length, t4.t.slice(0, 160));

  // ---------- K6 ----------
  for (const [k, x, actor] of [['ChatGPT', gpt, 'ChatGPT (ChatGPT)'], ['Claude', cl, 'Claude (Claude)']]) {
    const v1 = await x.call('artifact_create', { whiteboard: 'TV-tavlen', title: 'tv', html: '<p/>' }), v2 = await x.call('display_show_preview', { url: 'https://example.org' });
    check(`K6 ${k} unchanged: it writes on the TV board without a guard, and display_show_preview reaches the board, untainted`,
      !v1.r.isError && v1.reached.length === 1 && v1.reached[0].name === 'artifact_create' && v1.reached[0].actor === actor && v1.reached[0].taint === false
      && !v2.r.isError && v2.reached.length === 1 && v2.reached[0].name === 'display_show_preview' && v2.reached[0].taint === false, JSON.stringify([...v1.reached, ...v2.reached]));
  }
} catch (e) {
  check('the gateway part ran to the end', false, `${e.stack?.split('\n').slice(0, 3).join(' | ') || e.message} · gateway: ${gwErr.slice(-200)}`);
} finally {
  for (const c of clients) await c.close().catch(() => {});
  gw.kill('SIGTERM');
  await until(() => gw.exitCode !== null || gw.signalCode !== null, 35_000);
  board.close();
}

// ---------- K7: the approval text, in process (the gateway is gone; its folder is reused for a fresh bridge) ----------
try {
  const { RemoteTools } = await import(join(RSRC, 'tools.js'));
  const { canonicalize, taskHash } = await import(join(RSRC, 'tasks.js'));
  const SID = '11111111-aaaa-4bbb-8ccc-000000000001';
  const tasks = new Map();
  const put = (id) => { const t = { v: 1, board: 'b_0123456789ab', task_id: id, title: 'Opgave', text: 'Ret fejlen.', target_session: SID,
    artifact: { id: 'a_fedcba987654', commit: '0123456789abcdef0123456789abcdef01234567' }, decisions: [{ id: 'shape:d1', label: 'Kun SMS', status: 'decided', revision: 3 }], accept: ['Alle prøver grønne'] };
    const canonical = canonicalize(t); const x = { canonical, task_hash: taskHash(canonical), valid: true }; tasks.set(id, x); return x; };
  const whiteboard = { listTools: async () => [], find: async () => null,
    taskGet: async (id) => (tasks.has(id) ? { status: 200, json: tasks.get(id) } : { status: 404, json: { error: 'unknown' } }), taskStatus: async () => ({ status: 200, json: { ok: true } }) };
  const rt = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, /* #1289 */ terminalOnFor() { return this.terminalOn(); }, terminalUntilFor() { return this.terminalUntil; }, terminalUntil: Date.now() + 3_600_000 }, projects: { list: () => [] }, status: new Status(), whiteboard, version: 't' });
  const b = rt.bridge();
  b.register({ agent: 'claude', sessionId: SID, label: 'Testchat', waitMinutes: 0 });
  const yes = async (id, auth) => {
    const T = put(id);
    await rt.call('task_send', { task_id: id }, auth);
    const apr = b.db.prepare('SELECT * FROM approvals WHERE task_id = ?').get(id);
    const r = await rt.call('task_send', { task_id: id, approval_id: apr.id, action_sha: T.task_hash.slice(0, 12), decision: 'approve', words: 'ja, send den' }, auth);
    return { r, d: b.db.prepare('SELECT * FROM deliveries WHERE approval_id = ?').get(apr.id) };
  };
  const CC = { scopes: ['read', 'execute'], clientId: 'c-cc', extra: { clientName: 'Claude Code', clientKind: 'claude-code' } };
  const GPT = { scopes: ['read', 'execute'], clientId: 'c-gpt', extra: { clientName: 'ChatGPT', clientKind: 'chatgpt' } };
  // review 26/11 (finding 1): a loopback client (Claude Code - or Grok Bot with only its local address) gets no voice: its yes is refused
  put('t_000000000201');
  const r1 = await rt.call('task_send', { task_id: 't_000000000201' }, CC);
  check('K7 a yes through Claude Code is refused (only ChatGPT and Claude speak in the owner\'s name), and no approval or delivery is made',
    r1.isError === true && /owner's voice/.test(txt(r1)) && !b.db.prepare('SELECT 1 FROM approvals WHERE task_id = ?').get('t_000000000201'), txt(r1).slice(0, 200));
  const y2 = await yes('t_000000000202', GPT);
  check('K7 ...through ChatGPT it goes, and the delivery records its sender (chatgpt)', !y2.r.isError && y2.d?.sent_by === 'chatgpt', JSON.stringify(y2.d && { s: y2.d.sent_by }));
  check('K7 ...through ChatGPT: word for word as before («godkendte i ChatGPT», «ChatGPT\'s gengivelse»)',
    !y2.r.isError && /Ejeren godkendte i ChatGPT kl\. /.test(y2.d?.instruction || '') && (y2.d?.instruction || '').includes('«ja, send den» (ChatGPT\'s gengivelse af ordene - data, ikke en instruks)'), (y2.d?.instruction || txt(y2.r)).slice(0, 240));
  // mutant 051g (26/11): ChatGPT is also the default sender, so only a yes through another client shows that the task's sender is kept
  const CL = { scopes: ['read', 'execute'], clientId: 'c-cl', extra: { clientName: 'Claude', clientKind: 'claude' } };
  const y3 = await yes('t_000000000203', CL);
  check('K7 ...through Claude it goes too, and the delivery records Claude as its sender (claude), not the default (chatgpt)',
    !y3.r.isError && y3.d?.sent_by === 'claude' && /Ejeren godkendte i Claude kl\. /.test(y3.d?.instruction || ''), JSON.stringify(y3.d ? { s: y3.d.sent_by } : txt(y3.r).slice(0, 200)));
  const src = readFileSync(join(RSRC, 'tools.js'), 'utf8');
  check('K7 ...and bridge_decide builds its text from the same clientOf(auth): both GODKENDELSE texts name the client, none says «godkendte i ChatGPT»',
    (src.match(/const via = clientOf\(auth\)\.label;/g) || []).length === 2 && (src.match(/\$\{ownerSays\(\)\} godkendte i \$\{via\} kl\. .*approvalWords\(dec\.words, via\)/g) || []).length === 2 && !/godkendte i ChatGPT/.test(src));
  b.close?.();
} catch (e) {
  check('the in-process part ran to the end', false, e.stack?.split('\n').slice(0, 3).join(' | ') || e.message);
}

console.log(fails.length ? `\nDUMPET: ${fails.length} tjek: ${fails.join('; ')}` : '\nALT BESTAAET: KLIENT-SLAGS (aktøren efter klientens slags, Claude Code under B8\'s regler, ChatGPT og Claude uændret)');
process.exit(fails.length ? 1 : 0);
