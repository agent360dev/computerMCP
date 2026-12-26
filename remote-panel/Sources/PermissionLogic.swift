import Foundation

// Tilladelser med ét tryk (ejeren 19/11: «det skal ind i dashboardet i appen, så jeg ikke skal gå hele vejen igennem
// indstillinger hver gang»). Which button each macOS permission gets, and what a press does - kept apart from AppKit and
// TCC, so test/remote-panel-tilladelser-knapper.mjs compiles THIS file (with ProcessRun.swift and CodeIdentity.swift) and a
// stand-in for macOS and measures it (no real permission is ever asked for, reset or opened by a test). Overview.swift gives
// it the real macOS (MacPermSystem).
//
// TCC ties the permissions to the PANEL process (permissions.js: the responsible app), so the asking happens here, in the
// panel - never in the CLI or the gateway.

let panelBundleID = "dk.agent360.computer-mcp.remote"
let panelAppPath = "/Applications/Computer MCP Remote.app"
/// What a «Ret» may reset: these two services, for this one app - never `tccutil reset All`, never another app.
let tccServices = ["accessibility": "Accessibility", "screenRecording": "ScreenCapture"]
let settingsPages = ["accessibility": "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
                     "screenRecording": "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"]
var settingsNames: [String: String] { ["accessibility": L("Systemindstillinger › Anonymitet og sikkerhed › Tilgængelighed"),
                                         "screenRecording": L("Systemindstillinger › Anonymitet og sikkerhed › Skærm- og lydoptagelse")] }
/// review r1 info 9: what «Genstart panelet» really does - the Cmd-Q way, and what that means for ChatGPT.
func restartNote(_ path: String) -> String {
    L("Panelet lukker og åbner igen fra \(path). Remote access slås fra som ved Cmd-Q, og ChatGPT-forbindelsen kan skulle godkendes igen bagefter (Connect + Touch ID). Slå Remote access til igen, når panelet er åbent.")
}

enum PermButton: String { case grant, fix, restart }

struct PermView: Equatable {
    let ok: Bool?            // true: green tick · false: mangler · nil: ukendt
    let buttons: [PermButton]
    let note: String         // why this row shows what it shows (empty when the gateway's own words say it)
}

/// review r1 middel 2: how much the gateway's measurement says about THIS panel. status.json keeps the last probe after the
/// panel is closed; after «Genstart panelet» Remote access is off, so nothing measures again until it is switched on.
enum GatewayReading: String { case fresh, beforePanelStart, remoteOff }
func gatewayReading(measuredAtMs: Double?, panelStartMs: Double, remoteOn: Bool) -> GatewayReading {
    if !remoteOn { return .remoteOff }
    guard let at = measuredAtMs, at >= panelStartMs else { return .beforePanelStart }
    return .fresh
}

/// state: the gateway's measurement (permissions.js: on / off / old-build / unknown). local: the panel's own answer from
/// macOS now (AXIsProcessTrusted / CGPreflightScreenCaptureAccess; nil = not asked). asked: the panel asked macOS for this
/// permission in this run («Giv adgang» or «Ret»). gateway: whether the gateway's measurement is from this panel's run.
func permView(id: String, state: String, local: Bool?, asked: Bool, gateway: GatewayReading = .fresh) -> PermView {
    guard tccServices[id] != nil else { return PermView(ok: nil, buttons: [], note: "") }
    if state == "on" { return PermView(ok: true, buttons: [], note: "") }
    if id == "accessibility" {
        // Accessibility is read per call: given to THIS build is given - also for the gateway's next call.
        if local == true { return PermView(ok: true, buttons: [], note: L("givet - målt i panelet nu (gatewayen måler igen ved næste skærm-/app-kald)")) }
        if state == "old-build" { return PermView(ok: false, buttons: [.fix], note: "") }
        if state == "off" || local == false { return PermView(ok: false, buttons: [.grant], note: state == "off" ? "" : L("fra - målt i panelet nu")) }
        return PermView(ok: nil, buttons: [], note: "")
    }
    // Screen Recording: a running process keeps the answer it had at start - given now means a restart of the panel. But
    // only when the gateway's «no» was measured in THIS run: an older «no» (from before the panel started, e.g. the one
    // that led to «Genstart panelet») says nothing about this process - the panel's own measurement counts.
    let gatewaySaysNo = state == "off" || state == "old-build"
    if local == true && !gatewaySaysNo { return PermView(ok: true, buttons: [], note: L("givet - målt i panelet nu")) }
    if local == true && gateway == .remoteOff { return PermView(ok: true, buttons: [], note: L("givet - gatewayen måler igen, når Remote access slås til")) }
    if local == true && gateway == .beforePanelStart { return PermView(ok: true, buttons: [], note: L("givet - målt i panelet nu; gatewayen måler igen lige efter sin start")) }
    if local == true { return PermView(ok: false, buttons: [.restart], note: L("givet i macOS, men panelet skal genstartes, før den virker")) }
    if asked { return PermView(ok: false, buttons: [.restart, .grant], note: L("Har du sagt ja (eller slået den til i Systemindstillinger), skal panelet genstartes, før den virker.")) }
    if state == "old-build" { return PermView(ok: false, buttons: [.fix], note: "") }
    if state == "off" || local == false { return PermView(ok: false, buttons: [.grant], note: state == "off" ? "" : L("fra - målt i panelet nu")) }
    return PermView(ok: nil, buttons: [], note: "")
}

/// The arguments for «Ret»: exactly `reset <service> dk.agent360.computer-mcp.remote`, and only when the running app IS
/// that app (a test build under another id resets nothing).
func tccResetArgs(_ id: String, runningBundleID: String?) -> [String]? {
    guard let svc = tccServices[id], runningBundleID == panelBundleID else { return nil }
    return ["reset", svc, panelBundleID]
}

/// review r1 lav 3: a reset counts only when tccutil SAYS it did («Successfully reset …», on stdout) AND exits 0. Anything
/// else - «Failed to reset …», «No such bundle identifier …», a time-out, silence - is a no.
func tccResetSucceeded(status: Int32?, stdout: String) -> Bool {
    status == 0 && stdout.contains("Successfully reset")
}

/// Runs tccutil and hands back its exit status, its stdout, and every word it said (stdout + stderr, or why it did not
/// run) - on `queue`. The panel gives it /usr/bin/tccutil; the test a stand-in script.
func runTccutil(_ args: [String], exe: String, queue: DispatchQueue = .main, timeout: TimeInterval = 15,
                done: @escaping (Int32?, String, String) -> Void) {
    runProcess(exe, args, timeout: timeout) { r in
        let out = String(data: r.out, encoding: .utf8) ?? ""
        let said = [out, r.errText, r.error ?? ""].map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: " · ")
        queue.async { done(r.status, out, said) }
    }
}

/// The app in live/build that build.sh made, from the gateway script baked into Info.plist (CMCPRemoteScript =
/// <repo>/mcp-server/remote/cli.js) - the one copy besides Programmer that may run «Ret».
func buildAppPath(remoteScript: String?) -> String? {
    let tail = "/mcp-server/remote/cli.js"
    guard let s = remoteScript, s.hasSuffix(tail), s.count > tail.count else { return nil }
    return String(s.dropLast(tail.count)) + "/remote-panel/build/Computer MCP Remote.app"
}

/// review r1 lav 4: «Ret» resets the permission of the app id - and whoever answers macOS' next question gets it, bound to
/// ITS signature. So only the real panel may press it: the app in Programmer (or live/build), signed with the panel's fixed
/// identity (a certificate, not ad hoc), with the same designated requirement as build.sh's build. nil = allowed.
func fixRefusal(bundleID: String?, bundlePath: String, ownDR: String?, buildPath: String?, buildDR: String?) -> String? {
    guard bundleID == panelBundleID else {
        return L("Kun appen \(panelBundleID) kan rette sin egen tilladelse - denne kører som \(bundleID ?? L("ukendt")). Intet er ændret.")
    }
    let here = (bundlePath as NSString).standardizingPath
    let allowed = [panelAppPath] + (buildPath.map { [($0 as NSString).standardizingPath] } ?? [])
    guard allowed.contains(here) else {
        return L("«Ret» virker kun fra appen i Programmer (\(panelAppPath))\(buildPath == nil ? "" : L(" eller live-mappens bygning")) - denne kører fra \(here). Intet er ændret: macOS ville binde den nye tilladelse til denne kopi.")
    }
    // delta-review lav C: a running panel whose bundle was replaced on disk by deploy-local cannot read its own signature
    // (SecCodeCopySelf 100002) - then a restart is the fix, not a rebuild. nil is also an unsigned copy: say both, restart first.
    // review r2 M3: the «Ret» row never shows the «Genstart panelet» button, so the text names Cmd-Q, not the button
    guard let own = ownDR else {
        return L("Panelet kan ikke læse sin egen signatur (ingen gyldig signatur). Det sker, når en ny version er installeret, mens panelet kørte. Intet er ændret: luk panelet (Cmd-Q), åbn det igen fra Programmer, og prøv «Ret» igen. Hjælper det ikke, så byg den med build.sh og læg den i Programmer (deploy-local.sh).")
    }
    guard own.hasPrefix("identifier \"\(panelBundleID)\" and "), own.contains("certificate") else {
        return L("Denne kopi er ikke signeret med panelets faste identitet (\(String(own.prefix(80)))). Intet er ændret: byg den med build.sh og læg den i Programmer (deploy-local.sh).")
    }
    guard let built = buildDR, built == own else {
        return L("Kopiens signatur passer ikke med live-mappens bygning fra build.sh (\(buildDR == nil ? L("den kunne ikke læses") : L("en anden identitet"))). Intet er ændret.")
    }
    return nil
}

/// The panel belongs in Programmer (REMOTE.md): said in the panel when it runs from anywhere else.
func placementNote(bundlePath: String) -> String? {
    let p = (bundlePath as NSString).standardizingPath
    if p == panelAppPath { return nil }
    return L("Panelet kører fra \(p). Det skal ligge i Programmer (\(panelAppPath)): macOS knytter tilladelserne til appen, og installationen (deploy-local.sh) lægger den dér.")
}

/// What the panel needs from macOS. MacPermSystem (Overview.swift) is the real one; the test's stand-in records the calls.
protocol PermSystem: AnyObject {
    func axTrusted(prompt: Bool) -> Bool                 // AXIsProcessTrustedWithOptions
    func screenPreflight() -> Bool                       // CGPreflightScreenCaptureAccess
    func screenRequest() -> Bool                         // CGRequestScreenCaptureAccess
    /// /usr/bin/tccutil (runTccutil): exit status, stdout, every word it said - on the main queue
    func tccReset(_ args: [String], _ done: @escaping (Int32?, String, String) -> Void)
    func open(_ url: URL) -> Bool                        // NSWorkspace
    func panelActive() -> Bool                           // NSApp.isActive
    func later(_ seconds: Double, _ block: @escaping () -> Void)
    func relaunch(appPath: String, pid: Int32) -> Bool   // a small waiter that opens the app again once this pid is gone
    func quit()                                          // NSApp.terminate - the same way out as Cmd-Q
    var bundlePath: String { get }
    var bundleID: String? { get }
    var ownDesignatedRequirement: String? { get }        // CodeIdentity.swift: the running code's, nil = not validly signed
    var buildPath: String? { get }                       // buildAppPath(Info.plist CMCPRemoteScript)
    func designatedRequirement(atPath: String) -> String?
}

/// What the buttons do. `changed(reload)` tells the view to redraw - and, with reload, to read the overview again now
/// (not at the next 60-s tick).
final class PermActions {
    let sys: PermSystem
    var changed: (Bool) -> Void = { _ in }
    private(set) var asked = Set<String>()
    private(set) var message: [String: String] = [:]
    private(set) var confirming: String? = nil
    /// review r1 lav 8: from «Giv adgang» until its 1.5-s look at who has the front. While it stands, nothing else may bring
    /// the panel forward (RequestNotifier waits - requestWindow) - else the rule below reads the panel's own activation as
    /// «no dialog came» and opens System Settings on top of macOS' dialog.
    private(set) var grantInProgress = false

    init(sys: PermSystem) { self.sys = sys }

    func local(_ id: String) -> Bool? {
        switch id { case "accessibility": return sys.axTrusted(prompt: false); case "screenRecording": return sys.screenPreflight(); default: return nil }
    }

    /// «Giv adgang»: macOS' own question; when it did not come (the panel kept the front), the right page in System Settings.
    func grant(_ id: String) {
        guard let page = settingsPages[id], let url = URL(string: page) else { return }
        asked.insert(id)
        confirming = nil
        let wasActive = sys.panelActive()
        let already = id == "accessibility" ? sys.axTrusted(prompt: true) : sys.screenRequest()
        if already {
            message[id] = id == "screenRecording"
                ? L("macOS siger, at panelet har adgang. Står den stadig som «mangler», så tryk «Genstart panelet».")
                : L("macOS siger, at panelet har adgang.")
            changed(true); return
        }
        message[id] = L("macOS spørger…")
        grantInProgress = true
        changed(true)
        sys.later(1.5) { [weak self] in
            guard let self else { return }
            defer { self.grantInProgress = false }
            // macOS' dialog takes the front; a panel still in front (or never in front) means no dialog came
            if !wasActive || self.sys.panelActive() {
                self.message[id] = self.sys.open(url)
                    ? L("Systemindstillinger er åbnet på \(settingsNames[id] ?? L("siden")): slå «Computer MCP Remote» til\(id == "screenRecording" ? L(" og tryk så «Genstart panelet»") : "").")
                    : L("Systemindstillinger kunne ikke åbnes. Gå selv til \(settingsNames[id] ?? L("siden")) og slå «Computer MCP Remote» til.")
            } else {
                self.message[id] = L("macOS spørger nu - svar i dialogen\(id == "accessibility" ? L(" og slå «Computer MCP Remote» til i Systemindstillinger") : "").")
            }
            self.changed(true)
        }
    }

    /// «Ret» shows a confirmation first; nothing is reset before «Fjern og spørg igen».
    func askFix(_ id: String) { guard tccServices[id] != nil else { return }; confirming = id; changed(false) }
    func cancelFix() { confirming = nil; changed(false) }

    func confirmFix(_ id: String) {
        guard confirming == id else { return }
        confirming = nil
        if let no = fixRefusal(bundleID: sys.bundleID, bundlePath: sys.bundlePath, ownDR: sys.ownDesignatedRequirement,
                               buildPath: sys.buildPath, buildDR: sys.buildPath.flatMap { sys.designatedRequirement(atPath: $0) }) {
            message[id] = no; changed(false); return
        }
        guard let args = tccResetArgs(id, runningBundleID: sys.bundleID) else {
            message[id] = L("Kun appen \(panelBundleID) kan rette sin egen tilladelse - denne kører som \(sys.bundleID ?? L("ukendt")). Intet er ændret.")
            changed(false); return
        }
        message[id] = L("Fjerner den gamle tilladelse…")
        changed(false)
        sys.tccReset(args) { [weak self] status, stdout, said in
            guard let self else { return }
            if tccResetSucceeded(status: status, stdout: stdout) {
                self.grant(id)
            } else {
                let page = settingsPages[id].flatMap { URL(string: $0) }
                let opened = page.map { self.sys.open($0) } ?? false
                self.message[id] = L("macOS ville ikke fjerne den gamle tilladelse (tccutil: \(said.isEmpty ? L("exit \(status.map { String($0) } ?? "?"), intet svar") : String(said.prefix(200)))). ")
                    + L("Gør det i hånden\(opened ? L(" - Systemindstillinger er åbnet") : ""): \(settingsNames[id] ?? L("siden")) › vælg «Computer MCP Remote», tryk −, og tryk så «Giv adgang» her.")
                self.changed(true)
            }
        }
    }

    /// «Genstart panelet»: the panel opens again from where it lies, and quits the way Cmd-Q quits (the gateway is closed
    /// cleanly by applicationWillTerminate - not an Emergency STOP). Remote access starts off again, as after any start.
    func restart() {
        let path = sys.bundlePath
        guard path.hasSuffix(".app") else {
            message["screenRecording"] = L("Panelet kører ikke som en app (\(path)) - luk det og åbn det igen selv.")
            changed(false); return
        }
        if sys.relaunch(appPath: path, pid: getpid()) { sys.quit() }
        else { message["screenRecording"] = L("Panelet kunne ikke genstarte sig selv - luk det (Cmd-Q) og åbn det igen fra \(path)."); changed(false) }
    }
}
