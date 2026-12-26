// MCP Events through the REAL gateway, end to end on this Mac only (8/11, delivery #76). Nothing leaves the machine:
// the callback is a receiver on 127.0.0.1, allowed only because this is a test run (CMCP_REMOTE_TEST=1 + CMCP_EVENTS_LOOPBACK=1).
//
// Plays ChatGPT: OAuth with PKCE (approved by a signed control file, as the panel does), initialize, events/list,
// events/subscribe (callback verification), then a new queue item -> one signed event at the receiver, exactly once.
// Also: OFF by default (no capability, method not found), a foreign callback host refused, a wrong challenge refused,
// nothing sent while remote access is off, unsubscribe stops it, the subscription file is sealed, and the sender's
// restart semantics (same event id re-sent, never an acknowledged one).

// 25/11 (tilstand-isoleret): en reserve, hvis en start nogensinde glemmer sin egen CMCP_STATE_DIR
import './egen-tilstand.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { randomBytes, createHash, createHmac } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = (p) => mkdtempSync(join('/tmp', p));
const REMOTE_DIR = T('cmr-ev-');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const SDK = (p) => join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', p);
const { signPayload, readJSON, PATHS } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const E = await import(join(ROOT, 'mcp-server', 'remote', 'events.js'));
const { Client } = await import(SDK('client/index.js'));
const { StreamableHTTPClientTransport } = await import(SDK('client/streamableHttp.js'));
const { ResultSchema } = await import(SDK('types.js'));

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 220) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 10_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };

// ---------- the sender's restart semantics, without a gateway (in-memory store standing in for the sealed file) ----------
{
  const raw = randomBytes(32), secret = 'whsec_' + raw.toString('base64');
  let file = null; const store = { load: () => file && JSON.parse(file), save: (o) => { file = JSON.stringify(o); } };
  const rows = [{ id: 1, kind: 'question', summary: 'a?', status: 'open', label: 'A' }, { id: 2, kind: 'done', summary: 'b', status: 'open', label: 'B' }];
  const seen = []; let answer = [200, 503];
  const fetchImpl = async (_u, o) => { const b = JSON.parse(o.body); if (b.type === 'verification') return new Response(JSON.stringify({ challenge: b.challenge }), { status: 200 });
    seen.push(o.headers['webhook-id']); return new Response('', { status: answer.shift() ?? 200 }); };
  const mk = () => new E.EventsHub({ enabled: true, store, items: (after) => rows.filter(r => r.id > after), maxItemId: () => 0, waiting: () => 2, fetchImpl, deliverOpts: { maxAttempts: 1 } });
  const h1 = mk();
  await h1.subscribe({ name: E.EVENT_NAME, arguments: {}, delivery: { mode: 'webhook', url: 'https://chatgpt.com/x', secret } }, 'c1');
  await h1.pump();
  const h2 = mk();                                           // "restart": a new hub over the same stored state
  await h2.pump();
  check('restart: an acknowledged event is never re-sent; the unacknowledged one is re-sent with the SAME event id; then the cursor moves',
    JSON.stringify(seen) === JSON.stringify(['item-1', 'item-2', 'item-2']) && Object.values(h2.subs)[0].cursor === 2, JSON.stringify(seen));
  check('a stored subscription keeps its secret only in the store the gateway seals (not in the activity text)', !!Object.values(JSON.parse(file).subs)[0].secret);
  // review #4: a subscription whose ChatGPT connection is gone ends - nothing is sent for it
  const posts = []; let ok = true;
  const h3 = new E.EventsHub({ enabled: true, store, items: (after) => [{ id: 9, kind: 'question', summary: 'x', status: 'open', label: 'C' }].filter(r => r.id > after), maxItemId: () => 0, waiting: () => 1,
    fetchImpl: async (_u, o) => { posts.push(o.headers['webhook-id']); return new Response('', { status: 200 }); }, clientOk: () => ok, deliverOpts: { maxAttempts: 1 } });
  ok = false; await h3.pump();
  check('review #4: a subscription whose connection is gone (revoked, STOP) is dropped by the sender - no event sent', Object.keys(h3.subs).length === 0 && posts.length === 0, JSON.stringify(posts));
  // review #7: the retry loop stops when remote access goes off / the subscription ends between attempts
  let n = 0; const r7 = await E.deliver({ id: 's', url: 'https://chatgpt.com/x', secret }, E.itemEvent({ id: 1, kind: 'question', summary: 's' }, { chat: 'c', waiting: 1 }),
    { fetchImpl: async () => { n++; return new Response('', { status: 503 }); }, sleep: async () => {}, stillOk: () => n < 2 });
  check('review #7: retries stop as soon as sending is no longer allowed', r7.status === 'stopped' && n === 2, JSON.stringify([r7, n]));
  // ===== #112 at the sender: pause, offline/reconnect, approval, blocker, restart =====
  {
    const raw2 = randomBytes(32), sec2 = 'whsec_' + raw2.toString('base64');
    let file2 = null; const st2 = { load: () => file2 && JSON.parse(file2), save: (o) => { file2 = JSON.stringify(o); } };
    const rows2 = [{ id: 1, kind: 'done', summary: 'trin færdigt', status: 'open', label: 'A' }, { id: 2, kind: 'question', summary: 'spørgsmål?', status: 'open', label: 'A' }];
    let paused = true, down = 0; const posts = [];
    const fx = async (_u, o) => { const b = JSON.parse(o.body); if (b.type === 'verification') return new Response(JSON.stringify({ challenge: b.challenge }), { status: 200 });
      posts.push({ id: o.headers['webhook-id'], kind: b.data?.kind }); if (down > 0) { down--; return new Response('', { status: 503 }); } return new Response('', { status: 200 }); };
    let blockers = [];
    const mk2 = () => new E.EventsHub({ enabled: true, store: st2, items: (after) => rows2.filter(r => r.id > after), maxItemId: () => 0, waiting: () => 2, fetchImpl: fx,
      paused: () => paused, approvalFor: (id) => (id === 3 ? { id: 'apr_x', risk: 'high' } : null), blockers: () => blockers, deliverOpts: { maxAttempts: 2, sleep: async () => {} }, throttle: { perMinute: 100, perHour: 1000 } });
    const k1 = mk2();
    await k1.subscribe({ name: E.EVENT_NAME, arguments: {}, delivery: { mode: 'webhook', url: 'https://chatgpt.com/x', secret: sec2 } }, 'c2');
    await k1.pump();
    check('#112 pause: while monitoring is paused nothing is sent and nothing moves', posts.length === 0 && Object.values(k1.subs)[0].cursor === 0, JSON.stringify(posts));
    paused = false; await k1.pump();
    check('#112 resume: every event held during the pause goes out, in order, once', JSON.stringify(posts.map(p => p.id)) === JSON.stringify(['item-1', 'item-2']) && posts[0].kind === 'report' && posts[1].kind === 'question', JSON.stringify(posts));
    rows2.push({ id: 3, kind: 'done', summary: 'må jeg?', status: 'open', label: 'B' }); posts.length = 0; down = 2;
    await k1.pump();                                       // the receiver is down: 2 attempts fail, nothing is lost
    const afterDown = Object.values(k1.subs)[0].cursor;
    await k1.pump();                                       // back up: the SAME event again
    check('#112 offline/reconnect: while the receiver is down the event is kept (cursor still), then delivered with the SAME id; it is an approval request',
      afterDown === 2 && posts.filter(p => p.id === 'item-3').length === 3 && posts[2].kind === 'approval' && Object.values(k1.subs)[0].cursor === 3, JSON.stringify(posts));
    posts.length = 0; blockers = [{ id: 41, error: 'approval apr_x: the hand-over did not complete', label: 'B' }];
    await k1.pump(); await k1.pump();
    // review 8/11 #4: a pause that comes WHILE an event is being retried stops the retries; the cursor stays and the same event
    // goes out after resume
    {
      let f3 = null; const st3 = { load: () => f3 && JSON.parse(f3), save: (o) => { f3 = JSON.stringify(o); } };
      let p3 = false; const posts3 = []; let fail3 = true;
      const fx3 = async (_u, o) => { const bb = JSON.parse(o.body); if (bb.type === 'verification') return new Response(JSON.stringify({ challenge: bb.challenge }), { status: 200 });
        posts3.push(o.headers['webhook-id']); if (fail3) { p3 = true; return new Response('', { status: 503 }); } return new Response('', { status: 200 }); };
      const k3 = new E.EventsHub({ enabled: true, store: st3, items: (after) => [{ id: 7, kind: 'done', summary: 'x', status: 'open', label: 'A', session_id: 's7' }].filter(r => r.id > after), maxItemId: () => 0, waiting: () => 1,
        fetchImpl: fx3, paused: () => p3, approvalFor: () => null, blockers: () => [], deliverOpts: { maxAttempts: 4, sleep: async () => {} }, throttle: { perMinute: 100, perHour: 1000 } });
      await k3.subscribe({ name: E.EVENT_NAME, arguments: {}, delivery: { mode: 'webhook', url: 'https://chatgpt.com/y', secret: sec2 } }, 'c3');
      await k3.pump();
      const during = posts3.length, cur = Object.values(k3.subs)[0].cursor;
      p3 = false; fail3 = false; await k3.pump();
      check('review #4: paused during a retry - no more attempts (1 of 4), cursor still; after resume the SAME event goes out',
        during === 1 && cur === 0 && posts3.length === 2 && posts3[1] === 'item-7' && Object.values(k3.subs)[0].cursor === 7, JSON.stringify({ during, cur, posts3 }));
    }
    const k2 = mk2(); await k2.pump();                    // a restart over the same sealed store
    check('#112 blocker: an instruction that could not be delivered is reported ONCE - not again on the next round, not after a restart',
      JSON.stringify(posts.map(p => [p.id, p.kind])) === JSON.stringify([['blocker-delivery-41', 'blocker']]), JSON.stringify(posts));
  }
}

// ---------- the receiver on this Mac: verifies like a Standard Webhooks consumer, answers the challenge ----------
const RAW = randomBytes(32), SECRET = 'whsec_' + RAW.toString('base64');
const got = []; let wrongChallenge = false, down = 0, hold = 0;
const recv = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
  const id = req.headers['webhook-id'], ts = req.headers['webhook-timestamp'];
  const sigOk = req.headers['webhook-signature'] === 'v1,' + createHmac('sha256', RAW).update(`${id}.${ts}.${b}`).digest('base64');
  const body = JSON.parse(b);
  got.push({ id, sigOk, sub: req.headers['x-mcp-subscription-id'], body });
  if (body.type === 'verification') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ challenge: wrongChallenge ? 'nope' : body.challenge })); }
  if (down > 0) { down--; got[got.length - 1].code = 503; res.writeHead(503); return res.end(); }
  got[got.length - 1].code = 200;
  if (hold > 0) return setTimeout(() => { try { res.writeHead(200); res.end(); } catch { /* the sender is gone */ } }, hold);
  res.writeHead(200); res.end(); }); });
await new Promise(r => recv.listen(0, '127.0.0.1', r));
const HOOK = `http://127.0.0.1:${recv.address().port}/hook`;

// ---------- the gateway, as in remote-gateway.mjs ----------
const KEY = randomBytes(32);
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_EVENTS_LOOPBACK: '1', CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'), CMCP_EVENTS_PER_MIN: '100',
  CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATE_DIR: T('cms-ev-'), CMCP_STATUS_IKON: '0' };
let seq = 100, approvals = {}, remoteEnabled = true;
const writeControl = (over = {}) => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals, ...over })));
const config = (events) => writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [REMOTE_DIR], extraRedirectOrigins: ['http://127.0.0.1:1'], ...(events ? { events } : {}) }));
async function startGateway() {
  try { execFileSync('rm', ['-f', PATHS.status]); } catch { /* none */ }
  const child = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; child.stderr.on('data', d => { err += d; });
  const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === child.pid && s.port ? s : null; }, 20_000);
  if (!st) throw new Error('gateway did not start: ' + err);
  return { child, base: `http://127.0.0.1:${st.port}` };
}
const stop = async (g) => { g.child.kill('SIGTERM'); await until(() => g.child.exitCode !== null || g.child.signalCode !== null, 5000); };
const b64u = (b) => Buffer.from(b).toString('base64url');
async function login(g) {
  const reg = await (await fetch(`${g.base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT (test)', redirect_uris: ['http://127.0.0.1:1/cb'], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  const verifier = b64u(randomBytes(32)), challenge = b64u(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://127.0.0.1:1/cb', code_challenge: challenge,
    code_challenge_method: 'S256', state: 's', scope: 'read execute', resource: `${g.base}/mcp` });
  const page = await (await fetch(`${g.base}/authorize?${q}`, { redirect: 'manual' })).text();
  const waitPath = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pending = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id));
  approvals = { ...approvals, [pending.requestId]: { decision: 'approve', scopes: ['read'], at: Date.now() } };
  writeControl();
  const loc = new URL(await until(async () => (await (await fetch(g.base + waitPath)).json()).location));
  const tok = await (await fetch(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), code_verifier: verifier,
      redirect_uri: 'http://127.0.0.1:1/cb', client_id: reg.client_id, client_secret: reg.client_secret, resource: `${g.base}/mcp` }) })).json();
  return connectWith(g, tok.access_token);
}
async function connectWith(g, token) {
  const c = new Client({ name: 'chatgpt-test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${g.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  c.token = token;
  return c;
}
/// The capabilities exactly as they go over the wire (the SDK's own client drops keys it does not know, such as events).
async function wireCapabilities(g, token) {
  const r = await fetch(`${g.base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } }) });
  const t = await r.text();
  const json = t.trim().startsWith('{') ? t : (t.split('\n').find(l => l.startsWith('data: ')) || 'data: {}').slice(6);
  return JSON.parse(json)?.result?.capabilities || {};
}
const rpc = (c, method, params = {}) => c.request({ method, params }, ResultSchema).then(r => ({ r }), e => ({ e }));

writeControl();
let g = null;
try {
  // ---------- OFF by default ----------
  config(null);
  g = await startGateway();
  let c = await login(g);
  const capsOff = await wireCapabilities(g, c.token);
  check('OFF by default: the gateway declares no events capability (raw initialize reply)', !!capsOff.tools && !('events' in capsOff), JSON.stringify(capsOff));
  const off = await rpc(c, 'events/list');
  check('OFF by default: events/list is "method not found"', off.e?.code === -32601, off.e?.message);
  await c.close(); await stop(g); g = null;
  check('OFF by default: nothing reached the receiver', got.length === 0);

  // ---------- ON (config.json events.enabled) ----------
  config({ enabled: true });
  g = await startGateway();
  c = await login(g);
  const capsOn = await wireCapabilities(g, c.token);
  check('ON: initialize declares the events capability (raw initialize reply)', JSON.stringify(capsOn.events) === '{}' && !!capsOn.tools, JSON.stringify(capsOn));
  const list = await rpc(c, 'events/list');
  const ev0 = list.r?.events?.[0];
  check('events/list: one event, bridge.item_ready, webhook delivery, input and payload schemas', list.r?.events?.length === 1 && ev0.name === 'bridge.item_ready' && ev0.delivery?.[0] === 'webhook' && !!ev0.inputSchema && !!ev0.payloadSchema, JSON.stringify(list.r || list.e?.message).slice(0, 200));

  const foreign = await rpc(c, 'events/subscribe', { name: 'bridge.item_ready', arguments: {}, delivery: { mode: 'webhook', url: 'https://evil.example/hook', secret: SECRET } });
  check('a callback that is not an OpenAI/ChatGPT host is refused before any request', foreign.e?.code === -32602 && got.length === 0, foreign.e?.message);
  wrongChallenge = true;
  const bad = await rpc(c, 'events/subscribe', { name: 'bridge.item_ready', arguments: {}, delivery: { mode: 'webhook', url: HOOK, secret: SECRET } });
  check('a callback that does not echo the challenge is refused: -32015 CallbackEndpointError, reason challenge_failed', bad.e?.code === -32015 && bad.e?.data?.reason === 'challenge_failed', JSON.stringify(bad.e?.data));
  wrongChallenge = false; got.length = 0;

  const b = new Bridge();
  b.register({ agent: 'claude', sessionId: 'sess-ev-1', label: 'Testchat', waitMinutes: 0 });
  b.enqueue({ agent: 'claude', sessionId: 'sess-ev-1', body: 'Gammel rapport fra før abonnementet.' });
  const sub = await rpc(c, 'events/subscribe', { name: 'bridge.item_ready', arguments: {}, delivery: { mode: 'webhook', url: HOOK, secret: SECRET } });
  const ver = got.find(x => x.body.type === 'verification');
  check('subscribe: verification POST signed with the given secret, carrying the new subscription id', ver?.sigOk && ver.sub === sub.r?.id && /^msg_verification_/.test(ver.id), JSON.stringify(ver && { id: ver.id, sub: ver.sub, sigOk: ver.sigOk }));
  check('subscribe: answers id, refreshBefore, cursor (= newest existing item: old items are not sent) and truncated',
    /^sub_/.test(sub.r?.id) && !isNaN(Date.parse(sub.r?.refreshBefore)) && sub.r?.cursor === String(b.maxItemId()) && sub.r?.truncated === false, JSON.stringify(sub.r || sub.e?.message));
  const sealed = readFileSync(PATHS.events, 'utf8');
  check('the subscription file is sealed: the secret and the callback are not readable in it', !sealed.includes('whsec_') && !sealed.includes('127.0.0.1') && JSON.parse(sealed).v === 1);

  got.length = 0;
  const { item } = b.enqueue({ agent: 'claude', sessionId: 'sess-ev-1', body: `Migrationen er klar. Skal jeg køre den? ${'detalje '.repeat(40)} SLUTMARKOER` });
  const hit = await until(() => got.find(x => x.id === `item-${item.id}`), 12_000);
  check('a new queue item -> one signed event at the callback: right id, subscription, chat name, kind, waiting count, the chat\'s own session id (#113)',
    hit?.sigOk && hit.sub === sub.r.id && hit.body.name === 'bridge.item_ready' && hit.body.data.itemId === item.id && hit.body.data.chat === 'Testchat' && hit.body.data.kind === 'question' && hit.body.data.waiting >= 1 && hit.body.data.sessionId === 'sess-ev-1' && hit.body.data.agent === 'claude',
    JSON.stringify(hit && { sigOk: hit.sigOk, data: hit.body.data }));
  check('the event carries only the minimum: a summary of at most 200 characters, never the full report',
    !!hit && hit.body.data.summary.length <= 200 && !JSON.stringify(hit.body).includes('SLUTMARKOER') && !('body' in hit.body.data), JSON.stringify(hit?.body?.data).slice(0, 120));
  await sleep(7000);                                   // two more sender rounds
  check('exactly once: no second event for the same item, and the item from before the subscription was never sent',
    got.filter(x => x.id === `item-${item.id}`).length === 1 && !got.some(x => x.body?.data?.summary?.startsWith('Gammel')), JSON.stringify(got.map(x => x.id)));

  // remote access off -> nothing is sent; on again -> it arrives
  remoteEnabled = false; writeControl();
  await sleep(1500);
  const { item: i2 } = b.enqueue({ agent: 'claude', sessionId: 'sess-ev-1', body: 'Rapport mens fjernadgang er slukket.' });
  await sleep(7000);
  check('remote access OFF: no event is sent', !got.some(x => x.id === `item-${i2.id}`), JSON.stringify(got.map(x => x.id)));
  remoteEnabled = true; writeControl();
  const late = await until(() => got.find(x => x.id === `item-${i2.id}`), 60_000);   // 4/12: 12 s was not enough at load 100-550 (memory pressure 4)
  check('remote access ON again: the waiting item is delivered (nothing lost)', !!late?.sigOk);
  // switching remote access off closed ChatGPT's MCP session (by design); it reconnects with the same login
  try { await c.close(); } catch { /* already closed */ }
  c = await connectWith(g, c.token);

  // ===== #112 through the real gateway and queue file =====
  const ids = (id) => got.filter(x => x.id === id);
  b.setMode('paused', 'test #112');
  const { item: p1 } = b.enqueue({ agent: 'claude', sessionId: 'sess-ev-1', body: 'Trin færdigt under pause (#112).' });
  await sleep(7000);
  const heldNone = ids(`item-${p1.id}`).length === 0;
  b.setMode('active');
  const p1got = await until(() => ids(`item-${p1.id}`).find(x => x.code === 200), 15_000);
  check('#112 gateway: paused -> the new event is held (none sent in 7 s); resumed -> it arrives (nothing lost)', heldNone && !!p1got, JSON.stringify(got.map(x => x.id)));
  down = 3;
  const { item: o1 } = b.enqueue({ agent: 'claude', sessionId: 'sess-ev-1', body: 'Rapport mens modtageren er nede (#112).' });
  const o1ok = await until(() => ids(`item-${o1.id}`).find(x => x.code === 200), 30_000);
  check('#112 gateway: receiver down 3 times -> retried with the SAME event id, delivered once it answers again', !!o1ok && ids(`item-${o1.id}`).length === 4 && ids(`item-${o1.id}`).filter(x => x.code === 200).length === 1, JSON.stringify(ids(`item-${o1.id}`).map(x => x.code)));
  const { item: a1 } = b.enqueue({ agent: 'claude', sessionId: 'sess-ev-1', body: 'Må jeg rydde op? (#112)' });
  const apr = b.requestApproval({ sessionId: 'sess-ev-1', itemId: a1.id, action: 'Mock-oprydning (#112, harmløs).', risk: 'high' });
  const a1got = await until(() => ids(`item-${a1.id}`).find(x => x.code === 200), 15_000);
  check('#112 gateway: an approval request is its own kind, with its id and risk', a1got?.body?.data?.kind === 'approval' && a1got.body.data.approvalId === apr.id && a1got.body.data.risk === 'high', JSON.stringify(a1got?.body?.data));
  const dF = b.send({ sessionId: 'sess-ev-1', instruction: 'En ordre der ikke kan leveres (#112).', repeat: true }); b.fail(dF.id, 'test blocker #112');
  const bgot = await until(() => ids(`blocker-delivery-${dF.id}`).find(x => x.code === 200), 15_000);
  check('#112 gateway: an instruction that could not be delivered is a blocker event', bgot?.body?.data?.kind === 'blocker' && bgot.body.data.deliveryId === dF.id, JSON.stringify(bgot?.body?.data));
  // crash in the middle of a delivery: the gateway is killed while the receiver has the event but has not answered
  hold = 6000;
  const { item: k1 } = b.enqueue({ agent: 'claude', sessionId: 'sess-ev-1', body: 'Hændelse midt i et nedbrud (#112).' });
  await until(() => ids(`item-${k1.id}`).length >= 1, 15_000);
  g.child.kill('SIGKILL'); await until(() => g.child.exitCode !== null || g.child.signalCode !== null, 5000);
  hold = 0;
  g = await startGateway();
  const again = await until(() => ids(`item-${k1.id}`).length >= 2 ? ids(`item-${k1.id}`) : null, 20_000);
  const { item: k2 } = b.enqueue({ agent: 'claude', sessionId: 'sess-ev-1', body: 'Første hændelse efter genstarten (#112).' });
  const k2got = await until(() => ids(`item-${k2.id}`).find(x => x.code === 200), 15_000);
  await sleep(4000);
  check('#112 gateway: after a hard crash mid-delivery the event is sent again with the SAME id (the receiver dedups on it), nothing lost; the next one goes once',
    !!again && again.every(x => x.id === `item-${k1.id}`) && !!k2got && ids(`item-${k2.id}`).length === 1, JSON.stringify([ids(`item-${k1.id}`).length, ids(`item-${k2.id}`).length]));
  try { await c.close(); } catch { /* old gateway */ }
  c = await connectWith(g, c.token);

  // unsubscribe -> nothing more
  const un = await rpc(c, 'events/unsubscribe', { name: 'bridge.item_ready', arguments: {}, delivery: { mode: 'webhook', url: HOOK } });
  const { item: i3 } = b.enqueue({ agent: 'claude', sessionId: 'sess-ev-1', body: 'Rapport efter afmelding.' });
  await sleep(7000);
  check('unsubscribe answers {} and stops the events', un.r && Object.keys(un.r).length === 0 && !got.some(x => x.id === `item-${i3.id}`), JSON.stringify(got.map(x => x.id)));
  const act = readFileSync(PATHS.activity, 'utf8');
  check('every subscription and every delivery is in the activity log, without the secret', /new subscription sub_/.test(act) && new RegExp(`item-${item.id} -> sub_[^:]+: acked`).test(act) && /ended by ChatGPT/.test(act) && !act.includes('whsec_'));
  b.close(); await c.close();
  // review #4: STOP ends every subscription - also those stored while events were switched OFF (the file goes)
  await stop(g); g = null;
  const sealedBefore = (() => { try { return readFileSync(PATHS.events, 'utf8').length; } catch { return 0; } })();
  config(null);
  g = await startGateway();
  writeControl({ stopEpoch: (await import('../mcp-server/remote/state.js')).remoteStopEpoch() + 1 });
  await until(() => g.child.exitCode !== null || g.child.signalCode !== null, 10_000);
  let gone = false; try { readFileSync(PATHS.events); } catch { gone = true; }
  check('review #4: an Emergency STOP with events switched off still deletes the stored subscriptions', sealedBefore > 0 && gone, `before ${sealedBefore} bytes, gone ${gone}`);
  g = null;
} catch (e) { check('no exception', false, e.stack); }
finally { if (g) await stop(g); recv.close(); }

console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK');
process.exit(fails.length ? 1 : 0);
