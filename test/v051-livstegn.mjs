// 51LIV (23/12): an open, living panel is seen as open although the disk is slow - and a closed, dead or stopped one still is not.
// Measured on 23/12 between 14.53 and 14.58 on a Mac under disk pressure: the panel's main thread hung for up to 46 s in the open()
// and the setattributes of its sign of life (skubport/panel.alive, rewritten every second), the file was older than the gate's 5 s
// for 23-82 % of the time, and three approved pushes were refused with «panelet blev lukket, før det svarede».
//
// Part N - the helper's own rules (mcp-server/remote/skubport.js, imported), against stand-ins for the panel in this process. No
//   Swift, no git, no child process, about 7 s. Each stand-in leaves behind what a panel in that state leaves under the old contract
//   (panel.alive) AND under the new one (the socket panel.sock), and the test asks the helper in front of it - so the same checks run
//   on both, and only the ones the old one fails are red on it.
//   N1  no panel at all: closed, at once
//   N2  a dead panel (its socket file and its last panel.alive still lie there): closed, at once
//   N3  a panel that takes the question and never answers (the process hangs): closed after the limit of 5 s, not later
//   N4  every answer that is not whole and right: closed
//   N5  a living panel whose last file is 12 s old, because the disk is slow: OPEN
//   N6  a fresh panel.alive with a living pid and no panel behind it: closed (one line in a file is not a panel)
//   N7  STOP: 30 s ago = refused, 11 min ago = not, never = not; a stopEpoch in control.json that the panel has not taken up = refused
//   N8  the limits are the ones they were: 5 s, 10 s, 10 min
//   N9  an answer after 1.5 s: open; an answer after 6.5 s: closed
//   N10 the source: a quit stops the answers before anything else (behaviour: S8)
// Part S - the real panel code (Skubport.swift's store, Control.swift, Panel.swift; test/v051-livstegn-harness.swift) on a disk whose
//   every write takes 12 s, the real skubport-helper as git's credential helper, and real pushes to a throw-away repository.
//   S1  the disk is slow from the panel's start: a push is asked, still stands after 22 s, and goes through after the yes
//   S2  the disk gets slow while a push waits (the reported failure): the push still stands after 22 s and goes through after the yes
//   S3  the main thread is never held by the sign of life: no gap near 12 s in S1 and S2, and no file is rewritten
//   S4  STOP pressed in the panel on the slow disk: the waiting push is refused before control.json is written, a new one at once
//   S5  STOP written to control.json by another process while the panel's main thread hangs: a new push is refused, then and afterwards
//   S6  the panel is killed: a new push is refused at once, the waiting one after 10 s
//   S7  the panel is stopped (SIGSTOP): refused; it goes on (SIGCONT), over the dead one's socket file: open again
//   S9  the panel's main thread is blocked for 20 s by anything else (it read files there every second): a waiting push still stands, and
//       a new one 8 s into the block is asked; both go through after the yes (runs before S8, which ends the panel)
//   S8  the owner quits the panel, and the quit hangs on the slow disk (the process still lives): a new push is refused at once
// Isolation as in test/remote-skubport.mjs: HOME, the git configuration and the control folder are temporary; the Keychain is never used.
//
//   CMCP_LIV_LOGIC_ONLY=1   part N alone; the last line then says that part S was NOT measured
//   CMCP_SKUBPORT_HELPER, CMCP_PANEL_SOURCES   a mutation run points these at copies
process.env.CMCP_LANGUAGE = 'da';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, realpathSync, chmodSync, renameSync, statSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HELPER = process.env.CMCP_SKUBPORT_HELPER || join(ROOT, 'mcp-server', 'remote', 'skubport-helper');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
const LOGIC_ONLY = process.env.CMCP_LIV_LOGIC_ONLY === '1';
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'liv-')));
const H = join(BASE, 'home'), GCFG = join(BASE, 'gitconfig'), RDIR = join(BASE, 'remote'), SKUB = join(RDIR, 'skubport'), SOCK = join(SKUB, 'panel.sock');
if ([H, GCFG, RDIR].some(p => !p.startsWith(BASE + '/') || p.startsWith(join(homedir(), '.local')))) { console.error('pre-flight: not isolated - aborting'); process.exit(2); }
if (Buffer.byteLength(SOCK) > 103) { console.error(`pre-flight: TMPDIR is too long for a Unix socket (${Buffer.byteLength(SOCK)} bytes, at most 103) - aborting`); process.exit(2); }
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (f, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await sleep(100); } return false; };

// ================================ part N: the helper's rules ================================
const JS = join(dirname(HELPER), 'skubport.js'), js = readFileSync(JS, 'utf8');
const sk = await import(pathToFileURL(JS));
const NEW = typeof sk.askPanel === 'function';   // the helper asks the panel; before, it read panel.alive
const isOpen = async (dir) => (NEW ? !!(await sk.askPanel(dir)) : sk.panelOpen(dir));
/// how long ago a STOP that still stands was seen, or null; `epoch` is control.json's stopEpoch
const stopOf = async (dir, epoch) => { if (!NEW) return sk.stoppedSince(dir); const a = await sk.askPanel(dir); return a ? sk.stoppedSince(a, epoch) : 'closed'; };
const DEAD = 99_999;   // above macOS' highest pid (99998)
const servers = [];
let folder = 0;
const newDir = () => { const d = join(BASE, `n${folder++}`); mkdirSync(d, { mode: 0o700 }); return d; };
const aliveFile = (dir, o) => writeFileSync(join(dir, 'panel.alive'), JSON.stringify({ pid: process.pid, at: Date.now(), stopAt: 0, ...o }) + '\n');
const listen = (path, onAsk) => new Promise((ok, bad) => { const s = createServer((c) => { c.on('error', () => {}); onAsk(c); }); s.on('error', bad); s.listen(path, () => { servers.push(s); ok(s); }); });
const line = (o = {}) => JSON.stringify({ pid: process.pid, stopAt: 0, stopEpoch: 0, ...o }) + '\n';
const timed = async (f) => { const t0 = Date.now(); const v = await f(); return { v, ms: Date.now() - t0 }; };

async function partN() {
  const jobs = [];
  const n1 = await timed(() => isOpen(newDir()));
  check('N1 no panel: closed, at once', n1.v === false && n1.ms < 2000, JSON.stringify(n1));

  const d2 = newDir(), s2 = await listen(join(d2, 'then.sock'), () => {});
  renameSync(join(d2, 'then.sock'), join(d2, 'panel.sock')); await new Promise(r => s2.close(r));   // the file stays, nobody listens
  aliveFile(d2, { pid: DEAD });
  const n2 = await timed(() => isOpen(d2));
  check('N2 a dead panel (its socket file and its last panel.alive still lie there): closed, at once',
    existsSync(join(d2, 'panel.sock')) && n2.v === false && n2.ms < 2000, JSON.stringify(n2));

  jobs.push((async () => {
    const d = newDir(); await listen(join(d, 'panel.sock'), () => {}); aliveFile(d, { at: Date.now() - 6000 });
    const r = await timed(() => isOpen(d));
    check('N3 a panel that takes the question and never answers: closed, after 5 s and not later', r.v === false && r.ms < 8000 && (!NEW || r.ms >= 4900), JSON.stringify(r));
  })());

  const bad = { 'nothing': '', 'not JSON': 'open\n', 'no fields': '{}\n', 'null': 'null\n', 'a list': '[]\n', 'only the pid': `{"pid":${process.pid}}\n`,
    'no stopAt': `{"pid":${process.pid},"stopEpoch":0}\n`, 'no stopEpoch': `{"pid":${process.pid},"stopAt":0}\n`, 'stopAt null': line({ stopAt: null }), 'stopAt as text': line({ stopAt: '0' }),
    'stopAt negative': line({ stopAt: -1 }), 'stopEpoch as text': line({ stopEpoch: 'x' }), 'a dead pid': line({ pid: DEAD }), 'pid 0': line({ pid: 0 }), 'pid as text': line({ pid: 'x' }),
    'half a line': line().slice(0, 20), 'a line without its end': line().trimEnd(), '2000 bytes without a line': 'x'.repeat(2000) };
  const opened = [];
  for (const [name, text] of Object.entries(bad)) {
    const d = newDir(); await listen(join(d, 'panel.sock'), (c) => c.end(text));
    if (await isOpen(d)) opened.push(name);
  }
  check(`N4 every answer that is not whole and right (${Object.keys(bad).length} kinds): closed`, opened.length === 0, `seen as open: ${opened.join(', ') || 'none'}`);

  const d5 = newDir(); await listen(join(d5, 'panel.sock'), (c) => c.end(line())); aliveFile(d5, { at: Date.now() - 12_000 });
  const n5 = await timed(() => isOpen(d5));
  check('N5 a living panel on a slow disk (its last file is 12 s old): open', n5.v === true, JSON.stringify(n5));

  const d6 = newDir(); aliveFile(d6);
  check('N6 a fresh panel.alive with a living pid and no panel behind it: closed', (await isOpen(d6)) === false);

  const stopCase = async (o, epoch) => { const d = newDir(); await listen(join(d, 'panel.sock'), (c) => c.end(line(o))); aliveFile(d, o); return stopOf(d, epoch); };
  const s30 = await stopCase({ stopAt: Date.now() - 30_000, stopEpoch: 4 }, 4), s11 = await stopCase({ stopAt: Date.now() - 11 * 60_000, stopEpoch: 4 }, 4);
  const s0 = await stopCase({ stopEpoch: 4 }, 4), sNew = await stopCase({ stopEpoch: 4 }, 5);
  check('N7 a STOP 30 s ago stands, one 11 min ago does not, and none is none', s30 >= 30_000 && s30 < 40_000 && s11 === null && s0 === null, JSON.stringify({ s30, s11, s0 }));
  check('N7 a stopEpoch in control.json that the panel has not taken up yet counts as a STOP now', sNew !== null && sNew !== 'closed' && sNew < 5000, JSON.stringify({ sNew }));

  check('N8 the limits are the ones they were: 5 s for an answer, 10 s for a waiting push, 10 min after a STOP',
    (NEW ? sk.ALIVE_MS === 5000 : /Number\(a\.at\) < 5000/.test(js)) && /gone(?:Since|For) > 10_000/.test(js) && sk.STOP_HOLD === 600_000);

  for (const [ms, want] of [[1500, true], [6500, false]]) jobs.push((async () => {
    const d = newDir(); await listen(join(d, 'panel.sock'), (c) => setTimeout(() => c.end(line()), ms)); aliveFile(d, { at: Date.now() - ms });
    const r = await timed(() => isOpen(d));
    check(`N9 an answer after ${ms} ms: ${want ? 'open' : 'closed'}`, r.v === want && r.ms < 6400, JSON.stringify(r));
  })());
  // App.swift is the app's own @main and is not in the harness: that ITS quit does what S8 measures is read here
  check('N10 the owner quits the panel: it stops answering first, before the quit writes to the disk',
    /func applicationWillTerminate\(_ notification: Notification\) \{\s*PanelAlive\.quit\(\)[^\n]*\n\s*MainActor\.assumeIsolated \{ Panel\.shared\.shutdownChild\(\)/.test(readFileSync(join(SRC, 'App.swift'), 'utf8')));
  await Promise.all(jobs);
}

// ================================ part S: the real panel code on a slow disk ================================
const SLOW = 12, STAND = 22_000;   // one write takes 12 s; a push must still stand after 22 s (the old limits end it after 5 + 10 s)
const PASS = 'pw-liv-geheim-4711';
let panel = null, server = null;

async function partS() {
  const { startGitHttp } = await import('./fixtures/git-http-attrap.mjs');
  mkdirSync(H); mkdirSync(SKUB, { recursive: true, mode: 0o700 }); chmodSync(RDIR, 0o700); writeFileSync(join(RDIR, 'liv-fixture'), 'x');
  const ENV = { ...process.env, HOME: H, GIT_CONFIG_GLOBAL: GCFG, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', CMCP_REMOTE_DIR: RDIR,
    CMCP_SKUBPORT_TIMEOUT_S: '240', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  for (const k of ['GIT_ASKPASS', 'SSH_ASKPASS', 'GIT_DIR', 'GIT_WORK_TREE', 'CMCP_LIV_SLOW']) delete ENV[k];

  // ---------- the panel: the real sources, with a slow disk put into the one function that writes ----------
  const DIR = join(BASE, 'src'), BIN = join(BASE, 'liv-panel'); mkdirSync(DIR);
  const once = (s, find, put, what) => { if (s.split(find).length !== 2) throw new Error(`the harness no longer fits the source: ${what}`); return s.replace(find, () => put); };
  const OPEN = '        let fd = open(tmp, O_WRONLY | O_CREAT | O_TRUNC, 0o600)\n';
  writeFileSync(join(DIR, 'Control.swift'), once(readFileSync(join(SRC, 'Control.swift'), 'utf8'), OPEN, '        slowDisk()\n' + OPEN, 'atomicWrite\'s open()'));
  const store = readFileSync(join(SRC, 'Skubport.swift'), 'utf8').split('\n/// One push request, on top of «Venter på dig»');
  if (store.length !== 2) throw new Error('the harness no longer fits the source: where the card\'s view starts in Skubport.swift');
  writeFileSync(join(DIR, 'Skubport.swift'), once(store[0] + '\n', '    private var key: Curve25519.Signing.PrivateKey?\n', '    var key: Curve25519.Signing.PrivateKey?\n', 'the key'));
  execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-D', 'CMCP_STOP_HARNESS', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
    '-module-cache-path', join(BASE, 'swift-cache'), '-o', BIN, join(DIR, 'Control.swift'), join(DIR, 'Skubport.swift'),
    ...['SkubportLogic.swift', 'Panel.swift', 'ApprovalLogic.swift', 'TerminalLogic.swift', 'I18n.swift', 'GatewayStartLogic.swift', 'ConnLogic.swift'].map(f => join(SRC, f)),
    join(ROOT, 'test', 'v051-livstegn-harness.swift')], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });

  // ---------- the key, the inner login, the server and the repositories ----------
  const SEED = randomBytes(32);
  const priv = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), SEED]), format: 'der', type: 'pkcs8' });
  const PUB = createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  const INNER = join(BASE, 'inner.sh');
  writeFileSync(INNER, `#!/bin/bash\ncat >/dev/null\n[ "$1" = get ] && printf 'username=liv\\npassword=${PASS}\\n'\nexit 0\n`); chmodSync(INNER, 0o755);
  const SRV = join(BASE, 'srv'), BARE = join(SRV, 'r.git'), WORK = join(BASE, 'work'); mkdirSync(SRV); mkdirSync(WORK);
  server = await startGitHttp({ root: SRV, user: 'liv', pass: PASS });
  const g = (...a) => execFileSync('git', a, { cwd: WORK, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  g('init', '-q', '--bare', '-b', 'main', BARE); g('--git-dir', BARE, 'config', 'http.receivepack', 'true');
  g('init', '-q', '-b', 'main'); writeFileSync(join(WORK, 'a.txt'), 'first\n'); g('add', 'a.txt'); g('commit', '-qm', 'A'); g('push', '-q', BARE, 'main:refs/heads/main');
  writeFileSync(join(WORK, 'a.txt'), 'first\nsecond\n'); g('add', 'a.txt'); g('commit', '-qm', 'B'); const B = g('rev-parse', 'HEAD');
  g('remote', 'add', 'origin', `${server.base}/r.git`);
  writeFileSync(GCFG, `[credential "${server.base}"]\n\thelper =\n\thelper = !'${HELPER}' --panel-key=${PUB} --inner='${INNER}'\n`);
  const remoteHas = (b) => { try { return g('--git-dir', BARE, 'rev-parse', '--verify', '-q', `refs/heads/${b}`); } catch { return null; } };
  const push = (branch) => {
    const p = { branch, t0: Date.now(), ended: false, code: null, err: '', ms: null };
    const c = spawn('git', ['push', 'origin', `${B}:refs/heads/${branch}`], { cwd: WORK, env: ENV, stdio: ['ignore', 'ignore', 'pipe'] });
    c.stderr.on('data', d => { p.err += d; });
    const kill = setTimeout(() => c.kill('SIGKILL'), 300_000);
    p.end = new Promise(r => c.on('close', (code) => { clearTimeout(kill); p.ended = true; p.code = code; p.ms = Date.now() - p.t0; p.controlThen = existsSync(join(RDIR, 'control.json')); r(p); }));
    return p;
  };
  const why = (p) => `${p.branch}: ${p.ended ? `exit ${p.code} after ${p.ms} ms` : 'still waits'} · ${p.err.split('\n').filter(l => l.startsWith('skubport:')).join(' / ').slice(0, 300)}`;
  const requests = () => readdirSync(SKUB).filter(f => f.endsWith('.request.json')).length;
  const asked = (p) => until(() => p.ended || requests() > 0, 120_000).then(() => !p.ended && requests() > 0);

  // ---------- the panel process ----------
  const start = async (slow = 0) => {
    const c = spawn(BIN, [RDIR, SEED.toString('hex')], { env: { ...ENV, CMCP_LIV_SLOW: String(slow) }, stdio: ['pipe', 'pipe', 'inherit'] });
    const p = { c, lines: [], buf: '' };
    c.stdout.on('data', (d) => { p.buf += d; for (let i; (i = p.buf.indexOf('\n')) >= 0; p.buf = p.buf.slice(i + 1)) p.lines.push(JSON.parse(p.buf.slice(0, i))); });
    c.stdin.on('error', () => {});
    p.send = (l) => c.stdin.write(l + '\n');
    p.answer = async (cmd) => { let a = null; await until(() => { const i = p.lines.findIndex(x => x.cmd === cmd); if (i >= 0) a = p.lines.splice(i, 1)[0]; return !!a || c.exitCode !== null; }, 120_000); return a; };
    p.ask = (l) => { p.send(l); return p.answer(l.split(' ')[0]); };
    p.end = () => new Promise(r => { if (c.exitCode !== null || c.signalCode) return r(); c.on('exit', r); c.kill('SIGKILL'); });
    panel = p;
    if (!(await p.answer('ready'))) throw new Error('the panel harness did not start');
    // the first sign of life, whichever it is: the old one is a file (12 s late on the slow disk), the new one a socket
    const t0 = Date.now(); await until(() => (existsSync(SOCK) && statSync(SOCK).birthtimeMs >= t0 - 2000) || (existsSync(join(SKUB, 'panel.alive')) && statSync(join(SKUB, 'panel.alive')).mtimeMs >= t0), 60_000);
    return p;
  };

  // ---------- S1 slow from the start ----------
  let P = await start(SLOW);
  const p1 = push('s1');
  const a1 = await asked(p1);
  await P.ask('gap'); if (a1) await sleep(STAND);
  const still1 = !p1.ended, g1 = (await P.ask('gap')).ms;
  if (still1) await until(async () => (await P.ask('requests')).n > 0, 60_000);
  const y1 = await P.ask('approve');
  if (y1.found) await p1.end;
  check('S1 every write takes 12 s from the panel\'s start: the push is asked, still stands after 22 s, and goes through after the yes',
    a1 && still1 && y1.found && p1.code === 0 && remoteHas('s1') === B, why(p1));

  // ---------- S2 slow while a push waits ----------
  await P.ask('slow 0'); await P.ask('requests'); await sleep(2500);
  const p2 = push('s2');
  const a2 = await asked(p2);
  await P.ask('slow ' + SLOW); await P.ask('gap'); await sleep(STAND);
  const still2 = !p2.ended, g2 = (await P.ask('gap')).ms;
  await P.ask('slow 0');
  if (still2) await until(async () => (await P.ask('requests')).n > 0, 60_000);
  const y2 = await P.ask('approve');
  if (y2.found) await p2.end;
  check('S2 the disk gets slow while the push waits: it still stands after 22 s and goes through after the yes', a2 && still2 && y2.found && p2.code === 0 && remoteHas('s2') === B, why(p2));

  // ---------- S3 the main thread ----------
  check('S3 the sign of life never holds the panel\'s main thread: its longest gap is far below one 12 s write', g1 < 6000 && g2 < 6000, `longest gap ${g1} ms and ${g2} ms`);
  const mode = existsSync(SOCK) ? (statSync(SOCK).mode & 0o777).toString(8) : 'no socket';
  check('S3 ...no file is rewritten every second, and only the owner can reach the socket (0600 in a 0700 folder)',
    !existsSync(join(SKUB, 'panel.alive')) && mode === '600' && (statSync(SKUB).mode & 0o077) === 0, `panel.alive ${existsSync(join(SKUB, 'panel.alive'))}, socket ${mode}`);

  // ---------- S4 STOP in the panel on a slow disk ----------
  await P.ask('requests'); await sleep(2500);
  const p4 = push('s4');
  const a4 = await asked(p4);
  await P.ask('slow ' + SLOW); const t4 = Date.now(); P.send('stop');
  await p4.end; const ms4 = Date.now() - t4;
  check('S4 STOP on the slow disk: the waiting push is refused before control.json is written',
    a4 && p4.code !== 0 && /AFVIST: Remote blev slået fra eller Emergency STOP trykket/.test(p4.err) && !p4.controlThen && ms4 < SLOW * 1000 - 1000 && remoteHas('s4') === null, `${ms4} ms after the press, control.json then: ${p4.controlThen} · ${why(p4)}`);
  const n4 = requests(), q4 = push('s4b'); await q4.end;
  check('S4 ...and a new push is refused for 10 min after it, nothing asked', q4.code !== 0 && /Emergency STOP trykket for \d+ s siden - skub er spærret i 10 min/.test(q4.err) && requests() === n4 && remoteHas('s4b') === null, why(q4));
  await P.end();

  // ---------- S5 STOP by another process while the panel's main thread hangs ----------
  const control = (epoch) => { const f = join(RDIR, 'control.json'); writeFileSync(f + '.t', JSON.stringify({ payload: Buffer.from(JSON.stringify({ v: 1, seq: 99, stopEpoch: epoch })).toString('base64') })); renameSync(f + '.t', f); };
  control(50);
  P = await start(); await sleep(2500);
  await P.ask('hang 40'); control(51);
  const p5 = push('s5'); await Promise.race([p5.end, asked(p5)]);
  check('S5 STOP in control.json while the panel\'s main thread hangs: a new push is refused, nothing asked',
    p5.ended && p5.code !== 0 && /skub er spærret i 10 min/.test(p5.err) && requests() === 0, why(p5));
  await P.ask('requests'); await sleep(2500);   // the main thread runs again and has taken the epoch up
  const q5 = push('s5b'); await Promise.race([q5.end, asked(q5)]);
  check('S5 ...and still when the panel has taken it up: the panel remembers when it saw it',
    q5.ended && q5.code !== 0 && /Emergency STOP trykket for [1-9]\d* s siden - skub er spærret i 10 min/.test(q5.err) && requests() === 0, why(q5));
  await P.end(); await p5.end; await q5.end;

  // ---------- S6 killed ----------
  P = await start(); await sleep(2500);
  const p6 = push('s6');
  const a6 = await asked(p6);
  const t6 = Date.now(); await P.end();
  const q6 = push('s6b'); await q6.end;
  check('S6 the panel is killed: a new push is refused at once («ikke åbent»), nothing asked', q6.code !== 0 && /ikke åbent/.test(q6.err) && remoteHas('s6b') === null, why(q6));
  await p6.end; const ms6 = Date.now() - t6;
  check('S6 ...and the waiting one after 10 s («blev lukket»)', a6 && p6.code !== 0 && /panelet blev lukket, før det svarede/.test(p6.err) && ms6 >= 9500 && ms6 < 45_000 && remoteHas('s6') === null, `${ms6} ms after the kill · ${why(p6)}`);

  // ---------- S7 stopped, and going on - a new panel over the dead one's socket file ----------
  P = await start(); await sleep(2500);
  P.c.kill('SIGSTOP'); await sleep(6000);
  const p7 = push('s7'); await p7.end;
  check('S7 the panel is stopped (it lives, but answers nothing): refused («ikke åbent»)', p7.code !== 0 && /ikke åbent/.test(p7.err) && remoteHas('s7') === null, why(p7));
  P.c.kill('SIGCONT'); await P.ask('requests'); await sleep(2500);
  const q7 = push('s7b');
  const b7 = await asked(q7);
  if (b7) await until(async () => (await P.ask('requests')).n > 0, 60_000);
  const y7 = await P.ask('approve'); if (y7.found) await q7.end;
  check('S7 ...it goes on: open again, and a yes lets the push through (this panel started over a dead one\'s socket file)', b7 && y7.found && q7.code === 0 && remoteHas('s7b') === B, why(q7));

  // ---------- S9 the main thread is blocked by something else, and nobody has said no ----------
  await until(() => requests() === 0, 30_000);
  const p9 = push('s9');
  const a9 = await asked(p9);
  await P.ask('hang 20'); await sleep(19_000);
  const still9 = !p9.ended;
  if (still9) await until(async () => (await P.ask('requests')).n > 0, 60_000);
  const y9 = await P.ask('approve'); if (y9.found) await p9.end;
  check('S9 the panel\'s main thread is blocked for 20 s while a push waits: the push still stands, and goes through after the yes',
    a9 && still9 && y9.found && p9.code === 0 && remoteHas('s9') === B, why(p9));
  await until(() => requests() === 0, 30_000);
  await P.ask('hang 28'); await sleep(8000);
  const q9 = push('s9b');
  const b9 = await asked(q9);
  if (b9) await until(async () => (await P.ask('requests')).n > 0, 60_000);
  const z9 = await P.ask('approve'); if (z9.found) await q9.end;
  check('S9 ...and a new push 8 s into such a block is asked, and goes through after the yes', b9 && z9.found && q9.code === 0 && remoteHas('s9b') === B, why(q9));

  // ---------- S8 the owner quits, and the quit hangs on the disk ----------
  await P.ask('quit 60');
  const p8 = push('s8'); await Promise.race([p8.end, asked(p8)]);
  check('S8 a quit that hangs on the slow disk: a new push is refused at once («ikke åbent»), nothing asked, although the process still lives',
    p8.ended && p8.code !== 0 && /ikke åbent/.test(p8.err) && requests() === 0 && P.c.exitCode === null && P.c.signalCode === null, why(p8));
  await P.end(); await p8.end;
}

try {
  await partN();
  if (!LOGIC_ONLY) await partS();
} catch (e) { check('no exception', false, e.stack); }
finally {
  for (const s of servers) s.close();
  if (panel) await panel.end();
  if (server) await server.close();
}
rmSync(fails.length ? join(BASE, 'swift-cache') : BASE, { recursive: true, force: true });   // after a failure the rest stays, to be read
const only = LOGIC_ONLY ? ' (part N only - part S, the real panel code on a slow disk, was NOT measured)' : '';
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED${only} - ${fails.join(' | ')}` : `\nall ${checks} checks passed${only}`);
process.exit(fails.length ? 1 : 0);
