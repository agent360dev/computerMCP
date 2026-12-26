// Shared boundary for the sequential, non-live suite. Product behavior, ps and
// signals stay real. All home fallbacks, agents and UI helpers are test fixtures.
const fs = require('node:fs'), path = require('node:path');
const root = process.env.STOP_SUITE_ROOT;
if (!root || !fs.existsSync(path.join(root, 'stop-e2e-fixture'))) throw new Error('missing isolated suite root');
require('node:os').homedir = () => path.join(root, 'home');
const blocked = what => Object.assign(new Error(`STOP suite isolation: ${what}`), { code: 'EISOLATED' });
const local = h => ['127.0.0.1', '::1', 'localhost'].includes(h);
const net = require('node:net'), connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  const a = Array.isArray(args[0]) ? args[0] : args;
  const host = typeof a[0] === 'object' ? a[0].host : typeof a[1] === 'string' ? a[1] : 'localhost';
  if (!local(host || 'localhost') || a[0]?.path) throw blocked('external socket');
  return connect.apply(this, args);
};
const dns = require('node:dns/promises');
for (const m of Object.getOwnPropertyNames(dns.Resolver.prototype)) if (m.startsWith('resolve') || m === 'reverse') dns.Resolver.prototype[m] = async () => { throw blocked('DNS'); };
const fetch = globalThis.fetch;
globalThis.fetch = (i,o) => local(new URL(typeof i === 'string' || i instanceof URL ? i : i.url).hostname) ? fetch(i,o) : Promise.reject(blocked('external fetch'));
require('node:https').request = require('node:https').get = () => { throw blocked('HTTPS'); };
const cp = require('node:child_process');
const tmp = p => /^\/(private\/)?tmp\//.test(p);
const guarded = /^(claude|codex|cloudflared|cmcp-helper)/;
// A fixture in /tmp (also a symlink there to an ordinary program such as /bin/sleep); never one that resolves to a real agent/helper.
const temporary = p => { try { const r = fs.realpathSync(p); return tmp(r) || (tmp(p) && !guarded.test(path.basename(r))); } catch { return false; } };
for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
  const original = cp[name];
  cp[name] = function(file, args, ...rest) {
    const base = path.basename(file);
    const resolved = file.includes('/') ? file : (process.env.PATH || '').split(':').map(p => path.join(p,file)).find(p => fs.existsSync(p));
    if (['claude','codex','cloudflared','cmcp-helper'].includes(base) && !temporary(resolved || file)) throw blocked('real agent/helper');
    if (['security','osascript','open'].includes(base) && !temporary(resolved || file)) throw blocked('Keychain/window');
    return original.call(this, file,args,...rest);
  };
}
require('node:module').syncBuiltinESMExports();
