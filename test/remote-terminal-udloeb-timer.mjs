// 9/12 (review R8 KAN 3 + KAN 4): a connection that ran out kept its Terminal access until the next token was issued - the gateway
// itself never swept (oauth.sweep ran only when a token was issued or a «keep» was let go). Until then its end counted in
// terminalOn() (any platform) and in status.json, the postbud and the hooks' Terminal gates read Terminal as on, and the platform's
// running job was not cancelled by the tick. Now the gateway's 60-s timer sweeps too, so it loses Terminal within a minute; a sweep
// that ended a connection also saves tokens.json. And the tick's «any platform» line said «terminal access expired» also when the
// last end was taken away before it ran out (a connection ended, the panel's «off», Remote off): it says «terminal access ended» then.
//   U1 precondition: P connected (its grant runs out in an hour), Terminal on for P «until I switch it off»; the gateway shows it
//   U2 the gateway's clock passes the grant's end, nobody asks for a token: within the sweep's round (60 s; CMCP_SWEEP_MS 300 ms
//      here) P is no longer on in status.json, with the line «terminal access ended for …: its connection ran out»
//   U3 ...and the grant is gone from tokens.json too (the sweep that ended it saved)
//   L1 the tick's line for the last platform's end: «terminal access ended», not «expired» - it had not run out
//   L2 ...and an end that does run out (Q, 10 s) still says «terminal access expired»
// The gateway's clock is moved by a test-only preload (--import) that adds an offset from a file to Date.now - nothing else changes.
// TMPDIR="$PWD/.tmp" node --no-warnings test/remote-terminal-udloeb-timer.mjs        (a gateway on 127.0.0.1, port 0, tunnel none)
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime, until } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = testRuntime('term-udloeb-');
process.env.CMCP_REMOTE_TEST_STORE_KEY = randomBytes(32).toString('hex');   // the gateway reads the same sealed files
const S = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const O = await import(join(ROOT, 'mcp-server', 'remote', 'oauth.js'));

const OFFSET = join(run.root, 'ur.txt'), CLOCK = join(run.root, 'ur.mjs');
writeFileSync(OFFSET, '0');
writeFileSync(CLOCK, `import { readFileSync } from 'node:fs';
const real = Date.now; let off = 0, at = -1e9;
Date.now = () => { const r = real(); if (r - at > 50) { at = r; try { off = Number(readFileSync(${JSON.stringify(OFFSET)}, 'utf8')) || 0; } catch { /* keep */ } } return r + off; };\n`);

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s*\n\s*/g, ' ⏎ ').slice(0, 300) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const HOUR = 3_600_000;
const KEY = randomBytes(32);
const activity = () => (existsSync(S.PATHS.activity) ? readFileSync(S.PATHS.activity, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return {}; } }) : []);
const terminalLines = () => activity().filter(e => e.tool === 'terminal').map(e => e.detail);

let exitCode = 1, gw = null;
try {
  // P: registered and approved with execution; its grant runs out in an hour (seeded as the gateway would have stored it)
  const seed = new O.RemoteOAuth({ status: { activity() {}, error() {} }, control: new S.Control({}), grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
  const P = seed.registerClient({ client_name: 'ChatGPT P', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] });
  const t0 = Date.now();
  seed.tok.grants.gP = { clientId: P.client_id, scopes: ['read', 'execute'], createdAt: t0, expiresAt: t0 + HOUR, lastSeenAt: t0 };
  seed.issue('gP');
  const label = seed.clientLabel(P.client_id);

  writeFileSync(S.PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [run.dirs.proj], whiteboard: { controlBoard: false } }));
  writeFileSync(S.PATHS.control, JSON.stringify(S.signPayload(KEY, { v: 1, seq: 2, remoteEnabled: true, terminalUntil: 0,
    terminalByClient: { [P.client_id]: S.TERMINAL_UNTIL_OFF }, stopEpoch: 0, revokedClients: [], approvals: {} })));
  rmSync(S.PATHS.status, { force: true });
  gw = run.spawn(process.execPath, ['--no-warnings', '--import', pathToFileURL(CLOCK).href, join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'],
    { env: { ...process.env, CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_SWEEP_MS: '300' }, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; gw.stderr.on('data', d => { err += d; });
  const shown = (s, id) => (s?.terminalByClient?.[id] || 0) > Date.now();
  const st = await until(() => { if (gw.exitCode !== null || gw.signalCode !== null) return { exited: true }; const s = S.readJSON(S.PATHS.status); return s?.pid === gw.pid && shown(s, P.client_id) ? s : null; }, 120_000);
  check('U1 precondition: P connected (its grant runs out in an hour), Terminal on for P «until I switch it off», and the gateway shows it',
    !!st && !st.exited && st.terminalUntil > Date.now(), st?.exited ? `exited: ${err.trim().slice(-250)}` : st ? '' : `not shown within 120 s: ${err.trim().slice(-200)}`);

  if (st && !st.exited) {
    const linesBefore = terminalLines().length;
    writeFileSync(OFFSET, String(2 * HOUR));   // the gateway's clock passes the grant's end; nobody asks for a token
    const gone = await until(() => { const s = S.readJSON(S.PATHS.status); return s?.pid === gw.pid && !shown(s, P.client_id) && s; }, 20_000);
    const why = `terminal access ended for ${label}: its connection ran out`;
    check('U2 the grant ran out, nobody asked for a token: within the sweep\'s round P is no longer on in status.json, with the line that says why',
      !!gone && terminalLines().includes(why), `${gone ? 'off' : 'still on after 20 s'} · lines: ${JSON.stringify(terminalLines().slice(linesBefore))}`);
    const stored = new O.RemoteOAuth({ status: { activity() {}, error() {} }, control: new S.Control({}), grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
    check('U3 ...and the grant is gone from tokens.json too (the sweep that ended it saved)', !stored.tok.grants.gP && !Object.values(stored.tok.grants).some(g => g.clientId === P.client_id),
      JSON.stringify(Object.keys(stored.tok.grants)));
    const after = await until(() => { const l = terminalLines().slice(linesBefore); return l.some(x => /^terminal access (ended|expired)$/.test(x)) && l; }, 10_000) || terminalLines().slice(linesBefore);
    check('L1 the tick\'s line for the last platform\'s end says «terminal access ended», not «expired» - it had not run out',
      after.includes('terminal access ended') && !after.includes('terminal access expired'), JSON.stringify(after));

    // L2: Q switched on (a new signed end) for 10 s of the gateway's clock - that end does run out
    const mark = terminalLines().length;
    const qEnd = Date.now() + 2 * HOUR + 10_000;
    writeFileSync(S.PATHS.control, JSON.stringify(S.signPayload(KEY, { v: 1, seq: 3, remoteEnabled: true, terminalUntil: 0,
      terminalByClient: { 'client-q': qEnd }, stopEpoch: 0, revokedClients: [], approvals: {} })));
    const qOn = await until(() => shown(S.readJSON(S.PATHS.status), 'client-q') || null, 30_000);
    const ran = await until(() => { const l = terminalLines().slice(mark); return l.includes('terminal access expired') && l; }, 40_000) || terminalLines().slice(mark);
    check('L2 ...and an end that does run out (Q, 10 s) still says «terminal access expired»', !!qOn && ran.includes('terminal access expired') && !ran.includes('terminal access ended'),
      `Q shown ${!!qOn} · ${JSON.stringify(ran)}`);
  }

  console.log(fails.length ? `\n${fails.length} failed: ${fails.join(' ')}` : '\nall OK');
  exitCode = fails.length ? 1 : 0;
} catch (e) {
  console.log(`DUMP the test itself failed - ${e?.stack || e}`);
  exitCode = 1;
} finally {
  if (gw) await run.stop(gw);
  run.close();
}
process.exit(exitCode);
