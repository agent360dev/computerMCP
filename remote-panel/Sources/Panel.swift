import Foundation
import AppKit
import CryptoKit
import LocalAuthentication

// What the window shows, parsed leniently from status.json (PROTOCOL.md §4): a field the gateway
// adds or renames later must never make the panel - the person's off switch - fail to draw.
struct Row: Identifiable, Equatable {
    let id: String; let at: Double; let title: String; let detail: String; let ok: Bool
    /// A2 «Alle kald»: what the gateway says about a call besides its text - who, which tool, how it went, how long it took and how many
    /// bytes went in (`argBytes`) and out (`resBytes`) (status.json `recent`). Nothing here is content: `detail` (derived from the tool's arguments) is never shown there.
    /// A field the gateway does not write yet stays nil and is shown as «–».
    var client: String? = nil, clientId: String? = nil
    var tool: String? = nil, outcome: String? = nil
    var ms: Double? = nil, argBytes: Int? = nil, resBytes: Int? = nil
}
/// #1289: `kind` is the platform as the gateway names it from the registration's callback addresses (ChatGPT, Claude, Claude
/// Code, Cursor) - never the name the client chose; `terminalUntil` is the end the gateway applies for this platform (0: none).
struct ClientRow: Identifiable, Equatable {
    let id: String; let name: String; let scopes: [String]; let lastSeen: Double; let sessions: Int
    var kind: String = "client"; var terminalUntil: Int64 = 0
    /// #1289 P2: kept «until I remove it» (the gateway's word), and when the connection ends now (ms; 0 = not said)
    var keep = false; var expiresAt: Double = 0
    /// R9 note: what Touch ID names - the kind and the first 8 characters of the id, so two of the same kind are told apart
    var touchName: String { "\(kind) (\(id.prefix(8)))" }
}
struct PendingRow: Identifiable, Equatable { let id: String; let name: String; let host: String; let code: String; let scopes: [String]; let expiresAt: Double }
/// B11: something in the bridge's queue that needs the owner - the chat's name and ONE line (status.json `attention`; announced by
/// RequestNotifier through AttentionLogic.swift).
struct AttentionRow: Equatable { let key: String; let chat: String; let line: String; let at: Double }

struct Snapshot: Equatable {
    var exists = false, fresh = false, online = false, remoteEnabled = false
    var pid: Int32 = 0, tunnelPid: Int32 = 0, heartbeatAt = 0.0, terminalUntil: Int64 = 0, controlSeq: Int64 = 0
    var terminalByClient: [String: Int64] = [:]   // #1289: the ends the gateway applies, per platform (only those on now)
    var grantDays = 30                              // #1289 P2: the gateway's config.grantDays (a kept connection ends after this without use)
    var mcpUrl: String?, tunnelState: String?, tunnelMode: String?, tunnelError: String?, controlError: String?
    var clients: [ClientRow] = [], pending: [PendingRow] = [], recent: [Row] = [], errors: [Row] = []
    var jobPgids: [Int32] = []
    var processStart: String?
    /// 8/12 (ConnLogic.swift): when the gateway process started (status.json `startedAt`, ms; 0 = not said), when it last reached its own
    /// public address (`tunnel.lastProbeOkAt`; 0 = never), and what time makes of them: alive (process alive, heartbeat under 10 min old) and
    /// ran long (started more than 90 s ago) - recomputed every second like `fresh`, so the word changes when the time does
    var startedAt = 0.0, lastProbeOkAt = 0.0, alive = false, ranLong = false
    var shuttingDownAt = 0.0   // review 2/12 (fund 15, 2): the gateway has said it is closing (gateway.js shutdown) - 0 = not
    var attention: [AttentionRow] = []   // B11: what in the queue needs the owner (AttentionLogic.swift) - announced by RequestNotifier
}

private func num(_ x: Any?) -> Double { (x as? NSNumber)?.doubleValue ?? 0 }
private func optNum(_ x: Any?) -> Double? { (x as? NSNumber)?.doubleValue }   // A2: a number the gateway has not written is «–», not 0
private func text(_ x: Any?) -> String? {
    guard let x, !(x is NSNull) else { return nil }
    return x as? String ?? "\(x)"
}
private func list(_ x: Any?) -> [[String: Any]] { x as? [[String: Any]] ?? [] }

/// B11: status.json `attention`, read leniently (a field the gateway adds later must never stop the panel from drawing).
func attentionRows(_ x: Any?) -> [AttentionRow] {
    (x as? [[String: Any]] ?? []).compactMap { r in
        guard let key = r["key"] as? String, !key.isEmpty else { return nil }
        return AttentionRow(key: key, chat: r["chat"] as? String ?? "", line: r["line"] as? String ?? "",
                            at: (r["at"] as? NSNumber)?.doubleValue ?? 0)
    }
}

/// #303 test probe: with CMCP_PANEL_PROBE=<file> every publish of a snapshot is appended there ("<ms> <what>"), so a sandbox
/// test can measure how fast a change reaches the window without looking at the screen. Unset (always, live): nothing.
private let probeFile: FileHandle? = {
    guard let p = ProcessInfo.processInfo.environment["CMCP_PANEL_PROBE"], !p.isEmpty else { return nil }
    FileManager.default.createFile(atPath: p, contents: nil); return FileHandle(forWritingAtPath: p)
}()
func panelProbe(_ what: String) { probeFile.map { $0.seekToEndOfFile(); $0.write("\(nowMs()) \(what)\n".data(using: .utf8)!) } }
/// #303: a file's change time + size - unchanged means there is nothing new to parse
func fileStamp(_ url: URL) -> String? {
    guard let a = try? FileManager.default.attributesOfItem(atPath: url.path), let m = a[.modificationDate] as? Date, let z = a[.size] as? NSNumber else { return nil }
    return "\(m.timeIntervalSince1970)/\(z)"
}
/// Review 2/12 (fund 15): cli.js `serve` exits with this code when its port is taken (EADDRINUSE; 48 is macOS' own number for it).
let gatewayPortInUseExit: Int32 = 48
/// ...and the panel tries once more this many seconds later (Panel.gatewayPortInUse).
let gatewayPortRetrySeconds = 5.0
/// K58: cli.js `serve` exits with this code when config.json is there and cannot be read (78 is «configuration error» in sysexits.h).
let gatewayConfigInvalidExit: Int32 = 78
func processAlive(_ pid: Int32) -> Bool { pid > 1 && (kill(pid, 0) == 0 || errno == EPERM) }

/// `ps -o <field>= -p <pid>`, trimmed. nil when the process is gone.
func ps(_ field: String, _ pid: Int32) -> String? {
    let p = Process(), out = Pipe()
    p.executableURL = URL(fileURLWithPath: "/bin/ps")
    p.arguments = ["-o", "\(field)=", "-p", "\(pid)"]
    p.environment = ["LC_ALL": "en_US.UTF-8"]   // without a locale, ps escapes non-ASCII bytes (/Users/søren -> M-CM-8...), and no path would match
    p.standardOutput = out; p.standardError = FileHandle.nullDevice
    guard (try? p.run()) != nil else { return nil }
    p.waitUntilExit()
    let s = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
        .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return s.isEmpty ? nil : s
}

@MainActor
final class Panel: ObservableObject {
    static let shared = Panel()

    @Published var snap = Snapshot()
    /// #234: the gateway's heartbeat changes every second - kept here, NOT published, so the heartbeat alone never redraws
    /// the window. Always current: the emergency stop trusts a job's process group by it.
    private(set) var lastHeartbeat = 0.0
    private var lastStamp: String?
    @Published var notice: String?
    @Published private(set) var control = ControlPayload()

    private var child: Process?
    private var stdinPipe: Pipe?
    private var key: SymmetricKey?   // only while THIS panel's gateway runs; never written to disk
    /// Review 2/12 (fund 15): the owner's switch - on from «Remote til» until «fra», Emergency STOP or quit; and whether the one
    /// retry after a taken port (gatewayPortInUse) is used. A gateway that dies at its start is tried again only while this holds.
    private var remoteWanted = false, portRetried = false
    /// Review 2/12 (fund 15, 2): when this press began to wait for the previous gateway (system uptime; nil = not waiting), and the
    /// press's number - a wait that an older press started stops by itself.
    private var previousWaitSince: Double?, pressSeq = 0

    init() {
        if let f = ControlFile.read() { control.mergeTightening(from: f) }   // seq/stopEpoch/revocations/denials only
        refresh()
    }

    var hasKey: Bool { key != nil && child?.isRunning == true }
    var childRunning: Bool { child?.isRunning == true }
    var externalGateway: Bool { snap.fresh && !childRunning }
    var remoteOn: Bool { childRunning || (snap.fresh && snap.remoteEnabled) }
    // 25/11 (TerminalLogic.swift terminalShownUntil): never a later end than the gateway applies - a ceiling in config.json cuts it.
    // #1289: per platform - this panel's own signed end for that client, the gateway's applied end for it.
    func terminalUntil(for c: ClientRow) -> Int64 {
        hasKey ? terminalShownUntil(own: control.terminalByClient[c.id] ?? 0, gateway: snap.terminalByClient[c.id] ?? 0, gatewayFresh: snap.fresh,
                                    gatewaySeq: snap.controlSeq, ownSeq: control.seq)
               : (snap.fresh ? snap.terminalByClient[c.id] ?? 0 : 0)
    }
    func terminalOn(for c: ClientRow) -> Bool { terminalUntil(for: c) > nowMs() }
    /// Any platform - for the lines that only say whether anything may run code (never a gate in this panel).
    /// R9 U3: from the gateway's own list of platforms with Terminal access - also one that has no row (its grant is gone)
    var terminalOnAny: Bool { snap.terminalByClient.values.contains { $0 > nowMs() } }
    /// The platforms with Terminal access that have no row under Connected clients (their connection is gone): switched off here.
    var terminalWithoutRow: [String] { snap.terminalByClient.filter { e in e.value > nowMs() && !snap.clients.contains { $0.id == e.key } }.map { $0.key }.sorted() }
    func terminalOffWithoutRow() { let ids = terminalWithoutRow; guard !ids.isEmpty else { return }; mutate { for id in ids { $0.terminalByClient[id] = nil } } }
    /// R8 (9/12) BØR 1 (TerminalLogic.swift terminalEndsToClear): the gateway has read this panel's latest write and shows a platform
    /// off whose own end here lies ahead (its connection ended at the gateway, or a ceiling ran out) - «off» is written for it, free and
    /// at once, so the owner's next choice for it is a new end. Only with this panel's own gateway (the key): it signs the write.
    /// R9 (9/12) KAN 2: it runs on the main thread on every read of the status, so it never waits for the queue's lock - a held lock
    /// leaves everything here as it was, and the next read tries again (an «on» from the owner could not be written then either).
    /// The ids come from this panel's OWN ends, before the file is merged: a foreign writer that already took the platform out of
    /// the file did not use up the end the panel signed (state.js, R9 KAN 1) - only this signed write without it does.
    func clearEndedTerminal() {
        guard hasKey else { return }
        let ids = terminalEndsToClear(own: control.terminalByClient, gateway: snap.terminalByClient, gatewayFresh: snap.fresh,
                                      gatewaySeq: snap.controlSeq, ownSeq: control.seq, now: nowMs())
        guard !ids.isEmpty else { return }
        mutate(waitForLock: false) { for id in ids { $0.terminalByClient[id] = nil } }
    }

    /// The word at the top (ConnLogic.swift). 8/12: a gateway that has run for a while and does not answer is SVARER IKKE, not STARTER.
    var conn: PanelConn {
        panelConn(fresh: snap.fresh, online: snap.online, tunnelState: snap.tunnelState, childRunning: childRunning,
                  alive: snap.alive, ranLong: snap.ranLong, closing: snap.shuttingDownAt > 0)
    }

    // MARK: status.json

    func refresh() {
        // #303: the file has not changed since the last read - nothing to parse; only freshness can change (time passes,
        // or the gateway died), and that is recomputed from the kept heartbeat
        let stamp = fileStamp(Paths.file("status.json"))
        if let st = stamp, st == lastStamp {
            var s = snap; s.fresh = snap.exists && processAlive(snap.pid) && Double(nowMs()) - lastHeartbeat < 6000
            s.alive = snap.exists && gatewayMayBeAlive(pidAlive: processAlive(snap.pid), heartbeatAt: lastHeartbeat, now: Double(nowMs()))
            s.ranLong = gatewayRanLong(startedAt: snap.startedAt, now: Double(nowMs()))
            if s != snap { snap = s; panelProbe("panel fresh=\(s.fresh)") }
            return
        }
        lastStamp = stamp
        var s = Snapshot()
        if let data = try? Data(contentsOf: Paths.file("status.json")),
           let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            s.exists = true
            s.processStart = text(d["processStart"])
            s.shuttingDownAt = num(d["shuttingDownAt"])
            s.pid = Int32(num(d["pid"])); s.heartbeatAt = num(d["heartbeatAt"]); s.startedAt = num(d["startedAt"])
            s.fresh = processAlive(s.pid) && Double(nowMs()) - s.heartbeatAt < 6000
            s.alive = gatewayMayBeAlive(pidAlive: processAlive(s.pid), heartbeatAt: s.heartbeatAt, now: Double(nowMs()))
            s.ranLong = gatewayRanLong(startedAt: s.startedAt, now: Double(nowMs()))
            s.online = d["online"] as? Bool ?? false
            s.remoteEnabled = d["remoteEnabled"] as? Bool ?? false
            s.terminalUntil = Int64(num(d["terminalUntil"])); s.controlSeq = Int64(num(d["controlSeq"]))
            for (id, raw) in d["terminalByClient"] as? [String: Any] ?? [:] { s.terminalByClient[id] = Int64(num(raw)) }
            if let g = d["grantDays"] as? NSNumber, g.intValue > 0 { s.grantDays = g.intValue }
            s.mcpUrl = text(d["mcpUrl"]); s.controlError = text(d["controlError"])
            let t = d["tunnel"] as? [String: Any] ?? [:]
            s.tunnelState = text(t["state"]); s.tunnelMode = text(t["mode"]); s.tunnelError = text(t["error"]); s.tunnelPid = Int32(num(t["pid"])); s.lastProbeOkAt = num(t["lastProbeOkAt"])
            s.clients = list(d["clients"]).map {
                ClientRow(id: text($0["clientId"]) ?? "?", name: text($0["name"]) ?? L("Klient uden navn"),
                          scopes: $0["scopes"] as? [String] ?? [], lastSeen: num($0["lastSeenAt"]), sessions: Int(num($0["sessions"])),
                          kind: text($0["label"]) ?? "client", terminalUntil: Int64(num($0["terminalUntil"])),
                          keep: $0["keep"] as? Bool ?? false, expiresAt: num($0["expiresAt"]))
            }
            s.pending = list(d["pending"]).map {
                PendingRow(id: text($0["requestId"]) ?? "?", name: text($0["clientName"]) ?? L("Klient uden navn"),
                           host: text($0["redirectHost"]) ?? "?", code: text($0["code"]) ?? "?",
                           scopes: $0["scopesRequested"] as? [String] ?? [], expiresAt: num($0["expiresAt"]))
            }
            s.recent = list(d["recent"]).suffix(50).reversed().enumerated().map { i, r in
                Row(id: "r\(i)", at: num(r["at"]), title: "\(text(r["client"]) ?? "?") · \(text(r["tool"]) ?? "?")",
                    detail: [text(r["outcome"]), text(r["detail"])].compactMap { $0 }.joined(separator: " · "),
                    ok: text(r["outcome"]) == "ok",
                    client: text(r["client"]), clientId: text(r["clientId"]),
                    tool: text(r["tool"]), outcome: text(r["outcome"]),
                    ms: optNum(r["ms"]), argBytes: optNum(r["argBytes"]).map { Int($0) }, resBytes: optNum(r["resBytes"]).map { Int($0) })
            }
            s.errors = list(d["errors"]).reversed().enumerated().map { i, r in
                Row(id: "e\(i)", at: num(r["at"]), title: text(r["kind"]) ?? L("fejl"), detail: text(r["message"]) ?? "", ok: false)
            }
            s.jobPgids = list(d["jobs"]).map { Int32(num($0["pgid"])) }
            s.attention = attentionRows(d["attention"])
        }
        lastHeartbeat = s.heartbeatAt
        // #234: publish only when something besides the heartbeat changed (freshness, state, rows, requests ...)
        var same = s; same.heartbeatAt = snap.heartbeatAt; same.lastProbeOkAt = snap.lastProbeOkAt   // the probe's time moves every 20 s while online: not a redraw
        if same != snap { snap = s; panelProbe("panel fresh=\(s.fresh) recent=\(s.recent.count) pending=\(s.pending.count) remote=\(s.remoteEnabled)") }
        clearEndedTerminal()   // R8 (9/12) BØR 1: a platform the gateway shows off has no end left here either
    }

    // MARK: control.json

    /// Re-read the file, keep only what tightens, apply the change, bump seq, write (signed when we can).
    /// `waitForLock: false` (R9 KAN 2, R9b KAN 2): no wait for the queue's lock, and no write without it; when it is held, nothing is
    /// written and nothing changes here - no notice, the caller's next round tries again.
    private func mutate(waitForLock: Bool = true, _ change: (inout ControlPayload) -> Void) {
        let before = control
        if let f = ControlFile.read() { control.mergeTightening(from: f) }
        change(&control)
        control.seq += 1
        let dayAgo = nowMs() - 86_400_000
        control.approvals = control.approvals.filter { $0.value.at > dayAgo }
        control.keepRequests = control.keepRequests.filter { $0.value.at > dayAgo }   // #1289 P2: applied once; kept a day, like approvals
        do { try ControlFile.write(control, key: hasKey ? key : nil, waitForLock: waitForLock) }
        catch let e as POSIXError where e.code == .EBUSY && !waitForLock { control = before }
        // R9b (9/12) KAN 1: the same for any other failure of an automatic write (EIO: control.json or bridge.sqlite cannot be written).
        // The panel had already taken its own end out and counted its seq up, while the file still has it and the gateway has not used
        // up the signed end (only a signed write does): left as it is, the next clear finds nothing, and the owner's first «until I
        // switch it off» is the same signed end again - Touch ID, and nothing. So the notice is shown AND the state put back; the next
        // read tries again. An owner's own write (waitForLock) keeps what the owner chose, as before.
        catch { if !waitForLock { control = before }; notice = L("control.json kunne ikke skrives: \(error.localizedDescription)") }
    }

    /// Touch ID (or the Mac's password). `then` runs only on its yes; `denied` (B7: the purge sheet says so) on anything else.
    func authenticate(_ reason: String, _ then: @escaping @MainActor () -> Void, denied: (@MainActor () -> Void)? = nil) {
#if CMCP_STOP_HARNESS
        // Only the no-window test harness is compiled with this flag (test/remote-stop-e2e.mjs): it cannot answer Touch ID,
        // so the panel's own signed path runs without the prompt. build.sh never defines it - the app always asks.
        then()
#elseif CMCP_PURGE_HARNESS
        // Only test/remote-panel-purge.mjs's no-window harness: it answers yes or no in place of a person (purgeHarnessTouchID,
        // in the harness file). build.sh never defines it - the app always asks.
        DispatchQueue.main.async { if purgeHarnessTouchID(reason) { then() } else { denied?() } }
#else
        let ctx = LAContext()
        var err: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else {
            notice = L("Denne Mac kan ikke spørge om Touch ID eller din adgangskode: \(err?.localizedDescription ?? L("ukendt"))")
            denied?()
            return
        }
        // 2/12 (the owner: Touch ID showed only after a click into the app): macOS shows the Touch ID sheet for the ACTIVE app.
        // The owner has just pressed this panel's own button, so the panel takes the front for the sheet. Only here, after a press -
        // a new request still never pulls the panel active by itself (Opener.show stays cooperative).
        NSApp.activate(ignoringOtherApps: true)
        NSApp.windows.first(where: { $0.title == "Computer MCP Remote" })?.makeKeyAndOrderFront(nil)
        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, _ in
            DispatchQueue.main.async { if ok { then() } else { Panel.shared.notice = L("Ikke godkendt - intet er ændret."); denied?() } }
        }
#endif
    }

    private var needKey: String { L("Start Remote igen fra dette panel for at ændre det.") }

    // MARK: actions

    func setRemote(_ on: Bool) {
        notice = nil
        remoteWanted = on; portRetried = false   // review 2/12 (fund 15): the owner's own press - a new press gets its one retry again
        previousWaitSince = nil; pressSeq += 1
        if on {
            startRemote()
        } else {
            // 25/11 (R8 F1): Remote off ends Terminal access too - in the panel's own state, not only through the gateway's clean
            //    close. A gateway that died (crash, SIGKILL) left its end in control.json, and the next Remote on signed it again:
            //    with 30 days or «until I switch it off» that was the terminal back on without Touch ID.
            //    #1289: every platform's.
            mutate { $0.remoteEnabled = false; $0.terminalUntil = 0; $0.terminalByClient = [:] }
            terminateChild()
        }
    }

    private func startRemote() {
        if childRunning { mutate { $0.remoteEnabled = true }; return }
        // review 2/12 (fund 15, 2): never beside the previous gateway while it still lives - its cleanup stops the postbud it owns,
        // and its last write to status.json would stand over the new one's (GatewayStartLogic.swift)
        refresh()
        let s = snap, now = ProcessInfo.processInfo.systemUptime
        let step = gatewayStartStep(pid: s.pid, recordedStart: s.processStart, liveStart: s.pid > 1 ? ps("lstart", s.pid) : nil,
                                    ownChild: child?.processIdentifier == s.pid, fresh: s.fresh, closing: s.shuttingDownAt > 0,
                                    waited: previousWaitSince.map { now - $0 } ?? 0)
        switch step {
        case .waitForPrevious:
            if previousWaitSince == nil {
                previousWaitSince = now
                notice = L("Den forrige Remote er ved at lukke - starter om et øjeblik.")
                panelProbe("previous-closing wait pid \(s.pid) · \(notice ?? "")")   // #303's test probe
            }
            let seq = pressSeq
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                guard let self, self.pressSeq == seq, self.remoteWanted, !self.childRunning else { return }
                self.startRemote()
            }
            return
        case .givenUp:
            previousWaitSince = nil; remoteWanted = false
            notice = L("Den forrige Remote er ikke lukket efter \(Int(gatewayCloseWaitSeconds)) sekunder, så Remote er ikke startet. Slå Remote til igen om lidt.")
            panelProbe("previous-closing given-up pid \(s.pid) · \(notice ?? "")")
            return
        case .start, .external:   // .external: startGateway refuses it with its own words, as before
            if previousWaitSince != nil { previousWaitSince = nil; notice = nil; panelProbe("previous-closing gone pid \(s.pid)") }
        }
        guard startGateway() else { return }
        // the gateway reads its key line first; give it a moment before the signed switch arrives
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self, self.hasKey else { return }
            self.mutate { $0.remoteEnabled = true }
        }
    }

    /// Review 2/12 (fund 15, the owner 11.58): the gateway this panel just started died because its port is taken (cli.js exits
    /// 48 on EADDRINUSE) - typically a gateway from before that still closes. Before, Remote fell back to off without a word. Now
    /// the reason is said at once, and while the owner has not switched off, the panel tries ONCE more a few seconds later: a
    /// closing gateway lets go of its port right after it has said it is off (gateway.js shutdown). A second failure is said and
    /// left to the owner - no loop.
    private func gatewayPortInUse() {
        guard remoteWanted else { return }
        guard !portRetried else {
            remoteWanted = false
            notice = L("Remote kunne ikke starte: porten er stadig optaget. Slå Remote til igen om lidt.")
            panelProbe("port-in-use given-up · \(notice ?? "")")
            return
        }
        portRetried = true
        notice = L("Remote kunne ikke starte: porten er optaget. Prøver igen om et øjeblik …")
        panelProbe("port-in-use retry-in \(gatewayPortRetrySeconds) · \(notice ?? "")")   // #303's test probe: a no-window test reads what was said
        DispatchQueue.main.asyncAfter(deadline: .now() + gatewayPortRetrySeconds) { [weak self] in
            guard let self, self.remoteWanted, !self.childRunning else { return }
            self.notice = nil
            self.startRemote()
        }
    }

    /// K58: the gateway this panel just started ended because config.json cannot be read. It never starts on the defaults instead of
    /// the owner's own choices. Only a person can correct the file, so it is said once, with the path, and nothing is tried again.
    private func gatewayConfigInvalid() {
        guard remoteWanted else { return }
        remoteWanted = false
        let file = (Paths.file("config.json").path as NSString).abbreviatingWithTildeInPath
        notice = L("Remote kunne ikke starte: Computer MCP kan ikke læse indstillingsfilen \(file). Ret filen, og slå Remote til igen.")
        panelProbe("config-invalid · \(notice ?? "")")
    }

    /// #1289: Terminal access for ONE platform. Off is free and at once; on asks Touch ID with the platform and the period in the
    /// question - never for a revoked platform, never while Remote access is off.
    func setTerminal(_ c: ClientRow, on: Bool, hours: Int) {
        notice = nil
        guard on else { mutate { $0.terminalUntil = 0; $0.terminalByClient[c.id] = nil }; return }
        guard hasKey else { notice = needKey; return }
        guard !control.revokedClients.contains(c.id) else { notice = L("\(c.kind) har fået fjernet adgangen - den skal forbinde igen først."); return }
        guard control.remoteEnabled else { notice = L("Slå Remote til først."); return }
        // 25/11 (TerminalLogic.swift): up to 30 days, or until switched off (hours 0); Touch ID for every choice, as before
        authenticate(terminalAskReason(hours: hours, platform: c.touchName)) { [weak self] in
            guard let self, self.hasKey, self.control.remoteEnabled, !self.control.revokedClients.contains(c.id) else { return }
            self.mutate { $0.terminalUntil = 0; $0.terminalByClient[c.id] = terminalEnd(hours: hours, now: nowMs()) }
        }
    }

    /// 19/11 (ApprovalLogic.swift): the button pressed decides the scopes - nothing kept between showing and pressing.
    func approve(_ r: PendingRow, choice: ApproveChoice) {
        guard hasKey else { notice = needKey; return }
        authenticate(L("lade \(r.name) forbinde til denne Mac (kode \(r.code)) - \(choice.touchIDWords)")) { [weak self] in
            guard let self, self.hasKey else { return }
            self.mutate { $0.approvals[r.id] = Approval(decision: "approve", scopes: choice.scopes, at: nowMs()) }
        }
    }

    func deny(_ r: PendingRow) { mutate { $0.approvals[r.id] = Approval(decision: "deny", scopes: [], at: nowMs()) } }

    /// #1289 P2: «keep connected until I remove it» for ONE platform. Back to the normal length is free and at once; keeping asks
    /// Touch ID naming the platform - never for a revoked one.
    func setKeep(_ c: ClientRow, _ keep: Bool) {
        notice = nil
        guard keep else { mutate { $0.keepRequests[UUID().uuidString] = KeepRequest(clientId: c.id, keep: false, at: nowMs()) }; return }
        guard hasKey else { notice = needKey; return }
        guard !control.revokedClients.contains(c.id) else { notice = L("\(c.kind) har fået fjernet adgangen - den skal forbinde igen først."); return }
        authenticate(keepAskReason(platform: c.touchName, days: snap.grantDays)) { [weak self] in
            guard let self, self.hasKey, !self.control.revokedClients.contains(c.id) else { return }
            self.mutate { $0.keepRequests[UUID().uuidString] = KeepRequest(clientId: c.id, keep: true, at: nowMs()) }
        }
    }

    func revoke(_ c: ClientRow) { mutate { if !$0.revokedClients.contains(c.id) { $0.revokedClients.append(c.id) }; $0.terminalByClient[c.id] = nil } }

    func isDecided(_ r: PendingRow) -> Bool { control.approvals[r.id] != nil }

    /// PROTOCOL.md §3. Works without the gateway's help: hung, crashed, or started outside this panel.
    func emergencyStop() {
        remoteWanted = false   // review 2/12 (fund 15): no retry after STOP
        StopSeen.pressed()   // 51LIV: the push gate hears it now, not when a slow disk has taken the write below
        mutate { $0.stopEpoch += 1; $0.remoteEnabled = false; $0.terminalUntil = 0; $0.terminalByClient = [:] }
        for n in ["tokens.json", "clients.json"] { try? FileManager.default.removeItem(at: Paths.file(n)) }
        refresh()
        let s = snap, gw = s.pid
        let gatewayIsNode = s.processStart != nil && ps("lstart", gw) == s.processStart && ps("comm", gw)?.contains("node") == true
        enum Target { case group(Int32), pid(Int32, String, String) }
        var hit: [Target] = []
        let mine = getpgrp()
        for pg in s.jobPgids where pg > 1 && pg != mine {
            // a pgid is only trusted while it is plausibly still the gateway's: its leader is the gateway's
            // child, or the gateway wrote it within the last minute. Never a stale number from an old file.
            let leaderOk = gatewayIsNode && ps("ppid", pg).flatMap { Int32($0) } == gw
            if leaderOk || (gatewayIsNode && s.exists && Double(nowMs()) - lastHeartbeat < 60_000) {
                if kill(-pg, SIGTERM) == 0 { hit.append(.group(pg)) }
            }
        }
        if gatewayIsNode, s.tunnelPid > 1, ps("ppid", s.tunnelPid).flatMap({ Int32($0) }) == gw,
           ps("comm", s.tunnelPid)?.contains("cloudflared") == true, let start = ps("lstart", s.tunnelPid) {
            kill(s.tunnelPid, SIGTERM); hit.append(.pid(s.tunnelPid, "cloudflared", start))
        }
        if gw > 1, gatewayIsNode, let start = s.processStart { kill(gw, SIGTERM); hit.append(.pid(gw, "node", start)) }
        if let p = child, p.isRunning, p.processIdentifier != gw {
            p.terminate(); if let start = ps("lstart", p.processIdentifier) { hit.append(.pid(p.processIdentifier, "node", start)) }
        }
        try? stdinPipe?.fileHandleForWriting.close()
        key = nil
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            for t in hit {
                switch t {
                case .group(let pg): if kill(-pg, 0) == 0 { kill(-pg, SIGKILL) }
                case .pid(let p, let name, let start):
                    // Leave the gateway time to verify owned background cleanup.
                    let delay = name == "node" ? 28.5 : 0.0
                    DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                        if ps("lstart", p) == start && ps("comm", p)?.contains(name) == true { kill(p, SIGKILL) }
                    }
                }
            }
        }
        notice = L("Emergency STOP: Remote er slukket, og alle logins er slettet. En AI skal godkendes igen.")
    }

    /// Quit (applicationWillTerminate) is an ordinary close, never an Emergency STOP: Remote and Terminal off, then the
    /// gateway's stdin closes and it gets SIGTERM (PROTOCOL.md §1). 21/11: this used to advance stopEpoch first - a gateway
    /// whose tick read that before its stdin 'end' ran emergencyStop() and wiped every login (the activity log since 7/11:
    /// 23 quits, 1 Emergency STOP - the log does not say whether that one was the button or this race).
    /// Without a new stopEpoch there is nothing to race: the gateway advances revocation itself when it closes (shutdown ->
    /// publishStop), and remoteEnabled:false - tightening, applied by any gateway, also one outside this panel - keeps remote
    /// access off if it does not close. Only emergencyStop() advances stopEpoch.
    func shutdownChild() {
        remoteWanted = false   // review 2/12 (fund 15): no retry after the owner's own close
        mutate { $0.remoteEnabled = false; $0.terminalUntil = 0; $0.terminalByClient = [:] }
        try? stdinPipe?.fileHandleForWriting.close()
        terminateChild()
    }

    // MARK: the gateway process

    private func info(_ k: String) -> String? { Bundle.main.object(forInfoDictionaryKey: k) as? String }

    private func startGateway() -> Bool {
        guard let node = info("CMCPNode"), let script = info("CMCPRemoteScript"),
              FileManager.default.isExecutableFile(atPath: node), FileManager.default.fileExists(atPath: script) else {
            notice = L("Appen ved ikke, hvor node eller gatewayens script ligger. Byg den igen med remote-panel/build.sh.")
            return false
        }
        if externalGateway {
            notice = L("Remote kører allerede uden for dette panel. Tryk Emergency STOP, og slå den så til her.")
            return false
        }
        do { try Paths.ensureDir() } catch { notice = L("Kan ikke oprette \(Paths.dir.path): \(error.localizedDescription)"); return false }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = [script, "serve", "--control-stdin"]
        var env = ProcessInfo.processInfo.environment
        let nodeDir = (node as NSString).deletingLastPathComponent
        env["PATH"] = [nodeDir, "/opt/homebrew/bin", "/usr/local/bin", env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"].joined(separator: ":")
        env["CMCP_REMOTE_DIR"] = Paths.dir.path
        // The helper that ships inside this app (build.sh puts it there) - never a path in another folder.
        if let h = Bundle.main.path(forResource: "cmcp-helper", ofType: nil) { env["CMCP_HELPER"] = h } else { env.removeValue(forKey: "CMCP_HELPER") }
        p.environment = env
        let pipe = Pipe()
        p.standardInput = pipe
        let logFd = open(Paths.file("gateway.log").path, O_WRONLY | O_CREAT | O_APPEND, 0o600)
        let log = logFd >= 0 ? FileHandle(fileDescriptor: logFd, closeOnDealloc: true) : FileHandle.nullDevice
        p.standardOutput = log; p.standardError = log
        // review 2/12 (fund 15): THIS panel (in the app the same object as Panel.shared; the no-window harness has its own), and a
        // gateway that ends with cli.js' «port in use» code while the owner has not switched off is said and tried once more
        p.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async {
                guard let me = self, me.child === proc else { return }
                me.child = nil; me.stdinPipe = nil; me.key = nil; me.refresh()
                if proc.terminationReason == .exit && proc.terminationStatus == gatewayPortInUseExit { me.gatewayPortInUse() }
                if proc.terminationReason == .exit && proc.terminationStatus == gatewayConfigInvalidExit { me.gatewayConfigInvalid() }
            }
        }
        do { try p.run() } catch { notice = L("Gatewayen kunne ikke starte: \(error.localizedDescription)"); return false }
        let k = SymmetricKey(size: .bits256)
        pipe.fileHandleForWriting.write(Data((hex(k) + "\n").utf8))
        // 25/11 (R8 F1): a new gateway starts with Terminal access off, and this panel never signs an end from before it
        control.terminalUntil = 0
        control.terminalByClient = [:]   // #1289: every platform's
        control.keepRequests = [:]       // R9 F2: requests the last gateway applied are done; the new one gets none of them again
        child = p; stdinPipe = pipe; key = k
        return true
    }

    private func terminateChild() {
        guard let p = child, p.isRunning else { return }
        let pid = p.processIdentifier
        try? stdinPipe?.fileHandleForWriting.close()
        p.terminate()
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { if p.isRunning { kill(pid, SIGKILL) } }
    }
}
