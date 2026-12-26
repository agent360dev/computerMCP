import Foundation

// «Chats og kø» (ejeren 20/11 ~15.1x: «… samler chats og kø i samme tab så der er overblik over hvad der kører, hvad der er
// inaktivt og hvad der venter os til at fortsætte, så kan du vise hvad der afventer os i toppen og aktive under så det kun er hvad
// der er behov for i starten, det ui skal opdateres så det ligner en rigtig kø og process»). The panel's half of ONE grouping:
// mcp-server/remote/overview.js queueGroup()/queueSpeech() is the voice's half (bridge_overview), and test/remote-panel-koe.mjs
// feeds both the same queue and compares order and counts. No state of its own: only what `cli.js overview --json` carries from
// chatOverview (B11's honest queue) - the state, a waiting approval, the current delivery and its receipts, waiting deliveries.
// Foundation only, so the test compiles THIS file with a harness and parses the CLI's JSON with the panel's own reader.
//
// No chat text beyond the chat's name and ONE line (the notification's rule): `line` comes from the gateway's queueLine (at most
// 100 characters) and is cut to one line again here.

/// The current delivery and B11's receipts (ms; 0 = not reached).
struct QueueTask: Equatable {
    let delivery: Int; let state: String; let since: Double
    let queued: Double, delivered: Double, started: Double, completed: Double, blocked: Double
}

/// What ChatGPT may do with the chat - Se, Sende or Vække (panel-overview.js chatPermissions): yes/no/unknown and the rule that said so.
struct QueueMay: Equatable { let name: String; let ok: Bool?; let rule: String; let why: String }
var queueMayKeys: [(key: String, name: String)] { [("see", L("Se")), ("send", L("Sende")), ("wake", L("Vække"))] }

struct QueueItem: Equatable, Identifiable {
    let id: String            // the session
    let chat: String, agent: String, registered: Bool
    let state: String         // chatOverview's key (needs, blocked, stuck, working, waiting, unknown, done, idle); "" unregistered
    let stateLabel: String
    let approval: String?, risk: String
    let task: QueueTask?
    let pending: Int          // deliveries waiting for it
    let process: String       // chatOverview's observed process (busy, idle, none, unknown)
    let since: Double         // when its newest message came (ms; 0 = none) - how long a «Venter på dig» row has waited
    let conversationAt: Double
    let line: String, action: String, next: String, owner: String
    var may: [QueueMay] = []  // Se, Sende, Vække - in that order
    /// Question 2 (the owner 30/11: the recommendation): an open chat OUTSIDE the bridge that waits for the owner in its own window
    /// (or hangs) - the same rule as ChatGPT's `not_registered.waiting_for_owner` (overview.js outsideBridge: queueGroup = waiting).
    /// Read from the row's `outside` (panel-overview.js); always false for a chat in the queue.
    var outsideWaits = false
}

enum QueueGroup: String, CaseIterable { case waiting, running, unknown, inactive, outside }

/// Question 1 (30/11), answered by the owner 1/12 22.0x with the recommendation: where does a chat stand whose state cannot be told?
///   true  - the owner's choice: in «Arbejder» with a grey UKENDT and its reason; the heading «Arbejder 3 + 1 ukendt»; when Claude Code's
///           process list cannot be read at all, one orange line on top of «Nu» says so. No fourth group.
///   false - the panel before: a fourth group «Ukendt tilstand», shown only when it has chats (open, with why).
/// ONE line to turn: queueGroups, the summary and the page read it; test/remote-panel-koe.mjs Q14 measures both outcomes.
let unknownStandsInRunning = true

/// chatOverview's states that are in progress (or stalled in progress) - overview.js QUEUE_RUNNING.
let queueRunningStates: Set<String> = ["blocked", "stuck", "working", "waiting"]
let queueLineMax = 100

/// overview.js queueGroup(), the same rule: «Venter på dig» = every chat the overview gives to ejeren (owner «ejeren»: a question,
/// a hung chat, a blocked or old delivery, a queue no postbud checks - review F1) and every approval that waits; «Kører» = in
/// progress; UKENDT (the chat's state cannot be told) = never counted as inactive (review F2); the rest inactive. A chat the bridge does not
/// know is outside the queue (no delivery can reach it).
func queueGroup(_ c: QueueItem) -> QueueGroup {
    guard c.registered else { return .outside }
    if c.state == "needs" || c.approval != nil || c.owner == "owner" { return .waiting }
    if queueRunningStates.contains(c.state) { return .running }
    if c.state == "unknown" { return .unknown }
    return .inactive
}

struct QueueGroups: Equatable {
    var waiting: [QueueItem] = [], running: [QueueItem] = [], unknown: [QueueItem] = [], inactive: [QueueItem] = [], outside: [QueueItem] = []
    /// Question 1 (unknownStandsInRunning, the owner 1/12): how many of `running` are UKENDT (they stand last in it, grey, with their reason)
    var unknownInRunning = 0
    func items(_ g: QueueGroup) -> [QueueItem] {
        switch g { case .waiting: waiting; case .running: running; case .unknown: unknown; case .inactive: inactive; case .outside: outside }
    }
    /// The tab's number: what waits for the owner.
    var badge: Int { waiting.count }
    /// The open chats outside the queue that wait for the owner (question 2) - in the overview's order.
    var outsideWaiting: [QueueItem] { outside.filter(\.outsideWaits) }
    /// Review 2/12 (fund 1): every chat that waits for the owner - in the queue, and the open ones outside it that wait in their own
    /// window. The sentence on top, the heading's «N chats» and the sidebar's number (NowLogic.swift nowBadge) all count THESE.
    var waitingForOwner: Int { waiting.count + outsideWaiting.count }
    /// F52: «2 venter på dig · 3 arbejder · 9 inaktive» (« · N ukendt» when there are). Question 1 (the owner 1/12): «3 arbejder +
    /// 1 ukendt». The voice's first line (overview.js queueSpeech `short`, «kører» for «arbejder») has the same numbers, but names the
    /// open chats outside the bridge that wait apart («heraf N kræver dig») - here they are in the first number.
    var summary: String { summary(taps: 0) }
    /// The sentence on top of «Nu». `taps` = the presses in «Venter på dig» (NowLogic.swift nowTaps): with them the first number IS
    /// the sidebar's number on «Nu» - ONE number for what waits for the owner. Review 2/12 (fund 1): before, a chat outside the queue
    /// that waited was in the sidebar's number and had sound, while this sentence said «0 venter på dig».
    func summary(taps: Int) -> String {
        L("\(max(0, taps) + waitingForOwner) venter på dig · \(running.count - unknownInRunning) arbejder")
            + (unknownInRunning > 0 ? L(" + \(unknownInRunning) ukendt") : unknown.isEmpty ? "" : L(" · \(unknown.count) ukendt")) + L(" · \(inactive.count) inaktive")
    }
    /// N4: «NÆSTE» = the first chat in «Venter på dig» in the overview's order (question 4: the order the voice reads aloud).
    var next: QueueItem? { waiting.first }
}

/// Every row in exactly one group, in the order the overview gave them (chatOverview's: most urgent first, then the oldest).
/// Question 1: with `unknownInRunning` (the constant above) a chat that cannot be told stands in «Arbejder», after those that work.
func queueGroups(_ items: [QueueItem], unknownInRunning: Bool = unknownStandsInRunning) -> QueueGroups {
    var g = QueueGroups(), unknown: [QueueItem] = []
    for c in items {
        switch queueGroup(c) {
        case .waiting: g.waiting.append(c); case .running: g.running.append(c); case .unknown: unknown.append(c)
        case .inactive: g.inactive.append(c); case .outside: g.outside.append(c)
        }
    }
    if unknownInRunning { g.running += unknown; g.unknownInRunning = unknown.count } else { g.unknown = unknown }
    return g
}

/// Review 2/12 (fund 7): the number in front of a row in «Arbejder» is its place among the chats that WORK - 1..n without gaps. A chat
/// whose state cannot be told (UKENDT; it stands in the group, grey - question 1) gets NO number (nil): the heading counts it apart
/// («Arbejder 3 + 1 ukendt») and the voice numbers only those that work, so «4» in front of it read as «it becomes number four».
func queueRunningNumbers(_ running: [QueueItem]) -> [Int?] {
    var n = 0
    return running.map { c -> Int? in
        if queueGroup(c) == .unknown { return nil }
        n += 1; return n
    }
}

/// F59: a delivery's whole chain (sendt → modtaget → i gang → færdig/blokeret) only where it shows where something stopped - a
/// blocked delivery. Otherwise the step stands in words on the row («modtaget 14.01»).
func queueShowsChain(_ t: QueueTask) -> Bool { t.state == "blocked" }

/// F63 + question 2: the ONE folded line under the groups for the open chats outside the bridge - «2 åbne chats står uden for køen»,
/// and how many of them wait for the owner (it opens by itself then, so one that waits is never folded away).
func queueOutsideTitle(open: Int, waiting: Int) -> String {
    (open == 1 ? L("1 åben chat står uden for køen") : L("\(open) åbne chats står uden for køen")) + (waiting > 0 ? L(" · \(waiting) venter på dig") : "")
}
func queueOutsideStartsOpen(_ g: QueueGroups) -> Bool { !g.outsideWaiting.isEmpty }

/// What is open when the page is shown: what waits for the owner, what runs, and what cannot be decided; the inactive and the
/// unregistered are folded (with their number) - «så det kun er hvad der er behov for i starten».
func queueStartsOpen(_ g: QueueGroup) -> Bool { g == .waiting || g == .running || g == .unknown }

/// gl-2e's review 20/11: the same red «✕ Se · Sende · Vække - Remote er ikke tændt» stood on EVERY row. What most chats share
/// (the same answer and the same rule) is said ONCE above the list - its reason already stands in the header («Remote fra: …»,
/// «Terminal-adgang fra», «postbuddet tjekker ikke køen», «ingen forbindelse»). A row shows its own only where it differs.
/// Per item (Se, Sende, Vække) the answer a real majority shares - at least 2 chats AND more than half (review F6: one chat's own
/// reason, or a 1-1 tie, is never «what most chats share»); nil where there is none.
func queueCommonMay(_ items: [QueueItem]) -> [QueueMay?] {
    queueMayKeys.indices.map { i in
        var count: [String: Int] = [:], first: [String: QueueMay] = [:], order: [String] = []
        for c in items where i < c.may.count {
            let m = c.may[i], k = "\(m.ok.map { $0 ? "ja" : "nej" } ?? "?")|\(m.rule)"
            if first[k] == nil { first[k] = m; order.append(k) }
            count[k, default: 0] += 1
        }
        guard let k = order.max(by: { count[$0]! < count[$1]! }), let n = count[k], n >= 2, n * 2 > items.count else { return nil }
        return first[k]
    }
}
/// Does this row's Se / Sende / Vække differ from what most chats share (or is there nothing shared)? Then the row shows its own,
/// with its reason as text.
func queueShowsMay(_ c: QueueItem, _ common: [QueueMay?]) -> Bool {
    c.may.indices.contains { i in
        guard i < common.count, let m = common[i] else { return true }
        return c.may[i].ok != m.ok || c.may[i].rule != m.rule
    }
}
/// The line above the list, only when the shared answer refuses something (nothing to say when ChatGPT may do all three).
func queueCommonRefuses(_ common: [QueueMay?]) -> Bool { common.contains { $0 != nil && $0!.ok != true } }
/// «Alle chats:» when every chat shares it, «De fleste chats:» only when a real majority (≥ 2, more than half) does and some
/// differ (review F6), nil when nothing shared is refused.
func queueCommonLabel(_ items: [QueueItem], _ common: [QueueMay?]) -> String? {
    guard queueCommonRefuses(common) else { return nil }
    return queueCommonEvery(items, common) ? L("Alle chats:") : L("De fleste chats:")
}
/// Whether EVERY chat shares what is shared (else only a real majority does - review F6).
func queueCommonEvery(_ items: [QueueItem], _ common: [QueueMay?]) -> Bool {
    common.indices.allSatisfy { i in common[i] == nil || items.allSatisfy { i < $0.may.count && $0.may[i].ok == common[i]!.ok && $0.may[i].rule == common[i]!.rule } }
}
/// The rules the header line already names («Remote fra: …», «Terminal-adgang fra», «ingen forbindelse», «forbindelser: … [read]»,
/// «postbuddet tjekker ikke køen», «proceslisten kunne ikke læses»). A shared refusal with another rule has its reason written out.
let queueHeaderRules: Set<String> = ["remote-off", "terminal-off", "no-connection", "no-execute-connection", "nothing-can-start", "process-list-unknown"]
func queueCommonWhy(_ common: [QueueMay?]) -> String {
    var seen = Set<String>()
    return common.compactMap { $0 }.filter { $0.ok != true && !queueHeaderRules.contains($0.rule) && seen.insert($0.rule).inserted }
        .map { "\($0.name): \(queueOneLine($0.why))" }.joined(separator: " · ")
}

/// One step of a delivery: sendt → modtaget → i gang → færdig (or blokeret - B11's end states).
struct QueueStep: Equatable { let name: String; let at: Double; let reached: Bool; let blocked: Bool }

/// The delivery as a process: each step reached by B11's state (chatOverview's lifecycle) or by its receipt; a blocked delivery ends
/// in «blokeret» after the last step it reached.
func queueSteps(_ t: QueueTask) -> [QueueStep] {
    let order = ["queued": 0, "delivered": 1, "started": 2, "completed": 3]
    let at = order[t.state] ?? -1
    let blocked = t.state == "blocked"
    return [QueueStep(name: L("sendt"), at: t.queued, reached: true, blocked: false),
            QueueStep(name: L("modtaget"), at: t.delivered, reached: at >= 1 || t.delivered > 0, blocked: false),
            QueueStep(name: L("i gang"), at: t.started, reached: at >= 2 || t.started > 0, blocked: false),
            blocked ? QueueStep(name: L("blokeret"), at: t.blocked, reached: true, blocked: true)
                    : QueueStep(name: L("færdig"), at: t.completed, reached: at >= 3, blocked: false)]
}

/// «12 min», «2 t 5 min», «3 døgn» - overview.js queueWaited(), the same words.
func queueWaited(sinceMs: Double, nowMs: Double) -> String {
    guard sinceMs > 0 else { return "" }
    let m = max(0, Int((nowMs - sinceMs) / 60_000 + 0.5))
    if m < 1 { return L("under 1 min") }
    if m < 60 { return L("\(m) min") }
    if m < 48 * 60 { return L("\(m / 60) t") + (m % 60 > 0 ? L(" \(m % 60) min") : "") }
    return L("\(Int((Double(m) / 1440).rounded())) døgn")
}

/// One line, at most `max` characters (whitespace and line breaks become one space).
func queueOneLine(_ s: String, _ max: Int = queueLineMax) -> String {
    let t = s.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
    return t.count > max ? String(t.prefix(max - 1)) + "…" : t
}

/// The CLI's chats, read leniently (a field the gateway adds or renames later never stops the page from drawing).
func queueItems(fromOverview d: [String: Any]) -> [QueueItem] {
    ((d["chats"] as? [String: Any] ?? [:])["list"] as? [[String: Any]] ?? []).compactMap(queueItem)
}

/// One row of the CLI's `chats.list` (panel-overview.js), as the page reads it. nil without a session id.
func queueItem(_ r: [String: Any]) -> QueueItem? {
    func s(_ v: Any?) -> String { v as? String ?? "" }
    func n(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? 0 }
    guard let sid = r["session"] as? String, !sid.isEmpty else { return nil }
    let registered = r["registered"] as? Bool ?? false
    // question 2: a chat outside the bridge carries `outside` (its state as ChatGPT's not_registered computes it, ONE line, since when
    // it waits) instead of `queue` - read the same way, so its line obeys the same rule (≤ 100 characters, one line)
    let o = registered ? nil : r["outside"] as? [String: Any]
    let outsideWaits = o?["waits"] as? Bool ?? false
    let q = r["queue"] as? [String: Any] ?? o ?? [:]
    let a = q["approval"] as? [String: Any]
    var task: QueueTask? = nil
    if let t = q["task"] as? [String: Any], let id = (t["delivery"] as? NSNumber)?.intValue {
        let at = t["at"] as? [String: Any] ?? [:]
        task = QueueTask(delivery: id, state: s(t["state"]), since: n(t["since"]), queued: n(at["queued"]), delivered: n(at["delivered"]),
                         started: n(at["started"]), completed: n(at["completed"]), blocked: n(at["blocked"]))
    }
    return QueueItem(id: sid, chat: queueOneLine(s(r["chat"]), 60), agent: s(r["agent"]), registered: registered,
                     state: s(r["state"]), stateLabel: outsideWaits && !s(o?["label"]).isEmpty ? s(o?["label"]) : s(r["stateLabel"]),
                     approval: registered ? (a?["id"] as? String).flatMap { $0.isEmpty ? nil : $0 } : nil,
                     risk: s(a?["risk"]), task: task, pending: Int(n(r["pending"])), process: s(q["process"]).isEmpty ? s(r["process"]) : s(q["process"]),
                     since: n(q["since"]), conversationAt: n(q["conversationAt"]), line: queueOneLine(s(q["line"])),
                     action: queueOneLine(s(q["action"])), next: queueOneLine(s(q["next"])), owner: s(q["owner"]),
                     may: queueMayKeys.map { k in
                         let m = (r["may"] as? [String: Any] ?? [:])[k.key] as? [String: Any]
                         return QueueMay(name: k.name, ok: m?["ok"] as? Bool, rule: s(m?["rule"]), why: s(m?["why"]))
                     }, outsideWaits: outsideWaits)
}
