// The whiteboard STARTER (8/11, #191/#194; without a bundled service since #1200, 24/11): which release runs, what happens when
// there is none, and what happens on a crash. Sandbox only: its own data folders and release folders under $TMPDIR, a free port
// per service (--port 0, read back from service.json) - never the live service, never ~/.local/share/warroom
// (CMCP_WARROOM_BASE and CMCP_WHITEBOARD_RELEASE always point into the sandbox). What the starter starts here is a stand-in
// (test/fixtures/whiteboard-standin-service.mjs); a REAL release is test/whiteboard-starter-release.mjs (TAVLE_RELEASE).
//   S1  a valid release runs, is verified, and starter.json says so - also over an older «not-installed» record
//   S2  no valid release: NOTHING is started, one dated line says why, starter.json says «not-installed» with the code and the
//       reason, and the starter ends with its own exit code - one check per case: no release, a dead link, SHA missing, SHA
//       malformed, ROEGTEST_OK missing, ROEGTEST_OK for another sha, the entry file missing, each of its two packages missing
//   S3  crashes are restarted after 2, 5 and 15 s, then GIVE-UP; S3b one crash and it comes back
//   S4  a deliberate stop is not restarted · S5 the starter killed hard takes the service with it (the guard)
//   S6  another live service on the same data: no second one · S7 during the wait status.json names the starter
//   S8  a release that dies before it is verified is counted and tried again like any crash - nothing else is ever started
//   S9  a release that never answers is stopped and counted as a crash
//   S10 a release with service.js runs that, never its main.js · S11 started by a starter: nothing is started
//   S13 the rules as functions: node 22.5, the codes, the exit code · S14 a release that turns invalid between two tries
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, copyFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STARTER = process.env.STARTER || join(ROOT, 'mcp-server', 'remote', 'whiteboard-starter', 'main.js');   // a mutation run points this at a copy
const STANDIN = join(ROOT, 'test', 'fixtures', 'whiteboard-standin-service.mjs');
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const e = Date.now() + ms; while (Date.now() < e) { const v = await fn(); if (v) return v; await sleep(200); } return null; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const SHA = 'a'.repeat(40);
const TMP = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'wb-starter-')));
const NOT_INSTALLED = 69;

// a stand-in release: SHA, ROEGTEST_OK, the stand-in server as whiteboard/server/main.js, and the two package folders
function release(name, { sha = SHA, ok = sha, mods = ['ws', '@tldraw/sync-core'], entry = true } = {}) {
  const rel = join(TMP, 'releases', name); mkdirSync(join(rel, 'whiteboard', 'server'), { recursive: true });
  if (sha) writeFileSync(join(rel, 'SHA'), sha + '\n');
  if (ok) writeFileSync(join(rel, 'ROEGTEST_OK'), `${ok}\n${new Date().toISOString()}\n`);
  if (entry) copyFileSync(STANDIN, join(rel, 'whiteboard', 'server', 'main.js'));
  for (const m of mods) mkdirSync(join(rel, 'whiteboard', 'node_modules', m), { recursive: true });
  return rel;
}
const runs = [];
function start(env, data = mkdtempSync(join(TMP, 'data-'))) {
  const probe = join(TMP, `probe-${runs.length}.jsonl`); writeFileSync(probe, '');
  const out = []; const p = spawn(process.execPath, ['--no-warnings', STARTER, '--port', '0', '--lan-port', '0'],
    { env: { ...process.env, CMCP_WHITEBOARD_DIR: data, CMCP_WARROOM_BASE: join(TMP, 'no-warroom'), CMCP_WHITEBOARD_RELEASE: join(TMP, 'no-such-release'), STANDIN_PROBE: probe, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', d => out.push(String(d))); p.stderr.on('data', d => out.push(String(d)));
  const r = { p, data, log: () => out.join(''), exited: () => p.exitCode !== null || p.signalCode !== null,
    started: () => readFileSync(probe, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(e => e.ev === 'start') };
  runs.push(r); return r;
}
const json = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const svc = (data) => json(join(data, 'service.json'));
const rec = (data) => json(join(data, 'starter.json'));
const healthz = (data) => new Promise((res) => {
  const port = svc(data)?.port; if (!port) return res(null);
  const r = http.get({ host: '127.0.0.1', port, path: '/healthz', timeout: 1500 }, (x) => { let b = ''; x.on('data', d => { b += d; }); x.on('end', () => { try { res(JSON.parse(b)); } catch { res(null); } }); });
  r.on('error', () => res(null)); r.on('timeout', () => { r.destroy(); res(null); });
});
const stopAll = async (s) => { try { const c = svc(s.data)?.pid; if (c && alive(c)) process.kill(c, 'SIGTERM'); } catch { /* */ } await until(() => s.exited(), 8000); if (!s.exited()) s.p.kill('SIGKILL'); await sleep(300); };

try {
  // ---------- S2 no valid release: nothing is started ----------
  const dead = join(TMP, 'dead-current'); symlinkSync(join(TMP, 'releases', 'was-removed'), dead);
  const CASES = [
    ['no release (nothing at the path)', join(TMP, 'no-such-release'), 'no-release', /no release at /],
    ['a dead link', dead, 'dead-link', /is a link to a release that is not there/],
    ['SHA missing', release('nosha', { sha: null, ok: SHA }), 'bad-sha', /SHA is missing or not 40 hex/],
    ['SHA malformed', release('badsha', { sha: 'xyz' }), 'bad-sha', /SHA is missing or not 40 hex/],
    ['ROEGTEST_OK missing', release('nosmoke', { ok: null }), 'no-smoke-test', /ROEGTEST_OK is missing/],
    ['ROEGTEST_OK for another sha', release('mismatch', { ok: 'b'.repeat(40) }), 'no-smoke-test', /ROEGTEST_OK is for bbbbbbbbbbbb/],
    ['the entry file missing', release('noentry', { entry: false }), 'no-entry', /whiteboard\/server\/main\.js is missing/],
    ['its package ws missing', release('nows', { mods: ['@tldraw/sync-core'] }), 'no-packages', /whiteboard\/node_modules\/ws is missing/],
    ['its second package missing', release('nosync', { mods: ['ws'] }), 'no-packages', /whiteboard\/node_modules\/@tldraw\/sync-core is missing/],
  ];
  let firstData = null;
  for (const [name, rel, code, why] of CASES) {
    const s = start({ CMCP_WHITEBOARD_RELEASE: rel });
    firstData ??= s.data;
    await until(() => s.exited(), 15_000);
    const lines = s.log().split('\n').filter(l => /NOT INSTALLED/.test(l)), r = rec(s.data);
    check(`S2 ${name}: nothing is started - exit ${NOT_INSTALLED}, one dated line with the reason, starter.json «not-installed» / ${code}, no service files, no process`,
      s.p.exitCode === NOT_INSTALLED && lines.length === 1 && /^\[starter \d{4}-\d\d-\d\dT[^\]]+\] NOT INSTALLED: /.test(lines[0]) && why.test(lines[0])
      && r?.v === 1 && r.state === 'not-installed' && r.code === code && why.test(r.reason) && r.pid === s.p.pid && Math.abs(Date.now() - r.at) < 60_000
      && !existsSync(join(s.data, 'service.json')) && !existsSync(join(s.data, 'status.json')) && s.started().length === 0 && !/fallback to the bundled service|\] release .* sha /.test(s.log()),
      `exit ${s.p.exitCode} · ${JSON.stringify(r)} · files ${readdirSync(s.data).join(',')} · ${s.started().length} started · ${s.log().slice(0, 160)}`);
  }
  check('S2 ...the default too: no `current` under CMCP_WARROOM_BASE is «no-release», and the override is not needed for it', await (async () => {
    const s = start({ CMCP_WHITEBOARD_RELEASE: '', CMCP_WARROOM_BASE: join(TMP, 'empty-warroom') }); await until(() => s.exited(), 15_000);
    return s.p.exitCode === NOT_INSTALLED && rec(s.data)?.code === 'no-release' && rec(s.data).reason.includes(join(TMP, 'empty-warroom', 'current'));
  })());

  // ---------- S1 a valid release runs, and the service knows its sha ----------
  const good = release('good');
  const s1 = start({ CMCP_WHITEBOARD_RELEASE: good }, firstData);   // the data folder whose record says «not-installed» from S2
  const h1 = await until(async () => { const h = await healthz(s1.data); return h?.sha === SHA ? h : null; }, 15_000);
  check('S1 a valid release (SHA + ROEGTEST_OK + main.js + its two packages) runs: /healthz has its sha; the service knows it was started by the starter',
    !!h1 && h1.starter === '1' && /\[starter [^\]]*\] release .*good sha a{40}/.test(s1.log()), s1.log().slice(0, 200));
  check('S1 the starter verifies it: "/healthz answers sha"', !!(await until(() => /verified: \/healthz answers sha aaaaaaaaaaaa/.test(s1.log()), 15_000)), s1.log().slice(-200));
  check('S1 starter.json now says «release» with the sha and the folder - the older «not-installed» record is replaced',
    rec(s1.data)?.state === 'release' && rec(s1.data).sha === SHA && rec(s1.data).rel === good && rec(s1.data).code === undefined, JSON.stringify(rec(s1.data)));
  // S4 a deliberate stop (what the panel does: SIGTERM to the pid in service.json) is NOT restarted
  const pid1 = svc(s1.data).pid;
  process.kill(pid1, 'SIGTERM');
  check('S4 a deliberate stop (SIGTERM to the service pid, as the panel does) is not restarted - the starter ends too, with exit 0',
    !!(await until(() => s1.exited(), 8000)) && !alive(pid1) && /deliberate stop, not restarted/.test(s1.log()) && s1.p.exitCode === 0, s1.log().slice(-200));

  // S5 the starter dies (SIGKILL): its guard ends the service - never an orphan
  const s5 = start({ CMCP_WHITEBOARD_RELEASE: good });
  await until(() => /verified:/.test(s5.log()), 15_000);
  const pid5 = svc(s5.data)?.pid;
  s5.p.kill('SIGKILL');
  check('S5 the starter killed hard: the service ends with it (guard) - no orphan left', !!pid5 && pid5 !== s5.p.pid && !!(await until(() => !alive(pid5), 8000)), `service pid ${pid5}`);

  // S3 crashes: restarted after 2, 5 and 15 s, then GIVE-UP (3 tries in 10 minutes)
  const flag = join(TMP, 'crash-on'); writeFileSync(flag, '1');
  const crashy = release('crashy');
  const t0 = Date.now();
  const s3 = start({ CMCP_WHITEBOARD_RELEASE: crashy, STANDIN_CRASH: flag });
  const gave = await until(() => s3.exited(), 90_000);
  const L3 = s3.log(), secs = Math.round((Date.now() - t0) / 1000);
  check('S3 a crashing service is restarted 3 times (2, 5, 15 s), then GIVE-UP with exit 1 - no restart loop, and never «not installed»',
    !!gave && (L3.match(/restart \d\/3/g) || []).length === 3 && /restart 1\/3 in 2 s/.test(L3) && /restart 2\/3 in 5 s/.test(L3) && /restart 3\/3 in 15 s/.test(L3) && /GIVE-UP/.test(L3) && s3.p.exitCode === 1 && secs >= 22
    && rec(s3.data)?.state === 'release' && s3.started().length === 4, `${secs} s · ${s3.started().length} starts · ${(L3.match(/restart \d\/3 in \d+ s/g) || []).join(', ')}`);
  // S3b a crash that recovers: one restart, then it runs
  const s3b = start({ CMCP_WHITEBOARD_RELEASE: crashy, STANDIN_CRASH: flag });
  await until(() => /restart 1\/3/.test(s3b.log()), 15_000);
  rmSync(flag);
  const back = await until(async () => { const h = await healthz(s3b.data); return h?.sha === SHA && svc(s3b.data)?.pid ? h : null; }, 20_000);
  check('S3b after one crash it comes back on the same release and is verified', !!back && !s3b.exited(), s3b.log().slice(-200));
  await stopAll(s3b);
  // S6 another live service on the same data: no second one after a crash
  writeFileSync(flag, '1');
  const s6 = start({ CMCP_WHITEBOARD_RELEASE: crashy, STANDIN_CRASH: flag });
  await until(() => /restart 1\/3/.test(s6.log()), 15_000);
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  writeFileSync(join(s6.data, 'status.json'), JSON.stringify({ pid: other.pid, heartbeatAt: Date.now() + 5000 }));
  await until(() => s6.exited(), 10_000);
  check('S6 a crash while another live service runs on the same data: no second one is started', /another live service \(pid \d+\)/.test(s6.log()) && s6.exited() && s6.started().length === 1, s6.log().slice(-200));
  other.kill('SIGKILL'); rmSync(flag, { force: true });

  // ---- review of 0783350 ----
  // S7 (#1): while the starter WAITS to restart, status.json names the starter - the panel's stop (SIGTERM to that pid) ends it
  writeFileSync(flag, '1');
  const s7 = start({ CMCP_WHITEBOARD_RELEASE: crashy, STANDIN_CRASH: flag });
  await until(() => /restart 1\/3/.test(s7.log()), 15_000);
  const named = await until(() => { const s = json(join(s7.data, 'status.json')); return s?.state === 'restarting' && s.pid === s7.p.pid ? s : null; }, 3000);
  if (named) process.kill(named.pid, 'SIGTERM');
  await until(() => s7.exited(), 4000);
  await sleep(2500);
  check('S7 review #1: during the wait status.json names the starter (fresh heartbeat, "restarting"); the panel\'s SIGTERM to it ends it - nothing is started after',
    !!named && s7.exited() && s7.started().length === 1, `${s7.started().length} starts · ${s7.log().slice(-200)}`);
  rmSync(flag, { force: true });
  // S14 the release is read again before every start: one that turned invalid while the service was down is not started again
  writeFileSync(flag, '1');
  const turning = release('turning');
  const s14 = start({ CMCP_WHITEBOARD_RELEASE: turning, STANDIN_CRASH: flag });
  await until(() => /restart 1\/3/.test(s14.log()), 15_000);
  rmSync(join(turning, 'ROEGTEST_OK'));
  await until(() => s14.exited(), 15_000);
  check('S14 a release that lost its ROEGTEST_OK between two tries is not started again: «not-installed» / no-smoke-test, the starter\'s own exit code',
    s14.p.exitCode === NOT_INSTALLED && rec(s14.data)?.state === 'not-installed' && rec(s14.data).code === 'no-smoke-test' && s14.started().length === 1 && /NOT INSTALLED: .*ROEGTEST_OK is missing/.test(s14.log()),
    `exit ${s14.p.exitCode} · ${JSON.stringify(rec(s14.data))} · ${s14.started().length} starts`);
  rmSync(flag, { force: true });

  // S8 (review #2, changed by #1200): a release that dies before it is ever verified used to be replaced by the bundled
  // service. There is none: it is counted and tried again like any crash, then GIVE-UP - and nothing else is ever started
  const s8 = start({ CMCP_WHITEBOARD_RELEASE: release('dies-early'), STANDIN_MODE: 'die' });
  await until(() => s8.exited(), 90_000);
  const L8 = s8.log();
  check('S8 a release that dies before it is verified: counted («never verified»), tried again 3 times, GIVE-UP with exit 1 - no other code is started',
    s8.p.exitCode === 1 && (L8.match(/service crashed \(exit 1, never verified\) - restart \d\/3/g) || []).length === 3 && /GIVE-UP/.test(L8) && !/fallback to the bundled service|NOT INSTALLED/.test(L8)
    && (L8.match(/\] release .*dies-early sha/g) || []).length === 4 && !existsSync(join(s8.data, 'service.json')) && rec(s8.data)?.state === 'release', L8.slice(-300));
  // S9 (#3): a release that never answers is stopped (here after 4 s; live 45 s) and counted as a crash (never left hanging)
  const s9 = start({ CMCP_WHITEBOARD_RELEASE: release('hung'), STANDIN_MODE: 'hung', CMCP_WHITEBOARD_VERIFY_MS: '4000' });
  await until(() => /restart 1\/3/.test(s9.log()), 20_000);
  const hung = Number((s9.log().match(/NOT verified within 4 s \(pid (\d+)\)/) || [])[1]);
  check('S9 review #3: a hung release is stopped and counted as a crash (restart 1/3) - never left hanging, and nothing else is started in its place',
    /NOT verified within 4 s .* stopped and counted as a crash/.test(s9.log()) && /service crashed \(not verified, never verified\) - restart 1\/3 in 2 s/.test(s9.log()) && !/fallback to the bundled service/.test(s9.log()), s9.log().slice(-300));
  check('S9 delta F5: the hung process itself is gone (not just reported)', hung > 0 && !!(await until(() => !alive(hung), 5000)), `hung pid ${hung}`);
  s9.p.kill('SIGTERM'); await until(() => s9.exited(), 8000);
  check('S9 ...and the starter, told to stop while it waits, ends without starting anything more', s9.exited() && s9.p.exitCode === 0, `exit ${s9.p.exitCode} signal ${s9.p.signalCode}`);

  // ---- delta review of 7555c41 ----
  // S10 (F1): a release that has service.js runs THAT, not its main.js (which in a release cut from the old line is a starter)
  const r10 = release('with-service');
  writeFileSync(join(r10, 'whiteboard', 'server', 'main.js'), 'console.log("WRONG main.js ran"); process.exit(7);\n');
  copyFileSync(STANDIN, join(r10, 'whiteboard', 'server', 'service.js'));
  const s10 = start({ CMCP_WHITEBOARD_RELEASE: r10 });
  const h10 = await until(async () => { const h = await healthz(s10.data); return h?.sha === SHA ? h : null; }, 15_000);
  check('S10 F1: a release with service.js runs service.js - never its main.js', !!h10 && !/WRONG main\.js/.test(s10.log()) && /verified/.test(await until(() => /verified:/.test(s10.log()) && s10.log(), 15_000) || '')
    && /whiteboard\/server\/service\.js$/.test(s10.started()[0]?.argv?.[1] || ''), s10.log().slice(-200));
  await stopAll(s10);
  // S11 (F1, changed by #1200): this very file started as a service child (CMCP_WHITEBOARD_STARTER=1) used to be the bundled
  // service. There is none: it starts nothing, says so, and leaves the record of the starter that started it alone
  const d11 = mkdtempSync(join(TMP, 'data-')); writeFileSync(join(d11, 'starter.json'), JSON.stringify({ v: 1, state: 'release', sha: SHA, pid: 1, at: 1 }));
  const s11 = start({ CMCP_WHITEBOARD_STARTER: '1', CMCP_WHITEBOARD_RELEASE: good }, d11);
  await until(() => s11.exited(), 15_000);
  check('S11 F1: main.js started by a starter (CMCP_WHITEBOARD_STARTER=1) starts nothing - no second starter, no service, the other starter\'s record untouched',
    s11.p.exitCode === NOT_INSTALLED && /started by a starter, but this file is the starter/.test(s11.log()) && s11.started().length === 0 && !existsSync(join(d11, 'service.json')) && rec(d11)?.at === 1,
    `exit ${s11.p.exitCode} · ${s11.log().slice(0, 200)}`);

  // ---------- S13 the rules as functions (imported for its functions only: nothing runs) ----------
  process.env.CMCP_WHITEBOARD_STARTER_NO_RUN = '1';
  const mod = await import(pathToFileURL(STARTER).href);
  delete process.env.CMCP_WHITEBOARD_STARTER_NO_RUN;
  const envOf = (rel) => ({ CMCP_WHITEBOARD_RELEASE: rel, CMCP_WARROOM_BASE: join(TMP, 'no-warroom') });
  check('S13 node 22.5 is the oldest that runs a release: 22.5.0, 22.11.0, 23.0.0 and 24.x pass; 22.4.9, 20.18.1 and 18.x do not',
    ['22.5.0', '22.11.0', '23.0.0', '24.1.0'].every(v => mod.nodeTooOld(v) === null) && ['22.4.9', '20.18.1', '18.20.4', '21.7.3'].every(v => /is older than 22\.5/.test(mod.nodeTooOld(v) || '')),
    JSON.stringify(['22.5.0', '22.4.9', '20.18.1'].map(v => mod.nodeTooOld(v))));
  const oldNode = mod.chooseRelease(envOf(good), '20.18.1'), newNode = mod.chooseRelease(envOf(good), '22.5.0');
  check('S13 a valid release on an older node is «old-node» with that reason - and the same release on 22.5 is chosen, with its entry file',
    oldNode.code === 'old-node' && /node 20\.18\.1 is older than 22\.5/.test(oldNode.why) && oldNode.entry === undefined
    && newNode.sha === SHA && newNode.rel === good && newNode.entry === join(good, 'whiteboard', 'server', 'main.js') && newNode.code === undefined, JSON.stringify([oldNode, newNode]));
  check('S13 ...an invalid release says its own reason first (the node check comes last), and every code is one the panel knows',
    mod.chooseRelease(envOf(join(TMP, 'no-such-release')), '20.18.1').code === 'no-release'
    && CASES.every(([, rel, code]) => mod.chooseRelease(envOf(rel), '22.5.0').code === code) && mod.EXIT_NOT_INSTALLED === NOT_INSTALLED,
    JSON.stringify(CASES.map(([, rel]) => mod.chooseRelease(envOf(rel), '22.5.0').code)));
} catch (e) { check('no exception', false, e.stack); }
finally {
  for (const r of runs) {
    try { if (!r.exited()) r.p.kill('SIGKILL'); } catch { /* */ }
    for (const s of (() => { try { return r.started(); } catch { return []; } })()) { try { if (alive(s.pid)) process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ } }
  }
  await sleep(300);
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
}
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
