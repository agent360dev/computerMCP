// The monitor's alert texts in the panel, ONE of every form (ST-2, ST-3 of the 21/12 measurement on a copy of the real alerts.json,
// 50 alerts): remote-panel/Sources/NowLogic.swift alertSummaryText. The alerts are written in English by mcp-server/remote/monitor.js
// and alerts.json keeps the last 50, so the panel meets the monitor's OLD wordings too. Measured here (the expectations below are
// written by hand, not derived from the code):
//   F1  the fixture covers the monitor: every fixed text monitor.js fires is in test/fixtures/alert-former.json (so a new rule in the
//       monitor makes THIS test red until the panel knows it - the instrument is calibrated on a planted text first)
//   F2  Danish: every form is changed (no summary shown as the monitor wrote it), and no shown text keeps an English value word
//       (« until », «on for», «read», «execute», «switched»)
//   F3  Danish, the forms with a value in them - the exact words: Terminal access in its four forms (the old HH:MM:SS, today, another
//       day, «switched off»; with and without «for <platform>») and the rights of a connection («read», «read + execute»)
//   F4  Danish, a part that cannot be read with certainty is shown as written - never hidden, never guessed
//   F5  English: every form is the monitor's own text, letter for letter - the detail too - and no text asked for lacks English
// Run: node --no-warnings test/remote-panel-advarsel-former.mjs   Exit 0 = all passed - 1 = DUMP - 2 = setup error.
// NowLogic.swift and the logic it uses are compiled with test/remote-panel-advarsel-former-harness.swift (no window).
// CMCP_PANEL_SOURCES points a mutation run at a copy of remote-panel/Sources.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
// a crash anywhere (the harness's answer, the fixture) is a setup error, and the work folder goes with it (the exit handler below)
process.on('uncaughtException', (e) => { console.error(`setup error: ${e && e.message}`); process.exit(2); });
// resolved BEFORE the check: a TMPDIR that is a link into the live folder is refused too
const TMP = realpathSync(process.env.TMPDIR || '/tmp');
if (/^(\/private)?\/tmp\//.test(TMP + '/') || TMP.includes('/.local/state/computer-mcp')) { console.error(`setup error: TMPDIR ${TMP} is not a private work folder`); process.exit(2); }
const BASE = realpathSync(mkdtempSync(join(TMP, 'padf-')));
process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 600) : ''}`); if (!c) fails.push(l); };
const J = JSON.stringify;
const FIX = JSON.parse(readFileSync(join(ROOT, 'test', 'fixtures', 'alert-former.json'), 'utf8')).forms;
const SUMMARIES = FIX.map(f => f.summary);

const FILES = ['NowLogic.swift', 'QueueLogic.swift', 'IssuesLogic.swift', 'WhiteboardLogic.swift', 'TerminalLogic.swift', 'PermissionLogic.swift', 'ProcessRun.swift', 'CodeIdentity.swift', 'I18n.swift'];
const H = join(BASE, 'former-harness');
try {
  execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
    '-module-cache-path', join(BASE, 'swift-cache'), '-o', H, ...FILES.map(f => join(SRC, f)), join(ROOT, 'test', 'remote-panel-advarsel-former-harness.swift')],
    { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });
} catch (e) { console.error('setup error: the harness did not compile'); process.exit(2); }
const run = (lang, list, env = {}) => { const f = join(BASE, `in-${lang}-${list.length}.json`); writeFileSync(f, J(list));
  return JSON.parse(execFileSync(H, [f], { encoding: 'utf8', env: { ...process.env, ...env, CMCP_LANGUAGE: lang }, timeout: 60_000 }).trim().split('\n').pop()); };

// ---------- F1: the fixture covers the monitor ----------
{ const src = readFileSync(join(ROOT, 'mcp-server', 'remote', 'monitor.js'), 'utf8');
  const fixed = [...src.matchAll(/fire\('(?:HIGH|MEDIUM|INFO)', '[a-z0-9-]+', '([^'\n]+)'/g)].map(m => m[1]);
  const missing = fixed.filter(t => !SUMMARIES.includes(t));
  check(`F1 every fixed text monitor.js fires (${fixed.length}) is in the fixture`, fixed.length >= 12 && missing.length === 0, J(missing));
  // calibration: the same scan on a monitor with a text the fixture lacks names it
  const planted = src + "\nfire('HIGH', 'planted', 'A text the fixture does not have', [], 'x');";
  const found = [...planted.matchAll(/fire\('(?:HIGH|MEDIUM|INFO)', '[a-z0-9-]+', '([^'\n]+)'/g)].map(m => m[1]).filter(t => !SUMMARIES.includes(t));
  check('F1 calibration: a planted text the fixture lacks is found by the same scan', J(found) === J(['A text the fixture does not have']), J(found));
  const templates = ['New connection approved: ', 'Terminal access switched on (', 'Risky terminal command: ', 'Two Claude Code processes share session ', 'Remote access switched on', 'Remote access switched off'];
  const inMonitor = (t) => t.startsWith('Remote access switched ') ? src.includes('Remote access ${') && src.includes(`'${t.slice('Remote access '.length)}'`) : src.includes(t.replace(/\($/, ''));
  check('F1 ...and the monitor\'s templates each have a form in the fixture', templates.every(t => inMonitor(t) && SUMMARIES.some(s => s.startsWith(t))), J(templates.filter(t => !inMonitor(t) || !SUMMARIES.some(s => s.startsWith(t)))));
  check('F1 ...the two old wordings from the monitor\'s history are there (commit 7bee368 and 8d6554f)',
    SUMMARIES.includes('A refresh token was used twice - the connection was revoked (possible stolen token)') && SUMMARIES.includes('A client from a non-ChatGPT address tried to register')); }

// ---------- F2: Danish, every form is changed ----------
const DA = run('da', SUMMARIES), EN = run('en', SUMMARIES);
const shownDa = DA.shown || [];
check(`F2 Danish: all ${SUMMARIES.length} forms are shown (the harness answered)`, shownDa.length === SUMMARIES.length, `${shownDa.length}`);
const unchanged = SUMMARIES.filter((s, i) => shownDa[i] === s);
check('F2 Danish: no summary is shown as the monitor wrote it', unchanged.length === 0, J(unchanged));
const VALUE_WORDS = [/ until /, /\bon for\b/, /\bread\b/, /\bexecute\b/, /\bswitched\b/];
const english = shownDa.map((t, i) => [SUMMARIES[i], t]).filter(([, t]) => VALUE_WORDS.some(re => re.test(t)));
check('F2 Danish: no shown text keeps an English value word (« until », «on for», «read», «execute», «switched»)', english.length === 0, J(english));
// calibration: the scan finds the words it looks for
check('F2 calibration: the scan names the monitor\'s own English texts that hold such a word',
  SUMMARIES.filter(s => VALUE_WORDS.some(re => re.test(s))).length >= 10);

// ---------- F3: the exact Danish words ----------
const T = (d) => `Terminal access switched on (${d})`, TD = (d) => `Terminal-adgang slået til (${d})`;
const C = (d) => `New connection approved: ${d}`, CD = (d) => `Ny forbindelse godkendt: ${d}`;
const TABLE = [
  // the old wordings (ST-2)
  ['A refresh token was used twice - the connection was revoked (possible stolen token)', 'Et fornyelsestoken blev brugt to gange - forbindelsen blev tilbagekaldt (muligvis et stjålet token)'],
  ['A client from a non-ChatGPT address tried to register', 'En klient fra en adresse, der ikke er ChatGPT, forsøgte at registrere sig'],
  // the rights of a connection (ST-3): «read» -> «læse», «execute» -> «udføre», joined with « + » as in the connection's row
  [C('ChatGPT (read + execute)'), CD('ChatGPT (læse + udføre)')],
  [C('Cursor (read)'), CD('Cursor (læse)')],
  [C('Claude (work) (read + execute)'), CD('Claude (work) (læse + udføre)')],
  [C('ChatGPT (execute)'), CD('ChatGPT (udføre)')],
  [C('ChatGPT (read + admin)'), CD('ChatGPT (læse + admin)')],        // a word the panel does not know stands as the monitor wrote it
  // Terminal access: the clock as the top line writes it (HH.mm, «d. MMM kl. HH.mm»), the end as the switch writes it («til du slår den fra»)
  [T('on until 21:22:47'), TD('til 21.22.47')],
  [T('on until 21:22'), TD('til 21.22')],
  [T('on for ChatGPT (a1b2c3d4) until 21:22'), TD('for ChatGPT (a1b2c3d4) til 21.22')],
  [T('on until 22 Dec 09:05'), TD('til 22. dec. kl. 09.05')],
  [T('on for Claude Code (e5f6a7b8) until 3 Sept 10:00'), TD('for Claude Code (e5f6a7b8) til 3. sep. kl. 10.00')],
  [T('on for Cursor / Grok Bot (c0d1e2f3) until 5 May 00:00'), TD('for Cursor / Grok Bot (c0d1e2f3) til 5. maj kl. 00.00')],
  [T('on until switched off'), TD('til du slår den fra')],
  [T('on for ChatGPT (a1b2c3d4) until switched off'), TD('for ChatGPT (a1b2c3d4), til du slår den fra')],
  // edge cases (review 21/12): a leap day, and a name that itself holds « until » (the LAST « until » ends the name)
  [T('on until 29 Feb 23:59'), TD('til 29. feb. kl. 23.59')],
  [T('on for Wait until ready (0a1b2c3d) until 21:22'), TD('for Wait until ready (0a1b2c3d) til 21.22')],
];
const tableIn = TABLE.map(r => r[0]);
const tableDa = run('da', tableIn).shown || [];
const wrongDa = TABLE.map(([s, want], i) => [s, tableDa[i], want]).filter(([, got, want]) => got !== want);
check(`F3 Danish: the exact words for the old wordings, the rights and Terminal access's four forms (${TABLE.length} texts)`, wrongDa.length === 0, J(wrongDa.slice(0, 3).map(([s, got, want]) => ({ s, got, want }))));
// the end time is the monitor's clock text, re-written - never moved by the Mac's time zone (the same words 14 hours east and 10 west)
for (const tz of ['Pacific/Kiritimati', 'Pacific/Honolulu']) {
  const got = run('da', tableIn, { TZ: tz }).shown || [];
  const wrongTz = TABLE.map(([s, want], i) => [s, got[i], want]).filter(([, g, want]) => g !== want);
  check(`F3 ...the same words with the Mac in ${tz}`, wrongTz.length === 0, J(wrongTz.slice(0, 3)));
}
// F3 also: every terminal and rights form in the fixture is in the table (the table pins them, the fixture covers them)
check('F3 ...the table holds every Terminal access and connection form of the fixture',
  SUMMARIES.filter(s => /^(Terminal access switched on|New connection approved)/.test(s)).every(s => tableIn.includes(s)), J(SUMMARIES.filter(s => /^(Terminal access switched on|New connection approved)/.test(s) && !tableIn.includes(s))));

// ---------- F4: what cannot be read with certainty stands as written ----------
const UNREAD = [
  T('on until -'), T('on until 25:61'), T('on until 21:22:99'), T('on until 31 Feb 09:05'), T('on until 22 Xyz 09:05'), T('on until tomorrow'), T('on for until 21:22x'),
  T('something else'), T(''), 'Terminal access switched on ', 'Terminal access switched on (on until 21:22',
];
const unreadDa = run('da', UNREAD).shown || [];
// the head is translated (a known template); the detail that cannot be read stays as written, inside the same parentheses
// (an EMPTY detail, a missing bracket: not the monitor's template at all - the whole text stands as written, as it does today)
const wantUnread = UNREAD.map(s => s.startsWith('Terminal access switched on (') && s.endsWith(')') && s.length > 'Terminal access switched on ()'.length ? TD(s.slice('Terminal access switched on ('.length, -1)) : s);
const wrongUnread = UNREAD.map((s, i) => [s, unreadDa[i], wantUnread[i]]).filter(([, got, want]) => got !== want);
check('F4 Danish: a Terminal detail that cannot be read with certainty (no time, an impossible time or date, an unknown month, free text) is shown as written', wrongUnread.length === 0, J(wrongUnread.slice(0, 3)));

// ---------- F5: English = the monitor's text, letter for letter ----------
const shownEn = EN.shown || [];
const wrongEn = SUMMARIES.map((s, i) => [s, shownEn[i]]).filter(([s, got]) => got !== s);
check('F5 English: every form is shown as the monitor wrote it, letter for letter', shownEn.length === SUMMARIES.length && wrongEn.length === 0, J(wrongEn.slice(0, 3)));
const enAll = run('en', [...tableIn, ...UNREAD]);
check('F5 English: the same for the texts with values (the old wordings, rights, the four Terminal forms, the unreadable ones)',
  J(enAll.shown) === J([...tableIn, ...UNREAD]), J([...tableIn, ...UNREAD].map((s, i) => [s, enAll.shown?.[i]]).filter(([s, g]) => g !== s).slice(0, 3)));
check('F5 English: no text asked for lacks English (panelMissingEnglish() is empty)', Array.isArray(EN.missing) && EN.missing.length === 0 && Array.isArray(enAll.missing) && enAll.missing.length === 0, J([EN.missing, enAll.missing]));

console.log(fails.length ? `\nDUMPET: ${fails.length} of ${checks} - ${fails.join(' | ')}` : `\nALT BESTAAET (${checks} checks)`);
process.exit(fails.length ? 1 : 0);
