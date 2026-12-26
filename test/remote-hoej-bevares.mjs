// Computer MCP Remote - R21: an unacknowledged HIGH alert stays in the list of 50 (mcp-server/remote/monitor.js).
//
// Measured 21/12: the 4 unacknowledged HIGH alerts stood at places 19, 27, 40 and 43 of alerts.json, and the oldest of them
// would have slid out after 8 new alerts (the list kept «the newest 50», whatever they were). The rule after R21:
//   alerts.json holds at most 50 alerts: first every UNACKNOWLEDGED HIGH one (the newest 50 of them if there are more),
//   then the newest of the rest, up to 50. The list is still ordered newest first (lastAt, else at).
// 22/12 (L4): when the HIGH ones would leave fewer than 5 places, the newest 5 unacknowledged MEDIUM keep theirs.
// «Unacknowledged» = not in alerts-ack.json at the time of the run (what the panel's «Kvittér» writes; readAlerts() and the
// run itself take the flag from there, not from the copy kept in alerts.json).
//
// Everything runs on the real monitor (runOnce, readAlerts) in a work folder of its own: CMCP_REMOTE_DIR, CMCP_STATE_DIR and the
// macOS notification are set before the module is loaded, and the test stops with exit 2 if a path is not inside that folder.
//   A  the measured case: 50 alerts, unacknowledged HIGH at 19/27/40/43, two acknowledged HIGH and two MEDIUM among the oldest,
//      8 new alerts - then one HIGH is acknowledged and 10 more come
//   B  more than 50 unacknowledged HIGH: the newest 45 of them plus the newest 5 unacknowledged MEDIUM (22/12, L4)
//   C  below the cap nothing is dropped
//   D  without an unacknowledged HIGH the list is still the newest 50
//   E  the cap constant stays (test/remote-robust.mjs reads «const KEEP = N;» from monitor.js)
// Run: node test/remote-hoej-bevares.mjs   Exit 0 = all passed - 1 = RØD (what R21 delivers is missing) - 2 = setup error.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync, realpathSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'remote-hoej-bevares-')));
process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));
process.on('uncaughtException', (e) => { console.error(`RØD: uventet fejl i monitor.js eller i prøven: ${String((e && e.stack) || e).split('\n').slice(0, 20).join('\n')}`); process.exit(1); });

process.env.CMCP_REMOTE_DIR = join(BASE, 'remote');
process.env.CMCP_STATE_DIR = join(BASE, 'state');
process.env.CMCP_MONITOR_NOTIFY = '0';
mkdirSync(process.env.CMCP_REMOTE_DIR, { recursive: true });
mkdirSync(process.env.CMCP_STATE_DIR, { recursive: true });

// monitor.js reaches oauth.js (through tunnel.js), which imports the MCP SDK's error classes. A copy of the repo has no node_modules
// (and this test never installs anything), so when the SDK cannot be found a stub with the five error classes stands in for it.
// Nothing the monitor does depends on them; where the SDK is installed, the real one is used.
const STUB = ['InvalidGrantError', 'InvalidTokenError', 'InvalidClientMetadataError', 'InvalidTargetError', 'InvalidRequestError'].map(n => `export class ${n} extends Error {}`).join('\n');
const HOOK = `const STUB = ${JSON.stringify('data:text/javascript,' + encodeURIComponent(STUB))};
export async function resolve(specifier, context, nextResolve) {
  try { return await nextResolve(specifier, context); }
  catch (e) { if (e && e.code === 'ERR_MODULE_NOT_FOUND' && /^@modelcontextprotocol\\/sdk\\//.test(specifier)) return { url: STUB, shortCircuit: true }; throw e; }
}`;
register('data:text/javascript,' + encodeURIComponent(HOOK), import.meta.url);

const MP = join(ROOT, 'mcp-server', 'remote', 'monitor.js'), SP = join(ROOT, 'mcp-server', 'remote', 'state.js');
if (!existsSync(MP) || !existsSync(SP)) { console.error(`setup error: ${existsSync(MP) ? SP : MP} findes ikke`); process.exit(2); }
const M = await import(MP);
const { PATHS } = await import(SP);
const OWN = [M.MON.alerts, M.MON.ack, M.MON.state, M.MON.alertsLog, PATHS.activity, M.AUDIT_PATH];
if (!OWN.every(p => typeof p === 'string' && p.startsWith(BASE + '/'))) { console.error(`setup error: en sti ligger uden for prøvens egen mappe: ${OWN.join(' | ')}`); process.exit(2); }

const fails = []; let checks = 0;
const check = (label, ok, detail = '') => { checks++; console.log(`${ok ? 'OK  ' : 'RØD:'} ${label}${detail ? ' - ' + String(detail).slice(0, 400) : ''}`); if (!ok) fails.push(label); };
const J = JSON.stringify;

// ---------- E: the cap constant is still where test/remote-robust.mjs reads it ----------
check('E monitor.js keeps «const KEEP = 50;» on a line of its own (test/remote-robust.mjs and diagnose.js count with it)',
  /^const KEEP = 50;/m.test(readFileSync(MP, 'utf8')));

// ---------- fixtures ----------
const MIN = 60_000, now = Date.now();
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const sid = (pos) => `al_s${String(pos).padStart(2, '0')}`;
const posOf = (id) => Number(String(id).slice(4));
const T = (pos) => now - 2 * 60 * MIN - pos * MIN;                 // place 1 is the newest seeded alert, all older than an hour
const RULE = { HIGH: 'stop', MEDIUM: 'risky-command', INFO: 'connection-approved' };
const seedAlert = (pos, severity, stored = false) => ({ id: sid(pos), at: T(pos), lastAt: T(pos), count: 1, severity, rule: RULE[severity],
  summary: `seed ${pos} ${severity}`, evidence: [], source: 'gateway', acknowledged: stored });
const approved = (name) => J({ at: now - 1000, client: name, clientId: `c_${name}`, tool: 'connect', outcome: 'ok', detail: 'approved on the Mac: read + execute' });
const twins = (n, tag) => range(1, n).flatMap(i => { const s = `${tag}${String(i).padStart(4, '0')}-aaaa-4bbb-8ccc-0000000000${String(i).padStart(2, '0')}`;
  return [{ pid: 80000 + i * 2, sessionId: s, name: `${tag}-a${i}`, status: 'busy' }, { pid: 80001 + i * 2, sessionId: s, name: `${tag}-b${i}` }]; });

/// One pass of the real monitor on files written here. fromStart: a new state (reads the whole activity log and uses `seed`).
function pass({ seed, acked, lines = [], live = [], at = now, fromStart = true }) {
  if (fromStart) {
    rmSync(M.MON.state, { force: true });
    writeFileSync(PATHS.activity, ''); writeFileSync(M.AUDIT_PATH, '');
    writeFileSync(M.MON.alerts, J({ updatedAt: now, alerts: seed }));
  }
  writeFileSync(M.MON.ack, J({ ids: acked }));
  if (lines.length) appendFileSync(PATHS.activity, lines.join('\n') + '\n');
  return M.runOnce({ now: at, live, fromStart });
}
const fileList = () => JSON.parse(readFileSync(M.MON.alerts, 'utf8')).alerts;
const logLines = () => (existsSync(M.MON.alertsLog) ? readFileSync(M.MON.alertsLog, 'utf8') : '').split('\n').filter(Boolean).length;
const newestFirst = (l) => l.every((a, i) => i === 0 || (l[i - 1].lastAt || l[i - 1].at) >= (a.lastAt || a.at));
const seededPositions = (l) => l.filter(a => /^al_s\d+$/.test(a.id)).map(a => posOf(a.id));
const missing = (l, positions) => positions.filter(p => !l.some(a => a.id === sid(p)));
const withPlace = (ps) => ps.map(p => `${sid(p)} (plads ${p})`).join(', ') || 'ingen';

// ---------- A: the measured case ----------
const HIGH_UNACKED = [19, 27, 40, 43], HIGH_ACKED = [46, 49], MEDIUM = [10, 47, 50], INFO_ACKED = [5, 30];
const sevA = (p) => [...HIGH_UNACKED, ...HIGH_ACKED].includes(p) ? 'HIGH' : MEDIUM.includes(p) ? 'MEDIUM' : 'INFO';
// the copy of the flag kept in alerts.json can be old: «Kvittér» writes alerts-ack.json, the monitor copies it at its next run. Two traps:
// the acknowledged HIGH (46, 49) still say false in alerts.json; place 43 says true there but is NOT in alerts-ack.json (the file is the truth).
const seedA = range(1, 50).map(p => seedAlert(p, sevA(p), p === 43));
const ackedA = [...HIGH_ACKED, ...INFO_ACKED].map(sid);
const logBefore = logLines();
const rA1 = pass({ seed: seedA, acked: ackedA, lines: range(1, 8).map(i => approved(`N${i}`)) });
const lA1 = fileList(), readA1 = M.readAlerts();
check('A setup: the run fired 8 new INFO alerts and the list had 50 before it', rA1.new.length === 8 && rA1.new.every(a => a.severity === 'INFO') && seedA.length === 50, J(rA1.new.map(a => a.summary)));
check('A alerts.json holds exactly 50 after 8 new alerts (the cap is not lifted)', lA1.length === 50 && new Set(lA1.map(a => a.id)).size === 50, `${lA1.length} alerts`);
const lostHigh = missing(lA1, HIGH_UNACKED);
check('A every unacknowledged HIGH alert (places 19, 27, 40, 43) is still in the list', lostHigh.length === 0, `mangler: ${withPlace(lostHigh)}`);
check('A the 8 oldest of the rest are the ones that go: 42 and 44-50 (an acknowledged HIGH at 46 and 49 and an unacknowledged MEDIUM at 47 and 50 are not kept)',
  J(range(1, 50).filter(p => missing(lA1, [p]).length)) === J([42, ...range(44, 50)]), `væk: ${withPlace(range(1, 50).filter(p => missing(lA1, [p]).length))}`);
check('A an acknowledged HIGH alert is not protected (alerts-ack.json decides, not the copy in alerts.json) - and one that alerts-ack.json does not name is, whatever the copy says',
  missing(lA1, HIGH_ACKED).length === 2 && missing(lA1, [43]).length === 0, `kvitterede HØJ der blev: ${withPlace(HIGH_ACKED.filter(p => !missing(lA1, [p]).length))}`);
check('A the list is still newest first: the 8 new first, then the old ones in their old order (the kept HIGH between them, not in front)',
  newestFirst(lA1) && lA1.slice(0, 8).every(a => !/^al_s/.test(a.id)) && J(seededPositions(lA1)) === J([...range(1, 41), 43]), J(seededPositions(lA1)));
check('A the same list is what the panel and security_alerts read (readAlerts): 50, the acknowledged flag follows alerts-ack.json, 48 unacknowledged',
  readA1.alerts.length === 50 && J(readA1.alerts.map(a => a.id)) === J(lA1.map(a => a.id)) && readA1.alerts.every(a => a.acknowledged === ackedA.includes(a.id))
  && lA1.every(a => a.acknowledged === ackedA.includes(a.id)) && readA1.unacknowledged === 48, `unacknowledged ${readA1.unacknowledged}`);
check('A alerts.jsonl (the log) gets the 8 new alerts as before', logLines() - logBefore === 8, `${logLines() - logBefore} linjer`);

// the person acknowledges the HIGH at place 43; 10 more alerts come. It is no longer protected; the other three still are.
const rA2 = pass({ acked: [...ackedA, sid(43)], lines: range(1, 10).map(i => approved(`M${i}`)), at: now + MIN, fromStart: false });
const lA2 = fileList();
check('A step 2 setup: the second run fired 10 new alerts', rA2.new.length === 10, `${rA2.new.length}`);
check('A step 2: still 50, and the three unacknowledged HIGH (19, 27, 40) are still in the list',
  lA2.length === 50 && missing(lA2, [19, 27, 40]).length === 0, `${lA2.length} alerts; mangler: ${withPlace(missing(lA2, [19, 27, 40]))}`);
check('A step 2: the HIGH that was acknowledged (43) is now an ordinary old alert and goes, with the oldest of the rest; the 18 new are all in; the list is newest first',
  J(seededPositions(lA2)) === J([...range(1, 31), 40]) && lA2.filter(a => !/^al_s/.test(a.id)).length === 18 && newestFirst(lA2), J(seededPositions(lA2)));

// ---------- B: more than 50 unacknowledged HIGH ----------
const seedB = range(1, 50).map(p => seedAlert(p, p <= 5 ? 'MEDIUM' : 'HIGH'));
const rB = pass({ seed: seedB, acked: [], live: twins(10, 'b') });
const lB = fileList();
check('B setup: 10 new unacknowledged HIGH alerts (two processes on one session id each) on top of 45 old ones', rB.new.length === 10 && rB.new.every(a => a.severity === 'HIGH'), J(rB.new.map(a => a.rule)));
// 22/12-2026 (SR5, L4): HIGH no longer takes all 50 places - the newest 5 unacknowledged MEDIUM keep theirs, so a new one reaches the panel
check('B 55 unacknowledged HIGH: the list holds 45 of them and the 5 unacknowledged MEDIUM, 50 in all', lB.length === 50 && lB.filter(a => a.severity === 'HIGH').length === 45 && lB.filter(a => a.severity === 'MEDIUM').length === 5,
  `${lB.length} alerter, ${lB.filter(a => a.severity !== 'HIGH').length} ikke-HØJ`);
check('B ...the newest 45 HIGH: the 10 new and the old ones from place 6 to 40, plus the MEDIUM at 1-5; the 10 oldest HIGH (41-50) go; newest first',
  J(seededPositions(lB)) === J(range(1, 40)) && lB.filter(a => !/^al_s/.test(a.id)).length === 10 && newestFirst(lB), J(seededPositions(lB)));

// ---------- C: below the cap nothing is dropped ----------
const seedC = range(1, 12).map(p => seedAlert(p, [4, 9, 11].includes(p) ? 'HIGH' : 'INFO'));
const rC = pass({ seed: seedC, acked: [sid(11)], lines: range(1, 3).map(i => approved(`C${i}`)) });
const lC = fileList();
check('C 12 old alerts + 3 new = 15: all are kept, newest first (nothing is dropped below the cap)', rC.new.length === 3 && lC.length === 15 && J(seededPositions(lC)) === J(range(1, 12)) && newestFirst(lC), `${lC.length} alerter`);

// ---------- D: no unacknowledged HIGH - the newest 50, as before ----------
const seedD = range(1, 50).map(p => seedAlert(p, p % 7 === 0 ? 'MEDIUM' : 'INFO'));
const rD = pass({ seed: seedD, acked: [sid(45), sid(50)], lines: range(1, 5).map(i => approved(`D${i}`)) });
const lD = fileList();
check('D without an unacknowledged HIGH the list is the newest 50: the 5 new and the old ones from place 1 to 45; newest first',
  rD.new.length === 5 && lD.length === 50 && J(seededPositions(lD)) === J(range(1, 45)) && newestFirst(lD), `${lD.length} alerter; ${J(seededPositions(lD))}`);

console.log(fails.length ? `\nRØD: ${fails.length} af ${checks} kontroller - ${fails.join(' | ')}` : `\nALT BESTAAET (${checks} kontroller)`);
process.exit(fails.length ? 1 : 0);
