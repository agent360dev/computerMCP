// Computer MCP Remote - hints on a chat's open question, and what the chat itself recommends.
//
// Pure functions (no database, no files): bridge_questions (tools.js) lists the open questions to the owner with them. The flags
// are HINTS, never permission. A word list cannot say who may answer for the owner (0.5.3 review 2, 27/11: 45 of 56 natural table
// rows about owner matters - «Opgrader Railway til Pro», «Nulstil databasen», «Gå live» - had no word from the lists of the time),
// so this module gives no verdict: the owner's own rule says what an approved helper may answer, and an entry without a flag is
// not one a helper may answer by that fact.

/// The matters the owner's own rule keeps for themselves, as hints: payment, MitID and mail/SMS out of the house, a login with a
/// password, a key or a second factor, a physical press and production, a deletion, a line the permission guard refused, and an
/// approval request (the bridge lets only the owner's own apps decide one). Data, one list per flag: each entry is a word or
/// phrase, `*` = any further letters (MORE), a space = any whitespace; matched as whole words, in any case, on the normalised text
/// (plainForMatch). A RegExp is used as it is, inside the whole-word wrapper; ON_ITS_OWN(re) is matched on its own, outside it.
/// Wide on the safe side: a word that only MAY mean one of these counts.
/// Narrowed where the house's own words mean something else - measured on the live queue 27/11 (163 open items that ask the owner):
/// «afsender» (a message's sender), «subscription» (an MCP event subscription), «adgangskodeprogram» (a password manager as a
/// topic), «København» (so no «køb*»), «bridge_send» (an identifier, see plainForMatch), «svar»/«reply» only near a message or a
/// recipient (bare «svar»/«svaret»/«svarer» stood in 55-76 of the 163), «kode»/«code» only as a code from a phone or to read out
/// or enter («kode»/«koden»/«code» - mostly source code - in 88), «live» only as «gå live»/«go live» (43, mostly «live-test»),
/// and «Blokeret:» / «Blocked:» - the closing anchor's own label (42) - is no refusal.
/// Review 3 (28/11): the wrapper tries every alternative at every position of the text, so an alternative whose run can start
/// anywhere scans to the end of the text again at each one - `\S*:prod` took 7.3 s on 20,000 dashes. Such a pattern is matched
/// on its own (its own regex says where a word ends), or starts only where its run starts (the amount, `\d(?<!\d[.,]*\d)`). The same
/// shape, measured with a fuzz of every word in these lists on 20,000 characters (scratchpad probe053r3/fuzz.mjs, worst 2.3 s): a
/// word's further letters ran over `-` and `'`, and every `-` inside one long token («-sendx-sendx…») was a new start that ran to
/// the token's end again before the whitespace a phrase needs - so further letters (MORE) are at most four parts joined by `-`
/// (or `'`), and the rest of a token after «prod» at most 80 characters. Each start now reads a bounded stretch.
const MORE = '[\\p{L}\\p{N}]*(?:-[\\p{L}\\p{N}]+){0,3}', MORE_QUOTED = '[\\p{L}\\p{N}]*(?:[\'’-][\\p{L}\\p{N}]+){0,3}';
const ON_ITS_OWN = (re) => { if (/[gy]/.test(re.flags)) throw new Error('ON_ITS_OWN: a stateful (g/y) pattern'); return { own: re }; };
const SENT = `(?:send${MORE}|sent|svar|svare|svarer|svarede|besvar${MORE}|reply|replies|replied|replying)`;
const MAILED = `(?:mail|e-mail|email|sms|besked|tilbud|whatsapp|message|offer|invitation|kunde|leverandør|customer|supplier|modtager|recipient|revisor|accountant)${MORE_QUOTED}`;
export const HINT_WORDS = {
  payment: ['betal*', 'tilbagebetal*', 'køb', 'købe', 'køber', 'købes', 'købt', 'købte', 'købet', 'indkøb*', 'bestil*', 'overfør*', 'faktura*', 'betalingskort*',
    'kreditkort*', 'kortbetaling*', 'abonnement*', 'pay', 'paid', 'paying', 'payment*', 'purchase*', 'buy', 'buying', 'checkout', 'invoice*', 'refund*',
    'transfer*', 'credit card*', 'debit card*', 'card payment*', 'opgrad*', 'upgrade*', 'forny*', 'renew*', 'order', 'orders', 'ordered', 'ordering',
    'subscribe', 'subscribes', 'subscribed', 'subscribing', 'dollar*', 'credits', 'kredit', 'kreditter', 'kreditterne',
    // an amount of money: «89 kr.», «4.000 kroner», «500 DKK», «$20», «kr. 500». Review 3: it starts only where a run of digits
    // starts - tried inside the run of «1.1.1…» it scanned the run again at every digit (6.6 s on 20,000 characters). Review 4: a
    // run starts after anything but a digit or a digit and its separator - so «.50 kr.», «,50 kr.» and «…99 kr.» are amounts (the
    // first try, «not after a digit, a dot or a comma», missed them), and inside «1.1.1…» no digit starts one. Review 5: after a
    // digit and TWO separators («1..1..», «1,,», «1,.») a digit still started one, so the run was scanned again from each - now a
    // run starts at its first digit only: no digit before it, over any number of dots and commas. The look back runs only at a
    // digit and over the separators right before it, so each start reads a bounded stretch and each run is read once. («…99 kr.»
    // is «...99 kr.» after NFKC: «not after a dot or a comma, then at most one» would miss it.) Review 6: also «1,5 mio. kr.» and
    // «50 mia. kr» (one «mio»/«mia», its dot and spaces, between the run and the unit), «4.000,-» (the price's «,-» right after the
    // run) and «50 øre» - the same start, so each run is still read once (Q11)
    /\d(?<!\d[.,]*\d)[\d.,]*(?:,-|\s*(?:(?:mio|mia)\.?\s*)?(?:kr\.?|krone|kroner|dkk|eur|euro|usd|€|\$|øre))/, /(?:kr\.?|dkk|eur|usd|€|\$)\s*\d[\p{L}\p{N}.,]*/],
  mitid: ['mitid', 'mit id', 'mit-id', 'nemid', 'nemlog*', 'underskri*', 'signature*'],
  // «send» alone; something SENT - or answered - within four words of a mail, an SMS, a message, an offer or a recipient, in either
  // order; a draft (the house's mails wait as drafts in Outlook); a post; and «email» as a verb
  mail_out: [new RegExp(`${SENT}(?:\\s+\\S+){0,4}\\s+${MAILED}`), new RegExp(`${MAILED}(?:\\s+\\S+){0,4}\\s+${SENT}`),
    'send', 'sende', 'sendes', 'sender', 'sendt', 'sendte', 'sending', 'sent', 'videresend*', 'forward', 'forwarded', 'forwarding', 'kladde*', 'draft*',
    'outlook', 'post', 'poste', 'postes', 'postet', 'posted', 'posting', 'opslag*', 'linkedin',
    'maile', 'mailet', 'mailede', 'emailing', 'emailed', 'e-mailing', 'e-mailed', /(?:i|we|to|and|then|jeg|vi)\s+e-?mail/,
    /e-?mail\s+(?:him|her|them|you|it|us|me|everyone|all|the|this|that|a|an|my|our|your)/, 'send* kladde*', 'send* the draft*', 'send* udkast*', 'tryk* send',
    'press send', 'hit send', 'afsend', 'afsende', 'afsendes', 'afsendt*', 'afsendelse*', 'udgående', 'outgoing', 'ud af huset', 'out of the house',
    'nyhedsbrev*', 'newsletter*', 'masseudsendelse*', 'til kunden', 'til kunderne', 'til modtager*', 'to the customer*', 'to the client*',
    'to the recipient*'],
  login: ['adgangskode', 'adgangskoden', 'adgangskoder', 'adgangskoderne', 'password*', 'kodeord*', 'login*', 'sms-kode*', 'engangskode*',
    'verifikationskode*', 'bekræftelseskode*', 'verification code*', 'one-time code*', 'otp', 'totp', '2fa', 'mfa', 'to-faktor*', 'tofaktor*', 'two-factor',
    'passkey*', 'log ind', 'logge ind', 'logger ind', 'log på', 'logge på', 'logger på', 'log in', 'sign in', 'authorize', 'authorise', 'keychain',
    'nøglering*', 'sudo', 'token*', 'nøgle*', 'api key*', 'api-key*', 'apikey*', 'qr',
    // a code from a phone, an app or a mail, and one to read out or enter - not source code
    /(?:kode|koden|koder|code|codes)(?:\s+\S+){0,3}\s+(?:telefon\p{L}*|mobil\p{L}*|phone\p{L}*|sms\p{L}*|authenticator\p{L}*|app|appen|e-?mail\p{L}*)/,
    /(?:læs|read)\p{L}*\s+(?:\S+\s+)?(?:koden|code)\s+(?:op|out|aloud)/, /(?:indtast|tast|enter|type)\p{L}*\s+(?:\S+\s+)?(?:koden|kode|code)/],
  // a physical press, and production. «prod» alone is in almost every status report, so it counts where something goes there
  // (a push or a release within six words of it - a table row's cells read as one line -, «på prod», a `<ref>:prod` or
  // `origin/prod` push target, a migration within four words)
  press: ['trykvindue*', 'touch id', 'touch-id', 'touchid', 'tryk', 'trykke', 'trykker', 'dit tryk', 'dine tryk', 'press', 'klik*', 'click*', 'tillad',
    'tillade', 'allow', 'din terminal', 'i terminalen', 'your terminal', 'hotspot*', 'til prod', 'til produktion', 'til production', 'to prod',
    'to production', 'på prod', 'on prod', 'prod-skub*', 'prodskub*', 'prod push*', 'prod-push*', 'prod-linje*', 'prodlinje*', 'prod-db*',
    'prod-database*', 'prod-variab*', 'ota', 'publish*', 'udgiv*', 'merge', ON_ITS_OWN(/:prod(?:uction)?(?![\p{L}\p{N}_])/iu), 'deploy*', 'ship', 'ships', 'shipped', 'shipping',
    'launch', 'launches', 'launched', 'launching', 'indsend*', 'submit*', 'testflight', 'app store', 'appstore', 'produktion*',
    /(?:gå|går|gik|gået|go|goes|going|went|gone)\s+live/, /(?:genstart|restart|reboot)\p{L}*(?:\s+\S+){0,2}\s+(?:mac|computer\p{L}*|maskine\p{L}*)/, 'reboot*',
    /(?:skub|push|deploy|udrul|release)\p{L}*(?:\s+\S+){0,6}\s+(?:\S*\/)?(?:prod|production|produktion|main)/,
    /(?:prod|production|produktion)(?:\s+\S+){0,6}\s+(?:skub|push|deploy|udrul|release)\p{L}*/,
    /migration\p{L}*(?:\s+\S+){0,4}\s+(?:prod|production|produktion)/, /(?:prod|production|produktion)\S{0,80}(?:\s+\S+){0,4}\s+migration\p{L}*/],
  // «slet ikke / slet ingen / slet intet», then a space or the end, is Danish for «not at all»: no deletion. Every other «slet…»
  // is one: slet, slette, sletning, «slet ikke-brugte grene», «slet ikke længere brugte kopier».
  deletion: [/slet(?:[\p{L}\p{N}-]+|(?!\s+(?:ikke|ingen|intet)(?:$|\s+(?!længere(?![\p{L}\p{N}_])))))/, 'delete*', 'deletion*', 'remove*', 'fjern*', 'purge*',
    'wipe*', /rm\s+\S+/, 'drop', 'reset*', 'truncate', 'trash', 'ryd', 'rydde*', 'ryddet', 'oprydning*', 'tøm*', 'papirkurv*', 'nulstil*', 'overskriv*',
    'overwrite*', 'force*', 'prune*', 'clean up', 'clean-up', 'cleanup', 'discard*', 'afinstaller*', 'uninstall*'],
  refused: ['tilladelsesvagt*', 'vagten afvis*', 'afvist*', 'denied', 'refused', 'klassifikator*', 'classifier', 'permission guard', 'linje* til ejeren',
    'linje* til dig', 'line for the owner', 'line for you', 'kør* linje*', 'run the line', 'din linje', 'dine linjer', 'your line*', 'nægte*',
    /(?:blokere\p{L}*|blocked)(?!\s*:)/],
  approval: ['cmcp-approval'],
};

const LETTER = '[\\p{L}\\p{N}_]';
const source = (w) => (w instanceof RegExp ? w.source : w.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, MORE).replace(/ /g, '\\s+'));
const isOwn = (w) => !!w && !(w instanceof RegExp) && w.own instanceof RegExp;
const whole = (list) => {
  const words = list.filter(w => !isOwn(w)), own = list.filter(isOwn).map(w => w.own);
  const re = words.length ? new RegExp(`(?<!${LETTER})(?:${words.map(source).join('|')})(?!${LETTER})`, 'iu') : null;
  return { test: (t) => (re ? re.test(t) : false) || own.some(r => r.test(t)) };
};
const RULES = Object.entries(HINT_WORDS).filter(([, list]) => list.length).map(([why, list]) => [why, whole(list)]);   // an empty list would match everywhere
// «the line for <the owner's name>» - the name is config.json ownerName, passed in by the caller (this module reads no files)
const named = new Map();
const byName = (n) => { if (!named.has(n)) named.set(n, whole([`linje* til ${n.replace(/\*/g, '')}`, `line for ${n.replace(/\*/g, '')}`])); return named.get(n); };
// Review 2, F1 (27/11): the text is normalised before it is matched, so a word written another way is the same word - NFKC
// («ＳＬＥＴ», «49 ＫＲ»), no invisible format characters (a zero-width space or a soft hyphen inside «slet»), and HTML entities
// decoded, named and numeric («&#115;let», «&amp;»; until nothing changes, at most four times: «&amp;#115;»).
const ENTITY_NAMES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', shy: '\u00ad', zwj: '\u200d', zwnj: '\u200c', lrm: '\u200e', rlm: '\u200f',
  laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', bdquo: '„', lsquo: '‘', rsquo: '’', sbquo: '‚', ndash: '–', mdash: '—', hyphen: '‐', dash: '‐', minus: '−',
  hellip: '…', euro: '€', pound: '£', dollar: '$', cent: '¢', ast: '*', midast: '*', lowbar: '_', UnderBar: '_', grave: '`', colon: ':', semi: ';',
  period: '.', comma: ',', excl: '!', quest: '?', num: '#', percnt: '%', commat: '@', lpar: '(', rpar: ')', lsqb: '[', rsqb: ']', lbrack: '[', rbrack: ']',
  lcub: '{', rcub: '}', lbrace: '{', rbrace: '}', verbar: '|', vert: '|', VerticalLine: '|', sol: '/', bsol: '\\', plus: '+', equals: '=', Tab: '\t',
  NewLine: '\n', AElig: 'Æ', aelig: 'æ', Oslash: 'Ø', oslash: 'ø', Aring: 'Å', aring: 'å', Auml: 'Ä', auml: 'ä', Ouml: 'Ö', ouml: 'ö', Uuml: 'Ü', uuml: 'ü',
  szlig: 'ß', Eacute: 'É', eacute: 'é', Egrave: 'È', egrave: 'è', Aacute: 'Á', aacute: 'á', Oacute: 'Ó', oacute: 'ó', Iacute: 'Í', iacute: 'í', Uacute: 'Ú', uacute: 'ú' };
const ENTITY = /&(?:#(\d{1,8});?|#[xX]([0-9a-fA-F]{1,7});?|([A-Za-z][A-Za-z0-9]{1,31});)/g;
const point = (n) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\ufffd');
const decoded = (s) => {
  for (let i = 0; i < 4; i++) {
    const d = s.replace(ENTITY, (m, dec, hex, name) => (dec ? point(Number(dec)) : hex ? point(parseInt(hex, 16)) : ENTITY_NAMES[name] ?? m));
    if (d === s) break;
    s = d;
  }
  return s;
};
export const normalised = (t) => decoded(String(t ?? '').normalize('NFKC')).normalize('NFKC').replace(/\p{Cf}/gu, '');
// Formatting is no part of a word: an HTML tag, bold and italics (`*` and `_` at a word's edge - `_` inside an identifier such as
// bridge_send stays), strikethrough (`~`), code marks and quote marks. «Tryk **Send**», «tryk _send_», «tryk<br>send»,
// «*send* *mailen*» and «tryk send» are the same request.
const plainForMatch = (t) => normalised(t).replace(/<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/gi, ' ').replace(/[*~]/g, '')
  .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, ' ').replace(/[`«»"“”„]/g, ' ');

/// Every hint in this text, sorted, each once: keys of HINT_WORDS, 'refused' for the line to the owner by name, ['unclear'] for
/// no text at all - [] when none. A hint is never permission: [] does not make a question one a helper may answer.
export function flagsOf(text, ownerName = null) {
  const t = typeof text === 'string' ? plainForMatch(text) : '';
  if (!t.trim()) return ['unclear'];
  const out = new Set(RULES.filter(([, re]) => re.test(t)).map(([why]) => why));
  if (typeof ownerName === 'string' && ownerName.trim() && byName(ownerName.trim()).test(t)) out.add('refused');
  return [...out].sort();
}

// The house's closing anchor: a table whose «Dit valg» column holds what the owner answers
const CHOICE_COL = /^(?:dit valg|dit svar|your choice|your answer)$/i;
const QUOTED = /«([^«»\n]+)»|"([^"\n]+)"|“([^“”\n]+)”/g;
const MARKED = /\((?:recommended|anbefalet|anbefales)\)/i;
const FENCE = /^\s*(```|~~~)(?!.*\1)/;
const ANSWER_MAX = 80;
const NEGATED = /(?<![\p{L}\p{N}])(?:ikke|aldrig|not|never|don['’]t)(?![\p{L}\p{N}])/iu;
const plain = (s) => String(s).replace(/\*\*|__/g, '').replace(/\s+/g, ' ').trim();
const cut = (s) => { const a = Array.from(s); return a.length > 300 ? `${a.slice(0, 299).join('')}…` : s; };
// a `|` inside a code span (`a|b`) or after a backslash is text, not a column
const cells = (line) => line.trim().replace(/`[^`]*`/g, (c) => c.replace(/\|/g, '\u0000')).replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/)
  .map(c => c.replace(/\u0000/g, '|').trim());
const isRow = (l) => /^\s*\|/.test(l || '');
const isRule = (l) => isRow(l) && /--/.test(l) && /^[\s|:-]+$/.test(l);
/// What the chat recommends (the cell or line, shortened) and its answer word: the ONE quoted string in it, at most 80 characters.
/// Two quoted strings («nej» eller «ja», «Vilkår»-siden … «ok») name no single word, so the answer word is null - never the first.
/// A quoted word after a «not» (svar ikke «ja», før …) is what NOT to answer: null too.
const found = (s) => {
  const q = [...s.matchAll(QUOTED)], a = q.length === 1 && !NEGATED.test(s.slice(0, q[0].index)) ? plain(q[0][1] ?? q[0][2] ?? q[0][3]) : '';
  return { recommendation: cut(plain(s)), answer_word: a && Array.from(a).length <= ANSWER_MAX ? a : null };
};
const chosen = (c) => !!plain(c || '') && !/^[-–—]$/.test(plain(c));
/// Every choice table of a message - a table with a «Dit valg» / «Your choice» column, outside ``` code fences (a table inside
/// one is an example, not a question) - as that column and its data rows' cells; and `outside`: the lines in none of them.
function choiceTables(text) {
  const lines = String(text ?? '').split('\n'), tables = [], outside = [];
  let open = false;
  const fenced = lines.map(l => { const mark = FENCE.test(l), was = open; if (mark) open = !open; return was || mark; });
  for (let i = 0; i < lines.length; i++) {
    const col = !fenced[i] && !fenced[i + 1] && isRow(lines[i]) && isRule(lines[i + 1]) ? cells(lines[i]).findIndex(c => CHOICE_COL.test(plain(c))) : -1;
    if (col < 0) { outside.push(lines[i]); continue; }
    const rows = [];
    for (i += 2; i < lines.length && !fenced[i] && isRow(lines[i]) && !isRule(lines[i]); i++) rows.push(cells(lines[i]));
    i--;
    tables.push({ col, rows });
  }
  return { tables, outside: outside.join('\n') };
}

/// The chat's own recommendation and the exact answer word it asks for - never guessed. In this order: (a) the closing anchor's
/// table (the last one with a «Dit valg» / «Your choice» column): its first row's cell; (b) the last line that starts
/// «Anbefaling:», «Min anbefaling» or «Recommendation:»; (c) the first option marked «(Recommended)» or «(anbefalet)». The answer
/// word is the one «…» or "…" in it - null when the chat quoted none, or more than one.
export function recommendationOf(text) {
  const lines = String(text ?? '').split('\n'), tab = choiceTables(text).tables.at(-1), first = tab?.rows[0]?.[tab.col];
  if (chosen(first)) return found(first);   // no choice in the first row: the other sources may still say it
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^(?:[-*>]\s+)?(?:(?:anbefaling|recommendation)\s*:|(?:min anbefaling|my recommendation)(?:\s+(?:er|is))?\s*:?)\s*(.+)$/i.exec(plain(lines[i]));
    if (m && m[1].trim()) return found(m[1]);
  }
  const line = lines.find(l => MARKED.test(l));
  if (line) {
    const part = isRow(line) ? cells(line).find(c => MARKED.test(c)) : line.replace(/^\s*(?:[-*>]|\d+[.)]|[A-Za-z][.)])\s+/, '');
    return found(part.replace(MARKED, ''));
  }
  return { recommendation: null, answer_word: null, why: 'no recommendation found' };
}

/// Every row of every choice table, in the message's order: { task (its first cell), text (all its cells as one line, so a
/// phrase split over two cells - «Send | mailen» - still reads as one), recommendation, answer_word (its «Dit valg» cell and the one
/// «…» in it) } - [] when the message has no such table.
export function choiceRows(text) {
  return choiceTables(text).tables.flatMap(tab => tab.rows.map(r => ({ task: cut(plain(r[0] || '')), text: r.map(plain).filter(Boolean).join(' '),   // an empty row stays empty: unclear
    ...(chosen(r[tab.col]) ? found(r[tab.col]) : { recommendation: null, answer_word: null }) })));
}
const APPROVAL = whole(HINT_WORDS.approval);
// Review 2, F2 (27/11): Bridge#enqueue keeps only the first 12,000 and the last 8,000 characters of a message over 20,000 and puts
// this marker between them - a word in the middle was never stored, so no list can find it
const CLIPPED = /\[\.\.\. \d+ characters not kept \.\.\.\]/;
const merged = (...lists) => [...new Set(lists.flat())].sort();
/// The questions one message puts to the owner (decided 27/11): with choice tables, one per row - its task, its choice and answer
/// word; without one, the whole message once. `flags`: every hint for the entry, sorted, each once - [] when none. Hints only:
/// who may answer is the owner's own rule, and an entry without a flag is not one a helper may answer by that fact.
///   - the hints in the entry's own text (flagsOf: a row's cells read as one line; an empty row is 'unclear');
///   - 'approval': the message asks for approval of an action (only the owner's apps decide one) - on every row;
///   - '<flag>_outside': a hint in the text outside the tables - a lead line, a heading, a question after the table;
///   - 'clipped': the middle of the message was not kept (CLIPPED);
///   - 'unclear': no answer word, so there is nothing exact to answer with.
export function questionsOf(text, ownerName = null) {
  const s = String(text ?? ''), rows = choiceRows(s);
  const item = [...(APPROVAL.test(plainForMatch(s)) ? ['approval'] : []), ...(CLIPPED.test(s) ? ['clipped'] : [])], unsure = (word) => (word ? [] : ['unclear']);
  if (!rows.length) { const r = recommendationOf(s); return [{ task: null, flags: merged(flagsOf(s, ownerName), item, unsure(r.answer_word)), recommendation: r.recommendation, answer_word: r.answer_word }]; }
  const outside = choiceTables(s).outside, out = outside.trim() ? flagsOf(outside, ownerName).filter(f => f !== 'unclear' && f !== 'approval').map(f => `${f}_outside`) : [];
  return rows.map(r => ({ task: r.task, flags: merged(flagsOf(r.text, ownerName), item, out, unsure(r.answer_word)), recommendation: r.recommendation, answer_word: r.answer_word }));
}
