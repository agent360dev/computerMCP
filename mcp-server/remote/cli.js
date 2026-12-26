#!/usr/bin/env node
// Computer MCP Remote - command line.
//
//   node mcp-server/remote/cli.js serve [--port N] [--tunnel quick|named|none] [--public-url URL] [--enable] [--control-stdin]
//   node mcp-server/remote/cli.js stop          emergency STOP from any shell (no AI, no gateway needed)
//   node mcp-server/remote/cli.js status        what the gateway reports
//   node mcp-server/remote/cli.js diagnose [--json]   every check, and what to do when one is not fine
//   node mcp-server/remote/cli.js overview --json     the panel's overview: macOS permissions, apps, what ChatGPT may do per chat (read-only)
//   node mcp-server/remote/cli.js bridge …       ChatGPT <-> Claude Code / Codex chats (hook-config, register, list, queue)
//   node mcp-server/remote/cli.js set-tunnel-token   read a Cloudflare tunnel token from stdin into the Keychain
//   node mcp-server/remote/cli.js monitor [--once]   check the logs for unusual activity (alerts stay on this Mac)
//
// The panel (remote-panel/) normally runs `serve --control-stdin` itself.

import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { PATHS, readJSON, removeFile, writeStopUnsigned, writeStopFileOnly, recordStop, remoteHold, panelJSON, TERMINAL_UNTIL_OFF } from './state.js';
import { T } from './i18n.js';   // #1199 D1: English by default, Danish as a choice (the Danish text is the key)
import './i18n-en-bro.js';

const [cmd, ...rest] = process.argv.slice(2);
const flag = (n) => rest.includes(n);
const val = (n) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };

function procName(pid, field = 'comm') {
  try { return execFileSync('/bin/ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

async function readKeyLine(timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('no control key on stdin')), timeoutMs);
    const on = (d) => {
      buf += d.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl >= 0) { clearTimeout(t); process.stdin.off('data', on); resolve(buf.slice(0, nl).trim()); }
    };
    process.stdin.on('data', on);
  });
}

if (cmd === 'serve') {
  let controlKey = null;
  if (flag('--control-stdin')) {
    controlKey = await readKeyLine().catch((e) => { console.error(e.message); process.exit(2); });
    process.stdin.resume();                     // keep reading so 'end' fires when the panel goes
  } else if (process.env.CMCP_REMOTE_TEST === '1' && process.env.CMCP_REMOTE_TEST_CONTROL_KEY) {
    controlKey = process.env.CMCP_REMOTE_TEST_CONTROL_KEY;  // automated tests only
  }
  const { serve } = await import('./gateway.js');
  const g = await serve({ port: val('--port') ? Number(val('--port')) : undefined, tunnel: val('--tunnel'), publicUrl: val('--public-url'),
    enable: flag('--enable'), controlKey, watchStdin: flag('--control-stdin') }).catch((e) => {
    // Review 2/12 of the panel (fund 15): a port another process holds ends the start with its OWN exit code (48, macOS'
    // EADDRINUSE), so the panel can say why and try once more (Panel.swift gatewayPortInUseExit). Any other error: as before.
    // K58 (24/12): a config.json that cannot be read starts nothing, with a code of its own (78, «configuration error» in macOS'
    // sysexits.h) and one line that never quotes the file; the panel says it and waits for the owner (gatewayConfigInvalidExit)
    if (e?.code === 'CONFIG_INVALID') { process.stderr.write(`[computer-mcp-remote] not started (CONFIG_INVALID): ${e.message}\n`); process.exit(78); }
    if (e?.code !== 'EADDRINUSE') throw e;
    process.stderr.write(`[computer-mcp-remote] port ${e.port ?? '?'} is in use by another process (EADDRINUSE) - not started\n`);
    process.exit(48);
  });
  process.stderr.write(`[computer-mcp-remote] listening on 127.0.0.1:${g.port} · state ${PATHS.status}\n`);
} else if (cmd === 'stop') {
  // The same four steps as the panel's Emergency STOP (PROTOCOL.md §3). Stopping comes first: a queue held by another
  // process (a suspended writer) delays only the bookkeeping, never a signal or the credential deletion (review N2).
  const st = readJSON(PATHS.status, {});
  let p, recorded = false;
  try { p = writeStopUnsigned({ busyMs: 1000 }); recorded = true; }
  catch (e) {
    try { p = writeStopFileOnly(); console.error(`the queue is busy (${e.message}) - STOP is published; every yes is revoked as soon as the queue is free`); }
    catch (e2) { p = { stopEpoch: null }; process.exitCode = 1; console.error(`control.json could not be written (${e2.message}) - stopping everything anyway`); }
  }
  removeFile(PATHS.tokens); removeFile(PATHS.clients);
  const gatewayIdentity = st.processStart && procName(st.pid, 'lstart') === st.processStart && /node/.test(procName(st.pid));
  const fresh = gatewayIdentity && Date.now() - (st.heartbeatAt || 0) < 60_000;
  const killed = [];
  const sig = (pid, s, isGroup = false) => { try { process.kill(isGroup ? -pid : pid, s); return true; } catch { return false; } };
  if (fresh) for (const j of st.jobs || []) if (j.running && j.pgid && sig(j.pgid, 'SIGTERM', true)) killed.push(`job ${j.id}`);
  const targets = [];
  if (gatewayIdentity && st.tunnel?.pid && Number(procName(st.tunnel.pid, 'ppid')) === st.pid && /cloudflared/.test(procName(st.tunnel.pid))) targets.push(st.tunnel.pid);
  if (gatewayIdentity) targets.push(st.pid);
  const starts = new Map(targets.map(pid => [pid, procName(pid, 'lstart')]));
  for (const pid of targets) if (sig(pid, 'SIGTERM')) killed.push(`pid ${pid}`);
  await new Promise(r => setTimeout(r, 1500));
  const end = Date.now() + 28_500;
  while (alive(st.pid) && Date.now() < end) await new Promise(r => setTimeout(r, 100));
  for (const pid of targets) if (starts.get(pid) && procName(pid, 'lstart') === starts.get(pid)) sig(pid, 'SIGKILL');
  if (fresh) for (const j of st.jobs || []) if (j.running && j.pgid) sig(j.pgid, 'SIGKILL', true);
  const { Bridge } = await import('./bridge.js');
  const { reconcilePostbud, reapBackground, OwnershipSnapshot } = await import('./postbud.js');
  const { DIR } = await import('./state.js');
  // Background sessions are found from the last commit and stopped without the writer lock.
  const owned = new OwnershipSnapshot(DIR);
  try { reconcilePostbud(owned, st); await reapBackground(owned, { all: true }); }
  catch (e) { console.error(`background cleanup failed: ${e.message}`); process.exitCode = 1; }
  finally { owned.close(); }
  // Then the rows: retried while another process holds the queue (it may be suspended; we wait up to 30 s).
  const bookUntil = Date.now() + 30_000;
  let booked = false, lastError = null;
  for (;;) {
    try {
      if (!recorded) { recordStop(p.stopEpoch); recorded = true; }
      const bridge = new Bridge();
      try { owned.apply(bridge); bridge.observeStop(p.stopEpoch); } finally { bridge.close(); }
      booked = true; break;
    } catch (e) {
      lastError = e;
      if (!/locked|busy/i.test(String(e?.message)) || Date.now() >= bookUntil) break;
      await new Promise(r => setTimeout(r, 500));
    }
  }
  if (!recorded) { console.error(`approval revocation could not be recorded yet (${lastError?.message}) - control.json holds every hook; the next queue access records it`); process.exitCode = 1; }
  else if (!booked) { console.error(`background bookkeeping could not be recorded (${lastError?.message})`); process.exitCode = 1; }
  console.log(`STOP written (stopEpoch ${p.stopEpoch}); credentials deleted; signalled: ${killed.join(', ') || 'nothing running'}${recorded ? '; every yes revoked' : ''}`);
} else if (cmd === 'status') {
  const st = readJSON(PATHS.status);
  if (!st) { console.log('No gateway has run yet.'); process.exit(0); }
  const up = (await import('./state.js')).gatewayMatches(st) && Date.now() - st.heartbeatAt < 6000;
  console.log(JSON.stringify({ running: up, online: up && st.online, mcpUrl: st.mcpUrl, remoteEnabled: st.remoteEnabled,
    terminalUntil: !st.terminalUntil ? 'off' : st.terminalUntil >= TERMINAL_UNTIL_OFF ? 'until switched off' : new Date(st.terminalUntil).toISOString(), tunnel: st.tunnel,
    // #1289: each platform's own Terminal access
    clients: (st.clients || []).map(c => `${c.name} [${c.scopes.join('+')}]${Number(c.terminalUntil) > Date.now() ? ` terminal ${c.terminalUntil >= TERMINAL_UNTIL_OFF ? 'until switched off' : `until ${new Date(c.terminalUntil).toISOString()}`}` : ''}`), pending: (st.pending || []).length,
    lastErrors: (st.errors || []).slice(0, 3) }, null, 1));
} else if (cmd === 'monitor') {
  // The log monitor (monitor.js). --once: one pass (the open panel runs this every 2 min).
  const { runOnce } = await import('./monitor.js');
  const pass = () => {
    try {
      const r = runOnce({ fromStart: flag('--from-start') });
      const stamp = new Date().toISOString();
      if (r.baseline) console.log(`${stamp} monitor: first run - starting from the current end of the logs`);
      else if (r.new.length || r.updated.length) console.log(`${stamp} monitor: ${r.new.length} new, ${r.updated.length} repeated: ${r.new.map(x => `[${x.severity}] ${x.summary}`).join(' | ')}`);
    } catch (e) { console.error(`${new Date().toISOString()} monitor error: ${e.message}`); process.exitCode = 1; }
  };
  pass();
  if (!flag('--once')) setInterval(pass, 120_000);
} else if (cmd === 'bridge') {
  // The bridge between ChatGPT and Claude Code / Codex chats (bridge.js, bridge-hook.js).
  const { Bridge, discover, findTranscript } = await import('./bridge.js');
  const sub = rest[0];
  if (sub === 'hook-config') {
    const { fileURLToPath } = await import('node:url');
    const hook = fileURLToPath(new URL('./bridge-hook.js', import.meta.url));
    const cmd = (m) => `${JSON.stringify(process.execPath)} --no-warnings ${JSON.stringify(hook)} ${m}`;
    console.log('# Claude Code - merge into ~/.claude/settings.json under "hooks" (only registered chats are affected):');
    console.log(JSON.stringify({ hooks: {
      Stop: [{ hooks: [{ type: 'command', command: cmd('claude-stop'), timeout: 3600 }] }],
      // review B11 F1: Claude Code runs StopFailure INSTEAD of Stop when an API error (a usage limit) ends the turn
      StopFailure: [{ hooks: [{ type: 'command', command: cmd('claude-stop-failure'), timeout: 30 }] }],
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: cmd('claude-prompt'), timeout: 10 }] }],
      SessionStart: [{ hooks: [{ type: 'command', command: cmd('claude-start'), timeout: 10 }] }] } }, null, 2));
    console.log('\n# Codex - add to ~/.codex/config.toml:');
    console.log(`notify = [${JSON.stringify(process.execPath)}, "--no-warnings", ${JSON.stringify(hook)}, "codex-notify"]`);
  } else if (sub === 'install-hooks' || sub === 'remove-hooks') {
    // Run by the owner themselves (it changes their own Claude Code settings). Backup first; idempotent; only our four entries
    // (review B11 F1: StopFailure too - the hook Claude Code runs instead of Stop when a usage limit or another API error ends a turn).
    const fs = await import('node:fs'); const os = await import('node:os'); const { fileURLToPath } = await import('node:url');
    const file = process.env.CMCP_CLAUDE_SETTINGS || `${os.homedir()}/.claude/settings.json`;
    const hook = fileURLToPath(new URL('./bridge-hook.js', import.meta.url));
    const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}';
    const cfg = JSON.parse(raw);
    const ours = (h) => String(h?.command || '').includes('bridge-hook.js');
    cfg.hooks ??= {};
    for (const ev of ['Stop', 'StopFailure', 'UserPromptSubmit', 'SessionStart']) {
      cfg.hooks[ev] = (cfg.hooks[ev] || []).map(g => ({ ...g, hooks: (g.hooks || []).filter(h => !ours(h)) })).filter(g => g.hooks.length);
      if (!cfg.hooks[ev].length) delete cfg.hooks[ev];
    }
    if (sub === 'install-hooks') {
      const cmd = (m) => `${JSON.stringify(process.execPath)} --no-warnings ${JSON.stringify(hook)} ${m}`;
      for (const [ev, m, timeout] of [['Stop', 'claude-stop', 3600], ['StopFailure', 'claude-stop-failure', 30], ['UserPromptSubmit', 'claude-prompt', 10], ['SessionStart', 'claude-start', 10]])
        (cfg.hooks[ev] ??= []).push({ hooks: [{ type: 'command', command: cmd(m), timeout }] });
    }
    const backup = `${file}.before-bridge-${Date.now()}`;
    if (fs.existsSync(file)) fs.copyFileSync(file, backup);
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
    console.log(`${sub === 'install-hooks' ? 'Installed' : 'Removed'} the bridge hooks in ${file} (backup: ${fs.existsSync(backup) ? backup : 'none - the file was new'}). Only registered chats are affected.`);
  } else if (sub === 'postbud') {
    // 8/11: the postbud - one background Claude Code session (no model calls) that wakes idle registered chats and
    // continues closed ones, bound to its own folder. Started and stopped by this line (the owner's yes) - or, only if
    // config.json says postbud.onDemand (the owner's yes), started by the gateway when needed; never after `stop`. --dry-run shows what it would do.
    const fs = await import('node:fs'); const { fileURLToPath } = await import('node:url');
    const { liveClaudeSessions, postbudScale } = await import('./bridge.js');
    const action = rest[1] || 'status';
    const gatewaySession = val('--gateway-session');
    if (gatewaySession && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(gatewaySession)) throw new Error('invalid gateway postbud session');
    // K1 (#722, 13/11): every start has its own exact identity - the gateway's (recorded before launch) or, for a hand-typed
    // start, a fresh one - so a dead listing under an old name never blocks a new one, and a gateway adopts it by its name
    const postbudSession = gatewaySession || (action === 'start' ? (await import('node:crypto')).randomUUID() : null);
    const name = postbudSession ? `computer-mcp-postbud-${postbudSession}` : 'computer-mcp-postbud';
    // K58: with a config.json that cannot be read the postbud's folder is unknown: `start` starts nothing, `stop` and `status` still
    // find a postbud that runs (postbudFolderOf)
    let work = null, noConfig = null;
    try { work = (await import('./state.js')).postbudDir(); } catch (e) { if (e?.code !== 'CONFIG_INVALID') throw e; noConfig = e; }   // #17 (24/11): CMCP_POSTBUD_DIR, config.json postbud.dir, else <state>/postbud; Claude Code must trust <dir>/work once
    const modSrc = fileURLToPath(new URL('./bridge-mod', import.meta.url)), mod = `${work}/mod`, cwd = `${work}/work`;
    const { resolveClaude } = await import('./bridge.js');
    const claude = resolveClaude();   // the newest Claude Code (8/11: a fixed version path broke when the IDE updated)
    const real = () => { try { return fs.realpathSync(cwd); } catch { return cwd; } };
    // the postbud is a BACKGROUND session in its folder with a postbud name - the shared rule in postbud.js: the old name, the
    // K1 hotfix's <base36 time>, C's exact <own session id> - never a nameless or visible one there (it may be a chat the
    // postbud resumed; review K1 F8 and §7.1; 8/11 live: one ran in this folder)
    const { deadListing, stopPostbud, postbudFolderOf } = await import('./postbud.js');
    const { POSTBUD_NAME } = await import('./bridge.js');
    // C+1 (16/11): Claude 2.1.322 lists C's postbud under ANOTHER session id than the uuid in its name, so «the uuid name only for
    // its own id» (isPostbudName) missed C's own running postbud here - a hung one would get a second beside it, and `postbud
    // stop` would not stop it. In the postbud's OWN folder every background session with a postbud name is counted (and so
    // replaced or stopped, verified). Adoption into C's ownership keeps its stricter rules (postbud.js startedBy, reconcile).
    // 30/11: null when Claude Code's list could not be read - `start` then starts nothing (a postbud it cannot see may run)
    const listedNow = () => { const l = liveClaudeSessions({ fresh: true }); return l ? l.filter(x => (noConfig ? postbudFolderOf(x, DIR) : x.cwd === cwd || x.cwd === real()) && (!x.kind || x.kind === 'background') && POSTBUD_NAME.test(x.name || '')) : null; };
    const mine = () => listedNow() || [];
    const args = ['--bg', '--setting-sources', 'local', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--model', 'haiku', '--permission-mode', 'plan',
      ...(postbudSession ? ['--session-id', postbudSession] : []), '-n', name, '--plugin-dir', mod, T('Du er Computer MCPs postbud. Svar kun med ordet KLAR.')];
    const { DIR } = await import('./state.js');
    const offMarker = `${DIR}/postbud-off`;                   // 8/11 (#88): the owner's stop also holds the gateway's on-demand start
    if (action === 'start' && !noConfig && !gatewaySession && !flag('--dry-run')) fs.rmSync(offMarker, { force: true });
    if (action === 'stop') fs.writeFileSync(offMarker, new Date().toISOString() + '\n', { mode: 0o600 });
    if (action === 'start' && noConfig) { console.log(`postbud not started: ${noConfig.message}`); process.exitCode = 1; }
    else if (action === 'start') {
      // 8/11 (#152, measured 17.16-18.37): a postbud PROCESS that does not check the queue is no postbud - it is replaced
      const { Bridge } = await import('./bridge.js');
      // review #5: only a postbud serving THIS queue is replaced - never the real one from a test run with another queue
      let servesThis = false; try { servesThis = (JSON.parse(fs.readFileSync(`${mod}/local.json`, 'utf8')).remoteDir || `${os.homedir()}/.local/state/computer-mcp/remote`) === DIR; } catch { servesThis = false; }
      // K1 (#722, 13/11): a LISTED postbud is no proof of a working one. fdda7c5b hit the weekly limit in its first turn; Claude
      // retired it and kept listing it ("blocked", no pid) for 22 h, and every 90-s round said "already running" and exit 0.
      // A listed postbud counts only while the queue saw a postbud beat within 120 s, or while it is younger than 120 s.
      const S = postbudScale(), W = 120_000 * S, HOUR = 3600_000 * S;   // K1 round 2: the test clock reaches the CLI too (the gateway's environment)
      const b = new Bridge(), seen = listedNow(), listed = seen || [], beating = b.postbudAlive(W), ids = (l) => l.map(x => x.id || x.pid).join(', ');
      const young = listed.filter(x => Date.now() - (x.startedAt || 0) <= W);
      // the gateway's launcher gives up as soon as its gateway shuts down (a STOP or a closed panel): files and PIDs only
      const shutdown = () => !!gatewaySession && (!!remoteHold(DIR, { network: false }) || fs.existsSync(offMarker));
      // C review F (K1's D7 in C's form): the owner's switches are read again right before the start - `postbud stop` for EVERY start
      // (a hand-typed start cleared the marker when it began, so a marker now is a stop given meanwhile), and for the gateway's
      // start also Terminal access, from the gateway's own status. Files only. A launch already running is never killed: C waits
      // for it to know its pid and start time, and a kill mid-spawnSync could leave a postbud nobody owns (review F).
      const switchedOff = () => {
        if (fs.existsSync(offMarker)) return 'postbud stop was given meanwhile (postbud-off)';
        if (gatewaySession && !(Number(readJSON(PATHS.status)?.terminalUntil) > Date.now())) return 'Terminal access was switched off meanwhile';
        return null;
      };
      let claim = null;
      if (beating || young.length || (listed.length && !servesThis)) {
        console.log(beating ? `postbud already running (${ids(listed) || 'not in Claude\'s list'}) - it checked the queue within 120 s`
          : young.length ? `postbud starting (${ids(young)}) - it has not checked the queue yet`
          : `a postbud for another queue is listed in ${cwd} (${ids(listed)}) - not replaced`);
        if (!beating) process.exitCode = 1;                     // K1: nothing started and nothing beats - the gateway logs an error, not "ok"
      }
      // 30/11: an unknown list is no empty list - before, `(… || [])` saw no postbud and started one beside a postbud it could not see
      else if (seen === null) { console.log("postbud not started: Claude Code's list of sessions could not be read (claude agents --json) - a postbud that may run is never joined by a second one; nothing started"); process.exitCode = 1; }
      else if (flag('--dry-run')) { console.log(`${listed.length ? `would stop ${ids(listed)} (did not check the queue within 120 s), then\n` : ''}would copy ${modSrc} -> ${mod} with local.json { postbud, postbudCwd: ${cwd}, resumeClosed, claude, hook: ${fileURLToPath(new URL('./bridge-hook.js', import.meta.url))}, node }\nwould run in ${cwd}: ${claude} ${args.join(' ')}\ndry run - nothing started`); }
      // K1: one start per 120 s, claimed atomically in the queue - the gateway's round, a kick and a hand-typed start never both start one
      else if (!(claim = b.claimPostbudStart(W))) { console.log('postbud not started: another start was claimed less than 120 s ago (never two at once)'); process.exitCode = 1; }
      else {
        // K1 round 2 (F3) in C: the claim is renewed every quarter of its window while the stops run (so no second start gets
        // in beside a slow stop), and checked once more right before the launch (a start that lost it never launches)
        let lost = false;
        const keep = setInterval(() => { try { if (!b.renewPostbudStart(claim)) lost = true; } catch { /* the queue is busy: next tick */ } }, Math.max(250, W / 4));
        try {
          // K1: every stale listing gets a stop, and a start follows either way, so a dead listing that no stop removes can
          // never block it (wakes and reopens are claimed atomically: no duplicates). In C it is C's VERIFIED stop - Claude's
          // own short id first, then the full id (K1 round 2 F1), the listing checked after each try. K1 round 2 (F3): a
          // listing without a process that a stop already failed on within the hour is not stopped again; a session WITH a
          // process always gets its stop (C: never a second live postbud beside one that might still run).
          const tried = b.postbudStopTried(HOUR);
          const skip = listed.filter(x => deadListing(x) && tried[x.sessionId]);
          if (skip.length) console.log(`not stopped again (tried within the hour): ${ids(skip)} - listed without a process`);
          const liveLeft = [];                                  // C review C: a postbud WITH a process that the verified stop left running
          for (const x of listed.filter(x => !skip.includes(x))) {
            if (lost || shutdown()) break;
            try { await stopPostbud({ ...x, claude }); console.log(`stopped a postbud that did not check the queue (${x.id || x.sessionId})`); }
            catch (e) {
              if (e.dead) b.markPostbudStopTried([e.dead], HOUR); else liveLeft.push(x.sessionId || ids([x]));
              console.log(`could not stop a postbud that did not check the queue (${x.sessionId || ids([x])}): ${e.message} - ${e.dead ? 'listed without a process: starting a new one anyway' : 'it has a process: NOT starting a second one'}`);
            }
          }
          if (shutdown()) { fs.writeSync(1, 'postbud not started: the gateway is shutting down (STOP, Remote off or a closed panel) - nothing started\n'); process.exit(0); } // the gateway reaps what it owns
          // K1 round 2 (F3): the start goes ahead only while the claim is still this one's, and not when a postbud checked the
          // queue in the meantime
          let off = null;
          if (b.postbudAlive(W)) console.log('postbud already running - it checked the queue while the old listings were stopped');
          // C review C (C's rule, as §2c promised): start anyway ONLY past listings without a process; a hung postbud WITH a process
          // that the verified stop could not bring down is never joined by a second one
          else if (liveLeft.length) { console.log(`postbud not started: ${liveLeft.join(', ')} still runs with a process and could not be stopped - never two postbude at once`); process.exitCode = 1; }
          else if ((off = switchedOff())) { console.log(`postbud not started: ${off} - nothing started`); process.exitCode = 1; }
          else if (lost || !b.renewPostbudStart(claim)) { console.log('postbud not started: another start took over while the old listings were stopped (never two at once)'); process.exitCode = 1; }
          // 25/11 (release review R4): <dir>/mod is replaced below - only when it is the postbud's own copy, or not there yet
          else if (!(await import('./state.js')).postbudModIsOwn(mod)) {
            console.log(`postbud not started: a folder that is not the postbud's own copy stands where its mod goes, and nothing was deleted. Give the postbud a folder of its own (config.json postbud.dir) or move this one away: ${mod}`);
            b.postbudStartFailed(HOUR); process.exitCode = 1;
          }
          else {
            // Built aside and swapped in: the folder is never half a copy without its mark (the rule above would then refuse every
            // later start as «not the postbud's own»). mkdtemp makes a new folder of its own, so nothing is deleted to make room.
            fs.mkdirSync(cwd, { recursive: true });
            const fresh = fs.mkdtempSync(`${mod}.new-`);
            try {
              fs.cpSync(modSrc, fresh, { recursive: true });
              // The copy lives in its own folder: it must be told where the bridge's hook and node are (8/11: without them the
              // copy looked for bridge-hook.js beside itself and the postbud ran without doing anything).
              // remoteDir: the queue it serves, said explicitly (the copy runs with a clean environment)
              fs.writeFileSync(`${fresh}/local.json`, JSON.stringify({ postbud: true, postbudCwd: cwd, resumeClosed: process.env.CMCP_POSTBUD_RESUME_CLOSED !== '0', claude,
                hook: fileURLToPath(new URL('./bridge-hook.js', import.meta.url)), node: process.execPath, remoteDir: DIR,
                ...(process.env.CMCP_POSTBUD_ONLY ? { postbudOnly: process.env.CMCP_POSTBUD_ONLY } : {}) }));
              // 25/11 (re-read R5 4-C): the old copy is moved aside in ONE step and removed afterwards. A removal walks the folder
              // file by file, and a start that died half-way left a mod without its mark - refused by every later start.
              const old = `${mod}.old-${process.pid}-${Date.now()}`;
              let aside = false;
              try { fs.renameSync(mod, old); aside = true; } catch (e) { if (e.code !== 'ENOENT') throw e; }
              try { fs.renameSync(fresh, mod); } catch (e) { if (aside) try { fs.renameSync(old, mod); } catch { /* the next start makes a new one */ } throw e; }
              if (aside) try { fs.rmSync(old, { recursive: true, force: true }); } catch { /* a leftover beside the mod, never in its place */ }
            } finally { fs.rmSync(fresh, { recursive: true, force: true }); }   // a copy that was not swapped in (a throw above) is not left behind
            const env = { ...process.env }; for (const k of Object.keys(env)) if (/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_)/.test(k)) delete env[k];
            // Shutdown may have overtaken this launcher while it copied the mod. Files and PIDs only, as shutdown() everywhere here
            // (I4, 23/11): a gateway busy under load answers /healthz late, and «could not be checked» is no close (review N1)
            if (shutdown()) { fs.writeSync(1, 'postbud not started: the gateway is shutting down (STOP, Remote off or a closed panel) - nothing started\n'); process.exit(0); }
            // C review F: and once more right before the launch itself (after the copy), so a switch turned off in that last moment holds
            if ((off = switchedOff())) { console.log(`postbud not started: ${off} - nothing started`); process.exitCode = 1; }
            else {
            const t0 = Date.now(), r = (await import('node:child_process')).spawnSync(claude, args, { cwd, env, encoding: 'utf8', timeout: 15_000 });
            // K1 round 2 (F2): started is not working. The start counts only once the NEW postbud has checked the queue (a beat
            // after t0, waited for up to 60 s); a postbud that never checks is a failed start - the gateway logs an error, waits
            // 5 min, and holds after 3 such starts in an hour (no session with a model call every few minutes without end)
            if (r.status === 0) { const end = Date.now() + 60_000 * S; while (b.postbudBeatAt() < t0 && Date.now() < end && !shutdown()) await new Promise(res => setTimeout(res, Math.min(500, 15_000 * S))); }
            const checked = r.status === 0 && b.postbudBeatAt() >= t0;
            // A shutdown during the wait interrupts the start; report it before the failed-start message, without counting a failure.
            if (!checked && shutdown()) { fs.writeSync(1, 'postbud start interrupted: the gateway is shutting down (STOP, Remote off or a closed panel) - not counted as a failed start\n'); process.exit(0); }
            console.log(checked ? `postbud started in ${cwd} - it checked the queue (stop: cli.js bridge postbud stop)`
              : r.status === 0 ? `postbud did not check the queue within ${+(60 * S).toFixed(1)} s of its start - a failed start (the gateway tries again in 5 min, at most 3 times an hour). Its folder: ${cwd}`
              : `postbud did not start: ${r.error?.code ? `${r.error.code} ` : ''}${(r.stderr || r.stdout || '').trim().replace(/\s+/g, ' ').slice(0, 300)} · its folder: ${cwd}`);   // review F9: the reason, on ONE line (re-read R5 4-A: Claude's own error is seldom one line)
            if (!checked) { b.postbudStartFailed(HOUR); process.exitCode = 1; }   // K1: a failed start is an error for the gateway, never "ok"
            }
          }
        } catch (e) {
          // 25/11 (re-read R5 4-A): a start that throws (the folder cannot be written, the disk is full, a busy queue) ends with ONE
          // outcome line, like every other path. Before, node's stack ended the output, and the gateway logged «Node.js v22…».
          // «failed», not «did not start»: a throw can also come after the launch (the queue, while the beat is waited for).
          // Not counted as a failed start (as before this line): the gateway tries again in 5 min.
          console.log(`postbud start failed: ${String(e?.message || e).replace(/\s+/g, ' ').slice(0, 300)} · its folder: ${cwd}`); process.exitCode = 1;
        } finally { clearInterval(keep); }
      }
    } else if (action === 'stop') {
      // R18 5: a list that cannot be read is no empty list - before, it said «postbud stopped (0 left)» and stopped nothing. Like
      // `start`: not known, nothing confirmed, exit 1 (the postbud-off marker above still holds the gateway's own starts)
      const seen = listedNow();
      for (const x of seen || []) (await import('node:child_process')).spawnSync(claude, ['stop', x.id || x.sessionId.slice(0, 8)], { cwd: '/tmp', encoding: 'utf8', timeout: 60_000 });
      const left = seen === null ? null : listedNow();
      if (left === null) { console.log(`postbud stop: Claude Code's list of sessions could not be read (claude agents --json) - ${seen === null ? 'nothing was stopped' : `${seen.length} stop(s) sent`}, nothing is confirmed stopped; the gateway starts no postbud while postbud-off is set`); process.exitCode = 1; }
      else console.log(`postbud stopped (${left.length} left)`);
    } else {
      const { Bridge } = await import('./bridge.js');
      const b = new Bridge(); const m = mine();
      // 8/11 (#139, measured 17.20: a postbud process started by an old Claude Code ran, but its mod never checked the queue -
      // "RUNNING" hid that nothing was woken). Working = it checked within 90 s; a process alone is not a postbud.
      const beat = b.db.prepare("SELECT at FROM orchestration WHERE k = 'postbud'").get()?.at;
      const last = beat ? new Date(beat).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : 'never';
      const procs = m.map(x => `${x.id || ''} pid ${x.pid} ${x.status || ''}`).join(', ');
      if (m.length && b.postbudAlive()) console.log(`postbud WORKING (${procs}) · last check within 90 s`);
      else if (m.length) { console.log(`postbud NOT WORKING: the process runs (${procs}) but has not checked the queue since ${last} - nothing is woken. Stop it and start it again (cli.js bridge postbud stop; cli.js bridge postbud start)`); process.exitCode = 2; }
      else { console.log(`postbud NOT running · last check ${last}`); process.exitCode = 1; }
    }
  } else if (sub === 'install-mod' || sub === 'remove-mod') {
    // 8/11: the Computer MCP mod for every new Claude Code chat - one entry in ~/.claude/settings.json `env`
    // (CLAUDE_CODE_PLUGIN_DIRS, Claude Code's documented way for sessions an app starts). Run on the owner's yes only.
    // --dry-run shows the change and writes nothing. Backup first; idempotent; other plugin folders are kept.
    const fs = await import('node:fs'); const os = await import('node:os'); const { fileURLToPath } = await import('node:url');
    const file = process.env.CMCP_CLAUDE_SETTINGS || `${os.homedir()}/.claude/settings.json`;
    const dir = fileURLToPath(new URL('./bridge-mod', import.meta.url));
    const cfg = JSON.parse(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}');
    const before = cfg.env?.CLAUDE_CODE_PLUGIN_DIRS ?? null;
    const dirs = String(before || '').split(':').filter(Boolean).filter(d => d !== dir);
    if (sub === 'install-mod') dirs.push(dir);
    const after = dirs.length ? dirs.join(':') : null;
    console.log(`CLAUDE_CODE_PLUGIN_DIRS in ${file}:\n  before: ${before ?? '(not set)'}\n  after:  ${after ?? '(not set)'}`);
    if (flag('--dry-run')) { console.log('dry run - nothing written'); }
    else if (before === after) { console.log('no change needed'); }
    else {
      const backup = `${file}.before-mod-${Date.now()}`;
      if (fs.existsSync(file)) fs.copyFileSync(file, backup);
      cfg.env ??= {};
      if (after) cfg.env.CLAUDE_CODE_PLUGIN_DIRS = after; else delete cfg.env.CLAUDE_CODE_PLUGIN_DIRS;
      if (!Object.keys(cfg.env).length) delete cfg.env;
      fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
      console.log(`${sub === 'install-mod' ? 'Installed' : 'Removed'} (backup: ${fs.existsSync(backup) ? backup : 'none - the file was new'}). New chats load it; open chats when they are reopened. Instant off without touching a chat: cli.js bridge mod off`);
    }
  } else if (sub === 'register') {
    // 0.5.1 (26/11): the wait is never set by accident. Before, every register from here gave 20 minutes (Bridge.register's
    // default) - also a re-register that only meant to fix the label - while bridge_register, the tool, defaults to 0.
    // Now: --wait N (0-55) sets it; without it a new chat gets 0 (as the tool) and a registered one keeps its own.
    const args = rest.slice(1), wi = args.indexOf('--wait');
    let waitArg = null;
    if (wi >= 0) {
      const v = args[wi + 1];
      if (!/^\d{1,2}$/.test(String(v ?? '')) || Number(v) > 55) { console.log('usage: cli.js bridge register <claude|codex> <session-id> [label] [--wait 0-55]'); process.exit(2); }
      waitArg = Number(v); args.splice(wi, 2);
    }
    const [agent, id, ...label] = args;
    const b = new Bridge(), had = /^[0-9a-zA-Z-]{8,80}$/.test(String(id)) ? b.session(id) : null;
    const s = b.register({ agent, sessionId: id, label: label.join(' ') || null, transcript: findTranscript(agent, id), waitMinutes: waitArg ?? had?.wait_minutes ?? 0 });
    console.log(`registered ${s.agent} ${s.session_id} (${s.label || 'no label'}), waits ${s.wait_minutes} min after each turn`);
  } else if (sub === 'overview') {
    // 8/11 (#139/#140): where every registered chat stands. READ-ONLY: the queue is opened read-only, nothing is written.
    //   cli.js bridge overview [--json] [--html <file>] [--serve [port]]   (--serve: 127.0.0.1 only, refreshed on every load)
    const { DatabaseSync } = await import('node:sqlite');
    const { join } = await import('node:path');
    const { writeFileSync } = await import('node:fs');
    const { chatOverview, overviewHtml, successorsFrom, outsideBridge, DISCOVER_LIMIT } = await import('./overview.js');
    const { liveClaudeSessions, discover } = await import('./bridge.js');
    const dbPath = join(PATHS.dir || process.env.CMCP_REMOTE_DIR || join(os.homedir(), '.local', 'state', 'computer-mcp', 'remote'), 'bridge.sqlite');
    const model = () => { const db = new DatabaseSync(dbPath, { readOnly: true }); try { return chatOverview({ db, live: liveClaudeSessions({ fresh: true }), successorOf: successorsFrom() }); } finally { db.close(); } };
    // A43 (R9, 29/11): the chats the bridge does not know, as ChatGPT's bridge_overview lists them (`not_registered`) - in --json only,
    // so the acceptance measurement compares the same answer with the «Agenter» board. Read-only; a list that cannot be read is said.
    const outside = () => { const db = new DatabaseSync(dbPath, { readOnly: true });
      try { const live = liveClaudeSessions(); return outsideBridge(chatOverview({ db, live, successorOf: successorsFrom(), discovered: discover({ limit: DISCOVER_LIMIT }) }), undefined, { db, live }); }
      catch (e) { return { known: false, why: String(e?.message || e).slice(0, 160), count: null, open: null, waiting_for_owner: null, chats: [], without_process: null, postbud_sessions: null }; } finally { db.close(); } };
    const at = (k) => rest.includes(k) ? rest[rest.indexOf(k) + 1] : null;
    // #207: the permissions as the gateway last measured them (status.json) - never measured from this CLI's own process
    const { permissionModel } = await import('./permissions.js');
    const perm = () => { const st = readJSON(PATHS.status) || {}; return permissionModel({ probe: st.permissionsProbe || null, tcc: st.permissions || null, terminalUntil: st.terminalUntil || 0 }); };
    if (rest.includes('--serve')) {
      const http = await import('node:http');
      const port = Number(at('--serve')) || 47330;
      let cache = { at: 0, html: '' };
      http.createServer((req, res) => {
        if (req.url !== '/' && !req.url.startsWith('/?')) { res.writeHead(404); return res.end(); }
        if (Date.now() - cache.at > 5000) cache = { at: Date.now(), html: overviewHtml(model(), { refresh: 20, perm: perm() }) };
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
        res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + cache.html);
      }).listen(port, '127.0.0.1', () => console.log(`chat overview on http://127.0.0.1:${port}/ (read-only, this Mac only) - Ctrl-C stops it`));
    } else {
      const m = model();
      if (at('--html')) { writeFileSync(at('--html'), '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + overviewHtml(m, { perm: perm() })); console.log(`wrote ${at('--html')}`); }
      if (rest.includes('--json')) console.log(JSON.stringify({ ...m, not_registered: outside(), permissions: perm() }, null, 1));
      if (!at('--html') && !rest.includes('--json')) {
        console.log(`chats ${m.chats.length} · postbud ${m.postbud.working ? 'checking' : 'NOT checking'}${m.liveKnown ? '' : ' · process list UNKNOWN'}`);
        for (const a of m.actions) console.log(`! ${a.who}: ${a.what}`);
        for (const c of m.chats) console.log(`${c.stateLabel.padEnd(15)} ${c.chat.slice(0, 32).padEnd(32)} ${c.session.slice(0, 8)}  ${c.reason.slice(0, 90)}`);
      }
    }
  } else if (sub === 'takeover') {
    // 8/11 (#113): cli.js bridge takeover <old-session-id> <new-session-id> [--dry-run]
    const fs = await import('node:fs');
    const [oldId, newId] = rest.slice(1).filter(x => !x.startsWith('--'));
    const b = new Bridge(); const old = b.session(oldId);
    if (!old || !newId) { console.log('usage: cli.js bridge takeover <old-session-id> <new-session-id> [--dry-run]  (the old one must be registered)'); process.exit(2); }
    const t = findTranscript(old.agent, newId); const ot = old.transcript || findTranscript(old.agent, oldId);
    const { readClaudeSessionsNow } = await import('./bridge.js');
    // 2/12 (0.5.5): the list is read once, asynchronously, for up to 60 s (a read took 19 s on a loaded Mac, over the old 15 s) - and a
    // slow read is said on stderr after 5 s, so nobody takes the wait for a hang. The deciding line below is unchanged: fail closed.
    const slow = old.agent === 'claude' ? setTimeout(() => console.error('still reading which chats are running (claude agents --json is slow) - waiting up to 60 s'), 5000) : null;
    const live = old.agent === 'claude' ? await readClaudeSessionsNow() : [];
    clearTimeout(slow);
    if (!live) { console.log('cannot see which chats are running right now - not taken over (fail closed)'); process.exit(3); }
    if (!t) { console.log(`no conversation found for ${newId} - not taken over`); process.exit(2); }
    if (rest.includes('--dry-run')) { console.log(`would: ${old.label || oldId} ${oldId} -> ${newId} (conversation ${t}); old conversation last written ${ot ? new Date(fs.statSync(ot).mtimeMs).toLocaleTimeString('en-GB') : '?'}`); process.exit(0); }
    try {
      // the 10-minute quiet window can be shortened ONLY in a test run (a crash test cannot wait 10 minutes)
      const quiet = process.env.CMCP_REMOTE_TEST === '1' && process.env.CMCP_TAKEOVER_QUIET_MS != null ? Number(process.env.CMCP_TAKEOVER_QUIET_MS) : undefined;
      const s = b.takeOver(oldId, newId, { transcript: t, oldTranscript: ot, oldTranscriptMtime: ot ? fs.statSync(ot).mtimeMs : null, oldLive: live.some(x => x.sessionId === oldId), ...(quiet != null ? { minQuietMs: quiet } : {}) });
      console.log(`taken over: ${s.label || 'chat'} is now ${s.session_id} (supersedes ${s.supersedes}); ${oldId} unregistered, its conversation kept` +
        (s.moved.length ? `; moved to the new session (not delivered before): #${s.moved.join(', #')}` : '') +
        (s.blocked.length ? `; NOT re-sent, they reached the old chat - check what it did: #${s.blocked.join(', #')}` : '') +
        // delta review N6: a held old one moved with its hold - named, so nobody goes on past it without the owner's decision
        (s.held?.length ? `; HELD for the owner, moved with its hold («gammel levering, godkend eller afvis» - the later ones wait behind it): #${s.held.join(', #')}` : ''));
    } catch (e) { console.log(`not taken over: ${e.message}`); process.exit(3); }
  } else if (sub === 'unregister') {
    new Bridge().unregister(rest[1]); console.log('unregistered', rest[1]);
  } else if (sub === 'list') {
    const reg = new Set(new Bridge().sessions().map(r => r.session_id));
    for (const x of discover({ limit: 20 })) console.log(`${reg.has(x.sessionId) ? '●' : ' '} ${x.agent.padEnd(6)} ${x.sessionId}  ${new Date(x.lastActivity).toLocaleTimeString('en-GB')}  ${x.title.slice(0, 70)}`);
  } else if (sub === 'withdraw') {
    // 26/11 (0.5.1): withdraw instructions that were never handed over - they landed another way, or are no longer wanted.
    //   cli.js bridge withdraw <id> [<id> ...] --why "<reason>"      (only one never handed over; one that went in is history)
    const i = rest.indexOf('--why'), why = i > 0 ? rest.slice(i + 1).join(' ') : '';
    const ids = (i > 0 ? rest.slice(1, i) : rest.slice(1)).map(Number);
    if (!ids.length || ids.some(n => !Number.isInteger(n) || n <= 0) || !why.trim()) {
      console.error('usage: cli.js bridge withdraw <id> [<id> ...] --why "<reason>"'); process.exit(2);
    }
    const b = new Bridge(); let bad = 0;
    // together: ids - an instruction that waits for another one in the same call is withdrawn with it, so it holds nothing.
    // review 26/11 (finding 5): ALL or NONE - every id is checked first; one that cannot go stops the call before anything changes
    // (before: #A went, then its dependent #B was refused - and #B waited for a withdrawn #A for good)
    const problems = ids.map(id => [id, b.withdrawProblem(id, ids)]).filter(([, p]) => p);
    if (problems.length) { for (const [id, p] of problems) console.log(`#${id} NOT withdrawn: ${p}`); console.log('Nothing was withdrawn: a withdrawal is all or none.'); process.exit(1); }
    for (const id of ids) {
      let d = null;
      try { d = b.withdraw(id, why, { together: ids }); } catch (e) { bad = 1; console.log(`#${id} NOT withdrawn: ${e.message}`); continue; }
      if (d) { console.log(`#${id} withdrawn (${d.session_id.slice(0, 8)})`); continue; }
      const x = b.delivery(id); bad = 1;
      console.log(`#${id} NOT withdrawn: ${!x ? 'no such delivery' : x.status !== 'pending' ? `it is ${x.status.replace('_', ' ')}, only one never handed over can be`
        : 'it was handed over before and came back to the queue (an API error or a limit) - it may be in the chat\'s conversation; send a replacing instruction instead (bridge_send with replaces)'}`);
    }
    process.exit(bad);
  } else if (sub === 'queue') {
    for (const i of new Bridge().open()) console.log(`#${i.id} ${i.status.padEnd(5)} ${i.kind.padEnd(8)} ${i.session_id.slice(0, 8)}  ${i.summary.slice(0, 90)}`);
  } else if (sub === 'tidy') {
    // 0.5.3 (#1664): once, every chat's older open items are closed onto its newest by the queue's own rule (Bridge#tidy).
    //   cli.js bridge tidy [--dry-run]      (--dry-run: the same run, rolled back - the numbers, nothing changed)
    // A question it closes without carrying it (an instruction reached the chat after it) is named by its number, per chat and in
    // the last line - in the dry run too, so the owner can read each one before the real run takes it out of the queue.
    const b = new Bridge(), dry = flag('--dry-run'), verb = dry ? 'would close' : 'closed';
    try {
      const rows = b.tidy({ dryRun: dry });
      for (const r of rows) console.log(`${(b.session(r.session_id)?.label || '-').slice(0, 32).padEnd(32)} ${r.session_id.slice(0, 8)}  ${verb} ${r.closed}${r.kept ? `, ${r.kept} kept (approval request waits)` : ''} · #${r.newest} carries ${r.carried} unanswered question(s)${r.dropped.length ? ` · NOT carried: question(s) ${r.dropped.map(i => `#${i}`).join(', ')}` : ''}`);
      const n = rows.reduce((s, r) => s + r.closed, 0), q = rows.reduce((s, r) => s + r.carried, 0), lost = rows.flatMap(r => r.dropped);
      console.log(`${dry ? 'dry run - nothing changed: ' : ''}${n} item(s) ${verb} in ${rows.length} chat(s), ${q} unanswered question(s) on their newest items; nothing deleted`);
      console.log(`question(s) ${verb} WITHOUT being carried (an instruction reached the chat after each, which counts as its answer): ${lost.length ? `${lost.length} - ${lost.map(i => `#${i}`).join(', ')}` : 'none'}`);
    } catch (e) { console.log(`not tidied: ${e.message}`); process.exitCode = 3; } finally { b.close(); }
  } else if (sub === 'pause' || sub === 'resume' || sub === 'status') {
    // Queue orchestration from the Mac itself (8/11): the same switch ChatGPT's bridge_pause / bridge_resume flip.
    const b = new Bridge();
    if (sub === 'pause') b.setMode('paused', rest.slice(1).join(' ') || 'paused on the Mac');
    if (sub === 'resume') b.setMode('active');
    const m = b.mode();
    console.log(`queue ${m.mode.toUpperCase()}${m.since ? ` since ${new Date(m.since).toLocaleTimeString('en-GB')}` : ''}${m.reason ? ` (${m.reason})` : ''} · ${b.queueOrder().length} waiting`);
  } else if (sub === 'approval') {
    // 8/11 (#83): read one approval, so a chat can check the yes it received against the record - reads, changes nothing.
    const b = new Bridge(); b.expireApprovals();
    const a = b.approval(rest[1] || '');
    if (!a) { console.log(`no approval ${rest[1] || '(give an id: apr_...)'}`); process.exitCode = 1; }
    else { const t = (x) => (x ? new Date(x).toLocaleString('da-DK') : '-');
      console.log(JSON.stringify({ id: a.id, status: a.status, risk: a.risk, session_id: a.session_id, item_id: a.item_id, action: a.action, action_sha: a.action_sha,
        requested: t(a.created_at), expires: t(a.expires_at), decided: t(a.decided_at), decided_by: a.decided_by, words: a.words, delivery_id: a.delivery_id, used: t(a.used_at) }, null, 1)); }
  } else if (sub === 'mod') {
    // The way back for the Computer MCP mod (8/11): off = no chat's mod takes a delivery any more (they wait in the
    // queue, nothing is lost); on = they enter again. Takes effect within 2 s in every chat, without touching one.
    const { DIR } = await import('./state.js');
    const { writeFileSync, rmSync, existsSync } = await import('node:fs');
    const f = `${DIR}/mod-off`;
    if (rest[1] === 'off') writeFileSync(f, new Date().toISOString() + '\n', { mode: 0o600 });
    else if (rest[1] === 'on') rmSync(f, { force: true });
    console.log(`mod delivery is ${existsSync(f) ? 'OFF (instructions wait in the queue)' : 'ON'}`);
  } else { console.log('usage: cli.js bridge hook-config | install-hooks | remove-hooks | register <claude|codex> <session-id> [label] [--wait 0-55] | withdraw <id> [<id> ...] --why "<reason>" | takeover <old-id> <new-id> [--dry-run] | unregister <id> | list | queue | tidy [--dry-run] | mod on|off|status | pause [reason] | resume | status | install-mod|remove-mod [--dry-run] | postbud start|stop|status [--dry-run]'); }
} else if (cmd === 'control') {
  // 8/11: the read-only Agent & Task Control Center (control-center.js) - reads, changes nothing.
  const { snapshot, formatSnapshot } = await import('./control-center.js');
  const s = snapshot({ includeTests: flag('--all') });
  console.log(flag('--json') ? JSON.stringify(s, null, 1) : formatSnapshot(s));
} else if (cmd === 'diagnose') {
  const { diagnose, formatDiagnosis, tccMismatch } = await import('./diagnose.js');
  const d = diagnose(flag('--permissions') ? { tcc: tccMismatch() } : {});   // --permissions: ask macOS now (takes ~10 s)
  console.log(flag('--json') ? panelJSON(d) : formatDiagnosis(d));   // the panel parses it (Support.swift DiagStore)
} else if (cmd === 'overview') {
  // #871 skive 1-3: the panel's «Tilladelser» and «Chats» - macOS permissions (as the gateway measured them), the apps
  // Computer MCP may control, and what ChatGPT may do with each chat. READ-ONLY; no chat content (panel-overview.js).
  const { collectOverview } = await import('./panel-overview.js');
  const { remoteState, loadConfig, DIR } = await import('./state.js');
  const o = await collectOverview({ dir: DIR, readJSON, remoteState, loadConfig });
  console.log(flag('--json') ? panelJSON(o) : panelJSON(o, 1));   // the panel parses it (Overview.swift)
} else if (cmd === 'set-tunnel-token') {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const token = Buffer.concat(chunks).toString('utf8').trim();
  if (!/^[A-Za-z0-9_\-=.]{40,}$/.test(token)) { console.error('That does not look like a tunnel token.'); process.exit(2); }
  const { keychainSet } = await import('./oauth.js');
  keychainSet('cloudflare-tunnel-token', token);
  console.log('Tunnel token stored in the Keychain (service "Computer MCP Remote", account "cloudflare-tunnel-token").');
} else {
  console.log('usage: cli.js serve|stop|status|monitor|set-tunnel-token  (see the top of this file)');
  process.exit(cmd ? 2 : 0);
}
