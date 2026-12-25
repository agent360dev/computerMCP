// The control board (8/11, deliveries #82/#92): the queue's state on the EXISTING whiteboard, kept up to date by the
// gateway - measured end to end with the real whiteboard service and the real gateway, in temporary folders.
// (That a change made through the whiteboard's tools reaches every open screen live, without reloading, is the whiteboard's own
// test; the board is drawn through exactly those tools.)
// #1200 (24/11): the whiteboard is installed separately. The first half (the model) needs none and always runs. The second half
// needs a real one and takes it from an installed release, exactly as test/remote-tavle-mcp.mjs does - never the live one:
//   TAVLE_RELEASE=<a release folder: SHA + whiteboard/server/main.js + whiteboard/node_modules> node --no-warnings test/remote-control-board.mjs
// Without it that half is not measured and says «SPRUNGET OVER» (counted as skipped, never as passed).
process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the Danish texts (English is the default); children inherit it
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = (p) => mkdtempSync(join('/tmp', p));
const REMOTE_DIR = T('cmr-cb-'), WB_DIR = T('cmr-cb-wb-');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR; process.env.CMCP_WHITEBOARD_DIR = WB_DIR;
const { signPayload, readJSON, PATHS } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { boardModel } = await import(join(ROOT, 'mcp-server', 'remote', 'control-board.js'));
const { WhiteboardProxy } = await import(join(ROOT, 'mcp-server', 'remote', 'whiteboard.js'));
const fixtureIdentity = await (await import('./stop-gateway-fixture.mjs')).gatewayFixture();
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 220) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(200); } return null; };

const [A, B, C] = ['ca0a0a0a-aaaa-4bbb-8ccc-0000000000a1', 'cb0b0b0b-aaaa-4bbb-8ccc-0000000000b1', 'cc0c0c0c-aaaa-4bbb-8ccc-0000000000c1'];
const BIN = T('cmr-cb-bin-'), LIVE = join(BIN, 'live.json');
const live = [{ pid: 1, sessionId: A, name: 'a', kind: 'interactive', status: 'busy' }, { pid: 2, sessionId: B, name: 'b', kind: 'interactive', status: 'idle' }];
writeFileSync(LIVE, JSON.stringify(live));
writeFileSync(join(BIN, 'claude'), `#!/bin/sh\nif [ "$1" = agents ]; then cat ${JSON.stringify(LIVE)}; exit 0; fi\necho "[]"\n`); chmodSync(join(BIN, 'claude'), 0o755);
const TOKEN = ['ghp', 'A'.repeat(36)].join('_');           // a secret-shaped string, assembled at runtime

const b = new Bridge();
[[A, 'Eget OS'], [B, 'Mac optimering'], [C, 'SanDisk']].forEach(([sid, label]) => b.register({ agent: 'claude', sessionId: sid, label, waitMinutes: 0 }));
const q1 = b.enqueue({ agent: 'claude', sessionId: A, body: 'Skal jeg køre migrationen på dev?' }).item;
b.enqueue({ agent: 'claude', sessionId: B, body: `Backup færdig. Nøgle i loggen: ${TOKEN} - ryddet.` });
const apr = b.requestApproval({ sessionId: B, itemId: q1.id, action: 'Mock-handling (harmløs).', risk: 'high' });
const dC = b.send({ sessionId: C, instruction: 'Ordre til en lukket chat.' });

// ---------- the model, without a whiteboard ----------
{
  // A hand-over now requires a live, enabled gateway; this model-only fixture supplies its status.
  writeFileSync(PATHS.status, JSON.stringify(fixtureIdentity));
  const m = boardModel({ bridge: b, live, waiting: [{ delivery: dC.id, chat: 'SanDisk', why: 'the chat is not open and the postbud is not running' }],
    permissions: { mismatch: true }, terminalUntil: Date.now() + 3600_000, loginsWaiting: 1 });
  const all = JSON.stringify(m);
  check('model: agents as Claude Code sees them - working, idle, closed counted', m.agents.body.includes('▶ arbejder · Eget OS') && m.agents.body.includes('○ ledig · Mac optimering') && m.agents.body.some(l => /1 arbejder · 1 ledige · 1 lukkede/.test(l)), JSON.stringify(m.agents.body));
  check('model: the queue with its questions first-class', /venter · 1 spørgsmål/.test(m.queue.body[0]) && m.queue.body.some(l => l.startsWith(`? #${q1.id} Eget OS`)), JSON.stringify(m.queue.body));
  check('model: what blocks - the waiting instruction and why, no postbud, the macOS permission', m.blocked.body.some(l => l.startsWith(`#${dC.id} → SanDisk`)) && m.blocked.body.some(l => /Postbuddet kører ikke/.test(l)) && m.blocked.body.some(l => /Tilgængelighed/.test(l)) && m.blocked.color === 'red');
  check('model: approvals - the request (id, HIGH, chat, expiry), a login waiting, Terminal access', m.approvals.body.some(l => l.startsWith(`${apr.id} · HØJ · Mac optimering · til`)) && m.approvals.body.some(l => /login venter i panelet/.test(l)) && m.approvals.body.some(l => /Terminal-adgang: tændt til/.test(l)));
  check('model: latest deliveries with what became of them', m.deliveries.body.some(l => l.startsWith(`#${dC.id} SanDisk · … venter`)));
  // #110: what the chat actually did - its own answer after the instruction went in, or "intet svar endnu"
  const dB = b.send({ sessionId: B, instruction: 'Mål den frie plads (test).' }); b.claim(B, 'prompt-hook');
  const m2 = boardModel({ bridge: b, live });
  const before = m2.deliveries.body.join('\n');
  await new Promise(r => setTimeout(r, 5));
  const ans = b.enqueue({ agent: 'claude', sessionId: B, body: 'Målt: 5,7 GB fri på disken.' }).item;
  const after = boardModel({ bridge: b, live }).deliveries.body.join('\n');
  check('model (#110): a delivery shows the chat\'s own answer - "intet svar endnu" while it works, then "→ svar #N: <its words>"',
    before.includes(`#${dB.id} Mac optimering · → afleveret`) && /intet svar endnu/.test(before) && after.includes(`→ svar #${ans.id}`) && after.includes('5,7 GB fri'), after.slice(0, 200));
  check('model: a secret in a report never reaches the board', !all.includes(TOKEN) && !/ghp_A{10}/.test(all));
  const blind = boardModel({ bridge: b, live: null });
  check('model: when the open chats cannot be read, the board says so instead of guessing', blind.agents.body[0] === '(kan ikke se, hvilke chats der er åbne)');
  rmSync(PATHS.status);
}

// ---------- end to end: a real whiteboard service and the real gateway ----------
// never the live board (the same lines of defence as test/remote-tavle-mcp.mjs): a release under ~/.local/share/warroom is
// refused, and the service gets this test's own data folder and artifact store
const REL = process.env.TAVLE_RELEASE;
const real = (p) => { try { return realpathSync(p); } catch { return p; } };
const LIVE_CODE = real(join(homedir(), '.local', 'share', 'warroom'));
if (REL && (real(REL).startsWith(LIVE_CODE + '/') || real(REL) === LIVE_CODE)) { console.log('AFVIST: TAVLE_RELEASE er den levende tavle - prøven kører kun mod en kopi'); process.exit(2); }
const haveBoard = !!REL && existsSync(join(REL, 'whiteboard', 'server', 'main.js'));
if (!haveBoard) console.log('SPRUNGET OVER: 9 tjek (the end-to-end half: TAVLE_RELEASE skal pege på en tavle-mappe med whiteboard/server/main.js og whiteboard/node_modules)');
const NO_BOARD = Symbol('no whiteboard release');
let wbChild = null, gw = null;
try {
  if (!haveBoard) throw NO_BOARD;
  writeFileSync(join(WB_DIR, 'lanip'), '127.0.0.1');
  wbChild = spawn(process.execPath, ['--no-warnings', join(REL, 'whiteboard', 'server', 'main.js'), '--port', '0', '--lan-port', '0'],
    { env: { ...process.env, CMCP_WHITEBOARD_DIR: WB_DIR, CMCP_WARROOM_ARTIFACTS: T('cmr-cb-art-'), CMCP_WB_LANIP_FILE: join(WB_DIR, 'lanip') }, stdio: ['ignore', 'ignore', 'pipe'] });
  // service.json names the pid that serves (a release may run its service as a child): any live pid with a port
  const up = await until(() => { try { const j = JSON.parse(readFileSync(join(WB_DIR, 'service.json'), 'utf8')); process.kill(j.pid, 0); return j.port ? j : null; } catch { return null; } }, 90_000);
  if (!up) throw new Error('the test board did not start within 90 s');
  const wb = new WhiteboardProxy(WB_DIR);
  const tool = async (name, args) => { const t = (await wb.call(name, args, 'test')).content[0].text; try { return JSON.parse(t); } catch { throw new Error(`${name}: ${t.slice(0, 200)}`); } };
  // list and get are separate requests. A draw may commit between them: use
  // the revision from GET, which describes the elements in that same response.
  const snapshotOf = async (name, between = async () => {}) => {
    const l = (await tool('whiteboard_list', {})).whiteboards.find(x => x.name === name);
    if (!l) return null;
    await between(l);
    const detail = await tool('whiteboard_get', { whiteboard: l.id });
    return { ...l, ...detail, ...detail.whiteboard };
  };
  await tool('whiteboard_create', { name: 'Snapshot fixture' });
  const raced = await snapshotOf('Snapshot fixture', async l => {
    await tool('whiteboard_add_element', { whiteboard: l.id, label: 'commit between list and get' });
  });
  check('snapshot race: revision and elements come from the same GET response',
    raced.revision === raced.whiteboard.revision && raced.revision === 1 && raced.elements.length === 1,
    `snapshot revision ${raced.revision}, GET revision ${raced.whiteboard.revision}, elements ${raced.elements.length}`);
  const room = (await tool('whiteboard_create', { name: 'Agent360 War Room' })).created;
  await tool('whiteboard_add_element', { whiteboard: room.id, label: 'Computer MCP · agentstyring' });
  await tool('whiteboard_open', { whiteboard: room.id });
  const roomRev = (await tool('whiteboard_list', {})).whiteboards.find(x => x.id === room.id).revision;

  const KEY = randomBytes(32);
  writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [REMOTE_DIR] }));
  writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: 1, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals: {} })));
  gw = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_WHITEBOARD_DIR: WB_DIR,
    CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATE_DIR: T('cms-cb-'), CMCP_STATUS_IKON: '0',
    CMCP_BOARD_MS: '700', PATH: `${BIN}:${process.env.PATH}` }, stdio: ['pipe', 'ignore', 'pipe'] });
  const boardOf = () => snapshotOf('Kontrolcenter');
  const textOf = (bd, head) => { const f = bd.elements.find(e => e.kind === 'frame' && String(e.label).startsWith(head)); return f ? bd.elements.filter(e => e.kind === 'text' && e.x > f.x && e.x < f.x + f.w).map(e => e.label).join('\n') : ''; };
  const first = await until(async () => { const bd = await boardOf(); return bd && bd.elements.length >= 11 ? bd : null; }, 25_000);
  check('the gateway draws the board "Kontrolcenter" on the existing whiteboard by itself: a title + five columns (agents, queue, blocked, approvals, deliveries)',
    !!first && ['AGENTER', 'KØ', 'BLOKERET', 'GODKENDELSER', 'SENESTE LEVERINGER'].every(h => first.elements.some(e => e.kind === 'frame' && String(e.label).startsWith(h))), first ? JSON.stringify(first.elements.map(e => String(e.label).split('\n')[0])) : 'no board');
  check('...with the real queue: the question, the chat working, the approval request, the waiting instruction',
    !!first && textOf(first, 'KØ').includes(`#${q1.id} Eget OS`) && textOf(first, 'AGENTER').includes('▶ arbejder · Eget OS') && textOf(first, 'GODKENDELSER').includes(apr.id) && textOf(first, 'BLOKERET').includes(`#${dC.id} → SanDisk`),
    first ? textOf(first, 'KØ').slice(0, 200) : '');
  const redraws = () => (readFileSync(PATHS.activity, 'utf8').match(/Kontrolcenter redrawn/g) || []).length;
  await sleep(1500); const r0 = redraws();
  await sleep(3000);                                         // four more checks with nothing changed
  const still = await boardOf();
  check('no churn: with nothing changed, the gateway does not redraw at all (no call, no new revision)', still.revision === first.revision && redraws() === r0, `${first.revision} -> ${still.revision}, redraws ${r0} -> ${redraws()}`);
  const ids = new Set(first.elements.map(e => e.id));
  await tool('whiteboard_add_element', { whiteboard: first.id, label: 'ejerens egen note', x: 100, y: 1200 });
  const q2 = b.enqueue({ agent: 'claude', sessionId: B, body: 'Må jeg slette de gamle snapshots?' }).item;
  const after = await until(async () => { const bd = await boardOf(); return bd && textOf(bd, 'KØ').includes(`#${q2.id} Mac optimering`) ? bd : null; });
  check('a new queue item appears on the board by itself - the same elements are changed (no new ones), in one new revision',
    !!after && [...ids].every(id => after.elements.some(e => e.id === id)) && after.elements.length === first.elements.length + 1, after ? `rev ${first.revision} -> ${after.revision}` : 'not updated');
  check("an element someone else drew on the board is left alone", !!after && after.elements.some(e => e.label === 'ejerens egen note'));
  const roomNow = (await tool('whiteboard_list', {})).whiteboards.find(x => x.id === room.id);
  const disp = JSON.parse(readFileSync(join(WB_DIR, 'display-state.json'), 'utf8'));
  check('the other board ("Agent360 War Room") is untouched, and the TV still shows it', roomNow.revision === roomRev && disp.board?.id === room.id, `${roomRev} -> ${roomNow.revision}, showing ${disp.board?.name}`);
  check('every redraw is in the gateway\'s activity log', /Kontrolcenter redrawn/.test(readFileSync(PATHS.activity, 'utf8')));
  const victim = after.elements.find(e => e.kind === 'frame' && String(e.label).startsWith('BLOKERET'));
  await tool('whiteboard_delete_element', { whiteboard: after.id, element: victim.id });
  const back = await until(async () => { const bd = await boardOf(); return bd && bd.elements.some(e => e.kind === 'frame' && String(e.label).startsWith('BLOKERET')) ? bd : null; });
  check('review #11: a column someone deleted is drawn again, even with the queue unchanged', !!back);
} catch (e) { if (e !== NO_BOARD) check('no exception', false, e.stack); }
finally { try { gw?.kill('SIGTERM'); } catch { /* */ } try { wbChild?.kill('SIGTERM'); } catch { /* */ } b.close(); }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK');
process.exit(fails.length ? 1 : 0);
