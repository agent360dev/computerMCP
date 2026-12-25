// Regressions for the independent re-review of d535b00 (c-review-d535b00.md): N1 lock inversion, N2 CLI STOP under a held
// queue, N3 a removed Claude Code, and pre-upgrade resumed chats. Real gateway, real hooks, real SQLite, the actual TS mod
// with REAL hook processes; loopback and temporary fixtures only. Run: node --no-warnings test/remote-stop-fix4.mjs
// STOP_CHECK=<label part> runs one check. Exit 1 = DUMP.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), T = mkdtempSync('/tmp/stop-fix4-');
const CLI = join(ROOT, 'mcp-server/remote/cli.js'), HOOK = join(ROOT, 'mcp-server/remote/bridge-hook.js');
const json = (p, v) => writeFileSync(p, JSON.stringify(v));
const read = (p, d = null) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 12000) => { const end = Date.now() + ms; do { const v = await fn(); if (v) return v; await sleep(50); } while (Date.now() < end); return null; };
const exited = p => p.exitCode !== null || p.signalCode !== null;
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const epochOf = dir => JSON.parse(Buffer.from(read(join(dir, 'control.json')).payload, 'base64')).stopEpoch;
const children = [], queues = [], failures = [];
function fixture(name) {
  const dir = join(T, name); for (const p of ['', 'bin', 'home', 'claude', 'codex', 'postbud/work', 'postbud/mod']) mkdirSync(join(dir, p), { recursive: true });
  writeFileSync(join(dir, 'stop-e2e-fixture'), 'test');
  const env = { PATH: `${dir}/bin:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, STOP_E2E_ROOT: dir,
    NODE_OPTIONS: `--require ${JSON.stringify(join(ROOT, 'test/remote-stop-isolation.cjs'))}`, CMCP_REMOTE_DIR: dir,
    CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST_STORE_KEY: randomBytes(32).toString('hex'),
    CMCP_STATE_DIR: join(dir, 'state'), CMCP_CLAUDE_PROJECTS: join(dir, 'claude'), CMCP_CODEX_SESSIONS: join(dir, 'codex'),
    CMCP_CLAUDE_SETTINGS: join(dir, 'home/settings.json'), CMCP_POSTBUD_DIR: join(dir, 'postbud'), CMCP_CLAUDE_BIN: join(dir, 'bin/claude'),
    CMCP_WHITEBOARD_DIR: join(dir, 'board'), CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CLAUDE_CODE_ENTRYPOINT: 'cli', CMCP_TEST_TRUST_HOOK: '1' };
  return { dir, env };
}
const base = fixture('base'); Object.assign(process.env, base.env); createRequire(import.meta.url)(join(ROOT, 'test/remote-stop-isolation.cjs'));
const { Bridge } = await import('../mcp-server/remote/bridge.js');
const { signPayload } = await import('../mcp-server/remote/state.js');
const queue = c => { const b = new Bridge(c.dir); queues.push(b); return b; };
const SID = '12345678-1234-4234-8234-123456789012', OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  SEEN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', LATER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
function approved(b, action = 'fixture action') {
  b.register({ agent: 'claude', sessionId: SID, cwd: b.dir, waitMinutes: 0 });
  const a = b.requestApproval({ sessionId: SID, action }); b.decideApproval({ id: a.id, decision: 'approve', actionSha: a.action_sha, words: 'Yes' });
  const d = b.send({ sessionId: SID, instruction: action, approvalId: a.id }); b.linkApproval(a.id, d.id); return { a, d };
}
async function test(label, fn) {
  if (process.env.STOP_CHECK && !label.includes(process.env.STOP_CHECK)) return;
  try { const { ok, ...details } = await fn(); console.log(`${ok ? 'OK  ' : 'DUMP'} ${label} ${JSON.stringify(details)}`); if (!ok) failures.push(label); }
  catch (e) { console.log(`DUMP ${label} ${JSON.stringify({ error: e.stack })}`); failures.push(label); }
}
function command(c, args, input, env = {}) {
  const p = spawn(process.execPath, ['--no-warnings', ...args], { env: { ...c.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] }); children.push(p);
  let stdout = '', stderr = ''; p.stdout.on('data', d => stdout += d); p.stderr.on('data', d => stderr += d); p.stdin.end(input || '');
  return new Promise((resolve, reject) => { p.on('error', reject); p.on('close', code => resolve({ code, stdout, stderr })); });
}
function stubs(c) {
  const live = join(c.dir, 'live.json'), calls = join(c.dir, 'calls.jsonl'); json(live, []);
  writeFileSync(join(c.dir, 'bin/claude'), `#!${process.execPath}
const fs=require('node:fs'),a=process.argv.slice(2),f=${JSON.stringify(live)},log=${JSON.stringify(calls)};
const read=()=>JSON.parse(fs.readFileSync(f,'utf8'));
if(a[0]==='agents'){console.log(JSON.stringify(read()));process.exit(0)}
fs.appendFileSync(log,JSON.stringify(a)+'\\n');
if(a.includes('--bg')){
 const sessionId=a[a.indexOf(a.includes('--resume')?'--resume':'--session-id')+1];
 fs.writeFileSync(f,JSON.stringify([...read(),{sessionId,name:a[a.indexOf('-n')+1],cwd:process.cwd(),kind:'background',status:'idle',pid:400001,startedAt:Date.now()}]));
}else if(a[0]==='stop'){
 if(fs.existsSync(${JSON.stringify(join(c.dir, 'fail-always'))}))process.exit(1);
 fs.writeFileSync(f,JSON.stringify(read().filter(x=>x.sessionId!==a[1])));
}else process.exit(2);
`, { mode: 0o755 });
  return { live, calls, logs: () => existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse) : [] };
}
async function gateway(c, { terminal = true } = {}) {
  const key = randomBytes(32); json(join(c.dir, 'config.json'), { port: 0, tunnel: { mode: 'none' }, postbud: { onDemand: false }, whiteboard: { controlBoard: false }, projectRoots: [c.dir] });
  json(join(c.dir, 'control.json'), signPayload(key, { seq: 1, stopEpoch: 0, remoteEnabled: true, terminalUntil: terminal ? Date.now() + 600000 : 0 }));
  const p = spawn(process.execPath, ['--no-warnings', CLI, 'serve', '--control-stdin'], { env: c.env, stdio: ['pipe', 'ignore', 'pipe'] }); children.push(p);
  let stderr = ''; p.stderr.on('data', d => stderr += d); p.stdin.write(key.toString('hex') + '\n');
  // The start is a precondition here, not a timing under test: 60 s like remote-gateway.mjs and remote-agents-gateway.mjs (0af309f).
  // With the 12-s default N2 went red in staging 7/12 13.1x under load (2624f19, «gateway timeout» with no stderr).
  const st = await until(() => { if (exited(p)) throw new Error(`gateway exited ${p.exitCode}: ${stderr.trim().slice(-600)}`); const s = read(join(c.dir, 'status.json')); return s?.pid === p.pid && s.remoteEnabled && (!terminal || s.terminalUntil > Date.now()) && s; }, 60_000);
  if (!st) throw new Error(`gateway did not start within 60 s: ${stderr}`);
  return { p, st, stderr: () => stderr, close: async () => { p.stdin.end(); if (!await until(() => exited(p), 25000)) throw new Error('shutdown timeout'); return p.exitCode; } };
}
// A loopback gateway identity for hook tests. mode 'lock-hungry': answers, then waits for the queue's writer lock
// (BEGIN IMMEDIATE, busy_timeout) - a gateway doing its own queue work. A file `hang` in the queue folder makes it accept
// a request and never answer - a gateway that is alive but too busy to answer in time.
async function fakeGateway(c, { lockHungry = false } = {}) {
  const runId = randomUUID();
  const child = spawn(process.execPath, ['--no-warnings', '-e', `
    const http = require('node:http'), fs = require('node:fs'), { DatabaseSync } = require('node:sqlite');
    const dir = ${JSON.stringify(c.dir)}, identity = { pid: process.pid, panelPid: process.ppid, runId: ${JSON.stringify(runId)}, remoteEnabled: true };
    const db = new DatabaseSync(dir + '/bridge.sqlite'); db.exec('PRAGMA busy_timeout=5000');
    const s = http.createServer((q, r) => {
      if (fs.existsSync(dir + '/hang')) return;
      r.on('finish', () => setImmediate(() => { if (${lockHungry}) { try { db.exec('BEGIN IMMEDIATE'); db.exec('COMMIT'); } catch { /* busy past 5 s */ } } }));
      r.end(JSON.stringify(identity));
    });
    s.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ ...identity, port: s.address().port })));
    process.stdin.resume(); process.stdin.on('end', () => process.exit(0));
  `], { env: c.env, stdio: ['pipe', 'pipe', 'inherit'] });
  children.push(child);
  const id = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => reject(new Error(`fake gateway exit ${code}`))); child.stdout.once('data', d => resolve(JSON.parse(String(d)))); });
  json(join(c.dir, 'status.json'), { ...id, stopEpochSeen: 0, controlSeq: 1, terminalUntil: Date.now() + 600000 });
  json(join(c.dir, 'control.json'), signPayload(randomBytes(32), { seq: 1, stopEpoch: 0, remoteEnabled: true, terminalUntil: Date.now() + 600000 }));
  return { child, id };
}
// The actual TS mod with its bridge calls run as REAL bridge-hook.js processes (its ppid is this test, as a chat's would be
// that chat's process). The host's queued-prompt dispatch is modelled: submit() runs the mod's own prompt.submit handler.
async function realMod(c, { afterPoll = null } = {}) {
  const source = stripTypeScriptTypes(readFileSync(join(ROOT, 'mcp-server/remote/bridge-mod/hooks/register.ts'), 'utf8'));
  const { register } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const handlers = {}, calls = [], timers = [], m = { executed: [], calls, afterPoll };
  register((name, fn) => handlers[name] = fn);
  const $ = { session: { id: async () => SID }, plugin: { root: join(ROOT, 'mcp-server/remote/bridge-mod') }, env: { get: async k => k === 'CMCP_REMOTE_DIR' ? c.dir : undefined },
    fs: { read: async () => { throw new Error('no local.json'); }, exists: async p => existsSync(p) }, clock: { now: async () => Date.now(), every: (ms, fn) => timers.push(fn) },
    process: { run: async (args, opts) => {
      // args: /usr/bin/env node <hook> <mode> ... - run exactly that hook with this test's node
      const r = await command(c, args.slice(2), '', opts?.env || {}); calls.push(args.slice(3));
      if (args[3] === 'mod-poll' && m.afterPoll) { try { if (JSON.parse(r.stdout || '{}').delivery) { m.afterPoll(); m.afterPoll = null; } } catch { /* none */ } }
      return { exitCode: r.code, stdout: r.stdout, stderr: r.stderr };
    } },
    prompt: { submit: async e => handlers['prompt.submit']($, e, async x => { m.executed.push(x.text); return x; }) } };
  await handlers['session.start']($, { isInteractive: true, cwd: c.dir }, async e => e);
  m.tick = async () => { for (const fn of timers) fn(); };
  return m;
}
try {
await test('N1 hook claim never holds the queue lock while asking a gateway that waits for it', async () => {
  const c = fixture('n1-lock'), b = queue(c), { a, d } = approved(b);
  await fakeGateway(c, { lockHungry: true });
  const r = await command(c, [HOOK, 'claude-prompt'], JSON.stringify({ session_id: SID, prompt: 'A normal fixture turn' }));
  const details = { exit: r.code, handedOver: r.stdout.includes('fixture action'), delivery: b.delivery(d.id).status, approval: b.approval(a.id).status, error: b.delivery(d.id).error };
  return { ok: r.code === 0 && details.handedOver && details.delivery === 'handed_over' && details.approval === 'used', ...details };
});
await test('N1 unknown gateway answer gives a real mod hand-over back with its yes, then it enters once', async () => {
  const c = fixture('n1-mod'), b = queue(c), { a, d } = approved(b);
  await fakeGateway(c);
  // claimed while the gateway answers; from then on it is alive but does not answer in time
  const m = await realMod(c, { afterPoll: () => writeFileSync(join(c.dir, 'hang'), '1') });
  await m.tick();
  const settled = await until(() => m.calls.some(x => ['mod-return', 'mod-drop', 'mod-done'].includes(x[0])) && !m.calls.slice(-1)[0]?.[0]?.startsWith('mod-validate'), 30000);
  await sleep(300);
  const held = { delivery: b.delivery(d.id).status, approval: b.approval(a.id).status, executed: m.executed.length, calls: m.calls.map(x => x[0]) };
  unlinkSync(join(c.dir, 'hang'));
  await m.tick();
  await until(() => b.delivery(d.id).status === 'confirmed' || m.calls.filter(x => x[0] === 'mod-drop').length, 20000);
  const after = { delivery: b.delivery(d.id).status, approval: b.approval(a.id).status, executed: m.executed.length };
  return { ok: !!settled && held.delivery === 'pending' && held.approval === 'approved' && held.executed === 0 && !held.calls.includes('mod-drop') &&
    after.delivery === 'confirmed' && after.approval === 'used' && after.executed === 1, held, after };
});
await test('N1 UserPromptSubmit holds an unchecked mod prompt and returns it with its yes', async () => {
  const c = fixture('n1-prompt'), b = queue(c), { a, d } = approved(b);
  await fakeGateway(c);
  const claimed = b.claim(SID, 'mod', process.pid);
  writeFileSync(join(c.dir, 'hang'), '1');
  const r = await command(c, [HOOK, 'claude-prompt'], JSON.stringify({ session_id: SID, prompt: `Instruction from the owner (Computer MCP bridge, delivery #${d.id}): fixture action` }));
  const details = { claimed: claimed?.status || null, exit: r.code, delivery: b.delivery(d.id).status, approval: b.approval(a.id).status };
  return { ok: details.claimed === 'handed_over' && r.code === 2 && details.delivery === 'pending' && details.approval === 'approved', ...details };
});
await test('N2 cli stop stops everything while another process holds the queue', async () => {
  const c = fixture('n2-locked'), s = stubs(c), b = queue(c), g = await gateway(c);
  const { a } = approved(b);
  await command(c, [HOOK, 'postbud-resume', SID]);                       // an owned background session to stop
  for (const f of ['tokens.json', 'clients.json']) writeFileSync(join(c.dir, f), 'fixture credential');
  const before = epochOf(c.dir), resumed = read(s.live).length;
  const holder = spawn(process.execPath, ['--no-warnings', '-e', `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(${JSON.stringify(join(c.dir, 'bridge.sqlite'))});
    d.exec('BEGIN IMMEDIATE');console.log('held');setTimeout(()=>{d.exec('COMMIT');process.exit(0)},9000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  children.push(holder);
  await new Promise(r => holder.stdout.once('data', r));
  const heldAt = Date.now(), stop = command(c, [CLI, 'stop']);
  const during = await until(() => epochOf(c.dir) > before && !existsSync(join(c.dir, 'tokens.json')) && !existsSync(join(c.dir, 'clients.json')) && { at: Date.now() - heldAt }, 8000);
  const lockStillHeld = !exited(holder);
  const r = await stop;
  const details = { during, lockStillHeld, exit: r.code, gatewayExited: exited(g.p), sessionsLeft: read(s.live).length, resumed,
    approval: b.approval(a.id).status, out: (r.stdout + r.stderr).trim().slice(-400) };
  return { ok: !!during && lockStillHeld && r.code === 0 && await until(() => exited(g.p), 5000) && resumed === 1 && details.sessionsLeft === 0 && details.approval === 'expired', ...details };
});
await test('N3 a removed recorded Claude Code neither aborts startup nor blocks cleanup', async () => {
  const c = fixture('n3-stale'), s = stubs(c), b = queue(c);
  b.register({ agent: 'claude', sessionId: SID, cwd: c.dir });
  const live = { sessionId: SID, name: 'computer-mcp-resume-old', cwd: c.dir, kind: 'background', status: 'busy', pid: 400003, startedAt: 1794000000000 };
  json(s.live, [live, { sessionId: OTHER, name: 'ordinary-chat', cwd: c.dir, kind: 'background' }]);
  b.ownBackground({ ...live, kind: 'resume', claude: join(c.dir, 'gone/anthropic.claude-code-2.1.300/claude'), launching: false });
  const g = await gateway(c), owned = b.ownedBackground(), left = read(s.live); const exit = await g.close();
  return { ok: owned.length === 0 && left.length === 1 && left[0].sessionId === OTHER && s.logs().filter(x => x[0] === 'stop').length === 1 && exit === 0, owned, left: left.map(x => x.sessionId), exit };
});
await test('N3 an unfinished startup cleanup is a warning, retried, and finished at close', async () => {
  const c = fixture('n3-warn'), s = stubs(c), b = queue(c);
  const live = { sessionId: SID, name: 'computer-mcp-resume-old', cwd: c.dir, kind: 'background', status: 'busy', pid: 400004, startedAt: 1794000000001 };
  json(s.live, [live]); b.ownBackground({ ...live, kind: 'resume', claude: join(c.dir, 'bin/claude'), launching: false });
  writeFileSync(join(c.dir, 'fail-always'), '1');
  const g = await gateway(c), warned = (read(join(c.dir, 'status.json'))?.errors || []).some(e => e.kind === 'postbud' && /previous run/.test(e.message)) || /previous run/.test(g.stderr());
  const keptOwned = b.ownedBackground().length; unlinkSync(join(c.dir, 'fail-always'));
  const exit = await g.close();
  return { ok: warned && keptOwned === 1 && exit === 0 && read(s.live).length === 0 && b.ownedBackground().length === 0, warned, keptOwned, exit, left: read(s.live).length };
});
// HIGH-4/5: a chat the pre-ownership postbud resumed (claim on opening, `claude --bg --resume`, then resumed_at).
function preUpgrade(c, b, s, at) {
  for (const id of [SID, SEEN, LATER]) b.register({ agent: 'claude', sessionId: id, cwd: c.dir });
  b.db.prepare("UPDATE sessions SET opening_at = ?, opening_by = 'postbud', resumed_at = ? WHERE session_id IN (?, ?, ?)").run(at - 5000, at, SID, SEEN, LATER);
  json(s.live, [{ sessionId: SID, name: 'old-chat', cwd: c.dir, kind: 'background', status: 'busy', pid: 400010, startedAt: at - 2000 },
    { sessionId: OTHER, name: 'ordinary-chat', cwd: c.dir, kind: 'background', status: 'idle' },                       // never resumed by the postbud
    { sessionId: SEEN, name: 'seen-chat', cwd: c.dir, kind: 'interactive', status: 'idle', startedAt: at - 2000 },       // the owner has it open
    { sessionId: LATER, name: 'later-chat', cwd: c.dir, kind: 'background', status: 'busy', startedAt: at + 3600_000 }]); // started long after
}
await test('HIGH-4/5 close reaps a chat the pre-upgrade postbud resumed, and nothing else', async () => {
  const c = fixture('pre-close'), s = stubs(c), b = queue(c), g = await gateway(c);
  preUpgrade(c, b, s, Date.now() - 60_000);
  const exit = await g.close(), left = read(s.live).map(x => x.sessionId).sort(), stops = s.logs().filter(x => x[0] === 'stop');
  return { ok: exit === 0 && stops.length === 1 && stops[0][1] === SID && JSON.stringify(left) === JSON.stringify([OTHER, SEEN, LATER].sort()) && !!b.session(SID) && !b.session(SID).resumed_at,
    exit, stops, left };
});
await test('HIGH-4/5 startup adopts and reaps a pre-upgrade resumed chat, and nothing else', async () => {
  const c = fixture('pre-start'), s = stubs(c), b = queue(c);
  preUpgrade(c, b, s, Date.now() - 3 * 3600_000);
  const g = await gateway(c), left = read(s.live).map(x => x.sessionId).sort(), stops = s.logs().filter(x => x[0] === 'stop'); const exit = await g.close();
  return { ok: exit === 0 && stops.length === 1 && stops[0][1] === SID && JSON.stringify(left) === JSON.stringify([OTHER, SEEN, LATER].sort()), exit, stops, left };
});
} finally {
  for (const p of children) if (!exited(p)) { try { p.kill('SIGKILL'); } catch { /* gone */ } }
  for (const b of queues) b.close(); rmSync(T, { recursive: true, force: true });
}
console.log(failures.length ? `DUMPET STOP fix4: ${failures.length}` : 'ALT BESTAAET: STOP fix4'); process.exitCode = failures.length ? 1 : 0;
