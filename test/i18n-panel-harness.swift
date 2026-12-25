import Foundation

// test/i18n-panel.mjs (#1199 D1): the panel's own logic files and I18n.swift, no window. Prints one JSON line: a representative
// set of the panel's texts in the language the environment chose, the keys asked for without English, and the dictionary.
// `--probe`: only which language L() chose (CMCP_LANGUAGE, else the stand-in config below, else English).

@main
struct I18nHarness {
    static func main() {
        // the app's config.json reader is App.swift's; here a stand-in: FAKE_CONFIG_LANGUAGE plays config.json's `language`
        if let c = ProcessInfo.processInfo.environment["FAKE_CONFIG_LANGUAGE"] { PanelLanguage.configLanguage = { c.isEmpty ? nil : c } }
        if CommandLine.arguments.contains("--probe") {
            emit(["probe": L("Intet kører."), "danish": PanelLanguage.isDanish])
            return
        }
        var out: [String: Any] = [:]

        // the connection guide (ConnectGuideLogic.swift + ApprovalLogic.swift through L(da:))
        let quickOff = connectAddress(liveMcpUrl: nil, liveFresh: false, tunnel: TunnelConfig(mode: .quick))
        let cards = guideCards(address: "https://mac.example.org/mcp")
        out["guide"] = [
            "quickOffNote": quickOff.note,
            "measured": GuideStatus.measured.title, "notTried": GuideStatus.notTried.title,
            "chatgptStep0": cards[0].steps[0], "chatgptPrompt": cards[0].prompts[0].text, "claudeCodeLabel": cards[2].commands[0].label,
            "macLine": macApprovalLine(redirect: "chatgpt.com"),
            "hintLocal": requestHint(host: "localhost:5").text, "hintOther": requestHint(host: "claude.ai").text,
            "placeholder": addressPlaceholder, "quickSteps": liveSteps(tunnel: TunnelConfig(mode: .quick)).map(\.text),
            "namedCopy": namedSetupSteps(node: nil, cli: nil, configPath: "/c.json", port: nil)[3].copy?.text ?? "",
            "tokenCommand": tokenCommand(node: "/n", cli: "/c.js"),
        ]
        out["approveTitles"] = ApproveChoice.allCases.map(\.title) + ApproveChoice.allCases.compactMap(\.caption)
        out["approveShown"] = ApproveChoice.allCases.map { L(da: $0.title) }

        // the sidebar (NavigationLogic.swift) and «Nu» + the line above every page (NowLogic.swift, 0.5.5)
        out["pages"] = PanelPage.allCases.map(\.title)
        let cph = TimeZone(identifier: "Europe/Copenhagen")!, now: Int64 = 1_796_122_800_000   // 1/12-2026 12.00 in Copenhagen
        func q(_ s: String, _ rule: String, _ ok: Bool) -> [String: Any] { ["session": s, "chat": s, "registered": true, "state": "idle",
            "may": ["see": ["ok": true, "rule": "read", "why": "w"], "send": ["ok": ok, "rule": rule, "why": "w"], "wake": ["ok": ok, "rule": rule, "why": "w"]]] }
        let off = queueItems(fromOverview: ["chats": ["list": [q("a", "terminal-off", false), q("b", "terminal-off", false)]]])
        out["now"] = nowHeadingParts(chats: 2, taps: 3) + [
            terminalTopLine(on: [], withoutRow: 0, now: now, timeZone: cph) ?? "",
            terminalTopLine(on: [TerminalOnRow(kind: "ChatGPT", until: now + 4 * 3_600_000)], withoutRow: 0, now: now, timeZone: cph) ?? "",
            terminalWithoutRowLine(1) ?? "", topNoteLine(temporaryAddress: true, terminal: nil),
            queueBlockLine(off, queueCommonMay(off)) ?? "",
            boardStateLine(running: true, boards: 3, onScreen: "Plan", displays: 1, editors: 0), boardRestartTitle(running: false),
            clientLine(kind: "ChatGPT", scopes: ["read", "execute"], lastSeen: "14.02"), queueOutsideTitle(open: 2, waiting: 1),
        ]

        // «Chats og kø» (QueueLogic.swift)
        let t = QueueTask(delivery: 7, state: "blocked", since: 1, queued: 1, delivered: 2, started: 3, completed: 0, blocked: 4)
        out["steps"] = queueSteps(t).map(\.name)
        out["waited"] = [10_000.0, 12 * 60_000, 125 * 60_000, 3 * 1440 * 60_000].map { queueWaited(sinceMs: 1, nowMs: 1 + $0) }
        let rows: [[String: Any]] = [
            ["session": "a", "chat": "A", "registered": true, "state": "needs", "may": ["see": ["ok": false, "rule": "r1", "why": "w"]]],
            ["session": "b", "chat": "B", "registered": true, "state": "working", "may": ["see": ["ok": false, "rule": "r1", "why": "w"]]],
            ["session": "c", "chat": "C", "registered": true, "state": "unknown", "may": ["see": ["ok": false, "rule": "r1", "why": "w"]]],
        ]
        let items = queueItems(fromOverview: ["chats": ["list": rows]])
        out["summary"] = queueGroups(items).summary
        out["mayNames"] = items.first?.may.map(\.name) ?? []
        out["commonLabel"] = queueCommonLabel(items, queueCommonMay(items)) ?? ""

        // the trash (PurgeLogic.swift)
        let b = TrashBoard(id: "b_000000000001", name: "Plan", deletedAt: 0)
        out["purge"] = [
            "confirm": purgeConfirmText(b), "touchID": purgeTouchIDReason(b), "noKey": purgeNoKeyText,
            "gone409": { if case .failed(let s) = readPurge(.answer(409, Data()), board: b) { return s }; return "?" }(),
            "unclear500": { if case .checking(_, let s, _) = readPurge(.answer(500, Data(#"{"error":"boom"}"#.utf8)), board: b) { return s }; return "?" }(),
            "empty": PurgeLogView.empty.message ?? "",
        ]

        // «Tilladelser» (PermissionLogic.swift)
        out["perm"] = [
            "note": permView(id: "screenRecording", state: "off", local: true, asked: false).note,
            "refusal": fixRefusal(bundleID: "x.y", bundlePath: "/A.app", ownDR: nil, buildPath: nil, buildDR: nil) ?? "",
            "placement": placementNote(bundlePath: "/Users/x/A.app") ?? "",
            "settings": settingsNames["accessibility"] ?? "",
        ]

        // 0.5.5 question 5: the terminal's periods and end, and Touch ID's words (TerminalLogic.swift, ApprovalLogic.swift)
        out["touch"] = [terminalChoices[1].title, terminalOnText(until: now + 4 * 3_600_000, now: now, timeZone: cph),
                        terminalAskReason(hours: 2, platform: "ChatGPT (abcdefgh)"), keepAskReason(platform: "ChatGPT (abcdefgh)", days: 30),
                        ApproveChoice.withExecute.touchIDWords]

        // the push gate (SkubportLogic.swift)
        out["pushNotice"] = pushNotice

        out["missing"] = panelMissingEnglish()
        out["dictionary"] = panelEnglish
        emit(out)
    }

    static func emit(_ o: [String: Any]) {
        let d = try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])
        FileHandle.standardOutput.write(d + Data("\n".utf8))
    }
}
