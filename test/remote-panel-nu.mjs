// «Nu» - the panel's start page (the panel simplification, the owner's yes 30/11-2026 to questions 2-5: «simplest muligt og fuldt
// funktions dygtigt e2e så der aldrig msises noget»). What waits for the owner stands on ONE page; the line above every page carries
// Remote, the terminal's state and Emergency STOP. Measured (the expectations are written here by hand, not by the code):
//   T1 (question 3) «Venter på dig»: requests to connect, then to push, on top; then HIGH alerts (N1), a missing permission (N2), a
//      stopped whiteboard (N3) - each once; nothing when nothing waits; the sidebar's ONE number is presses + chats + outside chats
//   T2 (N1) only HIGH alerts NOT acknowledged reach «Nu» - the same rows «Fejl og advarsler» has on top; (F76) the diagnosis splits
//      into «not ok» and «ok» with every check in exactly one
//   T3 (N2) a missing permission keeps its own button (Giv adgang · Ret · Genstart panelet) - the rule «Mere» uses (permView)
//   T4 (N3, F65-F68) the board: only an installed, stopped board asks for «Start tavlen»; its state in one line; «Start»/«Genstart»
//   T5 (F14, F15, F7) the line above every page: «Terminal: fra for alle» / «til for ChatGPT til 16.00»; a platform without a
//      connection on its own line; the temporary address and the terminal joined in one line
//   T6 (F53, F54, F60) what ChatGPT cannot do, in words: one line only when something stops it for all (or most) chats; a row says
//      its own only where it differs
//   T7 (F30, F19) the connections in words: «ChatGPT · læse + udføre · sidst set 14.02», «læse og udføre»
//   T8 (N4) «NÆSTE» = the first chat in «Venter på dig»; (question 2) an open chat outside the queue that waits is read as waiting,
//      the folded line says so and opens; (F59) the chain only for a blocked delivery; (question 1, the owner 1/12) UKENDT stands in
//      «Arbejder» by default, and the other outcome (a fourth group) is one line away
//   T9 no text asked for lacks English
//   review 2/12 of the panel (REVIEW-PANEL.md):
//   T10 (fund 1) only an open chat outside the queue waits: the sentence says «1 venter på dig» (the sidebar's number, also with
//      presses), the heading counts it, and «Venter på dig» says where it stands instead of «Intet venter på dig.»
//   T11 (fund 2) «Intet venter på dig.» only when the overview is read: before that «Læser …», and after a failed first reading
//      that it could not be read
//   T12 (fund 3) the window reads the overview again when Remote, the connection or the Terminal time changes
//   T13 (fund 7) an UKENDT row in «Arbejder» has no queue number; those that work are numbered 1..n without gaps
//   T6 (fund 4) Remote off: the line ends in the panel's short words «Remote er slukket.» for every reason the gateway itself gives
//      (remote/state.js remoteState -> panel-overview.js chatPermissions) - no English tail, one colon
// NowLogic.swift and the logic it uses are compiled with test/remote-panel-nu-harness.swift (no window).
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

process.env.CMCP_LANGUAGE = 'da';   // the Danish texts are the keys; the English is test/i18n-panel.mjs's
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pnu-')));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const J = JSON.stringify;

const H = join(BASE, 'nu-harness');
// A function measured here that the given sources do not have (an older tree through CMCP_PANEL_SOURCES): that part of the harness is
// left out (`#if HAS_…`), and its checks are a DUMP - never a compile error that hides every other check.
const HAS = [['HAS_SUMMARY_TAPS', 'QueueLogic.swift', 'func summary(taps:'], ['HAS_NOW_EMPTY', 'NowLogic.swift', 'func nowEmptyLine(rows: Int, outsideOpen: Int, outsideWaiting: Int, loaded: Bool, failed: Bool, error: String?)'],
  ['HAS_RELOAD_KEY', 'NowLogic.swift', 'func overviewReloadKey('], ['HAS_RUNNING_NUMBERS', 'QueueLogic.swift', 'func queueRunningNumbers(']];
const DEFS = HAS.filter(([, f, sig]) => readFileSync(join(SRC, f), 'utf8').includes(sig)).flatMap(([d]) => ['-D', d]);
const FILES = ['NowLogic.swift', 'QueueLogic.swift', 'IssuesLogic.swift', 'WhiteboardLogic.swift', 'TerminalLogic.swift', 'PermissionLogic.swift', 'ProcessRun.swift', 'CodeIdentity.swift', 'I18n.swift'];
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
  '-module-cache-path', join(BASE, 'swift-cache'), ...DEFS, '-o', H, ...FILES.map(f => join(SRC, f)), join(ROOT, 'test', 'remote-panel-nu-harness.swift')],
  { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });
// review 2/12 (fund 4): the gateway's OWN reasons while Remote is not on. Three states written in this test's own folder (nothing
// runs; Emergency STOP; switched off; and one that is closing), each read by the gateway's remoteState() - files only, nothing is
// asked on a port - and turned into a chat's Se/Sende/Vække by the gateway's chatPermissions(). Isolated before anything is imported.
const GW = join(BASE, 'gw');
Object.assign(process.env, { CMCP_REMOTE_DIR: join(GW, 'remote'), CMCP_STATE_DIR: join(GW, 'state'), CMCP_CLAUDE_PROJECTS: join(GW, 'projects'), CMCP_CODEX_SESSIONS: join(GW, 'codex'),
  CMCP_WHITEBOARD_DIR: join(GW, 'wb'), CMCP_CLAUDE_BIN: join(GW, 'claude'), CMCP_REMOTE_TEST: '1' });
for (const d of ['remote', 'state', 'projects', 'wb']) mkdirSync(join(GW, d), { recursive: true });
const { remoteState } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { chatPermissions } = await import(join(ROOT, 'mcp-server', 'remote', 'panel-overview.js'));
const signed = (o) => ({ payload: Buffer.from(JSON.stringify(o)).toString('base64') });
const running = { pid: process.pid, remoteEnabled: true, stopEpochSeen: 0, controlSeq: 1 };
const gwStates = { nothingRuns: {}, stop: { status: running, control: signed({ stopEpoch: 1, seq: 1 }) }, switchedOff: { status: running, control: signed({ remoteEnabled: false, seq: 2 }) },
  closing: { status: { ...running, shuttingDownAt: Date.now() } } };
const gwOff = Object.entries(gwStates).map(([name, s]) => {
  const dir = join(GW, `hold-${name}`); mkdirSync(dir, { recursive: true });
  if (s.status) writeFileSync(join(dir, 'status.json'), JSON.stringify(s.status));
  if (s.control) writeFileSync(join(dir, 'control.json'), JSON.stringify(s.control));
  const { hold } = remoteState(dir, { network: false });
  const may = chatPermissions({ registered: true, agent: 'claude', process: 'idle', mod: false, pending: 0, transcriptKnown: true, heldOpen: [] },
    { up: hold == null, hold, terminalOn: false, scopes: new Set(['read', 'execute']), postbudAlive: true, onDemand: true, offMarker: false, liveKnown: true, codexInstalled: true });
  return { name, hold, may };
});
const GWFILE = join(BASE, 'gateway-off.json'); writeFileSync(GWFILE, JSON.stringify(gwOff));
const run = (lang) => JSON.parse(execFileSync(H, [GWFILE], { encoding: 'utf8', env: { ...process.env, CMCP_LANGUAGE: lang }, timeout: 60_000 }).trim().split('\n').pop());
const R = run('da'), E = run('en');

// ---------- T1 ----------
check('T1 (question 3) the presses in order: both requests to connect, the push request, then the HIGH alert, the missing permission, the stopped board',
  J(R.taps) === J(['connect:r_1', 'connect:r_2', 'push:p_1', 'alert:al_1', 'permission:screenRecording', 'board:board']), J(R.taps));
check('T1 ...nothing waits: no press at all', J(R.tapsNone) === '[]');
check('T1 the sidebar\'s ONE number on «Nu» = presses + chats in the queue that wait + open chats outside it that wait (5 + 2 + 1)', R.badge === 8, R.badge);
check('T1 (F55) «Venter på dig»\'s heading tells chats and presses apart, only what is there', J(R.heading) === J([['2 chats', '3 tryk'], ['1 chat'], ['1 tryk'], []]), J(R.heading));

// ---------- T2 ----------
check('T2 (N1) only the HIGH alert that is not acknowledged reaches «Nu» (not the acknowledged HIGH, not the MEDIUM)', J(R.high) === J(['al_h']), J(R.high));
check('T2 ...it is one of the rows «Fejl og advarsler» has on top (the same call)', R.diagnosis.action.includes('alert:al_h') && R.diagnosis.action.includes('alert:al_m'), J(R.diagnosis.action));
check('T2 (F76) «Fejlfinding»: the checks that are not ok, and the ok ones apart - each check in exactly one, in the diagnosis\' order',
  J(R.diagnosis.notOk) === J(['check:1', 'check:2']) && J(R.diagnosis.ok) === J(['check:0', 'check:4']) && J([...R.diagnosis.notOk, ...R.diagnosis.ok].sort()) === J([...R.diagnosis.all].sort()), J(R.diagnosis));
check('T2 ...and the tab\'s number is unchanged by it (the unacknowledged alerts + the error check, not «alerts»)', R.diagnosis.badge === 3, R.diagnosis.badge);

// ---------- T3 ----------
check('T3 (N2) a missing permission keeps its own button: off -> «Giv adgang», an older build -> «Ret», Screen Recording given but not in effect -> «Genstart panelet»; ok -> none',
  J(R.perm.axOff) === '["grant"]' && J(R.perm.axOld) === '["fix"]' && J(R.perm.screenRestart) === '["restart"]' && J(R.perm.on) === '[]' && R.perm.axOffOk === false, J(R.perm));

// ---------- T4 ----------
check('T4 (N3) only an installed, stopped board asks for «Start tavlen» (not one that runs, not one that is not installed)',
  R.board.stoppedInstalled === true && R.board.running === false && R.board.notInstalled === false, J(R.board));
check('T4 (F65 + F68) the board in ONE line: «3 tavler · på skærmen: Plan · 1 skærm forbundet»', R.board.line === '3 tavler · på skærmen: Plan · 1 skærm forbundet', R.board.line);
check('T4 ...with editors too, and nothing connected / nothing on screen said as such', R.board.lineBoth === '1 tavle · på skærmen: intet · 2 skærme og 1 editor forbundet'
  && R.board.lineNone === '0 tavler · på skærmen: intet · intet forbundet' && R.board.lineStopped === 'Tavlen kører ikke.', J([R.board.lineBoth, R.board.lineNone, R.board.lineStopped]));
check('T4 (F65, F66) the pill KØRER/STOPPET, and the same action named «Genstart» when it runs, «Start» when it is stopped',
  J(R.board.word) === J(['KØRER', 'STOPPET']) && J(R.board.button) === J(['Genstart', 'Start']), J([R.board.word, R.board.button]));

// ---------- T5 ----------
const T = R.terminal;
check('T5 (F14) «Terminal: fra for alle»; one platform today «… til for ChatGPT til 16.00»', T.none === 'Terminal: fra for alle' && T.today === 'Terminal: til for ChatGPT til 16.00', J([T.none, T.today]));
check('T5 ...a later day with its date, and «until I switch it off» in words', T.later === 'Terminal: til for ChatGPT til 3. dec. kl. 10.00, Claude til du slår den fra', T.later);
check('T5 (F15) only a platform WITHOUT a connection has it: no F14 line (never «fra for alle»), its own line instead - only when it is so',
  T.onlyWithoutRow === null && T.withoutRow[0] === null && T.withoutRow[1] === 'Terminal står til for 1 platform uden forbindelse' && T.withoutRow[2] === 'Terminal står til for 2 platforme uden forbindelse', J([T.onlyWithoutRow, T.withoutRow]));
check('T5 (F7) the temporary address and the terminal in one line, only what is there', J(T.notes) === J(['Midlertidig adresse: den skifter, når Remote startes igen. · Terminal: fra for alle', 'T', '']), J(T.notes));

// ---------- T6 ----------
const B = R.block;
check('T6 (F53 + F54) Terminal off for every chat: ONE line in words - «ChatGPT kan ikke sende til chats eller vække dem: Terminal er fra.»',
  B.terminalOff === 'ChatGPT kan ikke sende til chats eller vække dem: Terminal er fra.', B.terminalOff);
check('T6 ...for most chats it says so («de fleste chats»), Remote off refuses all three in the panel\'s short words (review 2/12, fund 4)',
  B.mostOff === 'ChatGPT kan ikke sende til de fleste chats eller vække dem: Terminal er fra.' && B.remoteOff === 'ChatGPT kan ikke se chats, sende til dem eller vække dem: Remote er slukket.', J([B.mostOff, B.remoteOff]));
// fund 4: the gateway's own reasons as input - before, the Danish line ended «…: Remote er ikke tændt: Computer MCP Remote is closed.»
{ const holds = gwOff.map(g => g.hold), G = R.gatewayOff || [];
  check('setup (T6, fund 4): the gateway gives its three reasons for the four states (nothing runs, STOP, switched off, closing), each as rule remote-off for Se, Sende and Vække with the English reason last in its sentence',
    J(holds) === J(['Computer MCP Remote is closed', 'Emergency STOP is active', 'Remote access is off', 'Computer MCP Remote is closed'])
    && gwOff.every(g => ['see', 'send', 'wake'].every(k => g.may[k].ok === false && g.may[k].rule === 'remote-off' && g.may[k].why === `Remote er ikke tændt: ${g.hold}.`)), J(gwOff.map(g => [g.hold, g.may.see.why])));
  check('T6 (review 2/12, fund 4) Remote off, with the gateway\'s own reasons as input: the Danish line has no English tail - it ends «Remote er slukket.» for every one of them, with ONE colon',
    G.length === 4 && G.every(g => g.line === 'ChatGPT kan ikke se chats, sende til dem eller vække dem: Remote er slukket.' && !String(g.line).includes(g.hold) && String(g.line).split(': ').length === 2), J(G.map(g => g.line)));
  check('T6 (fund 4) ...and the English line says it in English («Remote is off.»), not the Danish sentence around an English reason',
    (E.gatewayOff || []).length === 4 && E.gatewayOff.every(g => g.line === 'ChatGPT cannot see chats, send to them or wake them: Remote is off.'), J((E.gatewayOff || []).map(g => g.line))); }
check('T6 ...and NO line when nothing stops ChatGPT, or only one chat differs', B.allOk === null && B.codex === null, J([B.allOk, B.codex]));
check('T6 (F60) the one chat that differs says what ChatGPT cannot do with IT, in words; the rows that share say nothing',
  R.rowLines.codex.x === 'ChatGPT kan ikke sende hertil eller vække den: Codex-chatten er åben i et vindue (pid 42) - instruktionen afvises.' && R.rowLines.codex.a === null && R.rowLines.codex.b === null, J(R.rowLines.codex));
check('T6 ...with Terminal off for every chat no row repeats it; with most off, the one that may says nothing refused', Object.values(R.rowLines.terminalOff).every(v => v === null) && Object.values(R.rowLines.mostOff).every(v => v === null), J([R.rowLines.terminalOff, R.rowLines.mostOff]));

// ---------- T7 ----------
check('T7 (F30) «ChatGPT · læse + udføre · sidst set 14.02» - no number of sessions; «ikke set endnu» before it is seen',
  J(R.client) === J(['ChatGPT · læse + udføre · sidst set 14.02', 'Claude · læse · ikke set endnu']), J(R.client));
check('T7 (F19) what a request asks for, in words: «læse og udføre», «læse», «standardadgang»', J(R.request) === J(['læse og udføre', 'læse', 'standardadgang']), J(R.request));

// ---------- T8 ----------
const Q = R.queue;
check('T8 (N4) «NÆSTE» is the first chat in «Venter på dig», in the overview\'s order; none when nothing waits', Q.next === 'w1' && Q.nextNone === null, J([Q.next, Q.nextNone]));
check('T8 (question 2) the open chats outside the bridge stand apart; the one that waits in its own window is read as waiting - its label and its one line',
  J(Q.outside) === J(['o1', 'o2']) && J(Q.outsideWaiting) === J(['o1']) && Q.outsideLabel === 'KRÆVER DIG' && /^chatten venter på dig i sit vindue/.test(Q.outsideLine) && Q.outsideIdleLabel === 'IKKE REGISTRERET', J(Q));
check('T8 ...the folded line says how many and how many wait, and it opens by itself when one waits',
  J(Q.outsideTitle) === J(['2 åbne chats står uden for køen · 1 venter på dig', '1 åben chat står uden for køen']) && Q.outsideOpen === true, J(Q.outsideTitle));
check('T8 (F59) the whole chain only for a blocked delivery', J(Q.chain) === J([['w2', true], ['r1', false]]), J(Q.chain));
check('T8 (question 1, the owner 1/12 22.0x) by default UKENDT stands last in «Arbejder» and is counted as such - never among the inactive, no fourth group',
  Q.constant === true && J(Q.default) === J({ running: ['r1', 'u1'], unknown: [], unknownInRunning: 1 }) && J(Q.turned) === J(Q.default), J(Q.default));
check('T8 ...the other outcome (one line away): a fourth group «Ukendt tilstand», as before', J(Q.asToday) === J({ running: ['r1'], unknown: ['u1'], unknownInRunning: 0 }), J(Q.asToday));

// ---------- T9 ----------
check('T9 in English (CMCP_LANGUAGE=en) no text asked for lacks English', J(E.missing) === '[]', J(E.missing));
check('T9 ...and the English reads right: the terminal, ChatGPT\'s line, the board, a connection',
  E.terminal.today === 'Terminal: on for ChatGPT until 16:00' && E.terminal.later === 'Terminal: on for ChatGPT until 3 Dec, 10:00, Claude until you switch it off'
  && E.block.terminalOff === 'ChatGPT cannot send to chats or wake them: Terminal is off.' && E.board.line === '3 boards · on screen: Plan · 1 display connected'
  && E.client[0] === 'ChatGPT · read + execute · last seen 14.02' && J(E.heading[0]) === J(['2 chats', '3 to press']), J([E.terminal.today, E.terminal.later, E.block.terminalOff, E.board.line, E.client[0], E.heading[0]]));

// ---------- T10 (review 2/12, fund 1) ----------
const F1 = R.fund1 || {};
check('T10 (review 2/12, fund 1) only an open chat outside the queue waits: the sentence says «1 venter på dig», not «0 venter på dig» - the sidebar\'s number',
  F1.summary === '1 venter på dig · 0 arbejder · 0 inaktive' && F1.sidebar === 1, J([F1.summary, F1.sidebar]));
check('T10 (fund 1) ...ONE number in the sidebar and in the sentence with presses too (2 presses + 1 chat outside = 3; 3 presses + 2 in the queue + 1 outside = 6), and the heading\'s «1 chat» counts the chat outside the queue',
  /^3 venter på dig · /.test(F1.summaryTaps || '') && F1.sidebarTaps === 3 && /^6 venter på dig · /.test(F1.summaryAll || '') && F1.sidebarAll === 6 && J(F1.heading) === J(['1 chat']), J([F1.summaryTaps, F1.sidebarTaps, F1.summaryAll, F1.sidebarAll, F1.heading]));
check('T10 (fund 1) «Venter på dig» without a row: «Intet venter på dig.» only when nothing waits; while a chat outside the queue waits, the folded line\'s own words; no line of its own when it has rows',
  F1.empty?.onlyOutside === '2 åbne chats står uden for køen · 1 venter på dig' && F1.empty?.nothing === 'Intet venter på dig.' && F1.empty?.rows === null, J(F1.empty));

// ---------- T11 (review 2/12, fund 2) ----------
const F2 = R.fund2 || {};
check('T11 (review 2/12, fund 2) the overview is not read yet: «Venter på dig» says «Læser …», not «Intet venter på dig.» - and no line of its own when a press stands there',
  F2.notRead === 'Læser …' && F2.rowsNotRead === null, J([F2.notRead, F2.rowsNotRead]));
check('T11 (fund 2) ...the first reading failed: it says that the overview could not be read, with the reason - not «Intet venter på dig.»',
  F2.failed === 'Overblikket kunne ikke læses: tidsudløb efter 30 s' && F2.failedNoReason === 'Overblikket kunne ikke læses.', J([F2.failed, F2.failedNoReason]));
check('T11 (fund 2) ...«Intet venter på dig.» is said when the overview IS read - also when a later reading failed (the old answer holds, and the corner says how old it is)',
  F1.empty?.nothing === 'Intet venter på dig.' && F2.readThenError === 'Intet venter på dig.', J([F1.empty?.nothing, F2.readThenError]));
{ const cq = readFileSync(join(SRC, 'ChatsQueue.swift'), 'utf8');
  check('T11 (fund 2) the page asks with the store\'s own state: loaded, failed and the last error go into nowEmptyLine - and the page has no «Intet venter på dig.» of its own',
    /if let line = nowEmptyLine\(rows: taps\.count \+ g\.waiting\.count, outsideOpen: g\.outside\.count, outsideWaiting: g\.outsideWaiting\.count,\s*loaded: store\.loaded, failed: store\.failed, error: store\.lastError\) \{/.test(cq)
    && !/Intet venter på dig/.test(cq.replace(/\/\/.*$/gm, ''))); }

// ---------- T12 (review 2/12, fund 3) ----------
const F3 = R.fund3 || {};
check('T12 (review 2/12, fund 3) the key the overview is read again on changes when Remote changes: the owner\'s switch, and what the gateway itself says',
  F3.remote === true && F3.gateway === true, J(F3));
check('T12 (fund 3) ...when the connection changes (OFFLINE -> STARTER -> ONLINE)', F3.conn === true, J(F3));
check('T12 (fund 3) ...when the Terminal time changes: switched on, a new end, another platform, the end for all',
  F3.terminalOn === true && F3.terminalEnd === true && F3.terminalWho === true && F3.terminalAll === true, J(F3));
check('T12 (fund 3) ...and it stands still when none of that changed (the same state twice, the platforms in another order) - no reading without a reason',
  F3.same === true, J(F3));
{ const app = readFileSync(join(SRC, 'App.swift'), 'utf8');
  check('T12 (fund 3) the window reads the overview again on that key: Remote, the gateway\'s own word, the connection and the Terminal ends from the panel - a forced reading, only when the window is seen',
    /\.onChange\(of: overviewReloadKey\(remoteOn: panel\.remoteOn, gatewayRemote: panel\.snap\.fresh && panel\.snap\.remoteEnabled, conn: "\\\(panel\.conn\)",\s*terminalUntil: panel\.snap\.terminalUntil, terminalByClient: panel\.snap\.terminalByClient\)\) \{ _, _ in\s*if OverviewStore\.windowSeen\(\) \{ store\.load\(force: true\) \}\s*\}/.test(app)); }

// ---------- T13 (review 2/12, fund 7) ----------
const F7 = R.fund7 || {};
check('T13 (review 2/12, fund 7) «Arbejder» on the page: the chat that works is number 1, the UKENDT row after it has NO number (before: 2)',
  J(F7.page) === J([['r1', 1], ['u1', null]]), J(F7.page));
check('T13 (fund 7) ...the rows that work are numbered 1..n without gaps wherever the UKENDT rows stand (an UKENDT row first and one in the middle), and an empty group has none',
  J(F7.mixed) === J([['x1', null], ['a1', 1], ['x2', null], ['a2', 2], ['a3', 3]]) && J(F7.none) === '[]', J([F7.mixed, F7.none]));
{ const cq = readFileSync(join(SRC, 'ChatsQueue.swift'), 'utf8').replace(/\/\/.*$/gm, '');
  check('T13 (fund 7) the page draws those numbers: each row in «Arbejder» gets its number from queueRunningNumbers, an empty place of the same width when it has none - and no row is numbered by its place in the list',
    /let numbers = queueRunningNumbers\(g\.running\)/.test(cq) && /ForEach\(Array\(g\.running\.enumerated\(\)\), id: \\\.element\.id\) \{ i, c in runningRow\(numbers\[i\], c, common\) \}/.test(cq)
    && /private func runningRow\(_ nr: Int\?, /.test(cq) && /Text\(nr\.map \{ "\\\(\$0\)" \} \?\? ""\)[^\n]*\.frame\(width: 20, alignment: \.trailing\)/.test(cq) && !/runningRow\(i \+ 1/.test(cq)); }

rmSync(BASE, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
