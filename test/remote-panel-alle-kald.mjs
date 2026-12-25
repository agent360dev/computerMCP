// A2 / D12: «Alle kald» under «Fejl og advarsler» - the overview of every call that goes to and from the gateway (the owner, 21/12-2026
// 11.22: «et overblik inden i fejl og advarsler der viser alle requests der kommer så vi kan se hvad der sendes frem og tilbage for
// computermcp»). The plan's row: program, tool, outcome, time, size in and out, newest first; the filters ChatGPT, Claude, Lokal,
// outcome and «Langsomme»; «Kopiér som fejlrapport» copies metadata only, never content; the panel's Row and parser read the new
// fields; «Recent activity» moves here from «Mere». The expectations below are written by hand, not derived from the code.
//   A0  the files carry what the part adds (names and places) - a missing name is a red line, not a compile error
//   A1  IssuesLogic.swift compiles ALONE (no L(): test/remote-panel-fejl.mjs compiles it by itself) and runs
//   A2  the program is the PLATFORM the gateway names (by the client's id, or by a name only when every client of that name has the
//       same platform) - never the name a client gave itself; the filters, the counts, newest first, ties keep their order
//   A3  the sizes («0,2 KB», «1,5 MB», «42 B»), the durations («12 ms», «0,4 s») and «–» for what is not said, in Danish and English
//   A4  the copied report: three header lines and one line per call, metadata only (a CallRow has no field for content)
//   A5  the pages: «Recent activity» is on «Fejl og advarsler», «Mere» holds «Tilladelser»; the two tabs and the filter names in
//       Danish and English; every L("...") text of IssuesView.swift and NavigationLogic.swift has English
//   A6  Panel.swift's Row and parser read ms, argBytes and resBytes of status.json `recent` (D11's names; read from state.js when it
//       is there), and nothing that draws the page reads the call's `detail`
//   A7  the whole panel typechecks with the tab (the view code is compiled nowhere else)
//   A8  «pending» and «removed» (oauth.js) are events, not failures: not under «Refused or failed», shown in words in both languages; an
//       outcome the panel does not know is «other», never the raw word. outcomeWord / shownCalls / shownCounts are taken from IssuesView.swift
//       and compiled with the harness (without shownCalls/shownCounts the page's own callList/callCounts stand in, so the old code is measured)
// Run: node test/remote-panel-alle-kald.mjs   Exit 0 = green - 1 = red (RØD: what is missing) - 2 = setup error.
// The logic files are compiled with a harness this test writes into its own work folder (no window, no net, no state folder).
// CMCP_PANEL_SOURCES points a mutation run at a copy of remote-panel/Sources.
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
process.on('uncaughtException', (e) => { console.error(`setup error: ${e && e.message}`); process.exit(2); });
// resolved BEFORE the check: a TMPDIR that is a link into the live folder is refused too
const TMP = realpathSync(process.env.TMPDIR || '/tmp');
if (/^(\/private)?\/tmp\//.test(TMP + '/') || TMP.includes('/.local/state/computer-mcp')) { console.error(`setup error: TMPDIR ${TMP} is not a private work folder`); process.exit(2); }
const BASE = realpathSync(mkdtempSync(join(TMP, 'alle-kald-')));
process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));
const J = JSON.stringify;
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'RØD:'} ${l}${!c && d ? ' - ' + String(d).slice(0, 700) : ''}`); if (!c) fails.push(l); };
const finish = () => { console.log(fails.length ? `\nRØD: ${fails.length} of ${checks} checks failed - ${fails.join(' | ')}` : `\nGRØN (${checks} checks)`); process.exit(fails.length ? 1 : 0); };

// ---------- A0: what the part adds, by name and place ----------
const FILE = (n) => join(SRC, n);
const read = (n) => readFileSync(FILE(n), 'utf8');
const missingFiles = ['IssuesLogic.swift', 'NavigationLogic.swift', 'I18n.swift', 'Panel.swift', 'IssuesView.swift', 'App.swift'].filter(n => !existsSync(FILE(n)));
if (missingFiles.length) { console.error(`setup error: ${missingFiles.join(', ')} missing in ${SRC}`); process.exit(2); }
const src = Object.fromEntries(['IssuesLogic.swift', 'NavigationLogic.swift', 'I18n.swift', 'Panel.swift', 'IssuesView.swift', 'App.swift'].map(n => [n, read(n)]));
const need = (file, re, what) => check(`A0 ${file}: ${what} findes`, re.test(src[file]), 'findes ikke');
for (const [re, w] of [[/\bstruct CallRow\b/, 'struct CallRow'], [/\bstruct KnownClient\b/, 'struct KnownClient'], [/\bfunc platformFor\(/, 'func platformFor('], [/\bfunc callRow\(/, 'func callRow('],
  [/\bfunc callList\(/, 'func callList('], [/\bfunc callCounts\(/, 'func callCounts('], [/\bfunc callSizeText\(/, 'func callSizeText('], [/\bfunc callDurationText\(/, 'func callDurationText('],
  [/\bfunc callsReport\(/, 'func callsReport('], [/\blet callFilterIds\b/, 'let callFilterIds'], [/\blet slowCallMs\b/, 'let slowCallMs']]) need('IssuesLogic.swift', re, w);
for (const [re, w] of [[/\benum IssuesTab\b/, 'enum IssuesTab'], [/\bfunc callFilterTitle\(/, 'func callFilterTitle(']]) need('NavigationLogic.swift', re, w);
for (const [re, w] of [[/\bstruct AllCallsView\b/, 'struct AllCallsView'], [/\bcallsReport\(/, 'callsReport('], [/\bcopyToPasteboard\(/, 'copyToPasteboard('], [/IssuesTab\.allCases/, 'IssuesTab.allCases'],
  [/\bcallFilterIds\b/, 'callFilterIds']]) need('IssuesView.swift', re, w);
check('A0 App.swift: «Recent activity» is no longer drawn under «Mere» (the case and «Seneste aktivitet» are gone)', !/case "Recent activity"/.test(src['App.swift']) && !/Seneste aktivitet/.test(src['App.swift']),
  'case "Recent activity" / «Seneste aktivitet» står der stadig');
// D15 (A5) puts «Åbn velkomsten igen» (WelcomeReopenRow) last under «Mere». When that part is in the tree (Velkomst.swift), the row is
// moved with the section, not lost: it stands in the «Tilladelser» case of App.swift, which is what «Mere» holds now.
const reopenKept = (app) => /case "Tilladelser":[\s\S]{0,400}WelcomeReopenRow\(\)/.test(app);
if (existsSync(FILE('Velkomst.swift'))) {
  check('A0 App.swift: the welcome sheet\'s «open again» row (D15) is still under «Mere», in the «Tilladelser» case', reopenKept(src['App.swift']),
    'WelcomeReopenRow() skal stå i case "Tilladelser": når case "Recent activity": fjernes');
}
// A6 (statically): Panel.swift's Row and its parser read the fields of `recent`
const rowBlock = (src['Panel.swift'].match(/struct Row\b[\s\S]*?\n\}/) || [''])[0];
const SIZE_KEYS = ['ms', 'argBytes', 'resBytes'];
// D11 (A1) writes the sizes of a call next to its other fields in state.js: when that file lists them (callSizes), every key it lists is read too
const callSizeKeys = (stateSrc) => { const m = stateSrc.match(/callSizes\s*=[^\n]*?\[((?:\s*'[A-Za-z]+'\s*,?)+)\s*\]/); return m ? [...m[1].matchAll(/'([A-Za-z]+)'/g)].map(x => x[1]) : null; };
const STATE = join(ROOT, 'mcp-server', 'remote', 'state.js');
const fromState = existsSync(STATE) ? callSizeKeys(readFileSync(STATE, 'utf8')) : null;
const keysRead = [...new Set([...SIZE_KEYS, ...(fromState || [])])];
for (const k of keysRead) {
  check(`A0 Panel.swift: Row has the field ${k} and the parser reads r["${k}"]`, new RegExp(`\\b${k}\\b`).test(rowBlock) && new RegExp(`\\["${k}"\\]`).test(src['Panel.swift']), `Row.${k} eller r["${k}"] findes ikke`);
}
check('A0 Panel.swift: the parser still reads the call\'s client, tool and outcome', ['client', 'tool', 'outcome'].every(k => new RegExp(`\\["${k}"\\]`).test(src['Panel.swift'])));
// calibration: the scan names a key state.js lists and Panel.swift does not read
check('A0 calibration: callSizes in state.js is read key by key', J(callSizeKeys("const callSizes = (e) => Object.fromEntries(['ms', 'argBytes', 'tokens'].filter(k => 1))")) === J(['ms', 'argBytes', 'tokens']) && callSizeKeys('nothing here') === null);
// the page draws no content: the call's `detail` (made from the tool's arguments) is read nowhere in the code of «Alle kald»
// from currentCallRows to the closing brace of AllCallsView (other parts add their own code to this file, after it)
const braced = (t, from) => { const o = t.indexOf('{', from); if (o < 0) return t.length; let d = 0, i = o; for (; i < t.length; i++) { if (t[i] === '{') d++; else if (t[i] === '}' && --d === 0) { i++; break; } } return i; };
const drawing = (() => { const iv = src['IssuesView.swift']; const a = iv.search(/@MainActor func currentCallRows\(/), b = iv.search(/struct AllCallsView\b/); return a < 0 || b < 0 ? '' : iv.slice(a, braced(iv, b)); })();
const readsDetail = (t) => /\.detail\b|\bdetail:/.test(t.replace(/\/\/[^\n]*/g, ''));
check('A0 IssuesView.swift: currentCallRows and AllCallsView never read the call\'s detail', drawing.length > 0 && !readsDetail(drawing), 'currentCallRows/AllCallsView læser detail (indhold)');
const crBody = drawing.slice(0, drawing.search(/struct AllCallsView\b/));
const dropsRows = (t) => /\.filter\s*[{(]|\bcompactMap\b|\.prefix\(|\.suffix\(|\.dropFirst|\.dropLast|\bguard\b/.test(t.replace(/\/\/[^\n]*/g, ''));
check('A0 IssuesView.swift: currentCallRows drops no call (only .map, no filter, no compactMap, no prefix)', crBody.length > 0 && !dropsRows(crBody), 'currentCallRows fjerner kald');
check('A0 calibration: the scan finds a planted filter on the calls', dropsRows('x.filter { $0.outcome != nil }.map { 1 }') && dropsRows('x.compactMap { $0 }') && !dropsRows('x.map { $0 } // .filter is never used'));
check('A0 calibration: the scan finds a planted .detail and detail:', readsDetail('Text(r.detail)') && readsDetail('callRow(detail: x)') && !readsDetail('// r.detail is never shown'));
// review b #6/#7 (SENERE 28, 22/12): a gateway row without a tool is «?», never its title (the title is «client · tool», so the client would
// stand twice); a whiteboard row shows the «actor · tool» and the outcome Whiteboard.swift took from the service - a refused whiteboard call is
// «refused», not «error», and the row is not «Board → whiteboard · actor · tool»
const noComments = (t) => t.replace(/\/\/[^\n]*/g, '');
const mapBlock = (t, name) => (new RegExp(`let ${name} = [\\s\\S]*?\\n    \\}\\n`).exec(t) || [''])[0];
const gatewayOk = (t) => { const b = noComments(mapBlock(t, 'gateway')); return b.length > 0 && /\btool: \$0\.tool,/.test(b) && !/\$0\.title/.test(b); };
const boardOk = (t) => { const b = noComments(mapBlock(t, 'board')); return b.length > 0 && /tool: \$0\.tool \?\? \$0\.title/.test(b) && /outcome: \$0\.outcome \?\? \(\$0\.ok \? "ok" : "error"\)/.test(b); };
check('A0 IssuesView.swift: a gateway row without a tool is «?», never its title (the client would stand twice)', gatewayOk(crBody), mapBlock(crBody, 'gateway'));
check('A0 IssuesView.swift: a whiteboard row shows its own tool and the outcome the service said (refused stays refused)', boardOk(crBody), mapBlock(crBody, 'board'));
check('A0 calibration: the two scans are red for the old code (tool ?? title on a gateway row; outcome ok/error only on a whiteboard row)',
  !gatewayOk('let gateway = x.map {\n        callRow(tool: $0.tool ?? $0.title, outcome: 1)\n    }\n') && gatewayOk('let gateway = x.map {\n        callRow(tool: $0.tool, outcome: 1)\n    }\n')
  && !boardOk('let board = x.map {\n        callRow(tool: $0.title, outcome: $0.ok ? "ok" : "error")\n    }\n')
  && boardOk('let board = x.map {\n        callRow(tool: $0.tool ?? $0.title, outcome: $0.outcome ?? ($0.ok ? "ok" : "error"))\n    }\n'));
const wbFile = FILE('Whiteboard.swift');
const wbRecent = existsSync(wbFile) ? (/w\.recent = [\s\S]*?\n            \}\n/.exec(readFileSync(wbFile, 'utf8')) || [''])[0] : '';
check('A0 Whiteboard.swift: a recent row carries its tool («actor · tool») and its outcome, as the service said them',
  wbRecent.includes('tool: "\\(s(r["actor"]) ?? "?") · \\(s(r["tool"]) ?? "?")", outcome: s(r["outcome"])'), wbRecent.slice(0, 500));
const fnBlock = (name) => { const i = src['IssuesLogic.swift'].search(new RegExp(`\\bfunc ${name}\\(`)); return i < 0 ? '' : src['IssuesLogic.swift'].slice(i, i + 900); };
check('A0 IssuesLogic.swift: callRow and callsReport take no detail (nothing to leak)', fnBlock('callRow').length > 0 && !/\bdetail\b/.test(fnBlock('callRow').split('{')[0]) && !/\bdetail\b/.test(fnBlock('callsReport').split('{')[0]), 'callRow/callsReport tager detail');
if (fails.length) finish();

// ---------- the logic is compiled with a harness this test writes itself ----------
const HARNESS = `import Foundation

// Compiled by test/remote-panel-alle-kald.mjs with IssuesLogic.swift, NavigationLogic.swift and I18n.swift - no window. Reads a JSON object
// (argument 1) and prints ONE JSON object: what the logic of «Alle kald» says, in the language CMCP_LANGUAGE chose.
func o<T>(_ x: T?) -> Any { x.map { $0 as Any } ?? NSNull() }
@main
struct AlleKaldHarness {
    static func main() {
        guard CommandLine.arguments.count > 1,
              let data = try? Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])),
              let inp = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { print("{}"); exit(3) }
        func str(_ d: [String: Any], _ k: String) -> String? { d[k] as? String }
        func num(_ d: [String: Any], _ k: String) -> Double? { (d[k] as? NSNumber)?.doubleValue }
        let clients: [KnownClient] = ((inp["clients"] as? [[String: Any]]) ?? []).map { KnownClient(id: str($0, "id") ?? "", name: str($0, "name") ?? "", kind: str($0, "kind") ?? "") }
        func row(_ d: [String: Any]) -> CallRow {
            callRow(id: str(d, "id") ?? "?", at: num(d, "at") ?? 0, client: str(d, "client"), clientId: str(d, "clientId"), platform: str(d, "platform"),
                    tool: str(d, "tool"), outcome: str(d, "outcome"), ms: num(d, "ms"), argBytes: num(d, "argBytes").map { Int($0) },
                    resBytes: num(d, "resBytes").map { Int($0) }, clients: (d["noClients"] as? Bool) == true ? [] : clients)
        }
        func j(_ c: CallRow) -> [String: Any] {
            ["id": c.id, "at": c.at, "program": c.program, "group": c.group.rawValue, "tool": c.tool, "outcome": c.outcome, "ms": o(c.ms), "bytesIn": o(c.bytesIn), "bytesOut": o(c.bytesOut)]
        }
        let rows = ((inp["calls"] as? [[String: Any]]) ?? []).map(row)
        let solo = ((inp["solo"] as? [[String: Any]]) ?? []).map(row)
        let danish = PanelLanguage.isDanish
        var lists: [String: Any] = [:]
        for f in callFilterIds { lists[f] = callList(rows, filter: f).map(\\.id) }
        let reportFilter = str(inp, "reportFilter") ?? "alle"
        let sizes = ((inp["sizes"] as? [Any]) ?? []).map { callSizeText(($0 as? NSNumber).map { Int(truncating: $0) }, danish: danish) }
        let durations = ((inp["durations"] as? [Any]) ?? []).map { callDurationText(($0 as? NSNumber).map { $0.doubleValue }, danish: danish) }
        let pf = ((inp["pf"] as? [[String: Any]]) ?? []).map { o(platformFor(clientId: str($0, "clientId"), client: str($0, "client"), clients: clients)) }
        for k in (inp["keys"] as? [String]) ?? [] { _ = L(da: k) }
        let probe = rows.first ?? solo.first
        let life = ((inp["life"] as? [[String: Any]]) ?? []).map(row)
        var shownLife: [String: Any] = [:]
        for f in callFilterIds { shownLife[f] = shownCalls(life, filter: f).map(\\.id) }
        let words = ((inp["outcomes"] as? [String]) ?? []).map { outcomeWord($0) }
        let out: [String: Any] = [
            "shownLife": shownLife, "lifeCounts": shownCounts(life), "words": words,
            "rows": rows.map(j), "solo": solo.map(j), "soloList": callList(solo, filter: "alle").map(\\.id), "lists": lists, "counts": callCounts(rows), "filterIds": callFilterIds, "slow": slowCallMs,
            "titles": callFilterIds.map { callFilterTitle($0) }, "tabs": IssuesTab.allCases.map { ["id": $0.rawValue, "title": $0.title] },
            "pages": PanelPage.allCases.map { ["id": $0.rawValue, "sections": $0.sections, "merged": $0.merged] },
            "old": oldPages.map { ["id": $0.id, "now": $0.now.rawValue] },
            "sizes": sizes, "durations": durations, "pf": pf,
            "report": callsReport(callList(rows, filter: reportFilter), filter: reportFilter, nowMs: num(inp, "nowMs") ?? 0),
            "labels": probe.map { Mirror(reflecting: $0).children.compactMap { $0.label } } ?? [],
            "missing": panelMissingEnglish(),
        ]
        print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), encoding: .utf8)!)
    }
}
`;
const ALONE = `import Foundation

// IssuesLogic.swift compiled by itself (it must not need L() or any other panel file)
@main
struct AloneHarness { static func main() { print(callSizeText(3100, danish: true), callList([], filter: "alle").count) } }
`;
const target = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`;
const swiftc = (out, files) => spawnSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', target, '-module-cache-path', join(BASE, 'swift-cache'), '-o', out, ...files],
  { encoding: 'utf8', timeout: 600_000 });
const compile = (what, out, files) => {
  const r = swiftc(out, files);
  if (r.error || r.status === null) { console.error(`setup error: swiftc did not run (${r.error ? r.error.message : 'timeout'})`); process.exit(2); }
  if (r.status !== 0) { console.log(`RØD: ${what} oversætter ikke - de første linjer:\n${String(r.stderr).split('\n').slice(0, 20).join('\n')}`); console.log(`\nRØD: 1 of ${checks + 1} checks failed - ${what} compile`); process.exit(1); }
};
writeFileSync(join(BASE, 'alone.swift'), ALONE);
writeFileSync(join(BASE, 'harness.swift'), HARNESS);
// the page's own functions for the outcomes, cut out of IssuesView.swift (it imports SwiftUI and the whole panel, so it cannot be compiled here)
const viewFunc = (name) => { const iv = src['IssuesView.swift']; const i = iv.search(new RegExp(`\\bfunc ${name}\\(`)); return i < 0 ? '' : iv.slice(i, braced(iv, i)); };
writeFileSync(join(BASE, 'view.swift'), ['import Foundation', viewFunc('outcomeWord'),
  viewFunc('shownCalls') || 'func shownCalls(_ r: [CallRow], filter: String) -> [CallRow] { callList(r, filter: filter) }',
  viewFunc('shownCounts') || 'func shownCounts(_ r: [CallRow]) -> [String: Int] { callCounts(r) }'].join('\n') + '\n');
const ALONE_BIN = join(BASE, 'alone'), H = join(BASE, 'harness');
compile('IssuesLogic.swift alone', ALONE_BIN, [FILE('IssuesLogic.swift'), join(BASE, 'alone.swift')]);
{ const r = spawnSync(ALONE_BIN, [], { encoding: 'utf8', timeout: 60_000 }); check('A1 IssuesLogic.swift compiles alone and runs', r.status === 0 && r.stdout.trim() === '3,1 KB 0', r.stdout + r.stderr); }
compile('the logic of «Alle kald» (IssuesLogic, NavigationLogic, I18n)', H, [FILE('IssuesLogic.swift'), FILE('NavigationLogic.swift'), FILE('I18n.swift'), join(BASE, 'view.swift'), join(BASE, 'harness.swift')]);

// ---------- the fixture (written by hand) ----------
const T0 = Date.UTC(2026, 11, 21, 10, 0, 0);
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const CLIENTS = [
  { id: 'c-chatgpt', name: 'ChatGPT', kind: 'ChatGPT' }, { id: 'c-claude', name: 'Claude', kind: 'Claude' }, { id: 'c-code', name: 'Claude Code', kind: 'Claude Code' },
  { id: 'c-cursor', name: 'Cursor', kind: 'Cursor / Grok Bot' }, { id: 'c-helper', name: 'Helper', kind: 'Other client' },   // a client that is none of the platforms
  { id: 'c-twin-a', name: 'Twin', kind: 'ChatGPT' }, { id: 'c-twin-b', name: 'Twin', kind: 'Other client' },                 // two clients, one name, two platforms
  { id: 'c-new', name: 'Mystery', kind: 'client' },                                                                             // a platform the gateway did not say
];
// what status.json `recent` holds: the client's own name (and from D11 the sizes); `detail` is made from the tool's arguments = content
const call = (id, dt, client, tool, outcome, ms, argBytes, resBytes, extra = {}) =>
  ({ id, at: T0 + dt, client, tool, outcome, ms, argBytes, resBytes, detail: `SECRET-DETAIL-${id}`, ...extra });
const CALLS = [
  call('a1', 1000, 'ChatGPT', 'computer_find', 'ok', 400, 200, 3100),
  call('a2', 2000, 'Claude', 'computer_screenshot', 'ok', 6200, 80, 1500000),
  call('a3', 3000, 'Claude Code', 'computer_type', 'refused', 12, 42, 1260),
  call('a4', 4000, 'Cursor', 'computer_click', 'error', 5000, 99, 0),
  call('a5', 5000, 'Helper', 'computer_find', 'ok', 100, 1000, 1000),
  call('a6', 6000, 'x', 'computer_apps', 'ok', 4999, 10, 20, { clientId: 'c-chatgpt' }),       // the id finds the client, whatever name it gave itself
  call('a7', 500, 'ChatGPT', 'computer_find', 'ok', null, null, null),                         // an old entry from before the sizes were written
  call('a8', 7000, 'Claude Code', 'computer_apps', 'ok', 30, 5, 60),
  call('a9', 8000, 'c-claude', 'computer_key', 'ok', 7000, 3, 3),                              // no client name: the id stands in the name's place
  call('a10', 8000, 'ChatGPT', 'computer_press', 'ok', 8, 7, 9),                               // the same time as a9: a9 stays first
  call('a11', 9000, 'Twin', null, 'ok', null, null, null),                                     // two platforms share the name: not guessed; no tool: «?»
  call('a12', 10000, 'Twin', 'computer_wait_for', 'error', 3, 300, 90, { clientId: 'c-twin-a' }),
];
const SOLO = [
  { id: 'w1', at: 1, client: 'Tavle', platform: 'Tavle', tool: 'ritning', outcome: 'ok', noClients: true },   // a whiteboard line names its own program
  { id: 's1', at: 2, client: 'ChatGPT', tool: 'computer_find', outcome: 'ok', noClients: true },             // no known clients: a name is never taken for the platform
  { id: 's2', at: 3, noClients: true },                                                                      // nothing said at all
];
const PF = [{ clientId: 'c-claude' }, { client: 'Claude' }, { client: 'Twin' }, { clientId: 'c-twin-b' }, { client: 'Mystery' }, { client: 'nobody' }, { clientId: 'nope', client: 'ChatGPT' }, {}];
const SIZES = [null, 0, 42, 99, 100, 200, 3100, 1260, 1500000, 12345678];
const DURATIONS = [null, 0, 12, 99, 400, 5000, 12345];
const NOW = T0 + 20000;
// every L("...") of the two files the part adds words to (the same scan the i18n test makes), asked for in English
const literalKeys = (text) => {
  const keys = []; const re = /(^|[^A-Za-z0-9_])L\("/g; let m;
  while ((m = re.exec(text))) {
    let i = m.index + m[0].length, key = '';
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\\' && text[i + 1] === '(') { let d = 1; i += 2; while (i < text.length && d > 0) { if (text[i] === '(') d++; else if (text[i] === ')') d--; i++; } key += '{}'; continue; }
      if (text[i] === '\\') { key += text[i + 1]; i += 2; continue; }
      key += text[i++];
    }
    keys.push(key);
  }
  return keys;
};
const KEYS = [...new Set([...literalKeys(src['IssuesView.swift']), ...literalKeys(src['NavigationLogic.swift'])])];
const INPUT = { clients: CLIENTS, calls: CALLS, solo: SOLO, pf: PF, sizes: SIZES, durations: DURATIONS, nowMs: NOW, reportFilter: 'udfald', keys: KEYS };
// A8: written by hand. oauth.js writes «pending» (a connection waits for the Mac) and «removed» (a registration made room); «cancelled» and
// «lent» stand for an outcome the panel does not know; l7 says nothing at all
const LIFE = ['pending', 'removed', 'refused', 'error', 'ok', 'cancelled', undefined].map((outcome, i) => call(`l${i + 1}`, 1000 * (i + 1), 'ChatGPT', 'connect', outcome, null, null, null));
INPUT.life = LIFE;
INPUT.outcomes = ['ok', 'refused', 'error', 'pending', 'removed', 'cancelled', 'lent', '?', 'raw-thing'];
const inFile = join(BASE, 'in.json'); writeFileSync(inFile, J(INPUT));
const run = (lang) => { const r = spawnSync(H, [inFile], { encoding: 'utf8', env: { ...process.env, CMCP_LANGUAGE: lang }, timeout: 60_000 });
  if (r.status !== 0) { console.error(`setup error: the harness failed (${r.status}) ${r.stderr}`); process.exit(2); }
  return JSON.parse(r.stdout.trim().split('\n').pop()); };
const DA = run('da'), EN = run('en');

// ---------- A2: the program, the filters, the counts, the order ----------
const PROGRAM = { a1: 'ChatGPT', a2: 'Claude', a3: 'Claude Code', a4: 'Cursor / Grok Bot', a5: 'Other client', a6: 'ChatGPT', a7: 'ChatGPT', a8: 'Claude Code', a9: 'Claude', a10: 'ChatGPT', a11: 'Twin', a12: 'ChatGPT' };
const GROUP = { a1: 'chatgpt', a2: 'claude', a3: 'lokal', a4: 'lokal', a5: 'andet', a6: 'chatgpt', a7: 'chatgpt', a8: 'lokal', a9: 'claude', a10: 'chatgpt', a11: 'andet', a12: 'chatgpt' };
const byId = Object.fromEntries((DA.rows || []).map(r => [r.id, r]));
const wrongProgram = Object.keys(PROGRAM).filter(id => byId[id]?.program !== PROGRAM[id] || byId[id]?.group !== GROUP[id]);
check('A2 the program is the platform the gateway names (by id, or by a name every client of that name shares), never the name the client chose', wrongProgram.length === 0,
  J(wrongProgram.map(id => [id, byId[id]?.program, byId[id]?.group, 'want', PROGRAM[id], GROUP[id]])));
check('A2 a call keeps what the gateway said: tool, outcome, time, sizes (an unsaid number stays unsaid, an unsaid tool is «?»)',
  byId.a2?.tool === 'computer_screenshot' && byId.a2?.outcome === 'ok' && byId.a2?.ms === 6200 && byId.a2?.bytesIn === 80 && byId.a2?.bytesOut === 1500000 && byId.a3?.outcome === 'refused'
  && byId.a7?.ms === null && byId.a7?.bytesIn === null && byId.a7?.bytesOut === null && byId.a11?.tool === '?', J([byId.a2, byId.a7, byId.a11]));
const SOLO_WANT = [['Tavle', 'andet', 'ritning', 'ok'], ['ChatGPT', 'andet', 'computer_find', 'ok'], ['?', 'andet', '?', '?']];
check('A2 a whiteboard line names its own program; without known clients a name is shown but never taken for ChatGPT; nothing said = «?»',
  J((DA.solo || []).map(r => [r.program, r.group, r.tool, r.outcome])) === J(SOLO_WANT), J(DA.solo));
check('A2 a call with nothing said (no outcome, tool or client) is still listed (as «?»), newest first - nothing is dropped from the list', J(DA.soloList) === J(['s2', 's1', 'w1']), J(DA.soloList));
const PF_WANT = ['Claude', 'Claude', null, 'Other client', null, null, 'ChatGPT', null];
check('A2 platformFor: the id finds the client; a name only when its clients agree; a platform the gateway did not say is no platform', J(DA.pf) === J(PF_WANT), J(DA.pf));
const WANT_LISTS = {
  alle: ['a12', 'a11', 'a9', 'a10', 'a8', 'a6', 'a5', 'a4', 'a3', 'a2', 'a1', 'a7'], udfald: ['a12', 'a4', 'a3'], chatgpt: ['a12', 'a10', 'a6', 'a1', 'a7'],
  claude: ['a9', 'a2'], lokal: ['a8', 'a4', 'a3'], langsomme: ['a9', 'a4', 'a2'],
};
const wrongLists = Object.keys(WANT_LISTS).filter(f => J(DA.lists?.[f]) !== J(WANT_LISTS[f]));
check('A2 the filters (all, outcome other than ok, ChatGPT, Claude, local, slow = 5 s or more), newest first, equal times keep their order', wrongLists.length === 0, J(wrongLists.map(f => [f, DA.lists?.[f], WANT_LISTS[f]])));
check('A2 the number beside each filter is the number of rows it shows', Object.entries({ alle: 12, udfald: 3, chatgpt: 5, claude: 2, lokal: 3, langsomme: 3 }).every(([f, n]) => DA.counts?.[f] === n) && Object.keys(DA.counts || {}).length === 6, J(DA.counts));
check('A2 the plan\'s five filters are all there, «Langsomme» starts at 5 seconds', ['chatgpt', 'claude', 'lokal', 'udfald', 'langsomme'].every(f => (DA.filterIds || []).includes(f)) && DA.slow === 5000, J([DA.filterIds, DA.slow]));
check('A2 the same in English (the logic does not depend on the language)', J(EN.lists) === J(DA.lists) && J(EN.counts) === J(DA.counts) && J(EN.pf) === J(DA.pf));

// ---------- A3: sizes and durations ----------
check('A3 Danish sizes: «–» · 0 B · 42 B · 99 B · 0,1 KB · 0,2 KB · 3,1 KB · 1,3 KB · 1,5 MB · 12,3 MB',
  J(DA.sizes) === J(['–', '0 B', '42 B', '99 B', '0,1 KB', '0,2 KB', '3,1 KB', '1,3 KB', '1,5 MB', '12,3 MB']), J(DA.sizes));
check('A3 English sizes: a point, not a comma', J(EN.sizes) === J(['–', '0 B', '42 B', '99 B', '0.1 KB', '0.2 KB', '3.1 KB', '1.3 KB', '1.5 MB', '12.3 MB']), J(EN.sizes));
check('A3 Danish durations: «–» · 0 ms · 12 ms · 99 ms · 0,4 s · 5,0 s · 12,3 s', J(DA.durations) === J(['–', '0 ms', '12 ms', '99 ms', '0,4 s', '5,0 s', '12,3 s']), J(DA.durations));
check('A3 English durations', J(EN.durations) === J(['–', '0 ms', '12 ms', '99 ms', '0.4 s', '5.0 s', '12.3 s']), J(EN.durations));

// ---------- A4: the copied report ----------
const WANT_REPORT = [
  'Computer MCP - call report (metadata only: no call content)',
  `Made: ${iso(NOW)} · filter: udfald · calls: 3 (newest first)`,
  'time | program | tool | outcome | duration | in | out',
  `${iso(T0 + 10000)} | ChatGPT | computer_wait_for | error | 3 ms | 0.3 KB | 90 B`,
  `${iso(T0 + 4000)} | Cursor / Grok Bot | computer_click | error | 5.0 s | 99 B | 0 B`,
  `${iso(T0 + 3000)} | Claude Code | computer_type | refused | 12 ms | 42 B | 1.3 KB`,
].join('\n');
check('A4 the report: three header lines and one line per call as shown, in English, times in UTC', DA.report === WANT_REPORT && EN.report === WANT_REPORT, J([DA.report, WANT_REPORT]));
check('A4 the report holds no content (nothing of the calls\' detail, a CallRow has no field for it)', !/SECRET-DETAIL/.test(DA.report + EN.report)
  && (DA.labels || []).length >= 8 && !(DA.labels || []).some(l => /detail|content|args?$|text|body|result|message|command/i.test(l)), J(DA.labels));

// ---------- A5: the pages, the tabs and the words ----------
const page = (id) => (DA.pages || []).find(p => p.id === id);
check('A5 «Fejl og advarsler» holds «Recent activity» after its three sections; «Mere» holds «Tilladelser» alone',
  J(page('fejl')?.sections) === J(['Alerts', 'Errors', 'Diagnostics', 'Recent activity']) && J(page('mere')?.sections) === J(['Tilladelser']), J([page('fejl'), page('mere')]));
check('A5 «Recent activity» is on exactly one page, and the other pages are as they were',
  (DA.pages || []).filter(p => p.sections.includes('Recent activity')).length === 1 && J(page('nu')?.sections) === J(['Connection requests', 'Chats']) && J(page('forbindelser')?.sections) === J(['Connected clients'])
  && J(page('tavle')?.sections) === J(['Whiteboard & TV']) && page('fejl')?.merged === true, J(DA.pages));
const OLD_WANT = { oversigt: 'nu', forbindelser: 'forbindelser', tilladelser: 'mere', chats: 'nu', tavle: 'tavle', aktivitet: 'fejl', fejl: 'fejl' };
check('A5 the old page «Aktivitet» now lives on «Fejl og advarsler»; the others are where they were', J(Object.fromEntries((DA.old || []).map(p => [p.id, p.now]))) === J(OLD_WANT), J(DA.old));
check('A5 two tabs, «Kræver handling» first (the page opens on what needs action), then «Alle kald»', J(DA.tabs) === J([{ id: 'handling', title: 'Kræver handling' }, { id: 'alleKald', title: 'Alle kald' }]), J(DA.tabs));
check('A5 the filter names in Danish', J(DA.titles) === J(['Alle', 'Afvist og fejl', 'ChatGPT', 'Claude', 'Lokal', 'Langsomme']), J(DA.titles));
check('A5 the tabs and the filter names in English', J(EN.tabs) === J([{ id: 'handling', title: 'Needs action' }, { id: 'alleKald', title: 'All calls' }]) && J(EN.titles) === J(['All calls', 'Refused or failed', 'ChatGPT', 'Claude', 'Local', 'Slow']), J([EN.tabs, EN.titles]));
check(`A5 every L("...") of IssuesView.swift and NavigationLogic.swift has English (${KEYS.length} texts asked for)`, KEYS.length >= 25 && Array.isArray(EN.missing) && EN.missing.length === 0, J(EN.missing));
check('A5 the words of the new tab are among the texts asked for', ['Kopiér som fejlrapport', 'Kun størrelser og udfald, aldrig indhold.', 'Ingen kald matcher dette filter.', 'Seneste kald ({}, højst 50)'].every(k => KEYS.includes(k)), J(KEYS.filter(k => /kald|rapport|indhold/i.test(k))));
// calibration: the scan reads a literal with a value in it as the panel does
check('A5 calibration: the key scan turns \\(...) into {} and finds the tab\'s title', J(literalKeys('Text(L("Seneste kald (\\(all.count), højst 50)")) + L("Udfald")')) === J(['Seneste kald ({}, højst 50)', 'Udfald']) && KEYS.includes('Alle kald'));
// the heading tells the truth about the list: the panel keeps the gateway's newest 50 calls (Panel.swift suffix(50), state.js MAX_RECENT)
check('A5 the list heading says «newest calls, at most 50» in Danish and English, and 50 is what the panel keeps',
  /L\("Seneste kald \(\\\(all\.count\), højst 50\)"\)/.test(src['IssuesView.swift']) && !/L\("Alle kald \(/.test(src['IssuesView.swift'])
  && /"Seneste kald \(\{\}, højst 50\)": "Latest calls \(\{\}, up to 50\)"/.test(src['I18n.swift']) && /\.suffix\(50\)/.test(src['Panel.swift']),
  'overskriften eller oversættelsen siger ikke «Seneste kald (N, højst 50)» / «Latest calls (N, up to 50)»');

// ---------- A8: the outcomes that are not failures, and the words ----------
const NOT_OK = ['l7', 'l6', 'l4', 'l3'];
check('A8 «pending» and «removed» are not under «Refused or failed» (refused, error, an unknown and an unsaid outcome still are)', J(DA.shownLife?.udfald) === J(NOT_OK) && J(EN.shownLife?.udfald) === J(NOT_OK), J([DA.shownLife?.udfald, 'want', NOT_OK]));
check('A8 the number beside «Refused or failed» is the number of rows it shows; «pending» and «removed» still stand under «All calls»',
  DA.lifeCounts?.udfald === 4 && DA.lifeCounts?.alle === 7 && J(DA.shownLife?.alle) === J(['l7', 'l6', 'l5', 'l4', 'l3', 'l2', 'l1']) && DA.lifeCounts?.chatgpt === 7, J([DA.lifeCounts, DA.shownLife?.alle]));
check('A8 «pending» and «removed» are said in Danish and English', J(DA.words?.slice(0, 5)) === J(['ok', 'afvist', 'fejl', 'venter', 'fjernet']) && J(EN.words?.slice(0, 5)) === J(['ok', 'refused', 'error', 'waiting', 'removed']), J([DA.words, EN.words]));
check('A8 an outcome the panel does not know is «andet» / «other», never the raw word', J(DA.words?.slice(5)) === J(Array(4).fill('andet')) && J(EN.words?.slice(5)) === J(Array(4).fill('other')), J([DA.words, EN.words]));
check('A8 the new words have English', Array.isArray(EN.missing) && EN.missing.length === 0, J(EN.missing));
const allCalls = noComments(drawing.slice(drawing.search(/struct AllCallsView\b/)));
check('A8 AllCallsView draws shownCalls / shownCounts and outcomeWord (never callList or callCounts of its own)',
  /shownCalls\(all, filter: filter\)/.test(allCalls) && /shownCounts\(all\)/.test(allCalls) && /outcomeWord\(c\.outcome\)/.test(allCalls) && !/\bcallList\(all\b|\bcallCounts\(all\b/.test(allCalls), 'AllCallsView bruger ikke shownCalls/shownCounts/outcomeWord');

check('A8 the raw word of an «other» outcome is only in the row\'s help text', /\.help\(outcomeWord\(c\.outcome\) == L\("andet"\) \? c\.outcome : ""\)/.test(allCalls), 'rækken har ingen hjælpetekst med det rå ord');

// ---------- A7: the whole panel typechecks (the view code of the tab is compiled nowhere else) - no window is opened ----------
{ const r = spawnSync('/usr/bin/xcrun', ['swiftc', '-typecheck', '-swift-version', '5', '-parse-as-library', '-target', target, '-module-cache-path', join(BASE, 'swift-cache'),
    ...readdirSync(SRC).filter(f => f.endsWith('.swift')).sort().map(f => join(SRC, f))], { encoding: 'utf8', timeout: 900_000 });
  if (r.error || r.status === null) { console.error(`setup error: swiftc -typecheck did not run (${r.error ? r.error.message : 'timeout'})`); process.exit(2); }
  check('A7 the whole panel typechecks with the tab (App.swift, Panel.swift, IssuesView.swift and the rest; no window is opened)', r.status === 0, String(r.stderr).split('\n').slice(0, 20).join('\n')); }
finish();
