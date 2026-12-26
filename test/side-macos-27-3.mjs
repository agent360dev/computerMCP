// SIDE macOS 27.3: the permission list has another name from macOS 27.3, and an app cannot be added to the
// «Accessibility» list there. Every guide that gives the old route must also give the new one, or link to it.
//
// The facts come from Anthropic's and Apple's guides, read on 25 December 2026. Nothing has been run on a Mac
// with macOS 27.3, so no surface may say that we tried it.
//
// The test only reads files (node:fs). No network, nothing written.
// Exit 0 = green, 1 = red («RØD: ...»), 2 = setup.
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DOCS = join(ROOT, 'docs');
if (!existsSync(DOCS)) { console.error('OPSÆTNING: docs/ findes ikke under ' + ROOT); process.exit(2); }

const fejl = [];
const roed = (fil, hvad) => fejl.push(`RØD: ${fil}: ${hvad}`);
const laes = (rel) => readFileSync(join(ROOT, rel), 'utf8');

// Visible text and structured data alike: tags, markdown links, emphasis and quote marks gone, entities decoded.
const flad = (t) => t.replace(/^[ \t]*>[ \t]?/gm, '').replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1')
  .replace(/<\/?[a-zA-Z][^<>]*>/g, '').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/\*\*|`/g, '').replace(/&nbsp;/g, ' ').replace(/&middot;/g, '·').replace(/&rsaquo;/g, '›').replace(/&rarr;/g, '→')
  .replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

const HEL = 'macOS 27.3 or later: the list is called System & App Protection Override. Open System Settings > Privacy & Security > '
  + 'System & App Protection Override, click +, choose the app, then choose Override System Protections (Apple\'s guide says Bypass System Protections) and confirm the warnings '
  + 'with your password. Do not pick Choose Apps: Computer MCP would then only reach the apps you picked. On macOS 27.0 to 27.2 '
  + 'the list is called Device Control and Data Access. A permission you gave before the update stays in place.';
const KILDE = "These steps follow Anthropic's and Apple's guides, read on 25 December 2026. We have not run them on a Mac with macOS 27.3 yet.";
const KILDE_LINKS = ['https://code.claude.com/docs/en/computer-use', 'https://support.apple.com/en-us/149699'];
const KORT = 'On macOS 27.3 or later the list has a new name. See the steps for macOS 27.3.';

// ---- 1. the troubleshooting page holds the target of every short note ----------------------------
const FEJLSIDE = 'docs/troubleshooting.html';
{
  const h = laes(FEJLSIDE);
  if ((h.match(/\sid="macos-27-3"/g) || []).length !== 1) roed(FEJLSIDE, 'skal have præcis ét id="macos-27-3"');
  const blok = (h.match(/<div class="box" id="macos-27-3">[\s\S]*?<\/div>/) || [''])[0];
  for (const ord of ['System & App Protection Override', 'Override System Protections', 'Choose Apps', 'Device Control and Data Access']) {
    if (!flad(blok).includes(ord)) roed(FEJLSIDE, `blokken #macos-27-3 mangler «${ord}»`);
  }
  // the old route stands first
  const gammel = flad(h).indexOf('Privacy & Security → Accessibility');
  const ny = flad(h).indexOf('macOS 27.3 or later:');
  if (gammel < 0 || ny < 0 || gammel > ny) roed(FEJLSIDE, 'den gamle vej skal stå før den nye');
}

// ---- 2. the full text ----------------------------------------------------------------------------
const MED_KILDE = [FEJLSIDE, 'README.md', 'mcp-server/README.md'];
for (const rel of [...MED_KILDE, 'docs/llms-install.md', 'llms-install.md']) {
  const raa = laes(rel);
  const t = flad(raa);
  if (!t.includes(HEL)) roed(rel, 'mangler den fulde udgave ord for ord');
  if (MED_KILDE.includes(rel)) {
    if (!t.includes(KILDE)) roed(rel, 'mangler kildelinjen ord for ord');
    for (const u of KILDE_LINKS) if (!raa.includes(u)) roed(rel, `kildelinjen mangler linket ${u}`);
  }
}

// ---- 3. the short note on the install pages, uninstall, the front page and Remote ----------------
const installsider = readdirSync(join(DOCS, 'docs')).filter((d) => d.startsWith('install-')).map((d) => `docs/docs/${d}/index.html`);
if (installsider.length < 10) roed('docs/docs', `fandt kun ${installsider.length} installationssider`);
for (const rel of [...installsider, 'docs/docs/uninstall/index.html', 'docs/index.html', 'docs/remote/index.html', 'REMOTE.md']) {
  const raa = laes(rel);
  if (!raa.includes('#macos-27-3')) roed(rel, 'linker ikke til #macos-27-3');
  const t = flad(raa);
  if (!t.includes(KORT)) roed(rel, 'mangler den korte udgave ord for ord');
}

// ---- 4. every surface that gives the old route also gives the new one (found by search) ----------
const gaa = (dir) => readdirSync(join(ROOT, dir)).flatMap((n) => {
  const rel = `${dir}/${n}`;
  return statSync(join(ROOT, rel)).isDirectory() ? gaa(rel) : /\.(html|md|txt)$/.test(n) ? [rel] : [];
});
const flader = [...gaa('docs'), 'README.md', 'mcp-server/README.md', 'REMOTE.md', 'llms-install.md'];
const UNDTAGET = {
  'docs/security.html': 'legal text, locked: changed only with the owner\'s yes to the wording',
  'docs/privacy.html': 'legal text, locked: changed only with the owner\'s yes to the wording',
};
const GAMMEL_VEJ = /Privacy (?:&|and) Security\b[\s\S]{0,300}?\bAccessibility\b/;
let medVej = 0;
for (const rel of flader) {
  if (UNDTAGET[rel]) continue;
  const raa = laes(rel);
  if (!GAMMEL_VEJ.test(flad(raa))) continue;
  medVej++;
  if (!flad(raa).includes('System & App Protection Override') && !raa.includes('#macos-27-3')) {
    roed(rel, 'giver vejen «Privacy & Security > … Accessibility» uden den nye vej eller linket til #macos-27-3');
  }
}
// calibration: the search must see the routes we know are there, in each of the forms they are written in
if (medVej < 15) roed('søgningen', `fandt kun ${medVej} flader med den gamle vej (mindst 15 kendes)`);
for (const s of ['System Settings &rarr; Privacy &amp; Security &rarr; Accessibility', 'System Settings › Privacy &amp; Security › Accessibility',
  '**System Settings → Privacy & Security →\nAccessibility**', 'open Privacy and Security, switch that app on under Accessibility']) {
  if (!GAMMEL_VEJ.test(flad(s))) roed('søgningen', `ser ikke formen «${s}»`);
}

// ---- 5. every link to #macos-27-3 lands -----------------------------------------------------------
for (const rel of flader) {
  const raa = laes(rel);
  const links = [...raa.matchAll(/href="([^"]*#macos-27-3)"/g), ...raa.matchAll(/\]\(([^)\s]*#macos-27-3)\)/g)].map((m) => m[1]);
  for (const u of links) {
    const sti = u.split('#')[0].replace(/^https:\/\/computermcp\.dev/, '');
    const maal = sti === '' ? rel : sti.startsWith('/') ? `docs${sti}` : join(dirname(rel), sti);
    if (!existsSync(join(ROOT, maal))) roed(rel, `linket ${u} peger på en fil, der ikke findes (${maal})`);
    else if (!/\sid="macos-27-3"/.test(laes(maal))) roed(rel, `linket ${u} peger på en fil uden id="macos-27-3" (${maal})`);
  }
}

// ---- 6. nothing says that we have tried it on 27.3 ------------------------------------------------
const VI_PROEVEDE = [
  /\b(we|I)(?: have|'ve)? (?:tested|tried|ran|run|measured|verified|confirmed|checked)\b[^.]{0,100}\b27\.3\b/i,
  /\b(?:tested|measured|verified|confirmed|works) (?:by us )?on (?:a Mac with )?(?:macOS )?27\.3\b/i,
  /\bon (?:macOS )?27\.3\b[^.]{0,40}\b(we (?:tested|tried|ran|measured|verified|confirmed)|(?:has been|is|was) (?:tested|measured|verified))\b/i,
];
for (const s of ['We have tested this on macOS 27.3.', 'Measured on macOS 27.3', 'We tried it on a Mac with macOS 27.3', 'On macOS 27.3 this is tested']) {
  if (!VI_PROEVEDE.some((r) => r.test(s))) roed('kalibrering', `fanger ikke «${s}»`);
}
for (const rel of [...flader, ...Object.keys(UNDTAGET)]) {
  const t = flad(laes(rel));
  for (const r of VI_PROEVEDE) { const m = t.match(r); if (m) roed(rel, `siger, at det er prøvet på 27.3: «${m[0]}»`); }
}

if (fejl.length) {
  for (const f of fejl) console.error(f);
  console.error(`\n${fejl.length} fund (side-macos-27-3).`);
  process.exit(1);
}
console.log(`side-macos-27-3: grøn - ${medVej} flader med den gamle vej, alle med den nye; ${installsider.length} installationssider linker til #macos-27-3.`);
