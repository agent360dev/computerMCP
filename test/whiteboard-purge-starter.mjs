// B7 (gl-47 19/11): the purge key through the whiteboard STARTER. The panel starts the starter with --purge-key-stdin and
// writes a fresh key as the first line on its stdin; the service runs as a child with stdin «ignore», so the starter hands
// the key over the IPC channel: ONE message { purgeKey } per spawn. Measured with the REAL starter
// (mcp-server/remote/whiteboard-starter/main.js) and a stand-in release (test/fixtures/whiteboard-standin-service.mjs as its
// main.js, no service.js - as a release from the C line) whose server writes every IPC message it gets to a file and listens
// late (500 ms), as a slow board does. Every check is about the STARTER: that the key reaches what it starts, and nowhere else.
// What a real whiteboard then does with the key is the whiteboard's own test, not this one (#1200).
//   P1 the key arrives exactly once per spawn, also after a crash and the starter's restart - and only as { purgeKey }
//   P2 a key written after the service runs reaches that service, once
//   P3 an invalid first line -> no send (upper case, 63/65 hex, not hex, a space, \r, no newline, an empty first line
//      before a valid one: later lines never count)
//   P4 without the flag -> no send, even with a valid key on stdin
//   P5 the key is in no log (the starter's own lines included), not in the child's argv or env, not in any file in the
//      data folder (status.json, service.json); the flag is not in the child's argv; the child's stdin is /dev/null
//   P6 a send that fails is logged without the key and throws nothing (the starter's own sendPurgeKey)
// Sandbox only: its own temp folders under $TMPDIR, port 0 (a free port), and it kills only its own processes.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STARTER = process.env.STARTER || join(ROOT, 'mcp-server', 'remote', 'whiteboard-starter', 'main.js');   // a mutation run points this at a copy
const STANDIN = join(ROOT, 'test', 'fixtures', 'whiteboard-standin-service.mjs');
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const e = Date.now() + ms; while (Date.now() < e) { const v = await fn(); if (v) return v; await sleep(150); } return null; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const SHA = 'c'.repeat(40);
const TMP = mkdtempSync(join(process.env.TMPDIR || '/tmp', 'wb-purge-'));
const KEY = randomBytes(32).toString('hex');

// the stand-in release: like the C line's main.js (no service.js). The fixture writes service.json/status.json, answers /healthz
// with its sha, records its start (argv, env, what its stdin is) and every IPC message in STANDIN_PROBE; with
// STANDIN_CRASH_ONCE=<file> present it removes the file and exits 1 after 2.5 s (once verified), so the starter restarts it
const REL = join(TMP, 'release');
mkdirSync(join(REL, 'whiteboard', 'server'), { recursive: true });
writeFileSync(join(REL, 'SHA'), SHA + '\n'); writeFileSync(join(REL, 'ROEGTEST_OK'), `${SHA}\nwhiteboard-purge-starter\n`);
copyFileSync(STANDIN, join(REL, 'whiteboard', 'server', 'main.js'));
for (const m of ['ws', '@tldraw/sync-core']) mkdirSync(join(REL, 'whiteboard', 'node_modules', m), { recursive: true });

const runs = [];
/// One starter, as the panel starts it: `flag` adds --purge-key-stdin; `line` (if given) is written at once, then stdin closes.
function start(name, { flag = true, line = null, keepOpen = false, env = {} } = {}) {
  const dir = join(TMP, name); mkdirSync(join(dir, 'data'), { recursive: true });
  const probe = join(dir, 'probe.jsonl'); writeFileSync(probe, '');
  const out = [];
  const p = spawn(process.execPath, ['--no-warnings', STARTER, '--port', '0', '--lan-port', '0', ...(flag ? ['--purge-key-stdin'] : [])],
    { env: { ...process.env, CMCP_WHITEBOARD_RELEASE: REL, CMCP_WHITEBOARD_DIR: join(dir, 'data'), CMCP_WARROOM_BASE: join(dir, 'no-warroom'), STANDIN_PROBE: probe, CMCP_WHITEBOARD_VERIFY_MS: '20000', ...env },
      stdio: ['pipe', 'pipe', 'pipe'] });
  p.stdout.on('data', d => out.push(String(d))); p.stderr.on('data', d => out.push(String(d))); p.stdin.on('error', () => {});
  if (line !== null) p.stdin.write(line);
  if (!keepOpen) p.stdin.end();
  const r = { name, p, dir, data: join(dir, 'data'), log: () => out.join(''), exited: () => p.exitCode !== null || p.signalCode !== null,
    ev: () => readFileSync(probe, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) };
  runs.push(r); return r;
}
const starts = (r) => r.ev().filter(e => e.ev === 'start');
const msgs = (r, pid) => r.ev().filter(e => e.ev === 'msg' && (pid === undefined || e.pid === pid));
/// the deliberate stop the panel does (SIGTERM to the service pid in service.json); the starter ends with it
async function stop(r) {
  try { const s = JSON.parse(readFileSync(join(r.data, 'service.json'), 'utf8')); if (s.pid && alive(s.pid)) process.kill(s.pid, 'SIGTERM'); } catch { /* none */ }
  await until(() => r.exited(), 8000); if (!r.exited()) r.p.kill('SIGKILL');
}
const filesIn = (d) => readdirSync(d, { withFileTypes: true }).flatMap(f => f.isDirectory() ? filesIn(join(d, f.name)) : [join(d, f.name)]);

try {
  // ---------- P1: once per spawn, also after a restart ----------
  const crash = join(TMP, 'crash-once'); writeFileSync(crash, '1');
  const p1 = start('p1', { line: KEY + '\n', env: { STANDIN_CRASH_ONCE: crash } });
  const two = await until(() => { const s = starts(p1); return s.length >= 2 && msgs(p1, s[1].pid).length >= 1 ? s : null; }, 30_000);
  await sleep(1500);   // room for a second (wrong) message to arrive
  const s1 = starts(p1);
  check('P1 the starter restarted the crashed service: two spawns, two pids', !!two && s1.length === 2 && s1[0].pid !== s1[1].pid && /restart 1\/3 in 2 s/.test(p1.log()), `${s1.length} starts · ${p1.log().match(/\[starter[^\n]*(restart|crashed)[^\n]*/g)?.join(' | ')}`);
  check('P1 the first service got the key exactly once', msgs(p1, s1[0]?.pid).length === 1, JSON.stringify(msgs(p1, s1[0]?.pid).map(m => Object.keys(m.msg))));
  check('P1 ...and the restarted service got it again, exactly once', msgs(p1, s1[1]?.pid).length === 1, JSON.stringify(msgs(p1, s1[1]?.pid).map(m => Object.keys(m.msg))));
  check('P1 the message is exactly { purgeKey: <the key> } - one field, the key the panel wrote',
    msgs(p1).length === 2 && msgs(p1).every(m => JSON.stringify(m.msg) === JSON.stringify({ purgeKey: KEY })), JSON.stringify(msgs(p1).map(m => Object.keys(m.msg || {}))));
  check('P1 the starter says it sent it, once per spawn, without the key', (p1.log().match(/purge key: sent to the service over IPC \(pid \d+\)/g) || []).length === 2, p1.log().match(/\[starter[^\n]*purge key[^\n]*/g)?.join(' | '));

  // ---------- P5: never in a log, argv, env or file; the flag stays with the starter ----------
  check('P5 the key is in none of the starter\'s output (its own log lines and the service\'s, which it inherits)', p1.log().length > 0 && !p1.log().includes(KEY));
  check('P5 the key is in no file in the data folder (status.json, service.json, the starter\'s own starter.json)', filesIn(p1.data).length >= 3 && filesIn(p1.data).some(f => f.endsWith('starter.json')) && filesIn(p1.data).every(f => !readFileSync(f, 'utf8').includes(KEY)), filesIn(p1.data).map(f => f.slice(p1.data.length + 1)).join(', '));
  check('P5 the key is not in either service\'s argv or env', s1.length === 2 && s1.every(s => !JSON.stringify(s.argv).includes(KEY) && !JSON.stringify(s.env).includes(KEY)));
  check('P5 the flag is not passed on: no --purge-key-stdin in the service\'s argv; the rest is (--port, --lan-port)',
    s1.length === 2 && s1.every(s => !s.argv.includes('--purge-key-stdin') && s.argv.includes('--port') && s.argv.includes('--lan-port')), JSON.stringify(s1.map(s => s.argv.slice(2))));
  check('P5 the service\'s stdin is /dev/null (the starter\'s own stdin never reaches it)', s1.length === 2 && s1.every(s => s.stdinNull === true), JSON.stringify(s1.map(s => s.stdinNull)));
  await stop(p1);

  // ---------- P2, P3, P4 side by side (each its own folder and port) ----------
  const bad = [
    ['upper', KEY.toUpperCase() + '\n'], ['63', KEY.slice(1) + '\n'], ['65', KEY + 'a\n'], ['nothex', 'g'.repeat(64) + '\n'],
    ['space', ' ' + KEY + '\n'], ['cr', KEY + '\r\n'], ['nonewline', KEY], ['emptyfirst', '\n' + KEY + '\n'], ['nothing', ''],
  ].map(([n, line]) => [n, start(`p3-${n}`, { line })]);
  const p4 = start('p4', { flag: false, line: KEY + '\n' });
  const p2 = start('p2', { keepOpen: true });
  // P2: the key comes after the service runs (and after its listener is up)
  const p2s = await until(() => starts(p2)[0], 15_000);
  await sleep(1200);
  p2.p.stdin.write(KEY + '\n'); p2.p.stdin.write('f'.repeat(64) + '\n'); p2.p.stdin.end();
  const all = [...bad.map(b => b[1]), p4, p2];
  await until(() => all.every(r => starts(r).length >= 1), 15_000);
  await sleep(2500);   // the stand-in listens after 500 ms; a send would be in by now
  check('P2 a key written after the service runs reaches it, exactly once - and the second line never counts',
    !!p2s && msgs(p2).length === 1 && msgs(p2)[0].pid === p2s.pid && msgs(p2)[0].msg?.purgeKey === KEY, JSON.stringify(msgs(p2).map(m => m.msg?.purgeKey?.slice(0, 4))));
  for (const [n, r] of bad) {
    check(`P3 invalid first line «${n}» -> no key sent`, starts(r).length >= 1 && msgs(r).length === 0 && /purge key: none - /.test(r.log()), `${starts(r).length} starts, ${msgs(r).length} sends · ${r.log().match(/purge key: [^\n]*/)?.[0]}`);
  }
  check('P3 the reasons are told, without the line: «not 64 lowercase hex», «ended before a whole first line»',
    /the first line on stdin is not 64 lowercase hex/.test(bad.find(b => b[0] === 'upper')[1].log()) && /stdin ended before a whole first line/.test(bad.find(b => b[0] === 'nonewline')[1].log())
    && bad.every(([, r]) => !r.log().includes(KEY) && !r.log().includes(KEY.toUpperCase()) && !r.log().includes(KEY.slice(1))));
  check('P4 without --purge-key-stdin: no key sent, even with a valid key on stdin, and nothing said about a key',
    starts(p4).length >= 1 && msgs(p4).length === 0 && !/purge key/.test(p4.log()), `${msgs(p4).length} sends · ${p4.log().slice(0, 160)}`);
  check('P4 ...and the release runs as before (verified), without the flag in its argv', /verified: \/healthz answers sha cccccccccccc/.test(p4.log()) && !starts(p4)[0]?.argv.includes('--purge-key-stdin'));
  await Promise.all(all.map(stop));

  // ---------- P6: a failed send ----------
  process.env.CMCP_WHITEBOARD_STARTER_NO_RUN = '1';
  const mod = await import(pathToFileURL(STARTER).href);
  delete process.env.CMCP_WHITEBOARD_STARTER_NO_RUN;
  const said = [];
  const throws = { pid: 4242, send() { throw new Error(`channel closed while sending ${KEY}`); } };
  const calls = { pid: 4343, send(m, cb) { setImmediate(() => cb(Object.assign(new Error(`EPIPE writing ${JSON.stringify(m)}`), { code: undefined }))); return true; } };
  let threw = null;
  try { mod.sendPurgeKey(throws, KEY, (l) => said.push(l)); mod.sendPurgeKey(calls, KEY, (l) => said.push(l)); } catch (e) { threw = e; }
  await sleep(50);
  check('P6 a send that throws or fails later is logged, names the pid, and never the key; nothing is thrown',
    !threw && said.length === 2 && said.every(l => /purge key: NOT sent to the service \(pid 4[23]4[23]\)/.test(l) && !l.includes(KEY)), JSON.stringify(said).slice(0, 300));
  check('P6 the starter\'s own rules: the key is exactly 64 lowercase hex; the flag is dropped from the service\'s arguments',
    mod.purgeKeyFrom(KEY) === KEY && [KEY.toUpperCase(), ` ${KEY}`, `${KEY}\r`, KEY.slice(2), null, 42].every(x => mod.purgeKeyFrom(x) === null)
    && JSON.stringify(mod.childArgs(['--port', '1', '--purge-key-stdin', '--lan-port', '2'])) === JSON.stringify(['--port', '1', '--lan-port', '2']) && mod.PURGE_FLAG === '--purge-key-stdin');
} catch (e) { check('no exception', false, e.stack); }
finally {
  for (const r of runs) { try { if (!r.exited()) r.p.kill('SIGKILL'); } catch { /* */ } for (const s of (() => { try { return starts(r); } catch { return []; } })()) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* gone */ } } }
  await sleep(300);
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
}
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
