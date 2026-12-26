// VINDUESFILTERET: `window` paa computer_find, computer_wait_for, computer_press og computer_set_value.
//
// ⛔ HVORFOR DEN FINDES (C4, 7/12-2026, Browser MCP's fund): `computer_find app=Google Chrome contains="1.3"` brugte sine
//    10 s i et ANDET Chrome-vindue (et claude.ai-artefakt) og naaede aldrig Chrome Web Store-konsollens vindue
//    (`stopped_early`). Med `window` gaar soegningen kun ned i de vinduer, hvis titel indeholder teksten.
// Proeven er fire ting, og ingen af dem tager skaermen eller starter et program:
//   A. hjaelperens regel (Vindue.swift) oversat alene med swiftc og koert paa en tabel
//   B. AX.find bruger reglen FOER gennemgangen (kildekontrakt - AX-traeet kan ikke proeves uden en skaerm)
//   C. alle fire soegende kommandoer i hjaelperen giver vinduet videre, og «intet vindue» siges som sit eget svar
//   D. serveren sender vinduet paa stdin til hjaelperen - til portens opslag OG til handlingen - og revisionsloggen
//      skriver det aldrig i klartekst
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, chmodSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lavFalskSpoerger } from './falsk-hjaelper.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const KILDE = join(ROOT, 'helper', 'Sources', 'cmcp-helper');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };
const D = mkdtempSync(join(tmpdir(), 'cmcp-vindue-'));

// ── A · reglen i Swift ─────────────────────────────────────────────────────────────────────────────────────────────
// [titel, oensket, forventet, hvad]
const REGLER = [
  ['Chrome Web Store - Developer Dashboard – en del af gruppen Claude 2', 'claude 2', true, 'titlen indeholder teksten, store/smaa bogstaver ens'],
  ['claude.ai – artefakt', 'Claude 2', false, 'et andet vindue passer ikke'],
  [null, 'Claude 2', false, 'et vindue uden titel passer aldrig til et filter'],
  ['', 'Claude 2', false, 'en tom titel passer aldrig til et filter'],
  ['Hvad som helst', null, true, 'intet filter: alle vinduer'],
  ['Hvad som helst', '', true, 'tom tekst er intet filter'],
  ['ÅBN FIL', 'åbn', true, 'store/smaa bogstaver ens ogsaa uden for ASCII'],
];
writeFileSync(join(D, 'main.swift'), `import Foundation
let ind = try! JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as! [[Any]]
let ud = ind.map { r -> Bool in Vindue.passer(titel: r[0] as? String, oensket: r[1] as? String) }
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: ud))
`);
const BIN = join(D, 'vindue');
execFileSync('swiftc', ['-O', join(KILDE, 'Vindue.swift'), join(D, 'main.swift'), '-o', BIN], { stdio: 'pipe', timeout: 300000 });
const svar = JSON.parse(execFileSync(BIN, { encoding: 'utf8', timeout: 60000, input: JSON.stringify(REGLER.map(([t, o]) => [t, o])) }));
REGLER.forEach(([t, o, forv, hvad], i) => check(`A${i + 1} ${hvad}`, svar[i] === forv, `titel=${JSON.stringify(t)} oensket=${JSON.stringify(o)} gav ${svar[i]}`));

// ── B · AX.find bruger reglen foer gennemgangen ───────────────────────────────────────────────────────────────────
const ax = readFileSync(join(KILDE, 'Accessibility.swift'), 'utf8');
const fStart = ax.indexOf('static func find(');
const fKrop = ax.slice(fStart, ax.indexOf('\n    static func ', fStart + 20));
const iRod = fKrop.indexOf('wins = roedder(axApp, wins)');
const iFilter = fKrop.indexOf('wins = wins.filter { Vindue.passer(titel: string($0, kAXTitleAttribute as String), oensket: vindue) }');
const iGang = fKrop.indexOf('for win in wins {');
check('B1 find tager et vindue (vindue: String? = nil)', /maxDepth: Int, limit: Int, ekstraDeny: Set<String> = \[\],\s*vindue: String\? = nil\s*\) -> \[Match\]/.test(fKrop));
check('B2 filteret staar efter roedderne og FOER gennemgangen - saa tiden bruges i det rigtige vindue', iRod >= 0 && iFilter > iRod && iGang > iFilter, `roedder ${iRod}, filter ${iFilter}, gang ${iGang}`);
check('B3 filteret er betinget af et vindue og taeller de ramte vinduer', /if vindue != nil \{\s*wins = wins\.filter[^\n]*\n\s*vinduerRamt = \(vinduerRamt \?\? 0\) \+ wins\.count/.test(fKrop));
check('B4 taelleren nulstilles ved hver soegning (nil = intet filter)', fKrop.includes('vinduerRamt = vindue == nil ? nil : 0'));

// ── C · hjaelperens fire soegende kommandoer ──────────────────────────────────────────────────────────────────────
const mn = readFileSync(join(KILDE, 'main.swift'), 'utf8');
const antalFind = (mn.match(/AX\.find\(/g) || []).length, antalVindue = (mn.match(/vindue: _soeg\.window/g) || []).length;
check('C1 hvert AX.find-kald i hjaelperen giver vinduet videre', antalFind >= 4 && antalVindue === antalFind, `${antalFind} kald, ${antalVindue} med vinduet`);
check('C2 vinduet laeses fra stdin som title og contains', mn.includes('window: d["window"] as? String'));
const ingen = mn.slice(mn.indexOf('case .ingen:'), mn.indexOf('Out.fail("nothing matched", code: "not-found"'));
check('C3 press/set_value: intet vindue passede siges som window_not_found, foer «nothing matched»', ingen.includes('if AX.vinduerRamt == 0 {') && ingen.includes('"window_not_found": true'));
const findDel = mn.slice(mn.indexOf('case "find":'), mn.indexOf('case "set-value":'));
check('C4 find: intet vindue passede giver window_not_found, og ingen «tree_building»',
  findDel.includes('fundSvar["window_not_found"] = true') && /hits\.isEmpty && AX\.vinduerRamt != 0 && \(AX\.chromeTaendtNu/.test(findDel));
check('C5 set_value: et vinduesfilter er en soegning, aldrig «det der har fokus»', /_soeg\.contains != nil \|\| _soeg\.window != nil \{/.test(mn));
check('C6 --window er et kendt flag i set-value og press (ellers afvist, aldrig slugt i stilhed)',
  /"depth", "text", "stdin", "window"\]/.test(mn) && /"depth", "dry", "menu-vagt", "window"\]/.test(mn));
const vent = mn.slice(mn.indexOf('case "wait-for":'), mn.indexOf('case "press":'));
check('C7 wait_for: timeouten siger, at intet vindue passede', vent.includes('let ventVindue = AX.vinduerRamt == 0 ?') && vent.includes('"window": _soeg.window ?? "-"'));

// ── D · serveren ──────────────────────────────────────────────────────────────────────────────────────────────────
const LOG = join(D, 'kald.jsonl'), STUB = join(D, 'stub.mjs'), STUB_SH = join(D, 'stub.sh');
writeFileSync(STUB, `import { appendFileSync, readFileSync } from 'node:fs';
const argv = process.argv.slice(2);
// Serveren skriver og lukker altid stdin, naar den bruger --match-stdin - ellers laeses intet (ellers venter readFileSync(0) for evigt).
const stdin = argv.includes('--match-stdin') ? readFileSync(0, 'utf8') : '';
appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ argv, stdin }) + '\\n');
const tørt = argv.includes('--dry');
const svar = {
  apps: { apps: [{ bundleId: 'com.apple.TextEdit', name: 'TextEdit', pid: 4242, active: false }] },
  'resolve-app': { bundleId: 'com.apple.TextEdit', running: true },
  press: tørt ? { would_press: { name: 'Upload', role: 'AXButton' } } : { pressed: {} },
  find: { matches: [], count: 0, window_not_found: true },
  'wait-for': { found: true, match: { name: 'X', role: 'AXButton' }, count: 1 },
  'set-value': { verified: true },
  at: { found: true, bundleId: 'com.apple.TextEdit', role: 'AXButton', title: 'Gem', window_number: 4242 },
}[argv[0]] || {};
process.stdout.write(JSON.stringify({ ok: true, ...svar }) + '\\n');
`);
writeFileSync(STUB_SH, `#!/bin/sh\nexec "${process.execPath}" "${STUB}" "$@"\n`);
chmodSync(STUB_SH, 0o755);
const spoerger = lavFalskSpoerger('udloeb', 'cmcp-vindue');
const STATE = join(D, 'state');
const srv = spawn('node', [join(ROOT, 'mcp-server/index.js')], {
  env: { ...process.env, CMCP_HELPER: STUB_SH, CMCP_STATUS_IKON: '0', CMCP_NO_PARENT_WATCH: '1',
         CMCP_STATE_DIR: STATE, CMCP_BACKGROUND: '0', CMCP_MODE: 'allow',
         CMCP_ASK_TIMEOUT: '2', CMCP_OSASCRIPT: spoerger.sti },
  stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '', n = 0; const w = new Map();
srv.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); w.get(m.id)?.(m); } catch {} } });
const rpc = (m, p) => new Promise(r => { const id = ++n; w.set(id, r); srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: m, params: p }) + '\n'); });
const kald = async (navn, args) => (await rpc('tools/call', { name: navn, arguments: args })).result?.content?.map(c => c.text || '').join('\n') || '';
await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'vindue', version: '1' } });
srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
const spor = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8') : '').split('\n').filter(Boolean).map(l => JSON.parse(l));
const blok = (k) => { try { return JSON.parse(k.stdin || '{}'); } catch { return {}; } };
const nye = (f, kommando, tør = null) => spor().slice(f).filter(k => k.argv[0] === kommando && (tør === null || k.argv.includes('--dry') === tør));
const APP = 'com.apple.TextEdit', VINDUE = 'Kunde Hansen – Claude 2';

let f = spor().length;
let ud = await kald('computer_find', { app: APP, contains: 'Upload', window: `  ${VINDUE} ` });
let k = nye(f, 'find');
check('D1 find: vinduet naar hjaelperen paa stdin, uden mellemrum i kanterne', k.length === 1 && blok(k[0]).window === VINDUE, JSON.stringify(k.map(x => x.stdin)));
check('D1b find: vinduet staar aldrig paa kommandolinjen (ps viser den for alle med samme bruger)', k.length === 1 && !k[0].argv.join(' ').includes('Hansen'));
check('D1c find: hjaelperens window_not_found naar agenten', /window_not_found/.test(ud), ud.replace(/\s+/g, ' ').slice(0, 160));

f = spor().length;
await kald('computer_find', { app: APP, contains: 'Upload', window: '   ' });
k = nye(f, 'find');
check('D2 kun mellemrum er intet filter (ellers passer « » paa naesten alle titler)', k.length === 1 && !('window' in blok(k[0])), JSON.stringify(k.map(x => x.stdin)));

f = spor().length;
await kald('computer_press', { app: APP, title: 'Upload', window: VINDUE });
const tørre = nye(f, 'press', true), tryk = nye(f, 'press', false);
check('D3 press: portens opslag (--dry) soeger i SAMME vindue som trykket', tørre.length >= 1 && tørre.every(x => blok(x).window === VINDUE), JSON.stringify(tørre.map(x => x.stdin)));
check('D3b press: selve trykket soeger i vinduet', tryk.length === 1 && blok(tryk[0]).window === VINDUE, JSON.stringify(tryk.map(x => x.stdin)));

f = spor().length;
// Kun vinduet - ingen title/contains/role, som ville udloese afvisningen alene (mutanten C4-setvalue-uden-app-ser-ikke-vindue overlevede foer).
ud = await kald('computer_set_value', { window: VINDUE, text: 'hej' });
check('D4 set_value med KUN et vindue og uden app afvises (soeger i alle programmer)', /searches every app/.test(ud) && nye(f, 'set-value').length === 0, ud.slice(0, 160));

f = spor().length;
await kald('computer_set_value', { app: APP, title: 'Navn', window: VINDUE, text: 'hej' });
k = nye(f, 'set-value');
check('D5 set_value: vinduet og teksten i samme stdin-blok', k.length === 1 && blok(k[0]).window === VINDUE && blok(k[0]).text === 'hej', JSON.stringify(k.map(x => x.stdin)));

f = spor().length;
await kald('computer_wait_for', { app: APP, title: 'Upload', window: VINDUE, timeout: 1 });
k = nye(f, 'wait-for');
check('D6 wait_for: vinduet naar hjaelperen', k.length === 1 && blok(k[0]).window === VINDUE, JSON.stringify(k.map(x => x.stdin)));

const liste = (await rpc('tools/list', {})).result?.tools || [];
const harVindue = ['computer_find', 'computer_wait_for', 'computer_press', 'computer_set_value']
  .filter(t => liste.find(x => x.name === t)?.inputSchema?.properties?.window?.type === 'string');
check('D7 de fire vaerktoejer tilbyder window', harVindue.length === 4, harVindue.join(','));

const audit = existsSync(join(STATE, 'audit.jsonl')) ? readFileSync(join(STATE, 'audit.jsonl'), 'utf8') : '';
check('D8 revisionsloggen skriver aldrig vinduet i klartekst (en titel kan baere et navn)', audit.length > 0 && !audit.includes('Hansen'), `${audit.length} tegn`);

srv.kill();
console.log(fails.length ? `\n${fails.length} FEJL` : '\nalle OK');
process.exit(fails.length ? 1 : 0);
