// 9/12 (review R9 of round 3): the panel's automatic «off» for a platform the gateway shows off (Panel.swift clearEndedTerminal,
// R8 BØR 1) - run as the REAL Panel.swift + Control.swift (test/remote-stop-harness.swift, no window) against a real gateway the
// panel started, not as a copy of its lines.
//   P0 precondition: P and R «until I switch it off», Q 30 days, through the real Panel.setTerminal, applied by the gateway
//   C1 R9 KAN 4: P's connection runs out at the gateway (its clock passes the grant's end; the sweep ends P's Terminal access):
//      on its next read of the status the panel writes «off» for P, and «until I switch it off» chosen again switches P on
//   C5 ...that «off» touches only P: Q (30 days) and R keep their ends, in the file and at the gateway
//   F1 R9 KAN 1: a foreign unsigned write without P switches P off at the gateway; on its next read of the status the panel writes
//      its own signed «off» for P (also when the file already lacks P: that write is what uses up the end the panel signed)
//   F2 ...and «until I switch it off» chosen again switches P on (BØR 1 still holds after a foreign «off»)
//   L1 R9 KAN 2: a foreign writer took P out of the file and another process holds the queue's write lock: the automatic «off»
//      does not wait for the lock (before: 5 s on the panel's main thread, then «control.json kunne ikke skrives») - nothing is
//      written, P stays in the panel's own ends, no notice
//   L2 ...when the lock is let go, the next read writes the «off», and the owner's same choice switches P on again
//   L3 R9b KAN 2: R's connection runs out at the gateway while the lock is held, the file still has R (the «off» tightens): it does
//      not go out without the lock either (round 4 wrote it at once - and could land between `cli.js stop`'s re-read of the file and
//      its rename, and overwrite the STOP file): back at once, the file byte for byte as it was, R kept in the panel's own ends, no notice
//   L4 ...when the lock is let go, the next read writes R's «off»
//   E1 R9b KAN 1: the automatic «off» fails for a reason other than a held lock (here: a folder where the panel's temporary file is
//      to be, EISDIR - control.json cannot be written; the same for EIO): the notice is shown, and the panel keeps P in its own ends
//      (before: it had already dropped P and counted its seq up, while the file still had the signed end)
//   E2 ...and when the write works again, the next read writes the «off», and the owner's same choice switches P on on the FIRST
//      Touch ID (before: the panel had forgotten P, no clear came, and the first choice was the same signed end again - nothing)
//   K  without its own gateway (no key) the panel writes nothing: a gateway it did not start shows the platforms off while the
//      panel's own ends lie ahead - control.json unchanged (only this panel's own gateway takes its signed «off»)
// The gateway's clock is moved by a test-only preload in NODE_OPTIONS (--import) that adds an offset from a file to Date.now; the
// sweep's round is 300 ms (CMCP_SWEEP_MS). Grants are seeded as the gateway would have stored them. Never the live state.
// Run: TMPDIR="$PWD/.tmp" node --no-warnings test/remote-panel-terminal-ryd.mjs   (CMCP_PANEL_SOURCES=<dir>: another copy of the
// panel's sources). Exit 1 = DUMP.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, rmdirSync, chmodSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
const CLI = join(ROOT, 'mcp-server/remote/cli.js');
const T = mkdtempSync(join(process.env.TMPDIR || '/tmp', 'remote-panel-ryd-'));
const LOFT = Math.max(90_000, Number(process.env.TIDSLOFT_MS) || 120_000);   // an emergency ceiling only, never a window
const HOUR = 3_600_000, DAY = 86_400_000, OFF = Date.UTC(2100, 0, 1);
const FAST = 900;   // a lock wait is at least 1 s (tightening) or 5 s; no wait is a few ms of file work
const pause = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = LOFT) => { const end = Date.now() + ms; do { const v = await fn(); if (v) return v; await pause(80); } while (Date.now() < end); return null; };
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s+/g, ' ').slice(0, 500) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const read = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const alive = pid => { if (!(pid > 1)) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const exited = p => p.exitCode !== null || p.signalCode !== null;
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64');
const isolation = join(ROOT, 'test/remote-stop-isolation.cjs');
const harness = join(T, 'panel-ryd');
const children = [], gateways = new Set(), dummies = [];
let lock = null;

const dir = join(T, 'remote'); mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'stop-e2e-fixture'), 'isolated test\n');   // the harness and the isolation preload refuse a folder without it
const OFFSET = join(T, 'ur.txt'), CLOCK = join(T, 'ur.mjs');
writeFileSync(OFFSET, '0');
writeFileSync(CLOCK, `import { readFileSync } from 'node:fs';
const real = Date.now; let off = 0, at = -1e9;
Date.now = () => { const r = real(); if (r - at > 50) { at = r; try { off = Number(readFileSync(${JSON.stringify(OFFSET)}, 'utf8')) || 0; } catch { /* keep */ } } return r + off; };\n`);
// Explicit env, as test/remote-panel-port.mjs: not the owner's CMCP_*, NODE_OPTIONS or Claude settings. HOME is never changed.
const env = (() => {
  const home = join(dir, 'home'), bin = join(dir, 'bin');
  for (const p of [home, bin, join(dir, 'claude'), join(dir, 'codex')]) mkdirSync(p, { recursive: true });
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}\nif (process.argv[2] === 'agents') { console.log('[]'); process.exit(0); }\nprocess.exit(1);\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  return {
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    TMPDIR: dir, LANG: 'en_US.UTF-8', ZDOTDIR: home, CMCP_LANGUAGE: 'da',
    STOP_E2E_ROOT: dir, NODE_OPTIONS: `--require ${JSON.stringify(isolation)} --import ${JSON.stringify(pathToFileURL(CLOCK).href)}`,
    CMCP_REMOTE_DIR: dir, CMCP_STATE_DIR: join(dir, 'state'), CMCP_REMOTE_TEST: '1', CMCP_SWEEP_MS: '300',
    CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'),
    CMCP_CLAUDE_PROJECTS: join(dir, 'claude'), CMCP_CODEX_SESSIONS: join(dir, 'codex'),
    CMCP_CLAUDE_SETTINGS: join(home, 'settings.json'), CMCP_POSTBUD_DIR: join(dir, 'postbud'),
    CMCP_CLAUDE_BIN: join(bin, 'claude'), CMCP_CLOUDFLARED: join(bin, 'cloudflared'),
    CMCP_WHITEBOARD_DIR: join(dir, 'unused-board'), CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0',
    CMCP_PANEL_PROBE: join(dir, 'probe.log'),
  };
})();
const controlPath = join(dir, 'control.json'), statusPath = join(dir, 'status.json');
const payload = () => { const r = read(controlPath); try { return r ? JSON.parse(Buffer.from(r.payload, 'base64').toString()) : null; } catch { return null; } };
const signed = () => typeof read(controlPath)?.sig === 'string';
const st = () => read(statusPath);
const ends = s => s?.terminalByClient || {};
// the gateway has read the panel's latest write (its controlSeq has reached the file's seq) - what the panel's own guard waits for
const caughtUp = () => until(() => { const s = st(), f = payload(); return s && f && alive(s.pid) && s.controlSeq >= f.seq && s; });
const foreignOff = (id) => { const f = payload(); const e = { ...f.terminalByClient }; delete e[id]; const text = JSON.stringify({ payload: b64({ ...f, terminalByClient: e }) }); writeFileSync(controlPath, text); return text; };
// another process holds the queue's write lock (bridge.sqlite BEGIN IMMEDIATE), as a hung writer would
const holdLock = async () => { const db = new DatabaseSync(join(dir, 'bridge.sqlite'));
  const got = await until(() => { try { db.exec('BEGIN IMMEDIATE'); return true; } catch (e) { if (!/locked|busy/i.test(e.message)) throw e; return false; } }, 30_000);
  if (!got) throw new Error('could not take the queue lock within 30 s');
  lock = db; };
const letGo = () => { if (!lock) return; try { lock.exec('COMMIT'); } catch { /* none */ } lock.close(); lock = null; };
function panelProcess() {
  const p = spawn(harness, [dir, 'serve'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  children.push(p);
  let buf = '', err = ''; const waiting = [];
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); waiting.shift()?.(JSON.parse(l)); } });
  p.stderr.on('data', d => { err += d; }); p.stdin.on('error', () => {});
  const send = cmd => Promise.race([new Promise(r => { waiting.push(r); p.stdin.write(cmd + '\n'); }), pause(LOFT).then(() => ({ cmd, timeout: true }))]);
  return { p, send, err: () => err };
}
const requireCheck = (l, c, d) => { check(l, c, d); if (!c) throw Object.assign(new Error(l), { done: true }); };

try {
  // grants as the gateway stores them: P runs out in an hour, R in three, Q in 20 days (oauth.js, sealed with the test's store key)
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [join(dir, 'home')],
    extraRedirectOrigins: ['http://127.0.0.1:1'], postbud: { onDemand: true }, whiteboard: { controlBoard: false }, events: { enabled: false } }));
  const seed = spawnSync(process.execPath, ['--input-type=module', '-e', `
const S = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'mcp-server/remote/state.js')).href)});
const O = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'mcp-server/remote/oauth.js')).href)});
const seed = new O.RemoteOAuth({ status: { activity() {}, error() {} }, control: new S.Control({}), grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
const CB = 'https://chatgpt.com/connector_platform_oauth_redirect', H = 3600000, t0 = Date.now(), out = {};
for (const [k, h] of [['P', 1], ['Q', 480], ['R', 3]]) {
  const c = seed.registerClient({ client_name: 'ChatGPT ' + k, redirect_uris: [CB], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] });
  seed.tok.grants['g' + k] = { clientId: c.client_id, scopes: ['read', 'execute'], createdAt: t0, expiresAt: t0 + h * H, lastSeenAt: t0 };
  seed.issue('g' + k); out[k] = c.client_id;
}
console.log(JSON.stringify(out));`], { env, encoding: 'utf8', timeout: LOFT });
  const ids = (() => { try { return JSON.parse(seed.stdout.trim().split('\n').pop()); } catch { return null; } })();
  requireCheck('setup grants for P, Q and R seeded', !!ids?.P && !!ids?.Q && !!ids?.R, `${seed.status} ${seed.stderr?.slice(-300)}`);
  const { P, Q, R } = ids;

  const plist = join(T, 'harness-Info.plist');
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>` +
    `<key>CFBundleIdentifier</key><string>test.computer-mcp.ryd-harness</string><key>CMCPNode</key><string>${process.execPath}</string><key>CMCPRemoteScript</key><string>${CLI}</string></dict></plist>\n`);
  const built = spawnSync('xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-D', 'CMCP_STOP_HARNESS', '-module-cache-path', join(T, 'swift-cache'),
    ...['Control.swift', 'Panel.swift', 'ApprovalLogic.swift', 'TerminalLogic.swift', 'I18n.swift', 'GatewayStartLogic.swift', 'ConnLogic.swift'].map(f => join(SRC, f)),
    join(ROOT, 'test/remote-stop-harness.swift'), '-o', harness, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist],
    { encoding: 'utf8', timeout: 900_000 });
  requireCheck('setup compile the real Control.swift + Panel.swift with the no-window harness', built.status === 0, `${built.status} ${built.error?.code || ''} ${built.stderr?.trim().slice(-400)}`);

  const h = panelProcess();
  await h.send('start');
  const up = await until(() => { const x = st(); return x?.pid && alive(x.pid) && x.remoteEnabled === true && x.panelPid === h.p.pid && x; });
  if (up) gateways.add(up.pid);
  requireCheck('setup the panel started its own gateway (it holds the key)', !!up && (await h.send('state')).hasKey === true, h.err().slice(-300));
  await h.send(`terminal 0 ${P}`); await h.send(`terminal 720 ${Q}`); await h.send(`terminal 0 ${R}`);
  const all = await until(() => { const s = st(), b = ends(s); return b[P] >= OFF && b[Q] > Date.now() + 29 * DAY && b[R] >= OFF && s.controlSeq >= (payload()?.seq ?? Infinity) && s; });
  requireCheck('P0 precondition: P and R «until I switch it off», Q 30 days, through the real Panel.setTerminal, applied by the gateway', !!all, JSON.stringify(ends(st())));
  const qEnd = all.terminalByClient[Q];

  // ---------- C: a connection that ends at the gateway (R9 C1 and C5, KAN 4) ----------
  {
    writeFileSync(OFFSET, String(2 * HOUR));   // the gateway's clock passes P's grant end; nobody asks for a token: the sweep ends it
    const ended = await until(() => { const s = st(), b = ends(s); return !(P in b) && b[Q] && b[R] && s; });
    const before = payload();
    const a = await h.send('state');   // the panel reads the status: clearEndedTerminal
    const f = payload();
    check('C1 P\'s connection ran out at the gateway (Q and R still on): on its next read of the status the panel writes «off» for P - signed, P out of the file and out of its own ends',
      !!ended && signed() && !!f && f.seq > before.seq && !(P in f.terminalByClient) && !(P in a.ownTerminalByClient) && a.notice === null,
      JSON.stringify({ gatewayOff: !!ended, signed: signed(), seq: [before?.seq, f?.seq], file: f?.terminalByClient, own: a.ownTerminalByClient, notice: a.notice }));
    await caughtUp();
    await h.send(`terminal 0 ${P}`);   // the owner's same choice, Touch ID (answered yes in this harness)
    const s = await caughtUp();
    check('C1 ...and «until I switch it off» chosen again switches P on (before R8 BØR 1 Touch ID for it did nothing)', ends(s)[P] >= OFF, JSON.stringify(ends(s)));
    check('C5 ...the panel\'s «off» touched only P: Q (30 days) and R («until I switch it off») kept their ends, in the file and at the gateway',
      !!f && f.terminalByClient[Q] === qEnd && f.terminalByClient[R] >= OFF && ends(s)[Q] === qEnd && ends(s)[R] >= OFF
      && a.ownTerminalByClient[Q] === qEnd && a.ownTerminalByClient[R] >= OFF, JSON.stringify({ file: f?.terminalByClient, own: a.ownTerminalByClient, gateway: ends(s) }));
  }

  // ---------- F: a foreign unsigned «off» for P (R9 KAN 1) ----------
  {
    foreignOff(P);
    const off = await until(() => { const s = st(), b = ends(s); return !(P in b) && b[Q] && b[R] && s; });
    const a = await h.send('state');   // the panel reads the status: clearEndedTerminal
    const f = payload();
    check('F1 a foreign unsigned write without P switches P off at the gateway; on its next read the panel writes its own signed «off» for P (the file already lacked P)',
      !!off && signed() && !!f && !(P in f.terminalByClient) && f.terminalByClient[Q] === qEnd && !(P in a.ownTerminalByClient) && a.notice === null,
      JSON.stringify({ gatewayOff: !!off, signed: signed(), file: f?.terminalByClient, own: a.ownTerminalByClient, notice: a.notice, handleMs: a.handleMs }));
    await caughtUp();
    await h.send(`terminal 0 ${P}`);   // the owner's same choice, Touch ID (answered yes in this harness)
    const s = await caughtUp();
    check('F2 ...and «until I switch it off» chosen again switches P on - BØR 1 still holds after a foreign «off» (the gateway keeps the signed end, the panel\'s «off» uses it up)',
      ends(s)[P] >= OFF && ends(s)[Q] === qEnd, JSON.stringify(ends(s)));
  }

  // ---------- L: the automatic «off» and the queue's lock (R9 KAN 2) ----------
  {
    const foreign = foreignOff(P);
    const off = await until(() => { const s = st(), b = ends(s); return !(P in b) && b[Q] && s; });
    await holdLock();
    const t0 = Date.now();
    const a = await h.send('state');
    const rt = Date.now() - t0;
    const untouched = readFileSync(controlPath, 'utf8') === foreign;
    check('L1 a foreign writer took P out of the file and another process holds the queue\'s write lock: the panel\'s automatic «off» does not wait for the lock - back at once, no «control.json kunne ikke skrives», nothing written, P kept in its own ends for the next read',
      !!off && a.handleMs < FAST && a.notice === null && untouched && (a.ownTerminalByClient[P] || 0) >= OFF,
      `${a.handleMs} ms on the panel's main thread (${rt} ms round trip) · notice ${JSON.stringify(a.notice)} · file untouched ${untouched} · own P ${a.ownTerminalByClient?.[P] || 0}`);
    letGo();
    // the next read: the panel parses the status again when the gateway has written it again (its heartbeat; the app's 1-s timer
    // meets it within seconds) - and the lock is free now
    const hb = st()?.heartbeatAt;
    await until(() => { const s = st(); return s && s.heartbeatAt !== hb; });
    const b = await h.send('state');
    const f = payload();
    await caughtUp();
    await h.send(`terminal 0 ${P}`);
    const s = await caughtUp();
    check('L2 ...when the lock is let go, the next read writes the «off» (signed, P out of the file), and the owner\'s same choice switches P on again',
      signed() && !!f && !(P in f.terminalByClient) && !(P in b.ownTerminalByClient) && b.notice === null && ends(s)[P] >= OFF,
      JSON.stringify({ file: f?.terminalByClient, own: b.ownTerminalByClient, notice: b.notice, after: ends(s) }));

    writeFileSync(OFFSET, String(4 * HOUR));   // the gateway's clock passes R's grant end (and P's): the sweep ends R's Terminal access
    const rOff = await until(() => { const s = st(), b = ends(s); return !(R in b) && b[Q] && s; });
    const hadR = (payload()?.terminalByClient?.[R] || 0) >= OFF;
    const pBefore = payload()?.terminalByClient?.[P];
    await holdLock();
    const held = readFileSync(controlPath, 'utf8');
    const t1 = Date.now();
    const c = await h.send('state');
    const rt1 = Date.now() - t1;
    const untouchedR = readFileSync(controlPath, 'utf8') === held;
    letGo();
    check('L3 R\'s connection ran out at the gateway while another process holds the queue\'s lock, the file still has R (the «off» tightens): it does not go out without the lock either - back at once, no notice, control.json untouched, R kept in the panel\'s own ends for the next read',
      !!rOff && hadR && c.handleMs < FAST && c.notice === null && untouchedR && (c.ownTerminalByClient[R] || 0) >= OFF,
      `${c.handleMs} ms on the panel's main thread (${rt1} ms round trip) · notice ${JSON.stringify(c.notice)} · file untouched ${untouchedR} · own R ${c.ownTerminalByClient?.[R] || 0}`);
    const hb1 = st()?.heartbeatAt;
    await until(() => { const s = st(); return s && s.heartbeatAt !== hb1; });
    const d = await h.send('state');
    const g = payload();
    check('L4 ...when the lock is let go, the next read writes R\'s «off» (signed, R out of the file and out of the panel\'s own ends; Q and P kept as they were)',
      signed() && !!g && !(R in g.terminalByClient) && !(R in d.ownTerminalByClient) && d.notice === null && g.terminalByClient[Q] === qEnd
      && g.terminalByClient[P] === pBefore,
      JSON.stringify({ file: g?.terminalByClient, own: d.ownTerminalByClient, notice: d.notice }));
  }
  // ---------- E: the automatic «off» fails for another reason than the lock (R9b KAN 1) ----------
  {
    // a folder where the panel's own temporary file goes (control.json.tmp-<pid>): its write fails with EISDIR, not EBUSY
    const obstacle = join(dir, `control.json.tmp-${h.p.pid}`);
    const preP = ends(st())[P] >= OFF && (await h.send('state')).ownTerminalByClient[P] >= OFF;   // P is on, here and at the gateway
    mkdirSync(obstacle);
    const foreign = foreignOff(P);
    const off = await until(() => { const s = st(), b = ends(s); return !(P in b) && b[Q] && s; });
    const a = await h.send('state');   // the panel reads the status: clearEndedTerminal - its write fails
    const untouched = readFileSync(controlPath, 'utf8') === foreign;
    check('E1 the automatic «off» for P fails for another reason than a held lock (a folder in the way of the panel\'s temporary file): the notice is shown, nothing is written, and the panel keeps P in its own ends for the next read',
      preP && !!off && /control\.json/.test(a.notice || '') && untouched && (a.ownTerminalByClient[P] || 0) >= OFF,
      JSON.stringify({ preP, gatewayOff: !!off, notice: a.notice, untouched, own: a.ownTerminalByClient }));
    rmdirSync(obstacle);   // the empty folder made above, in this test's own temp folder
    const hb = st()?.heartbeatAt;
    await until(() => { const s = st(); return s && s.heartbeatAt !== hb; });
    const b = await h.send('state');
    const f = payload();
    await caughtUp();
    await h.send(`terminal 0 ${P}`);   // the owner's same choice - the FIRST Touch ID after the failure
    const s = await caughtUp();
    check('E2 ...when the write works again the next read writes the «off» (signed, P out of the file and out of the panel\'s own ends), and the owner\'s same choice switches P on at once - the first Touch ID is not lost',
      signed() && !!f && !(P in f.terminalByClient) && !(P in b.ownTerminalByClient) && ends(s)[P] >= OFF && ends(s)[Q] === qEnd,
      JSON.stringify({ file: f?.terminalByClient, own: b.ownTerminalByClient, after: ends(s) }));
  }
  // ---------- K: without its own gateway the panel writes nothing (R9 KAN 4: TERMSLUT16 by behaviour) ----------
  {
    const gw = st()?.pid;
    process.kill(gw, 'SIGKILL');   // the panel's gateway dies without a clean close: its own ends stay until the next start
    const dead = await until(async () => !alive(gw) && (await h.send('state')).childRunning === false && 1);
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' }); dummies.push(other);
    // a gateway this panel did not start: its status.json (a live process, a fresh heartbeat) has read the panel's file and shows
    // no platform on
    writeFileSync(statusPath, JSON.stringify({ pid: other.pid, heartbeatAt: Date.now(), startedAt: Date.now() - 60_000, online: false, remoteEnabled: true,
      controlSeq: (payload()?.seq || 0) + 1, terminalByClient: {}, clients: [], pending: [] }));
    const text = readFileSync(controlPath, 'utf8');
    const k = await h.send('state');
    const same = readFileSync(controlPath, 'utf8') === text;
    check('K a gateway this panel did not start shows the platforms off while the panel\'s own ends lie ahead: without the key the panel writes nothing - control.json unchanged',
      !!dead && k.hasKey === false && k.fresh === true && Object.keys(k.ownTerminalByClient || {}).length > 0 && same,
      JSON.stringify({ dead: !!dead, hasKey: k.hasKey, fresh: k.fresh, own: k.ownTerminalByClient, unchanged: same }));
  }
  await h.send('close');
  for (const pid of gateways) await until(() => !alive(pid), 40_000);
} catch (e) { if (!e.done) check('setup', false, e.stack || e.message); }
finally {
  // only what THIS test started: its lock, its harness, the gateway that harness started, its own processes and its own temp folder
  letGo();
  for (const p of dummies) if (!exited(p)) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  for (const p of children) if (!exited(p)) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  for (const pid of gateways) if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  for (const p of children) await until(() => exited(p), 5000);
  rmSync(T, { recursive: true, force: true });
}
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED: ${fails.join(' ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
