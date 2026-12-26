import Foundation

// The panel in pages instead of one long scroll (ejeren 19/11 ~16.05: «lav alt det der er på siden mere tilgængeligt så ikke
// det er en stor scroll men det let at navigere i»). Nothing is removed and no action changes (#871): every section of the old
// single Form is on exactly one page or above every page, and the header with Emergency STOP stands above EVERY page (App.swift:
// outside the page that changes). Foundation only, so test/remote-panel-navigation.mjs compiles THIS file and measures it.
//
// 0.5.5 (the panel simplification, the owner's yes 30/11 to questions 2-5: «simplest muligt og fuldt funktions dygtigt e2e så der
// aldrig msises noget»): 7 pages -> 5. «Oversigt» and «Chats og kø» are «Nu» - everything that waits for the owner on one page
// (NowLogic.swift); «Tilladelser» is under «Mere» (A2, 21/12: «Aktivitet» is the tab «Alle kald» on «Fejl og advarsler»); Remote, the terminal's state and Emergency STOP stand above every
// page. The click table (PANEL-FORENKLING-3011.html: «Intet sikkerhedskritisk kræver flere klik end i dag») is `actionPlaces` below.

/// The old Form's sections, top to bottom (App.swift before 19/11) - the contract the pages are measured against.
let formSections = ["header", "Access", "Diagnostics", "Emergency STOP", "Alerts", "Whiteboard & TV", "Connection requests",
                    "Connected clients", "Recent activity", "Errors", "Tilladelser", "Chats"]
/// Shown above every page, never inside one: the header (state, Remote, the address), «Access» (moved up in 0.5.5: Remote, the
/// terminal's state, a platform without a connection, «running outside this panel» - F13-F16) and Emergency STOP.
let alwaysShown = ["header", "Access", "Emergency STOP"]

/// The seven pages before 0.5.5 and the page each now lives on - each old page on exactly one new page.
let oldPages: [(id: String, now: PanelPage)] = [("oversigt", .nu), ("forbindelser", .forbindelser), ("tilladelser", .mere), ("chats", .nu),
                                                ("tavle", .tavle), ("aktivitet", .fejl), ("fejl", .fejl)]

// Ejeren 20/11 ~15.1x: «1. saml fejl og fejlfinding og advarsler i én tab, 2. … saml chats og kø i samme tab». «Fejl og advarsler»
// keeps its name (A45). 0.5.5: «Nu» draws the connection requests and the chats as ONE page (NowView, ChatsQueue.swift).
enum PanelPage: String, CaseIterable, Identifiable {
    case nu, forbindelser, tavle, fejl, mere
    var id: String { rawValue }
    var title: String {
        switch self {
        case .nu: L("Nu"); case .forbindelser: L("Forbindelser"); case .tavle: L("Tavle & TV"); case .fejl: L("Fejl og advarsler"); case .mere: L("Mere")
        }
    }
    var icon: String {
        switch self {
        case .nu: "bell.badge"; case .forbindelser: "link"; case .tavle: "rectangle.on.rectangle"; case .fejl: "exclamationmark.triangle"
        case .mere: "ellipsis.circle"
        }
    }
    /// The old sections this page shows. App.swift draws each by name - «Nu» and «Fejl og advarsler» draw theirs as one view
    /// (NowView: the requests on top of «Venter på dig», then the queue; IssuesView).
    var sections: [String] {
        switch self {
        case .nu: ["Connection requests", "Chats"]
        case .forbindelser: ["Connected clients"]
        case .tavle: ["Whiteboard & TV"]
        case .fejl: ["Alerts", "Errors", "Diagnostics", "Recent activity"]   // A2: «Recent activity» is the tab «Alle kald» (IssuesView)
        case .mere: ["Tilladelser"]
        }
    }
    /// The page draws its old sections merged into one view (instead of one Section per name).
    var merged: Bool { self == .nu || self == .fejl }
}

/// A3 (ejeren 21/12 11.22): «Hjælp os» - meld en fejl, ønsk en funktion, giv en stjerne, Ønskelisten (Hjaelp.swift) - stands on this
/// page, after its old sections. It is not one of the old Form's sections, so `sections` and `formSections` stay as they are: App.swift
/// draws it with section(helpSection) after the page's own sections, and helpSection is a name no old section has.
let helpPage: PanelPage = .mere
let helpSection = "Hjælp os"

/// A2: «Fejl og advarsler» has two tabs: what needs action (as before) and every call to and from the gateway (IssuesView, AllCallsView).
/// «Kræver handling» is the one it opens on, so the sidebar's number and what is first on the page are the same rows.
enum IssuesTab: String, CaseIterable, Identifiable {
    case handling, alleKald
    var id: String { rawValue }
    var title: String { switch self { case .handling: L("Kræver handling"); case .alleKald: L("Alle kald") } }
}

/// The name of a filter in «Alle kald» (IssuesLogic.swift callFilterIds); the platforms keep their own names.
func callFilterTitle(_ id: String) -> String {
    switch id {
    case "udfald": L("Afvist og fejl"); case "chatgpt": L("ChatGPT"); case "claude": L("Claude"); case "lokal": L("Lokal")
    case "langsomme": L("Langsomme"); default: L("Alle")
    }
}

/// Requests that can still be approved: not decided here, not expired (the same rule the old Form used).
func openRequestCount(expiresAt: [Double], decided: [Bool], nowMs: Double) -> Int {
    zip(expiresAt, decided).filter { !$0.1 && nowMs < $0.0 }.count
}

/// A NEW connection or push request (Touch ID, time-limited) is never left on a page out of sight: the panel goes to «Nu», where it
/// stands on top of «Venter på dig» (question 3).
func pageForNewRequests(current: PanelPage, newRequests: Int) -> PanelPage { newRequests > 0 ? .nu : current }

/// review r1 lav 8: a new request brings the window forward (Opener.show) and goes to «Nu» - but not while a «Giv adgang» waits to
/// see whether macOS' dialog took the front (PermActions.grantInProgress, 1.5 s): it is held and shown at the next tick after (the
/// 1-s timer). The notification with sound is never held.
func requestWindow(newRequests: Int, held: Bool, grantInProgress: Bool) -> (show: Bool, held: Bool) {
    guard newRequests > 0 || held else { return (false, false) }
    return grantInProgress ? (false, true) : (true, false)
}

/// The sidebar's numbers (F2): «Nu» - everything that waits for the owner (NowLogic.swift nowBadge) - and «Fejl og advarsler» - what
/// needs action (IssuesLogic, each row once). No number elsewhere: one number to look for.
struct PageCounts: Equatable { var now = 0, issues = 0 }
func sidebarBadge(_ p: PanelPage, _ c: PageCounts) -> Int {
    switch p {
    case .nu: return c.now
    case .fejl: return c.issues
    case .forbindelser, .tavle, .mere: return 0
    }
}

// MARK: - The owner's own presses (the click table)

/// Each press in the click table of PANEL-FORENKLING-3011.html, in its order.
enum PanelAction: String, CaseIterable {
    case emergencyStop, remote, approveConnection, decidePush, seeHighAlert, acknowledgeAlerts, terminalOffWithoutConnection,
         terminalOn, revoke, startBoard, grantPermission, purgeBoard
}

/// Where a press stands: in the line above every page; on a page, after `presses` on it; or on a page the window jumps to by itself
/// when the thing arrives (a new request: «Nu», pageForNewRequests).
enum ActionPlace: Equatable { case bar; case page(PanelPage, presses: Int); case jumps(PanelPage, presses: Int) }

/// Where each press stands now. App.swift and the pages draw each one there (test/remote-panel-navigation.mjs binds every entry to
/// the source that draws it).
let actionPlaces: [PanelAction: ActionPlace] = [
    .emergencyStop: .bar, .remote: .bar, .terminalOffWithoutConnection: .bar,
    .approveConnection: .jumps(.nu, presses: 1), .decidePush: .jumps(.nu, presses: 1),
    .seeHighAlert: .page(.nu, presses: 0), .startBoard: .page(.nu, presses: 1), .grantPermission: .page(.nu, presses: 1),
    .acknowledgeAlerts: .page(.fejl, presses: 1),
    .terminalOn: .page(.forbindelser, presses: 1), .revoke: .page(.forbindelser, presses: 1),
    .purgeBoard: .page(.tavle, presses: 3),   // «Papirkurv…» -> «Slet permanent…» -> «Slet permanent med Touch ID» (A40, unchanged)
]

/// The presses to reach and do it from page `from` (Touch ID not counted, as in the click table). nil = not placed.
func pressesFrom(_ a: PanelAction, page from: PanelPage) -> Int? {
    switch actionPlaces[a] {
    case .bar: return 1
    case .page(let p, let n): return (from == p ? 0 : 1) + n
    case .jumps(_, let n): return n
    case nil: return nil
    }
}

// A5 (the welcome sheet, VelkomstLogic.swift): where its buttons lead and where it is opened again. «Kom i gang» opens «Forbindelser» -
// the page that holds the connection guide («Forbind en ny AI», ConnectGuide.swift); the sheet is opened again from «Mere». Neither
// adds a page, an action or a section: PanelPage.sections and PanelAction stay as they are.
let welcomeGuidePage: PanelPage = .forbindelser
let welcomeReopenPage: PanelPage = .mere
