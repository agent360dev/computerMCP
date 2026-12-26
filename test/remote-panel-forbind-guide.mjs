// «Sådan forbinder du» on the page «Forbindelser» (ejeren 20/11 14.4x + ~15.1x). ConnectGuideLogic.swift is compiled with
// ApprovalLogic.swift and a small harness (no window); App.swift and ConnectGuide.swift are read as source.
//   F1 the address is the one the gateway publishes, from the tunnel's config: a REAL gateway starts with a config.json, and
//      the guide - given the same file - shows exactly its status.json mcpUrl (live) and the same address before it runs
//   F2 never hard-coded: named = the config's publicUrl + /mcp (no trailing slash); quick = none until it runs; none = this Mac
//      only; a stale status (not fresh) is never shown
//   F3 the cards: ChatGPT · Claude · Claude Code · Andre, then Browser MCP; ONLY ChatGPT on the web says «Målt og virker»;
//      everything else «Ikke prøvet live endnu»
//   F4 every card's Mac line names the panel's real buttons (ApproveChoice) and Touch ID, and the «Redirects to» host the
//      request row will show; the hosts listed for other clients are exactly the gateway's (oauth.js)
//   F5 every prompt (B, C) says the Touch ID approval is the person's own; carries the address, or a placeholder (and then the
//      copy button is off); Claude Code's prompt leaves the login to the person's terminal (it needs a TTY)
//   F6 Claude Code: the measured command; Browser MCP: the README's install command, the store link, «Add to Chrome» is the
//      person's click, a restart starts the server
//   F7 «Sådan får du dit link live» follows the tunnel mode; the named setup has the code's real steps (cloudflared,
//      set-tunnel-token with the app's own node + cli.js, safely quoted, config.json tunnel)
//   F8 the request row warns under a loopback callback - and only there
//   F9 the source: shown on «Forbindelser» only, below the old sections (not one of them: NavigationLogic is untouched);
//      the address only through connectAddress; no address literal in the guide's files; copy buttons off without a text
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, realpathSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the panel's Danish texts (English: test/i18n-panel.mjs)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const RSRC = process.env.CMCP_REMOTE_SRC || join(ROOT, 'mcp-server', 'remote');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pfg-')));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 60_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };

// ---------- a real gateway with a config.json: what does it publish? ----------
const REMOTE_DIR = join(BASE, 'remote'); mkdirSync(REMOTE_DIR);
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const { readJSON, PATHS } = await import(join(RSRC, 'state.js'));
const CFG_PUBLIC = 'https://guide-test.example.org//';         // trailing slashes on purpose: the gateway strips them
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none', publicUrl: CFG_PUBLIC }, projectRoots: [BASE], whiteboard: { controlBoard: false, agents: false }, postbud: { onDemand: false } }));
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_REMOTE_KEYCHAIN_SERVICE: `Computer MCP Remote TEST ${randomBytes(4).toString('hex')}`, CMCP_REMOTE_TEST: '1',
  CMCP_REMOTE_TEST_CONTROL_KEY: randomBytes(32).toString('hex'), CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'),
  CMCP_STATE_DIR: join(BASE, 'state'), CMCP_STATUS_IKON: '0', CMCP_WHITEBOARD_DIR: join(BASE, 'wb') };
let liveUrl = '', livePort = 0;
// review 20/11 fund 1: what the panel reads after a hostile request - a status.json snapshot, parsed below by the panel's own call
const STATUS_COPY = join(BASE, 'status-after-hostile.json');
const EMOJI = '😀', PREFIX = 'client registration refused: redirect ';
// the late emoji at UTF-16 index 299 of the raw URI, + one early in the path whose encoding must show whole (since D1 the path is
// percent-encoded, the late one is 12 ASCII characters and the cut at 300 falls inside them - F12 looked for it and was red on d5c7e57)
const HOSTILE_URI = 'https://evil.example/' + EMOJI + 'a'.repeat(299 - PREFIX.length - 'https://evil.example/'.length - 2) + EMOJI + 'b';
const EMOJI_NAME = 'n'.repeat(39) + EMOJI + 'tail';                                                                              // the emoji is character 40
let hostile = {};
const gw = spawn(process.execPath, ['--no-warnings', join(RSRC, 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'ignore', 'ignore'] });
try {
  const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.mcpUrl ? s : null; });
  liveUrl = st?.mcpUrl || ''; livePort = st?.port || 0;
  const base = `http://127.0.0.1:${livePort}`;
  const reg = async (body) => (await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json().catch(() => ({}));
  await reg({ client_name: 'x', redirect_uris: [HOSTILE_URI] });                                                                 // refused - and logged
  const C = await reg({ client_name: EMOJI_NAME, redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none' });
  await fetch(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: C.client_id || 'x', redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', state: 's' }));
  const snap = await until(() => { const s = readJSON(PATHS.status); return s?.pending?.some(p => p.clientId === C.client_id) && s.errors?.some(e => /evil\.example/.test(e.message)) ? s : null; }, 30_000);
  writeFileSync(STATUS_COPY, readFileSync(PATHS.status));
  hostile = { msg: snap?.errors?.find(e => /evil\.example/.test(e.message))?.message || '', name: snap?.pending?.find(p => p.clientId === C.client_id)?.clientName || '', text: readFileSync(STATUS_COPY, 'utf8') };
} finally { gw.kill('SIGTERM'); }
check('F1 calibration: the real gateway publishes the config\'s publicUrl without trailing slashes + /mcp', liveUrl === 'https://guide-test.example.org/mcp', liveUrl);
const LONE = join(BASE, 'lone-surrogate.json'); writeFileSync(LONE, '{"errors":[{"message":"x\\ud83d"}]}');                     // what the old cut wrote

// ---------- the harness ----------
const H = join(BASE, 'guide-harness');
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
  '-o', H, join(SRC, 'ConnectGuideLogic.swift'), join(SRC, 'ApprovalLogic.swift'), join(SRC, 'I18n.swift'), join(ROOT, 'test', 'remote-panel-forbind-guide-harness.swift')], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });
// a stand-in «node» for the token command (review fund 4): it records its arguments and what came on stdin
const STUB = join(BASE, 'stub-node'), GOT = join(BASE, 'stub-got'), ARGS = join(BASE, 'stub-args');
writeFileSync(STUB, `#!/bin/sh\nprintf '%s ' "$@" > '${ARGS}'\ncat > '${GOT}'\n`); chmodSync(STUB, 0o755);
// 600 s: the first run of a freshly built binary waited over 30 s on macOS' check under load (review 20/11, measured)
const harness = (args) => JSON.parse(execFileSync(H, args, { encoding: 'utf8', timeout: 600_000 }).trim().split('\n').pop());
const R = harness([PATHS.config, liveUrl, STATUS_COPY, STUB, '/the cli/it\'s here.js']);
const LONE_PARSE = harness([PATHS.config, liveUrl, LONE, STUB, 'x']).statusParse;
const G = R.fromGateway;

// ---------- F1-F2 ----------
check('F1 live: the guide shows exactly the address the gateway published', G.live.url === liveUrl, JSON.stringify(G.live));
check('F1 ...and from the same config.json before it runs: the same address (mcpAddress = the gateway\'s rule)', G.mcpAddress === liveUrl && G.config.publicUrl === CFG_PUBLIC, JSON.stringify(G));
check('F1 tunnel «none» says so: the address works on this Mac only', G.live.source === 'localOnly' && /kun på denne Mac/.test(G.live.note));
const A = R.addresses;
check('F2 named, remote off: the fixed address from the config, slashes stripped, «Slå Remote access til»', A.namedOff.url === 'https://mac.example.dk/mcp' && A.namedOff.source === 'fixed' && /Slå Remote access til/.test(A.namedOff.note), JSON.stringify(A.namedOff));
check('F2 a status that is not fresh is never shown (an old address from a dead gateway)', A.namedStale.url === 'https://mac.example.dk/mcp' && A.namedStale.source === 'fixed', JSON.stringify(A.namedStale));
check('F2 named, live: the live address, «Fast adresse»', A.namedLive.url === 'https://mac.example.dk/mcp' && A.namedLive.source === 'live' && /^Fast adresse/.test(A.namedLive.note));
check('F2 quick, off: NO address (it exists only while the tunnel runs) - and it says how to get one', A.quickOff.url === null && /Slå Remote access til/.test(A.quickOff.note));
check('F2 quick, live: the trycloudflare address, with «Midlertidig» and that it changes', A.quickLive.url === 'https://abc-def.trycloudflare.com/mcp' && /Midlertidig/.test(A.quickLive.note) && /skifter/.test(A.quickLive.note));
check('F2 no config.json = quick (state.js default); an unknown mode = quick (tunnel.js) - never a made-up address', A.noFile.url === null && A.noFile.source === 'waitingForQuick' && A.oddMode.url === null && A.oddMode.source === 'waitingForQuick', JSON.stringify([A.noFile, A.oddMode]));
check('F2 named without publicUrl: no address, and it says what is missing', A.namedNoUrl.url === null && /publicUrl/.test(A.namedNoUrl.note));
check('F2 none: local only, off and live', A.noneOff.source === 'localOnly' && A.noneLive.url === 'http://127.0.0.1:47321/mcp' && A.noneLive.source === 'localOnly');

// ---------- F3 ----------
const cards = R.cardsWith, byId = Object.fromEntries(cards.map(c => [c.id, c]));
check('F3 the cards, in order: ChatGPT · Claude · Claude Code · Andre klienter (+ Browser MCP)', cards.map(c => c.title).join(' · ') === 'ChatGPT · Claude · Claude Code · Andre klienter' && R.browserWith.id === 'browser-mcp');
const measured = [...cards, R.browserWith].flatMap(c => c.surfaces.filter(s => s.status === 'measured').map(s => `${c.id}:${s.name}`));
check('F3 only what is measured says «Målt og virker»: ChatGPT on the web (live 19/11) and Browser MCP\'s version (store = npm, 20/11)',
  JSON.stringify(measured) === JSON.stringify(['chatgpt:chatgpt.com (web)', 'browser-mcp:Browser MCP 1.31.0']), measured.join(', '));
check('F3 iPhone, Voice, Claude (web, Desktop, mobile), Claude Code, other clients and a Browser MCP-made connection: «Ikke prøvet live endnu»',
  ['iPhone-appen', 'Stemme (Voice)'].every(n => byId.chatgpt.surfaces.find(s => s.name === n)?.title === 'Ikke prøvet live endnu')
  && byId.claude.surfaces.length === 3 && byId.claude.surfaces.every(s => s.title === 'Ikke prøvet live endnu')
  && byId['claude-code'].surfaces.every(s => s.title === 'Ikke prøvet live endnu') && byId.andre.surfaces.every(s => s.title === 'Ikke prøvet live endnu')
  && R.browserWith.surfaces[1].title === 'Ikke prøvet live endnu');
check('F3 the clients\' own menu words: «Add custom MCP server», «I understand and want to continue», «Create as a plugin»; «Customize» → «Connectors» → «Add custom connector»',
  byId.chatgpt.steps.join(' ').includes('«Add custom MCP server»') && byId.chatgpt.steps.join(' ').includes('«I understand and want to continue»') && byId.chatgpt.steps.join(' ').includes('«Create as a plugin»')
  && byId.claude.steps[0].includes('«Customize» → «Connectors» → «+ Add» → «Add custom connector»') && byId.claude.steps.join(' ').includes('«Connect»'));
check('F3 3-4 steps per client card', cards.every(c => c.steps.length >= 3 && c.steps.length <= 4), cards.map(c => c.steps.length).join(','));

// ---------- F4 ----------
const [ro, ex] = R.approveTitles;
check('F4 calibration: the panel\'s two buttons are «Godkend - kun læse» and «Godkend med udførelse»', ro === 'Godkend - kun læse' && ex === 'Godkend med udførelse');
// 0.5.5 (question 3): the request stands on top of «Venter på dig» on «Nu», and its card says «Sender koden til <host>» (App.swift ConnectRequestView)
check('F4 the Mac line on ChatGPT, Claude and Claude Code: where the request stands («Nu», «Venter på dig»), the code, both real buttons, Touch ID, and the host the request shows',
  ['chatgpt', 'claude', 'claude-code'].every(id => { const m = byId[id].mac; return m.includes('øverst på «Nu» under «Venter på dig»') && m.includes(`«${ro}»`) && m.includes(`«${ex}»`) && /Touch ID/.test(m) && /koden/.test(m) && m.includes(`«Sender koden til ${byId[id].redirectShown}»`); })
  && byId.chatgpt.redirectShown === 'chatgpt.com' && byId.claude.redirectShown === 'claude.ai' && /^localhost:/.test(byId['claude-code'].redirectShown), byId.claude.mac);
const O = await import(join(RSRC, 'oauth.js'));
const gwHosts = [...O.DEFAULT_REDIRECT_ORIGINS.map(o => new URL(o).hostname), ...O.LOOPBACK_REDIRECT_HOSTS];
check('F4 the callback hosts the guide lists are exactly the gateway\'s (oauth.js), and «Andre» names every one', JSON.stringify(R.allowedCallbackHosts) === JSON.stringify(gwHosts)
  && gwHosts.every(h => R.callbackHostsText.includes(h)) && Object.values(O.EXACT_CALLBACKS || {}).length === 4 && Object.values(O.EXACT_CALLBACKS).every(u => R.callbackHostsText.includes(u)) && byId.andre.steps.join(' ').includes(R.callbackHostsText), `${R.allowedCallbackHosts} vs ${gwHosts}`);

// ---------- F5 ----------
const prompts = [...cards, R.browserWith].flatMap(c => c.prompts.map(p => ({ id: c.id, ...p })));
check('F5 a prompt for ChatGPT, Claude, Claude Code and two for Browser MCP', JSON.stringify(prompts.map(p => p.id)) === JSON.stringify(['chatgpt', 'claude', 'claude-code', 'browser-mcp', 'browser-mcp']));
check('F5 every prompt that leads to the approval says it is the person\'s own Touch ID press on the Mac', prompts.filter(p => p.label !== 'Prompt 1 · installér').every(p => p.text.includes(R.touchIDIsYours)) && /Touch ID/.test(R.touchIDIsYours) && /selv/.test(R.touchIDIsYours));
check('F5 every connecting prompt carries the address', prompts.filter(p => p.label !== 'Prompt 1 · installér').every(p => p.text.includes('https://mac.example.dk/mcp')));
const withoutAll = [...R.cardsWithout, R.browserWithout].flatMap(c => [...c.prompts, ...c.commands].map(p => ({ id: c.id, ...p })));
const holders = withoutAll.filter(p => p.text.includes(R.placeholder)).map(p => `${p.id}/${p.label}`);
check('F5 ...without an address: the placeholder where the address goes, and no address at all',
  JSON.stringify(holders) === JSON.stringify(['chatgpt/Prompt til ChatGPT', 'claude/Prompt til Claude', 'claude-code/Prompt til Claude Code', 'claude-code/1 · Tilføj', 'browser-mcp/Prompt 2 · forbind'])
  && !withoutAll.some(p => p.text.includes('mac.example.dk')), holders.join(', '));
check('F5 Claude Code\'s prompt adds the server and leaves the login to the person\'s terminal (claude mcp login needs a TTY)', /Log ikke ind selv/.test(byId['claude-code'].prompts[0].text) && byId['claude-code'].prompts[0].text.includes('`claude mcp login computer-mcp` i min egen Terminal'));

// ---------- F6 ----------
check('F6 Claude Code: the command (default scope, http transport) with the address QUOTED (review fund 6), then claude mcp login',
  byId['claude-code'].commands.map(c => c.text).join(' | ') === "claude mcp add --transport http computer-mcp 'https://mac.example.dk/mcp' | claude mcp login computer-mcp"
  && byId['claude-code'].prompts[0].text.includes("`claude mcp add --transport http computer-mcp 'https://mac.example.dk/mcp'`"));
// integration review 21/11 F1: through the gateway a Claude Code connection is a project chat (B8's rules) - the guide never
// gives it to every chat (--scope user), and says in its step and its prompt that it is for that one project
{ const cc = byId['claude-code'], all = [...cc.steps, ...cc.commands.map(c => c.text), ...cc.prompts.map(p => p.text)];
  check('F6b Claude Code: no --scope (user) anywhere on its card - not in the steps, the commands or the prompt; the step and the prompt say it is for that project only',
    !all.some(t => /--scope\b|-s user\b/.test(t)) && /kun dét projekt/.test(cc.steps[0]) && /kun dét projekt/.test(cc.prompts[0].text), all.filter(t => /--scope|-s user/.test(t)).join(' | ')); }
const qRun = spawnSync('/bin/sh', ['-c', `printf '[%s]' ${R.quoted}`], { encoding: 'utf8', timeout: 10_000 });
check('F6 the quoting holds against a hostile address: a real shell gets it back as ONE word, and nothing runs',
  qRun.stdout === "[https://a.example/mcp'; echo PWNED; ']" && !/^PWNED/m.test(qRun.stdout), `${R.quoted} -> ${qRun.stdout}`);
const B1 = R.browserWith.prompts[0].text, B2 = R.browserWith.prompts[1].text;
check('F6 Browser MCP prompt 1: the README\'s install command, the store link, «Add to Chrome» is the person\'s, and a restart starts the server',
  B1.includes('`claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest`') && B1.includes('https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl')
  && /«Add to Chrome» er mit/.test(B1) && /genstarte Claude Code/.test(B1));
check('F6 Browser MCP prompt 2: both clients\' menu words, log-in and approvals there are the person\'s', B2.includes('«Add custom MCP server»') && B2.includes('«Add custom connector»') && /Log-in og godkendelser i ChatGPT eller Claude er mine/.test(B2));
// ChatGPT's risk warning is a consent: the AI stops at it, the person presses it (review of my own text 20/11)
check('F6 ...and ChatGPT\'s risk warning («I understand and want to continue») is the person\'s press, before «Create as a plugin»',
  /Risiko-advarslen \(«I understand and want to continue»\) er min: stop og lad mig trykke, og tryk så «Create as a plugin»/.test(B2) && !/OAuth, «I understand and want to continue», «Create as a plugin»/.test(B2));
check('F3 nothing unmeasured about the app: ChatGPT\'s steps do not claim adding is impossible there', !/kan ikke gøres i appen/.test(byId.chatgpt.steps.join(' ')));

// ---------- F7 ----------
check('F7 named: a fixed address on the hostname via Cloudflare + wait for ONLINE', R.live.named.some(s => s.includes('mac.example.dk') && /named/.test(s)) && R.live.named.some(s => /ONLINE/.test(s)));
check('F7 quick: trycloudflare.com, no account, changes at every start', R.live.quick.some(s => /trycloudflare\.com/.test(s) && /uden konto/.test(s) && /skifter/.test(s)));
check('F7 none: no public address, no ONLINE step', R.live.none.some(s => /Kun denne Mac/.test(s)) && !R.live.none.some(s => /ONLINE/.test(s)));
const NS = R.namedSetup;
check('F7 named setup: cloudflared, a hostname to the gateway\'s REAL port (review fund 7), the token command that asks for the token (fund 4), the config\'s tunnel, a restart',
  NS[0].copy === 'brew install cloudflared' && NS[1].text.includes('http://localhost:47999') && !/Kopiér tunnelens token/.test(NS[1].text)
  && NS[2].copy.includes(`'/opt/homebrew/bin/node' '/Users/x/it'\\''s here/mcp-server/remote/cli.js' set-tunnel-token`) && !/pbpaste/.test(NS[2].copy) && /spørger/.test(NS[2].text)
  && JSON.parse(`{${NS[3].copy}}`).tunnel.mode === 'named' && NS[3].text.includes('/Users/x/.local/state/computer-mcp/remote/config.json') && /fra og til/.test(NS[4].text), JSON.stringify(NS));
const cli = readFileSync(join(RSRC, 'cli.js'), 'utf8'), tun = readFileSync(join(RSRC, 'tunnel.js'), 'utf8');
check('F7 calibration: the code has those steps - cli.js set-tunnel-token reads stdin into the Keychain; tunnel.js needs cloudflared, the token and publicUrl',
  /cmd === 'set-tunnel-token'/.test(cli) && /keychainSet\('cloudflare-tunnel-token'/.test(cli) && /brew install cloudflared/.test(tun) && /keychainGet\('cloudflare-tunnel-token'\)/.test(tun) && /Named tunnel needs tunnel\.publicUrl/.test(tun));

// ---------- F8 ----------
const loop = ['localhost:55736', '127.0.0.1:1', 'LOCALHOST:9'], other = ['chatgpt.com', 'claude.ai', 'localhost.evil.com:1', '127.0.0.2:4'];
check('F8 the request row warns (orange) under localhost / 127.0.0.1 and nowhere else', loop.every(h => R.hints[h].warn) && other.every(h => !R.hints[h].warn), JSON.stringify(R.hints));
check('F8 review fund 5: every row says the name is the client\'s own and not proven, and only the address says where the code goes',
  [...loop, ...other].every(h => R.hints[h].text.includes(R.nameNotProven)) && /ikke bevist/.test(R.nameNotProven) && /Kun adressen siger, hvor koden går hen/.test(R.nameNotProven));
check('F8 ...and never names a client from the address («localhost = Claude Code» was a claim): «et program på en computer (fx Claude Code)»',
  loop.every(h => /Sender tilbage til localhost: et program på en computer \(fx Claude Code\)/.test(R.hints[h].text) && /selv har startet login lige nu/.test(R.hints[h].text))
  && !Object.values(R.hints).some(x => /localhost = Claude Code/.test(x.text)));

// ---------- F10: the token command works as it stands (review fund 4) ----------
for (const sh of ['/bin/bash', '/bin/zsh']) {
  const r = spawnSync(sh, ['-c', R.tokenCommand], { input: 'tok-ABC-123\n', encoding: 'utf8', timeout: 20_000 });
  const got = (() => { try { return readFileSync(GOT, 'utf8'); } catch { return null; } })(), args = (() => { try { return readFileSync(ARGS, 'utf8'); } catch { return null; } })();
  check(`F10 ${sh}: the copied token command reads the token from the prompt and hands exactly it to set-tunnel-token - no clipboard`,
    got === 'tok-ABC-123' && args === "/the cli/it's here.js set-tunnel-token " && !/pbpaste|pbcopy|stty/.test(R.tokenCommand) && /read -rs T/.test(R.tokenCommand) && /Tunnel-token/.test(r.stdout), `got=${JSON.stringify(got)} args=${JSON.stringify(args)} rc=${r.status} ${r.stderr.slice(0, 120)}`);
  writeFileSync(GOT, ''); writeFileSync(ARGS, '');
}

// ---------- F11: the port is read, never hard-coded (review fund 7) ----------
const PT = R.ports;
check('F11 the port: the running gateway\'s own while it is fresh, else config.json\'s, else none (no guess)',
  PT.live === 51234 && PT.stale === 47999 && PT.none === -1 && PT.zero === -1 && PT.cfgPort === 47888 && PT.cfgZero === -1 && PT.cfgNoTunnel === 47777, JSON.stringify(PT));
check('F11 ...with no port known the step says where it will appear, and no file of the guide names 47321 in code',
  /gatewayens port/.test(R.namedSetupNoPort[1]) && !/47321/.test(R.namedSetupNoPort.join(' '))
  && ![readFileSync(join(SRC, 'ConnectGuideLogic.swift'), 'utf8'), readFileSync(join(SRC, 'ConnectGuide.swift'), 'utf8')].some(t => /47321/.test(t.replace(/\/\/.*$/gm, ''))));

// ---------- F12: a hostile request cannot blind the panel (review fund 1) ----------
check('F12 calibration: the panel\'s own parse (Panel.swift:105) REFUSES a file with half an emoji - the instrument sees the failure', /^REFUSED/.test(LONE_PARSE), LONE_PARSE);
check('F12 after a refused registration with an emoji at character 300 and a client name with an emoji at character 40, the panel still reads status.json',
  R.statusParse === 'PARSED', R.statusParse);
// since delta D1 the refused callback is logged as a URL (path percent-encoded, query values left out): ASCII, whole
check('F12 ...the refusal is in it, whole (the callback\'s path percent-encoded), and no lone surrogate anywhere in the file',
  hostile.msg.includes('evil.example/%F0%9F%98%80aaa') && [...hostile.msg].length === 300 && /^[\x20-\x7e]*$/.test(hostile.msg) && hostile.msg.isWellFormed() && !/\\ud[89a-f][0-9a-f]{2}/i.test(hostile.text), `${[...hostile.msg].length} chars`);
check('F12 ...and the request\'s name too: 40 whole characters, the emoji the last', hostile.name === 'n'.repeat(39) + EMOJI, JSON.stringify(hostile.name));

// ---------- F9: the source ----------
const app = readFileSync(join(SRC, 'App.swift'), 'utf8'), view = readFileSync(join(SRC, 'ConnectGuide.swift'), 'utf8'), logic = readFileSync(join(SRC, 'ConnectGuideLogic.swift'), 'utf8');
const nav = readFileSync(join(SRC, 'NavigationLogic.swift'), 'utf8');
const form = app.slice(app.indexOf('                Form {'), app.indexOf('.formStyle(.grouped)'));
check('F9 the guide is drawn on «Forbindelser» only, after the page\'s old sections; it is not one of them', /ForEach\(nav\.page\.sections, id: \\\.self\) \{ section\(\$0\) \}[\s\S]*if nav\.page == \.forbindelser \{ ConnectGuideView\(\) \}/.test(form)
  && (app.match(/ConnectGuideView\(\)/g) || []).length === 1 && !/Sådan forbinder du/.test(nav) && /case \.forbindelser: \["Connected clients"\]/.test(nav));
// F35 (0.5.5): ONE closed fold «Forbind en ny AI»; the address itself stands above every page (App.swift header) - the guide draws no address row of its own
check('F9 (F35) the guide is ONE closed fold «Forbind en ny AI», with the live steps, the named tunnel, the four client cards and Browser MCP inside it; no address row of its own',
  /DisclosureGroup(?:\(isExpanded: \$nav\.guideOpen\))? \{\s*\/\/[^\n]*\n\s*Text\(addr\.note\)[\s\S]*ForEach\(guideCards\(address: addr\.url\)\)[\s\S]*card\(browserMCPCard\(address: addr\.url\), hasAddress: addr\.url != nil\)\s*\} label: \{ Label\(L\("Forbind en ny AI"\), systemImage: "plus\.circle"\) \}/.test(view)
  && !/func address\(|Kopiér adressen|Ingen adresse endnu/.test(view));
check('F9 the address only through connectAddress (the live status + config.json), and no address literal in the guide\'s files',
  /connectAddress\(liveMcpUrl: panel\.snap\.mcpUrl, liveFresh: panel\.snap\.fresh, tunnel: tunnel\)/.test(view) && /parseTunnelConfig\(try\? Data\(contentsOf: url\)\)/.test(view)
  && ![view, logic].some(s => /agent360\.dk|trycloudflare\.com\/|https:\/\/[a-z0-9-]+\.[a-z]+\/mcp/i.test(s.replace(/\/\/.*$/gm, '').replace(/abc-def\.trycloudflare/g, ''))));
check('F9 copy buttons are off while there is no true text (no address yet)', /\.disabled\(text == nil\)/.test(view) && /hasAddress \|\| !cmd\.text\.contains\(addressPlaceholder\) \? cmd\.text : nil/.test(view) && /hasAddress \|\| !p\.text\.contains\(addressPlaceholder\) \? p\.text : nil/.test(view));
check('F9 the request card shows requestHint under «Sender koden til …» on every request - orange when it warns', /let hint = requestHint\(host: r\.host\)\s*Label\(hint\.text, systemImage: hint\.warn \? "exclamationmark\.triangle" : "info\.circle"\)/.test(app.slice(app.indexOf('struct ConnectRequestView: View'), app.indexOf('/// (#1200) What the panel shows for the board'))));
check('F9 the port in the named setup comes from gatewayPort (status.json + config.json)', /gatewayPort\(livePort: TunnelConfigStore\.shared\.livePort\(\), liveFresh: panel\.snap\.fresh, configPort: tunnel\.port\)/.test(view) && /namedSetupSteps\(node: info\("CMCPNode"\), cli: info\("CMCPRemoteScript"\), configPath: Paths\.file\("config\.json"\)\.path, port: port\)/.test(view));
check('F9 the Mac line is built from ApproveChoice (never its own button names)', /ApproveChoice\.readOnly\.title/.test(logic) && /ApproveChoice\.withExecute\.title/.test(logic) && !/"Godkend/.test(logic));

console.log(fails.length ? `\nDUMPET: ${fails.length} of ${checks} checks` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
