// From the independent review of purge-kaede (10cb413, B1 - red there): compiles the panel's own sources (CMCP_PANEL_SOURCES
// or this checkout's) + rv-touchid-binding-harness.swift with -D CMCP_PURGE_HARNESS and a stand-in board (as
// test/remote-panel-purge.mjs does). The person starts deleting A; while A's Touch ID prompt is open they close the sheet,
// open «Papirkurv…» again and try B; then A's prompt is answered YES and any prompt for B NO. Measured:
//   B2 B is never deleted (its own prompt said NO; the YES was given to the prompt that named A)
//   B3 the reopened sheet still holds A's deletion (nothing reset it), so no second prompt opens while A's is open
//   B4 A's own YES deletes A - and only A
// Sandbox: $TMPDIR, port 0, own pids only.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

process.env.CMCP_LANGUAGE = 'da';   // #1199 D1: this test reads the panel's Danish texts (English: test/i18n-panel.mjs)
const W = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(W, 'remote-panel', 'Sources');
const HERE = join(W, 'test');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'rv-bind-')));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 500) : ''}`); if (!c) fails.push(l); };
const arch = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`;
const W1 = join(BASE, 'wb'), REM = join(BASE, 'remote'), FAKE = join(BASE, 'fake'), OUT = join(BASE, 'fake-out');
for (const d of [W1, REM, FAKE, OUT]) mkdirSync(d, { recursive: true });
writeFileSync(join(W1, 'purge-chain-fixture'), '');
const NAME = 'Tavle A';
writeFileSync(join(FAKE, 'main.js'), `import http from 'node:http'; import { writeFileSync, appendFileSync } from 'node:fs'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const D = process.env.CMCP_WHITEBOARD_DIR, O = process.env.FAKE_OUT, HERE = dirname(fileURLToPath(import.meta.url));
let key = null, buf = '', got = false;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { if (got) return; buf += d; const i = buf.indexOf('\\n'); if (i < 0) return; got = true; const l = buf.slice(0, i); if (/^[0-9a-f]{64}$/.test(l)) key = l; });
const boards = [{ id: 'b_0123456789ab', name: ${JSON.stringify(NAME)}, deletedAt: Date.now() - 60000 }, { id: 'b_aaaaaaaaaaaa', name: 'Anden tavle', deletedAt: Date.now() - 120000 }];
const log = (e) => appendFileSync(join(O, 'requests.jsonl'), JSON.stringify(e) + '\\n');
const srv = http.createServer((q, r) => { let body = ''; q.on('data', (d) => { body += d; }); q.on('end', () => {
  const ok = !!key && (q.headers.authorization || '') === 'Bearer ' + key;
  const send = (n, o) => { log({ method: q.method, path: q.url, ok, body: q.method === 'POST' ? body : null, status: n }); r.writeHead(n, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (!ok) return send(403, { error: 'no' });
  if (q.url === '/api/purge/trash' && q.method === 'GET') return send(200, { boards });
  const m = q.url.match(/^\\/api\\/purge\\/(b_[0-9a-f]{12})$/); if (!m || q.method !== 'POST') return send(404, {});
  const i = boards.findIndex((b) => b.id === m[1]); if (i < 0) return send(404, {});
  let c; try { c = JSON.parse(body).confirm; } catch { c = undefined; }
  if (c !== boards[i].name) return send(400, {});
  const [gone] = boards.splice(i, 1); return send(200, { deleted: gone.name }); }); });
srv.listen(0, '127.0.0.1', () => { const port = srv.address().port;
  const beat = () => writeFileSync(join(D, 'status.json'), JSON.stringify({ v: 1, pid: process.pid, code: HERE, heartbeatAt: Date.now(), port }));
  beat(); setInterval(beat, 500); });
process.on('SIGTERM', () => process.exit(0));
setTimeout(() => process.exit(3), 90000);
`);
const plist = join(BASE, 'Info.plist'), x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.rv.bind</string><key>CMCPNode</key><string>${x(process.execPath)}</string><key>CMCPWhiteboardScript</key><string>${x(join(FAKE, 'main.js'))}</string></dict></plist>\n`);
let pid = 0;
try {
  const H = join(BASE, 'bind');
  execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', arch, '-module-cache-path', join(BASE, 'cache'), '-D', 'CMCP_PURGE_HARNESS',
    '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist, '-o', H,
    ...['Control.swift', 'Panel.swift', 'ApprovalLogic.swift', 'TerminalLogic.swift', 'Whiteboard.swift', 'PurgeLogic.swift', 'I18n.swift', 'GatewayStartLogic.swift', 'ConnLogic.swift'].filter(f => !['GatewayStartLogic.swift', 'ConnLogic.swift'].includes(f) || readdirSync(SRC).includes(f)).map(f => join(SRC, f)), join(HERE, 'rv-touchid-binding-harness.swift')],
    { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });
  const run = spawnSync(H, [], { encoding: 'utf8', timeout: 90_000, env: { ...process.env, CMCP_WHITEBOARD_DIR: W1, CMCP_REMOTE_DIR: REM, FAKE_OUT: OUT, CMCP_PANEL_PROBE: '' } });
  let C = {}; try { C = JSON.parse((run.stdout || '').trim().split('\n').pop()); } catch { /* */ }
  pid = C.pid || 0;
  let reqs = []; try { reqs = readFileSync(join(OUT, 'requests.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { /* */ }
  const posts = reqs.filter(r => r.method === 'POST');
  console.log('INFO reasons', JSON.stringify(C.reasons), '· step', C.step, '· posts', JSON.stringify(posts));
  check('B0 the harness ran', run.status === 0 && !C.error && Array.isArray(C.reasons) && C.reasons.length >= 1, `exit ${run.status} · ${C.error || ''} · ${(run.stderr || '').slice(-300)}`);
  check('B1 Touch ID was asked first for A; a later prompt, if any, named B', C.reasons?.[0]?.includes(`«${NAME}»`) && (C.reasons.length < 2 || C.reasons[1].includes('«Anden tavle»')), JSON.stringify(C.reasons));
  // the property under review: a YES to A's prompt must never delete B, and B's prompt said NO
  check('B2 no POST for B (its own Touch ID prompt said NO; the YES was given to the prompt that named A)', !posts.some(p => p.path === '/api/purge/b_aaaaaaaaaaaa'), JSON.stringify(posts));
  check('B3 reopening «Papirkurv…» kept A\'s deletion under way: no second Touch ID prompt while A\'s was open', C.reasons?.length === 1, JSON.stringify(C.reasons));
  check('B4 A\'s own YES deleted A, and only A, and the sheet says so', posts.length === 1 && posts[0].path === '/api/purge/b_0123456789ab' && posts[0].status === 200 && C.step === `done: «${NAME}» er slettet permanent.`, `${JSON.stringify(posts)} · ${C.step}`);
} catch (e) { check('no exception', false, e.stack); }
finally {
  try { for (const f of readdirSync(OUT)) { /* */ } if (pid) process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  try { rmSync(BASE, { recursive: true, force: true }); } catch { /* */ }
}
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
