import SwiftUI
import AppKit
import Foundation

// Window harness for test/remote-panel-topfelt.mjs. The panel's own layout code (App.swift: the split view, the bar above the page, the
// header with its seven optional lines, the push card) is spliced in by the .mjs from the real source text; this file holds what
// stands around it: synthetic stand-ins (no stores, no files, no processes, no network, no keychain), the window, the probes and the
// measurements. It is built like test/remote-panel-vindue-harness.swift and adds one thing: which of the header's seven optional lines
// are on is chosen per scenario.
//
// The window is NEVER shown: activation policy .prohibited, no ordering to the front, no key window, isVisible false at every
// measurement. Frames are measured with NSView probes behind the panel's own views and from AppKit's own geometry. The picture is
// taken with cacheDisplay(in:to:) on the window's content view after layout; a window that was never shown can draw blank that way,
// and then the picture is composed layer by layer from the layer tree instead (the note says which way it was made).

// MARK: - probes

final class WeakView { weak var view: NSView?; let name: String; init(_ n: String, _ v: NSView) { name = n; view = v } }
var probeList: [WeakView] = []

struct NSProbe: NSViewRepresentable {
    let name: String
    func makeNSView(context: Context) -> NSView { let v = NSView(); probeList.append(WeakView(name, v)); return v }
    func updateNSView(_ nsView: NSView, context: Context) {}
}
extension View { func probe(_ name: String) -> some View { background(NSProbe(name: name)) } }

// MARK: - synthetic stand-ins for what the panel's own code reads

let harnessNow: Int64 = 1_800_000_000_000

struct HClient: Identifiable, Equatable { let id: String; let kind: String }
struct HSnap {
    var fresh = false
    var tunnelMode: String? = nil
    var tunnelError: String? = nil
    var controlError: String? = nil
    var mcpUrl: String? = nil
    var lastProbeOkAt = 0.0
    var clients: [HClient] = []
}
/// The state in the finding: the gateway is off (OFFLINE), Remote is off, no address yet, Terminal off for everyone. The seven optional
/// lines of the header are all off; `apply` turns the named ones on.
final class HPanel {
    var conn: PanelConn = .offline
    var remoteOn = false
    var snap = HSnap()
    var terminalWithoutRow: [String] = []
    var externalGateway = false
    var notice: String? = nil
    var terminalOnIds: Set<String> = []
    func setRemote(_ on: Bool) {}
    func emergencyStop() {}
    func terminalOn(for c: HClient) -> Bool { terminalOnIds.contains(c.id) }
    func terminalUntil(for c: HClient) -> Int64 { harnessNow + 3 * 3_600_000 }
    func terminalOffWithoutRow() {}

    /// The seven lines under the first line of the header, by name. Each one is the state that makes the panel draw it.
    ///   svarer-ikke       the gateway runs but does not answer («Remote kører, men svarer ikke lige nu.»)
    ///   note              the small note under the first line, long variant: the temporary address AND «Terminal: til for …»
    ///                     (its short variant, «Terminal: fra for alle», is there whenever no platform lacks a connection)
    ///   uden-forbindelse  a platform without a connection still has Terminal access («… uden forbindelse» and «Slå fra»)
    ///   udefra            the gateway was not started by this panel
    ///   tunnel            the tunnel's error
    ///   kontrolfil        the control file's error
    ///   besked            the panel's notice
    static let lineNames = ["svarer-ikke", "note", "uden-forbindelse", "udefra", "tunnel", "kontrolfil", "besked"]
    func apply(_ lines: Set<String>) {
        conn = .offline; remoteOn = false; snap = HSnap(); terminalWithoutRow = []; externalGateway = false; notice = nil; terminalOnIds = []
        if lines.contains("svarer-ikke") { conn = .notResponding; snap.lastProbeOkAt = Double(harnessNow) - 7 * 60_000 }
        if lines.contains("note") {
            snap.fresh = true; snap.tunnelMode = "quick"
            snap.clients = [HClient(id: "c1", kind: "ChatGPT"), HClient(id: "c2", kind: "Claude")]
            terminalOnIds = ["c1", "c2"]
        }
        if lines.contains("uden-forbindelse") { terminalWithoutRow = ["a", "b"] }
        if lines.contains("udefra") { externalGateway = true }
        if lines.contains("tunnel") { snap.fresh = true; snap.tunnelError = "cloudflared stoppede: kunne ikke nå kanten (timeout efter 30 s)" }
        if lines.contains("kontrolfil") { snap.fresh = true; snap.controlError = "control.json kunne ikke læses: filen er ikke gyldig JSON (linje 3)" }
        if lines.contains("besked") { notice = "Remote blev ikke tændt: panelet fik intet svar fra gatewayen inden for 10 sekunder." }
    }
}

final class PanelNav: ObservableObject {
    @Published var selection: PanelPage? = .nu
    var page: PanelPage { selection ?? .nu }
}
let harnessNav = PanelNav()
let harnessPanel = HPanel()

final class SkubStandIn: ObservableObject {
    var pushFlow = PushFlow()
    var notice: String? = nil
    func deny(_ r: PushRequest) {}
    func approve(_ r: PushRequest) {}
}
let harnessSkub = SkubStandIn()

func nowMs() -> Int64 { harnessNow }
func copyToPasteboard(_ s: String) {}

struct IssuesView: View { var body: some View { EmptyView() } }
struct ConnectGuideView: View { var body: some View { EmptyView() } }

func hex(_ seed: Int, _ n: Int) -> String {
    var s = "", x = UInt64(seed) &* 2654435761 &+ 12345
    while s.count < n { x = x &* 6364136223846793005 &+ 1442695040888963407; s += String(format: "%016llx", x) }
    return String(s.prefix(n))
}

/// The net diff of ONE file, as the push gate gives it under «NETTODIFF» (git diff of the whole difference): `plus` lines that begin with +
/// and `minus` lines that begin with -, between lines that stand as they were. The numbers are the ones in the stat text.
func harnessNetFile(_ f: Int, plus: Int, minus: Int) -> [String] {
    let ctx = max(plus, minus)
    var out = ["diff --git a/Sources/Eksempel\(f).swift b/Sources/Eksempel\(f).swift",
               "index \(hex(30 + f, 7))..\(hex(40 + f, 7)) 100644",
               "--- a/Sources/Eksempel\(f).swift",
               "+++ b/Sources/Eksempel\(f).swift",
               "@@ -1,\(minus + ctx) +1,\(plus + ctx) @@ struct Eksempel\(f) {"]
    for i in 0..<ctx {
        if i < minus { out.append("-    let gammel\(f)n\(i) = \(i)  // synthetic") }
        if i < plus { out.append("+    let ny\(f)n\(i) = \(i * 2)  // synthetic") }
        out.append("     let uaendret\(f)n\(i) = \(i)")
    }
    return out
}

/// One synthetic push request, in the form the push gate gives it for ONE branch («dev» to «staging», three commits): the header line
/// («### dev -> refs/heads/staging  (...)»), the patches of the commits (six files, 234 lines), the line «### NETTODIFF», and then the net
/// diff of the three files the stat text names (12 lines with + and 8 with - each: 36 insertions and 24 deletions together).
let harnessPushRequest: PushRequest = {
    let devSha = hex(1, 40), stagingSha = hex(2, 40), nu = "remoten nu (målt med git ls-remote)"
    var lines: [String] = ["### dev -> refs/heads/staging  (\(stagingSha.prefix(12))..\(devSha.prefix(12)), 3 commits, \(nu))"]
    for f in 0..<6 {
        lines.append("diff --git a/Sources/Eksempel\(f).swift b/Sources/Eksempel\(f).swift")
        lines.append("index \(hex(10 + f, 7))..\(hex(20 + f, 7)) 100644")
        lines.append("--- a/Sources/Eksempel\(f).swift")
        lines.append("+++ b/Sources/Eksempel\(f).swift")
        lines.append("@@ -\(10 + f),12 +\(10 + f),14 @@ struct Eksempel\(f) {")
        for i in 0..<34 {
            lines.append(i % 5 == 1 ? "-    let gammel\(i) = \(i)  // synthetic" : i % 5 == 3 ? "+    let ny\(i) = \(i * 2)  // synthetic" : "     let uaendret\(i) = \(i)")
        }
    }
    lines.append("### NETTODIFF \(stagingSha.prefix(12))..\(devSha.prefix(12)): hele forskellen mellem det, remoten har nu, og det, den får")
    for f in 0..<3 { lines += harnessNetFile(f, plus: 12, minus: 8) }
    let stat = "staging:\n Sources/Eksempel0.swift | 20 ++++++-----\n Sources/Eksempel1.swift | 20 ++++++-----\n Sources/Eksempel2.swift | 20 ++++++-----\n"
        + " 3 files changed, 36 insertions(+), 24 deletions(-)"
    return PushRequest(
        id: "p_0123456789abcdef", repo: "eksempel/panel", refs: [PushRef(src: "dev", dst: "refs/heads/staging", srcSha: devSha, remoteSha: stagingSha,
            baseWhy: "remoten nu (målt med git ls-remote)", del: false, force: false, commits: 3)],
        stat: stat, diff: lines.joined(separator: "\n"), cwd: "~/eksempel", binaries: [],
        createdAt: 1_800_000_000_000, expiresAt: 1_800_000_900_000, digest: hex(3, 64), lines: lines)
}()

/// What the test line SD reads (--push): the push request built above, as JSON - its stat text, its diff and, for every ref, dst, baseWhy,
/// del and force. The test keeps no copy of these data; it asks the harness for them. No window is opened for it.
func pushDump() -> String {
    let r = harnessPushRequest
    let refs: [[String: Any]] = r.refs.map { ["dst": $0.dst, "baseWhy": $0.baseWhy, "del": $0.del, "force": $0.force] }
    let data = try! JSONSerialization.data(withJSONObject: ["stat": r.stat, "diff": r.diff, "refs": refs], options: [.sortedKeys])
    return String(data: data, encoding: .utf8)!
}

/// «Nu» as the panel draws it: a headline (the page's first line, probed «first»), one orange line, «Venter på dig» with the push card
/// and four HIGH alerts, «Arbejder» (open, empty) and «Inaktive» (folded, 65 chats). The numbers come from the panel's own queue logic.
struct NowView: View {
    private static func chats() -> [QueueItem] {
        (0..<65).compactMap { i in
            queueItem(["session": "synthetic-\(i)", "chat": "Chat \(i)", "registered": true, "state": "idle", "stateLabel": "inaktiv",
                       "may": ["see": ["ok": false, "rule": "remote-off"], "send": ["ok": false, "rule": "remote-off"], "wake": ["ok": false, "rule": "remote-off"]]])
        }
    }
    var body: some View {
        let g = queueGroups(Self.chats())
        let alerts = (0..<4).map { "alert-\($0)" }
        let taps = nowTaps(connect: [], push: [harnessPushRequest.id], highAlerts: alerts, permissionsMissing: [], boardStopped: false)
        Section {
            HStack {
                Text(g.summary(taps: taps.count)).font(.headline).probe("first")
                Spacer()
                Text("målt kl. 18.30").font(.caption).foregroundStyle(.secondary)
            }
            Label("ChatGPT kan ikke se chats, sende til dem eller vække dem: Remote er ikke tændt.", systemImage: "exclamationmark.triangle")
                .font(.callout).foregroundStyle(.orange)
        }
        Section {
            PushRequestView(r: harnessPushRequest)
            ForEach(alerts, id: \.self) { a in
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "exclamationmark.octagon.fill").foregroundStyle(.red)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Advarsel \(a)").font(.headline)
                        Text("En synthetic advarsel med en kort forklaring på, hvad der står og hvad man kan gøre ved det.").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Kvittér") {}
                }
            }
        } header: {
            HStack(spacing: 8) {
                Text("Venter på dig").font(.headline)
                Text("\(taps.count) tryk").font(.caption.weight(.semibold)).padding(.horizontal, 8).padding(.vertical, 2).background(Capsule().fill(Color.orange.opacity(0.25)))
            }
        }
        Section {
            DisclosureGroup(isExpanded: .constant(true)) { Text("Intet arbejder.").foregroundStyle(.secondary) } label: { Text("Arbejder").font(.headline) }
        }
        Section {
            DisclosureGroup(isExpanded: .constant(queueStartsOpen(.inactive))) {
                ForEach(g.inactive) { c in
                    HStack { Text(c.chat); Spacer(); Text("inaktiv").font(.caption).foregroundStyle(.secondary) }
                }
            } label: { Text("Inaktive (\(g.inactive.count))").font(.headline) }
        }
    }
}

// MARK: - geometry helpers

func allViews(_ v: NSView) -> [NSView] { [v] + v.subviews.flatMap(allViews) }

/// A view's frame in the window, y counted from the TOP of the window (the window has no frame of its own above its content).
func topRect(_ v: NSView, _ win: NSWindow) -> [Double] {
    return topRect(v.convert(v.bounds, to: nil), win)
}
func topRect(_ r: NSRect, _ win: NSWindow) -> [Double] {
    let h: Double = Double(win.contentView?.bounds.height ?? 0)
    let raw: [Double] = [Double(r.minX), h - Double(r.maxY), Double(r.width), Double(r.height)]
    return raw.map { (($0 * 2).rounded()) / 2.0 }
}

// MARK: - the picture

/// The share of pixels that differ from the commonest colour, and the number of distinct colours (in 5-bit steps).
func inkStats(_ img: CGImage) -> (ink: Double, colors: Int)? {
    let w = img.width, h = img.height
    guard w > 0, h > 0, let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue), let data = ctx.data else { return nil }
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    let px = data.bindMemory(to: UInt8.self, capacity: w * h * 4), row = ctx.bytesPerRow
    var counts: [UInt32: Int] = [:]
    for y in 0..<h { for x in 0..<w { let o = y * row + x * 4; counts[(UInt32(px[o] >> 3) << 10) | (UInt32(px[o + 1] >> 3) << 5) | UInt32(px[o + 2] >> 3), default: 0] += 1 } }
    let top = counts.values.max() ?? 0
    return (Double(w * h - top) / Double(w * h), counts.count)
}

func writePNG(_ img: CGImage, _ path: String) -> Bool {
    let rep = NSBitmapImageRep(cgImage: img)
    guard let png = rep.representation(using: .png, properties: [:]) else { return false }
    do { try png.write(to: URL(fileURLWithPath: path)); return true } catch { return false }
}

func layerToRoot(_ l: CALayer, _ root: CALayer) -> CGAffineTransform {
    let o = l.convert(CGPoint.zero, to: root), px = l.convert(CGPoint(x: 1, y: 0), to: root), py = l.convert(CGPoint(x: 0, y: 1), to: root)
    return CGAffineTransform(a: px.x - o.x, b: px.y - o.y, c: py.x - o.x, d: py.y - o.y, tx: o.x, ty: o.y)
}
func className(_ l: CALayer) -> String {
    let own = NSStringFromClass(type(of: l))
    if let d = l.delegate { return own + "/" + NSStringFromClass(type(of: d as AnyObject)) }
    return own
}
/// Layers that paint a solid black when drawn alone, because the window server is not there to give them a backdrop.
func paintsBlack(_ l: CALayer) -> Bool {
    if l is CAGradientLayer { return true }
    let n = className(l)
    if let up = l.superlayer, className(up).contains("Backdrop") { return true }
    return ["Interactions", "Backdrop", "Portal", "SDFLayer", "Luminance"].contains { n.contains($0) }
}
func paintLayer(_ l: CALayer, _ root: CALayer, _ ctx: CGContext, _ alpha: Float) {
    if l.isHidden || l.opacity < 0.01 || l.bounds.width < 0.5 || l.bounds.height < 0.5 { return }
    let a = alpha * l.opacity
    ctx.saveGState()
    let aff = layerToRoot(l, root)
    if !paintsBlack(l) {
        ctx.saveGState()
        ctx.concatenate(aff)
        ctx.setAlpha(CGFloat(a))
        if let bg = l.backgroundColor { ctx.setFillColor(bg); ctx.fill(l.bounds) }
        if let c = l.contents, CFGetTypeID(c as CFTypeRef) == CGImage.typeID { ctx.draw(c as! CGImage, in: l.bounds) } else { l.draw(in: ctx) }
        ctx.restoreGState()
    }
    if l.masksToBounds { ctx.clip(to: l.convert(l.bounds, to: root)) }
    for c in l.sublayers ?? [] { paintLayer(c, root, ctx, a) }
    ctx.restoreGState()
}
/// The window composed layer by layer (scale 2), the way test/remote-panel-vindue-harness.swift does it.
func layerPicture(_ win: NSWindow) -> CGImage? {
    guard let frame = win.contentView?.superview, let root = frame.layer else { return nil }
    let scale = 2, w = Int(frame.bounds.width) * scale, h = Int(frame.bounds.height) * scale
    guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    ctx.setFillColor(NSColor.windowBackgroundColor.usingColorSpace(.sRGB)?.cgColor ?? CGColor(gray: 0.93, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
    NSAppearance.current = win.effectiveAppearance
    paintLayer(root, root, ctx, 1)
    return ctx.makeImage()
}

/// The picture: cacheDisplay(in:to:) on the content view after layout; if that comes out blank (nothing but one colour), the layer
/// composition. Returns how it was made.
func takePicture(_ win: NSWindow, path: String) -> (ink: Double, colors: Int, via: String)? {
    if let view = win.contentView, let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) {
        view.cacheDisplay(in: view.bounds, to: rep)
        if let img = rep.cgImage, let st = inkStats(img), st.ink > 0.01, st.colors > 100, writePNG(img, path) { return (st.ink, st.colors, "cacheDisplay") }
    }
    if let img = layerPicture(win), let st = inkStats(img), writePNG(img, path) { return (st.ink, st.colors, "lag-for-lag (cacheDisplay gav et tomt billede)") }
    return nil
}

// MARK: - one window, never shown

struct Scenario { let name: String; let w: Int; let h: Int; let lines: Set<String>; let png: Bool }

@MainActor func runScenario(_ s: Scenario, minW: Int, minH: Int, pngDir: String?) -> [String: Any] {
    probeList = []
    harnessPanel.apply(s.lines)
    harnessNav.selection = .nu
    let win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: s.w, height: s.h),
                       styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    win.title = "Computer MCP Remote"
    win.titlebarAppearsTransparent = true
    win.isReleasedWhenClosed = false
    win.contentMinSize = NSSize(width: minW, height: minH)
    let host = NSHostingView(rootView: AnyView(RootUnderTest()))
    host.sizingOptions = []
    win.contentView = host
    win.setContentSize(NSSize(width: s.w, height: s.h))
    precondition(!win.isVisible, "the window must never be shown")
    var visibleEver = false, activeEver = false
    for _ in 0..<14 {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
        host.layoutSubtreeIfNeeded()
        visibleEver = visibleEver || win.isVisible
        activeEver = activeEver || NSApp.isActive
    }

    var out: [String: Any] = ["name": s.name, "w": s.w, "h": s.h, "lines": s.lines.sorted()]
    out["windowSize"] = [Double(win.frame.width), Double(win.frame.height)]
    out["contentLayoutRect"] = topRect(win.contentLayoutRect, win)
    out["isVisible"] = visibleEver || win.isVisible
    out["appActive"] = activeEver || NSApp.isActive

    var probes: [String: [Double]] = [:]
    for p in probeList where p.view?.window === win { if let v = p.view { probes[p.name] = topRect(v, win) } }
    out["probes"] = probes
    if s.png, let dir = pngDir, let pic = takePicture(win, path: dir + "/" + s.name + ".png") {
        out["ink"] = pic.ink; out["colors"] = pic.colors; out["picture"] = pic.via
    }
    return out
}

// MARK: - main

@main struct TopfeltHarness {
    @MainActor static func main() {
        let args = CommandLine.arguments
        if args.contains("--push") { print(pushDump()); return }
        func opt(_ k: String) -> String? { args.firstIndex(of: k).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }
        let minW = Int(opt("--min-w") ?? "") ?? 760, minH = Int(opt("--min-h") ?? "") ?? 600
        NSApplication.shared.setActivationPolicy(.prohibited)
        // a scenario is name:width:height:lines:picture - lines = the optional header lines that are on, comma-separated, or «-» for none
        var scenarios: [Scenario] = []
        for spec in args.drop(while: { $0 != "--scenarios" }).dropFirst() {
            let p = spec.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
            if p.count == 5, let w = Int(p[1]), let h = Int(p[2]) {
                scenarios.append(Scenario(name: p[0], w: w, h: h, lines: p[3] == "-" ? [] : Set(p[3].split(separator: ",").map(String.init)), png: p[4] == "png"))
            }
        }
        var results: [[String: Any]] = []
        for s in scenarios { results.append(runScenario(s, minW: minW, minH: minH, pngDir: opt("--png"))) }
        let data = try! JSONSerialization.data(withJSONObject: ["scenarios": results], options: [.sortedKeys])
        print(String(data: data, encoding: .utf8)!)
    }
}
