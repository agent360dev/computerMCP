// The postbud on demand (8/11, delivery #88), through the REAL gateway on loopback. Claude closes idle background sessions
// when memory is low (measured 09.59), and then nothing woke idle or closed chats. With config.json postbud.onDemand the
// gateway starts the postbud again when an approved instruction waits for such a chat. Here the start command is a stub
// that only writes a line (CMCP_TEST_POSTBUD_CMD, honoured only in a test run): no Claude session is started.
// C + K1 (#722, review F5): the gateway's log says "started on demand" only when the start command's output is the CLI's
// own success line ("postbud started in <folder> - it checked the queue"). Only "postbud already running" confirms an
// existing postbud; a silent exit 0 during shutdown confirms neither. Exercise all three outputs through the gateway.
import { testRuntime } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, chmodSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const runtime = testRuntime('cmr-pb-'), { spawn } = runtime;
const REMOTE_DIR = runtime.dirs.remote;
process.env.CMCP_REMOTE_DIR = REMOTE_DIR;
const { signPayload, readJSON, PATHS, remoteStopEpoch } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 220) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return null; };

const BIN = runtime.dirs.bin, STARTS = join(BIN, 'starts.txt'), LIVE = join(BIN, 'live.json'), OUTPUT = join(BIN, 'output.txt');
writeFileSync(join(BIN, 'claude'), `#!/bin/sh\nif [ "$1" = agents ]; then cat ${JSON.stringify(LIVE)}; exit 0; fi\necho "[]"\n`);
writeFileSync(join(BIN, 'postbud-start'), `#!/bin/sh\necho started >> ${JSON.stringify(STARTS)}\ncat ${JSON.stringify(OUTPUT)}\n`);
const started = `postbud started in ${join(BIN, 'work')} - it checked the queue (stub)\n`;
writeFileSync(OUTPUT, started);
chmodSync(join(BIN, 'claude'), 0o755); chmodSync(join(BIN, 'postbud-start'), 0o755);
writeFileSync(LIVE, '[]');                                      // no chat is open: a registered chat counts as closed
const KEY = randomBytes(32);
const ENV = { ...process.env, CMCP_REMOTE_DIR: REMOTE_DIR, CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST: '1', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'),
  CMCP_STATE_DIR: runtime.dirs.state, CMCP_STATUS_IKON: '0', CMCP_TEST_POSTBUD_CMD: join(BIN, 'postbud-start'), CMCP_POSTBUD_CHECK_MS: '400', PATH: `${BIN}:${process.env.PATH}` };
let seq = 1, savedTerminal = 0;
const control = (terminalUntil) => { savedTerminal = terminalUntil; return writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil, stopEpoch: remoteStopEpoch(), revokedClients: [], approvals: {} }))); };
control(Date.now() + 3600_000);
const config = (extra) => writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [REMOTE_DIR], ...extra }));
async function run(extra, prep, ms = 2500) {
  config(extra);
  try { rmSync(STARTS, { force: true }); rmSync(PATHS.status, { force: true }); } catch { /* none */ }
  const b = new Bridge(); try { prep?.(b); } finally { b.close(); }
  control(savedTerminal); // A new signed panel yes after the previous close.
  const child = spawn(process.execPath, [join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'ignore', 'pipe'] });
  try {
    const st = await until(() => { const s = readJSON(PATHS.status); return s?.pid === child.pid && s.port ? s : null; }, 120_000);   // a loaded Mac took ~28 s to a status (remote-postbud-zombie, 19/11); 23/11 >20 s at load 45
    if (!st) throw new Error('gateway did not start');
    await sleep(ms);
  } finally { await runtime.stop(child); }
  return existsSync(STARTS) ? readFileSync(STARTS, 'utf8').trim().split('\n').filter(Boolean).length : 0;
}
const SID = 'c0c0c0c0-aaaa-4bbb-8ccc-0000000000c0';
let D = null;
const waiting = (b) => { b.db.prepare("UPDATE orchestration SET at = 0 WHERE k = 'postbud'").run(); b.register({ agent: 'claude', sessionId: SID, label: 'sovende chat', waitMinutes: 0 }); for (const d of b.db.prepare("SELECT id FROM deliveries WHERE status = 'pending'").all()) b.fail(d.id, 'reset'); D = b.send({ sessionId: SID, instruction: 'Ordre til en lukket chat.', repeat: true }); };
try {
  const cli = readFileSync(join(ROOT, 'mcp-server/remote/cli.js'), 'utf8');
  const exits = [...cli.matchAll(/if \((?:!checked && )?shutdown\(\)\)\s*\{([^}]*?)process\.exit\(0\);\s*\}/g)];
  check('M CLI: all three shutdown exits synchronously explain why nothing was confirmed', exits.length === 3
    && exits.every(([, body]) => /fs\.writeSync\(1, 'postbud (?:not started|start interrupted): the gateway is shutting down/.test(body))
    && exits.slice(0, 2).every(([, body]) => /nothing started/.test(body))
    && /not counted as a failed start/.test(exits[2]?.[1] || ''));
  check('M CLI: interrupted wait exits before logging or counting a failed start',
    cli.indexOf('if (!checked && shutdown())') < cli.indexOf('console.log(checked ?')
    && cli.indexOf('if (!checked && shutdown())') < cli.indexOf('if (!checked) { b.postbudStartFailed'));
  // #152 (the owner's standard, 8/11): on demand is the DEFAULT - an approved instruction activates its chat; config can turn it off
  const off = await run({ postbud: { onDemand: false } }, waiting);
  check('config postbud.onDemand false: with an instruction waiting for a closed chat and no postbud, the gateway starts nothing', off === 0, off);
  const dflt = await run({}, waiting);
  check('#152 default ON: with no config, the gateway starts the postbud for the waiting instruction', dflt === 1, dflt);
  const on = await run({ postbud: { onDemand: true } }, waiting);
  const act = readFileSync(PATHS.activity, 'utf8');
  check('ON: the gateway starts the postbud ONCE (not every check) and logs which instruction waited for which chat',
    on === 1 && new RegExp(`started on demand - #${D.id} \\(sovende chat\\) waited`).test(act), `${on} start(s)`);
  const outcome = () => readFileSync(PATHS.activity, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    .filter(row => row.tool === 'postbud' && row.detail?.includes(`- #${D.id} (sovende chat) waited:`));
  writeFileSync(OUTPUT, '');
  const silent = await run({ postbud: { onDemand: true } }, waiting), silentLog = outcome();
  check('M gateway: silent exit 0 confirms no start and never says checks the queue', silent === 1 && silentLog.length === 1
    && silentLog[0].outcome === 'ok' && /no start confirmed \(the gateway is shutting down\)/.test(silentLog[0].detail)
    && !/checks the queue|started on demand/.test(silentLog[0].detail), JSON.stringify(silentLog));
  writeFileSync(OUTPUT, 'postbud already running (x) - it checked the queue within 120 s\n');
  const running = await run({ postbud: { onDemand: true } }, waiting), runningLog = outcome();
  check('M gateway: already-running exit 0 confirms a postbud checks the queue', running === 1 && runningLog.length === 1
    && runningLog[0].outcome === 'ok' && runningLog[0].detail.startsWith('no start needed (a postbud checks the queue)'), JSON.stringify(runningLog));
  writeFileSync(OUTPUT, started);
  const alive = await run({ postbud: { onDemand: true } }, (b) => { waiting(b); b.postbudBeat(); });
  check('ON: a heartbeat without a live owned postbud cannot suppress replacement', alive === 1, alive);
  const stopped = await run({ postbud: { onDemand: true } }, (b) => { waiting(b); writeFileSync(join(REMOTE_DIR, 'postbud-off'), 'x'); });
  check('ON, but the owner stopped the postbud (marker postbud-off): nothing is started', stopped === 0, stopped);
  rmSync(join(REMOTE_DIR, 'postbud-off'), { force: true });
  const busy = await run({ postbud: { onDemand: true } }, (b) => { waiting(b); writeFileSync(LIVE, JSON.stringify([{ pid: 9, sessionId: SID, name: 'x', kind: 'interactive', status: 'busy' }])); });
  check('ON, but the chat is working: nothing is started (it takes the instruction when its turn ends)', busy === 0, busy);
  writeFileSync(LIVE, '[]');
  control(0);
  const termOff = await run({ postbud: { onDemand: true } }, waiting);
  check('ON, but Terminal access is off: nothing is started (review #5 - Computer MCP starts nothing then)', termOff === 0, termOff);
  control(Date.now() + 3600_000);
  const none = await run({ postbud: { onDemand: true } }, (b) => { for (const d of b.db.prepare("SELECT id FROM deliveries WHERE status = 'pending'").all()) b.fail(d.id, 'reset'); });
  check('ON, but nothing waits: nothing is started', none === 0, none);
} catch (e) { check('no exception', false, e.stack); }
finally { runtime.close(); }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK');
process.exit(fails.length ? 1 : 0);
