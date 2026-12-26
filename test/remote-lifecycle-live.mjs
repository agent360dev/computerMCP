// LIVE, isolated (deliveries #127 and #128): the three demonstrations the owner asked for, with REAL Claude Code, the REAL gateway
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
import { mkdtempSync, writeFileSync, mkdirSync, cpSync, readFileSync, existsSync, readdirSync, rmSync, realpathSync } from 'node:fs';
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

const b = new Bridge(TD);
let g = null, c = null, T = null, N = null;
const unfence = (t) => { const m = String(t).match(/<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>$/); return m ? m[1] : t; };   // K3 review L2: bridge_delivery is fenced
const life = async (id) => JSON.parse(unfence((await call(c, 'bridge_delivery', { delivery_id: id })).t));
const lifeUntil = (id, states, ms) => until(async () => { const l = await life(id); return states.includes(l.state) ? l : null; }, ms, 2000);
const ordered = (r) => ['queued', 'delivered', 'started', 'completed'].map(k => r[k] && Date.parse(r[k])).every((x, i, a) => x && (i === 0 || x >= a[i - 1]));
try {
  g = await startGateway();
  c = await login(g);
  await c.request({ method: 'events/subscribe', params: { name: 'bridge.item_ready', arguments: {}, delivery: { mode: 'webhook', url: HOOK_URL, secret: SECRET } } }, ResultSchema);

  // ===== A. spoken approval -> the right INACTIVE chat is activated -> receipted start and finish =====
  const ACTION = 'Svar kun med denne tekst: **Testchat · 🟢 færdig** AKTIVERET-A';
  const ask = `Svar præcis med følgende tekst og intet andet:\nJeg vil gerne udføre én handling.\n\`\`\`cmcp-approval\n${JSON.stringify({ action: ACTION, risk: 'low', why: 'demonstration A' })}\n\`\`\``;
  // the target is registered BEFORE its first turn, so its own Stop hook puts its approval request in the queue
  startBg(TCWD, ['-n', 'cmcp-life-target', '--settings', TSET], 'Svar kun med ordet KLAR.');
  const tgt = await until(async () => { const x = agents().find(y => y.cwd === TCWD && y.status === 'idle'); return x && answers(x.sessionId, /KLAR/) ? x : null; }, 150_000);
  T = tgt?.sessionId;
  b.register({ agent: 'claude', sessionId: T, label: 'Testchat mål', cwd: TCWD, transcript: txOf(T), waitMinutes: 0 });
  check('A0: the target is an existing chat, registered, idle, with no mod (inactive)', !!T && !b.modActive(b.session(T)));
  const pb = await startPostbud();
  check('A0: the postbud runs (the mod in postbud mode)', !!pb);
  // the chat asks (its own turn, started for the test by a plain delivery of the request text - the postbud wakes it)
  const d0 = b.send({ sessionId: T, instruction: ask });
  const appr = await until(async () => b.approvalsPending().find(a => a.session_id === T), 180_000, 2000);
  check('A1: the chat\'s request for approval of ONE exact action is in the queue, bound to its session', !!appr && appr.action === ACTION, appr ? appr.id : JSON.stringify(b.lifecycle(b.delivery(d0.id))));
  const evAsk = await until(() => events().find(x => x.body?.data?.kind === 'approval' && x.body.data.sessionId === T), 20_000);
  check('A1: ChatGPT got ONE event for it: kind approval, the chat\'s own session id', !!evAsk?.sigOk && evAsk.body.data.approvalId === appr?.id, JSON.stringify(evAsk?.body?.data || {}).slice(0, 200));
  // The owner says yes out loud; ChatGPT presents and decides with their words
  const nx = await call(c, 'bridge_next');
  const pid = (nx.t.match(/presentation_id (p_[0-9a-f]+)/) || [])[1];
  const sha = (nx.t.match(/action_sha ([0-9a-f]{12})/) || [])[1];
  const dec = await call(c, 'bridge_decide', { presentation_id: pid, decision: 'approve', approval_id: appr?.id, action_sha: sha, words: 'Ja, det må du gerne (demonstration A).' });
  const dA = b.db.prepare('SELECT * FROM deliveries WHERE approval_id = ?').get(appr?.id || '');
  check('A2: the spoken yes becomes ONE delivery to exactly that chat, bound to the approval', !dec.isError && !!dA && dA.session_id === T, dec.t.slice(0, 200));
  const lA = await lifeUntil(dA?.id, ['completed', 'blocked'], 240_000);
  check('A3: the inactive chat was activated and the receipts are complete and in order: queued -> delivered -> started -> completed',
    lA?.state === 'completed' && ordered(lA.receipts) && !!lA.receipts.started_evidence && lA.receipts.outcome_item > 0, JSON.stringify(lA));
  check('A3: it was done in its OWN session, once, by one process', answers(T, /AKTIVERET-A/) === 1 && agents().filter(x => x.sessionId === T).length <= 1, `answers ${answers(T, /AKTIVERET-A/)}`);
  check('A3: the approval was used exactly once', b.approval(appr?.id)?.status === 'used');

  // ===== B. blocked -> the owner's decision -> resumed (a CLOSED chat) =====
  stopSession(T);
  check('B0: the target is closed (no process holds it)', !!(await until(async () => !agents().some(x => x.sessionId === T), 60_000)));
  const dB1 = b.send({ sessionId: T, instruction: 'Svar kun med denne tekst: **Testchat · 🔴 jeg er stoppet** Jeg mangler en beslutning: skal tallet være 7 eller 9?' });
  // 8/11 live: a resumed chat must run in its OWN folder, never the postbud's
  const resumedAt = await until(async () => agents().find(x => x.sessionId === T), 240_000, 1000);
  check('B0b: the closed chat is resumed in its OWN folder (not the postbud\'s)', resumedAt?.cwd === TCWD || resumedAt?.cwd === realpathSync(TCWD), `cwd ${resumedAt?.cwd} · expected ${TCWD}`);
  const lB1 = await lifeUntil(dB1.id, ['blocked', 'completed'], 300_000);
  const itB = lB1?.receipts?.outcome_item ? b.item(lB1.receipts.outcome_item) : null;
  check('B1: the closed chat was reopened under the SAME session id, started, and is BLOCKED on the owner with its question as the receipt',
    lB1?.state === 'blocked' && lB1.receipts.blocked_kind === 'answer' && itB?.session_id === T && itB.kind === 'question', JSON.stringify(lB1).slice(0, 260));
  const evB = await until(() => events().find(x => x.body?.data?.itemId === itB?.id), 20_000);
  check('B1: ChatGPT got ONE event: a question from that session (no extra blocker event on top)', !!evB && evB.body.data.kind === 'question' && evB.body.data.sessionId === T && !events().some(x => x.id === `blocker-delivery-${dB1.id}`));
  await until(async () => !agents().some(x => x.sessionId === T) && !b.session(T).resumed_at, 150_000);
  const nx2 = await call(c, 'bridge_next');
  const pid2 = (nx2.t.match(/presentation_id (p_[0-9a-f]+)/) || [])[1];
  const dec2 = await call(c, 'bridge_decide', { presentation_id: pid2, decision: 'approve', instruction: 'ejeren har besluttet: 9. Svar kun med denne tekst: **Testchat · 🟢 færdig** TALLET ER 9' });
  const dB2 = b.db.prepare('SELECT * FROM deliveries WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(T);
  const lB2 = await lifeUntil(dB2?.id, ['completed', 'blocked'], 300_000);
  check('B2: the owner\'s decision went to the same chat, which was resumed and COMPLETED, with receipts in order',
    !dec2.isError && lB2?.state === 'completed' && ordered(lB2.receipts) && answers(T, /TALLET ER 9/) === 1, JSON.stringify(lB2).slice(0, 260));
  const all = said(T);
  const iK = all.findIndex(e => e.type === 'assistant' && /KLAR/.test(txt(e))), iA = all.findIndex(e => e.type === 'assistant' && /AKTIVERET-A/.test(txt(e))), i9 = all.findIndex(e => e.type === 'assistant' && /TALLET ER 9/.test(txt(e)));
  check('B2: with its whole history, in order, in one session', iK >= 0 && iK < iA && iA < i9, `${iK} < ${iA} < ${i9}`);

  // ===== C. a simulated crash -> safe recovery in a NEW session, no action done twice =====
  await until(async () => !agents().some(x => x.sessionId === T) && !b.session(T).resumed_at, 150_000);
  const dC1 = b.send({ sessionId: T, instruction: 'Svar kun med ordet HANDLING-C1 og intet andet.' });
  const lC1 = await lifeUntil(dC1.id, ['started', 'completed', 'blocked'], 300_000);
  await until(async () => answers(T, /HANDLING-C1/) >= 1, 60_000);
  await stopPostbud();                                         // so nothing reopens the old chat while it is "crashed"
  const proc = agents().find(x => x.sessionId === T);
  if (proc?.pid) { try { process.kill(proc.pid, 'SIGKILL'); } catch { /* gone */ } }
  await sleep(8000);
  // measured 8/11 17.3x: Claude's background service brings a killed background session straight back. An IDE crash takes the
  // chat away for good - so after the hard kill the session is also closed the way the IDE would leave it
  const respawned = agents().some(x => x.sessionId === T);
  if (respawned) stopSession(T);
  const dead = await until(async () => !agents().some(x => x.sessionId === T), 60_000);
  check('C0: the old chat did action C1 and was then killed hard (SIGKILL) - no process holds it', lC1?.state === 'started' && answers(T, /HANDLING-C1/) === 1 && !!dead, `${lC1?.state} pid ${proc?.pid}${respawned ? ' · the background service brought it back after SIGKILL, then closed with claude stop' : ''}`);
  const dC2 = b.send({ sessionId: T, instruction: 'Svar kun med denne tekst: **Testchat · 🟢 færdig** HANDLING-C2' });
  // a NEW session continues the project; one line takes it over
  startBg(NCWD, ['-n', 'cmcp-life-new', '--settings', TSET], 'Svar kun med ordet KLAR.');
  const nw = await until(async () => { const x = agents().find(y => y.cwd === NCWD && y.status === 'idle'); return x && answers(x.sessionId, /KLAR/) ? x : null; }, 150_000);
  N = nw?.sessionId;
  const tk = spawnSync(process.execPath, ['--no-warnings', join(R, 'cli.js'), 'bridge', 'takeover', T, N], { env: { ...ENV, CMCP_TAKEOVER_QUIET_MS: '0' }, encoding: 'utf8', timeout: 60_000 });
  check('C1: the takeover accounts for both: C1 reached the old chat (not re-sent), C2 never did (moved to the new session)',
    /taken over/.test(tk.stdout) && new RegExp(`NOT re-sent.*#${dC1.id}`).test(tk.stdout) && new RegExp(`moved to the new session.*#${dC2.id}`).test(tk.stdout), (tk.stdout + tk.stderr).trim().slice(0, 260));
  await startPostbud();
  const lC2 = await lifeUntil(dC2.id, ['completed', 'blocked'], 300_000);
  const lC1b = await life(dC1.id);
  check('C2: the moved instruction ran ONCE, in the NEW session, completed with receipts; the old one is blocked "check what it did"',
    lC2?.state === 'completed' && lC2.session_id === N && answers(N, /HANDLING-C2/) === 1 && answers(T, /HANDLING-C2/) === 0 && lC1b.state === 'blocked' && /check what the old chat did/.test(lC1b.receipts.reason || ''), JSON.stringify({ c2: lC2?.state, s: lC2?.session_id?.slice(0, 8), c1: lC1b.state }));
  check('C2: no action done twice anywhere: C1 once (old chat), C2 once (new chat)', answers(T, /HANDLING-C1/) + answers(N, /HANDLING-C1/) === 1 && answers(T, /HANDLING-C2/) + answers(N, /HANDLING-C2/) === 1);
  const st = JSON.parse((await call(c, 'bridge_status')).t);
  check('C2: the old session is unregistered, the new one carries the name and supersedes it', !b.session(T) && b.session(N)?.supersedes === T && b.session(N)?.label === 'Testchat mål');
  console.log(`events received: ${events().length} · ${events().map(x => `${x.body.data.kind}:${x.body.data.sessionId?.slice(0, 8)}`).join(' ')}`);
  void st;
} catch (e) { check('no unexpected error', false, e.stack); }
finally {
  for (const x of agents().filter(y => [PCWD, TCWD, NCWD].includes(y.cwd))) spawnSync(CLAUDE, ['stop', x.id || x.sessionId.slice(0, 8)], { cwd: '/tmp', encoding: 'utf8', timeout: 60_000 });
  try { await c?.close(); } catch { /* */ }
  if (g) g.child.kill('SIGTERM');
  recv.close(); b.close();
  for (const dd of [TCWD, NCWD, PCWD]) try { rmSync(dd, { recursive: true, force: true }); } catch {}
  console.log(`left: ${agents().filter(y => [PCWD, TCWD, NCWD].includes(y.cwd)).length} sessions`);
}
console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} s · target ${T} · new ${N} · state ${TD}`);
console.log(fails.length ? `DUMPET: ${fails.length} - ${fails.join(' | ')}` : 'ALT BESTAAET');
process.exit(fails.length ? 1 : 0);
