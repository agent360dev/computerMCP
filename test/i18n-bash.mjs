// #1199 · the shell scripts say what a person reads in English by default and in Danish as a choice - the rule of
// mcp-server/remote/i18n.js, in bash. Each script carries its own copy of one block: it picks the language once (DANISH), and
// L "<dansk>" "<English>" values... gives the text; {} marks a value, in the same order in both, as in i18n.js.
//
//   node --no-warnings test/i18n-bash.mjs
//
// Sandbox only: every folder a script is given lies in a fresh folder under $TMPDIR (a pre-flight aborts otherwise), HOME is a
// temp folder too, and each script gets an environment built from nothing. Nothing is deployed, built, installed, started or
// stopped. The scripts are run down their refusals (wrong or missing arguments, a folder or a receipt that is not there), and
// down the few paths that hold the rest of their text, each with a stand-in in place of the work: update.sh with a stand-in for
// deploy-local.sh (it moves a throw-away folder's HEAD), deploy-local.sh with --dry-run, staging.sh with a stand-in runner
// (it runs no test and starts nothing).
//   S1 the block is the same in every script and stands before the first text
//   S2 every L call carries a Danish and an English text with the same number of {} and exactly that many values
//   S3 no English text has a Danish letter or word in it
//   S4 no Danish is left outside the Danish half of an L call (comments apart) - a scan that also finds a Danish line added later
//   S5 every call runs under the system bash (3.2) in both languages with stand-in values: the text with the values in place
//   K  the scans can go red: planted lines in a temp copy are found (a Danish echo, a call without English, uneven {}, ...)
//   P1 the choice is i18n.js's: for each setting of CMCP_LANGUAGE and each config.json, the script speaks the language
//      language() names - also a config.json that is not JSON (English), one that cannot be read, and no node to read it
//   D1 each path with CMCP_LANGUAGE=en · =da · no variable and config.json "language": "da" · a config.json that is not JSON
//      (English, and the script does not fail because of it): the exact text, and the same exit code in all four
//   (D2 retired with the release: it ran every path through the script as it was before the change, taken from a commit of the
//    working history, and compared byte for byte. That commit is not in the public history. It was green on every run, the
//    last one on 25/11-2026. D1 holds the exact Danish and English text of every path.)
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REMOTE = join(ROOT, 'mcp-server', 'remote');
const SCRIPTS = ['update.sh', 'deploy-local.sh', 'staging.sh'];
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'i18n-bash-')));
const HOME = join(BASE, 'home'), TMP = join(BASE, 'tmp');
const live0 = [join(homedir(), 'computer-mcp-remote'), join(homedir(), 'computer-mcp'), join(homedir(), '.local', 'state'), join(homedir(), '.local', 'share', 'warroom'), '/Applications'];
if (BASE.length < 24 || live0.some(l => BASE === l || BASE.startsWith(l + '/') || l.startsWith(BASE + '/'))) { console.error('pre-flight: not isolated - aborting'); process.exit(2); }
for (const d of [HOME, TMP]) mkdirSync(d, { recursive: true });

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 600) : ''}`); if (!c) fails.push(l); };
// Danish in a text: one of the letters, or a word that is Danish and nothing else (no word that is also English or shell)
const WORDS = ['ikke', 'ingen', 'intet', 'og', 'eller', 'fra', 'efter', 'igen', 'stadig', 'kunne', 'ville', 'skulle', 'hvis', 'uden', 'heraf', 'dens', 'der', 'det', 'den',
  'til', 'med', 'som', 'har', 'kan', 'blev', 'brug', 'findes', 'gjort', 'midlertidig', 'mappe', 'mappen', 'svarer', 'svarede', 'steg', 'genstart', 'genstarter', 'genstarten',
  'genstartet', 'genstartes', 'lageret', 'slettet', 'lukket', 'gatewayen', 'gatewayens', 'panelet', 'tavlen', 'kopi', 'stopper', 'stoppe', 'stoppes', 'stoppede', 'trykket',
  'forbliver', 'slukket', 'slukkes', 'godkend', 'godkendte', 'forbindelser', 'forbindelserne', 'mangler', 'manglede', 'mistet', 'udrulningen', 'afvist', 'skiftet', 'fejlede',
  'vejen', 'tilbage', 'sluttede', 'rullet', 'opdatering', 'opdateret', 'opdateringen', 'opdateringens', 'laves', 'lagt', 'venter', 'rigtigt', 'heller', 'mur', 'nye', 'ny',
  'linjer', 'filer', 'fil', 'hvad', 'brugeren', 'synlig', 'beskrives', 'andet', 'dokumentation', 'egne', 'nedlukning', 'beholder', 'siger', 'startet', 'ordrette', 'diffen'];
const LETTER = /[æøåÆØÅ]/u, FOLDER = /(?<![\p{L}\p{N}_])Programmer(?![\p{L}\p{N}_])/u, WORD = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${WORDS.join('|')})(?![\\p{L}\\p{N}_])`, 'iu');
/// The first Danish thing in a text (a letter, the Finder's Danish name for Applications, a word), or null.
const danishIn = (s) => (s.match(LETTER) || s.match(FOLDER) || s.match(WORD) || [null])[0];

// ---------- reading bash: quotes, $(...), ${...}, comments ----------
function endDq(s, i) {   // s[i] is the opening double quote: the index after the closing one
  for (i++; i < s.length;) {
    const c = s[i];
    if (c === '\\') i += 2; else if (c === '"') return i + 1;
    else if (c === '$' && s[i + 1] === '(') i = endParen(s, i + 1); else if (c === '$' && s[i + 1] === '{') i = endBrace(s, i + 1); else i++;
  }
  throw new Error('no closing double quote');
}
function endParen(s, i) {   // s[i] is the ( of $( : the index after its )
  let depth = 1;
  for (i++; i < s.length;) {
    const c = s[i];
    if (c === '\\') i += 2; else if (c === '"') i = endDq(s, i); else if (c === "'") i = s.indexOf("'", i + 1) + 1;
    else if (c === '(') { depth++; i++; } else if (c === ')') { if (--depth === 0) return i + 1; i++; } else i++;
  }
  throw new Error('no closing parenthesis');
}
function endBrace(s, i) {   // s[i] is the { of ${ : the index after its }
  let depth = 1;
  for (i++; i < s.length;) {
    const c = s[i];
    if (c === '\\') i += 2; else if (c === '"') i = endDq(s, i); else if (c === '{') { depth++; i++; } else if (c === '}') { if (--depth === 0) return i + 1; i++; } else i++;
  }
  throw new Error('no closing brace');
}
function endWord(s, i) {   // one word from i, with its quotes and substitutions
  while (i < s.length && !/[\s;|&)]/.test(s[i])) {
    const c = s[i];
    if (c === '\\') i += 2; else if (c === '"') i = endDq(s, i); else if (c === "'") i = s.indexOf("'", i + 1) + 1;
    else if (c === '$' && s[i + 1] === '(') i = endParen(s, i + 1); else if (c === '$' && s[i + 1] === '{') i = endBrace(s, i + 1); else i++;
  }
  return i;
}
/// The script without its comments and here-documents (blanks in their place, so positions and line numbers stay).
function codeOf(src) {
  let out = '', i = 0;
  const keep = (j) => { out += src.slice(i, j); i = j; };
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') keep(i + 2);
    else if (c === '"') keep(endDq(src, i));
    else if (c === "'") keep(src.indexOf("'", i + 1) + 1);
    else if (c === '$' && src[i + 1] === '(') keep(endParen(src, i + 1));
    else if (c === '$' && src[i + 1] === '{') keep(endBrace(src, i + 1));
    else if (c === '#' && (i === 0 || /\s/.test(src[i - 1]))) { let j = src.indexOf('\n', i); if (j < 0) j = src.length; out += ' '.repeat(j - i); i = j; }
    else if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<' && src[i - 1] !== '<' && /^<<-?\s*'?[A-Za-z_]+'?[^\n]*\n/.test(src.slice(i, i + 200))) {
      const m = /^<<-?\s*'?([A-Za-z_]+)'?[^\n]*\n/.exec(src.slice(i, i + 200));
      const end = src.indexOf(`\n${m[1]}\n`, i + m[0].length - 1);
      if (end < 0) throw new Error(`the here-document ${m[1]} does not end`);
      out += m[0] + src.slice(i + m[0].length, end + 1).replace(/[^\n]/g, ' '); i = end + 1;
    } else { out += c; i++; }
  }
  return out;
}
/// Every L call in the code: where it is, its words (the Danish, the English, the values) as they are written.
function callsOf(code) {
  const calls = [], re = /(?<![A-Za-z0-9_"'.\/-])L (?=\S)/g; let m;
  while ((m = re.exec(code))) {
    const words = []; let j = m.index + 2;
    for (;;) {
      while (code[j] === ' ') j++;
      if (j >= code.length || /[\n;|&)]/.test(code[j])) break;
      const e = endWord(code, j); words.push({ src: code.slice(j, e), at: j }); j = e;
    }
    calls.push({ at: m.index, end: j, line: code.slice(0, m.index).split('\n').length, words });
  }
  return calls;
}
const whole = (w) => w.startsWith('"') && endDq(w, 0) === w.length;                    // one double-quoted word
const bare = (w) => /^[A-Za-zæøåÆØÅ]+$/.test(w);                                       // one plain word
const textOf = (w) => (whole(w) ? w.slice(1, -1).replace(/\\([\\"$`])/g, '$1') : w);   // what bash makes of a text word
const fixed = (w) => bare(w) || (whole(w) && !/(^|[^\\])(\\\\)*[$`]/.test(w.slice(1, -1)));   // a text: nothing bash would expand in it
const count = (t) => (t.match(/\{\}/g) || []).length;
/// What is wrong with the calls of a script (nothing = every call carries both languages and its values).
function faults(code) {
  const out = [];
  for (const c of callsOf(code)) {
    const [da, en, ...vals] = c.words.map(w => w.src), say = (why) => out.push(`line ${c.line}: ${why}: L ${c.words.map(w => w.src).join(' ').slice(0, 120)}`);
    if (!da || !en) { say('no English text'); continue; }
    if (!fixed(da) || !fixed(en)) { say('a text that is not fixed text (a value belongs after the texts, as {})'); continue; }
    const d = textOf(da), e = textOf(en);
    if (!d.trim() || !e.trim()) say('an empty text');
    if (d === e) say('the English is the Danish');
    if (count(d) !== count(e)) say(`${count(d)} {} in the Danish, ${count(e)} in the English`);
    if (vals.length !== count(d)) say(`${count(d)} {} and ${vals.length} values`);
    if (!vals.every(whole)) say('a value that is not one quoted word');
    if (danishIn(e)) say(`Danish in the English text («${danishIn(e)}»)`);
  }
  return out;
}
/// Danish that a person would read and that has no English: every line with Danish outside the Danish half of a call.
/// `allowed`: lines that are not text (a folder name), each with its reason.
function danishOnly(code, allowed = []) {
  let rest = code;
  for (const c of callsOf(code)) { const w = c.words[0]; if (w) rest = rest.slice(0, w.at) + ' '.repeat(w.src.length) + rest.slice(w.at + w.src.length); }
  return rest.split('\n').map((l, i) => ({ line: i + 1, text: l.trim(), hit: danishIn(l) }))
    .filter(x => x.hit && !allowed.some(a => a.re.test(x.text)));
}
const ALLOWED = { 'staging.sh': [{ re: /^COPY="\$RUN\/kopi";/, why: '«kopi» is the name of a folder (a value inside paths; test/remote-staging.mjs reads it by that name), not text' }] };

// ---------- the scripts ----------
const SRC = {}, CODE = {}, CALLS = {};
for (const f of SCRIPTS) {
  SRC[f] = readFileSync(join(REMOTE, f), 'utf8'); CODE[f] = codeOf(SRC[f]); CALLS[f] = callsOf(CODE[f]);
}
const NOW = (f) => join(REMOTE, f);

// ======== S1 the block ========
const blockOf = (src) => {
  const a = src.indexOf('DANISH="${CMCP_LANGUAGE:-}"'), b = src.indexOf("printf '%s' \"$o$t\"", a);
  if (a < 0 || b < 0 || src.indexOf('DANISH="${CMCP_LANGUAGE:-}"', a + 1) >= 0) return null;
  const lines = src.slice(src.lastIndexOf('\n', a) + 1, src.indexOf('}', b) + 1).split('\n'), ind = lines[0].match(/^\s*/)[0];
  return lines.every(l => l.startsWith(ind)) ? lines.map(l => l.slice(ind.length)).join('\n') : null;
};
const BLOCKS = SCRIPTS.map(f => blockOf(SRC[f]));
check(`S1 each script carries the block once, and it is the same in all of them (${SCRIPTS.join(', ')})`,
  BLOCKS.every(b => b && b === BLOCKS[0]) && /\?\.language==="da"/.test(BLOCKS[0] || '') && /\[dD\]\[aA\]\) DANISH=1 ;;/.test(BLOCKS[0] || ''), BLOCKS.map(b => (b ? b.length : 'none')).join(' / '));
check('S1 ...and it stands before the first text of each script', SCRIPTS.every(f => CALLS[f].length && CODE[f].indexOf('L() {') > 0 && CODE[f].indexOf('L() {') < CALLS[f][0].at),
  SCRIPTS.map(f => `${f}: ${CODE[f].indexOf('L() {')} < ${CALLS[f][0]?.at}`).join(' · '));
const BLOCK = BLOCKS[0] || '';

// ======== S2, S3 every call ========
const NCALLS = Object.fromEntries(SCRIPTS.map(f => [f, CALLS[f].length]));
const MINCALLS = { 'update.sh': 60, 'deploy-local.sh': 3, 'staging.sh': 20 };   // a scan that finds fewer has stopped seeing the calls
const wrong = SCRIPTS.flatMap(f => faults(CODE[f]).map(x => `${f} ${x}`));
check(`S2 every L call carries a Danish and an English text, the same number of {} in both, and exactly that many values (${SCRIPTS.map(f => `${f}: ${NCALLS[f]}`).join(', ')})`,
  wrong.filter(x => !/Danish in the English/.test(x)).length === 0 && SCRIPTS.every(f => NCALLS[f] >= MINCALLS[f]), wrong.filter(x => !/Danish in the English/.test(x)).slice(0, 3).join(' | '));
check('S3 no English text has a Danish letter or word in it', wrong.filter(x => /Danish in the English/.test(x)).length === 0, wrong.filter(x => /Danish in the English/.test(x)).slice(0, 3).join(' | '));

// ======== S4 no Danish-only line ========
const left = SCRIPTS.flatMap(f => danishOnly(CODE[f], ALLOWED[f]).map(x => `${f}:${x.line} «${x.hit}» ${x.text.slice(0, 100)}`));
check('S4 no Danish is left outside the Danish half of an L call (comments apart): nothing a person reads is Danish only', left.length === 0, left.slice(0, 4).join(' | '));

// ======== K the scans can go red (planted lines in a temp copy) ========
{
  const plant = (name, text) => { const f = join(BASE, `planted-${name}.sh`); writeFileSync(f, `${SRC['update.sh']}\n${text}\n`); return codeOf(readFileSync(f, 'utf8')); };
  const before = danishOnly(CODE['update.sh']).length, f0 = faults(CODE['update.sh']).length;
  const k1 = danishOnly(plant('k1', 'echo "Panelet kører ikke længere"')), k2 = danishOnly(plant('k2', 'say "gatewayen svarer igen"'));
  const k3 = danishOnly(plant('k3', '# en kommentar: gatewayen svarer ikke længere')), k4 = danishOnly(plant('k4', 'say "$(L "gatewayen svarer igen" "the gateway answers again")"'));
  check('K a planted Danish echo (with æ/ø/å) and a planted Danish text without those letters are both found; a comment and a call with both languages are not',
    before === 0 && k1.length === 1 && k1[0].hit === 'ø' && k2.length === 1 && /gatewayen|svarer|igen/.test(k2[0].hit) && k3.length === 0 && k4.length === 0, JSON.stringify([k1, k2, k3, k4]).slice(0, 300));
  const bad = (text) => faults(plant('kf', text)).slice(f0).join(' | ');
  const k = { noEnglish: bad('say "$(L "kun dansk")"'), uneven: bad('say "$(L "a {} b {}" "x {} y" "$a" "$b")"'), missing: bad('say "$(L "a {}" "x {}")"'),
    same: bad('say "$(L "panelet" "panelet")"'), danish: bad('say "$(L "panelet er væk" "the panel er væk")"'), loose: bad('say "$(L "sti $HOME" "path $HOME")"') };
  check('K a planted call without English, with uneven {}, with a missing value, with the same text twice, with Danish in its English, or with a value written into the text is found',
    f0 === 0 && /no English/.test(k.noEnglish) && /2 \{\} in the Danish, 1 in the English/.test(k.uneven) && /1 \{\} and 0 values/.test(k.missing) && /the English is the Danish/.test(k.same)
    && /Danish in the English text/.test(k.danish) && /not fixed text/.test(k.loose), JSON.stringify(k).slice(0, 500));
}

// ======== S5 every call under the system bash, both languages ========
// Each call is run as it is written, and each of its values on its own, with stand-ins for every command and variable a value
// uses. The call must print its text with exactly those values in place - in Danish and in English - and nothing on stderr:
// that is the bash 3.2 of macOS reading every quote, apostrophe and nested $(...) of every text (bash -n does not look inside $(...)).
const REAL = new Set(['L', 'echo', 'printf', 'cut', 'true', 'false', 'test']);
function commandsIn(src, out = new Set()) {   // the command names inside the $(...) of a word
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '\\') { i++; continue; }
    if (src[i] === "'") { i = src.indexOf("'", i + 1); continue; }
    if (src[i] === '$' && src[i + 1] === '(' && src[i + 2] !== '(') {
      const e = endParen(src, i + 1), body = src.slice(i + 2, e - 1);
      let j = 0, first = true;
      while (j < body.length) {
        if (/\s/.test(body[j])) { j++; continue; }
        if (/[;|&]/.test(body[j])) { first = true; j++; continue; }
        const w = endWord(body, j) === j ? j + 1 : endWord(body, j), word = body.slice(j, w);
        if (first && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) { commandsIn(word, out); j = w; continue; }   // an assignment: the command comes after it
        if (first && /^[A-Za-z_][A-Za-z0-9_]*$/.test(word)) out.add(word);
        first = false; commandsIn(word, out); j = w;
      }
      i = e - 1;
    }
  }
  return out;
}
function evaluate(f, calls, block, variant) {
  const vals = calls.flatMap(c => c.words.slice(2).map(w => w.src));
  const cmds = [...new Set(vals.flatMap(v => [...commandsIn(v)]))].filter(c => !REAL.has(c)).sort();
  const vars = [...new Set(vals.flatMap(v => [...v.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].map(m => m[1])
    .concat([...v.matchAll(/\$\(\(([^()]*)\)\)/g)].flatMap(m => m[1].match(/[A-Za-z_][A-Za-z0-9_]*/g) || []))))].filter(v => !['PATH', 'HOME', 'IFS'].includes(v)).sort();
  const num = (i) => (variant === 'ones' ? 1 : variant === 'rising' ? 100000000000001 + i : 100000000000900 - i);
  const head = [block, 'set +e +u', ...cmds.map(c => `${c}() { printf '%s' '<${c}>'; }`), ...vars.map((v, i) => `${v}=${num(i)}`),
    `set -- ${num(50)} ${num(51)} ${num(52)}`, "rec() { printf '\\036%s\\037' \"$1\"; }"];
  const body = calls.flatMap((c, n) => [`rec ${n}`, `printf '%s' "$(L ${c.words.map(w => w.src).join(' ')})"`,
    ...c.words.slice(2).flatMap((w, k) => [`rec ${n}.${k}`, `printf '%s' ${w.src}`])]);
  const run1 = (danish) => {
    const file = join(BASE, `s5-${f}-${variant}-${danish}.sh`);
    writeFileSync(file, [...head, `DANISH=${danish}`, ...body, ''].join('\n'));
    const r = spawnSync('/bin/bash', [file], { encoding: 'utf8', timeout: 120_000, env: { PATH: '/usr/bin:/bin', HOME, TMPDIR: TMP + '/', CMCP_LANGUAGE: danish ? 'da' : 'en', LANG: 'en_US.UTF-8' } });
    const got = Object.fromEntries((r.stdout || '').split('\x1e').slice(1).map(x => x.split('\x1f')));
    return { code: r.status, err: r.stderr || '', got };
  };
  const bad = [];
  for (const danish of [1, 0]) {
    const r = run1(danish);
    if (r.code !== 0 || r.err) bad.push(`${f} (${variant}, ${danish ? 'da' : 'en'}): exit ${r.code}, stderr «${r.err.slice(0, 200)}»`);
    calls.forEach((c, n) => {
      if (c.words.length < 2) { bad.push(`${f}:${c.line}: a call without both texts`); return; }
      const tpl = textOf(c.words[danish ? 0 : 1].src); let k = 0;
      const want = tpl.replace(/\{\}/g, () => r.got[`${n}.${k++}`] ?? '<no value>');
      if (r.got[n] !== want) bad.push(`${f}:${c.line} (${variant}, ${danish ? 'da' : 'en'}): «${String(r.got[n]).slice(0, 140)}» is not «${want.slice(0, 140)}»`);
    });
  }
  return { bad, cmds, vars };
}
{
  const bad = [], seen = [];
  for (const f of SCRIPTS) for (const variant of ['ones', 'rising', 'falling']) { const r = evaluate(f, CALLS[f], BLOCK, variant); bad.push(...r.bad); if (variant === 'ones') seen.push(`${f}: ${CALLS[f].length} calls, stand-ins for ${r.cmds.join(' ') || 'no command'}`); }
  check(`S5 every call prints its text with its values in place under /bin/bash, in Danish and in English, with nothing on stderr (${seen.join(' · ')})`, bad.length === 0, bad.slice(0, 3).join(' | '));
  // calibration: an English text with a bare backquote pair (bash would run it) must be caught here
  const planted = callsOf('say "$(L "prisen er {}" "the price is `{}`" "$WANT")"');
  const k = evaluate('planted', planted, BLOCK, 'ones');
  check('K ...and S5 can go red: a planted call whose English holds a bare `...` (bash would run it) does not print its text', planted.length === 1 && k.bad.length > 0, k.bad.join(' | '));
}

// ---------- running a script: an environment built from nothing ----------
const ENV0 = { PATH: `${dirname(process.execPath)}:${process.env.PATH}`, HOME, TMPDIR: TMP + '/', LANG: 'en_US.UTF-8', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const run = (script, args, env) => {
  const r = spawnSync('/bin/bash', [script, ...args], { encoding: 'utf8', timeout: 120_000, env: { ...ENV0, ...env } });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
};
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', env: { ...process.env, ...ENV0 } }).trim();
const same = (a, b) => a.code === b.code && a.out === b.out && a.err === b.err;
// config.json in its own folder (CMCP_REMOTE_DIR), one folder per content
const CFG = join(BASE, 'config'); let nCfg = 0;
const config = (content) => { const d = join(CFG, `c${++nCfg}`); mkdirSync(d, { recursive: true }); if (content !== null) writeFileSync(join(d, 'config.json'), content); return d; };
const C_DA = config('{"language": "da"}'), C_BAD = config('{"language": "da",}'), C_NONE = config(null);
// the four settings of D1: the variable (it wins over a config.json that says da), and the config.json alone
const SET = { en: { CMCP_LANGUAGE: 'en', CMCP_REMOTE_DIR: C_DA }, da: { CMCP_LANGUAGE: 'da', CMCP_REMOTE_DIR: C_NONE }, cfgDa: { CMCP_REMOTE_DIR: C_DA }, cfgBad: { CMCP_REMOTE_DIR: C_BAD } };

// ======== P1 the choice is i18n.js's ========
{
  const I = await import(join(REMOTE, 'i18n.js'));
  const says = (r) => (r.out.startsWith('\nOPDATERING STOP: brug: update.sh <commit>\n') ? 'da' : r.out.startsWith('\nUPDATE STOP: usage: update.sh <commit>\n') ? 'en' : `? ${JSON.stringify(r.out).slice(0, 80)}`);
  // 27/11 (0.5.2, the backup's «permission denied», MAALT): the file was 000 for every row and got its rights back only after
  //    them, so a staging stopped in between (staging-run.mjs: SIGTERM to the group) left it 000 - and the night's backup came out
  //    partial. Now: in this process it is 000 only around language() (synchronous, a finally gives the rights back); for update.sh
  //    a bash makes it 000 itself and gives the rights back however it ends (trap on EXIT, TERM, INT, HUP). No signal handler here:
  //    after P1 the test is synchronous, so one would only run at the very end - SIGTERM must still stop it at once (measured).
  const unreadable = config('{"language": "da"}'), UNREADABLE = join(unreadable, 'config.json');
  const restore = () => { try { chmodSync(UNREADABLE, 0o600); } catch { /* already gone */ } };
  process.on('exit', restore);
  const LOCKED = join(BASE, 'unreadable-run.sh');
  writeFileSync(LOCKED, `f=$1; shift\ntrap 'chmod 600 "$f"' EXIT; trap 'exit 143' TERM; trap 'exit 130' INT; trap 'exit 129' HUP\nchmod 000 "$f"\n/bin/bash "$@"\n`);
  const folder = config(null); mkdirSync(join(folder, 'config.json'));
  const configs = { none: C_NONE, da: C_DA, en: config('{"language": "en"}'), upper: config('{"language": "DA"}'), spaced: config('{"language": " da"}'), 'da with more': config('{\n "port": 1,\n "language": "da",\n "tunnel": { "publicUrl": null }\n}\n'),
    'trailing comma': C_BAD, 'single quotes': config("{'language': 'da'}"), comment: config('// c\n{"language": "da"}'), 'byte order mark': config('\uFEFF{"language": "da"}'), truncated: config('{"language": "da"'),
    garbage: config('not json'), empty: config(''), nested: config('{"a": {"language": "da"}}'), 'an array': config('["da"]'), 'a list as language': config('{"language": ["da"]}'), null: config('{"language": null}'),
    unreadable, 'a folder': folder };
  const settings = [...Object.keys(configs).map(c => [undefined, c]), ...['da', 'en', ' DA ', 'En', '\tda\n', 'fr', '', 'd a', 'da-DK'].flatMap(v => [[v, 'da'], [v, 'none']])];
  const rows = settings.map(([v, c]) => {
    if (v === undefined) delete process.env.CMCP_LANGUAGE; else process.env.CMCP_LANGUAGE = v;
    process.env.CMCP_REMOTE_DIR = configs[c];
    const env = { ...(v === undefined ? {} : { CMCP_LANGUAGE: v }), CMCP_REMOTE_DIR: configs[c] };
    if (c !== 'unreadable') return { v, c, js: I.language(), sh: says(run(NOW('update.sh'), [], env)) };
    let js; chmodSync(UNREADABLE, 0o000); try { js = I.language(); } finally { restore(); }
    return { v, c, js, sh: says(run(LOCKED, [UNREADABLE, NOW('update.sh')], env)) };
  });
  delete process.env.CMCP_LANGUAGE; delete process.env.CMCP_REMOTE_DIR;
  const off = rows.filter(r => r.js !== r.sh), by = (v, c) => rows.find(r => r.v === v && r.c === c)?.sh;
  check(`P1 the script speaks the language i18n.js's language() names, for every setting (${rows.length}: ${Object.keys(configs).length} config.json without the variable, 9 values of CMCP_LANGUAGE with and without a Danish config.json)`,
    off.length === 0, off.map(r => `CMCP_LANGUAGE=${JSON.stringify(r.v)} config ${r.c}: i18n.js ${r.js}, the script ${r.sh}`).join(' | '));
  check('P1 ...Danish only when chosen: "language": "da" or CMCP_LANGUAGE=da (trimmed, any case); "DA" in config.json, a trailing comma, a comment, a byte order mark, a file that cannot be read: English',
    by(undefined, 'da') === 'da' && by(undefined, 'da with more') === 'da' && by(' DA ', 'none') === 'da' && by('\tda\n', 'none') === 'da' && by('fr', 'da') === 'da' && by('', 'da') === 'da' && by('En', 'da') === 'en'
    && ['none', 'en', 'upper', 'spaced', 'trailing comma', 'single quotes', 'comment', 'byte order mark', 'truncated', 'garbage', 'empty', 'nested', 'an array', 'a list as language', 'null', 'unreadable', 'a folder'].every(c => by(undefined, c) === 'en')
    && by('d a', 'none') === 'en' && by('da-DK', 'none') === 'en', JSON.stringify(rows.map(r => [r.v, r.c, r.sh])).slice(0, 400));
  // the folder when CMCP_REMOTE_DIR is not set: ~/.local/state/computer-mcp/remote (HOME is a temp folder here) - asked of i18n.js in a child with that HOME
  const child = (env) => spawnSync(process.execPath, ['--no-warnings', '-e', `import(${JSON.stringify(join(REMOTE, 'i18n.js'))}).then(m => process.stdout.write(m.language()))`], { encoding: 'utf8', env: { ...ENV0, ...env } }).stdout;
  const H2 = join(BASE, 'home-da'); mkdirSync(join(H2, '.local', 'state', 'computer-mcp', 'remote'), { recursive: true });
  writeFileSync(join(H2, '.local', 'state', 'computer-mcp', 'remote', 'config.json'), '{"language": "da"}');
  const d = { js: child({ HOME: H2 }), sh: says(run(NOW('update.sh'), [], { HOME: H2 })), jsNone: child({}), shNone: says(run(NOW('update.sh'), [], {})), shEmpty: says(run(NOW('update.sh'), [], { HOME: H2, CMCP_REMOTE_DIR: '' })) };
  check('P1 ...without CMCP_REMOTE_DIR (or with an empty one) the config.json is the one in ~/.local/state/computer-mcp/remote, as in i18n.js (HOME is a temp folder)',
    d.js === 'da' && d.sh === 'da' && d.jsNone === 'en' && d.shNone === 'en' && d.shEmpty === 'da', JSON.stringify(d));
  // no node to read config.json: English, and the script goes on (the same exit code, nothing on stderr)
  const bare = run(NOW('update.sh'), [], { PATH: '/usr/bin:/bin', CMCP_REMOTE_DIR: C_DA }), bareDa = run(NOW('update.sh'), [], { PATH: '/usr/bin:/bin', CMCP_LANGUAGE: 'da', CMCP_REMOTE_DIR: C_NONE });
  if (existsSync('/usr/bin/node') || existsSync('/bin/node')) console.log('SPRUNGET OVER: 1 tjek (P1 no node on PATH: this Mac has a node in /usr/bin or /bin)');
  else check('P1 ...no node on PATH and a Danish config.json: English, exit 2 as always, nothing on stderr - and CMCP_LANGUAGE=da needs no node', says(bare) === 'en' && bare.code === 2 && bare.err === '' && says(bareDa) === 'da' && bareDa.err === '',
    JSON.stringify([bare, bareDa]).slice(0, 300));
}

// ======== D update.sh ========
// A throw-away live folder whose deploy-local.sh is a stand-in: it moves that folder's HEAD when the test says so, and nothing
// else. No panel and no gateway run in the sandbox, so update.sh restarts nothing: every path ends before its restart.
{
  const U = join(BASE, 'u'), LIVE = join(U, 'live'), STATE = join(U, 'state'), APPS = join(U, 'Applications'), OPENED = join(U, 'opened.log'), OPEN = join(U, 'open-stand-in.sh');
  const DL = join(LIVE, 'mcp-server', 'remote', 'deploy-local.sh');
  for (const d of [dirname(DL), STATE, APPS]) mkdirSync(d, { recursive: true });
  writeFileSync(OPEN, `#!/bin/bash\necho "$*" >> ${JSON.stringify(OPENED)}\n`); chmodSync(OPEN, 0o755);
  writeFileSync(DL, `#!/bin/bash
# A stand-in for deploy-local.sh (test/i18n-bash.mjs): it moves this throw-away folder's HEAD when the test says so, nothing else.
case "\${STANDIN_DEPLOY:-refuse}:\${1:-}" in
  refuse:*) echo "stand-in: refused, nothing changed" >&2; exit 1 ;;
  noswitch:*) exit 0 ;;
  switch:--rollback|fail:--rollback) git -C "$CMCP_LIVE" checkout -q --detach "$STANDIN_BACK"; exit 0 ;;
  norollback:--rollback) echo "stand-in: the way back fails" >&2; exit 1 ;;
  switch:*) git -C "$CMCP_LIVE" checkout -q --detach "$1"; exit 0 ;;
  fail:*|norollback:*) git -C "$CMCP_LIVE" checkout -q --detach "$1"; echo "stand-in: failed after the switch" >&2; exit 7 ;;
esac
exit 9
`); chmodSync(DL, 0o755);
  execFileSync('git', ['init', '-q', LIVE], { env: { ...process.env, ...ENV0 } });
  writeFileSync(join(LIVE, 'a.txt'), 'one\n'); git(LIVE, 'add', '-A'); git(LIVE, 'commit', '-qm', 'A'); const A = git(LIVE, 'rev-parse', 'HEAD');
  writeFileSync(join(LIVE, 'a.txt'), 'two\n'); git(LIVE, 'add', '-A'); git(LIVE, 'commit', '-qm', 'B'); const B = git(LIVE, 'rev-parse', 'HEAD');
  git(LIVE, 'checkout', '-q', '--detach', A);
  const EMPTY = join(U, 'no-live'); mkdirSync(EMPTY);
  const ENVU = { CMCP_LIVE: LIVE, CMCP_STATE_ROOT: STATE, CMCP_APPS_DIR: APPS, CMCP_STAGING_RECEIPTS: join(STATE, 'staging'), CMCP_WHITEBOARD_DIR: join(STATE, 'whiteboard'), CMCP_OPEN: OPEN, CMCP_UPDATE_WAIT_S: '1', STANDIN_BACK: A };
  if (Object.values(ENVU).some(v => v.startsWith('/') && !v.startsWith(BASE + '/'))) { console.error('pre-flight: update.sh would get a folder outside the sandbox - aborting'); process.exit(2); }
  const a12 = A.slice(0, 12), b12 = B.slice(0, 12);
  const start = (da) => (da ? `Opdatering til ${B}\n  før: live-mappen på ${a12} · Remote slået fra · panelet kører ikke · tavlen: svarer ikke\n1. deploy-local.sh ${B}\n`
    : `Update to ${B}\n  before: the live folder on ${a12} · Remote off · the panel is not running · the whiteboard: does not answer\n1. deploy-local.sh ${B}\n`);
  // [name, arguments, extra environment, exit code, the Danish output, the English output]
  const PATHS = [
    ['no argument', [], {}, 2, '\nOPDATERING STOP: brug: update.sh <commit>\n', '\nUPDATE STOP: usage: update.sh <commit>\n'],
    ['no deploy-local.sh in the live folder', [B], { CMCP_LIVE: EMPTY }, 2, `\nOPDATERING STOP: ${EMPTY}/mcp-server/remote/deploy-local.sh findes ikke - intet gjort\n`, `\nUPDATE STOP: ${EMPTY}/mcp-server/remote/deploy-local.sh does not exist - nothing done\n`],
    ['not a commit', ['no-such-commit'], {}, 2, `\nOPDATERING STOP: no-such-commit er ikke en commit i ${LIVE} - intet gjort\n`, `\nUPDATE STOP: no-such-commit is not a commit in ${LIVE} - nothing done\n`],
    ['the deploy is refused before the switch', [B], { STANDIN_DEPLOY: 'refuse' }, 2,
      `${start(1)}\nOPDATERING STOP: udrulningen af ${b12} blev afvist før skiftet (deploy-local exit 1, se ovenfor) - intet ændret, intet genstartet\n`,
      `${start(0)}\nUPDATE STOP: the deploy of ${b12} was refused before the switch (deploy-local exit 1, see above) - nothing changed, nothing restarted\n`],
    ['the deploy ends without an error and without a switch', [B], { STANDIN_DEPLOY: 'noswitch' }, 2,
      `${start(1)}\nOPDATERING STOP: deploy-local sluttede uden fejl, men live-mappen står på ${a12}, ikke ${b12} - intet genstartet\n`,
      `${start(0)}\nUPDATE STOP: deploy-local ended without an error, but the live folder is on ${a12}, not ${b12} - nothing restarted\n`],
    ['the deploy fails after the switch, and the way back works', [B], { STANDIN_DEPLOY: 'fail' }, 1,
      `${start(1)}2. deploy-local fejlede efter skiftet (exit 7) - vejen tilbage: deploy-local.sh --rollback\n\nOPDATERING RULLET TILBAGE: udrulningen af ${b12} fejlede efter skiftet (deploy-local exit 7) - live-mappen og panelet i Programmer er tilbage på ${a12}; intet var genstartet, så det, der kører, er uændret · tavlen: svarer ikke\n`,
      `${start(0)}2. deploy-local failed after the switch (exit 7) - the way back: deploy-local.sh --rollback\n\nUPDATE ROLLED BACK: the deploy of ${b12} failed after the switch (deploy-local exit 7) - the live folder and the panel in Applications are back on ${a12}; nothing had been restarted, so what runs is unchanged · the whiteboard: does not answer\n`],
    ['the deploy fails after the switch, and the way back fails too', [B], { STANDIN_DEPLOY: 'norollback' }, 2,
      `${start(1)}2. deploy-local fejlede efter skiftet (exit 7) - vejen tilbage: deploy-local.sh --rollback\n\nOPDATERING STOP: udrulningen af ${b12} fejlede efter skiftet, og --rollback fejlede også (se ovenfor) - intet er genstartet; kør ${DL} --rollback igen\n`,
      `${start(0)}2. deploy-local failed after the switch (exit 7) - the way back: deploy-local.sh --rollback\n\nUPDATE STOP: the deploy of ${b12} failed after the switch, and --rollback failed too (see above) - nothing was restarted; run ${DL} --rollback again\n`],
    ['deployed, and no panel ran before', [B], { STANDIN_DEPLOY: 'switch' }, 3,
      `${start(1)}\nOPDATERET, IKKE MÅLT: live-mappen og panelet i Programmer er på ${b12}. Panelet kørte ikke, og intet er startet - åbn panelet og slå Remote til, så siger /healthz commit'en · tavlen: svarer ikke\n`,
      `${start(0)}\nUPDATED, NOT MEASURED: the live folder and the panel in Applications are on ${b12}. The panel was not running, and nothing was started - open the panel and turn Remote on, then /healthz says the commit · the whiteboard: does not answer\n`],
  ];
  const go = (script, args, env) => { const r = run(script, args, { ...ENVU, ...env }); git(LIVE, 'checkout', '-q', '--detach', A); return r; };
  const res = PATHS.map(([name, args, env, code, da, en]) => ({ name, code, da, en,
    r: Object.fromEntries(Object.entries(SET).map(([k, s]) => [k, go(NOW('update.sh'), args, { ...env, ...s })])) }));
  const tell = (x) => res.filter(x).map(p => `${p.name}: ${JSON.stringify(Object.fromEntries(Object.entries(p.r).map(([k, r]) => [k, [r.code, r.out.slice(-160)]])))}`).join(' | ');
  check(`D1 update.sh, ${PATHS.length} paths that end before any restart: with CMCP_LANGUAGE=en each prints its English text, exactly`, res.every(p => p.r.en.out === p.en), tell(p => p.r.en.out !== p.en));
  check('D1 ...with CMCP_LANGUAGE=da its Danish text, exactly', res.every(p => p.r.da.out === p.da), tell(p => p.r.da.out !== p.da));
  check('D1 ...without the variable, config.json "language": "da" gives the same Danish; a config.json that is not JSON gives the same English',
    res.every(p => same(p.r.cfgDa, p.r.da) && same(p.r.cfgBad, p.r.en)), tell(p => !same(p.r.cfgDa, p.r.da) || !same(p.r.cfgBad, p.r.en)));
  check('D1 ...the exit code is the path\'s own in all four, stderr is the same in all four, and the English has no Danish in it',
    res.every(p => Object.values(p.r).every(r => r.code === p.code && r.err === p.r.en.err) && !danishIn((p.r.en.out + p.r.en.err).replaceAll(BASE, '<sandbox>'))), tell(p => !Object.values(p.r).every(r => r.code === p.code && r.err === p.r.en.err)));
  const cRun = go(NOW('update.sh'), [B], { STANDIN_DEPLOY: 'fail', ...SET.da, LANG: '', LC_ALL: 'C' });
  check('D1 ...the same Danish under LC_ALL=C (the bytes of æ/ø/å are not cut by the locale)', cRun.code === PATHS[5][3] && cRun.out === PATHS[5][4], JSON.stringify([cRun.code, cRun.out.slice(-200)]));
  check('D ...nothing was opened or left behind: the stand-in for `open` was never called, the live folder is back on its commit, no temp folder of the update is left',
    !existsSync(OPENED) && git(LIVE, 'rev-parse', 'HEAD') === A && git(LIVE, 'status', '--porcelain') === '' && !execFileSync('ls', [TMP], { encoding: 'utf8' }).includes('cmcp-update-'), execFileSync('ls', [TMP], { encoding: 'utf8' }));
}

// ======== D deploy-local.sh ========
// Refusals, and one --dry-run with a green receipt (it only says what it would do): the three phrases of the script that were
// Danish - the Finder's name for Applications in two texts, and «(procesværn, ikke en mur)» - are on these paths.
{
  const Dd = join(BASE, 'd'), LIVE = join(Dd, 'live'), STATE = join(Dd, 'state'), APPS = join(Dd, 'Applications'), REC = join(STATE, 'staging'), JUNK = join(Dd, 'junk-receipts');
  for (const d of [join(LIVE, 'mcp-server', 'remote'), join(STATE, 'remote'), APPS, REC, JUNK]) mkdirSync(d, { recursive: true });
  execFileSync('git', ['init', '-q', LIVE], { env: { ...process.env, ...ENV0 } });
  // the target's own copy of the script: a dry run only reads it (to say which script would take over after the switch)
  writeFileSync(join(LIVE, 'mcp-server', 'remote', 'deploy-local.sh'), SRC['deploy-local.sh']); chmodSync(join(LIVE, 'mcp-server', 'remote', 'deploy-local.sh'), 0o755);
  writeFileSync(join(LIVE, 'a.txt'), 'one\n'); git(LIVE, 'add', '-A'); git(LIVE, 'commit', '-qm', 'A'); const A = git(LIVE, 'rev-parse', 'HEAD');
  writeFileSync(join(LIVE, 'a.txt'), 'two\n'); git(LIVE, 'add', '-A'); git(LIVE, 'commit', '-qm', 'B'); const B = git(LIVE, 'rev-parse', 'HEAD');
  git(LIVE, 'checkout', '-q', '--detach', A);
  // a green receipt as staging.sh writes it (base = the live folder's HEAD, sha256 of the canonical diff), and one that is no receipt
  const CANON = ['-c', 'core.quotepath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.relative=false', 'diff', '--no-color', '--no-ext-diff', '--no-textconv',
    '--full-index', '--binary', '--no-renames', '--diff-algorithm=myers', '--indent-heuristic', '--inter-hunk-context=0', '-U3', '--submodule=short', '--src-prefix=a/', '--dst-prefix=b/', '-O/dev/null'];
  const sha256 = (b) => createHash('sha256').update(b).digest('hex');
  const sfile = join(REC, `${B}.suite.json`); writeFileSync(sfile, JSON.stringify({ passed: 1, failed: 0, skipped: 0, total: 1, results: [], leftOut: [] }));
  writeFileSync(join(REC, `${B}.json`), JSON.stringify({ v: 1, green: true, sha: B, base: A, diffSha256: sha256(execFileSync('git', ['-C', LIVE, ...CANON, A, B, '--'], { env: { ...process.env, ...ENV0 } })), at: 'test',
    suite: { passed: 1, failed: 0, skipped: 0, total: 1, file: sfile, sha256: sha256(readFileSync(sfile)), leftOut: [] }, liveLike: { ok: true } }));
  writeFileSync(join(JUNK, `${B}.json`), '{}');
  const NOAPPS = join(Dd, 'no-such-folder'), NOLIVE = join(Dd, 'no-checkout'); mkdirSync(NOLIVE);
  const ENVD = { CMCP_LIVE: LIVE, CMCP_STATE_ROOT: STATE, CMCP_APPS_DIR: APPS, CMCP_STAGING_RECEIPTS: REC };
  if ([...Object.values(ENVD), NOAPPS, NOLIVE, JUNK].some(v => !v.startsWith(BASE + '/'))) { console.error('pre-flight: deploy-local.sh would get a folder outside the sandbox - aborting'); process.exit(2); }
  const GUARD = '  NOT signed: anything running as you can write a receipt - this is a process guard';
  // [name, arguments, extra environment, exit code, what the Danish output must hold, what the English output must hold]
  const PATHS = [
    ['the live folder is not a git checkout', [B], { CMCP_LIVE: NOLIVE }, 1, `STOP: ${NOLIVE} is not a git checkout\n`, `STOP: ${NOLIVE} is not a git checkout\n`],
    ['Applications cannot be written to', [B], { CMCP_APPS_DIR: NOAPPS }, 1, `STOP: ${NOAPPS} is not a folder this user can write to - the panel could not be put in Programmer; nothing done\n`,
      `STOP: ${NOAPPS} is not a folder this user can write to - the panel could not be put in Applications; nothing done\n`],
    ['a receipt that is not one', [B, '--dry-run'], { CMCP_STAGING_RECEIPTS: JUNK }, 1, `${GUARD} (procesværn, ikke en mur), it shows what staging measured, not who wrote it\n`, `${GUARD}, not a wall, it shows what staging measured, not who wrote it\n`],
    ['a dry run with a green receipt', [B, '--dry-run'], {}, 0, `\n6. Put the panel in Programmer: ${APPS}/Computer MCP Remote.app (the one there is replaced)\n`, `\n6. Put the panel in Applications: ${APPS}/Computer MCP Remote.app (the one there is replaced)\n`],
  ];
  // a dry run names the time of its state copy and the pid in its hidden names: the same run twice differs there and nowhere else
  // 25/11: the same replacement goes over the texts the output must hold. Staging puts this test's sandbox under a folder named
  // «staging-<12 hex>-<date>-<time>-<pid>»: its digits matched the time pattern, the PATH in the output was rewritten and the path
  // in the expected text was not - D1 was red in staging for that reason alone (the first run of this test inside the suite).
  const timeless = (t) => t.replace(/\d{8}-\d{6}/g, '<time>').replace(/\.(new|replaced)-\d+/g, '.$1-<pid>');
  const norm = (r) => ({ code: r.code, out: timeless(r.out), err: timeless(r.err) });
  const go = (script, args, env) => norm(run(script, args, { ...ENVD, ...env }));
  const res = PATHS.map(([name, args, env, code, da, en]) => ({ name, code, da, en,
    r: Object.fromEntries(Object.entries(SET).map(([k, s]) => [k, go(NOW('deploy-local.sh'), args, { ...env, ...s })])) }));
  const tell = (x) => res.filter(x).map(p => `${p.name}: ${JSON.stringify(Object.fromEntries(Object.entries(p.r).map(([k, r]) => [k, [r.code, (r.out + r.err).slice(-200)]])))}`).join(' | ');
  const english = (t) => t.replace(' (procesværn, ikke en mur)', ', not a wall').replace('in Programmer', 'in Applications');
  check(`D1 deploy-local.sh, ${PATHS.length} paths (three refusals and a --dry-run): with CMCP_LANGUAGE=da each holds its Danish text, with =en its English one`,
    res.every(p => (p.r.da.out + p.r.da.err).includes(timeless(p.da)) && (p.r.en.out + p.r.en.err).includes(timeless(p.en))), tell(p => !(p.r.da.out + p.r.da.err).includes(timeless(p.da)) || !(p.r.en.out + p.r.en.err).includes(timeless(p.en))));
  check('D1 ...the English output is the Danish one with exactly those phrases changed («Applications», «, not a wall») - every other line is the same in both languages',
    res.every(p => p.r.en.out === english(p.r.da.out) && p.r.en.err === english(p.r.da.err)) && res.filter(p => p.r.en.out + p.r.en.err !== p.r.da.out + p.r.da.err).length === 3, tell(p => p.r.en.out !== english(p.r.da.out) || p.r.en.err !== english(p.r.da.err)));
  check('D1 ...without the variable, config.json "language": "da" gives the same Danish; a config.json that is not JSON gives the same English; the exit code is the path\'s own in all four',
    res.every(p => same(p.r.cfgDa, p.r.da) && same(p.r.cfgBad, p.r.en) && Object.values(p.r).every(r => r.code === p.code)), tell(p => !same(p.r.cfgDa, p.r.da) || !same(p.r.cfgBad, p.r.en) || !Object.values(p.r).every(r => r.code === p.code)));
  check('D1 ...and the English has no Danish in it', res.every(p => !danishIn((p.r.en.out + p.r.en.err).replaceAll(BASE, '<sandbox>'))), res.map(p => danishIn((p.r.en.out + p.r.en.err).replaceAll(BASE, '<sandbox>'))).join(' '));
  check('D1 ...the dry run goes to its end in both languages: step 7 and «Done (dry run - nothing changed)»',
    [res[3].r.da, res[3].r.en].every(x => /\n7\. Quick check/.test(x.out) && /Done \(dry run - nothing changed\)/.test(x.out)), JSON.stringify([res[3].r.da.out.slice(-200), res[3].r.en.out.slice(-200)]));
  check('D ...nothing changed: the live folder is on its commit and clean, no history line, no state copy, nothing in the temp Applications',
    git(LIVE, 'rev-parse', 'HEAD') === A && git(LIVE, 'status', '--porcelain') === '' && !existsSync(join(STATE, 'remote', 'deploy-history.log')) && !existsSync(join(STATE, 'backups')) && execFileSync('ls', ['-A', APPS], { encoding: 'utf8' }) === '');
}

// ======== D staging.sh ========
// Two refusals, and a whole run on a throw-away repository with a stand-in for the runner (staging-run.mjs): no test runs and
// nothing is started - the stand-in writes the two records and says green. That run is the only way to the diff table
// (<sha>.md), the one place where staging.sh wrote Danish; everything it says on the screen was English already.
{
  const Sd = join(BASE, 's'), REPO = join(Sd, 'src'), LIVE = join(Sd, 'live'), STATE = join(Sd, 'state'), REC = join(Sd, 'receipts'), RUNS = join(Sd, 'runs'), RUNNER = join(Sd, 'tools', 'staging-run.mjs');
  for (const d of [REPO, STATE, REC, RUNS, dirname(RUNNER)]) mkdirSync(d, { recursive: true });
  writeFileSync(RUNNER, `// A stand-in for staging-run.mjs (test/i18n-bash.mjs): it runs no test and starts nothing; it writes the record it is asked for.
import { writeFileSync } from 'node:fs';
const [cmd, ...a] = process.argv.slice(2);
if (cmd === 'suite') { writeFileSync(a[3], JSON.stringify({ passed: 1, failed: 0, skipped: 0, total: 1, results: [{ file: 'remote-stand-in.mjs', outcome: 'passed', ms: 1 }], leftOut: [] })); console.log('suite: green (stand-in, nothing ran)'); process.exit(0); }
if (cmd === 'probe') { writeFileSync(a[3], JSON.stringify({ ok: true, sha: a[1], ports: [], checks: [] })); console.log('probe: green (stand-in, nothing started)'); process.exit(0); }
process.exit(2);
`);
  // the repository: L0, then L (what runs live) and T (the commit to stage) apart from each other - one file of every kind the table names
  const put = (rel, text) => { mkdirSync(dirname(join(REPO, rel)), { recursive: true }); writeFileSync(join(REPO, rel), text); };
  execFileSync('git', ['init', '-q', REPO], { env: { ...process.env, ...ENV0 } });
  for (const f of ['README.md', 'test/remote-a.mjs', 'remote-panel/P.swift', 'mcp-server/remote/x.js', 'whiteboard/w.txt', 'other.txt', 'gone.txt']) put(f, 'one\n');
  git(REPO, 'add', '-A'); git(REPO, 'commit', '-qm', 'L0'); const L0 = git(REPO, 'rev-parse', 'HEAD');
  put('live-only.txt', 'x\n'); git(REPO, 'add', '-A'); git(REPO, 'commit', '-qm', 'L: what runs live'); const Lc = git(REPO, 'rev-parse', 'HEAD');
  git(REPO, 'checkout', '-q', '-B', 'main', L0);
  for (const f of ['README.md', 'remote-panel/P.swift', 'whiteboard/w.txt', 'other.txt']) put(f, 'two\n');
  put('test/remote-b.mjs', 'x\n'); put('mcp-server/remote/y.js', 'x\n'); writeFileSync(join(REPO, 'img.bin'), Buffer.from([0, 1, 2, 3, 255, 0, 7])); rmSync(join(REPO, 'gone.txt'));
  git(REPO, 'add', '-A'); git(REPO, 'commit', '-qm', 'T: the commit to stage'); const T = git(REPO, 'rev-parse', 'HEAD'), T7 = git(REPO, 'log', '-1', '--format=%h', T);
  execFileSync('git', ['clone', '-q', REPO, LIVE], { env: { ...process.env, ...ENV0 } }); git(LIVE, 'checkout', '-q', '--detach', Lc);
  const ENVS = { CMCP_STAGING_REPO: REPO, CMCP_LIVE: LIVE, CMCP_STATE_ROOT: STATE, CMCP_STAGING_RECEIPTS: REC, CMCP_STAGING_ROOT: RUNS, CMCP_STAGING_NM_FROM: REPO, CMCP_STAGING_RUNNER_FROM: RUNNER };
  if (Object.values(ENVS).some(v => !v.startsWith(BASE + '/'))) { console.error('pre-flight: staging.sh would get a folder outside the sandbox - aborting'); process.exit(2); }
  const norm = (r) => ({ code: r.code, out: r.out.replace(/staging-[0-9a-f]{12}-\d{8}-\d{6}-\d+/g, 'staging-<run>'), err: r.err });
  const stage = (script, env) => {
    rmSync(join(REC, `${T}.md`), { force: true });
    const r = norm(run(script, [T], { ...ENVS, ...env }));
    let receipt = null; try { receipt = JSON.parse(readFileSync(join(REC, `${T}.json`), 'utf8')); } catch { /* none */ }
    return { ...r, table: existsSync(join(REC, `${T}.md`)) ? readFileSync(join(REC, `${T}.md`), 'utf8') : '(no table)', dsha: receipt?.diffSha256, green: receipt?.green === true && receipt?.sha === T && receipt?.base === Lc };
  };
  const r = Object.fromEntries(Object.entries(SET).map(([k, s]) => [k, stage(NOW('staging.sh'), s)]));
  // the table as it must read: [path, kind, +/-, what, what the user notices] in git's order
  const W = { da: { new: 'ny', del: 'slettet', mod: 'ændret', test: 'prøve', none: 'ingen synlig ændring', panel: 'panelet (appen)', rev: '(beskrives ved review)', gw: 'gatewayen / deploy-værktøjet', wb: 'tavlen', doc: 'dokumentation', other: 'andet' },
    en: { new: 'new', del: 'deleted', mod: 'changed', test: 'test', none: 'no visible change', panel: 'the panel (the app)', rev: '(described at review)', gw: 'the gateway / the deploy tool', wb: 'the whiteboard', doc: 'documentation', other: 'other' } };
  const rows = (w, bin) => [['README.md', w.mod, '+1 -1', w.doc, w.none], ['gone.txt', w.del, '+0 -1', w.other, w.rev], ['img.bin', w.new, bin, w.other, w.rev], ['live-only.txt', w.del, '+0 -1', w.other, w.rev],
    ['mcp-server/remote/y.js', w.new, '+1 -0', w.gw, w.rev], ['other.txt', w.mod, '+1 -1', w.other, w.rev], ['remote-panel/P.swift', w.mod, '+1 -1', w.panel, w.rev], ['test/remote-b.mjs', w.new, '+1 -0', w.test, w.none],
    ['whiteboard/w.txt', w.mod, '+1 -1', w.wb, w.rev]].map(([p, kind, n, what, feel]) => `| \`${p}\` | ${kind}, ${n} | ${what} | ${feel} |`);
  const head = `# Staging-diff ${Lc.slice(0, 12)} → ${T.slice(0, 12)}\n\n`, commits = `| ${T7} | T: the commit to stage |\n\n`, diff = `\`${join(REC, `${T}.diff`)}\``;
  const DA = `${head}**Kører nu (målt i \`${LIVE}\`):** \`${Lc}\` → **ny:** \`${T}\` · 9 filer · +6 -6 linjer · sha256 af diffen \`${r.en.dsha}\`\n\nDen ordrette diff: ${diff}\n\n`
    + `## Commits (1 nye, 1 på live som ikke er i den nye\n\n| SHA | Hvad det gør |\n|---|---|\n${commits}## Filer (én række pr. fil i --stat)\n\n| Fil | Ændring | Hvad det er | Hvad brugeren mærker |\n|---|---|---|---|\n${rows(W.da, 'binær (7 byte)').join('\n')}\n`;
  const EN = `${head}**Runs now (measured in \`${LIVE}\`):** \`${Lc}\` → **new:** \`${T}\` · 9 files · +6 -6 lines · sha256 of the diff \`${r.en.dsha}\`\n\nThe verbatim diff: ${diff}\n\n`
    + `## Commits (1 new, 1 on live that are not in the new one)\n\n| SHA | What it does |\n|---|---|\n${commits}## Files (one row per file in --stat)\n\n| File | Change | What it is | What the user notices |\n|---|---|---|---|\n${rows(W.en, 'binary (7 bytes)').join('\n')}\n`;
  check('D1 staging.sh, a whole run with a stand-in runner: green in all four settings (exit 0, a receipt for the commit against the live commit), and the screen says the same in all of them - it was English already',
    /^[0-9a-f]{64}$/.test(r.en.dsha || '') && Object.values(r).every(x => x.code === 0 && x.green && x.dsha === r.en.dsha) && Object.values(r).every(x => x.out === r.en.out && x.err === r.en.err) && /\n  GREEN: /.test(r.en.out) && !danishIn((r.en.out + r.en.err).replaceAll(BASE, '<sandbox>')),
    JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, x]) => [k, [x.code, x.green, (x.out + x.err).slice(-200)]]))));
  check('D1 ...the diff table with CMCP_LANGUAGE=en is the English one, exactly (every kind of row: new, deleted, changed, binary; test, panel, gateway, whiteboard, documentation, other)', r.en.table === EN, r.en.table === EN ? '' : `\n${r.en.table}\n--- wanted ---\n${EN}`);
  check('D1 ...with CMCP_LANGUAGE=da it is the Danish one, exactly', r.da.table === DA, r.da.table === DA ? '' : `\n${r.da.table}\n--- wanted ---\n${DA}`);
  check('D1 ...without the variable, config.json "language": "da" gives the same Danish table; a config.json that is not JSON gives the same English one - and the English one has no Danish in it',
    r.cfgDa.table === r.da.table && r.cfgBad.table === r.en.table && !danishIn(r.en.table.replaceAll(BASE, '<sandbox>')), danishIn(r.en.table.replaceAll(BASE, '<sandbox>')) || (r.cfgDa.table === r.da.table && r.cfgBad.table === r.en.table ? '' : `${r.cfgDa.table.slice(0, 200)} / ${r.cfgBad.table.slice(0, 200)}`));
  const refusals = [[[], `STOP: usage: staging.sh <commit> [--keep]\n`], [['no-such-commit'], `STOP: no-such-commit is not a commit in ${REPO}\n`]].map(([args, err]) => ({ err,
    now: Object.values(SET).map(s => run(NOW('staging.sh'), args, { ...ENVS, ...s })) }));
  check('D ...its refusals (no argument, not a commit) are the same in all four settings: exit 1, the English text, nothing made',
    refusals.every(x => x.now.length === 4 && x.now.every(n => n.code === 1 && n.err === x.err && n.out === '')), JSON.stringify(refusals.map(x => [x.err, x.now[0]])).slice(0, 400));
  check('D ...the live folder was only read: on its commit and clean', git(LIVE, 'rev-parse', 'HEAD') === Lc && git(LIVE, 'status', '--porcelain') === '');
}

console.log(`\n${checks - fails.length}/${checks} ${fails.length ? 'DUMP' : 'OK'} (sandbox ${BASE})`);
if (!fails.length) rmSync(BASE, { recursive: true, force: true });
process.exit(fails.length ? 1 : 0);
