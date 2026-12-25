// Computer MCP Remote - the chat overview (8/11, deliveries #139 and #140). ONE computation of where every registered chat
// stands, used by ChatGPT (bridge_overview), by the Mac (cli.js bridge overview --html / --serve) and later by the control
// board on the whiteboard and the TV. It only READS: the queue, Claude Code's own list of running chats, the conversation files.
//
// Three sources are kept apart, never mixed into one "active" flag:
//   OBSERVED       the process Claude Code lists for the session (busy / idle / none) and when its conversation file was written
//   SELF-REPORTED  the chat's own newest doorbell (🟢 / 🟡 / 🔴, a question, its summary and time)
//   REGISTERED     the bridge's registration (name, session, the session it took over, the last hook event)
// "Working" needs two observed signs (busy AND written in the last 2 minutes). When the process list cannot be read, nothing is
// called working - the state says UNKNOWN.

import { statSync, readdirSync, openSync, readSync, closeSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { redactSecrets, clip, loadConfig } from './state.js';
import { doorbellOf, askOf, redactMarked, WAKE_CAP, API_ERROR_TRIES, QK, NEWEST_OPEN_ITEM } from './bridge.js';
import { postbudOwnSession } from './postbud.js';   // R12 fund 1: the panel's rule for the postbud's own sessions (outsideBridge)
import { createHash } from 'node:crypto';
import { L, T, language } from './i18n.js';
import { drain, sliced, hmText, dmHmText } from './slice.js';   // 8/12: the overview is ONE generator - drained at once, or sliced so /healthz is answered between chats
import './i18n-en-overview.js';   // #1199: the English for this file's Danish texts (the Danish text is the key)

export const STATES = [
  ['needs', 'KRÆVER DIG', 'en beslutning, et svar eller en godkendelse'],
  ['blocked', 'BLOKERET', 'kan ikke komme videre, eller hænger'],
  ['stuck', 'INAKTIV MED KØ', 'leveringer venter, men intet kan starte chatten'],
  ['working', 'ARBEJDER', 'verificeret: processen arbejder OG samtalen er skrevet inden for 10 min'],
  ['waiting', 'AFVENTER', 'en levering er på vej ind, eller venter på en afhængighed'],
  ['unknown', 'UKENDT', 'kan ikke afgøres ud fra det observerede'],
  ['done', 'FÆRDIG', 'chattens seneste besked er 🟢, intet venter'],
  ['idle', 'INAKTIV', 'registreret, ingen proces, intet venter'],
];
const RANK = Object.fromEntries(STATES.map(([k], i) => [k, i]));
// panel review D2 (runde 5): every line the overview hands on (the question, the summary, the reason - to the panel, the voice and
// ChatGPT) is redacted with a key's markup taken into account (redactMarked), not only in its known shape
const cut = (s, n) => { const t = clip(redactMarked(String(s ?? '')).replace(/\s+/g, ' ').trim(), n + 1); return [...t].length > n ? `${clip(t, n - 1)}…` : t; };   // whole characters (review 20/11 fund 1)
const cols = (db, t) => { try { return new Set(db.prepare(`PRAGMA table_info(${t})`).all().map(r => r.name)); } catch { return new Set(); } };
const mtimeOf = (f) => { try { return f ? statSync(f).mtimeMs : null; } catch { return null; } };
/// Delta review N5: the tool call a chat is running right now - a tool_use in its conversation with no tool_result after it (a long
/// Bash, a subagent: the main conversation is quiet the whole time, and that is no hang). Reads the last 512 KB. A new prompt from
/// the person ends what was open before it. -> { name, at } (the newest open one) or null.
export function toolRunningOf(f) {
  if (!f) return null;
  let text = '';
  try { const size = statSync(f).size, n = Math.min(size, 512 * 1024), fd = openSync(f, 'r'), b = Buffer.alloc(n); readSync(fd, b, 0, n, size - n); closeSync(fd); text = b.toString('utf8'); } catch { return null; }
  const open = new Map();
  for (const line of text.split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    const c = o?.message?.content, at = o?.timestamp ? Date.parse(o.timestamp) : null;
    if (o?.type === 'assistant' && Array.isArray(c)) { for (const x of c) if (x?.type === 'tool_use' && x.id) open.set(x.id, { name: clip(String(x.name || 'tool'), 40), at }); }
    else if (o?.type === 'user') {
      const results = Array.isArray(c) ? c.filter(x => x?.type === 'tool_result') : [];
      if (results.length) for (const x of results) open.delete(x.tool_use_id);
      else if (!o.isMeta && (typeof c === 'string' || (Array.isArray(c) && c.some(x => x?.type === 'text')))) open.clear();
    }
  }
  return [...open.values()].pop() || null;
}

/// db: the queue (read-only is enough). live: Claude Code's list ([{ sessionId, pid, kind, status }]) or null if it cannot be read.
/// Which NEW conversation continues an old session? A takeover prompt names the old session id in the new chat's first
/// lines (the recovery prompts of 8/11 do). Reads only the first 64 KB of conversations written in the last `hours`.
export function successorsFrom({ root = process.env.CMCP_CLAUDE_PROJECTS || join(homedir(), '.claude', 'projects'), hours = 48, now = Date.now() } = {}) {
  const heads = [];
  let dirs = []; try { dirs = readdirSync(root); } catch { return () => null; }
  for (const d of dirs) {
    let files = []; try { files = readdirSync(join(root, d)).filter(f => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) {
      const path = join(root, d, f);
      try { const st = statSync(path); if (now - st.mtimeMs > hours * 3600_000) continue;
        const fd = openSync(path, 'r'); const b = Buffer.alloc(64 * 1024); const n = readSync(fd, b, 0, b.length, 0); closeSync(fd);
        // only the chat's FIRST real prompt counts (a takeover prompt names the old session there), and never a hidden run
        let first = '', hidden = false;
        for (const l of b.subarray(0, n).toString('utf8').split('\n')) {
          let o; try { o = JSON.parse(l); } catch { continue; }
          if (o.entrypoint === 'sdk-cli') { hidden = true; break; }
          if (o.type === 'user' && !o.isMeta) { const c = o.message?.content; const s = typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => x?.type === 'text' ? x.text : '').join('\n') : '';
            const said = s.replace(/<([a-z][\w-]*)(\s[^>]*)?>[\s\S]*?<\/\1>/gi, '').trim();   // the IDE's own blocks are not the prompt
            if (said) { first = said; break; } }
        }
        // the ORIGINAL is the first session id the prompt names (a takeover prompt opens with it; later ids are related history)
        const own = f.slice(0, 8);
        const firstId = (first.match(/(?<![0-9a-f])[0-9a-f]{8}(?=-[0-9a-f]{4}-|[^0-9a-f]|$)/gi) || []).map(x => x.toLowerCase()).find(x => x !== own) || null;
        // review 8/11 #1: only a prompt that SAYS it takes over (a handoff or review prompt merely names other chats)
        // review of 47d10bc #3: only the takeover prompts' own wording, near the start - not "TAKEOVER ORCHESTRATOR" or a review brief
        const takesOver = /OVERTAGELSES-M[ÆA]RKE|^\s*(Genoptagelse|Genoptag)\b|\bDu overtager\b|\boverta(ger|g) (chatten|sessionen|projektet|fra)\b/i.test(first.slice(0, 1500));
        if (!hidden && firstId && takesOver) heads.push({ id: f.slice(0, -6), at: st.birthtimeMs || st.mtimeMs, firstId }); } catch { /* gone */ }
    }
  }
  // a registered successor first (that one carries the project), then the newest
  return (oldId, registered = new Set()) => heads.filter(h => h.id !== oldId && h.firstId === String(oldId).slice(0, 8).toLowerCase())
    .sort((a, b) => (registered.has(b.id) - registered.has(a.id)) || b.at - a.at)[0]?.id || null;
}

/// M10: the process as observed - Claude Code's list says busy, shell, idle or waiting (awaiting-action: a permission prompt or an
/// answer in the chat's window; read in the binary 2.1.329, not measured in use). «waiting» is kept apart: it is the owner's, never «ledig».
const procOf = (live, p) => (live == null ? 'unknown' : p ? (p.status === 'busy' ? 'busy' : p.status === 'waiting' ? 'waiting' : 'idle') : 'none');
/// Delta review M4 (cf1b83a): a tool call is work for up to 2 h; longer without an answer it is «muligvis hængt» - ejeren's.
export const TOOL_MAX_MS = 2 * 3600_000;
// «har kørt i 40 min» / «siden kl. 13.42» - never «kører siden for 10 t siden» (M4's language)
// #1199: every variant is one whole text (L`…`), so another language can order its words freely
const toolRuns = (tool, now, absolute, stamp) => (!tool.at ? L`værktøjskaldet ${tool.name} kører`
  : absolute ? L`værktøjskaldet ${tool.name} har kørt siden ${stamp(tool.at)}` : L`værktøjskaldet ${tool.name} har kørt i ${quiet(tool.at, now)}`);
const toolHung = (tool, tAt, now, absolute, stamp) => (absolute
  ? L`muligvis hængt (værktøjskald siden ${stamp(tool.at || tAt)}): ${tool.name} har ikke svaret, og samtalen er ikke skrevet siden ${stamp(tAt)}`
  : L`muligvis hængt (værktøjskald i ${quiet(tool.at || tAt, now)}): ${tool.name} har ikke svaret, og samtalen er ikke skrevet i ${quiet(tAt, now)}`);
const hungWhy = (tAt, now, absolute, stamp) => (absolute ? L`processen siger «arbejder», men samtalen er ikke skrevet siden ${stamp(tAt)} - hængt?`
  : L`processen siger «arbejder», men samtalen er ikke skrevet i ${quiet(tAt, now)} - hængt?`);
const selfNext = (n) => (n ? L`chatten selv · ${n} venter til turen slutter` : T('chatten selv'));

/// 8/12 (the gateway did not answer /healthz while this ran - measured on the live Remote): the computation is written ONCE, as a
/// generator that yields after every chat (and every chat the bridge does not know). chatOverview() drains it at once - the same rows
/// in the same order as before, for every caller that needs the answer now (the CLI, the panel, bridge_overview, the tests) -
/// and chatOverviewAsync() runs the SAME generator in slices (slice.js), so the gateway's own timers give the thread back between chats.
export function* chatOverviewSteps({ db, live, now = Date.now(), mtime = mtimeOf, successorOf = () => null, absolute = false, discovered = null, toolOf = toolRunningOf }) {
  // #470: absolute = the board's snapshot - «kl. 13.42» instead of «for 3 min siden», so the text does not age and the board's
  // change detection is exact (a relative clock rewrote every card once a minute). ChatGPT's bridge_overview keeps relative times.
  const stamp = (t) => { if (!t) return T('aldrig'); const d = new Date(t), today = new Date(now).toDateString() === d.toDateString();
    const hm = hmText(d, 'da-DK'); return today ? L`kl. ${hm}` : L`${d.getDate()}.${d.getMonth() + 1}. kl. ${hm}`; };
  const clockOf = (t, n, plain) => (absolute ? stamp(t) : ago(t, n, plain));
  const D = cols(db, 'deliveries'), S = cols(db, 'sessions');
  const hasApprovals = cols(db, 'approvals').size > 0;
  const beat = db.prepare("SELECT at FROM orchestration WHERE k = 'postbud'").get()?.at || null;
  const postbudWorking = !!beat && now - beat < 90_000;
  const byId = new Map((live || []).map(x => [x.sessionId, x]));
  const sessions = db.prepare('SELECT * FROM sessions').all();
  const byLabel = new Map(); for (const s of sessions) byLabel.set(s.label || s.session_id, [...(byLabel.get(s.label || s.session_id) || []), s]);
  const lifecycle = (d) => d.completed_at ? 'completed' : (d.blocked_kind === 'answer' || d.status === 'failed') ? 'blocked' : d.started_at ? 'started'
    : ['delivery', 'unreachable', 'stale'].includes(d.blocked_kind) ? 'blocked' : ['handed_over', 'confirmed', 'delivered'].includes(d.status) ? 'delivered' : 'queued';
  const moving = new Set();   // #1199: the chats whose deliveries must MOVE (was read from `next`'s Danish words)
  const oneChat = (s) => {
    const sid = s.session_id, p = byId.get(sid);
    const tAt = mtime(s.transcript);
    const pend = db.prepare(`SELECT * FROM deliveries WHERE session_id = ? AND status = 'pending' ORDER BY ${D.has('queue_key') ? `${QK}, ` : ''}id`).all(sid);   // M5: in its line's order
    // what is on its way in: handed over and not yet confirmed - or (with receipts) started in the last 2 hours and not finished
    // 6/12 (P1): one lookup per state (deliveries_session_status), the newest of the two - «A OR B ORDER BY id DESC LIMIT 1» walked
    // the chat's whole delivery history back (114x slower for a chat with 6 000 deliveries than one with 60). Same row as before.
    const open = D.has('completed_at')
      ? db.prepare("SELECT * FROM deliveries WHERE id = MAX(COALESCE((SELECT MAX(id) FROM deliveries WHERE session_id = ?1 AND status = 'handed_over'), 0), COALESCE((SELECT MAX(id) FROM deliveries WHERE session_id = ?1 AND status = 'confirmed' AND completed_at IS NULL AND blocked_at IS NULL AND started_at > ?2), 0))").get(sid, now - 2 * 3600_000)
      : db.prepare("SELECT * FROM deliveries WHERE session_id = ? AND (status = 'handed_over') ORDER BY id DESC LIMIT 1").get(sid);
    const lastWord = db.prepare('SELECT MAX(created_at) t FROM items WHERE session_id = ?').get(sid)?.t || 0;
    // a failed / stuck delivery blocks only while the chat has said nothing since
    const ts = [D.has('blocked_at') && 'blocked_at', D.has('failed_at') && 'failed_at', 'created_at'].filter(Boolean);
    const when = ts.length > 1 ? `COALESCE(${ts.join(', ')})` : ts[0];
    // delta review N1: a held old one («gammel levering») and «kan ikke nås» never age out, and the chat's own word does not decide
    // them - they stand until decided: sent again or replaced (superseded), or the chat is reached (cleared). They come first.
    const heldQ = D.has('blocked_kind') ? "status = 'pending' AND blocked_kind IN ('unreachable', 'stale')" : null;
    // 6/12 (P1): the same row as «… OR … ORDER BY (held) DESC, id DESC LIMIT 1», found by lookups instead of a walk back through the
    // chat's whole delivery history (44x): the newest held one if any, else the newest failed or blocked one since `when`.
    const failed = heldQ
      ? db.prepare(`SELECT * FROM deliveries WHERE id = COALESCE((SELECT MAX(id) FROM deliveries WHERE session_id = ?1 AND ${heldQ}), `
        + `MAX(COALESCE((SELECT MAX(id) FROM deliveries WHERE session_id = ?1 AND status = 'failed' AND ${when} > ?2), 0), `
        + `COALESCE((SELECT MAX(id) FROM deliveries WHERE session_id = ?1 AND blocked_kind IN ('delivery', 'recovery', 'unreachable', 'stale') AND ${when} > ?2), 0)))`)
        .get(sid, Math.max(lastWord, now - 24 * 3600_000))
      : db.prepare(`SELECT * FROM deliveries WHERE session_id = ? AND ((status = 'failed') AND ${when} > ?) ORDER BY id DESC LIMIT 1`).get(sid, Math.max(lastWord, now - 24 * 3600_000));
    const held = !!failed && failed.status === 'pending' && ['unreachable', 'stale'].includes(failed.blocked_kind);   // M3
    const newest = db.prepare(`SELECT id, kind, summary, body, created_at FROM items WHERE ${NEWEST_OPEN_ITEM}`).get(sid);
    const lastItem = db.prepare("SELECT id, kind, summary, created_at FROM items WHERE session_id = ? ORDER BY id DESC LIMIT 1").get(sid);
    const appr = hasApprovals ? db.prepare("SELECT id, risk, expires_at, created_at FROM approvals WHERE session_id = ? AND status = 'pending' AND expires_at > ?").get(sid, now) : null;
    const tail = String(newest?.body || newest?.summary || '').slice(-1500);
    const bell = doorbellOf(tail);
    const dot = bell.why === 'status' ? (bell.needsOwner ? (tail.includes('🔴') ? '🔴' : '🟡') : '🟢') : null;   // review #6: the doorbell's own rule
    const proc = procOf(live, p);
    const mod = S.has('mod_at') && s.mod_at && now - s.mod_at < 90_000;
    const fresh = tAt && now - tAt < 2 * 60_000, stale = tAt && now - tAt > 10 * 60_000;
    const twins = (byLabel.get(s.label || sid) || []).filter(x => x.session_id !== sid);
    const primary = !twins.length || twins.every(x => (byId.has(sid) && !byId.has(x.session_id)) || (byId.has(sid) === byId.has(x.session_id) && (s.registered_at || 0) >= (x.registered_at || 0)));
    const flags = [];
    // K2 (RC4, T9b): a prompt the chat's mod took 15+ min ago that has not gone in - said, so a held chat is never a mystery
    if (open && open.via === 'mod' && open.status === 'handed_over' && open.delivered_at && now - open.delivered_at > 15 * 60_000)
      flags.push(L`modulet har holdt levering #${open.id} i ${Math.round((now - open.delivered_at) / 60000)} min, uden at den er gået ind`);
    if (twins.length) flags.push(primary ? L`dublet: også registreret som ${twins.map(x => x.session_id.slice(0, 8)).join(', ')}` : L`gammel registrering? ${twins.map(x => x.session_id.slice(0, 8)).join(', ')} har samme navn`);
    if (!primary && pend.length) flags.push(L`${pend.length} levering(er) til en registrering, der ser gammel ud - de bør flyttes, ikke vækkes`);
    let state, reason, next, owner, hung = false, tool = null, awaiting = false;   // #470: owner = who takes the next step, set in the same branch as next (never parsed from text)
    // B9 (the board's b28d37d review): hung = true exactly where the reason says «hængt?» - so the board can name a hung agent without reading text
    const asked = newest && (newest.kind === 'question' || dot === '🟡' || dot === '🔴');
    // answered already: an instruction to it was sent AFTER its question - then it waits for that, not for the owner
    const answered = asked && [...pend, ...(open ? [open] : [])].some(d => d.created_at > newest.created_at);
    // an old question in a CLOSED chat is history, not today's work - said as a flag, not put at the top
    const oldClosed = asked && proc === 'none' && now - newest.created_at > 2 * 3600_000;
    if (answered) flags.push(L`dens spørgsmål (#${newest.id}) er besvaret af levering #${[...pend, ...(open ? [open] : [])].find(d => d.created_at > newest.created_at).id}, som endnu ikke er nået frem`);
    if (oldClosed) flags.push(L`ubesvaret spørgsmål fra ${clockOf(newest.created_at, now)} - chatten er lukket`);
    if (!primary && !pend.length && asked) flags.push(T('dens spørgsmål hører til en gammel registrering'));
    // taken over by a NEW chat that is not (yet) its registration: instructions must MOVE there, never wake this one
    const succ = proc !== 'busy' && proc !== 'idle' && proc !== 'waiting' ? successorOf(sid, new Set(sessions.map(x => x.session_id))) : null;
    const registeredSucc = succ ? sessions.find(x => x.session_id === succ) : null;
    if (succ) flags.push(registeredSucc ? L`overtaget af ${succ.slice(0, 8)} (registreret) - væk den ikke` : L`overtaget af ${succ.slice(0, 8)} (IKKE registreret i broen) - væk den ikke`);
    const superseded = !!succ || !primary;
    const needs = appr || (asked && !answered && !oldClosed && primary) || (open && open.blocked_kind === 'answer');
    if (proc === 'busy' && tAt && !stale) { owner = 'chatten'; state = 'working'; reason = L`processen arbejder, samtalen skrevet ${clockOf(tAt, now)}`; next = selfNext(pend.length); if (needs) flags.push(T('dens seneste besked ventede på ejeren')); }
    // delta review N5: quiet because a tool call runs (a long Bash, a subagent) is work, not a hang - never «hængt?» while one is open.
    // M4: up to 2 h - a call that has run longer without an answer is «muligvis hængt», ejeren's.
    // LISTE 32 (the owner 1/12 13.2x: «flere der står som venter som kører»; 1 of 8 under «Kræver» on their Mac): this rule stands
    // BEFORE the question. A chat that asked and then went on into a long tool call is working - with the same mark as one written in
    // the last 10 min (the line above). Its question is back the moment the call ends: a result written is the line above while it is
    // fresh, a busy chat with no call open falls to `needs` below, and so does one whose turn ended. A pending approval is never
    // passed by: it is the owner's own step whatever the chat does, and only `needs` gives it to them (attentionOf, the notification).
    else if (!appr && proc === 'busy' && stale && (tool = toolOf(s.transcript)) && now - (tool.at || tAt) <= TOOL_MAX_MS) { owner = 'chatten'; state = 'working'; reason = L`processen arbejder: ${toolRuns(tool, now, absolute, stamp)}, samtalen skrives, når det er færdigt`; next = selfNext(pend.length); if (needs) flags.push(T('dens seneste besked ventede på ejeren')); }
    else if (needs) { owner = 'owner'; state = 'needs'; reason = appr ? L`godkendelse ${appr.id} (${appr.risk}) venter` : cut(newest?.summary, 140); next = appr ? T('ejeren: godkend eller afvis den præcise handling') : T('ejeren: svar chatten'); }
    // M10 (uden for deltaet): Claude Code says the chat waits for an action in its window (a permission prompt, or an answer) -
    // Ejeren's, with a notification; never «åben, ledig». Read in the binary (busy, shell, idle, waiting), not measured in use
    else if (proc === 'waiting') { owner = 'owner'; state = 'needs'; awaiting = true; reason = T('chatten venter på dig i sit vindue: en tilladelse eller et svar'); next = T('ejeren: svar i chatten'); }
    // `tool` was read by the rule before `needs` (a call open for over 2 h without an answer: «muligvis hængt», ejeren's)
    else if (proc === 'busy' && stale && tool) { owner = 'owner'; state = 'blocked'; hung = true; reason = toolHung(tool, tAt, now, absolute, stamp); next = T('åbn chatten og se, hvad den laver'); }
    else if (proc === 'busy' && stale) { owner = 'owner'; state = 'blocked'; hung = true; reason = hungWhy(tAt, now, absolute, stamp); next = T('åbn chatten og se, hvad den laver'); }
    // review B11 F3: a wake that started nothing is the system's to retry while wakes are left (and a postbud works) - only the
    // last one («wake 3 of 3 … the owner writes in the chat») is the owner's; derived from the row, never from the text
    else if (failed && !(open && open.started_at) && failed.status === 'pending' && failed.blocked_kind === 'delivery' && failed.woken_at && (Number(failed.wake_count) || 0) < WAKE_CAP && postbudWorking && proc === 'idle') { owner = 'systemet'; state = 'waiting'; reason = cut(daReason(failed.blocked_reason || failed.error, failed.id), 140); next = T('postbuddet vækker den igen'); }
    // delta review M1: a delivery given back after an API error that is no limit waits out its short pause - the system's while tries
    // are left and for 5 min after the pause (the mod or the postbud takes it); derived from the row (retry_at, attempts)
    else if (failed && !held && !(open && open.started_at) && failed.status === 'pending' && failed.blocked_kind === 'delivery' && Number(failed.retry_at) && now < Number(failed.retry_at) + 5 * 60_000 && (Number(failed.attempts) || 0) < API_ERROR_TRIES) { owner = 'systemet'; state = 'waiting'; reason = cut(daReason(failed.blocked_reason || failed.error, failed.id), 140); next = now < Number(failed.retry_at) ? L`den prøves igen kl. ${hhmm(failed.retry_at)}` : T('chattens modul eller postbuddet tager den nu'); }
    // delta review M3: a held old one and «kan ikke nås» are ejeren's whatever else the chat has open (they win, as in the ORDER BY)
    else if (failed && (held || !(open && open.started_at))) { owner = 'owner'; state = 'blocked'; reason = cut(failed.blocked_reason || failed.error ? daReason(failed.blocked_reason || failed.error, failed.id) : T('en levering fejlede'), 140); next = T('afgør leveringen'); }
    else if (pend.length && superseded) { owner = 'ChatGPT'; state = 'stuck'; moving.add(sid); reason = succ ? L`${pend.length} levering(er) ligger til en session, der er overtaget af ${succ.slice(0, 8)}` : L`${pend.length} levering(er) ligger til en session, der er overtaget`; next = T('flyt leveringerne til den nye chat (ChatGPT sender dem dertil) - væk IKKE den gamle'); }
    else if (pend.length && proc !== 'unknown' && !postbudWorking && !mod && proc !== 'busy') { owner = 'owner'; state = 'stuck'; reason = proc === 'none' ? T('chatten er lukket, og postbuddet tjekker ikke køen') : T('chatten er ledig uden modul, og postbuddet tjekker ikke køen'); next = T('få postbuddet til at virke, eller åbn chatten'); }
    else if (pend.length || open) { owner = proc === 'unknown' ? '-' : 'systemet'; state = proc === 'unknown' ? 'unknown' : 'waiting'; reason = open ? (open.started_at ? L`levering #${open.id} er afleveret og startet` : L`levering #${open.id} er afleveret`) : proc === 'busy' ? L`${pend.length} venter · går ind, når turen slutter` : mod ? L`${pend.length} venter · modulet tager den` : L`${pend.length} venter · postbuddet vækker den`; next = proc === 'unknown' ? T('kan ikke se processerne') : T('ingen - den er på vej'); }
    else if (proc === 'busy') { owner = '-'; state = 'unknown'; reason = L`processen siger «arbejder», samtalen skrevet ${clockOf(tAt, now)}`; next = T('vent, eller se chatten'); }
    else if (superseded) { owner = '-'; state = 'idle'; reason = succ ? L`overtaget af ${succ.slice(0, 8)}` : T('gammel registrering - en anden session med samme navn fører projektet'); next = '-'; }
    else if (dot === '🟢') { owner = '-'; state = 'done'; reason = cut(newest?.summary, 140); next = '-'; }
    else if (proc === 'unknown') { owner = '-'; state = 'unknown'; reason = T('Claude Codes procesliste kunne ikke læses'); next = '-'; }
    else { owner = '-'; state = 'idle'; reason = proc === 'idle' ? T('åben, ledig, intet venter') : T('ingen proces, intet venter'); next = '-'; }
    const task = open || pend[0] || null;
    // panel review F3: an approval waits from when it was asked (one from the board has no item of its own - its chat's newest
    // item can be hours older); B11 M10: a chat waiting in its own window waits from its last written conversation
    const since = awaiting ? tAt : state === 'needs' ? (appr ? appr.created_at || newest?.created_at || now : newest?.created_at) : hung ? tAt : state === 'blocked' && failed ? failed.blocked_at || failed.failed_at || failed.created_at : pend[0]?.created_at || null;
    return {
      chat: s.label || sid.slice(0, 8), session: sid, agent: s.agent, supersedes: S.has('supersedes') ? s.supersedes || null : null, primary,
      state, stateLabel: T(STATES[RANK[state]][1]), reason, next, owner, hung, awaiting, flags, since: since || null,
      observed: { process: proc, kind: p?.kind || null, pid: p?.pid || null, conversationAt: tAt },
      selfReport: newest ? { dot, kind: newest.kind, item: newest.id, at: newest.created_at, summary: cut(newest.summary, 160), ask: cut(askOf(newest.body || newest.summary) || '', 160) || null } : null,
      registered: { at: s.registered_at || null, lastHook: s.last_seen || null },
      task: task ? { delivery: task.id, state: lifecycle(task), text: cut(task.instruction, 120), since: task.delivered_at || task.created_at } : null,
      pending: { count: pend.length, oldestAt: pend[0]?.created_at || null, ids: pend.map(d => d.id) },
      lastResult: lastItem ? { item: lastItem.id, at: lastItem.created_at, summary: cut(lastItem.summary, 120) } : null,
      approval: appr ? { id: appr.id, risk: appr.risk, expires: appr.expires_at, at: appr.created_at || null } : null,
    };
  };
  const chats = [];
  for (const s of sessions) { chats.push(oneChat(s)); yield; }
  // B9 (K-STATUS-13: every registered AND discovered chat is shown): given `discovered` (bridge.js discover() - the list
  // bridge_discover shows), the chats the bridge does NOT know are added: Claude Code's live list, and conversations written in
  // the last 24 h. Nothing reaches them (no queue, no doorbell), so only OBSERVED facts decide their state: ARBEJDER still needs
  // both signs (process busy AND the conversation written within 10 min); a Codex conversation's process cannot be seen and no
  // readable process list is UKENDT. Never green from a guess. A43 (R9, 29/11): ChatGPT's bridge_overview computes the QUEUE without
  // `discovered` (unchanged, and what the panel counts) and lists these chats APART (outsideBridge below, `not_registered`).
  if (discovered) {
    const known = new Set(sessions.map(s => s.session_id)), extra = new Map();
    for (const d of discovered) if (d?.sessionId && !known.has(d.sessionId) && now - (d.lastActivity || 0) < 24 * 3600_000) extra.set(d.sessionId, d);
    for (const l of live || []) if (l?.sessionId && !known.has(l.sessionId) && !extra.has(l.sessionId)) extra.set(l.sessionId, { agent: 'claude', sessionId: l.sessionId, cwd: l.cwd || null, transcript: null });
    for (const [sid, d] of extra) {
      const p = byId.get(sid), tAt = mtime(d.transcript), agent = d.agent || 'claude';
      const proc = agent !== 'claude' ? 'unknown' : procOf(live, p);
      const stale = tAt && now - tAt > 10 * 60_000;
      // its queue is read, never assumed empty: deliveries can wait for a session whose registration is gone
      const pend = db.prepare("SELECT id, created_at FROM deliveries WHERE session_id = ? AND status = 'pending' ORDER BY id").all(sid);
      let state, reason, next, owner = '-', hung = false, tool = null, awaiting = false;
      if (proc === 'busy' && tAt && !stale) { owner = 'chatten'; state = 'working'; reason = L`processen arbejder, samtalen skrevet ${clockOf(tAt, now)}`; next = T('chatten selv'); }
      else if (proc === 'waiting') { owner = 'owner'; state = 'needs'; awaiting = true; reason = T('chatten venter på dig i sit vindue: en tilladelse eller et svar'); next = T('ejeren: svar i chatten'); }   // M10
      else if (proc === 'busy' && tAt && (tool = toolOf(d.transcript)) && now - (tool.at || tAt) <= TOOL_MAX_MS) { owner = 'chatten'; state = 'working'; reason = L`processen arbejder: ${toolRuns(tool, now, absolute, stamp)}`; next = T('chatten selv'); }
      else if (proc === 'busy' && tAt && tool) { owner = 'owner'; state = 'blocked'; hung = true; reason = toolHung(tool, tAt, now, absolute, stamp); next = T('se chatten, åbn den'); }   // M4
      else if (proc === 'busy' && tAt) { owner = 'owner'; state = 'blocked'; hung = true; reason = hungWhy(tAt, now, absolute, stamp); next = T('se chatten, åbn den'); }
      else if (pend.length) { owner = 'ChatGPT'; state = 'stuck'; reason = L`${pend.length} levering(er) venter, men intet kan nå chatten`; next = T('send dem igen til den chat, der fører projektet'); }
      else if (proc === 'busy') { state = 'unknown'; reason = T('processen siger «arbejder», men samtalen kan ikke findes'); next = T('vent, eller se chatten'); }
      else if (proc === 'unknown') { state = 'unknown'; reason = agent !== 'claude' ? L`${agent}-samtale: processen kan ikke ses, samtalen skrevet ${clockOf(tAt, now)}` : T('Claude Codes procesliste kunne ikke læses'); next = '-'; }
      else { state = 'idle'; reason = proc === 'idle' ? T('åben, ledig') : T('ingen proces'); next = '-'; }
      chats.push({
        chat: p?.name || (d.cwd ? `${basename(d.cwd)} · ${sid.slice(0, 8)}` : sid.slice(0, 8)), session: sid, agent, supersedes: null, primary: true,
        // the board shows reason and next, not flags: the missing registration is said in the reason itself
        state, stateLabel: T(STATES[RANK[state]][1]), reason: L`${reason} · ikke registreret i broen`, next, owner, hung, awaiting, since: hung || awaiting ? tAt : null, flags: [T('ikke registreret i broen - en levering kan ikke nå den')],
        observed: { process: proc, kind: p?.kind || null, pid: p?.pid || null, conversationAt: tAt },
        selfReport: null, registered: null, task: null, pending: { count: pend.length, oldestAt: pend[0]?.created_at || null, ids: pend.map(x => x.id) }, lastResult: null, approval: null,
      });
      yield;
    }
  }
  chats.sort((a, b) => RANK[a.state] - RANK[b.state] || (a.pending.oldestAt || a.selfReport?.at || Infinity) - (b.pending.oldestAt || b.selfReport?.at || Infinity) || a.chat.localeCompare(b.chat));
  // the action queue, most important first: what only the owner can do, then what is stuck
  const actions = [];
  const stuckAll = chats.filter(c => c.state === 'stuck');
  const moved = chats.filter(c => c.state === 'stuck' && moving.has(c.session));
  // moving comes FIRST: a working postbud would otherwise wake the old chats beside the new ones
  for (const c of moved) actions.push({ who: T('ChatGPT + ejeren'), owner: 'ChatGPT', what: L`${c.chat}: ${c.reason} - flyt dem til den nye chat FØR postbuddet repareres`, chat: c.session });
  const wake = stuckAll.filter(c => !moved.includes(c));
  if (wake.length && !postbudWorking) {
    const last = beat ? hhmm(beat) : T('aldrig'), n = wake.reduce((k, c) => k + c.pending.count, 0);
    actions.push({ who: 'owner', owner: 'owner', what: moved.length ? L`Postbuddet tjekker ikke køen (sidst ${last}) - ${n} levering(er) til ${wake.length} chat(s) kan ikke vækkes (efter flytningen ovenfor)`
      : L`Postbuddet tjekker ikke køen (sidst ${last}) - ${n} levering(er) til ${wake.length} chat(s) kan ikke vækkes` });
  }
  for (const c of chats.filter(c => c.state === 'needs')) actions.push({ who: 'owner', owner: 'owner', what: `${c.chat}: ${c.reason}`, chat: c.session });
  for (const c of chats.filter(c => c.state === 'blocked')) actions.push({ who: 'owner', owner: 'owner', what: `${c.chat}: ${c.reason}`, chat: c.session });
  // review 8/11 #3: approved instructions waiting for a session that is no longer registered are shown, never hidden
  // R7 K1 (8/12): read NOW, not taken from the list read at the start - in slices a chat can register (and get a delivery) while the rows above are
  // built, and a delivery to a chat that is known by now must not be called «no longer registered - send it again»
  const known = new Set(db.prepare('SELECT session_id FROM sessions').all().map(s => s.session_id));
  for (const d of db.prepare("SELECT id, session_id, created_at FROM deliveries WHERE status = 'pending' ORDER BY id").all().filter(d => !known.has(d.session_id))) {
    const succ = successorOf(d.session_id, known);
    actions.unshift({ who: 'ChatGPT', owner: 'ChatGPT', what: L`levering #${d.id} venter hos ${d.session_id.slice(0, 8)}, som ikke længere er registreret - send den igen til ${succ ? succ.slice(0, 8) : T('den chat, der fører projektet')}` });
  }
  return { at: now, liveKnown: live != null, postbud: { working: postbudWorking, lastCheck: beat },
    counts: Object.fromEntries(STATES.map(([k]) => [k, chats.filter(c => c.state === k).length])), actions, chats };
}
export function chatOverview(args) { return drain(chatOverviewSteps(args)); }
/// `slice`: sliced()'s options (slice.js) - budgetMs, onSlice, stop, around.
export function chatOverviewAsync(args, slice) { return sliced(chatOverviewSteps(args), slice); }

const hhmm = (t) => (t ? hmText(t, 'da-DK') : '-');

/// B11 (masterplan v7 A3: «køen når dig - du får besked»): what in the queue needs ejeren, for the panel's notification
/// (RequestNotifier). Review B11 F3: every chat chatOverview itself names the owner as the one to act (owner 'ownen') - «KRÆVER
/// DIG» (an approval waits, or the chat's newest message asks the owner), and BLOKERET / INAKTIV MED KØ where the next step is the owner's:
/// «wake 3 of 3 … the owner writes in the chat», «kan ikke nås», a hung chat, a dead postbud, an old delivery to decide on. The
/// same source as the overview, never a list of texts; never a finished task, a working chat or one the system still retries.
/// Each entry carries the chat's name and ONE line (at most 100 characters, one line, secrets redacted) - no more chat text.
/// `key` names what needs the owner (the approval, the item, or the state with its reason's words), so the same point is announced
/// once, and a new one again.
export const ATTENTION_LINE = 100;
const words = (t) => createHash('sha256').update(String(t || '').replace(/\d+/g, '#')).digest('hex').slice(0, 12);
/// 0.5.5 (the panel simplification, question 2): `outside` = outsideBridge's answer on the same `m` (chatOverview WITH `discovered`).
/// Then an OPEN chat the bridge does not know is announced too when it needs the owner (it waits in its own window, or hangs) - only
/// the ones outsideBridge names (never the postbud's own sessions, never a closed conversation): the chats ChatGPT says «heraf N
/// kræver dig» about. Without it, as before: only what chatOverview computed (a model without `discovered` has no such chat).
export function attentionOf(m, { outside = null } = {}) {
  const apart = new Set((outside?.chats || []).map(c => c.session));
  return (m?.chats || []).filter(c => c.owner === 'owner' && (c.registered !== null || apart.has(c.session))).map(c => ({
    // delta review N5: a hang's key is the chat and the moment its conversation went quiet - not its words, which age («12 min» ->
    // «2 t») - so one hang is announced once, and a new hang (written again, then quiet again) once more
    // M10: a chat that waits in its window is its own point (the moment it went quiet), with the overview's line - not its old question
    key: c.awaiting ? `wait:${c.session}:${c.since || ''}` : c.state === 'needs' ? (c.approval ? `a:${c.approval.id}` : c.selfReport?.item ? `i:${c.selfReport.item}` : `s:${c.session}:${c.task?.delivery || ''}`) : c.hung ? `hung:${c.session}:${c.since || ''}` : `${c.state}:${c.session}:${words(c.reason)}`,
    // review B11 F7: a question's line is the question itself (askOf), not the first 100 characters of the message
    chat: cut(c.chat, 60), line: cut(c.state === 'needs' && !c.approval && !c.awaiting && c.selfReport?.ask ? c.selfReport.ask : c.reason, ATTENTION_LINE), at: c.since || c.selfReport?.at || m.at, session: c.session,
  }));
}
/// The owner 20/11 (koordinator gl-2e): the queue's lines are shown in the Danish panel and read aloud - so a receipt the bridge
/// keeps in English (for ChatGPT and the logs: bridge_delivery, waits_because) is said in Danish, everyday words, here, where the
/// overview hands it on (reason, the attention line). Every receipt form the bridge writes is listed; one not listed is never
/// shown in English - it says the delivery is stuck and where the details are.
/// #1199: the everyday words are written in Danish (the key) and said in the chosen language (i18n-en-overview.js has the English).
const daClock = (t) => String(t || '').replace(/\b(\d{1,2}):(\d{2})(?::\d{2})?\b/, '$1.$2');
const DA_STATE = { blocked: 'blokeret', withdrawn: 'trukket tilbage', missing: 'væk', expired: 'udløbet', rejected: 'afvist', dropped: 'droppet', used: 'brugt', pending: 'ikke afgjort', unknown: 'ukendt' };
const DA_WHY = [
  [/^wake not delivered/, () => T('vækkebeskeden nåede ikke frem til chatten')],
  [/^woken (\d{1,2}:\d{2}(?::\d{2})?) \(wake (\d+) of (\d+)\): .*? within (\d+) s - (no more wakes)?/, (m) => (m[5] ? L`vækket kl. ${daClock(m[1])} (vækning ${m[2]} af ${m[3]}), men chatten startede ikke inden for ${m[4]} s - ikke flere vækninger: skriv i chatten, eller åbn den`
    : L`vækket kl. ${daClock(m[1])} (vækning ${m[2]} af ${m[3]}), men chatten startede ikke inden for ${m[4]} s - den vækkes igen 5 min efter`)],
  [/^the chat is (closed|idle) and Terminal access is off/, (m) => (m[1] === 'closed' ? T('chatten er lukket, og Terminal-adgang er slået fra i panelet - Computer MCP starter intet; den går ind, når du slår adgangen til eller skriver i chatten')
    : T('chatten er ledig, og Terminal-adgang er slået fra i panelet - Computer MCP starter intet; den går ind, når du slår adgangen til eller skriver i chatten'))],
  [/^the chat is closed - the postbud continues it/, () => T('chatten er lukket - postbuddet åbner den i baggrunden inden for et minut og lukker den igen bagefter')],
  [/^the chat is idle - the postbud wakes it/, () => T('chatten er ledig - postbuddet vækker den inden for 10 sekunder')],
  [/^the chat is (closed|idle) and the postbud is not running - the gateway starts it/, (m) => (m[1] === 'closed' ? T('chatten er lukket, og postbuddet kører ikke - Computer MCP starter det inden for et minut') : T('chatten er ledig, og postbuddet kører ikke - Computer MCP starter det inden for et minut'))],
  [/^the chat is not open and the postbud is not running/, () => T('chatten er lukket, og postbuddet kører ikke - den går ind, når chatten åbnes igen, eller når postbuddet kører')],
  [/^the chat is idle and has no Computer MCP mod, and the postbud is not running/, () => T('chatten er ledig, men hverken chattens modul eller postbuddet kører - skriv i chatten, eller start postbuddet')],
  [/^its mod takes it within seconds/, () => T('chattens modul tager den om få sekunder')],
  [/^the chat is working - it enters when the current turn ends/, () => T('chatten arbejder - den går ind, når turen er slut')],
  // delta review M8: a short 429 is no usage limit - it is tried again at a time
  [/^the chat hit a short API rate limit \(429\) - it is tried again at (\d{1,2}:\d{2}(?::\d{2})?)/, (m) => L`kortvarig spærring (429), prøver igen kl. ${daClock(m[1])}`],
  [/^the chat hit its .*?usage limit - .*? at (\d{1,2}:\d{2}(?::\d{2})?)/, (m) => L`chatten har brugt sin kvote - den venter, til den nulstilles kl. ${daClock(m[1])}, og vækkes så`],
  [/^Codex chat: waits until it is not open in a window/, () => T('Codex-chat: venter, til den ikke er åben i et vindue')],
  [/^nothing started it/, () => T('intet har startet den')],
];
/// Delta review M1: Claude Code's API error names (StopFailure `error`, read in the binary 2.1.263) in everyday Danish.
const DA_ERR = { rate_limit: 'hastighedsgrænsen', overloaded: "API'et var overbelastet", authentication_failed: 'loginnet virker ikke', oauth_org_not_allowed: 'kontoen må ikke bruge organisationen',
  billing_error: 'en betalingsfejl', invalid_request: 'en ugyldig forespørgsel', model_not_found: 'modellen findes ikke', server_error: 'en fejl hos Anthropic', max_output_tokens: 'svaret blev for langt' };
// Runde 5 (mini-check M1): a limit that named no reset time (usage credits, a blocked model, a spend cap) - its own words, not «hastighedsgrænsen»
const daErr = (e) => { const k = String(e || '').trim(); return /, no reset time$/.test(k) ? T('en grænse uden nulstillingstid') : DA_ERR[k] ? T(DA_ERR[k]) : T('en ukendt fejl'); };
const daState = (k) => (DA_STATE[k] ? T(DA_STATE[k]) : k);
// «… could not be reopened (<why>)»: the bridge's reason in brackets, in everyday words
const reopenWhy = (t) => { const n = /^(\d+) tr(?:y|ies), last (\d{1,2}:\d{2}(?::\d{2})?)/.exec(t);
  return /folder .* does not exist/.test(t) ? T('dens mappe findes ikke') : /folder is not known/.test(t) ? T('dens mappe kendes ikke') : n ? L`${n[1]} forsøg, sidst kl. ${daClock(n[2])}` : T('genåbningen fejlede'); };
const DA = [
  // delta review M1: given back after an API error that is no limit - tried again after a short pause, and the third time not again.
  // Runde 5 (mini-check M1): a limit that named no reset time (usage credits, a blocked model, a spend cap) - what to do within 100 characters
  [/^handed over (\d+) times, and each turn ended on an API error \([^)]*, no reset time\) before the chat (?:answered|started on it) - not tried again/, (m) => L`grænse fra API'et uden nulstillingstid (fx usage credits): gik ind ${m[1]} gange - se fejlen i chatten, ret den, og send den igen`],
  [/^handed over (\d+) times, and each turn ended on an API error \(([^)]*)\) before the chat (answered|started on it) - not tried again/, (m) => L`fejl fra API'et (${daErr(m[2])}): gik ind ${m[1]} gange ${m[3] === 'answered' ? T('uden svar') : T('uden at chatten gik i gang')} - ${/auth|oauth|login/i.test(m[2]) ? T('log ind igen med /login i chatten, og send den så igen') : T('prøves ikke igen; send den igen, når fejlen er væk')}`],
  // runde 5 (mini-check M1): the mod's own cap (the bridge's count of give-backs, also across a restart of the chat process)
  [/^given back (\d+) times after an API error - not let in again/, (m) => L`fejl eller grænse fra API'et ${m[1]} gange, før chatten svarede - modulet lukker den ikke ind igen; se chatten, og send den igen`],
  [/^handed over(?: and entered)?, but the chat's turn ended on an API error \(([^)]*)\) before it (answered|started on it) - back in line; it is tried again at (\d{1,2}:\d{2}(?::\d{2})?)(?: \(attempt (\d+) of (\d+)\))?/, (m) => (m[2] === 'answered' ? L`turen endte på en fejl fra API'et (${daErr(m[1])}), før chatten svarede - den prøves igen kl. ${daClock(m[3])}`
    : L`turen endte på en fejl fra API'et (${daErr(m[1])}), før chatten gik i gang - den prøves igen kl. ${daClock(m[3])}`) + (m[4] ? L` (forsøg ${m[4]} af ${m[5]})` : '')],
  [/^handed over(?: and entered)?, but the chat's turn ended on an API error \(([^)]*)\) before it (answered|started on it) - back in line; it waits for the usage-limit reset at (\d{1,2}:\d{2}(?::\d{2})?)/, (m) => (m[2] === 'answered' ? L`turen ramte kvoten, før chatten svarede - den vækkes efter nulstillingen kl. ${daClock(m[3])}` : L`turen ramte kvoten, før chatten gik i gang - den vækkes efter nulstillingen kl. ${daClock(m[3])}`)],
  // delta review M7: the owner's own emergency STOP - said as such, not as a delivery that is stuck
  [/^Emergency STOP: the yes no longer holds/, () => T('du trykkede nødstop, så ja\'et gælder ikke længere - bed om et nyt, hvis den stadig skal køre')],
  [/^gammel levering, godkend eller afvis: #(\d+) was sent (\S+) (\d{1,2}:\d{2}(?::\d{2})?)/, (m) => L`gammel levering, godkend eller afvis: #${m[1]} blev sendt ${m[2]} kl. ${daClock(m[3])}, for over 6 t siden, og er ikke gået ind - den køres ikke så sent af sig selv. Godkend: send den igen. Afvis: erstat den med det, du vil i stedet`],
  [/^queued for (\d+) min: (.*)$/s, (m) => L`sat i kø for ${m[1]} min siden, men intet har startet den: ${daWhy(m[2])}`],
  [/^delivered (\d{1,2}:\d{2}(?::\d{2})?) \((.*?)\) but the chat showed no sign of starting within (\d+) min/, (m) => L`afleveret kl. ${daClock(m[1])}, men chatten har ikke vist tegn på at gå i gang inden for ${m[3]} min`],
  [/^the chat's mod took it (\d{1,2}:\d{2}(?::\d{2})?), but it has not entered for (\d+) min.*?(\(it waits in the chat's prompt queue\))?\s*- it is given back/, (m) => L`chattens modul tog den kl. ${daClock(m[1])}, men den er ikke gået ind i ${m[2]} min, og chatten viser ingen tegn på at arbejde${m[3] ? T(' (den står i chattens kø)') : ''} - den gives tilbage og afleveres på en anden måde`],
  [/^the chat's mod held it for (\d+) min and it did not enter/, (m) => L`chattens modul holdt den i ${m[1]} min, uden at den gik ind`],
  [/^it waits for delivery #(\d+), which is (\w+)/, (m) => L`den venter på levering #${m[1]}, som er ${daState(m[2])}`],
  [/^the postbud reopened (.+) at (\d{1,2}:\d{2}(?::\d{2})?), but it did not appear among the running chats/, (m) => L`postbuddet genåbnede ${m[1]} kl. ${daClock(m[2])}, men den dukkede ikke op blandt de kørende chats`],
  [/^(.+?) is closed and could not be reopened \((.*)\) - not delivered/s, (m) => L`${m[1]} er lukket og kunne ikke genåbnes (${reopenWhy(m[2])}) - ikke afleveret; åbn chatten, overtag den i en ny chat, eller træk leveringen tilbage`],
  [/^it was handed to the old session (\w+) before it stopped \((.*?)\)/, (m) => L`den blev givet til den gamle session ${m[1]}, før den stoppede (${/started on it/.test(m[2]) ? T('den var gået i gang med den') : /names delivery/.test(m[2]) ? T('samtalen nævner leveringen') : T('den kan være kørt')}) - se, hvad den gamle chat gjorde, før den gentages`],
  [/^the chat started on it, then its turn ended on an API error \((.*?)\) - (?:after the reset \((\d{1,2}:\d{2}(?::\d{2})?)\) )?/, (m) => (m[2] ? L`chatten gik i gang med den, men turen endte på en fejl fra API'et (kvoten) - efter nulstillingen kl. ${daClock(m[2])} skal den fortsættes i chatten («fortsæt»), ikke sendes igen`
    : T('chatten gik i gang med den, men turen endte på en fejl fra API\'et - skal den fortsættes i chatten («fortsæt»), ikke sendes igen'))],
  [/^approval (\S+): the hand-over did not complete/, (m) => L`godkendelsen ${m[1]} blev brugt, men overleveringen blev ikke færdig - den gentages ikke; chatten skal bede om en ny godkendelse`],
  [/^approval (\S+) is (\w+) - not handed over/, (m) => L`godkendelsen ${m[1]} er ${daState(m[2])} - ikke afleveret`],
  [/^its chat process ended before the prompt entered/, () => T('chattens proces sluttede, før prompten gik ind')],
  [/^queued in its chat, never entered before the chat process ended/, () => T('den stod i chattens kø, men gik aldrig ind, før chattens proces sluttede')],
  [/^the prompt did not enter/, () => T('prompten gik ikke ind')],
  [/^Computer MCP hand-off revoked/, () => T('overleveringen blev trukket tilbage (ny godkendelse kræves)')],
  [/^submit failed/, () => T('chattens modul kunne ikke sende prompten ind')],
  [/^Remote closed before hand-over/, () => T('Remote blev lukket før overleveringen')],
  [/^codex exited (\d+)/, (m) => L`Codex stoppede med fejlkode ${m[1]}`],
  [/^codex not installed/, () => T('Codex er ikke installeret')],
  [/^the Codex chat is open/, () => T('Codex-chatten er åben i et vindue - den kan ikke få en levering, mens den er åben')],
];
function daWhy(t) { for (const [re, f] of DA_WHY) { const m = re.exec(String(t || '')); if (m) return f(m); } return T('intet har startet den'); }
export function daReason(text, id = null) {
  const t = String(text || '').trim();
  for (const [re, f] of DA) { const m = re.exec(t); if (m) return f(m); }
  for (const [re, f] of DA_WHY) { const m = re.exec(t); if (m) return f(m); }
  return id ? L`levering #${id} sidder fast - ChatGPT kan se detaljerne` : T('leveringen sidder fast - ChatGPT kan se detaljerne');
}

/// How long it has been quiet, as a duration («26 min», «3 t») - «ikke skrevet i 26 min», never «i for 26 min siden».
function quiet(t, now = Date.now()) { const m = Math.max(0, Math.round((now - t) / 60000)); return m < 120 ? L`${m} min` : L`${Math.round(m / 60)} t`; }

/// «Chats og kø» (ejeren 20/11 ~15.1x: «… overblik over hvad der kører, hvad der er inaktivt og hvad der venter os til at fortsætte,
/// så kan du vise hvad der afventer os i toppen og aktive under …» + «sikre alt virker per køen og direkte i voice»). ONE grouping of
/// chatOverview's chats, in chatOverview's own order (B11: most urgent first) - no state of its own:
///   waiting   «Venter på dig»: every chat the overview gives to the owner (owner 'owner' - what attentionOf announces: a question,
///             a hung chat, a blocked or old delivery, a queue no postbud checks) and every approval that waits (also on a working
///             chat). Panel review F1: the tab and the voice never say «Intet venter på dig» while the overview lists the owner's tasks.
///   running   «Kører»: working, on its way (waiting), and what is stalled for someone else (ChatGPT, the system)
///   unknown   «Ukendt tilstand»: UKENDT - the overview could not decide (the process list could not be read). Never «inaktiv»
///             (review F2: B11 calls nothing anything on a guess)
///   inactive  the rest: done, idle
/// The voice (bridge_overview, queueSpeech) uses it here; the panel's half is remote-panel/Sources/QueueLogic.swift on `cli.js
/// overview --json` (panel-overview.js carries these fields). test/remote-panel-koe.mjs feeds both one queue and compares them.
export const QUEUE_RUNNING = ['blocked', 'stuck', 'working', 'waiting'];
export const QUEUE_STEP = { queued: 'sendt', delivered: 'modtaget', started: 'i gang', completed: 'færdig', blocked: 'blokeret' };
export function queueGroup(c) {
  if (c.state === 'needs' || c.approval || c.owner === 'owner') return 'waiting';
  if (QUEUE_RUNNING.includes(c.state)) return 'running';
  if (c.state === 'unknown') return 'unknown';
  return 'inactive';
}
/// The ONE line as plain text (gl-2e's review 20/11: the panel showed «**V10-15 · 🟡 venter dit valg** Alt er grønt…»): no markdown
/// - `**`, `__` and backticks go, a link keeps its text - and no leading emoji or status mark. The doorbell's bold head with its
/// doorbell mark («**X · 🟡 venter dit valg**») goes when text follows it; alone, it stays as words without the mark. Secrets redacted, one line,
/// at most `max` characters. Used for the panel's line and the voice's (queueLine), so the two are always the same.
const DOT = /[🟢🟡🔴]/u;                                    // the doorbell's status marks (bridge.js doorbellOf)
const LEAD = /^[\s\p{Extended_Pictographic}\u2600-\u27BF\uFE0F\u200D·•#>:\-–—]+/u;
export function plainLine(s, max = ATTENTION_LINE) {
  let t = redactSecrets(String(s ?? '')).replace(/\s+/g, ' ').trim().replace(/\[([^\]]+)\]\([^)\s]*\)?/g, '$1');   // also a link the summary cut in the middle
  const head = t.match(/^(\*\*|__)(.+?)\1\s*/);
  if (head && DOT.test(head[2])) t = t.length > head[0].length ? t.slice(head[0].length) : head[2].replace(/[🟢🟡🔴]/gu, '');
  t = t.replace(/\*\*|__|`/g, '').replace(LEAD, '').replace(/\s+/g, ' ').trim();
  t = redactSecrets(t);                                     // panel review F5: «AKIA**…**» is a key again once the ** are gone
  return [...t].length > max ? `${clip(t, max - 1)}…` : t;   // whole characters (integration review 21/11 F3: .slice cut an emoji in two)
}
/// The ONE line a row may carry besides the chat's name (the notification's rule, attentionOf): «Venter på dig» = the approval, the
/// chat's question (B11: askOf - the question itself), or the overview's reason (hung, blocked, old, and a chat that waits in its own
/// window); «Kører» and «Ukendt» = the reason (the overview's own words); inactive = none. Always plain text (plainLine).
/// Delta review D1: a chat that waits in its own window (B11 M10, `awaiting`) says the overview's reason («chatten venter på dig i sit
/// vindue …»), as the notification does - never its old question, which may be answered already.
export function queueLine(c, g = queueGroup(c)) {
  if (g === 'waiting') return plainLine(c.approval ? L`godkendelse ${c.approval.id} (${c.approval.risk}) venter` : c.state === 'needs' && !c.awaiting ? c.selfReport?.ask || c.reason : c.reason);
  return g === 'running' || g === 'unknown' ? plainLine(c.reason) : '';
}
/// Since when it has waited for the owner: the approval's own time, else the overview's `since` (B11), else the chat's newest item.
export const queueSince = (c) => c.approval?.at || c.since || c.selfReport?.at || null;
/// The word the voice says for a «Venter på dig» row. D1: a chat that waits in its own window is said as such, not «svar».
const KIND = { needs: 'svar', blocked: 'blokeret', stuck: 'kø står stille', unknown: 'ukendt' };
const queueKind = (c) => (c.approval ? T('godkendelse') : c.awaiting ? T('venter i sit vindue') : KIND[c.state] ? T(KIND[c.state]) : String(c.stateLabel || c.state).toLowerCase());
/// What the owner does about a «Venter på dig» row: an approval is decided in ChatGPT (bridge_next -> bridge_decide); a question is
/// answered; anything else - a chat that waits in its own window too (D1: «svar i chatten») - is the overview's own next step for the owner
/// (B11's `next`, without its «the owner: »).
export const queueAction = (c) => (c.approval ? T('godkend eller afvis den præcise handling (i ChatGPT)') : c.state === 'needs' && !c.awaiting ? T('svar chatten')
  : plainLine(String(c.next || '').replace(/^(?:ejeren|owner): /, '')));   // #1199: «owner: » is the English of «ejeren: »
/// «12 min», «2 t 5 min», «3 døgn» - the same words as QueueLogic.swift queueWaited().
export function queueWaited(since, now) {
  if (!since) return '';
  const m = Math.max(0, Math.round((now - since) / 60000));
  if (m < 1) return T('under 1 min');
  if (m < 60) return L`${m} min`;
  if (m < 48 * 60) return m % 60 ? L`${Math.floor(m / 60)} t ${m % 60} min` : L`${Math.floor(m / 60)} t`;
  return L`${Math.round(m / 1440)} døgn`;
}
/// A43 (R9, 29/11): how many of the newest conversations are read to find the chats the bridge does not know. ONE number for the
/// «Agenter» board (gateway.js) and for ChatGPT's bridge_overview (tools.js, cli.js), so the two never name different chats because
/// one of them read further back than the other.
export const DISCOVER_LIMIT = 60;
/// A43 (R9, 29/11; B9 «alle registrerede og opdagede chats er med»): the chats the bridge does NOT know, for ChatGPT's bridge_overview
/// - APART from the queue, as the panel's «Ikke i køen»: nothing reaches them, so they are never counted in «venter på dig», «kører»
/// or «inaktive» (the voice and the panel count the same queue, test/remote-panel-koe.mjs Q2). `all` is chatOverview WITH `discovered`
/// - the board's own computation - so `count` is exactly the number of cards the board marks «ikke registreret i broen».
///   chats            the OPEN ones: in Claude Code's list, with or without a pid (the panel's rule for «aktiv», and its «Ikke i køen») - by
///                    name, with the board's own observed state. `open` is their number, `waiting_for_owner` how many of them the
///                    overview gives to the owner (a chat that waits in its own window, a hung one).
///   without_process  the rest - conversations written in the last 24 h that are not in that list (a closed chat, a `codex exec` run,
///                    an open Codex chat, and every Claude chat while the list cannot be read: `process_list_known` false) -
///                    by NUMBER only. Measured on the owner's Mac 30/11: 42 of the 60 newest conversations were not registered, 34 of
///                    them `codex exec` runs; named one by one they would drown the answer (bridge_sessions lists them).
///   postbud_sessions the postbud's own background sessions in that list (R12 fund 1): the queue's machinery, not chats - the panel
///                    hides them, so they are never named here or said in the sentence; counted, so `count` stays the board's.
/// db and live: the queue and the same Claude Code list `all` was computed with - the postbud rule is postbud.js postbudOwnSession,
/// the one the panel uses, so ChatGPT and the panel never name different open chats.
export function outsideBridge(all, pick = () => true, { db, live } = {}) {
  if (!db) throw new TypeError('outsideBridge: the queue (db) is needed for the postbud rule');
  // R12 fund 2 / R19 F4: without Claude Code's process list every unregistered chat is «unknown», and `open: 0` would be a guess
  // read as «none» - an unknown list acts on nothing and says so, the same answer as a list that could not be read at all.
  if (live == null) return { known: false, why: T('Claude Codes procesliste kunne ikke læses'), count: null, open: null, waiting_for_owner: null, chats: [], without_process: null, postbud_sessions: null };
  const isPostbud = postbudOwnSession(db), byId = new Map((live || []).map(x => [x.sessionId, x]));
  const out = all.chats.filter(c => !c.registered && pick(c));
  const open = out.filter(c => ['busy', 'waiting', 'idle'].includes(c.observed.process)), rest = out.filter(c => !open.includes(c));
  const postbud = open.filter(c => byId.has(c.session) && isPostbud(byId.get(c.session)));
  const chats = open.filter(c => !postbud.includes(c));
  return { known: true, count: out.length, open: chats.length, waiting_for_owner: chats.filter(c => queueGroup(c) === 'waiting').length, chats,
    without_process: { count: rest.length, claude: rest.filter(c => c.agent === 'claude').length, codex: rest.filter(c => c.agent === 'codex').length },
    postbud_sessions: postbud.length };
}
/// The voice: one sentence to read aloud first («2 venter på dig: …; 3 kører; 9 inaktive»), the counts without names (`short`, for the
/// line outside the data fence), and the same queue in detail. Names are the chats' own labels - data, inside the fence.
/// A43: `outside` (outsideBridge's answer, or { known: false } when the conversations could not be read) adds the OPEN chats outside
/// the bridge to the END of the sentence - «; 9 åbne er ikke registreret i broen, heraf 1 kræver dig» - and to nothing else: `short`
/// and `queue` stay the queue's own. Without it, and with no open one to name, the sentence is word for word the one before.
export function queueSpeech(m, { now = m.at, outside = null } = {}) {
  const q = { waiting: [], running: [], unknown: [], inactive: [] };
  for (const c of m.chats) q[queueGroup(c)].push(c);
  const blocked = q.running.filter(c => c.state === 'blocked').length, stuck = q.running.filter(c => c.state === 'stuck').length;
  const parts = [blocked && L`${blocked} blokeret`, stuck && L`${stuck} med kø, der ikke kan starte`].filter(Boolean);
  const stalled = parts.length === 2 ? L`${parts[0]} og ${parts[1]}` : parts[0] || '';
  const wait = q.waiting.map(c => `${cut(c.chat, 40)} (${queueKind(c)}${queueSince(c) ? `, ${queueWaited(queueSince(c), now)}` : ''})`);
  // review F2: UKENDT is said as such, with why - never counted as inactive
  const unknown = !q.unknown.length ? '' : m.liveKnown === false ? L`; ${q.unknown.length} ukendt - proceslisten kunne ikke læses` : L`; ${q.unknown.length} ukendt`;
  const apart = !outside ? '' : outside.known === false ? T('; chats uden for broen kunne ikke læses')
    : outside.open ? L`; ${outside.open} åbne er ikke registreret i broen${outside.waiting_for_owner ? L`, heraf ${outside.waiting_for_owner} kræver dig` : ''}` : '';
  const sentence = L`${q.waiting.length ? L`${q.waiting.length} venter på dig: ${wait.join(', ')}` : T('Intet venter på dig')}; ${q.running.length} kører${stalled ? L`, heraf ${stalled}` : ''}${unknown}; ${q.inactive.length} inaktive${apart}.`;
  const short = L`${q.waiting.length} venter på dig · ${q.running.length} kører${q.unknown.length ? L` · ${q.unknown.length} ukendt` : ''} · ${q.inactive.length} inaktive`;
  const iso = (t) => (t ? new Date(t).toISOString() : null);
  return { sentence, short, queue: {
    waiting_for_owner: q.waiting.map(c => ({ chat: c.chat, session: c.session, state: c.stateLabel, what: queueLine(c, 'waiting'), waiting: queueWaited(queueSince(c), now) || null,
      since: iso(queueSince(c)), action: queueAction(c), ...(c.approval ? { approval: c.approval.id } : {}) })),
    running: q.running.map((c, i) => ({ nr: i + 1, chat: c.chat, session: c.session, state: c.stateLabel, step: c.task ? (QUEUE_STEP[c.task.state] ? T(QUEUE_STEP[c.task.state]) : c.task.state) : null,
      delivery: c.task?.delivery || null, since: iso(c.task?.since || c.observed?.conversationAt), line: queueLine(c, 'running'), next: c.next, owner: c.owner,
      waiting_deliveries: c.pending?.count || 0 })),
    unknown: { count: q.unknown.length, why: m.liveKnown === false ? T('Claude Codes procesliste kunne ikke læses') : null,
      chats: q.unknown.map(c => ({ chat: c.chat, session: c.session, line: queueLine(c, 'unknown') })) },
    inactive: { count: q.inactive.length, chats: q.inactive.map(c => c.chat) },
  } };
}
function ago(t, now = Date.now(), plain = false) {
  if (!t) return T('aldrig');   // `plain` (kept for the callers) once chose between two words; both said «aldrig»
  const m = Math.round((now - t) / 60000);
  return m < 1 ? T('nu') : m < 120 ? L`for ${m} min siden` : m < 48 * 60 ? L`for ${Math.round(m / 60)} t siden` : dmHmText(t, 'da-DK');
}

/// A plain, self-contained page (no network, no scripts) - for the Mac's browser now, and later a TV display page.
/// #207: the macOS permissions as the GATEWAY measured them (permissions.js) - this page's own process would measure itself.
const PERM_DA = { on: ['til', 'var(--working)'], off: ['fra', 'var(--blocked)'], 'old-build': ['givet til en ældre bygning', 'var(--blocked)'], unknown: ['ukendt', 'var(--muted)'], 'not-used': ['bruges ikke', 'var(--muted)'] };
const PERM_NAME = { accessibility: 'Tilgængelighed', screenRecording: 'Skærm- og lydoptagelse', terminal: 'Terminal-adgang (panelets kontakt)', automation: 'Automatisering / Apple Events' };
function permFix(r) {
  const pane = PERM_NAME[r.id] && T(PERM_NAME[r.id]);
  if (r.state === 'old-build') return L`Systemindstillinger › Anonymitet og sikkerhed › ${pane}: vælg «Computer MCP Remote», tryk −, derefter + og vælg /Applications/Computer MCP Remote.app. Slå fra og til er ikke nok - eller tryk «Ret» i panelets «Tilladelser».`;
  if (r.state === 'off' && r.id === 'terminal') return T('Slå den til i panelet (Touch ID), for en periode eller til du slår den fra.');
  if (r.state === 'off') return L`Systemindstillinger › Anonymitet og sikkerhed › ${pane}: slå «Computer MCP Remote» til - eller tryk «Giv adgang» i panelets «Tilladelser».${r.id === 'screenRecording' ? T(' Beder macOS om at lukke og genåbne: vælg «Senere», og tryk «Genstart panelet» i panelet, når det passer (Remote access slås fra som ved Cmd-Q).') : ''}`;
  if (r.state === 'unknown') return T('Ikke målt endnu. Gatewayen måler 20 s efter panelet starter og efter hvert fejlet skærm-/app-kald. «Test igen»: bed ChatGPT om computer_mcp_permissions med retest.');
  return '';
}
export function permissionsHtml(p, now, e) {
  if (!p) return '';
  const old = p.measuredAt && now - p.measuredAt > 15 * 60_000;
  const rows = p.rows.map(r => { const [l, c] = PERM_DA[r.state] || [r.state, 'var(--muted)']; const fix = permFix(r);
    return `<tr><td><span class="pill" style="--c:${c}">${e(PERM_DA[r.state] ? T(l) : l)}</span></td><td><b>${e(PERM_NAME[r.id] ? T(PERM_NAME[r.id]) : r.name)}</b><div class="sub">${e(r.app)}</div></td>
<td>${r.blocks.length ? `<span class="mono sub">${e(r.blocks.join(', '))}</span>` : '<span class="sub">-</span>'}</td>
<td>${fix ? e(fix) : '<span class="sub">-</span>'}${r.link && r.state !== 'on' ? `<div><a href="${e(r.link)}">${L`Åbn ${e(PERM_NAME[r.id] && T(PERM_NAME[r.id]))} i Systemindstillinger`}</a></div>` : ''}</td></tr>`; }).join('\n');
  return `<div class="tbl"><table class="perm"><thead><tr><th>${T('macOS-tilladelse')}</th><th>${T('Hvem skal have den')}</th><th>${T('Stopper uden den')}</th><th>${T('Hvad du gør')}</th></tr></thead><tbody>
${rows}</tbody></table><div class="sub" style="padding:8px 10px">${p.measuredAt ? `${L`Målt ${e(new Date(p.measuredAt).toLocaleString('da-DK'))} i panelets egen Computer MCP-proces`}${old ? ` · <b>${T('ældre end 15 min')}</b>` : ''}` : T('Ikke målt endnu')} · ${T('ingen måling = «ukendt», aldrig grøn.')}</div></div>`;
}

export function overviewHtml(m, { refresh = 0, fonts = false, perm = null } = {}) {
  const e = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const color = { needs: 'var(--needs)', blocked: 'var(--blocked)', stuck: 'var(--stuck)', working: 'var(--working)', waiting: 'var(--waiting)', unknown: 'var(--muted)', done: 'var(--done)', idle: 'var(--muted)' };
  const proc = (c) => c.observed.process === 'busy' ? T('arbejder') : c.observed.process === 'waiting' ? T('venter på dig (tilladelse eller svar)') : c.observed.process === 'idle' ? T('åben, ledig') : c.observed.process === 'none' ? T('ingen proces') : T('ukendt');
  const rows = m.chats.map(c => `<tr class="s-${c.state}">
<td><span class="pill" style="--c:${color[c.state]}">${e(c.stateLabel)}</span></td>
<td><b>${e(c.chat)}</b><div class="sub">${e(c.session.slice(0, 8))}${c.supersedes ? L` · afløser ${e(c.supersedes.slice(0, 8))}` : ''}</div>${c.flags.map(f => `<div class="flag">⚠ ${e(f)}</div>`).join('')}</td>
<td>${e(proc(c))}${c.observed.kind ? `<div class="sub">${e(c.observed.kind)}</div>` : ''}<div class="sub">${L`samtale: ${e(ago(c.observed.conversationAt, m.at))}`}</div></td>
<td>${c.selfReport ? `${e(c.selfReport.dot || (c.selfReport.kind === 'question' ? '?' : '•'))} ${e(c.selfReport.summary)}<div class="sub">${e(ago(c.selfReport.at, m.at))}</div>` : '<span class="sub">-</span>'}</td>
<td>${c.task ? `#${c.task.delivery} <i>${e(c.task.state)}</i><div class="sub">${e(c.task.text)}</div>` : '<span class="sub">-</span>'}</td>
<td>${c.pending.count ? `<b>${c.pending.count}</b><div class="sub">${L`ældste ${e(ago(c.pending.oldestAt, m.at))}`}</div>` : '<span class="sub">0</span>'}</td>
<td>${e(c.reason)}<div class="sub">→ ${e(c.next)}</div>${c.approval ? `<div class="flag">${L`godkendelse ${e(c.approval.id)} · ${e(c.approval.risk)}`}</div>` : ''}</td></tr>`).join('\n');
  const counts = STATES.filter(([k]) => m.counts[k]).map(([k, l]) => `<span class="pill" style="--c:${color[k]}">${e(T(l))} ${m.counts[k]}</span>`).join(' ');
  return `<title>${T('Chat-overblik')}</title>
<meta name="claude:viewport-fit-sides" content="cover">
${refresh ? `<meta http-equiv="refresh" content="${Number(refresh)}">` : ''}
${fonts ? '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;600&family=IBM+Plex+Mono:wght@400&display=swap">' : ''}
<style>
/* layout: summary first (state counts + action queue), then one sortable-by-urgency table; state is the only colour */
:root{--sans:"IBM Plex Sans",-apple-system,system-ui,sans-serif;--mono:"IBM Plex Mono",ui-monospace,Menlo,monospace;--bg:#fbfaf7;--fg:#1d1d1b;--muted:#77756f;--line:#e4e1da;--card:#fff;--needs:#b4530a;--blocked:#b42318;--stuck:#9a3412;--working:#15803d;--waiting:#1d4ed8;--done:#4d7c0f}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){color-scheme:dark;--bg:#161614;--fg:#ecebe7;--muted:#9a978f;--line:#33322e;--card:#1e1e1b;--needs:#f59e0b;--blocked:#f87171;--stuck:#fb923c;--working:#4ade80;--waiting:#93c5fd;--done:#a3e635}}
:root[data-theme=dark]{color-scheme:dark;--bg:#161614;--fg:#ecebe7;--muted:#9a978f;--line:#33322e;--card:#1e1e1b;--needs:#f59e0b;--blocked:#f87171;--stuck:#fb923c;--working:#4ade80;--waiting:#93c5fd;--done:#a3e635}
body{background:var(--bg);color:var(--fg);font:14px/1.45 var(--sans);margin:0}
.wrap{padding-block:20px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px));max-width:1400px;margin:0 auto;display:grid;gap:14px}
h1{font-size:20px;font-weight:600;margin:0;text-wrap:balance}.sub{color:var(--muted);font-size:12px}.flag{color:var(--stuck);font-size:12px}
.mono,td .sub:first-of-type{font-family:var(--mono)}td,th{font-variant-numeric:tabular-nums}
.counts{display:flex;flex-wrap:wrap;gap:6px}
.pill{display:inline-block;border:1px solid var(--c);color:var(--c);border-radius:999px;padding:1px 8px;font-size:12px;font-weight:600;white-space:nowrap}
.actions{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px}.actions ol{margin:6px 0 0;padding-left:20px}
.actions li{margin:4px 0}.tbl{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--card)}
table{border-collapse:collapse;width:100%;min-width:980px}table.perm{min-width:720px}th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--line)}
th{font-size:12px;color:var(--muted);font-weight:600}tr.s-idle td,tr.s-done td{opacity:.75}
details summary{cursor:pointer}a:focus-visible,summary:focus-visible{outline:2px solid var(--waiting);outline-offset:2px}
</style>
<div class="wrap">
<div><h1>${T('Chat-overblik · Computer MCP')}</h1>
<div class="sub">${L`Målt ${e(new Date(m.at).toLocaleString('da-DK'))} · kun observerede fakta: Claude Codes procesliste, samtalefilerne og køen · postbud: ${m.postbud.working ? T('tjekker køen') : `<b style="color:var(--blocked)">${T('tjekker IKKE')}</b> ${L`(sidst ${e(m.postbud.lastCheck ? hhmm(m.postbud.lastCheck) : T('aldrig'))})`}`}`}${m.liveKnown ? '' : ` · <b>${T('procesliste ukendt: ingen chat kaldes «arbejder»')}</b>`}</div>
</div>
<div class="counts">${counts}</div>
<div class="actions"><b>${T('Handlingskø, vigtigste først')}</b>${m.actions.length ? `<ol>${m.actions.map(a => `<li><b>${e(a.who)}:</b> ${e(a.what)}</li>`).join('')}</ol>` : `<div class="sub">${T('Intet venter på dig.')}</div>`}</div>
${permissionsHtml(perm, m.at, e)}
<div class="tbl"><table><thead><tr><th>${T('Status')}</th><th>${T('Chat · ansvarlig session')}</th><th>${T('Observeret')}</th><th>${T('Egen status (dørklokke)')}</th><th>${T('Nuværende opgave')}</th><th>${T('Venter')}</th><th>${T('Hvorfor · næste handling')}</th></tr></thead><tbody>
${rows}
</tbody></table></div>
<details><summary class="sub">${T('Hvad statusserne betyder')}</summary><ul>${STATES.map(([k, l, d]) => `<li><span class="pill" style="--c:${color[k]}">${e(T(l))}</span> ${e(T(d))}</li>`).join('')}</ul>
<p class="sub">${T('«Arbejder» kræver to observerede tegn. Chattens egen besked vises for sig og bliver aldrig til en observation. «Åbn chatten» sker gennem bridge_open_visible: den åbner den EKSISTERENDE chat og nægter, hvis den allerede er åben.')}</p></details>
</div>`;
}

/// #470 (with the board's #469): the agents snapshot the gateway SENDS to the whiteboard (POST /api/display/agents) - contract v1,
/// the fields of chatOverview, flat, capped (200 chats, 50 actions). Chat-written text (reason, summary, flags, what) stays data:
/// the board shows it as plain text and refuses its own AI tools on the agent boards. Nothing here decides a state - chatOverview did.
// C12 (24/11, agreed with the whiteboard chat): «owner» is the word for «the Mac's owner's turn» all the way to the board - never a
// name and never a config value (config.json ownerName is what the panel and the voice SAY, not what is sent). The board that
// reads this must know the word: its owners list has it from 77c87f0 on, and an unknown word degrades there instead of refusing.
export function agentsSnapshot(m) {
  const seen = new Set();
  const short = (sid) => { let k = String(sid).slice(0, 8); if (seen.has(k)) k = String(sid); seen.add(k); return k; };
  return {
    v: 1, at: m.at, liveKnown: m.liveKnown, postbud: { working: !!m.postbud?.working, lastCheck: m.postbud?.lastCheck || null }, counts: m.counts,
    // B9: over the board's 200 the least urgent chats are cut (chatOverview sorts by urgency) - and said so, never silently
    actions: [...(m.chats.length > 200 ? [{ owner: 'systemet', who: 'systemet', what: L`${m.chats.length - 200} chat(s) over tavlens grænse på 200 er ikke vist (de mindst presserende)` }] : []),
      ...m.actions].slice(0, 50).map(a => ({ owner: a.owner || null, who: a.who, what: a.what })),
    chats: m.chats.slice(0, 200).map(c => ({
      chat: c.chat, session8: short(c.session), agent: c.agent, state: c.state, stateLabel: c.stateLabel, reason: c.reason, next: c.next,
      // b28d37d reads flags (at most 5 x 160), process (busy | idle | none - anything else is «ukendt»: null) and hung
      owner: c.owner || '-', hung: c.hung === true, flags: (c.flags || []).map(f => cut(f, 160)).filter(Boolean).slice(0, 5),
      process: ['busy', 'idle', 'none'].includes(c.observed.process) ? c.observed.process : null, conversationAt: c.observed.conversationAt || null,
      lastHook: c.registered?.lastHook || null,
      selfReport: c.selfReport ? { dot: c.selfReport.dot || null, at: c.selfReport.at, summary: c.selfReport.summary } : null,
      task: c.task ? { delivery: c.task.delivery, state: c.task.state, since: c.task.since } : null,
      pending: { count: c.pending.count }, approval: c.approval ? { id: c.approval.id, risk: c.approval.risk, expires: c.approval.expires } : null,
    })),
  };
}
/// What counts as a CHANGE (sent at once): the states, reasons, owners, tasks, approvals and actions - not the clock fields
/// (conversationAt, lastHook, at), which move on every write and are carried by the heartbeat instead.
// ago()'s clock words inside reason/flags/what («nu», «for 3 min siden», «for 2 t siden», «10.11. 14.05») are not a change either
// (measured by remote-agents C1: a working chat's reason names when its conversation was written)
// #1199: in English the same clock words are «3 min ago», «2 h ago» and «now» (only there, so the Danish key is unchanged)
const noClock = (t) => { const s = String(t ?? '').replace(/\bfor \d+ (min|t) siden\b|\bnu\b|\d{1,2}\.\d{1,2}\.?,? \d{1,2}[.:]\d{2}/g, '~');
  return language() === 'en' ? s.replace(/\b\d+ (?:min|h) ago\b|\bnow\b/g, '~') : s; };
export function agentsKey(s) {
  return JSON.stringify([s.liveKnown, s.postbud.working, s.counts, s.actions.map(a => [a.owner, a.who, noClock(a.what)]),
    s.chats.map(c => [c.session8, c.state, noClock(c.reason), c.next, c.owner, c.hung, (c.flags || []).map(noClock), c.process, c.selfReport?.dot, c.selfReport?.at, c.task, c.pending.count, c.approval])]);
}

/// fetch's cause codes for a connection closed under a send (measured 20/11, Node 22.22.1 / undici 6.23.0): ECONNRESET (closed
/// before the request came), UND_ERR_SOCKET «other side closed» (closed as it came); EPIPE is the same close met on the write
const SOCKET_CLOSED = ['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'];
/// #470: one send step - snapshot, compare, POST, log. `model` returns a chatOverview; the caller decides WHEN (the gateway's
/// 30-s timer). Sends on a change at once, and at least every `beatMs` as a heartbeat. The whiteboard service not running = no
/// send and no error (the board shows its own age). A refusal (400/401/…) or no answer is logged with its reason - once per new
/// reason in the activity log, every time in status (T-L: never a silent catch). Returns what happened, for tests.
/// 25/11 (release review R4): a whiteboard from before the word «owner» knows the Mac's owner by a NAME, and its parser refuses
/// the WHOLE snapshot when one chat waits for the owner («… owner must be one of …», 400) - at every round, for as long as the
/// chat waits. It is said once, in plain words, and the same snapshot is not sent again: the answer would be the same.
/// 25/11 (re-read R5 5-A, 5-B): «not again» had no end. A board that is replaced by a newer one (and restarted, with no agents
/// data) got nothing until some chat changed - on a quiet Mac, hours. The refused snapshot is tried again after
/// `refusedRetryMs` (10 min: six posts an hour, not 120). And only a board whose OWN list lacks the word is called older: one
/// that knows «owner» and refuses something else in the same words is reported with its words.
const BOARD_BEFORE_OWNER_WORD = /\bowner must be one of\b/, BOARD_KNOWS_OWNER = /\bone of\b.*\bowner\b/;
export function agentsSender({ whiteboard, status, model, beatMs = 60_000, now = () => Date.now(), refusedRetryMs = 10 * 60_000 }) {
  let last = { key: null, at: 0, failing: '', warned: '', refused: null, refusedAt: 0 }, busy = false;
  const step = async () => {
    try { whiteboard.svc(); } catch { return { sent: false, why: 'no service' }; }   // board down: no model, no `claude agents`, no POST
    let snap;
    // 30/11: the gateway's model awaits its list (bridge.js freshClaudeSessions) - a plain model still works
    try {
      const m = await model();
      if (m === undefined) return { sent: false, why: 'stopped' };   // R7 K7: the sliced model returns nothing when the gateway is stopping - not an error to log at every shutdown
      snap = agentsSnapshot(m);
    } catch (e) { status.error('agents', `snapshot: ${e.message}`); return { sent: false, why: `snapshot: ${e.message}` }; }
    const key = agentsKey(snap);
    if (key === last.key && now() - last.at < beatMs) return { sent: false, why: 'unchanged' };
    // the snapshot an older whiteboard refused for the word «owner» (below): still refused, and the panel's list keeps saying why
    if (key === last.refused && now() - last.refusedAt < refusedRetryMs) { status.error('agents', last.failing); return { sent: false, why: last.failing }; }
    let why = '', retried = '', refused = null;
    try {
      let r;
      try { r = await whiteboard.raw('/api/display/agents', snap); }
      catch (e) {
        // FUND 20/11 («fetch failed» at a healthy board): a keep-alive connection the board closed just as this send reused
        // it - its 5+1-s idle close came while a sync step here (`claude agents`) held the event loop. ONE more try, on a
        // fresh connection; never on an answer, a timeout or a refused port, and never a third (remote-agents-retry.mjs)
        if (!SOCKET_CLOSED.includes(e?.cause?.code)) throw e;
        retried = e.cause.code;
        r = await whiteboard.raw('/api/display/agents', snap);
      }
      if (r.status === 200) {
        // the first try's code, once per retry: the live log names what happened (the snapshot was sent, so no error)
        if (retried) status.activity({ tool: 'agents', outcome: 'ok', detail: `agents snapshot sent on the second try (the first met ${retried}: a connection the whiteboard had closed)` });
        if (last.failing) status.activity({ tool: 'agents', outcome: 'ok', detail: `agents on the whiteboard again (${snap.chats.length} chats)` });
        else if (key !== last.key && r.json?.changed) status.activity({ tool: 'agents', outcome: 'ok', detail: `agents on the whiteboard: ${r.json.changed} card(s) changed` });
        // B9 (the board's e9bc794): a state word the board did not know is shown grey as unknown and named back - loud here too (T-L)
        // ...and an owner word it did not know (77c87f0 unknownOwners: a board whose own list holds a name): the card shows no owner
        const warn = [Array.isArray(r.json?.unknownStates) && r.json.unknownStates.length ? `the whiteboard did not know the state(s) ${r.json.unknownStates.join(', ').slice(0, 120)} - shown grey as unknown` : '',
          Array.isArray(r.json?.unknownOwners) && r.json.unknownOwners.length ? `the whiteboard did not know the owner word(s) ${r.json.unknownOwners.join(', ').slice(0, 120)} - its cards show no owner for them` : ''].filter(Boolean).join(' · ');
        if (warn) status.error('agents', warn);
        if (warn && warn !== last.warned) status.activity({ tool: 'agents', outcome: 'error', detail: warn });
        const change = key !== last.key;
        last = { key, at: now(), failing: '', warned: warn, refused: null, refusedAt: 0 };
        return { sent: true, change, status: 200, chats: snap.chats.length, ...(retried ? { retried } : {}) };
      }
      if (r.status === 400 && BOARD_BEFORE_OWNER_WORD.test(String(r.json?.why || '')) && !BOARD_KNOWS_OWNER.test(String(r.json?.why || ''))) {
        refused = key;
        why = 'the installed whiteboard is older than this Remote: it does not know the word «owner» for the Mac\'s owner, so the agents\' cards are not updated while a chat waits for the owner. A newer whiteboard takes the word.';
      } else why = `the whiteboard refused the agents snapshot: ${r.status} ${r.json?.error || ''} ${r.json?.why || ''}`.replace(/\s+/g, ' ').trim();
    } catch (e) { why = `the whiteboard service did not answer the agents snapshot: ${e.message}${e?.cause?.code ? ` (${e.cause.code})` : ''}`; }
    status.error('agents', why);
    if (why !== last.failing) status.activity({ tool: 'agents', outcome: 'error', detail: why.slice(0, 200) });
    last = { ...last, failing: why, refused, refusedAt: refused ? now() : 0 };
    return { sent: false, why };
  };
  // B9-data: ONE send at a time - a board that hangs (up to raw()'s 15-s timeout) never stacks sends behind it - and the step
  // never rejects: it runs from the gateway's timer, where an unhandled rejection would take the gateway down.
  return async () => {
    if (busy) return { sent: false, why: 'busy' };
    busy = true;
    try { return await step(); }
    catch (e) {
      const why = `agents send step: ${e.message}`;
      try { status.error('agents', why); } catch { /* the status file itself failed - the gateway's own error path reports that */ }
      return { sent: false, why };
    } finally { busy = false; }
  };
}
