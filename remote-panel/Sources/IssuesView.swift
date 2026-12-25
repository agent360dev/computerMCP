import SwiftUI

// «Fejl og advarsler» (ejeren 20/11 ~15.1x): the old pages «Fejl», «Fejlfinding» and «Advarsler» on one page. Which row goes where
// (and the tab's number) is IssuesLogic.swift; this file reads the three sources as before and draws them.
// A2 (ejeren 21/12 kl. 11.22): a second tab «Alle kald» - every call to and from the gateway, from `recent` in status.json (the old
// «Seneste aktivitet» under «Mere» is this tab now). The rows and the report are IssuesLogic.swift's; a row never carries the call's content.

/// The old «Fejl» page's rows: the gateway's and the whiteboard service's errors, newest first, at most 30 (App.swift merged()).
@MainActor func currentErrorRows() -> [Row] {
    Array((Panel.shared.snap.errors + Whiteboard.shared.snap.shownErrors).sorted { $0.at > $1.at }.prefix(30))   // #1200: none from a board that is not installed
}

/// The page now, from the three sources - the sidebar's number and the page are made from this one call.
@MainActor func currentIssues() -> IssuesPage {
    let diag = DiagStore.shared
    return issuesPage(
        alerts: Alerts.shared.items.map { IssueAlert(id: $0.id, severity: $0.severity, summary: $0.summary, at: $0.at, count: $0.count, acked: $0.acked) },
        checks: diag.loaded ? diag.checks.enumerated().map { IssueCheck(n: $0.offset, check: $0.element.check, level: $0.element.level, title: $0.element.title,
                                                                         detail: $0.element.detail, fix: $0.element.fix) } : nil,
        errors: currentErrorRows().map { IssueError(id: $0.id, at: $0.at, title: $0.title, detail: $0.detail) },
        nowMs: Double(nowMs()))
}

private let clock: DateFormatter = { let f = DateFormatter(); f.dateFormat = "HH:mm:ss"; return f }()

struct IssuesView: View {
    @ObservedObject private var alerts = Alerts.shared
    @ObservedObject private var diag = DiagStore.shared
    @ObservedObject private var panel = Panel.shared
    @ObservedObject private var wb = Whiteboard.shared
    @State private var showOlder = false
    @State private var showAcked = false
    @State private var showOk = false
    @State private var tab: IssuesTab = .handling   // opens on what needs action, as before
    /// A3: «Meld det» - the issue's text, shown before GitHub opens (HjaelpPreview, Hjaelp.swift)
    @State private var report: HjaelpIssue?

    var body: some View {
        Section {
            Picker("", selection: $tab) { ForEach(IssuesTab.allCases) { Text($0.title).tag($0) } }.pickerStyle(.segmented).labelsHidden()
        }
        if tab == .handling { handling } else { AllCallsView() }
    }

    @ViewBuilder private var handling: some View {
        let p = currentIssues()
        Section {
            if p.action.isEmpty { Text(L("Intet kræver handling.")).foregroundStyle(.secondary) }
            ForEach(p.action) { row($0) }
            if p.openAlerts > 0 { Button(L("Kvittér alle advarsler (\(p.openAlerts))")) { alerts.acknowledgeAll() } }
        } header: { Text(L("Kræver handling (\(p.badge))")) }
        // F76 (0.5.5): the checks that are not ok; the ok ones folded into «N tjek er ok» (IssuesLogic: each check in exactly one)
        Section(L("Fejlfinding")) {
            if !p.diagnosisLoaded { Text(L("Tjekker…")).foregroundStyle(.secondary) }
            ForEach(p.diagnosisNotOk) { row($0) }
            if !p.diagnosisOk.isEmpty {
                DisclosureGroup(isExpanded: $showOk) {
                    ForEach(p.diagnosisOk) { row($0) }
                } label: { Text(p.diagnosisOk.count == 1 ? L("1 tjek er ok") : L("\(p.diagnosisOk.count) tjek er ok")) }
            }
        }
        Section {
            DisclosureGroup(isExpanded: $showOlder) {
                if p.older.isEmpty { Text(L("Ingen ældre fejl.")).foregroundStyle(.secondary) }
                ForEach(p.older) { row($0) }
            } label: { Text(L("Ældre fejl (\(p.older.count))")) }
            DisclosureGroup(isExpanded: $showAcked) {
                if p.acked.isEmpty { Text(L("Ingen kvitterede advarsler.")).foregroundStyle(.secondary) }
                ForEach(p.acked) { row($0) }
            } label: { Text(L("Kvitterede advarsler (\(p.acked.count))")) }
        }
        .sheet(item: $report) { issue in HjaelpPreview(issue: issue) { report = nil } }
    }

    /// A3: every alert and error, and every check that is not ok, gets «Meld det» - the issue carries the row's type, the version and
    /// macOS, never the row's text (HjaelpLogic.swift).
    @ViewBuilder private func row(_ r: IssueRow) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            rowContent(r)
            if hjaelpCanReport(r) {
                Button(L("Meld det")) { report = hjaelpFaultIssue(hjaelpFault(r), facts: hjaelpFactsNow()) }.font(.caption)
            }
        }
    }

    @ViewBuilder private func rowContent(_ r: IssueRow) -> some View {
        switch r {
        case .alert(let a):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(a.severity.alertSeverityShown).font(.caption.monospaced().weight(.bold)).foregroundStyle(a.severity == "HIGH" ? .red : a.severity == "MEDIUM" ? .orange : .secondary)
                    .frame(width: 58, alignment: .leading)
                Text(a.summary.alertSummaryShown + (a.count > 1 ? "  ×\(a.count)" : "")).font(.callout).foregroundStyle(a.acked ? .secondary : .primary)
                Spacer()
                // #234: a fixed time - a .relative text redraws itself every second
                Text(Date(timeIntervalSince1970: a.at / 1000), format: .dateTime.day().month().hour().minute()).font(.caption).foregroundStyle(.secondary)
            }
        case .check(let c):
            VStack(alignment: .leading, spacing: 2) {
                Label(c.title, systemImage: c.level == "ok" ? "checkmark.circle.fill" : c.level == "warn" ? "exclamationmark.triangle.fill" : "xmark.octagon.fill")
                    .foregroundStyle(c.level == "ok" ? Color.green : c.level == "warn" ? Color.orange : Color.red)
                if !c.detail.isEmpty { Text(c.detail).font(.caption).foregroundStyle(.secondary).lineLimit(2).textSelection(.enabled) }
                if !c.fix.isEmpty { Text("→ \(c.fix)").font(.caption) }
            }
        case .error(let e):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(clock.string(from: Date(timeIntervalSince1970: e.at / 1000))).foregroundStyle(.secondary)
                Image(systemName: "exclamationmark.circle").foregroundStyle(.orange)
                VStack(alignment: .leading, spacing: 1) {
                    Text(e.title)
                    if !e.detail.isEmpty { Text(e.detail).foregroundStyle(.secondary).lineLimit(2) }
                }
            }
            .font(.caption.monospaced())
        }
    }
}

/// The calls the page shows: the gateway's `recent` and the whiteboard service's, as plain rows (IssuesLogic.swift callRow). A whiteboard
/// row carries its own «actor · tool» and outcome (Whiteboard.swift), and has no sizes. A gateway row without a tool is «?», not its title
/// (the title is «client · tool», so the client would stand twice).
@MainActor func currentCallRows() -> [CallRow] {
    let known = Panel.shared.snap.clients.map { KnownClient(id: $0.id, name: $0.name, kind: $0.kind) }
    let gateway = Panel.shared.snap.recent.map {
        callRow(id: $0.id, at: $0.at, client: $0.client, clientId: $0.clientId, platform: nil, tool: $0.tool,
                outcome: $0.outcome ?? ($0.ok ? "ok" : "error"), ms: $0.ms, argBytes: $0.argBytes, resBytes: $0.resBytes, clients: known)
    }
    let board = Whiteboard.shared.snap.shownRecent.map {
        callRow(id: $0.id, at: $0.at, client: L("Tavle"), clientId: nil, platform: L("Tavle"), tool: $0.tool ?? $0.title,
                outcome: $0.outcome ?? ($0.ok ? "ok" : "error"), ms: nil, argBytes: nil, resBytes: nil, clients: [])
    }
    return gateway + board
}

/// «Alle kald»: the filters, the rows (time · program → tool, size in → outcome, how long ← size out), what the copy contains, and the button.
struct AllCallsView: View {
    @ObservedObject private var panel = Panel.shared
    @ObservedObject private var wb = Whiteboard.shared
    @State private var filter = "alle"
    @State private var copied = false

    var body: some View {
        let all = currentCallRows()
        let shown = shownCalls(all, filter: filter)
        let counts = shownCounts(all)
        Section {
            Picker("", selection: $filter) {
                ForEach(callFilterIds, id: \.self) { Text("\(callFilterTitle($0)) \(counts[$0] ?? 0)").tag($0) }
            }.pickerStyle(.menu).labelsHidden()
            if all.isEmpty { Text(L("Ingen kald fra AI'erne endnu.")).foregroundStyle(.secondary) }
            else if shown.isEmpty { Text(L("Ingen kald matcher dette filter.")).foregroundStyle(.secondary) }
            ForEach(shown) { line($0) }
        } header: { Text(L("Seneste kald (\(all.count), højst 50)")) }
        Section {
            Text(L("Kun størrelser og udfald, aldrig indhold.")).font(.caption).foregroundStyle(.secondary)
            Button(copied ? L("Kopieret") : L("Kopiér som fejlrapport")) {
                copyToPasteboard(callsReport(shown, filter: filter, nowMs: Double(nowMs())))   // metadata only (IssuesLogic.swift)
                copied = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { copied = false }
            }.disabled(shown.isEmpty)
        }
    }

    @ViewBuilder private func line(_ c: CallRow) -> some View {
        let danish = PanelLanguage.isDanish
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(clock.string(from: Date(timeIntervalSince1970: c.at / 1000))).foregroundStyle(.secondary)
            Image(systemName: c.outcome == "ok" ? "checkmark.circle" : "exclamationmark.circle").foregroundStyle(c.outcome == "ok" ? .green : .orange)
            VStack(alignment: .leading, spacing: 1) {
                Text("\(c.program) → \(c.tool)")
                Text("\(callSizeText(c.bytesIn, danish: danish)) → \(outcomeWord(c.outcome)), \(callDurationText(c.ms, danish: danish)) ← \(callSizeText(c.bytesOut, danish: danish))")
                    .foregroundStyle(.secondary)
            }
        }
        .font(.caption.monospaced())
        .help(outcomeWord(c.outcome) == L("andet") ? c.outcome : "")
    }
}

/// The rows «All calls» draws and copies. «pending» (a connection waits for the Mac) and «removed» (an old registration made room) are events,
/// not failures: they stay under «All calls» and are left out of «Refused or failed».
func shownCalls(_ rows: [CallRow], filter: String) -> [CallRow] {
    let list = callList(rows, filter: filter)
    return filter == "udfald" ? list.filter { $0.outcome != "pending" && $0.outcome != "removed" } : list
}

/// The number beside each filter's name: the rows it shows.
func shownCounts(_ rows: [CallRow]) -> [String: Int] {
    var counts = callCounts(rows)
    counts["udfald"] = shownCalls(rows, filter: "udfald").count
    return counts
}

/// The word for an outcome. One the panel does not know is «other»; the gateway's own word is then in the row's help text.
func outcomeWord(_ o: String) -> String {
    switch o {
    case "ok": return L("ok")
    case "refused": return L("afvist")
    case "error": return L("fejl")
    case "pending": return L("venter")
    case "removed": return L("fjernet")
    default: return L("andet")
    }
}
