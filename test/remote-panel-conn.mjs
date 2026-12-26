// The word at the top of the panel - ONLINE / STARTER / SVARER IKKE / OFFLINE (8/12-2026). Measured on the live Remote 10.1x: the gateway
// had run for 23 hours, its main thread was blocked in synchronous SQLite reads, so its probe of the public address failed (status.json
// `online` false) and its heartbeat came late - and the panel said STARTER («STARTING»). The owner believed Remote kept starting and
// stopping; nothing was starting. A gateway that has run for a while and does not answer is not starting.
//   CN1 the table: every state of the word, written here by hand (online; not online and young; not online and old; heartbeat late and
//       old; the tunnel's «error»; no status file) - the same words as before this rule wherever the gateway is young or says nothing
//   CN2 the two time rules on their edges: 90 s (exactly 90 000 ms is still starting), a start time that is absent or in the future,
//       and the 10-minute silence after which a status file may be a dead gateway's (its pid reused)
//   CN3 a gateway that says it is closing keeps the word it had before - it is not «not responding»
//   CN4 the line under SVARER IKKE says what is true, with the time of the last answer when there was one - in Danish and in English
//   CN5 the wiring (read from the source): the label and its colour, the line only for this word, Panel.swift's `conn` hands the time
//       rules to the pure function, both of refresh()'s paths recompute them every second, status.json's `startedAt` and
//       `tunnel.lastProbeOkAt` are read, and the gateway writes both; every switch over the word names all four
//   CN6 every test that compiles Panel.swift also compiles ConnLogic.swift (Panel.swift needs it; a list that misses it does not build)
// ConnLogic.swift + I18n.swift are compiled with a small harness (no window); Panel.swift, App.swift, state.js and gateway.js are read as source.
import { mkdtempSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pconn-')));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const J = JSON.stringify;

const H = join(BASE, 'conn-harness');
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
  '-module-cache-path', join(BASE, 'swift-cache'), '-o', H, join(SRC, 'ConnLogic.swift'), join(SRC, 'I18n.swift'), join(ROOT, 'test', 'remote-panel-conn-harness.swift')],
  { stdio: ['ignore', 'ignore', 'inherit'], timeout: 900_000 });   // a loaded Mac took more than 5 minutes for this compile (8/12)

// ---------- CN1: the table (written here, not read from the code) ----------
const S = 1000, MIN = 60 * S, HOUR = 60 * MIN;
// fresh = process alive and heartbeat under 6 s; startedAgo = ms since status.json's startedAt (absent: no startedAt); silent = ms since
// the last heartbeat; pidAlive = the process lives; child = the panel's own gateway process runs
const CASES = [
  ['fresh + online -> ONLINE', { fresh: true, online: true, pidAlive: true, startedAgo: 2 * HOUR }, 'online'],
  ['fresh + online, just started -> ONLINE', { fresh: true, online: true, pidAlive: true, startedAgo: 10 * S }, 'online'],
  ['fresh + not online, started 10 s ago -> STARTER', { fresh: true, online: false, pidAlive: true, startedAgo: 10 * S }, 'starting'],
  ['fresh + not online, started 2 h ago -> SVARER IKKE (the live case)', { fresh: true, online: false, pidAlive: true, startedAgo: 2 * HOUR }, 'notResponding'],
  ['fresh + not online, started 23 h ago, tunnel connected -> SVARER IKKE', { fresh: true, online: false, tunnel: 'connected', pidAlive: true, startedAgo: 23 * HOUR }, 'notResponding'],
  ['fresh + not online, tunnel «starting», started 2 h ago -> SVARER IKKE', { fresh: true, online: false, tunnel: 'starting', pidAlive: true, startedAgo: 2 * HOUR }, 'notResponding'],
  ['fresh + not online, started 2 h ago, no startedAt in the file -> STARTER (as before)', { fresh: true, online: false, pidAlive: true }, 'starting'],
  ['tunnel «error», fresh + not online, young -> OFFLINE', { fresh: true, online: false, tunnel: 'error', pidAlive: true, startedAgo: 10 * S }, 'offline'],
  ['tunnel «error», fresh + not online, old -> OFFLINE (the tunnel says it is down)', { fresh: true, online: false, tunnel: 'error', pidAlive: true, startedAgo: 2 * HOUR }, 'offline'],
  ['not fresh (heartbeat 20 s late), pid alive, started 2 h ago -> SVARER IKKE', { fresh: false, online: false, pidAlive: true, silent: 20 * S, startedAgo: 2 * HOUR }, 'notResponding'],
  ['...also with the panel\'s own gateway process -> SVARER IKKE', { fresh: false, online: false, pidAlive: true, silent: 20 * S, startedAgo: 2 * HOUR, child: true }, 'notResponding'],
  ['not fresh, pid alive, started 10 s ago, own process -> STARTER (as before)', { fresh: false, online: false, pidAlive: true, silent: 8 * S, startedAgo: 10 * S, child: true }, 'starting'],
  ['not fresh, pid alive, started 10 s ago, not the panel\'s -> OFFLINE (as before)', { fresh: false, online: false, pidAlive: true, silent: 8 * S, startedAgo: 10 * S }, 'offline'],
  ['not fresh, pid alive, no startedAt, own process -> STARTER (as before)', { fresh: false, online: false, pidAlive: true, silent: 20 * S, child: true }, 'starting'],
  ['pid dead, old status file, the panel starts its own process -> STARTER (not «not responding»)', { fresh: false, online: false, pidAlive: false, silent: 5 * HOUR, startedAgo: 23 * HOUR, child: true }, 'starting'],
  ['pid dead, old status file, nothing running -> OFFLINE', { fresh: false, online: false, pidAlive: false, silent: 5 * HOUR, startedAgo: 23 * HOUR }, 'offline'],
  ['no status file at all (nothing known), nothing running -> OFFLINE', { fresh: false, online: false, pidAlive: false }, 'offline'],
  ['no status file at all, the panel\'s own process runs -> STARTER', { fresh: false, online: false, pidAlive: false, child: true }, 'starting'],
  // CN2 (the silence cap): a status file silent for 10 minutes may be a dead gateway's whose pid another process now holds
  ['not fresh, pid alive, heartbeat 11 min old, started 23 h ago, nothing of the panel\'s -> OFFLINE (a reused pid is not claimed)', { fresh: false, online: false, pidAlive: true, silent: 11 * MIN, startedAgo: 23 * HOUR }, 'offline'],
  ['...with the panel\'s own process -> STARTER (as before)', { fresh: false, online: false, pidAlive: true, silent: 11 * MIN, startedAgo: 23 * HOUR, child: true }, 'starting'],
  ['not fresh, pid alive, heartbeat 9 min old, started 23 h ago -> SVARER IKKE', { fresh: false, online: false, pidAlive: true, silent: 9 * MIN, startedAgo: 23 * HOUR }, 'notResponding'],
  // CN3: closing
  ['fresh + not online, old, closing -> STARTER (as before: a closing gateway is not «not responding»)', { fresh: true, online: false, pidAlive: true, startedAgo: 2 * HOUR, closing: true }, 'starting'],
  ['not fresh, alive, old, closing, nothing of the panel\'s -> OFFLINE (as before)', { fresh: false, online: false, pidAlive: true, silent: 20 * S, startedAgo: 2 * HOUR, closing: true }, 'offline'],
  ['online while closing is still ONLINE', { fresh: true, online: true, pidAlive: true, startedAgo: 2 * HOUR, closing: true }, 'online'],
];
const run = (lang, cases) => JSON.parse(execFileSync(H, [J(cases)], { env: { PATH: process.env.PATH, HOME: process.env.HOME, CMCP_LANGUAGE: lang }, encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop());
const DA = run('da', CASES.map(c => c[1])), EN = run('en', CASES.map(c => c[1]));
const wrong = CASES.map((c, i) => DA.words[i] === c[2] ? null : `${c[0]}: ${DA.words[i]} (not ${c[2]})`).filter(Boolean);
check('CN1 every state gives the word the table says (STARTER only while the gateway is young or says nothing; SVARER IKKE when an old gateway does not answer)',
  CASES.length === DA.words.length && wrong.length === 0, wrong.join(' | '));
const w = (i) => DA.words[i];
check('CN1 ...the live case (fresh, not online, 2 h old) is SVARER IKKE and no longer STARTER', w(3) === 'notResponding' && w(3) !== 'starting', w(3));
check('CN1 ...a young gateway that does not answer yet is still STARTER, the first 90 s as before', w(2) === 'starting' && w(11) === 'starting', J([w(2), w(11)]));
check('CN1 ...an online gateway is ONLINE however long it has run, the tunnel\'s «error» is OFFLINE whatever the age', w(0) === 'online' && w(8) === 'offline' && w(1) === 'online', J([w(0), w(1), w(8)]));
check('CN1 ...the words do not depend on the language', J(DA.words) === J(EN.words));

// ---------- CN2: the edges of the time rules ----------
check('CN2 exactly 90 000 ms after the start is still «starting»; 90 001 ms is not', DA.edges.ran90000 === false && DA.edges.ran90001 === true, J(DA.edges));
check('CN2 no startedAt (0) and a start time in the future are never «ran long» - the word stays what it was', DA.edges.ranNever === false && DA.edges.ranFuture === false, J(DA.edges));
check('CN2 a heartbeat 599 999 ms old may still be a live gateway, 600 000 ms may not; a dead pid never', DA.edges.alive599 === true && DA.edges.alive600 === false && DA.edges.aliveDeadPid === false, J(DA.edges));
const BOUNDARY = run('da', [{ fresh: true, online: false, pidAlive: true, startedAgo: 90_000 }, { fresh: true, online: false, pidAlive: true, startedAgo: 90_001 }]).words;
check('CN2 ...and through the word: fresh, not online, started 90 000 ms ago -> STARTER, 90 001 ms ago -> SVARER IKKE', J(BOUNDARY) === J(['starting', 'notResponding']), J(BOUNDARY));

// ---------- CN4: the line under the word ----------
check('CN4 Danish: «Remote kører, men svarer ikke lige nu. Sidste svar: 07.35.» - what is true, and when it last answered',
  DA.lines.sameDay === 'Remote kører, men svarer ikke lige nu. Sidste svar: 07.35.', DA.lines.sameDay);
check('CN4 English: «Remote is running but not answering right now. Last answer: 07:35.»', EN.lines.sameDay === 'Remote is running but not answering right now. Last answer: 07:35.', EN.lines.sameDay);
check('CN4 a gateway that never answered says only that it runs and does not answer (no invented time)',
  DA.lines.never === 'Remote kører, men svarer ikke lige nu.' && EN.lines.never === 'Remote is running but not answering right now.', J([DA.lines.never, EN.lines.never]));
check('CN4 the last answer on an earlier day names the day (14. jan. kl. 08.00 / 14 Jan, 08:00)',
  DA.lines.dayBefore === 'Remote kører, men svarer ikke lige nu. Sidste svar: 14. jan. kl. 08.00.' && EN.lines.dayBefore === 'Remote is running but not answering right now. Last answer: 14 Jan, 08:00.', J([DA.lines.dayBefore, EN.lines.dayBefore]));
check('CN4 the label is «SVARER IKKE» / «NOT RESPONDING», and no text lacks its English', DA.lines.label === 'SVARER IKKE' && EN.lines.label === 'NOT RESPONDING' && EN.missing.length === 0, J([DA.lines.label, EN.lines.label, EN.missing]));
check('CN4 ...and the line never says «starter», «starting» or «offline» (the owner read STARTING and believed Remote kept restarting)',
  ![DA.lines.sameDay, DA.lines.never, EN.lines.sameDay, EN.lines.never].some(t => /start|offline/i.test(t)));

// ---------- CN5: the wiring, read from the source ----------
const src = (f) => readFileSync(join(SRC, f), 'utf8');
// R4 8/12: Panel.swift is read with readFileSync(join(…, 'Panel.swift')) on purpose - remote-terminaltid T6 counts every test that names
//    Panel.swift in quotes and runs swiftc as one that COMPILES it (and so must list TerminalLogic.swift); this test only reads it as text.
const app = src('App.swift'), panel = readFileSync(join(SRC, 'Panel.swift'), 'utf8');
const fn = (s, sig) => { const i = s.indexOf(sig); if (i < 0) return ''; let d = 0, j = s.indexOf('{', i); for (let k = j; k < s.length; k++) { if (s[k] === '{') d++; if (s[k] === '}' && --d === 0) return s.slice(i, k + 1); } return ''; };
const header = fn(app, '@ViewBuilder private var header');
check('CN5 the header\'s switch over the word names all four: ONLINE green, STARTER orange, SVARER IKKE orange, OFFLINE gray',
  /case \.online: \(L\("ONLINE"\), \.green\); case \.starting: \(L\("STARTER"\), \.orange\); case \.offline: \(L\("OFFLINE"\), \.gray\)/.test(header)
  && /case \.notResponding: \(L\("SVARER IKKE"\), \.orange\)/.test(header), header.slice(0, 500));
check('CN5 the line under it is drawn only for SVARER IKKE, from the gateway\'s own last-answer time',
  /if panel\.conn == \.notResponding \{\s*Text\(notRespondingLine\(lastAnswerAt: panel\.snap\.lastProbeOkAt, now: nowMs\(\)\)\)/.test(header)
  && (header.match(/notRespondingLine\(/g) || []).length === 1);
const connBody = fn(panel, 'var conn: PanelConn');
check('CN5 Panel.swift\'s `conn` is the pure function, given what the snapshot says and the panel\'s own process',
  /panelConn\(fresh: snap\.fresh, online: snap\.online, tunnelState: snap\.tunnelState, childRunning: childRunning,\s*alive: snap\.alive, ranLong: snap\.ranLong, closing: snap\.shuttingDownAt > 0\)/.test(connBody)
  && !/enum Conn\b/.test(panel), connBody);
const refresh = fn(panel, 'func refresh()');
const lean = refresh.slice(0, refresh.indexOf('lastStamp = stamp'));
check('CN5 refresh() recomputes «alive» and «ran long» every second in BOTH paths - the unchanged-file path too, or the word would stay STARTER until something else changed',
  /s\.alive = snap\.exists && gatewayMayBeAlive\(pidAlive: processAlive\(snap\.pid\), heartbeatAt: lastHeartbeat, now: Double\(nowMs\(\)\)\)/.test(lean)
  && /s\.ranLong = gatewayRanLong\(startedAt: snap\.startedAt, now: Double\(nowMs\(\)\)\)/.test(lean)
  && /s\.alive = gatewayMayBeAlive\(pidAlive: processAlive\(s\.pid\), heartbeatAt: s\.heartbeatAt, now: Double\(nowMs\(\)\)\)/.test(refresh)
  && /s\.ranLong = gatewayRanLong\(startedAt: s\.startedAt, now: Double\(nowMs\(\)\)\)/.test(refresh), lean.slice(0, 400));
check('CN5 status.json\'s `startedAt` and `tunnel.lastProbeOkAt` are read, and the probe\'s time (it moves every 20 s) is not a reason to redraw the window',
  /s\.startedAt = num\(d\["startedAt"\]\)/.test(refresh) && /s\.lastProbeOkAt = num\(t\["lastProbeOkAt"\]\)/.test(refresh)
  && /same\.lastProbeOkAt = snap\.lastProbeOkAt/.test(refresh));
const stateJs = readFileSync(join(ROOT, 'mcp-server/remote/state.js'), 'utf8'), gatewayJs = readFileSync(join(ROOT, 'mcp-server/remote/gateway.js'), 'utf8');
check('CN5 the gateway writes both fields under those names (state.js Status: startedAt: Date.now(); gateway.js: tunnel.lastProbeOkAt) and PROTOCOL.md §4 lists them',
  /startedAt: Date\.now\(\), heartbeatAt: 0/.test(stateJs) && /lastProbeOkAt: Date\.now\(\)/.test(gatewayJs)
  && /"startedAt": 0, "heartbeatAt": 0/.test(readFileSync(join(ROOT, 'mcp-server/remote/PROTOCOL.md'), 'utf8')) && /"lastProbeOkAt": 0/.test(readFileSync(join(ROOT, 'mcp-server/remote/PROTOCOL.md'), 'utf8')));
// every place that switches over the word: a `switch` on .conn or a `case .starting` anywhere in the panel must also name .notResponding
const all = readdirSync(SRC).filter(f => f.endsWith('.swift')).map(f => [f, src(f).replace(/\/\/.*$/gm, '')]);
const staging = all.filter(([f, t]) => f !== 'ConnLogic.swift' && /\.starting\b/.test(t)).map(([f]) => f);
check('CN5 every file that names `.starting` also names `.notResponding` (nothing that used to happen on STARTER silently skips the new word)',
  staging.length >= 1 && staging.every(f => /\.notResponding\b/.test(all.find(([g]) => g === f)[1])), staging.join(','));
check('CN5 the one switch over the word in the panel is exhaustive in the source: online, starting, notResponding, offline', (header.match(/case \.(online|starting|notResponding|offline):/g) || []).length === 4, J(header.match(/case \.\w+:/g)));

// ---------- CN6: every test that compiles Panel.swift also compiles ConnLogic.swift ----------
{ // a test compiles Panel.swift when its list of files has Control.swift and then Panel.swift (all of them do - Panel.swift needs Control.swift);
  // a test that only READS Panel.swift as text, or names it in a comparison, does not
  const lists = readdirSync(join(ROOT, 'test')).filter(f => f.endsWith('.mjs') && f !== 'remote-panel-conn.mjs')
    .filter(f => { const t = readFileSync(join(ROOT, 'test', f), 'utf8'); return /Control\.swift['"][^\n]{0,60}Panel\.swift['"]/.test(t) && /swiftc/.test(t); });
  const missing = lists.filter(f => !/['"](?:remote-panel\/Sources\/)?ConnLogic\.swift['"]/.test(readFileSync(join(ROOT, 'test', f), 'utf8')));
  check('CN6 every test that compiles Panel.swift also compiles ConnLogic.swift', lists.length >= 6 && missing.length === 0, `${lists.length} lists · missing: ${missing.join(', ') || 'none'}`); }

console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
