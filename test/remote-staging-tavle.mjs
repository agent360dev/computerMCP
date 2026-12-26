// Integration review 21/11 F2: staging gives B8's tests the board release the LIVE board runs - or names them UMÅLT.
// B1's own runner (mcp-server/remote/staging-run.mjs suite) on a small copy with stand-in tests (they print what they got), and a
// stand-in War Room folder (CMCP_WARROOM_BASE: releases/<sha> + current -> it, as on the Mac). Nothing live is read or written.
//   S1  with a release: B8's test gets TAVLE_RELEASE = a CLONE of the release `current` points to, in the run's own state folder
//       (never the live folder: the test refuses that) - same SHA; the other tests do not get it; the live folder is untouched
//   S2  without a release (no `current`): B8's test is not run, and is named UMÅLT with why - not passed, not failed; the suite
//       is as green as the other tests
//   S3  a release the live starter would not run (ROEGTEST_OK for another SHA): UMÅLT too, with that reason
//   S4  the «SPRUNGET OVER» rule is unchanged: exit 0 + SPRUNGET OVER = skipped, exit 2 + SPRUNGET OVER = failed
//   S5  (#1200) the starter's test against a real release is on the same list (gets the clone, or is UMÅLT); a test with ONE half
//       that needs a whiteboard (remote-control-board.mjs) gets the same clone when there is one
//   S6  ...and without a release that test still RUNS: its other half is measured, it says «SPRUNGET OVER» for the rest and
//       counts as skipped - never as passed, and not as UMÅLT
// Mutants: OVERBLIK/mutanter-integration-rettelser.py.
import './ryd-op.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, symlinkSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUNNER = join(ROOT, 'mcp-server', 'remote', 'staging-run.mjs');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'stt-')));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };

// ---------- the stand-in tests ----------
const GOT = `import { existsSync, readFileSync, realpathSync } from 'node:fs'; import { join } from 'node:path';
const rel = process.env.TAVLE_RELEASE || null;
const sha = rel && existsSync(join(rel, 'SHA')) ? readFileSync(join(rel, 'SHA'), 'utf8').trim() : null;
console.log('GOT ' + JSON.stringify({ rel: rel && existsSync(rel) ? realpathSync(rel) : rel, sha, main: !!rel && existsSync(join(rel, 'whiteboard', 'server', 'main.js')) }));`;
// B8's test: what the real one does without a release - «SPRUNGET OVER» with exit 2 (test/remote-tavle-mcp.mjs:34)
const TAVLE = `${GOT}
if (!rel || !existsSync(join(rel, 'whiteboard', 'server', 'main.js'))) { console.log('SPRUNGET OVER: TAVLE_RELEASE skal pege på en tavle-mappe'); process.exit(2); }
console.log('OK stand-in board test'); process.exit(0);`;
const OTHER = `${GOT}\nconsole.log('OK another test'); process.exit(0);`;
// a test with ONE half that needs a real whiteboard (what test/remote-control-board.mjs does): it runs either way
const HALF = `${GOT}
console.log('OK the half that needs no whiteboard');
if (!rel || !existsSync(join(rel, 'whiteboard', 'server', 'main.js'))) { console.log('SPRUNGET OVER: 9 tjek (the end-to-end half)'); process.exit(0); }
console.log('OK the half with a whiteboard'); process.exit(0);`;
function copyWith(name, files) {
  const c = join(BASE, name, 'copy'); mkdirSync(join(c, 'test'), { recursive: true });
  for (const [f, text] of Object.entries(files)) writeFileSync(join(c, 'test', f), text);
  return c;
}
// ---------- a stand-in War Room folder ----------
const SHA = 'a'.repeat(39) + '7';
function warroom(name, { current = true, roegtest = SHA } = {}) {
  const w = join(BASE, name, 'warroom'), rel = join(w, 'releases', SHA.slice(0, 7));
  mkdirSync(join(rel, 'whiteboard', 'server'), { recursive: true }); mkdirSync(join(rel, 'whiteboard', 'node_modules', 'ws'), { recursive: true });
  writeFileSync(join(rel, 'SHA'), SHA + '\n'); writeFileSync(join(rel, 'ROEGTEST_OK'), roegtest + '\nok\n');
  writeFileSync(join(rel, 'whiteboard', 'server', 'main.js'), '// stand-in\n'); writeFileSync(join(rel, 'whiteboard', 'node_modules', 'ws', 'index.js'), '// stand-in\n');
  if (current) symlinkSync(rel, join(w, 'current'));
  return w;
}
/// every file under a folder with its size and mtime - the live folder must be the same after the run
const snapshot = (d) => { const out = []; const walk = (p) => { for (const n of readdirSync(p)) { const f = join(p, n); const s = statSync(f); out.push(`${f.slice(d.length)}:${s.size}:${s.mtimeMs}`); if (s.isDirectory()) walk(f); } }; walk(d); return createHash('sha256').update(out.sort().join('\n')).digest('hex'); };
function suite(name, copy, wr) {
  const st = join(BASE, name, 'state'), logs = join(BASE, name, 'logs'), out = join(BASE, name, 'out.json');
  const env = { ...process.env, TMPDIR: join(BASE, name) + '/', CMCP_WARROOM_BASE: wr };
  delete env.TAVLE_RELEASE;
  const r = spawnSync(process.execPath, ['--no-warnings', RUNNER, 'suite', copy, st, logs, out], { env, encoding: 'utf8', timeout: 300_000 });
  let s = null; try { s = JSON.parse(readFileSync(out, 'utf8')); } catch { /* none */ }
  const got = (f) => { try { const l = readFileSync(join(logs, f.replace(/\.mjs$/, '.log')), 'utf8').split('\n').find(x => x.startsWith('GOT ')); return l ? JSON.parse(l.slice(4)) : null; } catch { return null; } };
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), s, got, st };
}
const outcome = (s, f) => s?.results?.find(x => x.file === f)?.outcome ?? '(not run)';

// ---------- S1 ----------
{ const wr = warroom('s1'), before = snapshot(wr);
  const r = suite('s1', copyWith('s1', { 'remote-tavle-mcp.mjs': TAVLE, 'remote-andet.mjs': OTHER }), wr);
  const g = r.got('remote-tavle-mcp.mjs'), o = r.got('remote-andet.mjs');
  check('S1 with a release: B8\'s test ran and passed, the suite is green, nothing UMÅLT',
    r.code === 0 && outcome(r.s, 'remote-tavle-mcp.mjs') === 'passed' && r.s?.failed === 0 && r.s?.passed === 2 && (r.s?.unmeasured || []).length === 0, `exit ${r.code} · ${r.out.split('\n').slice(-3).join(' | ')}`);
  check('S1 ...with TAVLE_RELEASE = a clone in the run\'s own state folder (not the live folder), the same SHA, with the server',
    !!g?.rel && g.rel.startsWith(realpathSync(r.st) + '/') && !g.rel.startsWith(realpathSync(wr)) && g.sha === SHA && g.main === true, JSON.stringify(g));
  check('S1 ...the other test does not get TAVLE_RELEASE', o && o.rel === null, JSON.stringify(o));
  check('S1 ...and the live folder (current and its release) is untouched', snapshot(wr) === before && existsSync(join(wr, 'current'))); }

// ---------- S2 ----------
{ const wr = warroom('s2', { current: false });
  const r = suite('s2', copyWith('s2', { 'remote-tavle-mcp.mjs': TAVLE, 'remote-andet.mjs': OTHER }), wr);
  const u = (r.s?.unmeasured || []).find(x => x.file === 'remote-tavle-mcp.mjs');
  check('S2 without a release: B8\'s test is not run - not passed, not failed, not skipped - and the suite is as green as the rest',
    r.code === 0 && outcome(r.s, 'remote-tavle-mcp.mjs') === '(not run)' && r.s?.failed === 0 && r.s?.passed === 1 && r.s?.total === 1 && r.got('remote-tavle-mcp.mjs') === null, `exit ${r.code} · ${r.out.split('\n').slice(-3).join(' | ')}`);
  check('S2 ...it is named UMÅLT with why (no release at current), in the suite record and on the screen',
    !!u && /^UMÅLT: no whiteboard release: .*current is not there/.test(u.why) && /^UMÅLT +remote-tavle-mcp\.mjs - UMÅLT: no whiteboard release/m.test(r.out) && /1 UMÅLT: remote-tavle-mcp\.mjs/.test(r.out), u?.why || r.out.slice(-300)); }

// ---------- S3 ----------
{ const wr = warroom('s3', { roegtest: 'b'.repeat(40) });
  const r = suite('s3', copyWith('s3', { 'remote-tavle-mcp.mjs': TAVLE, 'remote-andet.mjs': OTHER }), wr);
  const u = (r.s?.unmeasured || []).find(x => x.file === 'remote-tavle-mcp.mjs');
  check('S3 a release the live starter would not run (ROEGTEST_OK for another SHA): UMÅLT with that reason, not run',
    r.code === 0 && !!u && /ROEGTEST_OK is for bbbbbbbbbbbb - the live starter does not run that release/.test(u.why) && outcome(r.s, 'remote-tavle-mcp.mjs') === '(not run)', u?.why || r.out.slice(-200)); }

// ---------- S4 ----------
{ const early = "console.log('SPRUNGET OVER: 1 tjek (said early)'); for (let i = 0; i < 90; i++) console.log('OK   a later check ' + i + ' ' + 'x'.repeat(60)); console.log('all 90 checks passed'); process.exit(0);";
  const inside = "console.log('OK   a line that only CONTAINS the words: SPRUNGET OVER is what a skip is called'); process.exit(0);";
  // re-read R5 6-B (25/11): a long skip line with no line break at the end, and one that arrives in two parts
  const long = "process.stdout.write('SPRUNGET OVER: 1 tjek (' + 'x'.repeat(300) + ')'); process.exit(0);";
  const parts = "process.stdout.write('SPRUNGET OVER: 1 tjek (' + 'x'.repeat(250)); setTimeout(() => { process.stdout.write('y'.repeat(120) + ')\\n'); process.exit(0); }, 400);";
  const r = suite('s4', copyWith('s4', { 'remote-spring0.mjs': "console.log('SPRUNGET OVER: x'); process.exit(0);", 'remote-spring2.mjs': "console.log('SPRUNGET OVER: x'); process.exit(2);",
    'remote-spring-tidligt.mjs': early, 'remote-spring-inde.mjs': inside, 'remote-spring-lang.mjs': long, 'remote-spring-delt.mjs': parts }), join(BASE, 's4', 'no-warroom'));
  check('S4 the «SPRUNGET OVER» rule is unchanged: exit 0 = skipped, exit 2 = failed (and the suite red)',
    outcome(r.s, 'remote-spring0.mjs') === 'skipped' && outcome(r.s, 'remote-spring2.mjs') === 'failed' && r.code === 1 && (r.s?.unmeasured || []).length === 0, JSON.stringify(r.s?.results?.map(x => [x.file, x.outcome])));
  check('S4 (25/11, release review R3) ...a skip said EARLY, with more than 4,000 characters after it, is still a skip - and the words inside another line are not one',
    outcome(r.s, 'remote-spring-tidligt.mjs') === 'skipped' && outcome(r.s, 'remote-spring-inde.mjs') === 'passed', JSON.stringify(r.s?.results?.map(x => [x.file, x.outcome])));
  check('S4 (25/11, re-read R5 6-B) ...a skip line of more than 200 characters is a skip too: last with no line break, and arriving in two parts',
    outcome(r.s, 'remote-spring-lang.mjs') === 'skipped' && outcome(r.s, 'remote-spring-delt.mjs') === 'skipped', JSON.stringify(r.s?.results?.map(x => [x.file, x.outcome]))); }

// ---------- S5 (#1200) ----------
const FILES5 = { 'whiteboard-starter-release.mjs': TAVLE, 'remote-control-board.mjs': HALF, 'remote-andet.mjs': OTHER };
{ const wr = warroom('s5');
  const r = suite('s5', copyWith('s5', FILES5), wr);
  const a = r.got('whiteboard-starter-release.mjs'), h = r.got('remote-control-board.mjs'), o = r.got('remote-andet.mjs');
  const halfLog = (() => { try { return readFileSync(join(BASE, 's5', 'logs', 'remote-control-board.log'), 'utf8'); } catch { return ''; } })();
  check('S5 with a release: the starter\'s release test and the half test both ran and passed, on the SAME clone in the run\'s state folder; the other test did not get it',
    r.code === 0 && outcome(r.s, 'whiteboard-starter-release.mjs') === 'passed' && outcome(r.s, 'remote-control-board.mjs') === 'passed' && r.s?.passed === 3 && r.s?.skipped === 0
    && !!a?.rel && a.rel === h?.rel && a.rel.startsWith(realpathSync(r.st) + '/') && a.sha === SHA && o?.rel === null && /OK the half with a whiteboard/.test(halfLog) && (r.s?.unmeasured || []).length === 0,
    JSON.stringify({ a, h, o, results: r.s?.results?.map(x => [x.file, x.outcome]) })); }

// ---------- S6 (#1200) ----------
{ const wr = warroom('s6', { current: false });
  const r = suite('s6', copyWith('s6', FILES5), wr);
  const halfLog = (() => { try { return readFileSync(join(BASE, 's6', 'logs', 'remote-control-board.log'), 'utf8'); } catch { return ''; } })();
  const um = (r.s?.unmeasured || []).map(x => x.file);
  check('S6 without a release: the starter\'s release test is not run and is UMÅLT; the half test RUNS (its first half is measured) and counts as skipped - never passed, never UMÅLT',
    r.code === 0 && outcome(r.s, 'whiteboard-starter-release.mjs') === '(not run)' && um.join(',') === 'whiteboard-starter-release.mjs'
    && outcome(r.s, 'remote-control-board.mjs') === 'skipped' && /OK the half that needs no whiteboard/.test(halfLog) && !/OK the half with a whiteboard/.test(halfLog) && r.got('remote-control-board.mjs')?.rel === null
    && r.s?.passed === 1 && r.s?.skipped === 1 && r.s?.failed === 0 && r.s?.total === 2, JSON.stringify({ um, results: r.s?.results?.map(x => [x.file, x.outcome]) })); }

console.log(fails.length ? `\nDUMPET: ${fails.length} tjek: ${fails.join('; ')}` : '\nALT BESTAAET: STAGING-TAVLE (B8\'s prøver får live-tavlens udgave som kopi, eller står som UMÅLT)');
process.exit(fails.length ? 1 : 0);
