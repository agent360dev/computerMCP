import Foundation

// «Fejl og advarsler» (ejeren 20/11 ~15.1x: «samle fejl og fejlfinding og advarsler i én tab»): the three old pages' rows on one
// page - nothing dropped, nothing counted twice. Foundation only, so test/remote-panel-fejl.mjs compiles THIS file with a harness and
// measures it against the three sources.
//
// Sources (unchanged): the log monitor's alerts (alerts.json, Alerts.swift), the diagnosis (`cli.js diagnose --json`, DiagStore)
// and the errors the gateway and the whiteboard service keep in their status.json (the old «Fejl» page: both merged, newest 30).
//
// Øverst, «Kræver handling» (the tab's number is exactly these rows):
//   - every alert not acknowledged;
//   - every diagnosis check at level «error» - except the check «alerts», which only counts the alerts above again;
//   - every error from the last 15 minutes: the diagnosis' own rule for an error that still stands (diagnose.js: «Date.now() - e.at
//     < 15 * 60_000»; the tunnel's routine noise never reaches the list - tunnel.js drops it before status.error).
// Nedenunder: the rest of the diagnosis in its own order (ok, warn, and the «alerts» check), older errors, acknowledged alerts.

struct IssueAlert: Equatable { let id: String; let severity: String; let summary: String; let at: Double; let count: Int; let acked: Bool }
/// `check` is diagnose.js' own id (gateway, tunnel, alerts, error …); `n` its place in the diagnosis.
struct IssueCheck: Equatable { let n: Int; let check: String; let level: String; let title: String; let detail: String; let fix: String }
struct IssueError: Equatable { let id: String; let at: Double; let title: String; let detail: String }

enum IssueRow: Equatable, Identifiable {
    case alert(IssueAlert), check(IssueCheck), error(IssueError)
    /// One id per source row, unique across the page.
    var id: String {
        switch self { case .alert(let a): "alert:\(a.id)"; case .check(let c): "check:\(c.n)"; case .error(let e): "error:\(e.id)" }
    }
}

/// An error this new is still standing (diagnose.js' 15 minutes).
let issueStandingMs = 15.0 * 60_000

struct IssuesPage: Equatable {
    var action: [IssueRow] = []       // «Kræver handling»
    var diagnosis: [IssueRow] = []    // «Fejlfinding»: the checks not above, in the diagnosis' order
    var older: [IssueRow] = []        // «Ældre fejl»
    var acked: [IssueRow] = []        // «Kvitterede advarsler»
    var diagnosisLoaded = false
    /// The tab's number: the rows in «Kræver handling» - each counted once.
    var badge: Int { action.count }
    var all: [IssueRow] { action + diagnosis + older + acked }
    var openAlerts: Int { action.filter { if case .alert = $0 { return true } else { return false } }.count }
    /// F76 (the panel simplification): «Fejlfinding» shows the checks that are NOT ok; the ok ones fold into «N tjek er ok» - each
    /// check still in exactly one of the two, in the diagnosis' order.
    var diagnosisNotOk: [IssueRow] { diagnosis.filter { !issueIsOk($0) } }
    var diagnosisOk: [IssueRow] { diagnosis.filter(issueIsOk) }
    /// N1: the HIGH alerts not acknowledged - they also stand on «Nu», in «Venter på dig» (the same rows as on top here).
    var highAlerts: [IssueAlert] { action.compactMap { if case .alert(let a) = $0, a.severity == "HIGH" { return a } else { return nil } } }
}

private func issueIsOk(_ r: IssueRow) -> Bool { if case .check(let c) = r { return c.level == "ok" } else { return false } }

/// Every source row on exactly one place of the page. `errors` newest first (as the old «Fejl» page showed them); `checks` nil = the
/// diagnosis has not answered yet.
func issuesPage(alerts: [IssueAlert], checks: [IssueCheck]?, errors: [IssueError], nowMs: Double) -> IssuesPage {
    var p = IssuesPage()
    p.diagnosisLoaded = checks != nil
    for a in alerts where !a.acked { p.action.append(.alert(a)) }
    for c in checks ?? [] {
        if c.level == "error" && c.check != "alerts" { p.action.append(.check(c)) } else { p.diagnosis.append(.check(c)) }
    }
    for e in errors {
        if nowMs - e.at < issueStandingMs { p.action.append(.error(e)) } else { p.older.append(.error(e)) }
    }
    for a in alerts where a.acked { p.acked.append(.alert(a)) }
    return p
}

// F5 (sider 18/12): «Kvittér» in an alert row on «Nu» acknowledges exactly that alert. This file knows no files and no stores (the fejl
// test compiles it alone): `Alerts.shared` (Alerts.swift) hangs the real writer here, the app's own `acknowledgeAll` format.
var alertAcknowledger: ((String) -> Void)?
func acknowledgeAlert(_ id: String) { alertAcknowledger?(id) }

// MARK: - «Alle kald» (A2, ejeren 21/12 kl. 11.22: «et overblik inden i fejl og advarsler der viser alle requests der kommer så vi kan se
// hvad der sendes frem og tilbage for computermcp»)
//
// One row per call the gateway has answered: who (program), which tool, how it ended, when, how long, and how many bytes went in and out.
// Never the call's content: a row has no field that could hold it (the gateway's `detail` is made from the tool's arguments), and the
// copied report is made from these rows alone. Foundation only and no L(): test/remote-panel-fejl.mjs compiles this file by itself, so the
// words are NavigationLogic.swift's (callFilterTitle) and IssuesView.swift's.

enum CallGroup: String, Equatable { case chatgpt, claude, lokal, andet }

struct CallRow: Equatable, Identifiable {
    let id: String
    let at: Double             // ms since 1970
    let program: String        // what is shown: the platform's name when the gateway knows it, else the name the client gave itself
    let group: CallGroup
    let tool: String
    let outcome: String        // "ok", "refused", "error" - or what the gateway wrote
    let ms: Double?            // how long the call took (nil = not said)
    let bytesIn: Int?          // the arguments' size (nil = not said)
    let bytesOut: Int?         // the answer's size (nil = not said)
}

/// «Langsomme»: a call that took this long or longer (cli.js says «still reading …» after the same 5 s, so nobody takes the wait for a hang).
let slowCallMs = 5000.0

/// A client the gateway knows (status.json `clients`): its id, the name it gave itself and the platform the gateway named from the
/// registration's callback addresses (`kind`: ChatGPT, Claude, Claude Code, Cursor / Grok Bot, Other client; «client» = not said).
struct KnownClient: Equatable { let id: String; let name: String; let kind: String }

/// The platform behind a call. `recent` carries the name the client gave itself (`client`), and from D11 on perhaps its id: the id finds
/// the client exactly; a name finds it only when every client of that name has the SAME platform (any client can call itself «ChatGPT»,
/// so a name two platforms share tells nothing). The name itself is never taken for the platform.
func platformFor(clientId: String?, client: String?, clients: [KnownClient]) -> String? {
    func said(_ k: String) -> String? { k.isEmpty || k == "client" ? nil : k }
    if let id = clientId ?? client, let hit = clients.first(where: { $0.id == id }) { return said(hit.kind) }
    guard let n = client else { return nil }
    let kinds = Set(clients.filter { $0.name == n }.map(\.kind))
    return kinds.count == 1 ? said(kinds.first!) : nil
}

/// One call from the plain fields Panel.swift's Row carries. The program is the PLATFORM (`platform` when the caller says it, else
/// platformFor) - never the name the client gave itself. «Claude Code» and «Cursor / Grok Bot» are loopback programs on this Mac: «Lokal».
func callRow(id: String, at: Double, client: String?, clientId: String?, platform: String?, tool: String?, outcome: String?,
             ms: Double?, argBytes: Int?, resBytes: Int?, clients: [KnownClient]) -> CallRow {
    let known = platform ?? platformFor(clientId: clientId, client: client, clients: clients)
    let group: CallGroup
    switch known {
    case "ChatGPT"?: group = .chatgpt
    case "Claude"?: group = .claude
    case "Claude Code"?, "Cursor / Grok Bot"?: group = .lokal
    default: group = .andet
    }
    return CallRow(id: id, at: at, program: known ?? client ?? "?", group: group, tool: tool ?? "?", outcome: outcome ?? "?",
                   ms: ms, bytesIn: argBytes, bytesOut: resBytes)
}

/// The filters, in the order they are drawn: all · outcome other than ok · ChatGPT · Claude · local · slow.
let callFilterIds = ["alle", "udfald", "chatgpt", "claude", "lokal", "langsomme"]

func callMatches(_ filter: String, _ c: CallRow) -> Bool {
    switch filter {
    case "udfald": return c.outcome != "ok"
    case "chatgpt": return c.group == .chatgpt
    case "claude": return c.group == .claude
    case "lokal": return c.group == .lokal
    case "langsomme": return (c.ms ?? 0) >= slowCallMs
    default: return true
    }
}

/// The rows under a filter, newest first (equal times keep the order they came in).
func callList(_ rows: [CallRow], filter: String) -> [CallRow] {
    rows.enumerated().filter { callMatches(filter, $0.element) }
        .sorted { $0.element.at != $1.element.at ? $0.element.at > $1.element.at : $0.offset < $1.offset }.map { $0.element }
}

/// How many rows each filter shows (the number beside its name).
func callCounts(_ rows: [CallRow]) -> [String: Int] {
    Dictionary(uniqueKeysWithValues: callFilterIds.map { f in (f, rows.filter { callMatches(f, $0) }.count) })
}

// The unit words are bound here, not written inside a `return "…"`: test/i18n-panel.mjs (I1) reads a returned text with two letters as untranslated.
private let unitKB = "KB", unitMB = "MB", unitMs = "ms"
private func oneDecimal(_ x: Double, danish: Bool) -> String {
    let s = String(format: "%.1f", x)
    return danish ? s.replacingOccurrences(of: ".", with: ",") : s
}

/// «0,2 KB» · «3,1 KB» · «1,5 MB» · «42 B» · «–» (not said). 1 KB = 1000 B; a size under 100 B is shown in bytes.
func callSizeText(_ bytes: Int?, danish: Bool) -> String {
    guard let b = bytes else { return "–" }
    if b < 100 { return "\(b) B" }
    if b < 1_000_000 { return "\(oneDecimal(Double(b) / 1000, danish: danish)) \(unitKB)" }
    return "\(oneDecimal(Double(b) / 1_000_000, danish: danish)) \(unitMB)"
}

/// «12 ms» · «0,4 s» · «12,3 s» · «–» (not said). Under 100 ms it is milliseconds, so a fast call is not «0,0 s».
func callDurationText(_ ms: Double?, danish: Bool) -> String {
    guard let m = ms else { return "–" }
    if m < 100 { return "\(Int(m.rounded())) \(unitMs)" }
    return "\(oneDecimal(m / 1000, danish: danish)) s"
}

/// «Kopiér som fejlrapport»: the rows as shown, metadata only, in English (it goes to a person who reads the bug report). Time in UTC.
func callsReport(_ rows: [CallRow], filter: String, nowMs: Double) -> String {
    let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime]
    func t(_ ms: Double) -> String { iso.string(from: Date(timeIntervalSince1970: ms / 1000)) }
    var out = ["Computer MCP - call report (metadata only: no call content)", "Made: \(t(nowMs)) · filter: \(filter) · calls: \(rows.count) (newest first)",
               "time | program | tool | outcome | duration | in | out"]
    for c in rows {
        out.append([t(c.at), c.program, c.tool, c.outcome, callDurationText(c.ms, danish: false), callSizeText(c.bytesIn, danish: false),
                    callSizeText(c.bytesOut, danish: false)].joined(separator: " | "))
    }
    return out.joined(separator: "\n")
}
