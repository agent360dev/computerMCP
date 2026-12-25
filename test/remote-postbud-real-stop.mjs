// LIVE, isolated (#930 e2e, C+2/C+3c): STOP stops C's postbud also when Claude Code runs it in a WARM spare - a `claude bg-spare`
// its daemon started long before C's launch (measured 18/11 20.4x: two spares 40 min old, Claude Code 2.1.327). T15 proves the
// rule with a stand-in process; this proves it with the REAL thing: the newest Claude Code (as the gateway resolves it), the real
// `claude --bg` claim of a spare, the real `claude agents --json`, the real `claude stop`, the real ps. The code under test is
// postbud.js on a TEMP queue (own CMCP_REMOTE_DIR). The session: background, Haiku, plan mode, no MCP servers, no settings or hooks
// of the owner's (--setting-sources local), in its own folder under a trusted parent - a folder no live rule takes as the postbud's
// (cli.js mine(), reconcilePostbud and startedBy all require the live postbud folder or a record on the live queue).
//   CMCP_LIVE_CHAT_PARENT=<a trusted folder> node test/remote-postbud-real-stop.mjs
//   CMCP_TEST_SRC=<another checkout>/mcp-server/remote  runs the same checks against that code (e001080: the expected DUMPs)
// (a) the claim: listed by C's name, found by startedBy (the RAPPORT §6 assumption), the process a spare older than launch - 5 s
// (b) the record: pid + that process's OS start (procStart)
// (c) a process that outlives its listing: a wrapper hides the session from `agents` and makes `stop` a no-op - the REAL process
//     still runs; STOP must report it («still runs»), never «stopped» (e001080: the launch rule skips the check, silent «stopped»)
// (d) the real STOP: reapBackground -> no error, the record is gone, the listing is gone, the process (pid + start) is gone
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, chmodSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { userInfo } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_TEST_SRC || join(ROOT, 'mcp-server', 'remote');
const REAL_STATE = join(userInfo().homedir, '.local', 'state', 'computer-mcp');
const SCRATCH = process.env.CMCP_LIVE_SCRATCH || '/tmp';
const PARENT = process.env.CMCP_LIVE_CHAT_PARENT;
if (!PARENT) { console.log('PRE-FLIGHT ABORT: CMCP_LIVE_CHAT_PARENT (a trusted folder) is not set - nothing was run'); process.exit(2); }
for (const k of Object.keys(process.env)) if (/^(CMCP_(?!LIVE_|TEST_SRC$)|CLAUDECODE$|CLAUDE_CODE_)/.test(k)) delete process.env[k];
const TD = realpathSync(mkdtempSync(join(SCRATCH, 'cmcp-realstop-state-')));
if (TD === REAL_STATE || TD.startsWith(REAL_STATE + '/')) { console.log('PRE-FLIGHT ABORT: the temp queue is the real one'); process.exit(2); }
process.env.CMCP_REMOTE_DIR = TD;                              // state.js and bridge.js read it when they are imported
const { Bridge, resolveClaude } = await import(join(SRC, 'bridge.js'));
const { recordIdentity, reapBackground } = await import(join(SRC, 'postbud.js'));
const { DIR } = await import(join(SRC, 'state.js'));
if (realpathSync(DIR) !== TD) { console.log(`PRE-FLIGHT ABORT: the code uses ${DIR}, not the temp queue`); process.exit(2); }
const REAL = resolveClaude();
const version = execFileSync(REAL, ['--version'], { encoding: 'utf8', timeout: 20_000 }).trim();

const fails = [], t0 = Date.now();
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const info = (l) => console.log(`INFO ${l}`);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const e = Date.now() + ms; while (Date.now() < e) { const v = await fn(); if (v) return v; await sleep(1000); } return null; };
const agents = () => { try { return JSON.parse(execFileSync(REAL, ['agents', '--json'], { cwd: '/tmp', encoding: 'utf8', timeout: 20_000 })); } catch { return []; } };
const osStart = (pid) => { try { return Date.parse(execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }).trim() + ' GMT') || 0; } catch { return 0; } };
const argsOf = (pid) => { try { return execFileSync('/bin/ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).trim(); } catch { return ''; } };
const spares = () => execFileSync('/bin/ps', ['-axo', 'pid=,args='], { encoding: 'utf8' }).split('\n').filter(l => / bg-spare /.test(l))
  .map(l => Number(l.trim().split(/\s+/)[0])).filter(p => p > 0).map(pid => ({ pid, start: osStart(pid) }));
/// the process C recorded is gone: no such pid, or the pid now belongs to another process (another OS start)
const procGone = (pid, start) => { try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') return true; } return osStart(pid) !== start; };

// the wrapper: in «hide» it plays a Claude whose listing lost the session while the process lives on (and whose stop does nothing);
// in «pass» it is the real Claude Code
const WRAP = join(TD, 'claude'), MODE = join(TD, 'mode'), CALLS = join(TD, 'calls.log');
const CHOSEN = randomUUID(), NAME = `computer-mcp-postbud-${CHOSEN}`;
writeFileSync(MODE, 'pass');
writeFileSync(WRAP, `#!/bin/bash
echo "$(/bin/cat ${JSON.stringify(MODE)}) $*" >> ${JSON.stringify(CALLS)}
if [ "$(/bin/cat ${JSON.stringify(MODE)})" = hide ]; then
  if [ "$1" = agents ]; then
    out=$(${JSON.stringify(REAL)} "$@") || exit $?
    printf '%s' "$out" | /usr/bin/python3 -I -c 'import sys, json; print(json.dumps([x for x in json.load(sys.stdin) if x.get("name") != sys.argv[1]]))' ${JSON.stringify(NAME)}
    exit $?
  fi
  [ "$1" = stop ] && exit 0
fi
exec ${JSON.stringify(REAL)} "$@"
`);
chmodSync(WRAP, 0o755);
process.env.CMCP_CLAUDE_BIN = WRAP;                            // read at call time by liveClaudeSessions and resolveClaude

mkdirSync(PARENT, { recursive: true });
const PCWD = realpathSync(mkdtempSync(join(PARENT, 'cmcp-realstop-')));
const NOMCP = join(TD, 'nomcp.json'); writeFileSync(NOMCP, '{"mcpServers":{}}');
const cleanEnv = { ...process.env }; for (const k of Object.keys(cleanEnv)) if (/^CMCP_/.test(k)) delete cleanEnv[k];
const b = new Bridge(TD);
const owned = () => b.ownedBackground().find(r => r.name === NAME) || null;
let L = null, rec = null, ps0 = 0;
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, async () => { console.log(`INFO ${sig}: cleaning up before exit`); await cleanup(); process.exit(130); });
try {
  // ---- (a) the claim ----
  const before = spares();
  const launchAt = Date.now();
  b.ownBackground({ sessionId: CHOSEN, kind: 'postbud', claude: WRAP, cwd: PCWD, name: NAME, launching: true, launchAt });
  const st = spawnSync(REAL, ['--bg', '--setting-sources', 'local', '--strict-mcp-config', '--mcp-config', NOMCP, '--model', 'haiku', '--permission-mode', 'plan',
    '--session-id', CHOSEN, '-n', NAME, 'Svar kun med ordet KLAR.'], { cwd: PCWD, encoding: 'utf8', timeout: 60_000, env: cleanEnv });
  b.ownBackground({ ...owned(), launching: false });
  info(`Claude Code ${version} · launch ${new Date(launchAt).toISOString()} · warm spares before: ${JSON.stringify(before.map(s => ({ pid: s.pid, ageS: Math.round((launchAt - s.start) / 1000) })))}`);
  L = await until(async () => agents().find(x => x.name === NAME && Number(x.pid) > 0) || null, 90_000);
  check('(a) the postbud starts and Claude lists it by C\'s name with a process', st.status === 0 && !!L,
    JSON.stringify({ status: st.status, err: (st.stderr || '').slice(0, 160), L }));
  if (!L) throw new Error('not listed - nothing more to measure');
  ps0 = osStart(L.pid); const claimed = before.find(s => s.pid === Number(L.pid));
  info(`listed: sessionId ${L.sessionId === CHOSEN ? 'C\'s chosen id' : `ANOTHER id ${L.sessionId}`} · pid ${L.pid} (${argsOf(L.pid).slice(0, 60)}) · OS start ${launchAt - ps0} ms before launch · session start ${Number(L.startedAt) - launchAt} ms after launch`);
  check('(a) the process Claude lists for it is a WARM spare: running before the launch and started more than 5 s before it (the case C+2 fixes)',
    !!claimed && ps0 > 0 && ps0 < launchAt - 5_000, JSON.stringify({ pid: L.pid, claimedSpare: !!claimed, osStartBeforeLaunchMs: launchAt - ps0 }));
  const n = recordIdentity(b, JSON.parse(execFileSync(WRAP, ['agents', '--json'], { cwd: '/tmp', encoding: 'utf8', timeout: 20_000 })));
  rec = owned();
  check('(a) RAPPORT §6 assumption, measured: the session\'s start is at or after the launch - 5 s, so startedBy finds C\'s postbud in a warm spare',
    n === 1 && !!rec && Number(rec.pid) === Number(L.pid) && Number(L.startedAt) >= launchAt - 5_000, JSON.stringify({ n, startedAfterLaunchMs: Number(L.startedAt) - launchAt }));

  // ---- (b) the record ----
  check('(b) the record carries the listed pid AND that process\'s OS start (procStart)', !!rec && Number(rec.procStart) === ps0 && ps0 > 0,
    JSON.stringify({ pid: rec?.pid, procStart: rec?.procStart, osStart: ps0 }));

  // ---- (c) the process outlives its listing ----
  writeFileSync(MODE, 'hide');
  let tc = Date.now(), errC = '';
  try { await reapBackground(b, { all: true }); } catch (e) { errC = e.message; }
  const msC = Date.now() - tc;
  check('(c) STOP whose listing is gone while the REAL spare still runs: reported («still runs»), never «stopped»; the record is kept',
    /still runs/.test(errC) && !/could not be read/.test(errC) && !procGone(Number(L.pid), ps0) && !!owned(), JSON.stringify({ err: errC.slice(0, 200), ms: msC, alive: !procGone(Number(L.pid), ps0), kept: !!owned() }));

  // ---- (d) the real STOP ----
  writeFileSync(MODE, 'pass');
  let td = Date.now(), errD = '';
  try { await reapBackground(b, { all: true }); } catch (e) { errD = e.message; }
  const msD = Date.now() - td;
  const listedAfter = agents().some(x => x.name === NAME);
  check('(d) the real STOP: no error, the record is forgotten, Claude no longer lists it, and its process (pid + start) is gone',
    !errD && !owned() && !listedAfter && procGone(Number(L.pid), ps0), JSON.stringify({ err: errD.slice(0, 200), ms: msD, owned: !!owned(), listedAfter, gone: procGone(Number(L.pid), ps0) }));
} catch (e) { check('no unexpected error', false, e.stack); }
finally { await cleanup(); }
/// review L2/L3 (REVIEW-e2e-930.md): the test's own session is stopped also when the run is interrupted (Ctrl-C, SIGTERM from the
/// job gate), and a process still running after the cleanup is a failure, not a line in the log
async function cleanup() {
  if (cleanup.done) return; cleanup.done = true;
  try { writeFileSync(MODE, 'pass'); } catch { /* the temp queue is gone */ }
  for (const x of agents().filter(y => y.cwd === PCWD || y.name === NAME)) spawnSync(REAL, ['stop', x.id || x.sessionId.slice(0, 8)], { cwd: '/tmp', encoding: 'utf8', timeout: 60_000 });
  const left = agents().filter(y => y.cwd === PCWD || y.name === NAME).length;
  const pidLeft = !!L && ps0 > 0 && !(await until(async () => procGone(Number(L.pid), ps0), 15_000));   // `claude stop` ends it within seconds
  check(`cleanup: no session of the test left (${left}) and its process ${L?.pid ?? '-'} is gone`, left === 0 && !pidLeft, pidLeft ? 'STILL RUNS' : '');
  try { b.close(); } catch { /* closed */ }
  try { rmSync(PCWD, { recursive: true, force: true }); } catch { /* left for a look */ }
  if (process.env.KEEP_REALSTOP_TMP !== '1') try { rmSync(TD, { recursive: true, force: true }); } catch { /* left */ }
}
console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} s · Claude Code ${version} · code ${SRC}`);
console.log(fails.length ? `DUMPET: ${fails.length} - ${fails.join(' | ')}` : 'ALT BESTAAET');
process.exit(fails.length ? 1 : 0);
