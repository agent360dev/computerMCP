// JSON fra inspect skal sige, naar Chrome stadig bygger traeet.
// Koer med --mutant for at fjerne rettelsen i en isoleret serverkopi (forvent exit 1).
// Kun attrap og stdio: ingen skaerm, dialoger, net eller faste porte.
// 25/11 (tilstand-isoleret): en reserve, hvis en start nogensinde glemmer sin egen CMCP_STATE_DIR
import './egen-tilstand.mjs';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync, readdirSync, mkdirSync, symlinkSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = process.env.TMPDIR || join(ROOT, '.tmp');
mkdirSync(TMP, { recursive: true });
const DIR = execFileSync('mktemp', ['-d', '-p', TMP, 'cmcp-inspect-json-XXXXXX'], { encoding: 'utf8' }).trim();
let srv, cleaning;
const signalGroup = (signal) => {
  if (!srv?.pid) return;
  try { process.kill(-srv.pid, signal); } catch (e) { if (e.code !== 'ESRCH') throw e; }
};
async function cleanup() {
  if (cleaning) return cleaning;
  cleaning = (async () => {
    signalGroup('SIGTERM');
    // Vent paa serveren, og stop ogsaa eventuelle boern der overlever den.
    if (srv && srv.exitCode === null && srv.signalCode === null) {
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 1500);
        srv.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
    signalGroup('SIGKILL');
    rmSync(DIR, { recursive: true, force: true });
  })();
  return cleaning;
}
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => { void cleanup().then(() => process.exit(code)); });
}
process.on('exit', () => {
  signalGroup('SIGKILL');
  rmSync(DIR, { recursive: true, force: true });
});

let ok = 0, fejl = 0;
const check = (name, actual, expected) => {
  try { assert.deepStrictEqual(actual, expected); ok++; console.log(`OK   ${name}`); }
  catch (e) { fejl++; console.error(`DUMP ${name}: ${e.message}`); }
};
try {
  let server = join(ROOT, 'mcp-server', 'index.js');
  if (process.argv.includes('--mutant')) {
    const source = readFileSync(server, 'utf8');
    const fix = '          tree_building: r?.tree_building, note: r?.note,\n';
    assert.equal(source.split(fix).length, 2, 'Mutanten skal fjerne netop én rettelse');
    const copy = join(DIR, 'server');
    mkdirSync(copy);
    for (const entry of readdirSync(dirname(server))) {
      if (entry !== 'index.js') symlinkSync(join(dirname(server), entry), join(copy, entry));
    }
    server = join(copy, 'index.js');
    writeFileSync(server, source.replace(fix, ''));
  }

  const helper = join(DIR, 'helper.sh');
  const reply = join(DIR, 'reply.json');
  writeFileSync(helper, `#!/bin/sh
case "$1" in
  inspect) exec /bin/cat "$CMCP_INSPECT_REPLY" ;;
  apps) printf '%s\\n' '{"ok":true,"apps":[]}' ;;
  *) printf '%s\\n' '{"ok":false,"code":"unexpected-test-command","error":"unexpected helper command"}'; exit 1 ;;
esac
`, { mode: 0o755 });
  srv = spawn(process.execPath, [server], {
    detached: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, TMPDIR: DIR, CMCP_HELPER: helper, CMCP_INSPECT_REPLY: reply,
      CMCP_STATE_DIR: join(DIR, 'state'), CMCP_STATUS_IKON: '0', CMCP_NO_PARENT_WATCH: '1',
      CMCP_MODE: 'readonly', CMCP_OSASCRIPT: '/usr/bin/false' },
  });
  let buffer = '', stderr = '', nextId = 0;
  const pending = new Map();
  const failPending = (error) => {
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
  };
  srv.stderr.on('data', data => { stderr = (stderr + data).slice(-4000); });
  srv.on('error', failPending);
  srv.stdin.on('error', failPending);
  srv.on('exit', (code, signal) => failPending(new Error(`Server exited: ${code ?? signal}\n${stderr}`)));
  srv.stdout.on('data', data => {
    buffer += data;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      try {
        const message = JSON.parse(line), waiter = pending.get(message.id);
        if (waiter) {
          pending.delete(message.id);
          if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
          else waiter.resolve(message.result);
        }
      } catch (error) { failPending(error); }
    }
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`RPC timeout: ${method}\n${stderr}`)); }, 10000);
    pending.set(id, {
      resolve: value => { clearTimeout(timer); resolve(value); },
      reject: error => { clearTimeout(timer); reject(error); },
    });
    srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'inspect-json', version: '1' } });
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const inspect = async (payload, args = { format: 'json' }) => {
    writeFileSync(reply, JSON.stringify({ ok: true, ...payload }));
    const result = await rpc('tools/call', { name: 'computer_inspect', arguments: args });
    assert.ok(!result.isError, JSON.stringify(result));
    assert.equal(result.content?.length, 1);
    assert.equal(result.content[0].type, 'text');
    return result.content[0].text;
  };
  const NOTE = "A Chrome window's page is not readable yet: Chrome builds it in the background after its accessibility is switched on (measured 3 to 15 seconds), or the page is empty. If the page itself is missing from this answer, read again in a few seconds before concluding it is empty.";
  const empty = { count: 0, nodes: [] };
  const building = { ...empty, tree_building: true, note: NOTE };
  const result = JSON.parse(await inspect(building));
  check('1 JSON bevarer tree_building: true', result.tree_building, true);
  check('2 JSON bevarer hjaelperens note ordret', result.note, NOTE);
  check('3 tomt svar uden statusfelter er uaendret', await inspect(empty), JSON.stringify(empty, null, 2));

  const frame = { x: 1, y: 2, w: 30, h: 40 };
  const app = { app: 'Google Chrome', bundleId: 'com.google.Chrome' };
  const nodes = [
    { ...app, role: 'AXGroup', depth: 0, frame },
    { ...app, role: 'AXButton', title: 'Reload', depth: 1, pressable: true, frame },
  ];
  check('4 svar uden statusfelter bevarer app, count og slankede noder',
    await inspect({ count: 2, nodes }), JSON.stringify({ ...app, count: 2, nodes: [
      { role: 'AXGroup', depth: 0 },
      { role: 'AXButton', title: 'Reload', depth: 1, pressable: true, frame },
    ] }, null, 2));
  check('5 note uden tree_building bevares', JSON.parse(await inspect({ ...empty, note: NOTE })), { ...empty, note: NOTE });
  check('6 eksplicit false og tom note bevares', JSON.parse(await inspect({ ...empty, tree_building: false, note: '' })),
    { ...empty, tree_building: false, note: '' });
  const text = 'app - 0 elements with text, out of 0 read.\n\n\n\n[Little text came back. In an Electron app the tree can still be building after it is switched on - read it again in a second.]';
  check('7 eksplicit tekstformat er uaendret', await inspect(building, { format: 'text' }), text);
  check('8 standardformatet er uaendret tekst', await inspect(building, {}), text);
} catch (error) {
  fejl++;
  console.error(`DUMP harness: ${error.stack}`);
} finally {
  await cleanup();
}
console.log(`inspect-json: ${ok} OK, ${fejl} fejl`);
process.exitCode = fejl ? 1 : 0;
