// LIVE (#159): bridge_start opens EXACTLY ONE new visible Claude Code chat - real gateway, real Terminal window, real Claude Code -
// and every point is measured; a folder Claude Code was never told to trust is refused before anything opens.
// Header shared with the doorbell e2e: Nothing leaves the machine: the callback is a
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

// 25/11 (tilstand-isoleret): en reserve, hvis en start nogensinde glemmer sin egen CMCP_STATE_DIR
import './egen-tilstand.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, utimesSync, openSync, writeSync, closeSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { randomBytes, createHash, createHmac } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = (p) => mkdtempSync(join('/tmp', p));
const REMOTE_DIR = T('cmr-db-');
const PROJECTS = T('cmr-db-proj-');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;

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
  const body = JSON.parse(b);
  got.push({ id, sigOk, body });
  if (body.type === 'verification') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ challenge: body.challenge })); }
  res.writeHead(200); res.end(); }); });
await new Promise(r => recv.listen(0, '127.0.0.1', r));
const HOOK_URL = `http://127.0.0.1:${recv.address().port}/hook`;
const events = () => got.filter(x => x.body?.type !== 'verification');

// ---------- the gateway, events ON, Terminal access on (bridge_send needs it) ----------
const KEY = randomBytes(32);
const REC = join(REMOTE_DIR, 'window.typescript');
const ENV = { ...process.env, CMCP_TEST_START_NO_MOD: '1', CMCP_TEST_START_RECORD: REC, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_EVENTS_LOOPBACK: '1',
  CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'), CMCP_EVENTS_PER_MIN: '100', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATE_DIR: T('cms-db-'), CMCP_STATUS_IKON: '0' };
let seq = 100, approvals = {};
const writeControl = () => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: Date.now() + 30 * 60_000, stopEpoch: 0, revokedClients: [], approvals })));
const LIVEPARENT = process.env.CMCP_LIVE_CHAT_PARENT; if (!LIVEPARENT) { console.log('set CMCP_LIVE_CHAT_PARENT to a folder Claude Code trusts'); process.exit(2); }
// the ONE new visible chat opens in a folder Claude Code trusts (exact folder: trust is not inherited, measured 8/11)
const PROJ = process.env.CMCP_START_PROJECT || join(process.env.HOME, 'forbrugeragent'), UNTRUSTED = mkdtempSync(join(LIVEPARENT, 'untrusted-proj-'));
execFileSync('/usr/bin/git', ['init', '-q', UNTRUSTED]);   // a project is a git repository
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [PROJ, UNTRUSTED], postbud: { onDemand: false }, extraRedirectOrigins: ['http://127.0.0.1:1'], events: { enabled: true } }));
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
    body: JSON.stringify({ client_name: 'ChatGPT (doorbell test)', redirect_uris: ['http://127.0.0.1:1/cb'], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  const verifier = b64u(randomBytes(32)), challenge = b64u(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://127.0.0.1:1/cb', code_challenge: challenge,
    code_challenge_method: 'S256', state: 's', scope: 'read execute', resource: `${g.base}/mcp` });
  const page = await (await fetch(`${g.base}/authorize?${q}`, { redirect: 'manual' })).text();
  const waitPath = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pending = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id));
  approvals = { ...approvals, [pending.requestId]: { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() } };
  writeControl();
  const loc = new URL(await until(async () => (await (await fetch(g.base + waitPath)).json()).location));
  const tok = await (await fetch(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), code_verifier: verifier,
      redirect_uri: 'http://127.0.0.1:1/cb', client_id: reg.client_id, client_secret: reg.client_secret, resource: `${g.base}/mcp` }) })).json();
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

const { execFileSync: ex } = await import('node:child_process');
const RUN = Date.now().toString(36);
// a Claude Code process of THIS test only: argv[0] is a claude binary, it carries --session-id and this run's id
const testChats = () => ex('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').map(l => l.trim()).filter(l => /^\d+ \S*\/claude --session-id /.test(l) && l.includes(`kørsel ${RUN}`)).map(l => Number(l.split(/\s+/)[0]));   // each run its own task: the dedup must not see an earlier run as this one
const CL = (await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'))).resolveClaude();
const agents = () => { try { return JSON.parse(ex(CL, ['agents', '--json'], { cwd: '/tmp', encoding: 'utf8', timeout: 20_000 })); } catch { return []; } };
let g = null, sid = null;
try {
  g = await startGateway();
  const c = await login(g);
  const projName = PROJ.split('/').pop(), untrustedName = UNTRUSTED.split('/').pop();
  const before = agents().length;
  const bad = await call(c, 'bridge_start', { project: untrustedName, agent: 'claude', prompt: 'Svar kun med ordet UBETROET.', wait_seconds: 10 });
  check('a folder Claude Code was never told to trust is REFUSED before anything opens (no window, no process, no registration)',
    bad.isError && /never been told to trust/.test(bad.t) && agents().length === before && !new Bridge().sessions().length, bad.t.slice(0, 200));
  const r = await call(c, 'bridge_start', { project: projName, agent: 'claude', prompt: `Dette er en E2E-prøve af Computer MCP (kørsel ${RUN}). Svar kun med ordet STARTET-E2E.`, label: 'Start-e2e', wait_seconds: 60 });
  sid = (r.t.match(/session id: ([0-9a-f-]{36})/) || [])[1];
  check('ONE new visible chat: window opened, session live, prompt received, working, registered, one process - all measured',
    /All confirmed/.test(r.t) && /window opened: yes \(Terminal, ttys/.test(r.t) && /one process on that session: yes/.test(r.t), r.t.replace(/\n/g, ' | ').slice(0, 300));
  const done = sid && await until(() => { try { const f = ex('/bin/sh', ['-c', `ls ~/.claude/projects/*/${sid}.jsonl`], { encoding: 'utf8' }).trim(); return /STARTET-E2E/.test(readFileSync(f, 'utf8').split('\n').filter(l => l.includes('"assistant"')).join('')) ? f : null; } catch { return null; } }, 90_000);
  check('the new chat answered in its own session (its conversation has the answer)', !!done);
  const again = await call(c, 'bridge_start', { project: projName, agent: 'claude', prompt: `Dette er en E2E-prøve af Computer MCP (kørsel ${RUN}). Svar kun med ordet STARTET-E2E.`, wait_seconds: 5 });
  const mine = testChats().length;
  check('the same task again opens NO second chat (one process with that prompt on the whole Mac)', !/Started: a Claude/.test(again.t) && mine === 1, `${mine} process(es) · ${again.t.slice(0, 140)}`);
  await c.close();
} catch (e) { check('no exception', false, e.stack); }
finally {
  // the test's own chat only (by its session id), also if it waits at a question (then it is not in Claude Code's list)
  for (const x of agents().filter(y => y.sessionId === sid)) { try { ex(CL, ['stop', x.id || x.sessionId.slice(0, 8)], { cwd: '/tmp', timeout: 60_000 }); } catch { /* */ } }
  for (const pid of testChats()) { try { process.kill(pid, 'SIGINT'); await sleep(1500); process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  if (g) { g.child.kill('SIGTERM'); await sleep(500); } recv.close();
  try { rmSync(UNTRUSTED, { recursive: true, force: true }); } catch { /* */ }
}
// what the new chat's window showed (recorded by macOS' script in the window itself)
try { const raw = readFileSync(REC); const t = raw.toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\x1b[()][A-Z0-9]|\r/g, ''); console.log('--- the window showed (last 30 lines):\n' + t.split('\n').map(l => l.trim()).filter(Boolean).slice(-30).join('\n')); } catch (e) { console.log('(no window recording: ' + e.message + ')'); }
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(' | ')}` : '\nALL OK');
process.exit(fails.length ? 1 : 0);
