// Source contract for two panel faults the whiteboard chat found 11/11 (#627). The panel is Swift with no unit-test
// harness, so this reads the source and fails if a fix is undone.
//   1. Restart/stop may only kill the WHITEBOARD service: after a crash its old pid can belong to another node process
//      (a chat's test, the gateway), so «comm is node» is not enough - the command line must be the board's server.
//   2. «Open editor» must say so when it did not open (10/11 it failed silently).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const F = process.env.CMCP_PANEL_SRC || join(dirname(fileURLToPath(import.meta.url)), '..', 'remote-panel', 'Sources', 'Whiteboard.swift');
const s = readFileSync(F, 'utf8');
const fails = [];
const check = (l, c) => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}`); if (!c) fails.push(l); };
const body = (name) => { const i = s.indexOf(`func ${name}(`); if (i < 0) return ''; let d = 0, j = s.indexOf('{', i); for (let k = j; k < s.length; k++) { if (s[k] === '{') d++; if (s[k] === '}' && --d === 0) return s.slice(j, k + 1); } return ''; };
const kills = (b) => [...b.matchAll(/kill\(pid, SIG(TERM|KILL)\)/g)].length;
const guarded = (b) => [...b.matchAll(/if isBoard\(pid, (code|snap\.code)\) \{ kill\(pid, SIG(TERM|KILL)\) \}/g)].length;
const r = body('restart'), st = body('stop'), ib = body('isBoard'), oe = body('openEditor');
check('restart: two kills, both behind isBoard', kills(r) === 2 && guarded(r) === 2);
check('stop: its kill is behind isBoard', kills(st) === 1 && guarded(st) === 1);
check('no kill anywhere is guarded only by «comm contains node»', !/ps\("comm", pid\)\?\.contains\("node"\) == true \{ kill/.test(s));
check('isBoard checks the command line for the folder status.json names as the board\'s code (main.js AND service.js)', /ps\("command", pid\)/.test(ib) && /cmd\.contains\(dir/.test(ib) && /pid > 1/.test(ib) && !/main\.js"\)/.test(ib) && /w\.code = s\(d\["code"\]\)/.test(s));
check('isBoard also knows the waiting starter (status.json without code) by the panel\'s own script', /CMCPWhiteboardScript/.test(ib) && /cmd\.contains\(script\)/.test(ib));
check('ps runs with a UTF-8 locale, so a path with ø still matches', /LC_ALL": "en_US\.UTF-8/.test(readFileSync(F.replace('Whiteboard.swift', 'Panel.swift'), 'utf8')));
check('openEditor: a failed open sets a visible notice, a good one clears it', /^\s*notice = NSWorkspace\.shared\.open\(url\) \? nil : L\("[^"\n]+"\)\s*$/m.test(oe));
check('openEditor: an unknown address sets a visible notice', /guard let u = snap\.editorUrl, let url = URL\(string: u\) else \{\s*notice = /.test(oe));
console.log(fails.length ? `DUMPET: ${fails.length} - ${fails.join(' | ')}` : 'ALL OK remote-panel-guards 8/8 (re-review 11/11)');
process.exit(fails.length ? 1 : 0);
