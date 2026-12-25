import SwiftUI
import AppKit
import ApplicationServices
import CoreGraphics

// #871 skive 1-3 (the owner 19/11): «Tilladelser» (macOS + the apps Computer MCP may control) and «Chats» (what ChatGPT may do
// with each chat), from `cli.js overview --json` - the same CLI, node and environment as DiagnosticsView, and the same
// timer and occlusion rules. «Chats» only SHOWS. «Tilladelser» has the buttons (ejeren 19/11: «så ikke jeg skal gå hele
// vejen igennem indstillinger hver gang»): «Giv adgang», «Ret» (with a confirmation) and «Genstart panelet» - which button,
// and what it calls, is PermissionLogic.swift; MacPermSystem below is the real macOS behind it. TCC ties the answer to this
// process (the panel), which is why the asking happens here and not in the CLI.

struct MacPerm: Identifiable { let id: String; let name: String; let ok: Bool?; let state: String; let says: String; let app: String; let path: String; let link: URL?; let fix: String
    var measuredAt: Double? = nil   // when the GATEWAY measured it (ms) - review r1 middel 2
}

/// When this panel process started (the OS's own start time - not when some code first ran). review r1 middel 2: a gateway
/// measurement older than this says nothing about this process.
enum PanelStart {
    static let ms: Double = {
        var kp = kinfo_proc(); var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        if sysctl(&mib, 4, &kp, &size, nil, 0) == 0 && kp.kp_proc.p_starttime.tv_sec > 0 {
            return Double(kp.kp_proc.p_starttime.tv_sec) * 1000 + Double(kp.kp_proc.p_starttime.tv_usec) / 1000
        }
        return Date().timeIntervalSince1970 * 1000
    }()
}
struct AppRule: Identifiable { let id: String; let label: String; let apps: [String]; let why: String }
struct ChatMay { let ok: Bool?; let why: String }
struct MayItem: Identifiable { let id: String; let m: ChatMay }
struct ChatRow: Identifiable { let id: String; let chat: String; let agent: String; let active: Bool?; let state: String; let see: ChatMay; let send: ChatMay; let wake: ChatMay
    /// «Chats og kø»: the queue's facts for this chat, read by QueueLogic.swift's own reader (queueItem)
    let queue: QueueItem
    var items: [MayItem] { [MayItem(id: L("Se"), m: see), MayItem(id: L("Sende"), m: send), MayItem(id: L("Vække"), m: wake)] }
}

private func s(_ v: Any?) -> String { v as? String ?? "" }
private func may(_ v: Any?) -> ChatMay { let d = v as? [String: Any] ?? [:]; return ChatMay(ok: d["ok"] as? Bool, why: s(d["why"])) }

/// One load for both sections: one node process per refresh, never two.
@MainActor final class OverviewStore: ObservableObject {
    static let shared = OverviewStore()
    // the same refresh as DiagnosticsView (#234: every 60 s, only while the window can be seen; fresh again when it is shown)
    static let tick = Timer.publish(every: 60, on: .main, in: .common).autoconnect()
    static let seen = NotificationCenter.default.publisher(for: NSWindow.didChangeOcclusionStateNotification)
    static let active = NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)
    static func windowSeen() -> Bool { NSApp.windows.contains { $0.isVisible && $0.occlusionState.contains(.visible) } }

    @Published private(set) var loaded = false
    @Published private(set) var failed = false
    @Published private(set) var perms: [MacPerm] = []
    @Published private(set) var attribution = ""
    @Published private(set) var rules: [AppRule] = []
    @Published private(set) var others = ""
    @Published private(set) var inUse: [String] = []
    @Published private(set) var chats: [ChatRow] = []
    /// whether Claude Code's process list could be read (cli.js overview: chats.liveKnown) - «Ukendt tilstand» says why
    @Published private(set) var liveKnown = true
    // review skive 1-3 #4: when the shown measurement was taken, and whether the latest attempt failed (the old view stays,
    // with a warning - never silently)
    @Published private(set) var measuredAt: Date? = nil
    @Published private(set) var lastError: String? = nil
    @Published private(set) var lastTry: Date? = nil
    // the panel's own answer from macOS (PermissionLogic.swift), measured at every load and right after every press
    @Published private(set) var local: [String: Bool] = [:]
    @Published private(set) var actionsSeq = 0
    let actions = PermActions(sys: MacPermSystem())
    private var busy = false
    private var again = false
    private var loadedAt = Date.distantPast

    init() {
        // every press redraws at once (actionsSeq), and reads the overview again when macOS may have changed something
        actions.changed = { [weak self] reload in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.measureLocal(); self.actionsSeq += 1
                if reload { self.load(force: true) }
            }
        }
    }

    /// One row's button and words: the gateway's measurement, the panel's own, and how old the gateway's is (middel 2).
    func view(_ p: MacPerm, remoteOn: Bool) -> PermView {
        permView(id: p.id, state: p.state, local: local[p.id], asked: actions.asked.contains(p.id),
                 gateway: gatewayReading(measuredAtMs: p.measuredAt, panelStartMs: PanelStart.ms, remoteOn: remoteOn))
    }
    func measureLocal() { local = Dictionary(uniqueKeysWithValues: tccServices.keys.compactMap { k in actions.local(k).map { (k, $0) } }) }
    func stale() -> Bool { Date().timeIntervalSince(loadedAt) > 30 }
    /// force: after a press, or when the person comes back from System Settings - now, not at the next tick (a run that is
    /// already busy is followed by one more).
    func load(force: Bool = false) {
        // both sections ask at the same moment (onAppear, the shared tick): one run, the other is a no-op
        if busy { if force { again = true }; return }
        guard force || Date().timeIntervalSince(loadedAt) > 5 else { return }
        busy = true; loadedAt = Date()
        // 30 s: `claude agents --json` may take up to 15 s and each Codex chat one lsof (VURDERET); diagnose keeps runCLI's 20 s
        runCLIResult(["overview", "--json"], timeout: 30) { out, err in MainActor.assumeIsolated { OverviewStore.shared.apply(out, err) } }
    }

    private func apply(_ out: String, _ err: String?) {
        busy = false; lastTry = Date()
        measureLocal()
        if again { again = false; DispatchQueue.main.async { OverviewStore.shared.load(force: true) } }
        guard let d = try? JSONSerialization.jsonObject(with: Data(out.utf8)) as? [String: Any] else {
            failed = true; lastError = err ?? L("svaret var ikke et overblik"); return
        }
        failed = false; loaded = true; lastError = nil
        measuredAt = (d["at"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) } ?? Date()
        let mac = d["macos"] as? [String: Any] ?? [:]
        perms = (mac["rows"] as? [[String: Any]] ?? []).map { r in
            // only a System Settings page may be opened from here - any other address is dropped
            let link = (r["link"] as? String).flatMap { $0.hasPrefix("x-apple.systempreferences:") ? URL(string: $0) : nil }
            return MacPerm(id: s(r["id"]), name: s(r["name"]), ok: r["ok"] as? Bool, state: s(r["state"]), says: s(r["says"]), app: s(r["app"]),
                           path: s(r["settingsPath"]), link: link, fix: s(r["fix"]), measuredAt: r["measuredAt"] as? Double)
        }
        let at = mac["attribution"] as? [String: Any] ?? [:]
        attribution = s(at["why"]) + (s(at["gatewayParent"]).isEmpty ? "" : L(" Målt: gatewayens forælder var \(s(at["gatewayParent"]))."))
        let apps = d["apps"] as? [String: Any] ?? [:]
        rules = (apps["rules"] as? [[String: Any]] ?? []).map { r in
            AppRule(id: s(r["id"]), label: s(r["label"]), apps: (r["apps"] as? [String] ?? []) + (r["browsers"] as? [String] ?? []), why: s(r["why"]))
        }
        let o = apps["others"] as? [String: Any] ?? [:]
        others = "\(s(o["label"])): \(s(o["why"]))"
        inUse = (apps["inUse"] as? [[String: Any]] ?? []).filter { $0["ownerAlive"] as? Bool == true }.map { s($0["app"]) }
        // 0.5.5 (F53, F54): the old line «Remote til/fra · Terminal-adgang · forbindelser · postbuddet» is gone - Remote and the terminal
        // stand above every page, and what stops ChatGPT is said in words on «Nu» (NowLogic.swift queueBlockLine)
        let c = d["chats"] as? [String: Any] ?? [:]
        liveKnown = c["liveKnown"] as? Bool != false
        chats = (c["list"] as? [[String: Any]] ?? []).compactMap { r in
            guard let q = queueItem(r) else { return nil }   // a row without a session id cannot be shown (or kept apart) anyway
            let m = r["may"] as? [String: Any] ?? [:]
            return ChatRow(id: q.id, chat: s(r["chat"]), agent: s(r["agent"]), active: r["active"] as? Bool,
                           state: s(r["stateLabel"]), see: may(m["see"]), send: may(m["send"]), wake: may(m["wake"]), queue: q)
        }
    }
}

extension View {
    /// DiagnosticsView's rules: load when shown, every 60 s while seen, and again when the window is shown after 30 s.
    func overviewRefresh(_ store: OverviewStore) -> some View {
        self.onAppear { store.load() }
            .onReceive(OverviewStore.tick) { _ in if OverviewStore.windowSeen() { store.load() } }
            .onReceive(OverviewStore.seen) { _ in if OverviewStore.windowSeen() && store.stale() { store.load() } }
            // back from System Settings (or macOS' dialog): measure again at once
            .onReceive(OverviewStore.active) { _ in store.load(force: true) }
    }
}

private let hhmm: DateFormatter = { let f = DateFormatter(); f.dateFormat = "HH:mm"; return f }()

/// review skive 1-3 #4: «målt kl. HH:MM» always, and a warning when the latest attempt failed (the shown view is then older).
struct OverviewStatus: View {
    @ObservedObject var store: OverviewStore
    var body: some View {
        if !store.loaded {
            Text(store.failed ? L("Overblikket kunne ikke læses\(store.lastError.map { ": \($0)" } ?? ".")") : L("Tjekker…")).foregroundStyle(.secondary)
        } else {
            if let at = store.measuredAt { Text(L("målt kl. \(hhmm.string(from: at))")).font(.caption).foregroundStyle(.secondary) }
            if let e = store.lastError {
                Label(L("Seneste opdatering\(store.lastTry.map { L(" kl. \(hhmm.string(from: $0))") } ?? "") fejlede: \(e). Visningen herunder er fra kl. \(store.measuredAt.map { hhmm.string(from: $0) } ?? "?")."),
                      systemImage: "exclamationmark.triangle.fill").font(.caption).foregroundStyle(.orange)
            }
        }
    }
}

func mark(_ ok: Bool?) -> (String, Color) {
    switch ok { case .some(true): ("checkmark.circle.fill", .green); case .some(false): ("xmark.octagon.fill", .red); default: ("questionmark.circle", .secondary) }
}

/// «Tilladelser» (under «Mere» since 0.5.5): macOS permissions (as the gateway measured them, with the panel's own answer beside it),
/// a button where something must be done, and - folded - why macOS names «Computer MCP Remote» (F48) and the apps Computer MCP may
/// control (F49, F50). A permission that is missing also stands on «Nu» with its button (N2: PermissionRowView, the same row).
struct PermissionsView: View {
    @ObservedObject private var store = OverviewStore.shared
    var body: some View {
        Group {
            OverviewStatus(store: store)
            if let n = placementNote(bundlePath: Bundle.main.bundlePath) {
                Label(n, systemImage: "folder.badge.questionmark").font(.caption).foregroundStyle(.orange)
            }
            ForEach(store.perms) { p in PermissionRowView(p: p) }
            if !store.attribution.isEmpty {
                DisclosureGroup(L("Hvorfor står der Computer MCP Remote?")) { Text(store.attribution).font(.caption).foregroundStyle(.secondary) }
            }
            if store.loaded {
                DisclosureGroup(L("Apps Computer MCP må styre")) {
                    Text(store.others).font(.caption)
                    ForEach(store.rules) { r in
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(r.label) (\(r.apps.count))").font(.callout.weight(.medium))
                            Text(r.why).font(.caption).foregroundStyle(.secondary)
                            Text(r.apps.joined(separator: ", ")).font(.caption.monospaced()).foregroundStyle(.secondary).textSelection(.enabled)
                        }
                    }
                    Text(store.inUse.isEmpty ? L("Ingen agent handler i et program lige nu.") : L("En agent handler i: \(store.inUse.joined(separator: ", ")) (én ad gangen pr. program)."))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .overviewRefresh(store)
    }
}

/// One macOS permission: its state, where it is in System Settings, the measurement's words, and its button - «Giv adgang», «Ret»
/// (with its confirmation) or «Genstart panelet» (PermissionLogic.swift decides which). Drawn under «Mere» › Tilladelser, and on
/// «Nu» while it is missing (N2) - the same row, the same PermActions, so a press and its answer show in both.
struct PermissionRowView: View {
    let p: MacPerm
    @ObservedObject private var store = OverviewStore.shared
    @ObservedObject private var panel = Panel.shared
    var body: some View {
        let a = store.actions
        let v = store.view(p, remoteOn: panel.remoteOn)
        VStack(alignment: .leading, spacing: 4) {
            let (icon, color) = mark(v.ok)
            Label(p.name + ": " + (v.ok == true ? L("ok") : v.ok == false ? L("mangler") : L("ukendt")), systemImage: icon).foregroundStyle(color)
            Text(L("Gælder: \(p.app)")).font(.caption).foregroundStyle(.secondary)
            Text(p.path).font(.caption).textSelection(.enabled)
            if !p.says.isEmpty { Text(p.says).font(.caption).foregroundStyle(.secondary).lineLimit(3) }
            if !v.note.isEmpty { Text(v.note).font(.caption) }
            if a.confirming == p.id {
                Text(L("Den gamle tilladelse fjernes, og macOS spørger igen.")).font(.callout)
                HStack {
                    Button(L("Fjern og spørg igen")) { a.confirmFix(p.id) }.buttonStyle(.solid(approveBlue))
                    Button(L("Annullér")) { a.cancelFix() }
                }
            } else if !v.buttons.isEmpty {
                HStack {
                    ForEach(v.buttons, id: \.self) { b in
                        switch b {
                        case .grant: Button { a.grant(p.id) } label: { Label(L("Giv adgang"), systemImage: "hand.raised") }
                        case .fix: Button { a.askFix(p.id) } label: { Label(L("Ret"), systemImage: "wrench.and.screwdriver") }
                        case .restart: Button { a.restart() } label: { Label(L("Genstart panelet"), systemImage: "arrow.clockwise") }
                        }
                    }
                }
                if v.buttons.contains(.restart) {
                    Text(restartNote(Bundle.main.bundlePath))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            if let m = a.message[p.id] { Text(m).font(.caption).foregroundStyle(.secondary) }
            if v.ok == false && !p.fix.isEmpty { Text(L("I hånden: \(p.fix)")).font(.caption).foregroundStyle(.secondary).textSelection(.enabled) }
        }
    }
}

/// The real macOS behind PermActions. Nothing here runs by itself: each call is a press in «Tilladelser».
final class MacPermSystem: PermSystem {
    func axTrusted(prompt: Bool) -> Bool {
        // "AXTrustedCheckOptionPrompt" is kAXTrustedCheckOptionPrompt's value (a C global, read here without the concurrency note)
        AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": prompt] as CFDictionary)
    }
    func screenPreflight() -> Bool { CGPreflightScreenCaptureAccess() }
    func screenRequest() -> Bool { CGRequestScreenCaptureAccess() }
    func tccReset(_ args: [String], _ done: @escaping (Int32?, String, String) -> Void) {
        // only ever `reset <Accessibility|ScreenCapture> dk.agent360.computer-mcp.remote` (tccResetArgs), after fixRefusal
        runTccutil(args, exe: "/usr/bin/tccutil", done: done)
    }
    func open(_ url: URL) -> Bool { url.absoluteString.hasPrefix("x-apple.systempreferences:") && NSWorkspace.shared.open(url) }
    func panelActive() -> Bool { NSApp.isActive }
    func later(_ seconds: Double, _ block: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: block) }
    func relaunch(appPath: String, pid: Int32) -> Bool {
        // a small waiter: when this pid is gone (at most 60 s), open the app again from where it lies. One `open`, nothing kept.
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", "i=0; while kill -0 \"$1\" 2>/dev/null; do i=$((i+1)); [ $i -gt 300 ] && exit 1; sleep 0.2; done; exec /usr/bin/open \"$2\"",
                       "cmcp-genstart-panel", String(pid), appPath]
        p.standardInput = FileHandle.nullDevice; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
        return (try? p.run()) != nil
    }
    func quit() { NSApp.terminate(nil) }
    var bundlePath: String { Bundle.main.bundlePath }
    var bundleID: String? { Bundle.main.bundleIdentifier }
    var ownDesignatedRequirement: String? { ownDesignatedRequirementNow() }
    var buildPath: String? { buildAppPath(remoteScript: Bundle.main.object(forInfoDictionaryKey: "CMCPRemoteScript") as? String) }
    func designatedRequirement(atPath path: String) -> String? { designatedRequirementAt(path) }
}

// MARK: - A4: the star card on «Nu»

/// The two local counters and the owner's answer. Counted locally; nothing is sent.
@MainActor final class StjerneStore: ObservableObject {
    static let shared = StjerneStore()
    @Published private(set) var counts: StjerneCounts?
    @Published private(set) var state: StjerneState
    private var timer: Timer?

    init() {
        state = stjerneLoadState(at: Paths.file(stjerneStateFile))
        refresh()
        timer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            Task { @MainActor in if OverviewStore.windowSeen() { self?.refresh() } }
        }
    }

    private static func localDir() -> URL {
        if let e = ProcessInfo.processInfo.environment["CMCP_STATE_DIR"], !e.isEmpty { return URL(fileURLWithPath: e) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/state/computer-mcp")
    }

    func refresh() {
        let urls = [Self.localDir().appendingPathComponent(stjerneUsageLocalFile), Paths.file(stjerneUsageRemoteFile)]
        let files = urls.compactMap { try? Data(contentsOf: $0) }
        let c = stjerneCounts(files: files)
        if c != counts { counts = c }
    }

    private func answer(_ s: StjerneState) {
        state = s
        if !stjerneSaveState(s, to: Paths.file(stjerneStateFile)) {
            NSLog("Computer MCP panel: the star card's answer could not be saved")
        }
    }
    func closeMissing() { answer(stjerneAfterMissingClosed(state)) }
    func notNow() { answer(stjerneAfterNotNow(state, calls: counts?.calls ?? 0)) }
    func noThanks() { answer(stjerneAfterNoThanks(state)) }
    func star() { answer(stjerneAfterStar(state)) }
}

struct StjerneCardView: View {
    let highUnacked: Int
    @ObservedObject private var store = StjerneStore.shared
    @State private var askedMissing = false

    private func open(_ s: String) { if let u = URL(string: s) { NSWorkspace.shared.open(u) } }

    var body: some View {
        let shown = stjerneCard(counts: store.counts, highUnacked: highUnacked, state: store.state)
        if askedMissing && !store.state.missingClosed {
            Section {
                HStack(spacing: 8) {
                    Image(systemName: "lightbulb").foregroundStyle(.yellow)
                    Button(stjerneMissingLabel()) { open(stjerneWishURL) }.buttonStyle(.link)
                    Spacer()
                    Button { askedMissing = false; store.closeMissing() } label: { Image(systemName: "xmark") }
                        .buttonStyle(.borderless)
                        .accessibilityLabel(L("Luk"))
                }
            }
        } else if case .ask(let calls) = shown {
            Section {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: "star.fill").foregroundStyle(.yellow)
                    Text(stjerneCardText(calls: calls))
                }
                HStack(spacing: 8) {
                    Button(stjerneStarLabel()) { open(stjerneStarURL); store.star() }
                    Button(stjerneNotNowLabel()) { store.notNow() }
                    Button(stjerneNoThanksLabel()) { store.noThanks(); askedMissing = true }
                }
            }
        }
    }
}
