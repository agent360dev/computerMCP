// deploy-local.sh puts the panel in Programmer (the owner 19/11: «put computer mcp remote i applikations»). Run against a
// throw-away live folder (CMCP_LIVE: a temp git repo with a stand-in build.sh that builds a small, ad-hoc-signed .app, and
// the script under test committed into it - a deploy hands over to the TARGET's own copy), a temp state folder
// (CMCP_STATE_ROOT) and a temp «Applications» (CMCP_APPS_DIR) - never ~/computer-mcp-remote, never ~/.local/state, never
// /Applications. A pre-flight aborts (exit 2) if any of them could be the live one.
//   D1 --dry-run shows the new step, the hand-over and the «open it from Programmer» line, and changes nothing
//   D2 a real deploy replaces the panel in Applications with the new build: same executable, signature verifies, the old
//      copy's extra files are gone (replaced, not merged), no hidden half-copies left
//   D2 (r1 middel 1) ...steps 4-7 ran with the TARGET's script (commit B says so in its step 6), not the one started; the
//      «Way back» line names the live folder's own script, never the started copy
//   D3 --rollback puts the PREVIOUS panel in Applications
//   D4 Applications not writable: stops before anything changed (no checkout, no history line)
//   D5 a build whose copy does not verify: stops, the panel in Applications is left as it was, and it says «--rollback»
//      (r1 lav 5) ...an interrupted run's hidden copies are gone, and one that died between the two renames gets its panel back
//   D6 the default is /Applications
//   D7 (r1, review mutant c) a deploy resumed on the commit already in place still puts the panel in Programmer
//   D8 (r1, review mutant d) a copy that verifies but is not byte-identical to the build is refused
//   D3/D10 (r1) a rollback uses build/.previous only when it is recorded as the target's panel (a resumed deploy rebuilt it)
//   D9 (r1 middel 1) a target whose script is older than r1 (no --after-switch, e.g. a rollback to 1ed4e4f): this script
//      finishes steps 4-7 itself and still puts that panel in Programmer
//   B1 (Diff -> Staging -> Prod) every deploy below carries a green staging receipt (<state>/staging/<sha>.json, as
//      staging.sh writes it: base = the live folder's HEAD, sha256 of the canonical diff base..target). Refused, with nothing
//      changed (no checkout, no history line, no backup, the panel untouched):
//   G1 no receipt · G2 a receipt for another commit · G3 a diff sha256 that is not the diff now · G4 a receipt made against
//      another live commit · G5 a receipt that is not green · G6 --dry-run without a receipt (non-zero) · G8 a resumed run
//      (already on the target) without a receipt, or with a diff that does not match. G7 --rollback never needs one.
//   review of ef6e666 (21/11): G15 a receipt whose live-like run was not green · G16 no test passed (all skipped), and the
//      skipped ones are named · G17 skubport-helper on gist.github.com or as credential.helper without a URL (F4/F5)
//   D17 (R3 B1, 8/12-2026) the way back to a target whose step 4 has no same_deps (like fe76cdc): this script runs steps 4-7, so
//      no `npm ci` for a lock file that differs only in the version line, and none for the bundled board (nor its web build)
//      while the whiteboard runs a valid release - the rollback goes through with `npm ci` failing (no network)
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, chmodSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = process.env.CMCP_DEPLOY_SCRIPT || join(ROOT, 'mcp-server', 'remote', 'deploy-local.sh');   // a mutation run points this at a copy
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pdl-')));
const LIVE = join(BASE, 'live'), STATE = join(BASE, 'state'), APPS = join(BASE, 'Applications'), BIN = join(BASE, 'bin');
const WARROOM = join(BASE, 'warroom');   // the War Room base the whiteboard's starter reads (never ~/.local/share/warroom)
const live0 = [join(homedir(), 'computer-mcp-remote'), join(homedir(), '.local', 'state'), '/Applications'];
if ([LIVE, STATE, APPS].some(p => !p.startsWith(BASE) || live0.some(l => p === l || p.startsWith(l + '/')))) { console.error('pre-flight: not isolated - aborting'); process.exit(2); }
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const git = (...a) => execFileSync('git', ['-C', LIVE, ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const LIVE_SCRIPT = join(LIVE, 'mcp-server', 'remote', 'deploy-local.sh');

// ---------- a throw-away live folder ----------
mkdirSync(join(LIVE, 'remote-panel'), { recursive: true }); mkdirSync(join(LIVE, 'whiteboard')); mkdirSync(join(LIVE, 'mcp-server', 'remote'), { recursive: true });
mkdirSync(join(STATE, 'remote'), { recursive: true }); mkdirSync(APPS); mkdirSync(BIN);
execFileSync('git', ['init', '-q', LIVE]);
writeFileSync(join(LIVE, '.gitignore'), 'remote-panel/build/\n.build/\n');
// as the repository had it while the whiteboard was in the tree: the folder's own ignore file hid its web build (dist/)
writeFileSync(join(LIVE, 'whiteboard', '.gitignore'), 'node_modules/\ndist/\n');
mkdirSync(join(LIVE, 'helper', 'Sources'), { recursive: true }); writeFileSync(join(LIVE, 'helper', 'Sources', 'a.swift'), '// helper v1\n');
// the whiteboard build fails while a flag file OUTSIDE the repo exists (D14: a failure that a re-run can get past)
const FLAG = join(BASE, 'build-fail.flag');
writeFileSync(join(LIVE, 'whiteboard', 'package.json'), JSON.stringify({ name: 'wb', version: '0.0.0', scripts: { build: 'test ! -e ../../build-fail.flag' } }));
writeFileSync(join(LIVE, 'mcp-server', 'remote', 'x.js'), 'export const x = 1;\n');
// the stand-in for remote-panel/build.sh: the same «build aside, keep the old one as .previous» as the real one, ad-hoc signed
// (in this temp folder only), and its marker says which commit built it. Marker «unsigned» = a build that does not verify.
writeFileSync(join(LIVE, 'remote-panel', 'build.sh'), `#!/bin/bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; OUT="$HERE/build"; APP="$OUT/Computer MCP Remote.app"; NEW="$OUT/.stage/Computer MCP Remote.app"
if [ "$(cat "$HERE/marker.txt")" = buildfail ]; then echo "stand-in build fails" >&2; exit 7; fi
rm -rf "$OUT/.stage"; mkdir -p "$NEW/Contents/MacOS" "$NEW/Contents/Resources"
cp /usr/bin/true "$NEW/Contents/MacOS/ComputerMCPRemote"
cp "$HERE/marker.txt" "$NEW/Contents/Resources/marker.txt"
printf '%s' '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>dk.agent360.computer-mcp.remote.test</string><key>CFBundleExecutable</key><string>ComputerMCPRemote</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>' > "$NEW/Contents/Info.plist"
[ "$(cat "$HERE/marker.txt")" = unsigned ] || codesign -s - --force "$NEW" 2>/dev/null
[ -d "$APP" ] && { rm -rf "$APP.previous"; mv "$APP" "$APP.previous"; }
mv "$NEW" "$APP"; rm -rf "$OUT/.stage"
`); chmodSync(join(LIVE, 'remote-panel', 'build.sh'), 0o755);
// the script under test goes into every commit (the target's copy takes over after the switch). Commit B's copy says so in
// its step 6; commit O carries a script from before r1 (no --after-switch) that must never be run.
const src = readFileSync(SCRIPT, 'utf8');
const STEP6 = 'echo "6. Put the panel in $(L Programmer Applications): $INSTALLED (the one there is replaced)"';
if (src.split(STEP6).length !== 2) { console.error('calibration: step 6\'s line is not in the script once'); process.exit(2); }
const srcB = src.replace(STEP6, `${STEP6}\necho "   (this is the script of commit B)"`);
const commit = (marker, script) => {
  writeFileSync(join(LIVE, 'remote-panel', 'marker.txt'), marker);
  writeFileSync(LIVE_SCRIPT, script); chmodSync(LIVE_SCRIPT, 0o755);
  git('add', '-A'); git('commit', '-q', '-m', marker); return git('rev-parse', 'HEAD');
};
const A = commit('A', src), B = commit('B', srcB), C = commit('unsigned', src);
const O = commit('O', '#!/bin/bash\necho OLD-SCRIPT-RAN\nexit 3\n');
const F = commit('buildfail', src);                                           // D11: its panel build fails after the switch
const OF = commit('OF', '#!/bin/bash\necho OLD-SCRIPT-RAN\nexit 3\n');          // D14: a target older than r1 (like 1ed4e4f)
mkdirSync(join(LIVE, 'test'), { recursive: true });
writeFileSync(join(LIVE, 'test', 'remote-robust.mjs'), 'console.log("quick check fails"); process.exit(1);\n');
const Q = commit('Q', src);                                                   // D12: its quick check (step 7) fails after the swap
// D15 (#1200): a commit WITHOUT a whiteboard/ folder (the whiteboard is installed separately); its quick check passes again
git('rm', '-r', '-q', 'whiteboard');
writeFileSync(join(LIVE, 'test', 'remote-robust.mjs'), 'console.log("quick check ok");\n');
// ...with the repository's REAL ignore rules from here on (25/11, release review: whiteboard/dist lost its rule with the folder's
// own ignore file), and a helper/ that differs from the commits before it
writeFileSync(join(LIVE, '.gitignore'), 'remote-panel/build/\n' + readFileSync(join(ROOT, '.gitignore'), 'utf8'));
writeFileSync(join(LIVE, 'helper', 'Sources', 'a.swift'), '// helper v2\n');
const N = commit('N', src);
// D16: three commits after N that differ only in mcp-server's lock file - new, then the package's own version line, then a dependency
const lock = (v, extra = {}) => JSON.stringify({ name: 'm', version: v, lockfileVersion: 3, requires: true, packages: { '': { name: 'm', version: v }, ...extra } }, null, 2) + '\n';
writeFileSync(join(LIVE, 'mcp-server', 'package.json'), JSON.stringify({ name: 'm', version: '1.0.0' }) + '\n');
writeFileSync(join(LIVE, 'mcp-server', 'package-lock.json'), lock('1.0.0'));
const P1 = commit('P1', src);
writeFileSync(join(LIVE, 'mcp-server', 'package-lock.json'), lock('1.0.1'));
const P2 = commit('P2', src);
writeFileSync(join(LIVE, 'mcp-server', 'package-lock.json'), lock('1.0.1', { 'node_modules/x': { version: '2.0.0', resolved: 'https://registry.npmjs.org/x/-/x-2.0.0.tgz', integrity: 'sha512-x' } }));
const P3 = commit('P3', src);
// D17 (R3 B1): FE is a target like fe76cdc - whiteboard/ in the tree, its starter picks the release in <warroom>/current
// (chooseRelease), and a deploy-local.sh with --after-switch but step 4 by `git diff` of the lock file (no same_deps), which
// says so when it runs. CAND has no whiteboard/ and a lock file that differs from FE's only in the version line.
const SD_DEF = /^same_deps\(\) \{\n[\s\S]*?\n\}\n/m, SD_CALL = '! same_deps "$d"', STEP4 = 'echo "4. Dependencies (where the lock file changed, or anything is missing - 8/11: a cleanup job had deleted them)"';
if ((src.match(new RegExp(SD_DEF.source, 'gm')) || []).length !== 1 || src.split(SD_CALL).length !== 2 || src.split(STEP4).length !== 2) { console.error('calibration: same_deps or step 4 is not in the script once'); process.exit(2); }
const srcFE = src.replace(SD_DEF, '').replace(SD_CALL, '! git -C "$LIVE" diff --quiet "$CUR" "$TARGET" -- "$d/package-lock.json" 2>/dev/null')
  .replace(STEP4, `${STEP4}\necho "   (this is the script of commit FE)"`);
const xdep = { 'node_modules/x': { version: '2.0.0', resolved: 'https://registry.npmjs.org/x/-/x-2.0.0.tgz', integrity: 'sha512-x' } };
writeFileSync(join(LIVE, '.gitignore'), 'remote-panel/build/\n.build/\n');
mkdirSync(join(LIVE, 'whiteboard', 'server'), { recursive: true });
writeFileSync(join(LIVE, 'whiteboard', '.gitignore'), 'node_modules/\ndist/\n');
writeFileSync(join(LIVE, 'whiteboard', 'package.json'), JSON.stringify({ name: 'wb', version: '0.0.0', scripts: { build: 'test ! -e ../../build-fail.flag' } }));
writeFileSync(join(LIVE, 'whiteboard', 'package-lock.json'), JSON.stringify({ name: 'wb', version: '0.0.0', lockfileVersion: 3, packages: { '': { name: 'wb', version: '0.0.0' } } }) + '\n');
writeFileSync(join(LIVE, 'whiteboard', 'server', 'main.js'), 'export function chooseRelease(env = process.env) { /* the starter: the release in current when it is valid */ }\n');
writeFileSync(join(LIVE, 'mcp-server', 'package-lock.json'), lock('0.4.1', xdep));
const FE = commit('FE', srcFE);
git('rm', '-r', '-q', 'whiteboard');
writeFileSync(join(LIVE, '.gitignore'), 'remote-panel/build/\n' + readFileSync(join(ROOT, '.gitignore'), 'utf8'));
writeFileSync(join(LIVE, 'mcp-server', 'package-lock.json'), lock('0.5.0', xdep));
const CAND = commit('CAND', src);
git('checkout', '-q', '--detach', A);
execFileSync(join(LIVE, 'remote-panel', 'build.sh'));                        // the panel A that runs «today»
// what earlier builds left in the folder, untracked: the whiteboard's web build and a built helper (D15)
mkdirSync(join(LIVE, 'whiteboard', 'dist'), { recursive: true }); writeFileSync(join(LIVE, 'whiteboard', 'dist', 'app.js'), '// built\n');
const HELPER_BUILT = join(LIVE, 'helper', '.build', 'release', 'cmcp-helper');
mkdirSync(dirname(HELPER_BUILT), { recursive: true }); writeFileSync(HELPER_BUILT, 'built from helper v1\n');
const readOr = (f) => { try { return readFileSync(f, 'utf8'); } catch { return null; } };
// what lies in Applications today: an older panel with a file the new build does not have
const OLD = join(APPS, 'Computer MCP Remote.app');
const fakeOld = () => {
  rmSync(OLD, { recursive: true, force: true });
  mkdirSync(join(OLD, 'Contents', 'Resources'), { recursive: true });
  writeFileSync(join(OLD, 'Contents', 'Resources', 'marker.txt'), 'old'); writeFileSync(join(OLD, 'Contents', 'Resources', 'only-in-old.txt'), 'x');
};
fakeOld();

// B1: the staging receipt staging.sh would write - in the default folder (<state root>/staging), with the canonical diff
// (the same options as canon_diff in staging.sh and deploy-local.sh; test/remote-staging.mjs proves the two scripts agree)
const RECEIPTS = join(STATE, 'staging');
const CANON = ['-c', 'core.quotepath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.relative=false', 'diff', '--no-color',
  '--no-ext-diff', '--no-textconv', '--full-index', '--binary', '--no-renames', '--diff-algorithm=myers', '--indent-heuristic', '--inter-hunk-context=0', '-U3',
  '--submodule=short', '--src-prefix=a/', '--dst-prefix=b/', '-O/dev/null'];
const writeReceipt = (target, over = {}) => {
  const base = over.base ?? git('rev-parse', 'HEAD');
  const d = execFileSync('git', ['-C', LIVE, ...CANON, base, target, '--']);
  mkdirSync(RECEIPTS, { recursive: true });
  // review S1: the suite record staging.sh puts beside the receipt, named by sha256
  const sfile = join(RECEIPTS, `${target}.suite.json`), rec = { passed: 1, failed: 0, skipped: 0, total: 1, results: [], leftOut: [] };
  writeFileSync(sfile, JSON.stringify(over.record || rec));
  const suite = { passed: 1, failed: 0, skipped: 0, total: 1, file: sfile, sha256: createHash('sha256').update(readFileSync(sfile)).digest('hex'), leftOut: [] };
  const { record, ...rest } = over;
  writeFileSync(join(RECEIPTS, `${target}.json`), JSON.stringify({ v: 1, green: true, sha: target, base, diffSha256: createHash('sha256').update(d).digest('hex'), at: 'test',
    suite, liveLike: { ok: true }, ...rest, ...(rest.suite ? { suite: { ...suite, ...rest.suite } } : {}) }));
};
// the git config deploy-local.sh reads for the skubport guard (L3): our own, never the owner's ~/.gitconfig
const GCFG = join(BASE, 'gitconfig'); writeFileSync(GCFG, '');
const clearReceipts = () => rmSync(RECEIPTS, { recursive: true, force: true });
// a deploy to a commit gets its green receipt first, made against the commit the live folder is on now (as staging.sh does) -
// unless the check is about the gate itself ({ receipt: false })
const deploy = (args, env = {}, { receipt = true } = {}) => {
  if (receipt && /^[0-9a-f]{40}$/.test(args[0] || '')) writeReceipt(args[0]);
  const r = spawnSync('/bin/bash', [SCRIPT, ...args], { encoding: 'utf8', timeout: 240_000,
    env: { ...process.env, CMCP_LANGUAGE: 'da', CMCP_LIVE: LIVE, CMCP_STATE_ROOT: STATE, CMCP_APPS_DIR: APPS, CMCP_STAGING_RECEIPTS: RECEIPTS, GIT_CONFIG_GLOBAL: GCFG, CMCP_WARROOM_BASE: WARROOM, ...env } });   // #1199: the texts read here are the Danish choice («Programmer», «procesværn»)
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
};
const marker = () => { try { return readFileSync(join(OLD, 'Contents', 'Resources', 'marker.txt'), 'utf8'); } catch { return null; } };
const verifies = (app) => spawnSync('codesign', ['--verify', '--strict', app]).status === 0;
const hidden = () => readdirSync(APPS).filter(f => f.startsWith('.'));
const hist = () => (existsSync(join(STATE, 'remote', 'deploy-history.log')) ? readFileSync(join(STATE, 'remote', 'deploy-history.log'), 'utf8').trim().split('\n') : []);
const wayBack = (out) => out.split('\n').filter(l => l.startsWith('Way back:'));
const wayBackOk = (out) => wayBack(out).length === 1 && wayBack(out)[0].startsWith(`Way back: ${LIVE_SCRIPT} --rollback`) && !out.includes(`Way back: ${SCRIPT} `);

// ---------- B1: the staging gate (before anything else: HEAD A, panel «old», no history) ----------
const backups = () => (existsSync(join(STATE, 'backups')) ? readdirSync(join(STATE, 'backups')).length : 0);
const untouched = () => git('rev-parse', 'HEAD') === A && hist().length === 0 && backups() === 0 && marker() === 'old' && hidden().length === 0;
clearReceipts();
const g1 = deploy([B], {}, { receipt: false });
check('G1 no staging receipt for B: STOP, non-zero, and nothing changed (HEAD A, no history line, no backup, the panel untouched)',
  g1.code !== 0 && g1.out.includes(`STOP: no staging receipt for ${B}`) && g1.out.includes('staging.sh') && untouched() && !/1\. Back up/.test(g1.out), g1.out.slice(-500));
writeReceipt(B, { sha: C });
const g2 = deploy([B], {}, { receipt: false });
check('G2 a receipt file for B that names another commit: refused, nothing changed', g2.code !== 0 && /is not a staging receipt for/.test(g2.out) && untouched(), g2.out.slice(-400));
writeReceipt(B, { diffSha256: '0'.repeat(64) });
const g3 = deploy([B], {}, { receipt: false });
check('G3 a receipt whose diff sha256 is not the diff A..B now: refused («not the one staging measured»), nothing changed', g3.code !== 0 && /is not the one staging measured/.test(g3.out) && untouched(), g3.out.slice(-400));
writeReceipt(B, { base: C });
const g4 = deploy([B], {}, { receipt: false });
check('G4 a receipt made against another live commit (C, not A): refused, it names both, nothing changed', g4.code !== 0 && g4.out.includes(`was made against ${C}, but the live folder is on ${A}`) && untouched(), g4.out.slice(-400));
writeReceipt(B, { green: false });
const g5a = deploy([B], {}, { receipt: false });
writeReceipt(B, { suite: { passed: 3, failed: 1, skipped: 0 } });
const g5b = deploy([B], {}, { receipt: false });
check('G5 a receipt that is not green (green false, or a failed test): refused, nothing changed', g5a.code !== 0 && g5b.code !== 0 && /is not green/.test(g5a.out) && /is not green/.test(g5b.out) && untouched(), `${g5a.out.slice(-200)} | ${g5b.out.slice(-200)}`);
clearReceipts();
const g6 = deploy([B, '--dry-run'], {}, { receipt: false });
check('G6 --dry-run without a receipt says the same STOP and exits non-zero (a dry run of a deploy that would be refused is no green light)', g6.code !== 0 && g6.out.includes(`STOP: no staging receipt for ${B}`) && untouched(), g6.out.slice(-300));
writeReceipt(B);
const g0 = deploy([B, '--dry-run'], {}, { receipt: false });
check('G0 (calibration) with the green receipt, made against A, the same dry run passes the gate and says so', g0.code === 0 && g0.out.includes(`Staging receipt: green for ${B}, against ${A}`) && untouched(), g0.out.slice(-300));
check('G0 ...and shows what the receipt says before it goes on: when, how many tests passed, what was left out, the suite record (review S1)',
  /Staging receipt .*\.json:\n(  NOT signed.*\n)?  made test · 1 of 1 tests passed, 0 skipped \(a skip proves nothing\)/.test(g0.out) && g0.out.includes('suite record: ') && g0.out.includes('left out of the suite:'), g0.out.slice(-500));
check('G0 ...and says the receipt is not signed: a process guard, not a wall (review of ef6e666, F2)', /NOT signed: anything running as you can write a receipt - this is a process guard \(procesværn, ikke en mur\)/.test(g0.out), g0.out.slice(-500));
// ---------- review 21/11: S1 (a receipt that is not a staging run's), S4, S2, L3 ----------
const { symlinkSync: sym } = await import('node:fs');
const other = join(BASE, 'elsewhere.json'); writeFileSync(other, readFileSync(join(RECEIPTS, `${B}.json`))); rmSync(join(RECEIPTS, `${B}.json`)); sym(other, join(RECEIPTS, `${B}.json`));
const g9 = deploy([B, '--dry-run'], {}, { receipt: false });
rmSync(join(RECEIPTS, `${B}.json`));   // the symlink goes (a write would go through it)
writeReceipt(B, { suite: { total: 0, passed: 0 } });
const g10 = deploy([B, '--dry-run'], {}, { receipt: false });
writeReceipt(B); writeFileSync(join(RECEIPTS, `${B}.suite.json`), JSON.stringify({ passed: 1, failed: 0, skipped: 0, total: 1, edited: true }));
const g11a = deploy([B, '--dry-run'], {}, { receipt: false });
writeReceipt(B); rmSync(join(RECEIPTS, `${B}.suite.json`));
const g11b = deploy([B, '--dry-run'], {}, { receipt: false });
writeReceipt(B, { green: 'true' });
const g12a = deploy([B, '--dry-run'], {}, { receipt: false });
writeReceipt(B, { suite: { failed: '0' } });
const g12b = deploy([B, '--dry-run'], {}, { receipt: false });
writeReceipt(B, { record: { passed: 1, failed: 1, skipped: 0, total: 2 } });
const g12c = deploy([B, '--dry-run'], {}, { receipt: false });
check('G9-G12 (review S1) refused, nothing changed: a receipt that is a symlink; one that ran no tests; a suite record edited or missing; types that are not the real ones (green "true", failed "0"); a record that says something else',
  [g9, g10, g11a, g11b, g12a, g12b, g12c].every(r => r.code !== 0) && /is a symlink/.test(g9.out) && /ran no tests/.test(g10.out) && /is not the one the receipt names/.test(g11a.out)
  && /is not there/.test(g11b.out) && /is not green/.test(g12a.out) && /is not green/.test(g12b.out) && /does not say what the receipt says/.test(g12c.out) && untouched(),
  [g9, g10, g11a, g11b, g12a, g12b, g12c].map(r => r.out.split('\n').filter(l => /STOP/.test(l)).join('').slice(0, 90)).join(' | '));
// ---------- review of ef6e666 (21/11): F2 (live-like not green, nothing passed), F4/F5 (the helper on another line) ----------
writeReceipt(B, { liveLike: { ok: false } });
const g15a = deploy([B, '--dry-run'], {}, { receipt: false });
writeReceipt(B, { liveLike: undefined });
const g15b = deploy([B, '--dry-run'], {}, { receipt: false });
check('G15 (F2) a receipt whose live-like run was not green (ok false), or that does not say: refused, nothing changed',
  g15a.code !== 0 && g15b.code !== 0 && /does not say the live-like run was green/.test(g15a.out) && /does not say the live-like run was green/.test(g15b.out) && untouched(), `${g15a.out.slice(-160)} | ${g15b.out.slice(-160)}`);
writeReceipt(B, { suite: { total: 3, passed: 0, skipped: 3 }, record: { passed: 0, failed: 0, skipped: 3, total: 3 } });
const g16a = deploy([B, '--dry-run'], {}, { receipt: false });
writeReceipt(B, { suite: { total: 3, passed: 2, skipped: 1, list: [{ file: 'remote-a.mjs', outcome: 'passed' }, { file: 'remote-skip-x.mjs', outcome: 'skipped' }, { file: 'remote-b.mjs', outcome: 'passed' }] },
  record: { passed: 2, failed: 0, skipped: 1, total: 3 } });
const g16b = deploy([B, '--dry-run'], {}, { receipt: false });
check('G16 (F2) a receipt where no test passed (0 of 3, all skipped): refused; one with 2 passed and 1 skipped passes and NAMES the skipped test',
  g16a.code !== 0 && /ran no tests, or not all of them passed/.test(g16a.out) && g16b.code === 0 && /SKIPPED \(not measured\): remote-skip-x\.mjs$/m.test(g16b.out) && untouched(), `${g16a.out.slice(-160)} | ${g16b.out.split('\n').filter(l => /SKIPPED|STOP/.test(l)).join(' ')}`);
// G18 (25/11, release review R3): what staging could not measure is said at the deploy - the tests that need an installed whiteboard
writeReceipt(B, { suite: { unmeasured: [{ file: 'whiteboard-starter-release.mjs', why: 'UMÅLT: no whiteboard release: /x/current is not there (ENOENT) - not run, neither passed nor failed' }, { file: 'remote-tavle-mcp.mjs', why: 'UMÅLT: the same' }] } });
const g18 = deploy([B, '--dry-run'], {}, { receipt: false });
check('G18 a receipt that names tests staging could not measure (no whiteboard installed): the deploy goes on and NAMES them; a receipt without any says nothing about it',
  g18.code === 0 && /^  NOT MEASURED \(these need an installed whiteboard and did not run\): whiteboard-starter-release\.mjs, remote-tavle-mcp\.mjs$/m.test(g18.out) && !/NOT MEASURED/.test(g16b.out) && untouched(),
  g18.out.split('\n').filter(l => /NOT MEASURED|STOP/.test(l)).join(' | ') || g18.out.slice(-200));
writeReceipt(B);
const gateLine = `!${join(LIVE, 'mcp-server', 'remote', 'skubport-helper')} --panel-key=x`;
writeFileSync(GCFG, `[credential "https://gist.github.com"]\n\thelper =\n\thelper = ${gateLine}\n`);
const g17a = deploy([B, '--dry-run'], {}, { receipt: false });
writeFileSync(GCFG, `[credential]\n\thelper = ${gateLine}\n`);
const g17b = deploy([B, '--dry-run'], {}, { receipt: false });
writeFileSync(GCFG, '');
check('G17 (F4/F5) skubport-helper only on gist.github.com, or as credential.helper without a URL, and the target does not have it: refused, and it names the line',
  g17a.code !== 0 && g17b.code !== 0 && /GitHub would get no login/.test(g17a.out) && /credential\.https:\/\/gist\.github\.com\.helper/.test(g17a.out)
  && /GitHub would get no login/.test(g17b.out) && /\(credential\.helper\)/.test(g17b.out) && untouched(), `${g17a.out.slice(-200)} | ${g17b.out.slice(-200)}`);
git('tag', '-a', '-m', 'release', 'vB', B);
writeReceipt(B);
const g13 = deploy(['vB', '--dry-run'], {}, { receipt: false });
check('G13 (review S4) an annotated tag is the commit it names: `deploy-local.sh vB` finds B\'s receipt', g13.code === 0 && g13.out.includes(`Deploy: ${A} -> ${B}`) && g13.out.includes(`green for ${B}`), g13.out.slice(-300));
writeFileSync(GCFG, `[credential "https://github.com"]\n\thelper =\n\thelper = !${join(LIVE, 'mcp-server', 'remote', 'skubport-helper')} --panel-key=x\n`);
const g14 = deploy([B, '--dry-run'], {}, { receipt: false });
writeFileSync(GCFG, '');
check('G14 (review L3) git\'s GitHub login goes through skubport-helper and the target does not have it: refused before anything changed, and it gives the way back',
  g14.code !== 0 && /GitHub would get no login/.test(g14.out) && /gh auth git-credential/.test(g14.out) && untouched(), g14.out.slice(-400));
clearReceipts();

// ---------- D1 dry run ----------
const d1 = deploy([B, '--dry-run']);
check('D1 --dry-run: exit 0, shows step 6 «Put the panel in Programmer» with ditto into the temp Applications',
  d1.code === 0 && d1.out.includes(`6. Put the panel in Programmer: ${APPS}/Computer MCP Remote.app`) && /\[dry-run\] rm -rf .*ditto .*remote-panel\/build\/Computer MCP Remote\.app/.test(d1.out), d1.out.slice(-900));
check('D1 ...and «Next (the owner)» says to open it from Programmer (not from the build folder)', d1.out.includes(`open it from ${APPS}`) && !/open it again from .*remote-panel\/build/.test(d1.out), d1.out.split('\n').filter(l => /Next/.test(l)).join(' | '));
check('D1 ...it says that steps 4-7 run with the target\'s own script (the live folder\'s), and the way back is that script, not the started copy',
  d1.out.includes(`[dry-run] exec /bin/bash '${LIVE_SCRIPT}' --after-switch`) && wayBackOk(d1.out), wayBack(d1.out).join(' | '));
check('D1 ...nothing changed: the old panel in Applications is untouched, HEAD still A, no history line', marker() === 'old' && existsSync(join(OLD, 'Contents', 'Resources', 'only-in-old.txt')) && git('rev-parse', 'HEAD') === A && hist().length === 0 && hidden().length === 0);

// ---------- D2 real deploy ----------
const d2 = deploy([B]);
const BUILT = join(LIVE, 'remote-panel', 'build', 'Computer MCP Remote.app');
check('D2 deploy B: exit 0, and the panel in Applications is the new build (marker B)', d2.code === 0 && marker() === 'B', d2.out.slice(-700));
check('D2 ...the same executable as the build, and its signature verifies', readFileSync(join(OLD, 'Contents', 'MacOS', 'ComputerMCPRemote')).equals(readFileSync(join(BUILT, 'Contents', 'MacOS', 'ComputerMCPRemote'))) && verifies(OLD));
check('D2 ...replaced, not merged: the old copy\'s extra file is gone', !existsSync(join(OLD, 'Contents', 'Resources', 'only-in-old.txt')));
check('D2 ...no hidden half-copies left in Applications', hidden().length === 0, hidden().join(','));
check('D2 ...the build folder still has its own copy (and A as .previous)', readFileSync(join(BUILT, 'Contents', 'Resources', 'marker.txt'), 'utf8') === 'B'
  && readFileSync(join(`${BUILT}.previous`, 'Contents', 'Resources', 'marker.txt'), 'utf8') === 'A');
check('D2 (r1 middel 1) steps 4-7 ran with the TARGET\'s script (B\'s step 6 says so), once; the started script did steps 1-3',
  d2.out.split('(this is the script of commit B)').length === 2 && d2.out.indexOf('3. Switch the live folder') < d2.out.indexOf('(this is the script of commit B)')
  && (d2.out.match(/^6\. Put the panel in Programmer/gm) || []).length === 1, d2.out.slice(-900));
check('D2 ...«Way back» names the live folder\'s own deploy-local.sh --rollback, never the copy that was started', wayBackOk(d2.out), wayBack(d2.out).join(' | '));

// ---------- G8 a resumed run (already on B) needs its receipt too ----------
clearReceipts();
const histG8 = hist().length;
const g8a = deploy([B], {}, { receipt: false });
writeReceipt(B, { base: A, diffSha256: 'f'.repeat(64) });
const g8b = deploy([B], {}, { receipt: false });
check('G8 a resumed run on B without a receipt, or with one whose diff is not A..B: refused before the build, the history unchanged',
  g8a.code !== 0 && g8a.out.includes(`STOP: no staging receipt for ${B}`) && g8b.code !== 0 && /is not the one staging measured/.test(g8b.out) && hist().length === histG8 && !/^4\. Dependencies/m.test(g8a.out + g8b.out), `${g8a.out.slice(-200)} | ${g8b.out.slice(-200)}`);
writeReceipt(B, { base: A });   // the receipt D2's deploy had (made against A) - a resumed run accepts it, its diff A..B is the same

// ---------- D7 resumed on the commit already in place ----------
fakeOld();
mkdirSync(join(APPS, '.Computer MCP Remote.app.new-111', 'Contents'), { recursive: true });
mkdirSync(join(APPS, '.Computer MCP Remote.app.replaced-222', 'Contents'), { recursive: true });
const d7 = deploy([B], {}, { receipt: false });
check('D7 (review mutant c) a deploy resumed on B (already in place) still puts B\'s panel in Programmer, replacing what lies there',
  d7.code === 0 && /Already on/.test(d7.out) && marker() === 'B' && verifies(OLD) && !existsSync(join(OLD, 'Contents', 'Resources', 'only-in-old.txt')), d7.out.slice(-700));
check('D7 (r1 lav 5) ...hidden .new-*/.replaced-* copies from an interrupted run are gone', hidden().length === 0, hidden().join(','));

// ---------- D3 rollback ----------
clearReceipts();   // G7: the way back never needs a staging receipt
const d3 = deploy(['--rollback']);
check('D3 (G7) --rollback, with no staging receipt anywhere: exit 0, HEAD back on A, and the PREVIOUS panel (A) is in Applications', d3.code === 0 && !existsSync(RECEIPTS) && git('rev-parse', 'HEAD') === A && marker() === 'A' && verifies(OLD) && hidden().length === 0, d3.out.slice(-700));
// review S2 (21/11): a rollback goes only to a commit that has stood live - a forged last line pointing at C is refused.
// del 5 (22/11): one line per rule. The old S2 took either refusal, and its forged line had no state backup, so the backup rule alone
// refused it: a mutant without the «never stood live» rule survived (MV14, on B1 alone 07e42b0 and on the integration dcf47f9).
{
  const HF = join(STATE, 'remote', 'deploy-history.log'), keep = readFileSync(HF, 'utf8');
  const BK = join(STATE, 'backups', 'remote-state-20990101-000000.tgz');
  if (existsSync(BK)) { console.error('calibration: a state backup for 20990101-000000 exists already'); process.exit(2); }
  writeFileSync(HF, keep + `20990101-000000 ${A} ${C}\n`);
  const s2n = deploy(['--rollback', '--dry-run']);                        // no backup under its time stamp: only the backup rule can refuse it
  mkdirSync(dirname(BK), { recursive: true }); writeFileSync(BK, 'a stand-in: the file only has to exist\n');
  const s2 = deploy(['--rollback', '--dry-run']);                         // WITH one: only «never stood live» can refuse it
  rmSync(BK, { force: true }); writeFileSync(HF, keep);
  check('S2 (review) --rollback by a forged history line to C (never live) that HAS a state backup under its time stamp: refused because C never stood live, nothing changed', s2.code !== 0 && s2.out.includes(`the rollback target ${C} has never stood live`) && git('rev-parse', 'HEAD') === A, s2.out.slice(-300));
  check('S2n (review) ...the same forged line WITHOUT a state backup from a deploy: refused because the line has none, nothing changed', s2n.code !== 0 && /has no state backup from its deploy/.test(s2n.out) && git('rev-parse', 'HEAD') === A, s2n.out.slice(-300));
}
check('D3 (r1) ...after the resumed deploy (D7), build/.previous was B\'s own rebuild: the rollback says so and builds A from its source',
  /build\/\.previous is not recorded as .* - building .* from its source instead/.test(d3.out), d3.out.slice(-700));

// ---------- D4 Applications not writable ----------
const histBefore = hist().length;
chmodSync(APPS, 0o555);
const d4 = deploy([B]);
chmodSync(APPS, 0o755);
check('D4 Applications not writable: STOP before anything changed (HEAD still A, no new history line, panel A untouched)',
  d4.code !== 0 && /is not a folder this user can write to/.test(d4.out) && git('rev-parse', 'HEAD') === A && hist().length === histBefore && marker() === 'A', d4.out.slice(-400));

// ---------- D5 a copy that does not verify, after a run that died between the two renames ----------
renameSync(OLD, join(APPS, '.Computer MCP Remote.app.replaced-333'));        // the panel A is only in the hidden copy now
mkdirSync(join(APPS, '.Computer MCP Remote.app.new-334', 'Contents'), { recursive: true });
const d5 = deploy([C]);
check('D5 a build that does not verify: the deploy stops (non-zero), the panel in Applications is A, nothing hidden left',
  d5.code !== 0 && /^the copy in .* does not verify - the panel there is unchanged$/m.test(d5.out) && marker() === 'A' && verifies(OLD) && hidden().length === 0, d5.out.slice(-500));
check('D5 (r1 lav 5) ...the interrupted run\'s panel was put back first (said), and the failure says to run the live script with --rollback',
  /an interrupted run left no panel in .* - its previous copy goes back first/.test(d5.out) && d5.out.includes(`to go back, run ${LIVE_SCRIPT} --rollback`), d5.out.slice(-500));

// ---------- D8 a copy that verifies but is not the build ----------
// a stand-in ditto: copies, then swaps in another executable and signs again - the copy verifies, but it is not the build
writeFileSync(join(BIN, 'ditto'), `#!/bin/bash
/usr/bin/ditto "$@" || exit $?
for last; do :; done
cp /bin/echo "$last/Contents/MacOS/ComputerMCPRemote" && codesign -s - --force "$last" 2>/dev/null
`); chmodSync(join(BIN, 'ditto'), 0o755);
const d8 = deploy([B], { PATH: `${BIN}:${process.env.PATH}` });
check('D8 (review mutant d) a copy that verifies but is NOT byte-identical to the build: stops, the panel in Applications is still A, nothing hidden left',
  d8.code !== 0 && /^the copy in .* does not verify - the panel there is unchanged$/m.test(d8.out) && marker() === 'A' && verifies(OLD) && hidden().length === 0, d8.out.slice(-500));

// ---------- D9 a target whose script is older than r1 ----------
const d9 = deploy([O]);
check('D9 (r1 middel 1) a target whose script does not know --after-switch (like 1ed4e4f): it is NOT run, this script finishes, O\'s panel is in Programmer',
  d9.code === 0 && !d9.out.includes('OLD-SCRIPT-RAN') && /does not take over/.test(d9.out) && marker() === 'O' && verifies(OLD) && hidden().length === 0 && wayBackOk(d9.out), d9.out.slice(-700));

// ---------- D10 a rollback right after a deploy uses the recorded .previous ----------
const d10 = deploy(['--rollback']);
check('D10 (r1) --rollback right after deploying O: build/.previous is recorded as B\'s panel - it is put back (not rebuilt), and B is in Programmer',
  d10.code === 0 && git('rev-parse', 'HEAD') === B && marker() === 'B' && verifies(OLD) && !/not recorded/.test(d10.out) && hidden().length === 0, d10.out.slice(-700));

// ---------- D11 a step after the switch fails (delta-review lav B) ----------
const d11 = deploy([F]);
check('D11 (delta lav B) the panel build fails after the switch: non-zero, the panel in Applications is unchanged (B), and the way on is said (run the live script with F again, or --rollback)',
  d11.code !== 0 && marker() === 'B' && hidden().length === 0 && git('rev-parse', 'HEAD') === F
    && d11.out.includes(`a step after the switch failed - the live folder is on ${F}`) && d11.out.includes(`run ${LIVE_SCRIPT} ${F} again to finish, or ${LIVE_SCRIPT} --rollback`), d11.out.slice(-600));
check('D11 ...said once, and never on a run that went well or that failed6 already explained (D2, D5, D8, D9, D10)',
  d11.out.split('a step after the switch failed').length === 2 && ![d2, d5, d8, d9, d10].some(r => r.out.includes('a step after the switch failed')),
  JSON.stringify({ d11: d11.out.split('a step after the switch failed').length - 1 }));

// ---------- D12 the quick check fails AFTER the swap (review r2 M1) ----------
const d12 = deploy([Q]);
check('D12 (review r2 M1) step 7 fails after the swap: non-zero, the target\'s panel IS in Applications, and the text says so (never «unchanged») with the way back',
  d12.code !== 0 && marker() === 'Q' && hidden().length === 0 && /the quick check failed - the live folder is on [0-9a-f]+ and its panel IS in/.test(d12.out)
    && !d12.out.includes('unchanged') && d12.out.includes(`to go back, run ${LIVE_SCRIPT} --rollback`), d12.out.slice(-600));

// ---------- D13 a rollback between two r1 commits fails in step 5 (review r2 RB4) ----------
const d13 = deploy(['--rollback']);
check('D13 (review r2) a rollback to F (r1 script) that fails in the build: non-zero, Applications still Q, and the ROLLBACK text once (run the live script with --rollback again)',
  d13.code !== 0 && marker() === 'Q' && git('rev-parse', 'HEAD') === F && d13.out.split('a step after the switch failed').length === 2
    && d13.out.includes(`the live folder is back on ${F}, the panel in ${APPS} is unchanged: run ${LIVE_SCRIPT} --rollback again to finish`), d13.out.slice(-600));

// ---------- D14 a rollback to a target OLDER than r1 fails, and the printed way finishes it (review r2 M2 + L2) ----------
const d14a = deploy([OF]);                                                    // F -> OF (old script: this script runs steps 4-7)
const d14b = deploy([B]);                                                     // OF -> B: history says the way back is OF
writeFileSync(FLAG, 'x');
const live = (args, env = {}) => {                                            // as the owner runs it: the live folder's own script
  const r = spawnSync('/bin/bash', ['-c', args], { encoding: 'utf8', timeout: 240_000, env: { ...process.env, CMCP_LANGUAGE: 'da', CMCP_LIVE: LIVE, CMCP_STATE_ROOT: STATE, CMCP_APPS_DIR: APPS, CMCP_STAGING_RECEIPTS: RECEIPTS, GIT_CONFIG_GLOBAL: GCFG, CMCP_WARROOM_BASE: WARROOM, ...env } });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
};
const d14c = live(`'${LIVE_SCRIPT}' --rollback`);
const way = (d14c.out.match(/run (bash <\(git -C '[^']+' show [0-9a-f]+:mcp-server\/remote\/deploy-local\.sh\)) --rollback again to finish/) || [])[1];
check('D14 (review r2 M2) setup: deploying the old target OF and then B both went well (B in Applications)',
  d14a.code === 0 && !d14a.out.includes('OLD-SCRIPT-RAN') && d14b.code === 0 && marker() === 'B', `${d14a.out.slice(-300)} | ${d14b.out.slice(-300)}`);
check('D14 ...the rollback to OF (older than r1) fails in the build: non-zero, Applications still B, and the way on names B\'s script from git - NOT the live script (now OF\'s, without step 6)',
  d14c.code !== 0 && marker() === 'B' && git('rev-parse', 'HEAD') === OF && !!way && way.includes(`show ${B}:`) && !d14c.out.includes(`run ${LIVE_SCRIPT} --rollback again`), d14c.out.slice(-700));
const d14d = way ? live(`${way} --rollback`) : { code: -1, out: 'no way printed' };
check('D14 (review r2 L2) ...the printed way, run while the build still fails, is a resumed run: it says the way on again (not silent)',
  d14d.code !== 0 && /a step after the switch failed - the live folder is back on [0-9a-f]+/.test(d14d.out) && marker() === 'B', d14d.out.slice(-500));
rmSync(FLAG);
const d14e = way ? live(`${way} --rollback`) : { code: -1, out: 'no way printed' };
check('D14 ...and once the build can pass, the printed way finishes the rollback: exit 0, OF\'s panel is in Applications, the old script never ran',
  d14e.code === 0 && marker() === 'OF' && verifies(OLD) && hidden().length === 0 && !d14e.out.includes('OLD-SCRIPT-RAN'), d14e.out.slice(-700));

// ---------- D15 (#1200) a target without a whiteboard/ folder: no web build is tried ----------
writeFileSync(FLAG, 'x');                                                     // a web build, if one were tried, would fail now
const helperBefore15 = readOr(HELPER_BUILT);                                  // every deploy so far was between commits with the same helper/
const d15dry = deploy([N, '--dry-run']);                                      // the live folder is on OF, which HAS whiteboard/
const d15dryHead = git('rev-parse', 'HEAD');                                  // read NOW: the deploy on the next line moves it
const helperAfterDry = readOr(HELPER_BUILT);
const d15 = deploy([N]);
rmSync(FLAG);
const ASIDE = `${HELPER_BUILT}.from-${OF.slice(0, 12)}`;
check('D15 (25/11, release review R3) helper/ differs between the two commits: the built helper is moved aside before the switch, so the target\'s build makes its own - said in the dry run, done in the run',
  helperBefore15 === 'built from helper v1\n' && helperAfterDry === 'built from helper v1\n' && d15dry.out.includes(`mv -f '${HELPER_BUILT}' '${ASIDE}'`)
    && d15.code === 0 && !existsSync(HELPER_BUILT) && readOr(ASIDE) === 'built from helper v1\n', `${JSON.stringify([helperBefore15, helperAfterDry, readOr(HELPER_BUILT), readOr(ASIDE)])} · ${d15.out.slice(-300)}`);
check('D15 (25/11, release review R1 + R3) what an earlier build left in whiteboard/ (dist/) is not «uncommitted changes» once the folder has left the tree: the deploy goes through with the repository\'s own ignore rules, and the leftover is not touched',
  d15.code === 0 && readOr(join(LIVE, 'whiteboard', 'dist', 'app.js')) === '// built\n' && !/uncommitted changes/.test(d15.out), d15.out.slice(-400));
check('D15 (#1200) a target without whiteboard/: the dry run already says «whiteboard: not included … no web build» (asked of the target commit, not of the folder as it stood) and shows no web build',
  d15dry.code === 0 && d15dry.out.includes(`   whiteboard: not included in ${N} (no whiteboard/ folder) - no web build`) && !/npm run build/.test(d15dry.out) && d15dryHead === OF, d15dry.out.slice(-700));
check('D15 ...the deploy itself: exit 0, the same line, no web build tried (one would have failed here), N\'s panel is in Applications',
  d15.code === 0 && marker() === 'N' && git('rev-parse', 'HEAD') === N && d15.out.includes(`   whiteboard: not included in ${N} (no whiteboard/ folder) - no web build`) && !/npm run build/.test(d15.out)
    && !existsSync(join(LIVE, 'whiteboard', 'package.json')) && verifies(OLD) && hidden().length === 0, d15.out.slice(-700));
const d15back = deploy(['--rollback']);
check('D15 ...and the way back to a commit that HAS whiteboard/ builds its web app again (the old behaviour, unchanged)',
  d15back.code === 0 && git('rev-parse', 'HEAD') === OF && /npm run build/.test(d15back.out) && !/whiteboard: not included/.test(d15back.out) && marker() === 'OF', d15back.out.slice(-700));

// ---------- D16 (25/11, release review R3) packages are installed when the dependencies changed - not for the package's own version line ----------
{ const BIN2 = join(BASE, 'bin2'), NPM_CALLS = join(BASE, 'npm-calls.txt'); mkdirSync(BIN2);
  // a stand-in npm: it records every call; `ci` and `ls` do nothing (there is nothing to fetch here), anything else goes to the real npm
  writeFileSync(join(BIN2, 'npm'), `#!/bin/bash\necho "$(basename "$PWD")|$*" >> '${NPM_CALLS}'\ncase "$1" in ci|ls) exit 0 ;; esac\nPATH="\${PATH#${BIN2}:}" exec npm "$@"\n`); chmodSync(join(BIN2, 'npm'), 0o755);
  const calls = () => (readOr(NPM_CALLS) || '').split('\n').filter(Boolean), ci = () => calls().filter(c => c === 'mcp-server|ci --no-audit --no-fund').length;
  const withNpm = { PATH: `${BIN2}:${process.env.PATH}` };
  const p1 = deploy([P1], withNpm), n1 = ci();        // from OF, which has no lock file to compare with
  const p2 = deploy([P2], withNpm), n2 = ci();        // only the package's own version line differs
  const p3 = deploy([P3], withNpm), n3 = ci();        // a dependency was added
  check('D16 a lock file that is new to the folder: the packages are installed (npm ci in mcp-server)', p1.code === 0 && n1 === 1 && git('rev-parse', 'HEAD') === P3, `${n1} · ${p1.out.slice(-300)}`);
  check('D16 only the package\'s own version line changed (every release): NO npm ci - it would empty node_modules for a change that needs no package; the folder is still asked whether anything is missing (npm ls)',
    p2.code === 0 && n2 === n1 && calls().filter(c => c === 'mcp-server|ls --depth=0').length >= 1, `${n1} -> ${n2} · ${calls().join(' ; ').slice(0, 300)}`);
  check('D16 a dependency changed: npm ci', p3.code === 0 && n3 === n2 + 1, `${n2} -> ${n3} · ${p3.out.slice(-300)}`); }

// ---------- D17 (R3 B1, 8/12-2026) the way back to a target whose step 4 has no same_deps ----------
{ const BIN3 = join(BASE, 'bin3'), CALLS = join(BASE, 'npm-calls-d17.txt'), NOCI = join(BASE, 'npm-ci-fails.flag'); mkdirSync(BIN3);
  // a stand-in npm: records every call; `ci` fails while NOCI exists (no network) and, like npm ci, leaves that folder emptied
  // (a flag), so `ls` fails there until a `ci` goes through; otherwise `ls` says all is there and `ci` does nothing
  const EMPTIED = join(BASE, 'npm-emptied-');
  writeFileSync(join(BIN3, 'npm'), `#!/bin/bash\nd="$(basename "$PWD")"\necho "$d|$*" >> '${CALLS}'\ncase "$1" in\n  ls) [ -e '${EMPTIED}'"$d" ] && exit 1; exit 0 ;;\n  ci) if [ -e '${NOCI}' ]; then : > '${EMPTIED}'"$d"; echo "npm error code ENOTCACHED (stand-in)" >&2; exit 1; fi; rm -f '${EMPTIED}'"$d"; exit 0 ;;\nesac\nPATH="\${PATH#${BIN3}:}" exec npm "$@"\n`); chmodSync(join(BIN3, 'npm'), 0o755);
  const withNpm = { PATH: `${BIN3}:${process.env.PATH}` };
  const calls = () => (readOr(CALLS) || '').split('\n').filter(Boolean);
  // the War Room release the whiteboard runs (valid by the starter's rule: SHA, ROEGTEST_OK, its service, ws, @tldraw/sync-core)
  const { symlinkSync } = await import('node:fs');
  const REL = join(WARROOM, 'releases', 'r1'), RSHA = 'ab'.repeat(20);
  for (const d of [['whiteboard', 'server'], ['whiteboard', 'node_modules', 'ws'], ['whiteboard', 'node_modules', '@tldraw', 'sync-core']]) mkdirSync(join(REL, ...d), { recursive: true });
  writeFileSync(join(REL, 'whiteboard', 'server', 'service.js'), '// the release\'s service\n');
  writeFileSync(join(REL, 'SHA'), `${RSHA}\n`); writeFileSync(join(REL, 'ROEGTEST_OK'), `${RSHA}\nsmoke test passed\n`);
  symlinkSync(REL, join(WARROOM, 'current'));
  const fe1 = deploy([FE], withNpm), cand1 = deploy([CAND], withNpm);
  check('D17 setup: P3 -> FE (FE\'s own script runs its steps 4-7) -> CAND, both exit 0, CAND\'s panel in Applications',
    fe1.code === 0 && fe1.out.includes('(this is the script of commit FE)') && cand1.code === 0 && marker() === 'CAND' && git('rev-parse', 'HEAD') === CAND, `${fe1.out.slice(-300)} | ${cand1.out.slice(-300)}`);
  writeFileSync(NOCI, 'x'); const n0 = calls().length;
  const r1 = deploy(['--rollback'], withNpm); const c1 = calls().slice(n0);
  check('D17 --rollback CAND -> FE with npm ci failing (no network) and a valid release: exit 0, HEAD FE, FE\'s panel in Applications - steps 4-7 ran with THIS script (said), never FE\'s',
    r1.code === 0 && git('rev-parse', 'HEAD') === FE && marker() === 'FE' && verifies(OLD) && hidden().length === 0
      && r1.out.includes(`${FE}'s own deploy-local.sh has no same_deps`) && !r1.out.includes('(this is the script of commit FE)'), r1.out.slice(-700));
  check('D17 ...no npm ci anywhere (mcp-server: only the version line differs, and npm ls was asked), and the bundled board is neither installed nor built: the line names the release',
    !c1.some(c => (c.split('|')[1] || '').startsWith('ci ')) && c1.includes('mcp-server|ls --depth=0') && !c1.some(c => c.startsWith('whiteboard|'))
      && r1.out.includes(`whiteboard: it runs the release in current (${RSHA.slice(0, 12)}), not the bundled board - no npm ci`) && r1.out.includes(`whiteboard: it runs the release in current (${RSHA.slice(0, 12)}) - the bundled board is not built`), c1.join(' ; '));
  // the release is not valid (its smoke test is for another sha): the bundled board is what runs, so it is installed and built,
  // as before - with npm ci failing, the way back stops in step 4 and names a script WITH same_deps (CAND's, from git)
  rmSync(NOCI); const cand2 = deploy([CAND], withNpm);
  writeFileSync(join(REL, 'ROEGTEST_OK'), `${'cd'.repeat(20)}\n`); writeFileSync(NOCI, 'x'); const n2 = calls().length;
  const r2 = live(`'${LIVE_SCRIPT}' --rollback`, withNpm); const c2 = calls().slice(n2);
  const way2 = (r2.out.match(/run (bash <\(git -C '[^']+' show [0-9a-f]+:mcp-server\/remote\/deploy-local\.sh\)) --rollback again to finish/) || [])[1];
  check('D17 a release that is not valid: the rollback still runs THIS script, tries the bundled board\'s npm ci, stops in step 4 (no network), and the way on is CAND\'s script from git - not the live one (now FE\'s, without same_deps)',
    cand2.code === 0 && r2.code !== 0 && git('rev-parse', 'HEAD') === FE && marker() === 'CAND' && r2.out.includes(`${FE}'s own deploy-local.sh has no same_deps`) && !r2.out.includes('(this is the script of commit FE)')
      && c2.includes('whiteboard|ci --no-audit --no-fund') && !c2.includes('mcp-server|ci --no-audit --no-fund') && !!way2 && way2.includes(`show ${CAND}:`), `${c2.join(' ; ')} · ${r2.out.slice(-500)}`);
  // resumed while npm ci still fails: the live folder and CUR are FE now, so the first script the way-on search reads is FE's own
  const r2b = way2 ? live(`${way2} --rollback`, withNpm) : { code: -1, out: 'no way printed' };
  const way2b = (r2b.out.match(/run (bash <\(git -C '[^']+' show [0-9a-f]+:mcp-server\/remote\/deploy-local\.sh\)) --rollback again to finish/) || [])[1];
  check('D17 ...run again while npm ci still fails (resumed on FE): stops again, and the way on is still CAND\'s script, never FE\'s (no same_deps)',
    r2b.code !== 0 && git('rev-parse', 'HEAD') === FE && !!way2b && way2b.includes(`show ${CAND}:`) && !way2b.includes(`show ${FE}:`), r2b.out.slice(-500));
  rmSync(NOCI); const n3 = calls().length;
  const r3 = way2 ? live(`${way2} --rollback`, withNpm) : { code: -1, out: 'no way printed' }; const c3 = calls().slice(n3);
  check('D17 ...the printed way, with the network back, finishes it (resumed on FE): exit 0, FE\'s panel in Applications, the bundled board built, FE\'s script never ran',
    r3.code === 0 && marker() === 'FE' && verifies(OLD) && hidden().length === 0 && c3.includes('whiteboard|run build') && !r3.out.includes('(this is the script of commit FE)'), `${c3.join(' ; ')} · ${r3.out.slice(-500)}`);
}

// ---------- D6 the default ----------
check('D6 without CMCP_APPS_DIR the panel goes to /Applications', /^APPS="\$\{CMCP_APPS_DIR:-\/Applications\}"/m.test(src) && /^INSTALLED="\$APPS\/Computer MCP Remote\.app"$/m.test(src)
  && /^LIVE_SCRIPT="\$LIVE\/mcp-server\/remote\/deploy-local\.sh"/m.test(src));

console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
