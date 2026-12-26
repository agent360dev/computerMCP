// #791 (K-KOE-14, 13/11-2026) - the queue rule. ejeren: «Der burde slet ikke være så mange købeopgaver. Der burde kun være en
// købeopgave, når der var en chat, der var færdig, og når den købeopgave så var blevet lavet, så burde den blive slettet fra køen».
// Measured 13/11 (bridge.sqlite, read only): 1 649 open and 187 taken items - every finished turn became a new item, and only
// bridge_close ever closed one.
//
// Isolated: temp CMCP_REMOTE_DIR and CMCP_STATE_DIR (and HOME for the hook processes). A pre-flight ABORTS (exit 2) before
// anything runs if the real ~/.local/state/computer-mcp or the real home could be used. No gateway, no port, no model: the
// Bridge class and the real hook script (bridge-hook.js claude-stop / claude-prompt as its own process, with the JSON Claude
// Code gives a hook).
//   K1 one-open-item-per-chat     5 finished turns from one chat -> exactly 1 open item (the newest); the older «erstattet af #N»
//   K2 same-status-is-no-item     the same summary and ending as the open item -> no new queue item (history only); a new fact replaces
//   K3 approval-survives          an item with a pending (or approved) approval request survives newer turns; once expired it is replaced
//   K4 question-not-lost          a 🟢 replacing an unanswered question carries it (kind question, «[spørgsmål #N er ubesvaret]»); answered: not
//   K5 handled-leaves-the-queue   a delivery handed over (or a Codex delivery confirmed) closes the item ChatGPT took «håndteret: levering #N»;
//                                 take() alone closes nothing, and a delivery made BEFORE the take does not count
//   K6 history-kept               every closed item is still there, text intact (no DELETE); open() returns only what is left
//   K7 other-chats-untouched      the rule closed only the replaced chat's own items - another chat's open and taken items are untouched
// Runde D (delta review REVIEW-K1-delta-06dc8ef, 14/11-2026) - each red on 06dc8ef, green after:
//   D1 carried-question-still-completes  a 🟢 that carries an unanswered question completes the instruction the chat started on,
//                                        and the depends_on instruction behind it reaches the chat
//   D2 every-question-is-carried         question -> question carries the first; two unanswered (also in the old live queue) are
//                                        both named, in bridge_take too
//   D3 pending-is-not-answered           an instruction made but never handed over does not answer a question
//   D4 urgent-news-is-never-same-status  «prod er nede» in the middle of a long report with the same Bundlinje and anchor rings
//   D5 take-of-a-closed-item             bridge_take on a closed item says closed, why, and the chat's current item
//   D6 codex-in-one-transaction          a Codex turn on a busy queue is retried; a failure after the insert leaves no second item
// (D7, the postbud CLI and the gateway's CLI child, is T9 in test/remote-postbud-zombie.mjs.)
// Runde F (delta review REVIEW-K1-delta-b83a4a2, 14/11-2026) - each red on b83a4a2, green after:
//   G1 released-is-not-reached           a hand-over the chat's mod took while it worked, then released back (pending, or failed
//                                        on its third try): the question it seemed to answer is named again at once, by the next
//                                        turn too, and in bridge_take - the numbers are derived from the chat's items, not moved
//   G2 urgent-news-in-a-long-message     over 20 000 characters (the stored text drops the middle) «prod er nede» only in the middle rings
//   G4 approval-note-never-cuts-the-head a Codex chat (verified: false) asks for approval while it carries 25 questions: all still named
// (G3, a gateway start that never clears `postbud stop`, is T10 in test/remote-postbud-zombie.mjs.)
// Runde G (the three reds of round F's measurement on ba887bf, 14/11-2026):
//   G1 setup                             the chat's new process beats its mod before it recovers (as mod-poll does), so #7 still
//                                        waits after the next turn - checked, not assumed
//   G2 the dedupe key is the whole message  two long reports with identical stored texts are two rows (the guard), an urgent
//                                        middle of the same length rings, and «only clock times differ» never hides one
// Runde H (delta review REVIEW-K1-delta-e44f451, 15/11-2026) - each red on e44f451, green after:
//   H1 released-with-no-open-item        the hand-over that closed a chat's taken question is released back three times: the
//                                        question is OPEN again (one open item, the rest carried onto it), not out of the queue
//   H2 head-is-capped                    25 unanswered questions: the head names the 12 newest + «+13», bridge_take names 12
//                                        with their words and the other 13 by number - and all 25 still count as unanswered
//   H3 stale-head-is-stripped            an instruction has reached the chat: the next carry takes the answered question's head
//                                        off the summary (it would otherwise stand for good)
//   G7 no-erosion                        carry clips the item's own text from its BODY, never a summary it clipped before
// Runde I (delta review REVIEW-K1-delta-ae45bb1, 15/11-2026) - each red on its mutant, green after (R4 not fixed, see the report):
//   R1 one-open-item-under-concurrency   a turn committed from a SECOND connection while a failed hand-over gives its question
//                                        back: still one open item (the new turn, carrying the question)
//   R2 the-item-it-closed-comes-back     the delivery closed a 🟢 carrying the question: THAT item is given back, bridge_next
//                                        names it, and the events sender rings (the failed delivery's blocker event)
//   R3 handled-again                     a transient release gives the question back as TAKEN; the next hand-over closes it again
// Runde J (delta review REVIEW-K1-delta-05f2a1e, 15/11-2026) - each red on its mutant, green after:
//   P8  made-before-is-no-answer         no module: the Stop that asks hands over an instruction made BEFORE the question - the
//                                        question is still unanswered and the next turn carries it
//   P9b made-before-is-no-answer (chain) a live module takes the depends_on step made before a mid-chain question - still carried
//   I4  failed-is-dated-when-it-failed   a delivery that fails through release has failed_at: a subscription made in between rings
// Runde K (delta review REVIEW-K1-delta-70674b0, 15/11-2026) - each red on its mutant, green after:
//   J1  answer-to-an-older-item          ChatGPT answers #7 after the chat asked #8: #8 is still unanswered and carried
// Runde L (measured 15/11: 694 of 746 live deliveries in 7 days were FREE) - each red on its mutant, green after:
//   L   free-answer-counts               the 93 % path (as e44f451): a free answer made after the question and reached answers it
//   L   free-order-counts                round K's free test inverted: an unrelated free order counts too - the accepted risk
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, realpathSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, userInfo } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'mcp-server', 'remote');
const REAL_HOME = userInfo().homedir;
const REAL_STATE = join(REAL_HOME, '.local', 'state', 'computer-mcp');
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'cmcp-koe791-')));
const D = { home: join(TMP, 'home'), remote: join(TMP, 'remote'), state: join(TMP, 'state'), projects: join(TMP, 'projects'), codex: join(TMP, 'codex') };
for (const d of Object.values(D)) mkdirSync(d, { recursive: true });
let GWKILL = () => {};                                          // C round 3: ends the stand-in gateway identity (below)
const done = (code) => { GWKILL(); if (process.env.KEEP_KOE_TMP !== '1') rmSync(TMP, { recursive: true, force: true }); process.exit(code); };
const abort = (why) => { console.log(`PRE-FLIGHT ABORT: ${why} - nothing was run`); done(2); };

// ---------- pre-flight: ABORT before the queue is opened if the real state folder could be used ----------
const under = (p, root) => p === root || String(p).startsWith(root + '/');
for (const [k, p] of Object.entries(D)) if (under(p, REAL_HOME) || under(p, REAL_STATE)) abort(`${k} ${p} lies in the real home`);
for (const k of Object.keys(process.env)) if (/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_)/.test(k)) delete process.env[k];
// D5/D2: bridge_take reads a chat's conversation - only from the test's own (empty) folders, never the real ~/.claude/projects
// #1199 D1: this test reads the Danish texts (H2: «… og 13 flere ubesvarede»; English is the default)
Object.assign(process.env, { CMCP_LANGUAGE: 'da', CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_REMOTE_TEST: '1', CMCP_STATUS_IKON: '0', CMCP_CLAUDE_PROJECTS: D.projects, CMCP_CODEX_SESSIONS: D.codex });
const { DIR } = await import(join(SRC, 'state.js'));
if (realpathSync(DIR) !== D.remote) abort(`state.js resolved the queue folder to ${DIR}, not the test folder`);
const { Bridge, urgentOf, carriedOf } = await import(join(SRC, 'bridge.js'));
const { RemoteTools } = await import(join(SRC, 'tools.js'));
const b = new Bridge(D.remote);
const dbFile = b.db.prepare('PRAGMA database_list').get().file;
if (!under(realpathSync(dbFile), TMP) || under(realpathSync(dbFile), REAL_STATE)) { b.close(); abort(`the queue opened ${dbFile}`); }
console.log(`pre-flight ok: the queue is ${dbFile}`);
// C round 3 (K1 queue line ported into C): in C a hand-over needs Computer MCP Remote to be UP - C's STOP promise refuses every claim
// while it is closed, and this K1 test runs no gateway. So the test's queues get a stand-in gateway identity, checked exactly as C
// checks a real one (pids alive, /healthz answering the same pid, runId and panel). The responder is its OWN process: C checks
// /healthz with a synchronous curl, also from this very process - an in-process server could never answer. Loopback 47397 only.
const RUN = `koe791-${Date.now()}`, GWPORT = 47397;
const GWP = spawn(process.execPath, ['-e', `require('http').createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ ok: true, pid: process.pid, runId: ${JSON.stringify(RUN)}, panelPid: ${process.pid}, remoteEnabled: true })); }).listen(${GWPORT}, '127.0.0.1');`], { stdio: 'ignore' });
GWKILL = () => { try { GWP.kill('SIGKILL'); } catch { /* gone */ } };
{ const end = Date.now() + 10_000; let up = false; while (!up && Date.now() < end) { try { up = (await (await fetch(`http://127.0.0.1:${GWPORT}/healthz`)).json()).pid === GWP.pid; } catch { await new Promise(r => setTimeout(r, 100)); } }
  if (!up) abort('the stand-in gateway identity did not answer on 47397'); }
const remoteUpIn = (dir) => writeFileSync(join(dir, 'status.json'), JSON.stringify({ pid: GWP.pid, panelPid: process.pid, runId: RUN, port: GWPORT, remoteEnabled: true, terminalUntil: Date.now() + 3600_000, stopEpochSeen: 0 }));
remoteUpIn(D.remote);

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 240) : ''}`); if (!c) fails.push(l); };
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);   // distinct millisecond stamps
// The real hook script, as Claude Code runs it: its own process, the hook JSON on stdin, the test queue only.
const HENV = {};
for (const [k, v] of Object.entries(process.env)) if (!/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_)/.test(k)) HENV[k] = v;
Object.assign(HENV, { HOME: D.home, PATH: '/usr/bin:/bin', CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_REMOTE_TEST: '1',
  CMCP_TEST_TRUST_HOOK: '1', CMCP_REMOTE_KEYCHAIN: '0', CMCP_STATUS_IKON: '0', CLAUDE_CODE_ENTRYPOINT: 'cli', CMCP_HIDDEN_RUN: '' });
const hook = (mode, input) => {
  const r = spawnSync(process.execPath, ['--no-warnings', join(SRC, 'bridge-hook.js'), mode], { input: JSON.stringify(input), env: HENV, encoding: 'utf8', timeout: 30_000 });
  if (r.status !== 0) throw new Error(`hook ${mode} exited ${r.status}: ${r.stderr}`);
  pause(3);
  return r.stdout;
};
/// The hook with its input on the command line (codex-notify), as its own process - waited for, or (hookAsync) beside the test.
const hookArgs = (args) => { const r = spawnSync(process.execPath, ['--no-warnings', join(SRC, 'bridge-hook.js'), ...args], { env: HENV, encoding: 'utf8', timeout: 60_000 }); pause(3); return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` }; };
const hookAsync = (args) => new Promise((res) => {
  const p = spawn(process.execPath, ['--no-warnings', join(SRC, 'bridge-hook.js'), ...args], { env: HENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; }); p.on('exit', (code) => res({ code, out }));
});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const newest = (sid) => b.db.prepare('SELECT * FROM items WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(sid);
const turn = (sid, text) => { hook('claude-stop', { session_id: sid, cwd: TMP, last_assistant_message: text }); return newest(sid); };
const openOf = (sid) => b.open().filter(i => i.session_id === sid);
const rows = (sid) => b.db.prepare('SELECT * FROM items WHERE session_id = ? ORDER BY id').all(sid);

const id = (n) => `${String(n).repeat(8).slice(0, 8)}-7910-4791-8791-00000000079${n}`;
const S = { A: id(1), K2: id(2), C: id(3), Q: id(4), H: id(5), B: id(6), B2: id(7) };
const CX = '019a0791-0000-7000-8000-00000000c791';
for (const [k, sid] of Object.entries(S)) b.register({ agent: 'claude', sessionId: sid, label: `koe-${k}`, cwd: TMP, waitMinutes: 0 });
b.register({ agent: 'codex', sessionId: CX, label: 'koe-codex', cwd: TMP, waitMinutes: 0 });

try {
  // ---- other chats first: B has one open item, B2 one item ChatGPT took (K7 checks they are never touched) ----
  const bOpen = turn(S.B, '**B · 🟡 venter dit valg**\nSkal jeg flytte loggen til SanDisk?');
  const b2Item = turn(S.B2, '**B2 · 🟢 færdig**\nRapporten er skrevet.');
  b.take(b2Item.id);
  const others = () => [b.item(bOpen.id), b.item(b2Item.id)].map(i => `${i.id}:${i.status}:${i.kind}:${i.close_reason ?? '-'}`).join(' ');
  const othersBefore = others();

  // ---- K1: five finished turns from ONE chat -> exactly one open item, the newest ----
  const k1 = [1, 2, 3, 4, 5].map(n => turn(S.A, `**Kø-chat · 🟢 færdig**\nTrin ${n} af 5 er gjort: ${n * 3} filer rettet.`));
  const openA = openOf(S.A);
  const k1Closed = k1.slice(0, 4).map(i => b.item(i.id));
  check('K1 one-open-item-per-chat: 5 finished turns from one chat -> exactly 1 open item, and it is the newest',
    openA.length === 1 && openA[0].id === k1[4].id, JSON.stringify(openA.map(i => i.id)));
  check('K1 ...each older item is closed «erstattet af #N», N = the item that came after it',
    k1Closed.every((i, n) => i.status === 'closed' && i.close_reason === `erstattet af #${k1[n + 1].id}`), JSON.stringify(k1Closed.map(i => [i.id, i.status, i.close_reason])));

  // ---- K2: the same status is no new item; a new fact is ----
  const filler = 'Næste skridt er at køre den mod dev-databasen og måle bagefter med de kendte værdier. '.repeat(8);
  const k2msg = (mid, where = 'dev') => `Bundlinje: migrationen er klar til at køre og venter kun på dit ja; intet andet står åbent i denne chat lige nu.\n${mid}\n${filler}\n**Migration · 🟡 venter dit valg**\n| Task | Dit valg |\n|---|---|\n| Kør migrationen på ${where} | «ja» |`;
  const k2a = turn(S.K2, k2msg('Detaljer: ' + 'tabel a, '.repeat(60)));
  const k2b = turn(S.K2, k2msg('Detaljer: ' + 'tabel b, '.repeat(60)));
  check('K2 same-status-is-no-item: a turn with the same summary and ending as the open item is NOT a new queue item - the open item stays (no churn), the turn is kept as history',
    openOf(S.K2).length === 1 && openOf(S.K2)[0].id === k2a.id && k2b.id !== k2a.id && k2b.status === 'closed' && /^trin: repeated: same status as item #/.test(k2b.close_reason || '') && /tabel b/.test(k2b.body),
    JSON.stringify({ open: openOf(S.K2).map(i => i.id), k2a: k2a.id, k2b: [k2b.id, k2b.status, k2b.close_reason] }));
  const nK2 = rows(S.K2).length;
  turn(S.K2, k2msg('Detaljer: ' + 'tabel b, '.repeat(60)));
  check('K2 ...the very same message again makes no row at all (the turn_key dedupe)', rows(S.K2).length === nK2, `${nK2} -> ${rows(S.K2).length}`);
  const k2c = turn(S.K2, k2msg('Detaljer: ' + 'tabel b, '.repeat(60), 'prod'));
  check('K2 ...a new fact in the anchor (dev -> prod) is new status: it replaces the open item',
    openOf(S.K2).length === 1 && openOf(S.K2)[0].id === k2c.id && b.item(k2a.id).close_reason === `erstattet af #${k2c.id}`, JSON.stringify(openOf(S.K2).map(i => i.id)));

  // ---- K3: an item with a pending (or approved) approval request is never replaced ----
  const ACT = 'Mock-handling #791: skriv OK i en fil i prøvens egen mappe (harmløs).';
  const c1 = turn(S.C, 'Jeg vil gerne gøre én ting.\n```cmcp-approval\n' + JSON.stringify({ action: ACT, risk: 'low', why: 'koe-test' }) + '\n```\nMå jeg?');
  const apr = b.approvalForItem(c1.id);
  const c2 = turn(S.C, '**C · 🟢 færdig**\nImens: dokumentationen er opdateret.');
  const c3 = turn(S.C, '**C · 🟢 færdig**\nImens: CHANGELOG er opdateret.');
  check('K3 approval-survives: the item with a PENDING approval request survives two newer turns - only the other older item is replaced',
    apr?.status === 'pending' && b.item(c1.id).status === 'open' && b.item(c2.id).status === 'closed' && b.item(c2.id).close_reason === `erstattet af #${c3.id}`
    && JSON.stringify(openOf(S.C).map(i => i.id)) === JSON.stringify([c1.id, c3.id]), JSON.stringify({ apr: apr?.status, open: openOf(S.C).map(i => i.id), c2: b.item(c2.id).close_reason }));
  b.decideApproval({ id: apr.id, decision: 'approve', actionSha: apr.action_sha.slice(0, 12), words: 'ja (prøve)', decidedBy: 'test' });
  const c4 = turn(S.C, '**C · 🟢 færdig**\nImens: README er opdateret.');
  check('K3 ...an APPROVED (not yet used) request keeps its item too', b.approval(apr.id).status === 'approved' && b.item(c1.id).status === 'open' && b.item(c3.id).status === 'closed' && openOf(S.C).some(i => i.id === c4.id),
    JSON.stringify({ apr: b.approval(apr.id).status, c1: b.item(c1.id).status }));
  b.db.prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, apr.id);
  const c5 = turn(S.C, '**C · 🟢 færdig**\nImens: testene er grønne.');
  check('K3 ...once the approval has expired, the item is replaced like any other (one open item again)',
    b.item(c1.id).status === 'closed' && b.item(c1.id).close_reason === `erstattet af #${c5.id}` && openOf(S.C).length === 1, JSON.stringify(openOf(S.C).map(i => i.id)));

  // ---- K4: a question to the owner is never lost when a 🟢 replaces it ----
  const q1 = turn(S.Q, '**Q · 🟡 venter dit valg**\nSkal jeg slette de gamle snapshots?');
  const q2 = turn(S.Q, '**Q · 🟢 færdig**\nLoggen er ryddet.');
  check('K4 question-not-lost: a 🟢 that replaces an UNANSWERED question carries it - kind question, and it names the question',
    q1.kind === 'question' && b.item(q1.id).close_reason === `erstattet af #${q2.id}` && q2.kind === 'question' && q2.summary.startsWith(`[spørgsmål #${q1.id} er ubesvaret]`) && /Loggen er ryddet/.test(q2.summary)
    && openOf(S.Q).length === 1, JSON.stringify({ q2: [q2.kind, q2.summary.slice(0, 80)], open: openOf(S.Q).length }));
  const q3 = turn(S.Q, '**Q · 🟢 færdig**\nBackuppen er tjekket.');
  check('K4 ...carried again by the next 🟢, it keeps the ORIGINAL question number', q3.kind === 'question' && q3.summary.startsWith(`[spørgsmål #${q1.id} er ubesvaret]`) && openOf(S.Q).length === 1, q3.summary.slice(0, 80));
  // Runde K: tied to the item it answers (here the 🟢 that carries q1); a free answer counts too since Runde L (the L checks)
  const dq = b.send({ sessionId: S.Q, itemId: q3.id, instruction: 'Nej, behold snapshots (#791-prøve).' });
  hook('claude-prompt', { session_id: S.Q, cwd: TMP, prompt: 'ejeren: fortsæt' });
  const q4 = turn(S.Q, '**Q · 🟢 færdig**\nSnapshots er beholdt.');
  check('K4 ...once an instruction reached the chat after the question, the next 🟢 is a plain report (the question was answered)',
    b.delivery(dq.id).status === 'confirmed' && q4.kind === 'done' && !q4.summary.startsWith('[spørgsmål') && b.item(q3.id).status === 'closed' && openOf(S.Q).length === 1, JSON.stringify({ d: b.delivery(dq.id).status, q4: q4.kind }));

  // ---- K5: handled = out of the queue ----
  const h1 = turn(S.H, '**H · 🟡 venter dit valg**\nSkal jeg køre migrationen på dev?');
  const taken = b.take(h1.id);
  check('K5 take() alone closes nothing: ChatGPT can read the item and then answer (it is taken, still in open())',
    taken.status === 'taken' && b.open().some(i => i.id === h1.id));
  pause(3);
  const dh = b.send({ sessionId: S.H, instruction: 'Ja, kør den på dev (#791-prøve).' });    // bridge_send with session_id, no item_id
  const ctx = hook('claude-prompt', { session_id: S.H, cwd: TMP, prompt: 'ejeren skriver' });
  check('K5 handled-leaves-the-queue: the delivery handed over to that chat closes the item ChatGPT took «håndteret: levering #N»',
    /kør den på dev/.test(ctx) && b.delivery(dh.id).status === 'handed_over' && b.item(h1.id).status === 'closed' && b.item(h1.id).close_reason === `håndteret: levering #${dh.id}` && !b.open().some(i => i.id === h1.id),
    JSON.stringify({ d: b.delivery(dh.id).status, h1: [b.item(h1.id).status, b.item(h1.id).close_reason] }));
  const dEarly = b.send({ sessionId: S.H, instruction: 'Lavet FØR ChatGPT læste det næste (#791-prøve).' });
  pause(3);
  const h2 = b.enqueue({ agent: 'claude', sessionId: S.H, body: '**H · 🟡 venter dit valg**\nSkal jeg også køre den på staging?', doorbell: true }).item;
  b.take(h2.id); b.claim(S.H, 'prompt-hook');
  check('K5 ...a delivery made BEFORE ChatGPT took the item is not its answer: the item stays taken',
    b.delivery(dEarly.id).status === 'handed_over' && b.item(h2.id).status === 'taken', JSON.stringify({ d: b.delivery(dEarly.id).status, h2: b.item(h2.id).status }));
  const x1 = b.enqueue({ agent: 'codex', sessionId: CX, body: 'Fandt to fejl i gatewayen. Skal jeg rette dem?', doorbell: true }).item;
  b.take(x1.id); pause(3);
  const dx = b.send({ sessionId: CX, instruction: 'Ja, ret dem (#791-prøve).' });
  b.confirmDelivery(dx.id);                                                                  // Codex: `codex exec resume` ran = confirmed
  check('K5 ...Codex (no hand-over step): the confirmed delivery closes the item ChatGPT took', b.item(x1.id).status === 'closed' && b.item(x1.id).close_reason === `håndteret: levering #${dx.id}`,
    JSON.stringify([b.item(x1.id).status, b.item(x1.id).close_reason]));

  // ---- K6: history is kept ----
  const all = b.db.prepare('SELECT * FROM items').all();
  const ruleClosed = all.filter(i => /^(erstattet af #|håndteret: levering #)\d+$/.test(i.close_reason || ''));
  const openNow = b.open();
  check('K6 history-kept: every item the rule closed is still in the database - closed, with when and why, its text intact; nothing was deleted',
    ruleClosed.length >= 12 && ruleClosed.every(i => i.status === 'closed' && i.closed_at > 0 && i.body.length > 0) && rows(S.A).length === 5 && rows(S.A).every((i, n) => i.body.includes(`Trin ${n + 1} af 5`))
    && !/DELETE FROM items/.test(readFileSync(join(SRC, 'bridge.js'), 'utf8')), `${ruleClosed.length} closed by the rule, A has ${rows(S.A).length} rows`);
  check('K6 ...open() (what bridge_queue lists) returns only what is left: one item per chat (H\'s and B2\'s are taken)',
    openNow.every(i => ['open', 'taken'].includes(i.status)) && !openNow.some(i => ruleClosed.some(r => r.id === i.id))
    && JSON.stringify(Object.values(S).map(s => openOf(s).length)) === JSON.stringify([1, 1, 1, 1, 1, 1, 1]), JSON.stringify(Object.fromEntries(Object.entries(S).map(([k, s]) => [k, openOf(s).map(i => i.id)]))));
  const hist = b.history(500).map(i => i.id);
  check('K6 ...and history() still lists the closed ones', ruleClosed.every(i => hist.includes(i.id)));

  // ---- K7: other chats are untouched ----
  const wrongChat = ruleClosed.filter(i => {
    const n = Number(/#(\d+)$/.exec(i.close_reason)[1]);
    const by = /^erstattet/.test(i.close_reason) ? b.item(n)?.session_id : b.delivery(n)?.session_id;
    return by !== i.session_id;
  });
  check('K7 other-chats-untouched: the rule closed items (above), each only by its OWN chat\'s newer item or delivery - and the other chats\' open and taken items are exactly as before',
    ruleClosed.length > 0 && wrongChat.length === 0 && others() === othersBefore && b.item(bOpen.id).status === 'open' && b.item(b2Item.id).status === 'taken',
    `before ${othersBefore} / after ${others()} / wrong chat ${wrongChat.map(i => i.id)}`);

  // ======== Runde D: the delta review of 06dc8ef (D1-D6) ========
  const N = { D: id(8), E: id(9), F: id('a'), G: id('b'), U: id('c'), R: id('d') };
  const CX2 = '019a0791-0000-7000-8000-00000000d791';
  for (const [k, sid] of Object.entries(N)) b.register({ agent: 'claude', sessionId: sid, label: `koe-${k}`, cwd: TMP, waitMinutes: 0 });
  b.register({ agent: 'codex', sessionId: CX2, label: 'koe-codex-2', cwd: TMP, waitMinutes: 0 });
  const tools = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => false, /* #1289 */ terminalOnFor() { return this.terminalOn(); }, terminalUntilFor() { return this.terminalUntil; }, terminalUntil: 0 }, projects: { list: () => [] }, status: { error() {}, activity() {}, s: {} }, version: 't' });

  // ---- D1: a 🟢 that carries an unanswered question still COMPLETES what the chat started on (review: «#50 blokeret for altid») ----
  {
    const sid = N.D;
    const d50 = b.send({ sessionId: sid, instruction: 'Byg rapporten (#791 D1-prøve).' });
    const d51 = b.send({ sessionId: sid, instruction: 'Send rapporten - først når den er bygget (#791 D1-prøve).', after: d50.id });
    b.claim(sid, 'mod', process.pid);                                    // the chat's mod takes #50; its prompt has not entered yet
    pause(3);
    const q = turn(sid, '**D · 🟡 venter dit valg**\nSkal jeg slette de gamle rapporter?');   // meanwhile the current turn ends with a question
    b.modDone(d50.id, process.pid);                                      // #50's prompt entered the chat
    hook('claude-prompt', { session_id: sid, cwd: TMP, prompt: 'Byg rapporten (#791 D1-prøve).' });   // its turn begins: the receipt «started»
    const startedOk = b.lifecycle(b.delivery(d50.id)).state === 'started' && b.lifecycle(b.delivery(d51.id)).state === 'queued';
    const out = hook('claude-stop', { session_id: sid, cwd: TMP, last_assistant_message: '**D · 🟢 færdig**\nRapporten er bygget.' });
    const g = newest(sid), l50 = b.lifecycle(b.delivery(d50.id));
    check('D1 carried-question-still-completes: a 🟢 that carries an unanswered question COMPLETES the instruction the chat started on (not «blocked: needs the owner»), the 🟢 its receipt',
      startedOk && g.kind === 'question' && g.summary.startsWith(`[spørgsmål #${q.id} er ubesvaret]`) && l50.state === 'completed' && l50.receipts.outcome_item === g.id && b.delivery(d50.id).blocked_kind == null,
      JSON.stringify({ startedOk, g: [g.kind, g.summary.slice(0, 60)], l50: [l50.state, l50.receipts.blocked_kind, l50.receipts.outcome_item] }));
    check('D1 ...and the instruction that waits for it (depends_on) opens and reaches the chat at that very Stop',
      /Send rapporten - først når den er bygget/.test(out) && b.delivery(d51.id).status === 'handed_over', JSON.stringify({ d51: b.delivery(d51.id).status, out: out.slice(0, 120) }));
  }

  // ---- D2: every unanswered question is carried - also when the new item is a question, and all of them ----
  {
    const sid = N.E;
    const e1 = turn(sid, '**E · 🟡 venter dit valg**\nMå jeg slette mappen X?');
    const e2 = turn(sid, '**E · 🟡 venter dit valg**\nMå jeg deploye Y til dev?');
    check('D2 every-question-is-carried: question -> question - the new question carries the unanswered first one (it is not lost from the queue)',
      b.item(e1.id).close_reason === `erstattet af #${e2.id}` && e2.kind === 'question' && e2.summary.startsWith(`[spørgsmål #${e1.id} er ubesvaret]`) && /deploye Y/.test(e2.summary) && openOf(sid).length === 1,
      JSON.stringify({ e2: e2.summary.slice(0, 90), open: openOf(sid).map(i => i.id) }));
    const e3 = turn(sid, '**E · 🟢 færdig**\nY er deployet til dev.');
    // Runde H (H2): the head names the newest first
    check('D2 ...a 🟢 after those two names BOTH, each with its own number (newest first)',
      e3.kind === 'question' && e3.summary.startsWith(`[spørgsmål #${e2.id}, #${e1.id} er ubesvarede]`) && /Y er deployet/.test(e3.summary) && openOf(sid).length === 1, e3.summary.slice(0, 100));
  }
  {
    const sid = N.F;
    // the live queue before the rule (1 649 open items): several open items from one chat, made without replacement
    const f1 = b.enqueue({ agent: 'claude', sessionId: sid, body: 'Skal jeg rydde de gamle logfiler?' }).item; pause(3);
    const f2 = b.enqueue({ agent: 'claude', sessionId: sid, body: '**F · 🟢 færdig**\nLoggen er roteret.' }).item; pause(3);
    const f3 = b.enqueue({ agent: 'claude', sessionId: sid, body: '**F · 🔴 jeg er stoppet**\nMå jeg bruge den gamle nøgle?' }).item; pause(3);
    const f4 = turn(sid, '**F · 🟢 færdig**\nNøglen er skiftet.');
    check('D2 ...two unanswered among the older items (the live queue before the rule): the 🟢 that replaces them all names BOTH, not only the last (newest first - H2)',
      [f1, f2, f3].every(i => b.item(i.id).close_reason === `erstattet af #${f4.id}`) && f4.kind === 'question' && f4.summary.startsWith(`[spørgsmål #${f3.id}, #${f1.id} er ubesvarede]`) && openOf(sid).length === 1,
      f4.summary.slice(0, 100));
    const tk = tools.bridge_take({ item_id: f4.id }).content[0].text;
    check('D2 ...and where the item is put to the person (bridge_take; bridge_next the same) each carried question is named with its own words',
      /ALSO waits for an answer to 2 earlier question/.test(tk) && tk.includes(`#${f1.id} (`) && /rydde de gamle logfiler/.test(tk) && tk.includes(`#${f3.id} (`) && /gamle nøgle/.test(tk), tk.slice(0, 300));
  }

  // ---- D3: an instruction that was made but never handed over does not answer a question ----
  {
    const sid = N.G;
    const g1 = turn(sid, '**G · 🟡 venter dit valg**\nSkal jeg køre backuppen i nat?');
    const dg = b.send({ sessionId: sid, itemId: g1.id, instruction: 'Ja, kør den i nat (#791 D3-prøve).' });   // made - but nothing hands it over (closed chat, no postbud); tied to g1 (Runde K)
    pause(3);
    // the chat's own report arrives while the instruction still waits (as with a Codex chat whose resume waits for Terminal access)
    const g2 = b.reportTurn({ agent: 'claude', sessionId: sid, body: '**G · 🟢 færdig**\nIndekset er genopbygget.' }).item;
    check('D3 pending-is-not-answered: an instruction made but never handed over does not answer the question - the next 🟢 still carries it',
      b.delivery(dg.id).status === 'pending' && g2.kind === 'question' && g2.summary.startsWith(`[spørgsmål #${g1.id} er ubesvaret]`) && openOf(sid).length === 1,
      JSON.stringify({ d: b.delivery(dg.id).status, g2: [g2.kind, g2.summary.slice(0, 70)] }));
    b.claim(sid, 'prompt-hook'); pause(3);
    const g3 = b.reportTurn({ agent: 'claude', sessionId: sid, body: '**G · 🟢 færdig**\nBackuppen er planlagt.' }).item;
    check('D3 ...guard: once it IS handed over, the question is answered - the next 🟢 is a plain report',
      b.delivery(dg.id).status === 'handed_over' && g3.kind === 'done' && !g3.summary.startsWith('[spørgsmål'), JSON.stringify([b.delivery(dg.id).status, g3.kind, g3.summary.slice(0, 60)]));
  }

  // ---- D4: «same status» never hides an urgent new fact - also in the middle of a long report ----
  {
    const sid = N.U;
    const pad = (s, n) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
    const longMsg = (mid) => `Bundlinje: alle tre services er rullet ud på dev og målt; intet står åbent ud over dit valg herunder.\n${pad('Detaljer fra målingen af dev-tjenesterne, linje for linje. ', 2400)}\n${mid}\n${pad('Flere detaljer: svartider, logs og helbredstjek, alle som forventet. ', 3200)}\n**Udrulning · 🟡 venter dit valg**\n| Task | Dit valg |\n|---|---|\n| Skub til prod | «ja» |`;
    const u1 = turn(sid, longMsg('Midten: dev-databasen svarer på 40 ms.'));
    const u2 = turn(sid, longMsg('Midten: dev-databasen svarer på 45 ms.'));
    check('D4 ...guard: the same long report with a harmless change in the middle is still no new item (same status, kept as history)',
      u1.status === 'open' && u2.status === 'closed' && /^trin: repeated: same status as item #/.test(u2.close_reason || '') && openOf(sid).length === 1, JSON.stringify([u2.status, u2.close_reason]));
    const u3 = turn(sid, longMsg('Midten: PROD ER NEDE siden for 5 minutter - prod er nede for alle kunder.'));
    check('D4 urgent-news-is-never-same-status: the same Bundlinje and anchor, but «prod er nede» in the MIDDLE (where urgentOf does not look) -> a new queue item that replaces the old one',
      !urgentOf(u3.body) && u3.status === 'open' && b.item(u1.id).close_reason === `erstattet af #${u3.id}` && openOf(sid).length === 1 && openOf(sid)[0].id === u3.id,
      JSON.stringify({ u3: [u3.status, u3.close_reason], u1: b.item(u1.id).close_reason, urgentOf: urgentOf(u3.body) }));
  }

  // ---- D5: bridge_take on a closed item says it is closed ----
  // (26/11: the tool writes «Discuss it with the owner» in English; since #1199 this looked for «… ejeren», which it never writes,
  //  so the «not offered for discussion» part could not turn red - mutant 051h holds it now)
  {
    const sid = N.R;
    const r1 = turn(sid, '**R · 🟢 færdig**\nFørste rapport.');
    const r2 = turn(sid, '**R · 🟢 færdig**\nAnden rapport.');
    const tk = tools.bridge_take({ item_id: r1.id }).content[0].text;
    check('D5 take-of-a-closed-item: bridge_take on a CLOSED item says closed, why, and which item is that chat\'s now - it neither takes it nor offers it for discussion',
      /is CLOSED/.test(tk) && tk.includes(`erstattet af #${r2.id}`) && tk.includes(`current item is #${r2.id}`) && !/Discuss it with the owner/.test(tk) && b.item(r1.id).status === 'closed' && !b.item(r1.id).taken_at,
      tk.slice(0, 200));
  }

  // ---- D6: a Codex turn in the same ONE transaction with retry as a Claude turn ----
  {
    const codex = (msg) => JSON.stringify({ type: 'agent-turn-complete', 'thread-id': CX2, cwd: TMP, 'last-assistant-message': msg });
    hookArgs(['codex-notify', codex('**Codex · 🟢 færdig**\nRettelse 1 er lavet.')]);
    const x1 = newest(CX2);
    // (a) the queue is busy LONGER than busy_timeout (5 s) while the Codex turn is written. The lock is taken 600 ms after the
    // hook started, so it meets its writes (touch, then the turn), never its first open of the queue file.
    let r2;
    const p2 = hookAsync(['codex-notify', codex('**Codex · 🟢 færdig**\nRettelse 2 er lavet.')]);
    await sleep(600);
    b.db.exec('BEGIN IMMEDIATE');
    try { await sleep(6000); b.db.exec('COMMIT'); }
    finally { try { b.db.exec('COMMIT'); } catch { /* committed already */ } }
    r2 = await p2;
    const x2 = newest(CX2);
    check('D6 codex-in-one-transaction: a Codex turn that meets a busy queue (locked past busy_timeout) is retried like a Claude turn - recorded, and it replaced the older item',
      !!x1 && r2?.code === 0 && x2.id !== x1.id && /Rettelse 2/.test(x2.body) && b.item(x1.id).close_reason === `erstattet af #${x2.id}` && openOf(CX2).length === 1,
      JSON.stringify({ x1: x1?.id, x2: [x2?.id, String(x2?.body).slice(-20)], open: openOf(CX2).map(i => i.id) }));
    // (b) closing the older item fails AFTER the new one was inserted (as a lock between the two statements would)
    b.db.exec(`CREATE TRIGGER koe_d6_fail BEFORE UPDATE OF status ON items WHEN OLD.id = ${Number(x2.id)} AND NEW.status = 'closed' BEGIN SELECT RAISE(ABORT, 'D6-test: closing the older item failed'); END`);
    try { hookArgs(['codex-notify', codex('**Codex · 🟢 færdig**\nRettelse 3 er lavet.')]); } finally { b.db.exec('DROP TRIGGER IF EXISTS koe_d6_fail'); }
    let errs = ''; try { errs = readFileSync(join(D.remote, 'hook-errors.jsonl'), 'utf8'); } catch { errs = ''; }
    check('D6 ...a failure after the insert: one transaction - no second open item, and the turn is kept in hook-errors.jsonl (not lost silently)',
      JSON.stringify(openOf(CX2).map(i => i.id)) === JSON.stringify([x2.id]) && !rows(CX2).some(i => /Rettelse 3/.test(i.body)) && /Rettelse 3/.test(errs) && errs.includes(CX2),
      JSON.stringify({ open: openOf(CX2).map(i => i.id), errs: errs.slice(0, 120) }));
  }

  // ======== Runde F: the delta review of b83a4a2 (G1, G2, G4) ========
  const fid = (n) => `0000000${n}-7912-4791-8791-00000000f79${n}`;
  const NOWHERE = join(TMP, 'no-such-transcript.jsonl');           // the dead chat's conversation does not name the delivery
  const deadPid = () => spawnSync('/usr/bin/true').pid;             // a chat process that has ended

  // ---- G1: a hand-over that is released back never reached the chat - its question is never lost ----
  {
    const sid = fid(1);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-G1', cwd: TMP, waitMinutes: 0 });
    const q90 = turn(sid, '**G1 · 🟡 venter dit valg**\nSkal jeg slette de gamle builds?');
    const d7 = b.send({ sessionId: sid, itemId: q90.id, instruction: 'Byg projektet igen (#791 G1-prøve).' });   // tied to the question it answers (Runde K)
    b.claim(sid, 'mod', deadPid()); pause(3);                        // the chat's mod takes #7 while the chat works; its prompt has not entered
    const n1 = turn(sid, '**G1 · 🟢 færdig**\nTestene er grønne.');   // the turn ends - at this moment #7 counts as handed over
    // Runde G: as the chat's mod does it (bridge-hook.js mod-poll: modBeat, then recoverMod) - the chat's NEW process runs its mod.
    // Without that beat the chat looks mod-less, and its own Stop hook hands #7 over at the end of the next turn (via stop-hook):
    // then #7 HAS reached the chat, the question is answered by the rule, and bridge_take rightly names nothing (measured on ba887bf)
    b.modBeat(sid, process.pid);
    const rel = b.recoverMod(sid, NOWHERE, process.pid);              // the chat's process ended before the prompt entered: released
    const n1a = b.item(n1.id);
    check('G1 released-is-not-reached: a hand-over the chat\'s mod took while it worked, then released back (its process ended before the prompt entered) - the chat\'s current item names the question again at once',
      rel.length === 1 && b.delivery(d7.id).status === 'pending' && b.item(q90.id).close_reason === `erstattet af #${n1.id}` && n1a.kind === 'question' && n1a.summary.startsWith(`[spørgsmål #${q90.id} er ubesvaret]`) && /Testene er grønne/.test(n1a.summary),
      JSON.stringify({ d7: b.delivery(d7.id).status, rel: rel.map(d => d.status), atTurn: n1.summary.slice(0, 50), now: [n1a.kind, n1a.summary.slice(0, 70)] }));
    const n2 = turn(sid, '**G1 · 🟢 færdig**\nDokumentationen er opdateret.');
    const d7n2 = b.delivery(d7.id);
    check('G1 ...and the next turn carries it again - the number is derived from the chat\'s own items, not moved from summary to summary (and #7 still waits: nothing reached the chat)',
      d7n2.status === 'pending' && n2.kind === 'question' && n2.summary.startsWith(`[spørgsmål #${q90.id} er ubesvaret]`) && /Dokumentationen/.test(n2.summary) && openOf(sid).length === 1,
      JSON.stringify([d7n2.status, d7n2.via, n2.kind, n2.summary.slice(0, 70), openOf(sid).map(i => i.id)]));
    const tk = tools.bridge_take({ item_id: n2.id }).content[0].text;
    check('G1 ...and bridge_take puts it to the person with its own words',
      /ALSO waits for an answer to 1 earlier question/.test(tk) && tk.includes(`#${q90.id} (`) && /gamle builds/.test(tk), tk.slice(0, 260));
    b.claim(sid, 'prompt-hook'); pause(3);                           // #7 handed over again - this time it reaches the chat
    const n3 = turn(sid, '**G1 · 🟢 færdig**\nProjektet er bygget.');
    check('G1 ...guard: once the instruction really reaches the chat, the question is answered - the next 🟢 is a plain report',
      ['handed_over', 'confirmed'].includes(b.delivery(d7.id).status) && n3.kind === 'done' && !n3.summary.startsWith('[spørgsmål') && openOf(sid).length === 1,
      JSON.stringify([b.delivery(d7.id).status, n3.kind, n3.summary.slice(0, 60)]));
  }
  {
    const sid = fid(2);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-G1b', cwd: TMP, waitMinutes: 0 });
    const q = turn(sid, '**G1b · 🔴 jeg er stoppet**\nMå jeg bruge den gamle nøgle?');
    const d = b.send({ sessionId: sid, instruction: 'Brug den nye nøgle (#791 G1b-prøve).' });
    b.db.prepare('UPDATE deliveries SET attempts = 2 WHERE id = ?').run(d.id);   // its third try
    b.claim(sid, 'mod', deadPid()); pause(3);
    const m1 = turn(sid, '**G1b · 🟢 færdig**\nLoggen er roteret.');
    b.recoverMod(sid, NOWHERE, process.pid);
    const m1a = b.item(m1.id);
    check('G1 ...the same when the release ends in FAILED (its third try - no later turn may ever come to carry it): the question is named again at once',
      b.delivery(d.id).status === 'failed' && m1a.kind === 'question' && m1a.summary.startsWith(`[spørgsmål #${q.id} er ubesvaret]`) && openOf(sid).length === 1,
      JSON.stringify({ d: b.delivery(d.id).status, m1: [m1a.kind, m1a.summary.slice(0, 70)] }));
  }

  // ---- G2: «same status» never hides an urgent fact that only the WHOLE message has (over 20 000 characters) ----
  {
    const sid = fid(3);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-G2', cwd: TMP, waitMinutes: 0 });
    const pad = (s, n) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
    const longMsg = (mid) => `Bundlinje: alle tre services er rullet ud på dev og målt; intet står åbent ud over dit valg herunder.\n${pad('Detaljer fra målingen af dev-tjenesterne, linje for linje. ', 14000)}\n${mid}\n${pad('Flere detaljer: svartider, logs og helbredstjek, alle som forventet. ', 11000)}\n**Udrulning · 🟡 venter dit valg**\n| Task | Dit valg |\n|---|---|\n| Skub til prod | «ja» |`;
    const l1 = turn(sid, longMsg('Midten: dev-databasen svarer på 40 ms.'));
    const l2 = turn(sid, longMsg('Midten: dev-databasen svarer på 45 ms.'));
    check('G2 ...guard: the same 25 000-character report with a harmless change in the middle is still no new item (same status, kept as history)',
      l1.status === 'open' && l2.status === 'closed' && /^trin: repeated: same status as item #/.test(l2.close_reason || '') && openOf(sid).length === 1, JSON.stringify([l2.status, l2.close_reason]));
    const m3 = longMsg('Midten: PROD ER NEDE siden for 5 minutter - prod er nede for alle kunder.');
    const l3 = turn(sid, m3);
    check('G2 urgent-news-in-a-long-message: over 20 000 characters the stored text drops the middle - «prod er nede» only there still rings: a new queue item that replaces the old one',
      m3.length > 20_000 && !/prod er nede/i.test(l3.body) && l3.status === 'open' && b.item(l1.id).close_reason === `erstattet af #${l3.id}` && openOf(sid).length === 1 && openOf(sid)[0].id === l3.id,
      JSON.stringify({ len: m3.length, inStored: /prod er nede/i.test(l3.body), l3: [l3.status, l3.close_reason], l1: b.item(l1.id).close_reason }));
    // Runde G (G2, measured on ba887bf): the dedupe key is the WHOLE message. Two long reports whose middles have the same
    // length have IDENTICAL stored texts - keyed on the stored text, the second (urgent) one was swallowed whole: no row, no ring
    const fit = (s) => s.padEnd(64, ' ').slice(0, 64);
    const sidB = fid(4);
    b.register({ agent: 'claude', sessionId: sidB, label: 'koe-G2b', cwd: TMP, waitMinutes: 0 });
    const a1 = turn(sidB, longMsg(fit('Midten: dev-databasen svarer på 40 ms.')));
    const a2 = turn(sidB, longMsg(fit('Midten: PROD ER NEDE - prod er nede for alle kunder.')));
    check('G2 ...an urgent middle of the SAME length (both stored texts are identical) still rings: its own row, open, and it replaces the old one',
      a1.body === a2.body && a2.id !== a1.id && a2.status === 'open' && b.item(a1.id).close_reason === `erstattet af #${a2.id}` && openOf(sidB).length === 1 && openOf(sidB)[0].id === a2.id,
      JSON.stringify({ sameStored: a1.body === a2.body, a1: a1.id, a2: [a2.id, a2.status, a2.close_reason], a1now: b.item(a1.id).close_reason }));
    // ...and «only clock times differ» (judged on the stored texts) never hides an urgent middle either
    const sidC = fid(5);
    b.register({ agent: 'claude', sessionId: sidC, label: 'koe-G2c', cwd: TMP, waitMinutes: 0 });
    const longAt = (clock, mid) => longMsg(mid).replace('Bundlinje:', `Bundlinje kl. ${clock}:`);
    const c1 = turn(sidC, longAt('16.10', fit('Midten: dev-databasen svarer på 40 ms.')));
    const c2 = turn(sidC, longAt('16.25', fit('Midten: PROD ER NEDE - prod er nede for alle kunder.')));
    check('G2 ...a new clock time in the kept start plus an urgent middle is not «only clock times differ»: it rings and replaces the old one',
      c2.id !== c1.id && c2.status === 'open' && b.item(c1.id).close_reason === `erstattet af #${c2.id}` && openOf(sidC).length === 1 && openOf(sidC)[0].id === c2.id,
      JSON.stringify({ c1: c1.id, c2: [c2.id, c2.status, c2.close_reason], c1now: b.item(c1.id).close_reason }));
  }

  // ---- G4: the approval note never cuts away the carried questions ----
  {
    const CX3 = '019a0791-0000-7000-8000-00000000f791';
    b.register({ agent: 'codex', sessionId: CX3, label: 'koe-codex-G4', cwd: TMP, waitMinutes: 0 });
    const qs = [];
    for (let n = 1; n <= 25; n++) { qs.push(b.reportTurn({ agent: 'codex', sessionId: CX3, body: `**Codex · 🟡 venter dit valg**\nMå jeg rette fejl nummer ${n} i gatewayen?`, verified: false }).item.id); pause(2); }
    const ACT4 = 'Mock-handling #791 G4: skriv OK i en fil i prøvens egen mappe (harmløs).';
    const ap = b.reportTurn({ agent: 'codex', sessionId: CX3, body: 'Jeg vil gerne gøre én ting.\n```cmcp-approval\n' + JSON.stringify({ action: ACT4, risk: 'low', why: 'koe-G4' }) + '\n```\nMå jeg?', verified: false }).item;
    // Runde H (H2): the head is capped at the 12 newest numbers + «+N», so «every one» is now «every one, by number or by the
    // count» - the note still stands AFTER the head, and none of the 25 is lost (they are derived from the chat's own items)
    check('G4 approval-note-never-cuts-the-head: a Codex chat (verified: false) asks for approval while it carries 25 unanswered questions - the note stands AFTER the head, the head names the 12 newest + «+13», and all 25 still count as unanswered',
      JSON.stringify(carriedOf(ap.summary)) === JSON.stringify(qs.slice(-12).reverse()) && / \+13 er ubesvarede\] /.test(ap.summary)
      && ap.summary.startsWith('[spørgsmål ') && ap.summary.includes('[approval request NOT registered') && !b.approvalForItem(ap.id)
      && JSON.stringify(b.unanswered(CX3, ap.id).map(q => q.id)) === JSON.stringify(qs),
      JSON.stringify({ named: carriedOf(ap.summary).length, of: qs.length, unanswered: b.unanswered(CX3, ap.id).length, s: ap.summary.slice(0, 120) }));
    pause(2);
    const nx = b.reportTurn({ agent: 'codex', sessionId: CX3, body: '**Codex · 🟢 færdig**\nFejlene er beskrevet.', verified: false }).item;
    const want = [...qs, ap.id];
    check('G4 ...and the next turn carries all 26 (the approval request asked too): the 12 newest by number, «+14» for the rest, and every one of the 26 still unanswered',
      JSON.stringify(carriedOf(nx.summary)) === JSON.stringify(want.slice(-12).reverse()) && / \+14 er ubesvarede\] /.test(nx.summary)
      && JSON.stringify(b.unanswered(CX3, nx.id).map(q => q.id)) === JSON.stringify(want) && nx.kind === 'question' && openOf(CX3).length === 1,
      JSON.stringify({ named: carriedOf(nx.summary).length, unanswered: b.unanswered(CX3, nx.id).length, want: want.length }));
  }

  // ======== Runde H: the delta review of e44f451 (H1, H2, H3, G7) ========
  const hid = (n) => `0000000${n}-7913-4791-8791-00000000h79${n}`;

  // ---- H1: the chat has NO open item left - the hand-over that closed its question was released again ----
  {
    const sid = hid(1);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-H1', cwd: TMP, waitMinutes: 0 });
    const qOld = turn(sid, '**H1 · 🔴 jeg er stoppet**\nMå jeg bruge den gamle nøgle?'); pause(3);
    const q90 = turn(sid, '**H1 · 🟡 venter dit valg**\nSkal jeg slette de gamle builds?');
    b.take(q90.id); pause(3);                                         // ChatGPT read it, then answered
    const d = b.send({ sessionId: sid, instruction: 'Byg projektet igen (#791 H1-prøve).' });
    b.claim(sid, 'mod', deadPid());                                   // handed over: the taken item leaves the queue «håndteret»
    const gone = b.item(q90.id);
    check('H1 ...the premise, measured: the hand-over closed the taken question, and the chat has NO open or taken item left',
      gone.status === 'closed' && gone.close_reason === `håndteret: levering #${d.id}` && openOf(sid).length === 0,
      JSON.stringify({ q90: [gone.status, gone.close_reason], open: openOf(sid).length }));
    for (let i = 1; i <= 3; i++) { if (i > 1) b.claim(sid, 'mod', deadPid()); b.release(d.id, 'prøve H1: prompten nåede aldrig ind'); }
    const back = b.item(q90.id), openH1 = openOf(sid);
    check('H1 released-with-no-open-item: an instruction released back three times (failed) never reached the chat - the question it had closed is OPEN again (closed_at and close_reason gone), it is the chat\'s ONE open item, and the older unanswered one is carried onto it',
      b.delivery(d.id).status === 'failed' && openH1.length === 1 && openH1[0].id === q90.id && back.status === 'open' && back.closed_at == null && back.close_reason == null
      && back.kind === 'question' && back.summary.startsWith(`[spørgsmål #${qOld.id} er ubesvaret]`) && /gamle builds/.test(back.summary),
      JSON.stringify({ d: b.delivery(d.id).status, open: openH1.map(i => i.id), q90: [back.status, back.closed_at, back.close_reason, back.summary.slice(0, 80)] }));
    const tk = tools.bridge_take({ item_id: q90.id }).content[0].text;
    check('H1 ...and it is a queue item again: bridge_take hands it to the person with its own words, and names the older question too',
      /Discuss it with the owner/.test(tk) && /gamle builds/.test(tk) && /ALSO waits for an answer to 1 earlier question/.test(tk) && tk.includes(`#${qOld.id} (`),
      tk.slice(0, 200));
  }

  // ---- H2: the head and the block have an upper limit - and no question becomes invisible ----
  {
    const sid = hid(2);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-H2', cwd: TMP, waitMinutes: 0 });
    const qs = [];
    for (let n = 1; n <= 25; n++) { qs.push(turn(sid, `**H2 · 🟡 venter dit valg**\nMå jeg rette fejl nummer ${n} i gatewayen?`).id); pause(2); }
    const rep = turn(sid, '**H2 · 🟢 færdig**\nAlle 25 fejl er beskrevet i rapporten.');
    const named = carriedOf(rep.summary), all = b.unanswered(sid, rep.id).map(q => q.id);
    check('H2 head-is-capped: 25 unanswered questions on one chat (measured on the live queue 15/11) - the head names the 12 newest, newest first, then «+13», and the summary stays bounded',
      named.length === 12 && JSON.stringify(named) === JSON.stringify(qs.slice(-12).reverse()) && / \+13 er ubesvarede\] /.test(rep.summary)
      && rep.summary.length <= 230 && /Alle 25 fejl/.test(rep.summary),
      JSON.stringify({ named: named.length, len: rep.summary.length, s: rep.summary.slice(0, 150) }));
    check('H2 ...and the cap loses nothing: all 25 still count as unanswered (derived from the chat\'s own items, not from the head), the 13 past the cap are still question items, and the chat still has ONE open item',
      all.length === 25 && JSON.stringify(all) === JSON.stringify(qs) && qs.slice(0, 13).every(n => !named.includes(n) && b.item(n).kind === 'question' && b.item(n).body.length > 0)
      && openOf(sid).length === 1, JSON.stringify({ unanswered: all.length, want: qs.length, open: openOf(sid).length }));
    const tk = tools.bridge_take({ item_id: rep.id }).content[0].text;
    const lines = (tk.match(/^#\d+ \(\d\d:\d\d\): /gm) || []).length;
    const inText = new Set((tk.match(/#\d+/g) || []).map(s => Number(s.slice(1))));
    check('H2 carriedblock-is-capped: bridge_take says the TRUE total (25), names the 12 newest with their own words - as the head does - and the other 13 by number on one line, so none is invisible',
      /ALSO waits for an answer to 25 earlier question/.test(tk) && lines === 12 && /og 13 flere ubesvarede/.test(tk)
      && qs.every(n => inText.has(n)) && tk.includes(`#${qs[24]} (`) && !tk.includes(`#${qs[0]} (`),
      JSON.stringify({ lines, total: /answer to (\d+) earlier/.exec(tk)?.[1], chars: tk.length }));
  }

  // ---- H3: a head whose question has been answered is stripped - it would otherwise stand for good ----
  {
    const sid = hid(3);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-H3', cwd: TMP, waitMinutes: 0 });
    const q = turn(sid, '**H3 · 🟡 venter dit valg**\nSkal jeg slette de gamle snapshots?'); pause(3);
    const n1 = turn(sid, '**H3 · 🟢 færdig**\nLoggen er ryddet.');
    check('H3 ...the premise: the 🟢 carries the unanswered question', n1.summary.startsWith(`[spørgsmål #${q.id} er ubesvaret]`), n1.summary.slice(0, 80));
    const d1 = b.send({ sessionId: sid, itemId: n1.id, instruction: 'Nej, behold snapshots (#791 H3-prøve).' });   // tied to the 🟢 that carries q (Runde K)
    b.claim(sid, 'prompt-hook'); pause(3);                             // it REACHES the chat: the question is answered
    const d2 = b.send({ sessionId: sid, instruction: 'Og rotér loggen igen (#791 H3-prøve).' });
    b.claim(sid, 'mod', deadPid());
    b.release(d2.id, 'prøve H3: prompten nåede aldrig ind');           // the next carry on that same item (recarry)
    const after = b.item(n1.id);
    check('H3 stale-head-is-stripped: once an instruction has REACHED the chat, the next carry on that item takes the head away - the summary bridge_queue, the panel and the event read no longer says a question waits, and the item\'s own line is back',
      b.delivery(d1.id).status === 'handed_over' && !after.summary.startsWith('[spørgsmål') && carriedOf(after.summary).length === 0
      && /Loggen er ryddet/.test(after.summary) && tools.carriedBlock(after) === '' && b.item(n1.id).status === 'open',
      JSON.stringify({ d1: b.delivery(d1.id).status, before: n1.summary.slice(0, 60), after: after.summary.slice(0, 80) }));
  }

  // ---- G7 (review H7 row): carry clips the item's OWN text, from its body - never a summary it clipped before ----
  {
    const sid = hid(4);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-G7', cwd: TMP, waitMinutes: 0 });
    const MARK = 'MIDTMARKOER';
    const ACT7 = 'Mock-handling #791 G7: skriv OK i en fil i prøvens egen mappe (harmløs).';
    // the marker stands at character 70 of the item's own line: inside what a SHORT head leaves room for, outside what a
    // 12-number head leaves (both measured by the two checks below, so a drift shows up as a red premise, not a silent pass)
    const PRE = 'Jeg vil gerne gøre én ting, og her står begrundelsen '.padEnd(70, '-');
    const body7 = (n) => `${PRE}${MARK} ${'den samme handling, spurgt igen og igen, må ikke slide resuméet ned. '.repeat(4)}\n\`\`\`cmcp-approval\n${JSON.stringify({ action: ACT7, risk: 'low', why: `koe-G7 ${n}` })}\n\`\`\`\nMå jeg?`;
    const P = b.reportTurn({ agent: 'claude', sessionId: sid, body: body7(0) }).item;
    const own0 = P.summary, bare = (s) => String(s).replace(/^\[spørgsmål [^\]]*\] /, '');
    // 12 questions pile up while the approval request waits (its item is never replaced - K3), then the SAME action is asked
    // again: requestApproval dedupes to the first item, and carry runs on it - with a long head, so there is less room
    const qs7 = [];
    for (let n = 1; n <= 12; n++) { qs7.push(turn(sid, `**G7 · 🟡 venter dit valg**\nMå jeg rette fejl nummer ${n}?`).id); pause(2); }
    b.reportTurn({ agent: 'claude', sessionId: sid, body: body7(1) });
    const tail12 = bare(b.item(P.id).summary);
    check('G7 ...the premise: 12 carried numbers leave less room, so the middle of the item\'s own line is cut away - and what is kept is still its true start and its true end (D12)',
      own0.length === 220 && own0.includes(MARK) && !tail12.includes(MARK) && tail12.length < own0.length
      && own0.startsWith(tail12.split('…')[0]) && own0.endsWith(tail12.split('…').pop()) && carriedOf(b.item(P.id).summary).length === 12,
      JSON.stringify({ own0: own0.length, markAt: own0.indexOf(MARK), tail12: tail12.length, mark: tail12.includes(MARK) }));
    const dAns = b.send({ sessionId: sid, itemId: qs7[qs7.length - 1], instruction: 'Svar på dem alle: ja (#791 G7-prøve).' });   // tied to the newest of the 12 (Runde K)
    b.claim(sid, 'prompt-hook'); pause(3);                             // reaches the chat: the 12 are answered
    turn(sid, '**G7 · 🟡 venter dit valg**\nMå jeg rette den sidste fejl?'); pause(2);
    b.reportTurn({ agent: 'claude', sessionId: sid, body: body7(2) }); // the same approval again: carry on the same item, ONE number
    const s1 = b.item(P.id).summary, tailFinal = bare(s1);
    for (let i = 0; i < 5; i++) b.carry(P.id);
    check('G7 no-erosion: carry clips the item\'s own text from its BODY, never a summary an earlier carry clipped - when the head is short again the middle is back (a clipped clip could never give it back), five carries in a row change nothing, and the waiting approval is untouched',
      ['handed_over', 'confirmed'].includes(b.delivery(dAns.id).status) && tailFinal.includes(MARK) && tailFinal.length > tail12.length
      && carriedOf(s1).length === 1 && b.item(P.id).summary === s1 && b.approvalForItem(P.id)?.status === 'pending' && b.item(P.id).status === 'open',
      JSON.stringify({ d: b.delivery(dAns.id).status, tail12: tail12.length, tailFinal: tailFinal.length, mark: tailFinal.includes(MARK),
        named: carriedOf(s1).length, after5: b.item(P.id).summary === s1, apr: b.approvalForItem(P.id)?.status, p: b.item(P.id).status }));
  }

  // ======== Runde I: the delta review of ae45bb1 (R1, R2, R3; R4 left - see the report) ========
  const iid = (n) => `0000000${n}-7914-4791-8791-00000000i79${n}`;

  // ---- R1: a turn another process commits while the hand-over is released never gives the chat a SECOND open item ----
  {
    const sid = iid(1);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-R1', cwd: TMP, waitMinutes: 0 });
    const q = turn(sid, '**R1 · 🟡 venter dit valg**\nSkal jeg slette de gamle builds?');
    b.take(q.id); pause(3);
    const d = b.send({ sessionId: sid, instruction: 'Ja, slet dem (#791 R1-prøve).' });
    // the chat's own Stop hook is another process on the same queue file: a second connection
    const other = new Bridge(D.remote);
    let fired = 0, y = null;
    const realDelivery = b.delivery.bind(b);
    // the seam: release has written «failed» and is about to give the question back - right then the chat's turn is committed
    b.delivery = (id) => { const r = realDelivery(id); if (!fired && r?.id === d.id && r.status === 'failed') { fired++; y = other.reportTurn({ agent: 'claude', sessionId: sid, body: '**R1 · 🟢 færdig**\nTestene er grønne.' }).item; } return r; };
    try { for (let i = 1; i <= 3; i++) { b.claim(sid, 'mod', deadPid()); b.release(d.id, 'prøve R1: prompten nåede aldrig ind'); } }
    finally { delete b.delivery; other.close(); }
    const openR1 = openOf(sid);
    check('R1 one-open-item-under-concurrency: the chat\'s turn committed from ANOTHER connection between «failed» and the give-back - still exactly one open item (the new turn), and it carries the question; the question is not opened a second time',
      fired === 1 && !!y && b.delivery(d.id).status === 'failed' && openR1.length === 1 && openR1[0].id === y.id && b.item(q.id).status === 'closed'
      && b.item(q.id).close_reason === `håndteret: levering #${d.id}` && JSON.stringify(carriedOf(b.item(y.id).summary)) === JSON.stringify([q.id]),
      JSON.stringify({ fired, d: b.delivery(d.id).status, open: openR1.map(i => i.id), y: y?.id, q: [b.item(q.id).status, b.item(q.id).close_reason], head: carriedOf(b.item(y?.id)?.summary) }));
  }

  // ---- R2: the item the delivery closed was a 🟢 that carried the question - it is the one given back, and bridge_next names it ----
  {
    // its own queue file, under the test's TMP: bridge_next presents the first item of the WHOLE queue, and the main test queue
    // holds urgent items (D4, G2) that always come first
    const RD = join(TMP, 'remote-r2'); mkdirSync(RD, { recursive: true }); remoteUpIn(RD);   // C: Remote up for this queue too
    const bq = new Bridge(RD);
    const own = under(realpathSync(bq.db.prepare('PRAGMA database_list').get().file), TMP);
    const sid = iid(2), t0 = Date.now();
    bq.register({ agent: 'claude', sessionId: sid, label: 'koe-R2', cwd: TMP, waitMinutes: 0 });
    const q1 = bq.reportTurn({ agent: 'claude', sessionId: sid, body: '**R2 · 🟡 venter dit valg**\nMå jeg slette mappen X?' }).item; pause(3);
    const g2 = bq.reportTurn({ agent: 'claude', sessionId: sid, body: '**R2 · 🟢 færdig**\nRapporten er skrevet.' }).item;   // carries q1
    bq.take(g2.id); pause(3);
    const d = bq.send({ sessionId: sid, instruction: 'Ja, slet mappen X (#791 R2-prøve).' });
    for (let i = 1; i <= 3; i++) { bq.claim(sid, 'mod', deadPid()); bq.release(d.id, 'prøve R2: prompten nåede aldrig ind'); }
    const back = bq.item(g2.id);
    const toolsR = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => false, /* #1289 */ terminalOnFor() { return this.terminalOn(); }, terminalUntilFor() { return this.terminalUntil; }, terminalUntil: 0 }, projects: { list: () => [] }, status: { error() {}, activity() {}, s: {} }, version: 't' });
    toolsR._bridge = bq;
    const nx = toolsR.bridge_next({}).content[0].text;
    // the doorbell, through the real events sender: a subscription made before the failure, its cursor already past g2 (g2's own
    // event went out when it first rang), and a stub webhook that records what is sent
    const { EventsHub } = await import(join(SRC, 'events.js'));
    const { randomBytes } = await import('node:crypto');
    const sent = [];
    const hub = new EventsHub({ enabled: true,
      store: { load: () => ({ subs: { sub_r2: { id: 'sub_r2', clientId: 'c_r2', kind: 'question', url: 'https://hooks.chatgpt.com/r2', secret: 'whsec_' + randomBytes(32).toString('base64'), cursor: g2.id, createdAt: t0, refreshBefore: Date.now() + 3600_000, blockersSent: [] } } }), save() {} },
      items: (a, n) => bq.itemsAfter(a, n), maxItemId: () => bq.maxItemId(), waiting: () => bq.queueOrder().length, blockers: (s, x) => bq.blockersSince(s, x),
      fetchImpl: async (url, o) => { sent.push(JSON.parse(o.body)); return { status: 200 }; } });
    await hub.pump();
    check('R2 the-item-it-closed-comes-back: the delivery closed a 🟢 that carried the question, and failed - THAT item is open again (the chat\'s newest, so it waits in the queue) and it names the question',
      own && bq.delivery(d.id).status === 'failed' && back.status === 'open' && back.close_reason == null && JSON.stringify(carriedOf(back.summary)) === JSON.stringify([q1.id])
      && bq.item(q1.id).status === 'closed' && bq.open().filter(i => i.session_id === sid).length === 1,
      JSON.stringify({ own, d: bq.delivery(d.id).status, g2: [back.status, back.close_reason, back.summary.slice(0, 60)], q1: bq.item(q1.id).status }));
    check('R2 ...bridge_next puts it to the person (not «The queue is empty.») with the question it carries, and the events sender rings: the failed delivery\'s blocker event goes out',
      new RegExp(`^Next: item #${g2.id} from koe-R2`).test(nx) && /ALSO waits for an answer to 1 earlier question/.test(nx) && nx.includes(`#${q1.id} (`)
      && sent.some(e => e.eventId === `blocker-delivery-${d.id}` && e.data?.kind === 'blocker' && e.data?.deliveryId === d.id),
      JSON.stringify({ next: nx.slice(0, 120), events: sent.map(e => e.eventId) }));
    bq.close();
  }

  // ---- R3: a transient release gives the question back as TAKEN - the next hand-over that reaches the chat closes it again ----
  {
    const sid = iid(3);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-R3', cwd: TMP, waitMinutes: 0 });
    const q = turn(sid, '**R3 · 🟡 venter dit valg**\nSkal jeg køre migrationen på staging?');
    b.take(q.id); pause(3);
    const d = b.send({ sessionId: sid, instruction: 'Ja, kør den på staging (#791 R3-prøve).' });
    b.claim(sid, 'mod', deadPid());
    b.release(d.id, 'prøve R3: prompten nåede ikke ind denne gang');       // its first try: back to pending
    const mid = b.item(q.id);
    check('R3 ...while the answer waits (pending), the question is back in the state the hand-over took it from - TAKEN: ChatGPT has it and has answered; it is not offered as a new question',
      b.delivery(d.id).status === 'pending' && mid.status === 'taken' && mid.close_reason == null && !b.queueOrder().some(i => i.id === q.id) && openOf(sid).length === 1,
      JSON.stringify({ d: b.delivery(d.id).status, q: [mid.status, mid.close_reason], inLine: b.queueOrder().some(i => i.id === q.id) }));
    hook('claude-prompt', { session_id: sid, cwd: TMP, prompt: 'ejeren: fortsæt' });   // the next attempt reaches the chat
    const after = b.item(q.id);
    check('R3 handled-again: the answer then reaches the chat - the question is closed «håndteret: levering #N» again, 0 open items from it, so it is never answered twice',
      ['handed_over', 'confirmed'].includes(b.delivery(d.id).status) && after.status === 'closed' && after.close_reason === `håndteret: levering #${d.id}` && openOf(sid).length === 0,
      JSON.stringify({ d: b.delivery(d.id).status, q: [after.status, after.close_reason], open: openOf(sid).map(i => i.id) }));
  }

  // ======== Runde J: the delta review of 05f2a1e (R4 - the rule: only an instruction MADE after a question answers it; I4) ========
  const jid = (n) => `0000000${n}-7916-4791-8791-00000000j79${n}`;

  // ---- P8: no module. The owner's instruction waits while the chat works; that turn ends with a question, and the SAME Stop hook
  // hands the instruction over (bridge-hook.js claude-stop: report first, then hand over) ----
  {
    const sid = jid(1);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-P8', cwd: TMP, waitMinutes: 0 });
    const d = b.send({ sessionId: sid, instruction: 'Byg rapporterne (#791 P8-prøve).' }); pause(3);
    const q = turn(sid, '**P8 · 🟡 venter dit valg**\nSkal jeg slette de gamle rapporter?');
    const dq = b.delivery(d.id);
    check('P8 ...the premise, measured with the real hook: the instruction was MADE before the question and handed over by the very Stop that asked it',
      dq.status === 'handed_over' && dq.via === 'stop-hook' && dq.created_at < q.created_at && dq.delivered_at >= q.created_at && q.status === 'open' && q.kind === 'question',
      JSON.stringify({ d: [dq.status, dq.via, dq.created_at - q.created_at, dq.delivered_at - q.created_at], q: [q.status, q.kind] }));
    const n3 = turn(sid, '**P8 · 🟢 færdig**\nRapporterne er bygget.');
    const tk = tools.carriedBlock(b.item(n3.id));
    check('P8 made-before-is-no-answer: an instruction written BEFORE the question is not its answer - the next turn carries it (head, unanswered(), bridge_take), it is not lost',
      b.item(q.id).close_reason === `erstattet af #${n3.id}` && JSON.stringify(carriedOf(n3.summary)) === JSON.stringify([q.id])
      && JSON.stringify(b.unanswered(sid, n3.id).map(x => x.id)) === JSON.stringify([q.id]) && tk.includes(`#${q.id} (`) && /gamle rapporter/.test(tk) && openOf(sid).length === 1,
      JSON.stringify({ q: b.item(q.id).close_reason, head: carriedOf(n3.summary), unanswered: b.unanswered(sid, n3.id).map(x => x.id) }));
  }

  // ---- P9b: a depends_on chain with a LIVE module (D1's chain, but the module takes step 2): a question asked mid-chain ----
  {
    const sid = jid(2);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-P9b', cwd: TMP, waitMinutes: 0 });
    b.modBeat(sid, process.pid);                                          // the chat's module is alive: the hooks hand nothing over
    const dA = b.send({ sessionId: sid, instruction: 'Trin 1: byg rapporten (#791 P9b-prøve).' });
    const dB = b.send({ sessionId: sid, instruction: 'Trin 2: send rapporten - først når den er bygget (#791 P9b-prøve).', after: dA.id });
    b.claim(sid, 'mod', process.pid); pause(3);                           // the module takes step 1; its prompt has not entered yet
    const q = turn(sid, '**P9b · 🟡 venter dit valg**\nSkal jeg også rydde cachen?');   // meanwhile the current turn ends with a question
    b.modDone(dA.id, process.pid);
    hook('claude-prompt', { session_id: sid, cwd: TMP, prompt: 'Trin 1: byg rapporten (#791 P9b-prøve).' });
    const g = turn(sid, '**P9b · 🟢 færdig**\nTrin 1 er gjort.');           // carries q, completes step 1: step 2's gate opens
    b.modBeat(sid, process.pid);
    const tookB = b.claim(sid, 'mod', process.pid);                       // the module takes step 2 - made BEFORE the question
    const now1 = b.unanswered(sid, g.id).map(x => x.id), tk = tools.carriedBlock(b.item(g.id));
    check('P9b ...the premise: step 1 completed by the 🟢 that carries the question, and the module took step 2 - which was made before the question',
      b.lifecycle(b.delivery(dA.id)).state === 'completed' && tookB?.id === dB.id && b.delivery(dB.id).status === 'handed_over' && dB.created_at < q.created_at && g.summary.startsWith(`[spørgsmål #${q.id} er ubesvaret]`),
      JSON.stringify({ dA: b.lifecycle(b.delivery(dA.id)).state, tookB: tookB?.id, dB: b.delivery(dB.id).status, made: dB.created_at - q.created_at, g: g.summary.slice(0, 50) }));
    const n3 = turn(sid, '**P9b · 🟢 færdig**\nTrin 2 er gjort.');
    check('P9b made-before-is-no-answer (chain): step 2 reaching the chat does not answer the mid-chain question - bridge_take still names it at once, and the next turn carries it',
      JSON.stringify(now1) === JSON.stringify([q.id]) && tk.includes(`#${q.id} (`) && /rydde cachen/.test(tk)
      && b.item(g.id).close_reason === `erstattet af #${n3.id}` && JSON.stringify(carriedOf(n3.summary)) === JSON.stringify([q.id]) && openOf(sid).length === 1,
      JSON.stringify({ now: now1, head: carriedOf(n3.summary), g: b.item(g.id).close_reason }));
  }

  // ---- I4: a delivery that fails through release is dated by when it FAILED - a subscription made in between gets its doorbell ----
  {
    const sid = jid(3);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-I4', cwd: TMP, waitMinutes: 0 });
    const q = turn(sid, '**I4 · 🟡 venter dit valg**\nSkal jeg genstarte tjenesten?');
    b.take(q.id); pause(3);
    const d = b.send({ sessionId: sid, instruction: 'Ja, genstart den (#791 I4-prøve).' });
    pause(5); const since = Date.now(); pause(5);                          // a subscription made AFTER the delivery was made
    for (let i = 1; i <= 3; i++) { b.claim(sid, 'mod', deadPid()); b.release(d.id, 'prøve I4: prompten nåede aldrig ind'); }
    const row = b.delivery(d.id);
    check('I4 failed-is-dated-when-it-failed: a delivery that fails through release (its third try) has failed_at - so the events sender\'s blocker query finds it for a subscription made after the delivery but before it failed',
      row.status === 'failed' && row.failed_at >= since && row.created_at < since && b.blockersSince(since, []).some(x => x.id === d.id),
      JSON.stringify({ status: row.status, failed_at: row.failed_at ? row.failed_at - since : null, created: row.created_at - since, found: b.blockersSince(since, []).map(x => x.id) }));
  }

  // ======== Runde K: the delta review of 70674b0 (J1 - an answer counts only for its own item and the older ones) ========
  const kid = (n) => `0000000${n}-7917-4791-8791-00000000k79${n}`;

  // ---- J1 (the review's P12): ChatGPT answers an OLDER item #7 after the chat has asked a new question #8 ----
  {
    const sid = kid(1);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-J1', cwd: TMP, waitMinutes: 0 });
    const q7 = turn(sid, '**J1 · 🟡 venter dit valg**\nSkal jeg rotere nøglen?');
    tools.bridge_take({ item_id: q7.id }); pause(3);                      // ChatGPT took #7 and discusses it with the owner
    const q8 = turn(sid, '**J1 · 🟡 venter dit valg**\nMå jeg slette den gamle backup?'); pause(3);   // meanwhile: a NEW question
    const d = b.send({ sessionId: sid, itemId: q7.id, instruction: 'Ja, rotér nøglen (#791 J1-prøve).' });   // the answer to #7, made AFTER #8
    hook('claude-prompt', { session_id: sid, cwd: TMP, prompt: 'the owner: svar' });   // it reaches the chat
    check('J1 ...the premise: #7 was replaced by the new question #8, and the answer to #7 (item_id 7) was made after #8 and reached the chat',
      b.item(q7.id).close_reason === `erstattet af #${q8.id}` && b.delivery(d.id).item_id === q7.id && d.created_at > q8.created_at && b.delivery(d.id).status === 'handed_over',
      JSON.stringify({ q7: b.item(q7.id).close_reason, item: b.delivery(d.id).item_id, made: d.created_at - q8.created_at, d: b.delivery(d.id).status }));
    const n9 = turn(sid, '**J1 · 🟢 færdig**\nNøglen er roteret.');
    check('J1 answer-to-an-older-item: the answer to #7 does not answer the NEWER question #8 - the next turn carries #8 (and only #8: #7 was answered)',
      b.item(q8.id).close_reason === `erstattet af #${n9.id}` && JSON.stringify(carriedOf(n9.summary)) === JSON.stringify([q8.id])
      && JSON.stringify(b.unanswered(sid, n9.id).map(x => x.id)) === JSON.stringify([q8.id]) && openOf(sid).length === 1,
      JSON.stringify({ q8: b.item(q8.id).close_reason, head: carriedOf(n9.summary), unanswered: b.unanswered(sid, n9.id).map(x => x.id) }));
  }

  // ======== Runde L (measured on the live queue 15/11, read only, 7 days: 694 of 746 deliveries - 93 % - were FREE) ========
  // ---- the 93 % path, as e44f451 tested it: ChatGPT answers the carried question with bridge_send(session_id) only ----
  {
    const sid = kid(2);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-L-svar', cwd: TMP, waitMinutes: 0 });
    const q = turn(sid, '**L · 🟡 venter dit valg**\nSkal jeg slette de gamle snapshots?'); pause(3);
    const n = turn(sid, '**L · 🟢 færdig**\nLoggen er roteret.');                       // carries q
    const d = b.send({ sessionId: sid, instruction: 'Nej, behold snapshots (#791 L-prøve).' });   // session_id only - no item_id
    hook('claude-prompt', { session_id: sid, cwd: TMP, prompt: 'the owner: svar' });            // it reaches the chat
    const n2 = turn(sid, '**L · 🟢 færdig**\nSnapshots er beholdt.');
    check('L free-answer-counts (the 93 % path): a FREE answer (bridge_send with session_id only), made after the question and reached, answers it - the next turn is a plain report',
      JSON.stringify(carriedOf(n.summary)) === JSON.stringify([q.id]) && b.delivery(d.id).item_id == null && ['handed_over', 'confirmed'].includes(b.delivery(d.id).status)
      && n2.kind === 'done' && !n2.summary.startsWith('[spørgsmål') && b.unanswered(sid, n2.id).length === 0,
      JSON.stringify({ premise: carriedOf(n.summary), item: b.delivery(d.id).item_id, d: b.delivery(d.id).status, n2: [n2.kind, n2.summary.slice(0, 50)] }));
  }
  // ---- round K's free-instruction test, inverted: an UNRELATED free order made after the question also counts as its answer.
  // This is the accepted residual risk, measured (not hidden): the chat's one open item, carrying the question, is what ChatGPT
  // reads before it sends ----
  {
    const sid = kid(3);
    b.register({ agent: 'claude', sessionId: sid, label: 'koe-L-fri', cwd: TMP, waitMinutes: 0 });
    const q = turn(sid, '**L · 🟡 venter dit valg**\nSkal jeg slette de gamle rapporter?'); pause(3);
    const d = b.send({ sessionId: sid, instruction: 'Opdatér også README (#791 L-prøve).' });   // bridge_send with session_id only
    hook('claude-prompt', { session_id: sid, cwd: TMP, prompt: 'ejeren: gør det' });
    const n = turn(sid, '**L · 🟢 færdig**\nREADME er opdateret.');
    check('L free-order-counts (the accepted residual risk): a free instruction made after the question and reached counts as its answer, also an unrelated one - the next turn does not carry it',
      b.delivery(d.id).item_id == null && ['handed_over', 'confirmed'].includes(b.delivery(d.id).status) && carriedOf(n.summary).length === 0 && n.kind === 'done'
      && b.item(q.id).close_reason === `erstattet af #${n.id}`,
      JSON.stringify({ item: b.delivery(d.id).item_id, d: b.delivery(d.id).status, head: carriedOf(n.summary), q: b.item(q.id).close_reason }));
  }

  // ======== C round 4 (REVIEW-C-K1-6e45f30 S1): an emergency STOP fails a hand-over without release() - the item it closed comes back ========
  // Its own queue file under the test's TMP: a STOP raises that queue's epoch, and the main queue's checks above must never see it.
  {
    const RS = join(TMP, 'remote-s1'); mkdirSync(RS, { recursive: true }); remoteUpIn(RS);   // C: Remote up for this queue too
    const bq = new Bridge(RS);
    const { revoke, withRevocationLock } = await import(join(SRC, 'revocation.js'));
    const own = under(realpathSync(bq.db.prepare('PRAGMA database_list').get().file), TMP);
    const sOf = (n) => `0000000${n}-7918-4791-8791-00000000s79${n}`;
    const openIn = (s) => bq.open().filter(i => i.session_id === s);
    // ---- (a) the review's probe, through the Bridge's own STOP (observeStop): question taken -> ChatGPT answers with an approved
    // instruction -> the hand-over (not started) closes the question -> emergency STOP ----
    const sa = sOf(1);
    bq.register({ agent: 'claude', sessionId: sa, label: 'koe-S1', cwd: TMP, waitMinutes: 0 });
    const q = bq.reportTurn({ agent: 'claude', sessionId: sa, body: '**S1 · 🟡 venter dit valg**\nMå jeg slette de gamle logfiler?' }).item;
    bq.take(q.id); pause(3);
    const a = bq.requestApproval({ sessionId: sa, action: 'Slet de gamle logfiler (#791 S1-prøve).' });
    bq.decideApproval({ id: a.id, decision: 'approve', actionSha: a.action_sha, words: 'ja (prøve)', decidedBy: 'test' });
    const d = bq.send({ sessionId: sa, instruction: a.action, approvalId: a.id });
    const took = bq.claim(sa, 'mod', process.pid);
    const mid = bq.item(q.id), aMid = bq.approval(a.id).status;
    bq.observeStop(1);
    const back = bq.item(q.id), dd = bq.delivery(d.id);
    const toolsS = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => false, /* #1289 */ terminalOnFor() { return this.terminalOn(); }, terminalUntilFor() { return this.terminalUntil; }, terminalUntil: 0 }, projects: { list: () => [] }, status: { error() {}, activity() {}, s: {} }, version: 't' });
    toolsS._bridge = bq;
    const nx = toolsS.bridge_next({}).content[0].text;
    check('S1 ...the premise: the approved hand-over (not started) closed the question «håndteret: levering #N» and used the yes',
      own && took?.id === d.id && mid.status === 'closed' && mid.close_reason === `håndteret: levering #${d.id}` && aMid === 'used' && took.started_at == null,
      JSON.stringify({ own, took: took?.id, q: [mid.status, mid.close_reason], a: aMid }));
    check('S1 stop-gives-back: the emergency STOP fails the hand-over, and the question it had closed is open again - the chat\'s one open item, and bridge_next puts it to the person',
      dd.status === 'failed' && /Emergency STOP/.test(String(dd.error)) && back.status === 'open' && back.close_reason == null && back.closed_at == null
      && openIn(sa).length === 1 && openIn(sa)[0].id === q.id && new RegExp(`^Next: item #${q.id} from koe-S1`).test(nx),
      JSON.stringify({ d: [dd.status, String(dd.error).slice(0, 40)], q: [back.status, back.close_reason], open: openIn(sa).map(i => i.id), next: nx.slice(0, 80) }));
    check('S1 ...C\'s STOP is not weakened: the delivery stays failed, its yes stays expired, no yes is pending or approved, and nothing can be claimed for the chat',
      bq.claim(sa, 'mod', process.pid) === null && bq.delivery(d.id).status === 'failed' && bq.approval(a.id).status === 'expired'
      && bq.db.prepare("SELECT COUNT(*) AS n FROM approvals WHERE status IN ('pending', 'approved')").get().n === 0 && bq.pendingFor(sa) == null,
      JSON.stringify({ d: bq.delivery(d.id).status, a: bq.approval(a.id).status, pending: bq.pendingFor(sa)?.id ?? null }));
    // ---- (b) the cli.js stop path (writeStopUnsigned / recordStop: revoke under withRevocationLock), when the chat has meanwhile
    // reported a new turn: that turn is its one open item, so nothing is reopened - the question is carried by it instead ----
    const sb = sOf(2);
    bq.register({ agent: 'claude', sessionId: sb, label: 'koe-S1b', cwd: TMP, waitMinutes: 0 });
    const q2 = bq.reportTurn({ agent: 'claude', sessionId: sb, body: '**S1b · 🟡 venter dit valg**\nSkal jeg genstarte serveren?' }).item;
    bq.take(q2.id); pause(3);
    const d2 = bq.send({ sessionId: sb, instruction: 'Ja, genstart den (#791 S1-prøve).' });   // free: session_id only
    bq.claim(sb, 'mod', process.pid); pause(3);
    const y = bq.reportTurn({ agent: 'claude', sessionId: sb, body: '**S1b · 🟢 færdig**\nLoggen er roteret.' }).item;
    withRevocationLock(RS, db => revoke(db, 2));
    const openB = openIn(sb), carriedB = bq.carriedQuestions(bq.item(y.id)).map(i => i.id);
    check('S1 ...one-open-item: STOP on the cli.js path, the chat has reported a new turn since - that turn stays its ONE open item, the question is not opened a second time, and the turn carries it',
      bq.delivery(d2.id).status === 'failed' && openB.length === 1 && openB[0].id === y.id && bq.item(q2.id).status === 'closed'
      && bq.item(q2.id).close_reason === `håndteret: levering #${d2.id}` && JSON.stringify(carriedB) === JSON.stringify([q2.id]),
      JSON.stringify({ d2: bq.delivery(d2.id).status, open: openB.map(i => i.id), y: y.id, q2: [bq.item(q2.id).status, bq.item(q2.id).close_reason], carried: carriedB }));
    bq.close();
  }

} catch (e) { check('no unexpected error', false, e.stack); }

b.close();
console.log(fails.length ? `\nDUMPET: ${fails.length} - ${fails.join(' | ')}` : '\nALT BESTAAET');
done(fails.length ? 1 : 0);
