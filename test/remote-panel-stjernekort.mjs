// A4 - the star card at the bottom of «Nu» (the plan «Computer MCP optimering» 21/12-2026; the owner 21/12 11.22: «Og at vi også viser
// en stjerne knap til det når der er brugt fx 50 requests»). The rule and its words live in remote-panel/Sources/StjerneLogic.swift;
// «Nu» draws the card last (ChatsQueue.swift NowView -> Overview.swift StjerneCardView). Measured here, the expectations written by hand:
//   T   the files and names the card rests on exist (a missing one is «RØD: <name> findes ikke» and stops the run here)
//   C   the two links and the thresholds: the star link is the one mcp-server/stjerne.js names; the wish form is the repo's
//       issue form with NOTHING of the panel in the link; 50 successful calls on 2 days, a second ask at 500
//   R   when the card shows: 50 calls on 2 days, never with an unacknowledged HIGH alert; «Not now» -> again at 500 (once);
//       «No thanks» and a star -> never; no counts -> nothing (it never guesses a number)
//   K   the counts out of A1's counter files (usage-local.json + usage-remote.json: calls add up, days are the different days over both)
//   S   the owner's answer kept on the Mac: the steps, the file (0600, no link in it), and an unreadable file = do not ask again
//   X   the words, exact, in English (default) and in Danish - and no text asked for in English lacks English
//   H   nowHighUnacked: the HIGH alerts among the presses on «Nu»
//   N   no network anywhere in the card's code (the instrument is calibrated on a planted text first)
//   P   the card stands LAST on «Nu» - after the presses and the chats that wait - and is told the HIGH count
//   W   the wiring, read from the code (formatting does not matter; helpers of the same file are followed; calibrated on planted views and stores):
//       in StjerneCardView every one of the four buttons does something (the star link and store.star(), store.notNow(), store.noThanks() + the
//       follow-up question, the wish link), and the card is drawn from stjerneCard(counts: <store>.counts, highUnacked: highUnacked, state: <store>.state)
//       with no literal, nil, StjerneState() or .ask(...) of its own; in StjerneStore init reads the answer (stjerneLoadState), notNow()/noThanks()/star()
//       build with stjerneAfter* and keep it with stjerneSaveState, counts is set from stjerneCounts(files:) over both counter files, and init fills it
//   I   no key stands twice in I18n.swift's panelEnglish (a repeated key in a dictionary literal stops the panel at start; runs right after T, before the
//       harness, and stops the run red naming the key - the harness would crash on it first)
//   V   the whole panel type-checks with the card in it (errors in the card's own files are red; errors elsewhere are only noted)
// Run: node --no-warnings test/remote-panel-stjernekort.mjs   Exit 0 = all passed - 1 = red (RØD / DUMP) - 2 = setup error.
// The logic files are compiled with a harness this test writes itself (no window opens). CMCP_PANEL_SOURCES points a mutation run at a
// copy of remote-panel/Sources. Nothing here uses the net, the keychain, a port or the live panel's folders.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
// a crash anywhere is a setup error, and the work folder goes with it (the exit handler below)
process.on('uncaughtException', (e) => { console.error(`setup error: ${e && e.message}`); process.exit(2); });
const TMP = realpathSync(tmpdir());
if (/^(\/private)?\/tmp(\/|$)/.test(TMP) || TMP.includes('/.local/state/computer-mcp')) { console.error(`setup error: TMPDIR ${TMP} is not a private work folder`); process.exit(2); }
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'stjernekort-')));
process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 600) : ''}`); if (!c) fails.push(l); };
const J = JSON.stringify;
const norm = (o) => J(Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
const eq = (a, b) => norm(a) === norm(b);
const read = (f) => readFileSync(join(SRC, f), 'utf8');
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

// ---------- T: the files and names exist ----------
const MINE = ['StjerneLogic.swift', 'NowLogic.swift', 'Overview.swift', 'ChatsQueue.swift', 'I18n.swift'];
{
  const missing = [];
  const need = (file, re, what) => {
    const p = join(SRC, file);
    if (!existsSync(p)) { if (!missing.some(m => m.startsWith(`remote-panel/Sources/${file} findes`))) missing.push(`remote-panel/Sources/${file} findes ikke`); return; }
    if (!re.test(read(file))) missing.push(`${what} findes ikke i remote-panel/Sources/${file}`);
  };
  for (const [re, what] of [
    [/\bfunc stjerneCard\(counts:/, 'func stjerneCard(counts:highUnacked:state:)'], [/\bfunc stjerneCounts\(files:/, 'func stjerneCounts(files:)'],
    [/\bfunc stjerneAfterNotNow\(/, 'func stjerneAfterNotNow'], [/\bfunc stjerneAfterNoThanks\(/, 'func stjerneAfterNoThanks'], [/\bfunc stjerneAfterStar\(/, 'func stjerneAfterStar'],
    [/\bfunc stjerneLoadState\(at\b/, 'func stjerneLoadState(at:)'], [/\bfunc stjerneSaveState\(/, 'func stjerneSaveState'],
    [/\bfunc stjerneCardText\(calls:/, 'func stjerneCardText(calls:)'], [/\bfunc stjerneStarLabel\(\)/, 'func stjerneStarLabel()'], [/\bfunc stjerneNotNowLabel\(\)/, 'func stjerneNotNowLabel()'],
    [/\bfunc stjerneNoThanksLabel\(\)/, 'func stjerneNoThanksLabel()'], [/\bfunc stjerneMissingLabel\(\)/, 'func stjerneMissingLabel()'],
    [/\blet stjerneStarURL\b/, 'let stjerneStarURL'], [/\blet stjerneWishURL\b/, 'let stjerneWishURL'], [/\blet stjerneKeyCalls\b/, 'let stjerneKeyCalls'], [/\blet stjerneKeyDays\b/, 'let stjerneKeyDays'],
    [/\blet stjerneUsageLocalFile\b/, 'let stjerneUsageLocalFile'], [/\blet stjerneUsageRemoteFile\b/, 'let stjerneUsageRemoteFile'],
    [/\blet stjerneFirstAtCalls\b/, 'let stjerneFirstAtCalls'], [/\blet stjerneMinDays\b/, 'let stjerneMinDays'], [/\blet stjerneSecondAtCalls\b/, 'let stjerneSecondAtCalls'], [/\blet stjerneStateFile\b/, 'let stjerneStateFile'],
    [/\bstruct StjerneState\b/, 'struct StjerneState'], [/\bstruct StjerneCounts\b/, 'struct StjerneCounts'], [/\benum StjerneCard\b/, 'enum StjerneCard'],
  ]) need('StjerneLogic.swift', re, what);
  need('NowLogic.swift', /\bfunc nowHighUnacked\(/, 'func nowHighUnacked(_ taps:)');
  need('Overview.swift', /\bstruct StjerneCardView\b/, 'struct StjerneCardView'); need('Overview.swift', /\bclass StjerneStore\b/, 'class StjerneStore');
  need('ChatsQueue.swift', /\bStjerneCardView\(/, 'StjerneCardView( i NowView');
  for (const m of missing) console.log(`RØD: ${m}`);
  if (missing.length) { console.log(`\nRØD: ${missing.length} ting mangler - kortet er ikke bygget`); process.exit(1); }
  check(`T the card's files and names are all there (${MINE.length} files)`, true);
}

// The code reader the W and I sections share (it stands here, before the harness, because I must run first): comments and the inside of text literals are blanked,
// brackets are matched.
const swiftCode = (s) => {   // same length as the source: comments and the inside of text literals become blanks, newlines stay
  let o = '', i = 0;
  const blank = (c) => (c === '\n' ? '\n' : ' ');
  while (i < s.length) {
    const c = s[i], d = s[i + 1];
    if (c === '/' && d === '/') { while (i < s.length && s[i] !== '\n') { o += ' '; i++; } continue; }
    if (c === '/' && d === '*') {
      let depth = 1; o += '  '; i += 2;
      while (i < s.length && depth > 0) {
        if (s[i] === '/' && s[i + 1] === '*') { depth++; o += '  '; i += 2; } else if (s[i] === '*' && s[i + 1] === '/') { depth--; o += '  '; i += 2; } else { o += blank(s[i]); i++; }
      }
      continue;
    }
    if (c === '"') {
      const q = s.startsWith('"""', i) ? '"""' : '"';
      o += q; i += q.length;
      while (i < s.length && !s.startsWith(q, i)) {
        if (q === '"' && s[i] === '\n') break;   // an unfinished text: stop at the line end
        if (s[i] === '\\' && s[i + 1] === '(') {   // an interpolation \( ... ): blanked with its own brackets
          let depth = 1; o += '  '; i += 2;
          while (i < s.length && depth > 0) { if (s[i] === '(') depth++; else if (s[i] === ')') depth--; o += blank(s[i]); i++; }
          continue;
        }
        if (s[i] === '\\') { o += ' ' + blank(s[i + 1] || ' '); i += 2; continue; }
        o += blank(s[i]); i++;
      }
      if (s.startsWith(q, i)) { o += q; i += q.length; }
      continue;
    }
    o += c; i++;
  }
  return o;
};
const CLOSER = { '(': ')', '{': '}', '[': ']' };
const matching = (s, open) => {   // the index of the bracket that closes the one at `open` (-1 = never closed)
  const o = s[open], c = CLOSER[o]; let d = 0;
  for (let j = open; j < s.length; j++) { if (s[j] === o) d++; else if (s[j] === c && --d === 0) return j; }
  return -1;
};
const skipWs = (s, i) => { while (i < s.length && /\s/.test(s[i])) i++; return i; };
const declBody = (code, re) => {   // `struct|class X … { … }` -> the text from the keyword to its closing brace ('' = not there)
  const m = re.exec(code); if (!m) return '';
  const open = code.indexOf('{', m.index); if (open < 0) return '';
  const end = matching(code, open); return end < 0 ? '' : code.slice(m.index, end + 1);
};
const controls = (code) => {   // every Button / Link with its arguments and trailing closures (`{ action }`, `label: { … }`), as text
  const out = [];
  for (const m of code.matchAll(/\b(?:Button|Link)\b/g)) {
    let end = m.index + m[0].length, i = skipWs(code, end);
    if (code[i] === '(') { const e = matching(code, i); if (e < 0) continue; end = e + 1; i = skipWs(code, end); } else if (code[i] !== '{') continue;
    for (let k = 0; k < 3; k++) {
      if (code[i] === '{') { const e = matching(code, i); if (e < 0) break; end = e + 1; i = skipWs(code, end); }
      else if (/^label\s*:\s*\{/.test(code.slice(i, i + 40))) { i = code.indexOf('{', i); const e = matching(code, i); if (e < 0) break; end = e + 1; i = skipWs(code, end); }
      else break;
    }
    out.push(code.slice(m.index, end));
  }
  return out;
};
const callsWith = (text, fn, accept) => [...text.matchAll(new RegExp(`\\b${fn}\\s*\\(`, 'g'))].some(m => {   // a call of fn(…) whose arguments pass `accept`
  const o = m.index + m[0].length - 1, e = matching(text, o); return e > 0 && accept(text.slice(o + 1, e));
});
const word = (name) => new RegExp(`\\b${name}\\b`);

// The flow reader the W section shares: a thing is wired just as well through a local variable, a computed property or a helper function of the same file
// (the type's own, an extension of it, or a function the file declares outside every type) as directly in the place the rule is read. `inline` carries a name
// over to what it stands for - a `let`/`var` with a first value, a property with a body, a function call with its arguments put in for its parameters - so the
// checks read the wiring however it is written. Not followed: a function in another file, `@State`/`@ObservedObject`/`@Published` properties (those are the
// roots: the store, the page's own state), names in `keep`, and anything deeper than six steps.
const stmtEnd = (s, i) => {   // the end of the statement that starts at i: a line end or `;` outside every bracket, unless the next line goes on (`.`, `?`, `:`, an operator)
  let d = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '(' || c === '[' || c === '{') d++;
    else if (c === ')' || c === ']' || c === '}') { if (d === 0) return j; d--; }
    else if (d === 0 && (c === ';' || c === '\n')) {
      if (c === '\n') { const k = skipWs(s, j); if (/^(?:[.?:]|&&|\|\||==|!=|\+|\*|else\b)/.test(s.slice(k, k + 5))) { j = k - 1; continue; } }
      return j;
    }
  }
  return s.length;
};
const splitTop = (s) => {   // `a, b: c(d, e), [f, g]` -> three parts (commas outside every bracket)
  const out = []; let d = 0, st = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '[' || c === '{') d++; else if (c === ')' || c === ']' || c === '}') d--; else if (c === ',' && d === 0) { out.push(s.slice(st, i)); st = i + 1; }
  }
  out.push(s.slice(st));
  return out.map(x => x.trim()).filter(Boolean);
};
const funcSpans = (text) => [...text.matchAll(/\b(?:func\s+[A-Za-z_]\w*\s*(?:<[^>]*>)?\s*|init\s*)\(|\bvar\s+(?!body\b)[A-Za-z_]\w*\s*:\s*[^=\n{};]+\{/g)].map(m => {   // [start of the body's `{`, its `}`] of every func, init and computed property
  const open = m[0].endsWith('{') ? m.index + m[0].length - 1 : (() => { const pe = matching(text, m.index + m[0].length - 1); return pe < 0 ? -1 : text.indexOf('{', pe); })();
  const end = open < 0 ? -1 : matching(text, open); return end < 0 ? null : [open, end];
}).filter(Boolean);
const withoutBodies = (text) => {   // the type's own property declarations: every func, init and computed property body blanked (a property's first value stays)
  let out = text;
  for (const [a, z] of funcSpans(text)) out = out.slice(0, a) + out.slice(a, z + 1).replace(/[^\n]/g, ' ') + out.slice(z + 1);
  return out;
};
const freeFuncs = (code) => {   // the functions the file declares outside every type, as text
  const depth = new Int32Array(code.length + 1); let d = 0;
  for (let i = 0; i < code.length; i++) { depth[i] = d; if (code[i] === '{') d++; else if (code[i] === '}') d--; }
  let out = '';
  for (const m of code.matchAll(/\bfunc\s+[A-Za-z_]\w*\s*(?:<[^>]*>)?\s*\(/g)) {
    if (depth[m.index] !== 0) continue;
    const pe = matching(code, m.index + m[0].length - 1), bo = pe < 0 ? -1 : code.indexOf('{', pe), be = bo < 0 ? -1 : matching(code, bo);
    if (be > 0) out += code.slice(m.index, be + 1) + '\n';
  }
  return out;
};
const atLineStart = (before) => /(?:^|[\n;{}])[ \t]*(?:(?:try[?!]?|await)\s+)*$/.test(before);   // nothing but a `try`/`await` between the line's start and here
const makeFlow = (scope, keep = []) => {
  const computed = Object.create(null), funcs = Object.create(null), spans = funcSpans(scope);
  const attributedAt = (t, i) => {   // an `@State`/`@Published`/… on the same line or the line above
    const ls = t.lastIndexOf('\n', i - 1) + 1;
    return /@/.test(t.slice(ls, i)) || /@\w+(?:\([^\n)]*\))?\s*$/.test(t.slice(0, ls));
  };
  const bodyAfter = (from) => { const o = scope.indexOf('{', from), e = o < 0 ? -1 : matching(scope, o); return e < 0 ? null : scope.slice(o + 1, e); };
  const valueOf = (b) => {   // what a body answers: the last `return <value>`, else its last statement
    const ms = [...b.matchAll(/\breturn[ \t]+(?=[^\s}])/g)];
    if (ms.length) { const s = ms[ms.length - 1].index + ms[ms.length - 1][0].length; return b.slice(s, stmtEnd(b, s)).trim(); }
    let i = skipWs(b, 0), last = '';
    while (i < b.length) { const e = stmtEnd(b, i), piece = b.slice(i, e).trim(); if (piece) last = piece; i = skipWs(b, e + 1); }
    return last;
  };
  const defsOf = (t, skip = () => false, isGlobal = false) => {   // the `let`/`var` with a first value in t: name -> that value (an `if let`/`guard let` binding is not one)
    const out = Object.create(null);
    for (const m of t.matchAll(/\b(?:let|var)\s+([A-Za-z_]\w*)\s*(?::[^=\n{};]+)?=(?!=)/g)) {
      const ls = t.lastIndexOf('\n', m.index - 1) + 1;
      if (skip(m.index) || attributedAt(t, m.index) || /(?:\b(?:if|guard|while|case)|,)\s*$/.test(t.slice(ls, m.index)) || (isGlobal && keep.includes(m[1])) || m[1] in out) continue;
      const s = m.index + m[0].length; out[m[1]] = t.slice(s, stmtEnd(t, s)).trim();
    }
    return out;
  };
  const entry = (b) => ({ value: valueOf(b), whole: b.trim(), defs: defsOf(b) });
  const globals = defsOf(scope, (i) => spans.some(([a, z]) => i > a && i < z), true);   // what the type declares at its own level (a func's own locals stay its own)
  for (const m of scope.matchAll(/\bvar\s+([A-Za-z_]\w*)\s*:\s*[^=\n{};]+\{/g)) {
    if (m[1] === 'body' || keep.includes(m[1]) || m[1] in computed) continue;
    const b = bodyAfter(m.index + m[0].length - 1); if (b !== null) computed[m[1]] = entry(b);
  }
  for (const m of scope.matchAll(/\bfunc\s+([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/g)) {
    const po = m.index + m[0].length - 1, pe = matching(scope, po); if (pe < 0 || m[1] in funcs) continue;
    const b = bodyAfter(pe); if (b === null) continue;
    const params = splitTop(scope.slice(po + 1, pe)).map(p => { const n = /^(?:([A-Za-z_]\w*)\s+)?([A-Za-z_]\w*)\s*:/.exec(p); return n ? n[2] : null; });
    funcs[m[1]] = { params, ...entry(b) };
  }
  let sink = null;   // inlineAll: the whole body of every helper that stood in an expression (its value went into the text, the rest of it goes here)
  const inl = (text, depth, stack, locals) => {
    if (depth > 6) return text;
    const re = /(?<![\w.$])((?:(?:self|Self|StjerneStore)\s*\.\s*)?)([A-Za-z_]\w*)(\s*\()?/g;
    let out = '', last = 0, m;
    while ((m = re.exec(text))) {
      const name = m[2]; let rep = null, end = m.index + m[0].length;
      if (m[3] && funcs[name] && !stack.includes(`f:${name}`) && !/\bfunc\s+$/.test(text.slice(0, m.index))) {   // not the header `func refresh(` itself
        const pe = matching(text, end - 1);
        if (pe > 0) {
          const f = funcs[name], args = splitTop(text.slice(end, pe)).map(a => a.replace(/^[A-Za-z_]\w*\s*:(?!:)\s*/, '')), map = Object.create(null);
          f.params.forEach((p, i) => { if (p && i < args.length) map[p] = args[i]; });
          const stmt = atLineStart(text.slice(0, m.index)) && /^[ \t]*(?:[\n;}]|$)/.test(text.slice(pe + 1));   // `refresh()` on a line of its own: all of what it does; in an expression: what it answers
          const put = (x) => Object.keys(map).length ? x.replace(new RegExp(`(?<![\\w.$])(?:${Object.keys(map).join('|')})\\b(?!\\s*:(?!:))`, 'g'), (w) => `(${map[w]})`) : x;
          rep = `(${inl(put(stmt ? f.whole : f.value), depth + 1, [...stack, `f:${name}`], f.defs)})`; end = pe + 1;
          if (!stmt && sink) sink.push(inl(put(f.whole), depth + 1, [...stack, `f:${name}`], f.defs));
        }
      } else if (!m[3] && !stack.includes(name)) {
        const prev = text.slice(0, m.index), after = text.slice(end);
        const declared = /\b(?:let|var)\s+$/.test(prev), assigned = /^\s*(?::[^=\n]*)?=(?!=)/.test(after), label = /[(,]\s*$/.test(prev) && /^\s*:(?!:)/.test(after);
        if (!declared && !assigned && !label) {
          let v = null, env = Object.create(null);
          if (!m[1] && name in locals) { v = locals[name]; env = locals; }   // `self.x` is the property, never a local of the same name
          else if (!keep.includes(name) && name in computed) {
            const stmt = atLineStart(prev) && /^[ \t]*(?:[\n;}]|$)/.test(after);
            v = stmt ? computed[name].whole : computed[name].value; env = computed[name].defs;
            if (!stmt && sink) sink.push(inl(computed[name].whole, depth + 1, [...stack, name], env));
          }
          else if (name in globals) { v = globals[name]; }
          if (v !== null) rep = `(${inl(v, depth + 1, [...stack, name], env)})`;
        }
      }
      if (rep !== null) { out += text.slice(last, m.index) + rep; last = end; re.lastIndex = end; }
    }
    return out + text.slice(last);
  };
  return {
    inline: (text) => inl(text, 0, [], defsOf(text)),
    inlineAll: (text) => { sink = []; const out = inl(text, 0, [], defsOf(text)), more = sink; sink = null; return `${out}\n${more.join('\n')}`; },   // + what the helpers it calls do besides answering
  };
};
const core = (e) => e.replace(/[()\s]/g, '').replace(/^self\./, '');   // an argument as a plain dotted chain: `(self.store).counts` -> `store.counts`; a call or a literal stays itself

// ---------- I: no key stands twice in I18n.swift's dictionary ----------
// A dictionary literal with a repeated key stops the panel at start (Swift: «Dictionary literal contains duplicate keys»). The panel's other parts add
// their English pairs to the same list (D12, D13, D15 before this card), so a pair this card adds that is already there is the one way to break them all.
// It stands before the harness, which compiles I18n.swift too and would crash on the same key before any check could name it.
{
  const dictKeys = (src, name) => {   // the keys of `let <name>: [String: String] = [ "key": "value", … ]` (a text followed by a colon), comments and text insides read as they are
    const code = swiftCode(src), m = new RegExp(`\\blet\\s+${name}\\b[^=\\n]*=\\s*\\[`).exec(code); if (!m) return null;
    const open = m.index + m[0].length - 1, close = matching(code, open); if (close < 0) return null;
    const keys = [];
    for (let i = open + 1; i < close; i++) {
      if (code[i] !== '"') continue;
      let j = i + 1; while (j < close && code[j] !== '"') j++;   // the inside is blanked, so the next quote closes the text
      if (code[skipWs(code, j + 1)] === ':') keys.push(src.slice(i + 1, j));
      i = j;
    }
    return keys;
  };
  const dups = (keys) => [...new Set(keys.filter((k, i) => keys.indexOf(k) !== i))];
  const PLANT_TWICE = 'let panelEnglish: [String: String] = [\n    "a": "A",\n    // "b": "B"\n    "Giv en stjerne": "Give a star",\n    "c": "see \\"b\\": here",\n    "Giv en stjerne": "Give a star",\n]\n';
  const PLANT_ONCE = 'let panelEnglish: [String: String] = [\n    "a": "A",\n    // "a": "again, in a comment"\n    "b": "a: B", "c": "x",\n    "d": "a",\n]\n';
  check('I calibration: a key written twice (with another in a comment and a quote inside a text) is named', J(dups(dictKeys(PLANT_TWICE, 'panelEnglish'))) === J(['Giv en stjerne']), J(dictKeys(PLANT_TWICE, 'panelEnglish')));
  check('I calibration: no key twice - the same words in a comment, in a value or as a value are not a repeated key', J(dictKeys(PLANT_ONCE, 'panelEnglish')) === J(['a', 'b', 'c', 'd']) && dups(dictKeys(PLANT_ONCE, 'panelEnglish')).length === 0, J(dictKeys(PLANT_ONCE, 'panelEnglish')));
  const keys = dictKeys(read('I18n.swift'), 'panelEnglish');
  check('I the dictionary panelEnglish is found with its keys (more than 100)', !!keys && keys.length > 100, keys ? String(keys.length) : 'no panelEnglish');
  check('I no key stands twice in panelEnglish (the panel would stop at start)', !!keys && dups(keys).length === 0, keys ? J(dups(keys)) : '');
  // stops here, red: a repeated key also crashes the harness below at its first run (a setup error with no key named), so say it first
  if (keys && dups(keys).length) { console.log(`\nRØD: ${J(dups(keys))} stands twice in I18n.swift's panelEnglish - the panel stops at start (Swift: a dictionary literal with a duplicate key); a pair another part already added is not added again`); process.exit(1); }
}

// ---------- the harness, written here and compiled with the panel's own logic files ----------
const HAS_MISSING = /\bmissingClosed\b/.test(read('StjerneLogic.swift'));
const HARNESS = `import Foundation

func stjHState(_ d: [String: Any]) -> StjerneState {
    ${HAS_MISSING ? 'var' : 'let'} s = StjerneState(noThanks: d["noThanks"] as? Bool ?? false, starred: d["starred"] as? Bool ?? false,
                 notNowCount: d["notNowCount"] as? Int ?? 0, notNowAtCalls: d["notNowAtCalls"] as? Int ?? 0)
${HAS_MISSING ? '    s.missingClosed = d["missingClosed"] as? Bool ?? false' : ''}
    return s
}
func stjHDict(_ s: StjerneState) -> [String: Any] {
    ${HAS_MISSING ? 'var' : 'let'} d: [String: Any] = ["noThanks": s.noThanks, "starred": s.starred, "notNowCount": s.notNowCount, "notNowAtCalls": s.notNowAtCalls]
${HAS_MISSING ? '    if s.missingClosed { d["missingClosed"] = true }' : ''}
    return d
}
@main struct StjerneHarness {
    static func main() {
        let a = CommandLine.arguments
        guard a.count >= 3, let raw = FileManager.default.contents(atPath: a[2]),
              let input = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any] else { print("{\\"error\\":\\"input\\"}"); exit(3) }
        var out: [String: Any] = [:]
        let st = stjHState(input["state"] as? [String: Any] ?? [:])
        switch a[1] {
        case "consts":
            out["star"] = stjerneStarURL; out["wish"] = stjerneWishURL; out["first"] = stjerneFirstAtCalls; out["second"] = stjerneSecondAtCalls
            out["minDays"] = stjerneMinDays; out["keyCalls"] = stjerneKeyCalls; out["keyDays"] = stjerneKeyDays; out["usageLocal"] = stjerneUsageLocalFile; out["usageRemote"] = stjerneUsageRemoteFile; out["stateFile"] = stjerneStateFile
        case "card":
            var counts: StjerneCounts? = nil
            if let c = input["calls"] as? Int, let d = input["days"] as? Int { counts = StjerneCounts(calls: c, days: d) }
            switch stjerneCard(counts: counts, highUnacked: input["high"] as? Int ?? 0, state: st) {
            case .hidden: out["kind"] = "hidden"
            case .ask(let c): out["kind"] = "ask"; out["calls"] = c
            }
        case "counts":
            let files = (input["files"] as? [Any] ?? []).map { f -> Data in
                if let r = f as? String { return Data(r.utf8) }
                guard JSONSerialization.isValidJSONObject(f) else { return Data() }
                return (try? JSONSerialization.data(withJSONObject: f)) ?? Data()
            }
            if let c = stjerneCounts(files: files) { out["calls"] = c.calls; out["days"] = c.days } else { out["nil"] = true }
        case "notnow": out = stjHDict(stjerneAfterNotNow(st, calls: input["calls"] as? Int ?? 0))
        case "nothanks": out = stjHDict(stjerneAfterNoThanks(st))
        case "star": out = stjHDict(stjerneAfterStar(st))
${HAS_MISSING ? '        case "closemissing": out = stjHDict(stjerneAfterMissingClosed(st))' : ''}
        case "load": out = stjHDict(stjerneLoadState(at: URL(fileURLWithPath: input["path"] as? String ?? "")))
        case "save": out["ok"] = stjerneSaveState(st, to: URL(fileURLWithPath: input["path"] as? String ?? ""))
        case "texts":
            let n = input["calls"] as? Int ?? 50
            out["card"] = stjerneCardText(calls: n); out["star"] = stjerneStarLabel(); out["notNow"] = stjerneNotNowLabel()
            out["noThanks"] = stjerneNoThanksLabel(); out["missing"] = stjerneMissingLabel(); out["missingEnglish"] = panelMissingEnglish()
        case "high":
            let taps = (input["taps"] as? [[String: String]] ?? []).compactMap { t -> NowTap? in
                guard let k = t["kind"], let kind = NowTapKind(rawValue: k) else { return nil }
                return NowTap(kind: kind, ref: t["ref"] ?? "")
            }
            out["n"] = nowHighUnacked(taps)
        default: print("{\\"error\\":\\"command\\"}"); exit(3)
        }
        print(String(data: (try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])) ?? Data(), encoding: .utf8) ?? "{}")
    }
}
`;
const ARCH = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`;
const swiftErrors = (stderr) => [...String(stderr).matchAll(/^(.+?\.swift):(\d+):(\d+): error: (.*)$/gm)].map(m => ({ file: basename(m[1]), line: m[2], msg: m[4], raw: m[0] }));
const FILES = ['StjerneLogic.swift', 'NowLogic.swift', 'QueueLogic.swift', 'IssuesLogic.swift', 'WhiteboardLogic.swift', 'TerminalLogic.swift', 'PermissionLogic.swift', 'ProcessRun.swift', 'CodeIdentity.swift', 'I18n.swift'];
const H = join(BASE, 'stjerne-harness');
{
  writeFileSync(join(BASE, 'stjerne-harness.swift'), HARNESS);
  const r = spawnSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', ARCH, '-module-cache-path', join(BASE, 'swift-cache'),
    '-o', H, ...FILES.map(f => join(SRC, f)), join(BASE, 'stjerne-harness.swift')], { encoding: 'utf8', timeout: 600_000, maxBuffer: 64 << 20 });
  if (r.error) { console.error(`setup error: swiftc did not run: ${r.error.message}`); process.exit(2); }
  if (r.status !== 0) {
    const errs = swiftErrors(r.stderr), mine = errs.filter(e => MINE.includes(e.file) || e.file === 'stjerne-harness.swift');
    if (mine.length) { console.log(`RØD: the card's code does not compile\n${mine.slice(0, 20).map(e => e.raw).join('\n')}`); process.exit(1); }
    console.error(`setup error: the harness did not compile, and the errors are outside the card's own files\n${String(r.stderr).split('\n').slice(0, 20).join('\n')}`); process.exit(2);
  }
}
let n = 0;
// the card follows COMPUTER_MCP_NO_HINTS and CI (fund 11), so the runner's own are taken out: a test run in CI must still see the card
const { CI: _ci, COMPUTER_MCP_NO_HINTS: _nh, ...cleanEnv } = process.env;
const run = (cmd, input = {}, env = {}) => {
  const f = join(BASE, `in-${++n}.json`); writeFileSync(f, J(input));
  const r = spawnSync(H, [cmd, f], { encoding: 'utf8', env: { ...cleanEnv, CMCP_LANGUAGE: 'en', ...env }, timeout: 60_000 });
  if (r.status !== 0) throw new Error(`harness ${cmd} exit ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};

// ---------- C: the links and the thresholds ----------
const C = run('consts');
{
  const FALLBACK = 'https://github.com/agent360dev/computerMCP';   // measured from main@884eaa93 mcp-server/stjerne.js (STJERNE_LINJE)
  let theirs = FALLBACK, from = 'main@884eaa93';
  const sj = join(ROOT, 'mcp-server', 'stjerne.js');
  if (existsSync(sj)) { const txt = readFileSync(sj, 'utf8'), m = txt.match(/STJERNE_LINJE\s*=[^\n]*?(https:\/\/github\.com\/[^\s'"`]+)/) || txt.match(/https:\/\/github\.com\/[^\s'"`]+/); if (m) { theirs = m[1] || m[0]; from = 'mcp-server/stjerne.js'; } }
  check(`C the star link is the one stjerne.js names (${from})`, C.star === theirs, `${C.star} vs ${theirs}`);
  let u; try { u = new URL(C.wish); } catch { u = null; }
  const starPath = new URL(C.star).pathname.replace(/\/$/, '');
  check('C the wish form is the repo\'s own issue form on github.com over https, with only «template=idea.yml» in the link (nothing of the panel)',
    !!u && u.protocol === 'https:' && u.host === 'github.com' && u.pathname === `${starPath}/issues/new` && J([...u.searchParams.keys()]) === J(['template']) && u.searchParams.get('template') === 'idea.yml' && !u.hash, C.wish);
  check('C the thresholds: 50 successful calls, 2 days, the second ask at 500', C.first === 50 && C.minDays === 2 && C.second === 500, J([C.first, C.minDays, C.second]));
  // A1 = D11 keeps the counters; its names are read from the tree when D11 is built, else only their form is held
  const word = /^[A-Za-z][A-Za-z0-9]*$/, fileName = /^usage-[a-z0-9]+\.json$/;
  check('C the counter files are two different usage-<where>.json names and the keys two different plain words',
    fileName.test(C.usageLocal) && fileName.test(C.usageRemote) && C.usageLocal !== C.usageRemote && word.test(C.keyCalls) && word.test(C.keyDays) && C.keyCalls !== C.keyDays, J([C.usageLocal, C.usageRemote, C.keyCalls, C.keyDays]));
  const d11 = ['audit.js', join('remote', 'state.js')].map(f => join(ROOT, 'mcp-server', f)).filter(existsSync).map(f => readFileSync(f, 'utf8')).join('\n');
  const d11Files = [...new Set(d11.match(/usage-[a-z0-9]+\.json/g) || [])];
  if (d11Files.length) check('C D11 is in the tree: the two counter files here are the ones A1 writes, and its keys are the ones read here',
    d11Files.includes(C.usageLocal) && d11Files.includes(C.usageRemote) && new RegExp(`\\b${C.keyCalls}\\b`).test(d11) && new RegExp(`\\b${C.keyDays}\\b`).test(d11), `A1 writes ${J(d11Files)}; here ${J([C.usageLocal, C.usageRemote, C.keyCalls, C.keyDays])}`);
  else console.log('NOTE A1 (D11) is not in this tree yet: the counter names are held by form only - the loop repeats this check when D11 is built');
  check('C the answer is kept in one plain file name next to the panel\'s other files', /^[a-z0-9][a-z0-9-]*\.json$/.test(C.stateFile), C.stateFile);
}

// ---------- R: when the card shows ----------
{
  const card = (calls, days, high = 0, state = {}) => run('card', { calls, days, high, state });
  const ask = (c) => J({ kind: 'ask', calls: c });
  const got = (r) => J(r.kind === 'ask' ? { kind: 'ask', calls: r.calls } : { kind: 'hidden' });
  const cases = [
    ['50 calls on 2 days: the card', card(50, 2), ask(50)], ['137 calls on 5 days: the card with 137', card(137, 5), ask(137)],
    ['49 calls: nothing', card(49, 2), J({ kind: 'hidden' })], ['0 calls: nothing', card(0, 0), J({ kind: 'hidden' })],
    ['50 calls but on ONE day: nothing', card(50, 1), J({ kind: 'hidden' })], ['5000 calls on one day: nothing', card(5000, 1), J({ kind: 'hidden' })],
    ['an unacknowledged HIGH alert: nothing', card(50, 2, 1), J({ kind: 'hidden' })], ['three HIGH alerts: nothing', card(900, 9, 3), J({ kind: 'hidden' })],
    ['no counts at all: nothing (it never guesses a number)', run('card', { high: 0, state: {} }), J({ kind: 'hidden' })],
    ['«No thanks» is for good: nothing at 5000 calls on 30 days', card(5000, 30, 0, { noThanks: true }), J({ kind: 'hidden' })],
    ['«No thanks» after a «Not now» is for good too', card(500, 30, 0, { noThanks: true, notNowCount: 1, notNowAtCalls: 60 }), J({ kind: 'hidden' })],
    ['a star given: nothing more', card(5000, 30, 0, { starred: true }), J({ kind: 'hidden' })],
    ['«Not now» at 63: still nothing at 63', card(63, 4, 0, { notNowCount: 1, notNowAtCalls: 63 }), J({ kind: 'hidden' })],
    ['...nothing at 499', card(499, 4, 0, { notNowCount: 1, notNowAtCalls: 63 }), J({ kind: 'hidden' })],
    ['...the card again at 500', card(500, 4, 0, { notNowCount: 1, notNowAtCalls: 63 }), ask(500)],
    ['...and at 501', card(501, 4, 0, { notNowCount: 1, notNowAtCalls: 63 }), ask(501)],
    ['...but not at 500 with a HIGH alert waiting', card(500, 4, 1, { notNowCount: 1, notNowAtCalls: 63 }), J({ kind: 'hidden' })],
    ['a «Not now» that came late (at 520): not at 569', card(569, 9, 0, { notNowCount: 1, notNowAtCalls: 520 }), J({ kind: 'hidden' })],
    ['...but at 570, 50 calls after it', card(570, 9, 0, { notNowCount: 1, notNowAtCalls: 520 }), ask(570)],
    ['a second «Not now»: never a third ask, at 100000 calls', card(100000, 90, 0, { notNowCount: 2, notNowAtCalls: 500 }), J({ kind: 'hidden' })],
  ];
  for (const [l, r, want] of cases) check(`R ${l}`, got(r) === want, `${got(r)} (want ${want})`);
}

// ---------- K: the counts out of A1's counter files ----------
{
  const K = (...files) => run('counts', { files }), want = (r, c, d) => r.nil !== true && r.calls === c && r.days === d;
  const f = (okCalls, days) => ({ v: 1, okCalls, days });
  check('K one file, 50 calls on 2 days', want(K(f(50, ['2026-12-20', '2026-12-21'])), 50, 2), J(K(f(50, ['2026-12-20', '2026-12-21']))));
  const both = K(f(30, ['2026-12-20', '2026-12-21']), f(25, ['2026-12-21', '2026-12-22']));
  check('K local + Remote: the calls add up (55), the days are the different days over both (3, not 4)', want(both, 55, 3), J(both));
  check('K one file alone counts (the other not there yet)', want(K(f(7, ['2026-12-21'])), 7, 1));
  check('K the same day twice in one file is one day', want(K(f(9, ['2026-12-21', '2026-12-21'])), 9, 1));
  check('K an empty list of days is 0 days, a file without the list too', want(K(f(80, [])), 80, 0) && want(K({ okCalls: 80 }), 80, 0));
  check('K a whole number written 50.0 is 50', want(K(f(50.0, ['a', 'b'])), 50, 2));
  check('K only dates count as days (a number, a null and an empty text are not)', want(K(f(5, ['2026-12-21', 5, null, ''])), 5, 1), J(K(f(5, ['2026-12-21', 5, null, '']))));
  check('K a file that is no counter is skipped, the good one counts', want(K('nope', f(60, ['a', 'b'])), 60, 2) && want(K({ okCalls: '50' }, f(60, ['a', 'b'])), 60, 2), J(K('nope', f(60, ['a', 'b']))));
  const nil = (l, ...files) => check(`K ${l}: no counts`, K(...files).nil === true, J(K(...files)));
  nil('no file at all'); nil('a text where the calls should be', { okCalls: '50', days: ['a', 'b'] }); nil('true as the calls', { okCalls: true, days: ['a', 'b'] });
  nil('null as the calls', { okCalls: null, days: ['a', 'b'] }); nil('no calls key', { days: ['a', 'b'] }); nil('a negative number', { okCalls: -5, days: ['a', 'b'] });
  nil('an absurd number', { okCalls: 1e13, days: ['a', 'b'] });
  for (const raw of ['nope', '[]', '{}', '']) nil(`the file = ${J(raw)}`, raw);
}

// ---------- S: what the owner answered ----------
{
  const D = { noThanks: false, starred: false, notNowCount: 0, notNowAtCalls: 0 };
  const a = run('notnow', { state: {}, calls: 63 }), b = run('notnow', { state: a, calls: 500 });
  check('S «Not now» counts one and remembers where (63)', eq(a, { ...D, notNowCount: 1, notNowAtCalls: 63 }), J(a));
  check('S a second «Not now» counts two (at 500)', eq(b, { ...D, notNowCount: 2, notNowAtCalls: 500 }), J(b));
  const nt = run('nothanks', { state: a });
  check('S «No thanks» is kept for good and keeps the rest', eq(nt, { ...D, noThanks: true, notNowCount: 1, notNowAtCalls: 63 }), J(nt));
  check('S a star is kept for good', eq(run('star', { state: {} }), { ...D, starred: true }));
  // the whole road: asked at 50, «Not now», quiet to 499, asked at 500, «Not now», quiet for ever
  let s = {}; const k = (c, st) => run('card', { calls: c, days: 3, high: 0, state: st }).kind;
  const road = [k(50, s)]; s = run('notnow', { state: s, calls: 50 }); road.push(k(120, s), k(499, s), k(500, s)); s = run('notnow', { state: s, calls: 500 }); road.push(k(501, s), k(99999, s));
  check('S the whole road: asked at 50 - quiet to 499 - asked at 500 - quiet for ever', J(road) === J(['ask', 'hidden', 'hidden', 'ask', 'hidden', 'hidden']), J(road));
  // the file
  const f = join(BASE, 'panel', 'deeper', C.stateFile);
  check('S no file yet: nothing answered (the folder need not exist)', eq(run('load', { path: f }), D), J(run('load', { path: f })));
  const saved = { noThanks: true, starred: false, notNowCount: 1, notNowAtCalls: 77 };
  check('S saving makes the folder and the file', run('save', { path: f, state: saved }).ok === true && existsSync(f));
  check('S the file is the owner\'s alone (0600) and holds no link and no address', existsSync(f) && (statSync(f).mode & 0o777) === 0o600 && !/https?:|github|\.com/i.test(readFileSync(f, 'utf8')), existsSync(f) ? readFileSync(f, 'utf8') : '');
  check('S what was saved is what is read back', eq(run('load', { path: f }), saved), J(run('load', { path: f })));
  writeFileSync(f, '{{{ not json'); check('S a file that cannot be read = the owner HAS answered: never ask again on a guess', run('load', { path: f }).noThanks === true);
  writeFileSync(f, '{}'); check('S an empty answer {} = nothing answered', eq(run('load', { path: f }), D));
  writeFileSync(f, '[]'); check('S a list instead of an answer cannot be read: never ask again', run('load', { path: f }).noThanks === true);
}

// ---------- X: the words ----------
{
  const EN = run('texts', { calls: 50 }, { CMCP_LANGUAGE: 'en' }), DA = run('texts', { calls: 50 }, { CMCP_LANGUAGE: 'da' });
  check('X English: the card says exactly the plan\'s sentence', EN.card === 'Computer MCP has handled 50 requests for you. A star helps others find it.', EN.card);
  check('X English: the three buttons and the question', EN.star === 'Give a star' && EN.notNow === 'Not now' && EN.noThanks === 'No thanks' && EN.missing === "What's missing?", J([EN.star, EN.notNow, EN.noThanks, EN.missing]));
  check('X English: no text asked for lacks English', J(EN.missingEnglish) === '[]', J(EN.missingEnglish));
  check('X the number is the real count (137), with no value left unfilled', run('texts', { calls: 137 }).card === 'Computer MCP has handled 137 requests for you. A star helps others find it.' && !EN.card.includes('{}'));
  check('X Danish: the card says exactly the words', DA.card === 'Computer MCP har klaret 50 kald for dig. En stjerne hjælper andre med at finde det.', DA.card);
  check('X Danish: the three buttons and the question', DA.star === 'Giv en stjerne' && DA.notNow === 'Måske senere' && DA.noThanks === 'Nej tak' && DA.missing === 'Hvad mangler?', J([DA.star, DA.notNow, DA.noThanks, DA.missing]));
  // every Danish text in StjerneLogic.swift has its English in I18n.swift (the panel's own rule, i18n-panel E3), read from the source
  const keys = [...noComments(read('StjerneLogic.swift')).matchAll(/\bL\("((?:[^"\\]|\\.)*)"\)/g)].map(m => m[1].replace(/\\\([^)]*\)/g, '{}'));
  const dict = read('I18n.swift');
  check(`X every L("…") in StjerneLogic.swift (${keys.length}) has its English in I18n.swift`, keys.length >= 5 && keys.every(key => dict.includes(`"${key}": "`)), J(keys.filter(key => !dict.includes(`"${key}": "`))));
}

// ---------- H: the HIGH alerts among the presses ----------
{
  const t = (kind, ref = 'x') => ({ kind, ref });
  check('H no presses: 0', run('high', { taps: [] }).n === 0);
  check('H two HIGH alerts among connect, push, permission and board: 2', run('high', { taps: [t('connect'), t('alert', 'a'), t('push'), t('alert', 'b'), t('permission'), t('board')] }).n === 2);
  check('H presses without an alert: 0', run('high', { taps: [t('connect'), t('push'), t('permission'), t('board')] }).n === 0);
}

// ---------- N: no network in the card ----------
const NET = /\b(URLSession|URLRequest|NWConnection|NWPathMonitor|NSURLConnection|CFNetwork|WKWebView|URLSessionWebSocketTask|CFSocket|sendmail|Process\(\))\b/;
{
  const planted = 'let x = 1\nlet s = URLSession.shared.dataTask(with: u)\n';
  check('N calibration: the scan names a planted URLSession', NET.test(noComments(planted)));
  const logic = noComments(read('StjerneLogic.swift'));
  check('N StjerneLogic.swift reaches for no network, no process and no web view', !NET.test(logic), (logic.match(NET) || [''])[0]);
  const ov = read('Overview.swift');
  const body = (src, name) => {   // the text of `struct|class <name> … { … }`, braces matched ('' when it is not there)
    const at = src.search(new RegExp(`\\b(?:struct|class) ${name}\\b`)); if (at < 0) return '';
    let i = src.indexOf('{', at), depth = 0; if (i < 0) return '';
    for (let j = i; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) return src.slice(at, j + 1); }
    return src.slice(at);
  };
  const store = noComments(body(ov, 'StjerneStore')), view = noComments(body(ov, 'StjerneCardView')), block = `${store}\n${view}`;
  check('N the card\'s store and view in Overview.swift reach for no network, no process and no web view', store.length > 100 && view.length > 100 && !NET.test(block), (block.match(NET) || [''])[0]);
  const urls = [...logic.matchAll(/https?:\/\/[^\s"]+/g)].map(m => m[0]);
  check('N the only addresses in StjerneLogic.swift are the two links (and nothing builds one from the panel\'s data)', urls.length === 2 && urls.includes(C.star) && urls.includes(C.wish), J(urls));
  check('N the view opens a link only by a press (a button\'s action or a Link), never by itself', !/\.(?:onAppear|task)\s*\{[^}]*(?:NSWorkspace|openURL)/.test(view) && /NSWorkspace\.shared\.open\(|openURL\(|\bLink\(/.test(view));
  const fixed = [...view.matchAll(/\b(?:Text|Button|Label|Link)\(\s*"([^"]*[A-Za-zæøåÆØÅ]{2,}[^"]*)"/g)].map(m => m[1]);
  check('N the view shows no fixed text of its own (every word comes through StjerneLogic.swift\'s L())', view.length > 100 && fixed.length === 0, J(fixed));
}

// ---------- P: the card stands last on «Nu», and is told the HIGH count ----------
{
  const placement = (src) => {
    const nv = src.indexOf('struct NowView'); if (nv < 0) return 'no NowView';
    const body = src.slice(nv), card = body.indexOf('StjerneCardView(');
    if (card < 0) return 'no StjerneCardView( in NowView';
    const taps = body.indexOf('ForEach(taps)'), waiting = body.indexOf('ForEach(g.waiting)');
    if (taps < 0 || waiting < 0) return 'NowView no longer draws the presses and the chats that wait (ForEach(taps) / ForEach(g.waiting)) - the test cannot place the card';
    if (card < taps || card < waiting) return 'the card stands ABOVE something that waits';
    if (!/StjerneCardView\(highUnacked:\s*nowHighUnacked\(/.test(body.slice(card))) return 'the card is not told nowHighUnacked(taps)';
    return 'ok';
  };
  const planted = 'struct NowView: View {\n var body: some View {\n StjerneCardView(highUnacked: nowHighUnacked(taps))\n ForEach(taps) { t in }\n ForEach(g.waiting) { c in }\n }\n}\n';
  check('P calibration: a card drawn ABOVE the presses is named', placement(planted) === 'the card stands ABOVE something that waits', placement(planted));
  check('P the card stands after the presses and the chats that wait, and is told nowHighUnacked(taps)', placement(read('ChatsQueue.swift')) === 'ok', placement(read('ChatsQueue.swift')));
}

{
  const ov = noComments(read('Overview.swift')), at = ov.search(/\bclass StjerneStore\b/), st = at < 0 ? '' : ov.slice(at, at + 3000);
  const reads = /stjerneCounts\(files:/.test(st) && /stjerneUsageLocalFile/.test(st) && /stjerneUsageRemoteFile/.test(st);
  check('P the card\'s store reads BOTH counter files through StjerneLogic.swift\'s names (stjerneCounts(files:), the local and the Remote file)',
    reads, reads ? '' : st ? 'one of the three is missing in StjerneStore' : 'no StjerneStore');
}

// ---------- W: the buttons and the store are wired (static; tolerant of formatting) ----------
// The logic above is measured by running it; THIS measures that the card's two Overview.swift types use it: every button DOES something, the card
// is drawn from stjerneCard(counts: <store>.counts, highUnacked: highUnacked, state: <store>.state), and the store gets its numbers from
// stjerneCounts(files:), reads the owner's answer and keeps it. The instrument reads the code, not the words: comments and the inside of text
// literals are blanked first (a name in a comment or a text counts for nothing), brackets are matched (so line breaks, trailing closures,
// `action:` and `label:` forms do not matter), a local variable, a computed property or a helper function of the same file (the type's own, an
// extension of it, or a free function in the file) is followed to what it stands for (makeFlow above), and it is calibrated on planted views and
// stores - wired in several shapes and unwired. Not followed: a helper in ANOTHER file (the card's own wiring stands in Overview.swift).

// the four buttons of StjerneCardView: which of them does nothing (named by key; [] = all four do something)
const storeNames = (view) => ['store', ...[...view.matchAll(/\b(?:var|let)\s+(\w+)\s*(?::\s*StjerneStore\b|=\s*StjerneStore\b)/g)].map(m => m[1])];   // what the view calls its StjerneStore
const wireView = (src) => {
  const code = swiftCode(src), view = declBody(code, /\bstruct\s+StjerneCardView\b/), stores = storeNames(view);
  const flow = makeFlow(`${view}\n${freeFuncs(code)}`, stores);
  const btns = controls(view).map(flow.inline);   // a button whose action calls a helper (`{ openRepo(); store.star() }`) has the helper's body in it
  const onStore = (method) => new RegExp(`(?:\\b(?:${stores.join('|')})|\\bStjerneStore\\s*\\.\\s*shared)\\s*\\.\\s*${method}\\s*\\(\\s*\\)`);
  const states = [...view.matchAll(/@State\s+(?:(?:private|fileprivate)\s+)?var\s+(\w+)/g)].map(m => m[1]);
  const asks = states.some(n => {   // «No thanks» sets a @State of this page, and the page reads it somewhere else (the follow-up question stands on it)
    const sets = (b) => new RegExp(`\\b${n}\\s*=(?!=)|\\b${n}\\s*\\.\\s*toggle\\s*\\(`).test(b);
    const reads = [...view.matchAll(new RegExp(`\\b${n}\\b`, 'g'))].filter(m => {
      const after = view.slice(m.index + n.length), before = view.slice(Math.max(0, m.index - 12), m.index);
      return !/^\s*=(?!=)/.test(after) && !/^\s*\.\s*toggle\s*\(/.test(after) && !/\bvar\s+$/.test(before);
    });
    return reads.length > 0 && btns.some(b => /\bstjerneNoThanksLabel\s*\(\s*\)/.test(b) && sets(b));
  });
  const wants = {
    star: [(b) => word('stjerneStarURL').test(b), (b) => onStore('star').test(b)],
    notNow: [(b) => onStore('notNow').test(b)],
    noThanks: [(b) => onStore('noThanks').test(b), () => asks],
    missing: [(b) => word('stjerneWishURL').test(b)],
  };
  const label = { star: 'stjerneStarLabel', notNow: 'stjerneNotNowLabel', noThanks: 'stjerneNoThanksLabel', missing: 'stjerneMissingLabel' };
  return Object.keys(wants).filter(k => {
    const mine = btns.filter(b => new RegExp(`\\b${label[k]}\\s*\\(\\s*\\)`).test(b));
    return mine.length === 0 || !mine.every(b => wants[k].every(f => f(b)));
  });
};

// StjerneStore: which of the four things it must do it does not (named by key; [] = all four)
const typeText = (code, name) => {   // `class|struct <name> { … }` plus every `extension <name> { … }` of it in the file, as text
  const exts = [...code.matchAll(new RegExp(`\\bextension\\s+${name}\\b[^{]*\\{`, 'g'))].map(m => { const o = m.index + m[0].length - 1, e = matching(code, o); return e < 0 ? '' : code.slice(o + 1, e); });
  return [declBody(code, new RegExp(`\\b(?:class|struct)\\s+${name}\\b`)), ...exts].join('\n');
};
const wireStore = (src) => {
  const code = swiftCode(src), cls = declBody(code, /\bclass\s+StjerneStore\b/);
  const flow = makeFlow(`${typeText(code, 'StjerneStore')}\n${freeFuncs(code)}`, ['state', 'counts']);
  const funcs = {}, ranges = [];
  for (const m of cls.matchAll(/\bfunc\s+(\w+)\s*(?:<[^>]*>)?\s*\(/g)) {
    const po = m.index + m[0].length - 1, pe = matching(cls, po); if (pe < 0) continue;
    const bo = cls.indexOf('{', pe); if (bo < 0) continue;
    const be = matching(cls, bo); if (be < 0) continue;
    funcs[m[1]] = cls.slice(bo, be + 1); ranges.push([bo, be]);
  }
  let init = '';
  { const m = /\binit\s*\(/.exec(cls); if (m) { const pe = matching(cls, m.index + m[0].length - 1), bo = pe < 0 ? -1 : cls.indexOf('{', pe), be = bo < 0 ? -1 : matching(cls, bo); if (be > 0) init = cls.slice(bo, be + 1); } }
  // names that stand for the answer's file: stjerneStateFile itself and what is declared right at it (`let url = Paths.file(stjerneStateFile)`)
  const alias = [...cls.matchAll(/\bstjerneStateFile\b/g)].map(m => {
    const chunk = cls.slice(Math.max(cls.lastIndexOf(';', m.index), cls.lastIndexOf('{', m.index), cls.lastIndexOf('}', m.index)) + 1, m.index);   // the statement it stands in
    const decl = [...chunk.matchAll(/\b(?:var|let)\s+(\w+)/g)].pop(); if (!decl) return null;
    const rest = chunk.slice(decl.index + decl[0].length);   // `= Paths.file(` - the name is declared right at the file, not in a call that merely reads or keeps something
    return /^\s*(?::[^=]*)?=/.test(rest) && !/stjerne(?:Load|Save)State|stjerneAfter/.test(rest) ? decl[1] : null;
  }).filter(Boolean);
  const isFile = (args) => word('stjerneStateFile').test(args) || alias.some(a => word(a).test(args));
  const saves = (b) => callsWith(b, 'stjerneSaveState', (a) => /\bto\s*:/.test(a) && isFile(a));
  const reachesSave = (name, seen = new Set()) => {
    if (seen.has(name) || !funcs[name]) return false; seen.add(name);
    return saves(funcs[name]) || [...funcs[name].matchAll(/\b([A-Za-z_]\w*)\s*\(/g)].some(m => m[1] !== name && reachesSave(m[1], seen));
  };
  const loadsIn = (b) => callsWith(b, 'stjerneLoadState', (a) => /^\s*at\s*:/.test(a) && isFile(a));
  // the answer is read when the store is made: in init (a helper init calls is followed), or as a property's own first value (outside every func)
  const loadsAtDeclaration = loadsIn(flow.inline(withoutBodies(cls)));
  const builds = (fn, after) => !!funcs[fn] && new RegExp(`\\b${after}\\s*\\(`).test(flow.inline(funcs[fn])) && reachesSave(fn);
  const res = { init: loadsIn(flow.inlineAll(init)) || loadsAtDeclaration, notNow: builds('notNow', 'stjerneAfterNotNow'), noThanks: builds('noThanks', 'stjerneAfterNoThanks'), star: builds('star', 'stjerneAfterStar') };
  return Object.keys(res).filter(k => !res[k]);
};

// StjerneCardView: how the card is DECIDED (named by key; [] = wired). The view draws what stjerneCard(counts: <store>.counts, highUnacked: highUnacked,
// state: <store>.state) answers - read in an `if case`, a `switch` or a comparison - and nothing it made up itself: no literal, `nil`, `StjerneState()`, `.ask(…)`
// or constant stands in for the answer or for one of the three it is given.
const condEnd = (s, i) => {   // the end of what an `if case … =` or a `switch` looks at: the `{` (or `,`) outside every bracket that follows it
  let d = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '(' || c === '[') d++;
    else if (c === '{') { if (d === 0) return j; d++; }
    else if (c === ')' || c === ']' || c === '}') { if (d === 0) return j; d--; }
    else if (d === 0 && (c === ',' || c === ';' || (/\s/.test(s[j - 1] || ' ') && /^else\b/.test(s.slice(j, j + 5))))) return j;
  }
  return s.length;
};
const wireCard = (src) => {
  const code = swiftCode(src), view = declBody(code, /\bstruct\s+StjerneCardView\b/), all = ['draw', 'counts', 'highUnacked', 'state', 'ask'];
  const bm = /\bvar\s+body\s*:\s*some\s+View\s*\{/.exec(view), bo = bm ? bm.index + bm[0].length - 1 : -1, be = bo < 0 ? -1 : matching(view, bo);
  if (!view || be < 0) return all;
  const stores = storeNames(view), t = makeFlow(`${view}\n${freeFuncs(code)}`, stores).inlineAll(view.slice(bo + 1, be));   // the body with every local and helper put in
  const subjects = [];   // what the page decides on: `if case … = <x>`, `switch <x>`, `<x> == …`, `<x> != …`
  for (const m of t.matchAll(/\bcase\b/g)) {
    let d = 0, hit = -1;
    for (let j = m.index + 4; j < t.length; j++) {
      const c = t[j];
      if (c === '(' || c === '[') d++;
      else if (c === ')' || c === ']') { if (d === 0) break; d--; }
      else if (d === 0 && (c === ':' || c === '\n' || c === ';' || c === '{' || c === '}')) break;
      else if (d === 0 && c === '=' && t[j + 1] !== '=' && !'=!<>'.includes(t[j - 1])) { hit = j; break; }
    }
    if (hit >= 0) subjects.push(t.slice(hit + 1, condEnd(t, hit + 1)).trim());
  }
  for (const m of t.matchAll(/\bswitch\b/g)) subjects.push(t.slice(m.index + 6, condEnd(t, m.index + 6)).trim());
  for (const m of t.matchAll(/(?<![\w.$])stjerneCard\s*\(/g)) {
    const e = matching(t, m.index + m[0].length - 1); if (e < 0) continue;
    if (/(?:==|!=)[\s(]*$/.test(t.slice(0, m.index)) || /^[\s)]*(?:==|!=)/.test(t.slice(e + 1))) subjects.push(t.slice(m.index, e + 1));
  }
  const cardish = (x) => /\bstjerneCard\s*\(|\bStjerneCard\b|\.\s*(?:ask|hidden)\b/.test(x);
  const clean = (x) => {   // `stjerneCard(…)` and nothing more (only brackets around it): its arguments; null = it is something else
    const m = /^[\s(]*stjerneCard\s*\(/.exec(x); if (!m) return null;
    const o = m[0].length - 1, e = matching(x, o);
    return e > 0 && x.slice(e + 1).replace(/[\s)]+/g, '') === '' ? x.slice(o + 1, e) : null;
  };
  const mine = subjects.filter(cardish), bad = new Set();
  if (!mine.length || mine.some(x => clean(x) === null)) bad.add('draw');
  const counts = [...stores.map(n => `${n}.counts`), 'StjerneStore.shared.counts'], state = [...stores.map(n => `${n}.state`), 'StjerneStore.shared.state'];
  for (const x of mine) {
    const inner = clean(x); if (inner === null) continue;
    const a = {}; for (const part of splitTop(inner)) { const m = /^([A-Za-z_]\w*)\s*:\s*([\s\S]*)$/.exec(part); if (m) a[m[1]] = core(m[2]); }
    if (!counts.includes(a.counts)) bad.add('counts');
    if (a.highUnacked !== 'highUnacked') bad.add('highUnacked');
    if (!state.includes(a.state)) bad.add('state');
  }
  for (const m of t.matchAll(/\.\s*ask\s*\(/g)) {   // `.ask(let calls)` / `.ask(calls: let n)` / `.ask(_)` read the answer; any other `.ask(…)` makes one
    const o = m.index + m[0].length - 1, e = matching(t, o);
    if (e < 0 || !/^\s*(?:[A-Za-z_]\w*\s*:\s*)?(?:(?:let|var)\s+[A-Za-z_]\w*|_)\s*$/.test(t.slice(o + 1, e))) bad.add('ask');
  }
  return all.filter(k => bad.has(k));
};

// StjerneStore: does it set `counts` from stjerneCounts(files:) over BOTH counter files, and does its init get there (named by key; [] = both)
const wireCounts = (src) => {
  const code = swiftCode(src), cls = typeText(code, 'StjerneStore');
  if (!cls) return ['set', 'init'];
  const flow = makeFlow(`${cls}\n${freeFuncs(code)}`);
  const setsCounts = (t) => [...t.matchAll(/(?<![\w$.])(?:self\s*\.\s*)?counts\s*(?::[^=\n{};]*)?=(?!=)\s*/g)].some(m => {   // `counts = …` / `self.counts = …` / `var counts: T? = …`
    const from = m.index + m[0].length, rhs = t.slice(from, stmtEnd(t, from)), x = /^[\s(]*stjerneCounts\s*\(/.exec(rhs); if (!x) return false;
    const o = x[0].length - 1, e = matching(rhs, o), args = e > 0 ? rhs.slice(o + 1, e) : '';
    return /^\s*files\s*:/.test(args) && word('stjerneUsageLocalFile').test(args) && word('stjerneUsageRemoteFile').test(args);
  });
  const bodies = funcSpans(cls).map(([a, z]) => cls.slice(a, z + 1));
  const im = /\binit\s*\(/.exec(cls); let init = '';
  if (im) { const pe = matching(cls, im.index + im[0].length - 1), bo = pe < 0 ? -1 : cls.indexOf('{', pe), be = bo < 0 ? -1 : matching(cls, bo); if (be > 0) init = cls.slice(bo, be + 1); }
  const atDeclaration = setsCounts(flow.inline(withoutBodies(cls)));   // a property's own first value
  const res = { set: atDeclaration || bodies.some(b => setsCounts(flow.inline(b))), init: atDeclaration || setsCounts(flow.inlineAll(init)) };
  return Object.keys(res).filter(k => !res[k]);
};

{
  // calibration: planted views and stores (the instrument must name what is unwired, and pass what is wired in another shape)
  const VIEW_DEAD = `struct StjerneCardView: View {
    let highUnacked: Int
    @ObservedObject private var store = StjerneStore.shared
    @State private var askMissing = false
    var body: some View {
        // Button(stjerneStarLabel()) { goTo(stjerneStarURL); store.star() }
        let note = "store.star() store.notNow() store.noThanks() stjerneStarURL stjerneWishURL askMissing = true"
        if askMissing { Button(stjerneMissingLabel()) { } }
        else {
            Button(stjerneStarLabel()) { }
            Button(stjerneNotNowLabel()) { }
            Button(stjerneNoThanksLabel()) { }
        }
    }
}
`;
  const VIEW_PARTIAL = `struct StjerneCardView: View {
    @ObservedObject private var store = StjerneStore.shared
    @State private var askMissing = false
    var body: some View {
        if askMissing { Button(stjerneMissingLabel()) { askMissing = false } }
        Button(stjerneStarLabel()) { goTo(stjerneStarURL) }
        Button(stjerneNotNowLabel()) { store.notNow() }
        Button(stjerneNoThanksLabel()) { store.noThanks() }
    }
}
`;
  const VIEW_OTHER_SHAPES = `@MainActor
struct StjerneCardView: View {
    let highUnacked: Int
    @ObservedObject var model = StjerneStore.shared
    @State private var follow = false
    @Environment(\\.openURL) private var openURL

    var body: some View {
        if follow {
            Link(stjerneMissingLabel(), destination: URL(string: stjerneWishURL)!)
        } else {
            VStack {
                Button(action: {
                    openURL(URL(string: stjerneStarURL)!)
                    model.star()
                }) {
                    Text(stjerneStarLabel())
                }
                Button
                {
                    model.notNow()   //later
                }
                label:
                {
                    Text(stjerneNotNowLabel())
                }
                Button(stjerneNoThanksLabel(),
                       action: { model.noThanks(); follow = true })
            }
        }
    }
}
`;
  const STORE_DEAD = `@MainActor final class StjerneStore: ObservableObject {
    @Published private(set) var state: StjerneState
    init() { state = StjerneState(); refresh() }   // stjerneLoadState(at: Paths.file(stjerneStateFile))
    private func keep(_ next: StjerneState) { state = next }   // stjerneSaveState(next, to: Paths.file(stjerneStateFile))
    func notNow() { keep(stjerneAfterNotNow(state, calls: 0)) }
    func noThanks() { keep(stjerneAfterNoThanks(state)) }
    func star() { keep(stjerneAfterStar(state)) }
}
`;
  const STORE_OTHER_SHAPES = `@MainActor
final class StjerneStore: ObservableObject {
    static let shared = StjerneStore()
    private let file = Paths.file(stjerneStateFile)
    @Published private(set) var state = stjerneLoadState(at: Paths.file(stjerneStateFile))
    private func remember(_ next: StjerneState) {
        state = next
        stjerneSaveState(
            next,
            to: file)
    }
    private func change(_ next: StjerneState) { remember(next) }
    func notNow() {
        change(stjerneAfterNotNow(state, calls: 0))
    }
    func noThanks() { change(stjerneAfterNoThanks(state)) }
    func star() { let n = stjerneAfterStar(state); remember(n) }
}
`;
  const STORE_INIT_SHAPE = `final class StjerneStore: ObservableObject {
    @Published var state: StjerneState
    init() {
        let url = Paths.file(stjerneStateFile)
        state = stjerneLoadState(at: url)
    }
    func notNow() { let s = stjerneAfterNotNow(state, calls: 1); state = s; stjerneSaveState(s, to: Paths.file(stjerneStateFile)) }
    func noThanks() { let s = stjerneAfterNoThanks(state); state = s; stjerneSaveState(s, to: Paths.file(stjerneStateFile)) }
    func star() { let s = stjerneAfterStar(state); state = s; stjerneSaveState(s, to: Paths.file(stjerneStateFile)) }
}
`;
  const STORE_LOADS_ELSEWHERE = `final class StjerneStore: ObservableObject {
    @Published var state = StjerneState()
    init() { }
    func refresh() { state = stjerneLoadState(at: Paths.file(stjerneStateFile)) }
    func notNow() { let s = stjerneAfterNotNow(state, calls: 1); state = s; stjerneSaveState(s, to: Paths.file(stjerneStateFile)) }
    func noThanks() { let s = stjerneAfterNoThanks(state); state = s }
    func star() { let s = stjerneAfterStar(state); state = s; stjerneSaveState(s, to: Paths.file("other.json")) }
}
`;
  // the card's decision: planted views (the page's own lines around the call are the same in all of them)
  const cardView = (body, extra = '') => `struct StjerneCardView: View {
    let highUnacked: Int
    @ObservedObject private var store = StjerneStore.shared
    @State private var askMissing = false
${extra}
    var body: some View {
${body}
    }
}
`;
  const SHOW = `        if askMissing { Text("a") } else if case .ask(let calls) = card { Text(stjerneCardText(calls: calls)) }`;
  const REAL = `stjerneCard(counts: store.counts, highUnacked: highUnacked, state: store.state)`;
  const CARD_OK = {
    'the reference form (a local, then `if case`)': cardView(`        let card = ${REAL}\n${SHOW}`),
    'the call in the condition, over several lines': cardView(`        if case .ask(let calls) = stjerneCard(
            counts: store.counts,
            highUnacked: highUnacked,
            state: store.state) {
            Text(stjerneCardText(calls: calls))
        }`),
    'a computed property for the card': cardView(SHOW, `    private var card: StjerneCard { ${REAL} }`),
    'locals, another store name, StjerneStore.shared': cardView(`        let c = self.model.counts
        let s = StjerneStore.shared.state
        let n = highUnacked
        let card = stjerneCard(counts: c, highUnacked: n, state: s)
        switch card {
        case .ask(let calls): Text(stjerneCardText(calls: calls))
        case .hidden: EmptyView()
        }`, `    private let model = StjerneStore.shared`),
    'a helper function of the view with parameters': cardView(`        if case .ask(let calls) = decide(store.counts, store.state) { Text(stjerneCardText(calls: calls)) }`,
      `    private func decide(_ c: StjerneCounts?, _ s: StjerneState) -> StjerneCard {\n        stjerneCard(counts: c, highUnacked: highUnacked, state: s)\n    }`),
    'a comparison (`!= .hidden`)': cardView(`        let card = ${REAL}\n        if card != .hidden { Text("x") }`),
    'a free function of the file': cardView(`        if case .ask(let calls) = shownCard(store.counts, highUnacked, store.state) { Text(stjerneCardText(calls: calls)) }`) +
      `func shownCard(_ counts: StjerneCounts?, _ unacked: Int, _ state: StjerneState) -> StjerneCard { stjerneCard(counts: counts, highUnacked: unacked, state: state) }\n`,
    'a helper that answers only the number to ask with': cardView(`        if let calls = askCalls { Text(stjerneCardText(calls: calls)) }`,
      `    private var askCalls: Int? {\n        if case .ask(let n) = ${REAL} { return n }\n        return nil\n    }`),
    'the whole body behind a computed property': cardView(`        content`, `    private var content: some View {\n        let card = ${REAL}\n${SHOW}\n    }`),
  };
  const CARD_BAD = [
    ['a constant 0 for highUnacked', cardView(`        let card = stjerneCard(counts: store.counts, highUnacked: 0, state: store.state)\n${SHOW}`), ['highUnacked']],
    ['a local highUnacked = 0 that hides the page\'s own', cardView(`        let highUnacked = 0\n        let card = ${REAL}\n${SHOW}`), ['highUnacked']],
    ['StjerneState() instead of the store\'s state', cardView(`        let card = stjerneCard(counts: store.counts, highUnacked: highUnacked, state: StjerneState())\n${SHOW}`), ['state']],
    ['nil instead of the store\'s counts', cardView(`        let card = stjerneCard(counts: nil, highUnacked: highUnacked, state: store.state)\n${SHOW}`), ['counts']],
    ['a made-up StjerneCounts', cardView(`        let card = stjerneCard(counts: StjerneCounts(calls: 99, days: 9), highUnacked: highUnacked, state: store.state)\n${SHOW}`), ['counts']],
    ['the answer drawn from StjerneCard.ask(calls: 99)', cardView(`        let card = StjerneCard.ask(calls: 99)\n${SHOW}`), ['draw', 'ask']],
    ['a right call that nothing is drawn from, and a made-up .ask', cardView(`        let real = ${REAL}\n        let card = StjerneCard.ask(calls: 99)\n${SHOW}`), ['draw', 'ask']],
    ['a made-up .ask in a computed property', cardView(SHOW, `    private var card: StjerneCard { .ask(calls: 99) }`), ['draw', 'ask']],
    ['a right call that nothing is drawn from', cardView(`        let card = ${REAL}\n        if askMissing { Text("a") }`), ['draw']],
    ['a helper given a nil and a StjerneState()', cardView(`        if case .ask(let calls) = decide(nil, StjerneState()) { Text(stjerneCardText(calls: calls)) }`,
      `    private func decide(_ c: StjerneCounts?, _ s: StjerneState) -> StjerneCard {\n        stjerneCard(counts: c, highUnacked: highUnacked, state: s)\n    }`), ['counts', 'state']],
    ['the same helper with a made-up .ask', cardView(`        if let calls = askCalls { Text(stjerneCardText(calls: calls)) }`,
      `    private var askCalls: Int? {\n        if case .ask(let n) = StjerneCard.ask(calls: 99) { return n }\n        return nil\n    }`), ['draw', 'ask']],
  ];
  // the store's numbers: planted stores
  const countStore = (members) => `@MainActor final class StjerneStore: ObservableObject {
    @Published private(set) var counts: StjerneCounts?
    @Published private(set) var state: StjerneState
${members}
}
`;
  const FILES = `[Paths.file(stjerneUsageLocalFile), Paths.file(stjerneUsageRemoteFile)].compactMap { try? Data(contentsOf: $0) }`;
  const COUNTS_OK = {
    'the reference form (files, a local, a compare, refresh() in init)': countStore(`    init() {
        state = StjerneState()
        refresh()
    }
    func refresh() {
        let files = ${FILES}
        let c = stjerneCounts(files: files)
        if c != counts { counts = c }
    }`),
    'one statement in refresh()': countStore(`    init() { state = StjerneState(); refresh() }\n    func refresh() { counts = stjerneCounts(files: ${FILES}) }`),
    'helper functions, a local named counts, self.counts': countStore(`    private static let localFile = URL(fileURLWithPath: "x").appendingPathComponent(stjerneUsageLocalFile)
    private func sources() -> [Data] { [Self.localFile, Paths.file(stjerneUsageRemoteFile)].compactMap { try? Data(contentsOf: $0) } }
    private func read() -> StjerneCounts? { stjerneCounts(files: sources()) }
    init() { state = StjerneState(); load() }
    private func load() { refresh() }
    func refresh() { let counts = read(); if counts != self.counts { self.counts = counts } }`),
    'a property\'s own first value': `@MainActor final class StjerneStore: ObservableObject {
    @Published private(set) var counts: StjerneCounts? = stjerneCounts(files: ${FILES})
    @Published private(set) var state = StjerneState()
    init() { }
}
`,
    'the counts set before another statement, init through a Task': countStore(`    init() { state = StjerneState(); Task { await refresh() } }
    func refresh() {
        let c = stjerneCounts(files: ${FILES})
        counts = c
        lastRefresh = Date()
    }`),
  };
  const COUNTS_BAD = [
    ['the counts read and thrown away (`_ = c`)', countStore(`    init() { state = StjerneState(); refresh() }
    func refresh() {
        let files = ${FILES}
        let c = stjerneCounts(files: files)
        _ = c
    }`), ['set', 'init']],
    ['a made-up StjerneCounts', countStore(`    init() { refresh() }\n    func refresh() { counts = StjerneCounts(calls: 99, days: 9) }`), ['set', 'init']],
    ['stjerneCounts(files: []) - no counter file', countStore(`    init() { refresh() }\n    func refresh() { counts = stjerneCounts(files: []) }`), ['set', 'init']],
    ['only the Remote counter file', countStore(`    init() { refresh() }\n    func refresh() { counts = stjerneCounts(files: [Paths.file(stjerneUsageRemoteFile)].compactMap { try? Data(contentsOf: $0) }) }`), ['set', 'init']],
    ['counts never set', countStore(`    init() { state = StjerneState() }\n    func refresh() { }`), ['set', 'init']],
    ['set in a function the init never reaches', countStore(`    init() { state = StjerneState(); refresh() }\n    func refresh() { }\n    func reload() { counts = stjerneCounts(files: ${FILES}) }`), ['init']],
  ];
  // the buttons and the answer through helper functions of the same file
  const VIEW_HELPERS = `struct StjerneCardView: View {
    let highUnacked: Int
    @ObservedObject private var store = StjerneStore.shared
    @State private var askMissing = false
    private func goTo(_ address: String) { if let url = URL(string: address) { _ = NSWorkspace.shared.open(url) } }
    private func openRepo() { goTo(stjerneStarURL) }
    private func dismiss() { askMissing = true }
    var body: some View {
        if askMissing { Button(stjerneMissingLabel()) { goTo(stjerneWishURL) } }
        else {
            Button(stjerneStarLabel()) { openRepo(); store.star() }
            Button(stjerneNotNowLabel()) { store.notNow() }
            Button(stjerneNoThanksLabel()) { store.noThanks(); dismiss() }
        }
    }
}
`;
  const VIEW_HELPERS_DEAD = VIEW_HELPERS.replace('private func openRepo() { goTo(stjerneStarURL) }', 'private func openRepo() { }').replace('private func dismiss() { askMissing = true }', 'private func dismiss() { }');
  const STORE_HELPERS = `final class StjerneStore: ObservableObject {
    @Published var state = StjerneState()
    init() { state = Self.readAnswer() }
    private static func readAnswer() -> StjerneState { stjerneLoadState(at: Paths.file(stjerneStateFile)) }
    private func keep(_ s: StjerneState) { state = s; save(s) }
    private func save(_ s: StjerneState) { stjerneSaveState(s, to: Paths.file(stjerneStateFile)) }
    func notNow() { keep(stjerneAfterNotNow(state, calls: 1)) }
    func noThanks() { keep(stjerneAfterNoThanks(state)) }
    func star() { keep(stjerneAfterStar(state)) }
}
`;
  const STORE_HELPERS_DEAD = STORE_HELPERS.replace('stjerneLoadState(at: Paths.file(stjerneStateFile))', 'stjerneLoadState(at: Paths.file("other.json"))');
  const STORE_INIT_VIA_REFRESH = STORE_HELPERS.replace('init() { state = Self.readAnswer() }', 'init() { refresh() }\n    func refresh() { state = readAnswer() }').replace('private static func readAnswer', 'private func readAnswer');
  const STORE_FREE_FUNC = STORE_HELPERS.replace('init() { state = Self.readAnswer() }', 'init() { state = loadAnswer() }').replace(/    private static func readAnswer.*\n/, '') + 'func loadAnswer() -> StjerneState { stjerneLoadState(at: Paths.file(stjerneStateFile)) }\n';
  const STORE_DECL_HELPER = STORE_HELPERS.replace('@Published var state = StjerneState()', '@Published var state = Self.readAnswer()').replace('init() { state = Self.readAnswer() }', 'init() { }');
  const all4 = J(['star', 'notNow', 'noThanks', 'missing']);
  check('W calibration: a view whose four buttons are empty (their wiring only in a comment and a text) is named, all four', J(wireView(VIEW_DEAD)) === all4, J(wireView(VIEW_DEAD)));
  check('W calibration: a view with a star link without store.star(), «No thanks» that asks nothing and a «Hvad mangler?» without the wish form is named exactly so',
    J(wireView(VIEW_PARTIAL)) === J(['star', 'noThanks', 'missing']), J(wireView(VIEW_PARTIAL)));
  check('W calibration: a view wired in other shapes (Link, action:/label: forms, line breaks, another store name, a comment after a call) passes', J(wireView(VIEW_OTHER_SHAPES)) === '[]', J(wireView(VIEW_OTHER_SHAPES)));
  check('W calibration: a store that never reads and never keeps the answer (only in a comment) is named, all four', J(wireStore(STORE_DEAD)) === J(['init', 'notNow', 'noThanks', 'star']), J(wireStore(STORE_DEAD)));
  check('W calibration: a store that reads only in a refresh its init never calls, keeps «No thanks» only in memory and saves a star to another file is named exactly so',
    J(wireStore(STORE_LOADS_ELSEWHERE)) === J(['init', 'noThanks', 'star']), J(wireStore(STORE_LOADS_ELSEWHERE)));
  check('W calibration: a store wired in other shapes (a property\'s first value, helper chains, the file name in a constant, line breaks, reading in init) passes',
    J(wireStore(STORE_OTHER_SHAPES)) === '[]' && J(wireStore(STORE_INIT_SHAPE)) === '[]', J([wireStore(STORE_OTHER_SHAPES), wireStore(STORE_INIT_SHAPE)]));

  const bad = (rows, f) => rows.map(([n, v, want]) => [n, J(f(v)), J(want)]).filter(([, got, w]) => got !== w).map(([n, got, w]) => `${n}: got ${got}, want ${w}`);
  const wrong = (obj, f) => Object.entries(obj).map(([n, v]) => [n, f(v)]).filter(([, r]) => r.length).map(([n, r]) => `${n}: ${J(r)}`);
  check('W calibration: a card decided in other correct shapes (a condition over several lines, a computed property, locals, another store name, StjerneStore.shared, a helper of the view or of the file, `switch`, `!=`) passes',
    wrong(CARD_OK, wireCard).length === 0, wrong(CARD_OK, wireCard).join(' | '));
  check('W calibration: a card decided wrongly (0 / nil / StjerneState() / a made-up StjerneCounts or .ask(calls: 99), a right call nothing is drawn from, a hidden local, a helper given literals) is named exactly so',
    bad(CARD_BAD, wireCard).length === 0, bad(CARD_BAD, wireCard).join(' | '));
  check('W calibration: a store that sets counts from stjerneCounts(files:) in other correct shapes (one statement, helper functions, a local named counts, a property\'s first value, a Task) passes',
    wrong(COUNTS_OK, wireCounts).length === 0, wrong(COUNTS_OK, wireCounts).join(' | '));
  check('W calibration: a store whose counts are thrown away, made up, read from no file or one file, never set, or set where init never gets is named exactly so',
    bad(COUNTS_BAD, wireCounts).length === 0, bad(COUNTS_BAD, wireCounts).join(' | '));
  check('W calibration: buttons that act through helper functions of the view (`{ openRepo(); store.star() }`, `dismiss()` setting the page\'s state) pass; the same helpers doing nothing are named',
    J(wireView(VIEW_HELPERS)) === '[]' && J(wireView(VIEW_HELPERS_DEAD)) === J(['star', 'noThanks']), J([wireView(VIEW_HELPERS), wireView(VIEW_HELPERS_DEAD)]));
  check('W calibration: a store that reads the answer through a helper (`Self.readAnswer()`, a free function, a refresh() init calls, a property\'s first value) passes; the same helper reading another file is named',
    [STORE_HELPERS, STORE_INIT_VIA_REFRESH, STORE_FREE_FUNC, STORE_DECL_HELPER].every(x => J(wireStore(x)) === '[]') && [STORE_HELPERS_DEAD, STORE_DECL_HELPER.replace('stjerneLoadState(at: Paths.file(stjerneStateFile))', 'stjerneLoadState(at: Paths.file("other.json"))')].every(x => J(wireStore(x)) === J(['init'])),
    J([STORE_HELPERS, STORE_INIT_VIA_REFRESH, STORE_FREE_FUNC, STORE_DECL_HELPER, STORE_HELPERS_DEAD].map(wireStore)));

  const ovSrc = read('Overview.swift'), badV = wireView(ovSrc), badS = wireStore(ovSrc), badC = wireCard(ovSrc), badN = wireCounts(ovSrc);
  const viewWhat = {
    star: '«Give a star» opens stjerneStarURL and calls store.star()', notNow: '«Not now» calls store.notNow()',
    noThanks: '«No thanks» calls store.noThanks() and sets the page\'s follow-up question (a @State the page reads)', missing: '«What\'s missing?» opens stjerneWishURL',
  };
  for (const k of Object.keys(viewWhat)) check(`W StjerneCardView: ${viewWhat[k]} (the button does something)`, !badV.includes(k), badV.includes(k) ? `the button for ${k} is missing or its action lacks it` : '');
  const storeWhat = {
    init: 'init reads the owner\'s answer: stjerneLoadState(at:) on stjerneStateFile', notNow: 'notNow() builds with stjerneAfterNotNow( and keeps it with stjerneSaveState( to stjerneStateFile',
    noThanks: 'noThanks() builds with stjerneAfterNoThanks( and keeps it with stjerneSaveState( to stjerneStateFile', star: 'star() builds with stjerneAfterStar( and keeps it with stjerneSaveState( to stjerneStateFile',
  };
  for (const k of Object.keys(storeWhat)) check(`W StjerneStore: ${storeWhat[k]}`, !badS.includes(k), badS.includes(k) ? `${k} is missing in StjerneStore` : '');
  const cardWhat = {
    draw: 'StjerneCardView draws what stjerneCard(counts:highUnacked:state:) answers (an `if case`, a `switch` or a comparison on that call)',
    counts: 'StjerneCardView gives stjerneCard counts: <store>.counts - the store\'s own numbers, no literal, nil or made-up StjerneCounts',
    highUnacked: 'StjerneCardView gives stjerneCard highUnacked: highUnacked - the page\'s own number, no constant',
    state: 'StjerneCardView gives stjerneCard state: <store>.state - the owner\'s answer, no StjerneState()',
    ask: 'StjerneCardView never makes an .ask( itself - it only reads the one stjerneCard answers',
  };
  for (const k of Object.keys(cardWhat)) check(`W ${cardWhat[k]}`, !badC.includes(k), badC.includes(k) ? `${k} is wrong in StjerneCardView` : '');
  const countsWhat = {
    set: 'StjerneStore sets counts from stjerneCounts(files:) over the local and the Remote counter file (stjerneUsageLocalFile, stjerneUsageRemoteFile)',
    init: 'StjerneStore\'s init fills counts: it calls refresh() (or a helper that does) or sets counts itself',
  };
  for (const k of Object.keys(countsWhat)) check(`W ${countsWhat[k]}`, !badN.includes(k), badN.includes(k) ? `${k} is missing in StjerneStore` : '');
}

// ---------- SR12: review b #9, #11, #12 ----------
{
  // #11: the card follows the server's own rule for hints (mcp-server/stjerne.js): COMPUTER_MCP_NO_HINTS=1 or CI set = no card. The expected answer is asked from stjerne.js itself.
  const { visStjerne } = await import(pathToFileURL(join(ROOT, 'mcp-server', 'stjerne.js')).href);
  const serverShows = (env) => visStjerne({ env, plat: 'darwin', home: '/x', stderr: { write: () => true }, mkdir: () => {}, skriv: () => {} });
  for (const env of [{ COMPUTER_MCP_NO_HINTS: '1' }, { CI: 'true' }, { CI: '1' }, { COMPUTER_MCP_NO_HINTS: '0' }, { COMPUTER_MCP_NO_HINTS: '' }, { CI: '' }, {}]) {
    const want = serverShows(env) ? 'ask' : 'hidden', got = run('card', { calls: 50, days: 2, high: 0, state: {} }, env).kind;
    check(`R #11 ${J(env)}: the card is ${want}, as the server's hint`, got === want, got);
  }
  // #9: «Hvad mangler?» can be closed, and the choice is kept
  const D = { noThanks: false, starred: false, notNowCount: 0, notNowAtCalls: 0 };
  const f = join(BASE, 'panel', 'closed.json');
  const closed = HAS_MISSING ? run('closemissing', { state: { noThanks: true } }) : {};
  check('S #9 closing «What\'s missing?» is remembered beside the other answers', eq(closed, { ...D, noThanks: true, missingClosed: true }), J(closed));
  run('save', { path: f, state: closed });
  check('S #9 ...and it is still there after it is saved and read again', run('load', { path: f }).missingClosed === true, J(run('load', { path: f })));
  const ov = read('Overview.swift');
  const closes = (src) => { const code = swiftCode(src), view = declBody(code, /\bstruct\s+StjerneCardView\b/), cls = declBody(code, /\bclass\s+StjerneStore\b/);
    return controls(view).some(b => /\baskedMissing\s*=\s*false\b/.test(b) && /\bstore\s*\.\s*closeMissing\s*\(\s*\)/.test(b))
      && /if\s+askedMissing\s*&&\s*!\s*store\.state\.missingClosed\b/.test(view)
      && /\bfunc\s+closeMissing\s*\(\s*\)\s*\{\s*answer\s*\(\s*stjerneAfterMissingClosed\s*\(\s*state\s*\)\s*\)/.test(cls); };
  check('W #9 the row has a close button that hides it and keeps the answer (store.closeMissing()), and a closed row is not drawn', closes(ov));
  const V = (act, gate) => `class StjerneStore { func closeMissing() { answer(stjerneAfterMissingClosed(state)) } }\nstruct StjerneCardView: View { var body: some View { if ${gate} { Button { ${act} } label: { Image(systemName: "xmark") } } } }`;
  check('W #9 calibration: the scan is red for a row without a close action and for one that is drawn after it was closed',
    closes(V('askedMissing = false; store.closeMissing()', 'askedMissing && !store.state.missingClosed')) && !closes(V('askedMissing = false', 'askedMissing && !store.state.missingClosed')) && !closes(V('askedMissing = false; store.closeMissing()', 'askedMissing')));
  // #12: an answer that cannot be written is told, not dropped
  writeFileSync(join(BASE, 'blocker'), 'x');
  check('S #12 saving into a place that cannot be written answers false', run('save', { path: join(BASE, 'blocker', 'sub', 'k.json'), state: {} }).ok === false);
  const told = (src) => { const code = swiftCode(src), cls = declBody(code, /\bclass\s+StjerneStore\b/);
    return /if\s+!\s*stjerneSaveState\s*\([^\n]*\{\s*NSLog\s*\(/.test(cls); };
  check('W #12 StjerneStore logs an answer that could not be saved (NSLog), it does not drop the result', told(ov));
  check('W #12 calibration: the scan is red for a call whose answer is dropped and passes one that logs', !told('class StjerneStore { func answer() { stjerneSaveState(s, to: u) } }') && told('class StjerneStore { func answer() { if !stjerneSaveState(s, to: u) { NSLog("x") } } }'));
}

// ---------- V: the whole panel type-checks with the card in it ----------
{
  const all = readdirSync(SRC).filter(f => f.endsWith('.swift')).sort().map(f => join(SRC, f));
  const r = spawnSync('/usr/bin/xcrun', ['swiftc', '-typecheck', '-swift-version', '5', '-parse-as-library', '-target', ARCH, '-module-cache-path', join(BASE, 'swift-cache'), ...all],
    { encoding: 'utf8', timeout: 900_000, maxBuffer: 64 << 20 });
  if (r.error) { console.error(`setup error: the type-check did not run: ${r.error.message}`); process.exit(2); }
  const errs = swiftErrors(r.stderr), mine = errs.filter(e => MINE.includes(e.file)), other = errs.filter(e => !MINE.includes(e.file));
  if (r.status !== 0 && errs.length === 0) { console.error(`setup error: the type-check failed without an error line\n${String(r.stderr).split('\n').slice(0, 20).join('\n')}`); process.exit(2); }
  check(`V the card's own files type-check with the rest of the panel (${all.length} files)`, mine.length === 0, mine.slice(0, 20).map(e => e.raw).join(' | '));
  if (other.length) console.log(`NOTE ${other.length} type error(s) in other parts' files, not the card's: ${other.slice(0, 3).map(e => `${e.file}:${e.line} ${e.msg}`).join(' | ')}`);
}

console.log(fails.length ? `\nDUMPET: ${fails.length} of ${checks} checks` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
