// #469/#470: the agent overview on the whiteboard. The ONE truth is Computer MCP's chatOverview() (overview.js) - the same
// computation bridge_overview and `cli.js bridge overview` show. The gateway sends a snapshot of it (contract v1 in
// AGENTSTATUS-470, plus owner and lastHook); this file only CHECKS that snapshot and LAYS IT OUT. It never decides a state.
// Two boards from the same snapshot: 'agents' (everything, private, Mac) and 'agents-tv' (name, state, who has the next
// step - H4: chat summaries may name customers). Pure functions - tested without a browser (test/agents.mjs).

export const AGENT_STATES = ['needs', 'blocked', 'stuck', 'working', 'waiting', 'unknown', 'done', 'idle'];
/// #1199, agreed with gl-25 24/11 (their option B): NO personal name anywhere in this code. The gateway sends the
/// ROLE word 'owner', so the person's own name never travels in the snapshot at all and the byte-identical contract
/// copies can live in public code. The other four words are unchanged.
export const OWNERS_DEFAULT = ['owner', 'ChatGPT', 'chatten', 'systemet', '-'];
/// The transition on the owner's Mac: their gateway still sends a personal name until Computer MCP 0.5.0 runs there,
/// and the starter in the live folder is FROZEN in fe76cdc, so it can set no environment variable for us. Hence two
/// ways in - and the one that works WITHOUT the starter comes from our own data dir:
///   1. CMCP_WHITEBOARD_OWNERS=navn,navn,…            (whoever launches us, when they can)
///   2. config.json {"owners": ["owner", "…"]} in CMCP_WHITEBOARD_DIR - machine-local, never public code
/// Env beats config, config beats the default; an unset, empty or all-blank value falls through to the next.
/// And neither can empty the board: an owner outside the list DEGRADES (see cleanSnapshot), it does not refuse.
const normOwners = (v) => {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : null;
  if (!raw) return null;
  const list = [...new Set(raw.map(s => String(s).replace(/[\u0000-\u001f\u007f]/g, '').trim()).filter(Boolean))].slice(0, 20);
  return list.length ? list : null;
};
export function ownerList(env = process.env, cfg = null) {
  return normOwners(env?.CMCP_WHITEBOARD_OWNERS) || normOwners(cfg?.owners) || OWNERS_DEFAULT;
}
/// kept under its old name: the contract copies import it
export const OWNERS = OWNERS_DEFAULT;
export const STALE_MS = 2 * 60_000;           // > 2 min = at least one missed heartbeat (the gateway sends at least every 60 s)
export const MAX_CHATS = 200, MAX_ACTIONS = 50;
/// review 18/11: a snapshot more than this ahead of the Mac's clock is refused (a clock that stepped back would otherwise
/// keep every newer snapshot «older than the one shown», and a shown one never stale)
export const FUTURE_MS = 60_000;
const PROCESS = { busy: 'arbejder', idle: 'åben, ledig', none: 'ingen proces' };   // Kontrolcenteret's own words (overview.js)
/// #1199: 'owner' is the CONTRACT word (no personal name travels), but «Ejer: owner» is not Danish and a person reads
/// these cards. So the word is translated where it is SHOWN, and only there - never stored, never sent back.
/// «ejeren» and not «dig»: the same card is cast to the TV in the War Room, where others are reading it too.
export const OWNER_LABEL = { owner: 'ejeren' };
const ownerText = (w) => (w ? OWNER_LABEL[w] ?? w : null);

/// the columns the owner asked for (arbejder / venter / blokeret / færdig), plus what needs them first and what cannot be told.
/// B9 / K-STATUS-13 (ARBEJDSFLADE §5): ONE colour table, so green never means two things. Green = progress with proof
/// (working: process busy AND the conversation written within the limit, overview.js) or proven done (the chat's own 🟢)
/// - never just online. Yellow = waiting, on the system or on the owner («Kræver dig» first). Red = blocked or hung. Grey =
/// idle or cannot be told. Computer MCP sends the state; the board colours by this table and computes nothing itself.
export const COLUMNS = [
  { key: 'needs', title: 'Kræver dig', states: ['needs'], color: 'yellow' },
  { key: 'blocked', title: 'Blokeret', states: ['blocked', 'stuck'], color: 'red' },
  { key: 'working', title: 'Arbejder', states: ['working'], color: 'green' },
  { key: 'waiting', title: 'Venter', states: ['waiting'], color: 'yellow' },
  { key: 'done', title: 'Færdig', states: ['done'], color: 'green' },
  { key: 'idle', title: 'Inaktiv / ukendt', states: ['idle', 'unknown'], color: 'grey' },
];
const COLUMN_OF = Object.fromEntries(COLUMNS.flatMap(c => c.states.map(s => [s, c])));

export class SnapshotError extends Error {}
const bad = (what) => { throw new SnapshotError(what); };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
/// chat-written text: data, shown as plain text - control characters and (review 18/11) bidirectional controls out, so a
/// label cannot turn itself around; cut to the source's own lengths
const txt = (v, n, field) => {
  if (v == null) return null;
  if (typeof v !== 'string') bad(`${field} must be text`);
  const t = v.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const time = (v, field) => { if (v == null) return null; if (!Number.isFinite(v) || v < 0 || v > 4e12) bad(`${field} must be a time in ms`); return Math.round(v); };
const int = (v, field, max = 1e9) => { if (v == null) return null; if (!Number.isInteger(v) || v < 0 || v > max) bad(`${field} must be a whole number`); return v; };

/// The gateway's snapshot -> exactly the fields the cards use. Unknown fields are ignored; a wrong one refuses the whole
/// snapshot (the sender is our own gateway - a mistake there must be loud, not half-shown).
/// One exception (B9, K-STATUS-13 «every chat is shown; unknown state -> grey»): a state WORD the board does not know (a newer
/// Computer MCP, or a slip) keeps the chat on the board as 'unknown' - grey, with the label it came with - and is named in
/// the header and back to the sender (unknownStates). Refusing the whole snapshot for it would drop every chat. A state
/// that is not text at all is still a broken sender and refused.
export function cleanSnapshot(body, { now = Date.now(), owners = ownerList() } = {}) {
  if (!isObj(body)) bad('the snapshot must be an object');
  const at = time(body.at, 'at'); if (at == null) bad('at is missing');
  if (at - now > FUTURE_MS) bad(`at lies ${Math.round((at - now) / 1000)} s ahead of the Mac's clock`);
  if (!Array.isArray(body.chats)) bad('chats must be a list');
  if (body.chats.length > MAX_CHATS) bad(`at most ${MAX_CHATS} chats`);
  const actions = body.actions == null ? [] : Array.isArray(body.actions) ? body.actions : bad('actions must be a list');
  if (actions.length > MAX_ACTIONS) bad(`at most ${MAX_ACTIONS} actions`);
  const seen = new Set(), unknownStates = new Set(), unknownOwners = new Set();
  const chats = body.chats.map((c, i) => {
    if (!isObj(c)) bad(`chats[${i}] must be an object`);
    const session8 = String(c.session8 ?? '');
    if (!/^[0-9a-f-]{4,40}$/i.test(session8)) bad(`chats[${i}].session8 is not a session id`);
    if (seen.has(session8)) bad(`chats[${i}]: session ${session8} twice`);
    seen.add(session8);
    if (typeof c.state !== 'string' || !c.state.trim()) bad(`chats[${i}].state must be text (one of ${AGENT_STATES.join(', ')})`);
    const known = AGENT_STATES.includes(c.state);
    const word = known ? c.state : txt(c.state, 20, `chats[${i}].state`);
    if (!known) unknownStates.add(word);
    // #1199 (24/11): an owner word the list does not know DEGRADES - it does not refuse. The reasoning for an unknown
    // STATE word three paragraphs up applies verbatim: refusing the whole snapshot would show an EMPTY board,
    // and that is the worst of the three outcomes - worse than a card whose owner line says «se næste», and worse than
    // a named warning in the header. It is also what makes the transition safe: his gateway sends his personal name
    // until 0.5.0 runs on his Mac, and a config.json that is missing or mistyped then costs an owner line, not the board.
    // An owner that is not text at all is still a broken sender and refused, exactly like a state that is not text.
    let owner = null;
    if (c.owner != null) {
      if (typeof c.owner !== 'string') bad(`chats[${i}].owner must be text (one of ${owners.join(' | ')})`);
      const w = txt(c.owner, 30, `chats[${i}].owner`);
      if (w && owners.includes(w)) owner = w; else if (w) unknownOwners.add(w);
    }
    const sr = c.selfReport == null ? null : isObj(c.selfReport) ? c.selfReport : bad(`chats[${i}].selfReport must be an object`);
    if (sr && sr.dot != null && !['🟢', '🟡', '🔴'].includes(sr.dot)) bad(`chats[${i}].selfReport.dot must be 🟢, 🟡, 🔴 or null`);
    const task = c.task == null ? null : isObj(c.task) ? c.task : bad(`chats[${i}].task must be an object`);
    const ap = c.approval == null ? null : isObj(c.approval) ? c.approval : bad(`chats[${i}].approval must be an object`);
    if (ap && !['low', 'medium', 'high'].includes(ap.risk)) bad(`chats[${i}].approval.risk must be low, medium or high`);
    // review 18/11: nothing sent is «ukendt» (null), never an invented 0
    const pending = c.pending == null ? null : isObj(c.pending) ? int(c.pending.count, `chats[${i}].pending.count`, 100000) : bad(`chats[${i}].pending must be an object`);
    // B9-data (gl-47 e99987a): Computer MCP says hung: true exactly where its reason says «hængt?» - a flag, never parsed text
    if (c.hung != null && typeof c.hung !== 'boolean') bad(`chats[${i}].hung must be true or false`);
    const flags = c.flags == null ? [] : Array.isArray(c.flags) ? c.flags.slice(0, 5).map((f, k) => txt(f, 160, `chats[${i}].flags[${k}]`) || bad(`chats[${i}].flags[${k}] must be text`)) : bad(`chats[${i}].flags must be a list`);
    return {
      session8, chat: txt(c.chat, 60, `chats[${i}].chat`) || session8, agent: txt(c.agent, 20, `chats[${i}].agent`),
      state: known ? c.state : 'unknown', stateLabel: txt(c.stateLabel, 30, `chats[${i}].stateLabel`) || word.toUpperCase(),
      reason: txt(c.reason, 160, `chats[${i}].reason`), next: txt(c.next, 140, `chats[${i}].next`), owner,
      conversationAt: time(c.conversationAt, `chats[${i}].conversationAt`), lastHook: time(c.lastHook, `chats[${i}].lastHook`),
      selfReport: sr ? { dot: sr.dot ?? null, at: time(sr.at, `chats[${i}].selfReport.at`), summary: txt(sr.summary, 120, `chats[${i}].selfReport.summary`) } : null,
      task: task ? { delivery: int(task.delivery, `chats[${i}].task.delivery`), state: txt(task.state, 30, `chats[${i}].task.state`) } : null,
      pending, flags, hung: c.hung === true, process: typeof c.process === 'string' && PROCESS[c.process] ? c.process : null,
      approval: ap ? { id: txt(ap.id, 40, `chats[${i}].approval.id`), risk: ap.risk, expires: time(ap.expires, `chats[${i}].approval.expires`) } : null,
    };
  });
  return {
    at, liveKnown: body.liveKnown !== false, postbudWorking: isObj(body.postbud) ? body.postbud.working === true : null,
    postbudLastCheck: isObj(body.postbud) ? time(body.postbud.lastCheck, 'postbud.lastCheck') : null,   // F1 T3 (krydsreview #749 fund 2)
    actions: actions.map((a, i) => {
      if (!isObj(a)) bad(`actions[${i}] must be an object`);
      return { who: txt(a.owner ?? a.who, 30, `actions[${i}].who`) || '-', what: txt(a.what, 200, `actions[${i}].what`) || '' };
    }),
    chats, unknownStates: [...unknownStates], unknownOwners: [...unknownOwners], owners,
  };
}

const hhmm = (ms) => (ms ? new Date(ms).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }) : '–');
export const CARD_W = 360, GAP = 40, CHARS = 30, LINE = 26;
const heightOf = (lines) => Math.max(110, 36 + LINE * lines.reduce((n, l) => n + Math.max(1, Math.ceil(l.length / CHARS)), 0));

const seen = (ms) => (ms ? hhmm(ms) : 'ukendt');

/// B9 / F1 T4: what is out of the ordinary. In Computer MCP «stuck» is «INAKTIV MED KØ» - deliveries wait, but nothing can
/// start the chat (overview.js states(); «idle» never has a queue). It comes first under «Blokeret» and is named at the top
/// of the Mac board with Computer MCP's own label and the queue. A HUNG agent is «blocked»; Computer MCP marks it with
/// hung: true (B9-data, e99987a) and the board names it «hængt» from that field - never from the reason text. No state is
/// decided, no colour changed.
export const deviation = (c) => c.hung ? 'hængt' : c.state === 'stuck' ? `${c.stateLabel}${c.pending ? ` · ${c.pending} venter` : ''}` : null;

/// One chat's card text. tv = only name, state and who has the next step (H4).
/// B9 / F1 T3: on the Mac card every field is always there - what Computer MCP did not send says «ukendt» (nothing is made
/// up, and nothing silently left out). «-» as the next step is a real answer: «ingen».
export function cardLines(c, { tv = false } = {}) {
  const owner = ownerText(c.owner) || (tv ? '–' : null);
  if (tv) return [c.chat, c.stateLabel, `Næste: ${owner}`];
  const lines = [`${c.chat}${c.agent ? ` · ${c.agent}` : ''}`, c.stateLabel];
  lines.push(`Set: proces ${PROCESS[c.process] || 'ukendt'} · samtale ${seen(c.conversationAt)} · hook ${seen(c.lastHook)}`);
  for (const f of c.flags || []) lines.push(`⚠ ${f}`);
  lines.push(c.selfReport ? `Chatten siger: ${c.selfReport.dot || '·'} ${hhmm(c.selfReport.at)}${c.selfReport.summary ? ` «${c.selfReport.summary}»` : ''}` : 'Chatten siger: ukendt');
  lines.push(`Årsag: ${c.reason || 'ukendt'}`);
  lines.push(`Næste: ${c.next === '-' ? 'ingen' : c.next || 'ukendt'}`);
  lines.push(`Ejer: ${owner || 'se næste'}`);
  lines.push(c.task ? `Opgave: levering #${c.task.delivery ?? '?'}${c.task.state ? ` · ${c.task.state}` : ''}` : 'Opgave: ukendt');
  if (c.pending == null) lines.push('Venter: ukendt');
  else if (c.pending) lines.push(`Venter: ${c.pending} levering${c.pending === 1 ? '' : 'er'}`);
  if (c.approval) lines.push(`Godkendelse ${c.approval.id} (${c.approval.risk}) · udløber ${hhmm(c.approval.expires)}`);
  return lines;
}

/// The whole board as plain specs {key, kind, x, y, w, h, color, label}. snap = null: nothing received yet.
export function agentLayout(snap, { now = Date.now(), tv = false } = {}) {
  // stale: over 2 min old - or (review 18/11) ahead of the clock, which can only mean the clock stepped back: never green
  const stale = !snap || now - snap.at > STALE_MS || snap.at - now > FUTURE_MS;
  const head = [tv ? 'AGENTER' : 'AGENTER · fra Computer MCP'];
  if (!snap) head.push('Ingen data fra Computer MCP endnu');
  else {
    head.push(`${stale ? '⚠ GAMMEL · ' : ''}data fra kl. ${hhmm(snap.at)} · ${snap.chats.length} chat${snap.chats.length === 1 ? '' : 's'}`);
    if (!tv && snap.liveKnown === false) head.push('Proceslisten kunne ikke læses - ingen kaldes «arbejder»');
    if (!tv) head.push(snap.postbudWorking == null ? 'Postbud: ukendt' : `Postbud: ${snap.postbudWorking ? 'tjekker køen' : 'TJEKKER IKKE KØEN'} · sidst ${seen(snap.postbudLastCheck)}`);
    if (!tv && snap.unknownStates?.length) head.push(`Ukendt tilstand fra Computer MCP: ${snap.unknownStates.join(', ')} - vist grå under «Inaktiv / ukendt»`);
    // H4: the Mac board only. An owner word can be a person's name during the transition, and the TV is in the War Room.
    if (!tv && snap.unknownOwners?.length) head.push(`Ukendt ejer fra Computer MCP: ${snap.unknownOwners.join(', ')} - kortet siger «Ejer: se næste»`);
    // review 18/11: the header is one label (2000 characters at most, shapes.js) - every line is cut and every list says
    // what it left out, so nothing at the end is lost without a word
    const line = (t) => (t.length > 110 ? `${t.slice(0, 109)}…` : t);
    if (!tv && snap.actions.length) {
      head.push('Kræver handling først:');
      for (const a of snap.actions.slice(0, 6)) head.push(line(`• ${ownerText(a.who) || a.who}: ${a.what}`));
      if (snap.actions.length > 6) head.push(`… og ${snap.actions.length - 6} til`);
    }
    const devs = tv ? [] : snap.chats.filter(deviation);
    if (devs.length) { head.push('Afvigelser:'); for (const c of devs.slice(0, 6)) head.push(line(`⚠ ${c.chat}: ${deviation(c)}`)); if (devs.length > 6) head.push(`… og ${devs.length - 6} til`); }
  }
  const width = COLUMNS.length * CARD_W + (COLUMNS.length - 1) * GAP;
  const hh = Math.max(110, 36 + LINE * head.reduce((n, l) => n + Math.max(1, Math.ceil(l.length / (CHARS * 4))), 0));
  const out = [{ key: 'head', kind: 'box', x: 0, y: 0, w: width, h: hh, color: stale ? 'grey' : 'black', label: head.join('\n') }];
  const top = hh + GAP;
  COLUMNS.forEach((col, i) => {
    const x = i * (CARD_W + GAP);
    // deviations first on the Mac (T4); otherwise - and always on the TV (#920: the TV as it was) - Computer MCP's own order
    const mine = snap ? snap.chats.filter(c => COLUMN_OF[c.state] === col) : [];
    if (!tv) mine.sort((a, b) => !!deviation(b) - !!deviation(a));
    out.push({ key: `col:${col.key}`, kind: 'text', x, y: top, w: CARD_W, h: 50, color: stale ? 'grey' : col.color, label: `${col.title} (${mine.length})` });
    let y = top + 70;
    for (const c of mine) {
      const lines = cardLines(c, { tv }), h = heightOf(lines);
      out.push({ key: `chat:${c.session8}`, kind: 'box', x, y, w: CARD_W, h, color: stale ? 'grey' : col.color, label: lines.join('\n') });
      y += h + 20;
    }
  });
  return out;
}
