import Foundation

// Compiled by test/remote-panel-forbind-guide.mjs together with the panel's own remote-panel/Sources/ConnectGuideLogic.swift and
// ApprovalLogic.swift, nothing else. Prints ONE JSON object. Arguments: <config.json path> <the gateway's live mcpUrl> - the test
// writes the config a real gateway starts with and passes the address that gateway published - then <a status.json to parse>
// <a stand-in node> <a stand-in cli.js> (review 20/11 fund 1 and 4).
@main
struct GuideHarness {
    static func main() {
        let a = CommandLine.arguments
        let cfgPath = a.count > 1 ? a[1] : "", live = a.count > 2 ? a[2] : ""
        let statusPath = a.count > 3 ? a[3] : "", stubNode = a.count > 4 ? a[4] : "node", stubCli = a.count > 5 ? a[5] : "cli.js"
        // review fund 1: the panel's own call (Panel.swift:104-105) on a file - PARSED or why not
        func parse(_ path: String) -> String {
            guard let data = FileManager.default.contents(atPath: path) else { return "NO FILE" }
            if (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) != nil { return "PARSED" }
            do { _ = try JSONSerialization.jsonObject(with: data); return "NOT AN OBJECT" } catch { return "REFUSED \(error.localizedDescription)" }
        }
        func addr(_ x: ConnectAddress) -> [String: Any] { ["url": x.url ?? NSNull(), "source": x.source.rawValue, "note": x.note] }
        func cfg(_ s: String) -> TunnelConfig { parseTunnelConfig(s.data(using: .utf8)) }
        func card(_ c: GuideCard) -> [String: Any] {
            ["id": c.id, "title": c.title, "icon": c.icon,
             "surfaces": c.surfaces.map { ["name": $0.name, "status": $0.status.rawValue, "title": $0.status.title, "detail": $0.detail] },
             "steps": c.steps, "commands": c.commands.map { ["label": $0.label, "text": $0.text] },
             "redirectShown": c.redirectShown ?? NSNull(), "prompts": c.prompts.map { ["label": $0.label, "text": $0.text] },
             "mac": macApprovalLine(redirect: c.redirectShown)]
        }
        let fileCfg = parseTunnelConfig(FileManager.default.contents(atPath: cfgPath))
        let out: [String: Any] = [
            "fromGateway": ["config": ["mode": fileCfg.mode.rawValue, "publicUrl": (fileCfg.publicUrl as Any?) ?? NSNull()] as [String: Any],
                            "notLive": addr(connectAddress(liveMcpUrl: nil, liveFresh: false, tunnel: fileCfg)),
                            "live": addr(connectAddress(liveMcpUrl: live, liveFresh: true, tunnel: fileCfg)),
                            "mcpAddress": (fileCfg.publicUrl.map { mcpAddress(publicUrl: $0) } as Any?) ?? NSNull()] as [String: Any],
            "addresses": [
                "namedOff": addr(connectAddress(liveMcpUrl: nil, liveFresh: false, tunnel: cfg(#"{"tunnel":{"mode":"named","publicUrl":"https://mac.example.dk//"}}"#))),
                "namedStale": addr(connectAddress(liveMcpUrl: "https://old.example/mcp", liveFresh: false, tunnel: cfg(#"{"tunnel":{"mode":"named","publicUrl":"https://mac.example.dk"}}"#))),
                "namedLive": addr(connectAddress(liveMcpUrl: "https://mac.example.dk/mcp", liveFresh: true, tunnel: cfg(#"{"tunnel":{"mode":"named","publicUrl":"https://mac.example.dk"}}"#))),
                "namedNoUrl": addr(connectAddress(liveMcpUrl: nil, liveFresh: false, tunnel: cfg(#"{"tunnel":{"mode":"named"}}"#))),
                "quickOff": addr(connectAddress(liveMcpUrl: nil, liveFresh: false, tunnel: cfg(#"{"tunnel":{"mode":"quick"}}"#))),
                "quickLive": addr(connectAddress(liveMcpUrl: "https://abc-def.trycloudflare.com/mcp", liveFresh: true, tunnel: cfg(#"{"tunnel":{"mode":"quick"}}"#))),
                "noFile": addr(connectAddress(liveMcpUrl: nil, liveFresh: false, tunnel: parseTunnelConfig(nil))),
                "oddMode": addr(connectAddress(liveMcpUrl: nil, liveFresh: false, tunnel: cfg(#"{"tunnel":{"mode":"whatever","publicUrl":"https://x.example"}}"#))),
                "noneOff": addr(connectAddress(liveMcpUrl: nil, liveFresh: false, tunnel: cfg(#"{"tunnel":{"mode":"none"}}"#))),
                "noneLive": addr(connectAddress(liveMcpUrl: "http://127.0.0.1:47321/mcp", liveFresh: true, tunnel: cfg(#"{"tunnel":{"mode":"none"}}"#))),
            ],
            "cardsWith": guideCards(address: "https://mac.example.dk/mcp").map(card),
            "cardsWithout": guideCards(address: nil).map(card),
            "browserWith": card(browserMCPCard(address: "https://mac.example.dk/mcp")),
            "browserWithout": card(browserMCPCard(address: nil)),
            "placeholder": addressPlaceholder, "touchIDIsYours": touchIDIsYours,
            "approveTitles": ApproveChoice.allCases.map(\.title),
            "allowedCallbackHosts": allowedCallbackHosts, "callbackHostsText": callbackHostsText(),
            "live": ["named": liveSteps(tunnel: cfg(#"{"tunnel":{"mode":"named","publicUrl":"https://mac.example.dk"}}"#)).map(\.text),
                     "quick": liveSteps(tunnel: TunnelConfig()).map(\.text), "none": liveSteps(tunnel: cfg(#"{"tunnel":{"mode":"none"}}"#)).map(\.text)],
            "namedSetup": namedSetupSteps(node: "/opt/homebrew/bin/node", cli: "/Users/x/it's here/mcp-server/remote/cli.js", configPath: "/Users/x/.local/state/computer-mcp/remote/config.json", port: 47999)
                .map { ["text": $0.text, "copy": ($0.copy?.text as Any?) ?? NSNull()] as [String: Any] },
            "namedSetupNoPort": namedSetupSteps(node: nil, cli: nil, configPath: "/c.json", port: nil).map(\.text),
            "tokenCommand": tokenCommand(node: stubNode, cli: stubCli),
            "ports": ["live": gatewayPort(livePort: 51234, liveFresh: true, configPort: 47999) ?? -1, "stale": gatewayPort(livePort: 51234, liveFresh: false, configPort: 47999) ?? -1,
                      "none": gatewayPort(livePort: nil, liveFresh: false, configPort: nil) ?? -1, "zero": gatewayPort(livePort: 0, liveFresh: true, configPort: nil) ?? -1,
                      "cfgPort": cfg(#"{"port":47888,"tunnel":{"mode":"named"}}"#).port ?? -1, "cfgZero": cfg(#"{"port":0}"#).port ?? -1, "cfgNoTunnel": cfg(#"{"port":47777}"#).port ?? -1],
            "quoted": shQuote("https://a.example/mcp'; echo PWNED; '"),
            "hints": Dictionary(uniqueKeysWithValues: ["localhost:55736", "127.0.0.1:1", "LOCALHOST:9", "chatgpt.com", "claude.ai", "localhost.evil.com:1", "127.0.0.2:4"].map { ($0, ["text": requestHint(host: $0).text, "warn": requestHint(host: $0).warn] as [String: Any]) }),
            "nameNotProven": nameNotProven,
            "statusParse": statusPath.isEmpty ? "" : parse(statusPath),
        ]
        let d = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        FileHandle.standardOutput.write(d); print("")
    }
}
