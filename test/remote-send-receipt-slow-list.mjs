// Remote keeps answering - receipts, requests to connect, token refreshes - while Claude Code's list of sessions is slow to read.
// Reported by the owner 1-2 December 2026: an AI connected to Remote repeatedly showed no visible approval and gave no receipt for an
// instruction it had sent. Counted in the gateway's own log (activity.jsonl, its tunnel lines; 1 December 12:00 to 2 December 03:00,
// local time): 13 calls reached the tunnel and got no answer («Unable to reach the origin service»: in 7 the connection was reset, in 6
// the connect itself timed out) - 11 to /mcp and 2 to /token, 8 of them between 01:27 and 01:44. The log does not say why, and this
// test does not claim that those 13 calls met a slow read.
// What it holds fast is the mechanism that could do it: the build running then (fe76cdc) read Claude Code's list of sessions
// SYNCHRONOUSLY (`claude agents --json`, 15-s timeout) from its timers and twice inside bridge_send, so while one read ran the whole
// gateway answered nothing: no receipt lookup, no token refresh, and a request to connect did not reach the panel.
// test/remote-agents-async.mjs A proves /healthz and an unauthenticated /mcp; this test is the same course of events as a connected AI
// lives it, on the REAL gateway (cli.js serve --enable, test mode, port 0, its own temporary folders, a scripted `claude` whose
// `agents` sleeps 20 s on every read), with OAuth/PKCE and the SDK's StreamableHTTP client:
//   K0  the condition     the scripted `claude agents` was asleep when the instruction was sent and when its receipt came
//   K1  the receipt       bridge_send answers with its receipt - the delivery's number and its state - within 10 s. The call waits
//                         3 s for the chat's own hook to take the instruction (by design; the list is read meanwhile) and at most
//                         3 s more for a list read after that: about 6 s. 10 s leaves 4 s for a loaded Mac and is far below what one
//                         wait of the old length gives (15 s + 3 s). Before 2 December it waited 15 s for the list twice: 33 s
//   K1c its honesty       a list that is not read yet is «not known yet», and the receipt says that: it does not call the chat
//                         closed, open or working, and it does not say that nothing can start it
//   K1b its lookup        bridge_delivery(N) names that delivery and its state (time shown, not judged)
//   K2  still answering   for 25 s from the moment the instruction is sent, /healthz answers within 1.5 s in at least 80 % of the
//                         probes and never twice slow in a row (a plain node HTTP server is probed beside it: the control)
//   K3  the approval      a NEW AI asks to connect 2 s after the instruction was sent: its request is in status.json - what the
//                         panel shows under «Venter på dig» - within 5 s
//   K4  the connection    the connected AI's next call (tools/list), 4 s after, is answered within 3 s
//   K5  the refresh       another connected AI renews its token, 6 s after, within 3 s (an unanswered refresh is how a connection
//                         is lost, and a lost connection needs a new approval on the Mac)
//   K6  nothing unseen    no postbud is asked for on a list that is not known: none when the receipt comes, and none before a read
//                         that started after the send has ended (the gateway's own 30-s round is switched off here; the postbud is
//                         a stand-in that only writes a line)
//   K7  not dropped       ...and once that list is read, the postbud IS asked for: the decision was postponed, not lost
// K2-K5 were measured «while the instruction is being sent» until the receipt came in seconds; the window is now the 25 s after it.
// Measured 2 December 2026: red on fe76cdc (K2-K5), green on 20e5203 and on 5bad6ee. Needs mcp-server/node_modules.
//   TMPDIR="$PWD/.tmp" node --no-warnings test/remote-send-receipt-slow-list.mjs
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime, until, sleep } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..');
const run = testRuntime('send-slow-'), { spawn } = run;
const REMOTE_DIR = run.dirs.remote, BIN = run.dirs.bin, F = join(run.root, 'fake');
mkdirSync(F);
const { signPayload, PATHS, readJSON, remoteStopEpoch } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const load = () => { try { return execFileSync('/usr/sbin/sysctl', ['-n', 'vm.loadavg'], { encoding: 'utf8' }).trim(); } catch { return '?'; } };

// The scripted Claude Code (as in remote-agents-async.mjs): `agents` logs its start and end and does what <fake>/mode says.
const CLAUDE = join(BIN, 'claude'), LOG = join(F, 'agents.log'), LIVE = join(F, 'live.json'), MODE = join(F, 'mode');
writeFileSync(CLAUDE, `#!/bin/sh
D=${JSON.stringify(F)}
if [ "$1" = agents ]; then
  echo "start $$" >> "$D/agents.log"
  m=$(cat "$D/mode" 2>/dev/null)
  case "$m" in
    sleep*) sleep "\${m#sleep}" ;;
  esac
  cat "$D/live.json"
  echo "end $$" >> "$D/agents.log"
  exit 0
fi
echo "[]"
`, { mode: 0o755 });
const mode = (m) => writeFileSync(MODE, m);
const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);
const asleep = () => { const l = lines(LOG); return l.filter(x => x.startsWith('start')).length > l.filter(x => x.startsWith('end')).length; };
const ended = () => lines(LOG).filter(x => x.startsWith('end')).length;
writeFileSync(LIVE, '[]'); mode('fast');
// The postbud's stand-in (CMCP_TEST_POSTBUD_CMD, honoured only in a test run): it starts no Claude session - it writes how many
// reads of the list had ENDED when the gateway asked for a postbud.
const STARTS = join(F, 'starts.txt'), STUB = join(BIN, 'postbud-start');
writeFileSync(STUB, `#!/bin/sh\nD=${JSON.stringify(F)}\necho "started $(grep -c '^end' "$D/agents.log")" >> "$D/starts.txt"\necho "postbud started in $D - it checked the queue (stub)"\n`, { mode: 0o755 });

const KEY = randomBytes(32), approvals = {};
let seq = 1;
const control = () => writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: Date.now() + 3600_000,
  stopEpoch: remoteStopEpoch(), revokedClients: [], approvals })));
async function gateway() {
  writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [REMOTE_DIR], whiteboard: { controlBoard: false }, postbud: { onDemand: true } }));
  rmSync(PATHS.status, { force: true });
  const gw = spawn(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR,
    CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CMCP_CLAUDE_BIN: CLAUDE,
    CMCP_AGENTS_REFRESH_MS: '1000', CMCP_TEST_POSTBUD_CMD: STUB, CMCP_POSTBUD_CHECK_MS: '600000' }, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; gw.stderr.on('data', d => { err += d; });
  const st = await until(() => { if (gw.exitCode !== null) throw new Error(`gateway exited ${gw.exitCode}: ${err.slice(-300)}`); const s = readJSON(PATHS.status); return s?.pid === gw.pid && s.port ? s : null; }, 120_000);
  if (!st) throw new Error(`gateway did not start: ${err.slice(-300)}`);
  return { gw, base: `http://127.0.0.1:${st.port}` };
}
const timed = async (fn) => { const t = Date.now(); try { return { v: await fn(), ms: Date.now() - t }; } catch (e) { return { v: null, ms: Date.now() - t, err: e.message }; } };
const get = async (url, ms = 4000) => { const t = Date.now(); try { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); await r.text(); return Date.now() - t; } catch { return null; } };

// OAuth as a connecting AI does it (registration, PKCE, the owner's signed approval, the code for a token). `approve: false` stops
// after the request: it then waits for the owner, as a new connection does until they press in the panel.
const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
const LONG = () => AbortSignal.timeout(120_000);
async function oauth(base, name, { approve = true, onRegistered = () => {} } = {}) {
  const reg = await (await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: [REDIRECT] }), signal: LONG() })).json();
  onRegistered(reg.client_id);
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = await (await fetch(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT,
    code_challenge: challenge, code_challenge_method: 'S256', state: 'send-slow' }), { signal: LONG() })).text();
  if (!approve) return { reg };
  const wait = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pending = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id), 60_000);
  if (!pending) throw new Error('the request to connect never reached status.json');
  approvals[pending.requestId] = { decision: 'approve', scopes: ['read', 'execute'], at: Date.now() }; control();
  const location = await until(async () => (await (await fetch(base + wait, { signal: LONG() })).json()).location, 60_000);
  if (!location) throw new Error('the approval did not finish');
  const token = await (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(location).searchParams.get('code'), code_verifier: verifier, redirect_uri: REDIRECT,
      client_id: reg.client_id, ...(reg.client_secret ? { client_secret: reg.client_secret } : {}) }), signal: LONG() })).json();
  if (!token.access_token) throw new Error(`no access token: ${JSON.stringify(token).slice(0, 200)}`);
  return { reg, token };
}

const SID = 'a1a1a1a1-aaaa-4bbb-8ccc-0000000000a1';
let gw = null, ctl = null, client = null;
try {
  console.log(`load at start: ${load()}`);
  control();
  gw = await gateway();
  const base = gw.base;
  // two connected AIs while `claude agents` answers at once: A sends the instruction, C renews its token later
  const A = await oauth(base, 'ChatGPT'), C = await oauth(base, 'Second AI');
  const sdk = p => import(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client', p));
  const { Client } = await sdk('index.js'), { StreamableHTTPClientTransport } = await sdk('streamableHttp.js');
  client = new Client({ name: 'send-slow-test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${A.token.access_token}` } } }));
  const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 170_000 }); return (r.isError ? 'REFUSED: ' : '') + r.content.map(c => c.text || '').join('\n'); };
  { const b = new Bridge(); try { b.register({ agent: 'claude', sessionId: SID, label: 'lukket chat', waitMinutes: 0 }); } finally { b.close(); } }
  ctl = spawn(process.execPath, ['-e', "require('http').createServer((q, s) => s.end('ok')).listen(0, '127.0.0.1', function () { console.log(this.address().port); })"], { stdio: ['ignore', 'pipe', 'ignore'] });
  const ctlPort = await new Promise((res, rej) => { ctl.stdout.once('data', d => res(Number(String(d).trim()))); ctl.once('exit', () => rej(new Error('control server exited'))); });
  const fast = await timed(() => call('bridge_overview', {}));
  console.log(`before: bridge_overview with a list that answers at once took ${fast.ms} ms${fast.err ? ' (' + fast.err + ')' : ''}`);

  // ---------- from here every `claude agents` sleeps 20 s ----------
  mode('sleep20'); await sleep(6000);          // the newest list is now older than any reader accepts for a call
  const ended0 = ended(), z0 = asleep();
  const t0 = Date.now(); let sent = null, z1 = false, startsAtReceipt = null;
  const sendP = timed(() => call('bridge_send', { session_id: SID, instruction: 'Ordre til en lukket chat.', wait_seconds: 0 })).then(r => { z1 = asleep(); startsAtReceipt = lines(STARTS).length; sent = r; return r; });
  const known = new Set([A.reg.client_id, C.reg.client_id]);
  // K3: 2 s after the instruction was sent a new AI asks to connect - how long until the panel's file names its request?
  const pendingP = (async () => {
    await sleep(2000);
    const t = Date.now();
    oauth(base, 'Third AI', { approve: false }).catch(() => {});
    const seen = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => !known.has(p.clientId)), 120_000);
    return { ms: seen ? Date.now() - t : null, asleep: asleep() };
  })();
  // K4: 4 s after, the connected AI's next call
  const listP = (async () => { await sleep(4000); const z = asleep(); return { ...(await timed(() => client.listTools(undefined, { timeout: 120_000 }))), asleep: z }; })();
  // K5: 6 s after, the other AI renews its token
  const refreshP = (async () => {
    await sleep(6000); const z = asleep();
    const r = await timed(async () => (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: C.token.refresh_token, client_id: C.reg.client_id, ...(C.reg.client_secret ? { client_secret: C.reg.client_secret } : {}) }), signal: LONG() })).json());
    return { ...r, asleep: z };
  })();
  // K2: one probe a second for 25 s from the moment the instruction is sent (longer while its receipt has not come, at most 170 s)
  const probes = [];
  while ((!sent || Date.now() - t0 < 25_000) && Date.now() - t0 < 170_000) {
    const z = asleep();
    const h = await get(`${base}/healthz`), c = await get(`http://127.0.0.1:${ctlPort}/`);
    probes.push({ h, c, asleep: z });
    await sleep(1000);
  }
  const send = await sendP, pend = await pendingP, list = await listP, refresh = await refreshP;
  const isSlow = (ms) => ms == null || ms >= 1500;
  const slow = probes.filter(p => isSlow(p.h));
  const inRow = probes.some((p, i) => i > 0 && isSlow(p.h) && isSlow(probes[i - 1].h));
  const ctlSlow = probes.filter(p => isSlow(p.c)).length;
  const show = (ps) => ps.slice(0, 16).map(p => `${p.h ?? 'none'}/${p.c ?? 'none'}${p.asleep ? 'z' : ''}`).join(' ');
  const said = send.v || '';
  const receipt = /delivery #(\d+)/.exec(said), state = /Now: (\w+) \(delivery #\d+/.exec(said);
  check('K0 the condition was real: the scripted `claude agents` was asleep (a read started, not ended) when the instruction was sent and when its receipt came',
    z0 && z1, `asleep at the send: ${z0} · at the receipt: ${z1} · ${probes.filter(p => p.asleep).length} of ${probes.length} probes · ${lines(LOG).filter(x => x.startsWith('start')).length} reads started`);
  check('K1 bridge_send answers with its receipt - the delivery\'s number and its state - within 10 s while every read of the list sleeps 20 s',
    !!receipt && !!state && !/^REFUSED/.test(said) && send.ms < 10_000, `after ${send.ms} ms · ${receipt ? 'delivery #' + receipt[1] : 'no number'} · ${state ? 'Now: ' + state[1] : 'no state'}${send.err ? ' · ' + send.err : ''}`);
  check('K1c the receipt says the list of sessions is not known yet - it does not call the chat closed, open or working, and does not say that nothing can start it',
    /not known yet/.test(said) && /NOT decided yet/.test(said) && !/is not open on the Mac|is working|is open and idle|NOT activated|the chat is (closed|idle)/.test(said), said.replace(/\s+/g, ' ').slice(0, 380));
  check('K2 for 25 s from the moment the instruction is sent, /healthz answers within 1.5 s in at least 80 % of the probes and never twice slow in a row (healthz/control ms, z = a read asleep)',
    probes.length >= 5 && slow.length <= Math.floor(probes.length / 5) && !inRow,
    `${slow.length} slow of ${probes.length} probes${inRow ? ', two in a row' : ''} · the control server was slow ${ctlSlow} of ${probes.length} · ${show(slow.length ? slow : probes)}`);
  check('K3 a new AI\'s request to connect, made 2 s after the instruction was sent, is in status.json (the panel\'s «Venter på dig») within 5 s',
    pend.ms != null && pend.ms < 5000, `${pend.ms ?? 'never (120 s)'} ms`);
  check('K4 the connected AI\'s next call (tools/list), 4 s after the instruction was sent, is answered within 3 s',
    Array.isArray(list.v?.tools) && list.ms < 3000, `${list.ms} ms${list.err ? ' · ' + list.err : ''}`);
  check('K5 another connected AI renews its token, 6 s after the instruction was sent, within 3 s',
    !!refresh.v?.access_token && refresh.ms < 3000, `${refresh.ms} ms · ${refresh.v?.access_token ? 'renewed' : JSON.stringify(refresh.v || refresh.err).slice(0, 120)}`);
  // K6/K7: the read in flight at the send began before it, so the first list read AFTER the send is the next one - two reads end first
  const started = await until(() => lines(STARTS)[0], Math.max(1000, 90_000 - (Date.now() - t0)));
  const startMs = started ? Date.now() - t0 : null, endedAtStart = started ? Number(started.split(' ')[1]) : null;
  check('K6 no postbud is asked for on a list that is not known: none when the receipt comes, and none before a read that started after the send has ended',
    startsAtReceipt === 0 && (!started || endedAtStart >= ended0 + 2),
    `asked for at the receipt: ${startsAtReceipt} · reads ended before the send: ${ended0}${started ? ` · ended when the postbud was asked for: ${endedAtStart}` : ' · never asked for'}`);
  check('K7 ...and once that list is read, the postbud IS asked for (within 90 s of the send): the decision was postponed, not dropped',
    !!started, started ? `about ${startMs} ms after the send · ${lines(STARTS).length} start(s)` : 'never (90 s)');
  if (receipt) {
    const dl = await timed(() => call('bridge_delivery', { delivery_id: Number(receipt[1]) }));
    check('K1b bridge_delivery(N) names that delivery and where it stands (time shown, not judged)',
      new RegExp(`#${receipt[1]}\\b`).test(dl.v || '') && /queued|delivered|started|blocked/i.test(dl.v || '') && !/^REFUSED/.test(dl.v || ''), `after ${dl.ms} ms · ${String(dl.v || dl.err).replace(/\s+/g, ' ').slice(0, 160)}`);
  } else check('K1b bridge_delivery(N) names that delivery and where it stands', false, 'no delivery number to ask for');
  console.log(`load at end: ${load()}`);
} catch (e) { check('no exception', false, `${e.cause ? `cause: ${e.cause.code || ''} ${e.cause.message || e.cause} · ` : ''}${e.stack}`); }
finally {
  mode('fast');
  try { await client?.close(); } catch { /* the gateway is going */ }
  if (gw) await run.stop(gw.gw); if (ctl) await run.stop(ctl); run.close();
}
console.log(`\n${fails.length ? `DUMPET ${fails.length}: ${fails.join(' ')}` : 'ALLE OK'} (remote-send-receipt-slow-list: an instruction's receipt, a request to connect and a token refresh while claude agents is slow)`);
process.exit(fails.length ? 1 : 0);
