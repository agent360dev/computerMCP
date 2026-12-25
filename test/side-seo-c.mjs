#!/usr/bin/env node
// test/side-seo-c.mjs - del D32c (planens B2, bundt c): head og strukturdata paa
// capability-matrix og de fem installationssider (Claude Code, Claude Desktop,
// Codex, Copilot, Cursor).
//
// Maaler KUN det, delen lover, ved at laese de seks HTML-filer med node:fs:
//   1. egen title (30-60 tegn) og meta description (120-160 tegn) pr. side, unik, med klientnavn + macOS
//   2. canonical, og:*, twitter:* (card/title/description/image) komplette og indbyrdes ens
//   3. gyldig JSON-LD: BreadcrumbList, TechArticle med datePublished/dateModified, SoftwareApplication
//      med softwareVersion = udgivne version, HowTo (3 trin = sidens egne "Step N"-overskrifter) paa installsiderne,
//      FAQPage bevaret
//   4. bevaret: tool-tal-markoererne fra scripts/sync-tal.py, ingen forbudte tekster, ingen trackere,
//      interne links peger paa filer der findes
// Ingen net, ingen node_modules, ingen midlertidige filer. Exit 0 = groen, 1 = roed (RØD: ...), 2 = opsaetning.

import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
const SITE = 'https://computermcp.dev';
const MIN_MODIFIED = '2026-12-21'; // dateModified paa de seks sider: dagen B2 bygges (21/12-2026) eller senere
const SIDER = [
  { slug: 'capability-matrix', type: 'matrix', navn: null, kort: null },
  { slug: 'install-claude-code', type: 'install', navn: /Claude Code/, kort: 'Claude Code' },
  { slug: 'install-claude-desktop', type: 'install', navn: /Claude Desktop/, kort: 'Claude Desktop' },
  { slug: 'install-codex', type: 'install', navn: /Codex/, kort: 'Codex' },
  { slug: 'install-copilot', type: 'install', navn: /Copilot/, kort: 'Copilot' },
  { slug: 'install-cursor', type: 'install', navn: /Cursor/, kort: 'Cursor' },
];

const fejl = [];
const rod = (side, tekst) => fejl.push(`RØD: ${side}: ${tekst}`);

// ---------- hjaelpere ----------
const ENT = { middot: '·', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rarr: '→', larr: '←', ndash: '–', mdash: '—', hellip: '…', times: '×' };
function dekod(s) {
  return String(s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-zA-Z]+);/g, (m, n) => (n in ENT ? ENT[n] : m));
}
const norm = (s) => dekod(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
function attrs(tag) {
  const o = {};
  for (const m of tag.matchAll(/([a-zA-Z][\w:-]*)\s*=\s*"([^"]*)"/g)) o[m[1].toLowerCase()] = dekod(m[2]);
  return o;
}
function laes(sti) {
  return readFileSync(sti, 'utf8');
}
const erDato = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
function walk(node, fn) {
  if (Array.isArray(node)) { node.forEach((n) => walk(n, fn)); return; }
  if (node && typeof node === 'object') {
    fn(node);
    for (const v of Object.values(node)) walk(v, fn);
  }
}
const harType = (o, t) => (Array.isArray(o['@type']) ? o['@type'].includes(t) : o['@type'] === t);
function find(rod_, t) {
  const ud = [];
  walk(rod_, (o) => { if (harType(o, t)) ud.push(o); });
  return ud;
}
const ORD = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'twenty-one', 'twenty-two', 'twenty-three', 'twenty-four', 'twenty-five', 'twenty-six', 'twenty-seven', 'twenty-eight', 'twenty-nine', 'thirty', 'thirty-one', 'thirty-two', 'thirty-three', 'thirty-four', 'thirty-five', 'thirty-six', 'thirty-seven', 'thirty-eight', 'thirty-nine', 'forty'];
function tilTal(tok) {
  const t = tok.toLowerCase();
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  return ORD.indexOf(t);
}

// ---------- opsaetning ----------
let version;
try {
  version = JSON.parse(laes(join(ROOT, 'plugin/.claude-plugin/plugin.json'))).version;
} catch (e) {
  console.error('OPSÆTNING: kan ikke laese plugin/.claude-plugin/plugin.json: ' + e.message);
  process.exit(2);
}
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('OPSÆTNING: plugin.json har ingen semver-version');
  process.exit(2);
}
const imorgen = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

// ---------- laes siderne ----------
const data = [];
for (const s of SIDER) {
  const sti = join(DOCS, 'docs', s.slug, 'index.html');
  if (!existsSync(sti)) { rod(s.slug, `docs/docs/${s.slug}/index.html findes ikke`); continue; }
  const html = laes(sti);
  const canon = `${SITE}/docs/${s.slug}/`;
  const hm = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
  const head = hm ? hm[1] : '';
  if (!hm) rod(s.slug, 'ingen <head>');
  const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const links = [...head.matchAll(/<link\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const titler = [...head.matchAll(/<title[^>]*>([\s\S]*?)<\/title>/gi)].map((m) => norm(m[1]));
  const meta = (nøgle) => metas.filter((a) => a.name === nøgle || a.property === nøgle).map((a) => a.content);
  const ld = [];
  let ldFejl = 0;
  for (const m of html.matchAll(/<script\s+type="application\/ld\+json"\s*>([\s\S]*?)<\/script>/gi)) {
    try { ld.push(JSON.parse(m[1])); } catch (e) { ldFejl++; rod(s.slug, 'JSON-LD kan ikke parses: ' + e.message); }
  }
  const synlig = norm(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' '));
  const h2 = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => norm(m[1]));
  const h1 = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => norm(m[1]));
  data.push({ s, sti, html, canon, head, metas, links, titler, meta, ld, ldFejl, synlig, h2, h1 });
}

const titlerSet = new Map();
const beskSet = new Map();
let N = null, L = null, S = null; // tool-tal paa tvaers af siderne

for (const d of data) {
  const { s, html, canon, titler, meta, ld, synlig, h2, h1 } = d;
  const side = s.slug;

  // 1. title + meta description
  if (titler.length !== 1) rod(side, `skal have praecis én <title>, har ${titler.length}`);
  const title = titler[0] || '';
  if (title.length < 30 || title.length > 60) rod(side, `title er ${title.length} tegn (skal vaere 30-60): «${title}»`);
  if (!/Computer MCP/.test(title)) rod(side, `title naevner ikke «Computer MCP»: «${title}»`);
  if (s.type === 'install') {
    if (!s.navn.test(title)) rod(side, `title naevner ikke klienten ${s.kort}: «${title}»`);
    if (!/computer use MCP/i.test(title)) rod(side, `title mangler soegetermen «computer use MCP» (klientvarianten foer hovedtermen): «${title}»`);
    if (!/·\s*Computer MCP$/.test(title)) rod(side, `title skal ende paa «· Computer MCP»: «${title}»`);
  }
  titlerSet.set(title, [...(titlerSet.get(title) || []), side]);

  const beskr = meta('description');
  if (beskr.length !== 1) rod(side, `skal have praecis én meta description, har ${beskr.length}`);
  const besk = beskr[0] || '';
  if (besk.length < 120 || besk.length > 160) rod(side, `meta description er ${besk.length} tegn (skal vaere 120-160): «${besk}»`);
  if (!/macOS/.test(besk)) rod(side, 'meta description naevner ikke «macOS»');
  if (s.type === 'install' && !s.navn.test(besk)) rod(side, `meta description naevner ikke klienten ${s.kort}`);
  beskSet.set(besk, [...(beskSet.get(besk) || []), side]);

  const robots = meta('robots').join(',');
  if (/noindex|nofollow/i.test(robots)) rod(side, `meta robots spaerrer indeksering: ${robots}`);
  if (!/<html[^>]*\blang="en"/i.test(html)) rod(side, '<html lang="en"> mangler');
  if (h1.length !== 1) rod(side, `skal have praecis én <h1>, har ${h1.length}`);

  // 2. canonical, og:, twitter:
  const kanon = d.links.filter((a) => (a.rel || '').toLowerCase() === 'canonical');
  if (kanon.length !== 1) rod(side, `skal have praecis ét link rel=canonical, har ${kanon.length}`);
  else if (kanon[0].href !== canon) rod(side, `canonical er «${kanon[0].href}», skal vaere «${canon}»`);
  const én = (n) => { const v = meta(n); if (v.length !== 1 || !v[0]) { rod(side, `${n} mangler eller staar flere gange (${v.length})`); return ''; } return v[0]; };
  const ogType = én('og:type');
  if (ogType && ogType !== 'article') rod(side, `og:type er «${ogType}», skal vaere «article»`);
  const ogSite = én('og:site_name');
  if (ogSite && ogSite !== 'Computer MCP') rod(side, `og:site_name er «${ogSite}», skal vaere «Computer MCP»`);
  const ogTitle = én('og:title');
  if (ogTitle) {
    if (ogTitle.length < 20 || ogTitle.length > 70) rod(side, `og:title er ${ogTitle.length} tegn (skal vaere 20-70)`);
    if (title && !title.startsWith(ogTitle)) rod(side, `og:title «${ogTitle}» skal vaere title uden « · Computer MCP»-halen`);
    if (s.type === 'install' && !s.navn.test(ogTitle)) rod(side, `og:title naevner ikke klienten ${s.kort}`);
  }
  const ogBesk = én('og:description');
  if (ogBesk && ogBesk !== besk) rod(side, 'og:description skal vaere ens med meta description');
  const ogUrl = én('og:url');
  if (ogUrl && ogUrl !== canon) rod(side, `og:url er «${ogUrl}», skal vaere «${canon}»`);
  const ogBillede = én('og:image');
  if (ogBillede) {
    if (!ogBillede.startsWith(SITE + '/')) rod(side, `og:image skal ligge paa ${SITE}/ (er «${ogBillede}»)`);
    else if (!existsSync(join(DOCS, ogBillede.slice(SITE.length + 1)))) rod(side, `og:image peger paa en fil, der ikke findes i docs/: ${ogBillede}`);
  }
  if (én('og:image:width') && meta('og:image:width')[0] !== '1200') rod(side, 'og:image:width skal vaere 1200');
  if (én('og:image:height') && meta('og:image:height')[0] !== '630') rod(side, 'og:image:height skal vaere 630');
  const twCard = én('twitter:card');
  if (twCard && twCard !== 'summary_large_image') rod(side, `twitter:card er «${twCard}», skal vaere «summary_large_image»`);
  const twTitle = én('twitter:title');
  if (twTitle && ogTitle && twTitle !== ogTitle) rod(side, 'twitter:title skal vaere ens med og:title');
  const twBesk = én('twitter:description');
  if (twBesk && twBesk !== besk) rod(side, 'twitter:description skal vaere ens med meta description');
  const twBillede = én('twitter:image');
  if (twBillede && ogBillede && twBillede !== ogBillede) rod(side, 'twitter:image skal vaere ens med og:image');

  // 3. JSON-LD
  const alle = [];
  ld.forEach((b) => (Array.isArray(b) ? b.forEach((x) => alle.push(x)) : alle.push(b)));
  const top = alle.filter((x) => x && typeof x === 'object');
  const ids = [];
  for (const n of top) {
    if (n['@context'] !== 'https://schema.org') rod(side, `JSON-LD-node ${n['@type']} mangler «@context»: «https://schema.org»`);
    if (n['@id'] !== undefined) ids.push(n['@id']);
  }
  for (const t of ['BreadcrumbList', 'TechArticle', 'FAQPage', 'HowTo']) {
    for (const n of top.filter((x) => harType(x, t))) {
      if (typeof n['@id'] !== 'string' || !n['@id'].startsWith(canon + '#')) rod(side, `${t} skal have @id der starter med «${canon}#»`);
    }
  }
  if (new Set(ids).size !== ids.length) rod(side, 'to JSON-LD-noder har samme @id');

  // BreadcrumbList
  const bc = top.filter((x) => harType(x, 'BreadcrumbList'));
  if (bc.length !== 1) rod(side, `skal have praecis én BreadcrumbList, har ${bc.length}`);
  else {
    const it = bc[0].itemListElement;
    const forventet = s.type === 'install' ? 3 : 2;
    if (!Array.isArray(it) || it.length < forventet || (s.type === 'install' && it.length !== 3)) rod(side, `BreadcrumbList skal have ${s.type === 'install' ? 'præcis 3' : 'mindst 2'} led`);
    else {
      it.forEach((x, i) => {
        if (x.position !== i + 1) rod(side, `BreadcrumbList-led ${i + 1} har position ${x.position}`);
        if (!x.name || typeof x.name !== 'string') rod(side, `BreadcrumbList-led ${i + 1} mangler name`);
        if (typeof x.item !== 'string' || !x.item.startsWith(SITE + '/')) rod(side, `BreadcrumbList-led ${i + 1} mangler item paa ${SITE}/`);
      });
      if (it[0].item !== SITE + '/') rod(side, `BreadcrumbList foerste led skal pege paa ${SITE}/`);
      if (it[it.length - 1].item !== canon) rod(side, `BreadcrumbList sidste led skal pege paa ${canon}`);
    }
  }

  // TechArticle
  const ta = top.filter((x) => harType(x, 'TechArticle'));
  if (ta.length !== 1) rod(side, `skal have praecis én TechArticle, har ${ta.length}`);
  else {
    const a = ta[0];
    if (!a.headline || a.headline.length > 110) rod(side, 'TechArticle.headline mangler eller er over 110 tegn');
    if (!a.description) rod(side, 'TechArticle.description mangler');
    if (a.url !== canon) rod(side, `TechArticle.url skal vaere ${canon}`);
    if (a.inLanguage !== 'en') rod(side, 'TechArticle.inLanguage skal vaere «en»');
    for (const k of ['author', 'publisher']) {
      if (!a[k] || a[k].name !== 'Agent360') rod(side, `TechArticle.${k} skal vaere Organization «Agent360»`);
    }
    if (!erDato(a.datePublished)) rod(side, `TechArticle.datePublished mangler eller er ikke en gyldig dato (YYYY-MM-DD): ${a.datePublished}`);
    if (!erDato(a.dateModified)) rod(side, `TechArticle.dateModified mangler eller er ikke en gyldig dato (YYYY-MM-DD): ${a.dateModified}`);
    else {
      if (a.dateModified < MIN_MODIFIED) rod(side, `TechArticle.dateModified er ${a.dateModified} - skal vaere ${MIN_MODIFIED} eller senere (siden er rettet nu)`);
      if (a.dateModified > imorgen) rod(side, `TechArticle.dateModified ${a.dateModified} ligger i fremtiden`);
      if (erDato(a.datePublished) && a.datePublished > a.dateModified) rod(side, 'datePublished ligger efter dateModified');
    }
  }

  // SoftwareApplication med softwareVersion fra én kilde
  const sa = find(top, 'SoftwareApplication');
  if (sa.length < 1) rod(side, 'SoftwareApplication mangler');
  for (const a of sa) {
    if (a.name !== 'Computer MCP') rod(side, 'SoftwareApplication.name skal vaere «Computer MCP»');
    if (!/macOS/.test(a.operatingSystem || '')) rod(side, 'SoftwareApplication.operatingSystem skal naevne macOS');
    if (!a.applicationCategory) rod(side, 'SoftwareApplication.applicationCategory mangler');
    if (!a.offers || String(a.offers.price) !== '0') rod(side, 'SoftwareApplication.offers.price skal vaere «0»');
    if (a.softwareVersion !== version) rod(side, `SoftwareApplication.softwareVersion er «${a.softwareVersion}» - skal vaere udgivne version «${version}» (plugin/.claude-plugin/plugin.json)`);
  }

  // HowTo (kun installsiderne): tre trin = sidens egne «Step N»-overskrifter
  const ht = top.filter((x) => harType(x, 'HowTo'));
  if (s.type === 'install') {
    if (ht.length !== 1) rod(side, `skal have praecis én HowTo, har ${ht.length}`);
    else {
      const h = ht[0];
      if (!h.name || (s.navn && !s.navn.test(h.name))) rod(side, `HowTo.name mangler eller naevner ikke ${s.kort}`);
      if (!h.description) rod(side, 'HowTo.description mangler');
      if (h.totalTime !== 'PT2M') rod(side, `HowTo.totalTime skal vaere «PT2M» (siden siger «about two minutes»), er «${h.totalTime}»`);
      if (!/about two minutes/i.test(synlig)) rod(side, 'siden siger ikke laengere «about two minutes», men HowTo.totalTime staar paa PT2M');
      const trin = Array.isArray(h.step) ? h.step : [];
      if (trin.length !== 3) rod(side, `HowTo skal have præcis 3 trin, har ${trin.length}`);
      trin.forEach((t, i) => {
        const nr = i + 1;
        if (!harType(t, 'HowToStep')) rod(side, `HowTo-trin ${nr} er ikke en HowToStep`);
        if (t.position !== nr) rod(side, `HowTo-trin ${nr} har position ${t.position}`);
        if (typeof t.name !== 'string' || !t.name) { rod(side, `HowTo-trin ${nr} mangler name`); return; }
        if (!h2.some((x) => x.toLowerCase() === `step ${nr}: ${t.name.toLowerCase()}`)) rod(side, `HowTo-trin ${nr} «${t.name}» matcher ikke en <h2> «Step ${nr}: …» paa siden`);
        const tx = t.text;
        if (typeof tx !== 'string' || tx.length < 40 || tx.length > 400) rod(side, `HowTo-trin ${nr}.text skal vaere 40-400 tegn`);
        else {
          if (nr === 1 && !tx.includes('@agent360/computer-mcp')) rod(side, 'HowTo-trin 1.text skal naevne pakken @agent360/computer-mcp');
          if (nr === 2 && !(tx.includes('Accessibility') && tx.includes('Screen Recording'))) rod(side, 'HowTo-trin 2.text skal naevne Accessibility og Screen Recording');
          if (nr === 3 && !tx.includes('computer_permissions')) rod(side, 'HowTo-trin 3.text skal naevne computer_permissions');
        }
      });
    }
  } else if (ht.length > 0) {
    rod(side, 'capability-matrix er ingen vejledning og skal ikke have HowTo');
  }

  // FAQPage bevaret (kun installsiderne har en)
  if (s.type === 'install') {
    const fq = top.filter((x) => harType(x, 'FAQPage'));
    if (fq.length !== 1) rod(side, `skal have praecis én FAQPage, har ${fq.length}`);
    else {
      const sp = Array.isArray(fq[0].mainEntity) ? fq[0].mainEntity : [];
      if (sp.length < 7) rod(side, `FAQPage har ${sp.length} spoergsmaal - skal bevare mindst 7`);
      for (const q of sp) {
        if (!q.name || !q.acceptedAnswer || !q.acceptedAnswer.text) rod(side, `FAQPage-spoergsmaal uden svar: «${q.name}»`);
        else if (!synlig.includes(norm(q.name))) rod(side, `FAQPage-spoergsmaalet «${q.name}» staar ikke paa selve siden`);
      }
    }
  }

  // 4. bevaret: tool-tal-markoerer fra scripts/sync-tal.py (samme moenstre som scriptet)
  const ordAlt = [...ORD].sort((a, b) => b.length - a.length).join('|');
  const re = new RegExp(`(?<!-)\\b(\\d+|${ordAlt})\\s+(read |reading |write )?tools\\b`, 'gi');
  let fundet = 0;
  for (const m of html.matchAll(re)) {
    const tal = tilTal(m[1]);
    if (tal < 0) continue;
    fundet++;
    const art = (m[2] || '').trim();
    if (art === '') { if (N === null) N = tal; else if (N !== tal) rod(side, `tool-tallet «${m[0]}» er ${tal}, andre sider siger ${N}`); }
    else if (art === 'write') { if (S === null) S = tal; else if (S !== tal) rod(side, `skrive-tallet «${m[0]}» er ${tal}, andre sider siger ${S}`); }
    else { if (L === null) L = tal; else if (L !== tal) rod(side, `laese-tallet «${m[0]}» er ${tal}, andre sider siger ${L}`); }
  }
  if (fundet < 2) rod(side, 'tool-tal-markoererne («N tools», «N read tools», «N write tools») fra scripts/sync-tal.py er forsvundet');
  if (s.type === 'matrix') {
    if (!/<h2[^>]*>\s*The [a-z-]+ tools\s*<\/h2>/i.test(html)) rod(side, 'overskriften «The <tal> tools» (sync-tal-markoer) mangler');
    if (!/\b[a-z-]+ reading tools\b/i.test(html)) rod(side, '«<tal> reading tools» (sync-tal-markoer) mangler');
  } else {
    if (!/\b\d+ tools\b/i.test(html)) rod(side, '«N tools» (sync-tal-markoer) mangler');
    if (!/\b\d+ read tools\b/i.test(html)) rod(side, '«N read tools» (sync-tal-markoer) mangler');
    if (!/\b[a-z-]+ write tools\b/i.test(html)) rod(side, '«<tal> write tools» (sync-tal-markoer) mangler');
  }

  // 4. forbudte tekster (relative tider, «ikke udgivet endnu»)
  const forbud = [
    [/\b\w+ (?:seconds?|minutes?|hours?|days?|weeks?|months?|years?) ago\b/i, 'relativ tid («… ago»)'],
    [/\b(?:last|this|next) (?:week|month|year|quarter)\b/i, 'relativ tid («last/this/next week/month/year»)'],
    [/\brecently\b/i, 'relativ tid («recently»)'],
    [/\byesterday\b/i, 'relativ tid («yesterday»)'],
    [/\bnot (?:been )?(?:published|released) yet\b/i, '«not released/published yet»-tekst'],
    [/\bnot yet (?:published|released)\b/i, '«not yet published/released»-tekst'],
    [/\bcoming soon\b/i, '«coming soon»'],
  ];
  for (const [mønster, hvad] of forbud) {
    const m = html.match(mønster);
    if (m) rod(side, `forbudt tekst: ${hvad}: «${m[0]}»`);
  }

  // 4. ingen trackere/cookies/eksterne scripts
  for (const m of html.matchAll(/<script\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if (a.src && /^(https?:)?\/\//i.test(a.src) && !a.src.startsWith(SITE + '/')) rod(side, `eksternt script: ${a.src}`);
  }
  if (/googletagmanager|google-analytics|gtag\(|fbq\(|plausible\.io|hotjar|document\.cookie|cookiebot/i.test(html)) rod(side, 'tracker eller cookie-kode fundet');

  // 4. interne links og ressourcer peger paa filer, der findes i traeet
  const mangler = new Set();
  for (const m of html.matchAll(/\b(?:href|src)="([^"]+)"/gi)) {
    let u = dekod(m[1]);
    if (u.startsWith('#') || /^(mailto:|tel:|javascript:|data:)/i.test(u)) continue;
    if (u.startsWith(SITE)) u = u.slice(SITE.length) || '/';
    else if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//')) continue;
    if (!u.startsWith('/')) { mangler.add(`relativt link ${u}`); continue; }
    const sti = u.split('#')[0].split('?')[0];
    const fil = join(DOCS, sti);
    let ok = false;
    if (sti === '/' || sti === '') ok = existsSync(join(DOCS, 'index.html'));
    else if (existsSync(fil)) ok = statSync(fil).isFile() || existsSync(join(fil, 'index.html'));
    if (!ok) mangler.add(u);
  }
  if (mangler.size) rod(side, `interne links peger paa filer der ikke findes: ${[...mangler].join(', ')}`);
}

// ---------- paa tvaers af siderne ----------
for (const [t, sider] of titlerSet) if (sider.length > 1) rod(sider.join(' + '), `samme title paa flere sider: «${t}»`);
for (const [b, sider] of beskSet) if (sider.length > 1) rod(sider.join(' + '), 'samme meta description paa flere sider');
if (N !== null && L !== null && S !== null && N !== L + S) rod('alle', `tool-tallene hænger ikke sammen: ${N} tools ≠ ${L} read + ${S} write`);
// søstersiden install-vscode (ejes af en anden del) maa ikke faa samme title/description som en af de seks - udledt af traeet
const vs = join(DOCS, 'docs', 'install-vscode', 'index.html');
if (existsSync(vs)) {
  const h = laes(vs);
  const t = (h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const b = (h.match(/<meta\s+name="description"\s+content="([^"]*)"/i) || [])[1];
  for (const d of data) {
    if (t && titlerSet.has(norm(t)) && d.titler[0] === norm(t)) rod(d.s.slug, 'samme title som install-vscode');
    if (b && d.meta('description')[0] === dekod(b)) rod(d.s.slug, 'samme meta description som install-vscode');
  }
}

// 5. FAQ'ens efterproevningsvej (SENERE 24, REVIEW-c S3): svaret «... a single grep for fetch, http or net ...» skal pege paa
// npm-pakkens kilde, ikke paa repoets (mcp-server/remote/ har netkode, men ligger ikke i pakken). Gaelder ALLE install-sider,
// ogsaa dem uden for SIDER, og binder synlig FAQ ordret til JSON-LD. Loeftet i svaret roeres ikke - kun hvor man efterproever.
const NETSPM = 'Does Computer MCP need an API key or an account?';
const NETSVAR = "You can verify that with a single grep for fetch, http or net in the npm package's source.";
const installSider = readdirSync(join(DOCS, 'docs'), { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name.startsWith('install-')).map((e) => e.name).sort();
if (installSider.length < 10) rod('FAQ', `kun ${installSider.length} install-sider fundet (mindst 10 ventet)`);
for (const slug of installSider) {
  const html = laes(join(DOCS, 'docs', slug, 'index.html'));
  const ldSvar = [];
  for (const m of html.matchAll(/<script\s+type="application\/ld\+json"\s*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(m[1]), (o) => { if (harType(o, 'Question') && o.name === NETSPM) ldSvar.push(norm(o.acceptedAnswer?.text || '')); });
    } catch (e) { rod(slug, 'JSON-LD kan ikke parses: ' + e.message); }
  }
  const indhold = (html.match(/<main\b[\s\S]*?<\/main>/i) || [''])[0];
  const synligeSvar = [...indhold.matchAll(/<details\b[^>]*>\s*<summary\b[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi)]
    .filter((m) => norm(m[1]) === NETSPM).map((m) => norm(m[2]));
  if (ldSvar.length !== 1 || synligeSvar.length !== 1) { rod(slug, `FAQ «${NETSPM}» skal staa én gang baade synligt og i JSON-LD (${synligeSvar.length} synlige, ${ldSvar.length} i JSON-LD)`); continue; }
  if (ldSvar[0] !== synligeSvar[0]) rod(slug, 'FAQ-svaret om API-noegle er ikke ordret ens synligt og i JSON-LD');
  if (!ldSvar[0].endsWith(NETSVAR)) rod(slug, "JSON-LD-svaret peger ikke paa npm-pakkens kilde");
  if (!synligeSvar[0].endsWith(NETSVAR)) rod(slug, "det synlige svar peger ikke paa npm-pakkens kilde");
}

// Samme saetning maa ikke staa i den gamle form paa nogen anden flade.
const flader = readdirSync(DOCS, { recursive: true }).filter((f) => /\.(html|txt|md)$/.test(f)).map((f) => join('docs', f));
for (const f of [...flader, 'README.md', 'llms-install.md', 'mcp-server/README.md', 'REMOTE.md', 'mcp-server/remote/PROTOCOL.md']) {
  if (/http\s+or\s+net\s+in\s+the\s+source/i.test(laes(join(ROOT, f)))) rod(f, 'den gamle efterproevningsvej «http or net in the source» staar her');
}

// Paastanden bindes til koden: npm-pakken maa ikke tage remote/ med.
const pakkeFiler = JSON.parse(laes(join(ROOT, 'mcp-server', 'package.json'))).files;
if (!Array.isArray(pakkeFiler) || !pakkeFiler.length) rod('mcp-server/package.json', '«files» mangler - saa ville remote/ komme med i pakken');
else for (const e of pakkeFiler) {
  const sti = e.replace(/^(\.\/|\/)+/, '');
  if (sti === '' || sti === '.' || sti.startsWith('*') || /^remote(\/|$)/.test(sti)) rod('mcp-server/package.json', `«files» tager remote/ med: «${e}»`);
}

if (fejl.length) {
  for (const f of fejl) console.error(f);
  console.error(`\n${fejl.length} ting mangler i de seks sider (D32c). Rød.`);
  process.exit(1);
}
console.log(`GRØN: D32c - de seks sider har egen title/description, komplet head, HowTo/Breadcrumb/TechArticle/SoftwareApplication ${version}, og markørerne er bevaret.`);
process.exit(0);
