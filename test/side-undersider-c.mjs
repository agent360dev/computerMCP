// D42c (E2, del c): det nye faelles design paa seks undersider - install-codex, install-copilot,
// install-cursor, install-vscode, uninstall og when-not-to-use.
//
// Hvad den maaler (kun denne dels egen leverance):
//   1. Hver side har praecis ét <link rel="stylesheet" href="/assets/site.css"> i <head> og bruger IKKE laengere sit gamle
//      indlejrede design: egen <style> er hoejst 6000 tegn og har ingen :root-tokens, mork tilstand, token-definitioner,
//      header-/footer-regler, .top/.brand eller html/body/*-regler (det er site.css's).
//   2. Alle seks sider har SAMME topbjaelke (<header>) og SAMME bund (<footer>) i ren HTML, uden JS. Findes docs/assets/nav.html
//      i traeet (D41 er bygget), baerer siden blokkene ORDRET mellem <!-- NAV -->..<!-- /NAV --> og <!-- FOOTER -->..<!-- /FOOTER -->
//      (aria-current og stjernetallet frasorteret), og <main> har id="main" (skip-linkets maal).
//   3. D32c/D32d's head er bevaret: title, description, canonical, og:/twitter:, JSON-LD der parser.
//   4. Brodteksten er bevaret (sync-tal-ankeret, trin 1-3, FAQ, opsaetnings-blokke, "N things, one directory") - og ORD FOR ORD:
//      sektion 8 laaser den synlige tekst i <main> pr. side med et SHA-256 (se TEKST_AFTRYK nedenfor). Foer sektion 8 maalte denne
//      del kun at overskrifterne og blokkene fandtes; en rettet saetning, et skiftet tal eller en slettet FAQ-linje kunne passere groent.
//   5. INGEN film paa de seks sider (chattens afgoerelse 21/12 ca. 15.5x: filmblokken hoerer til C2): ingen <video>/<audio>/
//      <source>/<track>, intet poster=, intet link/src til /film/ eller til .mp4/.webm/.vtt.
//   6. Ingen relative tider, ingen "coming soon", ingen sporing, ingen eksterne scripts eller embeds.
//   7. Lokale links og billeder peger paa filer der findes.
//
// Hvad den IKKE kraever: D41's docs/assets/site.css, site.js eller nav.html - findes de ikke i traeet, tjekkes kun HENVISNINGEN
// til site.css (og nav.html-sammenligningen springes over). Findes mappen docs/assets/, skal filen, der henvises til, ogsaa findes.
//
// Exit 0 = groen, 1 = roed ("RØD: ..."), 2 = opsaetning.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DOCS = join(ROOT, 'docs');
if (!existsSync(DOCS)) { console.error('OPSÆTNING: docs/ findes ikke under ' + ROOT); process.exit(2); }

const INSTALL = ['install-codex', 'install-copilot', 'install-cursor', 'install-vscode'];
const SLUGS = [...INSTALL, 'uninstall', 'when-not-to-use'];
const rod = [];
const roed = (side, hvad) => rod.push(`RØD: ${side}: ${hvad}`);

const afkod = (t) => t.replace(/&nbsp;/g, ' ').replace(/&middot;/g, '·').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  .replace(/&rsquo;/g, '’').replace(/&lsquo;/g, '‘').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const samlMellemrum = (t) => t.replace(/\s+/g, ' ').trim();
const usynlig = (h) => h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
const ren = (h) => samlMellemrum(afkod(usynlig(h).replace(/<[^>]+>/g, '')));
const tekst = (h) => samlMellemrum(afkod(usynlig(h).replace(/<[^>]+>/g, ' ')));
const attr = (tag, navn) => {
  const m = tag.match(new RegExp(`\\s${navn}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  return m ? (m[2] ?? m[3]) : null;
};
const harAttr = (tag, navn) => new RegExp(`\\s${navn}(\\s|=|>|/)`, 'i').test(tag);
const tags = (h, navn) => [...h.matchAll(new RegExp(`<${navn}\\b[^>]*>`, 'gi'))].map(m => m[0]);
const hrefs = (h) => [...h.matchAll(/<a\b[^>]*>/gi)].map(m => attr(m[0], 'href')).filter(x => x !== null);

// Lokal sti (uden scheme) -> fil i docs/. null = ikke et lokalt dokument-link.
function lokalFil(href) {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#|mailto:)/i.test(href)) return null;
  let p = href.split('#')[0].split('?')[0];
  if (!p.startsWith('/')) return null;
  if (p === '/') return join(DOCS, 'index.html');
  if (p.endsWith('/')) p += 'index.html';
  return join(DOCS, p);
}
// Findes foerste mappe i stien i traeet? (D41's assets/ er ikke bygget paa alle traeer.)
const topmappeFindes = (href) => {
  const f = href.split('#')[0].split('?')[0].split('/').filter(Boolean)[0];
  return !!f && existsSync(join(DOCS, f)) && statSync(join(DOCS, f)).isDirectory();
};

// nav.html fra D41 (E1), hvis den findes i traeet: listen er udledt derfra, ikke skrevet af her.
const NAV = join(DOCS, 'assets', 'nav.html');
const navHrefs = existsSync(NAV)
  ? [...new Set(hrefs(readFileSync(NAV, 'utf8')).filter(h => /^(\/|https?:\/\/)/.test(h) && !/[{}<>$]/.test(h)))]
  : null;
if (navHrefs && navHrefs.length === 0) roed('docs/assets/nav.html', 'findes, men indeholder ingen links - topbjælken skal være ren HTML med links');

const FORB_CSS = [
  [/:root\b/, ':root (tokens hører til i /assets/site.css)'],
  [/prefers-color-scheme/, 'mørk tilstand (@media prefers-color-scheme) - den hører til i /assets/site.css'],
  [/--(desk|surface|surface-2|ink|muted|rule|rule-soft|blue|orange|green|red|sans|mono)\s*:/, 'token-definition (--desk, --ink, ...) - den hører til i /assets/site.css'],
  [/(^|[\s,}{>+~])(header|footer)(?![-\w])/, 'header-/footer-regler (topbjælke og bund hører til i /assets/site.css)'],
  [/(^|[\s,}{>+~])\.(top|brand)(?![-\w])/, 'topbjælke-regler (.top/.brand) - de hører til i /assets/site.css'],
  [/(^|[\s,}{;])(html|body|\*)\s*[{,]/, 'base-regler (html/body/*) - de hører til i /assets/site.css'],
];
const MAKS_INLINE_CSS = 6000;

const sider = {};
for (const slug of SLUGS) {
  const rel = `docs/docs/${slug}/index.html`;
  const fil = join(ROOT, rel);
  if (!existsSync(fil)) { roed(rel, 'siden findes ikke'); continue; }
  sider[slug] = { rel, html: readFileSync(fil, 'utf8') };
}

const antal = (h, re) => (h.match(re) || []).length;
// Blokken mellem <!-- NAVN --> og <!-- /NAVN --> (markoererne selv med), ellers null.
const blokAf = (h, navn) => (h.match(new RegExp('<!--\\s*' + navn + '\\s*-->[\\s\\S]*?<!--\\s*\\/' + navn + '\\s*-->')) || [null])[0];
// aria-current er sidens egen; stjernetallet (<!-- STJERNER -->..<!-- /STJERNER --> og aria-label'ets hale) retter sync-tal.py.
const normFrag = (b) => b.replace(/\s+aria-current\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/<!--\s*STJERNER\s*-->[\s\S]*?<!--\s*\/STJERNER\s*-->/g, '<!--STJERNER-->')
  .replace(/(aria-label="Star Computer MCP on GitHub)[^"]*"/g, '$1"')
  .replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
const navKilde = existsSync(NAV) ? readFileSync(NAV, 'utf8') : null;
const normaliser = (blok) => samlMellemrum(blok.replace(/\saria-current\s*=\s*("[^"]*"|'[^']*')/gi, '').replace(/\saria-current(?=[\s>])/gi, ''));
const delt = { header: new Map(), footer: new Map() };

for (const [slug, { rel, html }] of Object.entries(sider)) {
  const erInstall = INSTALL.includes(slug);
  const hovedet = (html.match(/<head\b[\s\S]*?<\/head>/i) || [''])[0];
  const krop = html.slice(html.search(/<body\b/i) >= 0 ? html.search(/<body\b/i) : 0);

  // ---- 1. det faelles design -------------------------------------------------------------------
  const sitelinks = tags(hovedet, 'link').filter(t => /stylesheet/i.test(attr(t, 'rel') || '') && /^\/assets\/site\.css(\?.*)?$/.test(attr(t, 'href') || ''));
  if (sitelinks.length !== 1) roed(rel, `der skal stå præcis ét <link rel="stylesheet" href="/assets/site.css"> i <head> (siden skal bruge det fælles design, ikke sit eget) - fandt ${sitelinks.length}`);

  const stile = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1].replace(/\/\*[\s\S]*?\*\//g, ''));
  for (const css of stile) {
    for (const [re, hvad] of FORB_CSS) if (re.test(css)) roed(rel, `egen <style> har stadig ${hvad}`);
  }
  const stilTegn = stile.reduce((a, c) => a + c.length, 0);
  if (stilTegn > MAKS_INLINE_CSS) roed(rel, `egen <style> er ${stilTegn} tegn (højst ${MAKS_INLINE_CSS}) - det gamle indlejrede design er ikke fjernet`);

  // topbjaelke og bund: ren HTML, ens paa alle seks sider
  const hdr = (krop.match(/<header\b[\s\S]*?<\/header>/i) || [null])[0];
  const ftr = (krop.match(/<footer\b[\s\S]*?<\/footer>/i) || [null])[0];
  if (!hdr) roed(rel, 'mangler <header> (topbjælken) i ren HTML');
  if (!ftr) roed(rel, 'mangler <footer> (bunden) i ren HTML');
  if (hdr) {
    delt.header.set(slug, normaliser(hdr));
    const hh = hrefs(hdr);
    if (!/<nav\b/i.test(hdr)) roed(rel, '<header> har ingen <nav>');
    if (!hh.includes('/')) roed(rel, '<header> har intet link til forsiden (/)');
    if (hh.length < 5) roed(rel, `<header> har kun ${hh.length} links - topbjælken skal bære navigationen uden JS`);
    if (/<script\b/i.test(hdr)) roed(rel, '<header> indeholder et <script> - navigationen skal virke uden JS');
  }
  if (ftr) {
    delt.footer.set(slug, normaliser(ftr));
    if (hrefs(ftr).length < 3) roed(rel, '<footer> har under 3 links');
  }
  if (navHrefs && hdr && ftr) {
    const set = new Set([...hrefs(hdr), ...hrefs(ftr)]);
    const mangler = navHrefs.filter(h => !set.has(h));
    if (mangler.length) roed(rel, `topbjælke/bund mangler links fra docs/assets/nav.html: ${mangler.join(' ')}`);
  }
  if (navKilde) {
    const nB = blokAf(navKilde, 'NAV'), fB = blokAf(navKilde, 'FOOTER');
    if (nB == null || fB == null) roed(rel, 'docs/assets/nav.html har ikke <!-- NAV -->...<!-- /NAV --> og <!-- FOOTER -->...<!-- /FOOTER -->');
    else {
      if (antal(html, /<!--\s*NAV\s*-->/g) !== 1 || antal(html, /<!--\s*\/NAV\s*-->/g) !== 1) roed(rel, 'siden skal have præcis ét <!-- NAV --> ... <!-- /NAV --> (markørerne fra nav.html)');
      else if (normFrag(blokAf(html, 'NAV')) !== normFrag(nB)) roed(rel, 'blokken mellem <!-- NAV --> og <!-- /NAV --> er ikke ordret den fra docs/assets/nav.html (skip-link + topbjælke; aria-current er sidens egen)');
      if (antal(html, /<!--\s*FOOTER\s*-->/g) !== 1 || antal(html, /<!--\s*\/FOOTER\s*-->/g) !== 1) roed(rel, 'siden skal have præcis ét <!-- FOOTER --> ... <!-- /FOOTER --> (markørerne fra nav.html)');
      else if (normFrag(blokAf(html, 'FOOTER')) !== normFrag(fB)) roed(rel, 'blokken mellem <!-- FOOTER --> og <!-- /FOOTER --> er ikke ordret den fra docs/assets/nav.html');
      if (/href\s*=\s*"#main"/.test(nB) && !/<main\b[^>]*\bid\s*=\s*"main"/i.test(html)) roed(rel, '<main> skal have id="main" (skip-linkets mål)');
    }
  }

  // ---- 2. head bevaret (D32c/D32d) ------------------------------------------------------------
  const titler = [...hovedet.matchAll(/<title>([\s\S]*?)<\/title>/gi)];
  if (titler.length !== 1) roed(rel, `${titler.length} <title> (skal være præcis 1)`);
  else if (!/Computer MCP/.test(afkod(titler[0][1]))) roed(rel, '<title> nævner ikke Computer MCP');
  const meta = (k, v) => tags(hovedet, 'meta').filter(t => (attr(t, k) || '').toLowerCase() === v);
  const beskr = meta('name', 'description');
  if (beskr.length !== 1 || (attr(beskr[0], 'content') || '').length < 50) roed(rel, 'meta description mangler (eller dubleret/for kort)');
  const kano = tags(hovedet, 'link').filter(t => (attr(t, 'rel') || '').toLowerCase() === 'canonical');
  const forventet = `https://computermcp.dev/docs/${slug}/`;
  if (kano.length !== 1 || attr(kano[0], 'href') !== forventet) roed(rel, `canonical skal være præcis ${forventet}`);
  for (const p of ['og:type', 'og:title', 'og:description', 'og:url', 'og:image']) {
    if (meta('property', p).length !== 1 || !(attr(meta('property', p)[0], 'content') || '')) roed(rel, `mangler ${p}`);
  }
  if (meta('name', 'twitter:card').length !== 1) roed(rel, 'mangler twitter:card');

  const ld = [...hovedet.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  const typer = [];
  const faq = [];
  if (!ld.length) roed(rel, 'mangler JSON-LD (application/ld+json) i <head>');
  for (const blok of ld) {
    let j;
    try { j = JSON.parse(blok); } catch (e) { roed(rel, 'JSON-LD parser ikke: ' + String(e.message).slice(0, 60)); continue; }
    for (const n of (Array.isArray(j) ? j : j['@graph'] || [j])) {
      for (const t of [].concat(n['@type'] || [])) typer.push(t);
      if (n['@type'] === 'FAQPage') for (const q of n.mainEntity || []) faq.push(q.name);
    }
  }
  if (ld.length && !typer.includes('BreadcrumbList')) roed(rel, 'JSON-LD mangler BreadcrumbList');
  const sammendrag = [...krop.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/gi)].map(m => ren(m[1]));
  for (const q of faq) {
    if (!sammendrag.includes(samlMellemrum(afkod(String(q))))) roed(rel, `FAQ-spørgsmålet i JSON-LD står ikke som synlig <summary>: «${String(q).slice(0, 60)}»`);
  }

  // ---- 3. broedtekst bevaret ------------------------------------------------------------------
  if ((krop.match(/<h1\b/gi) || []).length !== 1) roed(rel, 'skal have præcis ét <h1>');
  if (!/<main\b/i.test(krop)) roed(rel, 'mangler <main>');
  if (!/<html[^>]*\slang="en"/i.test(html)) roed(rel, 'mangler <html lang="en">');
  for (const im of tags(krop, 'img')) if (!harAttr(im, 'alt')) roed(rel, `<img> uden alt: ${im.slice(0, 80)}`);
  if (erInstall) {
    // scripts/sync-tal.py genindsaetter tal-blokken foer netop denne overskrift
    const anker = (krop.match(/<h2>The whole thing, in three steps<\/h2>/g) || []).length;
    if (anker !== 1) roed(rel, `ankeret <h2>The whole thing, in three steps</h2> skal stå præcis én gang (scripts/sync-tal.py) - står ${anker}`);
    const h2 = [...krop.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map(m => ren(m[1]));
    for (const n of [1, 2, 3]) if (!h2.some(t => t.startsWith(`Step ${n}:`))) roed(rel, `mangler overskriften «Step ${n}: ...»`);
    if (!h2.includes('FAQ')) roed(rel, 'mangler overskriften «FAQ»');
    if (!h2.includes('Related')) roed(rel, 'mangler overskriften «Related»');
    if (sammendrag.length < 3) roed(rel, 'FAQ har under 3 <details>-spørgsmål');
    // som test/claims.mjs 48: opsaetnings-blokke parser og naevner pakken
    let opsaet = 0;
    for (const m of krop.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)) {
      const b = afkod(m[1]).trim();
      for (const j of b.matchAll(/\{[\s\S]*\}/g)) { try { JSON.parse(j[0]); } catch { roed(rel, 'en kodeblok med JSON parser ikke'); } }
      if (/mcpServers|"servers"|--add-mcp|mcp add/.test(b)) { opsaet++; if (!b.includes('@agent360/computer-mcp')) roed(rel, 'en opsætningsblok nævner ikke @agent360/computer-mcp'); }
    }
    if (!opsaet) roed(rel, 'ingen kodeblok sætter serveren op (mcp add / mcpServers)');
  }
  if (slug === 'uninstall') {
    if (!/([A-Za-z]+) things, one directory/i.test(tekst(krop))) roed(rel, 'sætningen «<N> things, one directory» er væk (test/claims.mjs 49)');
  }

  // ---- 4. ingen film (den hoerer til C2) -------------------------------------------------------
  const udenLd = html.replace(/<script\b[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi, ' ');
  for (const navn of ['video', 'audio', 'source', 'track']) {
    const n = tags(udenLd, navn).length;
    if (n) roed(rel, `der må ikke stå <${navn}> på siden (${n} fundet): filmen og dens filer lægges på installationssiderne af C2, ikke af D42c`);
  }
  for (const t of [...udenLd.matchAll(/<[a-zA-Z][a-zA-Z0-9-]*\b[^>]*>/g)].map(m => m[0])) {
    if (harAttr(t, 'poster')) roed(rel, `poster= må ikke stå på siden (filmen er C2's): ${t.slice(0, 90)}`);
    for (const at of ['href', 'src', 'srcset', 'data-src']) {
      const v = attr(t, at);
      if (v !== null && (/(^|\/)film\//i.test(v.trim()) || /\.(mp4|webm|m4v|mov|vtt)([?#]|$)/i.test(v.trim()))) roed(rel, `siden må ikke pege på filmen (${at}="${v.slice(0, 70)}") - /film/-filerne og filmblokken er C2's`);
    }
  }
  if (/\bclass\s*=\s*"[^"]*\b(install-)?film\b/i.test(udenLd)) roed(rel, 'der må ikke stå en film-blok (class="film" / "install-film") - filmblokken er C2\'s');

  // ---- 5. ord og sporing ----------------------------------------------------------------------
  const synlig = tekst(krop);
  const forbudte = [
    [/\b(\d+|a|an|a few|several|few|many) (days?|weeks?|months?|years?) ago\b/i, 'relativ tid («… ago»)'],
    [/\blast (week|month|year)\b|\brecently\b|\byesterday\b|\bjust (released|launched|shipped)\b/i, 'relativ tid'],
    [/coming soon|not (been )?released yet|not yet released|unreleased|\(not released/i, '«ikke udgivet»-tekst på siden'],
    [/0\.5\.0|welcome (sheet|film)|star card|call overview/i, 'lover noget, der ikke er udgivet (0.5.0 / nyt panel)'],
  ];
  for (const [re, hvad] of forbudte) { const m = synlig.match(re); if (m) roed(rel, `${hvad}: «${m[0]}»`); }
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/application\/ld\+json/i.test(m[1])) continue;
    const src = attr(`<script${m[1]}>`, 'src');
    if (src && /^(https?:)?\/\//i.test(src)) roed(rel, `eksternt script: ${src}`);
    if (/gtag\s*\(|dataLayer|document\.cookie|fbq\s*\(/i.test(m[2])) roed(rel, 'et <script> sætter sporing eller cookies (ingen trackere)');
  }
  if (/googletagmanager\.com|google-analytics\.com|plausible\.io|usefathom\.com|hotjar\.com|mixpanel\.com|segment\.(com|io)|clarity\.ms|doubleclick\.net|facebook\.net/i.test(html)) roed(rel, 'henviser til en tracker-adresse (ingen trackere)');
  if (/<iframe\b|youtube\.com|youtu\.be|vimeo\.com/i.test(html)) roed(rel, 'tredjeparts-embed (iframe/YouTube/Vimeo)');

  // ---- 6. lokale links og billeder peger paa filer der findes ---------------------------------
  const lokale = new Set();
  for (const h of hrefs(krop)) lokale.add(h);
  for (const t of [...tags(hovedet, 'link'), ...tags(krop, 'img')]) {
    const u = attr(t, 'href') ?? attr(t, 'src'); if (u) lokale.add(u);
  }
  for (const u of lokale) {
    const f = lokalFil(u);
    if (!f) continue;
    // faelles filer (/assets/) kraeves kun, hvis mappen findes i traeet (D41 bygget)
    const topmappe = u.split('/').filter(Boolean)[0] || '';
    if (topmappe === 'assets' && !topmappeFindes(u)) continue;
    if (!existsSync(f)) roed(rel, `lokalt link/fil findes ikke i docs/: ${u}`);
  }
}

// ---- 7. topbjaelke og bund er ens paa tvaers af siderne ------------------------------------------
for (const [navn, kort] of Object.entries(delt)) {
  const unikke = new Map();
  for (const [slug, h] of kort) { if (!unikke.has(h)) unikke.set(h, []); unikke.get(h).push(slug); }
  if (unikke.size > 1) {
    const grupper = [...unikke.values()].map(g => g.join('+')).join(' | ');
    rod.push(`RØD: de seks sider har ikke samme ${navn === 'header' ? 'topbjælke' : 'bund'} (<${navn}>): ${grupper}`);
  }
}

// ---- 8. broedteksten er ORD FOR ORD den, der blev godkendt --------------------------------------
// Sektion 3 maaler, at overskrifter og blokke findes. Den her maaler teksten selv: den synlige tekst i <main> (overskrifter, afsnit,
// kodeblokke, FAQ, tabeller) med blanktegn samlet, og med de ting sat til side, scripts/sync-tal.py selv skriver om (vaerktoejstal og
// talord, forbeholds-blokken «What you get today» og stjernelinjen), saa en koersel af sync-tal.py ikke faar proeven til at blive roed.
// Et SHA-256 pr. side. Ord-tallet staar ved siden af, saa en rod melding viser, om ord er tilfoejet eller fjernet.
//
// ER AENDRINGEN BEVIDST (E2/C2 retter teksten, filmblokken kommer til, en pris- eller jura-ordlyd er godkendt af ejeren):
//   koer proeven, tag den nye vaerdi fra meldingen, ret TEKST_AFTRYK her, og skriv i commit-teksten hvad der blev aendret og hvorfor.
//   Aendringen skal staa i samme commit som aftrykket - ellers er det aftrykket, der er blevet rettet i stedet for teksten.
const TAL_ORD = '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty)(?:-(?:one|two|three|four|five|six|seven|eight|nine))?)';
const TAL = `(?:\\d+|${TAL_ORD})`;
function broedAftryk(h) {
  const m = h.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (!m) return null;
  let t = m[1]
    .replace(/<div class="box warn">\s*<p><b>What you get today[\s\S]*?<\/div>/g, ' ')
    .replace(/<!--\s*STJERNER\s*-->[\s\S]*?<!--\s*\/STJERNER\s*-->/g, ' ');
  t = tekst(t);
  // sync-tal.py skriver disse formuleringer om, naar tallene i koden flytter sig; teksten omkring dem er stadig laast
  t = t.replace(new RegExp(`\\b${TAL} (read tools|reading tools|write tools|tools|that look|look|that touch|touch)\\b`, 'gi'), '<N> $1')
    .replace(new RegExp(`\\bThe ${TAL} on this page\\b`, 'gi'), 'The <N> on this page')
    .replace(new RegExp(`\\b${TAL} (of them read-only|in read-only)\\b`, 'gi'), '<N> $1');
  return { ord: t.split(' ').length, sha: createHash('sha256').update(t).digest('hex') };
}
const TEKST_AFTRYK = {
  // slug: { ord, sha } - maalt 22/12-2026 paa 5c9eabf + menu-commit'en (broedteksten er ikke rort af dem)
  // 22/12-2026 (S1): Windows/Linux-svaret rettet til compare-sidens ordlyd paa install-codex, -copilot, -cursor, -vscode og when-not-to-use; aftrykkene rettet i samme commit
  // 22/12-2026 (P + A): P's nye brødtekst paa install-codex, -copilot, -cursor, -vscode (+25 ord hver) og uninstall (+63 ord); A's rettelse (rk. 24) +2 ord paa de fire install-sider: «... a single grep for fetch, http or net in the source.» -> «... in the npm package's source.»
  // 22/12-2026 (C): uninstall +9 ord (1501 -> 1510): kommandoen faar --exclude-dir=remote, og FAQ'en siger «grep ... in the npm package's source: mcp-server/ without its remote/ folder, and helper/Sources/» (remote/ ligger i repoet, ikke i npm-pakken, og har fetch/net-kald)
  // 22/12-2026 (PC): uninstall +25 ord (1510 -> 1535): listen, slutafsnittet og FAQ'en naevner .star-hint-markoeren (fuld-review c, F2)
  // 22/12-2026 (SR4): uninstall +11 ord (1535 -> 1546): trinnet hedder «Delete what it wrote», og trinlisten og FAQ'en giver sletlinjen for .star-hint-markoeren (SENERE 63, 69)
  // 23/12-2026 (fg050): install-codex, -copilot, -vscode +3 ord (saetningen om JSON-blokken peger nu paa Cursor-siden); uninstall +137 ord (Remotes hooks og mod fjernes foerst)
  // 25/12-2026 (0.5.0): kodeordsfelter staar nu som «native and Chrome», og FAQ'en naevner Safari og Firefox
  // 25/12-2026: install-codex, -copilot, -cursor, -vscode: Node-kravet i indledningen, tilladelsesvejledningen uden «dialog names» (Permissions.swift, prompt: false) og «Try this first»
  // 25/12-2026 (macOS 27.3): install-codex, -copilot, -cursor, -vscode og uninstall +18 ord: den korte note med link til #macos-27-3
  'install-codex': { ord: 1672, sha: 'b24836e6716a5290a2558a4f2d45078a8b35dc9343e2008773f3d532b9c45767' },
  'install-copilot': { ord: 1705, sha: '7f0ffa024f313e16741f9f767fd158848eba4b070cfeeac84e5904c7942851b8' },
  'install-cursor': { ord: 1674, sha: 'ecb6e8decad11a2d3128eb8059636ec30b8cbb4a0344e486c3fc70d35d82b653' },
  'install-vscode': { ord: 1657, sha: '37df27eb1b74868de85dbbe5ac2c9c714d55ffd8f14c8d772e1a3247841cf657' },
  // 22/12-2026 (SENERE 48): uninstall-sidens grep-kommando faar --exclude=package-lock.json (1 ord mere), saa raekken ikke drukner i lock-filens 135 adresser
  // 23/12-2026 (saml-w): samme rettelse oven paa 0.5.0's Remote-afsnit, derfor 1 ord mere end 0.5.0-linjens 1683
  'uninstall': { ord: 1702, sha: 'd834b0be32704847457408195c94eef93701c056acee37abfa255007eb2323d5' },
  'when-not-to-use': { ord: 1411, sha: '47605f5d36234856184a25490d293122d41ebb2a01991aa268876f48709811a8' },
};
for (const [slug, { rel, html }] of Object.entries(sider)) {
  const a = broedAftryk(html);
  const fast = TEKST_AFTRYK[slug];
  if (!a) { roed(rel, 'mangler <main> - broedteksten kan ikke laases'); continue; }
  if (!fast) { roed(rel, `ingen aftryk i TEKST_AFTRYK - tilfoej: ${slug}: { ord: ${a.ord}, sha: '${a.sha}' }`); continue; }
  if (a.sha !== fast.sha) {
    roed(rel, `brødteksten i <main> er ikke længere ord for ord den godkendte (${a.ord} ord nu, ${fast.ord} ord laast; ${a.ord === fast.ord ? 'samme antal ord - et ord er skiftet' : (a.ord > fast.ord ? (a.ord - fast.ord) + ' ord tilføjet' : (fast.ord - a.ord) + ' ord fjernet')}). `
      + `Se git diff af filen. Er ændringen bevidst: ret aftrykket til ${slug}: { ord: ${a.ord}, sha: '${a.sha}' } i test/side-undersider-c.mjs i samme commit.`);
  }
}

// 9. (22/12-2026, SENERE 48) Kildegennemgangen «grep efter fetch, http, net, axios» staar paa uninstall og OWASP-siden. Uden
//    --exclude=package-lock.json drukner raekken i lock-filens adresser (mcp-server/package-lock.json: 135 af 195 linjer maalt 22/12),
//    og det laeseren ser, er ikke «bundle-id'er og dokumentationslinks». Begge sider skal have flaget i selve kommandoen.
//    (privacy.html har kommandoen uden flaget og er jura-tekst: den roeres ikke her.)
for (const rel of ['docs/docs/uninstall/index.html', 'docs/learn/owasp-mcp-top-10/index.html']) {
  const sti = join(ROOT, rel);
  if (!existsSync(sti)) { roed(rel, 'siden findes ikke - grep-kommandoen kan ikke tjekkes'); continue; }
  const h = readFileSync(sti, 'utf8');
  const kommandoer = [...h.matchAll(/<pre[^>]*>[\s\S]*?<\/pre>/gi)].map(m => afkod(m[0].replace(/<[^>]+>/g, ''))).flatMap(b => b.split('\n'))
    .filter(l => /^\s*grep\b.*axios/.test(l));
  if (kommandoer.length !== 1) { roed(rel, `forventer praecis én grep-kommando mod fetch/http/net/axios i en <pre>, fandt ${kommandoer.length}`); continue; }
  if (!/^\s*grep\s+-rnE\s+--exclude=package-lock\.json\s+"/.test(kommandoer[0])) roed(rel, `grep-kommandoen mangler --exclude=package-lock.json lige efter -rnE: ${kommandoer[0].trim()}`);
}

if (rod.length) {
  for (const r of rod) console.error(r);
  console.error(`\n${rod.length} fund. Siderne: ${SLUGS.join(', ')}`);
  process.exit(1);
}
console.log(`side-undersider-c: grøn - ${Object.keys(sider).length} sider, samme topbjælke og bund, head og brødtekst bevaret (brødteksten ord for ord), ingen film, ét site.css-link og højst ${MAKS_INLINE_CSS} tegn egen stil` + (navHrefs ? `, NAV- og FOOTER-blokkene ordret fra nav.html (${navHrefs.length} links)` : ', nav.html findes ikke i træet (kun henvisning tjekket)'));
