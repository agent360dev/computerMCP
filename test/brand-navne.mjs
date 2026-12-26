// D33 (planens del B3, spor W): navnet holder. Brand- og navneforsvar for computermcp.dev og MCP-registerfilen.
//
// Hvad prøven måler (kun læsning af filer i træet, intet net, intet vindue, ingen midlertidige filer):
//   server.json                                  registerfilens visningsnavn er brandet «Computer MCP» (ikke «Agent360 Computer MCP»),
//                                                navn, repo, hjemmeside og version er i orden, ingen «Agent360dk», description højst 100 tegn
//   docs/blog/driving-macos-from-an-ai-agent.html
//   docs/blog/screenshot-password-leak.html      <title> ender på « · Computer MCP» (højst 62 tegn), og:site_name «Computer MCP»,
//                                                BlogPosting-skemaet har publisher med url, about = SoftwareApplication «Computer MCP»
//                                                (url https://computermcp.dev/), isPartOf = bloggen; ingen gammelt org-navn, ingen relative
//                                                tider, ingen «not released yet», alle interne links peger på filer i træet
//   docs/404.html                                stadig noindex uden canonical og uden scripts, brandnavnet i title og description,
//                                                intet dødt internt link, og linker til alle de sider der findes (listen er skåret til det
//                                                der er i træet, så en senere del kan flytte en side uden at denne prøve brister)
//   test/remote-*.mjs, mcp-server/remote/*.js, mcp-server/remote/PROTOCOL.md
//                                                (22/12-2026, SENERE 51/52) ingen kønnede ord (his/him/he/she/himself/herself) og ingen «in their name»;
//                                                overview.js siger ikke «the owner's» to gange i samme sætning, og tools.js har stadig 2009 linjer
//                                                (2006 + de 3 fra K58, hvor en ulæselig config.json stopper starten). «her» tælles ikke: det er også dansk. De to
//                                                mønstre, der netop leder efter «his/him» i andres tekst, er undtaget ved deres eksakte kildetekst.
//
// HVAD BYGGEREN SKAL LAVE (præcis; prøven leder efter netop dette):
//   server.json        "title": "Computer MCP"
//   begge blogindlæg   <title>… &middot; Computer MCP</title> (titlen før mellemrum-prik-brand, højst 62 tegn i alt);
//                      <meta property="og:site_name" content="Computer MCP"> lige efter og:title;
//                      i BlogPosting-skemaet: publisher får "url":"https://agent360.dk", og to nye felter
//                      "about":{"@type":"SoftwareApplication","name":"Computer MCP","url":"https://computermcp.dev/"} og
//                      "isPartOf":{"@type":"Blog","url":"https://computermcp.dev/blog/"}.
//                      HAR docs/index.html allerede et "@id" på sin SoftwareApplication (D32a), skal about bære netop det "@id" (absolut adresse).
//   docs/404.html      meta description med «Computer MCP» i; link til hver side i træet der mangler (se KERNE nedenfor)
//
// Afslutningskoder: 0 = grøn, 1 = rød (mindst én «RØD:»-linje siger præcist hvad der mangler), 2 = prøven kunne ikke køre
// (forkert mappe, eller prøvens egen kalibrering svigter) - aldrig rød for en manglende sti.
// Kør: node test/brand-navne.mjs (fra repoets rod eller hvor som helst; roden findes ud fra prøvens egen placering).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
const SITE = 'https://computermcp.dev';
const SUFFIX = ' \u00b7 Computer MCP';
const FIL_BLOG = ['driving-macos-from-an-ai-agent.html', 'screenshot-password-leak.html'];

// Sider der findes i træet i dag og som 404-siden skal pege på. Kun dem der stadig findes i træet kræves.
const KERNE = [
  '/', '/docs/install-claude-code/', '/docs/install-claude-desktop/', '/docs/install-codex/', '/docs/install-copilot/',
  '/docs/install-cursor/', '/docs/install-vscode/', '/tools.html', '/docs/capability-matrix/', '/security.html',
  '/learn/mcp-security/', '/learn/computer-use-mcp/', '/learn/owasp-mcp-top-10/', '/compare/', '/use-cases/unattended-runs/',
  '/use-cases/without-taking-over-your-screen/', '/use-cases/with-browser-mcp/', '/docs/when-not-to-use/', '/docs/uninstall/',
  '/blog/', '/troubleshooting.html', '/privacy.html',
];

if (!existsSync(join(DOCS, 'index.html')) || !existsSync(join(ROOT, 'mcp-server', 'package.json'))) {
  console.log(`OPSÆTNING: ${ROOT} ligner ikke computer-mcp-repoet (docs/index.html eller mcp-server/package.json mangler)`);
  process.exit(2);
}

// ---------- små hjælpere (ingen afhængigheder) ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", middot: '\u00b7', nbsp: ' ', ndash: '\u2013', mdash: '\u2014', rsquo: '\u2019', lsquo: '\u2018' };
const afkod = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  }
  const k = e.toLowerCase();
  return Object.prototype.hasOwnProperty.call(ENT, k) ? ENT[k] : m;
});
const laes = rel => { const p = join(ROOT, rel); return existsSync(p) ? readFileSync(p, 'utf8') : null; };

const attrs = tag => {
  const ud = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) ud[m[1].toLowerCase()] = afkod(m[2] !== undefined ? m[2] : (m[3] || ''));
  return ud;
};
const tags = (html, navn) => [...html.matchAll(new RegExp(`<${navn}\\b[^>]*>`, 'gi'))].map(m => attrs(m[0]));
const hoved = html => html.split(/<\/head>/i)[0];
const titel = html => { const m = hoved(html).match(/<title>([\s\S]*?)<\/title>/i); return m ? afkod(m[1]).replace(/\s+/g, ' ').trim() : null; };
const meta = (html, noegle, vaerdi) => {
  const t = tags(hoved(html), 'meta').find(a => (a[noegle] || '').toLowerCase() === vaerdi);
  return t && t.content !== undefined ? t.content : null;
};
const linkRel = (html, rel) => {
  const t = tags(hoved(html), 'link').find(a => (a.rel || '').toLowerCase().split(/\s+/).includes(rel));
  return t ? (t.href !== undefined ? t.href : '') : null;
};

const ldBlokke = html => [...html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
function ldNoder(html) {
  const noder = []; const fejl = [];
  const gaa = x => {
    if (Array.isArray(x)) x.forEach(gaa);
    else if (x && typeof x === 'object') { noder.push(x); if (x['@graph']) gaa(x['@graph']); }
  };
  for (const b of ldBlokke(html)) { try { gaa(JSON.parse(b)); } catch (e) { fejl.push(e.message); } }
  return { noder, fejl };
}
const harType = (n, t) => !!n && typeof n === 'object' && [].concat(n['@type'] || []).includes(t);

// Synlig tekst + skema, uden stilark og kommentarer, med entiteter afkodet.
const renTekst = html => afkod(html.replace(/<style\b[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' '));
const FORBUDT = [
  [/\b(\d+|an?|one|two|three|few|several|many)\s+(second|minute|hour|day|week|month|year)s?\s+ago\b/i, 'en relativ tid («… ago»)'],
  [/\b(last|past|next)\s+(week|month|year|quarter)\b/i, 'en relativ tid («last/past/next …»)'],
  [/\brecently\b/i, 'en relativ tid («recently»)'],
  [/\byesterday\b/i, 'en relativ tid («yesterday»)'],
  [/\bnot (yet )?released\b/i, '«not released yet»-tekst'],
  [/\bcoming soon\b/i, '«coming soon»-tekst'],
];

// Peger en adresse på en fil i docs/ (GitHub Pages: docs/ er sidens rod)?
function filFor(sti) {
  let rel;
  try { rel = decodeURIComponent(sti).replace(/^\/+/, ''); } catch { return false; }
  const abs = resolve(DOCS, rel);
  if (abs !== DOCS && !abs.startsWith(DOCS + sep)) return false;
  if (!existsSync(abs)) return false;
  return statSync(abs).isDirectory() ? existsSync(join(abs, 'index.html')) : true;
}
// Interne links (a og link) mod computermcp.dev eller relative; eksterne adresser prøves ikke (intet net).
function interneLinks(html, fraSti) {
  const ud = [];
  for (const navn of ['a', 'link']) {
    for (const a of tags(html, navn)) {
      const h = a.href;
      if (h === undefined || h === '' || h.startsWith('#') || /^(mailto:|tel:|javascript:|data:)/i.test(h)) continue;
      let u;
      try { u = new URL(h, SITE + fraSti); } catch { ud.push({ href: h, sti: null, ok: false }); continue; }
      if (u.origin !== SITE) continue;
      ud.push({ href: h, sti: u.pathname, ok: filFor(u.pathname) });
    }
  }
  return ud;
}
const normSti = p => (p.replace(/index\.html$/, '').replace(/\/+$/, '') || '/');

// Forsidens @id på SoftwareApplication, hvis D32a har sat et (ellers null: så kræves der intet).
function forsideId() {
  const h = laes('docs/index.html');
  if (!h) return null;
  const app = ldNoder(h).noder.find(n => ['SoftwareApplication', 'WebApplication', 'MobileApplication'].some(t => harType(n, t)) && /computer\s*-?\s*mcp/i.test(String(n.name || '')));
  return app && typeof app['@id'] === 'string' && app['@id'] ? app['@id'] : null;
}

// ---------- kravene, som funktioner der returnerer en liste af fejl (tom = i orden) ----------
function serverFejl(tekst, pkgMcpName) {
  const f = [];
  let d;
  try { d = JSON.parse(tekst); } catch (e) { return [`server.json er ikke gyldig JSON (${e.message})`]; }
  if (d.name !== 'io.github.agent360dev/computer-mcp') f.push(`name er ${JSON.stringify(d.name)}, skal være "io.github.agent360dev/computer-mcp"`);
  if (d.title !== 'Computer MCP') f.push(`title er ${JSON.stringify(d.title)}, skal være "Computer MCP" (brandet; Agent360 er udgiveren, ikke en del af navnet)`);
  if (typeof d.description !== 'string' || d.description.length < 1 || d.description.length > 100) f.push(`description er ${typeof d.description === 'string' ? d.description.length : 'ikke en tekst'} tegn, registret tillader 1-100`);
  if (/agent360dk/i.test(tekst)) f.push('server.json nævner det gamle org-navn «Agent360dk»');
  if (/agent360 computer mcp/i.test(tekst)) f.push('server.json bruger navnet «Agent360 Computer MCP» (skal være «Computer MCP»)');
  if (!d.repository || d.repository.url !== 'https://github.com/agent360dev/computerMCP' || d.repository.source !== 'github') f.push(`repository er ${JSON.stringify(d.repository)}, skal være github.com/agent360dev/computerMCP`);
  if (d.websiteUrl !== SITE) f.push(`websiteUrl er ${JSON.stringify(d.websiteUrl)}, skal være ${SITE}`);
  const p = Array.isArray(d.packages) ? d.packages[0] : null;
  if (!p) f.push('packages mangler');
  else {
    if (p.registryType !== 'npm' || p.identifier !== '@agent360/computer-mcp') f.push(`packages[0] er ${JSON.stringify([p.registryType, p.identifier])}, skal være npm og @agent360/computer-mcp`);
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(String(d.version))) f.push(`version ${JSON.stringify(d.version)} er ikke et versionsnummer`);
    if (p.version !== d.version) f.push(`packages[0].version ${JSON.stringify(p.version)} er ikke ${JSON.stringify(d.version)}`);
  }
  if (pkgMcpName && pkgMcpName !== d.name) f.push(`name ${JSON.stringify(d.name)} er ikke mcp-server/package.json's mcpName ${JSON.stringify(pkgMcpName)}`);
  return f;
}

function blogFejl(fil, html, idForside) {
  const f = [];
  const kanon = `${SITE}/blog/${fil}`;
  const h = hoved(html);
  const antalTitler = (h.match(/<title>/gi) || []).length;
  const t = titel(html);
  if (antalTitler !== 1) f.push(`der er ${antalTitler} <title>, skal være præcis 1`);
  else {
    if (!t.endsWith(SUFFIX) || t.length < SUFFIX.length + 10) f.push(`<title> er ${JSON.stringify(t)}, skal være en egentlig titel efterfulgt af «${SUFFIX}»`);
    if (t.length > 62) f.push(`<title> er ${t.length} tegn, højst 62 så brandet ikke klippes af i søgeresultatet`);
  }
  if (!meta(html, 'property', 'og:title')) f.push('og:title mangler');
  const sn = meta(html, 'property', 'og:site_name');
  if (sn !== 'Computer MCP') f.push(`og:site_name er ${JSON.stringify(sn)}, skal være «Computer MCP»`);
  const d = meta(html, 'name', 'description');
  if (!d || d.length < 70 || d.length > 160) f.push(`meta description er ${d ? d.length : 0} tegn, skal være 70-160`);
  if (linkRel(html, 'canonical') !== kanon) f.push(`canonical er ${JSON.stringify(linkRel(html, 'canonical'))}, skal være ${kanon}`);
  if (meta(html, 'property', 'og:url') !== kanon) f.push(`og:url er ${JSON.stringify(meta(html, 'property', 'og:url'))}, skal være ${kanon}`);

  const { noder, fejl } = ldNoder(html);
  if (fejl.length) f.push(`JSON-LD er ikke gyldig JSON (${fejl[0]})`);
  const bp = noder.filter(n => harType(n, 'BlogPosting'));
  if (bp.length !== 1) f.push(`der er ${bp.length} BlogPosting i JSON-LD, skal være præcis 1`);
  else {
    const n = bp[0];
    if (typeof n.headline !== 'string' || !n.headline || n.headline.length > 110) f.push('BlogPosting.headline mangler eller er over 110 tegn');
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(n.datePublished || ''))) f.push('BlogPosting.datePublished er ikke en dato (ÅÅÅÅ-MM-DD)');
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(n.dateModified || '')) || String(n.dateModified) < String(n.datePublished)) f.push('BlogPosting.dateModified mangler eller er før datePublished');
    const org = (x, url) => harType(x, 'Organization') && x.name === 'Agent360' && x.url === url;
    if (!org(n.author, 'https://agent360.dk')) f.push(`author skal være Organization «Agent360» med url https://agent360.dk (er ${JSON.stringify(n.author)})`);
    if (!org(n.publisher, 'https://agent360.dk')) f.push(`publisher skal være Organization «Agent360» med url https://agent360.dk (er ${JSON.stringify(n.publisher)})`);
    const a = n.about;
    if (!(harType(a, 'SoftwareApplication') && a.name === 'Computer MCP' && a.url === `${SITE}/`)) f.push(`about skal være {"@type":"SoftwareApplication","name":"Computer MCP","url":"${SITE}/"} (er ${JSON.stringify(a)})`);
    else if (idForside) {
      let forventet = null;
      try { forventet = new URL(idForside, `${SITE}/`).href; } catch { /* ugyldigt @id på forsiden: ingen krav her */ }
      if (forventet && a['@id'] !== forventet) f.push(`forsidens SoftwareApplication har @id ${JSON.stringify(idForside)}; about skal bære samme @id som absolut adresse ${JSON.stringify(forventet)} (er ${JSON.stringify(a['@id'])})`);
    }
    const ip = n.isPartOf;
    if (!(harType(ip, 'Blog') && ip.url === `${SITE}/blog/`)) f.push(`isPartOf skal være {"@type":"Blog","url":"${SITE}/blog/"} (er ${JSON.stringify(ip)})`);
    if (n.mainEntityOfPage !== kanon) f.push(`mainEntityOfPage er ${JSON.stringify(n.mainEntityOfPage)}, skal være ${kanon}`);
  }

  const ren = renTekst(html);
  if (/agent360dk/i.test(html)) f.push('siden nævner det gamle org-navn «Agent360dk»');
  if (/agent360 computer mcp/i.test(ren)) f.push('siden bruger navnet «Agent360 Computer MCP» (skal være «Computer MCP»)');
  if (!/Computer MCP/.test(ren.replace(/<[^>]+>/g, ' '))) f.push('brandnavnet «Computer MCP» står ikke på siden');
  for (const [re, navn] of FORBUDT) if (re.test(ren)) f.push(`siden indeholder ${navn}`);
  for (const l of interneLinks(html, `/blog/${fil}`).filter(x => !x.ok)) f.push(`internt link peger ikke på en fil i docs/: ${l.href}`);
  return f;
}

function fejl404(html) {
  const f = [];
  const t = titel(html);
  if (!t || !/Computer MCP/.test(t)) f.push(`<title> er ${JSON.stringify(t)}, skal nævne «Computer MCP»`);
  const robots = meta(html, 'name', 'robots');
  if (!robots || !/noindex/i.test(robots)) f.push(`robots er ${JSON.stringify(robots)}, 404-siden skal blive noindex`);
  if (linkRel(html, 'canonical') !== null) f.push('404-siden har en canonical (en 404 må ikke samle andre sider på sig)');
  if (/<script\b/i.test(html)) f.push('404-siden har et <script> (ingen scripts, ingen sporing)');
  const d = meta(html, 'name', 'description');
  if (!d || !/Computer MCP/.test(d) || d.length < 30 || d.length > 160) f.push(`meta description er ${JSON.stringify(d)}, skal nævne «Computer MCP» og være 30-160 tegn`);
  if (!/<h1\b/i.test(html)) f.push('404-siden har ingen <h1>');
  if (/agent360dk/i.test(html)) f.push('siden nævner det gamle org-navn «Agent360dk»');
  const links = interneLinks(html, '/404.html');
  for (const l of links.filter(x => !x.ok)) f.push(`internt link peger ikke på en fil i docs/: ${l.href}`);
  const linkede = new Set(links.filter(x => x.sti).map(x => normSti(x.sti)));
  const mangler = KERNE.filter(s => filFor(s)).filter(s => !linkede.has(normSti(s)));
  if (mangler.length) f.push(`mangler link til ${mangler.length} side(r) der findes: ${mangler.join(' ')}`);
  for (const [re, navn] of FORBUDT) if (re.test(renTekst(html))) f.push(`siden indeholder ${navn}`);
  return f;
}

// ---------- kønsneutrale ord i remote-koden (22/12-2026, SENERE 51 og 52) ----------
const KOEN = /\b(his|him|he|she|hers|himself|herself)\b|\bin their name\b/i;
const KOEN_UNDTAGET = ['(?:him|her|them|you|it|us|me|', '/on (his|her|their|'];
const koenFejl = (tekst) => tekst.split('\n').flatMap((linje, i) => {
  const ren = KOEN_UNDTAGET.reduce((l, u) => l.split(u).join(''), linje);
  const m = ren.match(KOEN);
  return m ? [`linje ${i + 1}: «${m[0]}»`] : [];
});
const dobbeltEjer = (tekst) => tekst.split('\n').flatMap((linje, i) => (/the owner's[^.!?]*the owner's/i.test(linje) ? [`linje ${i + 1}: «the owner's» to gange i samme sætning`] : []));
const TOOLS_LINJER = 2009;
const linjeFejl = (tekst) => { const n = tekst.split('\n').length - 1; return n === TOOLS_LINJER ? [] : [`har ${n} linjer, skal have ${TOOLS_LINJER}`]; };

// ---------- kalibrering: prøven kender sit eget grundlag, begge veje (alt i hukommelsen) ----------
const kal = [];
{
  const GOD = { name: 'io.github.agent360dev/computer-mcp', title: 'Computer MCP', description: 'A short description.', version: '1.2.3',
    repository: { url: 'https://github.com/agent360dev/computerMCP', source: 'github' }, websiteUrl: SITE,
    packages: [{ registryType: 'npm', identifier: '@agent360/computer-mcp', version: '1.2.3' }] };
  const NAVN = 'io.github.agent360dev/computer-mcp';
  if (serverFejl(JSON.stringify(GOD), NAVN).length) kal.push('server: en korrekt fil bliver afvist');
  for (const [navn, o] of [['gammelt visningsnavn', { title: 'Agent360 Computer MCP' }], ['description over 100', { description: 'x'.repeat(101) }],
    ['gammelt org-navn', { repository: { url: 'https://github.com/Agent360dk/computerMCP', source: 'github' } }],
    ['pakkeversion afviger', { packages: [{ registryType: 'npm', identifier: '@agent360/computer-mcp', version: '9.9.9' }] }]]) {
    if (!serverFejl(JSON.stringify({ ...GOD, ...o }), NAVN).length) kal.push(`server: «${navn}» fanges ikke`);
  }
  if (!serverFejl(JSON.stringify(GOD), 'io.github.Agent360dk/computer-mcp').length) kal.push('server: afvigende mcpName fanges ikke');

  if (titel('<head><title>X &middot; Computer MCP</title></head>') !== 'X \u00b7 Computer MCP') kal.push('hjælper: entiteter i title');
  if (!FORBUDT.every(([re], i) => re.test(['3 months ago', 'the last week', 'recently', 'yesterday', 'not released yet', 'coming soon'][i]))) kal.push('hjælper: forbudte tekster fanges ikke');
  if (FORBUDT.some(([re]) => re.test('Published 2026-09-18. The Space that is currently in front. Measured 21/12-2026.'))) kal.push('hjælper: forbudt-listen fanger lovlig tekst');
  if (filFor('/findes-ikke-xyz/') || !filFor('/')) kal.push('hjælper: filFor');
  if (ldNoder('<script type="application/ld+json">{bad</script>').fejl.length !== 1) kal.push('hjælper: ugyldig JSON-LD fanges ikke');

  for (const fil of FIL_BLOG) {
    const god = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Calibration post for the test &middot; Computer MCP</title>
<meta name="description" content="${'x'.repeat(40)} a description that is long enough to count as a real meta description for the page.">
<link rel="canonical" href="${SITE}/blog/${fil}">
<meta property="og:url" content="${SITE}/blog/${fil}">
<meta property="og:title" content="Calibration post">
<meta property="og:site_name" content="Computer MCP">
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: 'Calibration post', datePublished: '2026-09-18', dateModified: '2026-09-18',
  author: { '@type': 'Organization', name: 'Agent360', url: 'https://agent360.dk' }, publisher: { '@type': 'Organization', name: 'Agent360', url: 'https://agent360.dk' },
  about: { '@type': 'SoftwareApplication', name: 'Computer MCP', url: `${SITE}/` }, isPartOf: { '@type': 'Blog', url: `${SITE}/blog/` }, mainEntityOfPage: `${SITE}/blog/${fil}` })}</script>
</head><body><a href="/">Computer MCP</a><p>Computer MCP is measured.</p></body></html>`;
    if (blogFejl(fil, god, null).length) kal.push(`blog: et korrekt indlæg bliver afvist (${blogFejl(fil, god, null)[0]})`);
    const mut = [
      ['titel uden brand', s => s.replace(' &middot; Computer MCP</title>', '</title>')],
      ['mangler og:site_name', s => s.replace('<meta property="og:site_name" content="Computer MCP">', '')],
      ['mangler about', s => s.replace('"about":', '"om":')],
      ['mangler isPartOf', s => s.replace('"isPartOf":', '"del":')],
      ['publisher uden url', s => s.replace('"publisher":{"@type":"Organization","name":"Agent360","url":"https://agent360.dk"}', '"publisher":{"@type":"Organization","name":"Agent360"}')],
      ['gammelt org-navn', s => s.replace('<p>', '<p>Agent360dk ')],
      ['relativ tid', s => s.replace('<p>', '<p>Measured 3 months ago. ')],
      ['dødt link', s => s.replace('<p>', '<p><a href="/findes-ikke-xyz/">x</a> ')],
    ];
    for (const [navn, g] of mut) { const m = g(god); if (m === god || !blogFejl(fil, m, null).length) kal.push(`blog: «${navn}» fanges ikke`); }
    if (!blogFejl(fil, god, '#software').length) kal.push('blog: forsidens @id kræves ikke af about');
    const medId = god.replace('"about":{"@type":"SoftwareApplication"', `"about":{"@id":"${SITE}/#software","@type":"SoftwareApplication"`);
    if (medId === god || blogFejl(fil, medId, '#software').length) kal.push('blog: about med forsidens @id bliver afvist');
  }

  const god404 = `<!doctype html><html><head><title>Page not found &middot; Computer MCP</title>
<meta name="description" content="That page is not here. These are the pages that do exist on the Computer MCP site.">
<meta name="robots" content="noindex"></head><body><h1>404</h1>
${KERNE.filter(s => filFor(s)).map(s => `<a href="${s}">x</a>`).join('\n')}</body></html>`;
  if (fejl404(god404).length) kal.push(`404: en korrekt side bliver afvist (${fejl404(god404)[0]})`);
  const kerneSide = KERNE.find(s => s !== '/' && filFor(s));
  const mut404 = [
    ['description uden brand', s => s.replace('on the Computer MCP site', 'on the site')],
    ['ikke noindex', s => s.replace('noindex', 'index')],
    ['canonical', s => s.replace('</head>', `<link rel="canonical" href="${SITE}/"></head>`)],
    ['script', s => s.replace('</body>', '<script>1</script></body>')],
    ['mangler en side', s => (kerneSide ? s.replace(`<a href="${kerneSide}">x</a>`, '') : s)],
    ['dødt link', s => s.replace('<h1>', '<a href="/findes-ikke-xyz/">x</a><h1>')],
  ];
  for (const [navn, g] of mut404) { const m = g(god404); if (m === god404 || !fejl404(m).length) kal.push(`404: «${navn}» fanges ikke`); }
}
{
  if (!['changed his mind', 'asked him', 'he presses', 'the owner typed himself', 'in their name'].every((t) => koenFejl(t).length)) kal.push('køn: et kønnet ord fanges ikke');
  if (koenFejl('changed their mind · her/postbud · the owner · /on (his|her|their|x)/').length) kal.push('køn: lovlig tekst fanges');
  if (!dobbeltEjer("the owner's stop - said as the owner's").length || dobbeltEjer("the owner's stop. It is the owner's.").length) kal.push('køn: dobbelt «the owner\'s»');
  if (linjeFejl('x\n'.repeat(TOOLS_LINJER)).length || !linjeFejl('x\n'.repeat(TOOLS_LINJER + 1)).length) kal.push('køn: linjetællingen');
}
if (kal.length) {
  console.log('OPSÆTNING: prøvens egen kalibrering svigter (en vagt kan ikke bevise noget):');
  for (const k of kal) console.log(`  - ${k}`);
  process.exit(2);
}

// ---------- selve målingen ----------
const roed = [];
let antalOk = 0;
function rapporter(side, fejl) {
  if (!fejl.length) { antalOk++; console.log(`OK   ${side}`); return; }
  for (const e of fejl) { roed.push(`${side}: ${e}`); console.log(`RØD: ${side} - ${e}`); }
}

const pkg = JSON.parse(readFileSync(join(ROOT, 'mcp-server', 'package.json'), 'utf8'));
const sj = laes('server.json');
rapporter('server.json', sj === null ? ['filen findes ikke'] : serverFejl(sj, pkg.mcpName));

const titler = [];
for (const fil of FIL_BLOG) {
  const html = laes(`docs/blog/${fil}`);
  rapporter(`docs/blog/${fil}`, html === null ? ['filen findes ikke'] : blogFejl(fil, html, forsideId()));
  if (html !== null) titler.push(titel(html));
}
if (titler.length === 2 && titler[0] === titler[1]) rapporter('de to blogindlæg', ['de har samme <title> (én ejer pr. søgeterm)']);

const h404 = laes('docs/404.html');
rapporter('docs/404.html', h404 === null ? ['filen findes ikke'] : fejl404(h404));

const remoteFiler = [
  ...readdirSync(join(ROOT, 'test')).filter((f) => /^remote-.*\.mjs$/.test(f)).map((f) => `test/${f}`),
  ...readdirSync(join(ROOT, 'mcp-server', 'remote')).filter((f) => f.endsWith('.js')).map((f) => `mcp-server/remote/${f}`),
  'mcp-server/remote/PROTOCOL.md',
];
rapporter(`kønsneutrale ord i ${remoteFiler.length} remote-filer`, remoteFiler.flatMap((f) => { const t = laes(f); return t === null ? [`${f} findes ikke`] : koenFejl(t).map((e) => `${f} ${e}`); }));
rapporter('mcp-server/remote/overview.js («the owner\'s» én gang pr. sætning)', dobbeltEjer(laes('mcp-server/remote/overview.js') || ''));
rapporter(`mcp-server/remote/tools.js (${TOOLS_LINJER} linjer)`, linjeFejl(laes('mcp-server/remote/tools.js') || ''));

console.log(`\n${antalOk} i orden · ${roed.length} rød${roed.length === 1 ? '' : 'e'}`);
process.exit(roed.length ? 1 : 0);
