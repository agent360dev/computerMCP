// #1200 (24/11-2026): the REAL gateway with no whiteboard installed, end to end on loopback. The gateway runs as its own process
// (cli.js serve --enable, no tunnel, no Keychain) on a temp state folder and an EMPTY whiteboard data folder; the test goes through
// the real OAuth flow (it plays the panel by signing control.json with a test key) and speaks MCP over Streamable HTTP with the
// SDK's own client - as ChatGPT does. Then it reads the answers, the gateway's log (activity.jsonl), status.json and stderr.
//   N1 tools/list: none of a whiteboard's tools is offered, and the gateway's own tools are
//   N2 a whiteboard tool called by name: «The whiteboard is not installed on this Mac, so <tool> cannot be used» - not «there is
//      no tool called …», no local path; the gateway is still up and answers its own tools after it
//   N3 the log: one «refused · whiteboard not installed» line per call; no error line
//   N4 after the background rounds have run (the control board at 5 s, the agents at 6 s, three of each here): status.json has
//      no error row about the whiteboard, and stderr is quiet about it
//   N5 Danish by choice: with config.json `language: "da"` the same call answers «Tavlen er ikke installeret …»
//   N6 the starter's record «not-installed» beside an old service.json: the same answer, and the starter's reason (a local path)
//      is not in it
// The same answers without a gateway process (and the adapter and the diagnosis): test/remote-whiteboard-not-installed.mjs.
// 25/11 (tilstand-isoleret): en reserve, hvis en start nogensinde glemmer sin egen CMCP_STATE_DIR
import './egen-tilstand.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'gw-nowb-')));
const T = (p) => mkdtempSync(join(BASE, p));
const REMOTE_DIR = T('remote-'), WB = T('wb-'), BIN = T('bin-');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const { signPayload, readJSON, PATHS } = await import(pathToFileURL(join(ROOT, 'mcp-server', 'remote', 'state.js')).href);
const sdk = (p) => import(pathToFileURL(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', ...p.split('/'))).href);
const { Client } = await sdk('client/index.js');
const { StreamableHTTPClientTransport } = await sdk('client/streamableHttp.js');

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };
const EN = (n) => `Refused: The whiteboard is not installed on this Mac, so ${n} cannot be used. The whiteboard is installed separately; the page «Whiteboard & TV» in the Computer MCP Remote panel says why. Tell the person.`;
const DA = (n) => `Refused: Tavlen er ikke installeret på denne Mac, så ${n} kan ikke bruges. Tavlen installeres for sig; siden «Tavle & TV» i Computer MCP Remote-panelet siger hvorfor. Sig det til personen.`;

// no real Claude Code or Codex can be started by this gateway: stand-ins that only answer «no chats»
writeFileSync(join(BIN, 'claude'), '#!/bin/sh\nif [ "$1" = agents ]; then echo "[]"; exit 0; fi\necho "stand-in: claude is not run here" >&2; exit 3\n');
writeFileSync(join(BIN, 'codex'), '#!/bin/sh\necho "stand-in: codex is not run here" >&2; exit 3\n');
chmodSync(join(BIN, 'claude'), 0o755); chmodSync(join(BIN, 'codex'), 0o755);
const config = (extra = {}) => writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [T('proj-')], extraRedirectOrigins: ['http://127.0.0.1:1'],
  postbud: { onDemand: false }, events: { enabled: false }, ...extra }));   // the control board and the agents round stay ON (their defaults): they must be quiet too
const KEY = randomBytes(32);
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_WHITEBOARD_DIR: WB, CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'),
  CMCP_STATE_DIR: T('state-'), CMCP_STATUS_IKON: '0', CMCP_BOARD_MS: '2000', CMCP_AGENTS_MS: '2000', CMCP_AGENTS_BEAT_MS: '2000', PATH: `${BIN}:${process.env.PATH}` };
delete ENV.CMCP_LANGUAGE;   // the language comes from config.json here (N5), English by default

let seq = 100, approvals = {};
const writeControl = () => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals })));
const gateways = [];
async function startGateway() {
  try { rmSync(PATHS.status, { force: true }); } catch { /* none */ }
  const child = spawn(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; child.stderr.on('data', d => { err += d; });
  const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === child.pid && s.port ? s : null; }, 60_000);
  if (!st) { child.kill('SIGKILL'); throw new Error(`the gateway did not start within 60 s (exit ${child.exitCode}, signal ${child.signalCode}): ${err.slice(-400)}`); }
  const g = { child, base: `http://127.0.0.1:${st.port}`, err: () => err };
  gateways.push(g); return g;
}
const stopGateway = async (g) => { g.child.kill('SIGTERM'); await until(() => g.child.exitCode !== null || g.child.signalCode !== null, 45_000); if (g.child.exitCode === null && g.child.signalCode === null) g.child.kill('SIGKILL'); };
const b64u = (b) => Buffer.from(b).toString('base64url');
async function connect(g) {
  const reg = await (await fetch(`${g.base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT (test)', redirect_uris: ['http://127.0.0.1:1/cb'], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  const verifier = b64u(randomBytes(32)), challenge = b64u(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://127.0.0.1:1/cb', code_challenge: challenge,
    code_challenge_method: 'S256', state: b64u(randomBytes(8)), scope: 'read execute', resource: `${g.base}/mcp` });
  const page = await (await fetch(`${g.base}/authorize?${q}`, { redirect: 'manual' })).text();
  const waitPath = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pending = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id), 30_000);
  approvals = { ...approvals, [pending.requestId]: { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() } };
  writeControl();
  const loc = await until(async () => (await (await fetch(g.base + waitPath)).json()).location, 30_000);
  const tok = await (await fetch(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(loc).searchParams.get('code'), code_verifier: verifier, redirect_uri: 'http://127.0.0.1:1/cb',
      client_id: reg.client_id, client_secret: reg.client_secret, resource: `${g.base}/mcp` }) })).json();
  const c = new Client({ name: 'no-whiteboard-test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${g.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  return c;
}
const txt = (r) => (r.content || []).map(c => c.text || '').join('\n');
const activity = () => existsSync(PATHS.activity) ? readFileSync(PATHS.activity, 'utf8').trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return {}; } }) : [];
const ABOUT_WB = /whiteboard|control-board|agents|service\.json|starter\.json/i;
// the gateway's own start line names its state folder, and a path is not a word about the whiteboard: staging puts this test's
// state under a folder named after the test («…-no-whiteboard»), and N4 was red there for that reason alone (25/11)
const said = (stderr) => stderr.split('\n').filter(l => !/^\[computer-mcp-remote\] listening on /.test(l)).join('\n');

try {
  // ---------- English (the default), nothing has ever run on the whiteboard's data folder ----------
  config();
  const g = await startGateway();
  const c = await connect(g);
  const names = (await c.listTools()).tools.map(t => t.name);
  check('N1 tools/list through the real gateway: none of a whiteboard\'s tools is offered; the gateway\'s own are (projects_list, computer_mcp_status)',
    !names.some(n => /^(whiteboard_|artifact_|board_map$|selection_get$)/.test(n) || (n.startsWith('display_') && n !== 'display_show_task')) && names.includes('projects_list') && names.includes('computer_mcp_status'), `${names.length} tools`);
  const CALLS = ['whiteboard_list', 'whiteboard_update', 'display_list', 'artifact_create'];
  const got = [];
  for (const n of CALLS) got.push([n, await c.callTool({ name: n, arguments: {} })]);
  check('N2 a whiteboard tool called by name: «The whiteboard is not installed on this Mac, so <tool> cannot be used …» - an error answer, no local path',
    got.every(([n, r]) => r.isError === true && txt(r) === EN(n) && !txt(r).includes(BASE)), JSON.stringify(got.filter(([n, r]) => txt(r) !== EN(n)).map(([n, r]) => [n, txt(r)]).slice(0, 2)));
  const own = await c.callTool({ name: 'projects_list', arguments: {} }), none = await c.callTool({ name: 'no_such_tool', arguments: {} });
  check('N2 ...the gateway is still up: its own tool answers, and a name that is no whiteboard tool is «there is no tool called …» as before',
    !own.isError && none.isError === true && txt(none) === 'Refused: there is no tool called no_such_tool' && g.child.exitCode === null, `${txt(own).slice(0, 80)} · ${txt(none)}`);
  const act = await until(() => { const a = activity(); return a.filter(e => /^whiteboard not installed/.test(e.detail || '')).length >= CALLS.length ? a : null; }, 10_000) || activity();
  const lines = act.filter(e => /^whiteboard not installed/.test(e.detail || ''));
  check('N3 the log (activity.jsonl): exactly one line per call, «refused · whiteboard not installed», with the tool\'s name - and no error line',
    lines.length === CALLS.length && CALLS.every(n => lines.filter(e => e.tool === n && e.outcome === 'refused').length === 1) && !act.some(e => e.outcome === 'error' && ABOUT_WB.test(`${e.tool} ${e.detail}`)),
    JSON.stringify(act.map(e => `${e.tool}:${e.outcome}`).slice(-12)));
  await sleep(9000);   // the control board's and the agents' rounds have run several times (first at 5 s and 6 s, then every 2 s here)
  const st = readJSON(PATHS.status);
  check('N4 after the background rounds: status.json has no error row about the whiteboard, the log has none, stderr is quiet about it - and the gateway runs',
    Array.isArray(st?.errors) && !st.errors.some(e => ABOUT_WB.test(`${e.kind} ${e.message}`)) && !activity().some(e => e.outcome === 'error' && ABOUT_WB.test(`${e.tool} ${e.detail}`))
    && !ABOUT_WB.test(said(g.err())) && g.child.exitCode === null && Date.now() - (st.heartbeatAt || 0) < 10_000, JSON.stringify({ errors: st?.errors, stderr: g.err().slice(-300) }));

  // ---------- N6: the starter's record, beside an old service.json ----------
  writeFileSync(join(WB, 'starter.json'), JSON.stringify({ v: 1, pid: 1, at: Date.now(), state: 'not-installed', code: 'no-release', reason: `no release at ${join(BASE, 'warroom', 'current')}` }));
  writeFileSync(join(WB, 'service.json'), JSON.stringify({ pid: 99_999, port: 1, secret: 'x'.repeat(32) }));
  const r6 = await c.callTool({ name: 'whiteboard_list', arguments: {} });
  check('N6 the starter wrote «not-installed» (an old service.json with a dead pid lies beside it): the same answer, without the starter\'s reason or any path',
    r6.isError === true && txt(r6) === EN('whiteboard_list') && !txt(r6).includes(BASE) && !/no release at|service\.json/.test(txt(r6)), txt(r6));
  await c.close().catch(() => {});
  await stopGateway(g);

  // ---------- N5: Danish by choice ----------
  config({ language: 'da' });
  const g2 = await startGateway();
  const c2 = await connect(g2);
  const r5 = await c2.callTool({ name: 'whiteboard_list', arguments: {} });
  check('N5 with `language: "da"` in config.json the same call answers in Danish: «Tavlen er ikke installeret på denne Mac, så whiteboard_list kan ikke bruges …»', r5.isError === true && txt(r5) === DA('whiteboard_list'), txt(r5));
  await c2.close().catch(() => {});
  await stopGateway(g2);
} catch (e) { check('no exception', false, e.stack); }
finally {
  for (const g of gateways) { try { if (g.child.exitCode === null && g.child.signalCode === null) g.child.kill('SIGKILL'); } catch { /* gone */ } }
  await sleep(300);
  try { rmSync(BASE, { recursive: true, force: true }); } catch { /* */ }
}
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
