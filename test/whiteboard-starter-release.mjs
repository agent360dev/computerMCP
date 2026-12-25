// The whiteboard STARTER (mcp-server/remote/whiteboard-starter/main.js) against a REAL installed whiteboard release (#1200).
// The starter is this repository's; the release - the service it starts - is the whiteboard's own and is not in this tree:
//
//   TAVLE_RELEASE=<a release folder: SHA + ROEGTEST_OK + whiteboard/server/main.js + whiteboard/node_modules> \
//     node --no-warnings test/whiteboard-starter-release.mjs
//
// Taken exactly as test/remote-tavle-mcp.mjs takes it: never the live board (a release under ~/.local/share/warroom is refused,
// staging hands this test a clone), the service's own data folder and artifact store in $TMPDIR, a free port (--port 0), own pids
// only. Without TAVLE_RELEASE nothing here can be measured: «SPRUNGET OVER», exit 2 (never counted as passed). The starter's own
// rules against a stand-in service are test/whiteboard-starter.mjs; a browser is never started here.
//   R1 the real release is chosen, started and verified: /healthz says the release's SHA; starter.json says «release»
//   R2 the purge key reaches the real service over IPC once, and is in no log line (what the service does with it is its own test)
//   R3 a deliberate stop (SIGTERM to the service's pid, as the panel does) ends the starter too - no restart
//   R4 the starter killed hard takes the real service with it (the guard)
//   R5 the same real code with a ROEGTEST_OK for another sha, or without its packages: nothing is started, «not-installed»
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, symlinkSync, copyFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STARTER = process.env.STARTER || join(ROOT, 'mcp-server', 'remote', 'whiteboard-starter', 'main.js');   // a mutation run points this at a copy
const REL = process.env.TAVLE_RELEASE;
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const e = Date.now() + ms; while (Date.now() < e) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await sleep(200); } return null; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const real = (p) => { try { return realpathSync(p); } catch { return p; } };

// ---------- never the live board ----------
if (!REL || !existsSync(join(REL, 'whiteboard', 'server', 'main.js'))) { console.log('SPRUNGET OVER: TAVLE_RELEASE skal pege på en tavle-mappe med whiteboard/server/main.js og whiteboard/node_modules'); process.exit(2); }
const LIVE_CODE = real(join(homedir(), '.local', 'share', 'warroom'));
const LIVE_STATE = real(join(homedir(), '.local', 'state', 'computer-mcp', 'whiteboard'));
if (real(REL).startsWith(LIVE_CODE + '/') || real(REL) === LIVE_CODE) { console.log('AFVIST: TAVLE_RELEASE er den levende tavle - prøven kører kun mod en kopi'); process.exit(2); }
if (real(tmpdir()).startsWith(real(join(homedir(), '.local')))) { console.log('AFVIST: TMPDIR ligger under ~/.local'); process.exit(2); }
const SHA = (() => { try { return readFileSync(join(REL, 'SHA'), 'utf8').trim(); } catch { return ''; } })();
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'wb-rel-')));
const NOT_INSTALLED = 69;
console.log(`tavle ${SHA ? SHA.slice(0, 12) : '(ingen SHA)'} fra ${REL} · starter ${STARTER.replace(ROOT + '/', '')}`);

const runs = [];
function start(name, { rel = REL, key = null } = {}) {
  const dir = join(TMP, name), data = join(dir, 'data'), art = join(dir, 'artifacts'); mkdirSync(data, { recursive: true }); mkdirSync(art, { recursive: true });
  if (real(data) === LIVE_STATE) { console.log('AFVIST: prøvens tilstandsmappe er panelets'); process.exit(2); }
  writeFileSync(join(data, 'lanip'), '127.0.0.1');
  const out = [];
  const p = spawn(process.execPath, ['--no-warnings', STARTER, '--port', '0', '--lan-port', '0', ...(key ? ['--purge-key-stdin'] : [])],
    { env: { ...process.env, CMCP_WHITEBOARD_DIR: data, CMCP_WARROOM_ARTIFACTS: art, CMCP_WB_LANIP_FILE: join(data, 'lanip'), CMCP_WARROOM_BASE: join(dir, 'no-warroom'),
      CMCP_WHITEBOARD_RELEASE: rel, CMCP_WHITEBOARD_VERIFY_MS: '120000' }, stdio: [key ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', d => out.push(String(d))); p.stderr.on('data', d => out.push(String(d)));
  if (key) { p.stdin.on('error', () => {}); p.stdin.write(key + '\n'); p.stdin.end(); }
  const r = { p, data, log: () => out.join(''), exited: () => p.exitCode !== null || p.signalCode !== null };
  runs.push(r); return r;
}
const text = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const json = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
/// a pid from one of THIS run's service.json files that still runs the release's own server (never a pid the system gave to something else)
const mine = (pid) => { try { const c = execFileSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }); return c.includes(real(REL)) || c.includes(TMP); } catch { return false; } };
const svc = (r) => json(join(r.data, 'service.json'));
const healthz = (r) => new Promise((res) => {
  const port = svc(r)?.port; if (!port) return res(null);
  const q = http.get({ host: '127.0.0.1', port, path: '/healthz', timeout: 2000 }, (x) => { let b = ''; x.on('data', d => { b += d; }); x.on('end', () => { try { res(JSON.parse(b)); } catch { res(null); } }); });
  q.on('error', () => res(null)); q.on('timeout', () => { q.destroy(); res(null); });
});
// a variant of the real release that shares its code but not its validity (the whiteboard's own model test does the same)
function variant(name, { okLine = SHA, packages = true }) {
  const v = join(TMP, 'releases', name); mkdirSync(join(v, 'whiteboard'), { recursive: true });
  copyFileSync(join(REL, 'SHA'), join(v, 'SHA')); writeFileSync(join(v, 'ROEGTEST_OK'), `${okLine}\n`);
  for (const d of readdirSync(join(REL, 'whiteboard'))) { if (d === 'node_modules' && !packages) continue; symlinkSync(join(REL, 'whiteboard', d), join(v, 'whiteboard', d)); }
  return v;
}

try {
  // ---------- R1 + R2: the real release, with a key ----------
  const KEY = randomBytes(32).toString('hex');
  const r1 = start('r1', { key: KEY });
  const h1 = await until(async () => { const h = await healthz(r1); return h?.ok ? h : null; }, 150_000);
  const verified = await until(() => /verified: \/healthz answers sha /.test(r1.log()), 150_000);
  check('R1 the real release is chosen and started by the starter: its line names the folder and the SHA, and /healthz answers with that SHA',
    /^[0-9a-f]{40}$/.test(SHA) && !!h1 && h1.sha === SHA && r1.log().includes(`release ${real(REL)} sha ${SHA}`) && !r1.exited(), `${JSON.stringify(h1)} · ${r1.log().slice(0, 240)}`);
  check('R1 ...the starter verified it, the service is its child (another pid), and starter.json says «release» with the SHA',
    !!verified && svc(r1)?.pid > 1 && svc(r1).pid !== r1.p.pid && alive(svc(r1).pid) && json(join(r1.data, 'starter.json'))?.state === 'release' && json(join(r1.data, 'starter.json')).sha === SHA
    && !/NOT INSTALLED|crashed|GIVE-UP/.test(r1.log()), `${JSON.stringify(json(join(r1.data, 'starter.json')))} · ${r1.log().slice(-240)}`);
  const sent = await until(() => /purge key: sent to the service over IPC \(pid \d+\)/.test(r1.log()), 20_000);
  check('R2 the purge key went to the real service over IPC, once - and it is in no log line and in no file of the data folder that can be read as text',
    !!sent && (r1.log().match(/purge key: sent to the service over IPC/g) || []).length === 1 && !r1.log().includes(KEY)
    && text(join(r1.data, 'starter.json')) !== '' && ['starter.json', 'service.json', 'status.json'].every(f => !text(join(r1.data, f)).includes(KEY)), (r1.log().match(/purge key[^\n]*/g) || []).join(' | '));

  // ---------- R3: a deliberate stop ----------
  const pid1 = svc(r1).pid;
  process.kill(pid1, 'SIGTERM');
  const gone = await until(() => r1.exited(), 30_000);
  await sleep(3000);
  check('R3 a deliberate stop (SIGTERM to the service\'s pid, as the panel does): the starter ends with exit 0 and nothing is started again',
    !!gone && r1.p.exitCode === 0 && !alive(pid1) && /deliberate stop, not restarted/.test(r1.log()) && !(svc(r1)?.pid !== pid1 && alive(svc(r1)?.pid)), `exit ${r1.p.exitCode} · ${r1.log().slice(-200)}`);

  // ---------- R4: the starter killed hard ----------
  const r4 = start('r4');
  await until(() => /verified: \/healthz answers sha /.test(r4.log()), 150_000);
  const pid4 = svc(r4)?.pid;
  r4.p.kill('SIGKILL');
  check('R4 the starter killed hard: the real service ends with it (the guard the starter loads into it) - no orphan left', !!pid4 && pid4 !== r4.p.pid && !!(await until(() => !alive(pid4), 30_000)), `service pid ${pid4}`);

  // ---------- R5: the same code, not valid ----------
  for (const [name, opt, code, why] of [['ROEGTEST_OK for another sha', { okLine: '0'.repeat(40) }, 'no-smoke-test', /ROEGTEST_OK is for 000000000000/], ['without its packages', { packages: false }, 'no-packages', /node_modules\/.* is missing/]]) {
    const r = start(`r5-${code}`, { rel: variant(code, opt) });
    await until(() => r.exited(), 30_000);
    const rec = json(join(r.data, 'starter.json'));
    check(`R5 the real code, ${name}: nothing is started - exit ${NOT_INSTALLED}, «not-installed» / ${code}, no service files`,
      r.p.exitCode === NOT_INSTALLED && rec?.state === 'not-installed' && rec.code === code && why.test(rec.reason) && !existsSync(join(r.data, 'service.json')) && /NOT INSTALLED: /.test(r.log()),
      `exit ${r.p.exitCode} · ${JSON.stringify(rec)}`);
  }
} catch (e) { check('no exception', false, e.stack); }
finally {
  // own processes only: the starters this run started (a starter told to stop takes its service with it), and a service
  // that outlived its starter only when its command line is still the release's own server
  for (const r of runs) { try { if (!r.exited()) r.p.kill('SIGTERM'); } catch { /* */ } }
  await until(() => runs.every(r => r.exited()), 10_000);
  for (const r of runs) {
    try { if (!r.exited()) r.p.kill('SIGKILL'); } catch { /* */ }
    const s = svc(r)?.pid;
    try { if (s > 1 && s !== process.pid && alive(s) && mine(s)) process.kill(s, 'SIGTERM'); } catch { /* gone */ }
  }
  await sleep(500);
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
}
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
