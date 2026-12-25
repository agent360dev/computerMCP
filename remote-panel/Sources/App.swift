import SwiftUI
import AppKit

@main
struct Main {
    static func main() {
        let a = CommandLine.arguments
        if a.count >= 2 && a[1] == "--selftest-sign" { exit(Selftest.run(Array(a.dropFirst(2)))) }
        signal(SIGPIPE, SIG_IGN)   // writing the key to a gateway that just died must not kill the off switch
        // #1199 D1: the panel's language - CMCP_LANGUAGE, else Remote's config.json `language` (read here, I18n.swift has no Paths), else English
        PanelLanguage.configLanguage = {
            (try? Data(contentsOf: Paths.file("config.json"))).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["language"] as? String
        }
        PanelApp.main()
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    // ⛔ the owner 7/11 (a fixed security rule): closing the window stops the app, the tunnel and remote access.
    //    Nothing keeps running hidden, and nothing switches remote access back on by itself.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    // The whiteboard service runs on its own; start it if nothing is serving the boards yet.
    // `--start-remote`: switch remote access on at launch (the same as the person flipping the switch). Approving a
    // connection and opening the terminal still need Touch ID in this window.
    func applicationDidFinishLaunching(_ notification: Notification) {
        MainActor.assumeIsolated {
            Whiteboard.shared.startIfNeeded()
            RequestNotifier.shared.prepare()
            SkubStore.shared.prepare()   // B1 skubporten: the key and the folder (Skubport.swift)
            // Only an explicit launch argument switches remote access on at start - never a login item or a restart.
            if CommandLine.arguments.contains("--start-remote") { Panel.shared.setRemote(true) }
            // review 2a #2: in .common mode, so it keeps running while the window scrolls or a menu is open
            let t = Timer(timeInterval: 1, repeats: true) { _ in
                MainActor.assumeIsolated {
                    Panel.shared.refresh(); Whiteboard.shared.refresh()
                    RequestNotifier.shared.check(Panel.shared.snap.pending.filter { !Panel.shared.isDecided($0) })
                    RequestNotifier.shared.checkAttention(Panel.shared.snap.attention)   // B11: the queue needs the owner
                    // B1 skubporten: «the panel is open» + the push requests; a new one is announced like a connection request
                    SkubStore.shared.tick()
                    RequestNotifier.shared.checkPush(SkubStore.shared.open)
                }
            }
            RunLoop.main.add(t, forMode: .common)
            // The log monitor runs while this window is open - no background job of its own.
            LogMonitor.shared.runSoon()
            Timer.scheduledTimer(withTimeInterval: 120, repeats: true) { _ in MainActor.assumeIsolated { LogMonitor.shared.runSoon() } }
        }
    }
    // Quitting the panel ends remote access: the gateway's stdin closes and it shuts down (fail closed).
    // ...and the whiteboard service with it (the boards are safe on disk in SQLite).
    func applicationWillTerminate(_ notification: Notification) {
        PanelAlive.quit()   // 51LIV: first, before a slow disk can hold the writes below
        MainActor.assumeIsolated { Panel.shared.shutdownChild(); Whiteboard.shared.stop() }
    }
}

struct PanelApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    @ObservedObject private var panel = Panel.shared
    var body: some Scene {
        Window("Computer MCP Remote", id: "main") {
            PanelView().environmentObject(panel).frame(minWidth: 760, minHeight: 600)
        }
        .windowResizability(.contentMinSize)
    }
}


/// Which page the panel shows (NavigationLogic.swift). A new connection or push request switches it to «Nu» (RequestNotifier).
@MainActor final class PanelNav: ObservableObject {
    static let shared = PanelNav()
    /// the fold «Forbind en ny AI»: «Kom i gang» opens it (review b #3)
    @Published var guideOpen = false
    // «Nu» is the start page. CMCP_PANEL_START_PAGE (a page's id) is only for a picture of a TEST build in a temp folder - so no one
    // has to press in a panel to show a page; nothing live sets it (deploy-local and «Genstart panelet» open the app plain)
    @Published var selection: PanelPage? = PanelPage(rawValue: ProcessInfo.processInfo.environment["CMCP_PANEL_START_PAGE"] ?? "") ?? .nu
    var page: PanelPage { selection ?? .nu }
    func newRequests(_ n: Int) { selection = pageForNewRequests(current: page, newRequests: n) }
}

private let hhmm: DateFormatter = { let f = DateFormatter(); f.dateFormat = "HH.mm"; return f }()
private func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }

struct PanelView: View {
    @EnvironmentObject var panel: Panel
    @ObservedObject private var wb = Whiteboard.shared
    @State private var hoursFor: [String: Int] = [:]   // #1289: the period picked for each platform before Touch ID
    @State private var showTrash = false   // B7: the «Papirkurv…» sheet
    // #234: no timer of its own - the app's 1-second timer (applicationDidFinishLaunching) already refreshes both

    // The owner 19/11 ~16.05: pages with a sidebar instead of one long scroll. 0.5.5 (the panel simplification): five pages; every
    // old section is on one page or above every page (PanelPage.sections, alwaysShown); the header - with Remote, the address and
    // the terminal's state - and Emergency STOP stand ABOVE the page that changes, so they are on every page.
    // No .navigationTitle: the window keeps its title «Computer MCP Remote», which Opener.show() finds it by.
    @ObservedObject private var nav = PanelNav.shared
    @ObservedObject private var store = OverviewStore.shared
    @ObservedObject private var alerts = Alerts.shared
    @ObservedObject private var diag = DiagStore.shared
    @ObservedObject private var skub = SkubStore.shared   // B1: push requests wait on «Nu» with the connection requests
    @ObservedObject private var welcome = WelcomeStore.shared   // A5: the welcome sheet at the first start (Velkomst.swift)
    private static let alertTick = Timer.publish(every: 2, on: .main, in: .common).autoconnect()

    var body: some View {
        NavigationSplitView {
            let counts = pageCounts
            List(PanelPage.allCases, selection: $nav.selection) { p in
                Label(p.title, systemImage: p.icon)
                    .badge(sidebarBadge(p, counts))   // F2: «Nu» = everything that waits for you, «Fejl og advarsler» = what needs action
                    .tag(p)
            }
            .navigationSplitViewColumnWidth(min: 170, ideal: 190)
        } detail: {
            VStack(spacing: 0) {
                alwaysBar
                Divider()
                Form {
                    // «Nu» and «Fejl og advarsler» draw their old sections merged (NowView, IssuesView); every other page draws its own by name
                    if nav.page == .nu { NowView() } else if nav.page == .fejl { IssuesView() } else { ForEach(nav.page.sections, id: \.self) { section($0) } }
                    // F35: «Forbind en ny AI» - the guide in ONE closed fold, under the connected AIs (ConnectGuide.swift)
                    if nav.page == .forbindelser { ConnectGuideView() }
                    // A3: «Hjælp os» - report a bug, request a feature, give a star, the wishlist (Hjaelp.swift) - through section(_:), so this
                    // body names no view from Hjaelp.swift (test/remote-panel-sider.mjs, -topfelt and -vindue compile it without that file)
                    if nav.page == helpPage { section(helpSection) }
                }
                // No minimum height: one is added to the bar above it, and with all seven header lines on at 760x600 the
                // column became taller than the window, was centred, and the state word, Remote and STOP lost their top.
                // The Form takes what the bar leaves and scrolls.
                .frame(maxHeight: .infinity)
                .formStyle(.grouped)
            }
            // The grouped Form reports a tall ideal height (about 984 pt), so the detail column asked for about
            // 1148 pt and the split view centred it: in a 900x712 window the top bar sat above the top edge of
            // the window. Only a flexible frame with minHeight 0 on this VStack lowers the reported height;
            // frames on the Form alone add their minimum on top of it.
            .frame(minHeight: 0, maxHeight: .infinity)
        }
        // review r1 lav 7: the window itself keeps the signals current, whichever page is open: the diagnosis, the overview
        // (permissions, chats) and the alerts - the sidebar's numbers and «Nu» read them
        .diagRefresh(diag)
        .overviewRefresh(store)
        .onAppear { alerts.refresh() }
        .onReceive(Self.alertTick) { _ in alerts.refresh() }
        // «Nu»: when the gateway's `attention` changes (a new chat waits for ejeren, or one was answered), the queue is read again at
        // once - not only at the 60-s tick - so the page and the sidebar's number follow the notification
        // review F4: the KEYS only - an entry's `at` moves with the gateway's clock every 10 s for an approval without an item
        .onChange(of: panel.snap.attention.map(\.key)) { _, _ in if OverviewStore.windowSeen() { store.load(force: true) } }
        // review 2/12 (fund 3): and when Remote, the connection or the Terminal time changes - the orange line on «Nu» («… Remote er
        // ikke tændt …») must not hang under a top that already says ONLINE until the 60-s tick (NowLogic.swift overviewReloadKey)
        .onChange(of: overviewReloadKey(remoteOn: panel.remoteOn, gatewayRemote: panel.snap.fresh && panel.snap.remoteEnabled, conn: "\(panel.conn)",
                                        terminalUntil: panel.snap.terminalUntil, terminalByClient: panel.snap.terminalByClient)) { _, _ in
            if OverviewStore.windowSeen() { store.load(force: true) }
        }
        // A5: the first start shows the launch film and four cards (Velkomst.swift); whatever closes the sheet writes the flag, so it stays gone
        .sheet(isPresented: $welcome.show, onDismiss: { welcome.dismissed() }) { WelcomeView().environmentObject(panel) }
    }

    /// F2: the sidebar's two numbers - made from the same calls «Nu» and «Fejl og advarsler» draw from.
    private var pageCounts: PageCounts {
        let q = queueGroups(store.chats.map(\.queue)), issues = currentIssues()
        return PageCounts(now: nowBadge(taps: currentNowTaps().count, waitingChats: store.loaded ? q.waiting.count : 0, outsideWaiting: q.outsideWaiting.count),
                          issues: issues.badge)
    }

    /// Above every page: the header (state, Remote, the address, the terminal) and Emergency STOP - the same button, the same action.
    @ViewBuilder private var alwaysBar: some View {
        VStack(alignment: .leading, spacing: 6) {
            header
            HStack(alignment: .center, spacing: 12) {
                Button(role: .destructive) { panel.emergencyStop() } label: {
                    Label("Emergency STOP", systemImage: "stop.circle.fill")
                        .font(.title2.weight(.bold)).frame(minWidth: 200, minHeight: 40)
                }
                .buttonStyle(.solid(stopRed, large: true))
                // F12: one line - that every login is deleted must stand: the AIs must be approved again afterwards
                Text(L("Slukker Remote og terminal, sletter alle logins og stopper job og tunnel. Tavlerne bliver gemt."))
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(12)
    }

    /// One old section, by its name. «Connection requests» and «Chats» are drawn together by NowView («Nu»), «Alerts», «Errors»,
    /// «Diagnostics» and «Recent activity» (the tab «Alle kald») by IssuesView («Fejl og advarsler»).
    @ViewBuilder private func section(_ name: String) -> some View {
        switch name {
        case helpSection: HjaelpView()   // A3: «Hjælp os», last on helpPage (NavigationLogic.swift)
        case "Whiteboard & TV": Section(L("Tavle & TV")) { whiteboard }
        case "Connected clients": Section(L("Forbundne AI'er")) { clients }
        case "Tilladelser":
            Section(L("Tilladelser")) { PermissionsView() }
            // A5: the welcome sheet again, last under «Mere» (it is no section of the page: PanelPage.sections stays as it is)
            Section { WelcomeReopenRow() }
        default: EmptyView()
        }
    }

    /// The address the AI connects to (F4): the gateway's own while it runs, else the fixed one config.json gives a named tunnel
    /// (ConnectGuideLogic.swift connectAddress - the same rule the guide uses). nil = none yet (a temporary one comes with Remote).
    private var shownAddress: String? {
        connectAddress(liveMcpUrl: panel.snap.mcpUrl, liveFresh: panel.snap.fresh, tunnel: TunnelConfigStore.shared.current()).url
    }

    @ViewBuilder private var header: some View {
        HStack(spacing: 12) {
            let (word, color): (String, Color) = switch panel.conn {
                case .online: (L("ONLINE"), .green); case .starting: (L("STARTER"), .orange); case .offline: (L("OFFLINE"), .gray)
                case .notResponding: (L("SVARER IKKE"), .orange)   // 8/12 (ConnLogic.swift): the gateway runs, but does not answer
            }
            Text(word).font(.headline.monospaced()).foregroundStyle(.white)
                .padding(.horizontal, 10).padding(.vertical, 4).background(Capsule().fill(color))
            // F13: Remote at the state, on every page - one press from any page (A44, the owner's window step 0)
            Toggle(isOn: Binding(get: { panel.remoteOn }, set: { panel.setRemote($0) })) { Text(L("Remote")).font(.headline) }
                .toggleStyle(.switch)
            if let url = shownAddress {
                Text(url).font(.callout.monospaced()).textSelection(.enabled).lineLimit(1).truncationMode(.middle)
                    .foregroundStyle(panel.snap.fresh ? Color.primary : Color.secondary)
                Spacer()
                Button { copyToPasteboard(url) } label: { Label(L("Kopiér"), systemImage: "doc.on.doc") }
            } else {
                Spacer()
            }
        }
        if panel.conn == .notResponding {
            Text(notRespondingLine(lastAnswerAt: panel.snap.lastProbeOkAt, now: nowMs())).font(.caption).foregroundStyle(.orange)
        }
        // F7 + F14: the temporary address and who may run code, in one line
        let terminal = terminalTopLine(on: panel.snap.clients.filter { panel.terminalOn(for: $0) }.map { TerminalOnRow(kind: $0.kind, until: panel.terminalUntil(for: $0)) },
                                       withoutRow: panel.terminalWithoutRow.count, now: nowMs())
        let note = topNoteLine(temporaryAddress: panel.snap.fresh && panel.snap.tunnelMode == "quick", terminal: terminal)
        if !note.isEmpty { Text(note).font(.caption).foregroundStyle(.secondary) }
        // F15 (R9 U3): a platform whose connection is gone still had Terminal access - it has no row, so it is switched off here
        if let without = terminalWithoutRowLine(panel.terminalWithoutRow.count) {
            HStack(spacing: 8) {
                Label(without, systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(.orange)
                Button(L("Slå fra")) { panel.terminalOffWithoutRow() }.controlSize(.small)
            }
        }
        // F16
        if panel.externalGateway {
            Text(L("Kører uden for dette panel: Start Remote igen herfra for at ændre kontakterne. STOP, Afvis og Fjern adgang virker stadig."))
                .font(.caption).foregroundStyle(.secondary)
        }
        if let e = panel.snap.tunnelError, panel.snap.fresh {
            Label(L("Tunnel: \(e)"), systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(.orange)
        }
        if let e = panel.snap.controlError, panel.snap.fresh {
            Label(L("Kontrolfilen: \(e)"), systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(.orange)
        }
        if let n = panel.notice { Text(n).font(.callout).foregroundStyle(.secondary) }
    }

    /// (#1200) «Tavle & TV». The whiteboard is installed separately: when the starter found no release to run, only the
    /// headline and the reason are shown (WhiteboardLogic.swift) - no state row, no trash - and «Tjek igen» runs the
    /// starter once more when the person asks (never by itself). Otherwise the rows as before.
    @ViewBuilder private var whiteboard: some View {
        let pres = wb.snap.presentation
        if pres.notInstalled {
            VStack(alignment: .leading, spacing: 4) {
                Text(pres.title).font(.headline)
                if !pres.reason.isEmpty { Text(pres.reason).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            }
            HStack { Spacer(); Button(L("Tjek igen")) { wb.start() } }
            if let n = wb.notice { Text(n).font(.callout).foregroundStyle(.secondary) }
        } else { whiteboardRows }
    }

    @ViewBuilder private var whiteboardRows: some View {
        let w = wb.snap
        // F65 + F68: the board's state in ONE line; F66: the same action, «Start» when stopped, «Genstart» when it runs (and N3 on «Nu»)
        HStack(spacing: 12) {
            Text(boardStateWord(running: w.running)).font(.headline.monospaced()).foregroundStyle(.white)
                .padding(.horizontal, 10).padding(.vertical, 4).background(Capsule().fill(w.running ? Color.green : Color.gray))
            Text(boardStateLine(running: w.running, boards: w.boards, onScreen: w.activeBoard, displays: w.displayClients, editors: w.syncClients))
                .foregroundStyle(.secondary).lineLimit(1)
            Spacer()
            // F67: the button is what is used; the editor's address shows when the pointer rests on it
            if w.running, let u = w.editorUrl {
                Button { wb.openEditor() } label: { Label(L("Åbn editoren"), systemImage: "rectangle.and.pencil.and.ellipsis") }.help(u)
            }
            Button(boardRestartTitle(running: w.running)) { wb.restart() }
        }
        // F69: the screens (the old TV way, A15) only when there are any
        ForEach(w.displays) { d in
            HStack {
                Circle().fill(d.showing ? Color.green : Color.gray.opacity(0.4)).frame(width: 8, height: 8)
                Text(d.name)
                Text(d.kind).font(.caption).foregroundStyle(.secondary)
                Spacer()
                Text(d.showing ? L("viser") : L("ikke forbundet")).font(.caption).foregroundStyle(.secondary)
            }
        }
        // B7: deleting a board for ever happens only here, with Touch ID (PurgeLogic.swift) - never in the editor or by an AI
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(L("Papirkurv"))
                Text(L("Papirkurv og slettelog. Permanent sletning kræver Touch ID.")).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Button(L("Papirkurv…")) { PurgeStore.shared.open(); showTrash = true }.disabled(!w.running)
        }
        .sheet(isPresented: $showTrash) { PurgeView() }
        if let n = wb.notice { Text(n).font(.callout).foregroundStyle(.secondary) }
    }

    /// F29-F34: the connected AIs - each with «Fjern adgang», its own Terminal access (Touch ID to turn on) and «keep connected».
    @ViewBuilder private var clients: some View {
        if panel.snap.clients.isEmpty { Text(L("Ingen forbundne AI'er.")).foregroundStyle(.secondary) }
        ForEach(panel.snap.clients) { c in
            let revoked = panel.control.revokedClients.contains(c.id), tOn = panel.terminalOn(for: c)
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(c.name).font(.body.weight(.medium))
                        // F30: the platform, what it may do, when it was last seen - the number of sessions is left out
                        Text(clientLine(kind: c.kind, scopes: c.scopes, lastSeen: c.lastSeen > 0 ? hhmm.string(from: date(c.lastSeen)) : nil))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button(L("Fjern adgang"), role: .destructive) { panel.revoke(c) }
                        .disabled(revoked)
                }
                // #1289: this platform's own Terminal access - off at once, on with Touch ID naming the platform and the period
                HStack {
                    Toggle(isOn: Binding(get: { tOn }, set: { panel.setTerminal(c, on: $0, hours: hoursFor[c.id] ?? 2) })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Label(L("Terminal-adgang"), systemImage: "terminal")
                            // 25/11 (TerminalLogic.swift): the date when it ends on a later day, «until you switch it off» for the open choice
                            Text(tOn ? terminalOnText(until: panel.terminalUntil(for: c), now: nowMs())
                                     : L("Fra. Når du slår den til, beder Mac'en om Touch ID eller din adgangskode."))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .disabled(revoked || (!tOn && !panel.hasKey))
                    if !tOn {
                        Picker(L("i"), selection: Binding(get: { hoursFor[c.id] ?? 2 }, set: { hoursFor[c.id] = $0 })) {
                            ForEach(terminalChoices, id: \.self) { ch in Text(ch.title).tag(ch.hours) }
                        }
                        .frame(maxWidth: 220)
                        .disabled(revoked || !panel.hasKey)
                    }
                }
                // #1289 P2: this platform's connection length - «until I remove it» with Touch ID; it still ends after grantDays
                // days without use (oauth.js grantEnd); off = back to grantDays after the approval, at once
                Toggle(isOn: Binding(get: { c.keep }, set: { panel.setKeep(c, $0) })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Label(L("Behold forbindelsen, til jeg fjerner den"), systemImage: "link")
                        if c.keep {
                            Text(L("Slutter efter \(panel.snap.grantDays) dage uden brug - eller når du trykker «Fjern adgang».")).font(.caption).foregroundStyle(.secondary)
                        } else if c.expiresAt > 0 {
                            Text(L("Slutter \(endDate(c.expiresAt)) - så skal den godkendes her igen.")).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                .disabled(revoked || (!c.keep && !panel.hasKey))
            }
        }
    }

    /// The day a connection ends, in the panel's language.
    private func endDate(_ ms: Double) -> String {
        let f = DateFormatter(); f.dateStyle = .medium; f.timeStyle = .none; f.locale = Locale(identifier: PanelLanguage.isDanish ? "da_DK" : "en_GB")
        return f.string(from: date(ms))
    }
}

/// F19-F22: a connection request - who wants in, where the code goes, the warning about the name, the code, and the two approve
/// buttons (each with its own scopes, ApprovalLogic.swift) behind Touch ID. Unchanged but for its words and its place (on top of
/// «Venter på dig» on «Nu», question 3).
struct ConnectRequestView: View {
    let r: PendingRow
    @ObservedObject private var panel = Panel.shared
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L("\(r.name) vil forbinde")).font(.headline)
            Text(L("Sender koden til \(r.host) · beder om \(requestScopesWords(r.scopes))"))
                .font(.caption).foregroundStyle(.secondary)
            // 20/11 (review fund 5): the name is the client's own, only the address says where the code goes; a loopback one
            // warns - approve only a login you started (ConnectGuideLogic.swift requestHint)
            let hint = requestHint(host: r.host)
            Label(hint.text, systemImage: hint.warn ? "exclamationmark.triangle" : "info.circle").font(.caption).foregroundStyle(hint.warn ? Color.orange : Color.secondary)
            Text(r.code).font(.system(size: 34, weight: .semibold, design: .monospaced))
            Text(L("Tjek, at koden er den samme som i browseren.")).font(.caption).foregroundStyle(.secondary)
            // 19/11: two buttons instead of a checkbox + Approve - each one carries its own scopes (ApprovalLogic.swift),
            // so no remembered choice can be lost between showing and pressing
            HStack(alignment: .top) {
                Button(L("Afvis"), role: .destructive) { panel.deny(r) }
                Spacer()
                ForEach(ApproveChoice.allCases, id: \.self) { c in
                    VStack(alignment: .trailing, spacing: 2) {
                        Button { panel.approve(r, choice: c) } label: { Label(L(da: c.title), systemImage: "touchid") }
                            .buttonStyle(.solid(approveBlue)).disabled(!panel.hasKey)
                        if let cap = c.caption { Text(L(da: cap)).font(.caption).foregroundStyle(.secondary) }
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }
}


/// (#1200) What the panel shows for the board: the verdict and the words are WhiteboardLogic.swift's, made from the snapshot's
/// raw starter.json. Here and not in Whiteboard.swift: the purge harnesses compile that file without WhiteboardLogic.swift.
extension WBSnapshot {
    var presentation: BoardPresentation { boardPresentation(running: running, record: readStarterRecord(starterJSON)) }
    /// the board's own rows - none for a board that is not installed (a status.json left behind must not put rows in the panel)
    var shownRecent: [Row] { presentation.showsBoardRows ? recent : [] }
    var shownErrors: [Row] { presentation.showsBoardRows ? errors : [] }
}

/// B7: «Papirkurv…» - the boards in the trash, each with «Slet permanent…». The confirmation shows the board's exact name and
/// «kan ikke fortrydes»; then Touch ID; only then the POST (PurgeStore.confirm). The words are PurgeLogic.swift's.
struct PurgeView: View {
    @ObservedObject private var store = PurgeStore.shared
    @Environment(\.dismiss) private var dismiss
    private static let when: DateFormatter = { let f = DateFormatter(); f.dateFormat = "dd.MM.yyyy HH.mm"; f.timeZone = .autoupdatingCurrent; return f }()

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(L("Papirkurv")).font(.title2.weight(.semibold))
            Text(L("Tavler, der er lagt i papirkurven. «Læg tilbage» sker i editoren. «Slet permanent…» sletter tavlen og alle dens versioner for altid og kræver Touch ID."))
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            step
            list
            Divider()
            purgeLog
            HStack {
                Button(L("Hent igen")) { store.reload() }.disabled(store.flow.busy)
                Spacer()
                Button(L("Luk")) { dismiss() }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(20)
        .frame(minWidth: 520, minHeight: 360)
    }

    @ViewBuilder private var step: some View {
        switch store.flow.step {
        case .list: EmptyView()
        case .confirming(let b):
            VStack(alignment: .leading, spacing: 10) {
                Text(purgeConfirmText(b)).font(.headline).fixedSize(horizontal: false, vertical: true)
                HStack {
                    Button(L("Annuller")) { store.cancel() }
                    Spacer()
                    // never the default button: Return alone does nothing here, and Touch ID still comes after
                    Button(role: .destructive) { store.confirm() } label: { Label(L("Slet permanent med Touch ID"), systemImage: "touchid") }
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 8).fill(Color.red.opacity(0.08)))
        case .waitingTouchID(let b): Label(L("Venter på Touch ID for «\(b.name)»…"), systemImage: "touchid")
        case .sending(let b): ProgressView(L("Sletter «\(b.name)»…"))
        case .checking(let b, let said, _): ProgressView(L("\(said) Papirkurven hentes igen for at se, om «\(b.name)» er slettet…"))
        case .done(let t): Label(t, systemImage: "checkmark.circle").foregroundStyle(.green)
        case .failed(let t): Label(t, systemImage: "exclamationmark.triangle").foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder private var list: some View {
        switch store.trash {
        case .loading: ProgressView(L("Henter papirkurven…"))
        case .message(let t): Text(t).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        case .boards(let boards):
            if boards.isEmpty { Text(L("Papirkurven er tom.")).foregroundStyle(.secondary) }
            else {
                List(boards) { b in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(b.name)
                            if b.deletedAt > 0 {
                                Text(L("Lagt i papirkurven \(Self.when.string(from: Date(timeIntervalSince1970: b.deletedAt / 1000)))")).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        Spacer()
                        Button(L("Slet permanent…"), role: .destructive) { store.ask(b) }.disabled(store.flow.busy)
                    }
                }
                .frame(minHeight: 160)
            }
        }
    }

    @ViewBuilder private var purgeLog: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L("Slettet for altid")).font(.headline)
            switch store.purgeLog {
            case .loading: ProgressView(L("Henter sletteloggen…"))
            case .entries(let entries):
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 10) {
                        ForEach(entries) { entry in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(entry.name)
                                Text(L("Slettet \(Self.when.string(from: entry.purgedAt)) · lokal tid"))
                                    .font(.caption).foregroundStyle(.secondary)
                                Text(L("Bekræftet navn: «\(entry.confirmedBy)»"))
                                    .font(.caption).foregroundStyle(.secondary)
                                Text(approverLine(entry))   // punkt 46: who approved
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
                .frame(maxHeight: 180)
            case .empty, .unsupported, .failed:
                Text(store.purgeLog.message ?? "").foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
