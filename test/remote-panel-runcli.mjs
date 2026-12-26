// The panel's runCLI read path (review skive 1-3 #1, 19/11-2026). runCLI read the child's stdout only when it had exited -
// and a child that writes more than a pipe holds (64 KB) never exits until someone reads: the panel stood «busy» for good and
// left a node process behind. The overview is ~46 KB today (39 registered + 12 open chats); the limit was ~75-80 chats.
//
// The panel's own remote-panel/Sources/ProcessRun.swift (runProcess - what runCLI and runCLIResult call) is compiled into a
// small command-line harness (test/remote-panel-runcli-harness.swift) and measured:
//   R1 the REAL `cli.js overview --json` against a temp queue with 400 registered chats: > 200 KB, all of it back, valid JSON
//   R2 300 KB on stdout AND 300 KB on stderr at once: both drained, the answer comes
//   R3 a child that never ends: answered at the time limit with an error, the child is gone (terminate)
//   R4 a child that ignores SIGTERM: killed 2 s later
//   R5 non-zero exit: the status and stderr's last line; R6 an exe that cannot start: an error, never no answer
//   every case: `done` exactly once (the caller's «busy» is cleared by it)
// Isolated: CMCP_REMOTE_DIR/CMCP_STATE_DIR in a fresh temp folder, a stand-in for `claude agents --json`. No panel, no port.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the panel's Danish texts (English: test/i18n-panel.mjs)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'prc-')));
const DIR = join(BASE, 'remote'), STATE = join(BASE, 'state');
mkdirSync(DIR, { recursive: true }); mkdirSync(join(STATE, 'laase'), { recursive: true });
Object.assign(process.env, { CMCP_REMOTE_DIR: DIR, CMCP_STATE_DIR: STATE, CMCP_CODEX_SESSIONS: join(BASE, 'codex'), CMCP_CLAUDE_PROJECTS: join(BASE, 'cp') });
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// ---------- the harness: the panel's ProcessRun.swift, nothing copied ----------
const H = join(BASE, 'runcli-harness');
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
  '-o', H, join(ROOT, 'remote-panel', 'Sources', 'ProcessRun.swift'), join(ROOT, 'remote-panel', 'Sources', 'I18n.swift'), join(ROOT, 'test', 'remote-panel-runcli-harness.swift')], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 300_000 });
const run = (timeout, exe, args, env = {}) => {
  let out = '';
  try { out = execFileSync(H, [String(timeout), exe, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: (timeout + 20) * 1000 }); }
  catch (e) { out = String(e.stdout || ''); }   // exit 3 = no answer: {"answered":false}
  try { return JSON.parse(out.trim().split('\n').pop()); } catch { return { answered: false, raw: out.slice(0, 200) }; }
};
const NODE = process.execPath;

// ---------- R1: the real CLI, > 200 KB ----------
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const b = new Bridge(DIR);
for (let i = 0; i < 400; i++) b.register({ agent: 'claude', sessionId: `${String(i).padStart(8, '0')}-aaaa-4bbb-8ccc-${String(i).padStart(12, '0')}`, label: `en-chat-med-et-langt-navn-nummer-${i}`, waitMinutes: 0 });
b.close?.();
const bin = join(BASE, 'claude'); writeFileSync(bin, '#!/bin/sh\necho "[]"\n'); chmodSync(bin, 0o755);
writeFileSync(join(DIR, 'status.json'), JSON.stringify({ pid: process.pid, panelPid: process.ppid, runId: 'prc', port: 47998, remoteEnabled: true, heartbeatAt: Date.now(),
  terminalUntil: Date.now() + 3600_000, clients: [{ name: 'ChatGPT', scopes: ['read', 'execute'] }] }));
const OUT = join(BASE, 'overview.json');
const r1 = run(20, NODE, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'overview', '--json'], { CMCP_CLAUDE_BIN: bin, CMCP_HARNESS_OUT: OUT });
let j = null; try { j = JSON.parse(readFileSync(OUT, 'utf8')); } catch { /* not JSON */ }
check('R1 cli.js overview --json with 400 chats writes > 200 KB, and runProcess hands ALL of it back (valid JSON, 400 chats), exit 0, no error',
  r1.answered && r1.bytes > 200_000 && r1.status === 0 && r1.error === null && j?.chats?.list?.length === 400, JSON.stringify({ ...r1, head: undefined, chats: j?.chats?.list?.length }));
check('R1 ...well before the time limit, and done was called exactly once', r1.ms < 15_000 && r1.calls === 1, `${r1.ms} ms, ${r1.calls} call(s)`);

// ---------- R2: both pipes over 64 KB at once ----------
const r2 = run(10, NODE, ['-e', "process.stderr.write('e'.repeat(300000)+'\\nsidste linje\\n'); process.stdout.write('o'.repeat(300000))"]);
check('R2 300 KB on stdout and 300 KB on stderr at the same time: stdout all back, the answer comes, once', r2.answered && r2.bytes === 300_000 && r2.status === 0 && r2.calls === 1, JSON.stringify(r2));

// ---------- R3 / R4: a child that hangs ----------
const pidFile = join(BASE, 'pid');
const r3 = run(2, NODE, ['-e', `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`]);
const p3 = Number(readFileSync(pidFile, 'utf8'));
check('R3 a child that never ends: answered at the time limit (2 s) with an error, once', r3.answered && /svarede ikke inden for 2 s/.test(r3.error || '') && r3.ms >= 1900 && r3.ms < 6000 && r3.calls === 1, JSON.stringify(r3));
check('R3 ...and the child is gone (terminated), no node left behind', !alive(p3), `pid ${p3}`);
const pidFile4 = join(BASE, 'pid4');
const r4 = run(2, NODE, ['-e', `process.on('SIGTERM', () => {}); require('fs').writeFileSync(${JSON.stringify(pidFile4)}, String(process.pid)); setInterval(() => {}, 1000)`]);
const p4 = Number(readFileSync(pidFile4, 'utf8'));
check('R4 a child that ignores SIGTERM: answered at the limit, and killed 2 s later (the harness waited 3 s)', r4.answered && /svarede ikke/.test(r4.error || '') && !alive(p4) && r4.calls === 1, JSON.stringify({ ...r4, alive: alive(p4) }));

// ---------- R5 / R6 ----------
const r5 = run(10, NODE, ['-e', "process.stdout.write('{}'); console.error('noget gik galt'); process.exit(3)"]);
check('R5 non-zero exit: the status, stderr\'s last line in the error, stdout still handed back', r5.status === 3 && /afsluttede med 3: noget gik galt/.test(r5.error || '') && r5.bytes === 2 && r5.calls === 1, JSON.stringify(r5));
const r6 = run(10, join(BASE, 'findes-ikke'), []);
check('R6 an exe that cannot start: an error at once, never no answer', r6.answered && /kunne ikke starte/.test(r6.error || '') && r6.calls === 1 && r6.ms < 2000, JSON.stringify(r6));

// ---------- the panel uses it ----------
const sup = readFileSync(join(ROOT, 'remote-panel', 'Sources', 'Support.swift'), 'utf8'), ov = readFileSync(join(ROOT, 'remote-panel', 'Sources', 'Overview.swift'), 'utf8');
check('source: runCLI and runCLIResult go through runProcess, and nothing in the panel reads a pipe only at exit any more',
  /func runCLIResult[\s\S]*runProcess\(node, \[script\] \+ args/.test(sup) && /func runCLI\([\s\S]*runCLIResult\(args\)/.test(sup) && !/terminationHandler[\s\S]{0,200}readDataToEndOfFile/.test(sup)
  && /runCLIResult\(\["overview", "--json"\]/.test(ov) && existsSync(join(ROOT, 'remote-panel', 'Sources', 'ProcessRun.swift')));

console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
