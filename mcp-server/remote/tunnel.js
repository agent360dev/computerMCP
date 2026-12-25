// Computer MCP Remote - the Cloudflare Tunnel.
//
// cloudflared makes an OUTBOUND connection to Cloudflare and carries requests
// for a public https hostname to 127.0.0.1:<port>. No router port is opened and
// the gateway never listens on anything but loopback.
//
// - quick: `cloudflared tunnel --url` - no account, a random *.trycloudflare.com
//   address that changes at every start. For trying it out.
// - named: `cloudflared tunnel run` with the tunnel token from the Keychain - a
//   fixed hostname on the person's own domain. For daily use.

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIR } from './state.js';
import { keychainGet } from './oauth.js';

// cloudflared logs every request the client closes (an SSE stream ChatGPT hangs up, a cancelled call) as
// ERR. Measured 7/11: hundreds per evening, none a failure. They are dropped so the error list - and the
// monitor's error-burst rule - only see what actually went wrong.
const NOISE = /canceled by remote with error code 0|context canceled|Incoming request ended abruptly/;
export const isTunnelNoise = (line) => NOISE.test(String(line));

/// Is this pid a cloudflared that a previous gateway left behind - its parent gone? Pure, so the decision can
/// be tested without killing anything. A pid since handed to another program fails the name test.
export function isOrphanTunnel({ pid, comm, ppid }, selfPid = process.pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 1 || n === selfPid) return false;
  if (!/cloudflared/.test(String(comm || ''))) return false;
  return Number(ppid) === 1;
}

/// Measured 7/11: a force-killed gateway runs no exit handler, so cloudflared kept running - a public
/// address pointing at a port nothing listened on. Each start clears the previous run's tunnel first.
export function reapOrphanTunnel(prevStatus) {
  const pid = Number(prevStatus?.tunnel?.pid) || 0;
  if (!pid) return null;
  let ppid = 0, comm = '';
  try {
    const out = execFileSync('/bin/ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000 }).trim();
    const m = out.match(/^(\d+)\s+(.+)$/);
    if (!m) return null;
    ppid = Number(m[1]); comm = m[2];
  } catch { return null; }                         // gone already
  if (!isOrphanTunnel({ pid, comm, ppid })) return null;
  try { process.kill(pid, 'SIGTERM'); } catch { return null; }
  setTimeout(() => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }, 1000).unref();
  return pid;
}

export function cloudflaredPath() {
  for (const p of [process.env.CMCP_CLOUDFLARED, '/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared']) if (p && existsSync(p)) return p;
  try { return execFileSync('/usr/bin/which', ['cloudflared'], { encoding: 'utf8' }).trim() || null; } catch { return null; }
}

export class Tunnel {
  /// opts: { mode, port, publicUrl, onUrl(url), onState(state, error), log(line) }
  constructor(opts) { this.o = opts; this.child = null; this.stopped = false; this.restarts = 0; this.state = 'stopped'; }

  start() {
    const { mode, port } = this.o;
    if (mode === 'none') return;
    const bin = cloudflaredPath();
    if (!bin) return this.setState('error', 'cloudflared is not installed (brew install cloudflared)');
    let args, env = { ...process.env };
    if (mode === 'named') {
      const token = keychainGet('cloudflare-tunnel-token');
      if (!token) return this.setState('error', 'No tunnel token in the Keychain - run: node mcp-server/remote/cli.js set-tunnel-token');
      if (!this.o.publicUrl) return this.setState('error', 'Named tunnel needs tunnel.publicUrl in config.json');
      // The tunnel was made from this Mac (cloudflared tunnel create), so its routing lives here: exactly one
      // hostname -> this gateway's port, everything else 404. The token travels in the environment, never
      // in the command line (which any process can read with ps).
      const host = new URL(this.o.publicUrl).hostname;
      const cfg = join(DIR, 'cloudflared-named.yml');
      writeFileSync(cfg, `ingress:\n  - hostname: ${host}\n    service: http://127.0.0.1:${port}\n  - service: http_status:404\n`, { mode: 0o600 });
      env.TUNNEL_TOKEN = token;
      args = ['tunnel', '--no-autoupdate', '--config', cfg, 'run'];
      this.o.onUrl(this.o.publicUrl);
    } else {
      args = ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`];
    }
    this.setState('starting');
    const child = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    const onLine = (buf) => {
      const text = buf.toString('utf8');
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        const m = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (m && mode === 'quick') this.o.onUrl(m[0]);
        if (/Registered tunnel connection|Connection [0-9a-f-]+ registered/i.test(line)) this.setState('connected');
        // While stopping, cloudflared reports its own shutdown as ERR ("Connection terminated"): not a failure.
        if (/\bERR\b/.test(line) && !this.stopped && !isTunnelNoise(line)) this.o.log?.(line.replace(/eyJ[A-Za-z0-9_-]+/g, '[token]').slice(0, 300));
      }
    };
    child.stdout.on('data', onLine);
    child.stderr.on('data', onLine);
    child.on('error', (e) => this.setState('error', e.message));
    child.on('exit', (code, sig) => {
      if (this.child !== child) return;
      this.child = null;
      if (this.stopped) return this.setState('stopped');
      this.setState('error', `cloudflared exited (${code ?? sig}) - restarting`);
      const wait = Math.min(60_000, 2000 * 2 ** Math.min(this.restarts++, 5));
      setTimeout(() => { if (!this.stopped) this.start(); }, wait).unref();
    });
  }

  setState(state, error = null) { this.state = state; this.error = error; this.o.onState?.(state, error); }
  get pid() { return this.child?.pid || null; }

  stop() {
    this.stopped = true;
    const c = this.child;
    if (!c) return this.setState('stopped');
    try { c.kill('SIGTERM'); } catch { /* gone */ }
    setTimeout(() => { try { c.kill('SIGKILL'); } catch { /* gone */ } }, 1500).unref();
  }
}
