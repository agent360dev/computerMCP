import Foundation
import AppKit

// The whiteboard service - an optional component that is installed separately (#1200); its HTTP contract is
// mcp-server/remote/WHITEBOARD-PROTOCOL.md. What the panel starts is Remote's own starter
// (mcp-server/remote/whiteboard-starter/main.js, the app's CMCPWhiteboardScript): it runs the installed release, or starts
// nothing and writes «not-installed» with the reason into starter.json (WhiteboardLogic.swift has the panel's words for it).
// The service runs on its own:
// Emergency STOP never touches it, so boards stay saved and the TV keeps showing them when AI access stops.
struct WBDisplay: Identifiable, Equatable { let id: String; let name: String; let kind: String; let showing: Bool }

struct WBSnapshot: Equatable {
    var running = false, pid: Int32 = 0, boards = 0, syncClients = 0, displayClients = 0, port = 0
    var editorUrl: String?, activeBoard: String?, code: String?
    var displays: [WBDisplay] = [], recent: [Row] = [], errors: [Row] = []
    /// (#1200) starter.json as the starter wrote it (its own file beside status.json): read here, understood by
    /// WhiteboardLogic.swift (readStarterRecord) - the purge harnesses compile this file without that one
    var starterJSON: Data?
}

private func n(_ x: Any?) -> Double { (x as? NSNumber)?.doubleValue ?? 0 }
private func s(_ x: Any?) -> String? { x as? String }

@MainActor
final class Whiteboard: ObservableObject {
    static let shared = Whiteboard()
    @Published var snap = WBSnapshot()
    @Published var notice: String?
    /// B7: the key that lets THIS panel delete a board for ever (PurgeLogic.swift). Made fresh by every start() and written
    /// only to the starter's stdin; held in memory only - never on disk, in a log, in UserDefaults or in an environment.
    /// nil = no key (the board was started some other way, or before this panel was opened): deleting for ever is impossible.
    private(set) var purgeKey: String?

    static var dir: URL {
        if let e = ProcessInfo.processInfo.environment["CMCP_WHITEBOARD_DIR"], !e.isEmpty { return URL(fileURLWithPath: e) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/state/computer-mcp/whiteboard")
    }

    private var lastStamp: String?, lastBeat = 0.0, lastStarterStamp: String?
    func refresh() {
        let url = Self.dir.appendingPathComponent("status.json"), stamp = fileStamp(url)   // #303: unchanged file = nothing to parse
        let starterURL = Self.dir.appendingPathComponent("starter.json"), starterStamp = fileStamp(starterURL)
        if let st = stamp, st == lastStamp, starterStamp == lastStarterStamp {
            var w = snap; w.running = processAlive(snap.pid) && Double(nowMs()) - lastBeat < 6000
            if w != snap { snap = w; panelProbe("wb running=\(w.running)") }
            return
        }
        lastStamp = stamp; lastStarterStamp = starterStamp
        var w = WBSnapshot()
        w.starterJSON = try? Data(contentsOf: starterURL)
        if let data = try? Data(contentsOf: Self.dir.appendingPathComponent("status.json")),
           let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            w.pid = Int32(n(d["pid"]))
            lastBeat = n(d["heartbeatAt"])
            w.running = processAlive(w.pid) && Double(nowMs()) - lastBeat < 6000
            w.port = Int(n(d["port"]))
            w.boards = Int(n(d["boards"])); w.syncClients = Int(n(d["syncClients"])); w.displayClients = Int(n(d["displayClients"]))
            w.editorUrl = s(d["editorUrl"]); w.code = s(d["code"]); w.activeBoard = s((d["activeBoard"] as? [String: Any])?["name"])
            w.displays = (d["displays"] as? [[String: Any]] ?? []).map {
                WBDisplay(id: s($0["id"]) ?? "?", name: s($0["name"]) ?? "?", kind: s($0["kind"]) ?? "?", showing: $0["showing"] as? Bool ?? false)
            }
            w.recent = (d["recent"] as? [[String: Any]] ?? []).enumerated().map { i, r in
                // review b #6: the tool and the outcome as the service said them, so «Alle kald» does not have to take the title apart
                Row(id: "w\(i)", at: n(r["at"]), title: L("tavle · \(s(r["actor"]) ?? "?") · \(s(r["tool"]) ?? "?")"),
                    detail: s(r["outcome"]) ?? "", ok: s(r["outcome"]) == "ok",
                    tool: "\(s(r["actor"]) ?? "?") · \(s(r["tool"]) ?? "?")", outcome: s(r["outcome"]))
            }
            w.errors = (d["errors"] as? [[String: Any]] ?? []).enumerated().map { i, r in
                Row(id: "we\(i)", at: n(r["at"]), title: L("tavle: \(s(r["kind"]) ?? L("fejl"))"), detail: s(r["message"]) ?? "", ok: false)
            }
        }
        if w != snap { snap = w; panelProbe("wb running=\(w.running) boards=\(w.boards)") }   // #234: no redraw when nothing changed
    }

    func startIfNeeded() {
        refresh()
        if !snap.running { start() }
    }

    /// Started in its own session with posix_spawn(SETSID): it is not the panel's or the gateway's to take down.
    /// B7: with --purge-key-stdin and a pipe as stdin. A fresh key per start (Restart too) is its first line, and then the
    /// pipe is CLOSED at once: the starter reads that one line and stops (later lines are ignored), the 65 bytes fit in the
    /// pipe whether or not node has started reading, the end of the pipe tells the starter there is nothing more without a
    /// wait, and the panel keeps no descriptor open per start. Holding it open would protect nothing - the key is only
    /// ever the first line.
    func start() {
        purgeKey = nil   // the old start's key dies with it - never carried over
        guard let node = Bundle.main.object(forInfoDictionaryKey: "CMCPNode") as? String,
              let script = Bundle.main.object(forInfoDictionaryKey: "CMCPWhiteboardScript") as? String,
              FileManager.default.isExecutableFile(atPath: node), FileManager.default.fileExists(atPath: script) else {
            notice = L("Appen ved ikke, hvor node eller tavle-tjenesten ligger. Byg den igen med remote-panel/build.sh.")
            return
        }
        try? FileManager.default.createDirectory(at: Self.dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = [(node as NSString).deletingLastPathComponent, "/opt/homebrew/bin", "/usr/local/bin", env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"].joined(separator: ":")
        env["CMCP_WHITEBOARD_DIR"] = Self.dir.path
        let argv: [UnsafeMutablePointer<CChar>?] = [strdup(node), strdup(script), strdup("--purge-key-stdin"), nil]
        let envp: [UnsafeMutablePointer<CChar>?] = env.map { strdup("\($0.key)=\($0.value)") } + [nil]
        defer { argv.forEach { free($0) }; envp.forEach { free($0) } }
        var attr: posix_spawnattr_t?, fa: posix_spawn_file_actions_t?
        posix_spawnattr_init(&attr); posix_spawn_file_actions_init(&fa)
        defer { posix_spawnattr_destroy(&attr); posix_spawn_file_actions_destroy(&fa) }
        // its own session, and none of the panel's descriptors (the gateway's key pipe above all)
        posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETSID | POSIX_SPAWN_CLOEXEC_DEFAULT))
        let log = Self.dir.appendingPathComponent("service.log").path
        var keyPipe: [Int32] = [-1, -1]
        if pipe(&keyPipe) != 0 {
            notice = L("Tavle-tjenesten kunne ikke starte: intet rør til dens nøgle (\(String(cString: strerror(errno))))"); return
        }
        for fd in keyPipe { _ = fcntl(fd, F_SETFD, FD_CLOEXEC) }   // no other child of the panel may inherit either end
        _ = fcntl(keyPipe[1], F_SETNOSIGPIPE, 1)                  // a starter that died at once must not take the panel down
        defer { for fd in keyPipe where fd >= 0 { close(fd) } }
        posix_spawn_file_actions_adddup2(&fa, keyPipe[0], 0)   // the read end becomes its stdin (fd 0), and only that
        posix_spawn_file_actions_addopen(&fa, 1, log, O_WRONLY | O_CREAT | O_APPEND, 0o600)
        posix_spawn_file_actions_adddup2(&fa, 1, 2)
        var pid: pid_t = 0
        let rc = posix_spawn(&pid, node, &fa, &attr, argv, envp)
        guard rc == 0 else { notice = L("Tavle-tjenesten kunne ikke starte: \(String(cString: strerror(rc)))"); return }
        close(keyPipe[0]); keyPipe[0] = -1
        if let pk = newPurgeKey() {
            let line = Array((pk + "\n").utf8)
            let wrote = line.withUnsafeBytes { write(keyPipe[1], $0.baseAddress, $0.count) }
            if wrote == line.count { purgeKey = pk }   // only a key the starter has in full is kept
        }
        close(keyPipe[1]); keyPipe[1] = -1   // closed at once (see above)
        chmod(log, 0o600)
        // reap it if it ends while the panel runs; after the panel quits, launchd adopts it
        DispatchQueue.global().async { var st: Int32 = 0; waitpid(pid, &st, 0) }
        notice = nil
    }

    func restart() {
        refresh()
        let pid = snap.pid, code = snap.code
        if isBoard(pid, code) { kill(pid, SIGTERM) } else if pid > 1 { notice = L("«Genstart» stoppede ikke pid \(pid): det er ikke den tavle-tjeneste, dette panel kender. En ny start blev prøvet.") }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            if isBoard(pid, code) { kill(pid, SIGKILL) }
            self?.start()
        }
    }

    /// When the panel quits, the service goes too: no process is left running in the background.
    func stop() {
        refresh()
        purgeKey = nil
        let pid = snap.pid
        if isBoard(pid, snap.code) { kill(pid, SIGTERM) }
    }

    /// Open the editor - and say so when it did not open (10/11: the button failed silently, and the owner got no answer).
    func openEditor() {
        guard let u = snap.editorUrl, let url = URL(string: u) else {
            notice = L("Editorens adresse kendes ikke endnu. Kører tavlen? Tryk «Genstart», og prøv igen."); return
        }
        notice = NSWorkspace.shared.open(url) ? nil : L("macOS åbnede ikke editoren. Åbn \(u) i Chrome.")
    }
}

/// Only the whiteboard service may be stopped from the panel. After a crash its old pid can be reused by ANOTHER node
/// process (a chat's test, the gateway), so «the command is node» is not enough: the command line must be the board's
/// own server (11/11, found by the whiteboard chat in #627). The service writes the folder its code runs from into
/// status.json («code»), and its command line starts a file in exactly that folder (main.js in 705fbca, service.js in later
/// releases and the bundled copy - review 11/11). Matching that folder also rules out a test's board in another worktree.
/// While the starter waits to restart a crashed service, status.json names the STARTER's pid and has no «code»: then the
/// command line must contain the exact script this panel starts (CMCPWhiteboardScript) - re-review 11/11.
func isBoard(_ pid: Int32, _ code: String?) -> Bool {
    guard pid > 1, let cmd = ps("command", pid) else { return false }
    if let dir = code, !dir.isEmpty, cmd.contains(dir.hasSuffix("/") ? dir : dir + "/") { return true }
    if let script = Bundle.main.object(forInfoDictionaryKey: "CMCPWhiteboardScript") as? String, !script.isEmpty, cmd.contains(script) { return true }
    return false
}

/// B7: the panel's «Papirkurv…» (Tavle & TV). The list, the confirmation and the answers are PurgeLogic.swift; this only
/// asks the service on 127.0.0.1 with Whiteboard's key, and asks Touch ID - the panel's own authenticate, the same as
/// approving a connection - before the one POST. No Touch ID, no POST: the request exists only inside its answer.
@MainActor
final class PurgeStore: ObservableObject {
    static let shared = PurgeStore()
    /// Every list read (or failure to read it) settles an answer that did not: the verdict goes by the board's id (review N1)
    @Published private(set) var trash: TrashView = .loading { didSet { flow.settle(trash) } }
    @Published private(set) var purgeLog: PurgeLogView = .loading
    @Published private(set) var flow = PurgeFlow()
    private var logRead = UUID()
    private let session = URLSession(configuration: purgeSessionConfiguration(), delegate: PurgeRedirectDelegate(), delegateQueue: nil)   // nothing on disk, no proxy (review M1)

    /// «Papirkurv…»: a fresh start of the sheet, and the list - but a deletion under way (Touch ID open, or the POST sent)
    /// is never reset: the sheet shows it again (review B1/L3: closing and reopening must not move a pending answer).
    func open() { if !flow.busy { flow = PurgeFlow() }; reload() }

    /// The list again (after a deletion, or «Hent igen») - the last answer stays on screen.
    func reload() {
        defer { reloadLog() }
        let wb = Whiteboard.shared
        wb.refresh()
        guard let key = wb.purgeKey else { trash = .message(purgeNoKeyText); return }
        guard wb.snap.running, let r = trashRequest(port: wb.snap.port, key: key) else { trash = .message(purgeNotRunningText); return }
        trash = .loading
        fetch(r) { [weak self] res in self?.trash = readTrash(res) }
    }

    private func reloadLog() {
        let read = UUID()
        logRead = read
        let wb = Whiteboard.shared
        wb.refresh()
        guard let key = wb.purgeKey else { purgeLog = .failed(purgeNoKeyText); return }
        guard wb.snap.running, let r = purgeLogRequest(port: wb.snap.port, key: key) else {
            purgeLog = .failed(purgeNotRunningText); return
        }
        purgeLog = .loading
        fetch(r) { [weak self] res in
            guard let self, self.logRead == read else { return }
            self.purgeLog = readPurgeLog(res)
        }
    }

    func ask(_ b: TrashBoard) { flow.ask(b) }
    func cancel() { flow.cancel() }

    /// «Slet permanent med Touch ID»: Touch ID first; only its yes leads to the POST.
    func confirm() {
        guard let b = flow.confirmed() else { return }
        // the answer carries the board its prompt named; it counts for that board only (review B1)
        Panel.shared.authenticate(purgeTouchIDReason(b), { [weak self] in self?.afterTouchID(true, b) },
                                  denied: { [weak self] in self?.afterTouchID(false, b) })
    }

    private func afterTouchID(_ ok: Bool, _ b: TrashBoard) {
        let wb = Whiteboard.shared
        guard let r = flow.touchID(ok: ok, board: b, port: wb.snap.port, key: wb.purgeKey, approval: PurgeApproval.current()) else { return }
        fetch(r) { [weak self] res in
            guard let self else { return }
            self.flow.answer(res)
            self.reload()   // after EVERY answer: the person sees what is actually in the trash now, and an unclear answer is settled by it
        }
    }

    private func fetch(_ r: URLRequest, _ done: @escaping @MainActor (NetResult) -> Void) {
        session.dataTask(with: r) { data, resp, err in
            let res: NetResult = (resp as? HTTPURLResponse).map { .answer($0.statusCode, data ?? Data()) } ?? netFailure(err)
            DispatchQueue.main.async { done(res) }
        }.resume()
    }
}

/// Punkt 46: the approval for a yes given now - the owner's name from Remote's config.json (read on each purge), else «owner».
extension PurgeApproval {
    static func current() -> PurgeApproval {
        let cfg = (try? Data(contentsOf: Paths.file("config.json"))).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        return make(by: cfg?["ownerName"] as? String)
    }
}
