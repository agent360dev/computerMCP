#!/usr/bin/env node
// Three leftovers of the 21/12 server review, each with a check that is red without its fix:
//   L7   A call whose answer is an error (isError) is not counted as a successful call: audit.record() takes a transient `taellesIkke`
//        marker (never written to the log) and index.js sets it when the result is an error. A computer_record "stopped" line, which
//        is written in a close callback outside any call, never counts either.
//   #23  bumpUsage() is a read-modify-write on a counter file that several processes write (every stdio server, the Remote gateway):
//        it runs under its own lock file, so parallel processes do not lose counts.
//   L8   The recent rows of status.json carry the client's id (`clientId`) when the call line has one, so the panel can tell two
//        clients with the same name apart (the panel already reads the field).
// Plus the lock hardening of 22/12-2026 (SENERE 66, 67 and fund/7-REVIEW-SP1 «Senere:»):
//   (a) an audit lock left by a dead process is broken at once   (b) the counter lock of a living process never blocks the event loop
//   (c) a temp file left by a dead process is removed            (d) a lock that cannot be read is broken
//   (e) processes that break one stale lock at once lose nothing (f) an isError answer is not counted, through the real server
//   (g) nothing is written outside TMPDIR                (h) a count waiting at exit survives the lock holder's write
// Everything runs in a private temp folder under TMPDIR (removed at exit). Run: node test/audit-taeller.mjs
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync, existsSync, symlinkSync, chmodSync, lstatSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import './egen-tilstand.mjs';
import { lavFalskHjaelper, lavFalskSpoerger } from './falsk-hjaelper.mjs';

const sh = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = process.env.CMCP_TEST_SERVER_DIR || join(ROOT, 'mcp-server');   // a mutant copy can be pointed to with this
let BASE;
try { BASE = realpathSync(mkdtempSync(join(tmpdir(), 'audit-taeller-'))); }
catch (e) { console.error(`OPSAETNING: kan ikke oprette tmp-mappe: ${e.message}`); process.exit(2); }
process.on('exit', () => { try { rmSync(BASE, { recursive: true, force: true }); } catch { /* the system clears it */ } });
const STATE = join(BASE, 'state'), REMOTE = join(BASE, 'remote'), HOME = join(BASE, 'home');
for (const d of [STATE, REMOTE, HOME]) mkdirSync(d, { recursive: true });

const fails = [];
const check = (label, cond, detail = '') => {
  const ok = !!cond;
  console.log(`${ok ? 'OK  ' : 'RØD: '}${label}${detail !== '' && detail != null ? ' - ' + String(detail).slice(0, 240) : ''}`);
  if (!ok) fails.push(label);
  return ok;
};
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const lines = (p) => { try { return readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const AUDIT_URL = pathToFileURL(join(SERVER, 'audit.js')).href;
const env = (state, extra = {}) => ({ PATH: process.env.PATH, HOME, CMCP_STATE_DIR: state, ...extra });
const runAudit = (state, code) => execFileSync(process.execPath, ['--input-type=module', '-e', `const A = await import(${JSON.stringify(AUDIT_URL)});\n${code}`],
  { env: env(state), encoding: 'utf8', timeout: 60_000 });

// ---------- L7: an error answer is not a successful call ----------
{
  const st = join(STATE, 'l7'); mkdirSync(st, { recursive: true });
  runAudit(st, `
await A.iKald(async () => { A.record({ tool: 'computer_apps', decision: 'allowed' }); A.record({ tool: 'computer_apps', outcome: 'ok' }); });
await A.iKald(async () => { A.record({ tool: 'computer_find', decision: 'allowed' }); A.record({ tool: 'computer_find', outcome: 'ok', taellesIkke: true }); });
A.record({ tool: 'computer_record', recording: 'stopped', outcome: 'ok' });   // a close callback: no call id
`);
  const u = readJson(join(st, 'usage-local.json'));
  check('L7 one good call and one error answer count 1 (not 2), and a recording stop outside a call counts nothing', u?.okCalls === 1, `okCalls ${u?.okCalls}`);
  const rows = lines(join(st, 'audit.jsonl'));
  check('L7 the marker is transient: no audit line carries it', rows.length >= 4 && rows.every(r => !('taellesIkke' in r)), JSON.stringify(rows.map(r => Object.keys(r).filter(k => /taelles/i.test(k)))));
  check('L7 the error answer still has its own ok line in the audit log (the log is unchanged)', rows.some(r => r.tool === 'computer_find' && r.outcome === 'ok'), '');
  const chain = JSON.parse(runAudit(st, 'console.log(JSON.stringify(A.kaedenHolder()))').trim().split('\n').pop());
  check('L7 the audit chain still holds', chain?.ok === true, JSON.stringify(chain));
}

// ---------- (f) L7 through the real server: a call whose answer is isError is not counted ----------
{
  const st = join(STATE, 'f'); mkdirSync(st, { recursive: true });
  const hj = lavFalskHjaelper('audit-taeller');
  hj.saetSvar({ apps: { apps: [{ name: 'Notes', bundleId: 'com.apple.Notes', pid: 3303, active: false }] } });
  const srv = spawn(process.execPath, [join(SERVER, 'index.js')], {
    env: env(st, { CMCP_MODE: 'allow', CMCP_HELPER: hj.sti, CMCP_OSASCRIPT: lavFalskSpoerger('udloeb', 'cmcp-audit-sp').sti, CMCP_STATUS_IKON: '0', TMPDIR: tmpdir() }), stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = ''; const svar = new Map();
  srv.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); if (m.id != null) svar.set(m.id, m); } catch { /* not a message */ } } });
  const send = (o) => srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  const vent = async (id) => { for (let i = 0; i < 1200 && !svar.has(id); i++) await new Promise(r => setTimeout(r, 100)); return svar.get(id)?.result; };
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'taeller', version: '1' } } });
  await vent(1);
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/call', params: { name: 'computer_audit', arguments: {} } });   // needs no helper, so load cannot fail it
  const good = await vent(2);
  send({ id: 3, method: 'tools/call', params: { name: 'computer_ask_user', arguments: { message: 'type the code' } } });   // no app: runs, answers isError
  const bad = await vent(3);
  srv.kill();
  const rows = lines(join(st, 'audit.jsonl'));
  check('(f) the two calls answer as expected (one good, one isError from the tool itself)', good && !good.isError && bad?.isError === true, JSON.stringify([good?.isError, bad?.content?.[0]?.text?.slice(0, 80)]));
  check('(f) the isError call has its ok line in the log', rows.some(r => r.tool === 'computer_ask_user' && r.outcome === 'ok'), '');
  check('(f) only the good call is counted', readJson(join(st, 'usage-local.json'))?.okCalls === 1, `okCalls ${readJson(join(st, 'usage-local.json'))?.okCalls}`);
}

// ---------- #23: parallel processes do not lose counts ----------
{
  const st = join(BASE, 'p23'); mkdirSync(st, { recursive: true });
  const path = join(st, 'tæller.json');
  const PROCS = 8, EACH = 60;
  const code = `import { bumpUsage } from ${JSON.stringify(AUDIT_URL)}; for (let i = 0; i < ${EACH}; i++) bumpUsage(${JSON.stringify(path)});`;
  await Promise.all(Array.from({ length: PROCS }, () => sh(process.execPath, ['--input-type=module', '-e', code], { env: env(st), timeout: 120_000 })
    .catch((e) => console.log(`a counting process did not finish: ${e.signal ?? e.code}`))));
  const u = readJson(path);
  check(`#23 ${PROCS} processes x ${EACH} bumps give exactly ${PROCS * EACH}`, u?.okCalls === PROCS * EACH, `okCalls ${u?.okCalls}`);
  check('#23 no lock file is left behind', !existsSync(`${path}.lock`), '');
  // a stale lock (a process that died while holding it) does not stop the counter
  const stale = join(st, 'gammel.json');
  writeFileSync(`${stale}.lock`, '999999');
  const r = runAudit(st, `console.log(JSON.stringify(A.bumpUsage(${JSON.stringify(stale)})?.okCalls))`).trim().split('\n').pop();
  check('#23 a leftover lock from a dead process does not stop the count (written by the call itself: the dead owner is recognised)', r === '1', `okCalls ${r}`);
}

// ---------- (a)-(e), (g): the locks ----------
const DEAD = 999999;   // above the highest pid macOS hands out
// A child that does not finish answers {}: the check that asked then turns red by name, instead of the whole file stopping.
const runAsync = async (state, code, timeout = 60_000) => sh(process.execPath,
  ['--input-type=module', '-e', `const A = await import(${JSON.stringify(AUDIT_URL)});\n${code}`], { env: env(state), timeout })
  .then((r) => r.stdout.trim().split('\n').pop(), (e) => { console.log(`a child did not finish: ${e.signal ?? e.code}`); return '{}'; });
const fresh = (name) => { const d = join(BASE, name); mkdirSync(d, { recursive: true }); return d; };
const there = (p) => { try { lstatSync(p); return true; } catch { return false; } };
// Counts the synchronous sleeps of audit.js. Wall-clock limits alone are not usable here: at load 400 a child that sleeps
// nowhere was measured at over a second.
const COUNT_WAITS = 'let waits = 0; const rigtigVent = Atomics.wait; Atomics.wait = (...a) => { waits++; return rigtigVent(...a); };';

{ // (a)
  const st = fresh('a');
  writeFileSync(join(st, 'audit.jsonl.lock'), String(DEAD));
  const r = JSON.parse(await runAsync(st, `${COUNT_WAITS} const t = Date.now(); A.record({ tool: 'x', outcome: 'ok' }); console.log(JSON.stringify({ waits, ms: Date.now() - t }));`));
  check('(a) record() with the audit lock of a dead process is done at once (not one sleep)', r.waits === 0 && r.ms < 2500, `${r.waits} sleeps, ${r.ms} ms`);
  check('(a) and the line is written under the lock (l:1)', lines(join(st, 'audit.jsonl'))[0]?.l === 1, '');
}

{ // (b) the lock is made inside the child, right before the call, so a slow start cannot age it past the 2 s rule
  const st = fresh('b');
  const holder = spawn('sleep', ['120']);
  const usage = join(st, 'usage-local.json'), lock = `${usage}.lock`;
  const r = JSON.parse(await runAsync(st, `
${COUNT_WAITS}
const { writeFileSync, unlinkSync, existsSync } = await import('node:fs');
let last = Date.now(), gap = 0;
const tick = setInterval(() => { const n = Date.now(); gap = Math.max(gap, n - last); last = n; }, 10);
await new Promise(r => setTimeout(r, 50));
writeFileSync(${JSON.stringify(lock)}, '${holder.pid}');
await A.iKald(async () => A.record({ tool: 'x', outcome: 'ok' }));
const early = existsSync(${JSON.stringify(usage)});
await new Promise(r => setTimeout(r, 100));
try { unlinkSync(${JSON.stringify(lock)}); } catch { /* already gone */ }
await new Promise(r => setTimeout(r, 500));
clearInterval(tick);
console.log(JSON.stringify({ waits, early, gap }));`));
  holder.kill();
  check('(b) a counter lock held by a living process never blocks: the call returns before the count is written, without a sleep',
    r.waits === 0 && !r.early && r.gap < 2500, `${r.waits} sleeps, written before return ${r.early}, longest event-loop gap ${r.gap} ms`);
  check('(b) and the call is counted once the lock is free', readJson(usage)?.okCalls === 1, `okCalls ${readJson(usage)?.okCalls}`);
}

{ // (c)
  const st = fresh('c');
  const dead = join(st, `usage-local.json.tmp-${DEAD}`), alive = join(st, `usage-local.json.tmp-${process.pid}`), other = join(st, `status.json.tmp-${DEAD}`);
  for (const f of [dead, alive, other]) writeFileSync(f, '{}');
  await runAsync(st, `A.bumpUsage(A.USAGE_PATH); console.log('ok');`);
  check('(c) the temp file of a dead process is gone after the next write', !there(dead), '');
  check('(c) the temp file of a living process stays, and so does a file that is not the counter\'s', there(alive) && there(other), '');
}

// (d) a lock that cannot be read: no permission, a link to nothing, an empty folder
for (const [kind, make] of [['mode 000', (p) => { writeFileSync(p, String(DEAD)); chmodSync(p, 0o000); }],
  ['dangling link', (p) => symlinkSync(join(BASE, 'does-not-exist'), p)], ['empty folder', (p) => mkdirSync(p)]]) {
  const st = fresh(`d-${kind.replace(/ /g, '-')}`);
  const locks = [join(st, 'audit.jsonl.lock'), join(st, 'usage-local.json.lock')];
  locks.forEach(make);
  const t = Date.now();
  await runAsync(st, `await A.iKald(async () => A.record({ tool: 'x', outcome: 'ok' })); console.log('ok');`);
  const ms = Date.now() - t;
  // l:1 is the proof that the audit lock was broken inside its 3 s wait: a line written after the wait has no mark.
  check(`(d) ${kind}: both locks are broken, the line is written under the lock and counted`,
    locks.every(p => !there(p)) && lines(join(st, 'audit.jsonl'))[0]?.l === 1 && readJson(join(st, 'usage-local.json'))?.okCalls === 1,
    `${ms} ms, locks left ${locks.filter(there).length}, l ${lines(join(st, 'audit.jsonl'))[0]?.l}, okCalls ${readJson(join(st, 'usage-local.json'))?.okCalls}`);
}

{ // (e) a stale lock is only broken under the guard lock: while another living process holds the guard, nobody else removes it
  const st = fresh('e-guard');
  const holder = spawn('sleep', ['120']);
  const path = join(st, 'c.json'), lock = `${path}.lock`;
  const r = JSON.parse(await runAsync(st, `
const { writeFileSync, unlinkSync, existsSync } = await import('node:fs');
writeFileSync(${JSON.stringify(lock)}, '${DEAD}');
writeFileSync(${JSON.stringify(`${lock}.bryd`)}, '${holder.pid}');
const early = A.bumpUsage(${JSON.stringify(path)});
const stays = existsSync(${JSON.stringify(lock)});
unlinkSync(${JSON.stringify(`${lock}.bryd`)});
await new Promise(r => setTimeout(r, 500));
console.log(JSON.stringify({ early: early !== null, stays }));`));
  holder.kill();
  check('(e) a stale lock is left alone while another process is breaking it', !r.early && r.stays, `written at once ${r.early}, lock still there ${r.stays}`);
  check('(e) and the count is written when the guard is gone', readJson(path)?.okCalls === 1 && !there(lock), `okCalls ${readJson(path)?.okCalls}`);
}

{ // (e) every counter starts with a stale lock that all the processes find at the same time
  const st = fresh('e');
  const PROCS = 8, FILES = 40;
  const files = Array.from({ length: FILES }, (_, i) => join(st, `c${i}.json`));
  const old = new Date(Date.now() - 60_000);
  for (const f of files) { writeFileSync(`${f}.lock`, String(DEAD)); utimesSync(`${f}.lock`, old, old); }
  const startAt = Date.now() + 2000;
  // Every process turns to the same file at the same instant (one file every 25 ms).
  await Promise.all(Array.from({ length: PROCS }, () => runAsync(st, `
const files = ${JSON.stringify(files)};
for (let i = 0; i < files.length; i++) { while (Date.now() < ${startAt} + i * 25) { /* wait for the shared instant */ } A.bumpUsage(files[i]); }
console.log('ok');`, 120_000)));
  const lost = files.reduce((n, f) => n + PROCS - (readJson(f)?.okCalls ?? 0), 0);
  check(`(e) ${PROCS} processes breaking the same ${FILES} stale locks lose no count`, lost === 0, `${lost} lost of ${PROCS * FILES}`);
  check('(e) no lock or guard file is left behind', files.every(f => !there(`${f}.lock`) && !there(`${f}.lock.bryd`)), '');
}

{ // (h) a count still waiting when the process exits, while a living process is between its read and its write
  const st = fresh('h');
  const usage = join(st, 'usage-local.json'), lock = `${usage}.lock`;
  const ready = join(st, 'ready'), read = join(st, 'read'), go = join(st, 'go');
  const until = (f) => `while (!existsSync(${JSON.stringify(f)})) await new Promise(r => setTimeout(r, 5));`;
  // The holder takes the lock once the counter has started, reads the number, and writes number+1 500 ms after the counter's call.
  const holder = sh(process.execPath, ['--input-type=module', '-e', `
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
${until(ready)}
writeFileSync(${JSON.stringify(lock)}, String(process.pid), { flag: 'wx' });
let n = 0; try { n = JSON.parse(readFileSync(${JSON.stringify(usage)}, 'utf8')).okCalls; } catch {}
writeFileSync(${JSON.stringify(read)}, '');
${until(go)}
await new Promise(r => setTimeout(r, 500));
writeFileSync(${JSON.stringify(usage)}, JSON.stringify({ v: 1, okCalls: n + 1, days: [] }));
unlinkSync(${JSON.stringify(lock)});`], { env: env(st), timeout: 60_000 }).then(() => 'done', (e) => `failed: ${e.signal ?? e.code}`);
  await runAsync(st, `
const { existsSync, writeFileSync } = await import('node:fs');
writeFileSync(${JSON.stringify(ready)}, '');
${until(read)}
writeFileSync(${JSON.stringify(go)}, '');
A.bumpUsage(${JSON.stringify(usage)});
process.exit(0);`);
  const h = await holder;
  check('(h) a count waiting at exit is not overwritten by the holder of the lock: the sum is 2', h === 'done' && readJson(usage)?.okCalls === 2,
    `holder ${h}, okCalls ${readJson(usage)?.okCalls}`);
}

check('(g) every scratch folder of this test lies under TMPDIR', BASE.startsWith(realpathSync(tmpdir()) + '/'), BASE);

// ---------- L8: the recent rows carry the client id ----------
{
  const code = `
process.env.CMCP_REMOTE_DIR = ${JSON.stringify(REMOTE)};
const S = await import(${JSON.stringify(pathToFileURL(join(SERVER, 'remote', 'state.js')).href)});
const s = new S.Status({});
s.activity({ client: 'Twin', clientId: 'c-twin-a', tool: 'computer_find', outcome: 'ok', argBytes: 3, detail: 'x' });
s.activity({ client: 'Twin', tool: 'computer_apps', outcome: 'ok', argBytes: 3, detail: 'y' });
s.activity({ client: 'Twin', clientId: { evil: 1 }, tool: 'computer_key', outcome: 'ok', argBytes: 3, detail: 'z' });
s.activity({ client: 'Twin', clientId: 'c'.repeat(500), tool: 'computer_wait_for', outcome: 'ok', argBytes: 3, detail: 'w' });
console.log(JSON.stringify(s.s.recent));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: env(STATE, { CMCP_REMOTE_DIR: REMOTE }), encoding: 'utf8', timeout: 60_000 });
  const recent = JSON.parse(out.trim().split('\n').pop());
  const by = (t) => recent.find(r => r.tool === t);
  check('L8 a call line with a client id keeps it in the recent row', by('computer_find')?.clientId === 'c-twin-a', JSON.stringify(by('computer_find')));
  check('L8 a call line without one has no clientId key (older rows and local lines are unchanged)', by('computer_apps') && !('clientId' in by('computer_apps')), JSON.stringify(by('computer_apps')));
  check('L8 a value that is not text is dropped', by('computer_key') && !('clientId' in by('computer_key')), JSON.stringify(by('computer_key')));
  check('L8 a very long id is cut (200 characters)', by('computer_wait_for')?.clientId?.length === 200, String(by('computer_wait_for')?.clientId?.length));
}

if (fails.length) { console.log(`\n${fails.length} RØDE: ${fails.join(' | ')}`); process.exit(1); }
console.log('\nALT GRØNT');
