// 2/12 (0.5.5): `cli.js bridge takeover` while Claude Code's list of sessions is slow. Found 2 December 2026 00:52: two dry runs
// in a row said «cannot see which chats are running right now - not taken over (fail closed)» with the Mac under load (109), and
// the same dry run had been green the day before. Takeover DECIDES on the list (a chat that still runs is never taken over) and
// runs in its own short process, which has no gateway reader, so it used the 15-s synchronous read; one `claude agents --json`
// took 18.96 s at load 72-106 (measured 1 December), so it always ran out. Now the CLI reads the list once, asynchronously, with
// the gateway reader's 60-s limit (bridge.js readClaudeSessionsNow) - and says so on stderr after 5 s. The global 15-s read stays
// for bridge-hook.js (a hook must not hold Claude Code for a minute) and is not tested here.
//
// The REAL CLI (cli.js bridge takeover) run as its own process, never against a gateway and never with the owner's own folders:
// HOME, the bridge's folder, the state folder, the conversations, the postbud's folder and `claude` itself are the test's own
// (testRuntime), and nothing may have been written under HOME. A scripted `claude` whose `agents` does what <fake>/mode says.
//   C1  the folders     everything the CLI can touch is inside this test's folder; HOME is its own and stays empty
//   C2  the control     a list that answers at once: `--dry-run` says «would:» (the set-up works; time shown)
//   T1  slow list       every read sleeps 20 s: `--dry-run` waits for it and says «would:», exit 0 (red on 20e5203: fail closed at 15 s)
//   T2  it decides      the slow list names the old chat as running: a real takeover is refused as «still running», nothing moves
//   T3  it never ends   the read hangs (3-s limit, test run only): fail closed, exit 3, after at least 3 s; the read's process is gone
//   T4  it fails        the read exits 1: fail closed, exit 3, at once (not after any limit)
//   T5  it says so      the slow read is said on stderr after about 5 s - while it waits - and not on stdout
//   T6  it goes through the slow list does not name the old chat: taken over, the old chat unregistered, the new one registered
// Needs mcp-server/node_modules.   node --no-warnings test/remote-takeover-slow-list.mjs
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime, until } from './fixtures/bro-runtime.mjs';
import { writeFileSync, readFileSync, existsSync, mkdirSync, utimesSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..');
const REAL_HOME = process.env.HOME || '';
const run = testRuntime('takeover-slow-'), { spawn } = run;
const BIN = run.dirs.bin, F = join(run.root, 'fake'), HOME = run.dirs.home;
mkdirSync(F);
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { DIR } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const load = () => { try { return execFileSync('/usr/sbin/sysctl', ['-n', 'vm.loadavg'], { encoding: 'utf8' }).trim(); } catch { return '?'; } };
const inside = (p) => typeof p === 'string' && p.startsWith(run.root + '/');

// The scripted Claude Code (as in remote-agents-async.mjs): `agents` logs its pid and does what <fake>/mode says (fast, sleepN, hang,
// fail). `exec sleep` for a hang: the reader's kill reaches the sleep itself, and the logged pid is the sleep's.
const CLAUDE = join(BIN, 'claude'), LOG = join(F, 'agents.log'), LIVE = join(F, 'live.json'), MODE = join(F, 'mode');
writeFileSync(CLAUDE, `#!/bin/sh
D=${JSON.stringify(F)}
if [ "$1" = agents ]; then
  echo "start $$" >> "$D/agents.log"
  m=$(cat "$D/mode" 2>/dev/null)
  case "$m" in
    hang) exec sleep 600 ;;
    fail) exit 1 ;;
    sleep*) sleep "\${m#sleep}" ;;
  esac
  cat "$D/live.json"
  exit 0
fi
echo "[]"
`, { mode: 0o755 });
const mode = (m) => writeFileSync(MODE, m);
const live = (v) => writeFileSync(LIVE, JSON.stringify(v));
const started = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => Number(l.split(' ')[1])) : []);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
live([]); mode('fast');

// The old chat (registered, quiet for half an hour) and the new session that continues it, as in remote-doorbell-e2e.mjs.
const OLD = 'a1a1a1a1-0000-4000-8000-00000000001a', NEW = 'b2b2b2b2-0000-4000-8000-00000000002b', OTHER = 'c3c3c3c3-0000-4000-8000-00000000003c';
const PDIR = join(run.dirs.projects, '-tmp-projekt-x'); mkdirSync(PDIR, { recursive: true });
const TX = (id) => join(PDIR, `${id}.jsonl`);
const line = (who, text) => JSON.stringify(who === 'user' ? { type: 'user', message: { role: 'user', content: text } } : { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n';
writeFileSync(TX(OLD), line('user', 'Byg migrationen til projekt X.') + line('assistant', 'Jeg er i gang med migrationen.'));
const halfHourAgo = (Date.now() - 30 * 60_000) / 1000; utimesSync(TX(OLD), halfHourAgo, halfHourAgo);
writeFileSync(TX(NEW), line('user', 'Genoptagelse efter IDE-crashet. Fortsæt projekt X.'));
const withBridge = (fn) => { const b = new Bridge(); try { return fn(b); } finally { b.close(); } };
withBridge(b => b.register({ agent: 'claude', sessionId: OLD, label: 'Projekt X', cwd: PDIR, transcript: TX(OLD), waitMinutes: 0 }));
const unmoved = () => withBridge(b => !!b.session(OLD) && !b.session(NEW));

// One `cli.js bridge takeover` as its own process; resolves when it has ended (a cap of 150 s stops one that never does).
function takeover(args, env = {}, cap = 150_000) {
  return new Promise((resolve) => {
    const t = Date.now(), pidsBefore = started().length;
    const child = spawn(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', 'takeover', ...args],
      { env: { ...process.env, HOME, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', firstErr = null, capped = false;
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; firstErr ??= Date.now() - t; });
    const timer = setTimeout(() => { capped = true; void run.stop(child); }, cap);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: out.trim(), err: err.trim(), ms: Date.now() - t, firstErr, capped, reads: started().slice(pidsBefore) }); });
  });
}
const FAIL_CLOSED = 'cannot see which chats are running right now - not taken over (fail closed)';

try {
  console.log(`load at start: ${load()}`);
  // C1 first, and a stop before anything runs: the CLI is never started with a folder that is not this test's own
  const mine = { CMCP_REMOTE_DIR: process.env.CMCP_REMOTE_DIR, CMCP_STATE_DIR: process.env.CMCP_STATE_DIR, CMCP_CLAUDE_PROJECTS: process.env.CMCP_CLAUDE_PROJECTS,
    CMCP_POSTBUD_DIR: process.env.CMCP_POSTBUD_DIR, CMCP_WHITEBOARD_DIR: process.env.CMCP_WHITEBOARD_DIR, CMCP_CLAUDE_BIN: process.env.CMCP_CLAUDE_BIN, HOME };
  const stray = Object.entries(mine).filter(([, v]) => !inside(v)).map(([k]) => k);
  if (stray.length || !inside(DIR) || (REAL_HOME && HOME === REAL_HOME)) throw new Error(`STOP: not run - not in this test's own folder: ${[...stray, ...(inside(DIR) ? [] : ['the bridge folder']), ...(HOME === REAL_HOME ? ['HOME'] : [])].join(', ')}`);

  // C2 the control: a list that answers at once
  const c2 = await takeover([OLD, NEW, '--dry-run']);
  check('C2 control: with a list that answers at once, `takeover --dry-run` says what it would do (exit 0, «would:»)',
    c2.code === 0 && /^would: Projekt X /.test(c2.out), `exit ${c2.code} after ${c2.ms} ms · ${c2.out.slice(0, 120)}${c2.err ? ' · stderr: ' + c2.err.slice(0, 120) : ''}`);

  // T1 + T5: every read of the list sleeps 20 s
  mode('sleep20');
  const t1 = await takeover([OLD, NEW, '--dry-run']);
  check('T1 `takeover --dry-run` while every read of the list sleeps 20 s waits for it and says what it would do - exit 0, «would:», not «cannot see which chats are running»',
    t1.code === 0 && /^would: Projekt X /.test(t1.out) && !t1.capped && t1.reads.length === 1, `exit ${t1.code} after ${t1.ms} ms · ${t1.reads.length} read(s) started · ${t1.out.slice(0, 140)}`);
  check('T5 the slow read is said on stderr after about 5 s - while the CLI waits for it - and never on stdout',
    /still reading which chats are running/.test(t1.err) && t1.firstErr != null && t1.firstErr >= 4500 && t1.firstErr < t1.ms && !/still reading/.test(t1.out),
    `stderr after ${t1.firstErr ?? 'never'} ms of ${t1.ms} ms · ${t1.err.slice(0, 160) || 'nothing on stderr'}`);

  // T2: the slow list names the old chat as running - the list decides
  live([{ pid: 4242, sessionId: OLD, name: 'Projekt X', kind: 'interactive', status: 'busy' }]);
  const t2 = await takeover([OLD, NEW]);
  check('T2 the slow list names the old chat as running: a real takeover is refused as «still running», exit 3, and nothing moved (the old chat stays registered, the new one is not)',
    t2.code === 3 && /not taken over: .*still running/.test(t2.out) && !t2.capped && unmoved(), `exit ${t2.code} after ${t2.ms} ms · ${unmoved() ? 'nothing moved' : 'MOVED'} · ${t2.out.slice(0, 160)}`);

  // T3: the read never answers (3-s limit in a test run); T4: it fails at once
  live([]); mode('hang');
  const t3 = await takeover([OLD, NEW], { CMCP_AGENTS_TIMEOUT_MS: '3000' });
  const gone = await until(() => t3.reads.length > 0 && t3.reads.every(p => !alive(p)), 5000);
  check('T3 the read never answers (3-s limit in a test run): fail closed - the line, exit 3 - after at least 3 s, nothing moved, and the read\'s own process is gone afterwards',
    t3.code === 3 && t3.out === FAIL_CLOSED && t3.ms >= 3000 && !t3.capped && unmoved() && !!gone, `exit ${t3.code} after ${t3.ms} ms · ${t3.reads.length} read(s), ${t3.reads.filter(alive).length} still alive · ${t3.out.slice(0, 120)}`);
  mode('fail');
  const t4 = await takeover([OLD, NEW]);
  check('T4 the read fails (exit 1): fail closed - the line, exit 3 - at once, not after any limit, and nothing moved',
    t4.code === 3 && t4.out === FAIL_CLOSED && t4.ms < 30_000 && !t4.capped && t4.reads.length === 1 && unmoved(), `exit ${t4.code} after ${t4.ms} ms · ${t4.reads.length} read(s) · ${t4.out.slice(0, 120)}`);

  // T6: the slow list does not name the old chat (another chat is listed) - the takeover itself goes through
  live([{ pid: 4343, sessionId: OTHER, name: 'En anden chat', kind: 'interactive', status: 'busy' }]); mode('sleep20');
  const t6 = await takeover([OLD, NEW]);
  const after = withBridge(b => ({ old: b.session(OLD), neu: b.session(NEW) }));
  check('T6 the slow list does not name the old chat: taken over - exit 0, the old chat unregistered, the new one registered with its name and linked back',
    t6.code === 0 && /^taken over: Projekt X is now /.test(t6.out) && !after.old && after.neu?.label === 'Projekt X' && after.neu?.supersedes === OLD && !t6.capped,
    `exit ${t6.code} after ${t6.ms} ms · ${t6.out.slice(0, 160)}`);

  // C1 last: what the runs left behind under HOME (the owner's own ~/.local/state/computer-mcp is never named or read)
  check('C1 everything the CLI could touch was this test\'s own folder, HOME included - and nothing was written under that HOME (no ~/.local/state/computer-mcp fallback)',
    !existsSync(join(HOME, '.local')) && inside(DIR), `HOME ${HOME.replace(run.root, '<test folder>')} · ${existsSync(join(HOME, '.local')) ? 'HAS .local' : 'no .local'}`);
  console.log(`load at end: ${load()}`);
} catch (e) { check('no exception', false, e.stack); }
finally { mode('fast'); run.close(); }
console.log(`\n${fails.length ? `DUMPET ${fails.length}: ${fails.join(' ')}` : 'ALLE OK'} (remote-takeover-slow-list: bridge takeover while claude agents is slow)`);
process.exit(fails.length ? 1 : 0);
