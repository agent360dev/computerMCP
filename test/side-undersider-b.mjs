#!/usr/bin/env node
// side-undersider-b.mjs  --  D42b / planens del E2, bundt b
// Maaler de seks undersider, som del E2 (bundt b) ejer:
//   docs/blog/index.html, docs/blog/driving-macos-from-an-ai-agent.html,
//   docs/blog/screenshot-password-leak.html, docs/docs/capability-matrix/index.html,
//   docs/docs/install-claude-code/index.html, docs/docs/install-claude-desktop/index.html
// Hvad der maales (ren tekst i HTML-filerne, ingen browser, intet net, intet skrives):
//   [delt-css]   hver side linker praecis ét <link rel="stylesheet" href="/assets/site.css"> (D41 ejer filen)
//   [delt-js]    /assets/site.js er valgfri (forsiden har intet script); linkes den, er det én gang som <script src defer>
//   [inline-css] ingen tokens (:root, farver, mork tilstand), ingen base-, topbjaelke- eller bund-CSS inline laengere
//   [struktur]   én <header> foer én <main>, én <h1>, én <footer> efter <main>
//   [nav]        findes docs/assets/nav.html: siden bærer blokkene ORDRET mellem <!-- NAV --> og <!-- /NAV --> (skip-link + topbjælke)
//                og <!-- FOOTER --> og <!-- /FOOTER --> (bund; aria-current og stjernetallet frasorteret), topbjælken har alle NAV-blokkens
//                links og bunden alle FOOTER-blokkens (de to tælles HVER FOR SIG, ikke samlet), og <main> har id="main" (skip-linkets mål).
//                Findes nav.html ikke: et fast minimum
//   [tvaers]     topbjaelke og bund er ens paa alle seks sider (aria-current set til side) - i ren HTML
//   [ren-html]   intet script indlaeser eller bygger topbjaelken; kun JSON-LD og /assets/site.js maa vaere script
//   [head]       title, meta, canonical, ikoner og JSON-LD er uaendret mod det, der staar paa git HEAD
//                (B2/D32* ejer head'et); plus et fast gulv: title, description, canonical, og:*, twitter, JSON-LD
//   [tekst]      broedteksten og <h1> er bevaret (hero-illustrationen <figure class="viz"> maa faa nyt udtryk)
//   [maerke]     sync-tal.py's markoerer: «N tools»-tallene, forbehold-blokken og ankeret
//                <h2>The whole thing, in three steps</h2> paa installationssiderne
//   [film]       INGEN film paa de seks sider (chattens afgoerelse 21/12 ca. 15.5x: filmblokken hoerer til C2): ingen <video>/<audio>/
//                <source>/<track>, intet poster=, intet link/src til /film/ eller til .mp4/.webm/.vtt, ingen <figure class="install-film">
//   [forbudt]    ingen relative tider, ingen «coming soon»/«ikke udgivet»-tekst, ingen nye 0.5.0/Remote-omtaler
//   [sporing]    ingen sporing, ingen cookies, ingen eksterne scripts/stilark/billeder/iframes
//   [link]       interne links og ankre peger paa filer/id'er, der findes (D41/C2/D43/D44/D45's filer maa mangle)
//   [naas]       alle seks sider kan naas fra docs/index.html via almindelige <a href>-links
//   [selvtest]   hver kontrol bliver roed, naar siden knaekkes (mutationer i hukommelsen)
// Kraever IKKE, at D41's filer (assets/site.css, site.js, nav.html) findes i traeet; findes nav.html, goer de skaerpede [nav]-kontroller.
// Kun Node's egne moduler. Kalder kun `git show HEAD:<fil>` (laesning; HEAD~1 naar HEAD er loekkens dom-commit «loekke: <id> groen»); findes git/historik ikke,
// staar der «SPRUNGET OVER» for head- og tekst-sammenligningen, og de faste gulve gaelder stadig.
// Maaleunderstoettelse (aendrer intet i loekken): BASIS_DIR=<mappe> laeser «det, der stod foer» fra <mappe>/<fil> i stedet for git HEAD
// (bruges, naar afhaengighedernes ændringer ligger i arbejdstræet uden at være committet, se STAK.md).
// Exit 0 = groen, 1 = roed («RØD: ...»), 2 = opsaetning.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
const SITE = 'https://computermcp.dev';
const ANKER_H2 = '<h2>The whole thing, in three steps</h2>';

const SIDER = [
  { rel: 'docs/blog/index.html', url: '/blog/', blogforside: true },
  { rel: 'docs/blog/driving-macos-from-an-ai-agent.html', url: '/blog/driving-macos-from-an-ai-agent.html' },
  { rel: 'docs/blog/screenshot-password-leak.html', url: '/blog/screenshot-password-leak.html' },
  { rel: 'docs/docs/capability-matrix/index.html', url: '/docs/capability-matrix/' },
  { rel: 'docs/docs/install-claude-code/index.html', url: '/docs/install-claude-code/', anker: true },
  { rel: 'docs/docs/install-claude-desktop/index.html', url: '/docs/install-claude-desktop/', anker: true },
];

// Filer, andre dele ejer og bygger senere: links til dem maa godt mangle her. (/film/ staar IKKE her: siderne maa ikke pege paa filmen, den er C2's.)
const AFVENTER = [
  /^\/assets\//,
  /^\/docs\/install-(opencode|gemini-cli|windsurf|cline)\/?$/,
  /^\/compare\/(skydive-alternative|peekaboo|best-macos-mcp-servers|codex-computer-use|claude-computer-use)\/?$/,
  /^\/docs\/remove-mcp-server\/?$/,
];

if (!existsSync(DOCS) || !statSync(DOCS).isDirectory()) {
  console.error('OPSÆTNING: docs/ findes ikke under ' + ROOT + ' (kør prøven fra repoets rod)');
  process.exit(2);
}
for (const s of [...SIDER, { rel: 'docs/index.html' }]) {
  if (!existsSync(join(ROOT, s.rel))) {
    console.error('OPSÆTNING: ' + s.rel + ' findes ikke under ' + ROOT);
    process.exit(2);
  }
}

// ---------- hjaelpere (ren tekst, ingen biblioteker) ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', rarr: '→', larr: '←',
  ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', copy: '©', times: '×', check: '✓' };
const dec = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
  .replace(/&([a-z]+);/gi, (m, n) => (n in ENT ? ENT[n] : m));
const ws = (s) => s.replace(/\s+/g, ' ').trim();
const udenSkjult = (h) => h.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
  .replace(/<!--[\s\S]*?-->/g, ' ');
const tekst = (h) => ws(dec(udenSkjult(h).replace(/<[^>]+>/g, ' ')));
const TAG = (navn) => new RegExp('<' + navn + '\\b(?:[^>"\']|"[^"]*"|\'[^\']*\')*>', 'gi');
function attrs(tag) {
  const o = {};
  const inde = tag.replace(/^<\s*[a-zA-Z0-9-]+/, '').replace(/\/?>$/, '');
  for (const m of inde.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const k = m[1].toLowerCase();
    if (!(k in o)) o[k] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return o;
}
const tags = (h, navn) => [...h.matchAll(TAG(navn))].map((m) => ({ raa: m[0], a: attrs(m[0]), i: m.index }));
const hoved = (h) => (h.match(/<head\b[\s\S]*?<\/head>/i) || [''])[0];
const mainAf = (h) => (h.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) || [])[1] ?? '';
const hrefsAf = (h) => tags(h, 'a').map((t) => t.a.href).filter((x) => x !== undefined).map((x) => dec(x).trim());
// aria-current er sidens egen; stjernetallet (<!-- STJERNER -->..<!-- /STJERNER --> og aria-label'ets hale) er det, sync-tal.py retter.
const normFrag = (s) => s.replace(/\s+aria-current\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/<!--\s*STJERNER\s*-->[\s\S]*?<!--\s*\/STJERNER\s*-->/g, '<!--STJERNER-->')
  .replace(/(aria-label="Star Computer MCP on GitHub)[^"]*"/g, '$1"')
  .replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
const stab = (v) => (Array.isArray(v) ? '[' + v.map(stab).join(',') + ']'
  : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stab(v[k])).join(',') + '}'
    : JSON.stringify(v));
const antal = (h, re) => (h.match(re) || []).length;
// Blokken mellem <!-- NAME --> og <!-- /NAME --> (markørerne selv med), ellers null.
const blokAf = (h, navn) => (h.match(new RegExp('<!--\\s*' + navn + '\\s*-->[\\s\\S]*?<!--\\s*\\/' + navn + '\\s*-->')) || [null])[0];

function laesFil(rel) { return readFileSync(join(ROOT, rel), 'utf8'); }
let GIT_OK = true;
// «Det, der stod før» er HEAD (samlegren + REFERENCE.diff som ændring i arbejdstræet, eller byggerens egen kopi).
// Løkken dømmer dog på en commit med emnet «loekke: <id> grøn», hvis forælder er udgangspunktet (de tidligere deles
// træ); der er det forælderen, der er «før», ellers ville sammenligningen være med resultatet selv.
let BASIS_REF = null;
function basisRef() {
  if (BASIS_REF) return BASIS_REF;
  BASIS_REF = 'HEAD';
  try {
    const g = (args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (/^loekke: \S+ grøn$/.test(g(['log', '-1', '--format=%s']))) { g(['rev-parse', '--verify', '-q', 'HEAD~1^{commit}']); BASIS_REF = 'HEAD~1'; }
  } catch { BASIS_REF = 'HEAD'; }
  return BASIS_REF;
}
const BASIS_DIR = process.env.BASIS_DIR ? resolve(process.env.BASIS_DIR) : null;
function basis(rel) {
  if (BASIS_DIR) {
    try { return readFileSync(join(BASIS_DIR, rel), 'utf8'); } catch { GIT_OK = false; return null; }
  }
  try {
    return execFileSync('git', ['-C', ROOT, 'show', basisRef() + ':' + rel], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 });
  } catch { GIT_OK = false; return null; }
}

// ---------- filer og links ----------
function filTil(sti) {
  const k = sti.endsWith('/') ? [sti + 'index.html'] : [sti, sti + '/index.html', sti + '.html'];
  for (const c of k) {
    const f = join(DOCS, c);
    if (f.startsWith(DOCS) && existsSync(f) && statSync(f).isFile()) return f;
  }
  return null;
}
function intern(href, fraUrl) {
  const h = dec(href).trim();
  if (!h || /^(mailto:|tel:|javascript:|data:|sms:)/i.test(h)) return null;
  let u;
  try { u = new URL(h, SITE + fraUrl); } catch { return { fejl: h }; }
  if (u.hostname !== 'computermcp.dev') return null;
  let sti;
  try { sti = decodeURIComponent(u.pathname); } catch { return { fejl: h }; }
  return { sti, frag: u.hash.slice(1), raa: h };
}
const idsAf = (h) => new Set([...h.matchAll(/\b(?:id|name)\s*=\s*"([^"]+)"/gi)].map((m) => m[1]));

// ---------- kontrol af én side ----------
const FORB_CSS = [
  [/:root\b/, ':root (tokens skal i /assets/site.css)'],
  [/prefers-color-scheme/, 'mørk tilstand (@media prefers-color-scheme) skal i /assets/site.css'],
  [/--(desk|surface|surface-2|ink|muted|rule|rule-soft|blue|orange|green|red|sans|mono)\s*:/, 'token-definition (--desk, --ink, ...) skal i /assets/site.css'],
  [/(^|[\s,}{>+~])(header|footer)(?![-\w])/, 'header-/footer-regler skal i /assets/site.css'],
  [/(^|[\s,}{>+~])\.(top|brand)(?![-\w])/, 'topbjælke-regler (.top/.brand) skal i /assets/site.css'],
  [/(^|[\s,}{;])(html|body|\*)\s*[{,]/, 'base-regler (html/body/*) skal i /assets/site.css'],
];
const MAKS_INLINE_CSS = 6000;
const REL_TID = [/\b(\d+|a|an|one|two|three|four|five|six|several|few|many)\s+(second|minute|hour|day|week|month|year)s?\s+ago\b/i,
  /\b(last|past)\s+(week|month|year|few\s+\w+)\b/i, /\brecently\b/i, /\bthis\s+(week|month|year)\b/i, /\byesterday\b/i];
const IKKE_UDGIVET = [/\bcoming soon\b/i, /\bnot (yet )?(been )?(released|published)( yet)?\b/i, /\bis not (yet )?(released|published)\b/i,
  /\bunreleased\b/i, /\bwill (soon )?be (released|published|available)\b/i, /\bstay tuned\b/i];
const NYE_OMTALER = [[/\b0\.5\.0\b/g, '0.5.0'], [/\bRemote\b/g, 'Remote'], [/\bstar card/gi, 'star card'], [/\bwelcome film\b/gi, 'welcome film']];
const SPORING = /gtag\(|googletagmanager|google-analytics|analytics\.js|plausible\.io|usefathom|fathom\.(js|cdn)|matomo|hotjar|clarity\.ms|fbq\(|connect\.facebook|document\.cookie|segment\.(com|io)|mixpanel|posthog/i;
const FORBEHOLD_BLOK = /<div class="box warn">\s*\n<p><b>What you get today[\s\S]*?<\/div>\n?/;
const TAL_MOENSTRE = [/\b\d+ tools\b/g, /\bThe \d+ on this page\b/g, /\b\d+ of them read-only\b/g, /\b\d+ in read-only\b/g,
  /\b\d+ read tools\b/g, /\b\d+ reading tools\b/g, /<!-- \/?FORBEHOLD -->/g];

function hovedSignatur(html) {
  const hd = hoved(html);
  const titel = ws(dec((hd.match(/<title>([\s\S]*?)<\/title>/i) || [, ''])[1]));
  const SPRING = new Set(['viewport', 'theme-color', 'color-scheme']);
  const metas = tags(hd, 'meta').map((t) => t.a)
    .map((a) => ({ k: (a.name ?? a.property ?? a['http-equiv'] ?? (a.charset !== undefined ? 'charset' : '?')).toLowerCase(), v: a.content ?? a.charset ?? '' }))
    .filter((m) => !SPRING.has(m.k)).map((m) => m.k + '=' + ws(dec(m.v))).sort();
  const UDE = new Set(['stylesheet', 'preload', 'modulepreload', 'prefetch', 'dns-prefetch', 'preconnect']);
  const links = tags(hd, 'link').map((t) => t.a).filter((a) => !UDE.has((a.rel || '').toLowerCase()))
    .map((a) => [a.rel, a.href, a.type ?? '', a.sizes ?? '', a.hreflang ?? ''].join('|')).sort();
  const ld = []; let ldFejl = 0;
  for (const m of hd.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1]); for (const x of Array.isArray(j) ? j : [j]) ld.push(stab(x)); } catch { ldFejl++; }
  }
  ld.sort();
  return { titel, metas, links, ld, ldFejl };
}
const forskel = (a, b) => ({ vaek: a.filter((x) => !b.includes(x)), nyt: b.filter((x) => !a.includes(x)) });

function kontrolSide(s, html, base) {
  const F = [];
  const f = (kat, msg) => F.push('[' + kat + '] ' + s.rel + ': ' + msg);
  const hd = hoved(html);

  // --- delt design ---
  const css = tags(hd, 'link').filter((t) => (t.a.rel || '').toLowerCase() === 'stylesheet');
  const siteCss = css.filter((t) => /^\/assets\/site\.css(\?[^#]*)?$/.test(t.a.href || ''));
  if (siteCss.length !== 1) f('delt-css', 'henviser ikke til de fælles filer: der skal stå præcis ét <link rel="stylesheet" href="/assets/site.css"> i <head> (fandt ' + siteCss.length + ')');
  const scripts = tags(html, 'script');
  const siteJs = scripts.filter((t) => /^\/assets\/site\.js(\?[^#]*)?$/.test(t.a.src || ''));
  if (siteJs.length > 1) f('delt-js', '/assets/site.js er linket ' + siteJs.length + ' gange');
  if (siteJs.length === 1 && !('defer' in siteJs[0].a) && (siteJs[0].a.type || '') !== 'module') f('delt-js', '<script src="/assets/site.js"> skal have defer');
  // site.js er valgfri: D41's forside har intet script (privatliv/sikkerhed lover det), så siderne må ikke tvinges til at hente det.

  const inlineCss = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [re, hvad] of FORB_CSS) if (re.test(inlineCss)) f('inline-css', 'inline <style> har stadig ' + hvad);
  if (inlineCss.length > MAKS_INLINE_CSS) f('inline-css', 'inline CSS er ' + inlineCss.length + ' tegn (højst ' + MAKS_INLINE_CSS + '; resten hører til i /assets/site.css)');

  // --- struktur ---
  if (!/<html\b[^>]*\blang\s*=/i.test(html)) f('struktur', '<html lang="..."> mangler');
  const headers = html.match(/<header\b[\s\S]*?<\/header>/gi) || [];
  const footers = html.match(/<footer\b[\s\S]*?<\/footer>/gi) || [];
  const mains = html.match(/<main\b[^>]*>[\s\S]*?<\/main>/gi) || [];
  if (headers.length !== 1) f('struktur', 'der skal være præcis én <header> (topbjælken); fandt ' + headers.length);
  if (footers.length !== 1) f('struktur', 'der skal være præcis én <footer> (bunden); fandt ' + footers.length);
  if (mains.length !== 1) f('struktur', 'der skal være præcis én <main>; fandt ' + mains.length);
  if (headers.length === 1 && mains.length === 1 && html.indexOf(headers[0]) > html.indexOf('<main')) f('struktur', '<header> skal stå før <main>');
  if (footers.length === 1 && mains.length === 1 && html.indexOf(footers[0]) < html.indexOf('</main>')) f('struktur', '<footer> skal stå efter </main>');
  if (antal(mainAf(html), /<h1\b/gi) !== 1) f('struktur', 'der skal være præcis én <h1> i <main>; fandt ' + antal(mainAf(html), /<h1\b/gi));

  // --- topbjaelke og bund: blokkene fra docs/assets/nav.html, ORDRET, og links tælles hver for sig ---
  if (headers.length === 1 && footers.length === 1) {
    const hh = new Set(hrefsAf(headers[0]));
    const ff = new Set(hrefsAf(footers[0]));
    if (!hh.has('/') && !hh.has(SITE + '/')) f('nav', 'topbjælken har intet link til forsiden (/)');
    const navFil = join(DOCS, 'assets', 'nav.html');
    if (existsSync(navFil)) {
      const kilde = readFileSync(navFil, 'utf8');
      const nB = blokAf(kilde, 'NAV'), fB = blokAf(kilde, 'FOOTER');
      if (nB == null || fB == null) f('nav', 'docs/assets/nav.html har ikke <!-- NAV -->...<!-- /NAV --> og <!-- FOOTER -->...<!-- /FOOTER -->');
      else {
        const sN = blokAf(html, 'NAV'), sF = blokAf(html, 'FOOTER');
        if (antal(html, /<!--\s*NAV\s*-->/g) !== 1 || antal(html, /<!--\s*\/NAV\s*-->/g) !== 1) f('nav', 'siden skal have præcis ét <!-- NAV --> ... <!-- /NAV --> (markørerne fra nav.html)');
        else if (normFrag(sN) !== normFrag(nB)) f('nav', 'blokken mellem <!-- NAV --> og <!-- /NAV --> er ikke ordret den fra docs/assets/nav.html (skip-link + topbjælke; aria-current er sidens egen)');
        if (antal(html, /<!--\s*FOOTER\s*-->/g) !== 1 || antal(html, /<!--\s*\/FOOTER\s*-->/g) !== 1) f('nav', 'siden skal have præcis ét <!-- FOOTER --> ... <!-- /FOOTER --> (markørerne fra nav.html)');
        else if (normFrag(sF) !== normFrag(fB)) f('nav', 'blokken mellem <!-- FOOTER --> og <!-- /FOOTER --> er ikke ordret den fra docs/assets/nav.html');
        const kravH = [...new Set(hrefsAf((nB.match(/<header\b[\s\S]*?<\/header>/i) || [''])[0]))].filter((x) => x && !x.startsWith('#') && !/^javascript:/i.test(x));
        const kravF = [...new Set(hrefsAf((fB.match(/<footer\b[\s\S]*?<\/footer>/i) || [''])[0]))].filter((x) => x && !x.startsWith('#') && !/^javascript:/i.test(x));
        const mH = kravH.filter((x) => !hh.has(x)), mF = kravF.filter((x) => !ff.has(x));
        if (mH.length) f('nav', 'TOPBJÆLKEN mangler links fra nav.html: ' + mH.join(', '));
        if (mF.length) f('nav', 'BUNDEN mangler links fra nav.html: ' + mF.join(', '));
        if (/href\s*=\s*"#main"/.test(nB) && !/<main\b[^>]*\bid\s*=\s*"main"/i.test(html)) f('nav', '<main> skal have id="main" (skip-linkets mål)');
      }
    } else {
      for (const x of ['/tools.html', '/security.html', '/blog/']) if (!hh.has(x)) f('nav', 'topbjælken mangler linket ' + x);
      if (!ff.has('/privacy.html')) f('nav', 'bunden mangler linket /privacy.html');
    }
    if (s.blogforside) {
      const bl = tags(headers[0], 'a').find((t) => t.a.href === '/blog/');
      if (bl && !('aria-current' in bl.a)) f('nav', 'på blogforsiden skal topbjælkens /blog/-link have aria-current="page"');
    } else {
      const bl = tags(headers[0], 'a').find((t) => t.a.href === '/blog/');
      if (bl && bl.a['aria-current'] === 'page' && !/^\/blog\//.test(s.url)) f('nav', 'topbjælkens /blog/-link har aria-current="page" på en side, der ikke er i bloggen');
    }
  }

  // --- ren HTML: ingen script bygger siden ---
  for (const t of scripts) {
    const ld = /ld\+json/i.test(t.a.type || '');
    const sj = /^\/assets\/site\.js(\?[^#]*)?$/.test(t.a.src || '');
    if (!ld && !sj) f('ren-html', 'kun JSON-LD og /assets/site.js må være <script> (topbjælke og bund skal stå som ren HTML i siden): ' + t.raa.slice(0, 110));
  }
  if (/\bdocument\.write\b|\binnerHTML\b|insertAdjacentHTML|nav\.html/i.test(udenJsonLd(html))) f('ren-html', 'siden henter eller bygger topbjælken med script (document.write/innerHTML/nav.html) - den skal stå som ren HTML');
  if (/<(iframe|object|embed)\b/i.test(html)) f('ren-html', 'siden må ikke bruge <iframe>/<object>/<embed>');

  // --- head: fast gulv ---
  const titler = hd.match(/<title>[\s\S]*?<\/title>/gi) || [];
  if (titler.length !== 1) f('head', 'der skal være præcis én <title>; fandt ' + titler.length);
  const sig = hovedSignatur(html);
  if (!sig.titel || sig.titel.length > 90) f('head', '<title> er tom eller over 90 tegn');
  const metaTags = tags(hd, 'meta');
  const metaV = (k, v) => { const t = metaTags.find((x) => x.a[k] === v); return t ? ws(dec(t.a.content ?? '')) : null; };
  const desc = metaV('name', 'description');
  if (!desc || desc.length < 40 || desc.length > 320) f('head', 'meta description mangler eller har ikke 40-320 tegn');
  const can = tags(hd, 'link').filter((t) => (t.a.rel || '').toLowerCase() === 'canonical');
  if (can.length !== 1 || can[0].a.href !== SITE + s.url) f('head', 'canonical skal være præcis ' + SITE + s.url + ' (fandt ' + (can.map((c) => c.a.href).join(', ') || 'ingen') + ')');
  if (metaV('property', 'og:url') !== SITE + s.url) f('head', 'og:url skal være ' + SITE + s.url);
  for (const p of ['og:type', 'og:title', 'og:description', 'og:image']) if (!metaV('property', p)) f('head', p + ' mangler');
  if (!metaV('name', 'twitter:card')) f('head', 'twitter:card mangler');
  if (sig.ldFejl) f('head', sig.ldFejl + ' JSON-LD-blok(ke) er ikke gyldig JSON');
  if (!sig.ld.length) f('head', 'JSON-LD (schema.org) mangler');

  // --- head og tekst mod det, der stod foer ---
  if (base) {
    const b = hovedSignatur(base);
    if (b.titel !== sig.titel) f('head', 'title er ændret: «' + b.titel + '» → «' + sig.titel + '» (B2/D32* ejer head)');
    const m = forskel(b.metas, sig.metas); if (m.vaek.length || m.nyt.length) f('head', 'meta-tags ændret. Væk: ' + (m.vaek.join(' ; ').slice(0, 160) || '-') + ' · Nyt: ' + (m.nyt.join(' ; ').slice(0, 160) || '-'));
    const l = forskel(b.links, sig.links); if (l.vaek.length || l.nyt.length) f('head', '<link> (canonical/ikoner) ændret. Væk: ' + (l.vaek.join(' ; ').slice(0, 160) || '-') + ' · Nyt: ' + (l.nyt.join(' ; ').slice(0, 160) || '-'));
    const j = forskel(b.ld, sig.ld); if (j.vaek.length || j.nyt.length) f('head', 'JSON-LD er ændret (' + j.vaek.length + ' væk, ' + j.nyt.length + ' nye blokke)');

    const h1b = ws(dec(((mainAf(base).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [, ''])[1]).replace(/<[^>]+>/g, ' ')));
    const h1n = ws(dec(((mainAf(html).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [, ''])[1]).replace(/<[^>]+>/g, ' ')));
    if (h1b !== h1n) f('tekst', '<h1> er ændret: «' + h1b + '» → «' + h1n + '»');
    const gamle = tekstNoder(base, true, 10);
    const ny = tekstNoder(html, false, 1).join('').replace(/\s+/g, '');
    const vaek = gamle.filter((n) => !ny.includes(n.replace(/\s+/g, '')));
    if (vaek.length) f('tekst', vaek.length + ' af ' + gamle.length + ' tekstafsnit i brødteksten er væk: ' + vaek.slice(0, 3).map((x) => '«' + x.slice(0, 70) + '»').join(' ; '));

    // sync-tal.py
    const tb = TAL_MOENSTRE.map((re) => (base.match(re) || []).slice().sort().join('|')).join('||');
    const tn = TAL_MOENSTRE.map((re) => (html.match(re) || []).slice().sort().join('|')).join('||');
    if (tb !== tn) f('maerke', 'sync-tal.py-markørerne («N tools», «N read tools», <!-- FORBEHOLD -->, ...) er ændret');
    const bb = base.match(FORBEHOLD_BLOK);
    if (bb) {
      const nb = html.match(FORBEHOLD_BLOK);
      if (!nb || nb[0] !== bb[0]) f('maerke', 'forbehold-blokken («What you get today») skal stå byte for byte, som den gør');
    }
  }
  if (s.anker) {
    const na = html.split(ANKER_H2).length - 1;
    if (na !== 1) f('maerke', 'ankeret ' + ANKER_H2 + ' skal stå præcis én gang (sync-tal.py sætter forbeholdet ind foran det); fandt ' + na);
  }

  // --- ingen film (C2 ejer den) ---
  kontrolIngenFilm(html, f);

  // --- forbudte ord ---
  const synlig = tekst(html.replace(FORBEHOLD_BLOK, ' '));
  for (const re of REL_TID) if (re.test(synlig)) f('forbudt', 'relativ tid («' + synlig.match(re)[0] + '») - skriv en dato');
  for (const re of IKKE_UDGIVET) if (re.test(synlig)) f('forbudt', '«' + synlig.match(re)[0] + '» - siden må aldrig love noget, der ikke er udgivet');
  const baseSyn = base ? tekst(base.replace(FORBEHOLD_BLOK, ' ')) : '';
  for (const [re, navn] of NYE_OMTALER) {
    if (antal(synlig, re) > antal(baseSyn, re)) f('forbudt', 'ny omtale af «' + navn + '» (0.5.0-funktioner og panel-tillæg må ikke lovet før de er udgivet)');
  }

  // --- sporing og eksterne ressourcer ---
  if (SPORING.test(html)) f('sporing', 'sporing/cookies fundet (' + html.match(SPORING)[0] + ')');
  const RES = [['script', 'src'], ['link', 'href'], ['img', 'src'], ['video', 'src'], ['video', 'poster'], ['source', 'src'], ['track', 'src'], ['audio', 'src']];
  for (const [navn, at] of RES) {
    for (const t of tags(html, navn)) {
      if (navn === 'link' && !/^(stylesheet|preload|modulepreload|prefetch|icon|apple-touch-icon|manifest)$/i.test((t.a.rel || '').split(/\s+/)[0] || '')) continue;
      const v = t.a[at];
      if (v === undefined) continue;
      if (/^(https?:)?\/\//i.test(v.trim())) f('sporing', 'ekstern ressource (' + navn + ' ' + at + '=' + v.slice(0, 80) + ') - alt skal ligge på computermcp.dev');
    }
  }

  // --- links ---
  const ids = idsAf(html);
  const set = new Set();
  for (const t of tags(html, 'a')) {
    const raa = t.a.href;
    if (raa === undefined || set.has(raa)) continue;
    set.add(raa);
    const r = intern(raa, s.url);
    if (!r) continue;
    if (r.fejl) { f('link', 'ugyldigt link: ' + r.fejl); continue; }
    const fil = filTil(r.sti);
    if (!fil) { if (!AFVENTER.some((re) => re.test(r.sti))) f('link', 'dødt link: ' + r.raa + ' (ingen fil i docs/ for ' + r.sti + ')'); continue; }
    if (r.frag && r.sti === s.url.split('#')[0] && !ids.has(decodeURIComponent(r.frag))) f('anker', 'ankeret #' + r.frag + ' findes ikke på siden');
    else if (r.frag) {
      const sk = SIDER.find((x) => join(ROOT, x.rel) === fil);
      if (sk && sk.url !== s.url) {
        const h2 = SIDE_HTML.get(sk.rel);
        if (h2 && !idsAf(h2).has(decodeURIComponent(r.frag))) f('anker', 'ankeret ' + r.raa + ' findes ikke på ' + sk.rel);
      }
    }
  }
  return F;
}
const udenJsonLd = (h) => h.replace(/<script\b[^>]*ld\+json[^>]*>[\s\S]*?<\/script>/gi, ' ');
const SIDE_HTML = new Map(); // fyldes i hovedloebet, bruges til anker-tjek paa søskendesider

function tekstNoder(html, fjernViz, minLaengde) {
  let m = mainAf(html);
  if (fjernViz) m = m.replace(/<figure\b[^>]*\bclass\s*=\s*"[^"]*\bviz\b[^"]*"[\s\S]*?<\/figure>/gi, ' ');
  m = udenSkjult(m);
  return m.split(/<[^>]+>/).map((x) => ws(dec(x))).filter((x) => x.length >= minLaengde);
}

function kontrolIngenFilm(html, f) {
  const h = udenJsonLd(html);
  for (const navn of ['video', 'audio', 'source', 'track']) {
    const n = tags(h, navn).length;
    if (n) f('film', 'der må ikke stå <' + navn + '> på siden (' + n + ' fundet): filmen og dens filer lægges på installationssiderne af C2, ikke af D42b');
  }
  for (const t of tags(h, '[a-zA-Z][a-zA-Z0-9-]*')) {
    if ('poster' in t.a) f('film', 'poster= må ikke stå på siden (filmen er C2\'s): ' + t.raa.slice(0, 90));
    for (const at of ['href', 'src', 'srcset', 'data-src']) {
      const v = t.a[at];
      if (v !== undefined && (/(^|\/)film\//i.test(v.trim()) || /\.(mp4|webm|m4v|mov|vtt)([?#]|$)/i.test(v.trim()))) f('film', 'siden må ikke pege på filmen (' + at + '="' + v.slice(0, 70) + '") - /film/-filerne og filmblokken er C2\'s');
    }
  }
  if (/\bclass\s*=\s*"[^"]*\binstall-film\b/i.test(h)) f('film', 'der må ikke stå en <figure class="install-film"> (filmblokken er C2\'s)');
}

// ---------- kontrol paa tvaers af de seks sider ----------
function uddrag(html, re) { return (html.match(re) || [''])[0]; }
function kontrolTvaers(liste) {
  const F = [];
  const hdr = liste.map((x) => normFrag(uddrag(x.html, /<header\b[\s\S]*?<\/header>/i)));
  const ftr = liste.map((x) => normFrag(uddrag(x.html, /<footer\b[\s\S]*?<\/footer>/i)));
  for (let i = 1; i < liste.length; i++) {
    if (hdr[i] !== hdr[0]) F.push('[tvaers] ' + liste[i].s.rel + ': topbjælken er ikke den samme som på ' + liste[0].s.rel + ' (alle undersider skal have samme topbjælke i ren HTML)');
    if (ftr[i] !== ftr[0]) F.push('[tvaers] ' + liste[i].s.rel + ': bunden er ikke den samme som på ' + liste[0].s.rel + ' (alle undersider skal have samme bund i ren HTML)');
  }
  return F;
}

// ---------- naabarhed fra forsiden ----------
function naaede(laes) {
  const set = new Set(); const kø = ['docs/index.html'];
  while (kø.length) {
    const rel = kø.shift();
    if (set.has(rel)) continue;
    set.add(rel);
    let h; try { h = laes(rel); } catch { continue; }
    if (h == null) continue;
    const fra = '/' + rel.replace(/^docs\//, '').replace(/index\.html$/, '');
    for (const href of hrefsAf(h)) {
      const r = intern(href, fra);
      if (!r || r.fejl) continue;
      const fil = filTil(r.sti);
      if (fil) { const rr = fil.slice(DOCS.length + 1); if (/\.html$/.test(rr)) kø.push('docs/' + rr); }
    }
  }
  return set;
}
function kontrolNaas(laes) {
  const n = naaede(laes);
  return SIDER.filter((s) => !n.has(s.rel)).map((s) => '[naas] ' + s.rel + ': kan ikke nås fra docs/index.html via almindelige links');
}

// ---------- hovedloeb ----------
const HTML = SIDER.map((s) => ({ s, html: laesFil(s.rel) }));
for (const x of HTML) SIDE_HTML.set(x.s.rel, x.html);
const BASE = new Map(SIDER.map((s) => [s.rel, basis(s.rel)]));
const FEJL = [
  ...HTML.flatMap((x) => kontrolSide(x.s, x.html, BASE.get(x.s.rel))),
  ...kontrolTvaers(HTML),
  ...kontrolNaas((rel) => laesFil(rel)),
];
if (!GIT_OK) console.log('SPRUNGET OVER: git HEAD kunne ikke læses - head- og tekst-sammenligningen mod det, der stod før, springes over (de faste gulve gælder)');
if (FEJL.length) {
  for (const x of FEJL) console.error('RØD: ' + x);
  console.error('RØD: ' + FEJL.length + ' fejl på de seks undersider (D42b)');
  process.exit(1);
}

// ---------- selvtest: knaekkes en side, skal den rigtige kontrol blive roed ----------
const side = (rel) => SIDER.find((x) => x.rel === rel);
const BL = 'docs/blog/index.html', P1 = 'docs/blog/driving-macos-from-an-ai-agent.html', P2 = 'docs/blog/screenshot-password-leak.html';
const MX = 'docs/docs/capability-matrix/index.html', CC = 'docs/docs/install-claude-code/index.html', CD = 'docs/docs/install-claude-desktop/index.html';
const MUT = [
  ['site.css-link væk', BL, (h) => h.replace(/<link\b[^>]*\/assets\/site\.css[^>]*>/i, ''), 'delt-css', false],
  ['site.js uden defer', MX, (h) => h.replace('</head>', '<script src="/assets/site.js"></script></head>'), 'delt-js', false],
  ['tokens tilbage inline', MX, (h) => h.replace('</style>', ':root{--ink:#000}</style>'), 'inline-css', false],
  ['topbjælke-CSS tilbage inline', CD, (h) => h.replace('</style>', '.top{position:sticky}</style>'), 'inline-css', false],
  ['mørk tilstand tilbage inline', P1, (h) => h.replace('</style>', '@media (prefers-color-scheme:dark){a{color:#fff}}</style>'), 'inline-css', false],
  ['for stor inline CSS', P2, (h) => h.replace('</style>', '.x{color:red}'.repeat(600) + '</style>'), 'inline-css', false],
  ['topbjælke væk', P1, (h) => h.replace(/<header\b[\s\S]*?<\/header>/i, ''), 'struktur', false],
  ['bund væk', P2, (h) => h.replace(/<footer\b[\s\S]*?<\/footer>/i, ''), 'struktur', false],
  ['to <h1>', CC, (h) => h.replace('</main>', '<h1>Andet</h1></main>'), 'struktur', false],
  // ALLE /tools.html-ankre paa siden (topbjælken har to, bunden ét i D41's nav.html): ellers rammer mutationen intet, naar nav.html findes
  ['topbjælkens links væk', BL, (h) => h.replace(/<a\b[^>]*href="\/tools\.html"[^>]*>[\s\S]*?<\/a>/gi, ''), 'nav', false],
  ['topbjælken mister kun sine /tools.html-links (bunden har dem)', P1, (h) => h.replace(/<header\b[\s\S]*?<\/header>/i, (hd) => hd.replace(/<a\b[^>]*href="\/tools\.html"[^>]*>[\s\S]*?<\/a>/gi, '')), 'nav', false],
  ['bundens links væk (topbjælken har dem)', P2, (h) => h.replace(/<footer\b[\s\S]*?<\/footer>/i, (ft) => ft.replace(/<a\b[^>]*href="\/privacy\.html"[^>]*>[\s\S]*?<\/a>/gi, '')), 'nav', false],
  ['NAV-markør væk', P1, (h) => h.replace(/<!--\s*NAV\s*-->/, ''), 'nav', false, true],
  ['FOOTER-markør væk', MX, (h) => h.replace(/<!--\s*\/FOOTER\s*-->/, ''), 'nav', false, true],
  ['skip-link væk', CC, (h) => h.replace(/<a class="skip"[^>]*>[\s\S]*?<\/a>/i, ''), 'nav', false, true],
  ['topbjælken ændret ordlyd (links ens)', CD, (h) => h.replace(/(<header\b[\s\S]*?<a\b[^>]*>)([^<]+)(<\/a>)/i, '$1$2 (anden)$3'), 'nav', false, true],
  ['id="main" væk', MX, (h) => h.replace(/(<main\b[^>]*?)\s+id="main"/i, '$1'), 'nav', false, true],
  ['aria-current væk på blogforsiden', BL, (h) => h.replace(/<header\b[\s\S]*?<\/header>/i, (hd) => hd.replace(/\s+aria-current\s*=\s*"[^"]*"/gi, '')), 'nav', false],
  ['topbjælken indlæses med script', BL, (h) => h.replace('</body>', '<script>fetch("/assets/nav.html").then(r=>r.text()).then(t=>{document.querySelector("header").innerHTML=t})</script></body>'), 'ren-html', false],
  ['canonical forkert', CC, (h) => h.replace(/(rel\s*=\s*"canonical"[^>]*href\s*=\s*")[^"]*/i, '$1https://computermcp.dev/x/'), 'head', false],
  ['meta description væk', CD, (h) => h.replace(/<meta\s+name="description"[^>]*>/i, ''), 'head', false],
  ['JSON-LD ødelagt', P1, (h) => h.replace(/(<script type="application\/ld\+json">)/i, '$1{'), 'head', false],
  ['og:image væk', MX, (h) => h.replace(/<meta\s+property="og:image"[^>]*>/i, ''), 'head', false],
  ['title ændret', MX, (h) => h.replace(/<title>[\s\S]*?<\/title>/i, '<title>Matrix</title>'), 'head', true],
  ['ekstra meta', P2, (h) => h.replace('</head>', '<meta name="robots" content="noindex"></head>'), 'head', true],
  ['brødtekst væk', CD, (h) => h.replace(/<p class="lede">[\s\S]*?<\/p>/i, ''), 'tekst', true],
  ['h1 ændret', BL, (h) => h.replace(/(<h1\b[^>]*>)[\s\S]*?(<\/h1>)/i, '$1Something else$2'), 'tekst', true],
  ['«N tools»-tal ændret', CC, (h) => h.replace(/\b(\d+) tools\b/, (m, n) => (Number(n) + 7) + ' tools'), 'maerke', true],
  ['ankeret væk', CC, (h) => h.replace(ANKER_H2, '<h2>Three steps</h2>'), 'maerke', false],
  ['film: <video> indsat på installationssiden', CC, (h) => h.replace(ANKER_H2, '<figure><video controls preload="none"><source src="/film/what-it-can-do.mp4" type="video/mp4"></video></figure>' + ANKER_H2), 'film', false],
  ['film: <video> med autoplay på blogside', BL, (h) => h.replace('</main>', '<video autoplay preload="none"></video></main>'), 'film', false],
  ['film: link til mp4', CD, (h) => h.replace('</main>', '<p><a href="/film/what-it-can-do.mp4">Watch</a></p></main>'), 'film', false],
  ['film: undertekstfil', MX, (h) => h.replace('</main>', '<p><a href="/downloads/what-it-can-do.en.vtt">Captions</a></p></main>'), 'film', false],
  ['film: plakat', CC, (h) => h.replace('</main>', '<img src="/film/what-it-can-do.jpg" alt=""></main>'), 'film', false],
  ['film: poster-attribut', P2, (h) => h.replace('</main>', '<div poster="/assets/x.png"></div></main>'), 'film', false],
  ['film: install-film-figur', CD, (h) => h.replace('</main>', '<figure class="install-film"><figcaption>A short film.</figcaption></figure></main>'), 'film', false],
  ['relativ tid', P2, (h) => h.replace('</main>', '<p>We shipped this recently.</p></main>'), 'forbudt', false],
  ['«coming soon»', MX, (h) => h.replace('</main>', '<p>Support is coming soon.</p></main>'), 'forbudt', false],
  ['ikke udgivet endnu', CC, (h) => h.replace('</main>', '<p>This is not released yet.</p></main>'), 'forbudt', false],
  ['0.5.0 omtalt', BL, (h) => h.replace('</main>', '<p>Arrives with 0.5.0.</p></main>'), 'forbudt', false],
  ['sporing', CD, (h) => h.replace('</head>', '<script async src="https://www.googletagmanager.com/gtag/js?id=G-1"></script></head>'), 'sporing', false],
  ['eksternt billede', CC, (h) => h.replace('</main>', '<img src="https://example.com/a.png" alt=""></main>'), 'sporing', false],
  ['dødt link', P1, (h) => h.replace('</main>', '<p><a href="/docs/findes-ikke/">x</a></p></main>'), 'link', false],
  ['tomt anker', MX, (h) => h.replace('</main>', '<p><a href="#findes-ikke">x</a></p></main>'), 'anker', false],
];
let kørt = 0; const sprunget = [];
const NAV_FINDES = existsSync(join(DOCS, 'assets', 'nav.html'));
for (const [navn, rel, fn, forvent, kraeverBase, kraeverNav] of MUT) {
  if (kraeverBase && !BASE.get(rel)) { sprunget.push(navn); continue; }
  if (kraeverNav && !NAV_FINDES) { sprunget.push(navn + ' (docs/assets/nav.html findes ikke)'); continue; }
  const s = side(rel);
  const orig = HTML.find((x) => x.s.rel === rel).html;
  const m = fn(orig);
  // En mutation, der ikke ændrer siden, beviser intet: rød, ikke «sprunget over».
  if (m === orig) { console.error('RØD: [selvtest] «' + navn + '» ramte intet i ' + rel + ' (mutationen skal ændre siden, ellers måler selvtesten ikke kontrollen)'); process.exit(1); }
  const r = kontrolSide(s, m, BASE.get(rel));
  if (!r.some((x) => x.startsWith('[' + forvent + ']'))) {
    console.error('RØD: [selvtest] «' + navn + '» gav ikke rød for [' + forvent + ']; fik: ' + (r.join(' | ').slice(0, 300) || 'ingen fejl'));
    process.exit(1);
  }
  kørt++;
}
// tværs: topbjælke og bund skal blive røde, når én side afviger
{
  const kopi = () => HTML.map((x) => ({ s: x.s, html: x.html }));
  const a = kopi();
  const a3 = a[3].html.replace(/(<header\b[\s\S]*?<a\b[^>]*>)([^<]+)(<\/a>)/i, '$1$2 (anden)$3');
  if (a3 === a[3].html) sprunget.push('afvigende topbjælke (ramte intet)');
  else {
    a[3] = { s: a[3].s, html: a3 };
    if (!kontrolTvaers(a).some((x) => x.startsWith('[tvaers]') && x.includes('topbjælken'))) { console.error('RØD: [selvtest] afvigende topbjælke gav ikke rød for [tvaers]'); process.exit(1); }
    kørt++;
  }
  const b = kopi();
  const b5 = b[5].html.replace(/(<footer\b[\s\S]*?)<a\b[^>]*href="\/privacy\.html"[^>]*>[\s\S]*?<\/a>/i, '$1');
  if (b5 === b[5].html) sprunget.push('afvigende bund (ramte intet)');
  else {
    b[5] = { s: b[5].s, html: b5 };
    if (!kontrolTvaers(b).some((x) => x.startsWith('[tvaers]') && x.includes('bunden'))) { console.error('RØD: [selvtest] afvigende bund gav ikke rød for [tvaers]'); process.exit(1); }
    kørt++;
  }
  // aria-current hører til siden og må ikke tælle som forskel
  const c = HTML.map((x, i) => ({ s: x.s, html: i === 0 ? x.html.replace(/(<header\b[\s\S]*?)(<a\b[^>]*href="\/tools\.html")/i, '$1$2 aria-current="page"') : x.html }));
  if (kontrolTvaers(c).length) { console.error('RØD: [selvtest] aria-current på ét link skal ikke give rød for [tvaers]'); process.exit(1); }
  kørt++;
}
// naabarhed: uden links paa forsiden naas siderne ikke
{
  const r = kontrolNaas((rel) => (rel === 'docs/index.html' ? '<a href="/tools.html">x</a>' : '<html></html>'));
  if (r.length !== SIDER.length) { console.error('RØD: [selvtest] en forside uden links til siderne gav ikke rød for [naas] på alle seks (fik ' + r.length + ')'); process.exit(1); }
  kørt++;
}
// forbehold-blok: bevares byte for byte
{
  const sNavn = side(CC); const orig = HTML.find((x) => x.s.rel === CC).html;
  const blok = '<div class="box warn">\n<p><b>What you get today, honestly.</b> Test.</p>\n</div>\n';
  const medBlok = orig.replace(ANKER_H2, blok + ANKER_H2);
  const r0 = kontrolSide(sNavn, medBlok, medBlok);
  if (r0.some((x) => x.startsWith('[maerke]'))) { console.error('RØD: [selvtest] en side med uændret forbeholdsblok skal ikke være rød for [maerke]; fik: ' + r0.join(' | ').slice(0, 300)); process.exit(1); }
  const r1 = kontrolSide(sNavn, orig, medBlok);
  if (!r1.some((x) => x.startsWith('[maerke]'))) { console.error('RØD: [selvtest] forbeholdsblokken væk gav ikke rød for [maerke]'); process.exit(1); }
  const r2 = kontrolSide(sNavn, medBlok.replace('Test.', 'Ændret.'), medBlok);
  if (!r2.some((x) => x.startsWith('[maerke]'))) { console.error('RØD: [selvtest] ændret forbeholdsblok gav ikke rød for [maerke]'); process.exit(1); }
  kørt += 3;
}

console.log('grøn: de seks undersider (D42b) har det fælles stilark, samme topbjælke og bund i ren HTML, uændret head og brødtekst, '
  + 'ingen film på siderne (den er C2\'s) · ' + kørt + ' mutationer gav rød som de skulle'
  + (sprunget.length ? ' · SPRUNGET OVER: ' + sprunget.join(', ') : ''));
process.exit(0);
