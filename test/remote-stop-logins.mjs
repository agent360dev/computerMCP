// Emergency STOP deletes every login - also when a client renews its login in the same moment.
// The panel (Panel.swift emergencyStop) and `cli.js stop` do the same: write control.json with a new stopEpoch, delete tokens.json
// and clients.json, then SIGTERM. The gateway reads control.json every 400 ms, so until then - and for the rest of its life when the
// SIGTERM came first - it still held every login in memory. One refresh in that time wrote all of them back to tokens.json, and the
// old logins worked again as soon as the owner switched Remote on.
//
// A pure logic test: the real oauth.js and state.js on sealed files in a temporary folder, and the gateway's own close (requestClose,
// shutdown, emergencyStop, applyControl) taken from gateway.js as it stands and run with stand-ins for the parts around it (jobs,
// tunnel, queue, timers, exit). No network, no screen, no Keychain, no process.
//   S1  a refresh between the STOP and the SIGTERM: no login file is left, none in memory, and no old login works after a new start
//   S2  the same, and the gateway is killed before it closes
//   S3  the STOP lands while a refresh is writing the file
//   S4  a refresh and a registration that were under way when the gateway had already acted on the STOP
//   S5  a refresh that was under way when the SIGTERM came before the gateway had read the STOP
//   S6  the STOP is written, but the one who wrote it ended before the files were deleted: the gateway deletes them - also at startup
//   Q1  an ordinary Quit keeps every login, and they work after a new start (also with an earlier STOP on record)
//   Q2  a refresh under way during Quit: that client still gets in after a new start
//   Q3  Quit during startup, where the gateway publishes a stopEpoch of its own: that is no emergency, every login is kept
// Run: TMPDIR=<a folder> node --no-warnings test/remote-stop-logins.mjs     Exit 0 = ALT BESTAAET, 1 = DUMP
import './egen-tilstand.mjs';
import './ryd-op.mjs';
import fs, { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'mcp-server', 'remote');
const DIR = join(realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'stoplogins-'))), 'remote'); mkdirSync(DIR);
process.env.CMCP_REMOTE_DIR = DIR; process.env.CMCP_REMOTE_KEYCHAIN = '0'; process.env.CMCP_REMOTE_TEST = '1';
process.env.CMCP_REMOTE_TEST_STORE_KEY = randomBytes(32).toString('hex');   // a new start opens the same sealed files
fs.fsyncSync = () => {}; syncBuiltinESMExports();   // no power cut is tested here, and waiting for a slow disk took most of the run
const S = await import(join(SRC, 'state.js'));
const O = await import(join(SRC, 'oauth.js'));
const { PATHS } = S;
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };

// ---------- the gateway's own close, from its source ----------
const source = readFileSync(join(SRC, 'gateway.js'), 'utf8');
const between = (from, to) => {
  const a = source.indexOf(from), b = source.indexOf(to, a);
  if (a < 0 || b < 0 || source.indexOf(from, a + 1) >= 0) throw new Error(`gateway.js no longer has exactly one «${from}» before «${to}»`);
  return source.slice(a, b);
};
const REQUEST = between('  let earlyClose = null, closeReady = null', "  for (const sig of ['SIGTERM'");
const CLOSE = between('  const shutdown = async (why, code = 0) => {', '  let probeBusy = false;');
const READY = between('  closeReady = shutdown;\n', '  else tick();') + '  else tick();\n';
const build = new Function('env', `with (env) { let stopping = false;
${REQUEST}
return { requestClose, ready() {
${CLOSE}
  const tick = () => { if (!stopping) applyControl(); };
${READY}
  return tick; } }; }`);

const KEY = randomBytes(32);
let seq = 0;
const epochNow = () => { try { return Number(JSON.parse(Buffer.from(JSON.parse(readFileSync(PATHS.control, 'utf8')).payload, 'base64')).stopEpoch) || 0; } catch { return 0; } };
/// What the panel writes. `epoch` left out = the same stopEpoch as before.
const panelWrites = ({ remoteEnabled, epoch = epochNow() }) => S.writeAtomic(PATHS.control, JSON.stringify(S.signPayload(KEY,
  { v: 1, seq: ++seq, remoteEnabled, terminalUntil: 0, terminalByClient: {}, stopEpoch: epoch, revokedClients: [], approvals: {} })));
const stopWritten = () => panelWrites({ remoteEnabled: false, epoch: epochNow() + 1 });
const filesDeleted = () => { S.removeFile(PATHS.tokens); S.removeFile(PATHS.clients); };
const loginFiles = () => [PATHS.tokens, PATHS.clients].filter(p => existsSync(p)).map(p => p.split('/').pop()).join(' + ') || 'none';

/// One gateway run: the real Control and RemoteOAuth on the files as they are now. `ready()` = it has started and takes requests.
const start = () => {
  let exit; const exited = new Promise(r => { exit = r; });
  const log = [];
  const status = { s: { clients: [] }, activity: (e) => log.push(e), error: (kind, message) => log.push({ kind, message }), set() {}, flush() {} };
  const control = new S.Control({ key: KEY, remoteEnabled: true }); control.baseline();
  const queue = { observeStop() {}, resumedSessions: () => [], ownedBackground: () => [] };
  const none = () => {};
  let oauth = null;
  const env = { control, status, get oauth() { return oauth; }, config: { grantDays: 30 }, PATHS,
    writeStopUnsigned: S.writeStopUnsigned, writeStopFileOnly: S.writeStopFileOnly, remoteStopEpoch: S.remoteStopEpoch, removeFile: S.removeFile, terminalEnd: S.terminalEnd,
    timers: [], clearInterval: none, setTimeout: (fn) => fn(), process: { exit }, loopHist: { disable: none },
    jobs: { close: none, statusList: () => [], killAll: none, running: () => [], cancel: none }, closeSessions: none, computer: { close: none }, tunnel: { stop: none }, listener: { close: none },
    events: { wipeAll: none, revokeClient: none }, tools: { bridge: () => queue }, postbudStarts: new Map(), reconciled: true,
    adoptPrevious: none, adoptResumed: none, freshClaudeSessions: async () => [], reapBackground: async () => {} };
  const gate = build(env);
  oauth = new O.RemoteOAuth({ status, control, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
  const gw = { control, oauth, log, exited, close: gate.requestClose, tick: null, ready: () => { gw.tick = gate.ready(); return gw; } };
  return gw;
};
const running = () => start().ready();

// ---------- the clients ----------
let made = 0;
const register = (gw, name) => gw.oauth.registerClient({ client_name: name, redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
  token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
/// An approved client with its first pair of tokens (the grant as exchangeAuthorizationCode makes it).
const login = (gw, name) => {
  const c = register(gw, name), id = `g_${++made}`, now = Date.now();
  gw.oauth.tok.grants[id] = { clientId: c.client_id, scopes: ['read', 'execute'], createdAt: now, expiresAt: now + 30 * 86_400_000, lastSeenAt: now };
  return { name, client: { client_id: c.client_id, client_name: c.client_name }, tokens: [gw.oauth.issue(id)] };
};
const refresh = async (gw, who) => { try { const t = await gw.oauth.exchangeRefreshToken(who.client, who.tokens.at(-1).refresh_token); who.tokens.push(t); return 'renewed'; } catch (e) { return `refused (${e.message})`; } };
/// Which of a client's tokens get in on this gateway: its access tokens, and then its newest refresh token.
const getsIn = async (gw, who) => {
  const out = [];
  for (const [i, t] of who.tokens.entries()) if (await gw.oauth.verifyAccessToken(t.access_token).then(() => true, () => false)) out.push(`access token ${i + 1}`);
  for (const [i, t] of [...who.tokens.entries()].reverse()) {
    if (await gw.oauth.exchangeRefreshToken(who.client, t.refresh_token).then(() => true, () => false)) { out.push(`refresh token ${i + 1}`); break; }
  }
  return out;
};
const inMemory = (gw) => { const { clients, tok } = gw.oauth; return Object.keys(clients).length + Object.keys(tok.grants).length + Object.keys(tok.access).length + Object.keys(tok.refresh).length; };
/// The owner switches Remote on again: a new gateway on whatever is on disk. Nobody may get in.
const nobodyAfterRestart = async (label, ...who) => {
  panelWrites({ remoteEnabled: true });
  const gw = running(), ins = [];
  for (const w of who) { const g = await getsIn(gw, w); if (g.length) ins.push(`${w.name}: ${g.join(', ')}`); }
  check(`${label}: after a new start no login from before the STOP works`, ins.length === 0, ins.join(' · ') || 'none gets in');
};
const everyoneAfterRestart = async (label, ...who) => {
  panelWrites({ remoteEnabled: true });
  const gw = running(), outs = [];
  for (const w of who) { const g = await getsIn(gw, w); if (!g.some(x => x.startsWith('refresh'))) outs.push(`${w.name}: ${g.join(', ') || 'nothing works'}`); }
  check(`${label}: after a new start every client gets in without a new approval`, outs.length === 0, outs.join(' · ') || 'all get in');
};
/// A clean folder, Remote on, two approved clients, and their logins on disk.
const scene = (epoch = 0) => {
  for (const p of [PATHS.control, PATHS.tokens, PATHS.clients, PATHS.knownClients, PATHS.status]) rmSync(p, { force: true });
  panelWrites({ remoteEnabled: true, epoch });
  const gw = running(), A = login(gw, 'Client A'), B = login(gw, 'Client B');
  if (loginFiles() !== 'tokens.json + clients.json') throw new Error('precondition: the logins are not on disk');
  return { gw, A, B };
};
const SIGTERM = 'signal SIGTERM';

{ const { gw, A, B } = scene();
  stopWritten(); filesDeleted();
  const r = await refresh(gw, A);
  gw.close(SIGTERM); await gw.exited;
  check('S1 a refresh between the STOP and the SIGTERM: no login file is left when the gateway has closed', loginFiles() === 'none', `${loginFiles()} · refresh ${r}`);
  check('S1 ...and none in the gateway\'s memory', inMemory(gw) === 0, `${inMemory(gw)} entries`);
  await nobodyAfterRestart('S1', A, B); }

{ const { gw, A, B } = scene();
  stopWritten(); filesDeleted();
  const r = await refresh(gw, A);
  check('S2 the same, and the gateway is killed before it closes: the refresh wrote no login file', loginFiles() === 'none', `${loginFiles()} · refresh ${r}`);
  await nobodyAfterRestart('S2', A, B); }

{ const { gw, A, B } = scene();
  const rename = fs.renameSync; let landed = 0;
  fs.renameSync = (from, to) => {
    if (to === PATHS.tokens && !landed++) { stopWritten(); filesDeleted(); }   // the STOP, complete, just before the new file is in place
    return rename(from, to);
  };
  syncBuiltinESMExports();
  let r; try { r = await refresh(gw, A); } finally { fs.renameSync = rename; syncBuiltinESMExports(); }
  check('S3 the STOP lands while a refresh writes the file: the file does not stay', landed === 1 && loginFiles() === 'none', `${loginFiles()} · refresh ${r} · the STOP landed ${landed} time(s)`);
  gw.close(SIGTERM); await gw.exited;
  await nobodyAfterRestart('S3', A, B); }

{ const { gw, A, B } = scene();
  stopWritten(); filesDeleted();
  gw.tick(); await gw.exited;
  const r = await refresh(gw, A);
  let n; try { register(gw, 'Client C'); n = 'accepted'; } catch (e) { n = `refused (${e.message})`; }
  check('S4 the gateway has acted on the STOP: a refresh still under way is refused, and neither it nor a registration writes a login file',
    r.startsWith('refused') && loginFiles() === 'none', `${loginFiles()} · refresh ${r} · registration ${n}`);
  await nobodyAfterRestart('S4', A, B); }

{ const { gw, A, B } = scene();
  stopWritten(); filesDeleted();
  gw.close(SIGTERM);
  const r = await refresh(gw, A);
  await gw.exited;
  check('S5 the SIGTERM came before the gateway had read the STOP: a refresh still under way is refused and writes no login file',
    r.startsWith('refused') && loginFiles() === 'none', `${loginFiles()} · refresh ${r}`);
  await nobodyAfterRestart('S5', A, B); }

{ const { gw, A, B } = scene();
  stopWritten();
  gw.close(SIGTERM); await gw.exited;
  check('S6 the STOP is written but its files were not deleted: the gateway deletes them when it closes', loginFiles() === 'none', loginFiles());
  await nobodyAfterRestart('S6', A, B); }

{ const { A, B } = scene();
  const gw = start();
  stopWritten();
  gw.close(SIGTERM); gw.ready(); await gw.exited;
  check('S6 ...also when the STOP comes while the gateway is starting', loginFiles() === 'none', loginFiles());
  await nobodyAfterRestart('S6 at startup', A, B); }

for (const epoch of [0, 3]) {
  const { gw, A, B } = scene(epoch), t = `Q1 Quit${epoch ? ' with an earlier STOP on record' : ''}`;
  panelWrites({ remoteEnabled: false });
  gw.close('the panel closed (stdin ended) - remote access fails closed'); await gw.exited;
  check(`${t}: the login files stay`, loginFiles() === 'tokens.json + clients.json', loginFiles());
  await everyoneAfterRestart(t, A, B); }

{ const { gw, A, B } = scene();
  panelWrites({ remoteEnabled: false });
  gw.close('the panel closed (stdin ended) - remote access fails closed');
  const r = await refresh(gw, A);
  await gw.exited;
  check('Q2 a refresh under way during Quit: the login files stay', loginFiles() === 'tokens.json + clients.json', `${loginFiles()} · refresh ${r}`);
  await everyoneAfterRestart('Q2', A, B); }

{ const { A, B } = scene();
  const gw = start(), before = epochNow();
  gw.close('the panel closed during startup'); const own = epochNow();
  gw.ready(); await gw.exited;
  check('Q3 Quit during startup: the gateway publishes a stopEpoch of its own, and the login files stay', own > before && loginFiles() === 'tokens.json + clients.json', `stopEpoch ${before} -> ${own} · ${loginFiles()}`);
  await everyoneAfterRestart('Q3', A, B); }

console.log(fails.length ? `\nDUMP: ${fails.length} of ${checks} checks` : `\nALT BESTAAET (${checks} checks)`);
process.exit(fails.length ? 1 : 0);
