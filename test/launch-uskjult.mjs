// F2 (10/12-2026): `computer_launch background:true` SKJULER ikke laengere det nye program - og siger det.
//
// ⛔ HVORFOR DEN FINDES (MAALT paa ejerens Mac med Lommeregneren, samme trin med og uden `hide()`)
//    Hjaelperen kaldte `hide()` paa det nystartede program (main.swift, launch), efter at forgrunden var givet tilbage. Et skjult program
//    kan laeses og trykkes paa, men: `computer_type` blev afvist («focus-unknown», 0 af 1 tegn), et skaermbillede af programmet blev afvist
//    («no windows on the desktop that is showing»), og hvert opslag tog 10,7 s mod 0,4 s uskjult. Uskjult og ikke aktivt aendrede programmet
//    intet ved det forreste program eller det fokuserede element. Vejledningen sagde dertil «launch with background asks it to show one»
//    - maalt falsk for et skjult program. Valget (a: skjul ikke) staar i commit-teksten.
//    Prøven her er ren kildekontrol (ingen skaerm, intet program startes): den ægte maaling er en simulering mod en rigtig Lommeregner,
//    som kraever et skrivebord og ikke ligger i repoet.
//    1. launch-grenen i hjaelperen kalder INGEN skjulning (kommentarer ses bort fra), ingen anden kode i hjaelperen gor det, og ingen
//       start beder om den (`OpenConfiguration.hides`)
//    2. den maaler `isHidden` EFTER starten og svarer `hidden` (true kun hvis MENNESKET skjulte det, med en note), ellers false
//    3. vejledningen, vaerktoejsbeskrivelsen, begge README'er og kapacitetsmatrixen siger det samme som koden goer
import './ryd-op.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };
const les = (...d) => readFileSync(join(ROOT, ...d), 'utf8');
const udenKommentarer = (s) => s.split('\n').filter(l => !/^\s*\/\//.test(l)).map(l => l.replace(/\s\/\/.*$/, '')).join('\n');

const KILDE = join(ROOT, 'helper', 'Sources', 'cmcp-helper');
const main = les('helper', 'Sources', 'cmcp-helper', 'main.swift');
const i = main.indexOf('case "launch":'), j = main.indexOf('case "open-url":');
const launch = udenKommentarer(main.slice(i, j));
check('1a launch-grenen er fundet', i > 0 && j > i && launch.length > 200, `${i}..${j}`);
check('1b launch-grenen skjuler ikke programmet (ingen hide()-kald)', !/\bhide\s*\(/.test(launch) && !/\.hide\b/.test(launch), launch.match(/.*hide.*/)?.[0] ?? '');
const hide = readdirSync(KILDE).filter(f => f.endsWith('.swift'))
  .flatMap(f => udenKommentarer(readFileSync(join(KILDE, f), 'utf8')).split('\n').map((l, n) => ({ f, n: n + 1, l })))
  .filter(({ l }) => /(NSRunningApplication|\bapp\b|\bk\b|\bp\b)[^\n]*\.hide\s*\(\s*\)/.test(l) || /\.hide\(\)/.test(l));
check('1c intet sted i hjaelperen skjuler et program', hide.length === 0, hide.map(x => `${x.f}:${x.n}`).join(', '));
// Samme skjulning ad den anden vej: `cfg.hides = true` (eller `= stille`) starter programmet skjult uden et eneste hide()-kald.
const hides = readdirSync(KILDE).filter(f => f.endsWith('.swift'))
  .flatMap(f => udenKommentarer(readFileSync(join(KILDE, f), 'utf8')).split('\n').map((l) => ({ f, l })))
  .filter(({ l }) => /\.hides\s*=(?!\s*false\b)/.test(l));
check('1d ingen start beder macOS om at skjule programmet (.hides)', hides.length === 0, hides.map(x => `${x.f}: ${x.l.trim()}`).join(', '));
check('2a launch maaler om programmet ER skjult efter starten (isHidden) og svarer `hidden`',
  /NSRunningApplication\(processIdentifier: p\)\?\.isHidden == true/.test(launch) && /ls\["hidden"\] = true/.test(launch) && /ls\["hidden"\] = false/.test(launch));
check('2b en skjult app faar en note der siger hvad der virker og ikke (laes/tryk ja, tast og skaermbillede nej)',
  /ls\["hidden_note"\] = "[^"]*(windows can be read and pressed)[^"]*computer_type and an app screenshot do not work on a hidden app/.test(launch));

// 3. teksterne
const vej = les('mcp-server', 'index.js'), tools = les('mcp-server', 'tools.js');
const r1 = les('README.md'), r2 = les('mcp-server', 'README.md'), matrix = les('docs', 'docs', 'capability-matrix', 'index.html');
check('3a vejledningen (instructions): «WITHOUT hiding it», og hvad et skjult program ikke kan', /active and WITHOUT hiding it \(measured 10 Dec on Calculator: a hidden app\n\s+refuses \\`computer_type\\` and a screenshot of itself/.test(vej));
check('3b vejledningen lover ikke laengere «asks it to show one» uden at sige at programmet ikke skjules', !/\\`background: true\\`\n\s+asks it to show one; if the app pulls/.test(vej));
check('3c vejledningen siger hvad `hidden` betyder (true kun hvis personen skjulte det)', /The answer says \\`hidden\\`: true only when the\n\s+person had hidden the app \(Cmd\+H\)/.test(vej));
check('3d vaerktoejsbeskrivelsen (background): «we do not hide it», og at svaret har `hidden`', /we do not activate it, and we do not hide it - a hidden app refuses computer_type and a screenshot of itself/.test(tools) && /The answer says hidden, which is true only if the person had hidden the app/.test(tools));
check('3e vaerktoejsbeskrivelsen siger at «comes forward» ikke gaelder med background:true', /\(with background: true it is not brought forward\)/.test(tools));
for (const [navn, r] of [['README.md', r1], ['mcp-server/README.md', r2]]) {
  check(`3f ${navn}: «started, not hidden» og hvorfor`, /The app is started, not hidden - a hidden app\nrefuses `computer_type` and a screenshot of itself and is slow to read \(measured on Calculator, 10 Dec 2026\)/.test(r) && /the answer says `hidden`, true only if you had hidden the app/.test(r));
}
check('3g kapacitetsmatrixen: «started, not hidden»', /The app is started, not hidden \(a hidden app refuses typing and a screenshot of itself - measured on Calculator, 10 Dec 2026\)/.test(matrix));

console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
