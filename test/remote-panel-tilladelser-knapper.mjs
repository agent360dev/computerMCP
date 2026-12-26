// «Tilladelser» med ét tryk (ejeren 19/11: «det skal ind i dashboardet i appen, så jeg ikke skal gå hele vejen igennem
// indstillinger hver gang»). The panel's own remote-panel/Sources/PermissionLogic.swift is compiled with a stand-in for macOS
// (test/remote-panel-tilladelser-harness.swift) and measured:
//   K1 which state gives which button: on = tick, off = «Giv adgang», older build = «Ret», Screen Recording given but not yet
//      in use = «Genstart panelet»; unknown with nothing measured = no button (never green)
//   K2 «Giv adgang» asks macOS (AXIsProcessTrustedWithOptions prompt / CGRequestScreenCaptureAccess) and opens the right page
//      in System Settings only when no dialog came
//   K3 «Ret» resets nothing before the confirmation; then exactly `tccutil reset <Accessibility|ScreenCapture>
//      dk.agent360.computer-mcp.remote` (never All, never another app) and asks again; a refusal is said honestly
//   K4 «Genstart panelet» opens the panel again from where it lies, then quits (the Cmd-Q way) - not without the waiter
//   K5 every press asks the overview to read again now (not at the next 60-s tick)
//   K6 the source: the real macOS calls sit in MacPermSystem, the restart is NSApp.terminate (applicationWillTerminate, not
//      Emergency STOP), the view shows the confirmation text, and no `tccutil reset All` anywhere in the panel
//   review r1:
//   K7 (middel 2) a gateway «no» from before the panel started, or with Remote access off, does not offer «Genstart panelet»
//      again: the panel's own «given» counts («givet - gatewayen måler igen, når Remote access slås til»)
//   K8 (lav 3) «Ret» succeeds only on exit 0 AND «Successfully reset» on stdout - the panel's real runTccutil, run against
//      stand-in tccutil scripts, keeps stdout and shows tccutil's words (also stderr at exit 0)
//   K9 (lav 4) «Ret» only from the app in Programmer (or live/build), signed with the panel's fixed identity, with the same
//      designated requirement as build.sh's build; the panel's real Security reading measured against `codesign -d -r-`
//   K10 (lav 8) «Giv adgang» says it stands until its 1.5-s look is done (RequestNotifier holds the window meanwhile)
//   K11 (info 9) «Genstart panelet»'s text says Remote access goes off as at Cmd-Q and ChatGPT may have to be approved again
// No real TCC: tccutil is never run, nothing is asked of macOS, System Settings is never opened (the stand-in records calls).
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, appendFileSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the panel's Danish texts (English: test/i18n-panel.mjs)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'ptk-')));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };

// stand-ins in a temp folder: tccutil scripts (never the real one) and three small bundles for the Security reading
const FX = join(BASE, 'fx'); mkdirSync(FX);
const script = (name, body) => { writeFileSync(join(FX, name), `#!/bin/sh\n${body}\n`); chmodSync(join(FX, name), 0o755); };
script('tcc-ok', 'echo "Successfully reset Accessibility approval status for $3"; exit 0');
script('tcc-stderr0', 'echo "tccutil: No such bundle identifier \\"$3\\": The operation couldn\'t be completed." >&2; exit 0');
script('tcc-exit1', 'echo "Successfully reset Accessibility approval status for $3"; echo "tccutil: Failed to reset Accessibility" >&2; exit 1');
script('tcc-silent', 'exit 0');
const bundle = (name) => {
  const app = join(FX, `${name}.app`); mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
  execFileSync('/bin/cp', ['/usr/bin/true', join(app, 'Contents', 'MacOS', 'x')]);
  writeFileSync(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>dk.agent360.proeve.${name}</string><key>CFBundleExecutable</key><string>x</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
  return app;
};
const adhoc = bundle('adhoc'); execFileSync('codesign', ['-s', '-', '--force', adhoc], { stdio: 'ignore' });
bundle('unsigned');
const tampered = bundle('tampered'); execFileSync('codesign', ['-s', '-', '--force', tampered], { stdio: 'ignore' });
appendFileSync(join(tampered, 'Contents', 'MacOS', 'x'), Buffer.from([0]));   // changed after signing
const codesignDR = (app) => { const r = spawnSync('codesign', ['-d', '-r-', app], { encoding: 'utf8' }); return ((r.stdout || '') + (r.stderr || '')).match(/designated => (.*)/)?.[1]?.trim() ?? null; };

const H = join(BASE, 'tilladelser-harness');
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
  '-o', H, join(SRC, 'PermissionLogic.swift'), join(SRC, 'ProcessRun.swift'), join(SRC, 'CodeIdentity.swift'), join(SRC, 'I18n.swift'), join(ROOT, 'test', 'remote-panel-tilladelser-harness.swift')], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 300_000 });
const R = JSON.parse(execFileSync(H, [FX], { encoding: 'utf8', timeout: 120_000 }).trim().split('\n').pop());
const T = (id, state, local, asked = false, g = 'fresh') => R.table[`${id}|${state}|${local}|${asked}|${g}`];
const btn = (v) => (v?.buttons || []).join(',');
const S = R.scenarios;
const calls = (k) => S[k].calls;
const AX = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';
const SC = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
const ID = 'dk.agent360.computer-mcp.remote';
const BUILD_AT = '/Users/x/computer-mcp-remote/remote-panel/build/Computer MCP Remote.app';   // the stand-in's live/build

// ---------- K1: the table ----------
for (const id of ['accessibility', 'screenRecording'])
  check(`K1 ${id}: gateway «on» = green tick, no button (whatever the panel measured)`, ['nil', 'true', 'false'].every(l => [false, true].every(a => T(id, 'on', l, a).ok === true && btn(T(id, 'on', l, a)) === '')));
check('K1 accessibility off = «Giv adgang»', T('accessibility', 'off', 'nil').ok === false && btn(T('accessibility', 'off', 'nil')) === 'grant' && btn(T('accessibility', 'off', 'false')) === 'grant');
check('K1 accessibility given to an older build = «Ret» (not «Giv adgang»: the old entry must go first)', T('accessibility', 'old-build', 'nil').ok === false && btn(T('accessibility', 'old-build', 'nil')) === 'fix' && btn(T('accessibility', 'old-build', 'false', true)) === 'fix');
check('K1 accessibility: the panel measures it given now = tick, even when the gateway\'s last probe said off/older build', ['off', 'old-build', 'unknown'].every(s => T('accessibility', s, 'true').ok === true && btn(T('accessibility', s, 'true')) === ''));
check('K1 screen off = «Giv adgang»; older build = «Ret»', btn(T('screenRecording', 'off', 'nil')) === 'grant' && btn(T('screenRecording', 'old-build', 'nil')) === 'fix' && T('screenRecording', 'off', 'nil').ok === false);
check('K1 screen given in macOS (panel measures yes) but the gateway says no = «Genstart panelet» only, still «mangler»',
  ['off', 'old-build'].every(s => T('screenRecording', s, 'true').ok === false && btn(T('screenRecording', s, 'true')) === 'restart' && /genstartes/.test(T('screenRecording', s, 'true').note)));
check('K1 screen asked in this run, macOS not (yet) saying yes = «Genstart panelet» + «Giv adgang» (the dialog only points to Settings)',
  ['off', 'old-build', 'unknown'].every(s => btn(T('screenRecording', s, 'false', true)) === 'restart,grant'));
check('K1 unknown and nothing measured = «ukendt», no button, never green', ['accessibility', 'screenRecording'].every(id => T(id, 'unknown', 'nil').ok === null && btn(T(id, 'unknown', 'nil')) === ''));
check('K1 unknown at the gateway, the panel measures no = «Giv adgang»; yes = tick', ['accessibility', 'screenRecording'].every(id => btn(T(id, 'unknown', 'false')) === 'grant' && T(id, 'unknown', 'true').ok === true));
check('K1 a row that is not a macOS permission (terminal) never gets a button', Object.entries(R.table).filter(([k]) => k.startsWith('terminal|')).every(([, v]) => v.buttons.length === 0 && v.ok === null));

// ---------- K2: «Giv adgang» ----------
check('K2 accessibility: asks macOS with the prompt, then - the panel kept the front, so no dialog - opens the Accessibility page',
  JSON.stringify(calls('grantAxNoDialog')) === JSON.stringify(['active=true', 'ax(prompt:true)', 'later(1.5)', 'active=true', `open ${AX}`]), JSON.stringify(calls('grantAxNoDialog')));
check('K2 ...the dialog came (the panel lost the front): System Settings is NOT opened on top of it', calls('grantAxDialog').includes('ax(prompt:true)') && !calls('grantAxDialog').some(c => c.startsWith('open ')) && /spørger nu/.test(S.grantAxDialog.message.accessibility), JSON.stringify(S.grantAxDialog));
check('K2 ...already trusted: nothing opened, says so', !calls('grantAxAlready').some(c => c.startsWith('open ') || c.startsWith('later')) && /har adgang/.test(S.grantAxAlready.message.accessibility));
check('K2 screen: CGRequestScreenCaptureAccess, then the Screen Recording page when no dialog came - and the text says to restart after',
  JSON.stringify(calls('grantScreenNoDialog')) === JSON.stringify(['active=true', 'screenRequest', 'later(1.5)', 'active=true', `open ${SC}`]) && /Genstart panelet/.test(S.grantScreenNoDialog.message.screenRecording), JSON.stringify(S.grantScreenNoDialog));
check('K2 ...dialog came: not opened', calls('grantScreenDialog').includes('screenRequest') && !calls('grantScreenDialog').some(c => c.startsWith('open ')));
check('K2 ...pressed while the panel was not in front: the page is opened (no way to see a dialog)', calls('grantPanelBehind').includes(`open ${SC}`));
check('K2 ...System Settings could not be opened: said, with the path', /kunne ikke åbnes/.test(S.grantOpenFails.message.accessibility) && /Tilgængelighed/.test(S.grantOpenFails.message.accessibility));
check('K2 «Giv adgang» marks the permission as asked in this run (the screen row then offers the restart)', S.grantScreenNoDialog.asked.includes('screenRecording') && S.grantAxNoDialog.asked.includes('accessibility'));
check('K2 a non-permission id does nothing at all', calls('grantUnknownId').length === 0 && S.grantUnknownId.changes.length === 0);

// ---------- K3: «Ret» ----------
check('K3 «Ret» alone shows the confirmation and resets NOTHING', S.fixAskOnly.confirming === 'accessibility' && !calls('fixAskOnly').some(c => c.startsWith('tccutil')), JSON.stringify(S.fixAskOnly));
check('K3 «Annullér»: nothing reset, and a confirm after it does nothing', !calls('fixCancel').some(c => c.startsWith('tccutil')) && S.fixCancel.confirming === null);
check('K3 confirmed (Accessibility): exactly `tccutil reset Accessibility dk.agent360.computer-mcp.remote`, then the same question as «Giv adgang»',
  JSON.stringify(calls('fixConfirmAx')) === JSON.stringify([`dr ${BUILD_AT}`, `tccutil reset Accessibility ${ID}`, 'active=true', 'ax(prompt:true)', 'later(1.5)', 'active=true', `open ${AX}`]), JSON.stringify(calls('fixConfirmAx')));
check('K3 confirmed (Screen Recording): `tccutil reset ScreenCapture <panel>`, then CGRequestScreenCaptureAccess', calls('fixConfirmScreen').filter(c => c.startsWith('tccutil')).join('|') === `tccutil reset ScreenCapture ${ID}` && calls('fixConfirmScreen').includes('screenRequest') && S.fixConfirmScreen.asked.includes('screenRecording'));
check('K3 never All, never another app: only the two services for this bundle id; a build under another id resets nothing',
  JSON.stringify(R.resetArgs.ax) === JSON.stringify(['reset', 'Accessibility', ID]) && JSON.stringify(R.resetArgs.screen) === JSON.stringify(['reset', 'ScreenCapture', ID])
  && R.resetArgs.all === null && R.resetArgs.otherApp === null && R.resetArgs.noId === null && !calls('fixWrongBundle').some(c => c.startsWith('tccutil')) && /Intet er ændret/.test(S.fixWrongBundle.message.accessibility)
  && !calls('fixUnknownId').some(c => c.startsWith('tccutil')), JSON.stringify(R.resetArgs));
check('K3 confirming another row than the one asked about resets nothing', !calls('fixOtherIdConfirm').some(c => c.startsWith('tccutil')));
check('K3 tccutil refused: said honestly (its own words), the page is opened for the hand route, macOS is NOT asked (the old entry is still there)',
  /ville ikke fjerne/.test(S.fixFails.message.accessibility) && /Failed to reset/.test(S.fixFails.message.accessibility) && calls('fixFails').includes(`open ${AX}`) && !calls('fixFails').includes('ax(prompt:true)'), JSON.stringify(S.fixFails));
check('K3 ...also an exit 0 with «No such bundle identifier» counts as refused, with its words', !calls('fixExit0ButFailed').includes('ax(prompt:true)') && /ville ikke fjerne/.test(S.fixExit0ButFailed.message.accessibility) && /No such bundle identifier/.test(S.fixExit0ButFailed.message.accessibility));
check('K8 (lav 3) ...and an exit 0 that says nothing is refused too (no «Successfully reset»)', !calls('fixExit0Silent').includes('ax(prompt:true)') && /ville ikke fjerne/.test(S.fixExit0Silent.message.accessibility), JSON.stringify(S.fixExit0Silent));
check('K8 (lav 3) what counts as a reset: exit 0 AND «Successfully reset» on stdout; exit 1 (even with the line), a failure line, an unknown bundle, silence or a time-out do not',
  R.resetOk.ok === true && [R.resetOk.exit1, R.resetOk.failedLine, R.resetOk.noBundle, R.resetOk.silent, R.resetOk.timeout].every(v => v === false), JSON.stringify(R.resetOk));
const TR = R.tccRuns || {};
check('K8 (lav 3, review mutant b) the panel\'s real runTccutil keeps tccutil\'s stdout: the stand-in that says «Successfully reset» on stdout and exits 0 counts as done',
  TR.ok?.ok === true && TR.ok?.status === 0 && /Successfully reset Accessibility approval status for dk\.agent360\.computer-mcp\.remote/.test(TR.ok?.stdout || ''), JSON.stringify(TR.ok));
check('K8 ...a «no» on stderr at exit 0 is a no, and its words reach the panel', TR.stderrExit0?.ok === false && TR.stderrExit0?.status === 0 && /No such bundle identifier/.test(TR.stderrExit0?.said || ''), JSON.stringify(TR.stderrExit0));
check('K8 ...exit 1 is a no even when stdout has the line; both streams\' words reach the panel', TR.exit1?.ok === false && TR.exit1?.status === 1 && /Failed to reset/.test(TR.exit1?.said || ''), JSON.stringify(TR.exit1));
check('K8 ...silence at exit 0, and a tccutil that cannot start, are a no', TR.silent?.ok === false && TR.missing?.ok === false && /kunne ikke starte/.test(TR.missing?.said || ''), JSON.stringify([TR.silent, TR.missing]));

// ---------- K9 (lav 4): which copy may «Ret» ----------
check('K9 the app in Programmer, signed with the fixed identity = the build\'s: the reset runs (and the build\'s requirement was read)', calls('fixConfirmAx').includes(`tccutil reset Accessibility ${ID}`) && calls('fixConfirmAx').some(c => c.startsWith('dr ') && c.includes('/remote-panel/build/')));
check('K9 ...the build in the live folder may also: the reset runs', calls('fixFromBuild').includes(`tccutil reset Accessibility ${ID}`), JSON.stringify(calls('fixFromBuild')));
for (const [k, why] of [['fixTmpCopy', /virker kun fra appen i Programmer/], ['fixAdHoc', /ikke signeret med panelets faste identitet/], ['fixUnsigned', /ingen gyldig signatur/],
  ['fixOtherCert', /passer ikke med live-mappens bygning/], ['fixNoBuild', /passer ikke med live-mappens bygning.*kunne ikke læses/]])
  check(`K9 ...${k}: nothing reset, macOS not asked, the reason said («Intet er ændret»)`, !calls(k).some(c => c.startsWith('tccutil') || c.startsWith('ax(') || c === 'screenRequest') && why.test(S[k].message.accessibility || '') && /Intet er ændret/.test(S[k].message.accessibility || ''), JSON.stringify(S[k]));
// delta-review lav C: a running panel replaced on disk by deploy-local reads no signature of its own (nil, like unsigned) -
// the restart is said first, the rebuild only after it - as Cmd-Q + open from Programmer: the «Ret» row has no
// «Genstart panelet» button (review r2 M3), so the text must not send the user to a button that is not there
check('K9 ...no own signature (nil: replaced on disk while running, or unsigned): the restart (Cmd-Q, open from Programmer) is said before the rebuild, and no button that the row lacks',
  /installeret, mens panelet kørte.*Cmd-Q.*Programmer.*build\.sh/.test(S.fixUnsigned?.message?.accessibility || '') && !/«Genstart panelet»/.test(S.fixUnsigned?.message?.accessibility || ''), JSON.stringify(S.fixUnsigned));
check('K9 the build app is found from Info.plist\'s gateway script (<repo>/mcp-server/remote/cli.js -> <repo>/remote-panel/build/...app)',
  R.buildAppPath.live === '/Users/me/computer-mcp-remote/remote-panel/build/Computer MCP Remote.app' && R.buildAppPath.none === null && R.buildAppPath.other === null, JSON.stringify(R.buildAppPath));
const D = R.dr || {};
const adhocCs = codesignDR(adhoc);
check('K9 the panel\'s real Security reading (CodeIdentity.swift) gives exactly `codesign -d -r-`\'s designated requirement for a signed bundle',
  typeof D.adhoc === 'string' && adhocCs !== null && D.adhoc === adhocCs && /^cdhash H"/.test(D.adhoc), JSON.stringify({ panel: D.adhoc, codesign: adhocCs }));
check('K9 ...an unsigned bundle, one changed after signing, and a missing one: nil (never a guess)', D.unsigned === null && D.tampered === null && D.missing === null, JSON.stringify(D));
check('K9 ...the running code\'s own requirement is read (this harness is ad hoc: cdhash) - so an ad-hoc panel is refused, never let through',
  typeof D.own === 'string' && /^cdhash H"/.test(D.own) && !D.own.startsWith(`identifier "${ID}"`), JSON.stringify(D.own));

// ---------- K7 (middel 2) after «Genstart panelet» ----------
check('K7 screen given (panel measures yes), the gateway\'s «no» is from before this panel started or Remote access is off: green, NO «Genstart panelet»',
  ['off', 'old-build'].every(st => ['beforePanelStart', 'remoteOff'].every(g => T('screenRecording', st, 'true', false, g).ok === true && btn(T('screenRecording', st, 'true', false, g)) === '')),
  JSON.stringify(['off', 'old-build'].map(st => [T('screenRecording', st, 'true', false, 'beforePanelStart'), T('screenRecording', st, 'true', false, 'remoteOff')])));
check('K7 ...with Remote off it says so: «givet - gatewayen måler igen, når Remote access slås til»', T('screenRecording', 'off', 'true', false, 'remoteOff').note === 'givet - gatewayen måler igen, når Remote access slås til', T('screenRecording', 'off', 'true', false, 'remoteOff').note);
check('K7 ...a «no» measured in THIS run (fresh) still gives «Genstart panelet»', btn(T('screenRecording', 'off', 'true', false, 'fresh')) === 'restart' && btn(T('screenRecording', 'old-build', 'true', true, 'fresh')) === 'restart');
check('K7 ...an old «no» with the panel measuring no is still «Giv adgang» / «Ret» (the age only lets the panel\'s own YES count)',
  ['beforePanelStart', 'remoteOff'].every(g => btn(T('screenRecording', 'off', 'false', false, g)) === 'grant' && btn(T('screenRecording', 'old-build', 'nil', false, g)) === 'fix' && btn(T('accessibility', 'old-build', 'false', false, g)) === 'fix'));
check('K7 which measurement is «fresh»: Remote on and measured at/after the panel\'s start; before it or none = beforePanelStart; Remote off = remoteOff',
  R.gatewayReading.remoteOff === 'remoteOff' && R.gatewayReading.before === 'beforePanelStart' && R.gatewayReading.none === 'beforePanelStart' && R.gatewayReading.after === 'fresh' && R.gatewayReading.same === 'fresh', JSON.stringify(R.gatewayReading));

// ---------- K10 (lav 8) ----------
check('K10 «Giv adgang» stands (grantInProgress) from the question until its 1.5-s look is done - then it is over',
  S.grantAxNoDialog.inProgressAtLater === true && S.grantAxNoDialog.inProgressBeforeLater === true && S.grantAxNoDialog.inProgressAfter === false
  && S.grantScreenDialog.inProgressBeforeLater === true && S.grantScreenDialog.inProgressAfter === false, JSON.stringify([S.grantAxNoDialog.inProgressAtLater, S.grantAxNoDialog.inProgressBeforeLater, S.grantAxNoDialog.inProgressAfter]));
check('K10 ...nothing stands when macOS already said yes, or for a non-permission', S.grantAxAlready.inProgressBeforeLater === false && S.grantUnknownId.inProgressBeforeLater === false);

// ---------- K11 (info 9) ----------
check('K11 «Genstart panelet»\'s text: Remote access goes off as at Cmd-Q, and the ChatGPT connection may have to be approved again',
  /Remote access slås fra som ved Cmd-Q/.test(R.restartNote) && /ChatGPT-forbindelsen kan skulle godkendes igen/.test(R.restartNote) && R.restartNote.includes('/Applications/Computer MCP Remote.app'), R.restartNote);

// ---------- K4: «Genstart panelet» ----------
check('K4 the waiter is started for the panel\'s own place and pid, THEN the panel quits', JSON.stringify(calls('restart')) === JSON.stringify(['relaunch /Applications/Computer MCP Remote.app pid=self', 'quit']), JSON.stringify(calls('restart')));
check('K4 the waiter could not start: the panel does NOT quit (it would not come back), and says so', !calls('restartFails').includes('quit') && /kunne ikke genstarte sig selv/.test(S.restartFails.message.screenRecording));
check('K4 not running as an app: nothing started, nothing quit', calls('restartNotApp').length === 0);

// ---------- K5: the status is read again at once ----------
check('K5 «Giv adgang», a done «Ret» and a refused «Ret» ask for a new reading at once (changed(true)); the confirmation only redraws',
  S.grantAxNoDialog.changes.includes(true) && S.fixConfirmAx.changes.includes(true) && S.fixFails.changes.includes(true) && S.grantAxAlready.changes.includes(true) && S.fixAskOnly.changes.join(',') === 'false');
check('K5 the panel\'s own measurement: Accessibility without the prompt, Screen Recording by preflight (never the request), nothing for other rows',
  JSON.stringify(calls('local')) === JSON.stringify(['ax(prompt:false)', 'ax=Optional(true)', 'screenPreflight', 'screen=Optional(false)', 'terminal=nil']), JSON.stringify(calls('local')));

// ---------- placement ----------
check('the panel says so when it does not run from Programmer (/Applications), and not when it does',
  R.placement.apps === null && R.placement.appsSlash === null && /Programmer/.test(R.placement.build || '') && /Programmer/.test(R.placement.userApps || ''), JSON.stringify(R.placement));

// ---------- K6: the source ----------
const ov = readFileSync(join(SRC, 'Overview.swift'), 'utf8');
const all = readdirSync(SRC).filter(f => f.endsWith('.swift')).map(f => readFileSync(join(SRC, f), 'utf8')).join('\n');
const sys = ov.slice(ov.indexOf('final class MacPermSystem'), ov.indexOf('final class MacPermSystem') + 3000);
check('K6 MacPermSystem is the real macOS: AXIsProcessTrustedWithOptions with the prompt key, CGPreflight/CGRequestScreenCaptureAccess, /usr/bin/tccutil',
  /AXIsProcessTrustedWithOptions\(\["AXTrustedCheckOptionPrompt": prompt\]/.test(sys) && /CGPreflightScreenCaptureAccess\(\)/.test(sys) && /CGRequestScreenCaptureAccess\(\)/.test(sys) && /runTccutil\(args, exe: "\/usr\/bin\/tccutil", done: done\)/.test(sys));
check('K6 (r1 lav 4) MacPermSystem\'s identity is the real one: the running code\'s requirement, the build from Info.plist\'s CMCPRemoteScript, Security\'s reading of it',
  /var ownDesignatedRequirement: String\? \{ ownDesignatedRequirementNow\(\) \}/.test(sys) && /buildAppPath\(remoteScript: Bundle\.main\.object\(forInfoDictionaryKey: "CMCPRemoteScript"\) as\? String\)/.test(sys)
  && /func designatedRequirement\(atPath path: String\) -> String\? \{ designatedRequirementAt\(path\) \}/.test(sys));
check('K6 MacPermSystem only opens System Settings pages', /hasPrefix\("x-apple\.systempreferences:"\) && NSWorkspace\.shared\.open\(url\)/.test(sys));
check('K6 the restart quits with NSApp.terminate (applicationWillTerminate -> shutdownChild, as Cmd-Q) - never emergencyStop, never --start-remote',
  /func quit\(\) \{ NSApp\.terminate\(nil\) \}/.test(sys) && !/emergencyStop|--start-remote/.test(sys) && /exec \/usr\/bin\/open/.test(sys) && /kill -0/.test(sys));
check('K6 the store uses PermActions with MacPermSystem, a press reloads with force, and coming back to the panel measures again',
  /let actions = PermActions\(sys: MacPermSystem\(\)\)/.test(ov) && /if reload \{ self\.load\(force: true\) \}/.test(ov) && /didBecomeActiveNotification/.test(ov) && /onReceive\(OverviewStore\.active\) \{ _ in store\.load\(force: true\) \}/.test(ov));
check('K6 a force load is not swallowed by the 5-s guard or a busy run', /if busy \{ if force \{ again = true \}; return \}/.test(ov) && /guard force \|\| Date\(\)\.timeIntervalSince\(loadedAt\) > 5/.test(ov) && /if again \{ again = false;/.test(ov));
check('K6 the view: the confirmation text, «Fjern og spørg igen» -> confirmFix, the three buttons -> grant / askFix / restart',
  /Den gamle tilladelse fjernes, og macOS spørger igen\./.test(ov) && /Button\(L\("Fjern og spørg igen"\)\) \{ a\.confirmFix\(p\.id\) \}/.test(ov)
  && /case \.grant: Button \{ a\.grant\(p\.id\) \}/.test(ov) && /case \.fix: Button \{ a\.askFix\(p\.id\) \}/.test(ov) && /case \.restart: Button \{ a\.restart\(\) \}/.test(ov)
  && /let v = store\.view\(p, remoteOn: panel\.remoteOn\)/.test(ov) && /state: s\(r\["state"\]\)/.test(ov));
check('K6 (r1 middel 2) the store judges the gateway\'s age: its measuredAt per row, the panel\'s own OS start, and whether Remote access is on',
  /measuredAt: r\["measuredAt"\] as\? Double/.test(ov) && /gateway: gatewayReading\(measuredAtMs: p\.measuredAt, panelStartMs: PanelStart\.ms, remoteOn: remoteOn\)/.test(ov)
  && /kp\.kp_proc\.p_starttime/.test(ov) && /Text\(restartNote\(Bundle\.main\.bundlePath\)\)/.test(ov));
const code = all.replace(/\/\/.*$/gm, '');   // without comments
check('K6 nowhere in the panel: `tccutil reset All`; tccutil is run in ONE place, with tccResetArgs\' arguments only',
  !/reset All|"All"/.test(code) && (code.match(/\/usr\/bin\/tccutil/g) || []).length === 1 && /sys\.tccReset\(args\)/.test(code) && /guard let args = tccResetArgs\(id, runningBundleID: sys\.bundleID\)/.test(code));

console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
