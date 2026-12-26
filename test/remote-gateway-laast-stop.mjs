// 8/12 (review R1 F1, the gateway's half): the gateway records STOP in the queue when it starts («Persist STOP before publishing a
// new gateway status», gateway.js). With another process holding the queue's write lock past busy_timeout that record threw,
// serve() rejected and the gateway did not start - Remote stayed off. Now a busy lock is passed over and said in the log; STOP
// holds meanwhile (every claim and gated write records it under the lock before it acts), and each tick tries again, WITHOUT
// waiting, until it is recorded. Any other error still ends the start.
// busy_timeout is cut from 5 s to 150 ms in the gateway by a test-only patch of node:sqlite (--import), so «held past every wait»
// costs no seconds: this process holds the lock until the test lets go, never on a clock.
//   N1     one no-wait try with the lock held ends with «locked», and the queue's own wait is set back afterwards
//   G0-G5  the lock held while the gateway starts: it starts and answers /healthz, says in its log that STOP waits, tries again
//          each tick without waiting (the queue's wait is 150 ms here; the tries end at once), and records the STOP that came
//          while it was off once the lock is free - the same gateway, still running, with a line in its log
//   F1     any other error in that record (a disk error) still ends the start - only a busy lock is passed over
// TMPDIR="$PWD/.tmp" node --no-warnings test/remote-gateway-laast-stop.mjs        (a gateway on 127.0.0.1, port 0, tunnel none)
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime, until } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = testRuntime('gw-laast-');
const DIR = run.dirs.remote, DB = join(DIR, 'bridge.sqlite');
const { signPayload, PATHS, readJSON } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { savedStopEpoch } = await import(join(ROOT, 'mcp-server', 'remote', 'revocation.js'));

// the test-only patches, for the gateway only: 150 ms for the queue's 5-s wait, and each failed STOP try from the gateway's tick
// written down with how long it took; F1: a disk error in the start's own STOP record (not the queue's open, «new Bridge»)
const SHORT = join(run.root, 'kort-ventetid.mjs'), DISK = join(run.root, 'disk-fejl.mjs'), TRIES = join(run.root, 'forsoeg.txt');
writeFileSync(SHORT, `import { DatabaseSync } from 'node:sqlite';
import { appendFileSync } from 'node:fs';
const exec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (sql) {
  sql = String(sql).replace(/busy_timeout=5000/g, 'busy_timeout=150');
  const st = /^BEGIN IMMEDIATE/.test(sql) ? new Error().stack : '';
  if (!/recordStop/.test(st) || !/\\btick\\b/.test(st)) return exec.call(this, sql);
  const t = performance.now();
  try { return exec.call(this, sql); } catch (e) { appendFileSync(${JSON.stringify(TRIES)}, Math.round(performance.now() - t) + '\\n'); throw e; }
};\n`);
writeFileSync(DISK, `import { DatabaseSync } from 'node:sqlite';
const exec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (sql) {
  const st = /^BEGIN IMMEDIATE/.test(String(sql)) ? new Error().stack : '';
  if (/recordStop/.test(st) && !/new Bridge/.test(st)) throw new Error('disk I/O error (test: the STOP record cannot be written)');
  return exec.call(this, sql);
};\n`);

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s*\n\s*/g, ' ⏎ ').slice(0, 300) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
let holder = null;
const hold = () => { holder = new DatabaseSync(DB); holder.exec('BEGIN IMMEDIATE'); };
const letGo = () => { if (holder) { try { holder.exec('COMMIT'); } catch { /* none */ } holder.close(); holder = null; } };
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);
const KEY = randomBytes(32);
function gateway(patch) {
  rmSync(PATHS.status, { force: true });
  const gw = run.spawn(process.execPath, ['--no-warnings', '--import', pathToFileURL(patch).href, join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'],
    { env: { ...process.env, CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex') }, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; gw.stderr.on('data', d => { err += d; });
  return { gw, err: () => err };
}
const started = (g) => until(() => {
  if (g.gw.exitCode !== null || g.gw.signalCode !== null) return { exited: g.gw.exitCode ?? g.gw.signalCode };
  const s = readJSON(PATHS.status); return s?.pid === g.gw.pid && s.port ? s : null;
}, 120_000);

let exitCode = 1, A = null, B = null;
try {
  // ---------- N1: the tick's try, in this process (the queue's real wait, 5000 ms) ----------
  { const b = new Bridge(DIR);
    hold();
    let threw = '';
    try { b.observeStopNow(); } catch (e) { threw = String(e?.message); }
    const after = b.db.prepare('PRAGMA busy_timeout').get().timeout;
    letGo(); b.close();
    check("N1 a no-wait try with the lock held ends with «locked», and the queue's own wait (5000 ms) is set back afterwards", /locked|busy/i.test(threw) && after === 5000, `${threw || 'no error'} · busy_timeout after: ${after}`); }

  // ---------- G: the gateway starts while another process holds the write lock ----------
  writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [DIR], whiteboard: { controlBoard: false } }));
  // a STOP the panel recorded while no gateway ran (epoch 7) - the queue has not seen it (0)
  writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: 2, remoteEnabled: true, terminalUntil: 0, stopEpoch: 7, revokedClients: [], approvals: {} })));
  const before = savedStopEpoch(DIR);
  hold();
  A = gateway(SHORT);
  const st = await started(A);
  check('G0 precondition: the queue has not recorded the STOP (0), and the gateway\'s open met the held lock (its own log line)',
    before === 0 && /STOP record was not checked at open/.test(A.err()), `recorded before: ${before} · ${A.err().trim().slice(-200)}`);
  check('G1 the gateway starts while another process holds the queue\'s write lock past every wait (serve() does not reject)', !!st && !st.exited,
    st?.exited !== undefined ? `exited ${st.exited}: ${A.err().trim().slice(-250)}` : st ? '' : 'no status within 120 s');
  if (st && !st.exited) {
    let h = null;
    try { const r = await fetch(`http://127.0.0.1:${st.port}/healthz`, { signal: AbortSignal.timeout(15_000) }); h = { status: r.status, j: await r.json() }; } catch (e) { h = { err: e.message }; }
    check('G2 ...and answers /healthz while the lock is still held', h?.status === 200 && h.j?.ok === true && h.j.pid === A.gw.pid, JSON.stringify(h));
    const said = await until(() => (readJSON(PATHS.status)?.errors || []).find(e => e.kind === 'STOP'), 10_000);
    check('G3 ...says in its log that the STOP record waits for the lock', /waits for a write lock/.test(said?.message || ''), JSON.stringify(said));
    // the lock stays held until the tick has tried at least three times
    const tries = (await until(() => { const l = lines(TRIES); return l.length >= 3 ? l : null; }, 20_000)) || lines(TRIES);
    const ms = tries.map(Number).sort((x, y) => x - y), median = ms.length ? ms[Math.floor(ms.length / 2)] : null;
    check('G4 ...tries again each tick without waiting: the tries end at once (median under 75 ms; the queue\'s own wait is 150 ms here)',
      ms.length >= 3 && median < 75, `${ms.length} tries: ${ms.join(', ')} ms`);
    check('G4b ...and nothing was recorded while the lock was held', savedStopEpoch(DIR) === 0, `recorded: ${savedStopEpoch(DIR)}`);
    letGo();
    const recorded = await until(() => savedStopEpoch(DIR) === 7, 20_000);
    // the gateway writes the queue first and its log line right after, so wait for the line too; it still has to come
    const asked = Date.now();
    const logged = !!(await until(() => lines(PATHS.activity).some(l => /the queue recorded STOP once the write lock was free/.test(l)), 5_000));
    const loggedMs = Date.now() - asked;
    check('G5 the lock free: the same gateway records the STOP that came while it was off, and says so in its log (no new start)',
      !!recorded && logged && A.gw.exitCode === null && readJSON(PATHS.status)?.pid === A.gw.pid,
      `recorded: ${savedStopEpoch(DIR)} · log line: ${logged} after ${loggedMs} ms (at most 5000) · gateway ${A.gw.exitCode === null ? 'running' : `exited ${A.gw.exitCode}`}`);
  }
  letGo();
  await run.stop(A.gw); A = null;

  // ---------- F1: any other error still ends the start ----------
  B = gateway(DISK);
  const sb = await started(B);
  check('F1 a disk error in the start\'s STOP record still ends the start (only a busy lock is passed over)',
    sb?.exited !== undefined && sb.exited !== 0 && /disk I\/O error \(test/.test(B.err()),
    sb?.exited !== undefined ? `exited ${sb.exited}: ${B.err().trim().slice(-200)}` : sb ? `started (pid ${sb.pid})` : 'neither started nor ended within 120 s');

  console.log(fails.length ? `\n${fails.length} failed: ${fails.join(' ')}` : '\nall OK');
  exitCode = fails.length ? 1 : 0;
} catch (e) {
  console.log(`DUMP the test itself failed - ${e?.stack || e}`);
  exitCode = 1;
} finally {
  letGo();
  if (A) await run.stop(A.gw);
  if (B) await run.stop(B.gw);
  run.close();
}
process.exit(exitCode);
