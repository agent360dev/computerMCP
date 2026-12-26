import Foundation
import CryptoKit

// B1 skubporten (masterplan v7 A19: every push to an external repository needs the owner's yes with the full diff). git's login
// for github.com goes through mcp-server/remote/skubport-helper; before it hands out the login for a PUSH it writes a request
// here (<control folder>/skubport/<id>.request.json): {"payload": base64(JSON), "digest": hex sha256 of that base64 string}.
// The panel shows «Skub til <repo>/<gren>» with the full diff, and «Godkend med Touch ID» / «Afvis». The answer
// (<id>.answer.json) is {"payload": base64(JSON {v, id, decision, requestDigest, at}), "sig": base64 Ed25519(payload string)}:
// a yes is signed with the panel's key - the helper checks it against the public half pinned in its own git config line - and
// names the digest of exactly the request the panel showed. A no needs no signature (tightening is free, as in control.json).
// review M1/U2 (21/11): the signature stops accidents and agents that write an answer file. It is not a wall: the key lies in
// the login Keychain, readable by local processes with `security` without a dialog (pushNotice says so on every request).
// Foundation + CryptoKit only (no window), so test/remote-skubport.mjs compiles THIS file and measures it against the helper.

/// p_ + 16 lowercase hex: the helper's ids. Anything else is never put in a path.
func isPushId(_ s: String) -> Bool {
    let u = Array(s.utf8)
    return u.count == 18 && u[0] == 112 && u[1] == 95 && u[2...].allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
}
func sha256Hex(_ d: Data) -> String { SHA256.hash(data: d).map { String(format: "%02x", $0) }.joined() }

struct PushRef: Equatable {
    let src: String, dst: String, srcSha: String?, remoteSha: String?, baseWhy: String
    let del: Bool, force: Bool, commits: Int
    /// refs/heads/main -> main
    var shortDst: String { dst.hasPrefix("refs/heads/") ? String(dst.dropFirst(11)) : dst.hasPrefix("refs/tags/") ? String(dst.dropFirst(10)) : dst }
    /// What the branch line calls it: «gren main» (refs/heads/main), «tag v1» (refs/tags/v1), any other ref by its whole name. shortDst stays
    /// the key for the lookups (the stat blocks and the digest name a ref by it).
    var shownDst: String {
        dst.hasPrefix("refs/heads/") ? L("gren \(String(dst.dropFirst(11)))") : dst.hasPrefix("refs/tags/") ? L("tag \(String(dst.dropFirst(10)))") : dst
    }
}

/// A big file that is not UTF-8 text: shown by size and blob sha, not by its bytes (the helper lists it; review H4).
struct PushBinary: Equatable { let path: String, size: Int, sha: String }

/// review M1/U2: said with every push request, in the panel's own words (never taken from the request).
var pushNotice: String { L("Skubporten er et procesværn mod agenter, der skubber ved et uheld - ikke en mur mod en ond lokal proces: panelets nøgle kan læses af lokale processer uden dialog, og alt kører som dig.") }

struct PushRequest: Identifiable, Equatable {
    let id: String, repo: String, refs: [PushRef], stat: String, diff: String, cwd: String
    var binaries: [PushBinary] = []
    let createdAt: Double, expiresAt: Double
    /// sha256 of the payload string as read - the yes names it, so it counts only for exactly this request
    let digest: String
    let lines: [String]
    var branches: String { refs.map(\.shortDst).joined(separator: ", ") }
    /// «Skub til <repo>/<gren>»
    var title: String { L("Skub til \(repo)/\(branches)") }
    var commits: Int { refs.reduce(0) { $0 + $1.commits } }
    /// The diff as the opened card shows it (pushReadableLines): the lines of `lines` without git's header lines.
    var readableLines: [String] { pushReadableLines(lines) }
}

// F4 (finding 4): what the push card says above the fold, in plain words - one line per branch, the files once. The whole diff
// stays whole, every line unchanged, behind «Vis hele ændringen» (Skubport.swift).

/// A commit id (40 to 64 hex characters in a row) that stands alone, shortened to its first 8: a person cannot read, or compare, 40 characters.
/// A hex run inside a file name does not stand alone - a word character, «.», «/» or «-» before it, or after it («.png», «/x») - and stays whole.
func pushShortIds(_ s: String) -> String {
    guard let re = try? NSRegularExpression(pattern: "(?<![\\w./-])[0-9a-f]{40,64}(?![\\w/-]|\\.\\w)") else { return s }
    var out = s
    for m in re.matches(in: s, range: NSRange(s.startIndex..., in: s)).reversed() {
        guard let r = Range(m.range, in: out) else { continue }
        out.replaceSubrange(r, with: String(out[r].prefix(8)))
    }
    return out
}

struct PushStatNumbers: Equatable { var files = 0, added = 0, removed = 0 }

/// git's last --stat line: «2 files changed, 12 insertions(+), 8 deletions(-)» (one of the two sides may be missing). nil for any other line.
func pushStatNumbers(_ line: String) -> PushStatNumbers? {
    guard let re = try? NSRegularExpression(pattern: "^(\\d+) files? changed(?:, (\\d+) insertions?\\(\\+\\))?(?:, (\\d+) deletions?\\(-\\))?$") else { return nil }
    let t = line.trimmingCharacters(in: .whitespaces)
    guard let m = re.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)) else { return nil }
    func n(_ i: Int) -> Int { Range(m.range(at: i), in: t).flatMap { Int(t[$0]) } ?? 0 }
    return PushStatNumbers(files: n(1), added: n(2), removed: n(3))
}

/// The helper's `stat` read once: the numbers of each branch (its block starts with «<branch>:»), the numbers of the whole text when
/// a block does not say which branch it is for (a block repeated word for word counts once), and the file lines, each once.
/// Commit ids, authors, dates and blank lines are not file lines - the card shows none of them.
struct PushStatDigest: Equatable {
    var perBranch: [String: PushStatNumbers] = [:]
    var total: PushStatNumbers?
    var files: [String] = []
}

func pushStatDigest(_ stat: String, branches: [String]) -> PushStatDigest {
    var d = PushStatDigest(), current: String?, seenFiles = Set<String>(), seenSums = Set<String>(), sum = PushStatNumbers(), any = false
    for raw in stat.components(separatedBy: "\n") {
        let t = raw.trimmingCharacters(in: .whitespaces)
        if t.hasSuffix(":"), branches.contains(String(t.dropLast())) { current = String(t.dropLast()); continue }
        if let n = pushStatNumbers(t) {
            guard seenSums.insert("\(current ?? "")|\(t)").inserted else { continue }
            sum = PushStatNumbers(files: sum.files + n.files, added: sum.added + n.added, removed: sum.removed + n.removed); any = true
            if let c = current {
                let b = d.perBranch[c] ?? PushStatNumbers()
                d.perBranch[c] = PushStatNumbers(files: b.files + n.files, added: b.added + n.added, removed: b.removed + n.removed)
            }
            continue
        }
        if t.contains(" | "), seenFiles.insert(t).inserted { d.files.append(pushShortIds(t)) }
    }
    d.total = any ? sum : nil
    return d
}

func pushFilesText(_ n: Int) -> String { n == 1 ? L("1 fil") : L("\(n) filer") }
func pushLinesText(_ n: PushStatNumbers) -> String { L("+\(n.added) −\(n.removed) linjer") }

/// One branch in plain words: «gren staging · 2 commits · 2 filer · +12 −8 linjer · 33333333 · …» (a tag: «tag v1 · …»). A deleted branch keeps its own line.
func pushRefLine(_ ref: PushRef, digest: PushStatDigest) -> String {
    if ref.del { return L("SLET \(ref.dst)") }
    var parts = [ref.commits == 1 ? L("1 commit") : L("\(ref.commits) commits")]
    if let n = digest.perBranch[ref.shortDst] { parts += [pushFilesText(n.files), pushLinesText(n)] }
    var from = pushShortIds(ref.src)
    if let s = ref.srcSha?.prefix(8), !s.isEmpty, from != String(s) { from = from.isEmpty ? String(s) : "\(from) \(s)" }
    if !from.isEmpty { parts.append(from) }
    if ref.force { parts.append(L("TVUNGET")) }
    if !ref.baseWhy.isEmpty { parts.append(pushShortIds(ref.baseWhy)) }
    return ([ref.shownDst] + parts).joined(separator: " · ")
}

/// The line over the files when the branch lines carry no numbers of their own (nil when they do, or the text has none).
func pushTotalLine(_ r: PushRequest, digest: PushStatDigest) -> String? {
    guard let t = digest.total, r.refs.contains(where: { !$0.del && digest.perBranch[$0.shortDst] == nil }) else { return nil }
    return L("I alt: \(pushFilesText(t.files)) · \(pushLinesText(t))")
}

/// The file lines the card shows (at most `limit`, so the buttons stay on screen) and how many more the full diff holds.
func pushFileOverview(_ d: PushStatDigest, limit: Int = 6) -> (lines: [String], more: Int) {
    (Array(d.files.prefix(limit)), max(0, d.files.count - limit))
}

/// A file's path from its «diff --git a/<p> b/<p>» line (a rename: the new name; a line it cannot read is shown whole, never hidden).
/// Git quotes a path with a quote, a control character or a non-ASCII letter («diff --git "a/<p>" "b/<p>"», the letter as octal): such a line
/// holds « b/» inside a name just as well as between the two sides, so it is not cut at a « b/» - it is shown whole, as git wrote it.
private func pushDiffPath(_ line: String) -> String {
    let rest = String(line.dropFirst(11)), n = rest.count
    if rest.contains("\"") { return rest }
    if n >= 5, (n - 5) % 2 == 0 {   // the same path on both sides, which may hold spaces
        let p = String(rest.dropFirst(2).prefix((n - 5) / 2))
        if rest == "a/\(p) b/\(p)" { return p }
    }
    if let r = rest.range(of: " b/", options: .backwards) { return String(rest[r.upperBound...]) }
    return rest
}
private let pushHunkStart = try? NSRegularExpression(pattern: "^@@ -\\d+(?:,\\d+)? \\+(\\d+)(?:,\\d+)? @@")

/// The diff as a person reads it (the opened card): «diff --git a/x b/x» becomes one line with the path «x»; «index …», «--- a/x» and «+++ b/x»
/// (also «/dev/null») are dropped; «@@ -a,b +c,d @@ …» becomes «linje c». Every other line stays word for word: the +/- lines and the lines around
/// them, the «###» and «--- commit» lines, and the header lines that say more than the path (new, deleted or renamed file, mode, binary).
/// Only the lines from «diff --git» to the first «@@» are header lines: a removed line «-- a/x» reads «--- a/x» inside a hunk and stays.
func pushReadableLines(_ lines: [String]) -> [String] {
    var out: [String] = [], header = false
    for line in lines {
        if line.hasPrefix("diff --git ") { header = true; out.append(pushDiffPath(line)); continue }
        if line.hasPrefix("@@ ") {
            header = false
            if let re = pushHunkStart, let m = re.firstMatch(in: line, range: NSRange(line.startIndex..., in: line)), let r = Range(m.range(at: 1), in: line) {
                out.append(L("linje \(String(line[r]))")); continue
            }
        } else if line.hasPrefix("### ") || line.hasPrefix("--- commit ") {
            header = false
        } else if header, line.hasPrefix("index ") || line.hasPrefix("--- a/") || line.hasPrefix("+++ b/") || line.hasPrefix("--- /dev/null") || line.hasPrefix("+++ /dev/null") {
            continue
        }
        out.append(line)
    }
    return out
}

/// The request file exactly as the helper wrote it, or nil: wrong digest, wrong id, a diff whose sha256 is not the one named,
/// no refs - a request the panel cannot read whole is never shown, so it can never be approved.
func readPushRequest(_ data: Data, fileId: String) -> PushRequest? {
    guard isPushId(fileId),
          let outer = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let b64 = outer["payload"] as? String, let digest = outer["digest"] as? String,
          sha256Hex(Data(b64.utf8)) == digest,
          let raw = Data(base64Encoded: b64),
          let p = try? JSONSerialization.jsonObject(with: raw) as? [String: Any],
          (p["v"] as? NSNumber)?.intValue == 1, p["kind"] as? String == "push", p["id"] as? String == fileId,
          let repo = p["repo"] as? String, !repo.isEmpty,
          let diff = p["diff"] as? String, let dsha = p["diffSha256"] as? String, sha256Hex(Data(diff.utf8)) == dsha,
          let rawRefs = p["refs"] as? [[String: Any]], !rawRefs.isEmpty else { return nil }
    let refs = rawRefs.compactMap { r -> PushRef? in
        guard let dst = r["dst"] as? String, !dst.isEmpty else { return nil }
        return PushRef(src: r["src"] as? String ?? "", dst: dst, srcSha: r["srcSha"] as? String, remoteSha: r["remoteSha"] as? String,
                       baseWhy: r["baseWhy"] as? String ?? "", del: r["del"] as? Bool ?? false, force: r["force"] as? Bool ?? false,
                       commits: (r["commits"] as? NSNumber)?.intValue ?? 0)
    }
    guard refs.count == rawRefs.count else { return nil }
    let bins = (p["binaries"] as? [[String: Any]] ?? []).compactMap { b -> PushBinary? in
        guard let path = b["path"] as? String, let sha = b["sha"] as? String else { return nil }
        return PushBinary(path: path, size: (b["size"] as? NSNumber)?.intValue ?? 0, sha: sha)
    }
    return PushRequest(id: fileId, repo: repo, refs: refs, stat: p["stat"] as? String ?? "", diff: diff, cwd: p["cwd"] as? String ?? "",
                       binaries: bins,
                       createdAt: (p["createdAt"] as? NSNumber)?.doubleValue ?? 0, expiresAt: (p["expiresAt"] as? NSNumber)?.doubleValue ?? 0,
                       digest: digest, lines: diff.components(separatedBy: "\n"))
}

/// Touch ID's reason line names the push (the sheet also shows the diff).
func pushTouchIDReason(_ r: PushRequest) -> String {
    r.refs.allSatisfy(\.del) ? L("slette \(r.branches) på \(r.repo)") : r.commits == 1 ? L("skubbe \(r.commits) commit til \(r.repo)/\(r.branches)") : L("skubbe \(r.commits) commits til \(r.repo)/\(r.branches)")
}

private func answerData(_ p: [String: Any], sign: ((Data) -> Data?)?) -> Data? {
    guard let json = try? JSONSerialization.data(withJSONObject: p, options: [.sortedKeys, .withoutEscapingSlashes]) else { return nil }
    let b64 = json.base64EncodedString()
    var out: [String: Any] = ["payload": b64]
    if let sign { guard let s = sign(Data(b64.utf8)) else { return nil }; out["sig"] = s.base64EncodedString() }
    return try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys, .withoutEscapingSlashes])
}

/// «Afvis»: a no, unsigned (a no only tightens).
func pushDenyAnswer(_ r: PushRequest, at: Int64) -> Data? {
    answerData(["v": 1, "id": r.id, "decision": "deny", "requestDigest": r.digest, "at": at], sign: nil)
}

/// The yes. fileprivate: the ONLY caller is PushFlow.afterPrompt(ok: true) - no code in the panel can sign before Touch ID.
fileprivate func signedPushApprove(_ r: PushRequest, key: Curve25519.Signing.PrivateKey, at: Int64) -> Data? {
    answerData(["v": 1, "id": r.id, "decision": "approve", "requestDigest": r.digest, "at": at], sign: { try? key.signature(for: $0) })
}

/// The panel's key: 32 bytes as 64 hex (how it lies in the Keychain), the public half as base64 (what the helper pins).
func pushKey(hex: String) -> Curve25519.Signing.PrivateKey? {
    guard let d = dataFromHexString(hex), d.count == 32 else { return nil }
    return try? Curve25519.Signing.PrivateKey(rawRepresentation: d)
}
func pushKeyHex(_ k: Curve25519.Signing.PrivateKey) -> String { k.rawRepresentation.map { String(format: "%02x", $0) }.joined() }
func pushPublicKeyBase64(_ k: Curve25519.Signing.PrivateKey) -> String { k.publicKey.rawRepresentation.base64EncodedString() }
private func dataFromHexString(_ s: String) -> Data? {
    let c = Array(s.utf8); guard c.count % 2 == 0 else { return nil }
    var out = Data(capacity: c.count / 2), i = 0
    while i < c.count { guard let b = UInt8(String(bytes: c[i..<i + 2], encoding: .ascii) ?? "", radix: 16) else { return nil }; out.append(b); i += 2 }
    return out
}

// MARK: the flow: the request -> «Godkend med Touch ID» -> Touch ID -> the signed yes

struct PushFlow: Equatable {
    enum Step: Equatable { case idle, waitingTouchID(String), done(String), failed(String) }
    var step: Step = .idle
    var busy: Bool { if case .waitingTouchID = step { return true }; return false }

    /// «Godkend med Touch ID»: the request Touch ID is asked for, once (a second press while it waits gets nil).
    mutating func ask(_ r: PushRequest, nowMs: Double) -> PushRequest? {
        guard !busy else { return nil }
        guard nowMs < r.expiresAt else { step = .failed(L("Anmodningen er udløbet - skubbet er afvist af sig selv. Skub igen.")); return nil }
        step = .waitingTouchID(r.id); return r
    }
    /// Touch ID's answer FOR `request` - the one its prompt named. The only way to a signed yes: ok == true while waiting for
    /// exactly that request, with the panel's key, before the request expires. Touch ID's no leaves the request standing
    /// (it can still be approved or denied) and signs nothing.
    mutating func afterPrompt(ok: Bool, request r: PushRequest, key: Curve25519.Signing.PrivateKey?, nowMs: Int64) -> Data? {
        guard case .waitingTouchID(let id) = step, id == r.id else { return nil }
        guard ok else { step = .failed(L("Ikke godkendt med Touch ID - intet er skubbet.")); return nil }
        guard Double(nowMs) < r.expiresAt else { step = .failed(L("Anmodningen udløb, mens Touch ID ventede - intet er skubbet.")); return nil }
        guard let key else { step = .failed(L("Panelet har ingen skubnøgle (Nøgleringen svarede ikke) - intet er skubbet.")); return nil }
        guard let d = signedPushApprove(r, key: key, at: nowMs) else { step = .failed(L("Jaet kunne ikke underskrives - intet er skubbet.")); return nil }
        step = .done(L("Godkendt: \(r.title)"))
        return d
    }
}
