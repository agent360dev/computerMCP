// Computer MCP Remote - the OAuth 2.1 provider behind the SDK's mcpAuthRouter.
//
// The SDK does the protocol (metadata, PKCE S256 check, dynamic client
// registration, token endpoint, revocation). This file decides who gets in:
//
// - Nobody gets a token without the person approving on the Mac. /authorize
//   only shows a 6-digit code; the approval is made in the panel, with Touch ID.
// - Access tokens live one hour and refresh tokens rotate. The same client sending
//   the refresh token it just used again, within REFRESH_REPEAT_MS of that use (an
//   answer lost on the way, two requests at once), gets the same answer again; any
//   other second use revokes the whole grant. Every refresh is logged, never a token.
//   Every grant ends after `grantDays`, refresh or not.
// - Tokens are stored only as HMAC hashes; the client file (it holds client
//   secrets) is encrypted with a key kept in the macOS Keychain.

import { randomBytes, createHmac, createCipheriv, createDecipheriv, randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { InvalidGrantError, InvalidTokenError, InvalidClientMetadataError, InvalidTargetError, InvalidRequestError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { PATHS, writeAtomic, removeFile, clip } from './state.js';

export const SCOPES = ['read', 'execute'];
const ACCESS_TTL_S = 3600;
const REFRESH_TTL_S = 30 * 24 * 3600;
const CODE_TTL_MS = 120_000;
const PENDING_TTL_MS = 15 * 60_000;     // time to walk to the Mac; the code match + Touch ID is the gate
const MAX_PENDING = 5;
const MAX_CLIENTS = 30;
const KNOWN_DAYS = 90;                  // C11: an approved client's registration can be restored this long after its last approval
const MAX_KNOWN = 30;
// 0.5.5 (the owner's yes 30/11-2026: «log every refresh, and build a short window in which the same refresh sent twice gets the
// same answer instead of disconnecting the AI»). ChatGPT and Grok Bot were both revoked 29/11 with «refresh token reused»; why is
// not proven (an answer lost under load is a hypothesis) - the line every refresh now writes (refreshLine) is what can show it.
/// The window: how long after a refresh token's FIRST valid use the same client may send it again and get the same answer (the
/// same new access and refresh token) instead of the grant being revoked. Counted from that first use, never moved by a repeat.
/// 60 s, set by the security review R21 (1/12-2026): Claude waits up to 30 s for a refresh answer, and its retry after that must
/// still be inside the window; 60 s is also the ceiling at Okta and Amazon Cognito. Outside it the rule is unchanged.
export const REFRESH_REPEAT_MS = 60_000;
const MAX_REPEATS = 64;                 // answers kept at once, in memory only; when full the oldest goes (a repeat that finds none is a reuse)
const secs = (ms) => (ms < 120_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`);

// Where a client may send the browser back after the approval (its redirect_uri): one exact callback URL per hosted client,
// any port on loopback. A registration grants nothing by itself: no token without the code match + Touch ID in the panel.
// - ChatGPT: https://chatgpt.com/connector_platform_oauth_redirect (developers.openai.com/plugins/build/auth; REMOTE.md).
//   Delta review 21/11 D1: ONLY that path, as for Claude (fund 2) - the phishing link puts the code in the owner's own browser, the
//   panel shows the host only, and «ChatGPT» is the name they trust. chat.openai.com is gone (no MCP source names it; the
//   aip/<id>/oauth/callback form is GPT Actions'). The path is OpenAI's documentation, NOT measured live (the live log kept
//   the host only) - so every registration now logs the full callback path (query values left out): the next real ChatGPT
//   registration measures it, and a wrong assumption shows in the panel's refusal and is one line to correct.
// - Claude on the web, Desktop and mobile: https://claude.ai/api/mcp/auth_callback
//   (claude.com/docs/connectors/building/authentication#callback-urls, support.claude.com/en/articles/11175166). That it may
//   move to https://claude.com/api/mcp/auth_callback and both should be allowed is quoted from an earlier version of the
//   support article (support.anthropic.com/en/articles/11503834, now 404) by docs.strata.io/guides/ai-identity/connect/claude
//   and github.com/anthropics/claude-ai-mcp/issues/632 - both are Anthropic's domains, so both are allowed.
//   Review 20/11 fund 2: ONLY that path - not the whole of claude.ai/claude.com. A registered https://claude.ai/<any path>
//   sent the code to a page of the attacker's choosing on a big site (one open redirect or URL leak there is enough), and the
//   code match does not help when the attacker sends the owner the link. The exact URL, no other path, no query, no fragment.
// - Cursor's agents (cursor.com/agents): https://www.cursor.com/agents/mcp/oauth/callback. MEASURED 25/11 15.13 on the owner's
//   Mac: the running gateway refused five registrations from Cursor with exactly this callback (the one the client itself sent,
//   activity.jsonl), and the owner asked for it («det skal fikses»). ONLY that path, as for ChatGPT and Claude (fund 2), and only
//   on www.cursor.com (cursor.com without www was not sent, so it is not allowed). The login and the tools after it: not measured.
export const DEFAULT_REDIRECT_ORIGINS = ['https://chatgpt.com', 'https://claude.ai', 'https://claude.com', 'https://www.cursor.com'];
export const EXACT_CALLBACKS = { 'https://chatgpt.com': 'https://chatgpt.com/connector_platform_oauth_redirect',
  'https://claude.ai': 'https://claude.ai/api/mcp/auth_callback', 'https://claude.com': 'https://claude.com/api/mcp/auth_callback',
  'https://www.cursor.com': 'https://www.cursor.com/agents/mcp/oauth/callback' };
// - Claude Code: a loopback callback on a port that changes per session, http://localhost:<port>/callback
//   (code.claude.com/docs/en/mcp). Measured 20/11 with Claude Code 2.1.263 (test/remote-claude-code-login-live.mjs): it
//   registers by DCR with exactly that form. Anthropic asks servers to match localhost AND 127.0.0.1 with the port ignored
//   (claude.com/docs/connectors/building/authentication#callback-urls), as RFC 8252 §7.3 requires for loopback. Only plain
//   http, and a host that the URL parser makes one of these two (it also turns 127.1, 0x7f.1, loc%61lhost into them - the
//   same loopback, review 20/11 fund 9): not [::1] (no Claude client declares it), not https, not 127.0.0.2, not localhost.evil.com.
export const LOOPBACK_REDIRECT_HOSTS = ['localhost', '127.0.0.1'];

/// May a client register this redirect_uri? Pure, so test/remote-oauth-redirect.mjs measures every case without a gateway.
/// Never with user info (http://a@localhost) or a fragment (RFC 6749 §3.1.2). Loopback = scheme exactly `http:` + one of the
/// two hosts, any port. Everything else = scheme exactly `https:` (review fund 3: `blob:https://claude.ai/…` has claude.ai as
/// its origin and was accepted) + one of `origins`, and each of them only with its exact callback URL (EXACT_CALLBACKS; an
/// origin added in config.json extraRedirectOrigins, for tests, has none).
export function redirectAllowed(uri, origins = DEFAULT_REDIRECT_ORIGINS) {
  let u;
  const raw = String(uri);
  try { u = new URL(raw); } catch { return false; }
  if (u.username || u.password || u.hash || raw.includes('#')) return false;
  if (u.protocol === 'http:' && LOOPBACK_REDIRECT_HOSTS.includes(u.hostname)) return true;
  if (u.protocol !== 'https:' || !origins.includes(u.origin)) return false;
  const exact = EXACT_CALLBACKS[u.origin];
  return !exact || (u.href === exact && !raw.includes('?'));
}

/// Integration review 21/11 F1: which kind of client a registration is - from the callbacks it registered, never from the name it
/// gives itself (any client can call itself «ChatGPT»). A loopback callback = Claude Code: a program on this Mac, which reads
/// The owner's files with its own tools, outside the gateway - so it is a project chat (tools.js clientOf). Claude's exact callback
/// = Claude (claude.ai, claude.com). Cursor's callback (www.cursor.com, 25/11) = Cursor: an agent in Cursor's cloud, so like
/// ChatGPT and Claude it is not a project chat - only its name on the board is its own («Cursor (…)», not «ChatGPT (…)»).
/// Anything else = ChatGPT, as before. Several kinds in one registration: the strictest wins.
// 0.5.1 (26/11): 'cursor-local' = Cursor's callback AND a loopback one in one registration - MEASURED that day: Grok Bot (xAI's app on
// the owner's Mac) registered with https://www.cursor.com/agents/mcp/oauth/callback and http://localhost:8787/callback. It keeps the
// stricter rules a loopback callback gives (a program on this Mac: a project chat), but is no longer NAMED Claude Code.
export const CLIENT_KINDS = { 'claude-code': 'Claude Code', 'cursor-local': 'Cursor / Grok Bot', claude: 'Claude', cursor: 'Cursor', chatgpt: 'ChatGPT', other: 'Other client' };
export function clientKind(redirectUris) {
  const urls = (Array.isArray(redirectUris) ? redirectUris : []).map(u => { try { return new URL(String(u)); } catch { return null; } }).filter(Boolean);
  // 0.5.1 review (26/11): a client chooses its own callbacks, so the kind is the LEAST trusted one it registered. Any Cursor
  // callback makes it Cursor (before, [Cursor's, Claude's] read as Claude). ChatGPT and Claude only when EVERY callback is that
  // vendor's exact one (EXACT_CALLBACKS); an origin added in config.json (extraRedirectOrigins) is 'other', with no voice.
  // ⚠️ This is a DEFAULT, not proof of who holds the token: the approval page hands the code to whichever browser or script
  // opened /authorize (wait()), so a client that sets out to pose as ChatGPT can register ChatGPT's callback and, once the owner
  // approves it on the Mac, read as ChatGPT. The panel shows every new connection; the docs say so (review 26/11, finding 1).
  const exact = (u, origins) => u.protocol === 'https:' && origins.includes(u.origin) && u.href === EXACT_CALLBACKS[u.origin];
  const cursor = urls.some(u => u.protocol === 'https:' && u.origin === 'https://www.cursor.com');
  if (urls.some(u => u.protocol === 'http:' && LOOPBACK_REDIRECT_HOSTS.includes(u.hostname))) return cursor ? 'cursor-local' : 'claude-code';
  if (cursor) return 'cursor';
  if (!urls.length) return 'chatgpt';   // no callback at all: as before (none is registered so - registration refuses an empty list)
  if (urls.every(u => exact(u, ['https://claude.ai', 'https://claude.com']))) return 'claude';
  if (urls.every(u => exact(u, ['https://chatgpt.com']))) return 'chatgpt';
  if (urls.every(u => exact(u, ['https://chatgpt.com', 'https://claude.ai', 'https://claude.com']))) return 'claude';   // both vendors: Claude, as before
  return 'other';
}

/// A callback as the log shows it (delta review 21/11 D1): scheme, host, port and the FULL path - so the exact callback a real
/// client uses is measured - but no query values (they can carry anything) and no fragment or user info. The query NAMES are
/// percent-encoded again (mini-review 21/11 E3): searchParams decodes them, and a line break or a bidi mark in a name reached
/// the panel's Errors row (the class of review fund 5). The parser has already encoded host and path, so a URL's line is ASCII.
export function redirectForLog(uri) {
  let u;
  try { u = new URL(String(uri)); } catch { return `(not a URL: ${clip(String(uri), 60)})`; }
  const keys = [...u.searchParams.keys()];
  return `${u.protocol}//${u.host}${u.pathname}${keys.length ? `?${keys.map(k => `${encodeURIComponent(k)}=…`).join('&')}` : ''}`;
}

const KEYCHAIN_SERVICE = process.env.CMCP_REMOTE_KEYCHAIN_SERVICE || 'Computer MCP Remote';

export function keychainGet(account) {
  try {
    return execFileSync('/usr/bin/security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account, '-w'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim() || null;
  } catch { return null; }
}
export function keychainSet(account, secret) {
  // -U updates an existing item. The secret goes in as an argument for a moment;
  // `security` offers no stdin form for -w that works non-interactively.
  execFileSync('/usr/bin/security', ['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', account, '-w', secret],
    { stdio: 'ignore', timeout: 10_000 });
}
export function keychainDelete(account) {
  try { execFileSync('/usr/bin/security', ['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account], { stdio: 'ignore', timeout: 10_000 }); return true; }
  catch { return false; }
}

/// The key that seals the store files. From the Keychain; with
/// CMCP_REMOTE_KEYCHAIN=0 (tests) it lives in memory only, so nothing survives a restart.
function storeKey(warn) {
  if (process.env.CMCP_REMOTE_KEYCHAIN === '0') {
    // a test run may fix the key, so a gateway restart (crash test, #112) opens its own sealed files again - never outside a test run
    const k = process.env.CMCP_REMOTE_TEST === '1' ? String(process.env.CMCP_REMOTE_TEST_STORE_KEY || '') : '';
    return /^[0-9a-f]{64}$/.test(k) ? Buffer.from(k, 'hex') : randomBytes(32);
  }
  let hex = keychainGet('store-key');
  if (!hex) {
    hex = randomBytes(32).toString('hex');
    try { keychainSet('store-key', hex); } catch (e) {
      warn?.(`Keychain unavailable (${e.message}); credentials will not survive a restart`);
      return Buffer.from(hex, 'hex');
    }
  }
  return Buffer.from(hex, 'hex');
}

function seal(key, obj) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
}
function unseal(key, text) {
  const o = JSON.parse(text);
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(o.iv, 'base64'));
  d.setAuthTag(Buffer.from(o.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]).toString('utf8'));
}

const b64url = (n) => randomBytes(n).toString('base64url');
/// The client's own name, as the panel, the approval page and Touch ID's reason show it. It proves nothing (any client may
/// call itself «Claude»), so it must at least not bend the text around it. Review 20/11 fund 5 (measured): U+2028 broke the
/// panel's headline, bidi marks (U+202E, U+2066), C1 (U+0085) and zero-width characters stayed. Removed: control (Cc), format
/// (Cf: bidi, zero-width), line and paragraph separators (Zl, Zp), lone surrogates (Cs), < and >; spaces collapsed; at most
/// 40 characters, cut on whole characters (fund 1).
export const cleanName = (s) => clip(String(s || '').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').replace(/[\p{Cf}\p{Cs}<>]/gu, '').replace(/\s+/g, ' ').trim(), 40).trim() || 'Unnamed client';

export class RemoteOAuth {
  /// opts: { status, control, grantDays, redirectOrigins, mcpUrl: () => string }
  constructor(opts) {
    this.o = opts;
    this.key = storeKey((m) => opts.status?.error('storage', m));
    this.pepper = createHmac('sha256', this.key).update('token-pepper').digest();
    this.clients = this.load(PATHS.clients, {});
    this.tok = this.load(PATHS.tokens, { access: {}, refresh: {}, grants: {} });
    this.known = this.load(PATHS.knownClients, {});   // C11: clientId -> { client: public registration, approvedAt }
    if (!this.known || typeof this.known !== 'object' || Array.isArray(this.known)) this.known = {};   // a sealed «null» or text is no memory
    this.pending = new Map();   // requestId -> request
    this.codes = new Map();     // code hash -> entry
    this.repeats = new Map();   // 0.5.5: hash of a used refresh token -> the answer it got, for REFRESH_REPEAT_MS (memory only)
    this.onChange = () => {};
    this.refusedAt = new Map();   // id -> when a refused restore was last written to the log
    this.forgetRevoked();
    this.rememberGranted();
  }

  load(path, fallback) {
    let text;
    try { text = readFileSync(path, 'utf8'); } catch { return fallback; }
    try { return unseal(this.key, text); } catch {
      this.o.status?.error('storage', `${path} could not be opened with this Mac's key - starting empty`);
      return fallback;
    }
  }
  saveClients() { this.saveLogins(PATHS.clients, this.clients); }
  saveTokens() { this.saveLogins(PATHS.tokens, this.tok); }
  /// The two login files. No login is written once an Emergency STOP has begun (23/12). The STOP is written to control.json before its
  /// files are deleted (Panel.swift emergencyStop, cli.js stop), and the gateway reads it up to 400 ms later: a refresh in between
  /// wrote every login in memory back to disk, and they worked again when the owner switched Remote on. So the STOP is asked for
  /// before the write and again after it: a write that both looks let through was done before the STOP, which then deletes it.
  saveLogins(path, logins) {
    const look = () => {
      if (!this.stopped && !this.o.control?.stopPending?.()) return;
      this.stop();
      throw new Error('Emergency STOP: every login is deleted and none is saved');
    };
    look();
    writeAtomic(path, seal(this.key, logins));
    look();
    this.onChange();
  }
  /// Another file sealed with the same key (8/11: MCP Events subscriptions, which hold ChatGPT's signing secrets).
  sealedStore(path, fallback) { return { load: () => this.load(path, fallback), save: (obj) => writeAtomic(path, seal(this.key, obj)) }; }
  h(token) { return createHmac('sha256', this.pepper).update(token).digest('hex'); }

  // ---------- clients (dynamic registration) ----------

  get clientsStore() {
    return {
      // an id is only ever a client's OWN key (review C11: «__proto__» and «constructor» answered an empty client before)
      getClient: (id) => { if (this.o.control?.revokedClients?.has?.(String(id))) return this.refuseRevoked(String(id));
        const c = Object.prototype.hasOwnProperty.call(this.clients, String(id)) ? this.clients[id] : this.restoreKnown(String(id)); return c ? stripMeta(c) : undefined; },
      registerClient: (client) => this.registerClient(client),
    };
  }

  // ---------- C11 (24/11-2026): a client the owner approved can ask again with the id it already has ----------
  // Measured 24/11: after an Emergency STOP ChatGPT's «Reconnect» answered invalid_client, because the registration was deleted
  // with the credentials and ChatGPT registers only when its plugin is created - the plugin was dead for good. The same after
  // a revocation, and after a grant ran out and the day rule (prune) took the registration. The STOP itself is unchanged: the
  // panel, `cli.js stop` and wipeAll() still delete clients.json and tokens.json. What is kept, in a file of its own, is what
  // an APPROVED client said about itself when it registered (name, callbacks, the id it was given) - never a secret, a token,
  // a permission, a code or a waiting request. When such an id asks again its registration is restored without a secret, and
  // it has to be approved on the Mac again (code + Touch ID) before it gets anything.
  // Review 24/11 (independent): what is kept is an ALLOW-list (publicPart: no contact addresses, keys or statements); a client is
  // remembered when its code is exchanged, not at the yes; a restored client is a PUBLIC client (auth method «none»: PKCE and
  // token rotation authenticate it, its old secret is gone); and a client revoked on the Mac is forgotten and never restored
  // (control.revokedClients only grows, so its tokens would be refused for ever).
  saveKnown() { writeAtomic(PATHS.knownClients, seal(this.key, this.known)); }
  /// A client on the panel's revoked list is no client: not registered, not remembered, and without a grant - also when the
  /// revocation came while the gateway was not running (re-read 25/11: both were left then, and the owner's next yes gave a token
  /// that was refused for ever).
  forgetRevoked() {
    const rev = this.o.control?.revokedClients;
    if (!rev || typeof rev.has !== 'function') return;
    let c = false, k = false;
    for (const [gid, g] of Object.entries(this.tok?.grants || {})) if (g && rev.has(g.clientId)) this.revokeGrant(gid, 'revoked on the Mac');
    for (const id of Object.keys(this.clients)) if (rev.has(id)) { delete this.clients[id]; c = true; }
    for (const id of Object.keys(this.known)) if (rev.has(id)) { delete this.known[id]; k = true; }
    if (c) this.saveClients();
    if (k) this.saveKnown();
  }
  /// A revoked id that asks: nothing of it is left afterwards, and the owner can read why the plugin got invalid_client.
  refuseRevoked(id) {
    const own = (o) => (Object.prototype.hasOwnProperty.call(o, id) ? o[id] : null);
    const name = own(this.clients)?.client_name || own(this.known)?.client?.client_name;
    this.forgetRevoked();
    this.refusedLine(id, name, 'a client revoked on the Mac asked again and was refused: it must register as a new client');
    return undefined;
  }
  /// One line per id in ten minutes: a client that asks again every few seconds must not fill the activity log.
  refusedLine(id, name, detail) {
    if (Date.now() - (this.refusedAt.get(id) || 0) <= 10 * 60_000) return;
    if (this.refusedAt.size >= 100) this.refusedAt.clear();
    this.refusedAt.set(id, Date.now());
    this.o.status?.activity({ client: cleanName(name), tool: 'register', outcome: 'refused', detail });
  }
  /// Expired entries go; beyond MAX_KNOWN the ones approved longest ago go. True when something changed.
  tidyKnown(now = Date.now()) {
    let changed = false;
    for (const [id, k] of Object.entries(this.known)) {
      const age = now - Number(k?.approvedAt);
      if (id === '__proto__' || !k || typeof k !== 'object' || !k.client || typeof k.client !== 'object' || !(age <= KNOWN_DAYS * 24 * 3600_000) || !(age >= -5 * 60_000)) { delete this.known[id]; changed = true; continue; }
      const cut = publicPart(k.client);
      if (JSON.stringify(cut) !== JSON.stringify(k.client)) { k.client = cut; changed = true; }   // written before the allow-list: cut now
    }
    const over = Object.entries(this.known).sort((a, b) => b[1].approvedAt - a[1].approvedAt).slice(MAX_KNOWN);
    for (const [id] of over) { delete this.known[id]; changed = true; }
    return changed;
  }
  /// The owner said yes to this client (approve), or it holds a grant from before this version (rememberGranted).
  remember(clientId, at = Date.now(), save = true) {
    const c = Object.prototype.hasOwnProperty.call(this.clients, clientId) ? this.clients[clientId] : null;
    if (!c || clientId === '__proto__' || this.o.control?.revokedClients?.has?.(clientId)) return false;
    this.known[clientId] = { client: publicPart(c), approvedAt: at };
    this.tidyKnown();
    if (save) this.saveKnown();
    return true;
  }
  rememberGranted() {
    let changed = this.tidyKnown();
    for (const g of Object.values(this.tok.grants)) {
      if (g && this.clients[g.clientId] && !this.known[g.clientId]) changed = this.remember(g.clientId, Number(g.createdAt) || Date.now(), false) || changed;
    }
    if (changed) this.saveKnown();
  }
  /// An id nobody is registered under: if the owner approved it within KNOWN_DAYS, its registration comes back - under the
  /// rules a new registration meets today (allowed callbacks, the limit on clients), with no secret, no grant and no token.
  restoreKnown(id) {
    const k = id !== '__proto__' && Object.prototype.hasOwnProperty.call(this.known, id) ? this.known[id] : null;
    if (!k) return undefined;
    if (this.tidyKnown()) this.saveKnown();
    if (!Object.prototype.hasOwnProperty.call(this.known, id)) return undefined;
    const no = (why) => { this.refusedLine(id, k.client.client_name, `a client approved before asked again and was not restored: ${why}`); return undefined; };
    if (this.o.control?.revokedClients?.has?.(id)) { delete this.known[id]; this.saveKnown(); return no('it was revoked on the Mac (it must register as a new client)'); }
    const origins = this.o.redirectOrigins || DEFAULT_REDIRECT_ORIGINS;
    const uris = Array.isArray(k.client.redirect_uris) ? k.client.redirect_uris : [];
    if (!uris.length || uris.some(u => !redirectAllowed(u, origins))) return no('its callback is not allowed by today\'s rule');
    this.prune();
    if (Object.keys(this.clients).length >= MAX_CLIENTS && !this.dropStale()) return no(`the limit of ${MAX_CLIENTS} clients is reached`);
    this.clients[id] = { ...publicPart(k.client), client_id: id, _registeredAt: Date.now(), _restoredAt: Date.now() };
    this.saveClients();
    try { this.onRestore?.(id); } catch { /* the gateway's own cleanup (stale event subscriptions) must never stop a restore */ }
    this.o.status?.activity({ client: cleanName(k.client.client_name), tool: 'register', outcome: 'ok',
      detail: `a client approved ${new Date(k.approvedAt).toISOString().slice(0, 10)} asked again: its registration is restored as a public client (no secret, no permission) - it must be approved on the Mac again` });
    return this.clients[id];
  }

  registerClient(client) {
    const origins = this.o.redirectOrigins || DEFAULT_REDIRECT_ORIGINS;
    const uris = Array.isArray(client.redirect_uris) ? client.redirect_uris : [];
    const bad = uris.filter(u => !redirectAllowed(u, origins));
    if (!uris.length || bad.length) {
      // the refused callback with its full path (query values left out, delta review D1): a client whose real path differs
      // from the one assumed here shows exactly that path in the panel's Errors - one line to correct
      this.o.status?.error('auth', `client registration refused: redirect ${bad.length ? redirectForLog(bad[0]) : '(none)'} is not an allowed callback (ChatGPT, Claude, Cursor, or Claude Code's http://localhost / http://127.0.0.1)`);
      throw new InvalidClientMetadataError(`redirect_uris must be ${Object.values(EXACT_CALLBACKS).join(', ')}, or http://localhost or http://127.0.0.1 on any port`);
    }
    this.prune();
    if (Object.keys(this.clients).length >= MAX_CLIENTS && !this.dropStale()) throw new InvalidClientMetadataError('too many registered clients - approve or revoke on the Mac first');
    const id = 'c_' + b64url(18);
    const full = { ...client, client_name: cleanName(client.client_name), client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000) };
    this.clients[id] = { ...full, _registeredAt: Date.now() };
    this.saveClients();
    // delta review D1: the accepted callback's full path is measured at every registration (activity.jsonl + the panel's list)
    this.o.status?.activity({ client: full.client_name, tool: 'register', outcome: 'ok', detail: `registered with callback ${uris.map(redirectForLog).join(', ')}` });
    return full;
  }

  /// Clients that registered but never got a grant are dropped after a day.
  prune() {
    const live = new Set(Object.values(this.tok.grants).map(g => g.clientId));
    let changed = false;
    for (const [id, c] of Object.entries(this.clients)) {
      if (!live.has(id) && Date.now() - (c._registeredAt || 0) > 24 * 3600_000) { delete this.clients[id]; changed = true; }
    }
    if (changed) this.saveClients();
  }

  /// Security fix 21/11 (oauth-cap): registering needs no login, so 30 made-up registrations kept every new client out for a
  /// day (prune). At the limit, the OLDEST registration that never got anything - no grant (so no token), no code, no request
  /// waiting on the Mac - and is older than PENDING_TTL_MS makes room. A client with any of those is never removed. The caller
  /// saves the store with the new client. Returns false when none may go (all held or all younger): the new one is refused.
  dropStale() {
    const now = Date.now();
    const held = new Set([...Object.values(this.tok.grants), ...this.codes.values(), ...this.pending.values()].map(x => x.clientId));
    const [id, c] = Object.entries(this.clients).filter(([cid, cl]) => !held.has(cid) && now - (cl._registeredAt || 0) > PENDING_TTL_MS)
      .sort((a, b) => (a[1]._registeredAt || 0) - (b[1]._registeredAt || 0))[0] || [];
    if (!id) return false;
    delete this.clients[id];
    this.o.status?.activity({ client: c.client_name, tool: 'register', outcome: 'removed',
      detail: `removed to make room (limit ${MAX_CLIENTS} clients): registered ${Math.round((now - (c._registeredAt || 0)) / 60_000)} min ago, never approved` });
    return true;
  }

  // ---------- authorization: a page that waits for the Mac ----------

  async authorize(client, params, res) {
    // Mini-review 21/11 E1: the rule is checked again here, not only at /register. The SDK compares the request with the
    // client's STORED list (SDK authorize.js:89-96), so a registration stored under an older rule (any chatgpt.com or
    // chat.openai.com path before e915f3c) would still get its code sent to that path. Refused before anything goes there:
    // a direct 400 and no redirect (RFC 6749 §4.1.2.1) - an error thrown here would be redirected to it by the SDK. Refreshing
    // a token never comes here, so a connected client keeps its access. Refused or accepted, the full path is logged (query
    // values left out, as at /register): the next new login of the ChatGPT connected 19/11 measures its real callback.
    const callback = redirectForLog(params.redirectUri);
    if (!redirectAllowed(params.redirectUri, this.o.redirectOrigins || DEFAULT_REDIRECT_ORIGINS)) {
      this.o.status?.error('auth', `authorization refused: redirect ${callback} is not an allowed callback (registered under an older rule - the client must register again)`);
      res.set('Cache-Control', 'no-store');
      res.status(400).json(new InvalidRequestError('redirect_uri is not an allowed callback - remove the connection in the client and add it again').toResponseObject());
      return;
    }
    const now = Date.now();
    for (const [id, p] of this.pending) if (p.expiresAt < now) this.pending.delete(id);
    // RFC 9207: every authorization response names its issuer. ChatGPT requires it once
    // the metadata says authorization_response_iss_parameter_supported (gateway.js).
    const redirectWith = (q) => { const u = new URL(params.redirectUri); for (const [k, v] of Object.entries({ ...q, iss: this.issuer })) if (v != null) u.searchParams.set(k, v); return u.href; };
    if (!this.o.control.remoteEnabled) {
      res.redirect(302, redirectWith({ error: 'access_denied', error_description: 'Remote access is switched off on the Mac', state: params.state }));
      return;
    }
    if (this.pending.size >= MAX_PENDING) {
      const oldest = [...this.pending.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
      this.pending.delete(oldest.requestId);
    }
    const requestId = 'r_' + b64url(12);
    const pageKey = b64url(18);
    const code6 = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const req = {
      requestId, pageKey, clientId: client.client_id, clientName: cleanName(client.client_name),
      redirectUri: params.redirectUri, redirectHost: new URL(params.redirectUri).host,
      state: params.state, codeChallenge: params.codeChallenge, resource: params.resource?.href || null,
      scopesRequested: (params.scopes || SCOPES).filter(s => SCOPES.includes(s)),
      code: `${code6.slice(0, 3)} ${code6.slice(3)}`, createdAt: now, expiresAt: now + PENDING_TTL_MS,
      decision: null, location: null, redirectWith,
    };
    this.pending.set(requestId, req);
    this.o.status?.activity({ client: req.clientName, tool: 'connect', outcome: 'pending', detail: `code ${req.code} from ${callback}` });
    this.onChange();
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'");
    res.set('Cache-Control', 'no-store');
    res.type('html').send(waitPage(req));
  }

  /// The page asks here; only the browser that opened /authorize knows the page key.
  wait(requestId, pageKey) {
    const r = this.pending.get(String(requestId));
    if (!r || r.pageKey !== pageKey) return { state: 'unknown' };
    if (r.expiresAt < Date.now() && !r.location) { this.pending.delete(r.requestId); return { state: 'expired' }; }
    if (!r.location) return { state: 'pending' };
    this.pending.delete(r.requestId);
    return { state: r.decision, location: r.location };
  }

  approve(requestId, scopes) {
    const r = this.pending.get(requestId);
    if (!r || r.location) return false;
    if (r.expiresAt < Date.now()) { this.pending.delete(requestId); return false; }
    const code = b64url(32);
    this.codes.set(this.h(code), { clientId: r.clientId, challenge: r.codeChallenge, redirectUri: r.redirectUri,
      scopes, resource: r.resource, expiresAt: Date.now() + CODE_TTL_MS });
    r.decision = 'approved';
    r.location = r.redirectWith({ code, state: r.state });
    r.expiresAt = Date.now() + CODE_TTL_MS;
    this.o.status?.activity({ client: r.clientName, tool: 'connect', outcome: 'ok', detail: `approved on the Mac: ${scopes.join(' + ')}` });
    this.onChange();
    return true;
  }

  deny(requestId) {
    const r = this.pending.get(requestId);
    if (!r || r.location) return false;
    r.decision = 'denied';
    r.location = r.redirectWith({ error: 'access_denied', error_description: 'Denied on the Mac', state: r.state });
    this.o.status?.activity({ client: r.clientName, tool: 'connect', outcome: 'refused', detail: 'denied on the Mac' });
    this.onChange();
    return true;
  }

  pendingList() {
    const now = Date.now();
    return [...this.pending.values()].filter(r => !r.location && r.expiresAt > now)
      .map(({ requestId, clientId, clientName, redirectHost, scopesRequested, code, createdAt, expiresAt }) =>
        ({ requestId, clientId, clientName, redirectHost, scopesRequested, code, createdAt, expiresAt }));
  }

  // ---------- tokens ----------

  async challengeForAuthorizationCode(client, code) {
    const e = this.codes.get(this.h(code));
    if (!e || e.clientId !== client.client_id || e.expiresAt < Date.now()) throw new InvalidGrantError('Invalid or expired authorization code');
    return e.challenge;
  }

  async exchangeAuthorizationCode(client, code, _verifier, redirectUri, resource) {
    const k = this.h(code);
    const e = this.codes.get(k);
    this.codes.delete(k);                       // single use, whatever happens next
    if (!e || e.clientId !== client.client_id || e.expiresAt < Date.now()) throw new InvalidGrantError('Invalid or expired authorization code');
    // A redirect_uri the client names must be the one the request used; one left out is accepted. That is the rule (OAuth 2.1,
    // draft-ietf-oauth-v2-1 §10.2, removed the parameter here: PKCE binds the code, and S256 is required for every client by the
    // SDK, authorize.js:49-50 and token.js:14, :66-69). The log line below only records whether it came.
    if (redirectUri && redirectUri !== e.redirectUri) throw new InvalidGrantError('redirect_uri does not match');
    this.checkResource(resource?.href || e.resource);
    this.o.status?.activity({ client: this.clients[client.client_id]?.client_name || 'client', tool: 'token', outcome: 'ok',
      detail: `code exchanged · redirect_uri ${redirectUri ? 'sent (the same as the request)' : 'NOT sent'}` });
    this.endTerminal(client.client_id, 'approved again after its connection had ended');   // R2 F1: never the old Terminal time
    const grantId = 'g_' + b64url(12);
    this.tok.grants[grantId] = { clientId: client.client_id, scopes: e.scopes, createdAt: Date.now(),
      expiresAt: Date.now() + this.o.grantDays * 24 * 3600_000, lastSeenAt: Date.now() };
    this.remember(client.client_id);            // C11: a client that was approved AND took its code can ask again with its id
    return this.issue(grantId);
  }

  checkResource(href) {
    if (!href) return;
    // The MCP URL itself, or its origin: both name this one server (ChatGPT's docs show the origin).
    const norm = (s) => String(s).replace(/\/$/, '');
    const ok = [this.o.mcpUrl(), new URL(this.o.mcpUrl()).origin].map(norm);
    if (!ok.includes(norm(href))) throw new InvalidTargetError(`This server only issues tokens for ${this.o.mcpUrl()}`);
  }

  issue(grantId) {
    const g = this.tok.grants[grantId];
    const now = Math.floor(Date.now() / 1000);
    const access = 'cmcpa_' + b64url(32), refresh = 'cmcpr_' + b64url(32);
    const end = this.grantEnd(g);                // #1289 P2: a kept connection's end follows its last use
    const accessExp = Math.min(now + ACCESS_TTL_S, Math.floor(end / 1000));
    const ak = this.h(access), rk = this.h(refresh);
    this.tok.access[ak] = { grantId, exp: accessExp };
    this.tok.refresh[rk] = { grantId, exp: Math.min(now + REFRESH_TTL_S, Math.floor(end / 1000)), used: false };
    this.sweep();
    // review O2 (2/12): a pair that could not be saved never reached anyone - it goes again, so a full disk does not gather one per retry
    try { this.saveTokens(); } catch (err) { delete this.tok.access[ak]; delete this.tok.refresh[rk]; throw err; }
    return { access_token: access, token_type: 'bearer', expires_in: accessExp - now, refresh_token: refresh, scope: g.scopes.join(' ') };
  }

  async exchangeRefreshToken(client, refreshToken, scopes, resource) {
    const k = this.h(refreshToken);
    const e = this.tok.refresh[k];
    const g = e && this.tok.grants[e.grantId];
    if (!e || !g || g.clientId !== client.client_id) {
      // the client gets one and the same answer either way (it learns nothing); only the Mac's log says which
      this.refreshLine(client, !e || !g ? '-' : `${e.grantId} (another client's)`, 'refused', !e || !g ? 'refused: not the refresh token of a connection' : 'refused: the refresh token of another client\'s connection');
      throw new InvalidGrantError('Invalid refresh token');
    }
    if (e.used) {
      const now = Date.now(), r = this.repeatOf(k, g, scopes, resource, now);
      const after = e.usedAt ? `${secs(now - e.usedAt)} after its first use` : 'first used before 0.5.5 (when is not known)';
      if (r.answer) {
        this.refreshLine(client, e.grantId, 'ok', `repeated within the window (repeat ${r.n}, ${after}; window ${secs(REFRESH_REPEAT_MS)}): the same answer again, nothing new issued`);
        return r.answer;
      }
      // A refresh token used again, and not as a repeat of its own answer: a copy exists somewhere. End the grant (as before 0.5.5).
      const why = r.why || (e.usedAt && now - e.usedAt > REFRESH_REPEAT_MS ? `after the window of ${secs(REFRESH_REPEAT_MS)}`
        : 'no answer is kept for it: the gateway restarted since, or more answers were kept than fit');
      // review O1 (2/12): the line is written even when the revocation's save fails (a full disk) - it is what the owner reads
      try { this.revokeGrant(e.grantId, 'refresh token reused'); }
      finally { this.refreshLine(client, e.grantId, 'revoked', `reused ${after} (${why}): the connection was revoked`); }
      throw new InvalidGrantError('Refresh token already used - the connection was revoked; approve it again on the Mac');
    }
    const refuse = (why, err) => { this.refreshLine(client, e.grantId, 'refused', `refused: ${why}`); throw err; };
    if (e.exp * 1000 < Date.now() || this.grantEnd(g) < Date.now()) refuse('the connection has expired', new InvalidGrantError('The connection has expired - approve it again on the Mac'));
    if (scopes?.length && scopes.some(s => !g.scopes.includes(s))) refuse('it asks for a scope the connection does not have', new InvalidGrantError('Cannot widen scopes on refresh'));
    try { this.checkResource(resource?.href); } catch (err) { refuse('it names another resource', err); }
    e.used = true;
    e.usedAt = Date.now();                       // 0.5.5: when (no token) - so a later reuse can say how long after
    let answer;
    try { answer = this.issue(e.grantId); } catch (err) {
      // R21 🟡 1: the new pair could not be saved (a full disk), so nothing reached the client and nothing was used. The token stays
      // as it stands on disk (unused), so the client's retry is a first use - never a reuse that revokes.
      e.used = false; delete e.usedAt;
      this.refreshLine(client, e.grantId, 'error', `failed: the new tokens could not be saved (${clip(err.message, 120)}) - nothing was handed out${this.stopped ? '' : ', and the refresh token stays unused (a retry is a first use)'}`);
      throw err;
    }
    this.keepRepeat(k, e.grantId, e.usedAt, answer);
    this.refreshLine(client, e.grantId, 'ok', 'renewed');
    return answer;
  }

  /// 0.5.5: the answer a refresh token just got, kept for REFRESH_REPEAT_MS in this process's memory - never on disk, it holds the
  /// new tokens in clear. A timer removes it when its window ends, and every read checks the time too (dropRepeats). At most
  /// MAX_REPEATS: when full, the oldest goes. After a restart none is kept, so a repeat then is a reuse (the safe side).
  keepRepeat(k, grantId, at, answer) {
    this.dropRepeats(at);
    while (this.repeats.size >= MAX_REPEATS) this.repeats.delete(this.repeats.keys().next().value);
    const kept = { grantId, at, n: 0, answer: { ...answer }, refreshKey: this.h(answer.refresh_token), accessExp: this.tok.access[this.h(answer.access_token)]?.exp ?? 0 };
    this.repeats.set(k, kept);
    setTimeout(() => { if (this.repeats.get(k) === kept) this.repeats.delete(k); }, REFRESH_REPEAT_MS).unref?.();
  }
  /// Kept answers past their window, or whose grant is gone (revoked, STOP, ended and swept), go - and their tokens in clear with them.
  dropRepeats(now = Date.now()) {
    for (const [k, r] of this.repeats) if (now - r.at > REFRESH_REPEAT_MS || !this.tok.grants[r.grantId]) this.repeats.delete(k);
  }
  /// May this request for a used refresh token have its kept answer again? Its client was checked by the caller (an unknown token
  /// or another client's never gets here). Not when no answer is kept (past the window, a restart, the memory full), the connection
  /// has ended or its client was revoked on the Mac, the answer's new refresh token is already used (the answer reached the client;
  /// the chain moved on) or gone, or the request asks for more than the connection has (a scope, another resource). The answer is
  /// the same tokens; only expires_in is what is left of the access token's hour now.
  repeatOf(k, g, scopes, resource, now = Date.now()) {
    this.dropRepeats(now);
    const r = this.repeats.get(k);
    if (!r) return {};
    if (this.grantEnd(g) < now) return { why: 'the connection has ended' };
    if (this.o.control?.revokedClients?.has?.(g.clientId)) return { why: 'its client was revoked on the Mac' };
    if (this.tok.refresh[r.refreshKey]?.used !== false) return { why: 'the new refresh token of its answer is already used or gone' };
    if (scopes?.length && scopes.some(s => !g.scopes.includes(s))) return { why: 'it asks for a scope the connection does not have' };
    try { this.checkResource(resource?.href); } catch { return { why: 'it names another resource' }; }
    r.n++;
    return { answer: { ...r.answer, expires_in: Math.max(0, r.accessExp - Math.floor(now / 1000)) }, n: r.n };
  }
  /// 0.5.5: every refresh is one line in the activity log (tool «token», as the code exchange): when (the line's own time), which
  /// client (its name; its kind and the first 8 characters of its id, as the Mac's other lines name it), which grant, and the
  /// outcome. NEVER a token - not whole, not cut, not hashed. It is what can show why a connection was revoked.
  refreshLine(client, grant, outcome, what) {
    const id = String(client?.client_id ?? '');
    this.o.status?.activity({ client: this.clients[id]?.client_name || cleanName(client?.client_name), tool: 'token', outcome,
      detail: `refresh ${what} · grant ${grant} · ${this.clientLabel(id)}` });
  }

  async verifyAccessToken(token) {
    const e = this.tok.access[this.h(token)];
    const g = e && this.tok.grants[e.grantId];
    if (!e || !g) throw new InvalidTokenError('Invalid or revoked token');
    if (e.exp * 1000 < Date.now()) throw new InvalidTokenError('Token has expired');
    // R9 U5: the grant's own end too - a release close to the normal end leaves no token that outlives it
    if (this.grantEnd(g) < Date.now()) throw new InvalidTokenError('The connection has expired - approve it again on the Mac');
    if (this.o.control.revokedClients.has(g.clientId)) throw new InvalidTokenError('Client was revoked on the Mac');
    g.lastSeenAt = Date.now();
    if (g.keep) this.keepRegistration(g.clientId);   // #1289 P2: a kept platform's registration does not run out while it is used
    return { token, clientId: g.clientId, scopes: [...g.scopes], expiresAt: e.exp, resource: new URL(this.o.mcpUrl()),
             extra: { grantId: e.grantId, clientName: this.clients[g.clientId]?.client_name || 'client', clientKind: clientKind(this.clients[g.clientId]?.redirect_uris) } };
  }

  async revokeToken(client, { token }) {
    const k = this.h(token);
    for (const kind of ['access', 'refresh']) {
      const e = this.tok[kind][k];
      if (e && this.tok.grants[e.grantId]?.clientId === client.client_id) { delete this.tok[kind][k]; this.saveTokens(); }
    }
  }

  revokeGrant(grantId, why) {
    const g = this.tok.grants[grantId];
    delete this.tok.grants[grantId];
    for (const kind of ['access', 'refresh']) for (const [k, e] of Object.entries(this.tok[kind])) if (e.grantId === grantId) delete this.tok[kind][k];
    this.dropRepeats();                          // 0.5.5: no kept answer outlives its grant
    // review O1 (2/12): the error line (the monitor's HIGH alert for «reused») comes before the save, so a full disk cannot hide it
    if (g) this.o.status?.error('auth', `connection ${this.clients[g.clientId]?.client_name || g.clientId} revoked: ${why}`);
    if (g) this.endTerminal(g.clientId, why);
    this.saveTokens();
  }

  revokeClient(clientId) {
    for (const [gid, g] of Object.entries(this.tok.grants)) if (g.clientId === clientId) this.revokeGrant(gid, 'revoked on the Mac');
    delete this.clients[clientId];
    this.saveClients();
    if (Object.prototype.hasOwnProperty.call(this.known, clientId)) { delete this.known[clientId]; this.saveKnown(); }   // revoked = forgotten (C11, review B-F1)
  }

  sweep() {
    const now = Date.now(), ended = new Set();
    for (const [gid, g] of Object.entries(this.tok.grants)) if (this.grantEnd(g) < now) { delete this.tok.grants[gid]; ended.add(g.clientId); }
    for (const kind of ['access', 'refresh']) for (const [k, e] of Object.entries(this.tok[kind])) {
      if (e.exp * 1000 < now || !this.tok.grants[e.grantId]) delete this.tok[kind][k];
    }
    this.dropRepeats(now);
    for (const id of ended) this.endTerminal(id, 'its connection ran out', now);
    return ended.size;   // R8 KAN 3: the gateway's minute round saves tokens.json only when a connection ended
  }

  /// R2 F1 (8/12): Terminal access is the owner's yes to ONE connection of a platform. When that platform has no live grant left - revoked
  /// (a reused refresh token, its id on the revoked list), run out and swept, wiped by a STOP - its Terminal end goes too (state.js
  /// Control.endTerminalFor keeps the signed end, so the panel's same end written again switches nothing on). Asked again before every
  /// new grant, as a grant that ran out stays here until the next sweep: a platform approved again never starts on the old Terminal time.
  endTerminal(clientId, why, now = Date.now()) {
    if (Object.values(this.tok.grants).some(g => g.clientId === clientId && this.grantEnd(g) >= now)) return;
    if (!this.o.control?.endTerminalFor?.(clientId)) return;
    this.o.status?.activity({ client: this.clients[clientId]?.client_name || 'client', tool: 'terminal', outcome: 'ok',
      detail: `terminal access ended for ${this.clientLabel(clientId)}: ${why}` });
  }

  /// Emergency STOP: every credential, in memory and on disk. The registration memory of approved clients (C11, this.known and
  /// its file) is no credential and stays: it lets a client ask again, never in.
  wipeAll() {
    this.clients = {}; this.tok = { access: {}, refresh: {}, grants: {} };
    this.pending.clear(); this.codes.clear(); this.repeats.clear();
    removeFile(PATHS.clients); removeFile(PATHS.tokens);
  }
  /// What the gateway does at an Emergency STOP: the same, and nothing is written from here on - not by a request already under way.
  stop() { this.stopped = true; this.wipeAll(); }

  /// #1289 P2: when a grant ends. Normal: grantDays after the approval, refresh or not (as before). Kept («until I remove it»,
  /// chosen per platform in the panel with Touch ID): grantDays after its last use - a connection in use does not run out, one
  /// not used for grantDays does. Revoke and STOP end both at once.
  grantEnd(g) {
    if (!g) return 0;
    return g.keep ? Math.max(g.lastSeenAt || 0, g.keptAt || 0, g.createdAt || 0) + this.o.grantDays * 24 * 3600_000 : g.expiresAt;
  }

  /// #1289 P2: keep (or stop keeping) every grant of one platform. Stopping is at once: a grant past its normal end goes now,
  /// and with it its tokens. Returns whether the platform had a grant.
  keepClient(clientId, keep) {
    const id = String(clientId); let n = 0, changed = false;
    for (const g of Object.values(this.tok.grants)) {
      if (g.clientId !== id) continue;
      if (keep) { if (!g.keep) { g.keep = true; g.keptAt = Date.now(); changed = true; } } else if (g.keep) { delete g.keep; delete g.keptAt; changed = true; }
      n++;
    }
    if (!n) return false;
    if (keep) this.keepRegistration(id); else this.sweep();
    this.saveTokens();
    return changed;                              // R9 mini-round: the log says it only when a connection actually changed
  }

  /// #1289 P2: a kept platform's client secret (when it has one) follows its use too - the SDK refuses a token request once
  /// client_secret_expires_at has passed (clientAuth.js). At most one write a day; 0 means it never ends (RFC 7591).
  keepRegistration(clientId, now = Date.now()) {
    const c = this.clients[clientId];
    if (!c?.client_secret || !c.client_secret_expires_at) return;
    const want = Math.floor(now / 1000) + this.o.grantDays * 24 * 3600;
    if (want - c.client_secret_expires_at < 24 * 3600) return;
    c.client_secret_expires_at = want;
    this.saveClients();
  }

  /// #1289: how the Mac's own lines name a platform - its kind from the registration, and the first 8 characters of its id.
  clientLabel(clientId) {
    const c = this.clients[String(clientId)];
    return `${CLIENT_KINDS[clientKind(c?.redirect_uris)] || 'client'} (${String(clientId).slice(0, 8)})`;
  }

  connectedClients(sessionCounts = new Map()) {
    const by = new Map();
    for (const g of Object.values(this.tok.grants)) {
      const cur = by.get(g.clientId);
      const scopes = [...new Set([...(cur?.scopes || []), ...g.scopes])];
      // #1289: kind and label come from the registration's callback addresses (clientKind), never from the name the client chose
      const kind = clientKind(this.clients[g.clientId]?.redirect_uris);
      by.set(g.clientId, { clientId: g.clientId, name: this.clients[g.clientId]?.client_name || 'client', kind, label: CLIENT_KINDS[kind] || 'client', scopes,
        approvedAt: Math.min(cur?.approvedAt ?? Infinity, g.createdAt), lastSeenAt: Math.max(cur?.lastSeenAt || 0, g.lastSeenAt || 0),
        expiresAt: Math.max(cur?.expiresAt || 0, this.grantEnd(g)), keep: !!(cur?.keep || g.keep), sessions: sessionCounts.get(g.clientId) || 0 });
    }
    return [...by.values()];
  }
}

function stripMeta(c) { const { _registeredAt, _restoredAt, ...rest } = c; return rest; }
/// What is remembered about an approved client: an allow-list (review 24/11 B-F4) - its name, its callbacks, the grant and
/// response types it asked for, and the id it was given. Never its secret, contact addresses, keys or statements, never our own
/// marks. It comes back as a PUBLIC client (B-F3): «none» says so, and PKCE (S256, required for every client) with token rotation
/// is what authenticates it.
const KNOWN_FIELDS = ['client_id', 'client_id_issued_at', 'client_name', 'redirect_uris', 'grant_types', 'response_types'];
function publicPart(c) { const o = {}; for (const f of KNOWN_FIELDS) if (c?.[f] !== undefined) o[f] = c[f]; o.token_endpoint_auth_method = 'none'; return o; }

function esc(s) { return String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }

function waitPage(r) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Approve on your Mac - Computer MCP</title>
<style>
:root{color-scheme:light dark;--bg:#f5f5f7;--card:#fff;--fg:#1d1d1f;--mut:#6e6e73;--acc:#0a7d32}
@media (prefers-color-scheme:dark){:root{--bg:#1c1c1e;--card:#2c2c2e;--fg:#f5f5f7;--mut:#a1a1a6;--acc:#30d158}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
.c{background:var(--card);border-radius:16px;padding:28px;max-width:420px;width:100%;box-shadow:0 8px 30px #0002}
h1{font-size:20px;margin:0 0 8px}p{margin:8px 0;color:var(--mut)}
.code{font:600 40px/1.1 ui-monospace,"SF Mono",Menlo,monospace;letter-spacing:.08em;margin:18px 0;color:var(--fg)}
#s{font-weight:600;color:var(--acc)}
</style></head><body><main class="c">
<h1>Approve this connection on your Mac</h1>
<p><b>${esc(r.clientName)}</b> wants to use Computer MCP on your Mac.</p>
<p>Open <b>Computer MCP Remote</b> on the Mac, check that it shows this code, and approve with Touch ID:</p>
<div class="code">${esc(r.code)}</div>
<p id="s">Waiting for the Mac…</p>
<p>Nothing is shared until you approve there. This request ends in 15 minutes.</p>
</main><script>
(function(){var u=${JSON.stringify(`/authorize/wait?r=${encodeURIComponent(r.requestId)}&k=${encodeURIComponent(r.pageKey)}`)},s=document.getElementById('s');
function t(){fetch(u,{cache:'no-store'}).then(function(x){return x.json()}).then(function(j){
if(j.location){s.textContent=j.state==='approved'?'Approved - returning…':'Denied on the Mac.';location.replace(j.location);return}
if(j.state==='expired'||j.state==='unknown'){s.textContent='This request has ended. Start the connection again.';return}
setTimeout(t,1500)}).catch(function(){setTimeout(t,3000)})}t()})();
</script></body></html>`;
}
