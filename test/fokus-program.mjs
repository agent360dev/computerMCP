// FOKUS PAA SELVE PROGRAMMET: computer_type og computer_key svarer «ved ikke», naar et program kun peger paa sig selv.
//
// ⛔ HVORFOR DEN FINDES (23/12-2026, «skriv ankommer» paa en laast skaerm)
//    Feltet med fokus var et kodeordsfelt, men programmet svarede med sig selv (AXApplication). Programmet har ingen
//    underrolle, saa sikkerStatus sagde «ikke et kodeordsfelt», og `type` svarede ok. Beholderen er ikke et felt: vi
//    ved ikke, hvor teksten lander, og saa er svaret focus-unknown.
// Proeven er to ting. Ingen af dem tager skaermen, starter et program eller kraever den byggede hjaelper:
//   A. reglen (Skrivevagt.swift) oversat alene med swiftc og koert gennem skriveDom paa en tabel
//   B. alle skriveveje bruger reglen, og sloeringen goer IKKE (kildekontrakt - AX-traeet kan ikke proeves uden en skaerm)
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

// ── A · reglen i Swift ─────────────────────────────────────────────────────────────────────────────────────────────
// [rolle, sikkerStatus' svar (true = kodeordsfelt, false = kendt ikke, null = opslaget fejlede), macOS-signal, forventet, hvad]
const TABEL = [
  ['AXApplication', false, false, 'ukendt', 'kun selve programmet: vi ved ikke, hvor teksten lander'],
  ['AXApplication', null, false, 'ukendt', 'programmet, og underrollen kunne ikke laeses'],
  ['AXApplication', false, true, 'sikker', 'macOS-signalet er stadig et nej foerst'],
  ['AXSecureTextField', true, false, 'sikker', 'native kodeordsfelt (rollen)'],
  ['AXTextField', true, false, 'sikker', 'kodeordsfelt paa en webside (underrollen)'],
  ['AXTextField', false, false, 'maa', 'almindeligt felt: uaendret'],
  ['AXTextArea', false, false, 'maa', 'tekstomraade: uaendret'],
  ['AXComboBox', false, false, 'maa', 'kombinationsfelt: uaendret'],
  ['AXWebArea', false, false, 'maa', 'Chromium kan svare med beholderen: uaendret (macOS-signalet og vault-porten daekker den)'],
  ['AXWindow', false, false, 'maa', 'et vindue er et rigtigt svar fra programmet: uaendret'],
  ['AXTextField', null, false, 'ukendt', 'underrollen kunne ikke laeses: uaendret'],
  [null, null, false, 'ukendt', 'rollen kunne ikke laeses: uaendret'],
];
const D = mkdtempSync(join(tmpdir(), 'cmcp-fokus-'));
const vagt = readFileSync(join(KILDE, 'Skrivevagt.swift'), 'utf8');
const harRegel = vagt.includes('func fokusDom(rolle: String?, status: Bool?) -> Bool? {');
check('A0 reglen er en ren funktion i Skrivevagt.swift', harRegel);
// Mangler reglen, maales det, koden goer uden den: sikkerStatus' svar gaar direkte til skriveDom.
writeFileSync(join(D, 'main.swift'), `import Foundation
${harRegel ? '' : 'func fokusDom(rolle: String?, status: Bool?) -> Bool? { status }'}
let ind = try! JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as! [[Any]]
let ud = ind.map { r -> String in
    switch skriveDom(fokusSikkert: fokusDom(rolle: r[0] as? String, status: r[1] as? Bool), sikkerIndtastning: r[2] as! Bool) {
    case .maa: return "maa"
    case .ukendtFokus: return "ukendt"
    case .sikkertFelt: return "sikker"
    }
}
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: ud))
`);
const BIN = join(D, 'fokus');
execFileSync('swiftc', ['-O', join(KILDE, 'Skrivevagt.swift'), join(D, 'main.swift'), '-o', BIN], { stdio: 'pipe', timeout: 300000 });
const svar = JSON.parse(execFileSync(BIN, { encoding: 'utf8', timeout: 60000, input: JSON.stringify(TABEL.map(r => r.slice(0, 3))) }));
TABEL.forEach(([rolle, status, signal, forv, hvad], i) =>
  check(`A${i + 1} ${rolle ?? 'ingen rolle'}: ${hvad}`, svar[i] === forv, `status=${status} signal=${signal} gav ${svar[i]}, ventet ${forv}`));

// ── B · skrivevejene bruger reglen, sloeringen goer ikke ──────────────────────────────────────────────────────────
const ax = kode('Accessibility.swift');
const krop = (navn) => { const i = ax.indexOf(`static func ${navn}(`); return i < 0 ? '' : ax.slice(i, ax.indexOf('\n    static func ', i + 20)); };
const fokus = krop('fokusErSikkert');
const skel = fokus.indexOf('let app = AXUIElementCreateApplication(pid)');
const udenPid = fokus.slice(0, Math.max(0, skel)), medPid = fokus.slice(Math.max(0, skel));
check('B1 uden et navngivet program (focused()): foerst vault-porten, saa reglen',
  /if iVaultSide\(f\.el\) != nil \{ return true \}\n\s+return fokusStatus\(f\.el\)\n/.test(udenPid) && !udenPid.includes('sikkerStatus('));
check('B2 med et navngivet program (pid): foerst vault-porten, saa reglen',
  skel > 0 && /if iVaultSide\(el\) != nil \{ return true \}\n\s+return fokusStatus\(el\)\n/.test(medPid) && !medPid.includes('sikkerStatus('));
check('B3 fokusStatus laeser rollen én gang og giver den til baade reglen og sikkerStatus',
  /let rolle = string\(el, kAXRoleAttribute as String\)\n\s+return fokusDom\(rolle: rolle, status: sikkerStatus\(el, kendtRolle: rolle\)\)\n/.test(krop('fokusStatus')));
const ind = krop('indsaetIFokus');
const iDom = ind.indexOf('guard fokusStatus(el) == false else { return nil }');
check('B4 computer_type med app (den direkte indsaettelse) bruger samme regel, foer teksten saettes',
  iDom > 0 && iDom < ind.indexOf('AXUIElementSetAttributeValue(el, kAXSelectedTextAttribute') && !ind.includes('sikkerStatus('));
check('B5 sloering, focused, inspect og set_value er uaendret: isSecure spoerger sikkerStatus direkte, og den kender ikke reglen',
  /sikkerStatus\(el, kendtRolle: role\) != false/.test(krop('isSecure')) && !/fokusDom|fokusStatus/.test(krop('isSecure'))
  && krop('sikkerStatus').length > 0 && !/AXApplication|fokusDom|fokusStatus/.test(krop('sikkerStatus')));
const main = kode('main.swift');
const kald = (main.match(/AX\.fokusErSikkert\(/g) || []).length, doemt = (main.match(/switch skriveDom\(fokusSikkert: AX\.fokusErSikkert\(/g) || []).length;
check('B6 type, key og paste doemmer hvert svar med skriveDom, og alle tre har focus-unknown', kald === 3 && doemt === 3
  && (main.match(/code: "focus-unknown"/g) || []).length >= 3, `${kald} kald, ${doemt} doemt`);

console.log(fails.length ? `\nDUMPET: ${fails.length} tjek` : '\nAlle tjek bestået.');
process.exit(fails.length ? 1 : 0);
