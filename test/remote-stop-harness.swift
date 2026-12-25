import Foundation

// Compile with the production Control.swift and Panel.swift. No NSApplication,
// windows, authentication prompt, installed bundle, or copied STOP implementation.
//
// One-shot modes (`<dir>` / `<dir> close`): like a panel attached to an externally started gateway, this instance has no
// signing key - emergencyStop() must work in that supported fail-safe mode too.
//
// `<dir> serve`: the panel's own lifecycle. Line commands on stdin, one JSON answer per line on stdout. The real Panel
// starts ITS gateway child (startGateway: node + cli.js from this binary's embedded Info.plist, the key over stdin),
// signs every switch with its in-memory key, presses its real emergencyStop() - including the 1.5 s job and 30 s
// gateway SIGKILL fallbacks on the main queue - and restarts through setRemote(true). Built with -D CMCP_STOP_HARNESS
// only so authenticate() runs without the Touch ID prompt a headless test cannot answer.
//
// 21/11 (prøver uden tidsloft): `closewatch <gw>` / `stopwatch <gw> <tunnel> <pgid> <child>` are `close` / `stop` with
// reference checks ON THE PANEL'S OWN CLOCK, so a test can prove WHEN the panel's fallbacks ran without a wall-clock window
// that a loaded machine overshoots. Each check is a block on the same main queue as the panel's own fallback, scheduled
// before or after it: the main queue's timers fire in the order of their due time, and its blocks run in order, so a check
// due before the panel's kill runs before it, and one due after runs after it - however late the machine is. Each check
// writes `ps -o stat=` of the given pids (T = stopped, Z = dead but not reaped, null = gone) to <dir>/watch-<gw>.jsonl.
// One-shot mode prints `PRESS_MS <n>`: how long the STOP/close call took on the panel's monotonic clock (the claim lock).
@main
struct StopHarness {
    @MainActor static func main() {
        guard CommandLine.arguments.count >= 2,
              let dir = ProcessInfo.processInfo.environment["CMCP_REMOTE_DIR"],
              dir == CommandLine.arguments[1],
              FileManager.default.fileExists(atPath: dir + "/stop-e2e-fixture") else {
            fputs("refusing STOP without an explicitly marked temporary fixture\n", stderr)
            exit(2)
        }
        let panel = Panel()
        if CommandLine.arguments.count >= 3 && CommandLine.arguments[2] == "serve" { serve(panel) }
        let t0 = DispatchTime.now().uptimeNanoseconds
        if CommandLine.arguments.last == "close" { panel.shutdownChild() }
        else { panel.emergencyStop() }
        print("PRESS_MS \((DispatchTime.now().uptimeNanoseconds - t0) / 1_000_000)")
        // The real button schedules its SIGKILL fallback on the main queue at 1.5 s.
        // Keep that queue alive, including when its gateway already exited.
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 2.0))
        print(panel.notice ?? "STOP returned without a notice")
    }

    /// #1289: Terminal access is per platform. The harness plays one platform (its id: the last `terminal` command's, else
    /// CMCP_HARNESS_CLIENT, else "harness-client"); a row the gateway does not list is built here, as the panel would draw it.
    @MainActor static var platform = ProcessInfo.processInfo.environment["CMCP_HARNESS_CLIENT"] ?? "harness-client"
    @MainActor static func row(_ panel: Panel, _ id: String) -> ClientRow {
        panel.snap.clients.first { $0.id == id } ?? ClientRow(id: id, name: "harness", scopes: [], lastSeen: 0, sessions: 0, kind: "Cursor")
    }

    @MainActor static func answer(_ panel: Panel, _ cmd: String, _ extra: [String: Any] = [:]) {
        let r = row(panel, platform)
        var out: [String: Any] = ["cmd": cmd, "childRunning": panel.childRunning, "hasKey": panel.hasKey,
                                  "fresh": panel.snap.fresh, "gatewayPid": Int(panel.snap.pid), "notice": panel.notice ?? NSNull(),
                                  // 25/11 (R8 F1): the panel's own Terminal end and the one it shows - #1289: for the harness's platform
                                  "ownTerminalUntil": Int(panel.control.terminalByClient[platform] ?? 0), "terminalUntil": Int(panel.terminalUntil(for: r)),
                                  "ownSharedTerminalUntil": Int(panel.control.terminalUntil), "platform": platform,
                                  "ownTerminalByClient": panel.control.terminalByClient.mapValues { Int($0) },
                                  // R9 (9/12) KAN 2: how long this command held the panel's main thread, its refresh() included
                                  "handleMs": Int((DispatchTime.now().uptimeNanoseconds - handleStart) / 1_000_000)]
        for (k, v) in extra { out[k] = v }
        let data = (try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])) ?? Data("{}".utf8)
        FileHandle.standardOutput.write(data + Data("\n".utf8))
    }

    @MainActor static var handleStart: UInt64 = DispatchTime.now().uptimeNanoseconds
    @MainActor static func handle(_ panel: Panel, _ line: String) {
        let parts = line.split(separator: " ").map(String.init)
        guard let cmd = parts.first else { return }
        handleStart = DispatchTime.now().uptimeNanoseconds
        panel.refresh()
        switch cmd {
        case "start":
            panel.setRemote(true)
            // the panel sends its signed remoteEnabled 0.5 s after the key line; answer once that has happened
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { panel.refresh(); answer(panel, cmd) }
        case "approve":
            let row = panel.snap.pending.first { $0.id == (parts.count > 1 ? parts[1] : "") }
            if let row { panel.approve(row, choice: .withExecute) }
            answer(panel, cmd, ["found": row != nil])
        case "terminal":
            // `terminal <hours> [platform id]` - 0 hours = until switched off (TerminalLogic.swift)
            if parts.count > 2 { platform = parts[2] }
            panel.setTerminal(row(panel, platform), on: true, hours: parts.count > 1 ? Int(parts[1]) ?? 1 : 1)
            answer(panel, cmd)
        case "terminaloff":
            if parts.count > 1 { platform = parts[1] }
            panel.setTerminal(row(panel, platform), on: false, hours: 0)
            answer(panel, cmd)
        case "keep":
            // #1289 P2: `keep on|off [platform id]` - the real Panel.setKeep (Touch ID is answered yes in this harness)
            if parts.count > 2 { platform = parts[2] }
            panel.setKeep(row(panel, platform), parts.count > 1 && parts[1] == "on")
            answer(panel, cmd, ["keepRequests": panel.control.keepRequests.count])
        case "remoteoff":
            // 25/11 (R8 F1): the panel's Remote switch off (setRemote(false)) - not STOP, not quit
            panel.setRemote(false)
            answer(panel, cmd)
        case "stop":
            panel.emergencyStop()
            answer(panel, cmd)
        case "close":
            panel.shutdownChild()
            answer(panel, cmd)
        case "closewatch":
            // terminateChild's 30 s SIGKILL: a check due at 25 s is scheduled BEFORE shutdownChild (so it is due earlier),
            // one due at 30 s AFTER it (so it is due later than the panel's own 30 s)
            let pids = parts.dropFirst().compactMap { Int32($0) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 25) { watch("at25", pids) }
            panel.shutdownChild()
            DispatchQueue.main.asyncAfter(deadline: .now() + 30) { watch("after30", pids) }
            answer(panel, cmd)
        case "stopwatch":
            // emergencyStop's 1.5 s block SIGKILLs the job groups and schedules the gateway's SIGKILL 28.5 s later. The same
            // two-step chain is scheduled before it (its inner check at +23.5 is due before the panel's +28.5) and after it
            // (+3: the groups and tunnel were signalled; +29: after the gateway's SIGKILL)
            let pids = parts.dropFirst().compactMap { Int32($0) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                DispatchQueue.main.asyncAfter(deadline: .now() + 23.5) { watch("at25", pids) }
            }
            panel.emergencyStop()
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                watch("after1.5", pids)
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { watch("after4.5", pids) }
                DispatchQueue.main.asyncAfter(deadline: .now() + 29) { watch("after30", pids) }
            }
            answer(panel, cmd)
        case "state":
            answer(panel, cmd)
        case "exit":
            exit(0)
        default:
            answer(panel, cmd, ["error": "unknown command"])
        }
    }

    /// One reference check, run on the main queue: `ps -o stat=` of each pid, appended as one JSON line.
    @MainActor static func watch(_ at: String, _ pids: [Int32]) {
        guard let dir = ProcessInfo.processInfo.environment["CMCP_REMOTE_DIR"], let gw = pids.first else { return }
        var stats: [String: Any] = [:]
        for p in pids { stats[String(p)] = ps("stat", p) ?? NSNull() }
        let row: [String: Any] = ["at": at, "stat": stats, "uptimeMs": Int(DispatchTime.now().uptimeNanoseconds / 1_000_000)]
        guard let data = try? JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]) else { return }
        let url = URL(fileURLWithPath: "\(dir)/watch-\(gw).jsonl")
        if !FileManager.default.fileExists(atPath: url.path) { FileManager.default.createFile(atPath: url.path, contents: nil) }
        if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(data + Data("\n".utf8)); try? h.close() }
    }

    @MainActor static func serve(_ panel: Panel) -> Never {
        Thread.detachNewThread {
            while let line = readLine() {
                DispatchQueue.main.async { MainActor.assumeIsolated { handle(panel, line) } }
            }
            DispatchQueue.main.async { exit(0) }   // the test went away
        }
        dispatchMain()
    }
}
