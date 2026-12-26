import Foundation

// A3 «Hjælp» (ejeren 21/12 11.22: «samt vi virkelig skal encourage at de melder issues, feature requests etc.»): every error on
// «Fejl og advarsler» gets «Meld det», «Mere» gets «Hjælp os» with four ways (report a bug, request a feature, give a star, the
// wishlist), and the wishlist shows the notes the agents wrote with computer_learning, each with its issue link.
//
// What an issue from the panel carries about this Mac: the Computer MCP version, the macOS version and the error's type - never a
// row's own text (no log content, no paths, no keys, nothing from the screen). The person reads the exact text before anything opens
// (HjaelpPreview, Hjaelp.swift); nothing is sent from the Mac - GitHub opens with the text filled in, and the person submits it there.
// Foundation only, so test/remote-panel-hjaelp.mjs compiles THIS file with IssuesLogic.swift and I18n.swift alone (no window).

/// The public repository - the same one mcp-server/index.js' computer_learning links to (the test reads index.js and compares).
let hjaelpRepo = "https://github.com/agent360dev/computerMCP"
let hjaelpNewIssue = hjaelpRepo + "/issues/new"

/// The Mac's own facts an issue may carry.
struct HjaelpFacts: Equatable { let version: String; let macOS: String }

/// An issue as it opens on GitHub. `title` and `body` are all the link carries, and the person reads them (hjaelpPreviewText) first.
struct HjaelpIssue: Equatable, Identifiable {
    let title: String
    let body: String
    var id: String { title + "\n" + body }
    var url: URL? { URL(string: hjaelpNewIssue + "?title=" + hjaelpEncode(title) + "&body=" + hjaelpEncode(body)) }
}

/// What the person reads before GitHub opens: the issue's title and body, exactly as they go into the link.
func hjaelpPreviewText(_ i: HjaelpIssue) -> String { i.title + "\n\n" + i.body }

/// JavaScript's encodeURIComponent: everything but A-Z a-z 0-9 - _ . ! ~ * ' ( ) as UTF-8 %XX - so a link the panel builds is byte
/// for byte the one computer_learning builds.
private let hjaelpUnreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
func hjaelpEncode(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: hjaelpUnreserved) ?? "" }

// MARK: - The facts

/// A version number and nothing else (0.5.0, 0.5.1-beta.2); anything else is «?».
func hjaelpValidVersion(_ v: String?) -> String {
    guard let v, v.range(of: "^[0-9]+\\.[0-9]+\\.[0-9]+([-+][0-9A-Za-z.-]+)?$", options: .regularExpression) != nil else { return "?" }
    return v
}

/// Computer MCP's version from the gateway's status.json (`version`, mcp-server/remote/gateway.js) - nothing else is read from it.
func hjaelpVersion(statusJSON: Data?) -> String {
    guard let d = statusJSON, let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return "?" }
    return hjaelpValidVersion(o["version"] as? String)
}

/// 26.4 / 26.4.1 (the patch only when there is one).
func hjaelpMacOS(_ v: OperatingSystemVersion) -> String {
    v.patchVersion > 0 ? "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)" : "\(v.majorVersion).\(v.minorVersion)"
}

// MARK: - Never in a public issue

/// What may never reach a public issue from a text the panel did not write itself: a path with a user name (/Users/<name> -> ~), an
/// email address ([email]), anything shaped like a key or a token (20 or more of A-Z a-z 0-9 _ - with a letter and a digit: [key]) and
/// a number of six or more characters - a phone, an account, a card (mcp-server/index.js rensLaering's own rule: [number]).
func hjaelpScrub(_ s: String) -> String {
    var t = s.replacingOccurrences(of: "/Users/[^/\\s]+", with: "~", options: .regularExpression)
    t = t.replacingOccurrences(of: "[A-Za-z0-9_.+-]+@[A-Za-z0-9_-]+(\\.[A-Za-z0-9_-]+)+", with: "[email]", options: .regularExpression)
    if let re = try? NSRegularExpression(pattern: "[A-Za-z0-9_-]{20,}") {
        let ns = t as NSString
        var out = "", last = 0
        for m in re.matches(in: t, range: NSRange(location: 0, length: ns.length)) {
            let w = ns.substring(with: m.range)
            guard w.rangeOfCharacter(from: .decimalDigits) != nil, w.rangeOfCharacter(from: .letters) != nil else { continue }
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last)) + "[key]"
            last = m.range.location + m.range.length
        }
        t = out + ns.substring(from: last)
    }
    return t.replacingOccurrences(of: "\\+?[0-9][0-9 ,.\\-]{4,}[0-9]", with: "[number]", options: .regularExpression)
}

// MARK: - «Meld det» on «Fejl og advarsler»

/// What an issue may say about one row: where it comes from and its type - never its text (summary, title, detail, fix).
struct HjaelpFault: Equatable { let source: String; let type: String }

/// alert: its severity · check: diagnose.js' id (tunnel, gateway …) · error: its kind (status.json `kind`).
func hjaelpFault(_ r: IssueRow) -> HjaelpFault {
    if case .alert(let a) = r { return HjaelpFault(source: "alert", type: hjaelpType(a.severity)) }
    if case .check(let c) = r { return HjaelpFault(source: "check", type: hjaelpType(c.check)) }
    if case .error(let e) = r { return HjaelpFault(source: "error", type: hjaelpType(e.title)) }
    return HjaelpFault(source: "other", type: "?")
}

/// Every alert and error, and every check that is not ok, gets «Meld det».
func hjaelpCanReport(_ r: IssueRow) -> Bool {
    if case .check(let c) = r { return c.level != "ok" }
    return true
}

/// A type is an id, as the code names it (HIGH, tunnel, control-board, «tavle: mcp»): one word of A-Z a-z 0-9 _ . - that starts with
/// a letter, at most 40, optionally after «<word>: ». Anything else - a sentence, a path, a number, an address, a key - is «?».
private func hjaelpType(_ s: String) -> String {
    let t = hjaelpScrub(s).trimmingCharacters(in: .whitespaces), word = "[A-Za-z][A-Za-z0-9_.-]{0,39}"
    return t.range(of: "^\(word)(: \(word))?$", options: .regularExpression) != nil ? t : "?"
}

private func hjaelpFactsLine(_ f: HjaelpFacts) -> String { "**Computer MCP:** \(f.version) · **macOS:** \(f.macOS)" }

/// «Meld det» on a row: the type and the facts. The public side is English.
func hjaelpFaultIssue(_ f: HjaelpFault, facts: HjaelpFacts) -> HjaelpIssue {
    HjaelpIssue(title: "Bug: \(f.source) \(f.type)",
                body: ["**What happened:** ", "**Type:** \(f.source) · \(f.type)", hjaelpFactsLine(facts)].joined(separator: "\n\n"))
}

/// «Meld en fejl» on «Hjælp os»: only the facts.
func hjaelpGeneralIssue(facts: HjaelpFacts) -> HjaelpIssue {
    HjaelpIssue(title: "Bug: ", body: ["**What happened:** ", hjaelpFactsLine(facts)].joined(separator: "\n\n"))
}

// MARK: - «Hjælp os» on «Mere»

struct HjaelpWay: Identifiable, Equatable { let id: String; let title: String; let icon: String; let url: URL? }

/// The four ways, in this order. `url` = a link that carries nothing from this Mac (it opens at once); nil = the panel shows something
/// first: «Meld en fejl» the issue's text (hjaelpGeneralIssue, through the preview), «Ønskelisten» the notes.
func hjaelpWays() -> [HjaelpWay] {
    [HjaelpWay(id: "bug", title: L("Meld en fejl"), icon: "ladybug", url: nil),
     HjaelpWay(id: "wish", title: L("Ønsk en funktion"), icon: "lightbulb", url: URL(string: hjaelpNewIssue + "?template=idea.yml")),
     HjaelpWay(id: "star", title: L("Giv en stjerne"), icon: "star", url: URL(string: hjaelpRepo)),
     HjaelpWay(id: "wishlist", title: L("Ønskelisten"), icon: "list.bullet", url: nil)]
}

// MARK: - Ønskelisten: the notes from computer_learning

/// One note an agent wrote with computer_learning (mcp-server/index.js: one JSON line per note in learnings.jsonl).
struct HjaelpNote: Equatable, Identifiable {
    let id: Int
    let version: String
    let kind: String
    let app: String?
    let tool: String?
    let what: String
    let worked: String?
}

/// The file computer_learning writes: next to the audit log (mcp-server/audit.js: CMCP_STATE_DIR, else ~/.local/state/computer-mcp).
func hjaelpLearningsPath(env: [String: String], home: String) -> String {
    if let d = env["CMCP_STATE_DIR"], !d.isEmpty { return (d as NSString).appendingPathComponent("learnings.jsonl") }
    return (home as NSString).appendingPathComponent(".local/state/computer-mcp/learnings.jsonl")
}

let hjaelpNotesMax = 50

/// The notes, newest first, at most hjaelpNotesMax; a line that is not a note is skipped. Every text is scrubbed (hjaelpScrub): the
/// tool's own cleaning (rensLaering) already masked numbers and email addresses when it wrote the note, but not paths or keys.
func hjaelpNotes(jsonl: String) -> [HjaelpNote] {
    var out: [HjaelpNote] = []
    for (i, line) in jsonl.split(separator: "\n", omittingEmptySubsequences: true).enumerated() {
        guard let o = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
              let what = o["what"] as? String, let kind = o["kind"] as? String else { continue }
        let text = { (k: String) -> String? in (o[k] as? String).map(hjaelpScrub) }
        out.append(HjaelpNote(id: i, version: hjaelpValidVersion(o["version"] as? String), kind: hjaelpScrub(kind),
                              app: text("app"), tool: text("tool"), what: hjaelpScrub(what), worked: text("worked")))
    }
    return Array(out.reversed().prefix(hjaelpNotesMax))
}

private func hjaelpOrDash(_ s: String?) -> String {
    guard let s, !s.isEmpty else { return "-" }
    return s
}

/// The note's issue as computer_learning builds it (mcp-server/index.js): the same title (the first 80 UTF-16 units, as JavaScript's
/// slice) and the same body, with the version the note was written with.
func hjaelpNoteIssue(_ n: HjaelpNote) -> HjaelpIssue {
    let title = "[\(n.kind)] " + String(decoding: Array(n.what.utf16.prefix(80)), as: UTF16.self)
    var parts = ["**What happened:** \(n.what)"]
    if let w = n.worked, !w.isEmpty { parts.append("**What worked:** \(w)") }
    parts.append("**App:** \(hjaelpOrDash(n.app)) · **Tool:** \(hjaelpOrDash(n.tool)) · Computer MCP \(n.version)")
    return HjaelpIssue(title: title, body: parts.joined(separator: "\n\n"))
}
