// Computer MCP Remote - the bridge between ChatGPT and existing Claude Code / Codex chats.
//
// One local queue (bridge.sqlite next to the gateway's state, 0600). Nothing is ever deleted: items and
// deliveries only change status, so the history stays. The flow (the owner 7/11):
//   1. a registered chat finishes or asks          -> its hook puts ONE item in the queue (deduplicated)
//   2. ChatGPT takes the next item and reads that chat's conversation
//   3. The owner and ChatGPT agree; the owner approves ChatGPT's send (ChatGPT asks before every bridge_send)
//   4. the instruction is delivered into THE SAME chat by its own hook (Claude Code: Stop / UserPromptSubmit
//      hook feedback; Codex: `codex exec resume <id>`), the delivery is confirmed, the item is closed
//   5. the chat works on and its hook adds a new item when it is done again.
// #791 (K-KOE-14): at most ONE open item per chat - its newest status replaces the older ones (an approval request waits for
// its decision), a turn with the same status is no new item, and an item ChatGPT took and answered leaves the queue.
// Only registered chats take part. Nothing here wakes ChatGPT: the queue waits until it is asked.

import { DatabaseSync } from 'node:sqlite';
import { readdirSync, statSync, lstatSync, openSync, readSync, closeSync, chmodSync, existsSync, readFileSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { DIR, ensureDir, redactSecrets, remoteHold, remoteState, remoteStopEpoch, readJSON, clip, clipEnd, loadConfig } from './state.js';
import { carriesApproval, unwrapHandover, unquotedLines as unquoted, SENDER_NAMES } from './handover.js';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { lockRevocation, revoke } from './revocation.js';
import { drain, hmText, hmsText } from './slice.js';   // one clock formatter per shape, not one per row (8/12)

export const AGENTS = ['claude', 'codex'];
const now = () => Date.now();
// K2 (DIAGNOSE-722 RC2/RC4): a wake must be answered (the chat's prompt hook takes the delivery) within 60 s, and a delivery gets
// at most 3 wakes; a mod's hand-over that has not entered after 15 min, while the chat's conversation is quiet for 10 min, is wedged
export const WAKE_ANSWER_MS = 60_000, WAKE_CAP = 3, MOD_HOLD_MS = 15 * 60_000, MOD_QUIET_MS = 10 * 60_000;
// RC3 step 6 (decided 20/11): a background reopen never runs an instruction older than this - it is held for the owner's decision
export const STALE_MS = 6 * 3600_000;
// 9/12: the open items are read in pages of this size by lineOfSteps, so a sliced reader hands the thread back between them (800 open items in one statement were 35-43 ms)
export const LINE_PAGE = 200;
/// 6/12 (P1): a chat's newest open or taken item in one lookup per status (items_session_status). The form it replaces,
/// «status IN ('open', 'taken') ORDER BY id DESC LIMIT 1», walked the chat's whole history back when nothing was open (most chats):
/// 40 ms per round for 150 chats on a warm queue, seconds under memory pressure. ?1 is the chat's session_id; no row when none.
export const NEWEST_OPEN_ITEM = "id = MAX(COALESCE((SELECT MAX(id) FROM items WHERE session_id = ?1 AND status = 'open'), 0), COALESCE((SELECT MAX(id) FROM items WHERE session_id = ?1 AND status = 'taken'), 0))";
/// R19 F8 (0.5.5): how long the view at the end of an answer (Bridge#peek) waits for the queue's write lock - not the connection's 5 s
export const PEEK_WAIT_MS = 250;
/// 8/12: how long a TIMER's step waits for the queue's write lock (Bridge#quick) - not the connection's 5 s, which the gateway's one
/// thread would sit through whenever a hook holds the lock across an fsync. A round that meets it is skipped and tried at the next tick.
export const TIMER_WAIT_MS = 250;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/// K1 round 2: the ONE name rule for a postbud, shared by K1 and version C so each sees the other's postbuds:
/// computer-mcp-postbud (before K1), computer-mcp-postbud-<base36 time> (K1), computer-mcp-postbud-<session UUID> (C, --session-id).
// C review H (D11): K1's <base36 time> is 6-12 characters (Date.now().toString(36) is 8), and Claude may show a name in another
// case - so {6,12} and case-insensitive here and in isPostbudName (postbud.js). K1's own names (8 lowercase) still match.
export const POSTBUD_NAME = /^computer-mcp-postbud(?:-(?:[0-9a-z]{6,12}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}))?$/i;
/// K1: the postbud test clock. Only in a test run (CMCP_REMOTE_TEST=1) CMCP_TEST_POSTBUD_SCALE shortens the postbud windows of
/// the gateway and of the CLI it starts (the CLI gets the gateway's environment) by that factor; 1 everywhere else.
export const postbudScale = () => process.env.CMCP_REMOTE_TEST === '1' && Number(process.env.CMCP_TEST_POSTBUD_SCALE) > 0 ? Number(process.env.CMCP_TEST_POSTBUD_SCALE) : 1;

// "Må jeg ...", "kan du ...", "skal vi ..." without a question mark is still a question to ejeren (review 8/11 #3)
const questionLike = (text) => /\?\s*$/.test(text) || /\b(skal jeg|må jeg|kan jeg|skal vi|må vi|kan du|vil du|should I|may I|can I|do you want|vil du have|which (one|option))\b/i.test(text.slice(-600));
// The postbud's and the bridge's own canned answers («Levering #N er allerede modtaget.», «Ingen ny instruktion.», ...): a wake
// that found nothing to do. Never a doorbell, and never "what the chat answered" to a delivery.
// #1199 D1: the hook asks for them in English by default (i18n-en-bro.js) - both languages are canned, old Danish ones included.
// The header only the bridge writes (bridge-hook.js label), with ANY owner name and in any case (24/11: the name is config.json
// ownerName, so the old «APPROVAL from the owner via ChatGPT - bridge record» is one of its forms)
export const APPROVAL_HEADER = /APPROVAL from [^\n]{1,80}? via ChatGPT\W{0,5}bridge record/i;   // review u18: any dash/colon/space before «bridge record»
export const CANNED = /^\s*[«"]?(Levering #\d+ er allerede modtaget|Ingen ny instruktion|Venter på levering #\d+|Levering #\d+ udføres ikke|KLAR|OK|Delivery #\d+ already received|No new instruction|Waiting for delivery #\d+|Delivery #\d+ will not be carried out|READY)\.?[»"]?\s*$/i;
const DOTS = /🟢|🟡|🔴/;
/// #128 criterion 2: safety, data loss and deadlines come first - in the queue's order and as "urgent" in the event.
export const URGENT = /\b(sikkerhed|sikkerhedshul|security|datatab|data loss|mister data|tab af data|læk|lækket|leak|breach|gdpr|kompromitter\w*|prod (er )?nede|prod down|nedbrud|outage|frist|deadline|udløber|expires|i dag kl\.?|inden kl\.?|haster|urgent|kritisk|critical)\b/i;
export const urgentOf = (text) => URGENT.test(String(text || '').slice(0, 1500)) || URGENT.test(String(text || '').slice(-2500));
/// #128 criterion 6: a repeated doorbell - the same chat saying the same thing again (only clock times differ) - does not ring
/// twice; any other difference (a new number, a new fact, 🟡 -> 🔴) rings.
const sameNews = (t) => String(t || '').toLowerCase().replace(/\b\d{4}-\d{2}-\d{2}t[\d:.]+z?\b/g, 'T').replace(/\b(kl\.?\s*)?\d{1,2}[.:]\d{2}([.:]\d{2})?\b/g, 'T').replace(/\s+/g, ' ').trim();
/// The line the queue shows for a message (a long status message: its start and its closing anchor).
const summaryOf = (t, why) => clip((t.length > 220 && why === 'status' ? `${clip(t, 100)} … ${clipEnd(t, 110)}` : t).replace(/\s+/g, ' '), 220);   // whole characters (review 20/11 fund 1)
/// #791 (K-KOE-14.2): the same status as before - the same summary AND the same ending (the last 600 characters, where the
/// closing anchor and a question stand; the summary of a long message without a dot shows only its start), clock times ignored.
const sameStatus = (a, b, whyB) => sameNews(summaryOf(a, doorbellOf(a).why)) === sameNews(summaryOf(b, whyB)) && sameNews(a.slice(-600)) === sameNews(b.slice(-600));
/// #791 D4 (delta review of 06dc8ef): an URGENT word (safety, data loss, prod down, a deadline) that the new message has more often
/// than the old one - counted over the WHOLE text, because a long report can carry its news in the middle, where urgentOf
/// (start and end) does not look. «Same status» never hides it.
const urgentCount = (t) => { const m = new Map(); for (const x of String(t || '').matchAll(new RegExp(URGENT.source, 'gi'))) { const k = x[0].toLowerCase().replace(/\s+/g, ' '); m.set(k, (m.get(k) || 0) + 1); } return m; };
const urgentNews = (before, after) => { const was = urgentCount(before); for (const [k, n] of urgentCount(after)) if (n > (was.get(k) || 0)) return true; return false; };
/// #791 D2: the unanswered questions an item carries, written at the start of its summary - «[spørgsmål #90 er ubesvaret] …» or
/// «[spørgsmål #74, #90 er ubesvarede] …». Written at the very start (G4); read anywhere in the summary (rows from before G4 can
/// have an approval note in front of it). Runde F (G1): only a VIEW - the numbers themselves are derived (Bridge#unanswered).
/// Runde E (measured 14/11, K4 + D2 red on 5679104): BOTH forms - «ubesvarede?» read only «ubesvared(e)», never the singular
/// «ubesvaret», so a question carried ONCE was dropped by the next turn (lost from the queue, §J «0 tabte spørgsmål»).
/// Runde H (H2, review REVIEW-K1-delta-e44f451): the head has an upper limit. Measured on the live queue 15/11: up to 25
/// unanswered questions on one chat and 9 chats over 10, so an uncapped head grew to ~250 characters and bridge_take printed
/// every carried question with its own summary (~10 KB in one answer). The head names the NEWEST CARRY_CAP numbers, newest
/// first, and then «, +N» for the rest. Nothing is hidden by the cap: the numbers themselves are derived from the chat's own
/// items (unanswered), so the ones past the cap still count as unanswered, are still named (as numbers) where the item is put
/// to the person, and are still carried onto the chat's next item.
export const CARRY_CAP = 12;
const CARRY = /\[spørgsmål (#\d+(?:, #\d+)*)(?:, \+\d+)? er ubesvare(?:t|de)\] ?/;
export const carriedOf = (summary) => (CARRY.exec(String(summary || ''))?.[1].match(/\d+/g) || []).map(Number);
/// An item's own line, without the head of questions it carries (bridge_questions lists those as one entry per chat).
export const ownSummary = (summary) => String(summary || '').replace(CARRY, '');
/// Does a message itself ask the owner something (🟡/🔴, a question, stuck, an approval request)? The same rule enqueue sets `kind` by -
/// judged on the message, so a question an item only CARRIES never counts as the item's own (D1).
export const asksOwner = (t) => !!doorbellOf(t).needsOwner || questionLike(String(t || ''));
/// An item that left the queue by the queue rule only (Bridge#unanswered): replaced by a newer turn, or handled by a delivery.
const LEFT_BY_QUEUE_RULE = "(q.close_reason LIKE 'erstattet af #%' OR q.close_reason LIKE 'håndteret: levering #%')";
/// The queue's rule for an instruction `d` that answers a question `q` (Bridge#unanswered; D3, Runde J/K/L): it reached the chat
/// (handed over, confirmed or - older rows - delivered), it was MADE after the question, and it is free or tied to the question's
/// item or a newer one. ONE copy: unanswered and reachedSince both read it (0.5.3 review 5, #1664).
const ANSWERS_Q = "d.status IN ('handed_over', 'confirmed', 'delivered') AND d.created_at > q.created_at AND (d.item_id IS NULL OR d.item_id >= q.id)";
/// 0.5.4: the queue's rule for an instruction `d` that is the owner's ANSWER to the open item `i` and has no outcome yet - made after the
/// item, free or tied to it or a newer one, and in the life Bridge#lifecycle calls «queued», «delivered» or «started»: waiting, handed
/// over, or confirmed by the mod and being worked on (R19 F1: the mod confirms a free instruction at the start of the chat's turn, and
/// nothing closes the item then - with only pending/handed_over the item the owner had just answered came back as `next` in the very
/// answer of bridge_send). Not when it has an outcome: completed, answered («answer» or answered_at), blocked («recovery», or before
/// it started «delivery» / «unreachable» / «stale» - the marks blockersSince and the overview read), failed or withdrawn (status failed /
/// superseded). And never longer than STALE_MS after it was made (R19 F2: a Codex delivery `claim` did not hand over, a hook hand-over
/// whose chat died, a chat unregistered afterwards - none of them gets a mark, and the item would be hidden for good): the queue's own
/// 6-hour rule, the `?` bound in answeredOnItsWay. So the item is back the moment its answer has an outcome, and at the latest after 6 h.
const ON_ITS_WAY = "d.status IN ('pending', 'handed_over', 'confirmed', 'delivered') AND d.completed_at IS NULL AND d.answered_at IS NULL"
  + " AND COALESCE(d.blocked_kind, '') NOT IN ('answer', 'recovery') AND (d.started_at IS NOT NULL OR COALESCE(d.blocked_kind, '') NOT IN ('delivery', 'unreachable', 'stale'))"
  + ' AND d.created_at > i.created_at AND d.created_at > ? AND (d.item_id IS NULL OR d.item_id >= i.id)';
/// 9/12: the read-only form of answeredOnItsWay's statement (a request that has run out does not hold its item - see Bridge#lineOf). Parameters, in order:
/// the clock for the requests' expiry, STALE_MS back from now, and - with `tail` = ' AND i.id = ?' - the one item it narrows the question to. One text
/// for both askers (all open items at once; one item of the line at a time, Bridge#queueOrderSteps), so they cannot come to differ.
const onItsWayReadSql = (taken, tail = '') => `SELECT i.id FROM items i WHERE i.status IN (${taken ? "'open', 'taken'" : "'open'"})
      AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.item_id = i.id AND a.status = 'pending' AND a.expires_at >= ?)
      AND EXISTS (SELECT 1 FROM deliveries d WHERE d.session_id = i.session_id AND ${ON_ITS_WAY})${tail}`;
/// Shortened from the middle: its start and its closing anchor both stay (D12).
const clipMid = (s, n) => (s.length <= n ? s : `${clip(s, Math.ceil(n / 2) - 1)}…${clipEnd(s, Math.floor(n / 2) - 1)}`);
// A chat that needs help or lacks something to go on, said in words (no dot, no question mark) - review 8/11 #3
// 24/11 (#1199): «venter på <name>» counts for the owner's name from config.json ownerName; «ejeren» and the generic words always do
const OWNER_WORD = (() => { try { const n = loadConfig().ownerName; return n ? '|' + n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : ''; } catch { return ''; } })();
const STUCK = new RegExp(String.raw`\b(jeg er (blokeret|stoppet|gået i stå)|blokeret af|kan ikke komme videre|kommer ikke videre|mangler (adgang|information|oplysninger|et svar|din beslutning|dit valg|en beslutning|godkendelse)|venter på (dig|dit|din|ejeren${OWNER_WORD})|i'?m (blocked|stuck)|cannot (continue|proceed)|can'?t (continue|proceed)|need(s)? (your|a) (decision|approval|answer|input)|waiting (for|on) (you|your|the owner)|prompt is too long|api error|rate limit|usage limit)\b`, 'i');
/// The doorbell (8/11, the owner's #113: "the queue is a doorbell, not a logbook"). A chat rings when - and only when - its
/// assigned task is finished, it needs help, or it lacks information or a decision to go on:
///   - a status dot (🟢 done · 🟡 waits for a choice · 🔴 stopped) at the start or the END of the message - where the house's
///     closing anchor stands, in any form (bold, heading, plain, "Status: **🔴 ...**");
///   - a request for approval of one exact action (a cmcp-approval block);
///   - a question to ejeren, with or without the question mark ("Må jeg ...");
///   - words that say it is stuck or lacks something ("jeg er blokeret", "mangler adgang", "kan ikke komme videre", an API error).
/// Anything else - a step it can go on from, a canned reply to a wake - is history: kept, readable, never ringing.
/// A missed doorbell hides a decision, a false one is only noise: when in doubt, it rings.
/// Judged on the WHOLE message, before it is cut for storage (review 8/11 #1: the anchor is at the end).
export function doorbellOf(text) {
  const t = String(text || '');
  if (!t.trim()) return { ring: false, why: 'empty' };
  if (/```cmcp-approval/.test(t)) return { ring: true, why: 'approval', needsOwner: true };
  if (CANNED.test(t)) return { ring: false, why: 'canned reply to a wake' };
  const head = t.slice(0, 800), tail = t.slice(-2500);
  if (DOTS.test(head) || DOTS.test(tail)) {
    const where = (DOTS.test(tail) ? tail : head);
    const last = [...where.matchAll(/🟢|🟡|🔴/g)].map(m => m[0]);
    const needs = /🟡|🔴/.test(where.split('\n').filter(l => DOTS.test(l)).slice(-3).join('\n')) || last.includes('🔴');
    return { ring: true, why: 'status', needsOwner: needs };
  }
  if (/```cmcp-approval/.test(t)) return { ring: true, why: 'approval', needsOwner: true };
  if (questionLike(t)) return { ring: true, why: 'question', needsOwner: true };
  if (STUCK.test(tail)) return { ring: true, why: 'stuck', needsOwner: true };
  return { ring: false, why: 'a step without a status (no 🟢/🟡/🔴, no question, not stuck)' };
}
/// Review B11 F7: the one line of a message that says what the chat asks the owner - for the notification (and the overview). The
/// LAST sentence that ends with «?» (the closing anchor is at the end), else the last line with 🟡/🔴, else the last sentence that
/// asks in words («skal jeg …», «må jeg …») or says it is stuck or lacks something; null if none (the caller then takes the start).
/// Code blocks (an approval's JSON) and markdown marks are left out.
/// Delta review of cf1b83a (gl-2e, the panel's Q3): a question is the question ITSELF - never chat text before it, also not in the same
/// sentence («X er grøn - se rapporten, og skal jeg sende det videre?» -> «Skal jeg sende det videre?»). It starts at the first part of
/// the sentence (after «,», «;», «:» or a dash) that opens a question - a question word, or a verb before its subject («skal jeg», «er
/// det», «should I») - and a leading «og»/«men»/«and» goes. A sentence where no part opens one is kept whole («Er A, B og C klar?»).
const Q_OPEN = /^(?:(?:og|men|eller|så|samt|and|but|or|so)\s+)?(?=(?:hvad|hvem|hvilk\w*|hvor\w*|hvordan|hvornår|hvorfor|what|which|who|when|where|why|how)\b|(?:skal|må|kan|vil|har|er|bør|skulle|ville|kunne|burde|gør|får|mener|synes|tror|ønsker|should|shall|may|can|could|would|will|do|does|did|is|are|was|have|has)\s+(?:jeg|vi|du|i|det|den|der|de|man|han|hun|we|you|it|this|that|they|there)\b)/i;
export function questionPart(sentence) {
  const s = String(sentence || '');
  const starts = [0, ...[...s.matchAll(/[,;:]\s+|\s+[-–—]\s+/g)].map(m => m.index + m[0].length)];
  for (const p of starts) {
    const m = Q_OPEN.exec(s.slice(p));
    if (m) { const q = s.slice(p + m[0].length); return q.charAt(0).toUpperCase() + q.slice(1); }
  }
  return s;
}
/// Panel review D2 (22bd893, runde 5): a key the chat wrote with markup inside it («AKIA**…**», «ghp_**…**», «AKIA[…](url)», «AKIA|…»)
/// is no known credential shape until the markup goes - and askOf turned the marks into spaces before anything redacted, so «AKIA
/// ABCD…» reached the notification, the overview and ChatGPT. Redacted on the raw text, then again without the marks that can split a
/// key (a link's text, **, __, a backtick; then a lone *, _ or | at a word); when that reveals a key, the text without them is the text.
export function redactMarked(text) {
  let t = redactSecrets(String(text ?? ''));
  const plain = t.replace(/\[([^\]\n]+)\]\([^)\s]*\)?/g, '$1').replace(/\*\*|__|`/g, '');
  if (redactSecrets(plain) !== plain) t = redactSecrets(plain);
  const tight = t.replace(/(?<=\w)[*_|]+|[*_|]+(?=\w)/g, '');
  if (redactSecrets(tight) !== tight) t = redactSecrets(tight);
  return t;
}
export function askOf(text) {
  const t = redactMarked(String(text || '').replace(/```[\s\S]*?```/g, ' '));   // panel review D2: before any mark becomes a space
  const lines = t.split('\n').map(l => l.replace(/[*_#>`|]+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const sentences = lines.join(' \n ').split(/(?<=[.!?])\s+|\s\n\s/).map(x => x.trim()).filter(x => x.length >= 6);
  const done = (s) => (s == null ? null : redactSecrets(s));                    // ...and once more at the end
  const q = sentences.filter(x => /\?$/.test(x)).pop();
  if (q) return done(questionPart(q));
  const dot = lines.filter(l => /🟡|🔴/.test(l)).pop();
  if (dot) return done(dot);
  const w = sentences.filter(x => questionLike(x) || STUCK.test(x)).pop();
  return w ? done(questionLike(w) ? questionPart(w) : w) : null;
}
/// The Claude Code chats that are open on this Mac, from Claude Code's own scripting interface (8/11):
/// [{ pid, sessionId, name, kind, status }] - or null when it cannot be read (callers then fail closed).
const BIN_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local', 'bin'), '/usr/bin', '/bin'];
// 30/11: `at` is when the read that gave `v` STARTED - a list cannot show anything that happened after its read began
let liveCache = { at: 0, v: null };
const agentsBin = () => {
  const dirs = [...(process.env.PATH || '').split(':').filter(p => p.startsWith('/')), ...BIN_DIRS];   // review #10: absolute entries only
  // the same Claude Code that stops a background session also lists them (CMCP_CLAUDE_BIN, as in resolveClaude)
  const pinned = process.env.CMCP_CLAUDE_BIN && existsSync(process.env.CMCP_CLAUDE_BIN) ? process.env.CMCP_CLAUDE_BIN : null;
  return pinned || dirs.map(d => join(d, 'claude')).find(f => existsSync(f)) || null;
};
/// 30/11 (measured live, pid 79342, load ~62, swap 8.4 of 9.2 GB): one `claude agents --json` took 24.6 s. The gateway read it
/// SYNCHRONOUSLY (15-s timeout) from its timers, so its event loop stood still 15 s at a time, round after round: /healthz and
/// /mcp answered nothing, the public address gave 502 and the panel said «starting» (1344 of 1760 samples in
/// SyncProcessRunner::Spawn). In the long-running gateway (serve() calls startAgentsReader) the list is read by ONE
/// asynchronous process at a time (single flight, 60-s timeout), on a timer and when a reader asks; every reader gets the
/// newest list it accepts, or null - never a process that holds the loop. Short-lived processes (cli.js commands,
/// bridge-hook.js) keep the synchronous read below: nothing waits on them - except `bridge takeover`, which DECIDES on the list: it
/// reads once, asynchronously, with readClaudeSessionsNow() (below), and may wait as long as the gateway's reader does.
let agents = null;                 // the gateway's asynchronous reader, else null (the synchronous read)
let agentsRun = null;              // the ONE read in flight: { startedAt, promise, child }
const CALL_SLACK_MS = 5000;        // R18 3b: a read that began this shortly before a call is the call's list
const testMs = (name, dflt) => (process.env.CMCP_REMOTE_TEST === '1' && Number(process.env[name]) >= 50 ? Number(process.env[name]) : dflt);
function readAgents() {
  if (agentsRun) return agentsRun.promise;
  const run = { startedAt: Date.now() }, bin = agentsBin();
  run.promise = new Promise(resolve => {
    if (!bin) return resolve(null);
    let out = '', done = false, child = null, timer = null;
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v); };
    try { child = run.child = spawn(bin, ['agents', '--json'], { cwd: tmpdir(), stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return finish(null); }
    // a read that hangs is unknown, and its process goes (it is ours)
    timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } finish(null); }, agents ? agents.timeoutMs : testMs('CMCP_AGENTS_TIMEOUT_MS', 60_000));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => { out += d; if (out.length > 32 << 20) { try { child.kill('SIGKILL'); } catch { /* gone */ } finish(null); } });
    child.on('error', () => finish(null));
    child.on('close', (code) => { let v = null; if (code === 0) { try { v = JSON.parse(out); } catch { v = null; } } finish(Array.isArray(v) ? v : null); });
  }).then(v => {
    if (run.startedAt >= liveCache.at) liveCache = { at: run.startedAt, v };   // a failed read is «unknown now», as before
    if (agentsRun === run) agentsRun = null;
    return v;
  });
  agentsRun = run;
  return run.promise;
}
/// The gateway's reader (serve(), once): a list from a read started within `freshMs` (30 s) is what «fresh» accepts; a read is
/// started every `intervalMs` (15 s) when no reader asked for one, and on demand. CMCP_AGENTS_FRESH_MS / _REFRESH_MS / _TIMEOUT_MS
/// change them in a test run only.
export function startAgentsReader() {
  if (agents) return agents;
  agents = { freshMs: testMs('CMCP_AGENTS_FRESH_MS', 30_000), intervalMs: testMs('CMCP_AGENTS_REFRESH_MS', 15_000), timeoutMs: testMs('CMCP_AGENTS_TIMEOUT_MS', 60_000) };
  agents.timer = setInterval(() => { if (Date.now() - liveCache.at >= agents.intervalMs) void readAgents(); }, Math.min(agents.intervalMs, 5000));
  agents.timer.unref?.();
  void readAgents();
  return agents;
}
/// R18 2a (measured: a read still running when the gateway exited went on with ppid 1, and a hung one for good): at the gateway's
/// exit the reader's timer goes and a read in flight is killed - it is this process's own child
export function stopAgentsReader() {
  if (!agents) return;
  clearInterval(agents.timer);
  try { agentsRun?.child?.kill('SIGKILL'); } catch { /* gone */ }
}
// #470: maxAgeMs lets a slow reader (the agents snapshot, every 30 s) reuse the list the lifecycle sweep fetched in the last
// 15 s instead of starting `claude agents` again (measured 10/11: ~1 s and ~150 MB per start)
// 30/11: in the gateway (startAgentsReader) this never starts a process of its own and never waits: it asks the reader for a
// newer list (fresh, or one older than maxAgeMs) and returns the list it has - when that list's read started within
// max(maxAgeMs, 30 s) for a fresh call 30 s, and not before `since` - else null: not known, and every caller fails closed.
export function liveClaudeSessions({ fresh = false, maxAgeMs = 5000, since = 0 } = {}) {
  if (agents) {
    const age = Date.now() - liveCache.at, want = fresh ? 0 : maxAgeMs;
    if (age >= Math.max(want, 1000) || liveCache.at < since) void readAgents();   // a list read under 1 s ago is new enough to ask for
    return liveCache.at >= since && age <= Math.max(want, agents.freshMs) ? liveCache.v : null;
  }
  if (!fresh && Date.now() - liveCache.at < maxAgeMs && liveCache.at >= since) return liveCache.v;
  const at = Date.now();
  let v = null;
  try {
    const bin = agentsBin();
    if (bin) v = JSON.parse(execFileSync(bin, ['agents', '--json'], { cwd: tmpdir(), encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] }));
    if (!Array.isArray(v)) v = null;
  } catch { v = null; }
  liveCache = { at, v };
  return v;
}
/// 2/12 (0.5.5): ONE asynchronous read of the list, started by this call - never a cached list, never one from before the call -
/// with the gateway reader's 60-s timeout, its process killed at the deadline, null when it fails or hangs (the caller fails
/// closed). For a short-lived process that has no gateway reader and must DECIDE on the list: `bridge takeover` used the 15-s
/// synchronous read, and with the Mac loaded one read took 19 s (measured 1 December, load 72-106: 18.96 s), so it said «cannot see
/// which chats are running» every time. The global 15-s read stays for bridge-hook.js: a hook must not hold Claude Code for a minute.
export function readClaudeSessionsNow() { return readAgents(); }
/// 30/11: in the gateway, await a fresh list so the synchronous helpers that follow answer from it; elsewhere nothing (they
/// read it themselves, as before)
export async function primeClaudeSessions(opts) { if (agents) await freshClaudeSessions(opts); }
/// 30/11: the list for a tool call or a decision. In the gateway: from a read that STARTED at or after `since` - a stop, a launch
/// or a reopen passes since: now, a list read after it. Without `since`, from a read started within `maxAgeMs` (default 5 s):
/// a read already running when the call came is the call's list, never waited out and then read again (R18 3b: with 9-s reads
/// that gave «not known» after 15 s, where the old synchronous read answered in 9 s). It waits for the reader (never the event
/// loop) at most `waitMs`, then null (not known: callers fail closed); a read from before the call that failed is no answer, so
/// one read started after the call is waited for in the time left. A list it returns that is over 1 s old asks for a newer
/// read, so a caller that looks again soon gets one. Elsewhere it is the synchronous read, exactly as before.
export async function freshClaudeSessions({ since, maxAgeMs, waitMs = 15_000 } = {}) {
  if (!agents) return liveClaudeSessions(maxAgeMs == null ? { fresh: true } : { maxAgeMs });
  const called = Date.now(), end = called + waitMs;
  const upTo = async (from) => {
    while (liveCache.at < from) {
      const left = end - Date.now();
      if (left <= 0) return false;
      let timer;
      await Promise.race([readAgents(), new Promise(r => { timer = setTimeout(r, left); })]);
      clearTimeout(timer);
    }
    return true;
  };
  if (!await upTo(since ?? called - (maxAgeMs ?? CALL_SLACK_MS))) return null;
  if (liveCache.v === null && since == null && liveCache.at < called && !await upTo(called)) return null;
  if (Date.now() - liveCache.at >= 1000) void readAgents();
  return liveCache.v;
}
/// 2/12 (0.5.5): for a caller that answered before its list was read (bridge_send's receipt, tools.js): `then(list)` runs once,
/// when a read started at or after `since` has answered with a list - within two reads at the reader's timeout, else never (a
/// list that stays unknown decides nothing). Only in the gateway: elsewhere the caller's synchronous read was its answer, and
/// nothing is read again.
export function whenClaudeSessions(since, then) {
  if (agents) freshClaudeSessions({ since, waitMs: 2 * agents.timeoutMs }).then(list => { if (list) then(list); }).catch(() => { /* the gateway's own rounds decide */ });
}
/// The newest Claude Code on this Mac (8/11: the IDE updated 2.1.318 -> 2.1.319 and removed the old folder, and a fixed
/// path broke the postbud's reopening of closed chats). CMCP_CLAUDE_BIN wins; then the newest extension in the IDEs; then PATH.
export function resolveClaude() {
  if (process.env.CMCP_CLAUDE_BIN && existsSync(process.env.CMCP_CLAUDE_BIN)) return process.env.CMCP_CLAUDE_BIN;
  const ver = (s) => (s.match(/claude-code-(\d+)\.(\d+)\.(\d+)/) || [0, 0, 0, 0]).slice(1).map(Number);
  const found = [];
  // review 8/11 #10: the Agent360 IDE's own Claude Code first (the one its chats run on), then VS Code, then Cursor - newest within each
  ['.agent360-ide', '.vscode', '.cursor'].forEach((d, rank) => {
    const root = join(homedir(), d, 'extensions');
    let names = []; try { names = readdirSync(root); } catch { return; }
    for (const n of names) if (/^anthropic\.claude-code-\d+\.\d+\.\d+/.test(n)) { const f = join(root, n, 'resources', 'native-binary', 'claude'); if (existsSync(f)) found.push({ f, v: ver(n), rank }); }
  });
  found.sort((a, b) => a.rank - b.rank || b.v[0] - a.v[0] || b.v[1] - a.v[1] || b.v[2] - a.v[2]);
  if (found.length) return found[0].f;
  // review 8/11 #10: only absolute PATH entries - a relative one ('.', 'bin') would resolve against whatever folder we run in
  for (const d of [...(process.env.PATH || '').split(':').filter(p => p.startsWith('/')), ...BIN_DIRS]) { const f = join(d, 'claude'); if (existsSync(f)) return f; }
  return null;
}
/// Which processes hold this file open (an open Codex chat holds its rollout file, measured 8/11) - other than us.
export function heldOpenBy(file) {
  if (!file || !existsSync(file)) return [];
  try { return execFileSync('/usr/sbin/lsof', ['-t', '--', file], { encoding: 'utf8', timeout: 10_000 }).split('\n').map(Number).filter(p => p && p !== process.pid); }
  catch { return []; }                                      // lsof exits 1 when nobody holds it
}
const pidAlive = (pid) => { try { process.kill(Number(pid), 0); return true; } catch { return false; } };
/// Does the chat's transcript contain this delivery? The label every delivery carries names it: "delivery #N".
/// The folder a conversation ran in (its first recorded cwd) - read-only, the first 64 KB.
export function cwdOfTranscript(transcript) {
  if (!transcript || !existsSync(transcript)) return null;
  for (const l of headLines(transcript)) { try { const o = JSON.parse(l); if (o.cwd) return o.cwd; } catch { /* partial */ } }
  return null;
}
/// K2 (RC5, DIAGNOSE-722 T10): did delivery #N ENTER the chat? Only where Claude Code records what the model was given counts:
/// a `user` record with the label as its own text (the mod's prompt, a typed prompt), or a hook's additionalContext attachment
/// (the Stop / UserPromptSubmit hand-over). A `queue-operation` line is a prompt waiting in Claude Code's queue - #578
/// was enqueued 12/11 01:48 and never dequeued, and the old «any line names it» rule called it started and confirmed it.
/// The label is the bridge's own («Computer MCP bridge, delivery #N» + «,» or «)»), so a tool's output that mentions a number
/// is not an entry either.
const LABEL = (id) => new RegExp(`Computer MCP bridge, delivery #${Number(id)}[,)]`);
const userText = (o) => { const c = o?.message?.content; return typeof c === 'string' ? c : Array.isArray(c) ? c.filter(x => x?.type === 'text').map(x => x.text).join('\n') : ''; };
/// #20: the hand-over quotes every line of an instruction («> »), so a label inside a quoted line is the instruction's own text
/// (it may name any delivery it likes) - only an unquoted line is the bridge's header and counts as that delivery's entry.
export function transcriptHas(transcript, id) {
  if (!transcript || !existsSync(transcript)) return false;
  const re = LABEL(id);
  return tailLines(transcript, 4 * 1024 * 1024).some(l => {
    if (!re.test(l)) return false;                            // cheap first: most lines never name it
    let o; try { o = JSON.parse(l); } catch { return false; }
    if (o?.type === 'user' && !o.isMeta) return re.test(unquoted(userText(o)));
    const a = o?.type === 'attachment' ? o.attachment : null;
    return a?.type === 'hook_additional_context' && re.test(unquoted(Array.isArray(a.content) ? a.content.join('\n') : String(a.content || '')));
  });
}
/// The same label only in Claude Code's prompt queue (enqueued, never entered): "queued in the chat, never entered".
export function transcriptQueued(transcript, id) {
  if (!transcript || !existsSync(transcript) || transcriptHas(transcript, id)) return false;
  const re = LABEL(id);
  return tailLines(transcript, 4 * 1024 * 1024).some(l => { if (!re.test(l)) return false; try { const o = JSON.parse(l); if (o?.type !== 'queue-operation' || o.operation !== 'enqueue') return false; const c = typeof o.content === 'string' ? o.content : Array.isArray(o.content) ? userText({ message: { content: o.content } }) : null; return c === null || re.test(unquoted(c)); } catch { return false; } });
}
/// K2 (RC3 step 4): the folder a closed chat is reopened in - where it was registered (project_cwd), else where its conversation
/// began (its first recorded cwd), and only last the folder its newest hook reported.
export const homeOf = (s) => (s ? s.project_cwd || cwdOfTranscript(s.transcript) || s.cwd || null : null);
/// K2 (RC2 step 3): the reset of a usage limit in a chat's own last message - «You've hit your 5-hour limit · resets 11:10pm»,
/// «You've hit your weekly limit · resets 6am» (measured 11-12/11, the postbuds a4cf09b1 / fdda7c5b). Local time; the next such
/// time after the message (`at`), and a time up to 10 min before it counts as just passed (not tomorrow). A date in the text
/// («Nov 24», «24 Nov») is used. No readable time: an hour from `at`. -> { until, what, known } or null (not a limit message).
const LIMIT = /\b(?:you['’]?ve|you have)\s+(?:hit|reached)\s+your\s+([\w -]{0,24}?)\s*(?:usage\s+)?limit\b[^\n]{0,40}?\bresets?\s+([^\n]{1,60})/i;
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function limitResetOf(text, at = Date.now()) {
  const m = LIMIT.exec(String(text || '').slice(-2000));
  if (!m) return null;
  const what = m[1].trim() || 'usage', s = m[2].replace(/\(.*$/, '').trim();
  const md = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i.exec(s) || /\b(\d{1,2})\.?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.exec(s);
  const rest = md ? s.replace(md[0], ' ') : s;
  const tm = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i.exec(rest) || /\b(\d{1,2})[:.](\d{2})\b/.exec(rest);
  if (!tm) return { until: at + 3600_000, what, known: false };
  let h = Number(tm[1]); const min = Number(tm[2] || 0), ap = (tm[3] || '').toLowerCase();
  if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return { until: at + 3600_000, what, known: false };
  const d = new Date(at);
  if (md) {
    const mon = MON.indexOf((/^\d/.test(md[1]) ? md[2] : md[1]).slice(0, 3).toLowerCase()), day = Number(/^\d/.test(md[1]) ? md[1] : md[2]);
    d.setMonth(mon, day);
    if (d.getTime() < at - 60 * 86400_000) d.setFullYear(d.getFullYear() + 1);
  }
  d.setHours(h, min, 0, 0);
  // the first such time from 10 min before the message on (from yesterday's date: «11:59pm» read at 00:01 is just passed)
  if (!md) { d.setDate(d.getDate() - 1); while (d.getTime() < at - 10 * 60_000) d.setDate(d.getDate() + 1); }
  return { until: d.getTime(), what, known: true };
}
/// Delta review N2: Claude Code's OWN limit message is the whole message, one line - measured 20/11 in 400 conversations (381
/// such messages, 18 forms): «You've hit your 5-hour limit · resets 11:10pm (Europe/Copenhagen)», «… weekly limit · resets Nov 24
/// at 6pm (…)», «… session limit · resets 3:30am (Asia/Makassar)», «… review limit · resets … (…). Switch to another model to
/// continue.» A chat's own message that QUOTES it (a 🟡 question about the limit) is not one: a Stop is a limit stop only when this
/// holds for its whole last message.
/// Delta review M6 (cf1b83a): after the time and its zone only the measured tail («. Switch to another model to continue.») - a chat's
/// one-line message that starts with the text and goes on («… (Europe/Copenhagen). Skal jeg vente?») is the chat's own words (a lone
/// closing period is allowed). The reset part holds no «?», «!» or sentence break. A curly apostrophe («You’ve») is read too
/// (unmeasured whether Claude Code writes it).
const LIMIT_WHOLE = /^You['’]?ve hit your [\w -]{0,24}?\s*(?:usage\s+)?limit\s*[·•-]\s*resets (?:(?!\.\s)[^\n()?!]){1,40}?\s*(?:\([^()\n]{1,40}\))?(?:\s*\.\s*Switch to another model to continue\.?|\s*\.)?\s*$/i;
export const isLimitMessage = (text) => { const t = String(text || '').trim(); return t.length <= 240 && LIMIT_WHOLE.test(t); };
/// A short rate limit (429, N8) or a usage limit with its reset time.
export const isShortLimit = (lim) => /429/.test(String(lim?.what || ''));
/// How a chat's limit is named to ChatGPT: «its 5-hour usage limit», or (N8, M8) «a short API rate limit (429)».
export const limitName = (lim) => (isShortLimit(lim) ? 'a short API rate limit (429)' : `its ${lim?.what || 'usage'} usage limit`);
/// Delta review M8: when it goes on, said to ChatGPT. A usage limit waits for its reset (the chat is woken a minute after it); a short
/// 429 is no reset of anything - it is tried again at that time (limitedNow lets it through 60 s after `until`).
const hm = (t) => hmText(t, 'en-GB');
export const limitWhen = (lim) => (isShortLimit(lim) ? `it is tried again at ${hm(Number(lim.until) + 60_000)} (not before)` : `it waits for the usage-limit reset at ${hm(lim.until)} and is woken one minute after it (not before)`);
/// Delta review M1: the pause after an API error that is no limit, before the delivery is tried again, and how many tries it gets.
export const API_ERROR_PAUSE_MS = 2 * 60_000, API_ERROR_TRIES = 3;
/// Runde 5 (mini-check M1, 9e976bf): a limit is a wait that counts no try ONLY when its reset was READ and lies ahead - a usage limit
/// with its reset time, a 429 with retry-after (`known`). Claude Code also calls errors `rate_limit` that never pass by themselves
/// («Usage credits required for 1M context», out of usage credits, model_blocked, a monthly spend cap - read in 2.1.263/2.1.329):
/// N8's 5-min guess (`known: false`) and a reset already passed count as a try like any other API error, and the third ends it.
export const limitWaits = (lim, at = Date.now()) => !!(lim && lim.known === true && Number(lim.until) > at);
/// Delta review M5: a delivery's place in its chat's line (SQL) - a copy sent with `replaces` keeps the replaced one's place.
export const QK = 'COALESCE(queue_key, id)';

export class Bridge {
  constructor(dir = DIR) {
    ensureDir();
    this.dir = dir;
    const path = join(dir, 'bridge.sqlite');
    this.db = new DatabaseSync(path);
    // 23/11 staging (panel-quit «database is locked»): busy_timeout FIRST - journal_mode=WAL needs the lock, and without a
    // timeout set yet a gateway that opens while another process holds it failed at once instead of waiting
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS sessions (session_id TEXT PRIMARY KEY, agent TEXT NOT NULL, label TEXT, cwd TEXT, transcript TEXT,
        registered_at INTEGER, last_seen INTEGER, state TEXT DEFAULT 'idle', wait_minutes INTEGER DEFAULT 20);
      CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT, session_id TEXT, kind TEXT, summary TEXT, body TEXT,
        cwd TEXT, turn_key TEXT UNIQUE, status TEXT DEFAULT 'open', created_at INTEGER, taken_at INTEGER, closed_at INTEGER, close_reason TEXT);
      CREATE TABLE IF NOT EXISTS deliveries (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER, agent TEXT, session_id TEXT, instruction TEXT,
        status TEXT DEFAULT 'pending', via TEXT, created_at INTEGER, delivered_at INTEGER, error TEXT);`);
    // 8/11: a delivery is 'handed_over' when the chat's hook gives it to the chat, and 'confirmed' only when
    // that chat demonstrably went on (its next hook event). Older rows say 'delivered'.
    for (const col of ['confirmed_at INTEGER', 'claimed_by INTEGER', 'attempts INTEGER DEFAULT 0', 'woken_at INTEGER']) { try { this.db.exec(`ALTER TABLE deliveries ADD COLUMN ${col}`); } catch { /* exists */ } }
    // 8/11: queue orchestration - ChatGPT presents one item at a time, the owner decides, ChatGPT acts. The mode (active /
    // paused) and every decision (the audit log) live here, so they survive restarts.
    for (const col of ['presentation_id TEXT', 'presented_at INTEGER', 'order_key INTEGER']) { try { this.db.exec(`ALTER TABLE items ADD COLUMN ${col}`); } catch { /* exists */ } }
    this.db.exec(`CREATE TABLE IF NOT EXISTS orchestration (k TEXT PRIMARY KEY, v TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS decisions (id INTEGER PRIMARY KEY AUTOINCREMENT, presentation_id TEXT UNIQUE, item_id INTEGER, session_id TEXT,
        decision TEXT, instruction TEXT, instruction_sha TEXT, delivery_id INTEGER, note TEXT, at INTEGER)`);
    // 8/11: every chat ChatGPT asks to create, by its request id: so a retry re-checks THAT chat, never opens a second.
    this.db.exec(`CREATE TABLE IF NOT EXISTS starts (request_id TEXT PRIMARY KEY, agent TEXT, project TEXT, cwd TEXT, fingerprint TEXT,
      session_id TEXT, status TEXT, detail TEXT, created_at INTEGER, updated_at INTEGER)`);
    // 8/11: the Computer MCP mod in a chat beats here (mod_at, mod_pid = that chat's Claude Code process).
    for (const col of ['mod_at INTEGER', 'mod_pid INTEGER', 'resumed_at INTEGER']) { try { this.db.exec(`ALTER TABLE sessions ADD COLUMN ${col}`); } catch { /* exists */ } }
    // 8/11 (#83): approvals - ONE exact action an agent asked to do, bound to its session, item, a hash of the action, a risk
    // level and an expiry; decided at most once (by the owner, through ChatGPT, with their own words), used at most once.
    this.db.exec(`CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, item_id INTEGER, session_id TEXT, action TEXT, action_sha TEXT, risk TEXT,
      why TEXT, status TEXT DEFAULT 'pending', created_at INTEGER, expires_at INTEGER, decided_at INTEGER, decided_by TEXT, words TEXT,
      delivery_id INTEGER, used_at INTEGER)`);
    try { this.db.exec('ALTER TABLE deliveries ADD COLUMN approval_id TEXT'); } catch { /* exists */ }
    // 8/11 (#113, the doorbell): a chat taken over in a NEW session names the session it replaces (supersedes), so an event or an
    // old item can be followed to the chat that carries the project now; opening_at/opening_by is ONE claim on (re)opening a
    // closed chat - the postbud's background resume and a visible reopen never both start a process (review 8/11 #5);
    // failed_at says when a delivery failed (a blocker is reported by when it FAILED, not when it was made - review #2).
    for (const col of ['supersedes TEXT', 'opening_at INTEGER', 'opening_by TEXT']) { try { this.db.exec(`ALTER TABLE sessions ADD COLUMN ${col}`); } catch { /* exists */ } }
    try { this.db.exec('ALTER TABLE deliveries ADD COLUMN failed_at INTEGER'); } catch { /* exists */ }
    // 8/11 (#127): the life of an instruction, each step with its receipt - queued (created_at) -> delivered (delivered_at, via)
    // -> started (started_at + evidence: the chat's own next hook event) -> completed (completed_at + the chat's outcome) or
    // blocked (blocked_at + reason; blocked_kind 'delivery' = it could not be delivered / did not start / waits with nothing to
    // start it, 'answer' = the chat answered that it needs the owner).
    let fresh = false;
    for (const col of ['depends_on INTEGER', 'moved_from TEXT', 'started_at INTEGER', 'started_evidence TEXT', 'completed_at INTEGER', 'answered_at INTEGER', 'outcome_item INTEGER', 'outcome_text TEXT', 'blocked_at INTEGER', 'blocked_reason TEXT', 'blocked_kind TEXT']) { try { this.db.exec(`ALTER TABLE deliveries ADD COLUMN ${col}`); if (col.startsWith('started_at')) fresh = true; } catch { /* exists */ } }
    // security review 8/11 #5: once, when the receipts arrive in an existing queue - instructions confirmed before then count as
    // started (the old proof), so the first sweep after a deploy reports no false blockers
    if (fresh) this.db.prepare("UPDATE deliveries SET started_at = COALESCE(confirmed_at, delivered_at), started_evidence = 'confirmed before receipts existed' WHERE started_at IS NULL AND status IN ('confirmed', 'delivered')").run();
    // 9/11 (Atlas D2/D3, #322): a task from the whiteboard, sent to one chat - the approval names its task, and each delivery of a
    // task is followed back to the board's card (what the card has accepted: main-line rank, last state, its time).
    try { this.db.exec('ALTER TABLE approvals ADD COLUMN task_id TEXT'); } catch { /* exists */ }
    this.db.exec(`CREATE TABLE IF NOT EXISTS task_links (delivery_id INTEGER PRIMARY KEY, task_id TEXT, task_hash TEXT, approval_id TEXT,
      sent_state TEXT, sent_rank INTEGER DEFAULT -1, sent_at INTEGER, attempts INTEGER DEFAULT 0, last_error TEXT, next_at INTEGER DEFAULT 0,
      created_at INTEGER, done_at INTEGER, done_reason TEXT)`);
    try { this.db.exec('ALTER TABLE task_links ADD COLUMN first_fail_at INTEGER'); } catch { /* exists */ }   // review of 14cff1d #3: give up 24 h after the FIRST failure
    try { this.db.exec('ALTER TABLE deliveries ADD COLUMN claim_epoch INTEGER'); } catch { /* exists */ }
    this.db.exec('CREATE TABLE IF NOT EXISTS owned_background (session_id TEXT PRIMARY KEY, record TEXT NOT NULL)');
    // B11 / K2 (DIAGNOSE-722 RC2-RC3): how many wakes a delivery got (at most 3 unanswered); the folder the chat was registered
    // in (never overwritten - a reopen runs there); a usage-limit stop and its reset; each failed reopen with its reason
    try { this.db.exec('ALTER TABLE deliveries ADD COLUMN wake_count INTEGER DEFAULT 0'); } catch { /* exists */ }
    // review B11 F2: the moment the chat's mod let the prompt in (mod-enter) - from then on no drop or late copy gives it back
    try { this.db.exec('ALTER TABLE deliveries ADD COLUMN entered_at INTEGER'); } catch { /* exists */ }
    // delta review N4: a mod delivery that entered a turn which ended on an API error before the chat answered, given back
    // (returnUnstarted) - the mod's own «already entered» mark for it is lifted at its next hand-over, once (modEnter clears it)
    try { this.db.exec('ALTER TABLE deliveries ADD COLUMN returned_at INTEGER'); } catch { /* exists */ }
    // delta review M1 (cf1b83a): a delivery given back after a turn that ended on an API error that is no limit waits until
    // retry_at (a short pause) - counted in `attempts`, at most 3, then failed for the owner. M5: queue_key is the place in its chat's
    // line - a copy sent with `replaces` (the owner's «Godkend») takes the place of the one it replaces, before the later ones
    for (const col of ['retry_at INTEGER', 'queue_key INTEGER']) { try { this.db.exec(`ALTER TABLE deliveries ADD COLUMN ${col}`); } catch { /* exists */ } }
    // Runde 5 (mini-check M1): how often a mod delivery was given back after it entered (returnUnstarted) - the mod's cap reads
    // THIS count, so a restarted chat process (an IDE reload) never starts its own count over
    try { this.db.exec('ALTER TABLE deliveries ADD COLUMN mod_returns INTEGER DEFAULT 0'); } catch { /* exists */ }
    // 0.5.1: when an instruction that was handed over came back to the queue (returnUnstarted). attempts does not say it: a
    // limit whose reset was read counts no attempt. withdraw() reads this, so one that went in is never withdrawn as never sent.
    try { this.db.exec('ALTER TABLE deliveries ADD COLUMN given_back_at INTEGER'); } catch { /* exists */ }
    // 0.5.1 (26/11): which platform SENT it - the kind its connection's registration says (tools.js clientOf), never a name it gave
    // itself. NULL = written before this column, or by the Mac itself: read as ChatGPT, as every hand-over said until now.
    // review 26/11: a row from before this column keeps NULL, and handover.js senderOf reads a stored NULL as «another platform» -
    // on 26/11 some waiting ones were Grok Bot's. Every new row has a sender (send's default, and every tool passes its own).
    try { this.db.exec('ALTER TABLE deliveries ADD COLUMN sent_by TEXT'); } catch { /* exists */ }
    for (const col of ['project_cwd TEXT', 'limited_until INTEGER', 'limit_what TEXT', 'resume_attempts INTEGER DEFAULT 0', 'resume_failed_at INTEGER', 'resume_first_failed_at INTEGER', 'resume_error TEXT']) { try { this.db.exec(`ALTER TABLE sessions ADD COLUMN ${col}`); } catch { /* exists */ } }
    // 4/12 (the owner: «den kan ikke engang forbinde»): the chat overview (attention every 10 s, the board, bridge_overview) asks
    // its questions PER chat by session_id; without an index each one read the whole table. Measured on the running gateway
    // 18.53-19.16: /healthz did not answer within 20 s, also on 127.0.0.1, and its main thread was 100 % in those reads (44 MB
    // queue, ~100 chats). A queue of that size: one overview 20-23 s. Built once, at the first open after the update.
    // Review of 94f3020..5c9a167, F1: building them needs the write lock. Another process holding it past busy_timeout (5 s) made
    // this constructor throw («database is locked», measured 5.7 s): the gateway did not start, and a hook ended without a word.
    // Now the queue opens without them, and the next open builds them (IF NOT EXISTS: a no-op once they are there).
    try {
      // 6/12 (P1, the freeze that stayed after 4/12): the three above find a chat's rows, but a question that also asks for a status or
      // a newest time still walked ALL of that chat's rows - every 10 s, for every chat (attention, the board, bridge_overview). A chat with
      // 20 000 closed items: MAX(created_at) 705x slower than one with 200, «pending» 41x. These five make those questions lookups (id last: MAX(id) is read off the index).
      this.db.exec(`CREATE INDEX IF NOT EXISTS items_session ON items(session_id, id);
        CREATE INDEX IF NOT EXISTS deliveries_session ON deliveries(session_id, id);
        CREATE INDEX IF NOT EXISTS approvals_session ON approvals(session_id, status);
        CREATE INDEX IF NOT EXISTS items_session_status ON items(session_id, status, id);
        CREATE INDEX IF NOT EXISTS items_session_created ON items(session_id, created_at);
        CREATE INDEX IF NOT EXISTS deliveries_session_status ON deliveries(session_id, status, id);
        CREATE INDEX IF NOT EXISTS deliveries_session_blocked ON deliveries(session_id, blocked_kind, id);
        CREATE INDEX IF NOT EXISTS deliveries_in_flight ON deliveries(session_id, status, completed_at, blocked_at, id)`);
      // 8/12 (the freeze of the live Remote, ANALYSE-hovedtraad): the eight above all start with session_id, so a question that is NOT
      // about one chat read a whole table - every timer round: the pending ones (the overview's last statement, waitingDeliveries,
      // wakeNeeded), the open ones of the line, the lifecycle sweep's open deliveries, and the line's «newest item per chat».
      // PARTIAL indexes hold only the rows those ask for (the pending / open deliveries: a few hundred to a few thousand of 12 000; the open items: ~800
      // of 40 000; items_line leaves out only the items a step closed with «trin:», so it is most of the table - what it buys is the grouping by chat). CREATE INDEX IF NOT
      // EXISTS, plain indexes: an older version that opens the same file ignores them (it never lists the schema's indexes), and the
      // write that finds the lock busy is retried at the next open, as for the eight above.
      this.db.exec(`CREATE INDEX IF NOT EXISTS deliveries_pending ON deliveries(id) WHERE status = 'pending';
        CREATE INDEX IF NOT EXISTS deliveries_open_by_status ON deliveries(status, id) WHERE completed_at IS NULL;
        CREATE INDEX IF NOT EXISTS items_open ON items(id) WHERE status = 'open';
        CREATE INDEX IF NOT EXISTS items_line ON items(session_id, id) WHERE NOT (status = 'closed' AND COALESCE(close_reason, '') LIKE 'trin:%')`);
    } catch (e) {
      // Review round 2 (R2-1): only a busy write lock is waited out here, and it is said in the log; any other error (a full disk ...)
      // is thrown as before. The gateway opens the queue once, so «the next open» is a chat's hook, a command or the next start.
      if (!/locked|busy/i.test(String(e?.message))) throw e;
      process.stderr.write('[computer-mcp-remote] the queue indexes were not built (write lock busy) - the next open builds them\n');
    }
    // R1 F1 (8/12): recording STOP needs the write lock too, and a lock held past busy_timeout made the constructor throw here as
    // well (the gateway did not start; a chat's Stop hook lost its turn). STOP still holds: every gated write, claim and hand-back
    // records it under the lock before it acts, and the next open records it - only a busy lock is passed over, and said in the log.
    try { this.observeStop(); }
    catch (e) {
      if (!/locked|busy/i.test(String(e?.message ?? e))) throw e;
      process.stderr.write("[computer-mcp-remote] the queue's STOP record was not checked at open (write lock busy) - every claim and the next open check it\n");
    }
    for (const f of ['bridge.sqlite', 'bridge.sqlite-wal', 'bridge.sqlite-shm']) { try { chmodSync(join(dir, f), 0o600); } catch { /* not yet */ } }
  }
  close() { try { this.db.close(); } catch { /* closed */ } }

  // ---------- sessions ----------
  register({ agent, sessionId, label = null, cwd = null, transcript = null, waitMinutes = 20, supersedes = null }) {
    if (!AGENTS.includes(agent)) throw new Error(`agent must be ${AGENTS.join(' or ')}`);
    if (!/^[0-9a-zA-Z-]{8,80}$/.test(String(sessionId))) throw new Error('not a session id');
    if (supersedes != null && (!/^[0-9a-zA-Z-]{8,80}$/.test(String(supersedes)) || String(supersedes) === String(sessionId))) throw new Error('supersedes must be another session id');
    // K2 (RC3 step 4): project_cwd is the folder the chat was registered in - kept for good (every hook overwrites `cwd` with the
    // folder the chat last stood in; one chat's last was …/lyd, and its reopen from there never worked)
    this.db.prepare(`INSERT INTO sessions (session_id, agent, label, cwd, transcript, registered_at, last_seen, wait_minutes, supersedes, project_cwd) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(session_id) DO UPDATE SET label=COALESCE(excluded.label, label), cwd=COALESCE(excluded.cwd, cwd), transcript=COALESCE(excluded.transcript, transcript),
      wait_minutes=excluded.wait_minutes, supersedes=COALESCE(excluded.supersedes, supersedes), project_cwd=COALESCE(project_cwd, excluded.project_cwd)`).run(String(sessionId), agent, label, cwd, transcript, now(), now(), Math.min(55, Math.max(0, Number(waitMinutes) || 0)), supersedes == null ? null : String(supersedes), cwd);
    this.poke(sessionId);                                  // a mod in that chat beats within 2 s, not at its next 5-min beat
    return this.session(sessionId);
  }
  /// 8/11 (#113, criterion D; #128 criterion 3 "verify what was already done before any retry"): a chat continued in a NEW
  /// session after a crash takes over the old one's registration - same name and wait, the new session's own folder and
  /// conversation, linked back (supersedes) - and the old one is unregistered, all in ONE transaction, checks included
  /// (review 8/11 #5). Refused while the old chat still RUNS (oldLive) or wrote to its conversation within 10 minutes.
  /// Every instruction to the old chat is accounted for, never lost and never run twice (review #6):
  ///   - still queued                                  -> moved to the new session (moved_from = old), delivered there once
  ///   - handed over, but NOT in the old conversation  -> it never entered: back to queued, moved, delivered there once
  ///   - handed over AND in the old conversation, or started and not finished
  ///                                                   -> blocked: "check what the old chat did before repeating" - never re-sent
  takeOver(oldId, newId, { transcript = null, cwd = null, minQuietMs = 10 * 60_000, oldTranscriptMtime = null, oldTranscript = null, oldLive = false } = {}) {
    if (String(oldId) === String(newId)) throw new Error('the new session must be another one');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const old = this.session(oldId);
      if (!old) throw new Error(`${oldId} is not registered`);
      if (oldLive) throw new Error(`${old.label || oldId} is still running - it is not taken over (never two chats on one task)`);
      // security review 8/11 #4: a takeover never pulls a chat's instructions into ANOTHER registered chat
      if (this.session(newId)) throw new Error(`${newId} is already a registered chat - a takeover goes to a new session only`);
      if (oldTranscriptMtime == null && minQuietMs > 0) throw new Error(`the old chat's conversation was not found - it cannot be shown to be quiet; not taken over`);
      if (oldTranscriptMtime != null && now() - oldTranscriptMtime < minQuietMs) throw new Error(`${old.label || oldId} wrote to its conversation ${Math.round((now() - oldTranscriptMtime) / 60000)} min ago - it may still be running; not taken over`);
      const moved = [], kept = [], held = [];
      // delta review F1: a still-QUEUED instruction marked blocked only for waiting (never handed over) moves too - its receipt is reset
      // K2 (RC3 step 2): «kan ikke nås» (unreachable) is still queued - it moves like any waiting instruction (nothing is lost)
      for (const d of this.db.prepare("SELECT * FROM deliveries WHERE session_id = ? AND completed_at IS NULL AND (status IN ('pending','handed_over','confirmed','delivered') AND blocked_at IS NULL OR status = 'pending' AND blocked_kind IN ('delivery', 'unreachable', 'stale'))").all(old.session_id)) {
        // security review 8/11 #1: only an instruction that was never handed over moves. Anything handed over may have run -
        // "not found in the end of the old conversation" is no proof it did not - so it is never sent again on its own.
        if (d.status === 'pending' && d.blocked_kind === 'stale') {
          // delta review N6: a held old one («gammel levering, godkend eller afvis») moves WITH its hold - in the new chat the later
          // ones still wait behind it until the owner decides, and the takeover names it (`held`); nobody skips past it in silence
          this.db.prepare('UPDATE deliveries SET session_id = ?, moved_from = ? WHERE id = ?').run(String(newId), old.session_id, d.id);
          moved.push(d.id); held.push(d.id);
        } else if (d.status === 'pending') {
          this.db.prepare("UPDATE deliveries SET session_id = ?, status = 'pending', delivered_at = NULL, via = NULL, claimed_by = NULL, woken_at = NULL, wake_count = 0, blocked_at = NULL, blocked_kind = NULL, blocked_reason = NULL, moved_from = ? WHERE id = ?").run(String(newId), old.session_id, d.id);
          moved.push(d.id);
        } else {
          // its own kind (8/11 live demonstration C): a hand-over to a session that is gone stays BLOCKED - "started" there must never
          // read as "in progress"
          this.db.prepare("UPDATE deliveries SET blocked_at = ?, blocked_kind = 'recovery', blocked_reason = ? WHERE id = ?").run(now(),
            `it was handed to the old session ${old.session_id.slice(0, 8)} before it stopped (${d.started_at ? 'it had started on it' : transcriptHas(oldTranscript || old.transcript, d.id) ? 'its conversation names delivery #' + d.id : 'it may have run'}) - check what the old chat did before repeating; not re-sent`, d.id);
          kept.push(d.id);
        }
      }
      const s = this.register({ agent: old.agent, sessionId: newId, label: old.label, cwd: cwd || old.cwd, transcript, waitMinutes: old.wait_minutes, supersedes: old.session_id });
      this.unregister(old.session_id);
      this.db.exec('COMMIT');
      this.signal(newId);
      return { ...s, moved, blocked: kept, held };
    } catch (e) { try { this.db.exec('ROLLBACK'); } catch { /* none */ } throw e; }
  }
  /// The registered chat that took over from an (old) session - following a chain of takeovers - or null (8/11, #113).
  successorOf(sessionId) {
    let id = String(sessionId), s = null;
    for (let i = 0; i < 10; i++) { const n = this.db.prepare('SELECT * FROM sessions WHERE supersedes = ? ORDER BY registered_at DESC LIMIT 1').get(id); if (!n) break; s = n; id = n.session_id; }
    return s;
  }
  /// ONE claim on (re)opening a closed chat, by the postbud ('postbud') or a visible reopen ('visible'): whoever claims first
  /// opens it, the other does nothing for 2 minutes (review 8/11 #5: two processes on one session id).
  claimOpen(sessionId, by) {
    return this.gated(() => this.db.prepare('UPDATE sessions SET opening_at = ?, opening_by = ? WHERE session_id = ? AND (opening_at IS NULL OR opening_at < ?)')
      .run(now(), String(by), String(sessionId), now() - 2 * 60_000).changes === 1, { terminal: true });
  }
  // ---------- K2 (DIAGNOSE-722 RC2 step 3): a chat stopped by a usage limit is woken once the limit has reset ----------
  /// From the chat's own Stop hook: its last message is a usage-limit stop (limitResetOf) - or it is not, and the mark goes.
  setLimit(sessionId, lim) { this.db.prepare('UPDATE sessions SET limited_until = ?, limit_what = ? WHERE session_id = ?').run(Number(lim.until), clip(String(lim.what || 'usage'), 40), String(sessionId)); }
  clearLimit(sessionId) { this.db.prepare('UPDATE sessions SET limited_until = NULL, limit_what = NULL WHERE session_id = ? AND limited_until IS NOT NULL').run(String(sessionId)); }
  /// Not woken before the reset + 60 s (then once, as any wake): { until, what } while that holds, else null.
  limitedNow(s) { return s?.limited_until && now() < Number(s.limited_until) + 60_000 ? { until: Number(s.limited_until), what: s.limit_what || 'usage' } : null; }

  // ---------- K2 (RC3): a closed chat that cannot be reopened gets a final state ----------
  /// Each failed reopen is recorded on the session with its reason (exit code + Claude's own words), and the next try waits
  /// 2, then 10 min. After 3 failures (or 30 min of failures) its waiting deliveries are «kan ikke nås» (unreachable): still
  /// queued - nothing is lost, a takeover moves them - but no longer reopened, woken or started a postbud for.
  resumeFailed(sessionId, error) {
    this.db.prepare(`UPDATE sessions SET resume_attempts = COALESCE(resume_attempts, 0) + 1, resume_failed_at = ?, resume_first_failed_at = COALESCE(resume_first_failed_at, ?),
      resume_error = ? WHERE session_id = ?`).run(now(), now(), clip(String(error || 'unknown').replace(/\s+/g, ' '), 300), String(sessionId));
    const s = this.session(sessionId);
    if (s && (s.resume_attempts >= 3 || now() - s.resume_first_failed_at >= 30 * 60_000)) this.markUnreachable(sessionId, this.unreachableWhy(s));
    return s;
  }
  resumeOk(sessionId) { this.clearUnreachable(sessionId); }
  /// The pause before the next reopen (2 -> 10 min), or for good after 3 failures (until the chat is seen running again).
  resumeWaits(s) {
    const n = Number(s?.resume_attempts) || 0;
    return n > 0 && (n >= 3 || now() - Number(s.resume_failed_at || 0) < [2, 10][n - 1] * 60_000);
  }
  unreachableWhy(s, why = null) {
    const n = Number(s?.resume_attempts) || 0, at = s?.resume_failed_at ? hmsText(s.resume_failed_at, 'en-GB') : null;
    return `${s?.label || String(s?.session_id || '').slice(0, 8)} is closed and could not be reopened (${why || `${n} ${n === 1 ? 'try' : 'tries'}, last ${at}: ${s?.resume_error || 'unknown'}`}) - not delivered; open it visibly (bridge_open_visible), take it over in a new chat, or withdraw it`;
  }
  /// Every waiting delivery of that chat: blocked, kind 'unreachable', status still 'pending'. The reason is refreshed when it changes.
  markUnreachable(sessionId, reason) {
    const r = clip(String(reason), 300);
    return this.db.prepare(`UPDATE deliveries SET blocked_at = CASE WHEN blocked_kind = 'unreachable' THEN blocked_at ELSE ? END, blocked_kind = 'unreachable', blocked_reason = ?
      WHERE session_id = ? AND status = 'pending' AND completed_at IS NULL AND (COALESCE(blocked_kind, '') != 'unreachable' OR blocked_reason IS NOT ?)`).run(now(), r, String(sessionId), r).changes;
  }
  /// RC3 step 6 (decided 20/11): «gammel levering, godkend eller afvis» - an instruction older than 6 h, met when its closed chat
  /// would be reopened for it, is held: still queued (nothing lost), never handed over (claim refuses it, so the chat's later ones
  /// wait behind it, in order), never woken or reopened for, and the overview gives it to the owner (a notification). Godkend:
  /// ChatGPT sends it again with replaces (a fresh copy). Afvis: ChatGPT replaces it with what the owner wants instead.
  /// Delta review D5/N7 (decided): the 6 h hold applies to EVERY delivery at the moment it would go in, its chat open or closed -
  /// a reopen, a wake, a hook's hand-over (claim) and the mod's entry (modEnter, where Claude Code dispatches the queued prompt).
  /// One the mod holds that has not entered is put back in line first (pending, its yes kept), then held. `where` says which.
  /// The hold is a new blocker: dated now (an earlier receipt's time would keep it from being announced).
  isStale(d) { return !!d && now() - Number(d.created_at) > STALE_MS; }
  markStale(d, s = null, where = 'its chat is closed - a reopen') {
    if (d.status === 'handed_over' && !d.entered_at) {
      if (this.db.prepare("UPDATE deliveries SET status = 'pending', delivered_at = NULL, via = NULL, claimed_by = NULL, claim_epoch = NULL WHERE id = ? AND status = 'handed_over' AND entered_at IS NULL").run(Number(d.id)).changes && d.approval_id)
        this.db.prepare("UPDATE approvals SET status = 'approved', used_at = NULL WHERE id = ? AND status = 'used'").run(d.approval_id);
    }
    const when = new Date(d.created_at), at = `${when.getDate()}/${when.getMonth() + 1} ${hmText(when, 'en-GB')}`;
    const r = `gammel levering, godkend eller afvis: #${d.id} was sent ${at}, over 6 h ago, to ${clip(String(s?.label || 'a chat'), 40)} and has not gone in (${where}) - not run that late on its own. Godkend: send it again (bridge_send, replaces ${d.id}: the copy takes its place in the line). Afvis: replace it with what the owner wants instead`;
    const n = this.db.prepare("UPDATE deliveries SET blocked_at = ?, blocked_kind = 'stale', blocked_reason = ? WHERE id = ? AND status = 'pending' AND COALESCE(blocked_kind, '') != 'stale'").run(now(), clip(r, 300), Number(d.id)).changes;
    if (n) this.signal(d.session_id);
    return n;
  }
  /// The chat is seen running again (its own hook, Claude's list, a visible reopen, a reopen that worked): reachable again.
  clearUnreachable(sessionId) {
    // R7 K3: both or neither - under the gateway's short wait the second could meet the lock after the first was done, and the next round would not call it again
    return this.tx('clear_unreachable', () => {
      const n = this.db.prepare("UPDATE deliveries SET blocked_at = NULL, blocked_kind = NULL, blocked_reason = NULL WHERE session_id = ? AND status = 'pending' AND blocked_kind = 'unreachable'").run(String(sessionId)).changes;
      this.db.prepare('UPDATE sessions SET resume_attempts = 0, resume_failed_at = NULL, resume_first_failed_at = NULL, resume_error = NULL WHERE session_id = ? AND (COALESCE(resume_attempts, 0) != 0 OR resume_error IS NOT NULL)').run(String(sessionId));
      return n;
    });
  }
  unregister(sessionId) { this.db.prepare('DELETE FROM sessions WHERE session_id = ?').run(String(sessionId)); }
  session(sessionId) { return this.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(String(sessionId)) || null; }
  sessions() { return this.db.prepare('SELECT * FROM sessions ORDER BY last_seen DESC').all(); }
  touch(sessionId, patch = {}) {
    const s = this.session(sessionId); if (!s) return;
    this.db.prepare('UPDATE sessions SET last_seen = ?, state = COALESCE(?, state), transcript = COALESCE(?, transcript), cwd = COALESCE(?, cwd) WHERE session_id = ?')
      .run(now(), patch.state ?? null, patch.transcript ?? null, patch.cwd ?? null, String(sessionId));
  }

  // ---------- the queue ----------
  /// One item per finished turn: the same message from the same chat is never queued twice.
  /// `doorbell` (8/11, #113): only a turn that is a doorbell (see doorbellOf) waits in the queue; any other turn is kept as
  /// history (status closed, reason "trin: ...") - its text is never lost, but it does not ring.
  enqueue({ agent, sessionId, body, cwd = null, doorbell = false }) {
    const whole = redactSecrets(String(body || '').trim());
    // review 8/11 #1: judged on the whole message - the anchor is at its end; a long message keeps its end when it is cut
    const bell = doorbell ? doorbellOf(whole) : { ring: true, needsOwner: questionLike(whole) };
    const text = whole.length > 20_000 ? `${whole.slice(0, 12_000)}\n\n[... ${whole.length - 20_000} characters not kept ...]\n\n${whole.slice(-8_000)}` : whole;
    // Runde G (G2, measured 14/11 on ba887bf): the dedupe key is the WHOLE message, not the stored text. Keyed on the stored
    // text, two long messages that differ only in the middle (which the stored text drops) got the same key, and INSERT OR IGNORE
    // swallowed the second one whole: no history row, and an urgent middle of the same length never rang. Up to 20 000
    // characters the stored text IS the whole message, so those keys are unchanged; the very same message again (a hook retry)
    // still makes no row.
    const turnKey = createHash('sha256').update(`${sessionId}\n${whole}`).digest('hex').slice(0, 32);
    // Review 8/11 #4: a chat that waits for the owner (🟡/🔴, a question, stuck) is a question - a "question" subscription gets it
    const kind = bell.needsOwner || questionLike(whole) ? 'question' : 'done';
    const summary = summaryOf(whole, bell.why);
    if (doorbell && bell.ring && bell.why !== 'approval') {
      const prev = this.db.prepare(`SELECT id, body, kind, created_at, turn_key FROM items WHERE ${NEWEST_OPEN_ITEM}`).get(String(sessionId));
      // Runde G (G2): «only clock times differ» compares the STORED texts - over 20 000 characters they lack the middle, so an
      // urgent word only there must still ring here too (D4)
      if (prev && prev.body !== text && sameNews(prev.body) === sameNews(text) && !urgentNews(prev.body, whole)) bell.ring = false, bell.why = `repeated: same as item #${prev.id} (only clock times differ) - it still waits`;
      // #791 (K-KOE-14.2): only real status rings. The same summary and ending as the chat's current item is no new status -
      // kept as history (closed, "trin:"), never a second queue item. Not when it now asks where it reported, and not when an
      // instruction reached the chat since that item (then this turn is its answer, and its outcome - markOutcome - counts).
      // D4: never when the new message has an urgent word the old one did not (anywhere in it - the middle of a long report too)
      // Runde F (G2, delta review of b83a4a2): urgentNews reads the WHOLE new message - over 20 000 characters the stored text
      // loses its middle, exactly where D4's news stands
      // Runde G (G2): «not the very same message» is judged by the whole-message key - two long reports whose stored texts are
      // identical (only the dropped middle differs) are two messages, and the same status
      else if (prev && prev.turn_key !== turnKey && sameStatus(prev.body, whole, bell.why) && !(kind === 'question' && prev.kind !== 'question') && !this.answeredSince(sessionId, prev.created_at) && !urgentNews(prev.body, whole)) bell.ring = false, bell.why = `repeated: same status as item #${prev.id} - it still waits`;
    }
    const r = this.db.prepare(`INSERT OR IGNORE INTO items (agent, session_id, kind, summary, body, cwd, turn_key, created_at, status, closed_at, close_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(agent, String(sessionId), kind, summary, text, cwd, turnKey, now(), bell.ring ? 'open' : 'closed', bell.ring ? null : now(), bell.ring ? null : `trin: ${bell.why}`);
    let item = this.db.prepare('SELECT * FROM items WHERE turn_key = ?').get(turnKey);
    if (doorbell && bell.ring && r.changes === 1) { this.replaceOlder(item); item = this.item(item.id); }
    return { item, duplicate: r.changes === 0, ring: bell.ring };
  }
  /// #791 (K-KOE-14.1, ejeren: "kun én købeopgave, når der var en chat, der var færdig"): at most ONE open item per chat. A new
  /// doorbell from a chat closes that chat's older open and taken items («erstattet af #N»; kept as history, never deleted) -
  /// except an item whose approval request is pending or approved: it waits until it is decided or expires.
  /// No question is ever lost (§J «0 tabte spørgsmål», delta review D2): EVERY question to the owner that is still unanswered is
  /// carried onto the new item - whatever the new item is (a question too) and however many there are: the ones the replaced
  /// items asked themselves and the ones they carried. The design (simplest that keeps ONE item per chat): the questions are not
  /// kept open as items of their own; their numbers stand in the one item's summary («[spørgsmål #74, #90 er ubesvarede] …»),
  /// the item is kind 'question', and bridge_next / bridge_take name each of them with its own summary. Unanswered = no
  /// instruction MADE after the question has reached the chat (handed over or confirmed - D3; «made after», Runde J). The owner answering by
  /// typing in the chat itself is not seen here; then the question is carried once too often (noise), never the other way round.
  /// Runde F (G1, delta review of b83a4a2): the numbers are no longer MOVED from summary to summary - a hand-over that is later
  /// released back (it never reached the chat) made a number vanish for good. They are DERIVED from the chat's own items each
  /// time (unanswered), so the summary's head is a view of the history, never the only copy.
  replaceOlder(item) {
    this.expireApprovals();
    const older = this.db.prepare(`SELECT id FROM items WHERE session_id = ? AND id < ? AND status IN ('open', 'taken')
      AND id NOT IN (SELECT item_id FROM approvals WHERE status IN ('pending', 'approved') AND item_id IS NOT NULL) ORDER BY id`).all(item.session_id, item.id);
    for (const o of older) this.closeItem(o.id, `erstattet af #${item.id}`);
    this.carry(item.id);
    return older.map(o => o.id);
  }
  /// 0.5.3 (#1664): a one-off tidy of the piles replaceOlder never reached - items from before #791, and chats that never reported
  /// again. For every chat with more than one open or taken item, its NEWEST one replaces the rest by replaceOlder itself: an item
  /// whose approval request is pending or approved stays, every unanswered question is carried onto the newest, nothing is
  /// deleted. One transaction; a dry run is the same run rolled back, so its numbers are the real run's.
  /// `dropped`: the questions it closes WITHOUT carrying them - an item that asked the owner itself, closed here, and not among the
  /// newest item's carried questions, because an instruction reached the chat after it (Runde L: a later free instruction counts
  /// as its answer - also an unrelated one). They leave the queue with this run, so both runs name them, one by one.
  tidy({ dryRun = false } = {}) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const chats = this.db.prepare("SELECT session_id, MAX(id) AS newest, COUNT(*) AS n FROM items WHERE status IN ('open', 'taken') GROUP BY session_id HAVING COUNT(*) > 1 ORDER BY newest").all();
      const out = chats.map(c => {
        const it = this.item(c.newest), closed = this.replaceOlder(it), carried = new Set(this.carriedQuestions(it).map(q => q.id));
        const dropped = closed.filter(id => !carried.has(id) && asksOwner(this.item(id)?.body));
        return { session_id: c.session_id, newest: it.id, closed: closed.length, kept: c.n - 1 - closed.length, carried: carried.size, dropped };
      });
      this.db.exec(dryRun ? 'ROLLBACK' : 'COMMIT');
      return out;
    } catch (e) { try { this.db.exec('ROLLBACK'); } catch { /* none */ } throw e; }
  }
  /// Runde F (G1): this chat's questions to the owner that are still unanswered and no longer stand in the queue themselves - derived
  /// from its own items, never read from a summary. A question counts while (1) its own message asks the owner (asksOwner - the rule
  /// enqueue sets `kind` by; a question an item only carried is not its own, D1), (2) its item left the queue by the queue rule
  /// only - replaced («erstattet af #N») or handled by a delivery («håndteret: levering #N») - never closed by ejeren, never a turn
  /// kept as history, never a repeat of an approval request that is still open, and (3) no instruction MADE AFTER it has reached
  /// the chat (D3: handed over, confirmed, delivered - one released back to pending or failed never reached it). An item still
  /// open or taken (an approval request waiting for its decision) stands in the queue on its own and is not counted.
  /// Runde J (R4, review REVIEW-K1-delta-05f2a1e, measured P8/P9b with the real hook): «made after», not «handed over after». An
  /// instruction the owner wrote BEFORE the question cannot be its answer - yet the old rule (MAX(delivered_at)) counted it so when
  /// the chat's own Stop hook, or its module after a depends_on gate, handed it over at the very turn that asked: the next turn
  /// closed the question «erstattet af #N» and nothing carried it. Same millisecond counts as unanswered: the error may only be
  /// «carried once too often» (noise), never «lost».
  /// Runde K (J1, review REVIEW-K1-delta-70674b0, measured P12): «made after» is not «written as its answer». An instruction
  /// answers a question only when it is not TIED to an OLDER item: deliveries.item_id >= q.id (a carrier is newer than what it
  /// carries) or a free instruction (item_id NULL). Before, ChatGPT's answer to an OLDER item #7, sent after the chat had asked
  /// #8, «answered» #8, and #8 was gone from the queue at the next turn.
  /// Runde L (measured on the live queue 15/11, read only, last 7 days: 694 of 746 deliveries - 93 % - were FREE, item_id NULL;
  /// ChatGPT answers with bridge_send(session_id)): a free instruction made after the question counts as its answer. Round K's
  /// «a free instruction answers nothing» would have carried nearly every question forever behind «+N». Accepted residual risk:
  /// an unrelated free order to a chat with an open question clears that question - accepted because the chat's ONE open item,
  /// carrying the question, is what ChatGPT reads before it sends.
  unanswered(sessionId, exceptId = 0) {
    const sid = String(sessionId);
    return this.db.prepare(`SELECT q.id, q.kind, q.summary, q.body, q.created_at FROM items q WHERE q.session_id = ? AND q.id != ? AND q.status = 'closed'
      AND ${LEFT_BY_QUEUE_RULE}
      AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.session_id = q.session_id AND ${ANSWERS_Q}) ORDER BY q.id`).all(sid, Number(exceptId) || 0)
      .filter(q => asksOwner(q.body));
  }
  /// 0.5.3 review 3 (#1664): EVERY chat with a question `unanswered` counts, by that same rule - also a chat with no open item left
  /// (the item that carried its questions was closed with bridge_close, or by the owner). Measured with the review's P1: the
  /// questions a closed carrier had carried still counted as unanswered here, yet bridge_questions - which found them only through
  /// the open items - no longer listed them. A Map session_id -> its unanswered questions, oldest first; a chat without any is
  /// not in it.
  unansweredBySession() {
    // ordered, so the chats come in the same order whatever plan SQLite picks (a page of bridge_questions is a slice of one order)
    const sids = this.db.prepare(`SELECT DISTINCT q.session_id FROM items q WHERE q.status = 'closed' AND ${LEFT_BY_QUEUE_RULE} ORDER BY q.session_id`).all().map(r => r.session_id);
    return new Map(sids.map(sid => [sid, this.unanswered(sid)]).filter(([, qs]) => qs.length));
  }
  /// D2: put the still unanswered questions (this chat's own, derived - G1) on an item: kind question, their numbers at the very
  /// start of its summary. The numbers are never cut; the rest (its own summary, and an approval note - G4) is shortened from the
  /// middle, so its closing anchor stays (D12). H2: at most CARRY_CAP numbers, newest first, then «+N» (the rest is not lost -
  /// it is derived, see CARRY_CAP). H3: nothing to carry - a head from an earlier turn is stripped, it must not keep saying a
  /// question waits after it was answered.
  carry(id) {
    const it = this.item(id);
    if (!it) return [];
    const cur = String(it.summary || ''), rest = cur.replace(CARRY, '');
    // Runde H (G7): the item's own line is derived from its BODY, never from a summary an earlier carry already clipped.
    // An approval note (G4) cannot be derived from the body, so a summary that carries one is kept as it is and never clipped
    // a second time.
    const noted = rest.startsWith('[approval request NOT registered');
    const own = noted ? rest : summaryOf(String(it.body || ''), doorbellOf(String(it.body || '')).why);
    const qs = this.unanswered(it.session_id, it.id).map(q => q.id);
    if (!qs.length) {
      // H3: the head is stale (its question was answered since) - and without a new turn it would stand for good in
      // bridge_queue, the panel and the event. carriedBlock is right to name nothing; the summary must say the same.
      if (CARRY.test(cur)) this.db.prepare('UPDATE items SET summary = ? WHERE id = ?').run(own, it.id);
      return [];
    }
    const shown = qs.slice(-CARRY_CAP).reverse();                                        // H2: the newest first
    const more = qs.length - shown.length;
    const head = `[spørgsmål ${shown.map(n => `#${n}`).join(', ')}${more ? `, +${more}` : ''} er ${qs.length > 1 ? 'ubesvarede' : 'ubesvaret'}] `;
    this.db.prepare("UPDATE items SET kind = 'question', summary = ? WHERE id = ?").run(head + (noted ? own : clipMid(own, Math.max(80, 220 - head.length))), it.id);
    return qs;
  }
  /// G1: after a hand-over was released back (pending, or failed), the questions it seemed to answer are unanswered again - the
  /// chat's newest open item names them at once, not only at its next turn (a failed one may never bring another turn).
  /// Runde H (H1) + Runde I (R1-R3, review REVIEW-K1-delta-ae45bb1): `d` is the released delivery, as it is NOW. The item THIS
  /// delivery closed («håndteret: levering #<d.id>» - the chat's newest, so bridge_next offers it again, R2) is given back, and the
  /// rest carried onto it: to TAKEN while the delivery waits (pending: ChatGPT has it and has answered, and the next hand-over
  /// closes it again - it is never put to the person twice, R3), to OPEN once it has failed (the answer will never arrive: the
  /// person is asked again; the failed delivery's blocker event is the doorbell). ONE statement, guarded (R1): it gives the item
  /// back only while the chat has no open or taken item - a turn another process commits at the same moment (the chat's Stop hook
  /// and the module's failed hand-over come from the same turn end) can never make two. Not given back: carried onto the item
  /// the chat has now. Without `d` (closeHandled): only the chat's current item is carried again.
  recarry(sessionId, d = null) {
    const sid = String(sessionId);
    if (d && ['pending', 'failed'].includes(d.status)) {
      this.db.prepare(`UPDATE items SET status = ?, closed_at = NULL, close_reason = NULL
        WHERE id = (SELECT MAX(id) FROM items WHERE session_id = ? AND status = 'closed' AND close_reason = ?)
        AND NOT EXISTS (SELECT 1 FROM items WHERE session_id = ? AND status IN ('open', 'taken'))`)
        .run(d.status === 'pending' ? 'taken' : 'open', sid, `håndteret: levering #${d.id}`, sid);
    }
    const it = this.db.prepare(`SELECT id FROM items WHERE ${NEWEST_OPEN_ITEM}`).get(sid);
    return it ? this.carry(it.id) : [];
  }
  /// The questions an item carries, as items (bridge_next / bridge_take name them): the chat's own questions that are still
  /// unanswered (G1, derived from its items - Bridge#unanswered), newest last.
  /// Runde H (H2): derived DIRECTLY, no longer the numbers of its head intersected with them. With a capped head the head can
  /// no longer name every question, so intersecting would make the ones past the cap invisible here - the loss G1 removed, back
  /// through the cap. Deriving is also strictly safer against a forged head: the summary now decides nothing at all, and
  /// `unanswered` is bound to this item's own session_id, so no number from another chat can be named.
  carriedQuestions(it) {
    return it ? this.unanswered(it.session_id, it.id) : [];
  }
  /// Did an instruction to this chat exist (made, or handed over) at or after `t`? Failed and withdrawn ones never reached it.
  /// The «same status» rule (K2) uses this: once ChatGPT has answered, the chat's next turn is that answer's outcome.
  /// Runde J: deliberately NOT changed to the R4 rule. Here «handed over after `t`» only makes a repeated turn RING (it is never
  /// suppressed as «same status»), so the wider rule errs on the safe side - noise, never a hidden turn.
  answeredSince(sessionId, t) {
    return !!this.db.prepare("SELECT 1 FROM deliveries WHERE session_id = ? AND (created_at >= ? OR delivered_at >= ?) AND status NOT IN ('failed', 'superseded') LIMIT 1").get(String(sessionId), t, t);
  }
  /// D3 (delta review of 06dc8ef): did an instruction REACH this chat - handed over, confirmed or (older rows) delivered - that
  /// was MADE after `t` (Runde J, R4: the same rule as unanswered; an instruction written before `t` is never its answer)? Only
  /// then is a question answered. One that was made but never handed over (the chat is closed, no postbud, it waits for hours)
  /// leaves the question unanswered; one released back to pending has not reached it either. Runde K/L (J1): `q` is the question's
  /// item - an instruction tied to an OLDER item never answers it; one tied to it or a newer item, or a free one (no item), does.
  /// No caller (0.5.3 reviews 5-6 had bridge_questions ask it; review 7 took that out again); kept on ANSWERS_Q itself, the rule
  /// unanswered reads, so none can bring an old one back.
  reachedSince(sessionId, q) {
    return !!this.db.prepare(`SELECT 1 FROM deliveries d, (SELECT ? AS id, ? AS created_at) q WHERE d.session_id = ? AND ${ANSWERS_Q} LIMIT 1`)
      .get(Number(q?.id) || 0, Number(q?.created_at) || 0, String(sessionId));
  }
  /// #791 (K-KOE-14.3): handled = out of the queue. An item ChatGPT TOOK (read) is closed «håndteret: levering #N» when an
  /// instruction to that chat made after the take is handed over - ChatGPT read it and answered. take() itself closes nothing
  /// (ChatGPT reads first, then answers). The delivery's own item is closed by its confirmation, as before; an item whose
  /// approval request is pending or approved waits for its decision.
  closeHandled(d) {
    if (!d) return 0;
    const rows = this.db.prepare(`SELECT id FROM items WHERE session_id = ? AND status = 'taken' AND taken_at <= ? AND id != ?
      AND id NOT IN (SELECT item_id FROM approvals WHERE status IN ('pending', 'approved') AND item_id IS NOT NULL)`).all(d.session_id, d.created_at, Number(d.item_id) || 0);
    for (const r of rows) this.closeItem(r.id, `håndteret: levering #${d.id}`);
    return rows.length;
  }
  /// A chat's finished turn, all in ONE transaction (review 8/11 #3): the item, and - when the message asks for approval of
  /// one exact action - the approval request bound to it. A reader (the events sender) sees both or neither, so an approval
  /// request is never sent as a plain report or skipped.
  reportTurn(args, tries = 4) {
    // review 8/11 #9: the gateway writes too; a busy database past busy_timeout is retried - a turn is never lost silently
    for (let i = 1; ; i++) {
      try { return this.reportTurnOnce(args); }
      catch (e) { if (i >= tries || !/locked|busy/i.test(String(e?.message))) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250 * i); }   // review #7: a real sleep, not a spin
    }
  }
  reportTurnOnce({ agent, sessionId, body, cwd = null, verified = true }) {
    const last = String(body || '').trim();
    if (!last) return null;
    const ask = /```cmcp-approval[^\n]*\n([\s\S]*?)\n```/.exec(last);
    let req = null; if (ask) { try { req = JSON.parse(ask[1]); } catch { req = null; } }   // not valid JSON: an ordinary message
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const q = this.enqueue({ agent, sessionId, body: last, cwd, doorbell: true });
      let a = null;
      // security review 8/11 #3: an approval request is registered only when the hook proved it runs under THAT chat's own
      // Claude Code process; otherwise the message stays an ordinary doorbell, marked, and no request exists to approve
      // Runde F (G4): the note stands AFTER the carried questions' head and is shortened with the item's own summary - it can never
      // cut the head away (a Codex chat always says verified: false)
      if (req && q.item && !q.duplicate && !verified) {
        const s = String(q.item.summary || ''), head = s.startsWith('[spørgsmål ') ? (CARRY.exec(s)?.[0] || '') : '';
        this.db.prepare('UPDATE items SET summary = ? WHERE id = ?').run(head + clipMid(`[approval request NOT registered: its origin could not be verified as this chat] ${s.slice(head.length)}`, Math.max(80, 220 - head.length)), q.item.id);
      }
      if (req && q.item && !q.duplicate && verified) {
        if (q.item.status === 'closed') this.db.prepare("UPDATE items SET status = 'open', closed_at = NULL, close_reason = NULL WHERE id = ?").run(q.item.id);   // an approval request always rings
        a = this.requestApproval({ sessionId, itemId: q.item.id, action: req.action, risk: req.risk, why: req.why });
        // the same action asked again: one request, one question in the queue - the new message points to the first. D2: the
        // questions the new message carried (it replaced older items) move to that first item, so none leaves the queue
        // G1: derived, not moved - the first item names every unanswered question of the chat
        if (a && a.item_id !== q.item.id) { this.carry(a.item_id); this.closeItem(q.item.id, `same approval request ${a.id} as item #${a.item_id}`); }
      }
      this.db.exec('COMMIT');
      return { ...q, item: this.item(q.item.id), approval: a };
    } catch (e) { try { this.db.exec('ROLLBACK'); } catch { /* none */ } throw e; }
  }
  item(id) { return this.db.prepare('SELECT * FROM items WHERE id = ?').get(Number(id)) || null; }
  open() { return this.db.prepare("SELECT * FROM items WHERE status IN ('open','taken') ORDER BY created_at").all(); }
  history(limit = 50) { return this.db.prepare('SELECT * FROM items ORDER BY id DESC LIMIT ?').all(Math.min(500, Number(limit) || 50)); }
  /// For MCP Events (8/11): the items after a cursor, with the chat's name - and the highest id, which a new subscription starts from.
  itemsAfter(afterId, limit = 20) {
    // 8/11 (#113): with the chat's own session id, agent and the session it took over from - ChatGPT reads THAT chat and answers it
    return this.db.prepare(`SELECT i.id, i.kind, i.summary, i.body, i.status, i.cwd, i.session_id, i.agent, s.label, s.supersedes FROM items i LEFT JOIN sessions s ON s.session_id = i.session_id
      WHERE i.id > ? ORDER BY i.id LIMIT ?`).all(Number(afterId) || 0, Math.min(100, Number(limit) || 20));
  }
  maxItemId() { return this.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM items').get().m; }
  /// The next item (oldest open first), or a given one; marked as taken, not removed.
  take(id = null) {
    const it = id ? this.item(id) : this.db.prepare("SELECT * FROM items WHERE status = 'open' ORDER BY created_at LIMIT 1").get();
    if (!it) return null;
    if (it.status === 'open') this.db.prepare("UPDATE items SET status = 'taken', taken_at = ? WHERE id = ?").run(now(), it.id);
    return this.item(it.id);
  }
  closeItem(id, reason) {
    this.db.prepare("UPDATE items SET status = 'closed', closed_at = ?, close_reason = ? WHERE id = ? AND status != 'closed'").run(now(), clip(reason, 200), Number(id));
    // review 8/11 #6: a closed item's approval request is over too - otherwise the chat's next request for the same action
    // would be swallowed as a duplicate of a request nobody can decide any more
    try { this.db.prepare("UPDATE approvals SET status = 'expired' WHERE item_id = ? AND status = 'pending'").run(Number(id)); } catch { /* older file */ }
    return this.item(id);
  }

  // ---------- deliveries ----------
  /// Idempotent (8/11): the same text to the same chat within 30 minutes returns the delivery that already exists
  /// (marked duplicate) instead of a second one - a retried or reconnected tool call never runs an instruction twice.
  /// `repeat` sends it again anyway (only when the owner asks for a repeat).
  /// 8/11: instructions to one chat queue up in order (they used to be refused while one waited - an approved order was then
  /// lost unless ChatGPT kept it, measured with #52). Each gets its number at once and enters in turn; at most 5 wait per
  /// chat; `replaces` withdraws one that has not been handed over yet (the owner changed their mind), so a stale order never runs.
  send({ sessionId, instruction, itemId = null, repeat = false, replaces = null, approvalId = null, approvalNote = false, after = null, sentBy = 'chatgpt' }) {
    if (after != null && !this.delivery(after)) throw new Error(`there is no delivery #${after} to wait for`);
    const s = this.session(sessionId);
    if (!s) throw new Error('that chat is not registered for the bridge');
    const text = String(instruction || '').trim();
    if (!text) throw new Error('empty instruction');
    if (text.length > 20_000) throw new Error('instruction too long (max 20 000 characters)');
    if (itemId) { const it = this.item(itemId); if (!it || it.session_id !== String(sessionId)) throw new Error(`item ${itemId} does not belong to that chat`); }
    // review 8/11 #3: an approval travels ONLY with its record - never as words in a free instruction, and an item that is an
    // approval request is answered through bridge_decide (its own action text), not with an instruction ChatGPT wrote
    if (!approvalId && !approvalNote && carriesApproval(text)) throw new Error('an instruction cannot carry an approval (apr_...) - an approval reaches the chat only through bridge_decide on its request');
    if (!approvalId && itemId) {
      const ap = this.db.prepare("SELECT id, status FROM approvals WHERE item_id = ? AND status IN ('pending', 'approved') LIMIT 1").get(Number(itemId));
      if (ap) throw new Error(`item ${itemId} is approval request ${ap.id} (${ap.status}) - decide it with bridge_decide, not with a free instruction`);
    }
    if (!repeat) {
      const dup = this.db.prepare("SELECT * FROM deliveries WHERE session_id = ? AND instruction = ? AND status != 'failed' AND created_at > ? ORDER BY id DESC LIMIT 1")
        .get(String(sessionId), text, now() - 30 * 60_000);
      if (dup) return { ...dup, duplicate: true };
    }
    if (replaces != null) {
      const old = this.delivery(replaces);
      if (!old || old.session_id !== String(sessionId)) throw new Error(`delivery #${replaces} is not an instruction to that chat`);
      if (old.status !== 'pending') throw new Error(`delivery #${replaces} has already been ${old.status.replace('_', ' ')} - it cannot be withdrawn; send the new one on its own`);
    }
    const line = this.db.prepare(`SELECT id, ${QK} k FROM deliveries WHERE session_id = ? AND status = 'pending' ORDER BY ${QK}, id`).all(String(sessionId)).filter(w => w.id !== Number(replaces));
    const waiting = line.map(w => w.id);
    if (waiting.length >= 5) throw new Error(`5 instructions already wait for that chat (#${waiting.join(', #')}) - withdraw one with replaces, or wait`);
    // delta review M5 (cf1b83a): a copy that replaces a waiting one takes ITS place in the chat's line (the owner's «Godkend» of a held old
    // order: it goes in before the later ones that waited behind it, as the owner sent them) - not the end of the line
    const slot = replaces != null ? Number(this.delivery(replaces).queue_key || replaces) : null;
    const r = this.db.prepare('INSERT INTO deliveries (item_id, agent, session_id, instruction, created_at, approval_id, depends_on, queue_key, sent_by) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(itemId ? Number(itemId) : null, s.agent, String(sessionId), text, now(), approvalId, after == null ? null : Number(after), slot, sentBy == null ? null : clip(String(sentBy), 20));   // null only if a caller passes it: it then reads as another platform
    if (replaces != null) this.db.prepare("UPDATE deliveries SET status = 'superseded', error = ? WHERE id = ? AND status = 'pending'").run(`replaced by #${r.lastInsertRowid}`, Number(replaces));
    this.signal(sessionId);
    return { ...this.delivery(r.lastInsertRowid), ahead: slot == null ? waiting : line.filter(w => w.k < slot).map(w => w.id) };
  }
  delivery(id) { return this.db.prepare('SELECT * FROM deliveries WHERE id = ?').get(Number(id)) || null; }
  /// What the chat actually did with a delivery (8/11, #110): its first report after the hand-over - or null while it works.
  /// "Confirmed" only says the instruction went in; this is the chat's own answer.
  resultOf(d) {
    const from = d?.delivered_at || d?.confirmed_at;
    if (!from) return null;
    // 8/11 (#127): the recorded outcome (its first doorbell after it started) is THE answer
    if (d.outcome_item) { const o = this.db.prepare('SELECT id, kind, created_at, summary FROM items WHERE id = ?').get(d.outcome_item); if (o) return o; }
    // review 8/11 #15: strictly after the hand-over - the chat's previous report is never the answer
    // review 8/11 #11: never a canned reply to a wake («Levering #N er allerede modtaget»), and (#113) never a step kept as
    // history - neither is the chat's answer
    return this.db.prepare("SELECT id, kind, created_at, summary, body, status, close_reason FROM items WHERE session_id = ? AND created_at > ? ORDER BY id LIMIT 50").all(d.session_id, from)
      .filter(i => !CANNED.test(i.body || '') && !(i.status === 'closed' && /^trin:/.test(i.close_reason || ''))).map(({ body, status, close_reason, ...i }) => i)[0] || null;
  }
  /// The chat's oldest waiting instruction - unless it waits for another instruction to be COMPLETED first (#128 criterion 5,
  /// a dependency gate). Then nothing is handed to that chat yet: its instructions keep their order.
  /// Delta review M5: «oldest» is the place in the line (queue_key: a replacing copy keeps the replaced one's place), then the id.
  pendingFor(sessionId) {
    const d = this.db.prepare(`SELECT * FROM deliveries WHERE session_id = ? AND status = 'pending' ORDER BY ${QK}, id LIMIT 1`).get(String(sessionId)) || null;
    return d && this.gateOf(d).open ? d : null;
  }
  /// 26/11 (0.5.1): the chat's next instruction in line, whether or not its gate is open - so a waiting list can say what an
  /// instruction waits BEHIND. pendingFor() hands over only this one, so every younger one waits until it goes or is withdrawn.
  headFor(sessionId) {
    return this.db.prepare(`SELECT * FROM deliveries WHERE session_id = ? AND status = 'pending' ORDER BY ${QK}, id LIMIT 1`).get(String(sessionId)) || null;
  }
  /// 26/11 (0.5.1): withdraw an instruction that has NEVER been handed over (it landed another way, or is no longer wanted) - the
  /// same state `replaces` gives (superseded, read as «withdrawn»), with the reason, and its «blocked» receipt cleared (the
  /// lifecycle reads blocked before withdrawn). Never one that went in: that one is history - also not one that was handed over
  /// and came back to the queue after an API error or a limit (returnUnstarted: given_back_at, attempts, the mod's give-back,
  /// and for a row from before given_back_at its «handed over …» reason). And never one another waiting instruction depends on,
  /// unless that one goes in the same call (`together`): withdrawing it alone would hold the other - and the chat's line - for good.
  /// Returns the delivery, or null (not pending, or it went in). Throws when a dependent would be held.
  withdraw(id, reason, { together = [] } = {}) {
    const why = clip(String(reason || '').trim(), 300);
    if (!why) throw new Error('a withdrawal needs a reason (--why)');
    const also = new Set([...together].map(Number));
    return this.tx('bridge_withdraw', () => {
      const cur = this.delivery(id);
      if (!cur || cur.status !== 'pending' || this.wentInBefore(cur)) return null;    // history, or it may be in the conversation
      const held = this.withdrawProblem(id, [...also]);                              // what is left: another one waits for it
      if (held) throw new Error(held);
      // the checks above and this write are one transaction (BEGIN IMMEDIATE): nothing is handed over in between
      const r = this.db.prepare("UPDATE deliveries SET status = 'superseded', error = ?, blocked_at = NULL, blocked_kind = NULL, blocked_reason = NULL WHERE id = ? AND status = 'pending'").run(`withdrawn: ${why}`, Number(id));
      if (r.changes !== 1) return null;
      const d = this.delivery(id);
      this.signal(d.session_id);
      return d;
    });
  }
  /// 0.5.1 review (finding 5): why #id cannot be withdrawn now - or null. `together` = the ids going in the same call.
  withdrawProblem(id, together = []) {
    const d = this.delivery(id), also = new Set([...together].map(Number));
    if (!d) return 'no such delivery';
    if (d.status !== 'pending') return `it is ${d.status.replace('_', ' ')}, only one never handed over can be`;
    if (this.wentInBefore(d)) return 'it was handed over before and came back to the queue (an API error or a limit) - it may be in the chat\'s conversation; send a replacing instruction instead (bridge_send with replaces)';
    const held = this.db.prepare("SELECT id FROM deliveries WHERE depends_on = ? AND status = 'pending'").all(Number(id)).map(r => r.id).filter(x => !also.has(x));
    return held.length ? `delivery #${held.join(', #')} waits for #${id} - withdrawing #${id} alone would hold ${held.length === 1 ? 'it' : 'them'} for good; withdraw them together (cli.js bridge withdraw ${id} ${held.join(' ')} --why "…")` : null;
  }
  /// 0.5.1: was this queued instruction handed over before (and came back)? Then it may be in the chat's conversation.
  wentInBefore(d) {
    return !!d && (d.given_back_at != null || d.returned_at != null || Number(d.attempts) > 0 || Number(d.mod_returns) > 0 || /^handed over/.test(d.error || ''));
  }
  /// Is the dependency of this instruction done? { open, waitsFor, state }
  gateOf(d) {
    if (!d?.depends_on) return { open: true };
    const dep = this.delivery(d.depends_on);
    const state = !dep ? 'missing' : dep.status === 'superseded' && !dep.completed_at ? 'withdrawn' : this.lifecycle(dep).state;   // review L6
    return { open: state === 'completed', waitsFor: d.depends_on, state };
  }
  // STOP invalidates every outstanding yes, including deliveries in other chats or behind dependencies.
  // The epoch and revocations commit together. A fresh process cannot replay the same STOP against a new yes.
  observeStop(epoch = null) {
    return this.tx('bridge_stop', () => {
      lockRevocation(this.db);
      return revoke(this.db, Math.max(epoch || 0, remoteStopEpoch(this.dir)));
    });
  }
  // 8/12 (the gateway's start under a held write lock): the gateway tries again, every tick, to record a STOP its start could not
  // (another process held the write lock past busy_timeout). One try that does not wait: waiting 5 s on every 400-ms tick would
  // stall the gateway while the lock is held - /healthz too (the panel asks with 1.5 s). Its own wait is set back after the try.
  observeStopNow() {
    if (this.db.isTransaction) return this.observeStop();
    const { timeout } = this.db.prepare('PRAGMA busy_timeout').get();
    this.db.exec('PRAGMA busy_timeout=0');
    try { return this.observeStop(); } finally { this.db.exec(`PRAGMA busy_timeout=${Number(timeout) || 0}`); }
  }
  // At top level the writer lock is taken up front: BEGIN IMMEDIATE waits (busy_timeout), while a deferred read that later
  // upgrades to a write cannot wait in WAL mode - SQLite answers "locked" at once. Nested: a savepoint in the caller's.
  tx(name, fn) {
    if (this.db.isTransaction) {
      this.db.exec(`SAVEPOINT ${name}`);
      try { const r = fn(); this.db.exec(`RELEASE ${name}`); return r; }
      catch (e) { this.db.exec(`ROLLBACK TO ${name}`); this.db.exec(`RELEASE ${name}`); throw e; }
    }
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; }
    catch (e) { try { this.db.exec('ROLLBACK'); } catch { /* none */ } throw e; }
  }
  // The gateway is asked BEFORE the writer lock is taken, never while it is held: the gateway may itself be waiting for
  // this lock and could not answer (review N1). Under the lock only files and PIDs are read - each such answer is certain.
  remoteBeforeLock() { return this.db.isTransaction ? null : remoteState(this.dir); }

  // The same writer lock covers gates and their state changes, including cached
  // wake/open requests. No timestamp is changed merely by checking a gate.
  // `unknown: 'allow'` lets a bare fact through when the gateway could not be asked (a prompt that entered is recorded).
  gated(fn, { terminal = false, unknown = 'hold' } = {}) {
    const pre = this.remoteBeforeLock();
    this.lastGate = null;
    return this.tx('bridge_gate', () => {
      this.observeStop();
      let g = remoteState(this.dir, { network: false });
      if (!g.hold && pre?.hold && (pre.confirmed || unknown !== 'allow')) g = pre;
      if (!g.hold && existsSync(join(this.dir, 'mod-off'))) g = { hold: 'mod delivery is switched off', confirmed: true };
      if (!g.hold && terminal) {
        const st = readJSON(join(this.dir, 'status.json'));
        const raw = readJSON(join(this.dir, 'control.json'));
        let p; try { p = JSON.parse(Buffer.from(raw.payload, 'base64')); } catch { /* absent */ }
        // #1289 (R9 F1): in the panel's per-platform form (terminalByClient) the file's shared end is always 0 - the file's end is
        // then the latest of the platforms' own ends. The queue asks «any platform» (a delivery does not record who queued it: U1).
        const map = p?.terminalByClient && typeof p.terminalByClient === 'object' && !Array.isArray(p.terminalByClient) ? p.terminalByClient : null;
        const fileEnd = !p ? Infinity : map ? Math.max(0, ...Object.values(map).map(Number).filter(Number.isFinite)) : Number(p.terminalUntil) || 0;
        if (!(Number(st?.terminalUntil) > now()) || !(fileEnd > now())) g = { hold: 'Terminal access is off', confirmed: true };
      }
      this.lastGate = g;
      return g.hold ? false : fn();
    });
  }
  ownedBackground() { return this.db.prepare('SELECT record FROM owned_background').all().map(r => JSON.parse(r.record)); }
  ownBackground(record) {
    this.db.prepare('INSERT INTO owned_background (session_id, record) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET record = excluded.record')
      .run(record.sessionId, JSON.stringify(record));
  }
  forgetBackground(id) { this.db.prepare('DELETE FROM owned_background WHERE session_id = ?').run(id); }

  validateHandoff(id, sessionId = null, byPid = null) {
    return this.gated(() => {
      const d = this.delivery(id);
      return !!(d && d.status === 'handed_over' && (sessionId == null || d.session_id === sessionId) &&
        (byPid == null || Number(d.claimed_by) === Number(byPid)) && d.claim_epoch === remoteStopEpoch(this.dir));
    });
  }
  /// 'ok' | 'revoked' | 'unknown'. Unknown only when the gateway could not be asked in time: the hand-over is then neither
  /// executed nor failed - its consumer gives it back with returnHandoff (review N1).
  handoffState(id, sessionId = null, byPid = null) {
    if (this.validateHandoff(id, sessionId, byPid)) return 'ok';
    return this.lastGate?.hold && !this.lastGate.confirmed ? 'unknown' : 'revoked';
  }
  /// A mod hand-over that provably did not enter - our own consumer held it because Remote could not be checked - goes back
  /// in line with its yes intact. STOP is observed first under the same lock, so a revoked yes is never restored.
  returnHandoff(id, { sessionId = null, byPid = null } = {}) {
    return this.tx('bridge_return', () => {
      this.observeStop();
      const d = this.delivery(id);
      if (!d || d.status !== 'handed_over' || d.via !== 'mod' || d.started_at != null || d.claim_epoch !== remoteStopEpoch(this.dir) ||
          (sessionId != null && d.session_id !== String(sessionId)) || (byPid != null && Number(d.claimed_by) !== Number(byPid))) return null;
      this.db.prepare("UPDATE deliveries SET status = 'pending', delivered_at = NULL, via = NULL, claimed_by = NULL, claim_epoch = NULL, error = ? WHERE id = ? AND status = 'handed_over'")
        .run('held: Computer MCP Remote could not be checked when it was due - it waits for its turn again', d.id);
      if (d.approval_id) this.db.prepare("UPDATE approvals SET status = 'approved', used_at = NULL WHERE id = ? AND status = 'used'").run(d.approval_id);
      this.signal(d.session_id);
      return this.delivery(d.id);
    });
  }

  /// Atomically hand a pending delivery to one hook and consume its approval in the same transaction.
  /// The chat's next hook event confirms receipt; a failed hand-over never reuses its yes.
  claim(sessionId, via, claimedBy = null, deliveryId = null) {
    const pre = this.remoteBeforeLock();
    return this.tx('bridge_claim', () => {
      this.observeStop();
      const held = existsSync(join(this.dir, 'mod-off')) ? 'mod delivery is switched off' : remoteHold(this.dir, { network: false }) || pre?.hold;
      if (held) {
        this.observeStop(); // STOP may have arrived since the first read
        this.db.prepare("UPDATE deliveries SET error = ? WHERE session_id = ? AND status = 'pending'").run(held, String(sessionId));
        return null;
      }
      // review 8/11 #1: a turn the postbud started for delivery N takes N - if it is still that chat's oldest waiting one
      const d = deliveryId != null ? (this.pendingFor(sessionId)?.id === Number(deliveryId) ? this.pendingFor(sessionId) : null) : this.pendingFor(sessionId);
      if (!d) return null;
      if (d.blocked_kind === 'stale') return null;             // RC3 step 6: held for the owner's decision - and the later ones behind it
      // delta review D5/N7: over 6 h old at the moment it would go in - open chat or closed, any way in - it is held, not handed over
      if (this.isStale(d)) { this.markStale(d, this.session(sessionId), `at the hand-over (${via})`); return null; }
      // delta review M1: it waits out its short pause after an API error (retry_at) - and the later ones wait behind it, in order
      if (Number(d.retry_at) > now()) return null;
      // 8/11 (#83): an approval travels only while it is valid - approved, not used, not expired. Otherwise the delivery fails
      // with the reason (ChatGPT sees it) and the chat never receives a yes that no longer holds.
      if (d.approval_id) {
        this.expireApprovals();
        const a = this.approval(d.approval_id);
        if (!a || a.status !== 'approved') { this.fail(d.id, `approval ${d.approval_id} is ${a ? a.status : 'unknown'} - not handed over`); return null; }
      }
      // M1: handed over again after its pause - the pause and its «tried again at» receipt go (the attempt count stays)
      const r = this.db.prepare(`UPDATE deliveries SET status = 'handed_over', delivered_at = ?, via = ?, claimed_by = ?, claim_epoch = ?, error = NULL,
        blocked_at = CASE WHEN retry_at IS NOT NULL THEN NULL ELSE blocked_at END, blocked_kind = CASE WHEN retry_at IS NOT NULL THEN NULL ELSE blocked_kind END,
        blocked_reason = CASE WHEN retry_at IS NOT NULL THEN NULL ELSE blocked_reason END, retry_at = NULL WHERE id = ? AND status = 'pending'`).run(now(), via, claimedBy, remoteStopEpoch(this.dir), d.id);
      this.signal(sessionId);
      if (r.changes !== 1) return null;
      if (d.approval_id) this.db.prepare("UPDATE approvals SET status = 'used', used_at = ? WHERE id = ? AND status = 'approved'").run(now(), d.approval_id);
      // Also catch a legacy/uncoordinated writer that changed the file during
      // this transaction. Coordinated STOP writers wait on our SQLite lock.
      // Files and PIDs only: a STOP, a close or Remote off is certain, never a late answer (review N1).
      this.observeStop();
      if (remoteHold(this.dir, { network: false })) {
        if (this.delivery(d.id).status === 'handed_over') this.release(d.id, 'Remote closed before hand-over');
        return null;
      }
      if (this.delivery(d.id).status !== 'handed_over') return null;
      // K1 #791 (closeHandled): what ChatGPT took and answered leaves the queue - only once C's STOP re-check above has let
      // the hand-over stand, so a hand-over STOP takes back never closes anything
      this.closeHandled(d);
      return this.delivery(d.id);
    });
  }

  // ---------- approvals (8/11, #83) ----------
  /// The session comes from the chat's own hook, never from what the agent writes; one pending request per exact action.
  requestApproval({ sessionId, itemId = null, action, risk = 'medium', why = '', ttlMs = null }) {
    const text = String(action || '').trim().slice(0, 2000);
    if (!text) return null;
    const level = ['low', 'medium', 'high'].includes(risk) ? risk : 'medium';
    const sha = createHash('sha256').update(text).digest('hex');
    this.expireApprovals();
    const same = this.db.prepare("SELECT * FROM approvals WHERE session_id = ? AND action_sha = ? AND status = 'pending'").get(String(sessionId), sha);
    if (same) return same;
    const id = `apr_${randomBytes(5).toString('hex')}`;
    this.db.prepare('INSERT INTO approvals (id, item_id, session_id, action, action_sha, risk, why, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, itemId ? Number(itemId) : null, String(sessionId), text, sha, level, clip(why || '', 500), now(), now() + (ttlMs ?? (level === 'high' ? 15 : 30) * 60_000));
    if (itemId) this.db.prepare("UPDATE items SET kind = 'question' WHERE id = ?").run(Number(itemId));
    return this.approval(id);
  }
  approval(id) { return this.db.prepare('SELECT * FROM approvals WHERE id = ?').get(String(id)) || null; }
  approvalForItem(itemId) { this.expireApprovals(); return this.db.prepare('SELECT * FROM approvals WHERE item_id = ? ORDER BY created_at DESC LIMIT 1').get(Number(itemId)) || null; }
  /// 9/12 (R9 lock): the open approval request an item waits on, for a TIMER (the events' pump, every 3 s): the answer approvalForItem
  /// gives (the item's newest request, only while it is pending) without its write - expireApprovals is a BEGIN IMMEDIATE, 5 s on the
  /// gateway's thread when a hook holds the lock. A request that has run out reads as no request, as the update would have marked it.
  openApprovalFor(itemId) {
    const a = this.db.prepare('SELECT * FROM approvals WHERE item_id = ? ORDER BY created_at DESC LIMIT 1').get(Number(itemId));
    return a && a.status === 'pending' && a.expires_at >= now() ? a : null;
  }
  /// `write: false` (a timer that only DRAWS - the board): the requests that have run out are left out instead of marked, so no
  /// write transaction (expireApprovals = observeStop = BEGIN IMMEDIATE) is taken on the gateway's one thread. The same rows: the
  /// update marks `expires_at < now` and this leaves them out.
  approvalsPending({ write = true } = {}) {
    if (write) { this.expireApprovals(); return this.db.prepare("SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at").all(); }
    return this.db.prepare("SELECT * FROM approvals WHERE status = 'pending' AND expires_at >= ? ORDER BY created_at").all(now());
  }
  expireApprovals() { this.observeStop(); this.db.prepare("UPDATE approvals SET status = 'expired' WHERE status IN ('pending', 'approved') AND expires_at < ?").run(now()); }
  /// The owner's decision: only on a pending, unexpired request, only with the hash of the action they were shown, once. An approval
  /// is then valid for 15 minutes at most (or less, if the request expires sooner) - long enough to reach the chat, no longer.
  decideApproval({ id, decision, actionSha, words = '', decidedBy = '' }) {
    this.expireApprovals();
    const a = this.approval(id);
    if (!a) throw new Error(`no approval ${id}`);
    if (a.status !== 'pending') throw new Error(`approval ${id} is ${a.status} - nothing decided`);
    const given = String(actionSha || '').trim().toLowerCase();
    if (given.length < 8 || !a.action_sha.startsWith(given)) throw new Error('action_sha does not match the action that was asked for - read the exact action to the person again');
    if (!['approve', 'deny'].includes(decision)) throw new Error('decision must be approve or deny');
    if (decision === 'approve' && !String(words).trim()) throw new Error("an approval needs the person's own words");
    const r = this.db.prepare("UPDATE approvals SET status = ?, decided_at = ?, decided_by = ?, words = ?, expires_at = MIN(expires_at, ?) WHERE id = ? AND status = 'pending' AND expires_at >= ?")
      .run(decision === 'approve' ? 'approved' : 'denied', now(), clip(decidedBy, 120), clip(words, 500), now() + 15 * 60_000, String(id), now());
    if (r.changes !== 1) throw new Error(`approval ${id} was decided or expired a moment ago`);
    return this.approval(id);
  }
  /// Atlas D2: an approval for ONE task to ONE chat. Its action_sha is the task's own hash (sha256 of the board's canonical form,
  /// computed by the gateway), its action the exact text the chat will get. One pending request per chat + hash.
  requestTaskApproval({ sessionId, taskId, action, hash, risk = 'medium' }) {
    const text = String(action || '').trim();
    if (!text || text.length > 19_000) throw new Error('the task text is too long to send with its approval (over 19 000 characters) - shorten it on the board');   // = tasks.js MAX_ACTION
    if (!/^[0-9a-f]{64}$/.test(String(hash))) throw new Error('not a task hash');
    this.expireApprovals();
    const same = this.db.prepare("SELECT * FROM approvals WHERE session_id = ? AND action_sha = ? AND status = 'pending'").get(String(sessionId), hash);
    if (same) return same;
    const id = `apr_${randomBytes(5).toString('hex')}`, level = ['low', 'medium', 'high'].includes(risk) ? risk : 'medium';
    this.db.prepare('INSERT INTO approvals (id, item_id, session_id, action, action_sha, risk, why, created_at, expires_at, task_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, null, String(sessionId), text, hash, level, 'opgave fra tavlen', now(), now() + (level === 'high' ? 15 : 30) * 60_000, String(taskId));
    return this.approval(id);
  }
  /// #347 joint e2e (5.7): the delivery of an approved task, its approval link and its task link in ONE transaction. Written
  /// one by one, a hard stop between them (SIGKILL, power) left a delivery without its task link - a new process then asked for
  /// the same task again, and a second yes would have sent it twice.
  /// Review of ea6a070 M3: a database busy past busy_timeout is retried (as reportTurn does), so a held lock does not burn the yes.
  sendTask({ sessionId, instruction, approvalId, taskId, hash, sentBy }, tries = 4) {
    for (let i = 1; ; i++) {
      try {
        this.db.exec('BEGIN IMMEDIATE');
        try {
          const d = this.send({ sessionId, instruction, approvalId, repeat: true, sentBy });
          this.linkApproval(approvalId, d.id);
          this.linkTask({ deliveryId: d.id, taskId, hash, approvalId });
          this.db.exec('COMMIT');
          return d;
        } catch (e) { try { this.db.exec('ROLLBACK'); } catch { /* none */ } throw e; }
      } catch (e) {
        if (i >= tries || !/locked|busy/i.test(String(e?.message))) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250 * i);
      } finally {
        // review M1: send() raised the chat's signal inside the transaction; after a COMMIT it is right, after a ROLLBACK the file
        // would say "a delivery waits" for one that does not exist - signal() reads the committed queue and sets or clears it
        this.signal(sessionId);
      }
    }
  }
  /// Deliveries of a task by its approvals' own record (approvals.task_id) - also one whose task link is missing.
  taskDeliveriesByApproval(taskId) {
    return this.db.prepare('SELECT d.*, a.action_sha AS a_hash FROM deliveries d JOIN approvals a ON a.id = d.approval_id WHERE a.task_id = ? ORDER BY d.id').all(String(taskId));
  }
  linkTask({ deliveryId, taskId, hash, approvalId }) {
    this.db.prepare('INSERT OR IGNORE INTO task_links (delivery_id, task_id, task_hash, approval_id, created_at) VALUES (?,?,?,?,?)').run(Number(deliveryId), String(taskId), String(hash), approvalId || null, now());
    return this.taskLink(deliveryId);
  }
  taskLink(deliveryId) { return this.db.prepare('SELECT * FROM task_links WHERE delivery_id = ?').get(Number(deliveryId)) || null; }
  taskLinksFor(taskId) { return this.db.prepare('SELECT * FROM task_links WHERE task_id = ? ORDER BY delivery_id').all(String(taskId)); }
  taskLinksDue(at = now()) { return this.db.prepare('SELECT * FROM task_links WHERE done_at IS NULL AND next_at <= ? ORDER BY delivery_id').all(at); }
  /// The card accepted (or already had, or refused as stale/not allowed) this state: never offered again.
  taskSent(deliveryId, { state, at, rank, accepted }) {
    if (accepted) this.db.prepare('UPDATE task_links SET sent_state = ?, sent_at = ?, sent_rank = MAX(sent_rank, ?), attempts = 0, last_error = NULL, next_at = 0, first_fail_at = NULL WHERE delivery_id = ?').run(state, at, rank, Number(deliveryId));
    else this.db.prepare('UPDATE task_links SET sent_rank = MAX(sent_rank, ?), last_error = ? WHERE delivery_id = ?').run(rank, `the board refused ${state} (stale or not allowed)`, Number(deliveryId));
  }
  taskRetry(deliveryId, error, nextAt) { this.db.prepare('UPDATE task_links SET attempts = attempts + 1, last_error = ?, next_at = ?, first_fail_at = COALESCE(first_fail_at, ?) WHERE delivery_id = ?').run(clip(error, 300), nextAt, now(), Number(deliveryId)); }
  taskDone(deliveryId, reason) { this.db.prepare('UPDATE task_links SET done_at = ?, done_reason = ? WHERE delivery_id = ? AND done_at IS NULL').run(now(), clip(reason, 200), Number(deliveryId)); }
  linkApproval(id, deliveryId) { this.db.prepare('UPDATE approvals SET delivery_id = ? WHERE id = ?').run(Number(deliveryId), String(id)); }
  /// The chat had a new hook event after a hand-over by a HOOK: it received the instruction and went on.
  /// (A hand-over to the mod is confirmed by the mod itself, when the prompt has entered - see modDone.)
  confirmHandedOver(sessionId) {
    const rows = this.db.prepare("SELECT * FROM deliveries WHERE session_id = ? AND status = 'handed_over' AND COALESCE(via, '') != 'mod'").all(String(sessionId));
    for (const d of rows) {
      this.db.prepare("UPDATE deliveries SET status = 'confirmed', confirmed_at = ? WHERE id = ? AND status = 'handed_over'").run(now(), d.id);
      if (d.item_id) this.closeItem(d.item_id, `instruction #${d.id} confirmed by the chat (${d.via})`);
    }
    return rows.length;
  }
  /// Codex has no next hook: a successful `codex exec resume` run is the confirmation.
  confirmDelivery(id) {
    const d = this.delivery(id);
    if (!d || !['pending', 'handed_over'].includes(d.status)) return null;
    this.db.prepare("UPDATE deliveries SET status = 'confirmed', delivered_at = COALESCE(delivered_at, ?), confirmed_at = ? WHERE id = ?").run(now(), now(), d.id);
    if (d.item_id) this.closeItem(d.item_id, `instruction #${d.id} confirmed (${d.via || 'codex-resume'})`);
    this.closeHandled(d);                                    // #791: Codex has no hand-over step - confirmed is when it is handled
    return this.delivery(d.id);
  }
  // ---------- direct delivery into the chat's own window: the Computer MCP mod (8/11) ----------
  // The mod runs inside the chat's own Claude Code process and submits the instruction there as the owner's prompt
  // ($.prompt.submit, asUser): the same window, the same session, no second process. It watches a signal file
  // (cheap) and asks this bridge to claim; the claim is atomic, so a delivery enters exactly once.
  /// Delta review M2 (cf1b83a): the file says «the mod can take something NOW». A held old one (the owner decides; nothing behind it can
  /// go first), one that waits out its pause after an API error (retry_at) and a chat that waits for its limit to reset raise no file:
  /// the mod polls at its normal 30-s beat then, not at every 2-s check (a node process each) until it is decided or over.
  signal(sessionId) {
    const f = join(this.dir, 'inbox', String(sessionId).replace(/[^0-9a-zA-Z-]/g, ''));
    try {
      const d = this.pendingFor(sessionId);
      if (d && d.blocked_kind !== 'stale' && !(Number(d.retry_at) > now()) && !this.limitedNow(this.session(sessionId))) { mkdirSync(join(this.dir, 'inbox'), { recursive: true, mode: 0o700 }); writeFileSync(f, '', { mode: 0o600 }); }
      else unlinkSync(f);
    } catch { /* absent already */ }
  }
  /// Raise the chat's signal file without a delivery: its mod checks in at once (it is cleared by that check).
  poke(sessionId) {
    try { mkdirSync(join(this.dir, 'inbox'), { recursive: true, mode: 0o700 }); writeFileSync(join(this.dir, 'inbox', String(sessionId).replace(/[^0-9a-zA-Z-]/g, '')), '', { mode: 0o600 }); } catch { /* best effort */ }
  }
  modBeat(sessionId, pid) { this.db.prepare('UPDATE sessions SET mod_at = ?, mod_pid = ? WHERE session_id = ?').run(now(), Number(pid) || null, String(sessionId)); }
  /// A mod that beat in the last 90 s is alive in that chat - and it counts only while it is not wedged (K2, RC4): a mod that
  /// holds a prompt that never goes in must not keep the hooks and the postbud standing aside (#578, 11-12/11).
  modActive(s, within = 90_000) { return !!(s && s.mod_at && now() - s.mod_at < within) && !this.wedgedHolds(s).length; }
  /// K2 (RC4, DIAGNOSE-722 T9a/T9b): a hand-over the chat's mod took more than 15 min ago and that has still not entered, while
  /// the chat shows no sign of working (its conversation not written for 10 min - a working chat's turn can be long, and a
  /// prompt queued behind it waits for the turn to end: that is not wedged). Optionally only those one process holds.
  /// Review B11 F2: never one that already entered (mod-enter), and never while Claude Code lists the chat as working - a long
  /// turn that writes nothing to the main conversation (waiting 30 min for a subagent) is not wedged; its queued prompt goes in
  /// when the turn ends. The process list is only asked for a hold that is old and quiet (rare), and a list that cannot be read
  /// leaves the quiet rule alone.
  wedgedHolds(s, pid = null) {
    if (!s) return [];
    const rows = this.db.prepare("SELECT * FROM deliveries WHERE session_id = ? AND status = 'handed_over' AND via = 'mod' AND entered_at IS NULL AND delivered_at < ?").all(String(s.session_id), now() - MOD_HOLD_MS)
      .filter(d => pid == null || Number(d.claimed_by) === Number(pid));
    if (!rows.length) return [];
    let wrote = 0; try { wrote = s.transcript ? statSync(s.transcript).mtimeMs : 0; } catch { wrote = 0; }
    if (now() - wrote <= MOD_QUIET_MS) return [];
    if ((liveClaudeSessions({ maxAgeMs: 30_000 }) || []).some(l => l.sessionId === s.session_id && l.status === 'busy')) return [];
    return rows;
  }
  /// Review B11 F1: the chat's turn ended on an API error (Claude Code runs StopFailure INSTEAD of Stop then - a usage limit,
  /// overloaded, auth). A delivery a hook handed over in that turn (the wake started it, or the Stop hook carried it on) that the
  /// chat shows no sign of having worked on - no answer and no tool call after the hand-over in its conversation, only the error -
  /// never ran: it goes back to pending with its yes intact (an approval it used is approved again), its wakes start over, and
  /// after a usage limit it is woken once the limit has reset. One the chat DID work on stays where it is, with a reason.
  /// -> { back: [...], kept: [...], failed: [...] } (M1: failed = its third API error that is no limit)
  returnUnstarted(sessionId, transcript, { limit = null, error = 'api error' } = {}) {
    // delta review N4: the mod's hand-over too, once it ENTERED the turn (entered_at, or confirmed by mod-done) - also one the sweep
    // called started only because its conversation shows it entered (entering is not working on it: the chat's answer decides below)
    const rows = this.db.prepare(`SELECT * FROM deliveries WHERE session_id = ? AND completed_at IS NULL AND COALESCE(blocked_kind, '') != 'answer'
      AND (started_at IS NULL OR via = 'mod' AND started_evidence LIKE 'its conversation shows delivery #%')
      AND (status = 'handed_over' AND COALESCE(via, '') IN ('prompt-hook', 'stop-hook') OR via = 'mod' AND (status = 'confirmed' OR status = 'handed_over' AND entered_at IS NOT NULL))`).all(String(sessionId));
    const out = { back: [], kept: [], failed: [] };
    if (!rows.length) return out;
    const recs = transcript && existsSync(transcript) ? tailLines(transcript, 2 * 1024 * 1024).map(json).filter(Boolean) : [];
    const at = (o) => (o?.timestamp ? Date.parse(o.timestamp) : NaN);
    for (const d of rows) {
      const mod = d.via === 'mod', from = mod ? Number(d.entered_at || d.delivered_at) : Number(d.delivered_at);
      // an answer or a tool call AFTER the hand-over (the mod's: after it entered) - never the error message itself (isApiErrorMessage,
      // or the limit text). Delta review N3: strictly after - the chat's answer to the turn BEFORE (written a moment before the Stop
      // hook carried this one in) is not work on it
      const worked = recs.some(o => at(o) > from && o.type === 'assistant' && !o.isApiErrorMessage && !LIMIT.test(userText(o)) &&
        (Array.isArray(o.message?.content) ? o.message.content.some(c => c?.type === 'tool_use' || (c?.type === 'text' && String(c.text || '').trim())) : !!String(o.message?.content || '').trim()));
      const waits = limitWaits(limit, now()), counted = !!limit && !waits;   // runde 5: a limit with no time read counts as a try
      const err = counted ? `${clip(String(error), 24)}, no reset time` : clip(String(error), 40);
      if (worked && mod) continue;                              // the mod's: it ran - its receipt goes on as before (it may be an earlier turn's)
      if (worked) {
        this.db.prepare("UPDATE deliveries SET blocked_at = COALESCE(blocked_at, ?), blocked_kind = 'delivery', blocked_reason = ? WHERE id = ?")
          .run(now(), `the chat started on it, then its turn ended on an API error (${err}) - ${limit ? `after the reset (${hm(limit.until)}) ` : ''}it must be continued in the chat (the owner or ChatGPT: «fortsæt»), not sent again`, d.id);
        out.kept.push(d.id); continue;
      }
      // Delta review M1 (cf1b83a): an API error that is no limit (an expired login, overloaded, a server error) counts as one attempt -
      // it is given back and waits out a short pause (retry_at, its receipt says when), and the third ends it: failed, with the reason,
      // for the owner. Never again round and round (the mod went in 5 of 5 times with an expired login). A limit whose reset time was
      // read counts no attempt: its reset is the wait, and it is woken then.
      // Runde 5 (mini-check M1): a limit whose reset was NOT read (limitWaits: N8's 5-min guess, an unreadable or passed time) counts
      // like an error - its wait is the later of the pause and the guessed lock, and the third ends it for the owner
      const tries = waits ? Number(d.attempts) || 0 : (Number(d.attempts) || 0) + 1;
      if (!waits && tries >= API_ERROR_TRIES) {
        const why = `handed over ${tries} times, and each turn ended on an API error (${err}) before the chat ${mod ? 'answered' : 'started on it'} - not tried again; fix the cause${/auth|oauth|login/i.test(err) ? ' (an expired login: /login in the chat)' : counted ? ' (a limit that names no reset time - usage credits, a blocked model or a spend cap: the error is in the chat)' : ''} and send it again`;
        if (!this.db.prepare(`UPDATE deliveries SET status = 'failed', failed_at = ?, attempts = ?, claimed_by = NULL, claim_epoch = NULL, started_at = NULL, started_evidence = NULL,
          entered_at = NULL, confirmed_at = NULL, returned_at = NULL, retry_at = NULL, blocked_at = ?, blocked_kind = 'delivery', blocked_reason = ?, error = ? WHERE id = ? AND status = ?`)
          .run(now(), tries, now(), clip(why, 300), clip(why, 300), d.id, d.status).changes) continue;
        // the record says what happened: not «used» for an action that never ran (as release() does)
        if (d.approval_id) this.db.prepare("UPDATE approvals SET status = 'dropped' WHERE id = ? AND status = 'used'").run(d.approval_id);
        out.failed.push(d.id);
      } else {
        const retryAt = waits ? null : Math.max(now() + API_ERROR_PAUSE_MS, counted ? Number(limit.until) + 60_000 : 0);
        const why = clip(`handed over${mod ? ' and entered' : ''}, but the chat's turn ended on an API error (${err}) before it ${mod ? 'answered' : 'started on it'} - back in line; ${waits ? limitWhen(limit) : `it is tried again at ${hm(retryAt)} (attempt ${tries} of ${API_ERROR_TRIES})`}`, 300);
        // N4: the mod's comes back as never entered (entered_at and its confirmation go; returned_at lifts the mod's own mark once).
        // Its wakes: after a limit with its time read they start over; after an error its pause is the wait (woken_at goes, wake_count
        // stays - at most 3). The pause has a receipt (blocked, kind 'delivery'): the overview calls it the system's while tries are left.
        // Runde 5: mod_returns counts the mod's give-backs in the queue itself (its cap survives a restart of the chat process).
        if (!this.db.prepare(`UPDATE deliveries SET status = 'pending', delivered_at = NULL, via = NULL, claimed_by = NULL, claim_epoch = NULL, started_at = NULL, started_evidence = NULL,
          entered_at = NULL, confirmed_at = NULL, returned_at = CASE WHEN ? THEN ? ELSE returned_at END, mod_returns = COALESCE(mod_returns, 0) + ?, woken_at = NULL, wake_count = CASE WHEN ? THEN 0 ELSE wake_count END,
          attempts = ?, retry_at = ?, blocked_at = ?, blocked_kind = ?, blocked_reason = ?, error = ?, given_back_at = ? WHERE id = ? AND status = ?`)
          .run(mod ? 1 : 0, now(), mod ? 1 : 0, waits ? 1 : 0, tries, retryAt, retryAt ? now() : null, retryAt ? 'delivery' : null, retryAt ? why : null, why, now(), d.id, d.status).changes) continue;
        if (d.approval_id) this.db.prepare("UPDATE approvals SET status = 'approved', used_at = NULL WHERE id = ? AND status = 'used'").run(d.approval_id);
        out.back.push(d.id);
      }
      // the question it answers is unanswered again (mod-done closed it when the prompt entered)
      if (mod && d.item_id) this.db.prepare("UPDATE items SET status = 'taken', closed_at = NULL, close_reason = NULL WHERE id = ? AND status = 'closed' AND close_reason LIKE ?").run(d.item_id, `instruction #${d.id} entered%`);
      this.recarry(d.session_id, this.delivery(d.id));
    }
    this.signal(sessionId);
    return out;
  }
  /// Give such a hold back: pending again (at most 3 times - then failed, a final state ChatGPT sees), with the reason. Its
  /// prompt, if it ever leaves Claude Code's queue, is dropped by the mod's own check at that moment (mod-validate: the yes is
  /// no longer held by that process) - so it can never run twice.
  releaseWedged(s, pid = null, except = null) {
    return this.wedgedHolds(s, pid).filter(d => d.id !== except).map(d => this.release(d.id, `the chat's mod held it for ${Math.round((now() - d.delivered_at) / 60000)} min and it did not enter (not entered within 15 min, the chat showed no sign of working)`)).filter(Boolean);
  }
  /// Review B11 F2/F4: the chat's mod is about to let the prompt in (its prompt.submit handler, when Claude Code dispatches it):
  /// valid AND not entered before - then entered_at is set, in the same lock. A second copy of the same delivery (a let-go
  /// prompt that left the queue late, two copies drained at once, a mod in a new process) is refused here: 'ok' | 'entered' |
  /// 'revoked' | 'unknown'. From entered_at on, release() never gives the delivery back, whatever reaches the bridge first.
  modEnter(id, byPid = null) {
    let v = 'revoked';
    const ok = this.gated(() => {
      const d = this.delivery(id);
      if (d?.entered_at) { v = 'entered'; return false; }
      // delta review D5/N7: checked again HERE, where the queued prompt would go in (it may have waited hours behind a long turn) -
      // over 6 h old, it is put back in line and held for the owner; the mod drops this prompt
      if (d && d.status === 'handed_over' && d.via === 'mod' && (byPid == null || Number(d.claimed_by) === Number(byPid)) && this.isStale(d)) {
        this.markStale(d, this.session(d.session_id), 'its prompt was about to enter'); v = 'stale'; return false;
      }
      if (!this.validateHandoff(id, null, byPid)) return false;
      v = this.db.prepare("UPDATE deliveries SET entered_at = ?, returned_at = NULL WHERE id = ? AND status = 'handed_over' AND entered_at IS NULL").run(now(), Number(id)).changes === 1 ? 'ok' : 'entered';
      return v === 'ok';
    });
    if (ok) return 'ok';
    return v === 'entered' || v === 'stale' ? v : this.lastGate?.hold && !this.lastGate.confirmed ? 'unknown' : 'revoked';
  }
  /// The prompt entered the chat: delivered, confirmed by the chat's own engine. `byPid` (security review 8/11 #3): when the
  /// hook is asked from outside, only the chat process that claimed it may say so.
  modDone(id, byPid = null) {
    return this.gated(() => {
      const d = this.delivery(id);
      if (!this.validateHandoff(id, null, byPid) || !d || d.via !== 'mod') return null;
      if (byPid != null && Number(d.claimed_by) !== Number(byPid)) return null;
      this.db.prepare("UPDATE deliveries SET status = 'confirmed', confirmed_at = ? WHERE id = ? AND status = 'handed_over'").run(now(), d.id);
      if (d.item_id) this.closeItem(d.item_id, `instruction #${d.id} entered the chat as the owner's prompt (mod)`);
      return this.delivery(d.id);
    }, { unknown: 'allow' }) || null;
  }
  /// The prompt did not enter (refused, or its chat is gone): back to pending, at most 3 times.
  release(id, reason) {
    const d = this.delivery(id);
    if (!d || d.status !== 'handed_over') return null;
    // review B11 F2: a prompt the mod let in (entered_at) RAN - a drop of a later copy, or a drop that reaches the bridge before
    // the mod-done of the copy that went in, never gives it back (it would run again, or fail with «a new request is needed»)
    if (d.entered_at) return null;
    // security review 8/11 #2: back in the line, it has not started and not finished - no receipt from another turn stays on it
    this.db.prepare('UPDATE deliveries SET started_at = NULL, started_evidence = NULL, completed_at = NULL, answered_at = NULL, outcome_item = NULL, outcome_text = NULL WHERE id = ?').run(d.id);
    // delta review N1: an approval is used ONCE. Whether a dropped hand-over entered or not cannot always be known, so it is
    // never handed over again - it fails with the reason, and ChatGPT asks the chat for a new request (no double, ever).
    if (d.approval_id) {
      // Runde J (I4): failed_at = now - the blocker event is dated by when it FAILED (blockersSince), not when it was made
      this.db.prepare("UPDATE deliveries SET status = 'failed', error = ?, claimed_by = NULL, failed_at = ? WHERE id = ? AND status = 'handed_over'")
        .run(`approval ${d.approval_id}: the hand-over did not complete (${clip(reason || '', 120)}) - not repeated; a new request is needed`, now(), d.id);
      // the record says what happened: not "used" for an action that may never have run (delta review 2)
      this.db.prepare("UPDATE approvals SET status = 'dropped' WHERE id = ? AND status = 'used'").run(d.approval_id);
      this.recarry(d.session_id, this.delivery(d.id));       // G1: it never reached the chat - its questions are unanswered again (I: R1-R3)
      this.signal(d.session_id);
      return this.delivery(d.id);
    }
    const n = (Number(d.attempts) || 0) + 1;
    // Runde J (I4): a third failure is dated by when it FAILED - a subscription made after the delivery but before the failure
    // still gets its blocker event (blockersSince reads failed_at before created_at). A handed-over delivery never had one.
    this.db.prepare("UPDATE deliveries SET status = ?, attempts = ?, error = ?, claimed_by = NULL, failed_at = ? WHERE id = ? AND status = 'handed_over'")
      .run(n >= 3 ? 'failed' : 'pending', n, clip(reason || '', 300), n >= 3 ? now() : null, d.id);
    this.recarry(d.session_id, this.delivery(d.id));         // G1: the same, back to pending or failed (I: R1-R3)
    this.signal(d.session_id);
    return this.delivery(d.id);
  }
  /// A delivery the mod took in a chat process that is gone: the transcript decides. The instruction is in it
  /// -> it entered, confirm; it is not -> it never entered, back to pending (no loss, no double).
  recoverMod(sessionId, transcript, currentPid) {
    const rows = this.db.prepare("SELECT * FROM deliveries WHERE session_id = ? AND status = 'handed_over' AND via = 'mod'").all(String(sessionId));
    const out = [];
    for (const d of rows) {
      if (d.claimed_by && Number(d.claimed_by) === Number(currentPid)) continue;              // still queued in this very process
      if (d.claimed_by && pidAlive(d.claimed_by) && Number(d.claimed_by) !== Number(currentPid)) continue; // another live process holds it
      // K2 (RC5): only a prompt that ENTERED confirms - one that only waited in Claude Code's queue never ran (#578); the mod's
      // own record that it let the prompt in (entered_at, review B11 F2) is that proof too
      const seen = !!d.entered_at || transcriptHas(transcript, d.id);
      out.push(seen ? this.modDone(d.id) : this.release(d.id, transcriptQueued(transcript, d.id) ? 'queued in its chat, never entered before the chat process ended' : 'its chat process ended before the prompt entered'));
    }
    return out.filter(Boolean);
  }
  // ---------- the postbud: waking an idle chat that has no mod (8/11) ----------
  // A Claude Code session that runs the Computer MCP mod as "postbud" sends an idle registered chat a short peer
  // message (Claude Code's own session.send - what the SendMessage tool does). That starts a turn there; the chat's own
  // prompt hook then takes the approved instruction (atomically, once) into that same session. The wake message never
  // carries the instruction itself, so it cannot arrive twice. Only: pending, Claude, registered, live and IDLE, no mod
  // of its own, not pinged in the last 5 minutes.
  wakeList({ live = [], onlyLabelPrefix = null } = {}) {
    const rows = this.db.prepare(`SELECT * FROM deliveries WHERE status = 'pending' AND agent = 'claude' ORDER BY ${QK}, id`).all();
    const out = [], seen = new Set();
    for (const d of rows) {
      if (seen.has(d.session_id)) continue;                   // one wake per chat, always for its OLDEST waiting delivery (review #1)
      seen.add(d.session_id);
      if (d.woken_at && d.woken_at >= now() - 5 * 60_000) continue;   // woken for it recently: wait, never skip ahead to a newer one
      if ((Number(d.wake_count) || 0) >= WAKE_CAP) continue;   // K2 (RC2 step 2): 3 wakes that started nothing - no 4th (a blocked receipt says why)
      if (d.blocked_kind === 'stale') continue;                 // RC3 step 6: held for the owner's decision
      if (Number(d.retry_at) > now()) continue;                // delta review M1: it waits out its short pause after an API error
      if (!this.gateOf(d).open) continue;                       // #128: it waits for another instruction - nothing to wake for yet
      if (!UUID.test(d.session_id)) continue;                   // security review #6: only a real session id is ever woken
      const s = this.session(d.session_id), l = live.find(x => x.sessionId === d.session_id);
      if (!s || !l || l.status !== 'idle' || this.modActive(s)) continue;
      if (this.limitedNow(s)) continue;                         // K2 (RC2 step 3): not before its usage limit has reset (+60 s)
      if (onlyLabelPrefix && !String(s.label || '').startsWith(onlyLabelPrefix)) continue;
      // delta review D5/N7: an open, idle chat is not woken for an instruction over 6 h old either - it is held for the owner
      if (this.isStale(d)) { this.markStale(d, s, 'a wake would start it'); continue; }
      out.push({ delivery: d.id, sessionId: d.session_id, label: s.label || null });
    }
    return out;
  }
  /// A CLOSED registered chat with an approved instruction waiting (no process holds it): the postbud may continue it in
  /// the background under the same id (`claude --bg --resume`), one at a time, at most every 10 minutes per chat.
  /// K2 (RC3 step 5, DIAGNOSE-722 T6): still one at a time, but each closed chat for its OWN oldest waiting delivery, and a chat
  /// whose reopen was claimed in the last 2 minutes, that waits after a failed reopen (2 -> 10 min) or that is «kan ikke nås» is
  /// skipped - so one that cannot be reopened never holds the others back (until 12/11 the globally oldest chat's was the
  /// only one ever offered, every round).
  resumeList({ live = [], onlyLabelPrefix = null } = {}) {
    const busyResuming = this.db.prepare('SELECT session_id FROM sessions WHERE resumed_at IS NOT NULL').all().some(r => live.some(x => x.sessionId === r.session_id));
    if (busyResuming) return [];                               // one at a time
    const rows = this.db.prepare(`SELECT * FROM deliveries WHERE status = 'pending' AND agent = 'claude' ORDER BY ${QK}, id`).all();
    const seen = new Set();
    for (const d of rows) {
      if (seen.has(d.session_id)) continue;                     // its OWN oldest waiting delivery decides (FIFO per chat)
      const s = this.session(d.session_id);
      if (!s || live.some(x => x.sessionId === d.session_id)) continue;
      seen.add(d.session_id);
      if (!this.gateOf(d).open) continue;                       // #128: gated - no reopening for it yet
      if (!UUID.test(d.session_id)) continue;                   // security review #6: never "--resume <something that reads as a flag>"
      // RC3 step 6: an instruction older than 6 h is not run by a background reopen - it is held, and shown to the owner to decide
      if (d.blocked_kind === 'stale' || this.isStale(d)) { this.markStale(d, s); continue; }
      if (s.resumed_at && now() - s.resumed_at < 10 * 60_000) continue;
      if (s.opening_at && now() - s.opening_at < 2 * 60_000) continue;   // its one reopen claim is held (claimOpen)
      if (onlyLabelPrefix && !String(s.label || '').startsWith(onlyLabelPrefix)) continue;
      if ((Number(s.resume_attempts) || 0) >= 3) { this.markUnreachable(s.session_id, this.unreachableWhy(s)); continue; }   // a newer one gets the final state too
      if (d.blocked_kind === 'unreachable' || this.resumeWaits(s)) continue;
      if (Number(d.retry_at) > now()) continue;                 // delta review M1: it waits out its short pause after an API error
      // 8/11 live (Fase 2): a session resumed from the postbud's folder runs IN that folder - it must be resumed in its OWN folder.
      // K2 (RC3 step 4): its own folder is where it was registered, not where its newest hook stood (homeOf)
      const cwd = homeOf(s);
      if (!cwd || !existsSync(cwd)) { this.markUnreachable(s.session_id, this.unreachableWhy(s, cwd ? `its folder ${cwd} does not exist` : 'its folder is not known')); continue; }   // never resume a chat somewhere it does not belong
      return [{ delivery: d.id, sessionId: d.session_id, label: s.label || null, cwd }];   // one at a time
    }
    return [];
  }
  markResumed(sessionId) { this.db.prepare('UPDATE sessions SET resumed_at = ? WHERE session_id = ?').run(now(), String(sessionId)); }
  resumedSessions() { return this.db.prepare('SELECT * FROM sessions WHERE resumed_at IS NOT NULL').all(); }
  /// A chat the postbud continued in the background goes back to closed once it has nothing left: idle, every instruction
  /// to it confirmed (or failed), the last one at least 30 s ago - so the owner can open it again with no second process.
  stopList({ live = [] } = {}) {
    const out = [];
    for (const s of this.db.prepare('SELECT * FROM sessions WHERE resumed_at IS NOT NULL').all()) {
      const l = live.find(x => x.sessionId === s.session_id);
      if (!l) { this.db.prepare('UPDATE sessions SET resumed_at = NULL WHERE session_id = ?').run(s.session_id); continue; }   // already closed
      if (l.status !== 'idle') continue;
      if (l.kind && l.kind !== 'background') { this.db.prepare('UPDATE sessions SET resumed_at = NULL WHERE session_id = ?').run(s.session_id); continue; }   // security review #3: never stop a chat the owner has open
      const open = this.db.prepare("SELECT COUNT(*) n, MAX(COALESCE(confirmed_at, delivered_at, created_at)) t FROM deliveries WHERE session_id = ? AND status IN ('pending','handed_over')").get(s.session_id);
      const last = this.db.prepare("SELECT MAX(COALESCE(confirmed_at, delivered_at)) t FROM deliveries WHERE session_id = ?").get(s.session_id).t || 0;
      if (open.n === 0 && now() - Math.max(last, s.resumed_at) > 30_000) out.push({ sessionId: s.session_id, id: l.id || null });
    }
    return out;
  }
  markStopped(sessionId) { this.db.prepare('UPDATE sessions SET resumed_at = NULL WHERE session_id = ?').run(String(sessionId)); }
  /// The postbud's claim on a wake, made atomically right before it sends (8/11, test #82: the postbud listed a delivery,
  /// the chat's own mod took it a moment later, and the wake still went out - the chat did the order twice). Only while the
  /// delivery is STILL pending and not woken in the last 5 minutes; anyone who took it first means no wake at all.
  /// K2 (RC2 step 2): at most WAKE_CAP (3) wakes per delivery - each one counted here, atomically with the claim.
  claimWake(id) {
    return this.gated(() => this.db.prepare("UPDATE deliveries SET woken_at = ?, wake_count = COALESCE(wake_count, 0) + 1 WHERE id = ? AND status = 'pending' AND (woken_at IS NULL OR woken_at < ?) AND COALESCE(wake_count, 0) < ?").run(now(), Number(id), now() - 5 * 60_000, WAKE_CAP).changes === 1, { terminal: true });
  }
  markWoken(id, ok, reason = null) {
    // a wake that did reach the chat clears an earlier «wake not delivered» (it no longer says why it waits)
    this.db.prepare("UPDATE deliveries SET woken_at = ?, error = CASE WHEN ? IS NOT NULL THEN ? WHEN error LIKE 'wake not delivered%' THEN NULL ELSE error END WHERE id = ?")
      .run(now(), ok ? null : 1, ok ? null : `wake not delivered: ${clip(reason || '', 200)}`, Number(id));
  }
  /// K2 (RC2 step 1, DIAGNOSE-722 T7): a wake counts only when the chat's own prompt hook takes the delivery. One that was
  /// accepted (the peer message went in) but left the delivery waiting for 60 s started nothing - Eget OS parked 44 of 48 such
  /// wakes, and #663 waited 23 min with no receipt. -> the reason for its blocked receipt, or null.
  unansweredWake(d) {
    if (!d || d.status !== 'pending' || !d.woken_at || now() - d.woken_at < WAKE_ANSWER_MS || /wake not delivered/.test(d.error || '')) return null;
    const n = Number(d.wake_count) || 1, at = hmsText(d.woken_at, 'en-GB');
    return `woken ${at} (wake ${n} of ${WAKE_CAP}): the peer message was accepted, but the chat did not start a turn within ${WAKE_ANSWER_MS / 1000} s - ${n >= WAKE_CAP ? 'no more wakes; next step: the owner writes in the chat, or bridge_open_visible' : 'it is woken again 5 min after the last wake'}`;
  }
  postbudBeat() { this.db.prepare("INSERT INTO orchestration (k, v, at) VALUES ('postbud', '{}', ?) ON CONFLICT(k) DO UPDATE SET at = excluded.at").run(now()); }
  postbudAlive(within = 90_000) { const r = this.db.prepare("SELECT at FROM orchestration WHERE k = 'postbud'").get(); return !!(r && now() - r.at < within); }
  postbudBeatAt() { return this.db.prepare("SELECT at FROM orchestration WHERE k = 'postbud'").get()?.at || 0; }
  /// K1 (#722): ONE postbud start per `within` ms, claimed atomically like a wake - two starts (the gateway's round, a kick,
  /// a hand-typed `postbud start`) can never both go ahead, also not next to a dead listing that no stop removes.
  /// Round 2 (F3): the claim carries a token; renewPostbudStart() lets the start go ahead only while the claim is still its own.
  /// (K1 round 2 1cc16a0, the same rows and formats, so K1 and C read each other's state after an upgrade or a rollback.)
  claimPostbudStart(within = 120_000) {
    const token = randomBytes(8).toString('hex');
    return this.db.prepare("INSERT INTO orchestration (k, v, at) VALUES ('postbud-start', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at WHERE orchestration.at <= excluded.at - ?")
      .run(token, now(), within).changes === 1 ? token : null;
  }
  renewPostbudStart(token) {
    return !!token && this.db.prepare("UPDATE orchestration SET at = ? WHERE k = 'postbud-start' AND v = ?").run(now(), String(token)).changes === 1;
  }
  orchList(k) { try { const v = JSON.parse(this.db.prepare('SELECT v FROM orchestration WHERE k = ?').get(k)?.v || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; } }
  orchSet(k, v) { this.db.prepare('INSERT INTO orchestration (k, v, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at').run(k, JSON.stringify(v), now()); }
  /// Round 2 (F3): listings this queue already tried to stop ({ id: when }), so a dead listing that no stop removes is
  /// stopped at most once per `within`, not again at every start
  postbudStopTried(within) { return Object.fromEntries(Object.entries(this.orchList('postbud-zombies') || {}).filter(([, t]) => Number(t) > now() - within)); }
  markPostbudStopTried(ids, within) {
    if (!ids.length) return;
    const m = this.postbudStopTried(within); for (const id of ids) m[String(id)] = now();
    this.orchSet('postbud-zombies', Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 50)));
  }
  /// Round 2 (F2): starts whose postbud never checked the queue - those since the last beat, within `within`, oldest first
  postbudFails(within) { const beat = this.postbudBeatAt(), l = this.orchList('postbud-fails'); return (Array.isArray(l) ? l : []).map(Number).filter(t => t > beat && t > now() - within).sort((a, b) => a - b); }
  postbudStartFailed(within) { this.orchSet('postbud-fails', [...this.postbudFails(within), now()].slice(-10)); }

  // ---------- queue orchestration (8/11) ----------
  mode() {
    const r = this.db.prepare("SELECT v, at FROM orchestration WHERE k = 'mode'").get();
    const v = r ? JSON.parse(r.v) : { mode: 'active', reason: null };
    return { ...v, since: r?.at || null };
  }
  setMode(mode, reason = null) {
    if (!['active', 'paused'].includes(mode)) throw new Error('mode must be active or paused');
    this.db.prepare("INSERT INTO orchestration (k, v, at) VALUES ('mode', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at")
      .run(JSON.stringify({ mode, reason: reason ? clip(reason, 200) : null }), now());
    return this.mode();
  }
  decisionFor(presentationId) { return this.db.prepare('SELECT * FROM decisions WHERE presentation_id = ?').get(String(presentationId)) || null; }
  decisions(limit = 20) { return this.db.prepare('SELECT * FROM decisions ORDER BY id DESC LIMIT ?').all(limit); }
  /// R19 F6 (0.5.5): every item being discussed - presented, no decision yet, less than 30 minutes old - newest first. There is more
  /// than one only when present() went past one whose answer is on its way (0.5.4) and presented the next: the first stays taken
  /// until it is decided, its hand-over closes it (closeHandled) or its presentation lapses.
  discussed() {
    return this.db.prepare(`SELECT * FROM items i WHERE i.status = 'taken' AND i.presentation_id IS NOT NULL AND i.presented_at > ?
      AND NOT EXISTS (SELECT 1 FROM decisions x WHERE x.presentation_id = i.presentation_id) ORDER BY i.presented_at DESC, i.id DESC`).all(now() - 30 * 60_000);
  }
  /// The item being discussed right now: the newest of them.
  current() { return this.discussed()[0] || null; }
  /// The order items are offered in. A question (the chat waits for an answer) before a report; a report older than an hour
  /// counts as a question (no starvation); then oldest first (a postponed item goes to the back); and never the same chat
  /// twice in a row while another chat waits at the same level.
  queueOrder({ write = true } = {}) {
    const t = now();
    // 8/12: write: false = the timers' read (the board, the events' count): no write transaction on the gateway's one thread - see lineOf
    if (!write) return this.ordered(this.lineOf({ write: false }), this.answeredOnItsWay({ write: false }), t);
    // R19 F8: the line first - lineOf() marks the approval requests that have run out, and only then is it known which items a free
    // instruction may answer (a request that ran out no longer holds its item out of answeredOnItsWay)
    const line = this.lineOf(), onItsWay = this.answeredOnItsWay();
    return this.ordered(line, onItsWay, t);
  }
  /// 9/12 (the board's model: 80-90 ms of CPU in one piece on the 2 000-pending queue, measured 9/12): queueOrder({ write: false }) - the SAME order - as
  /// steps the gateway's timer can hand the thread back between (slice.js: drained at once it is the old answer, sliced it is the board's way). The line
  /// is read by lineOfSteps (the chats' newest items, the pending requests, the open items a page at a time - 12-15 ms warm in all, the biggest piece the newest-per-chat statement, 8-12 ms warm and 25-33 ms after other jobs have run); answeredOnItsWay was ONE statement over every open item (800 of 40 000; the approvals table
  /// scanned for each: 60-70 ms) and only the items OF THE LINE matter to the order, so here each of them is asked about in a step of its own - the same
  /// statement and the same parameters, narrowed to the item. Each item is judged as it is NOW (as the sweep judges a delivery, stor-koe H11): one that
  /// is no longer open when its turn comes - closed, taken, answered since the line was read - is left out, so the order never lists what the queue has
  /// already given up; the line itself is the chats' newest items as of the start (an item that arrives meanwhile comes with the next round). Nothing
  /// is written - no expireApprovals, no transaction held across a yield.
  *queueOrderSteps() {
    const t = now(), line = yield* this.lineOfSteps({ write: false });
    yield;
    const open = this.db.prepare("SELECT 1 FROM items WHERE id = ? AND status = 'open'"), way = this.db.prepare(onItsWayReadSql(false, ' AND i.id = ?'));
    const asked = now(), stale = Date.now() - STALE_MS, items = [];
    for (const i of line) { if (open.get(i.id) && !way.get(asked, stale, i.id)) items.push(i); yield; }
    return this.ordered(items, new Set(), t);
  }
  /// queueOrder's order, from the line and the answered ones (the same for the write and the read-only way)
  ordered(line, onItsWay, t) {
    // 0.5.4: an item the owner has ANSWERED, whose instruction has no outcome yet (ON_ITS_WAY), is not offered again - bridge_next, the view
    // at the end of an answer and bridge_status all read this order. awaitingDelivery() counts them, so none is lost from view, and
    // one is back here by itself when its instruction has an outcome, and at the latest after STALE_MS.
    const items = line.filter(i => !onItsWay.has(i.id));
    // #128 criterion 2: safety / data loss / a deadline first, then questions (and reports older than an hour), then the rest
    const level = (i) => (urgentOf(i.body) ? -1 : i.kind === 'question' || t - i.created_at > 60 * 60_000 ? 0 : 1);
    items.sort((a, b) => level(a) - level(b) || (a.order_key ?? a.created_at) - (b.order_key ?? b.created_at));
    const last = this.db.prepare('SELECT session_id FROM decisions ORDER BY id DESC LIMIT 1').get()?.session_id;
    if (items.length > 1 && items[0].session_id === last) {
      const alt = items.findIndex(i => i.session_id !== last && level(i) === level(items[0]));
      if (alt > 0) items.unshift(items.splice(alt, 1)[0]);
    }
    return items;
  }
  /// The open items that stand in line by the chat rules (before the answered ones are taken out).
  /// 8/12: `write: false` for a timer that only reads (the board, the events' count): no expireApprovals (a BEGIN IMMEDIATE on the
  /// gateway's one thread, waiting up to busy_timeout for a hook's write), and the requests that have run out are left out of `asks`
  /// where the update would have marked them - the same line.
  lineOf(opts) { return drain(this.lineOfSteps(opts)); }
  /// lineOf as steps (9/12, the board): one statement per step and the open items in pages of LINE_PAGE by id, so a sliced reader can hand the
  /// thread back between them (the biggest piece on the 2 000-item queue was one `SELECT *` over 800 open items, 35-43 ms). The pages are the
  /// same rows in the same order as the one statement (items_open is in id order) - lineOf() drains this very generator, so the order and
  /// the write path cannot drift from it. Between steps a hook may write: an item that has gone is not in a later page, one that came
  /// meanwhile is not the chat's newest in the map read first, so it waits for the next round (as with the three statements before).
  *lineOfSteps({ write = true } = {}) {
    if (write) this.expireApprovals();                     // review 8/11 #9: a timed-out request no longer holds an old item in line
    // 8/11 (#110, measured: 230 of 251 open items were reports a newer report from the same chat had overtaken): only each
    // chat's NEWEST item waits - it carries the chat's current state. Older ones are history (still readable with
    // bridge_queue/bridge_read, never closed or deleted by this). An item with a pending approval request always waits.
    // 8/11 (#113, review #7): "newest" counts only doorbells - a step kept as history ("trin: ...") or a canned reply never hides
    // the chat's real report or question
    const newest = new Map(this.db.prepare("SELECT session_id, MAX(id) m FROM items WHERE NOT (status = 'closed' AND COALESCE(close_reason, '') LIKE 'trin:%') GROUP BY session_id").all().map(r => [r.session_id, r.m]));
    yield;
    const asks = new Set((write ? this.db.prepare("SELECT item_id FROM approvals WHERE status = 'pending' AND item_id IS NOT NULL").all()
      : this.db.prepare("SELECT item_id FROM approvals WHERE status = 'pending' AND item_id IS NOT NULL AND expires_at >= ?").all(now())).map(r => r.item_id));
    yield;
    const page = this.db.prepare("SELECT * FROM items WHERE status = 'open' AND id > ? ORDER BY id LIMIT ?"), line = [];
    for (let after = 0; ;) {
      const rows = page.all(after, LINE_PAGE);
      for (const i of rows) if (newest.get(i.session_id) === i.id || asks.has(i.id)) line.push(i);
      if (rows.length < LINE_PAGE) return line;
      after = rows[rows.length - 1].id;
      yield;
    }
  }
  /// 0.5.4: the ids of the items an instruction answers that has no outcome yet (ON_ITS_WAY) - the open ones, and with
  /// `taken` the one being discussed too. Never an item with a pending approval request: a free instruction does not answer it, only
  /// its own decision does (it always waits).
  answeredOnItsWay({ taken = false, write = true } = {}) {
    // write: false (8/12) - a request that has run out but is not marked yet (nobody wrote since) does not hold its item (see lineOf)
    if (!write) return new Set(this.db.prepare(onItsWayReadSql(taken)).all(now(), Date.now() - STALE_MS).map(r => r.id));
    return new Set(this.db.prepare(`SELECT i.id FROM items i WHERE i.status IN (${taken ? "'open', 'taken'" : "'open'"})
      AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.item_id = i.id AND a.status = 'pending')
      AND EXISTS (SELECT 1 FROM deliveries d WHERE d.session_id = i.session_id AND ${ON_ITS_WAY})`).all(Date.now() - STALE_MS).map(r => r.id));
  }
  /// 0.5.4: the items that would stand in the order but for their answer on its way - the number bridge_status, bridge_next and the
  /// view at the end of an answer give as `awaiting_delivery`, so an answered item is neither offered again nor lost from sight.
  /// R19 F6: every item being discussed counts, not only the newest - one present() went past is neither in the order nor lost.
  awaitingDelivery() {
    const line = this.lineOf(), onItsWay = this.answeredOnItsWay({ taken: true });   // R19 F8: the line first (queueOrder)
    return [...line, ...this.discussed()].filter(i => onItsWay.has(i.id)).map(i => i.id);
  }
  /// The approved instructions that could not be delivered, failed at or after `since`, that are not in `sent` (review 8/11 #1-#2:
  /// the "already sent" filter is in the query, so the 21st blocker and later are reached; and the time is when it FAILED).
  blockersSince(since, sent = [], limit = 20) {
    // 8/11 (#127): also an instruction that was delivered but never started, or waits with nothing to start it (blocked_kind 'delivery')
    return this.db.prepare(`SELECT d.id, COALESCE(d.blocked_reason, d.error) AS error, d.session_id, d.agent, s.label, s.supersedes FROM deliveries d LEFT JOIN sessions s ON s.session_id = d.session_id
      WHERE (d.status = 'failed' OR d.blocked_kind IN ('delivery', 'recovery', 'unreachable', 'stale')) AND COALESCE(d.blocked_at, d.failed_at, d.created_at) >= ? AND d.id NOT IN (SELECT value FROM json_each(?)) ORDER BY d.id LIMIT ?`)
      .all(Number(since) || 0, JSON.stringify((sent || []).map(Number)), Math.min(100, Number(limit) || 20));
  }
  /// Open items that are history: a newer item from the same chat exists (and no approval request waits on them) - every open item
  /// that is not in the line. R19 F5 (0.5.5): counted against lineOf() itself, which is the order plus the open answered ones; the
  /// order and awaitingDelivery() also hold the item being discussed (taken, not open), so `history_open` read -1 while its answer
  /// was on its way and nothing else was open.
  supersededOpen() { const line = this.lineOf().length; return this.db.prepare("SELECT COUNT(*) n FROM items WHERE status = 'open'").get().n - line; }
  /// Offer the next item: the one being discussed again (idempotent), else the next in order. Paused: nothing.
  present() {
    const m = this.mode();
    if (m.mode === 'paused') return { paused: m };
    // A presentation nobody decided on within 30 minutes goes back to its place in the line.
    this.db.prepare("UPDATE items SET status = 'open', presentation_id = NULL WHERE status = 'taken' AND presentation_id IS NOT NULL AND presented_at < ? AND presentation_id NOT IN (SELECT presentation_id FROM decisions)")
      .run(now() - 30 * 60_000);
    // 0.5.4: the item being discussed is not offered again once the owner's answer to it has been sent and has no outcome yet (a free
    // instruction to its chat, as ChatGPT mostly sends it): the next one is. Its presentation lapses by itself, or the hand-over closes it.
    // R19 F6 (0.5.5): every item still being discussed is looked at, the newest first - one that was gone past is offered again the
    // moment its answer has an outcome (its delivery failed, say), after the newer one is decided, not when its presentation lapses
    // 30 min later; and while it waits behind the newer one, it is counted in `waiting`.
    const onItsWay = this.answeredOnItsWay({ taken: true }), open = this.discussed().filter(i => !onItsWay.has(i.id));
    if (open.length) return { item: open[0], again: true, waiting: this.queueOrder().length + open.length - 1 };
    for (const it of this.queueOrder()) {
      const pid = `p_${createHash('sha256').update(`${it.id}:${now()}:${Math.random()}`).digest('hex').slice(0, 16)}`;
      const r = this.db.prepare("UPDATE items SET status = 'taken', taken_at = COALESCE(taken_at, ?), presentation_id = ?, presented_at = ? WHERE id = ? AND status = 'open'").run(now(), pid, now(), it.id);
      if (r.changes === 1) return { item: this.item(it.id), again: false, waiting: this.queueOrder().length };
    }
    return { empty: true };
  }
  /// 0.5.4: what present() would offer right now, offered to nobody - the view the answers of bridge_send, bridge_decide and
  /// bridge_close end with (the connected AIs almost never call bridge_next themselves). It is present() ITSELF, run inside a
  /// transaction that is rolled back - the way tidy's dry run is built - so the order, the 30-minute lapse, «never the same chat
  /// twice in a row» and PAUSED cannot drift from bridge_next, and nothing stays written: the item is not taken, it has no
  /// presentation id, the lapse of an old presentation is not carried out. The item comes back without its presentation_id:
  /// nothing can be decided from a view - only bridge_next gives an id to decide with.
  peek() {
    const nested = this.db.isTransaction;
    // R19 F8 (0.5.5): the view runs on the gateway's one thread (node:sqlite is synchronous). A writer elsewhere holding the lock - a
    // hook, `bridge tidy` - must not stop it for busy_timeout's 5 s at every answer: it waits at most PEEK_WAIT_MS, then throws, and
    // the view says it could not be read (Tools#nextView). The connection's own 5 s (the constructor) is back before anything else runs.
    if (nested) this.db.exec('SAVEPOINT peek');
    else { this.db.exec(`PRAGMA busy_timeout=${PEEK_WAIT_MS}`); try { this.db.exec('BEGIN IMMEDIATE'); } finally { this.db.exec('PRAGMA busy_timeout=5000'); } }
    try {
      const p = this.present(), awaiting = this.awaitingDelivery().length;
      if (p.paused) return { ...p, waiting: this.queueOrder().length, awaiting };
      if (!p.item) return { ...p, awaiting };
      const { presentation_id, ...item } = p.item;
      return { ...p, item, awaiting };
    } finally {
      const undo = nested ? 'ROLLBACK TO peek; RELEASE peek' : 'ROLLBACK';
      try { this.db.exec(undo); } catch { /* none */ }
    }
  }
  /// 8/12: runs `fn` (one step of a timer's job) with a short wait for the write lock, and puts the connection's own 5 s back after it
  /// (as peek() does). Never held across a yield: the steps of a sliced job go through here one by one, so a tool's answer that runs
  /// between two steps keeps its 5 s. A step that meets the lock throws «database is locked»; isBusy(e) says so, and the job skips its round.
  quick(fn, ms = TIMER_WAIT_MS) {
    this.db.exec(`PRAGMA busy_timeout=${ms}`);
    try { return fn(); } finally { this.db.exec('PRAGMA busy_timeout=5000'); }
  }
  /// 9/12 (R9 lock): this bridge as a TIMER's code sees it - every METHOD call runs through quick(), so a write that meets another
  /// process's lock gives up after TIMER_WAIT_MS with «database is locked» (Bridge.isBusy), not after the connection's 5 s. For the
  /// gateway's timer paths whose writes can wait for the next round (the 15-s reap round, the task sweep). Measured 9/12 on the
  /// gateway's thread with the lock held: ownBackground 5 500 ms (thread CPU 4 ms) through the plain bridge, 334 ms through quick.
  /// `db` and every other property are the bridge's own; the view keeps no state.
  timerView() {
    return new Proxy(this, { get: (b, k) => (typeof b[k] === 'function' && k !== 'quick' && k !== 'timerView' ? (...a) => b.quick(() => b[k](...a)) : b[k]) });
  }
  /// R7 K5: SQLite's own «busy»/«locked» (result codes 5 and 6), not any error whose text has the words (EBUSY from a file read is not the queue's lock)
  static isBusy(e) { return (e?.code === 'ERR_SQLITE_ERROR' && [5, 6, 261, 262, 517].includes(Number(e.errcode))) || /database (table )?is locked|database is busy/i.test(String(e?.message)); }
  itemByPresentation(pid) { return this.db.prepare('SELECT * FROM items WHERE presentation_id = ?').get(String(pid)) || null; }
  /// The owner's decision on a presented item - once per presentation (a retry returns the same decision).
  /// R2 F2 (8/12): `by` is the caller's kind (tools.js clientOf), as `sentBy` on a delivery - a close names who closed: «the owner» only
  /// through their own chat apps; Cursor / Grok Bot by its name; no kind fails closed («another platform»), as a delivery's sender does.
  recordDecision({ presentationId, decision, instruction = null, deliveryId = null, note = null, by = null }) {
    const prev = this.decisionFor(presentationId); if (prev) return { ...prev, again: true };
    const it = this.itemByPresentation(presentationId);
    if (!it) throw new Error(`no presentation ${presentationId}`);
    this.db.prepare('INSERT INTO decisions (presentation_id, item_id, session_id, decision, instruction, instruction_sha, delivery_id, note, at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(String(presentationId), it.id, it.session_id, decision, instruction, instruction ? createHash('sha256').update(instruction).digest('hex') : null, deliveryId, note ? clip(note, 300) : null, now());
    const who = by === 'chatgpt' ? 'the owner in ChatGPT' : by === 'claude' ? 'the owner in Claude' : SENDER_NAMES[by] || 'another platform';
    if (decision === 'close') this.closeItem(it.id, `closed by ${who}${note ? `: ${clip(note, 120)}` : ''}`);
    if (decision === 'later') this.db.prepare("UPDATE items SET status = 'open', presentation_id = NULL, order_key = ? WHERE id = ?").run(now(), it.id);
    return this.decisionFor(presentationId);
  }

  // ---------- creating a new visible chat (8/11) ----------
  start(requestId) { return this.db.prepare('SELECT * FROM starts WHERE request_id = ?').get(String(requestId)) || null; }
  startByTask(agent, cwd, fingerprint, withinMs = 30 * 60_000) {
    return this.db.prepare("SELECT * FROM starts WHERE agent = ? AND cwd = ? AND fingerprint = ? AND created_at > ? AND status != 'failed' ORDER BY created_at DESC LIMIT 1")
      .get(agent, cwd, fingerprint, now() - withinMs) || null;
  }
  startRecord(r) {
    this.db.prepare('INSERT INTO starts (request_id, agent, project, cwd, fingerprint, session_id, status, detail, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(r.requestId, r.agent, r.project, r.cwd, r.fingerprint, r.sessionId ?? null, r.status, JSON.stringify(r.detail || {}), now(), now());
    return this.start(r.requestId);
  }
  startUpdate(requestId, patch) {
    const cur = this.start(requestId); if (!cur) return null;
    this.db.prepare('UPDATE starts SET session_id = COALESCE(?, session_id), status = COALESCE(?, status), detail = COALESCE(?, detail), updated_at = ? WHERE request_id = ?')
      .run(patch.sessionId ?? null, patch.status ?? null, patch.detail ? JSON.stringify(patch.detail) : null, now(), String(requestId));
    return this.start(requestId);
  }
  /// 8/11 (#127): a hook event of the chat after an instruction was handed to it is the proof it STARTED on it (the turn that
  /// carries it began or ended in that very session). Called by the chat's own hook, before it takes anything new.
  markStarted(sessionId, evidence) {
    return this.db.prepare(`UPDATE deliveries SET started_at = ?, started_evidence = ? WHERE session_id = ? AND started_at IS NULL AND delivered_at IS NOT NULL
      AND delivered_at < ? AND status IN ('handed_over', 'confirmed', 'delivered') AND COALESCE(blocked_kind, '') != 'answer'
      AND NOT (status = 'handed_over' AND via = 'mod' AND entered_at IS NULL)`).run(now(), clip(evidence, 200), String(sessionId), now()).changes;   // a mod hand-over starts only after its prompt entered
  }
  markStartedOne(id, evidence) {
    return this.db.prepare(`UPDATE deliveries SET started_at = ?, started_evidence = ? WHERE id = ? AND started_at IS NULL AND delivered_at IS NOT NULL
      AND status IN ('handed_over', 'confirmed', 'delivered')`).run(now(), clip(evidence, 200), Number(id)).changes;
  }
  /// The chat's first doorbell after it started on an instruction is its outcome: 🟢 = completed; 🟡/🔴, a question or an
  /// approval request = blocked on the owner (kind 'answer' - the item itself already rings, so no blocker event on top).
  /// K3: an anchorless Stop is answered, never proof of completion. History stays history in the queue; only the delivery
  /// gets a receipt. Empty/canned wake replies are never answers. StopFailure must never call this fallback.
  markOutcome(sessionId, item, { stopped = false } = {}) {
    if (!item || !String(item.body || '').trim() || CANNED.test(item.body)) return 0;
    const plainStop = stopped && doorbellOf(item.body).why !== 'status';
    if (item.status === 'closed' && !plainStop) return 0;
    const tail = String(item.body || '').slice(-1500);
    const bell = doorbellOf(tail);
    // security review 8/11 #2: the closing anchor decides (not a 🟢 quoted somewhere), and it answers ONE instruction - the
    // newest one the chat started on; older open ones stay open.
    // #791 D1 (delta review of 06dc8ef): judged on the chat's OWN message, not on `kind` - a 🟢 that only CARRIES an earlier
    // unanswered question is kind 'question' (so the queue asks it), but it completed what the chat started on; marking that
    // instruction blocked would be permanent and would keep a depends_on instruction from ever reaching the chat
    const green = (bell.ring && bell.why === 'status' && !bell.needsOwner) && !asksOwner(item.body);
    const answered = plainStop && !bell.needsOwner && !asksOwner(item.body);
    // Select the newest START first, even if it already has an outcome. A repeated Stop must never fall through to an older order.
    // Identical text reuses its history item. For an anchorless Stop, the hook's time proves this is a new answer too.
    const outcomeAt = plainStop ? now() : item.created_at;
    const rows = this.db.prepare("SELECT * FROM deliveries WHERE session_id = ? AND started_at IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT 1").all(String(sessionId))
      .filter(d => !d.completed_at && d.blocked_kind !== 'answer' && d.delivered_at != null && d.delivered_at <= outcomeAt);
    const outcomeText = clip(redactMarked(item.body).trim(), 600);
    for (const r of rows) {
      if (green) this.db.prepare('UPDATE deliveries SET completed_at = ?, outcome_item = ?, outcome_text = ? WHERE id = ? AND completed_at IS NULL').run(now(), item.id, outcomeText, r.id);
      else if (answered) this.db.prepare('UPDATE deliveries SET answered_at = ?, outcome_item = ?, outcome_text = ? WHERE id = ? AND (answered_at IS NULL OR outcome_item IS NOT ?)').run(now(), item.id, outcomeText, r.id, item.id);
      else this.db.prepare("UPDATE deliveries SET blocked_at = ?, blocked_kind = 'answer', blocked_reason = ?, outcome_item = ?, outcome_text = ? WHERE id = ? AND COALESCE(blocked_kind, '') != 'answer'").run(now(), `the chat needs the owner: item #${item.id}`, item.id, outcomeText, r.id);
    }
    return rows.length;
  }
  /// Blocked because the delivery itself is stuck (not the chat's answer): reported once as a blocker event.
  /// K2 (RC3 step 7): a reason that no longer holds is replaced - once blocked, the receipt keeps its time (one blocker event),
  /// but it says what is true NOW (12/11 04:28 «the gateway starts it within about a minute» stood for 2 days). A change in its
  /// words counts, and (review B11 F6) in its numbers too - «wake 2 of 3» replaces «wake 1 of 3» - but not a clock time or a
  /// minute count that only moved on.
  markBlocked(id, reason) {
    const r = clip(reason, 300), d = this.delivery(id);
    const shape = (t) => String(t || '').replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, 'T').replace(/\b\d+ min\b/g, 'N min');
    if (d?.blocked_at && d.blocked_kind === 'delivery' && !d.completed_at && shape(d.blocked_reason) !== shape(r))
      return this.db.prepare("UPDATE deliveries SET blocked_reason = ? WHERE id = ? AND blocked_kind = 'delivery' AND status != 'superseded'").run(r, Number(id)).changes;
    // 0.5.1: never on a withdrawn one - a sweep that read the row just before a withdraw would make it read «blocked» again
    return this.db.prepare("UPDATE deliveries SET blocked_at = ?, blocked_kind = 'delivery', blocked_reason = ? WHERE id = ? AND blocked_at IS NULL AND completed_at IS NULL AND status != 'superseded'").run(now(), r, Number(id)).changes;
  }
  /// The life of one instruction, with its receipts (8/11, #127).
  lifecycle(d) {
    if (!d) return null;
    const t = (x) => (x ? new Date(x).toISOString() : null);
    // A replacement preserves proven completion/start; only an unstarted copy is withdrawn.
    // a delivery that was blocked (stuck) and then went in after all moves on: what happened last decides
    const state = d.completed_at ? 'completed' : d.status === 'superseded' ? (d.started_at ? 'started' : 'withdrawn') : ['answer', 'recovery'].includes(d.blocked_kind) || d.status === 'failed' ? 'blocked' : d.answered_at ? 'answered' : d.started_at ? 'started'
      : ['delivery', 'unreachable', 'stale'].includes(d.blocked_kind) ? 'blocked' : ['handed_over', 'confirmed', 'delivered'].includes(d.status) ? 'delivered' : 'queued';
    const gate = state === 'queued' && d.depends_on ? this.gateOf(d) : null;
    return { delivery: d.id, session_id: d.session_id, state, outcome_text: d.outcome_text || null, ...(gate && !gate.open ? { waits_for: { delivery: gate.waitsFor, state: gate.state } } : {}),
      receipts: { queued: t(d.created_at), delivered: t(d.delivered_at), via: d.via || null, started: t(d.started_at), started_evidence: d.started_evidence || null,
        completed: t(d.completed_at), answered: t(d.answered_at), outcome_item: d.outcome_item || null, blocked: t(d.blocked_at || d.failed_at), blocked_kind: d.blocked_kind || (d.status === 'failed' ? 'delivery' : null),
        reason: d.blocked_reason || (d.status === 'failed' ? d.error : null), status: d.status } };
  }
  recentDeliveries(limit = 5) { return this.db.prepare('SELECT * FROM deliveries ORDER BY id DESC LIMIT ?').all(limit); }
  fail(id, error) {
    this.db.prepare("UPDATE deliveries SET status = 'failed', error = ?, failed_at = ?, blocked_at = COALESCE(blocked_at, ?), blocked_reason = COALESCE(blocked_reason, ?), blocked_kind = COALESCE(blocked_kind, 'delivery') WHERE id = ? AND status = 'pending'")
      .run(clip(error, 300), now(), now(), clip(error, 300), Number(id));
    const d = this.delivery(id); if (d) this.signal(d.session_id);
  }
}

// ---------- finding and reading conversations (read-only) ----------

const CLAUDE_DIR = () => process.env.CMCP_CLAUDE_PROJECTS || join(homedir(), '.claude', 'projects');
const CODEX_DIR = () => process.env.CMCP_CODEX_SESSIONS || join(homedir(), '.codex', 'sessions');

function headLines(path, bytes = 64 * 1024) {
  const fd = openSync(path, 'r'); const b = Buffer.alloc(bytes);
  try { const n = readSync(fd, b, 0, bytes, 0); return b.subarray(0, n).toString('utf8').split('\n'); } finally { closeSync(fd); }
}
function tailLines(path, bytes = 512 * 1024) {
  const size = statSync(path).size, start = Math.max(0, size - bytes);
  const fd = openSync(path, 'r'); const b = Buffer.alloc(size - start);
  try { readSync(fd, b, 0, b.length, start); } finally { closeSync(fd); }
  const lines = b.toString('utf8').split('\n'); if (start > 0) lines.shift();
  return lines;
}
const json = (l) => { try { return JSON.parse(l); } catch { return null; } };
const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => x?.type === 'text' || x?.type === 'input_text' || x?.type === 'output_text' ? x.text : '').filter(Boolean).join('\n') : '';
// What a person actually wrote: system blocks the tools add (<environment_context>, <system-reminder>,
// <browser_instruction>, <command-…>) are stripped; a message that is only such blocks is not a prompt.
const stripBlocks = (t) => String(t || '').replace(/<([a-z][\w-]*)(\s[^>]*)?>[\s\S]*?<\/\1>/gi, '').trim();
const realPrompt = (t) => !!stripBlocks(t);

function walk(dir, depth, out) {
  let es = []; try { es = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of es) { const p = join(dir, e.name); if (e.isDirectory() && depth > 0) walk(p, depth - 1, out); else if (e.isFile() && p.endsWith('.jsonl')) out.push(p); }
}

/// Recent Claude Code and Codex conversations on this Mac, newest first.
export function discover({ limit = 25, agent = null } = {}) {
  const files = [];
  if (agent !== 'codex') { const f = []; walk(CLAUDE_DIR(), 1, f); for (const p of f) if (!p.includes('/subagents/')) files.push({ agent: 'claude', path: p }); }
  if (agent !== 'claude') { const f = []; walk(CODEX_DIR(), 4, f); for (const p of f) files.push({ agent: 'codex', path: p }); }
  const withTime = files.map(f => { try { return { ...f, mtime: statSync(f.path).mtimeMs }; } catch { return null; } }).filter(Boolean)
    .sort((a, b) => b.mtime - a.mtime).slice(0, Math.min(100, limit));
  return withTime.map(f => {
    let id = null, cwd = null, title = '';
    for (const l of headLines(f.path)) {
      const e = json(l); if (!e) continue;
      if (f.agent === 'claude') {
        id ??= e.sessionId; cwd ??= e.cwd;
        if (!title && e.type === 'user' && realPrompt(textOf(e.message?.content))) title = stripBlocks(textOf(e.message.content));
      } else {
        if (e.type === 'session_meta') { id ??= e.payload?.id; cwd ??= e.payload?.cwd; }
        if (!title && e.type === 'response_item' && e.payload?.role === 'user' && realPrompt(textOf(e.payload.content))) title = stripBlocks(textOf(e.payload.content));
      }
      if (id && cwd && title) break;
    }
    id ??= f.agent === 'claude' ? basename(f.path, '.jsonl') : (basename(f.path).match(/[0-9a-f]{8}-[0-9a-f-]{27}/)?.[0] || null);
    return { agent: f.agent, sessionId: id, cwd, lastActivity: f.mtime, title: redactSecrets(title.replace(/\s+/g, ' ').slice(0, 140)), transcript: f.path };
  }).filter(s => s.sessionId);
}

export function findTranscript(agent, sessionId) {
  const hit = discover({ limit: 100, agent }).find(s => s.sessionId === sessionId)?.transcript;
  if (hit || agent === 'codex' || !/^[\w-]{1,128}$/.test(String(sessionId ?? ''))) return hit || null;
  // 0.5.3 review 5 (#1664): a Claude chat older than the 100 newest - one no longer registered, which bridge_questions still lists -
  // by its own file name in the project folders (read only: a directory listing and a stat; the id is one name, never a path).
  // Review 6: lstat, so a symlinked file is never followed - a link in a project folder to a file elsewhere is no chat (discover
  // skips it too: a Dirent of a link is no file), and a symlinked folder is skipped by the same Dirent rule
  let dirs = [];
  try { dirs = readdirSync(CLAUDE_DIR(), { withFileTypes: true }).filter(e => e.isDirectory()); } catch { return null; }
  for (const e of dirs) { const p = join(CLAUDE_DIR(), e.name, `${sessionId}.jsonl`); try { if (lstatSync(p).isFile()) return p; } catch { /* not in this folder */ } }
  return null;
}

/// The last turns of a conversation as plain text: who said what. Tool calls are named, not dumped.
/// What the person and the agent said, in order (system blocks stripped, runs of tool-only lines collapsed).
function messagesOf(agent, lines) {
  const out = [];
  for (const l of lines) {
    const e = json(l); if (!e) continue;
    if (agent === 'claude') {
      if (e.type === 'user' && realPrompt(textOf(e.message?.content))) out.push({ who: 'the owner', text: stripBlocks(textOf(e.message.content)) });
      if (e.type === 'assistant') {
        const c = e.message?.content || [];
        const t = textOf(c), tools = (Array.isArray(c) ? c : []).filter(x => x.type === 'tool_use').map(x => x.name);
        if (t) out.push({ who: 'Claude', text: t }); else if (tools.length) out.push({ who: 'Claude', text: `[used ${tools.join(', ')}]` });
      }
    } else if (e.type === 'response_item' && e.payload?.type === 'message' && ['user', 'assistant'].includes(e.payload.role)) {
      const t = textOf(e.payload.content);
      if (t && realPrompt(t)) out.push({ who: e.payload.role === 'user' ? 'the owner' : 'Codex', text: stripBlocks(t) });
    }
  }
  const merged = [];
  for (const m of out) { const last = merged[merged.length - 1]; if (last && last.who === m.who && m.text.startsWith('[used') && last.text.startsWith('[used')) continue; merged.push(m); }
  return merged;
}

/// The end of a conversation, for a queue item (fast: only the last 512 KB of the file).
export function readConversation(agent, transcript, turns = 8) {
  if (!transcript || !existsSync(transcript)) throw new Error('transcript not found');
  return messagesOf(agent, tailLines(transcript)).slice(-Math.min(40, Math.max(1, turns))).map(m => `${m.who}: ${clip(redactSecrets(m.text), 4000)}`).join('\n\n');
}

export const PAGE_CHARS = 60_000, MESSAGE_CHARS = 12_000;
/// The WHOLE conversation, one page at a time (8/11). Messages are numbered 1..total, oldest first.
/// `before` (exclusive) pages backwards from the end (the default); `after` (exclusive) pages forward from the start.
/// A page never exceeds PAGE_CHARS; a message longer than MESSAGE_CHARS is cut, and says so.
export function conversationPage(agent, transcript, { limit = 20, before = null, after = null } = {}) {
  if (!transcript || !existsSync(transcript)) throw new Error('transcript not found');
  // 8/11 (#113, measured 14.39: «Cannot create a string longer than 0x1fffffe8» on a 1.2 GB chat): the file is never read as
  // one string. An index of where each message starts is built by reading the file in pieces - once, then only what was added
  // since - and a page reads just its own messages back.
  const ix = messageIndex(agent, transcript);
  const total = ix.msgs.length, n = Math.min(100, Math.max(1, Number(limit) || 20));
  let from, to;                                                  // 1-based, inclusive
  if (after != null) { from = Math.max(1, Number(after) + 1); to = Math.min(total, from + n - 1); }
  else { to = Math.min(total, before != null ? Number(before) - 1 : total); from = Math.max(1, to - n + 1); }
  const fmt = (m, i) => { const t = redactSecrets(m.text); return `#${i} ${m.who}: ${t.length > MESSAGE_CHARS ? t.slice(0, MESSAGE_CHARS) + `\n[... ${t.length - MESSAGE_CHARS} more characters of this message not shown]` : t}`; };
  const parts = [];
  let size = 0;
  // Fill from the end the reader is moving away from, so paging on never skips a message.
  const order = []; for (let i = from; i <= to; i++) order.push(i);
  if (after == null) order.reverse();
  for (const i of order) {
    const p = fmt(messageAt(agent, transcript, ix.msgs[i - 1]), i);
    if (parts.length && size + p.length > PAGE_CHARS) break;
    parts.push({ i, p }); size += p.length + 2;
  }
  parts.sort((x, y) => x.i - y.i);
  const a = parts[0]?.i ?? 0, z = parts[parts.length - 1]?.i ?? 0;
  return { total, from: a, to: z, text: parts.map(x => x.p).join('\n\n'),
    earlier: a > 1 ? a : null, later: z && z < total ? z : null };
}

// ---- the message index (8/11, #113) ----
// Per message: who, and where its line is (offset, length) - or, for a run of tool-only turns, the short text itself.
// The same rules as messagesOf (it is used for each line), so numbering is identical to before for any file.
const INDEX = new Map();                                         // transcript -> { ino, size, end, msgs }
const CHUNK = 8 * 1024 * 1024;
function* linesFrom(path, start) {
  const fd = openSync(path, 'r');
  try {
    let pos = start, carry = [], carryLen = 0;
    const buf = Buffer.alloc(CHUNK);
    for (;;) {
      const n = readSync(fd, buf, 0, CHUNK, pos);
      if (n <= 0) break;
      let s = 0;
      for (let i = 0; i < n; i++) if (buf[i] === 10) {
        const piece = buf.subarray(s, i);
        const line = carryLen ? Buffer.concat([...carry, piece]) : piece;
        yield { line, off: pos + s - carryLen, len: line.length };
        carry = []; carryLen = 0; s = i + 1;
      }
      if (s < n) { carry.push(Buffer.from(buf.subarray(s, n))); carryLen += n - s; }
      pos += n;
    }
    // a last line without a newline: read (as before), but marked partial - it is not kept in the index, and the next call
    // reads it again (the chat may still be writing it)
    if (carryLen) { const line = Buffer.concat(carry); yield { line, off: pos - carryLen, len: line.length, partial: true }; }
  } finally { closeSync(fd); }
}
// Fast skip: only lines that can carry a message are parsed (a 1.5 GB chat is mostly tool results).
const MAY = { claude: ['"type":"user"', '"type":"assistant"', '"type": "user"', '"type": "assistant"'].map(s => Buffer.from(s)), codex: [Buffer.from('"response_item"')] };   // review #11: also "type": "user"
function messageIndex(agent, transcript) {
  const st = statSync(transcript);
  let ix = INDEX.get(transcript);
  // review 8/11 #7: a file rewritten in place (same inode, same or larger size) must not reuse the old offsets - the 64 bytes
  // before the indexed end are compared every time; any change -> rebuilt from the start
  if (ix && (ix.ino !== st.ino || st.size < ix.size || ix.agent !== agent || (ix.end > 0 && !sameBytes(transcript, ix.end, ix.mark)))) ix = null;
  if (!ix) ix = { agent, ino: st.ino, size: 0, end: 0, msgs: [], all: [], mark: null };
  INDEX.delete(transcript); INDEX.set(transcript, ix);                 // most recently used last
  while (INDEX.size > 12) INDEX.delete(INDEX.keys().next().value);     // review 8/11 #8: a long-lived gateway keeps at most 12
  if (st.size !== ix.size) {
    const keys = MAY[agent === 'claude' ? 'claude' : 'codex'];
    const add = (list, m, off, len) => {
      const last = list[list.length - 1];
      const toolOnly = m.text.startsWith('[used');
      if (toolOnly && last && last.who === m.who && last.toolOnly) return;          // the same collapsing as messagesOf
      list.push(toolOnly ? { who: m.who, toolOnly: true, text: m.text } : { who: m.who, off, len });
    };
    let end = ix.end, tail = [];
    for (const { line, off, len, partial } of linesFrom(transcript, ix.end)) {
      if (!partial) end = off + len + 1;
      if (!keys.some(k => line.includes(k))) continue;
      for (const m of messagesOf(agent, [line.toString('utf8')])) {
        if (partial) { const both = [...ix.msgs]; add(both, m, off, len); tail = both.slice(ix.msgs.length); }
        else add(ix.msgs, m, off, len);
      }
    }
    ix.end = end; ix.size = st.size; ix.all = tail.length ? [...ix.msgs, ...tail] : ix.msgs; ix.mark = bytesBefore(transcript, end);
  }
  return { msgs: ix.all };
}
function bytesBefore(path, end, n = 64) {
  if (!end) return null;
  const fd = openSync(path, 'r'); const len = Math.min(n, end); const b = Buffer.alloc(len);
  try { readSync(fd, b, 0, len, end - len); } finally { closeSync(fd); }
  return b.toString('hex');
}
const sameBytes = (path, end, mark) => { try { return bytesBefore(path, end) === mark; } catch { return false; } };
function messageAt(agent, transcript, m) {
  if (m.toolOnly) return m;
  const fd = openSync(transcript, 'r'); const b = Buffer.alloc(m.len);
  try { readSync(fd, b, 0, m.len, m.off); } finally { closeSync(fd); }
  return messagesOf(agent, [b.toString('utf8')]).find(x => x.who === m.who) || { who: m.who, text: '' };
}

/// A task's fingerprint: its first 160 characters, lower case, whitespace and punctuation collapsed. The same task
/// pasted again (by the owner into a chat, or sent twice by ChatGPT) has the same fingerprint.
export function taskFingerprint(text, n = 160) {
  // a hand-over's fingerprint is that of what was handed over - not of the bridge's header and rule in front of it (#20)
  return unwrapHandover(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, n);
}
/// Chats (Claude Code and Codex) that were given this task recently - as their first prompt or any later one, by
/// The owner or anyone. Newest first: [{ agent, sessionId, at, transcript }].
export function findTask(fingerprint, { hours = 6, exceptSession = null, full = null } = {}) {
  if (!fingerprint || fingerprint.length < 20) return [];
  // The same task pasted with other words around it (the owner's own intro, ChatGPT's closing line): compare runs of
  // 6 words from its first 80 words; a message holding half of them carries the task. Short tasks: the whole text.
  const words = taskFingerprint(full || fingerprint, 100_000).split(' ').filter(Boolean).slice(0, 80);
  const grams = new Set(); for (let i = 0; i + 6 <= words.length; i++) grams.add(words.slice(i, i + 6).join(' '));
  const carries = (m) => grams.size >= 3 ? [...grams].filter(g => m.includes(g)).length / grams.size >= 0.5 : m.includes(fingerprint);
  const since = Date.now() - hours * 3600_000, files = [], out = [];
  { const f = []; walk(CLAUDE_DIR(), 1, f); for (const p of f) if (!p.includes('/subagents/')) files.push({ agent: 'claude', path: p }); }
  { const f = []; walk(CODEX_DIR(), 3, f); for (const p of f) files.push({ agent: 'codex', path: p }); }
  for (const f of files) {
    let mtime = 0; try { mtime = statSync(f.path).mtimeMs; } catch { continue; }
    if (mtime < since) continue;
    let id = null, hit = null;
    for (const l of tailLines(f.path, 3 * 1024 * 1024)) {
      const e = json(l); if (!e) continue;
      id ??= e.sessionId || (e.type === 'session_meta' ? e.payload?.id : null);
      const t = f.agent === 'claude'
        ? (e.type === 'user' && !e.isMeta ? textOf(e.message?.content) : '')
        : (e.type === 'response_item' && e.payload?.role === 'user' ? textOf(e.payload.content) : '');
      if (!t) continue;
      if (carries(taskFingerprint(stripBlocks(t), 100_000))) hit = e.timestamp || hit || new Date(mtime).toISOString();
    }
    if (!id && f.agent === 'codex') id = (basename(f.path).match(/([0-9a-f]{8}-[0-9a-f-]{27,})\.jsonl$/) || [])[1] || null;
    if (!id && f.agent === 'claude') id = basename(f.path, '.jsonl');
    if (hit && id !== exceptSession) out.push({ agent: f.agent, sessionId: id, at: hit, transcript: f.path });
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/// A Codex chat that started after `since` in `cwd` with this task as its first prompt: its session id comes from
/// Codex's own rollout file (session_meta). `working`: Codex has answered or acted since.
export function findNewCodexChat({ since, cwd, fingerprint }) {
  const f = []; walk(CODEX_DIR(), 3, f);
  for (const p of f) {
    let st; try { st = statSync(p); } catch { continue; }
    if (st.mtimeMs < since) continue;
    let meta = null, prompt = false, working = false;
    for (const l of headLines(p, 512 * 1024)) {
      const e = json(l); if (!e) continue;
      if (e.type === 'session_meta') meta = e.payload || null;
      if (e.type === 'response_item' && e.payload?.role === 'user' && realPrompt(textOf(e.payload.content)) && taskFingerprint(stripBlocks(textOf(e.payload.content))).includes(fingerprint)) prompt = true;
      if (prompt && e.type === 'response_item' && (e.payload?.role === 'assistant' || ['reasoning', 'function_call', 'local_shell_call'].includes(e.payload?.type))) working = true;
    }
    if (meta?.id && meta.cwd === cwd && prompt) return { sessionId: meta.id, transcript: p, working };
  }
  return null;
}
