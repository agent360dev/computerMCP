// R1 F1 (review 8/12): the queue's constructor records STOP (observeStop: BEGIN IMMEDIATE) after the index build. The build was made
// to survive a write lock held past busy_timeout (4/12, test/remote-bridge-indeks.mjs I5), but observeStop was not: with the lock
// held past BOTH waits the constructor threw «database is locked» - the gateway did not start, and a chat's Stop hook ended without
// a word (main().catch -> done()), its report lost. Now a busy lock at open is passed over and said in the log (STOP is recorded
// by every claim and by the next open), and a Stop hook whose queue cannot be opened or written before its report keeps the turn
// beside the queue (hook-errors.jsonl) - for a bridge chat only, asked read-only.
// busy_timeout is cut from 5 s to 150 ms by a test-only patch of node:sqlite (this process and the hook's), so «held past both
// waits» costs no seconds: the lock is held by this process until the test lets go, never on a clock.
//   C0-C3  the queue opens while another connection holds the write lock past both waits (index build and STOP record); a STOP
//          written meanwhile is recorded by the next open, once the lock is free
//   H0     the Stop hook with the lock free: the report goes into the queue, nothing beside it (positive control)
//   H1-H2  the lock held past every wait: the hook ends (exit 0) and keeps the report beside the queue; a chat that is not a
//          bridge chat leaves nothing
//   H3-H4  the queue cannot be opened at all (a disk error at open): a bridge chat's report is kept; a chat that is not one leaves nothing
// TMPDIR="$PWD/.tmp" node --no-warnings test/remote-bridge-laast-stop.mjs        (no network, no gateway)
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = testRuntime('laast-stop-');
const DIR = run.dirs.remote, DB = join(DIR, 'bridge.sqlite'), ERRORS = join(DIR, 'hook-errors.jsonl');
// the test-only patches: 150 ms for every busy_timeout=5000 (the queue's wait) - and, for H3/H4, a queue that cannot open
const SHORT = join(run.root, 'kort-ventetid.mjs'), BROKEN = join(run.root, 'aabning-fejler.mjs');
const patch = (open) => `import { DatabaseSync } from 'node:sqlite';
const exec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (sql) {
  ${open ? "if (/journal_mode=WAL/.test(String(sql))) throw new Error('disk I/O error (test: the queue cannot be opened)');" : ''}
  return exec.call(this, String(sql).replace(/busy_timeout=5000/g, 'busy_timeout=150'));
};\n`;
writeFileSync(SHORT, patch(false));
writeFileSync(BROKEN, patch(true));
await import(pathToFileURL(SHORT).href);   // this process too: the constructor below waits 150 ms per try

const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { savedStopEpoch } = await import(join(ROOT, 'mcp-server', 'remote', 'revocation.js'));

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s*\n\s*/g, ' ⏎ ').slice(0, 300) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const kept = () => (existsSync(ERRORS) ? readFileSync(ERRORS, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const BRO = 'aaaaaaaa-1111-4222-8333-000000000001', FREMMED = 'bbbbbbbb-1111-4222-8333-000000000002';
const report = (tag) => `**Test · 🟢 færdig**\nRapport ${tag}: modulet er bygget.`;

// the queue, with the bridge chat registered and its indexes dropped (so the open under the lock meets both waits)
{ const b = new Bridge(DIR);
  b.register({ agent: 'claude', sessionId: BRO, label: 'bro-chat', waitMinutes: 0 });
  for (const n of b.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name)) b.db.exec(`DROP INDEX IF EXISTS ${n}`);
  b.close(); }

let holder = null;
const hold = () => { holder = new DatabaseSync(DB); holder.exec('BEGIN IMMEDIATE'); };
const letGo = () => { if (holder) { try { holder.exec('COMMIT'); } catch { /* none */ } holder.close(); holder = null; } };
// the hook as Claude Code runs it: JSON on stdin, exit 0; with the patch given (--import)
function stopHook(sid, body, withPatch = SHORT) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = run.spawn(process.execPath, ['--no-warnings', '--import', pathToFileURL(withPatch).href, join(ROOT, 'mcp-server', 'remote', 'bridge-hook.js'), 'claude-stop'],
      { env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'cli', CMCP_HIDDEN_RUN: '' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = ''; p.stderr.on('data', d => { err += d; });
    p.stdin.end(JSON.stringify({ session_id: sid, cwd: run.dirs.proj, last_assistant_message: body }));
    p.on('exit', (code) => resolve({ code, err, ms: Date.now() - t0 }));
  });
}

let exitCode = 1;
try {
  // ---------- C: the constructor under a held lock ----------
  hold();
  writeFileSync(join(DIR, 'status.json'), JSON.stringify({ stopEpochSeen: 7 }));   // a STOP the panel recorded while the lock was held
  let opened = false, err = '', log = '';
  const w = process.stderr.write.bind(process.stderr);
  process.stderr.write = (c, ...a) => { log += String(c); return true; };
  try { new Bridge(DIR).close(); opened = true; } catch (e) { err = String(e?.message); } finally { process.stderr.write = w; }
  check('C0 precondition: the open met the held lock at the index build (its own log line)', /queue indexes were not built/.test(log), log.trim() || err);
  check('C1 the queue opens while another connection holds the write lock past both waits (no «database is locked» thrown)', opened, err);
  check("C2 ...and says in the log that STOP's record was not checked at this open", /STOP record was not checked/.test(log), log.trim());
  letGo();
  const before = savedStopEpoch(DIR);
  new Bridge(DIR).close();
  check('C3 the STOP written meanwhile is recorded by the next open, once the lock is free', before === 0 && savedStopEpoch(DIR) === 7, `before ${before}, after ${savedStopEpoch(DIR)}`);
  rmSync(join(DIR, 'status.json'), { force: true });

  // ---------- H0: the Stop hook with the lock free ----------
  { const r = await stopHook(BRO, report('H0'));
    const b = new Bridge(DIR);
    const inQueue = b.db.prepare('SELECT COUNT(*) n FROM items WHERE session_id = ? AND body LIKE ?').get(BRO, '%Rapport H0%').n;
    b.close();
    check('H0 the lock free: the report goes into the queue, nothing beside it (positive control)', r.code === 0 && inQueue === 1 && kept().length === 0, `exit ${r.code} · ${inQueue} in the queue · ${kept().length} kept · ${r.err.trim()}`); }

  // ---------- H1-H2: the lock held past every wait ----------
  hold();
  try {
    const r1 = await stopHook(BRO, report('H1'));
    const k1 = kept().filter(x => x.session === BRO && /Rapport H1/.test(x.body));
    check('H1 the lock held past every wait: the hook ends (exit 0) and keeps the report beside the queue', r1.code === 0 && k1.length === 1, `exit ${r1.code} in ${r1.ms} ms · ${k1.length} kept · ${r1.err.trim()}`);
    const r2 = await stopHook(FREMMED, report('H2'));
    check('H2 ...a chat that is not a bridge chat leaves nothing beside the queue', r2.code === 0 && !kept().some(x => x.session === FREMMED), `exit ${r2.code} · ${kept().map(x => x.session).join(',')}`);
  } finally { letGo(); }

  // ---------- H3-H4: the queue cannot be opened at all ----------
  { const r3 = await stopHook(BRO, report('H3'), BROKEN);
    const k3 = kept().filter(x => x.session === BRO && /Rapport H3/.test(x.body));
    check('H3 the queue cannot be opened (a disk error at open): a bridge chat keeps its report beside the queue', r3.code === 0 && k3.length === 1 && /disk I\/O error/.test(k3[0]?.error || ''), `exit ${r3.code} · ${k3.length} kept · ${r3.err.trim()}`);
    const r4 = await stopHook(FREMMED, report('H4'), BROKEN);
    check('H4 ...a chat that is not a bridge chat leaves nothing', r4.code === 0 && !kept().some(x => x.session === FREMMED), `exit ${r4.code} · ${kept().map(x => x.session).join(',')}`); }

  console.log(fails.length ? `\n${fails.length} failed: ${fails.join(' ')}` : '\nall OK');
  exitCode = fails.length ? 1 : 0;
} catch (e) {
  console.log(`DUMP the test itself failed - ${e?.stack || e}`);
  exitCode = 1;
} finally {
  letGo();
  run.close();
}
process.exit(exitCode);
