// Three claims in test/claims.mjs that only read files (no screen, no server, no state directory):
//   47  the count of read tools matches the code, in any phrasing
//   48  every copy-paste block on the install pages parses and names the right package
//   49  the uninstall page counts what the product leaves behind ("<N> things, one directory")
// claims.mjs needs a real Mac with a screen, so CI never runs it, and these three never ran on the
// pages added after it was written. This file runs the very same code: it cuts the three blocks out of
// claims.mjs by their markers, so there is one copy of each check and no drift. If a marker moves or
// a block stops printing its line, this file goes red instead of passing on nothing.
// Claim 15 (the tool count on every text surface) is left out on purpose: it reads "10 tools" on
// docs/compare/best-macos-mcp-servers as a claim about Computer MCP, but those are other products' counts.
// How to treat that is open (see the delivery notes), and an exemption written into the check would be a hole.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'test', 'claims.mjs'), 'utf8').split('\n');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// [claim number, first line of the header comment, number of check lines it must print]
const BLOKKE = [
  ['47', /^\/\/ 47\. /, 1],
  ['48', /^\/\/ 48\. /, 1],
  ['49', /^\/\/ 49\. /, 2],
];

const vist = [];
const fejl = [];
const check = (label, ok, detalje = '') => {
  vist.push({ label, ok });
  console.log(`${ok ? 'OK  ' : 'RØD '} ${label}${detalje ? ' - ' + detalje : ''}`);
};

for (const [nr, markoer, forventet] of BLOKKE) {
  const start = src.findIndex(l => markoer.test(l));
  if (start < 0) { fejl.push(`claim ${nr}: header comment not found in test/claims.mjs`); continue; }
  const aaben = src.findIndex((l, i) => i > start && l === '{');
  let luk = -1;
  for (let i = aaben + 1; i < src.length; i++) { if (src[i] === '}') { luk = i; break; } }
  if (aaben < 0 || luk < 0) { fejl.push(`claim ${nr}: block braces not found`); continue; }
  const kode = src.slice(aaben, luk + 1).join('\n')
    .replace(/import\.meta\.url/g, JSON.stringify('file://' + join(ROOT, 'test', 'claims.mjs')));
  const foer = vist.length;
  try {
    await new AsyncFunction('ROOT', 'join', 'check', kode)(ROOT, join, check);
  } catch (e) {
    fejl.push(`claim ${nr}: the block threw: ${String(e && e.message).slice(0, 120)}`);
    continue;
  }
  const antal = vist.length - foer;
  if (antal < forventet) fejl.push(`claim ${nr}: printed ${antal} check line(s), expected at least ${forventet}`);
}

for (const f of fejl) console.log(`RØD  ${f}`);
const roede = vist.filter(v => !v.ok).length + fejl.length;
if (roede) { console.log(`\nRØD: ${roede} problem(er) i claims 47/48/49 paa docs/ (${vist.length} checks)`); process.exit(1); }
console.log(`\nGRØN: claims 47, 48 og 49 holder paa alle sider i docs/ (${vist.length} checks)`);
