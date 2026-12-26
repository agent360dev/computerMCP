import SwiftUI
import AVKit
import AppKit

// A5: the welcome sheet - the launch film and four cards, shown at the first start and opened again from «Mere» (VelkomstLogic.swift
// decides what is shown and what each button does). The film is a file inside the app (Contents/Resources, copied by build.sh):
// nothing here fetches anything. It plays on its own, without sound, and starts over when it ends.

/// Whether the sheet is up. The first start opens it (no flag file in the state folder); «Mere» opens it again. Whatever closes it - a
/// button or Esc - ends in dismissed(), which writes the flag, so it does not come back by itself.
@MainActor final class WelcomeStore: ObservableObject {
    static let shared = WelcomeStore()
    @Published var show: Bool
    private init() {
        show = welcomeShowAtStart(seen: welcomeSeen(in: Paths.dir), pictureMode: ProcessInfo.processInfo.environment["CMCP_PANEL_START_PAGE"] != nil)
    }
    func reopen() { show = true }
    func dismissed() { welcomeMarkSeen(in: Paths.dir) }
}

struct WelcomeView: View {
    @EnvironmentObject var panel: Panel
    @ObservedObject private var welcome = WelcomeStore.shared
    @ObservedObject private var nav = PanelNav.shared
    private let cards = welcomeCards(), buttons = welcomeButtons()

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .center, spacing: 12) {
                Text(welcomeHeadline()).font(.title2.weight(.semibold))
                Spacer()
                // the same STOP as the bar's, which this sheet covers; no shortcut, so no key press reaches it by accident
                Button(role: .destructive) { panel.emergencyStop() } label: {
                    Label(welcomeStopTitle, systemImage: "stop.circle.fill").font(.headline)
                }
                .buttonStyle(.solid(stopRed, large: true))
            }
            HStack(alignment: .top, spacing: 16) {
                if let film = welcomeFilmURL(resourcesDir: Bundle.main.resourceURL) {
                    WelcomeFilm(url: film).frame(width: 360, height: 270).clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(cards, id: \.title) { c in
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: c.icon).font(.title3).frame(width: 26).foregroundStyle(.secondary)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c.title).font(.headline)
                                Text(c.line).font(.callout).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 12) {
                button(.skip)
                Spacer()
                button(.examples)
                button(.start)
            }
        }
        .padding(20)
        .frame(width: 700)
    }

    @ViewBuilder private func button(_ a: WelcomeAction) -> some View {
        if let b = buttons.first(where: { $0.action == a }) {
            if b.primary {
                Button(b.title) { press(a) }.buttonStyle(.solid(approveBlue, large: true)).keyboardShortcut(.defaultAction)
            } else if a == .skip {
                // review b #2: Esc is «Spring over» - the sheet covers the whole window, Emergency STOP included, so the way out is one key
                Button(b.title) { press(a) }.keyboardShortcut(.cancelAction)
            } else {
                Button(b.title) { press(a) }
            }
        }
    }

    private func press(_ a: WelcomeAction) {
        let o = welcomeOutcome(a)
        if let p = o.page { nav.selection = p }
        if let s = o.openURL, let u = URL(string: s) { NSWorkspace.shared.open(u) }
        if o.opensGuide { nav.guideOpen = true }
        if o.closes { welcome.show = false }
    }
}

/// The film, from a file in the app: autoplay, no sound, from the start again when it ends, paused when the sheet goes.
struct WelcomeFilm: View {
    let url: URL
    @State private var player: AVPlayer?
    var body: some View {
        Group {
            if let p = player { VideoPlayer(player: p) } else { Color.clear }
        }
        .onAppear {
            let p = AVPlayer(url: url)
            p.isMuted = true
            p.play()
            player = p
        }
        .onDisappear { player?.pause() }
        .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime)) { note in
            // review b #19: only THIS film's end restarts it (another AVPlayer in the process must not)
            guard let item = note.object as? AVPlayerItem, item === player?.currentItem else { return }
            player?.seek(to: .zero)
            player?.play()
        }
    }
}

/// Under «Mere»: the sheet again.
struct WelcomeReopenRow: View {
    @ObservedObject private var welcome = WelcomeStore.shared
    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(L("Velkomst"))
                Text(L("Filmen og de fire ting, du kan bruge Computer MCP til.")).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Button(L("Vis velkomsten igen")) { welcome.reopen() }
        }
    }
}
