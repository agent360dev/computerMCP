import Foundation

// Terminal access: the periods the panel offers, and what it says about the end. Pure, so test/remote-terminaltid.mjs compiles
// this file (with I18n.swift) and a harness and measures every choice and every text. 0.5.5 (question 5, «ét sprog»): the words in
// the panel's language - the Danish is the key, the English is what it said before.
//
// 25/11-2026 (the owner: «jeg vil også gerne kunne give længere end 8 timer, fx ubegrænset eller 30 dage»): up to 30 days, and
// «until I switch it off». Every choice asks for Touch ID or the password, as before. STOP, Remote access off and quitting the
// panel still end it at once (Panel.swift emergencyStop, setRemote, shutdownChild); the gateway no longer cuts a choice to 12 h
// unless config.json terminalMaxHours sets a ceiling (mcp-server/remote/state.js loadConfig).

struct TerminalChoice: Hashable { let hours: Int; let title: String }

/// 0 hours = until the owner switches it off.
var terminalChoices: [TerminalChoice] { [
    TerminalChoice(hours: 1, title: L("1 time")), TerminalChoice(hours: 2, title: L("2 timer")), TerminalChoice(hours: 4, title: L("4 timer")),
    TerminalChoice(hours: 8, title: L("8 timer")), TerminalChoice(hours: 24, title: L("24 timer")), TerminalChoice(hours: 168, title: L("7 dage")),
    TerminalChoice(hours: 720, title: L("30 dage")), TerminalChoice(hours: 0, title: L("Til jeg slår den fra")),
] }

/// The end of «until I switch it off»: 1 January 2100, 00:00 UTC - exactly the gateway's TERMINAL_UNTIL_OFF (state.js), which
/// also refuses any later end.
let terminalUntilOff: Int64 = 4_102_444_800_000

/// The end the panel signs for a choice.
func terminalEnd(hours: Int, now: Int64) -> Int64 { hours <= 0 ? terminalUntilOff : now + Int64(hours) * 3_600_000 }

/// What Touch ID asks: the period in the words of the menu.
func terminalAskReason(hours: Int) -> String { terminalAskReason(hours: hours, platform: "") }

/// #1289: Terminal access is per platform - Touch ID names the platform it is for (the gateway's name for it, cut to 40
/// characters) and the period.
func terminalAskReason(hours: Int, platform: String) -> String {
    let span = hours <= 0 ? L("til du slår den fra")
        : L("i \(terminalChoices.first { $0.hours == hours }?.title ?? L("\(hours) timer"))")
    let who = String(platform.prefix(40))
    return L("slå terminal, Claude Code og Codex til for \(who.isEmpty ? L("fjerne AI-klienter") : who) \(span)")
}

/// The end the panel shows: the gateway's, once the gateway has read the panel's latest write (its controlSeq has reached the
/// panel's seq) - 0 included, so a ceiling's end that has passed shows «Off» (R8 F2b); until then the panel's own choice.
/// Never a later end than the gateway applies.
func terminalShownUntil(own: Int64, gateway: Int64, gatewayFresh: Bool, gatewaySeq: Int64, ownSeq: Int64) -> Int64 {
    gatewayFresh && gatewaySeq >= ownSeq ? min(gateway, own) : own
}

/// R8 (9/12) BØR 1: the platforms whose own end this panel clears - the gateway has read the panel's latest write and shows the
/// platform off (its connection ended there, or a ceiling ran out), while the panel's own end still lies ahead. Clearing it writes
/// «off» for that platform, so the gateway uses the signed end up, and «until I switch it off» chosen again - always the same
/// number - is a new switch-on, with Touch ID. Before, the switch showed off, and Touch ID for the open choice did nothing.
func terminalEndsToClear(own: [String: Int64], gateway: [String: Int64], gatewayFresh: Bool, gatewaySeq: Int64, ownSeq: Int64, now: Int64) -> [String] {
    guard gatewayFresh && gatewaySeq >= ownSeq else { return [] }
    return own.filter { $0.value > now && (gateway[$0.key] ?? 0) <= now }.map { $0.key }.sorted()
}

/// The line under the switch while it is on: the time when it ends today, the date and the time when it ends on a later day -
/// «On until 15:52» for 30 days would name a false end - and «until you switch it off» for the open choice.
func terminalOnText(until: Int64, now: Int64, timeZone: TimeZone = .current) -> String {
    if until >= terminalUntilOff { return L("Tændt, til du slår den fra") }
    let d = Date(timeIntervalSince1970: Double(until) / 1000), n = Date(timeIntervalSince1970: Double(now) / 1000)
    var cal = Calendar(identifier: .gregorian); cal.timeZone = timeZone
    let danish = PanelLanguage.isDanish
    let time = DateFormatter(); time.dateFormat = danish ? "HH.mm" : "HH:mm"; time.timeZone = timeZone
    if cal.isDate(d, inSameDayAs: n) { return L("Tændt til kl. \(time.string(from: d))") }
    let day = DateFormatter(); day.dateFormat = danish ? "d. MMM" : "d MMM"; day.locale = Locale(identifier: danish ? "da_DK" : "en_GB"); day.timeZone = timeZone
    return L("Tændt til \(day.string(from: d)) kl. \(time.string(from: d))")
}
