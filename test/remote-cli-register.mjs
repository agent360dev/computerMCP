// 0.5.1 (26/11-2026): `cli.js bridge register` never sets a chat's wait by accident. Found 26/11: every register from the
// CLI gave 20 minutes (Bridge.register's default), so the stop hook held a chat 20 minutes after each turn - also when the
// register was only meant to fix its label - while bridge_register, the tool, defaults to 0.
//   R1 new-gets-0          a new chat without --wait waits 0 minutes
//   R2 wait-sets           --wait 5 gives 5, and «--wait 5» is not part of the label
//   R3 re-register-keeps   registering a registered chat again without --wait keeps its wait (and its label, when none is given)
//   R4 relabel-keeps-wait  a new label keeps the wait and the supersedes link
//   R5 bad-wait-refused    --wait 56, --wait -1, --wait x and a missing value: exit 2, and nothing is written
// Isolated: temp CMCP_REMOTE_DIR / CMCP_STATE_DIR / HOME and CMCP_CLAUDE_PROJECTS; no gateway, no port, no model.
//   node --no-warnings test/remote-cli-register.mjs
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
await import(join(ROOT, 'test', 'egen-tilstand.mjs'));
const TMP = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'cli-register-')));
const D = { home: join(TMP, 'home'), remote: join(TMP, 'remote'), state: join(TMP, 'state'), projects: join(TMP, 'projects') };
for (const d of Object.values(D)) mkdirSync(d, { recursive: true });
for (const k of Object.keys(process.env)) if (/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: D.home, CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_CLAUDE_PROJECTS: D.projects,
  CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0', CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CMCP_LANGUAGE: 'en' });
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 240) : ''}`); if (!c) fails.push(l); };
const done = (code) => { if (process.env.KEEP_TMP !== '1') rmSync(TMP, { recursive: true, force: true }); process.exit(code); };

const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
const cli = (...a) => spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'mcp-server', 'remote', 'cli.js'), 'bridge', 'register', ...a],
  { encoding: 'utf8', env: process.env, timeout: 30_000 });
const row = (id) => new Bridge().session(id);

try {
  // R1
  const A = randomUUID();
  const r1 = cli('claude', A, 'Chat', 'A');
  check('R1 new-gets-0: a new chat without --wait waits 0 minutes', r1.status === 0 && row(A)?.wait_minutes === 0 && row(A)?.label === 'Chat A',
    `exit ${r1.status} · ${JSON.stringify(row(A) && { w: row(A).wait_minutes, l: row(A).label })} · ${r1.stdout.trim()}`);
  check('R1 ...and it says so', /waits 0 min after each turn/.test(r1.stdout), r1.stdout.trim());

  // R2
  const B = randomUUID();
  const r2 = cli('claude', B, 'Chat', 'B', '--wait', '5');
  check('R2 wait-sets: --wait 5 gives 5', r2.status === 0 && row(B)?.wait_minutes === 5, `exit ${r2.status} · ${row(B)?.wait_minutes}`);
  check('R2 ...and «--wait 5» is not part of the label', row(B)?.label === 'Chat B', JSON.stringify(row(B)?.label));
  const B2 = randomUUID();
  const r2b = cli('claude', B2, '--wait', '0', 'Chat', 'B2');
  check('R2 ...also with --wait before the label', r2b.status === 0 && row(B2)?.wait_minutes === 0 && row(B2)?.label === 'Chat B2', JSON.stringify(row(B2) && { w: row(B2).wait_minutes, l: row(B2).label }));

  // R3
  const r3 = cli('claude', B);
  check('R3 re-register-keeps: again without --wait keeps the wait (5, not 20 or 0)', r3.status === 0 && row(B)?.wait_minutes === 5, `exit ${r3.status} · ${row(B)?.wait_minutes}`);
  check('R3 ...and keeps the label when none is given', row(B)?.label === 'Chat B', JSON.stringify(row(B)?.label));

  // R4
  const C = randomUUID(), OLD = randomUUID();
  new Bridge().register({ agent: 'claude', sessionId: C, label: 'Wrong name', waitMinutes: 0, supersedes: OLD });
  const r4 = cli('claude', C, 'Right', 'name');
  check('R4 relabel-keeps-wait: a new label keeps wait 0 and the supersedes link', r4.status === 0 && row(C)?.label === 'Right name' && row(C)?.wait_minutes === 0 && row(C)?.supersedes === OLD,
    JSON.stringify(row(C) && { l: row(C).label, w: row(C).wait_minutes, s: row(C).supersedes === OLD }));

  // R5
  for (const bad of [['56'], ['-1'], ['x'], []]) {
    const E = randomUUID();
    const r = cli('claude', E, 'Chat', 'E', '--wait', ...bad);
    check(`R5 bad-wait-refused: --wait ${bad.join(' ') || '(no value)'} -> exit 2 and nothing written`, r.status === 2 && row(E) === null && /--wait 0-55/.test(r.stdout),
      `exit ${r.status} · ${row(E) ? 'WRITTEN' : 'not written'} · ${r.stdout.trim().slice(0, 120)}`);
  }
} catch (e) { check('the test ran to the end', false, e.stack); }
console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL OK');
done(fails.length ? 1 : 0);
