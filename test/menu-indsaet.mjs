// INDSAET GENNEM MENUEN: computer_menu «Edit > Paste» doemmer feltet med fokus som computer_paste.
//
// ⛔ HVORFOR DEN FINDES (23/12-2026, dommen over «fokus paa programmet»)
//    type, paste og key naegter et kodeordsfelt og et fokus, de ikke kan se. computer_menu valgte «Edit > Paste» (og
//    «Rediger > Sæt ind», «Bearbeiten > Einsetzen» …) uden at spoerge, og udklipsholderen landede i feltet alligevel.
// Proeven er to ting. Ingen af dem tager skaermen, starter et program eller kraever den byggede hjaelper:
//   A. genkendelsen (menuIndsaetter i Skrivevagt.swift) oversat alene med swiftc og koert foran den ene fokusregel
//   B. menuClick spoerger, foer punktet vaelges, og svaret har paste's koder (kildekontrakt - AX kraever en skaerm)
import './ryd-op.mjs';
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const KILDE = join(ROOT, 'helper', 'Sources', 'cmcp-helper');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };
// Kontrakten laeser koden uden kommentarlinjer: en omtale er ikke et kald.
const kode = (fil) => readFileSync(join(KILDE, fil), 'utf8').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');

// ── A · genkendelsen i Swift, foran fokusreglen ───────────────────────────────────────────────────────────────────
// Masken er macOS' egen: 1 = shift, 2 = option, 4 = control, 8 = INGEN cmd.
const UKENDT = ['AXApplication', false, false], KODEORD = ['AXSecureTextField', true, false], FELT = ['AXTextField', false, false];
const SIGNAL = ['AXWebArea', false, true], LISTE = ['AXOutline', false, false];
// [hvad, tegn, maske, id, ulaest, [rolle, sikkerStatus, macOS-signal], forventet]
const TABEL = [
  ['Edit > Paste, fokus er kun programmet', 'V', 0, 'paste:', false, UKENDT, 'ukendt'],
  ['Edit > Paste i et kodeordsfelt', 'V', 0, 'paste:', false, KODEORD, 'sikker'],
  ['Edit > Paste, mens macOS melder sikker indtastning', 'V', 0, 'paste:', false, SIGNAL, 'sikker'],
  ['Rediger > Sæt ind: kun genvejen kendes', 'v', 0, null, false, KODEORD, 'sikker'],
  ['Bearbeiten > Einsetzen: masken findes ikke (= kun cmd)', 'V', null, null, false, UKENDT, 'ukendt'],
  ['shift+cmd+v', 'V', 1, null, false, KODEORD, 'sikker'],
  ['option+cmd+v', 'V', 2, null, false, KODEORD, 'sikker'],
  ['option+shift+cmd+v (Paste and Match Style)', 'V', 3, null, false, KODEORD, 'sikker'],
  ['ctrl+cmd+v (Paste Special i Word)', 'V', 4, null, false, KODEORD, 'sikker'],
  ['uden genvej, handlingen er pasteAsPlainText:', '', 0, 'pasteAsPlainText:', false, KODEORD, 'sikker'],
  ['uden genvej, handlingen er editPaste:', null, null, 'editPaste:', false, UKENDT, 'ukendt'],
  ['programmet svarede ikke paa, hvad punktet er', null, null, null, true, UKENDT, 'ukendt'],
  ['Edit > Paste i et almindeligt felt: vaelges som foer', 'V', 0, 'paste:', false, FELT, 'vaelg'],
  ['Finder: «Paste Item» med fokus paa fillisten: vaelges som foer', 'V', 0, 'paste:', false, LISTE, 'vaelg'],
  ['Copy i et kodeordsfelt: uaendret', 'C', 0, 'copy:', false, KODEORD, 'vaelg'],
  ['File > Save, fokus er kun programmet: uaendret', 'S', 0, 'saveDocument:', false, UKENDT, 'vaelg'],
  ['et punkt uden genvej og id: uaendret', null, null, null, false, UKENDT, 'vaelg'],
  ['v uden cmd (en tast i et videoprogram): uaendret', 'V', 8, null, false, UKENDT, 'vaelg'],
  ['et punkt om «pasteboard», ikke en indsaettelse: uaendret', null, null, 'copyToPasteboard:', false, UKENDT, 'vaelg'],
];
const D = mkdtempSync(join(tmpdir(), 'cmcp-menuindsaet-'));
const harRegel = readFileSync(join(KILDE, 'Skrivevagt.swift'), 'utf8')
  .includes('func menuIndsaetter(tegn: String?, maske: Int?, id: String?, ulaest: Bool) -> Bool {');
check('A0 genkendelsen er en ren funktion i Skrivevagt.swift', harRegel);
// Mangler den, maales det, koden goer uden: intet punkt spoerger om fokus.
writeFileSync(join(D, 'main.swift'), `import Foundation
${harRegel ? '' : 'func menuIndsaetter(tegn: String?, maske: Int?, id: String?, ulaest: Bool) -> Bool { false }'}
let ind = try! JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as! [[Any]]
let ud = ind.map { r -> String in
    guard menuIndsaetter(tegn: r[0] as? String, maske: r[1] as? Int, id: r[2] as? String, ulaest: r[3] as! Bool) else { return "vaelg" }
    switch skriveDom(fokusSikkert: fokusDom(rolle: r[4] as? String, status: r[5] as? Bool), sikkerIndtastning: r[6] as! Bool) {
    case .maa: return "vaelg"
    case .ukendtFokus: return "ukendt"
    case .sikkertFelt: return "sikker"
    }
}
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: ud))
`);
const BIN = join(D, 'menuindsaet');
execFileSync('swiftc', ['-O', join(KILDE, 'Skrivevagt.swift'), join(D, 'main.swift'), '-o', BIN], { stdio: 'pipe', timeout: 300000 });
const svar = JSON.parse(execFileSync(BIN, { encoding: 'utf8', timeout: 60000,
  input: JSON.stringify(TABEL.map(([, tegn, maske, id, ulaest, fokus]) => [tegn, maske, id, ulaest, ...fokus])) }));
TABEL.forEach(([hvad, , , , , , forv], i) => check(`A${i + 1} ${hvad}`, svar[i] === forv, `gav ${svar[i]}, ventet ${forv}`));

// ── B · menuClick spoerger foer valget, og svaret er paste's ──────────────────────────────────────────────────────
const ax = kode('Accessibility.swift');
const krop = (navn) => {
  const i = ax.indexOf(`static func ${navn}(`); if (i < 0) return '';
  const slut = ['\n    static func ', '\n}\n'].map(s => ax.indexOf(s, i + 20)).filter(n => n > 0);
  return ax.slice(i, Math.min(...slut));
};
const klik = krop('menuClick');
const vagt = klik.search(/if punktIndsaetter\(naeste\) \{\n\s+menuFokus = skriveDom\(fokusSikkert: fokusErSikkert\(pid: app\.processIdentifier\), sikkerIndtastning: macosSikkerIndtastning\(\)\)\n\s+guard menuFokus == \.maa else \{ return \(false, "[^"]+"\) \}\n/);
const tryk = klik.indexOf('AXUIElementPerformAction(');
check('B1 menuClick doemmer fokus i samme program med den ene regel og returnerer, foer punktet vaelges',
  vagt > 0 && tryk > vagt && klik.indexOf('AXUIElementPerformAction(', tryk + 1) < 0, `vagt=${vagt} tryk=${tryk}`);
const punkt = krop('punktIndsaetter');
check('B2 punktet kendes paa genvej, maske og handling - aldrig paa teksten - og et opslag uden svar taeller som ulaest',
  ['kAXMenuItemCmdCharAttribute', 'kAXMenuItemCmdModifiersAttribute', 'kAXIdentifierAttribute'].every(a => punkt.includes(a))
  && !/kAXTitleAttribute|led\b|path/.test(punkt) && /ulaest: uvisseOpslag != foer\)/.test(punkt));
const main = kode('main.swift');
const gren = main.slice(main.indexOf('case "menu-click":'), main.indexOf('case "displays":'));
const dom = gren.indexOf('switch AX.menuFokus {');
check('B3 menu-click svarer med computer_paste\'s koder, foer den svarer om noget andet',
  dom > 0 && dom < gren.indexOf('if r.ok {') && /case \.ukendtFokus:\n\s+Out\.fail\([^\n]+\n?[^\n]*code: "focus-unknown"/.test(gren)
  && /case \.sikkertFelt:\n\s+Out\.fail\([^\n]+\n?[^\n]*code: "secure-field"/.test(gren));

console.log(fails.length ? `\nDUMPET: ${fails.length} tjek` : '\nAlle tjek bestået.');
process.exit(fails.length ? 1 : 0);
