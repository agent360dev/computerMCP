import Foundation

// «Nu» - the panel's start page (the panel simplification, approved by the owner 30/11-2026: «simplest muligt og fuldt funktions
// dygtigt e2e så der aldrig msises noget»). Everything that waits for the owner stands on ONE page, at the top of «Venter på dig»:
// requests to connect or push (question 3: on top, and the window jumps to «Nu» when a new one comes), HIGH alerts (N1), a macOS
// permission that is missing, with its button (N2), a stopped whiteboard with «Start tavlen» (N3) - then the chats that wait, the
// first marked «NÆSTE» (N4, QueueLogic.swift). Above every page: Remote, the terminal's state and Emergency STOP.
// Foundation only (with I18n.swift, QueueLogic.swift and TerminalLogic.swift), so test/remote-panel-nu.mjs compiles THIS file with a
// harness and measures it. Every value comes from data the panel already reads: status.json, alerts.json, `cli.js overview --json`,
// the whiteboard's status - nothing new is asked for.

// MARK: - «Venter på dig»: what waits for a press

enum NowTapKind: String, CaseIterable { case connect, push, alert, permission, board }

/// One thing in «Venter på dig» that waits for the owner's press. `ref` names it in its own source (the request's id, the alert's
/// id, the permission's id, «board»).
struct NowTap: Equatable, Identifiable {
    let kind: NowTapKind; let ref: String
    var id: String { "\(kind.rawValue):\(ref)" }
}

/// The presses, in the order they stand: a request to connect, then a push request (both time-limited, both wait for Touch ID -
/// question 3: on top), then the HIGH alerts not acknowledged (N1), then a missing permission (N2), then a stopped whiteboard (N3).
/// Each source row once; a stopped board only when it is installed and not running (WhiteboardLogic.swift boardNeedsStart).
func nowTaps(connect: [String], push: [String], highAlerts: [String], permissionsMissing: [String], boardStopped: Bool) -> [NowTap] {
    connect.map { NowTap(kind: .connect, ref: $0) } + push.map { NowTap(kind: .push, ref: $0) }
        + highAlerts.map { NowTap(kind: .alert, ref: $0) } + permissionsMissing.map { NowTap(kind: .permission, ref: $0) }
        + (boardStopped ? [NowTap(kind: .board, ref: "board")] : [])
}

/// How many HIGH alerts stand unacknowledged among the presses (currentNowTaps only puts those in as `.alert`).
func nowHighUnacked(_ taps: [NowTap]) -> Int { taps.filter { $0.kind == .alert }.count }

/// The sidebar's number on «Nu» - ONE number to look for (F2): every press in «Venter på dig», every chat in the queue that waits
/// for the owner, and every open chat outside the queue that waits for them in its own window (question 2). The sentence on top of
/// «Nu» says the same number (QueueLogic.swift summary(taps:) - review 2/12, fund 1).
func nowBadge(taps: Int, waitingChats: Int, outsideWaiting: Int) -> Int { max(0, taps) + max(0, waitingChats) + max(0, outsideWaiting) }

/// «Venter på dig» has no row of its own (no press, no chat in the queue that waits): the ONE line it shows instead. nil = it has rows.
/// Review 2/12 (fund 1): never «Intet venter på dig.» while an open chat outside the queue waits for the owner in its own window -
/// then the folded line's own words («1 åben chat står uden for køen · 1 venter på dig», QueueLogic.swift queueOutsideTitle): that
/// line stands at the bottom of the page with the chat in it.
/// Review 2/12 (fund 2): «Intet venter på dig.» is a statement about the overview, so it is said only when the overview is READ
/// (`loaded`). Before that - «Nu» is the start page, and the first reading can take up to 30 s under load - the line says «Læser …»,
/// and when the first reading failed, that it could not be read (Overview.swift OverviewStatus's own words), with the reason.
func nowEmptyLine(rows: Int, outsideOpen: Int, outsideWaiting: Int, loaded: Bool, failed: Bool, error: String?) -> String? {
    guard rows <= 0 else { return nil }
    guard loaded else { return failed ? L("Overblikket kunne ikke læses\(error.map { ": \($0)" } ?? ".")") : L("Læser …") }
    return outsideWaiting > 0 ? queueOutsideTitle(open: outsideOpen, waiting: outsideWaiting) : L("Intet venter på dig.")
}

/// Review 2/12 (fund 3): what the overview's words about «what stops ChatGPT» rest on, as the panel itself sees it change: Remote (the
/// owner's switch, and what the gateway itself says), the connection (ONLINE / STARTER / SVARER IKKE / OFFLINE - ConnLogic.swift), and the Terminal ends the gateway
/// applies. The window reads the overview again when THIS changes (App.swift) - before, the orange line «… Remote er ikke tændt …»
/// hung for up to 60 s under a top that already said ONLINE. Nothing that moves by itself (a heartbeat, a client's last-seen) is in it.
func overviewReloadKey(remoteOn: Bool, gatewayRemote: Bool, conn: String, terminalUntil: Int64, terminalByClient: [String: Int64]) -> [String] {
    [remoteOn ? "remote-on" : "remote-off", gatewayRemote ? "gateway-on" : "gateway-off", conn, "terminal=\(terminalUntil)"]
        + terminalByClient.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }
}

/// «Venter på dig»'s heading tells the chats and the presses apart (F55): «2 chats», «3 tryk» - only the parts that are there.
func nowHeadingParts(chats: Int, taps: Int) -> [String] {
    (chats > 0 ? [chats == 1 ? L("1 chat") : L("\(chats) chats")] : []) + (taps > 0 ? [L("\(taps) tryk")] : [])
}

// MARK: - The line above every page

/// One platform with Terminal access on: the gateway's name for it and the end the panel shows (Panel.terminalUntil).
struct TerminalOnRow: Equatable { let kind: String; let until: Int64 }

/// When Terminal access ends, in words: «du slår den fra», «16.00» today, «3. dec. kl. 10.00» on a later day (Danish); «16:00»,
/// «3 Dec, 10:00» in English. The same end the switch's own line names (TerminalLogic.swift terminalOnText).
func terminalEndWords(until: Int64, now: Int64, timeZone: TimeZone = .current) -> String {
    if until >= terminalUntilOff { return L("du slår den fra") }
    let d = Date(timeIntervalSince1970: Double(until) / 1000), n = Date(timeIntervalSince1970: Double(now) / 1000)
    var cal = Calendar(identifier: .gregorian); cal.timeZone = timeZone
    let danish = PanelLanguage.isDanish
    let time = DateFormatter(); time.dateFormat = danish ? "HH.mm" : "HH:mm"; time.timeZone = timeZone
    if cal.isDate(d, inSameDayAs: n) { return time.string(from: d) }
    let day = DateFormatter(); day.dateFormat = danish ? "d. MMM" : "d MMM"; day.locale = Locale(identifier: danish ? "da_DK" : "en_GB"); day.timeZone = timeZone
    return L("\(day.string(from: d)) kl. \(time.string(from: d))")
}

/// F14: who may run code, on every page - «Terminal: fra for alle» or «Terminal: til for ChatGPT til 16.00» (each platform with its
/// end). nil when only platforms WITHOUT a connection have it: then the line under it says so, with its button (F15).
func terminalTopLine(on: [TerminalOnRow], withoutRow: Int, now: Int64, timeZone: TimeZone = .current) -> String? {
    if on.isEmpty { return withoutRow > 0 ? nil : L("Terminal: fra for alle") }
    return L("Terminal: til for \(on.map { L("\($0.kind) til \(terminalEndWords(until: $0.until, now: now, timeZone: timeZone))") }.joined(separator: ", "))")
}

/// F15: a platform whose connection is gone still has Terminal access (it has no row to switch it off in) - said on every page,
/// only when it is so, next to «Slå fra».
func terminalWithoutRowLine(_ n: Int) -> String? {
    n <= 0 ? nil : n == 1 ? L("Terminal står til for 1 platform uden forbindelse") : L("Terminal står til for \(n) platforme uden forbindelse")
}

/// The small line under the address (F7 + F14): the temporary address, then the terminal - joined with « · », only what is there.
func topNoteLine(temporaryAddress: Bool, terminal: String?) -> String {
    ([temporaryAddress ? L("Midlertidig adresse: den skifter, når Remote startes igen.") : nil, terminal].compactMap { $0 }).joined(separator: " · ")
}

// MARK: - What ChatGPT can do, in words (F53, F54, F60)

private enum MayVerb: Int { case see = 0, send = 1, wake = 2 }

/// The one sentence a refusal gets: what ChatGPT cannot do, in words. `scope` is «chats» or «de fleste chats».
private func sharedSentence(_ verbs: Set<MayVerb>, scope: String) -> String {
    switch (verbs.contains(.see), verbs.contains(.send), verbs.contains(.wake)) {
    case (true, true, true): return L("ChatGPT kan ikke se \(scope), sende til dem eller vække dem")
    case (true, true, false): return L("ChatGPT kan ikke se \(scope) eller sende til dem")
    case (true, false, true): return L("ChatGPT kan ikke se \(scope) eller vække dem")
    case (false, true, true): return L("ChatGPT kan ikke sende til \(scope) eller vække dem")
    case (true, false, false): return L("ChatGPT kan ikke se \(scope)")
    case (false, true, false): return L("ChatGPT kan ikke sende til \(scope)")
    case (false, false, true): return L("ChatGPT kan ikke vække \(scope)")
    case (false, false, false): return ""
    }
}

/// Why, in words: the panel's own short words for a rule the line above every page already shows (Terminal), else the gateway's
/// own reason (panel-overview.js chatPermissions), one line.
/// Review 2/12 (fund 4): Remote off has short words too - «Remote er slukket.». The gateway's reason for that rule ends in a hold that
/// is fixed English (remote/state.js remoteState: «Computer MCP Remote is closed», «Remote access is off», «Emergency STOP is
/// active»), so the Danish line got an English tail after a second colon. The switch itself stands above every page.
private func reasonWords(_ m: QueueMay) -> String {
    m.rule == "terminal-off" ? L("Terminal er fra.") : m.rule == "remote-off" ? L("Remote er slukket.") : queueOneLine(m.why)
}

/// F53 + F54: ONE line, only when something stops ChatGPT for all (or most) chats - «ChatGPT kan ikke sende til chats eller vække dem:
/// Terminal er fra.». nil when ChatGPT may do all three (nothing to say). Built from what most chats share (queueCommonMay), the same
/// answer the rows are measured against, so a row says only where it differs (queueRowMayLine).
func queueBlockLine(_ items: [QueueItem], _ common: [QueueMay?]) -> String? {
    guard queueCommonRefuses(common) else { return nil }
    let scope = queueCommonEvery(items, common) ? L("chats") : L("de fleste chats")
    var byReason: [(why: String, verbs: Set<MayVerb>)] = []
    for (i, m) in common.enumerated() {
        guard let m, m.ok != true, let v = MayVerb(rawValue: i) else { continue }
        let why = reasonWords(m)
        if let k = byReason.firstIndex(where: { $0.why == why }) { byReason[k].verbs.insert(v) } else { byReason.append((why, [v])) }
    }
    guard !byReason.isEmpty else { return nil }
    return byReason.map { "\(sharedSentence($0.verbs, scope: scope)): \($0.why)" }.joined(separator: " ")
}

/// F60: a row whose Se · Sende · Vække differs from what most chats share says what ChatGPT cannot do with THAT chat, in words -
/// «ChatGPT kan ikke sende hertil: Codex-chatten er åben i et vindue …». nil when the row shows nothing of its own (queueShowsMay) or
/// refuses nothing.
func queueRowMayLine(_ c: QueueItem, _ common: [QueueMay?]) -> String? {
    guard queueShowsMay(c, common) else { return nil }
    var byReason: [(why: String, verbs: [String])] = []
    let words = [L("se den"), L("sende hertil"), L("vække den")]
    for (i, m) in c.may.enumerated() where m.ok != true && i < words.count {
        let why = reasonWords(m)
        if let k = byReason.firstIndex(where: { $0.why == why }) { byReason[k].verbs.append(words[i]) } else { byReason.append((why, [words[i]])) }
    }
    guard !byReason.isEmpty else { return nil }
    return byReason.map { r -> String in
        let v = r.verbs.count == 1 ? r.verbs[0] : r.verbs.count == 2 ? L("\(r.verbs[0]) eller \(r.verbs[1])") : L("\(r.verbs[0]), \(r.verbs[1]) eller \(r.verbs[2])")
        return L("ChatGPT kan ikke \(v): \(r.why)")
    }.joined(separator: " ")
}

// MARK: - Connections

/// What a connection may do, in words: «læse + udføre» (F30, the client's row), «læse og udføre» (F19, the request).
private func scopeWord(_ s: String) -> String { s == "read" ? L("læse") : s == "execute" ? L("udføre") : s }
func clientScopesWords(_ scopes: [String]) -> String { scopes.map(scopeWord).joined(separator: " + ") }
func requestScopesWords(_ scopes: [String]) -> String {
    let w = scopes.map(scopeWord)
    switch w.count {
    case 0: return L("standardadgang")
    case 1: return w[0]
    default: return L("\(w.dropLast().joined(separator: ", ")) og \(w.last!)")
    }
}
/// F30: «ChatGPT · læse + udføre · sidst set 14.02» - the platform, what it may do, when it was last seen. The number of sessions is
/// left out (no decision rests on it).
func clientLine(kind: String, scopes: [String], lastSeen: String?) -> String {
    "\(kind) · \(clientScopesWords(scopes)) · " + (lastSeen.map { L("sidst set \($0)") } ?? L("ikke set endnu"))
}

// F5 (sider 18/12): the monitor (mcp-server/remote/monitor.js) writes its alerts in English. The panel shows the ones it knows in
// Danish; an unknown text is shown as it is (a new rule in the monitor never disappears). In English the panel shows the monitor's own
// words, so the English dictionary value of each key below is the monitor's text, letter for letter.
// alerts.json keeps the last 50, so the monitor's OLD wordings are still on the Mac after the monitor changed them (ST-2, 21/12): the
// refresh-token text from before 0.5.5 (commit 7bee368) and the registration text from before commit 8d6554f each have a case of
// their own. The three templates carry values (ST-3, 21/12): the rights of a connection («read + execute») and the detail of Terminal
// access («on for ChatGPT (a1b2c3d4) until 21:22») are said in Danish too (approvedScopesWords, alertTerminalDetailWords); in English
// the whole summary is still the monitor's own text.
func alertSummaryText(_ s: String) -> String {
    switch s {
    case "Someone tried to switch something on without the panel (unsigned control change ignored)":
        return L("Nogen forsøgte at slå noget til uden om panelet (usigneret ændring af styringen ignoreret)")
    case "A used refresh token came back, not as a repeat within its window - the connection was revoked (possible stolen token)":
        return L("Et brugt fornyelsestoken kom igen, og ikke som en gentagelse inden for sit tidsvindue - forbindelsen blev tilbagekaldt (muligvis et stjålet token)")
    case "A refresh token was used twice - the connection was revoked (possible stolen token)":   // the monitor's wording before 0.5.5
        return L("Et fornyelsestoken blev brugt to gange - forbindelsen blev tilbagekaldt (muligvis et stjålet token)")
    case "Emergency STOP was pressed: remote access ended and credentials were deleted":
        return L("Emergency STOP blev trykket: fjernadgangen blev afsluttet, og adgangsoplysningerne blev slettet")
    case "A terminal command aimed at the remote access controls was refused":
        return L("En terminalkommando mod fjernadgangens egne kontroller blev afvist")
    case "A client tried to register with a callback address that is not allowed (not ChatGPT, Claude, or Claude Code on localhost)":
        return L("En klient forsøgte at registrere sig med en tilbagekaldsadresse, der ikke er tilladt (ikke ChatGPT, Claude eller Claude Code på localhost)")
    case "A client from a non-ChatGPT address tried to register":   // the monitor's wording before commit 8d6554f (still in alerts.jsonl)
        return L("En klient fra en adresse, der ikke er ChatGPT, forsøgte at registrere sig")
    case "A request to read a file that may hold credentials was refused":
        return L("En anmodning om at læse en fil, der kan indeholde adgangsoplysninger, blev afvist")
    case "Computer MCP refused an action in a password manager or password field":
        return L("Computer MCP afviste en handling i en adgangskodeadministrator eller et adgangskodefelt")
    case "5 or more remote requests were refused within 10 minutes":
        return L("5 eller flere fjernanmodninger blev afvist inden for 10 minutter")
    case "More than 60 remote tool calls in one minute":
        return L("Mere end 60 fjernværktøjskald på ét minut")
    case "More than 300 remote tool calls in 10 minutes":
        return L("Mere end 300 fjernværktøjskald på 10 minutter")
    case "10 or more gateway errors within 10 minutes":
        return L("10 eller flere fejl i gatewayen inden for 10 minutter")
    case "Computer MCP denied 5 or more actions within 10 minutes":
        return L("Computer MCP nægtede 5 eller flere handlinger inden for 10 minutter")
    case "Remote access switched on":
        return L("Fjernadgang slået til")
    case "Remote access switched off":
        return L("Fjernadgang slået fra")
    default:
        // «Two Claude Code processes share session <8 tegn> (<navne>) - one is not the visible chat»: the id and the names are values.
        let head = "Two Claude Code processes share session ", tail = " - one is not the visible chat"
        if s.hasPrefix(head), s.hasSuffix(tail), s.count > head.count + tail.count {
            let mid = String(s.dropFirst(head.count).dropLast(tail.count))
            if let sp = mid.firstIndex(of: " "), mid.hasSuffix(")"), mid[mid.index(after: sp)...].hasPrefix("(") {
                let sid = String(mid[..<sp]), names = String(mid[mid.index(sp, offsetBy: 2)...].dropLast())
                return L("To Claude Code-processer deler session \(sid) (\(names)) - den ene er ikke den synlige chat")
            }
        }
        // Monitor templates: names (client, command name) and every part the panel cannot read with certainty stay as the monitor
        // wrote them; in Danish the known rights and a readable Terminal end time are said in Danish (ST-3).
        func value(head: String, tail: String = "") -> String? {
            guard s.hasPrefix(head), tail.isEmpty || s.hasSuffix(tail), s.count > head.count + tail.count else { return nil }
            return String(s.dropFirst(head.count).dropLast(tail.count))
        }
        if let v = value(head: "New connection approved: "), v.hasSuffix(")"), let open = v.range(of: " (", options: .backwards) {
            let client = String(v[..<open.lowerBound]), scopes = approvedScopesWords(String(v[open.upperBound...].dropLast()))
            if !client.isEmpty { return L("Ny forbindelse godkendt: \(client) (\(scopes))") }
        }
        if let detail = value(head: "Terminal access switched on (", tail: ")") { return L("Terminal-adgang slået til (\(alertTerminalDetailWords(detail)))") }
        if let name = value(head: "Risky terminal command: ") { return L("Risikabel terminalkommando: \(name)") }
        return s
    }
}

/// ST-3 (21/12): the rights in «New connection approved: <client> (<rights>)», e.g. «read + execute», in the words of the client's row
/// (clientScopesWords): «læse + udføre»; English «read + execute». Split on « + » and joined with « + » again, so a word the panel does
/// not know («admin») and the spacing stay as the monitor wrote them.
private func approvedScopesWords(_ scopes: String) -> String {
    clientScopesWords(scopes.components(separatedBy: " + "))
}

/// ST-3 (21/12): the detail in «Terminal access switched on (<detail>)». The monitor writes `on[ for <client>] until <end>` (gateway.js,
/// state.js terminalEnd): <end> is «HH:MM» today, «<d Mon> HH:MM» on another day (en-GB short month, September is «Sept»), or
/// «switched off» when it has no end; monitors before 0.5.5 wrote «HH:MM:SS». In Danish it is said as the Terminal line says it
/// (terminalEndWords): «til 21.22», «til 22. dec. kl. 09.05», «til du slår den fra», with the client first: «for ChatGPT (a1b2c3d4) til
/// 21.22», «for ChatGPT (a1b2c3d4), til du slår den fra». In English the detail is the monitor's own text, letter for letter.
/// A detail that cannot be read with certainty (another shape, an hour or a date that does not exist, a month the panel does not know)
/// is returned as the monitor wrote it - never hidden, never guessed.
func alertTerminalDetailWords(_ detail: String) -> String {
    guard PanelLanguage.isDanish, detail.hasPrefix("on ") else { return detail }
    let rest = String(detail.dropFirst(3))
    let who: String?, end: String
    if rest.hasPrefix("until ") {
        who = nil; end = String(rest.dropFirst(6))
    } else if rest.hasPrefix("for "), let u = rest.range(of: " until ", options: .backwards) {
        let nameStart = rest.index(rest.startIndex, offsetBy: 4)
        guard nameStart < u.lowerBound else { return detail }
        who = String(rest[nameStart..<u.lowerBound]); end = String(rest[u.upperBound...])
    } else {
        return detail
    }
    let when: String?
    if end == "switched off" { when = nil } else if let t = alertEndTimeWords(end) { when = t } else { return detail }
    switch (who, when) {
    case (nil, nil): return L("til du slår den fra")
    case (let w?, nil): return L("for \(w), til du slår den fra")
    case (nil, let t?): return L("til \(t)")
    case (let w?, let t?): return L("for \(w) til \(t)")
    }
}

/// The end of Terminal access as the monitor writes it, in Danish: «21:22» → «21.22», «21:22:47» → «21.22.47», «22 Dec 09:05» →
/// «22. dec. kl. 09.05». nil when it is not exactly one of these forms (hour under 24, minute and second under 60, a day that exists in
/// the month, the month's English short name).
private func alertEndTimeWords(_ s: String) -> String? {
    func digits(_ t: Substring, max: Int) -> Int? { t.count <= max && !t.isEmpty && t.allSatisfy { $0.isASCII && $0.isNumber } ? Int(t) : nil }
    func clock(_ t: Substring, seconds: Bool) -> String? {
        let p = t.split(separator: ":", omittingEmptySubsequences: false)
        guard p.count == 2 || (seconds && p.count == 3), p.allSatisfy({ $0.count == 2 }),
              let h = digits(p[0], max: 2), let m = digits(p[1], max: 2), h < 24, m < 60 else { return nil }
        if p.count == 3 { guard let sec = digits(p[2], max: 2), sec < 60 else { return nil } }
        return p.joined(separator: ".")
    }
    let parts = s.split(separator: " ", omittingEmptySubsequences: false)
    if parts.count == 1 { return clock(parts[0], seconds: true) }
    let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    guard parts.count == 3, let time = clock(parts[2], seconds: false), let day = digits(parts[0], max: 2), (1...31).contains(day),
          let mi = months.firstIndex(where: { parts[1] == $0 || ($0 == "Sep" && parts[1] == "Sept") }) else { return nil }
    var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "UTC")!
    // a leap year, so 29 Feb is a day; a day the month does not have (31 Feb) comes back as another date and is refused
    guard let d = cal.date(from: DateComponents(year: 2024, month: mi + 1, day: day, hour: 12)),
          cal.component(.month, from: d) == mi + 1, cal.component(.day, from: d) == day else { return nil }
    let f = DateFormatter(); f.dateFormat = "d. MMM"; f.locale = Locale(identifier: "da_DK"); f.timeZone = cal.timeZone
    return L("\(f.string(from: d)) kl. \(time)")
}

/// The monitor's three severity words, in the panel's language: HIGH → HØJ · MEDIUM → MIDDEL (English: as written). Any other word as it is.
func alertSeverityText(_ s: String) -> String {
    switch s {
    case "HIGH": return L("HØJ")
    case "MEDIUM": return L("MIDDEL")
    case "INFO": return L("INFO")
    default: return s
    }
}

extension String {
    /// An alert's summary as the panel shows it (alertSummaryText).
    var alertSummaryShown: String { alertSummaryText(self) }
    /// An alert's severity word as the panel shows it (alertSeverityText).
    var alertSeverityShown: String { alertSeverityText(self) }
}
