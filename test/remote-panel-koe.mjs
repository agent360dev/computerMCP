// «Chats og kø» (ejeren 20/11 ~15.1x: «… overblik over hvad der kører, hvad der er inaktivt og hvad der venter os til at fortsætte,
// så kan du vise hvad der afventer os i toppen og aktive under … det ui skal ligne en rigtig kø og process og sikre alt virker per
// køen og direkte i voice»). ONE fixture queue, read by the panel AND by the voice, and compared. Measured:
//   Q1 the panel's path: `cli.js overview --json` (the CLI the panel runs) -> QueueLogic.swift's own reader and grouping (compiled
//      with a harness) puts every fixture chat in the expected group - expectations written here by hand, not by the code
//   Q2 the voice's path: ChatGPT's bridge_overview (RemoteTools, in this process, the same queue) gives the SAME order and the SAME
//      numbers: «Venter på dig» and «Kører» session by session, «Inaktive» by count and name, the summary line word for word
//   Q3 «Venter på dig» is B11's attention (attentionOf - what the notification announces) plus the approvals that wait - nothing else
//   Q4 the voice answers with ONE sentence first («N venter på dig: …; N kører …; N inaktive.»), the counts outside the data fence
//      (no chat text there), the sentence as the first line inside it, then the details; a filter says «(filtered)»
//   Q5 a real queue and process: the delivery's steps sendt → modtaget → i gang → færdig/blokeret with B11's receipts, the order
//      numbers, «Kører» ordered as B11 orders it (the stalled first), only «Venter på dig» and «Kører» open from the start
//   Q6 no chat text beyond the name and ONE line: the secret written into every question, summary, instruction and approval is in
//      the panel's JSON only inside `queue.line` (≤ 100 characters, one line), never in the sentence the voice reads aloud
//   Q7 the waited words are the same in Swift and JS («12 min», «2 t 5 min», «3 døgn»)
//   Q8 the wiring: the page and the sidebar's number group the same rows (one call each to queueGroups on store.chats), the store
//      reads each row with queueItem, a change in the gateway's `attention` reads the queue again at once, «Chats» draws ChatsQueueView
//   gl-2e's review 20/11:
//   Q10 the one line is plain text in the panel AND the voice, and the same in both: no **, __, backticks or link syntax, no
//      leading emoji or doorbell mark («**X · 🟡 venter dit valg**» goes, the question stays)
//   Q11 Se · Sende · Vække once: what most chats share is said once above the list (its reason is the header line); a row shows its
//      own only where it differs - with Remote off no row repeats it, with Remote on exactly the rows that differ show it
//   review of 922f02a (20/11 aften):
//   F1 every chat B11 gives to ejeren (owner «ejeren»: hung, blocked, old, a queue without postbud) stands in «Venter på dig» and in
//      the tab's number, the same in panel and voice - the voice never says «Intet venter på dig» while it lists their tasks
//   F2/F8 UKENDT (the process list could not be read) stands last in «Arbejder» (question 1), open, counted apart - never «inaktiv»;
//      panel and voice agree
//   F3 an approval from the board waits from when it was asked, not from the chat's older item
//   F5 a key split by markup (AKIA**…**, ghp_**…**) is redacted after the markup goes
//   F6 «Alle chats»/«De fleste chats» only when true (a real majority, at least 2); one chat's own reason stands on its row
//   delta review of 22bd893 (21/11):
//   D1 a chat that waits in its own window (B11 M10, Claude Code's «waiting»), whose old question was answered already: the panel's
//      line, the voice's `what` and its action say what B11's notification says («chatten venter på dig i sit vindue …», «svar i
//      chatten»), the sentence says «venter i sit vindue» - never the old question, never «svar chatten»
//   0.5.5 (the panel simplification, the owner's yes 30/11 to questions 2 and 4):
//   Q12 «NÆSTE» is the first chat in «Venter på dig» - the same chat the voice names first
//   Q13 an OPEN chat the bridge does not know that waits for the owner in its own window: the panel counts the same open chats outside
//      the queue as ChatGPT (`not_registered`), shows that one as waiting (its label and line), and the notification with sound
//      (the gateway's attention round) announces it - by the same rule (outsideBridge)
//   Q14 question 1 (the owner 1/12 22.0x: the recommendation): an UKENDT chat stands in «Arbejder», and the other outcome (a fourth
//      group, as before) is measured too
//   review 2/12 of the panel (REVIEW-PANEL.md):
//   F8 (fund 7) an UKENDT row in «Arbejder» has no queue number; the rows that work are numbered 1..n without gaps - the voice's `nr`
//   Q15 (fund 1) only an open chat outside the bridge waits, none in the queue: the sentence on top does not say «0 venter på dig»,
//      «Venter på dig» does not say «Intet venter på dig.», and the sidebar and the sentence say the SAME number - with presses too
// Isolated: CMCP_REMOTE_DIR / CMCP_STATE_DIR / CMCP_CLAUDE_PROJECTS / CMCP_WHITEBOARD_DIR in a fresh temp folder before anything is
// imported; a stand-in `claude agents --json`. Never the live state.
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, readFileSync, readdirSync, realpathSync, utimesSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the panel's Danish texts (English: test/i18n-panel.mjs)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pkoe-')));
const DIR = join(BASE, 'remote'), STATE = join(BASE, 'state'), PROJ = join(BASE, 'projects'), WB = join(BASE, 'wb');
for (const d of [DIR, join(STATE, 'laase'), PROJ, WB]) mkdirSync(d, { recursive: true });
const BIN = join(BASE, 'claude'), LIVE = join(BASE, 'live.json');
Object.assign(process.env, { CMCP_REMOTE_DIR: DIR, CMCP_STATE_DIR: STATE, CMCP_CLAUDE_PROJECTS: PROJ, CMCP_CODEX_SESSIONS: join(BASE, 'codex'), CMCP_WHITEBOARD_DIR: WB, CMCP_CLAUDE_BIN: BIN, CMCP_REMOTE_TEST: '1',
  CMCP_LANGUAGE: 'da' });   // #1199: these checks read the Danish texts - the overview speaks English unless told Danish (also the CLI child)
delete process.env.CMCP_MODE; delete process.env.CMCP_BACKGROUND;
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { chatOverview, attentionOf, queueWaited, plainLine, queueSpeech, successorsFrom } = await import(join(ROOT, 'mcp-server', 'remote', 'overview.js'));
const { panelOverview } = await import(join(ROOT, 'mcp-server', 'remote', 'panel-overview.js'));
const { RemoteTools } = await import(join(ROOT, 'mcp-server', 'remote', 'tools.js'));

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s+/g, ' ').slice(0, 500) : ''}`); if (!c) fails.push(l); };
const SECRET = 'HEMMELIGT-CHATINDHOLD-4471';
const NOW = Date.now(), MIN = 60_000;
const id = (n) => `${String(n).padStart(2, '0').repeat(4)}-aaaa-4bbb-8ccc-0000000000${String(n).padStart(2, '0')}`;

// ---------- the fixture queue: every state the queue has ----------
const b = new Bridge(DIR);
const K = ['needs', 'appr', 'workappr', 'hung', 'failed', 'stuck', 'answered', 'working', 'delivered', 'started', 'done', 'idle1', 'idle2', 'old', 'board', 'awaiting'];
const S = Object.fromEntries(K.map((k, i) => [k, id(i + 1)]));
const TX = {};
for (const k of K) {
  const dir = join(PROJ, `-proj-${k}`); mkdirSync(dir, { recursive: true });
  TX[k] = join(dir, `${S[k]}.jsonl`);
  writeFileSync(TX[k], JSON.stringify({ type: 'user', message: { content: `${SECRET} i samtalen for ${k}` } }) + '\n');
  b.register({ agent: 'claude', sessionId: S[k], label: `chat-${k}`, transcript: TX[k], waitMinutes: 0 });
}
// the question is the line (B11's askOf, since 9e976bf R4Q: the question ALONE - what stands before it, even in the same sentence, is not
// the line): CANARY stands before the question and must reach neither the line nor the panel's JSON; the question itself carries markup,
// a link and the secret, and is longer than 100 characters
const CANARY = 'KANARIE-FOER-SPOERGSMAALET-4471';
const LONG = 'Alt er bygget og testet.\n\n' + `${CANARY} \`npm test\` er __grøn__ - se [rapporten](https://x.example/r), og skal jeg ${SECRET} \`npm test\` køre igen - se [rapporten](https://x.example/r) - og ` + 'så sende det hele videre til prod og '.repeat(4) + 'nu?';
b.enqueue({ agent: 'claude', sessionId: S.needs, body: `**X · 🟡 venter dit valg**\n${LONG}`, doorbell: true });
b.reportTurn({ agent: 'claude', sessionId: S.appr, body: `Må jeg?\n\`\`\`cmcp-approval\n{"action":"${SECRET} git push","risk":"high","why":"${SECRET}"}\n\`\`\`` });
b.reportTurn({ agent: 'claude', sessionId: S.workappr, body: `Må jeg også?\n\`\`\`cmcp-approval\n{"action":"${SECRET} rm build","risk":"low","why":"${SECRET}"}\n\`\`\`` });
// a delivery the sweep marked blocked (5 min queued, nothing started it - tools.js lifecycleSweep): B11's end state «blocked»
const dF = b.send({ sessionId: S.failed, instruction: `${SECRET} gør det` }); b.markBlocked(dF.id, 'queued 5 min, and nothing started it (no mod, no postbud)');
b.send({ sessionId: S.stuck, instruction: `${SECRET} venter på en lukket chat` });
b.enqueue({ agent: 'claude', sessionId: S.answered, body: `${SECRET} skal jeg sende mailen?`, doorbell: true });
await new Promise(r => setTimeout(r, 5));
b.send({ sessionId: S.answered, instruction: `${SECRET} ja, send den` });
const dD = b.send({ sessionId: S.delivered, instruction: `${SECRET} byg det` });
b.db.prepare("UPDATE deliveries SET status = 'handed_over', delivered_at = ?, via = 'postbud' WHERE id = ?").run(NOW - 3 * MIN, dD.id);
const dS = b.send({ sessionId: S.started, instruction: `${SECRET} test det` });
b.db.prepare("UPDATE deliveries SET status = 'confirmed', delivered_at = ?, confirmed_at = ?, started_at = ?, via = 'postbud' WHERE id = ?").run(NOW - 9 * MIN, NOW - 9 * MIN, NOW - 8 * MIN, dS.id);
b.enqueue({ agent: 'claude', sessionId: S.done, body: `**X · 🟢 færdig**\n${SECRET} det er gjort.`, doorbell: true });
// an instruction older than 6 h held for a closed chat (B11 RC3 step 6, markStale): «gammel levering», the owner's to decide
const dO = b.send({ sessionId: S.old, instruction: `${SECRET} en gammel ordre` });
b.db.prepare('UPDATE deliveries SET created_at = ? WHERE id = ?').run(NOW - 7 * 3600_000, dO.id); b.markStale(b.delivery(dO.id), b.session(S.old));
// an approval from the board (requestTaskApproval: no item of its own) on a chat whose newest item is 3 h old (review F3)
b.enqueue({ agent: 'claude', sessionId: S.board, body: '**Y · 🟢 færdig**\nrapporten er skrevet', doorbell: true });
b.db.prepare('UPDATE items SET created_at = ? WHERE session_id = ?').run(NOW - 180 * MIN, S.board);
const aprBoard = b.requestTaskApproval({ sessionId: S.board, taskId: 't1', action: 'kør opgaven', hash: 'a'.repeat(64), risk: 'low' });
// delta review D1 (B11 M10): the chat asked 2 h ago, the owner answered (a delivery sent after the question, started), and now Claude Code
// says it waits in its own window (a permission prompt). Its newest item is still the old, answered question - which must reach neither
// the panel nor the voice's queue as its line
const OLDQ = 'GAMMELT-SPOERGSMAAL-4471';
b.enqueue({ agent: 'claude', sessionId: S.awaiting, body: `**W · 🟡 venter dit valg**\nAlt er grønt. Skal jeg sende ${OLDQ} til prod?`, doorbell: true });
b.db.prepare('UPDATE items SET created_at = ? WHERE session_id = ?').run(NOW - 120 * MIN, S.awaiting);
const dA = b.send({ sessionId: S.awaiting, instruction: `${SECRET} ja, send den` });
b.db.prepare("UPDATE deliveries SET status = 'confirmed', delivered_at = ?, confirmed_at = ?, started_at = ?, via = 'postbud' WHERE id = ?").run(NOW - 30 * MIN, NOW - 30 * MIN, NOW - 29 * MIN, dA.id);
const AWAIT_LINE = 'chatten venter på dig i sit vindue: en tilladelse eller et svar';
// conversation times: fresh for the working ones, 25 min for the hung one, old for the rest
const ago = (k) => ({ workappr: 0.2, working: 0.3, hung: 25, awaiting: 4 }[k] ?? 60);
for (const k of K) { const t = (NOW - ago(k) * MIN) / 1000; utimesSync(TX[k], t, t); }
const live = [
  { sessionId: S.workappr, pid: 31, kind: 'interactive', status: 'busy', name: 'chat-workappr' }, { sessionId: S.working, pid: 32, kind: 'interactive', status: 'busy' },
  { sessionId: S.hung, pid: 33, kind: 'interactive', status: 'busy' }, { sessionId: S.needs, pid: 34, kind: 'interactive', status: 'idle' },
  { sessionId: S.appr, pid: 35, kind: 'interactive', status: 'idle' }, { sessionId: S.answered, pid: 36, kind: 'interactive', status: 'idle' },
  { sessionId: S.delivered, pid: 37, kind: 'interactive', status: 'idle' }, { sessionId: S.started, pid: 38, kind: 'interactive', status: 'idle' },
  { sessionId: S.done, pid: 39, kind: 'interactive', status: 'idle' }, { sessionId: S.board, pid: 41, kind: 'interactive', status: 'idle' },
  { sessionId: S.awaiting, pid: 42, kind: 'interactive', status: 'waiting' },
  { sessionId: 'ffffffff-aaaa-4bbb-8ccc-000000000099', pid: 40, kind: 'interactive', status: 'idle', name: 'uregistreret-chat' },
  // Q13: an open chat the bridge does not know, waiting for the owner in its own window (Claude Code's «waiting»)
  { sessionId: 'ffffffff-aaaa-4bbb-8ccc-000000000098', pid: 43, kind: 'interactive', status: 'waiting', name: 'uregistreret-venter' }];
const UW = 'ffffffff-aaaa-4bbb-8ccc-000000000098', UI = 'ffffffff-aaaa-4bbb-8ccc-000000000099';
writeFileSync(LIVE, JSON.stringify(live));
writeFileSync(BIN, `#!/bin/sh\ncat ${JSON.stringify(LIVE)}\n`); chmodSync(BIN, 0o755);
writeFileSync(join(DIR, 'status.json'), JSON.stringify({ pid: process.pid, port: 47999, remoteEnabled: true, heartbeatAt: Date.now(), terminalUntil: Date.now() + 3600_000,
  clients: [{ name: 'ChatGPT', scopes: ['read', 'execute'], sessions: 1 }] }));
b.close?.();

// ---------- the panel's path: the CLI, then QueueLogic.swift ----------
let cli = '', code = 0;
try { cli = execFileSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'overview', '--json'], { env: process.env, encoding: 'utf8', timeout: 60_000 }); }
catch (e) { code = e.status ?? 1; cli = String(e.stdout || ''); }
let J = null; try { J = JSON.parse(cli); } catch { /* not JSON */ }
check('setup: cli.js overview --json answers with one JSON object (the panel\'s source)', code === 0 && !!J, cli.slice(0, 200));
// a loaded Mac can make `claude agents --json` time out: then every busy chat is UKENDT, and the groups below would be measured on
// another queue than the one built here (seen in a mutant run 20/11 at full load) - said as a setup failure, never as a result
check('setup: the CLI read the stand-in process list (liveKnown), so the states are the fixture\'s', J?.chats?.liveKnown === true, JSON.stringify(J?.chats?.liveKnown));
const cliFile = join(BASE, 'overview.json'); writeFileSync(cliFile, cli);
const H = join(BASE, 'koe-harness');
// A function measured here that the given sources do not have (an older tree through CMCP_PANEL_SOURCES): that part of the harness is
// left out (`#if HAS_…`), and its checks are a DUMP - never a compile error that hides every other check.
const HAS = [['HAS_SUMMARY_TAPS', 'QueueLogic.swift', 'func summary(taps:'], ['HAS_NOW_EMPTY', 'NowLogic.swift', 'func nowEmptyLine(rows: Int, outsideOpen: Int, outsideWaiting: Int, loaded: Bool, failed: Bool, error: String?)'],
  ['HAS_RUNNING_NUMBERS', 'QueueLogic.swift', 'func queueRunningNumbers(']];
const DEFS = HAS.filter(([, f, sig]) => readFileSync(join(SRC, f), 'utf8').includes(sig)).flatMap(([d]) => ['-D', d]);
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`, ...DEFS,
  '-o', H, ...['QueueLogic.swift', 'NowLogic.swift', 'TerminalLogic.swift', 'I18n.swift'].map(f => join(SRC, f)), join(ROOT, 'test', 'remote-panel-koe-harness.swift')], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });
const PAIRS = [[NOW - 20_000, NOW], [NOW - 12 * MIN, NOW], [NOW - 59.6 * MIN, NOW], [NOW - 125 * MIN, NOW], [NOW - 120 * MIN, NOW], [NOW - 47.9 * 60 * MIN, NOW], [NOW - 3 * 1440 * MIN, NOW], [NOW + 5 * MIN, NOW], [0, NOW]];
const P = JSON.parse(execFileSync(H, [cliFile, JSON.stringify(PAIRS)], { encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop());
const name = (sid) => K.find(k => S[k] === sid) || (sid === UW ? 'uregistreret-venter' : sid.startsWith('ffffffff') ? 'uregistreret' : sid);
const names = (xs) => xs.map(name).join(',');

// ---------- Q1: every chat where it belongs (written by hand) ----------
// F1: the hung chat, the blocked and the old delivery, and the two queues no postbud checks are the owner's (B11's owner) - they wait
const EXPECT = { waiting: ['needs', 'appr', 'workappr', 'hung', 'failed', 'stuck', 'answered', 'old', 'board', 'awaiting'], running: ['working', 'delivered', 'started'], unknown: [], inactive: ['done', 'idle1', 'idle2'], outside: ['uregistreret-venter', 'uregistreret'] };
const GN = { waiting: 'Venter på dig', running: 'Kører', unknown: 'Ukendt tilstand', inactive: 'Inaktive', outside: 'Ikke i køen' };
for (const [g, ks] of Object.entries(EXPECT))
  check(`Q1 the panel's «${GN[g]}»: ${ks.join(', ') || '(ingen)'}`, JSON.stringify([...(P.groups[g] || []).map(name)].sort()) === JSON.stringify([...ks].sort()), names(P.groups[g] || []));
check('Q1 every chat in the CLI\'s list is in exactly ONE group (none lost, none twice)', (() => { const all = Object.values(P.groups).flat(); return all.length === J.chats.list.length && new Set(all).size === all.length; })(),
  `${Object.values(P.groups).flat().length} of ${J?.chats?.list?.length}`);
check('Q1 a working chat with an approval that waits is in «Venter på dig» - not in «Kører» too', P.groups.waiting.includes(S.workappr) && !P.groups.running.includes(S.workappr) && P.rows[S.workappr].state === 'working');

// ---------- Q2: the voice, from the same queue ----------
const tools = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, /* #1289 */ terminalOnFor() { return this.terminalOn(); }, terminalUntilFor() { return this.terminalUntil; }, terminalUntil: Date.now() + 3600_000 }, projects: { list: () => [] }, status: { error() {}, activity() {}, s: {} }, version: 't' });
const said = tools.bridge_overview({}).content[0].text;
const lines = said.split('\n');
const begin = lines.findIndex(l => l.startsWith('<<<BEGIN DATA')), end = lines.findIndex(l => l.startsWith('<<<END DATA'));
const sentence = lines[begin + 1] || '';
// the JSON is found by its own opening brace (JSON.stringify(.., null, 1) puts it alone on a line), NOT by counting lines after the sentence:
// «setup» then only says the answer came and can be read - where the sentence stands is V1's to measure (a voice with the JSON first is red in V1, not «setup»)
const jsonAt = lines.findIndex((l, i) => i > begin && l === '{');
let V = null; try { V = JSON.parse(lines.slice(jsonAt, end).join('\n')); } catch (e) { console.log(e.message); }
check('setup: bridge_overview answered, and its details can be read as one JSON object with the queue in it', !!V && !!V.queue, said.slice(0, 300));
check('V1 the voice gives the sentence first, then the details as JSON: the first line inside the fence is the sentence, a blank line follows, and the JSON starts after it',
  begin >= 0 && sentence !== '' && !sentence.startsWith('{') && lines[begin + 2] === '' && jsonAt === begin + 3, lines.slice(begin, begin + 4).join(' | '));
const vw = (V?.queue?.waiting_for_owner || []).map(x => x.session), vr = (V?.queue?.running || []).map(x => x.session);
check('Q2 «Venter på dig»: the SAME chats in the SAME order in the panel and in the voice', JSON.stringify(P.groups.waiting) === JSON.stringify(vw), `${names(P.groups.waiting)} | ${names(vw)}`);
check('Q2 «Kører»: the SAME chats in the SAME order, and the voice numbers them 1..n', JSON.stringify(P.groups.running) === JSON.stringify(vr) && V.queue.running.every((x, i) => x.nr === i + 1), `${names(P.groups.running)} | ${names(vr)}`);
check('Q2 «Inaktive»: the same number and the same chats (folded in the panel, counted in the voice)', V.queue.inactive.count === P.groups.inactive.length
  && JSON.stringify(V.queue.inactive.chats) === JSON.stringify(P.groups.inactive.map(s => `chat-${name(s)}`)), `${V.queue.inactive.count} vs ${P.groups.inactive.length}`);
check('Q2 «Ukendt tilstand»: the same in both (none here - the process list was read)', V.queue.unknown.count === P.groups.unknown.length && P.groups.unknown.length === 0);
// F52 (0.5.5): the panel says «arbejder» where the voice says «kører» - the same numbers, the rest word for word
// review 2/12 (fund 1): the panel's first number also counts the open chats outside the bridge that wait - the voice names those apart
// («heraf 1 kræver dig», `not_registered.waiting_for_owner`), so the panel's number is the voice's plus that one
{ const pSum = P.summary.replace(/ (\d+) arbejder · /, ' $1 kører · '), nP = Number(pSum.match(/^\d+/)?.[0]), nV = Number(lines[0].match(/^\d+/)?.[0]);
  check('Q2 the summary is the same: the panel\'s line = the voice\'s counts outside the fence, word for word but «arbejder» for «kører» (F52) - and the panel\'s first number is the voice\'s plus the open chats outside the bridge that wait, which the voice names apart (fund 1)',
    / \d+ arbejder · /.test(P.summary) && nP === nV + V.not_registered.waiting_for_owner && lines[0].startsWith(`${pSum.replace(/^\d+/, String(nV))}. Where every chat stands`), `${P.summary} | ${lines[0]}`); }
// A43 (R9, 29/11): the voice no longer leaves them out - it lists them apart (`not_registered`), as the panel does («Ikke i køen»)
check('Q2 «Ikke i køen»: the voice keeps the chats the bridge does not know out of the queue and lists the SAME ones apart as the panel (`not_registered`), in the same order', !vw.concat(vr).some(s => s === UI || s === UW)
  && !V.queue.inactive.chats.includes('uregistreret-chat') && V.not_registered?.known === true && JSON.stringify((V.not_registered.chats || []).map(x => x.session)) === JSON.stringify(P.groups.outside),
  `${names(P.groups.outside || [])} | ${names((V.not_registered?.chats || []).map(x => x.session))}`);

// ---------- Q3: «Venter på dig» = B11's attention + approvals ----------
const dbr = new Bridge(DIR);
const m = chatOverview({ db: dbr.db, live, now: Date.now() });
const att = attentionOf(m).map(x => x.session);
check('Q3 (F1) every item the notification announces (attentionOf: everything B11 gives to ejeren) is in «Venter på dig»', att.length === 9 && att.every(s => P.groups.waiting.includes(s)), names(att));
check('Q3 ...and the only other one is an approval that waits on a working chat', JSON.stringify(P.groups.waiting.filter(s => !att.includes(s))) === JSON.stringify([S.workappr]) && P.rows[S.workappr].approval.startsWith('apr_'));
check('Q3 (F1) every chat whose next step B11 gives to ejeren (owner, and its `actions` «who: ejeren») is in «Venter på dig»', m.chats.filter(c => c.owner === 'owner').every(c => P.groups.waiting.includes(c.session))
  && m.actions.filter(a => a.who === 'owner' && a.chat).every(a => P.groups.waiting.includes(a.chat)) && !P.groups.running.some(s => P.rows[s].owner === 'owner'));
check('Q3 the badge is «Venter på dig»', P.badge === 10 && P.badge === P.groups.waiting.length);
check('Q3 its one line is the chat\'s question (B11\'s askOf, as plain text), the approval for an approval, the overview\'s reason otherwise - and the action says what the owner does',
  P.rows[S.needs].line === plainLine(m.chats.find(c => c.session === S.needs).selfReport.ask) && /^godkendelse apr_\w+ \(low\) venter$/.test(P.rows[S.workappr].line)
  && !P.rows[S.needs].line.includes(CANARY) && !cli.includes(CANARY) && /^Skal jeg /.test(P.rows[S.needs].line)   // the line is the question alone: no canary before it (B11 R4Q)
  && P.rows[S.needs].action === 'svar chatten' && /godkend eller afvis/.test(P.rows[S.appr].action) && P.rows[S.hung].action === 'åbn chatten og se, hvad den laver'
  && P.rows[S.failed].action === 'afgør leveringen' && /hængt\?/.test(P.rows[S.hung].line), JSON.stringify([P.rows[S.needs], P.rows[S.hung], P.rows[S.failed]]));
// D1: the chat waiting in its own window - its old, answered question is not the line, and the action is B11's own
const cAw = m.chats.find(c => c.session === S.awaiting), vAw = V.queue.waiting_for_owner.find(x => x.session === S.awaiting);
check('setup (D1): the chat is B11\'s «waits in its own window» (needs, awaiting, the owner\'s), and its newest item is still the old question', cAw?.state === 'needs' && cAw.awaiting === true
  && cAw.owner === 'owner' && cAw.reason === AWAIT_LINE && cAw.next === 'ejeren: svar i chatten' && String(cAw.selfReport?.ask).includes(OLDQ), JSON.stringify(cAw && { state: cAw.state, awaiting: cAw.awaiting, reason: cAw.reason, ask: cAw.selfReport?.ask }));
check('Q3 (D1) a chat that waits in its own window: the panel\'s line and the voice\'s say what the notification says, and the action is «svar i chatten» - in both',
  P.rows[S.awaiting].line === AWAIT_LINE && attentionOf(m).find(x => x.session === S.awaiting)?.line === AWAIT_LINE && vAw?.what === AWAIT_LINE
  && P.rows[S.awaiting].action === 'svar i chatten' && vAw?.action === 'svar i chatten', JSON.stringify([P.rows[S.awaiting], vAw]));
check('Q3 (D1) ...its old, answered question reaches neither the panel\'s JSON nor the voice\'s queue', !cli.includes(OLDQ) && !JSON.stringify(V.queue).includes(OLDQ), JSON.stringify(vAw));

// ---------- Q4: one sentence first ----------
const vAwQ4 = V?.queue?.waiting_for_owner?.find(x => x.session === S.awaiting);
check('Q4 the first line (outside the fence) is the counts only - no chat name, no chat text', /^10 venter på dig · 3 kører · 3 inaktive\. Where every chat stands/.test(lines[0]) && !K.some(k => lines[0].includes(`chat-${k}`)) && !lines[0].includes(SECRET), lines[0]);
check('Q4 the first line inside the fence is ONE sentence to read aloud: who waits (in order, with what and how long), how many run (and how many stall), how many are inactive',
  /^10 venter på dig: .+; 3 kører; 3 inaktive; 2 åbne er ikke registreret i broen, heraf 1 kræver dig\.$/.test(sentence) && /chat-needs \(svar, /.test(sentence) && /chat-appr \(godkendelse, /.test(sentence) && /chat-hung \(blokeret, /.test(sentence)
  && /chat-stuck \(kø står stille, /.test(sentence) && /chat-old \(blokeret, /.test(sentence) && /chat-workappr \(godkendelse, /.test(sentence)
  // D1: not «svar», and since its conversation went quiet (4 min before NOW) - the minutes as the voice's own moment (its `at`) gives
  // them (0.5.5: «5 min» at load ~50, 1/12, with the run over a minute past NOW)
  && Math.abs(Date.parse(vAwQ4?.since) - (NOW - 4 * MIN)) < 1000 && sentence.includes(`chat-awaiting (venter i sit vindue, ${queueWaited(NOW - 4 * MIN, Date.parse(V.at))})`)
  && vw.every((s, i) => i === 0 || sentence.indexOf(`chat-${name(vw[i - 1])} (`) < sentence.indexOf(`chat-${name(s)} (`)), sentence);
check('Q4 (F1) the voice never says «Intet venter på dig» while its answer lists a task for ejeren', !/Intet venter på dig/.test(sentence) && V.actions.some(a => a.who === 'owner'));
check('Q4 the details follow: the queue first, then everything bridge_overview gave before (counts, actions, chats)', Object.keys(V)[0] === 'queue' && ['at', 'postbud', 'process_list_known', 'counts', 'actions', 'chats'].every(k => k in V));
const fl = tools.bridge_overview({ state: 'needs' }).content[0].text;
check('Q4 a filter says so («(filtered)»), and the sentence counts what it shows', /^4 venter på dig · 0 kører · 0 inaktive \(filtered\)\./.test(fl), fl.split('\n')[0]);

// ---------- Q5: a real queue and process ----------
const st = (k) => P.steps[S[k]] || [];
const show = (k) => st(k).map(s => `${s.name}${s.reached ? '✓' : '·'}`).join(' ');
check('Q5 a delivery handed over: sendt ✓ → modtaget ✓ → i gang · → færdig ·, with the receipts\' times', show('delivered') === 'sendt✓ modtaget✓ i gang· færdig·' && st('delivered')[1].at === NOW - 3 * MIN, show('delivered'));
check('Q5 a delivery started: sendt ✓ → modtaget ✓ → i gang ✓ (at its start) → færdig ·', show('started') === 'sendt✓ modtaget✓ i gang✓ færdig·' && st('started')[2].at === NOW - 8 * MIN, show('started'));
check('Q5 a failed delivery ends in «blokeret» (B11\'s end state), after the last step it reached', show('failed') === 'sendt✓ modtaget· i gang· blokeret✓' && st('failed')[3].blocked === true, show('failed'));
check('Q5 «Kører» in B11\'s order: working, then on its way', P.groups.running.map(s => P.rows[s].state).join(',') === 'working,waiting,waiting', P.groups.running.map(s => P.rows[s].state).join(','));
check('Q5 «Venter på dig» in B11\'s order too: what needs an answer or an approval first, then the blocked, then the stuck', P.groups.waiting.map(s => P.rows[s].state).join(',') === m.chats.filter(c => P.groups.waiting.includes(c.session)).map(c => c.state).join(',')
  && P.groups.waiting.map(s => P.rows[s].state).join(',').startsWith('needs,needs,needs'), P.groups.waiting.map(s => P.rows[s].state).join(','));
check('Q5 open from the start: «Venter på dig», «Kører» and «Ukendt tilstand»; «Inaktive» and «Ikke i køen» folded', P.open.waiting && P.open.running && P.open.unknown && !P.open.inactive && !P.open.outside, JSON.stringify(P.open));
// F3: the board's approval waits from when it was asked - not 3 h from the chat's old 🟢
check('Q5 (F3) an approval from the board waits from its own request, in the panel and the voice (its chat\'s newest item is 3 h old)', Math.abs(P.rows[S.board].since - aprBoard.created_at) < 1000 && P.rows[S.board].approval.startsWith('apr_')
  // 0.5.5: waited from the request to the voice's own moment (its `at`) - «under 1 min» only when the run was quick (load ~50 1/12: «1 min»)
  && V.queue.waiting_for_owner.find(x => x.session === S.board)?.waiting === queueWaited(aprBoard.created_at, Date.parse(V.at)) && queueWaited(aprBoard.created_at, Date.parse(V.at)) !== queueWaited(NOW - 180 * MIN, Date.parse(V.at))
  && sentence.includes(`chat-board (godkendelse, ${queueWaited(aprBoard.created_at, Date.parse(V.at))})`), JSON.stringify([P.rows[S.board].since, aprBoard.created_at, V.queue.waiting_for_owner.find(x => x.session === S.board)]));

// ---------- Q6: no chat text beyond the name and one line ----------
const lineOk = (l) => typeof l === 'string' && l.length <= 100 && !/\n/.test(l);
const strip = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === 'line' ? undefined : v)));
check('Q6 the secret is in the panel\'s JSON only inside `queue.line` (each ≤ 100 characters, one line)', !JSON.stringify(strip(J)).includes(SECRET) && J.chats.list.every(c => !c.queue || lineOk(c.queue.line))
  && cli.includes(SECRET), JSON.stringify(strip(J)).match(new RegExp(`.{80}${SECRET}.{40}`))?.[0] || '');
check('Q6 ...the long, multi-line question is cut to ONE line of at most 100 characters, and says it was cut (by the gateway, and again by the panel)', P.rows[S.needs].line.length <= 100 && P.rows[S.needs].line.endsWith('…') && !/\n/.test(P.rows[S.needs].line)
  && P.oneLine.length === 100 && !/\n/.test(P.oneLine), P.rows[S.needs].line);
check('Q6 only the waiting, running and unknown rows carry a line; the inactive carry none', P.groups.inactive.every(s => P.rows[s].line === ''), names(P.groups.inactive));
// F5: a key split by markup is a key again once the ** go - redacted at the end, in the panel's JSON too
const KEYED = 'nøglen er AKIA**ABCDEFGHIJKLMNOP** og ghp_**' + 'A'.repeat(36) + '**';
const KEYRE = /AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}/;
check('Q6 (F5) a key split by markup (AKIA**…**, ghp_**…**) is redacted after the markup goes', !KEYRE.test(plainLine(KEYED)) && /\[REDACTED\]/.test(plainLine(KEYED)), plainLine(KEYED));
check('Q6 the sentence read aloud has names, kinds and minutes - no chat text', !sentence.includes(SECRET) && !/deploy|mail|git push/.test(sentence), sentence);
check('Q6 the voice\'s queue lines obey the same rule', [...V.queue.waiting_for_owner.map(x => x.what), ...V.queue.running.map(x => x.line)].every(lineOk));

// ---------- Q7: the same words for «how long» ----------
const js = PAIRS.map(([s, n]) => queueWaited(s, n));
check('Q7 «hvor længe det har ventet»: Swift and JS give the same words', JSON.stringify(js) === JSON.stringify(P.waited), `${js.join('|')} vs ${P.waited.join('|')}`);
check('Q7 ...and they read right', JSON.stringify(js) === JSON.stringify(['under 1 min', '12 min', '1 t', '2 t 5 min', '2 t', '47 t 54 min', '3 døgn', 'under 1 min', '']), js.join('|'));

// ---------- Q8: the wiring ----------
const src = (f) => readFileSync(join(SRC, f), 'utf8');
const app = src('App.swift'), cq = src('ChatsQueue.swift'), ov = src('Overview.swift'), nav = src('NavigationLogic.swift');
check('Q8 «Nu» and the sidebar group the same rows the same way: queueGroups(store.chats.map(\\.queue)) in both, and «Nu»\'s number counts its «Venter på dig»',
  /let items = store\.chats\.map\(\\\.queue\)\s*let g = queueGroups\(items\)/.test(cq) && /let q = queueGroups\(store\.chats\.map\(\\\.queue\)\)/.test(app)
  && /waitingChats: store\.loaded \? q\.waiting\.count : 0, outsideWaiting: q\.outsideWaiting\.count/.test(app) && /case \.nu: return c\.now/.test(nav));
check('Q8 the store reads each row with QueueLogic\'s own reader (the one this test fed)', /guard let q = queueItem\(r\) else \{ return nil \}/.test(ov) && /queue: q\)/.test(ov));
check('Q8 a change in the gateway\'s `attention` (a new question, or one answered) reads the queue again at once, while the window can be seen',
  /\.onChange\(of: panel\.snap\.attention\.map\(\\\.key\)\) \{ _, _ in if OverviewStore\.windowSeen\(\) \{ store\.load\(force: true\) \} \}/.test(app));
check('Q8 (F4) ...by the KEYS only, so an entry whose time moves every 10 s (an approval without an item) does not read the queue every 10 s', !/\.onChange\(of: panel\.snap\.attention\)/.test(app));
check('Q8 «Nu» draws the queue (NowView, 0.5.5: «Oversigt» and «Chats og kø» are one page); the old ChatsView and ChatsQueueView are gone', /if nav\.page == \.nu \{ NowView\(\) \}/.test(app)
  && !/struct ChatsView|ChatsView\(\)|ChatsQueueView/.test(readdirSync(SRC).filter(f => f.endsWith('.swift')).map(src).join('\n')) && /case \.nu: L\("Nu"\)/.test(nav));
check('Q8 the page keeps what «Chats» showed: the numbers and «målt kl.» in ONE line (F51), what stops ChatGPT in words (F53, F54), each row\'s own in words (F60), every rule on the tooltip',
  /if store\.loaded \{ Text\(g\.summary\(taps: taps\.count\)\)\.font\(\.headline\) \}[^\n]*\s*Spacer\(\)\s*OverviewStatus\(store: store\)/.test(cq) && /queueBlockLine\(items, common\)/.test(cq)
  && /queueRowMayLine\(c, common\)/.test(cq) && /\.help\(c\.may\.map \{ "\\\(\$0\.name\): \\\(\$0\.why\)" \}\.joined\(separator: "\\n"\)\)/.test(cq));
{ const fnOf = (s, sig) => { const i = s.indexOf(sig); if (i < 0) return ''; let d = 0, j = s.indexOf('{', i); for (let k = j; k < s.length; k++) { if (s[k] === '{') d++; if (s[k] === '}' && --d === 0) return s.slice(i, k + 1); } return ''; };
  const rowsSrc = ['private func waitingRow(', 'private func runningRow(', 'private func unknownRow(', 'private func quietRow('].map(sig => fnOf(cq, sig));
  check('Q8 a chat row only SHOWS (as «Chats» did): no button, no write, no CLI call, no Touch ID in any of the four rows - an approval is decided in ChatGPT, a question answered in the chat',
    rowsSrc.every(r => r.length > 100) && rowsSrc.every(r => !/Button|runCLI|mutate|authenticate|approve\(|deny\(|write\(/.test(r)), rowsSrc.map(r => r.length).join(',')); }

// ---------- Q10: the one line is plain text, the same in the panel and the voice ----------
const plainOk = (l) => !/\*\*|__|`|\]\(/.test(l) && !/^[\s\p{Extended_Pictographic}\u2600-\u27BF·•#>:]/u.test(l);
const allLines = [...J.chats.list.filter(c => c.queue).map(c => c.queue.line), ...V.queue.waiting_for_owner.map(x => x.what), ...V.queue.running.map(x => x.line)].filter(Boolean);
check('Q10 every line in the panel and the voice is plain text: no **, __, backticks or link syntax, no leading emoji or doorbell mark', allLines.length >= 10 && allLines.every(plainOk),
  allLines.filter(l => !plainOk(l)).join(' | '));
check('Q10 the question keeps its words and loses its markup: `npm test` and the link keep their text', P.rows[S.needs].line.startsWith(`Skal jeg ${SECRET} npm test køre igen - se rapporten - og`), P.rows[S.needs].line);
// the two paths run at two moments - the CLI (another process), then the voice: a clock word in a reason («nu», «for 3 min siden», «i 25
// min») may move between them, in «Kører» and in «Venter på dig» alike (a hung chat's «i 26 min» against «i 25 min», staging 1/12 13.5x at
// load ~50). 0.5.5: so the panel's lines are compared word for word, clock words too, with the voice's own lines computed AT THE PANEL'S
// MOMENT (its `at`), and the voice's real answer with the same computation at the voice's own moment (V.at) - however long the run takes
const voiceAt = (t) => queueSpeech(chatOverview({ db: dbr.db, live, successorOf: successorsFrom(), now: t }), { now: t }).queue;
const atPanel = voiceAt(J.at), atVoice = voiceAt(Date.parse(V.at));
const lineDiff = [...atPanel.waiting_for_owner.map((x, i) => ['panel', x.what, P.rows[P.groups.waiting[i]]?.line]), ...atPanel.running.map((x, i) => ['panel', x.line, P.rows[P.groups.running[i]]?.line]),
  ...V.queue.waiting_for_owner.map((x, i) => ['voice', x.what, atVoice.waiting_for_owner[i]?.what]), ...V.queue.running.map((x, i) => ['voice', x.line, atVoice.running[i]?.line])]
  .filter(([, a, b]) => a !== b);
check('Q10 the panel and the voice say the same line, row for row - word for word, its clock words too, at the same moment', lineDiff.length === 0 && Number.isFinite(J.at)
  && atPanel.waiting_for_owner.length === P.groups.waiting.length && atPanel.running.length === P.groups.running.length && atVoice.waiting_for_owner.length === V.queue.waiting_for_owner.length,
  JSON.stringify(lineDiff));
check('Q10 plainLine: a lone doorbell head stays as words, a link keeps its text (also one the summary cut in the middle), at most 100 characters', plainLine('**X · 🟡 venter dit valg**') === 'X · venter dit valg'
  && plainLine('🔴 `npm test` fejler - se [rapporten](https://x.example/r)') === 'npm test fejler - se rapporten' && plainLine('**⚠️ Pas på** nu') === 'Pas på nu' && plainLine('a '.repeat(90)).length === 100
  && plainLine('se [rapporten](https:/ … resten') === 'se rapporten … resten');

// ---------- Q11: Se · Sende · Vække once ----------
const shown = (R) => Object.entries(R.rows).filter(([, r]) => r.showsMay).map(([s]) => s);
check('Q11 Remote off (the CLI here has no signed switch, the header says «Remote fra: …»): every chat shares «nej» for Se, Sende and Vække with the rule remote-off - said once on top («Alle chats:»), NO row repeats it',
  P.commonRefuses === true && P.common.map(m => `${m.name}:${m.ok}:${m.rule}`).join(',') === 'Se:false:remote-off,Sende:false:remote-off,Vække:false:remote-off' && shown(P).length === 0
  && P.commonLabel === 'Alle chats:' && P.commonWhy === ''
  && J.chats.remote.up === false && !!J.chats.remote.hold, `${JSON.stringify(P.common)} shown ${names(shown(P))} · remote ${JSON.stringify(J.chats.remote)}`);
// Remote on, Terminal on, an execute connection: the same queue through panelOverview (what `cli.js overview --json` returns), in
// REVERSED order, so «the first chat's answer» is not the majority's
const on = panelOverview({ db: dbr.db, live, st: { terminalUntil: Date.now() + 3600_000, clients: [{ name: 'ChatGPT', scopes: ['read', 'execute'] }] }, remote: { hold: null },
  config: { postbud: { onDemand: true } }, now: Date.now() });
on.chats.list.reverse();
const onFile = join(BASE, 'overview-on.json'); writeFileSync(onFile, JSON.stringify(on));
const P2 = JSON.parse(execFileSync(H, [onFile, '[]'], { encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop());
const key = (m) => `${m.ok}|${m.rule}`;
// a real majority: at least 2 chats AND more than half (review F6); none = every row shows its own
const mode = ['see', 'send', 'wake'].map(k => { const n = new Map(); for (const c of on.chats.list) n.set(key(c.may[k]), (n.get(key(c.may[k])) || 0) + 1);
  const [v, c] = [...n].sort((a, b) => b[1] - a[1])[0]; return c >= 2 && c * 2 > on.chats.list.length ? v : null; });
const differ = on.chats.list.filter(c => ['see', 'send', 'wake'].some((k, i) => mode[i] === null || key(c.may[k]) !== mode[i])).map(c => c.session);
check('Q11 Remote on: exactly the rows that differ from most chats show their own Se · Sende · Vække (worked out here from the JSON, by majority)',
  JSON.stringify([...shown(P2)].sort()) === JSON.stringify([...differ].sort()) && differ.length === 5 && ['workappr', 'working', 'hung'].every(k => differ.includes(S[k])) && differ.includes(UI) && differ.includes(UW),
  `${names(shown(P2))} vs ${names(differ)}`);
check('Q11 ...the shared answer is the majority\'s (Se ja, Sende ja, Vække «postbuddet startes»), not the first row\'s - and it refuses nothing, so no line on top',
  P2.common.map(m => `${m.ok}:${m.rule}`).join(',') === 'true:read,true:send,true:postbud-on-demand' && P2.commonRefuses === false && P2.commonLabel === null, JSON.stringify(P2.common));
// F6: crafted lists through the same harness - one chat alone, a 1-1 tie, a real 2-of-3 majority with a rule the header does not name
const may = (ok, rule, why) => ({ ok, rule, why });
const FULL = '5 instruktioner venter allerede på chatten (højst 5).';
const okAll = { see: may(true, 'read', 'Læseværktøj'), send: may(true, 'send', 'ok'), wake: may(true, 'busy', 'ok') };
const full = { see: may(true, 'read', 'Læseværktøj'), send: may(false, 'line-full', FULL), wake: may(false, 'line-full', FULL) };
const off = { see: may(false, 'remote-off', 'Remote er ikke tændt.'), send: may(false, 'remote-off', 'Remote er ikke tændt.'), wake: may(false, 'remote-off', 'Remote er ikke tændt.') };
const rowOf = (n, mv) => ({ chat: `c${n}`, session: id(60 + n), agent: 'claude', registered: true, active: true, process: 'idle', state: 'waiting', stateLabel: 'AFVENTER', pending: 5, may: mv,
  queue: { task: null, since: null, process: 'idle', line: '', action: '', next: '', owner: 'systemet' } });
const harnessOn = (list) => { const f = join(BASE, `f6-${list.length}-${Math.random().toString(36).slice(2)}.json`); writeFileSync(f, JSON.stringify({ chats: { list } })); return JSON.parse(execFileSync(H, [f, '[]'], { encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop()); };
const one = harnessOn([rowOf(1, full)]), tie = harnessOn([rowOf(1, full), rowOf(2, okAll)]), most = harnessOn([rowOf(1, full), rowOf(2, full), rowOf(3, okAll)]), all2 = harnessOn([rowOf(1, off), rowOf(2, off)]);
check('Q11 (F6) one chat with its own refusal: nothing is «shared» - no line on top, the row shows its own (with its reason as text)', one.commonLabel === null && one.common.every(x => x === null) && shown(one).length === 1, JSON.stringify([one.commonLabel, one.common]));
check('Q11 (F6) a 1-1 tie: no «De fleste chats» - both rows show their own', tie.commonLabel === null && shown(tie).length === 2, JSON.stringify([tie.commonLabel, tie.common]));
check('Q11 (F6) a real majority (2 of 3) with a rule the header does not name: «De fleste chats:», its reason written out, the one that differs shows its own',
  most.commonLabel === 'De fleste chats:' && most.commonWhy.includes(FULL) && shown(most).length === 1 && shown(most)[0] === id(63), JSON.stringify([most.commonLabel, most.commonWhy, shown(most)]));
check('Q11 (F6) every chat shares a refusal the header names: «Alle chats:» and no reason repeated', all2.commonLabel === 'Alle chats:' && all2.commonWhy === '' && shown(all2).length === 0, JSON.stringify([all2.commonLabel, all2.commonWhy]));
const cqF6 = readFileSync(join(SRC, 'ChatsQueue.swift'), 'utf8');
check('Q11 (F6, F60) a row\'s own reason is text on the row, in words (not only the tooltip): queueRowMayLine, grouped by reason',
  /if let line = queueRowMayLine\(c, common\) \{\s*Text\(line\)\.font\(\.caption\)\.foregroundStyle\(\.secondary\)\.lineLimit\(2\)/.test(cqF6) && /byReason/.test(readFileSync(join(SRC, 'NowLogic.swift'), 'utf8')));

// ---------- F2 / F8: UKENDT - the process list could not be read; panel and voice agree ----------
const unk = panelOverview({ db: dbr.db, live: null, now: Date.now() });
const unkFile = join(BASE, 'overview-unknown.json'); writeFileSync(unkFile, JSON.stringify(unk));
const PU = JSON.parse(execFileSync(H, [unkFile, '[]'], { encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop());
const mu = chatOverview({ db: dbr.db, live: null, now: Date.now() }), VU = queueSpeech(mu, { now: Date.now() });
const EXPECT_U = ['hung', 'stuck', 'answered', 'working', 'delivered', 'started', 'idle1', 'idle2', 'awaiting'];
// question 1 (the owner 1/12 22.0x): the chats that cannot be decided stand LAST in «Arbejder» (grey, with their reason), counted apart
const PUrun = PU.groups.running.slice(0, PU.groups.running.length - PU.unknownInRunning), PUunk = PU.groups.running.slice(PU.groups.running.length - PU.unknownInRunning);
check('F2 the process list unreadable: the chats that cannot be decided stand last in «Arbejder», counted as UKENDT - not among the inactive, no fourth group',
  JSON.stringify([...PUunk.map(name)].sort()) === JSON.stringify([...EXPECT_U].sort()) && PU.unknownInRunning === EXPECT_U.length && PU.groups.unknown.length === 0
  && PU.groups.inactive.map(name).join(',') === 'done' && PU.open.running === true && / \+ \d+ ukendt/.test(PU.summaryLine), `${names(PUunk)} | inaktive ${names(PU.groups.inactive)}`);
check('F8 panel and voice agree on «Venter på dig», «Kører», the UKENDT ones and «Inaktive» (order and count) - the voice lists the UKENDT apart, the panel last in «Arbejder»',
  JSON.stringify(PUunk) === JSON.stringify(VU.queue.unknown.chats.map(x => x.session))
  && JSON.stringify(PU.groups.waiting) === JSON.stringify(VU.queue.waiting_for_owner.map(x => x.session)) && JSON.stringify(PUrun) === JSON.stringify(VU.queue.running.map(x => x.session))
  && PU.groups.inactive.length === VU.queue.inactive.count, `${names(PUunk)} | ${names(VU.queue.unknown.chats.map(x => x.session))}`);
// review 2/12 (fund 7): the number in front of a row. Before, the UKENDT rows got the next numbers («4, 5 …»), as if they stood in line.
// With the process list unreadable every chat in «Arbejder» is UKENDT (overview.js procOf: live == null), so none can be told to
// work: the voice numbers none, and the panel must number none (before: 1..9). The mix - an UKENDT row among rows that work - is
// measured on the page's own list in test/remote-panel-nu.mjs T13.
{ const nrU = PU.runningNumbers || [], nrP = P.runningNumbers || [], voice = (v) => JSON.stringify(v.queue.running.map(x => [x.session, x.nr]));
  check('F8 (review 2/12, fund 7) an UKENDT row in «Arbejder» has NO queue number - exactly the voice\'s `nr` for each chat (the process list unreadable: all 9 rows there are UKENDT, none gets a number; before: 1..9)',
    nrU.length === PU.groups.running.length && nrU.length === EXPECT_U.length && PUunk.length === EXPECT_U.length
    && JSON.stringify(nrU.slice(0, PUrun.length)) === voice(VU) && JSON.stringify(nrU.slice(0, PUrun.length).map(x => x[1])) === JSON.stringify(PUrun.map((_, i) => i + 1))
    && JSON.stringify(nrU.slice(PUrun.length)) === JSON.stringify(PUunk.map(s => [s, null])), JSON.stringify(nrU.map(([s, n]) => [name(s), n])));
  check('F8 (fund 7) ...and with every state known the rows in «Arbejder» are 1..n, the voice\'s numbers',
    nrP.length === P.groups.running.length && nrP.length > 1 && JSON.stringify(nrP) === voice(V) && JSON.stringify(nrP.map(x => x[1])) === JSON.stringify(nrP.map((_, i) => i + 1)), JSON.stringify(nrP.map(([s, n]) => [name(s), n]))); }
check('F2 the voice says it, and why: «N ukendt - proceslisten kunne ikke læses», and the count outside the fence too', new RegExp(`; ${EXPECT_U.length} ukendt - proceslisten kunne ikke læses; 1 inaktive\\.$`).test(VU.sentence)
  && VU.short.includes(`${EXPECT_U.length} ukendt`) && VU.queue.unknown.why === 'Claude Codes procesliste kunne ikke læses' && PU.summaryLine.replace(/ (\d+) arbejder \+ (\d+) ukendt · /, ' $1 kører · $2 ukendt · ') === VU.short, `${VU.sentence} | ${VU.short} | ${PU.summaryLine}`);
const cq2 = readFileSync(join(SRC, 'ChatsQueue.swift'), 'utf8');
check('Q11 the page: every row says what ChatGPT cannot do with it only where queueShowsMay says so (queueRowMayLine asks it); the shared answer is ONE line, under the header, only when it refuses something',
  (cq2.match(/^\s*mayLine\(c, common\)$/gm) || []).length === 4 && /guard queueShowsMay\(c, common\) else \{ return nil \}/.test(readFileSync(join(SRC, 'NowLogic.swift'), 'utf8'))
  && /if store\.loaded, let block = queueBlockLine\(items, common\) \{/.test(cq2) && (cq2.match(/queueBlockLine\(/g) || []).length === 1 && /guard queueCommonRefuses\(common\) else \{ return nil \}/.test(readFileSync(join(SRC, 'NowLogic.swift'), 'utf8')));

// ---------- Q12 (question 4): «NÆSTE» ----------
check('Q12 (N4) «NÆSTE» is the first chat in «Venter på dig», and the voice names the same chat first', P.next === P.groups.waiting[0] && P.next === vw[0] && !!P.next, `${name(P.next)} | ${name(vw[0])}`);

// ---------- Q13 (question 2): an open chat outside the bridge that waits for the owner ----------
const RW = P.rows[UW] || {}, RI = P.rows[UI] || {};
check('Q13 the panel counts the SAME open chats outside the queue as ChatGPT: 2 open, 1 of them waiting (`chats.outside` = `not_registered`)',
  J.chats.outside?.known === true && J.chats.outside.open === 2 && J.chats.outside.waiting === 1 && V.not_registered.open === 2 && V.not_registered.waiting_for_owner === 1, JSON.stringify([J.chats.outside, V.not_registered?.open, V.not_registered?.waiting_for_owner]));
check('Q13 the one that waits in its own window is shown as WAITING - its label and its one line (the notification\'s words), outside the queue; the idle one is not',
  RW.group === 'outside' && RW.outsideWaits === true && RW.stateLabel === 'KRÆVER DIG' && RW.line === `${AWAIT_LINE} · ikke registreret i broen` && RW.action === 'svar i chatten'
  && RI.group === 'outside' && RI.outsideWaits === false && RI.stateLabel === 'IKKE REGISTRERET' && JSON.stringify(P.outsideWaiting) === JSON.stringify([UW]), JSON.stringify([RW, RI]));
check('Q13 ...it is never in the queue\'s groups (the voice and the panel still count the same queue: 10 waiting)', !P.groups.waiting.includes(UW) && P.badge === 10);
// the gateway's attention round, by its own rule: chatOverview with `discovered` (here the live list alone) and outsideBridge
const mAll = chatOverview({ db: dbr.db, live, now: m.at, discovered: [] });   // the same moment as Q3's model: a loaded Mac must not make the two disagree on time
const { outsideBridge } = await import(join(ROOT, 'mcp-server', 'remote', 'overview.js'));
const attAll = attentionOf(mAll, { outside: outsideBridge(mAll, undefined, { db: dbr.db, live }) });
const aW = attAll.find(a => a.session === UW);
check('Q13 the notification with sound: the attention round announces it - «uregistreret-venter venter på dig» with the line «chatten venter på dig i sit vindue …» - and the idle one not',
  !!aW && aW.chat === 'uregistreret-venter' && aW.line === `${AWAIT_LINE} · ikke registreret i broen` && !attAll.some(a => a.session === UI), JSON.stringify(aW));
check('Q13 ...every registered chat it announced before is still announced, the same entries (the queue\'s attention is unchanged)',
  JSON.stringify(attAll.filter(a => a.session !== UW)) === JSON.stringify(attentionOf(m)), `${attAll.length} vs ${attentionOf(m).length}`);
check('Q13 ...without outsideBridge\'s answer no chat outside the bridge is announced (a model with `discovered` alone is not enough)', !attentionOf(mAll).some(a => a.session === UW || a.session === UI));
const gw = readFileSync(join(ROOT, 'mcp-server', 'remote', 'gateway.js'), 'utf8');
check('Q13 the gateway\'s round uses exactly that rule: chatOverview with the discovered list, attentionOf with outsideBridge on the same model',
  // 9/12: the round reads the overview in slices now (chatOverviewAsync - the SAME generator as chatOverview, slice.js) and stops at once if the gateway is closing
  /const m = (?:await )?chatOverview(?:Async)?\(\{ db, live, discovered: discoveredNow\(\) \}(?:, slice)?\);\s*(?:if \(stopping \|\| !m\) return;\s*)?const attention = attentionOf\(m, \{ outside: outsideBridge\(m, undefined, \{ db, live \}\) \}\);/.test(gw));

// ---------- Q14 (question 1, the owner 1/12: UKENDT in «Arbejder») ----------
check('Q14 the constant is the owner\'s choice (true, 1/12 22.0x): no fourth group - with the process list unreadable every UKENDT chat is in «Arbejder»', P.constant === true && PU.groups.unknown.length === 0 && PU.unknownInRunning > 0);
const PUT = PU.turned;   // the other outcome, one line away: a fourth group, as before
check('Q14 the other outcome (one line, false): a fourth group «Ukendt tilstand» with exactly the chats that stood last in «Arbejder», and «Arbejder» without them - as in the voice',
  JSON.stringify(PUT.unknown) === JSON.stringify(PUunk) && JSON.stringify(PUT.running) === JSON.stringify(PUrun) && PUT.unknownInRunning === 0 && JSON.stringify(PUT.unknown) === JSON.stringify(VU.queue.unknown.chats.map(x => x.session)),
  JSON.stringify(PUT));
const cqQ1 = readFileSync(join(SRC, 'ChatsQueue.swift'), 'utf8');
check('Q14 (question 1) the process list unreadable: ONE orange line on top of «Nu»; the fourth group is drawn only with the other outcome (when it has chats)',
  /if store\.loaded && !store\.liveKnown \{\s*Label\(L\("Claude Codes procesliste kunne ikke læses - tilstanden kan ikke afgøres\."\), systemImage: "exclamationmark\.triangle"\)[^\n]*\.foregroundStyle\(\.orange\)/.test(cqQ1)
  && /if !g\.unknown\.isEmpty \{/.test(cqQ1) && /header\(L\("Arbejder"\), g\.running\.count - g\.unknownInRunning, \.green, extra: g\.unknownInRunning > 0 \? L\("\+ \\\(g\.unknownInRunning\) ukendt"\) : nil\)/.test(cqQ1));

// question 1 (the owner 1/12): an UKENDT chat is never the owner's - not under «Venter på dig», not in the number, no notification with sound
const attU = attentionOf(mu).map(a => a.session);
check('Q14 (question 1) an UKENDT chat is not under «Venter på dig», not in the tab\'s number, and the notification with sound (attentionOf) does not announce it',
  PUunk.length > 0 && !PUunk.some(s => PU.groups.waiting.includes(s)) && PU.badge === PU.groups.waiting.length && !PUunk.some(s => attU.includes(s)),
  names(PUunk.filter(s => PU.groups.waiting.includes(s) || attU.includes(s))));
const qColor = cqQ1.match(/func queueColor\(_ state: String\) -> Color \{[\s\S]*?\n\}/)?.[0] || '';
const runRow = cqQ1.slice(cqQ1.indexOf('private func runningRow('), cqQ1.indexOf('private func startedText('));
check('Q14 (question 1) its mark is a grey UKENDT: the row in «Arbejder» draws its state with queueColor, which has no colour for «unknown» (it falls to .secondary)',
  PUunk.length > 0 && PUunk.every(s => PU.rows[s].state === 'unknown' && PU.rows[s].stateLabel === 'UKENDT') && qColor !== '' && !/"unknown"/.test(qColor) && /default: \.secondary/.test(qColor)
  && /QueuePill\(text: c\.stateLabel, color: queueColor\(c\.state\)\)/.test(runRow), qColor.replace(/\s+/g, ' '));

// ---------- Q15 (review 2/12, fund 1): only an open chat outside the bridge waits ----------
// An EMPTY queue and ONE open chat the bridge does not know, waiting in its own window - through the gateway's own panelOverview
// (what `cli.js overview --json` prints), then the panel's reader. Before: the notification with sound came and the sidebar said 1,
// while the page said «0 venter på dig» and «Intet venter på dig.».
{ const DIR2 = join(BASE, 'remote-tom'); mkdirSync(DIR2, { recursive: true });
  const b2 = new Bridge(DIR2);
  const only = panelOverview({ db: b2.db, live: [{ sessionId: UW, pid: 43, kind: 'interactive', status: 'waiting', name: 'uregistreret-venter' }],
    st: { terminalUntil: Date.now() + 3600_000, clients: [{ name: 'ChatGPT', scopes: ['read', 'execute'] }] }, remote: { hold: null }, config: { postbud: { onDemand: true } }, now: Date.now() });
  b2.close?.();
  const onlyFile = join(BASE, 'overview-only-outside.json'); writeFileSync(onlyFile, JSON.stringify(only));
  const PO = JSON.parse(execFileSync(H, [onlyFile, '[]'], { encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop());
  const first = (s) => Number(String(s ?? '').match(/^\d+/)?.[0] ?? NaN);
  check('setup (Q15): the gateway\'s overview has no chat in the queue and ONE open chat outside the bridge, which waits for the owner',
    only.chats.outside.known === true && only.chats.outside.open === 1 && only.chats.outside.waiting === 1 && PO.groups.waiting.length === 0 && JSON.stringify(PO.outsideWaiting) === JSON.stringify([UW]), JSON.stringify([only.chats.outside, PO.groups]));
  check('Q15 (review 2/12, fund 1) only an open chat outside the bridge waits: the sentence on top does not say «0 venter på dig» - it says «1 venter på dig»',
    PO.summary === '1 venter på dig · 0 arbejder · 0 inaktive', PO.summary);
  check('Q15 (fund 1) ...and «Venter på dig» does not say «Intet venter på dig.»: it says where the chat stands, in the folded line\'s own words',
    PO.emptyLine === '1 åben chat står uden for køen · 1 venter på dig', JSON.stringify(PO.emptyLine));
  check('Q15 (fund 1) ...the SAME number in the sidebar and in the sentence: 1 and 1 - and with 3 presses 4 and 4; in the big queue 11 and 11 (10 in the queue + 1 outside), and «Venter på dig» has rows, so no line of its own',
    PO.sidebar === 1 && first(PO.summary) === PO.sidebar && PO.sidebarTaps3 === 4 && first(PO.summaryTaps3) === 4 && PO.waitingForOwner === 1
    && P.sidebar === 11 && first(P.summary) === 11 && P.waitingForOwner === 11 && P.emptyLine === null, JSON.stringify([PO.sidebar, PO.summary, PO.sidebarTaps3, PO.summaryTaps3, P.sidebar, P.summary, P.emptyLine]));
  const cq15 = readFileSync(join(SRC, 'ChatsQueue.swift'), 'utf8'), app15 = readFileSync(join(SRC, 'App.swift'), 'utf8');
  check('Q15 (fund 1) the page draws exactly that: the sentence with the presses, the heading\'s «N chats» with the chats outside the queue that wait, the line from nowEmptyLine - and no «Intet venter på dig.» of its own; the sidebar counts the same three',
    /Text\(g\.summary\(taps: taps\.count\)\)/.test(cq15) && /nowHeadingParts\(chats: g\.waitingForOwner, taps: taps\.count\)/.test(cq15)
    && /if let line = nowEmptyLine\(rows: taps\.count \+ g\.waiting\.count, outsideOpen: g\.outside\.count, outsideWaiting: g\.outsideWaiting\.count,[^)]*\) \{\s*Text\(line\)/.test(cq15)
    && !/Intet venter på dig/.test(cq15.replace(/\/\/.*$/gm, ''))
    && /nowBadge\(taps: currentNowTaps\(\)\.count, waitingChats: store\.loaded \? q\.waiting\.count : 0, outsideWaiting: q\.outsideWaiting\.count\)/.test(app15)); }

dbr.close?.();
rmSync(BASE, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
