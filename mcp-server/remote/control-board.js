// Computer MCP Remote - the control board (8/11, deliveries #82 and #92). The queue's state, drawn by the gateway on the
// EXISTING whiteboard, on its own board "Kontrolcenter": agents, queue, blocked, approvals, latest deliveries.
//
// Measured in test #82: the whiteboard had no link to the queue at all - "Agent360 War Room" stayed at revision 1 while the
// queue changed. This keeps a board up to date instead, with three rules:
// - only observed facts: Claude Code's own list of open chats, the queue file, the gateway's own state. Nothing guessed.
// - redrawn only when the content changes (one revision per change, not one a minute), with set on the same elements.
// - it never touches anything else: not other boards, not elements someone else drew on this board, not what the TV shows.

import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { DIR, readJSON, writeAtomic, redactSecrets, clip, terminalEnd } from './state.js';
import { L, T, language } from './i18n.js';   // #1199 D1: English by default, Danish as a choice (the Danish text is the key)
import './i18n-en-bro.js';
import { drain, sliced, hmText } from './slice.js';   // 9/12: the model is ONE generator - drained at once, or sliced so /healthz is answered between its steps

export const BOARD = 'Kontrolcenter';
const COLS = [['agents', 'AGENTER', 'blue'], ['queue', 'KØ', 'violet'], ['blocked', 'BLOKERET', 'red'], ['approvals', 'GODKENDELSER', 'orange'], ['deliveries', 'SENESTE LEVERINGER', 'green']];
const STATUS = () => ({ confirmed: T('✓ modtaget'), handed_over: T('→ afleveret'), delivered: T('→ afleveret'), pending: T('… venter'), failed: T('✗ fejlede'), superseded: T('erstattet') });
const hhmm = (t) => (t ? hmText(t, 'da-DK') : '-');
const cut = (s, n) => { const t = clip(redactSecrets(String(s ?? '')).replace(/\s+/g, ' ').trim(), n + 1); return [...t].length > n ? `${clip(t, n - 1)}…` : t; };   // whole characters (review 20/11 fund 1)

/// The board's content as plain data - a pure function of the queue and the gateway's state, testable without a whiteboard.
/// live: Claude Code's open chats ([{ sessionId, status }]) or null when they cannot be read (then the board says so).
function terminalLines(terminalUntil, terminalWho, now) {
  const loc = language() === 'da' ? 'da-DK' : 'en-GB';
  const who = (Array.isArray(terminalWho) ? terminalWho : []).filter(t => t?.until > now).slice(0, 6);
  if (who.length) return who.map(t => terminalEnd(t.until, now, loc) === null ? L`Terminal-adgang · ${cut(t.label, 30)}: tændt, til du slår den fra`
    : L`Terminal-adgang · ${cut(t.label, 30)}: tændt til ${terminalEnd(t.until, now, loc)}`);
  return [terminalUntil > now ? (terminalEnd(terminalUntil, now, loc) === null ? T('Terminal-adgang: tændt, til du slår den fra')
    : L`Terminal-adgang: tændt til ${terminalEnd(terminalUntil, now, loc)}`) : T('Terminal-adgang: slukket')];
}

/// terminalWho (#1289): the platforms with Terminal access now, [{ label, until }] - named one by one, so the board never says
/// «on» for everyone when one platform has it. Without it (the shared end of an older writer) the one shared line.
/// readOnly (8/12, the gateway's own timer): the board only DRAWS, so its reads take no write transaction on the gateway's one thread
/// (bridge.queueOrder / approvalsPending with write: false - the same rows, the requests that ran out left out instead of marked).
/// 9/12: written ONCE as a generator that yields between its steps (the agents, the queue line and each item of it, the columns, each delivery) - on the
/// 2 000-pending queue the model was one stretch of 100-176 ms CPU, which at the gateway's CPU share of a tenth or less is 1-2 s (4-6 s at 4 %) without a
/// /healthz answer or a heartbeat. boardModel() runs it at once (the CLI, a test: the answer as before); boardModelAsync() hands the thread back whenever a
/// step has used its time budget (slice.js). Every column's counts and lines come from the SAME list, read by one statement (the queue: the line's one
/// statement, then each of its items) - a column is never put together from two readings of one table; the columns are read a few steps apart, as the waiting list
/// (BLOKERET) always was, and the board is drawn again at the next round.
export function boardModel(args) { return drain(boardModelSteps(args)); }
/// `slice`: sliced()'s options (slice.js) - budgetMs, onSlice, stop (a stopped run returns undefined), around (the gateway: Bridge#quick, a short wait for the lock per step).
/// The budget is the board's own, 5 ms (sliced()'s default is 20): the board is not in a hurry, and its two biggest steps (the agents' lines, the queue's line) are 7-10 and
/// 10-15 ms of CPU on the 2 000-pending queue - so the thread goes back after each of them instead of after the pair (23 ms, measured 33-47 ms at a load of 120).
export const BOARD_SLICE_MS = 5;
export function boardModelAsync(args, slice) { return sliced(boardModelSteps(args), { budgetMs: BOARD_SLICE_MS, ...slice }); }
export function* boardModelSteps({ bridge, live, waiting = [], permissions = null, terminalUntil = 0, terminalWho = [], loginsWaiting = 0, now = Date.now(), readOnly = false }) {
  const chat = (sid) => bridge.session(sid)?.label || String(sid || '').slice(0, 8);
  // AGENTER - the registered chats, as Claude Code itself sees them right now
  const sessions = bridge.sessions();
  const byId = new Map((live || []).map(x => [x.sessionId, x]));
  const busy = sessions.filter(s => byId.get(s.session_id)?.status === 'busy');
  const idle = sessions.filter(s => byId.has(s.session_id) && byId.get(s.session_id).status !== 'busy');
  const agents = live == null ? [T('(kan ikke se, hvilke chats der er åbne)')]
    : [...busy.map(s => L`▶ arbejder · ${cut(chat(s.session_id), 30)}`), ...idle.map(s => L`○ ledig · ${cut(chat(s.session_id), 30)}`)].slice(0, 16);
  if (live != null) agents.push('', L`${busy.length} arbejder · ${idle.length} ledige · ${sessions.length - busy.length - idle.length} lukkede`);
  yield;
  // KØ - what waits for ejeren, oldest question first (the orchestration's own order)
  // the read-only way (the gateway's timer) is the stepwise one - the same order; the write way (the CLI) is one piece, as it was
  const order = readOnly ? yield* bridge.queueOrderSteps() : bridge.queueOrder({ write: true }), mode = bridge.mode();
  const nq = order.filter(i => i.kind === 'question').length;
  const queue = [mode.mode === 'paused' ? L`${order.length} venter · ${nq} spørgsmål · PAUSE` : L`${order.length} venter · ${nq} spørgsmål`, '',
    ...order.slice(0, 8).map(i => `${i.kind === 'question' ? '?' : '•'} #${i.id} ${cut(chat(i.session_id), 18)}: ${cut(i.summary, 46)}`)];
  // BLOKERET - instructions that cannot go in yet, and why; and what stops the whole machine
  const blocked = waiting.map(w => `#${w.delivery} → ${cut(w.chat, 20)}: ${cut(w.why, 70)}`);
  if (!bridge.postbudAlive()) blocked.push(T('Postbuddet kører ikke: ledige og lukkede chats vækkes ikke'));
  if (permissions?.mismatch) blocked.push(T('macOS: Tilgængelighed passer ikke til panelet (− og + i Systemindstillinger)'));
  if (mode.mode === 'paused') blocked.push(T('Køen er sat på pause'));
  yield;
  // GODKENDELSER - approval requests (one exact action each), logins waiting at the panel, Terminal access
  const aps = bridge.approvalsPending({ write: !readOnly });
  const approvals = [
    ...aps.map(a => a.risk === 'high' ? L`${a.id} · HØJ · ${cut(chat(a.session_id), 18)} · til ${hhmm(a.expires_at)}`
      : a.risk === 'low' ? L`${a.id} · lav · ${cut(chat(a.session_id), 18)} · til ${hhmm(a.expires_at)}`
      : L`${a.id} · mellem · ${cut(chat(a.session_id), 18)} · til ${hhmm(a.expires_at)}`),
    ...(loginsWaiting ? [L`${loginsWaiting} login venter i panelet (Touch ID)`] : []),
    ...(!aps.length && !loginsWaiting ? [T('Ingen godkendelser venter')] : []), '',
    ...terminalLines(terminalUntil, terminalWho, now)];
  yield;
  // SENESTE LEVERINGER - the last instructions and what became of them
  // what each chat actually did: its own answer after the instruction went in - not only that it went in (#110)
  const deliveries = [];
  for (const d of bridge.recentDeliveries(6)) {
    const r = ['confirmed', 'handed_over', 'delivered'].includes(d.status) ? bridge.resultOf(d) : null;
    deliveries.push(`#${d.id} ${cut(chat(d.session_id), 20)} · ${STATUS()[d.status] || d.status} ${hhmm(d.confirmed_at || d.delivered_at || d.created_at)}`,
      ...(['confirmed', 'handed_over', 'delivered'].includes(d.status) ? [r ? L`   → svar #${r.id} ${hhmm(r.created_at)}: ${cut(r.summary, 50)}` : T('   → intet svar endnu')] : []));
    yield;
  }
  return {
    agents: { head: L`AGENTER · ${busy.length} arbejder`, body: agents },
    queue: { head: L`KØ · ${order.length} venter`, body: queue },
    blocked: { head: L`BLOKERET · ${blocked.length}`, body: blocked.length ? blocked : [T('Intet blokeret')], color: blocked.length ? 'red' : 'green' },
    approvals: { head: L`GODKENDELSER · ${aps.length + (loginsWaiting ? 1 : 0)}`, body: approvals, color: aps.length || loginsWaiting ? 'orange' : 'grey' },
    deliveries: { head: T('SENESTE LEVERINGER'), body: deliveries.length ? deliveries : [T('Ingen endnu')] },
  };
}

/// Draws a model on the whiteboard service (through the same proxy the gateway gives ChatGPT). Remembers its board and its
/// own elements in control-board.json; anything else on the board is left alone.
export class ControlBoard {
  constructor({ whiteboard, statePath = join(DIR, 'control-board.json'), actor = 'Computer MCP · kontrolcenter' }) {
    this.wb = whiteboard; this.statePath = statePath; this.actor = actor; this.busy = false;
  }
  async call(name, args) { const r = await this.wb.call(name, args, this.actor); return JSON.parse(r.content[0].text); }
  async draw(model, now = Date.now()) {
    if (this.busy) return { skipped: 'busy' };
    this.busy = true;
    try {
      const st = readJSON(this.statePath, {}) || {};
      const hash = createHash('sha256').update(JSON.stringify(model)).digest('hex');
      const boards = (await this.call('whiteboard_list', {})).whiteboards || [];
      let board = boards.find(b => b.id === st.boardId) || boards.find(b => b.name === BOARD);
      if (!board) board = (await this.call('whiteboard_create', { name: BOARD })).created;
      const have = new Set(((await this.call('whiteboard_get', { whiteboard: board.id })).elements || []).map(e => e.id));
      // unchanged content AND all of its own elements still there: nothing to do (review #11: a deleted element is drawn again)
      if (board.id === st.boardId && st.hash === hash && Object.values(st.ids || {}).every(id => have.has(id))) return { changed: false, boardId: board.id };
      const ids = board.id === st.boardId ? { ...(st.ids || {}) } : {};
      const ops = [];
      const put = (key, el, label, color) => {
        if (ids[key] && have.has(ids[key])) ops.push({ op: 'set', element: ids[key], label, ...(color ? { color } : {}) });
        else ops.push({ op: 'add', ref: key, ...el, label, ...(color ? { color } : {}) });
      };
      put('title', { kind: 'text', x: 40, y: 20, w: 1960, size: 'l' }, L`KONTROLCENTER · Computer MCP · ændret ${hhmm(now)} · kun observerede fakta fra køen`);
      COLS.forEach(([key, , color], i) => {
        const x = 40 + i * 400;
        put(`${key}-frame`, { kind: 'frame', x, y: 110, w: 380, h: 1000 }, model[key].head, model[key].color || color);
        put(`${key}-text`, { kind: 'text', x: x + 14, y: 130, w: 352, size: 's' }, model[key].body.join('\n'));
      });
      const res = await this.call('whiteboard_update', { whiteboard: board.id, ops });
      for (const [k, id] of Object.entries(res.refs || {})) ids[k] = id;
      writeAtomic(this.statePath, JSON.stringify({ boardId: board.id, hash, ids, at: now }));
      return { changed: true, boardId: board.id, created: (res.created || []).length, updated: (res.changed || []).length };
    } finally { this.busy = false; }
  }
}
