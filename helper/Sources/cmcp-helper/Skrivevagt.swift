import Foundation

// Maa agenten skrive - taste eller indsaette - i det felt der har fokus? (R23)
// Egen fil, saa test/skriv-ankommer.mjs kan kompilere afgoerelsen for sig.
//
// ⛔ R23 (Opus, review): macOS' eget adgangskodesignal (Secure Event Input) taendes af
//    en browser for et kodeordsfelt - ogsaa naar tilgaengeligheds-laget kun ser en
//    beholder (AXWebArea) og derfor siger «ikke sikkert». Signalet er kun et EKSTRA
//    NEJ: det er globalt (et kodeordsfelt i ethvert program taender det) og slukket,
//    naar browseren ikke er forrest. Det kan aldrig goere et ukendt fokus til et ja.

enum SkriveDom: Equatable { case maa, ukendtFokus, sikkertFelt }

/// `fokusSikkert`: tilgaengeligheds-lagets svar (nil = ukendt).
/// `sikkerIndtastning`: macOS' adgangskodesignal lige nu.
func skriveDom(fokusSikkert: Bool?, sikkerIndtastning: Bool) -> SkriveDom {
    if sikkerIndtastning { return .sikkertFelt }
    guard let s = fokusSikkert else { return .ukendtFokus }
    return s ? .sikkertFelt : .maa
}

/// Kan elementet med fokus doemmes som et FELT? `status` er sikkerStatus' svar for samme element.
///
/// ⛔ 23/12 («skriv ankommer», laast skaerm): programmet svarede med SIG SELV som det fokuserede element, mens fokus
///    stod i et kodeordsfelt. AXApplication har ingen underrolle, saa svaret blev «ikke et kodeordsfelt», og `type`
///    skrev. Programmet er ikke et felt: vi ved ikke, hvor teksten lander - altsaa nil (focus-unknown), aldrig et ja.
///    Kun for det, der SKRIVER: sikkerStatus selv er uaendret, saa sloering, focused og inspect doemmer som foer.
///
/// AXWindow er med vilje ikke med: der har programmet et aktivt vindue og svarer med det (fx et program, der tegner sit
/// eget indhold), og et nej ville stoppe almindelig skrivning dér (vurderet, ikke maalt). AXWebArea heller ikke: Chromium kan svare med den,
/// mens fokus staar i et felt. Begge daekkes stadig af macOS-signalet i skriveDom.
func fokusDom(rolle: String?, status: Bool?) -> Bool? {
    guard let r = rolle, r != "AXApplication" else { return nil }
    return status
}

/// Skriver denne tastekombination TEKST i feltet med fokus? (R24, review + Opus: `key`
/// med «a» eller cmd+v gik uden om skriveDom.) Bogstaver, tal og mellemrum uden cmd/ctrl
/// (shift, alt og fn giver ogsaa tegn), og cmd+v (indsaet). Genveje og flytte-taster ikke.
func kombiSkriverTekst(_ combo: String) -> Bool {
    let dele = combo.lowercased().split(separator: "+").map(String.init)
    guard let tast = dele.last else { return false }
    let mod = Set(dele.dropLast())
    if mod.contains("ctrl") || mod.contains("control") { return false }
    let cmd = mod.contains("cmd") || mod.contains("command") || mod.contains("meta")
    if cmd { return tast == "v" }
    return tast == "space" || (tast.count == 1 && (tast.first!.isLetter || tast.first!.isNumber))
}

/// Saetter dette menupunkt udklipsholderen ind? (23/12: computer_menu «Edit > Paste» gik uden om skriveDom.)
/// Punktets tekst skifter med sproget og bruges ikke. Ét af to kendetegn er nok:
/// - genvejen: cmd+v, ogsaa sammen med shift, option og ctrl. Masken er macOS' egen: 8 = INGEN cmd.
/// - handlingen: AppKit giver punktets selektor som AXIdentifier («paste:», «pasteAsPlainText:»), ens paa alle sprog.
/// `ulaest`: programmet svarede ikke paa opslaget. Saa ved vi ikke, hvad punktet goer, og fokus skal doemmes.
/// Et ja vaelger intet fra: det betyder kun, at feltet med fokus skal kunne ses og ikke vaere et kodeordsfelt.
func menuIndsaetter(tegn: String?, maske: Int?, id: String?, ulaest: Bool) -> Bool {
    if ulaest || (tegn?.lowercased() == "v" && (maske ?? 0) & 8 == 0) { return true }
    return (id ?? "").lowercased().replacingOccurrences(of: "pasteboard", with: "").contains("paste")
}

/// Valget efter en soegning (R23/R24 - ren funktion, saa ÉT fund efter tidsudloeb kan proeves).
enum ValgDom: Equatable { case vaelg(Int), ufuldstaendig, udenforListen, ingen, tvetydigOverskriver, tvetydig }

func valgEfterSoegning(antal: Int, stoppedeTidligt: Bool, index: Int?, maaGaette: Bool, first: Bool) -> ValgDom {
    // ⛔ R23 (review, maalt): en soegning der loeb toer for tid har maaske ikke set et
    //    andet, ens element. Saa vaelges intet af sig selv - kun et udtrykkeligt index.
    if stoppedeTidligt && index == nil { return .ufuldstaendig }
    if let i = index { return i >= 0 && i < antal ? .vaelg(i) : .udenforListen }
    if antal == 0 { return .ingen }
    if antal > 1 {
        if !maaGaette { return .tvetydigOverskriver }
        if !first { return .tvetydig }
    }
    return .vaelg(0)
}
