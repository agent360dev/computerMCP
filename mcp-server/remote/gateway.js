// Computer MCP Remote - the gateway: MCP over Streamable HTTP behind OAuth 2.1,
// listening on 127.0.0.1 only, reached from outside through Cloudflare Tunnel.
//
// HTTP surface (all on loopback; the tunnel forwards the public hostname here):
//   /.well-known/oauth-protected-resource[/mcp]  RFC 9728 metadata
//   /.well-known/oauth-authorization-server      RFC 8414 metadata (+ iss support)
//   /register /authorize /token /revoke          the SDK's OAuth handlers
//   /authorize/wait                              the approval page's poll
//   /mcp                                         MCP, bearer token required
//   /healthz                                     liveness + tunnel probe
// There is deliberately no HTTP route that changes a switch: those are files
// only the panel can sign (state.js, PROTOCOL.md).

import express from 'express';               // the SDK's own HTTP dependency
import { randomUUID, randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { Resolver } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { mcpAuthRouter, createOAuthMetadata } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { PATHS, DIR, ensureDir, loadConfig, Control, terminalEnd, Status, readJSON, removeFile, remoteHold, remoteStopEpoch, writeStopUnsigned, writeStopFileOnly, setGatewayIdentity } from './state.js';
import { RemoteOAuth, SCOPES, DEFAULT_REDIRECT_ORIGINS } from './oauth.js';
import { Projects } from './projects.js';
import { Jobs } from './jobs.js';
import { Tunnel, reapOrphanTunnel } from './tunnel.js';
import { RemoteTools, ComputerProxy, INSTRUCTIONS } from './tools.js';
import { WhiteboardProxy } from './whiteboard.js';
import { EventsHub } from './events.js';
import { ControlBoard, boardModelAsync } from './control-board.js';
import { reconcilePostbud, reapBackground, adoptResumed, sameOwned, recordIdentity } from './postbud.js';
import { Bridge, liveClaudeSessions, freshClaudeSessions, startAgentsReader, stopAgentsReader, resolveClaude, postbudScale, discover } from './bridge.js';
import { guardTypeOfService } from './tos-vaern.js';
import { chatOverviewAsync, successorsFrom, agentsSender, attentionOf, outsideBridge, DISCOVER_LIMIT } from './overview.js';
import { singleFlight, SKIPPED } from './slice.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8')).version;
const NONCE = randomBytes(12).toString('hex');
/// B1 (staging and the prod check measure it): the commit this code is. A release or a frozen copy may carry it in <root>/SHA;
/// otherwise git HEAD of the folder the code runs from. Read ONCE at start - the live folder can be switched under a running
/// gateway (deploy-local.sh), and the answer must be the code in memory, not the folder now. null = not known.
const CODE_ROOT = join(HERE, '..', '..');
export function codeCommit(root = CODE_ROOT) {
  const hex = (s) => (/^[0-9a-f]{40}$/.test(s || '') ? s : null);
  const rd = (f) => { try { return readFileSync(f, 'utf8').trim(); } catch { return null; } };   // null also for a folder
  const sha = hex(rd(join(root, 'SHA'))); if (sha) return sha;
  // git's own files first - no process at start (a spawn under heavy load can take seconds): .git (a folder, or a file
  // «gitdir: …» in a worktree), HEAD (a commit when detached, as deploy-local.sh leaves the live folder), else its ref there,
  // in the common folder, or in packed-refs
  try {
    let gitdir = join(root, '.git');
    const dotgit = rd(gitdir);
    if (dotgit && dotgit.startsWith('gitdir: ')) gitdir = resolve(root, dotgit.slice(8));
    const head = rd(join(gitdir, 'HEAD')) || '';
    if (hex(head)) return head;
    if (head.startsWith('ref: ')) {
      const ref = head.slice(5), cd = rd(join(gitdir, 'commondir')), common = cd ? resolve(gitdir, cd) : gitdir;
      for (const d of [gitdir, common]) { const v = hex(rd(join(d, ref))); if (v) return v; }
      const line = (rd(join(common, 'packed-refs')) || '').split('\n').find(l => l.endsWith(` ${ref}`));
      if (line && hex(line.slice(0, 40))) return line.slice(0, 40);
    }
  } catch { /* fall through to git itself */ }
  try {   // git itself - but only for a checkout whose top IS this folder (never the HEAD of a repository it happens to lie in)
    const [top, s] = execFileSync('git', ['-C', root, 'rev-parse', '--show-toplevel', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim().split('\n');
    if (hex(s) && realpathSync(top) === realpathSync(root)) return s;
  } catch { /* not a checkout, or no git */ }
  return null;
}
const COMMIT = codeCommit();

/// The end-to-end check asks the way the internet does: the address from public resolvers, the request to
/// that address with the real name. 8/11: this Mac's own DNS remembered a "not found" for half an hour after the
/// fixed address was created, and the panel would have said OFFLINE while ChatGPT reached it fine.
const publicResolver = new Resolver(); publicResolver.setServers(['1.1.1.1', '8.8.8.8']);
async function probePublic(url) {
  const u = new URL(url);
  let ip = null;
  try { ip = (await publicResolver.resolve4(u.hostname))[0]; } catch { /* fall back to the system resolver */ }
  if (!ip) { const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(8000), cache: 'no-store' }); return r.json(); }
  return new Promise((resolve, reject) => {
    const q = httpsRequest({ host: ip, servername: u.hostname, port: 443, path: '/healthz', headers: { host: u.hostname }, timeout: 8000 }, (res) => {
      let d = ''; res.on('data', c => { d += c; }); res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(null); } });
    });
    q.on('error', reject); q.on('timeout', () => q.destroy(new Error('timeout'))); q.end();
  });
}
const SESSION_IDLE_MS = 30 * 60_000;

export async function serve(opts = {}) {
  // 3/12: before any outgoing connection - Node's own fetch must not take the gateway down on setTypeOfService EINVAL
  // (tos-vaern.js, https://github.com/nodejs/undici/pull/5547)
  guardTypeOfService();
  ensureDir();
  // 30/11 (measured live: /healthz silent, 502, «starting»): Claude Code's list of sessions is read by ONE asynchronous process
  // at a time from here on - never a synchronous `claude agents` that holds this process's event loop (bridge.js)
  const agentsFrom = Date.now();
  startAgentsReader();
  process.once('exit', stopAgentsReader);   // R18b: also when serve() fails before it listens (a busy port) - no read runs on
  // The previous run's status, read before ours overwrites it: it names a tunnel that run may have left behind.
  const previousStatus = readJSON(PATHS.status);
  const config = loadConfig({
    ...(opts.port != null ? { port: opts.port } : {}),
    ...(opts.tunnel || opts.publicUrl ? { tunnel: { ...(opts.tunnel ? { mode: opts.tunnel } : {}), ...(opts.publicUrl ? { publicUrl: opts.publicUrl } : {}) } } : {}),
  });
  // 25/11: no ceiling unless config.json terminalMaxHours sets one - the panel's choice (up to 30 days, or until switched off) stands
  const control = new Control({ remoteEnabled: !!opts.enable, maxTerminalMs: config.terminalMaxHours == null ? Infinity : config.terminalMaxHours * 3600_000 });
  if (opts.controlKey) control.setKey(opts.controlKey);
  control.baseline();
  // With the panel's key: evaluate the current file once if THIS run's panel signed it - its first signed write
  // may have landed before this process got here. An earlier run's file is the baseline (no false alarm), and
  // an old STOP's remoteEnabled:false must not override the person's own --enable.
  control.recheckIfSigned();
  let earlyClose = null, closeReady = null, stopAtStart = false;
  // A queue held by another process must not keep the close from being published (review N2): the file goes out at once.
  // Its epoch is this gateway's own (control.ownStop): an ordinary close, never taken for an Emergency STOP, which deletes the logins.
  const publishStop = () => {
    try { control.ownStop = writeStopUnsigned().stopEpoch; } catch (e) { control.ownStop = writeStopFileOnly().stopEpoch; throw e; }
  };
  const requestClose = why => {
    if (closeReady) return closeReady(why);
    if (!earlyClose) { earlyClose = why; stopAtStart = control.stopPending(); try { publishStop(); } catch { /* the file is out; the next Bridge records it */ } }
  };
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => requestClose(`signal ${sig}`));
  if (opts.watchStdin) {
    process.stdin.on('end', () => requestClose('the panel closed (stdin ended) - remote access fails closed'));
    if (process.stdin.readableEnded) requestClose('the panel closed during startup');
  }

  const identity = { runId: randomUUID(), panelPid: process.ppid };
  setGatewayIdentity(identity);
  let processStart = null;
  try { processStart = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* run challenge remains available */ }
  const status = new Status({ ...identity, processStart, version: VERSION, port: config.port, publicUrl: null, mcpUrl: null, online: false,
    tunnel: { mode: config.tunnel.mode, state: 'stopped', pid: null, error: null, lastProbeOkAt: 0 } });
  const redirectOrigins = [...DEFAULT_REDIRECT_ORIGINS, ...(config.extraRedirectOrigins || [])];
  let publicUrl = null;
  const mcpUrl = () => `${publicUrl}/mcp`;
  const oauth = new RemoteOAuth({ status, control, grantDays: config.grantDays, redirectOrigins, mcpUrl });
  const projects = new Projects(config.projectRoots);
  const jobs = new Jobs({ onChange: () => { status.dirty = true; } });
  const computer = new ComputerProxy({ status, version: VERSION });
  const whiteboard = new WhiteboardProxy();
  const tools = new RemoteTools({ control, projects, jobs, status, computer, whiteboard, version: VERSION, postbud: config.postbud });
  // Persist STOP before publishing a new gateway status, even if no chat hooks run.
  // 8/12 (R1 F1, the gateway's half): a write lock another process held past busy_timeout made this throw, and serve() rejected -
  // the gateway did not start. Only a busy lock is passed over now, and said in the log: STOP holds meanwhile (every claim and
  // gated write records it under the lock before it acts), and each tick tries again, without waiting, until it is recorded.
  let stopUnrecorded = false;
  const recordStop = (wait) => {
    try {
      if (wait) tools.bridge().observeStop(); else tools.bridge().observeStopNow();
      if (stopUnrecorded) status.activity({ tool: 'start', outcome: 'ok', detail: 'the queue recorded STOP once the write lock was free' });
      stopUnrecorded = false;
    }
    catch (e) {
      if (!/locked|busy/i.test(String(e?.message ?? e))) throw e;
      if (!stopUnrecorded) status.error('STOP', "the queue's STOP record waits for a write lock another process holds - each tick tries again");
      stopUnrecorded = true;
    }
  };
  recordStop(true);
  // K1 (#722): CMCP_TEST_POSTBUD_SCALE (test runs only) shortens the postbud windows (90 s, 20 s, 5 min) by that factor, so
  // a test can see a backoff in seconds.
  const S = postbudScale();
  // A previous run's background sessions are reaped before anything new starts. A cleanup that cannot finish now (a
  // removed Claude Code, a session that will not stop, no session list) is a logged warning retried every 15 s - never a
  // gateway that cannot start (review N3). Those sessions stay owned and are stopped at the latest when this run closes.
  const owned = () => new Set(tools.bridge().ownedBackground().map(r => r.sessionId));
  const leftover = owned();         // at start everything owned is the previous run's; later starts of THIS run never join
  let reconciled = false;
  // 30/11: with the list the caller awaited (freshClaudeSessions) - null = not known, and reconcilePostbud fails closed on it
  const adoptPrevious = (live, q = tools.bridge()) => {
    if (reconciled) return;
    const before = owned();
    reconcilePostbud(q, previousStatus, live);
    reconciled = true;
    for (const id of owned()) if (!before.has(id)) leftover.add(id);
  };
  // K1 (#722) + review F3: a previous run's postbud that is LISTED but has no process (fdda7c5b: "blocked", no pid) and that
  // no `claude stop` removes blocks nothing - the new postbud starts beside it. reapBackground remembers it in the queue
  // (postbud-zombies, K1 round 2's rows, shared with the CLI); the 15-s round tries it again at most once an hour (each try is
  // up to 3 stops with the short and the full id, and 4 listings) and reports it once. Close still tries it. A session WITH
  // a process keeps the 15-s retry and is reported every time (review N3).
  const deadOnly = e => e.other === 0 && e.dead?.length > 0;
  // 30/11: waitMs - the first cleanup (before the gateway listens) waits at most 15 s for a list, as the old synchronous read;
  // the 15-s round waits up to 60 s, in the background (under load one read took 24.6 s)
  // 9/12 (R9 lock): the 15-s round (not the first one, before the gateway listens) writes through the timer's view - a lock held by
  // a hook gives «database is locked» after 250 ms, not 5 s on the gateway's one thread - and the next round tries again
  const previousCleanup = async (first, waitMs) => {
    const q = first ? tools.bridge() : tools.bridge().timerView();
    const before = q.postbudStopTried(3_600_000 * S);   // tried within the hour
    try {
      // the first cleanup takes the reader's first list (read since this gateway started: nothing of ours has changed since)
      if (!reconciled) adoptPrevious(await freshClaudeSessions({ since: first ? agentsFrom : Date.now(), waitMs }), q);
      await reapBackground(q, first ? { all: true, waitMs, since: agentsFrom } : { include: new Set([...leftover].filter(id => !before[id])), waitMs });
    } catch (e) {
      e.quiet = deadOnly(e) && e.dead.every(id => before[id]);   // nothing new: only listings without a process already reported
      throw e;
    } finally { const now = owned(); for (const id of leftover) if (!now.has(id)) leftover.delete(id); }
  };
  try { await previousCleanup(true); }
  catch (e) {
    const every = deadOnly(e) ? 'hour (listed without a process - it does not block a new postbud)' : '15 s';
    status.error('postbud', `previous run's background cleanup did not finish - retried every ${every}: ${e.message}`);
    process.stderr.write(`[computer-mcp-remote] warning: previous run's background cleanup did not finish (${e.message}); retrying every ${every}\n`);
  }
  const postbudStarts = new Map(); // exact session UUID -> launch completion; never adopt another chat
  const postbudSessions = [];
  const sessions = new Map();       // sessionId -> { transport, server, clientId, lastSeen }
  let stopping = false;
  // MCP Events (8/11): off unless config.json says events.enabled - then ChatGPT may subscribe to new queue items. Only https
  // callbacks on OpenAI/ChatGPT hosts; loopback only in a test run. Nothing is sent while remote access is off or stopping.
  const events = new EventsHub({ enabled: config.events.enabled, store: oauth.sealedStore(PATHS.events, { subs: {} }),
    items: (after, n) => tools.bridge().itemsAfter(after, n), maxItemId: () => tools.bridge().maxItemId(), waiting: () => tools.bridge().queueOrder({ write: false }).length,   // review 8/11 #8: the same count bridge_status shows (what waits, not history)
    paused: () => tools.bridge().mode().mode === 'paused',
    throttle: process.env.CMCP_REMOTE_TEST === '1' && Number(process.env.CMCP_EVENTS_PER_MIN) > 0 ? { perMinute: Number(process.env.CMCP_EVENTS_PER_MIN), perHour: 1000 } : {},
    approvalFor: (itemId) => { const a = tools.bridge().openApprovalFor(itemId); return a ? { id: a.id, risk: a.risk } : null; },   // 9/12: no write on the pump's timer (expireApprovals = BEGIN IMMEDIATE, 5 s under a held lock)
    blockers: (since, sent) => tools.bridge().blockersSince(since, sent),   // review 8/11 #1-#2
    isOn: () => !stopping && control.remoteEnabled, clientOk: (id) => !!oauth.clients[id] && Object.values(oauth.tok?.grants || {}).some(g => g.clientId === id && g.expiresAt > Date.now()) && !control.revokedClients?.has?.(id), activity: (e) => status.activity(e),
    allowLoopback: process.env.CMCP_REMOTE_TEST === '1' && process.env.CMCP_EVENTS_LOOPBACK === '1' });
  // C11 (review 24/11): a client restored from the memory of approved clients starts with nothing - not with a subscription
  // left in events.json by a STOP the gateway did not run itself (the panel's, or `cli.js stop`)
  oauth.onRestore = (id) => { events.revokeClient(id); };

  // ---------- HTTP ----------
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');           // cloudflared connects from 127.0.0.1 and sets X-Forwarded-For

  const allowedHosts = () => new Set([`127.0.0.1:${config.port}`, `localhost:${config.port}`, publicUrl && new URL(publicUrl).host].filter(Boolean));
  app.use((req, res, next) => {
    if (!allowedHosts().has(String(req.headers.host || '').toLowerCase())) return res.status(421).json({ error: 'misdirected_request' });
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    next();
  });
  // B1: the commit only to a request on this Mac's own address - through the tunnel (the public name) it is not said
  app.get('/healthz', (req, res) => res.json({ ok: true, nonce: NONCE, pid: process.pid, ...identity,
    remoteEnabled: !stopping && control.remoteEnabled && process.ppid === identity.panelPid && (!opts.watchStdin || !process.stdin.readableEnded),
    ...([`127.0.0.1:${config.port}`, `localhost:${config.port}`].includes(String(req.headers.host || '').toLowerCase()) ? { commit: COMMIT } : {}) }));

  const remoteGate = (req, res, next) => {
    if (stopping || !control.remoteEnabled) {
      res.set('Retry-After', '60');
      return res.status(503).json({ error: 'temporarily_unavailable', error_description: 'Remote access is switched off on the Mac' });
    }
    next();
  };
  for (const p of ['/mcp', '/authorize', '/token', '/register', '/revoke']) app.use(p, remoteGate);

  app.get('/authorize/wait', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(oauth.wait(req.query.r, req.query.k)); });

  let auth = null;                  // rebuilt when the public URL is known or changes
  const buildAuth = () => {
    const issuerUrl = new URL(publicUrl);
    const resourceServerUrl = new URL(mcpUrl());
    const metadata = { ...createOAuthMetadata({ provider: oauth, issuerUrl, scopesSupported: SCOPES }),
                       authorization_response_iss_parameter_supported: true };
    oauth.issuer = metadata.issuer;
    const prm = { resource: resourceServerUrl.href, authorization_servers: [metadata.issuer], scopes_supported: SCOPES,
                  resource_name: 'Computer MCP on this Mac', bearer_methods_supported: ['header'] };
    const r = express.Router();
    r.get('/.well-known/oauth-authorization-server', (_q, s) => s.json(metadata));
    r.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], (_q, s) => s.json(prm));
    r.use(mcpAuthRouter({ provider: oauth, issuerUrl, scopesSupported: SCOPES, resourceServerUrl, resourceName: prm.resource_name,
      clientRegistrationOptions: { clientSecretExpirySeconds: config.grantDays * 24 * 3600 } }));
    auth = { router: r, bearer: requireBearerAuth({ verifier: oauth, resourceMetadataUrl: `${publicUrl}/.well-known/oauth-protected-resource/mcp`, expectedResource: resourceServerUrl }) };
  };
  app.use((req, res, next) => auth ? auth.router(req, res, next) : next());

  app.all('/mcp', (req, res, next) => auth ? auth.bearer(req, res, next) : res.status(503).json({ error: 'starting' }),
    express.json({ limit: '1mb' }), async (req, res) => {
      const sid = req.headers['mcp-session-id'];
      try {
        if (sid) {
          const s = sessions.get(String(sid));
          if (!s || s.clientId !== req.auth.clientId) {
            return res.status(404).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null });
          }
          s.lastSeen = Date.now();
          return await s.transport.handleRequest(req, res, req.body);
        }
        if (req.method !== 'POST' || !isInitializeRequest(req.body)) {
          return res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Start with an initialize request' }, id: null });
        }
        const clientId = req.auth.clientId;
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => { sessions.set(id, { transport, server, clientId, lastSeen: Date.now() }); status.dirty = true; },
        });
        transport.onclose = () => { if (transport.sessionId) sessions.delete(transport.sessionId); status.dirty = true; };
        const server = new Server({ name: 'computer-mcp-remote', version: VERSION }, { capabilities: { tools: {}, ...events.capability() }, instructions: INSTRUCTIONS });
        if (events.enabled) server.fallbackRequestHandler = (r, extra) => events.handle(r.method, r.params, extra.authInfo);
        server.setRequestHandler(ListToolsRequestSchema, async (_r, extra) => ({ tools: await tools.list(extra.authInfo?.scopes || [], extra.authInfo) }));   // F1: a project chat's list
        server.setRequestHandler(CallToolRequestSchema, async (r, extra) => tools.call(r.params.name, r.params.arguments || {}, extra.authInfo));
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch (e) {
        status.error('mcp', e.message);
        if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
      }
    });

  app.use((_req, res) => res.status(404).json({ error: 'not_found' }));

  const listener = await new Promise((resolve, reject) => {
    // Express 5 hands a listen error to this callback instead of throwing it.
    const l = app.listen(config.port, '127.0.0.1', (err) => err ? reject(err) : resolve(l));
  });
  const port = listener.address().port;
  config.port = port;
  status.set({ port });

  const setPublicUrl = (url) => {
    const clean = String(url).replace(/\/+$/, '');
    if (clean === publicUrl) return;
    publicUrl = clean;
    buildAuth();
    status.set({ publicUrl, mcpUrl: mcpUrl() });
    status.activity({ tool: 'tunnel', outcome: 'ok', detail: `public address ${publicUrl}` });
  };

  const tunnel = new Tunnel({ mode: config.tunnel.mode, port, publicUrl: config.tunnel.publicUrl,
    onUrl: setPublicUrl,
    onState: (state, error) => { status.set({ tunnel: { ...status.s.tunnel, state, error, pid: tunnel?.pid ?? null } }); if (error) status.error('tunnel', error); },
    log: (line) => status.error('tunnel', line) });
  if (config.tunnel.mode === 'none') setPublicUrl(config.tunnel.publicUrl || `http://127.0.0.1:${port}`);
  else {
    const reaped = reapOrphanTunnel(previousStatus);
    if (reaped) status.activity({ tool: 'tunnel', outcome: 'ok', detail: `cleared a leftover cloudflared (pid ${reaped}) from the previous run` });
    tunnel.start();
  }

  // ---------- the loop: control file, status, probe, idle sessions ----------
  const closeSessions = (pred = () => true) => {
    for (const [id, s] of sessions) if (pred(s)) { sessions.delete(id); s.transport.close().catch(() => {}); }
  };

  const shutdown = async (why, code = 0) => {
    if (stopping) return;
    stopping = true;
    for (const timer of timers) clearInterval(timer);
    try { loopHist.disable(); } catch { /* not running */ }
    // 23/12: an Emergency STOP whose SIGTERM came before the tick had read it deletes the logins here too. Every other close keeps them.
    if (stopAtStart || control.stopPending()) wipeLogins();
    status.activity({ tool: 'shutdown', outcome: 'ok', detail: why });
    jobs.close();   // R2 F3 (8/12): kills every job, and a call still waiting starts none after this (tools.js recheckFor)
    closeSessions();
    computer.close();
    tunnel.stop();
    status.set({ online: false, remoteEnabled: false, terminalUntil: 0, terminalByClient: {}, clients: [], jobs: jobs.statusList(), shuttingDownAt: Date.now() });
    status.flush(true);
    // Review 2/12 of the panel (fund 15): the port goes NOW, right after the gateway has said it is off - not after the cleanup
    // below, which can take up to 30 s (`claude agents`/`claude stop` for the postbud). Before, a new gateway started in that
    // time died on «listen EADDRINUSE» and Remote fell back to off without a word. Everything is refused from here anyway: the
    // sessions are closed, remote access is off. close() shuts the listening socket at once; open connections end by themselves.
    listener.close();
    // EOF/SIGTERM is revocation too. Preserve an emergency STOP already written
    // by Swift; ordinary closure keeps saved OAuth credentials, as before.
    try {
      const published = remoteStopEpoch();
      if (published <= control.stopEpoch && why !== 'emergency STOP') publishStop();
      tools.bridge().observeStop();
      status.set({ stopEpochSeen: remoteStopEpoch() });
    } catch (e) { status.error('STOP', e.message); code = 1; }
    await Promise.all(postbudStarts.values());
    try {
      // also a chat an older postbud resumed after this run started (it only reported resumed_at)
      // one list for the adoption and the reap (each stop reads its own) - and none when there is nothing to adopt or stop, so
      // a close never waits for `claude agents` for nothing (the panel kills the gateway after 30 s)
      const t = Date.now();
      try {
        const q = tools.bridge();
        if (!reconciled || q.resumedSessions().length || q.ownedBackground().length) {
          const live = await freshClaudeSessions({ since: t }); if (!reconciled) adoptPrevious(live); else if (live) adoptResumed(q, live);
        }
      } catch (e) { status.error('postbud', e.message); }
      await reapBackground(tools.bridge(), { all: true, since: t });
    }
    catch (e) { status.error('postbud', e.message); code = 1; }
    status.flush(true);
    await new Promise(r => setTimeout(r, 300));
    process.exit(code);
  };

  const wipeLogins = () => {
    oauth.stop();
    // review #4/#9: STOP ends every event subscription, also those stored while events were switched off - and never throws here
    try { events.wipeAll(); } catch { /* the file goes below */ }
    try { removeFile(PATHS.events); } catch { /* none */ }
  };

  const emergencyStop = async () => {
    status.activity({ tool: 'STOP', outcome: 'ok', detail: 'emergency stop: credentials revoked, jobs killed, sessions closed' });
    wipeLogins();
    // Jobs, sessions and the tunnel go first; the rows are revoked by shutdown right after - a queue another process holds
    // may delay that bookkeeping, never a kill (review N2).
    status.set({ stopEpochSeen: control.stopEpoch });
    await shutdown('emergency STOP');
  };

  const applyControl = () => {
    for (const ev of control.poll()) {
      if (ev.type === 'stop') return emergencyStop();
      if (ev.type === 'remote-off') { closeSessions(); jobs.killAll('SIGTERM'); computer.close(); status.activity({ tool: 'remote', outcome: 'ok', detail: 'remote access switched off' }); }
      if (ev.type === 'remote-on') status.activity({ tool: 'remote', outcome: 'ok', detail: 'remote access switched on' });
      // #1289: a platform's switch-off stops that platform's jobs; the shared end (no clientId) stops all of them, as before
      if (ev.type === 'terminal-off') {
        for (const j of jobs.running()) if (ev.clientId === undefined || j.clientId === ev.clientId) jobs.cancel(j.id);
        status.activity({ tool: 'terminal', outcome: 'ok', detail: ev.clientId === undefined ? 'terminal access switched off' : `terminal access switched off for ${oauth.clientLabel(ev.clientId)}` });
      }
      if (ev.type === 'terminal-on') status.activity({ tool: 'terminal', outcome: 'ok', detail: `terminal access on${ev.clientId === undefined ? '' : ` for ${oauth.clientLabel(ev.clientId)}`} until ${terminalEnd(ev.until) ?? 'switched off'}` });
      if (ev.type === 'revoke') { oauth.revokeClient(ev.clientId); events.revokeClient(ev.clientId); closeSessions(s => s.clientId === ev.clientId); status.set({ clients: (status.s.clients || []).filter(c => c.clientId !== ev.clientId) }); status.flush(true); }
      // #1289 P2: «keep connected until I remove it» per platform (on: Touch ID in the panel; off: free and at once)
      if (ev.type === 'keep-on' && oauth.keepClient(ev.clientId, true)) { status.activity({ tool: 'connect', outcome: 'ok', detail: `connection kept for ${oauth.clientLabel(ev.clientId)} until removed on the Mac - it still ends after ${config.grantDays} days without use` }); status.flush(true); }
      if (ev.type === 'keep-off' && oauth.keepClient(ev.clientId, false)) { status.activity({ tool: 'connect', outcome: 'ok', detail: `connection for ${oauth.clientLabel(ev.clientId)} back to ${config.grantDays} days from its approval` }); status.flush(true); }
      if (ev.type === 'approve') oauth.approve(ev.requestId, ev.scopes);
      if (ev.type === 'deny') oauth.deny(ev.requestId);
      if (ev.type === 'unsigned') status.error('control', control.error);
    }
  };

  let probeBusy = false;
  const probe = async () => {
    if (probeBusy || !publicUrl || config.tunnel.mode === 'none') return;
    probeBusy = true;
    try {
      const j = await probePublic(publicUrl);
      if (j?.nonce === NONCE) status.set({ tunnel: { ...status.s.tunnel, lastProbeOkAt: Date.now() } });
    } catch { /* stays stale; online goes false after 45 s */ } finally { probeBusy = false; }
  };

  // ---------- step 0 (8/12): what holds the one thread, and for how long ----------
  // Measured on the live Remote: the gateway ran 23 hours and did not answer /healthz, its heartbeat or its public probe - and nothing
  // said WHICH timer held the thread (`sample` shows no JS names). Two instruments, both in status.json (no new dependency):
  //   loopDelayMaxMs / loopDelayP99Ms  the event loop's own delay over the last minute (perf_hooks.monitorEventLoopDelay, sampled
  //     every 20 ms; the figure includes those 20 ms: an idle gateway reads about 20-25). A gateway whose /healthz stands still
  //     for 12 s shows ~12000 here. It is read every tick, so a stall shows within a second after it ends.
  //   timerJobs  per heavy timer job: runs, ok (R7 BØR-3: rounds that did their work - the job's body returned true; a round that met
  //     the lock, threw, was stopped or had nothing to do is a run but not an ok), skipped (the previous run was still going), locked (a
  //     step met the queue's write lock and the round was left for the next tick), errors, active / maxActive (never above 1: singleFlight),
  //     lastMs / maxMs / totalMs (a run from start to end, with the hand-backs), maxBlockMs (the longest SLICE a job reported - the
  //     stretch without a hand-back inside sliced(); a step outside it, such as the attention's tail or the board's drawing, is not in it,
  //     and loopDelayMaxMs is the whole truth).
  // A job whose longest stretch is over SLOW_TICK_MS (500) says so once per job per 10 minutes in the activity log: «slow-tick <name> <ms>»
  // (R7 K4: the STRETCH decides, not the round's length - a long sliced round that hands the thread back often is the design, not a fault).
  const loopHist = monitorEventLoopDelay({ resolution: 20 });
  loopHist.enable();
  const loopWin = [];
  const loopDelay = (at) => {
    loopWin.push({ at, max: loopHist.max / 1e6, p99: loopHist.percentile(99) / 1e6 });
    loopHist.reset();
    while (loopWin.length && at - loopWin[0].at > 60_000) loopWin.shift();
    return { loopDelayMaxMs: Math.round(Math.max(...loopWin.map(w => w.max))), loopDelayP99Ms: Math.round(Math.max(...loopWin.map(w => w.p99))) };
  };
  const jobStats = {}, slowLogged = {};
  const SLOW_TICK_MS = 500, SLOW_TICK_EVERY_MS = 10 * 60_000;
  // A timer's heavy job: one run at a time (the next round finds it going and is skipped), counted and timed. `fn(slice, st)`:
  // `slice` is sliced()'s options (the hand-back's own measure, and stop at shutdown), `st` the job's own counters.
  const timerJob = (name, fn) => {
    const st = jobStats[name] = { runs: 0, ok: 0, skipped: 0, locked: 0, errors: 0, active: 0, maxActive: 0, lastMs: 0, maxMs: 0, totalMs: 0, maxBlockMs: 0 };
    const run = singleFlight(async () => {
      st.active++; st.maxActive = Math.max(st.maxActive, st.active);
      let block = 0, reported = false;
      const slice = { onSlice: (ms) => { reported = true; block = Math.max(block, ms); }, stop: () => stopping };
      const t0 = performance.now();
      try { if (await fn(slice, st) === true) st.ok++; }
      catch (e) { st.errors++; status.error(name, e.message); }   // the job's own handler said it already; this keeps a rejection from taking the gateway down
      finally {
        const ms = performance.now() - t0, stretch = reported ? block : ms;
        st.active--; st.runs++; st.lastMs = Math.round(ms); st.maxMs = Math.max(st.maxMs, st.lastMs); st.totalMs += st.lastMs; st.maxBlockMs = Math.max(st.maxBlockMs, Math.round(stretch));
        if (stretch > SLOW_TICK_MS && Date.now() - (slowLogged[name] || 0) > SLOW_TICK_EVERY_MS) {
          slowLogged[name] = Date.now();
          status.activity({ tool: 'slow-tick', outcome: 'ok', detail: `${name} ${Math.round(ms)} ms (longest stretch without a hand-back ${Math.round(stretch)} ms)` });
        }
      }
    });
    return async () => { if (stopping) return; if (await run() === SKIPPED) st.skipped++; };
  };
  // test runs only (CMCP_REMOTE_TEST=1): the two rounds whose interval was a literal, shortened so several heavy jobs fall due together
  const testInterval = (name, dflt, floor) => (process.env.CMCP_REMOTE_TEST === '1' && Number(process.env[name]) >= floor ? Number(process.env[name]) : dflt);

  let terminalWasOn = false, terminalLastUntil = 0;
  const tick = () => {
    if (stopping) return;
    try { applyControl(); } catch (e) { status.error('control', e.message); }
    if (stopping) return;
    if (stopUnrecorded) try { recordStop(false); } catch (e) { stopUnrecorded = false; status.error('STOP', e.message); }
    const now = Date.now();
    const on = control.terminalOn(now);
    // R8 (9/12) KAN 4: «expired» only when the end it last had did run out; an end taken away before it (the panel's «off», Remote
    // off, the last platform's connection ended - oauth.js endTerminal says which and why) is «ended»
    if (terminalWasOn && !on) { for (const j of jobs.running()) jobs.cancel(j.id); status.activity({ tool: 'terminal', outcome: 'ok', detail: terminalLastUntil <= now ? 'terminal access expired' : 'terminal access ended' }); }
    terminalWasOn = on;
    if (on) terminalLastUntil = control.terminalUntilFor();
    // #1289: a job runs only while ITS platform has Terminal access - one platform's end stops its jobs, never another's
    for (const j of jobs.running()) {
      if (j.cancelled || control.terminalOnFor(j.clientId, now)) continue;
      jobs.cancel(j.id);
      status.activity({ tool: 'terminal', outcome: 'ok', detail: `terminal access ended for ${oauth.clientLabel(j.clientId)} - job ${j.id} cancelled` });
    }
    const terminalClients = control.terminalClients(now);
    const tunnelOk = config.tunnel.mode === 'none' || now - (status.s.tunnel.lastProbeOkAt || 0) < 45_000;
    const counts = new Map();
    for (const s of sessions.values()) counts.set(s.clientId, (counts.get(s.clientId) || 0) + 1);
    // terminalUntil stays «any platform» for the readers on the Mac; terminalByClient and each client's terminalUntil say which
    status.set({ online: !!publicUrl && tunnelOk, remoteEnabled: control.remoteEnabled, terminalUntil: on ? control.terminalUntilFor() : 0,
      terminalByClient: Object.fromEntries(terminalClients.map(t => [t.clientId, t.until])), grantDays: config.grantDays,
      controlSeq: control.seq, stopEpochSeen: control.stopEpoch, controlError: control.error,
      tunnel: { ...status.s.tunnel, pid: tunnel.pid }, ...loopDelay(now), timerJobs: jobStats,
      clients: oauth.connectedClients(counts).map(c => ({ ...c, terminalUntil: control.terminalOnFor(c.clientId, now) ? control.terminalUntilFor(c.clientId) : 0 })),
      pending: oauth.pendingList(), jobs: jobs.statusList() });
    status.flush();
  };
  setTimeout(() => tools.refreshPermissions({ force: true }), 20_000).unref?.();   // macOS' verdict on the panel, once after start
  // R8 (9/12) KAN 3: the sweep in the same minute's round - a connection that ran out loses its Terminal access within a minute
  // (oauth.js sweep -> endTerminal), not only at the next token issued; a sweep that ended a connection saves tokens.json
  const sweepGrants = () => { try { if (oauth.sweep()) oauth.saveTokens(); } catch (e) { status.error('auth', e.message); } };
  const timers = [setInterval(tick, 400), setInterval(probe, 20_000),
    setInterval(() => { closeSessions(s => Date.now() - s.lastSeen > SESSION_IDLE_MS); sweepGrants(); }, testInterval('CMCP_SWEEP_MS', 60_000, 100))];
  if (events.enabled) timers.push(setInterval(() => events.pump().catch(e => status.error('events', e.message)), 3000));
  // 8/11 (#127): every open instruction is moved on by what can be measured (started / blocked), so a stuck one is reported
  // as a blocker instead of lying quietly in the queue. Read-only on chats; only the queue's own receipts are written.
  // 8/12: sliced (one delivery per step, the event loop going round between them), one sweep at a time, and a short wait for the write lock
  const lifecycleJob = timerJob('lifecycle', async (slice, st) => { const n = await tools.lifecycleSweepAsync(slice); if (n === null) { st.locked++; return false; } return n !== undefined; });
  timers.push(setInterval(() => { void lifecycleJob(); }, testInterval('CMCP_LIFECYCLE_MS', 15_000, 100)));
  // 9/11 (Atlas D3, #322): a task's delivery is mirrored to its card on the board (only when a task was sent; retries every 15 s)
  // 8/12 (R7 point 6): counted and timed like the others (single-flight was already taskSweep's own: `taskSweeping`); a failure is still logged as «task»
  const taskJob = timerJob('task', async (slice, st) => { try { await tools.taskSweep(); return true; } catch (e) { if (Bridge.isBusy(e)) { st.locked++; return false; } throw e; } });   // 9/12: a held write lock is the next round's (taskSweep writes through the timer's view)
  timers.push(setInterval(() => { void taskJob(); }, testInterval('CMCP_TASK_MS', 15_000, 100)));
  // 8/11 (#88): the postbud on demand - ON by default since #152 (state.js), config.json postbud.onDemand false turns it off. Claude closes idle background sessions
  // when memory is low (measured 09.59: "bg retire ... [low memory]"), and then nothing woke idle or closed chats. With this
  // on, the gateway starts the postbud again (the same `cli.js bridge postbud start`) when an approved instruction waits for
  // such a chat and no postbud has checked in for 90 s - at most every 5 minutes, never while remote access is off, and
  // never after the owner stopped it (`bridge postbud stop` leaves the marker postbud-off).
  let postbudTry = 0, postbudHold = 0, postbudChild = null, postbudHeldLogged = 0, postbudSettled = 0;
  // 9/12 (review R10 BØR 1): when bridge_send's own start met the queue's lock (fails closed, below), its reply says so - the round tries again
  let postbudDeferredAt = 0;
  // The CLI's outcome: the LAST line that is one («postbud …», or «a postbud for another queue …»), from its start, at most 400
  // characters. Before (25/11): a tail of 160, then 300, characters lost the start of the reason when the folder's path was long;
  // then «the last line» lost a reason on two lines, and a start that threw showed only «Node.js v22…» (re-read R5 4-A). No
  // outcome line at all (a crash outside the start): the output's tail, on one line, so the error still names itself.
  const outcomeLine = (out) => {
    const t = String(out).trim(), line = t.split('\n').reverse().find(l => /^(a )?postbud\b/.test(l));
    return line !== undefined ? line.slice(0, 400) : t.slice(-300).replace(/\s+/g, ' ');
  };
  const ATTENTION_MS = testInterval('CMCP_ATTENTION_MS', 10_000, 100);   // B11: the notification's own round - 60 s is the promise, 10 s + 1 s the path
  // K1 (#722): after a FAILED start the next try waits 5 min, not 90 s - also for a kick (S: the test-only scale above).
  // #152: also called right after a bridge_send (force) - then it does not wait for its 30-s round or the 90-s pause
  const postbudCheck = (force = false) => {
    // review K1 F3: never a second launcher while one runs (its stops and its wait for the first beat can take a while)
    if (!config.postbud.onDemand || stopping || postbudChild || remoteHold() || !control.remoteEnabled || !control.terminalOn() || (!force && Date.now() - postbudTry < 90_000 * S) || Date.now() - postbudTry < 20_000 * S || Date.now() < postbudHold) return false;   // review #5: Terminal off = start nothing
    try {
      // 30/11: an UNKNOWN list starts nothing - before, `(… || [])` read «not known» as «no postbud listed» and went on to start
      // one beside a postbud it could not see. Read after this gateway's last launch settled (postbudSettled): an older list
      // cannot show the postbud that launch started.
      const live = liveClaudeSessions({ fresh: true, since: postbudSettled });
      if (!live) return false;
      if (existsSync(join(DIR, 'postbud-off')) || (tools.bridge().postbudAlive() && tools.bridge().ownedBackground().some(r => r.kind === 'postbud' && live.some(l => sameOwned(r, l))))) return false;   // C+1: by C's own identity, not Claude's listed id
      const need = tools.wakeNeeded();
      if (!need.length) return false;
      // a test run never starts a real postbud unless it says so (it would serve the test queue from a real background session)
      if (process.env.CMCP_REMOTE_TEST === '1' && !process.env.CMCP_TEST_POSTBUD_CMD && process.env.CMCP_TEST_POSTBUD_REAL !== '1') return false;
      // K1 round 2 (F2): a postbud that never checks the queue is not replaced every 5 min without end. After 3 such starts
      // within the hour (since the last beat) the gateway holds until the oldest of them is an hour old - and says so once.
      const fails = tools.bridge().postbudFails(3600_000 * S);
      if (fails.length >= 3) {
        const until = fails[fails.length - 3] + 3600_000 * S;
        if (postbudHeldLogged !== until) {
          postbudHeldLogged = until;
          status.activity({ tool: 'postbud', outcome: 'error', detail: `start on demand HELD until ${new Date(until).toLocaleTimeString('en-GB')}: ${fails.length} starts within the hour did not check the queue (at most 3 an hour) - ${need.map(n => `#${n.delivery} (${n.chat})`).join(', ')} waited` });
        }
        return false;
      }
      const triedBefore = postbudTry;
      postbudTry = Date.now();
      const record = { sessionId: randomUUID(), claude: resolveClaude(), kind: 'postbud', launching: true, launchAt: Date.now() };
      if (!record.claude) throw new Error('Claude Code not found for the postbud');
      record.name = `computer-mcp-postbud-${record.sessionId}`;
      // 9/12 (R9 lock): the owner's record is written with the queue's short wait (quick), not its 5 s - the gateway's one thread would sit
      // through them while a hook holds the write lock (/healthz and the heartbeat stand still). A held lock fails CLOSED: nothing is started
      // in this round (no record, no process), the pause is not used up (postbudTry is back), and the next round tries again.
      const q = tools.bridge();
      try { q.quick(() => q.ownBackground(record)); }
      catch (e) { if (!Bridge.isBusy(e)) throw e; if (force) postbudDeferredAt = Date.now(); postbudTry = triedBefore; if (jobStats.postbud) jobStats.postbud.locked++; return false; }
      postbudSessions.push(record);
      status.set({ postbudSessions }); status.flush(true); // record identity BEFORE --bg can detach
      const cmd = process.env.CMCP_REMOTE_TEST === '1' && process.env.CMCP_TEST_POSTBUD_CMD ? [process.env.CMCP_TEST_POSTBUD_CMD]
        : [process.execPath, '--no-warnings', join(HERE, 'cli.js'), 'bridge', 'postbud', 'start', '--gateway-session', record.sessionId];   // K1: the log ends with the CLI's outcome, not node's SQLite warning
      const p = spawn(cmd[0], cmd.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
      postbudChild = p; const done = () => { if (postbudChild === p) postbudChild = null; }; p.once('error', done); p.once('close', done);
      postbudStarts.set(record.sessionId, new Promise(resolve => {
        let settled = false;
        // 9/12 (R9 lock): both writes with the queue's short wait; a held lock is waited out in the BACKGROUND (every 0.5 s, 60 tries, at a
        // shutdown with the plain wait) - never on the gateway's thread for 5 s, and never an uncaught throw in this event handler
        // (the plain write here ended the gateway when the lock was held past busy_timeout). The record stays `launching` until it
        // is written, as before; the 15-s round also gives the record Claude's real identity (recordIdentity).
        const writeKept = async (fn) => {
          const b = tools.bridge();
          for (let i = 0; ; i++) {
            try { return stopping ? fn(b) : b.quick(() => fn(b)); }
            catch (e) { if (!Bridge.isBusy(e) || stopping || i >= 60) throw e; await new Promise(r => setTimeout(r, 500)); }
          }
        };
        const finished = () => {
          if (settled) return; settled = true;
          (async () => {
            // C+1: Claude 2.1.322 lists the session under ANOTHER id than --session-id - it is found by the name C gave it (and
            // its folder, kind and start after the launch), and its record gets Claude's real session id and pid (recordIdentity)
            await writeKept(b => b.ownBackground({ ...record, launching: false }));
            postbudSettled = Date.now();
            // 30/11: Claude's real id and pid from a list read AFTER the launch (freshClaudeSessions) - awaited, never the loop
            const live = await freshClaudeSessions({ since: postbudSettled });
            try { await writeKept(b => recordIdentity(b, live)); } catch (e) { if (!Bridge.isBusy(e)) status.error('postbud', e.message); }   // a lock still held: the 15-s round does it
          })().catch(e => status.error('postbud', e.message)).finally(resolve);
        };
        p.once('error', finished); p.once('close', finished);
      }));
      let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
      p.on('error', (e) => status.error('postbud', e.message));
      p.on('exit', (code) => { postbudHold = code === 0 ? 0 : Date.now() + 5 * 60_000 * S;   // K1: the CLI exits non-zero when it neither started nor found a working postbud
        status.activity({ tool: 'postbud', outcome: code === 0 ? 'ok' : 'error',
          // Exit 0 also covers shutdown: only the CLI's explicit running line confirms an existing postbud.
          detail: `${code !== 0 ? 'start on demand FAILED (next try in 5 min)' : /postbud started in/.test(out) ? 'started on demand' : /^postbud already running\b/m.test(out) ? 'no start needed (a postbud checks the queue)' : 'no start confirmed (the gateway is shutting down)'} - ${need.map(n => `#${n.delivery} (${n.chat})`).join(', ')} waited: ${outcomeLine(out)}` }); });   // the CLI's outcome line (outcomeLine, above)
      return true;
    } catch (e) { status.error('postbud', e.message); return false; }
  };
  // true when a postbud start is under way for it (just now - by this kick or by the 30-s round a moment before)
  tools.rt.kickPostbud = () => postbudCheck(true) || !!postbudChild || Date.now() - postbudTry < 90_000;
  // R10 BØR 1: the kick just met the queue's lock - nothing started, and the gateway's own 30-s round tries again (its 90-s pause counts
  // from the last REAL try, so within about 2 min). bridge_send says that instead of «nothing can start it» (T3: the reply tells the truth)
  tools.rt.postbudDeferred = () => Date.now() - postbudDeferredAt < 120_000;
  const postbudJob = timerJob('postbud', async () => { postbudCheck(); return true; });   // 8/12: counted and timed (wakeNeeded reads every pending delivery)
  timers.push(setInterval(() => { void postbudJob(); }, Math.max(250, Number(process.env.CMCP_POSTBUD_CHECK_MS) || 30_000)));
  let reaping = false;
  timers.push(setInterval(async () => {
    if (stopping || reaping) return;
    reaping = true;
    try {
      if (leftover.size || !reconciled) {
        await previousCleanup(false, 60_000);
        if (!leftover.size) status.activity({ tool: 'postbud', outcome: 'ok', detail: "previous run's background sessions stopped" });
      } else await reapBackground(tools.bridge().timerView(), { waitMs: 60_000 });
    } catch (e) { if (!e.quiet && !(e.busy ?? Bridge.isBusy(e))) status.error('postbud', e.message); }   // K1: a listing without a process is reported once, not every 15 s; 9/12: a held write lock is the next round's
    finally { reaping = false; }
  }, testInterval('CMCP_REAP_MS', 15_000, 100)));
  // 8/11 (#82/#92): the control board on the EXISTING whiteboard - the queue's state on the board "Kontrolcenter", redrawn
  // when it changes. Local only; never another board, never what the TV shows. Off with config.json whiteboard.controlBoard false.
  const board = new ControlBoard({ whiteboard });
  const boardTick = async (slice = {}) => {
    if (!config.whiteboard.controlBoard || stopping || !control.remoteEnabled) return;
    // a test run never draws on the real whiteboard: only on one it was given (CMCP_WHITEBOARD_DIR)
    if (process.env.CMCP_REMOTE_TEST === '1' && !process.env.CMCP_WHITEBOARD_DIR) return;
    try { whiteboard.svc(); } catch { return; }              // the whiteboard service is not running: nothing to draw on
    try {
      // 8/12: the waiting list in slices; the model's own reads take no write transaction (readOnly: a timer that only DRAWS must not
      // wait for a hook's write lock on the gateway's one thread) and a short wait; a lock that is held skips this round
      // 9/12: the model too in slices (one generator, control-board.js: the agents, the queue's line and each item of it, the columns, each delivery) - it was one
      // stretch of 100-176 ms CPU on the 2 000-pending queue; every step with the short wait (Bridge#quick), never held across a hand-back
      const waiting = await tools.waitingDeliveriesAsync(slice);
      if (stopping) return;
      const b = tools.bridge();
      const model = await boardModelAsync({ bridge: b, live: liveClaudeSessions(), waiting, permissions: status.s.permissions, readOnly: true,
        terminalUntil: control.terminalOn() ? control.terminalUntilFor() : 0, loginsWaiting: oauth.pendingList().length,
        terminalWho: control.terminalClients().map(t => ({ label: oauth.clientLabel(t.clientId), until: t.until })) }, { ...slice, around: (step) => b.quick(step) });
      if (stopping || !model) return;                          // a stopped run returns nothing (sliced): draw nothing
      const r = await board.draw(model);
      if (r.changed) status.activity({ tool: 'control-board', outcome: 'ok', detail: `Kontrolcenter redrawn (${r.created} new, ${r.updated} changed)` });
      return true;
    } catch (e) { if (Bridge.isBusy(e)) return false; status.error('control-board', e.message); return false; }
  };
  const boardJob = timerJob('board', async (slice) => boardTick(slice));
  timers.push(setInterval(() => { void boardJob(); }, Math.max(250, Number(process.env.CMCP_BOARD_MS) || 60_000)));
  setTimeout(() => { void boardJob(); }, 5000).unref?.();
  // #470 (with the board's #469): the agents' status on the whiteboard. chatOverview - the ONE computation ChatGPT's
  // bridge_overview also uses - is SENT to the service (POST /api/display/agents, its secret, Mac only): a change at the next
  // 30-s round (not after the heartbeat), and at least every 60 s as a heartbeat (the board greys its cards after 2 min without
  // one). It reuses a process list another reader fetched in the last 30 s (maxAgeMs), else lists once - at most every 30 s,
  // and never while the board is down (agentsSender asks for the service first). The takeover scan is reused for 10 min.
  // A refused or failed send is logged with its reason (T-L), never swallowed. Off with config.json whiteboard.agents false.
  const AGENTS_MS = Math.max(250, Number(process.env.CMCP_AGENTS_MS) || 30_000), AGENTS_BEAT_MS = Math.max(AGENTS_MS, Number(process.env.CMCP_AGENTS_BEAT_MS) || 60_000);
  // B9: the chats the bridge does not know come from bridge_discover's list - read again once a minute (~40 ms warm, 18/11);
  // their conversation file times are read every round. A failed read keeps the last list and is logged.
  let succ = { at: 0, fn: () => null }, disc = { at: 0, list: [] };
  let agentsSlice = { stop: () => stopping };   // 8/12: the running agents job's slice options (timerJob sets them) - the model runs in slices
  // 30/11: the model awaits a list read within the last AGENTS_MS (as the old synchronous read gave it) - never the event loop
  const sendAgents = agentsSender({ whiteboard, status, beatMs: AGENTS_BEAT_MS, model: async () => {
    if (Date.now() - succ.at > 10 * 60_000) succ = { at: Date.now(), fn: successorsFrom() };
    if (Date.now() - disc.at > Math.max(AGENTS_MS, 60_000)) {
      try { disc = { at: Date.now(), list: discover({ limit: DISCOVER_LIMIT }) }; } catch (e) { disc = { ...disc, at: Date.now() }; status.error('agents', `discover: ${e.message}`); }
    }
    const live = await freshClaudeSessions({ maxAgeMs: AGENTS_MS });
    return chatOverviewAsync({ db: tools.bridge().db, live, successorOf: succ.fn, absolute: true, discovered: disc.list }, agentsSlice);
  } });
  const agentsTick = async () => {
    if (config.whiteboard?.agents === false || stopping || !control.remoteEnabled) return;
    if (process.env.CMCP_REMOTE_TEST === '1' && !process.env.CMCP_WHITEBOARD_DIR) return;   // a test run sends only to its own board
    return await sendAgents();
  };
  const agentsJob = timerJob('agents', async (slice) => { agentsSlice = slice; const r = await agentsTick(); return !!r && (r.sent === true || r.why === 'unchanged'); });
  timers.push(setInterval(() => { void agentsJob(); }, AGENTS_MS));
  setTimeout(() => { void agentsJob(); }, 6000).unref?.();
  tools.rt.agentsTick = agentsTick;                        // tests and the on-change kick
  // B11 (masterplan v7 A3/A7: «du får besked, når et punkt kræver dig», within 60 s): every 10 s, what in the queue needs ejeren
  // (attentionOf: only chatOverview's «KRÆVER DIG», the chat's name and one line) goes into status.json `attention`; the panel
  // reads status.json every second and announces each NEW one once (RequestNotifier, PROTOCOL.md §4). Read-only on the queue.
  // It reuses a process list another reader fetched in the last 30 s (the board and the sweep list too), else lists once.
  // review B11 F8: a failure that lasts is logged once, and again only when it changes (not 8.640 lines a day in activity.jsonl)
  let attentionErr = null;
  // 0.5.5 (the panel simplification, question 2): an open chat the bridge does NOT know that waits for the owner in its own window
  // (or hangs) is announced too - the chats ChatGPT's not_registered says «heraf N kræver dig» about (overview.js outsideBridge, on
  // chatOverview with the same `discovered` list the board reads, at most once a minute, shared with it). A failed read keeps the
  // last list and is logged, as the board's.
  const discoveredNow = () => {
    if (Date.now() - disc.at > 60_000) {
      try { disc = { at: Date.now(), list: discover({ limit: DISCOVER_LIMIT }) }; } catch (e) { disc = { ...disc, at: Date.now() }; status.error('agents', `discover: ${e.message}`); }
    }
    return disc.list;
  };
  // 8/12: sliced (one chat per step), and one round at a time - a round that is still going when the next falls due is skipped
  const attentionTick = async (slice = {}) => {
    if (stopping) return;
    try {
      const db = tools.bridge().db, live = liveClaudeSessions({ maxAgeMs: 30_000 });
      const m = await chatOverviewAsync({ db, live, discovered: discoveredNow() }, slice);
      if (stopping || !m) return;
      const attention = attentionOf(m, { outside: outsideBridge(m, undefined, { db, live }) });
      // written at the first round too (also empty), so the panel - and a test - can see the round has run
      if (status.s.attention === undefined || JSON.stringify(attention) !== JSON.stringify(status.s.attention)) { status.set({ attention }); status.flush(); }
      attentionErr = null;
      return true;
    } catch (e) { if (e.message !== attentionErr) { attentionErr = e.message; status.error('attention', e.message); } return false; }
  };
  const attentionJob = timerJob('attention', async (slice) => attentionTick(slice));
  timers.push(setInterval(() => { void attentionJob(); }, ATTENTION_MS));
  setTimeout(() => { void attentionJob(); }, 1000).unref?.();
  setTimeout(probe, 4000);
  closeReady = shutdown;
  if (earlyClose) void shutdown(earlyClose);
  else tick();

  // R18 2a: and a `claude agents` read in flight - it would run on with ppid 1
  process.on('exit', () => { jobs.killAll('SIGKILL'); try { process.kill(tunnel.pid, 'SIGKILL'); } catch { /* none */ } stopAgentsReader(); });

  status.activity({ tool: 'start', outcome: 'ok', detail: `gateway ${VERSION} on 127.0.0.1:${port}, tunnel ${config.tunnel.mode}` });
  return { port, nonce: NONCE, status, control, oauth, jobs, sessions, shutdown, timers, events, url: () => publicUrl, paths: PATHS };
}
