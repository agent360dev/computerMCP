#!/usr/bin/env node
// side-seo-a.mjs - del D32a (B2 bundt a): sitemap.xml, robots.txt, llms.txt og forsidens <head>.
//
// Hvad prøven måler (kun delens egen leverance, ingen andre deles filer kræves):
//   docs/sitemap.xml   hver af de 24 sider som fandtes da delen blev klargjort har <loc> + gyldig <lastmod>;
//                      hver <loc> peger paa en fil der findes; ingen 404-side eller verifikationsfil.
//   docs/robots.txt    ni navngivne crawlere (GPTBot ... Bingbot) har hver sin gruppe med Allow: / og ingen
//                      Disallow; Sitemap-linjen staar der stadig.
//   docs/llms.txt      llmstxt.org-form (H1, citat-resume, H2-sektioner Install/Learn/Compare/Use cases/Reference),
//                      hver side med fuld adresse og en linje om den, rigtigt repo, soesterprojekt, fire navne,
//                      FORBEHOLD-markoererne bevaret.
//   docs/index.html    title/meta/canonical/og/twitter, gyldig ld+json (SoftwareApplication med softwareVersion fra
//                      plugin/.claude-plugin/plugin.json, alternateName, sameAs, dateModified), definitionssaetningen
//                      oeverst, /compare/ og /use-cases/with-browser-mcp/ linket, alle sider naaet fra forsiden,
//                      alle interne links peger paa filer der findes, intet andet <script> end ld+json,
//                      markoererne FORBEHOLD/STJERNER/MERE bevaret.
//   Alle fire: ingen relative tider, ingen «not released yet», ingen 0.1.0, ingen Agent360dk.
//
// Prøven kører kun Nodes egne moduler, intet net. Exit 0 = grøn, 1 = rød («RØD: ...»), 2 = opsætning.

import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
const HOST = 'https://computermcp.dev';

function opsaetning(tekst) {
  console.error('OPSÆTNING: ' + tekst);
  process.exit(2);
}

// De 24 sider der fandtes i samlegrenen da delen blev klargjort. Senere dele (D43-D45) lægger flere til; dem ejer D46.
const BASE_SIDER = [
  'index.html', 'security.html', 'tools.html', 'troubleshooting.html', 'privacy.html',
  'blog/index.html', 'blog/screenshot-password-leak.html', 'blog/driving-macos-from-an-ai-agent.html',
  'learn/computer-use-mcp/index.html', 'learn/mcp-security/index.html', 'learn/owasp-mcp-top-10/index.html',
  'docs/capability-matrix/index.html',
  'docs/install-claude-code/index.html', 'docs/install-claude-desktop/index.html', 'docs/install-codex/index.html',
  'docs/install-copilot/index.html', 'docs/install-cursor/index.html', 'docs/install-vscode/index.html',
  'docs/uninstall/index.html', 'docs/when-not-to-use/index.html',
  'use-cases/unattended-runs/index.html', 'use-cases/with-browser-mcp/index.html',
  'use-cases/without-taking-over-your-screen/index.html',
  'compare/index.html',
];
const UDELAD = new Set(['404.html']);                       // ikke indekserbare
const erVerifikation = (rel) => /^google[0-9a-f]+\.html$/.test(rel);

const FIRE_NAVNE = ['Computer MCP', 'Agent360 Computer MCP', 'computerMCP', '@agent360/computer-mcp'];
const BOTS = ['*', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'PerplexityBot',
  'Google-Extended', 'Applebot-Extended', 'Bingbot'];
const REPO = 'https://github.com/agent360dev/computerMCP';
const NPM = 'https://www.npmjs.com/package/@agent360/computer-mcp';
const DEFINITION = 'Computer MCP is a free, open-source macOS MCP server that lets an AI agent use native Mac apps through the accessibility layer.';

// ------------------------------------------------------------------ hjælpere
const les = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function dekod(s) {
  return s
    .replace(/&nbsp;/g, ' ').replace(/&middot;/g, '\u00b7').replace(/&quot;/g, '"').replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}
const tekstAf = (html) => dekod(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function tags(html, navn) {
  const ud = [];
  const re = new RegExp('<' + navn + '\\b([^>]*)>', 'gi');
  let m;
  while ((m = re.exec(html))) {
    const attr = {};
    const are = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:="([^"]*)")?/g;
    let a;
    while ((a = are.exec(m[1]))) attr[a[1].toLowerCase()] = a[2] === undefined ? '' : dekod(a[2]);
    ud.push(attr);
  }
  return ud;
}
const metaIndhold = (html, nøgle, værdi) => tags(html, 'meta').filter(t => t[nøgle] === værdi).map(t => t.content);

const gyldigDato = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const i_dag = new Date().toISOString().slice(0, 10);
const i_morgen = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

// adresse paa sitet -> sti i docs/ (eller null)
function urlTilFil(url) {
  let sti;
  if (url.startsWith(HOST + '/') || url === HOST) sti = url.slice(HOST.length);
  else return null;
  sti = sti.split('#')[0].split('?')[0];
  if (sti === '' || sti.endsWith('/')) sti += 'index.html';
  return sti.replace(/^\//, '');
}
function filTilUrl(rel) {                                    // 'docs/x/index.html' -> 'https://computermcp.dev/docs/x/'
  if (rel === 'index.html') return HOST + '/';
  if (rel.endsWith('/index.html')) return HOST + '/' + rel.slice(0, -'index.html'.length);
  return HOST + '/' + rel;
}
function fileFinder(rel) {
  const sti = join(DOCS, rel);
  return existsSync(sti) && statSync(sti).isFile();
}
// href/src paa en side i docs/ roden -> sti i docs/ (eller null hvis ekstern/anker)
function hrefTilFil(href) {
  const h = href.trim();
  if (h === '' || h.startsWith('#')) return null;
  if (/^(mailto:|tel:|data:)/i.test(h)) return null;
  if (/^https?:\/\//i.test(h)) return urlTilFil(h.replace(/^http:/i, 'https:'));
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return null;
  let sti = h.split('#')[0].split('?')[0].replace(/^\.\//, '').replace(/^\//, '');
  if (sti === '' || sti.endsWith('/')) sti += 'index.html';
  else if (!/\.[a-z0-9]+$/i.test(sti)) sti += '/index.html';
  return sti;
}

// ------------------------------------------------------------------ læs træet
const FILER = { sitemap: 'docs/sitemap.xml', robots: 'docs/robots.txt', llms: 'docs/llms.txt', index: 'docs/index.html' };
for (const f of Object.values(FILER)) if (!existsSync(join(ROOT, f))) opsaetning(`mangler ${f}`);
const plugin = join(ROOT, 'plugin/.claude-plugin/plugin.json');
if (!existsSync(plugin)) opsaetning('mangler plugin/.claude-plugin/plugin.json (kilden til softwareVersion)');
let PLUGIN_VERSION;
try { PLUGIN_VERSION = JSON.parse(readFileSync(plugin, 'utf8')).version; } catch { opsaetning('plugin.json er ikke gyldig JSON'); }
if (!/^\d+\.\d+\.\d+$/.test(PLUGIN_VERSION || '')) opsaetning('plugin.json har ingen version af formen x.y.z');

// 22/12-2026 (SENERE 40): forsidens SoftwareApplication.dateModified er UDGIVELSESDATOEN for den udgivne softwareVersion (npm latest),
// ikke sitemap-datoen: f497d67 satte den lig forsidens lastmod, og lastmod flytter sig ved hver nav-/footer-commit, saa en version fra
// 28/11 stod med datoen 22/12. UDGIVET er fastlaast her fra npm time (0.4.1 = 2026-11-28T12:35:16Z, maal/F1m-nulpunkt.md) og
// fe0eb84 «release: 0.4.1 er udgivet» (28/11). Git-maerket v0.4.1 staar paa f0ccef5 (README-commit 26/11) og er IKKE udgivelsesdatoen,
// saa maerket bruges ikke. En ny version skal tilfoejes her i samme commit, som flytter dens dato ind paa forsiden;
// er versionen ukendt, kraeves kun en rigtig dato der ikke ligger efter lastmod.
const UDGIVET = { '0.4.1': '2026-11-28', '0.5.0': '2026-12-26' };
const udgivelsesdato = (v) => UDGIVET[v] || null;
for (const s of BASE_SIDER) if (!fileFinder(s)) opsaetning(`siden docs/${s} findes ikke i træet - delen forventer de 24 sider fra samlegrenen`);

function htmlIDocs(dir = DOCS, ud = []) {
  for (const n of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, n.name);
    if (n.isDirectory()) htmlIDocs(p, ud);
    else if (n.name.endsWith('.html')) ud.push(relative(DOCS, p).split(sep).join('/'));
  }
  return ud;
}
const TRAE_SIDER = htmlIDocs().filter(r => !UDELAD.has(r) && !erVerifikation(r));
const EKSTRA = TRAE_SIDER.filter(r => !BASE_SIDER.includes(r));   // D43-D45 lægger sider til; D46 ejer deres sitemap-linje

// ------------------------------------------------------------------ forbudte tekster (alle fire filer)
const FORBUDT = [
  [/\b(months?|weeks?|days?|years?) ago\b/i, 'relativ tid («… ago»)'],
  [/\blast (week|month|year)\b/i, 'relativ tid («last week/month/year»)'],
  [/\brecently\b/i, 'relativ tid («recently»)'],
  [/\bnot (yet )?(released|published)\b/i, '«not released/published yet» maa aldrig staa paa siden'],
  [/\b0\.1\.0\b/, 'forældet version 0.1.0'],
  [/Agent360dk/, 'forældet GitHub-konto Agent360dk'],
];
function tjekForbudt(navn, tekst) {
  const p = [];
  for (const [re, hvad] of FORBUDT) { const m = tekst.match(re); if (m) p.push(`${navn}: ${hvad} - «${m[0]}»`); }
  return p;
}

// ------------------------------------------------------------------ sitemap
function tjekSitemap(t) {
  const p = [];
  if (!/^<\?xml version="1\.0" encoding="UTF-8"\?>/.test(t)) p.push('sitemap.xml: mangler XML-erklæringen');
  if (!/<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/.test(t) || !/<\/urlset>\s*$/.test(t)) p.push('sitemap.xml: urlset er ikke åbnet/lukket rigtigt');
  const blokke = [...t.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(m => m[1]);
  const poster = [];
  for (const b of blokke) {
    const loc = [...b.matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1].trim());
    const lm = [...b.matchAll(/<lastmod>([^<]*)<\/lastmod>/g)].map(m => m[1].trim());
    if (loc.length !== 1) { p.push(`sitemap.xml: en <url> har ${loc.length} <loc> (skal være 1)`); continue; }
    if (lm.length !== 1) p.push(`sitemap.xml: ${loc[0]} har ${lm.length} <lastmod> (skal være 1)`);
    poster.push({ loc: loc[0], lastmod: lm[0] });
  }
  const set = new Map();
  for (const x of poster) {
    if (set.has(x.loc)) p.push(`sitemap.xml: ${x.loc} står to gange`);
    set.set(x.loc, x.lastmod);
    const f = urlTilFil(x.loc);
    if (f === null) { p.push(`sitemap.xml: ${x.loc} hører ikke til ${HOST}`); continue; }
    if (!fileFinder(f)) p.push(`sitemap.xml: ${x.loc} peger på docs/${f}, som ikke findes`);
    if (UDELAD.has(f) || erVerifikation(f)) p.push(`sitemap.xml: ${x.loc} er ikke en side der skal indekseres`);
    if (x.lastmod !== undefined) {
      if (!gyldigDato(x.lastmod)) p.push(`sitemap.xml: ${x.loc} har lastmod «${x.lastmod}», som ikke er en gyldig dato (ÅÅÅÅ-MM-DD)`);
      else if (x.lastmod < '2026-09-01' || x.lastmod > i_morgen) p.push(`sitemap.xml: ${x.loc} har lastmod ${x.lastmod}, uden for 2026-09-01 .. i morgen`);
    }
  }
  for (const s of BASE_SIDER) if (!set.has(filTilUrl(s))) p.push(`sitemap.xml: ${filTilUrl(s)} mangler`);
  const forside = set.get(HOST + '/');
  if (forside !== undefined && gyldigDato(forside) && forside < '2026-12-21') p.push(`sitemap.xml: forsiden har lastmod ${forside}; delen ændrer forsiden 2026-12-21, så datoen skal være mindst den`);
  return { problemer: p, set };
}

// ------------------------------------------------------------------ robots
function tjekRobots(t) {
  const p = [];
  const grupper = new Map();                                  // agent (lowercase) -> regler
  let nuAgenter = [], harRegel = false;
  for (const raa of t.split('\n')) {
    const l = raa.replace(/#.*$/, '').trim();
    if (!l) continue;
    const m = l.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) { p.push(`robots.txt: uforståelig linje «${raa.trim()}»`); continue; }
    const k = m[1].toLowerCase();
    if (k === 'user-agent') {
      if (harRegel) { nuAgenter = []; harRegel = false; }
      nuAgenter.push(m[2].trim().toLowerCase());
      for (const a of nuAgenter) if (!grupper.has(a)) grupper.set(a, []);
    } else if (k === 'allow' || k === 'disallow') {
      harRegel = true;
      for (const a of nuAgenter) grupper.get(a).push([k, m[2].trim()]);
    }
  }
  for (const b of BOTS) {
    const regler = grupper.get(b.toLowerCase());
    if (!regler) { p.push(`robots.txt: ${b} har ingen egen gruppe (User-agent: ${b})`); continue; }
    if (!regler.some(([k, v]) => k === 'allow' && v === '/')) p.push(`robots.txt: ${b} mangler «Allow: /»`);
    if (regler.some(([k, v]) => k === 'disallow' && v !== '')) p.push(`robots.txt: ${b} har en Disallow - alle skal være tilladt`);
  }
  const sm = t.split('\n').filter(l => /^Sitemap:/i.test(l.trim()));
  if (sm.length !== 1 || sm[0].replace(/^Sitemap:\s*/i, '').trim() !== HOST + '/sitemap.xml') p.push(`robots.txt: skal have præcis én linje «Sitemap: ${HOST}/sitemap.xml»`);
  return p;
}

// ------------------------------------------------------------------ llms.txt
const SEKTION_FOR = (rel) => {
  if (rel === 'index.html') return null;                       // forsiden må stå i en egen indledende sektion
  if (/^docs\/install-/.test(rel)) return 'Install';
  if (/^learn\//.test(rel)) return 'Learn';
  if (rel === 'compare/index.html') return 'Compare';
  if (/^use-cases\//.test(rel)) return 'Use cases';
  if (/^blog\//.test(rel)) return null;                        // blog må ligge i en egen sektion
  return 'Reference';
};
function tjekLlms(t) {
  const p = [];
  const linjer = t.split('\n');
  const foerste = linjer.find(l => l.trim() !== '');
  if (foerste !== '# Computer MCP') p.push(`llms.txt: første linje skal være H1 «# Computer MCP» (er «${foerste}»)`);
  const iH1 = linjer.indexOf('# Computer MCP');
  const efter = iH1 >= 0 ? linjer.slice(iH1 + 1).find(l => l.trim() !== '') : undefined;
  if (!efter || !efter.startsWith('> ') || !/macOS/.test(efter + (linjer[iH1 + 2] || ''))) p.push('llms.txt: lige efter H1 skal citat-resuméet stå («> A macOS computer-use MCP server ...»)');
  const aabn = linjer.filter(l => l === '# FORBEHOLD').length, luk = linjer.filter(l => l === '# /FORBEHOLD').length;
  if (aabn !== 1 || luk !== 1 || linjer.indexOf('# FORBEHOLD') > linjer.indexOf('# /FORBEHOLD')) p.push('llms.txt: markørerne «# FORBEHOLD» / «# /FORBEHOLD» skal være bevaret, én af hver, i rækkefølge (scripts/sync-tal.py)');
  for (const [hvad, kilde] of [['repo', REPO], ['søsterprojekt Browser MCP', 'Browser MCP'], ['browsermcp.dev', 'browsermcp.dev'], ['npm-pakken', '@agent360/computer-mcp'],
    ['installguiden til agenter', HOST + '/llms-install.md']]) if (!t.includes(kilde)) p.push(`llms.txt: mangler ${hvad} («${kilde}»)`);
  for (const n of FIRE_NAVNE) if (!t.includes(n)) p.push(`llms.txt: mangler navnet «${n}»`);
  for (const h of ['What it is for', 'The three guarantees', 'Modes', 'Stopping', 'Honest limits']) if (!linjer.includes('## ' + h)) p.push(`llms.txt: afsnittet «## ${h}» er forsvundet`);
  // sektioner og punkter
  const sekt = new Map(); let nu = null;
  const punkter = [];
  for (const l of linjer) {
    const h = l.match(/^## (.+?)\s*$/);
    if (h) { nu = h[1]; if (!sekt.has(nu)) sekt.set(nu, []); continue; }
    const m = l.match(/^- \[([^\]]+)\]\((https?:\/\/[^)\s]+)\)(?::\s*(.*))?$/);
    if (m && nu) { const x = { titel: m[1], url: m[2], besk: (m[3] || '').trim(), sekt: nu }; sekt.get(nu).push(x); punkter.push(x); }
    else if (/^- \[/.test(l)) p.push(`llms.txt: punktet «${l.slice(0, 60)}» følger ikke formen «- [titel](adresse): beskrivelse»`);
  }
  for (const s of ['Install', 'Learn', 'Compare', 'Use cases', 'Reference']) if (!(sekt.get(s) || []).length) p.push(`llms.txt: sektionen «## ${s}» mangler eller er tom`);
  const set = new Set();
  for (const x of punkter) {
    if (set.has(x.url)) p.push(`llms.txt: ${x.url} står to gange`);
    set.add(x.url);
    if (x.besk.length < 20) p.push(`llms.txt: ${x.url} har ingen rigtig beskrivelse (mindst 20 tegn efter kolon)`);
    if (x.url.startsWith(HOST)) {
      const f = urlTilFil(x.url);
      if (!f || !fileFinder(f)) p.push(`llms.txt: ${x.url} peger på en fil der ikke findes`);
    }
  }
  for (const s of BASE_SIDER) {
    const url = filTilUrl(s);
    const x = punkter.find(q => q.url === url);
    if (!x) { p.push(`llms.txt: ${url} er ikke listet`); continue; }
    const rigtig = SEKTION_FOR(s);
    if (rigtig && x.sekt !== rigtig) p.push(`llms.txt: ${url} står under «${x.sekt}», skal stå under «${rigtig}»`);
  }
  return p;
}

// ------------------------------------------------------------------ forsiden
function ldBlokke(html) {
  const ud = [], p = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/type="application\/ld\+json"/i.test(m[1])) continue;
    try {
      const j = JSON.parse(m[2]);
      for (const n of Array.isArray(j) ? j : (j['@graph'] || [j])) ud.push(n);
    } catch (e) { p.push('index.html: en ld+json-blok er ikke gyldig JSON (' + e.message.slice(0, 60) + ')'); }
  }
  return { noder: ud, problemer: p };
}
const typeAf = (n) => [].concat(n['@type'] || []);

function tjekIndex(html, sitemapSet) {
  const p = [];
  // head
  const titler = [...html.matchAll(/<title>([\s\S]*?)<\/title>/g)].map(m => dekod(m[1]).trim());
  if (titler.length !== 1) p.push(`index.html: skal have præcis én <title> (har ${titler.length})`);
  else if (titler[0].length < 15 || titler[0].length > 60) p.push(`index.html: <title> er ${titler[0].length} tegn (skal være 15-60)`);
  const desc = metaIndhold(html, 'name', 'description');
  if (desc.length !== 1) p.push(`index.html: skal have præcis én meta description (har ${desc.length})`);
  else if (desc[0].length < 120 || desc[0].length > 155) p.push(`index.html: meta description er ${desc[0].length} tegn (skal være 120-155)`);
  const kanon = tags(html, 'link').filter(l => (l.rel || '') === 'canonical').map(l => l.href);
  if (kanon.length !== 1 || kanon[0] !== HOST + '/') p.push(`index.html: canonical skal være ${HOST}/ (er ${JSON.stringify(kanon)})`);
  const enMeta = (nøgle, værdi, hvad) => {
    const v = metaIndhold(html, nøgle, værdi);
    if (v.length !== 1 || !v[0].trim()) p.push(`index.html: mangler ${hvad} (præcis én, ikke tom)`);
    return v[0];
  };
  const ogTitle = enMeta('property', 'og:title', 'og:title'), ogDesc = enMeta('property', 'og:description', 'og:description');
  enMeta('property', 'og:type', 'og:type'); enMeta('property', 'og:site_name', 'og:site_name');
  const ogUrl = enMeta('property', 'og:url', 'og:url'); const ogImg = enMeta('property', 'og:image', 'og:image');
  enMeta('property', 'og:image:alt', 'og:image:alt');
  const twCard = enMeta('name', 'twitter:card', 'twitter:card'), twTitle = enMeta('name', 'twitter:title', 'twitter:title');
  const twDesc = enMeta('name', 'twitter:description', 'twitter:description'); const twImg = enMeta('name', 'twitter:image', 'twitter:image');
  if (titler.length === 1 && ogTitle && ogTitle !== titler[0]) p.push('index.html: og:title er ikke samme tekst som <title>');
  if (titler.length === 1 && twTitle && twTitle !== titler[0]) p.push('index.html: twitter:title er ikke samme tekst som <title>');
  if (desc.length === 1 && ogDesc && ogDesc !== desc[0]) p.push('index.html: og:description er ikke samme tekst som meta description');
  if (desc.length === 1 && twDesc && twDesc !== desc[0]) p.push('index.html: twitter:description er ikke samme tekst som meta description');
  if (ogUrl && ogUrl !== HOST + '/') p.push(`index.html: og:url skal være ${HOST}/`);
  if (twCard && twCard !== 'summary_large_image') p.push('index.html: twitter:card skal være summary_large_image');
  for (const [navn, u] of [['og:image', ogImg], ['twitter:image', twImg]]) {
    if (!u) continue;
    const f = urlTilFil(u);
    if (!f || !fileFinder(f)) p.push(`index.html: ${navn} (${u}) peger ikke på en fil der findes i docs/`);
  }
  for (const k of ['google-site-verification', 'msvalidate.01']) if (!metaIndhold(html, 'name', k).length) p.push(`index.html: meta ${k} (søgemaskinernes ejerskabsbevis) er forsvundet`);
  const llmsLink = tags(html, 'link').filter(l => (l.rel || '') === 'alternate' && /llms\.txt$/.test(l.href || ''));
  if (llmsLink.length !== 1) p.push('index.html: mangler <link rel="alternate" ... href="/llms.txt">');

  // ld+json
  const { noder, problemer } = ldBlokke(html);
  p.push(...problemer);
  const app = noder.filter(n => typeAf(n).includes('SoftwareApplication'));
  if (app.length !== 1) p.push(`index.html: skal have præcis én SoftwareApplication i ld+json (har ${app.length})`);
  else {
    const a = app[0];
    if (a.name !== 'Computer MCP') p.push(`index.html: SoftwareApplication.name skal være «Computer MCP»`);
    const navne = new Set([a.name, ...[].concat(a.alternateName || [])]);
    for (const n of FIRE_NAVNE) if (!navne.has(n)) p.push(`index.html: SoftwareApplication mangler skrivemåden «${n}» (name + alternateName)`);
    if (a.softwareVersion !== PLUGIN_VERSION) p.push(`index.html: softwareVersion er ${JSON.stringify(a.softwareVersion)}, skal være ${PLUGIN_VERSION} (plugin/.claude-plugin/plugin.json, den udgivne version)`);
    if (!/macOS\s*14/.test(a.operatingSystem || '')) p.push('index.html: operatingSystem skal nævne macOS 14');
    const sa = [].concat(a.sameAs || []);
    for (const u of [REPO, NPM]) if (!sa.includes(u)) p.push(`index.html: SoftwareApplication.sameAs mangler ${u}`);
    if (sa.some(u => /Agent360dk/i.test(u))) p.push('index.html: sameAs peger stadig på Agent360dk');
    if (!gyldigDato(a.dateModified)) p.push(`index.html: SoftwareApplication.dateModified skal være en gyldig dato (er ${JSON.stringify(a.dateModified)})`);
    else {
      if (a.dateModified > i_morgen) p.push('index.html: dateModified ligger i fremtiden');
      const forventet = udgivelsesdato(PLUGIN_VERSION);
      if (forventet && a.dateModified !== forventet) p.push(`index.html: SoftwareApplication.dateModified (${a.dateModified}) skal være udgivelsesdatoen for ${PLUGIN_VERSION} (${forventet}), ikke sidens ændringsdato`);
      const lm = sitemapSet && sitemapSet.get(HOST + '/');
      if (lm && a.dateModified > lm) p.push(`index.html: dateModified (${a.dateModified}) ligger efter forsidens lastmod i sitemap (${lm})`);
    }
    if (a.codeRepository !== REPO) p.push('index.html: codeRepository skal være ' + REPO);
    if (!a.offers || String(a.offers.price) !== '0') p.push('index.html: offers.price skal være 0 (gratis)');
  }
  const org = noder.filter(n => typeAf(n).includes('Organization') && n.name === 'Agent360');
  if (!org.length || !([].concat(org[0].sameAs || [])).includes('https://github.com/agent360dev')) p.push('index.html: Organization Agent360 med sameAs https://github.com/agent360dev er forsvundet');
  const faq = noder.filter(n => typeAf(n).includes('FAQPage'));
  if (faq.length !== 1 || !Array.isArray(faq[0].mainEntity) || faq[0].mainEntity.length < 5) p.push('index.html: FAQPage med mindst 5 spørgsmål er forsvundet');

  // ingen andre scripts, ingen sporing
  for (const s of tags(html, 'script')) if ((s.type || '').toLowerCase() !== 'application/ld+json') p.push('index.html: der er et <script> der ikke er ld+json - sitet lover at det ikke har andre');
  const spor = html.match(/googletagmanager|google-analytics|gtag\(|plausible\.io|hotjar|clarity\.ms|fathom|mixpanel|segment\.(com|io)|document\.cookie/i);
  if (spor) p.push(`index.html: sporing/cookies - «${spor[0]}»`);

  // markører
  const ordre = (a, b, navn) => { const i = html.indexOf(a), j = html.indexOf(b);
    if (html.split(a).length !== 2 || html.split(b).length !== 2 || i > j) p.push(`index.html: markøren ${navn} skal være bevaret, én af hver, i rækkefølge`); };
  ordre('<!-- FORBEHOLD -->', '<!-- /FORBEHOLD -->', 'FORBEHOLD');
  ordre('<!-- STJERNER -->', '<!-- /STJERNER -->', 'STJERNER');
  ordre('<!-- MERE -->', '<!-- /MERE -->', 'MERE');
  if (!/<a class="star"[^>]*aria-label="Star Computer MCP on GitHub, \d+ stars?"[^>]*>(?:(?!<\/a>)[\s\S])*<!-- STJERNER --><b>\d+<\/b><!-- \/STJERNER -->(?:(?!<\/a>)[\s\S])*<\/a>/.test(html)) p.push('index.html: stjerneknappen (<a class="star" ... aria-label ... <!-- STJERNER --><b>N</b><!-- /STJERNER -->) er ikke intakt (scripts/stjerner.py)');

  // main: definitionssætning først
  const main = (html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/) || [])[1];
  if (!main) p.push('index.html: <main> mangler');
  else {
    const foerste = main.match(/<p\b[^>]*>([\s\S]*?)<\/p>/);
    const h1 = main.search(/<h1\b/);
    const ft = foerste ? tekstAf(foerste[1]) : '';
    if (!ft.startsWith(DEFINITION)) p.push(`index.html: forsidens første afsnit skal begynde med definitionssætningen «${DEFINITION}»`);
    else {
      for (const n of FIRE_NAVNE) if (!ft.includes(n)) p.push(`index.html: definitionsafsnittet nævner ikke skrivemåden «${n}»`);
      if (foerste.index > h1 && h1 >= 0) p.push('index.html: definitionssætningen skal stå øverst, før <h1>');
    }
    if (!/<h1\b[^>]*>\s*Your agent uses your Mac like you do\.\s*<\/h1>/.test(main)) p.push('index.html: taglinen «Your agent uses your Mac like you do.» i <h1> skal bevares');
    if (!/class="sub"[^>]*>\s*Free and local\./.test(main)) p.push('index.html: underlinjen (class="sub") under taglinen skal bevares');
  }
  // links
  const mere = (html.match(/<!-- MERE -->([\s\S]*?)<!-- \/MERE -->/) || [])[1] || '';
  for (const href of ['./compare/', './use-cases/with-browser-mcp/']) {
    if (!tags(mere, 'a').some(a => (a.href === href || a.href === href.slice(1)))) p.push(`index.html: afsnittet «Go deeper» (mellem MERE-markørerne) skal linke til ${href}`);
    if (!tags(html.slice(html.indexOf('<footer')), 'a').some(a => (a.href === href || a.href === href.slice(1))) && href === './compare/') p.push(`index.html: footeren skal linke til ${href}`);
  }
  const naaet = new Set();
  const maal = [];
  for (const a of tags(html, 'a')) maal.push(['a href', a.href]);
  for (const l of tags(html, 'link')) maal.push(['link href', l.href]);
  for (const i of tags(html, 'img')) maal.push(['img src', i.src]);
  for (const s of tags(html, 'source')) maal.push(['source src', s.src]);
  for (const v of tags(html, 'video')) { maal.push(['video src', v.src]); maal.push(['video poster', v.poster]); }
  const brudte = [];
  for (const [hvad, v] of maal) {
    if (v === undefined || v === null) continue;
    if (/^\s*javascript:/i.test(v)) { p.push(`index.html: ${hvad} er javascript: - links skal virke uden JS`); continue; }
    const f = hrefTilFil(v);
    if (f === null) continue;
    if (!fileFinder(f)) brudte.push(`${hvad}=${v}`); else if (hvad === 'a href') naaet.add(f);
  }
  if (brudte.length) p.push(`index.html: ${brudte.length} interne links peger på filer der ikke findes: ${brudte.slice(0, 4).join(' | ')}`);
  const unaaet = BASE_SIDER.filter(s => s !== 'index.html' && !naaet.has(s));
  if (unaaet.length) p.push(`index.html: ${unaaet.length} sider kan ikke nås med ét klik fra forsiden: ${unaaet.slice(0, 4).join(', ')}`);
  void sitemapSet;
  return p;
}

// ------------------------------------------------------------------ kør
function alt(sitemapT, robotsT, llmsT, indexT) {
  const sm = tjekSitemap(sitemapT);
  return [
    ...sm.problemer, ...tjekRobots(robotsT), ...tjekLlms(llmsT), ...tjekIndex(indexT, sm.set),
    ...tjekForbudt('sitemap.xml', sitemapT), ...tjekForbudt('robots.txt', robotsT), ...tjekForbudt('llms.txt', llmsT), ...tjekForbudt('index.html', indexT),
  ];
}
const T = { sitemap: les(FILER.sitemap), robots: les(FILER.robots), llms: les(FILER.llms), index: les(FILER.index) };
const problemer = alt(T.sitemap, T.robots, T.llms, T.index);

if (problemer.length) {
  for (const x of problemer) console.log('RØD: ' + x);
  console.log(`RØD: ${problemer.length} fund i alt`);
  process.exit(1);
}

// Selvprøve: hver regel skal kunne blive rød. Kører kun når leverancen ellers er ren.
const mutanter = [
  ['sitemap uden lastmod', 'sitemap', (s) => s.replace(/<lastmod>[^<]*<\/lastmod>/g, '')],
  ['sitemap med en side væk', 'sitemap', (s) => s.replace(/<url><loc>https:\/\/computermcp\.dev\/compare\/<\/loc>.*?<\/url>\n/, '')],
  ['sitemap med ugyldig dato', 'sitemap', (s) => s.replace(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/, '<lastmod>2026-13-45</lastmod>')],
  ['robots uden GPTBot', 'robots', (s) => s.replace(/User-agent: GPTBot\nAllow: \/\n/, '')],
  ['robots med Disallow til ClaudeBot', 'robots', (s) => s.replace(/(User-agent: ClaudeBot\n)Allow: \//, '$1Disallow: /')],
  ['robots uden Sitemap', 'robots', (s) => s.replace(/Sitemap:.*\n?/, '')],
  ['llms uden sektionen Compare', 'llms', (s) => s.replace('\n## Compare\n', '\n## Samtale\n')],
  ['llms med en side væk', 'llms', (s) => s.replace(`${HOST}/use-cases/with-browser-mcp/`, `${HOST}/use-cases/findes-ikke/`)],
  ['llms uden FORBEHOLD-markør', 'llms', (s) => s.replace('# FORBEHOLD\n', '')],
  ['llms med relativ tid', 'llms', (s) => s + '\nUpdated recently.\n'],
  ['index med forkert softwareVersion', 'index', (s) => s.replace(`"softwareVersion": "${PLUGIN_VERSION}"`, '"softwareVersion": "9.9.9"')],
  ['index med dateModified = sitemap-datoen i stedet for udgivelsesdatoen', 'index', (s) => s.replace(/"dateModified": "\d{4}-\d{2}-\d{2}"/, '"dateModified": "2026-12-22"')],
  ['index med dateModified efter forsidens lastmod', 'index', (s) => s.replace(/"dateModified": "\d{4}-\d{2}-\d{2}"/, '"dateModified": "2099-01-01"')],
  ['index uden alternateName', 'index', (s) => s.replace(/"alternateName": \[[^\]]*\], /, '')],
  ['index med gammel sameAs', 'index', (s) => s.replace(REPO + '", "' + NPM, 'https://github.com/Agent360dk/computerMCP", "' + NPM)],
  ['index uden definitionssætningen', 'index', (s) => s.replace(/<p class="def">[\s\S]*?<\/p>\n/, '')],
  ['index uden MERE-markør', 'index', (s) => s.replace('<!-- MERE -->', '')],
  ['index uden link til sammenligning', 'index', (s) => s.replace(/href="\.\/compare\/"/g, 'href="./findes-ikke/"')],
  ['index med fremmed script', 'index', (s) => s.replace('</head>', '<script src="/x.js"></script></head>')],
  ['index med ødelagt ld+json', 'index', (s) => s.replace('<script type="application/ld+json">[{', '<script type="application/ld+json">[{{')],
  ['index uden canonical', 'index', (s) => s.replace(/<link rel="canonical"[^>]*>\n/, '')],
];
const fanget = [];
for (const [navn, hvilken, fn] of mutanter) {
  const k = { ...T };
  const ny = fn(T[hvilken]);
  if (ny === T[hvilken]) { fanget.push(`selvprøven kunne ikke anvende «${navn}» (teksten den leder efter findes ikke)`); continue; }
  k[hvilken] = ny;
  if (alt(k.sitemap, k.robots, k.llms, k.index).length === 0) fanget.push(`prøven bliver ikke rød af «${navn}»`);
}
if (fanget.length) {
  for (const x of fanget) console.log('RØD: ' + x);
  process.exit(1);
}
console.log(`GRØN: ${BASE_SIDER.length} sider i sitemap med lastmod, ${BOTS.length} crawlere tilladt, llms.txt dækker alle sider, forsidens head og ld+json er rigtige (softwareVersion ${PLUGIN_VERSION}), ${mutanter.length} selvprøver røde som de skal.`);
if (EKSTRA.length) console.log(`BEMÆRK: ${EKSTRA.length} sider i træet ud over de 24 (${EKSTRA.slice(0, 3).join(', ')}${EKSTRA.length > 3 ? ', ...' : ''}); deres linjer i sitemap/llms/forside ejes af D46.`);
process.exit(0);
