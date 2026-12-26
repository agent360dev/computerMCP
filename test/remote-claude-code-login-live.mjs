// Opt-in live measurement (CMCP_LIVE_CLAUDE=1): the REAL Claude Code CLI logs in to a sandbox gateway, end to end.
// The owner 20/11 ~14.4x (the connection guide): before the guide may say «Claude Code: works», this measures it.
//
//   L1 `claude mcp add --transport http <name> <url>` + `claude mcp login <name> --no-browser` against a gateway on loopback
//   L2 how Claude Code registers: Dynamic Client Registration (a POST /register) or a Client ID Metadata Document (a URL as
//      client_id at /authorize, no /register) - read off a logging proxy in front of the gateway
//   L3 the redirect it registers (http://localhost:<port>/callback - code.claude.com/docs/en/mcp) is accepted, and the request
//      waits on the Mac with the code; the panel would show «Redirects to localhost:<port>»
//   L4 nothing without the approval: no code reaches Claude Code before the (stand-in) approval
//   L5 after the approval Claude Code gets its token, and `claude mcp get` connects with it (MCP over HTTP with the bearer)
//
// What this run never touches (ejeren's rule, OPGAVE-forbindelsesguide.md «Rør aldrig»):
//   - their Claude Code setup: CLAUDE_CONFIG_DIR is a fresh folder in $TMPDIR, so the config, AND the Keychain item, are this
//     run's own. Claude Code 2.1.263 names its item «Claude Code-credentials-<first 8 hex of sha256(CLAUDE_CONFIG_DIR)>» when
//     CLAUDE_CONFIG_DIR is set (read in the binary, function Sx) - never their «Claude Code-credentials». The run deletes only
//     that item, by its exact name, and checks ~/.claude.json does not name the test server.
//   - their browser: `--no-browser` (skipBrowserOpen in the login handler); BROWSER and `open` point at a no-op that logs.
//   - the live gateway: its own CMCP_REMOTE_DIR, tunnel "none" on loopback, test-only store key, no whiteboard, no postbud.
// The approval is a STAND-IN: this run signs control.json with the test key the gateway was given (CMCP_REMOTE_TEST=1 only),
// where the panel would sign it after Touch ID. Touch ID itself is proved only live, with the owner at the Mac.
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { createServer as createTcp, connect as tcpConnect } from 'node:net';
import { homedir } from 'node:os';

if (process.env.CMCP_LIVE_CLAUDE !== '1') { console.log('SPRUNGET OVER: set CMCP_LIVE_CLAUDE=1 to run the real Claude Code CLI against a sandbox gateway'); process.exit(0); }
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = realpathSync(process.env.TMPDIR || '/tmp');
const BASE = realpathSync(mkdtempSync(join(TMP, 'ccl-')));
const REMOTE_DIR = join(BASE, 'remote'); mkdirSync(REMOTE_DIR);
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const { signPayload, readJSON, PATHS } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const CFG = join(BASE, 'claude-cfg'); mkdirSync(CFG);
if (CFG === join(homedir(), '.claude') || CFG.startsWith(join(homedir(), '.claude') + '/')) throw new Error('refusing: CLAUDE_CONFIG_DIR would be the real one');
const NAME = `cmcp-guide-proeve-${randomBytes(3).toString('hex')}`;
const OUT = process.env.CMCP_LIVE_OUT || join(BASE, 'result.json');
const fails = []; let checks = 0; const result = { name: NAME, base: BASE, root: ROOT, checks: [] };
const check = (l, c, d = '') => { checks++; result.checks.push({ l, ok: !!c, d: String(d).slice(0, 400) }); console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };

// the no-op «browser»: anything that tries to open a URL is logged here and nothing opens
const SHIM = join(BASE, 'shim'); mkdirSync(SHIM);
const OPENED = join(BASE, 'opened.log');
for (const n of ['open', 'xdg-open', 'browser']) { writeFileSync(join(SHIM, n), `#!/bin/sh\necho "$0 $*" >> '${OPENED}'\n`); chmodSync(join(SHIM, n), 0o755); }
const CLAUDE = process.env.CMCP_CLAUDE_BIN || execFileSync('/bin/sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).trim();
// A person's Claude Code, not a child of the session running this test: measured 20/11, the run inherited the parent session's
// CLAUDE_CODE_SESSION_ID, CLAUDE_CODE_CHILD_SESSION, CLAUDE_CODE_MESSAGING_SOCKET, MCP_CONNECTION_NONBLOCKING and more - every
// CLAUDE*/MCP_*/ANTHROPIC_* variable goes, then only this run's own CLAUDE_CONFIG_DIR is set.
const CENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|MCP_|ANTHROPIC_)/.test(k)));
Object.assign(CENV, { CLAUDE_CONFIG_DIR: CFG, BROWSER: join(SHIM, 'browser'), PATH: `${SHIM}:${process.env.PATH}`, TMPDIR: TMP + '/' });
result.env = Object.keys(CENV).filter(k => /^(CLAUDE|MCP_|ANTHROPIC_)/.test(k));
const KC_SERVICE = `Claude Code-credentials-${createHash('sha256').update(CFG.normalize('NFC')).digest('hex').slice(0, 8)}`;
result.keychainService = KC_SERVICE; result.claude = CLAUDE;
result.calls = [];
const claude = (args, t = 60_000, extra = {}) => { const t0 = Date.now(); const r = spawnSync(CLAUDE, args, { env: { ...CENV, ...extra }, cwd: BASE, encoding: 'utf8', timeout: t }); result.calls.push({ args: args.slice(0, 2).join(' '), t0, t1: Date.now(), status: r.status, signal: r.signal }); return r; };
try { result.claudeVersion = claude(['--version']).stdout.trim(); } catch { /* reported below */ }

// ---------- the logging proxy in front of the gateway (so the guide can say what Claude Code actually sends) ----------
const log = []; let target = 0;
const proxy = createServer((req, res) => {
  const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => {
    const body = Buffer.concat(chunks); const u = new URL(req.url, 'http://x');
    const e = { at: Date.now(), method: req.method, path: u.pathname, bodyBytes: body.length };
    log.push(e);                 // at receipt: a request the gateway never answers is still seen
    if (u.pathname === '/authorize') e.query = { client_id: u.searchParams.get('client_id'), redirect_uri: u.searchParams.get('redirect_uri'), scope: u.searchParams.get('scope'), resource: u.searchParams.get('resource'), code_challenge_method: u.searchParams.get('code_challenge_method') };
    if (u.pathname === '/register') { try { const j = JSON.parse(body.toString('utf8')); e.register = { client_name: j.client_name, redirect_uris: j.redirect_uris, token_endpoint_auth_method: j.token_endpoint_auth_method, grant_types: j.grant_types, scope: j.scope }; } catch { e.register = 'unparsed'; } }
    if (u.pathname === '/token') { const p = new URLSearchParams(body.toString('utf8')); e.token = { grant_type: p.get('grant_type'), redirect_uri: p.get('redirect_uri'), has_client_secret: !!p.get('client_secret'), resource: p.get('resource') }; }
    if (u.pathname === '/mcp') e.bearer = /^Bearer /.test(req.headers.authorization || '');
    const up = httpRequest({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers: req.headers }, (r) => {
      e.status = r.statusCode; e.answeredAt = Date.now();
      if (r.statusCode >= 400 && e.path !== '/mcp') { let t = ''; r.on('data', c => { if (t.length < 300) t += c; }); r.on('end', () => { e.errorBody = t.slice(0, 300); }); }
      res.writeHead(r.statusCode, r.headers); r.pipe(res);
    });
    up.on('error', (err) => { e.status = 0; e.error = err.message; res.writeHead(502); res.end(); });
    up.end(body);
  });
});
await new Promise(r => proxy.listen(0, '127.0.0.1', r));
// A raw TCP door in front of the HTTP proxy: every connection and its first bytes, with the time - so «Claude Code sent nothing»
// and «the proxy held it back» can be told apart (measured 20/11: `claude mcp get` timed out with no request logged).
const conns = []; result.conns = conns;
const door = createTcp(sock => { const c = { at: Date.now(), first: '' }; conns.push(c); const up = tcpConnect(proxy.address().port, '127.0.0.1');
  sock.once('data', d => { c.firstAt = Date.now(); c.first = d.toString('latin1').split('\r\n')[0].slice(0, 120); });
  sock.on('close', () => { c.closedAt = Date.now(); }); sock.on('error', () => {}); up.on('error', () => {}); sock.pipe(up); up.pipe(sock); });
await new Promise(r => door.listen(0, '127.0.0.1', r));
const P = door.address().port;
const PUBLIC = `http://127.0.0.1:${P}`;

// ---------- the sandbox gateway: defaults only (no extraRedirectOrigins), so this measures what ships ----------
const PROJ = join(BASE, 'proj'); mkdirSync(PROJ);
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none', publicUrl: PUBLIC }, projectRoots: [PROJ], whiteboard: { controlBoard: false, agents: false }, postbud: { onDemand: false } }));
const KEY = randomBytes(32);
const GENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_REMOTE_KEYCHAIN_SERVICE: `Computer MCP Remote TEST ${randomBytes(4).toString('hex')}`, CMCP_REMOTE_TEST: '1',
  CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'),
  CMCP_STATE_DIR: join(BASE, 'state'), CMCP_STATUS_IKON: '0', CMCP_WHITEBOARD_DIR: join(BASE, 'wb') };
let seq = 10; const approvals = {};
const control = () => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals })));
let gw = null, gwOut = '';
let loginProc = null, loginOut = '';
try {
  gw = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: GENV, stdio: ['pipe', 'pipe', 'pipe'] });
  gw.stdout.on('data', d => { gwOut += d; }); gw.stderr.on('data', d => { gwOut += d; });
  const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.port ? s : null; }, 60_000);
  if (!st) throw new Error('the sandbox gateway did not start: ' + gwOut.slice(-300));
  target = st.port;
  check('setup: sandbox gateway on loopback behind the logging proxy, issuer = the proxy address', (await (await fetch(`${PUBLIC}/.well-known/oauth-authorization-server`)).json()).issuer?.startsWith(PUBLIC), PUBLIC);
  const meta = await (await fetch(`${PUBLIC}/.well-known/oauth-authorization-server`)).json();
  result.metadata = { registration_endpoint: meta.registration_endpoint, client_id_metadata_document_supported: meta.client_id_metadata_document_supported ?? null, token_endpoint_auth_methods_supported: meta.token_endpoint_auth_methods_supported };

  // L1
  const add = claude(['mcp', 'add', '--scope', 'user', '--transport', 'http', NAME, `${PUBLIC}/mcp`]);
  result.add = (add.stdout + add.stderr).trim().slice(0, 400);
  check('L1 `claude mcp add --transport http` adds the server (in the sandbox config only)', add.status === 0 && readFileSync(join(CFG, '.claude.json'), 'utf8').includes(NAME), result.add);

  // Calibration for L5 (measured 20/11: after the login, `claude mcp get` opened no connection in 30 or 150 s): the same
  // health check BEFORE the login - does it reach this gateway at all, and how fast does it answer?
  { const c0 = conns.length, t0 = Date.now(); const pre = claude(['mcp', 'get', NAME], 90_000);
    result.getBeforeLogin = { ms: Date.now() - t0, connections: conns.slice(c0).map(c => c.first), out: (pre.stdout + pre.stderr).replace(/\s+/g, ' ').slice(0, 300) }; }
  // A pseudo-terminal for the login: without a TTY on stdin it gives up before the callback (onWaitingForCallback). Measured
  // 20/11: /usr/bin/script refuses a pipe as its stdin («tcgetattr/ioctl: Operation not supported on socket»), so a few
  // lines of Python's pty relay our pipe to it instead.
  const PTY = join(BASE, 'pty-run.py');
  writeFileSync(PTY, ['import os, pty, select, sys', 'pid, fd = pty.fork()', 'if pid == 0:', '    os.execvp(sys.argv[1], sys.argv[1:])',
    'inp = True', 'while True:', '    r, _, _ = select.select([fd] + ([0] if inp else []), [], [], 0.5)', '    if fd in r:',
    '        try: d = os.read(fd, 4096)', '        except OSError: break', '        if not d: break', '        os.write(1, d)',
    '    if inp and 0 in r:', '        d = os.read(0, 4096)', '        if d: os.write(fd, d)', '        else: inp = False',
    '    if os.waitpid(pid, os.WNOHANG)[0]: break', ''].join('\n'));
  loginProc = spawn('/usr/bin/python3', ['-I', PTY, CLAUDE, 'mcp', 'login', NAME, '--no-browser'], { env: CENV, cwd: BASE, stdio: ['pipe', 'pipe', 'pipe'] });
  loginProc.stdout.on('data', d => { loginOut += d; }); loginProc.stderr.on('data', d => { loginOut += d; });
  // Claude Code prints the URL as a terminal hyperlink (OSC 8: ESC ] 8 ;; <url> BEL <text> ESC ] 8 ;; BEL) - measured 20/11, the
  // first try took the escape bytes into the URL and /authorize answered 400. The link's target is read; then the plain text.
  const clean = () => loginOut.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '');
  const authUrl = await until(() => {
    const osc = loginOut.match(/\x1b\]8;;(http[^\x07\x1b]+\/authorize\?[^\x07\x1b]+)(\x07|\x1b\\)/);
    if (osc) return osc[1];
    const m = clean().match(new RegExp(`${PUBLIC.replace(/[.:/]/g, '\\$&')}/authorize\\?[^\\s\\x00-\\x1f]+`)); return m ? m[0] : null;
  }, 45_000);
  result.loginOutBeforeApproval = clean().slice(-800);
  check('L1 `claude mcp login --no-browser` prints an authorization URL on this gateway', !!authUrl, authUrl ? authUrl.slice(0, 160) : clean().slice(-300));
  const reg = log.find(e => e.path === '/register' && e.method === 'POST');
  result.register = reg || null;
  const authz = log.find(e => e.path === '/authorize');
  check('L2 Claude Code registers with Dynamic Client Registration (POST /register), because this server does not advertise CIMD',
    !!reg && result.metadata.client_id_metadata_document_supported === null, JSON.stringify(reg?.register || null));
  check('L2 ...and it did not try a URL as client_id (CIMD) first', !log.some(e => e.path === '/authorize' && /^https?:/.test(e.query?.client_id || '')), JSON.stringify(log.filter(e => e.path === '/authorize').map(e => e.query?.client_id)));
  check('L3 the redirect it registers is a loopback callback (http://localhost:<port>/callback) and the gateway accepts it (201)',
    reg?.status === 201 && (reg?.register?.redirect_uris || []).every(u => /^http:\/\/(localhost|127\.0\.0\.1):\d+\/callback$/.test(u)), JSON.stringify(reg));
  if (authUrl) {
    // the «browser»: open the authorization URL the way a browser would, and read the waiting page's poll
    const page = await (await fetch(authUrl.replace(/[)\].,]+$/, ''))).text();
    const waitPath = JSON.parse((page.match(/var u=("[^"]+")/) || [, '""'])[1]);
    const shown = (page.match(/<div class="code">([^<]+)<\/div>/) || [])[1];
    const pend = await until(() => (readJSON(PATHS.status)?.pending || [])[0]);
    result.pending = pend ? { clientName: pend.clientName, redirectHost: pend.redirectHost, scopesRequested: pend.scopesRequested, codeMatches: shown === pend.code } : null;
    check('L3 the request waits on the Mac with the same 6-digit code as the browser page, and names where it redirects (what the panel shows)',
      !!pend && shown === pend.code && /^localhost:\d+$|^127\.0\.0\.1:\d+$/.test(pend.redirectHost), JSON.stringify(result.pending));
    // L4: nothing before the approval
    await sleep(2500);
    const early = waitPath ? await (await fetch(PUBLIC + waitPath)).json() : null;
    check('L4 before any approval: no code, no token (the poll says pending, Claude Code got no /token)', early?.state === 'pending' && !early.location && !log.some(e => e.path === '/token'), JSON.stringify(early));
    // the stand-in for the panel's Touch ID-gated approval: read only
    approvals[pend.requestId] = { decision: 'approve', scopes: ['read'], at: Date.now() }; control();
    const loc = await until(async () => (await (await fetch(PUBLIC + waitPath)).json()).location, 15_000);
    result.redirectTo = loc ? new URL(loc).origin + new URL(loc).pathname : null;
    // the browser follows the redirect to Claude Code's own listener; if none listens, paste it at the prompt
    let delivered = false;
    try { const r = await fetch(loc, { signal: AbortSignal.timeout(8000) }); delivered = r.status < 500; result.callbackStatus = r.status; } catch (e) { result.callbackError = e.message; }
    if (!delivered) { loginProc.stdin.write(loc + '\r'); result.pasted = true; }
    await until(() => loginProc.exitCode !== null || /success|authenticated|signed in/i.test(clean()), 45_000);
    await sleep(500);
    result.loginOut = clean().slice(-900);
    const tok = log.find(e => e.path === '/token' && e.method === 'POST');
    check('L5 after the approval Claude Code exchanges the code at /token (200) - redirect_uri the same loopback callback',
      tok?.status === 200 && /^http:\/\/(localhost|127\.0\.0\.1):\d+\/callback$/.test(tok?.token?.redirect_uri || ''), JSON.stringify(tok));
    check('L5 ...and the login says so', /success|authenticated|signed in/i.test(result.loginOut), result.loginOut.slice(-300));
    // as a person's terminal: the login has ended before anything else runs (measured 20/11: with the login process still
    // alive, `claude mcp get` sent nothing for 30 s) - how long it takes to end by itself is recorded
    const loginEnd = await until(() => loginProc.exitCode !== null ? Date.now() : null, 30_000);
    result.loginExitedAfterMs = loginEnd ? loginEnd - (log.find(e => e.path === '/token')?.answeredAt || loginEnd) : null;
    check('L5 `claude mcp login` ends by itself after the login', loginEnd !== null, `${result.loginExitedAfterMs} ms after /token`);
    // CMCP_LIVE_MCP_TIMEOUT: Claude Code's own MCP_TIMEOUT for this health check (measured 20/11: with its default 30 s it opened
    // no connection at all; a POST /mcp came ~60 s after the start)
    const get = claude(['mcp', 'get', NAME], 200_000, process.env.CMCP_LIVE_MCP_TIMEOUT ? { MCP_TIMEOUT: process.env.CMCP_LIVE_MCP_TIMEOUT } : {});
    result.get = (get.stdout + get.stderr).trim().slice(0, 700);
    const mcpCalls = log.filter(e => e.path === '/mcp' && e.bearer);
    // The instrument's own calibration (measured 20/11, ccl-efter9): `claude mcp get` BEFORE the login - no token at all - also
    // opened no connection and timed out. A health check that never dials says nothing about the gateway: then the tool
    // connection is reported UMÅLT, never as a pass and never as the gateway's fault.
    const blind = result.getBeforeLogin && result.getBeforeLogin.connections.length === 0 && /timed out/.test(result.getBeforeLogin.out);
    const connected = mcpCalls.some(e => e.status === 200) && /connected/i.test(result.get) && !/needs auth|failed/i.test(result.get);
    if (blind && !connected) { result.toolsUnmeasured = 'claude mcp get opens no connection in this sandbox, before the login as well'; console.log(`UMÅLT L5 the tool connection after the login: ${result.toolsUnmeasured}`); }
    else check('L5 `claude mcp get` connects with the token: MCP over HTTP with a bearer, answered 200, and the CLI says connected', connected, result.get.replace(/\s+/g, ' ').slice(0, 300));
    const cl = await until(() => (readJSON(PATHS.status)?.clients || []).find(c => c.clientId === pend.clientId), 5000);
    result.client = cl ? { name: cl.name, scopes: cl.scopes } : null;
    check('L5 the panel lists it as a connected client with exactly the approved scope (read)', !!cl && cl.scopes.join('+') === 'read', JSON.stringify(result.client));
  }
} catch (e) {
  check('the run completed', false, e.stack);
} finally {
  try { loginProc?.kill('SIGTERM'); } catch { /* gone */ }
  try { claude(['mcp', 'logout', NAME], 30_000); } catch { /* reported by the checks below */ }
  try { claude(['mcp', 'remove', '--scope', 'user', NAME], 30_000); } catch { /* idem */ }
  // this run's Keychain item only, by its exact name
  const kcHas = () => spawnSync('/usr/bin/security', ['find-generic-password', '-s', KC_SERVICE], { stdio: 'ignore' }).status === 0;
  result.keychainItemCreated = kcHas();
  if (result.keychainItemCreated) spawnSync('/usr/bin/security', ['delete-generic-password', '-s', KC_SERVICE], { stdio: 'ignore' });
  result.keychainItemLeft = kcHas();
  try { gw?.kill('SIGTERM'); await until(() => gw.exitCode !== null || gw.signalCode !== null, 15_000); } catch { /* gone */ }
  proxy.close(); door.close();
  result.proxyLog = log;
  result.opened = existsSync(OPENED) ? readFileSync(OPENED, 'utf8') : '';
  let realCfg = ''; try { realCfg = readFileSync(join(homedir(), '.claude.json'), 'utf8'); } catch { /* none */ }
  check('cleanup: the owner\'s own ~/.claude.json never names the test server', !realCfg.includes(NAME));
  check('cleanup: nothing tried to open a browser', result.opened === '', result.opened);
  check('cleanup: this run\'s own Keychain item is gone (the owner\'s «Claude Code-credentials» is never touched)', !result.keychainItemLeft, `${KC_SERVICE} created=${result.keychainItemCreated}`);
  result.gatewayErrors = (readJSON(PATHS.status)?.errors || []).map(e => `${e.kind}: ${e.message}`).slice(-10);
  writeFileSync(OUT, JSON.stringify(result, null, 1));
  console.log(`\nresult: ${OUT}`);
  console.log((fails.length ? `DUMPET: ${fails.length} of ${checks} checks` : `ALT GRØNT: ${checks} checks`) + (result.toolsUnmeasured ? ` · UMÅLT: the tool connection after the login (${result.toolsUnmeasured})` : ''));
  process.exit(fails.length ? 1 : 0);
}
