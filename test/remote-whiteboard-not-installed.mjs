// #1200 (24/11-2026): the whiteboard is installed separately. With no whiteboard, the gateway's whiteboard tools, the project-chat
// adapter (tavle-mcp.js) and the diagnosis say plainly «not installed», in English by default and in Danish by choice - instead of
// «there is no tool called …», a local path, «On the TV» for something that went nowhere, or «start the panel».
// ONE process, nothing is started: the gateway's own dispatcher (RemoteTools) with the REAL WhiteboardProxy on a temp data folder
// that is taken through four states, and the adapter spoken to in this process (the SDK's linked in-memory transport).
// The same answers through a real gateway over HTTP: test/remote-gateway-no-whiteboard.mjs.
//   G1 nothing has ever run on the data folder          G2 the starter wrote «not-installed» (and an old service.json lies there)
//   G3 the gateway's own two tools (display_show_task, task_send)   G4 a name that is no whiteboard tool: as before
//   G5 the log: one «refused» line per call, and NO error rows - also after the background rounds
//   G6 installed, not running: the old words (unchanged)   G7 a whiteboard that runs is never «not installed»
//   G8 the adapter: told at once, in both languages     G9 the diagnosis: a fact, not a warning
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REMOTE = process.env.CMCP_REMOTE_SOURCES || join(ROOT, 'mcp-server', 'remote');   // a mutation run points this at a copy
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'wb-ni-')));
const T = (p) => mkdtempSync(join(BASE, p));
const WB = T('wb-');
process.env.CMCP_REMOTE_DIR = T('remote-'); process.env.CMCP_WHITEBOARD_DIR = WB; process.env.CMCP_STATE_DIR = T('state-');
process.env.CMCP_MONITOR_NOTIFY = '0'; process.env.CMCP_REMOTE_TEST = '1'; process.env.CMCP_REMOTE_KEYCHAIN = '0';
const mod = (f) => import(pathToFileURL(join(REMOTE, f)).href);
const { RemoteTools, isWhiteboardName } = await mod('tools.js');
const { Status, PATHS } = await mod('state.js');
const { WhiteboardProxy } = await mod('whiteboard.js');
const { diagnose } = await mod('diagnose.js');
const { agentsSender } = await mod('overview.js');
const A = await mod('tavle-mcp.js');
const i18n = await mod('i18n.js');
process.env.CMCP_WHITEBOARD_STARTER_NO_RUN = '1';
const starter = await import(pathToFileURL(join(ROOT, 'mcp-server', 'remote', 'whiteboard-starter', 'main.js')).href);
delete process.env.CMCP_WHITEBOARD_STARTER_NO_RUN;
const sdk = (p) => import(pathToFileURL(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', ...p.split('/'))).href);
const { Client } = await sdk('client/index.js');
const { InMemoryTransport } = await sdk('inMemory.js');

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const lang = (l) => { process.env.CMCP_LANGUAGE = l; };
const EN = (n) => `Refused: The whiteboard is not installed on this Mac, so ${n} cannot be used. The whiteboard is installed separately; the page «Whiteboard & TV» in the Computer MCP Remote panel says why. Tell the person.`;
const DA = (n) => `Refused: Tavlen er ikke installeret på denne Mac, så ${n} kan ikke bruges. Tavlen installeres for sig; siden «Tavle & TV» i Computer MCP Remote-panelet siger hvorfor. Sig det til personen.`;

const status = new Status();
const job = { id: 'j1', clientId: 'c-gpt', summary: 'a job', startedAt: Date.now() - 5000, endedAt: Date.now(), exitCode: 0, out: '', tail: '' };
const jobs = { get: (id) => (id === 'j1' ? job : null), map: new Map([['j1', job]]), running: () => [], statusList: () => [] };
const whiteboard = new WhiteboardProxy();   // the real one, on CMCP_WHITEBOARD_DIR
const rt = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, /* #1289 */ terminalOnFor() { return this.terminalOn(); }, terminalUntilFor() { return this.terminalUntil; }, terminalUntil: Date.now() + 3_600_000 }, projects: { list: () => [] }, jobs, status,
  computer: { listTools: async () => [], call: async () => ({ content: [] }) }, whiteboard, version: 't' });
const EXEC = { scopes: ['read', 'execute'], clientId: 'c-gpt', extra: { clientName: 'ChatGPT' } };
const txt = (r) => (r.content || []).map(c => c.text || '').join('\n');
const call = async (n, a = {}) => { const r = await rt.call(n, a, EXEC); return { text: txt(r), isError: !!r.isError }; };
const wbNames = async () => (await rt.list(['read', 'execute'], EXEC)).map(t => t.name).filter(n => /^(whiteboard_|artifact_|board_map|selection_get|task_list|task_prepare)/.test(n) || (n.startsWith('display_') && n !== 'display_show_task'));
const activity = () => { status.flush?.(true); return existsSync(PATHS.activity) ? readFileSync(PATHS.activity, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []; };
const BOARD_TOOLS = ['whiteboard_list', 'whiteboard_update', 'display_list', 'artifact_create', 'board_map', 'task_prepare'];
const DEAD = 99_999;   // never a live pid on macOS (pids stop at 99998)

try {
  // ---------- G1: nothing has ever run on the data folder ----------
  lang('en');
  check('G1 nothing has ever run here (no service.json, no starter.json): the whiteboard counts as not installed («never-started»)', whiteboard.notInstalled()?.code === 'never-started', JSON.stringify(whiteboard.notInstalled()));
  check('G1 ...none of a whiteboard\'s tools is offered, and listing them logs no error', (await wbNames()).length === 0 && (status.s.errors || []).length === 0, JSON.stringify(status.s.errors));
  const g1 = Object.fromEntries(await Promise.all(BOARD_TOOLS.map(async n => [n, await call(n)])));
  check(`G1 ...${BOARD_TOOLS.length} of its tools called by name are each refused with «The whiteboard is not installed on this Mac, so <tool> cannot be used» (English is the default)`,
    BOARD_TOOLS.every(n => g1[n].isError && g1[n].text === EN(n)), JSON.stringify(Object.entries(g1).filter(([n, r]) => r.text !== EN(n)).slice(0, 2)));
  lang('da');
  const g1da = await call('whiteboard_list');
  check('G1 ...and in Danish when Danish is chosen: «Tavlen er ikke installeret på denne Mac, så whiteboard_list kan ikke bruges»', g1da.isError && g1da.text === DA('whiteboard_list'), g1da.text);
  lang('en');

  // ---------- G2: the starter said so ----------
  const why = `no release at ${join(BASE, 'warroom', 'current')}`;
  starter.record({ state: 'not-installed', code: 'no-release', reason: why }, WB);             // the starter's own writer
  writeFileSync(join(WB, 'service.json'), JSON.stringify({ pid: DEAD, port: 1, secret: 'x'.repeat(32) }));   // left from an earlier installation
  check('G2 the starter\'s record says «not-installed» (an old service.json with a dead pid lies beside it): not installed, with the starter\'s code',
    whiteboard.notInstalled()?.code === 'no-release' && whiteboard.notInstalled().reason === why, JSON.stringify(whiteboard.notInstalled()));
  const g2 = await call('whiteboard_update', { whiteboard: 'Plan', ops: [] });
  check('G2 ...a whiteboard tool is refused «not installed» - and the answer carries neither the starter\'s own reason nor any local path',
    g2.isError && g2.text === EN('whiteboard_update') && !g2.text.includes(BASE) && !/service\.json|starter\.json|ENOENT|no release at/.test(g2.text), g2.text);

  // ---------- G3: the gateway's own two tools ----------
  const g3a = await call('display_show_task', { job_id: 'j1' }), g3b = await call('task_send', { task_id: 't_000000000101' });
  check('G3 display_show_task: «not installed» - never «On the TV» for something that went nowhere', g3a.isError && g3a.text === EN('display_show_task') && !/On the TV/.test(g3a.text), g3a.text);
  check('G3 task_send: «not installed» - not «cannot be reached (ENOENT … service.json)», no local path', g3b.isError && g3b.text === EN('task_send') && !/ENOENT|service\.json|cannot be reached/.test(g3b.text) && !g3b.text.includes(BASE), g3b.text);
  lang('da');
  const g3da = await call('display_show_task', { job_id: 'j1' });
  check('G3 ...in Danish too', g3da.text === DA('display_show_task'), g3da.text);
  lang('en');

  // ---------- G4: a name that is no whiteboard tool ----------
  const g4 = await call('no_such_tool');
  check('G4 a name that is not a whiteboard tool is «there is no tool called …», as before; and the names the gateway takes for a whiteboard\'s are its families and the adapter\'s two lists',
    g4.isError && g4.text === 'Refused: there is no tool called no_such_tool' && [...A.ALLOWED, ...A.HIDDEN.keys(), 'whiteboard_new_one', 'artifact_x', 'display_y'].every(isWhiteboardName)
    && ['terminal_run', 'projects_list', 'bridge_send', 'task_send', 'computer_click', 'no_such_tool', ''].every(n => !isWhiteboardName(n)), g4.text);

  // ---------- G5: the log ----------
  await rt.taskSweep();
  const sender = agentsSender({ whiteboard, status, model: () => { throw new Error('the model must not be computed without a whiteboard'); } });
  const sent = await sender();
  const act = activity(), refusedNI = act.filter(e => e.outcome === 'refused' && /^whiteboard not installed/.test(e.detail || ''));
  check('G5 the log (activity.jsonl): every refused whiteboard call is ONE line «refused · whiteboard not installed»; the own tools\' lines say the same in the gateway\'s words',
    refusedNI.length === BOARD_TOOLS.length + 2 && refusedNI.every(e => isWhiteboardName(e.tool)) && act.filter(e => ['display_show_task', 'task_send'].includes(e.tool)).every(e => e.outcome === 'refused' && /not installed|ikke installeret/.test(e.detail || ''))
    && !act.some(e => e.outcome === 'error'), JSON.stringify(act.map(e => `${e.tool}:${e.outcome}`)));
  check('G5 ...and NO error row: status.json has no errors after all of it - the calls, the task round and the agents round (which does not even compute its model)',
    (status.s.errors || []).length === 0 && sent?.sent === false && sent.why === 'no service', JSON.stringify({ errors: status.s.errors, sent }));

  // ---------- G6: installed, not running ----------
  starter.record({ state: 'release', sha: 'a'.repeat(40), rel: join(BASE, 'rel') }, WB);
  const g6 = await call('whiteboard_list');
  check('G6 a release was started and the service is down (service.json names a dead pid): NOT «not installed» - the old words, unchanged',
    whiteboard.notInstalled() === null && g6.isError && g6.text === 'Refused: there is no tool called whiteboard_list', g6.text);
  check('G6 ...the diagnosis says what it said: a warning, «Whiteboard service not running»', (() => { const c = diagnose({}).checks.find(c => c.id === 'whiteboard'); return c?.level === 'warn' && c.title === 'Whiteboard service not running'; })(),
    JSON.stringify(diagnose({}).checks.find(c => c.id === 'whiteboard')));

  // ---------- G9 (here, while the folder can still be put back): the diagnosis for «not installed» ----------
  starter.record({ state: 'not-installed', code: 'no-release', reason: why }, WB);
  const dEn = diagnose({}).checks.find(c => c.id === 'whiteboard');
  lang('da'); const dDa = diagnose({}).checks.find(c => c.id === 'whiteboard'); lang('en');
  check('G9 the diagnosis for a whiteboard that is not installed: a fact (level ok), not a warning; no «It starts with the panel»; English and Danish',
    dEn?.level === 'ok' && dEn.title === 'The whiteboard is not installed' && dEn.detail === 'it is installed separately' && !dEn.fix
    && dDa?.level === 'ok' && dDa.title === 'Tavlen er ikke installeret' && dDa.detail === 'den installeres for sig', JSON.stringify([dEn, dDa]));

  // ---------- G8: the adapter, in this process ----------
  const logs = [];
  const server = A.makeServer({ actor: 'Chat · x', proxy: new A.TavleProxy(), log: (m) => logs.push(m) });
  const [ct, st] = InMemoryTransport.createLinkedPair(); await server.connect(st);
  const c = new Client({ name: 'wb-ni', version: '1' }, { capabilities: {} }); await c.connect(ct);
  const t0 = Date.now(); const listed = (await c.listTools()).tools; const tList = Date.now() - t0;
  const t1 = Date.now(); const a1 = await c.callTool({ name: 'whiteboard_list', arguments: {} }); const tCall = Date.now() - t1;
  lang('da'); const a1da = await c.callTool({ name: 'whiteboard_list', arguments: {} }); lang('en');
  const A_EN = 'The whiteboard is not installed on this Mac. It is installed separately; the page «Whiteboard & TV» in the Computer MCP Remote panel says why.';
  const A_DA = 'Tavlen er ikke installeret på denne Mac. Den installeres for sig; siden «Tavle & TV» i Computer MCP Remote-panelet siger hvorfor.';
  check('G8 the adapter, no whiteboard installed: an empty tool list and «not installed» AT ONCE (it used to wait 2 s for a restart and say «start the panel»)',
    listed.length === 0 && tList < 1000 && tCall < 1000 && a1.isError === true && txt(a1) === A_EN && A.notInstalledText() === A_EN, `${tList} ms, ${tCall} ms · ${txt(a1)}`);
  check('G8 ...in Danish when Danish is chosen; a hidden tool is still refused by its own rule first; one log line per request, none with a path',
    txt(a1da) === A_DA && /skjult for projektchats/.test(txt(await c.callTool({ name: 'display_list', arguments: {} }))) && logs.length === 3 && logs.every(l => !l.includes(BASE)), JSON.stringify(logs));

  // ---------- G7: a whiteboard that runs ----------
  const TOOLS = [{ name: 'whiteboard_list', scope: 'read', annotations: { readOnlyHint: true, openWorldHint: false }, description: 'List whiteboards', inputSchema: { type: 'object', properties: {} } }];
  const board = http.createServer((q, r) => { r.setHeader('content-type', 'application/json');
    r.end(JSON.stringify(q.url === '/api/tools' ? { tools: TOOLS } : { content: [{ type: 'text', text: '{"boards":[]}' }] })); });
  await new Promise(res => board.listen(0, '127.0.0.1', res));
  writeFileSync(join(WB, 'service.json'), JSON.stringify({ pid: process.pid, port: board.address().port, secret: 's'.repeat(32) }));
  whiteboard.cache = null;
  const g7 = await call('whiteboard_list');
  check('G7 a whiteboard that RUNS is never «not installed», although the starter\'s older record still says so: its tool is offered and answered (fenced as data)',
    whiteboard.notInstalled() === null && (await wbNames()).includes('whiteboard_list') && !g7.isError && /BEGIN DATA FROM THE MAC/.test(g7.text) && /"boards"/.test(g7.text)
    && JSON.parse(readFileSync(join(WB, 'starter.json'), 'utf8')).state === 'not-installed', g7.text.slice(0, 160));
  const l2 = (await c.listTools()).tools;
  check('G7 ...and the adapter offers and answers it too', l2.some(t => t.name === 'whiteboard_list') && !(await c.callTool({ name: 'whiteboard_list', arguments: {} })).isError, l2.map(t => t.name).join(','));
  await c.close(); await new Promise(res => board.close(res));
  check('G5 (again, at the end) no text asked for in English was missing its English', i18n.missing().filter(k => /installeret|installeres/.test(k)).length === 0, JSON.stringify(i18n.missing().slice(0, 5)));
} catch (e) { check('no exception', false, e.stack); }
try { rmSync(BASE, { recursive: true, force: true }); } catch { /* */ }
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
