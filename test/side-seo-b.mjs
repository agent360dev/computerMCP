// D32b (spor W, B2 del b): head og strukturdata paa seks sider.
// Maaler KUN denne dels egen leverance (de seks filer), ingen andre dele og intet netvaerk:
//   docs/tools.html, docs/troubleshooting.html, docs/security.html, docs/privacy.html,
//   docs/compare/index.html, docs/blog/index.html
//
// Koeres fra repoets rod: node test/side-seo-b.mjs
// Exit 0 = groen, 1 = roed (hver mangel staar som "RØD: <fil>: ..."), 2 = opsaetning.
//
// Hvad der maales pr. side: titel (praecis tekst, laengde, unik paa hele sitet), meta-beskrivelse
// (laengde, noegleord, unik), canonical = og:url, og:/twitter:-felter, gyldig JSON-LD
// (BreadcrumbList der ender paa siden selv, sidens egen node med dato og enhed), ingen
// sporing, ingen relative tidsangivelser, ingen "ikke udgivet endnu"-tekst, sync-tal.py-markoererne.
// security.html og privacy.html er jura: ingen saetning i brodteksten maa vaere aendret (K20).
//
// Proeven skriver ingen filer (derfor ingen midlertidig mappe).
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Uventet undtagelse (fx en fil der ikke kan laeses) er opsaetning, ikke "roed".
process.on('uncaughtException', (e) => { console.error('OPSAETNING: ' + (e && e.stack || e)); process.exit(2); });

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
const SITE = 'https://computermcp.dev';

// ---------- hjaelpere ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", middot: '\u00b7', nbsp: ' ', mdash: '\u2014',
  ndash: '\u2013', rsquo: '\u2019', lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d', hellip: '\u2026', times: '\u00d7' };
const afkod = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
  .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENT ? ENT[n.toLowerCase()] : m));
const sha = (s) => createHash('sha256').update(s).digest('hex');

// De ORIGINALE saetninger (ordret fra samlegrenens brodtekst, foer D32b) er gemt som korte hashes.
// En aendret, fjernet eller flyttet-til-andet-ord saetning i security/privacy goer proeven roed (K20).
// Genopbyg efter ejerens godkendte jura-aendring: node test/side-seo-b.mjs --saetninger docs/<fil>.html
function saetninger(htmlDel) {
  // Kildens egne linjeskift er blot mellemrum; kun blok-tags ender en linje.
  let s = htmlDel
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/<\/?(?:p|li|ul|ol|div|section|h[1-6]|pre|table|thead|tbody|tr|td|th|br|figure|figcaption|details|summary|header|footer|nav|main|article|aside|blockquote|dt|dd|dl|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  s = afkod(s).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\u00a0/g, ' ');
  const ud = new Set();
  for (const linje of s.split('\n')) {
    const l = linje.replace(/\s+/g, ' ').trim().replace(/\s+([.,;:!?)])/g, '$1').replace(/([(])\s+/g, '$1');
    if (!l) continue;
    for (const saet of l.split(/(?<=[.!?])\s+(?=\S)/)) {
      const t = saet.trim();
      // en saetning: slutter paa . ! eller ? og har mindst tre ord (overskrifter og etiketter er ikke saetninger)
      if (/[.!?]$/.test(t) && t.split(' ').length >= 3) ud.add(sha(t.toLowerCase()).slice(0, 12));
    }
  }
  return ud;
}
const mainDel = (h) => (h.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) || [, ''])[1];
const efterHead = (h) => h.slice(Math.max(0, h.indexOf('</head>')));

if (process.argv[2] === '--saetninger') {
  const h = readFileSync(join(ROOT, process.argv[3]), 'utf8');
  const s = [...saetninger(mainDel(h))];
  console.log(`${s.length} saetninger\n${JSON.stringify(s)}\nbody-sha256 ${sha(efterHead(h))}`);
  process.exit(0);
}

if (!existsSync(DOCS) || !statSync(DOCS).isDirectory()) {
  console.error('OPSAETNING: docs/ findes ikke i ' + ROOT);
  process.exit(2);
}

// ---------- forventet leverance ----------
const BILLEDE_ALT = 'Computer MCP: your agent uses your Mac like you do. Free and local; password fields blacked out, risky steps wait for you in the menu bar, every call logged.';
// Brodkrumme + sidens egen node. dato=true: dateModified paakraeves (privacy faar kun og:, twitter: og Breadcrumb).
const SIDER = [
  { fil: 'docs/tools.html', url: SITE + '/tools.html', titel: 'Computer MCP tool reference: what each tool does on macOS',
    metaOrd: ['Computer MCP', 'tool', 'macOS'], krumme: 'Tool reference', node: 'TechArticle',
    headline: 'Computer MCP tool reference', publiceret: '2026-09-18', markoerer: ['<!-- FORBEHOLD -->', '<!-- /FORBEHOLD -->'] },
  { fil: 'docs/troubleshooting.html', url: SITE + '/troubleshooting.html', titel: 'Computer MCP troubleshooting: permissions, windows, prompts',
    metaOrd: ['Computer MCP', 'macOS'], krumme: 'Troubleshooting', node: 'TechArticle',
    headline: 'Computer MCP troubleshooting', publiceret: '2026-09-18' },
  { fil: 'docs/security.html', url: SITE + '/security.html', titel: 'Computer MCP security model: gates, limits and audit log',
    metaOrd: ['Computer MCP'], krumme: 'Security model', node: 'TechArticle',
    headline: 'Computer MCP security model', publiceret: '2026-09-18' },
  { fil: 'docs/privacy.html', url: SITE + '/privacy.html', titel: 'Privacy \u00b7 Computer MCP', titelMin: 20,
    metaOrd: ['no telemetry'], krumme: 'Privacy', node: null },
  { fil: 'docs/compare/index.html', url: SITE + '/compare/', titel: 'Ways to let an AI agent use your Mac, compared \u00b7 Computer MCP',
    metaOrd: ['computer use'], krumme: 'Compare', node: 'TechArticle',
    headline: 'Ways to let an AI agent use your Mac, compared', publiceret: '2026-11-28', faqMin: 5 },
  { fil: 'docs/blog/index.html', url: SITE + '/blog/', titel: 'Notes from building a macOS computer-use MCP server',
    metaOrd: ['Mac', 'MCP'], krumme: 'Writing', node: 'Blog',
    headline: 'Notes from building a macOS computer-use MCP server', publiceret: '2026-09-18',
    indlaeg: [['screenshot-password-leak', "Your agent's screenshot tool is reading your passwords"],
              ['driving-macos-from-an-ai-agent', 'Driving macOS from an AI agent: what actually works']] },
];
// Jura-sider: originalen er maalt paa samlegrenen 884eaa93 (foer D32b).
const JURA = {
  // 23/12-2026 (J1, ejerens ja til ordlyden): saetningen om programmer, der altid afvises, har faaet KeePassXC, Enpass og Proton Pass fra 0.5.0.
  'docs/security.html': { bodySha: '23a214e757d49247c49139551fa290bd8c571bc090632efdda00e53261efb26e', hashes: [
    "9bb0ba12152a", "225861227ad7", "9460f325d8c6", "383aff0acd53", "a43c453ffa69", "5cc6d418e084",
    "50c471a69eae", "6c0178a353d9", "28bf29298c5a", "483216688d89", "5e2366379e46", "12c7137738b0",
    "4ca139c80ff1", "6ef3a5da9c76", "b31b392ab1ef", "421f1f64e3f5", "ef39ec75e878", "1b01faeb9545",
    "815df48ffb48", "c19ffd4d8e31", "ec64a6ccc52a", "cbf563b9851e", "3bc09c6628a6", "3e34d6cc390a",
    "c0328e213b9b", "b85e6e40051f", "4d9b6743f89f", "2c0196e99b06", "be3bd13a500c", "18f565b2c783",
    "2a8836372d3d", "e5ab1ed6d0e2", "134159b2c1ea", "1c5bcd0b1354", "061fa4395670", "0286e7aa5cd3",
    "d87877b771c9", "3ab0453a5873", "b58400200c76", "9906de9835d1", "f4621a5df71a", "363ce1c110e4",
    "966edbd65f0e", "43fd5d47235b", "7cc38e55a91e", "085e8d48fc0a", "ec941f7a9a88", "cb080cfb69cd",
    "27dd92191dae", "569b88648bfc", "948900fbe65e", "ea3ad21c6764", "67e124f8749f", "98714a9d56b3",
    "2a1f746ef0ea", "6f02e07bef21", "d81cf13b7654", "6674efb70ad0", "1d150f0a4250", "154ed1b90b35",
    "ebbeb3067902", "285be3016bfc", "9fd21df03160", "3f7ed0f50824", "d31735038fe8", "63f10071d55a",
    "131c6909fad4", "3129dcb6043e", "d5a66618c6ad", "8bddf8afb786", "0d5350ed0d48", "ba52d397ef77",
    "3473a988d3d6", "e78db875211d", "05e7a8db48de", "f4ba2fcebc5d", "23fa671dc0ae", "2b3d1195a050",
    "9c497dae8971", "fab36ec7048d", "bd381ffffd5c", "71693ed78ff2", "f23d69d28f5c", "aaa87c3c62ac",
    "e94a86435546", "f3f308d67468", "a01e6e44d1b7", "e7073bb3e15b", "b8833b1d415d", "3679b7a31a4b"
  ] },
  'docs/privacy.html': { bodySha: '1a31b6e296702e8d732333af78cefe21fc380ae9d3e4c6b169ef02ea763d3c3f', hashes: [
    "0ce08ff59334", "63e42566e378", "0a57e887c267", "f94b8815a1b1", "cf8bf8f1507b", "f0b515ae74cd",
    "9cd84dbb26f0", "87ef568a99f0", "d3f8310b19be", "fa8822c86d4a", "501d3238f428", "287a30cf2295",
    "92502e52783c", "5ec13af8f4e9", "58e6def9b994", "3258eeba19c6", "6b1b41edaf4c", "d4f7bcee477a",
    "103dcb07de25", "8707c0e5a709", "fbfdf55ac9ea", "553b70df6bd2", "1e20b01df234", "8dae973d87c2",
    "f4f874753cd1", "db35366fc6ec", "f7e1fad3fd97", "ed19b754abdd", "01a912aa585e", "6972480899da",
    "e7263d04879a", "92b91e71d6c0"
  ] },
};

// ---------- tael og meld ----------
const roed = [];
let ok = 0;
const fejl = (fil, besked) => roed.push(`RØD: ${fil}: ${besked}`);
const tjek = (fil, betingelse, besked) => { if (betingelse) ok++; else fejl(fil, besked); return !!betingelse; };

const idag = new Date(); // dateModified maa ikke ligge efter i morgen (tidszoner)
const senest = new Date(idag.getTime() + 86400000).toISOString().slice(0, 10);
const erDato = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;

function tilFil(url) { // https://computermcp.dev/x/ -> docs/x/index.html
  if (typeof url !== 'string' || !url.startsWith(SITE + '/')) return null;
  const sti = url.slice(SITE.length).split('#')[0].split('?')[0];
  const rel = sti.endsWith('/') ? sti + 'index.html' : sti;
  return join(DOCS, rel);
}
function alleHtml(mappe, ud = []) {
  for (const n of readdirSync(mappe)) {
    const p = join(mappe, n);
    if (statSync(p).isDirectory()) alleHtml(p, ud); else if (n.endsWith('.html')) ud.push(p);
  }
  return ud;
}
const forstTag = (h, re) => { const m = h.match(re); return m ? m[1] : null; };
const titelAf = (h) => { const m = [...h.matchAll(/<title>([\s\S]*?)<\/title>/gi)]; return m.length ? afkod(m[0][1]).trim() : null; };
const metaAf = (h) => { const l = propAf(h, 'name', 'description'); return l.length ? l[0] : null; };
function metaTags(h) { // alle <meta ...> som attribut-kort, uanset attributternes raekkefoelge
  return [...h.matchAll(/<meta\b([^>]*)>/gi)].map((m) => {
    const a = {};
    for (const x of m[1].matchAll(/([a-z:-]+)\s*=\s*"([^"]*)"/gi)) a[x[1].toLowerCase()] = afkod(x[2]).trim();
    return a;
  });
}
const propAf = (h, attr, navn) => metaTags(h).filter((a) => a[attr] === navn && 'content' in a).map((a) => a.content);
function ldBlokke(h, fil) {
  const ud = [];
  for (const m of h.matchAll(/<script\s+type="application\/ld\+json"\s*>([\s\S]*?)<\/script>/gi)) {
    try { ud.push(JSON.parse(m[1])); } catch (e) { fejl(fil, 'ld+json er ikke gyldig JSON: ' + e.message.slice(0, 80)); }
  }
  const noder = [];
  const gaa = (x) => { if (Array.isArray(x)) x.forEach(gaa); else if (x && typeof x === 'object') { if (x['@graph']) gaa(x['@graph']); else noder.push(x); } };
  ud.forEach(gaa);
  return noder;
}
const strenge = (x, ud = []) => { if (typeof x === 'string') ud.push(x); else if (Array.isArray(x)) x.forEach((y) => strenge(y, ud)); else if (x && typeof x === 'object') Object.values(x).forEach((y) => strenge(y, ud)); return ud; };
const noegler = (x, ud = []) => { if (Array.isArray(x)) x.forEach((y) => noegler(y, ud)); else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { ud.push(k); noegler(v, ud); } return ud; };

// ---------- sitets titler/metaer (unikhed) ----------
const titlerPaaSitet = new Map(); const metaerPaaSitet = new Map();
for (const p of alleHtml(DOCS)) {
  const h = readFileSync(p, 'utf8');
  const t = titelAf(h); const m = metaAf(h);
  const rel = p.slice(ROOT.length + 1);
  if (t) titlerPaaSitet.set(t.toLowerCase(), [...(titlerPaaSitet.get(t.toLowerCase()) || []), rel]);
  if (m) metaerPaaSitet.set(m.toLowerCase(), [...(metaerPaaSitet.get(m.toLowerCase()) || []), rel]);
}

const FORBUDT_HELE = /not (?:released|published) yet|coming soon|googletagmanager|google-analytics|gtag\(|fbq\(|plausible\.io|hotjar|clarity\.ms|matomo|mixpanel|posthog|document\.cookie/i;
const FORBUDT_HEAD = /\b(?:recently|lately|last (?:week|month|year)|\d+ (?:days?|weeks?|months?) ago|yesterday|just (?:released|launched|shipped)|brand[- ]new)\b|0\.5\.0|not (?:released|published) yet|coming soon/i;

// ---------- selve maalingen ----------
for (const S of SIDER) {
  const F = S.fil;
  if (!existsSync(join(ROOT, F))) { fejl(F, 'filen findes ikke'); continue; }
  const h = readFileSync(join(ROOT, F), 'utf8');
  if (!tjek(F, h.includes('</head>'), 'ingen </head>')) continue;

  // basis
  tjek(F, /<html\s+lang="en"/i.test(h), 'mangler <html lang="en">');
  tjek(F, /<meta\s+charset="utf-8"/i.test(h) && /<meta\s+name="viewport"/i.test(h), 'mangler charset eller viewport');
  tjek(F, (h.match(/<h1[\s>]/gi) || []).length === 1, 'siden skal have praecis een <h1>');
  tjek(F, !/<meta\s+name="robots"[^>]*noindex/i.test(h), 'siden er sat til noindex');
  tjek(F, !FORBUDT_HELE.test(h), 'indeholder sporing eller en "ikke udgivet endnu"-tekst: ' + (h.match(FORBUDT_HELE) || [''])[0]);

  // titel
  const titler = [...h.matchAll(/<title>/gi)].length;
  const T = titelAf(h);
  tjek(F, titler === 1 && T !== null, `skal have praecis en <title> (har ${titler})`);
  if (T) {
    tjek(F, T === S.titel, `<title> skal vaere «${S.titel}» (er «${T}»)`);
    const min = S.titelMin || 30;
    tjek(F, T.length >= min && T.length <= 65, `<title> skal vaere ${min}-65 tegn (er ${T.length})`);
    const andre = (titlerPaaSitet.get(T.toLowerCase()) || []).filter((x) => x !== F);
    tjek(F, andre.length === 0, `<title> deles med ${andre.join(', ')}`);
  }

  // meta-beskrivelse
  const antalM = propAf(h, 'name', 'description').length;
  const M = metaAf(h);
  tjek(F, antalM === 1 && M !== null, `skal have praecis en meta description (har ${antalM})`);
  if (M) {
    tjek(F, M.length >= 120 && M.length <= 155, `meta description skal vaere 120-155 tegn (er ${M.length})`);
    for (const ord of S.metaOrd) tjek(F, M.toLowerCase().includes(ord.toLowerCase()), `meta description mangler «${ord}»`);
    const andre = (metaerPaaSitet.get(M.toLowerCase()) || []).filter((x) => x !== F);
    tjek(F, andre.length === 0, `meta description deles med ${andre.join(', ')}`);
  }

  // canonical og og:/twitter:
  const can = [...h.matchAll(/<link\s+rel="canonical"\s+href="([^"]*)"/gi)].map((m) => m[1]);
  tjek(F, can.length === 1 && can[0] === S.url, `canonical skal vaere ${S.url} (er ${can.join(' + ') || 'ingen'})`);
  const og = (n) => propAf(h, 'property', n); const tw = (n) => propAf(h, 'name', n);
  const eet = (liste, navn) => tjek(F, liste.length === 1, `skal have praecis een ${navn} (har ${liste.length})`) && liste[0];
  const ogUrl = eet(og('og:url'), 'og:url'); if (ogUrl !== false) tjek(F, ogUrl === S.url, `og:url skal vaere ${S.url} (er ${ogUrl})`);
  const ogType = eet(og('og:type'), 'og:type'); if (ogType !== false) tjek(F, ['website', 'article'].includes(ogType), `og:type skal vaere website eller article (er ${ogType})`);
  const ogTitel = eet(og('og:title'), 'og:title');
  if (ogTitel !== false && T) tjek(F, ogTitel === T || (ogTitel.length >= 10 && T.startsWith(ogTitel)), `og:title «${ogTitel}» skal vaere sidens titel (eller dens begyndelse uden maerke)`);
  const ogBesk = eet(og('og:description'), 'og:description');
  if (ogBesk !== false && M) tjek(F, ogBesk === M, 'og:description skal vaere ens med meta description');
  const ogBillede = eet(og('og:image'), 'og:image');
  if (ogBillede !== false) {
    tjek(F, ogBillede === SITE + '/og-image.jpg', `og:image skal vaere ${SITE}/og-image.jpg (er ${ogBillede})`);
    const bf = tilFil(ogBillede); tjek(F, !!bf && existsSync(bf), 'og:image peger paa en fil der ikke findes i docs/');
  }
  const bredde = eet(og('og:image:width'), 'og:image:width'); if (bredde !== false) tjek(F, bredde === '1200', `og:image:width skal vaere 1200 (er ${bredde})`);
  const hoejde = eet(og('og:image:height'), 'og:image:height'); if (hoejde !== false) tjek(F, hoejde === '630', `og:image:height skal vaere 630 (er ${hoejde})`);
  const alt = eet(og('og:image:alt'), 'og:image:alt'); if (alt !== false) tjek(F, alt.length >= 20 && alt.length <= 420, 'og:image:alt skal vaere 20-420 tegn');
  const kort = eet(tw('twitter:card'), 'twitter:card'); if (kort !== false) tjek(F, kort === 'summary_large_image', `twitter:card skal vaere summary_large_image (er ${kort})`);
  const twBillede = eet(tw('twitter:image'), 'twitter:image'); if (twBillede !== false && ogBillede) tjek(F, twBillede === ogBillede, 'twitter:image skal vaere ens med og:image');

  // hoved-strenge: ingen relative tidsangivelser eller loefter om uudgivet
  const hovedStrenge = [T, M, ogTitel, ogBesk, alt].filter(Boolean);

  // strukturdata
  const noder = ldBlokke(h, F);
  const typer = (n) => [].concat(n['@type'] || []);
  const af = (type) => noder.filter((n) => typer(n).includes(type));
  const alleStrenge = strenge(noder);
  hovedStrenge.push(...alleStrenge);
  tjek(F, noder.length > 0, 'ingen ld+json-strukturdata');
  tjek(F, noder.every((n) => n['@context'] === 'https://schema.org'), 'hver ld+json-blok skal have @context https://schema.org');
  tjek(F, !alleStrenge.some((s) => /&(?:[a-z]+|#\d+);|<\/?[a-z]/i.test(s)), 'ld+json-tekst maa ikke indeholde HTML-tegn som &middot; eller tags');
  tjek(F, !noegler(noder).some((k) => /^(aggregateRating|review|offers|ratingValue)$/.test(k)), 'ld+json maa ikke have anmeldelser, vurderinger eller tilbud paa disse sider');

  const bl = af('BreadcrumbList');
  if (tjek(F, bl.length === 1, `skal have praecis en BreadcrumbList (har ${bl.length})`)) {
    const liste = bl[0].itemListElement || [];
    tjek(F, liste.length >= 2 && liste.every((x, i) => x['@type'] === 'ListItem' && x.position === i + 1 && x.name && x.item), 'BreadcrumbList: positionerne skal vaere 1..n med name og item');
    if (liste.length >= 2) {
      tjek(F, liste[0].item === SITE + '/', `BreadcrumbList skal begynde paa ${SITE}/`);
      const sidste = liste[liste.length - 1];
      tjek(F, sidste.item === S.url, `BreadcrumbList skal ende paa siden selv ${S.url} (ender paa ${sidste.item})`);
      tjek(F, sidste.name === S.krumme, `sidste led i BreadcrumbList skal hedde «${S.krumme}» (hedder «${sidste.name}»)`);
      tjek(F, new Set(liste.map((x) => x.item)).size === liste.length, 'BreadcrumbList: to led peger paa samme adresse');
      tjek(F, liste.every((x) => { const f = tilFil(x.item); return f && existsSync(f); }), 'BreadcrumbList: et led peger paa en side der ikke findes i docs/');
    }
  }

  if (S.node) {
    const sider = af(S.node);
    if (tjek(F, sider.length === 1, `skal have praecis en ${S.node}-node (har ${sider.length})`)) {
      const n = sider[0];
      tjek(F, n.headline === S.headline, `${S.node}.headline skal vaere «${S.headline}» (er «${n.headline}»)`);
      tjek(F, typeof n.headline === 'string' && n.headline.length <= 110, `${S.node}.headline maa hoejst vaere 110 tegn`);
      tjek(F, n.name === S.headline, `${S.node}.name skal vaere «${S.headline}»`);
      tjek(F, typeof n.description === 'string' && n.description.length >= 50 && n.description.length <= 320, `${S.node}.description skal vaere 50-320 tegn`);
      tjek(F, n.url === S.url, `${S.node}.url skal vaere ${S.url}`);
      const mep = n.mainEntityOfPage; tjek(F, mep === S.url || (mep && mep['@id'] === S.url), `${S.node}.mainEntityOfPage skal vaere ${S.url}`);
      tjek(F, n.inLanguage === 'en', `${S.node}.inLanguage skal vaere en`);
      tjek(F, erDato(n.datePublished) && n.datePublished === S.publiceret, `${S.node}.datePublished skal vaere ${S.publiceret} (foerste commit af siden; er ${n.datePublished})`);
      if (tjek(F, erDato(n.dateModified), `${S.node}.dateModified skal vaere en dato AAAA-MM-DD (er ${n.dateModified})`)) {
        tjek(F, n.dateModified >= '2026-12-21' && n.dateModified <= senest, `${S.node}.dateModified skal ligge mellem 2026-12-21 og i dag (er ${n.dateModified})`);
        tjek(F, n.dateModified >= n.datePublished, `${S.node}.dateModified ligger foer datePublished`);
      }
      const om = n.about || {};
      tjek(F, om['@type'] === 'SoftwareApplication' && om.name === 'Computer MCP' && om['@id'] === SITE + '/#software', `${S.node}.about skal vaere SoftwareApplication «Computer MCP» med @id ${SITE}/#software`);
      for (const rolle of ['author', 'publisher']) {
        const o = n[rolle] || {};
        tjek(F, o['@type'] === 'Organization' && o.name === 'Agent360' && o.url === 'https://agent360.dk', `${S.node}.${rolle} skal vaere Organization Agent360 (https://agent360.dk)`);
      }
    }
  } else {
    tjek(F, af('TechArticle').length === 0 && af('Blog').length === 0, 'privacy.html faar kun Breadcrumb (ingen artikel-node)');
  }

  if (S.faqMin) {
    const faq = af('FAQPage');
    tjek(F, faq.length === 1 && (faq[0].mainEntity || []).filter((q) => q.acceptedAnswer && q.acceptedAnswer.text).length >= S.faqMin, `FAQPage med mindst ${S.faqMin} spoergsmaal og svar skal bevares`);
  }
  if (S.indlaeg) {
    const blog = af('Blog')[0];
    const poster = (blog && blog.blogPost) || [];
    for (const [slug, headline] of S.indlaeg) {
      const url = `${SITE}/blog/${slug}.html`;
      const p = poster.find((x) => x && x.url === url);
      if (!tjek(F, !!p, `Blog.blogPost skal indeholde ${url}`)) continue;
      tjek(F, p['@type'] === 'BlogPosting' && p.headline === headline, `blogPost ${slug}: @type BlogPosting og headline «${headline}»`);
      const pf = tilFil(url);
      if (tjek(F, existsSync(pf), `blogPost ${slug}: filen findes ikke`)) {
        const pn = ldBlokke(readFileSync(pf, 'utf8'), F).find((x) => typer(x).includes('BlogPosting')) || {};
        tjek(F, pn.headline === p.headline && pn.datePublished === p.datePublished, `blogPost ${slug}: headline og datePublished skal vaere de samme som i selve indlaegget`);
      }
    }
    tjek(F, poster.every((x) => { const f = tilFil(x.url); return f && existsSync(f); }), 'Blog.blogPost: et indlaeg peger paa en fil der ikke findes');
  }

  tjek(F, !hovedStrenge.some((s) => FORBUDT_HEAD.test(s)), 'titel, meta eller strukturdata har en relativ tidsangivelse (recently, last week ...) eller loefter om en uudgivet version: ' + (hovedStrenge.map((s) => (s.match(FORBUDT_HEAD) || [])[0]).find(Boolean) || ''));

  // sync-tal.py-markoerer
  for (const m of S.markoerer || []) tjek(F, h.includes(m), `markoeren ${m} (sync-tal.py) skal blive staaende`);
  if (S.markoerer) tjek(F, h.indexOf(S.markoerer[0]) < h.indexOf(S.markoerer[1]), 'sync-tal.py-markoererne staar i forkert raekkefoelge');

  // jura-sider: ingen aendret saetning, og for en side der ikke er lagt i nyt design ingen aendret brodtekst
  const J = JURA[F];
  if (J) {
    const original = new Set(J.hashes);
    const nu = saetninger(efterHead(h));
    const vaek = [...original].filter((x) => !nu.has(x));
    tjek(F, vaek.length === 0, `${vaek.length} af ${original.size} oprindelige saetninger i brodteksten er aendret eller vaek (jura-tekst roeres ikke uden ejerens ja)`);
    if (!h.includes('/assets/site.css')) {
      tjek(F, sha(efterHead(h)) === J.bodySha, 'brodteksten (alt efter </head>) er aendret; denne del maa kun roere head');
    }
  }
}

// ---------- ikke-bloeddende note: forsiden linker endnu ikke til alle seks (ejes af D32a/D46) ----------
const forside = existsSync(join(DOCS, 'index.html')) ? readFileSync(join(DOCS, 'index.html'), 'utf8') : '';
const ikkeLinket = SIDER.filter((S) => !forside.includes(`href="${S.url.slice(SITE.length)}"`)).map((S) => S.url.slice(SITE.length));
if (ikkeLinket.length) console.log(`OBS: forsiden linker ikke til ${ikkeLinket.join(', ')} (forsidens links ejes af D32a/D46, ikke af denne del)`);

if (roed.length) {
  console.log(roed.join('\n'));
  console.log(`\nRØD: ${roed.length} mangler, ${ok} kontroller i orden`);
  process.exit(1);
}
console.log(`GROEN: ${ok} kontroller paa ${SIDER.length} sider`);
process.exit(0);
