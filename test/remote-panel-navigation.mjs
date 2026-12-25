// The panel in pages (ejeren 19/11 ~16.05: «lav alt det der er på siden mere tilgængeligt så ikke det er en stor scroll men det
// let at navigere i»), simplified in 0.5.5 (the owner's yes 30/11 to questions 2-5, PANEL-FORENKLING-3011.html: «simplest muligt og
// fuldt funktions dygtigt e2e så der aldrig msises noget»): 7 pages -> 5, «Nu» with everything that waits, Remote / the terminal /
// Emergency STOP above every page. Nothing removed, no action changed (#871). Measured:
//   N1 every section of the old single Form is still there: on exactly one page, or above every page (header, Access, STOP) - and
//      where each one is now, written here by hand
//   N2 the sidebar: Nu · Forbindelser · Tavle & TV · Fejl og advarsler · Mere; «Nu» is the start page; every one of the SEVEN old
//      pages lives on exactly one of the five
//   N3 a pending request: counted the old way (open = not decided, not expired), and a NEW one moves the panel to «Nu» from any page
//   N4 the Oversigt cards are gone (F17): «Nu» shows the things themselves - the presses first, then the chats
//   N5 the source: STOP sits in the bar ABOVE the page that changes (outside the Form whose content switches), with the same action;
//      Remote, the address and the terminal's line are in the header of that bar; every page's sections are drawn by name;
//      RequestNotifier switches the page; no .navigationTitle; every old action is still wired; F6's texts are gone
//   N6 the sidebar has TWO numbers (F2): «Nu» (everything that waits) and «Fejl og advarsler» - none elsewhere; the window keeps the
//      diagnosis, the overview and the alerts current on any page
//   N7 (lav 8) a new request's window (Opener.show + «Nu») waits while a «Giv adgang» stands; the notification is never held
//   N8 STOP is unconditional: the bar above every page has no branch, and the detail draws it first, always
//   N9 the merged pages: «Nu» and «Fejl og advarsler» draw their sections as one view; the old pages are gone (not hidden)
//   N10 the click table (PANEL-FORENKLING-3011.html, «Intet sikkerhedskritisk kræver flere klik end i dag»): the presses each of the
//      owner's actions takes now, from the start page and from the worst page, measured from NavigationLogic's places - each place
//      bound to the source that draws it - against the table's «Efter», and never more than «I dag» (written here from the 0.5.4 code)
// NavigationLogic.swift is compiled with a small harness (no window); App.swift, ChatsQueue.swift and Support.swift are read as source.
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the panel's Danish texts (English: test/i18n-panel.mjs)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pnav-')));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const J = JSON.stringify;

const H = join(BASE, 'nav-harness');
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
  '-module-cache-path', join(BASE, 'swift-cache'), '-o', H, join(SRC, 'NavigationLogic.swift'), join(SRC, 'TerminalLogic.swift'), join(SRC, 'I18n.swift'), join(ROOT, 'test', 'remote-panel-navigation-harness.swift')],
  { stdio: ['ignore', 'ignore', 'inherit'], timeout: 300_000 });
const R = JSON.parse(execFileSync(H, [], { encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop());
const page = (id) => R.pages.find(p => p.id === id);

// ---------- N1: every old section, written down here (not read from the new code) ----------
const OLD = ['header', 'Access', 'Diagnostics', 'Emergency STOP', 'Alerts', 'Whiteboard & TV', 'Connection requests', 'Connected clients', 'Recent activity', 'Errors', 'Tilladelser', 'Chats'];
check('N1 NavigationLogic\'s list of the old sections is that list', J(R.formSections) === J(OLD), R.formSections.join(','));
const placed = [...R.alwaysShown, ...R.pages.flatMap(p => p.sections)];
check('N1 every old section is placed exactly once: on one page, or above every page', OLD.every(s => placed.filter(x => x === s).length === 1) && placed.length === OLD.length, placed.join(','));
const WHERE = { header: 'bar', Access: 'bar', 'Emergency STOP': 'bar', 'Connection requests': 'nu', Chats: 'nu', 'Connected clients': 'forbindelser',
  'Whiteboard & TV': 'tavle', Alerts: 'fejl', Errors: 'fejl', Diagnostics: 'fejl', Tilladelser: 'mere', 'Recent activity': 'fejl' };
const where = (s) => R.alwaysShown.includes(s) ? 'bar' : R.pages.find(p => p.sections.includes(s))?.id;
check('N1 each section is where the table says: header, Access (Remote, terminal - F13-F16) and STOP above every page; requests and chats on «Nu» (question 3); Tilladelser under «Mere»; (A2) the activity on «Fejl og advarsler», as its tab «Alle kald»',
  OLD.every(s => where(s) === WHERE[s]), OLD.map(s => `${s}:${where(s)}`).join(' · '));

// ---------- N2 ----------
check('N2 the sidebar, in the table\'s order: Nu · Forbindelser · Tavle & TV · Fejl og advarsler · Mere', R.pages.map(p => p.title).join(' · ') === 'Nu · Forbindelser · Tavle & TV · Fejl og advarsler · Mere', R.pages.map(p => p.title).join(' · '));
const OLD_PAGES = ['oversigt', 'forbindelser', 'tilladelser', 'chats', 'tavle', 'aktivitet', 'fejl'];
const OLD_SECTIONS = { oversigt: ['Access'], forbindelser: ['Connection requests', 'Connected clients'], tilladelser: ['Tilladelser'], chats: ['Chats'], tavle: ['Whiteboard & TV'], aktivitet: ['Recent activity'], fejl: ['Alerts', 'Errors', 'Diagnostics'] };
check('N2 each of the SEVEN old pages lives on exactly ONE of the five: Oversigt and Chats og kø -> Nu, Tilladelser -> Mere, Aktivitet -> Fejl og advarsler (A2: the tab «Alle kald»), the rest by their name',
  J(R.oldPages.map(p => p.id)) === J(OLD_PAGES) && R.oldPages.every(p => R.pages.some(n => n.id === p.now))
  && J(Object.fromEntries(R.oldPages.map(p => [p.id, p.now]))) === J({ oversigt: 'nu', forbindelser: 'forbindelser', tilladelser: 'mere', chats: 'nu', tavle: 'tavle', aktivitet: 'fejl', fejl: 'fejl' }), J(R.oldPages));
check('N2 ...and what each old page held is on its new page, or above every page (Access), or on «Nu» (the requests, question 3)',
  OLD_PAGES.every(id => OLD_SECTIONS[id].every(s => { const w = where(s), to = R.oldPages.find(p => p.id === id).now; return w === to || w === 'bar' || (s === 'Connection requests' && w === 'nu'); })));

// ---------- N3 ----------
check('N3 the request count: open requests only - not decided and not expired', R.count.none === 0 && R.count.oneOpen === 1 && R.count.decided === 0 && R.count.expired === 0 && R.count.mixed === 2, J(R.count));
check('N3 (question 3) a NEW request moves the panel to «Nu» from EVERY page', R.pages.every(p => R.goes[`${p.id}+1`] === 'nu'), J(R.goes));
check('N3 ...and no new request leaves the page alone', R.pages.every(p => R.goes[`${p.id}+0`] === p.id));

// ---------- the source ----------
const src = (f) => readFileSync(join(SRC, f), 'utf8');
const app = src('App.swift'), sup = src('Support.swift'), cq = src('ChatsQueue.swift'), nav = src('NavigationLogic.swift'), iv = src('IssuesView.swift'), ov = src('Overview.swift'), sk = src('Skubport.swift');
const all = readdirSync(SRC).filter(f => f.endsWith('.swift')).map(src).join('\n'), code = all.replace(/\/\/.*$/gm, '');
const fn = (s, sig) => { const i = s.indexOf(sig); if (i < 0) return ''; let d = 0, j = s.indexOf('{', i); for (let k = j; k < s.length; k++) { if (s[k] === '{') d++; if (s[k] === '}' && --d === 0) return s.slice(i, k + 1); } return ''; };
const body = app.slice(app.indexOf('    var body: some View {\n        NavigationSplitView'), app.indexOf('    /// F2: the sidebar\'s two numbers'));
const detail = body.slice(body.indexOf('} detail: {'));
const form = detail.slice(detail.indexOf('Form {'));
const bar = fn(app, '@ViewBuilder private var alwaysBar');
const header = fn(app, '@ViewBuilder private var header');
const nowView = cq.slice(cq.indexOf('struct NowView: View'));
const clients = fn(app, '@ViewBuilder private var clients');
const wbRows = fn(app, '@ViewBuilder private var whiteboardRows');

// ---------- N4 ----------
check('N4 (F17) the Oversigt cards are gone - no overviewCards, no AreaCounts, no «Områder» anywhere in the panel', !/overviewCards|AreaCounts|OverviewCard\b|"Områder"/.test(code));
check('N4 «Nu» shows the things themselves: the presses first (currentNowTaps), then the chats that wait (NÆSTE on the first), in ONE section «Venter på dig»',
  /ForEach\(taps\) \{ tap\(\$0\) \}\s*ForEach\(g\.waiting\) \{ c in waitingRow\(c, next: c\.id == g\.next\?\.id, common\) \}/.test(nowView) && /Text\(L\("Venter på dig"\)\)/.test(nowView), nowView.slice(0, 200));

// ---------- N5 ----------
check('N5 the panel is a NavigationSplitView: a sidebar List of every page with the selection and its number',
  /NavigationSplitView \{\s*let counts = pageCounts\s*List\(PanelPage\.allCases, selection: \$nav\.selection\)/.test(body) && /\.badge\(sidebarBadge\(p, counts\)\)/.test(body) && /\.tag\(p\)/.test(body));
check('N5 STOP stands ABOVE the page that changes: the detail draws alwaysBar before the Form, and the Form (the page) has no STOP',
  /VStack\(spacing: 0\) \{\s*alwaysBar\s*Divider\(\)\s*Form \{/.test(detail) && !/emergencyStop|alwaysBar/.test(form), detail.slice(0, 200));
check('N5 ...the bar: the header, then the same STOP button (role destructive, panel.emergencyStop(), red, large) and ONE line under it (F12)',
  /^\s*header$/m.test(bar) && /Button\(role: \.destructive\) \{ panel\.emergencyStop\(\) \}/.test(bar) && /Label\("Emergency STOP", systemImage: "stop\.circle\.fill"\)/.test(bar) && /\.buttonStyle\(\.solid\(stopRed, large: true\)\)/.test(bar)
  && /Text\(L\("Slukker Remote og terminal, sletter alle logins og stopper job og tunnel\. Tavlerne bliver gemt\."\)\)/.test(bar) && !/Turns remote access|Stops all AI access/.test(bar));
// 2/12 (the owner, review fund 13 and 14): STOP and the approve buttons were nearly invisible while the panel's window was not the
// active one - `.borderedProminent` (and `.tint`) draw their colour only in the key window. And Touch ID came only after a click into it.
{ const all = readdirSync(SRC).filter(f => f.endsWith('.swift')).map(f => [f, src(f)]);
  const prominent = all.filter(([, c]) => c.split('\n').some(l => /\.borderedProminent/.test(l.replace(/\/\/.*$/, '')))).map(([f]) => f);
  const solid = (() => { try { return src('SolidButton.swift'); } catch { return ''; } })(), pan = src('Panel.swift');   // absent before the fix: a DUMP, not a crash
  check('N5c (review 13) no button in the panel uses .borderedProminent; STOP, approve, «Fjern og spørg igen» and the push approve use the fixed-colour style',
    prominent.length === 0 && /\.buttonStyle\(\.solid\(stopRed, large: true\)\)/.test(app) && /\.buttonStyle\(\.solid\(approveBlue\)\)\.disabled\(!panel\.hasKey\)/.test(app)
      && /Button\(L\("Fjern og spørg igen"\)\) \{ a\.confirmFix\(p\.id\) \}\.buttonStyle\(\.solid\(approveBlue\)\)/.test(ov) && /\.buttonStyle\(\.solid\(approveBlue\)\)/.test(sk), prominent.join(', '));
  check('N5c ...the style\'s colours are fixed sRGB values, never the tint or the accent colour (both turn grey in a window that is not active)',
    /let stopRed = Color\(\.sRGB, red: [\d.]+, green: [\d.]+, blue: [\d.]+, opacity: 1\)/.test(solid) && /let approveBlue = Color\(\.sRGB, /.test(solid)
      && /\.background\(shape\.fill\(color/.test(solid) && /\.foregroundStyle\(Color\.white\)/.test(solid) && !/\.tint|accentColor|\.borderedProminent\)/.test(solid.replace(/\/\/\/.*$/gm, '')));
  const auth = pan.slice(pan.indexOf('func authenticate('), pan.indexOf('ctx.evaluatePolicy(', pan.indexOf('func authenticate(')));
  check('N5d (review 14) Touch ID: authenticate makes the panel active and its window key BEFORE it asks, and only there - a new request still never activates the panel by itself',
    /NSApp\.activate\(ignoringOtherApps: true\)/.test(auth) && /makeKeyAndOrderFront\(nil\)/.test(auth)
      && all.filter(([f]) => f !== 'Panel.swift').every(([, c]) => !/activate\(ignoringOtherApps: true\)/.test(c)) && (pan.match(/activate\(ignoringOtherApps: true\)/g) || []).length === 1, auth.slice(-300)); }
// 24/12-2026: a request has to bring the window back, also when it is hidden or ordered out. The panel's own Opener.front() is compiled
// into a small app with one invisible window; Opener.show() is not called here, so the test never takes the focus from the person at the Mac.
check('N5e the window is found by its title alone - nowhere by canBecomeMain, which is false for a window that is minimised, hidden or ordered out', !/canBecomeMain/.test(code), (code.match(/.*canBecomeMain.*/) || [''])[0].trim());
{ const W = join(BASE, 'window-harness'), wsrc = join(BASE, 'window-harness.swift');
  writeFileSync(wsrc, `import AppKit
${fn(sup, '@MainActor enum Opener')}
@main @MainActor struct WindowHarness {
    static func turn(_ s: Double) { RunLoop.main.run(until: Date(timeIntervalSinceNow: s)) }
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        app.finishLaunching()
        let w = NSWindow(contentRect: NSRect(x: 40, y: 40, width: 60, height: 40), styleMask: [.titled, .miniaturizable, .closable], backing: .buffered, defer: false)
        w.title = "Computer MCP Remote"; w.alphaValue = 0; w.ignoresMouseEvents = true; w.isReleasedWhenClosed = false
        w.orderFrontRegardless(); turn(0.3)
        var out = ["shown": w.isVisible]
        w.orderOut(nil); turn(0.3); out["outBefore"] = w.isVisible; out["movesBefore"] = w.collectionBehavior.contains(.moveToActiveSpace)
        Opener.front(); turn(0.3); out["outAfter"] = w.isVisible; out["movesAfter"] = w.collectionBehavior.contains(.moveToActiveSpace)
        app.hide(nil); turn(0.6); out["hiddenBefore"] = app.isHidden
        Opener.front(); turn(0.6); out["hiddenAfter"] = app.isHidden; out["hiddenVisible"] = w.isVisible
        print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), encoding: .utf8)!)
    }
}
`);
  execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
    '-module-cache-path', join(BASE, 'swift-cache'), '-o', W, wsrc], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 300_000 });
  const w = JSON.parse(execFileSync(W, [], { encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop());
  check('N5e (the setup) the window was on the screen, then ordered out, and the app was then hidden', w.shown === true && w.outBefore === false && w.hiddenBefore === true, J(w));
  check('N5e Opener.front() brings back a window that was ordered out', w.outAfter === true, J(w));
  check('N5e ...and the window of a hidden app', w.hiddenAfter === false && w.hiddenVisible === true, J(w));
  // Measured 24/12-2026 with an own window on a desktop that was not shown: without .moveToActiveSpace it stayed there, with it it was shown, and no desktop switched.
  check('N5e Opener.front() lets the window come to the desktop that is shown (it did not before the call)', w.movesBefore === false && w.movesAfter === true, J(w));
  check('N5e Opener.show() uses front()', /NSApp\.activate\(\)\s*front\(\)/.test(fn(sup, 'static func show()'))); }
// 22/12-2026 (SR12): the welcome sheet covers the bar, so the sheet carries the same STOP. Counted per file: a STOP lost in one place and doubled in another is still red.
const stops = readdirSync(SRC).filter(f => f.endsWith('.swift')).map(f => [f, (src(f).replace(/\/\/.*$/gm, '').match(/panel\.emergencyStop\(\)/g) || []).length])
  .filter(([, n]) => n > 0).map(([f, n]) => `${f}:${n}`).sort().join(',');
check('N5 exactly two STOP buttons: the bar in App.swift and the welcome sheet that covers it in Velkomst.swift (not lost, not doubled)', stops === 'App.swift:1,Velkomst.swift:1', stops);
check('N5 (F13, F4, F5, F14-F16) the header holds the state, the Remote switch, the address with «Kopiér», the terminal\'s line, the line for a platform without a connection and «running outside this panel»',
  /Toggle\(isOn: Binding\(get: \{ panel\.remoteOn \}, set: \{ panel\.setRemote\(\$0\) \}\)\) \{ Text\(L\("Remote"\)\)/.test(header) && /if let url = shownAddress/.test(header) && /copyToPasteboard\(url\)/.test(header)
  && /terminalTopLine\(/.test(header) && /terminalWithoutRowLine\(panel\.terminalWithoutRow\.count\)/.test(header) && /Button\(L\("Slå fra"\)\) \{ panel\.terminalOffWithoutRow\(\) \}/.test(header)
  && /if panel\.externalGateway/.test(header) && /panel\.snap\.tunnelError/.test(header) && /panel\.snap\.controlError/.test(header) && /if let n = panel\.notice/.test(header));
check('N5 (F4) the address is connectAddress\'s - the live one, or the fixed one from config.json while Remote is off', /connectAddress\(liveMcpUrl: panel\.snap\.mcpUrl, liveFresh: panel\.snap\.fresh, tunnel: TunnelConfigStore\.shared\.current\(\)\)\.url/.test(app));
check('N5 (F6) «Remote access is off.» and «Starting the gateway and tunnel…» are gone (the state and the switch say it)', !/Remote access is off\.|Starting the gateway and tunnel/.test(code));
check('N5 the page draws its sections by name; «Nu» and «Fejl og advarsler» as one view each; every other section name has its case in App.swift',
  /if nav\.page == \.nu \{ NowView\(\) \} else if nav\.page == \.fejl \{ IssuesView\(\) \} else \{ ForEach\(nav\.page\.sections, id: \\\.self\) \{ section\(\$0\) \} \}/.test(form)
  && R.pages.filter(p => !p.merged).flatMap(p => p.sections).every(s => app.includes(`case "${s}":`)) && J(R.pages.filter(p => p.merged).map(p => p.id)) === J(['nu', 'fejl']));
check('N5 a new request switches the page: RequestNotifier calls PanelNav.newRequests after Opener.show() (connections and pushes), and newRequests uses pageForNewRequests',
  (sup.match(/Opener\.show\(\)\s*PanelNav\.shared\.newRequests\(1\)/g) || []).length === 2 && /func newRequests\(_ n: Int\) \{ selection = pageForNewRequests\(current: page, newRequests: n\) \}/.test(app));
check('N5 «Nu» is the start page', /@Published var selection: PanelPage\? = PanelPage\(rawValue: ProcessInfo\.processInfo\.environment\["CMCP_PANEL_START_PAGE"\] \?\? ""\) \?\? \.nu/.test(app) && /var page: PanelPage \{ selection \?\? \.nu \}/.test(app));
check('N5 no .navigationTitle (the window keeps «Computer MCP Remote», which Opener.show() looks for)', !/\.navigationTitle\(/.test(code) && /Window\("Computer MCP Remote", id: "main"\)/.test(app) && /\$0\.title == "Computer MCP Remote"/.test(sup));
const actions = ['panel.setRemote($0)', 'panel.setTerminal(c, on: $0, hours: hoursFor[c.id] ?? 2)', 'copyToPasteboard(url)', 'wb.restart()', 'wb.openEditor()', 'panel.deny(r)', 'panel.approve(r, choice: c)', 'panel.revoke(c)', 'panel.setKeep(c, $0)', 'panel.terminalOffWithoutRow()'];
check('N5 #871: every old action is still in the panel - Remote, Terminal, Copy, Start/Restart and Open board, Deny/Approve, Revoke, keep, terminal off without a connection', actions.every(a => app.includes(a)), actions.filter(a => !app.includes(a)).join(', '));
check('N5 (F48-F50) under «Mere» › Tilladelser: «Hvorfor står der Computer MCP Remote?» and «Apps Computer MCP må styre» are folds; (A2) the activity is the tab «Alle kald» in IssuesView, no longer a fold under «Mere»',
  /DisclosureGroup\(L\("Hvorfor står der Computer MCP Remote\?"\)\)/.test(ov) && /DisclosureGroup\(L\("Apps Computer MCP må styre"\)\)/.test(ov)
  && !/case "Recent activity":/.test(app) && /struct AllCallsView: View/.test(iv) && /L\("Seneste kald \(\\\(all\.count\), højst 50\)"\)/.test(iv) && /L\("Ingen kald fra AI'erne endnu\."\)/.test(iv));

// ---------- N6 ----------
check('N6 the sidebar\'s numbers: «Nu» and «Fejl og advarsler» only (F2)', J(R.badgesBusy) === J({ fejl: 7, forbindelser: 0, mere: 0, nu: 6, tavle: 0 }) && Object.values(R.badgesNone).every(n => n === 0), J(R.badgesBusy));
check('N6 ...«Nu»\'s number is everything in «Venter på dig» - the presses (the same call the page draws), the chats that wait, the open chats outside the queue that wait',
  /now: nowBadge\(taps: currentNowTaps\(\)\.count, waitingChats: store\.loaded \? q\.waiting\.count : 0, outsideWaiting: q\.outsideWaiting\.count\)/.test(app) && /issues: issues\.badge/.test(app) && /taps = currentNowTaps\(\)/.test(nowView), 'App.swift skal kalde nowBadge(taps: currentNowTaps().count, waitingChats: …, outsideWaiting: …) og issues.badge, og NowView skal have taps = currentNowTaps(): mindst ét af de tre står ikke i kilden');
check('N6 the window keeps the signals current on every page: .diagRefresh, .overviewRefresh and the alerts\' tick sit on the NavigationSplitView',
  /\.formStyle\(\.grouped\)\s*\}[^{}]*\}\s*\.diagRefresh\(diag\)\s*\.overviewRefresh\(store\)\s*\.onAppear \{ alerts\.refresh\(\) \}\s*\.onReceive\(Self\.alertTick\)/.test(body.replace(/\/\/.*$/gm, '')), 'PanelView.body skal i denne rækkefølge have .formStyle(.grouped), .diagRefresh(diag), .overviewRefresh(store), .onAppear { alerts.refresh() } og .onReceive(Self.alertTick) på NavigationSplitView: rækkefølgen er brudt');
check('N6 ...IssuesView only shows DiagStore (no load of its own), and DiagStore keeps #234\'s rules (60 s while seen, again after 30 s)',
  /@ObservedObject private var diag = DiagStore\.shared/.test(iv) && !/onAppear|onReceive|\.load\(/.test(iv)
  && /Timer\.publish\(every: 60/.test(sup.slice(sup.indexOf('final class DiagStore'))) && /func stale\(\) -> Bool \{ Date\(\)\.timeIntervalSince\(loadedAt\) > 30 \}/.test(sup), 'IssuesView skal vise DiagStore.shared uden onAppear, onReceive eller .load(, og DiagStore skal have Timer.publish(every: 60 og stale() efter 30 sekunder: mindst ét af dem er brudt');

// ---------- N7 (lav 8) ----------
const W = R.window;
check('N7 a new request with no «Giv adgang» standing: the window comes now', W['1|false|false'].show === true && W['1|false|false'].held === false);
check('N7 ...while a «Giv adgang» stands: held (not shown), and shown at the first tick after it is over', W['1|false|true'].show === false && W['1|false|true'].held === true
  && W['0|true|true'].show === false && W['0|true|true'].held === true && W['0|true|false'].show === true && W['0|true|false'].held === false, J(W));
check('N7 ...nothing new, nothing held: nothing happens', W['0|false|false'].show === false && W['0|false|false'].held === false && W['0|false|true'].show === false);
check('N7 RequestNotifier: the notification for every new request first (never held), then requestWindow with PermActions.grantInProgress decides Opener.show + «Nu»',
  /post\([^\n]*\n\s*\}\s*(\/\/[^\n]*\s*)?let w = requestWindow\(newRequests: new, held: held, grantInProgress: OverviewStore\.shared\.actions\.grantInProgress\)\s*held = w\.held\s*if w\.show \{\s*Opener\.show\(\)/.test(fn(sup, '    func check(')), fn(sup, '    func check(').slice(0, 600));

// ---------- N8 ----------
check('N8 STOP is unconditional: no if/switch/?:, no .hidden/.opacity/.disabled and no page test inside the bar; the detail draws the bar first, outside any branch',
  !/\bif\b|\bswitch\b|\?|\.hidden\b|\.opacity\(|\.disabled\(|nav\./.test(bar.replace(/"[^"]*"/g, '""')) && /\} detail: \{\s*VStack\(spacing: 0\) \{\s*alwaysBar\s*Divider\(\)/.test(body), bar.slice(0, 300));

// ---------- N9 ----------
check('N9 the old pages are no pages any more (gone, not hidden): no case for Oversigt, Tilladelser, Chats og kø or Aktivitet',
  !/case \.oversigt|case \.tilladelser|case \.chats\b|case \.aktivitet|case \.fejlfinding|case \.advarsler/.test(nav) && J(R.pages.map(p => p.id)) === J(['nu', 'forbindelser', 'tavle', 'fejl', 'mere']));

// ---------- N10: the click table ----------
// «I dag»: 0.5.4 (dfbc9d7), read in its App.swift: the start page was «Oversigt» (Remote and the switch for a platform without a
// connection were there); a new request jumped to «Forbindelser»; HIGH stood on «Fejl og advarsler»; the board started on «Tavle & TV»;
// a permission was granted on «Tilladelser». [from the start page, from the worst page]
const BEFORE = { emergencyStop: [1, 1], remote: [1, 2], approveConnection: [1, 1], decidePush: [1, 1], seeHighAlert: [1, 1], acknowledgeAlerts: [2, 2],
  terminalOffWithoutConnection: [1, 2], terminalOn: [2, 2], revoke: [2, 2], startBoard: [2, 2], grantPermission: [2, 2], purgeBoard: [4, 4] };
// «Efter» in the table (from the start page; «1 fra hver side» = 1 from every page too)
const AFTER = { emergencyStop: 1, remote: 1, approveConnection: 1, decidePush: 1, seeHighAlert: 0, acknowledgeAlerts: 2, terminalOffWithoutConnection: 1, terminalOn: 2, revoke: 2, startBoard: 1, grantPermission: 1, purgeBoard: 4 };
const EVERY_PAGE = ['emergencyStop', 'remote', 'terminalOffWithoutConnection', 'approveConnection', 'decidePush'];
const pagesIds = R.pages.map(p => p.id);
const measured = Object.fromEntries(R.actions.map(a => { const c = R.clicks[a]; return [a, { start: c.nu, worst: Math.max(...pagesIds.map(p => c[p])), place: c.place }]; }));
console.log('\nKLIK-TABELLEN (tryk før Touch ID)\n| Handling | I dag (start / værst) | Efter, målt (start / værst) | Tabellens «Efter» | Sted |');
for (const a of R.actions) console.log(`| ${a} | ${BEFORE[a].join(' / ')} | ${measured[a].start} / ${measured[a].worst} | ${AFTER[a]} | ${measured[a].place} |`);
console.log('');
check('N10 every one of the table\'s 12 presses is placed', J(R.actions) === J(Object.keys(AFTER)) && R.actions.every(a => measured[a].place !== 'none'), J(R.actions));
check('N10 the measured presses from the start page are the table\'s «Efter»', R.actions.every(a => measured[a].start === AFTER[a]), R.actions.filter(a => measured[a].start !== AFTER[a]).map(a => `${a}: ${measured[a].start}≠${AFTER[a]}`).join(', '));
check('N10 «1 fra hver side»: STOP, Remote and the switch for a platform without a connection - and a request (the window jumps to «Nu»)', EVERY_PAGE.every(a => measured[a].worst === 1), EVERY_PAGE.map(a => `${a}:${measured[a].worst}`).join(', '));
check('N10 nothing takes more presses than in 0.5.4 - from the start page nor from the worst page', R.actions.every(a => measured[a].start <= BEFORE[a][0] && measured[a].worst <= BEFORE[a][1]),
  R.actions.filter(a => !(measured[a].start <= BEFORE[a][0] && measured[a].worst <= BEFORE[a][1])).join(', '));
// each place bound to the source that draws it
const tapFn = fn(cq, '@ViewBuilder private func tap(');
const req = app.slice(app.indexOf('struct ConnectRequestView: View'), app.indexOf('/// (#1200) What the panel shows for the board'));
const bind = {
  emergencyStop: /panel\.emergencyStop\(\)/.test(bar),
  remote: /panel\.setRemote\(\$0\)/.test(header) && !/setRemote/.test(form),
  terminalOffWithoutConnection: /panel\.terminalOffWithoutRow\(\)/.test(header),
  approveConnection: /case \.connect:\s*if let r = panel\.snap\.pending\.first\(where: \{ \$0\.id == t\.ref \}\) \{ ConnectRequestView\(r: r\) \}/.test(tapFn) && /panel\.approve\(r, choice: c\)/.test(req) && R.goes['mere+1'] === 'nu',
  decidePush: /case \.push:\s*if let r = skub\.open\.first\(where: \{ \$0\.id == t\.ref \}\) \{ PushRequestView\(r: r\) \}/.test(tapFn) && /skub\.approve\(r\)/.test(sk) && /skub\.deny\(r\)/.test(sk),
  seeHighAlert: /case \.alert:\s*if let a = currentIssues\(\)\.highAlerts\.first/.test(tapFn) && /Text\(a\.summary/.test(tapFn),
  startBoard: /case \.board:[\s\S]*Button\(L\("Start tavlen"\)\) \{ wb\.restart\(\) \}/.test(tapFn),
  grantPermission: /case \.permission:\s*if let p = store\.perms\.first\(where: \{ \$0\.id == t\.ref \}\) \{ PermissionRowView\(p: p\) \}/.test(tapFn) && /case \.grant: Button \{ a\.grant\(p\.id\) \}/.test(fn(ov, 'struct PermissionRowView')),
  acknowledgeAlerts: /alerts\.acknowledgeAll\(\)/.test(iv),
  terminalOn: /panel\.setTerminal\(c, on: \$0/.test(clients) && where('Connected clients') === 'forbindelser',
  revoke: /Button\(L\("Fjern adgang"\), role: \.destructive\) \{ panel\.revoke\(c\) \}/.test(clients) && where('Connected clients') === 'forbindelser',
  purgeBoard: /Button\(L\("Papirkurv…"\)\) \{ PurgeStore\.shared\.open\(\); showTrash = true \}/.test(wbRows) && /store\.ask\(b\)/.test(app) && /store\.confirm\(\)/.test(app) && where('Whiteboard & TV') === 'tavle',
};
check('N10 each place is bound to the source that draws it: the bar (STOP, Remote, terminal off), «Nu»\'s presses (request, push, HIGH, board, permission), «Fejl og advarsler», «Forbindelser», «Tavle & TV»',
  Object.values(bind).every(Boolean) && Object.keys(bind).length === 12, Object.entries(bind).filter(([, v]) => !v).map(([k]) => k).join(', '));

rmSync(BASE, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
