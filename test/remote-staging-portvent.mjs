// Regression: staging must drain a test's process group AND its ports before starting the next test.
// Fake tests only; real runner, dynamic ports (the production ports are 47396/47397).
// CMCP_STAGING_RUNNER can name a mutant copy. No live state, dependencies or complete staging run.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUNNER = process.env.CMCP_STAGING_RUNNER || join(ROOT, 'mcp-server', 'remote', 'staging-run.mjs');
const source = readFileSync(RUNNER, 'utf8');
const BASE = mkdtempSync(join(process.env.TMPDIR || '/tmp', 'staging-portvent-'));
const runners = new Set(), groupFiles = [], servers = new Set();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
// 4/12: every wait here returns as soon as its barrier holds, so 60 s (was 10) only ever makes a slow machine green.
//    (The red of 87b58fb's staging was not this: the runner's copy died on its import of tos-vaern.js - fixed in staging-run.mjs.)
//    24/12: a red names its barrier, the time waited and the state it stood in; the limits are the same.
async function until(fn, ms = 60_000, what = 'its barrier', state = () => '') {
  const t = Date.now(), end = t + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(20); }
  throw new Error(`fixture did not reach ${what} within ${ms} ms (waited ${Date.now() - t} ms) ${state()}`);
}
const stateOf = f => `[leader left: ${existsSync(f.left)}; group recorded: ${existsSync(f.pgid)}; child ready: ${existsSync(f.ready)}; ` +
  `next test started: ${existsSync(f.started)}; runner exit ${f.c.exitCode} ${f.c.signalCode ?? ''}]`;
function groups() { return groupFiles.filter(existsSync).map(f => Number(readFileSync(f, 'utf8'))); }
function signal(pid, sig) { try { process.kill(pid, sig); } catch (e) { if (e.code !== 'ESRCH') throw e; } }
async function cleanup() {
  for (const c of runners) if (c.exitCode == null && c.signalCode == null) signal(-c.pid, 'SIGTERM');
  // These are only the fake tests' recorded groups, including children left by a mutant runner.
  for (const pgid of groups()) signal(-pgid, 'SIGKILL');
  for (const s of servers) s.close();
  await until(() => groups().every(pgid => !alive(-pgid)) && [...runners].every(c => c.exitCode != null || c.signalCode != null), 60_000,
    'cleanup', () => `[groups alive: ${groups().filter(pgid => alive(-pgid)).length}; runners alive: ${[...runners].filter(c => c.exitCode == null && c.signalCode == null).length}]`);
  rmSync(BASE, { recursive: true, force: true });
}
let ending = false;
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, async () => {
  if (ending) return;
  ending = true;
  try { await cleanup(); } catch (e) { console.error('DUMP cleanup: ' + e.message); }
  process.exit(code);
});
let checks = 0, failures = 0;
function check(label, ok, detail = '') {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? 'OK  ' : 'DUMP'} ${label}${detail ? ' - ' + detail : ''}`);
}
const json = path => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };

function fixture(name, { ports = [], holdMs = 1000, term = 'ignore', child = true, inherited = false, short = false } = {}) {
  const base = join(BASE, name), copy = join(base, 'copy'), tests = join(copy, 'test');
  mkdirSync(tests, { recursive: true });
  const pgid = join(base, 'pgid'), ready = join(base, 'ready.json'), left = join(base, 'left'), started = join(base, 'next');
  groupFiles.push(pgid);
  const marker = ports.length ? '// test ports 47396/47397\n' : '';
  writeFileSync(join(copy, 'holder.mjs'), `
    import { createServer } from 'node:net';
    import { writeFileSync } from 'node:fs';
    let server;
    const finish = () => server ? server.close(() => process.exit(0)) : process.exit(0);
    process.on('SIGTERM', ${term === 'ignore' ? '() => {}' : 'finish'});
    process.on('SIGHUP', finish);
    const ready = () => {
      writeFileSync(${JSON.stringify(ready)}, JSON.stringify({ pid: process.pid, port: server?.address().port }));
      setTimeout(finish, ${holdMs});
    };
    ${ports.length ? `server = createServer(); server.on('error', e => { writeFileSync(${JSON.stringify(ready)}, JSON.stringify({ error: e.code })); process.exit(1); }); server.listen(${ports[0]}, '127.0.0.1', ready);` : 'ready();'}
  `);
  writeFileSync(join(tests, 'remote-a-parent.mjs'), marker + `
    import { spawn } from 'node:child_process';
    import { writeFileSync, existsSync, readFileSync } from 'node:fs';
    writeFileSync(${JSON.stringify(pgid)}, String(process.pid));
    ${child ? `
      const c = spawn(process.execPath, ['holder.mjs'], { stdio: ${JSON.stringify(inherited ? ['ignore', 'inherit', 'inherit'] : 'ignore')} });
      c.unref();
      const deadline = Date.now() + 10000;
      while (!existsSync(${JSON.stringify(ready)})) {
        if (Date.now() > deadline) throw new Error('child did not become ready');
        await new Promise(r => setTimeout(r, 10));
      }
      const r = JSON.parse(readFileSync(${JSON.stringify(ready)}, 'utf8'));
      if (r.error) throw new Error(r.error);
    ` : ''}
    writeFileSync(${JSON.stringify(left)}, 'parent exited');
    console.log('OK parent finished'); process.exit(0);
  `);
  writeFileSync(join(tests, 'remote-b-next.mjs'), marker + `
    import { createServer } from 'node:net';
    import { readFileSync, writeFileSync } from 'node:fs';
    writeFileSync(${JSON.stringify(started)}, 'started');
    const finish = () => {
      const pgid = Number(readFileSync(${JSON.stringify(pgid)}, 'utf8'));
      try { process.kill(-pgid, 0); console.error('DUMP cleanup: previous process group still alive'); process.exit(1); }
      catch (e) { if (e.code !== 'ESRCH') throw e; }
      console.log('OK next test: previous group gone, same port reusable');
    };
    ${ports.length ? `
      const server = createServer();
      server.on('error', e => { console.error('DUMP next test: ' + e.code + ' on previous port'); process.exit(1); });
      server.listen(${ports[0]}, '127.0.0.1', () => server.close(finish));
    ` : 'finish();'}
  `);
  // Only substitute the ports, so simultaneous runs do not claim the shared production ports.
  // Short deadlines exercise escalation without spending 35 s per fixture; normal cases use production deadlines.
  let runner = source.replace('export const TEST_PORTS = [47396, 47397];', `export const TEST_PORTS = ${JSON.stringify(ports)};`);
  if (short) runner = runner.replace('const CLEANUP_WAIT_MS = 30_000;', 'const CLEANUP_WAIT_MS = 200;')
    .replace('const TERM_WAIT_MS = 5_000;', 'const TERM_WAIT_MS = 150;');
  const script = join(base, 'runner.mjs'); writeFileSync(script, runner);
  const out = join(base, 'out.json'), logs = join(base, 'logs');
  const c = spawn(process.execPath, ['--no-warnings', script, 'suite', copy, join(base, 'state'), logs, out], {
    detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, STAGING_PARALLEL: '1', STAGING_TEST_TIMEOUT_MIN: '1' },
  });
  runners.add(c);
  let output = '';
  c.stdout.on('data', d => { output += d; }); c.stderr.on('data', d => { output += d; });
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal(-c.pid, 'SIGKILL'); reject(new Error(name + ': runner timeout')); }, 45_000);
    c.once('error', e => { clearTimeout(timer); reject(e); });
    c.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, output, receipt: json(out), first: json(out)?.results?.[0], next: json(out)?.results?.[1] });
    });
  });
  return { c, done, pgid, ready, left, started };
}
const detail = r => `exit ${r.code}; ${r.output.trim().split('\n').filter(l => /DUMP|failed|passed/.test(l)).join(' | ')}`;

async function listen() {
  const s = createServer(); servers.add(s);
  await new Promise((resolve, reject) => { s.once('error', reject); s.listen(0, '127.0.0.1', resolve); });
  return s;
}
const close = s => new Promise(resolve => s.close(resolve));

try {
  for (const inherited of [false, true]) {
    const r = await fixture(inherited ? 'inherited-pipes' : 'group', { inherited }).done;
    check(`P${inherited ? 2 : 1} next test waits for orphan (~1 s), ${inherited ? 'inherited' : 'closed'} pipes`,
      r.code === 0 && r.receipt?.passed === 2 && r.first?.cleanup?.groupGone && r.next?.outcome === 'passed', detail(r));
  }
  for (const term of ['finish', 'ignore']) {
    const r = await fixture('forced-' + term, { holdMs: 40_000, term, short: true }).done;
    const messages = r.first?.cleanup?.messages?.join(' ') || '';
    check(`P${term === 'finish' ? 3 : 4} deadline forces ${term === 'finish' ? 'SIGTERM' : 'SIGTERM then SIGKILL'}: RED in output and receipt; next group safe`,
      r.code === 1 && r.first?.code === 0 && r.first?.outcome === 'failed' && r.first?.cleanup?.forced && r.first?.cleanup?.ready &&
      /SIGTERM/.test(messages) && (term === 'finish' ? !/SIGKILL/.test(messages) : /SIGKILL/.test(messages)) &&
      /DUMP cleanup:.*SIGTERM/.test(r.output) && r.next?.outcome === 'passed', detail(r));
  }
  for (const sig of ['SIGTERM', 'SIGHUP']) {
    const f = fixture('interrupt-' + sig, { holdMs: 40_000, term: 'finish' });
    await until(() => existsSync(f.left) && !alive(Number(readFileSync(f.pgid, 'utf8'))), 60_000, `P5 ${sig}: the test's leader gone`, () => stateOf(f));
    f.c.kill(sig);
    const r = await f.done;
    check(`P5 ${sig} during drain cleans the orphan's group and starts no next test`,
      r.code === 130 && !alive(-Number(readFileSync(f.pgid, 'utf8'))) && !existsSync(f.started), detail(r));
  }

  let sockets = [];
  try { sockets = [await listen(), await listen()]; }
  catch (e) {
    if (!['EPERM', 'EACCES'].includes(e.code)) throw e;
    console.log(`SPRUNGET OVER: 4 port-tjek (localhost listen: ${e.code}; procesgruppe-tjek er kørt, portventetid er UMÅLT)`);
    const f = fixture('sandbox-denied', { ports: [0, 0], child: false, short: true });
    const r = await f.done;
    check('P6 sandbox refusal is RED with its exact reason; never reported as a free port',
      r.code === 1 && r.first?.outcome === 'failed' && !r.first?.cleanup?.ready &&
      r.first?.cleanup?.busyPorts?.every(p => p.error === e.code) &&
      r.output.includes(`0 ${e.code}`) && !existsSync(f.started), detail(r));
  }
  if (sockets.length === 2) {
    const ports = sockets.map(s => s.address().port);
    await Promise.all(sockets.map(close));
    const samePort = await fixture('same-port', { ports }).done;
    check('S1 orphan holds port ~1 s; next fake test opens that SAME port (no EADDRINUSE)',
      samePort.code === 0 && samePort.receipt?.passed === 2 && samePort.next?.outcome === 'passed', detail(samePort));

    // The previous group is already gone. Either port can still be held by an unrelated listener.
    for (const index of [0, 1]) {
      const holder = await listen(), other = await listen();
      const pair = index === 0 ? [holder.address().port, other.address().port] : [other.address().port, holder.address().port];
      await close(other);
      const f = fixture('foreign-' + index, { ports: pair, child: false });
      await until(() => existsSync(f.left), 60_000, `S2 port ${index + 1}: the test's leader gone`, () => stateOf(f));
      await sleep(1000);
      const waited = !existsSync(f.started) && holder.listening;
      await close(holder);
      const r = await f.done;
      check(`S2 port ${index + 1}: group gone, next test still waits for foreign listener; holder untouched`,
        waited && r.code === 0 && r.receipt?.passed === 2, detail(r));
    }
    const holder = await listen(), other = await listen();
    const pair = [holder.address().port, other.address().port]; await close(other);
    const f = fixture('busy-deadline', { ports: pair, child: false, short: true });
    const r = await f.done;
    check('S3 occupied port at deadline: RED, reason in receipt, no next test, foreign listener untouched',
      r.code === 1 && r.first?.outcome === 'failed' && !r.first?.cleanup?.ready &&
      r.first?.cleanup?.busyPorts?.some(p => p.port === pair[0] && p.error === 'EADDRINUSE') &&
      /DUMP cleanup: test ports not free:.*EADDRINUSE/.test(r.output) &&
      r.receipt?.notRun?.includes('remote-b-next.mjs') && !existsSync(f.started) && holder.listening, detail(r));
    await close(holder);
  }
} catch (e) { check('harness', false, e.stack); }
finally {
  ending = true;
  try { await cleanup(); } catch (e) { check('cleanup', false, e.message); }
}
console.log(`${failures ? 'DUMPET' : 'ALT BESTAAET'}: STAGING-PORTVENT ${checks - failures}/${checks} OK, ${failures} fejl`);
process.exit(failures ? 1 : 0);
