// House rule 8 for test/remote-update.mjs (manager gl-db 21/11; Browser MCP's scripts/flow-isoleret.mjs, commit 3638db2):
// when the job port's emergency brake stops a job it sends SIGTERM to the job's process group. `exit` handlers do not run on a
// signal, and the stand-in panels that test/fixtures/fake-open.sh starts are reparented to launchd (ppid 1) - measured by gl-46: they
// (and the gateways under them) stayed running for hours. remote-update.mjs now cleans up on exit, SIGINT, SIGTERM and SIGHUP.
//
// This test RUNS remote-update.mjs as a child (its own session, as the job port starts a job), sends it SIGTERM in the middle of a
// step that has stand-in panels running, and counts the processes that still carry the child's sandbox folder in their command line.
//   scenarios  setup:  panel A is up (stand-in panel, its gateway, the stand-in whiteboard) and the test is connecting a login
//              update: update.sh is running, and the panel it opened in U1 (the second start in starts.log) is up with its gateway -
//                      at U1's end (it is waiting for that gateway's answer) or, should the barrier first hold later, as U3 begins
//   barrier    the signal goes only once the precondition below holds, read from ONE process table: a stand-in panel with ppid 1,
//              at least three processes with the sandbox path, update.sh running (update step) - and the panel is done starting
//              (its gateway is its child, status.json names that gateway with Remote on, and the installed panel is the same
//              version, so update.sh is not about to stop it). Polled, no fixed wait; 180 s is an emergency stop only.
//              MEASURED 22/11 on ceda09d (staging, load 17-38, gl-46): the step trigger (the second line in starts.log) is written
//              BEFORE the panel starts its gateway; SIGTERM came with 2 processes carrying the path, and M2 left 0 (9/11 red).
//              Read from fake-remote-panel.mjs, not traced process by process: M2's own sweep removes the folder, and a panel that
//              is not done starting dies on its next write there (the 0.5 s control.json; starts.log when its gateway ends), taking
//              its gateway with it. The check reads the very table that opened the barrier: the precondition is never weaker.
//   signal     pid:    SIGTERM to the child alone (the hardest case: nothing else gets the signal, so everything that goes was
//                      stopped by the child's own cleanup)
//              group:  SIGTERM to the child's process group, as the emergency brake does (killpg) - only with --group
//   MEASURED 21/11 on dcf47f9 (the file before the fix): SIGTERM to the pid alone leaves 3 processes with ppid 1 (the stand-in
//   panel, its gateway, the stand-in whiteboard); SIGTERM to the whole group (this test with --group, and the job port's real
//   emergency brake, JOBPORT_MAAL_FIL fri_gb 1.0) leaves 0, because fake-open.sh's `nohup ... &` panel stays in the job's process
//   group (ppid 1, but the same pgid). So a group signal alone cannot go red for the old file or for M1 - that is why the default
//   runs signal the pid, and --group is a regression guard that never decides whether the instrument can go red.
//   proofs     the instrument must be able to see: before the signal there must be stand-in panels with ppid 1 (reparented to
//              launchd by `open`), at least three processes carry the sandbox path, and the real panel's pid is the
//              same at the end (read only, never signalled)
//   mutants    a copy of remote-update.mjs with the cleanup not called at SIGTERM (M1), and one whose sweep by sandbox path is
//              blind (M2): both must leave processes behind - this test is red for them, green for the real file
// Sandbox only: the child runs with TMPDIR inside this test's own folder; nothing outside it is signalled, and what a mutant leaves
// behind is stopped by this test itself (SIGKILL, found by the same sandbox path) before its folder is removed.
// Usage: node test/remote-update-sigterm.mjs                      (the real file, then the mutants; --group adds a killpg run)
//        node test/remote-update-sigterm.mjs --script <file.mjs>  (only that script: is it clean after SIGTERM? - e.g. the file before the fix)
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REAL = join(ROOT, 'test', 'remote-update.mjs');
const HT = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'b10sig-')));
mkdirSync(join(HT, 'tmp'));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 700) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms, step = 100) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); } return null; };
const table = () => execFileSync('/bin/ps', ['-A', '-ww', '-o', 'pid=,ppid=,pgid=,stat=,command='], { encoding: 'utf8', maxBuffer: 64 << 20, env: { ...process.env, LC_ALL: 'en_US.UTF-8' } })
  .split('\n').map(l => l.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)).filter(Boolean).map(m => ({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), stat: m[4], cmd: m[5] }));
// the processes that carry this sandbox folder in their command line (running ones: a zombie is a dead process waiting to be reaped)
const carrying = (base, t = null) => (base && base.length > 20 && base.includes('/upd-')) ? (t || table()).filter(p => p.cmd.includes(base) && !p.stat.startsWith('Z') && !p.cmd.startsWith('/bin/ps ') && p.pid !== process.pid) : [];
// the processes of the child's own process group (its session was made for it: the group id is its pid), running ones
const ingroup = (pgid, t = null) => (t || table()).filter(p => p.pgid === pgid && !p.stat.startsWith('Z') && !p.cmd.startsWith('/bin/ps ') && p.pid !== process.pid);
// the precondition the check below asks, on ONE table: a stand-in panel with ppid 1, at least three processes with the sandbox path,
// and (update step) update.sh running in the child's group
const sees = (scenario, before, group) => before.some(p => p.ppid === 1 && p.cmd.includes('fake-remote-panel.mjs')) && before.length >= 3
  && (scenario !== 'update' || group.some(p => p.cmd.includes('update.sh')));
// the stand-in panel is done starting, so nothing it still does on its own touches the sandbox folder: its gateway runs as its child,
// the gateway's status.json names that very process with Remote on (the panel's 0.5 s control.json is written and read), and the
// panel is the version installed in the child's Applications (update.sh has not yet installed another one - the next restart, which
// stops this panel and its gateway itself, comes only after that)
const startLines = (base) => { try { return readFileSync(join(base, 'fake-panel', 'starts.log'), 'utf8').split('\n').filter(l => / marker=/.test(l)); } catch { return []; } };
const settled = (base, before) => {
  let s = null, inst = null;
  try { s = JSON.parse(readFileSync(join(base, 'state', 'remote', 'status.json'), 'utf8')); } catch { /* not yet */ }
  try { inst = readFileSync(join(base, 'Applications', 'Computer MCP Remote.app', 'Contents', 'Resources', 'marker.txt'), 'utf8').trim(); } catch { /* mid-copy */ }
  for (const panel of before.filter(p => p.ppid === 1 && p.cmd.includes('fake-remote-panel.mjs'))) {
    const gw = before.find(p => p.ppid === panel.pid && p.cmd.includes('/mcp-server/remote/cli.js serve'));
    const marker = ((startLines(base).find(l => l.includes(` pid=${panel.pid} marker=`)) || '').match(/marker=(\S+)/) || [])[1];
    if (gw && s && s.pid === gw.pid && s.remoteEnabled === true && marker && marker === inst) return { panel: panel.pid, gateway: gw.pid, marker };
  }
  return null;
};
const leftOf = (base, pgid) => { const m = new Map(); for (const p of [...carrying(base), ...ingroup(pgid)]) m.set(p.pid, p); return [...m.values()]; };
const realPanel = () => { try { return execFileSync('/usr/bin/pgrep', ['-xf', '/Applications/Computer MCP Remote.app/Contents/MacOS/ComputerMCPRemote'], { encoding: 'utf8' }).trim(); } catch { return ''; } };
const REAL0 = realPanel();

// ---------- this test's own cleanup (the same house rule): stop every child group and everything carrying a sandbox path ----------
const bases = new Set(), groups = new Set(), leaders = new Set();   // leaders: children that have not ended (their group id is surely theirs)
let swept = false;
const sweep = () => {
  if (swept) return; swept = true;
  for (const g of leaders) { try { process.kill(-g, 'SIGKILL'); } catch { /* gone */ } }
  // members one by one (a group id of a dead leader may be a reused pid: never signal it as a group)
  for (const g of groups) for (const p of ingroup(g)) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
  for (const b of bases) for (const p of carrying(b)) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
  try { rmSync(HT, { recursive: true, force: true }); } catch { /* gone */ }
};
process.on('exit', sweep);
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, () => { sweep(); process.exit(code); });

// ---------- the variants: copies of remote-update.mjs with ROOT pinned to this checkout ----------
const ROOTLINE = "const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');";
const variant = (name, file, edits = []) => {
  let s = readFileSync(file, 'utf8');
  if (s.split(ROOTLINE).length !== 2) { console.error(`calibration: the ROOT line is not in ${file} exactly once`); process.exit(2); }
  s = s.replace(ROOTLINE, () => `const ROOT = ${JSON.stringify(ROOT)};`);
  for (const [a, b] of edits) {
    if (s.split(a).length !== 2) { console.error(`calibration: «${a}» is not in ${file} exactly once - the mutant ${name} cannot be made`); process.exit(2); }
    s = s.replace(a, () => b);
  }
  const out = join(HT, `${name}.mjs`); writeFileSync(out, s); return out;
};

// ---------- one run: start the child, wait for the scenario, signal it, count what is left ----------
async function run({ name, script, scenario, how }) {
  const tmp = join(HT, `tmp-${name}`); mkdirSync(tmp);
  const env = { ...process.env, TMPDIR: tmp + '/' }; delete env.CMCP_UPDATE_SCRIPT;
  const child = spawn(process.execPath, [script], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env, cwd: ROOT });
  groups.add(child.pid); leaders.add(child.pid);
  let out = '', exited = null;
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  child.on('exit', (code, sig) => { exited = { code, sig }; leaders.delete(child.pid); });
  const r = { name, scenario, how, pgid: child.pid, base: null, before: [], left: null, exited: null, dirGone: null, out: () => out.slice(-1500) };
  // the child's sandbox folder: its own, in this run's TMPDIR
  const found = await until(() => { try { const d = readdirSync(tmp).find(f => f.startsWith('upd-')); return d ? realpathSync(join(tmp, d)) : null; } catch { return null; } }, 60_000);
  if (!found) { r.err = 'the child made no sandbox folder'; return r; }
  r.base = found; bases.add(found);
  const startsLog = join(found, 'fake-panel', 'starts.log');
  const nStarts = () => existsSync(startsLog) ? readFileSync(startsLog, 'utf8').split('\n').filter(l => / marker=/.test(l)).length : 0;
  const reached = await until(() => exited ? 'exited' : scenario === 'setup' ? (/^OK +setup: panel A runs its gateway/m.test(out) && nStarts() >= 1) : (nStarts() >= 2), 240_000);
  if (reached === 'exited' || !reached) { r.err = reached ? `the child ended before the step (${JSON.stringify(exited)})` : 'the step was not reached in 240 s'; return r; }
  // the barrier: SIGTERM only once the precondition holds (and the panel is done starting) - polled, no fixed wait; 180 s is an
  // emergency stop only. The check below reads the very table that opened the barrier.
  const tb = Date.now(); let seen = null;
  const ready = await until(() => {
    if (exited) return 'exited';
    const t = table(), before = carrying(found, t), group = ingroup(child.pid, t), st = settled(found, before);
    seen = { before, group, st, starts: nStarts() };
    return sees(scenario, before, group) && st ? seen : null;
  }, 180_000);
  if (ready === 'exited' || !ready) {
    r.err = ready ? `the child ended before the precondition held (${JSON.stringify(exited)})` : `the precondition did not hold within 180 s (an emergency stop: the barrier waits for it) - last table: ${seen ? `${seen.before.length} with the sandbox path (${seen.before.filter(p => p.ppid === 1).length} with ppid 1), update.sh ${seen.group.some(p => p.cmd.includes('update.sh')) ? 'running' : 'not running'}, panel settled ${JSON.stringify(seen.st)}, starts.log ${seen.starts}` : 'none'}`;
    if (seen) { r.before = seen.before; r.groupBefore = seen.group; }
    return r;
  }
  r.before = ready.before; r.groupBefore = ready.group; r.wait = { ms: Date.now() - tb, starts: ready.starts, ...ready.st };
  // SIGTERM - to the child alone, or to its whole group as the job port's emergency brake does
  const t0 = Date.now();
  try { how === 'group' && !exited ? process.kill(-child.pid, 'SIGTERM') : process.kill(child.pid, 'SIGTERM'); } catch (e) { r.err = `could not signal: ${e.message}`; return r; }
  await until(() => exited, 40_000);
  r.exited = exited && { ...exited, ms: Date.now() - t0 };
  // what is left once the child is gone (a killed process may take a moment to disappear from the table)
  await until(() => leftOf(found, child.pid).length === 0, 3000);
  const left = leftOf(found, child.pid); r.left = left.length; r.leftCmds = left.map(p => `${p.pid} ppid ${p.ppid}: ${p.cmd.replace(found, '<sandbox>').slice(0, 110)}`);
  r.dirGone = !existsSync(found);
  return r;
}
const describe = (r) => r.err ? `${r.err}\n${r.out()}` : `barrier ${r.wait.ms} ms (starts.log ${r.wait.starts}, panel ${r.wait.marker} pid ${r.wait.panel} with its gateway ${r.wait.gateway} up, Remote on) · before: ${r.before.length} processes (${r.before.filter(p => p.ppid === 1).length} with ppid 1, ${r.before.filter(p => p.pgid === r.pgid).length} in the child's process group; the group has ${r.groupBefore.length} running: ${r.groupBefore.map(p => p.cmd.split(' ').slice(0, 2).map(w => w.split('/').pop()).join(' ')).join(', ')}) · child ${JSON.stringify(r.exited)} · left ${r.left}${r.left ? ' [' + r.leftCmds.join(' | ') + ']' : ''}`;
const REALCASE = (r) => !r.err && r.exited && r.exited.code === 143 && r.left === 0 && r.dirGone === true;

const GROUP = process.argv.includes('--group');
const only = process.argv.indexOf('--script') > -1 ? process.argv[process.argv.indexOf('--script') + 1] : null;
const M1 = variant('m1-sigterm-not-handled', REAL, [["['SIGTERM', 143], ", '']]);
const M2 = variant('m2-sweep-blind', REAL, [['p.cmd.includes(BASE)', 'false']]);
const given = only ? variant('given', only) : null;
const CASES = only
  ? [{ v: given, label: `the given script ${only}`, kind: 'real', runs: [['setup', 'pid'], ['update', 'pid'], ...(GROUP ? [['update', 'group']] : [])] }]
  : [{ v: REAL, label: 'remote-update.mjs', kind: 'real', runs: [['setup', 'pid'], ['update', 'pid'], ...(GROUP ? [['update', 'group']] : [])] },
     { v: M1, label: 'M1 (the cleanup is not called at SIGTERM)', kind: 'mutant', runs: [['setup', 'pid'], ['update', 'pid']] },
     { v: M2, label: 'M2 (the sweep by sandbox path finds nothing)', kind: 'mutant', runs: [['update', 'pid']] }];

try {
  let n = 0;
  for (const c of CASES) for (const [scenario, how] of c.runs) {
    const r = await run({ name: `r${++n}`, script: c.v, scenario, how });
    const tag = `${c.label} - SIGTERM (${how}) in the ${scenario} step`;
    if (r.err) { check(`${tag}: the step ran and was signalled`, false, describe(r)); continue; }
    // the instrument sees: stand-in panels that no process group reaches (ppid 1), and the whole set of processes
    check(`${tag}: the instrument sees the stand-in panels before the signal (ppid 1, started by fake-open.sh), at least three processes with the sandbox path${scenario === 'update' ? ', and update.sh running' : ''}`,
      sees(scenario, r.before, r.groupBefore), describe(r));
    if (c.kind === 'real') {
      check(`${tag}: the child ends by itself (exit 143), 0 processes carry the sandbox path or sit in the child's process group afterwards, and its folder is gone`, REALCASE(r), describe(r));
    } else {
      check(`${tag}: the measure goes RED - processes are left behind (this is the mutant)`, r.left > 0, describe(r));
    }
    // a mutant leaves processes: stop them now (the sweep at the end would too), so the next run is measured on its own
    for (const p of leftOf(r.base, r.pgid)) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
  }
  check('the real panel (if it runs) is the same process at the end - never signalled', realPanel() === REAL0, `${REAL0} -> ${realPanel()}`);
} catch (e) {
  check('the test ran to the end', false, e.stack);
}
sweep();
console.log(`\n${checks - fails.length}/${checks} ${fails.length ? 'RED' : 'GREEN'}`);
process.exit(fails.length ? 1 : 0);
