// The panel's overview against the REAL ports (review skive 1-3 #5, 19/11-2026). remote-panel-overview.mjs checks the rules
// the overview writes down; this one checks that they are the rules the gateway enforces: for each chat, `cli.js overview
// --json` (its own process, as the panel runs it) says «må sende» / «må vække», and then RemoteTools.call('bridge_send') - the
// very gate ChatGPT passes (call(): Remote, scope, Terminal; bridge_send; bridge.js send(); reportDelivery; codexDeliver) - is
// asked to do it. The two must agree, chat by chat.
//   P1 registered Claude chat, idle, no mod, no postbud  send yes / wake no («NOT activated»)
//   P2 registered Claude chat, working                   send yes / wake yes (takes it when its turn ends)
//   P3 open chat that is NOT registered                  send no / wake no
//   P4 Terminal access off                               send no / wake no, for every chat
//   P5 Codex chat open in a window                       send no / wake no (codexDeliver refuses) - and it stands as active
//   P6 the same, registered WITHOUT its rollout          codexDeliver finds it with findTranscript and refuses: so must the overview
//   P7 read-only connection; 5 instructions waiting      send no / wake no
// Red on 453a6da (P5/P6: the overview said «må sende» while the gate refused), green after the fix.
//
// Isolated: CMCP_REMOTE_DIR, CMCP_STATE_DIR, CMCP_CODEX_SESSIONS, CMCP_CLAUDE_PROJECTS in a fresh temp folder; a stand-in for
// `claude agents --json`; status.json names this test as the gateway (no port is opened or contacted). A pre-flight aborts
// (exit 2) if any of them could point at the live state. Nothing is started: the Codex chats are held open by a `sleep`, and
// the jobs stand-in throws if the gateway ever tried to start an agent.
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'povp-')));
const DIR = join(BASE, 'remote'), STATE = join(BASE, 'state'), CODEX = join(BASE, 'codex'), CLAUDE = join(BASE, 'claude-projects', 'p');
for (const d of [DIR, join(STATE, 'laase'), join(CODEX, '2026', '11', '19'), CLAUDE]) mkdirSync(d, { recursive: true });
Object.assign(process.env, { CMCP_REMOTE_DIR: DIR, CMCP_STATE_DIR: STATE, CMCP_CODEX_SESSIONS: CODEX, CMCP_CLAUDE_PROJECTS: join(BASE, 'claude-projects'),
  CMCP_REMOTE_TEST: '1', CMCP_TEST_SEND_WAIT: '0' });
delete process.env.CMCP_MODE; delete process.env.CMCP_BACKGROUND;
const live0 = join(homedir(), '.local', 'state', 'computer-mcp');
if (![DIR, STATE, CODEX].every(p => p.startsWith(BASE)) || [DIR, STATE].some(p => p.startsWith(live0))) { console.error('pre-flight: not isolated - aborting'); process.exit(2); }

const { Bridge, heldOpenBy, findTranscript } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { RemoteTools } = await import(join(ROOT, 'mcp-server', 'remote', 'tools.js'));
const { DIR: STATE_DIR } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
if (STATE_DIR !== DIR) { console.error(`pre-flight: state.js uses ${STATE_DIR} - aborting`); process.exit(2); }

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const NOW = Date.now();
const id = (n) => `${String(n).repeat(8).slice(0, 8)}-aaaa-4bbb-8ccc-00000000000${n}`;
const S = { idle: id(1), busy: id(2), full: id(3), codex: id(4), cxnotx: id(5) };
const UNREG = 'ffffffff-aaaa-4bbb-8ccc-000000000099';

// ---------- the queue and the conversations ----------
const b = new Bridge(DIR);
const tx = (k) => { const f = join(CLAUDE, `${S[k]}.jsonl`); writeFileSync(f, JSON.stringify({ type: 'user', sessionId: S[k], cwd: BASE, message: { content: 'prøve' } }) + '\n'); return f; };
const rollout = (k) => { const f = join(CODEX, '2026', '11', '19', `rollout-2026-11-19T10-00-00-${S[k]}.jsonl`);
  writeFileSync(f, JSON.stringify({ type: 'session_meta', payload: { id: S[k], cwd: BASE } }) + '\n'); return f; };
for (const k of ['idle', 'busy', 'full']) b.register({ agent: 'claude', sessionId: S[k], label: `chat-${k}`, cwd: BASE, transcript: tx(k), waitMinutes: 0 });
const RX = rollout('codex'), RXN = rollout('cxnotx');
b.register({ agent: 'codex', sessionId: S.codex, label: 'chat-codex', cwd: BASE, transcript: RX, waitMinutes: 0 });
b.register({ agent: 'codex', sessionId: S.cxnotx, label: 'chat-cxnotx', cwd: BASE, transcript: null, waitMinutes: 0 });   // codexDeliver: findTranscript
for (let i = 0; i < 5; i++) b.send({ sessionId: S.full, instruction: `venter nr ${i}` });
const live = [{ sessionId: S.idle, pid: 61, kind: 'interactive', status: 'idle' }, { sessionId: S.busy, pid: 62, kind: 'interactive', status: 'busy' },
  { sessionId: S.full, pid: 63, kind: 'interactive', status: 'idle' }, { sessionId: UNREG, pid: 64, kind: 'interactive', status: 'idle', name: 'uregistreret-chat' }];
const claudeBin = join(BASE, 'claude'); writeFileSync(claudeBin, `#!/bin/sh\necho '${JSON.stringify(live)}'\n`); chmodSync(claudeBin, 0o755);
process.env.CMCP_CLAUDE_BIN = claudeBin;
writeFileSync(join(DIR, 'config.json'), JSON.stringify({ postbud: { onDemand: false } }));   // the same postbud rule on both sides

// the two Codex chats are «open in a window»: a process holds both rollouts open, as the IDE's codex does (measured 8/11)
const holder = spawn('/bin/sh', ['-c', 'exec 3<"$1" 4<"$2"; exec /bin/sleep 120', 'sh', RX, RXN], { stdio: 'ignore' });
let held = []; for (let i = 0; i < 40 && !(held = heldOpenBy(RX)).length; i++) await new Promise(r => setTimeout(r, 100));
check('setup: both Codex rollouts are held open by another process (lsof), and findTranscript finds the unregistered rollout',
  held.includes(holder.pid) && heldOpenBy(RXN).includes(holder.pid) && findTranscript('codex', S.cxnotx) === RXN, JSON.stringify({ held, holder: holder.pid, found: findTranscript('codex', S.cxnotx) }));

// ---------- the overview, as the panel runs it: its own node process ----------
const status = (o) => writeFileSync(join(DIR, 'status.json'), JSON.stringify({ pid: process.pid, panelPid: process.ppid, runId: 'povp', port: 47999,
  remoteEnabled: true, heartbeatAt: Date.now(), terminalUntil: Date.now() + 3600_000, clients: [{ name: 'ChatGPT', scopes: ['read', 'execute'] }], ...o }));
const overview = (o = {}) => {
  status(o);
  const out = execFileSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'overview', '--json'], { env: process.env, encoding: 'utf8', timeout: 60_000 });
  return JSON.parse(out);
};
const ovOn = overview(), ovOff = overview({ terminalUntil: 0 }), ovRO = overview({ clients: [{ name: 'ChatGPT', scopes: ['read'] }] });
status({});
const row = (ov, sid) => ov.chats.list.find(c => c.session === sid);
check('the overview lists every chat (5 registered + the unregistered open one) with Remote up',
  ovOn.chats.remote.up === true && ['idle', 'busy', 'full', 'codex', 'cxnotx'].every(k => row(ovOn, S[k])?.registered === true) && row(ovOn, UNREG)?.registered === false,
  ovOn.chats.list.map(c => `${c.chat}:${c.registered}`).join(','));

// ---------- the real gate ----------
const tools = (terminal) => new RemoteTools({
  control: { remoteEnabled: true, terminalOn: () => terminal, /* #1289 */ terminalOnFor() { return this.terminalOn(); }, terminalUntilFor() { return this.terminalUntil; }, terminalUntil: terminal ? Date.now() + 3600_000 : 0, revokedClients: [] },
  projects: { list: () => [] }, status: { error() {}, activity() {}, set() {}, s: {} }, postbud: { onDemand: false }, version: 't',
  jobs: { start() { throw new Error('test: the gateway tried to start an agent'); }, wait: async () => {}, running: () => [] } });
const AUTH = { scopes: ['read', 'execute'], clientId: 'povp-client', extra: { clientName: 'ChatGPT' } };
let n = 0;
const send = async (t, sid, auth = AUTH) => {
  const r = await t.call('bridge_send', { session_id: sid, instruction: `prøve-instruktion ${++n} (#871 povp)`, wait_seconds: 0 }, auth);
  const said = (r.content || []).map(c => c.text || '').join('\n');
  const refused = !!r.isError;
  return { refused, sent: !refused, woke: !refused && !/NOT activated/.test(said), said };
};
const agree = (label, ov, sid, port) => {
  const m = row(ov, sid)?.may;
  check(`${label}: overview «må sende» = ${m?.send.ok} (${m?.send.rule}), the gate ${port.sent ? 'sent it' : 'refused it'}`, m && m.send.ok === port.sent, port.said.split('\n')[0]);
  check(`${label}: overview «må vække» = ${m?.wake.ok} (${m?.wake.rule}), the gate ${port.woke ? 'woke it / it takes it' : 'did not wake it'}`, m && m.wake.ok === port.woke, port.said.split('\n').slice(-2).join(' | '));
};

// gates that refuse BEFORE anything is queued first, so the queue is the same as when the overview was read
const tOff = tools(false);
for (const k of ['idle', 'codex']) agree(`P4 Terminal off, chat-${k}`, ovOff, S[k], await send(tOff, S[k]));
agree('P4 Terminal off, unregistered chat', ovOff, UNREG, await send(tOff, UNREG));
const tOn = tools(true);
agree('P7 read-only connection, chat-idle', ovRO, S.idle, await send(tOn, S.idle, { ...AUTH, scopes: ['read'] }));
agree('P7 5 instructions already waiting, chat-full', ovOn, S.full, await send(tOn, S.full));
agree('P3 open chat NOT registered', ovOn, UNREG, await send(tOn, UNREG));
const p5 = await send(tOn, S.codex);
agree('P5 Codex chat open in a window', ovOn, S.codex, p5);
check('P5 ...the gate\'s reason is «open in a window», and the overview calls that chat ACTIVE (never «inaktiv» beside it)',
  /open in a window/.test(p5.said) && row(ovOn, S.codex).active === true && row(ovOn, S.codex).may.send.rule === 'codex-open', JSON.stringify({ active: row(ovOn, S.codex).active, said: p5.said.slice(0, 120) }));
const p6 = await send(tOn, S.cxnotx);
agree('P6 Codex chat open, registered without its rollout', ovOn, S.cxnotx, p6);
check('P6 ...refused for the same reason, found through findTranscript', /open in a window/.test(p6.said) && row(ovOn, S.cxnotx).active === true, p6.said.slice(0, 120));
agree('P1 registered Claude chat, idle, no mod, no postbud', ovOn, S.idle, await send(tOn, S.idle));
agree('P2 registered Claude chat, working', ovOn, S.busy, await send(tOn, S.busy));
// P1b (review R10 BØR 1, 9/12): the postbud start bridge_send asked for met the queue's lock (the gateway's kick failed closed and remembered it) -
// the reply says that the queue was busy and the round tries again, never «nothing can start it» (T3); nothing is woken, as in P1
const tLocked = tools(true); tLocked.rt.kickPostbud = () => false; tLocked.rt.postbudDeferred = () => true;
const p1b = await send(tLocked, S.idle);
check('P1b registered Claude chat, idle, the postbud start met the queue\'s lock: sent, not woken, and the reply says the queue was busy and the round tries again - not «nothing can start it»',
  p1b.sent && !p1b.woke && /NOT activated yet: the queue was busy/.test(p1b.said) && /tries again within about 2 min/.test(p1b.said) && !/nothing can start/.test(p1b.said), p1b.said.split('\n').slice(-2).join(' | '));
check('nothing was started: no Codex delivery was handed over, no job ran', b.db.prepare("SELECT COUNT(*) n FROM deliveries WHERE session_id IN (?, ?) AND status NOT IN ('failed')").get(S.codex, S.cxnotx).n === 0);

holder.kill();
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
