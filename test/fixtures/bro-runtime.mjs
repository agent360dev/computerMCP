// Resources owned by the bridge mutation tests. Every child gets its own process
// group; exit, SIGINT, SIGTERM and SIGHUP kill those groups before removing files.
import childProcess from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire, syncBuiltinESMExports } from 'node:module';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function until(fn, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(50); }
  return null;
}
export function testRuntime(prefix, { isolate = true } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const groups = new Set(), cleanup = [];
  // The Python supervisor can also reap these groups if a sync child keeps this
  // process from handling a signal before its timeout. Never accept an external file.
  const groupsFile = process.env.BRO_TEST_GROUPS || join(root, 'groups');
  if (!groupsFile.startsWith(realpathSync(tmpdir()) + '/')) throw new Error('group registry must be under TMPDIR');
  process.env.BRO_TEST_GROUPS = groupsFile;
  const ownGroup = pid => { groups.add(pid); appendFileSync(groupsFile, `${pid}\n`); };
  let closed = false;
  const kill = (pid, signal = 'SIGKILL') => { try { process.kill(-pid, signal); } catch (e) { if (e.code !== 'ESRCH') throw e; } };
  const close = () => {
    if (closed) return;
    closed = true;
    for (const fn of cleanup.reverse()) { try { fn(); } catch { /* finish the other resources */ } }
    if (existsSync(groupsFile)) for (const pid of readFileSync(groupsFile, 'utf8').trim().split('\n').map(Number)) {
      if (Number.isInteger(pid) && pid > 1) groups.add(pid);
    }
    for (const pid of groups) { try { kill(pid); } catch { /* finish the other resources */ } }
    rmSync(root, { recursive: true, force: true });
  };
  process.prependListener('exit', close);
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    process.prependListener(signal, () => { close(); process.exit(code); });
  }
  const dirs = Object.fromEntries(['home', 'remote', 'state', 'bin', 'postbud', 'projects', 'codex', 'wb', 'proj'].map(k => [k, join(root, k)]));
  for (const d of Object.values(dirs)) mkdirSync(d);
  if (isolate) {
    for (const key of Object.keys(process.env)) if (/^(CMCP_|CLAUDE_CODE_|CLAUDECODE$|NODE_OPTIONS$|STOP_E2E_ROOT$)/.test(key)) delete process.env[key];
    const shim = join(ROOT, 'test/remote-stop-isolation.cjs');
    writeFileSync(join(root, 'stop-e2e-fixture'), 'bridge mutation test');
    writeFileSync(join(dirs.bin, 'claude'), '#!/bin/sh\nif [ "$1" = agents ]; then echo "[]"; exit 0; fi\nexit 99\n', { mode: 0o755 });
    Object.assign(process.env, { CMCP_REMOTE_DIR: dirs.remote, CMCP_STATE_DIR: dirs.state, CMCP_WHITEBOARD_DIR: dirs.wb,
      CMCP_CLAUDE_PROJECTS: dirs.projects, CMCP_CODEX_SESSIONS: dirs.codex, CMCP_POSTBUD_DIR: dirs.postbud,
      CMCP_CLAUDE_BIN: join(dirs.bin, 'claude'), CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0', CMCP_STATUS_IKON: '0',
      CMCP_MONITOR_NOTIFY: '0', STOP_E2E_ROOT: root, NODE_OPTIONS: `--require ${JSON.stringify(shim)}`,
      PATH: `${dirs.bin}:${dirname(process.execPath)}:/usr/bin:/bin` });
    createRequire(import.meta.url)(shim);
  }
  const spawn = (file, args, options = {}, implementation = childProcess.spawn) => {
    const child = implementation(file, args, { ...options, detached: true });
    if (child.pid) ownGroup(child.pid);
    return child;
  };
  return { root, dirs, close, groupsFile, defer: fn => cleanup.push(fn), ownGroup,
    temp: prefix => mkdtempSync(join(root, prefix)),
    spawn,
    groupSpawns(fn) {
      const original = childProcess.spawn;
      childProcess.spawn = (file, args, options) => spawn(file, args, options, original);
      syncBuiltinESMExports();
      try { return fn(); } finally { childProcess.spawn = original; syncBuiltinESMExports(); }
    },
    async stop(child) {
      if (!child?.pid) return;
      kill(child.pid, 'SIGTERM');
      await until(() => child.exitCode !== null || child.signalCode !== null, 5000);
      kill(child.pid);
      await until(() => child.exitCode !== null || child.signalCode !== null, 1000);
      groups.delete(child.pid);
    },
  };
}

// Same registration, PKCE and signed approval as remote-bridge.mjs. The callback
// identifies ChatGPT; it is parsed locally and is never contacted.
export async function connectMcp(base, { PATHS, readJSON, approve }) {
  const { randomBytes, createHash } = await import('node:crypto');
  const sdk = p => import(join(ROOT, 'mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm', p));
  const { Client } = await sdk('client/index.js');
  const { StreamableHTTPClientTransport } = await sdk('client/streamableHttp.js');
  const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const reg = await (await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: [redirect_uri] }) })).json();
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = await (await fetch(`${base}/authorize?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id,
    redirect_uri, code_challenge: challenge, code_challenge_method: 'S256', state: 'bridge-test' }))).text();
  const wait = JSON.parse(page.match(/var u=("[^"]+")/)[1]);
  const pending = await until(() => (readJSON(PATHS.status)?.pending || []).find(p => p.clientId === reg.client_id));
  if (!pending) throw new Error('OAuth approval was not requested');
  approve(pending.requestId);
  const location = await until(async () => (await (await fetch(base + wait)).json()).location);
  if (!location) throw new Error('OAuth approval did not finish');
  const token = await (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(location).searchParams.get('code'), code_verifier: verifier,
      redirect_uri, client_id: reg.client_id, client_secret: reg.client_secret }) })).json();
  if (!token.access_token) throw new Error('OAuth token missing');
  const client = new Client({ name: 'chatgpt-bridge-test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token.access_token}` } } }));
  return { client, async call(name, args = {}) {
    const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000 });
    const text = r.content.map(c => c.text || '').join('\n');
    if (r.isError) throw new Error(`${name} refused: ${text}`);
    return text;
  } };
}
