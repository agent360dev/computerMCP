// LIVE, isolated (delivery #57): an EXISTING, IDLE Claude Code session without the mod is woken by the postbud and carries
// out an approved instruction in its own session - nobody touches it. Two background sessions (no window), Haiku, plan
// mode, no MCP servers, none of the owner's settings: the target has only the bridge hooks (pointing at a test queue), the
// postbud has the mod in postbud mode. Nothing live is touched.
//   CMCP_LIVE_CHAT_PARENT=<a trusted folder> node test/remote-postbud-live.mjs
process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the Danish texts (English is the default); children inherit it
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, cpSync, readFileSync, existsSync, readdirSync, rmSync, openSync, writeSync, closeSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = process.env.CMCP_LIVE_SCRATCH || '/tmp';
const { resolveClaude } = await import(join(dirname(fileURLToPath(import.meta.url)), '..', 'mcp-server', 'remote', 'bridge.js'));
const CLAUDE = process.env.CMCP_TEST_CLAUDE || resolveClaude();   // the newest Claude Code (8/11: a fixed version path broke when the IDE updated)
const PARENT = process.env.CMCP_LIVE_CHAT_PARENT || SCRATCH; mkdirSync(PARENT, { recursive: true });
const TD = mkdtempSync(join(SCRATCH, 'postbud-state-'));
process.env.CMCP_REMOTE_DIR = TD;
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const HOOK = join(ROOT, 'mcp-server', 'remote', 'bridge-hook.js');
writeFileSync(join(TD, 'status.json'), JSON.stringify({ pid: process.pid, remoteEnabled: true, terminalUntil: Date.now() + 3 * 3600_000 }));   // Terminal access on (the postbud starts nothing while it is off - review #5)   // "the panel is open"
const NOMCP = join(TD, 'nomcp.json'); writeFileSync(NOMCP, '{"mcpServers":{}}');
// the target: only the bridge hooks, on the test queue
const q = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;
const hookCmd = (m) => `CMCP_REMOTE_DIR=${q(TD)} ${q(process.execPath)} --no-warnings ${q(HOOK)} ${m}`;
const TSET = join(TD, 'target-settings.json');
writeFileSync(TSET, JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: hookCmd('claude-prompt'), timeout: 10 }] }],
  Stop: [{ hooks: [{ type: 'command', command: hookCmd('claude-stop'), timeout: 120 }] }] } }));
// the postbud: the mod in postbud mode, limited to test chats
const MOD = join(TD, 'mod'); cpSync(join(ROOT, 'mcp-server', 'remote', 'bridge-mod'), MOD, { recursive: true });
writeFileSync(join(MOD, 'local.json'), JSON.stringify({ remoteDir: TD, hook: HOOK, node: process.execPath, postbud: true, postbudOnly: 'Testchat' }));
const TCWD = mkdtempSync(join(PARENT, 'postbud-target-')), PCWD = mkdtempSync(join(PARENT, 'postbud-self-'));
writeFileSync(join(MOD, 'local.json'), JSON.stringify({ remoteDir: TD, hook: HOOK, node: process.execPath, postbud: true, postbudCwd: PCWD, postbudOnly: 'Testchat', resumeClosed: true, claude: CLAUDE }));

const fails = [], t0 = Date.now();
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 220) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const e = Date.now() + ms; while (Date.now() < e) { const v = await fn(); if (v) return v; await sleep(1000); } return null; };
const agents = () => { try { return JSON.parse(execFileSync(CLAUDE, ['agents', '--json'], { cwd: '/tmp', encoding: 'utf8', timeout: 20_000 })); } catch { return []; } };
// Background sessions get an environment WITHOUT the test queue: Claude Code's background service keeps the environment
// of the call that started it (measured 8/11), and a mod that slips into a session must not find the test queue that way.
const cleanEnv = { ...process.env }; delete cleanEnv.CMCP_REMOTE_DIR; delete cleanEnv.CLAUDE_CODE_PLUGIN_DIRS;
const start = (cwd, extra, prompt) => spawnSync(CLAUDE, ['--bg', '--setting-sources', 'local', '--strict-mcp-config', '--mcp-config', NOMCP, '--model', 'haiku', '--permission-mode', 'plan', ...extra, prompt],
  { cwd, encoding: 'utf8', timeout: 60_000, env: cleanEnv });
const txOf = (sid) => { const d = join(homedir(), '.claude', 'projects'); for (const p of readdirSync(d)) { const f = join(d, p, `${sid}.jsonl`); if (existsSync(f)) return f; } return null; };
const said = (sid) => { const f = txOf(sid); return f ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []; };
const txt = (e) => JSON.stringify(e.message?.content ?? '');
const b = new Bridge(TD);
let T = null, tproc = null, tin = null;
try {
  // The target first (a background session, only the bridge hooks on the test queue, no mod), idle and proven without a mod -
  // THEN the postbud.
  const st = start(TCWD, ['-n', 'cmcp-postbud-target', '--settings', TSET], 'Svar kun med ordet KLAR.');
  const tgt = await until(async () => { const x = agents().find(y => y.cwd === TCWD && y.status === 'idle'); return x && said(x.sessionId).some(e => e.type === 'assistant' && /KLAR/.test(txt(e))) ? x : null; }, 150_000);
  T = tgt?.sessionId;
  b.register({ agent: 'claude', sessionId: T, label: 'Testchat mål', cwd: TCWD, transcript: T ? txOf(T) : null, waitMinutes: 0 });
  await sleep(8000);
  check('the target is an existing session, idle, with NO mod on this queue (no beat in 8 s)', st.status === 0 && !!T && !b.modActive(b.session(T)), JSON.stringify(tgt || {}).slice(0, 160));
  const sp = start(PCWD, ['-n', 'cmcp-postbud', '--plugin-dir', MOD], 'Svar kun med ordet OK.');
  const pb = await until(async () => agents().find(x => x.cwd === PCWD && x.status === 'idle'), 120_000);
  check('the postbud starts (the mod in postbud mode, bound to its own folder)', sp.status === 0 && !!pb);
  const modInTarget = b.modActive(b.session(T));
  const d = b.send({ sessionId: T, instruction: 'E2E-test fra Computer MCP: svar kun med ordet VÆKKET.' });
  const tSend = Date.now();
  const conf = await until(async () => b.delivery(d.id).status === 'confirmed' ? b.delivery(d.id) : null, 150_000);
  const lines = said(T);
  const pi = lines.findIndex(e => e.type === 'user' && /levering #\d+/.test(txt(e)));
  check('the postbud woke the idle target with a short message (the instruction itself not in it)', b.delivery(d.id).woken_at > 0 && pi >= 0 && !/VÆKKET/.test(txt(lines[pi])), JSON.stringify(b.delivery(d.id)).slice(0, 200));
  check('(measured) the target stayed without the mod while the postbud ran', !modInTarget && !b.modActive(b.session(T)), JSON.stringify(b.session(T)).slice(0, 160));
  check('the target carried out the approved instruction in its OWN session and answered - nobody touched it',
    !!conf && lines.slice(pi).some(e => e.type === 'assistant' && /VÆKKET/.test(txt(e))), `${conf ? 'confirmed via ' + conf.via : 'not confirmed'} after ${Math.round((Date.now() - tSend) / 1000)} s`);
  check('delivered exactly once, confirmed by the target\'s own hooks', !!conf && ['prompt-hook', 'stop-hook'].includes(conf.via) && lines.filter(e => /VÆKKET/.test(txt(e)) && e.type === 'assistant').length >= 1, conf?.via);
  check('one process on the target session; only the target wrote in it', agents().filter(x => x.sessionId === T).length === 1 && lines.every(e => !e.entrypoint || e.entrypoint === 'cli'));
  const d2 = b.send({ sessionId: T, instruction: 'E2E-test 2: svar kun med ordet IGEN.' });
  const c2 = await until(async () => b.delivery(d2.id).status === 'confirmed', 150_000);
  check('a second approved instruction later: woken again, carried out', !!c2 && said(T).some(e => e.type === 'assistant' && /IGEN/.test(txt(e))));

  // A CLOSED chat: no process holds it. The postbud continues it in the background under the same id, it carries out the
  // order with its whole history, and is closed again afterwards.
  const short = agents().find(x => x.sessionId === T)?.id;
  spawnSync(CLAUDE, ['stop', short || T.slice(0, 8)], { cwd: '/tmp', encoding: 'utf8', timeout: 60_000 });
  const closed = await until(async () => !agents().some(x => x.sessionId === T), 60_000);
  check('the target is closed (no process holds it)', !!closed);
  const d3 = b.send({ sessionId: T, instruction: 'E2E-test 3 (lukket chat): svar kun med ordet GENOPTAGET.' });
  const c3 = await until(async () => b.delivery(d3.id).status === 'confirmed' ? b.delivery(d3.id) : null, 240_000);
  const all = said(T);
  check('CLOSED chat: continued automatically under the SAME session id, carried out the order and answered',
    !!c3 && all.some(e => e.type === 'assistant' && /GENOPTAGET/.test(txt(e))), c3 ? `confirmed via ${c3.via}` : JSON.stringify(b.delivery(d3.id)).slice(0, 160));
  check('...with its whole history (the earlier answers are in the same session before it)',
    all.findIndex(e => e.type === 'assistant' && /KLAR/.test(txt(e))) < all.findIndex(e => e.type === 'assistant' && /GENOPTAGET/.test(txt(e))));
  const reclosed = await until(async () => !agents().some(x => x.sessionId === T) && !b.session(T).resumed_at, 120_000);
  check('...and is closed again afterwards (so opening it later gives no second process)', !!reclosed, JSON.stringify(agents().filter(x => x.sessionId === T)));
} catch (e) { check('no unexpected error', false, e.stack); }
finally {
  for (const x of agents().filter(y => y.cwd === PCWD || y.cwd === TCWD)) spawnSync(CLAUDE, ['stop', x.id || x.sessionId.slice(0, 8)], { cwd: '/tmp', encoding: 'utf8', timeout: 60_000 });

  b.close(); for (const dd of [TCWD, PCWD]) try { rmSync(dd, { recursive: true, force: true }); } catch {}
  console.log(`left: ${agents().filter(y => y.cwd === TCWD || y.cwd === PCWD).length} sessions`);
}
console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} s · target ${T} · state ${TD}`);
console.log(fails.length ? `DUMPET: ${fails.length} - ${fails.join(' | ')}` : 'ALT BESTAAET');
process.exit(fails.length ? 1 : 0);
