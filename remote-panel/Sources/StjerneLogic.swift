import Foundation

// A4: the star card at the bottom of «Nu». All the rule and all the words live here; nothing is sent anywhere.
// The counts are read from two local files (written by the server), the owner's answer is kept in one small local file.

let stjerneStarURL = "https://github.com/agent360dev/computerMCP"
let stjerneWishURL = "https://github.com/agent360dev/computerMCP/issues/new?template=idea.yml"
let stjerneFirstAtCalls = 50
let stjerneMinDays = 2
let stjerneSecondAtCalls = 500
let stjerneUsageLocalFile = "usage-local.json"
let stjerneUsageRemoteFile = "usage-remote.json"
let stjerneKeyCalls = "okCalls"
let stjerneKeyDays = "days"
let stjerneStateFile = "stjerne-kort.json"

struct StjerneCounts: Equatable { let calls: Int; let days: Int }

/// A JSON number that counts: not a bool, not text, finite, not negative, below 1e12.
private func stjerneNumber(_ v: Any?) -> Int? {
    guard let n = v as? NSNumber else { return nil }
    if CFGetTypeID(n) == CFBooleanGetTypeID() { return nil }
    let d = n.doubleValue
    guard d.isFinite, d >= 0, d < 1e12 else { return nil }
    return Int(d)
}

func stjerneCounts(files: [Data]) -> StjerneCounts? {
    var calls = 0
    var days = Set<String>()
    var any = false
    for data in files {
        guard let obj = try? JSONSerialization.jsonObject(with: data),
              let dict = obj as? [String: Any],
              let n = stjerneNumber(dict[stjerneKeyCalls]) else { continue }
        any = true
        calls += n
        if let list = dict[stjerneKeyDays] as? [Any] {
            for item in list { if let s = item as? String, !s.isEmpty { days.insert(s) } }
        }
    }
    return any ? StjerneCounts(calls: calls, days: days.count) : nil
}

struct StjerneState: Equatable {
    var noThanks = false
    var starred = false
    var notNowCount = 0
    var notNowAtCalls = 0
    var missingClosed = false
}

func stjerneLoadState(at url: URL) -> StjerneState {
    guard FileManager.default.fileExists(atPath: url.path) else { return StjerneState() }
    guard let data = try? Data(contentsOf: url),
          let obj = try? JSONSerialization.jsonObject(with: data),
          let dict = obj as? [String: Any] else { return StjerneState(noThanks: true) }
    var s = StjerneState()
    if let b = dict["noThanks"] as? Bool { s.noThanks = b }
    if let b = dict["starred"] as? Bool { s.starred = b }
    if let n = dict["notNowCount"] as? Int { s.notNowCount = max(0, n) }
    if let n = dict["notNowAtCalls"] as? Int { s.notNowAtCalls = max(0, n) }
    if let b = dict["missingClosed"] as? Bool { s.missingClosed = b }
    return s
}

@discardableResult
func stjerneSaveState(_ s: StjerneState, to url: URL) -> Bool {
    var dict: [String: Any] = ["noThanks": s.noThanks, "starred": s.starred,
                               "notNowCount": s.notNowCount, "notNowAtCalls": s.notNowAtCalls]
    if s.missingClosed { dict["missingClosed"] = true }
    do {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let data = try JSONSerialization.data(withJSONObject: dict, options: [.sortedKeys])
        try data.write(to: url, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        return true
    } catch { return false }
}

func stjerneAfterMissingClosed(_ s: StjerneState) -> StjerneState {
    var n = s
    n.missingClosed = true
    return n
}

/// The server's own rule for hints (mcp-server/stjerne.js): COMPUTER_MCP_NO_HINTS=1 or CI set = no hints.
func stjerneHintsOff(_ env: [String: String]) -> Bool {
    env["COMPUTER_MCP_NO_HINTS"] == "1" || !(env["CI"] ?? "").isEmpty
}

func stjerneAfterNotNow(_ s: StjerneState, calls: Int) -> StjerneState {
    var n = s
    n.notNowCount = s.notNowCount + 1
    n.notNowAtCalls = max(0, calls)
    return n
}

func stjerneAfterNoThanks(_ s: StjerneState) -> StjerneState { var n = s; n.noThanks = true; return n }
func stjerneAfterStar(_ s: StjerneState) -> StjerneState { var n = s; n.starred = true; return n }

enum StjerneCard: Equatable { case hidden; case ask(calls: Int) }

func stjerneCard(counts: StjerneCounts?, highUnacked: Int, state: StjerneState,
                 env: [String: String] = ProcessInfo.processInfo.environment) -> StjerneCard {
    guard !stjerneHintsOff(env), let c = counts, !state.noThanks, !state.starred, highUnacked <= 0, c.days >= stjerneMinDays else { return .hidden }
    switch state.notNowCount {
    case 0: return c.calls >= stjerneFirstAtCalls ? .ask(calls: c.calls) : .hidden
    case 1: return c.calls >= max(stjerneSecondAtCalls, state.notNowAtCalls + stjerneFirstAtCalls) ? .ask(calls: c.calls) : .hidden
    default: return .hidden
    }
}

func stjerneCardText(calls: Int) -> String {
    L("Computer MCP har klaret \(calls) kald for dig. En stjerne hjælper andre med at finde det.")
}
func stjerneStarLabel() -> String { L("Giv en stjerne") }
func stjerneNotNowLabel() -> String { L("Måske senere") }
func stjerneNoThanksLabel() -> String { L("Nej tak") }
func stjerneMissingLabel() -> String { L("Hvad mangler?") }
