// A stand-in for an installed whiteboard release's server, for the STARTER's own tests (test/whiteboard-starter.mjs,
// test/whiteboard-purge-starter.mjs, test/rv-starter-fallback.mjs). It is NOT the whiteboard and holds none of its code
// (#1200): only node: modules. The tests copy this file into a throw-away release folder as whiteboard/server/main.js (or
// service.js), and the starter under test runs it as it would run a real release.
//
// What it does, as a real service does towards the starter: listens on 127.0.0.1 (--port <n>; 0 or none = a free port), writes
// service.json (its pid and port) and a status.json heartbeat every second into CMCP_WHITEBOARD_DIR, and answers /healthz with
// the sha it was given (CMCP_WHITEBOARD_SHA) and its pid. Switches (environment, all optional - the starter hands its own
// environment on to what it starts):
//   STANDIN_MODE=hung       starts and never listens or answers (a release that hangs)
//   STANDIN_MODE=die        ends at once with exit 1 (a release that dies before it is verified)
//   STANDIN_CRASH=<file>    while that file exists: exit 1 one second after start (a release that keeps crashing)
//   STANDIN_CRASH_ONCE=<file>  if that file exists: remove it and exit 1 after 2.5 s (crashes once, after it was verified)
//   STANDIN_PROBE=<file>    append one JSON line at start (pid, argv, env, whether stdin is /dev/null) and one per IPC message
//                           it gets; the listener for messages is put up late (STANDIN_LISTEN_MS, 500), as a slow service does
//   STANDIN_WHO=<label>     goes into every probe line (two starters on one data folder)
import http from 'node:http';
import { writeFileSync, appendFileSync, existsSync, rmSync, fstatSync, statSync } from 'node:fs';
import { join } from 'node:path';

const D = process.env.CMCP_WHITEBOARD_DIR, P = process.env.STANDIN_PROBE, WHO = process.env.STANDIN_WHO || 'standin';
const mode = process.env.STANDIN_MODE || '';
const probe = (o) => { if (P) appendFileSync(P, JSON.stringify({ who: WHO, pid: process.pid, ...o }) + '\n'); };

if (mode === 'die') process.exit(1);

let stdinNull = null;
try { const a = fstatSync(0), b = statSync('/dev/null'); stdinNull = a.isCharacterDevice() && a.rdev === b.rdev; } catch { stdinNull = 'no fd 0'; }
probe({ ev: 'start', argv: process.argv, env: process.env, stdinNull });
setTimeout(() => process.on('message', (m) => probe({ ev: 'msg', msg: m })), Number(process.env.STANDIN_LISTEN_MS) || 500);

if (mode === 'hung') setInterval(() => {}, 1000);
else {
  const i = process.argv.indexOf('--port');
  const want = i >= 0 ? Number(process.argv[i + 1]) || 0 : 0;
  const s = http.createServer((q, r) => {
    r.setHeader('content-type', 'application/json');
    r.end(JSON.stringify({ ok: true, sha: process.env.CMCP_WHITEBOARD_SHA || null, pid: process.pid, starter: process.env.CMCP_WHITEBOARD_STARTER || null }));
  });
  s.listen(want, '127.0.0.1', () => {
    const port = s.address().port;
    writeFileSync(join(D, 'service.json'), JSON.stringify({ pid: process.pid, port, startedAt: Date.now() }));
    const beat = () => writeFileSync(join(D, 'status.json'), JSON.stringify({ pid: process.pid, heartbeatAt: Date.now(), port }));
    beat(); setInterval(beat, 1000);
  });
  const crash = process.env.STANDIN_CRASH, once = process.env.STANDIN_CRASH_ONCE;
  if (crash && existsSync(crash)) setTimeout(() => process.exit(1), 1000);
  else if (once && existsSync(once)) { rmSync(once); setTimeout(() => process.exit(1), 2500); }
}
