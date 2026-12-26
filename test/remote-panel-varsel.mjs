// B11 (masterplan v7 A3/A7, ejeren: «du får besked, når et punkt kræver dig»; accept: «en notifikation inden for 60 s»).
// The REAL gateway (cli.js serve, port 0) and the REAL Stop hook: three chats finish a turn - A asks the owner a question, C asks for
// approval of one exact action, B reports a finished task (🟢). Measured:
//   N1 A and C are in status.json `attention` within 60 s of their queue item (the gateway's 10-s round + the panel's 1-s read)
//   N2 B - an ordinary item - is never in it (watched for 2 more rounds), and nothing else is
//   N3 each entry is the chat's name and ONE line (at most 100 characters, no line break) - no other chat text
//   N4 the panel's own decision (remote-panel/Sources/AttentionLogic.swift + Panel.swift's reader, compiled with a small harness and fed the gateway's
//      status.json): one notification each for A and C, titled «<chat> venter på dig» with that one line; none for B; none the
//      second time; none for items older than the panel's start; a long multi-line line is still one line of 100
//   N6 (review F8) a failure of the round that lasts is logged once
//   N5 the wiring: Panel.swift reads `attention`, RequestNotifier.checkAttention posts each note, App.swift's 1-s timer calls it,
//      and the whole panel typechecks
// Isolated as test/remote-koe-k2.mjs (temp HOME/queue/state in $TMPDIR, a stand-in claude, C's isolation shim, port 0).
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, realpathSync, copyFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { userInfo } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'mcp-server', 'remote'), HOOK = join(SRC, 'bridge-hook.js');
const PANEL = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');
const SHIM = join(ROOT, 'test', 'remote-stop-isolation.cjs');
const REAL_HOME = userInfo().homedir, REAL_STATE = join(REAL_HOME, '.local', 'state', 'computer-mcp');
const TMP = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'varsel-')));
const D = { home: join(TMP, 'home'), remote: join(TMP, 'remote'), state: join(TMP, 'state'), bin: join(TMP, 'bin'), postbud: join(TMP, 'postbud'),
  projects: join(TMP, 'projects'), codex: join(TMP, 'codex'), wb: join(TMP, 'wb'), proj: join(TMP, 'proj') };
for (const d of Object.values(D)) mkdirSync(d, { recursive: true });
writeFileSync(join(TMP, 'stop-e2e-fixture'), 'test');
const CLAUDE = join(D.bin, 'claude'), LIVE = join(TMP, 'live.json'), CALLS = join(TMP, 'calls.log');
const KEY = randomBytes(32);
const ENV = {};
for (const [k, v] of Object.entries(process.env)) if (!/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_|NODE_OPTIONS$|STOP_E2E_ROOT$)/.test(k)) ENV[k] = v;
Object.assign(ENV, { CMCP_LANGUAGE: 'da',   // #1199: these checks read the Danish texts - the overview speaks English unless told Danish
  HOME: D.home, PATH: `${D.bin}:/usr/bin:/bin`, CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_CLAUDE_BIN: CLAUDE,
  CMCP_CLAUDE_PROJECTS: D.projects, CMCP_CODEX_SESSIONS: D.codex, CMCP_POSTBUD_DIR: D.postbud, CMCP_WHITEBOARD_DIR: D.wb, CMCP_REMOTE_TEST: '1',
  CMCP_REMOTE_KEYCHAIN: '0', CMCP_REMOTE_TEST_CONTROL_KEY: KEY.toString('hex'), CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CMCP_TEST_TRUST_HOOK: '1',
  CLAUDE_CODE_ENTRYPOINT: 'cli', CMCP_HIDDEN_RUN: '', STOP_E2E_ROOT: TMP, NODE_OPTIONS: `--require ${JSON.stringify(SHIM)}` });
for (const k of Object.keys(process.env)) if (/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_)/.test(k) && !(k in ENV)) delete process.env[k];
// #1199 D1: this test reads Danish texts (the panel's and the gateway's) - set after the CMCP_ clean-up above (English: test/i18n-panel.mjs)
process.env.CMCP_LANGUAGE = ENV.CMCP_LANGUAGE = 'da';
Object.assign(process.env, ENV);
createRequire(import.meta.url)(SHIM);
let g = null;
const done = (code) => { try { g?.kill('SIGKILL'); } catch { /* gone */ } if (process.env.KEEP_VARSEL_TMP !== '1') rmSync(TMP, { recursive: true, force: true }); process.exit(code); };
const abort = (why) => { console.log(`PRE-FLIGHT ABORT: ${why} - nothing was run`); done(2); };
writeFileSync(CLAUDE, `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2);
if (a[0] === 'agents') { process.stdout.write(fs.readFileSync(${JSON.stringify(LIVE)}, 'utf8')); process.exit(0); }
fs.appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify({ k: 'MODEL', argv: a }) + '\\n'); process.exit(99);
`);
chmodSync(CLAUDE, 0o755);
writeFileSync(LIVE, '[]');
const under = (p, root) => p === root || String(p).startsWith(root + '/');
for (const [k, p] of Object.entries(D)) if (under(p, REAL_HOME) || under(p, REAL_STATE)) abort(`${k} ${p} lies in the real home`);
const { signPayload, readJSON, PATHS, DIR } = await import(join(SRC, 'state.js'));
const { Bridge, resolveClaude } = await import(join(SRC, 'bridge.js'));
if (DIR !== D.remote) abort(`this process's queue is ${DIR}`);
if (resolveClaude() !== CLAUDE) abort(`resolveClaude() gives ${resolveClaude()}`);

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s+/g, ' ').slice(0, 500) : ''}`); if (!c) fails.push(l); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(200); } return null; };
const hook = (mode, input) => spawnSync(process.execPath, ['--no-warnings', HOOK, mode], { env: ENV, input: JSON.stringify(input), encoding: 'utf8', timeout: 60_000 });
const LIMIT_MS = 60_000;                                         // the promise: a notification within 60 s

try {
  const panelStart = Date.now();                                 // the panel (and its gateway) start here
  writeFileSync(PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none' }, projectRoots: [D.proj], extraRedirectOrigins: ['http://127.0.0.1:1'], whiteboard: { controlBoard: false, agents: false }, postbud: { onDemand: false } }));
  writeFileSync(PATHS.control, JSON.stringify(signPayload(KEY, { v: 1, seq: 1, remoteEnabled: true, terminalUntil: Date.now() + 3600_000, stopEpoch: 0, revokedClients: [], approvals: {} })));
  let err = '';
  g = spawn(process.execPath, [join(SRC, 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'ignore', 'pipe'] });
  g.stderr.on('data', d => { err += d; });
  // the gateway is up and its attention round has run once (so the items below come AFTER a round - the 60 s are measured honestly)
  const up = await until(() => { if (g.exitCode !== null) throw new Error(`gateway exited ${g.exitCode}: ${err.slice(-400)}`); const s = readJSON(PATHS.status); return s?.pid === g.pid && s.port ? s : null; }, 120_000);
  if (!up) throw new Error(`gateway did not start: ${err.slice(-300)}`);
  // the 60 s are measured against the gateway's PERIODIC round, so the items below are made only after its first round has run
  // (a loaded Mac delayed that first round by 20-50 s, measured 20/11 at load ~110 - the 90-s mutant then passed by luck)
  const firstAt = await until(() => Array.isArray(readJSON(PATHS.status)?.attention) && Date.now(), 180_000);
  check('setup: the gateway\'s first attention round has run (status.json `attention` is there) before the chats ask', !!firstAt, firstAt ? '' : 'not within 180 s');
  if (!firstAt) throw new Error('the first attention round never ran');
  console.log(`gateway up on ${up.port}; its first attention round ran ${firstAt - up.heartbeatAt} ms after the first status`);

  const b = new Bridge();
  const mk = (name) => {
    const sid = randomUUID(), cwd = join(D.proj, name); mkdirSync(cwd, { recursive: true });
    const dir = join(D.projects, cwd.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(dir, { recursive: true });
    const tx = join(dir, `${sid}.jsonl`); writeFileSync(tx, JSON.stringify({ type: 'user', sessionId: sid, cwd, message: { role: 'user', content: 'Start' } }) + '\n');
    b.register({ agent: 'claude', sessionId: sid, label: `chat ${name}`, cwd, transcript: tx, waitMinutes: 0 });
    return { sid, cwd, tx, name: `chat ${name}` };
  };
  const A = mk('A'), B = mk('B'), C = mk('C');
  writeFileSync(LIVE, JSON.stringify([A, B, C].map(x => ({ id: x.sid.slice(0, 8), sessionId: x.sid, name: x.name, cwd: x.cwd, kind: 'interactive', status: 'idle', pid: process.pid }))));
  const QUESTION = 'Modulet er bygget, og prøverne er grønne.\nJeg har én ting tilbage, som kræver dit valg.\n\nSkal jeg deploye det til prod nu, eller vente til i morgen?';
  // each chat's turn is queued the way its Stop hook queues it (Bridge.reportTurn, what bridge-hook.js claude-stop calls) - in this
  // process, at once after the gateway's round, so a slow hook start on a loaded Mac cannot shorten the 60 s being measured
  b.reportTurn({ agent: 'claude', sessionId: A.sid, body: QUESTION, cwd: A.cwd });
  b.reportTurn({ agent: 'claude', sessionId: B.sid, body: '**Test · 🟢 færdig**\nAlt er bygget og testet. Intet venter.', cwd: B.cwd });
  b.reportTurn({ agent: 'claude', sessionId: C.sid, body: 'Jeg vil gerne gøre én ting.\n\n```cmcp-approval\n' + JSON.stringify({ action: 'git push origin main', risk: 'high', why: 'varsel-test' }) + '\n```\nMå jeg?', cwd: C.cwd, verified: true });
  // and once through the REAL Stop hook too (a fourth chat, the same question): its item is there as well
  const H = mk('H');
  writeFileSync(LIVE, JSON.stringify([A, B, C, H].map(x => ({ id: x.sid.slice(0, 8), sessionId: x.sid, name: x.name, cwd: x.cwd, kind: 'interactive', status: 'idle', pid: process.pid }))));
  hook('claude-stop', { session_id: H.sid, cwd: H.cwd, transcript_path: H.tx, last_assistant_message: QUESTION });
  const item = (sid) => b.db.prepare('SELECT * FROM items WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(sid);
  const iA = item(A.sid), iB = item(B.sid), iC = item(C.sid), iH = item(H.sid);
  check('setup: each chat\'s turn is in the queue (A a question, B a finished task, C an approval request, H the same question through the real Stop hook)', iA?.kind === 'question' && iB?.kind === 'done' && iC?.kind === 'question' && iH?.kind === 'question' && b.approvalsPending().some(x => x.session_id === C.sid), JSON.stringify([iA?.kind, iB?.kind, iC?.kind, iH?.kind]));
  const seen = {};
  const t0 = Math.min(iA.created_at, iC.created_at);
  let bSeen = false, other = [];
  await until(() => {
    const att = readJSON(PATHS.status)?.attention || [];
    for (const e of att) {
      if (e.session === A.sid && !seen.A) seen.A = { at: Date.now(), e };
      if (e.session === C.sid && !seen.C) seen.C = { at: Date.now(), e };
      if (e.session === H.sid && !seen.H) seen.H = { at: Date.now(), e };
      if (e.session === B.sid) bSeen = true;
      if (![A.sid, C.sid, H.sid].includes(e.session)) other.push(e);
    }
    return seen.A && seen.C && seen.H;
  }, LIMIT_MS + 5_000 - (Date.now() - t0));
  const after = Date.now() + 21_000;                              // watch two more rounds for B
  await until(() => { for (const e of readJSON(PATHS.status)?.attention || []) { if (e.session === B.sid) bSeen = true; if (![A.sid, C.sid, H.sid].includes(e.session)) other.push(e); } return Date.now() > after; }, 25_000);
  const tA = seen.A ? seen.A.at - iA.created_at : null, tC = seen.C ? seen.C.at - iC.created_at : null, tH = seen.H ? seen.H.at - iH.created_at : null;
  console.log(`time A's question -> attention ${tA} ms; C's approval -> attention ${tC} ms; H (real Stop hook) -> attention ${tH} ms`);
  check('N1 a question to the owner is in the panel\'s status within 60 s of the chat asking', tA != null && tA <= LIMIT_MS, `${tA} ms`);
  check('N1 ...an approval request too', tC != null && tC <= LIMIT_MS, `${tC} ms`);
  check('N1 ...and a question queued by the real Stop hook', tH != null && tH <= LIMIT_MS, `${tH} ms`);
  check('N2 an ordinary item (🟢 finished, nothing waits) never is - watched two more rounds - and nothing else is', !bSeen && other.length === 0, JSON.stringify(other).slice(0, 200));
  const ok1 = (e, name) => e && e.chat === name && typeof e.line === 'string' && e.line.length > 0 && e.line.length <= 100 && !/\n/.test(e.line) && JSON.stringify(Object.keys(e).sort()) === '["at","chat","key","line","session"]';
  check('N3 each entry is the chat\'s name and ONE line (≤ 100 characters, no line break; for a question the question itself, review F7) - the key, the time and the session, nothing more',
    ok1(seen.A?.e, A.name) && ok1(seen.C?.e, C.name) && ok1(seen.H?.e, H.name) && seen.A.e.line === 'Skal jeg deploye det til prod nu, eller vente til i morgen?' && /godkendelse .* venter/.test(seen.C.e.line) && seen.A.e.key === `i:${iA.id}`,
    JSON.stringify([seen.A?.e, seen.C?.e]));
  const snap = join(TMP, 'status-copy.json'); copyFileSync(PATHS.status, snap);

  // ---------- N4: the panel's own decision, from that status.json ----------
  const HARNESS = join(TMP, 'varsel-harness');
  let R = null;
  try {
    execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
      '-o', HARNESS, ...['Control.swift', 'Panel.swift', 'ApprovalLogic.swift', 'TerminalLogic.swift', 'AttentionLogic.swift', 'I18n.swift', 'GatewayStartLogic.swift', 'ConnLogic.swift'].filter(f => !['GatewayStartLogic.swift', 'ConnLogic.swift'].includes(f) || existsSync(join(PANEL, f))).map(f => join(PANEL, f)), join(ROOT, 'test', 'remote-panel-varsel-harness.swift')], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });
    R = JSON.parse(execFileSync(HARNESS, [snap, String(panelStart), String(Date.now() + 10 * 60_000)], { encoding: 'utf8', timeout: 30_000 }).trim().split('\n').pop());
  } catch (e) { check('N4 the panel\'s attention logic compiles and runs', false, e.message.slice(0, 300)); }
  if (R) {
    const byKey = Object.fromEntries(R.notes.map(n => [n.key, n]));
    const nA = byKey[seen.A?.e.key], nC = byKey[seen.C?.e.key], nH = byKey[seen.H?.e.key];
    check('N4 the panel posts exactly one notification each for A, C and H: «<chat> venter på dig» + that one line',
      R.notes.length === 3 && nH?.title === `${H.name} venter på dig` && nA?.title === `${A.name} venter på dig` && nA.body === seen.A.e.line && nC?.title === `${C.name} venter på dig` && nC.body === seen.C.e.line, JSON.stringify(R.notes));
    check('N4 ...none for B, none the second time, none for items that were there before the panel started', !R.notes.some(n => n.title.startsWith(B.name)) && R.again.length === 0 && R.late.length === 0, JSON.stringify([R.again, R.late]));
    check('N4 ...a long, multi-line line from the gateway is still ONE line of at most 100 characters (and the name one line)',
      R.long.length === 1 && R.long[0].body.length <= 100 && !/\n/.test(R.long[0].body) && !/\n/.test(R.long[0].title) && R.lineMax === 100, JSON.stringify(R.long));
  }

  // ---------- N5: the wiring in the panel ----------
  const src = (f) => readFileSync(join(PANEL, f), 'utf8');
  const sup = src('Support.swift'), app = src('App.swift'), pan = src('Panel.swift');
  const fnBody = (/func checkAttention\(_ rows: \[AttentionRow\]\) \{([\s\S]*?)\n    \}/.exec(sup) || [])[1] || '';
  check('N5 RequestNotifier.checkAttention asks AttentionLogic and posts each note with its title and its one line - nothing else',
    /attentionNotes\(rows, seen: seenAttention, since: startedAt\)/.test(fnBody) && /for n in r\.notes \{ post\(n\.title, n\.body\) \}/.test(fnBody) && /seenAttention = r\.seen/.test(fnBody), fnBody);
  check('N5 ...the panel\'s 1-s timer calls it with the snapshot\'s attention, and Panel reads `attention` from status.json',
    /Timer\(timeInterval: 1, repeats: true\)[\s\S]{0,400}RequestNotifier\.shared\.checkAttention\(Panel\.shared\.snap\.attention\)/.test(app) && /s\.attention = attentionRows\(d\["attention"\]\)/.test(pan), '');
  let tc = 'not run';
  try { execFileSync('/usr/bin/xcrun', ['swiftc', '-typecheck', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`, ...readdirSync(PANEL).filter(f => f.endsWith('.swift')).sort().map(f => join(PANEL, f))], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 900_000 }); tc = 'TYPECHECK-OK'; }
  catch (e) { tc = String(e.stderr || e.message).slice(0, 400); }
  check('N5 ...and the whole panel typechecks with it', tc === 'TYPECHECK-OK', tc);
  // ---------- N6 (review F8): a failure of the attention round that lasts is logged ONCE, not every 10 s ----------
  const errs = () => (existsSync(PATHS.activity) ? readFileSync(PATHS.activity, 'utf8').trim().split('\n') : []).filter(l => /"kind":"attention"/.test(l)).length;
  const before = errs();
  b.db.exec('ALTER TABLE items RENAME TO items_hidden_n6');     // the overview cannot read the queue's items now
  await sleep(35_000);                                            // 3 of the gateway's rounds
  const during = errs() - before;
  b.db.exec('ALTER TABLE items_hidden_n6 RENAME TO items');
  check('N6 an attention round that keeps failing is logged once, not every 10 s (3 rounds, 1 line)', during === 1, `${during} line(s)`);
  check('no model call anywhere', !existsSync(CALLS), existsSync(CALLS) ? readFileSync(CALLS, 'utf8').slice(0, 200) : '');
  b.close();
} catch (e) {
  check(`the test itself did not fail: ${e.message}`, false, e.stack);
} finally {
  if (g) { g.kill('SIGTERM'); await until(() => g.exitCode !== null || g.signalCode !== null, 15_000); }
}
console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'ALT BESTAAET');
done(fails.length ? 1 : 0);
