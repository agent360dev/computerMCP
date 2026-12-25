// Login for Claude (the owner 20/11 14.4x, the connection guide): until 20/11 the gateway let only ChatGPT register
// (oauth.js DEFAULT_REDIRECT_ORIGINS = chatgpt.com + chat.openai.com), so Claude and Claude Code were refused at the first
// step («redirect … is not ChatGPT»; measured with the real Claude Code 2.1.263, test/remote-claude-code-login-live.mjs).
//
//   R1 the rule (oauth.js redirectAllowed), every case from OPGAVE-forbindelsesguide.md: Claude's callbacks on claude.ai and
//      claude.com, Claude Code's loopback (http://localhost and http://127.0.0.1, any port) - and NOT claude.ai.evil.com,
//      localhost.evil.com, 127.0.0.2, https://localhost, [::1], javascript:, user info, a fragment, an empty list
//   R2 ChatGPT is unchanged: its callbacks still register
//   R3 the log line is true now (no «is not ChatGPT»), and the monitor's alert says what was refused
//   against the REAL gateway process (no extraRedirectOrigins - the defaults that ship):
//   G1 /register: Claude's and Claude Code's callbacks 201; the refused ones 400, and nothing is stored for them
//   G2 a registration grants NOTHING: no code, no token, no MCP before the approval - a made-up code, the poll, /mcp,
//      an approval signed with the wrong key (what anything but the panel can write), a denial
//   G3 only the panel's approval (signed with its key - after Touch ID in the app) gives a code, and the token carries
//      exactly the approved scope (read), not what the client asked for (read execute)
//   G4 Claude Code's loopback: another port on the same host is accepted at /authorize (RFC 8252 §7.3, the SDK's
//      redirectUriMatches), another host (127.0.0.1 for a localhost registration) is not; the request names localhost
//   G5 the code goes only to the registered callback
//   mini-review 21/11 (REVIEW-forbind-guide.md «Mini-review d5c7e57»):
//   R6/G9 E1 a registration STORED under an older rule (chatgpt.com/share/abc) is refused again at /authorize - a direct 400,
//      no redirect, no request on the Mac, its path in Errors - while one stored with the exact path still works and logs its
//      path, and the old client's refresh token still renews (refreshing never goes through /authorize)
//   R7 E2 the login's own lines (register, token) are not counted as remote tool calls by the monitor
//   R2 E3 query NAMES in the log are percent-encoded (a line break or bidi mark in a name never reaches the panel)
//   R8 security fix 21/11 (oauth-cap): at the limit of 30 clients the oldest registration that never got anything and is older
//      than 15 min makes room (logged), instead of 30 made-up registrations keeping every new client out for a day; a client
//      with a grant, a code or a request on the Mac is never removed; all held or all younger = refused as before
// A mutation run (CMCP_REMOTE_SRC=<copy of mcp-server/remote>) points every import and the gateway at a changed copy.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_REMOTE_SRC || join(ROOT, 'mcp-server', 'remote');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'oredir-')));
const REMOTE_DIR = join(BASE, 'remote'); mkdirSync(REMOTE_DIR);
process.env.CMCP_REMOTE_DIR = REMOTE_DIR; process.env.CMCP_REMOTE_KEYCHAIN = '0'; process.env.CMCP_REMOTE_TEST = '1';
process.env.CMCP_REMOTE_TEST_STORE_KEY = randomBytes(32).toString('hex');
const { signPayload, readJSON, PATHS } = await import(join(SRC, 'state.js'));
const O = await import(join(SRC, 'oauth.js'));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 60_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };

// ---------- R1-R3: the rule, without a gateway ----------
const ACCEPT = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback',
  'http://localhost:56332/callback', 'http://localhost/callback', 'http://127.0.0.1:3118/callback', 'http://127.0.0.1/callback', 'http://LOCALHOST:9/callback'];
const CHATGPT = ['https://chatgpt.com/connector_platform_oauth_redirect'];
// delta review 21/11 D1: ChatGPT too only with its exact callback; chat.openai.com is gone
const REFUSE_CHATGPT = ['https://chat.openai.com/aip/x/oauth/callback', 'https://chat.openai.com/connector_platform_oauth_redirect', 'https://chatgpt.com/anything?next=https://evil',
  'https://chatgpt.com/share/abc', 'https://chatgpt.com/', 'https://chatgpt.com/connector_platform_oauth_redirect/', 'https://chatgpt.com/connector_platform_oauth_redirect?x=1',
  'https://chatgpt.com/connector_platform_oauth_redirect#f', 'https://chatgpt.com/connector_platform_oauth_redirect2', 'https://chatgpt.com/aip/x/oauth/callback'];
// mutation run 20/11 (O3): a suffix match (hostname.endsWith('localhost')) was caught only by a timing flake - these catch it
const REFUSE = ['https://claude.ai.evil.com/api/mcp/auth_callback', 'http://localhost.evil.com:4/callback', 'http://evil.localhost:4/callback',
  'http://evillocalhost/callback', 'http://127.0.0.1.evil.com/callback', 'https://evilclaude.ai/api/mcp/auth_callback', 'http://127.0.0.2:4/callback',
  'https://localhost:4/callback', 'https://127.0.0.1/callback', 'http://[::1]:4/callback', 'javascript:alert(1)', 'http://a@localhost:4/callback',
  'http://a:b@127.0.0.1/callback', 'https://x@claude.ai/api/mcp/auth_callback', 'http://localhost:4/callback#frag', 'http://localhost:4/callback#',
  'http://claude.ai/api/mcp/auth_callback', 'https://claude.ai:8443/api/mcp/auth_callback', 'https://evil.example/cb', 'ftp://localhost/cb', '', 'not a url'];
// review 20/11 fund 2: claude.ai/claude.com only with Claude's exact callback - no other path, no query (fund 3: no other scheme)
const REFUSE_CLAUDE = ['https://claude.ai/', 'https://claude.ai/other/path', 'https://claude.ai/api/mcp/auth_callback/', 'https://claude.ai/api/mcp/auth_callback2',
  'https://claude.ai/api/mcp/auth_callback?next=https://evil.example', 'https://claude.ai/api/mcp/auth_callback?', 'https://claude.com/api/mcp/other',
  'https://claude.ai/API/mcp/auth_callback', 'https://claude.ai/api/mcp/auth%5Fcallback', 'blob:https://claude.ai/x', 'blob:https://chatgpt.com/x',
  'data:text/html,x', 'http://chatgpt.com/connector_platform_oauth_redirect', 'wss://claude.ai/api/mcp/auth_callback'];
check('R1 Claude (claude.ai, claude.com) and Claude Code (http://localhost and http://127.0.0.1, any port or none) are allowed',
  ACCEPT.every(u => O.redirectAllowed(u)), ACCEPT.filter(u => !O.redirectAllowed(u)).join(' '));
check('R1 ...and every look-alike, other scheme, other loopback, user info, fragment or non-URL is refused',
  REFUSE.every(u => !O.redirectAllowed(u)), REFUSE.filter(u => O.redirectAllowed(u)).join(' '));
check('R1 review fund 2 + 3: claude.ai/claude.com ONLY with /api/mcp/auth_callback (no other path, no query), and only https for anything not loopback (no blob:, data:, http:)',
  REFUSE_CLAUDE.every(u => !O.redirectAllowed(u)), REFUSE_CLAUDE.filter(u => O.redirectAllowed(u)).join(' '));
// mutation run 21/11 (O15 survived): on the shipped origins the exact match already implies https (every exact callback starts
// «https://»), so the scheme test is the ONLY guard for an origin from config.json extraRedirectOrigins (gateway.js:97), which
// has no exact callback. Measured on 46accf1 with O15: blob:https://extra.example/cb, http://extra.example/cb and
// blob:http://127.0.0.1:1/cb were let through. Calibrated: the extra origin is in effect (its https URL is allowed).
const WITH_EXTRA = [...O.DEFAULT_REDIRECT_ORIGINS, 'https://extra.example', 'http://extra.example', 'http://127.0.0.1:1'];
const REFUSE_EXTRA = ['blob:https://extra.example/cb', 'blob:http://127.0.0.1:1/cb', 'http://extra.example/cb', 'wss://extra.example/cb', 'data:text/html,https://extra.example/cb'];
{ const let_ = REFUSE_EXTRA.filter(u => O.redirectAllowed(u, WITH_EXTRA)), cal = O.redirectAllowed('https://extra.example/cb', WITH_EXTRA);
  check('R1 O15: an origin from config.json extraRedirectOrigins (no exact callback) is still https only outside loopback - no blob:, data:, wss: or plain http',
    cal && let_.length === 0, [...let_, ...(cal ? [] : ['calibration: https://extra.example/cb was refused'])].join(' ')); }
check('R1 calibration: the exact callbacks are exactly what the gateway names - ChatGPT\'s (D1), Claude\'s two and Cursor\'s (25/11)', JSON.stringify(O.EXACT_CALLBACKS) === JSON.stringify({ 'https://chatgpt.com': 'https://chatgpt.com/connector_platform_oauth_redirect', 'https://claude.ai': 'https://claude.ai/api/mcp/auth_callback', 'https://claude.com': 'https://claude.com/api/mcp/auth_callback', 'https://www.cursor.com': 'https://www.cursor.com/agents/mcp/oauth/callback' }));
// review 20/11 fund 5: the name is the client's own - at least it may not bend the text around it (and it is cut on whole characters, fund 1)
const NAMES = [['Claude\u2028Redirects to claude.ai', 'Claude Redirects to claude.ai'], ['a\u202eb\u2066c\u0085d\u200be\u2029f\tg\u00ad', 'abc de f g'],
  ['n'.repeat(39) + '😀tail', 'n'.repeat(39) + '😀'], ['x'.repeat(39) + '\ud83d', 'x'.repeat(39)], ['\u200b\u202e', 'Unnamed client'], ['<script>alert(1)</script>', 'scriptalert(1)/script'], ['  Claude   Code  ', 'Claude Code']];
const badNames = NAMES.filter(([i, want]) => O.cleanName(i) !== want).map(([i, want]) => `${JSON.stringify(i)} -> ${JSON.stringify(O.cleanName(i))} (want ${JSON.stringify(want)})`);
check('R4 cleanName: no line or paragraph separators, bidi, C1, zero-width or soft hyphens, lone surrogates or <>; spaces collapsed; at most 40 whole characters', badNames.length === 0, badNames.join(' | '));
const { clip, Status } = await import(join(SRC, 'state.js'));
// fund 1 at the gateway's own error line: an emoji at character 300 (the refused-callback line is ASCII since D1 - its path is
// percent-encoded - so the cut is measured on Status.error itself), and what it writes for the panel
{ const st = new Status({}); st.error('test', 'p'.repeat(299) + '😀q'); st.activity({ tool: 't', outcome: 'ok', detail: 'd'.repeat(159) + '😀z' }); st.flush(true);
  const m = st.s.errors[0].message, d = st.s.recent[0].detail, raw = readFileSync(PATHS.status, 'utf8');
  check('R5 Status.error and .activity cut on whole characters (300 / 160, the emoji kept), and status.json has no half character',
    m === 'p'.repeat(299) + '😀' && d === 'd'.repeat(159) + '😀' && !/\\ud[89a-f][0-9a-f]{2}/i.test(raw) && raw.includes('😀'), `${[...m].length} / ${[...d].length}`); }
check('R5 clip cuts on whole characters: an emoji at the limit is kept whole or left out, never halved; a half that came in is mended',
  clip('p'.repeat(299) + '😀q', 300) === 'p'.repeat(299) + '😀' && clip('p'.repeat(299) + '😀q', 299) === 'p'.repeat(299) && clip('ab\ud83d', 3) === 'ab\ufffd' && clip('kort', 300) === 'kort');
check('R1 the defaults are exactly ChatGPT\'s one, Claude\'s two and Cursor\'s one origin (D1: no chat.openai.com); loopback is exactly localhost + 127.0.0.1',
  JSON.stringify(O.DEFAULT_REDIRECT_ORIGINS) === JSON.stringify(['https://chatgpt.com', 'https://claude.ai', 'https://claude.com', 'https://www.cursor.com'])
  && JSON.stringify(O.LOOPBACK_REDIRECT_HOSTS) === JSON.stringify(['localhost', '127.0.0.1']));
check('R2 ChatGPT\'s documented callback registers', CHATGPT.every(u => O.redirectAllowed(u)));
// 25/11 (the owner: «det skal fikses»): Cursor's agents - the callback MEASURED in five refused registrations on the owner's Mac
const CURSOR = ['https://www.cursor.com/agents/mcp/oauth/callback'];
const REFUSE_CURSOR = ['https://cursor.com/agents/mcp/oauth/callback', 'https://www.cursor.com/', 'https://www.cursor.com/agents/mcp/oauth/callback/',
  'https://www.cursor.com/agents/mcp/oauth/callback2', 'https://www.cursor.com/agents/mcp/oauth/callback?next=https://evil.example',
  'https://www.cursor.com/agents/mcp/oauth/callback?', 'https://www.cursor.com/agents/mcp/oauth/callback#f', 'https://www.cursor.com/AGENTS/mcp/oauth/callback',
  'http://www.cursor.com/agents/mcp/oauth/callback', 'https://www.cursor.com:8443/agents/mcp/oauth/callback', 'https://www.cursor.com.evil.com/agents/mcp/oauth/callback',
  'https://evil.cursor.com/agents/mcp/oauth/callback', 'https://www.cursor.com/agents/mcp/other', 'blob:https://www.cursor.com/x', 'https://a@www.cursor.com/agents/mcp/oauth/callback'];
check('R2c Cursor\'s callback registers (exactly https://www.cursor.com/agents/mcp/oauth/callback)', CURSOR.every(u => O.redirectAllowed(u)));
check('R2c ...and nothing else on or around www.cursor.com: no other path, query, fragment, port, scheme, host or cursor.com without www',
  REFUSE_CURSOR.every(u => !O.redirectAllowed(u)), REFUSE_CURSOR.filter(u => O.redirectAllowed(u)).join(' '));
check('R2c ...a Cursor registration is the kind «cursor» and its label is «Cursor» - not ChatGPT; with a loopback beside it (Grok Bot, measured 26/11) it is «cursor-local», named «Cursor / Grok Bot» - never Claude Code',
  O.clientKind(CURSOR) === 'cursor' && O.CLIENT_KINDS.cursor === 'Cursor' && O.clientKind(['https://chatgpt.com/connector_platform_oauth_redirect']) === 'chatgpt'
  && O.clientKind([...CURSOR, 'http://localhost:8787/callback']) === 'cursor-local' && O.CLIENT_KINDS['cursor-local'] === 'Cursor / Grok Bot' && O.clientKind(['https://cursor.com/agents/mcp/oauth/callback']) === 'other',
  [O.clientKind(CURSOR), O.CLIENT_KINDS.cursor, O.clientKind([...CURSOR, 'http://localhost:8787/callback'])].join(' / '));
check('R2 D1: every other ChatGPT path, query, fragment and chat.openai.com is refused', REFUSE_CHATGPT.every(u => !O.redirectAllowed(u)), REFUSE_CHATGPT.filter(u => O.redirectAllowed(u)).join(' '));
check('R2 D1: the log shows a callback\'s full path but no query values, fragment or user info', O.redirectForLog('https://u:p@chatgpt.com/share/abc?next=https://evil.example&code=S3CRET#f') === 'https://chatgpt.com/share/abc?next=…&code=…'
  && O.redirectForLog('https://chatgpt.com/connector_platform_oauth_redirect') === 'https://chatgpt.com/connector_platform_oauth_redirect' && /^\(not a URL/.test(O.redirectForLog('nope')));
// E3: searchParams decodes the names - so they are encoded again; every URL's log line is printable ASCII (+ the «…» for a value)
const KEY_CASES = [['https://chatgpt.com/x?%0A%E2%80%AEApproved%20ChatGPT%E2%80%AC=1', 'https://chatgpt.com/x?%0A%E2%80%AEApproved%20ChatGPT%E2%80%AC=…'],
  ['https://chatgpt.com/x?\u2028Redirects%20to%20chatgpt.com=1&\u2066b=2', 'https://chatgpt.com/x?%E2%80%A8Redirects%20to%20chatgpt.com=…&%E2%81%A6b=…'],
  ['https://chatgpt.com/x?%F0%9F%98%80=1&%ED%A0%BD=2&a\ud83db=3', 'https://chatgpt.com/x?%F0%9F%98%80=…&%EF%BF%BD%EF%BF%BD%EF%BF%BD=…&a%EF%BF%BDb=…']];
const badKeys = KEY_CASES.filter(([i, want]) => O.redirectForLog(i) !== want).map(([i, want]) => `${JSON.stringify(i)} -> ${JSON.stringify(O.redirectForLog(i))} (want ${JSON.stringify(want)})`);
const ASCII_CASES = [...KEY_CASES.map(c => c[0]), 'https://chatgpt.com/p%C3%A5th/\u00e6\u00f8\u00e5/\u202e?a', 'https://chätgpt.com/cb', 'urn:x:\u202ey', 'foo://u:p@h\u00e6/x\u2028?\u202ek=v#y', 'http://localhost:4/cb?\n\u202e=1'];
const nonAscii = ASCII_CASES.filter(u => !/^[\x20-\x7e…]*$/.test(O.redirectForLog(u))).map(u => JSON.stringify(O.redirectForLog(u)));
check('R2 E3: query NAMES are percent-encoded in the log (line break, bidi, U+2028, emoji, broken bytes) - every URL\'s line is printable ASCII (+ «…»)',
  badKeys.length === 0 && nonAscii.length === 0, [...badKeys, ...nonAscii].join(' | '));
const errs = [];
const unit = new O.RemoteOAuth({ status: { error: (k, m) => errs.push(`${k}: ${m}`), activity() {} }, control: { remoteEnabled: true, revokedClients: new Set() }, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
let ok1 = null; try { ok1 = unit.registerClient({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none' }); } catch (e) { ok1 = e; }
check('R1 registerClient (the gateway\'s own store) takes Claude\'s callback with the shipped defaults', /^c_/.test(ok1?.client_id || ''), ok1?.message);
// the message as the client sees it since D1 (e915f3c changed it; until 21/11 this check still looked for «must be on» and was red)
const REG_MSG = 'redirect_uris must be https://chatgpt.com/connector_platform_oauth_redirect, https://claude.ai/api/mcp/auth_callback, https://claude.com/api/mcp/auth_callback, https://www.cursor.com/agents/mcp/oauth/callback, or http://localhost or http://127.0.0.1 on any port';
const refusedUnit = [['an empty list', []], ['no list', undefined], ['one good, one bad', ['http://localhost:4/callback', 'http://localhost.evil.com/cb']]].map(([n, uris]) => {
  try { unit.registerClient({ client_name: 'x', redirect_uris: uris }); return `${n}: accepted`; } catch (e) { return e instanceof Error && e.message === REG_MSG ? null : `${n}: ${e.message}`; }
}).filter(Boolean);
check('R1 ...and refuses an empty list, a missing one, and a list with one bad entry among good ones', refusedUnit.length === 0, refusedUnit.join('; '));
check('R3 the log line is true: «is not an allowed callback (ChatGPT, Claude, Cursor, or Claude Code…)», never «is not ChatGPT»',
  errs.length >= 3 && errs.every(e => /client registration refused: redirect .* is not an allowed callback \(ChatGPT, Claude, Cursor, or Claude Code's http:\/\/localhost \/ http:\/\/127\.0\.0\.1\)/.test(e)) && !errs.some(e => /is not ChatGPT/.test(e)), errs.join(' | '));
const mon = readFileSync(join(SRC, 'monitor.js'), 'utf8');
check('R3 the monitor still fires on «registration refused», and its alert no longer says «non-ChatGPT»', /\/registration refused\/\.test\(msg\)\) fire\('MEDIUM', 'foreign-registration', 'A client tried to register with a callback address that is not allowed/.test(mon) && !/non-ChatGPT/.test(mon));

// R6 (mini-review 21/11 E1, the reviewer's d1old.mjs): a registration stored under the old rule is refused at /authorize itself.
// Its own instance, saving nothing (the store files are the gateway's below).
const OLD_CB = 'https://chatgpt.com/share/abc', EXACT_CB = 'https://chatgpt.com/connector_platform_oauth_redirect';
{
  const aErrs = [], aActs = [];
  const u6 = new O.RemoteOAuth({ status: { error: (k, m) => aErrs.push(m), activity: (a) => aActs.push(a) }, control: { remoteEnabled: true, revokedClients: new Set() }, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
  u6.saveClients = () => {}; u6.saveTokens = () => {};
  const stored = (id, uris) => { u6.clients[id] = { client_id: id, client_name: 'ChatGPT', redirect_uris: uris, token_endpoint_auth_method: 'none', _registeredAt: Date.now() - 2 * 3600_000 }; return u6.clientsStore.getClient(id); };
  const fakeRes = () => ({ code: 200, body: null, location: null, headers: {}, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.code = c; return this; },
    json(b) { this.body = b; return this; }, type() { return this; }, send(b) { this.body = b; return this; }, redirect(c, l) { this.code = c; this.location = l; } });
  const az = async (c, uri) => { const r = fakeRes(); try { await u6.authorize(c, { redirectUri: uri, codeChallenge: 'x', scopes: ['read'], state: 's' }, r); } catch (e) { r.code = `threw ${e.message}`; } return r; };   // a throw = the SDK redirects to the address
  const cOld = stored('c_old', [OLD_CB]);
  u6.prune();
  const kept = !!u6.clientsStore.getClient('c_old');
  const rOld = await az(cOld, OLD_CB);
  const rOldQ = await az(stored('c_oldq', [OLD_CB + '?next=https://evil.example/steal']), OLD_CB + '?next=https://evil.example/steal');
  const rOldOpenai = await az(stored('c_oldo', ['https://chat.openai.com/aip/x/oauth/callback']), 'https://chat.openai.com/aip/x/oauth/callback');
  u6.o.control.remoteEnabled = false; const rOff = await az(cOld, OLD_CB); u6.o.control.remoteEnabled = true;
  const pendOld = u6.pendingList().filter(p => /^c_old/.test(p.clientId));
  check('R6 E1 calibration: the old post is still stored after prune (2 h old, no grant) and the rule says no to its path today', kept && !O.redirectAllowed(OLD_CB));
  check('R6 E1 a stored old-rule registration is refused at /authorize: 400 invalid_request, NO redirect, no request on the Mac - also with Remote off (checked first) and for chat.openai.com',
    [rOld, rOldQ, rOldOpenai, rOff].every(r => r.code === 400 && r.location === null && r.body?.error === 'invalid_request' && r.headers['Cache-Control'] === 'no-store') && pendOld.length === 0,
    [rOld, rOldQ, rOldOpenai, rOff].map(r => `${r.code}/${r.body?.error}/${r.location}`).join(', ') + ` · pending ${pendOld.length}`);
  const refusedA = aErrs.filter(m => /^authorization refused: redirect /.test(m));
  check('R6 E1 ...each refusal is logged with its full path and without query values', refusedA.length === 4 && refusedA[0] === `authorization refused: redirect ${OLD_CB} is not an allowed callback (registered under an older rule - the client must register again)`
    && refusedA[1].includes(`redirect ${OLD_CB}?next=… is not`) && !refusedA.some(m => /evil\.example|steal/.test(m)) && refusedA[2].includes('redirect https://chat.openai.com/aip/x/oauth/callback is not'), refusedA.join(' | '));
  const rExact = await az(stored('c_exact', [EXACT_CB]), EXACT_CB);
  const pExact = u6.pendingList().find(p => p.clientId === 'c_exact');
  const rLoop = await az(stored('c_loop', ['http://localhost:51111/callback']), 'http://localhost:52222/callback');
  check('R6 E1 a registration stored with the exact path still works (the wait page, a request «Redirects to chatgpt.com»), Claude Code\'s loopback on another port too',
    rExact.code === 200 && rExact.location === null && /<div class="code">/.test(rExact.body || '') && pExact?.redirectHost === 'chatgpt.com'
    && rLoop.code === 200 && u6.pendingList().some(p => p.clientId === 'c_loop' && p.redirectHost === 'localhost:52222'), `${rExact.code} ${pExact?.redirectHost} · loop ${rLoop.code}`);
  const conn = aActs.filter(a => a.tool === 'connect' && a.outcome === 'pending').map(a => a.detail);
  check('R6 E1 ...and the accepted request logs the full callback path, not only the host',
    conn.length === 2 && /^code \d{3} \d{3} from https:\/\/chatgpt\.com\/connector_platform_oauth_redirect$/.test(conn[0]) && /^code \d{3} \d{3} from http:\/\/localhost:52222\/callback$/.test(conn[1]), conn.join(' | '));
  // refreshing never goes through /authorize: the old client, with a grant from before, keeps renewing
  u6.tok.grants.g_old = { clientId: 'c_old', scopes: ['read'], createdAt: Date.now(), expiresAt: Date.now() + 86400_000, lastSeenAt: Date.now() };
  const first = u6.issue('g_old');
  let renewed = null; try { renewed = await u6.exchangeRefreshToken(cOld, first.refresh_token, undefined, undefined); } catch (e) { renewed = e; }
  check('R6 E1 the old-rule client\'s refresh token still renews (a new access + refresh token, scope read)', /^cmcpa_/.test(renewed?.access_token || '') && /^cmcpr_/.test(renewed?.refresh_token || '') && renewed.scope === 'read', renewed?.message);
}

// R7 (mini-review 21/11 E2): the login's own lines are not remote tool calls - 61 in a minute fire nothing. Calibrated: 61 tool calls do.
{
  const { evaluate } = await import(join(SRC, 'monitor.js'));
  const t0 = Date.now();
  const mk = (tool, n, detail) => Array.from({ length: n }, (_, i) => JSON.stringify({ at: t0 - i * 100, client: 'ChatGPT', tool, outcome: 'ok', detail }));
  const runs = Object.fromEntries([['register', 'registered with callback https://chatgpt.com/connector_platform_oauth_redirect'], ['token', 'code exchanged · redirect_uri NOT sent'], ['screenshot', 'ok · 0.1 s']]
    .map(([tool, d]) => { const win = {}; const out = evaluate(mk(tool, 61, d), [], win, t0); return [tool, { calls: (win.calls || []).length, rules: out.map(a => a.rule) }]; }));
  check('R7 E2 61 register lines and 61 token lines in a minute are not counted as remote tool calls (0, no «call-burst-1m»)',
    runs.register.calls === 0 && runs.token.calls === 0 && !runs.register.rules.includes('call-burst-1m') && !runs.token.rules.includes('call-burst-1m'), JSON.stringify(runs));
  check('R7 calibration: 61 real tool calls in a minute ARE counted and fire «call-burst-1m»', runs.screenshot.calls === 61 && runs.screenshot.rules.includes('call-burst-1m'), JSON.stringify(runs.screenshot));
}

// R8 (security fix 21/11, oauth-cap): registering needs no login, and at 30 clients every new one was refused until prune
// (a day) - so 30 made-up registrations kept every new client out. Now the oldest registration with nothing (no grant, so no
// token; no code; no request on the Mac) and older than 15 min makes room; one that holds anything never goes; all held or all
// younger = refused as before. Own instances, saving nothing.
{
  const MIN = 60_000, CB = ['http://localhost:4/callback'], CAP_MSG = 'too many registered clients - approve or revoke on the Mac first';
  const mk = () => { const acts = [];
    const u = new O.RemoteOAuth({ status: { error() {}, activity: (a) => acts.push(a) }, control: { remoteEnabled: true, revokedClients: new Set() }, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
    u.saveClients = () => {}; u.saveTokens = () => {}; u.clients = {}; u.tok = { access: {}, refresh: {}, grants: {} };   // not the store R1's instance saved
    return { u, acts }; };
  const put = (u, id, minAgo) => { u.clients[id] = { client_id: id, client_name: id, redirect_uris: CB, token_endpoint_auth_method: 'none', _registeredAt: Date.now() - minAgo * MIN }; };
  const grant = (u, id) => { u.tok.grants[`g_${id}`] = { clientId: id, scopes: ['read'], createdAt: Date.now(), expiresAt: Date.now() + 86400_000, lastSeenAt: Date.now() }; };
  const reg = (u) => { try { return u.registerClient({ client_name: 'New', redirect_uris: CB, token_endpoint_auth_method: 'none' }); } catch (e) { return e; } };
  const removed = (acts) => acts.filter(a => a.tool === 'register' && a.outcome === 'removed');
  const n = (u) => Object.keys(u.clients).length;
  const sid = (i) => `s_${String(i).padStart(2, '0')}`;

  // C1: 30 never approved, all older than 15 min (16 min ... the oldest 23 h 50 min - younger than prune's day)
  { const { u, acts } = mk();
    for (let i = 0; i < 29; i++) put(u, sid(i), 16 + i);
    put(u, 's_oldest', 23 * 60 + 50);
    u.prune();
    check('R8 C1 calibration: prune leaves all 30 (none is a day old) - the day rule alone does not make room', n(u) === 30 && !!u.clients.s_oldest);
    const r1 = reg(u);
    check('R8 C1 the 31st registers although 30 are stored, and the OLDEST one (23 h 50 min, never approved) is gone - the other 29 stay, still 30',
      /^c_/.test(r1?.client_id || '') && !u.clients.s_oldest && n(u) === 30 && Array.from({ length: 29 }, (_, i) => sid(i)).every(id => u.clients[id]),
      r1 instanceof Error ? r1.message : `${n(u)} stored · oldest ${u.clients.s_oldest ? 'kept' : 'gone'}`);
    const r2 = reg(u);
    check('R8 C1 ...the next one takes the next oldest (s_28, 44 min), not a younger one', /^c_/.test(r2?.client_id || '') && !u.clients.s_28 && !!u.clients.s_27 && n(u) === 30,
      r2 instanceof Error ? r2.message : Object.keys(u.clients).filter(k => /^s_/.test(k)).join(' '));
    const rm = removed(acts);
    check('R8 C1 each removal is an activity line (register · removed, the client\'s name, its age, never approved)',
      rm.length === 2 && rm[0].client === 's_oldest' && rm[0].detail === `removed to make room (limit 30 clients): registered ${23 * 60 + 50} min ago, never approved`
      && rm[1].client === 's_28' && rm[1].detail === 'removed to make room (limit 30 clients): registered 44 min ago, never approved', JSON.stringify(rm)); }

  // C2: all 30 approved, or all younger than 15 min, or a mix of the two: the new one is refused as before, nothing removed
  { const cases = [['30 approved (16 min ... 23 h old)', (u) => { for (let i = 0; i < 30; i++) { put(u, `a_${i}`, i ? 16 + i : 23 * 60); grant(u, `a_${i}`); } }],
      ['30 never approved but all younger than 15 min (0 ... 14 min 30 s)', (u) => { for (let i = 0; i < 30; i++) put(u, `y_${i}`, i * 0.5); }],
      ['20 approved + 10 younger than 15 min', (u) => { for (let i = 0; i < 20; i++) { put(u, `a_${i}`, 60 + i); grant(u, `a_${i}`); } for (let i = 0; i < 10; i++) put(u, `y_${i}`, 14); }]];
    const bad = cases.map(([name, fill]) => { const { u, acts } = mk(); fill(u); const before = Object.keys(u.clients).sort().join(); const r = reg(u);
      const ok = r instanceof Error && r.message === CAP_MSG && Object.keys(u.clients).sort().join() === before && removed(acts).length === 0;
      return ok ? null : `${name}: ${r instanceof Error ? r.message : 'registered ' + r?.client_id} · ${n(u)} stored · ${removed(acts).length} removed`; }).filter(Boolean);
    check('R8 C2 30 approved: the 31st is refused («too many registered clients»), all 30 stay - so too when all are younger than 15 min, or a mix', bad.length === 0, bad.join(' | ')); }

  // C3: a client that holds something is never removed, even as the oldest: a grant (approved; its tokens hang on it), a code
  // (approved, not yet exchanged), a request waiting on the Mac. Register until refused: only the 27 stale ones go, oldest first.
  { const { u, acts } = mk();
    put(u, 'h_grant', 23 * 60 + 40); grant(u, 'h_grant'); const tokA = u.issue('g_h_grant');
    put(u, 'h_code', 23 * 60 + 30); u.codes.set('k1', { clientId: 'h_code', challenge: 'x', redirectUri: CB[0], scopes: ['read'], resource: null, expiresAt: Date.now() + 120_000 });
    put(u, 'h_wait', 23 * 60 + 20); u.pending.set('r_w', { requestId: 'r_w', clientId: 'h_wait', createdAt: Date.now(), expiresAt: Date.now() + 15 * MIN, location: null });
    for (let i = 0; i < 27; i++) put(u, sid(i), 16 + i);
    let ok = 0, last = null; for (let k = 0; k < 40; k++) { last = reg(u); if (last instanceof Error) break; ok++; }
    const rm = removed(acts).map(a => a.client), want = Array.from({ length: 27 }, (_, i) => sid(26 - i));
    const who = await u.verifyAccessToken(tokA.access_token).then(v => v.clientId, e => e.message);
    check('R8 C3 an approved client (a grant + its tokens) is never removed, also as the oldest (23 h 40 min) - and its token still works',
      !!u.clients.h_grant && !rm.includes('h_grant') && who === 'h_grant', `${who} · removed ${rm.join(' ')}`);
    check('R8 C3 ...nor one with an approved code not yet exchanged (23 h 30 min)', !!u.clients.h_code && !rm.includes('h_code'), rm.join(' '));
    check('R8 C3 ...nor one with a request waiting on the Mac (23 h 20 min)', !!u.clients.h_wait && !rm.includes('h_wait'), rm.join(' '));
    check('R8 C3 ...only the 27 stale ones went, oldest first; then the 28th new one is refused (the rest hold something or are new)',
      ok === 27 && JSON.stringify(rm) === JSON.stringify(want) && last instanceof Error && last.message === CAP_MSG && n(u) === 30, `${ok} registered · ${last?.message} · ${rm.join(' ')}`); }
}

// ---------- G: the real gateway process ----------
const PUBLIC = 'https://guide-test.example.org';
const PROJ = join(BASE, 'proj'); mkdirSync(PROJ);
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none', publicUrl: PUBLIC }, projectRoots: [PROJ], whiteboard: { controlBoard: false, agents: false }, postbud: { onDemand: false } }));
// R9 (C11, 24/11-2026): after an Emergency STOP or a run-out grant, a client the owner approved can ask again with the id it
// has (measured 24/11: ChatGPT's «Reconnect» answered invalid_client and the plugin was dead for good). What is kept is an
// allow-list of what the client said about itself - never a secret, a token, a permission. After the independent review the same
// day: remembered at the code exchange (not at the yes), restored as a PUBLIC client, and a client revoked on the Mac is
// forgotten and never restored. Own instances; C5 writes the real file.
{
  const DAY = 24 * 3600_000, CB9 = ['http://localhost:4/callback'];
  const mk9 = () => { const acts = [];
    const u = new O.RemoteOAuth({ status: { error() {}, activity: (a) => acts.push(a) }, control: { remoteEnabled: true, revokedClients: new Set() }, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
    u.saveClients = () => {}; u.saveTokens = () => {}; u.saveKnown = () => {}; u.clients = {}; u.tok = { access: {}, refresh: {}, grants: {} }; u.known = {};
    return { u, acts }; };
  const put9 = (u, id, extra = {}) => { u.clients[id] = { client_id: id, client_name: `Client ${id}`, redirect_uris: CB9, token_endpoint_auth_method: 'none', _registeredAt: Date.now() - 20 * 60_000, ...extra }; };
  const ask9 = (u, id, rid) => { u.pending.set(rid, { requestId: rid, clientId: id, clientName: `Client ${id}`, codeChallenge: 'x', redirectUri: CB9[0], resource: null, state: 's', createdAt: Date.now(), expiresAt: Date.now() + 15 * 60_000, location: null, redirectWith: (q) => `${CB9[0]}?code=${q.code || ''}` }); };
  // the owner says yes on the Mac and the client takes its code: the real approve() and exchangeAuthorizationCode()
  const yes9 = async (u, id, rid) => { ask9(u, id, rid); const ok = u.approve(rid, ['read']); const code = new URL(u.pending.get(rid).location).searchParams.get('code'); return { ok, code, tok: await u.exchangeAuthorizationCode({ client_id: id }, code, undefined, CB9[0]) }; };
  const grant9 = (u, id, at = Date.now()) => { u.tok.grants[`g_${id}`] = { clientId: id, scopes: ['read'], createdAt: at, expiresAt: Date.now() + DAY, lastSeenAt: Date.now() }; };
  const get9 = (u, id) => u.clientsStore.getClient(id);
  const KEPT = '["client_id","client_name","grant_types","redirect_uris","response_types","token_endpoint_auth_method"]';

  // C1: yes + code -> STOP -> the same id asks again
  { const { u, acts } = mk9();
    put9(u, 'conf', { token_endpoint_auth_method: 'client_secret_post', client_secret: 'S3CRET-of-the-client', client_secret_expires_at: 0, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      contacts: ['someone@example.org'], logo_uri: 'https://example.org/logo.png', scope: 'read execute', jwks: { keys: [] }, software_statement: 'eyJ.x.y', client_uri: 'https://example.org' });
    put9(u, 'never'); put9(u, 'half');
    ask9(u, 'half', 'r0'); const halfYes = u.approve('r0', ['read']);                    // approved, but the code is never taken
    const notYet = !u.known.conf;
    const y = await yes9(u, 'conf', 'r1'); const tok = y.tok;
    const k = u.known.conf;
    check('R9 C1 a client is remembered when it takes its code (not at the yes): an allow-list - id, name, callbacks, grant and response types - marked as a public client; no secret, contact address, logo, scope, key or statement',
      y.ok === true && halfYes === true && notYet && !u.known.half && !!k && Math.abs(k.approvedAt - Date.now()) < 5000 && JSON.stringify(Object.keys(k).sort()) === '["approvedAt","client"]'
      && JSON.stringify(Object.keys(k.client).sort()) === KEPT && k.client.client_id === 'conf' && k.client.client_name === 'Client conf' && JSON.stringify(k.client.redirect_uris) === JSON.stringify(CB9)
      && k.client.token_endpoint_auth_method === 'none' && !/S3CRET|cmcp[ar]_|g_|example\.org|eyJ|execute/.test(JSON.stringify(u.known)) && !u.known.never, JSON.stringify(u.known).slice(0, 300));
    u.wipeAll();
    const gone = [Object.keys(u.clients).length, Object.keys(u.tok.grants).length, Object.keys(u.tok.access).length, Object.keys(u.tok.refresh).length, u.pending.size, u.codes.size];
    const dead = await u.verifyAccessToken(tok.access_token).then(() => 'still valid', e => e.constructor.name);
    check('R9 C1 the STOP itself is unchanged: no client, grant, token, code or waiting request is left, the old token is refused - only the memory of the approved one stays',
      JSON.stringify(gone) === '[0,0,0,0,0,0]' && dead !== 'still valid' && !!u.known.conf && !u.known.never && !u.known.half, `${JSON.stringify(gone)} ${dead}`);
    const back = get9(u, 'conf'), noNever = get9(u, 'never'), noHalf = get9(u, 'half'), noMade = get9(u, 'c_madeup');
    check('R9 C1 the approved id asks again: its registration is back (same id, name, callbacks) as a PUBLIC client - auth method «none», no secret - with nothing granted: it must be approved again',
      !!back && JSON.stringify(Object.keys(back).sort()) === KEPT && back.client_id === 'conf' && back.client_name === 'Client conf' && JSON.stringify(back.redirect_uris) === JSON.stringify(CB9) && back.token_endpoint_auth_method === 'none'
      && Number(u.clients.conf?._restoredAt) > 0 && Object.keys(u.tok.grants).length === 0 && Object.keys(u.tok.access).length === 0 && u.codes.size === 0 && u.pending.size === 0, JSON.stringify(back));
    check('R9 C1 ...a client that was never approved, one approved whose code was never taken, and a made-up id stay gone (invalid_client as before)', noNever === undefined && noHalf === undefined && noMade === undefined && !u.clients.never && !u.clients.half);
    const line = acts.filter(a => a.tool === 'register' && /asked again/.test(a.detail || ''));
    check('R9 C1 ...and the restore is one activity line that names the client and says it must be approved again', line.length === 1 && line[0].outcome === 'ok' && line[0].client === 'Client conf' && /public client/.test(line[0].detail) && /must be approved on the Mac again/.test(line[0].detail), JSON.stringify(line));
    get9(u, 'conf');
    let restored = null; u.onRestore = (id) => { restored = id; throw new Error('a cleanup that fails'); };
    u.wipeAll(); const again = get9(u, 'conf');
    check('R9 C1 ...asking twice restores once; the gateway is told which id came back (to drop what a STOP left for it), and a failing cleanup does not stop the restore',
      acts.filter(a => /asked again/.test(a.detail || '') && a.outcome === 'ok').length === 2 && restored === 'conf' && again?.client_id === 'conf'); }

  // C2: revoked on the Mac = forgotten, for good (control.revokedClients only grows: its tokens would be refused for ever)
  { const { u, acts } = mk9();
    put9(u, 'rev'); const y = await yes9(u, 'rev', 'r2'); const had = !!u.known.rev;
    u.o.control.revokedClients.add('rev'); u.revokeClient('rev');                        // what the gateway does on a revocation (gateway.js applyControl)
    const afterRevoke = [!!u.clients.rev, Object.keys(u.tok.grants).length, !!u.known.rev], back = get9(u, 'rev');
    // revoked while the gateway was not running: the list has the id, the memory still has it
    u.known.late = { client: { client_id: 'late', client_name: 'Client late', redirect_uris: CB9 }, approvedAt: Date.now() }; u.o.control.revokedClients.add('late');
    const backLate = get9(u, 'late'), forgot = !u.known.late;
    put9(u, 'revgrant'); grant9(u, 'revgrant'); u.o.control.revokedClients.add('revgrant'); u.rememberGranted();
    check('R9 C2 revoked on the Mac: registration and grant go as before, the memory forgets the client, and its id is NOT restored - no request reaches the Mac',
      had && /^cmcpa_/.test(y.tok.access_token) && JSON.stringify(afterRevoke) === '[false,0,false]' && back === undefined && !u.clients.rev && ![...u.pending.values()].some(r => r.clientId === 'rev' && !r.location), JSON.stringify([had, afterRevoke, back, u.pending.size]));
    check('R9 C2 ...also when the revocation came while the gateway was away (the id is on the list, the memory still had it): refused with a line that says why, and forgotten; a grant of a revoked client is not remembered either',
      backLate === undefined && forgot && !u.known.revgrant && acts.some(a => a.outcome === 'refused' && /revoked on the Mac/.test(a.detail || '')), JSON.stringify(acts.filter(a => a.outcome === 'refused')));
    const { u: v } = mk9();
    put9(v, 'old', { _registeredAt: Date.now() - 2 * DAY }); v.remember('old', Date.now() - 40 * DAY); v.prune();
    const pruned = !v.clients.old, backOld = get9(v, 'old');
    check('R9 C2 a grant ran out and the day rule took the registration: approved 40 days ago, the id can ask again', pruned && backOld?.client_id === 'old'); }

  // C3: the limits - 90 days, the callback rule of today, the 30 clients, the 30 remembered
  { const { u, acts } = mk9();
    put9(u, 'd89'); u.remember('d89', Date.now() - 89 * DAY); u.known.d91 = { client: { client_id: 'd91', client_name: 'Client d91', redirect_uris: CB9 }, approvedAt: Date.now() - 91 * DAY };
    u.known.evil = { client: { client_id: 'evil', client_name: 'ChatGPT', redirect_uris: ['https://evil.example/cb'] }, approvedAt: Date.now() };
    u.known.none = { client: { client_id: 'none', client_name: 'x', redirect_uris: [] }, approvedAt: Date.now() };
    u.known.wrongid = { client: { client_id: 'another-id', client_name: 'x', redirect_uris: CB9, client_secret: 'planted', contacts: ['a@b.c'] }, approvedAt: Date.now() };
    u.known.future = { client: { client_id: 'future', client_name: 'x', redirect_uris: CB9 }, approvedAt: Date.now() + DAY };
    u.known.text = 'not an entry';
    Object.defineProperty(u.known, '__proto__', { value: { client: { client_id: '__proto__', client_name: 'x', redirect_uris: CB9 }, approvedAt: Date.now() }, enumerable: true, configurable: true, writable: true });
    u.clients = {};
    const w = get9(u, 'wrongid');
    const r = [get9(u, 'd89')?.client_id, get9(u, 'd91'), get9(u, 'evil'), get9(u, 'none'), w?.client_id, get9(u, 'future'), get9(u, 'text'), get9(u, '__proto__'), get9(u, 'constructor')];
    check('R9 C3 approved 89 days ago: restored; 91 days ago, or dated in the future: not (and forgotten); a callback today\'s rule refuses, or none: not, with a line that says why; the id restored is the one asked for, cut to the allow-list; no object key is an id',
      JSON.stringify(r) === JSON.stringify(['d89', undefined, undefined, undefined, 'wrongid', undefined, undefined, undefined, undefined]) && !u.known.d91 && !u.known.future && !Object.prototype.hasOwnProperty.call(u.known, '__proto__')
      && !u.clients.evil && !u.clients.none && Object.getPrototypeOf(u.clients) === Object.prototype && !('client_secret' in w) && !('contacts' in w) && w.token_endpoint_auth_method === 'none'
      && acts.filter(a => a.outcome === 'refused' && /callback is not allowed/.test(a.detail || '')).length === 2, JSON.stringify(r)); }
  { const { u, acts } = mk9();
    for (let i = 0; i < 30; i++) { put9(u, `held${i}`); grant9(u, `held${i}`); }
    u.known.k1 = { client: { client_id: 'k1', client_name: 'Client k1', redirect_uris: CB9 }, approvedAt: Date.now() };
    const full = get9(u, 'k1'), said = acts.some(a => a.outcome === 'refused' && /limit of 30 clients/.test(a.detail || ''));
    delete u.tok.grants.g_held0;                                     // held0 now holds nothing and is 20 min old: it may make room
    const room = get9(u, 'k1');
    check('R9 C3 at the limit of 30 clients a restore follows the registration rule: refused (and said) while every client holds something, done when a stale one makes room (still 30)',
      full === undefined && said && room?.client_id === 'k1' && !u.clients.held0 && Object.keys(u.clients).length === 30 && acts.some(a => a.outcome === 'removed'), `${full} ${room?.client_id} ${Object.keys(u.clients).length}`); }
  { const { u } = mk9();
    for (let i = 0; i < 31; i++) { put9(u, `m${i}`); u.remember(`m${i}`, Date.now() - (31 - i) * 60_000); }
    check('R9 C3 at most 30 clients are remembered: the one approved longest ago goes', Object.keys(u.known).length === 30 && !u.known.m0 && !!u.known.m1 && !!u.known.m30, String(Object.keys(u.known).length)); }

  // C4: a client that holds a grant from before this version is remembered when the store opens
  { const { u } = mk9();
    put9(u, 'before'); grant9(u, 'before', Date.now() - 3 * DAY); put9(u, 'nogrant'); u.tok.grants.g_orphan = { clientId: 'no-such-client', scopes: ['read'], createdAt: Date.now(), expiresAt: Date.now() + DAY };
    u.rememberGranted();
    check('R9 C4 upgrade: a client with a grant is remembered from the grant\'s day; one without a grant is not; a grant without its client is skipped',
      Math.abs((u.known.before?.approvedAt || 0) - (Date.now() - 3 * DAY)) < 5000 && !u.known.nogrant && Object.keys(u.known).length === 1, JSON.stringify(Object.keys(u.known))); }

  // C5: on disk - the memory is its own sealed file, a second gateway reads it, the STOP leaves it while the credentials go,
  // and a file that is not a memory (sealed «null», sealed text) is an empty one, not a gateway that will not start
  { const u = new O.RemoteOAuth({ status: { error() {}, activity() {} }, control: { remoteEnabled: true, revokedClients: new Set() }, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
    u.clients = {}; u.tok = { access: {}, refresh: {}, grants: {} }; u.known = {};
    put9(u, 'disk', { client_secret: 'S3CRET-on-disk', contacts: ['owner@example.org'] }); u.saveClients(); const t5 = (await yes9(u, 'disk', 'r5')).tok;
    const raw = readFileSync(PATHS.knownClients, 'utf8');
    const before = [existsSync(PATHS.clients), existsSync(PATHS.tokens), existsSync(PATHS.knownClients)];
    u.wipeAll();
    const after = [existsSync(PATHS.clients), existsSync(PATHS.tokens), existsSync(PATHS.knownClients)];
    const u2 = new O.RemoteOAuth({ status: { error() {}, activity() {} }, control: { remoteEnabled: true, revokedClients: new Set() }, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
    const back = u2.clientsStore.getClient('disk');
    check('R9 C5 on disk: the memory is a sealed file of its own (no readable name, secret, address or token in it); the STOP deletes clients.json and tokens.json and leaves it',
      JSON.stringify(before) === '[true,true,true]' && JSON.stringify(after) === '[false,false,true]' && !/disk|S3CRET|cmcp|localhost|example/.test(raw) && /"iv"/.test(raw) && /^cmcpa_/.test(t5.access_token), `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
    check('R9 C5 ...and a gateway started afterwards knows the approved client (restored as a public client, nothing granted, no address kept)',
      back?.client_id === 'disk' && !('client_secret' in back) && back.token_endpoint_auth_method === 'none' && Object.keys(u2.tok.grants).length === 0 && !/S3CRET|example/.test(JSON.stringify(u2.known)), JSON.stringify(back));
    const odd = [];
    for (const bad of [null, 'text', ['a']]) { u2.sealedStore(PATHS.knownClients, {}).save(bad);
      try { const u3 = new O.RemoteOAuth({ status: { error() {}, activity() {} }, control: { remoteEnabled: true, revokedClients: new Set() }, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' }); odd.push(JSON.stringify(u3.known)); } catch (e) { odd.push('THREW ' + e.message); } }
    check('R9 C5 ...a sealed file that holds no memory (null, text, a list) opens as an empty memory - the gateway still starts', JSON.stringify(odd) === '["{}","{}","{}"]', JSON.stringify(odd));
    rmSync(PATHS.knownClients, { force: true }); rmSync(PATHS.clients, { force: true }); }

  // C7 (re-read of the fixes, 25/11-2026): the panel's list of revoked clients is the truth also for a revocation the gateway never
  // saw as an event (it was not running, or it went down between the panel's write and its own poll) - when the store opens and at
  // every ask. Measured before: the registration and the memory stayed, and the owner's next yes gave a token refused for ever.
  { const mkDisk = (revoked, acts = []) => new O.RemoteOAuth({ status: { error() {}, activity: (a) => acts.push(a) }, control: { remoteEnabled: true, revokedClients: new Set(revoked) }, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
    const held = (u, id) => [!!u.clients[id], !!u.known[id], Object.values(u.tok.grants).filter(g => g.clientId === id).length, Object.values(u.tok.access).filter(e => u.tok.grants[e.grantId]?.clientId === id).length];
    const u = mkDisk([]);
    u.clients = {}; u.tok = { access: {}, refresh: {}, grants: {} }; u.known = {};
    put9(u, 'away'); put9(u, 'stay'); u.saveClients();
    const ta = (await yes9(u, 'away', 'r7a')).tok, ts = (await yes9(u, 'stay', 'r7s')).tok;
    const cal = mkDisk([]);                                                  // calibration: the same files, nothing revoked - both are there
    const calOk = JSON.stringify(held(cal, 'away')) === '[true,true,1,1]' && JSON.stringify(held(cal, 'stay')) === '[true,true,1,1]';
    const v = mkDisk(['away']);                                               // the gateway starts; the list holds a revocation it never applied
    const atOpen = [held(v, 'away'), held(v, 'stay')];
    const deadA = await v.verifyAccessToken(ta.access_token).then(() => 'still valid', e => e.constructor.name), liveS = await v.verifyAccessToken(ts.access_token).then(() => 'valid', e => e.constructor.name);
    const w = mkDisk([]);                                                     // on disk too: a store that knows of no revocation finds nothing of it
    const onDisk = [held(w, 'away'), w.clientsStore.getClient('away'), held(w, 'stay')];
    check('R9 C7 a client revoked while the gateway was away is no client when the store opens: its registration, its grant and token and its place in the memory are gone - in memory and on disk - and the other client keeps everything',
      calOk && JSON.stringify(atOpen) === '[[false,false,0,0],[true,true,1,1]]' && deadA !== 'still valid' && liveS === 'valid' && JSON.stringify(onDisk) === '[[false,false,0,0],null,[true,true,1,1]]',
      `${calOk} ${JSON.stringify(atOpen)} ${deadA} ${liveS} ${JSON.stringify(onDisk)}`);
    // a memory written before the allow-list (or by hand) holds more than the list: it is cut when the store opens, and the cut is written
    w.known.fat = { client: { client_id: 'fat', client_name: 'Client fat', redirect_uris: CB9, client_secret: 'S3CRET-in-the-memory', contacts: ['owner@example.org'], token_endpoint_auth_method: 'client_secret_post', software_statement: 'eyJ.x.y' }, approvedAt: Date.now() };
    w.saveKnown();
    const z = mkDisk([]), fat = z.known.fat?.client || {};
    const z2 = mkDisk([]);                                                    // ...and what the next store reads from the file is the cut one
    check('R9 C7 ...a remembered client that holds more than the allow-list (a secret, an address, a statement) is cut to it when the store opens, the file is rewritten, and a second look changes nothing',
      JSON.stringify(Object.keys(fat).sort()) === '["client_id","client_name","redirect_uris","token_endpoint_auth_method"]' && fat.token_endpoint_auth_method === 'none' && !/S3CRET|example\.org|eyJ/.test(JSON.stringify(z.known))
      && !/S3CRET|example\.org|eyJ/.test(JSON.stringify(z2.known)) && z2.known.fat?.client?.client_id === 'fat' && z2.tidyKnown() === false && !!z2.known.stay, JSON.stringify(z.known.fat));
    rmSync(PATHS.knownClients, { force: true }); rmSync(PATHS.clients, { force: true }); rmSync(PATHS.tokens, { force: true }); }
  { const { u, acts } = mk9();
    const said = (re) => acts.filter(a => a.tool === 'register' && a.outcome === 'refused' && re.test(a.detail || ''));
    put9(u, 'held'); grant9(u, 'held'); u.remember('held');
    const before = [!!u.clients.held, !!u.known.held, Object.keys(u.tok.grants).length];
    u.o.control.revokedClients.add('held');                                    // the list has the id; no revoke event was ever applied
    const asks = [get9(u, 'held'), get9(u, 'held'), get9(u, 'held')];
    const after = [!!u.clients.held, !!u.known.held, Object.keys(u.tok.grants).length], n1 = said(/revoked on the Mac/).length, name = said(/revoked on the Mac/)[0]?.client;
    u.refusedAt.set('held', Date.now() - 11 * 60_000); get9(u, 'held'); const n2 = said(/revoked on the Mac/).length;
    check('R9 C7 ...and at every ask: an id on the list that is still registered is refused, and its registration, grant and memory go - said in ONE line with its name for three asks, and once more after ten minutes',
      JSON.stringify(before) === '[true,true,1]' && asks.every(a => a === undefined) && JSON.stringify(after) === '[false,false,0]' && n1 === 1 && name === 'Client held' && n2 === 2, JSON.stringify([before, asks, after, n1, name, n2]));
    u.known.evil = { client: { client_id: 'evil', client_name: 'ChatGPT', redirect_uris: ['https://evil.example/cb'] }, approvedAt: Date.now() };
    for (let i = 0; i < 5; i++) get9(u, 'evil');
    const e1 = said(/callback is not allowed/).length;
    u.refusedAt.set('evil', Date.now() - 11 * 60_000); get9(u, 'evil'); const e2 = said(/callback is not allowed/).length;
    for (let i = 0; i < 150; i++) u.refusedLine(`flood${i}`, 'x', 'a line');
    check('R9 C7 a restore that is refused is one line per client in ten minutes (five asks: one line; after ten minutes: one more) - and the note of who was told never grows past 100 ids',
      e1 === 1 && e2 === 2 && u.refusedAt.size <= 100, `${e1} ${e2} ${u.refusedAt.size}`); }
  // the gateway's own part of a restore (drop what a STOP it did not run itself left in events.json for that id) is one line of wiring
  { const gw = readFileSync(join(SRC, 'gateway.js'), 'utf8').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
    check('R9 C7 gateway.js hands the store its cleanup for a restored client: oauth.onRestore drops that id\'s event subscriptions',
      /oauth\.onRestore\s*=\s*\(id\)\s*=>\s*\{\s*events\.revokeClient\(id\);?\s*\}/.test(gw), 'the wiring line is gone or reworded'); }

  // C6: the words in the two documents say what the code keeps
  { const proto = readFileSync(join(ROOT, 'mcp-server', 'remote', 'PROTOCOL.md'), 'utf8').replace(/\s+/g, ' '), guide = readFileSync(join(ROOT, 'REMOTE.md'), 'utf8').replace(/\s+/g, ' ');
    check('R9 C6 PROTOCOL.md says: an allow-list, a public client authenticated by PKCE and rotation, a revoked client is forgotten; REMOTE.md says the same in the owner\'s words',
      /known-clients\.json/.test(proto) && /public client/.test(proto) && /PKCE/.test(proto) && /revoked[^.]{0,80}forgotten/.test(proto)
      && /no secret, no contact address, no token, no permission/.test(guide) && /revoke[^.]{0,120}(new client|new plugin)/i.test(guide), 'the sentences are missing or reworded'); }
}
const KEY = randomBytes(32), WRONG = randomBytes(32);
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_REMOTE_KEYCHAIN_SERVICE: `Computer MCP Remote TEST ${randomBytes(4).toString('hex')}`, CMCP_REMOTE_TEST: '1',
  CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_REMOTE_KEYCHAIN: '0', CMCP_STATE_DIR: join(BASE, 'state'), CMCP_STATUS_IKON: '0', CMCP_WHITEBOARD_DIR: join(BASE, 'wb') };
let seq = 10; const approvals = {};
// G9 (E1): what a gateway upgraded under stored registrations finds - written with the same store key the gateway opens
unit.clients.c_old_gw = { client_id: 'c_old_gw', client_name: 'ChatGPT', redirect_uris: [OLD_CB], token_endpoint_auth_method: 'none', _registeredAt: Date.now() - 2 * 3600_000 };
unit.clients.c_exact_gw = { client_id: 'c_exact_gw', client_name: 'ChatGPT', redirect_uris: [EXACT_CB], token_endpoint_auth_method: 'none', _registeredAt: Date.now() - 2 * 3600_000 };
unit.saveClients();
unit.tok.grants.g_old_gw = { clientId: 'c_old_gw', scopes: ['read'], createdAt: Date.now(), expiresAt: Date.now() + 86400_000, lastSeenAt: Date.now() };
const OLD_GRANT = unit.issue('g_old_gw');
const control = (key = KEY) => writeFileSync(PATHS.control, JSON.stringify(signPayload(key, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals })));
let gw = null, out = '';
try {
  gw = spawn(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'pipe', 'pipe'] });
  gw.stdout.on('data', d => { out += d; }); gw.stderr.on('data', d => { out += d; });
  const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.port ? s : null; });
  if (!st) throw new Error('gateway did not start: ' + out.slice(-300));
  const base = `http://127.0.0.1:${st.port}`;
  const register = async (uris, extra = {}) => { const r = await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], ...extra }) }); return { status: r.status, j: await r.json().catch(() => ({})) }; };

  // G1
  const goods = await Promise.all(ACCEPT.slice(0, 4).map(u => register([u])));   // 4: the SDK allows 20 registrations an hour from one address
  check('G1 /register: Claude\'s and Claude Code\'s callbacks are accepted (201) by the shipped defaults', goods.every(r => r.status === 201 && /^c_/.test(r.j.client_id || '')), goods.map(r => r.status).join(','));
  const BAD = ['https://chatgpt.com/share/abc?next=https://evil.example/steal', 'https://claude.ai/other/path', 'blob:https://claude.ai/x', 'https://claude.ai.evil.com/cb', 'http://localhost.evil.com/cb', 'http://evil.localhost/cb', 'http://127.0.0.2/cb', 'https://localhost/cb', 'http://[::1]:4/cb', 'http://a@localhost/cb'];
  const bads = await Promise.all(BAD.map(u => register([u])).concat([register([])]));
  check('G1 ...the refused ones get 400 invalid_client_metadata, an empty list too', bads.every(r => r.status === 400 && r.j.error === 'invalid_client_metadata'), bads.map(r => `${r.status}/${r.j.error}`).join(','));
  // status.json is written on the gateway's 400-ms tick - under load (mutation run 20/11) the first read came before the last
  // refusals were flushed. Wait for all of them (one per refused URI + the empty list) before judging the words.
  const refusedLines = () => (readJSON(PATHS.status)?.errors || []).map(e => e.message).filter(m => /client registration refused/.test(m));
  const errLines = (await until(() => { const l = refusedLines(); return l.length >= BAD.length + 1 ? l : null; }, 20_000)) || refusedLines();
  check('G1 ...each refusal is logged with the true line, and none says «is not ChatGPT»', errLines.length >= BAD.length + 1 && errLines.every(m => /is not an allowed callback/.test(m)), `${errLines.length} lines: ` + errLines.slice(-2).join(' | '));
  // G8 (delta review D1): the callback's full path is measured at every registration - refused (Errors) and accepted (activity)
  const refusedChat = errLines.find(m => m.includes('chatgpt.com/share'));
  check('G8 a refused ChatGPT path shows in the panel\'s Errors with its full path - and without the query values', !!refusedChat && refusedChat.includes('redirect https://chatgpt.com/share/abc?next=… is not') && !/evil\.example|steal/.test(refusedChat), refusedChat);
  const regLines = await until(() => { const r = (readJSON(PATHS.status)?.recent || []).filter(x => x.tool === 'register').map(x => x.detail); return r.length >= 4 ? r : null; }, 20_000) || [];
  check('G8 ...and an accepted one logs the exact callback it registered (here Claude\'s, Claude Code\'s loopback)', regLines.includes('registered with callback https://claude.ai/api/mcp/auth_callback') && regLines.includes('registered with callback http://localhost:56332/callback'), regLines.join(' | '));

  // G2: a Claude client, registered - and it gets nothing on its own
  const CB = 'https://claude.ai/api/mcp/auth_callback';
  const C = (await register([CB])).j;
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const authz = (cb, clientId = C.client_id, scope = 'read execute') => fetch(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: cb, code_challenge: challenge, code_challenge_method: 'S256', state: 'st', scope, resource: `${PUBLIC}/mcp` }), { redirect: 'manual' });
  const page = await (await authz(CB)).text();
  const waitPath = JSON.parse((page.match(/var u=("[^"]+")/) || [, '""'])[1]);
  const shown = (page.match(/<div class="code">([^<]+)<\/div>/) || [])[1];
  const pend = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === C.client_id), 20_000);
  check('G2 Claude\'s request waits on the Mac: same code as the page, «Redirects to claude.ai», asks for read + execute', !!pend && shown === pend.code && pend.redirectHost === 'claude.ai' && pend.scopesRequested.join('+') === 'read+execute', JSON.stringify(pend));
  const tokenWith = (code) => fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CB, client_id: C.client_id, resource: `${PUBLIC}/mcp` }) });
  const guessed = await tokenWith(randomBytes(32).toString('base64url'));
  check('G2 no token for a made-up code (400 invalid_grant)', guessed.status === 400 && (await guessed.json()).error === 'invalid_grant');
  const mcpNoTok = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"x","version":"1"}}}' });
  check('G2 no MCP without a token (401 with where to log in)', mcpNoTok.status === 401 && /resource_metadata=/.test(mcpNoTok.headers.get('www-authenticate') || ''));
  // an approval signed with another key: what anything but the panel could write
  approvals[pend.requestId] = { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() }; control(WRONG);
  await sleep(2500);
  const afterWrong = await (await fetch(base + waitPath)).json();
  check('G2 an approval NOT signed by the panel\'s key is ignored: still pending, no code', afterWrong.state === 'pending' && !afterWrong.location, JSON.stringify(afterWrong));
  check('G2 ...and status.json says an unsigned change was ignored', /unsigned change ignored/.test(readJSON(PATHS.status)?.controlError || ''), readJSON(PATHS.status)?.controlError);
  delete approvals[pend.requestId];

  // a denial: the browser goes back with access_denied and no code
  const D = (await register([CB])).j;
  await authz(CB, D.client_id);
  const pendD = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === D.client_id), 20_000);
  approvals[pendD.requestId] = { decision: 'deny', scopes: [], at: Date.now() }; control();
  const denied = await until(async () => { const s = readJSON(PATHS.status); return !(s?.pending || []).some(p => p.requestId === pendD.requestId) ? true : null; }, 20_000);
  check('G2 a denial on the Mac ends the request without a code', !!denied);

  // G3: the panel's approval (its key), read only
  approvals[pend.requestId] = { decision: 'approve', scopes: ['read'], at: Date.now() }; control();
  const got = await until(async () => { const j = await (await fetch(base + waitPath)).json(); return j.location ? j : null; }, 20_000);
  const loc = got ? new URL(got.location) : null;
  check('G5 the code goes only to the registered callback (claude.ai/api/mcp/auth_callback), with state and iss', !!loc && loc.origin + loc.pathname === CB && loc.searchParams.get('state') === 'st' && loc.searchParams.get('iss') === `${PUBLIC}/` && !!loc.searchParams.get('code'), got?.location?.replace(/code=[^&]+/, 'code=…'));
  const tokR = await tokenWith(loc?.searchParams.get('code') || 'x');
  const tok = await tokR.json();
  check('G3 after the panel\'s approval Claude (a public client, no secret) gets its token - with exactly the approved scope «read», not «read execute»', tokR.status === 200 && /^cmcpa_/.test(tok.access_token || '') && tok.scope === 'read', JSON.stringify({ s: tokR.status, scope: tok.scope, e: tok.error }));
  const init = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${tok.access_token}` }, body: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"claude","version":"1"}}}' });
  check('G3 ...and MCP answers it', init.status === 200, init.status);

  // G4: Claude Code's loopback - the port changes, the host does not
  const L = (await register(['http://localhost:51111/callback'])).j;
  const otherPort = await authz('http://localhost:52222/callback', L.client_id);
  const pendL = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === L.client_id), 20_000);
  check('G4 Claude Code: another port on localhost is accepted at /authorize (RFC 8252 §7.3), and the request names localhost:<that port>', otherPort.status === 200 && pendL?.redirectHost === 'localhost:52222', `${otherPort.status} ${pendL?.redirectHost}`);
  const otherHost = await authz('http://127.0.0.1:51111/callback', L.client_id);
  check('G4 ...another host (127.0.0.1 for a localhost registration) is refused (400 before any redirect)', otherHost.status === 400 && !otherHost.headers.get('location'), otherHost.status);
  // G6 (review 20/11 fund 8, their mutant M2 survived this file): the token exchange must name the SAME redirect_uri as the
  // /authorize that made the code - not the registered one (another port), not another path. Each try needs its own code (a
  // failed exchange uses it up), so the same client asks three times.
  const codeFor = async (azUri) => {
    const seen = new Set((readJSON(PATHS.status)?.pending || []).map(p => p.requestId));          // G4's request still waits: not that one
    const pg = await (await authz(azUri, L.client_id)).text();
    const w = JSON.parse((pg.match(/var u=("[^"]+")/) || [, '""'])[1]);
    const pd = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === L.client_id && !seen.has(p.requestId) && !approvals[p.requestId]), 20_000);
    approvals[pd.requestId] = { decision: 'approve', scopes: ['read'], at: Date.now() }; control();
    const got = await until(async () => { const j = await (await fetch(base + w)).json(); return j.location ? j : null; }, 20_000);
    return new URL(got.location).searchParams.get('code');
  };
  const tokenAt = async (code, uri) => (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: uri, client_id: L.client_id, resource: `${PUBLIC}/mcp` }) })).status;
  const tRegistered = await tokenAt(await codeFor('http://localhost:52222/callback'), 'http://localhost:51111/callback');
  const tOtherPath = await tokenAt(await codeFor('http://localhost:52222/callback'), 'http://localhost:52222/evil');
  const tSame = await tokenAt(await codeFor('http://localhost:52222/callback'), 'http://localhost:52222/callback');
  check('G6 the token exchange refuses the registered URI when /authorize used another port, and another path (400) - and takes the same URI (200)',
    tRegistered === 400 && tOtherPath === 400 && tSame === 200, `registered ${tRegistered} · other path ${tOtherPath} · same ${tSame}`);
  // D2 (delta review 21/11): one left out is accepted (PKCE), and each exchange says whether it came - the next real ChatGPT /
  // claude.ai connection measures it
  const noUriCode = await codeFor('http://localhost:52222/callback');
  const tNone = (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: noUriCode, code_verifier: verifier, client_id: L.client_id, resource: `${PUBLIC}/mcp` }) })).status;
  const exch = await until(() => { const r = (readJSON(PATHS.status)?.recent || []).filter(x => x.tool === 'token').map(x => x.detail); return r.some(d => /NOT sent/.test(d)) ? r : null; }, 20_000) || [];
  check('G6 D2: a token exchange without redirect_uri is accepted (200, PKCE binds the code), and every exchange logs whether redirect_uri came',
    tNone === 200 && exch.some(d => d === 'code exchanged · redirect_uri NOT sent') && exch.some(d => d === 'code exchanged · redirect_uri sent (the same as the request)'), `${tNone} · ${exch.join(' | ')}`);
  // G7 (review 20/11 fund 1): a refused registration with an emoji at character 300 of the log line - status.json stays parseable
  const PREFIX = 'client registration refused: redirect ', EMOJI = '😀';
  // + one emoji early in the path, whose encoding must show whole: until 21/11 the check looked for the late one, and the cut
  // at 300 falls inside its encoding (12 ASCII characters since D1) - red on d5c7e57
  const HOSTILE = 'https://evil.example/' + EMOJI + 'a'.repeat(299 - PREFIX.length - 'https://evil.example/'.length - 2) + EMOJI + 'b';
  const hr = await register([HOSTILE]);
  const line = await until(() => (readJSON(PATHS.status)?.errors || []).map(e => e.message).find(m => m.includes('evil.example/%F0')), 20_000);
  const raw = readFileSync(PATHS.status, 'utf8');
  // since D1 the refused callback is logged as a URL - its path percent-encoded, so the line is ASCII: the emoji can no longer
  // be halved there at all (the cut itself is measured on Status.error, R5)
  check('G7 a refused registration with an emoji where character 300 was: the line is plain ASCII (the path percent-encoded), whole, and status.json has no lone surrogate',
    hr.status === 400 && !!line && line.includes('evil.example/%F0%9F%98%80aaa') && [...line].length === 300 && /^[\x20-\x7e]*$/.test(line) && line.isWellFormed() && !/\\ud[89a-f][0-9a-f]{2}/i.test(raw), line ? `${[...line].length} chars` : 'no line');

  // G9 (mini-review 21/11 E1) against the real gateway: the stored old-rule registration gets nothing at /authorize - with or
  // without redirect_uri (then the SDK fills in the one stored) - while the exact-path one does, and the old one still refreshes
  const azRaw = (q) => fetch(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'st', scope: 'read', resource: `${PUBLIC}/mcp`, ...q }), { redirect: 'manual' });
  const gOld = await azRaw({ client_id: 'c_old_gw', redirect_uri: OLD_CB }), gOldJ = await gOld.json().catch(() => ({}));
  const gOldNone = await azRaw({ client_id: 'c_old_gw' }), gOldNoneJ = await gOldNone.json().catch(() => ({}));
  check('G9 E1 a registration stored under the old rule: /authorize answers 400 invalid_request with NO Location - with redirect_uri and without',
    gOld.status === 400 && !gOld.headers.get('location') && gOldJ.error === 'invalid_request' && gOldNone.status === 400 && !gOldNone.headers.get('location') && gOldNoneJ.error === 'invalid_request',
    `${gOld.status}/${gOldJ.error}/${gOld.headers.get('location')} · ${gOldNone.status}/${gOldNoneJ.error}`);
  const azLine = await until(() => { const l = (readJSON(PATHS.status)?.errors || []).map(e => e.message).filter(m => /^authorization refused/.test(m)); return l.length >= 2 ? l : null; }, 20_000) || [];
  check('G9 E1 ...both refusals are in the panel\'s Errors with the full path', azLine.length >= 2 && azLine.every(m => m === `authorization refused: redirect ${OLD_CB} is not an allowed callback (registered under an older rule - the client must register again)`), azLine.join(' | '));
  const gExact = await azRaw({ client_id: 'c_exact_gw', redirect_uri: EXACT_CB });
  const gExactPage = await gExact.text();
  const pendEx = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === 'c_exact_gw'), 20_000);
  const pendOldGw = (readJSON(PATHS.status)?.pending || []).filter(p => p.clientId === 'c_old_gw');
  const connEx = await until(() => (readJSON(PATHS.status)?.recent || []).find(x => x.tool === 'connect' && x.client === 'ChatGPT' && x.detail.endsWith(`from ${EXACT_CB}`)), 20_000);
  check('G9 E1 the one stored with ChatGPT\'s exact path waits on the Mac («Redirects to chatgpt.com», the page\'s code), logs its full path - and the old one has no request',
    gExact.status === 200 && !!pendEx && pendEx.redirectHost === 'chatgpt.com' && gExactPage.includes(pendEx.code) && !!connEx && pendOldGw.length === 0, `${gExact.status} ${pendEx?.redirectHost} · ${connEx?.detail} · old pending ${pendOldGw.length}`);
  const ref = await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: OLD_GRANT.refresh_token, client_id: 'c_old_gw' }) });
  const refJ = await ref.json().catch(() => ({}));
  check('G9 E1 ...and the old client\'s refresh token still renews at /token (200, new tokens, scope read): a connected client keeps its access',
    ref.status === 200 && /^cmcpa_/.test(refJ.access_token || '') && /^cmcpr_/.test(refJ.refresh_token || '') && refJ.scope === 'read', `${ref.status} ${refJ.error || refJ.scope}`);
  // G10 (C11, 24/11-2026) against the real gateway: approve -> Emergency STOP -> restart -> the same client id asks again
  const waitEx = JSON.parse((gExactPage.match(/var u=("[^"]+")/) || [, '""'])[1]);
  approvals[pendEx.requestId] = { decision: 'approve', scopes: ['read'], at: Date.now() }; control();
  const gotEx = await until(async () => { const j = await (await fetch(base + waitEx)).json(); return j.location ? j : null; }, 20_000);
  const codeEx = new URL(gotEx?.location || 'http://x/').searchParams.get('code') || '';
  const tokEx = await (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: codeEx, code_verifier: verifier, redirect_uri: EXACT_CB, client_id: 'c_exact_gw', resource: `${PUBLIC}/mcp` }) })).json().catch(() => ({}));
  const mcpCall = (b, token) => fetch(`${b}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"x","version":"1"}}}' });
  const liveBefore = (await mcpCall(base, tokEx.access_token)).status;
  writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: false, terminalUntil: 0, stopEpoch: 1, revokedClients: [], approvals: {} })));
  const stopped = await until(() => gw.exitCode !== null || gw.signalCode !== null, 60_000);
  const files = [existsSync(PATHS.clients), existsSync(PATHS.tokens), existsSync(PATHS.knownClients)];
  const mem = unit.load(PATHS.knownClients, {});
  check('G10 C11 before the STOP the approved client is connected (its token opens /mcp); the Emergency STOP ends the gateway and deletes clients.json and tokens.json',
    /^cmcpa_/.test(tokEx.access_token || '') && liveBefore === 200 && stopped === true && files[0] === false && files[1] === false, `${liveBefore} ${stopped} ${JSON.stringify(files)}`);
  check('G10 C11 ...what is left is the memory of the approved clients: ids, names and callbacks - no secret, token or permission',
    files[2] === true && !!mem.c_exact_gw && !!mem.c_old_gw && Object.values(mem).every(k => JSON.stringify(Object.keys(k).sort()) === '["approvedAt","client"]' && !('client_secret' in k.client) && k.client.token_endpoint_auth_method === 'none'
      && Object.keys(k.client).every(f => ['client_id', 'client_id_issued_at', 'client_name', 'redirect_uris', 'grant_types', 'response_types', 'token_endpoint_auth_method'].includes(f))) && !/cmcp[ar]_|g_old_gw|scopes/.test(JSON.stringify(mem)), JSON.stringify(Object.keys(mem)));
  // the gateway comes back (Remote switched on again; the same stopEpoch is not a new STOP)
  writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 1, revokedClients: [], approvals: {} })));
  out = ''; gw = spawn(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'pipe', 'pipe'] });
  gw.stdout.on('data', d => { out += d; }); gw.stderr.on('data', d => { out += d; });
  const st2 = await until(() => { const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.port ? s : null; });
  if (!st2) throw new Error('the gateway did not start again: ' + out.slice(-300));
  const base2 = `http://127.0.0.1:${st2.port}`;
  const az2 = (q) => fetch(`${base2}/authorize?` + new URLSearchParams({ response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'st', scope: 'read', resource: `${PUBLIC}/mcp`, ...q }), { redirect: 'manual' });
  const oldTok = (await mcpCall(base2, tokEx.access_token)).status;
  const oldRef = await fetch(`${base2}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokEx.refresh_token || 'x', client_id: 'c_exact_gw' }) });
  const oldRefJ = await oldRef.json().catch(() => ({}));
  check('G10 C11 after the STOP and a restart the old token is dead (401) and the old refresh token gets nothing (400 invalid_grant)', oldTok === 401 && oldRef.status === 400 && oldRefJ.error === 'invalid_grant', `${oldTok} ${oldRef.status}/${oldRefJ.error}`);
  const again = await az2({ client_id: 'c_exact_gw', redirect_uri: EXACT_CB }), againPage = await again.text();
  const pend2 = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === 'c_exact_gw'), 20_000);
  check('G10 C11 the approved client asks again with the id it has: /authorize answers 200 and the request waits on the Mac with a code (measured before: 400 invalid_client, the plugin dead)',
    again.status === 200 && !!pend2 && againPage.includes(pend2.code) && pend2.redirectHost === 'chatgpt.com', `${again.status} ${againPage.slice(0, 80)}`);
  const never = await az2({ client_id: goods[0].j.client_id, redirect_uri: ACCEPT[0] }), neverJ = await never.json().catch(() => ({}));
  const made = await az2({ client_id: 'c_never_existed', redirect_uri: EXACT_CB }), madeJ = await made.json().catch(() => ({}));
  const oldRule = await az2({ client_id: 'c_old_gw', redirect_uri: OLD_CB }), oldRuleJ = await oldRule.json().catch(() => ({}));
  check('G10 C11 ...a client that was never approved, a made-up id, and an approved one whose callback today\'s rule refuses get 400 invalid_client and no request',
    [never, made, oldRule].every(r => r.status === 400) && [neverJ, madeJ, oldRuleJ].every(j => j.error === 'invalid_client') && !(readJSON(PATHS.status)?.pending || []).some(p => p.clientId !== 'c_exact_gw'), `${never.status}/${neverJ.error} ${made.status}/${madeJ.error} ${oldRule.status}/${oldRuleJ.error}`);
  const wait2 = JSON.parse((againPage.match(/var u=("[^"]+")/) || [, '""'])[1]);
  const before2 = await (await fetch(base2 + wait2)).json();
  writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 1, revokedClients: [], approvals: { [pend2.requestId]: { decision: 'approve', scopes: ['read'], at: Date.now() } } })));
  const got2 = await until(async () => { const j = await (await fetch(base2 + wait2)).json(); return j.location ? j : null; }, 20_000);
  const tok2r = await fetch(`${base2}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(got2?.location || 'http://x/').searchParams.get('code') || '', code_verifier: verifier, redirect_uri: EXACT_CB, client_id: 'c_exact_gw', resource: `${PUBLIC}/mcp` }) });
  const tok2 = await tok2r.json().catch(() => ({}));
  const live2 = /^cmcpa_/.test(tok2.access_token || '') ? (await mcpCall(base2, tok2.access_token)).status : 0;
  const restoredLine = (readJSON(PATHS.status)?.recent || []).filter(x => x.tool === 'register' && /asked again/.test(x.detail || ''));
  check('G10 C11 ...nothing is granted until the Mac says yes (still pending); after the approval the code is exchanged and the new token opens /mcp - and the restore is in the activity log',
    before2.state === 'pending' && !before2.location && tok2r.status === 200 && live2 === 200 && restoredLine.length >= 1, `${before2.state} ${tok2r.status} ${live2} ${restoredLine.length}`);
  // ...and a revocation on the Mac (the panel's signed list) ends it for good: the id is forgotten, not restored
  writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 1, revokedClients: ['c_exact_gw'], approvals: {} })));
  const revoked = await until(async () => { const r = await mcpCall(base2, tok2.access_token); return r.status === 401 ? r : null; }, 20_000);
  const afterRev = await az2({ client_id: 'c_exact_gw', redirect_uri: EXACT_CB }), afterRevJ = await afterRev.json().catch(() => ({}));
  const memRev = unit.load(PATHS.knownClients, {});
  check('G10 C11 a client revoked on the Mac loses its token (401), is forgotten, and its id answers 400 invalid_client - no request reaches the Mac',
    revoked?.status === 401 && afterRev.status === 400 && afterRevJ.error === 'invalid_client' && !memRev.c_exact_gw && !(readJSON(PATHS.status)?.pending || []).some(p => p.clientId === 'c_exact_gw' && p.requestId !== pend2.requestId), `${revoked?.status} ${afterRev.status}/${afterRevJ.error} ${Object.keys(memRev)}`);
} catch (e) {
  check('the gateway part ran to the end', false, e.stack);
} finally {
  try { gw?.kill('SIGTERM'); await until(() => gw.exitCode !== null || gw.signalCode !== null, 15_000); } catch { /* gone */ }
}
console.log(fails.length ? `\nDUMPET: ${fails.length} of ${checks} checks` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
