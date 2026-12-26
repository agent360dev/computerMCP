// Computer MCP Remote - one diagnosis, used by `cli.js diagnose`, the panel and computer_mcp_status.
//
// Every check says what it saw and, when it is not fine, what to do. It only reads files and asks
// the OS whether a pid is alive; it changes nothing and makes no network call (the gateway's own
// end-to-end probe through the tunnel is what "reachable" is based on).

import { existsSync, statSync, accessSync, constants } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PATHS, readJSON, terminalEnd } from './state.js';
import { WB_DIR, WhiteboardProxy } from './whiteboard.js';
import { T } from './i18n.js';   // #1200: the one row below that is new is said in both languages
import './i18n-en-bro.js';
import { isTunnelNoise } from './tunnel.js';
import { execFileSync, execFile } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const ALERTS_KEPT = 50;   // = monitor.js KEEP: alerts.json holds the newest 50 (test/remote-robust.mjs reads both)
const alive = (pid) => { try { process.kill(Number(pid), 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const ago = (ms) => { const s = Math.round((Date.now() - ms) / 1000); return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
const hhmm = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/// Where the gateway's Computer MCP helper comes from, in the order helper.js uses (env first).
export function helperCandidates(env = process.env) {
  const repo = join(HERE, '..', '..');
  return [env.CMCP_HELPER, join(HERE, '..', 'vendor', 'cmcp-helper'), join(repo, 'helper', '.build', 'release', 'cmcp-helper')].filter(Boolean);
}

/// macOS' own verdict on the panel's permissions (8/11). The panel is signed ad hoc, so macOS knows it by its exact code
/// (cdhash): a permission granted to an earlier build stays green in System Settings but does not match the running one.
/// tccd says so in the system log: "Failed to match existing code requirement for subject <panel> and service <svc>",
/// followed by the granted cdhash and the running one. Returns { services, granted, running, at } or null.
export const PANEL_ID = 'dk.agent360.computer-mcp.remote';
const tccQuery = (minutes) => ['show', '--last', `${minutes}m`, '--style', 'compact', '--predicate',
  `process == "tccd" AND eventMessage CONTAINS "Failed to match existing code requirement for subject ${PANEL_ID}"`];
export function parseTccMismatch(logText) {
  const services = new Set(); let granted = null, running = null, at = null;
  const lines = String(logText || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\S+ \S+).*Failed to match existing code requirement for subject (\S+) and service (\w+)/);
    if (!m || m[2] !== PANEL_ID) continue;
    services.add(m[3].replace('kTCCService', '')); at = m[1];
    const h = lines.slice(i + 1, i + 3).map(l => (l.match(/cdhash H"([0-9a-f]{40})"/) || [])[1]).filter(Boolean);
    if (h.length === 2) { granted = h[0]; running = h[1]; }
  }
  return services.size ? { services: [...services], granted, running, at } : null;
}
export function tccMismatch({ minutes = 15 } = {}) {
  try { return parseTccMismatch(execFileSync('/usr/bin/log', tccQuery(minutes), { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return null; }
}
export function tccMismatchAsync({ minutes = 15 } = {}) {
  return new Promise((resolve) => execFile('/usr/bin/log', tccQuery(minutes), { encoding: 'utf8', timeout: 20_000 }, (err, out) => resolve(err ? null : parseTccMismatch(out))));
}

export function diagnose({ env = process.env, tcc = undefined } = {}) {
  const out = [];
  const add = (id, level, title, detail = '', fix = '') => out.push({ id, level, title, detail, ...(fix ? { fix } : {}) });
  const st = readJSON(PATHS.status);
  if (tcc === undefined) tcc = st?.permissions?.mismatch ? st.permissions : null;   // the gateway's last check (no log scan here)
  const up = !!st && alive(st.pid) && Date.now() - (st.heartbeatAt || 0) < 6000;

  if (!up) add('gateway', 'error', 'Remote access is not running', st ? `last heartbeat ${ago(st.heartbeatAt)}` : 'it has never run',
    'Open Computer MCP Remote and switch Remote access on.');
  else add('gateway', 'ok', 'Gateway running', `pid ${st.pid}, port ${st.port}`);

  if (up) {
    if (!st.remoteEnabled) add('remote', 'warn', 'Remote access is switched off', '', 'Switch it on in the panel.');
    const t = st.tunnel || {};
    if (t.mode === 'none') add('tunnel', 'warn', 'No tunnel: reachable only on this Mac', '');
    else if (t.state !== 'connected') add('tunnel', 'error', `Tunnel ${t.state || 'unknown'}`, t.error || '', 'Check the internet connection; the tunnel restarts by itself while the panel is open.');
    else if (!st.online) add('tunnel', 'error', 'The public address does not reach this Mac', t.lastProbeOkAt ? `last good check ${ago(t.lastProbeOkAt)}` : 'no good check yet',
      'Wait half a minute; if it stays red, switch Remote access off and on.');
    else add('tunnel', 'ok', 'Reachable from the internet', st.mcpUrl);
    if (t.mode === 'quick') add('address', 'warn', 'Temporary address', 'it changes every time remote access starts, and ChatGPT must then be pointed at the new one',
      'Set up a fixed address (named Cloudflare tunnel) - see REMOTE.md.');
    const clients = st.clients || [];
    if (!clients.length) add('chatgpt', 'warn', 'No connection approved', '', 'In ChatGPT: Plugins > Computer MCP > Connect, then approve here with Touch ID.');
    else for (const c of clients) add('chatgpt', 'ok', `${c.name} connected (${c.scopes.join(' + ')})`, c.lastSeenAt ? `last used ${ago(c.lastSeenAt)}` : 'not used yet');
    // #1289: Terminal access is per platform - name the ones that have it (kind from the registration, not the chosen name)
    const termWho = clients.filter(c => Number(c.terminalUntil) > Date.now());
    if (termWho.length) add('terminal', 'ok', `Terminal access on for ${termWho.map(c => `${c.label || 'client'} (${String(c.clientId || '').slice(0, 8)}) until ${terminalEnd(c.terminalUntil) ?? 'you switch it off'}`).join('; ')}`,
      'the other platforms have none');
    else if (st.terminalUntil > Date.now()) add('terminal', 'ok', `Terminal access on until ${terminalEnd(st.terminalUntil) ?? 'you switch it off'}`);
    else add('terminal', 'warn', 'Terminal access off', 'terminal, Claude Code, Codex and the bridge are refused', 'Switch it on in the panel (Touch ID), for each platform under Connected clients.');
    for (const e of (st.errors || []).filter(e => Date.now() - e.at < 15 * 60_000 && !isTunnelNoise(e.message)).slice(0, 3)) add('error', 'warn', `${e.kind} error ${ago(e.at)}`, e.message);
  }

  const helper = helperCandidates(env).find(p => { try { accessSync(p, constants.X_OK); return true; } catch { return false; } });
  if (!helper) add('helper', 'error', 'Computer MCP helper missing', 'the screen and app tools cannot work', 'Rebuild the panel (remote-panel/build.sh) - it puts the helper inside the app.');
  else add('helper', 'ok', 'Computer MCP helper found', helper);

  if (tcc) add('permissions', 'error', `macOS gave ${tcc.services.join(' and ')} to an older build of the panel`,
    `granted to ${tcc.granted ? tcc.granted.slice(0, 8) : '?'}…, the panel running now is ${tcc.running ? tcc.running.slice(0, 8) : '?'}… (macOS log ${tcc.at || ''}); the switches look green but do not apply`,
    `System Settings › Privacy & Security › Accessibility, and Screen & System Audio Recording: select "Computer MCP Remote", remove it (−), add it again (+) from /Applications (Computer MCP Remote.app). Switching it off and on is not enough - or press «${T('Ret')}» in the panel's «${T('Tilladelser')}». Screen recording may then need the panel reopened («${T('Genstart panelet')}»).`);

  const wb = readJSON(join(WB_DIR, 'status.json'));
  if (wb && alive(wb.pid) && Date.now() - (wb.heartbeatAt || 0) < 6000) add('whiteboard', 'ok', 'Whiteboard service running', `${wb.boards} boards`);
  // #1200: the whiteboard is installed separately - not installed is a fact, not a warning, and nothing «starts with the panel»
  else if (new WhiteboardProxy(WB_DIR).notInstalled()) add('whiteboard', 'ok', T('Tavlen er ikke installeret'), T('den installeres for sig'));
  else add('whiteboard', 'warn', 'Whiteboard service not running', '', 'It starts with the panel.');

  const ms = join(PATHS.status, '..', 'monitor-state.json');
  if (existsSync(ms)) {
    const age = Date.now() - statSync(ms).mtimeMs;
    add('monitor', age < 5 * 60_000 ? 'ok' : 'warn', 'Log monitor', `last check ${ago(statSync(ms).mtimeMs)}`, age < 5 * 60_000 ? '' : 'It runs every 2 minutes while the panel is open.');
  } else add('monitor', 'warn', 'Log monitor has not run yet', '', 'It runs every 2 minutes while the panel is open.');
  // 0.5.4 (R7 forslag 1): «50 unacknowledged alert(s)» with only the newest one's title was read as «50 × osascript» (29/11).
  // The line counts them by severity and marks the newest; at the list's cap (acknowledged ones included) older ones may have fallen
  // off, so the count is a floor and gets a «+» - «50+», or «47+» when 3 of the 50 are acknowledged.
  const kept = readJSON(join(PATHS.status, '..', 'alerts.json'), { alerts: [] })?.alerts || [], alerts = kept.filter(a => !a.acknowledged);
  const bySeverity = [...new Set(['HIGH', 'MEDIUM', 'INFO', ...alerts.map(a => a.severity)])].map(s => `${alerts.filter(a => a.severity === s).length} ${s}`);
  if (alerts.length) add('alerts', alerts.some(a => a.severity === 'HIGH') ? 'error' : 'warn', `${alerts.length}${kept.length >= ALERTS_KEPT ? '+' : ''} unacknowledged alert(s)`,
    [...bySeverity, `newest: ${alerts[0].summary}`].join(' · '), 'Read them in the panel or ask ChatGPT for security_alerts.');

  const worst = out.some(c => c.level === 'error') ? 'error' : out.some(c => c.level === 'warn') ? 'warn' : 'ok';
  return { at: Date.now(), overall: worst, checks: out };
}

export function formatDiagnosis(d) {
  const mark = { ok: '✓', warn: '!', error: '✗' };
  return d.checks.map(c => `${mark[c.level]} ${c.title}${c.detail ? ` - ${c.detail}` : ''}${c.fix ? `\n    → ${c.fix}` : ''}`).join('\n');
}
