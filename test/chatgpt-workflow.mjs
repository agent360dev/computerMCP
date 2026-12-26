// The ChatGPT workflow, end to end on this Mac (phase 7).
//
// Real: the remote gateway, OAuth with PKCE, MCP over Streamable HTTP, the whiteboard
// service, SQLite, the display channel, the job runner, Emergency STOP.
// Stand-ins (and only these): an SDK MCP client plays ChatGPT; a scripted `claude` prints
// Claude Code's documented stream-json events with pauses; a WebSocket plays the TV page.
// The script follows the conversation from the brief, one spoken request at a time.
//
// #1200 (24/11): the whiteboard is installed separately, so the real one comes from an installed release, exactly as
// test/remote-tavle-mcp.mjs takes it - never the live one, and with its own data folder and artifact store in temp folders:
//   TAVLE_RELEASE=<a release folder: SHA + whiteboard/server/main.js + whiteboard/node_modules> node --no-warnings test/chatgpt-workflow.mjs
// Without it nothing here can be measured: «SPRUNGET OVER», exit 2 (never counted as passed).

// 25/11 (tilstand-isoleret): en reserve, hvis en start nogensinde glemmer sin egen CMCP_STATE_DIR
import './egen-tilstand.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// ---------- never the live board (the same three lines of defence as test/remote-tavle-mcp.mjs) ----------
const REL = process.env.TAVLE_RELEASE;
if (!REL || !existsSync(join(REL, 'whiteboard', 'server', 'main.js'))) { console.log('SPRUNGET OVER: TAVLE_RELEASE skal pege på en tavle-mappe med whiteboard/server/main.js og whiteboard/node_modules'); process.exit(2); }
const real = (p) => { try { return realpathSync(p); } catch { return p; } };
const LIVE_CODE = real(join(homedir(), '.local', 'share', 'warroom'));
if (real(REL).startsWith(LIVE_CODE + '/') || real(REL) === LIVE_CODE) { console.log('AFVIST: TAVLE_RELEASE er den levende tavle - prøven kører kun mod en kopi'); process.exit(2); }
const T = (p) => mkdtempSync(join('/tmp', p));
const REMOTE_DIR = T('fx-r-'), WB_DIR = T('fx-w-');
if (real(WB_DIR) === real(join(homedir(), '.local', 'state', 'computer-mcp', 'whiteboard'))) { console.log('AFVIST: prøvens tilstandsmappe er panelets'); process.exit(2); }
writeFileSync(join(WB_DIR, 'lanip'), '127.0.0.1');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const { signPayload, readJSON, PATHS } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const sdk = (p) => import(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', ...p.split('/')));
const { Client } = await sdk('client/index.js');
const { StreamableHTTPClientTransport } = await sdk('client/streamableHttp.js');

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 180) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Every wait is a CEILING, not a pause: a green run returns the moment the thing happens. Under load 40 (21/11, gl-47: pair run of
// 27ad04b and 6de3d59, same result on both) a gateway took more than 8 s to publish its port and the TV's task lines lagged more than
// 6 s behind a stand-in that sleeps 1 s between its steps - so a window shorter than LOFT is raised to LOFT.
const LOFT = 60_000;
const until = async (fn, ms = 8000) => { const end = Date.now() + Math.max(ms, LOFT); while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };
// Whiteboard answers through the gateway are fenced as data (Atlas S5, 8/11): the JSON sits between the fence lines.
const unfence = (t) => t.replace(/^[\s\S]*?<<<BEGIN DATA FROM THE MAC[^>]*>>>\n/, '').replace(/\n<<<END DATA FROM THE MAC>>>[\s\S]*$/, '');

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
  CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATE_DIR: T('fx-s-'), CMCP_STATUS_IKON: '0', PATH: `${BIN}:${process.env.PATH}` };
let seq = 10; const approvals = {};
const control = (p) => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals, ...p })));

// The whiteboard service first (the panel starts it), then the gateway. The service is the release's own server, started
// directly with this test's own data folder and artifact store (CMCP_WARROOM_ARTIFACTS) - nothing of the live board is touched.
const wb = spawn(process.execPath, ['--no-warnings', join(REL, 'whiteboard', 'server', 'main.js'), '--port', '0', '--lan-port', '0'],
  { env: { ...ENV, CMCP_WARROOM_ARTIFACTS: T('fx-a-'), CMCP_WB_LANIP_FILE: join(WB_DIR, 'lanip') }, stdio: 'ignore' });
// service.json names the pid that serves (a release may run its service as a child): any live pid with a port. WB_DIR is this test's own.
const wbSvc = await until(() => { try { const j = JSON.parse(readFileSync(join(WB_DIR, 'service.json'), 'utf8')); process.kill(j.pid, 0); return j.port ? j : null; } catch { return null; } });
const gw = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: 'ignore' });
const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.port ? s : null; });
if (!wbSvc || !st) {   // before the try below: without this the starter, the service and the gateway outlive the failed run
  for (const p of [gw, wb]) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  console.log(`DUMP the ${wbSvc ? 'gateway' : 'whiteboard service'} did not publish its port within ${LOFT / 1000} s`);
  console.log('\nDUMPET: 1 - start');
  process.exit(1);
}
const base = `http://127.0.0.1:${st.port}`;

try {
  // ---------- connect like ChatGPT: register, authorise (approved on the Mac), token ----------
  // ChatGPT's own callback (integration review 21/11 F1: a loopback callback is Claude Code, a project chat - not ChatGPT)
  const reg = await (await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'] }) })).json();
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = await (await fetch(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', code_challenge: challenge, code_challenge_method: 'S256', state: 's', resource: `${base}/mcp` }))).text();
  const wait = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pend = await until(() => (readJSON(PATHS.status)?.pending || [])[0]);
  approvals[pend.requestId] = { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() };
  control({ terminalUntil: Date.now() + 3600_000 });        // the person approves and opens the terminal on the Mac
  const loc = new URL(await until(async () => (await (await fetch(base + wait)).json()).location));
  const tok = await (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), code_verifier: verifier, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', client_id: reg.client_id, client_secret: reg.client_secret }) })).json();
  const chat = new Client({ name: 'chatgpt-stand-in', version: '1' });
  await chat.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  const names = (await chat.listTools()).tools.map(t => t.name);
  check('ChatGPT sees whiteboard, display, terminal, agent and computer tools through one connection',
    ['whiteboard_update', 'display_connect', 'display_show_task', 'claude_code_run', 'terminal_run', 'computer_apps'].every(n => names.includes(n)), `${names.length} tools`);
  const call = async (name, args = {}) => { const r = await chat.callTool({ name, arguments: args }); const t = r.content.map(c => c.text || '').join('\n'); let d = null; try { d = JSON.parse(unfence(t)); } catch { /* text */ } return { ...r, t, d }; };

  // A display page on the TV (here: its WebSocket).
  const link = (await call('display_connect', { display: 'browser' })).d.url;
  const dtok = new URL(link).searchParams.get('t');
  const tv = []; const tvWs = new WebSocket(`ws://127.0.0.1:${wbSvc.port}/display-ws?t=${dtok}`);
  tvWs.onmessage = (e) => tv.push(JSON.parse(e.data));
  await until(() => tv.length);
  const screen = () => tv[tv.length - 1];

  // "Open our Agent360 whiteboard on the TV."
  await call('whiteboard_create', { name: 'Agent360 Architecture' });
  await call('whiteboard_open', { whiteboard: 'Agent360' });
  check('"Open our Agent360 whiteboard on the TV" → the TV shows it', !!(await until(() => screen()?.board?.name === 'Agent360 Architecture')));

  // "Show me the entire Agent360 architecture."
  const arch = await call('whiteboard_update', { whiteboard: 'Agent360 Architecture', ops: [
    { op: 'add', ref: 'gpt', label: 'ChatGPT', kind: 'ellipse', x: -500, y: 0 }, { op: 'add', ref: 'cm', label: 'Computer MCP', x: 0, y: 0 },
    { op: 'add', ref: 'cc', label: 'Claude Code', x: 450, y: -150 }, { op: 'add', ref: 'cx', label: 'Codex', x: 450, y: 150 },
    { op: 'add', ref: 'wbs', label: 'Whiteboard', x: 0, y: 300 },
    { op: 'connect', from: 'gpt', to: 'cm', label: 'MCP' }, { op: 'connect', from: 'cm', to: 'cx' }, { op: 'connect', from: 'cm', to: 'wbs' }] });
  check('"Show me the entire architecture" → drawn in one revision', arch.d?.created?.length === 8, arch.t.slice(0, 100));
  check('...and the TV is told to re-fit', screen()?.view?.mode === 'fit');

  // "Move Computer MCP to the left."  "Connect Computer MCP to Claude Code."
  const mv = await call('whiteboard_move_element', { whiteboard: 'Agent360 Architecture', element: 'Computer MCP', direction: 'left' });
  check('"Move Computer MCP to the left"', mv.d?.position?.x === -300, mv.t.slice(0, 80));
  const cn = await call('whiteboard_connect_elements', { whiteboard: 'Agent360 Architecture', from: 'Computer MCP', to: 'Claude Code' });
  check('"Connect Computer MCP to Claude Code"', cn.d?.created?.length === 1);

  // "Implement the architecture."  "Show me what Claude is doing."
  const job = await call('claude_code_run', { project: 'agent360', prompt: 'Implement the architecture on the Agent360 Architecture board', allow_edits: true, wait_seconds: 0 });
  const jobId = job.t.match(/job_id (j_[0-9a-f]+)/)?.[1];
  check('"Implement the architecture" → Claude Code starts as a job', !!jobId, job.t.slice(0, 100));
  await call('display_show_task', { job_id: jobId, title: 'Claude Code · Agent360' });
  check('"Show me what Claude is doing" → the TV shows it running', !!(await until(() => screen()?.overlay?.task?.status === 'running')));
  check('...with its steps as they happen (→ Read, → Bash)', !!(await until(() => (screen()?.overlay?.task?.lines || []).some(l => /→ Bash: npm test/.test(l)), 6000)), JSON.stringify(screen()?.overlay?.task?.lines));
  check('...and the TV shows it finished', !!(await until(() => screen()?.overlay?.task?.status === 'done', 8000)));
  const res = await call('job_status', { job_id: jobId });
  check('ChatGPT can read the result back', /Implemented the gateway module/.test(res.t) && /Session s-9/.test(res.t), res.t.slice(0, 120));
  const board = await call('whiteboard_get', { whiteboard: 'Agent360 Architecture' });
  check('whiteboard_get through the gateway is fenced as data', /BEGIN DATA FROM THE MAC/.test(board.t) && /Computer MCP/.test(board.t));

  // ---------- Emergency STOP: the AI is cut off, the boards and the TV are not ----------
  const direct = async () => JSON.parse((await (await fetch(`http://127.0.0.1:${wbSvc.port}/api/tools/whiteboard_get`, { method: 'POST', headers: { authorization: `Bearer ${wbSvc.secret}` }, body: JSON.stringify({ args: { whiteboard: 'Agent360 Architecture' } }) })).json()).content[0].text);
  const beforeStop = await direct();
  execFileSync(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'stop'], { env: ENV });
  check('STOP ends remote AI access', !!(await until(() => gw.exitCode !== null || gw.signalCode !== null, 5000)));
  let refused = false; try { await chat.callTool({ name: 'whiteboard_list', arguments: {} }); } catch { refused = true; }
  check('...ChatGPT can no longer change the whiteboard', refused);
  const svcAlive = await (await fetch(`http://127.0.0.1:${wbSvc.port}/healthz`)).json().catch(() => null);
  const afterStop = await direct();
  check('...the whiteboard is still saved and served, unchanged (5 elements, 4 arrows)', svcAlive?.ok && afterStop.elements.length === 5 && afterStop.connections.length === 4
    && JSON.stringify(afterStop.elements) === JSON.stringify(beforeStop.elements), `${afterStop.elements.length} elements, ${afterStop.connections.length} arrows`);
  check('...and the TV is still connected', tvWs.readyState === 1);
  tvWs.close();
} catch (e) {
  check('no unexpected error', false, e.stack);
} finally {
  for (const p of [gw, wb]) { try { p.kill('SIGKILL'); } catch { /* */ } }
}
console.log(fails.length ? `\nDUMPET: ${fails.length} - ${fails.join(' | ')}` : '\nALT BESTAAET');
process.exit(fails.length ? 1 : 0);
