import Foundation

// Compiled by test/remote-panel-navigation.mjs together with the panel's own remote-panel/Sources/NavigationLogic.swift and I18n.swift,
// nothing else. Prints ONE JSON object: the pages with their sections, the old pages and where each went, the request count and the
// page a new request goes to, the sidebar's numbers, the window rule, and the presses each of the owner's actions takes from each page.
@main
struct NavHarness {
    static func main() {
        let pages = PanelPage.allCases.map { ["id": $0.rawValue, "title": $0.title, "icon": $0.icon, "sections": $0.sections, "merged": $0.merged] as [String: Any] }
        let now = 1_000_000.0
        let count: [String: Int] = [
            "none": openRequestCount(expiresAt: [], decided: [], nowMs: now),
            "oneOpen": openRequestCount(expiresAt: [now + 60_000], decided: [false], nowMs: now),
            "decided": openRequestCount(expiresAt: [now + 60_000], decided: [true], nowMs: now),
            "expired": openRequestCount(expiresAt: [now - 1], decided: [false], nowMs: now),
            "mixed": openRequestCount(expiresAt: [now + 1, now + 2, now - 5, now + 9], decided: [false, true, false, false], nowMs: now)]
        var goes: [String: String] = [:]
        for p in PanelPage.allCases {
            goes["\(p.rawValue)+1"] = pageForNewRequests(current: p, newRequests: 1).rawValue
            goes["\(p.rawValue)+0"] = pageForNewRequests(current: p, newRequests: 0).rawValue
        }
        func badges(_ c: PageCounts) -> [String: Int] { Dictionary(uniqueKeysWithValues: PanelPage.allCases.map { ($0.rawValue, sidebarBadge($0, c)) }) }
        var win: [String: [String: Bool]] = [:]
        for n in [0, 1] { for h in [false, true] { for g in [false, true] {
            let w = requestWindow(newRequests: n, held: h, grantInProgress: g); win["\(n)|\(h)|\(g)"] = ["show": w.show, "held": w.held]
        } } }
        // the click table: for every action, the presses from every page (nil = not placed), and where it stands
        var clicks: [String: [String: Any]] = [:]
        for a in PanelAction.allCases {
            var row: [String: Any] = [:]
            for p in PanelPage.allCases { row[p.rawValue] = pressesFrom(a, page: p).map { $0 as Any } ?? NSNull() }
            switch actionPlaces[a] {
            case .bar: row["place"] = "bar"
            case .page(let p, let n): row["place"] = "page:\(p.rawValue):\(n)"
            case .jumps(let p, let n): row["place"] = "jumps:\(p.rawValue):\(n)"
            case nil: row["place"] = "none"
            }
            clicks[a.rawValue] = row
        }
        let out: [String: Any] = [
            "formSections": formSections, "alwaysShown": alwaysShown, "pages": pages, "count": count, "goes": goes,
            "oldPages": oldPages.map { ["id": $0.id, "now": $0.now.rawValue] },
            "badgesBusy": badges(PageCounts(now: 6, issues: 7)), "badgesNone": badges(PageCounts()),
            "window": win, "clicks": clicks, "actions": PanelAction.allCases.map(\.rawValue),
        ]
        let d = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        FileHandle.standardOutput.write(d); print("")
    }
}
