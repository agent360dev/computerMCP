import Foundation

// Compiled by test/remote-panel-whiteboard.mjs together with the panel's own remote-panel/Sources/WhiteboardLogic.swift,
// NavigationLogic.swift and I18n.swift - nothing else, no window. Argument 1 is a JSON file with the cases:
// [{ "name": …, "running": true|false, "starter": "<starter.json as text>" | null }]. Prints ONE JSON object: for every case
// what the panel makes of it (the verdict, the headline, the reason, what «Tavle & TV» says, and whether «Nu» asks for «Start
// tavlen» - N3; 0.5.5: the Oversigt card is gone), in the language CMCP_LANGUAGE names.
@main
struct WhiteboardHarness {
    static func main() {
        guard CommandLine.arguments.count > 1, let data = FileManager.default.contents(atPath: CommandLine.arguments[1]),
              let cases = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            FileHandle.standardError.write("usage: harness <cases.json>\n".data(using: .utf8)!); exit(2)
        }
        var out: [[String: Any]] = []
        for c in cases {
            let running = c["running"] as? Bool ?? false
            let record = readStarterRecord((c["starter"] as? String)?.data(using: .utf8))
            let p = boardPresentation(running: running, record: record)
            var verdict = "installed", code = ""
            if case .notInstalled(let k, _) = boardInstall(running: running, record: record) { verdict = "not-installed"; code = k }
            out.append(["name": c["name"] as? String ?? "?", "verdict": verdict, "code": code, "recordRead": record != nil, "recordState": record?.state ?? "",
                        "notInstalled": p.notInstalled, "title": p.title, "reason": p.reason, "attention": p.attention, "showsBoardRows": p.showsBoardRows,
                        "stateText": p.notInstalled ? p.title : boardStateLine(running: running, boards: 2, onScreen: nil, displays: 0, editors: 0),
                        "needsStart": boardNeedsStart(running: running, record: record)])
        }
        let all: [String: Any] = ["danish": PanelLanguage.isDanish, "cases": out, "missing": panelMissingEnglish()]
        FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: all, options: [.sortedKeys])); print("")
    }
}
