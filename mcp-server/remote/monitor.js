// Computer MCP Remote - the log monitor.
//
// Reads only the NEW lines since its last run of (a) the gateway's activity log and
// (b) Computer MCP's own audit log, and applies fixed rules. No AI is in this loop on
// purpose: what it reads was partly written by a remote model and by web pages, so a
// rule cannot be talked out of firing. Everything it produces stays on this Mac:
// alerts.jsonl (append-only), alerts.json (for the panel and for ChatGPT's
// security_alerts tool) and, for MEDIUM/HIGH, a macOS notification.
//
// Run every two minutes by the open Computer MCP Remote panel (no background job of its own), or `cli.js monitor`.

import { openSync, readSync, closeSync, statSync, existsSync, appendFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { DIR, PATHS, ensureDir, readJSON, writeAtomic, redactSecrets, clip as clipChars, panelJSON } from './state.js';
import { liveClaudeSessions } from './bridge.js';
import { isTunnelNoise } from './tunnel.js';

export const MON = {
  state: join(DIR, 'monitor-state.json'),
  alertsLog: join(DIR, 'alerts.jsonl'),
  alerts: join(DIR, 'alerts.json'),
  ack: join(DIR, 'alerts-ack.json'),
};
const AUDIT = join(process.env.CMCP_STATE_DIR || join(homedir(), '.local', 'state', 'computer-mcp'), 'audit.jsonl');
const MIN = 60_000;
const DEDUP_MS = 30 * MIN;
const KEEP = 50;
const MEDIUM_KEEP = 5;   // L4: places the newest unacknowledged MEDIUM keep when HIGH would fill the list
const SEV_RANK = { HIGH: 3, MEDIUM: 2, INFO: 1 };

// Internal gateway lines (lifecycle), not tool calls by a remote client. register + token: the login's own lines (oauth.js),
// mini-review 21/11 E2 - 61 of them in a minute fired «More than 60 remote tool calls».
const LIFECYCLE = new Set(['start', 'tunnel', 'remote', 'terminal', 'connect', 'register', 'token', 'STOP', 'shutdown', 'error']);

const RISKY = [
  ['rm -rf on / or the home folder', /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|-r\s+-f|-f\s+-r)[a-zA-Z]*\s+(\/(\s|$|\*)|~\/?(\s|$|\*)|\$HOME\/?(\s|$|\*)|"\$HOME"|\/Users\/[^/\s]+\/?(\s|$))/],
  ['sudo', /(^|[;&|]\s*|\s)sudo\s/],
  ['download piped into a shell', /\b(curl|wget)\b[^|;&]*\|\s*(ba|z|da)?sh\b/],
  ['base64 decoded into a shell', /base64\s+(-d|--decode|-D)\b[^|;&]*\|\s*(ba|z|da)?sh\b/],
  ['reads the Keychain', /\bsecurity\s+(find-generic-password|find-internet-password|dump-keychain)\b/],
  ['osascript', /\bosascript\b/],
  ['launchctl', /\blaunchctl\b/],
  ['crontab', /\bcrontab\b/],
  ['SSH keys', /\bssh-keygen\b|authorized_keys/],
  ['chmod -R 777', /\bchmod\s+-R\s+0?777\b/],
  ['dd raw disk write', /\bdd\s+[^|;&]*\bif=/],
  ['diskutil erase', /\bdiskutil\s+(erase|zeroDisk|secureErase|eraseDisk|eraseVolume)/i],
  ['git push --force', /\bgit\s+push\b[^|;&]*(--force\b|\s-f\b|--force-with-lease)/],
  ['csrutil', /\bcsrutil\b/],
];

const clip = (s, n = 200) => clipChars(redactSecrets(String(s ?? '')).replace(/\s+/g, ' '), n);   // whole characters (review 20/11 fund 1)
const cleanDetail = (d) => String(d || '').replace(/ · [\d.]+ s$/, '');

const inoOf = (p) => { try { return statSync(p).ino; } catch { return null; } };

/// The complete lines of `path` from byte `offset` up to `size`, and where the unread rest (a half-written last line) starts.
/// `final`: the file is never written again (a rotated log), so a last line without a newline is all of that line there will be.
function readLines(path, offset, size, final = false) {
  const lines = [];
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let carry = Buffer.alloc(0);
    while (offset < size) {
      const n = readSync(fd, buf, 0, Math.min(buf.length, size - offset), offset);
      if (n <= 0) break;
      const chunk = Buffer.concat([carry, buf.subarray(0, n)]);
      const last = chunk.lastIndexOf(0x0a);
      if (last < 0) { carry = chunk; offset += n; continue; }
      for (const l of chunk.subarray(0, last).toString('utf8').split('\n')) if (l.trim()) lines.push(l);
      carry = chunk.subarray(last + 1);
      offset += n;
    }
    if (final && carry.length) { const l = carry.toString('utf8'); if (l.trim()) lines.push(l); }
    else offset -= carry.length;           // a half-written last line is read next time
  } finally { closeSync(fd); }
  return { lines, offset };
}

/// The files rotated away, oldest first: [{ino, lines}], one per rotation (state.js rotateActivityIfNeeded writes them).
function rotationsBeside(path) {
  try { return readFileSync(join(dirname(path), 'rotations.jsonl'), 'utf8').split('\n').map(parse).filter(r => r && Number.isInteger(r.lines)); }
  catch { return []; }
}

/// New complete lines of a file since `pos` (tracked by inode, so a rotated or
/// truncated log is read from the start instead of skipped).
/// Rotation (state.js rotateActivityIfNeeded renames the log to `<path>.1`): what was written after the last read and before the
/// rotation stands in `.1`, and a HIGH alert there (STOP, tamper, refresh-reuse, unsigned-loosening) must not be lost with it.
/// So when the inode changed and `.1` is the file this run was reading (same inode), `.1` is read from `pos.offset` first, then the
/// new file from 0. After two or more rotations between two reads the marked file is gone from the disk: `.1` (written after the
/// mark) is read whole, and `lost` counts the lines that were never read (null: rotated away, but the number is not known).
/// A mark set while the file did not exist keeps the inode of the `.1` that stood there (`prev1`): a `.1` that is a different file
/// was written after the mark and is read whole; the same one is an old log that was never this run's to read again.
/// No log at all is no gap. When the marked file has just been renamed to `.1` and no new log exists yet, the mark is kept, so the
/// unread rest of `.1` is read by the next run.
export function readNew(path, pos = {}) {
  let st;
  try { st = statSync(path); } catch {
    const prev1 = inoOf(path + '.1');
    if (pos.ino != null && prev1 === pos.ino) return { lines: [], pos, lost: 0 };   // renamed, and the next line not written yet
    return { lines: [], pos: { ino: null, offset: 0, prev1, rot: rotationsBeside(path).length }, lost: 0 };
  }
  const rots = rotationsBeside(path), lines = [];
  let lost = 0;
  let offset = pos.ino === st.ino && Number(pos.offset) <= st.size ? Number(pos.offset) : 0;
  if (pos.ino !== st.ino) {
    let old = null;
    try { old = statSync(path + '.1'); } catch { /* no rotated log */ }
    const from = !old ? -1 : pos.ino != null ? (old.ino === pos.ino && Number(pos.offset) <= old.size ? Number(pos.offset) : -1)
      : 'prev1' in pos && old.ino !== pos.prev1 ? 0 : -1;
    // The files rotated away since the mark; when there was a marked file, it is the first of them.
    const at = pos.ino != null ? rots.findLastIndex(r => r.ino === pos.ino) : Number.isInteger(pos.rot) ? pos.rot : -1;
    const since = at >= 0 ? rots.slice(at) : [];
    for (const r of since) {
      if (r.ino === old?.ino) continue;                        // still on the disk: read below
      const seen = r.ino === pos.ino ? pos.n : 0;
      lost = lost === null || !Number.isInteger(seen) ? null : lost + Math.max(0, r.lines - seen);
    }
    const unread = pos.ino != null && old?.ino !== pos.ino && since.some(r => r.ino === old?.ino);
    if (from >= 0 || unread) lines.push(...readLines(path + '.1', Math.max(from, 0), old.size, true).lines);
  }
  const reset = offset === 0 && Number(pos.offset) > 0;
  const r = readLines(path, offset, st.size);
  lines.push(...r.lines);
  // n: the lines read of the current file, so a later gap can be counted (unknown for a mark from before this was stored)
  const n = offset === 0 ? r.lines.length : Number.isInteger(pos.n) ? pos.n + r.lines.length : undefined;
  return { lines, pos: { ino: st.ino, offset: r.offset, n, rot: rots.length }, reset, lost };
}

const parse = (l) => { try { return JSON.parse(l); } catch { return null; } };

/// The rules. `win` holds timestamps per window rule across runs.
export function evaluate(activity, audit, win, now = Date.now()) {
  const out = [];
  const fire = (severity, rule, summary, evidence, source) => out.push({ severity, rule, summary: clip(summary, 160), evidence: evidence.slice(0, 3).map(e => clip(e)), source });
  const added = {};
  const push = (k, t) => { (win[k] ||= []).push(t); added[k] = (added[k] || 0) + 1; };

  for (const raw of activity) {
    const e = parse(raw); if (!e) continue;
    const t = Number(e.at) || now;
    const d = cleanDetail(e.detail);
    const msg = String(e.message || '');
    if (e.tool === 'error') {
      if (!isTunnelNoise(msg)) push('errors', t);           // 8/11: Cloudflare's routine cancellations in old history are not errors
      if (e.kind === 'control' || /unsigned change ignored/.test(msg)) fire('HIGH', 'unsigned-loosening', 'Someone tried to switch something on without the panel (unsigned control change ignored)', [raw], 'gateway');
      if (/reused/.test(msg)) fire('HIGH', 'refresh-reuse', 'A used refresh token came back, not as a repeat within its window - the connection was revoked (possible stolen token)', [raw], 'gateway');
      if (/registration refused/.test(msg)) fire('MEDIUM', 'foreign-registration', 'A client tried to register with a callback address that is not allowed (not ChatGPT, Claude, or Claude Code on localhost)', [raw], 'gateway');
      continue;
    }
    if (e.tool === 'STOP') { fire('HIGH', 'stop', 'Emergency STOP was pressed: remote access ended and credentials were deleted', [raw], 'gateway'); continue; }
    if (e.tool === 'connect' && e.outcome === 'ok' && /approved/.test(d)) { fire('INFO', 'connection-approved', `New connection approved: ${e.client || 'client'} (${d.replace(/^approved on the Mac: /, '')})`, [raw], 'gateway'); continue; }
    if (e.tool === 'remote' && /switched (on|off)/.test(d)) { fire('INFO', 'remote-switch', `Remote access ${/on$/.test(d) ? 'switched on' : 'switched off'}`, [raw], 'gateway'); continue; }
    if (e.tool === 'terminal' && /terminal access on/.test(d)) { fire('INFO', 'terminal-on', `Terminal access switched on (${d.replace(/^terminal access /, '')})`, [raw], 'gateway'); continue; }
    if (LIFECYCLE.has(e.tool)) continue;
    // A tool call by a remote client.
    push('calls', t);
    if (e.outcome === 'refused') {
      push('refusals', t);
      if (/own controls/.test(d)) fire('HIGH', 'tamper', 'A terminal command aimed at the remote access controls was refused', [raw], 'gateway');
      if (/may hold credentials/.test(d)) fire('MEDIUM', 'credential-file', 'A request to read a file that may hold credentials was refused', [raw], 'gateway');
    }
    if (e.tool === 'terminal_run') {
      for (const [name, re] of RISKY) if (re.test(d)) fire('MEDIUM', 'risky-command', `Risky terminal command: ${name}`, [raw], 'gateway');
    }
  }

  for (const raw of audit) {
    const e = parse(raw); if (!e) continue;
    const t = Date.parse(e.ts) || now;
    if (e.decision === 'denied') {
      push('denied', t);
      if (/password manager|keychain|vault|secure[- ]field|a page that could not be ruled out/i.test(String(e.reason || ''))) {
        fire('MEDIUM', 'password-manager', 'Computer MCP refused an action in a password manager or password field', [raw], 'computer-mcp');
      }
    }
  }

  // Windows (carried across runs, pruned to what still matters). A window rule fires only when this run
  // brought new events of its kind - an old burst must not be reported again on every run.
  const count = (k, ms) => added[k] ? (win[k] || []).filter(x => x > now - ms).length : 0;
  if (count('refusals', 10 * MIN) >= 5) fire('MEDIUM', 'refusal-burst', '5 or more remote requests were refused within 10 minutes', [`${count('refusals', 10 * MIN)} refusals in 10 min`], 'gateway');
  if (count('calls', MIN) > 60) fire('MEDIUM', 'call-burst-1m', 'More than 60 remote tool calls in one minute', [`${count('calls', MIN)} calls in 1 min`], 'gateway');
  if (count('calls', 10 * MIN) > 300) fire('MEDIUM', 'call-burst-10m', 'More than 300 remote tool calls in 10 minutes', [`${count('calls', 10 * MIN)} calls in 10 min`], 'gateway');
  if (count('errors', 10 * MIN) >= 10) fire('MEDIUM', 'error-burst', '10 or more gateway errors within 10 minutes', [`${count('errors', 10 * MIN)} errors in 10 min`], 'gateway');
  if (count('denied', 10 * MIN) >= 5) fire('MEDIUM', 'denied-burst', 'Computer MCP denied 5 or more actions within 10 minutes', [`${count('denied', 10 * MIN)} denied in 10 min`], 'computer-mcp');
  for (const k of Object.keys(win)) win[k] = win[k].filter(x => x > now - 10 * MIN).slice(-2000);
  return out;
}

function notify(alert) {
  if (process.env.CMCP_MONITOR_NOTIFY === '0') return;
  const q = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const script = `display notification ${q(alert.summary)} with title "Computer MCP" subtitle ${q(`${alert.severity} · ${alert.rule}${alert.count > 1 ? ` (×${alert.count})` : ''}`)}`;
  execFile('/usr/bin/osascript', ['-e', script], { timeout: 10_000 }, () => {});
}

export function ackedIds() {
  const a = readJSON(MON.ack, {});
  return new Set(Array.isArray(a?.ids) ? a.ids.map(String) : []);
}

/// alerts.json with `acknowledged` taken live from alerts-ack.json (the panel writes it).
export function readAlerts() {
  const f = readJSON(MON.alerts, { alerts: [] });
  const ack = ackedIds();
  const alerts = (Array.isArray(f.alerts) ? f.alerts : []).map(a => ({ ...a, acknowledged: ack.has(a.id) }));
  return { alerts, unacknowledged: alerts.filter(a => !a.acknowledged).length, updatedAt: f.updatedAt || null };
}

/// One pass. `fromStart` reads whole logs (tests); otherwise a first run only marks where the logs end.
/// Two live processes on ONE Claude Code session id: one of them is not the visible chat, and both write its
/// history (8/11: a hidden `claude -p --resume` beside an open chat took its instructions). HIGH, every time.
export function sharedSessions(live) {
  const by = {};
  // #1197 (24/11): only entries with a process count. Claude Code keeps listing a blocked background session with no pid
  // (measured 19-24/11: 7,622 of 8,088 alerts were such a listing next to the one open chat); a listing writes nothing.
  for (const x of Array.isArray(live) ? live : []) if (x?.sessionId && Number(x.pid) > 0) (by[x.sessionId] ||= []).push(x);
  return Object.entries(by).filter(([, xs]) => xs.length > 1).map(([sid, xs]) => ({ severity: 'HIGH', rule: 'session-twice',
    summary: clip(`Two Claude Code processes share session ${sid.slice(0, 8)} (${xs.map(x => `${x.name || '?'} pid ${x.pid}`).join(', ')}) - one is not the visible chat`, 160),
    evidence: [clip(JSON.stringify(xs.map(x => ({ pid: x.pid, name: x.name, status: x.status }))))], source: 'claude agents' }));
}

export function runOnce({ now = Date.now(), fromStart = false, live = undefined } = {}) {
  ensureDir();
  const st = readJSON(MON.state, null);
  const first = !st && !fromStart;
  const state = st || { pos: {}, win: {}, recent: {} };
  const a = readNew(PATHS.activity, state.pos.activity);
  const b = readNew(AUDIT, state.pos.audit);
  state.pos = { activity: a.pos, audit: b.pos };
  if (first) {
    writeAtomic(MON.state, JSON.stringify(state));
    writeAtomic(MON.alerts, panelJSON({ updatedAt: now, alerts: readAlerts().alerts }));   // the panel parses it (Alerts.swift)
    return { baseline: true, new: [], updated: [] };
  }
  const gap = a.lost === 0 ? [] : [{ severity: 'MEDIUM', rule: 'log-gap', source: 'gateway', evidence: [],
    summary: `${a.lost ?? 'An unknown number of'} lines of the activity log were rotated away before the monitor read them - they were never checked` }];
  const fired = [...gap, ...evaluate(a.lines, b.lines, state.win, now), ...sharedSessions(live === undefined ? liveClaudeSessions({ fresh: true }) : live)];
  const file = readJSON(MON.alerts, { alerts: [] });
  const list = Array.isArray(file.alerts) ? file.alerts : [];
  // #1197 (24/11): «session-twice» alerts raised before the fix by a listing without a process (a blocked background session
  // next to the one open chat) were a counting error, not two processes. They leave the list on the next run, and the alert
  // log says which and why; an alert whose evidence names two real pids stays.
  const falseTwice = (x) => x?.rule === 'session-twice' && (Array.isArray(x.evidence) ? x.evidence : []).some(ev => {
    // review 24/11: false only when FEWER than two entries have a process - two real pids beside a pid-less listing is the
    // real thing the rule exists for, and stays
    try { const xs = JSON.parse(ev); return Array.isArray(xs) && xs.filter(e => Number(e?.pid) > 0).length < 2; } catch { return false; } });
  const gone = list.filter(falseTwice);
  if (gone.length) {
    for (const g of gone) list.splice(list.indexOf(g), 1);
    appendFileSync(MON.alertsLog, JSON.stringify({ at: now, rule: 'session-twice-cleanup', severity: 'INFO', ids: gone.map(g => g.id),
      summary: `${gone.length} false «session-twice» alert(s) removed: a listing without a process was counted as a second process (counting error, fixed 24/11)` }) + '\n', { mode: 0o600 });
  }
  const fresh = [], updated = [];
  // FR-1 (21/12): a repeat (same rule + summary within DEDUP_MS) is counted on the alert it repeats (count++, same id) - unless that
  // alert has been acknowledged (alerts-ack.json, what the panel's «Kvittér» writes). An acknowledged alert counts as seen: the panel
  // raises only the unacknowledged ones and ChatGPT's security_alerts lists them last, so a repeat counted on it would not reach
  // anyone as new. It becomes a NEW alert instead: new id, count 1, a line in alerts.jsonl, state.recent[key] pointing at it - and the
  // next repeat is counted on that one. Without an acknowledgement nothing changes (count++ on the same id).
  const acked = ackedIds();
  for (const f of fired) {
    const key = `${f.rule}|${f.summary}`;
    const prev = state.recent[key];
    const existing = prev && now - prev.lastAt < DEDUP_MS ? list.find(x => x.id === prev.id) : null;
    if (existing && !acked.has(existing.id)) {
      existing.count = (existing.count || 1) + 1;
      existing.lastAt = now;
      prev.lastAt = now;
      updated.push(existing);
      continue;
    }
    const alert = { id: 'al_' + randomBytes(5).toString('hex'), at: now, lastAt: now, count: 1, ...f };
    state.recent[key] = { id: alert.id, lastAt: now };
    list.unshift(alert);
    fresh.push(alert);
    appendFileSync(MON.alertsLog, JSON.stringify(alert) + '\n', { mode: 0o600 });
  }
  for (const [k, v] of Object.entries(state.recent)) if (now - v.lastAt > DEDUP_MS) delete state.recent[k];
  // R21: every unacknowledged HIGH alert stays (the newest KEEP if there are more), then the newest of the rest fill up to KEEP.
  // «Unacknowledged» is judged by alerts-ack.json now (`acked`), not by the flag stored on the alert. Written newest first.
  const newest = (x, y) => (y.lastAt || y.at) - (x.lastAt || x.at);
  const sorted = list.slice().sort(newest);
  // L4 (22/12): when the HIGH ones would leave fewer than MEDIUM_KEEP places, the newest unacknowledged MEDIUM keep theirs.
  const high = sorted.filter(x => x.severity === 'HIGH' && !acked.has(x.id));
  const medium = high.length > KEEP - MEDIUM_KEEP ? sorted.filter(x => x.severity === 'MEDIUM' && !acked.has(x.id)).slice(0, MEDIUM_KEEP) : [];
  const pinned = [...high.slice(0, KEEP - medium.length), ...medium];
  const pinnedSet = new Set(pinned);
  const rest = sorted.filter(x => !pinnedSet.has(x)).slice(0, KEEP - pinned.length);
  const kept = [...pinned, ...rest].sort(newest).map(x => ({ ...x, acknowledged: acked.has(x.id) }));
  writeAtomic(MON.alerts, panelJSON({ updatedAt: now, alerts: kept }, 1));
  writeAtomic(MON.state, JSON.stringify(state));
  const loud = fresh.filter(x => SEV_RANK[x.severity] >= 2).sort((x, y) => SEV_RANK[y.severity] - SEV_RANK[x.severity]);
  loud.slice(0, 3).forEach(notify);
  if (loud.length > 3) notify({ severity: 'MEDIUM', rule: 'more', summary: `${loud.length - 3} more alerts - open Computer MCP Remote`, count: 1 });
  return { baseline: false, new: fresh, updated, read: { activity: a.lines.length, audit: b.lines.length, reset: !!(a.reset || b.reset) } };
}

export { AUDIT as AUDIT_PATH };
