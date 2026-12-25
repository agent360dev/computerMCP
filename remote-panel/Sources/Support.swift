import SwiftUI
import AppKit
import UserNotifications

// Things the panel does while its window is open - and only then (the owner 7/11: closing the window stops
// everything; nothing runs hidden). A connection request is announced; the log monitor runs every 2 minutes;
// the diagnosis is refreshed every 10 seconds.

private func info(_ k: String) -> String? { Bundle.main.object(forInfoDictionaryKey: k) as? String }

/// Runs `node <cli.js> <args>` and hands back stdout. Same node and environment as the gateway.
/// review skive 1-3 #1: through runProcess - the output is read while it runs (over 64 KB never blocks), a run that does not
/// answer within 20 s is stopped, and `done` is always called once, on the main queue (so a caller's «busy» always clears).
func runCLI(_ args: [String], done: @escaping (String) -> Void) {   // also used by Overview.swift
    runCLIResult(args) { out, _ in done(out) }
}

/// The same, with the error when the run failed (did not start, timed out, exited non-zero) - for a view that says so.
func runCLIResult(_ args: [String], timeout: TimeInterval = 20, done: @escaping (String, String?) -> Void) {
    guard let node = info("CMCPNode"), let script = info("CMCPRemoteScript") else { return done("", L("node eller cli.js mangler i appens Info.plist")) }
    var env = ProcessInfo.processInfo.environment
    env["CMCP_REMOTE_DIR"] = Paths.dir.path
    runProcess(node, [script] + args, env: env, timeout: timeout) { r in
        let s = String(data: r.out, encoding: .utf8) ?? ""
        DispatchQueue.main.async { done(s, r.error) }
    }
}

/// Brings the window forward (it exists as long as the app runs).
@MainActor enum Opener {
    /// Found by its title alone: a window that is minimised, hidden or ordered out says it cannot become main (measured 24/12-2026),
    /// so asking for that as well found nothing exactly when the window had to come back.
    static func front() {
        if NSApp.isHidden { NSApp.unhideWithoutActivation() }
        guard let w = NSApp.windows.first(where: { $0.title == "Computer MCP Remote" }) else { return }
        // Ordering front leaves a window on the desktop it was on, also when nobody can see that desktop (measured 24/12-2026).
        // With this it comes to a desktop that is shown; the screen the person is looking at does not switch.
        w.collectionBehavior.insert(.moveToActiveSpace)
        w.makeKeyAndOrderFront(nil)
    }
    static func show() {
        NSApp.activate()
        front()
    }
}

/// A new connection request is announced once: a notification with sound, and the window brought forward.
@MainActor final class RequestNotifier {
    static let shared = RequestNotifier()
    private var seen = Set<String>()
    private var authorised = false
    private var held = false   // review r1 lav 8: a new request's window waits while «Giv adgang» looks for macOS' dialog
    // B11: queue items that need the owner, announced once each - the chat's name and one line (AttentionLogic.swift)
    private var seenAttention = Set<String>()
    private let startedAt = Double(nowMs())

    func prepare() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { ok, _ in
            Task { @MainActor in RequestNotifier.shared.authorised = ok }
        }
    }

    func check(_ pending: [PendingRow]) {
        var new = 0
        for p in pending where !seen.contains(p.id) && Double(nowMs()) < p.expiresAt {
            seen.insert(p.id); new += 1
            post(L("\(p.name) vil forbinde - kode \(p.code)"), L("Godkend i Computer MCP Remote med Touch ID."))
        }
        // the window comes forward and goes to «Nu» (0.5.5, question 3: the request on top of «Venter på dig») - held while a «Giv adgang» stands (r1 lav 8)
        let w = requestWindow(newRequests: new, held: held, grantInProgress: OverviewStore.shared.actions.grantInProgress)
        held = w.held
        if w.show {
            Opener.show()
            PanelNav.shared.newRequests(1)   // never left on a page out of sight - go to «Nu» (pageForNewRequests)
        }
    }

    /// B11 (A3/A7): something in the bridge's queue needs the owner - a notification with sound, within 60 s of the chat asking
    /// (the gateway's 10-s round + this 1-s timer). Only what the gateway calls «KRÆVER DIG»; the window is not pulled forward.
    func checkAttention(_ rows: [AttentionRow]) {
        let r = attentionNotes(rows, seen: seenAttention, since: startedAt)
        seenAttention = r.seen
        for n in r.notes { post(n.title, n.body) }
    }

    /// B1 skubporten: a NEW push request is announced the same way - a notification with sound, the window forward on
    /// «Nu» (held while a «Giv adgang» stands, as above). Its own seen-list: a push id never mutes a connection.
    private var seenPush = Set<String>()
    private var heldPush = false
    func checkPush(_ requests: [PushRequest]) {
        var new = 0
        for r in requests where !seenPush.contains(r.id) && Double(nowMs()) < r.expiresAt {
            seenPush.insert(r.id); new += 1
            post(L("\(r.title) venter på dit ja"), L("Se diffen og godkend med Touch ID i Computer MCP Remote - eller afvis."))
        }
        let w = requestWindow(newRequests: new, held: heldPush, grantInProgress: OverviewStore.shared.actions.grantInProgress)
        heldPush = w.held
        if w.show {
            Opener.show()
            PanelNav.shared.newRequests(1)
        }
    }

    private func post(_ title: String, _ body: String) {
        if authorised {
            let c = UNMutableNotificationContent()
            c.title = title; c.body = body; c.sound = .default
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
            return
        }
        // Not allowed (yet): macOS's own notification through osascript, so a request is never silent.
        let esc = { (s: String) in s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        p.arguments = ["-e", "display notification \"\(esc(body))\" with title \"Computer MCP\" subtitle \"\(esc(title))\" sound name \"Glass\""]
        try? p.run()
    }
}

/// The log monitor (mcp-server/remote/monitor.js), run from here every 2 minutes. One run at a time.
@MainActor final class LogMonitor {
    static let shared = LogMonitor()
    private var running = false
    func runSoon() {
        guard !running else { return }
        running = true
        runCLI(["monitor", "--once"]) { _ in LogMonitor.shared.running = false }
    }
}

/// `check` is diagnose.js' own id for the check (gateway, tunnel, alerts, error …) - «Fejl og advarsler» needs it (IssuesLogic.swift).
struct DiagCheck: Identifiable { let id = UUID(); var check = ""; let level: String; let title: String; let detail: String; let fix: String }

/// `cli.js diagnose --json`: the same checks ChatGPT and the command line see. review r1 lav 7: one shared store, loaded by
/// the panel's window itself (PanelView: at start, every 60 s while seen, again when shown after 30 s - the rules the old
/// single page had), so the sidebar's mark is current on every page - not only once «Fejl og advarsler» is opened.
@MainActor final class DiagStore: ObservableObject {
    static let shared = DiagStore()
    // #234: every 60 s (was 10 s - a new node process each time); review 2a #4: one shared timer, not one rebuilt per redraw
    static let tick = Timer.publish(every: 60, on: .main, in: .common).autoconnect()
    static let seen = NotificationCenter.default.publisher(for: NSWindow.didChangeOcclusionStateNotification)
    @Published private(set) var checks: [DiagCheck] = []
    @Published private(set) var loaded = false
    private var busy = false
    private var loadedAt = Date.distantPast
    /// checks that are not ok - the sidebar's number (nil until the first run answered)
    var problems: Int? { loaded ? checks.filter { $0.level != "ok" }.count : nil }
    func stale() -> Bool { Date().timeIntervalSince(loadedAt) > 30 }
    static func windowSeen() -> Bool { NSApp.windows.contains { $0.isVisible && $0.occlusionState.contains(.visible) } }
    func load() {
        guard !busy else { return }
        busy = true; loadedAt = Date()
        runCLI(["diagnose", "--json"]) { out in
            MainActor.assumeIsolated {
                let st = DiagStore.shared
                st.busy = false
                guard let d = try? JSONSerialization.jsonObject(with: Data(out.utf8)) as? [String: Any],
                      let list = d["checks"] as? [[String: Any]] else { return }
                st.checks = list.map { DiagCheck(check: $0["id"] as? String ?? "", level: $0["level"] as? String ?? "warn", title: $0["title"] as? String ?? "",
                                                 detail: $0["detail"] as? String ?? "", fix: $0["fix"] as? String ?? "") }
                st.loaded = true
            }
        }
    }
}

extension View {
    /// The diagnosis' rules (#234): at start, every 60 s while the window can be seen, again when shown after 30 s.
    func diagRefresh(_ store: DiagStore) -> some View {
        self.onAppear { store.load() }
            .onReceive(DiagStore.tick) { _ in if DiagStore.windowSeen() { store.load() } }   // #234: not while nobody can see it
            .onReceive(DiagStore.seen) { _ in if DiagStore.windowSeen() && store.stale() { store.load() } }   // review 2a #4
    }
}
