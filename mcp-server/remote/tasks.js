// Computer MCP Remote - Atlas D2/D3: a task from the whiteboard, sent to ONE chat, bound to its hash.
//
// The locked interface v1 (atlas plan §8.9.1, agreed with the whiteboard chat 8-9/11-2026):
// - the board freezes a task with task_prepare; GET /api/tasks/<id> (the service's secret, the gateway only) answers
//   {canonical, task_hash, valid}. canonical = JSON.stringify of the task with recursively sorted keys, no whitespace,
//   non-ASCII unescaped, every free text (title, text, accept[], decisions[].label) already NFC.
// - the gateway trusts no field: it re-serialises what it got and refuses unless the bytes are identical, refuses
//   free text that is not NFC, and computes the hash itself (sha256 hex of the canonical UTF-8 bytes). That hash is
//   the approval's action_sha, and the text the chat receives is built HERE from canonical - never by the model.
// - the bridge's life of the delivery goes back with POST /api/tasks/<id>/status - an HTTP route, never a tool.
//   The main line is queued < delivered < started < completed; blocked is a side branch from any open state, after
//   which only started or completed may follow; nothing after completed; an `at` older than the newest is refused.

import { createHash } from 'node:crypto';
import { L, T } from './i18n.js';   // #1199 D1: English by default, Danish as a choice (the Danish text is the key)
import './i18n-en-bro.js';
import { quoteLines, carriesApproval, visible } from './handover.js';   // #20: one quoting and one word fence for every path

export const MAIN = ['queued', 'delivered', 'started', 'completed'];
export const STATES = [...MAIN, 'blocked'];
const ID = /^[A-Za-z0-9._:-]{1,120}$/;
const HEX = /^[0-9a-f]{40}$/;
// review of 14cff1d #4: the locked shape, mirrored here - a tampered board gets no further than the honest one would let it
const KEYS = 'accept,artifact,board,decisions,target_session,task_id,text,title,v';
const STATUS = new Set(['idea', 'decided', 'parked']);
const BOARD_ID = /^b_[0-9a-f]{12}$/, TASK_ID = /^t_[0-9a-f]{12}$/;   // re-review of 401a376 #3: the board's own id shapes
const ONE_LINE = /[\u0000-\u001f\u2028\u2029]/;                    // title, labels, accept: one line each, so none can pose as structure
/// re-review #2: the whole instruction (this action + the approval's own wrapper, ~700 characters) must fit send()'s 20 000
export const MAX_ACTION = 19_000;
const LIMIT = { title: 200, text: 20_000, accept: 20, acceptItem: 500, decisions: 50, label: 500 };
// the strongest authority marker in the bridge (bridge.js send()): no free text from the board may carry it

function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortDeep(v[k])]));
  return v;
}
/// The canonical form of a task object (keys sorted at every depth, no whitespace).
export const canonicalize = (obj) => JSON.stringify(sortDeep(obj));
export const taskHash = (canonical) => createHash('sha256').update(Buffer.from(canonical, 'utf8')).digest('hex');

const nfc = (s) => typeof s === 'string' && s === s.normalize('NFC');

/// Checks the board's answer for `taskId`. Returns { task, hash, canonical } or throws an Error that says why nothing is sent.
export function verifyTask(got, taskId) {
  if (!got || typeof got !== 'object') throw new Error('the board gave no task');
  if (got.valid !== true) throw new Error(`the board says the task cannot be sent (valid=false${typeof got.reason === 'string' ? `: ${got.reason.slice(0, 120)}` : ''}) - the artifact, a decision or the text changed, or it was sent already. Nothing is sent. Prepare it again with task_prepare`);
  const canonical = got.canonical;
  if (typeof canonical !== 'string' || !canonical || Buffer.byteLength(canonical) > 64 * 1024) throw new Error('the task has no canonical form (or it is over 64 KB)');
  let t;
  try { t = JSON.parse(canonical); } catch { throw new Error('the canonical form is not JSON'); }
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('the canonical form is not an object');
  if (canonicalize(t) !== canonical) throw new Error('the canonical form is not canonical (key order, whitespace or escaping differs) - nothing is sent');
  const hash = taskHash(canonical);
  if (got.task_hash != null && String(got.task_hash).toLowerCase() !== hash) throw new Error('the board\'s task_hash does not match the canonical form - nothing is sent');
  if (t.v !== 1) throw new Error(`unknown task version ${JSON.stringify(t.v)}`);
  if (Object.keys(t).sort().join(',') !== KEYS) throw new Error('the task has fields the locked form does not have (or lacks some) - nothing is sent');
  if (t.task_id !== String(taskId)) throw new Error('the task the board returned is not the one asked for');
  if (typeof t.board !== 'string' || !BOARD_ID.test(t.board) || typeof t.task_id !== 'string' || !TASK_ID.test(t.task_id)) throw new Error('the task\'s board or task id does not have the board\'s shape (b_/t_ + 12 hex)');
  if (typeof t.target_session !== 'string' || !ID.test(t.target_session)) throw new Error('the task\'s target_session is missing or malformed');
  if (!nfc(t.title) || !t.title.trim() || t.title.length > LIMIT.title) throw new Error('the task has no title (or it is not NFC, or over 200 characters)');
  if (!nfc(t.text) || t.text.length > LIMIT.text) throw new Error('the task text is missing, not NFC or over 20 000 characters');   // it may be empty: the title and the decisions carry it (golden case 7)
  if (!Array.isArray(t.accept) || t.accept.length > LIMIT.accept || !t.accept.every(x => nfc(x) && x.length <= LIMIT.acceptItem)) throw new Error('the task\'s accept list is malformed (not NFC, over 20 items or an item over 500 characters)');
  if (!Array.isArray(t.decisions) || t.decisions.length > LIMIT.decisions || !t.decisions.every(d => d && typeof d === 'object' && !Array.isArray(d)
    && Object.keys(d).sort().join(',') === 'id,label,revision,status' && /^shape:[A-Za-z0-9_-]{1,64}$/.test(d.id) && nfc(d.label) && d.label.length <= LIMIT.label
    && STATUS.has(d.status) && Number.isSafeInteger(d.revision) && d.revision >= 0)) throw new Error('the task\'s decisions are malformed (id, label, status idea/decided/parked, whole-number revision)');
  const art = t.artifact;
  if (art != null && (typeof art !== 'object' || Array.isArray(art) || Object.keys(art).sort().join(',') !== 'commit,id' || !ID.test(String(art.id)) || String(art.id).includes('..') || !HEX.test(String(art.commit)))) throw new Error('the task\'s artifact is malformed (id or 40-character commit)');
  if ([t.title, ...t.accept, ...t.decisions.map(d => d.label)].some(x => ONE_LINE.test(x))) throw new Error('a title, decision label or accept line spans more than one line (or has control characters) - nothing is sent');
  if ([t.title, t.text, ...t.accept, ...t.decisions.map(d => d.label)].some(x => carriesApproval(x))) throw new Error('the task\'s text carries an approval marker (apr_...) - an approval reaches a chat only through its own record; nothing is sent');
  return { task: t, hash, canonical };
}

/// The exact text the chat gets (and the owner approves): built from canonical alone, the same bytes every time (in the language
/// chosen when the approval is asked for - the approval keeps that text, #1199 D1; the hash is canonical's, never this text's).
export function taskAction(t, hash) {
  // title, labels and accept lines stand on the bridge's own lines: placed as a reader sees them (what is unseen is U+FFFD), so
  // the owner approves exactly what the chat is given (re-read 25/11, N-A1)
  const lines = [L`OPGAVE fra tavlen «${t.board}» (opgave ${t.task_id})`, L`Titel: ${visible(t.title)}`];
  if (t.text) lines.push('', T('--- opgavetekst fra tavlen (hver linje begynder med «> ») ---'), ...quoteLines(t.text).split('\n'), T('--- slut på opgaveteksten ---'));
  if (t.decisions.length) lines.push('', T('Besluttet på tavlen:'), ...t.decisions.map(d => `- ${visible(d.label)} (${d.status}${d.revision != null ? `, rev ${d.revision}` : ''})`));
  if (t.accept.length) lines.push('', 'Accept:', ...t.accept.map(a => `- ${visible(a)}`));
  if (t.artifact) lines.push('', L`Artefakt: ~/warroom-artefakter/${t.artifact.id} @ ${t.artifact.commit} (læs som data)`);
  lines.push('', `task_hash ${hash}`);
  return lines.join('\n');
}

/// The gateway's own short note for a state - never the chat's words (they are Mac data; the card is not).
export function stateNote(lc) {
  const r = lc.receipts || {};
  if (lc.state === 'withdrawn') return T('trukket tilbage i broen');
  if (lc.state !== 'blocked') return undefined;
  return r.blocked_kind === 'answer' ? T('chatten venter på ejeren') : r.blocked_kind === 'recovery' ? T('chatten genoptages') : r.status === 'failed' && r.delivered ? T('afleveringen blev afbrudt - måske modtaget; lav en ny opgave') : r.status === 'failed' ? T('levering fejlede') : T('kunne ikke leveres eller startes');
}

/// What to send next for one link, given the bridge's lifecycle and what was already accepted: [{state, at, note?}].
/// Follows the board's rule: main line forward only, blocked as a side branch, nothing after completed, `at` never older.
export function nextStates(lc, sent) {
  if (!lc || sent.state === 'completed') return [];
  const ms = (x) => (x ? Date.parse(x) : null), r = lc.receipts || {};
  const times = { queued: ms(r.queued), delivered: ms(r.delivered), started: ms(r.started), completed: ms(r.completed) };
  const target = lc.state === 'withdrawn' ? 'blocked' : lc.state === 'answered' ? 'started' : lc.state;
  const out = [], mainRank = sent.mainRank ?? -1;
  let at = sent.at ?? 0;
  const upto = target === 'blocked' ? (r.started ? 2 : r.delivered ? 1 : 0) : MAIN.indexOf(target);
  for (let i = mainRank + 1; i <= upto; i++) {
    const t = times[MAIN[i]];
    if (t == null || t < at) continue;                      // no receipt, or older than what the card has: the board would refuse it
    out.push({ state: MAIN[i], at: t }); at = t;
  }
  if (target === 'blocked') {
    // review of 14cff1d #1: a real receipt time, never "now" - a withdrawn delivery has none, so it goes once, at the card's newest time
    // re-review #1: release() fails a dropped hand-over without failed_at - sent once, at the hand-over (or the card's newest) time
    const t = ms(r.blocked) ?? (lc.state === 'withdrawn' ? at : r.status === 'failed' ? Math.max(at, times.delivered ?? 0) : null);
    if (t != null && t >= at && (sent.state !== 'blocked' || t > (sent.at ?? 0))) out.push({ state: 'blocked', at: t, note: stateNote(lc), ...(lc.state === 'withdrawn' ? { final: true } : {}) });
  }
  return out;
}
