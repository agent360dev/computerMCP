// Test-process safety boundary, NOT a fake listener/transport/control/queue.
// Loaded before gateway imports, and inherited by its Node children.
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.STOP_E2E_ROOT;
if (!root || !fs.existsSync(path.join(root, 'stop-e2e-fixture'))) throw new Error('missing STOP E2E fixture');
const os = require('node:os');
os.homedir = () => path.join(root, 'home');
const blocked = what => Object.assign(new Error(`STOP E2E isolation: ${what} disabled`), { code: 'EISOLATED' });
const local = host => host === '127.0.0.1' || host === '::1' || host === 'localhost';
const net = require('node:net');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const a = Array.isArray(args[0]) ? args[0] : args;
  const host = typeof a[0] === 'object' ? a[0].host : typeof a[1] === 'string' ? a[1] : 'localhost';
  if (!local(host || 'localhost') || a[0]?.path) throw blocked('non-loopback socket');
  return connect.apply(this, args);
};
// Public tunnel health probes would otherwise do DNS before making HTTPS requests.
const dns = require('node:dns/promises');
for (const method of Object.getOwnPropertyNames(dns.Resolver.prototype)) {
  if (method.startsWith('resolve') || method === 'reverse') dns.Resolver.prototype[method] = async () => { throw blocked('DNS'); };
}
const fetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const u = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!local(u.hostname)) return Promise.reject(blocked('external fetch'));
  return fetch(input, options);
};
const https = require('node:https');
https.request = https.get = () => { throw blocked('HTTPS'); };
// The gateway's delayed permission probe must never start the real desktop helper.
const cp = require('node:child_process');
for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
  const original = cp[name];
  cp[name] = function (file, args, ...rest) {
    if (['claude', 'cloudflared'].includes(path.basename(file)) && file !== path.join(root, 'bin', path.basename(file)))
      throw blocked('non-fixture Claude/cloudflared');
    if (['open', 'osascript', 'security', 'cmcp-helper'].includes(path.basename(file)) ||
        (args || []).some(a => /mcp-server\/index\.js$/.test(String(a)))) throw blocked('desktop/Keychain command');
    return original.call(this, file, args, ...rest);
  };
}
require('node:module').syncBuiltinESMExports();
