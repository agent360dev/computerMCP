import Foundation
import CryptoKit

// Compiled by test/remote-skubport.mjs together with the panel's own remote-panel/Sources/SkubportLogic.swift and nothing else.
// Plays the panel's part on a real request the real helper wrote, through the panel's own code:
//   pub <keyhex>                              the public half (base64) - what the install line pins
//   read <request-file> <id>                  what the panel would show (or ok:false: never shown, never approvable)
//   answer <request-file> <id> <keyhex> <how> how = yes | touchid-no | deny | twice | late: the flow's answer (or none)
// Prints ONE JSON object.
@main
struct SkubHarness {
    static func out(_ o: [String: Any]) {
        let d = try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]); FileHandle.standardOutput.write(d); print("")
    }
    static func main() {
        let a = CommandLine.arguments
        guard a.count >= 3 else { out(["error": "usage"]); exit(2) }
        switch a[1] {
        case "pub":
            out(["pub": pushKey(hex: a[2]).map(pushPublicKeyBase64) ?? NSNull()])
        case "read":
            guard let d = FileManager.default.contents(atPath: a[2]), let r = readPushRequest(d, fileId: a[3]) else { out(["ok": false]); return }
            out(["ok": true, "title": r.title, "repo": r.repo, "branches": r.branches, "commits": r.commits, "digest": r.digest, "diff": r.diff,
                 "lines": r.lines.count, "stat": r.stat, "reason": pushTouchIDReason(r),
                 "refs": r.refs.map { ["src": $0.src, "dst": $0.dst, "del": $0.del, "force": $0.force, "baseWhy": $0.baseWhy] }])
        case "answer":
            guard let d = FileManager.default.contents(atPath: a[2]), let r = readPushRequest(d, fileId: a[3]) else { out(["ok": false]); return }
            let key = pushKey(hex: a[4]), now = Int64(Date().timeIntervalSince1970 * 1000)
            var flow = PushFlow(), answer: Data? = nil
            switch a[5] {
            case "deny": answer = pushDenyAnswer(r, at: now)
            case "yes": if let asked = flow.ask(r, nowMs: Double(now)) { answer = flow.afterPrompt(ok: true, request: asked, key: key, nowMs: now) }
            case "touchid-no": if let asked = flow.ask(r, nowMs: Double(now)) { answer = flow.afterPrompt(ok: false, request: asked, key: key, nowMs: now) }
            case "twice":   // a second press while Touch ID waits gets nothing; an answer for a request it was not asked for signs nothing
                _ = flow.ask(r, nowMs: Double(now))
                let second = flow.ask(r, nowMs: Double(now))
                var other = PushFlow()
                let stray = other.afterPrompt(ok: true, request: r, key: key, nowMs: now)
                out(["ok": true, "secondAsk": second != nil, "stray": stray != nil]); return
            case "late":    // Touch ID said yes after the request expired
                if let asked = flow.ask(r, nowMs: Double(now)) { answer = flow.afterPrompt(ok: true, request: asked, key: key, nowMs: Int64(r.expiresAt) + 1) }
            default: out(["error": "how"]); exit(2)
            }
            out(["ok": true, "answer": answer.flatMap { String(data: $0, encoding: .utf8) } ?? NSNull(), "step": "\(flow.step)"])
        default: out(["error": "mode"]); exit(2)
        }
    }
}
