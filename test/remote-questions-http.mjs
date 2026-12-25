// LISTE 10 (0.5.4): bridge_questions through the real ingress, the whole list. test/remote-questions.mjs measures the tool by
// method calls (RemoteTools in its own process) - its scope gate, the advertised schema and the paging as ChatGPT walks it over
// HTTP were not measured. Here: the actual gateway (`cli.js serve --port 0`), OAuth/PKCE and the SDK's StreamableHTTP client, the
// fixture of test/remote-koe-http.mjs. Bridge is used only to build the queue.
//   H1 advertised   a read-only connection's tool list has bridge_questions, read-only annotation, `cursor` and `limit` in its schema
//   H2 whole list   a READ-ONLY connection walks it by next_cursor with the default page (100): 7 pages, 601 entries - the 600 rows
//                   of one choice table in their order, then the carried question - every page the fenced JSON, its cursor the one
//                   asked with, the header counting the whole list and saying where the page starts, one fingerprint on every page
//   H3 pages of 500 the same 601 entries in the same order in 2 pages (the read+execute connection)
//   H4 the facts    every row: the item, its chat's session_id, registered; the carried entry: its item ids and carried_on
//   H5 reads only   the queue's items, approvals and deliveries are row for row the same after both walks
//   H6 no cursor    a cursor bridge_questions did not give is refused over HTTP, never read as the start
// Run: TMPDIR="$PWD/.tmp" node --no-warnings test/remote-questions-http.mjs
import { b, sql, start, cleanup, connect, call, chat } from './fixtures/remote-koe-http.mjs';
const fails = []; let passed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'DUMP'} ${label}${detail ? ' - ' + String(detail).replace(/\s+/g, ' ').slice(0, 500) : ''}`);
  if (ok) passed++; else fails.push(label);
};
const FENCE = /<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>$/;
const HEAD = '| Opgave | Kontekst | Dit valg | Hvis du intet gør |\n|---|---|---|---|\n';
const ROWS = 600;
const dump = () => JSON.stringify(['items', 'approvals', 'deliveries'].map(t => [t, b.db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all()]));
const key = (q) => (q.item_id != null ? `${q.item_id}:${q.task ?? ''}` : `carried:${q.chat}`);
try {
  // the queue: one chat with a 600-row choice table (more than a page of 500 holds), one with a carried question
  const big = chat('qh-pages', { transcript: false }), car = chat('qh-carried', { transcript: false });
  const table = `🟡 Mange små valg.\n\n${HEAD}${Array.from({ length: ROWS }, (_, i) => `| **t${i}** | c | «v${i}» | n |`).join('\n')}`;
  const bi = b.reportTurn({ agent: 'claude', sessionId: big.sid, body: table, verified: true }).item;
  const c1 = b.reportTurn({ agent: 'claude', sessionId: car.sid, body: 'Skal jeg vente?', verified: true }).item;
  const c2 = b.reportTurn({ agent: 'claude', sessionId: car.sid, body: '🟢 Færdig.', verified: true }).item;
  sql('UPDATE items SET created_at = created_at - 60000 WHERE id = ?', bi.id);
  const WANT = [...Array.from({ length: ROWS }, (_, i) => `${bi.id}:t${i}`), 'carried:chat qh-carried'];
  check('H setup: the queue holds one item with the whole 600-row table and one carried question (#c1 closed, carried onto #c2)',
    !/characters not kept/.test(b.item(bi.id).body) && b.item(c1.id).status === 'closed' && b.item(c2.id).status === 'open'
      && JSON.stringify(b.unanswered(car.sid).map(x => x.id)) === JSON.stringify([c1.id]), JSON.stringify([b.item(c1.id).status, b.unanswered(car.sid).map(x => x.id)]));
  await start();
  const ro = await connect({ scopes: ['read'] });
  const before = dump();
  const page = async (args, asClient) => {
    const r = await call('bridge_questions', args, { allowError: true, asClient }), m = FENCE.exec(r.t);
    try { const j = JSON.parse(m[1]); return { ok: !r.isError && Array.isArray(j.questions), head: r.t.split('\n')[0], qs: j.questions, cursor: j.cursor, next: j.next_cursor, fp: j.fingerprint }; }
    catch { return { ok: false, head: r.t.slice(0, 300), qs: [], cursor: undefined, next: null, fp: null, isError: !!r.isError }; }
  };
  // a walk by next_cursor, as a reader over HTTP walks it: every page is checked, the entries are kept in the order they came
  const walk = async (limit, asClient) => {
    const out = [], fps = new Set(), bad = []; let cur = null, n = 0;
    for (;;) {
      const p = await page({ ...(cur != null ? { cursor: cur } : {}), ...(limit != null ? { limit } : {}) }, asClient); n++;
      out.push(...p.qs); fps.add(p.fp);
      const tail = `· ${p.qs.length} on this page ${cur == null ? 'from the start' : 'after the cursor'}${p.next != null ? `, next_cursor ${p.next}` : ', none after it'} · fingerprint ${p.fp}.`;
      if (!(p.ok && p.cursor === cur && p.head.includes(`${ROWS + 1} entries (open questions to the owner) in 1 item(s), 1 carried in 1 chat(s)`) && p.head.endsWith(tail))) bad.push(`side ${n}: ${p.head.slice(-240)}`);
      if (p.next == null || n > 50) return { n, out, keys: out.map(key), fps, bad };
      cur = p.next;
    }
  };
  // H1
  const listed = (await ro.listTools()).tools.find(t => t.name === 'bridge_questions');
  check('H1 a read-only connection is offered bridge_questions over HTTP, with the read-only annotation and `cursor` and `limit` in its schema',
    !!listed && listed.annotations?.readOnlyHint === true && listed.annotations?.destructiveHint === false && !!listed.inputSchema?.properties?.cursor && !!listed.inputSchema?.properties?.limit,
    JSON.stringify(listed && { annotations: listed.annotations, props: Object.keys(listed.inputSchema?.properties || {}) }));
  // H2
  const w100 = await walk(null, ro);
  check('H2 the WHOLE list over HTTP on a read-only connection: by next_cursor with the default page, 7 pages, 601 entries - the 600 rows in their order, then the carried question - each page the fenced JSON with its own cursor, the whole count and one fingerprint',
    w100.n === 7 && w100.keys.length === ROWS + 1 && JSON.stringify(w100.keys) === JSON.stringify(WANT) && w100.bad.length === 0 && w100.fps.size === 1 && /^[0-9a-f]{12}$/.test([...w100.fps][0]),
    `${w100.n} sider, ${w100.keys.length} poster, første ${w100.keys[0]}, sidste ${w100.keys.at(-1)}, ${w100.fps.size} fingeraftryk | ${w100.bad.slice(0, 2).join(' | ')}`);
  // H3
  const w500 = await walk(500);
  check('H3 pages of 500 give the same 601 entries in the same order, in 2 pages, with the same fingerprint',
    w500.n === 2 && JSON.stringify(w500.keys) === JSON.stringify(WANT) && w500.bad.length === 0 && w500.fps.size === 1 && [...w500.fps][0] === [...w100.fps][0],
    `${w500.n} sider, ${w500.keys.length} poster | ${w500.bad.slice(0, 2).join(' | ')}`);
  // H4
  const rows = w100.out.filter(q => q.item_id != null), carried = w100.out.find(q => q.item_id == null);
  check('H4 every row names its item, its chat\'s session_id and registered true; the carried entry names #c1 alone and carried_on #c2',
    rows.length === ROWS && rows.every(q => q.item_id === bi.id && q.session_id === big.sid && q.registered === true && q.successor_session_id === null)
      && carried?.session_id === car.sid && JSON.stringify(carried?.item_ids) === JSON.stringify([c1.id]) && carried?.carried_on === c2.id && carried?.carried === 1,
    JSON.stringify(carried));
  // H5
  check('H5 reading over HTTP writes nothing: the queue\'s items, approvals and deliveries are row for row the same after both walks', dump() === before);
  // H6
  const notOurs = await page({ cursor: `${[...w100.fps][0]}~12` }, ro);
  check('H6 a cursor bridge_questions did not give is refused over HTTP - never read as the start', !notOurs.ok && /not a cursor bridge_questions gave/.test(notOurs.head) && notOurs.qs.length === 0, notOurs.head);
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
