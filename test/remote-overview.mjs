// The chat overview (8/11, #139/#140): every state from what is OBSERVED, never a false "working". A real queue (Bridge, in a
// temp folder), a stand-in for Claude Code's process list, and stand-in conversation times. Also: the CLI opens the queue
// READ-ONLY (a write is refused), the page has no script and no outside link, and a takeover's new chat is found.
import { mkdtempSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = mkdtempSync('/tmp/ov-'); process.env.CMCP_REMOTE_DIR = DIR;
process.env.CMCP_LANGUAGE = 'da';   // #1199: these checks read the Danish texts - the overview speaks English unless told Danish (also the CLI child below)
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { chatOverview, overviewHtml, successorsFrom, attentionOf, queueGroup, queueSpeech } = await import(join(ROOT, 'mcp-server', 'remote', 'overview.js'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 220) : ''}`); if (!c) fails.push(l); };
const NOW = Date.now(), min = 60_000;
const id = (n) => `${String(n).repeat(8).slice(0, 8)}-aaaa-4bbb-8ccc-00000000000${n}`;
const b = new Bridge(DIR);
const S = { work: id(1), hung: id(2), needs: id(3), stuck: id(4), waiting: id(5), done: id(6), idle: id(7), appr: id(8), answered: id(9) };
for (const [k, sid] of Object.entries(S)) b.register({ agent: 'claude', sessionId: sid, label: `chat-${k}`, transcript: `/tx/${k}`, waitMinutes: 0 });
const tx = { work: NOW - 30_000, hung: NOW - 25 * min, needs: NOW - 5 * min, stuck: NOW - 40 * min, waiting: NOW - 5 * min, done: NOW - 3 * min, idle: NOW - 300 * min, appr: NOW - 2 * min, answered: NOW - 9 * min };
const mtime = (f) => tx[String(f || '').split('/').pop()] ?? null;
b.enqueue({ agent: 'claude', sessionId: S.needs, body: '**X · 🟡 venter dit valg**\nSkal jeg køre den?', doorbell: true });
b.enqueue({ agent: 'claude', sessionId: S.done, body: '**X · 🟢 færdig**\nDet er gjort.', doorbell: true });
b.enqueue({ agent: 'claude', sessionId: S.work, body: '**X · 🟡 venter dit valg**\nVælg A eller B?', doorbell: true });
b.send({ sessionId: S.stuck, instruction: 'venter på en lukket chat' });
b.send({ sessionId: S.waiting, instruction: 'venter på en travl chat' });
b.reportTurn({ agent: 'claude', sessionId: S.appr, body: 'Må jeg?\n```cmcp-approval\n{"action":"Harmløs prøve","risk":"low","why":"test"}\n```' });
b.enqueue({ agent: 'claude', sessionId: S.answered, body: 'Skal jeg sende mailen?', doorbell: true });
await new Promise(r => setTimeout(r, 5));
b.send({ sessionId: S.answered, instruction: 'Ja, send den (svar fra ejeren).' });
const live = [{ sessionId: S.work, pid: 11, kind: 'interactive', status: 'busy' }, { sessionId: S.hung, pid: 12, kind: 'interactive', status: 'busy' },
  { sessionId: S.waiting, pid: 15, kind: 'interactive', status: 'busy' }, { sessionId: S.needs, pid: 13, kind: 'interactive', status: 'idle' },
  { sessionId: S.done, pid: 16, kind: 'interactive', status: 'idle' }, { sessionId: S.appr, pid: 18, kind: 'interactive', status: 'idle' }, { sessionId: S.answered, pid: 19, kind: 'interactive', status: 'idle' }];
const m = chatOverview({ db: b.db, live, now: NOW, mtime });
const st = (k) => m.chats.find(c => c.session === S[k]);
check('working = busy AND written within 2 min (two observed signs), and it says its last message waited for ejeren', st('work').state === 'working' && st('work').flags.some(f => /ventede på ejeren/.test(f)));
check('a working chat with a delivery waiting says so as its next step', /venter til turen slutter/.test(chatOverview({ db: b.db, live, now: NOW, mtime: (f) => (String(f).endsWith('waiting') ? NOW - 30_000 : mtime(f)) }).chats.find(c => c.session === S.waiting).next));
check('busy but not written for 25 min = BLOKERET (hung?), never "working"', st('hung').state === 'blocked' && /hængt/.test(st('hung').reason), st('hung').reason);
check('its own 🟡 = KRÆVER DIG, with the summary', st('needs').state === 'needs' && /venter dit valg/.test(st('needs').reason));
check('an approval request = KRÆVER DIG with its id', st('appr').state === 'needs' && /^apr_/.test(st('appr').approval?.id || ''));
check('a question already answered by a delivery sent after it is NOT "needs ejeren" - it waits for the answer to arrive', st('answered').state !== 'needs' && st('answered').flags.some(f => /besvaret af levering/.test(f)), `${st('answered').state} ${st('answered').flags}`);
check('waiting delivery for a CLOSED chat, no postbud checking = INAKTIV MED KØ', st('stuck').state === 'stuck' && st('stuck').pending.count === 1);
check('a BUSY chat (written 5 min ago, not stale) with a delivery waiting = ARBEJDER, its delivery next when the turn ends (review #5)', st('waiting').state === 'working' && /venter til turen slutter/.test(st('waiting').next), `${st('waiting').state} ${st('waiting').next}`);
check('its own 🟢 and nothing waiting = FÆRDIG', st('done').state === 'done');
check('registered, no process, nothing waiting = INAKTIV', st('idle').state === 'idle');
check('sorted by what the owner must act on: needs before blocked before stuck before working ... idle last',
  m.chats.map(c => c.state).join(',') === [...m.chats].sort((x, y) => ['needs', 'blocked', 'stuck', 'working', 'waiting', 'unknown', 'done', 'idle'].indexOf(x.state) - ['needs', 'blocked', 'stuck', 'working', 'waiting', 'unknown', 'done', 'idle'].indexOf(y.state)).map(c => c.state).join(','));
check('the action list puts the stuck postbud and what needs the owner in it', m.actions.some(a => /Postbuddet tjekker ikke/.test(a.what)) && m.actions.some(a => /chat-needs/.test(a.what)));
check('observed, self-reported and registered are separate fields', st('needs').observed.process === 'idle' && st('needs').selfReport?.dot === '🟡' && !!st('needs').registered.at);
const u = chatOverview({ db: b.db, live: null, now: NOW, mtime });
check('process list unknown: NOBODY is "working" (no false active) - the state says UNKNOWN', !u.chats.some(c => c.state === 'working') && u.chats.find(c => c.session === S.work).observed.process === 'unknown' && !u.liveKnown);
// postbud checking -> a closed chat with a delivery is on its way (AFVENTER), not stuck
b.postbudBeat();
check('postbud checking: the closed chat with a delivery is AFVENTER (the postbud reopens it)', chatOverview({ db: b.db, live, now: Date.now(), mtime }).chats.find(c => c.session === S.stuck).state === 'waiting');
// duplicates: two registrations with one name; the one with a live process leads, the other is history
b.register({ agent: 'claude', sessionId: id(0), label: 'chat-done', transcript: '/tx/x', waitMinutes: 0 });
const d = chatOverview({ db: b.db, live, now: NOW, mtime }).chats.filter(c => c.chat === 'chat-done');
check('a duplicate name: the live one leads, the other is shown as an old registration (idle), both flagged', d.length === 2 && d.find(c => c.session === S.done).primary && d.find(c => c.session === id(0)).state === 'idle' && d.every(c => c.flags.length), JSON.stringify(d.map(c => [c.session.slice(0, 4), c.state, c.primary])));
// a takeover's new chat found from its first prompt: the old one with a delivery says MOVE, not wake
const PR = mkdtempSync('/tmp/ov-proj-'); mkdirSync(join(PR, 'p'));
writeFileSync(join(PR, 'p', 'bbbbbbbb-0000-4000-8000-000000000001.jsonl'), JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: '<ide_selection>x</ide_selection>' }, { type: 'text', text: `Overtag fra ${S.stuck.slice(0, 8)}: fortsæt projektet.` }] } }) + '\n');
writeFileSync(join(PR, 'p', 'cccccccc-0000-4000-8000-000000000002.jsonl'), JSON.stringify({ type: 'user', entrypoint: 'sdk-cli', message: { content: `Genoptag ${S.stuck}` } }) + '\n');
const succ = successorsFrom({ root: PR });
const mv = chatOverview({ db: b.db, live, now: NOW, mtime, successorOf: succ });
const sc = mv.chats.find(c => c.session === S.stuck);
check('a takeover is found from the NEW chat\'s first prompt (IDE blocks stripped, 8-char id), a hidden sdk-cli copy is ignored',
  succ(S.stuck) === 'bbbbbbbb-0000-4000-8000-000000000001' && sc.flags.some(f => /overtaget af bbbbbbbb/.test(f)), `${succ(S.stuck)} ${sc.flags}`);
check('...and the old chat with a delivery says MOVE it (never wake it), first in the action list', /flyt leveringerne/.test(sc.next) && /FØR postbuddet/.test(mv.actions[0]?.what || ''), `${sc.next} | ${mv.actions[0]?.what}`);
// the page: self-contained, escaped, no script, no outside link
b.enqueue({ agent: 'claude', sessionId: S.idle, body: '**<script>alert(1)</script> · 🟡 venter**', doorbell: true });
const html = overviewHtml(chatOverview({ db: b.db, live, now: NOW, mtime }));
check('the page escapes chat text, has no script and no outside link', !/<script/i.test(html) && html.includes('&lt;script&gt;') && !/https?:\/\//.test(html) && /Handlingskø/.test(html));
// the CLI opens the queue read-only: the file is not written
b.close();
const f = join(DIR, 'bridge.sqlite'), before = statSync(f).mtimeMs;
const out = execFileSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', 'overview', '--json'], { env: { ...process.env, CMCP_REMOTE_DIR: DIR, CMCP_CLAUDE_PROJECTS: PR, CMCP_CODEX_SESSIONS: join(DIR, 'ingen-codex') }, encoding: 'utf8' });   // A43: --json reads the list of conversations - never this Mac's own Codex sessions
check('cli.js bridge overview --json works and does NOT write the queue', JSON.parse(out).chats.length === 10 && statSync(f).mtimeMs === before);
const ro = new DatabaseSync(f, { readOnly: true }); let refused = false; try { ro.exec('CREATE TABLE z(a)'); } catch { refused = true; } ro.close();
check('(the read-only open refuses a write)', refused);

// ---- LISTE 32 (the owner 1/12 13.2x: «flere der står som venter som kører»; on their Mac 1 of the 8 under «Kræver» had its process at
//      work, its conversation quiet for 14 min, its report 35 min old). A queue of its own, so the counts above stay what they are.
//      The tool call is the stand-in `toolOf` (delta review N5 reads it from the conversation: a tool_use with no tool_result after it).
const b32 = new Bridge(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'ov32-')));
const L32 = { ask: 'a3200001-aaaa-4bbb-8ccc-000000000321', appr: 'a3200002-aaaa-4bbb-8ccc-000000000322', ended: 'a3200003-aaaa-4bbb-8ccc-000000000323',
  fresh: 'a3200004-aaaa-4bbb-8ccc-000000000324', outside: 'a3200005-aaaa-4bbb-8ccc-000000000325' };
for (const k of ['ask', 'appr', 'ended', 'fresh']) b32.register({ agent: 'claude', sessionId: L32[k], label: `chat-32-${k}`, transcript: `/tx32/${k}`, waitMinutes: 0 });
const q32 = b32.enqueue({ agent: 'claude', sessionId: L32.ask, body: '**X · 🟡 venter dit valg**\nSkal prøverne køre på staging?', doorbell: true }).item;
const e32 = b32.enqueue({ agent: 'claude', sessionId: L32.ended, body: '**X · 🟡 venter dit valg**\nMå jeg slette den gamle gren?', doorbell: true }).item;
b32.db.prepare('UPDATE items SET created_at = ? WHERE id IN (?, ?)').run(NOW - 35 * min, q32.id, e32.id);
const a32 = b32.reportTurn({ agent: 'claude', sessionId: L32.appr, body: 'Må jeg?\n```cmcp-approval\n{"action":"Harmløs prøve 32","risk":"low","why":"test"}\n```' });
b32.reportTurn({ agent: 'claude', sessionId: L32.fresh, body: 'Må jeg?\n```cmcp-approval\n{"action":"Harmløs prøve 32b","risk":"low","why":"test"}\n```' });
const tx32 = { ask: NOW - 14 * min, appr: NOW - 14 * min, ended: NOW - 14 * min, fresh: NOW - 30_000, outside: NOW - 14 * min };
const mtime32 = (f) => tx32[String(f || '').split('/').pop()] ?? null;
// a tool call open for 14 min in every conversation but `ended` (its call returned; nothing was written since)
const tool32 = (f) => (String(f || '').endsWith('/ended') ? null : { name: 'Bash', at: NOW - 14 * min });
const live32 = Object.values(L32).map((sid, i) => ({ sessionId: sid, pid: 320 + i, kind: 'interactive', status: 'busy' }));
const m32 = chatOverview({ db: b32.db, live: live32, now: NOW, mtime: mtime32, toolOf: tool32 });
const c32 = (k) => m32.chats.find(c => c.session === L32[k]), att32 = attentionOf(m32), sp32 = queueSpeech(m32);
check('L32 a chat that asked and then went on into a long tool call is ARBEJDER, not «kræver dig» - the call is its reason, and the mark says its last message waited for the owner',
  c32('ask').state === 'working' && c32('ask').owner === 'chatten' && /værktøjskaldet Bash har kørt i 14 min/.test(c32('ask').reason) && c32('ask').flags.includes('dens seneste besked ventede på ejeren')
    && queueGroup(c32('ask')) === 'running' && !att32.some(a => a.session === L32.ask), JSON.stringify({ state: c32('ask').state, reason: c32('ask').reason, flags: c32('ask').flags }));
check('L32 ...and the voice says it among «kører», not «venter på dig»', sp32.queue.running.some(r => r.session === L32.ask) && !sp32.queue.waiting_for_owner.some(r => r.session === L32.ask), sp32.sentence);
check('L32 a pending approval in a chat busy in a long tool call still needs the owner: KRÆVER DIG, «Venter på dig», and a notification for the approval itself',
  c32('appr').state === 'needs' && c32('appr').owner === 'owner' && queueGroup(c32('appr')) === 'waiting' && att32.some(a => a.session === L32.appr && a.key === `a:${a32.approval.id}`)
    && sp32.queue.waiting_for_owner.some(r => r.session === L32.appr && r.approval === a32.approval.id), JSON.stringify({ state: c32('appr').state, owner: c32('appr').owner, att: att32.map(a => a.key) }));
check('L32 ...an approval in a chat that wrote just now (ARBEJDER) is still under «Venter på dig» (queueGroup: an approval waits whatever the state)',
  c32('fresh').state === 'working' && queueGroup(c32('fresh')) === 'waiting' && sp32.queue.waiting_for_owner.some(r => r.session === L32.fresh && !!r.approval), JSON.stringify({ state: c32('fresh').state, group: queueGroup(c32('fresh')) }));
check('L32 when the tool call has returned and the chat is still busy and quiet, its question is back: KRÆVER DIG, with its notification', c32('ended').state === 'needs' && c32('ended').owner === 'owner'
  && queueGroup(c32('ended')) === 'waiting' && att32.some(a => a.session === L32.ended && a.key === `i:${e32.id}`), JSON.stringify({ state: c32('ended').state, att: att32.map(a => a.key) }));
{ // the same chat over time: in the call (working, no notification), the call returns and the result is written (working, written now),
  // the turn ends (idle) - then the question needs the owner again, under the same key, so the panel announces it if it never did
  const at = (proc, tAt, tool) => chatOverview({ db: b32.db, live: [{ sessionId: L32.ask, pid: 320, kind: 'interactive', status: proc }], now: NOW, mtime: (f) => (String(f).endsWith('/ask') ? tAt : null), toolOf: () => tool });
  const inCall = at('busy', NOW - 14 * min, { name: 'Bash', at: NOW - 14 * min }), written = at('busy', NOW - 10_000, null), ended = at('idle', NOW - 10_000, null);
  const ask = (m) => m.chats.find(c => c.session === L32.ask), key = (m) => attentionOf(m).find(a => a.session === L32.ask)?.key || null;
  check('L32 ...never silent for good: the question is back as KRÆVER DIG, under the key `i:<item>`, once the turn has ended',
    ask(inCall).state === 'working' && key(inCall) === null && ask(written).state === 'working' && ask(written).flags.includes('dens seneste besked ventede på ejeren') && ask(ended).state === 'needs' && key(ended) === `i:${q32.id}`,
    JSON.stringify([ask(inCall).state, key(inCall), ask(written).state, ask(ended).state, key(ended)]));
}
{ // the chats outside the bridge (B9): no question of theirs is known, so a long tool call was already work there - unchanged
  const mo = chatOverview({ db: b32.db, live: live32, now: NOW, mtime: mtime32, toolOf: tool32, discovered: [{ agent: 'claude', sessionId: L32.outside, transcript: '/tx32/outside', lastActivity: NOW - 14 * min }] });
  const o = mo.chats.find(c => c.session === L32.outside);
  check('L32 a chat outside the bridge, busy in a long tool call, is ARBEJDER (the other path, unchanged)', o?.state === 'working' && /værktøjskaldet Bash har kørt i 14 min/.test(o.reason), JSON.stringify(o && { state: o.state, reason: o.reason }));
}
b32.close();
console.log(fails.length ? `\nDUMPET: ${fails.length} - ${fails.join(' | ')}` : '\nALT BESTAAET');
process.exit(fails.length ? 1 : 0);
