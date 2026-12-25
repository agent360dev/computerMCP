// The agents snapshot meets a keep-alive connection the whiteboard closed just as the gateway reused it
// (FUND-agents-snapshot-fetch-failed 20/11: «fetch failed» 14 times that day at a healthy board, 5 of 77 at 14.xx).
//
// Measured 20/11 (Node 22.22.1, undici 6.23.0), with the board in its OWN process as in real life:
//  - Node's http server closes an idle keep-alive connection after keepAliveTimeout 5 s + keepAliveTimeoutBuffer 1 s.
//  - undici would drop it itself after ~4 s, but only while the gateway's event loop turns. A sync step in model()
//    (`claude agents --json` is an execFileSync, slow under swap) holds it, so the next POST reuses the closed
//    connection: «fetch failed», cause ECONNRESET. A board that closes as the request arrives: cause UND_ERR_SOCKET
//    «other side closed». An immediate second try took a fresh connection and got 200 every time (12 of 12 runs,
//    with up to 6 stale connections in the pool).
// So: ONE more try on those socket-closed codes - never on an answer (4xx/5xx), a timeout or a refused port - and the
// cause code beside the message, so the live log names it.
//   node --no-warnings test/remote-agents-retry.mjs
// Only ephemeral ports (port 0); one child process (the board in its own process, killed at the end). Every check runs on
// its own (a throw is that check's DUMP), so a tree without the retry is red check by check.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..');
const DIR = mkdtempSync(join(tmpdir(), 'agents-retry-'));
process.env.CMCP_REMOTE_DIR = DIR; process.env.CMCP_STATE_DIR ||= DIR;      // never the person's own state folders
const O = await import(join(ROOT, 'mcp-server', 'remote', 'overview.js'));
const { WhiteboardProxy } = await import(join(ROOT, 'mcp-server', 'remote', 'whiteboard.js'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 260) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const t = async (l, fn) => { try { const r = await fn(); const [ok, d] = Array.isArray(r) ? r : [r, '']; check(l, !!ok, d); } catch (e) { check(l, false, `threw: ${e.message}`); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const SECRET = 'retry-test-secret';
const model = () => ({ at: Date.now(), liveKnown: true, postbud: { working: false, lastCheck: null }, counts: {}, actions: [], chats: [] });
const svcDir = (port, pid = process.pid) => { const d = mkdtempSync(join(tmpdir(), 'agents-retry-wb-')); writeFileSync(join(d, 'service.json'), JSON.stringify({ pid, port, secret: SECRET }), { mode: 0o600 }); return d; };
/// the real proxy (real fetch, real keep-alive pool) - beatMs 0, so every call sends
const sender = (dir, log, m = model) => O.agentsSender({ whiteboard: new WhiteboardProxy(dir), beatMs: 0, model: m,
  status: { error: (k, msg) => log.errs.push(msg), activity: (x) => log.acts.push(x) } });
const newLog = () => ({ errs: [], acts: [] });

/// an in-process stand-in board: decide({ nth, i }) per request - nth is its number on its own connection, i overall.
/// 'ok' = 200, a number = that status (400 bad_snapshot), 'close' = the connection is destroyed instead of an answer (as a board closing it)
async function board(decide) {
  const hits = []; let conns = 0;
  const srv = http.createServer((req, res) => {
    const s = req.socket; s.nth = (s.nth || 0) + 1;
    req.resume(); req.on('end', () => {
      const d = decide({ nth: s.nth, i: hits.length });
      hits.push({ conn: s.id, nth: s.nth, d, auth: req.headers.authorization === `Bearer ${SECRET}` });
      if (d === 'close') return s.destroy();
      const st = typeof d === 'number' ? d : 200;
      res.writeHead(st, { 'content-type': 'application/json' });
      res.end(JSON.stringify(st === 200 ? { ok: true, chats: 0, changed: 0 } : { error: st === 400 ? 'bad_snapshot' : 'internal', why: 'chats[0].owner' }));
    });
  });
  srv.on('connection', (s) => { s.id = ++conns; });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { hits, dir: svcDir(srv.address().port), close: () => new Promise(r => { srv.closeAllConnections?.(); srv.close(r); }) };
}
const shape = (hits) => hits.map(h => `${h.conn}.${h.nth}:${h.d}`).join(' ');

// --- R0: the real mechanism. The board in its own process with Node's own keep-alive (nothing set), the gateway's sync
// step held past the board's close. On 27ad04b the second send is «fetch failed».
await t('R0 the board closes an idle keep-alive connection while a sync step holds the gateway: the next send still reaches the board (second try, ECONNRESET), and the failed try never reached it', async () => {
  const code = `import http from 'node:http'; let conns = 0;
    const s = http.createServer((req, res) => { const k = req.socket; k.nth = (k.nth || 0) + 1; req.resume();
      req.on('end', () => { console.log(JSON.stringify({ hit: [k.id, k.nth] })); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true,"chats":0,"changed":0}'); }); });
    s.on('connection', (k) => { k.id = ++conns; k.on('close', () => console.log(JSON.stringify({ closed: k.id }))); });
    s.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ port: s.address().port, keepAliveTimeout: s.keepAliveTimeout, buffer: s.keepAliveTimeoutBuffer ?? null })));`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const lines = []; let buf = '';
  child.stdout.on('data', (b) => { buf += b; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  try {
    for (let w = 0; w < 100 && !lines.some(l => l.port); w++) await sleep(50);
    const info = lines.find(l => l.port); if (!info) return [false, 'the stand-in board did not start'];
    const log = newLog(); let hold = 0;
    // model() is where the gateway's sync step sits (execFileSync `claude agents`): held 9 s on the second round,
    // past the board's 5 + 1 s idle close, so neither undici's own 4-s drop nor the board's FIN is seen in between
    const send = sender(svcDir(info.port, child.pid), log, () => { if (hold) { const until = Date.now() + hold; while (Date.now() < until) { /* held */ } } return model(); });
    // the connection rests idle in the pool first, as between two real rounds (measured: right after an answer undici has
    // not put it back yet, and then it never meets the race - 27ad04b passed R0 that way)
    const r1 = await send(); await sleep(200); hold = 9_000;
    const r2 = await send();
    await sleep(100);
    const hits = lines.filter(l => l.hit).map(l => l.hit.join('.')), closed = lines.filter(l => l.closed).map(l => l.closed);
    // positive control: the board DID close connection 1 before the second round (else the race was not made)
    const raced = closed.includes(1) && hits.length >= 1 && hits[0] === '1.1';
    return [r1.sent && raced && r2.sent === true && r2.retried === 'ECONNRESET' && hits.join(' ') === '1.1 2.1' && log.errs.length === 0,
      `keepAlive ${info.keepAliveTimeout}+${info.buffer} ms · r2 ${JSON.stringify(r2)} · board saw ${hits.join(' ')} · closed ${closed} · errs ${log.errs.join(' | ')}`];
  } finally { child.kill('SIGKILL'); }
});

// --- R1: the board closes the reused connection as the request arrives (UND_ERR_SOCKET «other side closed»)
let r1log = newLog();
await t('R1 the board closes the reused keep-alive connection as the request arrives: ok at the second try, on a fresh connection', async () => {
  const b = await board(({ nth }) => (nth >= 2 ? 'close' : 'ok'));
  try {
    const send = sender(b.dir, r1log);
    const first = await send(); await sleep(200);           // the connection is back in the pool, idle
    const second = await send();
    // positive control: the second send DID meet the closed connection (1.2:close), else this check proves nothing
    return [first.sent && second.sent === true && second.retried === 'UND_ERR_SOCKET' && shape(b.hits) === '1.1:ok 1.2:close 2.1:ok' && b.hits.every(h => h.auth) && r1log.errs.length === 0,
      `${JSON.stringify(second)} · board saw ${shape(b.hits)} · errs ${r1log.errs.join(' | ')}`];
  } finally { await b.close(); }
});
await t('R1b ... and the activity log names the first try\'s code once (the live measurement), with no error line', () => {
  const ok = r1log.acts.filter(a => a.outcome === 'ok' && /second try/.test(a.detail) && /UND_ERR_SOCKET/.test(a.detail));
  return [ok.length === 1 && !r1log.acts.some(a => a.outcome === 'error'), JSON.stringify(r1log.acts).slice(0, 240)];
});

// --- R2: an ANSWER is never tried again
await t('R2 the board answers 400 bad_snapshot: exactly one request - an answer is not retried', async () => {
  const b = await board(() => 400);
  try {
    const log = newLog(); const r = await sender(b.dir, log)();
    return [!r.sent && /400 bad_snapshot/.test(r.why) && b.hits.length === 1 && !r.retried, `${r.why} · board saw ${shape(b.hits)}`];
  } finally { await b.close(); }
});
await t('R2b the board answers 500: exactly one request', async () => {
  const b = await board(({ i }) => (i === 0 ? 'ok' : 500));
  try {
    const log = newLog(); const send = sender(b.dir, log); await send(); await sleep(100); const r = await send();
    return [!r.sent && /refused the agents snapshot: 500 internal/.test(r.why) && b.hits.length === 2, `${r.why} · board saw ${shape(b.hits)}`];
  } finally { await b.close(); }
});

// --- R3: two failures in a row - an error, and never a third try
let r3log = newLog();
await t('R3 the connection closes on the first try AND on the fresh one: an error, after exactly two tries (never a third)', async () => {
  const b = await board(({ i }) => (i === 0 ? 'ok' : 'close'));
  try {
    const send = sender(b.dir, r3log);
    await send(); await sleep(200);
    const r = await send();
    return [!r.sent && /did not answer the agents snapshot: fetch failed/.test(r.why) && shape(b.hits) === '1.1:ok 1.2:close 2.1:close' && r3log.errs.length === 1
      && r3log.acts.filter(a => a.outcome === 'error').length === 1, `${r.why} · board saw ${shape(b.hits)} · errs ${r3log.errs.length}`];
  } finally { await b.close(); }
});
await t('R4 the logged reason carries the cause code beside the message («fetch failed (UND_ERR_SOCKET)»), in status and the activity log', () => {
  const a = r3log.acts.find(x => x.outcome === 'error');
  return [/fetch failed \(UND_ERR_SOCKET\)/.test(r3log.errs[0] || '') && /fetch failed \(UND_ERR_SOCKET\)/.test(a?.detail || ''), `${r3log.errs[0]} · ${a?.detail}`];
});

// --- R5: which errors are tried again - a stand-in proxy that throws what fetch throws
const fetchFailed = (code) => Object.assign(new TypeError('fetch failed'), code ? { cause: Object.assign(new Error(`socket: ${code}`), { code }) } : {});
const timeout = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError', code: 23 });
async function stub(errors, answer = { status: 200, json: { ok: true, chats: 0, changed: 0 } }) {
  let calls = 0; const log = newLog();
  const s = O.agentsSender({ whiteboard: { svc: () => ({}), raw: async () => { const e = errors[calls++]; if (e) throw e; return answer; } }, beatMs: 0, model,
    status: { error: (k, msg) => log.errs.push(msg), activity: (x) => log.acts.push(x) } });
  return { r: await s(), calls, log };
}
for (const code of ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']) {
  await t(`R5 ${code}: tried once more, sent`, async () => { const { r, calls } = await stub([fetchFailed(code)]); return [r.sent && calls === 2 && r.retried === code, `${JSON.stringify(r)} · ${calls} calls`]; });
}
for (const [name, e] of [['ECONNREFUSED (nothing listens)', fetchFailed('ECONNREFUSED')], ['UND_ERR_CONNECT_TIMEOUT', fetchFailed('UND_ERR_CONNECT_TIMEOUT')],
  ['«fetch failed» with no cause code', fetchFailed(null)], ['the 15-s timeout (3 times in the live log 20/11)', timeout()], ['a plain error', new Error('boom')]]) {
  await t(`R5 ${name}: NOT tried again - one call, logged`, async () => { const { r, calls, log } = await stub([e, e]); return [!r.sent && calls === 1 && log.errs.length === 1 && !r.retried, `${r.why} · ${calls} calls`]; });
}
await t('R5 the socket closes on both tries: exactly two calls, never a third', async () => {
  const { r, calls } = await stub([fetchFailed('ECONNRESET'), fetchFailed('ECONNRESET'), fetchFailed('ECONNRESET')]);
  return [!r.sent && calls === 2 && /fetch failed \(ECONNRESET\)/.test(r.why), `${r.why} · ${calls} calls`];
});
await t('R5 a socket close, then an answer 400 on the fresh connection: two calls, the 400 is the reason (not retried again)', async () => {
  const { r, calls } = await stub([fetchFailed('UND_ERR_SOCKET')], { status: 400, json: { error: 'bad_snapshot', why: 'x' } });
  return [!r.sent && calls === 2 && /400 bad_snapshot/.test(r.why), `${r.why} · ${calls} calls`];
});
await t('R5 a refused port names its code too («fetch failed (ECONNREFUSED)»)', async () => {
  const { r } = await stub([fetchFailed('ECONNREFUSED')]); return [/fetch failed \(ECONNREFUSED\)/.test(r.why), r.why];
});

console.log(`\n${fails.length ? `DUMPET ${fails.length}: ${fails.join(' ')}` : 'ALLE OK'} (remote-agents-retry: one more try on a closed keep-alive connection)`);
process.exit(fails.length ? 1 : 0);
