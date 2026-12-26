// test/remote-tos-vaern.mjs: a preload (node --import) that measures, in a REAL process, what the guard is for. Test only.
//   TOS_TRACE           a JSONL file: every line is { pid, ev, … }
//   - ev 'first-connect': the process's FIRST outgoing socket (diagnostics channel net.client.socket) and whether the guard
//     (mcp-server/remote/tos-vaern.js, Symbol.for('computer-mcp.tos-vaern')) was on at that moment;
//   - ev 'tos-error': every error the REAL setTypeOfService gave. This wrapper sits INSIDE the guard (it is installed first)
//     and throws the error on unchanged - so the guard, or nothing, decides what happens to it;
//   TOS_RESET_PORT + TOS_SIGNAL_DIR: after a fetch's connect to that port, ask tos-nulstil.cjs to reset this very connection and
//     wait (synchronously, at most 3 s) until it has - the reset lands between connect and the first write, every time.
import net from 'node:net';
import dc from 'node:diagnostics_channel';
import { appendFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const TRACE = process.env.TOS_TRACE;
const MARK = Symbol.for('computer-mcp.tos-vaern');
const log = (o) => { if (TRACE) appendFileSync(TRACE, JSON.stringify({ pid: process.pid, at: Date.now(), ...o }) + '\n'); };
const proto = net.Socket.prototype, real = proto.setTypeOfService;
if (typeof real === 'function') {
  proto.setTypeOfService = function setTypeOfService(...args) {
    try { return real.apply(this, args); } catch (e) { log({ ev: 'tos-error', code: e?.code, syscall: e?.syscall }); throw e; }
  };
}
let first = true;
dc.subscribe('net.client.socket', () => {
  if (!first) return;
  first = false;
  log({ ev: 'first-connect', guarded: proto.setTypeOfService?.[MARK] === true });
});
const DIR = process.env.TOS_SIGNAL_DIR, PORT = process.env.TOS_RESET_PORT;
if (DIR && PORT) {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  dc.subscribe('undici:client:connected', ({ connectParams, socket }) => {
    if (String(connectParams?.port) !== String(PORT) || !socket?.localPort) return;
    const want = join(DIR, `want-${socket.localPort}`), done = join(DIR, `done-${socket.localPort}`);
    writeFileSync(want, '');
    const end = Date.now() + 3000;
    while (!existsSync(done) && Date.now() < end) Atomics.wait(pause, 0, 0, 2);
    const reset = existsSync(done);
    rmSync(done, { force: true });
    log({ ev: 'forced', port: socket.localPort, reset });
  });
}
