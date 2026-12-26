import Foundation

// Compiled by test/remote-panel-nu.mjs with the panel's own NowLogic.swift, QueueLogic.swift, IssuesLogic.swift, WhiteboardLogic.swift,
// TerminalLogic.swift, PermissionLogic.swift (+ ProcessRun.swift, CodeIdentity.swift) and I18n.swift - no window. Prints ONE JSON
// object: what «Nu» and the line above every page are made of, for a set of states written in the test.
// A part inside `#if HAS_…` measures a function a later change added: the test defines the flag only when the sources it was given
// have that function, so against an older tree the part is left out and its checks are a DUMP - not a compile error.
@main
struct NuHarness {
    static func main() {
        var out: [String: Any] = [:]
        // ---- «Venter på dig»: the presses (question 3, N1, N2, N3)
        let taps = nowTaps(connect: ["r_1", "r_2"], push: ["p_1"], highAlerts: ["al_1"], permissionsMissing: ["screenRecording"], boardStopped: true)
        out["taps"] = taps.map(\.id)
        out["tapsNone"] = nowTaps(connect: [], push: [], highAlerts: [], permissionsMissing: [], boardStopped: false).map(\.id)
        out["badge"] = nowBadge(taps: 5, waitingChats: 2, outsideWaiting: 1)
        out["heading"] = [nowHeadingParts(chats: 2, taps: 3), nowHeadingParts(chats: 1, taps: 0), nowHeadingParts(chats: 0, taps: 1), nowHeadingParts(chats: 0, taps: 0)]

        // ---- N1: HIGH alerts not acknowledged (from the same page «Fejl og advarsler» draws), F76 the diagnosis split
        let alerts = [IssueAlert(id: "al_h", severity: "HIGH", summary: "h", at: 1, count: 1, acked: false),
                      IssueAlert(id: "al_ha", severity: "HIGH", summary: "ha", at: 1, count: 1, acked: true),
                      IssueAlert(id: "al_m", severity: "MEDIUM", summary: "m", at: 1, count: 1, acked: false)]
        let checks = [IssueCheck(n: 0, check: "gateway", level: "ok", title: "g", detail: "", fix: ""), IssueCheck(n: 1, check: "tunnel", level: "warn", title: "t", detail: "", fix: ""),
                      IssueCheck(n: 2, check: "alerts", level: "error", title: "a", detail: "", fix: ""), IssueCheck(n: 3, check: "error", level: "error", title: "e", detail: "", fix: ""),
                      IssueCheck(n: 4, check: "permissions", level: "ok", title: "p", detail: "", fix: "")]
        let page = issuesPage(alerts: alerts, checks: checks, errors: [], nowMs: 1_000_000)
        out["high"] = page.highAlerts.map(\.id)
        out["diagnosis"] = ["notOk": page.diagnosisNotOk.map(\.id), "ok": page.diagnosisOk.map(\.id), "all": page.diagnosis.map(\.id), "action": page.action.map(\.id), "badge": page.badge] as [String: Any]

        // ---- N2: a missing permission keeps its own button (PermissionLogic.permView - the same rule «Mere» uses)
        out["perm"] = [
            "axOff": permView(id: "accessibility", state: "off", local: false, asked: false).buttons.map(\.rawValue),
            "axOld": permView(id: "accessibility", state: "old-build", local: false, asked: false).buttons.map(\.rawValue),
            "screenRestart": permView(id: "screenRecording", state: "off", local: true, asked: false).buttons.map(\.rawValue),
            "on": permView(id: "accessibility", state: "on", local: true, asked: false).buttons.map(\.rawValue),
            "axOffOk": permView(id: "accessibility", state: "off", local: false, asked: false).ok.map { $0 as Any } ?? NSNull(),
        ] as [String: Any]

        // ---- N3 + F65-F68: the board
        let notInstalled = StarterRecord(state: "not-installed", code: "no-release", reason: "")
        out["board"] = [
            "stoppedInstalled": boardNeedsStart(running: false, record: nil), "running": boardNeedsStart(running: true, record: nil),
            "notInstalled": boardNeedsStart(running: false, record: notInstalled),
            "line": boardStateLine(running: true, boards: 3, onScreen: "Plan", displays: 1, editors: 0),
            "lineBoth": boardStateLine(running: true, boards: 1, onScreen: nil, displays: 2, editors: 1),
            "lineNone": boardStateLine(running: true, boards: 0, onScreen: "", displays: 0, editors: 0),
            "lineStopped": boardStateLine(running: false, boards: 3, onScreen: "Plan", displays: 1, editors: 1),
            "word": [boardStateWord(running: true), boardStateWord(running: false)],
            "button": [boardRestartTitle(running: true), boardRestartTitle(running: false)],
        ] as [String: Any]

        // ---- F14, F15, F7: the line above every page (fixed time zone; «now» 1/12-2026 12.00 in Copenhagen)
        let cph = TimeZone(identifier: "Europe/Copenhagen")!
        let now: Int64 = 1_796_122_800_000   // 2026-12-01 12:00 CET
        out["terminal"] = [
            "none": terminalTopLine(on: [], withoutRow: 0, now: now, timeZone: cph) ?? NSNull(),
            "today": terminalTopLine(on: [TerminalOnRow(kind: "ChatGPT", until: now + 4 * 3_600_000)], withoutRow: 0, now: now, timeZone: cph) ?? NSNull(),
            "later": terminalTopLine(on: [TerminalOnRow(kind: "ChatGPT", until: now + 2 * 86_400_000 - 2 * 3_600_000), TerminalOnRow(kind: "Claude", until: terminalUntilOff)], withoutRow: 0, now: now, timeZone: cph) ?? NSNull(),
            "onlyWithoutRow": terminalTopLine(on: [], withoutRow: 1, now: now, timeZone: cph) ?? NSNull(),
            "withoutRow": [terminalWithoutRowLine(0) ?? NSNull(), terminalWithoutRowLine(1) ?? NSNull(), terminalWithoutRowLine(2) ?? NSNull()] as [Any],
            "notes": [topNoteLine(temporaryAddress: true, terminal: "Terminal: fra for alle"), topNoteLine(temporaryAddress: false, terminal: "T"), topNoteLine(temporaryAddress: false, terminal: nil)],
        ] as [String: Any]

        // ---- F53/F54 and F60: ChatGPT in words
        func row(_ s: String, _ see: (Bool?, String, String), _ send: (Bool?, String, String), _ wake: (Bool?, String, String), registered: Bool = true) -> [String: Any] {
            func m(_ x: (Bool?, String, String)) -> [String: Any] { ["ok": x.0.map { $0 as Any } ?? NSNull(), "rule": x.1, "why": x.2] }
            return ["session": s, "chat": "c-\(s)", "registered": registered, "state": "idle", "may": ["see": m(see), "send": m(send), "wake": m(wake)]]
        }
        let ok = (Bool?.some(true), "read", "ok"), tOff = (Bool?.some(false), "terminal-off", "Terminal-adgang er slået fra i panelet - en instruktion til en agent er at køre kode.")
        let rOff = (Bool?.some(false), "remote-off", "Remote er ikke tændt: gatewayen kører ikke.")
        let codexOpen = (Bool?.some(false), "codex-open", "Codex-chatten er åben i et vindue (pid 42) - instruktionen afvises.")
        func block(_ rows: [[String: Any]]) -> Any { let items = queueItems(fromOverview: ["chats": ["list": rows]]); return queueBlockLine(items, queueCommonMay(items)) ?? NSNull() }
        func rowLines(_ rows: [[String: Any]]) -> [String: Any] {
            let items = queueItems(fromOverview: ["chats": ["list": rows]]), common = queueCommonMay(items)
            return Dictionary(uniqueKeysWithValues: items.map { ($0.id, queueRowMayLine($0, common).map { $0 as Any } ?? NSNull()) })
        }
        let terminalOff = [row("a", ok, tOff, tOff), row("b", ok, tOff, tOff), row("c", ok, tOff, tOff)]
        let mostOff = [row("a", ok, tOff, tOff), row("b", ok, tOff, tOff), row("c", ok, (true, "send", "ok"), (true, "busy", "ok"))]
        let remoteOff = [row("a", rOff, rOff, rOff), row("b", rOff, rOff, rOff)]
        let allOk = [row("a", ok, (true, "send", "ok"), (true, "busy", "ok")), row("b", ok, (true, "send", "ok"), (true, "busy", "ok"))]
        let codex = [row("a", ok, (true, "send", "ok"), (true, "busy", "ok")), row("b", ok, (true, "send", "ok"), (true, "busy", "ok")), row("x", ok, codexOpen, codexOpen)]
        out["block"] = ["terminalOff": block(terminalOff), "mostOff": block(mostOff), "remoteOff": block(remoteOff), "allOk": block(allOk), "codex": block(codex)]
        out["rowLines"] = ["codex": rowLines(codex), "terminalOff": rowLines(terminalOff), "mostOff": rowLines(mostOff)]
        // review 2/12 (fund 4): the gateway's OWN answers while Remote is not on, one per reason it has - written by the test from
        // remote/state.js remoteState() and remote/panel-overview.js chatPermissions() into the file named as the first argument
        if let path = CommandLine.arguments.dropFirst().first, let data = FileManager.default.contents(atPath: path),
           let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
            out["gatewayOff"] = list.map { e -> [String: Any] in
                let may = e["may"] as? [String: Any] ?? [:]
                let rows: [[String: Any]] = ["a", "b"].map { ["session": $0, "chat": "c-\($0)", "registered": true, "state": "idle", "may": may] }
                return ["hold": e["hold"] ?? NSNull(), "line": block(rows)]
            }
        }

        // ---- F30, F19: connections in words
        out["client"] = [clientLine(kind: "ChatGPT", scopes: ["read", "execute"], lastSeen: "14.02"), clientLine(kind: "Claude", scopes: ["read"], lastSeen: nil)]
        out["request"] = [requestScopesWords(["read", "execute"]), requestScopesWords(["read"]), requestScopesWords([])]

        // ---- N4, question 2, F59, question 1: the queue's new parts
        let q: [[String: Any]] = [
            ["session": "w1", "chat": "first", "registered": true, "state": "needs", "queue": ["owner": "owner", "line": "spørgsmål", "action": "svar chatten"]],
            ["session": "w2", "chat": "second", "registered": true, "state": "blocked", "queue": ["owner": "owner", "task": ["delivery": 7, "state": "blocked", "at": ["queued": 1, "blocked": 2]]]],
            ["session": "r1", "chat": "run", "registered": true, "state": "working", "queue": ["owner": "chatten", "task": ["delivery": 8, "state": "started", "at": ["queued": 1, "delivered": 2, "started": 3]]]],
            ["session": "u1", "chat": "unknown", "registered": true, "state": "unknown", "queue": ["owner": "-", "line": "processen siger «arbejder», samtalen skrevet nu"]],
            ["session": "i1", "chat": "idle", "registered": true, "state": "idle", "queue": ["owner": "-"]],
            ["session": "o1", "chat": "outside-waits", "registered": false, "stateLabel": "IKKE REGISTRERET",
             "outside": ["state": "needs", "label": "KRÆVER DIG", "waits": true, "line": "chatten venter på dig i sit vindue: en tilladelse eller et svar · ikke registreret i broen", "since": 5, "owner": "owner", "action": "svar i chatten"]],
            ["session": "o2", "chat": "outside-idle", "registered": false, "stateLabel": "IKKE REGISTRERET", "outside": ["state": "idle", "label": "INAKTIV", "waits": false, "line": "", "owner": "-"]],
        ]
        let items = queueItems(fromOverview: ["chats": ["list": q]])
        let g = queueGroups(items), gu = queueGroups(items, unknownInRunning: true), gf = queueGroups(items, unknownInRunning: false)
        out["queue"] = [
            "next": g.next?.id ?? NSNull(), "nextNone": queueGroups([]).next?.id ?? NSNull(),
            "outside": g.outside.map(\.id), "outsideWaiting": g.outsideWaiting.map(\.id), "outsideOpen": queueOutsideStartsOpen(g),
            "outsideLabel": g.outsideWaiting.first?.stateLabel ?? "", "outsideLine": g.outsideWaiting.first?.line ?? "", "outsideIdleLabel": g.outside.last?.stateLabel ?? "",
            "outsideTitle": [queueOutsideTitle(open: 2, waiting: 1), queueOutsideTitle(open: 1, waiting: 0)],
            "chain": items.compactMap { c in c.task.map { [c.id, queueShowsChain($0)] as [Any] } },
            "constant": unknownStandsInRunning,
            "default": ["running": g.running.map(\.id), "unknown": g.unknown.map(\.id), "unknownInRunning": g.unknownInRunning],
            "turned": ["running": gu.running.map(\.id), "unknown": gu.unknown.map(\.id), "unknownInRunning": gu.unknownInRunning],
            "asToday": ["running": gf.running.map(\.id), "unknown": gf.unknown.map(\.id), "unknownInRunning": gf.unknownInRunning],
        ] as [String: Any]

        // ---- review 2/12 (fund 1): only an open chat OUTSIDE the queue waits (the last two rows above: one that waits, one idle)
        let oo = queueGroups(queueItems(fromOverview: ["chats": ["list": Array(q.suffix(2))]]))
        var f1: [String: Any] = ["summary": oo.summary, "sidebar": nowBadge(taps: 0, waitingChats: oo.waiting.count, outsideWaiting: oo.outsideWaiting.count)]
        #if HAS_SUMMARY_TAPS
        f1["summaryTaps"] = oo.summary(taps: 2)
        f1["sidebarTaps"] = nowBadge(taps: 2, waitingChats: oo.waiting.count, outsideWaiting: oo.outsideWaiting.count)
        f1["heading"] = nowHeadingParts(chats: oo.waitingForOwner, taps: 0)
        f1["summaryAll"] = g.summary(taps: 3)
        f1["sidebarAll"] = nowBadge(taps: 3, waitingChats: g.waiting.count, outsideWaiting: g.outsideWaiting.count)
        #endif
        #if HAS_NOW_EMPTY
        f1["empty"] = ["onlyOutside": nowEmptyLine(rows: 0, outsideOpen: 2, outsideWaiting: 1, loaded: true, failed: false, error: nil) ?? NSNull(),
                       "nothing": nowEmptyLine(rows: 0, outsideOpen: 2, outsideWaiting: 0, loaded: true, failed: false, error: nil) ?? NSNull(),
                       "rows": nowEmptyLine(rows: 1, outsideOpen: 2, outsideWaiting: 1, loaded: true, failed: false, error: nil) ?? NSNull()] as [String: Any]
        // ---- review 2/12 (fund 2): the overview is NOT read yet, or its first reading failed
        out["fund2"] = ["notRead": nowEmptyLine(rows: 0, outsideOpen: 0, outsideWaiting: 0, loaded: false, failed: false, error: nil) ?? NSNull(),
                        "failed": nowEmptyLine(rows: 0, outsideOpen: 0, outsideWaiting: 0, loaded: false, failed: true, error: "tidsudløb efter 30 s") ?? NSNull(),
                        "failedNoReason": nowEmptyLine(rows: 0, outsideOpen: 0, outsideWaiting: 0, loaded: false, failed: true, error: nil) ?? NSNull(),
                        // a press stands in the group although the overview is not read: rows, so no line
                        "rowsNotRead": nowEmptyLine(rows: 2, outsideOpen: 0, outsideWaiting: 0, loaded: false, failed: false, error: nil) ?? NSNull(),
                        // read later, and a newer reading failed: the old answer still holds (the corner says so) - no «Læser …»
                        "readThenError": nowEmptyLine(rows: 0, outsideOpen: 0, outsideWaiting: 0, loaded: true, failed: true, error: "x") ?? NSNull()] as [String: Any]
        #endif
        out["fund1"] = f1

        #if HAS_RUNNING_NUMBERS
        // ---- review 2/12 (fund 7): the number in front of a row in «Arbejder» - the page's own list (r1 works, u1 cannot be told), and
        // a list where the UKENDT rows do not stand last (the numbers must not rest on the order)
        let mixed = queueItems(fromOverview: ["chats": ["list": [
            ["session": "x1", "chat": "x1", "registered": true, "state": "unknown", "queue": ["owner": "-"]],
            ["session": "a1", "chat": "a1", "registered": true, "state": "working", "queue": ["owner": "chatten"]],
            ["session": "x2", "chat": "x2", "registered": true, "state": "unknown", "queue": ["owner": "-"]],
            ["session": "a2", "chat": "a2", "registered": true, "state": "working", "queue": ["owner": "chatten"]],
            ["session": "a3", "chat": "a3", "registered": true, "state": "working", "queue": ["owner": "chatten"]],
        ]]])
        func nrs(_ list: [QueueItem]) -> [[Any]] { zip(list, queueRunningNumbers(list)).map { [$0.id, $1.map { $0 as Any } ?? NSNull()] } }
        out["fund7"] = ["page": nrs(g.running), "mixed": nrs(mixed), "none": nrs([])] as [String: Any]
        #endif

        #if HAS_RELOAD_KEY
        // ---- review 2/12 (fund 3): the key the window reads the overview again on
        func key(_ remoteOn: Bool = false, _ gatewayRemote: Bool = false, _ conn: String = "offline", _ until: Int64 = 0, _ by: [String: Int64] = [:]) -> [String] {
            overviewReloadKey(remoteOn: remoteOn, gatewayRemote: gatewayRemote, conn: conn, terminalUntil: until, terminalByClient: by)
        }
        var ab: [String: Int64] = [:], ba: [String: Int64] = [:]
        ab["a"] = 1; ab["b"] = 2; ba["b"] = 2; ba["a"] = 1
        out["fund3"] = [
            "same": key() == key() && key(true, true, "online", 0, ["chatgpt": 1000]) == key(true, true, "online", 0, ["chatgpt": 1000]) && key(false, false, "offline", 0, ab) == key(false, false, "offline", 0, ba),
            "remote": key(true) != key(),
            "gateway": key(true, true) != key(true, false),
            "conn": key(true, true, "starting") != key(true, true, "offline") && key(true, true, "online") != key(true, true, "starting"),
            "terminalOn": key(true, true, "online", 0, ["chatgpt": 1000]) != key(true, true, "online"),
            "terminalEnd": key(true, true, "online", 0, ["chatgpt": 1000]) != key(true, true, "online", 0, ["chatgpt": 2000]),
            "terminalWho": key(true, true, "online", 0, ["chatgpt": 1000]) != key(true, true, "online", 0, ["claude": 1000]),
            "terminalAll": key(true, true, "online", 5000) != key(true, true, "online"),
        ] as [String: Any]
        #endif

        out["missing"] = panelMissingEnglish()
        let d = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        FileHandle.standardOutput.write(d + Data("\n".utf8))
    }
}
