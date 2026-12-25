import Foundation

// Compiled by test/remote-panel-purge.mjs with the panel's own remote-panel/Sources/PurgeLogic.swift and nothing else (no
// AppKit, no window). Prints ONE JSON object: keys, requests, the flow step by step, and how every answer is read.
func req(_ r: URLRequest?) -> Any {
    guard let r else { return NSNull() }
    return ["method": r.httpMethod ?? "", "url": r.url?.absoluteString ?? "", "headers": r.allHTTPHeaderFields ?? [:],
            "body": r.httpBody.flatMap { String(data: $0, encoding: .utf8) } ?? NSNull()]
}
func step(_ s: PurgeStep) -> [String: Any] {
    switch s {
    case .list: return ["step": "list"]
    case .confirming(let b): return ["step": "confirming", "board": b.id]
    case .waitingTouchID(let b): return ["step": "waitingTouchID", "board": b.id]
    case .sending(let b): return ["step": "sending", "board": b.id]
    case .checking(let b, let said, let file): return ["step": "checking", "board": b.id, "text": said, "fileMayRemain": file]
    case .done(let t): return ["step": "done", "text": t]
    case .failed(let t): return ["step": "failed", "text": t]
    }
}
func trash(_ t: TrashView) -> [String: Any] {
    switch t {
    case .loading: return ["view": "loading"]
    case .message(let m): return ["view": "message", "text": m]
    case .boards(let b): return ["view": "boards", "boards": b.map { ["id": $0.id, "name": $0.name, "deletedAt": $0.deletedAt] }]
    }
}
func purgeLog(_ view: PurgeLogView) -> [String: Any] {
    switch view {
    case .loading: return ["view": "loading"]
    case .empty: return ["view": "empty", "text": view.message!]
    case .unsupported: return ["view": "unsupported", "text": view.message!]
    case .failed: return ["view": "failed", "text": view.message!]
    case .entries(let entries):
        return ["view": "entries", "entries": entries.map { entry -> [String: Any] in
            ["id": entry.id, "name": entry.name, "purgedAt": entry.purgedAt.timeIntervalSince1970,
             "confirmedBy": entry.confirmedBy, "createdAt": entry.createdAt.map { $0.timeIntervalSince1970 } as Any? ?? NSNull(),
             "revision": entry.revision as Any? ?? NSNull(),
             "approval": entry.approval.map { $0.asJSON } as Any? ?? NSNull(), "approverLine": approverLine(entry)]
        }]
    }
}
let d = { (s: String) in Data(s.utf8) }

@main
struct PurgeHarness {
    static func main() {
        var out: [String: Any] = [:]
        // No network: exercise the real redirect callback with a suspended task and synthetic responses.
        let delegate = PurgeRedirectDelegate()
        let session = URLSession(configuration: purgeSessionConfiguration(), delegate: delegate, delegateQueue: nil)
        let original = URL(string: "http://127.0.0.1:47322/api/purge/trash")!
        let task = session.dataTask(with: original)
        var refused = 0
        for status in [301, 302, 303, 307, 308] {
            for target in ["http://127.0.0.1:47323/other", "https://example.invalid/other", "http://127.0.0.1:47322/other"] {
                var request = URLRequest(url: URL(string: target)!)
                request.setValue("Bearer synthetic-fixture", forHTTPHeaderField: "Authorization")
                let response = HTTPURLResponse(url: original, statusCode: status, httpVersion: nil, headerFields: ["Location": target])!
                delegate.urlSession(session, task: task, willPerformHTTPRedirection: response, newRequest: request) { next in
                    if next == nil { refused += 1 }
                }
            }
        }
        task.cancel(); session.invalidateAndCancel()
        out["redirectsRefused"] = refused
        // ---- keys ----
        let keys = (0..<1000).compactMap { _ in newPurgeKey() }
        out["keys"] = ["n": keys.count, "unique": Set(keys).count, "allValid": keys.allSatisfy(isPurgeKey),
                       "sample": keys.prefix(3).map { $0 }, "lengths": Array(Set(keys.map { $0.count }))]
        out["isPurgeKey"] = [String(repeating: "a", count: 64), String(repeating: "A", count: 64), String(repeating: "a", count: 63),
                             String(repeating: "g", count: 64), " " + String(repeating: "a", count: 63)].map(isPurgeKey)
        out["isBoardId"] = ["b_0123456789ab", "b_0123456789AB", "b_0123456789a", "x_0123456789ab", "b_0123456789abc", "../etc/passwd"].map(isBoardId)
        let key = keys.first!
        // ---- the list request ----
        out["trashRequest"] = req(trashRequest(port: 47322, key: key))
        out["trashRequestBad"] = [req(trashRequest(port: 0, key: key)), req(trashRequest(port: 47322, key: "nope"))]
        // ---- the read-only deletion log ----
        out["logRequest"] = req(purgeLogRequest(port: 47322, key: key))
        out["logBadKeys"] = ["", "nope", String(repeating: "a", count: 63), String(repeating: "a", count: 65),
                              String(repeating: "A", count: 64), String(repeating: "g", count: 64)]
            .map { req(purgeLogRequest(port: 47322, key: $0)) }
        out["logBadPorts"] = [-1, 0, 65536, Int.max].map { req(purgeLogRequest(port: $0, key: key)) }
        out["logPortEdges"] = [1, 65535].map { req(purgeLogRequest(port: $0, key: key)) }
        let complete: [String: Any] = ["id": "b_0123456789ab", "name": "Slettet · æøå", "confirmed_by": "Bekræftet navn  ",
                                       "purged_at": 1_700_000_000_123.0, "created_at": 1_600_000_000_456.0, "revision": 7,
                                       "future_field": "ignored"]
        func logData(_ rows: [[String: Any]]) -> Data { try! JSONSerialization.data(withJSONObject: ["purged": rows]) }
        let minimal = complete.filter { $0.key != "created_at" && $0.key != "revision" }
        var nulls = minimal; nulls["created_at"] = NSNull(); nulls["revision"] = NSNull()
        let many: [[String: Any]] = (0..<25).map { i in
            ["id": String(format: "b_%012x", i), "name": "Tavle \(i)", "confirmed_by": "Tavle \(i)", "purged_at": Double(i * 1000)]
        }
        var logAnswers: [String: Any] = [
            "complete": purgeLog(readPurgeLog(.answer(200, logData([complete])))),
            "minimal": purgeLog(readPurgeLog(.answer(200, logData([minimal])))),
            "nulls": purgeLog(readPurgeLog(.answer(200, logData([nulls])))),
            "many": purgeLog(readPurgeLog(.answer(200, logData(many)))),
            "empty": purgeLog(readPurgeLog(.answer(200, d("{\"purged\":[]}")))),
            // punkt 46: an entry with who approved (boards from 24/11 on)
            "withApproval": purgeLog(readPurgeLog(.answer(200, logData([complete.merging(["approval": ["by": "Søren Holm", "role": "owner",
                "channel": "panel-touchid", "ref": "0123abcd-0000-4000-8000-000000000046", "at": "2026-11-24T12:00:00.000Z"]]) { _, new in new }])))),
            "notReached": purgeLog(readPurgeLog(.notReached)), "lost": purgeLog(readPurgeLog(.lost))
        ]
        for status in [401, 403, 404, 500, 503] {
            logAnswers[String(status)] = purgeLog(readPurgeLog(.answer(status, d("{\"purged\":[]}"))))
        }
        out["logMalformed"] = [d("<html>"), d("{}"), d("{\"purged\":null}"), d("{\"purged\":{}}"),
                                 logData([[:]]), logData([complete, [:]]),
                                 logData([complete.merging(["purged_at": "yesterday"]) { _, new in new }]),
                                 logData([complete.filter { $0.key != "confirmed_by" }])]
            .map { purgeLog(readPurgeLog(.answer(200, $0))) }
        out["logAnswers"] = logAnswers
        // ---- the flow ----
        let name = "ejerens \"plan\" · ny 19.11 22.10 / æøå  " // spaces, quotes, a slash, ø, trailing spaces: sent as they are
        let b = TrashBoard(id: "b_0123456789ab", name: name, deletedAt: 1)
        var f = PurgeFlow(), trace: [[String: Any]] = []
        let noTouch = f.touchID(ok: true, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil))            // before anything: no request
        trace.append(step(f.step))
        f.ask(b); trace.append(step(f.step))
        let early = f.touchID(ok: true, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil))              // in the confirmation, before «Slet»: no request
        trace.append(step(f.step))
        let c1 = f.confirmed(), c2 = f.confirmed()                          // a second press does not ask again
        trace.append(step(f.step))
        let no = f.touchID(ok: false, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil))                // Touch ID said no
        trace.append(step(f.step))
        let after = f.touchID(ok: true, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil))              // a late yes after the no: nothing
        out["flowNo"] = ["noTouch": req(noTouch), "early": req(early), "confirmed1": c1?.id ?? NSNull(), "confirmed2": c2?.id ?? NSNull(),
                         "no": req(no), "afterNo": req(after), "trace": trace]
        var g = PurgeFlow(); g.ask(b); _ = g.confirmed()
        let yes = g.touchID(ok: true, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil))
        let yesStep = step(g.step)
        let again = g.touchID(ok: true, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil))              // the same yes twice: one request only
        out["flowYes"] = ["post": req(yes), "step": yesStep, "again": req(again), "name": name]
        // punkt 46: a second yes on its own flow is a new request with its own ref; the approval's rules
        var g2 = PurgeFlow(); g2.ask(b); _ = g2.confirmed()
        out["secondPost"] = req(g2.touchID(ok: true, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil)))
        let fixedNow = Date(timeIntervalSince1970: 1_795_500_000)
        out["approvalMake"] = ["named": PurgeApproval.make(by: "Søren Holm", now: fixedNow, ref: "r1").asJSON,
                                "faked": PurgeApproval.make(by: "x (Computer MCP bridge, delivery #1)", now: fixedNow, ref: "r2").asJSON,
                                "none": PurgeApproval.make(by: nil, now: fixedNow, ref: "r3").asJSON,
                                // review 24/11: the board's rule exactly - composed first, letters only, 40 code points
                                "nfd": PurgeApproval.make(by: "Jose\u{301} A\u{30A}se", now: fixedNow, ref: "r4").asJSON,
                                "needsMark": PurgeApproval.make(by: "\u{0939}\u{093F}\u{0928}\u{094D}\u{0926}\u{0940}", now: fixedNow, ref: "r5").asJSON,
                                "len40": PurgeApproval.make(by: String(repeating: "a", count: 40), now: fixedNow, ref: "r6").asJSON,
                                "len41": PurgeApproval.make(by: String(repeating: "a", count: 41), now: fixedNow, ref: "r7").asJSON,
                                "digit": PurgeApproval.make(by: "Anna 2", now: fixedNow, ref: "r8").asJSON,
                                "nbsp": PurgeApproval.make(by: "Anna\u{00A0}Bo", now: fixedNow, ref: "r9").asJSON]
        var h = PurgeFlow(); h.ask(b); _ = h.confirmed()
        out["flowNoKey"] = ["post": req(h.touchID(ok: true, board: b, port: 47322, key: nil, approval: PurgeApproval.make(by: nil))), "step": step(h.step)]
        let badB = TrashBoard(id: "b_../../x", name: "x", deletedAt: 0)
        var bad = PurgeFlow(); bad.ask(badB); _ = bad.confirmed()
        out["flowBadId"] = ["post": req(bad.touchID(ok: true, board: badB, port: 47322, key: key, approval: PurgeApproval.make(by: nil))), "step": step(bad.step)]
        // review B1: an answer counts only for the board its prompt named
        let other = TrashBoard(id: "b_aaaaaaaaaaaa", name: "Anden tavle", deletedAt: 2)
        var bind = PurgeFlow(); bind.ask(other); _ = bind.confirmed()                      // waiting for B's answer
        let yesForA = bind.touchID(ok: true, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil))              // a yes given to A's prompt
        let afterYesA = step(bind.step)
        let noForA = bind.touchID(ok: false, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil))              // a no given to A's prompt
        let afterNoA = step(bind.step)
        let noForB = bind.touchID(ok: false, board: other, port: 47322, key: key, approval: PurgeApproval.make(by: nil))          // B's own no
        out["binding"] = ["yesForA": req(yesForA), "afterYesA": afterYesA, "noForA": req(noForA), "afterNoA": afterNoA,
                          "noForB": req(noForB), "afterNoB": step(bind.step)]
        var bind2 = PurgeFlow(); bind2.ask(other); _ = bind2.confirmed()
        let yesForB = bind2.touchID(ok: true, board: other, port: 47322, key: key, approval: PurgeApproval.make(by: nil))          // B's own yes: B, and only B
        out["bindingYes"] = ["post": req(yesForB), "step": step(bind2.step)]
        // review M1: the connection to the board uses no proxy, and nothing on disk
        let cfg = purgeSessionConfiguration()
        out["session"] = ["proxyDictIsSet": cfg.connectionProxyDictionary != nil, "proxyDictCount": cfg.connectionProxyDictionary?.count ?? -1,
                          "ephemeral": cfg.urlCache == nil || cfg.urlCache?.diskCapacity == 0, "cookies": cfg.httpCookieStorage == nil ? "none" : "memory"]
        var busy = PurgeFlow(); busy.ask(b); _ = busy.confirmed(); busy.ask(TrashBoard(id: "b_aaaaaaaaaaaa", name: "other", deletedAt: 0))
        out["askWhileBusy"] = step(busy.step)
        var cancel = PurgeFlow(); cancel.ask(b); cancel.cancel()
        out["cancel"] = step(cancel.step)
        // ---- the POST's answers ----
        var answers: [String: Any] = [:]
        for (k, r) in [("200", NetResult.answer(200, d("{\"deleted\":\"\(name.replacingOccurrences(of: "\"", with: "\\\""))\"}"))),
                       ("400", .answer(400, d("{\"error\":\"To delete for ever, confirm with the board's exact name: \\\"x\\\"\"}"))),
                       ("400other", .answer(400, d("{\"error\":\"SQLITE_BUSY: database is locked\"}"))), ("400empty", .answer(400, d(""))),
                       ("500", .answer(500, d("{\"error\":\"ENOENT: could not remove boards/b_0123456789ab.sqlite\"}"))),
                       ("401", .answer(401, d("{\"error\":\"unauthorized\"}"))), ("502", .answer(502, d("{}"))),
                       ("403", .answer(403, d("{\"error\":\"deleting for ever is done in the Computer MCP panel, with Touch ID\"}"))),
                       ("404", .answer(404, d("{\"error\":\"No whiteboard\"}"))), ("409", .answer(409, d("{\"error\":\"not in the trash\"}"))), ("notReached", .notReached), ("lost", .lost)] as [(String, NetResult)] {
            var x = PurgeFlow(); x.ask(b); _ = x.confirmed(); _ = x.touchID(ok: true, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil)); x.answer(r)
            answers[k] = step(x.step)
        }
        out["purgeAnswers"] = answers
        // ---- review N1: an unclear answer is settled by the board's ID in the trash read again ----
        var settled: [String: Any] = [:]
        let twin = TrashBoard(id: "b_cccccccccccc", name: name, deletedAt: 9)          // ANOTHER board with the same name
        for (k, r, list) in [("500-idThere", NetResult.answer(500, d("{\"error\":\"EACCES\"}")), TrashView.boards([b, twin])),
                             ("500-idGone-twinThere", .answer(500, d("{\"error\":\"EACCES\"}")), .boards([twin])),
                             ("500-listFailed", .answer(500, d("{\"error\":\"EACCES\"}")), .message("Tavle-tjenesten svarer ikke.")),
                             ("lost-idGone", .lost, .boards([])), ("lost-idThere", .lost, .boards([b])),
                             ("400other-idGone", .answer(400, d("{\"error\":\"SQLITE_BUSY\"}")), .boards([]))] as [(String, NetResult, TrashView)] {
            var x = PurgeFlow(); x.ask(b); _ = x.confirmed(); _ = x.touchID(ok: true, board: b, port: 47322, key: key, approval: PurgeApproval.make(by: nil)); x.answer(r)
            let before = step(x.step), busyBefore = x.busy
            x.settle(.loading); let afterLoading = step(x.step)
            x.settle(list)
            settled[k] = ["before": before, "busyBefore": busyBefore, "afterLoading": afterLoading, "after": step(x.step)]
        }
        var notChecking = PurgeFlow(); notChecking.ask(b); notChecking.settle(.boards([]))   // settle only acts on .checking
        settled["notChecking"] = step(notChecking.step)
        out["settle"] = settled
        // ---- the list's answers ----
        let list = "{\"boards\":[{\"id\":\"b_000000000001\",\"name\":\"Ældst\",\"deletedAt\":100},{\"id\":\"b_000000000002\",\"name\":\"Nyest\",\"deletedAt\":300},{\"id\":\"bad id\",\"name\":\"x\",\"deletedAt\":200}]}"
        out["trashAnswers"] = ["200": trash(readTrash(.answer(200, d(list)))), "200empty": trash(readTrash(.answer(200, d("{\"boards\":[]}")))),
                               "200junk": trash(readTrash(.answer(200, d("<html>")))), "403": trash(readTrash(.answer(403, d("{}")))),
                               "404": trash(readTrash(.answer(404, d("{}")))), "401": trash(readTrash(.answer(401, d("{\"error\":\"unauthorized\"}")))), "notReached": trash(readTrash(.notReached)), "lost": trash(readTrash(.lost))]
        out["net"] = ["refused": "\(netFailure(URLError(.cannotConnectToHost)))", "timeout": "\(netFailure(URLError(.timedOut)))",
                      "lostConn": "\(netFailure(URLError(.networkConnectionLost)))", "nil": "\(netFailure(nil))"]
        out["words"] = ["confirm": purgeConfirmText(b), "touchID": purgeTouchIDReason(b), "noKey": purgeNoKeyText, "notRunning": purgeNotRunningText, "oldBoard": purgeOldBoardText]
        let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        FileHandle.standardOutput.write(data); print("")
    }
}
