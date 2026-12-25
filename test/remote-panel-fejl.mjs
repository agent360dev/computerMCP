// «Fejl og advarsler» (ejeren 20/11 ~15.1x: «samle fejl og fejlfinding og advarsler i én tab»). The three old pages on one page:
// what needs action on top (the tab's number), the diagnosis and older errors below. Measured:
//   F1 the sources are REAL: `cli.js diagnose --json` (the CLI the panel runs) against a temp state folder with a status.json
//      (recent and old gateway errors) and an alerts.json (an unacknowledged HIGH and MEDIUM alert, an acknowledged one) - so the
//      diagnosis' own «alerts» check (which only counts the alerts again) and its «error» checks (which repeat recent errors) are there
//   F2 nothing lost: every row the three OLD pages showed (Advarsler: the first 12 alerts · Fejl: the merged errors · Fejlfinding:
//      every check) is on the new page, each exactly once, and nothing on it that is not in a source
//   F3 on top exactly: the unacknowledged alerts, the diagnosis' checks at level error but «alerts», the errors from the last 15 min
//   F4 no double counting: the badge is the number of rows on top; the «alerts» check is not on top with the alerts it counts;
//      a row is never in two parts; the expected badge is computed here, independently, from the sources
//   F5 the diagnosis not answered yet: the page says so, and only alerts and errors are counted (never a made-up number)
//   F6 the wiring: the sidebar's number and the page come from ONE call (currentIssues), the page «Fejl og advarsler» draws
//      IssuesView, the old «Kvittér alle» is still there (Alerts.acknowledgeAll), and the old views are gone (no second copy)
// IssuesLogic.swift is compiled with a small harness (no window); App.swift, IssuesView.swift and NavigationLogic.swift are read as source.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pfejl-')));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const NOW = Date.now(), MIN = 60_000;

// ---------- the real sources, in a temp folder ----------
const DIR = join(BASE, 'remote'), WB = join(BASE, 'wb'); mkdirSync(DIR, { recursive: true }); mkdirSync(WB, { recursive: true });
const gwErrors = [   // status.json keeps the newest first (state.js Status.error)
  { at: NOW - 2 * MIN, kind: 'oauth', message: 'token refused for client c_1' },
  { at: NOW - 9 * MIN, kind: 'agents', message: 'the whiteboard refused the agents snapshot: 400' },
  { at: NOW - 14 * MIN, kind: 'tunnel', message: 'ERR failed to serve' },
  { at: NOW - 40 * MIN, kind: 'tunnel', message: 'ERR connection lost' },
  { at: NOW - 3 * 3600_000, kind: 'control', message: 'unsigned change ignored' }];
writeFileSync(join(DIR, 'status.json'), JSON.stringify({ pid: process.pid, port: 47999, heartbeatAt: NOW, remoteEnabled: true, terminalUntil: 0,
  tunnel: { mode: 'quick', state: 'connected' }, online: true, mcpUrl: 'https://x.example/mcp', clients: [], errors: gwErrors }));
const alertsFile = [
  { id: 'al_high', severity: 'HIGH', rule: 'unsigned-loosening', summary: 'Someone tried to switch something on without the panel', at: NOW - 30 * MIN, lastAt: NOW - 30 * MIN, count: 1, acknowledged: false },
  { id: 'al_med', severity: 'MEDIUM', rule: 'error-burst', summary: '10 or more gateway errors within 10 minutes', at: NOW - 20 * MIN, lastAt: NOW - 5 * MIN, count: 3, acknowledged: false },
  { id: 'al_old', severity: 'MEDIUM', rule: 'error-burst', summary: 'an old one, acknowledged', at: NOW - 26 * 3600_000, lastAt: NOW - 26 * 3600_000, count: 1, acknowledged: true }];
writeFileSync(join(DIR, 'alerts.json'), JSON.stringify({ updatedAt: NOW, alerts: alertsFile }));
writeFileSync(join(DIR, 'alerts-ack.json'), JSON.stringify({ ids: ['al_old'] }));
let diag = null;
try { diag = JSON.parse(execFileSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'diagnose', '--json'],
  { env: { ...process.env, CMCP_REMOTE_DIR: DIR, CMCP_WHITEBOARD_DIR: WB, CMCP_HELPER: '' }, encoding: 'utf8', timeout: 30_000 })); } catch (e) { diag = null; console.log(e.message); }
const ids = (diag?.checks || []).map(c => c.id);
check('F1 the diagnosis is the real CLI\'s, and it has the two checks that repeat other rows: «alerts» (level error: a HIGH alert) and «error» (recent errors)',
  !!diag && ids.includes('alerts') && diag.checks.find(c => c.id === 'alerts').level === 'error' && ids.filter(x => x === 'error').length >= 2 && ids.includes('gateway'), JSON.stringify(diag?.checks?.map(c => `${c.id}:${c.level}`)));

// the panel's own reading of the sources: Alerts.swift (acked = in alerts-ack.json), the old «Fejl» page (gateway + whiteboard, newest first, 30)
const ack = new Set(['al_old']);
const alerts = alertsFile.map(a => ({ id: a.id, severity: a.severity, summary: a.summary, at: a.lastAt || a.at, count: a.count, acked: ack.has(a.id) }));
const wbErrors = [{ at: NOW - 1 * MIN, kind: 'purge', message: 'EACCES' }, { at: NOW - 50 * MIN, kind: 'sync', message: 'lost a client' }];
// Panel.swift and Whiteboard.swift number their rows e<i> / we<i>; App.swift merged() sorts newest first and keeps 30
const errors = [...[...gwErrors].reverse().map((r, i) => ({ id: `e${i}`, at: r.at, title: r.kind, detail: r.message })),
  ...wbErrors.map((r, i) => ({ id: `we${i}`, at: r.at, title: `whiteboard: ${r.kind}`, detail: r.message }))].sort((a, b) => b.at - a.at).slice(0, 30);

const H = join(BASE, 'fejl-harness');
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
  '-o', H, join(SRC, 'IssuesLogic.swift'), join(ROOT, 'test', 'remote-panel-fejl-harness.swift')], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });
const run = (fx) => { const f = join(BASE, `fx-${Math.random().toString(36).slice(2)}.json`); writeFileSync(f, JSON.stringify(fx)); return JSON.parse(execFileSync(H, [f], { encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop()); };
const R = run({ nowMs: NOW, alerts, checks: diag?.checks || [], errors });

// ---------- F2 nothing lost ----------
const page = [...R.action, ...R.diagnosis, ...R.older, ...R.acked];
const oldPages = [...alerts.slice(0, 12).map(a => `alert:${a.id}`), ...errors.map(e => `error:${e.id}`), ...(diag?.checks || []).map((_, i) => `check:${i}`)];
const sources = new Set([...alerts.map(a => `alert:${a.id}`), ...errors.map(e => `error:${e.id}`), ...(diag?.checks || []).map((_, i) => `check:${i}`)]);
check('F2 every row of the three old pages (Advarsler, Fejl, Fejlfinding) is on the new page', oldPages.every(x => page.includes(x)), oldPages.filter(x => !page.includes(x)).join(','));
check('F2 ...each exactly once (no row in two parts)', page.length === new Set(page).size, page.join(','));
check('F2 ...and nothing on it that is not in a source', page.every(x => sources.has(x)) && page.length === sources.size, `${page.length} vs ${sources.size}`);

// ---------- F3 / F4: what is on top, and the number ----------
const expectTop = [...alerts.filter(a => !a.acked).map(a => `alert:${a.id}`),
  ...(diag?.checks || []).map((c, i) => [c, i]).filter(([c]) => c.level === 'error' && c.id !== 'alerts').map(([, i]) => `check:${i}`),
  ...errors.filter(e => NOW - e.at < 15 * MIN).map(e => `error:${e.id}`)];
check('F3 on top: the 2 unacknowledged alerts, the diagnosis\' error checks but «alerts», the 4 errors from the last 15 min (gateway + whiteboard)',
  JSON.stringify(R.action) === JSON.stringify(expectTop) && R.action.filter(x => x.startsWith('error:')).length === 4 && R.action.filter(x => x.startsWith('alert:')).length === 2, `${R.action} vs ${expectTop}`);
check('F3 below: the rest of the diagnosis in its own order (with the «alerts» check), the older errors newest first, the acknowledged alert',
  R.diagnosis.includes(`check:${ids.indexOf('alerts')}`) && JSON.stringify(R.diagnosis.map(x => Number(x.slice(6)))) === JSON.stringify([...R.diagnosis.map(x => Number(x.slice(6)))].sort((a, b) => a - b))
  && JSON.stringify(R.older) === JSON.stringify(errors.filter(e => NOW - e.at >= 15 * MIN).map(e => `error:${e.id}`)) && JSON.stringify(R.acked) === '["alert:al_old"]', JSON.stringify(R));
check('F4 the badge is the rows on top, computed here from the sources: alerts 2 + error checks + errors 4 - the «alerts» check is not counted again',
  R.badge === R.action.length && R.badge === expectTop.length && !R.action.includes(`check:${ids.indexOf('alerts')}`) && R.openAlerts === 2, `${R.badge} vs ${expectTop.length}`);
const oldSum = errors.length + (diag?.checks || []).filter(c => c.level !== 'ok').length + alerts.filter(a => !a.acked).length;
console.log(`the three old badges would have shown ${oldSum} (errors ${errors.length} + diagnosis not ok + alerts, with the alerts and the recent errors twice); the new tab shows ${R.badge}`);
check('F4 the 15-min rule is diagnose.js\' own (an error from the last 15 min still stands)', R.standingMs === 15 * MIN
  && /Date\.now\(\) - e\.at < 15 \* 60_000/.test(readFileSync(join(ROOT, 'mcp-server', 'remote', 'diagnose.js'), 'utf8')));

// ---------- F5 the diagnosis has not answered ----------
const U = run({ nowMs: NOW, alerts, checks: null, errors });
check('F5 no diagnosis yet: the page knows (loaded false), and counts only the alerts and errors - no check is invented',
  U.loaded === false && U.badge === 2 + 4 && U.diagnosis.length === 0 && !U.action.some(x => x.startsWith('check:')), JSON.stringify(U));
const E = run({ nowMs: NOW, alerts: [], checks: [], errors: [] });
check('F5 nothing anywhere: badge 0, empty page', E.badge === 0 && E.action.length === 0 && E.loaded === true);

// ---------- F6 the wiring ----------
const app = readFileSync(join(SRC, 'App.swift'), 'utf8'), iv = readFileSync(join(SRC, 'IssuesView.swift'), 'utf8'), nav = readFileSync(join(SRC, 'NavigationLogic.swift'), 'utf8');
const all = (await import('node:fs')).readdirSync(SRC).filter(f => f.endsWith('.swift')).map(f => readFileSync(join(SRC, f), 'utf8')).join('\n');
check('F6 the sidebar\'s number and the page are made by ONE call: pageCounts takes currentIssues().badge, IssuesView draws currentIssues()',
  /issues = currentIssues\(\)/.test(app) && /issues: issues\.badge/.test(app) && /let p = currentIssues\(\)/.test(iv) && /case \.fejl: return c\.issues/.test(nav));
check('F6 currentIssues reads the same three sources as the old pages: Alerts.shared, DiagStore.shared (nil until it answered), the merged errors (30, newest first; the whiteboard\'s only when one is installed, #1200)',
  /Alerts\.shared\.items\.map/.test(iv) && /checks: diag\.loaded \?/.test(iv) && /\(Panel\.shared\.snap\.errors \+ Whiteboard\.shared\.snap\.shownErrors\)\.sorted \{ \$0\.at > \$1\.at \}\.prefix\(30\)/.test(iv));
check('F6 «Fejl og advarsler» draws IssuesView in place of the three sections; «Kvittér alle» acknowledges as before (Alerts.acknowledgeAll)',
  /else if nav\.page == \.fejl \{ IssuesView\(\) \}/.test(app) && /var merged: Bool \{ self == \.nu \|\| self == \.fejl \}/.test(nav) && /alerts\.acknowledgeAll\(\)/.test(iv) && /func acknowledgeAll\(\)/.test(all));
// ---------- F7 (0.5.5): «Fejlfinding» shows what is not ok; the ok checks fold into «N tjek er ok» (F76); HIGH also on «Nu» (N1) ----------
check('F7 (F76) every check is in exactly one of «not ok» and «ok», in the diagnosis\' order - and the two together are «Fejlfinding» as before',
  JSON.stringify([...R.notOk, ...R.ok].sort()) === JSON.stringify([...R.diagnosis].sort()) && R.notOk.length + R.ok.length === R.diagnosis.length && R.ok.length > 0 && R.notOk.length > 0
  && R.ok.every(id => (diag?.checks || [])[Number(id.split(':')[1])].level === 'ok') && R.notOk.every(id => (diag?.checks || [])[Number(id.split(':')[1])].level !== 'ok'), JSON.stringify({ notOk: R.notOk, ok: R.ok }));
check('F7 ...the page draws the not-ok ones and folds the ok ones (closed) under «N tjek er ok»',
  /ForEach\(p\.diagnosisNotOk\) \{ row\(\$0\) \}/.test(iv) && /DisclosureGroup\(isExpanded: \$showOk\) \{\s*ForEach\(p\.diagnosisOk\) \{ row\(\$0\) \}/.test(iv) && /@State private var showOk = false/.test(iv)
  && /L\("1 tjek er ok"\) : L\("\\\(p\.diagnosisOk\.count\) tjek er ok"\)/.test(iv) && !/ForEach\(p\.diagnosis\) /.test(iv));
check('F7 (N1) the HIGH alerts «Nu» shows are exactly the unacknowledged HIGH alerts on top here', JSON.stringify(R.high) === JSON.stringify(alerts.filter(a => !a.acked && a.severity === 'HIGH').map(a => a.id)) && R.high.length > 0, JSON.stringify(R.high));
check('F6 the old views are gone - no second copy of a page anywhere (AlertsView, DiagnosticsView, the Errors section)',
  !/struct AlertsView|struct DiagnosticsView|AlertsView\(\)|DiagnosticsView\(\)|case "Errors": Section/.test(all));

rmSync(BASE, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
