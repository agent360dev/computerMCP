import Foundation

// Compiled by test/remote-panel-koe.mjs together with the panel's own remote-panel/Sources/QueueLogic.swift, NowLogic.swift (the sidebar's
// number and «Venter på dig»'s own line - review 2/12) with the TerminalLogic.swift it reads, and I18n.swift - nothing else.
// A part inside `#if HAS_…` measures a function a later change added: the test defines the flag only when the sources it was given
// have that function, so against an older tree the part is left out and its checks are a DUMP - not a compile error.
// argv: <the JSON `cli.js overview --json` printed> <[[sinceMs, nowMs], …] for queueWaited>. The JSON is read with the panel's own
// reader (queueItems), exactly as OverviewStore does. Prints ONE JSON object: the four groups as session ids in the page's order,
// the summary line and the badge, which groups start open, each row's one line and action, each delivery's steps, the waited words.
@main
struct KoeHarness {
    static func main() {
        let a = CommandLine.arguments
        let d = (try? JSONSerialization.jsonObject(with: (try? Data(contentsOf: URL(fileURLWithPath: a[1]))) ?? Data())) as? [String: Any] ?? [:]
        let pairs = (try? JSONSerialization.jsonObject(with: Data(a[2].utf8))) as? [[Double]] ?? []
        let items = queueItems(fromOverview: d)
        let g = queueGroups(items)
        // question 1 (the owner 1/12: UKENDT in «Arbejder»): the constant's other outcome, measured too (a fourth group, as before)
        let turned = queueGroups(items, unknownInRunning: !unknownStandsInRunning)
        let common = queueCommonMay(items)
        var rows: [String: Any] = [:], steps: [String: Any] = [:]
        for c in items {
            rows[c.id] = ["chat": c.chat, "state": c.state, "stateLabel": c.stateLabel, "line": c.line, "action": c.action, "next": c.next, "owner": c.owner,
                          "approval": c.approval ?? "", "pending": c.pending, "since": c.since, "group": queueGroup(c).rawValue,
                          "showsMay": queueShowsMay(c, common), "outsideWaits": c.outsideWaits]
            if let t = c.task { steps[c.id] = queueSteps(t).map { ["name": $0.name, "at": $0.at, "reached": $0.reached, "blocked": $0.blocked] as [String: Any] } }
        }
        var out: [String: Any] = [
            "groups": Dictionary(uniqueKeysWithValues: QueueGroup.allCases.map { ($0.rawValue, g.items($0).map(\.id)) }),
            "summary": g.summary, "badge": g.badge,
            "open": Dictionary(uniqueKeysWithValues: QueueGroup.allCases.map { ($0.rawValue, queueStartsOpen($0)) }),
            "rows": rows, "steps": steps,
            "next": g.next?.id ?? NSNull(), "outsideWaiting": g.outsideWaiting.map(\.id), "constant": unknownStandsInRunning,
            "turned": ["running": turned.running.map(\.id), "unknown": turned.unknown.map(\.id), "unknownInRunning": turned.unknownInRunning] as [String: Any],
            "unknownInRunning": g.unknownInRunning,
            "common": common.map { m -> Any in m.map { ["name": $0.name, "ok": $0.ok.map { $0 as Any } ?? NSNull(), "rule": $0.rule] as [String: Any] } ?? NSNull() },
            "commonRefuses": queueCommonRefuses(common),
            "commonLabel": queueCommonLabel(items, common) ?? NSNull(), "commonWhy": queueCommonWhy(common), "summaryLine": g.summary,
            "waited": pairs.map { queueWaited(sinceMs: $0[0], nowMs: $0[1]) },
            "oneLine": queueOneLine(String(repeating: "lang\nlinje ", count: 40)),
            // review 2/12 (fund 1): what waits for the owner as the sidebar counts it (NowLogic.swift nowBadge), here without presses
            "sidebar": nowBadge(taps: 0, waitingChats: g.waiting.count, outsideWaiting: g.outsideWaiting.count),
        ]
        #if HAS_SUMMARY_TAPS
        out["summaryTaps3"] = g.summary(taps: 3)
        out["sidebarTaps3"] = nowBadge(taps: 3, waitingChats: g.waiting.count, outsideWaiting: g.outsideWaiting.count)
        out["waitingForOwner"] = g.waitingForOwner
        #endif
        #if HAS_RUNNING_NUMBERS
        // review 2/12 (fund 7): the number in front of each row in «Arbejder», in the rows' order (null = no number)
        out["runningNumbers"] = zip(g.running, queueRunningNumbers(g.running)).map { [$0.id, $1.map { $0 as Any } ?? NSNull()] as [Any] }
        #endif
        #if HAS_NOW_EMPTY
        // «Venter på dig» with no press: its own line when it has no row (nil = it has rows)
        out["emptyLine"] = nowEmptyLine(rows: g.waiting.count, outsideOpen: g.outside.count, outsideWaiting: g.outsideWaiting.count, loaded: true, failed: false, error: nil) ?? NSNull()
        #endif
        FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])); print("")
    }
}
