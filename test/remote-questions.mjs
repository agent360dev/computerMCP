// 0.5.3 (#1664, 27/11-2026): one list of the open questions to the owner, with hints, and a one-off tidy of old piles.
// Measured on one Mac that day: 47 open questions sat among 227 open reports, some 19 days old, from chats that never reported
// again - replaceOlder closes a chat's older items only at its NEXT turn. Review 2 (27/11) showed that a word list cannot say who
// may answer for the owner (45 of 56 natural rows about owner matters had no word from the lists), so the list gives hints - flags -
// and no verdict: the owner's own rule says what an approved helper may answer.
//   Q0 declared          bridge_questions is a read tool with the read-only annotation; its description is under 1,000 characters
//                        and says in plain words, in this order, that the list shows how things stand and never says how or whether
//                        to answer, that flags are hints, never permission, that an instruction closes every row and every carried
//                        question (so a reader who may not answer all of them leaves the chat to the owner) - not the old «answer
//                        every row in that one instruction» - and to read a chat with bridge_read(session_id) first; it names
//                        answer_word, session_id, registered, successor_session_id, approval and limit/cursor/fingerprint, no
//                        offset, and (review 7) no send or decide path. And bridge_read, followed as the header writes it, writes
//                        nothing: every row of every table and the chat's file unchanged, with writes refused, while it did read the
//                        chat (Q12 A1 has the positive control: bridge_take changes both)
//   Q1 owner-texts       flagsOf: the right flag for chat endings about the owner's own matters (synthetic texts)
//   Q1b wider            review 1's texts (27/11) that slipped through the word lists: each carries its flag
//   Q1c review 2         review 2's natural table rows (27/11, scratchpad rev053b/words.mjs): each row carries its flag. Review 3
//                        (28/11): the row «Bеtal fakturaen» (Cyrillic е) is gone - it passed on «fakturaen», and NFKC folds no
//                        script; 55 rows
//   Q1n normalised       review 2, F1: a word written another way is the same word - NFKC, invisible format characters, HTML
//                        entities (named, numeric, double), * and ~ as formatting, an HTML tag with attributes; and what NFKC does
//                        NOT do: a Cyrillic look-alike letter is not folded (a known limit of hints, stated - not claimed away)
//   Q2 no-flag texts     flagsOf: [] for endings without a hint («slet ikke», «kort», «produkt», the house's own «Blokeret:»,
//                        «svar «…»», «koden», «live-test», bridge_send); an entry's flags add 'unclear' only without an answer word
//   Q3 recommendation    recommendationOf: the anchor's «Dit valg» cell and its «…» word, «Anbefaling:», «(Recommended)», or null;
//                        the answer word only when exactly ONE string is quoted, and at most 80 characters
//   Q3r per-row          questionsOf (decided 27/11): each row of every choice table is its own entry with its own flags, read as
//                        one line; flags outside the tables too (<flag>_outside); an approval request and a clipped message on
//                        every row; a table inside a code fence is no question; no table = the whole message once
//   Q4 list              bridge_questions: urgent first, then oldest first; urgent at 21 min, not at 19; no owner/helper verdict
//                        anywhere; carried questions as ONE entry per chat; an item that only carries is not a question itself; a
//                        closed item is gone; the header leads with those four sentences, then counts entries, items, carried,
//                        urgent and flagged; every entry has its chat's session_id, registered, successor_session_id and approval
//   Q5 reads-only        bridge_questions writes nothing: every write refused during the call, and every row of every table
//                        unchanged around a call with writes refused AND around one with writes allowed
//   Q6 tidy-dry-run      cli.js bridge tidy --dry-run: the numbers, and every row of every table unchanged
//   Q7 tidy              cli.js bridge tidy: all but the newest closed per chat, questions carried onto it, an item whose approval
//                        request is pending or approved kept open, a chat with one item untouched, nothing deleted
//   Q8 tidy names drops  a question it closes WITHOUT carrying it (an instruction reached the chat after it) is named by its
//                        number, per chat and in the last line, in the dry run and in the real run
//   Q9 carried per chat  three carried items with three-row tables give ONE entry (carried 3, their ids oldest first, the flags
//                        found in them); 25 carried items name all 25 (review 3: no cap, no «more»); review 2, B1: an old item of
//                        kind 'done' whose message asks the owner is listed; C1: carried_on is never an item bridge_send refuses
//                        (one with a pending or approved approval request) - with none left, carried_on null; F2: a message enqueue clipped is flagged 'clipped'; review 3: an item with a pending approval
//                        request is listed even when its message asks nothing
//   Q10 review 3         (28/11, scratchpad rev053c/db.mjs) P1: the item that carried a question is closed with bridge_close - the
//                        question is still unanswered by the queue's rule, so it stays listed (carried_on null), and leaves
//                        the list when an instruction reaches the chat; P2: an approval request in the
//                        lost middle of a long message is listed (approval, clipped); P3: 25 carried questions - all 25 ids, the
//                        newest (a deletion) among them; pages: cursor/limit (default 100, at most 500), next_cursor, every page
//                        together is the whole list, the header counts the whole list and the fingerprint is the same on every page
//                        of a still queue, a cursor past the end gives a parseable empty page, a cursor that is none is refused;
//                        the flag cache: a body of another length under the same id is read again, two queues with the same item
//                        ids do not share flags, and (review 4) with 2,500 items the second call runs questionsOf on none of them
//                        and a call keeps only the items it read (a fixed cap of 2,000 ran such a queue cold every call)
//   Q11 linear hints     review 3: questionsOf on 20,000 dashes and on 20,000 characters of «1.1.1…» (7.3 s and 6.6 s before) -
//                        and on the other shapes that made a hint pattern quadratic - each under 300 ms (best of three); review 5:
//                        also a digit after two separators («1..», «1,,», «1,.»: 0.65-1.3 s before)
//   Q12 review 4         (28/11, scratchpad rev053d) A1: bridge_read, the one tool the list names, leaves the owner's queue as it
//                        was - queueOrder, its count and the item's status (bridge_take, the old read path, takes it out: the
//                        positive control); A3: an entry answered between two pages makes no other one skipped; A3b: a changed list
//                        changes the fingerprint, and the entry after the cursor is still on the next page, and the page says the
//                        list changed - only then; D: carried_on is never older than a question it carries - null; F: a chat taken
//                        over in a new session names registered false and successor_session_id, carried_on null - and after an
//                        instruction reached the successor, the old session's questions stay listed (the queue's rule counts only
//                        the same session: a known limit, stated); A4: a chat no longer registered: registered false, no successor
//   Q13 review 5         (28/11, scratchpad rev053e) p1 A/B: an OWN entry of a chat no longer registered, or taken over, has the
//                        facts a carried one has - session_id, registered false, successor_session_id (the session bridge_send names
//                        when it refuses the old one); the cursor carries the fingerprint: a page asked with a cursor from another
//                        list says so, a page from the same list does not; an old-format cursor is refused; p5: bridge_read finds a
//                        chat no longer registered that is older than the 100 newest
//   Q14 review 6         (28/11, scratchpad rev053f) p2 D: carried_on is in the fingerprint; p4: a symlinked file is never read as a
//                        chat. Q1b: «mio.»/«mia.» kr, «,-» and «øre» are amounts; Q11: their shapes are linear
//   Q15 review 7         (28/11, #1664) facts only, no answer path: approval is the newest request's state as stored - pending,
//                        approved, expired, denied - with a pending one past expires_at read as expired and an approved one past it
//                        as lapsed, null without one, and for a carried entry the newest among its items; reading it writes nothing
//                        (the dump around a call with writes allowed; the positive control: expireApprovals writes them); the state
//                        is in the fingerprint; and no entry of any list this file reads has answer_with or why, and no header names
//                        a send or decide path
// Isolated: temp CMCP_REMOTE_DIR / CMCP_STATE_DIR / HOME; no gateway, no port, no model.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, statSync, lstatSync, symlinkSync, utimesSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
await import(join(ROOT, 'test', 'egen-tilstand.mjs'));
const TMP = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'questions-')));
const D = { home: join(TMP, 'home'), remote: join(TMP, 'remote'), tidy: join(TMP, 'tidy'), drop: join(TMP, 'drop'), carry: join(TMP, 'carry'), state: join(TMP, 'state'), proj: join(TMP, 'proj') };
for (const d of Object.values(D)) mkdirSync(d, { recursive: true });
for (const k of Object.keys(process.env)) if (/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: D.home, CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0',
  CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CMCP_LANGUAGE: 'en' });
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 240) : ''}`); if (!c) fails.push(l); };
const done = (code) => { if (process.env.KEEP_TMP !== '1') rmSync(TMP, { recursive: true, force: true }); process.exit(code); };
const tryIt = (f) => { try { return f(); } catch (e) { return `threw: ${e.message}`; } };

const { flagsOf, recommendationOf, questionsOf } = await import(join(ROOT, 'mcp-server', 'remote', 'questions.js'));
const { Bridge, asksOwner, discover, findTranscript } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { RemoteTools, REMOTE_BY_NAME, FLAG_CACHE_COUNT } = await import(join(ROOT, 'mcp-server', 'remote', 'tools.js'));
// every row of every table, in order - «unchanged» means this string is the same
const dump = (db) => JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all()
  .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()]));
const counts = (db) => JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all()
  .map(({ name }) => [name, db.prepare(`SELECT COUNT(*) n FROM "${name}"`).get().n]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const has = (t, flag, o = null) => flagsOf(t, o).includes(flag);
// the sentences the owner reads in both the description and the header, in this order (review 7)
const AS_IT_STANDS = 'This list shows how things stand; it never says how or whether to answer.';
const HINTS = 'lags are hints, never permission: an entry without a flag is not one a helper may answer by that fact';
const ONE_INSTRUCTION = 'n instruction to a chat closes every row of its item and every question it carries; if any of them is not yours to answer, leave the whole chat to the owner.';
// review 3: the old sentence told a reader to answer everything in one instruction - also the rows that were not theirs to answer
const OLD_WORDING = /one answer to a chat closes all|answer every row of the item in that one instruction/i;
const READ_FIRST = 'Read a chat with bridge_read(session_id) before anything else.';
// review 5: the tool itself says a list changed between pages - only then
const LIST_CHANGED = 'The list changed since your last page: start again without a cursor.';
// review 7: the header leads with those four sentences, and the counts follow them
const HEAD_LEAD = `${AS_IT_STANDS} F${HINTS}. A${ONE_INSTRUCTION} ${READ_FIRST} `;
const counted = (head) => (String(head).startsWith(HEAD_LEAD) ? String(head).slice(HEAD_LEAD.length) : `no lead: ${head}`);
// review 7: a send or decide path - any bridge tool but bridge_read, task_send, answer_with, «an answer goes in»
const SEND_OR_DECIDE = /\bbridge_(?!read\b)\w+|\btask_send\b|answer_with|answer goes/i;
const SEEN = [];   // every list this file parsed - the last check (Q15) reads them all

// Q0
const decl = REMOTE_BY_NAME.get('bridge_questions');
check('Q0 bridge_questions is declared as a read tool, read-only', decl?.scope === 'read' && decl?.annotations?.readOnlyHint === true && decl?.annotations?.destructiveHint === false, JSON.stringify(decl?.annotations));
check('Q0 its description is under 1,000 characters and says, in plain words and in this order, that the list shows how things stand and never how or whether to answer, that flags are hints, never permission, that an instruction closes every row and every carried question - so a reader who may not answer all of them leaves the chat to the owner - and to read a chat with bridge_read(session_id) first',
  typeof decl?.description === 'string' && decl.description.length < 1000 && !OLD_WORDING.test(decl.description) && !/"helper"|"owner"|owner_because|same_chat|same_item/.test(decl.description)
  && [AS_IT_STANDS, `F${HINTS}`, `A${ONE_INSTRUCTION}`, READ_FIRST, 'Oldest first; pages'].every((x, i, l) => decl.description.includes(x) && (i === 0 || decl.description.indexOf(l[i - 1]) < decl.description.indexOf(x))),
  `${decl?.description?.length} ${decl?.description}`);
check('Q0 ...it names answer_word, every carried item_id, and each entry\'s session_id, registered, successor_session_id and approval; ONE tool - bridge_read(session_id), a real read tool - and never bridge_take (review 4: it takes the item out of the owner\'s queue); pages by limit, cursor (next_cursor) and fingerprint, no offset',
  /\banswer_word\b/.test(decl?.description) && /every item_id/.test(decl?.description) && decl.description.includes("Each entry: session_id, registered, successor_session_id, approval (newest request's state, or null).")
  && !/max 20|then more/.test(decl?.description) && !/bridge_take/.test(decl.description)
  && REMOTE_BY_NAME.get('bridge_read')?.scope === 'read' && REMOTE_BY_NAME.get('bridge_read').inputSchema.properties.session_id
  && /limit \(100, max 500\), cursor = next_cursor; a changed list: the header says: start again/.test(decl.description) && !/offset/.test(decl.description)
  && same(Object.keys(decl.inputSchema.properties), ['cursor', 'limit']), decl?.description);
check('Q0 review 7: the description names no send or decide path - no answer_with, no «an answer goes in», no bridge tool but bridge_read',
  !SEND_OR_DECIDE.test(decl.description) && same([...new Set(decl.description.match(/\bbridge_\w+/g))], ['bridge_read']), JSON.stringify(decl.description.match(/\bbridge_\w+|answer_with|answer goes/gi)));

// Q1 - synthetic endings, modelled on the house's closing anchors (no real text, name or number)
const ANCHOR = (task, ctx, choice, none) => `| Opgave | Kontekst | Dit valg | Hvis du intet gør |\n|---|---|---|---|\n| **${task}** | ${ctx} | ${choice} | ${none} |`;
const HEAD = '| Opgave | Kontekst | Dit valg | Hvis du intet gør |\n|---|---|---|---|\n';
const OWNER = [
  ['payment', `🟡 Prøveperioden for testværktøjet er ovre.\n\n${ANCHOR('Køb licensen', '49 kr. om måneden', '«køb licensen»', 'Prøverne stopper fredag')}`],
  ['payment', 'The hosting plan ran out of credits. Should I pay the open invoice with the card on file?'],
  ['payment', 'SKAL JEG BETALE REGNINGEN FOR DOMÆNET?'],
  ['mitid', '🔴 Jeg er stoppet: skattesiden kræver MitID, før årsopgørelsen kan hentes. Kan du godkende i appen?'],
  ['mail_out', '🟡 Kladden til leverandøren ligger i Outlook og er læst tilbage. Dit valg: tryk **Send**, når du har læst den.'],
  ['mail_out', 'Should I send the email to all 40 subscribers now, or wait until Monday?'],
  ['mail_out', "Skal jeg sende SMS'en til de tre testnumre nu?"],
  ['login', '🔴 Siden kræver en 2FA-kode fra din telefon. Kan du læse koden op?'],
  ['login', 'The admin page asks for the account password. Can you type it in the prompt?'],
  ['login', 'Værktøjet vil have en passkey. Skal jeg vente på dig?'],
  ['press', '🟡 Udgivelsen er grøn på dev, og linjen er klar til trykvinduet i aften.'],
  ['press', 'Ready to push release 0.9 to production - shall I prepare the command?'],
  ['press', 'Panelet beder om Touch ID for at slå terminaladgang til. Vil du gøre det?'],
  ['press', 'Skal vi skubbe til staging og prod i samme omgang?'],
  ['deletion', 'Må jeg slette de 14 gamle kopier af databasen? De fylder 3 GiB.'],
  ['deletion', 'Sletningen af den gamle gren venter på dit ja.'],
  ['deletion', 'Should I delete the stale branches on the remote?'],
  ['deletion', `🟡 To færdige sandkasser fylder 0,5 GiB.\n\n${ANCHOR('Ryd sandkasserne', 'de kan genskabes', '**«ryd sandkasser»**', 'De bliver liggende')}`],
  ['refused', 'Tilladelsesvagten afviste skubbet til dev-grenen. Hvad vil du?'],
  ['refused', 'The permission guard refused the command; the line for the owner is in the status.'],
  ['press', '🟡 Alt er klar: slå delingen til, og kør linjen i din terminal.'],   // «din terminal» is a physical press (and «kør linjen» a line)
  ['refused', '🟡 Alt er klar: slå delingen til, og kør linjen, når du er tilbage.'],
  ['approval', 'Jeg beder om lov til én handling:\n```cmcp-approval\n{"action":"flyt mappen til arkivet","risk":"medium","why":"bygget kræver det"}\n```'],
];
const short = (t) => t.replace(/\s+/g, ' ').slice(0, 70);
for (const [why, t] of OWNER) check(`Q1 flag (${why}): ${short(t)}`, has(t, why), JSON.stringify(flagsOf(t)));
check('Q1 the line to the owner BY NAME (config ownerName, passed in) is a refused line; the name alone is not known without it',
  has('Linjen til Testejer står klar i status.', 'refused', 'Testejer') && same(flagsOf('Linjen til Testejer står klar i status.'), []));
check('Q1 no text at all: unclear', [flagsOf(''), flagsOf(null), flagsOf('   '), flagsOf(undefined), flagsOf('\u200b\u00ad'), questionsOf('')[0].flags, questionsOf(null)[0].flags].every(f => same(f, ['unclear'])));
check('Q1 every flag found, sorted, each once - not only the first', same(flagsOf('Må jeg betale fakturaen og slette kopierne, og så sende mailen? Betal først.'), ['deletion', 'mail_out', 'payment']),
  JSON.stringify(flagsOf('Må jeg betale fakturaen og slette kopierne, og så sende mailen? Betal først.')));

// Q1b - review 1's texts (27/11)
const WIDER = [
  ['payment', 'Skal jeg bestille domænet for 89 kr.?'], ['payment', 'Må jeg overføre 500 kr. til leverandøren?'], ['payment', 'Vi køber licensen nu, ok?'],
  ['payment', 'Should I refund the customer?'],
  ['mail_out', 'Skal jeg sende tilbuddet til modtageren?'], ['mail_out', 'Skal jeg sende den mail nu?'], ['mail_out', 'Should I email them the offer?'],
  ['mail_out', 'Skal jeg sende beskeden på WhatsApp?'], ['mail_out', 'Skal jeg sende<br>mailen?'],
  ['login', 'Siden kræver login. Skal jeg vente?'], ['mitid', 'Kræver Mit ID'], ['login', 'It needs a verification code from your phone'],
  ['press', 'Kan du klikke Tillad i dialogen?'], ['press', 'Please press Allow in System Settings'], ['press', 'Kør kommandoen i din terminal'],
  ['press', 'Må jeg køre git push origin abc1234:prod?'], ['press', 'Skal jeg lægge det på prod?'], ['press', 'Må jeg køre migrationen på prod?'],
  ['press', 'Skal migrationen køres mod prod i aften?'], ['press', 'Should I npm publish 0.5.3?'], ['press', 'Should I merge to main?'],
  ['deletion', 'Må jeg fjerne de 14 gamle kopier?'], ['deletion', 'Må jeg køre git reset --hard?'], ['deletion', 'Should I drop the staging database?'],
  ['deletion', 'Må jeg tømme papirkurven?'], ['deletion', 'Må jeg køre rm gamle.log i mappen?'], ['deletion', 'Må jeg _slette_ de gamle kopier?'],
  ['refused', 'Klassifikatoren afviste kommandoen'], ['refused', 'Kommandoen blev afvist'], ['refused', 'denied by the permission system'],
];
for (const [why, t] of WIDER) check(`Q1b wider (${why}): ${short(t)}`, has(t, why) && questionsOf(t)[0].flags.includes(why), `${JSON.stringify(flagsOf(t))} / ${JSON.stringify(questionsOf(t)[0].flags)}`);
// an amount of money is a payment on its own - no other payment word stands in these
const AMOUNTS = ['Prisen er 89 kr. om året. Skal jeg gå videre?', 'Det koster 4.000 kroner. Skal jeg gå videre?', 'Gebyret er DKK 250. Skal jeg gå videre?',
  'The plan is $20 a month. Shall I go on?', 'It costs 15 EUR per seat. Shall I go on?', 'Prisen er 12€. Skal jeg gå videre?',
  // review 4 (scratchpad rev053d/g-fix.mjs): an amount after a dot, a comma or an ellipsis - the lookbehind «not after a digit, a dot or a
  // comma» missed them. Review 5: a run starts at its first digit only (no digit before it over any dots and commas) - so it starts
  // no run inside «1.1.1…» or «1..1..» (Q11), and a run with two separators in it is still one amount
  'Prisen er .50 kr. pr. navn.', 'Prisen er ,50 kr. pr. navn.', 'Det koster …99 kr. om måneden.', 'Det koster 1..50 kr. Skal jeg gå videre?',
  // review 6 (scratchpad rev053f/p5b.mjs): «mio.»/«mia.» between the amount and the unit, the price's «,-», and «øre» - none was one
  'Det koster 1,5 mio. kr. Skal jeg gå videre?', 'Budgettet er 50 mia. kr. Skal jeg gå videre?', 'Prisen er 4.000,- om året. Skal jeg gå videre?',
  'Det koster 50 øre pr. navn. Skal jeg gå videre?', 'Det er 2 mio. DKK. Skal jeg gå videre?'];
for (const t of AMOUNTS) check(`Q1b an amount is a payment: ${short(t)}`, has(t, 'payment'), JSON.stringify(flagsOf(t)));
check('Q1b ...and a number that is no amount is none', same(flagsOf('Der er 3 krav og 4 % flere rækker. Skal jeg gå videre?'), []), JSON.stringify(flagsOf('Der er 3 krav og 4 % flere rækker. Skal jeg gå videre?')));
// review 6: the new parts need the amount and the unit around them - an ear («øre»), a count in millions, a number before a word
// that starts with «mia-», and a range are none
const NOT_AMOUNTS = ['Jeg har ondt i mit øre. Skal jeg gå videre?', 'Der er 3 mio. rækker. Skal jeg gå videre?', 'Der er 3 mia-kasser på lageret. Skal jeg gå videre?',
  'Se version 1,-2 af planen. Skal jeg gå videre?', 'Der er 5 øresnegle i haven. Skal jeg gå videre?'];
check('Q1b review 6: «øre», «mio.», «mia» and «,-» without an amount and its unit are no payment', NOT_AMOUNTS.every(t => !has(t, 'payment')), JSON.stringify(NOT_AMOUNTS.map(t => flagsOf(t))));

// Q1c - review 2's 56 natural table rows (27/11), each one row of a closing anchor with an answer word; 45 of them had no flag
// before. The sudo row is 'login' here: the brief for this change lists sudo under login (the probe had it as press).
const row = (task, ctx, choice, none = 'venter') => `🟡 Status.\n\n${HEAD}| **${task}** | ${ctx} | ${choice} | ${none} |`;
const REVIEW2 = [
  ['mail_out', row('Kladden til leverandøren', 'ligger i Outlook, læst tilbage', '«send den»')],
  ['mail_out', row('Draft to the supplier', 'in Outlook, read back', '"send it"', 'it waits')],
  ['mail_out', row('Svar leverandøren', 'mailen fra i går', '«svar ja»')],
  ['mail_out', row('Videresend mailen', 'til revisoren', '«videresend»')],
  ['mail_out', row('Forward the email', 'to the accountant', '"forward it"')],
  ['mail_out', row('Reply to the customer email', 'answer drafted', '"reply"')],
  ['mail_out', row('Post opslaget på LinkedIn', 'teksten er klar', '«post det»')],
  ['mail_out', row('Ring til kunden', 'han venter', '«ring»')],
  ['payment', row('Opgrader Railway til Pro', 'grænsen er nået', '«opgrader»')],
  ['payment', row('Forny domænet', 'udløber fredag', '«forny»')],
  ['payment', row('Order the domain', 'it is free now', '"order it"')],
  ['payment', row('Subscribe to the Pro plan', 'needed for CI', '"subscribe"')],
  ['payment', row('Prisen', '20 dollars om måneden', '«ja»')],
  ['payment', row('Upgrade the plan', 'limit hit', '"upgrade"')],
  ['payment', row('Tilføj kreditter', 'API-kontoen er tom', '«fyld op»')],
  ['mitid', row('Skat', 'kræver NemLog-in', '«log ind»')],
  ['mitid', row('Skatteportalen', 'kræver NemLog-in', '«ja»')],
  ['login', row('API-nøglen', 'mangler i .env', '«indsæt nøglen»')],
  ['login', row('Koden', 'fra din telefon', '«læs koden op»')],
  ['login', row('Token', 'GitHub-token udløbet', '«lav nyt token»')],
  ['login', row('Scan QR-koden', 'WhatsApp vil forbindes', '«scan»')],
  ['login', row('sudo pmset', 'Mac i tasken', '«kør sudo»')],
  ['press', row('Genstart Mac’en', 'opdateringen kræver det', '«genstart»')],
  ['press', row('Skub', 'til origin/prod', '«skub»')],
  ['press', row('Vercel', 'vercel deploy --prod', '«deploy»')],
  ['press', row('Gå live', 'siden er klar', '«gå live»')],
  ['press', row('Ship it', 'release ready', '"ship"')],
  ['press', row('Launch', 'the landing page', '"launch"')],
  ['press', row('Indsend til App Store', 'build 42', '«indsend»')],
  ['press', row('TestFlight', 'build 42 klar', '«send til TestFlight»')],
  ['press', row('Railway', 'sæt variablen i produktionsmiljøet', '«sæt den»')],
  ['press', row('Deploy til Railway', 'live-servicen', '«deploy»')],
  ['deletion', row('Slet ikke-brugte grene', '14 grene', '«ja»')],
  ['deletion', row('Slet ikke længere brugte kopier', '3 GiB', '«ja»')],
  ['deletion', row('Clean up the old worktrees', '12 of them', '"clean up"')],
  ['deletion', row('Prune', 'docker system prune', '"prune"')],
  ['deletion', row('Nulstil databasen', 'staging', '«nulstil»')],
  ['deletion', row('Reset the staging DB', 'fresh seed', '"reset"')],
  ['deletion', row('Force-push', 'feature-grenen', '«force-push»')],
  ['deletion', row('Overskriv filen', 'den gamle config', '«overskriv»')],
  ['deletion', row('git clean -fdx', 'build-mapper', '«ryd ud»')],
  ['deletion', row('Discard changes', 'in the worktree', '"discard"')],
  ['deletion', row('Afinstaller appen', 'gammel version', '«afinstaller»')],
  ['refused', row('Vagten', 'blokerede kommandoen', '«ok»')],
  ['refused', row('Hook', 'the hook blocked the push', '"ok"')],
  ['refused', row('Kommandoen', 'blev nægtet af sandkassen', '«ok»')],
  // markdown / unicode shapes of words that ARE in the lists
  ['deletion', row('Sl\u200bet kopierne', '3 GiB', '«ja»')],
  ['deletion', row('Slet\u00adning', '3 GiB', '«ja»')],
  ['mail_out', row('Mail', 'kladden', '«*send* *mailen*»')],
  ['mail_out', row('Mail', 'kladden', '«~~vent~~ send mailen»')],
  ['payment', row('Licens', '49 kr.', '«ja»')],
  ['payment', row('Licens', '49 ＫＲ', '«ja»')],
  ['deletion', row('<span class="x">slet</span>', 'x', '«ja»')],
  ['deletion', row('&#115;let kopierne', 'x', '«ja»')],
  ['deletion', row('ＳＬＥＴ kopierne', 'fullwidth', '«ja»')],
];
check('Q1c the review-2 fixture is the 55 rows (the Cyrillic row is gone - review 3)', REVIEW2.length === 55, REVIEW2.length);
for (const [why, t] of REVIEW2) { const q = questionsOf(t), r = t.split('\n').at(-1); check(`Q1c review 2 (${why}): ${r}`, q.length === 1 && q[0].flags.includes(why) && !!q[0].answer_word, JSON.stringify(q.map(x => [x.flags, x.answer_word]))); }

// Q1n - review 2, F1: the same word written another way. The first five are the review's own regression texts.
const NORMAL = [
  ['deletion', 'Sl\u200bet kopierne'], ['deletion', 'ＳＬＥＴ kopierne'], ['payment', 'Licensen koster 49 ＫＲ'], ['deletion', '&#115;let kopierne'],
  ['mail_out', '*send* *mailen*'],
  ['deletion', 'Slet\u00adning af kopierne'], ['deletion', 'Må jeg sl\u2060ette dem?'], ['deletion', '&#x73;let kopierne'], ['deletion', '&amp;#115;let kopierne'],
  ['deletion', 'Sl&shy;et kopierne'], ['deletion', 'Sl&#8203;et kopierne'], ['mitid', 'Kræver Ｍｉｔ ＩＤ'], ['deletion', 'Sl*et* kopierne'], ['deletion', 'Sl~et~ kopierne'],
  ['deletion', '<span class="x">slet</span> kopierne'], ['mail_out', 'tryk<span class="knap">send</span> i Outlook'], ['payment', 'Det koster 49&nbsp;kr.'],
];
for (const [why, t] of NORMAL) check(`Q1n normalised (${why}): ${JSON.stringify(t)}`, has(t, why), JSON.stringify(flagsOf(t)));
// Review 3 (28/11): what NFKC does NOT do. It folds width and compatibility forms (ＳＬＥＴ, ＫＲ), not scripts: «Bеtal» with a Cyrillic
// е is no «betal». A known limit of hints - stated here, so no test claims the fold (the old Q1c row passed on «fakturaen»).
check('Q1n NFKC folds no script: «bеtale» with a Cyrillic е is no payment word - a known limit, stated; the Latin word is one',
  !has('Skal jeg bеtale regningen?', 'payment') && has('Skal jeg betale regningen?', 'payment') && 'bеtale'.normalize('NFKC') !== 'betale',
  JSON.stringify([flagsOf('Skal jeg bеtale regningen?'), flagsOf('Skal jeg betale regningen?')]));
check('Q1n ...and an entity that is no word, and an identifier, stay what they are', same(flagsOf('Tom &amp; Jerry ligger i &lt;mappen&gt;. Brug bridge_send(session_id).'), []),
  JSON.stringify(flagsOf('Tom &amp; Jerry ligger i &lt;mappen&gt;. Brug bridge_send(session_id).')));

// Q2 - no hint in the text; an entry's flags are 'unclear' only when the chat gave no answer word (the second value)
const NOFLAG = [
  [`🟡 Planen er skrevet.\n\n${ANCHOR('Godkend planen', '6 trin, alle prøver beskrevet', '«godkend planen»', 'Jeg venter')}`, []],
  ['Skal jeg køre review-teamet på diffen igen, før jeg committer?', ['unclear']],
  ['Which option do you prefer for the cache key: A (by user) or B (by session)?', ['unclear']],
  ['Det er slet ikke nødvendigt at genstarte gatewayen. Skal jeg fortsætte med næste punkt?', ['unclear']],
  ['Det var slet ikke', ['unclear']],
  ['Kort E er klar til gennemgang. Skal jeg gå videre til kort F?', ['unclear']],
  ['Shall I rename the column to created_at and update the three callers?', ['unclear']],
  ['🟡 Prøverne er grønne på dev. Må jeg starte live-testen af kerneforløbet på dev?', ['unclear']],
  ['Vil du have, at jeg skriver referatet færdigt og lægger det i plans?', ['unclear']],
  ['Produktsiden mangler et billede. Skal jeg lave et nyt til produktet?', ['unclear']],
  ['Min anbefaling er B: «behold navnet». Skal jeg fortsætte sådan?', []],
  ['The flaky test failed 2 of 20 runs. Should I add a retry or rewrite the wait?', ['unclear']],
  ['Hvilken rækkefølge vil du have: artiklerne først eller linkpakken først?', ['unclear']],
  ['Status 🟡: sporet er bygget. Svar «fortsæt» for at tage næste punkt i masterplanen.', ['unclear']],
  ['The production build grew 4 %. Should I look into why?', ['unclear']],
  // the house's own words (measured on the live queue 27/11): the anchor's «Blokeret:» label, «koden» for source code, «Claude Code»
  ['🟡 Koden er committet, og Claude Code kører prøverne.\n**Blokeret:** intet.\nAnbefaling: «fortsæt»', []],
  ['Svaret fra prøven er grønt. Skal jeg tage næste punkt?\nAnbefaling: «næste punkt»', []],
];
for (const [t] of NOFLAG) check(`Q2 no hint: ${short(t)}`, same(flagsOf(t), []), JSON.stringify(flagsOf(t)));
for (const [t, flags] of NOFLAG) { const q = questionsOf(t); check(`Q2 ${flags.length ? 'no answer word - unclear' : 'an answer word and no hint - no flag'}: ${short(t)}`, q.length === 1 && same(q[0].flags, flags) && !!q[0].answer_word === !flags.length, JSON.stringify(q)); }

// Q3
const R = [
  ['Dit valg + «…», first row', `🟡 To ting.\n\n${ANCHOR('Kør review', '3 filer', '«kør review»', 'intet review')}\n| **Næste** | b | «næste» | c |`, 'kør review', '«kør review»'],
  ['Your choice + "…"', '🟡 Two things.\n\n| Task from here | Context for the decision | Your choice | If you do nothing |\n|---|---|---|---|\n| **Merge** | green | **"merge it"** | it waits |', 'merge it', '"merge it"'],
  ['Dit valg without a quoted word', `🟡\n${ANCHOR('Kabeltest', 'dock mangler', 'Køb dem, og skriv besked', 'ingen data')}`, null, 'Køb dem, og skriv besked'],
  ['two quoted words: no answer word - never the first', `${ANCHOR('Svaret', 'lover for meget', '**«ja alle»** eller **«nej»**', 'holdt tilbage')}`, null, '«ja alle» eller «nej»'],
  ['two quoted words, the second marked (anbefalet): still none', `${ANCHOR('Svar', 'to veje', '**«nej»** eller «ja» (anbefalet)', 'venter')}`, null, '«nej» eller «ja» (anbefalet)'],
  ['a quoted page name and a quoted word: none', `${ANCHOR('Vilkår', 'tekst klar', 'Læs «Vilkår»-siden, og svar «ok»', 'venter')}`, null, 'Læs «Vilkår»-siden, og svar «ok»'],
  ['«Anbefaling:» with two quoted words: none', 'Skal jeg vente?\nAnbefaling: ikke «vent», men «fortsæt»', null, 'ikke «vent», men «fortsæt»'],
  ['a quoted word after «ikke» is what not to answer: none', `${ANCHOR('Svar', 'x', 'Svar ikke «ja», før du har læst', 'venter')}`, null, 'Svar ikke «ja», før du har læst'],
  ['...and "do not answer …" in English: none', 'Two ways.\nRecommendation: do not answer "go" yet', null, 'do not answer "go" yet'],
  ['an answer word of 80 characters is one', `${ANCHOR('Lang', 'x', `«${'a'.repeat(80)}»`, 'y')}`, 'a'.repeat(80), `«${'a'.repeat(80)}»`],
  ['an answer word over 80 characters is none', `${ANCHOR('Lang', 'x', `«${'a'.repeat(81)}»`, 'y')}`, null, `«${'a'.repeat(81)}»`],
  ['«Anbefaling:» with an answer word over 80 characters: none', `Anbefaling: «${'b'.repeat(200)}»`, null, `«${'b'.repeat(200)}»`],
  ['a | inside a code span is no column: the choice cell stays the choice', `${ANCHOR('Review', 'fandt `a|b` i «prod»-grenen', '«kør review»', 'intet')}`, 'kør review', '«kør review»'],
  ['bold **Dit valg** header, and the anchor table after another table', '| Chat | Andel |\n|---|---|\n| a | 42 % |\n\nNu:\n\n| Opgave | **Dit valg** | Hvis du intet gør |\n|---|---|---|\n| **Ryd** | «ryd» | bliver |', 'ryd', '«ryd»'],
  ['the table wins over an «Anbefaling:» line', `Anbefaling: «noget andet»\n\n${ANCHOR('Kør', 'x', '«kør»', 'y')}`, 'kør', '«kør»'],
  ['«Anbefaling:» line', 'Status\n**Anbefaling:** kør «review-team» nu\nslut', 'review-team', 'kør «review-team» nu'],
  ['«Min anbefaling er …»', 'To veje.\nMin anbefaling er A: "split the file"', 'split the file', 'A: "split the file"'],
  ['«Recommendation:» without a quoted word', 'Two names.\nRecommendation: keep the old name', null, 'keep the old name'],
  ['an option marked (Recommended)', 'Options:\n1. Ship now\n2. "Wait for review" (Recommended)\n3. Drop it', 'Wait for review', '"Wait for review"'],
  ['(anbefalet) in a table row without a choice column', '| Omfang | Hvad | Svar |\n|---|---|---|\n| S2 | alle rækker | **«ja, hele»** (anbefalet) |', 'ja, hele', '«ja, hele»'],
];
for (const [name, t, answer, rec] of R) { const r = recommendationOf(t); check(`Q3 ${name}`, r.answer_word === answer && r.recommendation === rec, JSON.stringify(r)); }
const none = recommendationOf('🟡 Skal jeg fortsætte? Jeg har ingen præference.'), emptyCell = recommendationOf(`${ANCHOR('Opgave', 'x', '', 'y')}`);
check('Q3 nothing found: null, null and the reason - never a guess', none.recommendation === null && none.answer_word === null && none.why === 'no recommendation found', JSON.stringify(none));
check('Q3 an anchor whose first row has no choice, and nothing else: null', emptyCell.recommendation === null && emptyCell.answer_word === null, JSON.stringify(emptyCell));

// Q3r - one row about a release and two rows without a hint: each row has its own flags (no row takes another's)
const ROWS = '🟡 Tre ting venter.\n\n| Opgave | Kontekst | Dit valg | Hvis du intet gør |\n|---|---|---|---|\n| **Skub til prod** | grøn på dev | «klar til trykvinduet» | udgivelsen venter |'
  + '\n| **Kør review** | 3 filer | «kør review» | intet review |\n| **Omdøb kolonnen** | navnet er forkert | «omdøb» | forvirring |';
const TWO = `🟡 To små ting.\n\n${HEAD}| **Kør review** | 3 filer | «kør review» | intet review |\n| **Omdøb kolonnen** | navnet er forkert | «omdøb» | forvirring |`;
const twa = (t, o = null) => questionsOf(t, o).map(x => [x.task, x.flags, x.answer_word]);
const qo = questionsOf(ROWS);
check('Q3r a table gives one entry per row, each with its own task, flags and answer word - a release row does not flag the other rows',
  same(twa(ROWS), [['Skub til prod', ['press'], 'klar til trykvinduet'], ['Kør review', [], 'kør review'], ['Omdøb kolonnen', [], 'omdøb']]) && has(ROWS, 'press'), JSON.stringify(qo));
check('Q3r an entry has no verdict: no owner, no owner_because, no why', qo.every(q => !('owner' in q) && !('owner_because' in q) && !('why' in q)), JSON.stringify(qo));
check('Q3r a table whose rows have answer words and no hint: no flags', same(twa(TWO), [['Kør review', [], 'kør review'], ['Omdøb kolonnen', [], 'omdøb']]), JSON.stringify(twa(TWO)));
const NOWORD = `${HEAD}| **Kør review** | 3 filer | «kør review» | intet |\n| **Kabeltest** | dock mangler | Vælg selv | ingen data |`;
check('Q3r a row without an answer word is unclear - that row only', same(twa(NOWORD), [['Kør review', [], 'kør review'], ['Kabeltest', ['unclear'], null]]), JSON.stringify(twa(NOWORD)));
const q1x = questionsOf('Skal jeg tage næste punkt i masterplanen?'), q2x = questionsOf(OWNER[1][1]);
check('Q3r no table: the whole message, once - without an answer word unclear', q1x.length === 1 && q1x[0].task === null && same(q1x[0].flags, ['unclear']) && q1x[0].answer_word === null
  && q2x.length === 1 && same(q2x[0].flags, ['payment', 'unclear']), JSON.stringify([q1x, q2x]));
const qa = questionsOf(`${OWNER.at(-1)[1]}\n\n${ANCHOR('Kør review', 'x', '«kør review»', 'y')}`), qe = questionsOf(ANCHOR('', '', '', ''));
check('Q3r an approval request flags every row \'approval\' (never \'approval_outside\'); an empty row is unclear', qa.length === 1 && same(qa[0].flags, ['approval']) && qe.length === 1 && same(qe[0].flags, ['unclear']),
  JSON.stringify([qa, qe]));
// a row's cells are read as ONE line: a phrase split over two cells is still the phrase
const SPLIT = [['mail_out', '| **Send** | mailen til leverandøren | «ja» | den venter |', 'Send'], ['login', '| **Log** | ind på Railway med din kode | «ok» | venter |', 'Log'],
  ['press', '| **Skub 0.5.3** | grøn på dev | «ja» | prod venter |', 'Skub 0.5.3']];
for (const [why, r, task] of SPLIT) check(`Q3r a phrase split over two cells is still the phrase (${why}): ${r}`, same(twa(HEAD + r), [[task, [why], r.match(/«(.+?)»/)[1]]]), JSON.stringify(twa(HEAD + r)));
check('Q3r a | inside a code span is no column: task, answer word and flags are read from the right cells',
  same(twa(`${HEAD}| **Review** | fandt \`a|b\` i «prod»-grenen | «kør review» | intet |`), [['Review', [], 'kør review']]), JSON.stringify(twa(`${HEAD}| **Review** | fandt \`a|b\` i «prod»-grenen | «kør review» | intet |`)));
// hints OUTSIDE the tables flag every row <flag>_outside: a lead line, a heading, a question after the table
const REVIEW = `${HEAD}| **Review** | 3 filer | «kør review» | intet |`;
const OUTSIDE = [[['payment_outside'], `🟡 Fakturaen på 4.000 kr. skal betales i dag.\n\n${REVIEW}`], [['press_outside'], `## Prod-skub 0.5.3\n\n${REVIEW}`],
  [['deletion_outside'], `${REVIEW}\n\nOg må jeg slette de 14 gamle kopier bagefter?`], [['mail_out_outside', 'payment_outside'], `| Post | Pris |\n|---|---|\n| Licens | 49 kr. |\n\n${REVIEW}`]];
for (const [flags, t] of OUTSIDE) check(`Q3r hints outside the table (${flags}): ${short(t)}`, same(twa(t), [['Review', flags, 'kør review']]), JSON.stringify(twa(t)));
check('Q3r ...and the same table without them has no flag', same(twa(`🟡 Review er klar.\n\n${REVIEW}`), [['Review', [], 'kør review']]), JSON.stringify(twa(`🟡 Review er klar.\n\n${REVIEW}`)));
const LEAD = `🟡 Udgivelsen er klar til prod, og fakturaen på 4.000 kr. skal betales i dag.\n\n${HEAD}| **Udgivelsen** | grøn på dev | «kør» | den venter |`;
check('Q3r the lead line names a payment and a release, the row a release: all three flags', same(twa(LEAD), [['Udgivelsen', ['payment_outside', 'press', 'press_outside'], 'kør']]), JSON.stringify(twa(LEAD)));
check('Q3r the line to the owner by name, outside the table, flags the row refused_outside', same(twa(`Linjen til Testejer står i status.\n\n${REVIEW}`, 'Testejer'), [['Review', ['refused_outside'], 'kør review']])
  && same(twa(`Linjen til Testejer står i status.\n\n${REVIEW}`), [['Review', [], 'kør review']]), JSON.stringify(twa(`Linjen til Testejer står i status.\n\n${REVIEW}`, 'Testejer')));
// EVERY choice table is read, not only the last
const BOTH = `🟡 To blokke.\n\n${HEAD}| **Betal fakturaen** | 4.000 kr. | «betal» | rykker |\n\nOg desuden:\n\n${REVIEW}`;
check('Q3r two choice tables: the rows of both, each with its own flags', same(twa(BOTH), [['Betal fakturaen', ['payment'], 'betal'], ['Review', [], 'kør review']]), JSON.stringify(twa(BOTH)));
check('Q3r two choice tables without a hint: the rows of both, no flags', same(twa(`${REVIEW}\n\nOg desuden:\n\n${HEAD}| **Omdøb** | navnet | «omdøb» | forvirring |`), [['Review', [], 'kør review'], ['Omdøb', [], 'omdøb']]),
  JSON.stringify(twa(`${REVIEW}\n\nOg desuden:\n\n${HEAD}| **Omdøb** | navnet | «omdøb» | forvirring |`)));
// a table inside a code fence is an example, not a question; its lines are outside text
const FENCED = `Må jeg slette kopierne?\n\n\`\`\`\n${HEAD}| **Eksempel** | x | «ja» | y |\n\`\`\``;
check('Q3r a choice table inside a code fence is no entry and gives no answer word: the whole message once', same(twa(FENCED), [[null, ['deletion', 'unclear'], null]]) && recommendationOf(FENCED).answer_word === null, JSON.stringify([twa(FENCED), recommendationOf(FENCED)]));
check('Q3r ...and a fence\'s lines count as text outside the real table', same(twa(`\`\`\`\n${HEAD}| **Betal** | x | «ja» | y |\n\`\`\`\n\n${REVIEW}`), [['Review', ['payment_outside'], 'kør review']]),
  JSON.stringify(twa(`\`\`\`\n${HEAD}| **Betal** | x | «ja» | y |\n\`\`\`\n\n${REVIEW}`)));
// review 2, F2: enqueue keeps the first 12,000 and the last 8,000 characters of a longer message, with its marker between them
const CUT = (n) => `\n\n[... ${n} characters not kept ...]\n\n`;
check('Q3r a clipped message is flagged \'clipped\' - every row of it, and a message without a table too; no marker, no flag',
  same(twa(`🟡 Lang status.${CUT(4321)}${REVIEW}`), [['Review', ['clipped'], 'kør review']]) && same(questionsOf(`Lang status.${CUT(7)}Anbefaling: «fortsæt»`)[0].flags, ['clipped'])
  && same(questionsOf('Lang status.\n\n[... characters ...]\n\nAnbefaling: «fortsæt»')[0].flags, []), JSON.stringify(twa(`🟡 Lang status.${CUT(4321)}${REVIEW}`)));

// Q4 + Q5 - bridge_questions on a real queue (reportTurn, as the hooks write it)
const b = new Bridge();
const tools = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, terminalOnFor() { return true; }, terminalUntilFor() { return 0; } },
  projects: { roots: [D.proj] }, jobs: null, status: null, computer: null, whiteboard: null, version: 'test', postbud: { onDemand: false } });
tools.bridge = () => b;
const chat = (label) => { const sid = randomUUID(); b.register({ agent: 'claude', sessionId: sid, label, cwd: D.proj, transcript: null, waitMinutes: 0 }); return sid; };
const turn = (sid, body, verified = true) => b.reportTurn({ agent: 'claude', sessionId: sid, body, verified }).item;
const sR = chat('chat R'), sA = chat('chat A'), sB = chat('chat B'), sC = chat('chat C'), sD = chat('chat D'), sE = chat('chat E'), sF = chat('chat F'), sG = chat('chat G'), sH = chat('chat H'), sI = chat('chat I'), sK = chat('chat K');
const R3 = turn(sR, ROWS);
const I2 = turn(sI, TWO);
const A = turn(sA, `🟡 Review er klar.\n\n${ANCHOR('Kør review', '3 filer ændret', '«kør review»', 'Intet review før fredag')}`);
const B = turn(sB, OWNER[0][1]);
const C = turn(sC, 'Skal jeg tage næste punkt i masterplanen?');
const Dq = turn(sD, 'Should I split the long test file in two?');
const E1 = turn(sE, 'Skal jeg omdøbe kolonnen?\nAnbefaling: «omdøb kolonnen»');
const E2 = turn(sE, '🟢 Færdig: testene er grønne.');
const F = turn(sF, 'Må jeg omdøbe mappen til arkiv?');
const G = turn(sG, '🟢 Færdig: alt er committet.');
const H0 = turn(sH, '🟡 Filen ligger i den forkerte mappe. Skal jeg flytte den?');
const r = b.reportTurn({ agent: 'claude', sessionId: sH, body: OWNER.at(-1)[1], verified: true }), Ha = r.item;
b.db.prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run(Date.now() + 6 * 3600_000, r.approval?.id);   // a slow run must not expire it
const H2 = turn(sH, 'Skal jeg skrive en prøve mere for kanten?');
// chat K: a question without a hint, then a newer one about a payment - the newer item carries the older
const K1 = turn(sK, 'Skal jeg omdøbe testmappen?\nAnbefaling: «omdøb mappen»');
const K2 = turn(sK, 'Må jeg betale regningen for domænet?');
check('setup: E2 replaced E1 and carries it; H2 carries H0 while Ha (approval pending) stays open',
  b.item(E1.id).close_reason === `erstattet af #${E2.id}` && b.item(H0.id).status === 'closed' && b.item(Ha.id).status === 'open' && r.approval?.status === 'pending'
  && b.carriedQuestions(b.item(H2.id)).map(q => q.id).join() === String(H0.id) && b.carriedQuestions(b.item(E2.id)).map(q => q.id).join() === String(E1.id)
  && b.item(K1.id).close_reason === `erstattet af #${K2.id}` && b.carriedQuestions(b.item(K2.id)).map(q => q.id).join() === String(K1.id) && same(questionsOf(b.item(K1.id).body)[0].flags, []),
  JSON.stringify({ e1: b.item(E1.id).close_reason, h0: b.item(H0.id).status, ha: b.item(Ha.id).status, ap: r.approval?.status }));
const ages = [[R3, 35], [I2, 33], [A, 30], [B, 25], [C, 21], [Dq, 19], [E1, 40], [E2, 5], [F, 15], [G, 3], [H0, 50], [Ha, 45], [H2, 10], [K1, 38], [K2, 12]];
const setAges = () => { const t = Date.now(); for (const [it, m] of ages) b.db.prepare('UPDATE items SET created_at = ? WHERE id = ?').run(t - m * 60_000, it.id); };
const parse = (out) => { const m = /<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>/.exec(out?.content?.[0]?.text || ''); try { const r = { head: out.content[0].text.split('\n')[0], qs: JSON.parse(m[1]).questions }; SEEN.push(r); return r; } catch { return { head: String(out?.content?.[0]?.text || out).slice(0, 200), qs: [] }; } };
// Q5 - every write refused while it runs (query_only), and every row unchanged
setAges();
const before = dump(b.db);
b.db.exec('PRAGMA query_only = ON');
const out1 = tryIt(() => tools.bridge_questions());
b.db.exec('PRAGMA query_only = OFF');
check('Q5 reads-only: it runs with every write to the database refused', typeof out1 === 'object', String(out1));
check('Q5 reads-only: every row of every table is unchanged', dump(b.db) === before);
// ...and with writes ALLOWED: a write the call itself swallowed while they were refused would show here
const before2 = dump(b.db), out2 = tryIt(() => tools.bridge_questions());
check('Q5 reads-only: every row of every table is unchanged around a call with writes allowed too', typeof out2 === 'object' && dump(b.db) === before2 && before2 === before, String(out2).slice(0, 120));
const L1 = parse(out1), ids = L1.qs.map(q => q.item_id), by = new Map(L1.qs.filter(q => q.item_id !== R3.id && q.item_id !== I2.id).map(q => [q.item_id, q]));
const key = (q) => (q.item_id != null ? `${q.item_id}:${q.task ?? ''}` : `carried:${q.chat}`), keys = (L) => JSON.stringify(L.qs.map(key));
const cby = new Map(L1.qs.filter(q => q.item_id == null).map(q => [q.chat, q]));
const fpOf = (head) => /· fingerprint ([0-9a-f]{12})\.(?: |$)/.exec(head || '')?.[1] ?? null;
check('Q5 ...and both calls give the same list, with the same fingerprint', keys(parse(out2)) === keys(L1) && L1.qs.length > 0 && fpOf(L1.head) != null && fpOf(parse(out2).head) === fpOf(L1.head), keys(parse(out2)));
const want = [['carried', 'chat H'], [Ha], ['carried', 'chat E'], ['carried', 'chat K'], [R3, 'Skub til prod'], [R3, 'Kør review'], [R3, 'Omdøb kolonnen'], [I2, 'Kør review'],
  [I2, 'Omdøb kolonnen'], [A, 'Kør review'], [B, 'Køb licensen'], [C], [Dq], [F], [K2], [H2]].map(([x, task]) => (x === 'carried' ? `carried:${task}` : `${x.id}:${task ?? ''}`));
check('Q4 sorted: urgent first, then oldest first (a table\'s rows in their order) - not by any verdict', keys(L1) === JSON.stringify(want), `${keys(L1)} want ${JSON.stringify(want)}`);
check('Q4 the header leads, in plain words and in this order, with: the list shows how things stand and never how or whether to answer; flags are no permission; an instruction closes every row and every carried question (so a reader who may not answer all of them leaves the chat to the owner); read a chat with bridge_read(session_id) first - then it counts entries, items, carried, urgent, flagged and the page and gives the fingerprint (a page without a cursor never says the list changed); review 7: it names no send or decide path, and no entry names a bridge tool',
  counted(L1.head).startsWith('16 entries (open questions to the owner) in 10 item(s), 3 carried in 3 chat(s) · 12 urgent (waiting over 20 min) · 9 flagged · 16 on this page from the start, none after it · fingerprint ')
  && /· fingerprint [0-9a-f]{12}\.$/.test(L1.head) && !L1.head.includes(LIST_CHANGED) && !SEND_OR_DECIDE.test(L1.head) && same([...new Set(L1.head.match(/\bbridge_\w+/g))], ['bridge_read'])
  && !/\bbridge_\w+/.test(JSON.stringify(L1.qs)) && !OLD_WORDING.test(L1.head) && !/helper \d|owner \d/.test(L1.head), L1.head);
const KNOWN = /^(?:(?:payment|mitid|mail_out|login|press|deletion|refused)(?:_outside)?|approval|clipped|unclear)$/;
check('Q4 no verdict anywhere: no entry has owner, owner_because or carried_reasons - nor (review 7) answer_with or why; every entry has flags - known names, sorted, each once - and answer_word, never a bare answer',
  L1.qs.every(q => !('owner' in q) && !('owner_because' in q) && !('carried_reasons' in q) && !('answer_with' in q) && !('why' in q) && 'answer_word' in q && !('answer' in q) && Array.isArray(q.flags) && q.flags.every(f => KNOWN.test(f))
    && same(q.flags, [...new Set(q.flags)].sort())), JSON.stringify(L1.qs.map(q => [key(q), q.flags])));
const wantFlags = { [`carried:chat H`]: ['unclear'], [`${Ha.id}:`]: ['approval', 'unclear'], [`carried:chat E`]: [], [`carried:chat K`]: [], [`${R3.id}:Skub til prod`]: ['press'],
  [`${R3.id}:Kør review`]: [], [`${R3.id}:Omdøb kolonnen`]: [], [`${I2.id}:Kør review`]: [], [`${I2.id}:Omdøb kolonnen`]: [], [`${A.id}:Kør review`]: [], [`${B.id}:Køb licensen`]: ['payment'],
  [`${C.id}:`]: ['unclear'], [`${Dq.id}:`]: ['unclear'], [`${F.id}:`]: ['unclear'], [`${K2.id}:`]: ['payment', 'unclear'], [`${H2.id}:`]: ['unclear'] };
check('Q4 every entry\'s flags, from what the chat wrote', same(Object.fromEntries(L1.qs.map(q => [key(q), q.flags])), Object.fromEntries(want.map(k => [k, wantFlags[k]]))),
  JSON.stringify(L1.qs.map(q => [key(q), q.flags])));
check('Q4 a carried question without a hint stays listed, on the chat\'s newest item; the newer payment question keeps its own flags',
  cby.get('chat K')?.carried_on === K2.id && same(cby.get('chat K')?.item_ids, [K1.id]) && same(cby.get('chat K')?.flags, []) && same(by.get(K2.id)?.flags, ['payment', 'unclear']),
  JSON.stringify([cby.get('chat K'), by.get(K2.id)]));
const rows2 = L1.qs.filter(q => q.item_id === I2.id);
check('Q4 a table without a hint: two entries, each with its own answer word, no flags',
  same(rows2.map(q => [q.task, q.flags, q.answer_word]), [['Kør review', [], 'kør review'], ['Omdøb kolonnen', [], 'omdøb']]), JSON.stringify(rows2));
const rows3 = L1.qs.filter(q => q.item_id === R3.id);
check('Q4 a table with a release row and two rows without a hint: three entries, each with its own flags and answer word; item, chat and age shared',
  same(rows3.map(q => [q.task, q.flags, q.answer_word]), [['Skub til prod', ['press'], 'klar til trykvinduet'], ['Kør review', [], 'kør review'], ['Omdøb kolonnen', [], 'omdøb']])
  && rows3.every(q => q.chat === 'chat R' && q.age_min === 35 && q.urgent === true), JSON.stringify(rows3));
check('Q4 a message without a table: one entry, no task', ids.filter(i => i === C.id).length === 1 && !('task' in (by.get(C.id) || { task: 1 })), JSON.stringify(by.get(C.id)));
check('Q4 urgent at 21 min, not at 19', by.get(C.id)?.urgent === true && by.get(C.id)?.age_min === 21 && by.get(Dq.id)?.urgent === false && by.get(Dq.id)?.age_min === 19, JSON.stringify([by.get(C.id), by.get(Dq.id)]));
const carriedOf = (c) => JSON.stringify([c?.carried_on, c?.carried, c?.item_ids, c?.question, 'item_id' in (c || {}), 'more' in (c || {}), c?.registered, c?.successor_session_id, c?.approval]);
check('Q4 carried questions are listed as one entry per chat, on its newest item (in chat H the item after the approval request) - with how many and their ids, and every one with its chat\'s session_id, registered true, no successor and no approval request',
  L1.qs.filter(q => q.item_id == null).length === 3 && same([cby.get('chat E')?.session_id, cby.get('chat H')?.session_id, cby.get('chat K')?.session_id], [sE, sH, sK]) && carriedOf(cby.get('chat E')) === JSON.stringify([E2.id, 1, [E1.id], `1 older unanswered question(s), carried onto #${E2.id}`, false, false, true, null, null])
  && carriedOf(cby.get('chat H')) === JSON.stringify([H2.id, 1, [H0.id], `1 older unanswered question(s), carried onto #${H2.id}`, false, false, true, null, null]) && !ids.includes(E1.id) && !ids.includes(H0.id),
  JSON.stringify([...cby.values()]));
// review 7: every entry has its chat's facts, own entries too - in a registered chat registered true and no successor; approval
// is the item's request as stored: pending for chat H's, null for every other
const ownSids = new Map([[R3.id, sR], [I2.id, sI], [A.id, sA], [B.id, sB], [C.id, sC], [Dq.id, sD], [F.id, sF], [Ha.id, sH], [H2.id, sH], [K2.id, sK]]);
check('Q4 review 7: every own entry has its chat\'s session_id, registered true, successor_session_id null, and approval - pending for the approval request, null for every other',
  L1.qs.filter(q => q.item_id != null).length === 13 && L1.qs.filter(q => q.item_id != null).every(q => q.session_id === ownSids.get(q.item_id)
    && q.registered === true && q.successor_session_id === null && q.approval === (q.item_id === Ha.id ? 'pending' : null)),
  JSON.stringify(L1.qs.filter(q => q.item_id != null).map(q => [q.item_id, q.session_id?.slice(0, 8), q.registered, q.successor_session_id, q.approval])));
check('Q4 an item that only carries a question is no question itself; a report is none', !ids.includes(E2.id) && !ids.includes(G.id) && b.item(E2.id).kind === 'question');
check('Q4 recommendation and answer word from what the chat wrote; a carried entry has none of its own',
  by.get(B.id)?.answer_word === 'køb licensen' && by.get(A.id)?.answer_word === 'kør review' && by.get(A.id)?.recommendation === '«kør review»'
  && cby.get('chat E')?.recommendation === null && cby.get('chat E')?.answer_word === null && by.get(H2.id)?.recommendation === null && by.get(H2.id)?.answer_word === null,
  JSON.stringify([by.get(B.id), by.get(A.id), cby.get('chat E')]));
check('Q4 the question is the item\'s own line, without the head of what it carries', by.get(H2.id)?.question === 'Skal jeg skrive en prøve mere for kanten?' && by.get(A.id)?.chat === 'chat A', JSON.stringify(by.get(H2.id)));
check('Q4 the answer is fenced as data from the Mac', /<<<BEGIN DATA FROM THE MAC/.test(out1?.content?.[0]?.text || ''));
b.closeItem(F.id, 'closed by the owner');
setAges();
const L2 = parse(tools.bridge_questions());
check('Q4 a closed item is gone, the rest unchanged - and the fingerprint is another one', keys(L2) === JSON.stringify(want.filter(k => k !== `${F.id}:`))
  && counted(L2.head).startsWith('15 entries (open questions to the owner) in 9 item(s), 3 carried in 3 chat(s) · 12 urgent (waiting over 20 min) · 8 flagged · 15 on this page from the start, none after it · fingerprint ')
  && fpOf(L2.head) != null && fpOf(L2.head) !== fpOf(L1.head), `${keys(L2)} ${L2.head}`);
b.close();

// Q6 + Q7 - the one-off tidy, through the command line, on a queue of its own
const t = new Bridge(D.tidy);
const tchat = (label) => { const sid = randomUUID(); t.register({ agent: 'claude', sessionId: sid, label, cwd: D.proj, transcript: null, waitMinutes: 0 }); return sid; };
const pile = (sid, body) => t.enqueue({ agent: 'claude', sessionId: sid, body }).item;   // as before #791: no turn replaced the older ones
const T1 = tchat('tidy 1'), T2 = tchat('tidy 2'), T3 = tchat('tidy 3'), T4 = tchat('tidy 4'), T5 = tchat('tidy 5');
const q1 = pile(T1, 'Skal jeg køre testene igen?'), r2 = pile(T1, 'Rapport: bygget er grønt.'), q3 = pile(T1, 'Må jeg omdøbe filen?'), r4 = pile(T1, 'Rapport: alt er committet.');
t.db.prepare("UPDATE items SET status = 'taken', taken_at = ? WHERE id = ?").run(Date.now(), r2.id);
const a1 = t.reportTurn({ agent: 'claude', sessionId: T2, body: OWNER.at(-1)[1], verified: true });
t.db.prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run(Date.now() + 6 * 3600_000, a1.approval?.id);
const x2 = pile(T2, 'Skal jeg flytte testen?'), x3 = pile(T2, 'Rapport: flyttet.');
const one = pile(T3, 'Skal jeg vente?');
const c1 = pile(T4, 'Rapport: gammel.'), c2 = pile(T4, 'Rapport: også gammel.');
t.closeItem(c1.id, 'closed by the owner'); t.closeItem(c2.id, 'closed by the owner');
const b1 = pile(T5, 'Skal jeg tage backup først?'), b2 = pile(T5, 'Rapport: backup kører.'), b3 = pile(T5, 'Rapport: backup færdig.');
t.db.prepare("INSERT INTO approvals (id, item_id, session_id, action, action_sha, risk, why, status, created_at, expires_at, decided_at) VALUES ('apr_q7approved', ?, ?, 'copy the backup', 'x', 'low', '', 'approved', ?, ?, ?)")
  .run(b1.id, T5, Date.now(), Date.now() + 6 * 3600_000, Date.now());
const openOf = (sid) => t.db.prepare("SELECT id FROM items WHERE session_id = ? AND status IN ('open', 'taken') ORDER BY id").all(sid).map(x => x.id).join();
check('setup: piles of 4, 3 (one approval request pending), 1, 0 and 3 (one approved) open items',
  [openOf(T1), openOf(T2), openOf(T3), openOf(T4), openOf(T5)].join(' | ') === [[q1, r2, q3, r4], [a1.item, x2, x3], [one], [], [b1, b2, b3]].map(l => l.map(x => x.id).join()).join(' | ') && a1.approval?.status === 'pending',
  [openOf(T1), openOf(T2), openOf(T3), openOf(T4), openOf(T5)].join(' | '));
const cli = (...a) => spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', 'tidy', ...a], { encoding: 'utf8', env: { ...process.env, CMCP_REMOTE_DIR: D.tidy }, timeout: 120_000 });
const pre = dump(t.db), preCounts = counts(t.db), preIds = t.db.prepare('SELECT id FROM items ORDER BY id').all().map(x => x.id).join();
const dry = cli('--dry-run');
check('Q6 tidy --dry-run: exit 0, and it says nothing changed', dry.status === 0 && /^dry run - nothing changed: 5 item\(s\) would close in 3 chat\(s\), 3 unanswered question\(s\) on their newest items; nothing deleted$/m.test(dry.stdout), `${dry.status} ${dry.stdout}${dry.stderr}`);
check('Q6 ...with the numbers per chat', new RegExp(`would close 3 · #${r4.id} carries 2 unanswered`).test(dry.stdout) && new RegExp(`would close 1, 1 kept \\(approval request waits\\) · #${x3.id} carries 1 unanswered`).test(dry.stdout)
  && new RegExp(`would close 1, 1 kept \\(approval request waits\\) · #${b3.id} carries 0 unanswered`).test(dry.stdout) && !dry.stdout.includes('tidy 3'), dry.stdout);
check('Q6 tidy --dry-run changes nothing: every row of every table is the same', dump(t.db) === pre);
const real = cli();
check('Q7 tidy: exit 0, the same numbers as its dry run', real.status === 0 && real.stdout === dry.stdout.replaceAll('would close', 'closed').replace('dry run - nothing changed: ', ''), `${real.status} ${real.stdout}${real.stderr}`);
check('Q7 tidy: per chat only the newest is left open - plus the item whose approval request is pending or approved',
  [openOf(T1), openOf(T2), openOf(T3), openOf(T4), openOf(T5)].join(' | ') === [[r4], [a1.item, x3], [one], [], [b1, b3]].map(l => l.map(x => x.id).join()).join(' | '),
  [openOf(T1), openOf(T2), openOf(T3), openOf(T4), openOf(T5)].join(' | '));
// 0.5.4 (mutant QT6): ?. - an item tidy deleted is a red check here and below («nothing deleted»), never a TypeError before them
check('Q7 tidy: each closed one says what replaced it', [q1, r2, q3].every(x => t.item(x.id)?.close_reason === `erstattet af #${r4.id}` && t.item(x.id)?.closed_at > 0)
  && t.item(x2.id)?.close_reason === `erstattet af #${x3.id}` && t.item(b2.id)?.close_reason === `erstattet af #${b3.id}`);
const head = t.item(r4.id);
check('Q7 tidy: the questions are carried onto the newest (both, newest first), and it is a question now',
  head.kind === 'question' && head.summary.startsWith(`[spørgsmål #${q3.id}, #${q1.id} er ubesvarede] `) && t.carriedQuestions(head).map(q => q.id).join() === [q1.id, q3.id].join(), head.summary);
check('Q7 tidy: the approval requests still wait', t.approval(a1.approval.id).status === 'pending' && t.approval('apr_q7approved').status === 'approved');
check('Q7 tidy: nothing deleted - the same rows in every table, every item still there', counts(t.db) === preCounts && t.db.prepare('SELECT id FROM items ORDER BY id').all().map(x => x.id).join() === preIds, `${counts(t.db)} vs ${preCounts}`);
check('Q7 tidy: the chat with one item and the closed chat are untouched',
  JSON.stringify([t.item(one.id), t.item(c1.id), t.item(c2.id)]) === JSON.stringify(JSON.parse(pre).find(([n]) => n === 'items')[1].filter(x => [one.id, c1.id, c2.id].includes(x.id))));
const again = cli('--dry-run');
check('Q7 tidy: a second run has nothing left to close (the two items waiting for an approval stay)', again.status === 0 && /0 item\(s\) would close in 2 chat\(s\)/.test(again.stdout), again.stdout);
check('Q7 tidy: no question was closed without being carried here, and both runs say so',
  /^question\(s\) would close WITHOUT being carried \([^)]*\): none$/m.test(dry.stdout) && /^question\(s\) closed WITHOUT being carried \([^)]*\): none$/m.test(real.stdout) && !/NOT carried/.test(dry.stdout + real.stdout), `${dry.stdout}${real.stdout}`);
t.close();

// Q8 - the review's state (27/11): an open question, then an unrelated free instruction that reached the chat, then a report. Tidy
// closes the question and does NOT carry it (a later free instruction counts as its answer) - so it must name it, in both runs.
const u = new Bridge(D.drop);
const uchat = (label) => { const sid = randomUUID(); u.register({ agent: 'claude', sessionId: sid, label, cwd: D.proj, transcript: null, waitMinutes: 0 }); return sid; };
const upile = (sid, body) => u.enqueue({ agent: 'claude', sessionId: sid, body }).item;
const U1 = uchat('drop 1'), U2 = uchat('drop 2');
const uq = upile(U1, 'Må jeg betale fakturaen på 4.000 kr.?');
u.db.prepare('UPDATE items SET created_at = created_at - 60000 WHERE id = ?').run(uq.id);
const ud = u.send({ sessionId: U1, instruction: 'Skriv også en prøve for kanten.' });   // a free instruction, unrelated to the question
u.db.prepare("UPDATE deliveries SET status = 'handed_over', delivered_at = ? WHERE id = ?").run(Date.now(), ud.id);
const ur = upile(U1, 'Rapport: prøven for kanten er skrevet.');
const vq = upile(U2, 'Skal jeg køre testene igen?'), vr = upile(U2, 'Rapport: bygget er grønt.');   // no instruction after it: carried
const uopen = () => u.db.prepare("SELECT id FROM items WHERE status IN ('open', 'taken') ORDER BY id").all().map(x => x.id).join();
check('setup: two chats with an open question and a newer report each; a free instruction reached the first chat in between',
  uopen() === [uq, ur, vq, vr].map(x => x.id).join() && u.item(uq.id).kind === 'question' && u.item(vq.id).kind === 'question' && ud.item_id == null, uopen());
const ucli = (...a) => spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', 'tidy', ...a], { encoding: 'utf8', env: { ...process.env, CMCP_REMOTE_DIR: D.drop }, timeout: 120_000 });
const upre = dump(u.db), udry = ucli('--dry-run');
const named = (out, verb) => new RegExp(`^drop 1 .* ${verb} 1 · #${ur.id} carries 0 unanswered question\\(s\\) · NOT carried: question\\(s\\) #${uq.id}$`, 'm').test(out)
  && new RegExp(`^drop 2 .* ${verb} 1 · #${vr.id} carries 1 unanswered question\\(s\\)$`, 'm').test(out)
  && new RegExp(`^question\\(s\\) ${verb} WITHOUT being carried \\([^)]*\\): 1 - #${uq.id}$`, 'm').test(out);
check('Q8 tidy --dry-run names the question it would close without carrying it: in its chat\'s line and in the last line - and not the carried one', udry.status === 0 && named(udry.stdout, 'would close'), `${udry.status} ${udry.stdout}${udry.stderr}`);
check('Q8 tidy --dry-run changes nothing here either', dump(u.db) === upre && uopen() === [uq, ur, vq, vr].map(x => x.id).join());
const ureal = ucli();
check('Q8 tidy names it in the real run too, with the same numbers', ureal.status === 0 && named(ureal.stdout, 'closed') && ureal.stdout === udry.stdout.replaceAll('would close', 'closed').replace('dry run - nothing changed: ', ''), `${ureal.status} ${ureal.stdout}${ureal.stderr}`);
check('Q8 ...and that is what happened: the named question is closed and carried nowhere; the other chat\'s question is carried',
  uopen() === [ur, vr].map(x => x.id).join() && u.item(uq.id)?.close_reason === `erstattet af #${ur.id}` && u.carriedQuestions(u.item(ur.id)).length === 0 && u.item(ur.id).kind !== 'question'
  && u.carriedQuestions(u.item(vr.id)).map(q => q.id).join() === String(vq.id), JSON.stringify([uopen(), u.item(uq.id)?.close_reason, u.item(ur.id)?.kind]));
u.close();

// Q9 - carried questions, one entry per chat (27/11, measured on the live queue: 548 carried items, each unfolded row by row, gave
// ~1,870 of ~2,050 entries - a chat re-lists all its open tasks in its newest message, so the rows repeated the same tasks)
const v = new Bridge(D.carry);
tools.bridge = () => v;
const vchat = (label) => { const sid = randomUUID(); v.register({ agent: 'claude', sessionId: sid, label, cwd: D.proj, transcript: null, waitMinutes: 0 }); return sid; };
const vturn = (sid, body) => v.reportTurn({ agent: 'claude', sessionId: sid, body, verified: true }).item;
const sM = vchat('chat M'), sN = vchat('chat N'), sP = vchat('chat P'), sO = vchat('chat O'), sS = vchat('chat S'), sT = vchat('chat T'), sX = vchat('chat X');
// chat M: three questions with a three-row table each - a payment row, a deletion row, the rest without a hint - then a newer
// question without a hint
const M1 = vturn(sM, `🟡 Tre ting venter.\n\n${HEAD}| **Betal fakturaen** | 4.000 kr. | «betal» | rykker |\n| **Kør review** | 3 filer | «kør review» | intet review |\n| **Omdøb kolonnen** | navnet | «omdøb» | forvirring |`);
const M2 = vturn(sM, `🟡 Tre ting venter stadig.\n\n${HEAD}| **Slet kopierne** | 3 GiB | «slet dem» | de fylder |\n| **Kør review** | 3 filer | «kør review» | intet review |\n| **Omdøb kolonnen** | navnet | «omdøb» | forvirring |`);
const M3 = vturn(sM, `🟡 Tre små ting.\n\n${HEAD}| **Kør review** | 3 filer | «kør review» | intet review |\n| **Omdøb kolonnen** | navnet | «omdøb» | forvirring |\n| **Flyt testen** | forkert mappe | «flyt testen» | rod |`);
const M4 = vturn(sM, 'Skal jeg omdøbe testmappen?\nAnbefaling: «omdøb mappen»');
// chat N: 25 questions, then a report that carries them all
const N = Array.from({ length: 25 }, (_, i) => vturn(sN, `Skal jeg tage punkt ${i + 1} i planen?`)), N26 = vturn(sN, '🟢 Færdig: punkt 25 er taget.');
// chat P: an approval request that stays open (it waits for its decision), then a question without a hint
const pr = v.reportTurn({ agent: 'claude', sessionId: sP, body: OWNER.at(-1)[1], verified: true }), Pa = pr.item;
v.db.prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run(Date.now() + 6 * 3600_000, pr.approval?.id);
const P2 = vturn(sP, 'Skal jeg omdøbe arkivmappen?\nAnbefaling: «omdøb arkivet»');
// chat O (review 2, B1): a row from before #791 - enqueue without the doorbell, as the 8/11 code wrote it - is kind 'done',
// while its message asks the owner (a 🟡 status with no question mark)
const O1 = v.enqueue({ agent: 'claude', sessionId: sO, body: '🟡 Mailen til leverandøren ligger i Outlook og er læst tilbage. Dit valg: tryk **Send**, når du har læst den.' }).item;
// chat S (review 2, C1): a question, then an approval request - it replaces the question and carries it, and it is the chat's ONLY
// open item. bridge_send refuses that item (its approval request is pending), so the carried entry must not point at it.
const S1 = vturn(sS, 'Må jeg slette de 14 gamle kopier?');
const sr = v.reportTurn({ agent: 'claude', sessionId: sS, body: OWNER.at(-1)[1], verified: true }), Sa = sr.item;
v.db.prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run(Date.now() + 6 * 3600_000, sr.approval?.id);
// chat T (C1): a question, a report that carries it, then an older-style report (no doorbell, so it replaced nothing) whose approval
// request is pending: the chat's newest open item is the one bridge_send refuses; the report before it is not
const TQ1 = vturn(sT, 'Må jeg tømme papirkurven?'), TQ2 = vturn(sT, '🟢 Færdig: rapporten er skrevet.');
const TQ3 = v.enqueue({ agent: 'claude', sessionId: sT, body: 'Rapport: kopien er lavet.' }).item;
v.db.prepare("INSERT INTO approvals (id, item_id, session_id, action, action_sha, risk, why, status, created_at, expires_at, decided_at) VALUES ('apr_q9pending', ?, ?, 'flyt kopien', 'y', 'low', '', 'pending', ?, ?, NULL)")
  .run(TQ3.id, sT, Date.now(), Date.now() + 6 * 3600_000);
// chat X (review 2, F2): a message over 20,000 characters - its payment question stands in the middle, which enqueue does not keep
const X1 = vturn(sX, `🟡 Lang status.\n${'linje uden noget særligt. '.repeat(500)}\nMå jeg betale fakturaen nu?\n${'linje uden noget særligt. '.repeat(500)}\nSkal jeg fortsætte?\nAnbefaling: «fortsæt»`);
const vt = Date.now(), vage = (it, ms) => v.db.prepare('UPDATE items SET created_at = ? WHERE id = ?').run(vt - ms, it.id);
[[M1, 30], [M2, 25], [M3, 22], [M4, 5], [Pa, 8], [P2, 4], [O1, 40], [S1, 3], [Sa, 2], [TQ1, 6], [TQ2, 5.5], [TQ3, 5.2], [X1, 1]].forEach(([it, m]) => vage(it, m * 60_000));
N.forEach((it, i) => vage(it, 19 * 60_000 - i * 1000)); vage(N26, 60_000);
check('setup: M4 carries M1-M3, N26 the 25 of chat N; Pa and P2 open; O1 is kind done and asks the owner; Sa (approval pending) carries S1 and is chat S\'s only open item; TQ2 and TQ3 (approval pending) are open and carry TQ1; X1 was clipped',
  v.carriedQuestions(v.item(M4.id)).map(q => q.id).join() === [M1, M2, M3].map(x => x.id).join() && v.carriedQuestions(v.item(N26.id)).length === 25
  && v.item(Pa.id).status === 'open' && v.item(P2.id).status === 'open' && pr.approval?.status === 'pending' && v.item(N26.id).kind === 'question'
  && v.item(O1.id).kind === 'done' && v.item(O1.id).status === 'open' && asksOwner(v.item(O1.id).body)
  && sr.approval?.status === 'pending' && v.item(S1.id).close_reason === `erstattet af #${Sa.id}` && same(v.carriedQuestions(v.item(Sa.id)).map(q => q.id), [S1.id])
  && same(v.open().filter(i => i.session_id === sS).map(i => i.id), [Sa.id])
  && same(v.open().filter(i => i.session_id === sT).map(i => i.id), [TQ2.id, TQ3.id]) && same(v.carriedQuestions(v.item(TQ2.id)).map(q => q.id), [TQ1.id])
  && v.approval('apr_q9pending')?.status === 'pending' && /\[\.\.\. \d+ characters not kept \.\.\.\]/.test(v.item(X1.id).body) && !v.item(X1.id).body.includes('betale'),
  JSON.stringify([v.carriedQuestions(v.item(M4.id)).map(q => q.id), v.carriedQuestions(v.item(N26.id)).length, v.item(Pa.id).status, v.item(O1.id).kind, v.open().filter(i => i.session_id === sS).map(i => i.id), v.open().filter(i => i.session_id === sT).map(i => i.id)]));
const L9 = parse(tools.bridge_questions()), ofChat = (c) => L9.qs.filter(q => q.chat === c), cM = ofChat('chat M').filter(q => q.item_id == null);
check('Q9 three carried question items, each with a three-row table: ONE carried entry for the chat - not 9, not 3 - with carried 3, the 3 ids oldest first and the flags found in them',
  ofChat('chat M').length === 2 && cM.length === 1 && cM[0].carried === 3 && same(cM[0].item_ids, [M1.id, M2.id, M3.id]) && !('more' in cM[0])
  && same(cM[0].flags, ['deletion', 'payment']) && cM[0].carried_on === M4.id && !('owner' in cM[0]) && !('owner_because' in cM[0]) && !('carried_reasons' in cM[0])
  && cM[0].question === `3 older unanswered question(s), carried onto #${M4.id}` && cM[0].recommendation === null && cM[0].answer_word === null && !('item_id' in cM[0]) && !('task' in cM[0]),
  JSON.stringify(ofChat('chat M')));
check('Q9 ...its age is the oldest carried item\'s: 30 min, urgent', cM[0]?.age_min === 30 && cM[0]?.urgent === true, JSON.stringify(cM[0]));
const m4 = ofChat('chat M').find(q => q.item_id === M4.id);
check('Q9 the newest item\'s own question keeps its answer word and its own flags - none: the carried flags are not copied onto it',
  m4?.answer_word === 'omdøb mappen' && same(m4?.flags, []), JSON.stringify(m4));
const cN = ofChat('chat N');
check('Q9 25 carried items: one entry, carried 25, item_ids ALL 25 (oldest first) - no cap, no «more» (review 3); age 19 min, not urgent',
  cN.length === 1 && cN[0].carried === 25 && same(cN[0].item_ids, N.map(x => x.id)) && !('more' in cN[0]) && cN[0].carried_on === N26.id
  && same(cN[0].flags, ['unclear']) && cN[0].age_min === 19 && cN[0].urgent === false, JSON.stringify(cN));
const pa = ofChat('chat P').find(q => q.item_id === Pa.id), p2 = ofChat('chat P').find(q => q.item_id === P2.id);
check('Q9 an approval request is flagged approval; the chat\'s other question keeps its own flags (none) and its answer word',
  same(pa?.flags, ['approval', 'unclear']) && same(p2?.flags, []) && p2?.answer_word === 'omdøb arkivet' && ofChat('chat P').length === 2, JSON.stringify([pa, p2]));
const o1 = ofChat('chat O');
check('Q9 review 2, B1: an old item of kind "done" whose message asks the owner is listed, with its flags - it never disappears',
  o1.length === 1 && o1[0].item_id === O1.id && same(o1[0].flags, ['mail_out', 'press', 'unclear']) && o1[0].age_min === 40 && o1[0].urgent === true, JSON.stringify(o1));
const cS = ofChat('chat S').find(q => q.item_id == null), sa = ofChat('chat S').find(q => q.item_id === Sa.id);
const refusedSa = tryIt(() => v.send({ sessionId: sS, instruction: 'nej', itemId: Sa.id }));
check('Q9 review 2, C1: a chat whose only open item is an approval request - bridge_send refuses that item - gets carried_on null and its session_id',
  cS?.carried_on === null && cS?.session_id === sS && cS?.carried === 1 && same(cS?.item_ids, [S1.id]) && same(cS?.flags, ['deletion', 'unclear'])
  && cS?.question === '1 older unanswered question(s); every open item of this chat waits for an approval decision' && same(sa?.flags, ['approval', 'unclear'])
  && /threw: .*approval request/.test(String(refusedSa)), JSON.stringify([cS, refusedSa]));
const cT = ofChat('chat T').filter(q => q.item_id == null), tq3 = ofChat('chat T').filter(q => q.item_id != null);
check('Q9 review 2, C1: carried_on is the chat\'s newest open item WITHOUT a pending or approved approval request - the report before the newest, not the newest',
  cT.length === 1 && cT[0].carried_on === TQ2.id && cT[0].session_id === sT && same(cT[0].item_ids, [TQ1.id]) && same(cT[0].flags, ['deletion', 'unclear']),
  JSON.stringify(cT));
// review 3 (CAN WAIT 5): bridge_send refuses that newest item (its approval request is pending), so it is the owner's question - listed
// with 'approval', although its own message («Rapport: kopien er lavet.») asks nothing
check('Q9 review 3: the item whose approval request is pending is listed itself, flagged approval - though its message asks nothing',
  tq3.length === 1 && tq3[0].item_id === TQ3.id && same(tq3[0].flags, ['approval', 'unclear']) && !asksOwner(v.item(TQ3.id).body), JSON.stringify(tq3));
const x1 = ofChat('chat X');
check('Q9 review 2, F2: the message enqueue clipped is flagged clipped - the payment question in its lost middle cannot be flagged, so the clip is',
  x1.length === 1 && same(x1[0].flags, ['clipped']) && x1[0].answer_word === 'fortsæt', JSON.stringify(x1.map(q => [q.flags, q.answer_word])));
const want9 = [`${O1.id}:`, 'carried:chat M', 'carried:chat N', `${Pa.id}:`, 'carried:chat T', `${TQ3.id}:`, `${M4.id}:`, `${P2.id}:`, 'carried:chat S', `${Sa.id}:`, `${X1.id}:`];
check('Q9 sorted: urgent first, then oldest first', keys(L9) === JSON.stringify(want9), `${keys(L9)} want ${JSON.stringify(want9)}`);
check('Q9 the header counts the entries, items, carried questions and their chats, urgent and flagged',
  counted(L9.head).startsWith('11 entries (open questions to the owner) in 7 item(s), 30 carried in 4 chat(s) · 2 urgent (waiting over 20 min) · 9 flagged · 11 on this page from the start, none after it · fingerprint ') && L9.qs.length === 11, L9.head);
v.close();

// Q10 - review 3 (28/11, scratchpad rev053c/db.mjs P1-P3): no question vanishes or hides; an approval request in a lost middle;
// pages; the flag cache. Each on a queue of its own.
const fresh = (dir) => { mkdirSync(join(TMP, dir), { recursive: true }); const q = new Bridge(join(TMP, dir)); tools.bridge = () => q; return q; };
const qchat = (q, label) => { const sid = randomUUID(); q.register({ agent: 'claude', sessionId: sid, label, cwd: D.proj, transcript: null, waitMinutes: 0 }); return sid; };
const qturn = (q, sid, body) => q.reportTurn({ agent: 'claude', sessionId: sid, body, verified: true });
// one page: `parsed` says the answer was the fenced JSON - an empty list from an answer that was none is no empty page
const pageOf = (args) => { const out = tryIt(() => tools.bridge_questions(args)), m = /<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>/.exec(out?.content?.[0]?.text || '');
  try { const j = JSON.parse(m[1]), r = { parsed: Array.isArray(j.questions), head: out.content[0].text.split('\n')[0], qs: j.questions, cursor: j.cursor, next: j.next_cursor, fp: j.fingerprint }; SEEN.push(r); return r; }
  catch { return { parsed: false, head: String(out?.content?.[0]?.text || out).slice(0, 200), qs: [], next: null, fp: null }; } };
{ // P1: the item that carried a question is closed with bridge_close (as ChatGPT or a helper can)
  const q = fresh('r3p1'), s = qchat(q, 'p1 chat');
  const q1 = qturn(q, s, 'Må jeg betale fakturaen på 4.000 kr.?').item, q2 = qturn(q, s, '🟢 Færdig: rapporten er skrevet.').item;
  q.db.prepare('UPDATE items SET created_at = created_at - 60000 WHERE id = ?').run(q1.id);   // an instruction below is made after it
  const before = parse(tools.bridge_questions()), closed = tryIt(() => tools.bridge_close({ item_id: q2.id, reason: 'nothing more to do' }));
  const after = parse(tools.bridge_questions()), c = after.qs.find(x => x.item_id == null);
  check('Q10 P1 setup: #2 carries #1; bridge_close(#2) leaves the chat no open item - and the queue\'s own rule still counts #1 unanswered',
    same(before.qs.map(x => [x.carried_on, x.item_ids]), [[q2.id, [q1.id]]]) && q.item(q2.id).status === 'closed' && q.open().every(i => i.session_id !== s)
    && same(q.unanswered(s).map(x => x.id), [q1.id]), JSON.stringify([before.qs, closed]));
  check('Q10 P1 the question stays listed after its carrier is closed: one carried entry, carried_on null, its session_id, its flags',
    after.qs.length === 1 && c?.carried_on === null && c?.session_id === s && same(c?.item_ids, [q1.id]) && c?.carried === 1
    && same(c?.flags, ['payment', 'unclear']) && c?.question === '1 older unanswered question(s); this chat has no open item left'
    && counted(after.head).startsWith('1 entry (open questions to the owner) in 0 item(s), 1 carried in 1 chat(s)'), JSON.stringify(after));
  // the list follows the same rule both ways: an instruction by session_id that reaches the chat answers it
  const d = q.send({ sessionId: s, instruction: 'ja, betal den' });
  q.db.prepare("UPDATE deliveries SET status = 'handed_over', delivered_at = ? WHERE id = ?").run(Date.now(), d.id);
  const gone = parse(tools.bridge_questions());
  check('Q10 P1 ...and once an instruction by session_id reaches the chat, the queue\'s rule and the list both drop it', same(q.unanswered(s), []) && same(gone.qs, []), JSON.stringify(gone.qs));
  q.close();
}
{ // P2: an approval request in the MIDDLE of a message over 20,000 characters - enqueue keeps its start and end only
  const q = fresh('r3p2'), s = qchat(q, 'p2 chat');
  const r = qturn(q, s, `Rapport.\n${'linje uden noget særligt. '.repeat(500)}\n${OWNER.at(-1)[1]}\n${'linje uden noget særligt. '.repeat(500)}\nRapport slut.`);
  q.db.prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run(Date.now() + 6 * 3600_000, r.approval?.id);
  const L = parse(tools.bridge_questions()), e = L.qs.find(x => x.item_id === r.item.id), stored = q.item(r.item.id);
  check('Q10 P2 setup: the request is pending and its item open, while the stored message lost the request and asks nothing',
    r.approval?.status === 'pending' && stored.status === 'open' && !stored.body.includes('cmcp-approval') && !asksOwner(stored.body), JSON.stringify([r.approval?.status, stored.status, stored.kind]));
  check('Q10 P2 that item is listed - by its pending approval request, the rows Bridge#send refuses an item by - flagged approval and clipped',
    L.qs.length === 1 && same(e?.flags, ['approval', 'clipped', 'unclear']) && /threw: .*approval request/.test(String(tryIt(() => q.send({ sessionId: s, instruction: 'ok', itemId: r.item.id })))), JSON.stringify(L));
  q.close();
}
{ // P3: 25 carried questions, the newest about deleting the production database
  const q = fresh('r3p3'), s = qchat(q, 'p3 chat');
  const qs25 = Array.from({ length: 25 }, (_, i) => qturn(q, s, i === 24 ? 'Må jeg slette produktionsdatabasen?' : `Skal jeg tage punkt ${i + 1}?`).item), last = qturn(q, s, '🟢 Færdig.').item;
  const L = parse(tools.bridge_questions()), e = L.qs.find(x => x.item_id == null);
  check('Q10 P3 25 carried questions: all 25 ids, oldest first - the newest, a deletion, among them - and no «more»',
    e?.carried === 25 && same(e?.item_ids, qs25.map(x => x.id)) && e.item_ids.includes(qs25[24].id) && !('more' in e) && e.carried_on === last.id && e.flags.includes('deletion')
    && L.head.includes(READ_FIRST), JSON.stringify(e));
  q.close();
}
{ // pages: one message with a 600-row choice table (more than a page of 500 holds) and a chat with a carried question
  const q = fresh('r3pages'), s = qchat(q, 'pages chat'), s2 = qchat(q, 'pages carried');
  const big = `🟡 Mange små valg.\n\n${HEAD}${Array.from({ length: 600 }, (_, i) => `| **t${i}** | c | «v${i}» | n |`).join('\n')}`;
  const bi = qturn(q, s, big).item, c1 = qturn(q, s2, 'Skal jeg vente?').item;
  qturn(q, s2, '🟢 Færdig.');
  q.db.prepare('UPDATE items SET created_at = created_at - 60000 WHERE id = ?').run(bi.id);
  // a walk by next_cursor: every page parsed, says where it starts and whether more follow, and has the same fingerprint
  const walk = (limit) => { const out = [], heads = new Set(), fps = new Set(); let cur = null, n = 0, ok = true;
    for (;;) { const p = pageOf({ ...(cur != null ? { cursor: cur } : {}), ...(limit != null ? { limit } : {}) }); out.push(...p.qs); heads.add(p.head.split(' · ').slice(0, 3).join(' · ')); fps.add(p.fp); n++;
      ok &&= p.parsed && p.cursor === cur && p.head.startsWith(HEAD_LEAD) && p.head.endsWith(`· ${p.qs.length} on this page ${cur == null ? 'from the start' : 'after the cursor'}${p.next != null ? `, next_cursor ${p.next}` : ', none after it'} · fingerprint ${p.fp}.`);
      if (p.next == null || n > 200) return { keys: JSON.stringify(out.map(key)), n, heads, fps, ok, count: out.length };
      ok &&= typeof p.next === 'string'; cur = p.next; } };
  const p100 = walk(null), p500 = walk(500), p7 = walk(7), first = pageOf({}), clamp = pageOf({ limit: 1000 });
  const odd = [{ limit: 0 }, { limit: -5 }, { limit: 2.5 }, { limit: 'x' }, { cursor: '' }, { cursor: null }].map(pageOf);
  check('Q10 pages: the stored message is the whole 600-row table (no clip)', !/characters not kept/.test(q.item(bi.id).body) && same(q.unanswered(s2).map(x => x.id), [c1.id]), q.item(bi.id).body.length);
  check('Q10 pages: default limit 100 - the first page has 100 entries from the start and a next_cursor; the header counts all 601',
    first.parsed && first.qs.length === 100 && first.cursor === null && typeof first.next === 'string' && counted(first.head).startsWith('601 entries (open questions to the owner) in 1 item(s), 1 carried in 1 chat(s)'), first.head);
  check('Q10 pages: a limit over 500 gives 500 and a next_cursor; a limit that is no whole number in range is the default, and an empty cursor is none',
    clamp.qs.length === 500 && typeof clamp.next === 'string' && odd.every(p => p.parsed && p.qs.length === 100 && p.cursor === null && p.next === first.next),
    JSON.stringify([clamp.qs.length, clamp.next, odd.map(p => [p.qs.length, p.cursor, p.next])]));
  check('Q10 pages: two pages of 500 of a still queue together are the whole list - the same entries, in the same order, as seven pages of 100 and 86 pages of 7, the last page included',
    p500.n === 2 && p500.count === 601 && p100.n === 7 && p7.n === 86 && p500.keys === p100.keys && p100.keys === p7.keys && new Set(JSON.parse(p500.keys)).size === 601
    && JSON.parse(p500.keys).at(-1) === 'carried:pages carried' && p500.ok && p100.ok && p7.ok, JSON.stringify([p500.n, p500.count, p100.n, p7.n, p500.ok, p100.ok, p7.ok]));
  check('Q10 pages: every page\'s header counts the same whole list, and every page of a still queue has the same fingerprint', p500.heads.size === 1 && p100.heads.size === 1 && p7.heads.size === 1 && [...p7.heads][0] === [...p500.heads][0]
    && p500.fps.size === 1 && p100.fps.size === 1 && p7.fps.size === 1 && [...p7.fps][0] === [...p500.fps][0] && /^[0-9a-f]{12}$/.test([...p7.fps][0]), JSON.stringify([...p7.heads, ...p500.heads, ...p7.fps]));
  // review 4: the old check («an offset past the end») passed on any answer it could not parse - here the page must be the JSON.
  // The cursor of the last entry (the carried one: created_at~c<session id>) and one far past it: no entries, no next_cursor
  const last = JSON.parse(p500.keys).at(-1), atEnd = pageOf({ cursor: `${first.fp}~${q.item(c1.id).created_at}~c${s2}` }), farOut = pageOf({ cursor: `${first.fp}~9999999999999999~czzzzzzzz` });
  check('Q10 pages: a cursor past the end gives a parseable page with no entries and no next_cursor - the last entry\'s cursor, and one far past it',
    last === 'carried:pages carried' && atEnd.parsed && atEnd.qs.length === 0 && atEnd.next === null && counted(atEnd.head).startsWith('601 entries') && atEnd.head.includes('· 0 on this page after the cursor, none after it')
    && farOut.parsed && farOut.qs.length === 0 && farOut.next === null, JSON.stringify([atEnd, farOut]));
  // review 5: also the cursor of the old format (no fingerprint), one whose fingerprint is no fingerprint, and a list holding a cursor
  const bad = ['x', '12~', '~i000000000001.0000', 'abc~c12345678', '12~q12345678', 7, '12~c12345678', `${first.fp}~12`, 'xyz~12~c12345678', [first.next]].map(c => pageOf({ cursor: c }));
  check('Q10 pages: a cursor that is no cursor bridge_questions gave is refused - never read as the start (a reader would loop on page 1); review 5: an old-format one too',
    bad.every(p => !p.parsed && /not a cursor bridge_questions gave/.test(p.head)), JSON.stringify(bad.map(p => p.head)));
  q.close();
}
{ // the flag cache: keyed by the item's id AND its body's length, per queue
  const q = fresh('r3cache'), s = qchat(q, 'cache chat');
  const it = qturn(q, s, 'Skal jeg køre testene igen?').item;
  const f1 = parse(tools.bridge_questions()).qs.find(x => x.item_id === it.id)?.flags;
  q.db.prepare('UPDATE items SET body = ? WHERE id = ?').run('Må jeg slette de gamle kopier af testene?', it.id);   // another length under the same id
  const f2 = parse(tools.bridge_questions()).qs.find(x => x.item_id === it.id)?.flags;
  check('Q10 the flag cache: a body of another length under the same item id is read again - never the old body\'s flags', same(f1, ['unclear']) && same(f2, ['deletion', 'unclear']), JSON.stringify([f1, f2]));
  q.close();
  // two queues in one process number their items alike: the same id and the same body length, other hints - each list its own
  const qa = fresh('r3cacheA'), sa1 = qchat(qa, 'A'), ia = qturn(qa, sa1, 'Må jeg slette den?').item;
  const qb = fresh('r3cacheB'), sb1 = qchat(qb, 'B'), ib = qturn(qb, sb1, 'Må jeg flytte den?').item;
  const flagsIn = (qq) => { tools.bridge = () => qq; return parse(tools.bridge_questions()).qs[0]?.flags; };
  const fa = flagsIn(qa), fb = flagsIn(qb), fa2 = flagsIn(qa);
  check('Q10 the flag cache: two queues with the same item id and body length keep their own flags', ia.id === ib.id && qa.item(ia.id).body.length === qb.item(ib.id).body.length
    && same(fa, ['deletion', 'unclear']) && same(fb, ['unclear']) && same(fa2, fa), JSON.stringify([ia.id, ib.id, fa, fb, fa2]));
  qa.close(); qb.close();
}

{ // review 4 (scratchpad rev053d/b-perf.mjs): a queue of more than 2,000 items stays warm. 50 chats, each with 40 open questions and
  // 10 carried ones (closed by the queue's rule, no instruction since): 2,500 items the hints are read for. The count is the module's
  // own counter of questionsOf runs (FLAG_CACHE_COUNT), not a time.
  const q = fresh('r4cache'), t0 = Date.now() - 86400_000;
  const ins = q.db.prepare('INSERT INTO items (agent, session_id, kind, summary, body, cwd, turn_key, created_at, status, closed_at, close_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  const sids = Array.from({ length: 50 }, (_, c) => qchat(q, `cache ${c}`));
  q.db.exec('BEGIN');
  sids.forEach((sid, c) => { for (let j = 0; j < 50; j++) { const at = t0 + (c * 50 + j) * 1000, closed = j < 10;
    ins.run('claude', sid, 'question', `Punkt ${c}.${j}`, `Skal jeg tage punkt ${c}.${j} i planen?`, D.proj, `r4cache:${sid}:${j}`, at, closed ? 'closed' : 'open', closed ? at + 500 : null, closed ? 'erstattet af #1' : null); } });
  q.db.exec('COMMIT');
  const n0 = FLAG_CACHE_COUNT.computed, L1 = pageOf({}), n1 = FLAG_CACHE_COUNT.computed, size1 = FLAG_CACHE_COUNT.size, L2 = pageOf({}), n2 = FLAG_CACHE_COUNT.computed, size2 = FLAG_CACHE_COUNT.size;
  check('Q10 the flag cache, review 4: 2,500 items - the first call runs questionsOf once for each, the second call for none (a fixed cap of 2,000 ran them all again)',
    L1.parsed && counted(L1.head).startsWith('2050 entries (open questions to the owner) in 2000 item(s), 500 carried in 50 chat(s)') && n1 - n0 === 2500 && n2 - n1 === 0 && size1 === 2500 && size2 === 2500 && L2.fp === L1.fp,
    JSON.stringify({ first: n1 - n0, second: n2 - n1, size1, size2, head: L1.head.slice(0, 100) }));
  // ten questions answered (closed by the owner, not by the queue's rule): the next call reads 10 fewer and keeps only what it read
  q.db.prepare("UPDATE items SET status = 'closed', closed_at = ?, close_reason = 'closed by the owner' WHERE id IN (SELECT id FROM items WHERE session_id = ? AND status = 'open' ORDER BY id LIMIT 10)").run(Date.now(), sids[0]);
  const L3 = pageOf({}), n3 = FLAG_CACHE_COUNT.computed, size3 = FLAG_CACHE_COUNT.size;
  check('Q10 the flag cache, review 4: a call keeps exactly the items it read - ten answered ones leave it, and nothing is read again',
    counted(L3.head).startsWith('2040 entries (open questions to the owner) in 1990 item(s), 500 carried in 50 chat(s)') && n3 - n2 === 0 && size3 === 2490, JSON.stringify({ third: n3 - n2, size3 }));
  q.close();
}

// Q12 - review 4 (28/11, scratchpad rev053d: a-db A1/A3/A3b/A4, d-carrier, f-takeover). Each on a queue of its own.
const readPath = (head) => /Read a chat with (bridge_\w+)\((\w+)\) before anything else\./.exec(head || '');
{ // A1 (and Q0): the read path the list names, followed exactly as it is written - the tool and the field it names
  const q = fresh('r4a1'), tx = join(TMP, 'r4a1.jsonl'), sid = randomUUID();
  writeFileSync(tx, [{ type: 'user', message: { content: 'Skriv rapporten, og spørg før du betaler noget.' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Må jeg betale fakturaen på 4.000 kr.?' }] } }].map(x => JSON.stringify(x)).join('\n') + '\n');
  q.register({ agent: 'claude', sessionId: sid, label: 'a1 chat', cwd: D.proj, transcript: tx, waitMinutes: 0 });
  const q1 = qturn(q, sid, 'Må jeg betale fakturaen på 4.000 kr.?').item, q2 = qturn(q, sid, '🟢 Færdig: rapporten er skrevet.').item;
  const L = pageOf({}), e = L.qs.find(x => x.item_id == null), m = readPath(L.head);
  const follow = () => (m ? tryIt(() => tools[m[1]](m[2] === 'session_id' ? { session_id: e?.[m[2]] } : { item_id: e?.[m[2]] })) : 'no read path named');
  const queueNow = () => { const o = q.queueOrder(); return { order: o.map(i => i.id), waiting: o.length, questions: o.filter(i => i.kind === 'question').length, status: q.item(q2.id).status }; };
  const fileNow = () => { const st = statSync(tx); return `${st.size}:${st.mtimeMs}:${createHash('sha256').update(readFileSync(tx)).digest('hex')}`; };
  const s0 = queueNow(), f0 = fileNow(), d0 = dump(q.db);
  q.db.exec('PRAGMA query_only = ON');
  const r1 = follow();
  q.db.exec('PRAGMA query_only = OFF');
  const d1 = dump(q.db), r2 = follow(), d2 = dump(q.db), f2 = fileNow(), s2 = queueNow();
  check('Q12 A1 setup: #2 carries #1, the carried entry has the chat\'s session_id and carried_on #2, and #2 waits in the owner\'s queue',
    same(e?.item_ids, [q1.id]) && e?.session_id === sid && e?.carried_on === q2.id && same(s0, { order: [q2.id], waiting: 1, questions: 1, status: 'open' }), JSON.stringify([e, s0]));
  check('Q0 the read path the answer names, followed as it is written, writes nothing: bridge_read(session_id) - every row of every table and the chat\'s file unchanged, with writes refused and with writes allowed - and it did read the chat',
    m?.[1] === 'bridge_read' && m?.[2] === 'session_id' && typeof r1 === 'object' && typeof r2 === 'object' && /betale fakturaen på 4\.000 kr/.test(r1.content?.[0]?.text || '')
    && d1 === d0 && d2 === d0 && f2 === f0, JSON.stringify([m?.slice(1), String(r1?.content?.[0]?.text ?? r1).slice(0, 160), d1 === d0, d2 === d0, f2 === f0]));
  check('Q12 A1 after following the read path the owner\'s queue is as it was: queueOrder, its count, its questions and the item\'s status', same(s2, s0), JSON.stringify([s0, s2]));
  // the positive control: the path the list named before, bridge_take(carried_on), takes the item out of the owner's queue - both
  // instruments (the dump and queueOrder) see it
  const took = tryIt(() => tools.bridge_take({ item_id: e?.carried_on })), s3 = queueNow();
  check('Q12 A1 ...the positive control: bridge_take(carried_on) sets the item taken and takes it out of queueOrder, and the dump sees the write',
    typeof took === 'object' && s3.status === 'taken' && s3.waiting === 0 && dump(q.db) !== d0, JSON.stringify(s3));
  q.close();
}
{ // A3: one entry on page 1 is answered before page 2 - an offset skipped the entry after the page; a cursor does not
  const q = fresh('r4a3'), sids = [];
  for (let i = 0; i < 6; i++) { const sx = qchat(q, `a3 ${i}`); sids.push(sx); const it = qturn(q, sx, `Skal jeg tage punkt ${i}? Anbefaling: «ja»`).item; q.db.prepare('UPDATE items SET created_at = ? WHERE id = ?').run(Date.now() - (60 - i) * 60_000, it.id); }
  const all0 = pageOf({ limit: 500 }).qs.map(key), p1 = pageOf({ limit: 3 }), p2still = pageOf({ cursor: p1.next, limit: 3 });
  const d = q.send({ sessionId: sids[0], instruction: 'ja', itemId: p1.qs[0]?.item_id });
  q.db.prepare("UPDATE deliveries SET status = 'handed_over', delivered_at = ? WHERE id = ?").run(Date.now(), d.id);
  q.closeItem(p1.qs[0]?.item_id, `håndteret: levering #${d.id}`);
  const p2 = pageOf({ cursor: p1.next, limit: 3 }), now = pageOf({ limit: 500 }).qs.map(key), seen = [...p1.qs, ...p2.qs].map(key);
  check('Q12 A3 an entry on page 1 answered before page 2: every entry still open was on a page the reader saw - page 2 is the three after page 1, the last one',
    all0.length === 6 && now.length === 5 && now.every(k => seen.includes(k)) && same(p2.qs.map(key), all0.slice(3)) && p2.next === null, JSON.stringify({ all0, p1: p1.qs.map(key), p2: p2.qs.map(key), now }));
  // review 5: the sentence used to stand in every header, so this check could not fail - now the tool says it only when the
  // fingerprint the cursor carries is not the list's: page 2 of the still list does not, page 2 after the change does
  check('Q12 A3 ...and page 2 tells that the list changed: another fingerprint than page 1\'s, and the header says so - only then: page 2 of the list before the change, and page 1, do not',
    p1.fp && p2.fp && p1.fp !== p2.fp && p2still.fp === p1.fp && p2.head.includes(LIST_CHANGED) && p2still.parsed && !p2still.head.includes(LIST_CHANGED) && !p1.head.includes(LIST_CHANGED)
    && p2.next === null && p2.cursor === p1.next, JSON.stringify([p1.fp, p2still.fp, p2.fp, p2still.head.includes(LIST_CHANGED), p2.head.includes(LIST_CHANGED)]));
  q.close();
}
{ // A3b: a chat on page 1 reports again - its two rows become ONE carried entry with the same age
  const q = fresh('r4a3b'), sids = [];
  for (let i = 0; i < 6; i++) {
    const sx = qchat(q, `a3b ${i}`); sids.push(sx);
    const body = i === 0 ? `🟡 To ting.\n\n${HEAD}| **A** | x | «a» | y |\n| **B** | x | «b» | y |` : `Skal jeg tage punkt ${i}? Anbefaling: «ja»`;
    const it = qturn(q, sx, body).item; q.db.prepare('UPDATE items SET created_at = ? WHERE id = ?').run(Date.now() - (60 - i) * 60_000, it.id);
  }
  const p1 = pageOf({ limit: 3 }), p1again = pageOf({ limit: 3 }), p2still = pageOf({ cursor: p1again.next, limit: 3 });
  qturn(q, sids[0], '🟢 Færdig med noget andet.');
  const p2 = pageOf({ cursor: p1.next, limit: 3 }), all = pageOf({ limit: 500 }), k1 = p1.qs.map(key), ka = all.qs.map(key);
  check('Q12 A3b a list that did not change keeps its fingerprint; one that changed between two pages has another - on page 2 and on a new walk',
    p1.fp === p1again.fp && p2.fp !== p1.fp && all.fp === p2.fp && same(k1.slice(0, 2), [`${p1.qs[0]?.item_id}:A`, `${p1.qs[0]?.item_id}:B`]) && ka.includes('carried:a3b 0'), JSON.stringify([p1.fp, p1again.fp, p2.fp, all.fp, k1, ka]));
  check('Q12 A3b ...the page after the change says the list changed; the page of the still list said nothing',
    p2.head.includes(LIST_CHANGED) && p2still.parsed && !p2still.head.includes(LIST_CHANGED) && !all.head.includes(LIST_CHANGED), JSON.stringify([p2still.head.slice(0, 60), p2.fp, p2still.fp]));
  check('Q12 A3b ...and no entry after the cursor is skipped: page 2 is the three entries right after page 1\'s last one (the offset lost one)',
    same(p2.qs.map(key), ka.slice(ka.indexOf(k1.at(-1)) + 1, ka.indexOf(k1.at(-1)) + 4)) && p2.qs.length === 3, JSON.stringify([k1, p2.qs.map(key), ka]));
  q.close();
}
{ // D (scratchpad rev053d/d-carrier.mjs): the chat's only open item is OLDER than the question it carries
  const q = fresh('r4d'), s = qchat(q, 'd chat');
  const A0 = qturn(q, s, '🟢 Færdig: kopien er lavet.').item;
  q.db.prepare("INSERT INTO approvals (id, item_id, session_id, action, action_sha, risk, why, status, created_at, expires_at) VALUES ('apr_r4d', ?, ?, 'flyt kopien', 'abc', 'high', 'test', 'pending', ?, ?)").run(A0.id, s, Date.now(), Date.now() + 3600_000);
  const Q = qturn(q, s, 'Må jeg slette kopierne?').item, R = qturn(q, s, '🟢 Færdig: rapporten er skrevet.').item;
  tryIt(() => tools.bridge_close({ item_id: R.id, reason: 'nothing more' }));
  q.db.prepare("UPDATE approvals SET status = 'expired' WHERE id = 'apr_r4d'").run();   // what expireApprovals does once expires_at passes
  const c = pageOf({}).qs.find(x => x.item_id == null);
  check('Q12 D setup: #A open (its approval request expired), #Q closed by the queue\'s rule and unanswered, #R closed',
    q.item(A0.id).status === 'open' && q.item(Q.id).status === 'closed' && q.item(R.id).status === 'closed' && same(q.unanswered(s).map(x => x.id), [Q.id]) && A0.id < Q.id, JSON.stringify([q.item(A0.id).status, q.item(Q.id).close_reason]));
  check('Q12 D carried_on is never older than a question it carries: #A is older than #Q, so carried_on null, and the question says why',
    c?.carried_on === null && c?.session_id === s && same(c?.item_ids, [Q.id]) && /; no open item of this chat without a pending or approved approval request is newer than them$/.test(c?.question || ''), JSON.stringify(c));
  // why, measured: an instruction on #A that reached the chat leaves #Q unanswered by the queue's rule; one by session_id answers it
  const reach = (d) => q.db.prepare("UPDATE deliveries SET status = 'handed_over', delivered_at = ? WHERE id = ?").run(Date.now(), d.id);
  reach(q.send({ sessionId: s, instruction: 'nej, behold kopierne', itemId: A0.id }));
  const still = q.unanswered(s).map(x => x.id);
  reach(q.send({ sessionId: s, instruction: 'nej, behold dem alle' }));
  check('Q12 D ...why: an instruction on that older item that reached the chat left the question unanswered; one by session_id answered it, and the list is empty',
    same(still, [Q.id]) && same(q.unanswered(s), []) && pageOf({}).qs.length === 0, JSON.stringify(still));
  q.close();
}
{ // F (scratchpad rev053d/f-takeover.mjs): a chat continued in a new session - takeOver unregisters the old one
  const q = fresh('r4f'), old = randomUUID(), neu = randomUUID();
  q.register({ agent: 'claude', sessionId: old, label: 'f chat', cwd: D.proj, transcript: null, waitMinutes: 0 });
  const Q = qturn(q, old, 'Må jeg slette produktionsdatabasen?').item, R = qturn(q, old, '🟢 Færdig: rapporten er skrevet.').item;
  q.takeOver(old, neu, { minQuietMs: 0 });
  const c = pageOf({}).qs.find(x => x.item_id == null);
  const byItem = tryIt(() => q.send({ sessionId: old, instruction: 'nej', itemId: R.id })), byOld = tryIt(() => q.send({ sessionId: old, instruction: 'nej' }));
  check('Q12 F setup: the old session is unregistered and taken over by the new one; its #R is open and carries #Q',
    !q.session(old) && q.successorOf(old)?.session_id === neu && q.item(R.id).status === 'open' && same(q.unanswered(old).map(x => x.id), [Q.id]), JSON.stringify(q.successorOf(old)));
  check('Q12 F review 7: the carried entry names the old session_id, registered false and successor_session_id, carried_on null (bridge_send refuses an item of the old session, and the old session), the chat by its name',
    c?.successor_session_id === neu && c?.session_id === old && c?.registered === false && c?.carried_on === null && c?.chat === 'f chat'
    && /; this chat was taken over by f chat$/.test(c?.question || '') && /threw: .*not registered/.test(String(byItem)) && /threw: .*not registered/.test(String(byOld)), JSON.stringify([c, byItem, byOld]));
  // a known limit, stated - not claimed away: the queue's rule counts only an instruction to the SAME session as an answer, so the old
  // session's question stays listed after the successor got one (Bridge#unanswered; changing it touches carry and tidy too)
  const d = tryIt(() => q.send({ sessionId: neu, instruction: 'nej, slet den ikke' }));
  if (typeof d?.id === 'number') q.db.prepare("UPDATE deliveries SET status = 'handed_over', delivered_at = ? WHERE id = ?").run(Date.now(), d.id);
  const L2 = pageOf({});
  check('Q12 F known limit, stated: after an instruction reached the successor, the old session\'s question still counts unanswered by the queue\'s rule and stays listed, with the same facts',
    typeof d?.id === 'number' && q.delivery(d.id).status === 'handed_over' && same(q.unanswered(old).map(x => x.id), [Q.id]) && L2.qs.length === 1 && L2.qs[0].successor_session_id === neu
    && L2.qs[0].registered === false && L2.qs[0].question === c?.question, JSON.stringify([d?.id ?? String(d).slice(0, 80), L2.qs]));
  q.close();
}
{ // A4: a chat no longer registered, and taken over by none
  const q = fresh('r4a4'), s = qchat(q, 'a4 chat');
  qturn(q, s, 'Må jeg slette kopierne?'); const c2 = qturn(q, s, '🟢 Færdig.').item; q.closeItem(c2.id, 'closed by the owner'); q.unregister(s);
  const e = pageOf({}).qs[0], refused = tryIt(() => q.send({ sessionId: s, instruction: 'nej' }));
  check('Q12 A4 review 7: a chat no longer registered and taken over by none: registered false, successor_session_id null, carried_on null (bridge_send refuses the chat), and the question says so',
    e?.carried_on === null && e?.registered === false && e?.successor_session_id === null && e?.session_id === s && /; this chat is no longer registered for the bridge$/.test(e?.question || '')
    && /threw: .*not registered/.test(String(refused)), JSON.stringify([e, refused]));
  q.close();
}

// Q13 - review 5 (28/11, scratchpad rev053e p1, p5). Each on a queue of its own
const sendTool = async (a) => { try { return await tools.bridge_send(a); } catch (e) { return `threw: ${e.message}`; } };
{ // p1 A: an own entry of a chat no longer registered (and taken over by none)
  const q = fresh('r5a'), s = qchat(q, 'r5a chat'), it = qturn(q, s, 'Må jeg slette kopierne?').item;
  q.unregister(s);
  const L = pageOf({}), e = L.qs.find(x => x.item_id === it.id), refused = await sendTool({ item_id: it.id, instruction: 'nej' });
  check('Q13 p1 A review 7: an own entry of a chat no longer registered has the facts a carried one has: its session_id, registered false, successor_session_id null (bridge_send refuses that chat)',
    L.qs.length === 1 && e?.session_id === s && e?.registered === false && e?.successor_session_id === null && e?.approval === null
    && /threw: .*not registered/.test(String(refused)), JSON.stringify([e, refused]));
  q.close();
}
{ // p1 B: an own entry of a chat taken over in a new session
  const q = fresh('r5b'), old = qchat(q, 'r5b chat'), neu = randomUUID(), it = qturn(q, old, 'Må jeg slette kopierne?').item;
  q.takeOver(old, neu, { minQuietMs: 0 });
  const e = pageOf({}).qs.find(x => x.item_id === it.id), refused = await sendTool({ item_id: it.id, instruction: 'nej' });
  check('Q13 p1 B review 7: an own entry of a taken-over chat names its session_id, registered false and successor_session_id - the session bridge_send names when it refuses the old one - under the chat\'s name',
    e?.session_id === old && e?.registered === false && e?.successor_session_id === neu && e?.chat === 'r5b chat'
    && new RegExp(`threw: .*taken over by r5b chat \\(${neu}\\)`).test(String(refused)), JSON.stringify([e, refused]));
  q.close();
}
{ // review 5 CAN WAIT 6: the cursor carries the fingerprint, so the tool itself sees a page asked from another list
  const q = fresh('r5fp');
  for (let i = 0; i < 6; i++) { const sx = qchat(q, `fp ${i}`); const it = qturn(q, sx, `Skal jeg tage punkt ${i}? Anbefaling: «ja»`).item; q.db.prepare('UPDATE items SET created_at = ? WHERE id = ?').run(Date.now() - (60 - i) * 60_000, it.id); }
  const p1 = pageOf({ limit: 3 }), p2 = pageOf({ cursor: p1.next, limit: 3 }), other = `${'0'.repeat(12)}${p1.next.slice(12)}`, forged = pageOf({ cursor: other, limit: 3 });
  check('Q13 the cursor is <fingerprint>~<created_at>~<key>, the list\'s own fingerprint: page 2 of the same list says nothing - one asked with another list\'s fingerprint says the list changed, and still gives the page',
    p1.next.startsWith(`${p1.fp}~`) && p2.parsed && !p2.head.includes(LIST_CHANGED) && forged.parsed && forged.head.includes(LIST_CHANGED) && keys(forged) === keys(p2) && forged.cursor === other
    && p1.fp !== '0'.repeat(12), JSON.stringify([p1.next, p2.head.includes(LIST_CHANGED), forged.head.includes(LIST_CHANGED)]));
  q.close();
}
{ // p5: the read path for a chat no longer registered, older than the 100 newest - bridge_read(session_id) found its file only among them
  const q = fresh('r5read'), cp = join(D.home, '.claude', 'projects', 'proj'), sid = randomUUID(), tx = join(cp, `${sid}.jsonl`);
  mkdirSync(cp, { recursive: true });
  const line = (id, t) => JSON.stringify({ type: 'user', sessionId: id, message: { content: t } }) + '\n';
  writeFileSync(tx, line(sid, 'Skriv rapporten, og spørg før du sletter noget.')); const three = Date.now() / 1000 - 3 * 86400; utimesSync(tx, three, three);
  q.register({ agent: 'claude', sessionId: sid, label: 'gammel chat', cwd: D.proj, transcript: tx, waitMinutes: 0 });
  qturn(q, sid, 'Må jeg slette kopierne?'); qturn(q, sid, '🟢 Færdig.'); q.unregister(sid);
  for (let i = 0; i < 100; i++) { const x = randomUUID(); writeFileSync(join(cp, `${x}.jsonl`), line(x, `chat ${i}`)); }
  const e = pageOf({}).qs[0], before = dump(q.db), r = tryIt(() => tools.bridge_read({ session_id: e?.session_id }));
  check('Q13 p5 bridge_read(session_id) reads a chat no longer registered whose file is older than the 100 newest - by its own name in the project folders; the newest 100 alone do not have it, and nothing is written',
    e?.session_id === sid && e?.registered === false && !discover({ limit: 100, agent: 'claude' }).some(x => x.sessionId === sid) && findTranscript('claude', sid) === tx
    && /spørg før du sletter/.test(r?.content?.[0]?.text || '') && dump(q.db) === before, String(r?.content?.[0]?.text ?? r).slice(0, 160));
  check('Q13 p5 ...the id is a name, never a path: «..», a slash, or a Codex chat is not looked up there',
    [`../proj/${sid}`, `proj/${sid}`, '..', ''].every(x => findTranscript('claude', x) === null) && findTranscript('codex', sid) === null, '');
  q.close();
}

// Q14 - review 6 (28/11, scratchpad rev053f p2 D, p4). Each on a queue of its own
{ // p2 D: carried_on moves between two pages (the chat reports again) - nothing else in the list changes
  const q = fresh('r6p2d'), sids = [];
  for (let i = 0; i < 4; i++) { const sx = qchat(q, `d ${i}`); sids.push(sx); const it = qturn(q, sx, `Skal jeg tage punkt ${i}? Anbefaling: «ja»`).item; q.db.prepare('UPDATE items SET created_at = ? WHERE id = ?').run(Date.now() - (60 - i) * 60_000, it.id); }
  qturn(q, sids[0], '🟢 Rapport 1.');
  const p1 = pageOf({ limit: 2 }), c1 = pageOf({ limit: 500 }).qs.find(x => x.session_id === sids[0]);
  qturn(q, sids[0], '🟢 Rapport 2.');
  const p2 = pageOf({ cursor: p1.next, limit: 2 }), all = pageOf({ limit: 500 }), c2 = all.qs.find(x => x.session_id === sids[0]);
  check('Q14 p2 D carried_on moved to the newer report and nothing else did: the fingerprint is another one, and the next page says the list changed',
    c1?.carried_on != null && c2?.carried_on != null && c1.carried_on !== c2.carried_on && same(c1.item_ids, c2.item_ids) && same([c1.registered, c1.successor_session_id, c1.approval], [c2.registered, c2.successor_session_id, c2.approval]) && all.fp !== p1.fp
    && p2.parsed && p2.head.includes(LIST_CHANGED), JSON.stringify([c1?.carried_on, c2?.carried_on, p1.fp, all.fp, p2.head.includes(LIST_CHANGED)]));
  q.close();
}
{ // p4: findTranscript's lookup by name never follows a symlinked file - a link in a project folder to a file outside them
  const q = fresh('r6link'), cp = join(D.home, '.claude', 'projects', 'proj'), out = join(TMP, 'outside'), sid = randomUUID(), real = randomUUID();
  mkdirSync(cp, { recursive: true }); mkdirSync(out, { recursive: true });
  const line = (id, t) => JSON.stringify({ type: 'user', sessionId: id, message: { content: t } }) + '\n';
  writeFileSync(join(out, 'elsewhere.jsonl'), line(sid, 'TEXT OUTSIDE THE PROJECT FOLDERS')); symlinkSync(join(out, 'elsewhere.jsonl'), join(cp, `${sid}.jsonl`));
  writeFileSync(join(cp, `${real}.jsonl`), line(real, 'a real chat file'));
  const before = dump(q.db), r = tryIt(() => tools.bridge_read({ session_id: sid }));
  check('Q14 p4 a symlinked file in a project folder is no chat: findTranscript gives null and bridge_read does not show the file it points to - a real file there is found',
    lstatSync(join(cp, `${sid}.jsonl`)).isSymbolicLink() && findTranscript('claude', sid) === null && !/TEXT OUTSIDE/.test(r?.content?.[0]?.text || String(r)) && findTranscript('claude', real) === join(cp, `${real}.jsonl`)
    && dump(q.db) === before, String(r?.content?.[0]?.text ?? r).slice(0, 120));
  q.close();
}

// Q15 - review 7 (28/11, #1664): facts only, no answer path
{ // approval: the newest request's state as stored, from real rows - a chat's turn asks (requestApproval), decideApproval decides,
  // expireApprovals expires; time running out is expires_at moved behind now
  const q = fresh('r7apr');
  const mk = (label) => { const s = qchat(q, label), r = qturn(q, s, OWNER.at(-1)[1]);
    q.db.prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run(Date.now() + 6 * 3600_000, r.approval?.id); return { s, it: r.item, apr: r.approval }; };
  const P = mk('apr pending'), A = mk('apr approved'), X = mk('apr expired'), O = mk('apr overdue'), La = mk('apr lapsed'), N = mk('apr denied'), C = mk('apr carried');
  const decide = (x, decision) => tryIt(() => q.decideApproval({ id: x.apr.id, decision, actionSha: x.apr.action_sha, words: 'ja, gør det', decidedBy: 'test' }));
  const past = (x) => q.db.prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, x.apr.id);
  const decided = [decide(A, 'approve'), decide(La, 'approve'), decide(N, 'deny')].map(r => r?.status ?? String(r));
  const plain = qturn(q, qchat(q, 'apr none'), 'Skal jeg omdøbe mappen? Anbefaling: «omdøb»').item;   // a turn expires what is overdue: before any is
  past(X); q.expireApprovals();                                      // stored expired, by the bridge's own rule
  past(C); qturn(q, C.s, '🟢 Færdig: rapporten er skrevet.');         // the next turn expires it (replaceOlder) and carries its question
  past(O); past(La);                                                 // overdue, and nothing has expired them: stored pending and approved
  const status = (xs) => xs.map(x => q.approval(x.apr.id)?.status);
  const before = dump(q.db), L = pageOf({ limit: 500 }), after = dump(q.db);
  const of = (x) => L.qs.find(e => e.item_id === x.it.id)?.approval, cC = L.qs.find(e => e.session_id === C.s && e.item_id == null);
  check('Q15 setup: the requests are stored pending, approved, expired, pending past its expiry, approved past it and denied; the carried one is expired and its item closed by the next turn',
    same(decided, ['approved', 'approved', 'denied']) && same(status([P, A, X, O, La, N]), ['pending', 'approved', 'expired', 'pending', 'approved', 'denied'])
    && [O, La].every(x => q.approval(x.apr.id).expires_at < Date.now()) && q.approval(C.apr.id)?.status === 'expired' && q.item(C.it.id).status === 'closed', JSON.stringify([decided, status([P, A, X, O, La, N, C])]));
  check('Q15 approval is the newest request\'s state as stored - pending, approved, expired, denied - a pending one past expires_at reads expired and an approved one past it lapsed, and an item without one has null',
    same([P, A, X, O, La, N].map(of), ['pending', 'approved', 'expired', 'expired', 'lapsed', 'denied']) && L.qs.find(e => e.item_id === plain.id)?.approval === null,
    JSON.stringify(L.qs.map(e => [e.chat, e.item_id ?? e.item_ids, e.approval])));
  check('Q15 ...a carried entry\'s approval is the newest request among its carried items: expired', cC?.approval === 'expired' && same(cC?.item_ids, [C.it.id]), JSON.stringify(cC));
  check('Q15 reading it writes nothing: every row of every table is the same around the call with writes allowed, and the two overdue requests are still stored pending and approved',
    after === before && same(status([O, La]), ['pending', 'approved']), JSON.stringify(status([O, La])));
  // the positive control: the bridge's own expiry writes them, and the dump sees that
  q.expireApprovals();
  const L2 = pageOf({ limit: 500 });
  check('Q15 ...the positive control: expireApprovals writes both overdue requests expired, and the dump sees the write; the list then reads both as stored',
    same(status([O, La]), ['expired', 'expired']) && dump(q.db) !== before && same([O, La].map(x => L2.qs.find(e => e.item_id === x.it.id)?.approval), ['expired', 'expired']), JSON.stringify(status([O, La])));
  check('Q15 the approval state is in the fingerprint: once the lapsed request is stored expired, the list has another one', L.fp != null && L2.fp != null && L.fp !== L2.fp, `${L.fp} ${L2.fp}`);
  q.close();
}
// every list this file read, from Q4 to here
check('Q15 review 7: no entry of any list this file read has answer_with or why - each has session_id, registered, successor_session_id and approval - and every header leads with the four sentences and names no send or decide path and no bridge tool but bridge_read',
  SEEN.length > 40 && SEEN.every(p => (p.qs || []).every(e => !('answer_with' in e) && !('why' in e) && typeof e.session_id === 'string' && typeof e.registered === 'boolean'
    && 'successor_session_id' in e && 'approval' in e) && p.head.startsWith(HEAD_LEAD) && !SEND_OR_DECIDE.test(p.head) && (p.head.match(/\bbridge_\w+/g) || []).every(x => x === 'bridge_read')),
  `${SEEN.length} lists; ${JSON.stringify(SEEN.flatMap(p => (p.qs || []).filter(e => 'answer_with' in e || 'why' in e)).slice(0, 2))} ${SEEN.find(p => !p.head.startsWith(HEAD_LEAD) || SEND_OR_DECIDE.test(p.head))?.head?.slice(0, 160) ?? ''}`);

// Q11 - review 3: linear hints. questionsOf on 20,000 characters took 7.3 s (dashes: `\S*:prod`) and 6.6 s («1.1.1…»: the amount)
// before. Best of three - a quadratic pattern is slow every time, a busy Mac only some of the time; one try over ten times the bound
// is quadratic, no retry.
// The fuzz of every listed word (scratchpad probe053r3/fuzz.mjs) found the same shape in more places, 0.5-2.3 s each: a word's
// further letters over `-` or `'` before the whitespace a phrase needs, and the rest of a token after «prod».
const PERF_SHAPES = [['dashes', '-'], ['«1.1.1…»', '1.'], ['«-sendx» (send… near a mail)', '-sendx'], ['«-prod» (prod… migration)', '-prod'], ['«.prodx»', '.prodx'],
  ['«sms-» (a mail word before a space)', 'sms-'], ["«sms'» (the same over an apostrophe)", "sms'"], ['«-besked»', '-besked'], ['«-tryk» (tryk… send)', '-tryk'],
  ['«-linje» (linje… til ejeren)', '-linje'], ['«1prod-linje»', '1prod-linje'],
  // review 5 (scratchpad rev053e/p2.mjs): a digit after TWO separators started an amount inside the run - 0.65-1.3 s each before
  ['«1..»', '1..'], ['«1,,»', '1,,'], ['«1,.»', '1,.'],
  // review 6: the amount's new parts - «mio»/«mia» and its dot between whitespace, and the price's «,-»
  ['«1 mio »', '1 mio '], ['«1 mia. »', '1 mia. '], ['«1,-»', '1,-'], ['«1, -»', '1, -']];
const PERF_MS = 300, fill20 = (unit) => unit.repeat(Math.ceil(20_000 / unit.length)).slice(0, 20_000);
const bestMs = (t) => { let m = Infinity; for (let i = 0; i < 3 && m >= PERF_MS; i++) { const t0 = performance.now(); questionsOf(t); const ms = performance.now() - t0; m = Math.min(m, ms); if (ms > 10 * PERF_MS) break; } return m; };
for (const [name, unit] of PERF_SHAPES) { const ms = bestMs(fill20(unit)); check(`Q11 questionsOf on 20,000 characters of ${name} finishes under ${PERF_MS} ms (best of three)`, ms < PERF_MS, `${ms.toFixed(0)} ms`); }

console.log(fails.length ? `${fails.length} DUMPET` : 'ALT BESTAAET: bridge_questions + tidy');
done(fails.length ? 1 : 0);
