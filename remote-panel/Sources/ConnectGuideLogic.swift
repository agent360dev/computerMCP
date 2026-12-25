import Foundation

// «Sådan forbinder du» on the page «Forbindelser» (ejeren 20/11 14.4x: «lad os også under forbindelse lave en guide til hvordan
// man forbinder gennem chatgpt, claude, etc»; ~15.1x: «… også være en generel hvordan man skal lave linket og få det live …
// evt også prompts for ai til at gøre det for en … browsermcp så den kan gøre det hele for dem»).
// Foundation only, so test/remote-panel-forbind-guide.mjs compiles THIS file (with ApprovalLogic.swift) and measures it.
// Every claim is bound to code or a source in a comment here; what is not measured says «Ikke prøvet live endnu». No legal text.

// MARK: - The address

enum TunnelMode: String { case quick, named, none }

/// config.json's tunnel, read the way the gateway reads it: state.js loadConfig overlays the file's `tunnel` on
/// { mode: 'quick', publicUrl: null } (state.js:55, :67-68). A mode that is neither named nor none runs a quick tunnel
/// (tunnel.js:62-81: only 'none' and 'named' are special; gateway.js:261 likewise).
/// `port`: config.json's own port, if it names one (state.js:71; 0 = any free port, so no port to name).
struct TunnelConfig: Equatable { var mode: TunnelMode = .quick; var publicUrl: String? = nil; var port: Int? = nil }

func parseTunnelConfig(_ data: Data?) -> TunnelConfig {
    guard let data, let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return TunnelConfig() }
    let p = (o["port"] as? NSNumber).map(\.intValue).flatMap { (1...65535).contains($0) ? $0 : nil }
    guard let t = o["tunnel"] as? [String: Any] else { return TunnelConfig(port: p) }
    let m = (t["mode"] as? String).flatMap(TunnelMode.init(rawValue:)) ?? .quick
    let u = (t["publicUrl"] as? String).flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
    return TunnelConfig(mode: m, publicUrl: u, port: p)
}

/// The port the gateway listens on (review 20/11 fund 7: never a hard-coded 47321): the running gateway's own (status.json
/// `port`, while it is fresh), else the one config.json names. Neither = not known yet (the gateway's default applies, but the
/// guide says what it can see, not what it assumes).
func gatewayPort(livePort: Int?, liveFresh: Bool, configPort: Int?) -> Int? {
    if liveFresh, let p = livePort, (1...65535).contains(p) { return p }
    return configPort
}

/// A word for a POSIX shell, quoted: a single-quoted string (review 20/11 fund 6: the address went into commands unquoted).
func shQuote(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }

/// The MCP address exactly as the gateway publishes it: the public URL without trailing slashes, then "/mcp"
/// (gateway.js setPublicUrl: `replace(/\/+$/, '')`, mcpUrl: `${publicUrl}/mcp`). No trailing slash: the protected-resource
/// metadata names this exact URL (gateway.js:194), and Claude requires the URL the person enters to equal it
/// (claude.com/docs/connectors/building/authentication: «must equal the URL as the user enters it … including any path»).
func mcpAddress(publicUrl: String) -> String {
    var s = publicUrl
    while s.hasSuffix("/") { s.removeLast() }
    return s + "/mcp"
}

enum AddressSource: String { case live, fixed, waitingForQuick, localOnly }
struct ConnectAddress: Equatable { let url: String?; let source: AddressSource; let note: String }

/// Never hard-coded: the gateway's own address while it runs (status.json mcpUrl), else the fixed one config.json gives a
/// named tunnel. A quick tunnel's address exists only while it runs (tunnel.js:89: read from cloudflared's output).
func connectAddress(liveMcpUrl: String?, liveFresh: Bool, tunnel: TunnelConfig) -> ConnectAddress {
    let local = L("Ingen tunnel (tunnel «none»): adressen virker kun på denne Mac.")
    if liveFresh, let u = liveMcpUrl, !u.isEmpty {
        switch tunnel.mode {
        case .named: return ConnectAddress(url: u, source: .live, note: L("Fast adresse. Den er den samme, hver gang Remote access slås til."))
        case .quick: return ConnectAddress(url: u, source: .live, note: L("Midlertidig adresse. Den skifter, når Remote access startes igen, og så skal klienten have den nye."))
        case .none: return ConnectAddress(url: u, source: .localOnly, note: local)
        }
    }
    switch tunnel.mode {
    case .named:
        if let p = tunnel.publicUrl { return ConnectAddress(url: mcpAddress(publicUrl: p), source: .fixed, note: L("Fast adresse fra tunnelens opsætning. Slå Remote access til, før du forbinder.")) }
        return ConnectAddress(url: nil, source: .waitingForQuick, note: L("Tunnelen er sat til «named», men config.json har ingen publicUrl. Se «Sådan får du dit link live»."))
    case .quick: return ConnectAddress(url: nil, source: .waitingForQuick, note: L("Slå Remote access til. Så står den midlertidige adresse her."))
    case .none: return ConnectAddress(url: tunnel.publicUrl.map { mcpAddress(publicUrl: $0) }, source: .localOnly, note: local)
    }
}

/// What a command or prompt says where the address goes, while there is none yet (the copy buttons are off then).
var addressPlaceholder: String { L("‹adressen›") }

// MARK: - The clients

enum GuideStatus: String {
    case measured, notTried
    var title: String { self == .measured ? L("Målt og virker") : L("Ikke prøvet live endnu") }
    var icon: String { self == .measured ? "checkmark.seal.fill" : "questionmark.circle" }
}
struct GuideSurface: Equatable { let name: String; let status: GuideStatus; let detail: String }
struct GuideCopy: Equatable { let label: String; let text: String }
struct GuideCard: Identifiable, Equatable {
    let id: String, title: String, icon: String
    let surfaces: [GuideSurface]
    let steps: [String]
    let commands: [GuideCopy]          // shell commands, copied as they are
    let redirectShown: String?         // what «Redirects to …» says in the request here (App.swift request row)
    let prompts: [GuideCopy]           // «Lad din AI gøre det» (B) / Browser MCP (C)
    let note: String?
}

/// What happens on the Mac, in the panel's own words: where the request stands (0.5.5: on top of «Venter på dig» on «Nu», and the
/// window jumps there), the line «Sender koden til …» (App.swift ConnectRequestView) and the two buttons' titles (ApprovalLogic.swift),
/// both behind Touch ID - or the Mac's password, which .deviceOwnerAuthentication also takes (Panel.swift authenticate; review 20/11 fund 9).
func macApprovalLine(redirect: String?) -> String {
    let r = redirect.map { L(" med «Sender koden til \($0)»") } ?? ""
    return L("På Mac'en: anmodningen dukker op øverst på «Nu» under «Venter på dig»\(r). Tjek, at koden er den samme som i browseren, og tryk «\(L(da: ApproveChoice.readOnly.title))» eller «\(L(da: ApproveChoice.withExecute.title))». Begge kræver Touch ID eller Mac'ens adgangskode.")
}
/// The line every prompt ends with (OPGAVE B: the Touch ID approval is always the person's own press on the Mac).
var touchIDIsYours: String { L("Når en side viser en 6-cifret kode, så stop og vent på mig: jeg sammenligner koden og godkender selv på min Mac med Touch ID. Det tryk kan du ikke tage for mig.") }

/// Hosts a client may be sent back to - must say the same as oauth.js DEFAULT_REDIRECT_ORIGINS + LOOPBACK_REDIRECT_HOSTS
/// (the test reads both and compares).
let allowedCallbackHosts = ["chatgpt.com", "claude.ai", "claude.com", "www.cursor.com", "localhost", "127.0.0.1"]

func guideCards(address: String?) -> [GuideCard] {
    let a = address ?? addressPlaceholder
    return [
        // ChatGPT. Steps: developers.openai.com/plugins/deploy/connect-chatgpt (read 20/11 15.2x): «Go to ChatGPT Plugins.
        // Select the plus button, then Add custom MCP server. … Under Connection … enter the MCP server URL, including the /mcp
        // path. … Configure authentication, review the risk warning, and select I understand and want to continue. Select
        // Create as a plugin.» Web only: REMOTE.md «Connect ChatGPT» (help article 12584461: «No - web only»).
        // Measured: ChatGPT connected live from chatgpt.com 19/11 with read only (status.json clients, 20/11 15.0x).
        GuideCard(id: "chatgpt", title: "ChatGPT", icon: "bubble.left.fill",
            surfaces: [GuideSurface(name: "chatgpt.com (web)", status: .measured, detail: L("forbundet live 19/11")),
                       GuideSurface(name: L("iPhone-appen"), status: .notTried, detail: L("tilføjes på web; om den så virker i appen, er ikke målt")),
                       GuideSurface(name: L("Stemme (Voice)"), status: .notTried, detail: L("om værktøjerne kører i en stemmesamtale, er ikke målt"))],
            steps: [L("Åbn chatgpt.com/plugins i en browser."),
                    L("Tryk +, derefter «Add custom MCP server». Giv den et navn, fx Computer MCP."),
                    L("Under «Connection»: indsæt adressen. Vælg OAuth, læs advarslen, tryk «I understand and want to continue» og «Create as a plugin»."),
                    L("ChatGPT åbner en side med en 6-cifret kode. Godkend her på Mac'en.")],
            commands: [], redirectShown: "chatgpt.com",
            prompts: [GuideCopy(label: L("Prompt til ChatGPT"), text: L("Guid mig skridt for skridt til at tilføje en custom MCP server i ChatGPT på web: chatgpt.com/plugins → + → «Add custom MCP server». Navn: Computer MCP. Under «Connection» er adressen \(a). Godkendelse: OAuth. Derefter «I understand and want to continue» og «Create as a plugin». \(touchIDIsYours)"))],
            note: nil),
        // Claude on the web, Desktop and mobile. Steps (Pro and Max): support.claude.com/en/articles/11175166 (read 20/11 15.2x):
        // «Customize > Connectors» → «+ Add» → «Add custom connector» → name and URL → «Continue» → «Continue» → «Add»; Team and
        // Enterprise: an Owner adds it under «Organization settings > Connectors», members press «Connect». The callback
        // (https://claude.ai/api/mcp/auth_callback) is allowed since 20/11 (oauth.js DEFAULT_REDIRECT_ORIGINS); the registration
        // with it is measured in test/remote-oauth-redirect.mjs, a real Claude connection is not.
        GuideCard(id: "claude", title: "Claude", icon: "sparkle",
            surfaces: [GuideSurface(name: "claude.ai (web)", status: .notTried, detail: L("login-adressen er tilladt og prøvet i en prøve-gateway")),
                       GuideSurface(name: "Claude Desktop", status: .notTried, detail: L("samme forbindelse som claude.ai")),
                       GuideSurface(name: L("Claude-appen på mobilen"), status: .notTried, detail: L("tilføj på claude.ai eller i Desktop"))],
            steps: [L("På claude.ai eller i Claude Desktop: «Customize» → «Connectors» → «+ Add» → «Add custom connector»."),
                    L("Navn: Computer MCP. URL: adressen. Tryk «Continue», «Continue» og «Add»."),
                    L("Tryk «Connect» på forbindelsen. En side viser en 6-cifret kode. Godkend her på Mac'en."),
                    L("Team og Enterprise: en Owner tilføjer den under «Organization settings» → «Connectors», og du trykker «Connect».")],
            commands: [], redirectShown: "claude.ai",
            prompts: [GuideCopy(label: L("Prompt til Claude"), text: L("Guid mig skridt for skridt til at tilføje en custom connector i Claude: «Customize» → «Connectors» → «+ Add» → «Add custom connector». Navn: Computer MCP. URL: \(a). Tryk «Continue», «Continue», «Add» og så «Connect». \(touchIDIsYours)"))],
            note: nil),
        // Claude Code. Command: code.claude.com/docs/en/mcp («claude mcp add --transport http <name> <url>»; «claude mcp login
        // <name> runs a configured server's OAuth flow directly from your shell»; /mcp inside a session). The default scope
        // (local) = only the project it is added in (integration review 21/11 F1: through the gateway a Claude Code connection is
        // a project chat, B8's rules - never --scope user, which gives it to every chat). The login measured 20/11
        // (test/remote-claude-code-login-live.mjs, Claude Code 2.1.263: DCR, redirect
        // http://localhost:<port>/callback, code on the Mac, token after the approval). `claude mcp login` needs a terminal
        // of its own: without a TTY on stdin it stops before the callback (its login handler: onWaitingForCallback) - so the
        // prompt has Claude Code add the server and leaves the login to the person's Terminal or /mcp.
        GuideCard(id: "claude-code", title: "Claude Code", icon: "terminal",
            surfaces: [GuideSurface(name: "Claude Code (terminal)", status: .notTried, detail: L("login målt mod en prøve-gateway 20/11, ikke mod denne Mac"))],
            steps: [L("I Terminal, i projektets mappe: tilføj serveren (kommando 1). Den gælder kun dét projekt."),
                    L("Log ind: kommando 2 i din egen Terminal, eller /mcp i en Claude Code-session."),
                    L("Browseren viser en 6-cifret kode. Godkend her på Mac'en."),
                    L("Browseren skal køre på samme computer som Claude Code: login sender den tilbage til localhost.")],
            commands: [GuideCopy(label: L("1 · Tilføj"), text: "claude mcp add --transport http computer-mcp \(shQuote(a))"),
                       GuideCopy(label: L("2 · Log ind"), text: "claude mcp login computer-mcp")],
            redirectShown: "localhost:‹port›",
            prompts: [GuideCopy(label: L("Prompt til Claude Code"), text: L("Tilføj Computer MCP som MCP-server i dette projekt: kør `claude mcp add --transport http computer-mcp \(shQuote(a))` her (den gælder kun dét projekt). Log ikke ind selv: bed mig køre `claude mcp login computer-mcp` i min egen Terminal (eller /mcp i en session), for login skal have sin egen terminal. \(touchIDIsYours) Bagefter: kør `claude mcp get computer-mcp` og fortæl mig, om den står som forbundet."))],
            note: nil),
        // Anything else: not measured. What it needs is what the gateway does: MCP over Streamable HTTP at /mcp (gateway.js:205),
        // OAuth 2.1 with PKCE S256 and dynamic registration (router.js createOAuthMetadata), a callback the gateway allows
        // (oauth.js redirectAllowed).
        GuideCard(id: "andre", title: L("Andre klienter"), icon: "puzzlepiece.extension",
            surfaces: [GuideSurface(name: L("Andre MCP-klienter"), status: .notTried, detail: L("ingen anden klient er målt"))],
            steps: [L("Klienten skal kunne MCP over HTTP (Streamable HTTP) til adressen."),
                    L("Den skal logge ind med OAuth: PKCE (S256) og dynamisk registrering."),
                    L("Den skal sende browseren tilbage til \(callbackHostsText()). Andre adresser afvises ved registreringen.")],
            commands: [], redirectShown: nil, prompts: [], note: nil),
    ]
}

/// Review 20/11 fund 2 + 3 and delta D1 (21/11): every hosted client only with its exact callback, https only outside
/// loopback (oauth.js EXACT_CALLBACKS, redirectAllowed) - the guide says the same.
func callbackHostsText() -> String {
    L("ChatGPTs https://chatgpt.com/connector_platform_oauth_redirect, Claudes https://claude.ai/api/mcp/auth_callback eller https://claude.com/api/mcp/auth_callback, Cursors https://www.cursor.com/agents/mcp/oauth/callback, eller http://localhost / http://127.0.0.1 (enhver port)")
}

// MARK: - «Sådan får du dit link live» (A)

struct LiveStep: Equatable { let text: String; let copy: GuideCopy? }

/// The steps that make the address reachable, for the tunnel this Mac has today (config.json). Bound to the code:
/// Remote access starts the gateway and its tunnel (Panel.setRemote → cli.js serve); ONLINE = the gateway reached itself
/// from outside within 45 s (gateway.js probe + tick:351); quick = a trycloudflare.com address without an account that
/// changes at every start (tunnel.js:7-8, :89); named = the person's own hostname with a token from the Keychain (tunnel.js:9-10, :66-78).
func liveSteps(tunnel: TunnelConfig) -> [LiveStep] {
    var s = [LiveStep(text: L("Slå «Remote» til øverst i vinduet. Det starter gatewayen og tunnelen."), copy: nil)]
    switch tunnel.mode {
    case .named:
        let host = tunnel.publicUrl.flatMap { URL(string: $0)?.host } ?? L("dit værtsnavn")
        s.append(LiveStep(text: L("Tunnelen er «named»: en fast adresse på \(host) gennem Cloudflare."), copy: nil))
        s.append(LiveStep(text: L("Vent på ONLINE øverst. Så har gatewayen nået sig selv udefra gennem tunnelen."), copy: nil))
    case .quick:
        s.append(LiveStep(text: L("Tunnelen er «quick»: en midlertidig adresse på trycloudflare.com uden konto. Den skifter ved hver start."), copy: nil))
        s.append(LiveStep(text: L("Vent på ONLINE øverst. Så har gatewayen nået sig selv udefra gennem tunnelen."), copy: nil))
    case .none:
        s.append(LiveStep(text: L("Tunnelen er «none»: ingen offentlig adresse. Kun denne Mac kan nå gatewayen."), copy: nil))
    }
    s.append(LiveStep(text: L("Kopiér adressen ovenfor og giv den til klienten."), copy: nil))
    return s
}

/// A fixed address on the person's own domain (named tunnel), the steps the code requires: cloudflared on the Mac
/// (tunnel.js:51-54, :64), a tunnel token in the Keychain (tunnel.js:67-68, cli.js set-tunnel-token :437-444), mode named +
/// publicUrl in config.json (tunnel.js:69, state.js:65-68), the hostname routed to the gateway's port (REMOTE.md «Tunnel»; the
/// port from gatewayPort - never a hard-coded one, review 20/11 fund 7), and a restart of remote access (config.json is read
/// when the gateway starts, gateway.js:67).
/// Review 20/11 fund 4: the token step was «pbpaste | …» behind a «Kopiér» button - the button put the command in the clipboard
/// over the token, so pbpaste read the command and cli.js refused it. Now the command asks for the token itself (hidden), so it
/// works as it stands: copy the command, run it, then copy the token in Cloudflare and paste it at the prompt.
func tokenCommand(node: String?, cli: String?) -> String {
    // `read -rs` (bash and zsh): silent while typing, and the shell itself restores echo - also on Ctrl-C, where a separate
    // `stty echo` never ran (delta review 21/11)
    "printf \(shQuote(L("Tunnel-token (vises ikke): "))); read -rs T; echo; printf '%s' \"$T\" | \(shQuote(node ?? "node")) \(shQuote(cli ?? "mcp-server/remote/cli.js")) set-tunnel-token; unset T"
}
func namedSetupSteps(node: String?, cli: String?, configPath: String, port: Int?) -> [LiveStep] {
    let target = port.map { "http://localhost:\($0)" } ?? L("http://localhost på gatewayens port (den står her, når Remote access er slået til)")
    return [
        LiveStep(text: L("Installér cloudflared."), copy: GuideCopy(label: L("Kopiér"), text: "brew install cloudflared")),
        LiveStep(text: L("I Cloudflare: opret en tunnel med et offentligt værtsnavn, fx mac.ditdomæne.dk, der peger på \(target)."), copy: nil),
        LiveStep(text: L("Kør kommandoen i Terminal. Når den spørger, så kopiér tunnelens token i Cloudflare, sæt den ind (den vises ikke) og tryk Enter."), copy: GuideCopy(label: L("Kopiér"), text: tokenCommand(node: node, cli: cli))),
        LiveStep(text: L("Skriv tunnelen ind i \(configPath):"), copy: GuideCopy(label: L("Kopiér"), text: L("\"tunnel\": { \"mode\": \"named\", \"publicUrl\": \"https://mac.ditdomæne.dk\" }"))),
        LiveStep(text: L("Slå Remote access fra og til igen. Adressen bliver https://mac.ditdomæne.dk/mcp."), copy: nil),
    ]
}

// MARK: - «Lad Browser MCP gøre det hele» (C)

/// Browser MCP. Measured 20/11 15.2x: npm @agent360/browser-mcp latest = 1.31.0 (`npm view`); the Chrome Web Store serves 1.31.0
/// (its update URL, and the listing: «Version 1.31.0», «Updated November 20, 2026», button «Add to Chrome»). Install command and
/// two halves: README on GitHub main 256c363, lines 45-50 and 65. Chrome lets no extension script its store page («The extensions
/// gallery cannot be scripted»: Chromium IsScriptableURL; github.com/GoogleChrome/lighthouse/issues/1023), so «Add to Chrome» is
/// the person's click; README line 50: «Restart Claude Code. That is what starts the server.»
let browserMCPStoreURL = "https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl"
let browserMCPInstall = "claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest"

func browserMCPCard(address: String?) -> GuideCard {
    let a = address ?? addressPlaceholder
    return GuideCard(id: "browser-mcp", title: L("Lad Browser MCP gøre det hele"), icon: "safari",
        surfaces: [GuideSurface(name: "Browser MCP 1.31.0", status: .measured, detail: L("samme version i Chrome Web Store og på npm, målt 20/11")),
                   GuideSurface(name: L("Forbindelse sat op af Browser MCP"), status: .notTried, detail: L("ikke målt endnu"))],
        steps: [L("Browser MCP lader Claude Code klikke i din egen Chrome, hvor du allerede er logget ind."),
                L("Prompt 1 i Claude Code: installér serveren, og læg Chrome-udvidelsen til. «Add to Chrome» er dit eget klik."),
                L("Genstart Claude Code. Det er det, der starter serveren."),
                L("Prompt 2: Browser MCP åbner ChatGPT eller Claude og tilføjer forbindelsen. Log-in dér og Touch ID her er dine.")],
        commands: [GuideCopy(label: L("Serveren"), text: browserMCPInstall)],
        redirectShown: nil,
        prompts: [
            GuideCopy(label: L("Prompt 1 · installér"), text: L("Installér Browser MCP: kør `\(browserMCPInstall)`. Bed mig derefter installere Chrome-udvidelsen fra Chrome Web Store: \(browserMCPStoreURL). Trykket på «Add to Chrome» er mit: Chrome lader ingen udvidelse styre butikssiden. Sig til sidst, at jeg skal genstarte Claude Code, for det er det, der starter serveren.")),
            GuideCopy(label: L("Prompt 2 · forbind"), text: L("Brug Browser MCP til at forbinde Computer MCP i min Chrome. ChatGPT: åbn chatgpt.com/plugins → + → «Add custom MCP server», navn Computer MCP, adressen \(a) under «Connection», OAuth. Risiko-advarslen («I understand and want to continue») er min: stop og lad mig trykke, og tryk så «Create as a plugin». Claude: åbn claude.ai → «Customize» → «Connectors» → «+ Add» → «Add custom connector», navn Computer MCP, URL \(a), «Continue», «Continue», «Add», «Connect». Log-in og godkendelser i ChatGPT eller Claude er mine: spørg mig. \(touchIDIsYours)")),
        ],
        note: nil)
}

// MARK: - The request row

/// The line under every request. Review 20/11 fund 5 (measured): the name is the client's own - a loopback client called
/// «ChatGPT» showed as «ChatGPT · localhost:5» - so the line never names a client from the address («localhost = Claude Code»
/// was a claim). Only the address says where the code goes. A loopback address goes to a program on a computer, and any
/// program there can listen on a port: the MCP authorization spec asks for an extra warning then
/// (claude.com/docs/connectors/building/authentication#callback-urls).
var nameNotProven: String { L("Navnet har klienten selv valgt og er ikke bevist. Kun adressen siger, hvor koden går hen.") }
func requestHint(host: String) -> (text: String, warn: Bool) {
    let h = host.split(separator: ":").first.map(String.init)?.lowercased() ?? ""
    if ["localhost", "127.0.0.1"].contains(h) {
        return (L("Sender tilbage til localhost: et program på en computer (fx Claude Code). \(nameNotProven) Godkend kun, hvis du selv har startet login lige nu."), true)
    }
    return (nameNotProven, false)
}
