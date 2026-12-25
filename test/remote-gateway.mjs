// Computer MCP Remote - the gateway, end to end on loopback.
//
// Runs the real gateway as its own process (no tunnel, no Keychain), drives the
// real OAuth flow with PKCE, plays the PANEL by signing control.json with a test
// key, and talks MCP over Streamable HTTP with the SDK's own client.
// Covers prompt 1's tests 1-6 on loopback, and the security properties:
// unsigned loosening ignored, scope separation, terminal off by default,
// path/credential refusals, refresh rotation + a repeat (0.5.5) + reuse, revocation, STOP.
// G15 (review 2/12 of the panel, fund 15): a closing gateway lets go of its port right after it has said it is off - before
// its cleanup, which a held stand-in `claude agents` keeps waiting.
//
// Not covered here (needs a person or an approval): the Cloudflare tunnel
// (remote-tunnel.mjs), ChatGPT itself, Touch ID in the panel.

// 25/11 (tilstand-isoleret): en reserve, hvis en start nogensinde glemmer sin egen CMCP_STATE_DIR
import './egen-tilstand.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, symlinkSync, chmodSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The access gates also run without a listening socket, through the real dispatcher and Control.
// Keep them in the gateway suite; --gates-only is the focused mutation command.
if (process.argv.includes('--gates-only')) {
  await import('./remote-gateway-gates.mjs');
  process.exit(process.exitCode || 0);
}
execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--gates-only'], { stdio: 'inherit' });
const T = (p) => mkdtempSync(join('/tmp', p));
const REMOTE_DIR = T('cmr-t-');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const { signPayload, readJSON, PATHS } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { Client } = await import(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client', 'index.js'));
const { StreamableHTTPClientTransport } = await import(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client', 'streamableHttp.js'));

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 220) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };

// ---------- fixture: one project, one secret, one escape hatch ----------
const PROJ_ROOT = T('cmr-proj-');
const DEMO = join(PROJ_ROOT, 'demo');
mkdirSync(join(DEMO, 'src'), { recursive: true });
writeFileSync(join(DEMO, 'README.md'), '# Demo\nhello from the demo project\n');
writeFileSync(join(PROJ_ROOT, 'outside.txt'), 'outside-project fixture\n');
// A fake key, assembled at runtime so no key-shaped literal sits in the source (secret scanners).
const FAKE_KEY = ['sk', 'proj', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123'].join('-');
writeFileSync(join(DEMO, 'src', 'app.js'), `const api_key = '${FAKE_KEY}';\nexport const marker = 'needle-4711';\n`);
writeFileSync(join(DEMO, '.env'), 'SECRET=do-not-share\n');
symlinkSync('/etc', join(DEMO, 'escape'));
const git = (...a) => execFileSync('git', ['-C', DEMO, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
git('init', '-q'); git('add', '-A'); // A staged file proves status without creating a commit.

// Fake claude / codex: print their argv so the test sees exactly what would run.
const BIN = T('cmr-bin-');
// the stand-in answers one JSON line whatever its arguments hold (the prompt has several lines since #20: sh's printf broke the line)
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\nconst a = process.argv.slice(2); if (a[0] === 'agents') { console.log('[]'); process.exit(0); }\nconsole.log(JSON.stringify({ type: 'result', result: 'ARGS ' + a.join(' '), session_id: 's-123' }));\n`);
writeFileSync(join(BIN, 'codex'), '#!/bin/sh\nout=""; prev=""; for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done\nprintf "CODEX %s" "$*" > "$out"\necho progress\n');
chmodSync(join(BIN, 'claude'), 0o755); chmodSync(join(BIN, 'codex'), 0o755);

writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [PROJ_ROOT], extraRedirectOrigins: ['http://127.0.0.1:1'] }));
writeFileSync(join(BIN, 'memory.json'), JSON.stringify({ pressure: 1, availableGB: 8 }));   // the Mac's memory, fixed for the test
const KEY = randomBytes(32);
const { lavFalskHjaelper } = await import('./falsk-hjaelper.mjs');
const helper = lavFalskHjaelper().sti;
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_TEST_MEMORY_FILE: join(BIN, 'memory.json'),
  CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATE_DIR: T('cms-t-'), CMCP_STATUS_IKON: '0',
  PATH: `${BIN}:${process.env.PATH}`, ...(existsSync(helper) && !process.env.CMCP_HELPER ? { CMCP_HELPER: helper } : {}) };

let seq = 100, approvals = {}, revoked = [], terminalUntil = 0, remoteEnabled = true, stopEpoch = 0;
const writeControl = ({ signed = true, ...over } = {}) => {
  const p = { v: 1, seq: ++seq, remoteEnabled, terminalUntil, stopEpoch, revokedClients: revoked, approvals, ...over };
  const raw = signed ? signPayload(KEY, p) : { payload: Buffer.from(JSON.stringify(p)).toString('base64') };
  writeFileSync(PATHS.control, JSON.stringify(raw));
};

async function startGateway(args = ['--enable']) {
  try { execFileSync('rm', ['-f', PATHS.status]); } catch { /* none */ }
  const child = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', ...args], { env: ENV, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; child.stderr.on('data', d => { err += d; });
  // 21/11 (gl-47, pair run of 27ad04b and 6de3d59): a start that takes more than 8 s under load 40 is the same red on both commits - the
  // wait is a ceiling (a green start returns at once), and a start that never comes is killed, not left behind.
  const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === child.pid && s.port ? s : null; }, 60_000);
  if (!st) { child.kill('SIGKILL'); throw new Error(`gateway did not start within 60 s (exit ${child.exitCode}, signal ${child.signalCode}): ` + err); }
  return { child, base: `http://127.0.0.1:${st.port}`, err: () => err };
}

const b64u = (b) => Buffer.from(b).toString('base64url');
async function connect(g, approveScopes, { approve = true, signed = true } = {}) {
  const reg = await (await fetch(`${g.base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT (test)', redirect_uris: ['http://127.0.0.1:1/cb'], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  const verifier = b64u(randomBytes(32));
  const challenge = b64u(createHash('sha256').update(verifier).digest());
  const state = b64u(randomBytes(8));
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://127.0.0.1:1/cb', code_challenge: challenge,
    code_challenge_method: 'S256', state, scope: 'read execute', resource: `${g.base}/mcp` });
  const page = await (await fetch(`${g.base}/authorize?${q}`, { redirect: 'manual' })).text();
  const waitPath = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const shown = page.match(/class="code">([^<]+)</)?.[1];
  const pending = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id));
  if (!approve) return { reg, page, pending, waitPath, shown };
  approvals = { ...approvals, [pending.requestId]: { decision: 'approve', scopes: approveScopes, at: Date.now() } };
  writeControl({ signed });
  const loc = await until(async () => (await (await fetch(g.base + waitPath)).json()).location, signed ? 8000 : 2500);
  if (!loc) return { reg, pending, loc: null, shown };
  const u = new URL(loc);
  const tok = await (await fetch(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: u.searchParams.get('code'), code_verifier: verifier,
      redirect_uri: 'http://127.0.0.1:1/cb', client_id: reg.client_id, client_secret: reg.client_secret, resource: `${g.base}/mcp` }) })).json();
  return { reg, pending, loc: u, state, tok, shown };
}

async function mcp(g, token) {
  const c = new Client({ name: 'remote-test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${g.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}
const txt = (r) => (r.content || []).map(c => c.text || '').join('\n');

// cloudflared's client-disconnect lines are noise; a real tunnel failure must still reach the error list.
{
  const { isTunnelNoise } = await import(join(ROOT, 'mcp-server', 'remote', 'tunnel.js'));
  const noise = ['2026-11-07T22:01:39Z ERR  error="stream 353 canceled by remote with error code 0" connIndex=0 event=1 ingressRule=0',
    '2026-11-07T22:01:39Z ERR Request failed error="stream 353 canceled by remote with error code 0" connIndex=0 dest=https://x/mcp',
    '2026-11-07T22:01:40Z ERR  error="context canceled" connIndex=0', '2026-11-07T22:01:40Z ERR Incoming request ended abruptly: context canceled'];
  const real = ['2026-11-07T22:05:00Z ERR Unable to reach the origin service. The service may be down or it may not be responding to traffic from cloudflared: dial tcp 127.0.0.1:47321: connect: connection refused',
    '2026-11-07T22:05:01Z ERR Failed to create new quic connection error="timeout: no recent network activity"'];
  check('tunnel noise (client disconnects) is not logged as an error', noise.every(isTunnelNoise), noise.filter(l => !isTunnelNoise(l)).join(' | '));
  check('a real tunnel failure is still logged', real.every(l => !isTunnelNoise(l)), real.filter(isTunnelNoise).join(' | '));
}

const g = await startGateway();
try {
  // ---------- TEST 1: the local server answers ----------
  const h = await (await fetch(`${g.base}/healthz`)).json();
  check('T1 local server responds (/healthz)', h.ok === true && /^[0-9a-f]{24}$/.test(h.nonce));
  const noTok = await fetch(`${g.base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  check('T1 /mcp without a token is 401 with resource_metadata', noTok.status === 401 && /resource_metadata="[^"]+\/\.well-known\/oauth-protected-resource\/mcp"/.test(noTok.headers.get('www-authenticate') || ''));
  const asMeta = await (await fetch(`${g.base}/.well-known/oauth-authorization-server`)).json();
  check('T1 metadata: PKCE S256 + iss support + DCR', asMeta.code_challenge_methods_supported?.includes('S256') && asMeta.authorization_response_iss_parameter_supported === true && !!asMeta.registration_endpoint);
  // fetch() drops a custom Host header, so this uses http.request, which sends it.
  const { request } = await import('node:http');
  const hostStatus = await new Promise((res) => request(`${g.base}/healthz`, { headers: { host: 'evil.example' } }, (r) => { r.resume(); res(r.statusCode); }).on('error', () => res(0)).end());
  check('T1 a foreign Host header is refused (DNS-rebinding guard)', hostStatus === 421, hostStatus);

  // ---------- registration is limited to ChatGPT's redirect ----------
  const evil = await fetch(`${g.base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'x', redirect_uris: ['https://evil.example/cb'] }) });
  check('registration with a non-ChatGPT redirect is refused', evil.status === 400);

  // ---------- an unsigned approval does nothing ----------
  const un = await connect(g, ['read', 'execute'], { signed: false });
  check('an UNSIGNED approval is ignored (no code issued)', un.loc === null);
  check('the browser page shows the same code as the panel', !!un.shown && un.shown === un.pending?.code, `${un.shown} / ${un.pending?.code}`);
  check('status.json reports the ignored loosening', /unsigned change ignored/.test(readJSON(PATHS.status)?.controlError || ''), readJSON(PATHS.status)?.controlError);

  // ---------- TEST 2: authenticated connection (read-only) ----------
  const ro = await connect(g, ['read']);
  check('T2 approval on the Mac completes OAuth (code + state + iss)', ro.loc?.searchParams.get('state') === ro.state && ro.loc?.searchParams.get('iss') === asMeta.issuer, ro.loc?.href);
  check('T2 tokens issued, scope read only, 1 h', /^cmcpa_/.test(ro.tok?.access_token || '') && ro.tok.scope === 'read' && ro.tok.expires_in <= 3600, JSON.stringify(ro.tok));
  const tokFile = readFileSync(PATHS.tokens, 'utf8');
  check('tokens are not stored in clear', !tokFile.includes(ro.tok.access_token) && !tokFile.includes(ro.tok.refresh_token));
  const cRO = await mcp(g, ro.tok.access_token);
  const toolsRO = (await cRO.listTools()).tools.map(t => t.name);
  check('T2 MCP session over HTTP with the bearer token', toolsRO.includes('computer_mcp_status'), `${toolsRO.length} tools`);
  check('read-only connection sees no terminal/agent tools', !toolsRO.some(n => /terminal_run|claude_code_run|codex_run/.test(n)));
  check('read-only connection gets Computer MCP\'s looking tools only', toolsRO.includes('computer_apps') && !toolsRO.includes('computer_click'), toolsRO.filter(n => n.startsWith('computer_')).join(','));

  // ---------- TEST 3: the harmless tool ----------
  const s3 = await cRO.callTool({ name: 'computer_mcp_status', arguments: {} });
  check('T3 computer_mcp_status returns "Computer MCP online"', /^Computer MCP online/.test(txt(s3)), txt(s3).split('\n')[0]);

  // ---------- TEST 4: permitted project information ----------
  check('T4 projects_list shows the project', /- demo/.test(txt(await cRO.callTool({ name: 'projects_list', arguments: {} }))));
  const rd = txt(await cRO.callTool({ name: 'project_read_file', arguments: { project: 'demo', path: 'README.md' } }));
  check('T4 project_read_file reads README, fenced as data', /hello from the demo project/.test(rd) && /BEGIN DATA FROM THE MAC/.test(rd));
  const app = txt(await cRO.callTool({ name: 'project_read_file', arguments: { project: 'demo', path: 'src/app.js' } }));
  check('a secret inside a file is redacted on the way out', /\[REDACTED\]/.test(app) && !app.includes('ABCDEFGHIJKLMNOP'), app.split('\n')[2]);
  const env = await cRO.callTool({ name: 'project_read_file', arguments: { project: 'demo', path: '.env' } });
  check('.env is refused', env.isError && /credentials/.test(txt(env)));
  const trav = await cRO.callTool({ name: 'project_read_file', arguments: { project: 'demo', path: '../outside.txt' } });
  check('path traversal is refused', trav.isError && /outside the project/.test(txt(trav)), txt(trav));
  const esc = await cRO.callTool({ name: 'project_read_file', arguments: { project: 'demo', path: 'escape/hosts' } });
  check('a symlink out of the project is refused', esc.isError && /outside the project/.test(txt(esc)), txt(esc));
  check('project_search finds text', /needle-4711/.test(txt(await cRO.callTool({ name: 'project_search', arguments: { project: 'demo', query: 'needle-4711' } }))));
  check('project_git_status works', /A  README\.md/.test(txt(await cRO.callTool({ name: 'project_git_status', arguments: { project: 'demo' } }))));
  check('a read-only token cannot run terminal_run', (await cRO.callTool({ name: 'terminal_run', arguments: { command: 'echo hi' } })).isError);
  if (ENV.CMCP_HELPER) {
    const apps = await cRO.callTool({ name: 'computer_apps', arguments: {} });
    check('an existing Computer MCP tool works through the gateway (computer_apps)', !apps.isError && /Finder|com\.apple/.test(txt(apps)), txt(apps).slice(0, 120));
  }

  // ---------- TEST 5: terminal, only when switched on locally ----------
  const ex = await connect(g, ['read', 'execute']);
  check('execute connection issued', ex.tok?.scope === 'read execute', JSON.stringify(ex.tok));
  const cEX = await mcp(g, ex.tok.access_token);
  for (const app of ['Computer MCP Remote', 'dk.agent360.computer-mcp.remote']) {
    const pr = await cEX.callTool({ name: 'computer_press', arguments: { app, title: 'Approve' } });
    // Must be the icon-protection refusal itself - not an argument error or a missing app.
    check(`hardening: ChatGPT cannot press anything in the panel (${app})`, pr.isError && /can never be the target of an action/.test(txt(pr)), txt(pr).slice(0, 140));
  }
  const off = await cEX.callTool({ name: 'terminal_run', arguments: { command: 'echo hi' } });
  check('terminal is OFF by default even with execute permission', off.isError && /switched off on the Mac/.test(txt(off)));
  writeControl({ signed: false, terminalUntil: Date.now() + 600_000 });
  await sleep(700);
  check('an UNSIGNED terminal-on is ignored', (await cEX.callTool({ name: 'terminal_run', arguments: { command: 'echo hi' } })).isError);
  terminalUntil = Date.now() + 600_000; writeControl();
  await sleep(700);
  const t5 = await cEX.callTool({ name: 'terminal_run', arguments: { command: 'echo hello-$((1+1)); pwd', project: 'demo', wait_seconds: 50 } });   // 4/12: at load 260 the shell had not echoed within the default 20 s
  check('T5 authorized command runs in the project (exit 0)', /hello-2/.test(txt(t5)) && /exit code 0/.test(txt(t5)) && txt(t5).includes('/demo'), txt(t5).slice(0, 200));
  // #1955 («ja mappe», 2/12): without a project the command starts in an empty, private folder of its own - not in the home
  // folder, where one `find` walked into Music, Photos, Desktop, Contacts and other apps' data and stopped at a macOS window for each.
  const home = homedir(), tmpRoot = realpathSync(tmpdir());
  // the command's own output is the fenced data block in the answer (state.js untrusted()), one value per line
  const fenced = s => (s.match(/<<<BEGIN DATA[^\n]*>>>\n([\s\S]*?)<<<END/) || [])[1]?.split('\n').map(x => x.trim()).filter(Boolean) || [];
  const n1 = txt(await cEX.callTool({ name: 'terminal_run', arguments: { command: 'pwd; ls -A | wc -l | tr -d " "; stat -f %Lp .', wait_seconds: 50 } }));
  const [cwd1, count1, mode1] = fenced(n1);
  check('M1 without a project the command does NOT start in the home folder', /^\//.test(cwd1 || '') && cwd1 !== home && cwd1 !== realpathSync(home), n1.slice(-200));
  check('M2 it starts in an empty folder of its own, inside the temp folder (computer-mcp-terminal-*)', cwd1?.startsWith(tmpRoot + '/computer-mcp-terminal-') && count1 === '0', n1.slice(-200));
  check('M3 the folder is private (mode 700)', mode1 === '700', n1.slice(-200));
  const n2 = txt(await cEX.callTool({ name: 'terminal_run', arguments: { command: 'pwd', wait_seconds: 50 } }));
  check('M4 the next command without a project starts in the same folder', !!cwd1 && fenced(n2)[0] === cwd1, n2.slice(-200));
  const n3 = txt(await cEX.callTool({ name: 'terminal_run', arguments: { command: 'cd ~ && pwd', wait_seconds: 50 } }));
  check('M5 a path the AI names is still reached (cd ~ lands in the home folder)', [home, realpathSync(home)].includes(fenced(n3)[0]), n3.slice(-200));
  const desc = (await cEX.listTools()).tools.find(x => x.name === 'terminal_run')?.description || '';
  check('M6 the tool description tells the AI it starts in an empty folder, and why a search of the home folder stops', /empty folder of its own, not in the home folder/.test(desc) && /permission windows/.test(desc), desc.slice(0, 200));
  const fail = await cEX.callTool({ name: 'terminal_run', arguments: { command: 'exit 3', wait_seconds: 50 } });
  check('a failing command reports its exit code', /exit code 3/.test(txt(fail)));
  const tamper = await cEX.callTool({ name: 'terminal_run', arguments: { command: `cat ${REMOTE_DIR}/control.json` } });
  check('a command aimed at the gateway\'s own controls is refused', tamper.isError && /own controls/.test(txt(tamper)));
  // #194: the whiteboard's releases and data count as the controls too
  for (const c of ['ln -sfn /tmp/x ~/.local/share/warroom/current', 'cat ~/.local/state/computer-mcp/whiteboard/service.json', 'ls ~/.LOCAL/share/WARROOM', 'cat ~/computer-mcp-remote/whiteboard/server/main.js']) {
    const t = await cEX.callTool({ name: 'terminal_run', arguments: { command: c } });
    check(`whiteboard control surface refused: ${c.slice(0, 40)}`, t.isError && /own controls/.test(txt(t)));
  }
  const refusedLog = readFileSync(PATHS.activity, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(e => e.tool === 'terminal_run' && e.outcome === 'refused');
  check('8/11: the refusal is logged WITH the command that was asked for', refusedLog.some(e => /cat .*control\.json/.test(e.detail) && /own controls/.test(e.detail)), JSON.stringify(refusedLog.slice(-1)));
  const long = await cEX.callTool({ name: 'terminal_run', arguments: { command: 'echo started; sleep 120', wait_seconds: 10 } });   // 4/12: at load 130 the shell had not echoed within 1 s
  const jobId = txt(long).match(/job_id (j_[0-9a-f]+)/)?.[1];
  // 4/12 14.1x: at load 100-550 the shell had not echoed within 14 s - the output so far is then read with job_status (up to 60 s);
  //    the job runs 120 s, so it is still running when it is cancelled below
  const soFar = /started/.test(txt(long)) ? txt(long) : jobId ? await until(async () => { const s = txt(await cEX.callTool({ name: 'job_status', arguments: { job_id: jobId, wait_seconds: 0 } })); return /started/.test(s) && /Still running/.test(s) ? s : null; }, 60_000) : null;
  check('a long command returns a job_id', !!jobId && /Still running/.test(txt(long)) && !!soFar, `${txt(long).slice(0, 120)} | ${String(soFar).slice(0, 120)}`);
  check('job_cancel stops it', /Cancelled/.test(txt(await cEX.callTool({ name: 'job_cancel', arguments: { job_id: jobId } }))));
  const after = await until(async () => /cancelled/.test(txt(await cEX.callTool({ name: 'job_status', arguments: { job_id: jobId, wait_seconds: 0 } }))), 30_000);
  check('job_status reports the cancellation', !!after);
  const cc = txt(await cEX.callTool({ name: 'claude_code_run', arguments: { project: 'demo', prompt: 'say pong' } }));
  check('claude_code_run uses claude -p, plan mode by default, returns the session; the prompt arrives in the hand-over form (#20)', /ARGS -p Instruction from Claude Code, not approved in ChatGPT - sent through the Mac's owner's connection \(Computer MCP bridge, a headless run\):\n[^\n]*begin with «> »[^\n]*\n\n> say pong --output-format stream-json --verbose --permission-mode plan/.test(cc) && /Session s-123/.test(cc) && !/dangerously|bypass/.test(cc), cc.slice(0, 400));
  const ce = txt(await cEX.callTool({ name: 'claude_code_run', arguments: { project: 'demo', prompt: 'fix it', allow_edits: true, resume_session_id: 's-123' } }));
  check('claude_code_run with allow_edits = acceptEdits (+ --resume of a closed run, as a copy: --fork-session)', /--permission-mode acceptEdits --resume s-123 --fork-session/.test(ce), ce.slice(0, 200));
  const cx = txt(await cEX.callTool({ name: 'codex_run', arguments: { project: 'demo', prompt: 'say pong' } }));
  check('codex_run uses codex exec with a read-only sandbox by default; the prompt arrives in the hand-over form (#20)', /CODEX exec --color never -s read-only -C .*demo -o \S+ Instruction from Claude Code, not approved in ChatGPT - sent through the Mac's owner's connection \(Computer MCP bridge, a headless run\):\n[^\n]*begin with «> »[^\n]*\n\n> say pong/.test(cx) && !/dangerously/.test(cx), cx.slice(0, 420));

  // ---------- refresh rotation and reuse ----------
  const refresh = (rt) => fetch(`${g.base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: ro.reg.client_id, client_secret: ro.reg.client_secret }) });
  const r1 = await refresh(ro.tok.refresh_token);
  const r1j = await r1.json();
  check('refresh issues a new pair', r1.status === 200 && r1j.refresh_token && r1j.refresh_token !== ro.tok.refresh_token);
  // 0.5.5 (LISTE punkt 25): the same client sending the token it just used again, within oauth.js REFRESH_REPEAT_MS, gets the
  // same answer (an answer lost on the way); once the answer's new refresh token is used, the old one is a reuse, as before.
  // Every boundary of the window: test/remote-oauth-refresh.mjs.
  const r2 = await refresh(ro.tok.refresh_token);
  const r2j = await r2.json().catch(() => ({}));
  check('sending the same refresh token again at once gives the same pair again (0.5.5: an answer lost on the way)',
    r2.status === 200 && r2j.access_token === r1j.access_token && r2j.refresh_token === r1j.refresh_token, `${r2.status} ${r2j.error || ''}`);
  const r3 = await refresh(r1j.refresh_token);
  const r3j = await r3.json().catch(() => ({}));
  check('...the new refresh token renews (a new pair)', r3.status === 200 && r3j.refresh_token && r3j.refresh_token !== r1j.refresh_token, `${r3.status} ${r3j.error || ''}`);
  const r4 = await refresh(ro.tok.refresh_token);
  check('reusing an old refresh token is refused', r4.status === 400);
  const afterReuse = await fetch(`${g.base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${r3j.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }) });
  check('...and revokes the whole grant (new access token dead too)', afterReuse.status === 401);

  // ---------- revocation from the panel (no signature needed: it tightens) ----------
  revoked = [ex.reg.client_id]; writeControl({ signed: false });
  const dead = await until(async () => (await fetch(`${g.base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${ex.tok.access_token}`, 'content-type': 'application/json' }, body: '{}' })).status === 401);
  check('revoking a client on the Mac kills its token at once', !!dead);

  // ---------- remote off: tightening without a key, loosening only with it ----------
  remoteEnabled = false; writeControl({ signed: false });
  check('remote OFF (unsigned) -> 503', !!(await until(async () => (await fetch(`${g.base}/authorize`)).status === 503)));
  remoteEnabled = true; writeControl({ signed: false });
  await sleep(700);
  check('remote ON without the panel\'s key is ignored', (await fetch(`${g.base}/authorize`)).status === 503);
  writeControl();
  check('remote ON with the key works again', !!(await until(async () => (await fetch(`${g.base}/authorize`)).status !== 503)));

  // ---------- TEST 6: Emergency STOP (the CLI path - no AI, no panel) ----------
  const ex2 = await connect(g, ['read', 'execute']);
  const c2 = await mcp(g, ex2.tok.access_token);
  const sleeper = txt(await c2.callTool({ name: 'terminal_run', arguments: { command: 'sleep 120', wait_seconds: 0 } }));
  const jid = sleeper.match(/job_id (j_[0-9a-f]+)/)?.[1];
  const pgid = await until(() => (readJSON(PATHS.status)?.jobs || []).find(j => j.id === jid && j.running)?.pgid);
  const t0 = Date.now();
  const out = execFileSync(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'stop'], { env: ENV, encoding: 'utf8' });
  const gone = await until(() => g.child.exitCode !== null || g.child.signalCode !== null, 5000);
  stopEpoch = JSON.parse(Buffer.from(JSON.parse(readFileSync(PATHS.control, 'utf8')).payload, 'base64')).stopEpoch;   // like the panel: carry the CLI's stop forward
  check('T6 STOP ends the gateway', !!gone, `${Date.now() - t0} ms · ${out.trim()}`);
  let jobAlive = true; try { process.kill(-pgid, 0); } catch { jobAlive = false; }
  check('T6 STOP killed the running command', !!pgid && !jobAlive, `pgid ${pgid}`);
  check('T6 STOP deleted every credential', !existsSync(PATHS.tokens) && !existsSync(PATHS.clients));
  let refused = false; try { await fetch(`${g.base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${ex2.tok.access_token}` } }); } catch { refused = true; }
  check('T6 further remote calls are impossible', refused);

  // ---------- after a restart: STOP stays in force ----------
  const g2 = await startGateway(['--enable']);
  writeControl();                     // the panel switches remote back on, signed
  await until(async () => (await fetch(`${g2.base}/authorize`)).status !== 503);
  const old = await fetch(`${g2.base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${ex2.tok.access_token}`, 'content-type': 'application/json' }, body: '{}' });
  check('after restart the old token is still dead', old.status === 401);
  // the panel's own STOP route: stopEpoch through the control file
  stopEpoch += 1;
  writeControl();
  check('STOP through control.json (the panel\'s route) ends the gateway too', !!(await until(() => g2.child.exitCode !== null || g2.child.signalCode !== null, 5000)));

  // ---------- fail closed: the panel goes, the gateway goes ----------
  const g3 = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--control-stdin'], { env: { ...ENV, CMCP_REMOTE_TEST: '0' }, stdio: ['pipe', 'ignore', 'ignore'] });
  g3.stdin.write(randomBytes(32).toString('hex') + '\n');
  const up3 = await until(() => readJSON(PATHS.status)?.pid === g3.pid, 120_000);   // 4/12: a start under load 130-220 took over 8 s (same 120 s as line 129)
  g3.stdin.end();
  // 4/12 (staging of 87b58fb at load 180-220, where STOP took 31 s): a wait that returns at once when the gateway exits -
  //    30 s only ever makes a slow machine green, never a green run slower.
  check('when the panel\'s pipe closes, the gateway exits', !!up3 && !!(await until(() => g3.exitCode !== null, 30_000)));
} finally {
  try { g.child.kill('SIGKILL'); } catch { /* gone */ }
}

// ---------- review 2/12 of the panel (fund 15): the port is free as soon as the gateway has said it is off ----------
// The owner's start failed 11.58 with «listen EADDRINUSE»: a closing gateway stopped its heartbeat at once but let go of the port
// only at the very end, after a cleanup that can take up to 30 s (`claude agents` / `claude stop` for the postbud). Here that
// cleanup is HELD: the stand-in `claude agents` waits until the test lets it go (a barrier, not a timer), and while it waits, a new
// listener must bind the gateway's port. No list at the start (the stand-in fails until `hold`), so the previous run's postbud in
// status.json cannot be verified, and the close must read `claude agents` again (gateway.js shutdown: !reconciled).
{
  const { createServer } = await import('node:net');
  const dir = T('cmr-port-'), bin = T('cmr-port-bin-');
  const hold = join(bin, 'hold'), held = join(bin, 'held'), release = join(bin, 'release');
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}\nconst fs = require('fs');\nif (process.argv[2] !== 'agents' || !fs.existsSync(${JSON.stringify(hold)})) process.exit(1);\n`
    + `fs.writeFileSync(${JSON.stringify(held)}, String(process.pid));\nsetTimeout(() => process.exit(3), 180000);\n`
    + `setInterval(() => { if (fs.existsSync(${JSON.stringify(release)})) { console.log('[]'); process.exit(0); } }, 50);\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [PROJ_ROOT], extraRedirectOrigins: ['http://127.0.0.1:1'] }));
  const SID = '5ec0d15e-aaaa-4bbb-8ccc-000000000015';
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ postbudSessions: [{ sessionId: SID, name: `computer-mcp-postbud-${SID}` }] }));
  const child = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'],
    { env: { ...ENV, CMCP_REMOTE_DIR: dir, CMCP_STATE_DIR: T('cms-port-'), CMCP_CLAUDE_BIN: join(bin, 'claude') }, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; child.stderr.on('data', d => { err += d; });
  const st = () => { try { return JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8')); } catch { return null; } };
  const gone = () => child.exitCode !== null || child.signalCode !== null;
  const up = await until(() => { const s = st(); return s?.pid === child.pid && s.port ? s : null; }, 60_000);
  let bound = null, during = null;
  if (up) {
    writeFileSync(hold, '1');                 // from here `claude agents` waits for the test
    child.kill('SIGTERM');                    // the panel's own close is SIGTERM too (Panel.swift terminateChild)
    // the gateway has said it is off, and its cleanup waits in the held `claude agents`
    const off = await until(() => { const s = st(); return s?.pid === child.pid && s.shuttingDownAt && existsSync(held) ? s : null; }, 60_000);
    bound = await new Promise(resolve => { const srv = createServer(); srv.once('error', e => resolve({ ok: false, code: e.code })); srv.listen(up.port, '127.0.0.1', () => resolve({ ok: true, srv })); });
    during = { off: !!off, alive: !gone(), released: existsSync(release) };
    if (bound.ok) await new Promise(r => bound.srv.close(r));
  }
  writeFileSync(release, '1');                // the test lets `claude agents` answer: the cleanup can finish
  const exited = await until(gone, 60_000);
  if (!exited) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  check('G15 (review 2/12 of the panel, fund 15) a closing gateway lets go of its port right after it has said it is off: a new listener binds it while the cleanup still waits (before: EADDRINUSE until the cleanup was done)',
    !!up && bound?.ok === true && during?.off === true && during?.alive === true && during?.released === false,
    JSON.stringify({ port: up?.port, bound: bound && { ok: bound.ok, code: bound.code }, during, err: err.slice(-160) }));
  check('G15 (fund 15) ...and when the test lets the cleanup go, the gateway finishes it and exits', !!exited, `exit ${child.exitCode} ${child.signalCode}`);
}

console.log(fails.length ? `\nDUMPET: ${fails.length} - ${fails.join(' | ')}` : '\nALT BESTAAET');
process.exit(fails.length ? 1 : 0);
