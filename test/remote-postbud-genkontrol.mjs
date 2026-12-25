// R1 F3 (review 8/12): the postbud's reap round chose the chats to stop on ONE list (stopList: idle, background, nothing waiting,
// quiet 30 s), and then stopped them one after another - each stop waits for a new list (up to 60 s in the gateway's 15-s round),
// so a chat that got work meanwhile (busy again, a new delivery) was still stopped on the old verdict. stopPostbud now asks again
// on each new list, right before each `claude stop` (`still`): no longer idle or no longer on the stop list -> not stopped, the
// record kept for the next round. A close or STOP (`all`) and the previous run's leftovers (`include`) stop as before.
// The REAL bridge.js queue and asynchronous list reader (as in the gateway) and the real postbud.js reapBackground run in this
// process; `claude` is a script: `agents` prints <fake>/live.json and HOLDS its N-th read while <fake>/hold-N exists, so the chat
// changes while the round waits for its second list - never on a clock. `stop` only writes a line (and the listing goes empty).
//   P1-P3  idle on both lists          -> `claude stop` is called, the record forgotten, the chat marked stopped (positive control)
//   B1-B3  idle, then busy on the list the stop waits for -> no `claude stop`, the record and the chat's mark kept, no error
//   D1-D2  idle, then a delivery queued while that list is read -> no `claude stop`, the record kept
//   A1     a close or STOP (all) of a chat that turned busy -> stopped anyway (everything owned goes on a STOP)
//   L0     R8 KAN 6 (9/12): another connection holds the queue's write lock for the whole round, and the round's first stop list has a
//          write to do (a chat it continued is no longer listed) -> nothing stopped, record kept, no error, back within 3 s: the
//          queue's short wait (quick), not its 5 s - the round runs on the gateway's thread, where 5 s held /healthz
//   L1-L2  ...the same lock taken while the round waits for the stop's own list (the re-check has the write) -> not stopped, record
//          kept, no error; and the round back within 3 s of that list
//   (R9 KAN 3: the lock is held by a second connection to the queue in THIS process - SQLite's lock is per connection, so the round
//    meets it exactly as it meets another process's; the Stop hook's `postbud-cleanup` runs the same round in a process of its own)
// Needs mcp-server/node_modules.   TMPDIR="$PWD/.tmp" node --no-warnings test/remote-postbud-genkontrol.mjs
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime, until } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = testRuntime('postbud-gen-');
const BIN = run.dirs.bin, F = join(run.root, 'fake'), CWD = join(run.root, 'chat-folder');
mkdirSync(F); mkdirSync(CWD);
const LIVE = join(F, 'live.json'), AGENTS = join(F, 'agents.log'), CALLS = join(F, 'calls.log'), N = join(F, 'n'), HOLD2 = join(F, 'hold-2');
writeFileSync(join(BIN, 'claude'), `#!/bin/sh
D=${JSON.stringify(F)}
if [ "$1" = agents ]; then
  n=$(( $(cat "$D/n" 2>/dev/null || echo 0) + 1 )); echo $n > "$D/n"
  echo "start $n" >> "$D/agents.log"
  i=0; while [ -f "$D/hold-$n" ] && [ $i -lt 1200 ]; do sleep 0.05; i=$((i+1)); done
  cat "$D/live.json"; echo "end $n" >> "$D/agents.log"; exit 0
fi
echo "claude $*" >> "$D/calls.log"
[ "$1" = stop ] && echo '[]' > "$D/live.json"
exit 0
`, { mode: 0o755 });
writeFileSync(LIVE, '[]');
// the reader reads on demand only - no 15-s timer read in between
Object.assign(process.env, { CMCP_AGENTS_REFRESH_MS: '600000' });

const { Bridge, startAgentsReader, stopAgentsReader } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { reapBackground } = await import(join(ROOT, 'mcp-server', 'remote', 'postbud.js'));

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s*\n\s*/g, ' ⏎ ').slice(0, 300) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);
const reads = () => { const l = lines(AGENTS); return { started: l.filter(x => x.startsWith('start')).length, ended: l.filter(x => x.startsWith('end')).length }; };
const stops = () => lines(CALLS).filter(l => l.startsWith('claude stop'));

const b = new Bridge();
let k = 0;
// one chat per scenario: registered, continued in the background by the postbud 2 min ago (resumed_at), owned, listed idle
function chat(tag) {
  const sid = `${String(++k).padStart(8, 'e')}-aaaa-4bbb-8ccc-${String(k).padStart(12, '0')}`;
  b.register({ agent: 'claude', sessionId: sid, label: `chat ${tag}`, cwd: CWD, waitMinutes: 0 });
  b.markResumed(sid);
  b.db.prepare('UPDATE sessions SET resumed_at = ? WHERE session_id = ?').run(Date.now() - 120_000, sid);
  b.ownBackground({ sessionId: sid, kind: 'resume', claude: join(BIN, 'claude'), cwd: CWD, name: null, launching: false });
  const listing = { id: `c${k}abcdef`, sessionId: sid, pid: 4242, kind: 'background', status: 'idle', cwd: CWD, name: `chat ${tag}` };
  writeFileSync(LIVE, JSON.stringify([listing]));
  return { sid, listing };
}
// a round with the second list held: `meanwhile` runs while the stop's own list is being read, then that read is let go
async function round(opts, meanwhile) {
  await until(() => { const r = reads(); return r.started === r.ended; }, 10_000);   // nothing in flight: the next read is the round's first
  writeFileSync(N, '0'); rmSync(AGENTS, { force: true }); rmSync(CALLS, { force: true });
  writeFileSync(HOLD2, '');
  let error = null;
  const p = reapBackground(b, { waitMs: 20_000, ...opts }).catch(e => { error = e; });
  const held = !!(await until(() => reads().started >= 2, 20_000));
  try { meanwhile?.(); } finally { rmSync(HOLD2, { force: true }); }
  await p;
  return { held, error };
}
const owned = (sid) => b.ownedBackground().some(r => r.sessionId === sid);

let exitCode = 1;
try {
  startAgentsReader();

  // ---------- P: idle on both lists - stopped (the positive control) ----------
  { const { sid } = chat('P');
    check('P0 precondition: the chat is on the stop list (idle, background, nothing waiting, quiet for 2 min)', b.stopList({ live: JSON.parse(readFileSync(LIVE, 'utf8')) }).some(x => x.sessionId === sid));
    const { held, error } = await round({});
    check('P1 idle on both lists: `claude stop` is called for it', held && stops().length === 1, `${held ? '' : 'the second list was not read · '}${stops().join(' | ') || 'no stop'}`);
    check('P2 idle on both lists: the record is forgotten and the chat marked stopped, no error', !owned(sid) && !b.session(sid).resumed_at && !error, error?.message || '');
    b.forgetBackground(sid); }

  // ---------- B: idle when chosen, busy on the list the stop waits for ----------
  { const { sid, listing } = chat('B');
    const { held, error } = await round({}, () => writeFileSync(LIVE, JSON.stringify([{ ...listing, status: 'busy' }])));
    check('B1 the chat turned busy while the round waited for its list: no `claude stop`', held && stops().length === 0, `${held ? '' : 'the second list was not read · '}${stops().join(' | ')}`);
    check('B2 the record is kept for the next round (not forgotten), the chat not marked stopped', owned(sid) && !!b.session(sid).resumed_at);
    check('B3 the round ends without an error (a chat that got work is not a failed stop)', !error, error?.message || '');
    b.forgetBackground(sid); }

  // ---------- D: idle on both lists, but a delivery was queued while the second list was read ----------
  { const { sid } = chat('D');
    let queued = null;
    const { held, error } = await round({}, () => { queued = b.send({ sessionId: sid, instruction: 'Ny ordre, mens runden ventede.' }); });
    check('D1 a delivery was queued while the round waited for its list: no `claude stop`', held && !!queued && stops().length === 0, `${held ? '' : 'the second list was not read · '}${queued ? '' : 'nothing queued · '}${stops().join(' | ')}`);
    check('D2 the record is kept, no error', owned(sid) && !error, error?.message || '');
    b.forgetBackground(sid); }

  // ---------- L (R8 KAN 6): the write lock held by another connection ----------
  const gone = `${'f'.repeat(8)}-aaaa-4bbb-8ccc-${'9'.repeat(12)}`;   // a chat the postbud continued that is no longer listed
  b.register({ agent: 'claude', sessionId: gone, label: 'chat gone', cwd: CWD, waitMinutes: 0 });
  const lockQueue = () => { const h = new DatabaseSync(join(run.dirs.remote, 'bridge.sqlite')); h.exec('BEGIN IMMEDIATE'); return h; };
  const letGo = (h) => { try { h?.exec('COMMIT'); } catch { /* none */ } h?.close(); };
  { const { sid } = chat('L0');
    await until(() => { const r = reads(); return r.started === r.ended; }, 10_000);
    rmSync(CALLS, { force: true });
    b.markResumed(gone);   // the round's first stop list has a write to do (resumed_at = NULL for a chat no longer listed)
    const holder = lockQueue(), t0 = performance.now();
    let error = null;
    await reapBackground(b, { waitMs: 20_000 }).catch(e => { error = e; });
    const ms = Math.round(performance.now() - t0);
    letGo(holder);
    check('L0 another connection holds the queue\'s write lock for the whole round: nothing stopped, the record kept, no error, back within 3 s (the short wait, not 5 s)',
      stops().length === 0 && owned(sid) && !error && ms < 3000, `${ms} ms · ${stops().join(' | ')}${error ? ' · ' + error.message : ''}`);
    b.markStopped(gone); b.forgetBackground(sid); }
  { const { sid } = chat('L');
    let holder = null, letGoAt = 0;
    const { held, error } = await round({}, () => {
      b.markResumed(gone);   // after the round's first list: the re-check's stopList now has a write to do (resumed_at = NULL)
      holder = lockQueue();
      letGoAt = performance.now();   // the stop's own list is let go right after this
    });
    const ms = Math.round(performance.now() - letGoAt);
    letGo(holder);
    check('L1 another connection holds the queue\'s write lock while the round asks again: the chat is not stopped and its record kept, no error',
      held && !!holder && stops().length === 0 && owned(sid) && !error, `${held ? '' : 'the second list was not read · '}${stops().join(' | ')}${error ? ' · ' + error.message : ''}`);
    check('L2 ...and the round is back within 3 s of the stop\'s list - the re-check waits the queue\'s short wait, not its 5 s', held && ms < 3000, `${ms} ms`);
    b.markStopped(gone); b.forgetBackground(sid); }

  // ---------- A: a close or STOP stops everything owned, busy or not ----------
  { const { sid, listing } = chat('A');
    const { held, error } = await round({ all: true }, () => writeFileSync(LIVE, JSON.stringify([{ ...listing, status: 'busy' }])));
    check('A1 a close or STOP (all): the chat that turned busy is stopped anyway and forgotten', held && stops().length === 1 && !owned(sid) && !error, `${held ? '' : 'the second list was not read · '}${stops().join(' | ') || 'no stop'}${error ? ' · ' + error.message : ''}`);
    b.forgetBackground(sid); }

  console.log(fails.length ? `\n${fails.length} failed: ${fails.join(' ')}` : '\nall OK');
  exitCode = fails.length ? 1 : 0;
} catch (e) {
  console.log(`DUMP the test itself failed - ${e?.stack || e}`);
  exitCode = 1;
} finally {
  rmSync(HOLD2, { force: true });
  stopAgentsReader();
  try { b.close(); } catch { /* closed */ }
  run.close();
}
process.exit(exitCode);
