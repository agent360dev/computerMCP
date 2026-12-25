import SwiftUI

// «Nu» - the panel's start page (0.5.5, the panel simplification; the owner's yes 30/11 to questions 2-5). Everything that waits for
// the owner on ONE page, at the top of «Venter på dig»: a request to connect or push (question 3), a HIGH alert (N1), a missing macOS
// permission with its button (N2), a stopped whiteboard with «Start tavlen» (N3), then the chats that wait - the first marked
// «NÆSTE» (N4). Under it «Arbejder» (open) - a chat whose state cannot be told stands last in it with a grey UKENDT (question 1, the
// owner 1/12; one orange line on top when Claude Code's process list cannot be read) - «Inaktive» folded, and the open chats outside
// the queue as ONE folded line - open by itself when one of them waits (question 2).
// Which press or chat goes where is NowLogic.swift and QueueLogic.swift (the same grouping as the voice's bridge_overview); this
// file only draws it. A chat is only SHOWN, as «Chats og kø» did: an approval is decided in ChatGPT (bridge_next -> bridge_decide)
// and a question is answered in the chat - the row says which. No chat text beyond the chat's name and ONE line (QueueItem.line).

private let hm: DateFormatter = { let f = DateFormatter(); f.dateFormat = "HH.mm"; return f }()
private func clock(_ ms: Double) -> String { ms > 0 ? hm.string(from: Date(timeIntervalSince1970: ms / 1000)) : "" }

/// A state's colour - the same as the overview page and the board (overview.js overviewHtml).
func queueColor(_ state: String) -> Color {
    switch state {
    case "needs": .orange; case "blocked": .red; case "stuck": .orange; case "working": .green; case "waiting": .blue; case "done": .green
    default: .secondary
    }
}

struct QueuePill: View {
    let text: String; let color: Color
    var body: some View {
        Text(text).font(.caption2.weight(.bold)).foregroundStyle(color).lineLimit(1)
            .padding(.horizontal, 6).padding(.vertical, 2).background(Capsule().fill(color.opacity(0.15)))
    }
}

/// The delivery as a process: sendt → modtaget → i gang → færdig (or blokeret), each step with its time. F59: drawn only for a
/// blocked delivery (queueShowsChain) - where it shows where something stopped.
struct QueueStepsView: View {
    let steps: [QueueStep]
    var body: some View {
        HStack(spacing: 4) {
            ForEach(Array(steps.enumerated()), id: \.offset) { i, s in
                if i > 0 { Rectangle().fill(s.blocked ? Color.red.opacity(0.6) : s.reached ? Color.green.opacity(0.6) : Color.secondary.opacity(0.3)).frame(width: 14, height: 1.5) }
                let color: Color = s.blocked ? .red : s.reached ? .green : .secondary
                HStack(spacing: 3) {
                    Image(systemName: s.blocked ? "xmark.circle.fill" : s.reached ? "checkmark.circle.fill" : "circle").foregroundStyle(color)
                    Text(s.name + (s.reached && s.at > 0 ? " \(clock(s.at))" : "")).foregroundStyle(s.reached ? Color.primary : Color.secondary)
                }
            }
        }
        .font(.caption)
    }
}

/// The presses in «Venter på dig» now - ONE call for the page and the sidebar's number (NowLogic.swift nowTaps): the open requests
/// (not decided, not expired - the rule the old «Forbindelser» used), the push requests, the HIGH alerts on top of «Fejl og advarsler»
/// (currentIssues), the permissions «Mere» shows as missing (the same PermView), and the board when it is installed and stopped.
@MainActor func currentNowTaps() -> [NowTap] {
    let panel = Panel.shared, store = OverviewStore.shared, wb = Whiteboard.shared
    let open = panel.snap.pending.filter { !panel.isDecided($0) && Double(nowMs()) < $0.expiresAt }
    return nowTaps(connect: open.map(\.id), push: SkubStore.shared.open.map(\.id), highAlerts: currentIssues().highAlerts.map(\.id),
                   permissionsMissing: store.loaded ? store.perms.filter { store.view($0, remoteOn: panel.remoteOn).ok == false }.map(\.id) : [],
                   boardStopped: boardNeedsStart(running: wb.snap.running, record: readStarterRecord(wb.snap.starterJSON)))
}

struct NowView: View {
    @ObservedObject private var store = OverviewStore.shared
    @ObservedObject private var panel = Panel.shared
    @ObservedObject private var skub = SkubStore.shared
    @ObservedObject private var alerts = Alerts.shared
    @ObservedObject private var wb = Whiteboard.shared
    @ObservedObject private var nav = PanelNav.shared
    @State private var expanded: [QueueGroup: Bool] = [:]

    private func binding(_ g: QueueGroup, _ open: Bool) -> Binding<Bool> {
        Binding(get: { expanded[g] ?? open }, set: { expanded[g] = $0 })
    }
    /// «hvor længe det har ventet» against the overview's own measurement (no clock that redraws every second - #234)
    private var nowMs: Double { (store.measuredAt ?? Date()).timeIntervalSince1970 * 1000 }

    var body: some View {
        let items = store.chats.map(\.queue)
        let g = queueGroups(items), common = queueCommonMay(items), taps = currentNowTaps()
        let numbers = queueRunningNumbers(g.running)   // review 2/12 (fund 7): 1..n for those that work, none for an UKENDT row
        // F51 + F52: the three groups' numbers and when they were measured, in ONE line; F53 + F54: ONE line in words, only when
        // something stops ChatGPT for all (or most) chats
        Section {
            HStack(alignment: .firstTextBaseline) {
                if store.loaded { Text(g.summary(taps: taps.count)).font(.headline) }   // the sidebar's number (review 2/12, fund 1)
                Spacer()
                OverviewStatus(store: store)
            }
            // question 1 (the owner 1/12): Claude Code's process list cannot be read at all - ONE orange line on top (its chats stand
            // grey in «Arbejder», each with its reason)
            if store.loaded && !store.liveKnown {
                Label(L("Claude Codes procesliste kunne ikke læses - tilstanden kan ikke afgøres."), systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(.orange)
            }
            if store.loaded, let block = queueBlockLine(items, common) {
                Label(block, systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(.orange)
            }
        }
        // F55: open and on top, with everything that waits for the owner - the presses first (question 3), then the chats (N4)
        Section {
            // review 2/12 (fund 1): never «Intet venter på dig.» while an open chat outside the queue waits; (fund 2) and only when
            // the overview is read - before that «Læser …» or that it could not be read (NowLogic.swift nowEmptyLine)
            if let line = nowEmptyLine(rows: taps.count + g.waiting.count, outsideOpen: g.outside.count, outsideWaiting: g.outsideWaiting.count,
                                       loaded: store.loaded, failed: store.failed, error: store.lastError) {
                Text(line).foregroundStyle(g.outsideWaiting.isEmpty ? Color.secondary : Color.orange)
            }
            ForEach(taps) { tap($0) }
            ForEach(g.waiting) { c in waitingRow(c, next: c.id == g.next?.id, common) }
        } header: {
            HStack(spacing: 8) {
                Text(L("Venter på dig")).font(.headline)
                ForEach(nowHeadingParts(chats: g.waitingForOwner, taps: taps.count), id: \.self) { QueuePill(text: $0, color: .orange) }
            }
        }
        Section {
            DisclosureGroup(isExpanded: binding(.running, queueStartsOpen(.running))) {
                if g.running.isEmpty { Text(L("Intet arbejder.")).foregroundStyle(.secondary) }
                ForEach(Array(g.running.enumerated()), id: \.element.id) { i, c in runningRow(numbers[i], c, common) }
            } label: { header(L("Arbejder"), g.running.count - g.unknownInRunning, .green, extra: g.unknownInRunning > 0 ? L("+ \(g.unknownInRunning) ukendt") : nil) }
        }
        if !g.unknown.isEmpty {   // review F2; only with question 1's other outcome (unknownStandsInRunning false): UKENDT as its own group, open, with why
            Section {
                DisclosureGroup(isExpanded: binding(.unknown, queueStartsOpen(.unknown))) {
                    Text(store.liveKnown ? L("Overblikket kan ikke afgøre deres tilstand ud fra det observerede.") : L("Claude Codes procesliste kunne ikke læses - tilstanden kan ikke afgøres."))
                        .font(.caption).foregroundStyle(.secondary)
                    ForEach(g.unknown) { c in unknownRow(c, common) }
                } label: { header(L("Ukendt tilstand"), g.unknown.count, .secondary) }
            }
        }
        Section {
            DisclosureGroup(isExpanded: binding(.inactive, queueStartsOpen(.inactive))) {
                if g.inactive.isEmpty { Text(L("Ingen inaktive chats.")).foregroundStyle(.secondary) }
                ForEach(g.inactive) { c in quietRow(c, common) }
            } label: { header(L("Inaktive"), g.inactive.count, .secondary) }
            // F63 + question 2: the open chats outside the queue as ONE folded line - it opens by itself when one of them waits
            if !g.outside.isEmpty {
                DisclosureGroup(isExpanded: binding(.outside, queueOutsideStartsOpen(g))) {
                    Text(L("Åbne chats, der ikke er registreret i broen: en levering kan ikke nå dem.")).font(.caption).foregroundStyle(.secondary)
                    ForEach(g.outside) { c in quietRow(c, common) }
                } label: {
                    Text(queueOutsideTitle(open: g.outside.count, waiting: g.outsideWaiting.count))
                        .foregroundStyle(g.outsideWaiting.isEmpty ? Color.primary : Color.orange)
                }
            }
        }
        // A4: the star card stands last, after everything that waits for the owner (the presses and the chats above)
        StjerneCardView(highUnacked: nowHighUnacked(taps))
    }

    private func header(_ title: String, _ n: Int, _ color: Color, extra: String? = nil) -> some View {
        HStack(spacing: 8) {
            Text(title).font(.headline)
            Text("\(n)").font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(color)
                .padding(.horizontal, 7).padding(.vertical, 1).background(Capsule().fill(color.opacity(0.15)))
            if let extra { Text(extra).font(.caption.weight(.bold)).foregroundStyle(.secondary) }
        }
    }

    /// One press in «Venter på dig»: the request card itself (F19-F28: unchanged, only moved), a HIGH alert with the way to its page
    /// (N1), the permission's own row with its button (N2), the board with «Start tavlen» (N3).
    @ViewBuilder private func tap(_ t: NowTap) -> some View {
        switch t.kind {
        case .connect:
            if let r = panel.snap.pending.first(where: { $0.id == t.ref }) { ConnectRequestView(r: r) }
        case .push:
            if let r = skub.open.first(where: { $0.id == t.ref }) { PushRequestView(r: r) }
        case .alert:
            if let a = currentIssues().highAlerts.first(where: { $0.id == t.ref }) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    QueuePill(text: a.severity.alertSeverityShown, color: .red)
                    Text(a.summary.alertSummaryShown + (a.count > 1 ? "  ×\(a.count)" : "")).font(.callout)
                    Spacer()
                    // date and time as on «Fejl og advarsler» (a bare clock time said nothing about which day)
                    Text(Date(timeIntervalSince1970: a.at / 1000), format: .dateTime.day().month().hour().minute()).font(.caption).foregroundStyle(.secondary)
                    Button(L("Kvittér")) { acknowledgeAlert(a.id) }
                    Button(L("Fejl og advarsler ›")) { nav.selection = .fejl }.buttonStyle(.link)
                }
            }
        case .permission:
            if let p = store.perms.first(where: { $0.id == t.ref }) { PermissionRowView(p: p) }
        case .board:
            // review 2/12 (fund 6): the board's own message stands where the button is - a start that fails is said HERE, not only
            // on «Tavle & TV» (before, the press looked like it did nothing: the row «Tavlen kører ikke.» just stayed)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    QueuePill(text: L("TAVLE"), color: .orange)
                    Text(L("Tavlen kører ikke.")).font(.callout)
                    Spacer()
                    Button(L("Start tavlen")) { wb.restart() }
                }
                if let n = wb.notice { Text(n).font(.callout).foregroundStyle(.secondary) }
            }
        }
    }

    /// F56: «Venter på dig» - the state (NÆSTE on the first), the chat, how long it has waited, ONE line, and what the owner does; the
    /// delivery's chain only when it is blocked (F59); what ChatGPT cannot do with it, in words, only where it differs (F60).
    private func waitingRow(_ c: QueueItem, next: Bool, _ common: [QueueMay?]) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 8) {
                if next { QueuePill(text: L("NÆSTE"), color: .accentColor) }
                QueuePill(text: c.approval != nil ? L("GODKENDELSE") : c.stateLabel, color: c.approval != nil ? .orange : queueColor(c.state))
                Text(c.chat).font(.body.weight(.semibold)).lineLimit(1)
                Spacer()
                if c.since > 0 { Text(L("venter \(queueWaited(sinceMs: c.since, nowMs: nowMs))")).font(.caption).foregroundStyle(.orange) }
            }
            if !c.line.isEmpty { Text(c.line).font(.callout).foregroundStyle(.secondary).lineLimit(1) }
            if let t = c.task, queueShowsChain(t) { HStack(spacing: 8) { Text("#\(t.delivery)").font(.caption.monospaced()).foregroundStyle(.secondary); QueueStepsView(steps: queueSteps(t)) } }
            if !c.action.isEmpty { Label(c.action.prefix(1).uppercased() + c.action.dropFirst(), systemImage: "arrow.turn.down.right").font(.caption.weight(.medium)) }
            mayLine(c, common)
        }
        .padding(.vertical, 2)
    }

    /// F58: «Arbejder» - its place in the queue, the state, when it started (the step in words), ONE line and what waits behind it;
    /// the chain only when blocked (F59); whose turn it is.
    /// Question 1 (the owner 1/12): an UKENDT chat stands last here, grey (queueColor has no colour for «unknown»), with its reason.
    private func runningRow(_ nr: Int?, _ c: QueueItem, _ common: [QueueMay?]) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            // review 2/12 (fund 7): an UKENDT row has no number - the same empty place, so the rows stand in line
            Text(nr.map { "\($0)" } ?? "").font(.callout.monospacedDigit()).foregroundStyle(.secondary).frame(width: 20, alignment: .trailing)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    QueuePill(text: c.stateLabel, color: queueColor(c.state))
                    Text(c.chat).font(.body.weight(.medium)).lineLimit(1)
                    Spacer()
                    Text(startedText(c)).font(.caption).foregroundStyle(.secondary)
                }
                let more = c.pending == 0 ? "" : c.task != nil ? L("+\(c.pending) i kø") : c.pending == 1 ? L("\(c.pending) levering i kø") : L("\(c.pending) leveringer i kø")
                if !c.line.isEmpty || !more.isEmpty { Text([c.line, more].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                if let t = c.task, queueShowsChain(t) { HStack(spacing: 8) { Text("#\(t.delivery)").font(.caption.monospaced()).foregroundStyle(.secondary); QueueStepsView(steps: queueSteps(t)) } }
                if c.owner == "owner" || c.owner == "ChatGPT", !c.next.isEmpty, c.next != "-" {
                    Label("\(c.owner == "owner" ? L("Din tur") : "ChatGPT"): \(c.next)", systemImage: "arrow.turn.down.right")
                        .font(.caption.weight(.medium)).foregroundStyle(c.owner == "owner" ? Color.orange : Color.secondary).lineLimit(1)
                }
                mayLine(c, common)
            }
        }
        .padding(.vertical, 2)
    }

    /// «hvornår den blev startet»: the delivery's start (or hand-over, or sending); a chat without one, when its conversation was written.
    private func startedText(_ c: QueueItem) -> String {
        if let t = c.task {
            if t.started > 0 { return L("i gang siden \(clock(t.started))") }
            if t.delivered > 0 { return L("modtaget \(clock(t.delivered))") }
            if t.queued > 0 { return L("sendt \(clock(t.queued))") }
        }
        return c.conversationAt > 0 ? L("samtale skrevet \(clock(c.conversationAt))") : ""
    }

    /// «Ukendt tilstand»: the chat, its delivery's chain if blocked, and - when the process list WAS read - its own reason.
    private func unknownRow(_ c: QueueItem, _ common: [QueueMay?]) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 8) {
                QueuePill(text: c.stateLabel, color: queueColor(c.state))
                Text(c.chat).font(.body.weight(.medium)).lineLimit(1)
                Spacer()
                Text(startedText(c)).font(.caption).foregroundStyle(.secondary)
            }
            if let t = c.task, queueShowsChain(t) { QueueStepsView(steps: queueSteps(t)) }
            if store.liveKnown && !c.line.isEmpty { Text(c.line).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
            mayLine(c, common)
        }
        .padding(.vertical, 2)
    }

    /// Inaktive and the open chats outside the queue: one compact line each (F62). Question 2: one outside the queue that waits for
    /// the owner has its state in orange, its ONE line and what to do.
    private func quietRow(_ c: QueueItem, _ common: [QueueMay?]) -> some View {
        let r = store.chats.first { $0.id == c.id }
        return VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Circle().fill(r?.active == true ? Color.green : Color.gray.opacity(0.4)).frame(width: 7, height: 7)
                Text(c.chat).lineLimit(1)
                Text(c.agent).font(.caption).foregroundStyle(.secondary)
                Spacer()
                Text(r.map { $0.active == nil ? L("ukendt") : $0.active == true ? L("proces åben") : L("ingen proces") } ?? "").font(.caption).foregroundStyle(.secondary)
                QueuePill(text: c.stateLabel, color: c.outsideWaits ? .orange : queueColor(c.state))
            }
            if c.outsideWaits {
                if !c.line.isEmpty { Text(c.line).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                if !c.action.isEmpty { Label(c.action.prefix(1).uppercased() + c.action.dropFirst(), systemImage: "arrow.turn.down.right").font(.caption.weight(.medium)) }
            }
            mayLine(c, common)
        }
    }

    /// F60: what ChatGPT cannot do with THIS chat, in words - only where the row differs from what most chats share (the line on top).
    @ViewBuilder private func mayLine(_ c: QueueItem, _ common: [QueueMay?]) -> some View {
        if let line = queueRowMayLine(c, common) {
            Text(line).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                .help(c.may.map { "\($0.name): \($0.why)" }.joined(separator: "\n"))
        }
    }
}
