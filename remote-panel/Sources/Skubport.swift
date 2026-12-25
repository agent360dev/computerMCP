import Foundation
import SwiftUI
import CryptoKit

// B1 skubporten, the panel's half (SkubportLogic.swift has the rules). While the panel runs it answers the helper that it is open
// (skubport/panel.sock, PanelAlive below - the helper refuses at once when nobody answers), and every second it reads the requests
// the helper wrote. «Godkend med Touch ID» asks Touch ID with the panel's own authenticate - the same as approving a connection - and only
// its yes writes the signed answer. «Afvis» writes a no. Emergency STOP needs nothing here: the helper refuses at once (and removes its
// request) when control.json's stopEpoch goes up, or when the panel's answer names a STOP (StopSeen in Control.swift).
// The key: an Ed25519 key made once, kept in the login Keychain like the gateway's store key (service «Computer MCP Remote»,
// account «skubport-signing-key», written through `security -i` on stdin, never in an argument); its public half is written to
// skubport/panel-key.pub, and the owner's install line pins it in the helper's git config.

@MainActor final class SkubStore: ObservableObject {
    static let shared = SkubStore()
    @Published private(set) var requests: [PushRequest] = []
    @Published private(set) var pushFlow = PushFlow()
    @Published var notice: String?
    private var key: Curve25519.Signing.PrivateKey?
    private var seen: [String: (stamp: String, req: PushRequest?)] = [:]   // a request is parsed once per change, not every second

    static var dir: URL { Paths.dir.appendingPathComponent("skubport") }
    private static let service = "Computer MCP Remote", account = "skubport-signing-key"

    /// requests that can still be answered
    var open: [PushRequest] { requests.filter { Double(nowMs()) < $0.expiresAt } }

    /// At launch: the folder, the key (from the Keychain, or made and stored once), its public half for the install line.
    func prepare() {
        let fm = FileManager.default
        try? fm.createDirectory(at: Self.dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try? fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: Self.dir.path)
        if let hex = security(["find-generic-password", "-s", Self.service, "-a", Self.account, "-w"], input: nil), let k = pushKey(hex: hex) {
            key = k
        } else {
            let k = Curve25519.Signing.PrivateKey()
            // the secret goes on stdin to `security -i`, never in an argument (ps would show it)
            _ = security(["-i"], input: "add-generic-password -U -s \"\(Self.service)\" -a \(Self.account) -w \(pushKeyHex(k))\n")
            if let back = security(["find-generic-password", "-s", Self.service, "-a", Self.account, "-w"], input: nil), back == pushKeyHex(k) { key = k }
            else { notice = L("Skubporten: nøglen kunne ikke gemmes i Nøgleringen - skub kan ikke godkendes, før panelet startes igen.") }
        }
        if let k = key { try? ControlFile.atomicWrite(Data((pushPublicKeyBase64(k) + "\n").utf8), to: Self.dir.appendingPathComponent("panel-key.pub")) }
    }

    private var answering = false

    /// Every second while the window is open: the STOP and the requests as they are on disk.
    /// review L2 (21/11): when control.json's stopEpoch went up while the panel ran, a new push is refused for 10 minutes (StopSeen;
    /// the helper asks for it). Integration review 21/11 F4: the gateway's own close (Remote off) raises stopEpoch too, so the
    /// helper's words name both (skubport.js STOP_WHY); the block stays - it fails closed.
    func tick() {
        StopSeen.read(epoch: ControlFile.read()?.stopEpoch ?? 0)
        // only now, with the stopEpoch known, does the panel say that it is open
        if !answering { answering = true; PanelAlive.start(at: Self.dir.appendingPathComponent("panel.sock").path) }
        var now: [PushRequest] = [], keep: [String: (stamp: String, req: PushRequest?)] = [:]
        let names = (try? FileManager.default.contentsOfDirectory(atPath: Self.dir.path)) ?? []
        for n in names where n.hasSuffix(".request.json") {
            let id = String(n.dropLast(13))
            guard isPushId(id), !names.contains("\(id).answer.json") else { continue }
            let url = Self.dir.appendingPathComponent(n)
            guard let st = fileStamp(url) else { continue }
            let r: PushRequest?
            if let s = seen[id], s.stamp == st { r = s.req } else { r = (try? Data(contentsOf: url)).flatMap { readPushRequest($0, fileId: id) } }
            keep[id] = (st, r)
            if let r { now.append(r) }
        }
        seen = keep
        now.sort { $0.createdAt < $1.createdAt }
        if now.map(\.id) != requests.map(\.id) { requests = now }
    }

    /// «Godkend med Touch ID»
    func approve(_ r: PushRequest) {
        notice = nil
        guard let asked = pushFlow.ask(r, nowMs: Double(nowMs())) else { return }
        Panel.shared.authenticate(pushTouchIDReason(asked), { [weak self] in self?.pushPromptAnswered(true, asked) },
                                  denied: { [weak self] in self?.pushPromptAnswered(false, asked) })
    }

    private func pushPromptAnswered(_ ok: Bool, _ r: PushRequest) {
        guard let d = pushFlow.afterPrompt(ok: ok, request: r, key: key, nowMs: nowMs()) else { return }
        write(d, for: r)
    }

    /// «Afvis»
    func deny(_ r: PushRequest) {
        guard let d = pushDenyAnswer(r, at: nowMs()) else { return }
        write(d, for: r)
        pushFlow = PushFlow()
    }

    private func write(_ d: Data, for r: PushRequest) {
        do { try ControlFile.atomicWrite(d, to: Self.dir.appendingPathComponent("\(r.id).answer.json")) }
        catch { notice = L("Svaret kunne ikke skrives: \(error.localizedDescription)") }
        tick()
    }

    /// /usr/bin/security, its stdout trimmed (nil on failure). Short and local: run and waited for here.
    private func security(_ args: [String], input: String?) -> String? {
        let p = Process(), out = Pipe(), inp = Pipe()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/security")
        p.arguments = args
        p.standardOutput = out; p.standardError = FileHandle.nullDevice; p.standardInput = input == nil ? FileHandle.nullDevice : inp
        guard (try? p.run()) != nil else { return nil }
        if let input { inp.fileHandleForWriting.write(Data(input.utf8)); try? inp.fileHandleForWriting.close() }
        let data = out.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        guard p.terminationStatus == 0 else { return nil }
        let s = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return s.isEmpty ? nil : s
    }
}

/// «The panel is open», said to whoever asks on the Unix socket skubport/panel.sock: one line {"pid", "stopAt", "stopEpoch"} from memory,
/// then the connection is closed (skubport.js askPanel). 51LIV (23/12): it was a file, panel.alive, rewritten every second on the
/// main thread. With the disk under pressure its open() hung for up to 46 s: the window hung with it, the file grew older than the
/// gate's 5 s, and pushes the owner had approved were refused. Here the disk is used once, to make the socket; the answers use none.
/// It runs on a thread of its own, so it says that the PROCESS lives and answers, not that the main thread is free: a yes needs the
/// main thread and Touch ID anyway, and writing a yes to a slow disk is itself what holds the main thread. When the process dies, the
/// kernel refuses the next connection at once, also while the socket's file lies there. The folder is 0700 and the socket 0600.
enum PanelAlive {
    private static let lock = NSLock()
    private static var quitting = false
    /// The owner quits: from now on every connection is closed without a word, which the gate reads as «not open».
    static func quit() { lock.lock(); quitting = true; lock.unlock() }
    private static var open: Bool { lock.lock(); defer { lock.unlock() }; return !quitting }

    static func start(at path: String) {
        let t = Thread {
            while true {
                if let fd = listenSocket(path) { answer(fd) }
                Thread.sleep(forTimeInterval: 1)   // no socket, no answer: the gate stays closed until it can be made
            }
        }
        t.name = "skubport-alive"
        t.start()
    }

    private static func listenSocket(_ path: String) -> Int32? {
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        guard bytes.count < MemoryLayout.size(ofValue: addr.sun_path) else { return nil }   // 104 with the closing zero
        withUnsafeMutableBytes(of: &addr.sun_path) { $0.copyBytes(from: bytes) }
        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return nil }
        _ = fcntl(fd, F_SETFD, FD_CLOEXEC)   // the gateway and the other children never hold it, so it dies with the panel
        unlink(path)   // the one a panel before this left behind
        let bound = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        guard bound == 0, chmod(path, 0o600) == 0, Darwin.listen(fd, 16) == 0 else { Darwin.close(fd); return nil }
        return fd
    }

    private static func answer(_ fd: Int32) {
        while true {
            let c = Darwin.accept(fd, nil, nil)
            guard c >= 0 else {
                if errno != EINTR { usleep(100_000) }   // out of file descriptors, for one: not answered, so the gate stays closed
                continue
            }
            guard open else { Darwin.close(c); continue }
            var on: Int32 = 1
            setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))   // the asker may be gone already
            let stop = StopSeen.now
            let line = Array("{\"pid\":\(getpid()),\"stopAt\":\(stop.at),\"stopEpoch\":\(stop.epoch)}\n".utf8)
            _ = Darwin.write(c, line, line.count)
            Darwin.close(c)
        }
    }
}

/// One push request, on top of «Venter på dig» on «Nu» (0.5.5, question 3): what and where in plain words (one line per branch, the files
/// once), the two buttons, and - in the card itself (F28) - Touch ID's status and the push gate's own message. The full diff, every line,
/// lies behind «Vis hele ændringen» (finding 4: it was a screenful of patch pushing the buttons off the window).
struct PushRequestView: View {
    let r: PushRequest
    @ObservedObject private var skub = SkubStore.shared
    @State private var showDiff = false
    @State private var diffWidth: CGFloat = 0   // the width of the box that shows the diff (see the frame under the lines)
    private static let hhmm: DateFormatter = { let f = DateFormatter(); f.dateFormat = "HH:mm:ss"; return f }()

    var body: some View {
        let digest = pushStatDigest(r.stat, branches: r.refs.map(\.shortDst)), overview = pushFileOverview(digest), shown = r.readableLines
        VStack(alignment: .leading, spacing: 8) {
            Text(r.title).font(.headline)
            Text(L("\(r.commits) commit\(r.commits == 1 ? "" : "s") · fra \(r.cwd) · svar inden \(Self.hhmm.string(from: Date(timeIntervalSince1970: r.expiresAt / 1000)))"))
                .font(.caption).foregroundStyle(.secondary)
            ForEach(Array(r.refs.enumerated()), id: \.offset) { _, ref in
                Text(pushRefLine(ref, digest: digest))
                    .font(.caption).foregroundStyle(ref.del || ref.force ? Color.orange : Color.secondary)
            }
            if let total = pushTotalLine(r, digest: digest) { Text(total).font(.caption).foregroundStyle(.secondary) }
            // the overview of the files, once (git's own lines, without commit ids, authors and mail addresses)
            if !overview.lines.isEmpty {
                Text(overview.lines.joined(separator: "\n")).font(.caption.monospaced()).textSelection(.enabled)
                if overview.more > 0 { Text(L("… og \(overview.more) flere filer - se hele ændringen")).font(.caption).foregroundStyle(.secondary) }
            }
            // review H4: a big file that is not text is named with its size and sha - its bytes are not shown
            ForEach(Array(r.binaries.enumerated()), id: \.offset) { _, b in
                Label(L("Binær fil, indhold ikke vist: \(b.path) · \(b.size) byte · \(b.sha.prefix(12))"), systemImage: "exclamationmark.triangle")
                    .font(.caption).foregroundStyle(.orange)
            }
            // the full diff, every line, closed to begin with (lazy: a long diff stays fast)
            DisclosureGroup(L("Vis hele ændringen (\(shown.count) linjer)"), isExpanded: $showDiff) {
                ScrollView([.vertical, .horizontal]) {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(shown.enumerated()), id: \.offset) { _, line in
                            Text(line.isEmpty ? " " : line).font(.system(size: 11, design: .monospaced))
                                .foregroundStyle(line.hasPrefix("+") && !line.hasPrefix("+++") ? Color.green : line.hasPrefix("-") && !line.hasPrefix("---") ? Color.red : Color.primary)
                                .fixedSize()
                        }
                    }
                    // a scroll view with both axes centres content that is narrower than itself (measured: 104 pt of air at the left of a diff of short lines):
                    // the lines get at least the box's width, left aligned (16 pt less than the box, so a classic scroller never makes the box scroll sideways)
                    .frame(minWidth: max(0, diffWidth - 28), alignment: .leading)
                    .textSelection(.enabled)
                    .padding(6)
                }
                .background(GeometryReader { g in Color.clear.onAppear { diffWidth = g.size.width }.onChange(of: g.size.width) { _, w in diffWidth = w } })
                .frame(minHeight: 180, maxHeight: 420)
                .background(RoundedRectangle(cornerRadius: 6).fill(Color.secondary.opacity(0.08)))
            }
            HStack {
                Button(L("Afvis"), role: .destructive) { skub.deny(r) }
                Spacer()
                Button { skub.approve(r) } label: { Label(L("Godkend med Touch ID"), systemImage: "touchid") }
                    .buttonStyle(.solid(approveBlue)).disabled(skub.pushFlow.busy)
            }
            Text(pushNotice).font(.caption2).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)   // review M1/U2
            switch skub.pushFlow.step {
            case .waitingTouchID(let id) where id == r.id: Label(L("Venter på Touch ID…"), systemImage: "touchid").font(.caption)
            case .failed(let t): Text(t).font(.caption).foregroundStyle(.orange)
            default: EmptyView()
            }
            if let n = skub.notice { Text(n).font(.caption).foregroundStyle(.orange) }   // F28: the push gate's message, in the card
        }
        .padding(.vertical, 4)
    }
}
