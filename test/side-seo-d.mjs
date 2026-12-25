#!/usr/bin/env node
// side-seo-d.mjs - D32d (spor W, planens del B2, bundt d): head og strukturdata (SEO, GEO, AEO)
// paa seks sider: docs/install-vscode, docs/uninstall, docs/when-not-to-use,
// learn/computer-use-mcp, learn/mcp-security, learn/owasp-mcp-top-10.
//
// Maaler kun denne dels egen leverance, statisk paa HTML-filerne (kun Nodes egne moduler, intet net,
// ingen vindue). Den kraever aldrig en anden dels fil: interne henvisninger tjekkes mod det, der
// findes i traeet. Version i SoftwareApplication laeses fra den udgivne pin i traeet
// (plugin/.claude-plugin/plugin.json), ikke fra en fast tekst.
//
// Udgang: 0 = groen, 1 = roed ("RØD: ..." pr. fund), 2 = opsaetningsproblem (SETUP: ...).
import { readFileSync, existsSync, statSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'side-seo-d-')));
process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));
process.on('uncaughtException', (e) => {
  console.error('SETUP: ' + ((e && e.stack) || e));
  process.exit(2);
});
const setup = (m) => {
  console.error('SETUP: ' + m);
  process.exit(2);
};

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
if (!existsSync(join(DOCS, 'index.html'))) setup('docs/index.html findes ikke under ' + ROOT);
let VERSION;
try {
  VERSION = JSON.parse(readFileSync(join(ROOT, 'plugin/.claude-plugin/plugin.json'), 'utf8')).version;
} catch (e) {
  setup('plugin/.claude-plugin/plugin.json kan ikke laeses: ' + e.message);
}
if (!/^\d+\.\d+\.\d+$/.test(VERSION || '')) setup('plugin.json har ingen version af formen x.y.z');

// ---------------------------------------------------------------- aftalen
const SITE = 'https://computermcp.dev';
const SW_ID = SITE + '/#software';
const IMG = SITE + '/og-image.jpg';
const SUFFIX = ' · Computer MCP';
const MIN_MODIFIED = '2026-12-21';
const TODAY = new Date().toISOString().slice(0, 10);

const SW_EXPECT = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  '@id': SW_ID,
  name: 'Computer MCP',
  alternateName: ['Computer MCP', 'Agent360 Computer MCP', 'computerMCP', '@agent360/computer-mcp'],
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'macOS 14 or later',
  softwareVersion: VERSION,
  url: SITE + '/',
  license: 'https://opensource.org/licenses/MIT',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  sameAs: ['https://github.com/agent360dev/computerMCP', 'https://www.npmjs.com/package/@agent360/computer-mcp'],
};

const PAGES = [
  {
    key: 'install-vscode',
    file: 'docs/docs/install-vscode/index.html',
    canon: SITE + '/docs/install-vscode/',
    ogTitle: 'Install Computer MCP for VS Code',
    desc: 'Install Computer MCP in VS Code in three steps: add the server, grant two macOS permissions, restart and verify. About two minutes, no account or API key.',
    published: '2026-09-19',
    faqMin: 7,
    markers: [[/\b\d+ tools\b/g, 1, 'N tools'], [/\b\d+ read tools\b/g, 1, 'N read tools'], [/eighteen write tools/g, 1, 'eighteen write tools']],
    howto: {
      name: 'Install Computer MCP for VS Code',
      totalTime: 'PT2M',
      steps: [
        ['Add the server to VS Code', '#step-1'],
        ['Grant two macOS permissions', '#step-2'],
        ['Restart and verify', '#step-3'],
      ],
    },
  },
  {
    key: 'uninstall',
    file: 'docs/docs/uninstall/index.html',
    canon: SITE + '/docs/uninstall/',
    ogTitle: 'Uninstall Computer MCP and remove its data',
    desc: 'Remove Computer MCP, delete its state folder and local data, and revoke the macOS permissions it was given. Three steps.',
    published: '2026-09-19',
    faqMin: 7,
    markers: [],
    howto: {
      name: 'Uninstall Computer MCP',
      totalTime: null,
      steps: [
        ['Unregister it from your MCP client', '#remove-it-in-three-steps'],
        ['Delete what it wrote', '#remove-it-in-three-steps'],
        ['Revoke the two macOS permissions', '#remove-it-in-three-steps'],
      ],
    },
  },
  {
    key: 'when-not-to-use',
    file: 'docs/docs/when-not-to-use/index.html',
    canon: SITE + '/docs/when-not-to-use/',
    ogTitle: 'When NOT to use Computer MCP',
    desc: 'Where Computer MCP is the wrong tool: it is not a sandbox, needs a logged-in Mac, is macOS only, and browsers have better tools.',
    published: '2026-09-19',
    faqMin: 7,
    markers: [],
    howto: null,
  },
  {
    key: 'computer-use-mcp',
    file: 'docs/learn/computer-use-mcp/index.html',
    canon: SITE + '/learn/computer-use-mcp/',
    ogTitle: 'What is a computer-use MCP server?',
    desc: 'How computer-use MCP servers work on macOS: the accessibility tree versus pixels versus a shell, and seven questions to ask before one runs on your Mac.',
    published: '2026-09-19',
    faqMin: 8,
    markers: [[/\b\d+ tools\b/g, 1, 'N tools']],
    howto: null,
  },
  {
    key: 'mcp-security',
    file: 'docs/learn/mcp-security/index.html',
    canon: SITE + '/learn/mcp-security/',
    ogTitle: 'MCP security checklist for macOS agents',
    desc: 'MCP security in practice: the risks a server creates, a checklist for your own config, and the controls that bound the damage, with the tests named.',
    published: '2026-09-18',
    faqMin: 4,
    markers: [],
    howto: null,
    aboutThings: ['Model Context Protocol', 'Computer security'],
    crumbs: 2,
  },
  {
    key: 'owasp-mcp-top-10',
    file: 'docs/learn/owasp-mcp-top-10/index.html',
    canon: SITE + '/learn/owasp-mcp-top-10/',
    ogTitle: 'OWASP MCP Top 10 on macOS, risk by risk',
    desc: 'All ten OWASP MCP risk categories, and what one macOS computer-use server does about each, including the four it does not own or cannot close.',
    published: '2026-09-19',
    faqMin: 7,
    markers: [[/\b\d+ tools\b/g, 1, 'N tools'], [/\b\d+ in read-only\b/g, 1, 'N in read-only']],
    howto: null,
  },
];

const FORBIDDEN = [
  /\b(?:months?|weeks?|days?) ago\b/i,
  /\blast (?:week|month|year)\b/i,
  /\brecently\b/i,
  /\bnot (?:been )?(?:released|published) yet\b/i,
  /\bcoming soon\b/i,
];
const TRACKER = /gtag|googletagmanager|google-analytics|plausible\.io|fathom|hotjar|clarity\.ms|matomo|segment\.com|mixpanel/i;

// ---------------------------------------------------------------- hjaelpere
const fails = [];
let n = 0;
const check = (page, cond, msg) => {
  n++;
  if (!cond) fails.push('RØD: ' + page + ': ' + msg);
};

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", middot: '·', rarr: '→', larr: '←', nbsp: ' ', mdash: '—', ndash: '–', hellip: '…' };
const dec = (s) =>
  s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENT[e.toLowerCase()] ?? m;
  });
const strip = (h) =>
  dec(
    h
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<script[\s\S]*?<\/script>/g, ' ')
      .replace(/<style[\s\S]*?<\/style>/g, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
const visibleOf = (html) => {
  const i = html.indexOf('</head>');
  return strip(i < 0 ? html : html.slice(i));
};
const squeeze = (s) => s.replace(/\s+/g, '');
const norm = (v) => {
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])]));
  return v;
};
const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const strings = (v, out = []) => {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
};
const countMatches = (s, re) => (s.match(re) || []).length;

const metaTag = (head, attr, key) => {
  const tags = (head.match(/<meta\b[^>]*>/g) || []).filter((t) => t.includes(attr + '="' + key + '"'));
  return tags;
};
const strictMeta = (page, head, attr, key) => {
  const tags = metaTag(head, attr, key);
  check(page, tags.length === 1, `skal have præcis én <meta ${attr}="${key}"> (har ${tags.length})`);
  if (tags.length !== 1) return null;
  const m = tags[0].match(new RegExp('^<meta ' + attr + '="' + key + '" content="([^"]*)">$'));
  check(page, !!m, `<meta ${attr}="${key}"> skal være helt og have præcis ét content-felt uden rå citationstegn (fandt ${tags[0].slice(0, 120)})`);
  return m ? dec(m[1]) : null;
};

const resolveInternal = (urlStr, baseUrl) => {
  let u;
  try {
    u = new URL(urlStr, baseUrl);
  } catch {
    return { bad: true };
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.hostname !== 'computermcp.dev') return { skip: true };
  let f = join(DOCS, decodeURIComponent(u.pathname));
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  return { file: f, exists: existsSync(f) && statSync(f).isFile(), frag: u.hash.slice(1), path: u.pathname };
};

const h2Section = (html, id) => {
  const re = new RegExp('<h2 id="' + id + '">([\\s\\S]*?)</h2>');
  const m = re.exec(html);
  if (!m) return null;
  const rest = html.slice(m.index + m[0].length);
  const next = rest.search(/<h2\b/);
  return { heading: strip(m[1]), body: next < 0 ? rest : rest.slice(0, next) };
};

// ---------------------------------------------------------------- pr. side
const seenTitles = new Map();
const seenDescs = new Map();

for (const p of PAGES) {
  const name = p.key;
  const abs = join(ROOT, p.file);
  if (!existsSync(abs)) {
    check(name, false, `filen ${p.file} findes ikke`);
    continue;
  }
  const html = readFileSync(abs, 'utf8');
  const headEnd = html.indexOf('</head>');
  const head = headEnd < 0 ? '' : html.slice(0, headEnd);
  check(name, headEnd > 0, 'siden mangler </head>');
  const vis = visibleOf(html);
  const visSq = squeeze(vis);
  const title = p.ogTitle + SUFFIX;
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

  // --- head: title og beskrivelse
  check(name, /<html[^>]*\blang="en"/.test(html), 'html skal have lang="en"');
  const titles = head.match(/<title>[\s\S]*?<\/title>/g) || [];
  check(name, titles.length === 1, `skal have præcis én <title> (har ${titles.length})`);
  const gotTitle = titles.length ? dec(titles[0].replace(/<\/?title>/g, '')) : '';
  check(name, gotTitle === title, `<title> skal være "${title}" (er "${gotTitle}")`);
  check(name, gotTitle.length >= 30 && gotTitle.length <= 60, `<title> skal være 30-60 tegn (er ${gotTitle.length})`);
  check(name, gotTitle.endsWith(SUFFIX), `<title> skal ende med "${SUFFIX}"`);
  if (seenTitles.has(gotTitle)) check(name, false, `<title> er ens med ${seenTitles.get(gotTitle)}`);
  seenTitles.set(gotTitle, name);

  const desc = strictMeta(name, head, 'name', 'description');
  check(name, desc === p.desc, `meta description skal være "${p.desc}" (er "${desc}")`);
  check(name, desc !== null && desc.length >= 110 && desc.length <= 160, `meta description skal være 110-160 tegn (er ${desc ? desc.length : 0})`);
  if (desc !== null) {
    if (seenDescs.has(desc)) check(name, false, `meta description er ens med ${seenDescs.get(desc)}`);
    seenDescs.set(desc, name);
  }

  // --- head: canonical, Open Graph, Twitter
  const canon = head.match(/<link\b[^>]*rel="canonical"[^>]*>/g) || [];
  check(name, canon.length === 1, `skal have præcis ét canonical-link (har ${canon.length})`);
  const canonHref = canon.length ? (canon[0].match(/\bhref="([^"]*)"/) || [])[1] : null;
  check(name, canonHref === p.canon, `canonical skal være ${p.canon} (er ${canonHref})`);
  const expectMeta = [
    ['property', 'og:type', 'article'],
    ['property', 'og:title', p.ogTitle],
    ['property', 'og:description', p.desc],
    ['property', 'og:url', p.canon],
    ['property', 'og:image', IMG],
    ['property', 'og:site_name', 'Computer MCP'],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', p.ogTitle],
    ['name', 'twitter:description', p.desc],
    ['name', 'twitter:image', IMG],
  ];
  for (const [attr, key, want] of expectMeta) {
    const got = strictMeta(name, head, attr, key);
    check(name, got === want, `${key} skal være "${want}" (er "${got}")`);
  }
  check(name, existsSync(join(DOCS, 'og-image.jpg')), 'docs/og-image.jpg skal findes (siden peger på den)');

  // --- ingen sporing
  const tags = html.match(/<(?:script|iframe|img|link|noscript)\b[^>]*>/g) || [];
  for (const t of tags) {
    const src = (t.match(/\b(?:src|href)="([^"]*)"/) || [])[1] || '';
    check(name, !(/^https?:\/\//.test(src) && TRACKER.test(src)), `ingen sporingsressource: ${t.slice(0, 100)}`);
  }
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/application\/ld\+json/.test(m[1])) continue;
    check(name, !TRACKER.test(m[1] + m[2]) && !/document\.cookie/.test(m[2]), 'ingen sporings- eller cookie-script');
  }
  check(name, !/Agent360dk/.test(html), 'skriv Agent360, ikke Agent360dk');

  // --- strukturdata
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  check(name, blocks.length >= 1, 'mangler strukturdata (application/ld+json)');
  const nodes = [];
  for (const b of blocks) {
    check(name, headEnd < 0 || b.index < headEnd, 'alle ld+json-blokke skal ligge i <head>');
    let parsed;
    try {
      parsed = JSON.parse(b[1]);
    } catch (e) {
      check(name, false, 'en ld+json-blok kan ikke læses som JSON: ' + e.message);
      continue;
    }
    for (const x of Array.isArray(parsed) ? parsed : [parsed]) {
      if (x && x['@graph']) nodes.push(...x['@graph']);
      else nodes.push(x);
    }
  }
  const ofType = (t) => nodes.filter((x) => x && x['@type'] === t);
  const one = (t) => {
    const arr = ofType(t);
    check(name, arr.length === 1, `skal have præcis én ${t} i strukturdata (har ${arr.length})`);
    return arr[0];
  };

  // SoftwareApplication: én fælles node med fast @id
  const sw = one('SoftwareApplication');
  if (sw) {
    check(name, same(sw, SW_EXPECT), `SoftwareApplication skal være præcis den fælles node med @id ${SW_ID} og softwareVersion ${VERSION} (udgivet pin i plugin.json). Fik: ${JSON.stringify(sw).slice(0, 300)}`);
  }

  // TechArticle
  const ta = one('TechArticle');
  if (ta) {
    check(name, ta.headline === p.ogTitle && ta.headline.length <= 110, `TechArticle.headline skal være "${p.ogTitle}" (er "${ta.headline}")`);
    check(name, ta.description === p.desc, 'TechArticle.description skal være lig med meta description');
    check(name, ta.url === p.canon, `TechArticle.url skal være ${p.canon} (er ${ta.url})`);
    check(name, same(ta.mainEntityOfPage, { '@type': 'WebPage', '@id': p.canon }), 'TechArticle.mainEntityOfPage skal være {"@type":"WebPage","@id":<canonical>}');
    check(name, ta.inLanguage === 'en', 'TechArticle.inLanguage skal være "en"');
    check(name, ta.datePublished === p.published, `TechArticle.datePublished skal være ${p.published} (er ${ta.datePublished})`);
    const dm = ta.dateModified;
    check(name, typeof dm === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dm), `TechArticle.dateModified skal være en dato (ÅÅÅÅ-MM-DD), er ${dm}`);
    if (typeof dm === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dm)) {
      check(name, dm >= ta.datePublished && dm >= MIN_MODIFIED && dm <= TODAY, `TechArticle.dateModified skal ligge mellem ${MIN_MODIFIED} og i dag (${TODAY}) og ikke før datePublished (er ${dm})`);
    }
    for (const role of ['author', 'publisher']) {
      check(name, ta[role] && ta[role]['@type'] === 'Organization' && ta[role].name === 'Agent360', `TechArticle.${role} skal være Organization Agent360`);
    }
    const about = [].concat(ta.about || []);
    check(name, about.some((a) => same(a, { '@id': SW_ID })), `TechArticle.about skal henvise til ${SW_ID} som {"@id":...}`);
    check(name, !about.some((a) => a && a['@type'] === 'SoftwareApplication'), 'TechArticle.about må ikke gentage hele SoftwareApplication (kun henvisning)');
    for (const t of p.aboutThings || []) check(name, about.some((a) => a && a['@type'] === 'Thing' && a.name === t), `TechArticle.about skal beholde Thing "${t}"`);
  }

  // BreadcrumbList
  const bl = one('BreadcrumbList');
  if (bl) {
    const items = bl.itemListElement || [];
    check(name, items.length >= 2 && (!p.crumbs || items.length === p.crumbs), `BreadcrumbList skal have mindst 2 led${p.crumbs ? ` (præcis ${p.crumbs})` : ''} (har ${items.length})`);
    check(name, items.every((it, i) => it['@type'] === 'ListItem' && it.position === i + 1), 'BreadcrumbList-led skal være ListItem med position 1..n');
    check(name, items.length > 0 && items[0].item === SITE + '/', `første brødkrumme skal pege på ${SITE}/`);
    const last = items[items.length - 1] || {};
    check(name, last.item === p.canon, `sidste brødkrumme skal pege på ${p.canon} (er ${last.item})`);
    check(name, last.name === p.ogTitle, `sidste brødkrumme skal hedde "${p.ogTitle}" (er "${last.name}")`);
    check(name, new Set(items.map((i) => i.item)).size === items.length, 'brødkrummernes adresser skal være forskellige');
  }

  // FAQPage: hvert spørgsmål og svar skal stå synligt på siden
  const faq = one('FAQPage');
  if (faq) {
    const qs = faq.mainEntity || [];
    check(name, qs.length >= p.faqMin, `FAQPage skal have mindst ${p.faqMin} spørgsmål (har ${qs.length})`);
    check(name, new Set(qs.map((q) => q.name)).size === qs.length, 'FAQ-spørgsmål skal være forskellige');
    for (const q of qs) {
      const a = q.acceptedAnswer && q.acceptedAnswer.text;
      check(name, q['@type'] === 'Question' && typeof q.name === 'string' && q.acceptedAnswer && q.acceptedAnswer['@type'] === 'Answer' && typeof a === 'string' && a.length >= 40, `FAQ-spørgsmål skal være Question med Answer: ${String(q.name).slice(0, 60)}`);
      if (typeof q.name === 'string') check(name, visSq.includes(squeeze(q.name)), `FAQ-spørgsmålet står ikke synligt på siden: "${q.name}"`);
      if (typeof a === 'string') check(name, visSq.includes(squeeze(a)), `FAQ-svaret står ikke ordret synligt på siden (spørgsmål: "${q.name}")`);
    }
  }

  // 22/12-2026 (SR4, SENERE 63 + 69): afinstallationssiden giver sletlinjen for .star-hint-markoeren,
  // har ikke den gamle trin-titel, og FAQ'en er ordret ens synligt og i strukturdata
  if (p.key === 'uninstall') {
    const SLET = 'rm -f ~/"Library/Application Support/agent360/computer-mcp/.star-hint"';
    const liste = (html.match(/<ol class="steps">([\s\S]*?)<\/ol>/) || [])[1] || '';
    check(name, strip(liste).includes(SLET), `den synlige trinliste mangler sletlinjen ${SLET}`);
    const trin = ofType('HowTo').flatMap((h) => h.step || []);
    check(name, trin.some((s) => String(s.text).includes(SLET)), `HowToStep i strukturdata mangler sletlinjen ${SLET}`);
    check(name, !/delete the one directory it wrote to/i.test(dec(html)), 'den gamle titel «Delete the one directory it wrote to» staar stadig paa siden');
    const synlig = new Map([...html.matchAll(/<details><summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>\s*<\/details>/g)].map((m) => [strip(m[1]), strip(m[2])]));
    const svar = ofType('FAQPage').flatMap((f) => f.mainEntity || []);
    check(name, synlig.size === svar.length, `synlig FAQ (${synlig.size}) og FAQPage (${svar.length}) skal have lige mange spørgsmål`);
    for (const q of svar) check(name, synlig.get(q.name) === q.acceptedAnswer?.text, `synligt FAQ-svar og FAQPage-svar er ikke ordret ens: "${q.name}"`);
    const fjern = svar.find((q) => q.name === 'How do I completely remove Computer MCP?');
    check(name, String(fjern?.acceptedAnswer?.text).includes(SLET), `FAQ-svaret om at fjerne alt mangler sletlinjen ${SLET}`);
  }

  // HowTo
  const hts = ofType('HowTo');
  if (!p.howto) {
    check(name, hts.length === 0, `siden skal ikke have HowTo (har ${hts.length})`);
  } else {
    check(name, hts.length === 1, `siden skal have præcis ét HowTo (har ${hts.length})`);
    const ht = hts[0];
    if (ht) {
      check(name, ht.name === p.howto.name, `HowTo.name skal være "${p.howto.name}" (er "${ht.name}")`);
      check(name, typeof ht.description === 'string' && ht.description.length >= 40, 'HowTo.description skal være en ægte beskrivelse (mindst 40 tegn)');
      if (p.howto.totalTime) check(name, ht.totalTime === p.howto.totalTime, `HowTo.totalTime skal være ${p.howto.totalTime} (er ${ht.totalTime})`);
      else check(name, ht.totalTime === undefined, 'HowTo.totalTime skal udelades (siden angiver ingen tid)');
      const steps = ht.step || [];
      check(name, steps.length === p.howto.steps.length, `HowTo skal have ${p.howto.steps.length} trin (har ${steps.length})`);
      p.howto.steps.forEach(([sname, frag], i) => {
        const s = steps[i] || {};
        check(name, s['@type'] === 'HowToStep' && s.position === i + 1, `HowTo-trin ${i + 1} skal være HowToStep med position ${i + 1}`);
        check(name, s.name === sname, `HowTo-trin ${i + 1} skal hedde "${sname}" (er "${s.name}")`);
        check(name, s.url === p.canon + frag, `HowTo-trin ${i + 1} skal have url ${p.canon + frag} (er ${s.url})`);
        check(name, ids.has(frag.slice(1)), `siden skal have et element med id="${frag.slice(1)}" (HowTo-trin ${i + 1} peger på det)`);
        check(name, vis.toLowerCase().includes(sname.toLowerCase()), `HowTo-trinnet "${sname}" skal stå synligt på siden`);
        check(name, typeof s.text === 'string' && s.text.length >= 30, `HowTo-trin ${i + 1} skal have en tekst (mindst 30 tegn)`);
        // alle kommandoer, stier og navne i trinnets tekst skal stå synligt på siden
        for (const tok of (s.text || '').match(/[~A-Za-z0-9_.\/-]+/g) || []) {
          const t = tok.replace(/[.]+$/, '');
          if (/[_~\/-]/.test(t) || /\w\.\w/.test(t)) check(name, vis.includes(t), `HowTo-trin ${i + 1} nævner "${t}", som ikke står synligt på siden`);
        }
      });
    }
  }

  // --- ingen relative tider og ingen "ikke udgivet"-tekst (synlig tekst og strukturdata)
  const everything = vis + ' ' + nodes.flatMap((x) => strings(x)).join(' ');
  for (const re of FORBIDDEN) check(name, !re.test(everything), `forbudt formulering ${re} findes på siden eller i strukturdata`);

  // --- sync-tal-mærker bevares
  for (const [re, min, label] of p.markers) {
    check(name, countMatches(vis, re) >= min, `mærket "${label}" (sync-tal) skal stå på siden mindst ${min} gang`);
  }

  // --- henvisninger: interne links og adresser i strukturdata skal findes i træet
  for (const m of html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)) {
    const href = dec(m[1]);
    if (href.startsWith('#')) {
      if (href.length > 1) check(name, ids.has(href.slice(1)), `link ${href} peger på et id, der ikke findes på siden`);
      continue;
    }
    const r = resolveInternal(href, p.canon);
    if (r.bad) check(name, false, `ugyldig adresse i link: ${href}`);
    else if (!r.skip) check(name, r.exists, `internt link ${href} peger på en fil, der ikke findes i træet`);
  }
  for (const s of nodes.flatMap((x) => strings(x))) {
    if (!s.startsWith(SITE)) continue;
    const r = resolveInternal(s, p.canon);
    if (r.bad || r.skip) continue;
    check(name, r.exists, `strukturdata peger på ${s}, som ikke findes i træet`);
    if (r.file === abs && r.frag) check(name, ids.has(r.frag), `strukturdata peger på #${r.frag}, som ikke findes på siden`);
  }

  // --- indholdsrettelser pr. side
  const h1s = html.match(/<h1\b/g) || [];
  check(name, h1s.length === 1, `siden skal have præcis én <h1> (har ${h1s.length})`);

  if (name === 'uninstall') {
    const sec = h2Section(html, 'remove-any-mcp-server');
    check(name, !!sec, 'mangler <h2 id="remove-any-mcp-server">');
    if (sec) {
      check(name, sec.heading === 'Remove any MCP server from Claude Code, Codex, Cursor, VS Code', `overskriften skal være "Remove any MCP server from Claude Code, Codex, Cursor, VS Code" (er "${sec.heading}")`);
      const text = strip(sec.body);
      for (const lit of ['claude mcp list', 'claude mcp remove', 'codex mcp list', 'codex mcp remove', '~/.cursor/mcp.json', '.cursor/mcp.json', 'mcpServers', 'MCP: List Servers', 'MCP: Open User Configuration', '.vscode/mcp.json']) {
        check(name, text.includes(lit), `afsnittet om at fjerne en MCP-server skal nævne "${lit}"`);
      }
      check(name, text.split(' ').length >= 60, `afsnittet om at fjerne en MCP-server skal være mindst 60 ord (er ${text.split(' ').length})`);
      check(name, /<a href="#remove-any-mcp-server">Remove any MCP server from Claude Code, Codex, Cursor, VS Code<\/a>/.test(html), 'indholdsfortegnelsen skal linke til #remove-any-mcp-server med overskriftens tekst');
    }
  }

  if (name === 'computer-use-mcp') {
    const sec = h2Section(html, 'mcp-server-accessibility-api-macos');
    check(name, !!sec, 'mangler <h2 id="mcp-server-accessibility-api-macos">');
    if (sec) {
      check(name, sec.heading === 'MCP server accessibility API macOS', `overskriften skal være "MCP server accessibility API macOS" (er "${sec.heading}")`);
      const text = strip(sec.body);
      check(name, text.split(' ').length >= 60, `afsnittet skal være mindst 60 ord (er ${text.split(' ').length})`);
      check(name, /Accessibility/.test(text) && /macOS/.test(text), 'afsnittet skal nævne både Accessibility og macOS');
      check(name, sec.body.includes('href="/docs/capability-matrix/"'), 'afsnittet skal linke til /docs/capability-matrix/');
      check(name, /<a href="#mcp-server-accessibility-api-macos">MCP server accessibility API macOS<\/a>/.test(html), 'indholdsfortegnelsen skal linke til #mcp-server-accessibility-api-macos');
    }
  }

  if (name === 'mcp-security') {
    const def = 'MCP security is the practice of bounding what a Model Context Protocol server can reach';
    const lede = (html.match(/<p class="lede">([\s\S]*?)<\/p>/) || [])[1];
    check(name, lede !== undefined && strip(lede).startsWith(def), 'første afsnit efter overskriften (lede) skal starte med definitionen "' + def + '..."');
    check(name, vis.split(def).length - 1 === 1, `definitionen skal stå præcis én gang i synlig tekst (står ${vis.split(def).length - 1})`);
    check(name, /<h2 id="an-mcp-security-checklist">An MCP security checklist<\/h2>/.test(html), 'mangler <h2 id="an-mcp-security-checklist">An MCP security checklist</h2>');
  }
}

// ---------------------------------------------------------------- afslutning
if (fails.length) {
  for (const f of fails) console.log(f);
  console.log(`RØD: ${fails.length} af ${n} kontroller faldt`);
  process.exit(1);
}
console.log(`GRØN: ${n} kontroller bestået på ${PAGES.length} sider (softwareVersion ${VERSION})`);
