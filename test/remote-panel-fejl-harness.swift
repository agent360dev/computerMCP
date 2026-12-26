import Foundation

// Compiled by test/remote-panel-fejl.mjs together with the panel's own remote-panel/Sources/IssuesLogic.swift and nothing else.
// argv: <fixture.json> = { nowMs, alerts:[{id,severity,summary,at,count,acked}], checks:[diagnose.js checks] | null,
// errors:[{id,at,title,detail}] }. The checks are read the way DiagStore reads `cli.js diagnose --json` (id, level, title, detail,
// fix). Prints ONE JSON object: the page's four parts as row ids, the badge and the open alerts.
@main
struct FejlHarness {
    static func main() {
        let d = (try? JSONSerialization.jsonObject(with: (try? Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) ?? Data())) as? [String: Any] ?? [:]
        func s(_ v: Any?) -> String { v as? String ?? "" }
        func n(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? 0 }
        let alerts = (d["alerts"] as? [[String: Any]] ?? []).map { IssueAlert(id: s($0["id"]), severity: s($0["severity"]), summary: s($0["summary"]), at: n($0["at"]), count: Int(n($0["count"])), acked: $0["acked"] as? Bool ?? false) }
        let checks: [IssueCheck]? = (d["checks"] as? [[String: Any]]).map { $0.enumerated().map { IssueCheck(n: $0.offset, check: s($0.element["id"]), level: $0.element["level"] as? String ?? "warn",
                                                                                                             title: s($0.element["title"]), detail: s($0.element["detail"]), fix: s($0.element["fix"])) } }
        let errors = (d["errors"] as? [[String: Any]] ?? []).map { IssueError(id: s($0["id"]), at: n($0["at"]), title: s($0["title"]), detail: s($0["detail"])) }
        let p = issuesPage(alerts: alerts, checks: checks, errors: errors, nowMs: n(d["nowMs"]))
        let out: [String: Any] = ["action": p.action.map(\.id), "diagnosis": p.diagnosis.map(\.id), "older": p.older.map(\.id), "acked": p.acked.map(\.id),
                                  "badge": p.badge, "openAlerts": p.openAlerts, "loaded": p.diagnosisLoaded, "standingMs": issueStandingMs,
                                  // 0.5.5 F76 + N1: the checks that are not ok and those that are (each in one), the HIGH alerts «Nu» shows
                                  "notOk": p.diagnosisNotOk.map(\.id), "ok": p.diagnosisOk.map(\.id), "high": p.highAlerts.map(\.id)]
        FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])); print("")
    }
}
