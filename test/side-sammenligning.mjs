#!/usr/bin/env node
// D44 (planens E4): fem sammenligningssider paa computermcp.dev, hver med datoerede, kildebundne paastande om andre projekter.
//   docs/compare/skydive-alternative/index.html   docs/compare/peekaboo/index.html   docs/compare/best-macos-mcp-servers/index.html
//   docs/compare/codex-computer-use/index.html    docs/compare/claude-computer-use/index.html
//
// Kør:  node test/side-sammenligning.mjs        (kun Node's indbyggede moduler, intet net, intet vindue, skriver intet)
// Exit: 0 = GRØN · 1 = RØD (linjerne «RØD: ...» siger præcis hvad der mangler) · 2 = opsætning/selvtest
//
// Hvad der måles (kun denne dels egen leverance, de fem sider):
//  1. head      title 25-60 tegn med sidens søgeord, meta description 120-155, canonical, og:/twitter: ens med title/description,
//               gyldig JSON-LD (BreadcrumbList, TechArticle med gyldige datoer, FAQPage 3-6 spørgsmål der er ordret de synlige).
//  2. design    præcis ét <link rel=stylesheet href=/assets/site.css>, kun en lille egen <style> (ingen :root/header/footer-regler),
//               ren HTML-topbjælke og -bund (ens på alle fem; links, som docs/assets/nav.html har, og siderne ikke har, giver kun ADVARSEL),
//               intet script ud over JSON-LD (og /assets/site.js med defer, hvis siden vælger at linke den). D41's filer behøver IKKE findes.
//  3. evidens   hver <table> har <caption> med «measured 22 December 2026»; hver række i table.competitors har et https-kildelink og datoen;
//               hver <section data-competitor> har datoen og mindst ét eksternt kildelink; hvert afsnit uden for dem, der nævner
//               et andet projekt, har en absolut dato; eksterne links kun til de kilder, FAKTA.md har målt.
//  4. ærlighed  ingen relative tider, ingen ikke-udgivet-løfter (Remote, Terminal, panelet, 0.5.0), ingen Windows/Linux-løfter for
//               Computer MCP, ingen ydelses-sammenligning, kun tilladte versionsnumre og værktøjstal, ingen stjernetal, ingen trackere.
//  5. ingen film filmblokken er C4's (chattens afgørelse 22/12-2026 ca. 01.3x, W2a, som for installationssiderne i
//               side-installsider.mjs): klippene findes ikke endnu, så siderne må ikke have <video>/<audio>/<source>/<track>,
//               poster= eller link/src til /film/ eller en MP4-, WebM- eller VTT-fil. Når C4 lander, gendannes filmblokkene og den
//               gamle kontrol fra f497d67 (feltet «klip» i SIDER siger, hvilket klip hver side skal have).
//  6. links     interne links/billeder peger på filer, der findes (kun egne fem + eksisterende sider); #-ankre findes; de fem sider
//               linker til hinanden og til /compare/; intet target=_blank.
//  7. selvtest  når siderne er grønne, ændres de i hukommelsen på 14 måder, og hver ændring skal gøre prøven rød.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DOCS = join(ROOT, 'docs');
if (!existsSync(DOCS)) { console.error('OPSÆTNING: docs/ findes ikke under ' + ROOT); process.exit(2); }

const SITE = 'https://computermcp.dev';
const MAALT = 'measured 22 December 2026';
const MAALEDAG = '2026-12-22';
// vores egen raekke dateres med udgivelsesdagen (tools/set-release-date.sh udfylder den), de andres med maaledagen.
const VORES_DATO = 'measured 26 December 2026';
const MAANEDER = 'January|February|March|April|May|June|July|August|September|October|November|December';
const DATO_RE = new RegExp('\\b\\d{1,2} (?:' + MAANEDER + ') 20\\d\\d\\b');
const VERSIONER = new Set(['0.5.0', '4.10.0', '1.1.7', '0.5.1', '0.1.0', '0.4.7', '1.3.0', '0.2.0', '0.6.3', '2.1.336']);
const VAERKTOEJSTAL = new Set([32, 19, 10, 5, 2]);

// kilderne FAKTA.md har målt; andre eksterne links er umålte påstande
const EKSTERN_OK = [
  /^https:\/\/github\.com\/agent360dev(\/|$)/, /^https:\/\/www\.npmjs\.com\/package\/@agent360\/computer-mcp$/,
  /^https:\/\/agent360\.dk\/?$/, /^https:\/\/browsermcp\.dev\/?$/, /^https:\/\/gustavlouv\.com\/?$/,
  /^https:\/\/learn\.chatgpt\.com\/docs\/(features\/skydive|computer-use)$/,
  /^https:\/\/techcrunch\.com\/2026\/12\/14\/openais-skydive-offers-high-speed-voice-controlled-computer-use\/$/,
  /^https:\/\/github\.com\/(ThinkFlowLab\/openSkydive|Valen-Team\/open-skydive)$/,
  /^https:\/\/github\.com\/openclaw\/Peekaboo(\/|$)/, /^https:\/\/www\.npmjs\.com\/package\/@steipete\/peekaboo$/,
  /^https:\/\/github\.com\/iFurySt\/open-computer-use$/, /^https:\/\/www\.npmjs\.com\/package\/open-computer-use$/,
  /^https:\/\/github\.com\/CursorTouch\/MacOS-MCP$/, /^https:\/\/pypi\.org\/project\/macos-mcp\/$/,
  /^https:\/\/github\.com\/mediar-ai\/mcp-server-macos-use$/, /^https:\/\/github\.com\/ashwwwin\/automation-mcp$/,
  /^https:\/\/github\.com\/steipete\/macos-automator-mcp$/, /^https:\/\/www\.npmjs\.com\/package\/@steipete\/macos-automator-mcp$/,
  /^https:\/\/github\.com\/JonathanRReed\/Apple-MCPs$/, /^https:\/\/pypi\.org\/project\/apple-tools-mcp\/$/,
  /^https:\/\/openai\.com\/index\/codex-for-almost-everything\/$/,
  /^https:\/\/code\.claude\.com\/docs\/en\/(computer-use|desktop)$/,
];

// ---------------------------------------------------------------- de fem sider
const SIDER = [
  { slug: 'skydive-alternative', klip: 'klip-porte', navne: /Skydive/i, h1: /Skydive/i,
    titel: [/Skydive/, /open source/i], minSektioner: 2, minRaekker: 5,
    krav: [
      [/macOS 26/, 'Skydive kræver macOS 26 (doc, læst 22. december)'], [/14 December 2026/, 'Skydives udgivelsesdato 14 December 2026'],
      [/Apache-2\.0/, 'klonernes licens Apache-2.0'], [/not benchmarked|have not (tried|tested)|did not (try|test)/i, 'at vi ikke har prøvet klonerne'],
      [/MCP server/i, 'at Computer MCP er en MCP-server'], [/no model|no own model|does not include a model/i, 'at Computer MCP ikke har en egen model'],
    ],
    links: ['https://learn.chatgpt.com/docs/features/skydive', 'https://github.com/ThinkFlowLab/openSkydive', 'https://github.com/Valen-Team/open-skydive',
      'https://techcrunch.com/2026/12/14/openais-skydive-offers-high-speed-voice-controlled-computer-use/'],
    ydelse: /\b(faster|slower|quicker|latency|accurate|accuracy|outperform\w*|beats|better|worse|speed)\b/i },
  { slug: 'peekaboo', klip: 'klip-baggrund', navne: /Peekaboo/i, h1: /Peekaboo/i,
    titel: [/Peekaboo/, /alternative/i], minSektioner: 1, minRaekker: 5,
    krav: [[/4\.10\.0/, 'Peekaboos udgivne version 4.10.0'], [/macOS 15/, 'Peekaboo kræver macOS 15'], [/Node\.js 22/, 'Peekaboo-pakken kræver Node.js 22'],
      [/MIT/, 'licensen MIT'], [/README/, 'at påstandene står i README (fravær skrives «not described in the README»)']],
    links: ['https://github.com/openclaw/Peekaboo', 'https://www.npmjs.com/package/@steipete/peekaboo'] },
  { slug: 'best-macos-mcp-servers', klip: 'klip-ti-agenter', navne: /Peekaboo|open-computer-use|MacOS-MCP|macos-mcp|mcp-server-macos-use|automation-mcp|macos-automator-mcp|Apple-MCPs/i,
    h1: /macOS MCP servers?/i, titel: [/macOS MCP server/i, /best/i], minSektioner: 3, minRaekker: 8,
    krav: [[/archived/i, 'at macos-automator-mcp er arkiveret'], [/19 tools|19 tool/i, 'automation-mcps 19 værktøjer'], [/10 tools|10 tool/i, 'CursorTouchs 10 værktøjer'],
      [/32 tools/i, 'Computer MCPs 32 værktøjer (v0.5.0)'], [/telemetry/i, 'CursorTouchs telemetri-indstilling'], [/one choice|one of|not the only|pick another|use another/i, 'at Computer MCP kun er ét valg blandt flere']],
    links: ['https://github.com/openclaw/Peekaboo', 'https://github.com/iFurySt/open-computer-use', 'https://github.com/CursorTouch/MacOS-MCP',
      'https://github.com/mediar-ai/mcp-server-macos-use', 'https://github.com/ashwwwin/automation-mcp', 'https://github.com/steipete/macos-automator-mcp',
      'https://github.com/JonathanRReed/Apple-MCPs'] },
  { slug: 'codex-computer-use', klip: 'klip-baggrund', navne: /Codex/i, h1: /Codex/i,
    titel: [/Codex/, /computer use/i, /alternative/i], minSektioner: 2, minRaekker: 5,
    krav: [[/16 April 2026/, 'Codex Computer Use udkom 16 April 2026'], [/Always allow/, 'Codex-dokumentationens «Always allow»'], [/Screen Recording/, 'tilladelsen Screen Recording'],
      [/Accessibility/, 'tilladelsen Accessibility'], [/\/docs\/install-codex\//, 'sidens link til /docs/install-codex/ (kontrolleres også som internt link)']],
    links: ['https://openai.com/index/codex-for-almost-everything/', 'https://learn.chatgpt.com/docs/computer-use'] },
  { slug: 'claude-computer-use', klip: 'klip-porte', navne: /Claude/i, h1: /Claude/i,
    titel: [/Claude/, /computer use/i, /MCP/], minSektioner: 2, minRaekker: 5,
    krav: [[/macOS 14/, 'Claude Code computer use kræver macOS 14'], [/one session/i, 'Claudes lås: kun én session ad gangen'], [/no session lock/i, 'at Computer MCP ikke har en sessionslås (README v0.5.0)'],
      [/Pro, Max, and Ultra|Pro, Max and Ultra/, 'Claudes planer Pro, Max og Ultra'], [/claude mcp add computer -- npx -y @agent360\/computer-mcp/, 'installationskommandoen til Claude Code']],
    links: ['https://code.claude.com/docs/en/computer-use', 'https://code.claude.com/docs/en/desktop'] },
];

// ---------------------------------------------------------------- hjælpere
const ADVARSLER = new Set();
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', hellip: '...', mdash: '-', ndash: '-', middot: '·', times: 'x' };
const afkod = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const ws = (s) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
const udenKommentarer = (h) => h.replace(/<!--[\s\S]*?-->/g, '');
const udenScriptStil = (h) => h.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ');
const BLOK = /<\/?(p|div|li|ul|ol|tr|td|th|table|thead|tbody|caption|h[1-6]|section|details|summary|figure|figcaption|header|footer|main|nav|br|dd|dt|dl|article|aside|video|source|blockquote|pre)\b[^>]*>/gi;
const synlig = (h) => ws(afkod(udenScriptStil(udenKommentarer(h)).replace(BLOK, ' ').replace(/<[^>]+>/g, '')));
const stram = (h) => ws(afkod(h.replace(/<[^>]+>/g, '')));
const ATTR = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
function attrs(tag) {
  const a = {}; const inde = tag.replace(/^<[a-zA-Z0-9]+/, '').replace(/\/?>$/, '');
  for (const m of inde.matchAll(ATTR)) a[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return a;
}
const TAG = (navn) => new RegExp('<' + navn + '\\b(?:[^>"\']|"[^"]*"|\'[^\']*\')*>', 'gi');
const tags = (h, navn) => [...h.matchAll(TAG(navn))].map((m) => ({ raa: m[0], a: attrs(m[0]), i: m.index }));
const hrefsAf = (h) => tags(udenKommentarer(h), 'a').map((t) => t.a.href).filter((x) => x !== undefined);
const lukket = (h, navn, rod = false) => [...h.matchAll(new RegExp('<' + navn + '\\b((?:[^>"\']|"[^"]*"|\'[^\']*\')*)>([\\s\\S]*?)</' + navn + '>', 'gi'))]
  .map((m) => ({ raa: m[0], aTag: attrs('<' + navn + m[1] + '>'), inde: m[2], i: m.index }));
const gyldigDato = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const imorgen = () => new Date(Date.now() + 86400000 * 1.5).toISOString().slice(0, 10);

// et internt link -> fil i docs/ (null hvis eksternt)
function internFil(fraUrl, href) {
  if (/^(mailto:|tel:|javascript:|data:)/i.test(href)) return null;
  const abs = href.match(/^https?:\/\/(?:www\.)?computermcp\.dev(\/.*)?$/i);
  if (/^(https?:)?\/\//i.test(href) && !abs) return null;
  if (abs) href = abs[1] || '/';
  const [sti, hash = ''] = href.split('#'); const ren = sti.split('?')[0];
  if (!ren) return { rel: null, hash };
  const a = ren.startsWith('/') ? posix.normalize(ren) : posix.normalize(posix.join(posix.dirname(fraUrl), ren));
  let rel = a.replace(/^\//, '');
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  else if (existsSync(join(DOCS, rel)) && statSync(join(DOCS, rel)).isDirectory()) rel += '/index.html';
  return { rel, hash };
}
const FRITAGET_FIL = (rel) => /^assets\/site\.(css|js)$/.test(rel); // D41 ejer dem

// ---------------------------------------------------------------- kontrol af én side (ren funktion: html ind, fund ud)
function kontrolSide(s, html) {
  const f = []; const roed = (hvad) => f.push(hvad);
  const url = '/compare/' + s.slug + '/'; const kanon = SITE + url;
  const hd = (html.match(/<head\b[\s\S]*?<\/head>/i) || [''])[0];
  const krop = html.slice(Math.max(0, html.search(/<body\b/i)));
  const mainH = (html.match(/<main\b[\s\S]*?<\/main>/i) || [''])[0];
  if (html.length < 6000 || html.length > 120000) roed(`siden er ${html.length} tegn (6.000-120.000 forventes)`);
  if (!/<html\b[^>]*\slang="en"/i.test(html)) roed('<html lang="en"> mangler');

  // ---- 1. head
  const titler = [...hd.matchAll(/<title>([\s\S]*?)<\/title>/gi)].map((m) => ws(afkod(m[1])));
  if (titler.length !== 1) roed(`head: ${titler.length} <title> (præcis 1)`);
  const titel = titler[0] || '';
  if (titel.length < 25 || titel.length > 60) roed(`head: title er ${titel.length} tegn (25-60): «${titel}»`);
  for (const re of s.titel) if (!re.test(titel)) roed(`head: title mangler ${re}: «${titel}»`);
  const meta = (k, v) => tags(hd, 'meta').filter((t) => (t.a[k] || '').toLowerCase() === v);
  const mv = (k, v) => { const m = meta(k, v); return m.length === 1 ? ws(afkod(m[0].a.content ?? '')) : null; };
  const beskr = mv('name', 'description');
  if (beskr === null) roed('head: præcis én meta description mangler');
  else if (beskr.length < 120 || beskr.length > 155) roed(`head: meta description er ${beskr.length} tegn (120-155)`);
  const kan = tags(hd, 'link').filter((t) => (t.a.rel || '').toLowerCase() === 'canonical');
  if (kan.length !== 1 || kan[0].a.href !== kanon) roed(`head: canonical skal være præcis ${kanon}`);
  if (mv('property', 'og:type') !== 'article') roed('head: og:type skal være article');
  if (mv('property', 'og:title') !== titel) roed('head: og:title skal være samme tekst som <title>');
  if (beskr !== null && mv('property', 'og:description') !== beskr) roed('head: og:description skal være samme tekst som meta description');
  if (mv('property', 'og:url') !== kanon) roed('head: og:url skal være ' + kanon);
  const ogImg = mv('property', 'og:image');
  if (!ogImg || !ogImg.startsWith(SITE + '/') || !existsSync(join(DOCS, ogImg.slice(SITE.length + 1)))) roed('head: og:image skal være en https://computermcp.dev/-adresse til en fil, der findes');
  if (mv('name', 'twitter:card') !== 'summary_large_image') roed('head: twitter:card skal være summary_large_image');
  if (mv('name', 'twitter:title') !== titel) roed('head: twitter:title skal være samme tekst som <title>');
  if (beskr !== null && mv('name', 'twitter:description') !== beskr) roed('head: twitter:description skal være samme tekst som meta description');
  if (!mv('name', 'twitter:image')) roed('head: twitter:image mangler');
  if (!/width=device-width/.test(mv('name', 'viewport') || '')) roed('head: viewport mangler');
  const h1er = lukket(mainH, 'h1');
  if (h1er.length !== 1) roed(`struktur: ${h1er.length} <h1> i <main> (præcis 1)`);
  else if (!s.h1.test(stram(h1er[0].inde))) roed(`struktur: <h1> nævner ikke ${s.h1}: «${stram(h1er[0].inde)}»`);

  // ---- 2. design, struktur, scripts
  const css = tags(hd, 'link').filter((t) => (t.a.rel || '').toLowerCase() === 'stylesheet' && /^\/assets\/site\.css(\?.*)?$/.test(t.a.href || ''));
  if (css.length !== 1) roed(`design: præcis ét <link rel="stylesheet" href="/assets/site.css"> i <head> (fandt ${css.length})`);
  const stile = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1].replace(/\/\*[\s\S]*?\*\//g, ''));
  const stilTegn = stile.join('').length;
  if (stilTegn > 6000) roed(`design: egen <style> er ${stilTegn} tegn (højst 6.000; det fælles design hører til i /assets/site.css)`);
  for (const c of stile) for (const [re, hvad] of [[/:root\b/, ':root'], [/--(desk|surface|surface-2|ink|muted|rule|rule-soft|blue|orange|green|red|sans|mono)\s*:/, 'token-definition'],
    [/(^|[\s,}{>+~])(header|footer)(?![-\w])/, 'header/footer-regel'], [/(^|[\s,}{>+~])\.(top|brand)(?![-\w])/, '.top/.brand-regel'], [/(^|[\s,}{;])(html|body|\*)\s*[{,]/, 'html/body/*-regel']])
    if (re.test(c)) roed('design: egen <style> har ' + hvad + ' (kommer fra /assets/site.css)');
  const scripts = tags(html, 'script');
  for (const t of scripts) {
    const ld = /ld\+json/i.test(t.a.type || ''); const sj = /^\/assets\/site\.js(\?[^#]*)?$/.test(t.a.src || '');
    if (!ld && !sj) roed('scripts: kun JSON-LD og /assets/site.js må være <script>: ' + t.raa.slice(0, 90));
    if (sj && !('defer' in t.a) && t.a.type !== 'module') roed('scripts: <script src="/assets/site.js"> skal have defer');
  }
  const siteJs = scripts.filter((t) => /^\/assets\/site\.js/.test(t.a.src || ''));
  if (siteJs.length > 1) roed('scripts: /assets/site.js er linket flere gange');
  if (siteJs.length === 0 && existsSync(join(DOCS, 'assets', 'site.js'))) ADVARSLER.add('ADVARSEL (ikke rød): docs/assets/site.js findes, men siderne linker ikke til den; security.html og privacy.html lover, at intet script ud over JSON-LD kører, så siderne står uden script');
  const udenLd = html.replace(/<script\b[^>]*ld\+json[^>]*>[\s\S]*?<\/script>/gi, '');
  if (/\bdocument\.write\b|\binnerHTML\b|insertAdjacentHTML|nav\.html|fetch\s*\(/i.test(udenLd)) roed('scripts: siden henter eller bygger topbjælken med script (nav.html/innerHTML/fetch); den skal stå som ren HTML');
  if (/\son[a-z]+\s*=\s*["']/i.test(udenLd) || /<(iframe|object|embed|form)\b/i.test(udenLd)) roed('scripts: on*-håndterere, iframe, object, embed og form er ikke tilladt');
  if (/googletagmanager|google-analytics|gtag\s*\(|dataLayer|fbq\s*\(|plausible|hotjar|mixpanel|clarity\.ms|doubleclick|matomo|segment\.(com|io)|document\.cookie|set-cookie/i.test(html)) roed('privatliv: tracker, analytics eller cookie fundet');
  const hdr = html.match(/<header\b[\s\S]*?<\/header>/gi) || [], ftr = html.match(/<footer\b[\s\S]*?<\/footer>/gi) || [], mains = html.match(/<main\b[^>]*>[\s\S]*?<\/main>/gi) || [];
  if (hdr.length !== 1) roed('struktur: præcis én <header> (fandt ' + hdr.length + ')');
  if (ftr.length !== 1) roed('struktur: præcis én <footer> (fandt ' + ftr.length + ')');
  if (mains.length !== 1) roed('struktur: præcis én <main> (fandt ' + mains.length + ')');
  else if (!/<main\b[^>]*\sid="main"/i.test(mains[0])) roed('struktur: <main id="main"> (skip-linkets mål)');
  if (hdr.length === 1 && mains.length === 1 && html.indexOf(hdr[0]) > html.indexOf('<main')) roed('struktur: <header> skal stå før <main>');
  if (ftr.length === 1 && mains.length === 1 && html.indexOf(ftr[0]) < html.indexOf('</main>')) roed('struktur: <footer> skal stå efter </main>');
  if (hdr.length === 1 && ftr.length === 1) {
    const hh = hrefsAf(hdr[0]), ff = hrefsAf(ftr[0]);
    if (!/<nav\b/i.test(hdr[0])) roed('nav: <header> har ingen <nav>');
    if (!hh.includes('/')) roed('nav: topbjælken har intet link til forsiden (/)');
    if (hh.length < 5) roed(`nav: topbjælken har ${hh.length} links (mindst 5, i ren HTML)`);
    if (/<script\b/i.test(hdr[0])) roed('nav: topbjælken indeholder et <script>');
    if (ff.length < 3) roed(`nav: bunden har ${ff.length} links (mindst 3)`);
    const navFil = join(DOCS, 'assets', 'nav.html');
    if (existsSync(navFil)) {
      const kraev = [...new Set(hrefsAf(readFileSync(navFil, 'utf8')))].filter((x) => /^(\/|https?:\/\/)/.test(x) && !/[{}<>$]/.test(x));
      const alle = new Set([...hh, ...ff]); const mangler = kraev.filter((x) => !alle.has(x));
      if (mangler.length) ADVARSLER.add('ADVARSEL (ikke rød): topbjælke+bund mangler links, som docs/assets/nav.html nu har: ' + mangler.join(' ') + ' (nav.html kan være udvidet af en senere del)');
    }
  }

  // ---- 3. JSON-LD
  const ldBlokke = [...html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  let noder = []; let ldOk = ldBlokke.length > 0;
  for (const b of ldBlokke) { try { const j = JSON.parse(b); noder.push(...(Array.isArray(j) ? j : (j['@graph'] || [j]))); } catch { ldOk = false; } }
  if (!ldOk) roed('schema: JSON-LD mangler eller er ikke gyldig JSON');
  const typeAf = (n) => [].concat(n['@type'] || []);
  const bc = noder.find((n) => typeAf(n).includes('BreadcrumbList')), art = noder.find((n) => typeAf(n).includes('TechArticle')), faq = noder.find((n) => typeAf(n).includes('FAQPage'));
  if (!bc) roed('schema: BreadcrumbList mangler');
  else { const it = bc.itemListElement || [];
    if (it.length !== 3 || it[0].item !== SITE + '/' || it[1].item !== SITE + '/compare/' || it[2].item !== kanon) roed('schema: BreadcrumbList skal være Computer MCP > Compare > denne side (3 led, rigtige adresser)'); }
  if (!art) roed('schema: TechArticle mangler');
  else {
    if (!art.headline) roed('schema: TechArticle.headline mangler');
    if (beskr !== null && ws(art.description || '') !== beskr) roed('schema: TechArticle.description skal være samme tekst som meta description');
    if (art.url !== kanon) roed('schema: TechArticle.url skal være ' + kanon);
    if (art.inLanguage !== 'en') roed('schema: TechArticle.inLanguage skal være en');
    if (!gyldigDato(art.datePublished) || !gyldigDato(art.dateModified)) roed('schema: datePublished og dateModified skal være gyldige datoer (ÅÅÅÅ-MM-DD)');
    else {
      if (art.dateModified < MAALEDAG) roed(`schema: dateModified ${art.dateModified} ligger før målingen ${MAALEDAG}`);
      if (art.dateModified > imorgen()) roed('schema: dateModified ligger i fremtiden');
      if (art.datePublished > art.dateModified) roed('schema: datePublished ligger efter dateModified');
    }
    const forf = [].concat(art.author || [], art.publisher || []);
    if (!forf.some((o) => o && /Agent360/.test(o.name || '') && /agent360\.dk/.test(o.url || ''))) roed('schema: author/publisher skal være Organization Agent360 (https://agent360.dk)');
  }
  const synligFaq = lukket(mainH, 'details').map((d) => { const q = lukket(d.inde, 'summary')[0]; const p = lukket(d.inde, 'p')[0]; return q && p ? { q: stram(q.inde), a: stram(p.inde) } : null; });
  if (synligFaq.some((x) => x === null)) roed('faq: hver <details> skal have <summary> og et <p> med svaret');
  const sf = synligFaq.filter(Boolean);
  if (sf.length < 3 || sf.length > 6) roed(`faq: ${sf.length} synlige spørgsmål i <details> (3-6)`);
  if (!faq) roed('schema: FAQPage mangler');
  else {
    const ldF = (faq.mainEntity || []).map((q) => ({ q: ws(q.name || ''), a: ws((q.acceptedAnswer || {}).text || '') }));
    if (ldF.length !== sf.length || ldF.some((x, i) => x.q !== sf[i].q || x.a !== sf[i].a)) roed('schema: FAQPage skal være ordret de synlige spørgsmål og svar, i samme rækkefølge');
  }

  // ---- 4. tekst: dato, evidens, ærlighed
  const tekst = synlig(krop);
  const alleStrenge = (o) => (typeof o === 'string' ? [o] : o && typeof o === 'object' ? Object.values(o).flatMap(alleStrenge) : []);
  const tilRel = [tekst, titel, beskr || '', ...noder.flatMap(alleStrenge)].join(' \n ');
  const REL = /\b(months?|weeks?|days?|years?|hours?|minutes?)\s+ago\b|\blast (week|month|year|quarter|summer|winter|spring|autumn|fall)\b|\bthis (week|month|year)\b|\bnext (week|month|year)\b|\brecent(ly)?\b|\byesterday\b|\btoday\b|\btomorrow\b|\bcurrently\b|\bnowadays\b|\bat the moment\b|\bright now\b|\bthese days\b|\blately\b|\bso far\b/i;
  const r = tilRel.match(REL); if (r) roed(`tid: relativ tidsangivelse «${r[0]}» (brug «${MAALT}» eller en absolut dato)`);
  const UDGIVET = /not (yet )?released|coming soon|will be (released|available|added)|upcoming|is planned|are planned|roadmap|Computer MCP,? (version )?0\.5\.[1-9]|0\.6\.0|\bRemote (mode|control|tool|tools|session|sessions|from)\b|Computer MCP Remote|computer-mcp-remote|from your phone|Terminal (tool|mode)|menu-bar panel|\bpanel\b|star card|welcome film|call overview|klip-(remote|terminal|panel)/i;
  // 23/12-2026 (CMCP): menuens link til /remote/ staar paa alle sider fra 0.5.0; kun netop det link er undtaget.
  const tilUdgivet = [synlig(krop.split('<a href="/remote/">Computer MCP Remote</a>').join('')), titel, beskr || '', ...noder.flatMap(alleStrenge)].join(' \n ');
  const u = tilUdgivet.match(UDGIVET); if (u) roed(`udgivet: «${u[0]}» lover noget, der ikke er udgivet (kun Computer MCP ${'0.5.0'})`);
  if (/\bnot released yet\b|\(not released/i.test(tekst)) roed('udgivet: «(not released yet)» må aldrig stå på en side');
  for (const sæt of tekst.split(/(?<=[.!?])\s+/)) if (/Computer MCP/.test(sæt) && /\b(Windows|Linux)\b/.test(sæt) && !/\b(not|only|no|never|n't|without|doesn't|isn't)\b/i.test(sæt))
    roed('udgivet: Computer MCP og Windows/Linux uden «only/not»: «' + sæt.slice(0, 110) + '»');
  const ver = [...new Set(tekst.match(/\b\d+\.\d+\.\d+\b/g) || [])].filter((v) => !VERSIONER.has(v));
  if (ver.length) roed('tal: versionsnumre, som FAKTA.md ikke har målt: ' + ver.join(', '));
  const tal = [...tekst.matchAll(/\b(\d+)\s+(?:MCP\s+)?tools?\b/gi)].map((m) => +m[1]).filter((n) => !VAERKTOEJSTAL.has(n));
  if (tal.length) roed('tal: værktøjstal, som FAKTA.md ikke har målt: ' + tal.join(', '));
  if (/\d[\d,.]*\s*(k\s+)?(GitHub\s+)?stars\b|\bstargazers\b/i.test(tekst)) roed('tal: stjernetal er popularitet, ikke noget, vi kan verificere; udelad dem');
  const generel = /\b(outperform\w*|better than|worse than|faster than|slower than|more accurate|less accurate|best-in-class|the fastest|most accurate)\b/i.exec(tekst);
  if (generel) roed(`tone: ydelses-/rangordens-påstand «${generel[0]}» (vi har ikke målt andre; sammenlign kun, hvad der kan kontrolleres)`);
  if (s.ydelse) { const y = s.ydelse.exec(tekst.replace(/have not benchmarked|not benchmarked/gi, '')); if (y) roed(`tone: siden må ikke sige noget om ydelse: «${y[0]}»`); }

  const disclosure = /made by Agent360/i.test(tekst) && /not benchmarked|have not benchmarked|did not benchmark/i.test(tekst);
  if (!disclosure) roed('ærlighed: siden skal sige, at Computer MCP er lavet af Agent360, som skrev siden, og at vi ikke har målt de andre (benchmarked)');
  if (!/\b0\.5\.0\b/.test(tekst)) roed('indhold: siden skal binde sine påstande om Computer MCP til den udgivne version 0.5.0 (npm latest, målt 22 December 2026)');
  const taet = tekst.replace(/\s/g, '');
  if (!taet.includes('@agent360/computer-mcp')) roed('indhold: installationskommandoen med @agent360/computer-mcp mangler');
  for (const [re, hvad] of s.krav) if (!re.test(tekst) && !re.test(html)) roed('indhold: mangler ' + hvad);
  const hreferHele = hrefsAf(mainH);
  for (const l of s.links) if (!hreferHele.includes(l)) roed('kilde: siden skal linke til ' + l);

  // sektioner med et andet projekt, tabeller, datoer
  const sektioner = lukket(mainH, 'section').filter((x) => 'data-competitor' in x.aTag);
  if (sektioner.length < s.minSektioner) roed(`evidens: ${sektioner.length} <section data-competitor="..."> (mindst ${s.minSektioner})`);
  for (const sek of sektioner) {
    const navn = sek.aTag['data-competitor'] || '?'; const t = synlig(sek.inde);
    if (!t.includes(MAALT)) roed(`evidens: sektionen «${navn}» har ikke «${MAALT}» i den synlige tekst`);
    if (!hrefsAf(sek.inde).some((h) => /^https:\/\//.test(h) && !/computermcp\.dev|agent360dev/.test(h))) roed(`evidens: sektionen «${navn}» har intet eksternt kildelink (https)`);
  }
  const tabeller = lukket(mainH, 'table');
  if (tabeller.length < 1) roed('evidens: siden har ingen <table>');
  let raekker = 0;
  for (const tb of tabeller) {
    const cap = lukket(tb.inde, 'caption')[0];
    if (!cap || !stram(cap.inde).includes(MAALT)) roed('evidens: hver <table> skal have <caption> med «' + MAALT + '»');
    if (/\bcompetitors\b/.test(tb.aTag.class || '')) for (const rk of lukket(tb.inde, 'tr')) {
      if (!/<td\b/i.test(rk.inde)) continue; raekker++;
      const navnRk = stram(rk.inde).slice(0, 40);
      const dato = /<th\b[^>]*>\s*Computer MCP\s*</.test(rk.inde) ? VORES_DATO : MAALT;
      if (!stram(rk.inde).includes(dato)) roed(`evidens: rækken «${navnRk}» i table.competitors har ikke «${dato}»`);
      if (!hrefsAf(rk.inde).some((h) => /^https:\/\//.test(h))) roed(`evidens: rækken «${navnRk}» i table.competitors har intet https-kildelink`);
    }
  }
  if (raekker < s.minRaekker) roed(`evidens: ${raekker} rækker i table.competitors (mindst ${s.minRaekker})`);
  // blokke uden for sektionerne, som nævner et andet projekt, skal have en absolut dato
  // 22/12 (S5): sektionerne tages ud af den RAA tekst, foer kommentarer fjernes - ellers matcher «sek.raa» ikke, naar en sektion har en
  // kommentar indeni (markoererne <!-- andres-tal --> om andre produkters tal), og hele sektionen laa tilbage som «uden for sektionerne».
  let uden = mainH;
  for (const sek of sektioner) uden = uden.replace(sek.raa, ' ');
  uden = udenKommentarer(uden);
  uden = uden.replace(/<nav\b[\s\S]*?<\/nav>/gi, ' ').replace(/<ol\b[^>]*class="[^"]*toc[^"]*"[\s\S]*?<\/ol>/gi, ' ').replace(/<table\b[\s\S]*?<\/table>/gi, ' ');
  for (const tag of ['p', 'li', 'dd', 'figcaption', 'blockquote']) for (const b of lukket(uden, tag)) {
    if (/\bcrumb\b/.test(b.aTag.class || '')) continue;
    const t = stram(b.inde.replace(/<video\b[\s\S]*?<\/video>/gi, ' '));
    if (s.navne.test(t) && !DATO_RE.test(t)) roed(`evidens: afsnit nævner et andet projekt uden en absolut dato («${MAALT}»): «${t.slice(0, 90)}»`);
  }
  if (s.slug === 'peekaboo') for (const b of [...lukket(mainH, 'p'), ...lukket(mainH, 'li'), ...lukket(mainH, 'tr')]) {
    const t = stram(b.inde); if (/Peekaboo/i.test(t) && /\b\d+\s+(MCP\s+)?tools?\b/i.test(t) && !/Computer MCP/.test(t.replace(/Peekaboo[^.]*/gi, ''))) roed('tal: Peekaboo publicerer intet værktøjstal; skriv ikke et: «' + t.slice(0, 90) + '»');
  }
  const loses = html.match(/id="where-it-loses"[^>]*>([\s\S]*?)(?=<h2\b|<\/section>)/i);
  if (!loses || (loses[1].match(/<li\b/gi) || []).length < 2) roed('ærlighed: id="where-it-loses" med mindst 2 punkter om, hvor Computer MCP er det forkerte valg, mangler');
  if ((lukket(mainH, 'h2').length) < 4) roed('struktur: mindst 4 <h2> i <main>');

  // ---- 5. ingen film (C4 ejer filmblokken; mønstret fra side-installsider.mjs afsnit 9)
  const renH = udenKommentarer(html);
  const filmTags = [...renH.matchAll(/<(video|audio|source|track)\b/gi)].map((m) => m[1].toLowerCase());
  if (filmTags.length || /\sposter\s*=/i.test(renH)) roed('film: ingen <video>, <audio>, <source> eller <track> og intet poster= før C4 (fandt ' + (filmTags.map((n) => '<' + n + '>').join(', ') || 'poster=') + ')');
  const filmLink = [...renH.matchAll(/\b(?:href|src|srcset|data-src|poster|content|contentUrl|embedUrl|thumbnailUrl)\s*=\s*"([^"]*)"|"(?:contentUrl|embedUrl|thumbnailUrl)"\s*:\s*"([^"]*)"/gi)]
    .map((m) => afkod(m[1] ?? m[2] ?? '').trim()).filter((u) => /(^|\/|https?:\/\/[^/]+\/)film\//i.test(u) || /\.(mp4|webm|m4v|mov|vtt)([?#]|$)/i.test(u));
  if (filmLink.length) roed('film: intet link eller src til /film/ eller en MP4-, WebM- eller VTT-fil før C4: ' + filmLink.slice(0, 3).join(', '));

  // ---- 6. links
  const krav = new Set();
  for (const t of [...tags(udenKommentarer(html), 'a'), ...tags(udenKommentarer(html), 'link'), ...tags(udenKommentarer(html), 'img'), ...tags(udenKommentarer(html), 'source'), ...tags(udenKommentarer(html), 'video')]) {
    for (const k of ['href', 'src', 'poster']) if (t.a[k] !== undefined && !(/^<link/i.test(t.raa) && /canonical|alternate/i.test(t.a.rel || ''))) krav.add(t.a[k]);
    if (/^<a\b/i.test(t.raa) && /_blank/i.test(t.a.target || '')) roed('links: ingen target="_blank" (links åbner i samme fane): ' + (t.a.href || ''));
  }
  const ider = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const duplId = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]).filter((x, i, a) => a.indexOf(x) !== i);
  if (duplId.length) roed('links: id optræder to gange: ' + [...new Set(duplId)].join(', '));
  const brudt = [], ekstern = [];
  for (const h of krav) {
    if (/^https?:\/\//i.test(h) && !/^https?:\/\/(www\.)?computermcp\.dev(\/|$)/i.test(h)) { if (!EKSTERN_OK.some((re) => re.test(h)) && !/^https:\/\/(www\.)?computermcp\.dev/.test(h)) ekstern.push(h); continue; }
    if (h.startsWith('#')) { if (!ider.has(h.slice(1))) brudt.push(h); continue; }
    const i = internFil(url, h); if (!i) continue;
    if (i.rel === null) continue;
    if (!existsSync(join(DOCS, i.rel)) && !FRITAGET_FIL(i.rel)) brudt.push(h);
    else if (i.hash && existsSync(join(DOCS, i.rel)) && i.rel === 'compare/' + s.slug + '/index.html' && !ider.has(i.hash)) brudt.push(h);
  }
  if (brudt.length) roed('links: peger på filer eller ankre, der ikke findes: ' + brudt.join(', '));
  if (ekstern.length) roed('links: eksterne adresser FAKTA.md ikke har målt (kun målte kilder må linkes): ' + ekstern.join(', '));
  const hAlle = new Set(hrefsAf(html));
  if (!hAlle.has('/compare/')) roed('links: link til /compare/ mangler');
  for (const o of SIDER) if (o.slug !== s.slug && !hAlle.has('/compare/' + o.slug + '/')) roed(`links: link til søsterside /compare/${o.slug}/ mangler (de fem sider linker til hinanden)`);
  if (!hAlle.has('/security.html')) roed('links: link til /security.html mangler (gates og log er det, Computer MCP står for)');
  return f;
}

// ---------------------------------------------------------------- kontrol på tværs af de fem sider
const norm = (b) => ws(b.replace(/\saria-current\s*=\s*("[^"]*"|'[^']*')/gi, '').replace(/>\s+</g, '><'));
function kontrolAlle(sider) {
  const f = []; const hdrs = {}, ftrs = {};
  for (const [slug, html] of Object.entries(sider)) {
    hdrs[slug] = norm((html.match(/<header\b[\s\S]*?<\/header>/i) || [''])[0]); ftrs[slug] = norm((html.match(/<footer\b[\s\S]*?<\/footer>/i) || [''])[0]);
  }
  const a = Object.keys(sider)[0];
  for (const slug of Object.keys(sider)) {
    if (hdrs[slug] !== hdrs[a]) f.push([slug, 'nav: topbjælken er ikke ens med ' + a + ' (samme <header> på alle fem)']);
    if (ftrs[slug] !== ftrs[a]) f.push([slug, 'nav: bunden er ikke ens med ' + a + ' (samme <footer> på alle fem)']);
  }
  const titler = new Map();
  for (const [slug, html] of Object.entries(sider)) { const t = ((html.match(/<title>([\s\S]*?)<\/title>/i) || [, ''])[1] || '').trim(); (titler.get(t) || titler.set(t, []).get(t)).push(slug); }
  for (const [t, l] of titler) if (l.length > 1) f.push([l.join('+'), 'head: samme <title> på flere sider («' + t + '»); hver side ejer sit søgeord']);
  const beskrs = new Map();
  for (const [slug, html] of Object.entries(sider)) { const m = (html.match(/<meta\s+name="description"\s+content="([^"]*)"/i) || [, ''])[1]; (beskrs.get(m) || beskrs.set(m, []).get(m)).push(slug); }
  for (const [, l] of beskrs) if (l.length > 1) f.push([l.join('+'), 'head: samme meta description på flere sider']);
  const h1er = new Map();
  for (const [slug, html] of Object.entries(sider)) { const m = stram((html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [, ''])[1]); (h1er.get(m) || h1er.set(m, []).get(m)).push(slug); }
  for (const [, l] of h1er) if (l.length > 1) f.push([l.join('+'), 'head: samme <h1> på flere sider']);
  return f;
}

// ---------------------------------------------------------------- kør
const roede = []; const sider = {};
for (const s of SIDER) {
  const rel = `docs/compare/${s.slug}/index.html`; const fil = join(ROOT, rel);
  if (!existsSync(fil)) { roede.push([rel, 'siden findes ikke']); continue; }
  sider[s.slug] = readFileSync(fil, 'utf8');
  for (const t of kontrolSide(s, sider[s.slug])) roede.push([rel, t]);
}
if (Object.keys(sider).length === SIDER.length) for (const [slug, t] of kontrolAlle(sider)) roede.push([slug, t]);

if (roede.length) {
  for (const [hvor, hvad] of roede) console.log(`RØD: ${hvor}: ${hvad}`);
  console.log(`RØD: ${roede.length} fund i alt (${Object.keys(sider).length} af ${SIDER.length} sider findes)`);
  process.exit(1);
}

// ---------------------------------------------------------------- selvtest: hver ændring skal gøre prøven rød
const s0 = SIDER[0], h0 = sider[s0.slug];
const mutanter = [
  ['en relativ tidsangivelse', (h) => h.replace(/(<p\b[^>]*>)/, '$1Recently, ')],
  ['canonical fjernet', (h) => h.replace(/<link[^>]*rel="canonical"[^>]*>/, '')],
  ['målingens dato fjernet', (h) => h.split(MAALT).join('measured earlier')],
  ['et Remote-løfte', (h) => h.replace('</main>', '<p>Remote mode lets you drive it from your phone (21 December 2026).</p></main>')],
  ['en tracker', (h) => h.replace('</head>', '<script async src="https://www.googletagmanager.com/gtag/js"></script></head>')],
  ['et ikke-målt versionsnummer', (h) => h.replace(/(<main[\s\S]*?)0\.5\.0/, '$10.9.9')],
  ['en filmblok tilbage', (h) => h.replace('</main>', '<figure><video preload="none" controls><source src="/film/klip-porte.mp4" type="video/mp4"></video></figure></main>')],
  ['et brudt internt link', (h) => h.replace('</main>', '<p><a href="/compare/findes-ikke/">x</a></p></main>')],
  ['FAQPage omdøbt', (h) => h.replace('"FAQPage"', '"Faq"')],
  ['en ydelsespåstand om Skydive', (h) => h.replace('</main>', '<p>Skydive is faster than its clones (21 December 2026).</p></main>')],
  ['target=_blank', (h) => h.replace(/<a ([^>]*href="https:)/, '<a target="_blank" $1')],
  ['et link til en umålt kilde', (h) => h.replace('</main>', '<p><a href="https://example.com/skydive">x</a></p></main>')],
  ['et afsnit om Skydive uden dato', (h) => h.replace('</main>', '<p>Skydive controls a Mac.</p></main>')],
  ['et stjernetal', (h) => h.replace('</main>', '<p>The repo has 1,200 stars (21 December 2026).</p></main>')],
];
const ikkeFanget = mutanter.filter(([, fn]) => { const m = fn(h0); return m === h0 || kontrolSide(s0, m).length === 0; }).map(([n]) => n);
if (ikkeFanget.length) {
  for (const n of ikkeFanget) console.log(`RØD: prøven bliver ikke rød af «${n}» (selvtestens ændring blev ikke fanget)`);
  process.exit(2);
}
for (const w of ADVARSLER) console.log(w);
console.log(`GRØN: ${SIDER.length} sammenligningssider (head, schema, design-henvisning, evidens med dato og kilde, ingen relative tider, ingen ikke-udgivne løfter, ingen film før C4, links), ${mutanter.length} selvtests røde som forventet`);
