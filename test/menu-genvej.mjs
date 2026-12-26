// Et menupunkt der LUKKER noget, spoerger - uanset hvad det hedder paa skaermens sprog.
//
// ⛔ HVORFOR DEN FINDES (1/10-2026, konsulent-panelet, maalt paa ejerens Mac)
//    Prøvens oprydning valgte «Skak > Slut Skak». Porten kendte «afslut» og «quit»,
//    ikke «slut», saa ingen blev spurgt - og et ugemt parti blev lukket. Ord baerer
//    ikke paa tvaers af sprog. Genvejen gor: Cmd+Q staar i programmets egen menu.
//
// Intet startes, intet tager skaermen: serveren koerer mod en attrap-hjaelper der
// kun skriver sit argv ned, og samtykket gaar til en attrap der ikke svarer.
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawn } from 'node:child_process';
import { writeFileSync, chmodSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lavFalskSpoerger } from './falsk-hjaelper.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };
const D = mkdtempSync(join(tmpdir(), 'cmcp-menugenvej-'));
const ARGV = join(D, 'argv.txt'), MENUS = join(D, 'menus.json'), STUB = join(D, 'stub.sh');
writeFileSync(STUB, `#!/bin/sh
printf '%s ' "$@" >> ${ARGV}; echo >> ${ARGV}
case "$1" in
  apps) echo '{"ok":true,"apps":[{"bundleId":"com.apple.Chess","name":"Skak","pid":4242,"active":false}]}' ;;
  resolve-app) echo '{"ok":true,"bundleId":"com.apple.Chess","running":true}' ;;
  menus) cat ${MENUS} ;;
  menu-click) echo '{"ok":true,"result":"pressed"}' ;;
  *) echo '{"ok":true}' ;;
esac
`);
chmodSync(STUB, 0o755);
const menu = (items) => writeFileSync(MENUS, JSON.stringify({ ok: true, items }));

const spoerger = lavFalskSpoerger('udloeb', 'cmcp-menugenvej');
const srv = spawn('node', [join(ROOT, 'mcp-server/index.js')], {
  env: { ...process.env, CMCP_HELPER: STUB, CMCP_STATUS_IKON: '0', CMCP_NO_PARENT_WATCH: '1',
         CMCP_STATE_DIR: join(D, 'state'), CMCP_BACKGROUND: '0', CMCP_MODE: 'allow',
         CMCP_ASK_TIMEOUT: '2', CMCP_OSASCRIPT: spoerger.sti },
  stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '', n = 0; const w = new Map();
srv.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); w.get(m.id)?.(m); } catch {} } });
const rpc = (m, p) => new Promise(r => { const id = ++n; w.set(id, r); srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: m, params: p }) + '\n'); });
const kald = async (navn, args) => (await rpc('tools/call', { name: navn, arguments: args })).result?.content?.[0]?.text || '';
await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'menugenvej', version: '1' } });
srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

const klikket = (sti) => (existsSync(ARGV) ? readFileSync(ARGV, 'utf8') : '').split('\n')
  .some(l => l.startsWith('menu-click ') && l.includes(`--path ${sti} `));

// 1. Det ord der slap igennem paa ejerens Mac.
menu([{ path: 'Skak > Slut Skak', shortcut: 'cmd+q', enabled: true }]);
await kald('computer_menu', { app: 'com.apple.Chess', path: 'Skak > Slut Skak' });
check('1 «Skak > Slut Skak» trykkes IKKE uden et ja', !klikket('Skak > Slut Skak'));

// 2. Et harmloest navn med en lukke-genvej: genvejen afgoer det, ikke ordet.
menu([{ path: 'Skak > Faerdig', shortcut: 'cmd+q', enabled: true }]);
await kald('computer_menu', { app: 'com.apple.Chess', path: 'Skak > Faerdig' });
check('2 et punkt med Cmd+Q spoerger, uanset navnet', !klikket('Skak > Faerdig'));

// 2b (C2, 7/12): spørgsmålet om en lukke-genvej bærer stadig navne-/genvejs-grunden.
const tekst2 = spoerger.tekster().join('\n');
// 3. Kan punktet ikke slaas op, spoerges der (lukket, ikke aabent).
const foer3 = spoerger.tekster().length;
menu([]);
await kald('computer_menu', { app: 'com.apple.Chess', path: 'Skak > Ukendt' });
check('3 et punkt der ikke kan slaas op, trykkes IKKE uden et ja', !klikket('Skak > Ukendt'));
// 6-7 (C2, 7/12, MÅLT i audit-loggen 09:01Z): et punkt, der ikke fandtes i menuen, blev begrundet med «This may delete … a guess from
//    its name or shortcut». Grunden skal være den rigtige - og en farlig genvej beholder sin egen grund.
const tekst3 = spoerger.tekster().slice(foer3).join('\n');
check('6 spørgsmålet om et punkt, der ikke kunne læses, siger det - og ikke «a guess from its name or shortcut»',
      /was not found in the app's menu/.test(tekst3) && !/a guess from its name or shortcut/.test(tekst3), tekst3.slice(0, 300));
check('7 spørgsmålet om en lukke-genvej siger stadig «a guess from its name or shortcut»',
      /a guess from its name or shortcut/.test(tekst2) && !/was not found in the app's menu/.test(tekst2), tekst2.slice(0, 300));

// 4. Et harmloest punkt med en harmloes genvej gaar fri - ellers spoerger alt.
menu([{ path: 'Arkiv > Nyt spil', shortcut: 'cmd+n', enabled: true }]);
await kald('computer_menu', { app: 'com.apple.Chess', path: 'Arkiv > Nyt spil' });
check('4 «Arkiv > Nyt spil» (Cmd+N) trykkes uden at spoerge', klikket('Arkiv > Nyt spil'));

// 5. Kalibrering: 1-3 blev stoppet af et menneske-spoergsmaal, ikke af noget andet.
check('5 kalibrering: porten spurgte et menneske om 1, 2 og 3', spoerger.gangeSpurgt() === 3,
      `spurgt ${spoerger.gangeSpurgt()} gange`);

// 8 (C2 review 8/12, KAN 5): fejler hjælperens menu-opslag, er punktet ikke «not found» - spørgsmålet siger, at menuen ikke kunne læses.
writeFileSync(MENUS, JSON.stringify({ ok: false, error: 'menu bar not readable', code: 'helper-error' }));
const foer8 = spoerger.tekster().length, spurgt8 = spoerger.gangeSpurgt();
await kald('computer_menu', { app: 'com.apple.Chess', path: 'Skak > Noget' });
const tekst8 = spoerger.tekster().slice(foer8).join('\n');
check('8 et menu-opslag, der fejler, spørger og siger «menu could not be read» - ikke «not found» eller «a guess from its name»',
      !klikket('Skak > Noget') && spoerger.gangeSpurgt() === spurgt8 + 1 && /menu could not be read/.test(tekst8)
        && !/was not found/.test(tekst8) && !/a guess from its name or shortcut/.test(tekst8), tekst8.slice(0, 300));
// 9-10 (C2-rest 8/12, lovet Browser MCP 7/12): AGENTENS svar siger samme grund som spørgsmålet - og for et punkt, der ikke kunne findes,
//    rådet om computer_menus. En lukke-genvej får sin egen grund og intet menu-råd.
menu([]);
const svar9 = await kald('computer_menu', { app: 'com.apple.Chess', path: 'Skak > Ukendt igen' });
check('9 agentens svar om et punkt, der ikke fandtes, siger grunden og rådet om computer_menus',
      !klikket('Skak > Ukendt igen') && /Why it needs the person's yes: The item was not found in the app's menu/.test(svar9)
        && /Call computer_menus on the app to see the paths it really has\./.test(svar9), svar9.slice(0, 400));
menu([{ path: 'Skak > Slut Skak', shortcut: 'cmd+q', enabled: true }]);
const svar10 = await kald('computer_menu', { app: 'com.apple.Chess', path: 'Skak > Slut Skak' });
check('10 agentens svar om en lukke-genvej siger genvejs-grunden og intet menu-råd',
      /Why it needs the person's yes: This may delete/.test(svar10) && !/computer_menus/.test(svar10), svar10.slice(0, 400));
srv.kill();
console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
