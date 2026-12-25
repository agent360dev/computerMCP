// The panel's overview (#871 skive 1-3): `cli.js overview --json` - macOS permissions as the GATEWAY measured them, the apps
// Computer MCP may control, and what ChatGPT may do with each chat (see / send / wake), each with the rule that gave it.
// A real queue (Bridge) in a temp folder, a stand-in for Claude Code's process list, a temp state folder for the app locks.
// Never the live state: CMCP_REMOTE_DIR and CMCP_STATE_DIR point into a fresh temp folder before anything is imported.
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pov-'));
const DIR = join(BASE, 'remote'), STATE = join(BASE, 'state');
mkdirSync(DIR, { recursive: true }); mkdirSync(join(STATE, 'laase'), { recursive: true });
process.env.CMCP_REMOTE_DIR = DIR; process.env.CMCP_STATE_DIR = STATE;
process.env.CMCP_LANGUAGE = 'da';   // #1199: these checks read the Danish texts - the overview speaks English unless told Danish (also the CLI child below)
delete process.env.CMCP_MODE; delete process.env.CMCP_BACKGROUND;
const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { panelOverview, chatPermissions, neverApps } = await import(join(ROOT, 'mcp-server', 'remote', 'panel-overview.js'));
const { STATUS_IKON_ID } = await import(join(ROOT, 'mcp-server', 'status.js'));

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 260) : ''}`); if (!c) fails.push(l); };
const NOW = Date.now();
const id = (n) => `${String(n).repeat(8).slice(0, 8)}-aaaa-4bbb-8ccc-00000000000${n}`;
const SECRET = 'HEMMELIGT-CHATINDHOLD-7731';

const b = new Bridge(DIR);
const S = { idle: id(1), busy: id(2), mod: id(3), codex: id(4), full: id(5), notx: id(6), cxnotx: id(7) };
const TX = join(BASE, 'tx'); mkdirSync(TX);
for (const [k, sid] of Object.entries(S)) {
  const f = join(TX, `${k}.jsonl`);
  if (k !== 'notx') writeFileSync(f, JSON.stringify({ type: 'user', message: { content: `${SECRET} i samtalen` } }) + '\n');
  // cxnotx: a Codex chat registered WITHOUT its rollout - codexDeliver finds it with findTranscript (review skive 1-3 #2)
  b.register({ agent: k.startsWith('cx') || k === 'codex' ? 'codex' : 'claude', sessionId: sid, label: `chat-${k}`, transcript: k === 'cxnotx' ? null : f, waitMinutes: 0 });
}
// chat-written text everywhere it can be: a question, a doorbell, instructions waiting, an approval request
b.enqueue({ agent: 'claude', sessionId: S.idle, body: `**X · 🟡 venter dit valg**\n${SECRET} skal jeg?`, doorbell: true });
b.send({ sessionId: S.idle, instruction: `${SECRET} gør det` });
for (let i = 0; i < 5; i++) b.send({ sessionId: S.full, instruction: `${SECRET} nr ${i}` });
b.reportTurn({ agent: 'claude', sessionId: S.busy, body: `Må jeg?\n\`\`\`cmcp-approval\n{"action":"${SECRET} handling","risk":"low","why":"${SECRET}"}\n\`\`\`` });
b.modBeat(S.mod, 4242);
const live = [{ sessionId: S.busy, pid: 21, kind: 'interactive', status: 'busy' }, { sessionId: S.idle, pid: 22, kind: 'interactive', status: 'idle' },
  { sessionId: S.mod, pid: 23, kind: 'interactive', status: 'idle' },
  { sessionId: 'ffffffff-aaaa-4bbb-8ccc-000000000099', pid: 24, kind: 'interactive', status: 'idle', name: 'uregistreret-chat' },
  { sessionId: 'eeeeeeee-aaaa-4bbb-8ccc-000000000098', pid: 25, kind: 'background', status: 'idle', name: 'computer-mcp-postbud-x' },
  { sessionId: 'dddddddd-aaaa-4bbb-8ccc-000000000097', pid: 26, kind: 'background', status: 'idle', name: 'eget-baggrundsnavn' },
  { sessionId: 'cccccccc-aaaa-4bbb-8ccc-000000000096', pid: 27, kind: 'background', status: 'idle', name: 'computer-mcp-postbud-k1abc9' }];
// the queue OWNS two background sessions (owned_background, as postbud.js records them): one with a postbud-like name, one with
// a name of its own - both are the postbud's, neither is a chat. The third is unowned with K1's postbud name (the name guard).
b.ownBackground({ sessionId: 'eeeeeeee-aaaa-4bbb-8ccc-000000000098', kind: 'postbud', name: 'computer-mcp-postbud-x', pid: 25 });
b.ownBackground({ sessionId: 'dddddddd-aaaa-4bbb-8ccc-000000000097', kind: 'postbud', name: 'eget-baggrundsnavn', pid: 26 });
const client = (scopes) => [{ name: 'ChatGPT', scopes, sessions: 1, lastSeen: NOW }];
const ON = { st: { terminalUntil: NOW + 3600_000, clients: client(['read', 'execute']) }, remote: { hold: null } };
const ov = (over = {}) => panelOverview({ db: b.db, live, now: NOW, config: { postbud: { onDemand: false } }, ...ON, ...over });
const chat = (o, k) => o.chats.list.find(c => c.session === (S[k] || k));

// ---------- 1. the JSON's form ----------
const o = ov();
check('form: v, at and the three parts', o.v === 1 && o.at === NOW && !!o.macos && !!o.apps && !!o.chats && Array.isArray(o.chats.list));
check('form: macos has exactly Tilgængelighed and Skærmoptagelse, each with ok/app/settings path/link',
  o.macos.rows.map(r => r.id).join(',') === 'accessibility,screenRecording' && o.macos.rows.every(r => 'ok' in r && r.app === 'dk.agent360.computer-mcp.remote'
    && /^Systemindstillinger › Anonymitet og sikkerhed › /.test(r.settingsPath) && /^x-apple\.systempreferences:/.test(r.link)), JSON.stringify(o.macos.rows[0]));
check('form: apps has the four enforced lists + the rest, nothing else', o.apps.rules.map(r => r.id).join(',') === 'never,password-apps,once-per-session,send-asks' && !!o.apps.others && Array.isArray(o.apps.inUse));
check('form: every chat has chat/session/agent/registered/active/state and see/send/wake, each with ok + rule + code',
  o.chats.list.length && o.chats.list.every(c => typeof c.chat === 'string' && c.session && c.agent && typeof c.registered === 'boolean' && 'active' in c
    && ['see', 'send', 'wake'].every(k => 'ok' in c.may[k] && typeof c.may[k].rule === 'string' && typeof c.may[k].code === 'string' && typeof c.may[k].why === 'string')));

// ---------- 2. chats: the rules the gateway uses ----------
const un = chat(o, 'ffffffff-aaaa-4bbb-8ccc-000000000099');
check('an open chat WITHOUT registration is listed, may be seen, may NOT be sent to or woken (rule not-registered)',
  un && un.registered === false && un.may.see.ok === true && un.may.send.ok === false && un.may.send.rule === 'not-registered' && un.may.wake.ok === false && un.may.wake.rule === 'not-registered', JSON.stringify(un?.may));
check("the postbud's own background sessions are not listed as chats: owned by the queue (any name), or K1's postbud name",
  !o.chats.list.some(c => /postbud|eget-baggrundsnavn/.test(c.chat)) && o.chats.list.some(c => c.chat === 'uregistreret-chat'), o.chats.list.map(c => c.chat).join(','));
check('registered, idle, no mod, postbud not checking, on-demand off: may send, may NOT be woken (nothing-can-start)',
  chat(o, 'idle').may.send.ok === true && chat(o, 'idle').may.wake.ok === false && chat(o, 'idle').may.wake.rule === 'nothing-can-start', JSON.stringify(chat(o, 'idle').may.wake));
check('the same chat WITH its mod checking: wake = yes through the mod', chat(o, 'mod').may.wake.ok === true && chat(o, 'mod').may.wake.rule === 'mod');
check('a busy chat: wake not needed (takes it when its turn ends)', chat(o, 'busy').may.wake.ok === true && chat(o, 'busy').may.wake.rule === 'busy');
check('aktiv/inaktiv: open process = active, no process = inactive', chat(o, 'idle').active === true && chat(o, 'codex').active === false);
check('5 instructions already waiting: may NOT send (line-full)', chat(o, 'full').may.send.ok === false && chat(o, 'full').may.send.rule === 'line-full');
check('a registered chat whose conversation file is missing: may NOT be seen (no-conversation)', chat(o, 'notx').may.see.ok === false && chat(o, 'notx').may.see.rule === 'no-conversation');
const offT = ov({ st: { terminalUntil: 0, clients: client(['read', 'execute']) } });
check('Terminal access OFF: no chat may be sent to or woken (rule terminal-off), seeing still works',
  offT.chats.list.filter(c => c.registered).every(c => c.may.send.ok === false && c.may.send.rule === 'terminal-off' && c.may.wake.ok === false && c.may.wake.rule === 'terminal-off')
  && chat(offT, 'idle').may.see.ok === true && offT.chats.terminal.on === false, JSON.stringify(chat(offT, 'idle').may));
check('Terminal OFF comes before "not registered" - the gateway checks Terminal first (tools.js call())', chat(offT, 'ffffffff-aaaa-4bbb-8ccc-000000000099').may.send.rule === 'terminal-off');
const ro = ov({ st: { terminalUntil: NOW + 3600_000, clients: client(['read']) } });
check('a read-only connection: may see, may NOT send or wake (no-execute-connection)', chat(ro, 'idle').may.see.ok === true && chat(ro, 'idle').may.send.rule === 'no-execute-connection' && chat(ro, 'idle').may.wake.rule === 'no-execute-connection');
const none = ov({ st: { terminalUntil: NOW + 3600_000, clients: [] } });
check('no connection at all: may not even see (no-connection)', chat(none, 'idle').may.see.ok === false && chat(none, 'idle').may.see.rule === 'no-connection');
const down = ov({ remote: { hold: 'Emergency STOP is active' } });
check('Remote off / STOP: nothing allowed, the reason is the gateway\'s own (remote-off)', down.chats.list.every(c => ['see', 'send', 'wake'].every(k => c.may[k].ok === false && c.may[k].rule === 'remote-off')) && /STOP/.test(chat(down, 'idle').may.see.why) && down.chats.terminal.on === false);
b.postbudBeat();
const pb = panelOverview({ db: b.db, live, now: Date.now(), config: { postbud: { onDemand: false } }, ...ON });
check('the postbud checking the queue: the idle chat can be woken (postbud)', chat(pb, 'idle').may.wake.ok === true && chat(pb, 'idle').may.wake.rule === 'postbud');
b.db.prepare("DELETE FROM orchestration WHERE k = 'postbud'").run();
const od = ov({ config: { postbud: { onDemand: true } } });
check('postbud on demand (config) and not stopped by the owner: the gateway starts it (postbud-on-demand)', chat(od, 'idle').may.wake.rule === 'postbud-on-demand');
const odOff = ov({ config: { postbud: { onDemand: true } }, offMarker: true });
check('...but after the owner stopped it (postbud-off): nothing can start it', chat(odOff, 'idle').may.wake.ok === false && chat(odOff, 'idle').may.wake.rule === 'nothing-can-start');
const RX = join(TX, 'rollout-cxnotx.jsonl');
const cx = ov({ heldOpenBy: (f) => (f && (f.endsWith('codex.jsonl') || f === RX) ? [777] : []), findTx: (a, sid) => (a === 'codex' && sid === S.cxnotx ? RX : null), codexInstalled: true });
// review skive 1-3 #2: codexDeliver REFUSES an open Codex chat - so it may not be sent to either, and it is active (open in a window)
check('a Codex chat open in a window: may NOT be sent to and NOT woken (codex-open), and it stands as active',
  chat(cx, 'codex').may.send.ok === false && chat(cx, 'codex').may.send.rule === 'codex-open' && chat(cx, 'codex').may.wake.ok === false && chat(cx, 'codex').may.wake.rule === 'codex-open'
  && chat(cx, 'codex').active === true, JSON.stringify(chat(cx, 'codex')));
// review r1 lav 2: the row does not say «aktiv» and «INAKTIV» at once
check('...and its state label is not INAKTIV (it is open in a window)', chat(cx, 'codex').stateLabel === 'ÅBEN I ET VINDUE (Codex)' && !/INAKTIV/.test(chat(cx, 'codex').stateLabel || ''), chat(cx, 'codex').stateLabel);
check('...also when the registration has no rollout and codexDeliver finds it with findTranscript',
  chat(cx, 'cxnotx').may.send.rule === 'codex-open' && chat(cx, 'cxnotx').may.wake.rule === 'codex-open' && chat(cx, 'cxnotx').active === true, JSON.stringify(chat(cx, 'cxnotx')));
const cxClosed = ov({ codexInstalled: true });
check('a closed Codex chat: may send, wake through codex exec resume, inactive', chat(cxClosed, 'codex').may.send.ok === true && chat(cxClosed, 'codex').may.wake.rule === 'codex-resume' && chat(cxClosed, 'codex').active === false);
const noCodex = ov({ codexInstalled: false });
check('Codex not installed: a Codex chat may NOT be sent to or woken (codex-not-installed); Claude chats are untouched',
  chat(noCodex, 'codex').may.send.rule === 'codex-not-installed' && chat(noCodex, 'codex').may.wake.rule === 'codex-not-installed' && chat(noCodex, 'idle').may.send.ok === true);
const unk = panelOverview({ db: b.db, live: null, now: NOW, config: { postbud: { onDemand: false } }, ...ON });
check('process list unreadable: wake is UNKNOWN (null), never yes; active is unknown', chat(unk, 'idle').may.wake.ok === null && chat(unk, 'idle').active === null);

// ---------- 3. apps ----------
check('a password app (1Password) stands as refused in background (default) - never approvable', (() => { const r = o.apps.rules.find(x => x.id === 'password-apps'); return r.apps.includes('com.1password.1password') && r.label === 'Afvist i baggrund' && o.apps.background === true; })());
check('the status icon and the Remote panel stand under «Aldrig» - read from index.js itself', (() => { const r = o.apps.rules.find(x => x.id === 'never'); return r.known && r.apps.includes(STATUS_IKON_ID) && r.apps.includes('dk.agent360.computer-mcp.remote'); })());
check('if index.js\'s list cannot be found, «Aldrig» says so (known=false), never a guessed list', neverApps('nothing here') === null);
check('terminals ask once per session; message apps ask per message', o.apps.rules.find(x => x.id === 'once-per-session').apps.includes('com.apple.Terminal') && o.apps.rules.find(x => x.id === 'send-asks').apps.includes('net.whatsapp.WhatsApp'));
check('the rest follows CMCP_MODE (allow by default)', o.apps.mode === 'allow' && /allow/.test(o.apps.others.why));
writeFileSync(join(STATE, 'laase', 'com.apple.TextEdit.lock'), String(process.pid));
const lk = ov({ locks: null });
check('an app another agent is acting in right now (programlaas lock file) is listed with its living owner', lk.apps.inUse.some(x => x.app === 'com.apple.TextEdit' && x.pid === process.pid && x.ownerAlive === true), JSON.stringify(lk.apps.inUse));
check('the lock folder rule is the same as programlaas.js', readFileSync(join(ROOT, 'mcp-server', 'programlaas.js'), 'utf8').includes("join(process.env.CMCP_STATE_DIR || join(homedir(), '.local', 'state', 'computer-mcp'), 'laase')"));

// ---------- 4. macOS: the gateway's measurement, never this process ----------
const probe = (p) => ov({ st: { ...ON.st, permissionsProbe: p } }).macos.rows;
const m1 = probe({ accessibility: true, screenRecording: false, at: NOW, byPanel: { ok: true, parent: '/x/ComputerMCPRemote' } });
check('measured: Tilgængelighed on = ok, Skærmoptagelse off = mangler, with the link to its page', m1[0].ok === true && m1[1].ok === false && /Privacy_ScreenCapture$/.test(m1[1].link));
check('no measurement = unknown (null), never ok', probe(null).every(r => r.ok === null));
check('a measurement from a gateway NOT started by the panel is not used (it measured another app)', probe({ accessibility: true, screenRecording: true, at: NOW, byPanel: { ok: false, parent: 'Terminal' } }).every(r => r.ok === null));
check('attribution: the app macOS asks about is the panel, with the parent the gateway recorded', ov({ st: { ...ON.st, permissionsProbe: { accessibility: true, screenRecording: true, at: NOW, byPanel: { ok: true, parent: '/x/ComputerMCPRemote' } } } }).macos.attribution.gatewayParent === '/x/ComputerMCPRemote');
check('given to an OLDER build (tccd) = mangler, with the − / + fix', (() => { const r = ov({ st: { ...ON.st, permissions: { mismatch: true, services: ['Accessibility'], granted: 'a'.repeat(40), running: 'b'.repeat(40) } } }).macos.rows[0]; return r.ok === false && r.state === 'old-build' && /tryk −/.test(r.fix) && /^Systemindstillinger › /.test(r.fix) && /press −/.test(r.fixEn); })());
check('the panel\'s fix and state texts are Danish (the English ones beside them for ChatGPT)', m1[1].fix.includes('slå «Computer MCP Remote» til') && /^fra - målt/.test(m1[1].says)
  && !/Privacy & Security|switch on/.test(m1[1].fix) && /switch on/.test(m1[1].fixEn), m1[1].fix);

// ---------- 4b. «Chats og kø» (20/11): the queue's facts on every registered row, unregistered rows have none ----------
check('queue: every registered row carries chatOverview\'s facts for QueueLogic.swift (approval, task + receipts, since, process, ONE line, action, next, owner); an unregistered one none',
  o.chats.list.filter(c => c.registered).every(c => c.queue && ['approval', 'task', 'since', 'process', 'conversationAt', 'line', 'action', 'next', 'owner'].every(k => k in c.queue) && c.queue.line.length <= 100 && !/\n/.test(c.queue.line))
  && o.chats.list.filter(c => !c.registered).every(c => !('queue' in c)), JSON.stringify(chat(o, 'busy')?.queue));
check('queue: the busy chat\'s waiting approval is its line and its action («godkend eller afvis»); a waiting delivery is the task, with its receipts',
  /^godkendelse apr_\w+ \(low\) venter$/.test(chat(o, 'busy').queue.line) && /godkend eller afvis/.test(chat(o, 'busy').queue.action)
  && chat(o, 'full').queue.task?.state === 'queued' && chat(o, 'full').queue.task.at.queued > 0 && chat(o, 'full').queue.task.at.delivered === null, JSON.stringify([chat(o, 'busy').queue, chat(o, 'full').queue.task]));

// ---------- 5. no chat content, anywhere ----------
for (const [name, x] of [['all on', o], ['terminal off', offT], ['postbud', pb], ['unknown', unk]])
  check(`no chat content in the JSON (${name}): not the question, the instructions, the approval or the conversation`, !JSON.stringify(x).includes(SECRET));

// ---------- 6. the CLI end to end, against this temp folder only ----------
const bin = join(BASE, 'claude'); writeFileSync(bin, `#!/bin/sh\necho '${JSON.stringify(live)}'\n`); chmodSync(bin, 0o755);
writeFileSync(join(DIR, 'status.json'), JSON.stringify({ pid: process.pid, panelPid: process.ppid, runId: 'r1', port: 47999, remoteEnabled: true, heartbeatAt: Date.now(),
  terminalUntil: Date.now() + 3600_000, clients: client(['read', 'execute']), permissionsProbe: { accessibility: true, screenRecording: true, at: Date.now(), byPanel: { ok: true, parent: '/x' } } }));
b.close?.();
let out = '', code = 0;
try { out = execFileSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'overview', '--json'],
  { env: { ...process.env, CMCP_REMOTE_DIR: DIR, CMCP_STATE_DIR: STATE, CMCP_CLAUDE_BIN: bin }, encoding: 'utf8', timeout: 30_000 }); } catch (e) { code = e.status ?? 1; out = String(e.stdout || ''); }
let j = null; try { j = JSON.parse(out); } catch { /* not JSON */ }
check('cli.js overview --json: exit 0 and one JSON object', code === 0 && !!j, out.slice(0, 200));
check('the CLI reads the temp folder: remote up, macOS on, the registered chats and the unregistered open one', j?.chats.remote.up === true && j.macos.rows.every(r => r.ok === true)
  && j.chats.list.filter(c => c.registered).length === 7 && j.chats.list.some(c => !c.registered && c.chat === 'uregistreret-chat'), JSON.stringify(j?.chats?.remote));
check('the CLI output has no chat content either', !out.includes(SECRET));
check('the CLI opened the queue read-only: nothing changed in it', (() => { const b2 = new Bridge(DIR); const n = b2.db.prepare('SELECT COUNT(*) n FROM deliveries').get().n; return n === 6; })());
writeFileSync(join(BASE, 'eksempel.json'), JSON.stringify(j, null, 1));
console.log(`example: ${join(BASE, 'eksempel.json')}`);

console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
