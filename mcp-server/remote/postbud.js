// Durable, exact ownership: never stop an arbitrary registered chat or a new
// instance the owner opened after ours ended. Launch intent precedes detachment.
import { execFile, execFileSync } from 'node:child_process';
import { tmpdir, homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { realpathSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Bridge, liveClaudeSessions, freshClaudeSessions, resolveClaude, homeOf, POSTBUD_NAME, postbudScale } from './bridge.js';
import { DIR, readJSON, remoteState, clip, postbudDir } from './state.js';
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const real = p => { try { return realpathSync(p); } catch { return resolve(p); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
// K2 (RC3 step 1): a failed run keeps Claude's own words (stderr) - a reopen that failed used to vanish without a reason
const run = (bin, args, cwd = tmpdir(), timeout = 5000) => new Promise((resolve, reject) => {
  execFile(bin, args, { cwd, timeout }, (e, stdout, stderr) => e ? reject(Object.assign(e, { stderr: String(stderr || '') })) : resolve(stdout));
});
/// The postbud's names: K1's ONE shared rule (bridge.js POSTBUD_NAME - the old name, K1's <base36 time>, C's <session UUID>;
/// review K1 §7.1), and C's exactness on top: the uuid form counts only when it IS that session's own id.
export const isPostbudName = (name, sessionId) => POSTBUD_NAME.test(name || '') && (!/-[0-9a-f]{8}-/i.test(name) || name.toLowerCase() === `computer-mcp-postbud-${sessionId}`.toLowerCase());
/// The postbud's own background sessions in Claude Code's list - the queue's machinery, not chats: those the queue OWNS
/// (owned_background, the record the postbud and the gateway stop by), and by name as a second guard (isPostbudName). ONE rule for
/// the panel's «Ikke i køen» (panel-overview.js) and ChatGPT's `not_registered` (overview.js outsideBridge), so the two never name
/// different open chats outside the bridge (R12 fund 1, 30/11). db: the queue (read-only is enough). -> (entry in the list) => bool
/// LISTE 22 (R12b bemærkning 1): the name guard also asks for the postbud's kind. The postbud runs only as a background session
/// (`claude --bg`), so an entry Claude Code lists as another kind - a chat the owner named «computer-mcp-postbud-rettelse» - is a chat
/// and is shown. An entry without a kind is judged by its name, as everywhere else in this file (sameOwned, startedBy, reconcile).
export function postbudOwnSession(db) {
  let owned = [];
  try { owned = db.prepare('SELECT record FROM owned_background').all().map(r => JSON.parse(r.record)); } catch { /* an older queue: no table */ }
  return (x) => owned.some(r => [r.sessionId, r.chosenId].includes(x.sessionId) || sameOwned(r, x))
    || ((!x.kind || x.kind === 'background') && isPostbudName(String(x.name || ''), x.sessionId));
}
export function sameOwned(record, live) {
  return (live.sessionId === record.sessionId || startedBy(record, live)) && (!record.name || live.name === record.name) &&
    (!record.cwd || real(live.cwd || '/') === real(record.cwd)) && (!live.kind || live.kind === 'background') &&
    (!record.pid || Number(live.pid) === Number(record.pid)) &&
    (!record.startedAt || live.startedAt === record.startedAt);
}
/// K58: the folder of a listed postbud when config.json cannot be read, so postbud.dir is unknown. A postbud's folder says itself
/// which queue it serves (cli.js writes <folder>/mod/local.json at every start): the folder, when that file names THIS queue and the
/// session's own <folder>/work - else null. The caller asks for the name and the kind, as it does with a known folder.
export function postbudFolderOf(l, queue) {
  const cwd = real(l.cwd || '/'), dir = dirname(cwd), own = readJSON(join(dir, 'mod/local.json'));
  return own?.postbud && own.remoteDir && own.postbudCwd && real(own.remoteDir) === real(queue) && real(own.postbudCwd) === cwd ? dir : null;
}
// 30/11: the gateway hands in the list it awaited (freshClaudeSessions); `cli.js stop` reads it here, synchronously, as before
export function reconcilePostbud(b, previousStatus = null, live = liveClaudeSessions({ fresh: true })) {
  // K58: a STOP must find the postbud also when config.json cannot be read - then the folder is known from the postbud itself
  let work = null;
  try { work = postbudDir(); } catch (e) { if (e?.code !== 'CONFIG_INVALID') throw e; }
  const config = work && readJSON(join(work, 'mod/local.json'));
  if (!live) { if (b.ownedBackground().length || previousStatus?.postbudSessions?.length) throw new Error('cannot verify owned background sessions'); return; }
  const adopt = (r, l) => b.ownBackground({ ...r, kind: 'postbud', claude: resolveClaude(), cwd: l.cwd,
    name: l.name, pid: l.pid || null, startedAt: l.startedAt || null, launching: false });
  for (const r of previousStatus?.postbudSessions || []) {
    if (!UUID.test(r.sessionId) || r.name !== `computer-mcp-postbud-${r.sessionId}`) continue;
    const l = live.find(l => sameOwned(r, l));
    // C+1: a record may already carry Claude's real id (recordIdentity) - with C's chosen id kept as chosenId
    if (l && !b.ownedBackground().some(x => [x.sessionId, x.chosenId].includes(r.sessionId) || x.sessionId === l.sessionId)) adopt(r, l);
  }
  recordIdentity(b, live);
  // A pre-ownership postbud is adopted only with its dedicated folder, exact
  // name, background kind and the copied mod's binding to THIS queue.
  adoptResumed(b, live);
  if (work && (!config?.postbud || real(config.remoteDir || '') !== real(b.dir) || real(config.postbudCwd || '') !== real(join(work, 'work')))) return;
  // K1 (#722): the shared name rule - a postbud the K1 hotfix left running (computer-mcp-postbud-<base36 time>) is ours too,
  // so a STOP or a close also stops a postbud started before this version was installed
  for (const l of live) if (UUID.test(l.sessionId) && (work ? real(l.cwd || '/') === real(join(work, 'work')) : postbudFolderOf(l, b.dir)) &&
      (!l.kind || l.kind === 'background') && isPostbudName(l.name, l.sessionId) &&
      !b.ownedBackground().some(r => r.sessionId === l.sessionId)) adopt({ sessionId: l.sessionId }, l);
}
const ms = t => typeof t === 'string' ? Date.parse(t) : Number(t) > 0 && Number(t) < 1e11 ? Number(t) * 1000 : Number(t);
/// C+1 (16/11, measured live): Claude Code 2.1.322 lists a `--bg --session-id X -n computer-mcp-postbud-X` session under ANOTHER
/// session id (4ab8bd41 was listed as f3395592, 3ed5cd30 as 66e7ccc2). C matched by that id, found nothing, and its 15-s round
/// «verified» a stop that never happened and forgot the record - so a close or a STOP never stopped the running postbud.
/// C's postbud is therefore identified by what C itself controls: the name C gave it (it carries C's own random id), kind
/// background, the record's folder, and a start at or after C's launch. A postbud C did not start never carries that name.
const LAUNCH_SLACK = 5_000;
export function startedBy(record, l) {
  const chosen = record?.chosenId || record?.sessionId;
  return !!l && record?.kind === 'postbud' && UUID.test(chosen || '') && l.name === `computer-mcp-postbud-${chosen}` &&
    (!l.kind || l.kind === 'background') && (!record.cwd || real(l.cwd || '/') === real(record.cwd)) &&
    (!(Number(record.launchAt) > 0) || ms(l.startedAt) >= Number(record.launchAt) - LAUNCH_SLACK);
}
/// C+1: an owned postbud record gets Claude's REAL session id, pid, folder and start (C's chosen id stays as chosenId), so every
/// later step - the 15-s round, a close, a STOP, the next start - finds and stops exactly that session. Returns how many changed.
export function recordIdentity(b, live) {
  if (!Array.isArray(live)) return 0;
  let n = 0;
  for (const r of b.ownedBackground()) {
    if (r.kind !== 'postbud' || r.launching) continue;
    const l = live.find(x => startedBy(r, x));
    if (!l || !UUID.test(l.sessionId || '')) continue;
    const pid = Number(l.pid) > 0 ? l.pid : (r.pid || null);   // a listing that lost its process keeps the pid C saw (for the check)
    const samePid = Number(r.pid) === Number(pid);             // C+3 (review 7): a pid Claude writes as text is the same pid
    // C+2: the process's OS start is taken only while Claude lists that pid for this session, and never again for the same pid -
    // a later look could meet another process that reuses the pid
    const procStart = Number(l.pid) > 0 && !(samePid && Number(r.procStart) > 0) ? procStartOf(pid, l.startedAt) : (r.procStart ?? null);
    if (l.sessionId === r.sessionId && r.chosenId && samePid && r.cwd === l.cwd && (r.procStart ?? null) === procStart) continue;
    b.ownBackground({ ...r, sessionId: l.sessionId, chosenId: r.chosenId || r.sessionId, cwd: l.cwd, pid, procStart, startedAt: l.startedAt ?? r.startedAt ?? null, launching: false });
    if (l.sessionId !== r.sessionId) b.forgetBackground(r.sessionId);
    n++;
  }
  return n;
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/// C+2 (measured 18/11 on this Mac, AppleLocale da_DK): ps prints lstart in the caller's locale. In Danish Date.parse reads
/// «ons. 18 nov. 13:14:55 2026» but not «tor. 21 maj …» or «ons. 14 okt. …» (NaN -> 0: a start in May or October is unknown);
/// Finnish «ke 18 marraskuuta …» even reads as 18 March. LC_ALL=C gives «Wed Nov 18 13:14:55 2026» in every process.
/// C+3 (review 3): TZ=UTC, read as GMT - the number no longer depends on any time zone (a zone change while the gateway runs).
/// C+3 (review 1): 0 = NO such process (ps exits 1 and prints nothing, measured 18/11); undefined = UNKNOWN - ps timed out
/// (ETIMEDOUT), could not start (ENOENT, a fork failure) or printed a start that cannot be read. Unknown is never «gone».
/// CMCP_TEST_PS (test runs only, as CMCP_TEST_POSTBUD_CMD) lets a test give a ps that fails.
/// C+3c (review c27f891, new 1): exit 1 is «no such process» only when ps printed NOTHING (stdout and stderr) AND kill(pid, 0) agrees
/// that the pid is gone - a ps that dies with err(1, …) under memory pressure, while the process lives, is UNKNOWN (ours).
/// C+3c (new 2): `wait` caps this call (0.5-5 s), so one STOP never blocks the gateway longer than its own deadline.
const PS = () => process.env.CMCP_REMOTE_TEST === '1' && process.env.CMCP_TEST_PS ? process.env.CMCP_TEST_PS : '/bin/ps';
const startOf = (pid, wait = 5000) => {
  let out;
  try { out = execFileSync(PS(), ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: Math.min(5000, Math.max(500, wait)), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }); }
  catch (e) { return e.status === 1 && !e.signal && !e.code && !String(e.stdout || '').trim() && !String(e.stderr || '').trim() && !alive(pid) ? 0 : undefined; }
  const t = Date.parse(`${out.trim()} GMT`);
  return t > 0 ? t : undefined;
};
/// C+3 (review 4, measured 18/11): the OS start of 23 live Claude sessions lay 0.5-4.5 s BEFORE their startedAt (none after),
/// C's postbud 1.4 s (16/11) and 5.2 s (17/11) before. A start later than the session's startedAt + 2 s is another process that
/// took the pid after Claude listed it: nothing is recorded, and the next round looks again.
const START_AFTER = 2_000;
/// C+2: the OS start (ms, whole seconds) of the process Claude lists for an owned session, recorded WITH its pid - pid + start is
/// the process's identity (a pid alone is not the same run). null when there is no pid, ps cannot tell, or it is too late (C+3).
const procStartOf = (pid, startedAt) => {
  const s = Number(pid) > 0 ? startOf(Number(pid)) : 0, t = ms(startedAt);
  return s > 0 && t > 0 && s <= t + START_AFTER ? s : null;
};
/// C+1: «stopped» is the recorded PROCESS gone, not only the listing - checked for C's own process only: the pid Claude listed for
/// it, started at or after C's launch (an older process under that pid is not the postbud). Up to 5 s, within the panel's 30.
/// C+2 (17/11 14.53, measured live): Claude Code 2.1.322 runs the session in a CLAIMED SPARE - a `claude bg-spare` its daemon
/// started ahead of time (pid 33821: OS start 14:07:31, C's launch 14:07:18.5, the session's start 14:07:36.2). That day the daemon
/// was cold and the launch rule held; a warm daemon's spare can be older than C's launch - 5 s (derived, not measured), and the
/// rule would then skip the check. A record with the process's own start (procStart) is checked by pid + that exact start; a
/// record from before C+2 keeps the launch rule.
/// C+3 (review 1): a living pid whose start cannot be read counts as OURS - STOP waits and then reports it, never «stopped».
/// C+3c (review c27f891, new 2): the verdict is the loop's LAST answer - no extra ps call after it (a hanging ps cost 5 s more: h2
/// measured 10 s). `until` is one deadline shared by every record of the same close or STOP (reapBackground), so the panel's
/// 30 s hold however many records there are; each ps call is capped by what is left of it.
async function processGone(record, until = Infinity) {
  const pid = Number(record?.pid), at = Number(record?.procStart);
  if (!(pid > 0) || !(Number(record.launchAt) > 0)) return;
  const end = Math.min(Date.now() + 5000, until);
  let unread = false;
  const own = () => {
    if (!alive(pid)) return false;
    const s = startOf(pid, end - Date.now());
    unread = s === undefined;
    return unread || (at > 0 ? s === at : s >= Number(record.launchAt) - LAUNCH_SLACK);
  };
  let mine = own();
  while (mine && Date.now() < end) { await pause(100); mine = own(); }
  if (mine) throw new Error(`owned background session ${record.sessionId} is no longer listed, but its process ${pid} still runs${unread ? ' (its start could not be read)' : ''}`);
}
/// Before durable ownership the postbud resumed a closed chat itself (`claude --bg --resume <id>` in the chat's own folder,
/// after its claim on opening it) and then recorded sessions.resumed_at. Such a BACKGROUND instance, in that folder, started
/// within that claim/record window, is ours and is adopted; a visible one, one elsewhere or a later one is never touched.
/// resumed_at is cleared as soon as the chat is seen closed (stopList), so a later instance carries no marker (review HIGH-4/5).
export function adoptResumed(b, live, only = null) {
  for (const s of b.resumedSessions()) {
    if ((only && s.session_id !== only) || !UUID.test(s.session_id) || (s.opening_by && s.opening_by !== 'postbud')) continue;
    if (b.ownedBackground().some(r => r.sessionId === s.session_id)) continue;
    // K2 (RC3 step 4): resumed in its own folder (homeOf) - or, by a version before K2, in the folder its newest hook reported
    const cwds = [homeOf(s), s.cwd].filter(Boolean), l = live.find(x => x.sessionId === s.session_id);
    if (!l || l.kind !== 'background' || !cwds.length || !l.cwd || !cwds.some(c => real(l.cwd) === real(c))) continue;
    const t = ms(l.startedAt), from = Math.min(s.opening_at || s.resumed_at, s.resumed_at) - 60_000;
    if (l.startedAt != null && !(t >= from && t <= s.resumed_at + 60_000)) continue;
    b.ownBackground({ sessionId: s.session_id, kind: 'resume', claude: resolveClaude(), cwd: l.cwd, name: l.name || null,
      pid: l.pid || null, startedAt: l.startedAt ?? null, launching: false, adopted: 'resumed before ownership was recorded' });
  }
}
/// The recorded executable may be gone (an IDE update removes the old version's folder): the newest one is used instead.
const claudeFor = r => r?.claude && existsSync(r.claude) ? r.claude : resolveClaude();
/// K1 (#722): a listing without a process - no pid and neither idle nor busy. Measured 13/11: fdda7c5b hit the usage limit
/// in its first turn and Claude kept listing it ("blocked", no pid, no status) for 22 h; `claude stop` exits 1 on it.
export const deadListing = l => !!l && !(Number(l.pid) > 0) && !['idle', 'busy'].includes(l.status);
// 30/11: «stopped» is judged on a list read AFTER the stop (freshClaudeSessions since now: a read started now, never the 5-s
// slack a tool call has) - an older list, from before the stop or before the session started, could make a running session
// look gone and its ownership forgotten
// R1 F3 (8/12): `still(live)` - a reap that chose this chat as idle on an older list asks again on each new list, right before each
// `claude stop`; false = it got work meanwhile (busy, a delivery, a new turn): not stopped, the record is kept, and this returns false
export async function stopPostbud(record, { attempts = 3, until = Infinity, waitMs, still = null } = {}) {
  if (!UUID.test(record?.sessionId || '')) throw new Error('missing exact postbud session identity');
  let why = '';
  for (let attempt = 0; attempt < attempts; attempt++) {
    const live = await freshClaudeSessions({ since: Date.now(), waitMs });
    if (!live) throw new Error('cannot verify background session termination');
    if (!live.some(l => sameOwned(record, l))) return processGone(record, until);
    if (still && !still(live)) return false;
    const claude = claudeFor(record);
    if (!claude) throw new Error(`Claude Code not found to stop background session ${record.sessionId}`);
    // review F1: Claude's own short id first - the form proven live (6a6f3b8, the mod's register.ts) - then the full id; each
    // exit code is checked, and the listing decides (verify and retry). The short id is only ever the one Claude lists.
    const l = live.find(l => sameOwned(record, l));
    why = '';
    for (const id of [...new Set([l?.id, record.id].filter(v => /^[0-9a-z][0-9a-z-]{3,63}$/i.test(String(v || ''))).concat(record.sessionId))]) {
      try { await run(claude, ['stop', id]); why = ''; break; }
      catch (e) { why = `claude stop ${id}: exit ${e.code ?? e.signal ?? '?'} ${String(e.message).split('\n').slice(1).join(' ').trim().slice(0, 140)}`.trim(); }
    }
    await pause(100);
  }
  const live = await freshClaudeSessions({ since: Date.now(), waitMs });
  const left = live?.find(l => sameOwned(record, l));
  if (!live || left) {
    // K1: the message names a listing without a process and Claude's own answer, so the log says why (C's verified stop is unchanged)
    const e = new Error(`owned background session did not stop: ${record.sessionId}${deadListing(left) ? ` (listed without a process, state ${left.state || 'unknown'})` : ''}${why ? ` - ${why}` : ''}`);
    if (deadListing(left)) e.dead = record.sessionId;
    throw e;
  }
  await processGone(record, until);
}
/// C+3c (review c27f891, new 2): one close or STOP waits at most 10 s for processes, however many records it stops - with a hanging
/// ps, a record after the first gets one short look (0.5 s) and is reported, never «stopped» (the panel kills the gateway at 30 s).
const PROCESS_WAIT = 10_000;
// 30/11: waitMs - how long the gateway waits for a list read after this point (default 15 s, the old synchronous timeout).
// since - only with `all` (everything owned is stopped, each stop verified on its own new list): a list read since then will do
export async function reapBackground(b, { all = false, include = null, waitMs, since } = {}) {
  // A resume hook can be mid-launch when STOP arrives. Its durable intent keeps
  // shutdown alive until it records completion, including a launcher crash.
  const deadline = Date.now() + 20_000;
  while (b.ownedBackground().some(r => r.launching && Date.now() - r.launchAt < 16_000)) {
    if (Date.now() >= deadline) throw new Error('background launch did not settle');
    await pause(100);
  }
  let records = b.ownedBackground().map(r => {
    // refresh a record whose executable was removed, so no later run tries the missing path again (review N3)
    const claude = claudeFor(r);
    if (!claude || claude === r.claude) return r;
    const fresh = { ...r, claude };
    b.ownBackground(fresh);
    return fresh;
  });
  if (!records.length) return;
  // 30/11: read after the launches above settled, never an older list - an older one could miss a postbud just started, and
  // the loop below would then stop it as «not listed»
  const live = await freshClaudeSessions({ since: all && since != null ? since : Date.now(), waitMs });
  if (!live) throw new Error('cannot see owned background sessions');
  if (recordIdentity(b, live)) records = b.ownedBackground();   // C+1: Claude's real id and pid, before anything is judged
  // R8 (9/12) KAN 6: stopList can write (a chat it continued is gone from the list, or in the foreground), and the reap round runs on
  // the gateway's thread - so with the queue's short wait (quick), not its 5 s, and a held write lock does not hold /healthz. A busy
  // lock reads as «no list»: nothing is stopped as idle (the chat is left running, the safe side) and the next round asks again.
  const stopList = (now) => { try { return b.quick(() => b.stopList({ live: now })); } catch (e) { if (Bridge.isBusy(e)) return null; throw e; } };
  const idle = new Set(all ? [] : (stopList(live) || []).map(x => x.sessionId));
  const errors = [];
  // C review A: a close or STOP clears every postbud WITH a process before any listing without one (fdda7c5b was adopted first,
  // had the lowest rowid, and its 3 verified tries x 2 id forms came first - the panel SIGKILLs the gateway after 30 s, before the
  // new postbud was stopped). A listing without a process that was already tried within the hour gets ONE verified try here.
  const listing = (r) => live.find(l => sameOwned(r, l));
  let tried = {}; try { tried = b.postbudStopTried?.(3_600_000 * postbudScale()) || {}; } catch { tried = {}; }
  const ordered = [...records].sort((x, y) => (deadListing(listing(x)) ? 1 : 0) - (deadListing(listing(y)) ? 1 : 0));
  const until = Date.now() + PROCESS_WAIT;
  for (const r of ordered) {
    const byIdle = !all && !include?.has(r.sessionId);
    if (byIdle && !idle.has(r.sessionId) && live.some(l => sameOwned(r, l))) continue;
    // R1 F3 (8/12): `idle` was read before the records ahead of this one were stopped (up to a minute) - on each new list the chat
    // must still be on the stop list (listed idle, in the background, no delivery waiting, quiet for 30 s), or it is left running
    // (R8 KAN 6: the same short wait - a busy lock is «not still»)
    const still = byIdle ? now => (stopList(now) || []).some(x => x.sessionId === r.sessionId) : null;
    try {
      if (await stopPostbud(r, { attempts: deadListing(listing(r)) && tried[r.sessionId] ? 1 : 3, until, waitMs, still }) === false) continue;
      b.forgetBackground(r.sessionId);
      if (r.kind === 'resume') b.markStopped(r.sessionId);
    } catch (e) {
      errors.push(e);
      // K1 round 2 (F3): a listing without a process is remembered in the queue (postbud-zombies, K1's rows), so the CLI and
      // the gateway's 15-s round try it at most once an hour
      if (e.dead) try { b.markPostbudStopTried?.([e.dead], 3_600_000 * postbudScale()); } catch { /* the queue is busy: remembered next time */ }
    }
  }
  // K1: the caller can tell listings without a process (e.dead) from every other failure (e.other)
  if (errors.length) throw Object.assign(new Error(errors.map(e => e.message).join('; ')),
    { dead: errors.filter(e => e.dead).map(e => e.dead), other: errors.filter(e => !e.dead).length, busy: errors.every(e => Bridge.isBusy(e)) });   // 9/12: `busy` - every failure was the queue's lock (a timer's view): the next round tries again
}
export async function resumeBackground(b, sessionId) {
  const claude = resolveClaude(), live = await freshClaudeSessions({ since: Date.now() });
  if (!claude || !live || live.some(x => x.sessionId === sessionId)) return false;
  let record;
  const claimed = b.gated(() => {
    const s = b.session(sessionId), home = homeOf(s);
    // K2 (RC3 step 4): in the chat's OWN folder - where it was registered (one chat was reopened from …/lyd, its last hook's folder)
    if (!UUID.test(sessionId) || !home || !b.pendingFor(sessionId) || !b.claimOpen(sessionId, 'postbud')) return false;
    record = { sessionId, claude, cwd: real(home), kind: 'resume', name: `computer-mcp-resume-${randomUUID()}`,
      launching: true, launchAt: Date.now() };
    b.ownBackground(record);
    return true;
  }, { terminal: true });
  if (!claimed) return false;
  try {
    try { await run(claude, ['--bg', '--resume', sessionId, '-n', record.name], record.cwd, 15_000); }
    catch (e) {
      // K2 (RC3 step 1-2): the failure is recorded on the chat with Claude's own words; the next try waits (2 -> 10 min), and
      // after 3 its deliveries are «kan ikke nås» (bridge.resumeFailed). Never silently «ok» again.
      const why = `exit ${e.code ?? e.signal ?? '?'}${e.killed ? ' (timed out)' : ''}: ${clip(String(e.stderr || e.message || '').trim(), 300)}`;
      try { b.resumeFailed(sessionId, why); } catch { /* the queue is busy: the next round tries again */ }
      return false;
    }
    const l = (await freshClaudeSessions({ since: Date.now() }))?.find(l => sameOwned(record, l));
    if (!l) { try { b.resumeFailed(sessionId, 'claude --bg --resume exited 0, but the resumed session was not seen running'); } catch { /* next round */ } return false; }
    record = { ...record, pid: l.pid || null, procStart: procStartOf(l.pid, l.startedAt), startedAt: l.startedAt || null };   // C+2: pid + its OS start
    b.markResumed(sessionId);
    b.resumeOk(sessionId);
    return true;
  } finally {
    b.ownBackground({ ...record, launching: false });
    if (remoteState(b.dir).confirmed) await reapBackground(b, { all: true });   // a late gateway answer is not a close
  }
}

/// `cli.js stop` while another process holds the queue's writer lock: ownership is read from the last commit (WAL readers
/// never wait), the sessions are stopped, and the bookkeeping is written once the lock is free (review N2).
export class OwnershipSnapshot {
  constructor(dir) {
    this.dir = dir; this.added = new Map(); this.forgotten = new Set(); this.stopped = new Set();
    try { this.db = new DatabaseSync(join(dir, 'bridge.sqlite'), { readOnly: true }); } catch { this.db = null; }
  }
  rows(sql) { try { return this.db ? this.db.prepare(sql).all() : []; } catch { return []; } }
  ownedBackground() {
    const byId = new Map(this.rows('SELECT record FROM owned_background').map(r => JSON.parse(r.record)).map(r => [r.sessionId, r]));
    for (const [id, r] of this.added) byId.set(id, r);
    return [...byId.values()].filter(r => !this.forgotten.has(r.sessionId));
  }
  resumedSessions() { return this.rows('SELECT * FROM sessions WHERE resumed_at IS NOT NULL').filter(s => !this.stopped.has(s.session_id)); }
  ownBackground(r) { this.added.set(r.sessionId, r); this.forgotten.delete(r.sessionId); }
  forgetBackground(id) { this.forgotten.add(id); this.added.delete(id); }
  markStopped(id) { this.stopped.add(id); }
  stopList() { return []; }
  apply(b) {
    for (const r of this.added.values()) b.ownBackground(r);
    for (const id of this.forgotten) b.forgetBackground(id);
    for (const id of this.stopped) b.markStopped(id);
  }
  close() { try { this.db?.close(); } catch { /* closed */ } }
}
