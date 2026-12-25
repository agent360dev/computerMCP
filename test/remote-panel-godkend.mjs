// The connection request's two approve buttons (19/11 18.0x: «Allow execution» was ticked three times, the panel sent ['read'] -
// approval r_QFtcoOzI in control.json 17:56:17). Measured:
//   G1 «Godkend - kun læse» sends exactly ['read']; «Godkend med udførelse» exactly ['read','execute'], with the line
//      «terminal, Claude Code, Codex, handlinger i apps» under it (ApprovalLogic.swift, compiled and run)
//   G2 the gateway's own state.js (Control.poll, a signed control file in a temp folder) turns each button's scopes into
//      the approve event: ['read'] -> ['read'], ['read','execute'] -> ['read','execute'] (state.js:182)
//   G3 nothing can vanish between showing and pressing: no @State choice in the panel; each button calls
//      panel.approve(r, choice: c) with the button's OWN choice, and Panel.approve writes choice.scopes and nothing else;
//      «Deny» unchanged; Touch ID as before (authenticate) and its reason says which one
import { mkdtempSync, readFileSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'pgk-')));
const children = new Set();
const killGroup = p => { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* exited */ } };
process.on('exit', () => { for (const p of children) killGroup(p); rmSync(BASE, { recursive: true, force: true }); });
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(sig, () => process.exit(code));
const run = (file, args, timeout) => new Promise((resolve, reject) => {
  const p = spawn(file, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TMPDIR: BASE, CLANG_MODULE_CACHE_PATH: join(BASE, 'clang-cache') } });
  children.add(p); let out = '', err = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
  const timer = setTimeout(() => killGroup(p), timeout);
  p.on('error', e => { clearTimeout(timer); children.delete(p); reject(e); });
  p.on('close', code => { clearTimeout(timer); children.delete(p);
    if (code !== 0) reject(new Error(`${file} exit ${code}: ${err}`)); else resolve(out);
  });
});
process.env.CMCP_REMOTE_DIR = join(BASE, 'remote');   // before state.js is imported: never the live state folder
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 300) : ''}`); if (!c) fails.push(l); };

const H = join(BASE, 'godkend-harness');
await run('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-module-cache-path', join(BASE, 'swift-cache'),
  '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
  '-o', H, join(SRC, 'ApprovalLogic.swift'), join(SRC, 'I18n.swift'), join(ROOT, 'test', 'remote-panel-godkend-harness.swift')], 300_000);   // 0.5.5: Touch ID's words in the panel's language
const R = JSON.parse((await run(H, [], 30_000)).trim().split('\n').pop());
const B = Object.fromEntries(R.buttons.map(b => [b.id, b]));

// ---------- G1 ----------
check('G1 exactly two buttons, read-only first', R.buttons.map(b => b.id).join(',') === 'readOnly,withExecute', JSON.stringify(R.buttons));
check('G1 «Godkend - kun læse» sends exactly [read], with what reading gives under it', B.readOnly?.title === 'Godkend - kun læse' && JSON.stringify(B.readOnly?.scopes) === '["read"]' && B.readOnly?.caption === 'project files in your home folder, chat text, screenshots', JSON.stringify(B.readOnly));
check('G1 «Godkend med udførelse» sends exactly [read, execute], with «terminal, Claude Code, Codex, handlinger i apps» under it',
  B.withExecute?.title === 'Godkend med udførelse' && JSON.stringify(B.withExecute?.scopes) === '["read","execute"]' && B.withExecute?.caption === 'terminal, Claude Code, Codex, handlinger i apps', JSON.stringify(B.withExecute));
check('G1 Touch ID\'s reason says which one', /read only/.test(B.readOnly?.touchID) && /with execution/.test(B.withExecute?.touchID) && !/execution/.test(B.readOnly?.touchID));

// ---------- G2: the gateway's own state.js ----------
const { Control, signPayload, PATHS, ensureDir } = await import(join(ROOT, 'mcp-server', 'remote', 'state.js'));
if (!PATHS.control.startsWith(BASE)) { console.error('pre-flight: state.js does not write in the temp folder - aborting'); process.exit(2); }
ensureDir();
const key = randomBytes(32);
const c = new Control({ remoteEnabled: true }); c.setKey(key.toString('hex')); c.baseline();
let seq = 1;
const approve = (id, scopes) => {
  writeFileSync(PATHS.control, JSON.stringify(signPayload(key, { v: 1, seq: seq++, remoteEnabled: true, terminalUntil: 0, stopEpoch: 0, revokedClients: [],
    approvals: { [id]: { decision: 'approve', scopes, at: Date.now() } } })));
  return c.poll().filter(e => e.type === 'approve');
};
const ro = approve('r_read', B.readOnly.scopes), ex = approve('r_exec', B.withExecute.scopes);
check('G2 state.js: the read-only button\'s scopes become an approve event with [read] only', ro.length === 1 && ro[0].requestId === 'r_read' && JSON.stringify(ro[0].scopes) === '["read"]', JSON.stringify(ro));
check('G2 state.js: the execute button\'s scopes become an approve event with [read, execute] (state.js:182)', ex.length === 1 && ex[0].requestId === 'r_exec' && JSON.stringify(ex[0].scopes) === '["read","execute"]', JSON.stringify(ex));
check('G2 calibration: state.js line 182 is the rule measured here', /const scopes = \['read', \.\.\.\(Array\.isArray\(a\.scopes\) && a\.scopes\.includes\('execute'\) \? \['execute'\] : \[\]\)\];/.test(readFileSync(join(ROOT, 'mcp-server', 'remote', 'state.js'), 'utf8')));

// ---------- G3: the source ----------
const app = readFileSync(join(SRC, 'App.swift'), 'utf8'), panel = readFileSync(join(SRC, 'Panel.swift'), 'utf8');
const req = app.slice(app.indexOf('struct ConnectRequestView: View'), app.indexOf('/// (#1200) What the panel shows for the board'));   // 0.5.5: the card on «Nu»
check('G3 no remembered choice: no allowExec, no «Allow execution» checkbox, no @State in the request, anywhere in the panel', !/allowExec|Allow execution|toggleStyle\(\.checkbox\)/.test(app) && !/@State/.test(req));
check('G3 each button sends its OWN choice: ForEach over ApproveChoice.allCases, the press is panel.approve(r, choice: c), title and caption from the same c',
  /ForEach\(ApproveChoice\.allCases, id: \\\.self\) \{ c in/.test(req) && /Button \{ panel\.approve\(r, choice: c\) \} label: \{ Label\(L\(da: c\.title\), systemImage: "touchid"\) \}/.test(req)
  && /if let cap = c\.caption/.test(req) && (req.match(/panel\.approve\(/g) || []).length === 1, req.slice(0, 400));
check('G3 Panel.approve writes choice.scopes and nothing else, after Touch ID (authenticate), as before; no Bool «execute» left',
  /func approve\(_ r: PendingRow, choice: ApproveChoice\) \{/.test(panel) && /authenticate\(L\("lade \\\(r\.name\) forbinde til denne Mac \(kode \\\(r\.code\)\) - \\\(choice\.touchIDWords\)"\)\)/.test(panel)
  && /Approval\(decision: "approve", scopes: choice\.scopes, at: nowMs\(\)\)/.test(panel) && !/execute: Bool|execute \?/.test(panel));
check('G3 «Afvis» («Deny» in English) unchanged', /Button\(L\("Afvis"\), role: \.destructive\) \{ panel\.deny\(r\) \}/.test(req) && /func deny\(_ r: PendingRow\) \{ mutate \{ \$0\.approvals\[r\.id\] = Approval\(decision: "deny", scopes: \[\], at: nowMs\(\)\) \} \}/.test(panel));
check('G3 both buttons need the key like Approve did (disabled without it)', /\.buttonStyle\(\.solid\(approveBlue\)\)\.disabled\(!panel\.hasKey\)/.test(req));

console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
