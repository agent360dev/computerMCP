import Foundation

// The whiteboard is an optional component that is installed separately (#1200, 24/11-2026). The panel starts Remote's own
// starter (mcp-server/remote/whiteboard-starter/main.js, the app's CMCPWhiteboardScript). With no valid release the starter
// starts nothing and writes { state: "not-installed", code, reason } into starter.json, beside the service's own status.json.
// This file is what the panel makes of that record: «The whiteboard is not installed», with the reason in the panel's own
// words - never a crash, never an error row, never a reason to restart. Foundation only (with I18n.swift), so
// test/remote-panel-whiteboard.mjs compiles THIS file with a small harness and measures it.

/// What the starter wrote in starter.json. nil = no file, or not something the starter writes.
struct StarterRecord: Equatable {
    var state: String      // "not-installed" · "release"
    var code: String       // not-installed only: no-release · dead-link · unreadable · bad-sha · no-smoke-test · no-entry · no-packages · old-node
    var reason: String     // the starter's own line (English, with paths): shown only for a code this panel has no words for
}

func readStarterRecord(_ data: Data?) -> StarterRecord? {
    guard let data, let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let state = d["state"] as? String else { return nil }
    return StarterRecord(state: state, code: d["code"] as? String ?? "", reason: d["reason"] as? String ?? "")
}

enum BoardInstall: Equatable {
    /// a release was started, or nothing says otherwise - a board that is merely stopped is still installed
    case installed
    /// the starter found no valid release and started nothing
    case notInstalled(code: String, reason: String)
}

/// The verdict. A board that RUNS is installed, whatever an older record says (it may have been started some other way).
/// Otherwise the starter's newest record decides; no record means nothing is known, and the old words stand («stopped»).
func boardInstall(running: Bool, record: StarterRecord?) -> BoardInstall {
    if running { return .installed }
    guard let r = record, r.state == "not-installed" else { return .installed }
    return .notInstalled(code: r.code, reason: r.reason)
}

/// The headline, in the panel's language.
func boardNotInstalledTitle() -> String { L("Tavlen er ikke installeret") }

/// Why, in the panel's own words for each of the starter's codes. For a code this panel does not know, the starter's own line.
func boardNotInstalledReason(code: String, reason: String) -> String {
    switch code {
    case "no-release": return L("Der er ingen tavle-udgave på denne Mac. Tavlen installeres for sig.")
    case "dead-link": return L("Genvejen til tavle-udgaven peger på en mappe, der ikke findes.")
    case "unreadable": return L("Tavle-udgavens mappe kan ikke læses.")
    case "bad-sha": return L("Tavle-udgaven mangler sin SHA-fil, eller den er ikke gyldig.")
    case "no-smoke-test": return L("Tavle-udgaven har ikke bestået sin røgtest.")
    case "no-entry": return L("Tavle-udgaven mangler sin startfil.")
    case "no-packages": return L("Tavle-udgaven mangler sine egne pakker (node_modules).")
    case "old-node": return L("node er ældre end 22.5, som tavlen kræver.")
    default: return reason
    }
}

/// What «Whiteboard & TV» and its card on Oversigt show for a board. `notInstalled`: only the headline (`title`) and the
/// `reason` are drawn - no RUNNING/STOPPED row, no trash, no displays. `attention` is the card's orange mark: a board that is
/// installed and stopped has it, a board that is not installed never does (it is not a fault). `showsBoardRows`: whether the
/// board's own rows (its errors on «Fejl og advarsler», its recent calls on «Aktivitet») are shown - never for a board that is
/// not installed (a status.json left from an earlier installation must not put error rows in the panel).
struct BoardPresentation: Equatable {
    var notInstalled: Bool
    var title: String       // "" unless notInstalled
    var reason: String      // "" unless notInstalled
    var attention: Bool
    var showsBoardRows: Bool
}

/// N3: a board that is installed and not running stands on «Nu» with «Start tavlen» (the same start as F66) - never one that is not
/// installed (that is not a fault, and «Tjek igen» on «Tavle & TV» is the person's own) and never one that runs.
func boardNeedsStart(running: Bool, record: StarterRecord?) -> Bool { boardPresentation(running: running, record: record).attention }

/// F65 + F68: the board's state in ONE line - «3 tavler · på skærmen: Plan · 1 skærm forbundet» - or «Tavlen kører ikke.».
/// `editors`: the editor windows connected (status.json syncClients), `displays`: the screens (displayClients).
func boardStateLine(running: Bool, boards: Int, onScreen: String?, displays: Int, editors: Int) -> String {
    guard running else { return L("Tavlen kører ikke.") }
    let parts = [displays > 0 ? (displays == 1 ? L("1 skærm") : L("\(displays) skærme")) : nil,
                 editors > 0 ? (editors == 1 ? L("1 editor") : L("\(editors) editorer")) : nil].compactMap { $0 }
    return [boards == 1 ? L("1 tavle") : L("\(boards) tavler"), L("på skærmen: \(onScreen.flatMap { $0.isEmpty ? nil : $0 } ?? L("intet"))"),
            parts.isEmpty ? L("intet forbundet") : L("\(parts.joined(separator: L(" og "))) forbundet")].joined(separator: " · ")
}
/// F65: the pill's word.
func boardStateWord(running: Bool) -> String { running ? L("KØRER") : L("STOPPET") }
/// F66: the same action (Whiteboard.restart - it also starts a stopped board), named for what it does now.
func boardRestartTitle(running: Bool) -> String { running ? L("Genstart") : L("Start") }

func boardPresentation(running: Bool, record: StarterRecord?) -> BoardPresentation {
    switch boardInstall(running: running, record: record) {
    case .installed: return BoardPresentation(notInstalled: false, title: "", reason: "", attention: !running, showsBoardRows: true)
    case .notInstalled(let code, let reason):
        return BoardPresentation(notInstalled: true, title: boardNotInstalledTitle(), reason: boardNotInstalledReason(code: code, reason: reason), attention: false, showsBoardRows: false)
    }
}
