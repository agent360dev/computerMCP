// test/remote-tos-vaern.mjs: a server on 127.0.0.1 (free port) that accepts a connection and resets it (RST) - at once
// ('straks'), or (TOS_SIGNAL_DIR given) when the client asks for exactly that connection: tos-sonde.mjs writes want-<its local
// port> right after connect, and waits for done-<port>. That puts the reset between connect and fetch's first write, every time:
// the window where Node's own fetch (undici 7.x writeH1) dies of «setTypeOfService EINVAL» on macOS. Prints its port.
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.TOS_SIGNAL_DIR;
const held = new Map();
const server = net.createServer((c) => {
  c.on('error', () => { /* the reset is the point */ });
  if (!dir) return c.resetAndDestroy();
  const port = c.remotePort;
  held.set(port, c);
  c.on('close', () => held.delete(port));
});
if (dir) {
  setInterval(() => {
    for (const f of fs.readdirSync(dir)) {
      const m = /^want-(\d+)$/.exec(f), c = m && held.get(Number(m[1]));
      if (!c) continue;                                   // not accepted yet: the next round
      fs.rmSync(path.join(dir, f), { force: true });
      c.resetAndDestroy();
      fs.writeFileSync(path.join(dir, `done-${m[1]}`), '');
    }
  }, 3);
}
server.listen(0, '127.0.0.1', () => process.stdout.write(`${server.address().port}\n`));
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
