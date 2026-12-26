#!/usr/bin/env node
// Computer MCP Remote - the whiteboard STARTER (8/11-2026, deliveries #191/#194; agreed with the War Room chat).
//
// The whiteboard is an optional component that is installed separately (#1200, 24/11-2026): a release folder with its own
// code and its own packages. None of it is in this repository, and there is no bundled service beside this file any more.
// The panel starts this file, owns the lifecycle (start when it opens, stop when it quits, Restart), and never changes.
// This file picks WHICH release runs and looks after it:
//   - the War Room release in ~/.local/share/warroom/current when it is valid: SHA (40 hex), ROEGTEST_OK whose first line is
//     that SHA (written only after its smoke test passed on a copy of the data), its server (server/service.js, else
//     server/main.js), and its own ws + @tldraw/sync-core (the release lives outside the disk guard's reach) - and node is
//     22.5 or newer (the whiteboard needs it; checked here, when a release is about to start, not when the panel is built)
//   - otherwise NOTHING is started: one dated line says why, starter.json in the data folder says «not-installed» with the
//     reason (the panel and the gateway read it - never the service's own files), and the starter ends with
//     EXIT_NOT_INSTALLED. That is not 0 (a deliberate stop) and not 1 (GIVE-UP after crashes).
// The service runs as a CHILD process, so a crash can be restarted: 3 tries in 10 minutes, waiting 2, 5 and 15 s; a try counts
// only when /healthz answers with the expected sha within 45 s; after that GIVE-UP in service.log and the panel shows it stopped.
// A release that crashes before it was ever verified is counted and tried again like any other crash (it used to be replaced by
// the bundled service; there is none now).
// A deliberate stop (SIGTERM, SIGINT, SIGKILL, exit 0) is never restarted: the panel's stop and Restart act on the service's own
// pid (it writes it in status.json), and Restart starts a new starter (a fresh count). The guard (starter-guard.mjs) ends the
// service if this starter dies. Only node: modules - the disk guard deletes node_modules in ~/computer-mcp-remote.
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import http from 'node:http';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = process.env.CMCP_WHITEBOARD_DIR || join(homedir(), '.local', 'state', 'computer-mcp', 'whiteboard');
// delta review F2: a big board can take a while to load - 45 s before an unanswering service is called hung
const TRIES = 3, WINDOW_MS = 10 * 60_000, WAITS = [2_000, 5_000, 15_000], VERIFY_MS = Number(process.env.CMCP_WHITEBOARD_VERIFY_MS) || 45_000;
const log = (m) => console.log(`[starter ${new Date().toISOString()}] ${m}`);   // review #7: dated, so a GIVE-UP can be placed in time
const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return null; } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/// The starter's exit code when there is nothing to start: EX_UNAVAILABLE of sysexits.h («a support program or file does not
/// exist»). Not 0 (a deliberate stop), not 1 (GIVE-UP), and none of node's own codes for a failure of its own (1-13).
export const EXIT_NOT_INSTALLED = 69;
/// node 22.5 or newer? null when it is, else why not (the whiteboard uses node:sqlite, which came with 22.5).
export function nodeTooOld(version = process.versions.node) {
  const [major, minor] = String(version).split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 5) ? null : `node ${version} is older than 22.5, which the whiteboard needs`;
}

/// The release to run ({ entry, sha, rel }), or why there is none ({ code, why }). CMCP_WHITEBOARD_RELEASE (a release folder,
/// or a `current` link) overrides the default. `why` is the log's line; `code` is what the panel puts its own words to
/// (remote-panel/Sources/WhiteboardLogic.swift): no-release · dead-link · unreadable · bad-sha · no-smoke-test · no-entry ·
/// no-packages · old-node.
export function chooseRelease(env = process.env, nodeVersion = process.versions.node) {
  const no = (code, why) => ({ code, why });
  const base = env.CMCP_WARROOM_BASE || join(homedir(), '.local', 'share', 'warroom');
  const cur = env.CMCP_WHITEBOARD_RELEASE || join(base, 'current');
  let link = null; try { link = lstatSync(cur); } catch { /* nothing there */ }
  if (!link) return no('no-release', `no release at ${cur}`);
  if (!existsSync(cur)) return no('dead-link', `${cur} is a link to a release that is not there`);
  let rel; try { rel = realpathSync(cur); } catch (e) { return no('unreadable', `${cur} cannot be read (${e.message})`); }
  const sha = (read(join(rel, 'SHA')) || '').trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) return no('bad-sha', `${rel}: SHA is missing or not 40 hex`);
  const ok = (read(join(rel, 'ROEGTEST_OK')) || '').split('\n')[0].trim();
  if (ok !== sha) return no('no-smoke-test', `${rel}: ROEGTEST_OK ${ok ? `is for ${ok.slice(0, 12)}` : 'is missing'} - its smoke test did not pass for ${sha.slice(0, 12)}`);
  // delta review F1: a release cut from the line that had this starter in it has main.js = a starter; its service is
  // service.js - run that, never a second starter. A release without service.js (7e88c1d) is the plain server in main.js.
  const svcFile = join(rel, 'whiteboard', 'server', 'service.js');
  const entry = existsSync(svcFile) ? svcFile : join(rel, 'whiteboard', 'server', 'main.js');
  if (!existsSync(entry)) return no('no-entry', `${rel}: ${entry.slice(rel.length + 1)} is missing`);
  for (const need of [join(rel, 'whiteboard', 'node_modules', 'ws'), join(rel, 'whiteboard', 'node_modules', '@tldraw', 'sync-core')])
    if (!existsSync(need)) return no('no-packages', `${rel}: ${need.slice(rel.length + 1)} is missing`);
  const old = nodeTooOld(nodeVersion);
  if (old) return no('old-node', old);
  return { entry, sha, rel };
}

/// What this starter decided, for the panel and the gateway: starter.json in the data folder, a file of the starter's own
/// beside the service's (never service.json or status.json). { v, pid, at, state: 'release', sha, rel } when a release is
/// about to be started, { v, pid, at, state: 'not-installed', code, reason } when nothing is. Written by rename, mode 0600.
export function record(what, dir = DATA) {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const f = join(dir, 'starter.json');
    writeFileSync(`${f}.${process.pid}.tmp`, JSON.stringify({ v: 1, pid: process.pid, at: Date.now(), ...what }) + '\n', { mode: 0o600 });
    renameSync(`${f}.${process.pid}.tmp`, f);
    return true;
  } catch (e) { log(`starter.json could not be written (${e.code || e.message})`); return false; }
}
/// No valid release: nothing is started. One dated line, the record, and the starter's own exit code.
function notInstalled(r) {
  log(`NOT INSTALLED: ${r.why} - nothing is started (the whiteboard is installed separately; there is no bundled service)`);
  record({ state: 'not-installed', code: r.code, reason: r.why });
  process.exit(EXIT_NOT_INSTALLED);
}

// B7 (gl-47 19/11, decision B): the panel's purge key. Permanent deletion of a board is done only in the panel, with Touch ID;
// the board answers /api/purge/* only to this key. The panel starts this starter with --purge-key-stdin and writes a fresh
// key (32 random bytes = 64 lowercase hex, new per start) as the FIRST line on stdin, then closes it. The service runs as a
// child with stdin «ignore» (measured 19/11: a key on the starter's stdin never reached it), so it travels over the IPC
// channel the guard already has: ONE message { purgeKey } to every service this starter spawns, restarts included. The board
// takes the first such message only, and drops its listener after it. Never in a log, argv, env, status.json or service.json.
export const PURGE_FLAG = '--purge-key-stdin';
/// The first line itself, exactly 64 lowercase hex - nothing trimmed, nothing else accepted; anything else is no key.
export const purgeKeyFrom = (line) => (typeof line === 'string' && /^[0-9a-f]{64}$/.test(line) ? line : null);
/// The service's arguments: the starter's own, without the flag (its stdin is «ignore»; the key comes over IPC).
export const childArgs = (args) => args.filter((a) => a !== PURGE_FLAG);
/// One send («sent» = written to the IPC channel; a service without a listener drops it). A failure is logged WITHOUT the key, and the board runs on (deleting for ever stays impossible until Restart).
export function sendPurgeKey(c, key, say = log) {
  const pid = c?.pid;
  const fail = (e) => say(`purge key: NOT sent to the service (pid ${pid}): ${String(e?.code || e?.message || e).split(key).join('…')} - the board runs on; deleting for ever is impossible until the panel restarts it`);
  try { c.send({ purgeKey: key }, (e) => { if (e) fail(e); else say(`purge key: sent to the service over IPC (pid ${pid})`); }); return true; }
  catch (e) { fail(e); return false; }
}
let purgeKey = null;
const keyed = new WeakSet();   // the children that got it: exactly one send per spawn
function handKey(c) {
  if (!purgeKey || !c || keyed.has(c) || !c.connected) return;
  keyed.add(c);
  sendPurgeKey(c, purgeKey);
}
/// Reads only the first line of stdin, then stops reading: later lines are never seen, so the key cannot be swapped. It does
/// not hold up the start - a key that arrives after the first spawn goes to the running service at once.
function readPurgeKey(stream) {
  let buf = '', done = false;
  const finish = (line, why) => {
    if (done) return; done = true; buf = '';
    stream.removeAllListeners('data'); try { stream.destroy(); } catch { /* gone */ }
    const k = purgeKeyFrom(line);
    if (!k) { log(`purge key: none - ${why}; deleting for ever is impossible (403/401) until the panel restarts the board`); return; }
    purgeKey = k;
    log('purge key: read from the first line on stdin (kept in memory only)');
    handKey(child);
  };
  stream.setEncoding('utf8');
  stream.on('data', (d) => {
    buf += d; const i = buf.indexOf('\n');
    if (i >= 0) finish(buf.slice(0, i), 'the first line on stdin is not 64 lowercase hex');
    else if (buf.length > 4096) finish(null, 'the first line on stdin is too long');
  });
  stream.on('end', () => finish(null, 'stdin ended before a whole first line'));
  stream.on('error', (e) => finish(null, `stdin could not be read (${e.code || 'error'})`));
}

/// Another live service on the same data (a fresh heartbeat from a pid that is not ours and is alive)?
function otherLive(ours) {
  try {
    const s = JSON.parse(readFileSync(join(DATA, 'status.json'), 'utf8'));
    if (!s.pid || s.pid === ours || s.pid === process.pid || Date.now() - (s.heartbeatAt || 0) > 10_000) return null;
    process.kill(s.pid, 0); return s.pid;
  } catch { return null; }
}

/// /healthz says the expected sha (and the service wrote its own pid) within VERIFY_MS.
async function verify(child, sha) {
  const end = Date.now() + VERIFY_MS;
  while (Date.now() < end && child.exitCode === null && child.signalCode === null) {
    let svc = null; try { svc = JSON.parse(readFileSync(join(DATA, 'service.json'), 'utf8')); } catch { /* not yet */ }
    if (svc?.pid === child.pid && svc.port) {
      const h = await new Promise((res) => { const r = http.get({ host: '127.0.0.1', port: svc.port, path: '/healthz', timeout: 2000 }, (x) => { let b = ''; x.on('data', d => { b += d; }); x.on('end', () => { try { res(JSON.parse(b)); } catch { res(null); } }); }); r.on('error', () => res(null)); r.on('timeout', () => { r.destroy(); res(null); }); });
      if (h?.ok && (sha ? h.sha === sha : true)) return true;
    }
    await sleep(500);
  }
  return false;
}

let child = null, stopping = false, killedUnverified = false;
/// review of 0783350 #1: while the starter WAITS between tries it is the one the panel must be able to stop - so status.json
/// names the starter (a fresh heartbeat, state "restarting"): the panel's stop and Restart reach it, and it ends.
function waitingBeat(reason) {
  try { const f = join(DATA, 'status.json'); writeFileSync(f + '.starter', JSON.stringify({ v: 1, pid: process.pid, heartbeatAt: Date.now(), state: 'restarting', reason }));
    renameSync(f + '.starter', f); } catch { /* the data folder is the service's; nothing more to do */ }
}
const tries = [];
const onSignals = () => { for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => {
  stopping = true;
  if (child && child.exitCode === null) { child.kill('SIGTERM'); setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } process.exit(0); }, 5000).unref(); }
  else process.exit(0);
}); };

async function run() {
  for (;;) {
    // read again before every start: a release that was taken away or broken while the service was down is not started
    const r = chooseRelease();
    if (!r.entry) notInstalled(r);
    record({ state: 'release', sha: r.sha, rel: r.rel });
    log(`release ${r.rel} sha ${r.sha}`);
    const env = { ...process.env, CMCP_WHITEBOARD_STARTER: '1', CMCP_WHITEBOARD_SHA: r.sha };
    child = spawn(process.execPath, ['--import', pathToFileURL(join(HERE, 'starter-guard.mjs')).href, r.entry, ...childArgs(process.argv.slice(2))],
      { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env });
    handKey(child);   // B7: every spawn, restarts included (measured 19/11: a message sent now waits for the service's listener)
    killedUnverified = false;
    const me = child;
    const verified = verify(me, r.sha).then((ok) => {
      log(ok ? `verified: /healthz answers sha ${r.sha.slice(0, 12)} (pid ${me.pid})` : `NOT verified within ${VERIFY_MS / 1000} s (pid ${me.pid}) - stopped and counted as a crash`);
      // review #3: a service that never answers is not left hanging where the panel cannot see it
      if (!ok && me.exitCode === null && me.signalCode === null && !stopping) { killedUnverified = true; me.kill('SIGTERM'); setTimeout(() => { try { me.kill('SIGKILL'); } catch { /* gone */ } }, 3000).unref(); }
      return ok;
    });
    const { code, signal } = await new Promise((res) => child.on('exit', (c, s) => res({ code: c, signal: s })));
    const ok = await verified;
    // a deliberate stop (the panel: TERM, then KILL after 1.5 s) is never restarted. NB (review #6): a kill under memory
    // pressure is also SIGKILL and is therefore not restarted either - the panel's Restart brings it back.
    if (stopping || (!killedUnverified && (code === 0 || ['SIGTERM', 'SIGINT', 'SIGKILL', 'SIGHUP'].includes(signal)))) { log(`service ended (${signal || `exit ${code}`}) - a deliberate stop, not restarted`); process.exit(0); }
    const now = Date.now();
    while (tries.length && now - tries[0] > WINDOW_MS) tries.shift();
    if (tries.length >= TRIES) { log(`GIVE-UP: the service crashed (${signal || `exit ${code}`}) ${TRIES + 1} times within ${WINDOW_MS / 60_000} min - not started again; the panel's Restart tries afresh`); process.exit(1); }
    const wait = WAITS[tries.length]; tries.push(now);
    log(`service crashed (${killedUnverified ? 'not verified' : signal || `exit ${code}`}${ok ? '' : ', never verified'}) - restart ${tries.length}/${TRIES} in ${wait / 1000} s`);
    const other0 = otherLive(child.pid);
    if (other0) { log(`another live service (pid ${other0}) runs on the same data - not starting a second one`); process.exit(0); }
    for (let t = 0; t < wait && !stopping; t += 1000) {
      // another live service appeared on the same data (its own heartbeat): leave it alone, start nothing, never overwrite it
      const o = otherLive(child.pid); if (o) { log(`another live service (pid ${o}) runs on the same data - not starting a second one`); process.exit(0); }
      waitingBeat(`restart ${tries.length}/${TRIES}`); await sleep(Math.min(1000, wait - t));
    }
    if (stopping) process.exit(0);
    const other = otherLive(child.pid);
    if (other) { log(`another live service (pid ${other}) runs on the same data - not starting a second one`); process.exit(0); }
  }
}
// delta review F1: started BY a starter (the env says so), this file never starts a second starter. It used to be the bundled
// service then; there is none now, so it says so and ends - without a record (the starter that started it wrote its own).
// (review of dc5127d #7: NO_RUN - imported only for its functions - always wins)
if (process.env.CMCP_WHITEBOARD_STARTER_NO_RUN === '1') { /* imported for its functions only */ }
else if (process.env.CMCP_WHITEBOARD_STARTER === '1') { log('started by a starter, but this file is the starter and has no service of its own - nothing is started'); process.exit(EXIT_NOT_INSTALLED); }
else { onSignals(); if (process.argv.includes(PURGE_FLAG)) readPurgeKey(process.stdin); run(); }
