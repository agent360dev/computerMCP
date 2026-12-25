import Foundation

// The two approve buttons in a connection request (19/11 18.0x: «Allow execution» was ticked three times, yet the panel sent
// ['read'] - measured in control.json, approval r_QFtcoOzI 17:56:17; the checkbox's @State was false when Approve was pressed,
// cause not measured). Now nothing is remembered between showing and pressing: each button carries its own scopes, and the
// press sends exactly those. Foundation only, so test/remote-panel-godkend.mjs compiles THIS file (with I18n.swift) and measures it -
// and feeds what it sends to the gateway's own state.js. 0.5.5 (question 5): Touch ID's words in the panel's language (the Danish is
// the key; the English is what it said before); the buttons' titles stay Danish here and are shown through L(da:).

enum ApproveChoice: String, CaseIterable {
    case readOnly, withExecute
    /// What the button says (Danish, as the rest of the new panel text).
    var title: String {
        switch self { case .readOnly: "Godkend - kun læse"; case .withExecute: "Godkend med udførelse" }
    }
    /// The line under the button. The read-only one is English in both languages (it has no entry in I18n.swift).
    var caption: String? {
        switch self { case .readOnly: "project files in your home folder, chat text, screenshots"; case .withExecute: "terminal, Claude Code, Codex, handlinger i apps" }
    }
    /// Exactly what the press writes into control.json's approval - decided by the button alone.
    var scopes: [String] {
        switch self { case .readOnly: ["read"]; case .withExecute: ["read", "execute"] }
    }
    /// Touch ID's reason line says which one is being approved.
    var touchIDWords: String {
        switch self { case .readOnly: L("kun læse"); case .withExecute: L("med udførelse: terminal, Claude Code, Codex, handlinger i apps") }
    }
}

/// #1289 P2 (25/11-2026, the owner: «uendelig adgang, indtil jeg fjerner det»): «keep connected until I remove it» for ONE
/// platform. What Touch ID asks names the platform (the gateway's name for it, cut to 40 characters) and that the connection
/// still ends after `days` days without use (mcp-server/remote/oauth.js grantEnd).
func keepAskReason(platform: String, days: Int) -> String {
    let who = String(platform.prefix(40))
    return L("holde \(who.isEmpty ? L("denne platform") : who) forbundet, til du fjerner den - den slutter stadig efter \(max(1, days)) dage uden brug")
}
