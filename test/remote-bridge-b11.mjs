// B11 RC2a / RC3a / RC4e / RC5a through the real gateway, OAuth and MCP HTTP.
// SQLite and transcripts set up elapsed time/agent state; every command and
// every verdict goes through StreamableHTTPClientTransport (never RemoteTools).
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime, ROOT, until, connectMcp } from './fixtures/bro-runtime.mjs';
import { writeFileSync, mkdirSync, utimesSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';

const run = testRuntime('bridge-b11-'), D = run.dirs;
const { Bridge } = await import('../mcp-server/remote/bridge.js');
const { PATHS, readJSON, signPayload } = await import('../mcp-server/remote/state.js');
const b = new Bridge(); run.defer(() => b.close());
const KEY = randomBytes(32), approvals = {};
let seq = 0;
const control = () => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true,
  terminalUntil: Date.now() + 3600_000, stopEpoch: 0, revokedClients: [], approvals })));
writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [D.proj],
  postbud: { onDemand: false }, whiteboard: { controlBoard: false, agents: false }, events: { enabled: false } }));
control();
const LIVE = join(D.bin, 'live.json'); let live = [];
writeFileSync(LIVE, '[]');
writeFileSync(join(D.bin, 'claude'), `#!${process.execPath}\nconst fs = require('node:fs');
if (process.argv[2] === 'agents') process.stdout.write(fs.readFileSync(${JSON.stringify(LIVE)}, 'utf8'));
else process.exit(99);\n`, { mode: 0o755 });
const fails = [];
const check = (name, ok, detail) => { console.log(`${ok ? 'OK  ' : 'DUMP'} ${name} - ${JSON.stringify(detail)}`); if (!ok) fails.push(name); };
const sql = (q, ...p) => b.db.prepare(q).run(...p);
const line = (sid, text) => JSON.stringify({ type: 'user', sessionId: sid, cwd: D.proj, timestamp: new Date().toISOString(), message: { role: 'user', content: text } }) + '\n';
const project = join(D.projects, '-bridge-b11'); mkdirSync(project);
let gw, client;
try {
  let stderr = '';
  gw = run.spawn(process.execPath, [join(ROOT, 'mcp-server/remote/cli.js'), 'serve', '--enable', '--port', '0'], {
    env: { ...process.env, CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex') }, stdio: ['pipe', 'ignore', 'pipe'] });
  gw.on('error', e => { stderr = e.code || e.message; });
  gw.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });
  let st;
  try {
    // Same readiness gate/deadline as remote-koe-http: a loaded Mac may need more than 20 s.
    st = await until(() => {
      if (/listen (EPERM|EACCES)/.test(stderr)) throw new Error(stderr.match(/.*listen (?:EPERM|EACCES).*$/m)[0]);
      if (gw.exitCode !== null || gw.signalCode !== null) throw new Error(`gateway exited before listening: ${stderr}`);
      const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.port && s.terminalUntil > Date.now() ? s : null;
    }, 60_000);
    if (!st) throw new Error(`gateway did not start within 60000 ms: ${stderr}`);
  } catch (e) {
    const s = readJSON(PATHS.status) || {};
    // Readiness fields only; never log tokens or the signed control payload/key.
    e.message += `; gateway readiness ${JSON.stringify({ pid: gw.pid, statusPid: s.pid, port: s.port,
      remoteEnabled: s.remoteEnabled, terminalOn: s.terminalUntil > Date.now(), controlError: s.controlError || null,
      listening: stderr.includes('listening on 127.0.0.1:') })}`;
    throw e;
  }
  const conn = await connectMcp(`http://127.0.0.1:${st.port}`, { PATHS, readJSON, approve(id) {
    approvals[id] = { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() }; control();
  } });
  client = conn.client;
  const { call } = conn;
  const chat = async (name, running = true) => {
    const sid = randomUUID(), tx = join(project, `${sid}.jsonl`);
    writeFileSync(tx, line(sid, `Start ${name}`));
    if (running) { live.push({ pid: process.pid, sessionId: sid, name, kind: 'interactive', status: 'idle', cwd: D.proj }); writeFileSync(LIVE, JSON.stringify(live)); }
    await call('bridge_register', { agent: 'claude', session_id: sid, label: name, wait_minutes: 0 });
    return { sid, tx };
  };
  const send = async (chat, instruction) => {
    await call('bridge_send', { session_id: chat.sid, instruction, wait_seconds: 0 });
    return b.db.prepare('SELECT id FROM deliveries WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(chat.sid).id;
  };
  const unfence = (t) => { const m = String(t).match(/<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>$/); return m ? m[1] : t; };   // K3 review L2: bridge_delivery is fenced
  const receipt = async id => JSON.parse(unfence(await call('bridge_delivery', { delivery_id: id })));

  const wake = await chat('C1'), d1 = await send(wake, 'C1: wake accepted, no turn');
  sql('UPDATE deliveries SET woken_at = ?, wake_count = 1 WHERE id = ?', Date.now() - 61_000, d1);
  const r1 = await receipt(d1);
  check('C1 HTTP unanswered wake is blocked after 60 s', r1.state === 'blocked' && r1.receipts.blocked_kind === 'delivery'
    && /did not start a turn/.test(r1.receipts.reason) && /wake 1 of 3/.test(r1.receipts.reason), r1);
  const young = await chat('C1-control'), dy = await send(young, 'C1: just woken');
  sql('UPDATE deliveries SET woken_at = ?, wake_count = 1 WHERE id = ?', Date.now(), dy);
  const ry = await receipt(dy);
  check('C1 control a fresh wake stays queued', ry.state === 'queued' && !ry.receipts.blocked, ry);

  const closed = await chat('C2', false);
  // T4's three failed reopen attempts, persisted as the real postbud persists them.
  sql('UPDATE sessions SET resume_attempts = 3, resume_first_failed_at = ?, resume_failed_at = ?, resume_error = ? WHERE session_id = ?',
    Date.now() - 20 * 60_000, Date.now() - 11 * 60_000, 'No conversation found with session ID', closed.sid);
  const d2 = await send(closed, 'C2: keep the unreachable delivery'), r2 = await receipt(d2);
  check('C2 HTTP three failed reopens give an unreachable receipt', r2.state === 'blocked' && r2.receipts.status === 'pending'
    && r2.receipts.blocked_kind === 'unreachable' && /could not be reopened \(3 tries/.test(r2.receipts.reason)
    && /bridge_open_visible/.test(r2.receipts.reason), r2);
  const reachable = await chat('C2-control', false), dc = await send(reachable, 'C2: no failed reopen yet');
  const rc = await receipt(dc);
  check('C2 control a closed chat without failures stays queued', rc.state === 'queued' && rc.receipts.blocked_kind !== 'unreachable', rc);

  const wedged = await chat('C3'), held = await send(wedged, 'C3: mod hold');
  b.modBeat(wedged.sid, process.pid); b.claim(wedged.sid, 'mod', process.pid);
  sql('UPDATE deliveries SET delivered_at = ? WHERE id = ?', Date.now() - 20 * 60_000, held);
  const old = new Date(Date.now() - 20 * 60_000); utimesSync(wedged.tx, old, old);
  const d3 = await send(wedged, 'C3: next instruction waits');
  sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 6 * 60_000, d3);
  const r3 = await receipt(d3);
  check('C3 HTTP a wedged mod cannot hide the next stuck delivery', r3.state === 'blocked' && /queued for 6 min/.test(r3.receipts.reason), r3);
  const active = await chat('C3-control'), da = await send(active, 'C3: healthy mod');
  b.modBeat(active.sid, process.pid);
  sql('UPDATE deliveries SET created_at = ? WHERE id = ?', Date.now() - 6 * 60_000, da);
  const ra = await receipt(da);
  check('C3 control an active mod keeps its pending delivery', ra.state === 'queued', ra);

  for (const entered of [false, true]) {
    const q = await chat(entered ? 'C4-control' : 'C4'), id = await send(q, 'C4: wait for actual entry');
    b.claim(q.sid, 'mod', process.pid);
    sql('UPDATE deliveries SET delivered_at = ? WHERE id = ?', Date.now() - 4 * 60_000, id);
    const text = `Instruction from the owner, approved in ChatGPT (Computer MCP bridge, delivery #${id}):\n\nC4: wait for actual entry`;
    appendFileSync(q.tx, entered ? line(q.sid, text) : JSON.stringify({ type: 'queue-operation', operation: 'enqueue',
      timestamp: new Date().toISOString(), sessionId: q.sid, content: text }) + '\n');
    const r = await receipt(id);
    if (entered) check('C4 control an entered user prompt is started over HTTP', r.state === 'started' && !!r.receipts.started, r);
    else check('C4 HTTP an enqueued prompt is never proof of entry', r.state !== 'started' && !r.receipts.started
      && !/conversation (names|shows)/.test(r.receipts.started_evidence || ''), r);
  }
} catch (e) { check('instrument bridge HTTP ran without exception', false, e.stack); }
finally { await client?.close(); await run.stop(gw); run.close(); }
console.log(`${fails.length ? `FAILED ${fails.length}` : 'ALL OK'} (remote-bridge-b11)`);
process.exitCode = fails.length ? 1 : 0;
