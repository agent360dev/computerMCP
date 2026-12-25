// B1 + #1200: staging's live-like run (mcp-server/remote/staging-run.mjs probe) on THIS checkout with a REAL whiteboard release.
// The whiteboard is installed separately and is not in the checkout: the probe gives the checkout's own starter
// (mcp-server/remote/whiteboard-starter/main.js) a release folder, on the test ports 47396 (the board) and 47397 (the gateway).
//
//   TAVLE_RELEASE=<a release folder: SHA + ROEGTEST_OK + whiteboard/server/main.js + whiteboard/node_modules> \
//     node --no-warnings test/remote-staging-probe-release.mjs
//
// Taken as test/remote-tavle-mcp.mjs takes it: never the live board (a release under ~/.local/share/warroom is refused; staging
// hands this test a clone), everything the run writes in $TMPDIR. Without TAVLE_RELEASE nothing here can be measured:
// «SPRUNGET OVER», exit 2 (never counted as passed). The same probe WITHOUT a whiteboard is test/remote-staging.mjs S8.
//   P1 green: the starter runs the release - /healthz on 47396 is our own service and says the release's SHA, its code runs from
//      the release (never from the checkout), the gateway on 47397 says this commit, and MCP answers through the gateway to the
//      board (tools/list with whiteboard_list, whiteboard_list itself); the record says which release was measured
//   P2 a release that lies inside the folder the probe is told is the live one is refused: the whiteboard half is «not measured»
//      (said in the record), the starter starts nothing, and the gateway answers «not installed» - still a green probe
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUNNER = process.env.CMCP_STAGING_RUNNER || join(ROOT, 'mcp-server', 'remote', 'staging-run.mjs');   // a mutation run points this at a copy
const REL = process.env.TAVLE_RELEASE;
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 500) : ''}`); if (!c) fails.push(l); };
const real = (p) => { try { return realpathSync(p); } catch { return p; } };

// ---------- never the live board ----------
if (!REL || !existsSync(join(REL, 'whiteboard', 'server', 'main.js'))) { console.log('SPRUNGET OVER: TAVLE_RELEASE skal pege på en tavle-mappe med whiteboard/server/main.js og whiteboard/node_modules'); process.exit(2); }
const LIVE_CODE = real(join(homedir(), '.local', 'share', 'warroom'));
if (real(REL).startsWith(LIVE_CODE + '/') || real(REL) === LIVE_CODE) { console.log('AFVIST: TAVLE_RELEASE er den levende tavle - prøven kører kun mod en kopi'); process.exit(2); }
if (real(tmpdir()).startsWith(real(join(homedir(), '.local')))) { console.log('AFVIST: TMPDIR ligger under ~/.local'); process.exit(2); }
if (!existsSync(join(ROOT, 'mcp-server', 'node_modules', '@modelcontextprotocol'))) { console.log('SPRUNGET OVER: this checkout has no mcp-server/node_modules - the probe cannot start the gateway'); process.exit(2); }
const SHA = (() => { try { return readFileSync(join(REL, 'SHA'), 'utf8').trim(); } catch { return ''; } })();
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'pst-rel-')));
const HEAD = execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
console.log(`tavle ${SHA ? SHA.slice(0, 12) : '(ingen SHA)'} fra ${REL} · commit ${HEAD.slice(0, 12)}`);

const probe = (name, env) => {
  const dir = join(BASE, name); mkdirSync(dir, { recursive: true });
  const e = { ...process.env, TMPDIR: join(BASE, 'tmp') + '/', CMCP_WARROOM_BASE: join(BASE, 'no-warroom'), ...env };
  mkdirSync(join(BASE, 'tmp'), { recursive: true });
  const r = spawnSync(process.execPath, ['--no-warnings', RUNNER, 'probe', ROOT, HEAD, dir, join(dir, 'probe.json')], { encoding: 'utf8', timeout: 600_000, env: e });
  let j = null; try { j = JSON.parse(readFileSync(join(dir, 'probe.json'), 'utf8')); } catch { /* none */ }
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, j };
};
// the test ports are shared with other chats' tests: a probe that met a port held by a process that is not ours measured
// nothing - said as SPRUNGET OVER, never as passed
const foreignSkip = (what, p) => console.log(`SPRUNGET OVER: 1 tjek (${what}: a test port was held by another process - ${(p.j?.checks || []).filter(c => !c.ok).map(c => c.detail).join(' | ').slice(0, 300)})`);

// ---------- P1 ----------
const p1 = probe('p1', { TAVLE_RELEASE: REL });
const ck = (p, re) => p.j?.checks?.find(c => re.test(c.label));
if (p1.j?.foreign) foreignSkip('P1 the probe with a real release', p1);
else {
  check(`P1 the probe with a real release: green - the starter of this checkout runs it, /healthz on 47396 is our own service and says its SHA ${SHA.slice(0, 12)}`,
    p1.code === 0 && p1.j?.ok === true && /^[0-9a-f]{40}$/.test(SHA) && ck(p1, /answers \/healthz on 47396, as our own service/)?.ok && ck(p1, /healthz says sha/)?.ok && ck(p1, /healthz says sha/).label.includes(SHA.slice(0, 12)), p1.out.slice(-1200));
  check('P1 ...its code runs from the release, never from the checkout (the service\'s own command line, and the starter\'s record «release»)', ck(p1, /code runs from the release/)?.ok === true, JSON.stringify(ck(p1, /code runs from the release/)));
  check(`P1 ...the gateway on 47397 says this commit ${HEAD.slice(0, 12)}, and MCP answers through it to the board: tools/list with whiteboard_list, and whiteboard_list itself`,
    ck(p1, /says commit/)?.ok && ck(p1, /tools\/list is answered, with projects_list and whiteboard_list/)?.ok && ck(p1, /projects_list is answered/)?.ok && ck(p1, /whiteboard_list is answered \(through/)?.ok && ck(p1, /cleanup/)?.ok,
    JSON.stringify((p1.j?.checks || []).filter(c => !c.ok)));
  check('P1 ...and the record says which release was measured - never «not measured», never the «not installed» answer',
    new RegExp(`^measured with release ${SHA.slice(0, 12)} `).test(p1.j?.whiteboard || '') && /^whiteboard: measured with release /m.test(p1.out) && !ck(p1, /starter starts nothing/) && !ck(p1, /«not installed»/), p1.j?.whiteboard);
}

// ---------- P2 ----------
const p2 = probe('p2', { TAVLE_RELEASE: REL, CMCP_WARROOM_BASE: dirname(real(REL)) });   // «the live folder» is the release's own parent
if (p2.j?.foreign) foreignSkip('P2 a release inside the live folder', p2);
else check('P2 a release inside the folder named as the live one is refused: «not measured» with why, the starter starts nothing, whiteboard_list is «not installed» - and the probe is still green',
  p2.code === 0 && p2.j?.ok === true && /^not measured: TAVLE_RELEASE is the live whiteboard folder/.test(p2.j.whiteboard || '') && ck(p2, /starter starts nothing/)?.ok && ck(p2, /whiteboard_list is answered «not installed»/)?.ok
  && !ck(p2, /healthz says sha/), `${p2.j?.whiteboard} · ${p2.out.slice(-600)}`);

console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
