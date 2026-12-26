// SYNC-TAL RETTER ALDRIG ANDRES TAL.
//
// ⛔ MAALT 22/12-2026: `scripts/sync-tal.py` skriver «N tools» om til KILDENS tal paa hver flade i docs/. Siden
//    docs/compare/best-macos-mcp-servers/ navngiver ANDRE produkters vaerktoejstal (MacOS-MCP 10, mcp-server-macos-use 5,
//    automation-mcp 19, macos-automator-mcp 2), skrev en koersel «32 tools» ved dem alle - i tabellen, i listen, i FAQ'en og i
//    schemaet. `scripts/release.sh` koerer scriptet to gange, saa en udgivelse ville have lagt fire falske tal paa en side, hvis
//    hele pointe er at tallene kan efterproeves. Fire sande tal om andre, overskrevet med et tal om os.
//
//    Retten er et usynligt markoerpar, <!-- andres-tal --> ... <!-- /andres-tal -->, som sync-tal.py springer over. Her:
//      1. en koersel paa en lille kunstig side lader alt mellem markoererne staa, ogsaa tal-ord og flere linjer, og retter
//         stadig det udenfor (saa proeven ikke er tom)
//      2. en anden koersel aendrer intet (idempotent)
//      3. en markoer uden make, en lukning uden aabning og en indlejring faar scriptet til at STOPPE, foer noget skrives
//         (en tastefejl i en markoer maa aldrig give falske tal tilbage uden et ord)
//      4. paa den rigtige side staar intet andet produkts tal udenfor markoererne, og en koersel lader det mellem dem urort
//
// Koeres i en kopi af de filer scriptet roerer - arbejdstraeet aendres ikke. Ingen rettigheder, intet net, ingen git.
import './ryd-op.mjs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, cpSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROD = join(dirname(fileURLToPath(import.meta.url)), '..');
const AABN = '<!-- andres-tal -->', LUK = '<!-- /andres-tal -->';
const REGION = /<!-- andres-tal -->[\s\S]*?<!-- \/andres-tal -->/g;
const SIDE = 'docs/compare/best-macos-mcp-servers/index.html';
const KUNSTIG = 'docs/zz-andres-tal.html';

const fund = [];
let antal = 0;
const check = (label, ok, detalje = '') => {
  antal++;
  console.log(`${ok ? 'OK  ' : 'RØD '} ${label}${detalje ? ' - ' + detalje : ''}`);
  if (!ok) fund.push(label);
};

const pakke = JSON.parse(readFileSync(join(ROD, 'mcp-server', 'package.json'), 'utf8')).version;

function kopi() {
  const D = mkdtempSync(join(tmpdir(), 'cmcp-andres-'));
  for (const sti of ['scripts/sync-tal.py', 'README.md', 'plugin/.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']) {
    mkdirSync(dirname(join(D, sti)), { recursive: true });
    cpSync(join(ROD, sti), join(D, sti));
  }
  cpSync(join(ROD, 'docs'), join(D, 'docs'), { recursive: true });
  cpSync(join(ROD, 'mcp-server'), join(D, 'mcp-server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  return D;
}
// CMCP_PUBLISHED = pakkens version: ingen afstand mellem udgivet og kilde, saa scriptet aldrig spoerger git (kopien har ingen).
const koer = (D) => spawnSync('python3', ['scripts/sync-tal.py'], { cwd: D, encoding: 'utf8', env: { ...process.env, CMCP_PUBLISHED: pakke } });
function ogsaa(D, rel = '', ud = {}) {
  for (const n of readdirSync(join(D, rel)).sort()) {
    const r = join(rel, n), s = statSync(join(D, r));
    if (s.isDirectory()) ogsaa(D, r, ud); else if (/\.(html|md|txt|json|py)$/.test(n)) ud[r] = readFileSync(join(D, r), 'utf8');
  }
  return ud;
}
const forskelle = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
const les = (D, rel) => readFileSync(join(D, rel), 'utf8');
const regioner = (t) => t.match(REGION) || [];

// ---------------------------------------------------------------- 1-3: en kunstig side, paa en kopi
{
  const D = kopi();
  const udenfor = '<p>Ours: 7 tools. Seven tools. Three that look. 9 read tools.</p>';
  const inde = [
    `${AABN}7 tools${LUK}`,
    `${AABN}seven tools${LUK}`,
    `${AABN}\n  10 tools,\n  nine that look\n${LUK}`,
    `${AABN}9 read tools${LUK}`,
  ];
  writeFileSync(join(D, KUNSTIG), `<!doctype html><html><body>${udenfor}\n<p>Theirs: ${inde.join(' and ')}.</p></body></html>\n`);
  const r1 = koer(D);
  check('1a. scriptet koerer paa kopien med den kunstige side', r1.status === 0, r1.status === 0 ? '' : (r1.stderr || r1.stdout).slice(-200));
  const side = les(D, KUNSTIG);
  const N = Number((r1.stdout.match(/koden: (\d+) vaerktoejer/) || [])[1]);
  check('1b. tallet i koden laeses (ellers siger resten intet)', N > 0, 'N=' + N);
  check('1c. alt mellem markoererne staar ordret (tal, tal-ord, flere linjer, «read tools», «that look»)',
    inde.every((x) => side.includes(x)), regioner(side).map((x) => x.replace(/\s+/g, ' ')).join(' | '));
  check('1d. det udenfor rettes stadig: «7 tools» og «Seven tools» (proeven er ikke tom)',
    /Ours: \d+ tools\. [A-Za-z-]+ tools\./.test(side) && !/Ours: 7 tools|Seven tools/.test(side), (side.match(/Ours:[^<]*/) || [''])[0]);
  const efter1 = ogsaa(D);
  const r2 = koer(D);
  const efter2 = ogsaa(D);
  check('2. en anden koersel aendrer intet (idempotent)', r2.status === 0 && forskelle(efter1, efter2).length === 0, forskelle(efter1, efter2).join(', '));

  // 3. Misdannede markoerer: scriptet stopper FOER det skriver noget.
  const daarlige = {
    'aabning uden lukning': `<p>Ours: 7 tools. ${AABN}7 tools</p>`,
    'lukning uden aabning': `<p>Ours: 7 tools. 7 tools${LUK}</p>`,
    'indlejret': `<p>Ours: 7 tools. ${AABN}7 tools ${AABN}8 tools${LUK} 9 tools${LUK}</p>`,
  };
  // 22/12-2026 (SR2b, SENERE 65): uden en ventende talrettelse beviser «intet er skrevet» intet - kopien var allerede
  // synkroniseret, saa `sys.exit(1)` -> `pass` overlevede (status 1 kom fra et nedbrud bagefter). README.md staar FOER den
  // misdannede fil i scriptets liste: stopper scriptet ikke straks, rettes den, og det ses.
  const readme = les(D, 'README.md');
  const VENTER = `${readme}\nSync probe: 7 tools.\n`;
  writeFileSync(join(D, KUNSTIG), '<!doctype html><html><body></body></html>\n');
  writeFileSync(join(D, 'README.md'), VENTER);
  const rk = koer(D);
  check('3-kontrol. med en hel side retter koerslen den ventende saetning i README.md (ellers siger punkt 3 intet)',
    rk.status === 0 && !les(D, 'README.md').includes('Sync probe: 7 tools.'), `status ${rk.status}`);
  for (const [navn, indhold] of Object.entries(daarlige)) {
    writeFileSync(join(D, KUNSTIG), `<!doctype html><html><body>${indhold}</body></html>\n`);
    writeFileSync(join(D, 'README.md'), VENTER);
    const foer = ogsaa(D);
    const r = koer(D);
    const bagefter = ogsaa(D);
    check(`3. ${navn}: scriptet stopper (ikke 0) uden nedbrud, naevner filen, og intet er skrevet - heller ikke den ventende rettelse`,
      r.status !== 0 && /zz-andres-tal\.html/.test(r.stdout + r.stderr) && /Intet er skrevet/.test(r.stdout) && !/Traceback/.test(r.stderr)
        && forskelle(foer, bagefter).length === 0,
      `status ${r.status}; aendret: ${forskelle(foer, bagefter).join(', ') || 'intet'}; ${/Traceback/.test(r.stderr) ? 'nedbrud' : 'intet nedbrud'}`);
  }
}

// ---------------------------------------------------------------- 4: den rigtige side
{
  const D = kopi();
  const foer = les(D, SIDE);
  const r = koer(D);
  check('4a. scriptet koerer paa kopien af den rigtige side', r.status === 0, r.status === 0 ? '' : (r.stderr || r.stdout).slice(-200));
  const N = Number((r.stdout.match(/koden: (\d+) vaerktoejer/) || [])[1]);
  // Hvert «<tal> tools» udenfor markoererne skal vaere kildens eget tal - alt andet er et andet produkts tal, som scriptet vil overskrive.
  const synlige = foer.replace(REGION, '\u0000');
  const blottede = [...synlige.matchAll(/\b(\d+) tools?\b/g)].filter((m) => Number(m[1]) !== N)
    .map((m) => m[0] + ' (…' + synlige.slice(Math.max(0, m.index - 40), m.index).replace(/\s+/g, ' ') + ')');
  check('4b. intet andet tal end kildens staar udenfor markoererne (hvert andet produkts tal er daekket)', blottede.length === 0,
    blottede.length ? blottede.length + ' blottede: ' + blottede.slice(0, 4).join(' | ') : `${regioner(foer).length} markoerpar, kildens tal er ${N}`);
  const efter = les(D, SIDE);
  const a = regioner(foer), b = regioner(efter);
  check('4c. en koersel lader hvert markoerpar paa siden urort', a.length === b.length && a.every((x, i) => x === b[i]),
    a.length === b.length ? '' : `${a.length} par foer, ${b.length} efter`);
  const efter1 = ogsaa(D);
  koer(D);
  check('4d. en anden koersel paa hele kopien aendrer intet', forskelle(efter1, ogsaa(D)).length === 0, forskelle(efter1, ogsaa(D)).join(', '));
}

console.log();
if (fund.length) { console.log(`RØD: ${fund.length} af ${antal} punkter faldt: ${fund.join(' / ')}`); process.exit(1); }
console.log(`GRØN: sync-tal.py lader alt mellem <!-- andres-tal --> og <!-- /andres-tal --> staa, stopper paa misdannede markoerer, og ingen andres tal staar blottet paa best-macos-siden (${antal} punkter)`);
