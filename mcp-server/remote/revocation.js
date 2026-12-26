// The bridge database is also the cross-process control/claim lock. No heartbeat
// writes here: reading an unchanged epoch must leave the queue unchanged.
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

export function lockRevocation(db) {
  db.exec("CREATE TABLE IF NOT EXISTS orchestration (k TEXT PRIMARY KEY, v TEXT, at INTEGER)");
  db.prepare("INSERT OR IGNORE INTO orchestration (k, v, at) VALUES ('stop_epoch', '0', 0)").run();
}
export function revoke(db, epoch) {
  lockRevocation(db);
  const seen = Number(db.prepare("SELECT v FROM orchestration WHERE k = 'stop_epoch'").get().v);
  if (!(epoch > seen)) return seen;
  if (db.prepare("SELECT name FROM sqlite_master WHERE name = 'approvals'").get()) {
    // C round 4 (S1): the hand-overs this STOP fails never reached the chat, so the queue items they closed («håndteret:
    // levering #N», #791) must come back - as release() gives them back (round I). Read before the update below.
    const handed = db.prepare("SELECT id, session_id FROM deliveries WHERE status = 'handed_over' AND started_at IS NULL ORDER BY id DESC").all();
    // A queued mod prompt has not executed yet; its consumed yes is revoked too.
    db.prepare(`UPDATE approvals SET status = 'expired', expires_at = MIN(expires_at, ?)
      WHERE status IN ('pending', 'approved') OR (status = 'used' AND id IN
        (SELECT approval_id FROM deliveries WHERE status = 'handed_over' AND started_at IS NULL))`).run(Date.now());
    db.prepare(`UPDATE deliveries SET status = 'failed', failed_at = ?, error = ?
      WHERE (status = 'pending' AND approval_id IS NOT NULL) OR (status = 'handed_over' AND started_at IS NULL)`)
      .run(Date.now(), 'Emergency STOP: the yes no longer holds - ask again');
    // Round I's one guarded statement (Bridge#recarry), with the delivery now failed: the chat's newest item that delivery closed
    // is reopened, never when the chat already has an open or taken item (that one carries the question, derived). It touches
    // queue items only - no delivery and no yes is made usable again. Newest delivery first, so a chat gets its newest back.
    if (handed.length && db.prepare("SELECT name FROM sqlite_master WHERE name = 'items'").get()) {
      const giveBack = db.prepare(`UPDATE items SET status = 'open', closed_at = NULL, close_reason = NULL
        WHERE id = (SELECT MAX(id) FROM items WHERE session_id = ? AND status = 'closed' AND close_reason = ?)
        AND NOT EXISTS (SELECT 1 FROM items WHERE session_id = ? AND status IN ('open', 'taken'))`);
      for (const d of handed) giveBack.run(String(d.session_id), `håndteret: levering #${d.id}`, String(d.session_id));
    }
  }
  db.prepare("UPDATE orchestration SET v = ?, at = ? WHERE k = 'stop_epoch'").run(String(epoch), Date.now());
  return epoch;
}
export function withRevocationLock(dir, fn, busyMs = 5000) {
  const db = new DatabaseSync(join(dir, 'bridge.sqlite'));
  try {
    db.exec(`PRAGMA busy_timeout=${Math.max(0, Math.floor(Number(busyMs) || 0))}; BEGIN IMMEDIATE`);
    try { const r = fn(db); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  } finally { db.close(); }
}
// The last committed epoch without taking the writer lock (WAL readers never wait); 0 when there is no queue yet.
export function savedStopEpoch(dir) {
  let db;
  try {
    db = new DatabaseSync(join(dir, 'bridge.sqlite'), { readOnly: true });
    return Number(db.prepare("SELECT v FROM orchestration WHERE k = 'stop_epoch'").get()?.v) || 0;
  } catch { return 0; } finally { try { db?.close(); } catch { /* closed */ } }
}
