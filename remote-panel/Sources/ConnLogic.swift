import Foundation

// The word at the top of the panel - ONLINE / STARTER / SVARER IKKE / OFFLINE - decided in one pure place. Foundation only (with
// I18n.swift for the line under the word), so test/remote-panel-conn.mjs compiles THIS file with a small harness and measures it.
//
// Measured on the live Remote 8/12-2026 10.1x: the gateway had run for 23 hours, but its main thread was blocked in synchronous
// SQLite reads - the probe of its public address failed (status.json `online` false) and its heartbeat came more than 6 s late.
// The panel said STARTER, so the owner believed Remote kept starting and stopping. Nothing was starting. A gateway that has run for
// a while and does not answer is not «starting»: it is running and not answering.

enum PanelConn: Equatable { case online, offline, starting, notResponding }

/// A gateway younger than this (status.json `startedAt`) may still be starting; an older one that does not answer is not starting.
let gatewayStartingMs = 90_000.0
/// A status file whose heartbeat has been silent this long may belong to a dead gateway whose pid another process now holds - then
/// «svarer ikke» is not claimed and the word stays as it was before this rule (STARTER with the panel's own child, else OFFLINE).
let gatewaySilenceMaxMs = 600_000.0

/// status.json `startedAt` (ms since 1970; 0 = the gateway did not say) is longer ago than the start window. Absent or in the future:
/// false - the word then stays what it was before this rule.
func gatewayRanLong(startedAt: Double, now: Double) -> Bool { startedAt > 0 && now - startedAt > gatewayStartingMs }

/// The status file's process is alive and has written within the last 10 minutes.
func gatewayMayBeAlive(pidAlive: Bool, heartbeatAt: Double, now: Double) -> Bool { pidAlive && now - heartbeatAt < gatewaySilenceMaxMs }

/// The word. `fresh` = the gateway's process is alive AND its heartbeat is under 6 s old; `online` = the gateway says its public
/// address answered the probe within 45 s; `alive` = gatewayMayBeAlive; `ranLong` = gatewayRanLong; `closing` = the gateway has said
/// it is closing (status.json `shuttingDownAt`) - a closing gateway keeps the word it had before this rule, it is not «not
/// responding».
///   fresh + online                       -> ONLINE
///   fresh, tunnel «error»                -> OFFLINE (the tunnel itself says it is down)
///   fresh, not online                    -> SVARER IKKE when it has run long, else STARTER
///   not fresh, alive, has run long       -> SVARER IKKE (the heartbeat is late: the gateway is blocked, not starting)
///   not fresh otherwise                  -> STARTER while the panel's own gateway process runs, else OFFLINE (as before)
func panelConn(fresh: Bool, online: Bool, tunnelState: String?, childRunning: Bool, alive: Bool, ranLong: Bool, closing: Bool) -> PanelConn {
    if fresh && online { return .online }
    let notAnswering = ranLong && !closing
    if fresh { return tunnelState == "error" ? .offline : (notAnswering ? .notResponding : .starting) }
    if alive && notAnswering { return .notResponding }
    return childRunning ? .starting : .offline
}

/// When the gateway last reached its own public address, in words (status.json `tunnel.lastProbeOkAt`): «10.04» today, «3. dec. kl.
/// 10.04» on an earlier day (Danish); «10:04», «3 Dec, 10:04» in English - the same shape as terminalEndWords (NowLogic.swift), which
/// this file cannot use without pulling the whole queue in.
func lastAnswerWords(at: Double, now: Int64, timeZone: TimeZone = .current) -> String {
    let d = Date(timeIntervalSince1970: at / 1000), n = Date(timeIntervalSince1970: Double(now) / 1000)
    var cal = Calendar(identifier: .gregorian); cal.timeZone = timeZone
    let danish = PanelLanguage.isDanish
    let time = DateFormatter(); time.dateFormat = danish ? "HH.mm" : "HH:mm"; time.timeZone = timeZone
    if cal.isDate(d, inSameDayAs: n) { return time.string(from: d) }
    let day = DateFormatter(); day.dateFormat = danish ? "d. MMM" : "d MMM"; day.locale = Locale(identifier: danish ? "da_DK" : "en_GB"); day.timeZone = timeZone
    return L("\(day.string(from: d)) kl. \(time.string(from: d))")
}

/// The line under SVARER IKKE: what is true - Remote runs, it does not answer - and when it last did (omitted when it never has).
func notRespondingLine(lastAnswerAt: Double, now: Int64, timeZone: TimeZone = .current) -> String {
    let said = L("Remote kører, men svarer ikke lige nu.")
    guard lastAnswerAt > 0 else { return said }
    return said + " " + L("Sidste svar: \(lastAnswerWords(at: lastAnswerAt, now: now, timeZone: timeZone)).")
}
