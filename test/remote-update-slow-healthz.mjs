// 7/12-2026 · update.sh decides whether Remote was on before the update by asking the gateway's /healthz (3 s at most). The live
// gateway it replaces stalls: measured that night, its status.json heartbeat had gaps up to 24 s, and 34 of 59 s were older than
// 6 s. One question could read Remote as off while it was on, and the update then left it off after the jump (the owner's main
// complaint). Now a gateway that runs (status.json names it, alive, the same start time, node) and does not answer is asked again
// until 90 s have passed (each question waits up to 3 s, then 1 s; under load a turn takes 4-10 s - the review of 7/12 measured 4
// questions in 38.4 s with the 30 s window this began with, and the live gateway's longest gap under memory pressure was 32 s); one
// that still has not answered stops the update before anything is done, and the line names the way through. What «on» means is
// unchanged: the gateway answers /healthz as itself with remoteEnabled true - status.json alone never makes it on, because it is the
// gateway's own last word and lags the owner's switch (the panel writes «off» to control.json, then stops the gateway; a stalled
// gateway still lives with its old status.json saying on). Guessing on could switch remote access on that the owner switched off;
// guessing off leaves it off after the update; before the deploy nothing has changed yet, so stopping costs one more try.
//
//   node test/remote-update-slow-healthz.mjs
//
// Sandbox only: the REAL update.sh (CMCP_UPDATE_SCRIPT points the test at a copy: the mutants) runs against a throw-away live folder
// whose deploy-local.sh is a stand-in that notes the call and refuses (exit 1, nothing changed) - so every run ends right after the
// «before» line, before any restart. A stand-in gateway (node, its own child of this test) listens on 127.0.0.1 on a port the
// system picks (never 47321/47322/47396/47397) and answers /healthz as the test says; status.json names it as the real gateway
// writes it (pid, processStart from ps, port). The stand-in for `open` notes a call; nothing is opened, started or stopped.
//   W1 a gateway that answers /healthz only 40 s after the first question (stalled longer than the 32 s measured, and longer than
//      the first window of 30 s), while its status.json says remoteEnabled false: Remote counts as on
//   W2 a gateway that runs and never answers, while status.json says Remote on: STOP before anything is done (exit 2) - the
//      stand-in deploy-local.sh is not called, nothing is opened, the live folder is on its commit; it was asked for the whole
//      90 s (no CMCP_UPDATE_ASK_S: the window the owner gets), and the line names the way through
//   W3 really off stays off, and without waiting: status.json names a pid that is gone (no question is asked at all), and a
//      gateway that answers at once with remoteEnabled false (asked once)
//   W4 a gateway that answers at once with Remote on: on, asked once - as before
//   W5 a gateway that is closing (review 7/12, S2): status.json as gateway.js shutdown leaves it (remoteEnabled false,
//      shuttingDownAt), the port closed at once, the process alive on (its cleanup can take up to 30 s): off at once, as before
//   W6 a gateway that dies 12 s into the wait (review 7/12, N4: the pid is read anew each round): off once it is gone
//   W7 the same STOP as W2 in Danish, word for word (with CMCP_UPDATE_ASK_S=5: the text says 5 s, and at most 3 questions are asked)
//
// update.sh runs asynchronously (spawn, not spawnSync), so this test's event loop runs while it waits and reaps a stand-in that
// ends by itself (W6) at once. (update.sh itself would read a zombie as gone - its ps comm is <defunct>, not node - but a group
// left holding only zombies makes the mutant runner's killpg fail with EPERM.)
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = process.env.CMCP_UPDATE_SCRIPT || join(ROOT, 'mcp-server', 'remote', 'update.sh');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'upd-hz-')));
const live0 = [join(homedir(), 'computer-mcp-remote'), join(homedir(), '.local', 'state'), join(homedir(), '.local', 'share', 'warroom'), '/Applications'];
if (BASE.length < 24 || live0.some(l => BASE === l || BASE.startsWith(l + '/') || l.startsWith(BASE + '/'))) { console.error('pre-flight: not isolated - aborting'); process.exit(2); }

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 700) : ''}`); if (!c) fails.push(l); };
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// ---------- the stand-in gateways: this test's own children, stopped on every way out ----------
// end(): each stand-in is stopped AND reaped before the test goes on. Seen 7/12 02.05: stopped without waiting, they stayed zombies
// in the test's process group (the event loop never ran to reap them), and the mutant runner's killpg of that group failed with
// EPERM - measured the same night: on macOS, killpg of a group that holds only zombies is EPERM, not ESRCH.
// On a signal or an early exit there is no time to wait: SIGKILL only.
const kids = new Set();
const killKids = () => { for (const c of kids) { try { process.kill(c.pid, 'SIGKILL'); } catch { /* gone */ } } kids.clear(); };
const end = async () => { const all = [...kids]; kids.clear(); for (const c of all) { if (c.exitCode === null && c.signalCode === null) { const gone = once(c, 'exit'); try { c.kill('SIGKILL'); } catch { /* gone */ } await gone; } } };
process.on('exit', killKids);
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, () => { killKids(); process.exit(code); });
const COMMIT = 'c0ffee'.repeat(6) + 'c0ff';   // 40 hex, what the stand-in's /healthz says
const GW = join(BASE, 'gateway-stand-in.mjs');
writeFileSync(GW, `// test/remote-update-slow-healthz.mjs: a stand-in gateway. <mode> <dir>: on | off | late (held until 40 s after the first
// question) | never | dies (as never, and ends 12 s after the first question) | closing (closes its port at once and lives on). Each question is a line in <dir>/asked.log; the port goes to <dir>/port.
import { createServer } from 'node:http';
import { writeFileSync, appendFileSync } from 'node:fs';
const [mode, dir] = process.argv.slice(2);
let first = 0;
const answer = (res, on) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, pid: process.pid, remoteEnabled: on, commit: ${JSON.stringify(COMMIT)} }));
const srv = createServer((req, res) => {
  if (req.url !== '/healthz') return res.writeHead(404).end();
  const now = Date.now(); if (!first) first = now;
  appendFileSync(dir + '/asked.log', (now - first) + '\\n');
  if (mode === 'on') return answer(res, true);
  if (mode === 'off') return answer(res, false);
  if (mode === 'late') return setTimeout(() => { if (!res.destroyed) answer(res, true); }, Math.max(0, first + 40_000 - now));
  if (mode === 'dies' && now === first) setTimeout(() => process.exit(0), 12_000);
  // never, dies: the question stays open until the asker gives up
});
srv.listen(0, '127.0.0.1', () => { writeFileSync(dir + '/port', String(srv.address().port)); if (mode === 'closing') srv.close(); });
setInterval(() => {}, 1 << 30);
`);
let nGw = 0;   // a folder of its own for each stand-in: a port file left by an earlier one must never be read
const startGateway = (mode) => {
  const dir = join(BASE, `gw-${++nGw}-${mode}`); mkdirSync(dir);
  const c = spawn(process.execPath, [GW, mode, dir], { stdio: 'ignore' }); kids.add(c);
  for (let i = 0; i < 300 && !existsSync(join(dir, 'port')); i++) nap(100);
  const port = Number(readFileSync(join(dir, 'port'), 'utf8'));
  const processStart = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(c.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }).trim();
  return { c, pid: c.pid, port, processStart, asked: () => { try { return readFileSync(join(dir, 'asked.log'), 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } } };
};

// ---------- the throw-away live folder, its stand-in deploy-local.sh, the state folders ----------
const LIVE = join(BASE, 'live'), STATE = join(BASE, 'state'), RD = join(STATE, 'remote'), APPS = join(BASE, 'Applications'), HOME = join(BASE, 'home'), TMP = join(BASE, 'tmp');
const DEPLOYED = join(BASE, 'deploy-called.log'), OPENED = join(BASE, 'opened.log'), OPEN = join(BASE, 'open-stand-in.sh');
for (const d of [join(LIVE, 'mcp-server', 'remote'), RD, APPS, HOME, TMP]) mkdirSync(d, { recursive: true });
writeFileSync(OPEN, `#!/bin/bash\necho "$*" >> ${JSON.stringify(OPENED)}\n`); chmodSync(OPEN, 0o755);
writeFileSync(join(LIVE, 'mcp-server', 'remote', 'deploy-local.sh'), `#!/bin/bash
# A stand-in for deploy-local.sh (test/remote-update-slow-healthz.mjs): it notes the call and refuses - nothing changed.
echo "$*" >> ${JSON.stringify(DEPLOYED)}; echo "stand-in: refused, nothing changed" >&2; exit 1
`);
const GENV = { HOME, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (...a) => execFileSync('git', ['-C', LIVE, ...a], { encoding: 'utf8', env: { PATH: process.env.PATH, ...GENV } }).trim();
execFileSync('git', ['init', '-q', LIVE], { env: { PATH: process.env.PATH, ...GENV } });
writeFileSync(join(LIVE, 'a.txt'), 'one\n'); git('add', '-A'); git('commit', '-qm', 'A'); const A = git('rev-parse', 'HEAD');
writeFileSync(join(LIVE, 'a.txt'), 'two\n'); git('add', '-A'); git('commit', '-qm', 'B'); const B = git('rev-parse', 'HEAD');
git('checkout', '-q', '--detach', A);
const ENVU = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME, TMPDIR: TMP + '/', LANG: 'en_US.UTF-8', ...GENV, CMCP_LANGUAGE: 'en',
  CMCP_LIVE: LIVE, CMCP_STATE_ROOT: STATE, CMCP_REMOTE_DIR: RD, CMCP_APPS_DIR: APPS, CMCP_STAGING_RECEIPTS: join(STATE, 'staging'),
  CMCP_WHITEBOARD_DIR: join(STATE, 'whiteboard'), CMCP_OPEN: OPEN, CMCP_UPDATE_WAIT_S: '1' };
if (Object.entries(ENVU).some(([k, v]) => k.startsWith('CMCP_') && v.startsWith('/') && !v.startsWith(BASE + '/'))) { console.error('pre-flight: update.sh would get a folder outside the sandbox - aborting'); process.exit(2); }

// status.json as the gateway writes it; one update.sh run: exit code, output, seconds, whether the deploy and `open` were called
const status = (s) => writeFileSync(join(RD, 'status.json'), JSON.stringify({ remoteEnabled: true, clients: [], ...s }));
const update = async (more = {}, limitMs = 300_000) => {
  rmSync(DEPLOYED, { force: true }); rmSync(OPENED, { force: true });
  const t0 = Date.now();
  const u = spawn('/bin/bash', [SCRIPT, B], { env: { ...ENVU, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  u.stdout.setEncoding('utf8').on('data', (d) => { out += d; }); u.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
  const limit = setTimeout(() => u.kill('SIGKILL'), limitMs);
  const [code] = await once(u, 'close'); clearTimeout(limit);
  return { code, out, err, s: (Date.now() - t0) / 1000, deployed: existsSync(DEPLOYED), opened: existsSync(OPENED) };
};
const C12 = COMMIT.slice(0, 12), b12 = B.slice(0, 12);
const refused = `\nUPDATE STOP: the deploy of ${b12} was refused before the switch (deploy-local exit 1, see above) - nothing changed, nothing restarted\n`;
const before = (on, pid) => `  before: the live folder on ${A.slice(0, 12)} · Remote ${on ? `on, the gateway answers ${C12} (pid ${pid}), 0 approved connections` : 'off'} · the panel is not running · the whiteboard: does not answer\n`;
const tell = (r) => JSON.stringify({ code: r.code, s: r.s, deployed: r.deployed, opened: r.opened, out: r.out.slice(-420), err: r.err.slice(-200) });
const same = () => git('rev-parse', 'HEAD') === A && git('status', '--porcelain') === '';

// W1 stalled for 40 s, while status.json says off (review 7/12, F1: status.json alone never decides, off no more than on)
{
  const g = startGateway('late'); status({ pid: g.pid, processStart: g.processStart, port: g.port, remoteEnabled: false });
  const r = await update();
  check('W1 a gateway that answers /healthz only 40 s after the first question (stalled longer than the 32 s measured): Remote counts as on before the update',
    r.code === 2 && r.out.includes(before(true, g.pid)) && r.out.endsWith(refused) && r.deployed && !r.opened && g.asked() >= 2 && r.s >= 39.5,
    `asked ${g.asked()} times; ${tell(r)}`);
  await end();
}
// W2 runs, never answers, status.json says on
{
  const g = startGateway('never'); status({ pid: g.pid, processStart: g.processStart, port: g.port, remoteEnabled: true });
  const r = await update();
  const stop = `\nUPDATE STOP: the gateway (pid ${g.pid}) runs, but /healthz did not answer within 90 s - whether Remote is on cannot be measured, and an update could leave it off; nothing done - try again in a moment, or switch Remote off in the panel, run the update, and switch it on again\n`;
  check('W2 a gateway that runs and never answers, while status.json says Remote on: STOP before anything is done (exit 2), deploy-local.sh not called, nothing opened',
    r.code === 2 && r.out === stop && !r.deployed && !r.opened && same() && r.s >= 89 && g.asked() >= 2, `asked ${g.asked()} times; ${tell(r)}`);
  await end();
}
// W3 really off
{
  const gone = spawnSync('/usr/bin/true').pid;
  const witness = startGateway('on');   // status.json names its port, but a pid that is gone: nobody may ask it anything
  status({ pid: gone, processStart: witness.processStart, port: witness.port, remoteEnabled: true });
  const r1 = await update();
  await end();
  const g = startGateway('off'); status({ pid: g.pid, processStart: g.processStart, port: g.port, remoteEnabled: true });
  const r2 = await update();
  check('W3 really off stays off, and without waiting: status.json names a pid that is gone (nothing is asked), and a gateway answers at once with remoteEnabled false (asked once)',
    [r1, r2].every(r => r.code === 2 && r.out.includes(before(false)) && r.out.endsWith(refused) && r.deployed && !r.opened) && witness.asked() === 0 && g.asked() === 1,
    `asked ${witness.asked()} and ${g.asked()} times; ${tell(r1)} | ${tell(r2)}`);
  await end();
}
// W4 answers at once with Remote on
{
  const g = startGateway('on'); status({ pid: g.pid, processStart: g.processStart, port: g.port });
  const r = await update();
  check('W4 a gateway that answers at once with Remote on: on, asked once, as before',
    r.code === 2 && r.out.includes(before(true, g.pid)) && r.out.endsWith(refused) && r.deployed && !r.opened && g.asked() === 1, `asked ${g.asked()} times; ${tell(r)}`);
  await end();
}
// W5 and W6 show «off at once» without a clock: the window is an hour, and the update itself is stopped after 240 s (code null, red).
// Code that waited for the window fails; correct code may take what the load costs (measured 7/12 at load 87: W4 32 s, W5 80 s,
// W6 74 s - a bound of 60 s went red with nothing wrong).
const NOWAIT = { CMCP_UPDATE_ASK_S: '3600' }, NOWAIT_LIMIT = 240_000;
// W5 closing: status.json as gateway.js shutdown() writes it, then the port goes at once, and the process lives on
{
  const g = startGateway('closing');
  status({ pid: g.pid, processStart: g.processStart, port: g.port, online: false, remoteEnabled: false, terminalUntil: 0, shuttingDownAt: Date.now() });
  const r = await update(NOWAIT, NOWAIT_LIMIT);
  check('W5 a gateway that is closing (status.json says shuttingDownAt, its port is closed, the process lives on): off at once, as before, and the update goes on',
    r.code === 2 && r.out.includes(before(false)) && r.out.endsWith(refused) && r.deployed && !r.opened && g.c.exitCode === null, `alive ${g.c.exitCode === null}; ${tell(r)}`);
  await end();
}
// W6 dies 12 s into the wait
{
  const g = startGateway('dies'); status({ pid: g.pid, processStart: g.processStart, port: g.port, remoteEnabled: true });
  const r = await update(NOWAIT, NOWAIT_LIMIT);
  check('W6 a gateway that never answers and dies 12 s into the wait: off once it is gone, and the update goes on',
    r.code === 2 && r.out.includes(before(false)) && r.out.endsWith(refused) && r.deployed && !r.opened && r.s >= 11.5 && g.asked() >= 1 && g.c.exitCode === 0,
    `asked ${g.asked()} times, exit ${g.c.exitCode}; ${tell(r)}`);
  await end();
}
// W7 the same in Danish (review 7/12, N5: no test ran the Danish text), with a window of 5 s
{
  const g = startGateway('never'); status({ pid: g.pid, processStart: g.processStart, port: g.port, remoteEnabled: true });
  const r = await update({ CMCP_LANGUAGE: 'da', CMCP_UPDATE_ASK_S: '5' });
  const stop = `\nOPDATERING STOP: gatewayen (pid ${g.pid}) kører, men /healthz svarede ikke inden for 5 s - om Remote er tændt, kan ikke måles, og en opdatering kunne efterlade den slukket; intet gjort - prøv igen om lidt, eller slå Remote fra i panelet, kør opdateringen, og slå den til igen\n`;
  check('W7 the same STOP in Danish, word for word, and the window is CMCP_UPDATE_ASK_S (5 s here)',
    r.code === 2 && r.out === stop && !r.deployed && !r.opened && same() && r.s >= 4.5 && g.asked() >= 1 && g.asked() <= 3, `asked ${g.asked()} times; ${tell(r)}`);
  await end();
}
check('W ...the live folder was only read: on its commit and clean, and no temp folder of the update is left', same() && !execFileSync('ls', [TMP], { encoding: 'utf8' }).includes('cmcp-update-'));

console.log(`\n${checks - fails.length}/${checks} ${fails.length ? 'DUMP' : 'OK'} (sandbox ${BASE}; script ${SCRIPT})`);
await end();
if (!fails.length) rmSync(BASE, { recursive: true, force: true });
process.exit(fails.length ? 1 : 0);
