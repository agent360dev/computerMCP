// Focused part of remote-gateway.mjs: real Control, RemoteTools, Jobs and Bridge.
// Only OS execution is substituted: jobs run a harmless Node fixture in their
// own process group. Bridge delivery uses the real reportDelivery/codexDeliver.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const base = mkdtempSync(join(process.env.TMPDIR || '/tmp', 'gw-gates-'));
process.env.TMPDIR = base;
for (const [key, dir] of Object.entries({ CMCP_REMOTE_DIR: 'remote', CMCP_STATE_DIR: 'state',
  CMCP_WHITEBOARD_DIR: 'whiteboard', CMCP_CLAUDE_PROJECTS: 'claude', CMCP_CODEX_SESSIONS: 'codex' })) {
  process.env[key] = join(base, dir); mkdirSync(process.env[key]);
}
process.env.CMCP_REMOTE_TEST = '1';
process.env.CMCP_REMOTE_KEYCHAIN = '0';
process.env.CMCP_STATUS_IKON = '0';
let jobs, bridge;
const cleanup = () => { jobs?.killAll(); bridge?.close(); bridge = null; rmSync(base, { recursive: true, force: true }); };
process.on('exit', cleanup);
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, () => process.exit(code));
const { Control, PATHS, signPayload, setGatewayIdentity } = await import('../mcp-server/remote/state.js');
const { RemoteTools } = await import('../mcp-server/remote/tools.js');
const { Jobs } = await import('../mcp-server/remote/jobs.js');
const { Bridge } = await import('../mcp-server/remote/bridge.js');
const { canonicalize, taskHash } = await import('../mcp-server/remote/tasks.js');
const fails = []; let checks = 0;
const check = (label, ok, detail = '') => {
  checks++; console.log(`${ok ? 'OK  ' : 'DUMP'} ${label}${detail ? ' - ' + detail : ''}`);
  if (!ok) fails.push(label);
};
const txt = r => (r.content || []).map(c => c.text || '').join('\n');
const refused = (r, reason) => r.isError === true && txt(r).startsWith('Refused') && reason.test(txt(r));
const READ = { clientId: 'client-read', scopes: ['read'], extra: { clientName: 'Same name' } };
const OWNER = { clientId: 'client-owner', scopes: ['read', 'execute'], extra: { clientName: 'Same name' } };
const OTHER = { ...OWNER, clientId: 'client-other' };
const key = randomBytes(32); let seq = 0;
const c = new Control({ key });
const poll = (over = {}, signed = true) => {
  const p = { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: Date.now() + 60_000,
    stopEpoch: 0, revokedClients: [], approvals: {}, ...over };
  writeFileSync(PATHS.control, JSON.stringify(signed ? signPayload(key, p) : { payload: Buffer.from(JSON.stringify(p)).toString('base64') }));
  return c.poll();
};
jobs = new Jobs();
// Preserve Jobs.start's ownership data, buffering, cancellation and process-group logic.
const start = jobs.start.bind(jobs);
jobs.start = opts => start({ ...opts, cmd: process.execPath,
  args: ['-e', 'console.log("fixture job output"); setInterval(() => {}, 1000)'], cwd: base,
  env: { PATH: process.env.PATH }, timeoutMs: 30_000 });
// Keep the real wait, but do not spend 15 seconds in each Codex delivery.
const wait = jobs.wait.bind(jobs);
jobs.wait = (job, ms) => wait(job, Math.min(ms, 25));
const screens = [], tasks = new Map();
const whiteboard = { task: async body => { screens.push(body); },
  taskGet: async id => ({ status: 200, json: tasks.get(id) }),
  taskStatus: async () => ({ status: 200, json: { ok: true } }) };
const rt = new RemoteTools({ control: c, jobs,
  whiteboard,
  status: { activity() {}, error() {} }, projects: { list: () => [], get: () => ({ name: 'fixture', path: base }) } });
const command = () => rt.call('terminal_run', { command: 'gateway-fixture', wait_seconds: 0 }, OWNER);

try {
  const on = poll();
  check('G0 signed Remote and Terminal enable the real gates', c.remoteEnabled && c.terminalOn()
    && on.some(e => e.type === 'remote-on') && on.some(e => e.type === 'terminal-on'));
  let count = jobs.map.size;
  const ro = await rt.call('terminal_run', { command: 'gateway-fixture', wait_seconds: 0 }, READ);
  check('G1 read-only call refuses execution before starting a job', refused(ro, /read-only/) && jobs.map.size === count, txt(ro).split('\n')[0]);
  const yes = await command();
  check('G1 calibration execute starts the same valid command', !yes.isError && jobs.map.size === count + 1);

  poll({ terminalUntil: 0 }); count = jobs.map.size;
  const off = await command();
  check('G2 Terminal off refuses execute before starting a job', refused(off, /Terminal access is switched off/) && jobs.map.size === count, txt(off).split('\n')[0]);
  poll();
  const remoteOff = poll({ remoteEnabled: false }, false);
  const blocked = await rt.call('projects_list', {}, READ);
  check('G3 unsigned Remote off disables calls and emits remote-off', !c.remoteEnabled && !c.terminalOn()
    && remoteOff.some(e => e.type === 'remote-off') && refused(blocked, /remote access is switched off/), txt(blocked));
  poll({}, false);
  check('G3 unsigned Remote on cannot reopen access', !c.remoteEnabled);
  poll();
  check('G3 signed Remote on reopens a read call', c.remoteEnabled && !(await rt.call('projects_list', {}, READ)).isError);

  const deadline = Date.now() + 5000;
  poll({ terminalUntil: 0 }); // A NEW grant: shortening an old one bypasses the grant assignment.
  poll({ terminalUntil: deadline });
  check('G4 signed Terminal deadline expires even without a new control file', c.terminalOn(deadline - 1)
    && !c.terminalOn(deadline) && !c.terminalOn(deadline + 1) && c.poll().length === 0, `deadline respected=${c.terminalUntil === deadline}`);
  const stop = poll({ stopEpoch: 1 }, false);
  check('G5 new unsigned STOP epoch emits stop exactly once', c.stopEpoch === 1
    && stop.filter(e => e.type === 'stop').length === 1 && c.poll().length === 0, `epoch=${c.stopEpoch}; events=${stop.map(e => e.type).join(',')}`);
  const repeated = poll({ stopEpoch: 1 }, false);
  check('G5 same STOP epoch is not replayed', !repeated.some(e => e.type === 'stop'));
  poll({ stopEpoch: 1 });

  // Same display name, different authenticated client IDs. Arguments cannot claim ownership.
  await command();
  const owned = [...jobs.map.values()].at(-1);
  check('G7 job creation binds the authenticated client ID', owned.clientId === OWNER.clientId);
  const args = { job_id: owned.id, wait_seconds: 0, clientId: OWNER.clientId };
  const foreignRead = await rt.call('job_status', args, OTHER);
  check('G7 other client cannot read a job with the same display name', refused(foreignRead, /another client/), txt(foreignRead).split('\n')[0]);
  const foreignCancel = await rt.call('job_cancel', args, OTHER);
  check('G7 other client cannot cancel a job with the same display name', refused(foreignCancel, /another client/)
    && !owned.cancelled && !owned.endedAt, txt(foreignCancel).split('\n')[0]);
  const anonymous = await rt.call('job_status', args, { scopes: ['execute'], extra: OWNER.extra });
  check('G7 missing client ID cannot read a job', refused(anonymous, /another client/));
  const theirs = await rt.call('jobs_list', {}, OTHER), mine = await rt.call('jobs_list', {}, OWNER);
  check('G7 job list contains only this clients jobs', !txt(theirs).includes(owned.id) && txt(mine).includes(owned.id));
  const ownRead = await rt.call('job_status', args, { ...OWNER, extra: { clientName: 'Renamed' } });
  check('G7 owner can follow its job after a display-name change', !ownRead.isError && txt(ownRead).includes(owned.id));
  const ownCancel = await rt.call('job_cancel', args, OWNER);
  check('G7 owner can cancel its job', !ownCancel.isError && /Cancelled/.test(txt(ownCancel)) && owned.cancelled);

  // Exercise all three producers. which() finds only fixture binaries; Jobs.start
  // above substitutes the OS command, so no installed agent or shell is invoked.
  const bin = join(base, 'bin'); mkdirSync(bin);
  for (const name of ['claude', 'codex', 'tungt']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
  for (const name of ['claude_code_run', 'codex_run']) {
    const n = jobs.map.size;
    const r = await rt.call(name, { project: 'fixture', prompt: 'fixture', wait_seconds: 0 }, OWNER);
    const created = [...jobs.map.values()].at(-1);
    check(`G7 ${name} binds the authenticated client ID`, !r.isError && jobs.map.size === n + 1 && created.clientId === OWNER.clientId);
  }

  // The gateway acknowledges the STOP epoch before accepting fresh bridge work.
  const identity = { pid: process.pid, panelPid: process.ppid, runId: 'gate-fixture' };
  setGatewayIdentity(identity);
  writeFileSync(PATHS.status, JSON.stringify({ ...identity, remoteEnabled: true, stopEpochSeen: 1 }));
  bridge = new Bridge(); rt._bridge = bridge;
  const sid = '11111111-aaaa-4bbb-8ccc-000000000001';
  bridge.register({ agent: 'codex', sessionId: sid, label: 'fixture', cwd: base });
  const deliveries = () => bridge.db.prepare('SELECT count(*) AS n FROM deliveries').get().n;
  const send = { session_id: sid, instruction: 'fixture instruction', wait_seconds: 0 };
  const noScope = await rt.call('bridge_send', send, { ...READ, scopes: [] });
  const readSend = await rt.call('bridge_send', send, READ);
  check('G8 bridge_send without execute refuses before writing a delivery', refused(noScope, /read-only/)
    && refused(readSend, /read-only/) && deliveries() === 0, `deliveries=${deliveries()}; ${txt(readSend).split('\n')[0]}`);
  const beforeSend = jobs.map.size;
  const sent = await rt.call('bridge_send', send, OWNER);
  check('G8 calibration execute writes one delivery to the requested session', !sent.isError && deliveries() === 1
    && bridge.db.prepare('SELECT session_id FROM deliveries').get().session_id === sid, txt(sent).split('\n')[0]);

  async function bridgeOwner(label, result, previousSize) {
    const job = [...jobs.map.values()].at(-1);
    check(`I1 ${label}: real Codex bridge job belongs to caller`, !result.isError && jobs.map.size === previousSize + 1
      && job.clientId === OWNER.clientId && txt(result).includes(job.id), txt(result).split('\n')[0]);
    const a = { job_id: job.id, wait_seconds: 0 };
    const status = await rt.call('job_status', a, OWNER), list = await rt.call('jobs_list', {}, OWNER);
    check(`I1 ${label}: owner can follow and list bridge job`, !status.isError && txt(status).includes(job.id) && txt(list).includes(job.id));
    const foreign = await rt.call('job_cancel', a, OTHER);
    check(`I1 ${label}: other client cannot stop bridge job`, refused(foreign, /another client/) && !job.cancelled);
    const cancel = await rt.call('job_cancel', a, OWNER);
    check(`I1 ${label}: owner can stop bridge job`, !cancel.isError && job.cancelled);
    // Cleanup even when a mutation denies its owner access.
    jobs.cancel(job.id); await wait(job, 5000);
  }
  await bridgeOwner('bridge_send', sent, beforeSend);
  // reportDelivery has a separate branch for retrying a queued duplicate.
  bridge.send({ sessionId: sid, instruction: 'retry pending' });
  let before = jobs.map.size;
  await bridgeOwner('bridge_send retry', await rt.call('bridge_send', { ...send, instruction: 'retry pending' }, OWNER), before);
  for (const approval of [false, true]) {
    const item = bridge.enqueue({ agent: 'codex', sessionId: sid, body: 'Decide ' + approval }).item;
    const apr = approval ? bridge.requestApproval({ sessionId: sid, itemId: item.id, action: 'Fixture action', risk: 'low' }) : null;
    const presentation = bridge.present().item;
    before = jobs.map.size;
    const result = await rt.call('bridge_decide', { presentation_id: presentation.presentation_id, decision: 'approve', instruction: 'Ordinary approval',
      ...(apr ? { approval_id: apr.id, action_sha: apr.action_sha.slice(0, 12), words: 'ja til fixture' } : {}) }, OWNER);
    await bridgeOwner(approval ? 'bridge_decide request' : 'bridge_decide', result, before);
  }
  const task = { v: 1, board: 'b_0123456789ab', task_id: 't_000000000101', title: 'Fixture task', text: 'Fixture instruction', target_session: sid,
    artifact: { id: 'a_fedcba987654', commit: '0123456789abcdef0123456789abcdef01234567' }, decisions: [], accept: ['Fixture done'] };
  const canonical = canonicalize(task), hash = taskHash(canonical);
  tasks.set(task.task_id, { canonical, task_hash: hash, valid: true });
  const asked = await rt.call('task_send', { task_id: task.task_id }, OWNER);
  const apr = bridge.db.prepare('SELECT * FROM approvals WHERE task_id = ?').get(task.task_id);
  check('I1 task_send approval is prepared through real dispatcher', !asked.isError && !!apr, txt(asked).split('\n')[0]);
  before = jobs.map.size;
  const taskResult = await rt.call('task_send', { task_id: task.task_id, approval_id: apr?.id, action_sha: hash.slice(0, 12), decision: 'approve', words: 'ja til fixture' }, OWNER);
  await bridgeOwner('task_send', taskResult, before);

  // Finished fixture records exercise actual selection/output without 40 processes.
  const displayJobs = new Jobs(); rt.rt.jobs = displayJobs;
  const record = (id, owner, at) => {
    const j = { id, clientId: owner, kind: 'terminal', summary: id, head: id + ' output', tail: '', dropped: 0, startedAt: at, endedAt: at + 1, exitCode: 0 };
    displayJobs.map.set(id, j); return j;
  };
  try {
    record('mine-old', OWNER.clientId, 10); record('mine-new', OWNER.clientId, 20);
    record('foreign-newest', OTHER.clientId, 30);
    const n = screens.length;
    const foreign = await rt.call('display_show_task', { job_id: 'foreign-newest', clientId: OTHER.clientId }, OWNER);
    const anonymous = await rt.call('display_show_task', { job_id: 'foreign-newest' }, { scopes: ['execute'] });
    check('I3 TV refuses foreign and anonymous access before pushing output', refused(foreign, /another client/)
      && refused(anonymous, /another client/) && screens.length === n);
    const mine = await rt.call('display_show_task', {}, OWNER);
    check('I3 TV without id selects callers newest job', !mine.isError && screens.length === n + 1 && screens.at(-1).title === 'mine-new');
    const explicit = await rt.call('display_show_task', { job_id: 'mine-old' }, OWNER);
    check('I3 TV owner can select an older job explicitly', !explicit.isError && screens.at(-1).title === 'mine-old');
    const empty = await rt.call('display_show_task', {}, { ...OWNER, clientId: 'empty-client' });
    check('I3 TV without own jobs refuses without exposing other jobs', refused(empty, /no job/) && screens.length === n + 2);
    displayJobs.map.clear();
    for (let i = 0; i < 25; i++) record('own-' + i, OWNER.clientId, i);
    for (let i = 0; i < 20; i++) record('other-' + i, OTHER.clientId, 100 + i);
    const listed = txt(await rt.call('jobs_list', {}, OWNER)).split('\n').map(l => l.split(' · ')[0]);
    check('I6 jobs_list returns owners last 20 before global truncation', JSON.stringify(listed) === JSON.stringify(Array.from({ length: 20 }, (_, i) => 'own-' + (i + 5))), listed.join(','));
    check('I6 local status still returns global last 20', displayJobs.statusList().length === 20 && displayJobs.statusList().every(j => j.id.startsWith('other-')));
    check('I6 anonymous list contains no jobs', txt(await rt.call('jobs_list', {}, { scopes: ['execute'] })) === 'No jobs.');
  } finally { rt.rt.jobs = jobs; }

  // ---------- G9 (#1289, «individuelt styrede tilladelser»): Terminal access is the CALLER's own ----------
  // The real RemoteTools with the real Control: one platform (OWNER) has its own end; another (OTHER, execute scope too) has
  // none - while the Mac's «any platform» says on. Every gate asks the caller, never «some platform has it».
  {
    poll({ terminalUntil: 0, terminalByClient: { [OWNER.clientId]: Date.now() + 60_000 } });
    const n = jobs.map.size;
    const theirs = await rt.call('terminal_run', { command: 'gateway-fixture', wait_seconds: 0 }, OTHER);
    check('G9 #1289: a platform without its own Terminal access is refused while another platform has it - no job starts',
      refused(theirs, /Terminal access is switched off/) && /per platform/.test(txt(theirs)) && jobs.map.size === n && c.terminalOn() && !c.terminalOnFor(OTHER.clientId),
      txt(theirs).split('\n')[0]);
    const mine = await rt.call('terminal_run', { command: 'gateway-fixture', wait_seconds: 0 }, OWNER);
    check('G9 ...calibration: the platform with its own Terminal access starts the same command', !mine.isError && jobs.map.size === n + 1, txt(mine).split('\n')[0]);
    const job = [...jobs.map.values()].at(-1); jobs.cancel(job.id); await wait(job, 5000);
    const sOther = txt(await rt.call('computer_mcp_status', {}, OTHER)), sMine = txt(await rt.call('computer_mcp_status', {}, OWNER));
    check('G9 ...computer_mcp_status says each caller its OWN Terminal access', /"terminal_access":\s*"off"/.test(sOther) && /"terminal_access":\s*"on until /.test(sMine),
      `${sOther.match(/"terminal_access":\s*"[^"]*"/)?.[0]} / ${sMine.match(/"terminal_access":\s*"[^"]*"/)?.[0]}`);
    bridge.enqueue({ agent: 'codex', sessionId: sid, body: 'G9 decide' });
    const pres = bridge.present().item;
    const dec = await rt.call('bridge_decide', { presentation_id: pres.presentation_id, decision: 'approve', instruction: 'G9 instruction' }, OTHER);
    check('G9 ...bridge_decide «approve» from a platform without its own Terminal access is refused (an instruction to an agent runs code)',
      refused(dec, /Terminal access is switched off/), txt(dec).split('\n')[0]);
    poll();                                            // back to the shared form for anything after
  }
} finally {
  jobs.killAll();
  await Promise.all([...jobs.map.values()].map(j => j.endedAt ? null : new Promise(resolve => j.child.once('exit', resolve))));
  cleanup();
}
console.log(`${checks - fails.length}/${checks} gateway gate checks passed`);
process.exitCode = fails.length ? 1 : 0;
