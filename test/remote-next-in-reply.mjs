// 0.5.4 (the owner's yes 30/11 13.38): the answers of bridge_send, bridge_decide and bridge_close end with `next` - the item
// bridge_next would present now, and how many wait after it. The connected AIs almost never call bridge_next (the gateway's own
// log: 4 calls against 2,009 of bridge_send), so the next item has to stand in the answer they get anyway.
// Through the real ingress: `cli.js serve --port 0`, OAuth/PKCE and the SDK's StreamableHTTP client, the fixture of
// test/remote-koe-http.mjs. Bridge builds the queue and reads it back; the tools are called only over HTTP.
//   N1  the answer       bridge_send ends with the fenced view: the oldest question - chat, type, text, age - and how many wait after it
//   N1b same as next     ...and it is the item bridge_next then presents, with the same count («N more wait after it»)
//   N2  only a view      no item taken, no presentation made, no decision recorded: the queue's rows are the same as before; and
//                        Bridge#peek on its own writes nothing in any queue table and hands out no presentation_id
//   N3  being discussed  an item bridge_next already presented is `next` again, with being_discussed, under the SAME presentation
//   N4  bridge_decide    «approve» ends with `next`: not the chat just answered while another waits (bridge_next's own rule), and
//                        what bridge_next then presents
//   N5  «later»          ...also here: the item that went to the back is not first
//   N6  bridge_close     ends with `next` too (the item still being discussed, with its count)
//   N7  PAUSED           the view says so - bridge_next's own sentence, `next` null - and marks nothing
//   N8  approval request its view names it as one and never shows the action (bridge_next does)
//   N9  a report         type «report»; N10 the last item closed: `next` null, `remaining` 0, and bridge_next says the queue is empty
//   N11 nothing more     every view has only the short fields; no presentation id, session id, path, command or whole body
//   N12 what the AI reads the descriptions of the four tools and the server's instructions say it, and say it is a view that
//                        decides nothing
//   N13 taint            bridge_close now returns a chat's words, so it is a Mac-data tool like bridge_send and bridge_decide
//   N14 unreadable       a view that cannot be read says so - it never reads as an empty queue
// Run: TMPDIR="$PWD/.tmp" node --no-warnings test/remote-next-in-reply.mjs
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { b, sql, SRC, D, chat, start, connect, call, cleanup, hook, sleep, live, listed as liveListed } from './fixtures/remote-koe-http.mjs';
const fails = []; let passed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'DUMP'} ${label}${detail ? ' - ' + String(detail).replace(/\s+/g, ' ').slice(0, 500) : ''}`);
  if (ok) passed++; else fails.push(label);
};
const VIEW = /Next in the queue - a view only[^\n]*\n<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>$/;
const NEXT_LINE = /(Next|Still being discussed): item #(\d+) from (.*?) \((\w+), (asks a question|reports)\) - presentation_id (p_[0-9a-f]+)\. (\d+) more wait after it\./;
const views = [];
const viewOf = (t) => { const m = VIEW.exec(t); let v = null; try { v = m ? JSON.parse(m[1]) : null; } catch { /* the check says it */ } views.push({ t, v }); return v; };
const presented = (t) => { const m = NEXT_LINE.exec(t); return m ? { still: m[1] !== 'Next', id: Number(m[2]), chat: m[3], pid: m[6], more: Number(m[7]) } : null; };
// the queue's own rows. `deliveries` is left out of the comparisons: the answers' own delivery is its legitimate change, and the gateway may annotate one
const QUEUE_TABLES = ['items', 'approvals', 'decisions'];
const dump = (tables = QUEUE_TABLES) => JSON.stringify([...tables.map(t => [t, b.db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all()]), ['mode', b.db.prepare("SELECT * FROM orchestration WHERE k = 'mode'").all()]]);
const sameViewAndNext = (v, n) => !!v?.next && !!n && v.next.item_id === n.id && v.remaining === n.more && v.next.being_discussed === n.still;
// One fixed start time for every back-dated item, so the order between them does not drift when a run under load takes
// minutes between two put() calls (seen once at load ~80: qa2 at 9 min became newer than qb at 8 min).
// 0 means now: N17 needs an item that is younger than an instruction made just before it.
const T0 = Date.now();
const ago = (min) => (min === 0 ? Date.now() : T0 - min * 60_000);
// R19 F11 (0.5.5): the age a view may give an item put `min` minutes before T0, read after the view: never less than `min`, and at most
// `min` + the whole minutes the run has taken since T0 - a run under load that reaches N9 6 min after T0 no longer reads as a fault
// (the 5-min window N1 and N9 had), and an age off by more than the run's own time is still red
const ageMax = (min) => min + Math.ceil((Date.now() - T0) / 60_000);
const put = (c, body, min) => { const it = b.enqueue({ agent: 'claude', sessionId: c.sid, body }).item; sql('UPDATE items SET created_at = ? WHERE id = ?', ago(min), it.id); return b.item(it.id); };
// a missing function is a named red check, never a crash of the whole run (the lesson of K054: «a fault, not red»)
const tryIt = (f) => { try { return f(); } catch (e) { return { threw: e.message }; } };
const ACTION = 'rm -rf /tmp/cmcp-next-proeve && echo klar';
try {
  // five chats that ask or report, two that only receive an instruction
  const A = chat('na-a'), B = chat('na-b'), Dd = chat('na-d'), F = chat('na-f'), G = chat('na-g'), E1 = chat('na-e1'), E2 = chat('na-e2');
  const qa = put(A, 'Chat A spørger: skal jeg køre migrationen?', 10), qb = put(B, 'Chat B spørger: må jeg slette cachen?', 8);
  const qd = put(Dd, 'Chat D spørger: hvilken branch skal jeg bruge?', 5), rf = put(F, 'Chat F er færdig, og rapporten ligger klar i mappen.', 3);
  check('N setup: four items wait - three questions (oldest first) and a report after them', JSON.stringify(b.queueOrder().map(i => i.id)) === JSON.stringify([qa.id, qb.id, qd.id, rf.id])
    && [qa, qb, qd].every(i => i.kind === 'question') && rf.kind !== 'question', JSON.stringify(b.queueOrder().map(i => [i.id, i.kind])));
  await start();
  const send = (to, text) => call('bridge_send', { session_id: to.sid, instruction: text, wait_seconds: 0 });

  // ---- N1 / N2: a free instruction to a chat that has no item - the answer ends with the oldest question
  const before = dump(), deliveriesBefore = b.db.prepare('SELECT COUNT(*) AS n FROM deliveries').get().n;
  const s1 = await send(E1, 'Prøve N1: fortsæt med opgaven.');
  const v1 = viewOf(s1.t);
  check('N1 the answer of bridge_send ends with next, fenced as data: the oldest question - chat, type, text, age - the queue ACTIVE, and how many wait after it',
    !!v1 && v1.queue === 'ACTIVE' && v1.next?.item_id === qa.id && v1.next.chat === 'chat na-a' && v1.next.type === 'question' && /skal jeg køre migrationen/.test(v1.next.text)
      && v1.next.age_minutes >= 10 && v1.next.age_minutes <= ageMax(10) && v1.next.being_discussed === false && v1.remaining === 3 && /delivery #\d+/i.test(s1.t), JSON.stringify(v1));
  // the answer's own instruction is the one change; every row of the queue's tables is what it was
  const deliveriesAfter = b.db.prepare('SELECT COUNT(*) AS n FROM deliveries').get().n;
  check('N2 next is only a view: no item taken, no presentation made, no decision recorded - items, approvals, decisions and the queue\'s mode are row for row the same, and the one new row is the instruction itself',
    dump() === before && b.item(qa.id).status === 'open' && b.item(qa.id).presentation_id == null && b.item(qa.id).taken_at == null && deliveriesAfter === deliveriesBefore + 1,
    `${b.item(qa.id).status} ${b.item(qa.id).presentation_id} deliveries ${deliveriesBefore} -> ${deliveriesAfter}`);
  // the item is put back as the queue had it (a no-op for a view that wrote nothing), so this check does not rest on the one before it
  sql("UPDATE items SET status = 'open', presentation_id = NULL, presented_at = NULL, taken_at = NULL WHERE id = ?", qa.id);
  const d0 = dump(), pk1 = tryIt(() => b.peek()), pk2 = tryIt(() => b.peek()), d1 = dump();
  check('N2 Bridge#peek on its own writes nothing: every row of items, approvals and decisions, and the mode of the queue, is the same after two peeks - and it hands out no presentation_id',
    d0 === d1 && pk1.item?.id === qa.id && !!pk1.item && !('presentation_id' in pk1.item) && pk2.item?.id === qa.id && pk1.waiting === 3, JSON.stringify([pk1.item?.id, 'presentation_id' in (pk1.item || {}), pk1.waiting, pk1.threw]));
  const n1 = await call('bridge_next');
  const p1 = presented(n1.t);
  check('N1b it is the item bridge_next then presents - the same chat and item, «3 more wait after it» - and only now is a presentation made', sameViewAndNext(v1, p1) && p1.chat === v1.next.chat && !p1.still
    && b.item(qa.id).presentation_id === p1.pid && b.item(qa.id).status === 'taken', JSON.stringify([p1, v1?.remaining]));

  // ---- N3: the item bridge_next presented is next again, being discussed - under the same presentation
  const s2 = await send(E2, 'Prøve N3: en anden ting imens.');
  const v2 = viewOf(s2.t);
  check('N3 an item that is being discussed comes back as next with being_discussed true, under the SAME presentation - none is made', v2?.next?.item_id === qa.id && v2.next.being_discussed === true && v2.remaining === 3
    && b.item(qa.id).presentation_id === p1.pid && b.db.prepare('SELECT COUNT(*) AS n FROM items WHERE presentation_id IS NOT NULL').get().n === 1, JSON.stringify(v2));

  // ---- N4: chat A's answer is approved; A has asked again (older than B's question) - the rule «not the same chat twice in a row» holds in the view
  const qa2 = put(A, 'Chat A spørger igen: hvilken branch?', 9);
  check('N4 setup: without the rule the oldest waiting item would be chat A again', b.queueOrder()[0].id === qa2.id && b.queueOrder().map(i => i.id).join() === [qa2.id, qb.id, qd.id, rf.id].join(), JSON.stringify(b.queueOrder().map(i => i.id)));
  const d1a = await call('bridge_decide', { presentation_id: p1.pid, decision: 'approve', instruction: 'Ja, kør migrationen på dev.' });
  const v3 = viewOf(d1a.t);
  check('N4 the answer of bridge_decide ends with next: chat B (not chat A again, though A waits with the older question), three wait after it, and nothing of it is marked',
    /Approved and sent/.test(d1a.t) && v3?.next?.item_id === qb.id && v3.next.chat === 'chat na-b' && v3.remaining === 3 && v3.next.being_discussed === false
      && b.item(qb.id).status === 'open' && b.item(qb.id).presentation_id == null && b.item(qa2.id).status === 'open', JSON.stringify(v3));
  const n2 = await call('bridge_next'), p2 = presented(n2.t);
  check('N4b ...and it is the item bridge_next then presents, with the same count', sameViewAndNext(v3, p2) && p2.chat === v3.next.chat, JSON.stringify([p2, v3?.remaining]));

  // ---- N5: «later» moves B to the back: the view is the oldest of the others
  const d2 = await call('bridge_decide', { presentation_id: p2.pid, decision: 'later' });
  const v4 = viewOf(d2.t);
  check('N5 after «later» the view is the oldest question of another chat (A\'s second), three wait after it - B went to the back', /back of the line/.test(d2.t) && v4?.next?.item_id === qa2.id && v4.remaining === 3
    && b.item(qa2.id).status === 'open' && b.item(qa2.id).presentation_id == null, JSON.stringify(v4));
  const n3 = await call('bridge_next'), p3 = presented(n3.t);
  check('N5b ...and it is the item bridge_next then presents', sameViewAndNext(v4, p3), JSON.stringify([p3, v4?.remaining]));

  // ---- N6: bridge_close of another item - the view is the item still being discussed
  const c1 = await call('bridge_close', { item_id: qd.id, reason: 'prøve N6' });
  const v5 = viewOf(c1.t);
  check('N6 the answer of bridge_close ends with next too: the item still being discussed, with two waiting after it', /Item #\d+ closed/.test(c1.t) && b.item(qd.id).status === 'closed'
    && v5?.next?.item_id === qa2.id && v5.next.being_discussed === true && v5.remaining === 2 && b.item(qa2.id).presentation_id === p3.pid, JSON.stringify(v5));
  const n3b = await call('bridge_next'), p3b = presented(n3b.t);
  check('N6b ...and bridge_next says «Still being discussed» for the same item and count', sameViewAndNext(v5, p3b) && p3b.pid === p3.pid, JSON.stringify([p3b, v5?.remaining]));
  const d3 = await call('bridge_decide', { presentation_id: p3.pid, decision: 'close', note: 'prøve N6' });
  const v6 = viewOf(d3.t);
  const n4 = await call('bridge_next'), p4 = presented(n4.t);
  check('N6c «close» ends with next as well: B\'s question is next, the report after it, and bridge_next presents the same', v6?.next?.item_id === qb.id && v6.remaining === 1 && sameViewAndNext(v6, p4), JSON.stringify([v6, p4]));

  // ---- N7: PAUSED
  await call('bridge_pause', { reason: 'prøve N7' });
  const itemsPaused = JSON.stringify(b.db.prepare('SELECT * FROM items ORDER BY rowid').all());
  const s3 = await send(E1, 'Prøve N7: medens køen er sat på pause.');
  const v7 = viewOf(s3.t), n5 = await call('bridge_next');
  check('N7 while the queue is PAUSED the view says so - next null, the queue\'s count, and bridge_next\'s own sentence word for word - and marks nothing',
    v7?.queue === 'PAUSED' && v7.next === null && v7.remaining === 1 && typeof v7.note === 'string' && n5.t === v7.note && /PAUSED/.test(v7.note)
      && JSON.stringify(b.db.prepare('SELECT * FROM items ORDER BY rowid').all()) === itemsPaused, JSON.stringify([v7, n5.t]));
  await call('bridge_resume');

  // ---- N8: an approval request - never the action
  const ap = b.reportTurn({ agent: 'claude', sessionId: G.sid, body: `Jeg vil gerne gøre én ting.\n\n\`\`\`cmcp-approval\n${JSON.stringify({ action: ACTION, risk: 'high', why: 'prøve N8' })}\n\`\`\`\nMå jeg?`, verified: true });
  sql('UPDATE items SET created_at = ? WHERE id = ?', ago(20), ap.item.id);
  const c2 = await call('bridge_close', { item_id: qb.id, reason: 'prøve N8' });
  const v8 = viewOf(c2.t);
  check('N8 an approval request is named as one and its action is not in the view (its summary holds it - positive control: the item\'s summary does)',
    !!ap.approval && b.item(ap.item.id).summary.includes('rm -rf') && v8?.next?.item_id === ap.item.id && v8.next.approval_request === true && v8.next.type === 'question' && v8.remaining === 1
      && !c2.t.includes('rm -rf') && !c2.t.includes('/tmp/cmcp-next-proeve') && !c2.t.includes('cmcp-approval') && /only the person decides/.test(v8.next.text), JSON.stringify(v8));
  const n6 = await call('bridge_next'), p6 = presented(n6.t);
  check('N8b ...while bridge_next shows the exact action, and presents the same item with the same count', sameViewAndNext(v8, p6) && n6.t.includes(ACTION) && n6.t.includes(`APPROVAL REQUEST ${ap.approval.id}`), JSON.stringify(p6));

  // ---- N9 / N10: the report, then the last item
  const c3 = await call('bridge_close', { item_id: ap.item.id, reason: 'prøve N9' });
  const v9 = viewOf(c3.t);
  check('N9 a report is type «report»; the question before it is closed; nothing waits after it', v9?.next?.item_id === rf.id && v9.next.type === 'report' && v9.next.chat === 'chat na-f' && v9.next.age_minutes >= 3 && v9.next.age_minutes <= ageMax(3) && v9.remaining === 0
    && /Chat F er færdig/.test(v9.next.text), JSON.stringify(v9));
  const n7 = await call('bridge_next'), p7 = presented(n7.t);
  check('N9b ...and it is the item bridge_next presents, «0 more wait after it»', sameViewAndNext(v9, p7), JSON.stringify([p7, v9?.remaining]));
  const c4 = await call('bridge_close', { item_id: rf.id, reason: 'prøve N10' });
  const v10 = viewOf(c4.t), n8 = await call('bridge_next');
  check('N10 the last item closed: next null, remaining 0, the queue ACTIVE - and bridge_next says the queue is empty', v10?.queue === 'ACTIVE' && v10.next === null && v10.remaining === 0 && n8.t === 'The queue is empty.', JSON.stringify([v10, n8.t]));

  // ---- N11: nothing more than the short fields
  const SHORT = new Set(['item_id', 'chat', 'type', 'text', 'age_minutes', 'being_discussed', 'approval_request']);
  const sids = [A, B, Dd, F, G, E1, E2].map(c => c.sid), shown = views.filter(x => x.v?.next);
  const leaks = views.flatMap(({ t }) => [/p_[0-9a-f]{16}/.test(t.slice(t.lastIndexOf('Next in the queue'))) ? 'presentation id' : null, ...sids.map(s => (t.slice(t.lastIndexOf('Next in the queue')).includes(s) ? `session ${s}` : null)), t.slice(t.lastIndexOf('Next in the queue')).includes(D.proj) ? 'project path' : null, t.slice(t.lastIndexOf('Next in the queue')).includes(D.projects) ? 'transcript path' : null].filter(Boolean));
  check('N11 every view has only the short fields (item_id, chat, type, text, age_minutes, being_discussed, and approval_request on a request) - no presentation id, session id, path or command; the text is at most 140 characters',
    views.length === 10 && views.every(x => x.v) && shown.length === 8 && shown.every(({ v }) => Object.keys(v.next).every(k => SHORT.has(k)) && Object.keys(v.next).length >= 6 && v.next.text.length <= 140) && leaks.length === 0,
    `${views.length} views, ${shown.length} with an item; ${leaks.join(', ') || 'no leak'}`);
  const longBody = `${'Chat A spørger igen og igen om noget meget langt: skal jeg køre migrationen på dev, på staging og på prod? '.repeat(6)}Til sidst: må jeg det?`;
  const long = put(chat('na-lang'), longBody, 2);
  const sl = await send(E2, 'Prøve N11: en lang tekst står i køen.'), vl = viewOf(sl.t);
  check('N11b a long message is cut to 140 characters in the view - and bridge_next still gives it whole', vl?.next?.item_id === long.id && vl.next.text.length === 140 && longBody.length > 500 && (await call('bridge_next')).t.includes('Til sidst: må jeg det?'), JSON.stringify(vl?.next?.text?.length));
  await call('bridge_close', { item_id: long.id, reason: 'prøve N11' });

  // ---- N15-N20: an item the owner has ANSWERED, whose instruction has not reached the chat yet (N15 of the first build stated it as a
  //      known property of bridge_next; the owner's goal «never miss anything» turned it into a fix: not offered again, not lost from sight)
  const mkAnswered = async (name, { tied = true } = {}) => {
    const c = chat(name), q = put(c, `Chat ${name} spørger: skal jeg fortsætte?`, 4);
    const r = await call('bridge_send', { session_id: c.sid, ...(tied ? { item_id: q.id } : {}), instruction: `Ja, fortsæt (${name}).`, wait_seconds: 0 });
    return { c, q, r, d: Number(r.t.match(/delivery #(\d+)/i)?.[1]) };
  };
  const awaitingIds = () => { const r = tryIt(() => b.awaitingDelivery()); return Array.isArray(r) ? r : []; };   // a missing method is a red check, not a crash
  const inLine = (q) => b.queueOrder().some(i => i.id === q.id), counted = (q) => awaitingIds().includes(q.id);
  const Hh = await mkAnswered('na-h'), J = chat('na-j'), qj = put(J, 'Chat J spørger: hvilken port?', 2);
  const sh = await send(E2, 'Prøve N15: en instruktion til en anden chat.');
  const vh = viewOf(sh.t), stBefore = JSON.parse((await call('bridge_status')).t), nh = await call('bridge_next'), ph = presented(nh.t);
  check('N15 an item the owner has answered, whose instruction is still on its way to the chat, is not offered again - not as next in the view, not by bridge_next - and the view counts it as awaiting_delivery',
    Hh.d > 0 && b.item(Hh.q.id).status === 'open' && b.delivery(Hh.d).status === 'pending' && vh?.next?.item_id === qj.id && vh.remaining === 0 && vh.awaiting_delivery === 1 && sameViewAndNext(vh, ph)
      && /1 item\(s\) are not offered again while an instruction from the person to their chat, made after them, has no outcome yet/.test(nh.t), JSON.stringify([Hh.d, b.delivery(Hh.d)?.status, vh, ph]));
  check('N15b ...bridge_status counts it the same way: waiting leaves it out, awaiting_delivery has it, and it is not counted as history',
    stBefore.waiting === 1 && stBefore.awaiting_delivery === 1 && stBefore.history_open === 0 && stBefore.next?.item_id === qj.id, JSON.stringify([stBefore.waiting, stBefore.awaiting_delivery, stBefore.history_open, stBefore.next]));
  const cq = await call('bridge_close', { item_id: qj.id, reason: 'prøve N15' }), vc = viewOf(cq.t), ne = await call('bridge_next');
  check('N15c ...with the last other item closed, next is null and remaining 0 - but awaiting_delivery still says 1, and bridge_next says so in words: the answered item is neither offered again nor lost from sight',
    vc?.queue === 'ACTIVE' && vc.next === null && vc.remaining === 0 && vc.awaiting_delivery === 1 && /^The queue is empty\. 1 item\(s\) are not offered again while an instruction from the person to their chat, made after them, has no outcome yet/.test(ne.t), JSON.stringify([vc, ne.t]));

  await call('bridge_close', { item_id: Hh.q.id, reason: 'prøve N15' });
  // N16: the queue's own marks of a delivery that will not arrive - the item is back in the order at once, no state of its own
  const back = [];
  for (const [kind, mark] of [['failed', (x) => b.fail(x.d, 'the chat could not be reached')], ['unreachable', (x) => b.markUnreachable(x.c.sid, 'closed, could not be reopened')],
    ['stale', (x) => b.markStale(b.delivery(x.d), b.session(x.c.sid), 'test')], ['withdrawn', (x) => b.withdraw(x.d, 'the owner changed their mind')]]) {
    const x = await mkAnswered(`na-16-${kind}`, { tied: kind !== 'stale' });
    const hidden = !inLine(x.q) && counted(x.q);
    mark(x);
    const nx = presented((await call('bridge_next')).t);
    back.push({ kind, hidden, inLine: inLine(x.q) || nx?.id === x.q.id, next: nx?.id === x.q.id, counted: counted(x.q), status: b.delivery(x.d)?.status, blocked: b.delivery(x.d)?.blocked_kind });
    await call('bridge_close', { item_id: x.q.id, reason: 'prøve N16' });
  }
  check('N16 when the delivery fails, is withdrawn, its chat cannot be reached or it goes stale (the queue\'s own marks), the item is back in the order at once - bridge_next names it again, awaiting_delivery no longer counts it',
    back.length === 4 && back.every(r => r.hidden && r.inLine && r.next && !r.counted), JSON.stringify(back));
  const Fv = await mkAnswered('na-16-view'); b.fail(Fv.d, 'the chat could not be reached');
  const sv = await call('bridge_send', { session_id: chat('na-16-target').sid, instruction: 'Prøve N16: for at få visningen.', wait_seconds: 0 }), vv = viewOf(sv.t);
  check('N16b ...and the view at the end of the next answer names it, with awaiting_delivery 0', vv?.next?.item_id === Fv.q.id && vv.awaiting_delivery === 0 && vv.remaining === 0, JSON.stringify(vv));
  await call('bridge_close', { item_id: Fv.q.id, reason: 'prøve N16' });
  // N16c (R19 F7, 0.5.5 - already true since 0.5.4 runde 5, locked here): a «delivery» receipt the sweep gave before the start is no
  //      outcome once the chat has started on it after all (claim leaves the receipt, markStartedOne does not clear it)
  const Fs = await mkAnswered('na-16-started', { tied: false });
  b.markBlocked(Fs.d, 'queued for 5 min: nothing started it');
  const backWhenMarked = inLine(Fs.q) && !counted(Fs.q);
  sql("UPDATE deliveries SET status = 'handed_over', delivered_at = ?, started_at = ? WHERE id = ?", Date.now(), Date.now(), Fs.d);
  check('N16c a «blocked» receipt from before the start no longer brings the item back once the chat has started on the instruction: it is hidden again, and counted',
    backWhenMarked && b.delivery(Fs.d)?.blocked_kind === 'delivery' && !inLine(Fs.q) && counted(Fs.q), JSON.stringify([backWhenMarked, b.delivery(Fs.d)?.blocked_kind, inLine(Fs.q), counted(Fs.q)]));
  sql('UPDATE deliveries SET completed_at = ? WHERE id = ?', Date.now(), Fs.d);   // an outcome: it hides nothing later
  await call('bridge_close', { item_id: Fs.q.id, reason: 'prøve N16c' });

  // N17: what does not answer an item does not hide it
  const X = chat('na-17-x'), qx = put(X, 'Chat X spørger: må jeg gå videre?', 5), dx = b.send({ sessionId: chat('na-17-other').sid, instruction: 'Til en anden chat.' });
  const Y = chat('na-17-y'), dBefore = b.send({ sessionId: Y.sid, instruction: 'Før punktet.' }), qy = put(Y, 'Chat Y spørger: skal jeg ringe?', 0);
  const Zc = chat('na-17-z'), qz1 = put(Zc, 'Chat Z spørger: første spørgsmål?', 6), dz = b.send({ sessionId: Zc.sid, instruction: 'Svar på det første.', itemId: qz1.id }), qz2 = put(Zc, 'Chat Z spørger: andet spørgsmål?', 3);
  check('N17 what does not answer an item does not hide it: an instruction to another chat, one made before the item, and one tied to an older item of the same chat',
    inLine(qx) && !counted(qx) && inLine(qy) && !counted(qy) && inLine(qz2) && !counted(qz2), JSON.stringify([inLine(qx), inLine(qy), inLine(qz2), awaitingIds()]));
  for (const id of [dx.id, dBefore.id, dz.id]) b.fail(id, 'test end');
  for (const q of [qx, qy, qz1, qz2]) await call('bridge_close', { item_id: q.id, reason: 'prøve N17' });

  // N18: the item being discussed - the owner's answer to it was sent as a free instruction, the way ChatGPT mostly sends it
  const M = chat('na-18'), qm = put(M, 'Chat M spørger: skal jeg slette den?', 3), nm = presented((await call('bridge_next')).t);
  const h18 = JSON.parse((await call('bridge_status')).t).history_open;   // R19 F5: history before the answer is sent
  const sm = await call('bridge_send', { session_id: M.sid, instruction: 'Prøve N18: nej, behold den.', wait_seconds: 0 }), vm = viewOf(sm.t), nm2 = await call('bridge_next');
  const h18b = JSON.parse((await call('bridge_status')).t).history_open;
  check('N18 an item being discussed is not offered again once the owner\'s answer to it is on its way: the view has no next, counts it as awaiting_delivery, and bridge_next says the same - no new presentation is made',
    nm?.id === qm.id && vm?.next === null && vm.awaiting_delivery === 1 && vm.remaining === 0 && /^The queue is empty\. 1 item\(s\) are not offered again/.test(nm2.t) && b.item(qm.id).status === 'taken' && b.db.prepare('SELECT COUNT(*) AS n FROM items WHERE presentation_id IS NOT NULL AND id = ?').get(qm.id).n === 1, JSON.stringify([nm, vm, nm2.t]));
  check('N18b (R19 F5) ...and `history_open` in bridge_status stays what it was: the item being discussed is not history, and it is never below 0',
    Number.isInteger(h18) && h18 >= 0 && h18b === h18, JSON.stringify([h18, h18b]));
  await call('bridge_close', { item_id: qm.id, reason: 'prøve N18' });

  // N19: an approval request is answered only through its own decision
  const G2 = chat('na-19'), ap2 = b.reportTurn({ agent: 'claude', sessionId: G2.sid, body: `Jeg vil gerne gøre én ting.\n\n\`\`\`cmcp-approval\n${JSON.stringify({ action: 'Handling for N19 (harmløs).', risk: 'low', why: 'prøve N19' })}\n\`\`\`\nMå jeg?`, verified: true });
  sql('UPDATE items SET created_at = ? WHERE id = ?', ago(2), ap2.item.id);
  const d19 = b.send({ sessionId: G2.sid, instruction: 'Prøve N19: en fri instruktion til samme chat.' });
  check('N19 an approval request is not taken out of the order by a free instruction to its chat - it always waits, and it is not counted as awaiting_delivery', !!ap2.approval && inLine(ap2.item) && !counted(ap2.item), JSON.stringify([inLine(ap2.item), awaitingIds()]));
  b.fail(d19.id, 'test end'); await call('bridge_close', { item_id: ap2.item.id, reason: 'prøve N19' });

  // N20 (R19 F1): the mod confirms a free instruction at the start of the chat's turn - the way ChatGPT mostly sends one - and nothing
  //      closes the item it answered. Until the chat has an outcome the item stays out of the order; an outcome brings it back.
  const Zq = chat('na-20'), q20 = put(Zq, 'Chat Q spørger: skal jeg fortsætte?', 2), d20 = b.send({ sessionId: Zq.sid, instruction: 'Ja.' }), hiddenBefore = !inLine(q20);
  b.confirmDelivery(d20.id); sql("UPDATE deliveries SET via = 'mod', started_at = ? WHERE id = ?", Date.now(), d20.id);
  const s20 = await send(chat('na-20-target'), 'Prøve N20: for at få visningen.'), v20 = viewOf(s20.t);
  const hiddenConfirmed = !inLine(q20) && counted(q20) && v20?.next?.item_id !== q20.id && v20?.awaiting_delivery === 1;
  sql('UPDATE deliveries SET completed_at = ? WHERE id = ?', Date.now(), d20.id);
  check('N20 an item answered by a free instruction the mod has confirmed is not offered again while the chat works on it - not in the order, not as next in the view - and is back once the instruction has an outcome',
    hiddenBefore && b.delivery(d20.id).status === 'confirmed' && b.item(q20.id).status === 'open' && hiddenConfirmed && inLine(q20) && !counted(q20),
    JSON.stringify([hiddenBefore, b.delivery(d20.id).status, b.item(q20.id).status, hiddenConfirmed, v20, inLine(q20), counted(q20)]));
  await call('bridge_close', { item_id: q20.id, reason: 'prøve N20' });

  // N21 (R19 F2): never longer than STALE_MS - a pending instruction nothing hands over again, and a hand-over whose chat died after it
  //      started, both made 7 h ago, do not hide the item; the same pair made 5 h ago does (the control that the check can tell them apart)
  const old = [];
  for (const h of [7, 5]) for (const state of ['pending', 'handed_over']) {
    const c = chat(`na-21-${h}-${state}`), q = put(c, `Chat ${h}t spørger: skal jeg fortsætte?`, h * 60 + 30), d = b.send({ sessionId: c.sid, instruction: 'Ja.' });
    // R19b F5 (0.5.5): the rewrite and the read in ONE transaction in this process. The gateway's sweep (every 15 s, another process on this
    // database) would mark a 5-h-old pending row «queued for 300 min» between the two - a mark that brings the item back - and N21's
    // control was red without a fault. Holding the write lock, its writes wait (busy_timeout) until the row has been read.
    b.db.exec('BEGIN IMMEDIATE');
    try {
      sql('UPDATE deliveries SET created_at = ? WHERE id = ?', T0 - h * 3600_000, d.id);
      if (state === 'handed_over') sql("UPDATE deliveries SET status = 'handed_over', delivered_at = ?, started_at = ? WHERE id = ?", T0 - h * 3600_000, T0 - h * 3600_000, d.id);
      old.push({ h, state, d: d.id, q, status: b.delivery(d.id)?.status, inLine: inLine(q), counted: counted(q) });
    } finally { b.db.exec('COMMIT'); }
  }
  check('N21 an answer that has had no outcome for 6 hours no longer hides its item: pending or handed over 7 h ago, the item is back in the order (made 5 h ago, it is still hidden)',
    old.length === 4 && old.every(r => r.status === r.state && (r.h === 7 ? r.inLine && !r.counted : !r.inLine && r.counted)), JSON.stringify(old.map(({ q, ...r }) => r)));
  for (const r of old) { tryIt(() => b.fail(r.d, 'test end')); await call('bridge_close', { item_id: r.q.id, reason: 'prøve N21' }); }

  // N22 (R19b F2, 0.5.5): Codex has no Stop hook. The delivery its `codex exec resume` run confirmed after 15 s got no outcome, so the
  //      item the owner had answered stayed out of the order for 6 h - also when the run failed after those 15 s. Now Codex's notify
  //      gives the outcome (as a Claude turn's Stop hook does), and a run that ends without exit 0 is one. The real codexDeliver and
  //      Jobs in this process, a stand-in codex (it runs 20 s, past the 15 s codexDeliver waits, and exits as its plan says) and
  //      the real notify hook as its own process.
  {
    const { RemoteTools: RT22 } = await import(join(SRC, 'tools.js')), { Jobs } = await import(join(SRC, 'jobs.js'));
    const PLAN = join(D.bin, 'codex-plan.json'), plan = {};
    writeFileSync(join(D.bin, 'codex'), `#!${process.execPath}\nconst a = process.argv.slice(2), p = JSON.parse(require('fs').readFileSync(${JSON.stringify(PLAN)}, 'utf8'))[a[a.indexOf('resume') + 1]] || { ms: 0, code: 0 };\nsetTimeout(() => process.exit(p.code), p.ms);\n`, { mode: 0o755 });
    const jobs22 = new Jobs(), rt22 = new RT22({ jobs: jobs22, status: { activity() {}, error() {} } }); rt22._bridge = b;
    const notify = (sid, text) => hook('codex-notify', {}, [JSON.stringify({ type: 'agent-turn-complete', 'thread-id': sid, cwd: D.proj, 'last-assistant-message': text })]);
    const cx = async (name, code) => {
      const sid = randomUUID(); b.register({ agent: 'codex', sessionId: sid, label: `codex ${name}`, cwd: D.proj, transcript: null, waitMinutes: 0 });
      plan[sid] = { ms: 20_000, code }; writeFileSync(PLAN, JSON.stringify(plan));
      await notify(sid, `Codex ${name} spørger: skal jeg rette de to fejl?`);
      const q = b.db.prepare("SELECT * FROM items WHERE session_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(sid);
      return { sid, q, d: b.send({ sessionId: sid, instruction: `Ja, ret dem (${name}).` }) };
    };
    const ok = await cx('n22-svar', 0), bad = await cx('n22-fejl', 3);
    const said = (await Promise.all([ok, bad].map(x => Promise.resolve().then(() => rt22.codexDeliver(x.d, b.session(x.sid))).catch(e => ({ threw: e.message })))))
      .map(x => x?.content?.[0]?.text || x?.threw || '');
    const hid = [ok, bad].map(x => ({ status: b.delivery(x.d.id)?.status, hidden: !!x.q && !inLine(x.q) && counted(x.q) }));
    // the run that ends well: Codex's turn ends with an answer that does not ring (kept as a step), and its notify comes
    await notify(ok.sid, 'Jeg har rettet begge fejl, og prøverne er grønne.');
    const lcOk = b.lifecycle(b.delivery(ok.d.id));
    check('N22 a Codex chat\'s answer is the outcome of the instruction it was given (its notify, as a Claude turn\'s Stop hook): the item the owner answered is back in the order at once, not after 6 h',
      !!ok.q && ok.q.kind === 'question' && hid[0].status === 'confirmed' && hid[0].hidden && /Delivered into Codex session/.test(said[0]) && ['answered', 'completed'].includes(lcOk.state) && !!lcOk.receipts.started && inLine(ok.q) && !counted(ok.q),
      JSON.stringify({ q: ok.q?.kind, before: hid[0], said: said[0].slice(0, 80), after: lcOk.state, started: lcOk.receipts.started, inLine: inLine(ok.q), counted: counted(ok.q) }));
    // the run that fails after codexDeliver confirmed it: blocked with why, the item back
    let lcBad = null; for (let i = 0; i < 100 && !(lcBad = b.lifecycle(b.delivery(bad.d.id)))?.receipts?.blocked; i++) await sleep(200);
    check('N22 a Codex run that fails after its delivery was confirmed is that instruction\'s outcome: blocked with why («codex exited 3»), and the item is back in the order at once - not hidden for 6 h',
      !!bad.q && hid[1].status === 'confirmed' && hid[1].hidden && lcBad?.state === 'blocked' && lcBad.receipts.blocked_kind === 'delivery' && /^codex exited 3\b/.test(lcBad.receipts.reason || '') && inLine(bad.q) && !counted(bad.q),
      JSON.stringify({ before: hid[1], after: lcBad && { state: lcBad.state, kind: lcBad.receipts.blocked_kind, reason: lcBad.receipts.reason }, inLine: inLine(bad.q), counted: counted(bad.q) }));
    for (const j of jobs22.running()) jobs22.killGroup(j, 'SIGKILL');   // nothing of ours runs on (both have ended by now)
    for (const x of [ok, bad]) if (x.q) await call('bridge_close', { item_id: x.q.id, reason: 'prøve N22' });
  }

  // N23 (R19 F6, 0.5.5): bridge_next went past the item being discussed because the owner's answer to it was on its way, and presented
  //      the next. The first stays taken: it was neither counted nor offered again when its delivery failed - not until its
  //      presentation lapsed 30 min later (and not at all once the newer one was approved).
  {
    const P6 = chat('na-23-p'), R6 = chat('na-23-r'), qp = put(P6, 'Chat P spørger: skal jeg rydde op?', 3), np = presented((await call('bridge_next')).t);
    const qr = put(R6, 'Chat R spørger: hvilken port skal jeg bruge?', 2);
    const sp = await call('bridge_send', { session_id: P6.sid, instruction: 'Prøve N23: ja, ryd op.', wait_seconds: 0 }), dp = Number(sp.t.match(/delivery #(\d+)/i)?.[1]);
    const nr = presented((await call('bridge_next')).t), st23 = JSON.parse((await call('bridge_status')).t);
    check('N23 setup: the item being discussed (P) is gone past once the answer to it is on its way, and the next one (R) is presented',
      np?.id === qp.id && nr?.id === qr.id && !nr.still && b.item(qp.id).status === 'taken' && b.delivery(dp)?.status === 'pending', JSON.stringify([np, nr, b.item(qp.id)?.status, b.delivery(dp)?.status]));
    check('N23 (R19 F6) ...while R is discussed, P is still counted as awaiting_delivery - not lost from sight', st23.awaiting_delivery === 1 && st23.being_discussed?.item_id === qr.id, JSON.stringify([st23.awaiting_delivery, st23.being_discussed]));
    b.fail(dp, 'the chat could not be reached');
    const nr2 = presented((await call('bridge_next')).t);
    check('N23b ...its delivery fails: R is still being discussed, and P is counted among those that wait after it', nr2?.id === qr.id && nr2.still && nr2.more === 1, JSON.stringify(nr2));
    const st23b = JSON.parse((await call('bridge_status')).t);
    check('N23b (review K1) ...and bridge_status counts it the same way: P waits (waiting 1, the question and its time), none awaits delivery, R is being discussed',
      st23b.waiting === 1 && st23b.questions === 1 && !!st23b.oldest_waiting_since && st23b.awaiting_delivery === 0 && st23b.being_discussed?.item_id === qr.id,
      JSON.stringify([st23b.waiting, st23b.questions, st23b.oldest_waiting_since, st23b.awaiting_delivery, st23b.being_discussed]));
    await call('bridge_decide', { presentation_id: nr.pid, decision: 'approve', instruction: 'Prøve N23: brug port 8080.' });
    const n23 = await call('bridge_next'), pp = presented(n23.t);
    check('N23c ...R is approved: P is offered again at once, under its own presentation («Still being discussed») - not 30 min later', pp?.id === qp.id && pp.still && pp.pid === np.pid, n23.t.slice(0, 160));
    for (const q of [qp, qr]) await call('bridge_close', { item_id: q.id, reason: 'prøve N23' }, { allowError: true });
    for (const d of b.db.prepare("SELECT id FROM deliveries WHERE session_id = ? AND status = 'pending'").all(R6.sid)) b.fail(d.id, 'test end');
  }

  // N23d (review K1, 2/12): the newest item being discussed has its answer on its way, and the older one's answer failed: bridge_next
  //       offers the older one again - bridge_status must name that one as being discussed, not the newest.
  {
    const P7 = chat('na-23d-p'), R7 = chat('na-23d-r'), qp = put(P7, 'Chat P spørger: må jeg slette den gamle gren?', 3), np = presented((await call('bridge_next')).t);
    const qr = put(R7, 'Chat R spørger: hvilken database?', 2);
    const sp = await call('bridge_send', { session_id: P7.sid, instruction: 'Prøve N23d: ja.', wait_seconds: 0 }), dp = Number(sp.t.match(/delivery #(\d+)/i)?.[1]);
    const nr = presented((await call('bridge_next')).t);
    await call('bridge_send', { session_id: R7.sid, instruction: 'Prøve N23d: brug den lokale.', wait_seconds: 0 });
    b.fail(dp, 'the chat could not be reached');
    const st = JSON.parse((await call('bridge_status')).t), again = presented((await call('bridge_next')).t);
    check('N23d (review K1) the newest discussed item\'s answer is on its way and the older one\'s failed: bridge_status names the older one as being discussed - the one bridge_next offers again',
      np?.id === qp.id && nr?.id === qr.id && again?.id === qp.id && st.being_discussed?.item_id === qp.id && st.awaiting_delivery === 1,
      JSON.stringify([np?.id, nr?.id, again?.id, qp.id, st.being_discussed, st.awaiting_delivery]));
    for (const q of [qp, qr]) await call('bridge_close', { item_id: q.id, reason: 'prøve N23d' }, { allowError: true });
    for (const c of [P7, R7]) for (const d of b.db.prepare("SELECT id FROM deliveries WHERE session_id = ? AND status = 'pending'").all(c.sid)) b.fail(d.id, 'test end');
  }

  // N24 (R19 F8, 0.5.5): the view at the end of an answer runs on the gateway's one thread and must neither stand still nor write.
  {
    const { RemoteTools: RT24 } = await import(join(SRC, 'tools.js')), { Bridge: B24 } = await import(join(SRC, 'bridge.js'));
    const rt24 = new RT24({}); rt24._bridge = b;
    // a writer elsewhere (a hook, `bridge tidy`) holds the queue's lock: the view waits a moment, not the connection's 5 s
    const holder = new B24(D.remote); let v24 = '', ms24 = -1;
    holder.db.exec('BEGIN IMMEDIATE');
    try { const t0 = Date.now(); v24 = rt24.nextView(); ms24 = Date.now() - t0; } finally { holder.db.exec('ROLLBACK'); holder.close(); }
    check('N24 a view that meets another writer holding the queue\'s lock waits a moment (under 2.5 s, not busy_timeout\'s 5 s) and says it could not be read',
      /could not be read just now - call bridge_next/.test(v24) && ms24 >= 0 && ms24 < 2500, `${ms24} ms · ${v24}`);
    // an approval request that has run out but is not yet marked: the view names it as one and writes nothing (the marking was outside its rollback)
    const G24 = chat('na-24-g'), ap24 = b.reportTurn({ agent: 'claude', sessionId: G24.sid, body: `Jeg vil gerne gøre én ting.\n\n\`\`\`cmcp-approval\n${JSON.stringify({ action: 'Handling for N24 (harmløs).', risk: 'low', why: 'prøve N24' })}\n\`\`\`\nMå jeg?`, verified: true });
    sql('UPDATE approvals SET expires_at = ? WHERE id = ?', Date.now() - 60_000, ap24.approval.id);
    const before24 = dump(['approvals']), view24 = (() => { const m = VIEW.exec(rt24.nextView()); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } })();
    check('N24b the view writes nothing, not even an approval request that has run out (its marking was outside the rollback): approvals row for row the same - and the item is still named as an approval request',
      !!ap24.approval && view24?.next?.item_id === ap24.item.id && view24.next.approval_request === true && dump(['approvals']) === before24 && b.approval(ap24.approval.id)?.status === 'pending',
      JSON.stringify([view24?.next, b.approval(ap24.approval.id)?.status]));
    await call('bridge_close', { item_id: ap24.item.id, reason: 'prøve N24' });
    // the same, run out and unmarked, with a free instruction to its chat on its way: the first read of the order already counts the
    // instruction as the answer (lineOf marks the request first), so the item is not offered once in between
    const H24 = chat('na-24-h'), ap24h = b.reportTurn({ agent: 'claude', sessionId: H24.sid, body: `Endnu en ting.\n\n\`\`\`cmcp-approval\n${JSON.stringify({ action: 'Handling for N24c (harmløs).', risk: 'low', why: 'prøve N24c' })}\n\`\`\`\nMå jeg?`, verified: true });
    sql('UPDATE items SET created_at = ? WHERE id = ?', ago(2), ap24h.item.id);
    const d24h = b.send({ sessionId: H24.sid, instruction: 'Prøve N24c: en fri instruktion.' });
    let first = null;
    b.db.exec('BEGIN IMMEDIATE');   // the gateway cannot mark the request in between: only this first read does
    try { sql('UPDATE approvals SET expires_at = ? WHERE id = ?', Date.now() - 60_000, ap24h.approval.id); first = { inLine: inLine(ap24h.item), counted: counted(ap24h.item) }; } finally { b.db.exec('ROLLBACK'); }
    check('N24c an approval request that has run out does not hold its item out of the answered ones for one read: with a free instruction on its way, the first read of the order already leaves it out',
      !!first && !first.inLine && first.counted, JSON.stringify(first));
    b.fail(d24h.id, 'test end'); await call('bridge_close', { item_id: ap24h.item.id, reason: 'prøve N24c' });
  }

  // N25 (R19b F3, 0.5.5): the chat's mod holds the owner's answer while the chat works (it submits it when the turn ends). The gateway's
  //      sweep marked it «delivered but the chat showed no sign of starting» after 3 min, so the item came back as `next`. Control: the same
  //      hand-over to an idle chat is still marked - the sweep can see it.
  {
    const W = chat('na-25-busy'), Wi = chat('na-25-idle'), qw = put(W, 'Chat W spørger: skal jeg fortsætte med prøverne?', 6), qwi = put(Wi, 'Chat Wi spørger: skal jeg fortsætte?', 6);
    const dw = b.send({ sessionId: W.sid, instruction: 'Ja, fortsæt (N25).' }), dwi = b.send({ sessionId: Wi.sid, instruction: 'Ja, fortsæt (N25 kontrol).' });
    // the list first, and the gateway has read it (a bridge_status: a list read after the call began), THEN the hand-overs are 3+ min old
    // (0.5.5, seen in a mutant run 1/12 21.1x: the gateway's own 15-s sweep, with a list cached from before the busy chat was listed, marked
    // the busy chat's hand-over between the two steps - a race in this test, not the rule)
    const before25 = liveListed(), at = (c, status) => ({ id: c.sid.slice(0, 8), sessionId: c.sid, name: 'n25', cwd: c.cwd, kind: 'interactive', status, pid: process.pid, startedAt: Date.now() - 3600_000 });
    live([...before25, at(W, 'busy'), at(Wi, 'idle')]);
    let rw = null, rwi = null, seen = null;
    try {
      await call('bridge_status');
      for (const d of [dw, dwi]) sql("UPDATE deliveries SET status = 'handed_over', via = 'mod', delivered_at = ?, claimed_by = ? WHERE id = ?", Date.now() - 4 * 60_000, process.pid, d.id);
      await call('bridge_status'); rw = b.delivery(dw.id); rwi = b.delivery(dwi.id); seen = { busy: { inLine: inLine(qw), counted: counted(qw) }, idle: { inLine: inLine(qwi), counted: counted(qwi) } };
    } finally { live(before25); }
    check('N25 a hand-over the chat\'s mod holds while the chat is working is not marked stuck after 3 min - the item it answers stays out of the order (control: the same to an idle chat is marked, and its item is back)',
      !!rw && !rw.blocked_kind && !seen.busy.inLine && seen.busy.counted && rwi?.blocked_kind === 'delivery' && /no sign of starting within 3 min/.test(rwi.blocked_reason || '') && seen.idle.inLine && !seen.idle.counted,
      JSON.stringify({ busy: rw && { kind: rw.blocked_kind, reason: rw.blocked_reason }, idle: rwi && { kind: rwi.blocked_kind, reason: rwi.blocked_reason }, seen }));
    for (const d of [dw, dwi]) sql('UPDATE deliveries SET completed_at = ? WHERE id = ?', Date.now(), d.id);
    for (const q of [qw, qwi]) await call('bridge_close', { item_id: q.id, reason: 'prøve N25' });
  }

  // ---- N12: what the AI reads
  const c = await connect(), listed = Object.fromEntries((await c.listTools()).tools.map(t => [t.name, t.description || '']));
  const ins = c.getInstructions() || '';
  const sentence = (d) => d.slice(d.indexOf('The answer ends with `next`'));
  const ok12 = ['bridge_send', 'bridge_decide', 'bridge_close'].every(n => { const s = sentence(listed[n]); return s.startsWith('The answer ends with `next`') && /only a view/.test(s) && /not an answer or an approval/.test(s) && /only the person decides it/.test(s) && /discuss it with them/.test(s); });
  check('N12 the descriptions of bridge_send, bridge_decide and bridge_close say: the answer ends with next, it is only a view, not an answer or an approval, the person decides it', ok12, JSON.stringify(Object.fromEntries(['bridge_send', 'bridge_decide', 'bridge_close'].map(n => [n, sentence(listed[n]).length]))));
  check('N12b bridge_next\'s description names `next`, and the server\'s instructions say it: after the answer, put next to the person and discuss it - it is only a view that decides nothing, and says PAUSED too',
    /end with `next`/.test(listed.bridge_next) && /end with `next`/.test(ins) && /put `next` to the person and discuss it with them there, unless they\s+stop/.test(ins) && /only a view/.test(ins) && /not an\s+answer or an approval/.test(ins) && /only the person decides it/.test(ins) && /PAUSED/.test(ins),
    ins.slice(ins.indexOf('The answers of bridge_send'), ins.indexOf('The answers of bridge_send') + 160));
  // R19 F9 (0.5.5): a free instruction about something else hides an item too, so the texts never tell the AI the person has answered it
  const n12dTexts = [ins, listed.bridge_next, listed.bridge_send, listed.bridge_decide, listed.bridge_close];
  check('N12d the texts the AI reads never say the person «has already answered» a skipped item: they say an instruction to its chat made after it is counted as its answer, whatever it says',
    n12dTexts.every(t => !/already answered/.test(t) && /counted as (its|their) answer, whatever it says/.test(t)), JSON.stringify(n12dTexts.map(t => [/already answered/.test(t), /counted as (its|their) answer, whatever it says/.test(t)])));
  check('N12c nothing in the new sentences says the AI may answer, approve or decide for the person (the person decides; the AI puts it to them)',
    !/on (his|her|their|the (owner|person)'s) behalf|you may (answer|approve|decide|send)|answer it yourself|approve it yourself/i.test(`${sentence(listed.bridge_send)} ${ins.slice(ins.indexOf('The answers of bridge_send'), ins.indexOf('- Agent projects'))}`));

  // ---- N13 / N14: the taint list, and a view that cannot be read
  const { RemoteTools } = await import(join(SRC, 'tools.js'));
  const rt = new RemoteTools({});
  check('N13 bridge_close now returns a chat\'s words, as bridge_send and bridge_decide do, so all three are Mac-data tools (taint); the tools that return none still are not', ['bridge_close', 'bridge_send', 'bridge_decide', 'bridge_next'].every(n => rt.isTaintSource(n))
    && !['bridge_pause', 'bridge_resume', 'bridge_register'].some(n => rt.isTaintSource(n)), ['bridge_close', 'bridge_send', 'bridge_decide', 'bridge_pause'].map(n => `${n} ${rt.isTaintSource(n)}`).join(', '));
  rt._bridge = { peek() { throw new Error('database is locked: /Users/x/remote/bridge.sqlite'); } };
  const bad = tryIt(() => rt.withNext({ content: [{ type: 'text', text: 'Item #1 closed.' }] }));
  check('N14 a view that cannot be read says so and names no path - the answer itself stays whole, and it never reads as an empty queue',
    bad.content?.length === 2 && bad.content[0].text === 'Item #1 closed.' && /could not be read just now - call bridge_next/.test(bad.content[1].text) && !/"next"|remaining|bridge\.sqlite|\/Users/.test(bad.content[1].text), bad.threw || bad.content?.[1]?.text);
} catch (e) {
  if (e.code === 'LISTEN_DENIED') { console.log(`UMÅLT: HTTP listener rejected by sandbox: ${e.message}`); process.exitCode = 2; }
  else check('HTTP harness completed', false, e.stack);
} finally {
  await cleanup();
}
if (process.exitCode !== 2) {
  console.log(fails.length ? `DUMPET: ${fails.length} fejl, ${passed} OK` : `ALT BESTAAET: ${passed} OK, 0 fejl`);
  process.exitCode = fails.length ? 1 : 0;
}
