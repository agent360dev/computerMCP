// From the independent review of purge-kaede (10cb413, M3): the starter's IPC key on the paths whiteboard-purge-starter.mjs does not run.
// The fallback this file used to measure is gone (#1200, 24/11): the starter has no bundled service. With no valid release it
// starts NOTHING and records why - so the checks that were about the bundled service are now about that, and every check about
// restarting a VALID release is kept:
//   F0 no valid release, with a key on stdin (one check per case: no release, a dead link, SHA missing, SHA malformed,
//      ROEGTEST_OK missing, ROEGTEST_OK for another sha, the entry file missing, each of its two packages missing): nothing is
//      started, the reason is recorded (starter.json «not-installed» + the dated line), the starter ends with its own exit code,
//      and the key is in no log line and not in the record
//   F1 a release that dies at once (before it is verified): nothing else is started in its place (it used to be the bundled
//      service), it is counted and tried again, nothing is thrown and the key is in no log line
//   F2 a valid release that crashes once after it was verified: restarted, and each service gets the key exactly once
//   F3 NODE_DEBUG=child_process,net,stream,process,worker in the panel's env: the key is still in no log line
//   F4 two starters on the same data folder (as when Restart starts a new starter while the old service lives): each
//      service gets only its own starter's key, exactly once; never the other's
// What is started is a stand-in (test/fixtures/whiteboard-standin-service.mjs). STARTER_SRC may point at a mutated starter.
// Sandbox: $TMPDIR, port 0, own pids only; CMCP_WARROOM_BASE and CMCP_WHITEBOARD_RELEASE always point into the sandbox.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync, existsSync, symlinkSync, readdirSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const W = join(dirname(fileURLToPath(import.meta.url)), '..');
const STARTER = process.env.STARTER_SRC || process.env.STARTER || join(W, 'mcp-server', 'remote', 'whiteboard-starter', 'main.js');   // a mutation run points this at a copy
const STANDIN = join(W, 'test', 'fixtures', 'whiteboard-standin-service.mjs');
const TMP = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'rv-starter-')));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const e = Date.now() + ms; while (Date.now() < e) { const v = await fn(); if (v) return v; await sleep(150); } return null; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const SHA = 'd'.repeat(40);
const NOT_INSTALLED = 69;

// a stand-in release (SHA + ROEGTEST_OK + the stand-in server as main.js + the two package folders); each part can be left out
function release(name, { sha = SHA, ok = sha, mods = ['ws', '@tldraw/sync-core'], entry = true } = {}) {
  const r = join(TMP, 'releases', name); mkdirSync(join(r, 'whiteboard', 'server'), { recursive: true });
  if (sha) writeFileSync(join(r, 'SHA'), sha + '\n');
  if (ok) writeFileSync(join(r, 'ROEGTEST_OK'), ok + '\nrv\n');
  if (entry) copyFileSync(STANDIN, join(r, 'whiteboard', 'server', 'main.js'));
  for (const m of mods) mkdirSync(join(r, 'whiteboard', 'node_modules', m), { recursive: true });
  return r;
}
const runs = [];
function start(name, { rel, key, data = null, env = {} }) {
  const dir = join(TMP, name); mkdirSync(dir, { recursive: true });
  const dd = data || join(dir, 'data'); mkdirSync(dd, { recursive: true });
  const probe = join(dir, 'probe.jsonl'); if (!existsSync(probe)) writeFileSync(probe, '');
  const out = [];
  const p = spawn(process.execPath, ['--no-warnings', STARTER, '--purge-key-stdin'], {
    env: { ...process.env, CMCP_WHITEBOARD_DIR: dd, CMCP_WARROOM_BASE: join(dir, 'no-warroom'), CMCP_WHITEBOARD_RELEASE: rel, STANDIN_PROBE: probe, STANDIN_LISTEN_MS: '400',
      CMCP_WHITEBOARD_VERIFY_MS: '8000', ...env },
    stdio: ['pipe', 'pipe', 'pipe'] });
  p.stdout.on('data', d => out.push(String(d))); p.stderr.on('data', d => out.push(String(d))); p.stdin.on('error', () => {});
  p.stdin.write(key + '\n'); p.stdin.end();
  const r = { name, p, data: dd, log: () => out.join(''), exited: () => p.exitCode !== null || p.signalCode !== null,
    ev: () => readFileSync(probe, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) };
  runs.push(r); return r;
}
const starts = (r) => r.ev().filter(e => e.ev === 'start');
const msgs = (r, pid) => r.ev().filter(e => e.ev === 'msg' && (pid === undefined || e.pid === pid));
const rec = (r) => { try { return JSON.parse(readFileSync(join(r.data, 'starter.json'), 'utf8')); } catch { return null; } };
const filesIn = (d) => readdirSync(d, { withFileTypes: true }).flatMap(f => f.isDirectory() ? filesIn(join(d, f.name)) : [join(d, f.name)]);

try {
  // ---- F0: no valid release -> nothing is started, the reason is recorded, and the key goes nowhere ----
  const dead = join(TMP, 'dead-current'); symlinkSync(join(TMP, 'releases', 'was-removed'), dead);
  const CASES = [
    ['no release', join(TMP, 'no-such-release'), 'no-release', /no release at /],
    ['a dead link', dead, 'dead-link', /is a link to a release that is not there/],
    ['SHA missing', release('nosha', { sha: null, ok: SHA }), 'bad-sha', /SHA is missing or not 40 hex/],
    ['SHA malformed', release('badsha', { sha: 'D'.repeat(40) }), 'bad-sha', /SHA is missing or not 40 hex/],
    ['ROEGTEST_OK missing', release('nosmoke', { ok: null }), 'no-smoke-test', /ROEGTEST_OK is missing/],
    ['ROEGTEST_OK for another sha', release('mismatch', { ok: 'e'.repeat(40) }), 'no-smoke-test', /ROEGTEST_OK is for eeeeeeeeeeee/],
    ['the entry file missing', release('noentry', { entry: false }), 'no-entry', /whiteboard\/server\/main\.js is missing/],
    ['its package ws missing', release('nows', { mods: ['@tldraw/sync-core'] }), 'no-packages', /node_modules\/ws is missing/],
    ['its second package missing', release('nosync', { mods: ['ws'] }), 'no-packages', /node_modules\/@tldraw\/sync-core is missing/],
  ];
  let n = 0;
  for (const [name, rel, code, why] of CASES) {
    const K = randomBytes(32).toString('hex');
    const f = start(`f0-${n++}`, { rel, key: K });
    await until(() => f.exited(), 15_000);
    await sleep(300);   // room for a (wrong) late start to show up in the probe
    const r = rec(f), lines = f.log().split('\n').filter(l => /NOT INSTALLED/.test(l));
    check(`F0 ${name}: nothing is started, the reason is recorded (starter.json «not-installed» / ${code} + one dated line), exit ${NOT_INSTALLED}`,
      f.p.exitCode === NOT_INSTALLED && starts(f).length === 0 && msgs(f).length === 0 && r?.state === 'not-installed' && r.code === code && why.test(r.reason)
      && lines.length === 1 && why.test(lines[0]) && !existsSync(join(f.data, 'service.json')) && !/fallback to the bundled service/.test(f.log()),
      `exit ${f.p.exitCode} · ${starts(f).length} starts · ${JSON.stringify(r)} · ${f.log().slice(0, 200)}`);
    check(`F0 ${name}: the key is in no log line and in no file the starter wrote (starter.json)`,
      !f.log().includes(K) && filesIn(f.data).length >= 1 && filesIn(f.data).every(x => !readFileSync(x, 'utf8').includes(K)), filesIn(f.data).map(x => x.slice(f.data.length + 1)).join(', '));
  }

  // ---- F1: the release dies at once -> nothing is started in its place; counted, tried again; the key in no log line ----
  const K1 = randomBytes(32).toString('hex');
  const f1 = start('f1', { rel: release('f1'), key: K1, env: { STANDIN_MODE: 'die' } });
  await until(() => /restart 2\/3/.test(f1.log()), 30_000);
  check('F1 a release that dies before it is verified: counted and tried again - nothing else is started in its place (no bundled service, no «not installed»)',
    /service crashed \(exit 1, never verified\) - restart 1\/3 in 2 s/.test(f1.log()) && /restart 2\/3 in 5 s/.test(f1.log()) && !/fallback to the bundled service|NOT INSTALLED/.test(f1.log())
    && !existsSync(join(f1.data, 'service.json')) && rec(f1)?.state === 'release' && !f1.exited(), f1.log().match(/\[starter[^\n]*/g)?.join(' | ').slice(0, 380));
  check('F1 the key is in no log line (and the send to the dying release, if any, was logged without it); nothing was thrown', !f1.log().includes(K1) && !/Error|at .*\(node:/.test(f1.log()), (f1.log().match(/purge key[^\n]*/g) || []).join(' | '));
  f1.p.kill('SIGTERM'); await until(() => f1.exited(), 8000);
  check('F1 ...and told to stop while it waits, the starter ends (exit 0) without another try', f1.exited() && f1.p.exitCode === 0 && !existsSync(join(f1.data, 'service.json')), `exit ${f1.p.exitCode} signal ${f1.p.signalCode}`);

  // ---- F2: a valid release crashes once after it is verified -> restarted, key again exactly once ----
  const K2 = randomBytes(32).toString('hex');
  const co = join(TMP, 'f2-crash-once'); writeFileSync(co, '1');
  const f2 = start('f2', { rel: release('f2'), key: K2, env: { STANDIN_CRASH_ONCE: co } });
  const two = await until(() => { const s = starts(f2); return s.length >= 2 && msgs(f2, s[1].pid).length >= 1 ? s : null; }, 40_000);
  await sleep(1500);
  const s2 = starts(f2);
  check('F2 a valid release, verified, crashed once: restarted on the same release', !!two && s2.length === 2 && /restart 1\/3/.test(f2.log()) && (f2.log().match(/\] release .*f2 sha d{40}/g) || []).length === 2,
    `${s2.length} starts · ${(f2.log().match(/\[starter[^\n]*/g) || []).join(' | ').slice(0, 300)}`);
  check('F2 each service got the key exactly once, as { purgeKey }', s2.length === 2 && s2.every(s => msgs(f2, s.pid).length === 1 && JSON.stringify(msgs(f2, s.pid)[0].msg) === JSON.stringify({ purgeKey: K2 })), JSON.stringify(s2.map(s => msgs(f2, s.pid).length)));
  check('F2 the key is in no log line; the flag is in neither service\'s argv', !f2.log().includes(K2) && s2.every(s => !s.argv.includes('--purge-key-stdin')), JSON.stringify(s2.map(s => s.argv.slice(2))));

  // ---- F3: NODE_DEBUG on everything that touches the channel ----
  const K3 = randomBytes(32).toString('hex');
  const f3 = start('f3', { rel: release('f3'), key: K3, env: { NODE_DEBUG: 'child_process,net,stream,process,worker,timer,fs,http' } });
  await until(() => msgs(f3).length >= 1, 20_000); await sleep(1000);
  check('F3 NODE_DEBUG=child_process,net,stream,...: the key arrives once and is in none of the (much longer) output', msgs(f3).length === 1 && f3.log().length > 2000 && !f3.log().includes(K3), `${msgs(f3).length} msgs · ${f3.log().length} bytes of output`);

  // ---- F4: two starters, one data folder ----
  const KA = randomBytes(32).toString('hex'), KB = randomBytes(32).toString('hex');
  const shared = join(TMP, 'f4-data'); mkdirSync(shared, { recursive: true });
  const fa = start('f4a', { rel: release('f4a'), key: KA, data: shared, env: { STANDIN_WHO: 'A' } });
  await until(() => msgs(fa).length >= 1, 20_000);
  const fb = start('f4b', { rel: release('f4b'), key: KB, data: shared, env: { STANDIN_WHO: 'B' } });
  await until(() => msgs(fb).length >= 1, 20_000); await sleep(1500);
  const all = [...fa.ev(), ...fb.ev()].filter(e => e.ev === 'msg');
  check('F4 each service got exactly one message, and only its own starter\'s key', all.filter(m => m.who === 'A').length === 1 && all.filter(m => m.who === 'B').length === 1
    && all.find(m => m.who === 'A').msg.purgeKey === KA && all.find(m => m.who === 'B').msg.purgeKey === KB, JSON.stringify(all.map(m => [m.who, m.msg?.purgeKey?.slice(0, 4)])));
} catch (e) { check('no exception', false, e.stack); }
finally {
  for (const r of runs) { try { if (!r.exited()) r.p.kill('SIGKILL'); } catch { /* */ } for (const s of (() => { try { return starts(r); } catch { return []; } })()) { try { if (alive(s.pid)) process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ } } }
  await sleep(300);
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
}
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
