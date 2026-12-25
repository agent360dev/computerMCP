#!/usr/bin/env node
// D46 (E6): hver side på computermcp.dev kan nås fra forsiden, og sitemap.xml og llms.txt
// dækker hver side. Sidelisten udledes af docs/**/*.html i træet (ingen fast liste),
// så sider, der kommer til (D43-D45), skal også være dækket.
//
// Kør:  node test/side-alle-naas.mjs        (kun Node's indbyggede moduler, ingen net)
// Exit: 0 = grøn · 1 = RØD (linjerne "RØD: ..." siger præcis hvad der mangler) · 2 = opsætning/selvtest
//
// Hvad der måles:
//  1. sitemap.xml  - hver side har en <loc> (https://computermcp.dev/<sti>), ingen dubletter,
//                    ingen poster uden side; findes <lastmod> et sted, skal alle poster have en gyldig dato.
//  2. llms.txt     - hver side står med sin fulde adresse og en beskrivelse (mindst 8 bogstaver på
//                    linjen eller de indrykkede linjer under); alle computermcp.dev-adresser findes i træet;
//                    markørerne "# FORBEHOLD" / "# /FORBEHOLD" er bevaret.
//  3. forsiden     - docs/index.html linker direkte til hver side med <a href> i ren HTML (kommentarer,
//                    script og template tæller ikke), og et crawl fra forsiden når hver side på højst 2 klik;
//                    ingen brudte side-links på forsiden; markørerne FORBEHOLD og STJERNER er bevaret.
//  4. forbudte vendinger (relative tider, "not released yet", "coming soon") i sitemap og llms.txt.
// docs/assets/nav.html (D41) og de øvrige siders topbjælke og bund (D41/D42/D43-D45) måles IKKE her:
// de er inline-kopier, som D41 og D42a-d prøver; nye sider kommer i menuerne i en senere runde.
// Selve prøven kører først et selvtest på syntetiske mini-sites, så en fejl i prøven selv giver exit 2
// og ikke en falsk grøn/rød.

import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, writeFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'side-alle-naas-')));
process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));

const SITE = 'https://computermcp.dev';
const SITE_HOSTS = new Set(['computermcp.dev', 'www.computermcp.dev']);
const MAX_KLIK = 2;

// ---------- hjælpere ----------
function walk(dir, prefix = '') {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const rel = prefix + e.name;
    if (e.isDirectory()) out.push(...walk(join(dir, e.name), rel + '/'));
    else if (e.isFile()) out.push(rel);
  }
  return out.sort();
}

const urlSti = (rel) => (rel === 'index.html' ? '' : rel.endsWith('/index.html') ? rel.slice(0, -'index.html'.length) : rel);

function erNoindex(raw) {
  for (const m of raw.matchAll(/<meta\b[^>]*>/gi)) {
    const t = m[0];
    if (/name\s*=\s*["']?robots["']?/i.test(t) && /content\s*=\s*["'][^"']*noindex/i.test(t)) return true;
  }
  return false;
}

function erSide(rel, raw) {
  const segs = rel.split('/');
  const name = segs[segs.length - 1];
  if (rel === '404.html') return false;
  if (segs.some((s) => s.startsWith('_') || s.startsWith('.'))) return false;
  if (rel.startsWith('assets/')) return false; // delte fragmenter, fx assets/nav.html
  if (/^google[0-9a-f]{8,}\.html$/i.test(name) || /^yandex_[0-9a-f]+\.html$/i.test(name) || /^msvalidate/i.test(name) || /verification/i.test(name) || /^BingSiteAuth/i.test(name)) return false;
  if (erNoindex(raw)) return false;
  return true;
}

function stripSkjult(raw) {
  return raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '')
    .replace(/<template\b[\s\S]*?<\/template\s*>/gi, '');
}

const afkod = (s) => s.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();

function hrefs(raw) {
  const t = stripSkjult(raw);
  const out = [];
  for (const m of t.matchAll(/<a\s(?:[^>]*?\s)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) out.push(afkod(m[1] ?? m[2] ?? m[3] ?? ''));
  return out;
}

// href -> sti på computermcp.dev (starter med "/"), eller null for ekstern/mailto/anker
function tilSti(href, fraSti) {
  if (!href || href.startsWith('#')) return null;
  if (/^(mailto:|tel:|sms:|javascript:|data:)/i.test(href)) return null;
  let u;
  try { u = new URL(href, SITE + '/' + fraSti); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!SITE_HOSTS.has(u.hostname)) return null;
  return u.pathname;
}

function filFor(DOCS, p) {
  let rel;
  try { rel = decodeURIComponent(p); } catch { rel = p; }
  rel = rel.replace(/^\/+/, '');
  if (rel.split('/').includes('..')) return null;
  const sidste = rel.split('/').pop();
  const kandidater = [];
  if (rel === '' || rel.endsWith('/')) kandidater.push(rel + 'index.html');
  else if (/\.[A-Za-z0-9]+$/.test(sidste)) kandidater.push(rel);
  else kandidater.push(rel + '/index.html', rel + '.html');
  for (const c of kandidater) {
    const f = join(DOCS, c);
    if (existsSync(f) && statSync(f).isFile()) return c;
  }
  return null;
}

const siderLignende = (p) => p.endsWith('/') || /\.html?$/i.test(p) || !/\.[A-Za-z0-9]+$/.test(p.split('/').pop());
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const liste = (arr, n = 12) => arr.slice(0, n).join(', ') + (arr.length > n ? ` ... og ${arr.length - n} flere` : '');

const FORBUDT = [
  /\b(days?|weeks?|months?|years?) ago\b/i,
  /\blast (week|month|year|quarter)\b/i,
  /\brecently\b/i,
  /\bnot released yet\b/i,
  /\bcoming soon\b/i,
  /\bjust (released|launched|shipped)\b/i,
];

// ---------- selve målingen ----------
function audit(DOCS) {
  const errors = [];
  const err = (m) => errors.push(m);

  const sider = new Map(); // rel -> {rel, sti, url, raw}
  for (const rel of walk(DOCS).filter((f) => f.endsWith('.html'))) {
    const raw = readFileSync(join(DOCS, rel), 'utf8');
    if (!erSide(rel, raw)) continue;
    const sti = urlSti(rel);
    sider.set(rel, { rel, sti, url: SITE + '/' + sti, raw });
  }
  const urls = [...sider.values()].map((s) => s.url);
  const urlSæt = new Set(urls);

  // --- 1. sitemap.xml ---
  const smFil = join(DOCS, 'sitemap.xml');
  if (!existsSync(smFil)) err('sitemap.xml findes ikke');
  else {
    const xml = readFileSync(smFil, 'utf8');
    if (!/<urlset\b/.test(xml)) err('sitemap.xml mangler <urlset>');
    const poster = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => ({
      loc: afkod((m[1].match(/<loc>\s*([^<]*?)\s*<\/loc>/) || [])[1] || ''),
      lastmod: (m[1].match(/<lastmod>\s*([^<]*?)\s*<\/lastmod>/) || [])[1],
    }));
    if (poster.length === 0) err('sitemap.xml har ingen <url>-poster');
    const locs = poster.map((p) => p.loc);
    const mangler = urls.filter((u) => !locs.includes(u));
    if (mangler.length) err(`sitemap.xml mangler ${mangler.length} sider: ${liste(mangler)}`);
    const dubletter = [...new Set(locs.filter((l, i) => locs.indexOf(l) !== i))];
    if (dubletter.length) err(`sitemap.xml har dubletter: ${liste(dubletter)}`);
    const døde = locs.filter((l) => !urlSæt.has(l));
    if (døde.length) err(`sitemap.xml har poster uden side i træet (eller på en side, der ikke skal indekseres): ${liste(døde)}`);
    if (poster.some((p) => p.lastmod !== undefined)) {
      const uden = poster.filter((p) => p.lastmod === undefined).map((p) => p.loc);
      const ugyldige = poster.filter((p) => p.lastmod !== undefined && !(/^\d{4}-\d{2}-\d{2}(T[0-9:.+\-Z]+)?$/.test(p.lastmod) && !Number.isNaN(Date.parse(p.lastmod)))).map((p) => `${p.loc} (${p.lastmod})`);
      if (uden.length) err(`sitemap.xml: <lastmod> findes, men mangler på: ${liste(uden)}`);
      if (ugyldige.length) err(`sitemap.xml: ugyldig <lastmod>: ${liste(ugyldige)}`);
    }
  }

  // --- 2. llms.txt ---
  const llFil = join(DOCS, 'llms.txt');
  if (!existsSync(llFil)) err('llms.txt findes ikke');
  else {
    const txt = readFileSync(llFil, 'utf8');
    const linjer = txt.split('\n');
    for (const m of ['# FORBEHOLD', '# /FORBEHOLD']) if (!txt.includes(m)) err(`llms.txt har mistet markøren "${m}" (sync-tal.py skriver mellem dem)`);
    const mangler = [];
    const udenTekst = [];
    for (const u of urls) {
      const re = new RegExp(esc(u) + '(?![A-Za-z0-9_\\-/]|\\.[A-Za-z0-9])', 'g');
      let fundet = false;
      let beskrevet = false;
      linjer.forEach((l, i) => {
        if (!re.test(l)) { re.lastIndex = 0; return; }
        re.lastIndex = 0;
        fundet = true;
        let tekst = l.replace(new RegExp(esc(u), 'g'), ' ');
        for (let j = i + 1; j < linjer.length && /^\s+\S/.test(linjer[j]); j++) tekst += ' ' + linjer[j];
        if (tekst.replace(/[^A-Za-zÀ-ÿ]/g, '').length >= 8) beskrevet = true;
      });
      if (!fundet) mangler.push(u);
      else if (!beskrevet) udenTekst.push(u);
    }
    if (mangler.length) err(`llms.txt mangler ${mangler.length} sider: ${liste(mangler)}`);
    if (udenTekst.length) err(`llms.txt nævner siderne uden beskrivelse (mindst 8 bogstaver på linjen eller de indrykkede linjer under): ${liste(udenTekst)}`);
    const døde = new Set();
    for (const m of txt.matchAll(/https?:\/\/(?:www\.)?computermcp\.dev[^\s)>\]"'`<]*/g)) {
      const u = m[0].replace(/[.,;:!?]+$/, '');
      const p = tilSti(u, '');
      if (p !== null && !filFor(DOCS, p)) døde.add(u);
    }
    if (døde.size) err(`llms.txt peger på adresser, der ikke findes i træet: ${liste([...døde])}`);
  }

  // --- 3. forsiden og crawl ---
  const forside = sider.get('index.html');
  if (!forside) err('docs/index.html er ikke en side i træet');
  else {
    const rå = readFileSync(join(DOCS, 'index.html'), 'utf8');
    for (const m of ['<!-- FORBEHOLD -->', '<!-- /FORBEHOLD -->', '<!-- STJERNER -->', '<!-- /STJERNER -->']) {
      if (!rå.includes(m)) err(`forsiden har mistet markøren ${m} (sync-tal.py / stjerner.py skriver mellem dem)`);
    }
    const graf = new Map(); // rel -> Set(rel af sider)
    const brudt = new Set();
    for (const s of sider.values()) {
      const ud = new Set();
      for (const h of hrefs(s.raw)) {
        const p = tilSti(h, s.sti);
        if (p === null) continue;
        const f = filFor(DOCS, p);
        if (f && sider.has(f)) ud.add(f);
        else if (!f && s.rel === 'index.html' && siderLignende(p)) brudt.add(h);
      }
      graf.set(s.rel, ud);
    }
    if (brudt.size) err(`forsiden har links til sider, der ikke findes: ${liste([...brudt])}`);
    const andre = [...sider.values()].filter((s) => s.rel !== 'index.html');
    const ikkeDirekte = andre.filter((s) => !graf.get('index.html').has(s.rel)).map((s) => '/' + s.sti);
    if (ikkeDirekte.length) err(`forsiden linker ikke direkte (<a href> i ren HTML) til ${ikkeDirekte.length} sider: ${liste(ikkeDirekte)}`);
    const dist = new Map([['index.html', 0]]);
    const kø = ['index.html'];
    while (kø.length) {
      const x = kø.shift();
      for (const y of graf.get(x) || []) if (!dist.has(y)) { dist.set(y, dist.get(x) + 1); kø.push(y); }
    }
    const ikkeNået = andre.filter((s) => !dist.has(s.rel)).map((s) => '/' + s.sti);
    const forDybt = andre.filter((s) => dist.has(s.rel) && dist.get(s.rel) > MAX_KLIK).map((s) => `/${s.sti} (${dist.get(s.rel)} klik)`);
    if (ikkeNået.length) err(`crawl fra forsiden (ren HTML) når ikke ${ikkeNået.length} sider: ${liste(ikkeNået)}`);
    if (forDybt.length) err(`sider, der kræver mere end ${MAX_KLIK} klik fra forsiden: ${liste(forDybt)}`);
  }

  // --- 4. forbudte vendinger i de filer, denne del ejer ---
  for (const f of ['llms.txt', 'sitemap.xml']) {
    if (!existsSync(join(DOCS, f))) continue;
    const t = readFileSync(join(DOCS, f), 'utf8');
    const ramt = FORBUDT.map((re) => (t.match(re) || [])[0]).filter(Boolean);
    if (ramt.length) err(`${f} indeholder forbudte vendinger (relative tider / "ikke udgivet endnu"): ${liste(ramt)}`);
  }

  return { errors, antal: sider.size };
}

// ---------- selvtest på syntetiske mini-sites ----------
let sitesLavet = 0;
function lavSite(filer) {
  const rod = join(BASE, `site${++sitesLavet}`, 'docs');
  for (const [p, c] of Object.entries(filer)) {
    const f = join(rod, p);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, c);
  }
  return rod;
}

const LD = '<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","name":"x"}</script>';
const sideHtml = (links = '', head = LD) => `<!doctype html><html><head><title>t</title>${head}</head><body>${links}</body></html>`;
const relAf = (u) => (u === '' ? 'index.html' : u.endsWith('/') ? u + 'index.html' : u);

function gen(o = {}) {
  const urls = o.urls ?? ['', 'a/', 'b.html', 'c/d/'];
  const forside = o.forside ?? urls.filter((u) => u !== '');
  const f = {};
  for (const u of urls) {
    if (u === '') {
      f['index.html'] = sideHtml(
        '<!-- FORBEHOLD -->\n<!-- /FORBEHOLD -->\n<!-- STJERNER -->\n<!-- /STJERNER -->\n' + forside.map((l) => `<a class="x" href="./${l}">${l}</a>`).join('\n') + (o.indexExtra ?? ''),
      );
    } else {
      f[relAf(u)] = sideHtml((o.sideLinks?.[u] ?? []).map((l) => `<a href="/${l}">${l}</a>`).join(''));
    }
  }
  f['404.html'] = sideHtml('<a href="/">hjem</a>', '');
  f['google0123456789abcdef.html'] = 'google-site-verification: google0123456789abcdef.html';
  f['skjult.html'] = sideHtml('', '<meta name="robots" content="noindex">' + LD);
  const smUrls = o.sitemapUrls ?? urls;
  f['sitemap.xml'] = o.sitemap ?? `<?xml version="1.0"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${smUrls.map((u) => `  <url><loc>${SITE}/${u}</loc>${o.lastmod ? `<lastmod>${o.lastmod}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`;
  const llUrls = o.llmsUrls ?? urls;
  f['llms.txt'] = o.llms ?? `# Test\n\n# FORBEHOLD\n# /FORBEHOLD\n\n## Pages\n\n${llUrls.map((u) => `- ${SITE}/${u} - what this page is about\n  and one more line`).join('\n')}\n`;
  for (const [p, c] of Object.entries(o.override ?? {})) { if (c === null) delete f[p]; else f[p] = c; }
  return f;
}

function selvtest() {
  const fejl = [];
  const forvent = (navn, filer, pred) => {
    const r = audit(lavSite(filer));
    if (!pred(r.errors)) fejl.push(`${navn} (fik: ${r.errors.length ? r.errors.join(' | ') : 'ingen fejl'})`);
  };
  const ingen = (e) => e.length === 0;
  const har = (...dele) => (e) => e.some((x) => dele.every((d) => x.includes(d)));

  forvent('god site er grøn', gen(), ingen);
  forvent('god site med lastmod overalt er grøn', gen({ lastmod: '2026-12-21' }), ingen);
  forvent('sitemap mangler en side', gen({ sitemapUrls: ['', 'a/', 'c/d/'] }), har('sitemap.xml mangler', 'b.html'));
  forvent('sitemap-dublet', gen({ sitemapUrls: ['', 'a/', 'a/', 'b.html', 'c/d/'] }), har('sitemap.xml har dubletter', '/a/'));
  forvent('sitemap-post uden side', gen({ sitemapUrls: ['', 'a/', 'b.html', 'c/d/', 'vaek/'] }), har('sitemap.xml har poster uden side', 'vaek/'));
  forvent('404 i sitemap', gen({ sitemapUrls: ['', 'a/', 'b.html', 'c/d/', '404.html'] }), har('sitemap.xml har poster uden side', '404.html'));
  forvent('noindex-side i sitemap', gen({ sitemapUrls: ['', 'a/', 'b.html', 'c/d/', 'skjult.html'] }), har('sitemap.xml har poster uden side', 'skjult.html'));
  forvent('lastmod kun på nogle', gen({ sitemap: `<urlset><url><loc>${SITE}/</loc><lastmod>2026-12-21</lastmod></url><url><loc>${SITE}/a/</loc></url><url><loc>${SITE}/b.html</loc></url><url><loc>${SITE}/c/d/</loc></url></urlset>` }), har('<lastmod> findes, men mangler'));
  forvent('ugyldig lastmod', gen({ lastmod: 'i går' }), har('ugyldig <lastmod>'));
  forvent('llms mangler en side', gen({ llmsUrls: ['', 'a/', 'c/d/'] }), har('llms.txt mangler', 'b.html'));
  forvent('llms: adresse uden skråstreg i enden tæller ikke', gen({ llms: `# FORBEHOLD\n# /FORBEHOLD\n- ${SITE}/ - the front page\n- ${SITE}/a - page a is here\n- ${SITE}/b.html - page b is here\n- ${SITE}/c/d/ - page d is here\n` }), har('llms.txt mangler', `${SITE}/a/`));
  forvent('llms: længere adresse er ikke den korte', gen({ llms: `# FORBEHOLD\n# /FORBEHOLD\n- ${SITE}/ - the front page\n- ${SITE}/a/more.html - something else\n- ${SITE}/b.html - page b is here\n- ${SITE}/c/d/ - page d is here\n` }), har('llms.txt mangler', `${SITE}/a/`));
  forvent('llms: nøgen adresse uden tekst', gen({ llms: `# FORBEHOLD\n# /FORBEHOLD\n- ${SITE}/ - the front page\n- ${SITE}/a/\n- ${SITE}/b.html - page b is here\n- ${SITE}/c/d/ - page d is here\n` }), har('llms.txt nævner siderne uden beskrivelse', '/a/'));
  forvent('llms: beskrivelse på indrykket linje under', gen({ llms: `# FORBEHOLD\n# /FORBEHOLD\n- ${SITE}/ -\n  the front page and install\n- ${SITE}/a/ -\n  page a is described here\n- ${SITE}/b.html - page b is here\n- ${SITE}/c/d/ - page d is here\n` }), ingen);
  forvent('llms: død adresse', gen({ llms: gen()['llms.txt'] + `- ${SITE}/vaek/ - gone for good\n` }), har('llms.txt peger på adresser', 'vaek/'));
  forvent('llms: markør væk', gen({ llms: gen()['llms.txt'].replace('# /FORBEHOLD', '') }), har('llms.txt har mistet markøren "# /FORBEHOLD"'));
  forvent('llms: forbudt vending', gen({ llms: gen()['llms.txt'] + '\nWe shipped the fix recently.\n' }), har('llms.txt indeholder forbudte vendinger'));
  forvent('forsiden mangler et direkte link', gen({ forside: ['a/', 'c/d/'], sideLinks: { 'a/': ['b.html'] } }), har('forsiden linker ikke direkte', '/b.html'));
  forvent('link kun i kommentar og script tæller ikke', gen({ forside: ['a/', 'c/d/'], indexExtra: '<!-- <a href="./b.html">b</a> --><script>var s=\'<a href="./b.html">b</a>\';</script><template><a href="./b.html">b</a></template>' }), har('crawl fra forsiden (ren HTML) når ikke', '/b.html'));
  forvent('kæde på tre klik', gen({ urls: ['', 'p1/', 'p2/', 'p3/'], forside: ['p1/'], sideLinks: { 'p1/': ['p2/'], 'p2/': ['p3/'] } }), har('mere end 2 klik', '/p3/'));
  forvent('forældreløs side', gen({ urls: ['', 'a/', 'b.html'], forside: ['a/'] }), har('crawl fra forsiden (ren HTML) når ikke', '/b.html'));
  forvent('to klik er nok til crawl, men ikke til direkte link', gen({ urls: ['', 'a/', 'b.html'], forside: ['a/'], sideLinks: { 'a/': ['b.html'] } }), (e) => e.length === 1 && e[0].includes('forsiden linker ikke direkte'));
  forvent('brudt link på forsiden', gen({ indexExtra: '<a href="./nope/">x</a>' }), har('forsiden har links til sider, der ikke findes', 'nope/'));
  forvent('billed- og ekstern link på forsiden er ok', gen({ indexExtra: '<a href="/logo.svg">l</a><a href="https://github.com/x/y">g</a><a href="mailto:a@b.dk">m</a><a href="#top">t</a>' }), ingen);
  forvent('forsidens markør væk', gen({ override: { 'index.html': gen()['index.html'].replace('<!-- STJERNER -->', '') } }), har('forsiden har mistet markøren <!-- STJERNER -->'));
  forvent('assets/nav.html er et delt fragment og kræves ikke (selv uden links til siderne)', gen({ override: { 'assets/nav.html': '<nav><a href="/a/">A</a></nav>' } }), ingen);
  forvent('uden assets/nav.html er alt som før', gen(), ingen);
  return fejl;
}

// ---------- kørsel ----------
const ROD = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROD, 'docs');
if (!existsSync(join(DOCS, 'index.html'))) {
  console.error(`OPSÆTNING: docs/index.html findes ikke under ${ROD} - kør prøven fra repoets rod som node test/side-alle-naas.mjs`);
  process.exit(2);
}

let selvFejl;
try { selvFejl = selvtest(); } catch (e) { selvFejl = [`selvtestet kastede: ${e && e.stack ? e.stack : e}`]; }
if (selvFejl.length) {
  console.error('PRØVEFEJL (selvtest af prøven selv, ikke af siden):');
  for (const f of selvFejl) console.error('  - ' + f);
  process.exit(2);
}

const { errors, antal } = audit(DOCS);
if (errors.length) {
  for (const e of errors) console.log('RØD: ' + e);
  console.log(`RØD: ${errors.length} fund over ${antal} sider i docs/ (sidelisten er udledt af træet)`);
  process.exit(1);
}
console.log(`GRØN: alle ${antal} sider står i sitemap.xml og llms.txt, er linket direkte fra forsiden og nås på højst ${MAX_KLIK} klik i ren HTML`);
