// LISTE punkt 25 (0.5.5). The owner's yes 30/11-2026, word for word: «Ja: log hver fornyelse, og byg en kort frist, hvor samme
// fornyelse sendt to gange giver samme svar i stedet for at koble AI'en fra. Fristens længde afgøres i sikkerhedsgennemlæsningen
// før skub.» Until 0.5.5 the first second use of a refresh token revoked the whole connection (oauth.js); ChatGPT and Grok Bot
// were both disconnected that way 29/11, and why is not proven. Now the SAME client sending the refresh token it just used again
// within REFRESH_REPEAT_MS gets the SAME answer; every other second use revokes as before; and every refresh is logged.
//   F0  the window is one named constant, 60 s (set by the security review R21); the docs say the same number
//   F1  within the window: the same answer (the same new access and refresh token), the grant stays, its token works, nothing
//       new is issued; two requests at once (several sessions renewing together) both get it
//   F2  after the window: revoked as before; the boundary is exact (60.000 s answered, 60.001 s revoked)
//   F3  another client with the same token: never the kept answer - «Invalid refresh token» as before, nothing revoked
//   F4  repeat 2, 3, 4 within the window: the same answer; a repeat never moves the window
//   F5  the answer's new refresh token renews once, however often the answer was given; once it is used, the old one is a
//       reuse even inside its window
//   F6  a grant revoked (Revoke on the Mac, or its client on the revoked list), stopped (Emergency STOP), ended or deleted within
//       the window: no kept answer gives anything, and the memory lets it go
//   F7  a repeat that asks for a wider scope or another resource is not answered: revoked, as any reuse (a fresh token that asks
//       for a wider scope: refused as before, nothing revoked)
//   F8  a restart (a new RemoteOAuth on the same sealed files - what the gateway's start does): no answer is kept, so a repeat is
//       a reuse (the safe side); the store on disk holds no token in clear and no answer
//   F9  memory: a kept answer leaves when its window ends (a timer), even with no further request; at most 64 are kept
//   F10 the log: one line per refresh - its time, client, grant and outcome (renewed · repeated · revoked · refused · failed) -
//       and no token anywhere, not whole, cut or hashed; the monitor stays quiet on a repeat and alerts on a revocation
//   G1-G4 the same against the real gateway process over HTTP /token (left out with --unit, which the control mutants use)
// Time is the test's own while the unit part runs: Date.now and setTimeout are replaced here. oauth.js takes no clock or timer
// from outside, so the product has no way in for one.
import './egen-tilstand.mjs';
import './ryd-op.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'mcp-server', 'remote');
const UNIT = process.argv.includes('--unit');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'orefresh-')));
const REMOTE_DIR = join(BASE, 'remote'); mkdirSync(REMOTE_DIR);
process.env.CMCP_REMOTE_DIR = REMOTE_DIR; process.env.CMCP_REMOTE_KEYCHAIN = '0'; process.env.CMCP_REMOTE_TEST = '1';
process.env.CMCP_REMOTE_TEST_STORE_KEY = randomBytes(32).toString('hex');   // the gateway below opens the same sealed files
const S = await import(join(SRC, 'state.js'));
const O = await import(join(SRC, 'oauth.js'));
const { evaluate } = await import(join(SRC, 'monitor.js'));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };

// ---------- the test's own clock ----------
const W = 60_000, MIN = 60_000, DAY = 86_400_000, T0 = Date.UTC(2026, 11, 1, 11, 0, 0);
const realNow = Date.now, realSetTimeout = globalThis.setTimeout;
let fake = T0;
Date.now = () => fake ?? realNow();
const timers = [];   // every setTimeout oauth.js makes while the clock is the test's: { ms, due, fn, ran }
globalThis.setTimeout = (fn, ms, ...a) => {
  if (fake === null) return realSetTimeout(fn, ms, ...a);
  const t = { fn, ms, due: fake + ms, ran: false, unref() { return t; }, ref() { return t; } };
  timers.push(t); return t;
};
const fireTimers = () => { for (const t of timers) if (!t.ran && t.due <= fake) { t.ran = true; t.fn(); } };
let scene = T0;
const nextScene = () => { scene += 10 * MIN; fake = scene; return scene; };   // every scenario 10 min after the last: no window overlaps

// ---------- the real RemoteOAuth, the real Status (it writes activity.jsonl), a control like the gateway's ----------
const status = new S.Status({});
const control = { remoteEnabled: true, revokedClients: new Set() };
const mk = () => new O.RemoteOAuth({ status, control, grantDays: 30, mcpUrl: () => 'https://mac.example/mcp' });
let oa = mk();
const TOKENS = [];   // every token issued here: none of them, nor any part or hash of one, may reach a log or the disk in clear
const keep = (a) => { if (a && !(a instanceof Error)) TOKENS.push(a.access_token, a.refresh_token); return a; };
const CHATGPT_CB = 'https://chatgpt.com/connector_platform_oauth_redirect';
const reg = (name, uris = [CHATGPT_CB]) => { const c = oa.registerClient({ client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] });
  return { client_id: c.client_id, client_name: c.client_name }; };   // the client as the SDK hands it to the provider (kept: a revoked one is not handed out again)
let gn = 0;
/// A grant as exchangeAuthorizationCode makes it, and its first pair (issue).
const grant = (c, { scopes = ['read', 'execute'], endsIn = 30 * DAY } = {}) => {
  const gid = `g_test${String(++gn).padStart(3, '0')}`, now = Date.now();
  oa.tok.grants[gid] = { clientId: c.client_id, scopes, createdAt: now, expiresAt: now + endsIn, lastSeenAt: now };
  return { gid, t0: keep(oa.issue(gid)) };
};
let calls = 0;
const ref = async (c, rt, scopes, resource, o = oa) => { calls++; try { return keep(await o.exchangeRefreshToken(c, rt, scopes, resource)); } catch (e) { return e; } };
const isErr = (x) => x instanceof Error;
const same = (a, b) => !!a && !!b && !isErr(a) && !isErr(b) && a.access_token === b.access_token && a.refresh_token === b.refresh_token && a.scope === b.scope && a.token_type === b.token_type;
const said = (...xs) => xs.map(x => (isErr(x) ? x.message : x ? 'an answer' : 'nothing')).join(' / ');   // never a token
const reused = (x) => isErr(x) && x.message === 'Refresh token already used - the connection was revoked; approve it again on the Mac';
const unknown = (x) => isErr(x) && x.message === 'Invalid refresh token';
const works = async (at, o = oa) => o.verifyAccessToken(at).then(() => true, () => false);
const kept = (gid, o = oa) => [...(o.repeats?.values() || [])].some(r => r.grantId === gid);
const lines = () => (existsSync(S.PATHS.activity) ? readFileSync(S.PATHS.activity, 'utf8').split('\n').filter(Boolean) : []);
const refreshLines = (from = 0) => lines().slice(from).map(l => JSON.parse(l)).filter(e => e.tool === 'token' && /^refresh /.test(e.detail || ''));

const A = reg('ChatGPT'), B = reg('Claude Code', ['http://localhost:4711/callback']);
const LABEL_A = `ChatGPT (${A.client_id.slice(0, 8)})`;

// ---------- F0 ----------
check(`F0 the window is one named constant, REFRESH_REPEAT_MS = ${W / 1000} s (set by the security review R21)`, O.REFRESH_REPEAT_MS === W, String(O.REFRESH_REPEAT_MS));
{ const remote = readFileSync(join(ROOT, 'REMOTE.md'), 'utf8'), page = readFileSync(join(ROOT, 'docs', 'remote', 'index.html'), 'utf8'), oaSrc = readFileSync(join(SRC, 'oauth.js'), 'utf8');
  const n = `${W / 1000} seconds`;
  check('F0 the docs say the rule as the code has it: REMOTE.md and the remote page name the same window, and no surface still says that any second use ends the connection',
    remote.includes(`The same client sending a refresh token again within ${n} of its use`) && page.includes(`If the same client sends it again within ${n} of that renewal`)
    && !/a reused one ends the connection|If one is used twice, the connection is ended|a reused one revokes/.test(remote + page + oaSrc)); }

// ---------- F1 ----------
let f1Lines;
{ const t = nextScene(), from = lines().length;
  const s = grant(A);
  const first = await ref(A, s.t0.refresh_token);
  fake = t + 1000;
  const again = await ref(A, s.t0.refresh_token);
  check('F1 within the window the same client gets the same answer again: the same new access and refresh token, scope and type', same(first, again), said(first, again));
  check('F1 ...its expires_in is what is left of the access token\'s hour (one second less, one second later)', !isErr(again) && again.expires_in === first.expires_in - 1, `${first?.expires_in} -> ${again?.expires_in}`);
  check('F1 ...the connection stays: the grant is there and the answer\'s access token opens it', !!oa.tok.grants[s.gid] && !isErr(again) && await works(again.access_token));
  const rs = Object.values(oa.tok.refresh).filter(e => e.grantId === s.gid), as = Object.values(oa.tok.access).filter(e => e.grantId === s.gid);
  check('F1 ...and the repeat issued nothing: the grant holds 2 refresh tokens (the used one, the answer\'s unused one) and 2 access tokens',
    rs.length === 2 && rs.filter(e => !e.used).length === 1 && as.length === 2, `${rs.length} refresh (${rs.filter(e => !e.used).length} unused) · ${as.length} access`);
  f1Lines = lines().slice(from);
  const s2 = grant(A);
  const [c1, c2] = await Promise.all([ref(A, s2.t0.refresh_token), ref(A, s2.t0.refresh_token)]);
  check('F1 two requests at once with the same refresh token (several sessions renewing together) both get the same answer, and the connection stays',
    same(c1, c2) && !!oa.tok.grants[s2.gid] && await works(c1.access_token), said(c1, c2)); }

// ---------- F2 ----------
let f2Lines, f2At;
{ const t = nextScene(), from = lines().length;
  const s = grant(A);
  const a = await ref(A, s.t0.refresh_token);
  fake = f2At = t + W + 1000;
  const late = await ref(A, s.t0.refresh_token);
  check(`F2 after the window (${W / 1000 + 1} s after the first use) the same refresh token revokes the whole grant, as before 0.5.5`, reused(late) && !oa.tok.grants[s.gid], said(late));
  check('F2 ...and the answer it got is dead with it: its access token is refused, its refresh token unknown',
    !isErr(a) && !(await works(a.access_token)) && unknown(await ref(A, a.refresh_token)));
  f2Lines = lines().slice(from);
  const t2 = nextScene(), e = grant(A), ea = await ref(A, e.t0.refresh_token);
  fake = t2 + W; const edge = await ref(A, e.t0.refresh_token);
  const p = grant(A); await ref(A, p.t0.refresh_token);
  fake = t2 + W + W + 1; const past = await ref(A, p.t0.refresh_token);
  check(`F2 the boundary is exact: at ${W / 1000}.000 s after the first use the same answer, at ${W / 1000}.001 s revoked`, same(ea, edge) && reused(past), said(edge, past)); }

// ---------- F3 ----------
{ nextScene();
  const s = grant(A);
  const before = await ref(B, s.t0.refresh_token);           // another client, the token still unused
  const a = await ref(A, s.t0.refresh_token);
  fake += 1000;
  const other = await ref(B, s.t0.refresh_token);            // another client, inside the window after the first use
  check('F3 another client with the same refresh token - unused, or used and inside the window - gets «Invalid refresh token» as before, never the kept answer',
    unknown(before) && unknown(other), said(before, other));
  fake += 1000;
  const own = await ref(A, s.t0.refresh_token);
  check('F3 ...and revokes nothing: the grant stays, and its own client still gets its answer inside the window', !!oa.tok.grants[s.gid] && same(a, own), said(own)); }

// ---------- F4 ----------
{ const t = nextScene();
  const s = grant(A), a = await ref(A, s.t0.refresh_token), reps = [];
  for (const dt of [20_000, 40_000, W - 1000]) { fake = t + dt; reps.push(await ref(A, s.t0.refresh_token)); }
  check(`F4 repeat 2, 3 and 4 inside the window (20, 40 and ${W / 1000 - 1} s after the first use) get the same answer each time`, reps.every(r => same(a, r)), said(...reps));
  fake = t + W + 500;
  const late = await ref(A, s.t0.refresh_token);
  check(`F4 ...a repeat never moves the window: ${(W + 500) / 1000} s after the first use (1.5 s after the last repeat) the same token revokes the grant`, reused(late) && !oa.tok.grants[s.gid], said(late)); }

// ---------- F5 ----------
{ const t = nextScene();
  const s = grant(A), a = await ref(A, s.t0.refresh_token);
  fake = t + 1000; const b = await ref(A, s.t0.refresh_token);
  fake = t + 2000; const c = await ref(A, s.t0.refresh_token);
  fake = t + 3000; const n1 = await ref(A, a.refresh_token);   // the answer's new refresh token, after the answer was given 3 times
  fake = t + 4000; const n2 = await ref(A, a.refresh_token);
  const unused = Object.values(oa.tok.refresh).filter(e => e.grantId === s.gid && !e.used).length;
  check('F5 the answer\'s new refresh token (the answer was given 3 times) renews ONCE: one new pair, and sending it again gives that same pair, never a third',
    same(a, b) && same(a, c) && !isErr(n1) && n1.refresh_token !== a.refresh_token && n1.access_token !== a.access_token && same(n1, n2) && unused === 1, `${said(n1, n2)} · ${unused} unused`);
  fake = t + 5000;
  const old = await ref(A, s.t0.refresh_token);
  check('F5 ...once it is used, the first refresh token (5 s after its first use, inside its window) is not answered again: the grant is revoked, as for any reuse',
    reused(old) && !oa.tok.grants[s.gid] && !isErr(n1) && !(await works(n1.access_token)), said(old)); }

// ---------- F6 (STOP comes after F10: it wipes every client) ----------
{ nextScene();
  const RV = reg('ChatGPT (revoked)'), s = grant(RV), a = await ref(RV, s.t0.refresh_token);
  fake += 1000;
  control.revokedClients.add(RV.client_id); oa.revokeClient(RV.client_id);   // what the gateway does on the panel's «revoke» (gateway.js applyControl)
  const memory = kept(s.gid);
  const r = await ref(RV, s.t0.refresh_token);
  check('F6 Revoke on the Mac inside the window: the same refresh token gets «Invalid refresh token» - no kept answer, no token - and the answer\'s access token is dead',
    unknown(r) && !memory && !isErr(a) && !(await works(a.access_token)), `${said(r)} · kept in memory after the revoke: ${memory}`);
  const RV2 = reg('ChatGPT (revoked, not yet applied)'), s2 = grant(RV2), a2 = await ref(RV2, s2.t0.refresh_token);
  fake += 1000;
  control.revokedClients.add(RV2.client_id);                                  // on the Mac's revoked list; the gateway's 400-ms round has not run revokeClient yet
  const r2 = await ref(RV2, s2.t0.refresh_token);
  check('F6 ...its client on the Mac\'s revoked list before the gateway acted on it: not answered, the grant is revoked', reused(r2) && !oa.tok.grants[s2.gid] && !isErr(a2), said(r2)); }
{ const t = nextScene();
  const s = grant(A, { endsIn: 20_000 });                                     // the grant ends 20 s from now
  fake = t + 5000; const a = await ref(A, s.t0.refresh_token);
  fake = t + 25_000;                                                          // 20 s after the first use: inside the window, 5 s after the grant ended
  const r = await ref(A, s.t0.refresh_token);
  check('F6 a grant that ended inside the window (and was not yet swept): the kept answer is not given - revoked', reused(r) && !oa.tok.grants[s.gid] && !isErr(a), said(r));
  const t2 = nextScene();
  const e = grant(A, { endsIn: 20_000 });
  fake = t2 + 5000; await ref(A, e.t0.refresh_token);
  fake = t2 + 25_000; grant(A);                                               // any issue sweeps: the ended grant and its tokens go
  const memory = kept(e.gid);
  const r2 = await ref(A, e.t0.refresh_token);
  check('F6 ...ended and swept (deleted) inside the window: «Invalid refresh token», and the memory had already let its answer go',
    unknown(r2) && !oa.tok.grants[e.gid] && !memory, `${said(r2)} · kept: ${memory}`); }

// ---------- F7 ----------
{ nextScene();
  const s = grant(A, { scopes: ['read'] });
  const a = await ref(A, s.t0.refresh_token);
  fake += 1000; const ok = await ref(A, s.t0.refresh_token, ['read']);
  fake += 1000; const wide = await ref(A, s.t0.refresh_token, ['read', 'execute']);
  check('F7 calibration: a repeat that names a scope the connection has (read) gets the same answer', same(a, ok), said(ok));
  check('F7 a repeat that asks for a wider scope (read + execute on a read grant) is not answered: the grant is revoked, as any reuse', reused(wide) && !oa.tok.grants[s.gid], said(wide));
  const MCP = new URL('https://mac.example/mcp');
  const r = grant(A), ra = await ref(A, r.t0.refresh_token, undefined, MCP);
  fake += 1000; const rok = await ref(A, r.t0.refresh_token, undefined, MCP);
  fake += 1000; const rother = await ref(A, r.t0.refresh_token, undefined, new URL('https://other.example/mcp'));
  check('F7 calibration: a repeat that names this server as the resource gets the same answer', same(ra, rok), said(rok));
  check('F7 a repeat that names another resource is not answered: the grant is revoked', reused(rother) && !oa.tok.grants[r.gid], said(rother));
  const f = grant(A, { scopes: ['read'] });
  const fw = await ref(A, f.t0.refresh_token, ['read', 'execute']);
  const fe = Object.values(oa.tok.refresh).find(e => e.grantId === f.gid);
  check('F7 ...a fresh refresh token that asks for a wider scope is refused as before («Cannot widen scopes on refresh»), nothing revoked, the token still unused',
    isErr(fw) && fw.message === 'Cannot widen scopes on refresh' && !!oa.tok.grants[f.gid] && fe?.used === false, said(fw)); }

// ---------- F9 ----------
{ const t = nextScene();
  const s = grant(A), n = timers.length;
  await ref(A, s.t0.refresh_token);
  const mine = timers.slice(n);
  check(`F9 a kept answer gets one timer for exactly its window (${W / 1000} s)`, mine.length === 1 && mine[0].ms === W && kept(s.gid), `${mine.length} timer(s): ${mine.map(x => x.ms).join(',')} ms`);
  fake = t + W; fireTimers();
  check('F9 ...and when it fires, the answer (its tokens in clear) is gone from memory - with no further request', !kept(s.gid));
  nextScene();
  const save = oa.saveTokens; oa.saveTokens = () => {};                     // 130 writes of the sealed file are not what is measured here
  const many = [];
  for (let i = 0; i < 65; i++) { const g = grant(A); many.push({ g, a: await ref(A, g.t0.refresh_token) }); }
  oa.saveTokens = save;
  const size = oa.repeats?.size ?? -1;
  fake += 1000;
  const oldest = await ref(A, many[0].g.t0.refresh_token), newest = await ref(A, many[64].g.t0.refresh_token);
  check('F9 at most 64 answers are kept at once: after 65 refreshes inside one window, 64', size === 64, String(size));
  check('F9 ...the oldest went first: its repeat finds no answer and is a reuse (revoked - the safe side); the newest still gets its answer',
    reused(oldest) && same(many[64].a, newest), said(oldest, newest)); }

// ---------- F10 ----------
{ nextScene();
  const s = grant(A), save = oa.saveTokens;
  oa.saveTokens = () => { throw new Error('ENOSPC: no space left on device, write'); };
  const failed = await ref(A, s.t0.refresh_token);
  oa.saveTokens = save;
  const line = refreshLines().filter(l => l.detail.includes(`grant ${s.gid} `)).at(-1);
  check('F10 a refresh whose new tokens cannot be saved is a line too («failed» and why), and the client gets an error',
    isErr(failed) && /ENOSPC/.test(failed.message) && line?.outcome === 'error' && /^refresh failed: the new tokens could not be saved \(ENOSPC/.test(line?.detail || ''), line?.detail);
  const entry = () => oa.tok.refresh[oa.h(s.t0.refresh_token)];
  check('F10 ...a failed save leaves the refresh token unused (no usedAt), since nothing was handed out, and the connection stands', entry()?.used === false && !('usedAt' in entry()) && !!oa.tok.grants[s.gid]);
  fake += 1000;
  oa.saveTokens = () => { throw new Error('ENOSPC: no space left on device, write'); };
  const again = await ref(A, s.t0.refresh_token);                              // the disk is still full at the retry
  oa.saveTokens = save;
  check('F10 ...a retry that fails again is an error again, never a revocation: the token is still unused and the connection stands', isErr(again) && /ENOSPC/.test(again.message) && entry()?.used === false && !!oa.tok.grants[s.gid], said(again));
  const pairs = (k) => Object.values(oa.tok[k]).filter(x => x.grantId === s.gid).length;
  check('F10b (review O2) the pairs that could not be saved are not kept: after two failed saves the connection still holds one access and one refresh token, its first pair',
    pairs('access') === 1 && pairs('refresh') === 1 && !!entry(), `${pairs('access')} access · ${pairs('refresh')} refresh`);
  fake += 1000;
  const next = await ref(A, s.t0.refresh_token);                              // the disk is free again
  check('F10 ...and the same refresh token again once the disk is free is a FIRST use (R21 yellow 1): a new pair, the connection stays and its access token opens it - not a reuse that revokes',
    !isErr(next) && !!oa.tok.grants[s.gid] && await works(next.access_token) && entry()?.used === true, said(next));
  const own = refreshLines().filter(l => l.detail.includes(`grant ${s.gid} `));
  check('F10 ...and the log says it: failed, failed, renewed - none of them a revocation, and the failed ones that the refresh token stays unused',
    JSON.stringify(own.map(l => l.outcome)) === '["error","error","ok"]' && /^refresh renewed · /.test(own[2]?.detail) && own.slice(0, 2).every(l => /the refresh token stays unused/.test(l.detail)), own.map(l => l.outcome).join(',')); }
// ---------- F10c (review O1): a reuse that revokes while the disk is full still says so - the line and the monitor's HIGH alert ----------
{ const t = nextScene();
  const s = grant(A), a = await ref(A, s.t0.refresh_token), save = oa.saveTokens, from = lines().length;
  fake = t + W + 1000;
  oa.saveTokens = () => { throw new Error('ENOSPC: no space left on device, write'); };
  const late = await ref(A, s.t0.refresh_token);
  oa.saveTokens = save;
  const got = lines().slice(from), own = got.map(l => JSON.parse(l)).filter(e => e.tool === 'token' && e.detail.includes(`grant ${s.gid} `));
  const loud = evaluate(got, [], {}, fake).filter(x => x.rule === 'refresh-reuse');
  check('F10c a reuse after the window while the revocation cannot be saved: one «revoked» line, the error line «refresh token reused», and the monitor raises HIGH',
    !isErr(a) && isErr(late) && own.length === 1 && own[0].outcome === 'revoked' && got.some(l => /"tool":"error"/.test(l) && /refresh token reused/.test(l))
      && loud.length === 1 && loud[0].severity === 'HIGH', `${said(late)} · ${own.map(e => e.outcome).join(',')} · ${loud.length} HIGH`); }
{ const all = refreshLines();
  check('F10 every refresh is exactly one line in the activity log (tool «token»)', all.length === calls, `${all.length} lines · ${calls} refreshes`);
  const f1 = f1Lines.map(l => JSON.parse(l)).filter(e => e.tool === 'token');
  const renewed = f1.find(e => /^refresh renewed /.test(e.detail)), repeated = f1.find(e => /^refresh repeated /.test(e.detail));
  check('F10 ...renewed: its time, the client\'s name, the grant and the client\'s kind with the first 8 characters of its id',
    renewed?.outcome === 'ok' && renewed.client === 'ChatGPT' && renewed.at === T0 + 10 * MIN && /^refresh renewed · grant g_test\d{3} · /.test(renewed.detail) && renewed.detail.endsWith(` · ${LABEL_A}`), renewed?.detail);
  check('F10 ...repeated: which repeat, how long after the first use, the window, and that nothing new was issued',
    repeated?.outcome === 'ok' && repeated.at === T0 + 10 * MIN + 1000 && repeated.detail.startsWith(`refresh repeated within the window (repeat 1, 1.0 s after its first use; window ${(W / 1000).toFixed(1)} s): the same answer again, nothing new issued · grant g_test`), repeated?.detail);
  const f2 = f2Lines.map(l => JSON.parse(l)), rev = f2.find(e => e.tool === 'token' && e.outcome === 'revoked');
  check('F10 ...revoked after the window: when, how long after the first use, and why',
    rev?.at === f2At && new RegExp(`^refresh reused ${((W + 1000) / 1000).toFixed(1).replace('.', '\\.')} s after its first use \\(after the window of ${(W / 1000).toFixed(1).replace('.', '\\.')} s\\): the connection was revoked · grant g_test\\d{3} · `).test(rev?.detail || ''), rev?.detail);
  check('F10 ...the other reasons a second use is not answered are named: the chain moved on, the connection ended, its client revoked, a wider scope, another resource, no answer kept',
    ['the new refresh token of its answer is already used or gone', 'the connection has ended', 'its client was revoked on the Mac', 'it asks for a scope the connection does not have', 'it names another resource', 'no answer is kept for it']
      .every(w => all.some(e => e.outcome === 'revoked' && e.detail.includes(`(${w}`))), all.filter(e => e.outcome === 'revoked').map(e => e.detail.replace(/ · grant.*/, '')).join(' | '));
  const other = all.find(e => e.outcome === 'refused' && /another client/.test(e.detail)), notOne = all.find(e => e.outcome === 'refused' && /not the refresh token of a connection/.test(e.detail));
  check('F10 ...refused: another client\'s token (the grant it belongs to named), a token of no connection, a wider scope',
    /^refresh refused: the refresh token of another client's connection · grant g_test\d{3} \(another client's\) · Claude Code \(/.test(other?.detail || '')
    && /^refresh refused: not the refresh token of a connection · grant - · /.test(notOne?.detail || '') && all.some(e => e.outcome === 'refused' && /^refresh refused: it asks for a scope the connection does not have · /.test(e.detail)),
    `${other?.detail} | ${notOne?.detail}`);
  // the monitor (monitor.js): a repeat is no alarm, a revocation still is (the error line «refresh token reused» it reads)
  const quiet = evaluate(f1Lines, [], {}, f2At).filter(a => a.rule === 'refresh-reuse'), loud = evaluate(f2Lines, [], {}, f2At).filter(a => a.rule === 'refresh-reuse');
  check('F10 the monitor stays quiet on a repeat inside the window, and still raises its HIGH alert when a reuse revokes - its words name the window',
    quiet.length === 0 && loud.length === 1 && loud[0].severity === 'HIGH' && /not as a repeat within its window/.test(loud[0].summary), `${quiet.length} / ${loud.length} ${loud[0]?.summary}`); }

// ---------- F6: Emergency STOP ----------
{ nextScene();
  const s = grant(A), a = await ref(A, s.t0.refresh_token);
  fake += 1000;
  oa.wipeAll();                                                               // what the gateway's emergencyStop does
  const memory = oa.repeats?.size ?? 0;
  const r = await ref(A, s.t0.refresh_token);
  check('F6 an Emergency STOP inside the window: the memory holds no answer at all, and the same refresh token gets «Invalid refresh token» - no token',
    memory === 0 && unknown(r) && !isErr(a) && !(await works(a.access_token)), `${memory} kept · ${said(r)}`); }

// ---------- F8: a restart ----------
/// Where any token issued here shows in `text`: 8 characters of its random part, or 12 of its HMAC (the store's own hash) or SHA-256.
const leaks = (text, label) => {
  const w8 = new Set(), w12 = new Set(), out = [];
  for (const tk of TOKENS) {
    const body = tk.replace(/^cmcp[ar]_/, '');
    for (let i = 0; i + 8 <= body.length; i++) w8.add(body.slice(i, i + 8));
    for (const hex of [oa.h(tk), createHash('sha256').update(tk).digest('hex')]) for (let i = 0; i + 12 <= hex.length; i++) w12.add(hex.slice(i, i + 12));
  }
  for (let i = 0; i + 8 <= text.length; i++) if (w8.has(text.slice(i, i + 8))) { out.push(`${label}: 8 characters of a token`); break; }
  for (let i = 0; i + 12 <= text.length; i++) if (w12.has(text.slice(i, i + 12))) { out.push(`${label}: 12 characters of a token's hash`); break; }
  return out;
};
{ const t = nextScene();
  const RS = reg('Grok Bot', ['https://www.cursor.com/agents/mcp/oauth/callback', 'http://localhost:8787/callback']);
  const s = grant(RS), a = await ref(RS, s.t0.refresh_token);
  const raw = readFileSync(S.PATHS.tokens, 'utf8'), open = oa.load(S.PATHS.tokens, {}), e = open.refresh?.[oa.h(s.t0.refresh_token)];
  const disk = [...leaks(raw, 'tokens.json'), ...leaks(JSON.stringify(open).replace(/"[0-9a-f]{64}"/g, '""'), 'tokens.json opened')];
  check('F8 the store on disk (sealed, and opened with its key) holds no token in clear and no kept answer - only hashes, and for the used token when it was used',
    disk.length === 0 && !/cmcp[ar]_|answer|access_token|refresh_token/.test(JSON.stringify(open)) && e?.used === true && e?.usedAt === t, disk.join(', ') || JSON.stringify(e));
  fake = t + 2000;
  const oa2 = mk();                                                           // the gateway's start: a new RemoteOAuth on the same sealed files
  const r = await ref(RS, s.t0.refresh_token, undefined, undefined, oa2);
  check('F8 after a restart no answer is kept: the same refresh token 2 s after its first use is a reuse - the grant is revoked (the safe side)',
    (oa2.repeats?.size ?? 0) === 0 && reused(r) && !oa2.tok.grants[s.gid], said(r));
  check('F8 ...and the answer it got before the restart is dead: its access token refused, its refresh token unknown',
    !isErr(a) && !(await works(a.access_token, oa2)) && unknown(await ref(RS, a.refresh_token, undefined, undefined, oa2)));
  const last = refreshLines().filter(l => l.outcome === 'revoked').at(-1);
  check('F8 ...the line says why: within the window, but no answer is kept (a restart)', /^refresh reused 2\.0 s after its first use \(no answer is kept for it: the gateway restarted since/.test(last?.detail || ''), last?.detail);
  oa = oa2; }

// ---------- F10: no token anywhere ----------
{ status.flush(true);
  const found = [S.PATHS.activity, S.PATHS.status, S.PATHS.tokens, S.PATHS.clients].flatMap(p => (existsSync(p) ? leaks(readFileSync(p, 'latin1'), p.slice(REMOTE_DIR.length + 1)) : []));
  check('F10 no token reaches the activity log, status.json or the store files - not whole, not 8 characters of one, not 12 of its HMAC or SHA-256',
    found.length === 0 && TOKENS.length >= 250, `${TOKENS.length} tokens · ${found.join(', ') || 'none found'}`); }

// ---------- G: the real gateway process ----------
fake = null; Date.now = realNow; globalThis.setTimeout = realSetTimeout;
if (UNIT) console.log('(--unit: the gateway part G1-G4 is left out)');
else {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(200); } return null; };
  const PUBLIC = 'https://refresh-test.example.org', PROJ = join(BASE, 'proj'); mkdirSync(PROJ);
  writeFileSync(S.PATHS.config, JSON.stringify({ port: 0, tunnel: { mode: 'none', publicUrl: PUBLIC }, projectRoots: [PROJ], whiteboard: { controlBoard: false, agents: false }, postbud: { onDemand: false } }));
  // what the gateway finds: a client and two grants, written with the store key it opens (as remote-oauth-redirect.mjs G9)
  const seed = mk();
  const GC = seed.registerClient({ client_name: 'ChatGPT', redirect_uris: [CHATGPT_CB], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] });
  const seedGrant = (gid) => { seed.tok.grants[gid] = { clientId: GC.client_id, scopes: ['read'], createdAt: Date.now(), expiresAt: Date.now() + DAY, lastSeenAt: Date.now() }; return keep(seed.issue(gid)); };
  const T1 = seedGrant('g_http001'), T2 = seedGrant('g_http002');
  // Claude Code's session list: a stand-in that lists none (the gateway reads it at start; the real one is not what is measured here)
  const CLAUDE = join(BASE, 'claude'); writeFileSync(CLAUDE, "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
  const ENV = { ...process.env, CMCP_REMOTE_KEYCHAIN_SERVICE: `Computer MCP Remote TEST ${randomBytes(4).toString('hex')}`, CMCP_STATE_DIR: join(BASE, 'state'),
    CMCP_STATUS_IKON: '0', CMCP_WHITEBOARD_DIR: join(BASE, 'wb'), CMCP_CLAUDE_BIN: CLAUDE };
  let gw = null, out = '';
  const exited = (c) => c.exitCode !== null || c.signalCode !== null;
  const start = async () => {
    const c = spawn(process.execPath, ['--no-warnings', join(SRC, 'cli.js'), 'serve', '--enable'], { env: ENV, stdio: ['pipe', 'pipe', 'pipe'] });
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
    gw = c;
    const st = await until(() => { const s = S.readJSON(S.PATHS.status); return s?.pid === c.pid && s.port ? s : null; }, 120_000);
    if (!st) throw new Error(`UMÅLT: the gateway did not start within 120 s (${out.slice(-200).replace(/\s+/g, ' ')})`);
    return `http://127.0.0.1:${st.port}`;
  };
  const token = (base, body) => fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) })
    .then(async r => { const j = await r.json().catch(() => ({})); keep(j.access_token ? j : null); return { status: r.status, j }; });
  const rf = (base, rt) => token(base, { grant_type: 'refresh_token', refresh_token: rt, client_id: GC.client_id });
  const mcp = async (base, at) => (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${at}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'refresh-test', version: '1' } } }) })).status;
  const st = (r) => `${r.status}${r.j.error ? ' ' + r.j.error : ''}`;
  const from = lines().length;
  try {
    let base = await start();
    const [h1, h2] = await Promise.all([rf(base, T1.refresh_token), rf(base, T1.refresh_token)]);
    check('G1 the real gateway: two refreshes at once with the same token (HTTP /token) both answer 200 with the same new access and refresh token',
      h1.status === 200 && h2.status === 200 && /^cmcpa_/.test(h1.j.access_token || '') && h1.j.access_token === h2.j.access_token && h1.j.refresh_token === h2.j.refresh_token, `${st(h1)} · ${st(h2)}`);
    const open1 = h1.status === 200 ? await mcp(base, h1.j.access_token) : 0;
    check('G1 ...and that access token opens MCP (initialize 200): the connection stays', open1 === 200, open1);
    const h3 = await rf(base, h1.j.refresh_token || 'x');
    const h4 = await rf(base, T1.refresh_token);
    const dead = h3.status === 200 ? await mcp(base, h3.j.access_token) : 0;
    check('G2 ...the new refresh token renews (200, a new pair); after that the first one again is a reuse: 400 invalid_grant, and the whole grant is revoked (the newest access token 401)',
      h3.status === 200 && h3.j.refresh_token !== h1.j.refresh_token && h4.status === 400 && h4.j.error === 'invalid_grant' && dead === 401, `${st(h3)} · ${st(h4)} · mcp ${dead}`);
    const h5 = await rf(base, T2.refresh_token);
    const t5 = Date.now();
    gw.kill('SIGTERM'); await until(() => exited(gw), 60_000);
    base = await start();
    const h6 = await rf(base, T2.refresh_token), gap = Date.now() - t5;
    const h7 = await rf(base, h5.j.refresh_token || 'x');
    check('G3 after a restart of the gateway the same refresh token is a reuse (no answer is kept - the safe side): 400 invalid_grant, and the answer it got before is dead (its refresh token 400)',
      h5.status === 200 && h6.status === 400 && h6.j.error === 'invalid_grant' && h7.status === 400, `${st(h5)} · ${st(h6)} (${(gap / 1000).toFixed(1)} s after the first use) · ${st(h7)}`);
    const ls = refreshLines(from), one = ls.filter(l => l.detail.includes('grant g_http001 ')), two = ls.filter(l => l.detail.includes('grant g_http002 '));
    const why2 = gap <= W ? 'no answer is kept for it: the gateway restarted since' : `after the window of ${(W / 1000).toFixed(1)} s`;
    check('G4 the gateway\'s activity log has every refresh: renewed, repeated, renewed, reused → revoked; and for the one across the restart renewed, then reused → revoked with why',
      JSON.stringify(one.map(l => l.outcome)) === '["ok","ok","ok","revoked"]' && /^refresh renewed · /.test(one[0]?.detail) && /^refresh repeated within the window \(repeat 1, /.test(one[1]?.detail)
      && /\(the new refresh token of its answer is already used or gone\): the connection was revoked/.test(one[3]?.detail) && one.every(l => l.client === 'ChatGPT')
      && JSON.stringify(two.map(l => l.outcome)) === '["ok","revoked"]' && two[1]?.detail.includes(`(${why2}`), ls.map(l => `${l.outcome}: ${l.detail.replace(/ · ChatGPT.*/, '')}`).join(' | '));
    gw.kill('SIGTERM'); await until(() => exited(gw), 60_000);
    const found = [S.PATHS.activity, S.PATHS.status, S.PATHS.tokens, S.PATHS.clients].flatMap(p => (existsSync(p) ? leaks(readFileSync(p, 'latin1'), p.slice(REMOTE_DIR.length + 1)) : []))
      .concat(leaks(out, 'the gateway\'s output'));
    check('G4 ...and no token, nor 8 characters of one or 12 of its hash, is in the gateway\'s log, status, store files or output', found.length === 0, found.join(', ') || 'none');
  } catch (e) {
    check('G the gateway part ran to the end', false, String(e.message).slice(0, 300));
  } finally {
    try { if (gw && !exited(gw)) { gw.kill('SIGTERM'); await until(() => exited(gw), 30_000); } } catch { /* gone */ }
  }
}

console.log(fails.length ? `\nDUMPET: ${fails.length} of ${checks} checks` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
