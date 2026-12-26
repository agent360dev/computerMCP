// #1289 P2 (the owner 25/11-2026: «uendelig adgang, indtil jeg fjerner det, altså for eksempel 30 dages adgang»): a platform's
// connection can be KEPT «until I remove it» - chosen per platform in the panel with Touch ID. Before, every grant ended
// grantDays (30) after its approval, refresh or not, and the platform had to be approved again at the Mac.
//   K1 a normal grant still ends grantDays after its approval, also while it is used (as before)
//   K2 a kept grant ends grantDays after its LAST USE: in use it does not run out; unused for grantDays it does
//   K3 back to normal is at once: a kept grant past its normal end goes, and its tokens with it
//   K4 a kept platform's client secret follows its use (the SDK refuses a token request after client_secret_expires_at)
//   K5 the Mac's list of connections says kept and the end
//   K6 control.json keepRequests: keeping needs the panel's signature, back to normal is free, a request is applied once,
//      an earlier run's request is never replayed, and a revoked platform is never kept
//   K7 the gateway, the panel and the harness use it (source), and Touch ID's words (ApprovalLogic.swift, compiled alone)
// The real RemoteOAuth and Control in a fresh folder; time is moved with Date.now. No network, no gateway process.
import './ryd-op.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'mcp-server', 'remote'), PANEL = join(ROOT, 'remote-panel', 'Sources');
const BASE = mkdtempSync(join(process.env.TMPDIR || '/tmp', 'cmcp-forbindelse-'));
process.env.CMCP_REMOTE_DIR = join(BASE, 'remote'); mkdirSync(process.env.CMCP_REMOTE_DIR, { recursive: true });   // never the live folder
process.env.CMCP_REMOTE_TEST = '1'; process.env.CMCP_REMOTE_KEYCHAIN = '0';
const S = await import(join(SRC, 'state.js'));
const { RemoteOAuth } = await import(join(SRC, 'oauth.js'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };
const DAY = 86_400_000, T0 = Date.UTC(2026, 10, 1, 12, 0);
const realNow = Date.now; let fake = null; Date.now = () => fake ?? realNow();
const at = (d) => { fake = T0 + d * DAY; };
const throws = async (f) => { try { await f(); return null; } catch (e) { return e; } };

const control = new S.Control({});
const oauth = new RemoteOAuth({ status: { activity() {}, error() {} }, control, grantDays: 30, redirectOrigins: [], mcpUrl: () => 'https://cmcp.example/mcp' });
const CID = 'client-cursor-1', NID = 'client-chatgpt-2';
const secretAt = (id) => oauth.clients[id].client_secret_expires_at;
function connect(id, name, cb, d = 0) {
  at(d);
  oauth.clients[id] = { client_id: id, client_name: name, redirect_uris: [cb], client_secret: randomBytes(16).toString('hex'),
    client_secret_expires_at: Math.floor(Date.now() / 1000) + 30 * 86400, client_id_issued_at: Math.floor(Date.now() / 1000) };
  const gid = 'g_' + id;
  oauth.tok.grants[gid] = { clientId: id, scopes: ['read'], createdAt: Date.now(), expiresAt: Date.now() + 30 * DAY, lastSeenAt: Date.now() };
  return oauth.issue(gid);
}
const client = (id) => ({ client_id: id });

// ---------- K1 ----------
{ let t = connect(NID, 'ChatGPT', 'https://chatgpt.com/connector_platform_oauth_redirect', 0);
  // in use: a call, then the next refresh (its refresh token gets the grant's end at that moment) - a sliding normal grant would
  // live on to day 50 here (the 25/11 mutant run: without this the refresh token ran out by itself and K1 could not tell)
  at(20); await oauth.verifyAccessToken((t = await oauth.exchangeRefreshToken(client(NID), t.refresh_token)).access_token);
  fake += 60_000; t = await oauth.exchangeRefreshToken(client(NID), t.refresh_token);
  at(31); const e = await throws(() => oauth.exchangeRefreshToken(client(NID), t.refresh_token));
  check('K1 a normal grant still ends 30 days after its approval, also when it was used on day 20', !!e && /expired/i.test(e.message), e?.message); }

// ---------- K2 + K4 + K5 ----------
let t = connect(CID, 'Cursor', 'https://www.cursor.com/agents/mcp/oauth/callback', 0);
const secret0 = secretAt(CID);
at(1); const kept = oauth.keepClient(CID, true);
// a client in use: a call (its access token) and then the next refresh - the refresh token it gets carries the new end
at(20); t = await oauth.exchangeRefreshToken(client(CID), t.refresh_token); await oauth.verifyAccessToken(t.access_token);
const secret20 = secretAt(CID);
fake += 60_000; t = await oauth.exchangeRefreshToken(client(CID), t.refresh_token);
at(31); const r31 = await throws(async () => { t = await oauth.exchangeRefreshToken(client(CID), t.refresh_token); });
check('K2 a kept grant used on day 20 is still alive on day 31 (its end follows its last use)', kept && r31 === null, r31?.message);
const end31 = oauth.grantEnd(oauth.tok.grants['g_' + CID]);
check('K2 ...its end is 30 days after the last use (day 20 -> day 50)', end31 === T0 + 50 * DAY, `${(end31 - T0) / DAY} days`);
const row = oauth.connectedClients().find(c => c.clientId === CID), nrow = oauth.connectedClients().find(c => c.clientId === NID);
check('K5 the Mac\'s list says kept and the sliding end; a normal one says neither', row?.keep === true && row.expiresAt === T0 + 50 * DAY && !nrow, JSON.stringify({ keep: row?.keep, end: row && (row.expiresAt - T0) / DAY }));
check('K4 a kept platform\'s client secret follows its use (day 0 -> day 20 + 30)', secret20 === Math.floor((T0 + 20 * DAY) / 1000) + 30 * 86400 && secret20 > secret0,
  `${(secret0 * 1000 - T0) / DAY} -> ${(secret20 * 1000 - T0) / DAY} days`);
at(51); const r51 = await throws(() => oauth.exchangeRefreshToken(client(CID), t.refresh_token));
check('K2 ...and unused from day 20 it ends on day 50: refused on day 51', !!r51 && /expired/i.test(r51.message), r51?.message);

// ---------- K3 ----------
{ const id = 'client-cursor-3';
  let u = connect(id, 'Cursor', 'https://www.cursor.com/agents/mcp/oauth/callback', 0);
  at(1); oauth.keepClient(id, true);
  at(20); await oauth.verifyAccessToken((u = await oauth.exchangeRefreshToken(client(id), u.refresh_token)).access_token);
  fake += 60_000; u = await oauth.exchangeRefreshToken(client(id), u.refresh_token);
  at(35); await oauth.verifyAccessToken((u = await oauth.exchangeRefreshToken(client(id), u.refresh_token)).access_token);
  const before = await throws(() => oauth.verifyAccessToken(u.access_token));
  at(35); const off = oauth.keepClient(id, false);
  const after = await throws(() => oauth.verifyAccessToken(u.access_token));
  check('K3 back to the normal length is at once: past its normal end (day 30) the grant and its token go on day 35',
    before === null && off && !!after && !oauth.tok.grants['g_' + id], after?.message); }
{ const id = 'client-chatgpt-4';
  connect(id, 'ChatGPT', 'https://chatgpt.com/connector_platform_oauth_redirect', 0);
  at(10); const s0 = secretAt(id); const tt = oauth.issue('g_' + id); await oauth.verifyAccessToken(tt.access_token);
  check('K4 ...a normal platform\'s client secret is left as it was', secretAt(id) === s0); }

// ---------- K6 ----------
fake = null;
const key = randomBytes(32); let seq = 0;
const write = (extra, signed = true) => {
  const p = { seq: ++seq, remoteEnabled: true, terminalUntil: 0, terminalByClient: {}, stopEpoch: 0, revokedClients: [], approvals: {}, ...extra };
  writeFileSync(S.PATHS.control, JSON.stringify(signed ? S.signPayload(key, p) : { payload: Buffer.from(JSON.stringify(p)).toString('base64') }));
};
const kinds = (evs) => evs.filter(e => /^keep-|unsigned/.test(e.type)).map(e => e.type + (e.clientId ? ':' + e.clientId : ''));
{ writeFileSync(S.PATHS.control, '{}'); const c = new S.Control({ key }); c.baseline();
  write({ keepRequests: { k1: { clientId: 'A', keep: true, at: 1 } } }, false); const e1 = c.poll();
  write({ keepRequests: { k1: { clientId: 'A', keep: true, at: 1 } } }); const e2 = c.poll();
  write({ keepRequests: { k1: { clientId: 'A', keep: true, at: 1 }, k2: { clientId: 'B', keep: true, at: 2 } } }); const e3 = c.poll();
  write({ keepRequests: { k3: { clientId: 'A', keep: false, at: 3 } } }, false); const e4 = c.poll();
  write({ revokedClients: ['C'], keepRequests: { k4: { clientId: 'C', keep: true, at: 4 } } }); const e5 = c.poll();
  write({ keepRequests: { k5: { clientId: '', keep: true, at: 5 }, k6: { keep: true, at: 6 }, k7: { clientId: 'D', keep: 'yes', at: 7 } } }); const e6 = c.poll();
  check('K6 keeping needs the panel\'s signature: unsigned is ignored (and said so), signed is applied', kinds(e1).join() === 'unsigned' && kinds(e2).join() === 'keep-on:A', JSON.stringify([kinds(e1), kinds(e2)]));
  check('K6 ...a request is applied once (k1 again does nothing, k2 is new)', kinds(e3).join() === 'keep-on:B', JSON.stringify(kinds(e3)));
  check('K6 ...back to normal is free (unsigned works)', kinds(e4).join() === 'keep-off:A', JSON.stringify(kinds(e4)));
  check('K6 ...a revoked platform is never kept; a request without a client id or a yes/no that is not true/false does nothing',
    !kinds(e5).some(k => k.startsWith('keep-on')) && kinds(e6).length === 0, JSON.stringify([kinds(e5), kinds(e6)]));
  // a new gateway starts with the file the panel left - k2 still in it (the panel keeps a request a day) - and sees it again
  write({ keepRequests: { k2: { clientId: 'B', keep: true, at: 2 } } });
  const c2 = new S.Control({ key }); c2.baseline(); write({ keepRequests: { k2: { clientId: 'B', keep: true, at: 2 } } }); const e7 = c2.poll();
  check('K6 ...an earlier run\'s request is never replayed (a new gateway knows k2 from the file it starts with)', kinds(e7).length === 0, JSON.stringify(kinds(e7))); }

// ---------- K8 (R9 F2 and U5) ----------
{ const order = (reqs) => { writeFileSync(S.PATHS.control, '{}'); const c = new S.Control({ key }); c.baseline(); write({ keepRequests: reqs }); return kinds(c.poll()); };
  const onNewer = order({ z: { clientId: 'A', keep: false, at: 100 }, a: { clientId: 'A', keep: true, at: 200 } });
  const offNewer = order({ a: { clientId: 'A', keep: true, at: 100 }, z: { clientId: 'A', keep: false, at: 200 } });
  const offNewerB = order({ z: { clientId: 'A', keep: true, at: 100 }, a: { clientId: 'A', keep: false, at: 200 } });
  const tie = order({ a: { clientId: 'A', keep: true, at: 100 }, z: { clientId: 'A', keep: false, at: 100 } });
  check('K8 R9 F2: of two new requests for one platform only the NEWER counts, whatever the order of their ids; on a tie «back to normal» wins',
    onNewer.join() === 'keep-on:A' && offNewer.join() === 'keep-off:A' && offNewerB.join() === 'keep-off:A' && tie.join() === 'keep-off:A',
    JSON.stringify({ onNewer, offNewer, offNewerB, tie })); }
{ // the panel kept A (signed), then let go (free); an ordinary close writes the stop file; a new gateway starts on it, and the
  // panel's next signed write still carries both requests - nothing may keep A again without a new Touch ID
  const reqs = { a: { clientId: 'A', keep: true, at: 100 }, z: { clientId: 'A', keep: false, at: 200 } };
  writeFileSync(S.PATHS.control, '{}'); const c1 = new S.Control({ key }); c1.baseline(); write({ keepRequests: reqs }); c1.poll();
  const stop = S.writeStopFileOnly();
  const c2 = new S.Control({ key }); c2.baseline(); write({ keepRequests: reqs }); const after = kinds(c2.poll());
  // (mini-round: the newest «back to normal» may be applied once more - harmless, the connection is not kept; nothing may KEEP it)
  check('K8 ...an ordinary close keeps the requests in the stop file, and the next gateway never keeps A again',
    JSON.stringify(stop.keepRequests) === JSON.stringify(reqs) && !after.some(k => k.startsWith('keep-on')), JSON.stringify({ kept: Object.keys(stop.keepRequests || {}), after })); }
{ // R9 mini-round: «back to normal» written just before Remote off (inside the old gateway's last tick: never applied) - the next
  // gateway applies it; and a NEWER keep after an older release is never undone at a restart
  writeFileSync(S.PATHS.control, '{}'); const c1 = new S.Control({ key }); c1.baseline();
  write({ keepRequests: { a: { clientId: 'A', keep: true, at: 100 } } }); const on1 = kinds(c1.poll());
  write({ keepRequests: { a: { clientId: 'A', keep: true, at: 100 }, z: { clientId: 'A', keep: false, at: 200 } } });   // c1 never polls it
  S.writeStopFileOnly();
  const c2 = new S.Control({ key }); c2.baseline();
  write({ keepRequests: { a: { clientId: 'A', keep: true, at: 100 }, z: { clientId: 'A', keep: false, at: 200 } } }); const late = kinds(c2.poll());
  write({ keepRequests: { a: { clientId: 'A', keep: true, at: 100 }, z: { clientId: 'A', keep: false, at: 200 } } }); const again = kinds(c2.poll());
  check('K8 mini-round: a release the old gateway never applied is applied by the next one, once',
    on1.join() === 'keep-on:A' && late.join() === 'keep-off:A' && again.length === 0, JSON.stringify({ on1, late, again }));
  writeFileSync(S.PATHS.control, '{}'); const d1 = new S.Control({ key }); d1.baseline();
  write({ keepRequests: { z: { clientId: 'B', keep: false, at: 100 } } }); d1.poll();
  write({ keepRequests: { z: { clientId: 'B', keep: false, at: 100 }, a: { clientId: 'B', keep: true, at: 200 } } }); const d1on = kinds(d1.poll());
  S.writeStopFileOnly();
  const d2 = new S.Control({ key }); d2.baseline();
  write({ keepRequests: { z: { clientId: 'B', keep: false, at: 100 }, a: { clientId: 'B', keep: true, at: 200 } } }); const restart = kinds(d2.poll());
  check('K8 ...and an older release never undoes a newer keep at a restart', d1on.join() === 'keep-on:B' && restart.length === 0, JSON.stringify({ d1on, restart })); }
{ // U5: let go of a kept connection 30 minutes before its normal end - the token issued while it was kept must not outlive that end
  const id = 'client-cursor-8';
  let u = connect(id, 'Cursor', 'https://www.cursor.com/agents/mcp/oauth/callback', 0);
  at(1); oauth.keepClient(id, true);
  fake = T0 + 30 * DAY - 30 * 60_000; u = oauth.issue('g_' + id); await oauth.verifyAccessToken(u.access_token);
  oauth.keepClient(id, false);
  const before = await throws(() => oauth.verifyAccessToken(u.access_token));
  fake = T0 + 30 * DAY + 15 * 60_000; const after = await throws(() => oauth.verifyAccessToken(u.access_token));
  check('K8 R9 U5: let go 30 minutes before the normal end: the token works until that end and is refused 15 minutes after it',
    before === null && !!after && /expired|revoked|Invalid/i.test(after.message), after?.message); }
fake = null;

// ---------- K7 ----------
const gw = readFileSync(join(SRC, 'gateway.js'), 'utf8'), oa = readFileSync(join(SRC, 'oauth.js'), 'utf8');
const panel = readFileSync(join(PANEL, 'Panel.swift'), 'utf8'), ctl = readFileSync(join(PANEL, 'Control.swift'), 'utf8'), app = readFileSync(join(PANEL, 'App.swift'), 'utf8');
check('K7 the gateway keeps and lets go through oauth.keepClient and names the platform in the log; status carries grantDays',
  /ev\.type === 'keep-on' && oauth\.keepClient\(ev\.clientId, true\)/.test(gw) && /ev\.type === 'keep-off' && oauth\.keepClient\(ev\.clientId, false\)/.test(gw)
  && /connection kept for \$\{oauth\.clientLabel\(ev\.clientId\)\}/.test(gw) && /grantDays: config\.grantDays/.test(gw));
check('K7 ...every read of a grant\'s end goes through grantEnd (issue, refresh, sweep, the list)', (oa.match(/g\.expiresAt/g) || []).length === 1 && (oa.match(/this\.grantEnd\(g\)/g) || []).length >= 4);
check('K7 the panel: keeping asks Touch ID naming the platform; back to normal is free; only «back to normal» is taken from a file; the row has the switch',
  /authenticate\(keepAskReason\(platform: c\.touchName, days: snap\.grantDays\)\)/.test(panel) && /control\.keepRequests = \[:\]/.test(panel) && /guard keep else \{ mutate \{ \$0\.keepRequests\[UUID\(\)\.uuidString\] = KeepRequest\(clientId: c\.id, keep: false/.test(panel)
  && /for \(id, r\) in f\.keepRequests where !r\.keep \{ keepRequests\[id\] = r \}/.test(ctl) && /panel\.setKeep\(c, \$0\)/.test(app));
{ const H = join(BASE, 'keep-harness'); mkdirSync(H, { recursive: true });
  writeFileSync(join(H, 'main.swift'), 'print(keepAskReason(platform: "Cursor", days: 30)); print(keepAskReason(platform: "", days: 30)); print(keepAskReason(platform: String(repeating: "x", count: 60), days: 0))\n');
  let out = '';
  try { execFileSync('swiftc', ['-swift-version', '5', '-module-cache-path', join(H, 'cache'), join(PANEL, 'ApprovalLogic.swift'), join(PANEL, 'I18n.swift'), join(H, 'main.swift'), '-o', join(H, 'h')], { stdio: 'pipe' });
        out = execFileSync(join(H, 'h'), { encoding: 'utf8' }); } catch (e) { out = 'COMPILE: ' + String(e.stderr || e.message).slice(0, 300); }
  const l = out.trim().split('\n');
  check('K7 Touch ID\'s words (ApprovalLogic.swift, compiled alone): the platform, «until you remove it», the days without use; a long name is cut to 40',
    l[0] === 'keep Cursor connected until you remove it - it still ends after 30 days without use'
    && l[1] === 'keep this platform connected until you remove it - it still ends after 30 days without use'
    && l[2] === `keep ${'x'.repeat(40)} connected until you remove it - it still ends after 1 days without use`, JSON.stringify(l)); }

Date.now = realNow;
console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
