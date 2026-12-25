// 0.5.1 (26/11-2026): an instruction behind another one in its chat's line says what it waits for, and one that landed another
// way can be withdrawn. Found in one project chat 23-26/11 (bridge.sqlite, read only): #1167 waited for #1166, which was
// blocked on the owner's answer, and the bridge hands over only a chat's OLDEST waiting instruction - so #1168, #1171, #1172 and
// #1190 (no dependency of their own) waited 2.5 days while their reason said «the postbud wakes it within about 10 seconds».
// There was no way to withdraw an instruction without sending a new one (bridge_send with replaces).
//   W1 withdraw-pending        a pending instruction is withdrawn: status superseded, lifecycle «withdrawn», the reason kept,
//                              its «blocked» receipt cleared
//   W2 never-what-went-in      one that was handed over (or confirmed) is not withdrawn - it is history; nothing changes
//   W3 reason-required         no reason, no withdrawal
//   W4 behind-says-behind      the waiting list says «waits behind #B», and that #B waits for #A, which is blocked - never the postbud text
//   W5 sweep-names-the-chain   the sweep marks the one behind as blocked with that reason, and replaces a stale «postbud» reason
//   W6 withdrawn-head-frees    withdrawing #B makes #C the chat's next: pendingFor gives it, and it waits behind nothing
//   W7 cli                     cli.js bridge withdraw: 0 for a pending one, 1 for one that went in, 2 for a call without --why
//   W8 no-futile-wake          the postbud wakes nothing for a chat whose line is held, and wakes the next one once it is free
//   W9 given-back-stays        (0.5.1 review) one that was handed over and came back to the queue after a limit (attempts 0) is not
//                              withdrawn - it may be in the chat's conversation - and the cli says so
//   W10 dependent-not-held     (review) withdrawing one another waiting instruction depends on is refused, unless both go together
//   W11 behind-old-reason-goes (review) behind a head that is merely in progress, an old «postbud» receipt is cleared, never kept
//   W12 no-receipt-on-withdrawn (review) markBlocked never stamps a withdrawn one (it would read «blocked» again)
//   W13 all-or-none        (review 26/11) the cli checks every id first: one that cannot go stops the call, and nothing is withdrawn
// Isolated: temp CMCP_REMOTE_DIR / CMCP_STATE_DIR / HOME, a stand-in claude that only lists sessions; no gateway, no port, no model.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
await import(join(ROOT, 'test', 'egen-tilstand.mjs'));
const TMP = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'withdraw-')));
const D = { home: join(TMP, 'home'), remote: join(TMP, 'remote'), state: join(TMP, 'state'), bin: join(TMP, 'bin'), projects: join(TMP, 'projects'), proj: join(TMP, 'proj') };
for (const d of Object.values(D)) mkdirSync(d, { recursive: true });
const LIVE = join(TMP, 'live.json'), CLAUDE = join(D.bin, 'claude');
writeFileSync(LIVE, '[]');
writeFileSync(CLAUDE, `#!${process.execPath}\nconst fs = require('fs'); const a = process.argv.slice(2);\nif (a[0] === 'agents') { process.stdout.write(fs.readFileSync(${JSON.stringify(LIVE)}, 'utf8')); process.exit(0); }\nprocess.exit(99);\n`, { mode: 0o755 });
for (const k of Object.keys(process.env)) if (/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: D.home, CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_CLAUDE_BIN: CLAUDE, CMCP_CLAUDE_PROJECTS: D.projects,
  CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0', CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CMCP_LANGUAGE: 'en' });
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 240) : ''}`); if (!c) fails.push(l); };
const done = (code) => { if (process.env.KEEP_TMP !== '1') rmSync(TMP, { recursive: true, force: true }); process.exit(code); };

const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const { RemoteTools } = await import(join(ROOT, 'mcp-server', 'remote', 'tools.js'));
const b = new Bridge();
const tools = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, terminalOnFor() { return true; }, terminalUntilFor() { return 0; } },
  projects: { roots: [D.proj] }, jobs: null, status: null, computer: null, whiteboard: null, version: 'test', postbud: { onDemand: false } });
tools.bridge = () => b;

const sid = randomUUID(), cwd = join(D.proj, 'plan'); mkdirSync(cwd, { recursive: true });
b.register({ agent: 'claude', sessionId: sid, label: 'chat plan', cwd, transcript: null, waitMinutes: 0 });
writeFileSync(LIVE, JSON.stringify([{ id: sid.slice(0, 8), sessionId: sid, name: 'plan', cwd, kind: 'interactive', status: 'idle', pid: process.pid, startedAt: Date.now() - 3600_000 }]));
const old = Date.now() - 3 * 3600_000;
// #A: handed over and confirmed, then blocked on the owner's answer (as #1166)
const A = b.send({ sessionId: sid, instruction: 'A: first step', repeat: true });
b.db.prepare("UPDATE deliveries SET status = 'confirmed', delivered_at = ?, confirmed_at = ?, started_at = ?, blocked_at = ?, blocked_kind = 'answer', blocked_reason = 'the chat needs the owner', created_at = ? WHERE id = ?").run(old, old, old, old, old, A.id);
// #B depends on #A (as #1167); #C has no dependency of its own (as #1168), and an old, wrong reason
const B = b.send({ sessionId: sid, instruction: 'B: after A', repeat: true, after: A.id });
const C = b.send({ sessionId: sid, instruction: 'C: independent', repeat: true });
b.db.prepare('UPDATE deliveries SET created_at = ? WHERE id IN (?, ?)').run(old, B.id, C.id);
b.db.prepare("UPDATE deliveries SET blocked_at = ?, blocked_kind = 'delivery', blocked_reason = 'queued for 41 min: the chat is idle - the postbud wakes it within about 10 seconds' WHERE id = ?").run(old, C.id);
check('setup: #B depends on #A, and nothing is handed to the chat (the line is held at #B)', b.delivery(B.id).depends_on === A.id && b.pendingFor(sid) === null);

// W4
const w = tools.waitingDeliveries(), wb = w.find(x => x.delivery === B.id), wc = w.find(x => x.delivery === C.id);
check('W4 #C says it waits behind #B, and that #B waits for #A, which is blocked', new RegExp(`waits behind delivery #${B.id}.*#${B.id} waits for delivery #${A.id}, which is blocked`).test(wc?.why || ''), wc?.why);
check('W4 ...and names the way out (withdraw)', /cli\.js bridge withdraw/.test(wc?.why || ''), wc?.why);
check('W4 #B says it waits for #A, which is blocked', (wb?.why || '') === `it waits for delivery #${A.id}, which is blocked`, wb?.why);
check('W4 neither says the postbud wakes it', !/postbud/.test(`${wb?.why} ${wc?.why}`));

// W5 - with a postbud that runs and has woken the chat (as on 23/11): the general «nothing started it» rule then marks nothing,
// so only the rule for an instruction behind a held one can give #C its true reason
const realAlive = b.postbudAlive.bind(b); b.postbudAlive = () => true;
b.db.prepare('UPDATE deliveries SET woken_at = ? WHERE id = ?').run(old + 60_000, C.id);
tools.lifecycleSweep();
const c5 = b.delivery(C.id);
check('W5 the sweep gives #C the true reason (the stale «postbud» one is replaced)', c5.blocked_kind === 'delivery' && c5.blocked_reason === tools.behindWhy(c5), c5.blocked_reason);
b.postbudAlive = realAlive;
check('W5 #B is marked blocked on its dependency', /waits for delivery #\d+, which is blocked/.test(b.delivery(B.id).blocked_reason || ''), b.delivery(B.id).blocked_reason);
check('W5 a second sweep changes nothing', tools.lifecycleSweep() === 0);
// W8 - the postbud wakes nothing for this chat while its line is held: a wake would start a turn that takes nothing
check('W8 no wake for #B or #C while #B waits for a blocked #A', !tools.wakeNeeded().some(w => [B.id, C.id].includes(w.delivery)), JSON.stringify(tools.wakeNeeded()));

// W2 + W3
check('W2 #A (it went in) is not withdrawn', b.withdraw(A.id, 'landed elsewhere') === null && b.delivery(A.id).status === 'confirmed');
let threw = false; try { b.withdraw(B.id, '  '); } catch { threw = true; }
check('W3 a withdrawal without a reason is refused, and #B is still pending', threw && b.delivery(B.id).status === 'pending');

// W1 + W6
const wB = b.withdraw(B.id, 'landed another way: in the plan');
const bb = b.delivery(B.id);
check('W1 #B is withdrawn: superseded, the reason kept, its blocked receipt cleared', wB && bb.status === 'superseded' && /^withdrawn: landed another way/.test(bb.error || '') && bb.blocked_kind == null && bb.blocked_at == null, JSON.stringify({ s: bb.status, e: bb.error, k: bb.blocked_kind }));
check('W1 the bridge reads it as «withdrawn»', b.lifecycle(bb).state === 'withdrawn', b.lifecycle(bb).state);
check('W6 #C is now the chat\'s next, and waits behind nothing', b.pendingFor(sid)?.id === C.id && tools.behindWhy(b.delivery(C.id)) === null, `${b.pendingFor(sid)?.id} · ${tools.behindWhy(b.delivery(C.id))}`);
check('W1 a second withdrawal of #B does nothing', b.withdraw(B.id, 'again') === null);
b.db.prepare('UPDATE deliveries SET woken_at = NULL, wake_count = 0, blocked_at = NULL, blocked_kind = NULL, blocked_reason = NULL WHERE id = ?').run(C.id);
check('W8 ...and once #B is withdrawn, #C is the one to wake', tools.wakeNeeded().some(w => w.delivery === C.id), JSON.stringify(tools.wakeNeeded()));

// W7
const cli = (...a) => spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', 'withdraw', ...a], { encoding: 'utf8', env: process.env, timeout: 30_000 });
const r1 = cli(String(C.id), '--why', 'landed', 'another', 'way');
check('W7 cli: a pending one is withdrawn (exit 0) with the whole reason', r1.status === 0 && /withdrawn/.test(r1.stdout) && b.delivery(C.id).error === 'withdrawn: landed another way', `${r1.status} ${r1.stdout}${r1.stderr}`);
const r2 = cli(String(A.id), '--why', 'x');
check('W7 cli: one that went in is not (exit 1), and says why', r2.status === 1 && /NOT withdrawn: it is confirmed/.test(r2.stdout), `${r2.status} ${r2.stdout}`);
const r3 = cli(String(A.id));
check('W7 cli: no --why is a usage error (exit 2), nothing changed', r3.status === 2 && b.delivery(A.id).status === 'confirmed', `${r3.status} ${r3.stderr}`);

// W12 - #B is withdrawn: a sweep that read it a moment before must not stamp a receipt on it
check('W12 no-receipt-on-withdrawn: markBlocked changes nothing on a withdrawn one, and it still reads «withdrawn»',
  b.markBlocked(B.id, 'a late sweep') === 0 && b.delivery(B.id).blocked_kind == null && b.lifecycle(b.delivery(B.id)).state === 'withdrawn', JSON.stringify(b.delivery(B.id).blocked_kind));

// W9 - handed over by the Stop hook, then the turn ended on a usage limit whose reset was read: back in line with attempts 0
const sid2 = randomUUID();
b.register({ agent: 'claude', sessionId: sid2, label: 'chat 2', cwd, transcript: null, waitMinutes: 0 });
const Dd = b.send({ sessionId: sid2, instruction: 'D: went in', repeat: true });
b.db.prepare("UPDATE deliveries SET status = 'handed_over', via = 'stop-hook', delivered_at = ? WHERE id = ?").run(Date.now() - 5000, Dd.id);
const back = b.returnUnstarted(sid2, null, { limit: { until: Date.now() + 3600_000, known: true, what: 'usage' }, error: 'usage limit' });
const d9 = b.delivery(Dd.id);
check('setup W9: it is back in line, pending, and attempts says nothing (0)', back.back.includes(Dd.id) && d9.status === 'pending' && Number(d9.attempts) === 0, JSON.stringify({ back, s: d9.status, a: d9.attempts }));
// mutant 051c (26/11): withdraw() answers null here; a refusal by an exception is a different answer, and it must show as this
// check's DUMP, not as a crash of the whole file (the detail is JSON: a delivery row has no prototype, so String() of it throws)
const tryWithdraw = (id, why) => { try { return b.withdraw(id, why); } catch (e) { return `threw: ${e.message}`; } };
const w9 = tryWithdraw(Dd.id, 'no longer wanted');
check('W9 given-back-stays: it is not withdrawn - it may be in the chat\'s conversation', w9 === null && b.delivery(Dd.id).status === 'pending', JSON.stringify(w9));
// W9b - later notes overwrite its error text (a failed wake writes there); the give-back's own time still says it went in
b.db.prepare("UPDATE deliveries SET error = 'wake not delivered: a later note' WHERE id = ?").run(Dd.id);
const w9b = tryWithdraw(Dd.id, 'no longer wanted');
check('W9b ...also once its «handed over» text is overwritten (given_back_at holds)', w9b === null && b.delivery(Dd.id).status === 'pending', JSON.stringify(w9b));
const r9 = cli(String(Dd.id), '--why', 'no', 'longer', 'wanted');
check('W9 ...the cli refuses it (exit 1) and says to send a replacing instruction', r9.status === 1 && /handed over before/.test(r9.stdout) && /replaces/.test(r9.stdout) && b.delivery(Dd.id).status === 'pending', `${r9.status} ${r9.stdout}`);

// W10 - #F waits for #E: #E alone is refused (it would hold #F, and the chat's line, for good); both together go
const sid3 = randomUUID();
b.register({ agent: 'claude', sessionId: sid3, label: 'chat 3', cwd, transcript: null, waitMinutes: 0 });
const E = b.send({ sessionId: sid3, instruction: 'E: first', repeat: true });
const F = b.send({ sessionId: sid3, instruction: 'F: after E', repeat: true, after: E.id });
let msg10 = ''; try { b.withdraw(E.id, 'not wanted'); } catch (e) { msg10 = e.message; }
check('W10 dependent-not-held: withdrawing #E alone is refused, names #F, and #E stays pending', new RegExp(`#${F.id} waits for #${E.id}`).test(msg10) && b.delivery(E.id).status === 'pending', msg10);
const r10a = cli(String(E.id), '--why', 'x');
check('W10 ...the cli says so (exit 1) and changes nothing', r10a.status === 1 && /waits for/.test(r10a.stdout) && b.delivery(E.id).status === 'pending' && b.delivery(F.id).status === 'pending', `${r10a.status} ${r10a.stdout}`);
const r10b = cli(String(E.id), String(F.id), '--why', 'neither', 'wanted');
check('W10 ...withdrawn together, both go (exit 0)', r10b.status === 0 && b.delivery(E.id).status === 'superseded' && b.delivery(F.id).status === 'superseded', `${r10b.status} ${r10b.stdout}`);

// W11 - #G waits for #H, which is merely in progress (started); #I behind #G still carries an old «postbud» receipt
const sid4 = randomUUID();
b.register({ agent: 'claude', sessionId: sid4, label: 'chat 4', cwd, transcript: null, waitMinutes: 0 });
const H = b.send({ sessionId: sid4, instruction: 'H: running', repeat: true });
b.db.prepare("UPDATE deliveries SET status = 'confirmed', delivered_at = ?, confirmed_at = ?, started_at = ?, created_at = ? WHERE id = ?").run(old, old, old, old, H.id);
const G = b.send({ sessionId: sid4, instruction: 'G: after H', repeat: true, after: H.id });
const I = b.send({ sessionId: sid4, instruction: 'I: independent', repeat: true });
b.db.prepare('UPDATE deliveries SET created_at = ? WHERE id IN (?, ?)').run(old, G.id, I.id);
b.db.prepare("UPDATE deliveries SET blocked_at = ?, blocked_kind = 'delivery', blocked_reason = 'queued for 41 min: the chat is idle - the postbud wakes it within about 10 seconds' WHERE id = ?").run(old, I.id);
check('setup W11: #H is in progress (not blocked), and #G is the head', b.gateOf(b.delivery(G.id)).state !== 'blocked' && b.headFor(sid4)?.id === G.id, JSON.stringify(b.gateOf(b.delivery(G.id))));
tools.lifecycleSweep();
const i11 = b.delivery(I.id);
check('W11 behind-old-reason-goes: the old «postbud» receipt on #I is cleared', i11.blocked_kind == null && !/postbud/.test(i11.blocked_reason || ''), JSON.stringify({ k: i11.blocked_kind, r: i11.blocked_reason }));
const why11 = tools.waitingDeliveries().find(x => x.delivery === I.id)?.why || '';
check('W11 ...and the waiting list says #I waits behind #G', new RegExp(`waits behind delivery #${G.id}`).test(why11), why11);
check('W11 ...without advising a withdrawal: the one in front is merely in progress', !/withdraw/.test(why11), why11);

// W13 - #P waits for #O; #P went in before (given back after a limit). Withdrawing both: #O may go, #P may not - so NEITHER goes
const sid5 = randomUUID();
b.register({ agent: 'claude', sessionId: sid5, label: 'chat 5', cwd, transcript: null, waitMinutes: 0 });
const Oo = b.send({ sessionId: sid5, instruction: 'O: first', repeat: true });
const Pp = b.send({ sessionId: sid5, instruction: 'P: after O', repeat: true, after: Oo.id });
b.db.prepare('UPDATE deliveries SET given_back_at = ? WHERE id = ?').run(Date.now() - 60_000, Pp.id);
const r13 = cli(String(Oo.id), String(Pp.id), '--why', 'not', 'wanted');
check('W13 all-or-none: one of two cannot go - exit 1, it says why, and NEITHER is withdrawn (#O does not leave #P waiting for nothing)',
  r13.status === 1 && /NOT withdrawn: it was handed over before/.test(r13.stdout) && /Nothing was withdrawn/.test(r13.stdout) && b.delivery(Oo.id).status === 'pending' && b.delivery(Pp.id).status === 'pending', `${r13.status} ${r13.stdout}`);

console.log(fails.length ? `${fails.length} DUMPET` : 'ALT BESTAAET: withdraw + behind');
done(fails.length ? 1 : 0);
