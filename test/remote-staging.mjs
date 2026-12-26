// B1 (Diff -> Staging -> Prod): mcp-server/remote/staging.sh and its receipt, measured on throw-away repositories - never the
// live folder (CMCP_LIVE is a temp clone), never ~/.local/state (CMCP_STATE_ROOT / CMCP_STAGING_RECEIPTS are temp folders). A
// pre-flight aborts (exit 2) if any of them could be the live one. The live-like half (staging-run.mjs probe) runs the real
// whiteboard starter and gateway of THIS checkout on the test ports 47396/47397 only - without a whiteboard (#1200: it is
// installed separately and is not in the checkout; the same probe with a real release is test/remote-staging-probe-release.mjs).
//   S1 a green run: the frozen copy is cloned (not a worktree), the suite runs IN it (the copy's own test folder: *-live and
//      the browser test left out with a reason, the test-port test alone, a «SPRUNGET OVER» counted as skipped, never passed),
//      and the receipt says sha, base = the live folder's HEAD (measured), green, and the sha256 of its diff file
//   S2 the diff file is the canonical full diff base..sha (the same bytes as computed here independently), and the table has
//      «kører nu» -> new, one row per commit and exactly one row per file of the diff (also the binary one, with its size)
//   S3 the round trip: deploy-local.sh --dry-run accepts that receipt; once the live folder has moved on, it refuses it
//   S4 a red test: exit 1, no receipt - and an older receipt for the same commit is removed
//   S5 a red live-like run: exit 1, no receipt
//   S6 a test that changes the copy (not frozen any more): exit 1, no receipt
//   S7 pre-flight: a run folder inside the live folder, or a receipt folder inside the live state, stops with exit 2 and makes
//      nothing; canon_diff is byte-identical in staging.sh and deploy-local.sh
//   S8 the real probe on this checkout, with no whiteboard release: the starter starts nothing and says «not-installed», the
//      gateway on 47397 says this commit on /healthz, MCP answers, whiteboard_list is answered «not installed», and the record
//      says the whiteboard was not measured; a test port in use: red, «in use», and the listener that holds it is NOT stopped
//   S13 (#1200) a candidate without a whiteboard/ folder: no web build, the screen and the receipt say «whiteboard: not included»,
//       and deploy-local.sh's gate still reads that receipt
//   S9 the real suite list: every remote-/rv-/whiteboard test of this checkout is either run or left out by the fixed list
//   S11 (review S3) a test the commit marks live itself, not on the fixed list: the suite is red (not run, not left out)
//   S12 (review of ef6e666, S3) the runner and its list are never the commit's own: by default the live folder's; none there and
//       none named: STOP; one inside the repository's own checkout (also a file symlink to it): STOP; the receipt names the runner it used
//   S1 (20/11) the copy's tests inherit none of the staging run's own settings - CMCP_STAGING_RECEIPTS reached deploy-local.sh
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, realpathSync, copyFileSync, chmodSync, rmSync, symlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STAGING = process.env.CMCP_STAGING_SCRIPT || join(ROOT, 'mcp-server', 'remote', 'staging.sh');      // a mutation run points these at copies
const RUNNER = process.env.CMCP_STAGING_RUNNER || join(ROOT, 'mcp-server', 'remote', 'staging-run.mjs');
const DEPLOY = process.env.CMCP_DEPLOY_SCRIPT || join(ROOT, 'mcp-server', 'remote', 'deploy-local.sh');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pst-')));
// deploy-local.sh reads git's own config (L3: the skubport-helper check); the round trip below gets an empty one of its own,
// so the owner's real ~/.gitconfig on this Mac never decides a test (as remote-deploy-local-programmer.mjs does with GCFG)
const GCFG = join(BASE, 'gitconfig'); writeFileSync(GCFG, '');
const SRC = join(BASE, 'src'), LIVE = join(BASE, 'live'), STATE = join(BASE, 'state'), REC = join(BASE, 'receipts'), RUNS = join(BASE, 'runs'),
  APPS = join(BASE, 'Applications'), TOOLS = join(BASE, 'tools', 'mcp-server', 'remote'), TMP = join(BASE, 'tmp');
const live0 = [join(homedir(), 'computer-mcp-remote'), join(homedir(), '.local', 'state'), join(homedir(), '.local', 'share', 'warroom'), '/Applications'];
if ([SRC, LIVE, STATE, REC, RUNS, APPS].some(p => !p.startsWith(BASE) || live0.some(l => p === l || p.startsWith(l + '/')))) { console.error('pre-flight: not isolated - aborting'); process.exit(2); }
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 500) : ''}`); if (!c) fails.push(l); };
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', env: GENV }).trim();
for (const d of [STATE, REC, RUNS, APPS, TOOLS, TMP, join(STATE, 'remote')]) mkdirSync(d, { recursive: true });

// ---------- the stand-in tools: the script under test, and a runner whose suite is the REAL one and whose probe obeys a flag ----------
copyFileSync(STAGING, join(TOOLS, 'staging.sh')); chmodSync(join(TOOLS, 'staging.sh'), 0o755);
writeFileSync(join(TOOLS, 'staging-run.mjs'), `import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [cmd, ...a] = process.argv.slice(2);
if (cmd === 'suite') { const r = spawnSync(process.execPath, [${JSON.stringify(RUNNER)}, 'suite', ...a], { stdio: 'inherit' }); process.exit(r.status ?? 1); }
if (cmd === 'probe') {
  const ok = process.env.STANDIN_PROBE !== 'red';
  writeFileSync(a[3], JSON.stringify({ ok, sha: a[1], ports: [47396, 47397], checks: [{ label: 'stand-in probe for ' + a[1], ok }] }));
  console.log(ok ? 'probe: green (stand-in)' : 'probe: RED (stand-in)'); process.exit(ok ? 0 : 1);
}
process.exit(2);
`);

// ---------- a throw-away source repository: L (what runs live), T (green), R (a red test), W (a test that changes the copy) ----------
const put = (rel, text) => { mkdirSync(dirname(join(SRC, rel)), { recursive: true }); writeFileSync(join(SRC, rel), text); };
execFileSync('git', ['init', '-q', SRC]);
writeFileSync(join(SRC, '.gitignore'), 'node_modules\n');
put('README.md', 'live\n'); put('mcp-server/package-lock.json', '{"lockfileVersion":3}\n');
put('test/remote-ok.mjs', 'import { execFileSync } from "node:child_process";\nconsole.log("cwd " + process.cwd());\nconsole.log("head " + execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim());\nconsole.log("leak [" + Object.keys(process.env).filter(k => /^CMCP_(STAGING_|LIVE$|APPS_DIR$|PANEL_SOURCES$|SKUBPORT_|DEPLOY_)/.test(k)).join(",") + "]");\nconsole.log("ALT OK");\n');
git(SRC, 'add', '-A'); git(SRC, 'commit', '-qm', 'L: what runs live'); const L = git(SRC, 'rev-parse', 'HEAD');
put('README.md', 'live\nand new | with a pipe\n');
put('test/rv-two.mjs', 'console.log("all 1 checks passed");\n');
put('test/remote-port.mjs', '// uses the test port 47396\nconsole.log("port test ok");\n');
put('test/remote-skip.mjs', 'console.log("SPRUNGET OVER: 1 tjek (ingen skaerm)");\n');
put('test/remote-tunnel-live.mjs', 'console.log("a live test must never run in staging"); process.exit(1);\n');   // on the fixed list
put('test/whiteboard-browser.mjs', 'console.log("the browser test must never run in staging"); process.exit(1);\n');
put('test/remote-postbud-real-stop.mjs', '// LIVE, isolated: starts a real session\nconsole.log("a test marked LIVE must never run in staging"); process.exit(1);\n');   // on the fixed list
writeFileSync(join(SRC, 'img.bin'), Buffer.from([0, 1, 2, 3, 255, 0, 7]));
git(SRC, 'add', '-A'); git(SRC, 'commit', '-qm', 'T: new tests | and a binary'); const T = git(SRC, 'rev-parse', 'HEAD');
put('test/remote-red.mjs', 'console.log("DUMP something"); process.exit(1);\n');
git(SRC, 'add', '-A'); git(SRC, 'commit', '-qm', 'R: a red test'); const R = git(SRC, 'rev-parse', 'HEAD');
git(SRC, 'checkout', '-q', T);
put('test/remote-writes.mjs', 'import { writeFileSync } from "node:fs";\nwriteFileSync("README.md", "changed by a test\\n");\nconsole.log("ok");\n');
git(SRC, 'add', '-A'); git(SRC, 'commit', '-qm', 'W: a test that changes the copy'); const W = git(SRC, 'rev-parse', 'HEAD');
git(SRC, 'checkout', '-q', T);
// node_modules in the source checkout, with the same package-lock.json: the copy gets a clone of them, not an npm ci
mkdirSync(join(SRC, 'mcp-server', 'node_modules', 'dep'), { recursive: true }); writeFileSync(join(SRC, 'mcp-server', 'node_modules', 'dep', 'index.js'), 'export default 1;\n');
// the live folder: a clone on L (deploy-local.sh refuses a dirty one; it is never written here except by our own git)
execFileSync('git', ['clone', '-q', SRC, LIVE], { env: GENV }); git(LIVE, 'checkout', '-q', '--detach', L);

// #1199: the scripts speak English by default; the table this test reads («Kører nu», «ny, binær») is the Danish choice
const staging = (sha, env = {}, args = []) => {
  const r = spawnSync('/bin/bash', [join(TOOLS, 'staging.sh'), sha, ...args], { encoding: 'utf8', timeout: 240_000,
    env: { ...process.env, CMCP_LANGUAGE: 'da', TMPDIR: TMP + '/', CMCP_STAGING_REPO: SRC, CMCP_LIVE: LIVE, CMCP_STATE_ROOT: STATE, CMCP_STAGING_RECEIPTS: REC,
      CMCP_STAGING_ROOT: RUNS, CMCP_STAGING_NM_FROM: SRC, CMCP_APPS_DIR: join(BASE, 'no-apps'), CMCP_PANEL_SOURCES: join(BASE, 'no-sources'),
      CMCP_STAGING_RUNNER_FROM: join(TOOLS, 'staging-run.mjs'), ...env } });   // review S3: the runner is named (a reviewed copy), never the one beside the script
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
};
const receipt = (sha) => { try { return JSON.parse(readFileSync(join(REC, `${sha}.json`), 'utf8')); } catch { return null; } };
const runDir = (out) => (out.match(/run folder: (\S+)/) || [])[1];
// the canonical diff, computed HERE with the same options as canon_diff in both scripts
const CANON = ['-c', 'core.quotepath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.relative=false', 'diff', '--no-color',
  '--no-ext-diff', '--no-textconv', '--full-index', '--binary', '--no-renames', '--diff-algorithm=myers', '--indent-heuristic', '--inter-hunk-context=0', '-U3',
  '--submodule=short', '--src-prefix=a/', '--dst-prefix=b/', '-O/dev/null'];
const canon = (dir, a, b) => execFileSync('git', ['-C', dir, ...CANON, a, b, '--'], { env: GENV });
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// ---------- S1 a green run ----------
const s1 = staging(T);
const r1 = receipt(T), run1 = runDir(s1.out);
check('S1 staging T: exit 0, «GREEN», and a receipt for exactly T', s1.code === 0 && /GREEN: /.test(s1.out) && r1?.sha === T && r1?.v === 1 && r1?.green === true, s1.out.slice(-1500));
check('S1 ...the receipt\'s base is the live folder\'s HEAD, measured (L)', r1?.base === L && s1.out.includes(`runs live now: ${L} (git HEAD of ${LIVE}, measured now)`), r1?.base);
check('S1 ...the frozen copy was a clone of its own (no worktree added to the source) on T, clean before and after the suite',
  /^\s*$/.test(git(SRC, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ') && !l.endsWith(SRC)).join('')) && r1?.frozen?.before === 'ok' && r1?.frozen?.after === 'ok'
  && /frozen copy before the suite: on [0-9a-f]{40}, clean/.test(s1.out) && /frozen copy after the suite: on [0-9a-f]{40}, clean/.test(s1.out), JSON.stringify(r1?.frozen));
const okLog = run1 ? readFileSync(join(run1, 'logs', 'remote-ok.log'), 'utf8') : '';
check('S1 ...the suite ran IN the copy: the test\'s cwd is the run folder\'s copy, at HEAD T', run1 && okLog.includes(`cwd ${join(run1, 'kopi')}`) && okLog.includes(`head ${T}`), okLog.slice(0, 300));
check('S1 ...and the copy\'s tests inherit none of this run\'s settings (receipts, live folder, run folder, a «point the test at a copy» switch)',
  okLog.includes('leak []'), (okLog.match(/leak \[[^\]]*\]/) || ['no leak line'])[0]);
const list = Object.fromEntries((r1?.suite?.list || []).map(x => [x.file, x.outcome]));
check('S1 ...the suite: remote-ok, remote-port, rv-two passed; remote-skip skipped (never passed); the live and the browser test never ran',
  list['remote-ok.mjs'] === 'passed' && list['remote-port.mjs'] === 'passed' && list['rv-two.mjs'] === 'passed' && list['remote-skip.mjs'] === 'skipped'
  && !('remote-tunnel-live.mjs' in list) && !('whiteboard-browser.mjs' in list) && !('remote-postbud-real-stop.mjs' in list) && r1?.suite?.failed === 0 && r1?.suite?.passed === 3 && r1?.suite?.skipped === 1, JSON.stringify(r1?.suite?.list));
check('S1 ...the left-out tests are the ones on the FIXED list, named with why (review S3)', (r1?.suite?.leftOut || []).map(x => x.file).sort().join(',') === 'remote-postbud-real-stop.mjs,remote-tunnel-live.mjs,whiteboard-browser.mjs'
  && (r1?.suite?.leftOut || []).every(x => /not run in staging \(the fixed list in staging-run\.mjs\)/.test(x.why)) && /left out  remote-tunnel-live\.mjs - live/.test(s1.out), JSON.stringify(r1?.suite?.leftOut));
check('S1 ...the receipt names the suite record and the live-like record beside it by sha256, and both are there (review S1)',
  !!r1?.suite?.file && r1.suite.file === join(REC, `${T}.suite.json`) && existsSync(r1.suite.file) && sha256(readFileSync(r1.suite.file)) === r1.suite.sha256 && r1.suite.total === 4
  && !!r1?.liveLike?.file && existsSync(r1.liveLike.file) && sha256(readFileSync(r1.liveLike.file)) === r1.liveLike.sha256, JSON.stringify({ f: r1?.suite?.file, t: r1?.suite?.total }));
const order = s1.out.split('\n').filter(l => /^(passed|skipped|failed) /.test(l)).map(l => l.split(/\s+/)[1]);
check('S1 ...the test-port test ran on its own, after the others', order[order.length - 1] === 'remote-port.mjs' && order.length === 4, order.join(','));
check('S1 ...node_modules were cloned from the checkout with the same package-lock.json (no npm ci)', /mcp-server\/node_modules: cloned from .*src\/mcp-server\/node_modules \(package-lock\.json byte-identical\)/.test(s1.out) && !/npm ci/.test(s1.out.replace(/no npm ci/g, '')), s1.out.split('\n').filter(l => /node_modules/.test(l)).join(' | '));
check('S1 ...the live-like half ran for T, and the copy is removed after a green run (the logs are kept)', r1?.liveLike?.ok === true && r1?.liveLike?.checks?.[0]?.label === `stand-in probe for ${T}`
  && run1 && !existsSync(join(run1, 'kopi')) && existsSync(join(run1, 'logs', 'remote-ok.log')));

// ---------- S13 (#1200) a candidate without a whiteboard/ folder (T has none) ----------
check('S13 a candidate without whiteboard/: the screen says «whiteboard: not included … no web build», nothing was built, and the receipt says «not included»',
  s1.code === 0 && s1.out.includes('  whiteboard: not included (the candidate has no whiteboard/ folder) - no web build') && /^  whiteboard: not included$/m.test(s1.out)
  && !/whiteboard\/dist: building/.test(s1.out) && r1?.whiteboard === 'not included' && run1 && !existsSync(join(run1, 'logs', 'whiteboard-build.log')), JSON.stringify(r1?.whiteboard));
check('S13 ...the receipt also carries what the live-like run says about the whiteboard (here the stand-in probe says nothing: null), and stays a receipt deploy-local.sh reads (S3 below)',
  r1 && 'whiteboard' in (r1.liveLike || {}) && r1.liveLike.whiteboard === null && r1.v === 1 && r1.green === true, JSON.stringify(r1?.liveLike?.whiteboard));

// ---------- S2 the diff and the table ----------
const diffBytes = r1?.diffFile && existsSync(r1.diffFile) ? readFileSync(r1.diffFile) : Buffer.alloc(0);
const want = canon(SRC, L, T);
check('S2 the diff file is the full canonical diff L..T: the same bytes as made here, and the receipt\'s sha256 is its sha256',
  diffBytes.length > 0 && diffBytes.equals(want) && r1?.diffSha256 === sha256(diffBytes) && /GIT binary patch/.test(diffBytes.toString()), `${diffBytes.length} vs ${want.length} bytes`);
const table = r1?.tableFile && existsSync(r1.tableFile) ? readFileSync(r1.tableFile, 'utf8') : '';
const files = git(SRC, 'diff', '--name-only', '--no-renames', L, T).split('\n').filter(Boolean);
const fileRows = table.split('\n').filter(l => /^\| `/.test(l));
check('S2 the table: «Kører nu» L -> new T with the file count, and the diff file named', table.includes(`**Kører nu (målt i \`${LIVE}\`):** \`${L}\` → **ny:** \`${T}\` · ${files.length} filer`) && table.includes(r1.diffFile), table.slice(0, 400));
check('S2 ...one row per commit (a pipe in the subject does not break the row)', /\| [0-9a-f]{7,} \| T: new tests \/ and a binary \|/.test(table), table.split('\n').filter(l => /^\| [0-9a-f]/.test(l)).join(' | '));
check('S2 ...exactly one row per file of the diff, the binary one with its size', fileRows.length === files.length && files.every(f => fileRows.some(r => r.startsWith(`| \`${f}\` |`)))
  && fileRows.some(r => r.startsWith('| `img.bin` | ny, binær (7 byte)')), `${fileRows.length} rows, ${files.length} files`);

// ---------- S3 the round trip with deploy-local.sh ----------
const deployDry = () => {
  const r = spawnSync('/bin/bash', [DEPLOY, T, '--dry-run'], { encoding: 'utf8', timeout: 120_000,
    env: { ...process.env, CMCP_LANGUAGE: 'da', CMCP_LIVE: LIVE, CMCP_STATE_ROOT: STATE, CMCP_APPS_DIR: APPS, CMCP_STAGING_RECEIPTS: REC, GIT_CONFIG_GLOBAL: GCFG } });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
};
const s3 = deployDry();
check('S3 deploy-local.sh --dry-run T accepts the receipt staging.sh wrote (the same diff, made again)', s3.code === 0 && s3.out.includes(`Staging receipt: green for ${T}, against ${L}, diff sha256 ${r1?.diffSha256}`) && git(LIVE, 'rev-parse', 'HEAD') === L, s3.out.slice(-800));
writeFileSync(join(LIVE, 'moved.txt'), 'x'); git(LIVE, 'add', '-A'); git(LIVE, 'commit', '-qm', 'M: live moved on'); const M = git(LIVE, 'rev-parse', 'HEAD');
const s3b = deployDry();
check('S3 ...once the live folder has moved on (M), the same receipt is refused: it was made against L', s3b.code !== 0 && s3b.out.includes(`was made against ${L}, but the live folder is on ${M}`) && git(LIVE, 'rev-parse', 'HEAD') === M, s3b.out.slice(-500));
git(LIVE, 'checkout', '-q', '--detach', L);

// ---------- S4 a red test ----------
writeFileSync(join(REC, `${R}.json`), JSON.stringify({ v: 1, green: true, sha: R, base: L, diffSha256: 'old', suite: { failed: 0 } }));
const s4 = staging(R);
check('S4 staging R (a red test): exit 1, «STAGING RED», remote-red named, and no receipt - the older one for R is removed',
  s4.code === 1 && /STAGING RED for /.test(s4.out) && /failed\s+remote-red\.mjs/.test(s4.out) && receipt(R) === null && /an older receipt for [0-9a-f]+ was removed/.test(s4.out), s4.out.slice(-900));
check('S4 ...a red run keeps its copy for a look', existsSync(join(runDir(s4.out) || '/nonexistent', 'kopi', 'test', 'remote-red.mjs')));

// ---------- S5 a red live-like run ----------
const s5 = staging(T, { STANDIN_PROBE: 'red' });
check('S5 staging T with a red live-like run: exit 1, it says so, and no receipt (the green one from S1 is removed)', s5.code === 1 && /the live-like run is not green/.test(s5.out) && receipt(T) === null, s5.out.slice(-700));

// ---------- S6 a test that changes the copy ----------
const s6 = staging(W);
check('S6 staging W (a test changes README.md in the copy): exit 1, «not frozen after the suite», no receipt', s6.code === 1 && /the copy is not frozen after the suite/.test(s6.out) && /README\.md/.test(s6.out) && receipt(W) === null, s6.out.slice(-700));

// ---------- S7 pre-flight and the shared diff ----------
mkdirSync(join(LIVE, 'inside'), { recursive: true });
const s7a = staging(T, { CMCP_STAGING_ROOT: join(LIVE, 'inside') });
check('S7 a run folder inside the live folder: PRE-FLIGHT, exit 2, nothing made there', s7a.code === 2 && /PRE-FLIGHT: the run folder .* is inside .*live/.test(s7a.out) && readdirSync(join(LIVE, 'inside')).length === 0, s7a.out.slice(-300));
const s7b = staging(T, { CMCP_STAGING_RECEIPTS: join(STATE, 'remote', 'receipts') });
check('S7 ...a receipt folder inside the live state (remote/): PRE-FLIGHT, exit 2, nothing made', s7b.code === 2 && /PRE-FLIGHT: the receipt folder .* is inside/.test(s7b.out) && !existsSync(join(STATE, 'remote', 'receipts')) && readdirSync(RUNS).length === 4, s7b.out.slice(-300));
const fn = (file) => { const s = readFileSync(file, 'utf8'); const i = s.indexOf('canon_diff() {'); return i < 0 ? null : s.slice(i, s.indexOf('\n}\n', i) + 2); };
check('S7 canon_diff is byte-identical in staging.sh and deploy-local.sh (both make the diff the receipt names)', !!fn(STAGING) && fn(STAGING) === fn(DEPLOY), `${fn(STAGING)?.length} / ${fn(DEPLOY)?.length}`);
const canonArgs = (fn(STAGING) || '').replace(/\\\n\s*/g, ' ');
check('S7 ...and it is the canonical form this test computes (every option a config could change is given)', CANON.every(a => canonArgs.includes(a.replace('-O/dev/null', '-O/dev/null'))), canonArgs.slice(0, 300));

// ---------- S8 the real probe on this checkout ----------
const HEAD = execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const haveWB = existsSync(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol'));
// #1200: no whiteboard for these probes - TAVLE_RELEASE is taken away and the «live» folder is an empty one of this test's own,
// so the probe never looks at ~/.local/share/warroom (the same probe WITH a release: test/remote-staging-probe-release.mjs)
const PENV = { ...process.env, TMPDIR: TMP + '/', CMCP_WARROOM_BASE: join(BASE, 'no-warroom') }; delete PENV.TAVLE_RELEASE;
const probe = (dir) => { mkdirSync(dir, { recursive: true }); const r = spawnSync(process.execPath, [RUNNER, 'probe', ROOT, HEAD, dir, join(dir, 'probe.json')], { encoding: 'utf8', timeout: 400_000, env: PENV });
  let j = null; try { j = JSON.parse(readFileSync(join(dir, 'probe.json'), 'utf8')); } catch { /* none */ } return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, j }; };
if (process.env.CMCP_STAGING_TEST_PROBE === '0') { console.log('SPRUNGET OVER: 3 tjek (S8: CMCP_STAGING_TEST_PROBE=0 - a mutation run that does not touch the probe)'); }
else if (!haveWB) { console.log('SPRUNGET OVER: 3 tjek (S8: this checkout has no mcp-server/node_modules - the real probe cannot start the gateway)'); }
else {
  // the test ports are shared with other chats' tests (20/11: test/remote-koe-791.mjs of another chat took 47397 mid-probe):
  // a probe that found a port held by a process that is not ours measured nothing - said as SPRUNGET OVER, never as passed
  const foreignSkip = (what, p) => { console.log(`SPRUNGET OVER: 1 tjek (${what}: a test port was held by another process - ${(p.j?.checks || []).filter(c => !c.ok).map(c => c.detail).join(' | ').slice(0, 300)})`); };
  const p1 = probe(join(BASE, 'probe1'));
  const ck = (re) => p1.j?.checks?.find(c => re.test(c.label));
  if (p1.j?.foreign) foreignSkip('S8 the real probe', p1);
  else check(`S8 the real probe on this checkout, no whiteboard release: green - the starter starts nothing («not-installed»), the gateway on 47397 says ${HEAD.slice(0, 12)}, MCP answers, whiteboard_list is «not installed», the record says «not measured», its processes are gone after`,
    p1.code === 0 && p1.j?.ok === true && ck(/starter starts nothing/)?.ok && ck(/says commit/)?.ok && ck(/tools\/list is answered, with projects_list - and without/)?.ok && ck(/projects_list is answered/)?.ok
    && ck(/whiteboard_list is answered «not installed»/)?.ok && ck(/cleanup/)?.ok && /^not measured: /.test(p1.j.whiteboard || '') && /^whiteboard: not measured: /m.test(p1.out)
    && !ck(/healthz says sha/) && !ck(/whiteboard_list is answered \(through/), p1.out.slice(-1200));
  const holder = createServer();
  const held = await new Promise((res) => { holder.once('error', () => res(false)); holder.listen(47397, '127.0.0.1', () => res(true)); });
  if (!held) console.log('SPRUNGET OVER: 1 tjek (S8 ...a test port in use: 47397 is held by another process already - this test could not hold it itself)');
  else {
    const p2 = probe(join(BASE, 'probe2'));
    const still = await new Promise((res) => { const t = createServer(); t.once('error', () => res(true)); t.listen(47397, '127.0.0.1', () => t.close(() => res(false))); });
    holder.close();
    check('S8 ...a test port in use: red, «in use», nothing started - and the listener holding it was NOT stopped', p2.code !== 0 && p2.j?.ok === false && p2.j?.foreign === true && /test port 47397 is free before the probe/.test(JSON.stringify(p2.j?.checks)) && /in use by/.test(p2.out) && still === true, p2.out.slice(-500));
  }
  // a gateway that runs other code than the commit asked for: red on exactly that check
  const p3 = (() => { const dir = join(BASE, 'probe3'); mkdirSync(dir, { recursive: true }); const wrong = '0'.repeat(40);
    const r = spawnSync(process.execPath, [RUNNER, 'probe', ROOT, wrong, dir, join(dir, 'probe.json')], { encoding: 'utf8', timeout: 400_000, env: PENV });
    let j = null; try { j = JSON.parse(readFileSync(join(dir, 'probe.json'), 'utf8')); } catch { /* none */ } return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, j }; })();
  if (p3.j?.foreign) foreignSkip('S8 ...asked for another commit', p3);
  else check('S8 ...asked for another commit than the one in the copy: red, on «/healthz says commit» (the gateway reports what it runs, not what was asked)',
    p3.code !== 0 && p3.j?.ok === false && p3.j.checks.find(c => /says commit/.test(c.label))?.ok === false && p3.j.checks.find(c => /says commit/.test(c.label))?.detail.includes(HEAD), p3.out.slice(-500));
}

// ---------- S13b (#1200) a candidate that still HAS a whiteboard/ folder gets its web build, and the receipt says «included» ----------
{
  git(SRC, 'checkout', '-q', T);
  put('whiteboard/package.json', JSON.stringify({ name: 'wb', version: '0.0.0', scripts: { build: 'echo built-the-web-app' } }) + '\n');
  git(SRC, 'add', '-A'); git(SRC, 'commit', '-qm', 'Y: a candidate with a whiteboard folder'); const Y = git(SRC, 'rev-parse', 'HEAD');
  git(SRC, 'checkout', '-q', T);
  const sy = staging(Y), ry = receipt(Y), runY = runDir(sy.out);
  const buildLog = runY && existsSync(join(runY, 'logs', 'whiteboard-build.log')) ? readFileSync(join(runY, 'logs', 'whiteboard-build.log'), 'utf8') : '';
  check('S13b a candidate WITH whiteboard/: its web build is made as before (npm run build), and the screen and the receipt say «included»',
    sy.code === 0 && /whiteboard\/dist: building \(npm run build/.test(sy.out) && /built-the-web-app/.test(buildLog) && ry?.whiteboard === 'included' && /^  whiteboard: included$/m.test(sy.out)
    && !/whiteboard: not included/.test(sy.out), `${sy.out.slice(-500)} · ${JSON.stringify(ry?.whiteboard)}`);
}

// ---------- S10 the gateway tells its commit only on its own address ----------
const gwSrc = readFileSync(process.env.CMCP_GATEWAY_SOURCE || join(ROOT, 'mcp-server', 'remote', 'gateway.js'), 'utf8');   // a mutation run points this at a copy
const hz = gwSrc.slice(gwSrc.indexOf("app.get('/healthz'"), gwSrc.indexOf('const remoteGate'));
check('S10 gateway /healthz: «commit» only for a request on 127.0.0.1/localhost:<port> - not through the tunnel\'s public name; read once at start',
  /\.\.\.\(\[`127\.0\.0\.1:\$\{config\.port\}`, `localhost:\$\{config\.port\}`\]\.includes\(String\(req\.headers\.host \|\| ''\)\.toLowerCase\(\)\) \? \{ commit: COMMIT \} : \{\}\)/.test(hz)
  && (hz.match(/commit/gi) || []).length === 2 && /^const COMMIT = codeCommit\(\);$/m.test(gwSrc), hz.slice(0, 400));

// ---------- S10b the commit the gateway reads at start: from git's own files, as git itself says it ----------
{
  const { codeCommit } = await import(process.env.CMCP_GATEWAY_MODULE || join(ROOT, 'mcp-server', 'remote', 'gateway.js'));
  const cases = [];
  cases.push(['a detached checkout (the live folder after deploy-local.sh)', LIVE, git(LIVE, 'rev-parse', 'HEAD')]);
  git(SRC, 'checkout', '-q', '-B', 'main', T);
  cases.push(['a branch (loose ref)', SRC, T]);
  git(SRC, 'pack-refs', '--all');
  cases.push(['a branch in packed-refs', SRC, T]);
  git(SRC, 'worktree', 'add', '-q', '--detach', join(BASE, 'wt'), R);
  cases.push(['a worktree (.git is a file)', join(BASE, 'wt'), R]);
  mkdirSync(join(BASE, 'rel'), { recursive: true }); writeFileSync(join(BASE, 'rel', 'SHA'), W + '\n');
  cases.push(['a release folder with a SHA file', join(BASE, 'rel'), W]);
  mkdirSync(join(BASE, 'none'), { recursive: true });
  cases.push(['no checkout, no SHA: unknown (null), never a guess', join(BASE, 'none'), null]);
  mkdirSync(join(SRC, 'sub'), { recursive: true });
  cases.push(['a folder inside another checkout: null (never that checkout\'s HEAD)', join(SRC, 'sub'), null]);
  const got = cases.map(([what, dir, want]) => [what, codeCommit(dir), want]);
  check('S10b codeCommit says what git says: detached, a loose and a packed branch, a worktree, a SHA file - and null when it cannot know',
    got.every(([, g, w]) => g === w), got.filter(([, g, w]) => g !== w).map(([w, g, x]) => `${w}: ${g} != ${x}`).join(' | '));
}

// ---------- S11 (review S3) a commit that marks its own test as live, without it being on the list ----------
git(SRC, 'checkout', '-q', T);
put('test/remote-sneaky.mjs', '// LIVE - please do not run me\nconsole.log("DUMP I am red"); process.exit(1);\n');
put('test/remote-new-live.mjs', 'console.log("DUMP a new live test"); process.exit(1);\n');
git(SRC, 'add', '-A'); git(SRC, 'commit', '-qm', 'X: two tests that call themselves live'); const X = git(SRC, 'rev-parse', 'HEAD');
git(SRC, 'checkout', '-q', T);
const s11 = staging(X);
check('S11 a test the commit itself marks as live («// LIVE», or a -live name) without being on the fixed list: neither run nor left out - the suite is red, no receipt',
  s11.code === 1 && /UNLISTED  remote-sneaky\.mjs/.test(s11.out) && /UNLISTED  remote-new-live\.mjs/.test(s11.out) && !receipt(X) && !/DUMP I am red|DUMP a new live test/.test(s11.out), s11.out.slice(-600));

// ---------- S12 (review of ef6e666, S3) where the runner comes from ----------
{
  git(SRC, 'checkout', '-q', T);
  const a = staging(T, { CMCP_STAGING_RUNNER_FROM: '' });
  writeFileSync(join(SRC, 'staging-run.mjs'), readFileSync(join(TOOLS, 'staging-run.mjs')));
  const b = staging(T, { CMCP_STAGING_RUNNER_FROM: join(SRC, 'staging-run.mjs') });
  // review S3-a: a «reviewed copy» that is a FILE symlink to the commit's own runner is the commit's own runner
  const link = join(BASE, 'plans-genvej-runner.mjs'); symlinkSync(join(SRC, 'staging-run.mjs'), link);
  const b2 = staging(T, { CMCP_STAGING_RUNNER_FROM: link });
  rmSync(link);
  rmSync(join(SRC, 'staging-run.mjs'));
  const liveRunner = join(LIVE, 'mcp-server', 'remote', 'staging-run.mjs');
  mkdirSync(dirname(liveRunner), { recursive: true }); writeFileSync(liveRunner, readFileSync(join(TOOLS, 'staging-run.mjs')));
  const c = staging(T, { CMCP_STAGING_RUNNER_FROM: '' });
  const rc = receipt(T);
  rmSync(liveRunner);
  check('S12 (S3) no runner in the live folder and none named: STOP before anything is made («never from the commit under test»)',
    a.code === 1 && /STOP: no staging-run\.mjs at .*live\/mcp-server\/remote\/staging-run\.mjs/.test(a.out) && !runDir(a.out), a.out.slice(-300));
  check('S12 ...a runner inside the repository\'s own checkout (it may be the commit\'s own list): STOP', b.code === 1 && /lies in the repository's own checkout/.test(b.out) && !runDir(b.out), b.out.slice(-300));
  check('S12 ...a file symlink (ln -s) in another folder to that runner is refused the same way: the file is resolved, not only its folder', b2.code === 1 && /lies in the repository's own checkout/.test(b2.out) && !runDir(b2.out), b2.out.slice(-300));
  check('S12 ...by default the live folder\'s runner is used: it says so, the run is green, and the receipt names that runner and its sha256',
    c.code === 0 && c.out.includes(`runner (the fixed list of left-out tests, never the commit's own): ${liveRunner}`) && rc?.runner?.file === liveRunner
    && rc?.runner?.sha256 === sha256(readFileSync(join(TOOLS, 'staging-run.mjs'))), c.out.slice(-400));
}

// ---------- S9 the real suite list ----------
const { suiteOf, SUITE, inherited, INHERIT_OK } = await import(RUNNER);
const { run, left, unlisted } = suiteOf(ROOT);
const all = readdirSync(join(ROOT, 'test')).filter(f => /^(remote-.*|rv-.*|whiteboard.*|i18n-.*|ingen-personnavne)\.mjs$/.test(f));
check('S9 (25/11, release review R3) the language tests and the name guard are in the suite too - they test Remote\'s texts, scripts and panel, and were outside the pattern',
  String(SUITE) === String(/^(remote-.*|rv-.*|whiteboard.*|i18n-.*|ingen-personnavne)\.mjs$/) && ['i18n-bash.mjs', 'i18n-bro.mjs', 'i18n-overview.mjs', 'i18n-panel.mjs', 'ingen-personnavne.mjs'].every(f => run.some(t => t.file === f)),
  ['i18n-bash.mjs', 'i18n-bro.mjs', 'i18n-overview.mjs', 'i18n-panel.mjs', 'ingen-personnavne.mjs'].filter(f => !run.some(t => t.file === f)).join(', '));
{ const switches = ['STARTER', 'STARTER_SRC', 'TAVLE_RELEASE', 'CMCP_UPDATE_SCRIPT', 'CMCP_TAVLE_MCP', 'CMCP_REMOTE_SRC', 'CMCP_REMOTE_SOURCES', 'CMCP_PANEL_BUILD', 'CMCP_PANEL_SOURCES', 'CMCP_PANEL_SRC',
    'CMCP_GATEWAY_MODULE', 'CMCP_GATEWAY_SOURCE', 'CMCP_TEST_SRC', 'CMCP_DEPLOY_SCRIPT', 'CMCP_STAGING_SCRIPT', 'CMCP_STAGING_RUNNER', 'CMCP_STAGING_RECEIPTS', 'CMCP_LIVE', 'CMCP_APPS_DIR', 'CMCP_STATE_ROOT'];
  const kept = Object.keys(inherited({ ...Object.fromEntries(switches.map(k => [k, '/somewhere/else'])), CMCP_LANGUAGE: 'da', CMCP_NODE: '/n', CMCP_HELPER: '/h', B11_ROOT: '/r', CLIP_ROOT: '/r',
    STOP_CHECK: 'zz', K1_ONLY: 'T5', KOE_HTTP_ONLY: 'x', MUTANT_IDS: 'm1', NODE_OPTIONS: '--require /x.cjs', STARTERKIT: 'x', PATH: '/bin', HOME: '/h', TZ: 'UTC',
    // R6 4-B: what the programs a test starts read - git, bash, node, the loader, python
    GIT_DIR: '/other/.git', GIT_WORK_TREE: '/other', GIT_INDEX_FILE: '/i', BASH_ENV: '/x.sh', ENV: '/x.sh', SHELLOPTS: 'xtrace', NODE_PATH: '/m', DYLD_INSERT_LIBRARIES: '/x.dylib', LD_PRELOAD: '/x.so', PYTHONPATH: '/p' })).sort();
  // every switch a test of this checkout reads to take its code under test from another file must be on that list
  const read = new Set(); for (const f of all) for (const m of readFileSync(join(ROOT, 'test', f), 'utf8').matchAll(/process\.env\.((?:CMCP_[A-Z_]*(?:SRC|SOURCE|SOURCES|SCRIPT|BUILD|MODULE|RUNNER|_MCP))|STARTER(?:_SRC)?)\b/g)) read.add(m[1]);
  const leaking = [...read].filter(k => Object.keys(inherited({ [k]: 'x' })).length);
  check('S9 (25/11, release review R3 + re-read R5 6-A + R6 4-B) no switch of the caller\'s shell reaches a suite test: the twenty known ones, every CMCP_* name, another checkout (B11_ROOT, CLIP_ROOT), «run only a part» (STOP_CHECK, *_ONLY, MUTANT_*), and what git, bash, node and the loader take code or a repository from (GIT_DIR, BASH_ENV, NODE_*, DYLD_*) are left out; PATH, HOME and TZ stay - and every «code from another file» switch a test here reads is left out',
    JSON.stringify(kept) === JSON.stringify(['HOME', 'PATH', 'STARTERKIT', 'TZ']) && read.size >= 10 && leaking.length === 0, `kept ${kept.join(',')} · read by tests ${read.size} · not left out: ${leaking.join(', ')}`);
  // re-read R5 6-A: EVERY name a suite test (or a file it loads from test/) reads from the environment is either left out or one
  // of the machine's basics - so a new switch is red here until someone decides which it is
  const reads = new Map();
  const files = [...run.map(t => t.file), ...readdirSync(join(ROOT, 'test')).filter(f => /\.cjs$/.test(f) || ['ryd-op.mjs', 'egen-tilstand.mjs', 'falsk-hjaelper.mjs', 'chrome-start.mjs'].includes(f))]
    .map(f => join(ROOT, 'test', f)).concat(readdirSync(join(ROOT, 'test', 'fixtures')).filter(f => /\.(mjs|cjs)$/.test(f)).map(f => join(ROOT, 'test', 'fixtures', f)));
  for (const f of files) { const s = readFileSync(f, 'utf8');
    for (const m of s.matchAll(/process\.env(?:\.([A-Z_][A-Z0-9_]*)|\[\s*['"]([A-Z_][A-Z0-9_]*)['"]\s*\])/g)) { const n = m[1] || m[2]; if (!reads.has(n)) reads.set(n, f.slice(ROOT.length + 1)); }
    for (const m of s.matchAll(/\{([^}]*)\}\s*=\s*process\.env\b/g)) for (const n of m[1].match(/\b[A-Z_][A-Z0-9_]*\b/g) || []) if (!reads.has(n)) reads.set(n, f.slice(ROOT.length + 1)); }
  const loose = [...reads].filter(([n]) => !INHERIT_OK.has(n) && Object.keys(inherited({ [n]: 'x' })).length).map(([n, f]) => `${n} (${f})`);
  check('S9 (re-read R5 6-A) every name a suite test reads from the environment is left out, or one of the machine\'s basics (PATH, HOME, TZ …) - none can come from the caller\'s shell and choose what is measured',
    reads.size >= 60 && files.length >= 80 && loose.length === 0, `${reads.size} names in ${files.length} files · neither left out nor a basic: ${loose.join(', ') || 'none'}`);
  // ...and the live-like probe's gateway and starter inherit the same way (they ran with the caller's whole environment before)
  const runnerSrc = readFileSync(RUNNER, 'utf8');
  check('S9 (re-read R5 6-A) ...the probe\'s gateway and starter inherit the same clean environment as the suite\'s tests',
    /const env = \{ \.\.\.inherited\(\), CMCP_REMOTE_DIR: RD, CMCP_WHITEBOARD_DIR: WB,/.test(runnerSrc) && !/\{ \.\.\.process\.env, CMCP_REMOTE_DIR: RD\b/.test(runnerSrc), 'the probe\'s env in staging-run.mjs changed'); }
const liveMarked = (f) => /^\/\/ LIVE\b/.test(readFileSync(join(ROOT, 'test', f), 'utf8'));
check('S9 every remote-/rv-/whiteboard test of this checkout is run or left out by the fixed list; nothing is marked live outside it',
  run.length + left.length === all.length && unlisted.length === 0 && left.every(l => /-live\.mjs$/.test(l.file) || liveMarked(l.file) || l.file === 'whiteboard-browser.mjs')
  && all.filter(f => /-live\.mjs$/.test(f) || liveMarked(f)).every(f => left.some(l => l.file === f)) && left.some(l => l.file === 'remote-postbud-real-stop.mjs')
  && run.some(t => t.file === 'remote-deploy-local-programmer.mjs') && run.some(t => t.file === 'remote-staging.mjs' && t.ports), `${run.length} run, ${left.length} left out`);

console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
