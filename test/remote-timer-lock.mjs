// R9 lock (9/12): a TIMER of the gateway never waits busy_timeout's 5 s for the queue's write lock on the gateway's one thread.
//
// Measured 9/12 on the gateway's thread with another process holding the queue's write lock: Bridge#ownBackground 5 500 ms (thread CPU 4 ms) through
// the plain bridge, 334 ms through Bridge#quick. The gateway's timer paths that WRITE (the postbud start in postbudCheck and its two callbacks, the
// 15-s reap round, the task sweep, the events pump's approvalFor) used the plain one. Hooks of ~19 chats hold that lock, a descheduled hook holds it
// across its fsync, and /healthz, the heartbeat and every other timer stand still meanwhile. (The 6.9-s postbud stretch in remote-healthz-stor-koe is NOT
// this: a test run's postbud returns before its first write - it is CPU starvation, measured the same day.)
//
// U   the bridge itself, no gateway: Bridge#timerView, Bridge#openApprovalFor, reapBackground and taskSweep through it
// G   the real gateway with a lock holder on the queue: the postbud start (job stretch, nothing started under the lock, started soon after it),
//     the callback that completes the start's record (the gateway must live: the plain write ended it past busy_timeout), the reap round
// W   wiring guards on the source: each timer path writes through the short wait (a revert is a failing line, whatever the machine's load)
//
// Timing is judged on the gateway's own job stretch where it can be, and on /healthz only when the machine is quiet (a 10-ms spin that takes more than
// 100 ms of wall means the client of this test is starved itself: those checks say SKIP, never OK).
// TMPDIR="$PWD/.tmp" node --no-warnings test/remote-timer-lock.mjs        (needs mcp-server/node_modules; no network)
import './egen-tilstand.mjs';
import { testRuntime, until, sleep } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = testRuntime('timer-lock-'), { spawn } = run;
const SRC = join(ROOT, 'mcp-server', 'remote'), BIN = run.dirs.bin;
const { signPayload } = await import(join(SRC, 'state.js'));
const { Bridge } = await import(join(SRC, 'bridge.js'));
const { reapBackground } = await import(join(SRC, 'postbud.js'));
const { RemoteTools } = await import(join(SRC, 'tools.js'));
const { Status } = await import(join(SRC, 'state.js'));

const fails = [], skipped = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const skip = (l, why) => { console.log(`SKIP ${l} - ${why}`); skipped.push(l.split(' ')[0]); };
const ms0 = (x) => Math.round(x);
// the plain wait is 5 000 ms and the short one 250 ms; a job's own stretch on a starved machine (measured 9/12 at load ~110: 2 212 ms for a tiny job that waited
// 250 ms) gets more room than a client's view of /healthz - the limit sits at 3 500, under the plain wait's lower bound (5 000) and its measured 6 056
const GAP_LIMIT = 2500, STRETCH_LIMIT = 3500;
const UUID = (n) => `${String(n).padStart(8, '0')}-aaaa-4bbb-8ccc-${'0'.repeat(11)}${n % 10}`;

// a second connection (this process) or a child that holds the write lock
const dbOf = (dir) => join(dir, 'bridge.sqlite');
const lockHere = (dir) => { const h = new DatabaseSync(dbOf(dir)); h.exec('PRAGMA busy_timeout=5000'); h.exec('BEGIN IMMEDIATE'); return h; };
const letGo = (h) => { try { h?.exec('COMMIT'); } catch { /* none */ } try { h?.close(); } catch { /* closed */ } };
const timed = (fn) => { const t = performance.now(); let err = null, value; try { value = fn(); } catch (e) { err = e; } return { ms: performance.now() - t, err, value }; };
const timedAsync = async (fn) => { const t = performance.now(); let err = null, value; try { value = await fn(); } catch (e) { err = e; } return { ms: performance.now() - t, err, value }; };

const HOLDER = `
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync(process.argv[1]); d.exec('PRAGMA busy_timeout=5000');
const out = (s) => process.stdout.write(s + '\\n');
let buf = '';
process.stdin.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); cmd(line); } });
process.stdin.on('end', () => process.exit(0));
function cmd(line) {
  try {
    if (line === 'lock') { d.exec('BEGIN IMMEDIATE'); out('locked'); }
    else if (line === 'release') { d.exec('COMMIT'); out('released'); }
    else if (line.startsWith('seed ')) {   // a committed owner record, then the lock again at once: the gateway's next read sees the record, its write meets the lock
      const r = JSON.parse(line.slice(5)); d.exec('BEGIN IMMEDIATE');
      d.prepare('INSERT INTO owned_background (session_id, record) VALUES (?, ?)').run(r.sessionId, JSON.stringify(r)); d.exec('COMMIT'); d.exec('BEGIN IMMEDIATE'); out('locked'); }
  } catch (e) { out('error ' + e.message); }
}`;
const holder = (dir) => {
  const h = spawn(process.execPath, ['--no-warnings', '-e', HOLDER, dbOf(dir)], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = []; let wake = null; let buf = '';
  h.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 1); wake?.(); } });
  h.say = async (cmd) => { h.stdin.write(cmd + '\n'); const end = Date.now() + 30_000; while (!lines.length && Date.now() < end) await new Promise(r => { wake = r; setTimeout(r, 100); }); return lines.shift() || 'timeout'; };
  return h;
};

// ---------- a stand-in for the machine's load: is THIS process starved? ----------
const thr = () => { const u = process.threadCpuUsage(); return (u.user + u.system) / 1000; };
async function spinWall() {   // wall ms for 10 ms of CPU, median of 7 - a free core says ~10
  const w = [];
  for (let i = 0; i < 7; i++) { const t0 = performance.now(), c0 = thr(); while (thr() - c0 < 10) { /* spin */ } w.push(performance.now() - t0); await sleep(50); }
  return w.sort((a, b) => a - b)[3];
}

try {
  // ====================================================================== U: the bridge itself
  const dirU = run.dirs.remote;
  const b = new Bridge(dirU);
  const rec = (n, extra = {}) => ({ sessionId: UUID(n), claude: '/nonexistent/claude', kind: 'postbud', launching: false, name: `computer-mcp-postbud-${UUID(n)}`, ...extra });

  { // U0 the premise: through the plain bridge a held lock is waited out for busy_timeout (so the checks below prove something)
    const h = lockHere(dirU);
    const r = timed(() => b.ownBackground(rec(1)));
    letGo(h);
    check('U0 control: a write through the plain bridge while another connection holds the write lock waits busy_timeout (5 s) and fails «locked»',
      r.ms >= 4500 && Bridge.isBusy(r.err), `${ms0(r.ms)} ms · ${r.err?.message}`);
  }
  const view = typeof b.timerView === 'function' ? b.timerView() : null;
  check('U1 Bridge#timerView exists', !!view);
  if (view) {
    { const h = lockHere(dirU);
      const w = timed(() => view.ownBackground(rec(2)));
      const rd = timed(() => view.ownedBackground());
      letGo(h);
      check('U1a through the timer\'s view the same write gives up after the short wait: «locked» (Bridge.isBusy) within 2 s, nothing written',
        Bridge.isBusy(w.err) && w.ms < 2000 && !b.ownedBackground().some(r => r.sessionId === UUID(2)), `${ms0(w.ms)} ms · ${w.err?.message}`);
      check('U1b a READ through the view meets no lock (WAL readers wait for nobody) and answers', !rd.err && Array.isArray(rd.value) && rd.ms < 1000, `${ms0(rd.ms)} ms`); }
    { const w = timed(() => view.ownBackground(rec(2)));
      check('U1c without a lock the view writes exactly as the bridge does (same call, same result)', !w.err && b.ownedBackground().some(r => r.sessionId === UUID(2)), w.err?.message || '');
      check('U1d the busy timeout is the connection\'s 5 s again after a view\'s call (a tool call between two steps keeps its wait)', b.db.prepare('PRAGMA busy_timeout').get().timeout === 5000);
      b.forgetBackground(UUID(2)); }
  }

  // U2 the events pump's ask: the same answer as approvalForItem, from a read
  { const db = b.db, T = Date.now();
    db.prepare('INSERT INTO sessions (session_id, agent, label, transcript, registered_at, last_seen, wait_minutes) VALUES (?,?,?,?,?,?,0)').run(UUID(9), 'claude', 'chat-9', '/nonexistent/9.jsonl', T, T);
    const item = (i) => db.prepare("INSERT INTO items (agent, session_id, kind, summary, body, status, created_at) VALUES ('claude', ?, 'turn', ?, 'x', 'open', ?)").run(UUID(9), `item ${i}`, T + i).lastInsertRowid;
    const ap = (id, item_id, status, expires) => db.prepare("INSERT INTO approvals (id, item_id, session_id, action, action_sha, risk, why, status, created_at, expires_at) VALUES (?, ?, ?, 'prøve', 'sha', 'low', 'test', ?, ?, ?)").run(id, item_id, UUID(9), status, T - 1000, expires);
    const i1 = item(1), i2 = item(2), i3 = item(3), i4 = item(4);
    ap('ap_live', i1, 'pending', T + 3_600_000); ap('ap_ran_out', i2, 'pending', T - 5000); ap('ap_decided', i3, 'approved', T + 3_600_000);   // i4: none
    const asks = (id) => { const a = b.approvalForItem(id); return a && a.status === 'pending' ? { id: a.id, risk: a.risk } : null; };   // the gateway's old wiring
    check('U2 Bridge#openApprovalFor exists', typeof b.openApprovalFor === 'function');
    if (typeof b.openApprovalFor === 'function') {
      const h = lockHere(dirU), under = [i1, i2, i3, i4].map(i => timed(() => b.openApprovalFor(i))); letGo(h);
      check('U2a with the write lock held by another connection the ask answers at once, from a read (no BEGIN IMMEDIATE): live request found, one that ran out / decided / none: null',
        under.every(r => !r.err && r.ms < 500) && under[0].value?.id === 'ap_live' && under[1].value === null && under[2].value === null && under[3].value === null,
        under.map(r => `${r.err ? r.err.message : r.value?.id ?? null}@${ms0(r.ms)}ms`).join(' '));
      const fresh = [i1, i2, i3, i4].map(i => b.openApprovalFor(i)), old = [i1, i2, i3, i4].map(asks);
      check('U2b the same four answers as the write path gave (approvalForItem, the gateway\'s wiring before)', JSON.stringify(fresh.map(a => a && { id: a.id, risk: a.risk })) === JSON.stringify(old), `${JSON.stringify(fresh.map(a => a?.id ?? null))} vs ${JSON.stringify(old.map(a => a?.id ?? null))}`);
    }
  }

  // U3 the reap round through the view (the 15-s timer's call): a held lock is the next round's, not a 5-s wait
  if (view) {
    writeFileSync(join(BIN, 'claude'), '#!/bin/sh\nif [ "$1" = agents ]; then echo "[]"; exit 0; fi\nexit 0\n'); chmodSync(join(BIN, 'claude'), 0o755);
    { b.ownBackground(rec(3));   // its executable is gone: the round refreshes the record first (a write)
      const h = lockHere(dirU);
      const r = await timedAsync(() => reapBackground(view, { waitMs: 5000 }));
      letGo(h);
      check('U3a reapBackground through the view while the lock is held: it stops at the first write with «locked» within 2 s, the record is kept',
        Bridge.isBusy(r.err) && r.ms < 2000 && b.ownedBackground().some(x => x.sessionId === UUID(3)), `${ms0(r.ms)} ms · ${r.err?.message}`);
      const again = await timedAsync(() => reapBackground(view, { waitMs: 5000 }));
      check('U3b the next round, the lock free, completes: the record that is not listed is forgotten (nothing is lost, only later)', !again.err && !b.ownedBackground().some(x => x.sessionId === UUID(3)), again.err?.message || ''); }
    { b.ownBackground(rec(4, { claude: join(BIN, 'claude') }));   // the path is right: the round's first write is the forget after the verified stop
      const h = lockHere(dirU);
      const r = await timedAsync(() => reapBackground(view, { waitMs: 5000 }));
      letGo(h);
      check('U3c the failure that is only the lock says so: the error carries busy (the timer\'s catch passes it over without a log line, as the next round tries again)',
        !!r.err && r.err.busy === true && r.ms < 4000 && b.ownedBackground().some(x => x.sessionId === UUID(4)), `${ms0(r.ms)} ms · busy=${r.err?.busy} · ${r.err?.message}`);
      b.forgetBackground(UUID(4)); }
  }

  // U4 the task sweep through the view
  { const posts = [], whiteboard = { listTools: async () => [], find: async () => null, taskGet: async () => ({ status: 404, json: {} }), taskStatus: async (id, body) => { posts.push({ id, ...body }); return { status: 200, json: {} }; } };
    const rt = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, terminalOnFor() { return true; }, terminalUntilFor() { return 0; }, terminalUntil: Date.now() + 3_600_000 }, projects: { list: () => [] }, status: new Status(), whiteboard, version: 't' });
    const bt = rt.bridge();
    bt.register({ agent: 'claude', sessionId: UUID(5), label: 'Testchat', waitMinutes: 0 });
    const d = bt.send({ sessionId: UUID(5), instruction: 'Opgave til kortet.', repeat: true });
    bt.linkTask({ deliveryId: d.id, taskId: 't_000000000201', hash: 'a'.repeat(64), approvalId: null });
    const h = lockHere(dirU);
    const r = await timedAsync(() => rt.taskSweep());
    letGo(h);
    check('U4a taskSweep while the lock is held: the write that follows the board\'s answer gives up with «locked» within 2 s (not 5 s)', Bridge.isBusy(r.err) && r.ms < 2000, `${ms0(r.ms)} ms · ${r.err?.message} · board asked ${posts.length}x`);
    const n0 = posts.length, again = await timedAsync(() => rt.taskSweep());
    check('U4b the next sweep completes: the card is asked again for the state it may already have (2xx «or the same again») and the link records it', !again.err && posts.length > n0 && bt.taskLink(d.id).sent_state === 'queued', `${again.err?.message || ''} sent_state=${bt.taskLink(d.id)?.sent_state}`);
    bt.close(); }
  b.close();

  // ====================================================================== G: the real gateway
  const KEY = randomBytes(32); let seq = 1;
  const dirs = [];
  async function gateway(label, { prep, env = {} }) {
    const dir = run.temp(`${label}-`); dirs.push(dir);
    const control = (terminalUntil) => writeFileSync(join(dir, 'control.json'), JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil, stopEpoch: 0, revokedClients: [], approvals: {} })));
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [dir], postbud: { onDemand: true } }));
    control(0);
    { const q = new Bridge(dir); try { prep?.(q); } finally { q.close(); } }
    const child = spawn(process.execPath, [join(SRC, 'cli.js'), 'serve', '--enable'], { env: { ...process.env, CMCP_REMOTE_DIR: dir, CMCP_STATE_DIR: run.temp('state-'), CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), ...env }, stdio: ['pipe', 'ignore', 'pipe'] });
    let errText = ''; child.stderr.on('data', d => { errText += d; });
    const statusOf = () => { try { return JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8')); } catch { return null; } };
    const st = await until(() => { if (child.exitCode !== null) throw new Error(`gateway exited ${child.exitCode}: ${errText.slice(-300)}`); const s = statusOf(); return s?.pid === child.pid && s.port ? s : null; }, 120_000);
    if (!st) throw new Error(`the gateway did not start: ${errText.slice(-300)}`);
    const base = `http://127.0.0.1:${st.port}`;
    if (!await until(async () => { try { return (await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(10_000) })).ok; } catch { return false; } }, 60_000)) throw new Error('/healthz never answered');
    const watcher = { at: [], stop: false, beat: 0 };
    watcher.done = (async () => { while (!watcher.stop) { try { const r = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(20_000) }); if (r.ok) watcher.at.push(performance.now()); } catch { /* counted as a gap */ } const s = statusOf(); if (s?.heartbeatAt) watcher.beat = Math.max(watcher.beat, Date.now() - s.heartbeatAt); await sleep(40); } })();
    const gap = (from, to) => { const a = [from, ...watcher.at.filter(t => t >= from && t <= to), to]; let m = 0; for (let i = 1; i < a.length; i++) m = Math.max(m, a[i] - a[i - 1]); return m; };
    const activity = () => existsSync(join(dir, 'activity.jsonl')) ? readFileSync(join(dir, 'activity.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return {}; } }) : [];
    return { dir, child, control, statusOf, gap, watcher, activity, errText: () => errText,
      async stop() { watcher.stop = true; await watcher.done; await run.stop(child); } };
  }
  const STARTS = join(BIN, 'starts.txt');
  writeFileSync(join(BIN, 'postbud-start'), `#!/bin/sh\necho started >> ${JSON.stringify(STARTS)}\nsleep 6\necho "postbud started in ${BIN} - it checked the queue (stub)"\n`); chmodSync(join(BIN, 'postbud-start'), 0o755);
  const starts = () => existsSync(STARTS) ? readFileSync(STARTS, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  const ownedOf = (dir) => { try { const d = new DatabaseSync(dbOf(dir), { readOnly: true }); try { return d.prepare('SELECT record FROM owned_background').all().map(r => JSON.parse(r.record)); } finally { d.close(); } } catch { return null; } };
  const lockedErrors = (gw) => gw.activity().filter(e => /database is locked/i.test(JSON.stringify(e)));

  // ---- G1: the postbud start meets a held lock, then its callback meets one ----
  {
    const SID = 'c0c0c0c0-aaaa-4bbb-8ccc-0000000000c0';
    // CMCP_REAP_MS is an hour here: the 15-s reap round would forget the stand-in's record (it is not a listed session) and race with G1f
    const gw = await gateway('g1', { env: { CMCP_TEST_POSTBUD_CMD: join(BIN, 'postbud-start'), CMCP_POSTBUD_CHECK_MS: '1000', CMCP_REAP_MS: '3600000' },
      prep: (q) => { q.db.prepare("UPDATE orchestration SET at = 0 WHERE k = 'postbud'").run(); q.register({ agent: 'claude', sessionId: SID, label: 'sovende chat', waitMinutes: 0 }); q.send({ sessionId: SID, instruction: 'Ordre til en lukket chat.', repeat: true }); } });
    const h = holder(gw.dir);
    try {
      const got = await h.say('lock'), lockAt = performance.now();
      gw.control(Date.now() + 3_600_000);   // Terminal on: the next round wants a postbud, and its first write is the owner's record
      await sleep(6_500);                   // at least this long, and then until the round that MET the lock has finished (below)
      // 9/12 (red run on f7556fd at load ~100): the round meets the lock when the gateway gets to it - 3 s after the lock at that load - and the release
      // at 6.5 s cut the plain 5-s wait to 3.4 s: the write SUCCEEDED, so the old code passed G1b (maxMs 3088 < 3500). The lock is therefore held until
      // that round is over: «locked» counted (the short wait), a stretch of 4.5 s or more (the plain 5-s wait), or a start that went ahead under the lock.
      const met = await until(() => { const j = gw.statusOf()?.timerJobs?.postbud; return (j && ((j.locked ?? 0) >= 1 || (j.maxMs ?? 0) >= 4_500)) || starts() >= 1 ? true : null; }, 25_000);
      if (met) await sleep(700);
      const pre = { starts: starts(), owned: ownedOf(gw.dir), locked: gw.statusOf()?.timerJobs?.postbud?.locked ?? 0 };   // the state while the lock is still held
      const releaseAt = performance.now(); await h.say('release');
      const busyNoise = await spinWall();
      check('G1a the postbud start meets a held write lock: nothing is started while it is held (no process, no owner record) and the round is counted «locked»',
        got === 'locked' && pre.starts === 0 && pre.locked >= 1 && !pre.owned?.some(r => r.kind === 'postbud'), `holder ${got} · starts ${pre.starts} · locked ${pre.locked} · owned ${JSON.stringify(pre.owned?.map(r => r.kind))}`);
      const gap = gw.gap(lockAt, releaseAt);
      if (gap < GAP_LIMIT) check(`G1c /healthz keeps answering while the lock is held: longest silence ${ms0(gap)} ms (limit ${GAP_LIMIT})`, true);
      else if (busyNoise > 100) skip('G1c /healthz keeps answering while the lock is held', `silence ${ms0(gap)} ms, but a 10-ms spin of this process took ${ms0(busyNoise)} ms of wall: the machine is too busy to judge`);
      else check('G1c /healthz keeps answering while the lock is held', false, `longest silence ${ms0(gap)} ms (limit ${GAP_LIMIT}) on a quiet machine (10-ms spin ${ms0(busyNoise)} ms)`);
      const started = await until(() => starts() >= 1, 40_000), sinceRelease = performance.now() - releaseAt;
      check('G1d the start is not lost: the postbud is started once the lock is free, within 12 s of the release (a failed start would wait its 20-s pause)', !!started && sinceRelease < 12_000, `${started ? ms0(sinceRelease) : 'never'} ms after the release`);
      const j = gw.statusOf()?.timerJobs?.postbud || {};
      if ((j.maxMs ?? 1e9) < STRETCH_LIMIT) check(`G1b the postbud job's own stretch stays under ${STRETCH_LIMIT} ms (the gateway's own clock, a tiny queue)`, true, `maxMs ${j.maxMs} over ${j.runs} runs, ${j.locked} locked`);
      else if (j.maxMs < 4500 && busyNoise > 100) skip('G1b the postbud job\'s own stretch stays short', `maxMs ${j.maxMs} but the machine is too busy to judge (10-ms spin ${ms0(busyNoise)} ms)`);
      else check(`G1b the postbud job's own stretch stays under ${STRETCH_LIMIT} ms (the plain write holds the thread for its whole 5-s wait)`, false, `maxMs ${j.maxMs} ms, maxBlockMs ${j.maxBlockMs} ms over ${j.runs} runs, ${j.locked} locked`);
      // the stand-in runs 6 s; its exit makes the gateway write the record again - under a lock held for 14 s from now
      const lock2 = await h.say('lock');
      await sleep(14_000);
      const alive = gw.child.exitCode === null && gw.child.signalCode === null;
      await h.say('release');
      check('G1e the callback that completes the start\'s record meets a lock held for 14 s: the gateway LIVES (the plain 5-s write threw inside an event handler: uncaught, the gateway ended)', lock2 === 'locked' && alive, `${alive ? 'alive' : `ended (exit ${gw.child.exitCode}, ${gw.child.signalCode})`} · ${gw.errText().slice(-200).replace(/\n/g, ' ')}`);
      if (alive) {
        const settled = await until(() => ownedOf(gw.dir)?.some(r => r.kind === 'postbud' && r.launching === false), 30_000);
        check('G1f the record is completed after the release (launching false), not left half-written', !!settled, JSON.stringify(ownedOf(gw.dir)?.map(r => ({ k: r.kind, l: r.launching }))));
      }
    } finally { h.stdin.end(); await run.stop(h); await gw.stop(); }
  }

  // ---- G2: the 15-s reap round meets a held lock ----
  {
    const gw = await gateway('g2', { env: { CMCP_REAP_MS: '1000' } });
    const h = holder(gw.dir);
    try {
      const sid = UUID(7), t0 = performance.now();
      const got = await h.say(`seed ${JSON.stringify({ sessionId: sid, claude: '/nonexistent/claude', kind: 'postbud', launching: false, name: `computer-mcp-postbud-${sid}` })}`);   // its executable is gone: the round's first write refreshes it
      await sleep(6_000);
      const releaseAt = performance.now(); await h.say('release');
      const busyNoise = await spinWall();
      const gap = gw.gap(t0, releaseAt);
      if (gap < GAP_LIMIT) check(`G2a /healthz keeps answering while the reap round meets the lock: longest silence ${ms0(gap)} ms (limit ${GAP_LIMIT})`, true);
      else if (busyNoise > 100) skip('G2a /healthz keeps answering while the reap round meets the lock', `silence ${ms0(gap)} ms, but a 10-ms spin of this process took ${ms0(busyNoise)} ms of wall: the machine is too busy to judge`);
      else check('G2a /healthz keeps answering while the reap round meets the lock', false, `longest silence ${ms0(gap)} ms (limit ${GAP_LIMIT}) on a quiet machine`);
      check('G2b the gateway lives, and the lock is not logged as an error: a held lock is the next round\'s (no «database is locked» line in the activity log)', got === 'locked' && gw.child.exitCode === null && lockedErrors(gw).length === 0, `${got} · ${JSON.stringify(lockedErrors(gw)).slice(0, 200)}`);
      const gone = await until(() => ownedOf(gw.dir)?.every(r => r.sessionId !== sid), 30_000);
      check('G2c once the lock is free the next round does its work: the record that is not listed is forgotten (nothing lost)', !!gone, JSON.stringify(ownedOf(gw.dir)?.map(r => r.sessionId)));
    } finally { h.stdin.end(); await run.stop(h); await gw.stop(); }
  }

  // ====================================================================== W: wiring guards on the source
  const gwSrc = readFileSync(join(SRC, 'gateway.js'), 'utf8'), toolsSrc = readFileSync(join(SRC, 'tools.js'), 'utf8'), pbSrc = readFileSync(join(SRC, 'postbud.js'), 'utf8');
  check('W1 the postbud start writes the owner\'s record with the short wait and fails closed (quick + isBusy -> the round is left, the pause not used up)',
    /q\.quick\(\(\) => q\.ownBackground\(record\)\)/.test(gwSrc) && /postbudTry = triedBefore/.test(gwSrc));
  check('W2 the start\'s callback writes through the short wait with a background retry (writeKept), and never as a bare ownBackground in the event handler',
    /const writeKept = async/.test(gwSrc) && /b\.quick\(\(\) => fn\(b\)\)/.test(gwSrc) && !/tools\.bridge\(\)\.ownBackground\(\{ \.\.\.record, launching: false \}\)/.test(gwSrc));
  check('W3 the 15-s reap round writes through the timer\'s view (tools.bridge().timerView()), the first cleanup (before the gateway listens) keeps the plain wait',
    /reapBackground\(tools\.bridge\(\)\.timerView\(\), \{ waitMs: 60_000 \}\)/.test(gwSrc) && /const q = first \? tools\.bridge\(\) : tools\.bridge\(\)\.timerView\(\)/.test(gwSrc));
  check('W4 the task sweep writes through the timer\'s view, and the task job counts a held lock as «locked»', /const b = this\.bridge\(\)\.timerView\(\);/.test(toolsSrc) && /Bridge\.isBusy\(e\)\) \{ st\.locked\+\+; return false; \}/.test(gwSrc));
  check('W5 the events pump asks for a request with the read (openApprovalFor), not with the write (approvalForItem = BEGIN IMMEDIATE)', /approvalFor: \(itemId\) => \{ const a = tools\.bridge\(\)\.openApprovalFor\(itemId\)/.test(gwSrc) && !/approvalFor: [^\n]*approvalForItem/.test(gwSrc));
  // W6 (review R10 KAN 1, 9/12): the reap round's error is one Error for all its records; its text joins every message, so Bridge.isBusy's text test
  // is true when only ONE record met the lock - and a record that «did not stop» beside it was silenced. The timer now asks `busy` first. The
  // condition is read from the gateway's own source and judged on three errors (every one the lock / one the lock beside a real failure / a plain lock).
  {
    const m = /\} catch \(e\) \{ if \((.+?)\) status\.error\('postbud', e\.message\); \}   \/\/ K1: a listing/.exec(gwSrc);
    const reports = m ? new Function('e', 'Bridge', `return (${m[1]});`) : null;
    const locked = Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
    const allBusy = Object.assign(new Error('database is locked; database is locked'), { dead: [], other: 2, busy: true });
    const mixed = Object.assign(new Error('database is locked; owned background session 1111 did not stop'), { dead: [], other: 2, busy: false });
    const got = reports && { allBusy: reports(allBusy, Bridge), mixed: reports(mixed, Bridge), plainLock: reports(locked, Bridge) };
    check('W6 the reap round\'s error says when EVERY failure was the lock (busy); the timer passes only that over silently - one locked record beside one that did not stop is still reported',
      /busy: errors\.every\(e => Bridge\.isBusy\(e\)\)/.test(pbSrc) && !!got && got.allBusy === false && got.mixed === true && got.plainLock === false && Bridge.isBusy(mixed) === true,
      JSON.stringify({ condition: m?.[1] || 'not found', got, textTestOnMixed: Bridge.isBusy(mixed) }));
  }
  // W7 (review R10 BØR 1, 9/12): bridge_send's own start (postbudCheck(true)) that meets the lock is remembered, so its reply can say «the queue was busy» -
  // not «nothing can start it» (remote-panel-overview-porte P1b holds the reply). The stamp stands before the pause is given back (the LOCK mutants' text).
  check('W7 a kick that meets the lock is remembered for bridge_send\'s reply (postbudDeferredAt, only for the kick), the pause still given back, and the runtime exposes it',
    /catch \(e\) \{ if \(!Bridge\.isBusy\(e\)\) throw e; if \(force\) postbudDeferredAt = Date\.now\(\); postbudTry = triedBefore;/.test(gwSrc)
      && /tools\.rt\.postbudDeferred = \(\) => Date\.now\(\) - postbudDeferredAt < 120_000;/.test(gwSrc) && /this\.rt\.postbudDeferred\?\.\(\) === true \? `NOT activated yet: the queue was busy/.test(toolsSrc));
} catch (e) {
  check('no exception', false, e.stack);
} finally {
  run.close();
}
console.log(fails.length ? `\nDUMPET: ${fails.join(' ')}${skipped.length ? ` (sprunget over: ${skipped.join(' ')})` : ''}` : `\nALT BESTAAET: timer lock${skipped.length ? ` (sprunget over: ${skipped.join(' ')} - maskinen for travl til at dømme tid)` : ''}`);
process.exit(fails.length ? 1 : 0);
