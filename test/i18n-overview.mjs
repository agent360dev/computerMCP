// #1199 D1: the chat overview (overview.js) and the panel's overview (panel-overview.js) speak English by default and Danish
// as a choice (CMCP_LANGUAGE / config.json `language`). The Danish text is the key (i18n.js), so:
//   1. STATIC   every L`…`/T('…') in the two files, and every table value they translate, has English (i18n-en-overview.js) with
//               the same number of values ({}), and no English text has Danish letters - also the branches no fixture reaches.
//   2. ENGLISH  over the situations the overview tests use (a real queue in a temp folder: working, hung, a question, an
//               approval, an answered question, a closed chat with a queue, a takeover, a failed delivery, a tool call, a
//               chat waiting in its window, chats the bridge does not know), the page, the voice, the board's snapshot,
//               every receipt form daReason knows, and the panel's overview in its variants: the texts are English, and
//               i18n.js missing() is empty afterwards.
//   3. DANISH   the same calls with CMCP_LANGUAGE=da give the texts the code wrote before #1199 (byte for byte where named).
//   4. The board's change key ignores the English clock words as it does the Danish ones.
// Isolated: CMCP_REMOTE_DIR / CMCP_STATE_DIR in a fresh folder under $TMPDIR before anything is imported; no network.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), SRC = join(ROOT, 'mcp-server', 'remote');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'i18n-ov-')));
const DIR = join(BASE, 'remote'), STATE = join(BASE, 'state'), PROJ = join(BASE, 'projects');
for (const d of [DIR, join(STATE, 'laase'), join(PROJ, 'p')]) mkdirSync(d, { recursive: true });
Object.assign(process.env, { CMCP_REMOTE_DIR: DIR, CMCP_STATE_DIR: STATE, CMCP_CLAUDE_PROJECTS: PROJ, CMCP_LANGUAGE: 'en' });
delete process.env.CMCP_MODE; delete process.env.CMCP_BACKGROUND;
const I = await import(join(SRC, 'i18n.js'));
const O = await import(join(SRC, 'overview.js'));
const P = await import(join(SRC, 'panel-overview.js'));
const { permissionModel } = await import(join(SRC, 'permissions.js'));
const { Bridge } = await import(join(SRC, 'bridge.js'));

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s+/g, ' ').slice(0, 400) : ''}`); if (!c) fails.push(l); };
const DANISH = /[æøåÆØÅ]/;

// ---------- 1. static: every key in the two files ----------
/// The keys a source passes to L`…` and T('…'): a template's text with each ${…} as {} (nested templates skipped), a quoted
/// T argument as written. Line comments are skipped.
function keysOf(src) {
  const keys = [];
  const isId = (ch) => /[A-Za-z0-9_$.]/.test(ch || '');
  const unesc = (s) => s.replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t' }[c] ?? c));
  const skipStr = (i) => { const q = src[i]; i++; while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; else if (q === '`' && src[i] === '$' && src[i + 1] === '{') i = skipExpr(i + 2) - 1; i++; } return i + 1; };
  const skipExpr = (i) => { let depth = 1; while (i < src.length) { const c = src[i]; if (c === '\'' || c === '"' || c === '`') { i = skipStr(i); continue; } if (c === '{') depth++; else if (c === '}') { depth--; if (!depth) return i + 1; } i++; } return i; };
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e; continue; }
    if (src[i] === 'L' && src[i + 1] === '`' && !isId(src[i - 1])) {
      let j = i + 2, key = '';
      while (j < src.length && src[j] !== '`') {
        if (src[j] === '\\') { key += src.slice(j, j + 2); j += 2; continue; }
        if (src[j] === '$' && src[j + 1] === '{') { key += '{}'; j = skipExpr(j + 2); continue; }
        key += src[j++];
      }
      keys.push(unesc(key));
    } else if (src[i] === 'T' && src[i + 1] === '(' && (src[i + 2] === '\'' || src[i + 2] === '"') && !isId(src[i - 1])) {
      const e = skipStr(i + 2); keys.push(unesc(src.slice(i + 3, e - 1)));
    }
  }
  return keys;
}
/// The Danish values of a table the code translates where it uses it (T(TABLE[k])): `const NAME = {…}` or `[…]`.
function tableOf(src, name, pick = /:\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g) {
  const a = src.indexOf(`const ${name} = `); if (a < 0) return null;
  const open = src[a + name.length + 9], close = open === '{' ? '};' : '];', b = src.indexOf(close, a);
  return [...src.slice(a, b).matchAll(pick)].map(m => m[1].slice(1, -1).replace(/\\'/g, '\''));
}
const ovSrc = readFileSync(join(SRC, 'overview.js'), 'utf8'), pSrc = readFileSync(join(SRC, 'panel-overview.js'), 'utf8');
const tables = { DA_STATE: tableOf(ovSrc, 'DA_STATE'), DA_ERR: tableOf(ovSrc, 'DA_ERR'), KIND: tableOf(ovSrc, 'KIND'), PERM_NAME: tableOf(ovSrc, 'PERM_NAME'),
  PERM_DA: tableOf(ovSrc, 'PERM_DA', /\[\s*('[^']*'),\s*'var/g), MAC: tableOf(pSrc, 'MAC', /(?:name|path): ('(?:[^'\\]|\\.)*')/g) };
const tableKeys = [...O.STATES.flatMap(([, l, d]) => [l, d]), ...Object.values(O.QUEUE_STEP), ...Object.values(tables).flat()];
const keys = [...new Set([...keysOf(ovSrc), ...keysOf(pSrc), ...tableKeys])];
check('static: the tables the code translates where it uses them are found in the source (DA_STATE 9, DA_ERR 9, KIND 4, PERM_NAME 4, PERM_DA 5, MAC 4)',
  Object.entries({ DA_STATE: 9, DA_ERR: 9, KIND: 4, PERM_NAME: 4, PERM_DA: 5, MAC: 4 }).every(([k, n]) => tables[k]?.length === n), JSON.stringify(Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v?.length]))));
check(`static: ${keys.length} distinct Danish texts in overview.js and panel-overview.js (more than 250 - the scanner reads the files)`, keys.length > 250, keys.length);
const noEnglish = keys.filter(k => !I.hasEnglish(k));
check('static: every one of them has English (i18n-en-overview.js)', noEnglish.length === 0, noEnglish.join(' | '));
const dictSrc = readFileSync(join(SRC, 'i18n-en-overview.js'), 'utf8');
const entries = [...dictSrc.matchAll(/^\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"):/gm)].map(m => m[1].slice(1, -1).replace(/\\(.)/g, '$1'));
const stale = entries.filter(k => !keys.includes(k));
check(`static: every one of the ${entries.length} entries in i18n-en-overview.js is a text the two files use (none left behind by an edit)`, entries.length === keys.length && stale.length === 0, stale.join(' | '));
const enOf = (k) => { const n = k.split('{}').length - 1; return { n, en: I.L(k.split('{}'), ...Array(n).fill('§')) }; };
const badCount = keys.filter(k => I.hasEnglish(k)).filter(k => { const { n, en } = enOf(k); return (en.match(/§/g) || []).length !== n || /\{\}/.test(en); });
check('static: each English text takes exactly the values its Danish key takes (same number of {})', badCount.length === 0, badCount.join(' | '));
const danishInEn = keys.filter(k => I.hasEnglish(k) && DANISH.test(enOf(k).en));
check('static: no English text has Danish letters', danishInEn.length === 0, danishInEn.map(k => enOf(k).en).join(' | '));

// ---------- the fixture: a real queue in a temp folder (as test/remote-overview.mjs), chat text in English ----------
const NOW = Date.now(), MIN = 60_000;
const id = (n) => `${String(n).repeat(8).slice(0, 8)}-aaaa-4bbb-8ccc-00000000000${n}`;
const xid = (n) => `f00000${n}-aaaa-4bbb-8ccc-0000000000${n}`;   // n: two digits - an 8-character prefix of its own
const b = new Bridge(DIR);
const S = { work: id(1), hung: id(2), needs: id(3), stuck: id(4), waiting: id(5), done: id(6), idle: id(7), appr: id(8), answered: id(9),
  fail: xid(10), tool: xid(11), toolhung: xid(12), await: xid(13), stuck2: xid(17), oldq: xid(18) };
for (const [k, sid] of Object.entries(S)) b.register({ agent: 'claude', sessionId: sid, label: `chat-${k}`, transcript: `/tx/${k}`, waitMinutes: 0 });
const tx = { work: NOW - 30_000, hung: NOW - 25 * MIN, needs: NOW - 5 * MIN, stuck: NOW - 40 * MIN, waiting: NOW - 5 * MIN, done: NOW - 3 * MIN, idle: NOW - 300 * MIN,
  appr: NOW - 2 * MIN, answered: NOW - 9 * MIN, fail: NOW - 4 * MIN, tool: NOW - 25 * MIN, toolhung: NOW - 25 * MIN, await: NOW - 6 * MIN, newbusy: NOW - 60_000, cx: NOW - 8 * MIN };
const mtime = (f) => tx[String(f || '').split('/').pop()] ?? null;
// The board's clock (overview.js stamp): the time alone on the same day, the date in front on another day. tx.hung is 25 min back, so
// between 00.00 and 00.25 it is yesterday, and the expected text follows the same rule (staging 7/12 00.08 went red on a fixed «at 23.43»).
const hm = (t) => new Date(t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
const dm = (t) => `${new Date(t).getDate()}.${new Date(t).getMonth() + 1}.`;
const dayOf = (t, now = NOW) => (new Date(t).toDateString() === new Date(now).toDateString() ? '' : `${dm(t)} `);
const toolOf = (f) => ({ tool: { name: 'Agent', at: NOW - 100 * MIN }, toolhung: { name: 'Bash', at: NOW - 180 * MIN } }[String(f || '').split('/').pop()] || null);
b.enqueue({ agent: 'claude', sessionId: S.needs, body: '**X · 🟡 your choice**\nShall I run it?', doorbell: true });
b.enqueue({ agent: 'claude', sessionId: S.done, body: '**X · 🟢 done**\nIt is done.', doorbell: true });
b.enqueue({ agent: 'claude', sessionId: S.work, body: '**X · 🟡 your choice**\nA or B?', doorbell: true });
b.send({ sessionId: S.stuck, instruction: 'for a closed chat' });
b.send({ sessionId: S.stuck2, instruction: 'for another closed chat' });
b.enqueue({ agent: 'claude', sessionId: S.oldq, body: 'Which of the two do you want?', doorbell: true });
b.send({ sessionId: S.waiting, instruction: 'for a busy chat' });
b.reportTurn({ agent: 'claude', sessionId: S.appr, body: 'May I?\n```cmcp-approval\n{"action":"Harmless test","risk":"low","why":"test"}\n```' });
b.enqueue({ agent: 'claude', sessionId: S.answered, body: 'Shall I send the mail?', doorbell: true });
await new Promise(r => setTimeout(r, 5));
b.send({ sessionId: S.answered, instruction: 'Yes, send it.' });
const df = b.send({ sessionId: S.fail, instruction: 'a delivery that failed' });
b.db.prepare("UPDATE deliveries SET status = 'failed', error = 'codex not installed' WHERE id = ?").run(df.id ?? df.delivery?.id ?? b.db.prepare('SELECT MAX(id) id FROM deliveries').get().id);
const UNREG = xid(14);   // a delivery waiting for a session that is no longer registered
b.db.prepare("INSERT INTO deliveries (agent, session_id, instruction, status, created_at) VALUES ('claude', ?, 'left behind', 'pending', ?)").run(UNREG, NOW - 3 * MIN);
const NEWBUSY = xid(15), CX = xid(16);
const live = [{ sessionId: S.work, pid: 11, kind: 'interactive', status: 'busy' }, { sessionId: S.hung, pid: 12, kind: 'interactive', status: 'busy' },
  { sessionId: S.waiting, pid: 15, kind: 'interactive', status: 'busy' }, { sessionId: S.needs, pid: 13, kind: 'interactive', status: 'idle' },
  { sessionId: S.done, pid: 16, kind: 'interactive', status: 'idle' }, { sessionId: S.appr, pid: 18, kind: 'interactive', status: 'idle' },
  { sessionId: S.answered, pid: 19, kind: 'interactive', status: 'idle' }, { sessionId: S.fail, pid: 20, kind: 'interactive', status: 'idle' },
  { sessionId: S.tool, pid: 21, kind: 'interactive', status: 'busy' }, { sessionId: S.toolhung, pid: 22, kind: 'interactive', status: 'busy' },
  { sessionId: S.await, pid: 23, kind: 'interactive', status: 'waiting' }, { sessionId: NEWBUSY, pid: 24, kind: 'interactive', status: 'busy', name: 'new-busy' }];
const discovered = [{ agent: 'claude', sessionId: NEWBUSY, cwd: '/x/proj', transcript: '/tx/newbusy', lastActivity: NOW - MIN },
  { agent: 'codex', sessionId: CX, cwd: '/x/cx', transcript: '/tx/cx', lastActivity: NOW - 8 * MIN }];
// a takeover: a NEW chat whose first prompt takes over the stuck one (the takeover wording is the prompt's own - input, not output)
writeFileSync(join(PROJ, 'p', 'bbbbbbbb-0000-4000-8000-000000000001.jsonl'), JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: `Overtag fra ${S.stuck.slice(0, 8)}: fortsæt projektet.` }] } }) + '\n');
const succ = O.successorsFrom({ root: PROJ });

// every receipt form daReason / daWhy turn into everyday words (the bridge's English receipts)
const ERRS = ['rate_limit', 'overloaded', 'authentication_failed', 'oauth_org_not_allowed', 'billing_error', 'invalid_request', 'model_not_found', 'server_error', 'max_output_tokens', 'something_new'];
const RECEIPTS = [
  'wake not delivered: no route', 'woken 13:42 (wake 1 of 3): the chat did not start a turn within 90 s - it is woken again',
  'woken 13:42:10 (wake 3 of 3): the chat did not start a turn within 90 s - no more wakes: the owner writes in the chat',
  'the chat is closed and Terminal access is off', 'the chat is idle and Terminal access is off', 'the chat is closed - the postbud continues it',
  'the chat is idle - the postbud wakes it', 'the chat is closed and the postbud is not running - the gateway starts it',
  'the chat is idle and the postbud is not running - the gateway starts it', 'the chat is not open and the postbud is not running',
  'the chat is idle and has no Computer MCP mod, and the postbud is not running', 'its mod takes it within seconds',
  'the chat is working - it enters when the current turn ends', 'the chat hit a short API rate limit (429) - it is tried again at 13:42',
  'the chat hit its usage limit - it waits until the reset at 14:00', 'Codex chat: waits until it is not open in a window', 'nothing started it',
  'handed over 3 times, and each turn ended on an API error (usage credits, no reset time) before the chat answered - not tried again',
  ...ERRS.map(e => `handed over 3 times, and each turn ended on an API error (${e}) before the chat answered - not tried again`),
  'handed over 2 times, and each turn ended on an API error (overloaded) before the chat started on it - not tried again',
  'given back 3 times after an API error - not let in again',
  "handed over, but the chat's turn ended on an API error (overloaded) before it answered - back in line; it is tried again at 13:42 (attempt 1 of 3)",
  "handed over and entered, but the chat's turn ended on an API error (server_error) before it started on it - back in line; it is tried again at 13:50",
  "handed over, but the chat's turn ended on an API error (rate_limit) before it answered - back in line; it waits for the usage-limit reset at 15:00",
  "handed over and entered, but the chat's turn ended on an API error (rate_limit) before it started on it - back in line; it waits for the usage-limit reset at 15:00",
  'Emergency STOP: the yes no longer holds', 'gammel levering, godkend eller afvis: #5 was sent 24/11 09:15, over 6 h ago, to x',
  'queued for 6 min: the chat is idle - the postbud wakes it', 'queued for 6 min: something new',
  'delivered 13:42 (via mod) but the chat showed no sign of starting within 10 min',
  "the chat's mod took it 13:42, but it has not entered for 15 min (it waits in the chat's prompt queue) - it is given back",
  "the chat's mod took it 13:42, but it has not entered for 15 min - it is given back", "the chat's mod held it for 20 min and it did not enter",
  'it waits for delivery #4, which is blocked', 'it waits for delivery #4, which is withdrawn', 'it waits for delivery #4, which is weird',
  'the postbud reopened chat-x at 13:42, but it did not appear among the running chats',
  'chat-x is closed and could not be reopened (folder /x does not exist) - not delivered', 'chat-x is closed and could not be reopened (folder is not known) - not delivered',
  'chat-x is closed and could not be reopened (3 tries, last 13:42) - not delivered', 'chat-x is closed and could not be reopened (other) - not delivered',
  'it was handed to the old session abc12345 before it stopped (started on it)', 'it was handed to the old session abc12345 before it stopped (names delivery #4)',
  'it was handed to the old session abc12345 before it stopped (other)',
  'the chat started on it, then its turn ended on an API error (rate_limit) - after the reset (15:00) continue it', 'the chat started on it, then its turn ended on an API error (overloaded) - continue it',
  'approval apr_1: the hand-over did not complete', 'approval apr_1 is expired - not handed over', 'approval apr_1 is used - not handed over',
  'its chat process ended before the prompt entered', 'queued in its chat, never entered before the chat process ended', 'the prompt did not enter',
  'Computer MCP hand-off revoked', 'submit failed: x', 'Remote closed before hand-over', 'codex exited 2', 'codex not installed', 'the Codex chat is open in a window',
  'something no form knows'];

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const PROBE_OLD = NOW - 20 * MIN;
const perms = [
  permissionModel({ probe: { accessibility: true, screenRecording: false, at: NOW, byPanel: { ok: true, parent: 'panel' } }, terminalUntil: NOW + MIN, now: NOW }),
  permissionModel({ probe: { accessibility: true, screenRecording: true, at: PROBE_OLD, byPanel: { ok: true, parent: 'panel' } }, now: NOW }),
  permissionModel({ tcc: { mismatch: true, services: ['Accessibility', 'ScreenCapture'], granted: 'abcdef1234', running: '1234567890' }, now: NOW }),
  permissionModel({ now: NOW })];
const sts = [
  { permissionsProbe: { accessibility: true, screenRecording: false, at: NOW, byPanel: { ok: true, parent: 'panel' } } },
  { permissionsProbe: { accessibility: true, screenRecording: false, at: PROBE_OLD, byPanel: { ok: true, parent: 'panel' } } },
  { permissions: { mismatch: true, services: ['Accessibility', 'ScreenCapture'], granted: 'abcdef1234', running: '1234567890' } },
  {}, { permissionsProbe: { error: 'the probe timed out', byPanel: { ok: true } } }, { permissionsProbe: { accessibility: true, byPanel: { ok: false, parent: 'Terminal' } } },
  { permissionsProbe: { accessibility: true, byPanel: { ok: false } } }];
const INDEX = "const IKON_NAVNE = new Set([STATUS_IKON_ID, 'dk.agent360.computer-mcp.remote', 'Remote'])";

/// Everything the two files say, in the language set now.
function situations() {
  const o = { at: NOW };
  const opts = { db: b.db, live, now: NOW, mtime, toolOf, successorOf: succ, discovered };
  o.m = O.chatOverview(opts);
  o.abs = O.chatOverview({ ...opts, absolute: true });
  // two days on: the date branch at any time of day - NOW + 24 h is the same calendar day on the autumn night the clocks go back
  // (a 25-h day, 00.25-01.00; review 7/12, N4)
  o.absNext = O.chatOverview({ ...opts, absolute: true, now: NOW + 48 * 60 * MIN });
  o.unknown = O.chatOverview({ db: b.db, live: null, now: NOW, mtime, toolOf });
  o.later = O.chatOverview({ ...opts, now: NOW + 3 * 24 * 60 * MIN });   // clocks over 48 h and an old question in a closed chat
  o.att = O.attentionOf(o.m);
  o.speech = O.queueSpeech(o.m, { now: NOW }); o.speechU = O.queueSpeech(o.unknown, { now: NOW });
  o.actionsOf = o.m.chats.map(c => O.queueAction(c));
  o.html = O.overviewHtml(o.m, { perm: perms[0] }); o.htmlU = O.overviewHtml(o.unknown, { perm: perms[1] });
  o.permHtml = perms.map(p => O.permissionsHtml(p, NOW, esc));
  o.snap = O.agentsSnapshot(o.m);
  o.big = O.agentsSnapshot({ ...o.m, chats: Array.from({ length: 201 }, (_, i) => ({ ...o.m.chats[0], session: `${String(i).padStart(8, '0')}-x` })) }).actions[0].what;
  o.waited = [10_000, 12 * MIN, 120 * MIN, 125 * MIN, 3 * 24 * 60 * MIN].map(x => O.queueWaited(NOW - x, NOW));
  o.receipts = RECEIPTS.map((r, i) => O.daReason(r, i % 2 ? 7 : null));
  const ctx = (over = {}) => ({ st: { terminalUntil: NOW + 3600_000, clients: [{ name: 'ChatGPT', scopes: ['read', 'execute'] }] }, remote: { hold: null }, ...over });
  const pov = (over) => P.panelOverview({ db: b.db, live, now: NOW, mtime, config: { postbud: { onDemand: true } }, indexSource: INDEX, locks: [], env: {}, codexInstalled: true, ...ctx(over) });
  o.panel = [pov(), pov({ remote: { hold: 'the gateway is stopped' } }), pov({ remote: { hold: '' } }), pov({ st: { terminalUntil: 0, clients: [{ name: 'ChatGPT', scopes: ['read', 'execute'] }] } }),
    pov({ st: { terminalUntil: NOW + MIN, clients: [{ name: 'ChatGPT', scopes: ['read'] }] } }), pov({ st: { terminalUntil: NOW + MIN, clients: [] } }),
    pov({ offMarker: true }), pov({ config: { postbud: { onDemand: false } } }), pov({ live: null })];
  const facts = (over) => ({ registered: true, agent: 'claude', process: 'idle', mod: false, pending: 0, transcriptKnown: true, heldOpen: [], ...over });
  const c0 = { up: true, hold: null, terminalOn: true, scopes: new Set(['read', 'execute']), postbudAlive: false, onDemand: true, offMarker: false, liveKnown: true, codexInstalled: true };
  o.may = [[facts(), c0], [facts({ pending: 5 }), c0], [facts({ agent: 'codex' }), { ...c0, codexInstalled: false }], [facts({ agent: 'codex', heldOpen: [111, 222] }), c0],
    [facts({ agent: 'codex' }), c0], [facts({ process: 'busy' }), c0], [facts({ mod: true }), c0], [facts({ process: 'none' }), { ...c0, postbudAlive: true }],
    [facts(), { ...c0, postbudAlive: true }], [facts(), { ...c0, onDemand: false }], [facts(), { ...c0, onDemand: false, offMarker: true }], [facts(), { ...c0, liveKnown: false }],
    [facts({ transcriptKnown: false }), c0], [facts({ registered: false }), c0], [facts(), { ...c0, terminalOn: false }]].map(([c, x]) => P.chatPermissions(c, x));
  o.macos = sts.map(st => P.macosPart(st, NOW));
  o.apps = [];
  for (const mode of ['allow', 'ask', 'readonly']) for (const bg of [undefined, '1']) {
    process.env.CMCP_MODE = mode; if (bg) process.env.CMCP_BACKGROUND = bg; else delete process.env.CMCP_BACKGROUND;
    o.apps.push(P.appsPart({ env: bg ? { CMCP_BACKGROUND: bg } : {}, indexSource: mode === 'ask' ? '' : INDEX, locks: [] }));
  }
  delete process.env.CMCP_MODE; delete process.env.CMCP_BACKGROUND;
  return o;
}
/// The texts the two files write themselves (chat-written text - summaries, instructions, names - left out: it is data)
function ownTexts(o) {
  const t = [];
  for (const m of [o.m, o.abs, o.unknown, o.later]) {
    for (const c of m.chats) t.push(c.stateLabel, c.reason, c.next, ...c.flags);
    for (const a of m.actions) t.push(a.who, a.what);
  }
  for (const a of o.att) t.push(a.line);
  for (const s of [o.speech, o.speechU]) {
    t.push(s.sentence, s.short, s.queue.unknown.why || '');
    for (const w of s.queue.waiting_for_owner) t.push(w.state, w.what, w.waiting || '', w.action);
    for (const r of s.queue.running) t.push(r.state, r.step || '', r.line, r.next);
  }
  t.push(...o.actionsOf, o.big, ...o.waited, ...o.receipts);
  for (const h of [o.html, o.htmlU, ...o.permHtml]) t.push(h.replace(/<style>[\s\S]*?<\/style>/, ''));
  for (const p of o.panel) {
    t.push(p.chats.activeRule, ...p.chats.list.map(c => c.stateLabel));
    for (const c of p.chats.list) for (const k of ['see', 'send', 'wake']) t.push(c.may[k].why);
    for (const c of p.chats.list) if (c.queue) t.push(c.queue.line, c.queue.action, c.queue.next);
  }
  for (const m of o.may) for (const k of ['see', 'send', 'wake']) t.push(m[k].why);
  for (const m of o.macos) { t.push(m.attribution.why); for (const r of m.rows) t.push(r.name, r.says, r.fix, r.settingsPath); }
  for (const a of o.apps) { for (const r of a.rules) t.push(r.label, r.why); t.push(a.others.label, a.others.why, a.backgroundWhy, a.inUseWhy, a.sessionYes.why, a.remote.why); }
  return t.map(x => String(x ?? ''));
}

// ---------- 2. English ----------
const before = I.missing().length;
const en = situations();
const st = (m, k) => m.chats.find(c => c.session === (S[k] || k));
const own = ownTexts(en);
check('english: the situations ran (15 registered chats + 2 discovered ones, every receipt form, 9 panel variants)', en.m.chats.length === 17 && en.receipts.length === RECEIPTS.length && en.panel.length === 9, en.m.chats.length);
check('english: i18n.js missing() is empty after every situation - no text was shown in Danish for want of English', I.missing().length === 0 && before === 0, I.missing().join(' | '));
const danishOwn = own.filter(x => DANISH.test(x));
check('english: none of the texts the two files write has a Danish letter', danishOwn.length === 0, danishOwn.slice(0, 5).join(' | '));
const exactEn = [
  ['state label', st(en.m, 'needs').stateLabel, 'NEEDS YOU'],
  ['working', st(en.m, 'work').reason, 'the process is working, the conversation was written 1 min ago'],
  ['working, its next step', st(en.m, 'work').next, 'the chat itself'],
  ['a working chat with a delivery waiting', st(en.m, 'waiting').next, 'the chat itself · 1 waiting until the turn ends'],
  ['hung', st(en.m, 'hung').reason, 'the process says "working", but the conversation has not been written for 25 min - hung?'],
  ['hung, absolute (the board)', st(en.abs, 'hung').reason, `the process says "working", but the conversation was last written ${dayOf(tx.hung)}at ${hm(tx.hung)} - hung?`],
  ['hung, absolute, two days later (the board shows the date)', st(en.absNext, 'hung')?.reason, `the process says "working", but the conversation was last written ${dm(tx.hung)} at ${hm(tx.hung)} - hung?`],
  ['a tool call that runs', st(en.m, 'tool').reason, 'the process is working: the tool call Agent has been running for 100 min, the conversation is written when it is done'],
  ['a tool call over 2 h', st(en.m, 'toolhung').reason, 'possibly hung (tool call for 3 h): Bash has not answered, and the conversation has not been written for 25 min'],
  ['a question', st(en.m, 'needs').next, 'owner: answer the chat'],
  ['an approval', st(en.m, 'appr').next, 'owner: approve or reject the exact action'],
  ['waits in its window', st(en.m, 'await').reason, 'the chat is waiting for you in its window: a permission or an answer'],
  ['a failed delivery (daReason)', st(en.m, 'fail').reason, 'Codex is not installed'],
  ['a failed delivery, next', st(en.m, 'fail').next, 'decide on the delivery'],
  ['the voice\'s action for a chat waiting in its window', O.queueAction(st(en.m, 'await')), 'answer in the chat'],
  ['a discovered busy chat', en.m.chats.find(c => c.session === NEWBUSY).reason, 'the process is working, the conversation was written 1 min ago · not registered in the bridge'],
  ['a discovered Codex chat', en.m.chats.find(c => c.session === CX).reason, 'codex conversation: the process cannot be seen, the conversation was written 8 min ago · not registered in the bridge'],
  ['the takeover: move, never wake', st(en.m, 'stuck').next, 'move the deliveries to the new chat (ChatGPT sends them there) - do NOT wake the old one'],
  ['the takeover flag', st(en.m, 'stuck').flags.find(f => /^taken over/.test(f)) || '', 'taken over by bbbbbbbb (NOT registered in the bridge) - do not wake it'],
  ['the takeover comes first in the action queue', en.m.actions.find(a => a.owner === 'ChatGPT' && a.who === 'ChatGPT + owner')?.what || '', `chat-stuck: 1 delivery(ies) are waiting for a session that was taken over by bbbbbbbb - move them to the new chat BEFORE the postbud is repaired`],
  ['a delivery left at an unregistered session', en.m.actions[0].what, `delivery #${b.db.prepare('SELECT id FROM deliveries WHERE session_id = ?').get(UNREG).id} waits at ${UNREG.slice(0, 8)}, which is no longer registered - send it again to the chat that leads the project`],
  ['the board\'s 200 limit', en.big, '1 chat(s) over the board\'s limit of 200 are not shown (the least urgent)'],
  ['durations', en.waited.join(' | '), 'under 1 min | 12 min | 2 h | 2 h 5 min | 3 days'],
  ['an old question in a closed chat, days later', (st(en.later, 'oldq').flags.find(f => /^unanswered/.test(f)) || '').replace(/asked .* - /, 'asked X - '), 'unanswered question, asked X - the chat is closed'],
  ['a queue no postbud checks', en.m.actions.find(a => a.who === 'owner' && /postbud/.test(a.what))?.what, 'The postbud is not checking the queue (last never) - 2 delivery(ies) to 2 chat(s) cannot be woken (after the move above)'],
  ['a closed chat with a queue', st(en.m, 'stuck2').reason, 'the chat is closed, and the postbud is not checking the queue'],
  ['the voice\'s count line (the discovered Codex chat is «unknown»)', en.speech.short, '9 waiting for you · 5 running · 1 unknown · 2 inactive'],
  ['the voice with an unreadable process list', en.speechU.sentence.match(/; \d+ unknown - the process list could not be read; /)?.[0] || '', `; ${en.speechU.queue.unknown.count} unknown - the process list could not be read; `],
  ['a 429', O.daReason('the chat hit a short API rate limit (429) - it is tried again at 13:42'), 'short rate limit (429), trying again at 13.42'],
  ['an API error on login', O.daReason(RECEIPTS.find(r => r.includes('(authentication_failed)'))), 'error from the API (the login does not work): went in 3 times without an answer - log in again with /login in the chat, then send it again'],
  ['an unknown receipt', O.daReason('something no form knows', 7), 'delivery #7 is stuck - ChatGPT can see the details'],
  ['the panel: a permission\'s name and path', `${en.macos[0].rows[0].name} · ${en.macos[0].rows[0].settingsPath}`, 'Accessibility · System Settings › Privacy & Security › Accessibility'],
  ['the panel: says', en.macos[0].rows[0].says, 'on - measured in the panel\'s own Computer MCP process'],
  ['the panel: the never rule', en.apps[0].rules[0].label, 'Never'],
  ['the panel: nothing can start a chat', en.may[9].wake.why, 'Nothing can start the chat now: no mod, the postbud is not running, and postbud on demand is off.'],
  ['the panel: an unregistered chat', en.panel[0].chats.list.find(c => !c.registered)?.stateLabel, 'NOT REGISTERED'],
];
for (const [what, got, want] of exactEn) check(`english: ${what}`, got === want, `got «${got}» want «${want}»`);
check('english: the page has an English title, action queue and legend - and none of the Danish words', /<title>Chat overview<\/title>/.test(en.html) && /Action queue, most important first/.test(en.html)
  && /What the states mean/.test(en.html) && !/Handlingskø|Chat-overblik|Hvorfor|Målt /.test(en.html + en.permHtml.join('')), en.html.match(/<title>.*?<\/title>/)?.[0]);
check('english: every receipt form is said in its own words (none falls back to «is stuck» except the unknown one)', en.receipts.filter(r => /is stuck - ChatGPT can see the details/.test(r)).length === 1, en.receipts.filter(r => /is stuck/.test(r)).join(' | '));

// ---------- 3. Danish: the texts as the code wrote them before #1199 ----------
process.env.CMCP_LANGUAGE = 'da';
const da = situations();
const exactDa = [
  ['state label', st(da.m, 'needs').stateLabel, 'KRÆVER DIG'],
  ['working', st(da.m, 'work').reason, 'processen arbejder, samtalen skrevet for 1 min siden'],
  ['a working chat with a delivery waiting', st(da.m, 'waiting').next, 'chatten selv · 1 venter til turen slutter'],
  ['hung', st(da.m, 'hung').reason, 'processen siger «arbejder», men samtalen er ikke skrevet i 25 min - hængt?'],
  ['hung, absolute (the board)', st(da.abs, 'hung').reason, `processen siger «arbejder», men samtalen er ikke skrevet siden ${dayOf(tx.hung)}kl. ${hm(tx.hung)} - hængt?`],
  ['hung, absolute, two days later (the board shows the date)', st(da.absNext, 'hung')?.reason, `processen siger «arbejder», men samtalen er ikke skrevet siden ${dm(tx.hung)} kl. ${hm(tx.hung)} - hængt?`],
  ['a tool call that runs', st(da.m, 'tool').reason, 'processen arbejder: værktøjskaldet Agent har kørt i 100 min, samtalen skrives, når det er færdigt'],
  ['a tool call over 2 h', st(da.m, 'toolhung').reason, 'muligvis hængt (værktøjskald i 3 t): Bash har ikke svaret, og samtalen er ikke skrevet i 25 min'],
  ['an approval', st(da.m, 'appr').next, 'ejeren: godkend eller afvis den præcise handling'],
  ['waits in its window', st(da.m, 'await').reason, 'chatten venter på dig i sit vindue: en tilladelse eller et svar'],
  ['the voice\'s action for a chat waiting in its window', O.queueAction(st(da.m, 'await')), 'svar i chatten'],
  ['a discovered busy chat', da.m.chats.find(c => c.session === NEWBUSY).reason, 'processen arbejder, samtalen skrevet for 1 min siden · ikke registreret i broen'],
  ['the takeover flag', st(da.m, 'stuck').flags.find(f => /^overtaget/.test(f)) || '', 'overtaget af bbbbbbbb (IKKE registreret i broen) - væk den ikke'],
  ['the takeover comes first in the action queue', da.m.actions.find(a => a.who === 'ChatGPT + ejeren')?.what || '', 'chat-stuck: 1 levering(er) ligger til en session, der er overtaget af bbbbbbbb - flyt dem til den nye chat FØR postbuddet repareres'],
  ['an old question in a closed chat, days later', (st(da.later, 'oldq').flags.find(f => /^ubesvaret/.test(f)) || '').replace(/fra .* - /, 'fra X - '), 'ubesvaret spørgsmål fra X - chatten er lukket'],
  ['a queue no postbud checks', da.m.actions.find(a => a.who === 'owner' && /Postbuddet/.test(a.what))?.what, 'Postbuddet tjekker ikke køen (sidst aldrig) - 2 levering(er) til 2 chat(s) kan ikke vækkes (efter flytningen ovenfor)'],
  ['the board\'s 200 limit', da.big, '1 chat(s) over tavlens grænse på 200 er ikke vist (de mindst presserende)'],
  ['durations', da.waited.join(' | '), 'under 1 min | 12 min | 2 t | 2 t 5 min | 3 døgn'],
  ['the voice\'s count line (the discovered Codex chat is «ukendt»)', da.speech.short, '9 venter på dig · 5 kører · 1 ukendt · 2 inaktive'],
  ['a 429', O.daReason('the chat hit a short API rate limit (429) - it is tried again at 13:42'), 'kortvarig spærring (429), prøver igen kl. 13.42'],
  ['an API error on login', O.daReason(RECEIPTS.find(r => r.includes('(authentication_failed)'))), 'fejl fra API\'et (loginnet virker ikke): gik ind 3 gange uden svar - log ind igen med /login i chatten, og send den så igen'],
  ['an unknown receipt', O.daReason('something no form knows', 7), 'levering #7 sidder fast - ChatGPT kan se detaljerne'],
  ['an unknown receipt with no id', O.daReason('something no form knows'), 'leveringen sidder fast - ChatGPT kan se detaljerne'],
  ['the panel: a permission\'s name and path', `${da.macos[0].rows[0].name} · ${da.macos[0].rows[0].settingsPath}`, 'Tilgængelighed · Systemindstillinger › Anonymitet og sikkerhed › Tilgængelighed'],
  ['the panel: nothing can start a chat', da.may[9].wake.why, 'Intet kan starte chatten nu: intet modul, postbuddet kører ikke, og postbud on demand er slået fra.'],
  ['the panel: an unregistered chat', da.panel[0].chats.list.find(c => !c.registered)?.stateLabel, 'IKKE REGISTRERET'],
];
for (const [what, got, want] of exactDa) check(`danish: ${what}`, got === want, `got «${got}» want «${want}»`);
check('danish: the page is the Danish page', /<title>Chat-overblik<\/title>/.test(da.html) && /Handlingskø, vigtigste først/.test(da.html) && /Hvad statusserne betyder/.test(da.html));
const ownDa = ownTexts(da), same = own.map((x, i) => [x, ownDa[i]]).filter(([e, d]) => e === d && /[a-z]{4}/i.test(e) && DANISH.test(d));
check('danish: the same calls give the same number of texts, and none that has Danish letters is also the English one', own.length === ownDa.length && same.length === 0, `${own.length}/${ownDa.length} ${same.slice(0, 3).join(' | ')}`);
check('danish: the receipts are said in Danish (each one differs from its English)', da.receipts.every((r, i) => r !== en.receipts[i]), da.receipts.filter((r, i) => r === en.receipts[i]).join(' | '));

// ---------- 4. the board's change key: clock words are no change, in either language ----------
const snapWith = (reason) => ({ liveKnown: true, postbud: { working: false }, counts: {}, actions: [{ owner: 'owner', who: 'owner', what: reason }],
  chats: [{ session8: 'aaaaaaaa', state: 'working', reason, next: '-', owner: 'chatten', hung: false, flags: [reason], process: 'busy', selfReport: null, task: null, pending: { count: 0 }, approval: null }] });
process.env.CMCP_LANGUAGE = 'en';
check('board key (english): «written 3 min ago» -> «4 min ago» -> «now» is no change; another reason is one',
  O.agentsKey(snapWith('the process is working, the conversation was written 3 min ago')) === O.agentsKey(snapWith('the process is working, the conversation was written 4 min ago'))
  && O.agentsKey(snapWith('the process is working, the conversation was written 2 h ago')) === O.agentsKey(snapWith('the process is working, the conversation was written now'))
  && O.agentsKey(snapWith('the process is working, the conversation was written 3 min ago')) !== O.agentsKey(snapWith('a delivery failed')));
process.env.CMCP_LANGUAGE = 'da';
check('board key (danish): unchanged - «for 3 min siden» -> «for 4 min siden» is no change; another reason is one',
  O.agentsKey(snapWith('processen arbejder, samtalen skrevet for 3 min siden')) === O.agentsKey(snapWith('processen arbejder, samtalen skrevet for 4 min siden'))
  && O.agentsKey(snapWith('processen arbejder, samtalen skrevet for 3 min siden')) !== O.agentsKey(snapWith('en levering fejlede')));

// ---------- positive control: missing() does see a text with no English ----------
process.env.CMCP_LANGUAGE = 'en';
I.T('prøvetekst uden engelsk (i18n-overview)');
check('control: a text with no English IS named by missing() (so «empty» above is a measurement)', I.missing().includes('prøvetekst uden engelsk (i18n-overview)'));

b.close?.();
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED: ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
