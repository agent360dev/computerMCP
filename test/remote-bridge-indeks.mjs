// 4/12 (the owner: «den kan ikke engang forbinde»): the chat overview asks its questions PER chat by session_id - attention every
// 10 s, the board, bridge_overview. Without an index on session_id each question read the whole table. Measured on the running
// gateway (fe76cdc) 18.53-19.16: /healthz did not answer within 20 s, also on 127.0.0.1; a 3-s sample of its main thread was
// 100 % in a timer's Array.map -> StatementSync.Get -> full table reads from disk (44 MB queue, ~100 chats, memory pressure).
// This test builds a queue of that size in a temp folder and checks, for every statement chatOverview runs:
//   I1 no statement that asks by session_id reads a whole table (EXPLAIN QUERY PLAN: no «SCAN items/deliveries/approvals»)
//   I2 the indexes exist on a NEW queue and on an EXISTING one opened again (an update builds them at its first open)
//   I3 the overview is the same with and without the indexes (same chats, same states) - an index changes speed, not answers
//   I4 the overview is faster with the indexes than without, in the same process (a ratio, so a loaded Mac does not decide it)
//   I5 the queue opens while another process holds its write lock past the wait, and the next open builds the indexes
// Red on fe76cdc (no index: I1, I2, I4 red - one overview 19.8-23.3 s), green on the fix (ratio 22.5 at load ~100).
// Run: node test/remote-bridge-indeks.mjs
import './ryd-op.mjs';   // the queue (~37 MB, 69 MB if cut off before it is closed) is removed on exit, failure and SIGINT/SIGTERM/SIGHUP
import { mkdtempSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// In the system temp folder (staging and run-all.sh give each test its own), not a hard /tmp: until 5/12 every run left its queue
// in /tmp (four found, 172 MB) - ryd-op.mjs only removes folders under tmpdir().
const DIR = mkdtempSync(join(tmpdir(), 'bix-')); process.env.CMCP_REMOTE_DIR = DIR;
const { Bridge, NEWEST_OPEN_ITEM } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
import { readFileSync, readdirSync } from 'node:fs';
const { chatOverview } = await import(join(ROOT, 'mcp-server', 'remote', 'overview.js'));
const fails = [];
const umaalt = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };

// A queue the size of the owner's (44 MB): 120 chats, 40.000 items, 12.000 deliveries, 600 approvals.
const SESSIONS = 120, ITEMS = 40_000, DELIVERIES = 12_000, APPROVALS = 600, NOW = Date.now();
const sid = (n) => `${String(n).padStart(8, '0')}-aaaa-4bbb-8ccc-000000000000`;
let b = new Bridge(DIR);
const db = b.db;
db.exec('BEGIN');
const ins = db.prepare('INSERT INTO sessions (session_id, agent, label, transcript, registered_at, last_seen, wait_minutes) VALUES (?,?,?,?,?,?,0)');
for (let i = 0; i < SESSIONS; i++) ins.run(sid(i), 'claude', `chat-${i}`, `/tx/${i}`, NOW - 86_400_000, NOW - i * 60_000);
const body = 'x'.repeat(700);
const it = db.prepare("INSERT INTO items (agent, session_id, kind, summary, body, status, created_at) VALUES ('claude', ?, 'turn', ?, ?, ?, ?)");
for (let i = 0; i < ITEMS; i++) it.run(sid(i % SESSIONS), `**Chat ${i} · 🟢 færdig**`, body, i % 50 === 0 ? 'open' : 'closed', NOW - (ITEMS - i) * 1000);
const dl = db.prepare("INSERT INTO deliveries (item_id, agent, session_id, instruction, status, created_at, delivered_at, completed_at) VALUES (?, 'claude', ?, 'gør det', ?, ?, ?, ?)");
for (let i = 0; i < DELIVERIES; i++) { const t = NOW - (DELIVERIES - i) * 2000, done = i % 40 !== 0; dl.run(i + 1, sid(i % SESSIONS), done ? 'confirmed' : 'pending', t, done ? t : null, done ? t + 1000 : null); }
const ap = db.prepare("INSERT INTO approvals (id, item_id, session_id, action, action_sha, risk, why, status, created_at, expires_at) VALUES (?, ?, ?, 'prøve', 'sha', 'low', 'test', ?, ?, ?)");
for (let i = 0; i < APPROVALS; i++) ap.run(`ap_${i}`, i + 1, sid(i % SESSIONS), i % 30 === 0 ? 'pending' : 'decided', NOW - 60_000, NOW + (i % 30 === 0 ? 3_600_000 : -60_000));
db.exec('COMMIT');

const live = Array.from({ length: SESSIONS }, (_, i) => ({ sessionId: sid(i), pid: 1000 + i, status: i % 3 ? 'idle' : 'busy', kind: 'interactive', name: `chat-${i}` }));
const mtime = () => NOW - 120_000;
// Every statement chatOverview prepares, recorded once (its SQL), so the plan of each can be read.
const seen = new Set(), prep = db.prepare.bind(db);
db.prepare = (sql) => { seen.add(sql); return prep(sql); };
const run = () => chatOverview({ db, live, now: NOW, mtime });
// The whole overview (review of 94f3020..5c9a167, F2: before, only the order of the states - the fields read were not there)
const shape = (o) => JSON.stringify(o);
run();
db.prepare = prep;

const INDEXES = ['items_session', 'deliveries_session', 'approvals_session'];
// 6/12: the five that make a question about a chat's status or newest time one lookup (I6) - built in the same statement as the three
const HISTORY = ['items_session_status', 'items_session_created', 'deliveries_session_status', 'deliveries_session_blocked', 'deliveries_in_flight'];
// 8/12: the four PARTIAL ones (questions that are not about one chat) - dropped and rebuilt with the rest, so I3-I5 keep measuring the
// queue WITHOUT every index (a partial one left behind would help the «without» run and weaken I4)
const PARTIAL = ['deliveries_pending', 'deliveries_open_by_status', 'items_open', 'items_line'];
const ALL = [...INDEXES, ...HISTORY, ...PARTIAL];
const has = (d) => new Set(d.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(r => r.name));
check('I2 the three session indexes exist on a new queue', INDEXES.every(n => has(db).has(n)), [...has(db)].join(', '));
check('I2b the five history indexes exist on a new queue', HISTORY.every(n => has(db).has(n)), [...has(db)].join(', '));
check('I2c the four partial indexes exist on a new queue', PARTIAL.every(n => has(db).has(n)), [...has(db)].join(', '));

const perChat = [...seen].filter(s => /session_id\s*=\s*\?/.test(s));
const scans = [];
for (const sql of perChat) {
  // numbered parameters (6/12: ?1 and ?2 are each bound once, however often they appear) - else one per «?»
  const numbered = Math.max(0, ...(sql.match(/\?\d+/g) || []).map(p => Number(p.slice(1))));
  const args = numbered ? Array.from({ length: numbered }, () => sid(1)) : (sql.match(/\?/g) || []).map(() => sid(1));
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map(r => r.detail);
  // A SEARCH without USING reads the whole table too (review F3: «SEARCH items» for MAX(created_at) without the index)
  const full = plan.filter(d => /^SCAN (items|deliveries|approvals)\b/.test(d) || (/^SEARCH (items|deliveries|approvals)\b/.test(d) && !/ USING /.test(d)));
  if (full.length) scans.push(`${sql.replace(/\s+/g, ' ').slice(0, 90)} => ${full.join(' | ')}`);
}
// A fixed label (review round 2): the count is in the detail, so an eighth statement does not break the mutants' baseline
check('I1 no per-chat statement reads a whole table', perChat.length >= 5 && scans.length === 0,
  scans.length ? scans.join(' ;; ') : `${perChat.length} statements, all by index`);

// I3 + I4: the same overview with and without the indexes, timed in this process (best of 3 with, ONE run without: at load 100
// one run without took 155 s, so three would carry the test past staging's 20-min limit - measured 4/12 19.4x).
const time = (runs) => { let best = Infinity, out; for (let k = 0; k < runs; k++) { const t = process.hrtime.bigint(); out = run(); best = Math.min(best, Number(process.hrtime.bigint() - t) / 1e6); } return { best, out }; };
const withIx = time(3);
for (const n of ALL) db.exec(`DROP INDEX IF EXISTS ${n}`);   // all of them: the five also start with session_id
const without = time(1);
check('I3 the overview is the same with and without the indexes', shape(withIx.out) === shape(without.out) && (withIx.out.chats?.length ?? 0) > 0,
  `${withIx.out.chats?.length} chats, ${shape(withIx.out).length} chars`);
const ratio = without.best / Math.max(0.01, withIx.best);
check('I4 the overview is at least 5x faster with the indexes (same process; with: best of 3, without: one run)', ratio >= 5,
  `with ${withIx.best.toFixed(0)} ms, without ${without.best.toFixed(0)} ms, ratio ${ratio.toFixed(1)}`);

// I2 (existing queue): the indexes are gone now, as on the owner's queue today; opening it again (an update's first start) builds them.
b.close();
b = new Bridge(DIR);
check('I2 ...and an existing queue without them gets them at its next open', ALL.every(n => has(b.db).has(n)), [...has(b.db)].join(', '));

// I5 (review of 94f3020..5c9a167, F1): that first open needs the write lock to build them. Another process holds the lock while the
// queue is opened in a child process: the queue must still open (before: «database is locked» thrown - the gateway did not start),
// and the next open, with the lock free, builds them. The holder lets go when the child's own log line says the build gave up, not
// on a clock (review round 3, R3-1/R3-2): until then it held for a fixed 7.5 s, and on a loaded Mac a late timer or a long SQLite
// wait could decide the verdict instead of the code. After that line the constructor's next write (observeStop, BEGIN IMMEDIATE -
// as before 9090907) gets the lock within its own 5 s.
for (const n of ALL) b.db.exec(`DROP INDEX IF EXISTS ${n}`);
b.close();
const holder = spawn(process.execPath, ['-e', "const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(process.argv[1]); "
  + "d.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE'); console.log('held'); "
  + "const go = () => { d.exec('COMMIT'); process.exit(0); }; const later = () => setTimeout(go, 300); "
  + "process.stdin.once('data', later); process.stdin.once('end', later); setTimeout(go, 120000);",
  join(DIR, 'bridge.sqlite')], { stdio: ['pipe', 'pipe', 'ignore'] });
// Told to let go, the holder waits 300 ms before COMMIT (review round 5, R5-1): the queue's next write waits up to 5 s and gets the
// lock, but a write that does not wait at all (mutant INDEKS4) always meets it - not only when the holder happens to be slower.
holder.stdin.on('error', () => {});   // review round 4 (R4-3): a holder that is already gone must not end the test with EPIPE
const holderExit = new Promise(r => holder.once('exit', r));
const held = await new Promise(r => { holder.stdout.once('data', () => r(true)); holder.once('exit', () => r(false)); });
const letGo = () => { if (holder.exitCode === null && holder.stdin.writable) holder.stdin.end('go\n'); };
let res = null, gaveUp = false, code = null, errTxt = '';
if (held) {
  // The child notes when the queue writes its log line, so a failure after it can be told apart (review round 4, R4-1): a write
  // that really waited out busy_timeout (about 5 s) for a holder told too late, or one that failed at once - a code fault.
  const opener = spawn(process.execPath, ['--input-type=module', '-e',
    `const { Bridge } = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'mcp-server', 'remote', 'bridge.js')).href)});
     let lineAt = null, stopAt = null; const w = process.stderr.write.bind(process.stderr);
     process.stderr.write = (c, ...a) => { if (lineAt === null && /queue indexes were not built/.test(String(c))) lineAt = performance.now();
       if (stopAt === null && /STOP record was not checked/.test(String(c))) stopAt = performance.now(); return w(c, ...a); };
     let o = null, r;
     try {
       o = new Bridge(process.env.CMCP_REMOTE_DIR);
       const have = new Set(o.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(x => x.name));
       r = { opened: true, built: ${JSON.stringify(INDEXES)}.filter(n => have.has(n)).length,
         stopWaitedMs: stopAt === null ? null : Math.round(stopAt - (lineAt ?? stopAt)) };
     } catch (e) {
       r = { opened: false, err: String(e?.message), inObserveStop: /observeStop/.test(String(e?.stack)), locked: /locked|busy/i.test(String(e?.message)),
         waitedMs: lineAt === null ? null : Math.round(performance.now() - lineAt) };
     }
     o?.close(); process.stdout.write(JSON.stringify(r));`],
    { env: { ...process.env, CMCP_REMOTE_DIR: DIR }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  opener.stdout.on('data', (c) => { out += c; });
  opener.stderr.on('data', (c) => { errTxt += c; if (!gaveUp && /queue indexes were not built/.test(errTxt)) { gaveUp = true; letGo(); } });
  code = await new Promise(r => opener.once('close', (c, s) => r(c ?? s)));
  try { res = JSON.parse(out); } catch { res = null; }
}
letGo();   // a build that throws never writes the line: let the holder go, so the next open below can run
if (!held) umaalt.push('I5: the lock holder did not start');
// Precondition (review round 2, R2-2): the lock path is only tried if the build gave up while the lock was held - 0 of 3 built.
else if (res?.opened && res.built > 0) umaalt.push(`I5: ${res.built} of 3 indexes were built under the lock - the lock path was not tried`);
// The build gave up and logged it, and only then the constructor's next write found the lock still held after waiting it out (at
// least 4 of its 5 s): the relay to the holder was late (a loaded Mac), not the code under test. A write that failed sooner, or
// with another error, is a verdict below (review round 4, R4-1).
else if (res && !res.opened && res.inObserveStop && gaveUp && res.locked && res.waitedMs >= 4000)
  umaalt.push(`I5: the build gave up as it should, then the next write waited ${res.waitedMs} ms and still found the lock (the holder was told too late): ${res.err}`);
// R1 F1 (8/12): the constructor no longer throws when STOP's record meets the lock (test/remote-bridge-laast-stop.mjs) - it says so in
// the log. Here, where the holder lets go 300 ms after the build's line, that record must still WAIT for the lock and be made (INDEKS4):
// a «not checked» line after the whole wait (4 of its 5 s) is a late relay again, one sooner a verdict.
else if (res?.opened && gaveUp && res.stopWaitedMs >= 4000)
  umaalt.push(`I5: the build gave up as it should, then STOP's record waited ${res.stopWaitedMs} ms and still found the lock (the holder was told too late)`);
else check('I5 the queue opens while another process holds its write lock past the wait', !!res?.opened && gaveUp && res.stopWaitedMs == null,
  !res ? `the opener printed no answer (exit ${code}): ${errTxt.trim()}`
    : !res.opened ? `threw${res.inObserveStop ? ` in observeStop${res.waitedMs != null ? ` ${res.waitedMs} ms after the log line` : ''}` : ''}: ${res.err}${gaveUp ? '' : ' - and no log line came, so the lock holder was never told'}`
    : !gaveUp ? 'opened, but the log line was not written'
    : res.stopWaitedMs != null ? `opened, but STOP's record gave up ${res.stopWaitedMs} ms after the build's line, without waiting for the lock`
    : 'opened without them: 0 of 3 there, and said so in the log');
if (umaalt.length) console.log(`UMÅLT ${umaalt.at(-1)}`);
await holderExit;
b = new Bridge(DIR);
check('I5 ...and the next open, with the lock free, builds them', ALL.every(n => has(b.db).has(n)), [...has(b.db)].join(', '));
b.close();

// I6 (6/12, P1: the freeze that stayed after 4/12 - c8ad8ba under memory pressure still spent 37 % of the gateway's main thread in
// StatementSync.Get). I1 only sees a read of a WHOLE table. A question by session_id that also asks for a status or a newest time
// walked that chat's whole history back through items_session - MAX(created_at), «pending», the delivery on its way, the failed
// one and the newest open item: 32x-705x slower for a chat with 20 000 items / 6 000 deliveries than for one with 200 / 60. The
// plan reads the same for a walk and a lookup («SEARCH items USING INDEX items_session (session_id=?)»), so this MEASURES it: every
// statement the overview runs, plus the queue's own newest-open-item lookup, for a long chat and a short one with the same open
// work (one open item, the oldest - the worst case for a walk back; one pending delivery). Best of 11 each, in this process; a
// lookup costs the same (measured 0.8-1.1x after the fix), a walk grows with the history.
const hb = new Bridge(mkdtempSync(join(DIR, 'hist-'))), hdb = hb.db, HNOW = Date.now();
hdb.exec('BEGIN');
{ const si = hdb.prepare("INSERT INTO sessions (session_id, agent, label, registered_at, last_seen) VALUES (?, 'claude', ?, ?, ?)");
  const ii = hdb.prepare("INSERT INTO items (agent, session_id, kind, summary, body, status, created_at) VALUES ('claude', ?, 'turn', 's', ?, ?, ?)");
  const di = hdb.prepare("INSERT INTO deliveries (item_id, agent, session_id, instruction, status, created_at, delivered_at, confirmed_at, completed_at) VALUES (1, 'claude', ?, 'i', ?, ?, ?, ?, ?)");
  let t = HNOW - 40 * 86_400_000;
  for (const [h, NI, ND] of [['long', 20_000, 6_000], ['short', 200, 60]]) {
    si.run(h, h, HNOW - 86_400_000, HNOW);
    ii.run(h, 'the open one', 'open', t += 1000);
    for (let i = 0; i < NI; i++) ii.run(h, 'x'.repeat(300), 'closed', t += 1000);
    for (let d = 0; d < ND; d++) { t += 1000; di.run(h, 'confirmed', t, t, t, t + 500); }
    di.run(h, 'pending', t += 1000, null, null, null);
  } }
hdb.exec('COMMIT');
const hseen = new Set(), hprep = hdb.prepare.bind(hdb);
hdb.prepare = (sql) => { hseen.add(sql); return hprep(sql); };
chatOverview({ db: hdb, live: [], now: HNOW });
hdb.prepare = hprep;
hseen.add(`SELECT id FROM items WHERE ${NEWEST_OPEN_ITEM}`);   // bridge.js (the doorbell, carry) and tools.js (bridge_take) ask this
const argsOf = (sql, h) => /\?2/.test(sql) ? [h, HNOW - 86_400_000] : /\?1/.test(sql) ? [h] : (sql.match(/\?/g) || []).map((_, i) => i ? HNOW - 86_400_000 : h);
const bestOf = (st, a) => { let m = Infinity; for (let k = 0; k < 11; k++) { const t0 = process.hrtime.bigint(); st.all(...a); m = Math.min(m, Number(process.hrtime.bigint() - t0) / 1e6); } return m; };
const grows = [];
let measured = 0;
for (const sql of [...hseen].filter(q => /session_id\s*=\s*\?/.test(q))) {
  const st = hprep(sql), long = bestOf(st, argsOf(sql, 'long')), short = bestOf(st, argsOf(sql, 'short'));
  measured++;
  if (long > 5 * Math.max(short, 0.02)) grows.push(`${(long / Math.max(short, 0.001)).toFixed(0)}x (${long.toFixed(2)} ms) ${sql.replace(/\s+/g, ' ').slice(0, 100)}`);
}
check('I6 no per-chat statement costs more for a chat with a long history', measured >= 7 && grows.length === 0,
  grows.length ? grows.join(' ;; ') : `${measured} statements, none grows with the history`);
hb.close();

// I7: the rewritten questions give the SAME row as the forms they replace (c8ad8ba's, kept here as the specification), on a queue
// with every combination: open / taken / closed items in any order, deliveries in every status with and without completed_at,
// blocked_at, blocked_kind, started_at and failed_at, at times on both sides of the limits. A fixed seed, so a red run repeats.
const eb = new Bridge(mkdtempSync(join(DIR, 'eq-'))), edb = eb.db;
let seed = 1206;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const pick = (a) => a[rnd(a.length)];
const ENOW = Date.now(), tq = () => ENOW - rnd(4) * 12 * 3600_000 - rnd(3600_000);
const opt = (v) => rnd(2) ? v : null;
edb.exec('BEGIN');
for (let c = 0; c < 60; c++) {
  const h = `eq-${c}`;
  edb.prepare("INSERT INTO sessions (session_id, agent, label) VALUES (?, 'claude', ?)").run(h, h);
  for (let i = 0, n = rnd(25); i < n; i++) edb.prepare("INSERT INTO items (agent, session_id, kind, summary, status, created_at) VALUES ('claude', ?, 'turn', 's', ?, ?)").run(h, pick(['open', 'taken', 'closed', 'closed', 'closed']), tq());
  for (let d = 0, n = rnd(25); d < n; d++) edb.prepare("INSERT INTO deliveries (item_id, agent, session_id, instruction, status, created_at, completed_at, blocked_at, blocked_kind, started_at, failed_at) VALUES (1, 'claude', ?, 'i', ?, ?, ?, ?, ?, ?, ?)")
    .run(h, pick(['pending', 'handed_over', 'confirmed', 'confirmed', 'failed', 'delivered']), tq(), opt(tq()), opt(tq()), pick([null, null, 'delivery', 'recovery', 'unreachable', 'stale', 'other']), opt(tq()), opt(tq()));
}
edb.exec('COMMIT');
const WHEN = 'COALESCE(blocked_at, failed_at, created_at)', HELD = "status = 'pending' AND blocked_kind IN ('unreachable', 'stale')";
const PAIRS = [
  ['newest open item', "SELECT * FROM items WHERE session_id = ?1 AND status IN ('open', 'taken') ORDER BY id DESC LIMIT 1", `SELECT * FROM items WHERE ${NEWEST_OPEN_ITEM}`, 1],
  ['delivery on its way', "SELECT * FROM deliveries WHERE session_id = ?1 AND (status = 'handed_over' OR (status = 'confirmed' AND completed_at IS NULL AND blocked_at IS NULL AND started_at > ?2)) ORDER BY id DESC LIMIT 1", null, 2],
  ['failed or held delivery', `SELECT * FROM deliveries WHERE session_id = ?1 AND ((status = 'failed' OR blocked_kind IN ('delivery', 'recovery', 'unreachable', 'stale')) AND ${WHEN} > ?2 OR ${HELD}) ORDER BY (${HELD}) DESC, id DESC LIMIT 1`, null, 2],
];
// the overview's own two statements, read from the source as it runs them (not retyped here), so a change there is what is compared
const src = readFileSync(join(ROOT, 'mcp-server', 'remote', 'overview.js'), 'utf8');
const oseen = []; const oprep = edb.prepare.bind(edb);
edb.prepare = (sql) => { oseen.push(sql); return oprep(sql); };
chatOverview({ db: edb, live: [], now: ENOW });
edb.prepare = oprep;
PAIRS[1][2] = oseen.find(q => /status = 'handed_over'/.test(q) && /started_at > \?2/.test(q)) || null;
PAIRS[2][2] = oseen.find(q => /blocked_kind IN \('delivery'/.test(q) && /\?2/.test(q)) || null;
const differ = [];
let compared = 0;
for (const [name, before, after, n] of PAIRS) {
  if (!after) { differ.push(`${name}: the overview does not run a ?1/?2 form of it (${src.length} chars read)`); continue; }
  const a = oprep(before), b2 = oprep(after);
  for (let c = 0; c < 60; c++) for (const since of [ENOW - 2 * 3600_000, ENOW - 24 * 3600_000, ENOW - 72 * 3600_000]) {
    const args = n === 2 ? [`eq-${c}`, since] : [`eq-${c}`];
    const x = JSON.stringify(a.get(...args) ?? null), y = JSON.stringify(b2.get(...args) ?? null);
    compared++;
    if (x !== y) differ.push(`${name} eq-${c} since ${since}: before ${x.slice(0, 80)} - now ${y.slice(0, 80)}`);
  }
}
check('I7 the rewritten questions give the same row as the forms they replace', compared >= 300 && differ.length === 0,
  differ.length ? differ.slice(0, 3).join(' ;; ') : `${compared} comparisons on 60 chats with every combination`);
eb.close();

// I8: the walk is not written anywhere else in the gateway (a scan of every file, not a list of names)
const RD = join(ROOT, 'mcp-server', 'remote');
const walks = readdirSync(RD).filter(f => f.endsWith('.js')).flatMap(f => readFileSync(join(RD, f), 'utf8').split('\n').map((l, i) => [f, i + 1, l]))
  .filter(([, , l]) => !/^\s*(\/\/|\*)/.test(l) && /status IN \('open', 'taken'\) ORDER BY id DESC LIMIT 1/.test(l)).map(([f, i]) => `${f}:${i}`);   // code, not a comment that names the old form
check('I8 no file asks for the newest open item by walking back', walks.length === 0, walks.length ? walks.join(', ') : 'none in mcp-server/remote/*.js');

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(' | ')}` : umaalt.length ? `\nUMÅLT (remote-bridge-indeks): ${umaalt.join(' | ')}` : '\nALL OK (remote-bridge-indeks)');
process.exit(fails.length ? 1 : umaalt.length ? 2 : 0);
