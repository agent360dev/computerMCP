// 3/12 (W2b finding, 0.5.x): verifyStart's final round asked for a fresh list
// with waitMs=0 after sleeping past its deadline; the «not known» answer (null)
// replaced the earlier measurement, and a chat seen and still alive was
// reported «verified live: NO». Red on that code, green on the fix
// (mutant BRO1 in .github/mutanter-gateway.json).
// Run: TMPDIR="$PWD/.tmp" node test/remote-bridge-start-deadline.mjs
import { join } from 'node:path';
import { ROOT, b, project, start, call, calls, json, checks, cleanup, sleep } from './fixtures/k1-http.mjs';
const c = checks('remote-bridge-start-deadline');
// 3/12: the MCP SDK is loaded before the gateway starts, not between /token and the first POST /mcp. Measured at load 88-112:
// importing it there took about 13 s, and that POST failed 5 of 5 times («fetch failed», ECONNRESET where the cause was printed;
// likely the /token keep-alive socket, idle past the gateway's 5-s keep-alive). Loaded first, it connected every time.
await Promise.all(['index.js', 'streamableHttp.js'].map(p => import(join(ROOT, 'mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm/client', p))));
try {
  project('deadline'); await start();
  // 4/12: 30 s, not W2b's 3 - at load 90-174 the fixture chat had not started within 3 s (the premise was red, not the finding),
  // and in a 15-s window at load 104-130 even the fixed code said NO (seen once, likely after the deadline). The fixture never
  // reaches «ok» (no Terminal, no tty), so every call runs its rounds to the deadline. Then three re-checks of the same request
  // (15 s each, bridge_start's own re-check): one call did not always catch the old code under load - 1 of 2 runs at load 70-94
  // said «yes» (likely a round's synchronous ps in startState carried it past the deadline with a real list), so every call
  // must say «yes». The fixture chat lives 180 s (k1-http-process.cjs).
  // The premise, per call: a list read showed the chat at least MARGIN s before that call answered (watched in calls.jsonl
  // while it runs), so the code under test had a round to read it in; and the chat is still alive after the last call.
  // Without it: UMÅLT, exit 2 - never a K1B verdict.
  const WAITS = [30, 15, 15, 15], MARGIN = 5, t0 = Date.now(), seenAt = [], asked = [];
  let counted = 0, done = false;
  const seen = () => { try {
    const all = calls('claude'), own = all.find(x => x.argv.includes('--session-id')), sid = own?.argv[own.argv.indexOf('--session-id') + 1];
    return sid ? all.filter(x => x.argv[0] === 'agents' && (x.live || []).some(l => l.sessionId === sid)).length : 0;
  } catch { return counted; } };   // a line being written
  const watch = (async () => { while (!done) { for (const n = seen(); counted < n; counted++) seenAt.push(Date.now() - t0); await sleep(100); } })();
  try {
    for (const wait_seconds of WAITS) {
      const from = Date.now() - t0, r = await call('bridge_start', { project: 'deadline', prompt: 'K1 deadline fixture task', request_id: 'k1-deadline', wait_seconds });
      asked.push({ wait_seconds, from, answered: Date.now() - t0, r, live: /verified live: yes/.test(r.t) ? 'yes' : 'NO' });
    }
  } finally { done = true; }
  await watch;
  const rec = b.start('k1-deadline'), observed = calls('claude').filter(x => x.argv[0] === 'agents').flatMap(x => x.live || []).filter(x => x.sessionId === rec?.session_id);
  const last = observed.at(-1);
  let alive = false;
  if (last) try { process.kill(last.pid, 0); alive = true; } catch { /* the fixture exited */ }
  const actual = json(rec?.detail)?.state;
  const inTime = (x) => seenAt.some(t => t >= x.from && t <= x.answered - MARGIN * 1000);
  const facts = JSON.stringify({ calls: asked.map(x => ({ wait: x.wait_seconds, from: x.from, answered: x.answered, seen: inTime(x), live: x.live })),
    seenAt, observations: observed.length, alive, actual });
  if (!(alive && asked.length === WAITS.length && asked.every(inTime))) {
    console.log(`UMÅLT: forudsaetningen holdt ikke (attrappen set i en liste mindst ${MARGIN} s foer hvert svar, og stadig i live) - ingen K1B-dom - ${facts}`);
    process.exitCode = 2;
  } else {
    c.check('K1B-forudsaetning gatewayen har set den stadig levende attrap', asked.every(x => !x.r.isError) && observed.length >= 1 && actual?.prompt_received === true, facts);
    c.check('K1B-start seneste observerede live-session bevares ved frist', alive && observed.length >= 1
      && actual?.session_verified === true && actual?.one_process === true && asked.every(x => x.live === 'yes'),
      asked.map(x => `${x.wait_seconds} s: verified live ${x.live}`).join(' · ') + ' · ' + asked.at(-1).r.t);
    c.finish();
  }
} catch (e) { console.error(`HARNESS ERROR: ${e.stack}`); process.exitCode = 2; }
finally { await cleanup(); }
