// W2b: only loopback, fixture agents/helper and an empty TCC log. The gateway,
// OAuth, HTTP transport, MCP stdio server and dispatchers remain real.
const fs = require('node:fs'), path = require('node:path');
const root = process.env.K1_HTTP_ROOT;
if (!root || !fs.existsSync(path.join(root, 'fixture.json'))) throw new Error('Missing K1 HTTP fixture');
require('node:os').homedir = () => path.join(root, 'home');
const blocked = what => Object.assign(new Error(`K1 isolation: ${what}`), { code: 'EISOLATED' });
const local = host => host === '127.0.0.1' || host === 'localhost';
const net = require('node:net'), connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const a = Array.isArray(args[0]) ? args[0] : args;
  const host = typeof a[0] === 'object' ? a[0].host : typeof a[1] === 'string' ? a[1] : 'localhost';
  if (!local(host || 'localhost') || a[0]?.path) throw blocked('external socket');
  return connect.apply(this, args);
};
const dns = require('node:dns/promises');
for (const name of Object.getOwnPropertyNames(dns.Resolver.prototype)) {
  if (name.startsWith('resolve') || name === 'reverse') dns.Resolver.prototype[name] = async () => { throw blocked('DNS'); };
}
const fetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const u = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!local(u.hostname)) return Promise.reject(blocked('external fetch'));
  return fetch(input, options);
};
const https = require('node:https');
https.request = https.get = () => { throw blocked('HTTPS'); };
const cp = require('node:child_process');
for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
  const original = cp[name];
  cp[name] = function (file, args, ...rest) {
    const base = path.basename(file);
    if (['claude', 'codex'].includes(base) && file !== path.join(root, 'bin', base)) throw blocked('real agent');
    if (['open', 'osascript', 'security', 'cmcp-helper', 'cloudflared', 'tccutil', 'launchctl'].includes(base)) throw blocked(base);
    if (file === '/usr/bin/log') {
      file = process.execPath;
      args = ['-e', 'process.stdout.write("[]")'];
    }
    if ((args || []).some(a => /mcp-server\/index\.js$/.test(String(a))) && process.env.CMCP_HELPER !== path.join(root, 'bin', 'helper-stub')) throw blocked('non-fixture helper');
    return original.call(this, file, args, ...rest);
  };
}
require('node:module').syncBuiltinESMExports();
