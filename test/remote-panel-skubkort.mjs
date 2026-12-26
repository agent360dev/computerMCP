// The push card's text for ONE real answer of the measuring code (PANEL24 LUK-RET, P2). The three window tests carry synthetic push data
// in their harnesses, and line SD in each of them keeps that data in the shape the real measure() makes. This test closes the circle from
// the other side: it asks the real measure() (mcp-server/remote/skubport.js) about a small local bare repository, and shows what the
// panel's own logic (remote-panel/Sources/SkubportLogic.swift) makes of that answer: the branch line, the line over the files and the diff in a person's form.
//   SK0  the remote is a local file:// address under the work folder, and measure() answered without an error
//   SK1  the branch line says «2 commits», «1 fil» and «+2 −1 linjer» (the net stat, not one per commit), and the line over the files is nil
//        (the block «main:» in the stat text names its branch)
//   SK2  the answer's baseWhy is «remoten nu (målt med git ls-remote)», and the branch line carries it
//   SK-MENNESKE  the opened diff in a person's form (the panel's readableLines, made from the real diff of that answer): no git header line
//                («diff --git», «index», «--- a/», «+++ b/»), one line with the path per file, «linje N» for every «@@ -a,b +c,d @@» (N = c), the
//                +/- lines as they were - and the same on a small synthetic diff whose first new lines differ and whose removed line «-- a/…»
//                (git shows it as «--- a/…») must stay
//   SK-STI1-4    the file path on the one line a file gets in a person's form, for the headers git itself writes (a real `git diff` of a small scratch
//                repository, not a made-up header): git QUOTES a path with a non-ASCII letter, a quote or a control character («diff --git "a/…" "b/…"»,
//                the letter as octal like \303\246). The card promises that a header line it cannot read is shown whole, never hidden, so the whole path
//                must stand there (decoded, or git's own quoted form), and no piece of it may be cut off. STI1 an EMPTY new file (no «---»/«+++» lines,
//                so the path stands nowhere else) whose quoted path holds « b/» and an æ; STI2 a quoted path without « b/» (an æ only); STI3 an
//                ordinary unquoted path with a space (unchanged: exactly that path); STI4 an unquoted rename with spaces (unchanged: the new name)
//   SK-TAG       the branch line says «gren main» for refs/heads/main and «tag v1» for refs/tags/v1
//   SK-HEX       pushShortIds shortens a commit id that stands alone (40 and 64 characters) and leaves «x-<40 hex>.png» alone, also in a stat line
// Local only: a repository with three commits on one file, a bare clone where the branch stands on the first commit (the push has the other
// two, with different summary lines: +1 −1 and +2 −1), and ONE call of
// measure() against that clone (the working folder is the repository for the call, as in test/i18n-bro.mjs). Nothing is sent, nothing
// goes out of the house. HOME, CMCP_REMOTE_DIR and TMPDIR lie under the work folder; git reads no user and no system configuration.
// The harness (test/remote-panel-skubkort-harness.swift) is compiled by this test against CMCP_PANEL_SOURCES, else remote-panel/Sources,
// so a changed SkubportLogic.swift changes the verdict. It opens no window. When SkubportLogic.swift has no `readableLines` yet, the harness is
// compiled without -D HAS_READABLE, so it still builds and SK0-SK2, SK-TAG and SK-HEX run; SK-MENNESKE then says DUMP: the function is missing.
// Run: node test/remote-panel-skubkort.mjs   (CMCP_SKUBKORT_TMP = work folder; without it the test makes its own folder under the system's tmp
//   and removes it again when no line is DUMP; CMCP_PANEL_SOURCES = another Sources folder). Exit 0 when every line is OK, else 1.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
const OWN = !process.env.CMCP_SKUBKORT_TMP, SYSTMP = os.tmpdir(); // TMPDIR is set to a folder of the run below, so the system's tmp is read here
const BASE = OWN ? mkdtempSync(join(SYSTMP, 'cmcp-skubkort-')) : resolve(process.env.CMCP_SKUBKORT_TMP);
mkdirSync(BASE, { recursive: true });
const RUN = mkdtempSync(join(BASE, 'k-'));
const HOME = join(RUN, 'home'), REMOTE = join(RUN, 'remote'), TMP = join(RUN, 'tmp'), REPO = join(RUN, 'repo'), BARE = join(RUN, 'bare.git'), MC = join(BASE, 'mc');
for (const d of [HOME, REMOTE, TMP, REPO, MC]) mkdirSync(d, { recursive: true });
// all of it before the measuring code is loaded
Object.assign(process.env, { CMCP_LANGUAGE: 'da', HOME, CFFIXED_USER_HOME: HOME, CMCP_REMOTE_DIR: REMOTE, TMPDIR: TMP, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 900) : ''}`); if (!c) fails.push(l); return c; };

// ---------- the repository: two commits on one file, the bare clone on the first ----------
const g = (...a) => execFileSync('git', ['-C', REPO, ...a], { encoding: 'utf8', env: process.env }).trim();
g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@t'); g('config', 'commit.gpgsign', 'false');
writeFileSync(join(REPO, 'a.txt'), 'one\n'); g('add', '.'); g('commit', '-qm', 'first');
execFileSync('git', ['clone', '-q', '--bare', REPO, BARE], { env: process.env });
// two commits past the bare repo's branch, each with its own change of a.txt: one -> two (+1 -1), two -> three, four (+2 -1). Their summary
// lines differ, so a per-commit stat would show two files lines under «main:» (+3 -2); the net diff shows one (+2 -1).
writeFileSync(join(REPO, 'a.txt'), 'two\n'); g('add', '.'); g('commit', '-qm', 'second');
writeFileSync(join(REPO, 'a.txt'), 'three\nfour\n'); g('add', '.'); g('commit', '-qm', 'third');
const head = g('rev-parse', 'HEAD');

// ---------- a second repository: the headers git quotes (SK-STI1-4) ----------
// One base commit with a file, one commit on top of it: three EMPTY new files («min mappe b/æble.txt», «æble.txt», «min fil.txt») and the base file
// renamed (100 %). The diff is git's own text (`git diff -M`); with no core.quotePath setting (the global and system configuration are off) git
// quotes the two paths with an æ.
const QREPO = join(RUN, 'qrepo'); mkdirSync(QREPO);
const qg = (...a) => execFileSync('git', ['-C', QREPO, ...a], { encoding: 'utf8', env: process.env });
qg('init', '-q', '-b', 'main'); qg('config', 'user.name', 't'); qg('config', 'user.email', 't@t'); qg('config', 'commit.gpgsign', 'false');
writeFileSync(join(QREPO, 'gammel navn.txt'), 'indhold\n'); qg('add', '.'); qg('commit', '-qm', 'base');
mkdirSync(join(QREPO, 'min mappe b'));
for (const f of ['min mappe b/æble.txt', 'æble.txt', 'min fil.txt']) writeFileSync(join(QREPO, f), '');
qg('mv', 'gammel navn.txt', 'nyt navn.txt'); qg('add', '.'); qg('commit', '-qm', 'tomme filer og en omdoebning');
const QDIFF = qg('diff', '-M', 'HEAD~1', 'HEAD').replace(/\n+$/, '');

// ---------- the real measuring code, one call ----------
const { measure } = await import(pathToFileURL(join(ROOT, 'mcp-server', 'remote', 'skubport.js')).href);
const url = 'file://' + BARE;
const cwd0 = process.cwd();
let answer;
process.chdir(REPO);
try { answer = measure(url, [{ src: head, srcSha: head, dst: 'refs/heads/main', del: false, force: false }]); } finally { process.chdir(cwd0); }
const ref = answer && answer.refs ? answer.refs[0] : null;

// ---------- what the pure functions are also asked (the harness runs them; the data lies here) ----------
const SYN_DIFF = [
  '### 1111111111111111111111111111111111111111 -> refs/heads/x  (2222222222..1111111111, 1 commits)',
  'diff --git a/src/Eksempel.swift b/src/Eksempel.swift', 'index 1111111..2222222 100644', '--- a/src/Eksempel.swift', '+++ b/src/Eksempel.swift',
  '@@ -10,3 +15,4 @@ struct Eksempel {', ' ligger', '-gammel', '+ny', '+ny2',
  '@@ -90,2 +120,2 @@', '--- a/tabt', '+++ b/ny', ' slut',
  'diff --git a/docs/min fil.txt b/docs/min fil.txt', 'new file mode 100644', 'index 0000000..3333333', '--- /dev/null', '+++ b/docs/min fil.txt', '@@ -0,0 +1 @@', '+hej',
].join('\n');
const SYN_WANT = [
  '### 1111111111111111111111111111111111111111 -> refs/heads/x  (2222222222..1111111111, 1 commits)',
  'src/Eksempel.swift', 'linje 15', ' ligger', '-gammel', '+ny', '+ny2',
  'linje 120', '--- a/tabt', '+++ b/ny', ' slut',
  'docs/min fil.txt', 'new file mode 100644', 'linje 1', '+hej',
];
// a commit id alone (40 and 64 characters), the same id inside a file name, in a sentence, and in a stat line
const HEX40 = head, HEX64 = head + head.slice(0, 24);
const SYN = { diff: SYN_DIFF, quotedDiff: QDIFF, tagDst: 'refs/tags/v1', headDst: 'refs/heads/main', hex40: HEX40, hex64: HEX64, hexName: `x-${HEX40}.png`, hexSentence: `remoten står på ${HEX40}.`,
  hexStat: ` dir/x-${HEX40}.png | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)` };

// ---------- the panel's logic on that answer ----------
let out = null, why = '';
if (answer && !answer.error) {
  const file = join(RUN, 'maalt.json'), bin = join(RUN, 'skubkort-harness');
  writeFileSync(file, JSON.stringify({ refs: answer.refs, stat: answer.stat, diff: answer.diff, syn: SYN }));
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  const hasReadable = /\bvar readableLines\b/.test(readFileSync(join(SRC, 'SkubportLogic.swift'), 'utf8'));
  const built = spawnSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${arch}-apple-macos14.0`, '-module-cache-path', MC,
    ...(hasReadable ? ['-D', 'HAS_READABLE'] : []), '-o', bin, join(SRC, 'I18n.swift'), join(SRC, 'SkubportLogic.swift'), join(ROOT, 'test', 'remote-panel-skubkort-harness.swift')],
    { encoding: 'utf8', timeout: 170_000, maxBuffer: 16 << 20, env: process.env });
  if (built.status !== 0) why = `harnessen kunne ikke oversættes (exit ${built.status}): ${String(built.stderr).split('\n').filter((l) => l.includes('error')).slice(0, 3).join(' | ')}`;
  else {
    const r = spawnSync(bin, ['--maalt', file], { encoding: 'utf8', timeout: 60_000, maxBuffer: 16 << 20, env: process.env });
    try { out = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { why = `harnessen svarede ikke (exit ${r.status}): ${String(r.stderr).slice(0, 300)}`; }
  }
} else why = `measure() svarede med en fejl: ${answer ? answer.error : 'intet svar'}`;

const lines = out && Array.isArray(out.lines) ? out.lines : [], total = out ? out.total : undefined;
const NOW = 'remoten nu (målt med git ls-remote)';

check('SK0 målingen mod et lokalt bare-repo lykkedes: remote-adressen er file:// og ligger under prøvens tmp-mappe',
  !!ref && !answer.error && url.startsWith('file://') && url.slice(7).startsWith(BASE + sep) && existsSync(url.slice(7)),
  `${url}${answer && answer.error ? ' · measure(): ' + answer.error : ''}`);
// Why two commits with different summary lines: pushStatDigest (remote-panel/Sources/SkubportLogic.swift) counts a repeated summary line under
// the same branch once, so two commits with the same line would look like one. With +1 -1 and +2 -1 the net stat («1 fil», +2 -1) is told
// from a stat per commit («2 filer», +3 -2), and `current = String(t.dropLast())` (the branch the digest counts under) is told from its absence
// (then the branch has no numbers of its own, and the line over the files is not nil).
check('SK1 grenlinjen har «2 commits», «1 fil» og «+2 −1 linjer», og linjen over filerne (I alt) er nil',
  lines.length === 1 && ['2 commits', '1 fil', '+2 −1 linjer'].every((x) => lines[0].replace(/^main: /, '').split(' · ').includes(x)) && total === null,
  out ? `grenlinje «${lines.join('» «')}» · linjen over filerne ${total === null ? 'nil' : '«' + total + '»'} · stat ${JSON.stringify(answer.stat)}` : why);
check('SK2 baseWhy er «remoten nu (målt med git ls-remote)», og grenlinjen bærer den',
  !!ref && ref.baseWhy === NOW && lines.length === 1 && lines[0].endsWith(' · ' + NOW),
  out ? `baseWhy «${ref ? ref.baseWhy : ''}» · grenlinje «${lines.join('» «')}»` : (why || `baseWhy «${ref ? ref.baseWhy : ''}»`));

// SK-MENNESKE: the opened diff in a person's form. The real diff of the answer (three file sections: two commits and the net diff) and a small
// synthetic one. The real one has the same first new line in every hunk, so the synthetic one carries the numbers N (15, 120, 1), the removed
// line «-- a/tabt» that git writes as «--- a/tabt» inside a hunk (a header look-alike that must stay: the owner must see every removed line),
// and a new file with its mode line (kept: it says something the owner must know).
const rd = out && Array.isArray(out.readable) ? out.readable : null, rawLines = answer && typeof answer.diff === 'string' ? answer.diff.split('\n') : [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const nFiles = rawLines.filter((l) => l.startsWith('diff --git ')).length;
const wantLinje = rawLines.filter((l) => l.startsWith('@@ ')).map((l) => `linje ${(l.match(/^@@ -\d+(?:,\d+)? \+(\d+)/) || [])[1]}`);
const wantPlusMinus = rawLines.filter((l) => /^[+-]/.test(l) && !/^(--- a\/|\+\+\+ b\/)/.test(l));
check('SK-MENNESKE den åbnede diff er læsbar: ingen git-hovedlinje, én stilinje pr. fil, «linje N» pr. hunk (N = første nye linje), +/- linjerne uændret',
  !!rd && nFiles >= 3 && !rd.some((l) => /^(diff --git |index [0-9a-f]+\.\.[0-9a-f]+|--- a\/|\+\+\+ b\/|@@)/.test(l))
    && rd.filter((l) => l === 'a.txt').length === nFiles && same(rd.filter((l) => /^linje \d+$/.test(l)), wantLinje) && wantLinje.length === nFiles
    && same(rd.filter((l) => /^[+-]/.test(l)), wantPlusMinus) && same(out.synReadable, SYN_WANT),
  out ? (rd ? `${rd.length} linjer af ${rawLines.length} · stilinjer ${rd.filter((l) => l === 'a.txt').length} af ${nFiles} filer · «linje N»: ${rd.filter((l) => /^linje \d+$/.test(l)).join(', ') || 'ingen'} · hovedlinjer tilbage: ${rd.filter((l) => /^(diff --git |index [0-9a-f]+\.\.|--- a\/|\+\+\+ b\/|@@)/.test(l)).length} · syntetisk: ${same(out.synReadable, SYN_WANT) ? 'som ventet' : JSON.stringify(out.synReadable)}`
    : 'readableLines findes ikke i SkubportLogic.swift (harnessen er oversat uden HAS_READABLE)') : why);
// SK-STI1-4: one path line per file header, taken from the card's own readableLines on git's own diff (QDIFF). Every section of this diff opens with
// «new file mode 100644» (the three empty files) or «similarity index 100%» (the rename), so the line before that is the file's path line; the k-th
// path line belongs to the k-th «diff --git» header. A quoted header holds the path as «"a/E" "b/E"» (E = git's escaped form of the path).
const qRaw = QDIFF.split('\n'), qHeads = qRaw.filter((l) => l.startsWith('diff --git '));
const qRd = out && Array.isArray(out.quotedReadable) ? out.quotedReadable : null;
const qPaths = qRd ? qRd.filter((l, i) => i + 1 < qRd.length && /^(new file mode 100644|similarity index 100%)$/.test(qRd[i + 1])) : [];
const qLine = (needle) => { const k = qHeads.findIndex((h) => h.includes(needle)); return k >= 0 && qPaths.length === qHeads.length ? { head: qHeads[k], shown: qPaths[k] } : null; };
const qWhole = (needle, realPath) => {   // the whole quoted path: the real path, or git's escaped form E of it, in one piece
  const x = qLine(needle), m = x && /^diff --git "a\/(.*)" "b\/(.*)"$/.exec(x.head);
  return !!x && !!m && m[1] === m[2] && (x.shown === realPath || x.shown.includes(m[1]));
};
const qShow = (needle) => { const x = qLine(needle); return out ? (x ? `header «${x.head}» -> vist «${x.shown}»` : `ingen stilinje til headeren (${qPaths.length} stilinjer af ${qHeads.length} filer)`) : why; };
check('SK-STI1 en tom ny fil med citeret sti, der indeholder « b/» og et æ («min mappe b/æble.txt»), vises hel: intet stykke af stien mangler',
  qWhole('min mappe b/', 'min mappe b/æble.txt'), qShow('min mappe b/'));
check('SK-STI2 en citeret sti uden « b/» (kun et æ: «æble.txt») vises hel',
  qWhole('"a/\\303\\246ble.txt"', 'æble.txt'), qShow('"a/\\303\\246ble.txt"'));
check('SK-STI3 en almindelig sti uden citat og med mellemrum («min fil.txt») vises som før: præcis den sti',
  !!qLine('a/min fil.txt') && qLine('a/min fil.txt').shown === 'min fil.txt', qShow('a/min fil.txt'));
check('SK-STI4 en omdøbning uden citat og med mellemrum vises som før: det nye navn («nyt navn.txt»)',
  !!qLine('gammel navn.txt') && qLine('gammel navn.txt').shown === 'nyt navn.txt', qShow('gammel navn.txt'));
const headWord = (l) => String(l).split(' · ')[0];
check('SK-TAG grenlinjen siger «gren main» for refs/heads/main og «tag v1» for refs/tags/v1',
  !!out && headWord(out.headLine) === 'gren main' && headWord(out.tagLine) === 'tag v1' && lines.length === 1 && headWord(lines[0]) === 'gren main',
  out ? `refs/heads/main: «${headWord(out.headLine)}» · refs/tags/v1: «${headWord(out.tagLine)}» · grenlinjen af målingen: «${headWord(lines[0])}»` : why);
check('SK-HEX et id på 40 og 64 tegn, der står alene, forkortes til 8; «x-<40 hex>.png» står uforkortet, også i en stat-linje og med punktum efter et alene-stående id',
  !!out && out.hex40 === HEX40.slice(0, 8) && out.hex64 === HEX64.slice(0, 8) && out.hexName === SYN.hexName && out.hexSentence === `remoten står på ${HEX40.slice(0, 8)}.`
    && out.hexStat === `dir/x-${HEX40}.png | 2 +-`,
  out ? `alene 40: «${out.hex40}» · alene 64: «${out.hex64}» · filnavn: «${out.hexName === SYN.hexName ? 'uforkortet' : out.hexName}» · sætning: «${out.hexSentence}» · stat-linje: «${out.hexStat}»` : why);

console.log(`\n${checks - fails.length}/${checks} OK - ${fails.length} DUMP`);
// The folder this test made itself (no CMCP_SKUBKORT_TMP) is removed again when no line is DUMP; a folder given by CMCP_SKUBKORT_TMP is never touched.
if (OWN && fails.length === 0 && BASE.startsWith(SYSTMP) && basename(BASE).startsWith('cmcp-skubkort-')) rmSync(BASE, { recursive: true, force: true });
process.exit(fails.length ? 1 : 0);
