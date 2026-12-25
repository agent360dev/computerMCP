// Computer MCP Remote - stability and the "nothing runs hidden" rule (the owner 7/11).
//
// Behaviour where it can be measured without a person: the orphan-tunnel reaper kills a real
// leftover process and nothing else; the diagnosis says what is wrong and what to do.
// Source contracts where only a GUI could show it: closing the window quits; no login item, no menu
// bar app, no automatic restart, no LaunchAgent; the helper ships inside the app.

import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { execFileSync } from 'node:child_process';
import { testRuntime, until } from './fixtures/bro-runtime.mjs';
import { symlinkSync, readFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = testRuntime('remote-robust-'), { spawn, temp: T } = run;
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 160) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// 24/12: a fixed 300 ms was too short at load 30-50 (red in the full suite, green alone). Every wait here now returns as soon as
//    ps shows the state it needs, and the line says how long that took. The requirements in check() are unchanged.
const ps = (pid) => { try { return execFileSync('/bin/ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8' }).trim(); } catch { return ''; } };
const waited = async (fn) => { const t = Date.now(); await until(fn); return `after ${Date.now() - t} ms`; };

process.env.CMCP_REMOTE_DIR = T('rr-r-');
process.env.CMCP_WHITEBOARD_DIR = T('rr-w-');
const { isOrphanTunnel, reapOrphanTunnel } = await import(join(ROOT, 'mcp-server', 'remote', 'tunnel.js'));
const { diagnose } = await import(join(ROOT, 'mcp-server', 'remote', 'diagnose.js'));

// ---------- the reaper: decisions ----------
const CF = '/opt/homebrew/bin/cloudflared';
check('an orphaned cloudflared is recognised', isOrphanTunnel({ pid: 4242, comm: CF, ppid: 1 }, 99));
check('...not while its parent lives', !isOrphanTunnel({ pid: 4242, comm: CF, ppid: 500 }, 99));
check('...not a reused pid that is now another program', !isOrphanTunnel({ pid: 4242, comm: '/usr/bin/ssh', ppid: 1 }, 99));
check('...not ourselves, not pid 1', !isOrphanTunnel({ pid: 99, comm: CF, ppid: 1 }, 99) && !isOrphanTunnel({ pid: 1, comm: CF, ppid: 0 }, 99));

// ---------- the reaper: a real leftover process ----------
const bin = run.dirs.bin;
symlinkSync('/bin/sleep', join(bin, 'cloudflared'));
// A parent that starts the fake tunnel and exits at once: the child is adopted by launchd (ppid 1), as after a force-kill.
const pidFile = join(bin, 'pid');
const parent = spawn('/bin/sh', ['-c', `"${join(bin, 'cloudflared')}" 60 >/dev/null 2>&1 & echo $! > "${pidFile}"`], { stdio: 'ignore' });
if (!await until(() => parent.exitCode === 0 && existsSync(pidFile))) throw new Error('orphan fixture did not start');
const orphan = Number(readFileSync(pidFile, 'utf8'));
const adopted = await waited(() => /^1\s+.*cloudflared$/.test(ps(orphan)));
const comm = ps(orphan);
check('the fake leftover is an orphan named cloudflared', /^1\s+.*cloudflared$/.test(comm), `${comm || 'no such process'} ${adopted}`);
const reaped = reapOrphanTunnel({ tunnel: { pid: orphan } });
const gone = await waited(() => !alive(orphan));
check('reapOrphanTunnel kills the leftover tunnel', reaped === orphan && !alive(orphan), `reaped ${reaped} ${gone}`);
const keep = spawn(join(bin, 'cloudflared'), ['60']);           // our own child: its parent is alive
const named = await waited(() => /cloudflared$/.test(ps(keep.pid)));
check('...and leaves a tunnel whose parent is alive', /cloudflared$/.test(ps(keep.pid)) && reapOrphanTunnel({ tunnel: { pid: keep.pid } }) === null && alive(keep.pid), named);
keep.kill();
const other = spawn('/bin/sleep', ['60']);
check('...and never a different program under the recorded pid', reapOrphanTunnel({ tunnel: { pid: other.pid } }) === null && alive(other.pid));
other.kill();

// ---------- diagnosis ----------
const d = diagnose({ env: { CMCP_HELPER: '/nonexistent/cmcp-helper' } });
const by = (id) => d.checks.find(c => c.id === id);
check('diagnose: no gateway -> error with what to do', by('gateway')?.level === 'error' && /switch Remote access on/.test(by('gateway').fix || ''), JSON.stringify(by('gateway')));
check('diagnose: overall is error when something is', d.overall === 'error');
check('diagnose: every non-ok check carries a fix', d.checks.filter(c => c.level !== 'ok').every(c => c.fix), d.checks.filter(c => c.level !== 'ok' && !c.fix).map(c => c.id).join(','));
writeFileSync(join(process.env.CMCP_REMOTE_DIR, 'status.json'), JSON.stringify({ pid: process.pid, heartbeatAt: Date.now(), port: 1, remoteEnabled: true, online: false,
  tunnel: { mode: 'quick', state: 'connected', lastProbeOkAt: Date.now() - 120_000 }, clients: [], terminalUntil: 0,
  errors: [{ at: Date.now(), kind: 'tunnel', message: 'ERR stream 7 canceled by remote with error code 0' }, { at: Date.now(), kind: 'tunnel', message: 'ERR origin connection refused' }] }));
const d2 = diagnose({ env: {} });
const by2 = (id) => d2.checks.filter(c => c.id === id);
check('diagnose: tunnel up but the public address not reaching the Mac is an error', by2('tunnel')[0]?.level === 'error' && /does not reach/.test(by2('tunnel')[0].title));
check('diagnose: a temporary address is flagged with the fix', by2('address')[0]?.level === 'warn' && /fixed address/.test(by2('address')[0].fix));
check('diagnose: Cloudflare noise is not shown as an error, a real one is', by2('error').length === 1 && /refused/.test(by2('error')[0].detail), by2('error').map(e => e.detail).join(' | '));
check('diagnose: no approved connection and terminal off are explained', by2('chatgpt')[0]?.level === 'warn' && by2('terminal')[0]?.level === 'warn');
// 0.5.4 (LISTE 16, R7 forslag 1): «50 unacknowledged alert(s)» with only the newest one's title was read as «50 × osascript»
// (29/11: 10 HIGH, 19 MEDIUM, 21 INFO, 2 of them osascript). The line counts them by severity, marks the newest, and at the
// list's cap (monitor.js keeps the newest KEEP in alerts.json) says the count is a floor.
const KEEP = Number(/^const KEEP = (\d+);/m.exec(readFileSync(join(ROOT, 'mcp-server', 'remote', 'monitor.js'), 'utf8'))?.[1]);
const alertsFile = (list) => writeFileSync(join(process.env.CMCP_REMOTE_DIR, 'alerts.json'), JSON.stringify({ updatedAt: Date.now(),
  alerts: list.map((a, i) => ({ id: `al_${i}`, rule: 'r', at: Date.now() - i * 60_000, count: 1, acknowledged: false, ...a })) }));
const alertsCheck = () => diagnose({ env: {} }).checks.find(c => c.id === 'alerts');
const R7 = [{ severity: 'MEDIUM', summary: 'Risky terminal command: osascript' },
  ...[...Array(10).fill('HIGH'), ...Array(18).fill('MEDIUM'), ...Array(KEEP - 29).fill('INFO')].map((severity, i) => ({ severity, summary: `${severity} ${i}` }))];
alertsFile(R7); const a1 = alertsCheck();
check(`diagnose: the alerts line counts them by severity and names the newest - never only the newest one's title (R7, 29/11: «${KEEP} × osascript»)`,
  KEEP === 50 && a1?.level === 'error' && a1.detail === `10 HIGH · 19 MEDIUM · ${KEEP - 29} INFO · newest: Risky terminal command: osascript`, JSON.stringify(a1));
alertsFile(R7.slice(0, KEEP - 1)); const a2 = alertsCheck();
check(`diagnose: ...at the list's cap (monitor.js keeps the newest ${KEEP}) the count is a floor, «${KEEP}+»; one below the cap it is the count`,
  a1?.title === `${KEEP}+ unacknowledged alert(s)` && a2?.title === `${KEEP - 1} unacknowledged alert(s)`, `${a1?.title} | ${a2?.title}`);
alertsFile([{ severity: 'MEDIUM', summary: 'acknowledged one', acknowledged: true }, { severity: 'INFO', summary: 'Terminal access switched on' }, { severity: 'MEDIUM', summary: 'Burst of refusals' }]);
const a3 = alertsCheck();
check('diagnose: ...an acknowledged alert is not counted, «newest» is the newest unacknowledged one, and a severity with none says 0',
  a3?.level === 'warn' && a3.title === '2 unacknowledged alert(s)' && a3.detail === '0 HIGH · 1 MEDIUM · 1 INFO · newest: Terminal access switched on', JSON.stringify(a3));

// ---------- the rule: nothing runs hidden, nothing restarts remote access by itself ----------
const src = (p) => readFileSync(join(ROOT, p), 'utf8');
const swift = readdirSync(join(ROOT, 'remote-panel', 'Sources')).map(f => src(join('remote-panel', 'Sources', f))).join('\n');
const app = src('remote-panel/Sources/App.swift');
check('closing the window quits the app', /applicationShouldTerminateAfterLastWindowClosed\(_ sender: NSApplication\) -> Bool \{ true \}/.test(app));
check('quitting stops the gateway AND the whiteboard service', /applicationWillTerminate[\s\S]{0,200}shutdownChild\(\)[\s\S]{0,60}Whiteboard\.shared\.stop\(\)/.test(app));
check('no login item, no menu bar app, no background agent in the panel', !/SMAppService|LoginItem|MenuBarExtra|LaunchAgent/.test(swift));
// 4/12 (staging of 12bdd87): 0.5.5 brought `remoteWanted` - ONE retry when the gateway the owner's own press started finds its port
//    taken (review 2/12, fund 15). A ban on the word could no longer hold, so the rule itself is measured in the source: the only
//    thing that sets it is setRemote, which only the switch and --start-remote call; every start the panel makes by itself is
//    guarded by it; STOP and the owner's close clear it; and there is still no reconnect loop.
{ const panel = src('remote-panel/Sources/Panel.swift');
  const body = (name) => { const i = panel.indexOf(`func ${name}(`); return i < 0 ? '' : panel.slice(i, panel.indexOf('\n    }\n', i)); };
  const callers = [...swift.matchAll(/^.*\bsetRemote\(.*$/gm)].map(m => m[0].trim()).filter(l => !l.startsWith('func setRemote('));
  const sets = [...panel.matchAll(/\bremoteWanted\s*=(?!=)\s*([^\s,;]+)/g)].map(m => m[1].trim());
  const autoStarts = [...panel.matchAll(/^(.*)\n\s*(?:self\.notice = nil\n\s*)?self\.startRemote\(\)/gm)].map(m => m[1].trim());
  const why = [];
  if (/scheduleReconnect|restartAttempt/.test(swift)) why.push('a reconnect loop name is back');
  if (!/arguments\.contains\("--start-remote"\) \{ Panel\.shared\.setRemote\(true\) \}/.test(app)) why.push('--start-remote does not call setRemote(true)');
  if (callers.length !== 2 || !callers.some(l => /arguments\.contains\("--start-remote"\)/.test(l)) || !callers.some(l => /Toggle\(isOn: Binding\(get: \{ panel\.remoteOn \}, set: \{ panel\.setRemote\(\$0\) \}\)\)/.test(l)))
    why.push(`setRemote is called by more than the switch and --start-remote: ${callers.join(' | ')}`);
  if (/remoteWanted\.toggle|&remoteWanted/.test(swift) || sets.filter(v => v !== 'false').length !== 1 || !/^\s*remoteWanted = on;/m.test(body('setRemote')))
    why.push(`remoteWanted is set to something other than false outside setRemote: ${sets.join(', ')}`);
  if (/[^.\w]startRemote\(\)/.test(panel.replace(body('setRemote'), '').replace('private func startRemote()', '')))
    why.push('startRemote is called directly outside setRemote');
  if (autoStarts.length !== 2 || !autoStarts.every(g => /^guard let self,.*\bself\.remoteWanted\b.*!self\.childRunning else \{ return \}$/.test(g)))
    why.push(`a start the panel makes by itself is not guarded by remoteWanted: ${autoStarts.join(' | ')}`);
  if (!/^func emergencyStop\(\) \{\s*remoteWanted = false\b/.test(body('emergencyStop')) || !/^func shutdownChild\(\) \{\s*remoteWanted = false\b/.test(body('shutdownChild')))
    why.push('STOP or the owner\'s close no longer clears remoteWanted first');
  check('remote access starts only by the switch or an explicit --start-remote', why.length === 0, why.join(' · ')); }
check('no LaunchAgent installer ships', !existsSync(join(ROOT, 'mcp-server', 'remote', 'install-monitor.sh')));
check('the log monitor runs from the open panel', /LogMonitor\.shared\.runSoon\(\)/.test(app));
const build = src('remote-panel/build.sh');
check('build.sh puts the helper inside the app and refuses without one', /Contents\/Resources\/cmcp-helper/.test(build) && /not installing a panel without it/.test(build));
check('build.sh builds aside and swaps in (a failed build cannot remove the panel)', /STAGE=/.test(build) && /mv "\$NEW" "\$APP"/.test(build) && !/^rm -rf "\$APP"$/m.test(build));
check('the panel hands the bundled helper to the gateway', /Bundle\.main\.path\(forResource: "cmcp-helper"/.test(swift) && /env\["CMCP_HELPER"\] = h/.test(swift));
// 25/11: where an English text sends the person to the panel, it names the panel's own page and buttons, in the panel's language
{ const panelWords = src('remote-panel/Sources/I18n.swift'), gatewayWords = src('mcp-server/remote/i18n-en-bro.js');
  const labels = ['Tilladelser', 'Ret', 'Giv adgang', 'Genstart panelet', 'Godkend med udførelse'];
  const inPanel = (da) => new RegExp(`"${da}": "([^"]+)"`).exec(panelWords)?.[1], inGateway = (da) => new RegExp(`'${da}': '([^']+)'`).exec(gatewayWords)?.[1];
  check('the gateway calls the panel\'s page and buttons what the panel calls them, in both languages (5 names)',
    labels.every(l => inPanel(l) && inPanel(l) === inGateway(l)), labels.map(l => `${l}: ${inPanel(l)} / ${inGateway(l)}`).join(' · '));
  const english = ['permissions.js', 'diagnose.js'].map(f => src(`mcp-server/remote/${f}`)).join('\n');
  const everywhere = english + ['mcp-server/remote/tools.js', 'mcp-server/remote/panel-overview.js', 'mcp-server/remote/PROTOCOL.md', 'REMOTE.md'].map(src).join('\n');
  check('no text names a control the panel does not have («Allow execution», a checkbox until 19/11), and no English text carries a Danish name',
    !/Allow execution/.test(everywhere) && !/«(Tilladelser|Ret|Giv adgang|Genstart panelet)»/.test(english));
  // release review R2 (25/11): REMOTE.md wrote eight of the panel's names in Danish, in bold - the default panel shows them in English
  const guide = src('REMOTE.md'), danish = ['Tilladelser', 'Giv adgang', 'Ret', 'Genstart panelet', 'Forbindelser', 'Godkend - kun læse', 'Godkend med udførelse', 'Oversigt'];
  check('REMOTE.md names the panel\'s pages and buttons as the default panel shows them (no Danish name in bold), and says how to get Danish',
    !danish.some(n => guide.includes(`**${n}**`)) && /"language": "da"/.test(guide), danish.filter(n => guide.includes(`**${n}**`)).join(', ')); }
const built = join(ROOT, 'remote-panel', 'build', 'Computer MCP Remote.app', 'Contents', 'Resources', 'cmcp-helper');
if (existsSync(built)) check('the built app contains a signed helper', (() => { try { execFileSync('codesign', ['-v', built]); return true; } catch { return false; } })());

// ---------- restart: no false alarm from the previous panel run's file (8/11) ----------
const { Control, signPayload, PATHS } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { randomBytes } = await import('node:crypto');
const oldKey = randomBytes(32), newKey = randomBytes(32);
const file = (key, seq) => writeFileSync(PATHS.control, JSON.stringify(signPayload(key, { v: 1, seq, remoteEnabled: true, terminalUntil: Date.now() + 3600_000, stopEpoch: 0, revokedClients: [], approvals: {} })));
const startControl = () => { const c = new Control({ remoteEnabled: true }); c.setKey(newKey.toString('hex')); c.baseline(); return c; };
file(oldKey, 7);
const c1 = startControl(); const re1 = c1.recheckIfSigned(); const ev1 = c1.poll();
check('restart: the previous panel run\'s signed file raises no alarm and switches nothing on', re1 === false && ev1.length === 0 && !c1.error && !c1.terminalOn(), c1.error || JSON.stringify(ev1));
const c0 = startControl(); c0.lastRaw = null; c0.poll();             // the old start-up: re-evaluate whatever is there
check('calibration: the old start-up does raise "unsigned change ignored" on that file', /unsigned change ignored/.test(c0.error || ''), c0.error);
file(newKey, 1);
const c2 = startControl(); const re2 = c2.recheckIfSigned(); c2.poll();
check('restart: this run\'s own first signed write (landed before start) is still applied', re2 === true && c2.terminalOn() && !c2.error, c2.error);

// ---------- the tunnel's own shutdown is not an error (8/11) ----------
const { Tunnel } = await import(join(ROOT, 'mcp-server', 'remote', 'tunnel.js'));
const fake = join(bin, 'cloudflared-talk');
writeFileSync(fake, `#!/bin/sh
echo "INF Registered tunnel connection connIndex=0" >&2
echo "ERR failed to dial to edge with quic: refused" >&2
trap 'echo "ERR Connection terminated error=\\"no more connections active and exiting\\"" >&2; exit 0' TERM
while true; do sleep 0.1; done
`, { mode: 0o755 });
process.env.CMCP_CLOUDFLARED = fake;
const logged = [];
const tn = new Tunnel({ mode: 'quick', port: 1, onUrl() {}, onState() {}, log: (l) => logged.push(l) });
run.defer(() => tn.stop());
run.groupSpawns(() => tn.start());
for (let i = 0; i < 40 && tn.state !== 'connected'; i++) await sleep(100);
await sleep(300);
tn.stop();
for (let i = 0; i < 40 && tn.child; i++) await sleep(100);
await sleep(200);
delete process.env.CMCP_CLOUDFLARED;
check('tunnel: a real ERR while running is logged', logged.some(l => /refused/.test(l)), logged.join(' | '));
check('tunnel: cloudflared\'s own shutdown lines after STOP are not logged as errors', !logged.some(l => /Connection terminated|no more connections/.test(l)) && tn.state === 'stopped', logged.join(' | '));

// ---------- 8/11: macOS' own verdict on the panel's permissions (tccd), as logged that night ----------
const { parseTccMismatch, diagnose: diag2 } = await import(join(ROOT, 'mcp-server', 'remote', 'diagnose.js'));
const TCC = `2026-11-08 03:17:47.563 Df tccd[21944:3017c94] [com.apple.TCC:access] Failed to match existing code requirement for subject dk.agent360.computer-mcp.remote and service kTCCServiceAccessibility
	cdhash H"96118c2e01bea01abbb780b685d71e857aabaeb7"
	cdhash H"095002a5d4d76a407167c6cef943a523fdbc4581"
2026-11-08 03:17:47.571 Df tccd[21944:3017c94] [com.apple.TCC:access] Failed to match existing code requirement for subject dk.agent360.computer-mcp.remote and service kTCCServiceScreenCapture
	cdhash H"96118c2e01bea01abbb780b685d71e857aabaeb7"
	cdhash H"095002a5d4d76a407167c6cef943a523fdbc4581"
2026-11-08 03:17:47.600 Df tccd[21944:3017c94] [com.apple.TCC:access] Failed to match existing code requirement for subject com.other.app and service kTCCServiceAccessibility`;
const tm = parseTccMismatch(TCC);
check('permissions: the log is read as macOS meant it - both services, granted vs running build, other apps ignored',
  tm && tm.services.join(',') === 'Accessibility,ScreenCapture' && tm.granted.startsWith('96118c2e') && tm.running.startsWith('095002a5') && parseTccMismatch('nothing here') === null, JSON.stringify(tm));
const pd = diag2({ env: {}, tcc: tm }).checks.find(c => c.id === 'permissions');
check('permissions: the diagnosis names it and gives the fix (remove and add again; off/on is not enough)',
  pd?.level === 'error' && /older build of the panel/.test(pd.title) && /remove it \(−\), add it again \(\+\)/.test(pd.fix) && /off and on is not enough/.test(pd.fix), JSON.stringify(pd));
writeFileSync(PATHS.status, JSON.stringify({ pid: process.pid, heartbeatAt: Date.now(), permissions: { ...tm, mismatch: true, checkedAt: Date.now() } }));
const fromStatus = diag2({ env: {} }).checks.some(c => c.id === 'permissions');
writeFileSync(PATHS.status, JSON.stringify({ pid: process.pid, heartbeatAt: Date.now(), permissions: { mismatch: false, checkedAt: Date.now() } }));
const cleared = !diag2({ env: {} }).checks.some(c => c.id === 'permissions');
check('permissions: diagnose reads the gateway\'s last check from status.json (no log scan per call); a clean check clears it', fromStatus && cleared);

// ---------- 8/11: how many agents at once on a 16 GB Mac ----------
const { capacityVerdict } = await import(join(ROOT, 'mcp-server', 'remote', 'tools.js'));
const { loadConfig } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const job = (id) => ({ id, summary: `Claude Code in demo: opgave ${id}` });
check('limit: 1 run working, normal pressure -> may start', capacityVerdict({ running: [job('j1')], memory: { pressure: 1 }, cfg: { max: 2, refuseAtPressure: 4 } }) === null);
const full = capacityVerdict({ running: [job('j1'), job('j2')], memory: { pressure: 1 }, cfg: { max: 2, refuseAtPressure: 4 } });
check('limit: 2 runs working -> refused, naming both and what to do; nothing is stopped', /2 agent run\(s\) already work/.test(full || '') && /j1/.test(full) && /j2/.test(full) && /Nothing was started/.test(full), full);
check('limit: warning pressure passes by default (the 24/7 plan starts below critical), refuses when set to 2',
  capacityVerdict({ running: [], memory: { pressure: 2 }, cfg: { max: 2, refuseAtPressure: 4 } }) === null && /heavy pressure/.test(capacityVerdict({ running: [], memory: { pressure: 2 }, cfg: { max: 2, refuseAtPressure: 2 } }) || ''));
writeFileSync(PATHS.config, JSON.stringify({ agents: { max: 99, refuseAtPressure: 3 } }));
const ag = loadConfig().agents;
writeFileSync(PATHS.config, JSON.stringify({}));
check('limit: config is clamped (max at most 8, pressure 2 or 4) and defaults to 2 / critical', ag.max === 8 && ag.refuseAtPressure === 4 && loadConfig().agents.max === 2);

// ---------- 8/11: installing the mod is one prepared line (on the owner's yes) - tried on a scratch settings file ----------
{
  const sdir = T('rr-set-'); const sf = join(sdir, 'settings.json');
  const orig = { env: { FOO: '1', CLAUDE_CODE_PLUGIN_DIRS: '/other/plugin' }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] }, permissions: { allow: ['Bash(ls)'] } };
  writeFileSync(sf, JSON.stringify(orig));
  const cli = (...a) => execFileSync(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', ...a], { env: { ...process.env, CMCP_CLAUDE_SETTINGS: sf }, encoding: 'utf8' });
  const dry = cli('install-mod', '--dry-run');
  const untouched = readFileSync(sf, 'utf8') === JSON.stringify(orig);
  cli('install-mod'); cli('install-mod');
  const inst = JSON.parse(readFileSync(sf, 'utf8'));
  const modDir = join(ROOT, 'mcp-server', 'remote', 'bridge-mod');
  const backups = readdirSync(sdir).filter(f => f.startsWith('settings.json.before-mod-'));
  check('install-mod: --dry-run shows the change and writes nothing', /after:\s+\/other\/plugin:.*bridge-mod/.test(dry) && /nothing written/.test(dry) && untouched, dry);
  check('install-mod: adds only our folder (once, even run twice), keeps the other plugin folder, env, hooks and permissions; backup made',
    inst.env.CLAUDE_CODE_PLUGIN_DIRS === `/other/plugin:${modDir}` && inst.env.FOO === '1' && JSON.stringify(inst.hooks) === JSON.stringify(orig.hooks) && JSON.stringify(inst.permissions) === JSON.stringify(orig.permissions) && backups.length === 1, inst.env.CLAUDE_CODE_PLUGIN_DIRS);
  cli('remove-mod');
  const rem = JSON.parse(readFileSync(sf, 'utf8'));
  check('remove-mod: takes out only our folder - the way back', rem.env.CLAUDE_CODE_PLUGIN_DIRS === '/other/plugin' && rem.env.FOO === '1');
}

// ---------- 8/11: the postbud is started only by its own line; --dry-run starts and creates nothing ----------
{
  const pdir = join(T('rr-pb-'), 'postbud');
  const out = execFileSync(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', 'postbud', 'start', '--dry-run'], { env: { ...process.env, CMCP_POSTBUD_DIR: pdir }, encoding: 'utf8' });
  const dryLeftNothing = !existsSync(pdir);
  // a real start against a stand-in claude: the copy must know where the bridge's hook and node are
  const fakeBin = run.dirs.bin; const fakeClaude = join(fakeBin, 'claude'); const argsLog = join(fakeBin, 'args.txt');
  // C + K1 (#722, K1 round 2 F2): a start counts only once the NEW postbud has checked the queue, so the stand-in does what a
  // real postbud's mod does first - the real hook's postbud-poll on this test's queue (cli.js strips CMCP_* from it)
  const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
  const pollEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('CMCP_'))), CMCP_CLAUDE_BIN: fakeClaude, CMCP_HIDDEN_RUN: '' };
  const poll = `env ${Object.entries(pollEnv).map(([k, v]) => `${k}=${q(v)}`).join(' ')} ${q(process.execPath)} --no-warnings ${q(join(ROOT, 'mcp-server', 'remote', 'bridge-hook.js'))} postbud-poll >/dev/null 2>&1 </dev/null`;
  writeFileSync(fakeClaude, `#!/bin/sh\nif [ "$1" = agents ]; then echo '[]'; exit 0; fi\nprintf '%s\\n' "$@" > "${argsLog}"\n${poll}\necho started\n`, { mode: 0o755 });
  const real = execFileSync(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', 'postbud', 'start'], { env: { ...process.env, CMCP_POSTBUD_DIR: pdir, CMCP_CLAUDE_BIN: fakeClaude, PATH: `${fakeBin}:${process.env.PATH}` }, encoding: 'utf8' });
  const lj = JSON.parse(readFileSync(join(pdir, 'mod', 'local.json'), 'utf8'));
  check('postbud start: the mod copy is told where the bridge hook, node and queue are - they exist, and with them the new postbud checked the queue (K1: only then is it «started»)',
    existsSync(lj.hook) && /bridge-hook\.js$/.test(lj.hook) && existsSync(lj.node) && lj.remoteDir === process.env.CMCP_REMOTE_DIR && lj.postbud === true && lj.postbudCwd === join(pdir, 'work') && /--plugin-dir/.test(readFileSync(argsLog, 'utf8'))
    && /postbud started in .* - it checked the queue/.test(real), real + JSON.stringify(lj));
  check('postbud start --dry-run: shows the session it would start (own folder, Haiku, plan mode, no MCP servers, the mod in postbud mode) and creates nothing',
    /would run in .*postbud\/work/.test(out) && /--bg/.test(out) && /--model haiku/.test(out) && /--strict-mcp-config/.test(out) && /postbudCwd/.test(out) && /nothing started/.test(out) && /hook: \S*bridge-hook\.js/.test(out) && dryLeftNothing, out.slice(0, 200));
}

// ---------- 8/11: Control Center - which background jobs belong to which chat (pure, from a process table) ----------
{
  const { attributeJobs, jobLabel } = await import(join(ROOT, 'mcp-server', 'remote', 'control-center.js'));
  const S1 = 'aaaaaaaa-1111-4222-8333-444444444444', S2 = 'bbbbbbbb-1111-4222-8333-444444444444';
  const procs = [
    { pid: 100, ppid: 50, etime: '1:00', cmd: '/path/claude --output-format stream-json' },                 // chat S1
    { pid: 101, ppid: 100, etime: '1:00', cmd: 'node /Users/me/agent360-registry/scripts/mcp-server.mjs --instans x' }, // a tool
    { pid: 102, ppid: 100, etime: '0:30', cmd: "/bin/zsh -c source /Users/me/.claude/shell-snapshots/s.sh && eval 'bash x'" },
    { pid: 103, ppid: 102, etime: '0:29', cmd: 'zsh /Users/me/.claude/plans/m/kopi-historik/kopier.sh --token=' + ['gh', 'p_'].join('') + 'abcdefghijklmnopqrstuvwxyz0123456789' }, // a job (fake key assembled at run time)
    { pid: 200, ppid: 1, etime: '5:00', cmd: `/bin/zsh -c source /Users/me/.claude/shell-snapshots/s.sh && export CODEX_COMPANION_SESSION_ID='${S2}' && nohup bash r.sh` },
    { pid: 201, ppid: 200, etime: '4:59', cmd: 'bash /Users/me/plans/release21/beviskort.sh' },                 // detached job of S2
    { pid: 300, ppid: 1, etime: '9:00', cmd: 'python3 /somewhere/else.py' },                                   // nobody's
  ];
  const a = attributeJobs([{ pid: 100, sessionId: S1, status: 'idle' }], procs);
  const j1 = a.get(S1), j2 = a.get(S2);
  check('control: a job under the chat\'s own process is that chat\'s; its MCP server is a tool, not a job; the shell wrapper is not counted',
    j1?.jobs.length === 1 && j1.jobs[0].pid === 103 && j1.tools === 1, JSON.stringify(j1));
  check('control: a detached job (adopted by launchd) is still attributed by the session id in its wrapper; an unrelated process is nobody\'s',
    j2?.jobs.some(j => j.pid === 201) && ![...a.values()].some(e => e.jobs.some(j => j.pid === 300)), JSON.stringify(j2));
  check('control: a job is named by its script; a secret in its command line is redacted', jobLabel(procs[3].cmd) === 'kopier.sh' && !/ghp_abcdef/.test(j1.jobs[0].cmd), j1.jobs[0].cmd);
}

console.log(fails.length ? `\nDUMPET: ${fails.length} - ${fails.join(' | ')}` : '\nALT BESTAAET');
process.exit(fails.length ? 1 : 0);
