// A5 (the optimisation plan 21/12-2026, part D15): the welcome sheet. The owner, 21/12 11.22: «Det ville også være nice hvis de så vores launch
// video lige når de downloaded den så de kan se alt de kan bruge den til.» At the first start the panel shows the launch film - inside the
// app, nothing fetched - and four cards, with «Kom i gang», «Se flere eksempler» and «Spring over»; the sheet is opened again from «Mere».
// This test measures only what part D15 delivers (the expectations below are written by hand, not derived from the code):
//   V0  the files and names are there (VelkomstLogic.swift, Velkomst.swift, and the names the logic and the view are built from)
//   V1  the four cards and the headline - the exact Danish words and the exact English words, every card with its own icon
//   V2  the three buttons: «Kom i gang», «Se flere eksempler», «Spring over» in that order, only the first one is the main button
//   V3  what each button does: «Kom i gang» closes and goes to «Forbindelser», «Se flere eksempler» opens the project's site and the sheet
//       stays, «Spring over» closes and goes nowhere
//   V4  the first start only: no flag file = shown; the flag written by what closes the sheet = not shown again; never in a picture of
//       one page; the state folder is made owner-only; a flag that cannot be written is told (the sheet then comes again, never lost)
//   V5  the film is a file inside the app (Resources/welcome-film.mp4): found when it is there, nil when it is not (the sheet then
//       shows the cards without it - the part works without the film)
//   V6  the panel's pages are as they were («Mere» still starts with «Tilladelser», twelve actions) and the sheet is opened again from
//       «Mere» (App.swift: the sheet, the row - under case "Recent activity", or under case "Tilladelser" once A2 (D12) has moved
//       «Recent activity» to «Fejl og advarsler»), with no new page and no new action
//   V7  English for every text the sheet asks for: none missing, the same number of `{}`, no Danish letters in the English
//   V8  nothing is fetched: no YouTube, no URLSession, no http(s) film; the film is played by AVKit from a file; build.sh copies the
//       launch film into the app (docs/hero-10.mp4 -> Contents/Resources/welcome-film.mp4) and the file is in the checkout; without
//       the file the build stops, unless CMCP_PANEL_UDEN_FILM=1; and WelcomeFilm, compiled with build.sh's own swiftc line, really
//       makes the player (in a window that is never shown) instead of aborting the panel
//   V9  the whole panel typechecks with the sheet (the view code, the hooks in App.swift) - no window is opened
// Run: node --no-warnings test/remote-panel-velkomst.mjs   Exit 0 = all passed - 1 = RØD (what part D15 delivers is missing or wrong) - 2 = setup error.
// VelkomstLogic.swift, NavigationLogic.swift and I18n.swift are compiled with a harness this test writes into its own work folder.
// CMCP_PANEL_SOURCES points a mutation run at a copy of remote-panel/Sources, CMCP_PANEL_BUILD at a copy of remote-panel/build.sh.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
// a crash anywhere is a setup error, and the work folder goes with it (the exit handler below)
process.on('uncaughtException', (e) => { console.error(`setup error: ${e && e.message}`); process.exit(2); });
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'remote-panel-velkomst-')));
process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 700) : ''}`); if (!c) fails.push(l); };
const J = JSON.stringify;
const read = (p) => readFileSync(p, 'utf8');
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x86_64';

// ---------- V0: the files and the names ----------
const LOGIC = join(SRC, 'VelkomstLogic.swift'), VIEW = join(SRC, 'Velkomst.swift'), NAVF = join(SRC, 'NavigationLogic.swift'), I18N = join(SRC, 'I18n.swift'), APP = join(SRC, 'App.swift');
const red = (what) => { console.log(`RØD: ${what} findes ikke`); process.exit(1); };
for (const f of [LOGIC, VIEW]) if (!existsSync(f)) red(`remote-panel/Sources/${f.split('/').pop()}`);
for (const f of [NAVF, I18N, APP]) if (!existsSync(f)) { console.error(`setup error: ${f} is not in the checkout`); process.exit(2); }
const logicSrc = read(LOGIC), viewSrc = read(VIEW), navSrc = read(NAVF), i18nSrc = read(I18N), appSrc = read(APP);
const NEED_LOGIC = ['welcomeHeadline', 'welcomeCards', 'welcomeButtons', 'welcomeOutcome', 'welcomeShowAtStart', 'welcomeSeen', 'welcomeMarkSeen', 'welcomeFlagURL', 'welcomeFilmURL', 'WelcomeAction', 'WelcomeCard', 'WelcomeButton', 'WelcomeOutcome'];
for (const n of NEED_LOGIC) if (!new RegExp(`\\b${n}\\b`).test(logicSrc)) red(`remote-panel/Sources/VelkomstLogic.swift: ${n}`);
for (const n of ['WelcomeStore', 'WelcomeView', 'WelcomeFilm', 'WelcomeReopenRow']) if (!new RegExp(`\\b(struct|class) ${n}\\b`).test(viewSrc)) red(`remote-panel/Sources/Velkomst.swift: ${n}`);
for (const n of ['welcomeGuidePage', 'welcomeReopenPage']) if (!new RegExp(`\\blet ${n}\\b`).test(navSrc)) red(`remote-panel/Sources/NavigationLogic.swift: ${n}`);
check('V0 VelkomstLogic.swift, Velkomst.swift and the names the sheet is built from are there', true);

// ---------- the harness: written into the work folder, compiled with the logic only (no window) ----------
const HARNESS = `import Foundation

// Written by test/remote-panel-velkomst.mjs. Prints ONE JSON object: what the sheet's logic answers.
@main
struct VelkomstHarness {
    static func main() {
        guard CommandLine.arguments.count > 1 else { exit(3) }
        let base = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let fm = FileManager.default
        var out: [String: Any] = [:]
        out["headline"] = welcomeHeadline()
        out["cards"] = welcomeCards().map { ["title": $0.title, "line": $0.line, "icon": $0.icon] }
        out["buttons"] = welcomeButtons().map { ["action": "\\($0.action)", "title": $0.title, "primary": $0.primary] as [String: Any] }
        out["allActions"] = WelcomeAction.allCases.map { "\\($0)" }
        var oc: [String: Any] = [:]
        var opens: [String: Bool] = [:]
        for a in WelcomeAction.allCases {
            let o = welcomeOutcome(a)
            oc["\\(a)"] = ["closes": o.closes, "page": o.page?.rawValue ?? NSNull(), "url": o.openURL ?? NSNull()] as [String: Any]
${logicSrc.includes('opensGuide') ? '            opens["\\(a)"] = o.opensGuide\n' : ''}        }
        out["outcomes"] = oc
        out["opensGuide"] = opens
        out["show"] = ["fresh": welcomeShowAtStart(seen: false, pictureMode: false), "seen": welcomeShowAtStart(seen: true, pictureMode: false),
                       "picture": welcomeShowAtStart(seen: false, pictureMode: true), "seenPicture": welcomeShowAtStart(seen: true, pictureMode: true)]
        // the flag, in a state folder that is not there yet
        let dir = base.appendingPathComponent("remote", isDirectory: true)
        let before = welcomeSeen(in: dir)
        let wrote = welcomeMarkSeen(in: dir, now: Date(timeIntervalSince1970: 0))
        let after = welcomeSeen(in: dir)
        let content = (try? Data(contentsOf: welcomeFlagURL(in: dir))).flatMap { String(data: $0, encoding: .utf8) } ?? ""
        let perms = ((try? fm.attributesOfItem(atPath: dir.path))?[.posixPermissions] as? NSNumber)?.intValue ?? -1
        let wroteAgain = welcomeMarkSeen(in: dir)
        let other = base.appendingPathComponent("other", isDirectory: true)
        // a flag that cannot be written: the state folder's place is a file
        let blocker = base.appendingPathComponent("blocker")
        fm.createFile(atPath: blocker.path, contents: Data("x".utf8))
        let blocked = welcomeMarkSeen(in: blocker.appendingPathComponent("sub", isDirectory: true))
        out["flag"] = ["before": before, "wrote": wrote, "after": after, "content": content, "perms": perms, "wroteAgain": wroteAgain,
                       "otherSeen": welcomeSeen(in: other), "blocked": blocked, "name": welcomeFlagURL(in: dir).lastPathComponent] as [String: Any]
        // the film inside the app
        let res = base.appendingPathComponent("Resources", isDirectory: true)
        try? fm.createDirectory(at: res, withIntermediateDirectories: true)
        let noFilm = welcomeFilmURL(resourcesDir: res)
        let noDir = welcomeFilmURL(resourcesDir: nil)
        fm.createFile(atPath: res.appendingPathComponent("welcome-film.mp4").path, contents: Data("film".utf8))
        let there = welcomeFilmURL(resourcesDir: res)
        out["film"] = ["none": noFilm?.path ?? NSNull(), "noDir": noDir?.path ?? NSNull(), "there": there?.path ?? NSNull(),
                       "fileName": welcomeFilmFileName] as [String: Any]
        // the panel's pages, as they were
        out["pages"] = ["guide": welcomeGuidePage.rawValue, "reopen": welcomeReopenPage.rawValue, "mere": PanelPage.mere.sections,
                        "forbindelser": PanelPage.forbindelser.rawValue, "actions": PanelAction.allCases.count, "pages": PanelPage.allCases.count] as [String: Any]
        out["examplesURL"] = welcomeExamplesURL
        out["missing"] = panelMissingEnglish()
        print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), encoding: .utf8)!)
    }
}
`;
const HSRC = join(BASE, 'velkomst-harness.swift'), H = join(BASE, 'velkomst-harness');
writeFileSync(HSRC, HARNESS);
const swiftArgs = (extra) => ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${ARCH}-apple-macos14.0`, '-module-cache-path', join(BASE, 'swift-cache'), ...extra];
if (!existsSync('/usr/bin/xcrun')) { console.error('setup error: /usr/bin/xcrun is not there'); process.exit(2); }
try {
  execFileSync('/usr/bin/xcrun', swiftArgs(['-o', H, LOGIC, NAVF, I18N, HSRC]), { stdio: ['ignore', 'ignore', 'pipe'], timeout: 600_000 });
} catch (e) {
  // the harness is this test's own and compiled before; an error here is in what the part delivers (VelkomstLogic.swift, NavigationLogic.swift, I18n.swift)
  console.log('RØD: the sheet\'s logic does not compile (VelkomstLogic.swift, NavigationLogic.swift, I18n.swift)');
  console.log(String((e && e.stderr) || (e && e.message) || '').split('\n').slice(0, 20).join('\n'));
  process.exit(1);
}
let n = 0;
const run = (lang) => { const d = join(BASE, `state-${lang}-${n++}`); mkdirSync(d);
  return JSON.parse(execFileSync(H, [d], { encoding: 'utf8', env: { ...process.env, CMCP_LANGUAGE: lang }, timeout: 60_000 }).trim().split('\n').pop()); };
const DA = run('da'), EN = run('en');

// ---------- V1: the headline and the four cards ----------
check('V1 Danish headline', DA.headline === 'Det kan du bruge Computer MCP til', DA.headline);
check('V1 English headline', EN.headline === 'What you can use Computer MCP for', EN.headline);
const CARDS_DA = [['Lad den køre', 'mens du arbejder videre'], ['Apps uden API', 'den bruger dem som dig'], ['Ti agenter', 'på én gang, med en log'], ['Fra ChatGPT', 'på chatgpt.com, via Remote']];
const CARDS_EN = [['Let it run', 'while you keep working'], ['Apps without an API', 'it uses them like you do'], ['Ten agents', 'at once, with a log'], ['From ChatGPT', 'on chatgpt.com, through Remote']];
const pairs = (c) => c.map(x => [x.title, x.line]);
check('V1 four cards, the exact Danish words', J(pairs(DA.cards)) === J(CARDS_DA), J(pairs(DA.cards)));
check('V1 four cards, the exact English words', J(pairs(EN.cards)) === J(CARDS_EN), J(pairs(EN.cards)));
const icons = DA.cards.map(c => c.icon);
check('V1 every card has its own icon (a system symbol name), the same in both languages', icons.every(i => /^[a-z0-9.]+$/.test(i)) && new Set(icons).size === 4 && J(icons) === J(EN.cards.map(c => c.icon)), J(icons));

// ---------- V2: the buttons ----------
const BTN_DA = ['Kom i gang', 'Se flere eksempler', 'Spring over'], BTN_EN = ['Get started', 'See more examples', 'Skip'];
check('V2 three buttons in the plan\'s order: start, examples, skip - the Danish words', J(DA.buttons.map(b => [b.action, b.title])) === J([['start', BTN_DA[0]], ['examples', BTN_DA[1]], ['skip', BTN_DA[2]]]), J(DA.buttons));
check('V2 ...the English words', J(EN.buttons.map(b => b.title)) === J(BTN_EN), J(EN.buttons));
check('V2 ...only «Kom i gang» is the main button', J(DA.buttons.map(b => b.primary)) === J([true, false, false]), J(DA.buttons.map(b => b.primary)));
check('V2 ...no other action exists than the three', J(DA.allActions) === J(['start', 'examples', 'skip']), J(DA.allActions));

// ---------- V3: what each button does ----------
const OC = DA.outcomes;
check('V3 «Kom i gang» closes the sheet and goes to «Forbindelser» (the page with the connection guide), opens nothing', J(OC.start) === J({ closes: true, page: 'forbindelser', url: null }), J(OC.start));
check('V3 «Se flere eksempler» opens the project\'s site in the browser and the sheet stays', OC.examples.closes === false && OC.examples.page === null && /^https:\/\/computermcp\.dev\/?/.test(OC.examples.url || ''), J(OC.examples));
check('V3 «Spring over» closes the sheet and goes nowhere', J(OC.skip) === J({ closes: true, page: null, url: null }), J(OC.skip));
check('V3 the language does not change what a button does', J(EN.outcomes) === J(OC));

// ---------- V4: the first start only ----------
check('V4 shown at the first start (no flag), not once seen, never in a picture of one page',
  DA.show.fresh === true && DA.show.seen === false && DA.show.picture === false && DA.show.seenPicture === false, J(DA.show));
const F = DA.flag;
check('V4 no flag in a new state folder, the flag is written (true), and then it is seen', F.before === false && F.wrote === true && F.after === true && F.otherSeen === false, J(F));
check('V4 the flag is a dated line in a file named «welcome-seen»', F.name === 'welcome-seen' && /^1970-01-01T00:00:00Z\n$/.test(F.content), J([F.name, F.content]));
check('V4 the state folder is made owner-only (0700)', F.perms === 0o700, `${(F.perms >>> 0).toString(8)}`);
check('V4 writing the flag again changes nothing (true again)', F.wroteAgain === true, J(F));
check('V4 a flag that cannot be written is told (false) - the sheet then comes again at the next start, it is never lost', F.blocked === false, J(F));

// ---------- V5: the film is a file inside the app ----------
const FI = DA.film;
check('V5 the film is «welcome-film.mp4» in the app\'s Resources', FI.fileName === 'welcome-film.mp4' && FI.there && FI.there.endsWith('/Resources/welcome-film.mp4'), J(FI));
check('V5 no film in the app (or no Resources folder) = nil: the sheet works without it', FI.none === null && FI.noDir === null, J(FI));

// ---------- V6: the panel's pages as they were, and the sheet is opened again from «Mere» ----------
const PG = DA.pages;
check('V6 «Kom i gang» leads to the page «Forbindelser», the sheet is opened again from «Mere»', PG.guide === 'forbindelser' && PG.forbindelser === 'forbindelser' && PG.reopen === 'mere', J(PG));
// A2 (D12) moves the section «Recent activity» from «Mere» to «Fejl og advarsler»: «Mere» then holds «Tilladelser» alone. So «Mere» must START with
// «Tilladelser», and the row may stand under case "Recent activity" (before A2) or case "Tilladelser" (after A2) - but it must stand under one of them.
check('V6 «Mere» starts with «Tilladelser», twelve actions - no new page, no new action', Array.isArray(PG.mere) && PG.mere[0] === 'Tilladelser' && PG.actions === 12, J(PG));
const reopenUnder = (src) => ['Recent activity', 'Tilladelser'].some(name =>
  [...src.matchAll(new RegExp(`case "${name}":([\\s\\S]*?)(?=\\n\\s*(?:case "|default:)|$)`, 'g'))].some(m => /WelcomeReopenRow\(\)/.test(m[1])));
check('V6 App.swift shows the sheet from the store and has the row under «Mere» (case "Recent activity", or case "Tilladelser" after A2)',
  /\.sheet\(isPresented: \$welcome\.show[\s\S]{0,160}WelcomeView\(\)/.test(appSrc) && reopenUnder(appSrc) && /WelcomeStore\.shared/.test(appSrc));
const PLANT = (cases) => `switch name {\n${cases}\n        default: EmptyView()\n        }`;
check('V6 calibration: the row scan takes the row under either case and is red when the row is missing or stands under another case',
  reopenUnder(PLANT('case "Tilladelser": Section(L("Tilladelser")) { PermissionsView() }\n            Section { WelcomeReopenRow() }')) === true
  && reopenUnder(PLANT('case "Tilladelser": Section(L("Tilladelser")) { PermissionsView() }\ncase "Recent activity":\n            Section { DisclosureGroup { rows } }\n            Section { WelcomeReopenRow() }')) === true
  && reopenUnder(PLANT('case "Tilladelser": Section(L("Tilladelser")) { PermissionsView() }\ncase "Recent activity":\n            Section { DisclosureGroup { rows } }')) === false
  && reopenUnder(PLANT('case "Connected clients": Section { WelcomeReopenRow() }\ncase "Tilladelser": Section(L("Tilladelser")) { PermissionsView() }')) === false);
check('V6 the row\'s button opens the sheet again and the sheet writes the flag when it goes (a button or Esc)',
  /func reopen\(\)\s*\{\s*show = true\s*\}/.test(viewSrc) && /func dismissed\(\)\s*\{[\s\S]{0,120}welcomeMarkSeen\(in:/.test(viewSrc) && /onDismiss:\s*\{\s*welcome\.dismissed\(\)\s*\}/.test(appSrc));
check('V6 the first start asks the logic (the flag, the picture mode), not a guess', /welcomeShowAtStart\(seen: welcomeSeen\(in:/.test(viewSrc) && /CMCP_PANEL_START_PAGE/.test(viewSrc));
check('V6 the main button is the panel\'s own (no .borderedProminent, which the panel never uses) and Return presses it', !/\.borderedProminent/.test(viewSrc) && /keyboardShortcut\(\.defaultAction\)/.test(viewSrc));
// review b #2/#19 (SENERE 28, 22/12): the sheet is modal over the whole window - Emergency STOP included - so Esc is one key out, and it is
// «Spring over» (the only cancel action, in the button the sheet draws for .skip); the film restarts only when ITS OWN item ends
const noCom = (t) => t.replace(/\/\/[^\n]*/g, '');
const escIsSkip = (t) => { const a = t.indexOf('func button('), b = t.indexOf('func press(');
  const f = a < 0 || b < 0 ? '' : noCom(t.slice(a, b)); return /a == \.skip \{\s*Button\(b\.title\) \{ press\(a\) \}\.keyboardShortcut\(\.cancelAction\)/.test(f) && (noCom(t).match(/\.cancelAction/g) || []).length === 1; };
check('V6 Esc is «Spring over»: the skip button is the sheet\'s cancel action (the sheet covers Emergency STOP, so the way out is one key)', escIsSkip(viewSrc));
check('V6 calibration: the Esc scan is red for the old code (no cancel action; the cancel action on the main button)',
  !escIsSkip('func button(_ a: WelcomeAction) { if b.primary { Button(b.title) { press(a) }.keyboardShortcut(.defaultAction) } else { Button(b.title) { press(a) } } }\nfunc press(_ a: Int) {}')
  && !escIsSkip('func button(_ a: WelcomeAction) { if b.primary { Button(b.title) { press(a) }.keyboardShortcut(.cancelAction) } else if a == .skip { Button(b.title) { press(a) } } }\nfunc press(_ a: Int) {}')
  && escIsSkip('func button(_ a: WelcomeAction) { if b.primary { Button(b.title) { press(a) }.keyboardShortcut(.defaultAction) } else if a == .skip { Button(b.title) { press(a) }.keyboardShortcut(.cancelAction) } else { Button(b.title) { press(a) } } }\nfunc press(_ a: Int) {}'));
const ownEndOnly = (t) => /AVPlayerItemDidPlayToEndTime\)\) \{ note in\s*(?:\/\/[^\n]*\s*)?guard let item = note\.object as\? AVPlayerItem, item === player\?\.currentItem else \{ return \}\s*player\?\.seek\(to: \.zero\)/.test(t);
check('V6 the film restarts only when its own item has played to the end (another AVPlayer in the process cannot restart it)', ownEndOnly(viewSrc));
check('V6 calibration: the film scan is red for a handler that takes every AVPlayer\'s end',
  !ownEndOnly('.onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime)) { _ in\n            player?.seek(to: .zero)') && !ownEndOnly('.onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime)) { note in\n            player?.seek(to: .zero)'));

// ---------- V7: English for every text the sheet asks for ----------
check('V7 no text the sheet asks for lacks English', J(EN.missing) === '[]' && J(DA.missing) === '[]', J(EN.missing));
const keysIn = (s) => [...s.matchAll(/\bL\("((?:[^"\\]|\\.)*)"\)/g)].map(m => m[1].replace(/\\\(.*?\)/g, '{}'));
const inI18n = (k) => i18nSrc.includes(`"${k}":`);
const viewKeys = keysIn(viewSrc), logicKeys = keysIn(logicSrc);
check(`V7 every L("...") text in Velkomst.swift (${viewKeys.length}) and VelkomstLogic.swift (${logicKeys.length}) has its English in I18n.swift`,
  viewKeys.length >= 3 && logicKeys.length >= 11 && [...viewKeys, ...logicKeys].every(inI18n), J([...viewKeys, ...logicKeys].filter(k => !inI18n(k))));
check('V7 calibration: the same scan names a planted text that has no English in I18n.swift', J(keysIn('Text(L("Ikke oversat tekst \\(n)"))').filter(k => !inI18n(k))) === J(['Ikke oversat tekst {}']));
const enTexts = [EN.headline, ...EN.cards.flatMap(c => [c.title, c.line]), ...EN.buttons.map(b => b.title)];
check('V7 the English has no Danish letters and no empty text', enTexts.every(t => t && !/[æøåÆØÅ]/.test(t)), J(enTexts.filter(t => !t || /[æøåÆØÅ]/.test(t))));
check('V7 the English differs from the Danish everywhere (nothing left untranslated)', enTexts.every((t, i) => t !== [DA.headline, ...DA.cards.flatMap(c => [c.title, c.line]), ...DA.buttons.map(b => b.title)][i]));
check('V7 the sheet\'s texts go through L() (no bare Danish text in a Text/Button/Label in Velkomst.swift)',
  [...viewSrc.matchAll(/\b(?:Text|Button|Label|Toggle)\("([^"\\]*)"/g)].length === 0, J([...viewSrc.matchAll(/\b(?:Text|Button|Label|Toggle)\("([^"\\]*)"/g)].map(m => m[1])));

// ---------- V8: nothing is fetched; the film travels inside the app ----------
const NET = [/youtube|youtu\.be|vimeo/i, /\bURLSession\b/, /\bURLRequest\b/, /WKWebView|WebView/, /https?:\/\/[^\s"]*\.(mp4|mov|m4v|webm)/i, /AVPlayer\(url: *URL\(string:/];
const netHits = (s) => NET.map(re => re.exec(s)).filter(Boolean).map(m => m[0]);
check('V8 the sheet fetches nothing: no YouTube, no URLSession, no film address, no web view (the only address is «Se flere eksempler»)',
  netHits(viewSrc).length === 0 && netHits(logicSrc).length === 0 && (logicSrc.match(/"https?:\/\/[^"]*"/g) || []).length === 1, J([...netHits(viewSrc), ...netHits(logicSrc)]));
// calibration: the same scan names a planted download
check('V8 calibration: the scan names a planted download and a planted YouTube link',
  J(netHits('let s = URLSession.shared; let u = "https://www.youtube.com/watch?v=x"')) === J(['youtube', 'URLSession']), J(netHits('let s = URLSession.shared; let u = "https://www.youtube.com/watch?v=x"')));
check('V8 the film is played by AVKit from the file in the app', /^import AVKit$/m.test(viewSrc) && /AVPlayer\(url: url\)/.test(viewSrc) && /VideoPlayer\(player:/.test(viewSrc) && /welcomeFilmURL\(resourcesDir: Bundle\.main\.resourceURL\)/.test(viewSrc));
const build = read(process.env.CMCP_PANEL_BUILD || join(ROOT, 'remote-panel', 'build.sh'));
// 24/12: `import AVKit` was in the source and every check above was green, but the built panel lacked AVKit itself and aborted when the
// film was to be drawn. So the real WelcomeFilm is compiled with build.sh's OWN swiftc line and drawn in a window that is never shown.
// The probe knows the player by its class NAME: naming the type AVPlayerView here would link AVKit by itself and hide the fault.
const swiftcLine = (/^swiftc [^\n]*\\\n(?:[^\n]*\\\n)*[^\n]*Sources\/\*\.swift$/m.exec(build) || [''])[0];
const filmView = (/^struct WelcomeFilm: View \{[\s\S]*?^\}$/m.exec(viewSrc) || [''])[0];
check('V8 build.sh has one swiftc line for the panel, and Velkomst.swift has WelcomeFilm', !!swiftcLine && !!filmView);
if (swiftcLine && filmView) {
  const here = join(BASE, 'film'), app = join(BASE, 'film.app');
  mkdirSync(join(here, 'Sources'), { recursive: true }); mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
  writeFileSync(join(here, 'Sources', 'Film.swift'), `import SwiftUI
import AVKit
${filmView}
@main struct Probe { @MainActor static func main() {
  _ = NSApplication.shared
  NSApp.setActivationPolicy(.prohibited)
  let host = NSHostingView(rootView: WelcomeFilm(url: URL(fileURLWithPath: CommandLine.arguments[1])).frame(width: 320, height: 180))
  host.frame = NSRect(x: 0, y: 0, width: 320, height: 180)
  let window = NSWindow(contentRect: host.frame, styleMask: .borderless, backing: .buffered, defer: true)
  window.contentView = host
  func named(_ c: AnyClass?) -> Bool { c.map { NSStringFromClass($0) == "AVPlayerView" || named(class_getSuperclass($0)) } ?? false }
  func player(_ v: NSView) -> Bool { named(type(of: v)) || v.subviews.contains(where: player) }
  let end = Date().addingTimeInterval(20)
  while !player(host) && Date() < end { host.layoutSubtreeIfNeeded(); RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }
  print(player(host) ? "player drawn" : "no player")
} }
`);
  const c = spawnSync('/bin/bash', ['-c', `set -euo pipefail\nHERE="$1"; NEW="$2"\n${swiftcLine}\n`, 'film', here, app], { encoding: 'utf8', timeout: 300_000 });
  if (c.status !== 0) { console.error(`setup error: the film probe did not compile: ${(c.stderr || '').slice(0, 700)}`); process.exit(2); }
  const r = spawnSync(join(app, 'Contents', 'MacOS', 'ComputerMCPRemote'), [join(ROOT, 'docs', 'hero-10.mp4')], { encoding: 'utf8', timeout: 60_000 });
  check('V8 the film view, built with build.sh\'s own swiftc line, draws the player and does not abort', r.status === 0 && r.stdout === 'player drawn\n',
    `exit ${r.status} ${r.signal || ''} ${r.stdout}${(r.stderr || '').trim().slice(0, 300)}`);
}
check('V8 build.sh copies the launch film (docs/hero-10.mp4) into the app as Contents/Resources/welcome-film.mp4',
  /docs\/hero-10\.mp4/.test(build) && /cp "\$FILM" "\$NEW\/Contents\/Resources\/welcome-film\.mp4"/.test(build), '');
const filmBlock = (/FILM="[^\n]*\n[\s\S]*?\nfi\n/.exec(build) || [''])[0];
// 22/12 (review L11): the film is tracked, so a checkout without it is broken - the build stops, unless it is left out on purpose.
// Only build.sh's own film lines are run here, in bash, with a throw-away repository and app folder (no build, no signing).
const runFilm = (name, { film, env = {} }) => {
  const repo = join(BASE, name, 'repo'), app = join(BASE, name, 'new.app'), res = join(app, 'Contents', 'Resources');
  mkdirSync(join(repo, 'docs'), { recursive: true }); mkdirSync(res, { recursive: true });
  if (film) writeFileSync(join(repo, 'docs', 'hero-10.mp4'), 'stand-in film\n');
  const r = spawnSync('/bin/bash', ['-c', `set -euo pipefail\nREPO="$1"; NEW="$2"\n${filmBlock}echo "after: FILM=$FILM"\n`, 'film', repo, app], { encoding: 'utf8', timeout: 30_000, env: { PATH: '/usr/bin:/bin', ...env } });
  return { status: r.status, out: r.stdout || '', err: r.stderr || '', copied: existsSync(join(res, 'welcome-film.mp4')), film: join(repo, 'docs', 'hero-10.mp4') };
};
const said = (r) => `exit ${r.status} · film ${r.copied ? 'copied' : 'not copied'} · ${r.err.trim().slice(0, 300)}`;
const has = runFilm('has', { film: true });
check('V8 the film is there: it is copied into the app and the build goes on', has.status === 0 && has.copied && has.out === `after: FILM=${has.film}\n`, said(has));
const gone = runFilm('gone', { film: false });
check('V8 no film and CMCP_PANEL_UDEN_FILM not set: build.sh stops and names the film and the variable',
  gone.status !== 0 && gone.out === '' && /docs\/hero-10\.mp4/.test(gone.err) && /CMCP_PANEL_UDEN_FILM=1/.test(gone.err), said(gone));
const zero = runFilm('zero', { film: false, env: { CMCP_PANEL_UDEN_FILM: '0' } });
check('V8 ...only the value 1 allows it: with CMCP_PANEL_UDEN_FILM=0 it stops as well', zero.status !== 0 && zero.out === '', said(zero));
const without = runFilm('without', { film: false, env: { CMCP_PANEL_UDEN_FILM: '1' } });
check('V8 CMCP_PANEL_UDEN_FILM=1: the build goes on without the film, and the file name is the one the logic looks for',
  without.status === 0 && !without.copied && without.out === 'after: FILM=\n' && /welcome-film\.mp4/.test(logicSrc), said(without));
const hero = join(ROOT, 'docs', 'hero-10.mp4');
check('V8 the launch film is in the checkout (docs/hero-10.mp4, a real file)', existsSync(hero) && statSync(hero).size > 10_000, existsSync(hero) ? `${statSync(hero).size} bytes` : 'missing');

// ---------- V9: the whole panel typechecks with the sheet ----------
let tc = 'not run';
try { execFileSync('/usr/bin/xcrun', swiftArgs(['-typecheck', ...readdirSync(SRC).filter(f => f.endsWith('.swift')).sort().map(f => join(SRC, f))]), { stdio: ['ignore', 'ignore', 'pipe'], timeout: 900_000 }); tc = 'TYPECHECK-OK'; }
catch (e) { tc = String((e && e.stderr) || (e && e.message)).split('\n').slice(0, 20).join('\n'); }
check('V9 the whole panel typechecks with the sheet (no window is opened)', tc === 'TYPECHECK-OK', tc);

// ---------- V10: Emergency STOP can be reached while the sheet is up (review b #2, SR12) ----------
// The sheet is modal over the whole window, STOP included, so the sheet draws its own STOP: the same action as the bar's, no shortcut, never off.
const braceBlock = (t, head) => { const i = t.indexOf(head); if (i < 0) return ''; let d = 0;
  for (let j = t.indexOf('{', i); j >= 0 && j < t.length; j++) { if (t[j] === '{') d++; else if (t[j] === '}' && --d === 0) return t.slice(i, j + 1); } return ''; };
const stopInSheet = (view, logic, app) => {
  const body = braceBlock(noCom(view), 'struct WelcomeView');
  return /@EnvironmentObject var panel: Panel\b/.test(body)
    && /Button\(role: \.destructive\) \{ panel\.emergencyStop\(\) \} label: \{\s*Label\(welcomeStopTitle, systemImage: "stop\.circle\.fill"\)[^\n]*\s*\}\s*\.buttonStyle\(\.solid\(stopRed, large: true\)\)(?!\s*\.(?:disabled|hidden|keyboardShortcut|opacity))/.test(body)
    && /^let welcomeStopTitle = "Emergency STOP"$/m.test(logic)
    && /WelcomeView\(\)\.environmentObject\(panel\)/.test(noCom(app));
};
check('V10 the sheet has its own «Emergency STOP»: the same action as the bar (panel.emergencyStop()), the same name, red, never disabled; App.swift hands it the panel',
  stopInSheet(viewSrc, logicSrc, appSrc));
{ const vw = (btn) => `struct WelcomeView: View {\n @EnvironmentObject var panel: Panel\n var body: some View {\n ${btn}\n }\n}\n`;
  const good = 'Button(role: .destructive) { panel.emergencyStop() } label: {\n Label(welcomeStopTitle, systemImage: "stop.circle.fill")\n }\n .buttonStyle(.solid(stopRed, large: true))';
  const lg = 'let welcomeStopTitle = "Emergency STOP"\n', ap = '{ WelcomeView().environmentObject(panel) }';
  check('V10 calibration: the scan passes a sheet with the STOP and is red for no button, an empty action, a disabled button and a STOP only in a comment',
    stopInSheet(vw(good), lg, ap) && !stopInSheet(vw('Text(x)'), lg, ap) && !stopInSheet(vw(good.replace('panel.emergencyStop()', '')), lg, ap)
    && !stopInSheet(vw(good + '\n .disabled(true)'), lg, ap) && !stopInSheet(vw('// ' + good.replace(/\n/g, ' ')), lg, ap)); }

// ---------- V11: «Kom i gang» opens the guide itself (review b #3, SR12) ----------
check('V11 only «Kom i gang» asks for the guide to be open', J(DA.opensGuide) === J({ examples: false, skip: false, start: true }), J(DA.opensGuide));
const guideSrc = read(join(SRC, 'ConnectGuide.swift'));
const guideOpens = (view, app, guide) => /if o\.opensGuide \{ nav\.guideOpen = true \}/.test(noCom(braceBlock(view, 'private func press(')))
  && /@Published var guideOpen = false\b/.test(noCom(braceBlock(app, 'final class PanelNav')))
  && /@ObservedObject private var nav = PanelNav\.shared/.test(noCom(braceBlock(guide, 'struct ConnectGuideView')))
  && /DisclosureGroup\(isExpanded: \$nav\.guideOpen\) \{[\s\S]*label: \{ Label\(L\("Forbind en ny AI"\)/.test(noCom(braceBlock(guide, 'struct ConnectGuideView')));
check('V11 pressing it sets PanelNav.guideOpen, and the fold «Forbind en ny AI» is bound to it', guideOpens(viewSrc, appSrc, guideSrc));
{ const p = (x) => `private func press(_ a: WelcomeAction) {\n ${x}\n }`, ap = 'final class PanelNav {\n @Published var guideOpen = false\n }';
  const gd = (x) => `struct ConnectGuideView: View {\n @ObservedObject private var nav = PanelNav.shared\n ${x} {\n } label: { Label(L("Forbind en ny AI"), systemImage: "plus.circle") }\n }`;
  const ok = p('if o.opensGuide { nav.guideOpen = true }'), bound = gd('DisclosureGroup(isExpanded: $nav.guideOpen)');
  check('V11 calibration: the scan is red when the press sets nothing and when the fold is not bound',
    guideOpens(ok, ap, bound) && !guideOpens(p('nav.selection = o.page'), ap, bound) && !guideOpens(ok, ap, gd('DisclosureGroup'))); }

console.log(`${checks - fails.length}/${checks} passed`);
if (fails.length) console.log(`RØD: ${fails.length} failed - ${fails.join(' | ')}`);
process.exit(fails.length ? 1 : 0);
