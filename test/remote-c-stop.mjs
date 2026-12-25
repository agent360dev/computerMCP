// C-STOP: real bridge/hooks, loopback listener and gateway lifecycle; Claude is a fixture.
// No external network, windows, real chats or owner state.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync('/tmp/remote-c-stop-');
Object.assign(process.env, { CMCP_REMOTE_DIR: dir, CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0',
  CMCP_CLAUDE_PROJECTS: join(dir, 'claude'), CMCP_CODEX_SESSIONS: join(dir, 'codex'),
  CMCP_MONITOR_NOTIFY: '0', HOME: dir, TMPDIR: dir });
const { PATHS, writeStopUnsigned, signPayload } = await import('../mcp-server/remote/state.js');
const { Bridge } = await import('../mcp-server/remote/bridge.js');
const fixtureIdentity = await (await import('./stop-gateway-fixture.mjs')).gatewayFixture();
const fails = [];
const check = (label, ok, detail) => { console.log(`${ok ? 'OK  ' : 'DUMP'} ${label} - ${detail}`); if (!ok) fails.push(label); };
const json = (file, value) => writeFileSync(file, JSON.stringify(value));
const read = (file, fallback = null) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
let epoch = 0, seq = 0;
const clear = () => {
  json(PATHS.control, { payload: Buffer.from(JSON.stringify({ seq: ++seq, stopEpoch: epoch, remoteEnabled: true })).toString('base64') });
  json(PATHS.status, { ...fixtureIdentity, remoteEnabled: true, controlSeq: seq, stopEpochSeen: epoch });
};
const stop = () => { const p = writeStopUnsigned(); epoch = p.stopEpoch; seq = p.seq; };
const hook = (mode, sid) => execFileSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server/remote/bridge-hook.js'), mode,
  ...(['mod-poll', 'postbud-poll'].includes(mode) ? [sid] : [])], {
  env: { ...process.env, CMCP_HIDDEN_RUN: '', CLAUDE_CODE_ENTRYPOINT: 'cli' }, encoding: 'utf8', timeout: 5000,
  input: JSON.stringify({ session_id: sid, prompt: 'A normal user turn', last_assistant_message: 'Finished this turn.' }),
});
const b = new Bridge();
const register = (sid, agent = 'claude', bridge = b) => bridge.register({ agent, sessionId: sid, waitMinutes: 0, cwd: dir });
const approved = (sid, bridge = b, after = null) => {
  register(sid, 'claude', bridge);
  const a = bridge.requestApproval({ sessionId: sid, action: `Harmless fixture ${sid}` });
  bridge.decideApproval({ id: a.id, decision: 'approve', actionSha: a.action_sha, words: 'Yes' });
  const d = bridge.send({ sessionId: sid, instruction: a.action, approvalId: a.id, after });
  bridge.linkApproval(a.id, d.id);
  return { a, d };
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(30); } return null; };
const children = [];
try {
  for (const mode of ['claude-prompt', 'claude-stop']) for (const condition of ['STOP', 'closed', 'dead', 'remote-off', 'off-before-poll', 'shutting-down']) {
    clear();
    const sid = `c-stop-${mode}-${condition}`;
    register(sid);
    const d = b.send({ sessionId: sid, instruction: `Plain instruction for ${sid}` });
    if (condition === 'STOP') stop();
    else if (condition === 'closed') { rmSync(PATHS.status); rmSync(PATHS.control); }
    else if (condition === 'dead') json(PATHS.status, { ...read(PATHS.status), pid: 2147483647 });
    else if (condition === 'remote-off') json(PATHS.status, { ...read(PATHS.status), remoteEnabled: false });
    else if (condition === 'shutting-down') json(PATHS.status, { ...read(PATHS.status), shuttingDownAt: Date.now() });
    else json(PATHS.control, { payload: Buffer.from(JSON.stringify({ seq: ++seq, stopEpoch: epoch, remoteEnabled: false })).toString('base64') });
    const out = hook(mode, sid), held = b.delivery(d.id);
    clear();
    const resumed = hook(mode, sid), taken = b.delivery(d.id);
    const reason = condition === 'STOP' ? /Emergency STOP/ : condition === 'off-before-poll' ? /Remote access is off/ : /closed/;
    check(`${mode} holds ${condition} then resumes`, out === '' && held.status === 'pending' && !held.delivered_at && reason.test(held.error || '') &&
      resumed.includes(d.instruction) && taken.status === 'handed_over' && taken.error === null,
      `held=${held.status}, reason=${held.error || 'none'}, resumed=${resumed.includes(d.instruction)}`);
  }

  for (const mode of ['claude-prompt', 'claude-stop', 'mod-poll', 'postbud-poll']) {
    clear();
    const prefix = `revoke-${mode}`;
    register(`${prefix}-plain`);
    const plain = b.send({ sessionId: `${prefix}-plain`, instruction: 'Keep this ordinary instruction pending' });
    const rows = [approved(`${prefix}-first`), approved(`${prefix}-other`), approved(`${prefix}-gated`, b, plain.id)];
    stop();
    hook(mode, rows[0].d.session_id);
    const revoked = rows.every(({ a, d }) => { const dd = b.delivery(d.id); return dd.status === 'failed' && !dd.delivered_at && dd.failed_at &&
      dd.error === 'Emergency STOP: the yes no longer holds - ask again' && b.approval(a.id).status === 'expired'; });
    const heldPlain = b.delivery(plain.id).status === 'pending';
    clear();
    const outputs = rows.map(({ d }) => hook('claude-prompt', d.session_id));
    const oldNeverDelivered = rows.every(({ d }, i) => !outputs[i].includes(d.instruction) && b.delivery(d.id).status === 'failed');
    const next = approved(`${prefix}-new`);
    const nextOut = hook('claude-prompt', next.d.session_id); // a new Bridge must not replay the old STOP
    check(`${mode} revokes ALL pending approvals permanently`, revoked && heldPlain && oldNeverDelivered && nextOut.includes(next.d.instruction),
      `failed+expired=${revoked}, plain=${heldPlain}, oldNeverDelivered=${oldNeverDelivered}, freshYes=${nextOut.includes(next.d.instruction)}`);
  }

  // No hook saw STOP until AFTER the gateway acknowledged it and Remote was enabled again.
  clear();
  const late = approved('revoke-after-restart');
  stop(); clear();
  const lateOut = hook('claude-prompt', late.d.session_id);
  check('acknowledged STOP survives restart before first hook', lateOut === '' && b.delivery(late.d.id).status === 'failed' && b.approval(late.a.id).status === 'expired',
    `delivery=${b.delivery(late.d.id).status}, approval=${b.approval(late.a.id).status}`);

  // Codex's immediate delivery also uses the same claim gate, before any job starts.
  const bin = join(dir, 'bin'); mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
  const { RemoteTools } = await import('../mcp-server/remote/tools.js');
  let jobs = 0;
  const rt = new RemoteTools({ jobs: { start: () => ({ id: `j-${++jobs}` }), wait: async () => {} } });
  rt._bridge = b;
  clear(); register('codex-stop-fixture', 'codex');
  const cd = b.send({ sessionId: 'codex-stop-fixture', instruction: 'Harmless Codex instruction' });
  stop(); await rt.codexDeliver(cd, b.session(cd.session_id));
  const codexHeld = jobs === 0 && b.delivery(cd.id).status === 'pending' && /Emergency STOP/.test(b.delivery(cd.id).error || '');
  clear(); await rt.codexDeliver(cd, b.session(cd.session_id));
  check('Codex holds STOP before starting a job then resumes', codexHeld && jobs === 1 && b.delivery(cd.id).status === 'confirmed', `held=${codexHeld}, jobs=${jobs}`);

  // The run-identity gate requires the real loopback responder.
  for (const how of ['stdin', 'SIGTERM', 'STOP', 'stdin-during-launch']) {
    const gd = join(dir, `gateway-${how}`), gb = join(gd, 'bin'), work = join(gd, 'postbud');
    mkdirSync(gb, { recursive: true });
    const liveFile = join(gd, 'live.json'), log = join(gd, 'calls.jsonl'), entered = join(gd, 'launch-entered');
    // Two unrelated sessions, including one in the postbud folder, must survive unchanged.
    const others = [{ sessionId: 'unrelated-chat', id: 'other', name: 'ordinary-chat', cwd: `${work}/work` },
      { sessionId: 'other-postbud', id: 'elsewhere', name: 'computer-mcp-postbud', cwd: `${gd}/elsewhere` }];
    json(liveFile, others);
    const fakeClaude = join(gb, 'claude');
    writeFileSync(fakeClaude, `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), liveFile = ${JSON.stringify(liveFile)}, log = ${JSON.stringify(log)};
const live = () => JSON.parse(fs.readFileSync(liveFile, 'utf8'));
if (a[0] === 'agents') { console.log(JSON.stringify(live())); process.exit(0); }
fs.appendFileSync(log, JSON.stringify(a) + '\\n');
if (a.includes('--bg')) {
  fs.writeFileSync(${JSON.stringify(entered)}, 'entered');
  setTimeout(() => { const sid = a.includes('--session-id') ? a[a.indexOf('--session-id') + 1] : 'old-unrecorded-session';
    fs.writeFileSync(liveFile, JSON.stringify([...live(), { sessionId: sid, id: sid, name: a[a.indexOf('-n') + 1], cwd: process.cwd() }]));
    console.log('postbud started'); }, ${how === 'stdin-during-launch' ? 600 : 0});
} else if (a[0] === 'stop') {
  fs.writeFileSync(liveFile, JSON.stringify(live().filter(x => x.sessionId !== a[1] && x.id !== a[1] && x.name !== a[1])));
} else process.exit(2);
`, { mode: 0o755 });
    const key = randomBytes(32);
    json(join(gd, 'config.json'), { port: 0, tunnel: { mode: 'none' }, projectRoots: [gd], whiteboard: { controlBoard: false } });
    const control = (stopEpoch = 0) => json(join(gd, 'control.json'), signPayload(key, { seq: stopEpoch + 1, stopEpoch, remoteEnabled: !stopEpoch, terminalUntil: Date.now() + 60_000 }));
    control();
    const queue = new Bridge(gd);
    const qa = approved(`gateway-${how}-approved`, queue);
    const child = spawn(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server/remote/cli.js'),
      'serve', '--enable', '--control-stdin'], { env: { ...process.env, CMCP_REMOTE_DIR: gd, CMCP_POSTBUD_DIR: work, CMCP_CLAUDE_BIN: fakeClaude,
        CMCP_TEST_POSTBUD_REAL: '1', CMCP_TEST_POSTBUD_CMD: '', CMCP_POSTBUD_CHECK_MS: '250', CMCP_STATUS_IKON: '0',
        CMCP_STATE_DIR: join(gd, 'state'), PATH: `${gb}:${process.env.PATH}` }, stdio: ['pipe', 'ignore', 'pipe'] });
    children.push(child);
    let stderr = ''; child.stderr.on('data', d => { stderr += d; });
    child.stdin.write(key.toString('hex') + '\n');
    // 0.5.5 (staging 1/12 13.5x at load ~50: «launched=false» for stdin and SIGTERM): 8 s from the spawn was not enough for three node
    // starts in a row - the gateway, `cli.js bridge postbud start`, the stand-in claude. Waited for by state, step by step: the gateway
    // listens (its status.json carries its pid), it records the postbud it launches (postbudSessions, before --bg), the launch shows
    // (the list, or the stand-in entered). Each step has its own 60 s and ends at once if the gateway exits - a postbud that never
    // starts is still red, only later.
    const alive = () => child.exitCode === null && child.signalCode === null;
    const step = async (fn) => { const v = await until(() => fn() || (!alive() && 'exited'), 60_000); return v === 'exited' ? null : v; };
    const listening = await step(() => read(join(gd, 'status.json'))?.pid === child.pid);
    const launching = listening && await step(() => (read(join(gd, 'status.json'))?.postbudSessions || []).length > 0);
    const launched = launching && await step(() => how === 'stdin-during-launch' ? existsSync(entered) : read(liveFile, []).length > others.length);
    const recorded = read(join(gd, 'status.json'))?.postbudSessions || [];
    if (how === 'STOP') control(1);
    else if (how === 'SIGTERM') child.kill('SIGTERM');
    else child.stdin.end();
    const exited = await until(() => child.exitCode !== null || child.signalCode !== null);
    if (how === 'stdin-during-launch') await sleep(700); // also measure the old launcher after the gateway has exited
    const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [];
    const starts = calls.filter(a => a.includes('--bg')), stops = calls.filter(a => a[0] === 'stop');
    const own = starts[0]?.includes('--session-id') ? starts[0][starts[0].indexOf('--session-id') + 1] : null;
    const exact = !!own && recorded.some(r => r.sessionId === own) && stops.length > 0 && stops.every(a => a[1] === own);
    const survivors = JSON.stringify(read(liveFile)) === JSON.stringify(others);
    check(`gateway ${how} stops only recorded postbud`, launched && exited && child.exitCode === 0 && exact && survivors,
      `launched=${!!launched}, recorded=${recorded.length}, exactStop=${exact}, onlyUnrelatedRemain=${survivors}, exit=${child.exitCode}${launched ? '' : ', stderr=' + stderr.slice(0, 300)}`);
    if (how === 'STOP') check('gateway STOP revokes approval without any hook', queue.delivery(qa.d.id).status === 'failed' && queue.approval(qa.a.id).status === 'expired',
      `delivery=${queue.delivery(qa.d.id).status}, approval=${queue.approval(qa.a.id).status}`);
    queue.close();
  }
} catch (e) { check('no exception', false, e.stack); }
finally {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await until(() => child.signalCode !== null, 2000); }
  b.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(fails.length ? `DUMPET: ${fails.length}` : 'ALT BESTAAET: C-STOP');
process.exitCode = fails.length ? 1 : 0;
