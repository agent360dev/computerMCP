// Computer MCP Remote - MCP Events (8/11, deliveries #74 and #76). Wired into the gateway but OFF by default: with
// config.json `events.enabled` not true, the gateway declares no `events` capability, answers events/* with "method not
// found" and sends nothing. Turning it on is a new outbound data flow and needs the owner's own yes (and a deploy).
//
// OpenAI's MCP Events (developers.openai.com/plugins/build/mcp-events, read 8/11): ChatGPT subscribes (events/subscribe:
// name, arguments, delivery { mode: "webhook", url, secret "whsec_..." }); the server sends ONE event per request, signed
// the Standard Webhooks way (webhook-id, webhook-timestamp, webhook-signature over "<id>.<timestamp>.<body>", plus
// X-MCP-Subscription-Id), body <= 256 KiB; a 2xx acknowledges; retry transient failures with backoff, same event id,
// new timestamp and signature; never retry 410 or 413. ChatGPT then handles it asynchronously in the subscribed chat.
//
// What leaves the Mac per event is deliberately small: item number, chat name, kind, a 200-character redacted summary,
// how many wait. Never a transcript, never an instruction. ChatGPT reads the rest through the normal, authenticated tools.

import { createHmac, randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { basename } from 'node:path';
import { redactSecrets, clip } from './state.js';
import { urgentOf } from './bridge.js';

export const EVENT_NAME = 'bridge.item_ready';
// 8/11 (#112): four kinds - a finished step (report), a question, an approval request, a blocker (an approved instruction
// that could not be delivered). itemId is set for the first three, deliveryId for a blocker.
// 8/11 (#113): every event names the chat's own session (sessionId, agent) - ChatGPT reads THAT chat with bridge_read and answers
// it with bridge_send to the same session id; supersedes is the older session a taken-over chat continues (its history).
export const EVENT_SCHEMA = { type: 'object', required: ['chat', 'kind', 'summary', 'waiting', 'sessionId'],
  properties: { itemId: { type: 'integer' }, deliveryId: { type: 'integer' }, chat: { type: 'string' }, kind: { enum: ['report', 'question', 'approval', 'blocker'] },
    sessionId: { type: 'string' }, agent: { enum: ['claude', 'codex'] }, supersedes: { type: 'string' }, priority: { enum: ['urgent', 'normal'] },
    approvalId: { type: 'string' }, risk: { enum: ['low', 'medium', 'high'] }, summary: { type: 'string', maxLength: 200 }, waiting: { type: 'integer' },
    redelivery: { type: 'boolean', description: 'true = an earlier attempt to deliver this eventId got no clear answer, so it may already have arrived (here or in another conversation)' } } };

/// The secret ChatGPT hands over: "whsec_" + base64 of 24-64 bytes. Anything else is refused.
export function secretBytes(secret) {
  const m = String(secret || '').match(/^whsec_([A-Za-z0-9+/=]+)$/);
  if (!m) throw new Error('the secret must be whsec_<base64>');
  const b = Buffer.from(m[1], 'base64');
  if (b.length < 24 || b.length > 64) throw new Error('the secret must decode to 24-64 bytes');
  return b;
}
/// Standard Webhooks signature: v1,<base64 HMAC-SHA256(secret, "<id>.<timestamp>.<body>")>.
export function sign(secret, id, timestamp, body) {
  return `v1,${createHmac('sha256', secretBytes(secret)).update(`${id}.${timestamp}.${body}`).digest('base64')}`;
}
/// One event for one queue item - the minimum (see above). eventId is stable per item: a retry or a restart never makes it two.
export function itemEvent(item, { chat, waiting, cursor, approval = null }) {
  return { eventId: `item-${item.id}`, name: EVENT_NAME, timestamp: new Date().toISOString(),
    data: { itemId: item.id, chat: clip(chat || '', 80), kind: approval ? 'approval' : item.kind === 'question' ? 'question' : 'report',
      ...sessionOf(item), priority: urgentOf(item.body || item.summary) ? 'urgent' : 'normal',
      ...(approval ? { approvalId: approval.id, risk: approval.risk } : {}),
      summary: clip(redactSecrets(String(item.summary || '')).replace(/\s+/g, ' '), 200), waiting: Number(waiting) || 0 },
    cursor: String(cursor ?? item.id) };
}
const sessionOf = (r) => ({ sessionId: String(r.session_id || ''), ...(r.agent ? { agent: r.agent } : {}), ...(r.supersedes ? { supersedes: String(r.supersedes) } : {}) });
/// A blocker (8/11, #112): an approved instruction that could not be delivered - its own stable event id, sent once.
export function blockerEvent(d, { chat, waiting }) {
  return { eventId: `blocker-delivery-${d.id}`, name: EVENT_NAME, timestamp: new Date().toISOString(),
    data: { deliveryId: d.id, chat: clip(chat || '', 80), kind: 'blocker', ...sessionOf(d),
      summary: clip(redactSecrets(`Delivery #${d.id} could not be delivered: ${String(d.error || 'failed')}`).replace(/\s+/g, ' '), 200), waiting: Number(waiting) || 0 } };
}

/// Deliver one event to one subscription, with backoff. Result: { status: 'acked' | 'gone' | 'too_large' | 'failed', attempts, code }.
/// 'gone' (410) means: drop the subscription. Only https:// to an allowed host is ever contacted.
/// deadlineMs bounds the whole delivery (every attempt and backoff). unanswered = some attempt ended without a clear answer
/// (timeout, dropped connection, 408/502/504): the event may have arrived.
export async function deliver(sub, event, { fetchImpl = fetch, allowHosts = [/(^|\.)openai\.com$/, /(^|\.)chatgpt\.com$/], maxAttempts = 5, baseMs = 1000, sleep = (ms) => new Promise(r => setTimeout(r, ms)), allowHttpLocal = false, stillOk = () => true, deadlineMs = Infinity } = {}) {
  const u = new URL(sub.url);
  const local = allowHttpLocal && u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname);
  if (!local && (u.protocol !== 'https:' || !allowHosts.some(h => h.test(u.hostname)))) return { status: 'refused', attempts: 0, code: null, reason: `not an allowed callback host: ${u.host}` };
  const body = JSON.stringify(event);
  if (Buffer.byteLength(body) > 262_144) return { status: 'too_large', attempts: 0, code: 413 };
  let code = null, unanswered = false, attempts = 0;
  const started = Date.now(), left = () => deadlineMs - (Date.now() - started);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (!stillOk()) return { status: 'stopped', attempts: attempt - 1, code, unanswered };   // review #7: remote off / revoked / STOP between retries
    attempts = attempt;
    const ts = String(Math.floor(Date.now() / 1000));
    try {
      const r = await fetchImpl(sub.url, { method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(Math.max(1, Math.ceil(Math.min(10_000, left())))), headers: { 'content-type': 'application/json',
        'webhook-id': event.eventId, 'webhook-timestamp': ts, 'webhook-signature': sign(sub.secret, event.eventId, ts, body), 'X-MCP-Subscription-Id': sub.id } });
      code = r.status;
      if (code >= 200 && code < 300) return { status: 'acked', attempts: attempt, code, unanswered };
      if (code === 410) return { status: 'gone', attempts: attempt, code, unanswered };
      if (code === 413) return { status: 'too_large', attempts: attempt, code, unanswered };
      if (code >= 400 && code < 500 && code !== 408 && code !== 429) return { status: 'failed', attempts: attempt, code, unanswered };
      if (code === 408 || code === 502 || code === 504) unanswered = true;
    } catch { code = null; unanswered = true; }
    if (attempt < maxAttempts) {
      const wait = Math.min(30_000, baseMs * 2 ** (attempt - 1));
      if (wait >= left()) break;
      await sleep(wait);
    }
  }
  return { status: 'failed', attempts, code, unanswered };
}

/// Rate limit per subscription: at most `perMinute` events a minute and `perHour` an hour; beyond that the items wait (they are in
/// the queue anyway) and ONE backlog event says how many - ChatGPT is never flooded and nothing is lost.
export class Throttle {
  constructor({ perMinute = 6, perHour = 60 } = {}) { this.perMinute = perMinute; this.perHour = perHour; this.sent = []; }
  allow(now = Date.now()) {
    this.sent = this.sent.filter(t => now - t < 3600_000);
    if (this.sent.filter(t => now - t < 60_000).length >= this.perMinute || this.sent.length >= this.perHour) return false;
    this.sent.push(now); return true;
  }
}
export const newSubscriptionId = () => `sub_${randomUUID()}`;

// ---------- the gateway's side: list / subscribe / unsubscribe, and the sender loop ----------

export const EVENT_INPUT_SCHEMA = { type: 'object', additionalProperties: false,
  properties: { kind: { enum: ['any', 'question'], default: 'any', description: 'question = only what needs the owner (questions, approval requests, blockers); any = every finished step (report) too' } } };
const REFRESH_MS = 7 * 24 * 3600_000;          // a subscription not refreshed in a week ends by itself
const MAX_SUBS_PER_CLIENT = 5, MAX_SUBS = 20;
// Review a L1: while another conversation can take the event, one gets FAILOVER_MS in all; one that did not answer is tried
// after the others for DOWN_MS. With nobody else to go to, the normal timeouts and retries apply.
const FAILOVER_MS = 1500, DOWN_MS = 60_000;
const OPENAI_HOSTS = [/(^|\.)openai\.com$/, /(^|\.)chatgpt\.com$/];

/// A JSON-RPC error with a code, as the SDK sends it on (code + message + data).
export class EventsError extends Error { constructor(code, message, data) { super(message); this.code = code; if (data !== undefined) this.data = data; } }

/// opts: { enabled, store: { load(), save(obj) } (sealed file), items(afterId, limit), maxItemId(), waiting(), isOn() (remote access on),
///         activity(entry), allowLoopback (tests only: http://127.0.0.1 callbacks), fetchImpl, deliverOpts, now }
export class EventsHub {
  constructor(o) {
    this.o = { isOn: () => true, clientOk: () => true, paused: () => false, approvalFor: () => null, blockers: () => [], activity: () => {}, allowLoopback: false,
      fetchImpl: fetch, deliverOpts: {}, throttle: {}, now: () => Date.now(), ...o };
    this.enabled = o.enabled === true;
    this.subs = this.enabled ? (this.o.store.load()?.subs || {}) : {};
    this.throttles = new Map(); this.busy = false;
    this.down = new Map(); this.unsure = new Set();   // in memory only: who did not answer, which events may already have arrived
  }
  capability() { return this.enabled ? { events: {} } : {}; }
  save() { this.o.store.save({ v: 1, subs: this.subs }); }
  callbackAllowed(url) {
    let u; try { u = new URL(url); } catch { return false; }
    if (u.username || u.password) return false;
    if (this.o.allowLoopback && u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname)) return true;
    return u.protocol === 'https:' && OPENAI_HOSTS.some(h => h.test(u.hostname));
  }
  identity(clientId, p) { return JSON.stringify([clientId, p?.name, p?.arguments ?? {}, p?.delivery?.url]); }

  /// One entry point for the gateway's fallback handler. Throws EventsError for anything refused.
  async handle(method, params, auth) {
    if (!this.enabled) throw new EventsError(-32601, 'Method not found');
    if (!auth?.clientId || !(auth.scopes || []).includes('read')) throw new EventsError(-32600, 'events need the read permission');
    if (method === 'events/list') return { events: [{ name: EVENT_NAME, description: 'A Claude Code or Codex chat on the Mac rang the doorbell: its task is done, it needs help, or it needs information, a decision or an approval to go on (or an approved instruction could not be delivered). Carries only the item number, chat name, the chat\'s own sessionId (and the older session it took over from, supersedes), kind, a short redacted summary and how many wait. Read that chat with bridge_read(session_id), discuss with the owner, and answer the SAME session with bridge_send(session_id) only after their approval.',
      delivery: ['webhook'], inputSchema: EVENT_INPUT_SCHEMA, payloadSchema: EVENT_SCHEMA }] };
    if (method === 'events/subscribe') return this.subscribe(params || {}, auth.clientId);
    if (method === 'events/unsubscribe') return this.unsubscribe(params || {}, auth.clientId);
    throw new EventsError(-32601, 'Method not found');
  }

  async subscribe(p, clientId) {
    if (p.name !== EVENT_NAME) throw new EventsError(-32602, `unknown event: ${clip(p.name, 60)}`);
    const args = p.arguments ?? {};
    if (typeof args !== 'object' || Object.keys(args).some(k => k !== 'kind') || (args.kind != null && !['any', 'question'].includes(args.kind))) throw new EventsError(-32602, 'arguments: only kind = any | question');
    const d = p.delivery || {};
    if (d.mode !== 'webhook') throw new EventsError(-32602, 'only webhook delivery is supported');
    if (!this.callbackAllowed(d.url)) throw new EventsError(-32602, 'the callback must be https on an OpenAI/ChatGPT host');
    try { secretBytes(d.secret); } catch (e) { throw new EventsError(-32602, e.message); }
    const key = this.identity(clientId, p);
    const existing = Object.values(this.subs).find(s => s.key === key);
    if (!existing && (Object.values(this.subs).filter(s => s.clientId === clientId).length >= MAX_SUBS_PER_CLIENT || Object.keys(this.subs).length >= MAX_SUBS)) throw new EventsError(-32602, 'too many subscriptions');
    const id = existing?.id || newSubscriptionId();
    const v = await this.verify(d.url, d.secret, id);
    if (!v.ok) { this.o.activity({ tool: 'events', outcome: 'refused', detail: `callback verification failed (${v.reason}) for ${new URL(d.url).host}` });
      throw new EventsError(-32015, 'CallbackEndpointError', { reason: v.reason }); }
    const max = this.o.maxItemId();
    const asked = /^\d+$/.test(String(p.cursor ?? '')) ? Math.min(Number(p.cursor), max) : null;
    const now = this.o.now();
    // refreshBefore doubles as the "connected last" order: strictly above every other subscription's, even if the clock stalls or steps back
    const others = Object.values(this.subs).filter(s => s.id !== id);
    const newestOther = Math.max(0, ...others.map(s => s.refreshBefore || 0));
    // review a L2: a new subscription takes over what still waits (the oldest cursor) - it is the most recently connected one.
    // The very first one starts at the newest item: no old history.
    const start = others.length ? Math.min(max, ...others.map(s => s.cursor)) : max;
    this.down.delete(id);
    this.subs[id] = { id, key, clientId, name: EVENT_NAME, kind: args.kind || 'any', url: d.url, secret: d.secret,
      cursor: asked ?? existing?.cursor ?? start, createdAt: existing?.createdAt || now, refreshBefore: Math.max(now + REFRESH_MS, newestOther + 1), last: existing?.last || null,
      blockersSent: existing?.blockersSent || [] };
    this.save();
    this.o.activity({ tool: 'events', outcome: 'ok', detail: `${existing ? 'refreshed' : 'new'} subscription ${id} (${this.subs[id].kind}) to ${new URL(d.url).host}` });
    return { id, refreshBefore: new Date(this.subs[id].refreshBefore).toISOString(), cursor: String(this.subs[id].cursor), truncated: false };
  }
  unsubscribe(p, clientId) {
    const key = JSON.stringify([clientId, p?.name, p?.arguments ?? {}, p?.delivery?.url]);
    for (const s of Object.values(this.subs)) if (s.key === key) { delete this.subs[s.id]; this.o.activity({ tool: 'events', outcome: 'ok', detail: `subscription ${s.id} ended by ChatGPT` }); }
    this.save();
    return {};
  }
  /// The callback proves it is the subscriber's: it must echo a fresh challenge, signed with the secret it gave us.
  async verify(url, secret, subId) {
    const challenge = randomBytes(24).toString('base64url');
    const body = JSON.stringify({ type: 'verification', challenge });
    const id = `msg_verification_${randomUUID()}`, ts = String(Math.floor(this.o.now() / 1000));
    try {
      const r = await this.o.fetchImpl(url, { method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(10_000),
        headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': sign(secret, id, ts, body), 'X-MCP-Subscription-Id': subId } });
      if (r.status < 200 || r.status >= 300) return { ok: false, reason: 'challenge_failed' };
      const got = Buffer.from(String((await r.json().catch(() => ({})))?.challenge ?? ''));
      const want = Buffer.from(challenge);
      return got.length === want.length && timingSafeEqual(got, want) ? { ok: true } : { ok: false, reason: 'challenge_failed' };
    } catch (e) { return { ok: false, reason: e?.name === 'TimeoutError' ? 'timeout' : 'unreachable' }; }
  }
  revokeClient(clientId) { let n = 0; for (const s of Object.values(this.subs)) if (s.clientId === clientId) { delete this.subs[s.id]; n++; } if (n) this.save(); return n; }
  wipeAll() { const n = Object.keys(this.subs).length; this.subs = {}; if (this.enabled) this.save(); return n; }
  summary() { return { enabled: this.enabled, subscriptions: Object.values(this.subs).map(s => ({ id: s.id, kind: s.kind, cursor: s.cursor, refreshBefore: s.refreshBefore, last: s.last })) }; }

  /// One round of the sender: for each subscription, the new items after its cursor, one event each, in order. The cursor moves
  /// only past an acknowledged (or deliberately skipped) item, and it is saved before the next - a restart re-sends at most the one
  /// unacknowledged event, with the same event id, which the receiver dedups on.
  async pump() {
    if (!this.enabled || this.busy || !this.o.isOn()) return;
    this.busy = true;
    try {
      const now = this.o.now();
      // review #4: a subscription whose ChatGPT connection is gone (revoked, STOP, expired) ends here
      for (const s of Object.values(this.subs)) if (!this.o.clientOk(s.clientId)) { delete this.subs[s.id]; this.save(); this.o.activity({ tool: 'events', outcome: 'ok', detail: `subscription ${s.id} ended: its connection is gone` }); }
      for (const s of Object.values(this.subs)) if (s.refreshBefore < now) { delete this.subs[s.id]; this.save(); this.o.activity({ tool: 'events', outcome: 'ok', detail: `subscription ${s.id} expired (not refreshed)` }); }
      // #112: monitoring paused (bridge_pause) - nothing is sent and no cursor moves: every event is kept and goes out, in
      // order, when the queue is resumed
      if (this.o.paused()) return;
      await this.pumpBlockers();
      await this.pumpItems();
    } finally { this.busy = false; }
  }

  /// The subscriptions, the most recently connected (subscribed or refreshed) first: refreshBefore is the order.
  ranked() { return Object.values(this.subs).sort((a, b) => (b.refreshBefore || 0) - (a.refreshBefore || 0)); }
  throttleOf(s) { return this.throttles.get(s.id) || this.throttles.set(s.id, new Throttle(this.o.throttle)).get(s.id); }
  /// An item that is settled is settled for every subscription: the ones that did not get it never will.
  passItem(id) { for (const s of Object.values(this.subs)) if (s.cursor < id) s.cursor = id; this.save(); }

  /// Offer ONE event to the candidates in turn, newest first, until one takes it. Result: { taken } (the subscription, or null).
  /// A full rate limit is not a failure: the event waits in the queue and does not go on to an older conversation.
  /// One that lately did not answer is tried after the others. Delivery is at least once: see PROTOCOL.md §6.
  async route(ev, candidates) {
    const isDown = (s) => (this.down.get(s.id) || 0) > this.o.now();
    const order = [...candidates.filter(s => !isDown(s)), ...candidates.filter(isDown)];
    for (const [i, s] of order.entries()) {
      if (!this.subs[s.id]) continue;
      if (!this.throttleOf(s).allow(this.o.now())) return { taken: null };
      const deadlineMs = order.slice(i + 1).some(x => this.subs[x.id] && !isDown(x)) ? FAILOVER_MS : Infinity;
      const out = this.unsure.has(ev.eventId) ? { ...ev, data: { ...ev.data, redelivery: true } } : ev;
      const r = await deliver(s, out, { fetchImpl: this.o.fetchImpl, allowHttpLocal: this.o.allowLoopback, stillOk: () => this.o.isOn() && !!this.subs[s.id] && this.o.clientOk(s.clientId) && !this.o.paused(), deadlineMs, ...this.o.deliverOpts });
      if (r.unanswered) this.unsure.add(ev.eventId);
      if (r.status === 'acked') this.down.delete(s.id);
      else if (r.status === 'failed' && r.unanswered) this.down.set(s.id, this.o.now() + DOWN_MS);
      s.last = { eventId: ev.eventId, status: r.status, code: r.code, attempts: r.attempts, at: this.o.now() };
      this.o.activity({ tool: 'events', outcome: r.status === 'acked' ? 'ok' : 'error', detail: `${ev.eventId} -> ${s.id}: ${r.status}${r.code ? ' ' + r.code : ''} after ${r.attempts} attempt(s)` });
      if (r.status === 'gone') delete this.subs[s.id];
      this.save();
      if (r.status === 'acked' || r.status === 'too_large') { this.unsure.delete(ev.eventId); return { taken: s }; }
      if (r.status === 'stopped' && (!this.o.isOn() || this.o.paused())) return { taken: null };   // nothing may be sent now
      // stopped (only this connection withdrawn), failed, refused, gone: try the next one
    }
    return { taken: null };
  }

  /// Blockers first (they need the owner): approved instructions that could not be delivered since the oldest subscription began,
  /// each once - remembered in every subscription in the sealed store, so a restart never sends one twice.
  async pumpBlockers() {
    const subs = Object.values(this.subs);
    if (!subs.length) return;
    for (const s of subs) s.blockersSent = Array.isArray(s.blockersSent) ? s.blockersSent : [];
    const since = Math.min(...subs.map(s => s.createdAt));
    const sent = [...new Set(subs.flatMap(s => s.blockersSent))];
    for (const d of this.o.blockers(since, sent)) {
      if (!this.o.isOn() || this.o.paused() || !Object.keys(this.subs).length) break;     // review 8/11 #4: a pause stops this loop too
      if (Object.values(this.subs).some(s => s.blockersSent.includes(d.id))) continue;
      const { taken } = await this.route(blockerEvent(d, { chat: d.label || 'chat', waiting: this.o.waiting() }), this.ranked());
      if (!taken) break;                                       // the same event id is tried again next round
      for (const s of Object.values(this.subs)) s.blockersSent = [...s.blockersSent, d.id].slice(-5000);   // review #10: 5000, not 500
      this.save();
    }
  }

  /// Then the queue items, in order, one event each, to the newest subscription that wants it. The cursors move only past a taken
  /// (or deliberately skipped) item and are saved before the next - a restart re-sends at most the one unacknowledged event, with
  /// the same event id, which the receiver dedups on.
  async pumpItems() {
    const subs = Object.values(this.subs);
    if (!subs.length) return;
    for (const row of this.o.items(Math.min(...subs.map(s => s.cursor)), 10)) {
      if (!this.o.isOn() || this.o.paused()) break;
      const possible = this.ranked().filter(s => s.cursor < row.id);
      if (!possible.length) continue;
      const approval = this.o.approvalFor(row.id);
      const needsOwner = row.kind === 'question' || !!approval;
      const wanting = row.status === 'open' ? possible.filter(s => s.kind !== 'question' || needsOwner) : [];
      if (!wanting.length) { this.passItem(row.id); continue; }
      const ev = itemEvent(row, { chat: row.label || (row.cwd ? basename(row.cwd) : 'chat'), waiting: this.o.waiting(), cursor: row.id, approval });
      const { taken } = await this.route(ev, wanting);
      if (!taken) break;                                       // the rest waits in the queue; nothing is lost
      this.passItem(row.id);
    }
  }
}
