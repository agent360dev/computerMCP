import Foundation

// B11 (masterplan v7 A3/A7, ejeren: «køen er ærlig, og du får besked»): when something in the bridge's queue needs ejeren, the
// panel announces it within 60 s - the same way as a new connection request (RequestNotifier, Support.swift). The gateway decides
// WHAT needs the owner (mcp-server/remote/overview.js attentionOf: the chats its overview names them as the one to act) and writes it into
// status.json `attention` every 10 s; this file decides what is announced, and with which words. Foundation only, so
// test/remote-panel-varsel.mjs compiles THIS file (with Panel.swift, where AttentionRow is read from status.json, as PendingRow
// is) and a harness, and feeds it the gateway's own status.json.
//
// The notification carries the chat's name and ONE line - no other chat text: a title «<chat> venter på dig» and the gateway's
// one line (at most 100 characters, cut again here, never more than one line). Each item is announced once (its key); one that
// arose before the panel started is not announced (no burst of old questions at every start) - this panel does not list
// `attention` itself; those chats stand with their state on its «Chats» page (cli.js overview) and in ChatGPT's bridge_overview.

struct AttentionNote: Equatable { let key: String; let title: String; let body: String }

let attentionLineMax = 100
let attentionChatMax = 60
/// Announced if it appeared at most this long before the panel started (the gateway's first round after a start).
let attentionStartSlackMs = 60_000.0

/// One line: every run of whitespace (newlines too) becomes one space, cut at `max` characters with «…».
func attentionOneLine(_ s: String, _ max: Int) -> String {
    let t = s.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
    return t.count > max ? String(t.prefix(max - 1)) + "…" : t
}

/// What to announce now: every row not seen before, once. A row older than the panel's start (minus the slack) is marked seen
/// without a notification. Returns the notes and the new seen-set.
func attentionNotes(_ rows: [AttentionRow], seen: Set<String>, since: Double) -> (notes: [AttentionNote], seen: Set<String>) {
    var seen = seen, notes: [AttentionNote] = []
    for r in rows where !seen.contains(r.key) {
        seen.insert(r.key)
        guard r.at >= since - attentionStartSlackMs else { continue }
        notes.append(AttentionNote(key: r.key, title: L("\(r.chat.isEmpty ? L("en chat") : attentionOneLine(r.chat, attentionChatMax)) venter på dig"),
                                   body: attentionOneLine(r.line, attentionLineMax)))
    }
    return (notes, seen)
}
