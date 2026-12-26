import SwiftUI
import AppKit

// A3 «Hjælp os» on «Mere» (what goes into an issue: HjaelpLogic.swift), and the preview every filled-in issue goes through: the person
// reads the text, then GitHub opens with it filled in, and they submit it there. Nothing is sent from this Mac.

/// The facts now: Computer MCP's version from the gateway's status.json, macOS from the system.
func hjaelpFactsNow() -> HjaelpFacts {
    HjaelpFacts(version: hjaelpVersion(statusJSON: try? Data(contentsOf: Paths.file("status.json"))),
                macOS: hjaelpMacOS(ProcessInfo.processInfo.operatingSystemVersion))
}

/// Opens only the public repository's own pages (hjaelpRepo) - in the person's browser.
func hjaelpOpen(_ url: URL?) {
    guard let url, url.absoluteString == hjaelpRepo || url.absoluteString.hasPrefix(hjaelpRepo + "/") else { return }
    NSWorkspace.shared.open(url)
}

/// The notes computer_learning wrote, read when «Hjælp os» is shown.
func hjaelpNotesNow() -> [HjaelpNote] {
    let path = hjaelpLearningsPath(env: ProcessInfo.processInfo.environment, home: NSHomeDirectory())
    return hjaelpNotes(jsonl: (try? String(contentsOfFile: path, encoding: .utf8)) ?? "")
}

struct HjaelpView: View {
    @State private var notes: [HjaelpNote] = []
    @State private var showWishes = false
    @State private var preview: HjaelpIssue?

    var body: some View {
        Section {
            Text(L("Meld fejl og ønsk funktioner på GitHub. Det er sådan Computer MCP bliver bedre.")).font(.callout).foregroundStyle(.secondary)
            ForEach(hjaelpWays()) { way in
                if way.id == "wishlist" {
                    DisclosureGroup(isExpanded: $showWishes) {
                        if notes.isEmpty { Text(L("Agenterne har ikke skrevet nogen noter endnu.")).foregroundStyle(.secondary) }
                        ForEach(notes) { n in
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Text("[\(n.kind)]").font(.caption.monospaced()).foregroundStyle(.secondary)
                                Text(n.what).font(.callout).lineLimit(3).textSelection(.enabled)
                                Spacer()
                                Button(L("Meld det")) { preview = hjaelpNoteIssue(n) }.font(.caption)
                            }
                        }
                    } label: { Label(way.title + " (\(notes.count))", systemImage: way.icon) }
                } else {
                    Button {
                        if let u = way.url { hjaelpOpen(u) } else { preview = hjaelpGeneralIssue(facts: hjaelpFactsNow()) }
                        // review b #10: a star given from here is a star given - «Nu» does not ask for it again (the same answer as the card's)
                        if way.id == "star" { StjerneStore.shared.star() }
                    } label: { Label(way.title, systemImage: way.icon) }
                    .buttonStyle(.link)
                }
            }
        } header: { Text(L("Hjælp os")) }
        .onAppear { notes = hjaelpNotesNow() }
        .sheet(item: $preview) { issue in HjaelpPreview(issue: issue) { preview = nil } }
    }
}

/// The exact text of the issue, before anything opens: «Åbn på GitHub» opens it filled in; «Annullér» opens nothing.
struct HjaelpPreview: View {
    let issue: HjaelpIssue
    let done: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(L("Teksten i issuet")).font(.headline)
            ScrollView {
                Text(hjaelpPreviewText(issue)).font(.callout.monospaced()).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 120, maxHeight: 260)
            HStack {
                Spacer()
                Button(L("Annullér")) { done() }.keyboardShortcut(.cancelAction)
                Button(L("Åbn på GitHub")) { hjaelpOpen(issue.url); done() }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(20)
        .frame(width: 460)
    }
}
