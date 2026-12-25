// Stand-in for the Computer MCP Remote panel in test/remote-update.mjs, started by fake-open.sh (argv[0] = the app's executable).
// It does what the real panel does that update.sh depends on (Panel.swift, App.swift):
//  - with --start-remote: starts the gateway of the app's live folder (Resources/cli-path.txt, as Info.plist CMCPRemoteScript)
//    as its child, `node cli.js serve --control-stdin`, a fresh key as the first line on its stdin, and the pipe kept open;
//    0.5 s later it writes control.json signed with that key: remoteEnabled true (keeping stopEpoch and revoked clients)
//  - SIGTERM ends it at once, like an AppKit app (no applicationWillTerminate): the gateway's stdin closes
//  - when the gateway ends, it stays open with Remote off - it never starts it again
// Test-only: its key goes to <CMCP_FAKE_PANEL_DIR>/key (the test approves a connection with it, as the owner does with Touch ID),
// and each start is a line in <CMCP_FAKE_PANEL_DIR>/starts.log: «<ms> pid=<pid> marker=<marker> remote=<0|1>».
// The owner's Emergency STOP (Panel.swift emergencyStop: the STOP counter one step up with remoteEnabled off, tokens.json +
// clients.json deleted, its gateway SIGTERMed), pressed by a file in <CMCP_FAKE_PANEL_DIR>, each used once:
//  - stop-once (test L2): when it starts with --start-remote, before it starts the gateway
//  - press-stop (test S1: the stand-in build.sh makes it while the deploy runs): at once, in the panel that runs; when its
//    gateway is gone, it writes <dir>/stop-done
//  - stop-after-start (test S2): 1 s after it started (with or without --start-remote)
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync, openSync, mkdirSync, renameSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, createHmac } from 'node:crypto';

const app = process.argv[2];
const startRemote = process.argv.slice(3).includes('--start-remote');
const res = join(app, 'Contents', 'Resources');
const marker = readFileSync(join(res, 'marker.txt'), 'utf8').trim();
const dir = process.env.CMCP_FAKE_PANEL_DIR, remoteDir = process.env.CMCP_REMOTE_DIR;
if (!dir || !remoteDir) { console.error('fake panel: CMCP_FAKE_PANEL_DIR and CMCP_REMOTE_DIR are needed'); process.exit(2); }
mkdirSync(dir, { recursive: true });
appendFileSync(join(dir, 'starts.log'), `${Date.now()} pid=${process.pid} marker=${marker} remote=${startRemote ? 1 : 0}\n`);
setInterval(() => {}, 1 << 30);   // a window stays open

const decode = (raw) => { try { return JSON.parse(Buffer.from(raw.payload, 'base64').toString('utf8')); } catch { return null; } };
let child = null;
// claim a once-file (rename: only one panel can have it)
const claim = (n) => { try { renameSync(join(dir, n), join(dir, `${n}.${process.pid}`)); rmSync(join(dir, `${n}.${process.pid}`)); return true; } catch { return false; } };
const pressStop = (why, done) => {
  let s = {};
  try { s = decode(JSON.parse(readFileSync(join(remoteDir, 'control.json'), 'utf8'))) || {}; } catch { /* none yet */ }
  const b = Buffer.from(JSON.stringify({ ...s, seq: (Number(s.seq) || 0) + 1, remoteEnabled: false, terminalUntil: 0, stopEpoch: (Number(s.stopEpoch) || 0) + 1 })).toString('base64');
  const tmp = join(remoteDir, `control.json.tmp-${process.pid}`);
  writeFileSync(tmp, JSON.stringify({ payload: b }), { mode: 0o600 });   // unsigned, as `cli.js stop` writes it: a STOP only tightens
  renameSync(tmp, join(remoteDir, 'control.json'));
  for (const n of ['tokens.json', 'clients.json']) rmSync(join(remoteDir, n), { force: true });
  appendFileSync(join(dir, 'starts.log'), `${Date.now()} pid=${process.pid} emergency STOP (${why})\n`);
  if (child && child.exitCode === null && child.signalCode === null) { if (done) child.once('exit', done); child.kill('SIGTERM'); } else if (done) done();
};
setInterval(() => { if (existsSync(join(dir, 'press-stop')) && claim('press-stop')) pressStop('press-stop', () => writeFileSync(join(dir, 'stop-done'), '')); }, 200);
if (existsSync(join(dir, 'stop-after-start')) && claim('stop-after-start')) setTimeout(() => pressStop('stop-after-start'), 1000);

if (startRemote) {
  const cli = readFileSync(join(res, 'cli-path.txt'), 'utf8').trim();
  const key = randomBytes(32);
  writeFileSync(join(dir, 'key'), key.toString('hex'));
  mkdirSync(remoteDir, { recursive: true });
  if (existsSync(join(dir, 'stop-once')) && claim('stop-once')) pressStop('stop-once');
  const log = openSync(join(remoteDir, 'gateway.log'), 'a');
  child = spawn(process.execPath, [cli, 'serve', '--control-stdin'], { env: process.env, stdio: ['pipe', log, log] });
  child.stdin.on('error', () => {});
  child.stdin.write(key.toString('hex') + '\n');
  const gw = child;
  child.on('exit', (code, sig) => appendFileSync(join(dir, 'starts.log'), `${Date.now()} pid=${process.pid} gateway ${gw.pid} ended code=${code} sig=${sig}\n`));
  setTimeout(() => {
    let p = {};
    try { p = decode(JSON.parse(readFileSync(join(remoteDir, 'control.json'), 'utf8'))) || {}; } catch { /* none yet */ }
    const payload = { v: 1, seq: (Number(p.seq) || 0) + 1, remoteEnabled: true, terminalUntil: 0, stopEpoch: Number(p.stopEpoch) || 0,
      revokedClients: Array.isArray(p.revokedClients) ? p.revokedClients : [], approvals: {} };
    const b64 = Buffer.from(JSON.stringify(payload)).toString('base64');
    const tmp = join(remoteDir, `control.json.tmp-${process.pid}`);
    writeFileSync(tmp, JSON.stringify({ payload: b64, sig: createHmac('sha256', key).update(b64, 'ascii').digest('hex') }), { mode: 0o600 });
    renameSync(tmp, join(remoteDir, 'control.json'));
  }, 500);
}
