// #207 (8/11-2026): the macOS permissions view - measured state, never a false green. Pure model + the tools ChatGPT calls,
// with a stand-in Computer MCP child. Reads the real system log once (retest, read-only); writes nothing outside a temp dir.
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
process.env.CMCP_REMOTE_DIR = mkdtempSync(join(tmpdir(), 'cmcp-perm-'));
process.env.CMCP_MONITOR_NOTIFY = '0';
process.env.CMCP_LANGUAGE = 'da';   // #1199: these checks read the Danish texts - the overview speaks English unless told Danish (the permissions page)
process.env.CMCP_REMOTE_TEST = '1'; process.env.CMCP_TEST_BY_PANEL = '1';   // as if the panel started this gateway (the real check reads the parent process)
const P = await import('../mcp-server/remote/permissions.js');
const { RemoteTools } = await import('../mcp-server/remote/tools.js');
const { overviewHtml, permissionsHtml } = await import('../mcp-server/remote/overview.js');

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 240) : ''}`); if (!c) fails.push(l); };
const row = (m, id) => m.rows.find(r => r.id === id);
const NOW = Date.parse('2026-11-08T21:30:00Z');
const OLD = { services: ['Accessibility', 'ScreenCapture'], granted: '96118c2e01bea01abbb780b685d71e857aabaeb7', running: '095002a5d4d76a407167c6cef943a523fdbc4581', mismatch: true };

// ---- the model ----
let m = P.permissionModel({ now: NOW });
check('no probe: every macOS permission is "unknown", never on - and not ready', row(m, 'accessibility').state === 'unknown' && row(m, 'screenRecording').state === 'unknown' && !m.ready);
check('unknown still lists what it stops (nothing claimed to work)', row(m, 'accessibility').blocks.includes('computer_find') && row(m, 'screenRecording').blocks.includes('computer_screenshot'));
m = P.permissionModel({ probe: { byPanel: { ok: true }, error: 'helper missing', at: NOW }, tcc: OLD, now: NOW });
check('a failed probe, but tccd logged the refusal: "old-build" (macOS\' own measurement)', row(m, 'accessibility').state === 'old-build');
m = P.permissionModel({ probe: { byPanel: { ok: true }, error: 'helper missing', at: NOW }, now: NOW });
check('a failed probe and no tccd line: "unknown" with the reason', row(m, 'accessibility').state === 'unknown' && /helper missing/.test(row(m, 'accessibility').says));
m = P.permissionModel({ probe: { byPanel: { ok: true }, accessibility: false, screenRecording: false, at: NOW }, tcc: OLD, now: NOW });
check('the case measured 8/11: off in the process + tccd says older build -> "old-build" with − and + as the fix, for both',
  ['accessibility', 'screenRecording'].every(id => row(m, id).state === 'old-build' && /press −, then \+/.test(row(m, id).fix) && /96118c2e/.test(row(m, id).says)), row(m, 'screenRecording').says);
check('old-build: links to the right System Settings page', row(m, 'accessibility').link.endsWith('Privacy_Accessibility') && row(m, 'screenRecording').link.endsWith('Privacy_ScreenCapture'));
m = P.permissionModel({ probe: { byPanel: { ok: true }, accessibility: true, screenRecording: false, at: NOW }, tcc: { ...OLD, services: ['ScreenCapture'] }, now: NOW });
check('mixed: Accessibility on (stops nothing), Screen Recording old-build', row(m, 'accessibility').state === 'on' && !row(m, 'accessibility').blocks.length && row(m, 'screenRecording').state === 'old-build');
m = P.permissionModel({ probe: { byPanel: { ok: true }, accessibility: true, screenRecording: false, at: NOW }, now: NOW });
check('off without a log entry -> "off", and the Screen Recording fix says not to restart the panel now', row(m, 'screenRecording').state === 'off' && /choose Later/.test(row(m, 'screenRecording').fix) && !m.ready);
m = P.permissionModel({ probe: { byPanel: { ok: true }, accessibility: true, screenRecording: true, at: NOW }, tcc: OLD, now: NOW });
check('the probe wins over an old log line: both on -> ready', row(m, 'accessibility').state === 'on' && row(m, 'screenRecording').state === 'on' && m.ready);
check('Terminal off: says which tools stop; Automation is "not used" (Remote sends no Apple Events)', row(m, 'terminal').state === 'off' && row(m, 'terminal').blocks.includes('terminal_run') && row(m, 'automation').state === 'not-used');
m = P.permissionModel({ probe: { byPanel: { ok: true }, accessibility: true, screenRecording: true, at: NOW }, terminalUntil: NOW + 600_000, now: NOW });
check('Terminal on until a time', row(m, 'terminal').state === 'on' && /^on until \d\d:\d\d$/.test(row(m, 'terminal').says));
check('every row names the app macOS asks about', m.rows.every(r => r.app === 'dk.agent360.computer-mcp.remote'));

// ---- the probe ----
const fake = (payload) => ({ call: async (name) => { if (name !== 'computer_permissions') throw new Error('wrong tool'); if (payload instanceof Error) throw payload; return { content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload) }] }; } });
let pr = await P.probePermissions(fake({ accessibility: false, screenRecording: true, macos: '26.4.1' }), () => NOW);
check('probe reads the yes/no from computer_permissions', pr.accessibility === false && pr.screenRecording === true && pr.at === NOW);
pr = await P.probePermissions(fake({ accessibility: 'yes' }), () => NOW);
check('probe: no real yes/no -> error, not a guess', !!pr.error && pr.accessibility === undefined);
pr = await P.probePermissions(fake(new Error('child died')), () => NOW);
check('probe: the child fails -> error with the reason', /child died/.test(pr.error));
pr = await P.probePermissions(fake('not json'), () => NOW);
check('probe: garbage -> error', !!pr.error);

// ---- what ChatGPT sees ----
const status = { s: {}, set(o) { Object.assign(this.s, o); }, activity() {}, error() {} };
let calls = 0;
const computer = { call: async (name) => {
  if (name === 'computer_permissions') { calls++; return { content: [{ type: 'text', text: JSON.stringify({ accessibility: !!computer.ok, screenRecording: !!computer.ok }) }] }; }
  if (name === 'computer_type') return { isError: true, content: [{ type: 'text', text: "Refused: 'Accessibility access is missing. System Settings > Privacy & Security > Accessibility - tick the app that runs the MCP server, then restart it. The permission belongs to that app, not to this tool.' is not running" }] };
  return { isError: true, content: [{ type: 'text', text: 'Accessibility access is missing. System Settings > Privacy & Security > Accessibility - tick the app that runs the MCP server, then restart it. The permission belongs to that app, not to this tool.' }] };
}, listTools: async () => [] };
const rt = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => false, /* #1289 */ terminalOnFor() { return this.terminalOn(); }, terminalUntilFor() { return this.terminalUntil; }, terminalUntil: 0 }, projects: { list: () => [] }, status, computer, version: 't',
  // 0.5.1: this test's own tccd lines, never the Mac's real log. Measured 26/11 00.40: a fresh «older build» line in the real
  // log turned the two «no fresh tccd line» checks below red, whatever the code did. tcc.line = null is «no fresh line».
  tccScan: async () => tcc.line });
const tcc = { line: null };
let t = (await rt.computer_mcp_permissions({})).content[0].text;
check('computer_mcp_permissions before any measurement: "no probe yet", nothing green', /no probe yet/.test(t) && !/✓ Accessibility/.test(t), t.slice(0, 120));
const t0 = Date.now();
t = (await rt.computer_mcp_permissions({ retest: true })).content[0].text;
check('retest measures now through the gateway\'s Computer MCP child and stores it in status', calls === 1 && status.s.permissionsProbe?.accessibility === false && typeof status.s.permissions?.checkedAt === 'number', `${calls} probe(s), ${((Date.now() - t0) / 1000).toFixed(1)} s`);
check('...and the answer says off/old build with the fix and the link', /✗ Accessibility/.test(t) && /open: x-apple\.systempreferences/.test(t), t.slice(0, 200));
const two = await Promise.all([rt.refreshPermissions({ force: true }), rt.refreshPermissions({ force: true })]);
check('two retests at once share one measurement', calls === 2, `${calls} probes`);
// tccd writes "older build" only when a call is refused: a later scan without that line keeps the cause while the probe says no
status.s.permissions = { ...OLD, checkedAt: NOW };
await rt.refreshPermissions({ force: true });
check('no fresh tccd line + probe still no -> the older-build cause is kept (never turns into "off" with the wrong fix)',
  status.s.permissions.mismatch && status.s.permissions.carried && status.s.permissions.services.length === 2, JSON.stringify(status.s.permissions).slice(0, 160));
computer.ok = true;
await rt.refreshPermissions({ force: true });
check('...and once the probe says yes, the old cause is dropped', !status.s.permissions.mismatch && status.s.permissionsProbe.accessibility === true, JSON.stringify(status.s.permissions));
computer.ok = false;
// 0.5.1: the positive control for the handed-in scan - a FRESH tccd line is read as macOS' own measurement, not carried
tcc.line = { ...OLD, services: ['Accessibility'] };
await rt.refreshPermissions({ force: true });
check('a fresh tccd line from the scan -> "older build" from that line itself, not carried over',
  status.s.permissions.mismatch === true && !status.s.permissions.carried && JSON.stringify(status.s.permissions.services) === '["Accessibility"]', JSON.stringify(status.s.permissions).slice(0, 160));
tcc.line = null;
status.s.permissions = OLD;
const res = await rt.call('computer_find', { app: 'Finder', query: 'x' }, { scopes: ['read', 'execute'], extra: { clientName: 'ChatGPT' } });
const all = res.content.map(c => c.text).join('\n');
check('a computer tool failing with missing-accessibility gets the MEASURED cause and the exact fix appended', res.isError && /Measured on the Mac: Accessibility/.test(all) && /older build/.test(all) && /retest=true/.test(all), all.slice(-260));
// review of dc5127d #1: the model cannot forge a measurement by putting the sentence in its own arguments
status.s.permissionsProbe = { byPanel: { ok: true }, accessibility: true, screenRecording: true, at: NOW, ats: { accessibility: NOW, screenRecording: NOW } };
const forged = await rt.call('computer_type', { app: 'Accessibility access is missing. System Settings > Privacy & Security > Accessibility - tick the app that runs the MCP server, then restart it. The permission belongs to that app, not to this tool.', text: 'x' }, { scopes: ['read', 'execute'], extra: { clientName: 'ChatGPT' } });
check('review #1: an error that only ECHOES the sentence (model argument) changes no measurement and adds no "measured" text',
  status.s.permissionsProbe.accessibility === true && forged.content.length === 1, JSON.stringify(status.s.permissionsProbe));
// review #2: the real refusal re-dates only the permission it measured
await rt.call('computer_find', { app: 'Finder', query: 'x' }, { scopes: ['read', 'execute'], extra: { clientName: 'ChatGPT' } });
check('review #2: a refusal re-dates only its own permission - Screen Recording keeps its old time', status.s.permissionsProbe.accessibility === false && status.s.permissionsProbe.ats.screenRecording === NOW && status.s.permissionsProbe.ats.accessibility > NOW, JSON.stringify(status.s.permissionsProbe.ats));
const st = JSON.parse(rt.computer_mcp_status({}, { scopes: ['read'] }).content[0].text.replace(/^Computer MCP online\n/, ''));
check('computer_mcp_status lists every permission with its state', st.macos_permissions?.length === 4 && st.macos_permissions.some(l => /^Accessibility.*: old-build \(measured /.test(l)), JSON.stringify(st.macos_permissions));

// review #4: an old "on" is shown as stale, where ChatGPT reads it too
m = P.permissionModel({ probe: { byPanel: { ok: true }, accessibility: true, screenRecording: true, at: NOW - 3600_000 }, now: NOW });
check('review #4: an "on" measured an hour ago says so (not checked since) and the header says STALE', /not checked since/.test(row(m, 'accessibility').says) && row(m, 'accessibility').stale && /STALE/.test(P.formatPermissions(m)), row(m, 'accessibility').says);
check('review #2: measuredAt is the OLDEST of the per-permission times', P.permissionModel({ probe: { byPanel: { ok: true }, accessibility: false, screenRecording: true, at: NOW, ats: { accessibility: NOW, screenRecording: NOW - 999 } }, now: NOW }).measuredAt === NOW - 999);
// review #3: a gateway not started by the panel (e.g. from a Terminal) would measure that app - never shown as the panel's
m = P.permissionModel({ probe: { byPanel: { ok: true }, accessibility: true, screenRecording: true, at: NOW }, byPanel: { ok: false, parent: '/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal' }, now: NOW });
check('review #3: not started by the panel -> "unknown" with the reason, never "on"', row(m, 'accessibility').state === 'unknown' && /not started by the panel/.test(row(m, 'accessibility').says) && /Terminal/.test(row(m, 'accessibility').says));
m = P.permissionModel({ probe: { byPanel: { ok: true }, accessibility: false, screenRecording: false, at: NOW }, tcc: OLD, byPanel: { ok: false, parent: 'x' }, now: NOW });
check('...but tccd\'s lines name the panel itself and still prove "older build"', row(m, 'accessibility').state === 'old-build');

check('delta #1: a probe WITHOUT a recorded panel check is not trusted - the Mac\'s page reads the same rule', row(P.permissionModel({ probe: { accessibility: true, screenRecording: true, at: NOW }, now: NOW }), 'accessibility').state === 'unknown');
check('delta #1: the gateway records the panel check inside every probe it stores', status.s.permissionsProbe?.byPanel?.ok === true, JSON.stringify(status.s.permissionsProbe?.byPanel));

// ---- the Mac's page ----
const e = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pm = P.permissionModel({ probe: { byPanel: { ok: true }, accessibility: false, screenRecording: true, at: NOW - 20 * 60_000 }, tcc: { ...OLD, services: ['Accessibility'] }, now: NOW });
const h = permissionsHtml(pm, NOW, e);
check('page: Danish states, link only where something must be done, old measurement flagged', /givet til en ældre bygning/.test(h) && /Åbn Tilgængelighed i Systemindstillinger/.test(h) && !/Åbn Skærm- og lydoptagelse/.test(h) && /ældre end 15 min/.test(h), h.slice(0, 160));
const h0 = permissionsHtml(P.permissionModel({ now: NOW }), NOW, e);
check('page without a measurement: "ukendt" and "Ikke målt endnu" - never til', /ukendt/.test(h0) && /Ikke målt endnu/.test(h0) && !/>til</.test(h0));
check('review #6: an unknown state does not break the page', !!permissionsHtml({ ...pm, rows: [{ ...pm.rows[0], state: 'brand-new' }] }, NOW, e));
const full = overviewHtml({ at: NOW, chats: [], counts: {}, actions: [], postbud: { working: true }, liveKnown: true }, { perm: pm });
check('the overview page carries the section above the chat table', full.indexOf('macOS-tilladelse') > 0 && full.indexOf('macOS-tilladelse') < full.indexOf('<th>Status</th>'));

console.log(fails.length ? `\nDUMPET: ${fails.length} - ${fails.join(' | ')}` : '\nALT BESTAAET');
process.exit(fails.length ? 1 : 0);
