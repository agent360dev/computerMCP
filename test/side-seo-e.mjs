// side-seo-e.mjs - D32e (spor W, planens del B2, bundt e):
// head og strukturdata paa de tre use-case-sider.
//
//   docs/use-cases/unattended-runs/index.html
//   docs/use-cases/with-browser-mcp/index.html
//   docs/use-cases/without-taking-over-your-screen/index.html
//
// Moenster: spor W-proeven fra klargoer-briefen. Laeser kun docs/**/*.html med node:fs,
// ingen net, ingen pakker, ingen temp-mapper. Maaler KUN denne dels egen leverance:
// siderne selv + de filer, deres links peger paa (udledt af det, der findes i traeet).
// Den kraever ingen anden dels fil og ingen anden dels indhold.
//
// Hvad der maales pr. side:
//   1. <title> (30-60 tegn, unik) og meta description (120-160, unik)
//   2. link rel=canonical = den rigtige adresse, og filen findes
//   3. og: og twitter: (type, title, description, url, image + alt, site_name, card)
//   4. application/ld+json: gyldig JSON, praecis een BreadcrumbList, TechArticle,
//      SoftwareApplication og FAQPage med de rigtige @type, @id og felter
//   5. dateModified/datePublished er rigtige datoer og stemmer med article:*_time
//   6. softwareVersion = den UDGIVNE version (plugin.json, samme kilde som sync-tal.py)
//   7. FAQPage-spoergsmaal og -svar staar ordret paa den synlige side
//   8. interne links og billeder peger paa filer, der findes; ingen doede #-ankre
//   9. ingen relative tidsangivelser, ingen «ikke udgivet endnu», ingen trackere
//  10. sync-tal.py's tal-markoerer er bevaret (proeven overlever E2's ombygning af brodteksten)
//
// Exit 0 = groen, 1 = roed («RØD: ...»), 2 = opsaetning (en fil mangler).
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROD = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROD, 'docs');
const SITE = 'https://computermcp.dev';
const REPO = 'https://github.com/agent360dev/computerMCP';
const NPM = 'https://www.npmjs.com/package/@agent360/computer-mcp';
const FIRE_NAVNE = ['Computer MCP', 'Agent360 Computer MCP', 'computerMCP', '@agent360/computer-mcp'];
const SAMLEGREN_DATO = '2026-12-21'; // siderne er rettet denne dag; dateModified maa ikke vaere aeldre

// Markoerer sync-tal.py roerer: tal-ord skal staa, som de gjorde paa samlegrenen (kun >=, E2 maa tilfoeje).
const SIDER = [
  { slug: 'unattended-runs', tal: 1, ord: 0 },
  { slug: 'with-browser-mcp', tal: 0, ord: 0 },
  { slug: 'without-taking-over-your-screen', tal: 1, ord: 3 },
];

const fails = [];
let antal = 0;
const check = (l, c, d = '') => {
  antal++;
  console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`);
  if (!c) fails.push(l);
};
const opsaetning = (m) => { console.log(`OPSAETNING: ${m}`); process.exit(2); };

const isFile = (f) => existsSync(f) && statSync(f).isFile();

// ---------- HTML-hjaelpere (kun regex, ingen pakker) ----------
const ENT = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', mdash: '—', ndash: '–',
  hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', times: '×', rarr: '→', larr: '←', copy: '©',
};
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : m;
  }
  return ENT[e] ?? ENT[e.toLowerCase()] ?? m;
});
const attrs = (tag) => {
  const o = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) o[m[1].toLowerCase()] = decode(m[2] ?? m[3]);
  return o;
};
// Normaliseret tekst: tags vaek, entiteter afkodet, kroellede anførselstegn ret, blanktegn samlet.
const norm = (s) => decode(s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
const squash = (s) => norm(s).replace(/\s+/g, '');
const synlig = (body) => norm(body.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' '));

const isoDato = (v) => typeof v === 'string'
  && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(v) && !Number.isNaN(Date.parse(v));
const iDag = new Date().toISOString().slice(0, 10);
const iMorgen = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

// Intern adresse -> findes filen i docs/? Returnerer null for eksterne/#-links.
function internFil(href, sideDir) {
  let h = (href || '').trim();
  if (!h || h.startsWith('#') || h.startsWith('//')) return null;
  if (/^https?:\/\//i.test(h)) {
    if (h !== SITE && !h.startsWith(SITE + '/')) return null;
    h = h.slice(SITE.length) || '/';
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return null; // mailto:, tel:, javascript:, data:
  h = h.split('#')[0].split('?')[0];
  if (!h) return null;
  const p = posix.normalize(h.startsWith('/') ? h : posix.join(sideDir, h));
  if (p.startsWith('/..')) return { p, ok: false };
  const kandidater = p.endsWith('/') ? [p + 'index.html'] : [p, p + '.html', p + '/index.html'];
  return { p, ok: kandidater.some((c) => isFile(join(DOCS, c))) };
}

// ---------- Kilder, som siderne skal stemme med ----------
const plugin = join(ROD, 'plugin', '.claude-plugin', 'plugin.json');
if (!isFile(plugin)) opsaetning('plugin/.claude-plugin/plugin.json findes ikke');
let UDGIVET = '';
try { UDGIVET = String(JSON.parse(readFileSync(plugin, 'utf8')).version || '').trim(); } catch (e) { opsaetning('plugin.json er ikke gyldig JSON: ' + e.message); }
if (!UDGIVET) opsaetning('plugin.json har ingen version');
console.log(`INFO udgivet version (plugin.json) = ${UDGIVET}; i dag = ${iDag}`);

const titler = new Map(), beskrivelser = new Map(), canonicals = new Map(), swIds = new Map();

for (const { slug, tal, ord } of SIDER) {
  const rel = `docs/use-cases/${slug}/index.html`;
  const fil = join(ROD, rel);
  if (!isFile(fil)) opsaetning(`${rel} findes ikke`);
  const html = readFileSync(fil, 'utf8');
  const L = (t) => `${slug}: ${t}`;
  const CANON = `${SITE}/use-cases/${slug}/`;
  const sideDir = `/use-cases/${slug}/`;

  const hm = html.match(/<head[\s>][\s\S]*?<\/head>/i);
  if (!hm) opsaetning(`${rel} har ingen <head>`);
  const head = hm[0];
  const body = html.slice(html.indexOf(head) + head.length);
  const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const links = [...head.matchAll(/<link\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const meta = (k) => metas.filter((a) => (a.property || a.name) === k).map((a) => a.content ?? '');
  const een = (k) => { const v = meta(k); return v.length === 1 ? v[0] : null; };

  // 1. title + description
  const tt = [...head.matchAll(/<title>([\s\S]*?)<\/title>/gi)];
  const title = tt.length === 1 ? norm(tt[0][1]) : '';
  check(L('praecis een <title>'), tt.length === 1);
  check(L('title er 30-60 tegn'), title.length >= 30 && title.length <= 60, `${title.length} tegn: «${title}»`);
  titler.set(slug, title);
  const desc = een('description');
  check(L('praecis een meta description'), desc !== null);
  const dl = (desc || '').length;
  check(L('meta description er 120-160 tegn'), dl >= 120 && dl <= 160, `${dl} tegn`);
  beskrivelser.set(slug, desc);

  // 2. canonical
  const can = links.filter((a) => /\bcanonical\b/i.test(a.rel || ''));
  check(L('praecis et link rel=canonical'), can.length === 1);
  check(L('canonical = sidens egen adresse'), can[0]?.href === CANON, can[0]?.href || 'mangler');
  canonicals.set(slug, can[0]?.href);
  check(L('canonical peger paa en fil, der findes'), !!internFil(CANON, '/')?.ok);

  // 3. open graph + twitter
  const ogTitle = een('og:title');
  check(L('og:type = article'), een('og:type') === 'article', String(een('og:type')));
  check(L('og:title findes og er hoejst 90 tegn'), !!ogTitle && ogTitle.length <= 90, String(ogTitle));
  check(L('og:description = meta description'), desc !== null && een('og:description') === desc);
  check(L('og:url = canonical'), een('og:url') === CANON, String(een('og:url')));
  check(L('og:site_name = Computer MCP'), een('og:site_name') === 'Computer MCP', String(een('og:site_name')));
  const ogImg = een('og:image');
  check(L('og:image er en adresse paa computermcp.dev og filen findes'),
    !!ogImg && ogImg.startsWith(SITE + '/') && !!internFil(ogImg, '/')?.ok, String(ogImg));
  const alt = een('og:image:alt');
  check(L('og:image:alt findes (5-200 tegn)'), !!alt && alt.length >= 5 && alt.length <= 200, String(alt));
  check(L('twitter:card = summary_large_image'), een('twitter:card') === 'summary_large_image', String(een('twitter:card')));
  check(L('twitter:title = og:title'), ogTitle !== null && een('twitter:title') === ogTitle, String(een('twitter:title')));
  check(L('twitter:description = og:description'), desc !== null && een('twitter:description') === desc);
  check(L('twitter:image = og:image'), ogImg !== null && een('twitter:image') === ogImg, String(een('twitter:image')));

  // 4. strukturdata
  const blokke = [...html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  check(L('mindst en ld+json-blok'), blokke.length >= 1);
  let noder = [];
  const flad = (x) => (Array.isArray(x) ? x.flatMap(flad) : x && typeof x === 'object' ? [x, ...flad(x['@graph'] || [])] : []);
  blokke.forEach((b, i) => {
    try { noder.push(...flad(JSON.parse(b))); } catch (e) { check(L(`ld+json-blok ${i + 1} er gyldig JSON`), false, e.message); }
  });
  const typ = (n) => [].concat(n['@type'] || []);
  const af = (t) => noder.filter((n) => typ(n).includes(t));
  for (const t of ['BreadcrumbList', 'TechArticle', 'SoftwareApplication', 'FAQPage']) {
    check(L(`praecis een ${t}`), af(t).length === 1, `${af(t).length} fundet`);
  }
  const idAf = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? v['@id'] : undefined);

  // 4a. BreadcrumbList
  const bc = af('BreadcrumbList')[0];
  const li = (bc?.itemListElement || []).map((x) => ({ pos: x.position, navn: x.name, item: idAf(x.item) }));
  check(L('Breadcrumb: mindst to led, positionerne er 1..n'), li.length >= 2 && li.every((x, i) => x.pos === i + 1), JSON.stringify(li.map((x) => x.pos)));
  check(L('Breadcrumb: hvert led har et navn'), li.length > 0 && li.every((x) => typeof x.navn === 'string' && x.navn.trim()));
  check(L('Breadcrumb: foerste led er forsiden, sidste er sidens canonical'), li[0]?.item === SITE + '/' && li[li.length - 1]?.item === CANON, JSON.stringify(li.map((x) => x.item)));
  check(L('Breadcrumb: ingen to led peger paa samme adresse'), new Set(li.map((x) => x.item)).size === li.length, JSON.stringify(li.map((x) => x.item)));
  check(L('Breadcrumb: hvert led peger paa en fil, der findes'), li.length > 0 && li.every((x) => internFil(x.item, '/')?.ok), JSON.stringify(li.filter((x) => !internFil(x.item, '/')?.ok).map((x) => x.item)));

  // 4b. SoftwareApplication
  const sw = af('SoftwareApplication')[0] || {};
  const swId = sw['@id'];
  swIds.set(slug, swId);
  check(L('SoftwareApplication har @id paa computermcp.dev'), typeof swId === 'string' && swId.startsWith(SITE + '/'), String(swId));
  check(L('SoftwareApplication: name = Computer MCP'), sw.name === 'Computer MCP', String(sw.name));
  const navne = new Set([sw.name, ...[].concat(sw.alternateName || [])]);
  check(L('SoftwareApplication: de fire navne er dækket af name + alternateName'), FIRE_NAVNE.every((n) => navne.has(n)),
    'mangler: ' + FIRE_NAVNE.filter((n) => !navne.has(n)).join(' | '));
  check(L(`SoftwareApplication: softwareVersion = den udgivne version ${UDGIVET}`), sw.softwareVersion === UDGIVET, String(sw.softwareVersion));
  check(L('SoftwareApplication: operatingSystem starter med «macOS 14»'), /^macOS 14/.test(sw.operatingSystem || ''), String(sw.operatingSystem));
  check(L('SoftwareApplication: applicationCategory findes'), typeof sw.applicationCategory === 'string' && sw.applicationCategory.length > 0);
  check(L('SoftwareApplication: url = forsiden'), sw.url === SITE + '/', String(sw.url));
  const same = [].concat(sw.sameAs || []);
  check(L('SoftwareApplication: sameAs har repoet og npm-pakken'), same.includes(REPO) && same.includes(NPM), JSON.stringify(same));
  check(L('SoftwareApplication: MIT-licens og gratis'), /MIT/.test(String(sw.license)) && String(sw.offers?.price) === '0', `${sw.license} / ${sw.offers?.price}`);

  // 4c. TechArticle
  const ta = af('TechArticle')[0] || {};
  check(L('TechArticle: headline 10-110 tegn'), typeof ta.headline === 'string' && ta.headline.length >= 10 && ta.headline.length <= 110, String(ta.headline));
  check(L('TechArticle: description 50-320 tegn'), typeof ta.description === 'string' && ta.description.length >= 50 && ta.description.length <= 320, String((ta.description || '').length));
  check(L('TechArticle: url = canonical, inLanguage = en'), ta.url === CANON && ta.inLanguage === 'en', `${ta.url} / ${ta.inLanguage}`);
  check(L('TechArticle: mainEntityOfPage = canonical'), idAf(ta.mainEntityOfPage) === CANON, JSON.stringify(ta.mainEntityOfPage));
  check(L('TechArticle: about peger paa SoftwareApplication-noden (@id)'), typeof swId === 'string' && [].concat(ta.about || []).map(idAf).includes(swId), JSON.stringify(ta.about));
  check(L('TechArticle: author og publisher er Agent360'), ta.author?.name === 'Agent360' && ta.publisher?.name === 'Agent360');
  const dm = ta.dateModified, dp = ta.datePublished;
  check(L('TechArticle: dateModified er en rigtig dato, ikke aeldre end 2026-12-21 og ikke i fremtiden'),
    isoDato(dm) && dm.slice(0, 10) >= SAMLEGREN_DATO && dm.slice(0, 10) <= iMorgen, String(dm));
  check(L('TechArticle: datePublished er en rigtig dato og ikke efter dateModified'),
    isoDato(dp) && isoDato(dm) && dp.slice(0, 10) <= dm.slice(0, 10), String(dp));
  const pt = een('article:published_time'), mt = een('article:modified_time');
  check(L('article:published_time = datePublished'), isoDato(pt) && isoDato(dp) && pt.slice(0, 10) === dp.slice(0, 10), `${pt} / ${dp}`);
  check(L('article:modified_time = dateModified'), isoDato(mt) && isoDato(dm) && mt.slice(0, 10) === dm.slice(0, 10), `${mt} / ${dm}`);

  // 4d. FAQPage: det strukturerede staar ordret paa den synlige side
  const faq = af('FAQPage')[0] || {};
  const sp = [].concat(faq.mainEntity || []);
  const tekst = squash(synlig(body));
  check(L('FAQPage: mindst 3 spoergsmaal, hver med navn og svartekst'),
    sp.length >= 3 && sp.every((q) => typ(q).includes('Question') && q.name && q.acceptedAnswer?.text), `${sp.length} spoergsmaal`);
  check(L('FAQPage: spoergsmaalene er unikke'), new Set(sp.map((q) => q.name)).size === sp.length);
  const usynlige = sp.filter((q) => q.name && q.acceptedAnswer?.text
    && !(tekst.includes(squash(q.name)) && tekst.includes(squash(q.acceptedAnswer.text).slice(0, 50)) && tekst.includes(squash(q.acceptedAnswer.text).slice(-40))));
  check(L('FAQPage: hvert spoergsmaal og svar staar ordret paa den synlige side'), sp.length > 0 && usynlige.length === 0,
    usynlige.map((q) => q.name).join(' | '));

  // 5. links og billeder uden JS
  const sideIds = new Set([...html.matchAll(/\b(?:id|name)\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]));
  const ankre = [...body.matchAll(/<a\s[^>]*>/gi)].map((m) => attrs(m[0]));
  const doede = [], paaNyFane = [];
  for (const a of ankre) {
    const h = a.href;
    if (h === undefined) continue;
    if (h.startsWith('#')) { if (h.length > 1 && !sideIds.has(decodeURIComponent(h.slice(1)))) doede.push(h); continue; }
    const r = internFil(h, sideDir);
    if (r && !r.ok) doede.push(h);
    if (r && /_blank/i.test(a.target || '')) paaNyFane.push(h);
  }
  check(L('alle interne links og #-ankre peger paa noget, der findes'), doede.length === 0, [...new Set(doede)].join(' '));
  check(L('interne links aabner i samme fane'), paaNyFane.length === 0, paaNyFane.join(' '));
  const ressourcer = [
    ...links.map((a) => a.href),
    ...[...body.matchAll(/<img\s[^>]*>/gi)].map((m) => attrs(m[0]).src),
  ].filter(Boolean);
  const mangler = ressourcer.filter((h) => { const r = internFil(h, sideDir); return r && !r.ok; });
  check(L('ikoner og billeder i siden findes'), mangler.length === 0, mangler.join(' '));
  check(L('praecis een <h1> og en <main>'), (body.match(/<h1\b/gi) || []).length === 1 && /<main\b/i.test(body));
  check(L('<html lang="en">'), /<html\b[^>]*\blang\s*=\s*["']en["']/i.test(html));
  check(L('siden er ikke sat til noindex'), !/noindex/i.test(head));

  // 6. forbudte tekster
  const al = decode(html);
  const tid = al.match(/\b(?:\d+|a|an|one|two|three|four|five|six|several|few|couple of)\s+(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\s+ago\b|\blast\s+(?:week|month|year)\b|\brecently\b|\byesterday\b|\bjust\s+(?:released|launched|shipped|published)\b/i);
  check(L('ingen relative tidsangivelser («months ago», «last week», «recently»)'), !tid, tid ? tid[0] : '');
  const udg = al.match(/\(not released yet\)|not (?:been )?(?:released|published) yet|not yet (?:released|published)|not on npm yet|coming soon|unreleased/i);
  check(L('ingen «ikke udgivet endnu»-tekst'), !udg, udg ? udg[0] : '');
  const trk = al.match(/googletagmanager|google-analytics|gtag\(|plausible\.io|matomo|hotjar|fbq\(|clarity\.ms|segment\.com\/analytics|document\.cookie/i);
  check(L('ingen trackere eller cookies'), !trk, trk ? trk[0] : '');

  // 7. sync-tal.py's markoerer er bevaret
  const numre = (al.match(/\b\d+ tools\b/g) || []).length;
  const ordTal = (al.match(/\bof the [a-z]+(?:-[a-z]+)? tools\b/g) || []).length;
  check(L(`sync-tal-markoerer bevaret (tal «N tools» >= ${tal}, ord «of the X tools» >= ${ord})`), numre >= tal && ordTal >= ord, `fandt ${numre} og ${ordTal}`);
}

// ---------- paa tvaers af de tre sider ----------
const unik = (m) => new Set(m.values()).size === m.size;
check('de tre titler er forskellige', unik(titler), JSON.stringify([...titler.values()]));
check('de tre meta-beskrivelser er forskellige', unik(beskrivelser));
check('de tre canonical-adresser er forskellige', unik(canonicals));
check('SoftwareApplication har samme @id paa alle tre sider', new Set(swIds.values()).size === 1 && [...swIds.values()][0] !== undefined, JSON.stringify([...swIds.values()]));

if (fails.length) {
  console.log(`RØD: ${fails.length} af ${antal} kontroller fejler. Foerste: ${fails[0]}`);
  process.exit(1);
}
console.log(`GRØN: ${antal} kontroller bestaaet paa de tre use-case-sider`);
