// PAASTAND 15 OG 49 KAN BLIVE ROEDE (SENERE 45 og 56, 22/12-2026).
//
// Paastandsblokkene i test/claims.mjs klippes ud ORDRET (samme maade som claims-sider.mjs) og koeres paa en KOPI af de filer,
// de laeser. Kopien faar en plantet fejl, og paastanden SKAL blive roed - ellers er punktet for svagt:
//   M1  produktets eget vaerktoejstal forkert inde i <!-- andres-tal --> uden et andet produkt  -> paastand 15 roed
//   M2  stjerne.js skriver en ekstra fil i sin configMappe                                     -> paastand 49 roed
//   M3  en andres-tal-region, der NAEVNER et andet produkt og dets tal                         -> paastand 15 forbliver groen
//   M4  produktets eget tal i en region, der ogsaa naevner et andet produkt OG Computer MCP     -> paastand 15 roed
// Uden rettighederne til skaerm og uden net; arbejdstraeet aendres ikke.
import './ryd-op.mjs';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, cpSync, symlinkSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROD = join(dirname(fileURLToPath(import.meta.url)), '..');
const kilde = readFileSync(join(ROD, 'test', 'claims.mjs'), 'utf8').split('\n');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

const fund = [];
const check = (label, ok, detalje = '') => {
  console.log(`${ok ? 'OK  ' : 'RØD '} ${label}${detalje ? ' - ' + detalje : ''}`);
  if (!ok) fund.push(label);
};

function blok(overskrift) {
  const start = kilde.findIndex((l) => overskrift.test(l));
  const aaben = kilde.findIndex((l, i) => i > start && l === '{');
  const luk = kilde.findIndex((l, i) => i > aaben && l === '}');
  if (start < 0 || aaben < 0 || luk < 0) throw new Error('blokken findes ikke: ' + overskrift.source);
  return kilde.slice(aaben, luk + 1).join('\n');
}

function kopi() {
  const D = mkdtempSync(join(tmpdir(), 'cmcp-claims-mut-'));
  for (const sti of ['README.md', 'gemini-extension.json', 'server.json']) {
    if (existsSync(join(ROD, sti))) cpSync(join(ROD, sti), join(D, sti));
  }
  for (const sti of ['docs', 'helper/Sources']) cpSync(join(ROD, sti), join(D, sti), { recursive: true });
  cpSync(join(ROD, 'mcp-server'), join(D, 'mcp-server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  if (existsSync(join(ROD, 'mcp-server', 'node_modules'))) symlinkSync(join(ROD, 'mcp-server', 'node_modules'), join(D, 'mcp-server', 'node_modules'));
  mkdirSync(join(D, 'test'));
  return D;
}

/// Koerer een paastandsblok paa en kopi og svarer med udfaldet af de tjek, der begynder med «<nr>».
async function koer(D, overskrift, nr) {
  const udfald = [];
  const kode = blok(overskrift).replace(/import\.meta\.url/g, JSON.stringify('file://' + join(D, 'test', 'claims.mjs')));
  await new AsyncFunction('ROOT', 'join', 'check', kode)(D, join, (label, ok, detalje = '') => udfald.push({ label, ok, detalje }));
  const egne = udfald.filter((u) => new RegExp('^' + nr + '[a-z]?\\.').test(u.label));
  if (!egne.length) throw new Error('paastand ' + nr + ' skrev intet tjek');
  return { groen: egne.every((u) => u.ok), tekst: egne.filter((u) => !u.ok).map((u) => u.label + ': ' + u.detalje).join(' | ') };
}

const P15 = /^\/\/ -+ paastand 15$/;
const P49 = /^\/\/ 49\. /;
const SIDE = 'docs/docs/uninstall/index.html';

function plant(D, rel, gammel, ny) {
  const t = readFileSync(join(D, rel), 'utf8');
  if (!t.includes(gammel)) throw new Error('kan ikke plante fejlen, teksten findes ikke i ' + rel + ': ' + gammel);
  writeFileSync(join(D, rel), t.replace(gammel, () => ny));
}

{
  const D = kopi();
  const a = await koer(D, P15, '15');
  const b = await koer(D, P49, '49');
  check('0. uden plantede fejl er paastand 15 og 49 groenne', a.groen && b.groen, [a.tekst, b.tekst].filter(Boolean).join(' | '));
}
{
  const D = kopi();
  plant(D, SIDE, '</body>', '<!-- andres-tal --><p>Computer MCP has 99 tools.</p><!-- /andres-tal --></body>');
  const r = await koer(D, P15, '15');
  check('M1. eget tal i en andres-tal-region uden andet produkt goer paastand 15 roed', !r.groen, r.tekst);
}
{
  const D = kopi();
  plant(D, 'mcp-server/stjerne.js', "stderr.write(STJERNE_LINJE + '\\n');",
    "skriv(join(mappe, '.ekstra'), '1\\n', { mode: 0o600 });\n    stderr.write(STJERNE_LINJE + '\\n');");
  const r = await koer(D, P49, '49');
  check('M2. en ekstra fil i stjerne.js\' configMappe goer paastand 49 roed', !r.groen, r.tekst);
}
{
  const D = kopi();
  // 23/12-2026 (saml-w): paastand 15 tager kun en region ud, naar sidens egen tabel navngiver det andet produkt (<th scope="row">).
  plant(D, SIDE, '</body>', '<table><tr><th scope="row">Peekaboo</th><td><!-- andres-tal -->99 tools<!-- /andres-tal --></td></tr></table></body>');
  const r = await koer(D, P15, '15');
  check('M3. en andres-tal-region, der naevner et andet produkt, holder paastand 15 groen', r.groen, r.tekst);
}
{
  const D = kopi();
  plant(D, SIDE, '</body>', '<!-- andres-tal --><p>Unlike Peekaboo, Computer MCP has 99 tools.</p><!-- /andres-tal --></body>');
  const r = await koer(D, P15, '15');
  check('M4. eget tal i en region, der ogsaa naevner et andet produkt, goer paastand 15 roed', !r.groen, r.tekst);
}

console.log();
if (fund.length) { console.log(`RØD: ${fund.length} punkt(er) faldt: ${fund.join(' / ')}`); process.exit(1); }
console.log('GRØN: paastand 15 og 49 bliver roede paa de plantede fejl og tier paa andre produkters tal');
