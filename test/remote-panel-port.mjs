// Review 2/12 of the panel (REVIEW-PANEL.md fund 15; the owner 11.58): starting Remote failed without a word when the port was
// still taken. The panel started a gateway, the gateway died on «listen EADDRINUSE» (only in gateway.log), and the panel fell back
// to off - the switch went on, «STARTER» for a second, then off and «OFFLINE», nothing at the top.
//   P1 the port is held, the owner switches Remote on: the gateway ends with its own «port in use» code (cli.js, exit 48), and the
//      panel SAYS it - not an empty top
//   P2 ...when the port is let go, Remote runs without a new press: the panel tries once more by itself
//   P3 a port that stays taken: the second failure is said too, and the panel stops there - two starts, no loop
// The reviewer's proposal 2 (built 2/12 in the evening): the panel never starts a gateway beside the previous one while it lives.
//   P4 GatewayStartLogic.swift's decision, case by case: wait while the process in status.json lives and is the SAME process (pid
//      and start time) - also with an old heartbeat; start when it is gone or the pid is another process's; give up after 35 s
//   P5 the real Panel: a previous gateway that still lives - the panel says «Den forrige Remote er ved at lukke …» and starts
//      nothing; when it is gone, Remote runs without a new press
//   P6 ...one that does not go: after 35 s on the panel's own clock the panel says so and starts nothing
// Run: node --no-warnings test/remote-panel-port.mjs. No window: the real Panel object in test/remote-stop-harness.swift (the
// same set-up as test/remote-stop-e2e.mjs: `serve`, its `start` / `state` / `close` commands, Control.swift + Panel.swift),
// a real gateway (cli.js serve, started by the panel) on a port this test chose, a stand-in `claude`, no tunnel. Never the live
// state, never port 47321. CMCP_PANEL_SOURCES=<dir> compiles another copy of the panel's sources (a mutant).
// Waits are for the panel's and the gateway's own signals (#303's probe file, status.json, gateway.log), with a ceiling (LOFT)
// that only ends a wait that would never end. Exit 1 = DUMP.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from 'node:fs';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
const CLI = join(ROOT, 'mcp-server/remote/cli.js');
const T = mkdtempSync(join(process.env.TMPDIR || '/tmp', 'remote-panel-port-'));
const LOFT = Math.max(90_000, Number(process.env.TIDSLOFT_MS) || 120_000);   // an emergency ceiling only, never a window
const pause = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = LOFT) => { const end = Date.now() + ms; do { const v = await fn(); if (v) return v; await pause(80); } while (Date.now() < end); return null; };
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s+/g, ' ').slice(0, 500) : ''}`); if (!c) fails.push(l); };
const read = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const text = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const alive = pid => { if (!(pid > 1)) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const exited = p => p.exitCode !== null || p.signalCode !== null;
const isolation = join(ROOT, 'test/remote-stop-isolation.cjs');
const harness = join(T, 'panel-port');
const children = [], gateways = new Set(), holders = [], dummies = [];
const lstart = pid => { try { return execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'en_US.UTF-8' } }).trim(); } catch { return null; } };
// a process of this test's own that plays «the previous gateway» (only its pid and start time count - GatewayStartLogic.swift)
const previous = () => { const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' }); dummies.push(p); return p; };

// a port only this test holds (listen on 0: the system picks a free one)
const hold = () => new Promise((res, rej) => { const s = createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { holders.push(s); res(s); }); });
const letGo = s => new Promise(r => s.close(() => r()));

// Explicit env, as test/remote-stop-e2e.mjs: not the owner's CMCP_*, NODE_OPTIONS or Claude settings. HOME is never changed.
function environment(dir) {
  const home = join(dir, 'home'), bin = join(dir, 'bin');
  for (const p of [home, bin, join(dir, 'claude'), join(dir, 'codex')]) mkdirSync(p, { recursive: true });
  // the stand-in `claude`: an empty list, at once (the gateway's first cleanup reads it)
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}\nif (process.argv[2] === 'agents') { console.log('[]'); process.exit(0); }\nprocess.exit(1);\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  return {
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    TMPDIR: dir, LANG: 'en_US.UTF-8', ZDOTDIR: home, CMCP_LANGUAGE: 'da',
    STOP_E2E_ROOT: dir, NODE_OPTIONS: `--require ${JSON.stringify(isolation)}`,
    CMCP_REMOTE_DIR: dir, CMCP_STATE_DIR: join(dir, 'state'), CMCP_REMOTE_TEST: '1',
    CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'),
    CMCP_CLAUDE_PROJECTS: join(dir, 'claude'), CMCP_CODEX_SESSIONS: join(dir, 'codex'),
    CMCP_CLAUDE_SETTINGS: join(home, 'settings.json'), CMCP_POSTBUD_DIR: join(dir, 'postbud'),
    CMCP_CLAUDE_BIN: join(bin, 'claude'), CMCP_CLOUDFLARED: join(bin, 'cloudflared'),
    CMCP_WHITEBOARD_DIR: join(dir, 'unused-board'), CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0',
    CMCP_PANEL_PROBE: join(dir, 'probe.log'),
  };
}
function panelProcess(dir, env) {
  const p = spawn(harness, [dir, 'serve'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  children.push(p);
  let buf = '', err = ''; const waiting = [];
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); waiting.shift()?.(JSON.parse(l)); } });
  p.stderr.on('data', d => { err += d; }); p.stdin.on('error', () => {});
  const send = cmd => Promise.race([new Promise(r => { waiting.push(r); p.stdin.write(cmd + '\n'); }), pause(LOFT).then(() => ({ cmd, timeout: true }))]);
  return { p, send, err: () => err };
}
function scenario(name, port) {
  const dir = join(T, name); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'stop-e2e-fixture'), 'isolated test\n');   // the harness refuses a folder without it
  const env = environment(dir);
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ port, tunnel: { mode: 'none' }, projectRoots: [join(dir, 'home')],
    extraRedirectOrigins: ['http://127.0.0.1:1'], postbud: { onDemand: true }, whiteboard: { controlBoard: false }, events: { enabled: false } }));
  const said = (what = 'port-in-use') => text(join(dir, 'probe.log')).split('\n').filter(l => l.includes(` ${what} `)).map(l => l.replace(/^\d+ /, ''));
  // one line per gateway that died on its port: cli.js' own («(EADDRINUSE)»), or before it Node's error («listen EADDRINUSE»)
  const died = () => text(join(dir, 'gateway.log')).split('\n').filter(l => /listen EADDRINUSE|\(EADDRINUSE\)/.test(l)).length;
  return { dir, env, said, died, status: () => read(join(dir, 'status.json')) };
}

try {
  const plist = join(T, 'harness-Info.plist');
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>` +
    `<key>CFBundleIdentifier</key><string>test.computer-mcp.port-harness</string><key>CMCPNode</key><string>${process.execPath}</string><key>CMCPRemoteScript</key><string>${CLI}</string></dict></plist>\n`);
  // GatewayStartLogic.swift only where the given sources have it (an older tree through CMCP_PANEL_SOURCES: P4 is a DUMP, not a
  // compile error that hides P1-P6)
  const LOGIC = existsSync(join(SRC, 'GatewayStartLogic.swift')) ? ['GatewayStartLogic.swift'] : [];
  const CONN = existsSync(join(SRC, 'ConnLogic.swift')) ? ['ConnLogic.swift'] : [];   // Panel.swift's word at the top (8/12)
  const built = spawnSync('xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-D', 'CMCP_STOP_HARNESS', '-module-cache-path', join(T, 'swift-cache'),
    ...['Control.swift', 'Panel.swift', 'ApprovalLogic.swift', 'TerminalLogic.swift', 'I18n.swift', ...LOGIC, ...CONN].map(f => join(SRC, f)), join(ROOT, 'test/remote-stop-harness.swift'),
    '-o', harness, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist], { encoding: 'utf8', timeout: 900_000 });
  if (built.status !== 0) throw new Error(`the harness did not compile: ${built.stderr?.trim().slice(-400)}`);

  // ---------- P1 + P2: the port is held, then let go ----------
  {
    const busy = await hold(), port = busy.address().port;
    const s = scenario('let-go', port), h = panelProcess(s.dir, s.env);
    const started = await h.send('start');
    // the gateway's own end (gateway.log), then what the panel said about it (#303's probe - the panel's main queue)
    const death = await until(() => s.died() > 0);
    const said = death && await until(() => s.said().length > 0 && s.said(), 30_000);
    const afterDeath = await h.send('state');
    if (said) await letGo(busy);              // the port is let go only when the panel has said it - however slow the machine is
    const log = text(join(s.dir, 'gateway.log'));
    check('P1 (review 2/12 of the panel, fund 15) the port is held: the gateway ends with «port in use» (cli.js exit 48) and the panel says it at once - «Remote kunne ikke starte: porten er optaget …», not an empty top',
      !!death && Array.isArray(said) && said.length === 1 && /^port-in-use retry-in 5\.0 · Remote kunne ikke starte: porten er optaget\. Prøver igen om et øjeblik …$/.test(said[0])
      && new RegExp(`port ${port} is in use by another process \\(EADDRINUSE\\)`).test(log),
      JSON.stringify({ port, started: started.childRunning, death: !!death, said, notice: afterDeath.notice, log: log.slice(-200) }));
    // P2: no new press - the only `start` was the one above
    const up = said && await until(() => { const x = s.status(); return x?.pid && alive(x.pid) && x.port === port && x.remoteEnabled === true && x.panelPid === h.p.pid && x; });
    if (up) gateways.add(up.pid);
    const after = await h.send('state');
    check('P2 (fund 15) ...and when the port is let go, Remote runs without a new press: the panel tried once more by itself, its own gateway listens on that port, signed on',
      !!up && after.childRunning === true && after.hasKey === true && after.gatewayPid === up.pid && s.died() === 1 && s.said().length === 1,
      JSON.stringify({ up: up && { pid: up.pid, port: up.port, remoteEnabled: up.remoteEnabled }, after: { childRunning: after.childRunning, hasKey: after.hasKey, notice: after.notice }, deaths: s.died(), said: s.said() }));
    await h.send('close');
    if (up) await until(() => !alive(up.pid));
    h.p.stdin.end();
  }

  // ---------- P3: the port stays taken ----------
  {
    const busy = await hold(), port = busy.address().port;
    const s = scenario('stays', port), h = panelProcess(s.dir, s.env);
    await h.send('start');
    // the panel gives up (its probe says so) - or a third start shows a loop
    const end = await until(() => s.said().some(l => / given-up/.test(l)) || s.died() >= 3);
    const st = await h.send('state');
    check('P3 (fund 15) a port that stays taken: the second failure is said too («porten er stadig optaget»), and the panel stops there - two starts, no third, Remote off',
      !!end && s.died() === 2 && JSON.stringify(s.said().map(l => l.split(' ').slice(0, 2).join(' '))) === JSON.stringify(['port-in-use retry-in', 'port-in-use given-up'])
      && /· Remote kunne ikke starte: porten er stadig optaget\. Slå Remote til igen om lidt\.$/.test(s.said()[1] || '')
      && st.childRunning === false && st.notice === 'Remote kunne ikke starte: porten er stadig optaget. Slå Remote til igen om lidt.',
      JSON.stringify({ port, deaths: s.died(), said: s.said(), childRunning: st.childRunning, notice: st.notice }));
    await letGo(busy);
    h.p.stdin.end();
  }

  // ---------- P4: GatewayStartLogic.swift, case by case ----------
  {
    const S = 'Wed Dec  2 20:41:07 2026', OTHER = 'Wed Dec  2 09:00:00 2026';
    const cases = [
      ['nothing in status.json', { pid: 0 }, 'start'],
      ['the panel\'s own gateway', { pid: 901, recordedStart: S, liveStart: S, ownChild: true, closing: true }, 'start'],
      ['a gateway that runs, outside this panel (fresh, not closing) - refused as before', { pid: 901, recordedStart: S, liveStart: S, fresh: true }, 'external'],
      ['...also when the status file has no start time', { pid: 901, fresh: true }, 'external'],
      ['it has said it is closing, heartbeat still fresh - wait', { pid: 901, recordedStart: S, liveStart: S, fresh: true, closing: true }, 'waitForPrevious'],
      ['heartbeat old, the same process still lives - wait', { pid: 901, recordedStart: S, liveStart: S }, 'waitForPrevious'],
      ['...34.9 s into the wait - still wait', { pid: 901, recordedStart: S, liveStart: S, waited: 34.9 }, 'waitForPrevious'],
      ['...35 s - give up', { pid: 901, recordedStart: S, liveStart: S, closing: true, waited: 35 }, 'givenUp'],
      ['the process is gone - start', { pid: 901, recordedStart: S, liveStart: null, closing: true }, 'start'],
      ['the pid is another process\'s now (another start time) - start', { pid: 901, recordedStart: S, liveStart: OTHER, closing: true }, 'start'],
      ['no start time in status.json, heartbeat old - nothing to prove, start', { pid: 901, liveStart: S }, 'start'],
    ];
    let got = null;
    if (LOGIC.length) {
      const hb = join(T, 'port-logic');
      const b = spawnSync('xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-module-cache-path', join(T, 'swift-cache'),
        join(SRC, 'GatewayStartLogic.swift'), join(ROOT, 'test/remote-panel-port-harness.swift'), '-o', hb], { encoding: 'utf8', timeout: 900_000 });
      if (b.status === 0) got = JSON.parse(execFileSync(hb, [JSON.stringify(cases.map(c => c[1]))], { encoding: 'utf8' }).trim());
    }
    const wrong = got ? cases.filter((c, i) => got[i] !== c[2]).map(c => `${c[0]}: ${got[cases.indexOf(c)]} (not ${c[2]})`) : ['GatewayStartLogic.swift not there / not compiled'];
    check('P4 (review 2/12 of the panel, fund 15, proposal 2) GatewayStartLogic: wait while the process in status.json lives and is the same process (pid + start time) - also with an old heartbeat; start when it is gone or the pid is another process\'s; give up after 35 s',
      wrong.length === 0, wrong.join(' | '));
  }

  // ---------- P5: a previous gateway that still lives, then goes ----------
  {
    const port = await hold().then(async srv => { const p = srv.address().port; await letGo(srv); return p; });   // a free port
    const s = scenario('previous', port), old = previous();
    const st0 = { pid: old.pid, processStart: await until(() => lstart(old.pid)), heartbeatAt: Date.now() - 60_000, online: false, remoteEnabled: false, shuttingDownAt: Date.now() - 20_000 };
    writeFileSync(join(s.dir, 'status.json'), JSON.stringify(st0));
    const h = panelProcess(s.dir, s.env);
    const pressed = await h.send('start');
    const waits = await until(() => s.said('previous-closing').length > 0 && s.said('previous-closing'), 30_000);
    const during = await h.send('state');
    const stillOld = s.status()?.pid === old.pid && !existsSync(join(s.dir, 'gateway.log'));
    check('P5 (fund 15, proposal 2) a previous gateway still lives (its heartbeat 60 s old, it has said it is closing): the panel says «Den forrige Remote er ved at lukke - starter om et øjeblik.» and starts NOTHING beside it',
      Array.isArray(waits) && /^previous-closing wait pid \d+ · Den forrige Remote er ved at lukke - starter om et øjeblik\.$/.test(waits[0]) && pressed.childRunning === false
      && during.childRunning === false && stillOld, JSON.stringify({ said: waits, pressed: pressed.childRunning, during: { childRunning: during.childRunning, notice: during.notice }, stillOld }));
    old.kill('SIGKILL');                       // the previous one goes (this test's own process)
    const up = await until(() => { const x = s.status(); return x?.pid && x.pid !== old.pid && alive(x.pid) && x.port === port && x.remoteEnabled === true && x.panelPid === h.p.pid && x; });
    if (up) gateways.add(up.pid);
    const after = await h.send('state');
    check('P5 (fund 15, proposal 2) ...when it is gone, Remote runs without a new press: the panel\'s own gateway, signed on, and the waiting line is gone',
      !!up && after.childRunning === true && after.hasKey === true && after.notice === null && s.said('previous-closing').some(l => /^previous-closing gone /.test(l)),
      JSON.stringify({ up: up && { pid: up.pid, port: up.port }, after: { childRunning: after.childRunning, hasKey: after.hasKey, notice: after.notice }, said: s.said('previous-closing') }));
    await h.send('close');
    if (up) await until(() => !alive(up.pid));
    h.p.stdin.end();
  }

  // ---------- P6: a previous gateway that does not go ----------
  {
    const port = await hold().then(async srv => { const p = srv.address().port; await letGo(srv); return p; });
    const s = scenario('previous-stays', port), old = previous();
    writeFileSync(join(s.dir, 'status.json'), JSON.stringify({ pid: old.pid, processStart: await until(() => lstart(old.pid)), heartbeatAt: Date.now() - 60_000, online: false, remoteEnabled: false }));
    const h = panelProcess(s.dir, s.env);
    await h.send('start');
    const gave = await until(() => s.said('previous-closing').some(l => / given-up /.test(l)) || (s.status()?.pid !== old.pid && s.status()?.pid));
    const st = await h.send('state');
    if (s.status()?.pid && s.status().pid !== old.pid) gateways.add(s.status().pid);
    check('P6 (fund 15, proposal 2) ...a previous gateway that does not go: after 35 s on the panel\'s own clock it says so («… ikke lukket efter 35 sekunder, så Remote er ikke startet …») and starts nothing',
      !!gave && st.childRunning === false && s.status()?.pid === old.pid && !existsSync(join(s.dir, 'gateway.log'))
      && st.notice === 'Den forrige Remote er ikke lukket efter 35 sekunder, så Remote er ikke startet. Slå Remote til igen om lidt.'
      && JSON.stringify(s.said('previous-closing').map(l => l.split(' ').slice(0, 2).join(' '))) === JSON.stringify(['previous-closing wait', 'previous-closing given-up']),
      JSON.stringify({ said: s.said('previous-closing'), childRunning: st.childRunning, notice: st.notice, statusPid: s.status()?.pid, old: old.pid }));
    if (st.childRunning) await h.send('close');
    old.kill('SIGKILL');
    h.p.stdin.end();
  }
} catch (e) { check('setup', false, e.stack || e.message); }
finally {
  // only what THIS test started: its harness processes, the gateways they started, its own listeners and its own temp folder
  for (const s of holders) { try { s.close(); } catch { /* closed */ } }
  for (const p of dummies) if (!exited(p)) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  for (const p of children) if (!exited(p)) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  for (const pid of gateways) if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  for (const p of children) await until(() => exited(p), 5000);
  rmSync(T, { recursive: true, force: true });
}
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
