// B7 (gl-47 19/11): the panel's half of «delete a whiteboard for ever» - only here, only with Touch ID. Measured:
//   K   the key: SecRandomCopyBytes 32 bytes -> 64 lowercase hex, a new one each time (PurgeLogic.swift, compiled alone:
//       Foundation + Security, no AppKit)
//   R/F the requests: GET /api/purge/trash and POST /api/purge/<id> with «Authorization: Bearer <key>», the body
//       { confirm: <the name from the list> } byte for byte - and the POST exists only after Touch ID's yes (PurgeFlow)
//   A   every answer read honestly in Danish: 200 / 400 «navnet passer ikke» / 403 / 404 / 409 «ligger ikke i papirkurven» /
//       net down / an answer that never came (calibrated to the service's table, tavle-chatten 7a7e35c)
//   C   the chain with the panel's OWN Whiteboard.swift + Panel.swift + PurgeStore, no window: start() writes a fresh key as
//       the first line on the board's stdin with --purge-key-stdin and closes it; «Papirkurv…» lists with it over
//       127.0.0.1; Touch ID no -> no POST; yes -> one POST with confirm = the name; Restart -> a NEW key; stop -> none;
//       the key in no file the panel or the board writes, and not in the board's argv or env
//   S   the source: one place builds the POST, reachable only from authenticate's yes; the key never goes to
//       print/NSLog/os_log/Logger/UserDefaults/a file/an environment/a notice; build.sh defines no harness flag
// A mutation run points CMCP_PANEL_SOURCES at a copy of remote-panel/Sources.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, realpathSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';

process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the panel's Danish texts (English: test/i18n-panel.mjs)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'ppg-')));
const fails = [], unmeasured = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/[0-9a-f]{64}/g, '<fixture-key>').slice(0, 300) : ''}`); if (!c) fails.push(l); };
// Each compiler/harness owns a process group. Whiteboard.swift starts its board in a separate session.
// Async children let SIGTERM/SIGHUP clean up immediately, even during compilation or a blocked fixture.
const children = new Set();
const killGroup = (pid) => { try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ } };
const cleanup = () => {
  for (const pid of children) killGroup(pid);
  children.clear();
  // Match this run's exact fixture script, including a board killed before it wrote its start record.
  const fixtureScript = join(BASE, 'fake', 'main.js');
  try {
    for (const line of execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n')) {
      const match = line.match(/^\s*(\d+)\s+(.+)$/);
      if (match && match[2].includes(fixtureScript)) killGroup(Number(match[1]));
    }
  } catch { /* process inspection may be restricted; start records cover fixtures that ran */ }
  for (const folder of ['fake-out', 'fake-out2']) {
    const dir = join(BASE, folder);
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter(f => /^start-\d+\.json$/.test(f))) {
      try { killGroup(JSON.parse(readFileSync(join(dir, file), 'utf8')).pid); } catch { /* gone */ }
    }
  }
  rmSync(BASE, { recursive: true, force: true });
};
for (const [signal, status] of [['SIGTERM', 143], ['SIGHUP', 129], ['SIGINT', 130]]) {
  process.on(signal, () => { cleanup(); process.exit(status); });
}
const runChild = (command, args, options = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { env: options.env || process.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  if (child.pid) children.add(child.pid);
  child.stdout.on('data', data => { stdout += data; });
  child.stderr.on('data', data => { stderr += data; });
  const timer = setTimeout(() => killGroup(child.pid), options.timeout || 30_000);
  child.on('error', reject);
  child.on('close', (status, signal) => {
    clearTimeout(timer); killGroup(child.pid); children.delete(child.pid);
    resolve({ status, signal, stdout, stderr });
  });
});
const arch = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`;
const swiftc = async (out, files, extra = []) => {
  const result = await runChild('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', arch,
  '-module-cache-path', process.env.CMCP_PURGE_SWIFT_CACHE || join(BASE, 'swift-cache'), ...extra, '-o', out, ...files], { timeout: 600_000 });
  if (result.status !== 0) throw new Error(`swiftc exit ${result.status}: ${result.stderr}`);
};
const KEYRE = /^[0-9a-f]{64}$/;
const NAME = 'ejerens "plan" · ny 19.11 22.10 / æøå  ';   // spaces, quotes, a slash, ø and two trailing spaces - sent as they are

try {
  // ================= K, R, F, A: PurgeLogic.swift alone =================
  const H = join(BASE, 'purge-logic');
  await swiftc(H, [join(SRC, 'PurgeLogic.swift'), join(SRC, 'I18n.swift'), join(ROOT, 'test', 'remote-panel-purge-harness.swift')]);
  const logic = await runChild(H, []);
  if (logic.status !== 0) throw new Error(`logic harness exit ${logic.status}: ${logic.stderr}`);
  const R = JSON.parse(logic.stdout.trim().split('\n').pop());
  check('K1 1000 keys: every one 64 lowercase hex, all 1000 different', R.keys.n === 1000 && R.keys.allValid && R.keys.unique === 1000 && JSON.stringify(R.keys.lengths) === '[64]' && R.keys.sample.every(k => KEYRE.test(k)), JSON.stringify(R.keys));
  check('K2 a key is exactly 64 lowercase hex: not upper case, not 63, not g, not a space', JSON.stringify(R.isPurgeKey) === '[true,false,false,false,false]', JSON.stringify(R.isPurgeKey));
  check('K2 a board id is b_ + 12 lowercase hex and nothing else (never a path)', JSON.stringify(R.isBoardId) === '[true,false,false,false,false,false]', JSON.stringify(R.isBoardId));
  check('R0 purge session refuses all redirects before sending the key', R.redirectsRefused === 15, R.redirectsRefused);
  const key = R.keys.sample[0];
  const T = R.trashRequest;
  check('R1 the list: GET http://127.0.0.1:<port>/api/purge/trash with «Authorization: Bearer <key>», no body',
    T.method === 'GET' && T.url === 'http://127.0.0.1:47322/api/purge/trash' && T.headers.Authorization === `Bearer ${key}` && T.body === null, JSON.stringify(T));
  check('R1 ...no request without a port or with something that is not a key', R.trashRequestBad.every(x => x === null));
  const LR = R.logRequest, LA = R.logAnswers;
  check('L1 log requires a valid purge key and sends it as Bearer', R.logBadKeys.every(x => x === null) && LR.headers.Authorization === `Bearer ${key}`);
  check('L2 log uses only localURL and valid port boundaries', LR.url === 'http://127.0.0.1:47322/api/purge/log'
    && R.logBadPorts.every(x => x === null) && R.logPortEdges.map(r => r.url).join(',') === 'http://127.0.0.1:1/api/purge/log,http://127.0.0.1:65535/api/purge/log');
  check('L3 log is GET without a body', LR.method === 'GET' && LR.body === null);
  check('L4 log decodes names, metadata and milliseconds as dates', LA.complete.view === 'entries'
    && JSON.stringify(LA.complete.entries[0]) === JSON.stringify({ approval: null, approverLine: 'Godkender ikke registreret', confirmedBy: 'Bekræftet navn  ', createdAt: 1600000000.456,
      id: 'b_0123456789ab', name: 'Slettet · æøå', purgedAt: 1700000000.123, revision: 7 }), JSON.stringify(LA.complete));
  check('L5 log tolerates missing and null optional fields', ['minimal', 'nulls'].every(k => LA[k].view === 'entries'
    && LA[k].entries.length === 1 && LA[k].entries[0].createdAt === null && LA[k].entries[0].revision === null));
  check('L6 log shows the newest 20 in descending time order', LA.many.view === 'entries' && LA.many.entries.length === 20
    && LA.many.entries.every((e, i) => e.name === `Tavle ${24 - i}`));
  check('L7 empty log has its own empty state and exact text', LA.empty.view === 'empty' && LA.empty.text === 'Intet er slettet for altid endnu.');
  check('L8 malformed log or row is an error, never empty or partial', R.logMalformed.every(v => v.view === 'failed'
    && v.text === 'Sletteloggen kunne ikke læses: Tavle-tjenesten sendte et ugyldigt svar.'));
  check('L9 HTTP 404 is unsupported, not empty or an ordinary error', LA['404'].view === 'unsupported' && LA['404'].text === 'Kræver en nyere tavle-udgave.');
  check('L10 HTTP and transport failures are errors with a reason, never empty', ['401', '403', '500', '503', 'notReached', 'lost']
    .every(k => LA[k].view === 'failed' && LA[k].text.startsWith('Sletteloggen kunne ikke læses: '))
    && /403.*(Genstart|Restart)/.test(LA['403'].text) && /HTTP 500/.test(LA['500'].text)
    && /svarer ikke/.test(LA.notReached.text) && /afbrudt/.test(LA.lost.text));
  const N = R.flowNo;
  check('F1 no POST before the confirmation, nor in it before «Slet permanent med Touch ID»', N.noTouch === null && N.early === null, JSON.stringify(N.trace));
  check('F1 «Slet permanent med Touch ID» asks Touch ID once; a second press asks nothing', N.confirmed1 === 'b_0123456789ab' && N.confirmed2 === null);
  check('F1 Touch ID says no: no POST, «Ikke godkendt med Touch ID - intet er slettet.», and a late yes after it sends nothing',
    N.no === null && N.afterNo === null && N.trace[4]?.step === 'failed' && N.trace[4]?.text === 'Ikke godkendt med Touch ID - intet er slettet.', JSON.stringify(N.trace[4]));
  const Y = R.flowYes;
  let sent = null; try { sent = JSON.parse(Y.post?.body); } catch { /* not json */ }
  check('F2 Touch ID says yes: ONE POST to /api/purge/<id>, Bearer <key>, Content-Type application/json',
    Y.post?.method === 'POST' && Y.post.url === 'http://127.0.0.1:47322/api/purge/b_0123456789ab' && Y.post.headers.Authorization === `Bearer ${key}`
    && Y.post.headers['Content-Type'] === 'application/json' && Y.step.step === 'sending' && Y.again === null, JSON.stringify(Y).slice(0, 300));
  check('F2 the body is exactly { "confirm": <the name from the list>, "approval": {…} } - quotes, slash, ø and trailing spaces untouched',
    sent && Object.keys(sent).sort().join() === 'approval,confirm' && sent.confirm === NAME && Y.name === NAME, JSON.stringify(sent));
  // punkt 46 (24/11): who approved travels with every permanent deletion; the board refuses one without it
  // the board's own rule for `by` (whiteboard/server/store.js APPROVAL_BY, tavle 5af1c00): what the panel sends must pass it
  const BOARD_BY = /^[\p{L}][\p{L} .'’-]{0,39}$/u;
  const ap = sent?.approval || {}; let sent2 = null; try { sent2 = JSON.parse(R.secondPost?.body); } catch { /* */ }
  check('F2b the approval names who (owner name or «owner»), role «owner», channel «panel-touchid», a fresh request id and the time of the yes',
    Object.keys(ap).sort().join() === 'at,by,channel,ref,role' && BOARD_BY.test(ap.by) && ap.role === 'owner' && ap.channel === 'panel-touchid'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(ap.ref) && Math.abs(Date.parse(ap.at) - Date.now()) < 10 * 60_000
    && sent2?.approval?.ref && sent2.approval.ref !== ap.ref, JSON.stringify({ ap, ref2: sent2?.approval?.ref }));
  const AM = R.approvalMake || {};
  check('F2c the approver follows the board\'s rule exactly: a valid name is kept (composed), anything the board would refuse becomes «owner»; the time is ISO with milliseconds',
    AM.named?.by === 'Søren Holm' && AM.faked?.by === 'owner' && AM.none?.by === 'owner' && AM.named?.at === '2026-11-24T06:00:00.000Z'
    // review 24/11 - the board's rule exactly: a decomposed name is sent composed (NFC); a name that still needs a combining
    // mark, a digit, a no-break space or a 41st code point becomes «owner»; and every name that is kept passes the board's regex
    && AM.nfd?.by === 'Jos\u00e9 \u00c5se' && AM.needsMark?.by === 'owner' && AM.len40?.by === 'a'.repeat(40) && AM.len41?.by === 'owner'
    && AM.digit?.by === 'owner' && AM.nbsp?.by === 'owner' && Object.values(AM).every(a => BOARD_BY.test(a.by)), JSON.stringify(AM));
  const LAp = R.logAnswers?.withApproval?.entries?.[0], LCp = R.logAnswers?.complete?.entries?.[0];
  check('F2d the log shows who approved («Godkendt af … · Touch ID i panelet · anmodning <8>»), and an entry from before says the approver is not registered',
    LAp?.approval?.by === 'Søren Holm' && LAp?.approverLine === 'Godkendt af Søren Holm · Touch ID i panelet · anmodning 0123abcd'
    && LCp?.approval === null && LCp?.approverLine === 'Godkender ikke registreret', JSON.stringify({ LAp, LCp }));
  check('F3 no key: no POST and the honest «ingen sletnøgle … Tryk Restart»', R.flowNoKey.post === null && R.flowNoKey.step.step === 'failed' && /ingen sletnøgle/.test(R.flowNoKey.step.text) && /«Genstart»|Restart/.test(R.flowNoKey.step.text));
  check('F3 an id that is not b_ + 12 hex never becomes a path: no POST', R.flowBadId.post === null && R.flowBadId.step.step === 'failed');
  check('F3 while Touch ID is open another «Slet permanent…» changes nothing; «Annuller» goes back to the list', R.askWhileBusy.step === 'waitingTouchID' && R.askWhileBusy.board === 'b_0123456789ab' && R.cancel.step === 'list');
  const BI = R.binding, BY = R.bindingYes;
  check('B1 an answer counts only for the board its prompt named: while B waits, a YES given for A sends nothing and B still waits (review B1)',
    BI.yesForA === null && BI.afterYesA.step === 'waitingTouchID' && BI.afterYesA.board === 'b_aaaaaaaaaaaa', JSON.stringify(BI));
  check('B1 ...a NO given for A does not touch B either; B\'s own NO ends it', BI.noForA === null && BI.afterNoA.step === 'waitingTouchID' && BI.afterNoA.board === 'b_aaaaaaaaaaaa'
    && BI.noForB === null && BI.afterNoB.step === 'failed', JSON.stringify(BI));
  let byBody = null; try { byBody = JSON.parse(BY.post?.body); } catch { /* */ }
  check('B1 ...B\'s own YES deletes B and only B', BY.post?.url === 'http://127.0.0.1:47322/api/purge/b_aaaaaaaaaaaa' && byBody?.confirm === 'Anden tavle' && BY.step.step === 'sending', JSON.stringify(BY).slice(0, 200));
  check('M1 the connection to the board uses NO proxy (connectionProxyDictionary = [:], not nil = the Mac\'s settings) and keeps nothing on disk (review M1)',
    R.session.proxyDictIsSet === true && R.session.proxyDictCount === 0 && R.session.ephemeral === true, JSON.stringify(R.session));
  const P = R.purgeAnswers, txt = (k) => P[k]?.text || '';
  check('A1 200: done, ««<name>» er slettet permanent.» with the name the service gives', P['200'].step === 'done' && txt('200') === `«${NAME}» er slettet permanent.`, txt('200'));
  check('A1 400 with the service\'s own name text: «navnet passer ikke» and nothing deleted', P['400'].step === 'failed' && /Navnet passer ikke/.test(txt('400')) && /Intet er slettet/.test(txt('400')), txt('400'));
  check('A1 a 400 about something else (7a7e35c\'s own faults): its words as they are, «uvist … tjek papirkurven igen» - never «navnet passer ikke», never «Intet er slettet» (review M2)',
    P['400other'].step === 'checking' && txt('400other').includes('«SQLITE_BUSY: database is locked»') && P['400empty'].step === 'checking'
    && !/Navnet passer ikke|Intet er slettet/.test(txt('400other') + txt('400empty')) && txt('400empty').includes('«(ingen fejltekst)»'), `${txt('400other')} | ${txt('400empty')}`);
  check('A1 500 (the service\'s own fault, contract 23.4x): its words as they are, the trash read again to show what is there - never «Intet er slettet», never «navnet passer ikke»',
    P['500'].step === 'checking' && P['500'].fileMayRemain === true && txt('500') === 'Tavle-tjenesten meldte en fejl (500): «ENOENT: could not remove boards/b_0123456789ab.sqlite».'
    && !/Intet er slettet|Navnet passer ikke/.test(txt('500')), txt('500'));
  check('A1 401 (a board without the purge routes: f54f6d1, service.js): «ikke permanent sletning endnu (ældre tavleversion)», nothing deleted - never «Uventet svar» (review B2)',
    P['401'].step === 'failed' && txt('401').startsWith(R.words.oldBoard) && /Intet er slettet/.test(txt('401')) && !/Uventet/.test(txt('401')), txt('401'));
  check('A1 403: the key was refused, nothing deleted, what to do (Restart)', P['403'].step === 'failed' && /afviste panelets sletnøgle \(403\)/.test(txt('403')) && /Intet er slettet/.test(txt('403')) && /«Genstart»|Restart/.test(txt('403')), txt('403'));
  check('A1 404: the service does not know the board, nothing deleted now', P['404'].step === 'failed' && /kender ikke/.test(txt('404')) && /Intet er slettet/.test(txt('404')), txt('404'));
  check('A1 409: «ligger ikke i papirkurven», nothing deleted', P['409'].step === 'failed' && /ligger ikke i papirkurven \(409\)/.test(txt('409')) && /Intet er slettet/.test(txt('409')), txt('409'));
  check('A1 net down (never reached): nothing deleted; an answer that never came or an odd status: «uvist» - never a guess',
    /Intet er slettet/.test(txt('notReached')) && P.lost.step === 'checking' && P['502'].step === 'checking' && !/Intet er slettet/.test(txt('lost') + txt('502')), `${txt('notReached')} | ${txt('lost')} | ${txt('502')}`);
  check('A1 only 200 says deleted: no refusal claims it', Object.entries(P).filter(([k]) => k !== '200').every(([, v]) => (v.step === 'failed' || v.step === 'checking') && !/er slettet permanent/.test(v.text)));
  // review N1: the verdict after an unclear answer goes by the board's ID in the trash read again - never by its name
  const ST = R.settle, sa = (k) => ST[k]?.after?.text || '', SAID = 'Tavle-tjenesten meldte en fejl (500): «EACCES».';
  check('N1 an unclear answer waits for the trash (busy, «checking»; a list still loading changes nothing)',
    ['500-idThere', '500-idGone-twinThere', '500-listFailed', 'lost-idGone'].every(k => ST[k].before.step === 'checking' && ST[k].busyBefore === true && ST[k].afterLoading.step === 'checking'), JSON.stringify(ST['500-idThere']));
  check('N1 the id is still in the trash -> «står stadig i papirkurven, så den er ikke slettet» (after the service\'s own words)',
    sa('500-idThere') === `${SAID} «${NAME}» står stadig i papirkurven, så den er ikke slettet.` && /står stadig i papirkurven, så den er ikke slettet\.$/.test(sa('lost-idThere')), sa('500-idThere'));
  check('N1 the id is gone - although ANOTHER board with the same name is still there -> «er væk …, så den er slettet; en fil kan ligge tilbage på disken»',
    sa('500-idGone-twinThere') === `${SAID} «${NAME}» er væk fra papirkurven, så den er slettet; en fil kan ligge tilbage på disken.` && /så den er slettet; en fil kan ligge tilbage på disken\.$/.test(sa('400other-idGone')), sa('500-idGone-twinThere'));
  check('N1 a lost answer and the id gone -> «… så den er slettet.» (no file talk: the service said nothing)', /er væk fra papirkurven, så den er slettet\.$/.test(sa('lost-idGone')) && !/fil/.test(sa('lost-idGone')), sa('lost-idGone'));
  check('N1 the trash could not be read again -> «uvist - åbn papirkurven igen», never a verdict and never «Intet er slettet»',
    sa('500-listFailed') === `${SAID} Det er uvist, om «${NAME}» blev slettet - åbn papirkurven igen.`, sa('500-listFailed'));
  check('N1 a list that arrives when nothing waits for one changes nothing', ST.notChecking.step === 'confirming');
  const L = R.trashAnswers;
  check('A2 the list (200): newest first, a row whose id is not b_ + 12 hex left out', L['200'].view === 'boards' && L['200'].boards.map(b => b.name).join(',') === 'Nyest,Ældst', JSON.stringify(L['200']));
  check('A2 an empty trash is an empty list; junk is said to be unreadable', L['200empty'].view === 'boards' && L['200empty'].boards.length === 0 && L['200junk'].view === 'message' && /kunne ikke læses/.test(L['200junk'].text));
  check('A2 403 says the key was refused and to press Restart; net down and a lost answer are said as they are',
    /afviste panelets sletnøgle \(403\)/.test(L['403'].text) && /«Genstart»|Restart/.test(L['403'].text) && /svarer ikke/.test(L.notReached.text) && /afbrudt/.test(L.lost.text), JSON.stringify(L).slice(0, 300));
  check('A2 401 and 404 on the list (f54f6d1, service.js): exactly «Tavlen har ikke permanent sletning endnu (ældre tavleversion). Papirkurven virker som før.» (review B2)',
    R.words.oldBoard === 'Tavlen har ikke permanent sletning endnu (ældre tavleversion). Papirkurven virker som før.' && L['401'].view === 'message' && L['401'].text === R.words.oldBoard && L['404'].text === R.words.oldBoard, `${L['401']?.text} | ${L['404']?.text}`);
  check('A3 net: refused = never reached; a timeout or a dropped connection = not known', R.net.refused === 'notReached' && R.net.timeout === 'lost' && R.net.lostConn === 'lost' && R.net.nil === 'lost', JSON.stringify(R.net));
  check('W1 the confirmation names the board exactly and says «kan ikke fortrydes»; so does Touch ID\'s reason',
    R.words.confirm.includes(`«${NAME}»`) && /kan ikke fortrydes/.test(R.words.confirm) && R.words.touchID.includes(`«${NAME}»`) && /kan ikke fortrydes/.test(R.words.touchID)
    && !/denne Mac|backup/i.test(R.words.confirm), JSON.stringify(R.words).slice(0, 300));

  // ================= C: the chain, with the panel's own code =================
  if (process.env.CMCP_PURGE_LOGIC_ONLY === '1') {
    console.log('INFO chain excluded by CMCP_PURGE_LOGIC_ONLY=1; logic and source checks only');
  } else {
  const W = join(BASE, 'wb'), REM = join(BASE, 'remote'), FAKE = join(BASE, 'fake'), OUT = join(BASE, 'fake-out');
  for (const d of [W, REM, FAKE, OUT]) mkdirSync(d, { recursive: true });
  writeFileSync(join(W, 'purge-chain-fixture'), '');
  // review 24/11: the chain's approver is the panel's own PurgeApproval.current() - the owner's name from Remote's config.json
  writeFileSync(join(REM, 'config.json'), JSON.stringify({ ownerName: 'S\u00f8ren Holm' }));
  writeFileSync(join(FAKE, 'main.js'), `import http from 'node:http'; import { writeFileSync, appendFileSync } from 'node:fs'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
// a stand-in board, started by the panel's own Whiteboard.start(): it records what came on stdin, answers the purge routes
// only to that key (as the service does), and writes status.json like the real one
const D = process.env.CMCP_WHITEBOARD_DIR, O = process.env.FAKE_OUT, HERE = dirname(fileURLToPath(import.meta.url));
const rec = { pid: process.pid, argv: process.argv, env: process.env, line: null, eof: false, extra: '' };
const save = () => writeFileSync(join(O, 'start-' + process.pid + '.json'), JSON.stringify(rec)); save();
let key = null, buf = '', got = false;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { if (got) { rec.extra += d; save(); return; } buf += d; const i = buf.indexOf('\\n'); if (i < 0) return;
  got = true; rec.line = buf.slice(0, i); rec.extra = buf.slice(i + 1); if (/^[0-9a-f]{64}$/.test(rec.line)) key = rec.line; save(); });
process.stdin.on('end', () => { rec.eof = true; save(); });
const boards = [{ id: 'b_0123456789ab', name: ${JSON.stringify(NAME)}, deletedAt: Date.now() - 60000 }, { id: 'b_aaaaaaaaaaaa', name: 'Anden tavle', deletedAt: Date.now() - 120000 }, { id: 'b_bbbbbbbbbbbb', name: 'Fejltavle', deletedAt: Date.now() - 180000 }];
let failNextList = false;
const purged = [];
const log = (e) => appendFileSync(join(O, 'requests-' + process.pid + '.jsonl'), JSON.stringify(e) + '\\n');
const srv = http.createServer((q, r) => { let body = ''; q.on('data', (d) => { body += d; }); q.on('end', () => {
  const a = q.headers.authorization || '', ok = !!key && a === 'Bearer ' + key;
  const send = (n, o) => { log({ method: q.method, path: q.url, auth: ok ? 'ok' : a ? 'wrong' : 'none', type: q.headers['content-type'] || null, body: q.method === 'POST' ? body : null, status: n });
    r.writeHead(n, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (!q.url.startsWith('/api/purge/')) return send(404, { error: 'not_found' });
  if (!ok) return send(403, { error: 'deleting for ever is done in the Computer MCP panel, with Touch ID' });
  if (q.url === '/api/purge/trash' && q.method === 'GET') { if (failNextList) { failNextList = false; return send(503, { error: 'busy' }); } return send(200, { boards }); }
  if (q.url === '/api/purge/log' && q.method === 'GET') return send(200, { purged });
  const m = q.url.match(/^\\/api\\/purge\\/(b_[0-9a-f]{12})$/); if (!m || q.method !== 'POST') return send(404, { error: 'not_found' });
  const i = boards.findIndex((b) => b.id === m[1]); if (i < 0) return send(404, { error: 'No whiteboard' });
  let c; try { c = JSON.parse(body).confirm; } catch { c = undefined; }
  if (c !== boards[i].name) return send(400, { error: "To delete for ever, confirm with the board's exact name: " + JSON.stringify(boards[i].name) });   // 7a7e35c's words
  const [gone] = boards.splice(i, 1);
  purged.unshift({ id: gone.id, name: gone.name, confirmed_by: c, purged_at: Date.now() });
  if (gone.id === 'b_bbbbbbbbbbbb') { failNextList = true; return send(500, { error: 'ENOENT: could not remove boards/b_bbbbbbbbbbbb.sqlite' }); }   // rows gone, a file left (23.4x); the next list read fails
  return send(200, { deleted: gone.name }); }); });
srv.listen(0, '127.0.0.1', () => { const port = srv.address().port;
  const beat = () => writeFileSync(join(D, 'status.json'), JSON.stringify({ v: 1, pid: process.pid, code: HERE, heartbeatAt: Date.now(), port, editorUrl: 'http://127.0.0.1:' + port + '/', boards: boards.length }));
  beat(); setInterval(beat, 500); });
process.on('SIGTERM', () => process.exit(0));
setTimeout(() => process.exit(3), 120000);
`);
  const plist = join(BASE, 'chain-Info.plist');
  const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>`
    + `<key>CFBundleIdentifier</key><string>test.computer-mcp.purge-chain</string><key>CMCPNode</key><string>${x(process.execPath)}</string>`
    + `<key>CMCPWhiteboardScript</key><string>${x(join(FAKE, 'main.js'))}</string></dict></plist>\n`);   // no ATS keys - as build.sh's
  const HC = join(BASE, 'purge-chain');
  await swiftc(HC, ['Control.swift', 'Panel.swift', 'ApprovalLogic.swift', 'TerminalLogic.swift', 'Whiteboard.swift', 'PurgeLogic.swift', 'I18n.swift', 'GatewayStartLogic.swift', 'ConnLogic.swift'].filter(f => !['GatewayStartLogic.swift', 'ConnLogic.swift'].includes(f) || existsSync(join(SRC, f))).map(f => join(SRC, f)).concat(join(ROOT, 'test', 'remote-panel-purge-chain-harness.swift')),
    ['-D', 'CMCP_PURGE_HARNESS', '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist]);
  const run = await runChild(HC, [], { timeout: 150_000, env: { ...process.env, CMCP_WHITEBOARD_DIR: W, CMCP_REMOTE_DIR: REM, FAKE_OUT: OUT, CMCP_PANEL_PROBE: '' } });
  let C = {}; try { C = JSON.parse((run.stdout || '').trim().split('\n').pop()); } catch { /* below */ }
  check('C0 the harness ran the panel\'s own Whiteboard + PurgeStore to the end', run.status === 0 && !C.error && 'keyAfterStop' in C, `exit ${run.status} ${run.signal || ''} · ${C.error || ''} · ${(run.stderr || '').slice(-300)}`);
  const serviceLog = existsSync(join(W, 'service.log')) ? readFileSync(join(W, 'service.log'), 'utf8') : '';
  if (/listen EPERM|listen EACCES/.test(serviceLog)) throw new Error('loopback fixture blocked: ' + serviceLog.split('\n').find(l => /listen EPERM|listen EACCES/.test(l)));
  const recs = readdirSync(OUT).filter(f => f.startsWith('start-')).map(f => JSON.parse(readFileSync(join(OUT, f), 'utf8')));
  const reqs = (pid) => { try { return readFileSync(join(OUT, `requests-${pid}.jsonl`), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
  const r1 = recs.find(r => r.pid === C.pid1), r2 = recs.find(r => r.pid === C.pid2);
  check('C1 no key before the board is started; start() makes one: 64 lowercase hex', C.keyBefore === null && KEYRE.test(C.key1 || ''), String(C.key1).slice(0, 8));
  check('C1 the board got exactly that key as the FIRST line on its stdin, and then the end of the pipe (the panel closed it)',
    !!r1 && r1.line === C.key1 && r1.eof === true && r1.extra === '', JSON.stringify(r1 && { line: r1.line?.slice(0, 6), eof: r1.eof, extra: r1.extra }));
  check('C1 the board was started as node <script> --purge-key-stdin - nothing else, the key not in argv', !!r1 && r1.argv.length === 3 && r1.argv[2] === '--purge-key-stdin' && !JSON.stringify(r1.argv).includes(C.key1), JSON.stringify(r1?.argv));
  check('C1 the key is not in the board\'s environment', !!r1 && !JSON.stringify(r1.env).includes(C.key1));
  const listed = Array.isArray(C.trash1) ? C.trash1 : [];
  check('C2 «Papirkurv…» lists the trash over 127.0.0.1 with the key (URLSession, an Info.plist without ATS keys as build.sh\'s)',
    listed.length === 3 && listed.some(b => b.id === 'b_0123456789ab' && b.name === NAME), JSON.stringify(C.trash1).slice(0, 200));
  const q1 = reqs(C.pid1), posts = q1.filter(q => q.method === 'POST');
  const firstTrash = q1.find(q => q.path === '/api/purge/trash');
  check('C2 ...the list request is a GET with the right key, and the board answered 200', firstTrash?.method === 'GET' && firstTrash?.auth === 'ok' && firstTrash?.status === 200, JSON.stringify(firstTrash));
  check('LC1 opening the sheet fetches the empty log with the key', C.log1 === 'Intet er slettet for altid endnu.'
    && q1.slice(0, q1.indexOf(posts[0])).some(q => q.path === '/api/purge/log' && q.method === 'GET' && q.auth === 'ok' && q.status === 200));
  check('C3 «Slet permanent…» shows the confirmation for that board', C.stepAsk === 'confirming b_0123456789ab', C.stepAsk);
  check('C3 Touch ID says NO: «Ikke godkendt…», and the board got no POST for it', C.stepNo === 'failed: Ikke godkendt med Touch ID - intet er slettet.' && posts.length === 3 && posts[0].status === 200, `${C.stepNo} · ${posts.length} POST`);
  let body0 = null; try { body0 = JSON.parse(posts[0]?.body); } catch { /* */ }
  check('C4 Touch ID says YES: one POST with the key, application/json, confirm = the name from the list exactly, and who approved (punkt 46); 200; the sheet says so',
    posts[0]?.path === '/api/purge/b_0123456789ab' && posts[0].auth === 'ok' && posts[0].type === 'application/json' && body0?.confirm === NAME && Object.keys(body0).sort().join() === 'approval,confirm' && body0.approval?.role === 'owner' && body0.approval?.channel === 'panel-touchid' && body0.approval?.by === 'S\u00f8ren Holm'
    && C.stepYes === `done: «${NAME}» er slettet permanent.`, `${JSON.stringify(posts[0])} · ${C.stepYes}`);
  check('C4 ...and the list is fetched again without it', Array.isArray(C.trashAfter) && C.trashAfter.length === 2 && !C.trashAfter.some(b => b.id === 'b_0123456789ab'), JSON.stringify(C.trashAfter));
  check('LC2 successful permanent deletion refreshes the log with the confirmed name', Array.isArray(C.logAfter)
    && C.logAfter.length === 1 && C.logAfter[0].id === 'b_0123456789ab' && C.logAfter[0].name === NAME && C.logAfter[0].confirmedBy === NAME);
  check('C5 a name that does not match: the board says 400, the sheet «Navnet passer ikke … Intet er slettet»', posts[1]?.status === 400 && /^failed: Navnet passer ikke/.test(C.stepRenamed || '') && /Intet er slettet/.test(C.stepRenamed), `${posts[1]?.status} · ${C.stepRenamed}`);
  const getsAfter500 = q1.slice(q1.findIndex(q => q.status === 500) + 1).filter(q => q.method === 'GET' && q.path === '/api/purge/trash');
  check('C5b the service\'s own fault (500) and the trash cannot be read again (503): its words, then «uvist - åbn papirkurven igen» - no verdict, never «Intet er slettet» (review N1)',
    posts[2]?.status === 500 && getsAfter500[0]?.status === 503 && C.stepFault === 'failed: Tavle-tjenesten meldte en fejl (500): «ENOENT: could not remove boards/b_bbbbbbbbbbbb.sqlite». Det er uvist, om «Fejltavle» blev slettet - åbn papirkurven igen.'
    && /^message: /.test(C.trashAfterFault || ''), `${C.stepFault} · GET after: ${JSON.stringify(getsAfter500.map(q => q.status))} · ${JSON.stringify(C.trashAfterFault)}`);
  check('C6 Touch ID was asked four times (no, yes, the stale name, the fault) - each time naming the board and «kan ikke fortrydes»',
    Array.isArray(C.reasons) && C.reasons.length === 4 && C.reasons.every(r => /^slette tavlen «.+» permanent\. Det kan ikke fortrydes$/.test(r)) && C.reasons[0].includes(NAME), JSON.stringify(C.reasons).slice(0, 300));
  check('C7 Restart: the board is started again with a NEW key (never the old one)', C.running2 === true && KEYRE.test(C.key2 || '') && C.key2 !== C.key1 && C.pid2 !== C.pid1, `${String(C.key1).slice(0, 6)} -> ${String(C.key2).slice(0, 6)}`);
  check('C7 ...the new board got the new key on its stdin, and the list works with it', !!r2 && r2.line === C.key2 && r2.eof === true && Array.isArray(C.trash2) && reqs(C.pid2)[0]?.auth === 'ok', JSON.stringify(reqs(C.pid2)[0]));
  check('LC3 reopening after restart replaces the previous log using the new key', C.log2 === 'Intet er slettet for altid endnu.'
    && reqs(C.pid2).some(q => q.path === '/api/purge/log' && q.method === 'GET' && q.auth === 'ok' && q.status === 200));
  if (C.stopIdentityKnown === false) {
    unmeasured.push('C8 process identity/stop');
    console.log('UMÅLT: C8 cannot identify the fixture process through ps; disappearing by itself is not proof of stop(). Run outside the sandbox.');
  } else check('C8 the panel stops the board: no key left in the panel, the board is gone', C.keyAfterStop === null && C.stopped === true);
  const written = [W, REM].flatMap(function all(d) { return readdirSync(d, { withFileTypes: true }).flatMap(f => f.isDirectory() ? all(join(d, f.name)) : [join(d, f.name)]); });
  const leaked = written.filter(f => { const s = readFileSync(f, 'utf8'); return (C.key1 && s.includes(C.key1)) || (C.key2 && s.includes(C.key2)); });
  check('C9 neither key is in any file the panel or the board writes (service.log, status.json, the remote folder)', written.some(f => f.endsWith('service.log')) && leaked.length === 0, `${written.length} files · leaked: ${leaked.join(', ')}`);
  check('C9 ...nor in the harness\' own output beyond its JSON answer (the panel prints nothing)', (run.stdout || '').trim().split('\n').length === 1 && !(run.stderr || '').includes(C.key1 || 'x'));
  for (const r of recs) { try { process.kill(r.pid, 'SIGKILL'); } catch { /* gone */ } }

  // C10: the same chain from inside a real .app bundle - Bundle.main and App Transport Security then read the bundle's own
  // Contents/Info.plist, as in the app build.sh makes (no ATS keys there either): plain http to 127.0.0.1 must still work
  const APPB = join(BASE, 'Purge Chain.app'), W2 = join(BASE, 'wb2'), REM2 = join(BASE, 'remote2'), OUT2 = join(BASE, 'fake-out2');
  for (const d of [join(APPB, 'Contents', 'MacOS'), W2, REM2, OUT2]) mkdirSync(d, { recursive: true });
  writeFileSync(join(W2, 'purge-chain-fixture'), '');
  writeFileSync(join(APPB, 'Contents', 'Info.plist'), readFileSync(plist, 'utf8').replace('<dict>', '<dict><key>CFBundleExecutable</key><string>purge-chain</string><key>CFBundlePackageType</key><string>APPL</string>'));
  await swiftc(join(APPB, 'Contents', 'MacOS', 'purge-chain'), ['Control.swift', 'Panel.swift', 'ApprovalLogic.swift', 'TerminalLogic.swift', 'Whiteboard.swift', 'PurgeLogic.swift', 'I18n.swift', 'GatewayStartLogic.swift', 'ConnLogic.swift'].filter(f => !['GatewayStartLogic.swift', 'ConnLogic.swift'].includes(f) || existsSync(join(SRC, f))).map(f => join(SRC, f)).concat(join(ROOT, 'test', 'remote-panel-purge-chain-harness.swift')), ['-D', 'CMCP_PURGE_HARNESS']);
  const runB = await runChild(join(APPB, 'Contents', 'MacOS', 'purge-chain'), [], { timeout: 150_000, env: { ...process.env, CMCP_WHITEBOARD_DIR: W2, CMCP_REMOTE_DIR: REM2, FAKE_OUT: OUT2, CMCP_PANEL_PROBE: '' } });
  let CB = {}; try { CB = JSON.parse((runB.stdout || '').trim().split('\n').pop()); } catch { /* below */ }
  check('C10 inside a real .app bundle (its own Info.plist, no ATS keys): the list arrives over http://127.0.0.1 and Touch ID\'s yes deletes',
    runB.status === 0 && Array.isArray(CB.trash1) && CB.trash1.length === 3 && CB.stepYes === `done: «${NAME}» er slettet permanent.` && CB.stepNo === 'failed: Ikke godkendt med Touch ID - intet er slettet.' && KEYRE.test(CB.key2 || '') && CB.key2 !== CB.key1,
    `exit ${runB.status} · ${JSON.stringify(CB.trash1).slice(0, 120)} · ${CB.stepYes} · ${(runB.stderr || '').slice(-200)}`);
  for (const f of readdirSync(OUT2).filter(f => f.startsWith('start-'))) { try { process.kill(JSON.parse(readFileSync(join(OUT2, f), 'utf8')).pid, 'SIGKILL'); } catch { /* gone */ } }
  }

  // ================= S: the source =================
  const files = readdirSync(SRC).filter(f => f.endsWith('.swift'));
  const all = files.map(f => readFileSync(join(SRC, f), 'utf8')).join('\n'), code = all.replace(/\/\/.*$/gm, '');
  const pl = readFileSync(join(SRC, 'PurgeLogic.swift'), 'utf8'), wbs = readFileSync(join(SRC, 'Whiteboard.swift'), 'utf8'), app = readFileSync(join(SRC, 'App.swift'), 'utf8'), panel = readFileSync(join(SRC, 'Panel.swift'), 'utf8');
  const fn = (s, sig) => { const i = s.indexOf(sig); if (i < 0) return ''; let d = 0, j = s.indexOf('{', i); for (let k = j; k < s.length; k++) { if (s[k] === '{') d++; if (s[k] === '}' && --d === 0) return s.slice(i, k + 1); } return ''; };
  const touch = fn(pl, 'mutating func touchID(');
  check('S1 the POST is built in ONE place - fileprivate purgeRequest in PurgeLogic.swift - and called only by PurgeFlow.touchID, after its «guard ok»',
    /fileprivate func purgeRequest\(/.test(pl) && (code.match(/purgeRequest\(/g) || []).length === 2 && touch.indexOf('guard ok else') > 0 && touch.indexOf('guard ok else') < touch.indexOf('purgeRequest(') && /"POST"/.test(fn(pl, 'fileprivate func purgeRequest(')) && (code.match(/"POST"/g) || []).length === 1, touch.slice(0, 200));
  const confirm = fn(wbs, '    func confirm()'), after = fn(wbs, 'private func afterTouchID(');
  check('S2 PurgeStore.confirm asks Touch ID with the panel\'s own authenticate; its yes (and only that) calls afterTouchID(true, b), the no afterTouchID(false, b) - the answer carries the board its prompt named',
    /Panel\.shared\.authenticate\(purgeTouchIDReason\(b\), \{ \[weak self\] in self\?\.afterTouchID\(true, b\) \},\s*denied: \{ \[weak self\] in self\?\.afterTouchID\(false, b\) \}\)/.test(confirm)
    && (code.match(/afterTouchID\(true/g) || []).length === 1 && (code.match(/afterTouchID\(/g) || []).length === 3 && (code.match(/flow\.touchID\(/g) || []).length === 1 && /flow\.touchID\(ok: ok, board: b,/.test(after)
    && /guard case \.waitingTouchID\(let b\) = step, b\.id == board\.id else \{ return nil \}/.test(fn(pl, 'mutating func touchID(')), confirm.slice(0, 300));
  check('S2b «Papirkurv…» never resets a deletion under way (Touch ID open or the POST sent); it is the only reset, and every answer reads the trash again',
    /func open\(\) \{ if !flow\.busy \{ flow = PurgeFlow\(\) \}; reload\(\) \}/.test(wbs) && (code.match(/(?<!var )flow = PurgeFlow\(\)/g) || []).length === 1
    && /self\.flow\.answer\(res\)\s*self\.reload\(\)/.test(after.replace(/\/\/.*$/gm, '')), after.slice(0, 300));
  check('M1 the store\'s only URLSession is made from purgeSessionConfiguration(), which sets connectionProxyDictionary = [:] (no proxy) on .ephemeral',
    /private let session = URLSession\(configuration: purgeSessionConfiguration\(\), delegate: PurgeRedirectDelegate\(\), delegateQueue: nil\)/.test(wbs) && (code.match(/URLSession\(/g) || []).length === 1 && !/URLSession\.shared/.test(code)
    && /let c = URLSessionConfiguration\.ephemeral\s*c\.connectionProxyDictionary = \[:\]\s*return c/.test(fn(pl, 'func purgeSessionConfiguration(')));
  const auth = fn(panel, 'func authenticate(');
  check('S3 authenticate: the app asks LAContext, and then() runs only on its ok; build.sh defines neither harness flag',
    /ctx\.evaluatePolicy\(\.deviceOwnerAuthentication, localizedReason: reason\) \{ ok, _ in\s*DispatchQueue\.main\.async \{ if ok \{ then\(\) \} else \{/.test(auth) && /#if CMCP_STOP_HARNESS/.test(auth) && /#elseif CMCP_PURGE_HARNESS/.test(auth)
    && !/CMCP_(STOP|PURGE)_HARNESS/.test(readFileSync(join(ROOT, 'remote-panel', 'build.sh'), 'utf8')) && !/\s-D\s/.test(readFileSync(join(ROOT, 'remote-panel', 'build.sh'), 'utf8')), auth.slice(0, 200));
  const prod = auth.slice(auth.indexOf('#else\n'), auth.indexOf('#endif')), guardBranch = prod.slice(prod.indexOf('guard ctx.canEvaluatePolicy'), prod.indexOf('ctx.evaluatePolicy('));
  check('S3 ...a Mac that cannot ask for Touch ID or the password goes to denied, never on: the guard branch calls denied?() and the app\'s only then() is inside «if ok» (review L1)',
    /denied\?\(\)\s*return/.test(guardBranch) && !/then\(\)/.test(guardBranch) && (prod.match(/then\(\)/g) || []).length === 1 && /if ok \{ then\(\) \} else \{ Panel\.shared\.notice = L\("Ikke godkendt - intet er ændret\."\); denied\?\(\) \}/.test(prod), guardBranch.slice(0, 300));
  const keyLines = (s) => s.split('\n').filter(l => /purgeKey|\bpk\b|keyPipe/.test(l.replace(/\/\/.*$/, '')));
  const lines = [...keyLines(wbs), ...keyLines(pl), ...keyLines(app)].map(l => l.replace(/\/\/.*$/, ''));
  check('S4 the key never goes to print/NSLog/os_log/Logger/UserDefaults, a file, an environment, the probe or a notice',
    lines.length > 5 && lines.every(l => !/print\(|NSLog|os_log|Logger|UserDefaults|FileHandle|FileManager|createFile|write\(to|contentsOf|env\[|setenv|panelProbe|notice =|Text\(|Label\(/.test(l))
    && !/NSLog|os_log|Logger\(|UserDefaults|print\(/.test((wbs + pl).replace(/\/\/.*$/gm, '')) && !/purgeKey/.test(app), lines.filter(l => /print\(|NSLog|os_log|Logger|UserDefaults|FileHandle|createFile|write\(to|env\[|setenv|panelProbe|notice =/.test(l)).join(' | '));
  const start = fn(wbs, '    func start()').replace(/\/\/.*$/gm, '');
  check('S4 ...the key is written once, to the pipe that becomes the board\'s stdin, and the pipe is closed right after',
    (code.match(/write\(keyPipe\[1\]/g) || []).length === 1 && /posix_spawn_file_actions_adddup2\(&fa, keyPipe\[0\], 0\)/.test(start) && /if wrote == line\.count \{ purgeKey = pk \}\s*\}\s*close\(keyPipe\[1\]\)/.test(start)
    && /strdup\("--purge-key-stdin"\)/.test(start) && !/\/dev\/null", O_RDONLY/.test(start), start.slice(0, 120));
  check('S5 every start makes a NEW key: start() first forgets the old one and the only key it keeps comes from newPurgeKey(); stop() forgets it; Restart goes through start()',
    /func start\(\) \{\s*purgeKey = nil/.test(start) && /if let pk = newPurgeKey\(\) \{/.test(start) && (code.match(/purgeKey = pk/g) || []).length === 1 && /purgeKey = nil/.test(fn(wbs, '    func stop()')) && /self\?\.start\(\)/.test(fn(wbs, '    func restart()')));
  const wbSection = app.slice(app.indexOf('@ViewBuilder private var whiteboard: some View'), app.indexOf('/// F29-F34: the connected AIs'));
  const view = app.slice(app.indexOf('struct PurgeView: View'));
  const logView = fn(app, '@ViewBuilder private var purgeLog: some View');
  check('L11 sheet renders a read-only log with name, local time and confirmed name', /\n\s*purgeLog\n/.test(view)
    && /Text\(L\("Slettet for altid"\)\)/.test(logView) && /Text\(entry\.name\)/.test(logView)
    && /Self\.when\.string\(from: entry\.purgedAt\)/.test(logView) && /Bekræftet navn:.*entry\.confirmedBy/.test(logView)
    && /timeZone = \.autoupdatingCurrent/.test(view) && /Text\(store\.purgeLog\.message/.test(logView) && !/Button|store\.ask|store\.confirm/.test(logView));
  // LISTE 12 (rel-051m, 29/11): git's own merge of App.swift left «Godkendt af …» (approverLine) in the log TWICE, and L11 - which
  // asks only that each line is there - stayed green. Each of the entry's four lines once, and approverLine called in one place.
  const lv = logView.replace(/\/\/.*$/gm, ''), times = (re) => (lv.match(re) || []).length;
  const per = [/Text\(entry\.name\)/g, /Self\.when\.string\(from: entry\.purgedAt\)/g, /Bekræftet navn:/g, /approverLine\(entry\)/g].map(times);
  check('L11b each deleted board shows each of its four lines ONCE - name, local time, confirmed name and who approved («Godkendt af …») - and approverLine is called in that one place',
    per.every(n => n === 1) && (code.match(/approverLine\(/g) || []).length === 2, `navn, tid, bekræftet, godkendt: ${per.join(', ')} · approverLine( i alt ${(code.match(/approverLine\(/g) || []).length} (definitionen + ét kald)`);
  const reloadLog = fn(wbs, 'private func reloadLog()');
  check('L12 open and post-answer reload also fetch and decode the log', /reload\(\)/.test(fn(wbs, '    func open()'))
    && /self\.reload\(\)/.test(after) && /defer \{ reloadLog\(\) \}/.test(fn(wbs, '    func reload()'))
    && /purgeLogRequest\(port: wb\.snap\.port, key: key\)/.test(reloadLog) && /fetch\(r\)/.test(reloadLog)
    && /self\.purgeLog = readPurgeLog\(res\)/.test(reloadLog)
    && /purgeLog = \.failed\(purgeNoKeyText\)/.test(reloadLog) && /purgeLog = \.failed\(purgeNotRunningText\)/.test(reloadLog));
  check('L13 a superseded log request cannot replace the current result', /logRead = read/.test(reloadLog)
    && /guard let self, self\.logRead == read else \{ return \}/.test(reloadLog));
  check('S6 «Papirkurv…» is on «Tavle & TV» (the Whiteboard & TV section) and opens the sheet; each board has «Slet permanent…»; the confirmation shows purgeConfirmText and its button only calls store.confirm()',
    /Button\(L\("Papirkurv…"\)\) \{ PurgeStore\.shared\.open\(\); showTrash = true \}/.test(wbSection) && /\.sheet\(isPresented: \$showTrash\) \{ PurgeView\(\) \}/.test(wbSection)
    && /Button\(L\("Slet permanent…"\), role: \.destructive\) \{ store\.ask\(b\) \}/.test(view) && /Text\(purgeConfirmText\(b\)\)/.test(view) && /Button\(role: \.destructive\) \{ store\.confirm\(\) \}/.test(view)
    && /case \.tavle: \["Whiteboard & TV"\]/.test(readFileSync(join(SRC, 'NavigationLogic.swift'), 'utf8')) && (code.match(/store\.confirm\(\)/g) || []).length === 1);
  check('S7 the destructive button is never the default (Return does nothing); the sheet never shows the key', !/defaultAction/.test(view) && !/purgeKey/.test(view));
} catch (e) { check('no exception', false, e.stack); }
finally { cleanup(); }
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
if (unmeasured.length) console.log(`UMÅLT: ${unmeasured.join(', ')}; the full suite is not green.`);
process.exit(fails.length ? 1 : unmeasured.length ? 2 : 0);
