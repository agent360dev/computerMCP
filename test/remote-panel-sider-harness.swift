import SwiftUI
import AppKit
import Foundation

// Pages harness for test/remote-panel-sider.mjs. The panel's own view code (App.swift: the split view, the bar above the page, the
// header; Skubport.swift: the push card; ChatsQueue.swift: the presses on top of «Venter på dig») is spliced in by the .mjs from the
// real source text; this file holds what stands around it: synthetic stand-ins (no stores, no files, no processes, no network, no
// keychain), the window, the probes and the measurements.
//
// Text in a window that was never shown has no accessibility surface, so the panel's own code reveals it instead: Text, Label, Button,
// DisclosureGroup and LazyVStack are shadowed here. Every Text and Label puts an NSView probe behind itself that carries its string,
// and every Button one that carries its title. What the panel draws is then read from the live view tree of the window - with the
// frame of every element, y counted from the TOP of the window - not from what the source says.
// LazyVStack is shadowed by VStack (a lazy stack only realises what is on screen; a window that is never shown has no screen), and a
// DisclosureGroup draws its content only while it is open (its own binding, or the whole run opened with --unfold).
//
// The window is NEVER shown: activation policy .prohibited, no orderFront, no makeKey, isVisible false at every measurement.

// MARK: - probes

final class ProbeRec {
    let name: String, kind: String
    var text: String
    weak var view: NSView?
    init(_ n: String, _ k: String, _ t: String) { name = n; kind = k; text = t }
}
var probeRecs: [ProbeRec] = []

struct NSProbe: NSViewRepresentable {
    let name: String
    var kind = "named"
    var text = ""
    func makeCoordinator() -> ProbeRec { let r = ProbeRec(name, kind, text); probeRecs.append(r); return r }
    func makeNSView(context: Context) -> NSView { let v = NSView(); context.coordinator.view = v; return v }
    func updateNSView(_ nsView: NSView, context: Context) { context.coordinator.text = text }
}
extension View { func probe(_ name: String) -> some View { background(NSProbe(name: name)) } }

// MARK: - the shadowed views (the panel's code says Text, Label, Button ... and gets these)

struct Text: View {
    private let s: String
    private let inner: SwiftUI.Text
    init<S: StringProtocol>(_ content: S) { s = String(content); inner = SwiftUI.Text(verbatim: String(content)) }
    init(verbatim content: String) { s = content; inner = SwiftUI.Text(verbatim: content) }
    init<F: FormatStyle>(_ input: F.FormatInput, format: F) where F.FormatInput: Equatable, F.FormatOutput == String {
        let t = format.locale(Locale(identifier: "da_DK")).format(input)
        s = t; inner = SwiftUI.Text(verbatim: t)
    }
    var body: some View { inner.background(NSProbe(name: "text", kind: "text", text: s)) }
}

struct Label: View {
    private let title: String, systemImage: String
    init<S: StringProtocol>(_ title: S, systemImage: String) { self.title = String(title); self.systemImage = systemImage }
    var body: some View { SwiftUI.Label { Text(title) } icon: { Image(systemName: systemImage) } }
}

struct Button<Content: View>: View {
    private let role: ButtonRole?, action: () -> Void, content: Content, title: String
    init(role: ButtonRole? = nil, action: @escaping () -> Void, @ViewBuilder label: () -> Content) {
        self.role = role; self.action = action; content = label(); title = ""
    }
    var body: some View {
        SwiftUI.Button(role: role, action: action) { content }.background(NSProbe(name: "button", kind: "button", text: title))
    }
}
extension Button where Content == Text {
    init<S: StringProtocol>(_ title: S, role: ButtonRole? = nil, action: @escaping () -> Void) {
        self.role = role; self.action = action; content = Text(title); self.title = String(title)
    }
}

var harnessUnfold = false
struct DisclosureGroup<Lbl: View, Body: View>: View {
    private let expanded: Binding<Bool>, label: Lbl, content: () -> Body
    init(isExpanded: Binding<Bool>, @ViewBuilder content: @escaping () -> Body, @ViewBuilder label: () -> Lbl) {
        expanded = isExpanded; self.label = label(); self.content = content
    }
    init(@ViewBuilder content: @escaping () -> Body, @ViewBuilder label: () -> Lbl) {
        expanded = .constant(false); self.label = label(); self.content = content
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            label
            if expanded.wrappedValue || harnessUnfold { content().padding(.leading, 12) }
        }
    }
}
extension DisclosureGroup where Lbl == Text {
    init<S: StringProtocol>(_ title: S, isExpanded: Binding<Bool>, @ViewBuilder content: @escaping () -> Body) {
        expanded = isExpanded; label = Text(title); self.content = content
    }
    init<S: StringProtocol>(_ title: S, @ViewBuilder content: @escaping () -> Body) {
        expanded = .constant(false); label = Text(title); self.content = content
    }
}

struct LazyVStack<Content: View>: View {
    private let alignment: HorizontalAlignment, spacing: CGFloat?, content: Content
    init(alignment: HorizontalAlignment = .center, spacing: CGFloat? = nil, @ViewBuilder content: () -> Content) {
        self.alignment = alignment; self.spacing = spacing; self.content = content()
    }
    var body: some View { VStack(alignment: alignment, spacing: spacing) { content } }
}

// MARK: - synthetic stand-ins for what the panel's own code reads

var harnessPush = true
var harnessNarrow = false   // the scenario «skub-aaben-smal»: the card gets harnessPushRequestNarrow (see below)

struct HClient: Identifiable, Equatable { let id: String; let kind: String }
struct HPending: Identifiable, Equatable { let id: String }
struct HPerm: Identifiable, Equatable { let id: String }
struct HSnap {
    var fresh = false
    var tunnelMode: String? = nil
    var tunnelError: String? = nil
    var controlError: String? = nil
    var mcpUrl: String? = nil
    var lastProbeOkAt = 0.0
    var clients: [HClient] = []
    var pending: [HPending] = []
}
/// The state in the finding: the gateway is off (OFFLINE), Remote is off, no address yet, Terminal off for everyone.
final class HPanel {
    var conn: PanelConn = .offline
    var remoteOn = false
    var snap = HSnap()
    var terminalWithoutRow: [String] = []
    var externalGateway = false
    var notice: String? = nil
    func setRemote(_ on: Bool) {}
    func emergencyStop() {}
    func terminalOn(for c: HClient) -> Bool { false }
    func terminalUntil(for c: HClient) -> Int64 { 0 }
    func terminalOffWithoutRow() {}
}
final class HStore { var perms: [HPerm] = [] }
final class HWb { var notice: String? = nil; func restart() {} }

final class PanelNav: ObservableObject {
    @Published var selection: PanelPage? = .nu
    var page: PanelPage { selection ?? .nu }
}
let harnessNav = PanelNav()
let harnessPanel = HPanel()

final class SkubStandIn: ObservableObject {
    var pushFlow = PushFlow()
    var notice: String? = nil
    var open: [PushRequest] { [harnessNarrow ? harnessPushRequestNarrow : harnessPushRequest] }
    func deny(_ r: PushRequest) {}
    func approve(_ r: PushRequest) {}
}
let harnessSkub = SkubStandIn()

func nowMs() -> Int64 { 1_800_000_000_000 }
func copyToPasteboard(_ s: String) {}

struct ConnectRequestView: View { let r: HPending; var body: some View { EmptyView() } }
struct PermissionRowView: View { let p: HPerm; var body: some View { EmptyView() } }
struct QueuePill: View {
    let text: String; let color: Color
    var body: some View {
        Text(text).font(.caption2.weight(.bold)).foregroundStyle(color).lineLimit(1)
            .padding(.horizontal, 6).padding(.vertical, 2).background(Capsule().fill(color.opacity(0.15)))
    }
}

func hex(_ seed: Int, _ n: Int) -> String {
    var s = "", x = UInt64(seed) &* 2654435761 &+ 12345
    while s.count < n { x = x &* 6364136223846793005 &+ 1442695040888963407; s += String(format: "%016llx", x) }
    return String(s.prefix(n))
}

/// The four HIGH alerts, as the .mjs gives them (the texts are the log monitor's own, on two days).
var harnessAlerts: [IssueAlert] = []
var harnessIssues: IssuesPage { issuesPage(alerts: harnessAlerts, checks: nil, errors: [], nowMs: 1_800_000_000_000) }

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

/// One synthetic push request, in the form the push gate gives it: three refs (a push, a delete, a forced one). The diff has, in order:
/// the header of «staging» (two commits), the patches of its commits (six files, 258 lines), «### NETTODIFF» and the net diff of the two files
/// of its stat block (12 lines with + and 8 with - each); the line «### SLET» of the deleted branch; the line «### TVUNGET SKUB», the header
/// of «rettelse» and «### NETTODIFF» with its one file (5 and 5). The stat text has one block per ref that is not a delete.
let harnessPushRequest: PushRequest = {
    let c = hex(3, 40), d = hex(4, 40), e = hex(5, 40), nu = "remoten nu (målt med git ls-remote)"
    var lines: [String] = ["### \(c) -> refs/heads/staging  (\(d.prefix(12))..\(c.prefix(12)), 2 commits, \(nu))"]
    for f in 0..<6 {
        lines.append("diff --git a/Sources/Eksempel\(f).swift b/Sources/Eksempel\(f).swift")
        lines.append("index \(hex(10 + f, 7))..\(hex(20 + f, 7)) 100644")
        lines.append("--- a/Sources/Eksempel\(f).swift")
        lines.append("+++ b/Sources/Eksempel\(f).swift")
        lines.append("@@ -\(10 + f),12 +\(10 + f),14 @@ struct Eksempel\(f) {")
        for i in 0..<38 {
            lines.append(i % 5 == 1 ? "-    let gammel\(f)x\(i) = \(i)  // synthetic" : i % 5 == 3 ? "+    let ny\(f)x\(i) = \(i * 2)  // synthetic" : "     let uaendret\(f)x\(i) = \(i)")
        }
    }
    lines.append("### NETTODIFF \(d.prefix(12))..\(c.prefix(12)): hele forskellen mellem det, remoten har nu, og det, den får")
    for f in 0..<2 { lines += harnessNetFile(f, plus: 12, minus: 8) }
    lines.append("### SLET refs/heads/gammel-gren (står på \(e))")
    lines.append("### TVUNGET SKUB til refs/heads/rettelse: remoten står på \(e.prefix(12)), og 1 commit dér, som ikke er i skubbet, forsvinder fra grenen")
    lines.append("### \(d) -> refs/heads/rettelse  (\(e.prefix(12))..\(d.prefix(12)), 0 commits, \(nu), TVUNGET)")
    lines.append("### NETTODIFF \(e.prefix(12))..\(d.prefix(12)): hele forskellen mellem det, remoten har nu, og det, den får")
    lines += harnessNetFile(2, plus: 5, minus: 5)
    let stat = "staging:\n Sources/Eksempel0.swift | 20 ++++++-----\n Sources/Eksempel1.swift | 20 ++++++-----\n 2 files changed, 24 insertions(+), 16 deletions(-)\n"
        + "rettelse:\n Sources/Eksempel2.swift | 10 +++++-----\n 1 file changed, 5 insertions(+), 5 deletions(-)"
    return PushRequest(
        id: "p_0123456789abcdef", repo: "eksempel/panel",
        refs: [PushRef(src: c, dst: "refs/heads/staging", srcSha: c, remoteSha: d, baseWhy: "remoten nu (målt med git ls-remote)", del: false, force: false, commits: 2),
               PushRef(src: "", dst: "refs/heads/gammel-gren", srcSha: nil, remoteSha: e, baseWhy: "slettes", del: true, force: false, commits: 0),
               PushRef(src: d, dst: "refs/heads/rettelse", srcSha: d, remoteSha: e, baseWhy: "remoten nu (målt med git ls-remote)", del: false, force: true, commits: 0)],
        stat: stat, diff: lines.joined(separator: "\n"), cwd: "~/eksempel",
        binaries: [PushBinary(path: "Resources/logo.png", size: 183_412, sha: hex(7, 64))],
        createdAt: 1_800_000_000_000, expiresAt: 1_800_000_900_000, digest: hex(6, 64), lines: lines)
}()

/// The request of the scenario «skub-aaben-smal» (test line S4d): harnessPushRequest with only the lines of at most 60 characters in `lines` and
/// `diff`, so that every line of the opened diff is narrower than the diff box. Everything else (id, refs, stat, binaries, times, digest) is the
/// same; harnessPushRequest itself is not touched.
let harnessPushRequestNarrow: PushRequest = {
    let r = harnessPushRequest
    let kept = r.lines.filter { $0.count <= 60 }
    return PushRequest(id: r.id, repo: r.repo, refs: r.refs, stat: r.stat, diff: kept.joined(separator: "\n"), cwd: r.cwd, binaries: r.binaries,
                       createdAt: r.createdAt, expiresAt: r.expiresAt, digest: r.digest, lines: kept)
}()

/// What the test line SD reads (--push): the push request built above, as JSON - its stat text, its diff and, for every ref, dst, baseWhy,
/// del and force. The test keeps no copy of these data; it asks the harness for them. No window is opened for it.
func pushDump() -> String {
    let r = harnessPushRequest
    let refs: [[String: Any]] = r.refs.map { ["dst": $0.dst, "baseWhy": $0.baseWhy, "del": $0.del, "force": $0.force] }
    let data = try! JSONSerialization.data(withJSONObject: ["stat": r.stat, "diff": r.diff, "refs": refs], options: [.sortedKeys])
    return String(data: data, encoding: .utf8)!
}

// MARK: - the pages' own content (stand-ins: the real ones read stores, files and processes)

struct IssuesView: View {
    var body: some View {
        Section {
            ForEach(0..<51, id: \.self) { i in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(i < 4 ? "HIGH" : i < 12 ? "FEJL" : "TJEK").font(.caption2.weight(.bold)).foregroundStyle(i < 4 ? Color.red : Color.secondary)
                    if i == 0 { Text("Række \(i + 1) på siden «Fejl og advarsler»").font(.callout).probe("first") }
                    else { Text("Række \(i + 1) på siden «Fejl og advarsler»").font(.callout) }
                    Spacer()
                    Text("12.30").font(.caption).foregroundStyle(.secondary)
                }
            }
        } header: { Text("Kræver handling").font(.headline) }
    }
}
struct ConnectGuideView: View {
    var body: some View { Section { DisclosureGroup { Text("Sådan forbinder du en ny AI.") } label: { Text("Forbind en ny AI").font(.headline) } } }
}
struct KlienterSection: View {
    var body: some View {
        Section {
            ForEach(0..<3, id: \.self) { i in
                HStack {
                    if i == 0 { Text("Forbundet AI \(i + 1)").font(.headline).probe("first") } else { Text("Forbundet AI \(i + 1)").font(.headline) }
                    Spacer(); Text("sidst brugt for 5 min siden").font(.caption).foregroundStyle(.secondary)
                }
            }
        } header: { Text("Forbundne AI'er").font(.headline) }
    }
}
struct TavleSection: View {
    var body: some View {
        Section {
            Text("Tavlen kører ikke.").font(.callout).probe("first")
            HStack { Text("Visning på tv"); Spacer(); Text("fra").foregroundStyle(.secondary) }
            HStack { Text("Seneste ændring"); Spacer(); Text("i går kl. 21.14").foregroundStyle(.secondary) }
        } header: { Text("Tavle & TV").font(.headline) }
    }
}
struct TilladelserSection: View {
    var body: some View {
        Section {
            ForEach(0..<6, id: \.self) { i in
                HStack {
                    if i == 0 { Text("Tilladelse \(i + 1)").probe("first") } else { Text("Tilladelse \(i + 1)") }
                    Spacer(); Text("givet").font(.caption).foregroundStyle(.green)
                }
            }
        } header: { Text("Tilladelser").font(.headline) }
    }
}

/// «Nu» as the panel draws it for the state above: a headline, one orange line, «Venter på dig» with the presses (the push card and
/// the four HIGH alerts, drawn by the panel's own `tap`), «Arbejder» (open, empty) and «Inaktive» (folded, 65 chats).
struct NowView: View {
    let panel = harnessPanel
    let skub = harnessSkub
    let store = HStore()
    let wb = HWb()
    @ObservedObject var nav = harnessNav
    func currentIssues() -> IssuesPage { harnessIssues }
    private static func chats() -> [QueueItem] {
        (0..<65).compactMap { i in
            queueItem(["session": "synthetic-\(i)", "chat": "Chat \(i)", "registered": true, "state": "idle", "stateLabel": "inaktiv",
                       "may": ["see": ["ok": false, "rule": "remote-off"], "send": ["ok": false, "rule": "remote-off"], "wake": ["ok": false, "rule": "remote-off"]]])
        }
    }
    var body: some View {
        let g = queueGroups(Self.chats())
        let taps = nowTaps(connect: [], push: harnessPush ? [harnessPushRequest.id] : [], highAlerts: harnessIssues.highAlerts.map(\.id),
                           permissionsMissing: [], boardStopped: false)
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
            ForEach(taps) { t in tap(t).probe("tap:\(t.kind.rawValue):\(t.ref)") }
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
                ForEach(g.inactive) { c in HStack { Text(c.chat); Spacer(); Text("inaktiv").font(.caption).foregroundStyle(.secondary) } }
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

// MARK: - the pictures

/// The share of pixels that differ from the commonest colour, and the number of distinct colours (in 5-bit steps).
func inkStats(_ img: CGImage) -> (ink: Double, colors: Int) {
    let w = img.width, h = img.height
    guard w > 0, h > 0, let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue), let data = ctx.data else { return (0, 0) }
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    let px = data.bindMemory(to: UInt8.self, capacity: w * h * 4), row = ctx.bytesPerRow
    var counts: [UInt32: Int] = [:]
    for y in 0..<h { for x in 0..<w { let o = y * row + x * 4; counts[(UInt32(px[o] >> 3) << 10) | (UInt32(px[o + 1] >> 3) << 5) | UInt32(px[o + 2] >> 3), default: 0] += 1 } }
    let top = counts.values.max() ?? 0
    return (Double(w * h - top) / Double(w * h), counts.count)
}

/// The window's contentView drawn by AppKit itself (cacheDisplay), after layout.
func cachePicture(_ win: NSWindow, path: String) -> (ink: Double, colors: Int, note: String)? {
    guard let cv = win.contentView else { return nil }
    cv.layoutSubtreeIfNeeded()
    guard let rep = cv.bitmapImageRepForCachingDisplay(in: cv.bounds) else { return nil }
    cv.cacheDisplay(in: cv.bounds, to: rep)
    guard let img = rep.cgImage else { return nil }
    let st = inkStats(img)
    guard st.ink > 0.01, st.colors > 100, let png = rep.representation(using: .png, properties: [:]) else { return (st.ink, st.colors, "cacheDisplay blank") }
    try? png.write(to: URL(fileURLWithPath: path))
    return (st.ink, st.colors, "cacheDisplay \(img.width)x\(img.height)")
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
/// The window composed layer by layer from the layer tree (each layer draws itself without its children): what a window that was
/// never shown can give when cacheDisplay gives nothing.
func layerPicture(_ win: NSWindow, path: String) -> (ink: Double, colors: Int, note: String)? {
    guard let frame = win.contentView?.superview, let root = frame.layer else { return nil }
    let scale = 2, w = Int(frame.bounds.width) * scale, h = Int(frame.bounds.height) * scale
    guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    ctx.setFillColor(NSColor.windowBackgroundColor.usingColorSpace(.sRGB)?.cgColor ?? CGColor(gray: 0.93, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
    NSAppearance.current = win.effectiveAppearance
    paintLayer(root, root, ctx, 1)
    guard let img = ctx.makeImage() else { return nil }
    let rep = NSBitmapImageRep(cgImage: img)
    guard let png = rep.representation(using: .png, properties: [:]) else { return nil }
    try? png.write(to: URL(fileURLWithPath: path))
    let st = inkStats(img)
    return (st.ink, st.colors, "lag-for-lag \(w)x\(h)")
}

// MARK: - one window, never shown

struct Scenario { let name: String; let w: Int; let h: Int; let page: PanelPage; let variant: String }

@MainActor func runScenario(_ s: Scenario, minW: Int, minH: Int, pngDir: String?) -> [String: Any] {
    probeRecs = []
    harnessPush = s.variant != "plain"
    harnessUnfold = s.variant == "skub-aaben" || s.variant == "skub-aaben-smal"
    harnessNarrow = s.variant == "skub-aaben-smal"
    harnessNav.selection = s.page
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

    var out: [String: Any] = ["name": s.name, "w": s.w, "h": s.h, "page": s.page.rawValue, "variant": s.variant]
    out["windowSize"] = [Double(win.frame.width), Double(win.frame.height)]
    out["contentLayoutRect"] = topRect(win.contentLayoutRect, win)
    out["isVisible"] = visibleEver || win.isVisible
    out["appActive"] = activeEver || NSApp.isActive

    var elements: [[String: Any]] = []
    for p in probeRecs {
        guard let v = p.view, v.window === win else { continue }
        elements.append(["n": p.name, "k": p.kind, "t": String(p.text.prefix(400)), "r": topRect(v, win)])
    }
    out["elements"] = elements

    let views = allViews(host)
    if let sp = views.compactMap({ $0 as? NSSplitView }).first(where: { $0.arrangedSubviews.count >= 2 }) {
        out["sidebar"] = topRect(sp.arrangedSubviews[0], win)
        out["detail"] = topRect(sp.arrangedSubviews[sp.arrangedSubviews.count - 1], win)
    }
    if let dir = pngDir {
        let path = dir + "/" + s.name + ".png"
        var pic = cachePicture(win, path: path)
        if pic == nil || !pic!.note.hasPrefix("cacheDisplay ") { pic = layerPicture(win, path: path) }
        if let pic { out["ink"] = pic.ink; out["colors"] = pic.colors; out["picture"] = pic.note }
    }
    win.contentView = nil
    win.close()
    return out
}

// MARK: - main

@main struct SiderHarness {
    @MainActor static func main() {
        let args = CommandLine.arguments
        if args.contains("--push") { print(pushDump()); return }
        func opt(_ k: String) -> String? { args.firstIndex(of: k).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }
        let minW = Int(opt("--min-w") ?? "") ?? 760, minH = Int(opt("--min-h") ?? "") ?? 600
        NSApplication.shared.setActivationPolicy(.prohibited)
        if let f = opt("--alerts"), let d = try? Data(contentsOf: URL(fileURLWithPath: f)), let list = try? JSONSerialization.jsonObject(with: d) as? [[String: Any]] {
            harnessAlerts = list.compactMap { a in
                guard let id = a["id"] as? String, let sev = a["severity"] as? String, let sum = a["summary"] as? String, let at = a["at"] as? Double else { return nil }
                return IssueAlert(id: id, severity: sev, summary: sum, at: at, count: a["count"] as? Int ?? 1, acked: false)
            }
        }
        var scenarios: [Scenario] = []
        for spec in args.drop(while: { $0 != "--scenarios" }).dropFirst() {
            let p = spec.split(separator: ":").map(String.init)
            if p.count == 5, let w = Int(p[1]), let h = Int(p[2]), let page = PanelPage(rawValue: p[3]) {
                scenarios.append(Scenario(name: p[0], w: w, h: h, page: page, variant: p[4]))
            }
        }
        var results: [[String: Any]] = []
        for s in scenarios { results.append(runScenario(s, minW: minW, minH: minH, pngDir: opt("--png"))) }
        let data = ["patch": harnessPushRequest.lines, "narrow": harnessPushRequestNarrow.lines, "alerts": harnessAlerts.map(\.id)] as [String: Any]
        let json = try! JSONSerialization.data(withJSONObject: ["scenarios": results, "data": data], options: [.sortedKeys])
        print(String(data: json, encoding: .utf8)!)
    }
}
