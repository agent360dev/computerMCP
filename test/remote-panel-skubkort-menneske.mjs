// D24a - skub-kortet kan læses af et menneske (PANEL24 SENERE, SK-MENNESKE / SK-TAG / SK-HEX).
// What a person sees on the Skubport card: (1) the opened diff in a person's form, not git's header lines; (2) the branch line says whether the
// ref is a branch or a tag; (3) a commit id inside a file name is not shortened. This test asks the REAL measure() (mcp-server/remote/skubport.js)
// about a small local bare repository, and shows what the panel's own logic (remote-panel/Sources/SkubportLogic.swift, with I18n.swift) makes of
// that answer. It opens no window, starts no panel, sends nothing, and touches nothing outside its own work folder.
//   SK0           the remote is a local file:// address under the work folder, and measure() answered without an error
//   SK-MENNESKE   the opened diff in a person's form (PushRequest.readableLines, made from the real diff of that answer): no git header line
//                 («diff --git», «index», «--- a/», «+++ b/»), one line with the path per file, «linje N» for every «@@ -a,b +c,d @@» (N = c),
//                 the +/- lines as they were - and the same on a small synthetic diff whose first new lines differ and whose removed line
//                 «-- a/…» (git shows it as «--- a/…») must stay, and whose new file keeps its «new file mode» line
//   SK-TAG        the branch line says «gren main» for refs/heads/main and «tag v1» for refs/tags/v1 (pushRefLine, PushRef.shownDst)
//   SK-HEX        pushShortIds shortens a commit id that stands alone (40 and 64 characters, also with a full stop after it) and leaves
//                 «x-<40 hex>.png» alone, also in a stat line
//
// WHAT THE BUILDER MUST MAKE (named exactly - the test looks for them):
//   remote-panel/Sources/SkubportLogic.swift   `var readableLines: [String]` on PushRequest (the diff lines of `lines` without git's header
//                                              lines; a computed var, written exactly «var readableLines: [String]»), `var shownDst: String` on
//                                              PushRef, and pushShortIds/pushRefLine changed as BRIEF.md says
//   remote-panel/Sources/I18n.swift            the English words for «gren {}», «tag {}» and «linje {}» in panelEnglish
// Without `var readableLines: [String]` in SkubportLogic.swift the harness is compiled without -D HAS_READABLE, so it still builds and runs:
// SK-MENNESKE then says DUMP (the diff is still in git's form) and SK-TAG and SK-HEX say DUMP on the behaviour they measure. That is the red.
//
// Exit codes: 0 = every line OK, 1 = a line is DUMP (the thing a person should see is missing), 2 = the test could not run (no swiftc, git or
// measure() failed, the harness does not compile against the unchanged sources) - never red for a missing path or package.
// Run: node test/remote-panel-skubkort-menneske.mjs   (CMCP_PANEL_SOURCES = another Sources folder, else remote-panel/Sources)
// Own folder: fs.mkdtempSync(os.tmpdir() + '/cmcp-skubmenneske-'), removed again at the end whatever the verdict. HOME, CMCP_REMOTE_DIR, TMPDIR,
// the Swift module cache, the repository and the harness all lie inside it; git reads no user and no system configuration. Nothing is written
// to /tmp, ~/.local/state/computer-mcp or any app folder; no port, no keychain, no TCC dialog, no build or deploy script is touched.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
const SYSTMP = os.tmpdir(); // read before TMPDIR is pointed into the work folder below
const PREFIX = 'cmcp-skubmenneske-';
const BASE = mkdtempSync(join(SYSTMP, PREFIX));
const cleanup = () => { if (BASE.startsWith(SYSTMP) && basename(BASE).startsWith(PREFIX)) rmSync(BASE, { recursive: true, force: true }); };

// The harness, in the test's own folder (so the test is one file). It reads the answer of measure() from a JSON file, builds the PushRequest
// straight from it and prints one JSON line. Compiled together with I18n.swift and SkubportLogic.swift from the panel's own sources.
const HARNESS = String.raw`import Foundation

// D24a (PANEL24 SENERE, SK-MENNESKE / SK-TAG / SK-HEX): what the panel's own logic makes of ONE real answer of the measuring code. The test (remote-panel-skubkort-menneske.mjs)
// runs the real measure() against a small local repository and writes its answer (refs, stat, diff) to a file; this harness reads that
// file, builds the PushRequest straight from it (the memberwise init - no request file, no signature, no decision, no network) and prints
// one JSON line: the branch line of every ref (pushRefLine) and the line over the files (pushTotalLine, null when it is nil), the diff in a
// person's form (readableLines, null when the source has none: it is then compiled without HAS_READABLE), and what the pure functions make
// of the data the test gives in "syn": a branch line for a branch and for a tag, pushShortIds on commit ids, in a file name and in a stat line.
// It is compiled together with the panel's own push-card logic (and I18n.swift) from the panel's own sources, so a change to that logic
// changes the output. No window is opened and no panel is started.
//   --maalt <file>   the answer of measure(): {"refs": [...], "stat": "...", "diff": "...", "syn": {...}}

@main struct SkubkortHarness {
    static func main() {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "--maalt"), i + 1 < args.count,
              let data = FileManager.default.contents(atPath: args[i + 1]),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let raw = obj["refs"] as? [[String: Any]] else {
            FileHandle.standardError.write(Data("STOP: --maalt <fil med målingens svar> mangler eller kan ikke læses\n".utf8))
            exit(2)
        }
        let stat = obj["stat"] as? String ?? "", diff = obj["diff"] as? String ?? ""
        let refs = raw.map { r in
            PushRef(src: r["src"] as? String ?? "", dst: r["dst"] as? String ?? "", srcSha: r["srcSha"] as? String,
                    remoteSha: r["remoteSha"] as? String, baseWhy: r["baseWhy"] as? String ?? "",
                    del: r["del"] as? Bool ?? false, force: r["force"] as? Bool ?? false, commits: r["commits"] as? Int ?? 0)
        }
        func request(_ diff: String) -> PushRequest {
            PushRequest(id: "p_0123456789abcdef", repo: "eksempel/skubkort", refs: refs, stat: stat, diff: diff, cwd: "~/eksempel",
                        binaries: [], createdAt: 1_800_000_000_000, expiresAt: 1_800_000_900_000,
                        digest: String(repeating: "0", count: 64), lines: diff.components(separatedBy: "\n"))
        }
        let syn = obj["syn"] as? [String: Any] ?? [:]
        func word(_ k: String) -> String { syn[k] as? String ?? "" }
        func refLine(_ dst: String) -> String {
            let r = PushRef(src: "", dst: dst, srcSha: nil, remoteSha: nil, baseWhy: "", del: false, force: false, commits: 1)
            return pushRefLine(r, digest: pushStatDigest("", branches: [r.shortDst]))
        }
        let real = request(diff)
        let digest = pushStatDigest(real.stat, branches: refs.map(\.shortDst))
        let total: Any = pushTotalLine(real, digest: digest).map { $0 as Any } ?? NSNull()
        #if HAS_READABLE
        let readable: Any = real.readableLines, synReadable: Any = request(word("diff")).readableLines
        #else
        let readable: Any = NSNull(), synReadable: Any = NSNull()
        #endif
        let out: [String: Any] = ["lines": refs.map { pushRefLine($0, digest: digest) }, "total": total, "readable": readable, "synReadable": synReadable,
                                  "headLine": refLine(word("headDst")), "tagLine": refLine(word("tagDst")),
                                  "hex40": pushShortIds(word("hex40")), "hex64": pushShortIds(word("hex64")), "hexName": pushShortIds(word("hexName")),
                                  "hexSentence": pushShortIds(word("hexSentence")), "hexStat": pushStatDigest(word("hexStat"), branches: []).files.first ?? ""]
        let json = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        print(String(data: json, encoding: .utf8)!)
    }
}`;

class Setup extends Error {}
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 900) : ''}`); if (!c) fails.push(l); return c; };

async function main() {
  const RUN = join(BASE, 'k');
  const HOME = join(RUN, 'home'), REMOTE = join(RUN, 'remote'), TMP = join(RUN, 'tmp'), REPO = join(RUN, 'repo'), BARE = join(RUN, 'bare.git'), MC = join(RUN, 'mc');
  for (const d of [HOME, REMOTE, TMP, REPO, MC]) mkdirSync(d, { recursive: true });
  // all of it before the measuring code is loaded
  Object.assign(process.env, { CMCP_LANGUAGE: 'da', HOME, CFFIXED_USER_HOME: HOME, CMCP_REMOTE_DIR: REMOTE, TMPDIR: TMP, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
  if (!existsSync('/usr/bin/xcrun')) throw new Setup('/usr/bin/xcrun findes ikke - swiftc kan ikke køres her');
  for (const f of ['I18n.swift', 'SkubportLogic.swift']) if (!existsSync(join(SRC, f))) throw new Setup(`${join(SRC, f)} findes ikke`);

  // ---------- the repository: three commits on one file, the bare clone on the first ----------
  const g = (...a) => execFileSync('git', ['-C', REPO, ...a], { encoding: 'utf8', env: process.env }).trim();
  try {
    g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@t'); g('config', 'commit.gpgsign', 'false');
    writeFileSync(join(REPO, 'a.txt'), 'one\n'); g('add', '.'); g('commit', '-qm', 'first');
    execFileSync('git', ['clone', '-q', '--bare', REPO, BARE], { env: process.env, stdio: 'pipe' });
    // two commits past the bare repo's branch, each with its own change of a.txt, so the real diff has three file sections (two commits and the net diff)
    writeFileSync(join(REPO, 'a.txt'), 'two\n'); g('add', '.'); g('commit', '-qm', 'second');
    writeFileSync(join(REPO, 'a.txt'), 'three\nfour\n'); g('add', '.'); g('commit', '-qm', 'third');
  } catch (e) { throw new Setup(`git kunne ikke bygge prøvens repo: ${String(e.message).split('\n')[0]}`); }
  const head = g('rev-parse', 'HEAD');

  // ---------- the real measuring code, one call ----------
  const { measure } = await import(pathToFileURL(join(ROOT, 'mcp-server', 'remote', 'skubport.js')).href);
  const url = 'file://' + BARE;
  const cwd0 = process.cwd();
  let answer;
  process.chdir(REPO);
  try { answer = measure(url, [{ src: head, srcSha: head, dst: 'refs/heads/main', del: false, force: false }]); } finally { process.chdir(cwd0); }
  if (!answer || answer.error || !answer.refs || !answer.refs[0]) throw new Setup(`measure() svarede ikke: ${answer ? answer.error : 'intet svar'}`);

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
  const SYN = { diff: SYN_DIFF, tagDst: 'refs/tags/v1', headDst: 'refs/heads/main', hex40: HEX40, hex64: HEX64, hexName: `x-${HEX40}.png`, hexSentence: `remoten står på ${HEX40}.`,
    hexStat: ` dir/x-${HEX40}.png | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)` };

  // ---------- the panel's logic on that answer ----------
  let out = null, why = '';
  const file = join(RUN, 'maalt.json'), bin = join(RUN, 'skubkort-menneske-harness'), harnessFile = join(RUN, 'skubkort-menneske-harness.swift');
  writeFileSync(file, JSON.stringify({ refs: answer.refs, stat: answer.stat, diff: answer.diff, syn: SYN }));
  writeFileSync(harnessFile, HARNESS);
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  const hasReadable = /\bvar readableLines\s*:\s*\[String\]/.test(readFileSync(join(SRC, 'SkubportLogic.swift'), 'utf8'));
  const built = spawnSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${arch}-apple-macos14.0`, '-module-cache-path', MC,
    ...(hasReadable ? ['-D', 'HAS_READABLE'] : []), '-o', bin, join(SRC, 'I18n.swift'), join(SRC, 'SkubportLogic.swift'), harnessFile],
    { encoding: 'utf8', timeout: 170_000, maxBuffer: 16 << 20, env: process.env });
  if (built.status !== 0) why = `harnessen kunne ikke oversættes (exit ${built.status}): ${String(built.stderr).split('\n').filter((l) => l.includes('error')).slice(0, 3).join(' | ')}`;
  else {
    const r = spawnSync(bin, ['--maalt', file], { encoding: 'utf8', timeout: 60_000, maxBuffer: 16 << 20, env: process.env });
    try { out = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { why = `harnessen svarede ikke (exit ${r.status}): ${String(r.stderr).slice(0, 300)}`; }
  }
  // The harness does not need anything from the builder when readableLines is missing (it is then built without HAS_READABLE). If it still
  // does not build or answer in that form, the test is broken, not the card: exit 2. With readableLines present, a build error IS the red.
  if (!out && !hasReadable) throw new Setup(why);

  const lines = out && Array.isArray(out.lines) ? out.lines : [];
  check('SK0 målingen mod et lokalt bare-repo lykkedes: remote-adressen er file:// og ligger under prøvens egen mappe',
    url.startsWith('file://') && url.slice(7).startsWith(BASE + sep) && existsSync(url.slice(7)), `${url} · ${answer.refs.length} ref`);

  // SK-MENNESKE: the opened diff in a person's form. The real diff of the answer (three file sections: two commits and the net diff) and a small
  // synthetic one. The real one has the same first new line in every hunk, so the synthetic one carries the numbers N (15, 120, 1), the removed
  // line «-- a/tabt» that git writes as «--- a/tabt» inside a hunk (a header look-alike that must stay: the owner must see every removed line),
  // and a new file with its mode line (kept: it says something the owner must know).
  const rd = out && Array.isArray(out.readable) ? out.readable : null, rawLines = typeof answer.diff === 'string' ? answer.diff.split('\n') : [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const nFiles = rawLines.filter((l) => l.startsWith('diff --git ')).length;
  const wantLinje = rawLines.filter((l) => l.startsWith('@@ ')).map((l) => `linje ${(l.match(/^@@ -\d+(?:,\d+)? \+(\d+)/) || [])[1]}`);
  const wantPlusMinus = rawLines.filter((l) => /^[+-]/.test(l) && !/^(--- a\/|\+\+\+ b\/)/.test(l));
  check('SK-MENNESKE den åbnede diff er læsbar: ingen git-hovedlinje, én stilinje pr. fil, «linje N» pr. hunk (N = første nye linje), +/- linjerne uændret',
    !!rd && nFiles >= 3 && !rd.some((l) => /^(diff --git |index [0-9a-f]+\.\.[0-9a-f]+|--- a\/|\+\+\+ b\/|@@)/.test(l))
      && rd.filter((l) => l === 'a.txt').length === nFiles && same(rd.filter((l) => /^linje \d+$/.test(l)), wantLinje) && wantLinje.length === nFiles
      && same(rd.filter((l) => /^[+-]/.test(l)), wantPlusMinus) && same(out.synReadable, SYN_WANT),
    out ? (rd ? `${rd.length} linjer af ${rawLines.length} · stilinjer ${rd.filter((l) => l === 'a.txt').length} af ${nFiles} filer · «linje N»: ${rd.filter((l) => /^linje \d+$/.test(l)).join(', ') || 'ingen'} · hovedlinjer tilbage: ${rd.filter((l) => /^(diff --git |index [0-9a-f]+\.\.|--- a\/|\+\+\+ b\/|@@)/.test(l)).length} · syntetisk: ${same(out.synReadable, SYN_WANT) ? 'som ventet' : JSON.stringify(out.synReadable)}`
      : 'readableLines findes ikke i SkubportLogic.swift (harnessen er oversat uden HAS_READABLE) - den åbnede diff står stadig i git-form') : why);
  const headWord = (l) => String(l).split(' · ')[0];
  check('SK-TAG grenlinjen siger «gren main» for refs/heads/main og «tag v1» for refs/tags/v1',
    !!out && headWord(out.headLine) === 'gren main' && headWord(out.tagLine) === 'tag v1' && lines.length === 1 && headWord(lines[0]) === 'gren main',
    out ? `refs/heads/main: «${headWord(out.headLine)}» · refs/tags/v1: «${headWord(out.tagLine)}» · grenlinjen af målingen: «${headWord(lines[0])}»` : why);
  check('SK-HEX et id på 40 og 64 tegn, der står alene, forkortes til 8; «x-<40 hex>.png» står uforkortet, også i en stat-linje og med punktum efter et alene-stående id',
    !!out && out.hex40 === HEX40.slice(0, 8) && out.hex64 === HEX64.slice(0, 8) && out.hexName === SYN.hexName && out.hexSentence === `remoten står på ${HEX40.slice(0, 8)}.`
      && out.hexStat === `dir/x-${HEX40}.png | 2 +-`,
    out ? `alene 40: «${out.hex40}» · alene 64: «${out.hex64}» · filnavn: «${out.hexName === SYN.hexName ? 'uforkortet' : out.hexName}» · sætning: «${out.hexSentence}» · stat-linje: «${out.hexStat}»` : why);

  console.log(`\n${checks - fails.length}/${checks} OK - ${fails.length} DUMP`);
  return fails.length ? 1 : 0;
}

let code = 2;
try { code = await main(); } catch (e) { console.error(`STOP: prøven kunne ikke køre - ${e instanceof Setup ? e.message : e && e.stack ? e.stack : e}`); code = 2; } finally { cleanup(); }
process.exit(code);
