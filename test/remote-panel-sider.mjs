// The panel's PAGES as the owner sees them (18/12-2026, findings 4-6): the push card on «Nu», the HIGH alerts on «Nu», the language of
// the Danish surface, and the five pages inside the window. These lines were frozen RED before the fix of 18/12-2026; with the fix in, every
// line says OK, and a DUMP is something that broke again.
//   S5 forudsætning  the four HIGH texts this test feeds the alerts are, word for word, what the log monitor writes (monitor.js)
//   S4a «Nu» 900x712, the push card closed: no commit id of 40 characters, no mail address, at most one overview of the files (the stat
//                    text has one block per branch; the card draws at most one «N files changed» line), and no patch line drawn (finding 4: raw git in the card)
//   S4b same window: the SLET, TVUNGET and binary lines and the buttons «Afvis» and «Godkend med Touch ID» are visible without opening
//                    anything (inside the content area of the window)
//   S4c the fold opened (every DisclosureGroup open, the card shown whole in a tall window): every line of the READABLE form of the diff is drawn
//       (worked out here from the harness's raw lines: «diff --git a/<p> b/<p>» becomes «<p>», «index», «--- a/», «+++ b/» and the /dev/null lines
//       between it and the first «@@» are left out, «@@ -a,b +c,d @@ …» becomes «linje c», every other line stands as it was), and no git header line is drawn
//   S4d the same window with a diff of narrow lines (picture nu-900x1400-skub-aaben-smal.png: the harness's request with only the lines of at most
//       60 characters): the left edge of every drawn diff line is at most 24 pt to the right of the fold title's left edge + 12 pt
//   S5a each of the four HIGH alerts on «Nu» shows a date and a time      S5b the alert text is Danish
//   S5c each alert row has an acknowledge button                          (finding 5)
//   S6a the STOP button's text is «Emergency STOP» in every window with STOP (it keeps its name)   S6b the app's Info.plist declares Danish (finding 6)
//   S7  for each of the five pages, at 760x600, 900x712 and 1280x900: state, Remote switch and STOP inside the content area, the page's
//       first line below STOP, the picture not empty                    S7 billederne: the 15 pictures + the card closed, open and open with narrow lines (18 files) all differ
//   S8  isolation: never visible, never active, nothing built that reads a store, a file, a process, a network or a port
//   S9  counter-test: a commit id of 40 characters above the fold, put into a copy of the source (PushRequestView), makes S4a red and the count grow by one
//   S9b the same with a mail address above the fold: S4a red and its mail count grows by one
//
// How it measures (test/remote-panel-sider-harness.swift): the real code in App.swift (the split view, the bar above the page, the
// header), Skubport.swift (the push card) and ChatsQueue.swift (the presses on «Venter på dig») is TAKEN FROM THE SOURCE TEXT and compiled
// into a harness with synthetic data; the alerts are built by the panel's own page logic (IssuesLogic.swift). A window that is never
// shown has no accessibility surface, so the harness shadows Text, Label, Button, DisclosureGroup and LazyVStack and reads what the panel
// draws from the live view tree, with the frame of every element. The window is NEVER shown: no focus, no picture of the screen.
// Run: node test/remote-panel-sider.mjs   (CMCP_PANEL_SOURCES = another Sources folder; CMCP_SIDER_TMP / CMCP_SIDER_PNG = work / picture folders;
//   without CMCP_SIDER_TMP the test makes its own folder under the system's tmp and removes it again when no line is DUMP)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

process.env.CMCP_LANGUAGE = 'da';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
const OWN = !process.env.CMCP_SIDER_TMP;
const BASE = process.env.CMCP_SIDER_TMP || mkdtempSync(join(os.tmpdir(), 'cmcp-sider-'));
const PNG = process.env.CMCP_SIDER_PNG || join(BASE, 'png');
const HOME = join(BASE, 'home');
for (const d of [BASE, PNG, HOME, join(BASE, 'mc')]) mkdirSync(d, { recursive: true });
const HARNESS = join(ROOT, 'test', 'remote-panel-sider-harness.swift');
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x86_64';
// what the harness compiles from the panel's own sources (pure logic and the button style; no store, no file, no process)
const FILES = ['I18n.swift', 'NavigationLogic.swift', 'SolidButton.swift', 'NowLogic.swift', 'QueueLogic.swift', 'ConnLogic.swift', 'SkubportLogic.swift', 'TerminalLogic.swift', 'IssuesLogic.swift'];

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 900) : ''}`); if (!c) fails.push(l); };
const fmt = (r) => r ? `[${r[0]},${r[1]} ${r[2]}x${r[3]}]` : 'mangler';

// ---------- the pieces of the real source ----------
const read = (f) => readFileSync(join(SRC, f), 'utf8');
function memberBlock(src, re) {   // a member from its first line to the first line that closes it at the same indent
  const ls = src.split('\n'), i = ls.findIndex((l) => re.test(l));
  if (i < 0) return null;
  const indent = ls[i].match(/^\s*/)[0];
  let j = i + 1;
  while (j < ls.length && ls[j] !== `${indent}}`) j++;
  return j < ls.length ? ls.slice(i, j + 1).join('\n') : null;
}
function probeAfter(text, anchor, name, missing, what) {
  const i = text == null ? -1 : text.indexOf(anchor);
  if (i < 0) { missing.push(what); return text; }
  return text.slice(0, i + anchor.length) + `.probe("${name}")` + text.slice(i + anchor.length);
}
const COMMIT_ID = '0123456789abcdef0123456789abcdef01234567';
const MAIL = 'p@example.invalid';
function pieces(app, skub, chats) {
  const missing = [];
  const pv = app.indexOf('struct PanelView: View {');
  const nv = pv < 0 ? -1 : app.indexOf('NavigationSplitView {', pv);
  const end = nv < 0 ? -1 : app.indexOf('.diagRefresh(diag)', nv);
  let body = end > nv && nv >= 0 ? app.slice(nv, end) : null;
  if (body == null) missing.push('NavigationSplitView i PanelView.body');
  else if (!/\balwaysBar\b/.test(body) || !/\bForm\s*\{/.test(body)) { missing.push('alwaysBar / Form i detaljekolonnen'); body = null; }
  let alwaysBar = memberBlock(app, /^\s*@ViewBuilder private var alwaysBar: some View \{/);
  let header = memberBlock(app, /^\s*@ViewBuilder private var header: some View \{/);
  if (alwaysBar == null) missing.push('alwaysBar');
  if (header == null) missing.push('header');
  alwaysBar = probeAfter(alwaysBar, '.buttonStyle(.solid(stopRed, large: true))', 'stop', missing, 'knappen STOP (.buttonStyle(.solid(stopRed …)))');
  header = probeAfter(header, '.background(Capsule().fill(color))', 'state', missing, 'status-kapslen (.background(Capsule().fill(color)))');
  header = probeAfter(header, '.toggleStyle(.switch)', 'remote', missing, 'Remote-kontakten (.toggleStyle(.switch))');
  let push = memberBlock(skub, /^struct PushRequestView: View \{/);
  if (push == null || !push.includes('SkubStore.shared')) { missing.push('PushRequestView (SkubStore.shared)'); push = null; }
  else push = push.replace('SkubStore.shared', 'harnessSkub');
  let tap = memberBlock(chats, /^\s*@ViewBuilder private func tap\(_ t: NowTap\) -> some View \{/);
  if (tap == null) missing.push('tap(_ t: NowTap) i ChatsQueue.swift');
  else tap = tap.replace('@ViewBuilder private func tap', '@ViewBuilder func tap');
  // the window's own line: the page and the smallest size the window may have
  const win = app.split('\n').find((l) => /PanelView\(\)/.test(l) && /\.frame\(/.test(l));
  const minW = Number((win || '').match(/minWidth:\s*(\d+)/)?.[1] || 760), minH = Number((win || '').match(/minHeight:\s*(\d+)/)?.[1] || 600);
  const root = win ? win.trim().replace(/PanelView\(\)(\.environmentObject\([^)]*\))?/, 'PanelViewUnderTest()') : 'PanelViewUnderTest().frame(minWidth: 760, minHeight: 600)';
  return { missing, body, alwaysBar, header, push, tap, root, minW, minH };
}
function generate(p) {
  return `import SwiftUI
import AppKit
import Foundation

// Made by test/remote-panel-sider.mjs from the panel's own source text - not edited by hand.
struct PanelViewUnderTest: View {
    let panel = harnessPanel
    @ObservedObject private var nav = harnessNav
    var body: some View {
        ${p.body}
    }
    private var pageCounts: PageCounts { PageCounts(now: 5, issues: 4) }
    private var shownAddress: String? { nil }
    @ViewBuilder private func section(_ name: String) -> some View {
        switch name {
        case "Connected clients": KlienterSection()
        case "Whiteboard & TV": TavleSection()
        case "Tilladelser": TilladelserSection()
        default: EmptyView()
        }
    }
${p.alwaysBar}
${p.header}
}

struct RootUnderTest: View {
    var body: some View {
        ${p.root}
    }
}

${p.push}

extension NowView {
${p.tap}
}
`;
}

// ---------- the alerts: the four HIGH texts, on two days (Europe/Copenhagen, December = UTC+1) ----------
const cph = (d, h, m) => Date.UTC(2026, 11, d, h - 1, m);
const ALERTS = [
  { id: 'unsigned-loosening', severity: 'HIGH', summary: 'Someone tried to switch something on without the panel (unsigned control change ignored)', at: cph(13, 9, 41), count: 1 },
  { id: 'refresh-reuse', severity: 'HIGH', summary: 'A used refresh token came back, not as a repeat within its window - the connection was revoked (possible stolen token)', at: cph(13, 14, 5), count: 1 },
  { id: 'stop', severity: 'HIGH', summary: 'Emergency STOP was pressed: remote access ended and credentials were deleted', at: cph(8, 11, 20), count: 1 },
  { id: 'tamper', severity: 'HIGH', summary: 'A terminal command aimed at the remote access controls was refused', at: cph(8, 8, 32), count: 1 },
];
const ALERTS_FILE = join(BASE, 'alerts.json');
writeFileSync(ALERTS_FILE, JSON.stringify(ALERTS));

// ---------- build and run ----------
function build(name, gen) {
  const file = join(BASE, `${name}.swift`), bin = join(BASE, name);
  writeFileSync(file, gen);
  return new Promise((resolve) => {
    const c = spawn('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${ARCH}-apple-macos14.0`, '-module-cache-path', join(BASE, 'mc'),
      '-o', bin, ...FILES.map((f) => join(SRC, f)), HARNESS, file], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code, err, bin, file }));
  });
}
function run(bin, specs, png) {
  const env = { ...process.env, HOME, CFFIXED_USER_HOME: HOME, TMPDIR: BASE, TZ: 'Europe/Copenhagen', CMCP_LANGUAGE: 'da' };
  const args = [...(png ? ['--png', png] : []), '--min-w', String(P.minW), '--min-h', String(P.minH), '--alerts', ALERTS_FILE, '--scenarios', ...specs];
  return new Promise((resolve) => {
    const c = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => c.kill('SIGKILL'), 150_000);
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (status) => {
      clearTimeout(timer);
      try { resolve({ out: JSON.parse(out.trim().split('\n').pop()), status }); } catch { resolve({ out: null, status, err: err.slice(0, 600) }); }
    });
  });
}

// ---------- the scenarios ----------
const SIZES = [[760, 600], [900, 712], [1280, 900]];
const PAGES = ['nu', 'forbindelser', 'tavle', 'fejl', 'mere'];
const TITLE = { nu: 'Nu', forbindelser: 'Forbindelser', tavle: 'Tavle & TV', fejl: 'Fejl og advarsler', mere: 'Mere' };
// the opened card is shown whole, in a tall window (at 900x712 the folded and the opened card would be the same picture while the card has no fold)
const SKUB = 'nu-900x712-skub', AABEN = 'nu-900x1400-skub-aaben', SMAL = 'nu-900x1400-skub-aaben-smal';
const s7name = (page, [w, h]) => `s7-${page}-${w}x${h}`;
const GROUPS = [[`${SKUB}:900:712:nu:skub`], [`${AABEN}:900:1400:nu:skub-aaben`], [`${SMAL}:900:1400:nu:skub-aaben-smal`],
  ...PAGES.map((pg) => SIZES.map(([w, h]) => `${s7name(pg, [w, h])}:${w}:${h}:${pg}:plain`))];

// ---------- go ----------
const app = read('App.swift'), skub = read('Skubport.swift'), chats = read('ChatsQueue.swift');
const P = pieces(app, skub, chats);
let R = null, runErr = '', data = null, BIN = null;
const MUT = {};
if (P.missing.length === 0) {
  // the counter-test: a commit id above the fold in a copy of the push card
  const mutPush = skub.replace(/(struct PushRequestView: View \{[\s\S]*?VStack\(alignment: \.leading, spacing: 8\) \{\n)/, `$1            Text("${COMMIT_ID}")\n`);
  const PM = mutPush === skub ? null : pieces(app, mutPush, chats);
  // the same counter-test with a mail address in the same place (S9b): the anchor must stand exactly once in PushRequestView
  const pvBlock = memberBlock(skub, /^struct PushRequestView: View \{/), ANCH = 'VStack(alignment: .leading, spacing: 8) {\n';
  MUT.mailAnchors = pvBlock ? pvBlock.split(ANCH).length - 1 : 0;
  const mutMail = MUT.mailAnchors === 1 ? skub.replace(pvBlock, () => pvBlock.replace(ANCH, () => `${ANCH}            Text("${MAIL}")\n`)) : null;
  const PB = mutMail ? pieces(app, mutMail, chats) : null;
  const [b, m, mm] = await Promise.all([build('baseline', generate(P)), PM && PM.missing.length === 0 ? build('mutant', generate(PM)) : Promise.resolve(null),
    PB && PB.missing.length === 0 ? build('mutant-mail', generate(PB)) : Promise.resolve(null)]);
  MUT.built = m; MUT.pieces = PM; MUT.mailBuilt = mm; MUT.mailPieces = PB;
  if (b.code !== 0) runErr = `bygget går ikke: ${b.err.split('\n').filter((l) => /error:/.test(l)).slice(0, 4).join(' | ')}`;
  else {
    BIN = b.bin;
    const [runs, mrun, mmrun] = await Promise.all([Promise.all(GROUPS.map((g) => run(b.bin, g, PNG))),
      m && m.code === 0 ? run(m.bin, [`${SKUB}:900:712:nu:skub`], null) : Promise.resolve(null),
      mm && mm.code === 0 ? run(mm.bin, [`${SKUB}:900:712:nu:skub`], null) : Promise.resolve(null)]);
    const bad = runs.filter((r) => !r.out);
    if (bad.length) runErr = `selerne svarede ikke (${bad.length} af ${runs.length}; status ${bad[0].status}) ${bad[0].err || ''}`;
    else { R = runs.flatMap((r) => r.out.scenarios); data = runs[0].out.data; }
    if (mrun) { MUT.out = mrun.out ? mrun.out.scenarios[0] : null; MUT.err = mrun.err; }
    if (mmrun) { MUT.mailOut = mmrun.out ? mmrun.out.scenarios[0] : null; MUT.mailErr = mmrun.err; }
  }
}
const S = (n) => (R || []).find((s) => s.name === n);
const anchors = P.missing.length ? `anker mangler i kilden: ${P.missing.join('; ')}` : runErr || '';

// ---------- reading a window ----------
const textsOf = (s) => (s.elements || []).filter((e) => e.k === 'text' || (e.k === 'button' && e.t)).map((e) => ({ t: e.t, r: e.r, k: e.k }));
const named = (s, n) => (s.elements || []).filter((e) => e.n === n).map((e) => e.r).sort((a, b) => a[1] - b[1])[0];
const inside = (r, c) => r && c && r[0] >= c[0] - 0.5 && r[1] >= c[1] - 0.5 && r[0] + r[2] <= c[0] + c[2] + 0.5 && r[1] + r[3] <= c[1] + c[3] + 0.5;
const centreIn = (r, c) => { const x = r[0] + r[2] / 2, y = r[1] + r[3] / 2; return x >= c[0] - 1 && x <= c[0] + c[2] + 1 && y >= c[1] - 1 && y <= c[1] + c[3] + 1; };
const patchSet = new Set(data ? data.patch : []);
function card(s) {
  const tx = textsOf(s);
  const count = (re) => tx.reduce((n, x) => n + ((x.t.match(re) || []).length), 0);
  return {
    sha: count(/\b[0-9a-f]{40}\b/g), mail: count(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g), overview: count(/\bfiles? changed\b/g),
    patch: tx.filter((x) => patchSet.has(x.t)).length, tx,
  };
}

// The diff as a person reads it, worked out HERE from the raw lines - the panel's own code for it is never called.
// Between a «diff --git a/<p> b/<p>» line and the first «@@» line: the «diff --git» line becomes «<p>», and the lines «index …», «--- a/…», «+++ b/…»,
// «--- /dev/null» and «+++ /dev/null» are left out; «@@ -a,b +c,d @@ …» becomes «linje c»; every other line (also «###», +/- and unchanged lines) stands as it was,
// except that an empty line is drawn as one space (the card draws «line.isEmpty ? " " : line»). A «### » or «--- commit » line ends the header area (as the panel's pushReadableLines does, SkubportLogic.swift l.162).
// `heads` are the raw git header lines (the «diff --git» line and the lines left out): none of them may be drawn.
function readableForm(raw) {
  const want = [], heads = []; let header = false;
  for (const l of raw) {
    if (l.startsWith('### ')) { header = false; want.push(l); continue; }
    if (l.startsWith('--- commit ')) header = false;   // a commit message line ends the header area (like the panel's pushReadableLines, SkubportLogic.swift; the frozen `laesbar` in panel-sider-skub-maaling.mjs does not reset here, which no harness data reaches)
    const dg = l.match(/^diff --git a\/(.+) b\/\1$/);
    if (dg || l.startsWith('diff --git ')) { header = true; heads.push(l); want.push(dg ? dg[1] : l.slice(l.lastIndexOf(' b/') + 3)); continue; }
    if (l.startsWith('@@ ')) {
      header = false;
      const h = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (h) { want.push(`linje ${h[1]}`); continue; }
    } else if (header && /^(?:index |--- a\/|\+\+\+ b\/|--- \/dev\/null|\+\+\+ \/dev\/null)/.test(l)) { heads.push(l); continue; }
    want.push(l === '' ? ' ' : l);   // the card draws an empty line as one space
  }
  return { want, heads };
}
const HEADLINE = /^(?:diff --git |index [0-9a-f]+\.\.[0-9a-f]+|--- a\/|\+\+\+ b\/|--- \/dev\/null|\+\+\+ \/dev\/null)/;
// each wanted line is paired with ONE drawn text: a multiset, not a set («linje 1» and equal +/- lines stand more than once in the diff)
function pairLines(want, drawn) {
  const pool = new Map();
  for (const d of drawn) { const a = pool.get(d.t); if (a) a.push(d); else pool.set(d.t, [d]); }
  const hit = []; let miss = 0;
  for (const w of want) { const a = pool.get(w); if (a && a.length) hit.push(a.shift()); else miss++; }
  return { hit, miss };
}
const FOLD_TITLE = /^Vis hele ændringen \(\d+ linjer\)$/;

// S5: the four HIGH texts are the monitor's own
{
  const mon = readFileSync(join(ROOT, 'mcp-server', 'remote', 'monitor.js'), 'utf8');
  const found = ALERTS.filter((a) => mon.includes(a.summary)).length;
  check('S5 forudsætning: de fire HIGH-tekster i prøven er ordret dem, overvågningen skriver (mcp-server/remote/monitor.js)', found === ALERTS.length, `${found} af ${ALERTS.length} findes ordret`);
}
const sk = S(SKUB), ab = S(AABEN);
const c0 = sk ? card(sk) : null;
check('S4a «Nu» 900x712, skub-kortet lukket: ingen SHA på 40 tegn, ingen mailadresse, højst én filoversigt, ingen patch-linje tegnet',
  !!c0 && c0.sha === 0 && c0.mail === 0 && c0.overview <= 1 && c0.patch === 0,
  c0 ? `${c0.sha} SHA / ${c0.mail} mail / filoversigt ${c0.overview} gange / ${c0.patch} patch-linjer` : anchors);
{
  const clr = sk && sk.contentLayoutRect;
  const find = (re) => c0 && c0.tx.find((x) => re.test(x.t));
  const btn = sk && (sk.elements || []).find((e) => e.k === 'button' && e.t === 'Afvis');
  const items = c0 ? [['SLET-linjen', find(/^SLET /)?.r], ['TVUNGET-linjen', find(/TVUNGET/)?.r], ['binær-linjen', find(/^Binær fil/)?.r],
    ['«Afvis»', btn ? btn.r : find(/^Afvis$/)?.r], ['«Godkend med Touch ID»', find(/^Godkend med Touch ID$/)?.r]] : [];
  const bottom = clr ? clr[1] + clr[3] : 0;
  const bad = items.filter(([, r]) => !inside(r, clr));
  check('S4b samme vindue: SLET-, TVUNGET- og binær-linjen og knapperne «Afvis» og «Godkend med Touch ID» er synlige uden at åbne noget',
    !!c0 && items.length === 5 && bad.length === 0,
    c0 ? (bad.length ? bad.map(([n, r]) => `${n} ${r ? `ligger ${r[1] >= bottom ? 'under folden' : 'delvist uden for'} (y ${r[1]}..${r[1] + r[3]}, synligt til y ${bottom})` : 'findes ikke'}`).join(' · ')
      : `alle fem inde i contentLayoutRect ${fmt(clr)}`) : anchors);
}
{
  const c1 = ab ? card(ab) : null;
  const hasFold = /\bDisclosureGroup\b/.test(skub);
  const title = c1 && c1.tx.find((x) => FOLD_TITLE.test(x.t));
  const { want, heads } = readableForm(data ? data.patch : []);
  const pair = title ? pairLines(want, c1.tx.filter((x) => x.r[1] > title.r[1])) : null;   // the lines of the diff stand below the fold's title
  const headSet = new Set(heads), drawnHeads = c1 ? c1.tx.filter((x) => headSet.has(x.t) || HEADLINE.test(x.t)).length : 0;
  const n = pair ? pair.hit.length : 0;
  check('S4c folden åbnet (DisclosureGroup): hver linje i den læsbare form er tegnet, og ingen git-hovedlinje er tegnet', !!c1 && !!pair && want.length > 0 && n === want.length && drawnHeads === 0,
    c1 ? `${n} af ${want.length} forventede linjer tegnet · ${drawnHeads} git-hovedlinjer tegnet · kilden har ${hasFold ? 'en DisclosureGroup' : 'ingen DisclosureGroup (patchen står altid åben)'}${title ? '' : ' · foldens titel «Vis hele ændringen (N linjer)» findes ikke'}` : anchors);
}
// S4d: a diff of narrow lines stands to the left in its box (a scroll view with both axes centres content that is narrower than itself)
{
  const sm = S(SMAL), tx = sm ? textsOf(sm) : [];
  const title = tx.find((x) => FOLD_TITLE.test(x.t));
  const narrow = data && Array.isArray(data.narrow) ? data.narrow : [];
  const { want } = readableForm(narrow);
  const pair = title ? pairLines(want, tx.filter((x) => x.r[1] > title.r[1])) : null;
  const edge = title ? title.r[0] + 12 : 0;   // the fold's indent in the harness (DisclosureGroup: content().padding(.leading, 12))
  const gaps = pair ? pair.hit.map((x) => x.r[0] - edge) : [], worst = gaps.length ? Math.max(...gaps) : null;
  const premise = narrow.length > 0 && narrow.length < (data ? data.patch.length : 0) && narrow.every((l) => l.length <= 60);
  const pic = { there: existsSync(join(PNG, `${SMAL}.png`)) };
  check('S4d folden åbnet, kun smalle linjer (nu-900x1400-skub-aaben-smal.png): venstre kant af hver tegnet diff-linje ligger højst 24 pt til højre for foldens titel + 12 pt',
    !!sm && !!title && premise && pair.miss === 0 && gaps.length === want.length && worst !== null && worst <= 24 && pic.there && sm.ink > 0.01,
    sm ? (!title ? 'foldens titel «Vis hele ændringen (N linjer)» findes ikke' : !premise ? `forudsætning: ${narrow.length} smalle linjer af ${data ? data.patch.length : 0}, ikke alle højst 60 tegn`
      : `største afstand ${worst === null ? 'ingen linje målt' : `${worst} pt`} (grænse 24 pt) · ${gaps.length} af ${want.length} diff-linjer målt · billedet ${pic.there ? 'findes' : 'mangler'}`)
      : (anchors || `scenariet mangler i harness-data (ingen måling af ${SMAL})`));   // red without a scenario, and now says why (anchors is '' when the harness ran but did not measure it)
}

// S5a-c: the four alert rows on «Nu»
const DAY = /\b(?:\d{1,2}\.? ?\/ ?\d{1,2}|\d{1,2}\.? ?(?:jan|feb|mar|apr|maj|jun|jul|aug|sep|okt|nov|dec)\w*\.?|\d{1,2}\.\d{1,2}\.\d{2,4}|i dag|i går|mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag)/i;
const CLOCK = /\b\d{1,2}[.:]\d{2}\b/;
const EN = /\b(?:the|and|was|were|not|with|without|from|that|this|been|someone|tried|switch|something|used|came|back|pressed|ended|aimed|refused|revoked|deleted|stolen|within|after|ignored|possible|access|credentials|command|high)\b/i;
const rows = sk ? ALERTS.map((a) => {
  const r = named(sk, `tap:alert:${a.id}`);
  const tx = r ? textsOf(sk).filter((x) => centreIn(x.r, r)) : [];
  return { id: a.id, r, tx, all: tx.map((x) => x.t).join(' | ') };
}) : [];
const haveRows = rows.length === ALERTS.length && rows.every((x) => x.r);
check('S5a hver af de fire HIGH-alarmer øverst på «Nu» viser dato og klokkeslæt', haveRows && rows.every((x) => x.tx.some((t) => CLOCK.test(t.t)) && x.tx.some((t) => DAY.test(t.t))),
  haveRows ? rows.map((x) => `${x.id}: ${x.tx.filter((t) => CLOCK.test(t.t) || DAY.test(t.t)).map((t) => `«${t.t}»`).join(' ') || 'intet tidspunkt'}`).join(' · ') : `alarmrækkerne findes ikke i vinduet ${anchors}`);
check('S5b alarmteksten er dansk (de fire tekster overvågningen skriver)', haveRows && rows.every((x) => !EN.test(x.all)),
  haveRows ? rows.map((x) => `${x.id}: ${(x.all.match(new RegExp(EN.source, 'gi')) || []).slice(0, 4).join(',') || 'ingen engelske ord'}`).join(' · ') : anchors);
check('S5c hver alarmrække har en kvittér-knap', haveRows && rows.every((x) => x.tx.some((t) => /kvitt/i.test(t.t))),
  haveRows ? rows.map((x) => `${x.id}: ${x.tx.filter((t) => t.k === 'button').map((t) => `«${t.t}»`).join(' ') || 'ingen knap'}`).join(' · ') : anchors);

// S6a: «Emergency STOP» keeps its name; in every window with a STOP button the button's text is exactly that (and the button keeps a text)
{
  const all = R || [];
  const withStop = all.map((s) => {
    const stop = named(s, 'stop');
    return { n: s.name, texts: stop ? textsOf(s).filter((x) => centreIn(x.r, stop) && x.t.trim()).map((x) => x.t.trim()) : null };
  }).filter((w) => w.texts);
  const wrong = withStop.filter((w) => w.texts.length === 0 || w.texts.some((t) => t !== 'Emergency STOP'));
  const seen = [...new Set(withStop.flatMap((w) => w.texts))];
  check('S6a «Emergency STOP» beholder sit navn: STOP-knappens tekst er «Emergency STOP» i hvert vindue med STOP (svar 30/11, F11)', withStop.length > 0 && wrong.length === 0,
    all.length ? `STOP-knappen står i ${withStop.length} af ${all.length} vinduer · STOP-knappens tekst: ${seen.map((t) => `«${t}»`).join(' ') || 'mangler'}${wrong.length ? ` · afviger i ${wrong.length}: ${wrong.map((w) => `${w.n} ${w.texts.map((t) => `«${t}»`).join(' ') || 'ingen tekst'}`).join(' · ')}` : ''}` : anchors);
}
// S6b: the Info.plist
{
  const sh = readFileSync(join(ROOT, 'remote-panel', 'build.sh'), 'utf8');
  const m = sh.match(/cat >\s*"\$NEW\/Contents\/Info\.plist" <<PLIST\n([\s\S]*?)\nPLIST/);
  const plist = m ? m[1] : '';
  const region = /<key>CFBundleDevelopmentRegion<\/key>\s*<string>da<\/string>/.test(plist);
  const locs = /<key>CFBundleLocalizations<\/key>\s*<array>[\s\S]*?<string>da<\/string>[\s\S]*?<\/array>/.test(plist);
  check('S6b appens Info.plist (remote-panel/build.sh) erklærer dansk (CFBundleDevelopmentRegion og CFBundleLocalizations)', !!m && region && locs,
    m ? `CFBundleDevelopmentRegion ${region ? 'da' : 'mangler'} · CFBundleLocalizations ${locs ? 'med da' : 'mangler'}` : 'Info.plist-blokken findes ikke i build.sh');
}

// S7: the five pages in three sizes
const pngInfo = (n) => { const f = join(PNG, `${n}.png`); return { n, f, there: existsSync(f), hash: existsSync(f) ? createHash('sha256').update(readFileSync(f)).digest('hex') : null }; };
for (const pg of PAGES) {
  const parts = SIZES.map((sz) => {
    const n = s7name(pg, sz), s = S(n), label = `${sz[0]}x${sz[1]}`;
    if (!s) return { ok: false, label, d: anchors || 'ingen måling' };
    const clr = s.contentLayoutRect, st = named(s, 'state'), rm = named(s, 'remote'), sp = named(s, 'stop'), first = named(s, 'first');
    const ins = inside(st, clr) && inside(rm, clr) && inside(sp, clr);
    const below = !!(first && sp) && first[1] >= sp[1] + sp[3] - 0.5 && first[1] >= clr[1] - 0.5;
    const pic = pngInfo(n), inked = pic.there && s.ink > 0.01 && s.colors > 100;
    return { ok: ins && below && inked, label, d: ins && below && inked ? 'ok' : `${ins ? '' : `state${fmt(st)} remote${fmt(rm)} stop${fmt(sp)} uden for ${fmt(clr)} `}${below ? '' : `første linje ${fmt(first)} ikke under STOP ${fmt(sp)} `}${inked ? '' : `billedet er tomt (${pic.there ? `${(100 * (s.ink || 0)).toFixed(1)} % blæk` : 'findes ikke'}) `}`.trim() };
  });
  check(`S7 «${TITLE[pg]}»: i 760x600, 900x712 og 1280x900 ligger status, Remote-kontakt og STOP inde i contentLayoutRect, sidens første linje under STOP, billedet er ikke tomt`,
    parts.every((p) => p.ok), parts.map((p) => `${p.label}: ${p.d}`).join(' || '));
}
{
  const names = [SKUB, AABEN, SMAL, ...PAGES.flatMap((pg) => SIZES.map((sz) => s7name(pg, sz)))];
  const infos = names.map(pngInfo), s7 = infos.slice(3);
  const methods = [...new Set((R || []).map((s) => s.picture && s.picture.split(' ')[0]))].join(', ');
  const ok = infos.every((i) => i.there) && new Set(infos.map((i) => i.hash)).size === infos.length;
  check('S7 billederne: 18 forskellige PNG-filer (de 15 sider og skub-kortet lukket, åbent og åbent med smalle linjer; to byte-ens billeder er en prøvefejl)', ok,
    `${s7.filter((i) => i.there).length} sider + skub-kortet lukket/åbent/åbent-smalt: ${new Set(infos.filter((i) => i.hash).map((i) => i.hash)).size} af ${infos.length} forskellige · metode ${methods || 'ingen'}`);
}

// S8: isolation
{
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const built = [HARNESS, join(BASE, 'baseline.swift'), ...FILES.map((f) => join(SRC, f))].filter(existsSync);
  const forbidden = [[/(?<!NSApplication)\.shared\b/, '.shared'], [/\bProcess\s*\(/, 'Process'], [/\bURLSession\b|\bNWConnection\b|\bNWListener\b|\bCFSocket\b|\bsocket\s*\(/, 'net/socket'],
    [/\b4732[12]\b/, 'port'], [/\.local\/state|\.cloudflared|Library\//, 'hjemmesti'], [/\bSecItem\w*|\bLAContext\b/, 'nøglering'], [/\bTunnelConfigStore\b|\bOverviewStore\b|\bDiagStore\b|\bSkubStore\b|\bAlertStore\b/, 'butik']];
  const bad = [];
  for (const f of built) { const t = strip(readFileSync(f, 'utf8')); for (const [re, why] of forbidden) if (re.test(t)) bad.push(`${f.split('/').pop()}: ${why}`); }
  const all = R || [];
  const shown = all.filter((s) => s.isVisible || s.appActive);
  const expected = 3 + PAGES.length * SIZES.length;   // the closed card, the open card, the open card with narrow lines, and the five pages in three sizes
  check('S8 isolation: aldrig synligt (isVisible false ved hver måling), aldrig aktiv, ingen .shared / proces / net / port / hjemmesti i det, der bygges',
    all.length === expected && shown.length === 0 && bad.length === 0,
    all.length ? `${all.length} vinduer, isVisible og NSApp.isActive ${shown.length ? 'IKKE false: ' + shown.map((s) => s.name).join(',') : 'false overalt'}${bad.length ? ' · ' + bad.join(' · ') : ''}` : anchors);
}

// S9: the counter-test
{
  let ok = false, d = anchors || 'ingen modprøve';
  if (c0 && MUT.pieces === null) d = 'anker mangler: «VStack(alignment: .leading, spacing: 8)» i PushRequestView';
  else if (c0 && MUT.pieces && MUT.pieces.missing.length) d = `anker mangler i kopien: ${MUT.pieces.missing.join('; ')}`;
  else if (c0 && MUT.built && MUT.built.code !== 0) d = `kopien bygger ikke: ${MUT.built.err.split('\n').filter((l) => /error:/.test(l)).slice(0, 3).join(' | ')}`;
  else if (c0 && !MUT.out) d = `kopien blev ikke målt ${MUT.err || ''}`;
  else if (c0) {
    const cm = card(MUT.out), red = cm.sha !== 0 || cm.mail !== 0 || cm.overview > 1 || cm.patch !== 0;
    ok = red && cm.sha === c0.sha + 1;
    d = `S4a ${red ? 'rød som ventet' : 'IKKE rød'} · SHA-tallet ${c0.sha} -> ${cm.sha} (skal vokse med én)`;
  }
  check('S9 modprøve: en SHA på 40 tegn over folden i en kopi af kilden gør S4a rød (og SHA-tallet vokser med én)', ok, d);
}
// S9b: the same counter-test with a mail address above the fold (S4a's mail count)
{
  let ok = false, d = anchors || 'ingen modprøve';
  if (c0 && MUT.mailAnchors !== 1) d = `anker mangler: «VStack(alignment: .leading, spacing: 8)» står ${MUT.mailAnchors} gange i PushRequestView (skal stå præcis én gang)`;
  else if (c0 && MUT.mailPieces && MUT.mailPieces.missing.length) d = `anker mangler i kopien: ${MUT.mailPieces.missing.join('; ')}`;
  else if (c0 && MUT.mailBuilt && MUT.mailBuilt.code !== 0) d = `kopien bygger ikke: ${MUT.mailBuilt.err.split('\n').filter((l) => /error:/.test(l)).slice(0, 3).join(' | ')}`;
  else if (c0 && !MUT.mailOut) d = `kopien blev ikke målt ${MUT.mailErr || ''}`;
  else if (c0) {
    const cm = card(MUT.mailOut), red = cm.sha !== 0 || cm.mail !== 0 || cm.overview > 1 || cm.patch !== 0;
    ok = red && cm.mail === c0.mail + 1;
    d = `S4a ${red ? 'rød som ventet' : 'IKKE rød'} · mailtallet ${c0.mail} -> ${cm.mail} (skal vokse med én)`;
  }
  check('S9b modprøve: en mailadresse over folden i en kopi af kilden gør S4a rød (og mailtallet vokser med én)', ok, d);
}
// ---------- SD: the push data this harness builds have the shape the real measure() makes ----------
// The harness prints the push request it builds (--push: its stat text, its diff and, per ref, dst, baseWhy, del, force); this test keeps
// no copy of the data. The shape comes from measure() in mcp-server/remote/skubport.js (read here, never run). Four rules:
//   (a) one block «<short branch>:» per ref without del in the stat text (the lines of `git diff --stat` below it), none for a delete
//   (b) one «N files changed» line per block, N the number of its file lines
//   (c) baseWhy «slettes» for a delete, else one of measure()'s Danish texts (read from skubport.js while this runs)
//   (d) the diff of every ref without del has measure()'s form (skubport.js l.346-357): its part starts at the line «### <src> -> <dst>  (»
//       and ends at the next such line, a «### SLET » or «### TVUNGET SKUB» line, or the end; the part has exactly one line «### NETTODIFF »;
//       after it the files of the `diff --git a/<f> b/<f>` lines are the block's file lines, in the same order (a «Bin» file stands as a line
//       «### BINÆR FIL i nettodiffen» instead); for each file the lines that begin with + or - after its first @@ line are the number after
//       « | », and the sums are the summary line's insertions and deletions (a missing term counts 0). The patches of the single commits,
//       before NETTODIFF, are not looked at.
// A red SD names every broken rule letter in at most 300 characters. The line «SD-TAL diff <N> linjer» says how many lines the diff has.
function sdLine(dump) {
  let js = '';
  try { js = readFileSync(join(ROOT, 'mcp-server', 'remote', 'skubport.js'), 'utf8'); } catch { return { ok: false, d: 'skubport.js kan ikke læses' }; }
  const one = (re) => { const m = [...js.matchAll(new RegExp(re.source, "g"))]; return m.length === 1 ? m[0][1] : null; };
  const gone = one(/baseWhy: T\('([^']+)'\), commits: 0/), now = one(/let base = now, why = T\('([^']+)'\)/),
    grown = one(/base = mb\.out; why = L`([^`]+)`/), nohist = one(/base = EMPTY_TREE; why = T\('([^']+)'\)/);
  if ([gone, now, grown, nohist].some((t) => t == null)) return { ok: false, d: `baseWhy-tekst findes ikke præcis én gang i skubport.js: slettes ${gone != null}, remoten nu ${now != null}, ny gren ${grown != null}, uden fælles historie ${nohist != null}` };
  const grownRe = new RegExp('^' + grown.split(/\$\{[^}]*\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[0-9a-f]{12}') + '$');
  const short = (dst) => dst.replace(/^refs\/(heads|tags)\//, '');
  const blocks = [], stray = []; let cur = null;
  for (const line of String(dump.stat).split('\n')) {
    if (!line.trim()) continue;
    if (/^\S/.test(line)) { cur = { head: line, body: [] }; blocks.push(cur); } else if (cur) cur.body.push(line); else stray.push(line);
  }
  const want = dump.refs.filter((r) => !r.del).map((r) => `${short(r.dst)}:`).sort(), have = blocks.map((b) => b.head).sort();
  const a = stray.length === 0 && want.length === have.length && want.every((h, i) => h === have[i]);
  const sumRe = /\b(\d+) files? changed\b/, sums = [];
  for (const b of blocks) {
    const found = b.body.filter((l) => sumRe.test(l)), n = b.body.filter((l) => l.includes(' | ')).length;
    sums.push(found.length !== 1 ? `«${b.head.slice(0, 20)}» har ${found.length} summalinjer` : Number(found[0].match(sumRe)[1]) !== n ? `«${b.head.slice(0, 20)}» siger ${found[0].match(sumRe)[1]} filer over ${n} fillinjer` : null);
  }
  const bad = sums.filter(Boolean), b = blocks.length > 0 && bad.length === 0;
  const wrong = dump.refs.filter((r) => (r.del ? r.baseWhy !== gone : r.baseWhy !== now && r.baseWhy !== nohist && !grownRe.test(r.baseWhy)));
  const c = dump.refs.length > 0 && wrong.length === 0;
  // (d) the diff of each ref without del
  const dl = typeof dump.diff === 'string' && dump.diff !== '' ? dump.diff.split('\n') : [];
  const isHead = (l) => l.startsWith('### ') && / -> .*  \(/.test(l);
  const isEnd = (l) => isHead(l) || l.startsWith('### SLET ') || l.startsWith('### TVUNGET SKUB');
  const partOf = (r) => {
    const name = short(r.dst), at = dl.map((l, i) => (l.startsWith('### ') && l.includes(` -> ${r.dst}  (`) ? i : -1)).filter((i) => i >= 0);
    if (at.length !== 1) return `${name}: ${at.length ? at.length + ' overskrifter' : 'ingen overskrift «### … -> ' + r.dst + '  (»'}`;
    let e = at[0] + 1; while (e < dl.length && !isEnd(dl[e])) e++;
    const part = dl.slice(at[0] + 1, e), nets = part.map((l, i) => (l.startsWith('### NETTODIFF ') ? i : -1)).filter((i) => i >= 0);
    if (nets.length !== 1) return `${name}: ${nets.length} NETTODIFF-linjer`;
    const net = part.slice(nets[0] + 1), blk = blocks.find((x) => x.head === `${name}:`);
    if (!blk) return `${name}: ingen stat-blok`;
    const files = blk.body.filter((l) => l.includes(' | ')).map((l) => { const i = l.lastIndexOf(' | '), t = l.slice(i + 3).trim(); return { f: l.slice(0, i).trim(), n: Number(t.split(/\s+/)[0]), bin: /^Bin\b/.test(t) }; });
    const secs = [];
    for (const l of net) {
      const m = l.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (m) { secs.push({ f: m[1], same: m[1] === m[2], at: false, plus: 0, minus: 0 }); continue; }
      const s = secs[secs.length - 1];
      if (!s) continue;
      if (!s.at) s.at = l.startsWith('@@');
      else if (l[0] === '+') s.plus++;
      else if (l[0] === '-') s.minus++;
    }
    const text = files.filter((f) => !f.bin), have = secs.map((s) => s.f), wantF = text.map((f) => f.f);
    if (have.length !== wantF.length || have.some((f, i) => f !== wantF[i]) || secs.some((s) => !s.same)) return `${name}: diff --git-filerne [${have.join(', ')}] er ikke fillinjerne [${wantF.join(', ')}]`;
    const lost = files.filter((f) => f.bin && !net.some((l) => l.startsWith('### BINÆR FIL i nettodiffen') && l.includes(f.f)));
    if (lost.length) return `${name}: ${lost.map((f) => f.f).join(', ')} er Bin i stat, men har ingen «### BINÆR FIL i nettodiffen»`;
    const off = secs.map((s, i) => (s.plus + s.minus !== text[i].n ? `${s.f} har ${s.plus + s.minus} +/- linjer, stat siger ${text[i].n}` : null)).filter(Boolean);
    if (off.length) return `${name}: ${off.join('; ')}`;
    const sm = blk.body.find((l) => sumRe.test(l)) || '', ins = Number((sm.match(/(\d+) insertions?\(\+\)/) || [])[1] || 0), del = Number((sm.match(/(\d+) deletions?\(-\)/) || [])[1] || 0);
    const p = secs.reduce((n, s) => n + s.plus, 0), m = secs.reduce((n, s) => n + s.minus, 0);
    if (p !== ins || m !== del) return `${name}: diffen har +${p} −${m}, summalinjen +${ins} −${del}`;
    return null;
  };
  const dBad = dump.refs.filter((r) => !r.del).map(partOf).filter(Boolean), d = dBad.length === 0;
  const okText = `(a) ${want.length} blok(ke) ${want.map((h) => `«${h}»`).join(' ')}, ingen andre`
    + ` · (b) hver blok har én summalinje lig sine fillinjer`
    + ` · (c) baseWhy ${dump.refs.map((r) => `«${r.baseWhy.slice(0, 30)}»`).join(' ')}`
    + ` · (d) ${dump.refs.filter((r) => !r.del).length} del(e) i measure()-form, ${dl.length} linjer i diffen`;
  const redText = [['a', a, `blokke i stat ${have.map((h) => `«${h.slice(0, 22)}»`).join(' ') || 'ingen'}, forventet ${want.map((h) => `«${h}»`).join(' ')}${stray.length ? `, ${stray.length} løse linjer` : ''}`],
    ['b', b, bad.join('; ') || 'ingen blokke'], ['c', c, wrong.map((r) => `${short(r.dst)} «${r.baseWhy}»`).join('; ') || 'ingen refs'], ['d', d, dBad.join('; ')]].filter((x) => !x[1]);
  const per = Math.floor((300 - 3 * Math.max(redText.length - 1, 0)) / Math.max(redText.length, 1));
  return { ok: a && b && c && d, d: a && b && c && d ? okText : redText.map(([l, , t]) => `(${l}) RØD: ${t}`.slice(0, per)).join(' · '), n: dl.length };
}
{
  const pushEnv = { ...process.env, HOME, CFFIXED_USER_HOME: HOME, TMPDIR: BASE };
  let dump = null;
  if (BIN) {
    const r = spawnSync(BIN, ['--push'], { encoding: 'utf8', env: pushEnv, timeout: 60_000, maxBuffer: 16 << 20 });
    try { dump = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { dump = null; }
  }
  const sd = dump ? sdLine(dump) : null;
  check('SD skubdata: harnessens PushRequest har den form, measure() laver (skubport.js): én blok «<gren>:» pr. ref uden del, én «N files changed»-linje pr. blok lig antallet af fillinjer, baseWhy dansk (slettes ved del), og hver del af diffen: overskrift, NETTODIFF, filer og +/- som stat-blokken',
    !!sd && sd.ok, sd ? sd.d : (anchors || 'harnessen svarede ikke på --push'));
  console.log(`SD-TAL diff ${sd && sd.n != null ? sd.n : 0} linjer`);
}

console.log(fails.length ? `\n${checks - fails.length}/${checks} OK - ${fails.length} DUMP` : `\n${checks}/${checks} OK`);
// The folder this test made itself (no CMCP_SIDER_TMP) is removed again when no line is DUMP; a folder given by CMCP_SIDER_TMP is never touched.
if (OWN && fails.length === 0 && BASE.startsWith(os.tmpdir()) && basename(BASE).startsWith('cmcp-sider-')) rmSync(BASE, { recursive: true, force: true });
process.exit(fails.length ? 1 : 0);
