// K58 (0.5.0): an unreadable config.json never gives the defaults. Before, loadConfig read the file with readJSON(…, {}): a typo, a
// half-written file or a missing read permission silently gave projectRoots ['~'] (the whole home folder), no terminal ceiling, a quick
// tunnel and the postbud on demand - the owner's stricter choices were gone without a word.
//   N  a missing file gives the defaults; a valid, stricter file gives its own values (also through a link)
//   L  every form that is no JSON object throws CONFIG_INVALID: the path, what is wrong, the line - never the file's content
//   P  the postbud's folder: never the default folder instead of the owner's; CMCP_POSTBUD_DIR still wins
//   S  `cli.js serve` ends with exit 78 and ONE line; nothing listens, no tunnel is started, no status.json is written
//   G  a gateway that already runs keeps what it read at its start; only the calls that read the file again refuse, and say why
//   O  the panel's overview (`cli.js overview --json`) is not empty: what can wake a chat says the file is the reason
//   T  `cli.js stop` works: the gateway ends, the logins are deleted, a postbud in the owner's own folder is found and stopped -
//      another queue's postbud is not; `bridge postbud stop|status|start` likewise (start refuses, and keeps the owner's stop)
//   W  the real Panel (test/remote-stop-harness.swift, no window): says it once with the file's path, tries nothing by itself, and
//      Remote runs again when the file is corrected and the switch is turned on
// Run: TMPDIR=<a folder> node --no-warnings test/remote-config-ulaeselig.mjs. W compiles Swift. Its own state folder and stand-ins
// for claude and cloudflared (test/fixtures/remote-koe-http.mjs, test/remote-stop-isolation.cjs); never the live state.
// W runs ONLY when S has shown that nothing listens: the panel starts `serve` without a port, and with the defaults back that would
// be the live port 47321. Exit 1 = DUMP.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect as dial, createServer } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ROOT, SRC, TMP, D, ENV, start, call, chat, live, listed, calls, sleep, runProcess, cleanup } from './fixtures/remote-koe-http.mjs';

const { PATHS, loadConfig, postbudDir, readJSON } = await import(join(SRC, 'state.js'));
const { RemoteTools } = await import(join(SRC, 'tools.js'));
const CLI = join(SRC, 'cli.js'), MARK = 'KTEGN9';     // the mark stands in the broken files; it may stand nowhere else
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s+/g, ' ').slice(0, 600) : ''}`); if (!c) fails.push(l); };
const text = p => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const alive = pid => { if (!(pid > 1)) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const wait = async (fn, ms) => { const end = Date.now() + ms; do { const v = await fn(); if (v) return v; await sleep(80); } while (Date.now() < end); return null; };
const clear = () => { try { chmodSync(PATHS.config, 0o700); } catch { /* not there */ } rmSync(PATHS.config, { recursive: true, force: true }); };
const put = s => { clear(); writeFileSync(PATHS.config, s, { mode: 0o600 }); };
const get = (fn = loadConfig) => { try { return { v: fn() }; } catch (e) { return { e }; } };
const own = [];                                         // the processes this file started itself
const STRICT = { projectRoots: ['~/only-this'], terminalMaxHours: 2, agents: { max: 0 }, postbud: { onDemand: false, dir: '~/own-postbud' }, tunnel: { mode: 'none' } };
const BROKEN = `{\n  "projectRoots": ["~/only-${MARK}"],\n  "terminalMaxHours": ${MARK}\n}\n`;
// the stand-in cloudflared: a start leaves a mark, and it stays until it is told to go
const TUNNEL = join(TMP, 'tunnel-started'), CF = join(D.bin, 'cloudflared');
writeFileSync(CF, `#!${process.execPath}\nrequire('fs').writeFileSync(${JSON.stringify(TUNNEL)}, process.argv.slice(2).join(' '));\nsetInterval(() => {}, 1e9);\n`); chmodSync(CF, 0o755);
const env = { ...ENV, CMCP_CLOUDFLARED: CF }; delete env.CMCP_POSTBUD_DIR;      // the postbud's folder comes from config.json here
const cli = (...a) => runProcess(process.execPath, ['--no-warnings', CLI, ...a], { env, timeout: 120_000 });
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const answers = port => new Promise(res => { const c = dial({ host: '127.0.0.1', port }); c.once('connect', () => { c.destroy(); res(true); }); c.once('error', () => res(false)); });
const envDir = process.env.CMCP_POSTBUD_DIR;
const withoutEnvDir = fn => { delete process.env.CMCP_POSTBUD_DIR; try { return fn(); } finally { process.env.CMCP_POSTBUD_DIR = envDir; } };
// a postbud session as Claude Code lists it, and its folder as a start leaves it (cli.js bridge postbud start)
const postbudIn = (dir, queue) => {
  mkdirSync(join(dir, 'mod'), { recursive: true }); mkdirSync(join(dir, 'work'), { recursive: true });
  writeFileSync(join(dir, 'mod/local.json'), JSON.stringify({ postbud: true, postbudCwd: join(dir, 'work'), remoteDir: queue }));
  const sessionId = randomUUID();
  return { id: sessionId.slice(0, 8), sessionId, name: `computer-mcp-postbud-${sessionId}`, cwd: join(dir, 'work'), kind: 'background', status: 'idle', pid: process.pid, startedAt: Date.now() - 3600_000 };
};
const stopped = s => calls('stop').some(c => [s.id, s.sessionId].includes(c.argv[1]));

let served = false;
try {
  // ---------- N: missing = the defaults, valid = the owner's own ----------
  clear();
  const none = get().v;
  check('N1 a missing config.json gives the defaults: the home folder, a quick tunnel, no terminal ceiling, 2 agent runs, the postbud on demand',
    !!none && none.projectRoots.length === 1 && none.projectRoots[0] === homedir() && none.tunnel.mode === 'quick' && none.terminalMaxHours === null
    && none.agents.max === 2 && none.postbud.onDemand === true && none.postbud.dir === null, JSON.stringify(none));
  const strict = c => !!c && c.projectRoots.length === 1 && c.projectRoots[0] === join(homedir(), 'only-this') && c.terminalMaxHours === 2 && c.agents.max === 0
    && c.postbud.onDemand === false && c.postbud.dir === join(homedir(), 'own-postbud') && c.tunnel.mode === 'none';
  put(JSON.stringify(STRICT));
  check('N2 a valid, stricter file gives its own values, and what the command line sets still wins', strict(get().v) && get(() => loadConfig({ port: 5 })).v?.port === 5, JSON.stringify(get().v || get().e?.message));
  clear(); writeFileSync(join(TMP, 'elsewhere.json'), JSON.stringify(STRICT)); symlinkSync(join(TMP, 'elsewhere.json'), PATHS.config);
  check('N3 a link to a valid file is read as the file', strict(get().v), get().e?.message);
  put('{}');
  check('N4 an empty object is a valid file: the defaults', get().v?.projectRoots[0] === homedir(), get().e?.message);

  // ---------- L: every unreadable form ----------
  const forms = [
    ['an empty file', () => put(''), /is empty/], ['only spaces', () => put(' \n\t\n'), /is empty/],
    ['null', () => put('null'), /JSON object/], ['a list', () => put(`["${MARK}"]`), /JSON object/], ['a number', () => put('7'), /JSON object/],
    ['a text', () => put(`"${MARK}"`), /JSON object/], ['true', () => put('true'), /JSON object/],
    ['a typo (the JSON error quotes the file)', () => put(`{"a": ${MARK}}`), /valid JSON/],
    // Node names a place only for some errors (never for «Unexpected token», the one that quotes the file) - then the owner gets it
    ['a missing comma before line 3', () => put(`{\n  "a": "${MARK}"\n  "b": 2\n}\n`), /valid JSON \(line 3, column 3\)/],
    ['a half-written file', () => put(JSON.stringify({ ...STRICT, ownerName: MARK }).slice(0, -9)), /valid JSON/],
    ['no read permission', () => { put(JSON.stringify({ ...STRICT, ownerName: MARK })); chmodSync(PATHS.config, 0); }, /EACCES/],
    ['a folder', () => { clear(); mkdirSync(PATHS.config); writeFileSync(join(PATHS.config, MARK), ''); }, /folder/],
    ['a link to nothing', () => { clear(); symlinkSync(join(TMP, 'not-there.json'), PATHS.config); }, /link/],
  ];
  for (const [name, make, why] of forms) {
    make();
    const { v, e } = get();
    const all = e ? [e.message, e.stack, String(e.cause ?? ''), JSON.stringify(e, Object.getOwnPropertyNames(e))].join('\n') : '';
    check(`L ${name}: CONFIG_INVALID with the path and what is wrong - never the defaults, never the file's content`,
      !v && e?.code === 'CONFIG_INVALID' && e.message.includes(PATHS.config) && why.test(e.message) && !e.message.includes('\n') && e.message.length < PATHS.config.length + 200 && !all.includes(MARK),
      v ? `the defaults came back: ${JSON.stringify({ projectRoots: v.projectRoots, terminalMaxHours: v.terminalMaxHours, tunnel: v.tunnel.mode, postbud: v.postbud })}` : e?.message);
  }
  put(BROKEN);
  check('L readJSON is as before for its other callers: a file it cannot read gives the fallback', readJSON(PATHS.config, 'fallback') === 'fallback' && readJSON(PATHS.config) === null);

  // ---------- P: the postbud's folder ----------
  const dir = withoutEnvDir(() => get(postbudDir));
  check('P1 the postbud\'s folder is unknown while config.json cannot be read - never the default folder instead of the owner\'s', dir.e?.code === 'CONFIG_INVALID', dir.v || dir.e?.message);
  check('P2 ...CMCP_POSTBUD_DIR still wins, and a valid file\'s postbud.dir and a missing file work as before', get(postbudDir).v === envDir
    && (put(JSON.stringify(STRICT)), withoutEnvDir(() => get(postbudDir)).v) === join(homedir(), 'own-postbud') && (clear(), withoutEnvDir(() => get(postbudDir)).v) === join(D.remote, 'postbud'));

  // ---------- the agent limit, asked directly ----------
  const gate = () => get(() => RemoteTools.prototype.agentGate.call({ rt: { jobs: { running: () => [] } } }, { PATH: '/nowhere' }));
  put(JSON.stringify(STRICT));
  const limited = gate();
  put(BROKEN);
  const unknown = gate();
  check('A1 agentGate with a valid file: the owner\'s limit (0) refuses', /the limit is 0|memory is under/.test(limited.v?.refuse || ''), limited.v?.refuse || limited.e?.message);
  check('A2 agentGate with a file that cannot be read refuses and says why - never the default limit of 2, never a raw error, never the path on the Mac',
    /config\.json/.test(unknown.v?.refuse || '') && /nothing was started/i.test(unknown.v.refuse) && !unknown.v.refuse.includes(PATHS.config) && !unknown.v.refuse.includes(MARK),
    unknown.e ? `threw: ${unknown.e.message}` : `refuse: ${unknown.v?.refuse}`);

  // ---------- S: serve ----------
  const port = await freePort();
  const serveOnce = () => new Promise((resolve) => {
    const p = spawn(process.execPath, ['--no-warnings', CLI, 'serve', '--enable', '--port', String(port)], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); own.push(p);
    let err = '', out = '', listening = false;
    const end = setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } }, 90_000);
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', async d => {
      err += d;
      // the old behaviour: it listens with the defaults. Give the tunnel a moment to show itself, then end this test's own process
      if (!listening && /listening on/.test(err)) { listening = await answers(port); await wait(() => existsSync(TUNNEL), 5000); try { process.kill(-p.pid, 'SIGTERM'); } catch { /* gone */ } }
    });
    p.once('close', (code, signal) => { clearTimeout(end); resolve({ code, signal, err, out, listening }); });
  });
  put(BROKEN);
  const s = await serveOnce();
  const lines = s.err.split('\n').filter(Boolean);
  served = s.listening || /listening on/.test(s.err) || s.code === null;
  check('S1 `cli.js serve` with a config.json that cannot be read ends with its own exit code 78', s.code === 78, JSON.stringify({ code: s.code, signal: s.signal, err: s.err.slice(0, 300) }));
  check('S2 ...with ONE line on stderr: the code, the file and what is wrong with it - never what the file says',
    lines.length === 1 && lines[0].startsWith('[computer-mcp-remote] ') && /CONFIG_INVALID/.test(lines[0]) && lines[0].includes(PATHS.config) && /valid JSON/.test(lines[0]) && !(s.err + s.out).includes(MARK), s.err.slice(0, 400));
  check('S3 ...and nothing listened, no tunnel was started and no status.json was written', !s.listening && !(await answers(port)) && !existsSync(TUNNEL) && !existsSync(PATHS.status),
    JSON.stringify({ listened: s.listening, tunnel: text(TUNNEL), status: existsSync(PATHS.status) }));
  rmSync(TUNNEL, { force: true }); rmSync(PATHS.status, { force: true });

  // ---------- G + O: the file breaks while the gateway runs ----------
  mkdirSync(join(D.proj, 'alfa', '.git'), { recursive: true }); mkdirSync(join(D.home, 'privat', '.git'), { recursive: true });
  const decisions = join(TMP, 'decisions'); mkdirSync(decisions);
  const { sid } = chat('beta');                          // a registered, closed chat: only the postbud could wake it
  live([]);
  await start({ decisionsDir: decisions, agents: { max: 0 } });
  const st = readJSON(PATHS.status), health = async () => (await (await fetch(`http://127.0.0.1:${st.port}/healthz`)).json());
  const before = (await call('projects_list')).t;
  const runBefore = await call('claude_code_run', { project: 'alfa', prompt: 'Say hello' }, { allowError: true });
  put(BROKEN);
  const h = await health(), after = (await call('projects_list')).t;
  check('G1 a gateway that already runs goes on with what it read at its start: it answers, and the projects are the owner\'s, not the home folder\'s',
    h.ok === true && h.pid === st.pid && /\balfa\b/.test(before) && after === before && !/privat/.test(after), after);
  const d = await call('bridge_decisions', {}, { allowError: true });
  check('G2 bridge_decisions says that the settings file cannot be read - not «ikke sat op», no stack, no content',
    /config\.json/.test(d.t) && /kan ikke læses/.test(d.t) && !/mangler|CONFIG_INVALID|\n\s+at /.test(d.t) && !d.t.includes(MARK) && !d.t.includes(PATHS.config), d.t);
  const run = await call('claude_code_run', { project: 'alfa', prompt: 'Say hello' }, { allowError: true });
  check('G3 claude_code_run is refused with the reason (before the file broke: by the owner\'s limit), and no agent was started',
    runBefore.isError === true && !/config\.json/.test(runBefore.t) && run.isError === true && /config\.json/.test(run.t) && !run.t.includes(MARK) && calls('MODEL').length === 0, `${runBefore.t} || ${run.t}`);
  // The overview reads the connections from status.json, and the gateway writes a new one there on its next beat (up to about a second).
  // Measured 24/12-2026: asked 26-27 ms after the start, before the beat, there was no connection yet and O1 was red (2 of 2).
  const asked = Date.now();
  while (!readJSON(PATHS.status)?.clients?.length && Date.now() - asked < 10_000) await sleep(25);
  console.log(`     the connection was in status.json after ${Date.now() - asked} ms`);
  const ov = await cli('overview', '--json');
  let seen = null; try { seen = JSON.parse(ov.stdout); } catch { /* not JSON: a DUMP below */ }
  const row = JSON.stringify(seen || {}).includes(sid);
  const whys = []; (function walk(o) { if (o && typeof o === 'object') { if (typeof o.why === 'string') whys.push(o); Object.values(o).forEach(walk); } })(seen);
  const wake = whys.filter(w => /config\.json/.test(w.why));
  check('O1 the panel\'s overview is still there with its chats, and what can wake a chat names the file as the reason - never «postbuddet startes»',
    ov.status === 0 && row && wake.length > 0 && wake.every(w => w.ok === false) && !whys.some(w => w.rule === 'postbud-on-demand') && !(ov.stdout + ov.stderr).includes(MARK),
    JSON.stringify({ exit: ov.status, row, wake: wake[0], rules: [...new Set(whys.map(w => w.rule))], err: ov.stderr.slice(0, 200) }));

  // ---------- T: stop ----------
  const mine = postbudIn(join(D.home, 'own-postbud'), D.remote), other = postbudIn(join(D.home, 'other-postbud'), join(TMP, 'another-queue'));
  live([mine, other]);
  const stop = await cli('stop');
  check('T1 `cli.js stop` works with a broken config.json: exit 0, the gateway has ended and the logins are deleted',
    stop.status === 0 && /STOP written/.test(stop.stdout) && !alive(st.pid) && !existsSync(PATHS.tokens) && !existsSync(PATHS.clients) && !(stop.stdout + stop.stderr).includes(MARK),
    JSON.stringify({ exit: stop.status, out: stop.stdout, err: stop.stderr, gateway: alive(st.pid) }));
  check('T2 ...and the postbud in the owner\'s own folder is found and stopped, another queue\'s is not touched', stopped(mine) && !stopped(other) && listed().length === 1, JSON.stringify(calls('stop').map(c => c.argv)));
  const again = await cli('stop');
  check('T3 ...also when nothing runs', again.status === 0, JSON.stringify({ exit: again.status, err: again.stderr }));

  // the postbud's own commands
  const second = postbudIn(join(D.home, 'own-postbud'), D.remote), off = join(D.remote, 'postbud-off');
  live([second, other]);
  const stat = await cli('bridge', 'postbud', 'status');
  check('T4 `bridge postbud status` finds the postbud that runs - never «NOT running»', /NOT WORKING|WORKING/.test(stat.stdout) && !/NOT running/.test(stat.stdout), stat.stdout + stat.stderr);
  const pstop = await cli('bridge', 'postbud', 'stop');
  check('T5 `bridge postbud stop` stops it, leaves another queue\'s alone and keeps the owner\'s stop', pstop.status === 0 && stopped(second) && !stopped(other) && existsSync(off) && /postbud stopped \(0 left\)/.test(pstop.stdout), pstop.stdout + pstop.stderr);
  const pstart = await cli('bridge', 'postbud', 'start');
  check('T6 `bridge postbud start` starts nothing and says why on one line; the owner\'s stop stays, and no folder is made beside the owner\'s own',
    pstart.status === 1 && /^postbud not started: .*config\.json.*\n$/.test(pstart.stdout) && !pstart.stderr && existsSync(off) && calls('MODEL').length === 0 && !existsSync(join(D.remote, 'postbud', 'mod')) && !pstart.stdout.includes(MARK),
    JSON.stringify({ exit: pstart.status, out: pstart.stdout, err: pstart.stderr, off: existsSync(off), models: calls('MODEL').length }));

  // ---------- W: the panel ----------
  if (served) check('W not run: serve listened with a broken file, and the panel would start it on the default port', false);
  else await panel();
} catch (e) {
  check('the test itself ran to its end', false, e.stack || e.message);
} finally {
  for (const p of own) if (p.exitCode === null && p.signalCode === null) { try { process.kill(p.spawnargs[0] === process.execPath ? -p.pid : p.pid, 'SIGKILL'); } catch { /* gone */ } }
  clear();
  await cleanup();
}

async function panel() {
  const box = join(TMP, 'panel'), sources = join(ROOT, 'remote-panel', 'Sources'), harness = join(box, 'panel-config'), plist = join(box, 'Info.plist');
  mkdirSync(box);
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>` +
    `<key>CFBundleIdentifier</key><string>test.computer-mcp.config-harness</string><key>CMCPNode</key><string>${process.execPath}</string><key>CMCPRemoteScript</key><string>${CLI}</string></dict></plist>\n`);
  const built = spawnSync('xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-D', 'CMCP_STOP_HARNESS', '-module-cache-path', join(box, 'swift-cache'),
    ...['Control.swift', 'Panel.swift', 'ApprovalLogic.swift', 'TerminalLogic.swift', 'I18n.swift', 'GatewayStartLogic.swift', 'ConnLogic.swift'].map(f => join(sources, f)), join(ROOT, 'test/remote-stop-harness.swift'),
    '-o', harness, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist], { encoding: 'utf8', timeout: 900_000 });
  if (built.status !== 0) throw new Error(`the harness did not compile: ${built.stderr?.trim().slice(-600)}`);
  const run = async (name, language, body) => {
    const dir = join(box, name), home = join(dir, 'home'), bin = join(dir, 'bin'), file = join(dir, 'config.json');
    for (const p of [home, bin, join(dir, 'claude'), join(dir, 'codex')]) mkdirSync(p, { recursive: true });
    writeFileSync(join(dir, 'stop-e2e-fixture'), 'isolated test\n');
    writeFileSync(join(bin, 'claude'), `#!${process.execPath}\nif (process.argv[2] === 'agents') { console.log('[]'); process.exit(0); }\nprocess.exit(1);\n`); chmodSync(join(bin, 'claude'), 0o755);
    writeFileSync(file, BROKEN);
    const p = spawn(harness, [dir, 'serve'], { stdio: ['pipe', 'pipe', 'pipe'], env: {
      PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, TMPDIR: dir, LANG: 'en_US.UTF-8', ZDOTDIR: home, CMCP_LANGUAGE: language,
      STOP_E2E_ROOT: dir, NODE_OPTIONS: ENV.NODE_OPTIONS, CMCP_REMOTE_DIR: dir, CMCP_STATE_DIR: join(dir, 'state'), CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0',
      CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'), CMCP_CLAUDE_PROJECTS: join(dir, 'claude'), CMCP_CODEX_SESSIONS: join(dir, 'codex'), CMCP_CLAUDE_SETTINGS: join(home, 'settings.json'),
      CMCP_POSTBUD_DIR: join(dir, 'postbud'), CMCP_CLAUDE_BIN: join(bin, 'claude'), CMCP_CLOUDFLARED: join(bin, 'cloudflared'), CMCP_WHITEBOARD_DIR: join(dir, 'unused-board'),
      CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CMCP_PANEL_PROBE: join(dir, 'probe.log') } });
    own.push(p); p.stdin.on('error', () => {}); p.stderr.resume();
    let buf = ''; const waiting = [];
    p.stdout.on('data', x => { buf += x; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); waiting.shift()?.(JSON.parse(l)); } });
    const send = cmd => Promise.race([new Promise(r => { waiting.push(r); p.stdin.write(cmd + '\n'); }), sleep(90_000).then(() => ({ cmd, timeout: true }))]);
    const said = () => text(join(dir, 'probe.log')).split('\n').filter(l => / config-invalid /.test(l)).map(l => l.replace(/^\d+ /, ''));
    const ended = () => text(join(dir, 'gateway.log')).split('\n').filter(l => /CONFIG_INVALID/.test(l)).length;
    try { await body({ dir, file, p, send, said, ended }); }
    finally {
      await send('close'); p.stdin.end();
      const pid = readJSON(join(dir, 'status.json'))?.pid; if (pid) await wait(() => !alive(pid), 40_000);
    }
  };
  await run('dansk', 'da', async ({ dir, file, p, send, said, ended }) => {
    await send('start');
    await wait(() => ended() > 0, 90_000);
    await wait(() => said().length > 0, 20_000);
    const st = await send('state');
    const words = `Remote kunne ikke starte: Computer MCP kan ikke læse indstillingsfilen ${file}. Ret filen, og slå Remote til igen.`;
    check('W1 the panel says that the settings file cannot be read, which file, and what to do', st.notice === words && said().length === 1 && said()[0] === `config-invalid · ${words}` && st.childRunning === false,
      JSON.stringify({ notice: st.notice, said: said(), childRunning: st.childRunning, log: text(join(dir, 'gateway.log')).slice(-300) }));
    await sleep(7000);                                   // longer than the taken port's one retry (gatewayPortRetrySeconds = 5)
    const later = await send('state');
    check('W2 ...and tries nothing by itself: one start, Remote off, the words still there', ended() === 1 && later.childRunning === false && later.notice === words && !existsSync(join(dir, 'status.json')), JSON.stringify({ starts: ended(), later }));
    const port = await freePort();
    writeFileSync(file, JSON.stringify({ port, tunnel: { mode: 'none' }, projectRoots: [join(dir, 'home')], postbud: { onDemand: false }, whiteboard: { controlBoard: false }, events: { enabled: false } }));
    await send('start');
    const up = await wait(() => { const x = readJSON(join(dir, 'status.json')); return x?.pid && alive(x.pid) && x.port === port && x.remoteEnabled === true && x; }, 90_000);
    const on = await send('state');
    check('W3 ...and with the file corrected, the switch starts Remote on the file\'s own port, and the words are gone', !!up && on.childRunning === true && !on.notice, JSON.stringify({ port: up?.port, childRunning: on.childRunning, notice: on.notice, panel: p.pid }));
  });
  await run('english', 'en', async ({ file, send, said }) => {
    await send('start');
    await wait(() => said().length > 0, 90_000);
    const st = await send('state');
    check('W4 the same in English', st.notice === `Remote could not start: Computer MCP cannot read its settings file ${file}. Correct the file, then turn Remote on again.`, JSON.stringify(st.notice));
  });
}

console.log(fails.length ? `\n${fails.length} of ${checks} checks failed` : `\nAll ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
