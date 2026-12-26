import SwiftUI

/// The log monitor's findings (mcp-server/remote/monitor.js writes alerts.json). Read every 2 s;
/// «Kvittér alle» on «Fejl og advarsler» (IssuesView.swift) and «Kvittér» on a HIGH alert on «Nu» write alerts-ack.json, which the monitor and ChatGPT's security_alerts read.
struct AlertItem: Identifiable, Equatable { let id: String, severity: String, summary: String, at: Double, count: Int, acked: Bool }

final class Alerts: ObservableObject {
    static let shared: Alerts = {
        let a = Alerts()
        // F5: «Kvittér» in an alert row on «Nu» (ChatsQueue.swift) reaches this writer through IssuesLogic.swift's hook;
        // only the shared instance hangs it up, so extra Alerts() never take it over.
        alertAcknowledger = { id in a.acknowledge(id) }
        return a
    }()
    @Published var items: [AlertItem] = []

    func refresh() {
        let acked = ackedIds()
        guard let d = try? Data(contentsOf: Paths.file("alerts.json")),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              let list = o["alerts"] as? [[String: Any]] else { if !items.isEmpty { items = [] }; return }
        let new: [AlertItem] = list.compactMap { a in
            guard let id = a["id"] as? String else { return nil }
            return AlertItem(id: id, severity: a["severity"] as? String ?? "INFO", summary: a["summary"] as? String ?? "",
                             at: (a["lastAt"] as? Double) ?? (a["at"] as? Double) ?? 0, count: a["count"] as? Int ?? 1, acked: acked.contains(id))
        }
        if new != items { items = new }   // #234: no redraw when nothing changed
    }
    private func ackedIds() -> Set<String> {
        guard let d = try? Data(contentsOf: Paths.file("alerts-ack.json")),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [] }
        return Set(o["ids"] as? [String] ?? [])
    }
    init() {}
    /// Ack ids in file order (oldest first), without duplicates. Never goes through a Set: a Set has no order.
    private func ackedList() -> [String] {
        guard let d = try? Data(contentsOf: Paths.file("alerts-ack.json")),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [] }
        var seen = Set<String>()
        return (o["ids"] as? [String] ?? []).filter { seen.insert($0).inserted }
    }
    /// The ids in alerts.json right now (read fresh from the file).
    private func currentIds() -> Set<String> {
        guard let d = try? Data(contentsOf: Paths.file("alerts.json")),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              let list = o["alerts"] as? [[String: Any]] else { return [] }
        return Set(list.compactMap { $0["id"] as? String })
    }
    /// At most `limit`: every id in `keepAlways`, then the NEWEST (last in file order) of the rest. File order is kept.
    static func capped(_ all: [String], keepAlways: Set<String>, limit: Int = 500) -> [String] {
        if all.count <= limit { return all }
        let must = all.filter { keepAlways.contains($0) }
        let room = max(0, limit - must.count)
        let keepOthers = Set(all.filter { !keepAlways.contains($0) }.suffix(room))
        return all.filter { keepAlways.contains($0) || keepOthers.contains($0) }
    }
    func acknowledgeAll() { writeAck(adding: items.map(\.id)) }
    /// «Kvittér» on one alert: the same file, the same format and the same rights as acknowledgeAll - only that alert's id is added.
    func acknowledge(_ id: String) { writeAck(adding: [id]) }
    private func writeAck(adding new: [String]) {
        let old = ackedList()
        let oldSet = Set(old)
        var seen = Set<String>()
        let fresh = new.filter { !oldSet.contains($0) && seen.insert($0).inserted }
        let ids = Alerts.capped(old + fresh, keepAlways: currentIds().union(new))
        guard let d = try? JSONSerialization.data(withJSONObject: ["ids": ids]) else { return }
        try? d.write(to: Paths.file("alerts-ack.json"), options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: Paths.file("alerts-ack.json").path)
        refresh()
    }
}
