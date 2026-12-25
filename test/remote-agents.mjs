// #470 (with the board's #469), ported to the C line as B9-data: the agents' status the gateway SENDS to the whiteboard.
// A real queue (Bridge, in a temp folder), a stand-in for Claude Code's process list and the conversation times (as
// remote-overview.mjs), and a stand-in whiteboard service that answers like the board's POST /api/display/agents
// (200 / 400 bad_snapshot / 401 / no answer). No process is started; the only fixed port is 47396 (and, for H4, a free one the kernel picks, opened and closed).
//
// Contract cross-check (X): the snapshot the sender produces is fed to the BOARD's own cleanSnapshot - a byte-identical copy of
// whiteboard/server/agents.js at 77c87f0 (blob 8681066 on tavle/samlet, 24/11: the owners are generic words and an unknown
// owner degrades instead of refusing the snapshot), kept in test/fixtures/ because the board's code is not in this repository.
// C12 (24/11, agreed with the whiteboard chat): the sender names the owner with the word «owner» and never with a name - the
// three older copies (27e85ee, e9bc794, b28d37d) knew the owner by a name; no test reads them any more (25/11: the gateway's
// end-to-end test moved to 77c87f0 too), and they leave the tree with the next removal.
//   node --no-warnings test/remote-agents.mjs
// Every check runs on its own (an exception is a DUMP for that check, not a crash), so on a tree without the sender each
// check is red by itself.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import http from 'node:http';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..');
const DIR = mkdtempSync(join(tmpdir(), 'agents-')); process.env.CMCP_REMOTE_DIR = DIR;
process.env.CMCP_LANGUAGE = 'da';   // #1199: these checks read the Danish texts - the overview speaks English unless told Danish
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const O = await import(join(ROOT, 'mcp-server', 'remote', 'overview.js'));
const { WhiteboardProxy } = await import(join(ROOT, 'mcp-server', 'remote', 'whiteboard.js'));
const BOARDS = {};
for (const v of ['77c87f0']) BOARDS[v] = await import(join(HERE, 'fixtures', `board-agents-${v}.mjs`));
const NEWEST = BOARDS['77c87f0'];
// C12: a name IS configured here (what the panel and the voice call the owner) - and must not reach the board in any field
const OWNER_NAME = 'Alex Example';
writeFileSync(join(DIR, 'config.json'), JSON.stringify({ ownerName: OWNER_NAME }));
const { chatOverview, STATES } = O;
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 220) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
/// one check, isolated: fn returns true/false or [ok, detail]; a throw is that check's DUMP
const t = async (l, fn) => { try { const r = await fn(); const [ok, d] = Array.isArray(r) ? r : [r, '']; check(l, !!ok, d); } catch (e) { check(l, false, `threw: ${e.message}`); } };
const NOW = Date.now(), min = 60_000;
const id = (n) => `${String(n).repeat(8).slice(0, 8)}-aaaa-4bbb-8ccc-00000000000${n}`;
const b = new Bridge(DIR);
const S = { work: id(1), hung: id(2), needs: id(3), stuck: id(4), done: id(6), idle: id(7), appr: id(8) };
for (const [k, sid] of Object.entries(S)) b.register({ agent: 'claude', sessionId: sid, label: `chat-${k}`, transcript: `/tx/${k}`, waitMinutes: 0 });
const tx = { work: NOW - 30_000, hung: NOW - 25 * min, needs: NOW - 5 * min, stuck: NOW - 40 * min, done: NOW - 3 * min, idle: NOW - 300 * min, appr: NOW - 2 * min,
  'u-busy': NOW - 1 * min, 'u-hung': NOW - 30 * min, 'u-open': NOW - 50 * min, 'u-closed': NOW - 180 * min, 'u-codex': NOW - 1 * min, 'u-old': NOW - 30 * 60 * min, 'u-gone': NOW - 120 * min };
const txOf = (f) => tx[String(f || '').split('/').pop()] ?? null;
b.enqueue({ agent: 'claude', sessionId: S.needs, body: '**X · 🟡 venter dit valg**\nSkal jeg køre den?', doorbell: true });
b.enqueue({ agent: 'claude', sessionId: S.done, body: '**X · 🟢 færdig**\nDet er gjort.', doorbell: true });
b.send({ sessionId: S.stuck, instruction: 'venter på en lukket chat' });
b.reportTurn({ agent: 'claude', sessionId: S.appr, body: 'Må jeg?\n```cmcp-approval\n{"action":"Harmløs prøve","risk":"low","why":"test"}\n```' });
const live = [{ sessionId: S.work, pid: 11, kind: 'interactive', status: 'busy' }, { sessionId: S.hung, pid: 12, kind: 'interactive', status: 'busy' },
  { sessionId: S.needs, pid: 13, kind: 'interactive', status: 'idle' }, { sessionId: S.done, pid: 16, kind: 'interactive', status: 'idle' },
  { sessionId: S.appr, pid: 18, kind: 'interactive', status: 'idle' }];

// the chats the bridge does NOT know (B9: «alle registrerede og opdagede chats»): Claude Code's live list + bridge_discover's list
const uid = (h) => `${h.repeat(8)}-bbbb-4ccc-8ddd-0000000000${h}${h}`;
const U = { busy: uid('a'), busyNoTx: uid('b'), hung: uid('c'), open: uid('d'), closed: uid('e'), codex: uid('f'), old: uid('0'), gone: uid('9') };
// a session whose registration is gone while an instruction still waits for it: its queue is counted, never assumed empty
b.register({ agent: 'claude', sessionId: U.gone, label: 'chat-gone', transcript: '/tx/u-gone', waitMinutes: 0 });
b.send({ sessionId: U.gone, instruction: 'til en registrering, der forsvinder' }); b.unregister(U.gone);
const liveD = [...live, { sessionId: U.busy, pid: 21, kind: 'interactive', status: 'busy', name: 'gl-u1', cwd: '/Users/x/proj-a' },
  { sessionId: U.busyNoTx, pid: 22, kind: 'interactive', status: 'busy', name: 'gl-u2', cwd: '/Users/x/proj-b' },
  { sessionId: U.hung, pid: 23, kind: 'interactive', status: 'busy', name: 'gl-u3', cwd: '/Users/x/proj-c' },
  { sessionId: U.open, pid: 24, kind: 'interactive', status: 'idle', name: 'gl-u4', cwd: '/Users/x/proj-d' }];
const disc = (sid, agent, k, cwd) => ({ agent, sessionId: sid, cwd, lastActivity: tx[k], title: 'KUNDE-HEMMELIG første prompt', transcript: `/tx/${k}` });
const DISC = [disc(U.busy, 'claude', 'u-busy', '/Users/x/proj-a'), disc(U.hung, 'claude', 'u-hung', '/Users/x/proj-c'), disc(U.open, 'claude', 'u-open', '/Users/x/proj-d'),
  disc(U.closed, 'claude', 'u-closed', '/Users/x/proj-e'), disc(U.codex, 'codex', 'u-codex', '/Users/x/proj-f'), disc(U.old, 'claude', 'u-old', '/Users/x/proj-g'),
  disc(U.gone, 'claude', 'u-gone', '/Users/x/proj-h'), disc(S.work, 'claude', 'work', '/Users/x/registered')];   // a registered chat is also in bridge_discover's list: it must not come twice
const full = (o = {}) => chatOverview({ db: b.db, live: liveD, now: NOW, mtime: txOf, discovered: DISC, absolute: true, ...o });

const model = () => chatOverview({ db: b.db, live, now: NOW, mtime: txOf });
const m = model(), st = (k) => m.chats.find(c => c.session === S[k]);

// --- A: the owner, set in the same branch as next, never parsed from text
const want = { work: 'chatten', hung: 'owner', needs: 'owner', appr: 'owner', stuck: 'owner', done: '-', idle: '-' };
await t('A1 each chat has the owner of its next step: working → chatten · needs/approval/hung/stuck → the owner · done/idle → -',
  () => [Object.entries(want).every(([k, o]) => st(k).owner === o), Object.keys(want).map(k => `${k}:${st(k).state}/${st(k).owner}`).join(' ')]);
await t('A2 every action has an owner from the board\'s set', () => [m.actions.length > 0 && m.actions.every(a => ['owner', 'ChatGPT', 'chatten', 'systemet', '-'].includes(a.owner)), JSON.stringify(m.actions.map(a => a.owner))]);
await t('A3 (O1) the label of ARBEJDER says what the code measures: written within 10 min', () => /inden for 10 min/.test(STATES.find(s => s[0] === 'working')[2]));

// --- B: the snapshot - exactly what the board's field check accepts (#469: strict, a wrong field refuses the WHOLE snapshot)
const OWN = NEWEST.OWNERS, STATE = STATES.map(s => s[0]);
const ok = (c) => STATE.includes(c.state) && OWN.includes(c.owner) && /^[0-9a-f-]{4,40}$/.test(c.session8) && typeof c.pending?.count === 'number'
  && (c.selfReport == null || [null, '🟢', '🟡', '🔴'].includes(c.selfReport.dot)) && (c.approval == null || ['low', 'medium', 'high'].includes(c.approval.risk));
await t('B1 snapshot v1: every chat passes the board\'s field rules (state, owner, session8, pending {count}, dot, risk)', () => { const snap = O.agentsSnapshot(m); return [snap.v === 1 && snap.chats.every(ok), JSON.stringify(snap.chats.find(c => !ok(c)) || {}).slice(0, 200)]; });
await t('B2 session8 is unique, and the full session id, transcript path, pid and a discovered chat\'s first prompt are NOT sent', () => {
  const snap = O.agentsSnapshot(full()), j = JSON.stringify(snap);
  return new Set(snap.chats.map(c => c.session8)).size === snap.chats.length && !j.includes(S.work) && !j.includes(U.busy) && !j.includes('/tx/')
    && !j.includes('KUNDE-HEMMELIG') && !snap.chats.some(c => 'pid' in c || 'observed' in c);
});
await t('B3 the second verified sign is there: lastHook beside conversationAt (also for a chat without a registration)', () => O.agentsSnapshot(full()).chats.every(c => 'lastHook' in c && 'conversationAt' in c));
await t('B4 capped as the board requires: at most 200 chats and 50 actions - and a cut is SAID, as the first action (never silent)', () => {
  const many = { ...m, chats: Array.from({ length: 230 }, (_, i) => ({ ...m.chats[0], session: `${String(i).padStart(8, '0')}-x` })), actions: Array.from({ length: 70 }, () => m.actions[0]) };
  const big = O.agentsSnapshot(many);
  return [big.chats.length === 200 && big.actions.length === 50 && /30 chat\(s\) over tavlens grænse på 200/.test(big.actions[0].what) && big.actions[0].owner === 'systemet', big.actions[0]?.what];
});

// --- C: what counts as a change
await t('C1 a clock that moves (a chat writing its conversation) is NOT a change - the heartbeat carries it', () => {
  const k0 = O.agentsKey(O.agentsSnapshot(m));
  const k1 = O.agentsKey(O.agentsSnapshot(chatOverview({ db: b.db, live, now: NOW, mtime: (f) => (String(f).endsWith('/work') ? NOW - 10_000 : txOf(f)) })));
  return k1 === k0;
});
await t('C1b the board\'s snapshot uses clock times («kl. HH.MM»), so its TEXT does not age: two minutes later every card reads the same', () => {
  const abs = (n) => O.agentsSnapshot(chatOverview({ db: b.db, live, now: n, mtime: txOf, absolute: true }));
  // 27/11 (0.5.2, MAALT under et flyttet ur): a time from yesterday is «26.11. kl. 23.43» (overview.js stamp), so 00.00-00.25 the
  //    hung fixture (NOW - 25 min) failed the regex; and from 23.58 the two snapshots fell on each side of midnight. The date is
  //    allowed, and the two snapshots are taken on the same day.
  const t0 = new Date(NOW).toDateString() === new Date(NOW + 2 * min).toDateString() ? NOW : NOW - 2 * min;
  const a0 = abs(t0), a2 = abs(t0 + 2 * min);
  const wk = (s) => s.chats.find(c => c.session8 === S.work.slice(0, 8)), hg = (s) => s.chats.find(c => c.session8 === S.hung.slice(0, 8));
  return [/samtalen skrevet (\d{1,2}\.\d{1,2}\. )?kl\. \d\d[.:]\d\d/.test(wk(a0).reason) && /ikke skrevet siden (\d{1,2}\.\d{1,2}\. )?kl\./.test(hg(a0).reason) && JSON.stringify(a0.chats) === JSON.stringify(a2.chats), `${wk(a0).reason} · ${hg(a0).reason}`];
});
await t('C1c ChatGPT\'s overview keeps relative times («for N min siden» / «nu»)', () => [/samtalen skrevet (nu|for \d+ min siden)/.test(st('work').reason), st('work').reason]);
await t('C2 a state that changes (FÆRDIG → ARBEJDER) IS a change', () => {
  const k0 = O.agentsKey(O.agentsSnapshot(m));
  const live2 = live.map(x => x.sessionId === S.done ? { ...x, status: 'busy' } : x);
  return O.agentsKey(O.agentsSnapshot(chatOverview({ db: b.db, live: live2, now: NOW, mtime: txOf }))) !== k0;
});

// --- E: every chat, registered AND discovered - and never green without the evidence (B9 «0 falske grønne»)
const byS = (mm, sid) => mm.chats.find(c => c.session === sid);
await t('E1 all chats are there: the 7 registered + the 7 the bridge does not know (live list and bridge_discover) - once each; >24 h old is left out', () => {
  const f = full(), ids = f.chats.map(c => c.session);
  return [f.chats.length === 14 && new Set(ids).size === 14 && Object.values(S).every(s => ids.includes(s)) && [U.busy, U.busyNoTx, U.hung, U.open, U.closed, U.codex, U.gone].every(s => ids.includes(s)) && !ids.includes(U.old),
    `${f.chats.length} chats`];
});
await t('E2 an unregistered chat gets only observed states: busy + written 1 min ago → ARBEJDER · busy, no file → UKENDT · busy, 30 min silent → BLOKERET · idle/closed → INAKTIV · Codex → UKENDT · a queue → INAKTIV MED KØ', () => {
  const f = full(), s = (u) => byS(f, U[u])?.state;
  const got = { busy: s('busy'), busyNoTx: s('busyNoTx'), hung: s('hung'), open: s('open'), closed: s('closed'), codex: s('codex'), gone: s('gone') };
  const exp = { busy: 'working', busyNoTx: 'unknown', hung: 'blocked', open: 'idle', closed: 'idle', codex: 'unknown', gone: 'stuck' };
  return [JSON.stringify(got) === JSON.stringify(exp) && [U.busy, U.open, U.closed].every(u => /ikke registreret i broen/.test(byS(f, u).reason)), JSON.stringify(got)];
});
await t('E2b the queue of an unregistered session is READ: 1 waiting (not an invented 0), owner ChatGPT - the same delivery is in the action list', () => {
  const f = full(), g = byS(f, U.gone);
  return [g.pending.count === 1 && g.owner === 'ChatGPT' && f.actions.some(a => a.owner === 'ChatGPT' && /ikke længere er registreret/.test(a.what)), `${g?.pending.count} · ${g?.owner}`];
});
await t('E3 the process list cannot be read (liveKnown false): NO chat is ARBEJDER, every discovered chat without a queue is UKENDT', () => {
  const f = full({ live: null });
  const disc = f.chats.filter(c => !Object.values(S).includes(c.session));
  return [!f.liveKnown && !f.chats.some(c => c.state === 'working') && disc.length === 6 && disc.every(c => c.state === (c.session === U.gone ? 'stuck' : 'unknown')), f.chats.map(c => `${c.chat}:${c.state}`).join(' ')];
});
await t('E4 green only with its evidence, in every fixture: ARBEJDER = a readable process list saying busy AND conversation within 10 min · FÆRDIG = the chat\'s own 🟢', () => {
  const all = [full(), full({ live: null }), model(), chatOverview({ db: b.db, live: liveD, now: NOW + 20 * min, mtime: txOf, discovered: DISC })];
  const bad = all.flatMap(mm => mm.chats.filter(c => (c.state === 'working' && !(mm.liveKnown && c.observed.process === 'busy' && c.observed.conversationAt && mm.at - c.observed.conversationAt <= 10 * min))
    || (c.state === 'done' && c.selfReport?.dot !== '🟢')));
  return [bad.length === 0 && all[0].chats.some(c => c.state === 'working'), bad.map(c => `${c.chat}:${c.state}`).join(' ')];
});
await t('E5 without a discovered list chatOverview gives only the registered chats, even with unknown ones in the live list - the QUEUE of ChatGPT\'s bridge_overview (the others it lists apart: test/remote-overview-a43.mjs)', () => {
  const r = chatOverview({ db: b.db, live: liveD, now: NOW, mtime: txOf });
  return [r.chats.length === 7 && r.chats.every(c => Object.values(S).includes(c.session)), `${r.chats.length}`];
});
await t('E6 a discovered chat is named by Claude Code\'s own name, else project · session - never by its first prompt (the TV shows names)', () => {
  const f = full();
  return [byS(f, U.busy).chat === 'gl-u1' && byS(f, U.closed).chat === 'proj-e · eeeeeeee' && !f.chats.some(c => /KUNDE-HEMMELIG/.test(c.chat)), `${byS(f, U.busy)?.chat} · ${byS(f, U.closed)?.chat}`];
});

// --- F: the fields the board's newest receiver (b28d37d) reads - exactly as it reads them
await t('F1 hung = true exactly where the reason says «hængt?» (registered and discovered), false on every other chat - in the snapshot too', () => {
  const f = full(), snap = O.agentsSnapshot(f);
  const wrong = f.chats.filter(c => (c.hung === true) !== /hængt\?/.test(c.reason));
  const hungIds = snap.chats.filter(c => c.hung === true).map(c => c.session8).sort();
  return [wrong.length === 0 && JSON.stringify(hungIds) === JSON.stringify([S.hung.slice(0, 8), U.hung.slice(0, 8)].sort()) && snap.chats.every(c => typeof c.hung === 'boolean'),
    `wrong ${wrong.map(c => c.chat)} · hung ${hungIds}`];
});
await t('F2 at is the Mac\'s own now (as the gateway calls it, without a clock): within this call, never ahead - the newest board takes it', () => {
  const t0 = Date.now(); const snap = O.agentsSnapshot(chatOverview({ db: b.db, live: liveD, mtime: txOf, discovered: DISC, absolute: true })); const t1 = Date.now();
  const ahead = { ...snap, at: Date.now() + 61_000 }; let refused = false; try { NEWEST.cleanSnapshot(ahead); } catch (e) { refused = e instanceof NEWEST.SnapshotError; }
  return [snap.at >= t0 && snap.at <= t1 && NEWEST.cleanSnapshot(snap).at === snap.at && refused, `${snap.at - t0} ms · 61 s ahead refused: ${refused}`];
});
await t('F3 flags at most 5 × 160 and never empty · process busy | idle | none, else null («ukendt») · pending always sent with a whole count', () => {
  const many = full(); const c0 = many.chats.find(c => c.session === S.work);
  c0.flags = ['   ', ...Array.from({ length: 8 }, (_, i) => `flag ${i} ` + 'x'.repeat(300))];   // an empty flag first: b28d37d refuses the WHOLE snapshot for one
  const snap = O.agentsSnapshot(many), w = snap.chats.find(c => c.session8 === S.work.slice(0, 8));
  const procs = new Set(O.agentsSnapshot(full({ live: null })).chats.concat(snap.chats).map(c => c.process));
  return [w.flags.length === 5 && w.flags.every(x => x && x.length <= 160) && [...procs].every(p => [null, 'busy', 'idle', 'none'].includes(p)) && procs.has(null)
    && snap.chats.every(c => Number.isInteger(c.pending?.count)), `${w.flags.length} flags · process ${[...procs]}`];
});

// --- D: the sender, against a stand-in board
let clock = NOW; const posts = [], errs = [], acts = [];
let answer = { status: 200, json: { ok: true, chats: 7, changed: 7 } }, up = true, throws = null, modelCalls = 0;
const wb = { svc: () => { if (!up) throw new Error('the whiteboard service is not running'); return {}; },
  raw: async (path, body) => { if (throws) throw throws; posts.push({ path, body }); return answer; } };
const status = { error: (k, msg) => errs.push(`${k}: ${msg}`), activity: (e) => acts.push(e) };
let liveNow = live;
const live2 = live.map(x => x.sessionId === S.done ? { ...x, status: 'busy' } : x);
let send = async () => ({ sent: false, why: 'no agentsSender' });
try { send = O.agentsSender({ whiteboard: wb, status, beatMs: 60_000, now: () => clock, model: () => { modelCalls++; return chatOverview({ db: b.db, live: liveNow, now: NOW, mtime: txOf }); } }); } catch { /* each D check says it */ }
await t('D1 first round: POST /api/display/agents with the snapshot', async () => { const r1 = await send(); return [r1.sent && posts.length === 1 && posts[0].path === '/api/display/agents' && posts[0].body.chats.length === 7, JSON.stringify(r1)]; });
await t('D2 nothing changed and the heartbeat is not due (30 s): nothing is sent', async () => { clock += 30_000; const r2 = await send(); return !r2.sent && r2.why === 'unchanged' && posts.length === 1; });
await t('D3 a state changes: sent AT ONCE, not at the next heartbeat', async () => { liveNow = live2; clock += 1_000; const r3 = await send(); return r3.sent && r3.change && posts.length === 2; });
await t('D4 unchanged but 60 s have passed: the heartbeat is sent (the board greys after 2 min without one)', async () => { clock += 61_000; const r4 = await send(); return r4.sent && !r4.change && posts.length === 3; });
await t('D5 the board refuses (400 bad_snapshot): the reason is logged in status AND once in the activity log - never swallowed (T-L)', async () => {
  answer = { status: 400, json: { error: 'bad_snapshot', why: 'chats[3].owner' } }; liveNow = live; clock += 1_000;
  const r5 = await send(); await send();
  return [!r5.sent && /400 bad_snapshot chats\[3\]\.owner/.test(r5.why) && errs.filter(e => /bad_snapshot/.test(e)).length === 2 && acts.filter(a => a.outcome === 'error').length === 1, `${r5.why} · errs ${errs.length} · acts ${acts.filter(a => a.outcome === 'error').length}`];
});
await t('D6 a refused snapshot is tried again next round (the change is not marked sent)', () => posts.length === 5);
await t('D7 no answer from the service: «did not answer» with the error, a new reason → a new activity line', async () => {
  throws = new Error('fetch failed'); const r7 = await send();
  return !r7.sent && /did not answer.*fetch failed/.test(r7.why) && acts.filter(a => a.outcome === 'error').length === 2;
});
await t('D8 the board answers again: sent, and the activity log says it is back', async () => {
  throws = null; answer = { status: 200, json: { ok: true, chats: 7, changed: 1 } }; const r8 = await send();
  return r8.sent && acts.some(a => a.outcome === 'ok' && /again/.test(a.detail));
});
await t('D9 the whiteboard service is not running: no POST and no error (the board shows its own age)', async () => {
  up = false; const n = posts.length, e0 = errs.length; liveNow = live2; const r9 = await send();
  return !r9.sent && posts.length === n && errs.length === e0;
});
await t('D9b ... and nothing is computed for it: no overview, so no `claude agents` start and no queue read while the board is down', async () => {
  const c0 = modelCalls; await send(); await send(); const c1 = modelCalls; up = true;
  return [c1 === c0 && c0 > 0, `model calls ${c0} → ${c1}`];
});
await t('D10 a board that hangs: a second round while the first waits is «busy» at once - no second POST stacked behind it', async () => {
  let release; const hold = new Promise(r => { release = r; }); const seen = [];
  const s2 = O.agentsSender({ whiteboard: { svc: () => ({}), raw: async (p) => { seen.push(p); await hold; return { status: 200, json: { ok: true } }; } }, status, model: () => chatOverview({ db: b.db, live, now: NOW, mtime: txOf }) });
  // the second round is raced against 200 ms: a sender that stacks it behind the hung first one is a DUMP here, not a hung test
  const first = s2(); const t0 = Date.now();
  const second = await Promise.race([s2(), new Promise(r => setTimeout(() => r({ why: 'stacked behind the first send' }), 200))]); const quick = Date.now() - t0 < 200;
  release(); const r1 = await first; const third = await s2();
  return [second.why === 'busy' && quick && seen.length === 1 && r1.sent && third.why === 'unchanged', `${JSON.stringify(second)} · posts ${seen.length} · ${JSON.stringify(third)}`];
});
await t('D11 the send step never rejects into the gateway\'s timer - not even when the status log itself throws', async () => {
  const s3 = O.agentsSender({ whiteboard: { svc: () => ({}), raw: async () => { throw new Error('fetch failed'); } }, status: { error: () => { throw new Error('disk full'); }, activity: () => { throw new Error('disk full'); } },
    model: () => chatOverview({ db: b.db, live, now: NOW, mtime: txOf }) });
  let r; try { r = await s3(); } catch (e) { return [false, `rejected: ${e.message}`]; }
  return [r && r.sent === false && /disk full/.test(r.why), JSON.stringify(r)];
});
await t('D12 the board answers 200 but names a state it did not know (e9bc794 unknownStates): logged in status and once in the activity log', async () => {
  const e = [], a = [];
  const s4 = O.agentsSender({ whiteboard: { svc: () => ({}), raw: async () => ({ status: 200, json: { ok: true, chats: 7, changed: 0, unknownStates: ['parked'] } }) },
    status: { error: (k, msg) => e.push(msg), activity: (x) => a.push(x) }, beatMs: 0, model: () => chatOverview({ db: b.db, live, now: NOW, mtime: txOf }) });
  const r = await s4(); await s4();
  return [r.sent && e.filter(x => /did not know the state\(s\) parked/.test(x)).length === 2 && a.filter(x => x.outcome === 'error').length === 1, `${e.length} · ${a.length}`];
});
await t('D13 (25/11, release review R4) a whiteboard from before the word «owner» refuses the snapshot (400, «owner must be one of …»): said ONCE in plain words, and the same snapshot is not sent again', async () => {
  const e = [], a = [], sent = []; let ans = { status: 400, json: { error: 'bad_snapshot', why: 'chats[0].owner must be one of X | ChatGPT | chatten | systemet | -' } }, lv = live, tick = 0;
  const s5 = O.agentsSender({ whiteboard: { svc: () => ({}), raw: async (p, body) => { sent.push(body); return ans; } }, status: { error: (k, msg) => e.push(msg), activity: (x) => a.push(x) }, beatMs: 0, now: () => (tick += 1000),
    model: () => chatOverview({ db: b.db, live: lv, now: NOW, mtime: txOf }) });
  const r1 = await s5(), r2 = await s5(), r3 = await s5();                       // three rounds on the same snapshot
  const plain = /older than this Remote: it does not know the word «owner»/;
  const once = sent.length === 1 && !r1.sent && !r2.sent && !r3.sent && plain.test(r1.why) && e.filter(m => plain.test(m)).length === 3 && a.filter(z => z.outcome === 'error').length === 1 && !e.some(m => /bad_snapshot|must be one of/.test(m));
  lv = live2; const r4 = await s5();                                              // the snapshot changed: tried again (and refused again)
  ans = { status: 200, json: { ok: true, chats: 7, changed: 1 } }; lv = live; const r5 = await s5(), r6 = await s5();   // a newer board: accepted, and the heartbeat goes on
  return [once && sent.length === 4 && !r4.sent && r5.sent && r6.sent && a.some(z => /agents on the whiteboard again/.test(z.detail || '')), JSON.stringify({ posts: sent.length, errs: e.length, acts: a.map(z => z.outcome), r1: r1.why.slice(0, 60) })];
});
await t('D13 (25/11, re-read R5 5-A) ...the board is replaced by a newer one and the snapshot stays the SAME: it is tried again after 10 minutes - not never, and not at every round', async () => {
  const e = [], a = [], sent = []; let ans = { status: 400, json: { error: 'bad_snapshot', why: 'chats[0].owner must be one of X | ChatGPT | chatten | systemet | -' } }, clock = 1_000_000;
  const s = O.agentsSender({ whiteboard: { svc: () => ({}), raw: async (p, body) => { sent.push(body); return ans; } }, status: { error: (k, msg) => e.push(msg), activity: (x) => a.push(x) }, beatMs: 0, now: () => clock,
    model: () => chatOverview({ db: b.db, live, now: NOW, mtime: txOf }) });
  await s(); clock += 30_000; const quiet = await s();                           // refused, then the same snapshot 30 s later: not sent
  ans = { status: 200, json: { ok: true, chats: 7, changed: 1 } };               // the newer board: it would take the same snapshot
  clock += 5 * 60_000; const still = await s();                                  // 5 min later: still the refused one's wait
  clock += 5 * 60_000; const again = await s();                                  // past 10 min: tried again, and taken
  return [sent.length === 2 && !quiet.sent && !still.sent && again.sent && a.some(z => /agents on the whiteboard again/.test(z.detail || '')), JSON.stringify({ posts: sent.length, quiet: quiet.why?.slice(0, 40), again: again.sent })];
});
await t('D13 (25/11, re-read R5 5-B) ...a board that KNOWS «owner» and refuses another word in the same sentence is not called older: its own words are reported, and it is sent again', async () => {
  const e = [], sent = []; let tick = 0;
  const s = O.agentsSender({ whiteboard: { svc: () => ({}), raw: async (p, body) => { sent.push(body); return { status: 400, json: { error: 'bad_snapshot', why: 'chats[0].owner must be one of owner | ChatGPT | chatten | systemet | -' } }; } },
    status: { error: (k, msg) => e.push(msg), activity: () => {} }, beatMs: 0, now: () => (tick += 1000), model: () => chatOverview({ db: b.db, live, now: NOW, mtime: txOf }) });
  await s(); await s();
  return [sent.length === 2 && e.every(m => /refused the agents snapshot: 400 bad_snapshot chats\[0\]\.owner must be one of owner/.test(m)) && !e.some(m => /older than this Remote/.test(m)), `${sent.length} · ${e[0]}`];
});
await t('D13 ...any other 400 keeps its own words and is sent again at every round, as before', async () => {
  const e = [], sent = []; let tick = 0;
  const s6 = O.agentsSender({ whiteboard: { svc: () => ({}), raw: async (p, body) => { sent.push(body); return { status: 400, json: { error: 'bad_snapshot', why: 'chats[2].state must be a string' } }; } }, status: { error: (k, msg) => e.push(msg), activity: () => {} }, beatMs: 0, now: () => (tick += 1000),
    model: () => chatOverview({ db: b.db, live, now: NOW, mtime: txOf }) });
  await s6(); await s6();
  return [sent.length === 2 && e.every(m => /refused the agents snapshot: 400 bad_snapshot chats\[2\]\.state must be a string/.test(m)), `${sent.length} · ${e[0]}`];
});
await t('D14 (25/11) the board answers 200 but names an owner word it did not know (77c87f0 unknownOwners): logged like an unknown state, once in the activity log', async () => {
  const e = [], a = [];
  const s7 = O.agentsSender({ whiteboard: { svc: () => ({}), raw: async () => ({ status: 200, json: { ok: true, chats: 7, changed: 0, unknownOwners: ['owner'] } }) },
    status: { error: (k, msg) => e.push(msg), activity: (x) => a.push(x) }, beatMs: 0, model: () => chatOverview({ db: b.db, live, now: NOW, mtime: txOf }) });
  const r = await s7(); await s7();
  return [r.sent && e.filter(m => /did not know the owner word\(s\) owner - its cards show no owner for them/.test(m)).length === 2 && a.filter(z => z.outcome === 'error').length === 1, `${e.length} · ${a.length} · ${e[0]}`];
});

// --- X: the contract, against the BOARD's own validator (its code at 77c87f0)
/// every field the board keeps, compared with what was sent: [] = the contract agrees
function contractDiff(sent, clean, ver) {
  const out = [], eq = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const norm = (v) => (v == null ? null : String(v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim());
  if (clean.at !== sent.at) out.push('at');
  if (clean.liveKnown !== (sent.liveKnown !== false)) out.push('liveKnown');
  if (clean.postbudWorking !== sent.postbud.working) out.push('postbud.working');
  if (clean.postbudLastCheck !== sent.postbud.lastCheck) out.push('postbud.lastCheck');
  if (clean.unknownStates.length) out.push(`unknownStates ${clean.unknownStates}`);
  if ((clean.unknownOwners || []).length) out.push(`unknownOwners ${clean.unknownOwners}`);
  if (clean.actions.length !== sent.actions.length) out.push('actions.length');
  sent.actions.forEach((a, i) => { if (clean.actions[i]?.who !== (a.owner ?? a.who)) out.push(`actions[${i}].owner/who`); if (clean.actions[i]?.what !== norm(a.what)) out.push(`actions[${i}].what`); });
  if (clean.chats.length !== sent.chats.length) out.push('chats.length');
  sent.chats.forEach((c, i) => {
    const k = clean.chats[i] || {}, f = (n) => out.push(`chats[${i}].${n}`);
    for (const n of ['session8', 'state', 'owner', 'conversationAt', 'lastHook']) if (!eq(k[n], c[n])) f(n);
    for (const n of ['chat', 'agent', 'stateLabel', 'reason', 'next']) if (!eq(k[n], norm(c[n]))) f(n);
    if (!eq(k.pending, c.pending.count)) f('pending.count');
    if (!eq(k.flags, c.flags.map(norm))) f('flags');
    if (!eq(k.process, c.process)) f('process');
    if (!eq(k.approval, c.approval && { id: c.approval.id, risk: c.approval.risk, expires: c.approval.expires })) f('approval');
    if (!eq(k.task, c.task && { delivery: c.task.delivery, state: c.task.state })) f('task');
    const sum = norm(c.selfReport?.summary);
    if (!eq(k.selfReport, c.selfReport && { dot: c.selfReport.dot, at: c.selfReport.at, summary: sum?.length > 120 ? `${sum.slice(0, 119)}…` : sum })) f('selfReport');
  });
  return out;
}
const snapFull = () => O.agentsSnapshot(full());
await t('C12 the owner is the word «owner» on every card and action - the configured name (config.json ownerName) is in no field of what the board is sent, and the board knows every owner word', () => {
  const sent = snapFull(), raw = JSON.stringify(sent), words = [...new Set([...sent.chats.map(c => c.owner), ...sent.actions.flatMap(a => [a.owner, a.who])].filter(x => x != null))];
  const clean = NEWEST.cleanSnapshot(sent);
  return [!raw.includes(OWNER_NAME) && !raw.includes('Alex') && words.includes('owner') && words.every(w => NEWEST.OWNERS.includes(w) || /^ChatGPT \+ /.test(w)) && (clean.unknownOwners || []).length === 0,
    `owner words ${JSON.stringify(words)} · unknownOwners ${JSON.stringify(clean.unknownOwners || [])}`];
});
for (const [ver, B] of Object.entries(BOARDS)) {
  await t(`X1-${ver} the board's cleanSnapshot ACCEPTS the sender's snapshot (14 chats: every state the fixtures reach, approval, task, queue, discovered)`, () => {
    const sent = snapFull(), clean = B.cleanSnapshot(sent);
    return [clean.chats.length === 14 && new Set(sent.chats.map(c => c.state)).size >= 7, `states ${[...new Set(sent.chats.map(c => c.state))]}`];
  });
  await t(`X2-${ver} field by field, the board keeps exactly what was sent (chat, agent, state, stateLabel, reason, next, owner, times, selfReport, task, pending, approval, actions, postbud, flags, process)`, () => {
    const sent = snapFull(); const d = contractDiff(sent, B.cleanSnapshot(sent), ver); return [d.length === 0, d.join(', ') || 'no difference'];
  });
  await t(`X3-${ver} with the postbud beating, liveKnown false, and 230 chats (cut to 200 + 70 actions cut to 50): still accepted, field by field`, () => {
    b.postbudBeat();
    const a = O.agentsSnapshot(full()), c = O.agentsSnapshot(full({ live: null }));
    const base = full();
    const big = O.agentsSnapshot({ ...base, chats: Array.from({ length: 230 }, (_, i) => ({ ...base.chats[0], session: `${i.toString(16).padStart(8, '0')}-x` })), actions: Array.from({ length: 70 }, () => base.actions[0] || { who: 'owner', owner: 'owner', what: 'x' }) });
    const d = [...contractDiff(a, B.cleanSnapshot(a), ver), ...contractDiff(c, B.cleanSnapshot(c), ver), ...contractDiff(big, B.cleanSnapshot(big), ver)];
    return [d.length === 0 && a.postbud.working === true && B.cleanSnapshot(c).liveKnown === false && big.chats.length === 200 && JSON.stringify(big).length < 2 * 1024 * 1024, d.join(', ') || `big ${JSON.stringify(big).length} bytes`];
  });
  await t(`X4-${ver} every state word the sender can send is one the board knows (no «unknown» fallback needed)`, () => {
    const missing = STATES.map(s => s[0]).filter(s => !B.AGENT_STATES.includes(s)); return [missing.length === 0, missing.join(', ')];
  });
}

// --- H: over real HTTP - the real WhiteboardProxy, a stand-in service on 127.0.0.1:47396 doing what the board's route does
// (main.js: its secret or 401, POST only, the Mac host only; tools.js: cleanSnapshot -> 400 bad_snapshot or 200)
const SECRET = 'b9data-test-secret-' + process.pid;
const hits = [];
const server = http.createServer((req, res) => {
  let n = 0; const chunks = [];
  req.on('data', d => { n += d.length; chunks.push(d); });
  req.on('end', () => {
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const url = new URL(req.url, 'http://x'), auth = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    hits.push({ path: url.pathname, method: req.method, host: req.headers.host, auth: auth === SECRET, bytes: n });
    if (!['127.0.0.1:47396', 'localhost:47396'].includes(req.headers.host)) return reply(403, { error: 'host' });
    if (url.pathname !== '/api/display/agents') return reply(404, { error: 'not_found' });
    if (auth !== SECRET) return reply(401, { error: 'unauthorized' });
    if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    try { const snap = NEWEST.cleanSnapshot(JSON.parse(Buffer.concat(chunks).toString('utf8'))); reply(200, { ok: true, chats: snap.chats.length, changed: snap.chats.length }); }
    catch (e) { reply(e instanceof NEWEST.SnapshotError ? 400 : 500, { error: 'bad_snapshot', why: e.message }); }
  });
});
const listening = await new Promise(r => { server.once('error', (e) => r(e)); server.listen(47396, '127.0.0.1', () => r(null)); });
const svcDir = (secret, port, pid = process.pid) => { const d = mkdtempSync(join(tmpdir(), 'agents-wb-')); writeFileSync(join(d, 'service.json'), JSON.stringify({ pid, port, secret }), { mode: 0o600 }); return d; };
const realSender = (dir, e = [], a = []) => O.agentsSender({ whiteboard: new WhiteboardProxy(dir), status: { error: (k, msg) => e.push(msg), activity: (x) => a.push(x) }, model: () => full() });
await t('H1 over HTTP: the real proxy POSTs to 127.0.0.1 with the service\'s secret, and the newest board\'s validator takes all 14 chats (200)', async () => {
  if (listening) return [false, `port 47396: ${listening.code}`];
  const r = await realSender(svcDir(SECRET, 47396))();
  const h = hits.at(-1);
  return [r.sent && r.chats === 14 && h?.path === '/api/display/agents' && h.method === 'POST' && h.host === '127.0.0.1:47396' && h.auth, `${JSON.stringify(r)} · ${JSON.stringify(h)}`];
});
await t('H2 the wrong secret: the board answers 401 - logged with the code, nothing thrown', async () => {
  const e = []; const r = await realSender(svcDir('not-the-secret', 47396), e)();
  return [!r.sent && /401 unauthorized/.test(r.why) && e.some(x => /401/.test(x)), r.why];
});
await t('H3 the board is DOWN (its service.json names a process that is gone): no request at all, no error, at once', async () => {
  const before = hits.length, e = [], t0 = Date.now();
  const r = await realSender(svcDir(SECRET, 47396, 2 ** 22 - 1), e)();   // pid 4194303: above macOS's pid range, never alive
  return [!r.sent && r.why === 'no service' && hits.length === before && e.length === 0 && Date.now() - t0 < 500, `${JSON.stringify(r)} · ${Date.now() - t0} ms`];
});
await t('H4 the board\'s process lives but nothing listens on its port: refused at once (no hang), logged, nothing thrown', async () => {
  // a port nothing listens on: one the kernel picks (0), opened and closed - never the fixed 47397. Staging 65fdc62 (22/11): the
  // gateway of remote-agents-gateway.mjs, the port test just before, still held 47397 ~0.4 s after that test ended (its shutdown
  // closes the listener last), H4 came at ~0.2 s, and a listen without an error handler killed the whole test (EADDRINUSE)
  const s = http.createServer(); const port = await new Promise((r, j) => { s.once('error', j); s.listen(0, '127.0.0.1', () => r(s.address().port)); }); await new Promise(r => s.close(r));
  const e = [], t0 = Date.now(); const r = await realSender(svcDir(SECRET, port), e)(); const ms = Date.now() - t0;
  return [!r.sent && /did not answer/.test(r.why) && e.length === 1 && ms < 2000, `port ${port} · ${r.why} · ${ms} ms`];
});
await new Promise(r => server.close(r));
b.close?.();
console.log(`\n${fails.length ? `DUMPET ${fails.length}: ${fails.join(' ')}` : 'ALLE OK'} (remote-agents: #470/B9-data agents' status → whiteboard)`);
process.exit(fails.length ? 1 : 0);
