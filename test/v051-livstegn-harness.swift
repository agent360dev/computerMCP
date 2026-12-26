import Foundation
import CryptoKit

// The panel's half of test/v051-livstegn.mjs: the REAL Skubport.swift (its store, cut before the card's view), Control.swift and
// Panel.swift, without a window, on a disk that can be made slow. The .mjs compiles this file with copies of the sources where
// - ControlFile.atomicWrite calls slowDisk() right before its open(), the call that hung for up to 46 s on 23/12, and
// - SkubStore's key can be set from here, so prepare() and the login Keychain are never touched.
// Built with -D CMCP_STOP_HARNESS (Panel.authenticate answers yes without Touch ID, as in test/remote-stop-e2e.mjs).
//
//   v051-livstegn-harness <control folder> <hex seed of the test's own key>
//
// Line commands on stdin, one JSON line per answer on stdout. `slow` is taken by the reading thread itself, so it works while
// the main thread hangs; the others run on the main thread, like a press in the window.

enum Slow {
    private static let lock = NSLock()
    private static var seconds = 0.0
    static func set(_ v: Double) { lock.lock(); seconds = v; lock.unlock() }
    static var now: Double { lock.lock(); defer { lock.unlock() }; return seconds }
}
/// Called by the copy of ControlFile.atomicWrite, on whatever thread writes.
func slowDisk() { let s = Slow.now; if s > 0 { Thread.sleep(forTimeInterval: s) } }

func say(_ o: [String: Any]) {
    let d = (try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(d + Data("\n".utf8))
}

@main
struct LivHarness {
    /// The longest time the main thread went without running its 0.1 s timer, since `gap` was last asked.
    @MainActor static var beatAt = DispatchTime.now().uptimeNanoseconds
    @MainActor static var gapMs = 0
    @MainActor static func beat() {
        let t = DispatchTime.now().uptimeNanoseconds
        gapMs = max(gapMs, Int((t - beatAt) / 1_000_000)); beatAt = t
    }

    @MainActor static func main() {
        signal(SIGPIPE, SIG_IGN)   // as App.swift's main
        _ = beatAt                 // a static is set at first use: read it before beat() reads the clock, or the subtraction underflows
        let a = CommandLine.arguments
        guard a.count == 3, ProcessInfo.processInfo.environment["CMCP_REMOTE_DIR"] == a[1],
              FileManager.default.fileExists(atPath: a[1] + "/liv-fixture"), let key = pushKey(hex: a[2]) else {
            fputs("refusing to run without an explicitly marked temporary control folder\n", stderr)
            exit(2)
        }
        Slow.set(Double(ProcessInfo.processInfo.environment["CMCP_LIV_SLOW"] ?? "") ?? 0)
        SkubStore.shared.key = key
        // the same timer as App.swift: every second, in .common mode
        let t = Timer(timeInterval: 1, repeats: true) { _ in MainActor.assumeIsolated { SkubStore.shared.tick() } }
        RunLoop.main.add(t, forMode: .common)
        let b = Timer(timeInterval: 0.1, repeats: true) { _ in MainActor.assumeIsolated { beat() } }
        RunLoop.main.add(b, forMode: .common)
        Thread.detachNewThread {
            while let line = readLine() {
                let p = line.split(separator: " ").map(String.init)
                if p.first == "slow" { Slow.set(p.count > 1 ? Double(p[1]) ?? 0 : 0); say(["cmd": "slow"]); continue }
                DispatchQueue.main.async { MainActor.assumeIsolated { handle(p) } }
            }
            exit(0)   // the test went away
        }
        say(["cmd": "ready", "pid": Int(getpid())])
        RunLoop.main.run()
    }

    @MainActor static func handle(_ p: [String]) {
        let cmd = p.first ?? ""
        switch cmd {
        case "requests":
            say(["cmd": cmd, "n": SkubStore.shared.open.count])
        case "gap":
            beat(); say(["cmd": cmd, "ms": gapMs]); gapMs = 0
        case "approve":
            let r = SkubStore.shared.open.first
            if let r { SkubStore.shared.approve(r) }
            say(["cmd": cmd, "found": r != nil])
        case "stop":
            Panel.shared.emergencyStop(); say(["cmd": cmd])
        case "quit":   // what App.swift's applicationWillTerminate does first; the hang stands for its write to control.json
            PanelAlive.quit(); say(["cmd": cmd]); Thread.sleep(forTimeInterval: p.count > 1 ? Double(p[1]) ?? 0 : 0)
        case "hang":
            say(["cmd": cmd]); Thread.sleep(forTimeInterval: p.count > 1 ? Double(p[1]) ?? 0 : 0)
        default:
            say(["cmd": cmd, "error": "unknown command"])
        }
    }
}
