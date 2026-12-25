// staging 23/11 (panel-quit «database is locked» at gateway start): opening the bridge while another process holds the
// database's write lock must wait (busy_timeout BEFORE journal_mode=WAL) and open - not fail at once.
// TMPDIR="$PWD/.tmp" node --no-warnings test/remote-bridge-db-lock.mjs        (no network, no gateway)
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'db-lock-'));
process.env.CMCP_REMOTE_DIR = dir;
const cleanup = () => rmSync(dir, { recursive: true, force: true });
for (const s of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(s, () => { cleanup(); process.exit(1); });
let fails = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'OK  ' : 'DUMP'} ${name}${detail ? ' - ' + detail : ''}`); if (!ok) fails++; };
try {
  const { Bridge } = await import(join(ROOT, 'mcp-server', 'remote', 'bridge.js'));
  // a FRESH database (not yet WAL), as when two gateways start on a new state folder (panel-quit, staging 23/11):
  // switching to WAL needs the lock, and only a timeout set BEFORE that switch makes the second one wait
  const db = join(dir, 'bridge.sqlite');
  { const { DatabaseSync } = await import('node:sqlite'); const d = new DatabaseSync(db); d.exec('CREATE TABLE IF NOT EXISTS x (y)'); d.close(); }
  const holder = spawn(process.execPath, ['-e', `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(${JSON.stringify(db)});d.exec('BEGIN EXCLUSIVE');process.stdout.write('locked\\n');setTimeout(()=>{d.exec('COMMIT');process.exit(0)},1500)`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { holder.stdout.once('data', res); holder.once('exit', c => rej(new Error('lock holder exited ' + c))); });
  const t0 = Date.now(); let opened = false, err = '';
  try { new Bridge(dir).close(); opened = true; } catch (e) { err = e.message; }
  const waited = Date.now() - t0;
  await new Promise(res => holder.exitCode !== null ? res() : holder.once('exit', res));
  check('db lock: opening the bridge while another process holds the lock waits and opens (no «database is locked»)', opened && waited >= 500, err || `${waited} ms`);
} catch (e) { check('no exception', false, e.stack); } finally { cleanup(); }
console.log(fails ? `DUMPET: ${fails}` : 'ALT BESTAAET: db lock');
process.exitCode = fails ? 1 : 0;
