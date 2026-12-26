// B10: mcp-server/remote/update.sh - deploy a tested commit, restart the panel and its gateway, check /healthz, and roll back by
// itself when the new version does not answer with its commit.
//
// Sandbox only. A throw-away live folder (CMCP_LIVE: a git repo whose every commit carries the REAL gateway code of this checkout,
// node_modules linked, and the stand-in build.sh of test/remote-deploy-local-programmer.mjs, which also says where the gateway
// script is), a temp state folder, a temp «Applications», a stand-in for `open` (CMCP_OPEN = test/fixtures/fake-open.sh) that
// starts a stand-in panel (test/fixtures/fake-remote-panel.mjs) which runs the REAL gateway as its child with --control-stdin,
// as the panel does - on a port the system picks (port 0: never 47321, 47396 or 47397), with the tunnel off and the fixed
// address as its name. A stand-in whiteboard answers /healthz. Never ~/computer-mcp-remote, ~/.local/state or /Applications;
// the real panel and gateway are never stopped or called (U0 measures that the real panel's pid is the same at the end).
//   U1 a good update A -> B: exit 0, /healthz says B with Remote on, the panel B runs (started with --start-remote), the line
//      «OPDATERING OK» names B
//   U2 the approved connection survives the restart: the token from before opens a new MCP session, the old session id gets
//      «Session not found» (the client starts a new one), the refresh token still works, and the line says «1 før, 1 efter»
//   U3 a bad version whose gateway dies at start: exit 1, rolled back - the live folder, the panel in Applications and /healthz
//      are on B again with Remote on, and «OPDATERING RULLET TILBAGE» names B
//   U4 a bad version whose /healthz says another commit: exit 1, rolled back, /healthz says B, the line names the wrong commit
//   U5 the connection still works after both rollbacks
//   U6 a deploy that fails after the switch: exit 1, rolled back without a restart (the gateway is the same process)
//   U7 no staging receipt: exit 2, nothing changed and nothing restarted
//   U8 Remote off before the update: exit 3, the panel restarted WITHOUT --start-remote, no gateway, «slå Remote til i panelet»
//   U9 the whiteboard is never restarted: the same pid answers its /healthz from start to end, and every line names it
// The approved connections (B10 addendum: update.sh copies the login store before it stops the gateway, and puts it back when
// the new gateway lists fewer connections and nobody pressed STOP):
//   L1 the test gateway deletes the store at the restart (commit L1, once: <fake panel dir>/wipe-once): the line puts it back,
//      restarts once more, and the count is the same; the login from before works again; no token in the output, the copy gone
//   L2 the STOP counter rises during the update (the stand-in panel's Emergency STOP, once: <fake panel dir>/stop-once - the
//      counter one step up, the store deleted - after which this stand-in still starts its gateway): nothing is put back, the
//      gateway that answered with Remote on is stopped and the panel opened without --start-remote (addendum 2), the line says so
//   L4 a STOP just before the old gateway's own close (commit L3's gateway, once: <fake panel dir>/stop-on-term - at its SIGTERM
//      it does what a STOP that came first does: the counter one step up, the store deleted; its own close then publishes no
//      step): the counter shows only the one step the update counts as its own, but the store was deleted - nothing is put
//      back, and the panel is opened without --start-remote
//   L3 (in U1) no loss: nothing is put back - one panel start, and the line says nothing about it. U1 also measures that the
//      counter goes one step up at a normal update (the old gateway's own close), the step update.sh counts as its own
// A STOP during the update never ends with Remote on (B10 addendum 2):
//   S1 the owner presses STOP in the running panel while the deploy runs (<fake panel dir>/stop-at-build: the stand-in build.sh
//      makes press-stop, and waits until the panel's gateway is gone): exit 2, not rolled back, the restart opens the panel
//      WITHOUT --start-remote (no panel start with it), nothing is put back, and the line says «STOP trykket under
//      opdateringen: Remote forbliver slukket, godkend forbindelserne igen» and «ikke målt (Remote slukket efter STOP)»
//   S2 the owner presses STOP in the new version's panel (its gateway dies at start; <fake panel dir>/stop-after-start: 1 s after
//      it started): rolled back, and the rollback's restart opens the panel WITHOUT --start-remote; nothing is put back
// The owner switching Remote on again after a STOP is the stand-in panel opened again with --start-remote (remoteOn).
// CMCP_UPDATE_SCRIPT points the test at a copy of update.sh (the mutants).
// House rule 8 (manager gl-db 21/11; Browser MCP's flow-isoleret.mjs, commit 3638db2): the job port's emergency brake sends SIGTERM to
// the job's process group, `exit` handlers do not run on a signal, and the stand-in panels fake-open.sh starts are reparented to
// launchd (ppid 1) - so a killed run left panels and gateways running for hours. Now exit, SIGINT, SIGTERM and SIGHUP all run ryd():
// everything this test started (its own process tree) and everything whose command line holds this run's unique sandbox folder is
// stopped (SIGTERM, SIGKILL after 2 s) before the folder goes. Never anything else - and never /Applications/Computer MCP Remote.app.
// test/remote-update-sigterm.mjs runs this file, sends it SIGTERM with stand-in panels running, and counts what is left.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, realpathSync, rmSync, copyFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, createHmac } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = process.env.CMCP_UPDATE_SCRIPT || join(ROOT, 'mcp-server', 'remote', 'update.sh');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'upd-')));
const LIVE = join(BASE, 'live'), STATE = join(BASE, 'state'), APPS = join(BASE, 'Applications'), RD = join(STATE, 'remote'), WB = join(STATE, 'whiteboard');
const FP = join(BASE, 'fake-panel'), BIN = join(BASE, 'bin');
const INSTALLED = join(APPS, 'Computer MCP Remote.app');
const live0 = [join(homedir(), 'computer-mcp-remote'), join(homedir(), '.local', 'state'), '/Applications'];
if ([LIVE, STATE, APPS, RD, WB, FP].some(p => !p.startsWith(BASE + '/') || live0.some(l => p === l || p.startsWith(l + '/')))) { console.error('pre-flight: not isolated - aborting'); process.exit(2); }
const fails = []; let checks = 0;
// ---------- house rule 8: nothing this test started outlives it ----------
// One snapshot of the process table (ww: the whole command line - the stand-in whiteboard's -e source and the stand-in panels' argv
// hold the sandbox path). Targets = (1) every process of this test's own tree (update.sh, its children, the whiteboard) and (2) every
// process whose command line holds BASE, wherever it sits (the stand-in panels and their gateways: ppid 1 after open). Never this
// process or its parents, never a zombie, never ps itself, and never the real panel (its command line starts in /Applications/).
const procTable = () => execFileSync('/bin/ps', ['-A', '-ww', '-o', 'pid=,ppid=,stat=,command='], { encoding: 'utf8', maxBuffer: 64 << 20, env: { ...process.env, LC_ALL: 'en_US.UTF-8' } })
  .split('\n').map(l => l.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)).filter(Boolean).map(m => ({ pid: Number(m[1]), ppid: Number(m[2]), stat: m[3], cmd: m[4] }));
const mine = () => {
  if (BASE.length < 24 || !BASE.includes('/upd-')) return [];   // never match on a short or foreign string
  const all = procTable(), byPid = new Map(all.map(p => [p.pid, p]));
  const parents = new Set(); for (let p = process.pid; p > 1 && !parents.has(p); p = byPid.get(p)?.ppid) parents.add(p);
  const own = new Set([process.pid]); for (let grew = true; grew;) { grew = false; for (const p of all) if (!own.has(p.pid) && own.has(p.ppid)) { own.add(p.pid); grew = true; } }
  return all.filter(p => !parents.has(p.pid) && !p.stat.startsWith('Z') && !p.cmd.startsWith('/bin/ps ') && !p.cmd.startsWith('/Applications/Computer MCP Remote.app/')
    && (own.has(p.pid) || p.cmd.includes(BASE))).map(p => p.pid);
};
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let rydKilled = null;
const ryd = ({ slet = false } = {}) => {
  if (rydKilled === null) {
    rydKilled = 0;
    try {
      for (let pass = 0; pass < 4; pass++) {
        const t = mine(); if (!t.length) break;
        rydKilled += t.length;
        for (const p of t) try { process.kill(p, 'SIGTERM'); } catch { /* gone */ }
        for (let i = 0; i < 20 && mine().length; i++) nap(100);   // 2 s to leave on SIGTERM
        for (const p of mine()) try { process.kill(p, 'SIGKILL'); } catch { /* gone */ }
        nap(100);
      }
    } catch { /* the table could not be read: nothing more can be done here */ }
  }
  if (slet) { try { rmSync(BASE, { recursive: true, force: true }); } catch { /* gone */ } }
};
process.on('exit', () => ryd());
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, () => { ryd({ slet: true }); process.exit(code); });
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 500) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms, step = 300) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); } return null; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const readJ = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const GENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (...a) => execFileSync('git', ['-C', LIVE, ...a], { encoding: 'utf8', env: { ...process.env, ...GENV } }).trim();
// the real panel (if it runs): its pid must be the same at the end - read only, never signalled
const realPanel = () => { try { return execFileSync('/usr/bin/pgrep', ['-xf', '/Applications/Computer MCP Remote.app/Contents/MacOS/ComputerMCPRemote'], { encoding: 'utf8' }).trim(); } catch { return ''; } };
const REAL0 = realPanel();

// ---------- the throw-away live folder ----------
for (const d of [LIVE, STATE, RD, WB, APPS, FP, BIN, join(BASE, 'cmcp'), join(BASE, 'tmp'), join(BASE, 'proj'), join(BASE, 'claude-projects'), join(BASE, 'codex'), join(BASE, 'postbud')]) mkdirSync(d, { recursive: true });
execFileSync('git', ['init', '-q', LIVE]);
for (const f of execFileSync('git', ['-C', ROOT, 'ls-files', 'mcp-server'], { encoding: 'utf8' }).trim().split('\n')) {
  mkdirSync(dirname(join(LIVE, f)), { recursive: true }); copyFileSync(join(ROOT, f), join(LIVE, f));
}
// no lock file: deploy-local's step 4 (npm ci) never runs here. node_modules is a clone (cp -c), never a link to this checkout's
rmSync(join(LIVE, 'mcp-server', 'package-lock.json'), { force: true });
execFileSync('cp', ['-cR', join(ROOT, 'mcp-server', 'node_modules'), join(LIVE, 'mcp-server', 'node_modules')]);
writeFileSync(join(LIVE, '.gitignore'), 'remote-panel/build/\nmcp-server/node_modules\n');
mkdirSync(join(LIVE, 'whiteboard')); writeFileSync(join(LIVE, 'whiteboard', 'package.json'), JSON.stringify({ name: 'wb', version: '0.0.0', scripts: { build: 'true' } }));
mkdirSync(join(LIVE, 'remote-panel'));
// the stand-in for remote-panel/build.sh (as in test/remote-deploy-local-programmer.mjs), plus where the gateway script is
// (the real build bakes it into Info.plist as CMCPRemoteScript). Marker «buildfail» = a build that fails after the switch.
writeFileSync(join(LIVE, 'remote-panel', 'build.sh'), `#!/bin/bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$HERE/.." && pwd)"; OUT="$HERE/build"; APP="$OUT/Computer MCP Remote.app"; NEW="$OUT/.stage/Computer MCP Remote.app"
if [ "$(cat "$HERE/marker.txt")" = buildfail ]; then echo "stand-in build fails" >&2; exit 7; fi
# test S1 (once): the owner presses STOP in the running panel while the deploy runs; the build goes on when its gateway is gone
FPD="\${CMCP_FAKE_PANEL_DIR:-}"
if [ -n "$FPD" ] && [ -f "$FPD/stop-at-build" ]; then
  rm -f "$FPD/stop-at-build" "$FPD/stop-done"; : > "$FPD/press-stop"
  for i in $(seq 1 100); do if [ -f "$FPD/stop-done" ]; then break; fi; sleep 0.2; done
fi
rm -rf "$OUT/.stage"; mkdir -p "$NEW/Contents/MacOS" "$NEW/Contents/Resources"
cp /usr/bin/true "$NEW/Contents/MacOS/ComputerMCPRemote"
cp "$HERE/marker.txt" "$NEW/Contents/Resources/marker.txt"
echo "$REPO/mcp-server/remote/cli.js" > "$NEW/Contents/Resources/cli-path.txt"
printf '%s' '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>dk.agent360.computer-mcp.remote.test</string><key>CFBundleExecutable</key><string>ComputerMCPRemote</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>' > "$NEW/Contents/Info.plist"
codesign -s - --force "$NEW" 2>/dev/null
[ -d "$APP" ] && { rm -rf "$APP.previous"; mv "$APP" "$APP.previous"; }
mv "$NEW" "$APP"; rm -rf "$OUT/.stage"
`); chmodSync(join(LIVE, 'remote-panel', 'build.sh'), 0o755);
const GW = join(LIVE, 'mcp-server', 'remote', 'gateway.js'), GW0 = readFileSync(GW, 'utf8');
const SERVE = 'export async function serve(opts = {}) {';
if (GW0.split(SERVE).length !== 2) { console.error('calibration: serve() is not in gateway.js once'); process.exit(2); }
const WRONG = 'abcdefabcdefabcdefabcdefabcdefabcdefabcd';
// wipeOnce: a version whose gateway deletes the login store at its start, once (while <fake panel dir>/wipe-once is there)
const WIPE = `${SERVE}\n  { const fs = await import('node:fs'), d = process.env.CMCP_FAKE_PANEL_DIR; if (d && fs.existsSync(d + '/wipe-once')) { fs.rmSync(d + '/wipe-once'); for (const n of ['clients.json', 'tokens.json']) fs.rmSync(process.env.CMCP_REMOTE_DIR + '/' + n, { force: true }); } }`;
// stopOnTerm: a version whose gateway, at SIGTERM while <fake panel dir>/stop-on-term is there (once), first does what an Emergency
// STOP that came just before does (Panel.swift emergencyStop): the counter one step up, remoteEnabled off, the store deleted
const STOPTERM = `${SERVE}\n  { const fs = await import('node:fs'), d = process.env.CMCP_FAKE_PANEL_DIR, rd = process.env.CMCP_REMOTE_DIR; process.prependListener('SIGTERM', () => { if (!d || !fs.existsSync(d + '/stop-on-term')) return; fs.rmSync(d + '/stop-on-term'); let p = {}; try { p = JSON.parse(Buffer.from(JSON.parse(fs.readFileSync(rd + '/control.json', 'utf8')).payload, 'base64').toString('utf8')) || {}; } catch { /* none */ } fs.writeFileSync(rd + '/control.json', JSON.stringify({ payload: Buffer.from(JSON.stringify({ ...p, seq: (Number(p.seq) || 0) + 1, remoteEnabled: false, terminalUntil: 0, stopEpoch: (Number(p.stopEpoch) || 0) + 1 })).toString('base64') })); for (const n of ['tokens.json', 'clients.json']) fs.rmSync(rd + '/' + n, { force: true }); }); }`;
const commit = (marker, { dies = false, sha = false, wipeOnce = false, stopOnTerm = false } = {}) => {
  writeFileSync(join(LIVE, 'remote-panel', 'marker.txt'), marker);
  writeFileSync(GW, dies ? GW0.replace(SERVE, `${SERVE}\n  throw new Error('B10 test: this version dies at start');`) : wipeOnce ? GW0.replace(SERVE, WIPE) : stopOnTerm ? GW0.replace(SERVE, STOPTERM) : GW0);
  if (sha) writeFileSync(join(LIVE, 'SHA'), WRONG + '\n'); else rmSync(join(LIVE, 'SHA'), { force: true });
  writeFileSync(join(LIVE, 'mcp-server', 'remote', 'b10-marker.txt'), marker + '\n');
  git('add', '-A'); git('commit', '-q', '-m', marker); return git('rev-parse', 'HEAD');
};
const A = commit('A'), B = commit('B'), D1 = commit('D1', { dies: true }), D2 = commit('D2', { sha: true }), Q = commit('buildfail'), WL1 = commit('L1', { wipeOnce: true }), WL2 = commit('L2'), WL3 = commit('L3', { stopOnTerm: true }), WL4 = commit('L4'), WS1 = commit('S1'), WS2 = commit('S2', { dies: true }), C = commit('C');
git('checkout', '-q', '--detach', A);
execFileSync(join(LIVE, 'remote-panel', 'build.sh'));
execFileSync('ditto', [join(LIVE, 'remote-panel', 'build', 'Computer MCP Remote.app'), INSTALLED]);

// the staging receipt staging.sh would write (as test/remote-deploy-local-programmer.mjs writes it)
const RECEIPTS = join(STATE, 'staging');
const CANON = ['-c', 'core.quotepath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.relative=false', 'diff', '--no-color',
  '--no-ext-diff', '--no-textconv', '--full-index', '--binary', '--no-renames', '--diff-algorithm=myers', '--indent-heuristic', '--inter-hunk-context=0', '-U3',
  '--submodule=short', '--src-prefix=a/', '--dst-prefix=b/', '-O/dev/null'];
const writeReceipt = (target) => {
  const base = git('rev-parse', 'HEAD');
  const d = execFileSync('git', ['-C', LIVE, ...CANON, base, target, '--'], { maxBuffer: 64 << 20 });
  mkdirSync(RECEIPTS, { recursive: true });
  const sfile = join(RECEIPTS, `${target}.suite.json`);
  writeFileSync(sfile, JSON.stringify({ passed: 1, failed: 0, skipped: 0, total: 1, results: [], leftOut: [] }));
  const suite = { passed: 1, failed: 0, skipped: 0, total: 1, file: sfile, sha256: createHash('sha256').update(readFileSync(sfile)).digest('hex'), leftOut: [] };
  writeFileSync(join(RECEIPTS, `${target}.json`), JSON.stringify({ v: 1, green: true, sha: target, base, diffSha256: createHash('sha256').update(d).digest('hex'), at: 'test', suite, liveLike: { ok: true } }));
};
const GCFG = join(BASE, 'gitconfig'); writeFileSync(GCFG, '');

// ---------- the gateway's sandbox (as staging-run.mjs's probe) ----------
writeFileSync(join(BIN, 'claude'), '#!/bin/sh\nif [ "$1" = agents ]; then echo "[]"; exit 0; fi\necho "stand-in: claude is not run here" >&2; exit 3\n');
writeFileSync(join(BIN, 'codex'), '#!/bin/sh\necho "stand-in: codex is not run here" >&2; exit 3\n');
chmodSync(join(BIN, 'claude'), 0o755); chmodSync(join(BIN, 'codex'), 0o755);
const FIXED = 'https://remote.example.com';   // a fixed name; the tunnel is off, so nothing is exposed
writeFileSync(join(RD, 'config.json'), JSON.stringify({ port: 0, tunnel: { mode: 'none', publicUrl: FIXED }, projectRoots: [join(BASE, 'proj')], extraRedirectOrigins: ['http://127.0.0.1:1'],
  whiteboard: { controlBoard: false, agents: false }, postbud: { onDemand: false }, events: { enabled: false } }));
// #1199: update.sh speaks English by default; this test reads its Danish text, so Danish is chosen for everything it starts
const ENV = { ...process.env, ...GENV, CMCP_LANGUAGE: 'da', CMCP_LIVE: LIVE, CMCP_STATE_ROOT: STATE, CMCP_APPS_DIR: APPS, CMCP_STAGING_RECEIPTS: RECEIPTS, GIT_CONFIG_GLOBAL: GCFG,
  CMCP_REMOTE_DIR: RD, CMCP_WHITEBOARD_DIR: WB, CMCP_OPEN: join(ROOT, 'test', 'fixtures', 'fake-open.sh'), CMCP_FAKE_PANEL_DIR: FP, CMCP_FAKE_PANEL_OUT: join(BASE, 'fake-panel.out'),
  CMCP_STATE_DIR: join(BASE, 'cmcp'), CMCP_STATUS_IKON: '0', CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1',
  // the Keychain's job live: the key that seals clients.json and tokens.json is the same after a restart
  CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'),
  CMCP_CLAUDE_PROJECTS: join(BASE, 'claude-projects'), CMCP_CODEX_SESSIONS: join(BASE, 'codex'), CMCP_POSTBUD_DIR: join(BASE, 'postbud'),
  CMCP_WARROOM_BASE: join(BASE, 'warroom'), TMPDIR: join(BASE, 'tmp') + '/', PATH: `${BIN}:${process.env.PATH}` };
delete ENV.CMCP_REMOTE_TEST_CONTROL_KEY; delete ENV.CMCP_UPDATE_SCRIPT;

// ---------- the stand-in whiteboard: answers /healthz with its sha and pid, never restarted by anyone here ----------
const WBSHA = '0123456789abcdef0123456789abcdef01234567';
const wbProc = spawn(process.execPath, ['-e', `
const http = require('node:http'), fs = require('node:fs');
const s = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(q.url === '/healthz' ? JSON.stringify({ ok: true, sha: '${WBSHA}', pid: process.pid }) : '{}'); });
s.listen(0, '127.0.0.1', () => fs.writeFileSync(${JSON.stringify(join(WB, 'status.json'))}, JSON.stringify({ pid: process.pid, port: s.address().port })));
setInterval(() => {}, 1 << 30);`], { stdio: 'ignore' });

// ---------- helpers ----------
const st = () => readJ(join(RD, 'status.json')) || {};
const epoch = () => { try { return Number(JSON.parse(Buffer.from(readJ(join(RD, 'control.json')).payload, 'base64').toString('utf8')).stopEpoch) || 0; } catch { return 0; } };
const nClients = () => (st().clients || []).length;
const hz = async (port) => { try { const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(3000) }); return await r.json(); } catch { return null; } };
const gwNow = async () => { const s = st(); if (!s.pid || !alive(s.pid) || !s.port) return null; const h = await hz(s.port); return h && h.pid === s.pid ? { ...h, port: s.port } : null; };
const starts = () => (existsSync(join(FP, 'starts.log')) ? readFileSync(join(FP, 'starts.log'), 'utf8').trim().split('\n').filter(l => / marker=/.test(l)) : []);
const lastStart = () => { const l = starts().at(-1) || ''; return { pid: Number((l.match(/pid=(\d+)/) || [])[1]), marker: (l.match(/marker=(\S+)/) || [])[1], remote: (l.match(/remote=(\d)/) || [])[1] }; };
const installedMarker = () => { try { return readFileSync(join(INSTALLED, 'Contents', 'Resources', 'marker.txt'), 'utf8').trim(); } catch { return null; } };
// async, not spawnSync: a SIGTERM handler cannot run while the event loop sits inside spawnSync (update.sh takes minutes)
const update = (target, env = {}) => new Promise((resolve) => {
  const c = spawn('/bin/bash', [SCRIPT, target], { env: { ...ENV, CMCP_UPDATE_WAIT_S: '90', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let so = '', se = '';
  c.stdout.on('data', d => { so += d; }); c.stderr.on('data', d => { se += d; });
  const timer = setTimeout(() => c.kill('SIGKILL'), 600_000);
  c.on('close', (code) => {   // «close»: the pipes are closed too, as spawnSync waited for them
    clearTimeout(timer);
    const out = `${so}${se}`;
    const lines = out.split('\n').filter(l => /^OPDATER/.test(l));
    resolve({ code, out, line: lines.at(-1) || '', nLines: lines.length });
  });
});
const signControl = (p) => {
  const key = Buffer.from(readFileSync(join(FP, 'key'), 'utf8').trim(), 'hex');
  const cur = (() => { try { return JSON.parse(Buffer.from(readJ(join(RD, 'control.json')).payload, 'base64').toString('utf8')); } catch { return {}; } })();
  const payload = { v: 1, seq: (Number(cur.seq) || 0) + 1, remoteEnabled: true, terminalUntil: 0, stopEpoch: Number(cur.stopEpoch) || 0, revokedClients: cur.revokedClients || [], approvals: {}, ...p };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64');
  writeFileSync(join(RD, 'control.json'), JSON.stringify({ payload: b64, sig: createHmac('sha256', key).update(b64, 'ascii').digest('hex') }));
};
const http = async (url, init) => { const r = await fetch(url, init); const body = await r.text(); return { status: r.status, headers: r.headers, body, json: () => JSON.parse(body) }; };
async function connect(base) {   // ChatGPT's OAuth flow, approved with the panel's key (the owner's Touch ID in the real panel)
  const reg = (await http(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: ['http://127.0.0.1:1/cb'] }) })).json();
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = (await http(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://127.0.0.1:1/cb', code_challenge: challenge, code_challenge_method: 'S256', state: 's', resource: `${FIXED}/mcp` }))).body;
  const wait = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pend = await until(() => (st().pending || []).find(p => p.clientId === reg.client_id), 20_000);
  signControl({ approvals: { [pend.requestId]: { decision: 'approve', scopes: ['read'], at: Date.now() } } });
  const loc = new URL(await until(async () => (await http(base + wait)).json().location, 20_000));
  const tok = (await http(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), code_verifier: verifier, redirect_uri: 'http://127.0.0.1:1/cb', client_id: reg.client_id, client_secret: reg.client_secret, resource: `${FIXED}/mcp` }) })).json();
  return { reg, tok };
}
const mcp = (base, token, body, sid) => http(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...(sid ? { 'mcp-session-id': sid } : {}) }, body: JSON.stringify(body) });
const init = (base, token) => mcp(base, token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'chatgpt-stand-in', version: '1' } } });
const refresh = (base, c, rt) => http(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: c.reg.client_id, client_secret: c.reg.client_secret }) });

const wbLine = (line, pid) => line.includes(`tavlen: sha ${WBSHA.slice(0, 12)} pid ${pid}`);
// The owner switches Remote on again (after a STOP the update left it off): the stand-in panel cannot be switched while it runs,
// so it is opened again with --start-remote (a fresh key, as every panel start makes)
const remoteOn = async () => {
  const p = lastStart().pid;
  if (p && alive(p)) { process.kill(p, 'SIGTERM'); await until(() => !alive(p), 20_000); }
  execFileSync(ENV.CMCP_OPEN, ['-g', '-a', INSTALLED, '--args', '--start-remote'], { env: ENV });
  return until(async () => { const h = await gwNow(); return h?.remoteEnabled === true ? h : null; }, 120_000);
};
const STOPLINE = 'OPDATERING STOP: STOP trykket under opdateringen: Remote forbliver slukket, godkend forbindelserne igen - ';
// integration del 4 (21/11): update.sh counts the approved connections in the gateway's status.json (its 400-ms tick). A connection
// approved a moment before the update is in tokens.json at once, but in status.json only at the next tick. S1 and S2 approve right
// after the panel started and update at once; S1 read 0 on the integration (7c44e97 and 74406ac) and 1 on B10 alone (e81da1f).
// Not proven why the tick is late there (one candidate: B11's attention round runs `claude agents --json` synchronously at +1 s);
// the DIAG lines give the wait. A barrier, not a pause: the update starts when status.json lists the connection (at most 30 s;
// a gateway that never lists it fails the setup).
const listed = async (c) => { const t0 = Date.now(); const ok = c?.reg?.client_id ? await until(() => (st().clients || []).some(x => x.clientId === c.reg.client_id), 30_000, 50) : null; return { ok: !!ok, ms: Date.now() - t0 }; };
const storeGone = () => !existsSync(join(RD, 'tokens.json')) && !existsSync(join(RD, 'clients.json'));
const stopsLog = () => (existsSync(join(FP, 'starts.log')) ? readFileSync(join(FP, 'starts.log'), 'utf8') : '');
let code = 1;
try {
  // ---------- «today»: panel A with Remote on, a ChatGPT connection, the whiteboard ----------
  const wbSt = await until(() => readJ(join(WB, 'status.json')), 20_000);
  const WBPID = wbSt?.pid;
  check('setup: the stand-in whiteboard answers /healthz', !!WBPID && (await hz(wbSt.port))?.pid === WBPID, JSON.stringify(wbSt));
  execFileSync(ENV.CMCP_OPEN, ['-g', '-a', INSTALLED, '--args', '--start-remote'], { env: ENV });
  const g0 = await until(async () => { const h = await gwNow(); return h?.remoteEnabled === true ? h : null; }, 120_000);
  check('setup: panel A runs its gateway, /healthz says commit A with Remote on', g0?.commit === A, JSON.stringify(g0));
  if (!g0) throw new Error('no gateway - nothing more to measure');
  const P0 = lastStart().pid;
  const conn = await connect(`http://127.0.0.1:${g0.port}`);
  const i0 = await init(`http://127.0.0.1:${g0.port}`, conn.tok.access_token);
  const sid0 = i0.headers.get('mcp-session-id');
  check('setup: an approved ChatGPT login opens an MCP session', /^cmcpa_/.test(conn.tok.access_token || '') && i0.status === 200 && !!sid0, `${i0.status} ${i0.body.slice(0, 200)}`);

  // ---------- U1 a good update ----------
  writeReceipt(B);
  const nU1 = starts().length, e1 = epoch();
  const u1 = await update(B);
  const g1 = await gwNow();
  check('U1 a good update A -> B: exit 0, and the live folder and the panel in Applications are on B', u1.code === 0 && git('rev-parse', 'HEAD') === B && installedMarker() === 'B', `exit ${u1.code} · ${u1.line}\n${u1.out.slice(-1500)}`);
  check('U1 ...a NEW gateway answers /healthz with commit B and Remote on', g1?.commit === B && g1?.remoteEnabled === true && g1.pid !== g0.pid, JSON.stringify(g1));
  check('U1 ...the panel was restarted: the old one is gone, panel B runs, started with --start-remote', !alive(P0) && lastStart().marker === 'B' && lastStart().remote === '1' && alive(lastStart().pid), JSON.stringify(lastStart()));
  check('U1 ...one line «OPDATERING OK» names B and A', u1.nLines === 1 && u1.line.startsWith('OPDATERING OK:') && u1.line.includes(B.slice(0, 12)) && u1.line.includes(A.slice(0, 12)), u1.line);
  check('U1 ...no connection lost, so nothing is put back (L3): one panel start, and the line says nothing about it', starts().length === nU1 + 1 && !/lagt tilbage|MISTET|STOP-tælleren/.test(u1.line), `${nU1} -> ${starts().length} · ${u1.line}`);
  check('U1 ...measured: the STOP counter went one step up - the old gateway\'s own close («EOF/SIGTERM is revocation too»)', epoch() === e1 + 1, `${e1} -> ${epoch()}`);

  // ---------- U2 the connection survives ----------
  const base1 = `http://127.0.0.1:${g1?.port}`;
  const old = await mcp(base1, conn.tok.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, sid0);
  const i1 = await init(base1, conn.tok.access_token);
  const sid1 = i1.headers.get('mcp-session-id');
  const tl = sid1 ? await mcp(base1, conn.tok.access_token, { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }, sid1) : null;
  check('U2 the token from before the update opens a new MCP session on the new gateway, and tools/list answers', i1.status === 200 && !!sid1 && tl?.status === 200 && /"tools"/.test(tl?.body || ''), `${i1.status} ${tl?.status} ${(tl?.body || i1.body).slice(0, 200)}`);
  check('U2 ...the old session id is «Session not found» (404) - the client starts a new session with the same login', old.status === 404 && /Session not found/.test(old.body), `${old.status} ${old.body.slice(0, 200)}`);
  const r1 = await refresh(base1, conn, conn.tok.refresh_token);
  const rt1 = r1.status === 200 ? r1.json() : null;
  check('U2 ...the refresh token from before the update still gives a new token', !!rt1 && /^cmcpa_/.test(rt1.access_token || ''), `${r1.status} ${r1.body.slice(0, 200)}`);
  check('U2 ...the line says the approved connections: 1 before, 1 after', u1.line.includes('godkendte forbindelser: 1 før, 1 efter') && !/MISTET/.test(u1.line), u1.line);

  // ---------- U3 a version whose gateway dies at start ----------
  writeReceipt(D1);
  const pB = lastStart().pid;
  const u3 = await update(D1);
  const g3 = await gwNow();
  check('U3 a version whose gateway dies at start: exit 1, and the live folder and the panel in Applications are back on B', u3.code === 1 && git('rev-parse', 'HEAD') === B && installedMarker() === 'B', `exit ${u3.code} · ${u3.line}\n${u3.out.slice(-2000)}`);
  check('U3 ...D1\'s panel ran and found no gateway (it died at start)', starts().some(l => /marker=D1 remote=1/.test(l)) && !alive(pB), starts().slice(-3).join(' | '));
  check('U3 ...after the rollback a new gateway answers /healthz with commit B and Remote on', g3?.commit === B && g3?.remoteEnabled === true && g3.pid !== g1?.pid && lastStart().marker === 'B', JSON.stringify(g3));
  check('U3 ...one line «OPDATERING RULLET TILBAGE» names D1 and B', u3.nLines === 1 && u3.line.startsWith('OPDATERING RULLET TILBAGE:') && u3.line.includes(D1.slice(0, 12)) && u3.line.includes(`svarer ${B.slice(0, 12)} igen`), u3.line);

  // ---------- U4 a version whose /healthz says another commit ----------
  writeReceipt(D2);
  const u4 = await update(D2);
  const g4 = await gwNow();
  check('U4 a version whose /healthz says another commit: exit 1, back on B (live folder, panel)', u4.code === 1 && git('rev-parse', 'HEAD') === B && installedMarker() === 'B', `exit ${u4.code} · ${u4.line}\n${u4.out.slice(-2000)}`);
  check('U4 ...after the rollback a new gateway answers /healthz with commit B and Remote on', g4?.commit === B && g4?.remoteEnabled === true && g4.pid !== g3?.pid, JSON.stringify(g4));
  check('U4 ...the line names the commit the bad version said, and B', u4.nLines === 1 && u4.line.startsWith('OPDATERING RULLET TILBAGE:') && u4.line.includes(`svarer commit ${WRONG.slice(0, 12)}, ikke ${D2.slice(0, 12)}`) && u4.line.includes(`svarer ${B.slice(0, 12)} igen`), u4.line);

  // ---------- U5 the connection after both rollbacks ----------
  const base4 = `http://127.0.0.1:${g4?.port}`;
  const i4 = await init(base4, rt1?.access_token || 'none');
  const r4 = rt1 ? await refresh(base4, conn, rt1.refresh_token) : { status: 0, body: 'no token' };
  check('U5 after two restarts and two rollbacks the login still opens a session, and its refresh token still works', i4.status === 200 && r4.status === 200 && u4.line.includes('godkendte forbindelser: 1 før, 1 efter'), `${i4.status} ${r4.status} ${u4.line}`);
  const rt4 = r4.status === 200 ? r4.json() : null;

  // ---------- U6 a deploy that fails after the switch ----------
  writeReceipt(Q);
  // the gateway answers within 15 s (one /healthz call can time out under load: 21/11 a forerunner read null once, while
  // update.sh's own reading and U7's said the same gateway)
  const gBefore6 = await until(gwNow, 15_000), nStarts6 = starts().length;
  const u6 = await update(Q);
  const g6 = await until(gwNow, 15_000);
  check('U6 a deploy that fails after the switch: exit 1, rolled back to B (live folder, panel in Applications)', u6.code === 1 && git('rev-parse', 'HEAD') === B && installedMarker() === 'B', `exit ${u6.code} · ${u6.line}\n${u6.out.slice(-1500)}`);
  check('U6 ...nothing was restarted: the same gateway answers commit B, and no panel was started', g6?.pid === gBefore6?.pid && g6?.commit === B && starts().length === nStarts6, `${gBefore6?.pid} -> ${g6?.pid} · starts ${nStarts6} -> ${starts().length}`);
  check('U6 ...one line «OPDATERING RULLET TILBAGE» says nothing was restarted', u6.nLines === 1 && u6.line.startsWith('OPDATERING RULLET TILBAGE:') && /intet var genstartet/.test(u6.line) && u6.line.includes(Q.slice(0, 12)), u6.line);

  // ---------- U7 no staging receipt ----------
  rmSync(RECEIPTS, { recursive: true, force: true });
  const gBefore7 = await until(gwNow, 15_000), nStarts7 = starts().length;
  const u7 = await update(C);
  const g7 = await until(gwNow, 15_000);
  check('U7 no staging receipt: exit 2, the live folder still on B, the same gateway, no panel started', u7.code === 2 && git('rev-parse', 'HEAD') === B && g7?.pid === gBefore7?.pid && starts().length === nStarts7 && installedMarker() === 'B', `exit ${u7.code} · ${u7.line}`);
  check('U7 ...one line «OPDATERING STOP» says it was refused before the switch', u7.nLines === 1 && u7.line.startsWith('OPDATERING STOP:') && /afvist før skiftet/.test(u7.line), u7.line);

  // ---------- L1 the test gateway deletes the login store at the restart: the line puts it back ----------
  writeReceipt(WL1);
  writeFileSync(join(FP, 'wipe-once'), '');
  const nL1 = starts().length;
  const l1 = await update(WL1);
  const gl1 = await gwNow(), baseL1 = `http://127.0.0.1:${gl1?.port}`;
  check('L1 the test gateway deletes the store at the restart: exit 0, the line says it was put back, and the count is the same (1 before, 1 after)',
    l1.code === 0 && l1.nLines === 1 && !existsSync(join(FP, 'wipe-once')) && l1.line.includes('godkendte forbindelser: 1 før, 0 efter genstarten - lageret fra før er lagt tilbage, og efter en genstart mere: 1 ·') && !/MISTET/.test(l1.line) && nClients() === 1,
    `exit ${l1.code} · clients ${nClients()} · ${l1.line}\n${l1.out.slice(-1500)}`);
  check('L1 ...one more restart for the put-back (two panel starts, both with --start-remote), and a new gateway answers L1 with Remote on',
    starts().length === nL1 + 2 && starts().slice(-2).every(l => / marker=L1 remote=1/.test(l)) && gl1?.commit === WL1 && gl1?.remoteEnabled === true, starts().slice(-3).join(' | '));
  const il1 = rt4 ? await init(baseL1, rt4.access_token) : { status: 0, body: 'no token' };
  const rl1 = rt4 ? await refresh(baseL1, conn, rt4.refresh_token) : { status: 0, body: 'no token' };
  check('L1 ...the login from before works again: its token opens a new MCP session, and its refresh token gives a new one', il1.status === 200 && rl1.status === 200, `${il1.status} ${rl1.status}${rl1.status === 200 ? '' : ' ' + rl1.body.slice(0, 200)}`);
  check('L1 ...no token and no sealed store text in the output, and the copy is gone with the update (no cmcp-update-* folder left)',
    !/cmcp[ar]_|"iv":|"tag":/.test(l1.out) && !readdirSync(join(BASE, 'tmp')).some(n => n.startsWith('cmcp-update-')), readdirSync(join(BASE, 'tmp')).filter(n => n.startsWith('cmcp-update-')).join(' '));

  // ---------- L2 the STOP counter rises during the update: nothing is put back, and Remote does not stay on ----------
  writeReceipt(WL2);
  writeFileSync(join(FP, 'stop-once'), '');
  const nL2 = starts().length, eL2 = epoch();
  const l2 = await update(WL2);
  await sleep(3000);   // a gateway would have started by now
  const l2starts = starts().slice(nL2);
  check('L2 the STOP counter rises during the update (an Emergency STOP in the new panel as it starts): exit 2, nothing put back, and the gateway that answered with Remote on is stopped - the panel opened again WITHOUT --start-remote, no gateway',
    l2.code === 2 && !existsSync(join(FP, 'stop-once')) && l2starts.length === 2 && / marker=L2 remote=1/.test(l2starts[0]) && / marker=L2 remote=0/.test(l2starts[1]) && alive(lastStart().pid) && !(await gwNow()) && storeGone(),
    `exit ${l2.code} · starts ${l2starts.join(' | ')} · store gone ${storeGone()} · ${l2.line}\n${l2.out.slice(-1500)}`);
  check('L2 ...one line: the STOP text, the counter (2 steps: 1 the update\'s own), and the commit the gateway answered before the STOP was seen',
    l2.nLines === 1 && l2.line.startsWith(`${STOPLINE}STOP-tælleren steg fra ${eL2} til ${eL2 + 2} (heraf 1 fra opdateringens egne genstarter) - live-mappen og panelet i Programmer er på ${WL2.slice(0, 12)}; gatewayen svarede ${WL2.slice(0, 12)} med Remote tændt, før STOP'et blev set ·`) && wbLine(l2.line, WBPID),
    l2.line);

  // ---------- L4 a STOP just before the old gateway's own close: the counter shows one step, but the store is gone ----------
  const gOn4 = await remoteOn();   // the owner switches Remote on again after the STOP, and approves a connection again
  const conn2 = await connect(`http://127.0.0.1:${gOn4?.port}`);
  writeReceipt(WL3);
  const l4a = await update(WL3);   // L3's gateway runs now (its SIGTERM hook does nothing without the marker)
  check('L4 setup: a new approved connection, and a plain update to L3 keeps it (1 before, 1 after)', !!conn2.tok?.access_token && l4a.code === 0 && l4a.line.includes('godkendte forbindelser: 1 før, 1 efter ·'), `exit ${l4a.code} · ${l4a.line}`);
  writeReceipt(WL4);
  writeFileSync(join(FP, 'stop-on-term'), '');
  const nL4 = starts().length, eL4 = epoch();
  const l4 = await update(WL4);
  await sleep(3000);   // a gateway would have started by now
  check('L4 a STOP just before the old gateway\'s own close: the counter went only ONE step (what the update counts as its own), but the store was gone - nothing put back, and the panel opened once, WITHOUT --start-remote, no gateway',
    l4.code === 2 && !existsSync(join(FP, 'stop-on-term')) && epoch() === eL4 + 1 && starts().length === nL4 + 1 && lastStart().marker === 'L4' && lastStart().remote === '0' && !(await gwNow()) && storeGone(),
    `exit ${l4.code} · counter ${eL4} -> ${epoch()} · starts ${starts().slice(nL4).join(' | ')} · store gone ${storeGone()} · ${l4.line}\n${l4.out.slice(-1200)}`);
  check('L4 ...one line: the STOP text, the store deleted before the gateway was gone, and the commit «ikke målt (Remote slukket efter STOP)»',
    l4.nLines === 1 && l4.line.startsWith(`${STOPLINE}login-lageret (`) && /var slettet, da gatewayen var lukket - det gør kun et nødstop/.test(l4.line) && l4.line.includes(`live-mappen og panelet i Programmer er på ${WL4.slice(0, 12)}; gatewayens commit: ikke målt (Remote slukket efter STOP) ·`) && wbLine(l4.line, WBPID),
    l4.line);

  // ---------- S1 a STOP while the deploy runs: the restart opens the panel WITHOUT --start-remote ----------
  const gS1 = await remoteOn();
  const conn3 = gS1 ? await connect(`http://127.0.0.1:${gS1.port}`) : null;
  const l3 = await listed(conn3);
  console.log(`DIAG S1 status.json listed the new connection after ${l3.ms} ms (ok ${l3.ok})`);
  writeReceipt(WS1);
  writeFileSync(join(FP, 'stop-at-build'), '');
  const pS1 = lastStart().pid, nS1 = starts().length, eS1 = epoch();
  const s1 = await update(WS1);
  await sleep(3000);   // a gateway would have started by now
  check('S1 setup: Remote on with an approved connection (listed in status.json before the update), and STOP was pressed in the running panel while the deploy ran',
    !!conn3?.tok?.access_token && l3.ok && !existsSync(join(FP, 'stop-at-build')) && stopsLog().includes(`pid=${pS1} emergency STOP (press-stop)`), stopsLog().split('\n').slice(-4).join(' | '));
  check('S1 a STOP during the deploy: exit 2, and the live folder and the panel in Applications are on S1 (no rollback)',
    s1.code === 2 && git('rev-parse', 'HEAD') === WS1 && installedMarker() === 'S1', `exit ${s1.code} · ${s1.line}\n${s1.out.slice(-1500)}`);
  check('S1 ...the restart opened the panel once, WITHOUT --start-remote - Remote never came on again: no gateway runs, nothing was put back',
    starts().length === nS1 + 1 && lastStart().marker === 'S1' && lastStart().remote === '0' && !alive(pS1) && alive(lastStart().pid) && !(await gwNow()) && storeGone(),
    `starts ${starts().slice(nS1).join(' | ')} · store gone ${storeGone()}`);
  check('S1 ...one line: «STOP trykket under opdateringen: Remote forbliver slukket, godkend forbindelserne igen», the counter, S1, and «ikke målt (Remote slukket efter STOP)»',
    s1.nLines === 1 && s1.line.startsWith(`${STOPLINE}STOP-tælleren steg fra ${eS1} til ${eS1 + 1} (heraf 0 fra opdateringens egne genstarter) - live-mappen og panelet i Programmer er på ${WS1.slice(0, 12)}; gatewayens commit: ikke målt (Remote slukket efter STOP) · godkendte forbindelser før opdateringen: 1 ·`) && wbLine(s1.line, WBPID),
    s1.line);

  // ---------- S2 a STOP in the new version's panel, before its rollback: the rollback's restart opens the panel WITHOUT --start-remote ----------
  const gS2 = await remoteOn();
  const conn4 = gS2 ? await connect(`http://127.0.0.1:${gS2.port}`) : null;
  const l4s = await listed(conn4);
  console.log(`DIAG S2 status.json listed the new connection after ${l4s.ms} ms (ok ${l4s.ok})`);
  writeReceipt(WS2);
  writeFileSync(join(FP, 'stop-after-start'), '');
  const nS2 = starts().length, eS2 = epoch();
  const s2 = await update(WS2, { CMCP_UPDATE_WAIT_S: '20' });
  await sleep(3000);   // a gateway would have started by now
  const s2starts = starts().slice(nS2);
  check('S2 setup: Remote on with an approved connection (listed in status.json before the update), and STOP was pressed in the new version\'s panel (its gateway died at start)',
    !!conn4?.tok?.access_token && l4s.ok && !existsSync(join(FP, 'stop-after-start')) && /emergency STOP \(stop-after-start\)/.test(stopsLog()), stopsLog().split('\n').slice(-5).join(' | '));
  check('S2 a STOP before the rollback: exit 2, rolled back - the live folder and the panel in Applications are on S1 again',
    s2.code === 2 && git('rev-parse', 'HEAD') === WS1 && installedMarker() === 'S1', `exit ${s2.code} · ${s2.line}\n${s2.out.slice(-2000)}`);
  check('S2 ...the rollback\'s restart opened the panel WITHOUT --start-remote - after the STOP Remote never came on again: no gateway runs, nothing was put back',
    s2starts.length === 2 && / marker=S2 remote=1/.test(s2starts[0]) && / marker=S1 remote=0/.test(s2starts[1]) && alive(lastStart().pid) && !(await gwNow()) && storeGone(),
    `starts ${s2starts.join(' | ')} · store gone ${storeGone()}`);
  check('S2 ...one line: the STOP text, the counter (2 steps: 1 the update\'s own), S2 rolled back to S1, and «ikke målt (Remote slukket efter STOP)»',
    s2.nLines === 1 && s2.line.startsWith(`${STOPLINE}STOP-tælleren steg fra ${eS2} til ${eS2 + 2} (heraf 1 fra opdateringens egne genstarter) - ${WS2.slice(0, 12)} svarede ikke rigtigt (`) && s2.line.includes(`rullet tilbage til ${WS1.slice(0, 12)}; gatewayens commit: ikke målt (Remote slukket efter STOP) ·`) && wbLine(s2.line, WBPID),
    s2.line);

  // ---------- U8 Remote off before the update ----------
  const pB8 = lastStart().pid, g8 = await gwNow();
  if (g8) {   // the gateway goes, the panel stays: Remote is off (as when the owner switches it off). After S2 it is off already
    process.kill(g8.pid, 'SIGTERM');
    await until(() => !alive(g8.pid), 60_000);
  }
  writeReceipt(C);
  const u8 = await update(C);
  await sleep(4000);   // a gateway would have started by now
  check('U8 Remote off before: exit 3, the live folder and the panel in Applications on C', u8.code === 3 && git('rev-parse', 'HEAD') === C && installedMarker() === 'C', `exit ${u8.code} · ${u8.line}\n${u8.out.slice(-1200)}`);
  check('U8 ...the panel was restarted WITHOUT --start-remote, and no gateway runs', !alive(pB8) && lastStart().marker === 'C' && lastStart().remote === '0' && !(await gwNow()), JSON.stringify(lastStart()));
  check('U8 ...one line says it is not measured, and «slå Remote til i panelet»', u8.nLines === 1 && u8.line.startsWith('OPDATERET, IKKE MÅLT:') && /slå Remote til i panelet/.test(u8.line), u8.line);

  // ---------- U9 the whiteboard ----------
  const wbEnd = await hz(readJ(join(WB, 'status.json'))?.port);
  check('U9 the whiteboard was never restarted: the same pid answers /healthz at the end', alive(WBPID) && wbEnd?.pid === WBPID, JSON.stringify(wbEnd));
  check('U9 ...every outcome line names it (sha and the same pid)', [u1, u3, u4, u6, l1, l2, l4, s1, s2, u8].every(u => wbLine(u.line, WBPID)), [u1, u3, u4, u6, l1, l2, l4, s1, s2, u8].map(u => u.line.split('tavlen:')[1]).join(' | '));

  // ---------- U10 (#1200) the whiteboard is installed separately: «not installed» instead of «svarer ikke» ----------
  // Each run is an update that deploy-local.sh refuses BEFORE the switch (no receipt for it): nothing changes, nothing restarts,
  // and the «før» line says what update.sh read about the whiteboard.
  const NORECEIPT = git('rev-parse', 'HEAD~1');
  rmSync(join(RECEIPTS, `${NORECEIPT}.json`), { force: true });
  const before = (u) => (u.out.split('\n').find(l => l.startsWith('  før: ')) || '').split('tavlen: ')[1] || '';
  const NOTINST = JSON.stringify({ v: 1, pid: 1, at: Date.now(), state: 'not-installed', code: 'no-release', reason: 'no release' });
  writeFileSync(join(WB, 'starter.json'), NOTINST);
  const u10a = await update(NORECEIPT);
  check('U10 a whiteboard that ANSWERS is named with its sha and pid, whatever an older «not-installed» record says',
    u10a.code === 2 && before(u10a) === `sha ${WBSHA.slice(0, 12)} pid ${WBPID}` && /blev afvist før skiftet/.test(u10a.line), `${before(u10a)} · ${u10a.line}`);
  wbProc.kill('SIGTERM'); await until(() => !alive(WBPID), 10_000);
  const u10b = await update(NORECEIPT);
  check('U10 nothing answers and the starter recorded «not-installed»: the line says «tavlen: ikke installeret» (this test runs with Danish; English: «not installed») - not «svarer ikke»', u10b.code === 2 && before(u10b) === 'ikke installeret', `${before(u10b)} · ${u10b.line}`);
  writeFileSync(join(WB, 'starter.json'), JSON.stringify({ v: 1, pid: 1, at: Date.now(), state: 'release', sha: WBSHA, rel: '/x' }));
  const u10c = await update(NORECEIPT);
  rmSync(join(WB, 'starter.json'));
  const u10d = await update(NORECEIPT);
  check('U10 ...a release that was started and does not answer, and no record at all: «svarer ikke», as before', before(u10c) === 'svarer ikke' && before(u10d) === 'svarer ikke' && u10c.code === 2 && u10d.code === 2, `${before(u10c)} | ${before(u10d)}`);
  check('U10 ...and none of the four refused runs changed or restarted anything: the live folder and the panel are where U8 left them', git('rev-parse', 'HEAD') === C && installedMarker() === 'C' && lastStart().marker === 'C', JSON.stringify(lastStart()));
  code = 0;
} catch (e) {
  check('the test ran to the end', false, e.stack);
} finally {
  // everything this test started: the stand-in panels (from starts.log), the gateway status.json names, the whiteboard
  for (const l of starts()) { const p = Number((l.match(/pid=(\d+)/) || [])[1]); if (p && alive(p)) try { process.kill(p, 'SIGTERM'); } catch { /* gone */ } }
  const s = st(); if (s.pid && alive(s.pid) && s.panelPid && starts().some(l => l.includes(`pid=${s.panelPid} `))) try { process.kill(s.pid, 'SIGTERM'); } catch { /* gone */ }
  try { wbProc.kill('SIGTERM'); } catch { /* gone */ }
  await sleep(3000);
  check('U0 the real panel (if it runs) is the same process at the end - never signalled', realPanel() === REAL0, `${REAL0} -> ${realPanel()}`);
  check('U0 nothing this test started is left running', starts().every(l => !alive(Number((l.match(/pid=(\d+)/) || [])[1]))) && !alive(wbProc.pid), starts().join(' | '));
}
ryd();   // the net under the gentle cleanup above (house rule 8): anything still carrying the sandbox path goes before the folder does
console.log(`\n${checks - fails.length}/${checks} ${fails.length ? 'RED' : 'GREEN'} (sandbox ${BASE}; the sweep had ${rydKilled} left to stop)`);
if (!fails.length) rmSync(BASE, { recursive: true, force: true });
process.exit(fails.length ? 1 : code);
