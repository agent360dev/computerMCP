// 8/12-2026 (the freeze of the live Remote): the gateway ran for 23 hours and answered neither /healthz nor its own heartbeat. Its timers
// (the chat overview every 10 s, the lifecycle sweep every 15 s, the board every 60 s, the agents round, the postbud check) each read
// the SQLite queue in ONE synchronous run, node:sqlite cannot be interrupted, and a request is only parsed in the event loop's poll
// phase - which does not run while a timer callback does. The fix cuts each long run into steps that hand the thread back
// (slice.js), lets a round that finds its predecessor still going skip, reads the board without a write lock, reads the waiting list once
// per sweep, and adds partial indexes for the questions that were NOT about one chat.
//
// This test runs the REAL gateway (cli.js serve --enable, test mode) on a queue the size of the owner's, with every heavy job on a
// 500-ms round and a second process writing to the same queue, and measures what a caller sees:
//   H1 /healthz stays answered: no answer slower than 8 s (the client's limit), never 45 s without an answer (when the gateway counts as offline),
//      99 % within 5 s - judged as a percentile, not the worst single answer, and only when H4 says the machine is quiet enough
//   H2 the heartbeat in status.json is never 6 s old (the panel calls the gateway gone then) and 99 % under 5 s - same rule
//   H3 the five heavy jobs REALLY did their work in the window: from the gateway's own timerJobs instrument, as a delta over the window, `ok`
//      rounds (not ones that met the lock or threw), no errors, few locked; the agents snapshot and the board reached the stand-in, the sweep
//      marked the heads of line, the second writer wrote - a green H1 over an idle gateway proves nothing
//   H4 the RIG: the disk under the queue commits fast (H4a) and the same gateway on a 5-chat queue is on time (H4). When the machine alone makes
//      a trivial gateway this late - or, during the big window itself, a canary process at the gateway's own nice level gets a sixth of a core or
//      less, or stalls for 0.3 s at the 90th percentile - H1, H2 and the COUNTS of H3 are SKIPPED («SPRUNGET OVER», with the measured numbers): a rig problem, not the fix. Every other check
//      still runs and decides (H3's failed / locked / empty rounds, H5-H11), so the fix can never pass silently
// ...and in this process, on two identical 30-chat queues (Date.now held still, so two sweeps cannot differ by a minute):
//   H5  the answers are the same rows in the same order whether a job runs at once (what a tool or the CLI calls) or in slices (the
//       timer's way): the chat overview, the waiting list, and the lifecycle sweep (its returned count AND every delivery's receipt)
//   H5b the lifecycle sweep reads the waiting list ONCE however many heads of line need it (it read it once per head: 100 x 300 rows)
//   H11 a delivery a hook hands over, or gives back after an API error, between two slices of the sweep is judged as it is NOW (no false
//       «queued for N min», no overwritten pause reason); H5 also runs bridge_overview through the tool path (the sliced twin)
//   H12 wakeNeeded (the postbud check's one synchronous piece: every pending delivery) names the same deliveries as the reading that asked the queue about
//       every delivery, but asks about each chat once (H12b: 4 101 prepared statements for 2 000 pending deliveries of 100 chats were 6.0 s of wall clock at a CPU share of ~20 %)
//   H13 no job holds the gateway's thread for more than 400 ms of CPU without handing it back, measured as the thread's CPU time (not the wall clock) on the 2 000-pending
//       queue - the load of the machine does not move it, so it is judged at any load (the wall clock of a stretch is its CPU time / the share of a core the gateway gets)
//   H13b the board job (the waiting list, then the model) holds it for no more than 50 ms of CPU: the board's model was ONE stretch of 93-263 ms (the last one-piece job
//       of the five), 80-90 ms of it the queue's order asking about every open item at once; H13d the model, with the board's own slice budget, really hands the thread back;
//       H13c the same board rows in the same order at once, in slices and by the one-piece reading it replaced, on that queue; H13e the line of the queue read in pages
//       (lineOfSteps) is the rows of the one statement it replaced - over three pages and the page boundary
//   H14 the same board on 60 chats in every state that decides what the queue lists (answered, approval pending / run out, a step kept as history, a newer item over an older
//       one, the rotation after a decision); H14b every row it prints is the queue's own row (against SQL); H14c an item closed, or answered, between two slices of the board
//       is judged as it is NOW - the board never lists what the queue has already given up, and every count is the length of the list printed with it
//   H6a singleFlight: four calls at once run ONE, the other three are skipped, and a later call runs again
//   H6b no heavy job of the gateway ever ran beside itself (timerJobs.*.maxActive <= 1)
//   H6c every long job hands the thread back between its steps (counted with budget 0: one hand-back per chat / delivery / row)
//   H7  the questions that are not about one chat are answered by the partial indexes (EXPLAIN QUERY PLAN names the index)
//   H8  the shared clock formatter gives the very text toLocale*String gave, for each of the five shapes the gateway's texts use (three zones,
//       two languages, an invalid time) - and terminalEnd's text, which the board draws on every tick
//   H10 the gateway builds (almost) no date formatter while it runs: a counter loaded into it (fixtures/stor-koe-formatter-count.cjs) counts every
//       Date#toLocale*String call and every Intl.DateTimeFormat in the window - the 8/12 sample of the frozen gateway was 95 % that
//   H9  the board's read of the queue takes no write lock: it draws while another process holds one (H9b: and the old write path is
//       blocked by that same lock, so H9 is not vacuous); H9c the same for the sliced model, every step through the short wait the gateway gives it
//   H15 the gateway's board round reads the model in slices (boardModelAsync, every step through Bridge#quick, nothing drawn when stopped) and never calls the one-piece model
//
// Knobs (read before testRuntime wipes every CMCP_* name; the staging suite strips them, so it runs the defaults):
//   CMCP_STOR_KOE_SECONDS=30   a shorter window (never under 30 s: with five heavy jobs sharing the one thread the FIRST lifecycle sweep alone takes
//                              ~15 s on this queue, measured 8/12, and H3 needs finished rounds); the 5-chat calibration then runs 6 s
//   CMCP_STOR_KOE_SAMPLE_DIR=<dir>  opt-in: when the test gateway's heartbeat is older than CMCP_STOR_KOE_SAMPLE_AT_MS (default 1500) it is sampled for 3 s with
//                              /usr/bin/sample (its pid only) into <dir>, with its CPU time and page-ins before/after - a stall attributed, not inferred
//   CMCP_STOR_KOE_UNIT_ONLY=1  run only the in-process checks (H5-H15, no gateway window): what a mutation proof of those checks needs - 4-5 minutes at load ~90, without the gateway windows
//   CMCP_STOR_KOE_SRC=<root>   test ANOTHER checkout's mcp-server/remote (the red run on a1ed957): its Bridge builds the queue, its
//                              gateway runs. The checkout needs mcp-server/node_modules (a symlink is enough).
// Red on a1ed957 (measured 8/12, internal disk, load 14-31: 17 /healthz answers in 60 s, 44 s without one, heartbeat 45 s old; H3, H5-H11: the code has
// no timerJobs, no slice.js, no partial indexes; 16 285 Date#toLocale*String calls in 60 s); green on the fix (/healthz at most 1.8 s, heartbeat 2.2 s).
// The limits (8 s, 45 s, 6 s: the real ones; 5 s as the 99th percentile: 1.35x the worst measured on the fix, 8/12, load 15-47;
// the rig: the same gateway on a 5-chat queue was at most 362 ms / 914 ms late) sit at the top of the file, with their numbers.
//   node --no-warnings test/remote-healthz-stor-koe.mjs
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, chmodSync, utimesSync, openSync, writeSync, fsyncSync, closeSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { spawn as cpSpawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';

const SECONDS = Math.max(30, Number(process.env.CMCP_STOR_KOE_SECONDS) || 60);
// read here, before testRuntime() below clears every CMCP_* variable from process.env (9/12: read inside the window they were gone and no sample was taken)
const SAMPLE_DIR = process.env.CMCP_STOR_KOE_SAMPLE_DIR, SAMPLE_AT_MS = Number(process.env.CMCP_STOR_KOE_SAMPLE_AT_MS) || 1500;
const CAL_SECONDS = Math.min(12, Math.max(4, Math.round(SECONDS / 5)));
const OTHER = process.env.CMCP_STOR_KOE_SRC ? resolve(process.env.CMCP_STOR_KOE_SRC) : null;
const UNIT_ONLY = !!process.env.CMCP_STOR_KOE_UNIT_ONLY;   // only the in-process checks (H5-H15): what the mutation proofs need, without the gateway windows
const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..');
const SRC = join(OTHER || ROOT, 'mcp-server', 'remote');

const run = testRuntime('stor-koe-'), { spawn, temp: T } = run;
const BIN = run.dirs.bin;
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s+/g, ' ').slice(0, 420) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } return null; };
/// one step of the test that must not take the others down with it: a crash is a red line of its own, not a silent end
const guard = async (id, fn) => { try { await fn(); } catch (e) { check(`${id} ran to its checks (no crash)`, false, String(e?.stack || e).split('\n').slice(0, 3).join(' | ')); } };
const worst = (a) => (a.length ? Math.max(...a) : Infinity);
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : Infinity; };
/// the longest time with no answer under ANSWER_MS: from the window's start, between good answers, to its end (what «online within 45 s» looks at)
const longestGap = (answers, windowMs) => { let prev = 0, gap = 0; for (const a of answers) { if (a.ms >= ANSWER_MS) continue; gap = Math.max(gap, a.from - prev); prev = a.to; } return Math.max(gap, windowMs - prev); };
const ms0 = (x) => (Number.isFinite(x) ? Math.round(x) : 'n/a');
/// What is judged. The REAL limits first (R7 B1, 8/12): a client counts the gateway online when /healthz answered within the last 45 s, an answer
/// slower than 8 s is no answer, and the panel calls the gateway gone after 6 s without a heartbeat. The test's own bounds sit well inside
/// them and are judged as a 99th percentile, not the worst single answer: one scheduling pause on a Mac at load 30-60 must not make the
/// suite red (the staging gate runs six tests side by side). The numbers behind them (8/12, 10-core Mac, queue on the internal SSD, load 15-47 from other agents):
///   the fix, 60 s window, 2 000 pending:      /healthz max 1 769 ms, p99 730 ms;      heartbeat age max 2 169 ms, p99 1 642 ms   (load 15-25)
///   the fix, 15 s window, load 30:             /healthz max 3 673 ms;                  heartbeat age max 3 715 ms - the postbud round's FIRST wakeNeeded (not
///                                              part of the fix: one synchronous pass over all 2 000 pending, 1.3-3.8 s in the diagnostic) held the thread 3 596 ms
///   the fix, an earlier shape (300 pending):  /healthz max 2 139 ms, p99 1 873 ms;    heartbeat age max 2 273 ms                  (load 30 -> 47)
///   a1ed957 (before), same queue, 60 s:       17 answers, max 10 011 ms (timed out), 44 233 ms without an answer; heartbeat age max 45 045 ms
///   the rig: the same gateway on 5 chats:     /healthz max 13-362 ms, heartbeat age max 754-914 ms (load 14-47)
/// so 5 s as the 99th percentile sits 1.35x above the worst measured on the fix (the cold wakeNeeded) and below the 6 s / 8 s limits, which the old code
/// exceeds many times over (10 s, 45 s). Converting wakeNeeded (outside this commit, reported to the owner) is what would bring the 5 s back to 3 s.
const ONLINE_MS = 45_000, ANSWER_MS = 8_000, BEAT_MS = 6_000;
const P99_HEALTHZ = 5_000, P99_BEAT = 5_000;
/// The rig check: the same gateway on a 5-chat queue, and the disk under the queue. When the machine alone makes a trivial gateway this late the
/// timing lines (H1, H2) cannot be judged - they are SKIPPED with the numbers printed, never turned into a pass or a failure of the fix.
const RIG_HEALTHZ_MS = 1_000, RIG_BEAT_MS = 2_500, RIG_DISK_P90_MS = 150;
/// ...and DURING the window: a child process (same nice level as the gateway: the job port runs everything at nice 10) spins for 10 ms of its own CPU time
/// every half second and notes how long that took on the wall clock. 1.0 = it had a free core; 4 = it got a quarter of one. The gateway's every stretch
/// grows by the same factor, so a window judged while this median is high measures the machine, not the code (the load average does not say that: a
/// 30-s run that began at load 29.9 ended at 38 and the gateway's own 0.7-s stretches took 3-4 s).
/// Calibrated on the runs of 8/12 (10 spins of 10 ms = one 5-s stretch; load 27-42 from other agents is the normal state of this Mac and gives a median of
/// 34-35 ms, i.e. 3.5x, in EVERY run, so the median alone cannot tell a good window from a bad one):
///   30 s, load 27-32:   median 35 ms, p90  98 ms, max  392 ms  -> the fix: /healthz 1.6 s, heartbeat 2.0 s, loop delay 1.6 s   (judged)
///   60 s, a1ed957:      median 34 ms, p90  50 ms, max  316 ms  -> the old code: 45 s without an answer                          (judged, red)
///   60 s, load 27->91:  median 35 ms, p90 748 ms, max 1928 ms  -> the machine itself stalled: /healthz 10.3 s, heartbeat 9.8 s (skipped)
/// so a window is skipped when the median is over 6x (60 ms: a sixth of a core) or the 90th percentile over 30x (300 ms).
const RIG_CPU_MEDIAN = 6, RIG_CPU_P90 = 30;
const CANARY = `const out = []; let stop = false; process.stdin.on('data', () => {}); process.stdin.on('end', () => { stop = true; });
(async () => { while (!stop) { const t = performance.now(), c0 = process.cpuUsage(); while (process.cpuUsage(c0).user < 10000) { /* spin */ } out.push((performance.now() - t) / 10); await new Promise(r => setTimeout(r, 490)); } console.log(JSON.stringify(out)); process.exit(0); })();`;

// 9/12: the disk canary. The spin above sees the CPU only. At load 41 (06.33, temp dir on the SanDisk) the canary read median 30 ms and max 193 ms while the gateway's loop stood still
// 8.6 s with no job's own stretch over 1.3 s; samples of the test gateway on the SanDisk show 8-12 % of its main thread inside fsync (0.5-1.5 % on the internal disk) and the
// process in the uninterruptible I/O state (UN) in 4 of 12 readings (0 of 36 on the internal disk). So: a child that commits 4 KB with fsync in the gateway's own directory
// every 250 ms through the window - the same disk, the same call as the gateway's heartbeat write - and the window is skipped when the 90th percentile is over the rig's
// limit for a commit or a single one took over 2 s. (H4a measures the disk once, before the window.)
const DISK_CANARY_MAX_MS = 2000;
const DISK_CANARY = `const fs = require('node:fs'), path = require('node:path'); const f = path.join(process.argv[1], 'disk-canary.bin'); const out = []; let stop = false;
process.stdin.on('data', () => {}); process.stdin.on('end', () => { stop = true; });
(async () => { while (!stop) { const t = Date.now(); try { const fd = fs.openSync(f, 'w'); fs.writeSync(fd, Buffer.alloc(4096, 1)); fs.fsyncSync(fd); fs.closeSync(fd); } catch { /* counted by its time */ } out.push(Date.now() - t); await new Promise(r => setTimeout(r, 250)); }
  try { fs.unlinkSync(f); } catch { /* gone */ } console.log(JSON.stringify(out)); process.exit(0); })();`;


const { signPayload, terminalEnd } = await import(join(SRC, 'state.js'));
const { Bridge, WAKE_CAP, liveClaudeSessions, LINE_PAGE } = await import(join(SRC, 'bridge.js'));
const { RemoteTools } = await import(join(SRC, 'tools.js'));
const overview = await import(join(SRC, 'overview.js'));
const { boardModel, boardModelAsync } = await import(join(SRC, 'control-board.js'));   // boardModelAsync: not there on the code before 9/12's slicing of the board
const slice = await import(join(SRC, 'slice.js')).catch(() => null);   // not there on the code before the fix

// ---------- the queue: the size of the owner's (44 MB), built by the Bridge of the code under test ----------
const sid = (n) => `${String(n).padStart(8, '0')}-aaaa-4bbb-8ccc-000000000000`;
const instruction = (i) => 'Gør det næste trin og meld tilbage. '.repeat(120).slice(0, 1500 + (i * 37) % 2500);
const BIG = { chats: 120, items: 40_000, deliveries: 12_000, approvals: 600, heads: 100, perHead: 20, handed: 10, busy: 10 };   // 2 000 pending: the old sweep read the whole list once per head (100 x 2 000 rows, ~13 s on the 8/12 rig)
const MID = { chats: 30, items: 3_000, deliveries: 800, approvals: 60, heads: 20, perHead: 3, handed: 3, busy: 3 };
const SMALL = { chats: 5, items: 200, deliveries: 40, approvals: 5, heads: 0, perHead: 3, handed: 0, busy: 0 };
const heavyFile = join(run.root, 'heavy-conversation.jsonl');   // 1.2 MB: what a busy chat's tool check and a hand-over's proof read
function writeHeavy(now) {
  const line = JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'arbejder videre med næste trin '.repeat(14) }] } }) + '\n';
  writeFileSync(heavyFile, line.repeat(2200));
  const t = (now - 15 * 60_000) / 1000; utimesSync(heavyFile, t, t);   // older than 10 min, newer than the hand-overs below
}
/// `heads` chats each with a pending head of line (+ perHead - 1 behind it) older than 5 min; the next `handed` chats with a handed-over
/// delivery nobody has seen start; the next `busy` chats busy in Claude's list - those 20 read the big conversation file
function buildQueue(dir, spec, now) {
  const b = new Bridge(dir), db = b.db;
  const { chats, items, deliveries, approvals, heads, perHead, handed, busy } = spec;
  const big = (c) => c >= heads && c < heads + handed + busy;
  db.exec('BEGIN');
  const sIns = db.prepare('INSERT INTO sessions (session_id, agent, label, transcript, registered_at, last_seen, wait_minutes) VALUES (?,?,?,?,?,?,0)');
  for (let i = 0; i < chats; i++) sIns.run(sid(i), 'claude', `chat-${i}`, big(i) ? heavyFile : `/nonexistent/stor-koe/${i}.jsonl`, now - 86_400_000, now - i * 60_000);
  const body = 'x'.repeat(700);
  const iIns = db.prepare("INSERT INTO items (agent, session_id, kind, summary, body, status, close_reason, created_at) VALUES ('claude', ?, 'turn', ?, ?, ?, ?, ?)");
  for (let i = 0; i < items; i++) iIns.run(sid(i % chats), `**Chat ${i} · 🟢 færdig**`, body, i % 50 === 0 ? 'open' : 'closed', i % 50 !== 0 && i % 5 === 1 ? 'trin: fortsat' : null, now - (items - i) * 1000);
  const dIns = db.prepare("INSERT INTO deliveries (item_id, agent, session_id, instruction, status, via, created_at, delivered_at, started_at, completed_at) VALUES (?, 'claude', ?, ?, ?, ?, ?, ?, ?, ?)");
  const history = deliveries - heads * perHead - handed;
  for (let i = 0; i < history; i++) { const t = now - 3_600_000 - (history - i) * 2000; dIns.run(1 + (i % items), sid(i % chats), instruction(i), 'confirmed', 'hook', t, t, t + 500, t + 1000); }
  for (let c = 0; c < heads; c++) for (let k = 0; k < perHead; k++) dIns.run(1 + c, sid(c), instruction(c + k), 'pending', null, now - (40 - k) * 60_000, null, null, null);
  for (let c = heads; c < heads + handed; c++) dIns.run(1 + c, sid(c), instruction(c), 'handed_over', 'hook', now - 25 * 60_000, now - 20 * 60_000, null, null);
  const aIns = db.prepare("INSERT INTO approvals (id, item_id, session_id, action, action_sha, risk, why, status, created_at, expires_at) VALUES (?, ?, ?, 'prøve', 'sha', 'low', 'test', ?, ?, ?)");
  for (let i = 0; i < approvals; i++) aIns.run(`ap_${i}`, 1 + i, sid(i % chats), i % 30 === 0 ? 'pending' : 'decided', now - 60_000, now + (i % 30 === 0 ? 3_600_000 : -60_000));
  db.exec('COMMIT');
  return { b, dir: b.dir || dir };
}
/// Claude Code's list: every chat but each fourth (those are «closed»), idle except the busy ones
const liveFor = ({ chats, heads, handed, busy }) => Array.from({ length: chats }, (_, i) => i).filter(i => i % 4 !== 3)
  .map(i => ({ pid: 1000 + i, sessionId: sid(i), name: `chat-${i}`, kind: 'interactive', status: i >= heads + handed && i < heads + handed + busy ? 'busy' : 'idle' }));
/// 9/12 (H14): the board's states - 60 chats, every state that decides whether the queue lists an item and where. Each chat has two closed history items and its newest
/// item OPEN (a question or a report; every fourth older than an hour, every tenth older than six; two urgent; every ninth postponed with an order_key), and around them:
/// an older open item the newest has overtaken (c%6 = 5), a newest one that a step kept as history («trin:») follows (c%8 = 7: the line falls back to the open one before),
/// an approval request pending (c%7 = 0), run out but not marked (1) or decided (2), and ONE delivery in the state ON_ITS_WAY tells apart: waiting / handed over / started
/// (the item is answered, the queue leaves it out) or completed / the chat's own answer / made before the item (it is not); the six last deliveries are one of every status
/// the board names, the confirmed one with the chat's answer after it, and one decision for the chat that stands first (the order's rotation).
function buildBoardQueue(dir, now) {
  const b = new Bridge(dir), db = b.db, N = 60, H = 3_600_000;
  const iS = db.prepare('INSERT INTO sessions (session_id, agent, label, transcript, registered_at, last_seen, wait_minutes) VALUES (?,?,?,?,?,?,0)');
  const iI = db.prepare("INSERT INTO items (agent, session_id, kind, summary, body, status, close_reason, created_at, order_key) VALUES ('claude', ?, ?, ?, ?, ?, ?, ?, ?)");
  const iD = db.prepare("INSERT INTO deliveries (item_id, agent, session_id, instruction, status, via, created_at, delivered_at, confirmed_at, started_at, completed_at, blocked_kind, blocked_at) VALUES (?, 'claude', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const iA = db.prepare("INSERT INTO approvals (id, item_id, session_id, action, action_sha, risk, why, status, created_at, expires_at) VALUES (?, ?, ?, 'prøve', 'sha', ?, 'test', ?, ?, ?)");
  db.exec('BEGIN');
  for (let c = 0; c < N; c++) {
    const s = sid(c), at = c % 10 === 9 ? now - 8 * H : c % 4 === 0 ? now - 2 * H : now - (c + 1) * 60_000;
    iS.run(s, 'claude', `chat-${c}`, `/nonexistent/board/${c}.jsonl`, now - 86_400_000, now - c * 60_000);
    iI.run(s, 'turn', `**Chat ${c} · history 1**`, 'x'.repeat(50), 'closed', null, now - 30 * H, null);
    iI.run(s, 'turn', `**Chat ${c} · history 2**`, 'x'.repeat(50), 'closed', 'handled', now - 29 * H, null);
    if (c % 6 === 5) iI.run(s, 'turn', `**Chat ${c} · older open**`, 'z', 'open', null, at - 600_000, null);   // the newest one below overtakes it
    const id = iI.run(s, c % 3 === 0 ? 'question' : 'turn', `**Chat ${c} · newest**`, c === 11 ? 'Sikkerhedshul i login - haster' : c === 23 ? 'Deadline i dag kl. 16' : `Status fra chat ${c}. ${'y'.repeat(40)}`,
      'open', null, at, c % 9 === 4 ? now - 3 * H : null).lastInsertRowid;
    if (c % 8 === 7) iI.run(s, 'turn', `**Chat ${c} · step**`, 'step', 'closed', 'trin: fortsat', at + 1000, null);   // a step kept as history after it
    if (c % 7 === 0) iA.run(`ap_${c}`, id, s, c % 14 === 0 ? 'high' : 'medium', 'pending', now - 60_000, now + H);
    if (c % 7 === 1) iA.run(`ap_${c}`, id, s, 'low', 'pending', now - 2 * H, now - 60_000);   // ran out, nobody has marked it yet
    if (c % 7 === 2) iA.run(`ap_${c}`, id, s, 'low', 'decided', now - 60_000, now + H);
    const d = at + 2000;
    //   item_id  session instruction status         via     created delivered confirmed started  completed blocked_kind blocked_at
    iD.run(...[[null, s, 'Gør det.', 'pending',      null,   d,      null,     null,     null,    null,    null,    null],      // waiting: the item is answered
              [id,   s, 'Gør det.', 'handed_over',  'hook', d,      d + 500,  null,     null,    null,    null,    null],      // handed over: answered
              [id,   s, 'Gør det.', 'confirmed',    'hook', d,      d + 500,  d + 900,  d + 900, null,    null,    null],      // started: answered
              [id,   s, 'Gør det.', 'pending',      null,   d,      null,     null,     null,    d + 5000, null,   null],      // completed: not
              [id,   s, 'Gør det.', 'pending',      null,   d,      null,     null,     null,    null,    'answer', d],        // the chat answered that it needs the owner: not
              [id,   s, 'Gør det.', 'pending',      null,   at - 5000, null,  null,     null,    null,    null,    null]][c % 6]);   // made before the item: not
  }
  const last = ['confirmed', 'handed_over', 'delivered', 'pending', 'failed', 'superseded'];
  last.forEach((st, k) => { const t = now - (10 - k) * 60_000, done = ['confirmed', 'handed_over', 'delivered'].includes(st);
    iD.run(1 + k, sid(40 + k), `Instruction ${k}`, st, done ? 'hook' : null, t, done ? t + 500 : null, st === 'confirmed' ? t + 900 : null, null, null, null, null); });
  iI.run(sid(40), 'turn', '**Chat 40 · its answer**', 'svar', 'closed', 'handled', now - 9 * 60_000 + 60_000, null);   // the confirmed delivery's answer, after it
  db.exec('COMMIT');
  const first = b.queueOrder({ write: false })[0];
  db.prepare("INSERT INTO decisions (presentation_id, item_id, session_id, decision, at) VALUES ('pr_board', ?, ?, 'later', ?)").run(first.id, first.session_id, now);   // the chat that stood first was just decided on: the rotation moves another up
  return { b, dir: b.dir || dir };
}
/// Claude Code's list for those chats: every fourth closed, every seventh working
const liveBoard = () => Array.from({ length: 60 }, (_, i) => i).filter(i => i % 4 !== 3).map(i => ({ pid: 3000 + i, sessionId: sid(i), name: `chat-${i}`, kind: 'interactive', status: i % 7 === 3 ? 'busy' : 'idle' }));
const boardArgs = (b, extra = {}) => ({ bridge: b, live: liveBoard(), waiting: [{ delivery: 901, chat: 'chat-3', why: 'the chat is working - it enters when the current turn ends' }, { delivery: 902, chat: 'chat-8', why: 'the postbud is not running' }],
  permissions: { mismatch: true }, terminalUntil: Date.now() + 3_600_000, loginsWaiting: 2, readOnly: true, ...extra });
/// the board's model read the way it was read before 9/12: the queue's order in ONE piece, by the statement that asks about every open item at once (Bridge#queueOrder keeps
/// that form for the other callers) - the same generator otherwise, so the difference between this and the sliced model is the queue and the slicing, nothing else
const onePieceBridge = (b) => Object.create(b, { queueOrderSteps: { value: function* () { return b.queueOrder({ write: false }); } } });

const LIVE = join(BIN, 'live.json');
writeFileSync(LIVE, '[]');
writeFileSync(join(BIN, 'claude'), `#!/bin/sh\nif [ "$1" = agents ]; then cat ${JSON.stringify(LIVE)}; exit 0; fi\necho "[]"\n`); chmodSync(join(BIN, 'claude'), 0o755);

// ---------- the whiteboard's stand-in: what the board and the agents' snapshot talk to ----------
const SECRET = randomBytes(16).toString('hex');
const wb = { agents: 0, agentChats: 0, updates: 0, lists: 0 };
const board = { boards: [], elements: [] };
const stand = http.createServer((req, res) => {
  const chunks = []; req.on('data', d => chunks.push(d));
  req.on('end', () => {
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const tool = (payload) => reply(200, { content: [{ type: 'text', text: JSON.stringify(payload) }] });
    if ((req.headers.authorization || '').replace(/^Bearer\s+/i, '') !== SECRET) return reply(401, { error: 'unauthorized' });
    let body = {}; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { /* not JSON */ }
    const url = req.url.split('?')[0];
    if (url === '/api/tools') return reply(200, { tools: [] });
    if (url === '/api/display/agents') { wb.agents++; wb.agentChats = Math.max(wb.agentChats, (body.chats || []).length); return reply(200, { ok: true, chats: (body.chats || []).length, changed: 1 }); }
    if (url === '/api/tools/whiteboard_list') { wb.lists++; return tool({ whiteboards: board.boards }); }
    if (url === '/api/tools/whiteboard_create') { const created = { id: `wb${board.boards.length + 1}`, name: body.args?.name }; board.boards.push(created); return tool({ created }); }
    if (url === '/api/tools/whiteboard_get') return tool({ elements: board.elements });
    if (url === '/api/tools/whiteboard_update') {
      wb.updates++;
      const refs = {}, created = [], changed = [];
      for (const op of body.args?.ops || []) {
        if (op.op === 'add') { const id = `el${board.elements.length + 1}`; board.elements.push({ id }); if (op.ref) refs[op.ref] = id; created.push(id); }
        else if (op.element) changed.push(op.element);
      }
      return tool({ refs, created, changed });
    }
    return reply(404, { error: 'not_found' });
  });
});
run.defer(() => { stand.closeAllConnections?.(); stand.close(); });

// ---------- a second process writing to the same queue (a chat's hook does, all day) ----------
const WRITER = `
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[1]);
db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
const chats = Number(process.argv[2]);
const sid = (k) => String(k).padStart(8, '0') + '-aaaa-4bbb-8ccc-000000000000';
const ins = db.prepare("INSERT INTO items (agent, session_id, kind, summary, body, status, created_at) VALUES ('claude', ?, 'turn', ?, ?, ?, ?)");
const upd = db.prepare('UPDATE sessions SET last_seen = ? WHERE session_id = ?');
let n = 0, fail = 0;
setInterval(() => {
  try { db.exec('BEGIN IMMEDIATE'); ins.run(sid(n % chats), '**live ' + n + '**', 'x'.repeat(700), n % 20 === 0 ? 'open' : 'closed', Date.now()); upd.run(Date.now(), sid(n % chats)); db.exec('COMMIT'); n++; }
  catch (e) { fail++; try { db.exec('ROLLBACK'); } catch { /* none open */ } }
}, 50);
process.on('SIGTERM', () => { console.log(JSON.stringify({ writes: n, fail })); process.exit(0); });
`;

/// How long one commit's fsync takes on the disk the queue is built on (the sweep's receipts, a hook's writes). Measured 8/12: the internal SSD
/// median 4 ms / max 19 ms; the external /Volumes/Arbejde median 118 ms / p90 445 ms / max 4 168 ms - there ONE `UPDATE deliveries` took 2.2 s.
/// The live queue lives on the internal disk, so a run on a slow disk measures the disk, not the fix.
function fsyncProbe(dir) {
  const fd = openSync(join(dir, 'fsync-probe.bin'), 'w'), t = [];
  for (let i = 0; i < 30; i++) { writeSync(fd, Buffer.alloc(4096, i)); const s0 = performance.now(); fsyncSync(fd); t.push(performance.now() - s0); }
  closeSync(fd); t.sort((a, b) => a - b);
  return { median: t[15], p90: t[27], max: t[29] };
}
// ---------- one gateway run: start, probe, stop ----------
const JOBS = ['lifecycle', 'attention', 'agents', 'board', 'postbud'];
async function gatewayRun({ label, queue, spec, seconds }) {
  const dir = queue.dir, WB = T(`wb-${label}-`), KEY = randomBytes(32);
  writeFileSync(LIVE, JSON.stringify(liveFor(spec)));
  writeFileSync(join(WB, 'service.json'), JSON.stringify({ pid: process.pid, port: stand.address().port, secret: SECRET }), { mode: 0o600 });
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [dir], whiteboard: { controlBoard: true, agents: true }, postbud: { onDemand: true } }));
  const control = (seq, terminalUntil) => writeFileSync(join(dir, 'control.json'), JSON.stringify(signPayload(KEY, { v: 1, seq, remoteEnabled: true, terminalUntil, stopEpoch: 0, revokedClients: [], approvals: {} })));
  control(1, 0);
  for (const k of Object.keys(wb)) wb[k] = 0;
  const statusFile = join(dir, 'status.json'), FMT = join(run.root, `fmt-${label}.json`);
  // the counter's file is replaced atomically (fixtures/stor-koe-formatter-count.cjs), but a read can still meet a slow disk or a starved gateway: try for a second
  const fmtAt = async () => { for (let i = 0; i < 20; i++) { try { return JSON.parse(readFileSync(FMT, 'utf8')); } catch { await sleep(50); } } return null; };
  const fmtWhy = () => existsSync(FMT) ? 'the counter file was there but could not be read as JSON in a second of tries (a rig read, not the gateway)' : 'the counter file was not written (the formatter counter did not load in the gateway)';
  const readStatus = () => { try { return JSON.parse(readFileSync(statusFile, 'utf8')); } catch { return null; } };
  readFileSync(join(dir, 'bridge.sqlite'));   // the queue's pages in the system's cache, as on a gateway that has run a while (a cold read of a 70 MB file is the disk's time, not the loop's)
  const gw = spawn(process.execPath, [join(SRC, 'cli.js'), 'serve', '--enable'], { env: { ...process.env, CMCP_REMOTE_DIR: dir, CMCP_WHITEBOARD_DIR: WB,
    CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATE_DIR: T(`state-${label}-`), CMCP_STATUS_IKON: '0',
    CMCP_ATTENTION_MS: '500', CMCP_LIFECYCLE_MS: '500', CMCP_BOARD_MS: '500', CMCP_AGENTS_MS: '500', CMCP_AGENTS_BEAT_MS: '1500', CMCP_POSTBUD_CHECK_MS: '2000',
    CMCP_CLAUDE_BIN: join(BIN, 'claude'), CMCP_CLAUDE_PROJECTS: run.dirs.projects, CMCP_CODEX_SESSIONS: run.dirs.codex,
    CMCP_STOR_KOE_FMT_FILE: FMT, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(join(HERE, 'fixtures', 'stor-koe-formatter-count.cjs'))}` }, stdio: ['pipe', 'ignore', 'pipe'] });
  let errText = ''; gw.stderr.on('data', d => { errText += d; });
  let writer = null, writerOut = '';
  try {
    // the start is a precondition, not a timing under test (60 s like the other gateway tests; a 70 MB queue is opened here)
    const st = await until(() => { if (gw.exitCode !== null || gw.signalCode !== null) throw new Error(`gateway exited (exit ${gw.exitCode}, signal ${gw.signalCode}): ${errText.slice(-300)}`);
      const s = readStatus(); return s?.pid === gw.pid && s.port ? s : null; }, 120_000);
    if (!st) throw new Error(`the gateway did not start within 120 s: ${errText.slice(-300)}`);
    const base = `http://127.0.0.1:${st.port}`;
    if (!await until(async () => { try { return (await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(10_000) })).ok; } catch { return false; } }, 60_000)) throw new Error('/healthz never answered after the start');
    control(2, Date.now() + 3600_000);   // Terminal on, so the postbud check reaches wakeNeeded (a test run never starts a real postbud)
    writer = spawn(process.execPath, ['--no-warnings', '-e', WRITER, join(dir, 'bridge.sqlite'), String(spec.chats)], { stdio: ['ignore', 'pipe', 'pipe'] });
    writer.stdout.on('data', d => { writerOut += d; });
    // ---- the window: /healthz and the heartbeat, each every 100 ms; an error counts as 10 s (a dead gateway is not a fast one) ----
    const canary = spawn(process.execPath, ['--no-warnings', '-e', CANARY], { stdio: ['pipe', 'pipe', 'ignore'] }); let canaryOut = ''; canary.stdout.on('data', d => { canaryOut += d; });
    const diskCanary = spawn(process.execPath, ['--no-warnings', '-e', DISK_CANARY, dir], { stdio: ['pipe', 'pipe', 'ignore'] }); let diskOut = ''; diskCanary.stdout.on('data', d => { diskOut += d; });
    const fmt0 = await fmtAt();
    const lat = [], beats = [], answers = [], j0 = JSON.parse(JSON.stringify(readStatus()?.timerJobs || null)), wb0 = { ...wb }, w0 = performance.now(); let last = null, stop = false;
    const health = (async () => {
      while (!stop) {
        const s = performance.now();
        try { const r = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(10_000) }); await r.arrayBuffer(); lat.push(r.ok ? performance.now() - s : 10_000); }
        catch { lat.push(Math.max(10_000, performance.now() - s)); }
        answers.push({ from: s - w0, to: performance.now() - w0, ms: lat[lat.length - 1] });
        await sleep(100);
      }
    })();
    // opt-in (CMCP_STOR_KOE_SAMPLE_DIR): when the heartbeat is older than SAMPLE_AT_MS the test GATEWAY's main thread is sampled for 3 s (/usr/bin/sample, its pid only) and its
    // CPU time / page-ins are read before and after - a stall is then attributed (CPU time advancing = JS or GC; not advancing with an I/O call on top = blocked on the disk;
    // page-ins advancing = paged) instead of inferred from a timing. Never changes a verdict.
    const psOf = (pid) => new Promise(r => execFile('/bin/ps', ['-o', 'cputime=,pagein=,rss=,state=', '-p', String(pid)], { timeout: 5000 }, (e, out) => r(e ? '?' : String(out).trim().replace(/\s+/g, ' '))));
    const samples = []; let sampling = null;
    const sampleStall = (age) => {
      if (!SAMPLE_DIR || sampling || samples.length >= 6) return;
      const k = samples.length + 1, file = join(SAMPLE_DIR, `stall-${label}-${k}.txt`), t0 = Date.now(), at = performance.now() - w0;
      samples.push({ k, age, atS: at / 1000, file });
      sampling = (async () => {
        const before = await psOf(gw.pid);
        await new Promise(res => { const sm = cpSpawn('/usr/bin/sample', [String(gw.pid), '3', '5', '-file', file], { stdio: 'ignore' }); sm.on('exit', res); sm.on('error', res); });
        Object.assign(samples[k - 1], { before, after: await psOf(gw.pid), wallMs: Date.now() - t0 });
        sampling = null;
      })();
    };
    const beat = (async () => {
      while (!stop) { const j = readStatus(); if (j?.heartbeatAt) { const age = Date.now() - j.heartbeatAt; beats.push(age); last = j; if (age >= SAMPLE_AT_MS) sampleStall(age); } await sleep(100); }
    })();
    await sleep(seconds * 1000);
    stop = true; const w1 = performance.now() - w0; await Promise.all([health, beat]); if (sampling) await sampling;
    canary.stdin.end(); await until(() => canary.exitCode !== null || canary.signalCode !== null, 5000); let cpu = []; try { cpu = JSON.parse(canaryOut.trim().split('\n').pop()); } catch { /* none */ }
    diskCanary.stdin.end(); await until(() => diskCanary.exitCode !== null || diskCanary.signalCode !== null, 15000); let disk = []; try { disk = JSON.parse(diskOut.trim().split('\n').pop()); } catch { /* none */ }
    const fmt1 = await fmtAt();
    const alive = gw.exitCode === null && gw.signalCode === null;
    await run.stop(writer); writer = null;
    let writes = null; try { writes = JSON.parse(writerOut.trim().split('\n').pop()).writes; } catch { /* lost with the signal */ }
    const sum = (o) => (o ? o.toLocaleTimeString + o.toLocaleString + o.toLocaleDateString : NaN);
    const fmt = fmt0 && fmt1 ? { toLocale: sum(fmt1) - sum(fmt0), intl: fmt1.intl - fmt0.intl } : null;
    return { lat, beats, answers, cpu, disk, windowMs: w1, status: readStatus() || last, alive, writes, errText, base, fmt, fmtWhy: fmt ? null : fmtWhy(), j0, wb0, samples };
  } finally {
    if (writer) await run.stop(writer);
    await run.stop(gw);
  }
}
/// what the second process and the sweep left in the queue (read after the gateway has stopped)
function leftIn(dir) {
  const d = new DatabaseSync(join(dir, 'bridge.sqlite'));
  try {
    return { live: d.prepare("SELECT COUNT(*) n FROM items WHERE summary LIKE '**live %'").get().n,
      blockedHeads: d.prepare("SELECT COUNT(*) n FROM deliveries WHERE status = 'pending' AND blocked_at IS NOT NULL").get().n };
  } finally { d.close(); }
}

// ---------- the in-process checks: two identical 30-chat queues, Date.now held still ----------
async function unitChecks() {
  const NOW = Date.now();
  writeHeavy(NOW);
  writeFileSync(LIVE, JSON.stringify(liveFor(MID)));
  const live = liveFor(MID);
  const A = buildQueue(T('mid-a-'), MID, NOW), B = buildQueue(T('mid-b-'), MID, NOW), C = buildQueue(T('mid-c-'), MID, NOW);
  const mkTools = (q) => { const t = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, terminalOnFor() { return true; }, terminalUntilFor() { return 0; }, terminalUntil: 0 },
    projects: { list: () => [] }, status: { error() {}, activity() {}, set() {}, s: {} }, postbud: { onDemand: true }, version: 't' }); t._bridge = q.b; return t; };
  const tA = mkTools(A), tB = mkTools(B), tC = mkTools(C);
  const seen = new Set(), prepA = A.b.db.prepare.bind(A.b.db);
  A.b.db.prepare = (sql) => { seen.add(sql); return prepA(sql); };
  let turns = 0; const turn = () => { turns++; return Promise.resolve(); };
  const slicing = { budgetMs: 0, turn };   // budget 0: every step hands the thread back, so the count says how many steps there are
  const x = {};
  const rowsOf = (q) => q.b.db.prepare('SELECT id, status, blocked_kind, blocked_reason, blocked_at, started_at, started_evidence FROM deliveries ORDER BY id').all();
  const calls = (t) => { const orig = t.waitingSteps.bind(t), c = { n: 0 }; t.waitingSteps = function* () { c.n++; return yield* orig(); }; return c; };
  const realNow = Date.now; Date.now = () => NOW;
  try {
    await guard('H5 (overview)', async () => {
      const args = { db: A.b.db, live, now: NOW, mtime: () => NOW - 120_000 };
      const a = overview.chatOverview(args); turns = 0;
      const b = await overview.chatOverviewAsync(args, slicing); x.ovTurns = turns;
      check('H5 the chat overview is the same rows in the same order at once and in slices', a.chats.length >= MID.chats - 5 && JSON.stringify(a) === JSON.stringify(b), `${a.chats.length} chats, ${JSON.stringify(a).length} chars`);
    });
    await guard('H5 (waiting list)', async () => {
      const a = tA.waitingDeliveries(); turns = 0;
      const b = await tA.waitingDeliveriesAsync(slicing); x.wTurns = turns; x.waiting = a.length;
      check('H5 the waiting list is the same rows in the same order at once and in slices', a.length >= MID.heads * MID.perHead && JSON.stringify(a) === JSON.stringify(b), `${a.length} rows`);
    });
    await guard('H12', async () => {
      // 9/12: wakeNeeded runs in ONE piece on the gateway's thread (every pending delivery, in the postbud check). Measured on the 2 000-pending queue at load ~30:
      // 306-416 ms of CPU and 4 101 prepared statements - one chat's row and its head of line asked for again for EVERY delivery of the chat, and `instruction`
      // read for all 2 000 - which at a CPU share of ~20 % held the thread 6.0 s (the postbud job's longest stretch; /healthz 7.3 s, heartbeat 7.3 s). The old reading is kept
      // here as the specification: the same deliveries, but the queue asked once per chat.
      const liveNow = liveClaudeSessions({ fresh: true });
      const wakeRef = (b) => b.db.prepare("SELECT * FROM deliveries WHERE status = 'pending' AND agent = 'claude' ORDER BY id").all()
        .filter(d => { const s = b.session(d.session_id); if (!s || b.pendingFor(d.session_id)?.id !== d.id || b.modActive(s) || d.blocked_kind === 'unreachable' || d.blocked_kind === 'stale' || b.isStale(d) || b.limitedNow(s) || Number(d.retry_at) > Date.now() || (Number(d.wake_count) || 0) >= WAKE_CAP) return false;
          const l = liveNow.find(x => x.sessionId === d.session_id); return l ? l.status === 'idle' : !b.resumeWaits(s); })
        .map(d => ({ delivery: d.id, chat: b.session(d.session_id)?.label || d.session_id.slice(0, 8) }));
      const pendingRows = A.b.db.prepare("SELECT session_id FROM deliveries WHERE status = 'pending' AND agent = 'claude'").all(), chats = new Set(pendingRows.map(r => r.session_id)).size;
      const ref = wakeRef(A.b);
      const wrapped = A.b.db.prepare; let prepares = 0, selectAll = 0;
      A.b.db.prepare = (sql) => { prepares++; if (/^\s*SELECT \*\s+FROM deliveries WHERE status = 'pending' AND agent = 'claude'/.test(sql)) selectAll++; return wrapped(sql); };
      let got; try { got = tA.wakeNeeded(); } finally { A.b.db.prepare = wrapped; }
      check('H12 wakeNeeded names the same deliveries as the reading that asked the queue about every delivery', ref.length >= MID.heads - 5 && JSON.stringify(got) === JSON.stringify(ref), `${got.length} of ${pendingRows.length} pending deliveries (${chats} chats) named, the reference names ${ref.length}`);
      check('H12b wakeNeeded asks the queue about each chat once, not once per delivery, and does not read the instruction text of every delivery', prepares <= 3 * chats + 10 && selectAll === 0,
        `${prepares} prepared statements for ${pendingRows.length} pending deliveries of ${chats} chats (budget ${3 * chats + 10}; the per-delivery reading needs ${pendingRows.length * 2 + chats + 1}), the list ${selectAll ? 'reads every column' : 'reads only the columns the filter uses'}`);
    });
    await guard('H13', async () => {
      // 9/12: the gateway's /healthz and heartbeat wait for the longest stretch its thread runs WITHOUT handing it back - and how long that takes on the wall clock is that stretch's CPU
      // time divided by the share of a core the gateway gets. On the real Mac that share is a tenth or less all day (load 30-60), so no timing can be judged there; the CPU time of
      // the stretch does not depend on the load (measured 9/12 at load 75-105: the same 45-53 ms for wakeNeeded as at load 30). Measured with the thread's own CPU clock on the
      // 2 000-pending queue, with the gateway's slice budget (20 ms): the longest stretch of every job - the sliced ones between hand-backs, the one-piece ones whole.
      // The limit is 400 ms: a tenth of a core turns that into 4 s, two thirds of the panel's 6-s line; CPU time itself grows by a third at load ~200 (the board's model: 157-200 ms at
      // load ~100, 256 ms at ~200). Left after wakeNeeded's change (9/12): the board's model, one piece - sliced since (below, H13b); wakeNeeded before its change was 306-416 ms; the sliced
      // jobs 16-71 ms; the lifecycle sweep in one piece would be 1 440 ms and the waiting list 442-661 ms, so a job that stops handing the thread back is caught (mutant
      // KOE-skiven-giver-aldrig-traaden-tilbage-maalt-i-cpu).
      const cpuMs = () => { const u = (process.threadCpuUsage || process.cpuUsage).call(process); return (u.user + u.system) / 1000; };
      const hand = () => new Promise(r => setImmediate(r));
      const D = buildQueue(T('big-d-'), BIG, NOW), tD = mkTools(D), liveBig = liveFor(BIG);
      writeFileSync(LIVE, JSON.stringify(liveBig));
      try {
        // best of three (the first also warms the page cache): what the machine adds to a stretch - a page read from a busy disk, a neighbour on the same cache - only ever makes it
        // longer (9/12: the board's model took 157-256 ms of CPU at load 100-245 on the internal disk and 513 ms with the queue on the SanDisk at load 135), so the shortest
        // of three runs is the stretch's own cost
        const out = {}, keep = (name, ms) => { out[name] = Math.min(out[name] ?? Infinity, ms); }; let boardTurns = 0;
        const sliced = async (name, fn) => { let last = cpuMs(), max = 0; const turn = async () => { const c = cpuMs(); max = Math.max(max, c - last); await hand(); last = cpuMs(); };
          await fn({ budgetMs: 20, turn }); max = Math.max(max, cpuMs() - last); keep(name, max); };
        const once = (name, fn) => { const c0 = cpuMs(); fn(); keep(name, cpuMs() - c0); };
        const args = { db: D.b.db, live: liveBig, now: NOW, mtime: () => NOW - 120_000 };
        for (let round = 0; round < 3; round++) {
          await sliced('chat overview', (sl) => overview.chatOverviewAsync(args, sl));
          await sliced('waiting list', (sl) => tD.waitingDeliveriesAsync(sl));
          await sliced('lifecycle sweep', (sl) => tD.lifecycleSweepAsync(sl));
          once('wakeNeeded', () => tD.wakeNeeded());
          // the board's model as the gateway runs it (boardModelAsync, slice budget 20 ms); on the code before 9/12 there is only the one-piece boardModel, and that is what is measured
          // (with the budget the gateway gives it: no budgetMs here, so boardModelAsync's own 5 ms applies, and the hand-backs are counted)
          if (boardModelAsync) await sliced('board model', (sl) => boardModelAsync({ bridge: D.b, live: liveBig, waiting: [], readOnly: true }, { turn: async () => { boardTurns++; await sl.turn(); } }));
          else once('board model', () => boardModel({ bridge: D.b, live: liveBig, waiting: [], readOnly: true }));
        }
        const LIMIT = 400, worstJob = Object.entries(out).sort((a, b) => b[1] - a[1])[0];
        check(`H13 no job holds the gateway's thread for more than ${LIMIT} ms of CPU without handing it back (on the 2 000-pending queue; CPU time, so the machine's load does not matter)`, worstJob[1] <= LIMIT,
          `longest stretch of each, best of three (CPU ms): ${Object.entries(out).map(([k, v]) => `${k} ${ms0(v)}`).join(' · ')}`);
        // 9/12: the board job is the waiting list (sliced since 8/12) and then the model. The model was 93-256 ms in one piece (80-90 ms of it the queue's order asking about every open
        // item of the 800 at once, the approvals table read for each); now the line is read (12-15 ms) and each of its items asked about in a step of its own, the agents and
        // the deliveries in steps: 20-25 ms per stretch with the 20-ms budget, 25-36 ms in all. At a CPU share of 4 % that is 0.6 s, not 6 s. 50 ms is the aim; the old one-piece
        // reading (by the queue's own statement, the mutant) is 93+ ms and fails it, the sliced one has 2x to spare at the load of this Mac (CPU time grows by a third at ~200).
        const BOARD_LIMIT = 50, board = ['waiting list', 'board model'].map(k => [k, out[k]]);
        check(`H13b the board job (the waiting list, then the model) never holds the gateway's thread for more than ${BOARD_LIMIT} ms of CPU - on the 2 000-pending queue, CPU time, best of three${boardModelAsync ? '' : ' (this code has only the one-piece model)'}`,
          board.every(([, v]) => v <= BOARD_LIMIT), board.map(([k, v]) => `${k} ${ms0(v)}`).join(' · '));
        check(`H13d the board model, with the slice budget the gateway gives it (BOARD_SLICE_MS), hands the thread back on the 2 000-pending queue - its two biggest steps are 7-15 ms of CPU each`,
          !!boardModelAsync && boardTurns >= 3, boardModelAsync ? `${boardTurns} hand-backs in three runs` : 'there is no sliced model on this code');
        // the same rows in the same order, whichever way the model is read: in one piece by the reading it replaced (the queue's order by the one statement), at once, and in slices
        // (H14 does it on 60 chats in every state; here on the queue the other checks use, as H12 does for wakeNeeded)
        if (!boardModelAsync) check('H13c the board model gives the same rows at once, in slices and in the one-piece reading it replaced - there is no sliced model on this code', false, 'boardModelAsync is not exported by control-board.js');
        else {
          const args = { bridge: D.b, live: liveBig, waiting: [], readOnly: true };
          const ref = boardModel({ ...args, bridge: onePieceBridge(D.b) }), at1 = boardModel(args), sl20 = await boardModelAsync(args, { budgetMs: 20, turn: hand }), sl0 = await boardModelAsync(args, { budgetMs: 0, turn: hand });
          check('H13c the board model gives the same rows in the same order in the one-piece reading it replaced, at once and in slices (20 ms and one hand-back per step) - on the 2 000-pending queue',
            [at1, sl20, sl0].every(m => JSON.stringify(m) === JSON.stringify(ref)) && ref.queue.body.length >= 6 && ref.agents.body.length >= 10 && ref.deliveries.body.length >= 6,
            `${JSON.stringify(ref).length} chars; ${ref.queue.head} · ${ref.agents.head} · ${ref.deliveries.body.length} delivery lines`);
        }
        // H13e (9/12) the line's open items are read in pages (lineOfSteps: one statement per step, the open items LINE_PAGE at a time by id) - the same rows in the same order as the one
        // statement they replace (kept here as raw SQL). The 2 000-pending queue's line is only 6 rows of its 800 open items, so a wide line is built too: 2 x LINE_PAGE + 37 chats, every
        // third with an older open item (history) and every seventh of those with a pending approval request (so it waits too) - the line is ~490 rows over three pages, cut where the
        // pages cut. Both end on a full page and an empty one (the page boundary) or a short one; and the steps really hand back.
        const rawLine = (b) => { const newest = new Map(b.db.prepare("SELECT session_id, MAX(id) m FROM items WHERE NOT (status = 'closed' AND COALESCE(close_reason, '') LIKE 'trin:%') GROUP BY session_id").all().map(r => [r.session_id, r.m]));
          const asks = new Set(b.db.prepare("SELECT item_id FROM approvals WHERE status = 'pending' AND item_id IS NOT NULL AND expires_at >= ?").all(Date.now()).map(r => r.item_id));
          return b.db.prepare("SELECT * FROM items WHERE status = 'open'").all().filter(i => newest.get(i.session_id) === i.id || asks.has(i.id)); };
        const stepsOf = (b) => { if (typeof b.lineOfSteps !== 'function') return { n: -1, rows: null }; const g = b.lineOfSteps({ write: false }); let n = 0; for (let r = g.next(); ; r = g.next()) { if (r.done) return { n, rows: r.value }; n++; } };
        const W = LINE_PAGE ? 2 * LINE_PAGE + 37 : 437, wideDir = T('wide-line-'), wb = new Bridge(wideDir);
        try {
          const wI = wb.db.prepare("INSERT INTO items (agent, session_id, kind, summary, body, status, created_at) VALUES ('claude', ?, 'turn', ?, 'b', 'open', ?)");
          const wA = wb.db.prepare("INSERT INTO approvals (id, item_id, session_id, action, action_sha, risk, why, status, created_at, expires_at) VALUES (?, ?, ?, 'prøve', 'sha', 'low', 'test', 'pending', ?, ?)");
          wb.db.exec('BEGIN');
          for (let c = 0; c < W; c++) { const s = sid(c);
            if (c % 3 === 0) { const old = Number(wI.run(s, `old ${c}`, NOW - 7_200_000).lastInsertRowid); if (c % 21 === 0) wA.run(`wide_${c}`, old, s, NOW - 60_000, NOW + 3_600_000); }
            wI.run(s, `newest ${c}`, NOW - 60_000); }
          wb.db.exec('COMMIT');
          const wideRaw = rawLine(wb), wideOpen = wb.db.prepare("SELECT COUNT(*) n FROM items WHERE status = 'open'").get().n, wideStep = stepsOf(wb);
          const openN = D.b.db.prepare("SELECT COUNT(*) n FROM items WHERE status = 'open'").get().n, rawRows = rawLine(D.b), bigStep = stepsOf(D.b);
          const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
          check('H13e the line of the queue, read in pages (lineOfSteps), is the same rows in the same order as the one statement it replaced - at once (lineOf), drained and stepped - on a wide line over three pages and on the 2 000-pending queue (four full pages and an empty one)',
            !!LINE_PAGE && wideOpen > 2 * LINE_PAGE && wideRaw.length > 400 && same(wb.lineOf({ write: false }), wideRaw) && same(wideStep.rows, wideRaw) && wideStep.n === 2 + Math.floor(wideOpen / LINE_PAGE)
              && openN % LINE_PAGE === 0 && same(D.b.lineOf({ write: false }), rawRows) && same(bigStep.rows, rawRows) && bigStep.n === 2 + openN / LINE_PAGE,
            LINE_PAGE ? `wide: ${wideOpen} open items, ${wideRaw.length} in the line, ${wideStep.n} steps; 2 000-pending queue: ${openN} open, ${rawRows.length} in the line, ${bigStep.n} steps (page ${LINE_PAGE})` : 'this code has no paged line (lineOfSteps)');
        } finally { wb.close(); }
      } finally { writeFileSync(LIVE, JSON.stringify(live)); D.b.close(); }
    });
    await guard('H5 (lifecycle sweep)', async () => {
      const cA = calls(tA), cB = calls(tB);
      const nA = tA.lifecycleSweep(); turns = 0;
      const nB = await tB.lifecycleSweepAsync(slicing); x.lcTurns = turns;
      const ra = rowsOf(A), rb = rowsOf(B), queued = ra.filter(r => /^queued for/.test(r.blocked_reason || '')).length;
      x.open = ra.filter(r => ['pending', 'handed_over'].includes(r.status) && !r.completed_at).length;
      check('H5 the lifecycle sweep returns the same count and leaves the same receipt on every delivery at once and in slices', nA > 0 && nA === nB && JSON.stringify(ra) === JSON.stringify(rb), `count ${nA} / ${nB}, ${ra.length} rows`);
      check('H5b the sweep reads the waiting list once however many heads of line need it', cA.n === 1 && cB.n === 1 && queued >= 2, `list read ${cA.n}x (at once) / ${cB.n}x (slices) for ${queued} heads that needed it`);
    });
    await guard('H5 (tool)', async () => {
      // bridge_overview as ChatGPT calls it: through RemoteTools.call, which runs overviewSliced (the sliced twin) - not the direct, drained method
      let viaSliced = 0; const o = tA.overviewSliced.bind(tA); tA.overviewSliced = (a) => { viaSliced++; return o(a); };
      const direct = tA.bridge_overview({}), viaCall = await tA.call('bridge_overview', {}, { scopes: ['read'], clientId: 'koe-test' });
      const dt = direct.content?.[0]?.text, ct = viaCall.content?.[0]?.text;
      check('H5 bridge_overview called as a tool (the sliced twin) answers the same text as the direct call', !viaCall.isError && viaSliced === 1 && !!dt && dt.length > 1000 && dt === ct,
        `${dt?.length} chars direct / ${ct?.length} chars through the tool, sliced twin called ${viaSliced}x${viaCall.isError ? ' - ' + ct?.slice(0, 120) : ''}`);
    });
    await guard('H11', async () => {
      // the sweep reads its list at the start and the round now lasts as long as the event loop's other work lets it: a hook can change a
      // delivery BETWEEN two slices. The step must judge the delivery as it is NOW (R7 BØR-1).
      const db = C.b.db, row = (id) => db.prepare('SELECT status, blocked_at, blocked_kind, blocked_reason FROM deliveries WHERE id = ?').get(id);
      const headOf = (c) => db.prepare("SELECT MIN(id) id FROM deliveries WHERE session_id = ? AND status = 'pending'").get(sid(c)).id;
      const alone = (c) => { const h = headOf(c); db.prepare("DELETE FROM deliveries WHERE session_id = ? AND status = 'pending' AND id != ?").run(sid(c), h); return h; };   // a head with nothing behind it
      const handed = alone(MID.heads - 2), untouched = alone(MID.heads - 3);
      const gave = db.prepare("SELECT id FROM deliveries WHERE status = 'handed_over' ORDER BY id LIMIT 1").get().id, pause = 'the chat answered with an API error (529) - it is tried again at 13:37';
      let k = 0;
      const between = async () => { if (++k !== 3) return;
        db.prepare("UPDATE deliveries SET status = 'handed_over', delivered_at = ?, via = 'prompt-hook' WHERE id = ?").run(NOW, handed);   // the prompt hook hands it over
        db.prepare("UPDATE deliveries SET status = 'pending', delivered_at = NULL, via = NULL, blocked_at = ?, blocked_kind = 'delivery', blocked_reason = ?, retry_at = ? WHERE id = ?").run(NOW, pause, NOW + 180_000, gave); };   // the StopFailure hook gives one back
      await tC.lifecycleSweepAsync({ budgetMs: 0, turn: between });
      const h = row(handed), g = row(gave), u = row(untouched);
      check('H11 a delivery that changes between two slices of the sweep is judged as it is NOW: the one a hook handed over gets no «queued for N min», the one given back keeps its pause\'s reason',
        k > 3 && h.status === 'handed_over' && h.blocked_kind === null && h.blocked_reason === null && g.status === 'pending' && g.blocked_reason === pause,
        `handed over: ${h.status}/${h.blocked_kind}/${h.blocked_reason}; given back: ${g.status}/${g.blocked_reason}`);
      check('H11b control: the same sweep DOES write «queued for N min» on a head nobody touched (so H11 proves something)', /^queued for/.test(u.blocked_reason || ''), `untouched head: ${u.blocked_kind}/${u.blocked_reason}`);
    });
    await guard('H14', async () => {
      // 9/12: the board's model in slices must be the board it was in one piece: the same rows, the same order, the same fields. The reading it replaced is kept here as the
      // specification (the queue's order by the one statement that asks about every open item - Bridge#queueOrder still has it - and everything else by the same generator),
      // and every row the board prints is also checked against the queue itself (SQL), so a row the generator drops or doubles cannot hide behind the reference.
      if (!boardModelAsync || !slice) { check('H14 the board model in slices is the board it was in one piece - there is no sliced model on this code', false, 'boardModelAsync is not exported by control-board.js');
        check('H14b every row the board prints is the queue\'s own row - there is no sliced model on this code to check', false, 'boardModelAsync is not exported by control-board.js'); return; }
      const R = buildBoardQueue(T('board-r-'), NOW), b = R.b;
      try {
        const args = boardArgs(b), line = b.lineOf({ write: false }), ref = b.queueOrder({ write: false }), openN = b.db.prepare("SELECT COUNT(*) n FROM items WHERE status = 'open'").get().n;
        const decided = b.db.prepare('SELECT session_id FROM decisions ORDER BY id DESC LIMIT 1').get().session_id;
        let bTurns = 0;
        const turn = async () => { bTurns++; };
        const stepsOnce = slice.drain(b.queueOrderSteps()), stepsSliced = await slice.sliced(b.queueOrderSteps(), { budgetMs: 0, turn: async () => {} });
        const REF = boardModel({ ...args, bridge: onePieceBridge(b) }), M = boardModel(args), S20 = await boardModelAsync(args, { budgetMs: 20, turn: async () => {} }), S0 = await boardModelAsync(args, { budgetMs: 0, turn });
        x.bTurns = bTurns; x.bLine = line.length;
        // the fixture must really exercise what it claims: a line smaller than the open items, items left out because their answer is on its way, the rotation after a decision
        const exercised = line.length >= 40 && openN > line.length && line.length - ref.length >= 10 && ref.length >= 20 && ref[0].session_id !== decided;
        check('H14 the board model gives the same rows in the same order and fields in the one-piece reading it replaced, at once and in slices (20 ms, and one hand-back per step) - on 60 chats in every state the queue judges',
          exercised && [M, S20, S0].every(m => JSON.stringify(m) === JSON.stringify(REF)) && JSON.stringify(stepsOnce) === JSON.stringify(ref) && JSON.stringify(stepsSliced) === JSON.stringify(ref),
          `${openN} open items, ${line.length} in the line, ${ref.length} in the queue (${line.length - ref.length} answered or left out), first of the queue is not the chat just decided on: ${ref[0]?.session_id !== decided}; `
          + `model ${JSON.stringify(REF).length} chars; at once ${JSON.stringify(M) === JSON.stringify(REF)}, 20 ms ${JSON.stringify(S20) === JSON.stringify(REF)}, per step ${JSON.stringify(S0) === JSON.stringify(REF)}; the queue's order at once ${JSON.stringify(stepsOnce) === JSON.stringify(ref)}, in slices ${JSON.stringify(stepsSliced) === JSON.stringify(ref)}`);
        // the rows against the queue itself: what a column prints is what the queue holds, in its order, and each count is the length of the list printed beside it
        const ids = (lines, re) => lines.map(l => re.exec(l)?.[1]).filter(Boolean);
        const sqlDeliveries = b.db.prepare('SELECT id FROM deliveries ORDER BY id DESC LIMIT 6').all().map(r => String(r.id));
        const sqlApprovals = b.db.prepare("SELECT id FROM approvals WHERE status = 'pending' AND expires_at >= ? ORDER BY created_at").all(NOW).map(r => r.id);
        const busyN = liveBoard().filter(l => l.status === 'busy').length, num = (t) => Number(/(\d+)/.exec(t)?.[1]);
        const bad = [];
        for (const [label, m] of [['at once', M], ['in slices', S0]]) {
          const q = ids(m.queue.body.slice(2), /#(\d+)/), dl = ids(m.deliveries.body.filter(l => /^#\d/.test(l)), /^#(\d+)/), ap = ids(m.approvals.body, /^(ap_\d+)/), bl = ids(m.blocked.body, /^#(\d+)/);
          if (JSON.stringify(q) !== JSON.stringify(ref.slice(0, 8).map(i => String(i.id)))) bad.push(`${label}: the queue lists ${q} not ${ref.slice(0, 8).map(i => i.id)}`);
          if (num(m.queue.head) !== ref.length || num(m.queue.body[0]) !== ref.length) bad.push(`${label}: the queue says ${num(m.queue.head)} / ${num(m.queue.body[0])}, it holds ${ref.length}`);
          if (JSON.stringify(dl) !== JSON.stringify(sqlDeliveries)) bad.push(`${label}: the deliveries are ${dl} not ${sqlDeliveries}`);
          if (JSON.stringify(ap) !== JSON.stringify(sqlApprovals) || num(m.approvals.head) !== sqlApprovals.length + 1) bad.push(`${label}: the approvals are ${ap} (${m.approvals.head}) not ${sqlApprovals}`);
          if (JSON.stringify(bl) !== JSON.stringify(['901', '902'])) bad.push(`${label}: the blocked rows are ${bl}`);
          if (num(m.agents.head) !== busyN) bad.push(`${label}: ${num(m.agents.head)} working, the list says ${busyN}`);
        }
        check('H14b every row the board prints is the queue\'s own row: the queue\'s first eight and its count, the six last deliveries, the pending approvals, the blocked rows, the working chats - at once and in slices',
          bad.length === 0 && sqlDeliveries.length === 6 && sqlApprovals.length >= 5, bad.join(' ;; ') || `queue ${ref.length} (first eight listed), deliveries ${sqlDeliveries}, ${sqlApprovals.length} approvals, ${busyN} working`);
      } finally { b.close(); }
    });
    await guard('H14c', async () => {
      // the queue changes between two slices of the board (as H11 does for the sweep): the line is read at the start, and each of its items is then judged as it is NOW - one the
      // owner closed, or answered, since the line was read is not listed (the board never shows what the queue has already given up), one nobody touched is (control), and an item that arrives
      // meanwhile comes with the next round. Every count stays the length of its list: the model's lists are each one array, however many slices it took.
      if (!boardModelAsync || !slice) { check('H14c an item that changes between two slices of the board is judged as it is NOW - there is no sliced model on this code', false, 'boardModelAsync is not exported by control-board.js'); return; }
      const R = buildBoardQueue(T('board-c1-'), NOW), R2 = buildBoardQueue(T('board-c2-'), NOW);
      try {
        const scenario = (q) => {
          const b = q.b, db = b.db, line0 = b.lineOf({ write: false }), order0 = b.queueOrder({ write: false }).map(i => i.id);
          // 9/12 (board mutant KOE-koeen-dommer-ikke-punktet-som-det-er-nu survived): the line is read in pages (lineOfSteps), so a hook at a fixed
          // hand-back fired INSIDE the line's reading and the closed item never came into the line - the item-by-item check was never met. The hook now
          // fires after the whole line is read and its first item is judged: lineTurns = the line's own hand-backs, counted on the same queue.
          const lineTurns = [...b.lineOfSteps({ write: false })].length;
          // judged after the hook, so not the line's first item; Y has no approval request pending (such an item always waits: a free instruction does not answer it)
          const asked = new Set(db.prepare("SELECT item_id FROM approvals WHERE status = 'pending' AND expires_at >= ?").all(NOW).map(r => r.item_id)), rest = line0.slice(1).filter(i => order0.includes(i.id));
          const X = rest.at(-1), Y = rest.filter(i => i !== X && !asked.has(i.id)).at(-1), Z = rest.filter(i => i !== X && i !== Y)[Math.floor(rest.length / 2)];
          let k = 0, newer = null;
          // `after` = the number of hand-backs before the hook: the board has the agents' step, the line, then one step per item; the order alone has the line, then one per item
          const hook = (after) => async () => { if (++k !== after) return;
            db.prepare("UPDATE items SET status = 'closed', closed_at = ?, close_reason = 'handled' WHERE id = ?").run(NOW, X.id);   // the owner closes X
            db.prepare("INSERT INTO deliveries (item_id, agent, session_id, instruction, status, created_at) VALUES (NULL, 'claude', ?, 'Gør det.', 'pending', ?)").run(Y.session_id, NOW);   // ... answers Y
            newer = Number(db.prepare("INSERT INTO items (agent, session_id, kind, summary, body, status, created_at) VALUES ('claude', ?, 'turn', '**newer**', 'n', 'open', ?)").run(Z.session_id, NOW).lastInsertRowid); };   // ... Z's chat reports again
          // what the picture should be: the items the queue listed when the line was read, without X and Y, ordered as the queue orders (Bridge#ordered)
          const expected = () => b.ordered(line0.filter(i => order0.includes(i.id) && i.id !== X.id && i.id !== Y.id), new Set(), Date.now()).map(i => i.id);
          return { b, order0, X, Y, Z, hook, newer: () => newer, expected, k: () => k, lineTurns };
        };
        const s1 = scenario(R), got = (await slice.sliced(s1.b.queueOrderSteps(), { budgetMs: 0, turn: s1.hook(s1.lineTurns + 2) })).map(i => i.id), exp = s1.expected();
        const after = s1.b.queueOrder({ write: false }).map(i => i.id), nextRound = slice.drain(s1.b.queueOrderSteps()).map(i => i.id);
        check('H14c the queue\'s order, read in slices while the owner closes one item, answers another and a third chat reports again, judges each item as it is NOW: the closed and the answered one are left out, the untouched ones and the third (the line as read) stay',
          s1.k() > 3 && JSON.stringify(got) === JSON.stringify(exp) && !got.includes(s1.X.id) && !got.includes(s1.Y.id) && got.includes(s1.Z.id) && !got.includes(s1.newer()) && s1.order0.includes(s1.X.id) && s1.order0.includes(s1.Y.id),
          `closed #${s1.X.id}, answered #${s1.Y.id}, newer item #${s1.newer()} for #${s1.Z.id}'s chat; listed ${got.length} (expected ${exp.length}): ${JSON.stringify(got) === JSON.stringify(exp) ? 'as expected' : got.join(',') + ' not ' + exp.join(',')}; before the change ${s1.order0.length} with both listed (control)`);
        check('H14c the next round shows the new state: the queue in slices is again the queue by the one-piece reading (the new item in, the superseded one out, the closed and the answered one gone)',
          JSON.stringify(nextRound) === JSON.stringify(after) && after.includes(s1.newer()) && !after.includes(s1.Z.id) && !after.includes(s1.X.id) && !after.includes(s1.Y.id), `${nextRound.length} items`);
        // the whole board, with the same changes, on a second copy: every count is the length of the list printed with it, and no item stands twice
        const s2 = scenario(R2), m = await boardModelAsync(boardArgs(s2.b), { budgetMs: 0, turn: s2.hook(s2.lineTurns + 3) }), exp2 = s2.expected();
        const listed = m.queue.body.slice(2).map(l => Number(/#(\d+)/.exec(l)?.[1])), n = (t) => Number(/(\d+)/.exec(t)?.[1]);
        check('H14c the whole board read in slices while the queue changes says the same everywhere: the head and the first line of the queue column both give the number of items it lists, the lines are the first eight of them in order, none twice',
          s2.k() > 3 && n(m.queue.head) === exp2.length && n(m.queue.body[0]) === exp2.length && JSON.stringify(listed) === JSON.stringify(exp2.slice(0, 8)) && new Set(listed).size === listed.length,
          `head "${m.queue.head}", first line "${m.queue.body[0]}", lines ${listed.join(',')}; expected ${exp2.length} items, first eight ${exp2.slice(0, 8).join(',')}`);
      } finally { R.b.close(); R2.b.close(); }
    });
    await guard('H6c', async () => {
      check('H6c every long job hands the thread back between its steps (budget 0: one hand-back per chat, per row, per delivery)',
        x.ovTurns >= MID.chats && x.wTurns >= (x.waiting || Infinity) && x.lcTurns >= MID.heads * MID.perHead, `overview ${x.ovTurns} for ${MID.chats} chats · waiting list ${x.wTurns} for ${x.waiting} rows · sweep ${x.lcTurns} for ${x.open} open deliveries`);
      // the board: the agents, the line, one step per item of the line, the blocked and approvals columns, one per delivery (6) - 10 steps and the line's items
      check('H6c the board model hands the thread back between its steps (budget 0: one hand-back per item of the queue\'s line, per delivery and per column)',
        Number.isFinite(x.bTurns) && Number.isFinite(x.bLine) && x.bTurns >= x.bLine + 10, `${x.bTurns} hand-backs for a line of ${x.bLine} items (at least ${x.bLine + 10})`);
    });
    await guard('H7', async () => {
      A.b.queueOrder({ write: false });   // the line's statements (items_line, items_open)
      const norm = (s) => s.replace(/\s+/g, ' ').trim();
      const families = [
        ['the waiting list (every pending delivery)', /^SELECT \* FROM deliveries WHERE status = 'pending' ORDER BY id$/, 'deliveries_pending'],
        ['the overview\'s pending deliveries of unknown chats', /^SELECT id, session_id, created_at FROM deliveries WHERE status = 'pending' ORDER BY id$/, 'deliveries_pending'],
        ['the sweep\'s open deliveries', /^SELECT \* FROM deliveries WHERE completed_at IS NULL AND COALESCE\(blocked_kind, ''\) != 'answer' AND status IN \('pending', 'handed_over', 'confirmed', 'delivered'\) AND agent = 'claude'$/, 'deliveries_open_by_status'],
        ['the open items of the line (one page of lineOfSteps: after an id, in id order)', /^SELECT \* FROM items WHERE status = 'open' AND id > \? ORDER BY id LIMIT \?$/, 'items_open'],
        ['the newest item of each chat', /MAX\(id\) m FROM items WHERE NOT \(status = 'closed'/, 'items_line'],
      ];
      const bad = [];
      for (const [what, re, ix] of families) {
        const found = [...seen].map(norm).filter(s => re.test(s));
        if (!found.length) { bad.push(`${what}: statement not seen`); continue; }
        for (const sql of found) {
          const plan = prepA(`EXPLAIN QUERY PLAN ${sql}`).all().map(r => r.detail).join(' | ');
          if (!plan.includes(ix)) bad.push(`${what}: ${plan.slice(0, 110)} (no ${ix})`);
        }
      }
      check('H7 the questions that are not about one chat are answered by the partial indexes', bad.length === 0, bad.join(' ;; ') || `${families.length} statements, each by its index`);
    });
    A.b.db.prepare = prepA;
  } finally { Date.now = realNow; }

  await guard('H15', async () => {
    // the one thing the in-process checks above cannot see: that the GATEWAY's board round calls the sliced model, through the short wait, and draws nothing when it is stopped.
    // A source contract (as test/remote-panel-koe.mjs Q13 does for the attention round): the round's own text, from `const boardTick` to `const boardJob`; its running is H3's
    // (the board round ok, no errors, the stand-in updated) and H13/H14's (the model it calls)
    const src = readFileSync(join(SRC, 'gateway.js'), 'utf8'), round = /const boardTick = async[\s\S]*?const boardJob = timerJob\('board'/.exec(src)?.[0] || '';
    const sliced = /await boardModelAsync\(/.test(round), quick = /around: \(step\) => \w+\.quick\(step\)/.test(round), stopped = /if \(stopping \|\| !model\) return;/.test(round), oneShot = /\bboardModel\(/.test(round);
    check('H15 the gateway\'s board round reads the model in slices (boardModelAsync), every step through the short wait for the queue\'s lock (Bridge#quick), draws nothing when stopped, and never calls the one-piece model',
      round.length > 200 && sliced && quick && stopped && !oneShot, `round text ${round.length} chars: sliced ${sliced}, through quick ${quick}, stopped guard ${stopped}, one-piece call ${oneShot}`);
  });

  await guard('H9', async () => {
    const holder = new DatabaseSync(join(A.dir, 'bridge.sqlite'));
    let readOk = false, readErr = '', writeBlocked = false, writeErr = '', slicedOk = false, slicedErr = '';
    try {
      holder.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');   // another process's hook, holding the write lock
      try { A.b.quick(() => boardModel({ bridge: A.b, live, waiting: [], readOnly: true })); readOk = true; } catch (e) { readErr = e.message; }
      // 9/12: and in slices, every step through the gateway's own short wait (what boardTick passes as `around`): a step that needed the lock would throw «database is locked»
      if (boardModelAsync) { try { const t0 = performance.now(); const m = await boardModelAsync({ bridge: A.b, live, waiting: [], readOnly: true }, { budgetMs: 0, turn: async () => {}, around: (step) => A.b.quick(step) }); slicedOk = !!m?.queue; slicedErr = `drawn in ${Math.round(performance.now() - t0)} ms`; } catch (e) { slicedErr = e.message; } }
      else slicedErr = 'boardModelAsync is not exported by control-board.js';
      try { A.b.quick(() => boardModel({ bridge: A.b, live, waiting: [], readOnly: false })); } catch (e) { writeBlocked = Bridge.isBusy(e); writeErr = e.message; }
    } finally { try { holder.exec('ROLLBACK'); } catch { /* none */ } holder.close(); }
    check('H9 the board reads the queue without a write lock: its model is drawn while another process holds the write lock', readOk, readErr || 'drawn');
    check('H9c the same in slices: every step of the sliced model, through the short wait the gateway gives it, reads while another process holds the write lock', slicedOk, slicedErr);
    check('H9b control: the same model through the old write path meets that lock (so H9 proves something)', writeBlocked, writeErr || 'it was NOT blocked');
  });

  await guard('H8', async () => {
    const { hmText, hmsText, hms2Text, dmHmText, dmShortText } = slice;
    // terminalEnd (state.js, drawn by the board on every tick): the text it gave before the cached formatters
    const oldEnd = (until, now, locale) => { const d = new Date(until), time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
      return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${time}`; };
    const tz0 = process.env.TZ, bad = []; let compared = 0;
    const built0 = slice.FORMATTERS_BUILT.n;
    const times = [0, 946_684_799_000, 1_700_000_000_123, 1_780_000_000_000, new Date(2026, 5, 15, 0, 5, 9).getTime(), new Date(2026, 2, 29, 2, 30, 0).getTime(), NOW, -1];
    try {
      for (const tz of ['Europe/Copenhagen', 'America/New_York', 'Asia/Kolkata']) {
        process.env.TZ = tz;
        for (const t of times) for (const loc of ['en-GB', 'da-DK']) {
          const got = terminalEnd(t, NOW, loc), want = oldEnd(t, NOW, loc);
          if (t > 0) compared++;
          if (t > 0 && got !== want) bad.push(`${tz} terminalEnd(${t}, ${loc}): «${got}» not «${want}»`);
        }
        for (const t of [...times, NaN]) {
          const d = new Date(t);
          const pairs = [[hmText(t), d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })], [hmsText(t), d.toLocaleTimeString('en-GB')],
            [hmText(t, 'da-DK'), d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })], [hmsText(t, 'da-DK'), d.toLocaleTimeString('da-DK')],
            [hms2Text(t), d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })],
            [dmHmText(t, 'da-DK'), d.toLocaleString('da-DK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })],
            [dmShortText(t), d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })]];
          for (const [got, want] of pairs) { compared++; if (got !== want) bad.push(`${tz} ${t}: «${got}» not «${want}»`); }
        }
      }
    } finally { if (tz0 === undefined) delete process.env.TZ; else process.env.TZ = tz0; }
    const built = slice.FORMATTERS_BUILT.n - built0;   // one per (zone, language, shape): at most 3 x 2 x 5, however many texts are made
    check('H8 the shared clock formatter gives the text toLocale*String gave: 5 shapes, 3 zones, 2 languages, an invalid time, and terminalEnd - and builds a formatter once per kind, not once per text',
      bad.length === 0 && compared > 100 && built <= 30, bad.slice(0, 3).join(' ;; ') || `${compared} texts compared, ${built} formatters built (at most 30)`);
  });

  await guard('H6a', async () => {
    const { singleFlight, SKIPPED } = slice;
    let active = 0, maxActive = 0, ran = 0;
    const f = singleFlight(async () => { active++; maxActive = Math.max(maxActive, active); ran++; await sleep(30); active--; });
    const first = await Promise.all([f(), f(), f(), f()]);
    const skipped = first.filter(r => r === SKIPPED).length;
    await f();
    check('H6a singleFlight: four calls at once run one and skip three, and a later call runs again', ran === 2 && maxActive === 1 && skipped === 3, `ran ${ran}, at most ${maxActive} at once, ${skipped} skipped`);
  });
  A.b.close(); B.b.close(); C.b.close();
}

// ---------- main ----------
try {
  if (UNIT_ONLY) { console.log(`unit checks only (CMCP_STOR_KOE_UNIT_ONLY) · code under test ${OTHER || ROOT}`); await guard('H5', unitChecks); }
  else {
  await new Promise((r, j) => { stand.once('error', j); stand.listen(0, '127.0.0.1', r); });
  console.log(`window ${SECONDS} s (calibration ${CAL_SECONDS} s) · code under test ${OTHER || ROOT}`);

  // ---- the rig: is this machine quiet enough to judge timing at all? A «no» SKIPS H1 and H2 (printed, with the numbers) and never fails the fix ----
  const rig = { ok: true, why: [] };
  const rigLine = (ok, text, detail) => { console.log(`${ok ? 'OK  ' : 'SKIP'} ${text} - ${detail}`); if (!ok) { rig.ok = false; rig.why.push(detail); } };
  await guard('H4a', async () => {
    const f = fsyncProbe(T('fsync-'));
    rigLine(f.p90 <= RIG_DISK_P90_MS, `H4a rig: the disk under the queue commits fast (fsync p90 <= ${RIG_DISK_P90_MS} ms; the live queue is on the internal SSD)`,
      `fsync median ${ms0(f.median)} ms, p90 ${ms0(f.p90)} ms, max ${ms0(f.max)} ms in ${run.root.replace(/\/[^/]*$/, '')}`);
  });

  await guard('H4', async () => {
    const q = buildQueue(T('small-'), SMALL, Date.now()); q.b.close();
    const r = await gatewayRun({ label: 'small', queue: q, spec: SMALL, seconds: CAL_SECONDS });
    rigLine(r.lat.length >= CAL_SECONDS * 2 && worst(r.lat) <= RIG_HEALTHZ_MS && worst(r.beats) <= RIG_BEAT_MS,
      `H4 rig: the same gateway on a 5-chat queue answers /healthz within ${RIG_HEALTHZ_MS} ms and its heartbeat is never older than ${RIG_BEAT_MS} ms`,
      `/healthz max ${ms0(worst(r.lat))} ms over ${r.lat.length} answers, heartbeat max ${ms0(worst(r.beats))} ms - when this is over the limit the machine is too busy to judge H1/H2`);
  });

  await guard('H1', async () => {
    const now = Date.now(); writeHeavy(now);
    const q = buildQueue(T('big-'), BIG, now); q.b.close();
    const r = await gatewayRun({ label: 'big', queue: q, spec: BIG, seconds: SECONDS });
    const left = leftIn(q.dir), J = r.status?.timerJobs, J0 = r.j0 || {}, need = Math.max(2, Math.floor(SECONDS / 12));
    // the lifecycle sweep is one pass over the whole queue, and how many passes a window holds depends on the CPU the machine gives it: measured 9/12 at 11cd20f in
    // a 60-s window - 47 ok passes (~1.3 s each) on a quiet machine (a 10-ms spin took median 27 ms), but 3 ok + 1 that met the lock (~15 s each) at a CPU share
    // of ~4x (spin median 41 ms, p90 113 ms), which the canary lets through. What H3 must show is that the timer fires again after the first pass and the
    // single-flight does not wedge, i.e. 2 - the fast jobs keep window/12 (their counts were 14-95 in the same runs).
    const needOf = (j) => j === 'lifecycle' ? Math.max(2, Math.floor(SECONDS / 25)) : need;
    const d = (j, k) => (J?.[j]?.[k] ?? 0) - (J0[j]?.[k] ?? 0);
    const jobText = J ? [...JOBS, 'task'].map(j => `${j} ${d(j, 'ok')}/${d(j, 'runs')} ok (${d(j, 'skipped')} skipped, ${d(j, 'locked')} locked, ${d(j, 'errors')} errors, longest stretch ${J[j]?.maxBlockMs ?? '-'} ms)`).join(' · ') : 'status.json has NO timerJobs (the code before the step-0 instrument)';
    const gap = longestGap(r.answers, r.windowMs), p99 = pct(r.lat, 0.99), beatP99 = pct(r.beats, 0.99);
    const numbers = `/healthz: max ${ms0(worst(r.lat))} ms, p99 ${ms0(p99)} ms, longest time without an answer ${ms0(gap)} ms, ${r.lat.length} answers in ${SECONDS} s${r.alive ? '' : ', THE GATEWAY DIED'}; heartbeat age max ${ms0(worst(r.beats))} ms, p99 ${ms0(beatP99)} ms over ${r.beats.length} reads; the gateway's own loop delay max ${r.status?.loopDelayMaxMs ?? 'n/a'} ms`;
    const cpuMed = pct(r.cpu, 0.5), cpuP90 = pct(r.cpu, 0.9), cpuMax = worst(r.cpu);
    const cpuText = `a 10-ms spin took median ${ms0(cpuMed * 10)} ms, p90 ${ms0(cpuP90 * 10)} ms, max ${ms0(cpuMax * 10)} ms on the wall clock over ${r.cpu.length} samples (10 ms = a free core; skipped above a median of ${RIG_CPU_MEDIAN * 10} ms or a p90 of ${RIG_CPU_P90 * 10} ms)`;
    console.log(`INFO machine during the big window: ${cpuText}`);
    for (const x of r.samples || []) console.log(`INFO stall ${x.k}: heartbeat ${ms0(x.age)} ms old at ${x.atS.toFixed(1)} s into the window; test gateway (cputime, page-ins, rss KB, state) before the 3-s sample: ${x.before} - after: ${x.after} (${x.wallMs} ms wall) - sample file ${x.file}`);
    if (!(cpuMed <= RIG_CPU_MEDIAN && cpuP90 <= RIG_CPU_P90)) { rig.ok = false; rig.why.push(`CPU share during the window: ${cpuText}`); }
    const diskP90 = pct(r.disk, 0.9), diskMax = worst(r.disk);
    const diskText = `a 4-KB commit with fsync in the gateway's directory took median ${ms0(pct(r.disk, 0.5))} ms, p90 ${ms0(diskP90)} ms, max ${ms0(diskMax)} ms over ${r.disk.length} commits (skipped above a p90 of ${RIG_DISK_P90_MS} ms or a single one over ${DISK_CANARY_MAX_MS} ms)`;
    console.log(`INFO disk during the big window: ${diskText}`);
    if (r.disk.length >= 10 && (diskP90 > RIG_DISK_P90_MS || diskMax > DISK_CANARY_MAX_MS)) { rig.ok = false; rig.why.push(`disk during the window: ${diskText}`); }
    if (rig.ok) {
      check(`H1 /healthz stays answered while the queue is large and every heavy job runs on a 500-ms round: none slower than ${ANSWER_MS / 1000} s, never ${ONLINE_MS / 1000} s without an answer, 99 % within ${P99_HEALTHZ / 1000} s`,
        r.alive && r.lat.length >= SECONDS * 2 && worst(r.lat) < ANSWER_MS && gap <= ONLINE_MS && p99 <= P99_HEALTHZ, numbers);
      check(`H2 the heartbeat in status.json stays fresh: never ${BEAT_MS / 1000} s old (the panel calls the gateway gone then), 99 % under ${P99_BEAT / 1000} s`,
        r.beats.length >= SECONDS * 2 && worst(r.beats) < BEAT_MS && beatP99 <= P99_BEAT, `heartbeat age max ${ms0(worst(r.beats))} ms, p99 ${ms0(beatP99)} ms over ${r.beats.length} reads`);
    } else {
      console.log(`SPRUNGET OVER H1 H2 - the rig was too busy to judge timing (${rig.why.join(' ;; ')}). Measured on the big queue anyway: ${numbers}`);
    }
    // the five jobs must have DONE their work in the window, counted from the gateway's own instrument as a delta over the window: a round that met the
    // lock, threw, or came back at once is a run but not an ok (R7 BØR-3: a gateway whose attention round threw after its first run used to pass)
    const counted = !!J && JOBS.every(j => d(j, 'ok') >= needOf(j)) && wb.agentChats >= 100 && wb.agents - r.wb0.agents >= need && wb.updates >= 1 && wb.lists - r.wb0.lists >= need
      && left.blockedHeads >= 50 && r.status?.attention !== undefined && left.live >= SECONDS;
    // «sound» does not depend on how many rounds a busy machine let through: a round that ENDED without doing its work (it threw, met the lock, found its
    // service gone) is a run that is not an ok - few of those are allowed (R7: a gateway whose attention round threw after its first one has 1 ok of 20 runs)
    const sound = !!J && JOBS.every(j => d(j, 'errors') === 0 && d(j, 'locked') <= Math.max(1, d(j, 'runs') / 4) && d(j, 'runs') - d(j, 'ok') <= Math.max(1, d(j, 'runs') / 4));
    const h3text = `${jobText} · need ${need} ok each (the lifecycle sweep ${needOf('lifecycle')}: a pass takes ~${d('lifecycle', 'runs') ? Math.round(SECONDS / d('lifecycle', 'runs')) : '?'} s here) · agents posted ${wb.agents - r.wb0.agents}x (${wb.agentChats} chats), board updated ${wb.updates}x and listed ${wb.lists - r.wb0.lists}x, ${left.blockedHeads} heads marked, ${left.live} rows from the second writer`;
    if (rig.ok) check('H3 the five heavy jobs really did their work in the window: ok rounds counted (none failing, few locked), the agents snapshot and the board reached the stand-in, the sweep marked heads, the second process wrote', sound && counted, h3text);
    else {
      // a busy machine starves the rounds, so HOW MANY ran is not judged - but a round that fails or keeps meeting the lock still is
      check('H3 (machine busy: the counts are skipped) no heavy job failed, kept meeting the write lock or ended without doing its work', sound, h3text);
      console.log(`SPRUNGET OVER H3 (the counts: ok rounds, stand-in contacts, heads marked) - ${rig.why.join(' ;; ')}`);
    }
    const rounds = J ? [...JOBS, 'task'].map(j => `${j} ${d(j, 'runs')}`).join(' ') : 'n/a';
    check('H10 the gateway builds (almost) no date formatter while it runs: the clock texts of its row loops come from cached formatters',
      !!r.fmt && r.fmt.toLocale <= 20 && r.fmt.intl <= 40, r.fmt ? `in ${SECONDS} s: ${r.fmt.toLocale} Date#toLocale*String calls (budget 20) and ${r.fmt.intl} Intl.DateTimeFormat (budget 40) while the rounds ran: ${rounds}`
        : r.fmtWhy);
    check('H6b no heavy job of the gateway ever ran beside itself (maxActive <= 1), and every round that fell due ran or was skipped (none lost)', !!J && JOBS.every(j => J[j] && J[j].maxActive <= 1 && d(j, 'runs') + d(j, 'skipped') >= need), J ? JOBS.map(j => `${j} maxActive ${J[j]?.maxActive}, ${d(j, 'runs')} run + ${d(j, 'skipped')} skipped`).join(' · ') : 'no timerJobs to read');
    // what is still synchronous on the main thread (R7 point 6): printed, not judged here - the owner decides whether any is converted
    if (J) console.log(`INFO the longest stretch of each job without a hand-back (ms): ${[...JOBS, 'task'].map(j => `${j} ${J[j]?.maxBlockMs ?? '-'}`).join(' · ')} · the postbud job runs wakeNeeded (every pending delivery) in one piece, taskSweep is the 'task' job`);
  });

  await guard('H5', unitChecks);
  }
} catch (e) {
  check('H0 the test ran to its end (no crash)', false, String(e?.stack || e).split('\n').slice(0, 4).join(' | '));
}
console.log(fails.length ? `DUMPET: ${fails.length} tjek (${fails.join(' ')})` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
