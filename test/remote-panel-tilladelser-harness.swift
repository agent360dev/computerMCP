import Foundation

// Compiled by test/remote-panel-tilladelser-knapper.mjs together with the panel's own remote-panel/Sources/PermissionLogic.swift,
// ProcessRun.swift and CodeIdentity.swift - and nothing else: no AppKit, no TCC. `harness <dir>` prints ONE JSON object: the
// button table (permView for every state), for each scenario the calls the stand-in for macOS received, the panel's real
// runTccutil against stand-in tccutil scripts in <dir>, and the panel's real Security reading of temp bundles in <dir>.
// Nothing here asks macOS for a permission, resets one (the real tccutil is never run) or opens System Settings.

let fixedDR = "identifier \"dk.agent360.computer-mcp.remote\" and certificate root = H\"3c842437137e942cc0292a2ddb3733357c50d98b\""
let buildAt = "/Users/x/computer-mcp-remote/remote-panel/build/Computer MCP Remote.app"

final class Attrap: PermSystem {
    var calls: [String] = []
    var ax = false, screenNow = false, screenAnswer = false
    var activeSeq: [Bool] = [true, true]   // panelActive() answers, in order (the last one repeats)
    var resetStatus: Int32? = 0, resetOut = "Successfully reset Accessibility approval status for dk.agent360.computer-mcp.remote", resetSaid: String? = nil
    var relaunchOk = true, openOk = true
    var bundlePath = "/Applications/Computer MCP Remote.app"
    var bundleID: String? = "dk.agent360.computer-mcp.remote"
    var ownDesignatedRequirement: String? = fixedDR
    var buildPath: String? = buildAt
    var buildDR: String? = fixedDR
    var onLater: (() -> Void)? = nil       // runs when later() is called (to look at the state while a grant stands)
    private var pending: [() -> Void] = []
    func axTrusted(prompt: Bool) -> Bool { calls.append("ax(prompt:\(prompt))"); return ax }
    func screenPreflight() -> Bool { calls.append("screenPreflight"); return screenNow }
    func screenRequest() -> Bool { calls.append("screenRequest"); return screenAnswer }
    func tccReset(_ args: [String], _ done: @escaping (Int32?, String, String) -> Void) {
        calls.append("tccutil " + args.joined(separator: " ")); done(resetStatus, resetOut, resetSaid ?? resetOut)
    }
    func open(_ url: URL) -> Bool { calls.append("open \(url.absoluteString)"); return openOk }
    func panelActive() -> Bool { let v = activeSeq.count > 1 ? activeSeq.removeFirst() : activeSeq[0]; calls.append("active=\(v)"); return v }
    func later(_ seconds: Double, _ block: @escaping () -> Void) { calls.append("later(\(seconds))"); pending.append(block); onLater?() }
    func relaunch(appPath: String, pid: Int32) -> Bool { calls.append("relaunch \(appPath) pid=\(pid == getpid() ? "self" : String(pid))"); return relaunchOk }
    func quit() { calls.append("quit") }
    func designatedRequirement(atPath path: String) -> String? { calls.append("dr \(path)"); return path == buildPath ? buildDR : nil }
    func runLater() { let p = pending; pending = []; p.forEach { $0() } }
}

func scenario(_ setup: (Attrap) -> Void = { _ in }, _ act: (PermActions, Attrap) -> Void) -> [String: Any] {
    let s = Attrap(); setup(s)
    let a = PermActions(sys: s)
    var changes: [Bool] = []
    a.changed = { changes.append($0) }
    var during: Bool? = nil
    s.onLater = { during = a.grantInProgress }
    act(a, s)
    let beforeLater = a.grantInProgress
    s.runLater()
    return ["calls": s.calls, "changes": changes, "message": a.message, "confirming": a.confirming as Any? ?? NSNull(), "asked": Array(a.asked).sorted(),
            "inProgressAtLater": during as Any? ?? NSNull(), "inProgressBeforeLater": beforeLater, "inProgressAfter": a.grantInProgress]
}

/// the panel's real runTccutil, against a stand-in script (never /usr/bin/tccutil)
func tccRun(_ exe: String) -> [String: Any] {
    let sem = DispatchSemaphore(value: 0)
    var r: [String: Any] = [:]
    runTccutil(["reset", "Accessibility", panelBundleID], exe: exe, queue: .global()) { status, out, said in
        r = ["status": status.map { Int($0) } as Any? ?? NSNull(), "stdout": out, "said": said, "ok": tccResetSucceeded(status: status, stdout: out)]
        sem.signal()
    }
    _ = sem.wait(timeout: .now() + 30)
    return r
}

@main
struct Harness {
    static func main() {
        let dir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ""
        var table: [String: Any] = [:]
        for id in ["accessibility", "screenRecording", "terminal"] {
            for state in ["on", "off", "old-build", "unknown"] {
                for (lk, local) in [("nil", nil), ("true", true), ("false", false)] as [(String, Bool?)] {
                    for asked in [false, true] {
                        for g in [GatewayReading.fresh, .beforePanelStart, .remoteOff] {
                            let v = permView(id: id, state: state, local: local, asked: asked, gateway: g)
                            table["\(id)|\(state)|\(lk)|\(asked)|\(g.rawValue)"] = ["ok": v.ok as Any? ?? NSNull(), "buttons": v.buttons.map(\.rawValue), "note": v.note]
                        }
                    }
                }
            }
        }
        var sc: [String: Any] = [:]
        // «Giv adgang»
        sc["grantAxNoDialog"] = scenario { a, _ in a.grant("accessibility") }                                       // panel kept the front
        sc["grantAxDialog"] = scenario({ $0.activeSeq = [true, false] }) { a, _ in a.grant("accessibility") }      // the dialog took it
        sc["grantAxAlready"] = scenario({ $0.ax = true }) { a, _ in a.grant("accessibility") }
        sc["grantScreenNoDialog"] = scenario { a, _ in a.grant("screenRecording") }
        sc["grantScreenDialog"] = scenario({ $0.activeSeq = [true, false] }) { a, _ in a.grant("screenRecording") }
        sc["grantPanelBehind"] = scenario({ $0.activeSeq = [false, false] }) { a, _ in a.grant("screenRecording") } // pressed while not in front
        sc["grantOpenFails"] = scenario({ $0.openOk = false }) { a, _ in a.grant("accessibility") }
        sc["grantUnknownId"] = scenario { a, _ in a.grant("terminal") }
        // «Ret»
        sc["fixAskOnly"] = scenario { a, _ in a.askFix("accessibility") }
        sc["fixCancel"] = scenario { a, _ in a.askFix("accessibility"); a.cancelFix(); a.confirmFix("accessibility") }
        sc["fixConfirmAx"] = scenario { a, _ in a.askFix("accessibility"); a.confirmFix("accessibility") }
        sc["fixConfirmScreen"] = scenario({ $0.resetOut = "Successfully reset ScreenCapture approval status for dk.agent360.computer-mcp.remote" }) { a, _ in
            a.askFix("screenRecording"); a.confirmFix("screenRecording") }
        sc["fixWrongBundle"] = scenario({ $0.bundleID = "dk.agent360.computer-mcp.remote.test" }) { a, _ in a.askFix("accessibility"); a.confirmFix("accessibility") }
        sc["fixFails"] = scenario({ $0.resetStatus = 1; $0.resetOut = ""; $0.resetSaid = "Failed to reset Accessibility approval status for dk.agent360.computer-mcp.remote" }) { a, _ in
            a.askFix("accessibility"); a.confirmFix("accessibility") }
        sc["fixExit0ButFailed"] = scenario({ $0.resetStatus = 0; $0.resetOut = ""; $0.resetSaid = "No such bundle identifier \"dk.agent360.computer-mcp.remote\": x" }) { a, _ in
            a.askFix("accessibility"); a.confirmFix("accessibility") }
        sc["fixExit0Silent"] = scenario({ $0.resetStatus = 0; $0.resetOut = ""; $0.resetSaid = "" }) { a, _ in a.askFix("accessibility"); a.confirmFix("accessibility") }
        sc["fixOtherIdConfirm"] = scenario { a, _ in a.askFix("accessibility"); a.confirmFix("screenRecording") }
        sc["fixUnknownId"] = scenario { a, _ in a.askFix("All"); a.confirmFix("All") }
        // «Ret» from which copy (review r1 lav 4)
        sc["fixFromBuild"] = scenario({ $0.bundlePath = buildAt }) { a, _ in a.askFix("accessibility"); a.confirmFix("accessibility") }
        sc["fixTmpCopy"] = scenario({ $0.bundlePath = "/private/tmp/proeve/Computer MCP Remote.app" }) { a, _ in a.askFix("accessibility"); a.confirmFix("accessibility") }
        sc["fixAdHoc"] = scenario({ $0.ownDesignatedRequirement = "cdhash H\"0123456789abcdef0123456789abcdef01234567\""; $0.buildDR = "cdhash H\"0123456789abcdef0123456789abcdef01234567\"" }) { a, _ in
            a.askFix("accessibility"); a.confirmFix("accessibility") }
        sc["fixUnsigned"] = scenario({ $0.ownDesignatedRequirement = nil }) { a, _ in a.askFix("accessibility"); a.confirmFix("accessibility") }
        sc["fixOtherCert"] = scenario({ $0.ownDesignatedRequirement = "identifier \"dk.agent360.computer-mcp.remote\" and certificate root = H\"ffffffffffffffffffffffffffffffffffffffff\"" }) { a, _ in
            a.askFix("accessibility"); a.confirmFix("accessibility") }
        sc["fixNoBuild"] = scenario({ $0.buildDR = nil }) { a, _ in a.askFix("accessibility"); a.confirmFix("accessibility") }
        // «Genstart panelet»
        sc["restart"] = scenario { a, _ in a.restart() }
        sc["restartFails"] = scenario({ $0.relaunchOk = false }) { a, _ in a.restart() }
        sc["restartNotApp"] = scenario({ $0.bundlePath = "/usr/local/bin/ComputerMCPRemote" }) { a, _ in a.restart() }
        // the panel's own measurement
        sc["local"] = scenario({ $0.ax = true; $0.screenNow = false }) { a, s in s.calls.append("ax=\(String(describing: a.local("accessibility")))"); s.calls.append("screen=\(String(describing: a.local("screenRecording")))"); s.calls.append("terminal=\(String(describing: a.local("terminal")))") }

        let now = 1_000_000.0
        var out: [String: Any] = [
            "table": table, "scenarios": sc,
            "gatewayReading": [
                "remoteOff": gatewayReading(measuredAtMs: now + 5, panelStartMs: now, remoteOn: false).rawValue,
                "before": gatewayReading(measuredAtMs: now - 1, panelStartMs: now, remoteOn: true).rawValue,
                "none": gatewayReading(measuredAtMs: nil, panelStartMs: now, remoteOn: true).rawValue,
                "after": gatewayReading(measuredAtMs: now + 1, panelStartMs: now, remoteOn: true).rawValue,
                "same": gatewayReading(measuredAtMs: now, panelStartMs: now, remoteOn: true).rawValue],
            "resetArgs": [
                "ax": tccResetArgs("accessibility", runningBundleID: panelBundleID) as Any? ?? NSNull(),
                "screen": tccResetArgs("screenRecording", runningBundleID: panelBundleID) as Any? ?? NSNull(),
                "all": tccResetArgs("All", runningBundleID: panelBundleID) as Any? ?? NSNull(),
                "otherApp": tccResetArgs("accessibility", runningBundleID: "com.apple.Terminal") as Any? ?? NSNull(),
                "noId": tccResetArgs("accessibility", runningBundleID: nil) as Any? ?? NSNull()],
            "resetOk": [
                "ok": tccResetSucceeded(status: 0, stdout: "Successfully reset Accessibility approval status for x"),
                "exit1": tccResetSucceeded(status: 1, stdout: "Successfully reset Accessibility approval status for x"),
                "failedLine": tccResetSucceeded(status: 0, stdout: "Failed to reset Accessibility"),
                "noBundle": tccResetSucceeded(status: 0, stdout: "No such bundle identifier \"x\""),
                "silent": tccResetSucceeded(status: 0, stdout: ""),
                "timeout": tccResetSucceeded(status: nil, stdout: "")],
            "placement": [
                "apps": placementNote(bundlePath: "/Applications/Computer MCP Remote.app") as Any? ?? NSNull(),
                "appsSlash": placementNote(bundlePath: "/Applications/Computer MCP Remote.app/") as Any? ?? NSNull(),
                "build": placementNote(bundlePath: "/Users/me/computer-mcp-remote/remote-panel/build/Computer MCP Remote.app") as Any? ?? NSNull(),
                "userApps": placementNote(bundlePath: "/Users/me/Applications/Computer MCP Remote.app") as Any? ?? NSNull()],
            "buildAppPath": [
                "live": buildAppPath(remoteScript: "/Users/me/computer-mcp-remote/mcp-server/remote/cli.js") as Any? ?? NSNull(),
                "none": buildAppPath(remoteScript: nil) as Any? ?? NSNull(),
                "other": buildAppPath(remoteScript: "/Users/me/x/cli.js") as Any? ?? NSNull()],
            "restartNote": restartNote("/Applications/Computer MCP Remote.app"),
        ]
        if !dir.isEmpty {
            // the panel's real runTccutil against stand-in scripts (made by the .mjs in <dir>)
            out["tccRuns"] = ["ok": tccRun("\(dir)/tcc-ok"), "stderrExit0": tccRun("\(dir)/tcc-stderr0"), "exit1": tccRun("\(dir)/tcc-exit1"),
                              "silent": tccRun("\(dir)/tcc-silent"), "missing": tccRun("\(dir)/tcc-does-not-exist")]
            // the panel's real Security reading of temp bundles
            out["dr"] = ["adhoc": designatedRequirementAt("\(dir)/adhoc.app") as Any? ?? NSNull(),
                         "unsigned": designatedRequirementAt("\(dir)/unsigned.app") as Any? ?? NSNull(),
                         "tampered": designatedRequirementAt("\(dir)/tampered.app") as Any? ?? NSNull(),
                         "missing": designatedRequirementAt("\(dir)/nothing.app") as Any? ?? NSNull(),
                         "own": ownDesignatedRequirementNow() as Any? ?? NSNull()]
        }
        let d = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        FileHandle.standardOutput.write(d); print("")
    }
}
