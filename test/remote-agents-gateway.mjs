// B9-data end to end: the REAL gateway (cli.js serve --enable, test mode) sends the agents' status to a stand-in whiteboard
// service that does what the board's route does (its secret or 401, the Mac host only) and checks every snapshot with the
// board's own cleanSnapshot (the 77c87f0 copy in test/fixtures/: the board that knows the word «owner» - until 25/11 this test
// judged with the older b28d37d copy, and none of its chats needed the owner, so G8 said nothing about the word the gateway
// sends; release review R4). A scripted `claude agents`, a real queue, real conversation
// files - all in temporary folders under $TMPDIR. Both ports are dynamic. Needs mcp-server/node_modules.
// AGENTS_RETRY_ONLY=1 proves M1-M9 through this gateway, its timer and the real HTTP proxy.
//   node --no-warnings test/remote-agents-gateway.mjs
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, chmodSync, mkdirSync, utimesSync, existsSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import http from 'node:http';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..');
const run = testRuntime('agents-gateway-'), { spawn, temp: T } = run;
const REMOTE_DIR = run.dirs.remote, WB_DIR = run.dirs.wb, BIN = run.dirs.bin, PROJ = run.dirs.projects, CODEX = run.dirs.codex, TX = T('agw-tx-');
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const { signPayload, PATHS, readJSON } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const BOARD = await import(join(HERE, 'fixtures', 'board-agents-77c87f0.mjs'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 240) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } return null; };

// the chats: A works (busy, written just now), B is open and idle, C is closed; N is open, busy and NOT registered;
// Q is open, idle and has asked the owner something (25/11): the one state whose owner is the word «owner»
const [A, B, C, N, Q] = ['a1a1a1a1-aaaa-4bbb-8ccc-0000000000a1', 'b2b2b2b2-aaaa-4bbb-8ccc-0000000000b2', 'c3c3c3c3-aaaa-4bbb-8ccc-0000000000c3', 'd4d4d4d4-aaaa-4bbb-8ccc-0000000000d4', 'e5e5e5e5-aaaa-4bbb-8ccc-0000000000e5'];
const txFile = (sid) => { const f = join(TX, `${sid}.jsonl`); writeFileSync(f, '{}\n'); return f; };
const b = new Bridge();
run.defer(() => b.close());
[[A, 'Eget OS'], [B, 'Mac optimering'], [C, 'SanDisk'], [Q, 'Flytning']].forEach(([sid, label]) => b.register({ agent: 'claude', sessionId: sid, label, transcript: txFile(sid), waitMinutes: 0 }));
b.enqueue({ agent: 'claude', sessionId: Q, body: '**Flytning · 🟡 venter dit valg**\nSkal jeg køre den?', doorbell: true });
mkdirSync(join(PROJ, '-x-ny'));
writeFileSync(join(PROJ, '-x-ny', `${N}.jsonl`), JSON.stringify({ type: 'user', sessionId: N, cwd: '/x/ny', message: { content: 'KUNDE-HEMMELIG første prompt' } }) + '\n');
const LIVE = join(BIN, 'live.json');
let live = [{ pid: 1, sessionId: A, name: 'eget-os', kind: 'interactive', status: 'busy' }, { pid: 2, sessionId: B, name: 'mac', kind: 'interactive', status: 'idle' },
  { pid: 4, sessionId: N, name: 'gl-ny', kind: 'interactive', status: 'busy', cwd: '/x/ny' }, { pid: 5, sessionId: Q, name: 'flytning', kind: 'interactive', status: 'idle' }];
writeFileSync(LIVE, JSON.stringify(live));
writeFileSync(join(BIN, 'claude'), `#!/bin/sh\nif [ "$1" = agents ]; then cat ${JSON.stringify(LIVE)}; exit 0; fi\necho "[]"\n`); chmodSync(join(BIN, 'claude'), 0o755);

// the stand-in board: what main.js + tools.agentsSnapshot do for POST /api/display/agents
const SECRET = randomBytes(16).toString('hex');
const posts = []; let mode = 'ok';
const scenarios = new Map();
let boardPort, base, connections = 0;
const FAULT = join(run.root, 'fault.json'), TRACE = join(run.root, 'fetch.jsonl');
writeFileSync(FAULT, JSON.stringify({ name: 'normal' }));
const server = http.createServer((req, res) => {
  const chunks = []; req.on('data', d => chunks.push(d));
  req.on('end', () => {
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const auth = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const name = req.headers['x-cmcp-test-scenario'] || 'normal', plan = scenarios.get(name);
    const p = { at: Date.now(), path: req.url, host: req.headers.host, auth: auth === SECRET, body: null, clean: null, why: null,
      conn: req.socket.fixtureId, scenario: name };
    try { p.body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not JSON */ }
    posts.push(p);
    if (mode === 'hang') return;                                   // a board that never answers
    if (req.headers.host !== `127.0.0.1:${boardPort}`) return reply(403, { error: 'host' });
    if (req.url !== '/api/display/agents') return reply(404, { error: 'not_found' });
    if (!p.auth) return reply(401, { error: 'unauthorized' });
    if (plan?.outcomes) {
      const tries = posts.filter(x => x.scenario === name && x.body?.at === p.body?.at).length;
      const outcome = plan.outcomes[Math.min(tries - 1, plan.outcomes.length - 1)];
      p.outcome = outcome;
      if (outcome === 'close') return req.socket.destroy();
      if (outcome !== 200) return reply(outcome, { error: 'bad_snapshot', why: 'fixture response' });
    }
    try { p.clean = BOARD.cleanSnapshot(p.body); reply(200, { ok: true, chats: p.clean.chats.length, changed: 1 }); }
    catch (e) { p.why = e.message; reply(400, { error: 'bad_snapshot', why: e.message }); }
  });
});
server.on('connection', socket => { socket.fixtureId = ++connections; });
run.defer(() => { server.closeAllConnections?.(); server.close(); });
const svc = (pid, port = boardPort) => writeFileSync(join(WB_DIR, 'service.json'), JSON.stringify({ pid, port, secret: SECRET }), { mode: 0o600 });
let gw = null;
try {
  await new Promise((r, j) => { server.once('error', j); server.listen(0, '127.0.0.1', r); });
  boardPort = server.address().port;
  svc(process.pid);
  const KEY = randomBytes(32);
  writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [REMOTE_DIR], whiteboard: { controlBoard: false } }));
  writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: 1, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [], approvals: {} })));
  const t0 = Date.now();
  gw = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_WHITEBOARD_DIR: WB_DIR,
    CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATE_DIR: T('agw-state-'), CMCP_STATUS_IKON: '0',
    CMCP_AGENTS_MS: '500', CMCP_AGENTS_BEAT_MS: '1500', CMCP_CLAUDE_BIN: join(BIN, 'claude'), CMCP_CLAUDE_PROJECTS: PROJ, CMCP_CODEX_SESSIONS: CODEX,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS} --require ${JSON.stringify(join(HERE, 'fixtures/agents-gateway-faults.cjs'))}`,
    AGENTS_GATEWAY_FAULT_FILE: FAULT, AGENTS_GATEWAY_TRACE: TRACE,
    PATH: `${BIN}:${process.env.PATH}` }, stdio: ['pipe', 'ignore', 'pipe'] });
  let errText = ''; gw.stderr.on('data', d => { errText += d; });
  // The start is a precondition here, not a timing under test: 60 s like remote-gateway.mjs and remote-bridge-b11.mjs. With 15 s
  // it went red twice in staging at load ~110 (3/12 01d5912, 4/12 bf55d61), both with no stderr and the gateway still running.
  const status = await until(() => { if (gw.exitCode !== null || gw.signalCode !== null) throw new Error(`gateway exited (exit ${gw.exitCode}, signal ${gw.signalCode}): ${errText}`);
    const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.port ? s : null; }, 60_000);
  if (!status) throw new Error(`gateway did not start within 60 s: ${errText}`);
  base = `http://127.0.0.1:${status.port}`;
  const once = async () => { const s = Date.now(); try { const r = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(3000) }); return r.ok ? Date.now() - s : null; } catch { return null; } };
  // the best of three answers 0.3 s apart: a gateway blocked by the send is slow every time, a busy Mac only now and then
  const health = async () => { const v = []; for (let i = 0; i < 3; i++) { v.push(await once()); await sleep(300); } return v.includes(null) ? null : Math.min(...v); };

  const first = await until(() => posts.find(p => p.clean), 20_000);
  const st = (p, sid) => p?.clean?.chats.find(c => c.session8 === sid.slice(0, 8));
  check('G1 the real gateway sends by itself: POST /api/display/agents to 127.0.0.1 with the service\'s secret, and the board\'s cleanSnapshot (77c87f0) takes it',
    !!first && first.path === '/api/display/agents' && first.host === `127.0.0.1:${boardPort}` && first.auth, first ? `after ${first.at - t0} ms · ${first.clean.chats.length} chats` : `no snapshot · ${errText.slice(-200)}`);
  check('G2 ... with every chat: the 4 registered and the unregistered one Claude Code lists - working only with both signs, at = the Mac\'s now',
    !!first && first.clean.chats.length === 5 && st(first, A)?.state === 'working' && st(first, B)?.state === 'idle' && st(first, C)?.state === 'idle'
      && st(first, N)?.state === 'working' && st(first, N)?.chat === 'gl-ny' && Math.abs(first.body.at - first.at) < 5000 && !JSON.stringify(first.body).includes('KUNDE-HEMMELIG'),
    first ? first.clean.chats.map(c => `${c.chat}:${c.state}`).join(' ') : '');

  if (process.env.AGENTS_RETRY_ONLY !== '1') {
  // nothing changes: only the heartbeat (1.5 s), not every 0.5-s round
  await sleep(1000); const n0 = posts.length; await sleep(3200); const quiet = posts.length - n0;
  check('G3 with nothing changed the gateway sends only the heartbeat (every 1.5 s here), not every 0.5-s round', quiet >= 1 && quiet <= 3, `${quiet} sends in 3.2 s`);

  // a change: B starts working (busy + its conversation written now) - sent at the next round, not at the heartbeat
  utimesSync(b.session(B).transcript, new Date(), new Date());
  live = live.map(x => x.sessionId === B ? { ...x, status: 'busy' } : x); writeFileSync(LIVE, JSON.stringify(live));
  const tc = Date.now();
  const changed = await until(() => posts.find(p => p.at > tc && st(p, B)?.state === 'working'), 6000);
  check('G4 a change (B starts working) reaches the board within a round or two - not after the heartbeat', !!changed && changed.at - tc < 1500, changed ? `${changed.at - tc} ms` : 'not sent');

  // the board hangs (accepts, never answers): ONE request waits, nothing stacks behind it, and the gateway answers at once
  mode = 'hang'; const nh = posts.length; await sleep(3000);
  const stacked = posts.length - nh, hz = await health();
  check('G5 the board hangs: one request waits (no pile-up over 3 s of 0.5-s rounds), and the gateway still answers /healthz at once', stacked === 1 && hz != null && hz < 500, `${stacked} requests · healthz ${hz} ms`);

  // the board is down (its service.json names a process that is gone): no request at all, the gateway is unaffected
  svc(2 ** 22 - 1); await sleep(16_000);                       // let the hung request time out (raw: 15 s) first
  mode = 'ok'; const nd = posts.length; await sleep(2500);
  const hz2 = await health();
  check('G6 the board is down: no request in 2.5 s, the gateway answers /healthz at once and keeps running', posts.length === nd && hz2 != null && hz2 < 500 && gw.exitCode == null, `${posts.length - nd} requests · healthz ${hz2} ms`);

  // it comes back: sent again, and the activity log names the failure and the return - never a silent catch (T-L)
  svc(process.pid); const nb = posts.length;
  const back = await until(() => posts.slice(nb).find(p => p.clean), 5000);
  // the gateway writes «again» when the board's answer reaches it - after the stand-in saw the request, so wait for the line
  const actNow = () => (existsSync(PATHS.activity) ? readFileSync(PATHS.activity, 'utf8') : '');
  const act = (await until(() => (/agents on the whiteboard again/.test(actNow()) ? actNow() : null), 5000)) || actNow();
  check('G7 the board is back: sent again, and the activity log has the failure («did not answer») and the return («again»)',
    !!back && /did not answer the agents snapshot/.test(act) && /agents on the whiteboard again/.test(act), `${back ? 'sent' : 'not sent'} · ${(act.match(/"tool":"agents"[^\n]*/g) || []).slice(-2).join(' | ').slice(0, 200)}`);
  check('G8 every snapshot the gateway sent was accepted by the board (no 400) and none was refused for its secret', posts.length > 0 && posts.every(p => p.auth && !p.why),
    posts.filter(p => p.why).map(p => p.why).slice(0, 2).join(' | '));
  const asked = posts.map(p => st(p, Q)).filter(Boolean);
  check('G8 ...and they carried the one state that is the owner\'s turn: the chat that asked them is there with the word «owner» - never a name - and the board kept it',
    asked.length > 0 && asked.every(c => c.owner === 'owner') && posts.every(p => !JSON.stringify(p.body).includes('"owner":"Alex')), JSON.stringify(asked[0] || null).slice(0, 200));
  }

  // Group by snapshot.at: the immediate retry reuses exactly that snapshot.
  // A later timer round must never be mistaken for a retry (or a third try).
  const rows = file => existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const scenario = async (name, outcomes, code = null) => {
    const actStart = rows(PATHS.activity).length;
    mode = { name, outcomes };
    scenarios.set(name, mode);
    writeFileSync(FAULT + '.next', JSON.stringify({ name, code }));
    renameSync(FAULT + '.next', FAULT);
    const complete = await until(() => {
      const seen = rows(TRACE).filter(x => x.scenario === name);
      const snapshots = [...new Set(seen.map(x => x.snapshot))];
      return snapshots.length >= 2 ? seen.filter(x => x.snapshot === snapshots[0]) : null;
    }, 30_000);   // a ceiling, not a timing under test: the next round comes with the 1.5-s heartbeat; 10 s went red in staging 7/12 14.1x at load 30-60
    if (!complete) throw new Error(`scenario ${name}: fewer than two completed gateway rounds`);
    const hits = posts.filter(p => p.scenario === name && p.body?.at === complete[0].snapshot);
    const acts = rows(PATHS.activity).slice(actStart);
    return { tries: complete, hits, acts, detail: `${complete.map(x => x.code || x.status).join(' -> ')}; board=${hits.map(p => `${p.conn}:${p.outcome}`).join(',')}` };
  };
  for (const code of ['UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE']) {
    const s = await scenario(`recover-${code}`, ['close', 200], code === 'UND_ERR_SOCKET' ? null : code);
    check(`R1 gateway retries ${code} once and delivers`, s.tries.length === 2 && s.tries[0].code === code && s.tries[1].status === 200
      && s.hits.length === 2 && s.hits[0].conn !== s.hits[1].conn && !!s.hits[1].clean && s.hits.every(p => p.auth), s.detail);
    check(`R6 gateway logs successful retry ${code}`, s.acts.some(a => a.tool === 'agents' && a.outcome === 'ok'
      && /second try/.test(a.detail) && a.detail.includes(code)), s.detail);
  }
  const twice = await scenario('both-closed', ['close', 'close', 200]);
  check('R3 gateway stops after exactly two closed sockets', twice.tries.length === 2 && twice.hits.length === 2
    && twice.tries.every(t => t.code === 'UND_ERR_SOCKET') && twice.hits.every(p => p.outcome === 'close'), twice.detail);
  check('R5 gateway logs the socket cause code', twice.acts.some(a => a.tool === 'agents' && a.outcome === 'error'
    && /fetch failed \(UND_ERR_SOCKET\)/.test(a.detail)), JSON.stringify(twice.acts.filter(a => a.tool === 'agents')));
  for (const code of [400, 500]) {
    const s = await scenario(`answer-${code}`, [code]);
    check(`R4 gateway never retries HTTP ${code}`, s.tries.length === 1 && s.tries[0].status === code && s.hits.length === 1, s.detail);
  }
  // A real refused port, with a live service pid. The fetch trace counts attempts
  // even though no server can see them. No timer-only failure can satisfy M2.
  const absent = http.createServer();
  await new Promise((resolve, reject) => { absent.once('error', reject); absent.listen(0, '127.0.0.1', resolve); });
  const absentPort = absent.address().port; await new Promise(resolve => absent.close(resolve));
  svc(process.pid, absentPort);
  const refused = await scenario('refused', [200]);
  check('R2 gateway never retries a refused port', refused.tries.length === 1 && refused.tries[0].code === 'ECONNREFUSED'
    && refused.hits.length === 0, refused.detail);
  svc(process.pid);
  const recovered = await scenario('back-after-refused', [200]);
  check('R9 control the real board receives again after the failure', recovered.tries.length === 1 && recovered.hits[0]?.clean != null
    && recovered.hits[0].auth && (await once()) != null, recovered.detail);
} catch (e) { check('no exception', false, e.stack); }
finally { await run.stop(gw); run.close(); }
console.log(`\n${fails.length ? `DUMPET ${fails.length}: ${fails.join(' ')}` : 'ALLE OK'} (remote-agents-gateway: B9-data, the real gateway → board)`);
process.exit(fails.length ? 1 : 0);
