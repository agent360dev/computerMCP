import Foundation
import CryptoKit
import SQLite3

// control.json (PROTOCOL.md §2): {"payload": base64(JSON), "sig": hex HMAC-SHA256(key, payload-string)}.
// Only this panel holds the key; it lives in memory and goes to the gateway over stdin, never to disk.

struct Approval { var decision: String; var scopes: [String]; var at: Int64 }
/// #1289 P2: one «keep connected until I remove it» request for one platform - applied once by the gateway (seenKeep), like an
/// approval: keep = true needs this panel's signature, keep = false (back to the normal length) is free.
struct KeepRequest { var clientId: String; var keep: Bool; var at: Int64 }

struct ControlPayload {
    var v = 1
    var seq: Int64 = 0
    var remoteEnabled = false
    var terminalUntil: Int64 = 0
    /// 25/11 (#1289, «individuelt styrede tilladelser»): Terminal access per platform - its OAuth client id -> the end this panel
    /// signed. Always written (also empty): the gateway reads the object as the per-platform form, where the shared
    /// terminalUntil above can only switch off (mcp-server/remote/state.js Control.poll). This panel keeps terminalUntil at 0.
    var terminalByClient: [String: Int64] = [:]
    var stopEpoch: Int64 = 0
    var revokedClients: [String] = []
    var approvals: [String: Approval] = [:]
    var keepRequests: [String: KeepRequest] = [:]   // #1289 P2

    init() {}
    init(dict d: [String: Any]) {
        v = Int(int64(d["v"]))
        seq = int64(d["seq"])
        remoteEnabled = d["remoteEnabled"] as? Bool ?? false
        terminalUntil = int64(d["terminalUntil"])
        for (id, raw) in d["terminalByClient"] as? [String: Any] ?? [:] { let e = int64(raw); if e > 0 { terminalByClient[id] = e } }
        stopEpoch = int64(d["stopEpoch"])
        revokedClients = d["revokedClients"] as? [String] ?? []
        for (id, raw) in d["approvals"] as? [String: [String: Any]] ?? [:] {
            approvals[id] = Approval(decision: raw["decision"] as? String ?? "deny",
                                     scopes: raw["scopes"] as? [String] ?? [], at: int64(raw["at"]))
        }
        for (id, raw) in d["keepRequests"] as? [String: [String: Any]] ?? [:] {
            guard let c = raw["clientId"] as? String, !c.isEmpty else { continue }
            keepRequests[id] = KeepRequest(clientId: c, keep: raw["keep"] as? Bool ?? false, at: int64(raw["at"]))
        }
    }

    var dict: [String: Any] {
        ["v": v, "seq": seq, "remoteEnabled": remoteEnabled, "terminalUntil": terminalUntil,
         "terminalByClient": terminalByClient.mapValues { NSNumber(value: $0) } as [String: Any],
         "stopEpoch": stopEpoch, "revokedClients": revokedClients,
         "approvals": approvals.mapValues { ["decision": $0.decision, "scopes": $0.scopes, "at": $0.at] as [String: Any] },
         "keepRequests": keepRequests.mapValues { ["clientId": $0.clientId, "keep": $0.keep, "at": $0.at] as [String: Any] }]
    }

    /// Take from a file ONLY what makes things stricter - the same rule the gateway applies to an
    /// unsigned file. The panel signs what it writes, so it must never launder an unsigned
    /// «approve» or «remoteEnabled:true» written by someone else into a signed one.
    mutating func mergeTightening(from f: ControlPayload) {
        seq = max(seq, f.seq)
        stopEpoch = max(stopEpoch, f.stopEpoch)
        remoteEnabled = remoteEnabled && f.remoteEnabled
        terminalUntil = min(terminalUntil, f.terminalUntil)
        // #1289: per platform, only the earlier end - a platform missing from the file (or a file without the map) has none
        for (id, e) in terminalByClient { let m = min(e, f.terminalByClient[id] ?? 0); if m > 0 { terminalByClient[id] = m } else { terminalByClient[id] = nil } }
        for c in f.revokedClients where !revokedClients.contains(c) { revokedClients.append(c); terminalByClient[c] = nil }
        for (id, a) in f.approvals where a.decision == "deny" { approvals[id] = a }
        for (id, r) in f.keepRequests where !r.keep { keepRequests[id] = r }   // #1289 P2: only «back to normal» is taken from a file
    }
}

func int64(_ x: Any?) -> Int64 { (x as? NSNumber)?.int64Value ?? 0 }
func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

/// The STOP this panel has seen, in memory only, for the push gate (PanelAlive in Skubport.swift answers with it, on a thread of its
/// own). review L2 (21/11): a new push is refused for 10 minutes after a STOP. 51LIV (23/12): emergencyStop() marks it BEFORE it
/// writes control.json, so a slow disk never holds a STOP back; a stopEpoch some other process raised is marked when it is read.
enum StopSeen {
    private static let lock = NSLock()
    private static var at: Int64 = 0
    private static var epoch: Int64?
    static func pressed() { lock.lock(); defer { lock.unlock() }; at = nowMs() }
    static func read(epoch e: Int64) {
        lock.lock(); defer { lock.unlock() }
        if let last = epoch, e > last { at = nowMs() }
        epoch = e
    }
    static var now: (at: Int64, epoch: Int64) { lock.lock(); defer { lock.unlock() }; return (at, epoch ?? 0) }
}

func hex<S: Sequence>(_ bytes: S) -> String where S.Element == UInt8 { bytes.map { String(format: "%02x", $0) }.joined() }
func hex(_ key: SymmetricKey) -> String { key.withUnsafeBytes { hex(Array($0)) } }

func dataFromHex(_ s: String) -> Data? {
    let c = Array(s.utf8)
    guard c.count % 2 == 0 else { return nil }
    var out = Data(capacity: c.count / 2)
    var i = 0
    while i < c.count {
        guard let b = UInt8(String(bytes: c[i..<i + 2], encoding: .ascii) ?? "", radix: 16) else { return nil }
        out.append(b); i += 2
    }
    return out
}

enum Paths {
    static var dir: URL {
        if let e = ProcessInfo.processInfo.environment["CMCP_REMOTE_DIR"], !e.isEmpty { return URL(fileURLWithPath: e) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/state/computer-mcp/remote")
    }
    static func file(_ name: String) -> URL { dir.appendingPathComponent(name) }
    static func ensureDir() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: dir.path)
    }
}

enum ControlFile {
    static func encode(_ p: ControlPayload, key: SymmetricKey?) throws -> Data {
        let json = try JSONSerialization.data(withJSONObject: p.dict, options: [.sortedKeys, .withoutEscapingSlashes])
        let b64 = json.base64EncodedString()
        var out: [String: Any] = ["payload": b64]
        if let key { out["sig"] = hex(HMAC<SHA256>.authenticationCode(for: Data(b64.utf8), using: key)) }
        return try JSONSerialization.data(withJSONObject: out, options: [.sortedKeys, .withoutEscapingSlashes])
    }

    /// The payload of the current file, signed or not. The caller decides what it may take from it.
    static func read() -> ControlPayload? {
        guard let data = try? Data(contentsOf: Paths.file("control.json")),
              let outer = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let b64 = outer["payload"] as? String, let raw = Data(base64Encoded: b64),
              let d = try? JSONSerialization.jsonObject(with: raw) as? [String: Any] else { return nil }
        return ControlPayload(dict: d)
    }

    /// R9 (9/12) KAN 2: `waitForLock: false` is for the panel's own automatic writes (Panel.clearEndedTerminal) - on its main thread,
    /// on every read of the gateway's status, without the owner pressing anything - so they never wait for the queue's lock.
    /// R9b (9/12) KAN 2: and they never go out without it either - EBUSY at once, whatever the write does, and the caller tries again
    /// on its next round. A write without the lock could land between `cli.js stop`'s re-read of the file (it holds the lock while it
    /// writes the STOP file and revokes) and this write's rename, and overwrite the STOP file with the panel's own state. Only a write
    /// the owner pressed (`waitForLock: true`: STOP, Remote off, a platform off) that tightens goes out without the lock.
    static func write(_ p: ControlPayload, key: SymmetricKey?, waitForLock: Bool = true) throws {
        try Paths.ensureDir()
        var db: OpaquePointer?
        guard sqlite3_open(Paths.file("bridge.sqlite").path, &db) == SQLITE_OK else { throw POSIXError(.EIO) }
        defer { sqlite3_close(db) }
        let current = read()
        let advancing = p.stopEpoch > (current?.stopEpoch ?? 0)
        // A STOP or another switch-off is published even while some other process holds the queue's lock (a hung gateway
        // or writer): hooks and the gateway read this file before and after every claim, and the next queue access records
        // it. Only loosening waits for the lock. Same rule as `cli.js stop` (review N2).
        let tightens = advancing || (!p.remoteEnabled && current?.remoteEnabled == true) || p.terminalUntil < (current?.terminalUntil ?? 0)
            || (current?.terminalByClient ?? [:]).contains { id, e in (p.terminalByClient[id] ?? 0) < e }   // #1289: one platform off
        sqlite3_busy_timeout(db, !waitForLock ? 0 : tightens ? 1000 : 5000)
        let locked = sqlite3_exec(db, "BEGIN IMMEDIATE", nil, nil, nil) == SQLITE_OK
        guard locked || (tightens && waitForLock) else { throw POSIXError(.EBUSY) }
        defer { if locked { sqlite3_exec(db, "ROLLBACK", nil, nil, nil) } }
        var next = p
        var statement: OpaquePointer?
        if sqlite3_prepare_v2(db, "SELECT v FROM orchestration WHERE k = 'stop_epoch'", -1, &statement, nil) == SQLITE_OK,
           sqlite3_step(statement) == SQLITE_ROW {
            let saved = sqlite3_column_int64(statement, 0)
            next.stopEpoch = max(next.stopEpoch, saved + (advancing ? 1 : 0))
        }
        sqlite3_finalize(statement)
        // A tightening writer can win while this panel waits for the lock.
        if let f = read(), f.seq >= p.seq || f.stopEpoch > p.stopEpoch {
            next.mergeTightening(from: f)
            next.seq = max(next.seq, f.seq + 1)
        }
        try atomicWrite(try encode(next, key: key), to: Paths.file("control.json"))
        guard !locked || sqlite3_exec(db, "COMMIT", nil, nil, nil) == SQLITE_OK else { throw POSIXError(.EIO) }
    }

    /// tmp + fsync + rename, mode 0600 (PROTOCOL.md §2).
    static func atomicWrite(_ data: Data, to url: URL) throws {
        try Paths.ensureDir()
        let tmp = url.path + ".tmp-\(getpid())"
        let fd = open(tmp, O_WRONLY | O_CREAT | O_TRUNC, 0o600)
        guard fd >= 0 else { throw POSIXError(.init(rawValue: errno) ?? .EIO) }
        var ok = true
        data.withUnsafeBytes { buf in
            var off = 0
            while off < buf.count {
                let n = Darwin.write(fd, buf.baseAddress! + off, buf.count - off)
                if n <= 0 { ok = false; return }
                off += n
            }
        }
        fchmod(fd, 0o600)
        fsync(fd); close(fd)
        guard ok, rename(tmp, url.path) == 0 else { unlink(tmp); throw POSIXError(.EIO) }
    }
}

/// `--selftest-sign <keyhex> <payload-json>`: prints the control.json the panel would write, through
/// the same encode path as a real write. Proves the Swift side and the Node side agree, without a window.
enum Selftest {
    static func run(_ a: [String]) -> Int32 {
        guard a.count == 2, let k = dataFromHex(a[0]), k.count == 32,
              let obj = try? JSONSerialization.jsonObject(with: Data(a[1].utf8)) as? [String: Any] else {
            FileHandle.standardError.write(Data("usage: --selftest-sign <64-hex-key> <payload-json>\n".utf8))
            return 2
        }
        guard let out = try? ControlFile.encode(ControlPayload(dict: obj), key: SymmetricKey(data: k)) else { return 1 }
        FileHandle.standardOutput.write(out + Data("\n".utf8))
        return 0
    }
}
