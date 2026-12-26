import Foundation

// Compiled by test/remote-panel-varsel.mjs together with the panel's own remote-panel/Sources/AttentionLogic.swift and Panel.swift
// (its status.json reader, with Control.swift and ApprovalLogic.swift that Panel.swift needs).
// argv: <status.json the real gateway wrote> <panel start ms> <a later panel start ms>. Prints ONE JSON object: the rows the panel
// reads, the notes it would post (title, body), the notes of a second check with the same rows (none), and the notes for a
// panel that started after these items (none - shown, not announced).
@main
struct VarselHarness {
    static func main() {
        let a = CommandLine.arguments
        let data = (try? Data(contentsOf: URL(fileURLWithPath: a[1]))) ?? Data()
        let d = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let rows = attentionRows(d["attention"])
        let since = Double(a[2]) ?? 0, later = Double(a[3]) ?? 0
        let first = attentionNotes(rows, seen: [], since: since)
        let second = attentionNotes(rows, seen: first.seen, since: since)
        let late = attentionNotes(rows, seen: [], since: later)
        // a long, multi-line line from a misbehaving gateway is still ONE line of at most 100 characters
        let long = attentionNotes([AttentionRow(key: "x", chat: "chat\nmed linjeskift", line: String(repeating: "lang tekst\n", count: 40), at: since)], seen: [], since: since)
        func notes(_ n: [AttentionNote]) -> [[String: String]] { n.map { ["key": $0.key, "title": $0.title, "body": $0.body] } }
        let out: [String: Any] = [
            "rows": rows.map { ["key": $0.key, "chat": $0.chat, "line": $0.line, "at": $0.at] as [String: Any] },
            "notes": notes(first.notes), "again": notes(second.notes), "late": notes(late.notes), "long": notes(long.notes),
            "lineMax": attentionLineMax,
        ]
        let j = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        FileHandle.standardOutput.write(j); print("")
    }
}
