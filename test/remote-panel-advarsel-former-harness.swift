import Foundation

// Compiled by test/remote-panel-advarsel-former.mjs with the panel's own NowLogic.swift (+ the files it needs) and I18n.swift - no
// window. Reads a JSON array of alert summaries (argument 1) and prints ONE JSON object: what alertSummaryText shows for each, in
// the language the environment chose (CMCP_LANGUAGE), and the keys asked for in English that have no English.
@main
struct AdvarselFormerHarness {
    static func main() {
        guard CommandLine.arguments.count > 1,
              let data = try? Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])),
              let ins = (try? JSONSerialization.jsonObject(with: data)) as? [String] else { print("{}"); exit(3) }
        let out: [String: Any] = ["shown": ins.map { alertSummaryText($0) }, "missing": panelMissingEnglish()]
        print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), encoding: .utf8)!)
    }
}
