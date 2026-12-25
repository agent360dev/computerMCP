#!/usr/bin/env node
// side-fjern-server.mjs  --  D45 / planens del E5
// Maaler siden docs/docs/remove-mcp-server/index.html ("remove an MCP server"):
//   - findes, har title/description/canonical/og/twitter i den laengde og form planen kraever
//   - JSON-LD er gyldig og har BreadcrumbList + HowTo (et trin pr. klient) + FAQPage + dateModified,
//     og FAQ'en i JSON-LD er den synlige FAQ
//   - foerste saetning efter overskriften er det direkte svar (begge kommandoer)
//   - hver klient (Claude Code, Claude Desktop, Codex, Cursor, VS Code, GitHub Copilot) har sit
//     eget afsnit med de kommandoer/filer/stier, som repoets installsider allerede staar inde for
//   - alle interne links og ankre peger paa filer, der findes i traeet (ingen dode links)
//   - samme design som de oevrige undersider: /assets/site.css er linket, og topbjaelken indeholder
//     de links, som docs/assets/nav.html har (findes den ikke endnu: de links, uninstall-siden har)
//   - ingen relative tidsangivelser, ingen "not released yet", ingen sporing/cookies, ingen jura-tekst,
//     ingen paneltillaeg der ikke er udgivet
//   - selvtest: hver kontrol skifter til rod, naar den knaekkes (mutationer)
// Kraever IKKE D41's filer (assets/nav.html, site.css, site.js), forside-, sitemap- eller llms-links
// (D46 ejer dem). Kun Node's egne moduler. Intet net. Skriver intet.
// Exit 0 = groen, 1 = roed ("RØD: ..."), 2 = opsaetning.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
const SIDE_REL = 'docs/docs/remove-mcp-server/index.html';
const SIDE = join(ROOT, SIDE_REL);
const CANON = 'https://computermcp.dev/docs/remove-mcp-server/';
const KLIENTER = [
  { navn: 'Claude Code', krav: ['claude mcp remove', '/mcp'] },
  { navn: 'Claude Desktop', krav: ['claude_desktop_config.json', 'mcpServers', /Cmd\+Q|⌘Q/] },
  { navn: 'Codex', krav: ['codex mcp remove', 'codex mcp list', 'config.toml'] },
  { navn: 'Cursor', krav: ['~/.cursor/mcp.json', '.cursor/mcp.json', 'mcpServers'] },
  { navn: 'VS Code', krav: ['MCP: Open User Configuration', 'MCP: List Servers', 'servers'] },
  { navn: 'GitHub Copilot', krav: ['.vscode/mcp.json', 'mcpServers', 'MCP: List Servers'] },
];

if (!existsSync(DOCS) || !statSync(DOCS).isDirectory()) {
  console.error('OPSÆTNING: docs/ findes ikke under ' + ROOT + ' (koer prøven fra repoets rod)');
  process.exit(2);
}

// ---------- hjaelpere (ren tekst, ingen biblioteker) ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', rarr: '→', larr: '←',
  ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', copy: '©', times: '×' };
const dec = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
  .replace(/&([a-z]+);/gi, (m, n) => (n in ENT ? ENT[n] : m));
const ws = (s) => s.replace(/\s+/g, ' ').trim();
const BLOK = /<\/?(p|div|li|ol|ul|h[1-6]|br|tr|td|th|table|summary|details|section|pre|figure|figcaption|header|footer|main|nav|article|aside|blockquote)\b[^>]*>/gi;
const tekst = (h) => ws(dec(h.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
  .replace(/<!--[\s\S]*?-->/g, ' ').replace(BLOK, ' ').replace(/<[^>]+>/g, '')));
function attrs(tag) {
  const o = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) o[m[1].toLowerCase()] = m[2] ?? m[3] ?? '';
  return o;
}
const tags = (h, navn) => [...h.matchAll(new RegExp('<' + navn + '\\b[^>]*>', 'gi'))].map((m) => ({ raa: m[0], a: attrs(m[0]), i: m.index }));
const metaAf = (h, attr, nogle) => { const t = tags(h, 'meta').find((x) => x.a[attr] === nogle); return t ? dec(t.a.content ?? '') : null; };
const hrefsAf = (h) => [...h.matchAll(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => dec(m[1] ?? m[2] ?? ''));

function internSti(href) {
  const p = href.split('#')[0].split('?')[0];
  if (!p.startsWith('/') || p.startsWith('//')) return null;
  const sti = p === '/' ? join(DOCS, 'index.html') : p.endsWith('/') ? join(DOCS, p.slice(1), 'index.html') : join(DOCS, p.slice(1));
  return resolve(sti).startsWith(DOCS + sep) ? resolve(sti) : null;
}
const FAELLES_MANGLER_OK = new Set(['/assets/site.css', '/assets/site.js']); // D41 ejer dem; maa mangle her

function navForventet() {
  const navFil = join(DOCS, 'assets', 'nav.html');
  if (existsSync(navFil)) {
    const hrefs = hrefsAf(readFileSync(navFil, 'utf8')).filter((h) => (h.startsWith('/') || h.startsWith('https://')) && !h.includes('{'));
    if (hrefs.length) return { kilde: 'docs/assets/nav.html', hrefs: [...new Set(hrefs)] };
  }
  const up = join(DOCS, 'docs', 'uninstall', 'index.html');
  if (existsSync(up)) {
    const html = readFileSync(up, 'utf8');
    const hd = (html.match(/<header\b[\s\S]*?<\/header>/i) || [''])[0];
    const hrefs = hrefsAf(hd).filter((h) => h.startsWith('/') || h.startsWith('https://'));
    if (hrefs.length) return { kilde: 'topbjælken på docs/docs/uninstall/index.html', hrefs: [...new Set(hrefs)] };
  }
  return { kilde: 'minimum', hrefs: ['/'] };
}

function sideBrugerSiteJs() {
  // samme regel som søskendesiderne: bruger install-codex allerede /assets/site.js, skal denne side også
  const f = join(DOCS, 'docs', 'install-codex', 'index.html');
  return existsSync(f) && /<script\b[^>]*src\s*=\s*["']\/assets\/site\.js["']/i.test(readFileSync(f, 'utf8'));
}

// ---------- selve kontrollen: tager sidens html, giver liste af fejl ----------
function kontrol(html) {
  const fejl = [];
  const f = (tag, msg) => fejl.push('[' + tag + '] ' + msg);

  // sprog, viewport, h1
  if (!/<html\b[^>]*\blang\s*=\s*["']en["']/i.test(html)) f('head', '<html lang="en"> mangler (siden er engelsk)');
  if (!/<meta\b[^>]*name\s*=\s*["']viewport["']/i.test(html)) f('head', 'meta viewport mangler');
  const h1er = html.match(/<h1\b/gi) || [];
  if (h1er.length !== 1) f('h1', 'præcis én <h1> kræves, der er ' + h1er.length);

  // title + description
  const titel = ws(dec((html.match(/<title>([\s\S]*?)<\/title>/i) || [, ''])[1]));
  if (titel.length < 30 || titel.length > 60) f('title', 'title skal være 30-60 tegn, er ' + titel.length + ': «' + titel + '»');
  if (!/remove/i.test(titel) || !/MCP/.test(titel)) f('title', 'title skal indeholde «remove» og «MCP»: «' + titel + '»');
  const desc = metaAf(html, 'name', 'description');
  if (desc == null) f('meta-description', 'meta description mangler');
  else {
    if (desc.length < 120 || desc.length > 160) f('meta-description', 'meta description skal være 120-160 tegn, er ' + desc.length);
    if (!/Claude Code/.test(desc) || !/Codex/.test(desc)) f('meta-description', 'meta description skal nævne Claude Code og Codex');
  }

  // canonical, og:, twitter:
  const kan = tags(html, 'link').filter((t) => (t.a.rel || '').toLowerCase() === 'canonical');
  if (kan.length !== 1 || kan[0].a.href !== CANON) f('canonical', 'præcis ét link rel=canonical = ' + CANON + ' kræves');
  for (const k of ['og:type', 'og:title', 'og:description', 'og:url', 'og:image']) {
    if (!metaAf(html, 'property', k)) f('og', 'meta property ' + k + ' mangler');
  }
  if (metaAf(html, 'property', 'og:url') && metaAf(html, 'property', 'og:url') !== CANON) f('og', 'og:url skal være ' + CANON);
  const ogi = metaAf(html, 'property', 'og:image');
  if (ogi && !ogi.startsWith('https://computermcp.dev/')) f('og', 'og:image skal ligge på https://computermcp.dev/');
  if (ogi && ogi.startsWith('https://computermcp.dev/') && !existsSync(join(DOCS, ogi.slice('https://computermcp.dev/'.length)))) f('og', 'og:image-filen findes ikke i træet: ' + ogi);
  if (metaAf(html, 'name', 'twitter:card') !== 'summary_large_image') f('twitter', 'meta twitter:card = summary_large_image mangler');

  // JSON-LD
  let noder = [];
  const ldBlokke = [...html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  if (!ldBlokke.length) f('jsonld-parse', 'ingen application/ld+json');
  for (const b of ldBlokke) {
    try { const j = JSON.parse(b); noder.push(...(Array.isArray(j) ? j : [j])); } catch (e) { f('jsonld-parse', 'ugyldig JSON-LD: ' + e.message); }
  }
  const type = (n, t) => [].concat(n['@type'] || []).includes(t);
  const bc = noder.find((n) => type(n, 'BreadcrumbList'));
  if (!bc) f('breadcrumb', 'BreadcrumbList mangler');
  else {
    const li = bc.itemListElement || [];
    if (li.length < 3) f('breadcrumb', 'BreadcrumbList skal have mindst 3 led (Computer MCP > Docs > siden)');
    if (li[0] && li[0].item !== 'https://computermcp.dev/') f('breadcrumb', 'første led skal være https://computermcp.dev/');
    if (li.length && li[li.length - 1].item !== CANON) f('breadcrumb', 'sidste led skal være ' + CANON);
    if (li.some((x, i) => x.position !== i + 1)) f('breadcrumb', 'position skal tælle 1,2,3 ...');
  }
  const ht = noder.find((n) => type(n, 'HowTo'));
  if (!ht) f('howto', 'HowTo mangler (planen: HowTo-skema, et trin pr. klient)');
  else {
    const trin = ht.step || [];
    if (!ht.name) f('howto', 'HowTo.name mangler');
    if (trin.length < KLIENTER.length) f('howto', 'HowTo skal have mindst ' + KLIENTER.length + ' HowToStep (et pr. klient), har ' + trin.length);
    for (const s of trin) if (!type(s, 'HowToStep') || !s.name || !s.text) f('howto', 'hvert trin skal være HowToStep med name og text');
    const alt = JSON.stringify(trin);
    for (const k of KLIENTER) if (!alt.includes(k.navn)) f('howto', 'intet HowTo-trin nævner ' + k.navn);
    for (const s of trin) if (s.url && !s.url.startsWith(CANON + '#')) f('howto', 'HowToStep.url skal pege på et anker på siden: ' + s.url);
  }
  const art = noder.find((n) => type(n, 'TechArticle') || type(n, 'Article'));
  if (!art || !art.headline) f('artikel', 'TechArticle med headline mangler');
  const dm = noder.map((n) => n.dateModified).find(Boolean);
  if (!dm || !/^\d{4}-\d{2}-\d{2}$/.test(dm)) f('dateModified', 'dateModified (ÅÅÅÅ-MM-DD, ægte dato) mangler i JSON-LD');
  else {
    const tm = tags(html, 'time').map((t) => t.a.datetime);
    if (!tm.includes(dm)) f('dateModified', 'siden skal vise datoen i <time datetime="' + dm + '"> (synlig dato = dateModified)');
  }
  if (/"softwareVersion"/.test(ldBlokke.join(''))) f('jsonld-version', 'ingen softwareVersion i JSON-LD (versioner bindes til udgivet pakke, ikke opfindes her)');
  const faq = noder.find((n) => type(n, 'FAQPage'));
  const sumTekst = [...html.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/gi)].map((m) => tekst(m[1]));
  if (!faq) f('faq', 'FAQPage mangler');
  else {
    const q = faq.mainEntity || [];
    if (q.length < 4) f('faq', 'FAQPage skal have mindst 4 spørgsmål, har ' + q.length);
    for (const x of q) if (!sumTekst.includes(ws(x.name || ''))) f('faq', 'FAQ-spørgsmålet «' + x.name + '» står ikke som synlig <summary> (JSON-LD = synlig tekst)');
    for (const x of q) {
      const svar = ws(x.acceptedAnswer && x.acceptedAnswer.text || '');
      if (!svar) f('faq', 'tomt svar på «' + x.name + '»');
      else if (!tekst(html).includes(svar.slice(0, 60))) f('faq', 'svaret på «' + x.name + '» står ikke synligt på siden');
    }
  }

  // main + direkte svar
  const mainM = html.match(/<main\b[\s\S]*?<\/main>/i);
  if (!mainM) { f('main', '<main> mangler'); return fejl; }
  const main = mainM[0];
  const efterH1 = main.split(/<\/h1>/i)[1] || '';
  const p1 = efterH1.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
  const svarTekst = p1 ? tekst(p1[1]) : '';
  const foerste = (svarTekst.split(/[.!?](?=\s|$)/)[0] || '');
  if (!foerste.includes('claude mcp remove') || !foerste.includes('codex mcp remove')) f('svar-foerste-saetning', 'første sætning efter <h1> skal være svaret og nævne både «claude mcp remove» og «codex mcp remove»; den er: «' + foerste.slice(0, 200) + '»');
  if (foerste.length > 450) f('svar-foerste-saetning', 'første sætning er over 450 tegn (' + foerste.length + '); svaret skal være kort og direkte');

  // klientafsnit
  const h2er = tags(main, 'h2').map((t, i, arr) => {
    const slut = main.indexOf('</h2>', t.i);
    const naeste = i + 1 < arr.length ? arr[i + 1].i : main.length;
    return { id: t.a.id, titel: tekst(main.slice(t.i, slut)), tekst: tekst(main.slice(slut, naeste)) };
  });
  if (h2er.length < KLIENTER.length + 1) f('struktur', 'mindst ' + (KLIENTER.length + 1) + ' <h2> kræves (en pr. klient + resten), er ' + h2er.length);
  for (const k of KLIENTER) {
    const sek = h2er.find((x) => x.titel.includes(k.navn));
    if (!sek) { f('klient:' + k.navn, 'ingen <h2> for ' + k.navn); continue; }
    if (!sek.id) f('klient:' + k.navn, '<h2> for ' + k.navn + ' mangler id (HowTo-trinnet og indholdsfortegnelsen peger på det)');
    for (const kr of k.krav) {
      const ok = kr instanceof RegExp ? kr.test(sek.tekst) : sek.tekst.includes(kr);
      if (!ok) f('klient:' + k.navn, 'afsnittet «' + sek.titel + '» mangler «' + (kr instanceof RegExp ? kr.source : kr) + '»');
    }
  }
  if (!h2er.some((x) => /other|any other|more/i.test(x.titel) && /mcpServers/.test(x.tekst))) f('klient:andre', 'et afsnit «other clients» med mcpServers-blokken mangler');
  if (!h2er.some((x) => /FAQ|questions/i.test(x.titel))) f('struktur', 'FAQ-afsnit mangler');
  const mainTekst = tekst(main);
  if (mainTekst.split(' ').length < 350) f('tyndt', 'siden er for tynd (under 350 ord synlig tekst i <main>)');
  if (!hrefsAf(main).some((h) => h.split('#')[0] === '/docs/uninstall/')) f('struktur', 'siden skal linke til /docs/uninstall/ (data-oprydning for Computer MCP selv)');

  // ankre og id'er
  const ids = [...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]);
  if (new Set(ids).size !== ids.length) f('anker', 'dublerede id-værdier: ' + ids.filter((x, i) => ids.indexOf(x) !== i).join(', '));
  for (const h of hrefsAf(html)) if (h.startsWith('#') && h.length > 1 && !ids.includes(h.slice(1))) f('anker', 'anker ' + h + ' har intet id');

  // links og ressourcer
  const ress = [...tags(html, 'a'), ...tags(html, 'link'), ...tags(html, 'img'), ...tags(html, 'script'), ...tags(html, 'source')];
  for (const t of ress) {
    for (const url of [t.a.href, t.a.src].filter((x) => x != null)) {
      const u = dec(url);
      if (u === '#' || u === '' || /^javascript:/i.test(u)) { f('link', 'link der kræver JS eller er tomt: «' + u + '»'); continue; }
      if (u.startsWith('http://')) f('link', 'http:// (ikke https): ' + u);
      if (u.startsWith('mailto:') || u.startsWith('#')) continue;
      if (u.startsWith('https://')) {
        if (/^https:\/\/computermcp\.dev\//.test(u)) { const p = internSti(u.replace('https://computermcp.dev', '')); if (p && !existsSync(p) && !(t.a.rel === 'canonical')) f('link', 'peger på computermcp.dev-fil der ikke findes i træet: ' + u); }
        continue;
      }
      const p = internSti(u);
      if (!p) { f('link', 'intern sti kan ikke tolkes: ' + u); continue; }
      if (!existsSync(p) && !FAELLES_MANGLER_OK.has(u.split('#')[0].split('?')[0])) f('link', 'død intern henvisning (filen findes ikke i træet): ' + u);
      if (t.raa.startsWith('<a') && t.a.target) f('link', 'intern link må ikke have target (åbner i samme fane): ' + u);
    }
  }
  for (const s of tags(html, 'script')) {
    const ld = /ld\+json/i.test(s.a.type || '');
    const sj = s.a.src === '/assets/site.js';
    if (!ld && !sj) f('script', 'kun JSON-LD og evt. /assets/site.js er tilladt som script: ' + s.raa.slice(0, 100));
  }
  if (/<script\b(?![^>]*\bsrc=)(?![^>]*ld\+json)[^>]*>[\s\S]*?<\/script>/i.test(html)) f('script', 'inline JavaScript er ikke tilladt');
  if (/\son[a-z]+\s*=\s*["']/i.test(html)) f('script', 'inline hændelses-attributter (onclick m.fl.) er ikke tilladt');

  // delt design: fælles stylesheet, topbjælke, bund
  if (!tags(html, 'link').some((t) => (t.a.rel || '').toLowerCase() === 'stylesheet' && t.a.href === '/assets/site.css')) f('delt-css', '<link rel="stylesheet" href="/assets/site.css"> mangler (samme design som de nye undersider)');
  if (sideBrugerSiteJs() && !tags(html, 'script').some((s) => s.a.src === '/assets/site.js')) f('delt-js', 'søskendesiderne bruger /assets/site.js; det skal siden også');
  if (!/<header\b/i.test(html) || !/<nav\b/i.test(html)) f('nav', 'topbjælke (<header> med <nav>) mangler');
  const alleHrefs = hrefsAf(html);
  const nf = navForventet();
  for (const h of nf.hrefs) if (!alleHrefs.includes(h)) f('nav', 'topbjælken mangler linket ' + h + ' (forventet efter ' + nf.kilde + ')');
  const fod = html.match(/<footer\b[\s\S]*?<\/footer>/i);
  if (!fod || hrefsAf(fod[0]).length < 3) f('bund', '<footer> med mindst 3 links mangler');

  // forbudt
  const synlig = tekst(html);
  const FORBUDT = [
    ['forbudt-tid', /\b(recently|yesterday|just now|nowadays|(a|an|one|two|three|several|few|\d+) (day|week|month|year)s? ago|last (week|month|year)|this (week|month|year)|earlier this|(the )?other day)\b/i, 'relativ tidsangivelse (brug en ægte dato)'],
    ['forbudt-ikke-udgivet', /not (been )?(yet )?(released|published|available)( yet)?|coming soon|soon available|will be released|will launch|beta only/i, '«ikke udgivet»-tekst (kun udgivet version må stå på siden)'],
    ['forbudt-slipper', /stjernekort|star ?card|velkomstfilm|welcome film|kaldoverblik|call overview|alle kald|all calls/i, 'panelnyhed der ikke er udgivet (må ikke lovet på siden)'],
    ['forbudt-jura', /\b(guarantee[sd]?|warrant(y|ies)|liable|liability|GDPR|disclaimer|legal advice|terms of (use|service))\b/i, 'jura-/løftetekst (ingen ny jura på denne side)'],
  ];
  for (const [tag, re, msg] of FORBUDT) { const m = synlig.match(re); if (m) f(tag, msg + ': «' + m[0] + '»'); }
  const TRACK = /googletagmanager|google-analytics|\bgtag\b|\bga\s*\(|fbq\s*\(|plausible|matomo|hotjar|clarity\.ms|segment\.(com|io)|mixpanel|posthog|cookie|localStorage|sessionStorage/i;
  const tm = html.replace(/<style\b[\s\S]*?<\/style>/gi, '').match(TRACK);
  if (tm) f('forbudt-tracker', 'sporing/cookie/lagring er ikke tilladt på siden: «' + tm[0] + '»');
  if (/(\$\s?\d|€\s?\d|\d\s?(USD|EUR|DKK)|\bper month\b|\bfree trial\b)/i.test(synlig)) f('forbudt-pris', 'ingen pris/tilbud på siden');
  return fejl;
}

// ---------- kør ----------
if (!existsSync(SIDE)) {
  console.error('RØD: ' + SIDE_REL + ' findes ikke');
  process.exit(1);
}
const html = readFileSync(SIDE, 'utf8');
const fejl = kontrol(html);
if (fejl.length) {
  for (const x of fejl) console.error('RØD: ' + x);
  console.error('RØD: ' + fejl.length + ' fejl på ' + SIDE_REL);
  process.exit(1);
}

// ---------- selvtest: knækkes siden, skal kontrollen blive rød ----------
const MUT = [
  ['canonical væk', (h) => h.replace(/rel\s*=\s*"canonical"/, 'rel="alternate"'), 'canonical'],
  ['HowTo væk', (h) => h.replace(/"HowTo"/g, '"Thing"'), 'howto'],
  ['claude-kommandoen væk', (h) => h.replace(/claude mcp remove/g, 'claude mcp delete'), 'klient:Claude Code'],
  ['Cmd+Q væk', (h) => h.replace(/Cmd\+Q|⌘Q/g, 'restart'), 'klient:Claude Desktop'],
  ['kort description', (h) => h.replace(/(<meta\b[^>]*name\s*=\s*"description"[^>]*content\s*=\s*")[^"]*(")/i, '$1Remove it.$2'), 'meta-description'],
  ['dateModified væk', (h) => h.replace(/"dateModified"/g, '"dateChecked"'), 'dateModified'],
  ['topbjælke væk', (h) => h.replace(/<header\b[\s\S]*?<\/header>/i, ''), 'nav'],
  ['site.css-link væk', (h) => h.replace(/<link\b[^>]*\/assets\/site\.css[^>]*>/i, ''), 'delt-css'],
  ['dødt link', (h) => h.replace('</main>', '<p><a href="/docs/findes-aldrig-d45-selvtest/">x</a></p></main>'), 'link'],
  ['relativ tid', (h) => h.replace('</main>', '<p>We changed this recently.</p></main>'), 'forbudt-tid'],
  ['ikke udgivet', (h) => h.replace('</main>', '<p>Support is coming soon.</p></main>'), 'forbudt-ikke-udgivet'],
  ['paneltillæg', (h) => h.replace('</main>', '<p>See the star card.</p></main>'), 'forbudt-slipper'],
  ['sporing', (h) => h.replace('</head>', '<script>gtag("js", new Date())</script></head>'), 'forbudt-tracker'],
  // rammer første <summary> EFTER id="faq" (topbjælkens «More» står før og må ikke være målet)
  ['FAQ-uoverensstemmelse', (h) => { const i = h.indexOf('id="faq"'); return i < 0 ? h : h.slice(0, i) + h.slice(i).replace(/<summary>[^<]*<\/summary>/i, '<summary>Something else entirely</summary>'); }, 'faq'],
  ['tomt anker', (h) => h.replace('</main>', '<p><a href="#findes-ikke">x</a></p></main>'), 'anker'],
];
for (const [navn, fn, forvent] of MUT) {
  const m = fn(html);
  if (m === html) { console.error('RØD: selvtest «' + navn + '»: mutationen ramte intet på siden (prøven kan ikke bevise denne kontrol)'); process.exit(1); }
  const r = kontrol(m);
  if (!r.some((x) => x.startsWith('[' + forvent))) {
    console.error('RØD: selvtest «' + navn + '» gav ikke rød for [' + forvent + ']; fik: ' + (r.join(' | ') || 'ingen fejl'));
    process.exit(1);
  }
}

const nf = navForventet();
console.log('grøn: ' + SIDE_REL + ' · topbjælke efter ' + nf.kilde + ' (' + nf.hrefs.length + ' links) · ' + MUT.length + ' mutationer gav rød som de skulle');
process.exit(0);
