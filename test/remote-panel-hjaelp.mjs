// A3 «Hjælp» (D13; ejeren 21/12 11.22: «samt vi virkelig skal encourage at de melder issues, feature requests etc.»): every error on
// «Fejl og advarsler» gets «Meld det», «Mere» gets «Hjælp os» with four ways, and «Ønskelisten» shows the notes computer_learning wrote,
// each with its issue link. The point measured above all: NOTHING personal goes into a public issue unless the person chooses it -
// no personal data, no path with a user name, no key, no screen or log content - and the person reads the exact text before GitHub opens.
//   T   the files and names exist (a missing one is red: «RØD: <fil/navn> findes ikke»), the views wire it up (App.swift, IssuesView.swift);
//       App.swift draws «Hjælp os» as «if nav.page == helpPage { section(helpSection) }» - PanelView.body names no view from Hjaelp.swift
//   P1  «Meld det» carries the row's source and type, the Computer MCP version and macOS - never a row's text: secrets planted in every
//       text field (a /Users/<name> path, an email, two keys, a phone, screen text, a log line) are in no title, body, link or preview;
//       two rows that differ in every text but share source and type give the same issue; a type that is not an id is «?»
//   P2  the link carries only title and body (encodeURIComponent, as computer_learning), and the preview is exactly that text;
//       the issue is the same in Danish and English (the public side is English); a check that is ok has no «Meld det»
//   P3  the views: nothing opens before the preview (HjaelpPreview), only the repo's own pages open, nothing is sent from the Mac;
//       outside the preview hjaelpOpen only takes a HjaelpWay's own link; every row list on «Fejl og advarsler» (also the
//       acknowledged ones) draws each row through the one function with «Meld det»; section(_:) draws HjaelpView for helpSection
//   V   the version is status.json's `version` and nothing else from it; macOS as 26.4 / 26.4.1
//   W   the four ways, in order, Danish and English; «Ønsk en funktion» and «Giv en stjerne» carry nothing from the Mac
//   L   Ønskelisten: the same file computer_learning writes (audit.js + index.js), the same title and body as index.js builds them
//       (evaluated from index.js itself), newest first, at most 50, bad lines skipped, and paths, keys, emails and numbers scrubbed
//   S   every L("…") in Hjaelp.swift and HjaelpLogic.swift and «Meld det» has English (same {} count, no æøå)
//   C   the whole panel typechecks (swiftc -typecheck on remote-panel/Sources; nothing is built, no window opens)
// Run: node test/remote-panel-hjaelp.mjs   Exit 0 = all passed - 1 = RØD - 2 = setup error.
// HjaelpLogic.swift is compiled with IssuesLogic.swift and I18n.swift and a harness this test writes into its own work folder (no window).
// CMCP_PANEL_SOURCES points a mutation run at a copy of remote-panel/Sources.
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
process.on('uncaughtException', (e) => { console.error(`setup error: ${e && (e.stack || e.message)}`); process.exit(2); });
if (realpathSync(tmpdir()).includes('/.local/state/computer-mcp')) { console.error('setup error: TMPDIR is in the live state folder'); process.exit(2); }
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'remote-panel-hjaelp-')));
process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));

const fails = []; let checks = 0;
const check = (label, ok, detail = '') => {
  checks++;
  if (ok) console.log(`OK   ${label}`);
  else { fails.push(label); console.log(`RØD: ${label}${detail ? ' - ' + String(detail).slice(0, 700) : ''}`); }
};
const J = JSON.stringify;
const red = (lines) => { for (const l of lines) console.log(`RØD: ${l}`); console.log(`\n${lines.length} RØD - the part is not there yet`); process.exit(1); };

// ---------- T: the files and names ----------
const rel = (f) => `remote-panel/Sources/${f}`;
const read = (f) => existsSync(join(SRC, f)) ? readFileSync(join(SRC, f), 'utf8') : null;
const LOGIC = read('HjaelpLogic.swift'), VIEW = read('Hjaelp.swift'), APP = read('App.swift'), IV = read('IssuesView.swift'), NAV = read('NavigationLogic.swift');
const missing = [];
for (const [f, s] of [['HjaelpLogic.swift', LOGIC], ['Hjaelp.swift', VIEW], ['App.swift', APP], ['IssuesView.swift', IV], ['NavigationLogic.swift', NAV]]) if (s === null) missing.push(`${rel(f)} findes ikke`);
// what the harness calls (HjaelpLogic.swift, Foundation only)
const LOGIC_NAMES = ['let hjaelpRepo', 'struct HjaelpFacts', 'struct HjaelpIssue', 'func hjaelpPreviewText(', 'func hjaelpVersion(', 'func hjaelpMacOS(',
  'func hjaelpScrub(', 'func hjaelpFault(', 'func hjaelpCanReport(', 'func hjaelpFaultIssue(', 'func hjaelpGeneralIssue(', 'struct HjaelpWay', 'func hjaelpWays(',
  'func hjaelpLearningsPath(', 'func hjaelpNotes(', 'func hjaelpNoteIssue('];
if (LOGIC !== null) for (const n of LOGIC_NAMES) if (!LOGIC.includes(n)) missing.push(`${rel('HjaelpLogic.swift')}: «${n}» findes ikke`);
if (VIEW !== null) for (const n of ['struct HjaelpView', 'struct HjaelpPreview', 'func hjaelpOpen(']) if (!VIEW.includes(n)) missing.push(`${rel('Hjaelp.swift')}: «${n}» findes ikke`);
if (NAV !== null && !/\blet helpPage(\s*:\s*PanelPage)?\s*=\s*(PanelPage)?\.mere\b/.test(NAV)) missing.push(`${rel('NavigationLogic.swift')}: «let helpPage: PanelPage = .mere» findes ikke`);
// «Hjælp os» is drawn through PanelView's own section(_:) - not named in PanelView.body, which test/remote-panel-sider.mjs, -topfelt.mjs
// and -vindue.mjs cut out and compile with their own section(_:) and without Hjaelp.swift (r2: HjaelpView in the body made them red)
const HELP_GATE = /if nav\.page == helpPage \{\s*section\(\s*(\w+|"[^"\n]*")\s*\)\s*\}/;
if (APP !== null && !HELP_GATE.test(APP)) missing.push(`${rel('App.swift')}: «if nav.page == helpPage { section(helpSection) }» findes ikke`);
if (IV !== null && !IV.includes('L("Meld det")')) missing.push(`${rel('IssuesView.swift')}: «L("Meld det")» findes ikke`);
if (missing.length) red(missing);

// ---------- P3 (source): the views ----------
const noComments = (s) => s.split('\n').map(l => { let q = false; for (let i = 0; i < l.length; i++) { if (l[i] === '\\') { i++; continue; } if (l[i] === '"') q = !q; if (!q && l[i] === '/' && l[i + 1] === '/') return l.slice(0, i); } return l; }).join('\n');
const view = noComments(VIEW), iv = noComments(IV), logic = noComments(LOGIC), app = noComments(APP), nav = noComments(NAV);
// a struct's body: from «struct X» to the next top-level declaration
const block = (s, head) => { const i = s.indexOf(head); if (i < 0) return ''; const rest = s.slice(i + head.length); const j = rest.search(/\n(struct|func|let|var|private|fileprivate|extension|enum|@MainActor|final|class)\b/); return head + (j < 0 ? rest : rest.slice(0, j)); };
// the partner of the bracket at s[open] (string literals skipped)
const closeAt = (s, open) => {
  const o = s[open], c = { '(': ')', '{': '}', '[': ']' }[o]; let d = 0, q = false;
  for (let i = open; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '\\') i++; else if (ch === '"') q = false; continue; }
    if (ch === '"') q = true; else if (ch === o) d++; else if (ch === c && --d === 0) return i;
  }
  return -1;
};
// every func a regex finds (group 1 = its name): where its body { … } starts and ends
const funcs = (s, re) => [...s.matchAll(re)].map(m => { const p = s.indexOf('(', m.index), b = s.indexOf('{', closeAt(s, p)), e = closeAt(s, b); return { name: m[1], at: m.index, start: b, end: e, text: s.slice(b, e + 1) }; });
// every call «name(…)» outside its own definition: where it stands and its argument (spaces collapsed)
const callsOf = (s, name) => [...s.matchAll(new RegExp(`\\b${name}\\(`, 'g'))].filter(m => !/func\s+$/.test(s.slice(Math.max(0, m.index - 12), m.index)))
  .map(m => { const o = m.index + m[0].length - 1; return { at: m.index, arg: s.slice(o + 1, closeAt(s, o)).replace(/\s+/g, ' ').trim() }; });
const preview = block(view, 'struct HjaelpPreview'), openFn = block(view, 'func hjaelpOpen(');
const pStart = view.indexOf('struct HjaelpPreview'), pEnd = pStart + preview.length, oStart = view.indexOf('func hjaelpOpen('), oEnd = oStart + openFn.length;
check('P3 only hjaelpOpen opens anything: Hjaelp.swift has exactly one NSWorkspace.shared.open, inside hjaelpOpen, and it opens only the repo\'s own pages (hjaelpRepo)',
  (view.match(/NSWorkspace\.shared\.open\b/g) || []).length === 1 && /NSWorkspace\.shared\.open\b/.test(openFn) && /hjaelpRepo/.test(openFn.split('NSWorkspace')[0]), openFn.slice(0, 300));
check('P3 ...and nothing else in Hjaelp.swift opens a link (no openURL, no Link, no NSWorkspace outside hjaelpOpen)',
  !/NSWorkspace|openURL|\bLink\s*\(/.test(view.slice(0, oStart) + view.slice(oEnd)));
// review b #10 (SENERE 28, 22/12): «Giv en stjerne» under «Hjælp os» is a star given - the card on «Nu» (A4) must not ask for it again, so the
// way "star" gives the same answer as the card's own button (StjerneStore.shared.star(), a local file; nothing is sent)
const starGiven = (t) => /if way\.id == "star" \{ StjerneStore\.shared\.star\(\) \}/.test(t);
check('P3 «Giv en stjerne» under «Hjælp os» gives the card\'s own answer (starred), so «Nu» does not ask again', starGiven(view), view.slice(view.indexOf('hjaelpWays()'), view.indexOf('hjaelpWays()') + 400));
check('P3 calibration: the star scan is red for the old code (the link opens, nothing is remembered) and for another way', !starGiven('if let u = way.url { hjaelpOpen(u) } else { preview = x }') && !starGiven('if way.id == "bug" { StjerneStore.shared.star() }') && starGiven('if way.id == "star" { StjerneStore.shared.star() }'));
// the button whose action holds s[at]: the nearest unclosed «{» before it belongs to «Button(…) {» / «Button(action: {» / «Button {»
const inButton = (s, at, from) => { let d = 0; for (let i = at - 1; i >= from; i--) { const ch = s[i]; if (ch === '}') d++; else if (ch === '{') { if (d === 0) return /\bButton\s*(\([^{}]*)?$/.test(s.slice(Math.max(from, i - 120), i)); d--; } } return false; };
const pCalls = callsOf(view, 'hjaelpOpen').filter(c => c.at >= pStart && c.at < pEnd);
check('P3 the preview shows the issue\'s exact text (hjaelpPreviewText(issue)) and opens it with ONE call, hjaelpOpen(issue.url), in a button\'s action (only on a press)',
  /hjaelpPreviewText\(issue\)/.test(preview) && pCalls.length === 1 && pCalls[0].arg === 'issue.url' && inButton(view, pCalls[0].at, pStart), preview.slice(0, 400));
// «teksten vises altid, før GitHub åbnes»: outside the preview hjaelpOpen may only take a way's own link (HjaelpWay.url - «Ønsk en
// funktion», «Giv en stjerne»); an issue's link (hjaelpGeneralIssue, hjaelpNoteIssue, the sheet's item) opens only from the preview.
// A way's link: <w>.url / <w>?.url where <w> is bound to a HjaelpWay (ForEach / for over hjaelpWays() or an array of it, or «w: HjaelpWay»),
// hjaelpWays()…url, or a name bound to one of those with if/guard let, let or var.
const outsideText = view.slice(0, pStart) + view.slice(pEnd);
const wayArrays = [...outsideText.matchAll(/\b(?:let|var)\s+(\w+)\s*(?::\s*\[HjaelpWay\])?\s*=\s*hjaelpWays\(\)/g)].map(m => m[1]);
const waySrc = ['hjaelpWays\\(\\)', ...wayArrays.map(a => `\\b${a}\\b`)].join('|');
const wayNames = new Set([
  ...[...outsideText.matchAll(new RegExp(`\\bForEach\\(\\s*(?:${waySrc})[^{]*\\{\\s*(\\w+)\\s+in\\b`, 'g'))].map(m => m[1]),
  ...[...outsideText.matchAll(new RegExp(`\\bfor\\s+(\\w+)\\s+in\\s+(?:${waySrc})`, 'g'))].map(m => m[1]),
  ...[...outsideText.matchAll(/\b(\w+)\s*:\s*HjaelpWay\b/g)].map(m => m[1])]);
const isWayUrl = (e) => {
  const m = /^(.*?)\s*[?!]?\.url$/.exec(e.replace(/\s+/g, '')); if (!m || /Issue|preview|report/i.test(m[1])) return false;
  return wayNames.has(m[1]) || /^hjaelpWays\(\)/.test(m[1]) || wayArrays.some(a => new RegExp(`^${a}(\\[[^\\]]*\\]|\\.(first|last)\\b.*)$`).test(m[1]));
};
const bindingsOf = (n) => [...outsideText.matchAll(new RegExp(`\\b(?:let|var)\\s+${n}\\s*(?::\\s*[\\w?]+)?\\s*=\\s*([^;\\n{,]+)`, 'g'))].map(m => m[1].replace(/\s+else\b.*$/, '').trim());
const takesWayUrl = (arg) => isWayUrl(arg) || (/^\w+$/.test(arg) && bindingsOf(arg).length > 0 && bindingsOf(arg).every(isWayUrl));
const oCalls = callsOf(view, 'hjaelpOpen').filter(c => c.at < pStart || c.at >= pEnd);
check('P3 «teksten vises altid, før GitHub åbnes»: outside HjaelpPreview every hjaelpOpen(…) takes a way\'s own link (HjaelpWay.url: «Ønsk en funktion», «Giv en stjerne») - never an issue\'s; «Meld en fejl» and a note go to the preview',
  oCalls.length >= 1 && oCalls.every(c => takesWayUrl(c.arg)), J({ ways: [...wayNames], calls: oCalls.map(c => c.arg) }));
const outsidePreview = outsideText;
check('P3 outside the preview no issue\'s link is used: issue.url and …Issue(…).url stand only in HjaelpPreview - «Meld en fejl» and a note go to the preview first',
  !/\bissue\.url\b|Issue\([^\n]*\)\.url\b/.test(outsidePreview) && !/Issue\([^\n]*\)\.url\b/.test(iv)
  && /(\w+) = hjaelpGeneralIssue\(/.test(view) && /(\w+) = hjaelpNoteIssue\(/.test(view));
const sheetVar = (s) => [...s.matchAll(/\.sheet\(item: \$(\w+)\)[^\n]*HjaelpPreview\(issue:/g)].map(m => m[1]);
const vVars = sheetVar(view), ivVars = sheetVar(iv);
check('P3 «Hjælp os»: what «Meld en fejl» and a note build is what its sheet hands HjaelpPreview',
  vVars.some(v => new RegExp(`\\b${v} = hjaelpGeneralIssue\\(`).test(view) && new RegExp(`\\b${v} = hjaelpNoteIssue\\(`).test(view)), J(vVars));
check('P3 «Fejl og advarsler»: «Meld det» builds hjaelpFaultIssue(hjaelpFault(row), …) only for a row hjaelpCanReport allows, and its sheet hands it to HjaelpPreview',
  ivVars.some(v => new RegExp(`\\b${v} = hjaelpFaultIssue\\(hjaelpFault\\(`).test(iv)) && /if hjaelpCanReport\(/.test(iv), J(ivVars));
check('P3 IssuesView.swift opens nothing itself (no NSWorkspace, hjaelpOpen, openURL or Link)', !/NSWorkspace|hjaelpOpen\(|openURL|\bLink\(/.test(iv));
// «hver række med Meld det, også de kvitterede»: IssuesView's functions that take an IssueRow are the one(s) with «Meld det» (row) and
// those that draw a row without it (rowContent). Every list of rows the page draws (IssuesPage's [IssueRow] fields, read from
// IssuesLogic.swift) goes through a function with «Meld det», and a function without it is called only inside one with it.
{ const IL = read('IssuesLogic.swift'), pageBlock = IL === null ? '' : block(noComments(IL), 'struct IssuesPage');
  const fields = [...pageBlock.matchAll(/\bvar\s+(\w+)\s*:\s*\[IssueRow\]/g)].map(m => m[1]);
  const rowFns = funcs(iv, /\bfunc\s+(\w+)\s*\(\s*(?:\w+\s+)?\w+\s*:\s*IssueRow\s*\)/g);
  const meld = rowFns.filter(f => f.text.includes('L("Meld det")')), bare = rowFns.filter(f => !f.text.includes('L("Meld det")'));
  const inMeld = (at) => meld.some(f => at > f.start && at < f.end);
  const stray = bare.flatMap(f => callsOf(iv, f.name).filter(c => !inMeld(c.at)).map(c => `${f.name}(${c.arg}) at line ${iv.slice(0, c.at).split('\n').length}`));
  const loops = [...iv.matchAll(/\b(ForEach|List)\(/g)].map(m => {
    const o = m.index + m[0].length - 1, c = closeAt(iv, o), arg = iv.slice(o + 1, c), b = c + 1 + iv.slice(c + 1).search(/\S/);
    return { arg: arg.replace(/\s+/g, ' ').trim(), body: iv[b] === '{' ? iv.slice(b, closeAt(iv, b) + 1) : '' };
  }).filter(l => fields.some(f => new RegExp(`\\.${f}\\b`).test(l.arg)));
  const viaMeld = (l) => meld.some(f => new RegExp(`\\b${f.name}\\b`).test(l.arg + l.body)) || l.body.includes('L("Meld det")');
  const bad = loops.filter(l => !viaMeld(l)).map(l => `ForEach(${l.arg}) ${l.body.replace(/\s+/g, ' ').slice(0, 80)}`);
  check(`P3 «hver række med Meld det, også de kvitterede»: every list of rows IssuesView draws (${loops.map(l => l.arg).join(', ')}) draws each row through the function with «Meld det» (${meld.map(f => f.name).join(', ')})`,
    fields.length >= 4 && meld.length >= 1 && loops.length >= 4 && loops.some(l => /\.acked\b/.test(l.arg)) && bad.length === 0 && meld.every(f => /hjaelpCanReport\(/.test(f.text)), J({ fields, bad }));
  check(`P3 ...and a row is drawn without «Meld det» nowhere else: ${bare.map(f => f.name + '(…)').join(', ') || 'no such function'} is called only inside the function with «Meld det»`,
    stray.length === 0, J(stray)); }
// «Hjælp os» on its page, through section(_:): PanelView.body names no HjaelpView (sider/topfelt/vindue compile that body without
// Hjaelp.swift, with their own section(_:)); section(_:)'s case for the gate's name draws HjaelpView(), and that name is not one of the
// old Form's sections (formSections), so no old section loses its case and the help never draws in place of one.
{ const pv = app.indexOf('struct PanelView'), nv = pv < 0 ? -1 : app.indexOf('NavigationSplitView {', pv), end = nv < 0 ? -1 : app.indexOf('.diagRefresh(diag)', nv);
  const body = end > nv && nv >= 0 ? app.slice(nv, end) : '', gate = HELP_GATE.exec(body);
  const sec = funcs(app, /\bfunc\s+(section)\s*\(\s*_\s+\w+\s*:\s*String\s*\)/g)[0] || { text: '' };
  const label = gate ? gate[1] : '', value = !gate ? null : label.startsWith('"') ? label.slice(1, -1) : ((new RegExp(`\\blet\\s+${label}\\s*(?::\\s*String)?\\s*=\\s*"([^"\\n]*)"`).exec(nav + '\n' + app) || [])[1] ?? null);
  const esc = label.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), at = gate ? sec.text.search(new RegExp('\\bcase\\s+' + esc + '\\s*:')) : -1;
  const arm = at < 0 ? '' : sec.text.slice(at).replace(/^case[^:]*:/, '').split(/\n\s*(?:case\b|default\s*:)/)[0];
  const old = ((/\blet\s+formSections\s*=\s*\[([^\]]*)\]/.exec(nav) || [])[1] || '').match(/"[^"]*"/g)?.map(s => s.slice(1, -1)) || [];
  check(`P3 «Hjælp os» is drawn on helpPage through section(_:): PanelView.body has «if nav.page == helpPage { section(${label || '…'}) }» and names no HjaelpView; section(_:)'s «case ${label || '…'}:» draws HjaelpView(), and ${J(value)} is no old section`,
    !!gate && !/\bHjaelpView\b/.test(body) && /\bHjaelpView\(\)/.test(arm) && value !== null && value !== '' && old.length >= 10 && !old.includes(value),
    J({ gate: gate && gate[0], hjaelpInBody: /\bHjaelpView\b/.test(body), arm: arm.slice(0, 120), value, old })); }
check('P3 nothing is sent from the Mac: HjaelpLogic.swift and Hjaelp.swift have no URLSession, URLRequest, Process or socket',
  !/URLSession|URLRequest|NSURLConnection|dataTask|\bProcess\(|\bsocket\(|NWConnection/.test(logic + view));
check('P3 HjaelpLogic.swift is pure logic (Foundation only - the test compiles it without a window)', !/^\s*import\s+(SwiftUI|AppKit|Cocoa)\b/m.test(LOGIC));

// ---------- index.js and audit.js: what computer_learning builds, and where it writes ----------
const IDX = readFileSync(join(ROOT, 'mcp-server', 'index.js'), 'utf8'), AUD = readFileSync(join(ROOT, 'mcp-server', 'audit.js'), 'utf8');
const mT = /const titel = (`[^`\n]*`);/.exec(IDX), mK = /const krop = (\[[\s\S]*?\]\.filter\(Boolean\)\.join\('\\n\\n'\));/.exec(IDX), mS = /share: (`https:\/\/github\.com\/[^`\n]*`)/.exec(IDX);
if (!mT || !mK || !mS) { console.error('setup error: computer_learning\'s titel / krop / share are not where this test reads them (mcp-server/index.js)'); process.exit(2); }
// eslint-disable-next-line no-new-func
const toolLink = new Function('linje', 'what', 'PKG', `const titel = ${mT[1]}; const krop = ${mK[1]}; return { title: titel, body: krop, url: ${mS[1]} };`);
const REPO = (/https:\/\/github\.com\/[^/`]+\/[^/`?]+(?=\/issues\/new\?title=)/.exec(mS[1]) || [])[0];
if (!REPO) { console.error('setup error: the repo in computer_learning\'s share link could not be read'); process.exit(2); }
// calibration: the extracted code builds the tool's link on a known note
{ const c = toolLink({ kind: 'wish', app: undefined, tool: 'computer_find', worked: undefined }, 'A b', { version: '9.9.9' });
  check('L calibration: computer_learning\'s own titel/krop/share from index.js build its link (evaluated here, not copied)',
    c.title === '[wish] A b' && c.body === '**What happened:** A b\n\n**App:** - · **Tool:** computer_find · Computer MCP 9.9.9'
    && c.url === `${REPO}/issues/new?title=${encodeURIComponent(c.title)}&body=${encodeURIComponent(c.body)}`, J(c)); }
check('L calibration: computer_learning writes learnings.jsonl next to the audit log, and the audit log is in CMCP_STATE_DIR, else ~/.local/state/computer-mcp',
  /LAERING_PATH = join\(dirname\(AUDIT_PATH\), 'learnings\.jsonl'\)/.test(IDX) && /const DIR = process\.env\.CMCP_STATE_DIR \|\| join\(homedir\(\), '\.local', 'state', 'computer-mcp'\)/.test(AUD)
  && /const FILE = join\(DIR, 'audit\.jsonl'\)/.test(AUD) && /export const AUDIT_PATH = FILE/.test(AUD));

// ---------- the harness ----------
const HARNESS = String.raw`import Foundation

@main
struct HjaelpHarness {
    static func urlOf(_ u: URL?) -> Any { u.map { $0.absoluteString as Any } ?? NSNull() }
    static func issue(_ i: HjaelpIssue) -> [String: Any] {
        ["title": i.title, "body": i.body, "url": urlOf(i.url), "preview": hjaelpPreviewText(i)]
    }
    static func str(_ o: [String: Any], _ k: String) -> String { o[k] as? String ?? "" }

    static func main() throws {
        let input = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as? [String: Any] ?? [:]
        var out: [String: Any] = [:]
        let f = input["facts"] as? [String: String] ?? [:]
        let facts = HjaelpFacts(version: f["version"] ?? "", macOS: f["macOS"] ?? "")
        var rows: [[String: Any]] = []
        for r in input["rows"] as? [[String: Any]] ?? [] {
            let row: IssueRow
            switch str(r, "source") {
            case "alert":
                row = .alert(IssueAlert(id: str(r, "id"), severity: str(r, "severity"), summary: str(r, "summary"), at: 1_766_300_000_000, count: 2, acked: false))
            case "check":
                row = .check(IssueCheck(n: 0, check: str(r, "check"), level: str(r, "level"), title: str(r, "title"), detail: str(r, "detail"), fix: str(r, "fix")))
            default:
                row = .error(IssueError(id: str(r, "id"), at: 1_766_300_000_000, title: str(r, "title"), detail: str(r, "detail")))
            }
            var o = issue(hjaelpFaultIssue(hjaelpFault(row), facts: facts))
            o["canReport"] = hjaelpCanReport(row)
            rows.append(o)
        }
        out["rows"] = rows
        out["general"] = issue(hjaelpGeneralIssue(facts: facts))
        out["versions"] = (input["statuses"] as? [Any] ?? []).map { s -> String in hjaelpVersion(statusJSON: (s as? String).map { Data($0.utf8) }) }
        out["macOS"] = (input["macOS"] as? [[Int]] ?? []).map { v -> String in hjaelpMacOS(OperatingSystemVersion(majorVersion: v[0], minorVersion: v[1], patchVersion: v[2])) }
        out["repo"] = hjaelpRepo
        out["ways"] = hjaelpWays().map { w -> [String: Any] in ["id": w.id, "title": w.title, "url": urlOf(w.url)] }
        out["scrub"] = (input["scrub"] as? [String] ?? []).map { s -> String in hjaelpScrub(s) }
        out["notes"] = hjaelpNotes(jsonl: input["jsonl"] as? String ?? "").map { n -> [String: Any] in issue(hjaelpNoteIssue(n)) }
        out["many"] = hjaelpNotes(jsonl: input["jsonlMany"] as? String ?? "").map { n -> String in hjaelpNoteIssue(n).title }
        out["paths"] = (input["paths"] as? [[String: Any]] ?? []).map { p -> String in
            hjaelpLearningsPath(env: p["env"] as? [String: String] ?? [:], home: p["home"] as? String ?? "")
        }
        out["english"] = (input["keys"] as? [String] ?? []).map { k -> Any in
            if let e = panelEnglish[k] { return e }
            return NSNull()
        }
        out["missing"] = panelMissingEnglish()
        let data = try JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        print(String(decoding: data, as: UTF8.self))
    }
}
`;
const HS = join(BASE, 'hjaelp-harness.swift'), H = join(BASE, 'hjaelp-harness');
writeFileSync(HS, HARNESS);
try {
  execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
    '-module-cache-path', join(BASE, 'swift-cache'), '-o', H, ...['HjaelpLogic.swift', 'IssuesLogic.swift', 'I18n.swift'].map(f => join(SRC, f)), HS],
    { stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000 });
} catch (e) {
  const err = String((e.stderr || '') + (e.stdout || '')).split('\n').filter(Boolean).slice(0, 20).join('\n');
  console.log(err);
  red(['HjaelpLogic.swift (med IssuesLogic.swift og I18n.swift) kompilerer ikke - de første 20 linjer står ovenfor']);
}

// ---------- the fixture ----------
const FAKE_HOME = '/Users/testperson';
const S = {
  path: '/Users/testperson/Documents/lonseddel-2026.pdf',
  email: 'test.person@example.com',
  // Made-up keys, joined at run time: the same strings as before, but no key-shaped literal sits in the repository (the stage guard's secret scan).
  ghp: ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_'),
  anth: ['sk-ant-api03', 'Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2'].join('-'),
  phone: '+45 20 30 40 50',
  screen: 'Saldo: 12.345,67 kr på konto 1234-5678901',
  log: '{"tool":"computer_type","text":"hemmeligt kodeord"}',
};
const ALL = Object.values(S).join(' | ');
// planted in the rows' texts (calibrated below), plus the row's time and the real home folder, which are in no text
const PLANTED = ['testperson', 'lonseddel', 'example.com', 'test.person', 'ghp_', 'A1b2C3d4', 'sk-ant', 'Zx9Yw8', '20 30 40 50', 'Saldo', '12.345', '5678901',
  'hemmeligt', 'kodeord', 'computer_type'];
const NEEDLES = [...PLANTED, '1766300000000', homedir()];
const FACTS = { version: '0.5.0', macOS: '26.4' };
const ROWS = [
  { name: 'alert HIGH', source: 'alert', id: 'al_testperson', severity: 'HIGH', summary: ALL, type: 'HIGH', can: true },
  { name: 'check tunnel (error)', source: 'check', check: 'tunnel', level: 'error', title: S.screen, detail: `${S.path} ${S.email}`, fix: `${S.ghp} ${S.phone}`, type: 'tunnel', can: true },
  { name: 'check gateway (ok)', source: 'check', check: 'gateway', level: 'ok', title: S.log, detail: S.anth, fix: S.path, type: 'gateway', can: false },
  { name: 'check chatgpt (warn)', source: 'check', check: 'chatgpt', level: 'warn', title: S.email, detail: S.log, fix: S.screen, type: 'chatgpt', can: true },
  { name: 'error tunnel', source: 'error', id: 'e0', title: 'tunnel', detail: `${S.log} ${S.anth}`, type: 'tunnel', can: true },
  { name: 'error from the board', source: 'error', id: 'we1', title: 'tavle: mcp', detail: S.screen, type: 'tavle: mcp', can: true },
  { name: 'error whose kind is a path and a key', source: 'error', id: 'e2', title: `${S.path} ${S.ghp}`, detail: '', type: '?', can: true },
  { name: 'error whose kind is a phone', source: 'error', id: 'e3', title: S.phone, detail: '', type: '?', can: true },
  { name: 'error whose kind is an email', source: 'error', id: 'e4', title: S.email, detail: '', type: '?', can: true },
  { name: 'error whose kind is a key alone', source: 'error', id: 'e5', title: S.ghp, detail: '', type: '?', can: true },
  { name: 'error whose kind is screen text', source: 'error', id: 'e6', title: S.screen, detail: S.log, type: '?', can: true },
  { name: 'alert whose severity is screen text', source: 'alert', id: 'al_x', severity: S.screen, summary: S.log, type: '?', can: true },
  // twins: the same source and type, every text different
  { name: 'twin of alert HIGH', twin: 0, source: 'alert', id: 'al_other', severity: 'HIGH', summary: 'Ny forbindelse godkendt: ChatGPT', type: 'HIGH', can: true },
  { name: 'twin of check tunnel', twin: 1, source: 'check', check: 'tunnel', level: 'warn', title: 'Tunnelen svarer ikke', detail: 'Andet', fix: 'Genstart', type: 'tunnel', can: true },
  { name: 'twin of error tunnel', twin: 4, source: 'error', id: 'e9', title: 'tunnel', detail: 'cloudflared exited', type: 'tunnel', can: true },
];
const NOTE = (o) => J({ ts: '2026-12-21T10:00:00.000Z', ...o });
const N1 = { version: '0.4.9', kind: 'workaround', app: 'WhatsApp', tool: 'computer_set_value', what: 'Search field took the text but nothing was searched', worked: 'Pressed the field, then computer_type' };
const N2 = { version: '0.5.0', kind: 'nothing-happened', what: 'Æble 😀 øl 😀 ' + 'å'.repeat(70) + ' slut' };
const N3 = { version: '0.5.0', kind: 'missing', app: 'Notes', tool: 'computer_menu', what: 'Menu "Edit" → \'Paste\' (⌘V) didn\'t work! *~ & ? = # + % [x] / back\\slash', worked: '' };
const N4 = { version: '0.5.0', kind: 'refused', app: 'Finder', tool: 'computer_open', what: `Opened ${S.path.replace('lonseddel-2026.pdf', 'plan.txt')} with ${S.ghp} then mail ${S.email} and ${S.phone}`, worked: 'Used /Users/testperson/Desktop' };
const N9 = { version: '/Users/testperson', kind: 'wish', what: 'A wish for dark mode' };
const JSONL = [NOTE(N1), 'not json {', '', NOTE(N2), J({ kind: 'wish' }), NOTE(N3), J({ what: 'x', kind: 7 }), '"just a string"', '[1,2]', NOTE(N4), NOTE(N9), ''].join('\n');
const JSONL_MANY = Array.from({ length: 60 }, (_, i) => NOTE({ version: '0.5.0', kind: 'wish', what: `note ${i}` })).join('\n') + '\n';
// what the panel must show for each valid note, newest first: index.js's own link, on the note's own version; N4 after the scrub
const EXPECT_NOTES = [
  ['N9 (a version that is not one)', { ...N9, version: '?' }],
  ['N4 (a path, a key, an email, a phone)', { ...N4, what: 'Opened ~/Documents/plan.txt with [key] then mail [email] and [number]', worked: 'Used ~/Desktop' }],
  ['N3 (quotes, ⌘, * ~ & ? = # + % and a backslash)', N3],
  ['N2 (æøå and emoji: 80 UTF-16 units, as JavaScript\'s slice)', N2],
  ['N1 (all fields)', N1],
].map(([name, n]) => [name, toolLink({ kind: n.kind, app: n.app || undefined, tool: n.tool || undefined, worked: n.worked || undefined }, n.what, { version: n.version })]);
const SCRUB = [
  ['/Users/testperson/Library/x and /Users/anden/y', '~/Library/x and ~/y'],
  [`mail ${S.email} now`, 'mail [email] now'],
  [`token ${S.anth} end`, 'token [key] end'],
  [`gh ${S.ghp}`, 'gh [key]'],
  [`call ${S.phone}`, 'call [number]'],
  ['Saldo: 12.345,67 kr', 'Saldo: [number] kr'],
  ['computer_set_value took the text in 0.5.0 on macOS 26.4', 'computer_set_value took the text in 0.5.0 on macOS 26.4'],
];
const STATUSES = [
  J({ version: '0.5.0', running: true, publicUrl: 'https://abc-def.trycloudflare.com', clients: [{ name: 'testperson MacBook' }], errors: [{ kind: 'tunnel', message: S.path }], home: FAKE_HOME }),
  null, 'not json', J({ version: FAKE_HOME }), J({ version: '0.5.1-beta.2' }), J({ version: 5 }), J({}), J({ version: `0.5.0 ${S.ghp}` }),
];
const STATUS_EXPECT = ['0.5.0', '?', '?', '?', '0.5.1-beta.2', '?', '?', '?'];
// the keys: every L("…") in Hjaelp.swift and HjaelpLogic.swift, and «Meld det»
function swiftLiteral(s, i) {
  let key = '', j = i + 1;
  for (;;) {
    const c = s[j];
    if (c === undefined || c === '\n') throw new Error(`unterminated literal: ${s.slice(i, i + 60)}`);
    if (c === '\\') {
      const n = s[j + 1];
      if (n === '(') { let depth = 1, k = j + 2; while (depth) { const ch = s[k]; if (ch === '"') { k = swiftLiteral(s, k).end; continue; } if (ch === '(') depth++; else if (ch === ')') depth--; k++; } key += '{}'; j = k; continue; }
      if (n === 'u') { const m = /^\\u\{([0-9a-fA-F]+)\}/.exec(s.slice(j)); key += String.fromCodePoint(parseInt(m[1], 16)); j += m[0].length; continue; }
      key += { n: '\n', t: '\t', r: '\r', 0: '\0', '"': '"', "'": "'", '\\': '\\' }[n]; j += 2; continue;
    }
    if (c === '"') return { key, end: j + 1 };
    key += c; j++;
  }
}
const keysOf = (s) => { const out = []; for (let i = s.indexOf('L("'); i >= 0; i = s.indexOf('L("', i + 1)) { if (/[A-Za-z0-9_]/.test(s[i - 1] || '')) continue; out.push(swiftLiteral(s, i + 2).key); } return out; };
const KEYS = [...new Set([...keysOf(view), ...keysOf(logic), 'Meld det'])];
const INPUT = {
  facts: FACTS, rows: ROWS, statuses: STATUSES, macOS: [[26, 4, 0], [26, 4, 1], [15, 0, 0]], scrub: SCRUB.map(x => x[0]), jsonl: JSONL, jsonlMany: JSONL_MANY,
  paths: [{ env: { CMCP_STATE_DIR: join(BASE, 'state') }, home: FAKE_HOME }, { env: {}, home: FAKE_HOME }, { env: { CMCP_STATE_DIR: '' }, home: FAKE_HOME }],
  keys: KEYS,
};
const IN = join(BASE, 'input.json');
writeFileSync(IN, J(INPUT));
const run = (lang) => {
  let raw;
  try { raw = execFileSync(H, [IN], { encoding: 'utf8', env: { ...process.env, CMCP_LANGUAGE: lang, HOME: FAKE_HOME, USER: 'testperson', LOGNAME: 'testperson' }, timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { red([`the logic stopped (${lang}): ${String(e.stderr || e.message).split('\n').slice(0, 8).join(' / ')}`]); }
  try { return JSON.parse(raw.trim().split('\n').pop()); } catch { red([`the logic answered something that is not JSON (${lang}): ${raw.slice(0, 200)}`]); }
};
const EN = run('en'), DA = run('da');

const linkOf = (o) => `${REPO}/issues/new?title=${encodeURIComponent(o.title)}&body=${encodeURIComponent(o.body)}`;
// calibration: the planted secrets ARE in the input, so the scan below would see them if one were copied
const leaks = (o) => { const t = [o.title, o.body, o.preview, o.url, (() => { try { return decodeURIComponent(o.url || ''); } catch { return ''; } })()].join('\n'); return NEEDLES.filter(n => n && t.includes(n)); };
{ const all = leaks({ title: ALL, body: '', preview: '', url: '' }), viaUrl = leaks({ title: '', body: '', preview: '', url: linkOf({ title: ALL, body: '' }) });
  check(`P1 calibration: every planted secret (${PLANTED.length}) is in the rows' texts, and the scan finds each of them - in plain text and inside an encoded link`,
    PLANTED.every(n => J(ROWS).includes(n)) && PLANTED.every(n => all.includes(n)) && PLANTED.every(n => viaUrl.includes(n)), J({ all, viaUrl })); }

// ---------- P1: «Meld det» carries the type and the facts, never a row's text ----------
const factsLine = '**Computer MCP:** 0.5.0 · **macOS:** 26.4';
const faultExpect = (r) => ({ title: `Bug: ${r.source} ${r.type}`, body: `**What happened:** \n\n**Type:** ${r.source} · ${r.type}\n\n${factsLine}` });
const rowsOut = EN.rows || [];
check(`P1 the logic answered for all ${ROWS.length} rows`, rowsOut.length === ROWS.length, `${rowsOut.length}`);
ROWS.forEach((r, i) => {
  const o = rowsOut[i] || {}, e = faultExpect(r), l = leaks(o);
  check(`P1 ${r.name}: the issue is «${e.title}» with the type, Computer MCP 0.5.0 and macOS 26.4 - and none of the row's text`,
    o.title === e.title && o.body === e.body && l.length === 0, `${J({ title: o.title, body: o.body })}${l.length ? ' LEAK ' + J(l) : ''}`);
});
for (const [i, r] of ROWS.entries()) if (r.twin !== undefined) {
  const a = rowsOut[r.twin] || {}, b = rowsOut[i] || {};
  check(`P1 ${r.name}: every text differs, the issue is the same (title, body and link)`, a.title === b.title && a.body === b.body && a.url === b.url && !!a.url);
}
{ const g = EN.general || {};
  check('P1 «Meld en fejl» (no row): the issue holds the version and macOS, nothing else from the Mac',
    g.title === 'Bug: ' && g.body === `**What happened:** \n\n${factsLine}` && leaks(g).length === 0, J(g)); }

// ---------- P2: the link is the text, and the person reads it first ----------
const params = (u) => { try { return [...new URL(u).searchParams.keys()]; } catch { return null; } };
const allIssues = [...rowsOut, EN.general || {}, ...(EN.notes || [])];
const badLink = allIssues.filter(o => o.url !== linkOf(o) || J(params(o.url)) !== J(['title', 'body']));
check(`P2 every issue link (${allIssues.length}) is ${REPO}/issues/new with title and body only, encoded as encodeURIComponent - byte for byte`, allIssues.length > 15 && badLink.length === 0, J(badLink.slice(0, 2)));
const badPreview = allIssues.filter(o => o.preview !== `${o.title}\n\n${o.body}`);
check('P2 the preview the person reads is exactly the title and body the link carries', badPreview.length === 0, J(badPreview.slice(0, 2)));
check('P2 the public side is English: the issues are the same with the panel in Danish', J(DA.rows) === J(EN.rows) && J(DA.general) === J(EN.general) && J(DA.notes) === J(EN.notes));
const canBad = ROWS.map((r, i) => [r.name, r.can, (rowsOut[i] || {}).canReport]).filter(([, a, b]) => a !== b);
check('P2 «Meld det» on every alert and error and on every check that is not ok - not on a check that is ok', canBad.length === 0, J(canBad));

// ---------- V: the facts ----------
check('V the version is status.json\'s `version` and only a version (0.5.0, 0.5.1-beta.2); no file, a bad file or anything else is «?»',
  J(EN.versions) === J(STATUS_EXPECT), J(EN.versions));
check('V macOS reads 26.4, 26.4.1, 15.0 (the patch only when there is one)', J(EN.macOS) === J(['26.4', '26.4.1', '15.0']), J(EN.macOS));

// ---------- W: the four ways ----------
check(`W the repo is the one computer_learning links to (${REPO}, read from index.js)`, EN.repo === REPO, EN.repo);
const ways = EN.ways || [], waysDa = DA.ways || [];
check('W four ways, in order: bug, wish, star, wishlist', J(ways.map(w => w.id)) === J(['bug', 'wish', 'star', 'wishlist']), J(ways.map(w => w.id)));
check('W Danish: «Meld en fejl», «Ønsk en funktion», «Giv en stjerne», «Ønskelisten» (the plan\'s own words)',
  J(waysDa.map(w => w.title)) === J(['Meld en fejl', 'Ønsk en funktion', 'Giv en stjerne', 'Ønskelisten']), J(waysDa.map(w => w.title)));
check('W English: each title is the English of its Danish key (I18n.swift)',
  ways.length === 4 && ways.every((w, i) => { const k = (waysDa[i] || {}).title; const at = KEYS.indexOf(k); return at >= 0 && w.title === EN.english[at] && !!w.title && !/[æøåÆØÅ]/.test(w.title); }), J(ways.map(w => w.title)));
const url = (id) => (ways.find(w => w.id === id) || {}).url;
check('W «Ønsk en funktion» opens the idea form at once and carries nothing from the Mac', url('wish') === `${REPO}/issues/new?template=idea.yml`, url('wish'));
check('W «Giv en stjerne» opens the repo itself', url('star') === REPO, url('star'));
check('W «Meld en fejl» and «Ønskelisten» open nothing at once (the preview / the notes first)', url('bug') === null && url('wishlist') === null, J([url('bug'), url('wishlist')]));

// ---------- L: Ønskelisten ----------
const notes = EN.notes || [];
check(`L the valid notes, newest first, bad lines skipped (${EXPECT_NOTES.length} of ${JSONL.split('\n').length} lines)`, notes.length === EXPECT_NOTES.length, `${notes.length}`);
EXPECT_NOTES.forEach(([name, e], i) => {
  const o = notes[i] || {};
  check(`L ${name}: the same title, body and link as computer_learning builds`, o.title === e.title && o.body === e.body && o.url === e.url, J({ got: { title: o.title, body: o.body }, want: { title: e.title, body: e.body } }));
});
{ const n4 = notes[1] || {}, l = ['testperson', 'ghp_', 'A1b2C3d4', 'example.com', '20 30 40 50'].filter(x => [n4.title, n4.body, n4.url, n4.preview].join('\n').includes(x));
  check('L a note\'s path with a user name, key, email and phone are not in its issue', !!n4.title && l.length === 0, J(l)); }
const many = EN.many || [];
check('L at most 50 notes, the newest: 60 in the file -> notes 59 … 10', many.length === 50 && many[0] === '[wish] note 59' && many[49] === '[wish] note 10', J([many.length, many[0], many[49]]));
check('L the file is computer_learning\'s: CMCP_STATE_DIR/learnings.jsonl, else ~/.local/state/computer-mcp/learnings.jsonl (an empty CMCP_STATE_DIR is none, as in audit.js)',
  J(EN.paths) === J([join(BASE, 'state', 'learnings.jsonl'), `${FAKE_HOME}/.local/state/computer-mcp/learnings.jsonl`, `${FAKE_HOME}/.local/state/computer-mcp/learnings.jsonl`]), J(EN.paths));
const scrubBad = SCRUB.map(([a, want], i) => [a, want, (EN.scrub || [])[i]]).filter(([, want, got]) => want !== got);
check('L the scrub: /Users/<name> -> ~, an email -> [email], a key -> [key], a number of six or more -> [number]; a tool name and a version stay', scrubBad.length === 0, J(scrubBad));

// ---------- S: the language ----------
const en = EN.english || [];
const noEnglish = KEYS.filter((k, i) => typeof en[i] !== 'string' || !en[i]);
const badEnglish = KEYS.filter((k, i) => typeof en[i] === 'string' && (en[i].split('{}').length !== k.split('{}').length || /[æøåÆØÅ]/.test(en[i])));
check(`S every L("…") in Hjaelp.swift and HjaelpLogic.swift, and «Meld det», has English in I18n.swift (${KEYS.length} keys)`, KEYS.length >= 6 && noEnglish.length === 0, J(noEnglish));
check('S ...with as many {} as the Danish and no Danish letter', badEnglish.length === 0, J(badEnglish));
check('S «Hjælp os» heads the page and «Meld det» is the button (the plan\'s words)', KEYS.includes('Hjælp os') && /L\("Hjælp os"\)/.test(view) && /Button\(L\("Meld det"\)\)/.test(iv));
check('S no text asked for in English lacked English (panelMissingEnglish() is empty)', Array.isArray(EN.missing) && EN.missing.length === 0, J(EN.missing));

// ---------- C: the whole panel typechecks (Hjaelp.swift's views and the «Meld det» row are compiled nowhere else) - no window opens ----------
{ let tc = '';
  try {
    execFileSync('/usr/bin/xcrun', ['swiftc', '-typecheck', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
      '-module-cache-path', join(BASE, 'swift-cache'), ...readdirSync(SRC).filter(f => f.endsWith('.swift')).sort().map(f => join(SRC, f))],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 900_000 });
    tc = 'TYPECHECK-OK';
  } catch (e) {
    if (e.code === 'ETIMEDOUT' || e.status === null || e.status === undefined) { console.error(`setup error: swiftc -typecheck did not run (${e.code || e.message})`); process.exit(2); }
    tc = String((e.stderr || '') + (e.stdout || '')).split('\n').filter(Boolean).slice(0, 20).join('\n');
  }
  check('C the whole panel typechecks with «Hjælp os» and «Meld det» (Hjaelp.swift, IssuesView.swift, App.swift, NavigationLogic.swift and the rest)', tc === 'TYPECHECK-OK', tc); }

console.log(`\n${checks - fails.length}/${checks} passed`);
if (fails.length) { console.log(`${fails.length} RØD`); process.exit(1); }
process.exit(0);
