import Foundation

// test/remote-panel-port.mjs P4: remote-panel/Sources/GatewayStartLogic.swift's decision, compiled alone with this file (no window,
// no Panel). Reads one JSON list of cases from argv[1] and prints one JSON list of answers (the step's raw value).
@main
struct PortHarness {
    static func main() {
        guard CommandLine.arguments.count > 1, let data = CommandLine.arguments[1].data(using: .utf8),
              let cases = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { print("[]"); return }
        let out: [String] = cases.map { c in
            gatewayStartStep(pid: Int32((c["pid"] as? NSNumber)?.intValue ?? 0), recordedStart: c["recordedStart"] as? String,
                             liveStart: c["liveStart"] as? String, ownChild: c["ownChild"] as? Bool ?? false, fresh: c["fresh"] as? Bool ?? false,
                             closing: c["closing"] as? Bool ?? false, waited: (c["waited"] as? NSNumber)?.doubleValue ?? 0).rawValue
        }
        let json = (try? JSONSerialization.data(withJSONObject: out)) ?? Data("[]".utf8)
        print(String(data: json, encoding: .utf8) ?? "[]")
    }
}
