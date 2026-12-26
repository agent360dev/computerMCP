// The doorbell, end to end on this Mac only (8/11, deliveries #113 and #117). Nothing leaves the machine: the callback is a
// receiver on 127.0.0.1, allowed only because this is a test run (CMCP_REMOTE_TEST=1 + CMCP_EVENTS_LOOPBACK=1).
//
// The REAL gateway (cli.js serve), the REAL hook process (bridge-hook.js, as Claude Code runs it) and the REAL CLI
// (cli.js bridge takeover). ChatGPT is played over the real MCP protocol (OAuth + PKCE, events/subscribe, signed webhooks):
//   a chat taken over in a new session after a crash -> a step does not ring -> a 🟡 rings ONE event naming the chat's own
//   session (and the one it took over from) -> ChatGPT reads THAT chat -> answers the SAME session -> the chat's next turn
//   gets exactly that instruction -> its 🟢 answer rings and is shown as the delivery's answer -> paused: nothing; resumed: it
//   arrives -> an approval request is its own kind -> an instruction to the OLD session is refused and names the new one.
// Optional: CMCP_TEST_BIG_DIR=<dir> also reads a synthetic 530 MB conversation through bridge_read (measured 8/11: the old
// code failed above ~512 MB), on a disk with room; the file is deleted afterwards.

import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { execFileSync } from 'node:child_process';
import { testRuntime } from './fixtures/bro-runtime.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, utimesSync, openSync, writeSync, closeSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { randomBytes, createHash, createHmac } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIG_DIR = process.env.CMCP_TEST_BIG_DIR;                 // preserve the explicit, optional large-file test
const run = testRuntime('doorbell-'), { spawn, temp: T } = run;
const REMOTE_DIR = T('cmr-db-');
const PROJECTS = T('cmr-db-proj-');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
process.env.CMCP_CLAUDE_PROJECTS = PROJECTS;
const SDK = (p) => join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', p);
const { signPayload, readJSON, PATHS } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { Client } = await import(SDK('client/index.js'));
const { StreamableHTTPClientTransport } = await import(SDK('client/streamableHttp.js'));

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 240) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 12_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };

// ---------- two conversations on disk: the OLD chat (closed by the crash) and the NEW session that continues it ----------
const OLD = 'a1a1a1a1-0000-4000-8000-00000000001a', NEW = 'b2b2b2b2-0000-4000-8000-00000000002b';
const PDIR = join(PROJECTS, '-tmp-projekt-x'); mkdirSync(PDIR, { recursive: true });
const TX = (id) => join(PDIR, `${id}.jsonl`);
const line = (who, text) => JSON.stringify(who === 'user' ? { type: 'user', message: { role: 'user', content: text } } : { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n';
writeFileSync(TX(OLD), line('user', 'Byg migrationen til projekt X.') + line('assistant', 'Jeg er i gang med migrationen.'));
const halfHourAgo = (Date.now() - 30 * 60_000) / 1000; utimesSync(TX(OLD), halfHourAgo, halfHourAgo);
writeFileSync(TX(NEW), line('user', 'Genoptagelse efter IDE-crashet. Fortsæt projekt X.'));

// ---------- the receiver on this Mac (ChatGPT's webhook endpoint stand-in) ----------
const RAW = randomBytes(32), SECRET = 'whsec_' + RAW.toString('base64');
const got = [];
const recv = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
  const id = req.headers['webhook-id'], ts = req.headers['webhook-timestamp'];
  const sigOk = req.headers['webhook-signature'] === 'v1,' + createHmac('sha256', RAW).update(`${id}.${ts}.${b}`).digest('base64');
  if (!sigOk) { res.writeHead(401); return res.end(); }
  const body = JSON.parse(b);
  got.push({ id, sigOk, body });
  if (body.type === 'verification') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ challenge: body.challenge })); }
  res.writeHead(200); res.end(); }); });
run.defer(() => { recv.closeAllConnections?.(); recv.close(); });
await new Promise((r, reject) => { recv.once('error', reject); recv.listen(0, '127.0.0.1', r); });
const HOOK_URL = `http://127.0.0.1:${recv.address().port}/hook`;
const events = () => got.filter(x => x.body?.type !== 'verification');

// Calibrate the receiver before the real gateway uses it. Signing covers all
// three fields: changing any one must be refused, with nothing accepted/queued.
const probeBody = JSON.stringify({ type: 'verification', challenge: 'signature-control' });
const probeId = 'signature-control', probeTime = String(Math.floor(Date.now() / 1000));
const probeSig = 'v1,' + createHmac('sha256', RAW).update(`${probeId}.${probeTime}.${probeBody}`).digest('base64');
for (const [name, id, ts, body, sig] of [
  ['missing', probeId, probeTime, probeBody, ''],
  ['wrong key', probeId, probeTime, probeBody, 'v1,' + Buffer.alloc(32).toString('base64')],
  ['changed id', 'changed', probeTime, probeBody, probeSig],
  ['changed timestamp', probeId, String(Number(probeTime) - 1), probeBody, probeSig],
  ['changed body', probeId, probeTime, probeBody.replace('signature-control', 'forged'), probeSig],
]) {
  const before = got.length;
  const res = await fetch(HOOK_URL, { method: 'POST', body, headers: { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': sig } });
  await res.text();
  check(`C5 signature rejects ${name}`, res.status === 401 && got.length === before, `HTTP ${res.status}, accepted ${got.length - before}`);
}
const signed = await fetch(HOOK_URL, { method: 'POST', body: probeBody,
  headers: { 'webhook-id': probeId, 'webhook-timestamp': probeTime, 'webhook-signature': probeSig } });
const signedBody = await signed.json();
check('C5 control a valid signature accepts the challenge', signed.status === 200 && signedBody.challenge === 'signature-control' && got.at(-1)?.sigOk);
got.length = 0;

// ---------- the gateway, events ON, Terminal access on (bridge_send needs it) ----------
const KEY = randomBytes(32);
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_CLAUDE_PROJECTS: PROJECTS, CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_TEST_TRUST_HOOK: '1', CMCP_EVENTS_LOOPBACK: '1',
  CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'), CMCP_EVENTS_PER_MIN: '100', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATE_DIR: T('cms-db-'), CMCP_STATUS_IKON: '0' };
let seq = 100, approvals = {};
const writeControl = () => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: Date.now() + 30 * 60_000, stopEpoch: 0, revokedClients: [], approvals })));
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [REMOTE_DIR], extraRedirectOrigins: ['http://127.0.0.1:1'], events: { enabled: true } }));
writeControl();
async function startGateway() {
  try { execFileSync('rm', ['-f', PATHS.status]); } catch { /* none */ }
  const child = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; child.stderr.on('data', d => { err += d; });
  const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === child.pid && s.port ? s : null; }, 20_000);
  if (!st) throw new Error('gateway did not start: ' + err);
  return { child, base: `http://127.0.0.1:${st.port}` };
}
const b64u = (b) => Buffer.from(b).toString('base64url');
async function login(g) {
  const reg = await (await fetch(`${g.base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT (doorbell test)', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  const verifier = b64u(randomBytes(32)), challenge = b64u(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', code_challenge: challenge,
    code_challenge_method: 'S256', state: 's', scope: 'read execute', resource: `${g.base}/mcp` });
  const page = await (await fetch(`${g.base}/authorize?${q}`, { redirect: 'manual' })).text();
  const waitPath = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pending = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id));
  approvals = { ...approvals, [pending.requestId]: { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() } };
  writeControl();
  const loc = new URL(await until(async () => (await (await fetch(g.base + waitPath)).json()).location));
  const tok = await (await fetch(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), code_verifier: verifier,
      redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', client_id: reg.client_id, client_secret: reg.client_secret, resource: `${g.base}/mcp` }) })).json();
  const c = new Client({ name: 'chatgpt-doorbell-test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${g.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  return c;
}
const call = async (c, name, args = {}) => { const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 90_000 }); return { ...r, t: r.content.map(x => x.text || '').join('\n') }; };
/// The chat's own hook, as Claude Code runs it (stdin JSON).
function hook(mode, input) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'bridge-hook.js'), mode], { env: { ...ENV, CLAUDE_CODE_ENTRYPOINT: 'claude-vscode', CMCP_HIDDEN_RUN: '' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', d => { out += d; });
    p.stdin.end(JSON.stringify(input));
    p.on('exit', (code) => resolve({ code, out }));
  });
}
/// One finished turn of the NEW chat: its message goes into its conversation, then the Stop hook runs.
const turn = (text) => { appendFileSync(TX(NEW), line('assistant', text)); return hook('claude-stop', { session_id: NEW, transcript_path: TX(NEW), cwd: PDIR, last_assistant_message: text }); };
const cli = (...a) => { try { return execFileSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', ...a], { env: ENV, encoding: 'utf8' }); } catch (e) { return String(e.stdout || '') + String(e.stderr || ''); } };

let g = null;
try {
  g = await startGateway();
  const c = await login(g);
  const b = new Bridge();

  // 1. the crash: the old chat is registered; the new session takes it over with ONE line (the real CLI)
  b.register({ agent: 'claude', sessionId: OLD, label: 'Projekt X', cwd: PDIR, transcript: TX(OLD), waitMinutes: 0 });
  const dry = cli('takeover', OLD, NEW, '--dry-run');
  check('takeover --dry-run says what it would do and changes nothing', /would: Projekt X/.test(dry) && !!b.session(OLD) && !b.session(NEW), dry.trim());
  const tk = cli('takeover', OLD, NEW);
  const sNew = b.session(NEW);
  check('takeover: the new session carries the name, its own conversation, and supersedes the old; the old is unregistered, its file kept',
    /taken over/.test(tk) && sNew?.label === 'Projekt X' && sNew.supersedes === OLD && sNew.transcript === TX(NEW) && !b.session(OLD) && readFileSync(TX(OLD), 'utf8').includes('migrationen'), tk.trim());

  // 2. ChatGPT subscribes
  const sub = await c.request({ method: 'events/subscribe', params: { name: 'bridge.item_ready', arguments: {}, delivery: { mode: 'webhook', url: HOOK_URL, secret: SECRET } } },
    (await import(SDK('types.js'))).ResultSchema);
  check('subscribe: ChatGPT is subscribed', /^sub_/.test(sub?.id || ''), JSON.stringify(sub));

  // 3. a step the chat goes on from: NOT a doorbell
  await turn('Jeg har læst skemaet og skriver nu migrationen.');
  await sleep(7000);
  const step = b.db.prepare('SELECT * FROM items WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(NEW);
  check('a step without a status rings nothing: no event in 7 s, kept as history with its text', events().length === 0 && step?.status === 'closed' && /^trin:/.test(step.close_reason), JSON.stringify(events().map(x => x.id)));

  // 4. the chat needs a decision: ONE event naming its own session and the one it took over
  await turn('**Projekt X · 🟡 venter dit valg**\n| Task | Dit valg |\n|---|---|\n| Kør migrationen | «ja» |\nSkal jeg køre migrationen mod testdatabasen?');
  const e1 = await until(() => events().find(x => x.body?.data?.sessionId === NEW));
  const d1 = e1?.body?.data || {};
  check('a 🟡 rings ONE signed event: kind question, the chat\'s own sessionId, agent, supersedes = the old session, its name',
    e1?.sigOk && d1.kind === 'question' && d1.sessionId === NEW && d1.agent === 'claude' && d1.supersedes === OLD && d1.chat === 'Projekt X', JSON.stringify(d1));
  check('the event carries only the minimum (no full message, no transcript)', !!e1 && typeof d1.summary === 'string' && d1.summary.length <= 200 && !('body' in d1) && !('transcript' in d1), JSON.stringify(d1).slice(0, 160));

  // 5. ChatGPT reads THAT chat, by the session id in the event
  const rd = await call(c, 'bridge_read', { session_id: d1.sessionId, limit: 5 });
  check('ChatGPT reads the chat named in the event: its real conversation, newest message included', /Genoptagelse efter IDE-crashet/.test(rd.t) && /venter dit valg/.test(rd.t), rd.t.slice(0, 200));

  // 6. ChatGPT answers the SAME session (after the owner's yes - here: the test)
  const snd = await call(c, 'bridge_send', { session_id: d1.sessionId, item_id: d1.itemId, instruction: 'Ja, kør migrationen mod testdatabasen (dørklokke-test).' });
  const dl = b.db.prepare('SELECT * FROM deliveries WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(NEW);
  check('bridge_send to the session from the event: one delivery to exactly that session', !snd.isError && dl?.session_id === NEW && /dørklokke-test/.test(dl.instruction), snd.t.slice(0, 200));

  // 7. the chat's next turn takes exactly that instruction (the prompt hook), once; its answer rings and is the delivery's answer
  const pr = await hook('claude-prompt', { session_id: NEW, transcript_path: TX(NEW), cwd: PDIR, prompt: 'ejeren: fortsæt' });
  const ctx = pr.out ? JSON.parse(pr.out)?.hookSpecificOutput?.additionalContext || '' : '';
  check('the chat\'s next turn gets exactly that instruction, named with its delivery number', ctx.includes('dørklokke-test') && ctx.includes(`#${dl.id}`) && b.delivery(dl.id).status === 'handed_over', ctx.slice(0, 160));
  const pr2 = await hook('claude-prompt', { session_id: NEW, transcript_path: TX(NEW), cwd: PDIR, prompt: 'ejeren: og så?' });
  check('...and only once: the following turn gets nothing', !pr2.out || !String(JSON.parse(pr2.out)?.hookSpecificOutput?.additionalContext || '').includes('dørklokke-test'));
  got.length = 0;
  await turn('**Projekt X · 🟢 færdig**\nMigrationen er kørt mod testdatabasen: 3 tabeller, 0 fejl.');
  const e2 = await until(() => events().find(x => x.body?.data?.sessionId === NEW && x.body.data.kind === 'report'));
  const st = JSON.parse((await call(c, 'bridge_status')).t);
  const rec = (st.recent || []).find(x => x.delivery === dl.id);
  check('the 🟢 answer rings (a report with the session id), the delivery is confirmed, and its answer is the chat\'s own',
    !!e2 && b.delivery(dl.id).status === 'confirmed' && /Migrationen er kørt/.test(JSON.stringify(rec?.answer || '')), JSON.stringify({ ev: e2?.body?.data?.kind, status: b.delivery(dl.id).status, rec }).slice(0, 220));

  // 8. paused: nothing; resumed: it arrives, once
  await call(c, 'bridge_pause', { reason: 'dørklokke-test' });
  got.length = 0;
  await turn('**Projekt X · 🔴 jeg er stoppet**\nTestdatabasen svarer ikke. Jeg kan ikke komme videre uden adgang.');
  await sleep(7000);
  const heldNone = events().length === 0;
  await call(c, 'bridge_resume', {});
  const e3 = await until(() => events().find(x => x.body?.data?.sessionId === NEW));
  await sleep(4000);
  check('paused: a 🔴 is held (nothing in 7 s); resumed: it arrives, exactly once', heldNone && !!e3 && events().filter(x => x.id === e3.id).length === 1, JSON.stringify(events().map(x => x.id)));

  // 9. an approval request is its own kind, with its id
  got.length = 0;
  await turn('Jeg vil gerne gøre én ting.\n```cmcp-approval\n' + JSON.stringify({ action: 'Kør migrationen mod testdatabasen igen (harmløs test).', risk: 'low', why: 'dørklokke-test' }) + '\n```');
  const e4 = await until(() => events().find(x => x.body?.data?.kind === 'approval'));
  check('an approval request rings as kind approval with its id, the session id and risk', e4?.body?.data?.sessionId === NEW && /^apr_/.test(e4.body.data.approvalId || '') && e4.body.data.risk === 'low', JSON.stringify(e4?.body?.data));

  // 10. an instruction to the OLD session is refused and names the chat that carries it now
  const old = await call(c, 'bridge_send', { session_id: OLD, instruction: 'Til den gamle chat.' });
  check('an instruction to the old session is refused and names the new one - no silent redirect, nothing queued', old.isError && old.t.includes(NEW) && !b.db.prepare('SELECT 1 FROM deliveries WHERE session_id = ?').get(OLD), old.t.slice(0, 200));

  // 11. optional: a conversation above 512 MB through bridge_read
  if (BIG_DIR) {
    const BIGID = 'c3c3c3c3-0000-4000-8000-00000000003c';
    const bigDir = mkdtempSync(join(BIG_DIR, 'doorbell-big-'));
    run.defer(() => rmSync(bigDir, { recursive: true, force: true }));
    const bigFile = join(bigDir, `${BIGID}.jsonl`);
    const fd = openSync(bigFile, 'w');
    writeSync(fd, line('user', 'Første besked i den store chat.'));
    const pad = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'x'.repeat(1024 * 1024) }] } }) + '\n';
    for (let i = 0; i < 530; i++) writeSync(fd, pad);
    writeSync(fd, line('assistant', 'Sidste besked i den store chat.'));
    closeSync(fd);
    b.register({ agent: 'claude', sessionId: BIGID, label: 'Stor chat', transcript: bigFile, waitMinutes: 0 });
    const t0 = Date.now(); const big = await call(c, 'bridge_read', { session_id: BIGID, limit: 5 }); const ms = Date.now() - t0;
    rmSync(bigDir, { recursive: true, force: true });
    check('a conversation above 512 MB is read through bridge_read (it used to fail with "Cannot create a string longer than ...")',
      !big.isError && /Første besked/.test(big.t) && /Sidste besked/.test(big.t) && /messages 1-2 of 2/.test(big.t), `${ms} ms · ${big.t.slice(0, 160)}`);
  } else console.log('(skipped: the 530 MB conversation - set CMCP_TEST_BIG_DIR to a disk with room)');
  b.close();
  await c.close();
} catch (e) { check('no exception', false, e.stack); }
finally { await run.stop(g?.child); run.close(); }

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(' | ')}` : '\nALL OK');
process.exit(fails.length ? 1 : 0);
