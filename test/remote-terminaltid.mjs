// Terminal access longer than 8 hours (the owner 25/11-2026: «jeg vil også gerne kunne give længere end 8 timer, fx ubegrænset
// eller 30 dage»): the panel offers 1, 2, 4, 8 and 24 hours, 7 and 30 days and «until I switch it off», each with Touch ID; the
// gateway keeps what the panel signed (no 12-h cut unless config.json terminalMaxHours sets a ceiling); and every place that
// shows the end names a true one - the date on a later day, «until you switch it off» for the open choice.
//   T1 config.json terminalMaxHours: no ceiling by default; a number is a ceiling (1-720 h); a typo is the old 12 h, never looser
//   T2 the gateway's Control keeps a signed end of 30 days and the open choice; nothing signed reaches past 1 January 2100;
//      a ceiling cuts; an unsigned switch-on is ignored, as before
//   T3 the words for the end (state.js terminalEnd): today the time, a later day the date and the time, the open choice null
//   T4 the board «Kontrolcenter» (control-board.js) in English and Danish, the permissions row, the gateway's own log line
//   T5 the panel's logic (remote-panel/Sources/TerminalLogic.swift, compiled alone with a harness): the choices, the end each
//      signs, what Touch ID asks, the line under the switch, and «never a later end than the gateway applies»
//   T6 the panel uses that logic (App.swift, Panel.swift), and the Swift and the JS name the same end for the open choice
//   T5/T6 R8 (9/12) BØR 1: the panel writes «off» for a platform the gateway shows off (its connection ended there, a ceiling ran
//      out) once the gateway has read the panel's latest write - so «until I switch it off» chosen again is a new end
// Pure: no gateway, no panel, no network; Swift is compiled into this test's own folder.
import './ryd-op.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

process.env.TZ = 'UTC';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_REMOTE_SRC || join(ROOT, 'mcp-server', 'remote');
const PANEL = join(ROOT, 'remote-panel', 'Sources');
const BASE = mkdtempSync(join(process.env.TMPDIR || '/tmp', 'cmcp-terminaltid-'));
process.env.CMCP_REMOTE_DIR = join(BASE, 'remote'); mkdirSync(process.env.CMCP_REMOTE_DIR, { recursive: true });   // never the live folder
const S = await import(join(SRC, 'state.js'));
const { boardModel } = await import(join(SRC, 'control-board.js'));
const { permissionModel } = await import(join(SRC, 'permissions.js'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const H = 3_600_000, DAY = 24 * H;
const NOW = Date.UTC(2026, 10, 25, 9, 46);   // 25 Nov 2026 09:46 UTC

// ---------- T1 ----------
const cfg = (v) => { writeFileSync(S.PATHS.config, JSON.stringify(v === undefined ? {} : { terminalMaxHours: v })); return S.loadConfig().terminalMaxHours; };
const t1 = { none: cfg(undefined), nul: cfg(null), empty: cfg(''), four: cfg(4), month: cfg(720), huge: cfg(99999), typo: cfg('abc'), zero: cfg(0) };
check('T1 config.json terminalMaxHours: no ceiling unless set (absent, null, empty) - the panel\'s choice is the period',
  t1.none === null && t1.nul === null && t1.empty === null, JSON.stringify(t1));
check('T1 ...a number is a ceiling between 1 and 720 h, and a value that is not a number is the old 12 h (a typo never loosens)',
  t1.four === 4 && t1.month === 720 && t1.huge === 720 && t1.typo === 12 && t1.zero === 12, JSON.stringify(t1));

// ---------- T2 ----------
const key = randomBytes(32);
let seq = 0;
const poll = (c, terminalUntil, signed = true) => {
  const p = { seq: ++seq, remoteEnabled: true, terminalUntil, stopEpoch: 0, revokedClients: [], approvals: {} };
  writeFileSync(S.PATHS.control, JSON.stringify(signed ? S.signPayload(key, p) : { payload: Buffer.from(JSON.stringify(p)).toString('base64') }));
  return c.poll();
};
const fresh = (maxTerminalMs) => { writeFileSync(S.PATHS.control, '{}'); seq = 0; const c = new S.Control({ key, maxTerminalMs }); c.baseline(); return c; };
{ const now = Date.now();
  const a = fresh(Infinity); poll(a, now + 30 * DAY);
  const b = fresh(Infinity); poll(b, S.TERMINAL_UNTIL_OFF);
  const c = fresh(Infinity); poll(c, S.TERMINAL_UNTIL_OFF + 365 * DAY);
  const d = fresh(12 * H); poll(d, now + 30 * DAY);
  const e = fresh(Infinity); poll(e, now + 30 * DAY, false);
  check('T2 the gateway keeps a signed end of 30 days, and the open choice exactly (1 January 2100)',
    a.terminalUntil === now + 30 * DAY && a.terminalOn() && b.terminalUntil === S.TERMINAL_UNTIL_OFF && b.terminalOn() && S.TERMINAL_UNTIL_OFF === Date.UTC(2100, 0, 1),
    `${a.terminalUntil - now} ms / ${b.terminalUntil}`);
  check('T2 ...nothing signed reaches past the open choice; a ceiling of 12 h still cuts 30 days; an unsigned switch-on is ignored',
    c.terminalUntil === S.TERMINAL_UNTIL_OFF && d.terminalUntil >= now + 12 * H - 5000 && d.terminalUntil <= Date.now() + 12 * H && e.terminalUntil === 0 && !e.terminalOn(),
    `${c.terminalUntil} / ${d.terminalUntil - now} / ${e.terminalUntil}`); }
// R8 F2a (25/11, MEASURED by the reader): the panel writes the whole file again for every revoke, deny or approval - with the
//    same end. With a ceiling, each write was «a later end» than the applied one: it restarted the ceiling and switched a run-out
//    terminal back on, without Touch ID. Only a NEW end the panel signed may switch it on.
{ const now = Date.now(), T30 = now + 30 * DAY;
  const c = fresh(12 * H); const ev1 = poll(c, T30); const cut = c.terminalUntil;
  const ev2 = poll(c, T30);                                   // a deny: the same end again
  const afterDeny = c.terminalUntil;
  c.terminalUntil = now - 1000;                               // the ceiling's end has passed
  const ev3 = poll(c, T30);                                   // a revoke: the same end again
  const stillOff = !c.terminalOn() && c.terminalUntil === now - 1000;
  const ev4 = poll(c, T30 + 60_000);                          // the owner picks a NEW period (Touch ID)
  check('T2 R8 F2a: the same signed end written again (a deny, a revoke) neither restarts a ceiling nor switches a run-out terminal on',
    ev1.some(e => e.type === 'terminal-on') && cut <= Date.now() + 12 * H && !ev2.some(e => e.type === 'terminal-on') && afterDeny === cut
    && !ev3.some(e => e.type === 'terminal-on') && stillOff, JSON.stringify({ ev1: ev1.map(e => e.type), ev2: ev2.map(e => e.type), ev3: ev3.map(e => e.type), stillOff }));
  check('T2 ...a NEW end the panel signs switches it on again (cut to the ceiling)', ev4.some(e => e.type === 'terminal-on') && c.terminalOn() && c.terminalUntil <= Date.now() + 12 * H, JSON.stringify(ev4.map(e => e.type))); }
{ const c = fresh(Infinity); const a = poll(c, S.TERMINAL_UNTIL_OFF); const b = poll(c, 0); const d = poll(c, S.TERMINAL_UNTIL_OFF);
  check('T2 ...«until I switch it off», off, and «until I switch it off» again: on, off, on (the same constant twice is two switch-ons)',
    a.some(e => e.type === 'terminal-on') && b.some(e => e.type === 'terminal-off') && d.some(e => e.type === 'terminal-on') && c.terminalUntil === S.TERMINAL_UNTIL_OFF,
    JSON.stringify([a, b, d].map(x => x.map(e => e.type)))); }

// ---------- T3 ----------
const t3 = [S.terminalEnd(NOW + 2 * H, NOW), S.terminalEnd(NOW + 30 * DAY, NOW), S.terminalEnd(S.TERMINAL_UNTIL_OFF, NOW), S.terminalEnd(NOW + 30 * DAY, NOW, 'da-DK'), S.terminalEnd(0, NOW)];
check('T3 the end in words: the time today, the date and the time on a later day, null for «until switched off», «-» for none',
  t3[0] === '11:46' && t3[1] === '25 Dec 09:46' && t3[2] === null && /^25\. dec\.? 09[.:]46$/.test(t3[3]) && t3[4] === '-', JSON.stringify(t3));

// ---------- T4 ----------
const bridge = { approvalsPending: () => [], mode: () => 'on', postbudAlive: () => false, queueOrder: () => [], recentDeliveries: () => [],
  resultOf: () => null, session: () => null, sessions: () => [] };
const line = (terminalUntil) => boardModel({ bridge, live: [], terminalUntil, now: NOW }).approvals.body.find(l => /^Terminal/.test(l));
const gemt = process.env.CMCP_LANGUAGE;
process.env.CMCP_LANGUAGE = 'en'; const en = [line(NOW + 2 * H), line(NOW + 30 * DAY), line(S.TERMINAL_UNTIL_OFF), line(0)];
process.env.CMCP_LANGUAGE = 'da'; const da = [line(NOW + 30 * DAY), line(S.TERMINAL_UNTIL_OFF)];
if (gemt === undefined) delete process.env.CMCP_LANGUAGE; else process.env.CMCP_LANGUAGE = gemt;
check('T4 the board «Kontrolcenter» names a true end: the time today, the date on a later day, «until you switch it off», «off»',
  en[0] === 'Terminal access: on until 11:46' && en[1] === 'Terminal access: on until 25 Dec 09:46'
  && en[2] === 'Terminal access: on until you switch it off' && en[3] === 'Terminal access: off', JSON.stringify(en));
check('T4 ...and in Danish', /^Terminal-adgang: tændt til 25\. dec\.? 09[.:]46$/.test(da[0]) && da[1] === 'Terminal-adgang: tændt, til du slår den fra', JSON.stringify(da));
const says = (terminalUntil) => permissionModel({ terminalUntil, now: NOW }).rows.find(r => r.id === 'terminal').says;
check('T4 the permissions row: «on until 11:46», «on until 25 Dec 09:46», «on until you switch it off»',
  says(NOW + 2 * H) === 'on until 11:46' && says(NOW + 30 * DAY) === 'on until 25 Dec 09:46' && says(S.TERMINAL_UNTIL_OFF) === 'on until you switch it off',
  [says(NOW + 2 * H), says(NOW + 30 * DAY), says(S.TERMINAL_UNTIL_OFF)].join(' | '));
const gw = readFileSync(join(SRC, 'gateway.js'), 'utf8'), tools = readFileSync(join(SRC, 'tools.js'), 'utf8');
check('T4 the gateway passes no ceiling unless config.json sets one, and logs the end with terminalEnd (the date, or «switched off»)',
  /maxTerminalMs: config\.terminalMaxHours == null \? Infinity : config\.terminalMaxHours \* 3600_000/.test(gw)
  // #1289: the line names the platform when the end is one platform's own
  && /detail: `terminal access on\$\{ev\.clientId === undefined \? '' : ` for \$\{oauth\.clientLabel\(ev\.clientId\)\}`\} until \$\{terminalEnd\(ev\.until\) \?\? 'switched off'\}`/.test(gw));
// the status a remote client reads (tools.js remote_status) said only the time, as the other places did; #1289: its OWN end
check('T4 ...and the status a remote client reads says the same end (tools.js terminal_access) - the caller\'s own platform',
  /terminal_access: on \? `on until \$\{terminalEnd\(control\.terminalUntilFor\(auth\?\.clientId\)\) \?\? 'switched off'\}`/.test(tools)
  && /const on = control\.terminalOnFor\(auth\?\.clientId\);/.test(tools)
  && !/terminalUntil\)\.toLocaleTimeString/.test(tools + gw));

// ---------- T5 ----------
const HAR = join(BASE, 'terminaltid-harness'), HSRC = join(BASE, 'harness.swift');
writeFileSync(HSRC, `import Foundation
@main struct Harness {
  static func main() {
    let now: Int64 = ${NOW}
    let utc = TimeZone(identifier: "UTC")!
    let out: [String: Any] = [
      "choices": terminalChoices.map { ["hours": $0.hours, "title": $0.title] as [String: Any] },
      "ends": terminalChoices.map { terminalEnd(hours: $0.hours, now: now) },
      "reasons": terminalChoices.map { terminalAskReason(hours: $0.hours) },
      "off": terminalUntilOff,
      "texts": [terminalOnText(until: now + ${2 * H}, now: now, timeZone: utc), terminalOnText(until: now + ${30 * DAY}, now: now, timeZone: utc),
                terminalOnText(until: terminalUntilOff, now: now, timeZone: utc)],
      "shown": [terminalShownUntil(own: 100, gateway: 50, gatewayFresh: true, gatewaySeq: 5, ownSeq: 5),
                terminalShownUntil(own: 100, gateway: 50, gatewayFresh: false, gatewaySeq: 5, ownSeq: 5),
                terminalShownUntil(own: 100, gateway: 0, gatewayFresh: true, gatewaySeq: 5, ownSeq: 5),
                terminalShownUntil(own: 100, gateway: 200, gatewayFresh: true, gatewaySeq: 5, ownSeq: 5),
                terminalShownUntil(own: 0, gateway: 50, gatewayFresh: true, gatewaySeq: 4, ownSeq: 5),
                terminalShownUntil(own: 100, gateway: 0, gatewayFresh: true, gatewaySeq: 4, ownSeq: 5)],
      "clear": [terminalEndsToClear(own: ["P": terminalUntilOff, "Q": now + 100, "R": now - 1, "S": terminalUntilOff], gateway: ["Q": now + 100, "S": now - 1],
                                    gatewayFresh: true, gatewaySeq: 5, ownSeq: 5, now: now),
                terminalEndsToClear(own: ["P": terminalUntilOff], gateway: [:], gatewayFresh: false, gatewaySeq: 5, ownSeq: 5, now: now),
                terminalEndsToClear(own: ["P": terminalUntilOff], gateway: [:], gatewayFresh: true, gatewaySeq: 4, ownSeq: 5, now: now),
                terminalEndsToClear(own: ["P": terminalUntilOff, "Q": now + 100], gateway: ["P": terminalUntilOff - 1, "Q": now + 50], gatewayFresh: true, gatewaySeq: 6, ownSeq: 5, now: now)]]
    print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), encoding: .utf8)!)
  }
}
`);
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-module-cache-path', join(BASE, 'swift-cache'),
  '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`, '-o', HAR, join(PANEL, 'TerminalLogic.swift'), join(PANEL, 'I18n.swift'), HSRC],   // 0.5.5: the words in the panel's language
  { stdio: ['ignore', 'ignore', 'inherit'], timeout: 300_000, env: { ...process.env, CLANG_MODULE_CACHE_PATH: join(BASE, 'clang-cache') } });
const R = JSON.parse(execFileSync(HAR, [], { encoding: 'utf8', timeout: 60_000 }).trim().split('\n').pop());
const HOURS = [1, 2, 4, 8, 24, 168, 720, 0];
check('T5 the panel offers 1, 2, 4, 8 and 24 hours, 7 and 30 days, and «Until I switch it off» - in that order',
  JSON.stringify(R.choices.map(c => c.hours)) === JSON.stringify(HOURS)
  && JSON.stringify(R.choices.map(c => c.title)) === JSON.stringify(['1 hour', '2 hours', '4 hours', '8 hours', '24 hours', '7 days', '30 days', 'Until I switch it off']),
  JSON.stringify(R.choices));
check('T5 ...each choice signs exactly its own end, and «until I switch it off» signs the gateway\'s own end for it',
  JSON.stringify(R.ends) === JSON.stringify(HOURS.map(h => h ? NOW + h * H : S.TERMINAL_UNTIL_OFF)) && R.off === S.TERMINAL_UNTIL_OFF, JSON.stringify(R.ends));
check('T5 ...Touch ID asks with the period in the menu\'s words',
  R.reasons[0].endsWith('for 1 hour') && R.reasons[6].endsWith('for 30 days') && R.reasons[7].endsWith('until you switch it off')
  && R.reasons.every(r => r.startsWith('turn on terminal, Claude Code and Codex for remote AI clients ')), R.reasons.join(' | '));
check('T5 ...the line under the switch: the time today, the date on a later day, «until you switch it off»',
  JSON.stringify(R.texts) === JSON.stringify(['On until 11:46', 'On until 25 Dec, 09:46', 'On until you switch it off']), JSON.stringify(R.texts));
check('T5 ...the end shown: the gateway\'s once it has read the panel\'s latest write - 0 included, so a ceiling\'s end that has passed shows «Off» (R8 F2b) - never later than the gateway\'s; until then the panel\'s own',
  JSON.stringify(R.shown) === JSON.stringify([50, 100, 0, 100, 0, 100]), JSON.stringify(R.shown));
check('T5 R8 BØR 1: the panel clears its own end for a platform the gateway shows off (none, or one that has passed) while its own lies ahead - only once the gateway has read the panel\'s latest write, never one the gateway shows on',
  JSON.stringify(R.clear) === JSON.stringify([['P', 'S'], [], [], []]), JSON.stringify(R.clear));

// ---------- T6 ----------
const app = readFileSync(join(PANEL, 'App.swift'), 'utf8'), panel = readFileSync(join(PANEL, 'Panel.swift'), 'utf8'), tl = readFileSync(join(PANEL, 'TerminalLogic.swift'), 'utf8');
// #1289: per platform - each row under Connected clients has its own switch and menu; the panel signs the end in that
//    platform's entry (terminalByClient) and Touch ID names the platform; the end shown is that platform's
check('T6 the panel uses the logic: the menu is terminalChoices, the line is terminalOnText, the switch signs terminalEnd and asks terminalAskReason, the end shown is terminalShownUntil - per platform',
  /ForEach\(terminalChoices, id: \\\.self\) \{ ch in Text\(ch\.title\)\.tag\(ch\.hours\) \}/.test(app) && /terminalOnText\(until: panel\.terminalUntil\(for: c\), now: nowMs\(\)\)/.test(app)
  && !/Text\("8 hours"\)/.test(app) && /authenticate\(terminalAskReason\(hours: hours, platform: c\.touchName\)\)/.test(panel) && /var touchName: String \{ "\\\(kind\) \(\\\(id\.prefix\(8\)\)\)" \}/.test(panel)
  && /\$0\.terminalUntil = 0; \$0\.terminalByClient\[c\.id\] = terminalEnd\(hours: hours, now: nowMs\(\)\)/.test(panel)
  && /terminalShownUntil\(own: control\.terminalByClient\[c\.id\] \?\? 0, gateway: snap\.terminalByClient\[c\.id\] \?\? 0, gatewayFresh: snap\.fresh,\s+gatewaySeq: snap\.controlSeq, ownSeq: control\.seq\)/.test(panel)
  && /panel\.setTerminal\(c, on: \$0, hours: hoursFor\[c\.id\] \?\? 2\)/.test(app) && !/\$0\.terminalUntil = terminalEnd/.test(panel));
check('T6 R8 BØR 1: the panel writes «off» for those platforms on every read of the gateway\'s status, only with its own gateway (it signs the write)',
  /func clearEndedTerminal\(\) \{\n\s+guard hasKey else \{ return \}\n\s+let ids = terminalEndsToClear\(own: control\.terminalByClient, gateway: snap\.terminalByClient, gatewayFresh: snap\.fresh,\s+gatewaySeq: snap\.controlSeq, ownSeq: control\.seq, now: nowMs\(\)\)\n\s+guard !ids\.isEmpty else \{ return \}\n\s+mutate\(waitForLock: false\) \{ for id in ids \{ \$0\.terminalByClient\[id\] = nil \} \}/.test(panel)
  && /if same != snap \{ snap = s;[^\n]*\n\s+clearEndedTerminal\(\)/.test(panel));
check('T6 R8 F1: Remote off ends Terminal access in the panel\'s own state, and a new gateway starts with it off (behaviour: remote-panel-quit.mjs T) - for every platform',
  /mutate \{ \$0\.remoteEnabled = false; \$0\.terminalUntil = 0; \$0\.terminalByClient = \[:\] \}\n\s+terminateChild\(\)/.test(panel)
  && /control\.terminalUntil = 0\n\s+control\.terminalByClient = \[:\][^\n]*\n(?:\s+control\.keepRequests = \[:\][^\n]*\n)?\s+child = p; stdinPipe = pipe; key = k/.test(panel)
  && /func revoke\(_ c: ClientRow\) \{ mutate \{ if !\$0\.revokedClients\.contains\(c\.id\) \{ \$0\.revokedClients\.append\(c\.id\) \}; \$0\.terminalByClient\[c\.id\] = nil \} \}/.test(panel));
// R8 follow-up (25/11): five tests compile Panel.swift with a fixed list of files; Panel.swift now needs TerminalLogic.swift, and
//    every list missed it. Each test that compiles Panel.swift must list it too.
{ const { readdirSync } = await import('node:fs');
  const lists = readdirSync(join(ROOT, 'test')).filter(f => f.endsWith('.mjs') && f !== 'remote-terminaltid.mjs')
    // a file that only READS Panel.swift as text (readFileSync(join(…, 'Panel.swift')), or its own `read` helper for exactly that) compiles nothing of it
    .filter(f => { const src = readFileSync(join(ROOT, 'test', f), 'utf8');
      const readsOnly = src.includes("const read = (f) => readFileSync(join(SRC, f), 'utf8');") ? src.replace(/\bread\('Panel\.swift'\)/g, '') : src;
      const t = readsOnly.replace(/readFileSync\(join\([^()]*['"](?:remote-panel\/Sources\/)?Panel\.swift['"]\)/g, '');
      if (!/['"](?:remote-panel\/Sources\/)?Panel\.swift['"]/.test(t) || !/swiftc/.test(t)) return false;
      // a test whose only compile of the panel is the whole source folder takes TerminalLogic.swift with it: no list to miss it in
      return !(/\.\.\.readdirSync\(SRC\)\.filter\(f => f\.endsWith\('\.swift'\)\)(?:\.sort\(\))?\.map\(f => join\(SRC, f\)\)/.test(t) && !/Control\.swift['"][^\n]{0,60}Panel\.swift['"]/.test(t)); });
  const missing = lists.filter(f => !/['"](?:remote-panel\/Sources\/)?TerminalLogic\.swift['"]/.test(readFileSync(join(ROOT, 'test', f), 'utf8')));
  check('T6 ...every test that compiles Panel.swift also compiles TerminalLogic.swift', lists.length >= 5 && missing.length === 0, `${lists.length} lists · missing: ${missing.join(', ') || 'none'}`); }
check('T6 ...and the Swift and the JS name the same end for «until I switch it off»',
  Number((tl.match(/let terminalUntilOff: Int64 = ([\d_]+)/)?.[1] || '').replace(/_/g, '')) === S.TERMINAL_UNTIL_OFF);

// ---------- T7 (#1289: «individuelt styrede tilladelser» - Terminal access per platform) ----------
// The owner 25/11 (#1289): one connection to every AI platform, each with its own permissions; grokbot (Cursor's agents) «until
// I remove it». A long end in the shared switch would give ChatGPT and Claude the same - so each platform has its own entry.
const pollP = (c, extra, signed = true) => {
  const p = { seq: ++seq, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals: {}, ...extra };
  writeFileSync(S.PATHS.control, JSON.stringify(signed ? S.signPayload(key, p) : { payload: Buffer.from(JSON.stringify(p)).toString('base64') }));
  return c.poll();
};
const types = (evs) => evs.map(e => e.type + (e.clientId ? ':' + e.clientId : ''));
{ const now = Date.now(), A = 'client-cursor-a', B = 'client-chatgpt-b';
  const c = fresh(Infinity); const ev = pollP(c, { terminalByClient: { [A]: now + 2 * H } });
  check('T7 one platform switched on: A has Terminal access, B has none - and «any» (the Mac\'s own readers) says on',
    c.terminalOnFor(A) && !c.terminalOnFor(B) && c.terminalOn() && c.terminalUntilFor(B) === 0 && ev.some(e => e.type === 'terminal-on' && e.clientId === A),
    JSON.stringify({ A: c.terminalOnFor(A), B: c.terminalOnFor(B), any: c.terminalOn(), ev: types(ev) }));
  check('T7 ...a call without a client id has no Terminal access (null, empty)', !c.terminalOnFor(null) && !c.terminalOnFor('') && !c.terminalOnFor(undefined));
  const ev2 = pollP(c, { terminalUntil: S.TERMINAL_UNTIL_OFF, terminalByClient: { [A]: now + 2 * H } });
  check('T7 ...in the per-platform form the shared end switches nobody on (B stays off, no new switch-on)',
    !c.terminalOnFor(B) && c.terminalUntil === 0 && !ev2.some(e => e.type === 'terminal-on'), JSON.stringify(types(ev2)));
  const ev3 = pollP(c, { terminalByClient: { [A]: now + 2 * H, [B]: now + 30 * DAY } });
  check('T7 ...B gets its own end without touching A\'s', c.terminalOnFor(B) && c.terminalUntilFor(B) === now + 30 * DAY && c.terminalUntilFor(A) === now + 2 * H
    && types(ev3).join() === `terminal-on:${B}`, JSON.stringify(types(ev3)));
  const ev4 = pollP(c, { terminalByClient: { [B]: now + 30 * DAY } });
  check('T7 ...A taken away (missing from the map): A off at once, B untouched', !c.terminalOnFor(A) && c.terminalOnFor(B) && types(ev4).join() === `terminal-off:${A}`, JSON.stringify(types(ev4)));
  const ev5 = pollP(c, { terminalByClient: { [A]: now + 9 * H, [B]: now + 30 * DAY } }, false);
  check('T7 ...an unsigned switch-on for a platform is ignored (and said so)', !c.terminalOnFor(A) && ev5.some(e => e.type === 'unsigned'), JSON.stringify(types(ev5)));
  const ev6 = pollP(c, { terminalUntil: 0 }, false);
  check('T7 ...a write without the per-platform map (STOP from cli.js, an older writer) ends every platform\'s access, also unsigned',
    !c.terminalOnFor(B) && !c.terminalOn() && types(ev6).includes(`terminal-off:${B}`), JSON.stringify(types(ev6))); }
{ const now = Date.now(), A = 'client-a', B = 'client-b';
  const c = fresh(Infinity); pollP(c, { terminalByClient: { [A]: S.TERMINAL_UNTIL_OFF, [B]: now + 2 * H } });
  const ev = pollP(c, { terminalByClient: { [A]: S.TERMINAL_UNTIL_OFF, [B]: now + 2 * H }, revokedClients: [A] });
  const back = pollP(c, { terminalByClient: { [A]: S.TERMINAL_UNTIL_OFF + 0, [B]: now + 2 * H }, revokedClients: [A] });
  const again = pollP(c, { terminalByClient: { [A]: now + 3 * H, [B]: now + 2 * H }, revokedClients: [A] });
  check('T7 Revoke ends that platform\'s Terminal access at once, and no signed end switches a revoked platform on again',
    types(ev).includes('revoke:' + A) && types(ev).includes('terminal-off:' + A) && !c.terminalOnFor(A) && c.terminalOnFor(B)
    && !back.some(e => e.type === 'terminal-on') && !again.some(e => e.type === 'terminal-on') && !c.terminalOnFor(A),
    JSON.stringify({ ev: types(ev), back: types(back), again: types(again) })); }
{ const now = Date.now(), A = 'client-a';
  const c = fresh(Infinity); pollP(c, { terminalByClient: { [A]: S.TERMINAL_UNTIL_OFF } });
  const off = pollP(c, { remoteEnabled: false, terminalByClient: { [A]: S.TERMINAL_UNTIL_OFF } });
  const on = pollP(c, { remoteEnabled: true, terminalByClient: { [A]: S.TERMINAL_UNTIL_OFF } });
  const onA = c.terminalOnFor(A);                                                     // after Remote on with the same end: still off
  const fresh2 = pollP(c, { remoteEnabled: true, terminalByClient: { [A]: S.TERMINAL_UNTIL_OFF - 60_000 } });
  check('T7 Remote off ends every platform\'s Terminal access; Remote on with the same ends does not bring it back (R8 F1)',
    off.some(e => e.type === 'remote-off') && on.some(e => e.type === 'remote-on') && !on.some(e => e.type === 'terminal-on') && fresh2.some(e => e.type === 'terminal-on')
    && !onA, JSON.stringify({ off: types(off), on: types(on), fresh2: types(fresh2), onA }));
  const off2 = pollP(c, { remoteEnabled: false, terminalByClient: {} });
  const whileOff = pollP(c, { remoteEnabled: false, terminalByClient: { [A]: now + 5 * H } });   // picked while Remote is off
  const on2 = pollP(c, { remoteEnabled: true, terminalByClient: { [A]: now + 5 * H } });
  check('T7 ...a period signed while Remote is off switches nothing on, then or after Remote on (the owner picks it again)',
    off2.some(e => e.type === 'remote-off') && !whileOff.some(e => e.type === 'terminal-on') && on2.some(e => e.type === 'remote-on')
    && !on2.some(e => e.type === 'terminal-on') && !c.terminalOnFor(A), JSON.stringify({ whileOff: types(whileOff), on2: types(on2) })); }
{ const now = Date.now(), A = 'client-a', B = 'client-b', T30 = now + 30 * DAY;
  const c = fresh(12 * H); const e1 = pollP(c, { terminalByClient: { [A]: T30 } }); const cutA = c.terminalUntilFor(A);
  const e2 = pollP(c, { terminalByClient: { [A]: T30 } });                         // a deny: the same map again
  c.terminalByClient.set(A, now - 1000);                                           // A's ceiling has run out
  const e3 = pollP(c, { terminalByClient: { [A]: T30, [B]: now + 2 * H } });       // B switched on; A's end the same
  const afterE3 = { A: c.terminalOnFor(A), B: c.terminalOnFor(B) };
  const e4 = pollP(c, { terminalByClient: { [A]: T30 + 60_000, [B]: now + 2 * H } });
  check('T7 R8 F2a per platform: the same signed end again neither restarts A\'s ceiling nor switches a run-out A on - not even when B is switched on',
    e1.some(e => e.type === 'terminal-on') && cutA <= Date.now() + 12 * H && !e2.some(e => e.type === 'terminal-on')
    && types(e3).join() === `terminal-on:${B}` && !afterE3.A && afterE3.B, JSON.stringify({ e2: types(e2), e3: types(e3), afterE3 }));
  check('T7 ...a NEW end for A switches A on again, cut to the ceiling', types(e4).join() === `terminal-on:${A}` && c.terminalOnFor(A) && c.terminalUntilFor(A) <= Date.now() + 12 * H, JSON.stringify(types(e4)));
  const d = fresh(Infinity); const a1 = pollP(d, { terminalByClient: { [A]: S.TERMINAL_UNTIL_OFF } }); const a2 = pollP(d, { terminalByClient: {} });
  const a3 = pollP(d, { terminalByClient: { [A]: S.TERMINAL_UNTIL_OFF } });
  check('T7 ...«until I switch it off», off and «until I switch it off» again for one platform: on, off, on',
    a1.some(e => e.type === 'terminal-on') && types(a2).join() === `terminal-off:${A}` && a3.some(e => e.type === 'terminal-on') && d.terminalOnFor(A), JSON.stringify([a1, a2, a3].map(types))); }
{ const who = [{ label: 'Cursor (abcd1234)', until: NOW + 2 * H }, { label: 'ChatGPT (ffee0011)', until: S.TERMINAL_UNTIL_OFF }, { label: 'Claude (00000000)', until: NOW - 1 }];
  const gem = process.env.CMCP_LANGUAGE; process.env.CMCP_LANGUAGE = 'en';
  const body = boardModel({ bridge, live: [], terminalUntil: S.TERMINAL_UNTIL_OFF, terminalWho: who, now: NOW }).approvals.body.filter(l => /^Terminal/.test(l));
  process.env.CMCP_LANGUAGE = 'da';
  const daBody = boardModel({ bridge, live: [], terminalUntil: S.TERMINAL_UNTIL_OFF, terminalWho: who, now: NOW }).approvals.body.filter(l => /^Terminal/.test(l));
  if (gem === undefined) delete process.env.CMCP_LANGUAGE; else process.env.CMCP_LANGUAGE = gem;
  check('T7 the board names each platform with its own end (a run-out one is left out), in English and Danish',
    body.join(' | ') === 'Terminal access · Cursor (abcd1234): on until 11:46 | Terminal access · ChatGPT (ffee0011): on until you switch it off'
    && daBody[1] === 'Terminal-adgang · ChatGPT (ffee0011): tændt, til du slår den fra' && daBody.length === 2, JSON.stringify([body, daBody])); }
{ const toolsSrc = readFileSync(join(SRC, 'tools.js'), 'utf8'), gwSrc = readFileSync(join(SRC, 'gateway.js'), 'utf8'), stSrc = readFileSync(join(SRC, 'state.js'), 'utf8');
  const anyCalls = toolsSrc.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /\.terminalOn\(/.test(l));
  const inWhy = anyCalls.length === 1 && /const on = !c \|\| \(clientId === undefined \? c\.terminalOn\(\) : c\.terminalOnFor\(clientId\)\);/.test(anyCalls[0][1]);
  check('T7 tools.js never asks «any platform»: its one terminalOn() is the text in postbudWhy, every gate asks the caller\'s own (terminalOnFor)',
    inWhy && (toolsSrc.match(/terminalOnFor\(auth\?\.clientId\)/g) || []).length >= 5 && /own\?\.terminal && !control\.terminalOnFor\(auth\?\.clientId\)/.test(toolsSrc),
    JSON.stringify(anyCalls.map(([n, l]) => `${n}: ${l.trim().slice(0, 90)}`)));
  check('T7 the gateway stops a job when ITS platform\'s access ends, and STOP writes the per-platform map empty',
    /if \(j\.cancelled \|\| control\.terminalOnFor\(j\.clientId, now\)\) continue;/.test(gwSrc) && /ev\.clientId === undefined \|\| j\.clientId === ev\.clientId/.test(gwSrc)
    && /terminalUntil: 0, terminalByClient: \{\},/.test(stSrc)); }

// ---------- T8 (R9 F1): the bridge's own Terminal gate reads the per-platform form ----------
// bridge.js gated({ terminal: true }) holds the postbud's wake and reopen and bridge_open_visible. It read only the file's SHARED
// end, which the panel now always writes 0 - so it held for every platform while status said on. The real Bridge, real files.
{ const { Bridge } = await import(join(SRC, 'bridge.js'));
  S.setGatewayIdentity({ runId: 't8-run' });
  const dir = process.env.CMCP_REMOTE_DIR, now = Date.now();
  const status = (extra) => writeFileSync(join(dir, 'status.json'), JSON.stringify({ pid: process.pid, runId: 't8-run', panelPid: process.ppid, port: 4242,
    remoteEnabled: true, stopEpochSeen: 0, controlSeq: 7, heartbeatAt: now, ...extra }));
  const ctl = (extra) => writeFileSync(join(dir, 'control.json'), JSON.stringify({ payload: Buffer.from(JSON.stringify({ v: 1, seq: 7, remoteEnabled: true,
    stopEpoch: 0, revokedClients: [], approvals: {}, ...extra })).toString('base64'), sig: '00' }));
  const b = new Bridge(dir);
  const gate = () => { const ok = b.gated(() => true, { terminal: true }); return { ok: ok === true, hold: b.lastGate?.hold ?? null }; };
  status({ terminalUntil: now + H }); ctl({ terminalUntil: now + H }); const A = gate();
  status({ terminalUntil: now + H, terminalByClient: { c_a: now + H } }); ctl({ terminalUntil: 0, terminalByClient: { c_a: now + H } }); const B = gate();
  status({ terminalUntil: 0, terminalByClient: {} }); ctl({ terminalUntil: 0, terminalByClient: {} }); const C = gate();
  status({ terminalUntil: now + H, terminalByClient: { c_a: now + H } }); ctl({ terminalUntil: 0, terminalByClient: {} }); const D = gate();
  status({ terminalUntil: 0, terminalByClient: {} }); ctl({ terminalUntil: 0, terminalByClient: { c_a: now + H } }); const E = gate();   // mini-round: the gateway says off
  b.close?.();
  check('T8 R9 F1: the bridge\'s Terminal gate lets the queue run when ONE platform has Terminal access in the per-platform form (as in the shared form)',
    A.ok && B.ok, JSON.stringify({ A, B }));
  check('T8 ...and holds when no platform has it, also when the file has switched off before the gateway noticed',
    !C.ok && C.hold === 'Terminal access is off' && !D.ok && D.hold === 'Terminal access is off' && !E.ok && E.hold === 'Terminal access is off', JSON.stringify({ C, D, E })); }

console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
