// STATUS-MENU (planens D1, del D17): statusikonets menu faar tre hjaelpelinjer, og ikonet viser ét banner med filmen
// ved foerste koersel. Ejerens ord 21/12-2026 11.22: «Det ville også være ncie hvis de så vores launch video lige når de
// downloaded den så de kan se alt de kan bruge den til», «vi også viser en stjerne knap» og «vi virkelig skal encourage at de
// melder issues, feature requests etc.».
//
// Hvad der maales (alt i en mappe under TMPDIR; intet ikon startes, intet vindue vises, ingen af ejerens indstillinger roeres):
//   A  Tekst.swift har de rene dele: HJAELPE_LINJER, hjaelpeURL, FILM_BANNER_*, filmBannerSkalVises, bannerKlikHandling.
//      De oversaettes med swiftc og koeres i en lille harness (test/ombryd.mjs-moensteret) - ikke gaettet ud fra teksten:
//   B  menuens tre linjer: titlerne, raekkefoelgen og de tre faste adresser (https, intet sporing); hjaelpeURL aabner KUN de tre.
//   C  filmbanneret: vises kun ved foerste koersel, naar bannere er slaaet til og macOS tillader notifikationer (hele sandhedstabellen).
//   D  et klik: kun filmbannerets id aabner filmen - et spoergsmaals banner (UUID) viser stadig boksen, som foer.
//   E  main.swift (kildekontrakt - AppKit kan ikke koeres uden et vindue): menupunkterne staar mellem lyd-linjen og
//      «Hide this icon», aabner kun gennem hjaelpeURL, filmbanneret sendes fra tilladelsens svar (start venter ikke),
//      flaget ligger i ikonets egne indstillinger og saettes foer banneret sendes, og filmbannerets klik naar aldrig samtykkeboksen.
//   F  hele ikon-modulet type-tjekkes (swiftc -typecheck: ingen binaer, intet koeres), saa en fejl i main.swift ikke foerst findes ved bygning.
//   G  de nye tekster er neutrale: ingen ret, pligt, ansvar eller vilkaar (ingen ny jura-tekst).
//
// Kør: node test/status-menu.mjs    Exit 0 = grøn - 1 = rød (hvad der mangler staar som «RØD: …») - 2 = opsætning (fx swiftc findes ikke).
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'helper', 'Sources', 'cmcp-status');
process.on('uncaughtException', (e) => { console.error(`setup error: ${e && e.message}`); process.exit(2); });
// Den midlertidige mappe loeses foer tjekket: et TMPDIR der er et link ind i ejerens egen tilstandsmappe afvises ogsaa.
const TMP = realpathSync(tmpdir());
if (/^(\/private)?\/tmp\//.test(TMP + '/') || TMP.includes('/.local/state/computer-mcp')) {
  console.error(`setup error: TMPDIR ${TMP} is not a private work folder`); process.exit(2);
}
const BASE = realpathSync(mkdtempSync(join(TMP, 'status-menu-')));
process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));

const J = JSON.stringify;
const U_FILM = 'https://computermcp.dev/';
const U_STJERNE = 'https://github.com/agent360dev/computerMCP';
const U_FEJL = 'https://github.com/agent360dev/computerMCP/issues/new/choose';
const roede = [];
let antal = 0;
const check = (l, c, d = '') => {
  antal++;
  if (c) console.log(`OK   ${l}`);
  else { console.log(`RØD: ${l}${d ? ' - ' + String(d).slice(0, 700) : ''}`); roede.push(l); }
};
const slut = () => {
  if (roede.length) { console.log(`RØD: ${roede.length} af ${antal} tjek mangler`); process.exit(1); }
  console.log(`Alle ${antal} tjek bestået.`); process.exit(0);
};

// ---------- opsætning: swiftc findes, og filerne findes ----------
try { execFileSync('/usr/bin/xcrun', ['swiftc', '--version'], { stdio: 'ignore', timeout: 60_000 }); }
catch { console.error('setup error: swiftc was not found (xcrun swiftc)'); process.exit(2); }
for (const f of ['Tekst.swift', 'main.swift', 'Lyd.swift']) {
  if (!existsSync(join(SRC, f))) { console.log(`RØD: helper/Sources/cmcp-status/${f} findes ikke`); process.exit(1); }
}
const tekst = readFileSync(join(SRC, 'Tekst.swift'), 'utf8');
const main = readFileSync(join(SRC, 'main.swift'), 'utf8');
// Kommentarer fjernes foer et «findes ikke»-tjek (et ord i en kommentar er ikke kode); «https://» staar uden mellemrum foer «//» og beroeres ikke.
const udenKommentar = (s) => s.replace(/(^|\s)\/\/[^\n]*/g, '$1');
const kode = udenKommentar(main);
const tkode = udenKommentar(tekst);

// ---------- A: de rene dele findes i Tekst.swift ----------
const NAVNE = ['struct HjaelpeLinje', 'let HJAELPE_LINJER', 'func hjaelpeURL(', 'let FILM_ADRESSE', 'let STJERNE_ADRESSE', 'let FEJL_ADRESSE',
  'let FILM_BANNER_ID', 'let FILM_BANNER_TITEL', 'let FILM_BANNER_TEKST', 'let FILM_BANNER_NOEGLE', 'func filmBannerSkalVises(',
  'enum BannerKlik', 'func bannerKlikHandling(id:'];
const mangler = NAVNE.filter(n => !tkode.includes(n));
check('A Tekst.swift har de rene dele (HJAELPE_LINJER, hjaelpeURL, FILM_BANNER_*, filmBannerSkalVises, bannerKlikHandling)', mangler.length === 0,
  `Tekst.swift mangler: ${mangler.join(', ')}`);

// ---------- B, C, D: de rene dele oversættes og køres ----------
let r = null;
if (mangler.length === 0) {
  mkdirSync(join(BASE, 'harness'), { recursive: true });
  writeFileSync(join(BASE, 'harness', 'main.swift'), `import Foundation
let indData = FileHandle.standardInput.readDataToEndOfFile()
let ind = ((try? JSONSerialization.jsonObject(with: indData)) as? [String: Any]) ?? [:]
var ud: [String: Any] = [:]
ud["linjer"] = HJAELPE_LINJER.map { ["titel": $0.titel, "adresse": $0.adresse] }
ud["film"] = FILM_ADRESSE
ud["stjerne"] = STJERNE_ADRESSE
ud["fejl"] = FEJL_ADRESSE
ud["bannerId"] = FILM_BANNER_ID
ud["bannerTitel"] = FILM_BANNER_TITEL
ud["bannerTekst"] = FILM_BANNER_TEKST
ud["noegle"] = FILM_BANNER_NOEGLE
ud["urls"] = (ind["urls"] as? [Any] ?? []).map { (x: Any) -> Any in
    if let u = hjaelpeURL(x as? String) { return u.absoluteString }
    return NSNull()
}
ud["klik"] = (ind["ids"] as? [Any] ?? []).map { (x: Any) -> Any in
    bannerKlikHandling(id: (x as? String) ?? "") == .aabnFilm ? "aabnFilm" : "visBoksen"
}
ud["vis"] = (ind["vis"] as? [[Any]] ?? []).map { (r: [Any]) -> Any in
    filmBannerSkalVises(bannerTil: (r[0] as? Bool) ?? false, notifikationerTilladt: (r[1] as? Bool) ?? false, vistFoer: (r[2] as? Bool) ?? false)
}
let svar = try JSONSerialization.data(withJSONObject: ud, options: [.sortedKeys])
print(String(data: svar, encoding: .utf8) ?? "{}")
`);
  const BIN = join(BASE, 'harness', 'menu-harness');
  const swift = (args) => execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
    '-module-cache-path', join(BASE, 'swift-cache'), ...args], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 600_000 });
  try { swift(['-o', BIN, join(SRC, 'Tekst.swift'), join(BASE, 'harness', 'main.swift')]); }
  catch (e) {
    const fejl = String((e.stderr || e.message || '')).split('\n').slice(0, 20).join('\n');
    check('B-D Tekst.swift og de nye dele oversættes', false, `\n${fejl}`);
  }
  if (existsSync(BIN)) {
    const uuid = randomUUID().toUpperCase();
    const probe = {
      urls: [U_FILM, U_STJERNE, U_FEJL, null, '', 'http://computermcp.dev/', 'https://computermcp.dev/x', 'https://computermcp.dev', 'file:///etc/passwd',
        'https://evil.example/', ' https://computermcp.dev/', 'https://github.com/agent360dev/computerMCP/issues/new/choose?x=1', 'javascript:alert(1)'],
      ids: ['film-banner', uuid, uuid.toLowerCase(), '', 'film-banner2', 'Film-Banner', 'film-banner ', ' film-banner'],
      vis: [[true, true, false], [true, true, true], [true, false, false], [true, false, true], [false, true, false], [false, true, true], [false, false, false], [false, false, true]],
    };
    try { r = JSON.parse(execFileSync(BIN, [], { input: J(probe), encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH, HOME: BASE, TMPDIR: BASE } }).trim().split('\n').pop()); }
    catch (e) { check('B-D harnessen svarer', false, e.message); r = null; }
    if (r) {
      // B: menuens tre linjer
      check('B menuen har tre linjer: «See what it can do», «Star on GitHub», «Report a problem» - i den raekkefoelge',
        J((r.linjer || []).map(l => l.titel)) === J(['See what it can do', 'Star on GitHub', 'Report a problem']), J((r.linjer || []).map(l => l.titel)));
      check('B ...og de foerer til filmen paa computermcp.dev, GitHub-repoet og GitHubs formularvalg for et problem',
        J((r.linjer || []).map(l => l.adresse)) === J([U_FILM, U_STJERNE, U_FEJL]), J((r.linjer || []).map(l => l.adresse)));
      check('B ...adresserne er https, uden sporing og uden indbygget bruger- eller agentdata',
        (r.linjer || []).every(l => /^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9\/_.-]*$/.test(l.adresse) && !/utm_|[?&#]/.test(l.adresse)), J(r.linjer));
      check('B ...filmen er forsiden på computermcp.dev (filmen ligger øverst dér)', r.film === U_FILM && r.linjer?.[0]?.adresse === r.film, r.film);
      check('B ...stjerne- og fejl-adressen staar paa den nuvaerende organisation (agent360dev), ikke den gamle', r.stjerne === U_STJERNE && r.fejl === U_FEJL && !/Agent360dk/i.test(J(r)), J([r.stjerne, r.fejl]));
      const u = r.urls || [];
      check('B hjaelpeURL giver præcis de tre faste adresser, og intet andet (tom, http, andre stier, file:, javascript:, mellemrum, forespørgsel)',
        J(u) === J([U_FILM, U_STJERNE, U_FEJL, null, null, null, null, null, null, null, null, null, null]), J(u));
      // C: filmbanneret
      const v = r.vis || [];
      check('C filmbanneret vises KUN naar bannere er til, macOS tillader notifikationer, og det ikke er vist før',
        J(v) === J([true, false, false, false, false, false, false, false]), J(v));
      check('C bannerets tekster: titel «Welcome to Computer MCP», tekst «Click to watch the film and see everything you can use it for.»',
        r.bannerTitel === 'Welcome to Computer MCP' && r.bannerTekst === 'Click to watch the film and see everything you can use it for.', J([r.bannerTitel, r.bannerTekst]));
      check('C flagets nøgle er ikonets egen indstilling og blander sig ikke med de tre eksisterende (banner, lyd, boks-fra)',
        typeof r.noegle === 'string' && /^[a-z][a-z-]{5,}$/.test(r.noegle) && !['banner', 'lyd', 'boks-fra'].includes(r.noegle), r.noegle);
      // D: et klik
      const k = r.klik || [];
      check('D kun filmbannerets eget id aabner filmen; et spoergsmaals banner (UUID, stort/lille), tomt id og næsten-ens id viser boksen som før',
        r.bannerId === 'film-banner' && J(k) === J(['aabnFilm', 'visBoksen', 'visBoksen', 'visBoksen', 'visBoksen', 'visBoksen', 'visBoksen', 'visBoksen']), J([r.bannerId, k]));
    }
  }
}

// ---------- E: main.swift (kildekontrakt) ----------
{
  const sli = (s, fra, til) => { const a = s.indexOf(fra); if (a < 0) return null; const b = s.indexOf(til, a + fra.length); return b < 0 ? s.slice(a) : s.slice(a, b); };
  const menu = sli(kode, 'func menuNeedsUpdate(', '@objc func foelg(');
  check('E menuNeedsUpdate findes (maaleinstrumentet finder menuen)', !!menu && menu.includes('Hide this icon until the next agent starts'), 'menuNeedsUpdate ikke fundet i main.swift');
  const m = menu || '';
  const iLyd = m.indexOf('m.addItem(lyd)'), iLinjer = m.indexOf('HJAELPE_LINJER'), iSkjul = m.indexOf('Hide this icon until the next agent starts');
  check('E menuen bygges af HJAELPE_LINJER (ikke af tre bogstavelige tekster), mellem lyd-linjen og «Hide this icon…», som er den sidste',
    iLyd >= 0 && iLinjer > iLyd && iSkjul > iLinjer && !/"See what it can do"|"Star on GitHub"|"Report a problem"/.test(kode),
    `lyd ${iLyd} · HJAELPE_LINJER ${iLinjer} · skjul ${iSkjul}`);
  check('E ...hvert punkt har titel og adresse fra linjen, handlingen aabnHjaelp og menuen som mål',
    /for (\w+) in HJAELPE_LINJER \{[\s\S]*?title: \1\.titel, action: #selector\(aabnHjaelp\(_:\)\)[\s\S]*?\.target = self[\s\S]*?\.representedObject = \1\.adresse[\s\S]*?m\.addItem\(/.test(m), 'for … in HJAELPE_LINJER med title/aabnHjaelp/target/representedObject');
  const mellem = iLyd >= 0 && iSkjul > iLyd ? m.slice(iLyd, iSkjul) : '';
  check('E ...hjaelpelinjerne staar mellem to skillelinjer (separator) over «Hide this icon…»', (mellem.match(/\.separator\(\)/g) || []).length >= 2, `${(mellem.match(/\.separator\(\)/g) || []).length} skillelinjer`);

  const aabn = sli(kode, '@objc func aabnHjaelp(_ sender: NSMenuItem)', '\n    }');
  check('E aabnHjaelp findes, aabner KUN det hjaelpeURL giver, i menneskets browser (NSWorkspace), og intet andet',
    !!aabn && /guard let url = hjaelpeURL\(sender\.representedObject as\? String\) else \{ return \}/.test(aabn) && /NSWorkspace\.shared\.open\(url\)/.test(aabn)
    && !/Process\(|URLSession|performClick|osascript/.test(aabn), aabn ? 'fundet, men hjaelpeURL/NSWorkspace-moensteret mangler' : 'aabnHjaelp findes ikke');
  check('E ikonet gør intet netkald selv (ingen URLSession/NSURLConnection) og venter aldrig paa noget ved start (ingen sleep/semafor)',
    !/URLSession|NSURLConnection|[^A-Za-z]sleep\(|usleep\(|Thread\.sleep|DispatchSemaphore/.test(kode), 'URLSession/sleep/semafor fundet i main.swift');

  const film = sli(kode, 'func visFilmBanner(tilladt: Bool)', '\n    }\n');
  check('E visFilmBanner findes og spørger filmBannerSkalVises med bannerTil(), tilladelsen og flaget i ikonets egne indstillinger',
    !!film && /filmBannerSkalVises\(bannerTil: bannerTil\(\), notifikationerTilladt: tilladt, vistFoer: \w+\.bool\(forKey: FILM_BANNER_NOEGLE\)\)/.test(film)
    && /UserDefaults\.standard/.test(film), film ? 'filmBannerSkalVises-kaldet med de tre vaerdier mangler' : 'visFilmBanner(tilladt:) findes ikke');
  const f = film || '';
  const iSaet = f.search(/set\(true, forKey: FILM_BANNER_NOEGLE\)/), iAdd = f.indexOf('.add(');
  check('E ...flaget saettes FOER banneret sendes (to svar paa én gang giver ét banner) og tages tilbage, hvis macOS afviser det',
    iSaet >= 0 && iAdd > iSaet && /set\(false, forKey: FILM_BANNER_NOEGLE\)/.test(f.slice(iAdd)), `saet ${iSaet} · add ${iAdd}`);
  check('E ...banneret bruger de faste tekster og id, uden knapper, lyd eller kategori (en agent kan klikke paa et banner)',
    /c\.title = FILM_BANNER_TITEL/.test(f) && /c\.body = FILM_BANNER_TEKST/.test(f) && /UNNotificationRequest\(identifier: FILM_BANNER_ID,/.test(f)
    && !/UNNotificationAction|UNNotificationCategory|categoryIdentifier|\.sound/.test(kode), 'titel/tekst/id fra konstanterne mangler, eller banneret har knapper/lyd');
  check('E ...flaget er en indstilling i ikonets egne defaults - ikke en ny fil i tilstandsmappen (oversigten over hvad ikonet efterlader staar fast)',
    !/appendingPathComponent\([^)]*FILM/.test(kode) && !/FILM_BANNER_NOEGLE[^\n]*write\(toFile/.test(kode) && (kode.match(/FILM_BANNER_NOEGLE/g) || []).length >= 3, 'flaget skrives et andet sted end UserDefaults');
  check('E filmbanneret sendes fra svaret paa tilladelsen (straks, hvis macOS allerede har svaret) - ikke fra start, og ikke fra 10-sekunders-uret',
    /if bannerTil\(\) \{ UNUserNotificationCenter\.current\(\)\.requestAuthorization\(options: \[\.alert\]\) \{[^\n]*DispatchQueue\.main\.async \{[^\n]*visFilmBanner\(tilladt: \w+\)/.test(kode)
    && (kode.match(/visFilmBanner\(/g) || []).length === 2, `visFilmBanner( forekommer ${(kode.match(/visFilmBanner\(/g) || []).length} gange (kald i tilladelsens svar + selve funktionen = 2)`);
  check('E ...og bannerne bedes stadig om ved start, kun naar de er til (uændret)', /UNUserNotificationCenter\.current\(\)\.delegate = self\n\s+if bannerTil\(\) \{ UNUserNotificationCenter\.current\(\)\.requestAuthorization/.test(main), 'delegate = self efterfulgt af if bannerTil() { …requestAuthorization er aendret');

  const klik = sli(kode, 'didReceive r: UNNotificationResponse', 'willPresent n: UNNotification') || '';
  // ikon-boks 9d binder den RAA tekst (kommentarer med): de tre linjer skal staa lige efter hinanden, og intet i klikket maa svare
  const klikRaa = sli(main, 'didReceive r: UNNotificationResponse', 'willPresent n: UNNotification') || '';
  const gren = sli(klik, 'bannerKlikHandling(id: r.notification.request.identifier) == .aabnFilm', '\n        }') || '';
  check('E et klik paa banneret spoerger bannerKlikHandling med bannerets id; filmbanneret aabner den faste filmadresse og naar ALDRIG samtykkeboksen',
    !!gren && /hjaelpeURL\(FILM_ADRESSE\)/.test(gren) && /NSWorkspace\.shared\.open\(/.test(gren) && /faerdig\(\)\s+return/.test(gren)
    && !/bannerKlik\b|boks|visBoksen|tik\(\)|userInfo|\.content|svar\(|tillad|godkend|afvisNonce|LAContext|performClick/.test(gren),
    gren ? 'filmgrenen bruger noget den ikke maa (boks, bannerKlik, userInfo, indhold, svar) eller mangler hjaelpeURL/NSWorkspace/faerdig+return' : 'grenen «bannerKlikHandling(id: r.notification.request.identifier) == .aabnFilm {» findes ikke');
  check('E ...alle andre bannere viser boksen som foer (R39) - og intet i klikket kan svare paa et spoergsmaal',
    /self\.bannerKlik = Date\(\)\n\s+self\.tik\(\)\n\s+self\.boks\.placer\(\); visBoksen\(self\.boks\)/.test(klikRaa)
    && !/svar\(|tillad|godkend|afvisNonce|LAContext|performClick/.test(klikRaa.replace(/\/\/[^\n]*/g, '')), 'boks-vejen er aendret eller klikket kan svare');
  check('E spoergsmaalenes banner er uaendret: id er bannerId, og filmbannerets id bruges kun i visFilmBanner', /identifier: a\.bannerId/.test(kode) && (kode.match(/FILM_BANNER_ID/g) || []).length === 1, `FILM_BANNER_ID ${(kode.match(/FILM_BANNER_ID/g) || []).length} gange i main.swift (skal være 1)`);
}

// ---------- G: de nye tekster er neutrale ----------
{
  const ret = /\b(legal|law|lawful|liable|liability|warrant|warranty|guarantee|terms|privacy|consent|gdpr|obliged|obligation|required|must)\b/i;
  check('G kalibrering: ordlisten finder en tekst om pligt og vilkaar', ret.test('You are required to accept the terms') && !ret.test('Report a problem'));
  const nye = r ? [...r.linjer.map(l => l.titel), r.bannerTitel, r.bannerTekst] : [];
  check('G de nye tekster (menuens tre linjer og bannerets to) er korte, engelske og uden ret, pligt, ansvar eller vilkaar (ingen ny jura-tekst)',
    nye.length === 5 && nye.every(x => typeof x === 'string' && x.length <= 80 && /^[\x20-\x7e]+$/.test(x) && !ret.test(x)), J(nye));
}

// ---------- F: hele ikon-modulet type-tjekkes (ingen binær, intet køres) ----------
{
  try {
    execFileSync('/usr/bin/xcrun', ['swiftc', '-typecheck', '-swift-version', '5', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
      '-module-cache-path', join(BASE, 'swift-cache'), join(SRC, 'Tekst.swift'), join(SRC, 'Lyd.swift'), join(SRC, 'main.swift')],
      { stdio: ['ignore', 'ignore', 'pipe'], timeout: 600_000 });
    check('F ikon-modulet (Tekst.swift, Lyd.swift, main.swift) type-tjekkes uden fejl', true);
  } catch (e) {
    check('F ikon-modulet (Tekst.swift, Lyd.swift, main.swift) type-tjekkes uden fejl', false, `\n${String(e.stderr || e.message).split('\n').filter(l => /error/.test(l)).slice(0, 20).join('\n')}`);
  }
}

slut();
