import Foundation

// Compiled by test/remote-panel-conn.mjs together with the panel's own remote-panel/Sources/ConnLogic.swift and I18n.swift, nothing
// else. argv[1] is a JSON list of cases written in the test; each is run through the panel's own chain - the two time rules
// (gatewayRanLong, gatewayMayBeAlive) from the raw ages, then panelConn - and the word comes back. Prints ONE JSON object: the words,
// the time rules on their edges, and the line under SVARER IKKE (in the language CMCP_LANGUAGE names).
@main
struct ConnHarness {
    static func main() {
        let now = 1_800_000_000_000.0
        let cases = (try! JSONSerialization.jsonObject(with: Data(CommandLine.arguments[1].utf8))) as! [[String: Any]]
        func word(_ c: PanelConn) -> String {
            switch c { case .online: return "online"; case .offline: return "offline"; case .starting: return "starting"; case .notResponding: return "notResponding" }
        }
        let words: [String] = cases.map { c in
            // startedAgo: ms since the gateway started (absent = status.json had no startedAt); silent: ms since its last heartbeat
            let startedAt = (c["startedAgo"] as? Double).map { now - $0 } ?? 0
            let heartbeatAt = now - (c["silent"] as? Double ?? 0)
            let ranLong = gatewayRanLong(startedAt: startedAt, now: now)
            let alive = gatewayMayBeAlive(pidAlive: c["pidAlive"] as? Bool ?? false, heartbeatAt: heartbeatAt, now: now)
            return word(panelConn(fresh: c["fresh"] as? Bool ?? false, online: c["online"] as? Bool ?? false, tunnelState: c["tunnel"] as? String,
                                  childRunning: c["child"] as? Bool ?? false, alive: alive, ranLong: ranLong, closing: c["closing"] as? Bool ?? false))
        }
        // the edges of the two time rules
        let edges: [String: Bool] = [
            "ran90000": gatewayRanLong(startedAt: now - 90_000, now: now), "ran90001": gatewayRanLong(startedAt: now - 90_001, now: now),
            "ranNever": gatewayRanLong(startedAt: 0, now: now), "ranFuture": gatewayRanLong(startedAt: now + 5_000, now: now),
            "alive599": gatewayMayBeAlive(pidAlive: true, heartbeatAt: now - 599_999, now: now), "alive600": gatewayMayBeAlive(pidAlive: true, heartbeatAt: now - 600_000, now: now),
            "aliveDeadPid": gatewayMayBeAlive(pidAlive: false, heartbeatAt: now - 1_000, now: now),
        ]
        // the line: 10.04 UTC the same day, never answered, the day before
        let utc = TimeZone(identifier: "UTC")!
        let at = now - 1_000 * 60 * 25                       // 25 minutes before «now»
        let lines: [String: String] = [
            "sameDay": notRespondingLine(lastAnswerAt: at, now: Int64(now), timeZone: utc),
            "never": notRespondingLine(lastAnswerAt: 0, now: Int64(now), timeZone: utc),
            "dayBefore": notRespondingLine(lastAnswerAt: now - 86_400_000, now: Int64(now), timeZone: utc),
            "label": L("SVARER IKKE"),
        ]
        let out: [String: Any] = ["now": now, "words": words, "edges": edges, "lines": lines,
                                  "sameDayAt": Date(timeIntervalSince1970: at / 1000).timeIntervalSince1970,
                                  "missing": panelMissingEnglish()]
        let d = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        FileHandle.standardOutput.write(d); print("")
    }
}
