// 8/12 (review R2 F1): a platform's Terminal access outlived its connection. Terminal access is kept per platform - its OAuth client
// id (state.js Control.terminalByClient) - and only the panel's «Remove» cleared it. When a platform's connection died outside the
// panel - a reused refresh token revoked it, it ran out, a STOP took it - its Terminal end stayed; the same platform asked again, the
// owner pressed «Approve with execution» (Touch ID for the connection, Panel.swift:336), and it could run code on the OLD Terminal
// time without a Touch ID of its own. Now its Terminal access ends with its connection (oauth.js endTerminal -> Control.endTerminalFor):
// at a revocation, at the sweep of a grant that ran out, and before every new grant when no live one is left. The end the panel
// signed is kept, so the panel writing the same end again switches nothing on; a new end (Touch ID in the panel) does.
//   T1 a reused refresh token revokes X: X's Terminal access ends at once, with a line in the log; Y keeps its own
//   T2 X asks again and the owner approves with execution (the panel writes its whole file, X's old end still in it): X has its new
//      connection and NO Terminal access, also when the same file comes again; a NEW end from the panel switches it on
//   T2b R8 (9/12) BØR 1: «until I switch it off» is always the same number (1 January 2100). U had it, its connection ran out and
//      was swept, U was approved again: off - also with the same file again, a write for another platform, or an unsigned write
//      without U followed by the panel's file. The panel writes «off» for U (Panel.swift clearEndedTerminal) and the owner picks
//      «until I switch it off» again: on. Before, Touch ID for it did nothing (want === signed in Control.poll)
//   T3 a grant that ran out: the next sweep (when any token is issued) ends that platform's Terminal access, with a line in the log
//   T4 a grant that ran out and was not swept yet: approved again, the platform starts with Terminal off
//   T5 a platform whose connection is alive keeps its Terminal access when it is approved again (a second grant)
//   T6 a STOP (every credential wiped, as emergencyStop does): approved again, Terminal off
//   T6b ...V had «until I switch it off»: the panel writes «off» for V, and the same choice again switches it on
//   T7 R9 (9/12) KAN 1: a platform that is ON, switched off by a foreign writer - an unsigned file without it (S6), a replayed
//      older signed file without it (S6b), or an unsigned file without it and then the panel's last file put back (C2b) - stays
//      off when the panel next writes a file with its old end still in it (the panel's routine write before it read the «off»).
//      Before, the unsigned or replayed «off» also used up the end the panel signed, so that file switched it on without Touch ID.
//   T7 ...and «until I switch it off» can still be given again: the panel's own signed «off» for it, then the owner's same choice
// In process: the real Control (state.js) and RemoteOAuth (oauth.js), the panel's control.json signed with a test key, its approvals
// applied as the gateway applies them; the clock is the test's own (Date.now replaced) - no gateway, no port, no wait.
//   TMPDIR="$PWD/.tmp" node --no-warnings test/remote-terminal-adgang-slut.mjs
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { testRuntime } from './fixtures/bro-runtime.mjs';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = testRuntime('term-slut-');
process.env.CMCP_REMOTE_TEST_STORE_KEY = randomBytes(32).toString('hex');
const S = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
const O = await import(join(ROOT, 'mcp-server', 'remote', 'oauth.js'));

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).replace(/\s*\n\s*/g, ' ⏎ ').slice(0, 300) : ''}`); if (!c) fails.push(l.split(' ')[0]); };
const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const OFF = S.TERMINAL_UNTIL_OFF;   // «until I switch it off»: the panel's terminalUntilOff, always this number
let fake = Date.UTC(2026, 11, 8, 12, 0, 0);
Date.now = () => fake;

// the panel: its whole file, signed, every time anything changes (Panel.swift mutate) - the gateway applies its approvals
const KEY = randomBytes(32);
const control = new S.Control({ key: KEY, remoteEnabled: true, maxTerminalMs: 30 * DAY });
const status = new S.Status({});
const oa = new O.RemoteOAuth({ status, control, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
let seq = 0;
const ends = {}, approvals = {};
const panel = () => {
  writeFileSync(S.PATHS.control, JSON.stringify(S.signPayload(KEY, { v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0, terminalByClient: { ...ends },
    stopEpoch: 0, revokedClients: [], approvals: { ...approvals } })));
  for (const ev of control.poll()) if (ev.type === 'approve') oa.approve(ev.requestId, ev.scopes);   // as gateway.js applyControl
};
const CB = 'https://chatgpt.com/connector_platform_oauth_redirect';
const reg = (name) => oa.registerClient({ client_name: name, redirect_uris: [CB], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] });
const res = { set() { return res; }, status() { return res; }, json() { return res; }, redirect() { return res; }, type() { return { send() {} }; } };
/// a platform asks (/authorize), the owner presses «Approve with execution» in the panel, the platform takes its code
async function connect(c) {
  await oa.authorize(c, { redirectUri: CB, state: 's', codeChallenge: 'c'.repeat(43), scopes: ['read', 'execute'] }, res);
  const r = [...oa.pending.values()].filter(p => p.clientId === c.client_id && !p.location).pop();
  approvals[r.requestId] = { decision: 'approve', scopes: ['read', 'execute'], at: fake };
  panel();
  return oa.exchangeAuthorizationCode(c, new URL(r.location).searchParams.get('code'), 'v', CB);
}
const on = (c) => control.terminalOnFor(c.client_id);
const liveGrant = (c) => Object.values(oa.tok.grants).some(g => g.clientId === c.client_id && oa.grantEnd(g) >= fake);
const shorten = (c) => { for (const g of Object.values(oa.tok.grants)) if (g.clientId === c.client_id) g.expiresAt = fake + HOUR; };   // a grant that runs out in an hour
const logged = (c, why) => (existsSync(S.PATHS.activity) ? readFileSync(S.PATHS.activity, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [])
  .some(e => e.tool === 'terminal' && e.detail === `terminal access ended for ${oa.clientLabel(c.client_id)}: ${why}`);

let exitCode = 1;
try {
  const X = reg('ChatGPT X'), Y = reg('ChatGPT Y'), Z = reg('ChatGPT Z'), W = reg('ChatGPT W'), V = reg('ChatGPT V');
  const tok = {};
  for (const c of [X, Y, Z, W, V]) tok[c.client_id] = await connect(c);
  // the owner switches Terminal on for each, 10 days (Touch ID in the panel) - V «until I switch it off»
  for (const c of [X, Y, Z, W, V]) ends[c.client_id] = fake + 10 * DAY;
  ends[V.client_id] = OFF;
  panel();
  check('P0 precondition: five platforms connected, each with its own Terminal access', [X, Y, Z, W, V].every(c => on(c) && liveGrant(c)), [X, Y, Z, W, V].map(c => `${on(c)}/${liveGrant(c)}`).join(' '));

  // ---------- T1: a reused refresh token ----------
  const first = await oa.exchangeRefreshToken(X, tok[X.client_id].refresh_token);
  fake += 2 * MIN;   // past the 60-s window: the same token again is a reuse
  let reused = '';
  try { await oa.exchangeRefreshToken(X, tok[X.client_id].refresh_token); } catch (e) { reused = e.message; }
  check('T1 a reused refresh token revokes X, and X\'s Terminal access ends with it', !!first?.access_token && /already used/.test(reused) && !liveGrant(X) && !on(X), `${reused} · grant ${liveGrant(X)} · terminal ${on(X)}`);
  check('T1 ...with a line in the log that says why', logged(X, 'refresh token reused'));
  check('T1 ...and Y keeps its own Terminal access', on(Y) && liveGrant(Y));

  // ---------- T2: X asks again ----------
  tok[X.client_id] = await connect(X);
  check('T2 X approved again with execution (its old end still in the panel\'s file): a new connection, and NO Terminal access', liveGrant(X) && !!tok[X.client_id]?.access_token && !on(X), `grant ${liveGrant(X)} · terminal ${on(X)}`);
  panel();
  check('T2 ...the panel writing the same file again switches nothing on (the signed end is kept: no new switch-on)', !on(X), `terminal ${on(X)}`);
  ends[X.client_id] = fake + 2 * DAY;   // a NEW end: the owner switched it on again, Touch ID
  panel();
  check('T2 ...a new end from the panel does switch it on (positive control)', on(X));

  // ---------- T2b: «until I switch it off» again, after the connection ran out ----------
  const U = reg('ChatGPT U');
  tok[U.client_id] = await connect(U);
  ends[U.client_id] = OFF;
  panel();
  const before2b = on(U);
  shorten(U); fake += 2 * HOUR; oa.sweep();   // its grant ran out; the sweep ends its Terminal access
  const swept2b = !on(U);
  tok[U.client_id] = await connect(U);   // approved again: the panel's whole file, U's «until I switch it off» still in it
  check('T2b U had «until I switch it off»; its connection ran out and was swept, and it was approved again: off', OFF === 4102444800000 && before2b && swept2b && liveGrant(U) && !on(U),
    `on before ${before2b} · off after the sweep ${swept2b} · after the approval ${on(U)}`);
  panel();
  ends['client-other'] = fake + DAY;   // a write for another platform
  panel();
  const other = control.terminalOnFor('client-other');
  delete ends['client-other'];
  const unsignedEnds = { ...ends }; delete unsignedEnds[U.client_id];
  writeFileSync(S.PATHS.control, JSON.stringify({ payload: Buffer.from(JSON.stringify({ v: 1, seq: ++seq, remoteEnabled: true, terminalUntil: 0,
    terminalByClient: unsignedEnds, stopEpoch: 0, revokedClients: [], approvals: { ...approvals } })).toString('base64') }));
  control.poll();   // an unsigned write without U - then the panel's own file, U's old end still in it
  panel();
  check('T2b ...the same file again, a write for another platform, an unsigned write without U and then the panel\'s file again: still off', !on(U) && other, `U ${on(U)} · the other platform ${other}`);
  delete ends[U.client_id];   // the panel writes «off» for U: the gateway shows it off (Panel.swift clearEndedTerminal)
  panel();
  const offWritten = !on(U);
  ends[U.client_id] = OFF;   // the owner picks «until I switch it off» again - Touch ID - the same number as before
  panel();
  check('T2b ...the panel writes «off» for U, and «until I switch it off» chosen again switches it on (Touch ID did nothing before)', offWritten && on(U), `off written ${offWritten} · on again ${on(U)}`);

  // ---------- T3: a grant that ran out, swept ----------
  shorten(Z);
  fake += 2 * HOUR;
  const before3 = on(Z);
  await oa.exchangeRefreshToken(Y, tok[Y.client_id].refresh_token);   // any token issued sweeps
  check('T3 a grant that ran out: the next sweep ends that platform\'s Terminal access, with a line in the log', before3 && !on(Z) && logged(Z, 'its connection ran out'),
    `before the sweep ${before3} · after ${on(Z)} · log ${logged(Z, 'its connection ran out')}`);
  check('T3 ...and only that one: Y keeps its own', on(Y));

  // ---------- T4: a grant that ran out, not swept yet, approved again ----------
  shorten(W);
  fake += 2 * HOUR;
  const stale = Object.values(oa.tok.grants).some(g => g.clientId === W.client_id);
  const before4 = on(W);
  await connect(W);
  check('T4 a grant that ran out and was not swept yet: approved again, the platform starts with Terminal off', stale && before4 && liveGrant(W) && !on(W),
    `old grant still stored ${stale} · terminal before ${before4} · after ${on(W)}`);

  // ---------- T5: a live connection approved again ----------
  const before5 = on(Y);
  await connect(Y);
  check('T5 a platform whose connection is alive keeps its Terminal access when it is approved again (a second grant)', before5 && on(Y) && Object.values(oa.tok.grants).filter(g => g.clientId === Y.client_id && oa.grantEnd(g) >= fake).length === 2, `before ${before5} · after ${on(Y)} · ${Object.values(oa.tok.grants).filter(g => g.clientId === Y.client_id).length} grants`);

  // ---------- T6: STOP wipes every credential (every platform's grant) ----------
  oa.wipeAll();
  const before6 = on(V);
  const V2 = oa.clientsStore.getClient(V.client_id);   // it asks again with the id it has: its registration comes back (C11)
  await connect(V2);
  check('T6 after a STOP wiped every credential: approved again, Terminal off', before6 && !!V2 && liveGrant(V) && !on(V), `restored ${!!V2} · terminal before ${before6} · after ${on(V)}`);
  panel();
  const same6 = !on(V);
  delete ends[V.client_id]; panel();   // the panel writes «off» for V
  ends[V.client_id] = OFF; panel();    // and the owner picks «until I switch it off» again
  check('T6b ...V had «until I switch it off»: off with the same file again; the panel writes «off» for it, and the same choice again switches it on', same6 && on(V), `same file ${!same6 ? 'on' : 'off'} · on again ${on(V)}`);

  // ---------- T7 (R9 KAN 1): a foreign «off» for a platform that is ON ----------
  // Three platforms (Terminal is per client id in the gateway; no connection is needed for it), each «until I switch it off».
  const onId = (id) => control.terminalOnFor(id);
  const unsignedWithout = (id, extra = {}) => { const e = { ...ends }; delete e[id];
    writeFileSync(S.PATHS.control, JSON.stringify({ payload: Buffer.from(JSON.stringify({ v: 1, seq: seq, remoteEnabled: true, terminalUntil: 0,
      terminalByClient: e, stopEpoch: 0, revokedClients: [], approvals: { ...approvals }, ...extra })).toString('base64') }));
    control.poll(); };
  const A = 'client-s6', B = 'client-s6b', C = 'client-c2b';
  // S6: an unsigned file without A (as `cli.js stop` writes, or any local writer) - then the panel's file, A's old end in it
  ends[A] = OFF; panel();
  const onA = onId(A);
  unsignedWithout(A);
  const offA = !onId(A);
  panel();
  check('T7 S6 A is on; an unsigned write without A switches it off; the panel\'s next file (A\'s old end still in it) does not switch it on again', onA && offA && !onId(A),
    `on ${onA} · off after the unsigned write ${offA} · after the panel's file ${onId(A)}`);
  // S6b: a replayed OLDER signed file without B (the panel's own, from before B was on) - then the panel's file, B's old end in it
  panel(); const older = readFileSync(S.PATHS.control, 'utf8');
  ends[B] = OFF; panel();
  const onB = onId(B);
  writeFileSync(S.PATHS.control, older); control.poll();
  const offB = !onId(B);
  panel();
  check('T7 S6b B is on; a replayed older signed file without B switches it off; the panel\'s next file (B\'s old end still in it) does not switch it on again', onB && offB && !onId(B),
    `on ${onB} · off after the replay ${offB} · after the panel's file ${onId(B)}`);
  // C2b: an unsigned file without C (the panel's own seq), then the panel's last file put back, then the panel's next file
  ends[C] = OFF; panel();
  const last = readFileSync(S.PATHS.control, 'utf8'), onC = onId(C);
  unsignedWithout(C);
  const offC = !onId(C);
  writeFileSync(S.PATHS.control, last); control.poll();
  const backC = onId(C);
  panel();
  check('T7 C2b C is on; an unsigned write without C, the panel\'s last file put back, then the panel\'s next file: C stays off', onC && offC && !backC && !onId(C),
    `on ${onC} · off ${offC} · after the put-back ${backC} · after the panel's file ${onId(C)}`);
  // ...and the owner can still give it again: the panel's own signed «off» for A (Panel.swift clearEndedTerminal), then the same choice
  delete ends[A]; panel();
  const stillOffA = !onId(A);
  ends[A] = OFF; panel();
  delete ends[C]; panel(); ends[C] = OFF; panel();
  check('T7 ...the panel writes «off» for A (and C), and «until I switch it off» chosen again switches it on (BØR 1 after a foreign «off»)', stillOffA && onId(A) && onId(C),
    `off written ${stillOffA} · A on again ${onId(A)} · C on again ${onId(C)}`);

  console.log(fails.length ? `\n${fails.length} failed: ${fails.join(' ')}` : '\nall OK');
  exitCode = fails.length ? 1 : 0;
} catch (e) {
  console.log(`DUMP the test itself failed - ${e?.stack || e}`);
  exitCode = 1;
} finally {
  run.close();
}
process.exit(exitCode);
