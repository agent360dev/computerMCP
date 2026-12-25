// A43 (masterplan v7: «Samlet status over chats, opgaver, blokeringer og tilladelser», B9: «alle registrerede og opdagede chats er
// med») · 29-30/11-2026, after the independent reads R6 and R9: ChatGPT's bridge_overview named only the chats the bridge knows. The
// panel showed the open ones it does not know under «Ikke i køen», and the «Agenter» board (the gateway's snapshot) showed those and
// every conversation written in the last 24 h. Measured on one Mac: 28/11 the panel listed 60 chats, 9 of them not registered; 29/11
// the board carried 97-100 cards (52 chats were registered when counted 30/11 00.26). The owner's «vis alle mine chats» was answered
// with the registered ones, and nothing said that more existed.
//
//   node --no-warnings test/remote-overview-a43.mjs
//
// ONE fixture queue and ONE set of conversations on disk, read by the voice's path (RemoteTools.bridge_overview, in this process),
// by the board's path (chatOverview with `discovered`, exactly as gateway.js calls it, then agentsSnapshot), by the panel's path
// (`cli.js overview --json`, the CLI the panel runs - the acceptance list's N1) and by the CLI its measurement M6 runs
// (`cli.js bridge overview --json`). Measured:
//   A1 the SAME NUMBER of chats as the board (`chats` + `not_registered.count` = its cards), and the same chats by session for every
//      one that has a process or is registered; the rest is the board's cards without a process, by number and agent
//   A2 an OPEN chat the bridge does not know is listed once, APART, and marked («ikke registreret i broen», registered: null); a
//      closed chat and a Codex run are counted but not named; a conversation older than 24 h is not counted, as on the board
//   A3 the SAME state per named chat as on the board - and never green on a guess (ARBEJDER only with a busy process AND a fresh
//      conversation)
//   A4 the queue is unchanged: `chats`, `counts`, `queue`, `actions` and the count line outside the fence are the registered chats
//      only - the panel's «Chats og kø» counts the same (test/remote-panel-koe.mjs Q2); a chat outside the bridge is never in
//      «venter på dig», «kører» or «inaktive»
//   A5 the ONE sentence says it: «…; N åbne er ikke registreret i broen, heraf M kræver dig.» - still one line, first inside the fence
//   A6 with none open (a filter that matches only registered chats, or only a closed one) the sentence is word for word the one
//      before; a state filter filters both lists
//   A7 English by default: the same sentence in English, no key without an English text
//   A8 the CLI of the measurement names the same chats in `not_registered`
//   A9 the list of conversations cannot be read: the tool still answers with the whole queue, says `known: false` with why, and the
//      sentence says so - never a silent «0»; A9b that answer has every field the readable one has, null or empty (LISTE 23)
//   A10 the tool's description says it, and the board and the tool read the same number of conversations (one constant)
//   A11 the SAME chats as the panel: `not_registered.chats` = the rows `cli.js overview --json` gives as not registered
//   A12 (R12 fund 1) the same while the postbud runs: its own background sessions are hidden in the panel and never named by ChatGPT
//      (ONE rule, postbud.js postbudOwnSession), counted apart (`postbud_sessions`), so `chats` + `count` is still the board's cards
//   A13 (LISTE 22) a real chat with a postbud-like name (kind interactive) is shown by both; only a background session is the postbud's
// Isolated: CMCP_REMOTE_DIR / CMCP_STATE_DIR / CMCP_CLAUDE_PROJECTS / CMCP_CODEX_SESSIONS / CMCP_WHITEBOARD_DIR in a fresh temp folder
// before anything is imported; a stand-in `claude agents --json`. Never the live state, never a real conversation.
// Every check runs on its own (an exception is that check's DUMP), so on a tree without the change each one is red by itself.
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, readFileSync, realpathSync, utimesSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), REMOTE = join(ROOT, 'mcp-server', 'remote');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'a43-')));
process.on('exit', () => { try { rmSync(BASE, { recursive: true, force: true }); } catch { /* gone */ } });
const DIR = join(BASE, 'remote'), STATE = join(BASE, 'state'), PROJ = join(BASE, 'projects'), CODEX = join(BASE, 'codex'), WB = join(BASE, 'wb');
for (const d of [DIR, join(STATE, 'laase'), PROJ, CODEX, WB]) mkdirSync(d, { recursive: true });
const BIN = join(BASE, 'claude'), LIVE = join(BASE, 'live.json');
Object.assign(process.env, { CMCP_REMOTE_DIR: DIR, CMCP_STATE_DIR: STATE, CMCP_CLAUDE_PROJECTS: PROJ, CMCP_CODEX_SESSIONS: CODEX, CMCP_WHITEBOARD_DIR: WB, CMCP_CLAUDE_BIN: BIN,
  CMCP_REMOTE_TEST: '1', CMCP_LANGUAGE: 'da' });   // the overview speaks English unless told Danish (A7 turns it back)
delete process.env.CMCP_MODE; delete process.env.CMCP_BACKGROUND;
const { Bridge, discover, liveClaudeSessions } = await import(join(REMOTE, 'bridge.js'));
const O = await import(join(REMOTE, 'overview.js'));
const I = await import(join(REMOTE, 'i18n.js'));
const { RemoteTools, REMOTE_TOOLS } = await import(join(REMOTE, 'tools.js'));
const { chatOverview, queueSpeech, agentsSnapshot, successorsFrom } = O;
const LIMIT = O.DISCOVER_LIMIT ?? 60;   // on a tree without the change the board's own number, so the checks below are red for what they measure

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s+/g, ' ').slice(0, 420) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
/// one check, isolated: fn returns true/false or [ok, detail]; a throw is that check's DUMP
const t = (l, fn) => { try { const r = fn(); const [ok, d] = Array.isArray(r) ? r : [r, '']; check(l, !!ok, d); } catch (e) { check(l, false, `threw: ${e.message}`); } };
const NOW = Date.now(), MIN = 60_000;
const id = (h, n) => `${h.repeat(8)}-aaaa-4bbb-8ccc-0000000000${String(n).padStart(2, '0')}`;

// ---------- the fixture: 3 chats the bridge knows, 4 it does not (2 open, 1 closed, 1 Codex run) and 1 too old to count ----------
const S = { work: id('1', 1), needs: id('2', 2), idle: id('3', 3) };                                            // registered
const U = { busy: id('a', 11), wait: id('b', 12), closed: id('c', 13), codex: id('d', 14), old: id('e', 15) };   // NOT registered
const file = (dir, sid, ageMin, cwd) => {
  const d = join(PROJ, dir); mkdirSync(d, { recursive: true }); const f = join(d, `${sid}.jsonl`);
  writeFileSync(f, JSON.stringify({ type: 'user', sessionId: sid, cwd, message: { content: 'FOERSTE-PROMPT-MAA-IKKE-BLIVE-ET-NAVN' } }) + '\n');
  const at = (NOW - ageMin * MIN) / 1000; utimesSync(f, at, at); return f;
};
const b = new Bridge(DIR);
const TX = { work: file('-proj-work', S.work, 0.5, '/x/proj-work'), needs: file('-proj-needs', S.needs, 5, '/x/proj-needs'), idle: file('-proj-idle', S.idle, 60, '/x/proj-idle') };
for (const k of Object.keys(S)) b.register({ agent: 'claude', sessionId: S[k], label: `chat-${k}`, transcript: TX[k], waitMinutes: 0 });
b.enqueue({ agent: 'claude', sessionId: S.needs, body: '**X · 🟡 venter dit valg**\nSkal jeg køre den?', doorbell: true });
file('-proj-ubusy', U.busy, 1, '/x/proj-ubusy');        // open and working: on the board ARBEJDER (busy AND written 1 min ago)
file('-proj-uwait', U.wait, 3, '/x/proj-uwait');        // open, waits in its own window for the owner: on the board KRÆVER DIG
file('-proj-uclosed', U.closed, 120, '/x/proj-uclosed');   // closed 2 h ago: only the list of conversations knows it (no process)
file('-proj-uold', U.old, 30 * 60, '/x/proj-uold');     // 30 h old: left out, on the board too
{ const d = join(CODEX, '2026', '11', '29'); mkdirSync(d, { recursive: true }); const f = join(d, `rollout-2026-11-29T10-00-00-${U.codex}.jsonl`);   // a `codex exec` run
  writeFileSync(f, JSON.stringify({ type: 'session_meta', payload: { id: U.codex, cwd: '/x/proj-ucodex', originator: 'codex_exec' } }) + '\n'); const at = (NOW - 5 * MIN) / 1000; utimesSync(f, at, at); }
const live = [
  { sessionId: S.work, pid: 31, kind: 'interactive', status: 'busy' }, { sessionId: S.needs, pid: 32, kind: 'interactive', status: 'idle' },
  { sessionId: U.busy, pid: 41, kind: 'interactive', status: 'busy', name: 'gl-udenfor', cwd: '/x/proj-ubusy' },
  { sessionId: U.wait, pid: 42, kind: 'interactive', status: 'waiting', name: 'gl-venter', cwd: '/x/proj-uwait' }];
writeFileSync(LIVE, JSON.stringify(live));
writeFileSync(BIN, `#!/bin/sh\ncat ${JSON.stringify(LIVE)}\n`); chmodSync(BIN, 0o755);
writeFileSync(join(DIR, 'status.json'), JSON.stringify({ pid: process.pid, port: 47999, remoteEnabled: true, heartbeatAt: Date.now(), terminalUntil: Date.now() + 3600_000,
  clients: [{ name: 'ChatGPT', scopes: ['read', 'execute'], sessions: 1 }] }));
b.close?.();

// ---------- the readers ----------
const tools = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, terminalOnFor() { return this.terminalOn(); }, terminalUntilFor() { return this.terminalUntil; }, terminalUntil: Date.now() + 3600_000 },
  projects: { list: () => [] }, status: { error() {}, activity() {}, s: {} }, version: 't' });
/// what ChatGPT gets: the line outside the fence, the sentence (first line inside it) and the details
const voice = (args = {}) => {
  const said = tools.bridge_overview(args).content[0].text, lines = said.split('\n');
  const begin = lines.findIndex(l => l.startsWith('<<<BEGIN DATA')), end = lines.findIndex(l => l.startsWith('<<<END DATA'));
  const jsonAt = lines.findIndex((l, i) => i > begin && l === '{');
  return { said, head: lines[0], sentence: lines[begin + 1] || '', blank: lines[begin + 2], jsonFirst: jsonAt === begin + 3, V: JSON.parse(lines.slice(jsonAt, end).join('\n')) };
};
const cli = (...args) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', join(REMOTE, 'cli.js'), ...args], { env: process.env, encoding: 'utf8', timeout: 60_000 }));
let R = null; try { R = voice(); } catch (e) { console.log(`bridge_overview: ${e.message}`); }
const V = R?.V || {};
check('setup: bridge_overview answered and its details are one JSON object', !!R && Array.isArray(V.chats), R?.said?.slice(0, 200));
check('setup: the stand-in process list was read (so the states are the fixture\'s)', V.process_list_known === true && liveClaudeSessions()?.length === live.length, JSON.stringify(V.process_list_known));
const db = tools.bridge().db;
// the board's path, as gateway.js calls it (absolute clock, the list bridge_sessions shows)
const board = chatOverview({ db, live: liveClaudeSessions(), successorOf: successorsFrom(), absolute: true, discovered: discover({ limit: LIMIT }) });
const cards = agentsSnapshot(board).chats, apart = (c) => /ikke registreret i broen/.test(c.reason);
// the queue alone - what bridge_overview answered before, and what the panel's «Chats og kø» counts
const queueOnly = chatOverview({ db, live: liveClaudeSessions(), successorOf: successorsFrom() }), spoken = queueSpeech(queueOnly);
/// 0.5.5 (A9 red 1/12 11.56 with no fault in the code: the run crossed a minute): the queue's own speech AT the moment a bridge_overview
/// answer was made - its `at`. Every clock word in the sentence and the queue («(svar, 6 min)», «skrevet for 1 min siden») is then
/// computed for the same moment as the answer's, so the comparisons below stay word for word, also for those words, however long the
/// run takes. `pick` is the answer's own filter.
const spokenAt = (f, pick = () => true) => { const m = chatOverview({ db, live: liveClaudeSessions(), successorOf: successorsFrom(), now: Date.parse(f.V.at) }); return queueSpeech({ ...m, chats: m.chats.filter(pick) }); };
const sess = (xs) => (xs || []).map(c => c.session).sort();
const N = V.not_registered, named = N?.chats || [];
const name = (sid) => Object.entries({ ...S, ...Object.fromEntries(Object.entries(U).map(([k, v]) => [`U.${k}`, v])) }).find(([, v]) => v === sid)?.[0] || sid;
const names = (xs) => xs.map(name).join(',');
const OPEN = [U.busy, U.wait].sort(), ALL_OUT = [U.busy, U.wait, U.closed, U.codex].sort();

check('setup: the board shows 7 cards - the 3 registered chats and the 4 the bridge does not know (2 with a process, a closed chat, a Codex run; the 30 h old one is left out)',
  board.chats.length === 7 && cards.length === 7 && JSON.stringify(sess(board.chats.filter(c => !c.registered))) === JSON.stringify(ALL_OUT) && cards.filter(apart).length === 4
    && cards.filter(c => apart(c) && c.process).length === 2, names(sess(board.chats)));

// ---------- A1: the board's number, and its chats ----------
t('A1 bridge_overview counts the SAME number of chats as the «Agenter» board: `chats` (3) + `not_registered.count` (4) = its 7 cards, `known` is true', () =>
  [N?.known === true && N.count === 4 && N.count === cards.filter(apart).length && V.chats.length + N.count === cards.length, `ChatGPT ${V.chats?.length} + ${N?.count} | tavlen ${cards.length}`]);
t('A1 ...and names the SAME chats, session by session, for every card that is registered or has a process (5 of the 7)', () => {
  const mine = [...sess(V.chats), ...sess(named)].sort(), theirs = sess(board.chats.filter(c => c.registered || ['busy', 'waiting', 'idle'].includes(c.observed.process)));
  return [mine.length === 5 && JSON.stringify(mine) === JSON.stringify(theirs) && N?.open === 2, `ChatGPT ${mine.length}: ${names(mine)} | tavlen ${theirs.length}: ${names(theirs)}`];
});
t('A1 ...the rest are the board\'s cards without a process, by number and agent: `without_process` = 2 (1 Claude, 1 Codex)', () => {
  const rest = cards.filter(c => apart(c) && !c.process);
  return [N?.without_process?.count === 2 && rest.length === 2 && N.without_process.claude === rest.filter(c => c.agent === 'claude').length && N.without_process.codex === rest.filter(c => c.agent === 'codex').length
    && N.open + N.without_process.count === N.count, JSON.stringify(N?.without_process)];
});

// ---------- A2: listed once, apart, and marked ----------
t('A2 each OPEN chat the bridge does not know is listed ONCE, in `not_registered` only - never in `chats`', () =>
  [JSON.stringify(sess(named)) === JSON.stringify(OPEN) && new Set(sess(named)).size === 2 && !sess(V.chats).some(s => ALL_OUT.includes(s)) && JSON.stringify(sess(V.chats)) === JSON.stringify(Object.values(S).sort()),
    `${names(sess(named))} | chats: ${names(sess(V.chats))}`]);
t('A2 ...each one is marked: registered null, the reason ends «· ikke registreret i broen», and its flag says a delivery cannot reach it', () =>
  [named.length === 2 && named.every(c => c.registered === null && / · ikke registreret i broen$/.test(c.reason) && (c.flags || []).includes('ikke registreret i broen - en levering kan ikke nå den')),
    JSON.stringify(named.map(c => [name(c.session), c.reason]))]);
t('A2 ...named by Claude Code\'s own name - never by its first prompt', () =>
  [named.find(c => c.session === U.busy)?.chat === 'gl-udenfor' && named.find(c => c.session === U.wait)?.chat === 'gl-venter' && !R.said.includes('FOERSTE-PROMPT'), JSON.stringify(named.map(c => c.chat))]);
t('A2 ...the closed chat and the Codex run are counted but NOT named, and the 30 h old conversation is neither', () =>
  [N?.without_process?.count === 2 && ![U.closed, U.codex, U.old].some(s => R.said.includes(s) || R.said.includes(s.slice(0, 8))) && !/proj-uclosed|proj-ucodex|proj-uold/.test(R.said), JSON.stringify(N?.without_process)]);

// ---------- A3: the same state as the board, never green on a guess ----------
t('A3 every named chat has the SAME state in ChatGPT\'s answer as on its card on the board (the 3 registered and the 2 open ones)', () => {
  const mine = Object.fromEntries([...V.chats, ...named].map(c => [c.session, c.state])), theirs = Object.fromEntries(board.chats.map(c => [c.session, c.state]));
  return [Object.keys(mine).length === 5 && Object.keys(mine).every(s => mine[s] === theirs[s]), JSON.stringify(Object.keys(mine).map(s => [name(s), mine[s], theirs[s]]))];
});
t('A3 ...the open ones by what was OBSERVED: busy + written 1 min ago → ARBEJDER · waits in its own window → KRÆVER DIG', () => {
  const st = (u) => named.find(c => c.session === U[u])?.state, got = { busy: st('busy'), wait: st('wait') };
  return [JSON.stringify(got) === JSON.stringify({ busy: 'working', wait: 'needs' }), JSON.stringify(got)];
});
t('A3 ...0 false greens: ARBEJDER only with a busy process AND a conversation written within 10 min; none of them is FÆRDIG', () => {
  const bad = named.filter(c => (c.state === 'working' && !(c.observed?.process === 'busy' && c.observed.conversationAt && NOW - c.observed.conversationAt <= 10 * MIN)) || c.state === 'done');
  return [named.length === 2 && bad.length === 0 && named.some(c => c.state === 'working'), JSON.stringify(bad.map(c => [name(c.session), c.state]))];
});

// ---------- A4: the queue is unchanged ----------
t('A4 the queue is the registered chats only, exactly as before: `chats`, `counts` and `actions` are the queue\'s own', () =>
  [JSON.stringify(V.chats.map(c => [c.session, c.state])) === JSON.stringify(queueOnly.chats.map(c => [c.session, c.state])) && JSON.stringify(V.counts) === JSON.stringify(queueOnly.counts)
    && JSON.stringify(V.actions) === JSON.stringify(queueOnly.actions) && Object.values(V.counts).reduce((a, n) => a + n, 0) === 3, JSON.stringify(V.counts)]);
t('A4 ...`queue` («venter på dig», «kører», «ukendt», «inaktive») is the same as before, and no chat outside the bridge is in it', () => {
  const q = V.queue, inQueue = [...q.waiting_for_owner, ...q.running, ...q.unknown.chats].map(x => x.session);
  return [JSON.stringify(q) === JSON.stringify(spokenAt(R).queue) && !inQueue.some(s => ALL_OUT.includes(s)) && !q.inactive.chats.some(n => /gl-udenfor|gl-venter|proj-u/.test(n))
    && q.waiting_for_owner.length === 1 && q.running.length === 1 && q.inactive.count === 1, JSON.stringify([q.waiting_for_owner.length, q.running.length, q.unknown.count, q.inactive.count])];
});
t('A4 ...the count line outside the fence is the queue\'s (the panel\'s summary, word for word) and carries no chat name', () =>
  [R.head.startsWith(`${spoken.short}. Where every chat stands`) && spoken.short === '1 venter på dig · 1 kører · 1 inaktive' && !/gl-udenfor|gl-venter|proj-u|chat-(work|needs|idle)/.test(R.head), R.head]);

// ---------- A5: the sentence says it ----------
t('A5 the ONE sentence to read aloud ends «…; 2 åbne er ikke registreret i broen, heraf 1 kræver dig.» - the queue\'s own sentence comes first, unchanged', () =>
  [R.sentence === `${spokenAt(R).sentence.replace(/\.$/, '')}; 2 åbne er ikke registreret i broen, heraf 1 kræver dig.` && /^1 venter på dig: chat-needs \(svar, .+\); 1 kører; 1 inaktive; /.test(R.sentence), R.sentence]);
t('A5 ...it is still one line, the first inside the fence, a blank line follows, then the JSON - and `not_registered.waiting_for_owner` is that 1', () =>
  [R.blank === '' && R.jsonFirst && !R.sentence.includes('\n') && N?.waiting_for_owner === 1 && Object.keys(V)[0] === 'queue', JSON.stringify([R.blank, R.jsonFirst, N?.waiting_for_owner])]);

// ---------- A6: none to name, and the filters ----------
t('A6 a filter that matches only registered chats: `not_registered.count` 0, and the sentence is word for word the one before the change', () => {
  const f = voice({ chat: 'chat-' });
  return [f.V.not_registered?.known === true && f.V.not_registered.count === 0 && f.V.not_registered.chats.length === 0 && f.sentence === spokenAt(f, c => c.chat.includes('chat-')).sentence && /; 1 inaktive\.$/.test(f.sentence) && f.head.includes('(filtered)'), `${f.sentence} | ${f.head}`];
});
t('A6 a state filter filters both lists: «needs» gives the queue\'s one and, apart, the open one outside the bridge that waits in its window', () => {
  const f = voice({ state: 'needs' });
  return [JSON.stringify(sess(f.V.chats)) === JSON.stringify([S.needs]) && JSON.stringify(sess(f.V.not_registered?.chats)) === JSON.stringify([U.wait]) && f.V.not_registered.waiting_for_owner === 1
    && /; 1 åbne er ikke registreret i broen, heraf 1 kræver dig\.$/.test(f.sentence), `${names(sess(f.V.not_registered?.chats))} | ${f.sentence}`];
});
t('A6 ...«idle» leaves only the closed chat outside the bridge: it is counted (`without_process` 1), named nowhere, and NOT said aloud', () => {
  const f = voice({ state: 'idle' }), q = queueSpeech({ ...queueOnly, chats: queueOnly.chats.filter(c => c.state === 'idle') });
  return [f.V.not_registered?.count === 1 && f.V.not_registered.open === 0 && f.V.not_registered.chats.length === 0 && f.V.not_registered.without_process.claude === 1 && f.sentence === q.sentence && /; 1 inaktive\.$/.test(f.sentence),
    `${JSON.stringify(f.V.not_registered)} | ${f.sentence}`];
});

// ---------- A7: English by default ----------
t('A7 in English (the default) the same sentence: «…; 2 open ones are not registered in the bridge, 1 of them needing you.», and no text without English', () => {
  process.env.CMCP_LANGUAGE = 'en';
  try { const e = voice(), miss = I.missing().filter(k => /registreret|heraf \{\} kræver|uden for broen|inaktive\{\}/.test(k));
    return [/; 1 inactive; 2 open ones are not registered in the bridge, 1 of them needing you\.$/.test(e.sentence) && !/[æøå]|ikke|heraf/i.test(e.sentence) && miss.length === 0, `${e.sentence} | missing: ${miss.join(' / ')}`]; }
  finally { process.env.CMCP_LANGUAGE = 'da'; }
});

// ---------- A8: the CLI the acceptance measurement (M6) runs ----------
t('A8 `cli.js bridge overview --json` carries the same `not_registered` as ChatGPT\'s answer (count 4, the 2 open by session, 2 without a process) - and its `chats` are still the queue\'s', () => {
  const J = cli('bridge', 'overview', '--json'), n = J.not_registered;
  return [n?.known === true && n.count === 4 && n.open === 2 && JSON.stringify(sess(n.chats)) === JSON.stringify(OPEN) && n.without_process?.count === 2 && JSON.stringify(sess(J.chats)) === JSON.stringify(Object.values(S).sort()),
    `${JSON.stringify(n && { count: n.count, open: n.open, without_process: n.without_process })} | ${names(sess(n?.chats))} | chats: ${names(sess(J.chats))}`];
});

// ---------- A11: the same chats as the panel (the acceptance list's N1) ----------
t('A11 the chats ChatGPT names outside the bridge are the SAME as the panel\'s «Ikke i køen»: `cli.js overview --json`, the rows that are not registered', () => {
  const J = cli('overview', '--json'), rows = J.chats.list, out = rows.filter(r => !r.registered);
  return [rows.length === 5 && JSON.stringify(sess(out)) === JSON.stringify(sess(named)) && out.length === 2 && JSON.stringify(sess(rows.filter(r => r.registered))) === JSON.stringify(sess(V.chats)),
    `panelet ${rows.length}: ${names(sess(out))} | ChatGPT: ${names(sess(named))}`];
});

// ---------- A10: said in the description, one number for the board and the tool ----------
t('A10 the tool\'s description says that the open chats the bridge does not know are listed apart in `not_registered`, the rest counted', () => {
  const d = REMOTE_TOOLS.find(x => x.name === 'bridge_overview')?.description || '';
  return [/`not_registered`/.test(d) && /NOT registered in the bridge/.test(d) && /`without_process`/.test(d), d.slice(-420)];
});
t('A10 the board and the tool read the same number of conversations: ONE constant (DISCOVER_LIMIT = 60) in gateway.js, tools.js and cli.js', () => {
  const src = (f) => readFileSync(join(REMOTE, f), 'utf8'), use = /discover\(\{ limit: DISCOVER_LIMIT \}\)/;
  return [O.DISCOVER_LIMIT === 60 && use.test(src('gateway.js')) && use.test(src('tools.js')) && use.test(src('cli.js')) && !/discover\(\{ limit: 60 \}\)/.test(src('gateway.js')),
    `DISCOVER_LIMIT ${O.DISCOVER_LIMIT} · gateway ${use.test(src('gateway.js'))} · tools ${use.test(src('tools.js'))} · cli ${use.test(src('cli.js'))}`];
});

// ---------- A12 (R12 fund 1): the postbud runs - ChatGPT and the panel show the SAME open chats outside the bridge ----------
// The postbud's own background sessions are the queue's machinery, not chats: the panel hides them in «Ikke i køen» (by the record
// the queue owns, and by name). R12 measured ChatGPT naming one as an open chat («2 åbne» where the panel showed 1). Two sessions,
// one per half of the rule: one the queue OWNS (owned_background; Claude Code lists it under another id than the one in its name,
// as measured 16/11 - so its name alone does not make it the postbud's), and one known by its name alone
// (computer-mcp-postbud-<its own id>), busy with a fresh conversation (on the board ARBEJDER). Undone afterwards, before A9.
{
  const P = { named: id('7', 17), owned: id('8', 18), chosen: id('9', 19) }, work = '/x/postbud-work';
  const ptx = file('-postbud-work', P.named, 1, work), qb = tools.bridge();
  const plive = [...live, { sessionId: P.named, pid: 51, kind: 'background', status: 'busy', name: `computer-mcp-postbud-${P.named}`, cwd: work },
    { sessionId: P.owned, pid: 52, kind: 'background', status: 'idle', name: `computer-mcp-postbud-${P.chosen}`, cwd: work }];
  const isP = (s) => [P.named, P.owned].includes(s);
  try {
    qb.ownBackground({ sessionId: P.owned, chosenId: P.chosen, kind: 'postbud', name: `computer-mcp-postbud-${P.chosen}`, cwd: work, pid: 52, launching: false });
    writeFileSync(LIVE, JSON.stringify(plive)); liveClaudeSessions({ fresh: true });
    const pb = chatOverview({ db, live: liveClaudeSessions(), successorOf: successorsFrom(), absolute: true, discovered: discover({ limit: LIMIT }) });
    const pcards = agentsSnapshot(pb).chats;
    let f = null, panel = null, m6 = null;
    try { f = voice(); } catch (e) { console.log(`A12 bridge_overview: ${e.message}`); }
    try { panel = cli('overview', '--json').chats.list.filter(r => !r.registered); } catch (e) { console.log(`A12 cli.js overview: ${e.message}`); }
    try { m6 = cli('bridge', 'overview', '--json').not_registered; } catch (e) { console.log(`A12 cli.js bridge overview: ${e.message}`); }
    const n = f?.V?.not_registered, pn = n?.chats || [];
    t('A12 with the postbud running (one session the queue owns, listed under another id; one known by its name): the board carries both as cards (9), the panel\'s «Ikke i køen» hides both', () =>
      [pcards.length === 9 && pb.chats.filter(c => isP(c.session) && !c.registered).length === 2 && liveClaudeSessions()?.length === plive.length
        && JSON.stringify(sess(panel)) === JSON.stringify(OPEN), `tavlen ${pcards.length} | panelet: ${names(sess(panel))}`]);
    t('A12 ...ChatGPT names the SAME open chats outside the bridge as the panel: `not_registered.chats` = «Ikke i køen» (2), never a postbud session, no «computer-mcp-postbud» in the answer', () =>
      [JSON.stringify(sess(pn)) === JSON.stringify(sess(panel)) && JSON.stringify(sess(pn)) === JSON.stringify(OPEN) && n.open === 2 && !pn.some(c => isP(c.session))
        && !/computer-mcp-postbud|77777777|88888888/.test(f.said), `ChatGPT ${n?.open}: ${names(sess(pn))} | panelet: ${names(sess(panel))}`]);
    t('A12 ...the sentence says the same as without the postbud: «…; 2 åbne er ikke registreret i broen, heraf 1 kræver dig.»', () =>
      [f.sentence === `${spokenAt(f).sentence.replace(/\.$/, '')}; 2 åbne er ikke registreret i broen, heraf 1 kræver dig.` && n.waiting_for_owner === 1, f.sentence]);
    t('A12 ...the postbud\'s sessions are counted apart, never named: `postbud_sessions` 2, and `chats` + `count` is still the board\'s 9 cards (open 2 + without_process 2 + postbud 2)', () =>
      [n.postbud_sessions === 2 && n.count === 6 && n.open + n.without_process.count + n.postbud_sessions === n.count && f.V.chats.length + n.count === pcards.length,
        JSON.stringify(n && { count: n.count, open: n.open, without_process: n.without_process, postbud_sessions: n.postbud_sessions })]);
    t('A12 ...the CLI of the measurement (M6) says the same: `cli.js bridge overview --json` names the same 2 and counts the 2 postbud sessions apart', () =>
      [m6?.known === true && JSON.stringify(sess(m6.chats)) === JSON.stringify(OPEN) && m6.postbud_sessions === 2 && m6.count === 6, JSON.stringify(m6 && { count: m6.count, open: m6.open, postbud_sessions: m6.postbud_sessions })]);
    // 0.5.5 (the panel simplification, question 2): the panel now takes its open chats outside the bridge from outsideBridge itself -
    // the very function ChatGPT's answer uses - so the rule is one call, not two calls to the same rule
    t('A12 ...ONE rule for both: panel-overview.js takes its chats outside the bridge from overview.js outsideBridge, which takes it from postbud.js postbudOwnSession, and the panel keeps no copy of its own', () => {
      const src = (x) => readFileSync(join(REMOTE, x), 'utf8'), pan = src('panel-overview.js'), ov = src('overview.js');
      const viaOutside = /const outside = outsideBridge\(all, \(\) => true, \{ db, live \}\);/.test(pan) && /for \(const c of outside\.chats\)/.test(pan);
      return [/export function postbudOwnSession\(db\)/.test(src('postbud.js')) && viaOutside && /postbudOwnSession\(db\)/.test(ov) && !/isPostbudName\(|sameOwned\(|postbudOwnSession\(/.test(pan),
        `panel via outsideBridge ${viaOutside} · overview ${/postbudOwnSession\(db\)/.test(ov)} · panelets egen kopi ${/isPostbudName\(|sameOwned\(|postbudOwnSession\(/.test(pan)}`];
    });
  } finally {
    try { qb.forgetBackground(P.owned); } catch { /* the queue as it was */ }
    rmSync(ptx, { force: true }); writeFileSync(LIVE, JSON.stringify(live)); liveClaudeSessions({ fresh: true });
  }
}

// ---------- A13 (LISTE 22, R12b bemærkning 1): a REAL chat with a postbud-like name is shown - the name alone hides nothing ----------
// The postbud runs only as a background session (`claude --bg`, postbud.js), and Claude Code lists it with kind «background». Before
// 0.5.4's round 2 the name guard looked at the name alone: an ordinary chat the owner had named «computer-mcp-postbud-rettelse» or
// «computer-mcp-postbud» was hidden in the panel's «Ikke i køen», and in ChatGPT's answer only counted as a postbud session (measured
// in R12b's probe). Two such chats (kind «interactive»), and beside them one unowned background session with K1's postbud name -
// the postbud's own, which stays hidden. Undone afterwards, before A9.
{
  const C = { named: id('5', 22), bare: id('6', 23), k1: id('4', 24) };
  const ctx = [file('-proj-rettelse', C.named, 1, '/x/proj-rettelse'), file('-proj-bare', C.bare, 4, '/x/proj-bare'), file('-postbud-k1', C.k1, 2, '/x/postbud-k1')];
  const clive = [...live, { sessionId: C.named, pid: 61, kind: 'interactive', status: 'busy', name: 'computer-mcp-postbud-rettelse', cwd: '/x/proj-rettelse' },
    { sessionId: C.bare, pid: 62, kind: 'interactive', status: 'idle', name: 'computer-mcp-postbud', cwd: '/x/proj-bare' },
    { sessionId: C.k1, pid: 63, kind: 'background', status: 'idle', name: 'computer-mcp-postbud-k1abc9', cwd: '/x/postbud-k1' }];
  const SHOWN = [...OPEN, C.named, C.bare].sort();
  try {
    writeFileSync(LIVE, JSON.stringify(clive)); liveClaudeSessions({ fresh: true });
    const cb = chatOverview({ db, live: liveClaudeSessions(), successorOf: successorsFrom(), absolute: true, discovered: discover({ limit: LIMIT }) });
    const ccards = agentsSnapshot(cb).chats;
    let f = null, panel = null, m6 = null;
    try { f = voice(); } catch (e) { console.log(`A13 bridge_overview: ${e.message}`); }
    try { panel = cli('overview', '--json').chats.list.filter(r => !r.registered); } catch (e) { console.log(`A13 cli.js overview: ${e.message}`); }
    try { m6 = cli('bridge', 'overview', '--json').not_registered; } catch (e) { console.log(`A13 cli.js bridge overview: ${e.message}`); }
    const n = f?.V?.not_registered, cn = n?.chats || [];
    t('A13 setup: two open chats (kind interactive) named «computer-mcp-postbud-rettelse» and «computer-mcp-postbud», and an unowned background session with K1\'s postbud name: the board carries all three (10 cards)',
      () => [ccards.length === 10 && cb.chats.filter(c => Object.values(C).includes(c.session) && !c.registered).length === 3 && liveClaudeSessions()?.length === clive.length, `tavlen ${ccards.length}`]);
    t('A13 ...the panel\'s «Ikke i køen» SHOWS the two chats - the name alone hides nothing - and still hides the background session',
      () => [JSON.stringify(sess(panel)) === JSON.stringify(SHOWN), `panelet: ${names(sess(panel))} | ventet: ${names(SHOWN)}`]);
    t('A13 ...ChatGPT names the SAME open chats as the panel (4, the two among them), counts only the background session as the postbud\'s (`postbud_sessions` 1), and `chats` + `count` is the board\'s 10 cards',
      () => [JSON.stringify(sess(cn)) === JSON.stringify(SHOWN) && n.open === 4 && n.postbud_sessions === 1 && n.count === 7 && f.V.chats.length + n.count === ccards.length && f.sentence.includes('; 4 åbne er ikke registreret i broen'),
        `${JSON.stringify(n && { count: n.count, open: n.open, postbud_sessions: n.postbud_sessions })} | ${names(sess(cn))} | ${f?.sentence}`]);
    t('A13 ...the CLI of the measurement (M6) says the same', () => [m6?.known === true && JSON.stringify(sess(m6.chats)) === JSON.stringify(SHOWN) && m6.postbud_sessions === 1,
      JSON.stringify(m6 && { open: m6.open, postbud_sessions: m6.postbud_sessions })]);
  } finally {
    for (const x of ctx) rmSync(x, { force: true });
    writeFileSync(LIVE, JSON.stringify(live)); liveClaudeSessions({ fresh: true });
  }
}

// A9c (R12 fund 2, R19 F4): Claude Code's PROCESS list is unknown (the gateway's read did not answer in time, or failed): every
// unregistered chat is «unknown», so `open: 0` would be a guess read as «none». The answer is the «could not be read» one instead.
t('A9c the process list is unknown: `not_registered` says so (known false, why, open null, no chats named) - never `open: 0` - and the sentence says it', () => {
  const n = O.outsideBridge(board, () => true, { db, live: null }), s = queueSpeech(queueOnly, { outside: n }).sentence;
  return [n.known === false && n.open === null && n.waiting_for_owner === null && n.count === null && n.chats.length === 0 && typeof n.why === 'string' && n.why.length > 0
    && Object.keys(N || {}).filter(k => k !== 'known').every(k => k in n) && s === `${spoken.sentence.replace(/\.$/, '')}; chats uden for broen kunne ikke læses.`, `${JSON.stringify(n)} | ${s}`];
});

// ---------- A9 (last: it breaks the fixture): the list of conversations cannot be read ----------
t('A9 the conversations cannot be read: the tool still answers with the whole queue, `not_registered.known` is false with why (no count), and the sentence says it - never a silent 0', () => {
  const bad = file('-proj-ulaest', id('f', 16), 0.1, '/x/proj-ulaest'); chmodSync(bad, 0o000);
  let threw = false; try { discover({ limit: LIMIT }); } catch { threw = true; }
  try {
    const f = voice(), n = f.V.not_registered;
    return [threw && n?.known === false && n.count === null && n.open === null && n.chats.length === 0 && typeof n.why === 'string' && n.why.length > 0 && JSON.stringify(sess(f.V.chats)) === JSON.stringify(Object.values(S).sort())
      && JSON.stringify(f.V.queue) === JSON.stringify(spokenAt(f).queue) && f.sentence === `${spokenAt(f).sentence.replace(/\.$/, '')}; chats uden for broen kunne ikke læses.`, `threw ${threw} | ${JSON.stringify(n)} | ${f.sentence}`];
  } finally { chmodSync(bad, 0o600); }
});
// A9b (LISTE 23, R12b bemærkning 2): the answer that says «could not be read» has the SAME fields as the readable one - each
// null or empty, never missing - in ChatGPT's answer and in the CLI of the measurement (M6). 0.5.4 added `postbud_sessions` to
// the readable answer only, so a reader of `not_registered` met a field that came and went.
t('A9b ...and that `known: false` answer has every field the readable one has (`postbud_sessions` too), each null or empty, in bridge_overview and in `cli.js bridge overview --json`', () => {
  const bad = file('-proj-ulaest2', id('f', 21), 0.1, '/x/proj-ulaest2'); chmodSync(bad, 0o000);
  try {
    const want = Object.keys(N).filter(k => k !== 'known').sort(), f = voice().V.not_registered, m = cli('bridge', 'overview', '--json').not_registered;
    const gaps = (n) => want.filter(k => !(n && k in n) || !(n[k] === null || (Array.isArray(n[k]) && n[k].length === 0)));
    return [want.includes('postbud_sessions') && f?.known === false && m?.known === false && gaps(f).length === 0 && gaps(m).length === 0,
      `felter ${want.join(',')} | mangler i bridge_overview: ${gaps(f).join(',') || '-'} | i cli.js: ${gaps(m).join(',') || '-'}`];
  } finally { chmodSync(bad, 0o600); rmSync(bad, { force: true }); }
});

console.log(`\n${checks - fails.length} of ${checks} checks OK${fails.length ? ` · DUMP: ${[...new Set(fails)].join(' ')}` : ''}`);
console.log(fails.length ? 'A43-OVERBLIK: FEJL' : 'A43-OVERBLIK: ALT BESTAAET');
process.exit(fails.length ? 1 : 0);
