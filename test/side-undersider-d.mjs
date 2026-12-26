#!/usr/bin/env node
// test/side-undersider-d.mjs - D42d (planens del E2, bundt d): de tre laes-sider og de tre use case-sider.
//
// Maaler (kun med node:fs, ingen net, ingen browser, ingen midlertidige filer):
//   1. Siden henviser til den faelles stylesheet /assets/site.css og bruger ikke sin egen kopi af designet:
//      ingen egne tokens (--navn:), ingen egne regler for html/body/header/footer/.top/.brand/.wrap/:root.
//      Findes docs/assets/site.css, maa ingen side-lokal regel have en vaelger, som site.css allerede har.
//   2. Topbjaelke (header) og bund (footer) staar i selve HTML'en (ingen JS indsaetter dem), og de er ens paa
//      alle seks sider (samme links i samme raekkefoelge med samme tekst). Findes docs/assets/nav.html, er de
//      ens med den. Prøven KRAEVER IKKE, at docs/assets findes.
//   3. B2's/D32's head er bevaret: title, description, canonical, og:, twitter:, gyldig ld+json med de typer,
//      siden havde, viewport, lang.
//   4. Indholdet er bevaret: en h1, de fleste h2-id'er, tekststumper og ordmaengde fra de enkelte afsnit
//      (D32d/D32e maa tilfoeje, ikke fjerne).
//   5. Interne links peger paa filer, der findes; sidens egne #-anker findes; ingen target=_blank paa interne
//      links; alle img har alt; ingen relative tider, «not released yet», 0.5.0-loefter eller sporing.
//
// Exit 0 = groen, 1 = roed (skriver «RØD: ...»), 2 = opsaetning eller selvtest.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');

// Fingeraftryk af siderne, som de stod paa samlegrenen foer E2 (id'er, tekststumper, ordmaengde).
const SIDER = {
  "learn/computer-use-mcp": {
    "typer": [
      "BreadcrumbList",
      "TechArticle",
      "FAQPage"
    ],
    "h2": [
      "what-computer-use-means-in-practice",
      "five-things-that-are-harder-than-they-look",
      "what-to-check-before-you-install-one",
      "the-field-as-of-september-2026",
      "where-this-goes-next",
      "against-the-published-taxonomy",
      "faq",
      "related"
    ],
    "frag": [
      "Three different mechanisms hide behind the same ",
      "Apps that paint their own controls onto a canvas",
      "The obvious implementation takes the first displ",
      "File > Export, Edit > Find, Format > Font. A lar",
      "Does it have a read-only mode, and are the write",
      "It must be a refusal. A prompt that resolves to ",
      "Pressing an element through the accessibility AP",
      "Disclosure, since this page is on a vendor's sit"
    ],
    "ord": 2288
  },
  "learn/mcp-security": {
    "typer": [
      "TechArticle",
      "FAQPage"
    ],
    "h2": [
      "the-risks-as-they-actually-occur",
      "an-mcp-security-checklist",
      "mcp-server-security-best-practices",
      "how-this-server-answers-each-one",
      "what-none-of-this-covers",
      "mapped-against-the-published-taxonomy",
      "frequently-asked",
      "read-next"
    ],
    "frag": [
      "This is the whole of it, and it is easy to miss ",
      "No server can make this impossible. What a serve",
      "Can it read arbitrary files, or fetch arbitrary ",
      "Does the log store typed text in clear? A length",
      "When two elements match, returning the candidate",
      "One machine runs several agents. Without a per-s",
      "Each of those tests has been mutation-checked : ",
      "This checklist is practical rather than exhausti"
    ],
    "ord": 1895
  },
  "learn/owasp-mcp-top-10": {
    "typer": [
      "BreadcrumbList",
      "TechArticle",
      "FAQPage"
    ],
    "h2": [
      "the-ten-and-what-we-do-about-each",
      "what-the-scorecard-actually-says",
      "how-to-check-any-of-this-yourself",
      "other-taxonomies-worth-knowing",
      "faq",
      "related"
    ],
    "frag": [
      "not our layer This is about a malicious server d",
      "measured The npm package has one dependency, the",
      "cannot be closed A page or document the agent re",
      "different threat model This server has no networ",
      "not our layer Unsanctioned servers in an organis",
      "addressed, with a named limit This is the one th",
      "The useful question is not \"does this server pas",
      "The last one comes back with bundle identifiers "
    ],
    "ord": 1940
  },
  "use-cases/unattended-runs": {
    "typer": [
      "BreadcrumbList",
      "TechArticle",
      "FAQPage"
    ],
    "h2": [
      "what-makes-a-long-run-survivable",
      "setting-up-a-run-you-can-walk-away-from",
      "what-it-does-not-protect-you-from",
      "faq",
      "related"
    ],
    "frag": [
      "The limit, said plainly: only what macOS marks a",
      "Session consent is a convenience, and convenienc",
      "And an unanswered question is never a yes. If yo",
      "Every call lands in ~/.local/state/computer-mcp/",
      "Look at your screen first. Close the terminal wi",
      "Pick the mode on purpose. allow is the default: ",
      "Name the session. CMCP_CLIENT=overnight-export p",
      "This is the part most pages would leave out. Con"
    ],
    "ord": 1399
  },
  "use-cases/with-browser-mcp": {
    "typer": [
      "BreadcrumbList",
      "TechArticle",
      "FAQPage"
    ],
    "h2": [
      "who-does-what",
      "setting-it-up",
      "finding-the-right-window",
      "limits",
      "faq",
      "related"
    ],
    "frag": [
      "Tell the agent the split. One line in your instr",
      "When both are running, the agent can find the Ch",
      "Keystrokes do not land in a Chromium window that",
      "Menus and file dialogs are out of reach for Comp",
      "Neither is a sandbox. After you approve, the age"
    ],
    "ord": 634
  },
  "use-cases/without-taking-over-your-screen": {
    "typer": [
      "BreadcrumbList",
      "TechArticle",
      "FAQPage"
    ],
    "h2": [
      "the-three-that-do-not-touch-your-pointer",
      "a-concrete-run",
      "what-still-takes-the-screen-honestly",
      "several-agents-at-once",
      "faq",
      "related"
    ],
    "frag": [
      "Those three cover a surprising share of real wor",
      "Say an export takes four minutes and then a dial",
      "Four calls, no focus change, one image at most. ",
      "computer_click and computer_type use the real cu",
      "computer_activate brings an app forward. That is",
      "The consent dialog itself. A native dialog is su",
      "A full-screen app hides every other window from ",
      "Each MCP client starts its own server process, s"
    ],
    "ord": 1094
  }
};

// ---------- hjaelpere (rene funktioner, proeves af selvtesten nederst) ----------

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', rarr: '→', larr: '←', times: '×' };

function tekst(h) {
  return h
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (m, x) => String.fromCodePoint(parseInt(x, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}
const klum = (s) => s.replace(/\s+/g, '');

function attrs(streng) {
  const o = {};
  for (const m of streng.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) o[m[1].toLowerCase()] = m[2] ?? m[3];
  return o;
}
function tagsAf(html, navn) {
  return [...html.matchAll(new RegExp(`<${navn}\\b([^>]*)>`, 'gi'))].map((m) => attrs(m[1]));
}

// ./tools.html (skrevet til forsiden) og /tools.html er samme link.
function normHref(h) {
  const s = h.trim();
  if (s.startsWith('./')) return '/' + s.slice(2);
  return s;
}
function linkListe(fragment) {
  const ud = [];
  for (const m of fragment.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const a = attrs(m[1]);
    if (a.href === undefined) continue;
    let t = tekst(m[2]);
    if (!t) t = (a['aria-label'] || '').trim();
    ud.push([normHref(a.href), t]);
  }
  return ud;
}
function sammenlign(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (!a[i] || !b[i] || a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) {
      const vis = (x) => (x ? `${x[1]} -> ${x[0]}` : '(mangler)');
      return `link ${i + 1}: «${vis(a[i])}» mod «${vis(b[i])}» (${a.length} mod ${b.length} links)`;
    }
  }
  return null;
}

// Side-lokal CSS maa ikke genopfinde det faelles design.
const FORBUDT_VAELGER = /(^|[\s>+~(])(html|body|header|footer)(?![\w-])|\.(top|brand|wrap)(?![\w-])|:root/;
function cssAnalyse(css) {
  const c = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const ud = { import: /@import/i.test(c), tokens: /--[\w-]+\s*:/.test(c), forbudt: [], vaelgere: [] };
  for (const m of c.matchAll(/([^{}]+)\{/g)) {
    const p = m[1].trim().replace(/\s+/g, ' ');
    if (!p || p.startsWith('@')) continue;
    for (const del of p.split(',')) {
      const v = del.trim();
      if (!v || /^(\d+%|from|to)$/.test(v)) continue;
      ud.vaelgere.push(v);
      if (FORBUDT_VAELGER.test(v)) ud.forbudt.push(v);
    }
  }
  return ud;
}

function blok(html, navn) {
  const m = new RegExp(`<${navn}\\b[\\s\\S]*?<\\/${navn}>`, 'i').exec(html);
  return m ? m[0] : null;
}

function findes(href) {
  // sti under docs/ for et internt link; null = skal ikke tjekkes
  const p = href.split('#')[0].split('?')[0];
  if (p.startsWith('/assets/') && !existsSync(join(DOCS, 'assets'))) return null;
  const f = join(DOCS, p);
  const kandidater = p === '' || p === '/' ? [join(DOCS, 'index.html')] : p.endsWith('/') ? [join(f, 'index.html')] : [f, f + '.html', join(f, 'index.html')];
  for (const k of kandidater) {
    try {
      if (statSync(k).isFile()) return k;
    } catch {}
  }
  return false;
}

// ---------- selvtest ----------
{
  const f = [];
  const ass = (c, m) => {
    if (!c) f.push(m);
  };
  const ll = linkListe('<a class="x" href="./tools.html">Tools <b>x</b></a><a href="/s" aria-label="Star"><svg><path d="M1 1"/></svg></a><a name="z">y</a>');
  ass(JSON.stringify(ll) === JSON.stringify([['/tools.html', 'Tools x'], ['/s', 'Star']]), 'linkListe: ' + JSON.stringify(ll));
  const c1 = cssAnalyse(':root{--a:#fff} @media (max-width:600px){.top nav a{x:y}} .rel a{c:d} footer .wrap,.box{e:f} /* body{} */');
  ass(c1.tokens, 'cssAnalyse: tokens ikke set');
  ass(c1.forbudt.join('|') === ':root|.top nav a|footer .wrap', 'cssAnalyse forbudt: ' + c1.forbudt.join('|'));
  const c2 = cssAnalyse('.scroll table{a:b} .box p:first-child{c:d} .a{color:var(--ink)} @media (prefers-color-scheme:dark){.tier{c:d}}');
  ass(!c2.tokens && c2.forbudt.length === 0 && !c2.import, 'cssAnalyse: falsk fund ' + JSON.stringify(c2));
  ass(c2.vaelgere.includes('.tier') && c2.vaelgere.includes('.scroll table'), 'cssAnalyse: vaelgere ' + c2.vaelgere.join('|'));
  ass(sammenlign([['/a', 'A'], ['/b', 'B']], [['/a', 'A'], ['/b', 'B']]) === null, 'sammenlign: ens');
  ass(/link 2/.test(sammenlign([['/a', 'A'], ['/b', 'B']], [['/a', 'A'], ['/c', 'B']]) || ''), 'sammenlign: forskel');
  ass(/mangler/.test(sammenlign([['/a', 'A']], [['/a', 'A'], ['/b', 'B']]) || ''), 'sammenlign: laengde');
  ass(tekst('<p>A&amp;B <b>c</b>,<script>x()</script></p><!-- k -->') === 'A&B c ,', 'tekst: ' + tekst('<p>A&amp;B <b>c</b>,</p>'));
  ass(klum('a  b\n c') === 'abc', 'klum');
  ass(JSON.stringify(attrs(`rel="stylesheet" href='/assets/site.css'`)) === '{"rel":"stylesheet","href":"/assets/site.css"}', 'attrs');
  ass(normHref('./x.html') === '/x.html' && normHref('/x.html') === '/x.html', 'normHref');
  if (f.length) {
    console.error('SELVTEST FEJL i prøven selv: ' + f.join(' ; '));
    process.exit(2);
  }
}

// ---------- selve prøven ----------
if (!existsSync(DOCS)) {
  console.error('OPSÆTNING: docs/ findes ikke i ' + ROOT);
  process.exit(2);
}

const FEJL = [];
const rod = (side, t) => FEJL.push(`RØD: ${side}: ${t}`);

const HAR_ASSETS = existsSync(join(DOCS, 'assets'));
const NAV_STI = join(DOCS, 'assets', 'nav.html');
const SITE_CSS_STI = join(DOCS, 'assets', 'site.css');

const FORBUDTE_TEKSTER = [
  [/\b\d+\s+(second|minute|hour|day|week|month|year)s?\s+ago\b/i, 'relativ tid («N days/weeks/months ago»)'],
  [/\blast\s+(week|month|year)\b/i, 'relativ tid («last week/month/year»)'],
  [/\brecently\b/i, 'relativ tid («recently»)'],
  [/\byesterday\b/i, 'relativ tid («yesterday»)'],
  [/not released yet/i, '«not released yet»'],
  [/coming soon/i, '«coming soon»'],
  [/0\.5\.1|0\.6\.0/, 'lofte om en version efter 0.5.0 (udgivet er 0.5.0)'],
];
const SPORING = /gtag\(|googletagmanager|google-analytics|\bga\(|plausible\.io|matomo|hotjar|fbq\(|document\.cookie|segment\.com|clarity\.ms/i;

const sideListe = {}; // sti -> { header, footer }

for (const side of Object.keys(SIDER)) {
  const fp = SIDER[side];
  const fil = join(DOCS, side, 'index.html');
  if (!existsSync(fil)) {
    rod(side, `docs/${side}/index.html findes ikke`);
    continue;
  }
  const html = readFileSync(fil, 'utf8');
  const head = (/<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html) || [])[1] || '';

  // --- head (D32*'s arbejde skal bevares) ---
  if (!/<html\b[^>]*\blang="en"/i.test(html)) rod(side, '<html lang="en"> mangler');
  const titel = tekst((/<title>([\s\S]*?)<\/title>/i.exec(head) || [])[1] || '');
  if (titel.length < 10) rod(side, 'title mangler eller er under 10 tegn');
  const metaer = tagsAf(head, 'meta');
  const meta = (k, v) => (metaer.find((m) => (m[k] || '').toLowerCase() === v) || {}).content;
  const beskr = meta('name', 'description');
  if (!beskr || beskr.trim().length < 50) rod(side, 'meta description mangler eller er under 50 tegn');
  if (!meta('name', 'viewport')) rod(side, 'meta viewport mangler');
  if (!meta('name', 'twitter:card')) rod(side, 'twitter:card mangler');
  for (const k of ['og:title', 'og:description', 'og:url', 'og:image']) {
    if (!(meta('property', k) || '').trim()) rod(side, `${k} mangler`);
  }
  const links = tagsAf(head, 'link');
  const canon = (links.find((l) => (l.rel || '').toLowerCase() === 'canonical') || {}).href;
  if (canon !== `https://computermcp.dev/${side}/`) rod(side, `canonical er «${canon}», skal være https://computermcp.dev/${side}/`);
  if (meta('property', 'og:url') && meta('property', 'og:url') !== `https://computermcp.dev/${side}/`) rod(side, `og:url er «${meta('property', 'og:url')}»`);
  const typer = new Set();
  let antalLd = 0;
  for (const m of html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    antalLd++;
    try {
      for (const o of [].concat(JSON.parse(m[1]))) typer.add(o['@type']);
    } catch (e) {
      rod(side, 'application/ld+json er ikke gyldig JSON: ' + e.message);
    }
  }
  if (!antalLd) rod(side, 'application/ld+json mangler');
  for (const t of fp.typer) if (!typer.has(t)) rod(side, `ld+json har ikke længere @type ${t}`);

  // --- det fælles design ---
  const typeCss = links.filter((l) => (l.rel || '').toLowerCase() === 'stylesheet');
  const fælles = typeCss.find((l) => /^\/assets\/site\.css(\?[^"]*)?$/.test(l.href || ''));
  if (!fælles) rod(side, '<head> henviser ikke til den fælles stylesheet: <link rel="stylesheet" href="/assets/site.css"> mangler');
  for (const l of typeCss) if (/^(https?:)?\/\//.test(l.href || '')) rod(side, `ekstern stylesheet ${l.href} (ingen tredjeparter)`);
  if (fælles && HAR_ASSETS && !existsSync(SITE_CSS_STI)) rod(side, 'docs/assets findes, men docs/assets/site.css gør ikke');

  const stilBlokke = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
  let siteVaelgere = null;
  if (existsSync(SITE_CSS_STI)) siteVaelgere = new Set(cssAnalyse(readFileSync(SITE_CSS_STI, 'utf8')).vaelgere);
  for (const css of stilBlokke) {
    const a = cssAnalyse(css);
    if (a.import) rod(side, 'side-lokal <style> bruger @import');
    if (a.tokens) rod(side, 'side-lokal <style> erklærer egne tokens (--navn: ...); de ligger i den fælles site.css');
    if (a.forbudt.length) rod(side, `side-lokal <style> har egne regler for det fælles design: ${[...new Set(a.forbudt)].slice(0, 8).join(' , ')}`);
    if (siteVaelgere) {
      const dobbelt = [...new Set(a.vaelgere.filter((v) => siteVaelgere.has(v)))];
      if (dobbelt.length) rod(side, `side-lokal <style> gentager vælgere, som site.css allerede har: ${dobbelt.slice(0, 8).join(' , ')}`);
    }
  }

  // --- scripts: kun ld+json og /assets/*.js; ingen sporing ---
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const a = attrs(m[1]);
    const type = (a.type || '').toLowerCase();
    if (type === 'application/ld+json') continue;
    if (SPORING.test(m[2]) || SPORING.test(a.src || '')) rod(side, 'sporingskode i et script');
    if (a.src) {
      if (!/^\/assets\/[\w./-]+\.js(\?[^"]*)?$/.test(a.src)) rod(side, `script fra ${a.src}; kun /assets/*.js og ld+json er tilladt`);
      continue;
    }
    if (/\bfetch\s*\(|XMLHttpRequest/.test(m[2])) rod(side, 'inline-script henter noget; topbjælke og bund skal stå i HTML');
  }

  // --- topbjælke og bund i ren HTML ---
  const iMain = html.search(/<main\b/i);
  const eMain = html.search(/<\/main>/i);
  if ((html.match(/<main\b/gi) || []).length !== 1 || eMain < 0) rod(side, 'der skal være præcis én <main>...</main>');
  const iBody = Math.max(0, html.search(/<body\b/i));
  const foer = iMain >= 0 ? html.slice(iBody, iMain) : '';
  const efter = eMain >= 0 ? html.slice(eMain) : '';
  const antalHeader = (foer.match(/<header\b/gi) || []).length;
  const antalFooter = (efter.match(/<footer\b/gi) || []).length;
  if (antalHeader !== 1) rod(side, `der skal være præcis én <header> (topbjælken) før <main>, der er ${antalHeader}`);
  if (antalFooter !== 1) rod(side, `der skal være præcis én <footer> (bunden) efter </main>, der er ${antalFooter}`);
  const headerHtml = blok(foer, 'header') || '';
  const footerHtml = blok(efter, 'footer') || '';
  if (headerHtml && !/<nav\b/i.test(headerHtml)) rod(side, 'topbjælken har ingen <nav>');
  const hl = linkListe(headerHtml);
  const fl = linkListe(footerHtml);
  if (headerHtml) {
    if (!hl.some((l) => l[0] === '/')) rod(side, 'topbjælken har intet link til forsiden (/)');
    if (hl.filter((l) => l[0].startsWith('/') && l[0] !== '/').length < 3) rod(side, 'topbjælken har under 3 interne links ud over forsiden');
  }
  if (footerHtml && fl.length < 5) rod(side, `bunden har kun ${fl.length} links (mindst 5)`);
  sideListe[side] = { header: hl, footer: fl };

  // --- indholdet er bevaret ---
  const hovedHtml = iMain >= 0 && eMain > iMain ? html.slice(iMain, eMain) : '';
  const antalH1 = (hovedHtml.match(/<h1\b/gi) || []).length;
  if (antalH1 !== 1) rod(side, `der skal være præcis én <h1> i <main>, der er ${antalH1}`);
  const h2id = new Set([...hovedHtml.matchAll(/<h2\b[^>]*\sid="([^"]+)"/gi)].map((m) => m[1]));
  const manglerId = fp.h2.filter((i) => !h2id.has(i));
  if (fp.h2.length - manglerId.length < Math.ceil(fp.h2.length * 0.75)) rod(side, `h2-overskrifter forsvundet (id): ${manglerId.join(', ')}`);
  const hovedTekst = tekst(hovedHtml);
  const klumpet = klum(hovedTekst);
  const manglerFrag = fp.frag.filter((s) => !klumpet.includes(klum(s)));
  if (manglerFrag.length > 1) rod(side, `tekst forsvundet fra siden (${manglerFrag.length} af ${fp.frag.length} afsnit): «${manglerFrag.join('» «')}»`);
  const ord = hovedTekst.split(' ').length;
  if (ord < Math.floor(fp.ord * 0.92)) rod(side, `kun ${ord} ord i <main> mod ${fp.ord} før (under 92 procent)`);

  // --- links og anker ---
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const set = new Set();
  for (const m of html.matchAll(/\b(?:href|src)="([^"]*)"/g)) {
    const h = m[1];
    if (h.startsWith('#')) {
      if (h.length > 1 && !ids.has(h.slice(1))) set.add(`anker ${h} har intet id på siden`);
      continue;
    }
    if (!h.startsWith('/') || h.startsWith('//')) continue;
    if (findes(h) === false) set.add(`linket ${h} peger på en fil, der ikke findes i docs/`);
  }
  for (const s of set) rod(side, s);
  for (const m of html.matchAll(/<a\b([^>]*)>/gi)) {
    const a = attrs(m[1]);
    if ((a.target || '').toLowerCase() === '_blank' && (a.href || '').startsWith('/')) rod(side, `internt link ${a.href} åbner ny fane (target=_blank)`);
  }
  for (const m of html.matchAll(/<img\b([^>]*)>/gi)) {
    if (attrs(m[1]).alt === undefined) rod(side, `<img> uden alt: ${m[1].trim().slice(0, 60)}`);
  }

  // --- forbudt tekst ---
  const bar = html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  for (const [re, navn] of FORBUDTE_TEKSTER) if (re.test(bar)) rod(side, `forbudt tekst: ${navn}`);
}

// ---------- ens topbjælke og bund på alle seks sider, og ens med nav.html ----------
const sider = Object.keys(sideListe);
if (sider.length > 1) {
  const første = sideListe[sider[0]];
  for (const s of sider.slice(1)) {
    const dh = sammenlign(første.header, sideListe[s].header);
    if (dh) rod(s, `topbjælken er ikke den samme som på ${sider[0]}: ${dh}`);
    const df = sammenlign(første.footer, sideListe[s].footer);
    if (df) rod(s, `bunden er ikke den samme som på ${sider[0]}: ${df}`);
  }
}
if (existsSync(NAV_STI) && sider.length) {
  const nav = readFileSync(NAV_STI, 'utf8');
  const iFoot = nav.search(/<footer\b/i);
  const navFooter = iFoot >= 0 ? linkListe(blok(nav, 'footer') || '') : null;
  const navHeader = linkListe(blok(nav, 'header') || (iFoot >= 0 ? nav.slice(0, iFoot) : nav));
  if (!navHeader.length) rod('docs/assets/nav.html', 'har ingen links i topbjælken');
  else {
    for (const s of sider) {
      const dh = sammenlign(navHeader, sideListe[s].header);
      if (dh) rod(s, `topbjælken er ikke den fra docs/assets/nav.html: ${dh}`);
      if (navFooter && navFooter.length) {
        const df = sammenlign(navFooter, sideListe[s].footer);
        if (df) rod(s, `bunden er ikke den fra docs/assets/nav.html: ${df}`);
      }
    }
  }
}

if (FEJL.length) {
  for (const l of FEJL) console.log(l);
  console.log(`RØD i alt: ${FEJL.length} fejl på ${new Set(FEJL.map((l) => l.split(': ')[1])).size} af ${Object.keys(SIDER).length} sider/filer`);
  process.exit(1);
}
console.log(`OK: ${Object.keys(SIDER).length} sider bruger det fælles design, har samme topbjælke og bund i HTML, og indholdet og head er bevaret` + (existsSync(NAV_STI) ? ' (sammenlignet med docs/assets/nav.html)' : ' (docs/assets/nav.html findes ikke endnu; ens på tværs af siderne)'));
