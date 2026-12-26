// LIVE, isolated (approved 8 Nov, delivery #7): the Computer MCP mod in a REAL Claude Code session - a background
// session (no window) in an empty test folder, with its own queue folder, none of the owner's settings, hooks or MCP
// servers (--setting-sources project,local, --strict-mcp-config), Haiku in plan mode. Nothing real is touched:
// no registered chat, no live gateway, not SanDisk, not AdOS.
//   node test/remote-mod-live.mjs
// Measures: idle chat -> the instruction enters as the prompt, the reply follows; busy chat -> it waits for the
// turn to end; exactly one process on the session id and no `claude -p` started; a closed chat keeps it and gets
// it once when reopened; without the mod (rollback) nothing is delivered and nothing else happens.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, cpSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = process.env.CMCP_LIVE_SCRATCH || '/tmp';
const { resolveClaude } = await import(join(dirname(fileURLToPath(import.meta.url)), '..', 'mcp-server', 'remote', 'bridge.js'));
const CLAUDE = process.env.CMCP_TEST_CLAUDE || resolveClaude();   // the newest Claude Code (8/11: a fixed version path broke when the IDE updated)
const TD = mkdtempSync(join(SCRATCH, 'modlive-state-'));
// A background session only runs in a folder Claude Code trusts; the test chat gets its own git repo inside an
// already-trusted parent (CMCP_LIVE_CHAT_PARENT), so no trust setting is changed and no project's settings apply.
const CHAT_PARENT = process.env.CMCP_LIVE_CHAT_PARENT || SCRATCH;
mkdirSync(CHAT_PARENT, { recursive: true });
const CWD = mkdtempSync(join(CHAT_PARENT, 'modlive-chat-'));
if (!process.env.CMCP_LIVE_CHAT_PARENT) execFileSync('git', ['-C', CWD, 'init', '-q']);   // inside a trusted repo: its root decides trust
process.env.CMCP_REMOTE_DIR = TD;
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const MOD = join(TD, 'mod');
cpSync(join(ROOT, 'mcp-server', 'remote', 'bridge-mod'), MOD, { recursive: true });
writeFileSync(join(MOD, 'local.json'), JSON.stringify({ remoteDir: TD, hook: join(ROOT, 'mcp-server', 'remote', 'bridge-hook.js'), node: process.execPath }));
const NOMOD = join(TD, 'nomod.json'); writeFileSync(NOMOD, '{"mcpServers":{}}');
// "Computer MCP Remote is open" for the test queue: a status file naming a live process (this test) with remote on.
writeFileSync(join(TD, 'status.json'), JSON.stringify({ pid: process.pid, remoteEnabled: true, terminalUntil: Date.now() + 3 * 3600_000 }));   // Terminal access on (the postbud starts nothing while it is off - review #5)

const fails = [], t0 = Date.now();
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 220) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 90_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(1000); } return null; };
let S = null, SHORT = null;                    // --bg picks its own session id (measured 8/11): found by the test folder
const agents = () => { try { return JSON.parse(execFileSync(CLAUDE, ['agents', '--json'], { cwd: '/tmp', encoding: 'utf8', timeout: 20_000 })); } catch { return []; } };
const mine = () => agents().filter(x => S && x.sessionId === S);
const findMine = async () => until(async () => agents().find(x => x.cwd === CWD) || null, 60_000);
const transcript = () => { const d = join(homedir(), '.claude', 'projects'); for (const p of readdirSync(d)) { const f = join(d, p, `${S}.jsonl`); if (existsSync(f)) return f; } return null; };
const lines = () => { const f = transcript(); return f ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []; };
const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => x?.text || '').join('') : '';
const said = () => lines().filter(e => e.type === 'user' || e.type === 'assistant').map(e => ({ who: e.type, text: textOf(e.message?.content), ep: e.entrypoint }));
const idle = async () => until(async () => mine().find(x => x.status === 'idle'), 120_000);
const start = (withMod, resume = false, cwd = CWD) => {
  // Reopening: a background session keeps its saved options; any flag would start a COPY under a new id (Claude
  // Code's own guard against two processes on one session, measured 8/11) - so `--bg --resume <id>` alone.
  if (resume) return spawnSync(CLAUDE, ['--bg', '--resume', S], { cwd, encoding: 'utf8', timeout: 60_000, env: { ...process.env, CMCP_REMOTE_DIR: TD } });
  const args = ['--bg', '--setting-sources', 'local', '--strict-mcp-config', '--mcp-config', NOMOD,
    '--model', 'haiku', '--permission-mode', 'plan', '-n', 'cmcp-mod-live-test', ...(withMod ? ['--plugin-dir', MOD] : []), ...(resume ? [] : ['Svar kun med ordet KLAR.'])];
  return spawnSync(CLAUDE, args, { cwd, encoding: 'utf8', timeout: 60_000, env: { ...process.env, CMCP_REMOTE_DIR: TD } });
};
const CWD2 = mkdtempSync(join(CHAT_PARENT, 'modlive-chat-nomod-'));
const stopAll = () => { for (const x of agents().filter(y => y.cwd === CWD || y.cwd === CWD2)) spawnSync(CLAUDE, ['stop', x.id || x.sessionId.slice(0, 8)], { cwd: '/tmp', encoding: 'utf8', timeout: 60_000 }); };
const stop = () => { const x = agents().find(y => y.cwd === CWD); return x ? spawnSync(CLAUDE, ['stop', x.id || x.sessionId.slice(0, 8)], { cwd: '/tmp', encoding: 'utf8', timeout: 60_000 }) : null; };

const b = new Bridge(TD);
// Sampled through the whole test: any `claude -p` naming the test session's id (a hidden run on it). Other
// `claude -p` on the Mac (other chats' tools) are not ours and are not counted.
let sawHidden = '';
const sampler = setInterval(() => { if (!S) return; try { const hit = execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').find(l => / -p /.test(l) && /claude/.test(l) && l.includes(S)); if (hit) sawHidden = hit.slice(0, 160); } catch { /* */ } }, 1000);
try {
  const st = start(true);
  check('a background test session starts with the mod (--plugin-dir), isolated', st.status === 0, (st.stdout + st.stderr).trim().split('\n').pop());
  if (st.status !== 0) throw new Error('the test session did not start - nothing else measured');
  const found = await findMine();
  S = found?.sessionId; SHORT = found?.id;
  check('...and Claude Code lists it as a live session (its own id)', !!S, JSON.stringify(found));
  if (!S) throw new Error('no session found');
  const first = await until(async () => said().some(m => m.who === 'assistant' && /KLAR/.test(m.text)) && mine().find(x => x.status === 'idle'), 120_000);
  check('it answered its first prompt and is idle', !!first, JSON.stringify(said().slice(-2)));
  b.register({ agent: 'claude', sessionId: S, label: 'mod-live-test', cwd: CWD, transcript: transcript(), waitMinutes: 0 });
  const beat = await until(async () => b.modActive(b.session(S)) ? b.session(S) : null, 60_000);
  check('the mod beats from inside that session (it runs, and knows its session id)', !!beat, JSON.stringify(b.session(S)));
  const livePid = mine()[0]?.pid;
  check('the beat comes from the session\'s own process', beat?.mod_pid === livePid, `${beat?.mod_pid} vs ${livePid}`);

  // 1. idle chat
  const d1 = b.send({ sessionId: S, instruction: 'E2E-test 1: svar kun med ordet MODTAGET-EN.' });
  const c1 = await until(async () => b.delivery(d1.id).status === 'confirmed', 60_000);
  await idle();
  const s1 = said();
  const p1 = s1.findIndex(m => m.who === 'user' && /delivery #\d+\)/.test(m.text) && /MODTAGET-EN/.test(m.text));
  check('IDLE chat: the instruction enters that session as the prompt and is confirmed', !!c1 && p1 >= 0, JSON.stringify(b.delivery(d1.id)));
  check('IDLE chat: ...and the chat answers it (the reply follows the prompt)', p1 >= 0 && s1.slice(p1 + 1).some(m => m.who === 'assistant' && /MODTAGET-EN/.test(m.text)), JSON.stringify(s1.slice(-2)));
  check('one process on the session id - no second process', mine().length === 1, JSON.stringify(mine()));

  // 2. busy chat: A starts a turn; B is sent while A runs and must wait for A's turn to end
  const dA = b.send({ sessionId: S, instruction: 'E2E-test 2A: skriv tallene fra 1 til 400, adskilt af komma, og slut med ordet SLUT-A.' });
  await until(async () => b.delivery(dA.id).status === 'confirmed', 60_000);
  const busy = await until(async () => mine().find(x => x.status === 'busy'), 20_000);
  const dB = b.send({ sessionId: S, instruction: 'E2E-test 2B: svar kun med ordet MODTAGET-B.' });
  const heldWhileBusy = await until(async () => { const d = b.delivery(dB.id); return d.status === 'handed_over' && mine().some(x => x.status === 'busy') ? d : null; }, 15_000);
  await until(async () => b.delivery(dB.id).status === 'confirmed', 120_000);
  await idle();
  const s2 = said();
  const iAend = s2.findIndex(m => m.who === 'assistant' && /SLUT-A/.test(m.text));
  const iB = s2.findIndex(m => m.who === 'user' && /MODTAGET-B/.test(m.text));
  check('BUSY chat: an instruction sent while it works is held by the mod, not dropped', !!busy && !!heldWhileBusy, `busy=${!!busy} held=${!!heldWhileBusy}`);
  check('BUSY chat: ...and enters only after the running turn has ended, then is answered', iAend >= 0 && iB > iAend && s2.slice(iB + 1).some(m => m.who === 'assistant' && /MODTAGET-B/.test(m.text)) && b.delivery(dB.id).status === 'confirmed', `A ends ${iAend}, B at ${iB}, B status ${b.delivery(dB.id).status}, after B: ${JSON.stringify(s2.slice(iB + 1).map(m => [m.who, String(m.text).slice(0, 60)]))}`);

  // 3. idempotent
  const dup = b.send({ sessionId: S, instruction: 'E2E-test 1: svar kun med ordet MODTAGET-EN.' });
  check('a retried send of the same text is not delivered again', dup.duplicate === true && dup.id === d1.id);

  // 4. closed and reopened
  stop();
  await until(async () => mine().length === 0, 60_000);
  const dC = b.send({ sessionId: S, instruction: 'E2E-test 4: svar kun med ordet MODTAGET-EFTER-GENSTART.' });
  await sleep(4000);
  check('CLOSED chat: the instruction is kept (pending), nothing is started', b.delivery(dC.id).status === 'pending' && mine().length === 0);
  const re = start(true, true);
  const back = await until(async () => mine()[0] || null, 60_000);
  check('the same session is reopened (same id) with the mod', re.status === 0 && !!back, (re.stdout + re.stderr).trim().split('\n').pop());
  await until(async () => b.delivery(dC.id).status === 'confirmed', 120_000);
  await idle();
  const s4 = said();
  const nC = s4.filter(m => m.who === 'user' && /MODTAGET-EFTER-GENSTART/.test(m.text)).length;
  check('REOPENED chat: the kept instruction enters exactly once, in the same session, and is answered', nC === 1 && b.delivery(dC.id).status === 'confirmed' && s4.some(m => m.who === 'assistant' && /MODTAGET-EFTER-GENSTART/.test(m.text)), `entered ${nC}x`);
  check('after reopening: still one process on the session id', mine().length === 1, JSON.stringify(mine()));

  // 5. rollback: a chat WITHOUT the mod (what every chat is after the mod is removed)
  stop(); await until(async () => mine().length === 0, 60_000);
  const rb = start(false, false, CWD2);
  const other = await until(async () => agents().find(x => x.cwd === CWD2 && x.status === 'idle') || null, 120_000);
  b.register({ agent: 'claude', sessionId: other.sessionId, label: 'no-mod-test', cwd: CWD2, waitMinutes: 0 });
  const dR = b.send({ sessionId: other.sessionId, instruction: 'E2E-test 5: svar kun med ordet MODTAGET-UDEN-MOD.' });
  await sleep(12_000);
  const tx2 = (() => { const d = join(homedir(), '.claude', 'projects'); for (const p of readdirSync(d)) { const f = join(d, p, `${other.sessionId}.jsonl`); if (existsSync(f)) return f; } return null; })();
  check('ROLLBACK (no mod): nothing is delivered and nothing else happens - it waits for the owner to write there', rb.status === 0 && b.delivery(dR.id).status === 'pending' && !!tx2 && !readFileSync(tx2, 'utf8').includes('MODTAGET-UDEN-MOD') && !b.modActive(b.session(other.sessionId)));
  b.fail(dR.id, 'test end');

  check('no `claude -p` was ever started on the test session (no process names its id)', !sawHidden, sawHidden || '');
  check('every line in the test chat\'s transcript was written by that one chat (no sdk-cli writer)', lines().every(e => e.entrypoint !== 'sdk-cli'), [...new Set(lines().map(e => e.entrypoint))].join(','));
} catch (e) { check('no unexpected error', false, e.stack); }
finally { clearInterval(sampler); stopAll(); b.close(); for (const d of [CWD, CWD2]) try { rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} s · session ${S} · state ${TD}`);
console.log(fails.length ? `DUMPET: ${fails.length} - ${fails.join(' | ')}` : 'ALT BESTAAET');
process.exit(fails.length ? 1 : 0);
