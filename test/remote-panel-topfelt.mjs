// The panel's TOP FIELD: what stands above the page that changes - the header (state, Remote switch, address) with its seven optional
// lines, and «Emergency STOP» - measured in a window of the real layout code. Finding 1 and 3 of PANEL-REVIEW-1812 and the owner's
// picture of 18/12 12.06: the state, the Remote switch and STOP sat above the window's top edge. test/remote-panel-vindue.mjs measures
// that with the header's FIRST line only (the top field empty); this test measures it with the optional lines too.
//
// It is a DIAGNOSIS. Three kinds of line, at 760x600 (the smallest size) and at 900x712 (the size in the finding):
//   T0  the top field empty: none of the seven optional lines on (the state of the window test)
//   K0  the control: each of the seven lines on ALONE has a height above 0 (a line that is not drawn cannot make a top field tall)
//   V   all seven lines on at once
// T0 and V are OK when the state word, the Remote switch and «Emergency STOP» lie wholly inside the window's contentLayoutRect, and
// the first line on «Nu» (the overview line) lies wholly below the toolbar's lower edge and below STOP - the same coordinates as V3 of
// the window test. The placement is measured; the text and the numbers in the overview line are not judged.
// The seven lines (header in App.swift, below its first line), by the name the log gives them:
//   svarer-ikke · note (the temporary address and the Terminal state: its short form «Terminal: fra for alle» is there at T0 too, so
//   «on» means the long form) · uden-forbindelse · udefra · tunnel · kontrolfil · besked
// The outcome is «rød: ja» when at least one V line is DUMP, «rød: nej» when every V line is OK - both are valid when the control is
// green (every T0 and K0 line OK, isolation held, four pictures). The exit code follows the outcome, so that staging.sh cannot count a
// red V as passed: exit 0 only at «rød: nej»; exit 1 at «rød: ja» (a V line is DUMP, also at 900x712) and exit 1 at «ugyldig kontrol»
// (a T0, K0 or SD line DUMP, isolation broken, a picture missing, or a V line that was not measured).
//
// How it measures (test/remote-panel-topfelt-harness.swift): the layout code in App.swift - the split view with its detail column, the
// bar above the page (alwaysBar), the header - and the push card (Skubport.swift) are TAKEN FROM THE SOURCE TEXT and compiled into a
// harness with synthetic data, so a change to that code changes the verdict. The window is NEVER shown: no focus, no picture of the
// screen, no dialog, activation policy prohibited.
// Run: node test/remote-panel-topfelt.mjs   (CMCP_TOPFELT_TMP = work folder, CMCP_TOPFELT_PNG = picture folder; CMCP_PANEL_SOURCES = another
//   Sources folder). The pictures go to CMCP_TOPFELT_PNG; when that is empty they go to BASE/png, also when CMCP_TOPFELT_TMP is set (then
//   they lie in the work folder you gave). Without CMCP_TOPFELT_TMP the test makes its own folder under the system's tmp and removes it
//   again when no line is DUMP; a folder given with CMCP_TOPFELT_TMP is never removed.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

process.env.CMCP_LANGUAGE = 'da';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
// OWN: no folder given, so the test makes (and, at 0 DUMP, removes) its own under os.tmpdir(). PNG = CMCP_TOPFELT_PNG, else BASE/png.
const OWN = !process.env.CMCP_TOPFELT_TMP;
const BASE = process.env.CMCP_TOPFELT_TMP || mkdtempSync(join(os.tmpdir(), 'cmcp-topfelt-'));
const PNG = process.env.CMCP_TOPFELT_PNG || join(BASE, 'png');
const HOME = join(BASE, 'home');
for (const d of [BASE, PNG, HOME, join(BASE, 'mc')]) mkdirSync(d, { recursive: true });
const HARNESS = join(ROOT, 'test', 'remote-panel-topfelt-harness.swift');
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x86_64';
// what the harness compiles from the panel's own sources (pure logic and the button style; no store, no file, no process)
const FILES = ['I18n.swift', 'NavigationLogic.swift', 'SolidButton.swift', 'NowLogic.swift', 'QueueLogic.swift', 'ConnLogic.swift', 'SkubportLogic.swift', 'TerminalLogic.swift'];

// the seven optional lines: name, where its `if` starts in the header, and the modifier that ends the line's own view (a probe goes after it)
const LINES = [
  ['svarer-ikke', 'if panel.conn == .notResponding {', '.foregroundStyle(.orange)'],
  ['note', 'if !note.isEmpty {', '.foregroundStyle(.secondary)'],
  ['uden-forbindelse', 'if let without = terminalWithoutRowLine(', '.foregroundStyle(.orange)'],
  ['udefra', 'if panel.externalGateway {', '.foregroundStyle(.secondary)'],
  ['tunnel', 'if let e = panel.snap.tunnelError, panel.snap.fresh {', '.foregroundStyle(.orange)'],
  ['kontrolfil', 'if let e = panel.snap.controlError, panel.snap.fresh {', '.foregroundStyle(.orange)'],
  ['besked', 'if let n = panel.notice {', '.foregroundStyle(.secondary)'],
];
const SIZES = [[760, 600], [900, 712]];

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 900) : ''}`); if (!c) fails.push(l); return c; };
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
  if (i < 0 || text.indexOf(anchor, i + 1) >= 0) { missing.push(what); return text; }
  return text.slice(0, i + anchor.length) + `.probe("${name}")` + text.slice(i + anchor.length);
}
// a probe after the first `end` that follows the (single) `start`
function probeBetween(text, start, end, name, missing, what) {
  const i = text == null ? -1 : text.indexOf(start);
  const j = i < 0 || text.indexOf(start, i + 1) >= 0 ? -1 : text.indexOf(end, i + start.length);
  if (j < 0) { missing.push(what); return text; }
  const k = j + end.length;
  return text.slice(0, k) + `.probe("${name}")` + text.slice(k);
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
  for (const [name, start, endMod] of LINES) header = probeBetween(header, start, endMod, name, missing, `linjen «${name}» (${start} … ${endMod})`);
  let push = memberBlock(skub, /^struct PushRequestView: View \{/);
  if (push == null || !push.includes('SkubStore.shared')) { missing.push('PushRequestView (SkubStore.shared)'); push = null; }
  else push = push.replace('SkubStore.shared', 'harnessSkub');
  // the window's own line: the page and the smallest size the window may have
  const win = app.split('\n').find((l) => /PanelView\(\)/.test(l) && /\.frame\(/.test(l));
  const minW = Number((win || '').match(/minWidth:\s*(\d+)/)?.[1] || 760), minH = Number((win || '').match(/minHeight:\s*(\d+)/)?.[1] || 600);
  const root = win ? win.trim().replace(/PanelView\(\)(\.environmentObject\([^)]*\))?/, 'PanelViewUnderTest()') : 'PanelViewUnderTest().frame(minWidth: 760, minHeight: 600)';
  return { missing, body, alwaysBar, header, push, root, minW, minH };
}
function generate(p) {
  return `import SwiftUI
import AppKit
import Foundation

// Made by test/remote-panel-topfelt.mjs from the panel's own source text - not edited by hand.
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
const ENV = { ...process.env, HOME, CFFIXED_USER_HOME: HOME, TMPDIR: BASE };
function build(name, gen) {
  const file = join(BASE, `${name}.swift`), bin = join(BASE, name);
  writeFileSync(file, gen);
  return new Promise((resolve) => {
    const c = spawn('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${ARCH}-apple-macos14.0`, '-module-cache-path', join(BASE, 'mc'),
      '-o', bin, ...FILES.map((f) => join(SRC, f)), HARNESS, file], { stdio: ['ignore', 'ignore', 'pipe'], env: ENV });
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code, err, bin, file }));
  });
}
function run(bin, specs) {
  const args = ['--png', PNG, '--min-w', String(P.minW), '--min-h', String(P.minH), '--scenarios', ...specs];
  const r = spawnSync(bin, args, { encoding: 'utf8', env: ENV, timeout: 170_000, maxBuffer: 64 << 20 });
  try { return { out: JSON.parse(r.stdout.trim().split('\n').pop()), status: r.status }; } catch { return { out: null, status: r.status, err: `${r.stderr}`.slice(0, 600) }; }
}

// ---------- the verdicts ----------
const inside = (r, c) => r && c && r[0] >= c[0] - 0.5 && r[1] >= c[1] - 0.5 && r[0] + r[2] <= c[0] + c[2] + 0.5 && r[1] + r[3] <= c[1] + c[3] + 0.5;
// T0 and V: the state word, the Remote switch and STOP inside contentLayoutRect; the first line on «Nu» below STOP and below the toolbar
function judge(s) {
  const p = s.probes || {}, clr = s.contentLayoutRect, bar = clr ? clr[1] : 0;
  const placed = ['state', 'remote', 'stop'].every((k) => inside(p[k], clr));
  const firstOk = !!(p.first && p.stop) && p.first[1] >= p.stop[1] + p.stop[3] - 0.5 && p.first[1] >= bar - 0.5;
  const top = Math.min(...['state', 'remote', 'stop'].map((k) => (p[k] ? p[k][1] : Infinity)));
  const ok = placed && firstOk;
  return {
    ok,
    d: `${placed ? 'inde i' : 'UDEN FOR'} contentLayoutRect ${fmt(clr)}: state${fmt(p.state)} remote${fmt(p.remote)} stop${fmt(p.stop)} · `
      + `første linje på «Nu» y=${p.first ? p.first[1] : '?'} ${firstOk ? 'under' : 'IKKE under'} STOPs nederste kant y=${p.stop ? p.stop[1] + p.stop[3] : '?'} og toolbarens nederste kant y=${bar}`
      + `${Number.isFinite(top) && top < bar ? ` · øverste kant ${(bar - top).toFixed(1)} pt over toolbaren` : ''}`,
  };
}

// ---------- go ----------
const app = read('App.swift'), skub = read('Skubport.swift');
const P = pieces(app, skub);
const ALL = LINES.map((l) => l[0]);
const SPECS = [];
for (const [w, h] of SIZES) {
  SPECS.push({ name: `T0-${w}x${h}`, w, h, lines: [], png: true });
  for (const l of ALL) SPECS.push({ name: `K0-${l}-${w}x${h}`, w, h, lines: [l], png: false });
  SPECS.push({ name: `V-${w}x${h}`, w, h, lines: ALL, png: true });
}
const spec = (s) => `${s.name}:${s.w}:${s.h}:${s.lines.length ? s.lines.join(',') : '-'}:${s.png ? 'png' : '-'}`;
let R = null, runErr = '', BIN = null;
if (P.missing.length === 0) {
  const b = await build('baseline', generate(P));
  if (b.code !== 0) runErr = `bygget går ikke: ${b.err.split('\n').filter((l) => /error:/.test(l)).slice(0, 4).join(' | ')}`;
  else {
    BIN = b.bin;
    const r = run(b.bin, SPECS.map(spec));
    if (!r.out) runErr = `selerne svarede ikke (status ${r.status}) ${r.err || ''}`; else R = r.out.scenarios;
  }
}
const S = (n) => (R || []).find((s) => s.name === n);
const anchors = P.missing.length ? `anker mangler i kilden: ${P.missing.join('; ')}` : runErr || '';

const V = [];   // the V verdicts, for the outcome
for (const [w, h] of SIZES) {
  const t0 = S(`T0-${w}x${h}`), j0 = t0 ? judge(t0) : null;
  check(`T0 ${w}x${h} tomt topfelt: tilstandsord, Remote-kontakt og STOP helt inde i contentLayoutRect, første linje på «Nu» under STOP og under toolbaren`, !!j0 && j0.ok, j0 ? j0.d : anchors);
}
for (const [w, h] of SIZES) {
  for (const l of ALL) {
    const s = S(`K0-${l}-${w}x${h}`), r = s && s.probes ? s.probes[l] : null;
    check(`K0 ${w}x${h} linjen «${l}» tændt alene har en højde over 0`, !!r && r[3] > 0, r ? `højde ${r[3]} pt: ${fmt(r)} i contentLayoutRect ${fmt(s.contentLayoutRect)}` : (s ? 'linjen blev ikke tegnet (ingen måling)' : anchors));
  }
}
for (const [w, h] of SIZES) {
  const v = S(`V-${w}x${h}`), j = v ? judge(v) : null;
  const heights = v && v.probes ? ALL.map((l) => `${l} ${v.probes[l] ? v.probes[l][3] : 'mangler'}`).join(' · ') : '';
  const ok = check(`V ${w}x${h} alle syv linjer tændt: tilstandsord, Remote-kontakt og STOP helt inde i contentLayoutRect, første linje på «Nu» under STOP og under toolbaren`, !!j && j.ok,
    j ? `${j.d} · linjernes højder: ${heights}` : anchors);
  V.push({ w, h, ok, measured: !!j });
}
// the control's other parts: isolation and the four pictures
{
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  // what is BUILT: the harness, the spliced file and the pure logic files - not the whole of App.swift (only pieces of it are taken)
  const built = [HARNESS, join(BASE, 'baseline.swift'), ...FILES.map((f) => join(SRC, f))].filter(existsSync);
  const bad = [];
  const forbidden = [[/(?<!NSApplication)\.shared\b/, '.shared'], [/\bProcess\s*\(/, 'Process'], [/\bURLSession\b|\bNWConnection\b|\bNWListener\b|\bCFSocket\b|\bsocket\s*\(/, 'net/socket'],
    [/\b4732[12]\b/, 'port'], [/\.local\/state|\.cloudflared|Library\//, 'hjemmesti'], [/\bSecItem\w*|\bLAContext\b/, 'nøglering'], [/\bTunnelConfigStore\b|\bOverviewStore\b|\bDiagStore\b|\bSkubStore\b/, 'butik'],
    [/\borderFront\w*|\bmakeKey\w*|\bactivate\s*\(|\bactivateIgnoringOtherApps\b/, 'vindue frem / fokus']];
  for (const f of built) { const t = strip(readFileSync(f, 'utf8')); for (const [re, why] of forbidden) if (re.test(t)) bad.push(`${f.split('/').pop()}: ${why}`); }
  const all = R || [];
  const shown = all.filter((s) => s.isVisible || s.appActive);
  check('I isolation: aldrig synligt (isVisible false ved hver måling), aldrig aktiv, ingen .shared / proces / net / port / hjemmesti / frem-eller-fokus i det, der bygges',
    all.length === SPECS.length && shown.length === 0 && bad.length === 0 && built.length > 0,
    all.length ? `${all.length} vinduer, isVisible og NSApp.isActive ${shown.length ? 'IKKE false: ' + shown.map((s) => s.name).join(',') : 'false overalt'}${bad.length ? ' · ' + bad.join(' · ') : ''}` : anchors);
}
{
  const names = SPECS.filter((s) => s.png).map((s) => s.name);
  const infos = names.map((n) => {
    const f = join(PNG, `${n}.png`), s = S(n);
    return { n, there: existsSync(f), ink: s && s.ink, colors: s && s.colors, via: s && s.picture, hash: existsSync(f) ? createHash('sha256').update(readFileSync(f)).digest('hex') : null };
  });
  const ok = infos.length === 4 && infos.every((i) => i.there && i.ink > 0.01 && i.colors > 100) && new Set(infos.map((i) => i.hash)).size === infos.length;
  check('P billederne viser vinduets indhold: fire PNG (T0 og V ved begge størrelser), hver med blæk (> 1 % af pixels, > 100 farver), og ingen to ens', ok,
    infos.map((i) => `${i.n}: ${i.there ? `${(100 * (i.ink || 0)).toFixed(1)} % blæk, ${i.colors || 0} farver, ${i.via}` : 'mangler'}`).join(' · ') || anchors);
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

// ---------- the outcome ----------
const controlFailed = fails.filter((l) => !l.startsWith('V '));
const controlOk = controlFailed.length === 0;
const vRed = V.filter((v) => !v.ok).map((v) => `${v.w}x${v.h}`);
const outcome = !controlOk || V.some((v) => !v.measured) ? 'ugyldig kontrol' : vRed.length ? 'rød: ja' : 'rød: nej';
console.log(`\nkontrol: ${controlOk ? 'grøn' : 'UGYLDIG'} (T0, K0, isolation og billeder: ${controlOk ? 'alle OK' : 'DUMP: ' + controlFailed.join(' | ')})`);
console.log(`udfald: ${outcome}${outcome === 'rød: ja' ? ` (V er DUMP ved ${vRed.join(' og ')})` : outcome === 'rød: nej' ? ' (alle V-linjer OK ved 760x600 og 900x712)' : ''}`);
console.log(`${checks - fails.length}/${checks} OK - ${fails.length} DUMP`);
// The folder this test made itself (no CMCP_TOPFELT_TMP) is removed again when no line is DUMP; a folder given by CMCP_TOPFELT_TMP is never removed.
if (OWN && fails.length === 0 && BASE.startsWith(os.tmpdir()) && basename(BASE).startsWith('cmcp-topfelt-')) rmSync(BASE, { recursive: true, force: true });
// Exit 0 only at «rød: nej»; «rød: ja» and «ugyldig kontrol» both exit 1, so staging-run.mjs sees a red top field as a failure.
process.exit(outcome === 'rød: nej' ? 0 : 1);
