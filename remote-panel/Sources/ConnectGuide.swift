import SwiftUI
import AppKit

// «Forbind en ny AI» on the page «Forbindelser» - the words and the rules are ConnectGuideLogic.swift's (measured by
// test/remote-panel-forbind-guide.mjs). 0.5.5 (F35): ONE closed fold at the bottom - it is used when a new AI is connected, not every
// day; the address itself stands above every page (App.swift header, F4), and its note opens the fold. Inside, as before: cards
// that fold open, icons, a status per surface, and a copy button for every address, command and prompt. The address is never
// hard-coded: the gateway's own (status.json) or the fixed one config.json gives (connectAddress).

/// config.json, read again only when the file changed (the 1-s timer redraws the window).
@MainActor final class TunnelConfigStore {
    static let shared = TunnelConfigStore()
    private var stamp: String?, cached = TunnelConfig()
    func current() -> TunnelConfig {
        let url = Paths.file("config.json")
        let s = fileStamp(url) ?? "none"
        if s != stamp { stamp = s; cached = parseTunnelConfig(try? Data(contentsOf: url)) }
        return cached
    }
    /// status.json's `port` - the port the running gateway listens on (review 20/11 fund 7: never a hard-coded 47321).
    private var portStamp: String?, port: Int?
    func livePort() -> Int? {
        let url = Paths.file("status.json")
        let s = fileStamp(url) ?? "none"
        if s != portStamp {
            portStamp = s
            port = ((try? Data(contentsOf: url)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["port"] as? NSNumber)?.intValue
        }
        return port
    }
}

func copyToPasteboard(_ s: String) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(s, forType: .string)
}

struct ConnectGuideView: View {
    @EnvironmentObject var panel: Panel
    @ObservedObject private var nav = PanelNav.shared
    @State private var copied: String?

    var body: some View {
        let tunnel = TunnelConfigStore.shared.current()
        let addr = connectAddress(liveMcpUrl: panel.snap.mcpUrl, liveFresh: panel.snap.fresh, tunnel: tunnel)
        Section {
            DisclosureGroup(isExpanded: $nav.guideOpen) {
                // the address stands above every page (F4); what kind of address it is, here
                Text(addr.note).font(.caption).foregroundStyle(.secondary)
                DisclosureGroup {
                    ForEach(Array(liveSteps(tunnel: tunnel).enumerated()), id: \.offset) { i, s in stepRow(i + 1, s) }
                    if tunnel.mode != .named {
                        DisclosureGroup(L("Fast adresse på dit eget domæne (named tunnel)")) {
                            let port = gatewayPort(livePort: TunnelConfigStore.shared.livePort(), liveFresh: panel.snap.fresh, configPort: tunnel.port)
                            ForEach(Array(namedSetupSteps(node: info("CMCPNode"), cli: info("CMCPRemoteScript"), configPath: Paths.file("config.json").path, port: port).enumerated()), id: \.offset) { i, s in stepRow(i + 1, s) }
                        }
                    }
                } label: { Label(L("Sådan får du dit link live"), systemImage: "antenna.radiowaves.left.and.right") }
                ForEach(guideCards(address: addr.url)) { card($0, hasAddress: addr.url != nil) }
                card(browserMCPCard(address: addr.url), hasAddress: addr.url != nil)
            } label: { Label(L("Forbind en ny AI"), systemImage: "plus.circle") }
        }
    }

    private func info(_ k: String) -> String? { Bundle.main.object(forInfoDictionaryKey: k) as? String }

    @ViewBuilder private func stepRow(_ n: Int, _ s: LiveStep) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(n)").font(.caption.monospacedDigit()).foregroundStyle(.secondary).frame(width: 14, alignment: .trailing)
            Text(s.text).font(.callout).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            if let c = s.copy { copyButton(c.label, c.text, help: c.text) }
        }
    }

    @ViewBuilder private func card(_ c: GuideCard, hasAddress: Bool) -> some View {
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(c.surfaces, id: \.name) { s in
                    HStack(spacing: 6) {
                        Image(systemName: s.status.icon).foregroundStyle(s.status == .measured ? Color.green : Color.orange)
                        Text(s.name).font(.callout.weight(.medium))
                        Text("· \(s.status.title)").font(.callout).foregroundStyle(s.status == .measured ? Color.green : Color.orange)
                        Text("· \(s.detail)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                ForEach(Array(c.steps.enumerated()), id: \.offset) { i, s in stepRow(i + 1, LiveStep(text: s, copy: nil)) }
                ForEach(c.commands, id: \.label) { cmd in
                    HStack {
                        Text(cmd.text).font(.caption.monospaced()).textSelection(.enabled).lineLimit(1).truncationMode(.middle)
                        Spacer()
                        copyButton(cmd.label, hasAddress || !cmd.text.contains(addressPlaceholder) ? cmd.text : nil, help: cmd.text)
                    }
                }
                if c.id != "andre" && c.id != "browser-mcp" {
                    Label(macApprovalLine(redirect: c.redirectShown), systemImage: "touchid").font(.caption).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if !c.prompts.isEmpty {
                    HStack(spacing: 8) {
                        Image(systemName: "text.bubble").foregroundStyle(.secondary)
                        Text(c.id == "browser-mcp" ? L("Sæt i Claude Code:") : L("Lad din AI gøre det:")).font(.caption).foregroundStyle(.secondary)
                        ForEach(c.prompts, id: \.label) { p in copyButton(p.label, hasAddress || !p.text.contains(addressPlaceholder) ? p.text : nil, help: p.text) }
                        Spacer()
                    }
                }
            }
            .padding(.vertical, 4)
        } label: {
            HStack {
                Label(c.title, systemImage: c.icon).font(.body.weight(.medium))
                Spacer()
                // the label row says at a glance what is measured: green when every surface is, else how many are
                let m = c.surfaces.filter { $0.status == .measured }.count
                Text(m == c.surfaces.count ? GuideStatus.measured.title : (m == 0 ? GuideStatus.notTried.title : L("\(m) af \(c.surfaces.count) målt")))
                    .font(.caption).foregroundStyle(m == c.surfaces.count ? Color.green : Color.secondary)
            }
        }
    }

    /// A copy button; off (greyed) while there is nothing true to copy - an address that is not there yet.
    @ViewBuilder private func copyButton(_ label: String, _ text: String?, help: String? = nil) -> some View {
        // marked by WHAT was copied: several buttons are called «Kopiér»
        let done = text != nil && copied == text
        Button {
            if let t = text { copyToPasteboard(t); copied = t }
        } label: {
            Label(done ? L("Kopieret") : label, systemImage: done ? "checkmark" : "doc.on.doc")
        }
        .controlSize(.small)
        .disabled(text == nil)
        .help(help ?? text ?? L("Slå Remote access til først"))
    }
}
