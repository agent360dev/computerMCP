// The panel's WINDOW: does what must always be in view stand inside the window? The finding of 18/12-2026 (the panel at 900x712):
// the state, the Remote switch and «Emergency STOP» sat ABOVE the top of the window, and the sidebar's five rows lay outside their
// column. The cause: the split view (NavigationSplitView) is given the detail column's IDEAL height - the whole page - and is centred,
// so the top of it sticks out above the window. The other panel tests measure the logic; none of them has a window. This one has.
//
// How it measures (test/remote-panel-vindue-harness.swift): the real layout code in App.swift - the split view with its detail
// column, the bar above the page (alwaysBar), the header - and the real push card (Skubport.swift) are TAKEN FROM THE SOURCE TEXT and
// compiled into a harness with synthetic data. So a change to that code changes this test's verdict; a copy of the layout in the test
// would not. Around it stand synthetic stand-ins (no stores, files, processes, network, keychain). The window is NEVER shown: no
// focus, no pictures of the screen, no dialog. Frames come from probes behind the panel's own views and from AppKit's own geometry.
//   V1 (900x712, «Nu» with a push card) the state, the Remote switch and «Emergency STOP» lie wholly inside the window's content area
//   V2 (same window) the sidebar's five rows have a height and lie inside the sidebar column and the content area
//   V3 (same window) the first line on «Nu» lies below STOP and below the toolbar
//   V4 V1-V3 again at the smallest size (760x600), at 900x712 without the push card, and at 760x600 with all seven optional header
//      lines on (the header grows, so the detail column has less room: the Form under the bar gives way and scrolls, instead of pushing the
//      column taller than the window; the control: those lines are really drawn, STOP stands lower under the state word than without them)
//   V5 isolation: never visible, never active, nothing built that reads a store, a file, a process, a network or a port
//   V6 counter-test: a 1000 pt block under the bar, put into a copy of the source, makes V1 red and the overshoot grow
//   V7 the four pictures show the window's content (ink, colours) and differ
// Run: node test/remote-panel-vindue.mjs   (CMCP_PANEL_SOURCES = another Sources folder; CMCP_VINDUE_TMP / CMCP_VINDUE_PNG = work / picture folders;
//   without CMCP_VINDUE_TMP the test makes its own folder under the system's tmp and removes it again when no line is DUMP)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

process.env.CMCP_LANGUAGE = 'da';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
const OWN = !process.env.CMCP_VINDUE_TMP;
const BASE = process.env.CMCP_VINDUE_TMP || mkdtempSync(join(os.tmpdir(), 'cmcp-vindue-'));
const PNG = process.env.CMCP_VINDUE_PNG || join(BASE, 'png');
const HOME = join(BASE, 'home');
for (const d of [BASE, PNG, HOME, join(BASE, 'mc')]) mkdirSync(d, { recursive: true });
const HARNESS = join(ROOT, 'test', 'remote-panel-vindue-harness.swift');
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x86_64';
// what the harness compiles from the panel's own sources (pure logic and the button style; no store, no file, no process)
const FILES = ['I18n.swift', 'NavigationLogic.swift', 'SolidButton.swift', 'NowLogic.swift', 'QueueLogic.swift', 'ConnLogic.swift', 'SkubportLogic.swift', 'TerminalLogic.swift'];

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 700) : ''}`); if (!c) fails.push(l); };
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
function pieces(app, skub) {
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
  alwaysBar = probeAfter(alwaysBar, '.buttonStyle(.solid(stopRed, large: true))', 'stop', missing, 'knappen «Emergency STOP» (.buttonStyle(.solid(stopRed …)))');
  header = probeAfter(header, '.background(Capsule().fill(color))', 'state', missing, 'status-kapslen (.background(Capsule().fill(color)))');
  header = probeAfter(header, '.toggleStyle(.switch)', 'remote', missing, 'Remote-kontakten (.toggleStyle(.switch))');
  let push = memberBlock(skub, /^struct PushRequestView: View \{/);
  if (push == null || !push.includes('SkubStore.shared')) { missing.push('PushRequestView (SkubStore.shared)'); push = null; }
  else push = push.replace('SkubStore.shared', 'harnessSkub');
  // the window's own line: the page and the smallest size the window may have
  const win = app.split('\n').find((l) => /PanelView\(\)/.test(l) && /\.frame\(/.test(l));
  const minW = Number((win || '').match(/minWidth:\s*(\d+)/)?.[1] || 760), minH = Number((win || '').match(/minHeight:\s*(\d+)/)?.[1] || 600);
  const root = win ? win.trim().replace(/PanelView\(\)(\.environmentObject\([^)]*\))?/, 'PanelViewUnderTest()') : 'PanelViewUnderTest().frame(minWidth: 760, minHeight: 600)';
  return { missing, body, alwaysBar, header, push, root, minW, minH, windowLine: !!win };
}
function generate(p) {
  return `import SwiftUI
import AppKit
import Foundation

// Made by test/remote-panel-vindue.mjs from the panel's own source text - not edited by hand.
struct PanelViewUnderTest: View {
    let panel = harnessPanel
    @ObservedObject private var nav = harnessNav
    var body: some View {
        ${p.body}
    }
    private var pageCounts: PageCounts { PageCounts(now: 5, issues: 4) }
    private var shownAddress: String? { nil }
    @ViewBuilder private func section(_ name: String) -> some View { EmptyView() }
${p.alwaysBar}
${p.header}
}

struct RootUnderTest: View {
    var body: some View {
        ${p.root}
    }
}

${p.push}
`;
}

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
  const env = { ...process.env, HOME, CFFIXED_USER_HOME: HOME, TMPDIR: BASE };
  const args = [...(png ? ['--png', png] : []), '--min-w', String(P.minW), '--min-h', String(P.minH), '--scenarios', ...specs];
  const r = spawnSync(bin, args, { encoding: 'utf8', env, timeout: 150_000, maxBuffer: 64 << 20 });
  try { return { out: JSON.parse(r.stdout.trim().split('\n').pop()), status: r.status }; } catch { return { out: null, status: r.status, err: `${r.stderr}`.slice(0, 600) }; }
}

// ---------- the verdicts ----------
const inside = (r, c) => r && c && r[0] >= c[0] - 0.5 && r[1] >= c[1] - 0.5 && r[0] + r[2] <= c[0] + c[2] + 0.5 && r[1] + r[3] <= c[1] + c[3] + 0.5;
function judge(s) {
  const p = s.probes || {}, clr = s.contentLayoutRect, bar = clr ? clr[1] : 0;
  const v1ok = ['state', 'remote', 'stop'].every((k) => inside(p[k], clr));
  const rows = s.rows || [];
  const v2ok = rows.length === 5 && rows.every((r) => r[3] > 0 && inside(r, s.sidebar) && inside(r, clr));
  const v3ok = !!(p.first && p.stop) && p.first[1] >= p.stop[1] + p.stop[3] - 0.5 && p.first[1] >= bar - 0.5;
  const top = Math.min(...['state', 'remote', 'stop'].map((k) => (p[k] ? p[k][1] : Infinity)));
  return {
    v1: { ok: v1ok, d: `${v1ok ? 'inde i' : 'uden for'} contentLayoutRect ${fmt(clr)}: state${fmt(p.state)} remote${fmt(p.remote)} stop${fmt(p.stop)}` },
    v2: { ok: v2ok, d: `${rows.length} rækker ${v2ok ? 'inde i' : 'uden for'} sidebar ${fmt(s.sidebar)} / contentLayoutRect ${fmt(clr)}: ${rows.map((r, i) => `${i}${fmt(r)}`).join(' ')}` },
    v3: { ok: v3ok, d: `første linje y=${p.first ? p.first[1] : '?'} · STOP nederst y=${p.stop ? p.stop[1] + p.stop[3] : '?'} · toolbar nederst y=${bar}` },
    overshoot: Number.isFinite(top) ? bar - top : null,
  };
}

// ---------- go ----------
const BLOCK = 1000;   // pt: taller than the window itself, so it cannot be absorbed by a column that is held to the window's height
const app = read('App.swift'), skub = read('Skubport.swift');
const P = pieces(app, skub);
// the seven optional lines under the header's first line (the same names as test/remote-panel-topfelt.mjs)
const ALLE_LINJER = ['svarer-ikke', 'note', 'uden-forbindelse', 'udefra', 'tunnel', 'kontrolfil', 'besked'];
const SPECS = ['nu-900x712-skub:900:712:skub', 'nu-760x600-skub:760:600:skub', 'nu-900x712-uden-skub:900:712:ingen',
  `nu-760x600-alle-linjer:760:600:skub:${ALLE_LINJER.join(',')}`];
let R = null, runErr = '', BIN = null;
if (P.missing.length === 0) {
  const mutApp = app.replace(/^(\s*)alwaysBar\s*$/m, `$1alwaysBar\n$1Color.clear.frame(height: ${BLOCK})`);
  const PM = mutApp === app ? null : pieces(mutApp, skub);
  const [b, m] = await Promise.all([build('baseline', generate(P)), PM && PM.missing.length === 0 ? build('mutant', generate(PM)) : Promise.resolve(null)]);
  if (b.code !== 0) runErr = `bygget går ikke: ${b.err.split('\n').filter((l) => /error:/.test(l)).slice(0, 4).join(' | ')}`;
  else {
    BIN = b.bin;
    const r = run(b.bin, SPECS, PNG);
    if (!r.out) runErr = `selerne svarede ikke (status ${r.status}) ${r.err || ''}`; else R = r.out.scenarios;
  }
  var MUT = { built: m, pieces: PM };
  if (m && m.code === 0) { const r = run(m.bin, [SPECS[0]], null); MUT.out = r.out ? r.out.scenarios[0] : null; MUT.err = r.err; }
}
const S = (n) => (R || []).find((s) => s.name === n);
const anchors = P.missing.length ? `anker mangler i kilden: ${P.missing.join('; ')}` : runErr || '';
const J = {};
for (const sp of SPECS) { const n = sp.split(':')[0]; J[n] = S(n) ? judge(S(n)) : null; }
const j0 = J['nu-900x712-skub'];

check('V1 900x712, «Nu» med skub-kort: status, Remote-kontakt og «Emergency STOP» ligger helt inde i contentLayoutRect', !!j0 && j0.v1.ok, j0 ? j0.v1.d : anchors);
check('V2 samme vindue: sidebarens fem rækker har hver en ramme (højde > 0) inde i sidebaren og i contentLayoutRect', !!j0 && j0.v2.ok, j0 ? j0.v2.d : anchors);
check('V3 samme vindue: første linje på «Nu» ligger under STOPs nederste kant og under toolbaren', !!j0 && j0.v3.ok, j0 ? j0.v3.d : anchors);
{
  const parts = ['nu-760x600-skub', 'nu-900x712-uden-skub', 'nu-760x600-alle-linjer'].map((n) => ({ n, j: J[n] }));
  // the control: with the seven lines on, STOP stands lower under the state word than at the same size without them (a distance inside
  // the same column, so it does not move when the column is centred) - else the third case would measure the smallest header again
  const gap = (n) => { const q = (S(n) || {}).probes || {}; return q.state && q.stop ? q.stop[1] - q.state[1] : null; };
  const g0 = gap('nu-760x600-skub'), g7 = gap('nu-760x600-alle-linjer');
  const linesOn = g0 != null && g7 != null && g7 >= g0 + 80;
  const ok = parts.every(({ j }) => j && j.v1.ok && j.v2.ok && j.v3.ok) && linesOn;
  check('V4 V1-V3 igen ved 760x600, ved 900x712 uden skub-kortet og ved 760x600 med alle header-linjer tændt (de syv linjer under første linje)', ok,
    parts.map(({ n, j }) => j
      ? `${n}: V1 ${j.v1.ok ? 'ok' : j.v1.d} · V2 ${j.v2.ok ? 'ok' : j.v2.d.slice(0, 120)} · V3 ${j.v3.ok ? 'ok' : j.v3.d}` : `${n}: ${anchors || 'ingen måling'}`).join(' || ')
    + ` || linjerne tændt: ${linesOn ? 'ja' : 'NEJ'} (STOP ${g7 == null ? '?' : g7} pt under statusordet med de syv linjer, ${g0 == null ? '?' : g0} pt uden)`);
}
{
  const files = [join(SRC, 'App.swift'), join(SRC, 'Skubport.swift'), ...FILES.map((f) => join(SRC, f)), HARNESS, join(BASE, 'baseline.swift')].filter(existsSync);
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  // what is BUILT: the harness, the spliced file and the pure logic files - not the whole of App.swift (only pieces of it are taken)
  const built = [HARNESS, join(BASE, 'baseline.swift'), ...FILES.map((f) => join(SRC, f))].filter(existsSync);
  const bad = [];
  const forbidden = [[/(?<!NSApplication)\.shared\b/, '.shared'], [/\bProcess\s*\(/, 'Process'], [/\bURLSession\b|\bNWConnection\b|\bNWListener\b|\bCFSocket\b|\bsocket\s*\(/, 'net/socket'],
    [/\b4732[12]\b/, 'port'], [/\.local\/state|\.cloudflared|Library\//, 'hjemmesti'], [/\bSecItem\w*|\bLAContext\b/, 'nøglering'], [/\bTunnelConfigStore\b|\bOverviewStore\b|\bDiagStore\b|\bSkubStore\b/, 'butik']];
  for (const f of built) { const t = strip(readFileSync(f, 'utf8')); for (const [re, why] of forbidden) if (re.test(t)) bad.push(`${f.split('/').pop()}: ${why}`); }
  const all = R || [];
  const shown = all.filter((s) => s.isVisible || s.appActive);
  check('V5 isolation: aldrig synligt (isVisible false ved hver måling), aldrig aktiv, ingen .shared / proces / net / port / hjemmesti i det, der bygges',
    all.length === SPECS.length && shown.length === 0 && bad.length === 0 && files.length > 0,
    all.length ? `${all.length} vinduer, isVisible og NSApp.isActive ${shown.length ? 'IKKE false: ' + shown.map((s) => s.name).join(',') : 'false overalt'}${bad.length ? ' · ' + bad.join(' · ') : ''}` : anchors);
}
{
  const m = MUT_RESULT();
  check('V6 modprøve: 1000 pt under alwaysBar i en kopi af kilden gør V1 rød, og den målte overskridelse vokser', m.ok, m.d);
}
function MUT_RESULT() {
  if (!j0 || typeof MUT === 'undefined') return { ok: false, d: anchors || 'ingen modprøve' };
  if (!MUT.pieces) return { ok: false, d: 'anker mangler: «alwaysBar» står ikke på en linje for sig i kilden' };
  if (MUT.pieces.missing.length) return { ok: false, d: `anker mangler i kopien: ${MUT.pieces.missing.join('; ')}` };
  if (MUT.built.code !== 0) return { ok: false, d: `kopien bygger ikke: ${MUT.built.err.split('\n').filter((l) => /error:/.test(l)).slice(0, 3).join(' | ')}` };
  if (!MUT.out) return { ok: false, d: `kopien blev ikke målt ${MUT.err || ''}` };
  const jm = judge(MUT.out);
  const grew = jm.overshoot != null && j0.overshoot != null && jm.overshoot > j0.overshoot;
  const ok = !jm.v1.ok && grew;
  return { ok, d: `V1 ${jm.v1.ok ? 'IKKE rød' : 'rød som ventet'} · overskridelse over toolbar ${j0.overshoot} -> ${jm.overshoot} pt · ${jm.v1.d}` };
}
{
  const names = SPECS.map((s) => s.split(':')[0]);
  const infos = names.map((n) => {
    const f = join(PNG, `${n}.png`), s = S(n);
    return { n, f, there: existsSync(f), ink: s && s.ink, colors: s && s.colors, hash: existsSync(f) ? createHash('sha256').update(readFileSync(f)).digest('hex') : null };
  });
  const ok = infos.every((i) => i.there && i.ink > 0.01 && i.colors > 100) && new Set(infos.map((i) => i.hash)).size === infos.length;
  check('V7 billederne viser vinduets indhold: hver PNG har blæk (> 1 % af pixels, > 100 farver) og de fire er forskellige', ok,
    infos.map((i) => `${i.n}: ${i.there ? `${(100 * (i.ink || 0)).toFixed(1)} % blæk, ${i.colors || 0} farver` : 'mangler'}`).join(' · ') || anchors);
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
// The folder this test made itself (no CMCP_VINDUE_TMP) is removed again when no line is DUMP; a folder given by CMCP_VINDUE_TMP is never touched.
if (OWN && fails.length === 0 && BASE.startsWith(os.tmpdir()) && basename(BASE).startsWith('cmcp-vindue-')) rmSync(BASE, { recursive: true, force: true });
process.exit(fails.length ? 1 : 0);
