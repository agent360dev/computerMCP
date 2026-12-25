import Foundation

// A5 (the optimisation plan 21/12-2026; the owner 21/12 11.22: «Det ville også være nice hvis de så vores launch video lige når de
// downloaded den så de kan se alt de kan bruge den til»): the welcome sheet. At the first start the panel shows the launch film - inside
// the app, nothing is fetched - and four cards on what Computer MCP is for, with «Kom i gang», «Se flere eksempler» and «Spring over».
// The sheet is opened again from «Mere». Foundation only (NavigationLogic.swift for the page names, I18n.swift for the texts), so
// test/remote-panel-velkomst.mjs compiles THIS file and measures it; the view is Velkomst.swift.

/// The film sits in the app's Resources under this name. build.sh copies it there from docs/ (the launch film; A5b later changes which
/// file is copied, not this name).
let welcomeFilmFileName = "welcome-film.mp4"

/// «Se flere eksempler» opens the project's own site in the browser - only when the person presses it.
let welcomeExamplesURL = "https://computermcp.dev/"

/// This file in the panel's state folder says the welcome has been dealt with (closed by any button, or by Esc).
let welcomeFlagFileName = "welcome-seen"

struct WelcomeCard: Equatable { let title: String; let line: String; let icon: String }

/// The line above the film.
func welcomeHeadline() -> String { L("Det kan du bruge Computer MCP til") }

/// The four cards (the optimisation plan, A5): what it is for, in the person's own terms.
func welcomeCards() -> [WelcomeCard] {
    [WelcomeCard(title: L("Lad den køre"), line: L("mens du arbejder videre"), icon: "play.circle"),
     WelcomeCard(title: L("Apps uden API"), line: L("den bruger dem som dig"), icon: "macwindow"),
     WelcomeCard(title: L("Ti agenter"), line: L("på én gang, med en log"), icon: "square.stack.3d.up"),
     WelcomeCard(title: L("Fra ChatGPT"), line: L("på chatgpt.com, via Remote"), icon: "bubble.left.fill")]
}

enum WelcomeAction: CaseIterable { case start, examples, skip }

struct WelcomeButton: Equatable { let action: WelcomeAction; let title: String; let primary: Bool }

/// The three buttons, in the order the plan names them. «Kom i gang» is the one the eye goes to.
func welcomeButtons() -> [WelcomeButton] {
    [WelcomeButton(action: .start, title: L("Kom i gang"), primary: true),
     WelcomeButton(action: .examples, title: L("Se flere eksempler"), primary: false),
     WelcomeButton(action: .skip, title: L("Spring over"), primary: false)]
}

/// The sheet is modal over the whole window, the STOP in the bar included, so the sheet draws its own (review b #2).
let welcomeStopTitle = "Emergency STOP"

/// What pressing a button does: whether the sheet closes, the page the panel goes to, the address the browser opens.
struct WelcomeOutcome: Equatable { let closes: Bool; let page: PanelPage?; let openURL: String?; var opensGuide = false }

func welcomeOutcome(_ a: WelcomeAction) -> WelcomeOutcome {
    switch a {
    case .start: WelcomeOutcome(closes: true, page: welcomeGuidePage, openURL: nil, opensGuide: true)
    case .examples: WelcomeOutcome(closes: false, page: nil, openURL: welcomeExamplesURL)
    case .skip: WelcomeOutcome(closes: true, page: nil, openURL: nil)
    }
}

/// The sheet comes at the first start only: when no flag file says it was dealt with. Never in a picture of one page
/// (CMCP_PANEL_START_PAGE, App.swift), so a picture of a page is a picture of the page.
func welcomeShowAtStart(seen: Bool, pictureMode: Bool) -> Bool { !seen && !pictureMode }

func welcomeFlagURL(in dir: URL) -> URL { dir.appendingPathComponent(welcomeFlagFileName) }

func welcomeSeen(in dir: URL) -> Bool { FileManager.default.fileExists(atPath: welcomeFlagURL(in: dir).path) }

/// Writes the flag (the state folder is made, owner only, if it is not there yet). false = it could not be written; the sheet then
/// simply comes again at the next start.
@discardableResult func welcomeMarkSeen(in dir: URL, now: Date = Date()) -> Bool {
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let when = ISO8601DateFormatter().string(from: now) + "\n"
    return (try? Data(when.utf8).write(to: welcomeFlagURL(in: dir), options: .atomic)) != nil
}

/// The film in the app (Bundle.main.resourceURL), or nil when this build has none: the sheet then shows the cards without it.
func welcomeFilmURL(resourcesDir: URL?) -> URL? {
    guard let u = resourcesDir?.appendingPathComponent(welcomeFilmFileName), FileManager.default.fileExists(atPath: u.path) else { return nil }
    return u
}
