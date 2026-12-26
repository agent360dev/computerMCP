import Foundation

// Compiled by test/remote-panel-godkend.mjs with the panel's own remote-panel/Sources/ApprovalLogic.swift and nothing else.
// Prints ONE JSON object: every approve button with its title, caption and the scopes its press sends.
@main
struct GodkendHarness {
    static func main() {
        let buttons = ApproveChoice.allCases.map { c -> [String: Any] in
            ["id": c.rawValue, "title": c.title, "caption": c.caption as Any? ?? NSNull(), "scopes": c.scopes, "touchID": c.touchIDWords]
        }
        let d = try! JSONSerialization.data(withJSONObject: ["buttons": buttons], options: [.sortedKeys])
        FileHandle.standardOutput.write(d); print("")
    }
}
