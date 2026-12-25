// #1200 (24/11-2026): the whiteboard is installed separately. The panel starts Remote's own starter
// (mcp-server/remote/whiteboard-starter/main.js); with no valid release the starter starts nothing and writes «not-installed»
// with a code and its reason into starter.json. The panel then says «The whiteboard is not installed» (Danish: «Tavlen er ikke
// installeret») with the reason in its own words - and does not count it as a crash, an error row or a reason to restart.
// Measured with the panel's OWN logic (remote-panel/Sources/WhiteboardLogic.swift + NavigationLogic.swift + I18n.swift,
// compiled with a small harness, no window) on records the REAL starter wrote:
//   W0 calibration: every record below was written by the real starter, run on a release folder made for that case
//   W1 one check per case - no release, a dead link, SHA missing, SHA malformed, ROEGTEST_OK missing, ROEGTEST_OK for another
//      sha, the entry file missing, its packages missing (each of the two), node older than 22.5: «not installed», the headline
//      and the reason in English and in Danish, no orange mark, none of the board's rows, and «Nu» does not ask to start it (N3)
//   W2 the other side: a release that was started and is stopped is «stopped» WITH the mark (a fault, as before); a board that
//      runs is never «not installed», whatever an older record says; no record, or one that cannot be read: as before
//   W3 a code the panel has no words for: the starter's own line
//   W4 no text falls back to Danish in English
//   W5 the source: what «Whiteboard & TV» draws, that the board's rows are left out, and that nothing is started by itself
//   W6 remote-panel/build.sh: the starter's path is the default, CMCP_WHITEBOARD_SCRIPT overrides it, empty = the default,
//      and nothing about node's version is checked at build time
//   W8 (review 2/12 of the panel, fund 6) the board's own message is drawn on «Nu» where «Start tavlen» stands - a start that
//      fails is said there, not only on «Tavle & TV»
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, symlinkSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const STARTER = process.env.STARTER || join(ROOT, 'mcp-server', 'remote', 'whiteboard-starter', 'main.js');
const BUILD = process.env.CMCP_PANEL_BUILD || join(ROOT, 'remote-panel', 'build.sh');
const STANDIN = join(ROOT, 'test', 'fixtures', 'whiteboard-standin-service.mjs');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pwb-')));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const SHA = 'a'.repeat(40);

// ---------- the records: written by the real starter ----------
function release(name, { sha = SHA, ok = sha, mods = ['ws', '@tldraw/sync-core'], entry = true } = {}) {
  const rel = join(BASE, 'releases', name); mkdirSync(join(rel, 'whiteboard', 'server'), { recursive: true });
  if (sha) writeFileSync(join(rel, 'SHA'), sha + '\n');
  if (ok) writeFileSync(join(rel, 'ROEGTEST_OK'), `${ok}\n`);
  if (entry) copyFileSync(STANDIN, join(rel, 'whiteboard', 'server', 'main.js'));
  for (const m of mods) mkdirSync(join(rel, 'whiteboard', 'node_modules', m), { recursive: true });
  return rel;
}
const dead = join(BASE, 'dead-current'); symlinkSync(join(BASE, 'releases', 'was-removed'), dead);
// [the case, the release the starter is pointed at, the code it must write, the panel's words: Danish, English]
const CASES = [
  ['no release', join(BASE, 'no-such-release'), 'no-release', 'Der er ingen tavle-udgave på denne Mac. Tavlen installeres for sig.', 'There is no whiteboard release on this Mac. The whiteboard is installed separately.'],
  ['a dead link', dead, 'dead-link', 'Genvejen til tavle-udgaven peger på en mappe, der ikke findes.', 'The link to the whiteboard release points at a folder that is not there.'],
  ['SHA missing', release('nosha', { sha: null, ok: SHA }), 'bad-sha', 'Tavle-udgaven mangler sin SHA-fil, eller den er ikke gyldig.', 'The whiteboard release has no SHA file, or it is not valid.'],
  ['SHA malformed', release('badsha', { sha: 'xyz' }), 'bad-sha', 'Tavle-udgaven mangler sin SHA-fil, eller den er ikke gyldig.', 'The whiteboard release has no SHA file, or it is not valid.'],
  ['ROEGTEST_OK missing', release('nosmoke', { ok: null }), 'no-smoke-test', 'Tavle-udgaven har ikke bestået sin røgtest.', 'The whiteboard release has not passed its smoke test.'],
  ['ROEGTEST_OK for another sha', release('mismatch', { ok: 'b'.repeat(40) }), 'no-smoke-test', 'Tavle-udgaven har ikke bestået sin røgtest.', 'The whiteboard release has not passed its smoke test.'],
  ['the entry file missing', release('noentry', { entry: false }), 'no-entry', 'Tavle-udgaven mangler sin startfil.', 'The whiteboard release has no start file.'],
  ['its package ws missing', release('nows', { mods: ['@tldraw/sync-core'] }), 'no-packages', 'Tavle-udgaven mangler sine egne pakker (node_modules).', 'The whiteboard release has no packages of its own (node_modules).'],
  ['its second package missing', release('nosync', { mods: ['ws'] }), 'no-packages', 'Tavle-udgaven mangler sine egne pakker (node_modules).', 'The whiteboard release has no packages of its own (node_modules).'],
];
const records = {};
const ran = CASES.map(([name, rel], i) => {
  const data = join(BASE, `data-${i}`); mkdirSync(data);
  const r = spawnSync(process.execPath, ['--no-warnings', STARTER, '--port', '0', '--lan-port', '0'], { encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, CMCP_WHITEBOARD_DIR: data, CMCP_WARROOM_BASE: join(BASE, 'no-warroom'), CMCP_WHITEBOARD_RELEASE: rel } });
  try { records[name] = readFileSync(join(data, 'starter.json'), 'utf8'); } catch { records[name] = null; }
  return { name, status: r.status, wrote: records[name] !== null, serviceFiles: existsSync(join(data, 'service.json')) || existsSync(join(data, 'status.json')) };
});
check(`W0 calibration: the real starter wrote every one of the ${CASES.length} records - exit 69 each time, starter.json there, and nothing was started`,
  ran.every(r => r.status === 69 && r.wrote && !r.serviceFiles), JSON.stringify(ran.filter(r => !(r.status === 69 && r.wrote && !r.serviceFiles))));
// node older than 22.5 cannot be had by starting this node: the starter's own rule (chooseRelease) and its own writer (record)
process.env.CMCP_WHITEBOARD_STARTER_NO_RUN = '1';
const starter = await import(pathToFileURL(STARTER).href);
delete process.env.CMCP_WHITEBOARD_STARTER_NO_RUN;
const good = release('good');
const oldNode = starter.chooseRelease({ CMCP_WHITEBOARD_RELEASE: good, CMCP_WARROOM_BASE: join(BASE, 'no-warroom') }, '20.18.1');
const dOld = join(BASE, 'data-old'); mkdirSync(dOld);
starter.record({ state: 'not-installed', code: oldNode.code, reason: oldNode.why }, dOld);
records['node older than 22.5'] = readFileSync(join(dOld, 'starter.json'), 'utf8');
const dRel = join(BASE, 'data-rel'); mkdirSync(dRel);
starter.record({ state: 'release', sha: SHA, rel: good }, dRel);
const releaseRecord = readFileSync(join(dRel, 'starter.json'), 'utf8');
check('W0 ...the tenth: the starter\'s own rule says «old-node» for a valid release on node 20, and its own writer made that record (and a «release» record)',
  oldNode.code === 'old-node' && JSON.parse(records['node older than 22.5']).code === 'old-node' && JSON.parse(releaseRecord).state === 'release', JSON.stringify(oldNode));
const ALL = [...CASES.map(([name, , code, da, en]) => ({ name, code, da, en })),
  { name: 'node older than 22.5', code: 'old-node', da: 'node er ældre end 22.5, som tavlen kræver.', en: 'node is older than 22.5, which the whiteboard needs.' }];

// ---------- the harness: the panel's own files ----------
const H = join(BASE, 'wb-harness');
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
  '-module-cache-path', join(BASE, 'swift-cache'), '-o', H, join(SRC, 'WhiteboardLogic.swift'), join(SRC, 'NavigationLogic.swift'), join(SRC, 'I18n.swift'),
  join(ROOT, 'test', 'remote-panel-whiteboard-harness.swift')], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });
const input = [
  ...ALL.map(c => ({ name: c.name, running: false, starter: records[c.name] })),
  { name: 'a release was started, and the board is stopped', running: false, starter: releaseRecord },
  { name: 'the board runs, although an older record says not-installed', running: true, starter: records['no release'] },
  { name: 'no record at all', running: false, starter: null },
  { name: 'a record that is not JSON', running: false, starter: '{ "state": "not-inst' },
  { name: 'a record without a state', running: false, starter: JSON.stringify({ v: 1, code: 'no-release' }) },
  { name: 'a code the panel does not know', running: false, starter: JSON.stringify({ v: 1, state: 'not-installed', code: 'something-new', reason: 'the starter\'s own line about it' }) },
  { name: 'a running board, no record', running: true, starter: null },
];
writeFileSync(join(BASE, 'cases.json'), JSON.stringify(input));
const baseEnv = { ...process.env }; delete baseEnv.CMCP_LANGUAGE;
const run = (lang) => JSON.parse(execFileSync(H, [join(BASE, 'cases.json')], { env: { ...baseEnv, CMCP_LANGUAGE: lang }, encoding: 'utf8', timeout: 60_000 }).trim().split('\n').pop());
const EN = run('en'), DA = run('da');
const en = (name) => EN.cases.find(c => c.name === name), da = (name) => DA.cases.find(c => c.name === name);

// ---------- W1: one check per case ----------
for (const c of ALL) {
  const e = en(c.name), d = da(c.name);
  check(`W1 ${c.name}: «not installed» (${c.code}) - the headline and the reason in English and in Danish; no mark, no board rows; the card says «not installed»`,
    e?.verdict === 'not-installed' && e.code === c.code && e.notInstalled === true && e.title === 'The whiteboard is not installed' && e.reason === c.en
    && d?.verdict === 'not-installed' && d.title === 'Tavlen er ikke installeret' && d.reason === c.da
    && e.attention === false && e.showsBoardRows === false && e.stateText === 'The whiteboard is not installed' && e.needsStart === false && d.stateText === 'Tavlen er ikke installeret' && d.needsStart === false,
    JSON.stringify({ en: e, da: d && { title: d.title, reason: d.reason, stateText: d.stateText } }));
}

// ---------- W2: the other side ----------
const stopped = en('a release was started, and the board is stopped'), stoppedDa = da('a release was started, and the board is stopped');
check('W2 a release was started and the board is stopped: «stopped», WITH the mark - a board that should run and does not is still a fault',
  stopped?.verdict === 'installed' && stopped.recordState === 'release' && stopped.notInstalled === false && stopped.title === '' && stopped.attention === true && stopped.showsBoardRows === true
  && stopped.stateText === 'The whiteboard is not running.' && stopped.needsStart === true && stoppedDa.stateText === 'Tavlen kører ikke.', JSON.stringify(stopped));
const runs = en('the board runs, although an older record says not-installed');
check('W2 a board that RUNS is never «not installed», whatever an older record says: its line counts its boards, its rows are shown, «Nu» asks for nothing',
  runs?.verdict === 'installed' && runs.recordState === 'not-installed' && runs.notInstalled === false && runs.attention === false && runs.showsBoardRows === true
  && runs.stateText === '2 boards · on screen: nothing · nothing connected' && runs.needsStart === false, JSON.stringify(runs));
check('W2 no record, a record that is not JSON, a record without a state: nothing is known - the old words («stopped», with the mark), never «not installed»',
  ['no record at all', 'a record that is not JSON', 'a record without a state'].every(n => en(n)?.verdict === 'installed' && en(n).recordRead === false && en(n).stateText === 'The whiteboard is not running.' && en(n).needsStart === true),
  JSON.stringify(['no record at all', 'a record that is not JSON', 'a record without a state'].map(en)));
check('W2 ...and a running board without a record is as it always was', en('a running board, no record')?.stateText === '2 boards · on screen: nothing · nothing connected' && en('a running board, no record').attention === false && en('a running board, no record').needsStart === false);

// ---------- W3-W4 ----------
const odd = en('a code the panel does not know');
check('W3 a code the panel has no words for: still «not installed», and the reason is the starter\'s own line', odd?.verdict === 'not-installed' && odd.title === 'The whiteboard is not installed'
  && odd.reason === 'the starter\'s own line about it' && odd.stateText === 'The whiteboard is not installed' && odd.attention === false && odd.needsStart === false, JSON.stringify(odd));
check('W4 no text asked for in English lacks English, and Danish is chosen only by CMCP_LANGUAGE=da', EN.danish === false && DA.danish === true && EN.missing.length === 0 && DA.missing.length === 0, JSON.stringify(EN.missing));

// ---------- W5: the source ----------
const app = readFileSync(join(SRC, 'App.swift'), 'utf8'), wbs = readFileSync(join(SRC, 'Whiteboard.swift'), 'utf8'), iv = readFileSync(join(SRC, 'IssuesView.swift'), 'utf8');
const view = app.slice(app.indexOf('@ViewBuilder private var whiteboard: some View {'), app.indexOf('@ViewBuilder private var whiteboardRows: some View {'));
const branch = view.slice(view.indexOf('if pres.notInstalled {'), view.indexOf('} else { whiteboardRows }'));
check('W5 «Whiteboard & TV» for a board that is not installed draws the headline and the reason - no RUNNING/STOPPED row, no Restart, no trash - and the rows as before otherwise',
  /let pres = wb\.snap\.presentation/.test(view) && /Text\(pres\.title\)/.test(branch) && /Text\(pres\.reason\)/.test(branch) && !/RUNNING|STOPPED|restart\(\)|Papirkurv|PurgeStore|openEditor/.test(branch)
  && /\} else \{ whiteboardRows \}/.test(view) && /case "Whiteboard & TV": Section\(L\("Tavle & TV"\)\) \{ whiteboard \}/.test(app), branch.slice(0, 300));
check('W5 ...the only start from that state is the person\'s own «Tjek igen» (one button, wb.start()); nothing there starts by itself',
  (branch.match(/wb\.start\(\)/g) || []).length === 1 && /Button\(L\("Tjek igen"\)\) \{ wb\.start\(\) \}/.test(branch) && !/onAppear|Timer|asyncAfter|startIfNeeded/.test(branch));
const refresh = wbs.slice(wbs.indexOf('    func refresh() {'), wbs.indexOf('    func startIfNeeded() {'));
const timer = app.slice(app.indexOf('let t = Timer(timeInterval: 1, repeats: true)'), app.indexOf('RunLoop.main.add(t, forMode: .common)'));
check('W5 the panel starts the starter once, when it opens; the 1-second round and refresh() only read (status.json and starter.json) - no retry',
  (app.match(/startIfNeeded\(\)/g) || []).length === 1 && /Whiteboard\.shared\.refresh\(\)/.test(timer) && !/start\(|restart\(/.test(timer.replace(/refresh\(\)/g, ''))
  && !/start\(\)|restart\(\)|posix_spawn/.test(refresh) && /w\.starterJSON = try\? Data\(contentsOf: starterURL\)/.test(refresh) && /starterStamp == lastStarterStamp/.test(refresh), timer.slice(0, 200));
check('W5 the board\'s own rows are left out when it is not installed: «Fejl og advarsler» takes shownErrors, and its tab «Alle kald» (A2, it was «Aktivitet» under «Mere») and its count take shownRecent',
  /Whiteboard\.shared\.snap\.shownErrors/.test(iv) && !/Whiteboard\.shared\.snap\.errors/.test(iv) && (iv.match(/Whiteboard\.shared\.snap\.shownRecent/g) || []).length === 1 && !/wb\.snap\.recent\b|Whiteboard\.shared\.snap\.recent\b/.test(app + iv)
  && /var shownErrors: \[Row\] \{ presentation\.showsBoardRows \? errors : \[\] \}/.test(app) && /var shownRecent: \[Row\] \{ presentation\.showsBoardRows \? recent : \[\] \}/.test(app)
  && /boardStopped: boardNeedsStart\(running: wb\.snap\.running, record: readStarterRecord\(wb\.snap\.starterJSON\)\)/.test(readFileSync(join(SRC, 'ChatsQueue.swift'), 'utf8')));
// ---------- W7 (0.5.5, F65-F69 + N3) ----------
{ const rows = app.slice(app.indexOf('@ViewBuilder private var whiteboardRows: some View {'), app.indexOf('/// F29-F34: the connected AIs'));
  const cq = readFileSync(join(SRC, 'ChatsQueue.swift'), 'utf8');
  check('W7 (F65 + F68) the board\'s state in ONE line, (F66) «Start»/«Genstart» = the same Restart, (F67) «Åbn editoren» with the address on the pointer, (F69) screens only when there are any',
    /Text\(boardStateWord\(running: w\.running\)\)/.test(rows) && /Text\(boardStateLine\(running: w\.running, boards: w\.boards, onScreen: w\.activeBoard, displays: w\.displayClients, editors: w\.syncClients\)\)/.test(rows)
    && /Button\(boardRestartTitle\(running: w\.running\)\) \{ wb\.restart\(\) \}/.test(rows) && /Label\(L\("Åbn editoren"\), systemImage: "rectangle\.and\.pencil\.and\.ellipsis"\) \}\.help\(u\)/.test(rows)
    && /ForEach\(w\.displays\)/.test(rows) && !/No displays set up yet|Live connections|RUNNING|STOPPED/.test(rows), rows.slice(0, 300));
  check('W7 (N3) «Nu» asks for «Start tavlen» with the same start (wb.restart()) - and only the person presses it', /Button\(L\("Start tavlen"\)\) \{ wb\.restart\(\) \}/.test(cq) && !/onAppear[^\n]*restart|Timer[^\n]*restart/.test(cq));
  // W8 (review 2/12, fund 6): the press's row on «Nu» (`case .board:` up to the end of the switch) - the board's message right under
  // the row with the button, the same store the page «Tavle & TV» reads (Whiteboard.shared), which start() and restart() write to
  const board = cq.slice(cq.indexOf('case .board:'), cq.indexOf('/// F56: «Venter på dig»')).replace(/\/\/.*$/gm, '');
  check('W8 (review 2/12, fund 6) «Nu» draws the board\'s own message where «Start tavlen» stands: right under the row with the button, from the same store as «Tavle & TV» - a start that fails is said there',
    cq.includes('case .board:') && /Button\(L\("Start tavlen"\)\) \{ wb\.restart\(\) \}\s*\}\s*if let n = wb\.notice \{ Text\(n\)/.test(board)
    && /@ObservedObject private var wb = Whiteboard\.shared/.test(cq) && /@Published var notice: String\?/.test(wbs)
    && (app.match(/if let n = wb\.notice \{ Text\(n\)/g) || []).length >= 1, board.slice(0, 500)); }
check('W5 Whiteboard.swift only reads starter.json (the bytes); the words and the verdict are WhiteboardLogic.swift\'s - so the purge harnesses still compile it without that file',
  !/readStarterRecord|boardPresentation|BoardInstall|StarterRecord\b/.test(wbs.replace(/\/\/.*$/gm, '')) && /var presentation: BoardPresentation \{ boardPresentation\(running: running, record: readStarterRecord\(starterJSON\)\) \}/.test(app));

// ---------- W6: build.sh ----------
const build = readFileSync(BUILD, 'utf8');
const line = build.split('\n').find(l => l.startsWith('WB_SCRIPT=')) || '';
const wbScript = (env) => execFileSync('/bin/bash', ['-c', 'REPO="$1"; eval "$2"; printf %s "$WB_SCRIPT"', '_', '/the/repo', line], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
const DEFAULT = '/the/repo/mcp-server/remote/whiteboard-starter/main.js';
check('W6 build.sh: without CMCP_WHITEBOARD_SCRIPT the panel is given Remote\'s own starter; an empty value is the same; a value names another starter',
  line !== '' && wbScript({}) === DEFAULT && wbScript({ CMCP_WHITEBOARD_SCRIPT: '' }) === DEFAULT && wbScript({ CMCP_WHITEBOARD_SCRIPT: '/other/starter.js' }) === '/other/starter.js',
  `${line} -> ${JSON.stringify([wbScript({}), wbScript({ CMCP_WHITEBOARD_SCRIPT: '' }), wbScript({ CMCP_WHITEBOARD_SCRIPT: '/other/starter.js' })])}`);
check('W6 ...that starter is in this repository (always present), it goes into the app as CMCPWhiteboardScript, and build.sh checks nothing about node\'s version',
  existsSync(join(ROOT, 'mcp-server', 'remote', 'whiteboard-starter', 'main.js')) && existsSync(join(ROOT, 'mcp-server', 'remote', 'whiteboard-starter', 'starter-guard.mjs'))
  && /<key>CMCPWhiteboardScript<\/key><string>\$\(xml "\$WB_SCRIPT"\)<\/string>/.test(build) && !/22\.5|process\.versions|node -v|--version/.test(build.replace(/^#.*$/gm, '')) && !/whiteboard\/server\/main\.js/.test(build));

try { rmSync(BASE, { recursive: true, force: true }); } catch { /* */ }
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
