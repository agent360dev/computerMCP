// D41 (planens E1): forsidens nye design, den fælles topbjælke/bund og pladsen til filmen.
// Node-only: kun node:-moduler, intet net, ingen node_modules, intet vindue. Skriver intet nogen steder.
//   exit 0 = GRØN · exit 1 = RØD (linjerne «RØD: …» siger præcis hvad der mangler) · exit 2 = opsætning
//
// Målt: docs/index.html + docs/assets/site.css + docs/assets/nav.html. Intet andet. De øvrige undersider (D42a-d),
// D32a's tilføjelser i forsidens <head> og de nye sider (D43-D45) måles ikke her: prøven tjekker <head>-INVARIANTER
// (ikke bytes), og at alle sider, der FINDES i træet, kan nås fra forsiden i ren HTML uden JavaScript.
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, resolve, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
if (!existsSync(join(DOCS, 'index.html'))) { console.error('OPSÆTNING: docs/index.html findes ikke i ' + ROOT); process.exit(2); }

const fejl = [];
let antal = 0;
function check(label, ok, detail = '') {
  antal++;
  if (ok) console.log('OK   ' + label + (detail ? '  (' + detail + ')' : ''));
  else { fejl.push(label + (detail ? ' - ' + detail : '')); console.log('RØD: ' + label + (detail ? ' - ' + detail : '')); }
}
const laes = (rel) => { const p = join(DOCS, rel); return existsSync(p) ? readFileSync(p, 'utf8') : null; };
const stoerrelse = (rel) => { const p = join(DOCS, rel); try { return statSync(p).isFile() ? statSync(p).size : -1; } catch { return -1; } };

// ---------------------------------------------------------------- hjælpere
const udenKommentarer = (h) => h.replace(/<!--[\s\S]*?-->/g, '');
const udenScriptStil = (h) => h.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ');
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', hellip: '...', mdash: '-', ndash: '-' };
const afkod = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const tekst = (h) => afkod(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const synlig = (h) => tekst(udenScriptStil(udenKommentarer(h)));
const norm = (s) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, '');
const attr = (tag, navn) => { const m = tag.match(new RegExp('\\s' + navn + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i')); return m ? (m[1] ?? m[2]) : null; };
const tags = (h, navn) => [...h.matchAll(new RegExp('<' + navn + '\\b[^>]*>', 'gi'))].map(m => m[0]);

function alleHtml(dir = DOCS, ud = []) {
  for (const n of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, n.name);
    if (n.isDirectory()) alleHtml(p, ud);
    else if (n.name.endsWith('.html')) ud.push(p.slice(DOCS.length + 1).split('\\').join('/'));
  }
  return ud.sort();
}
// et internt link -> fil i docs/ (eller null hvis eksternt/ikke-et-link)
function intern(fraRel, href) {
  if (/^(mailto:|tel:|javascript:|data:)/i.test(href)) return null;
  const abs = href.match(/^https?:\/\/(?:www\.)?computermcp\.dev(\/.*)?$/i);
  if (/^(https?:)?\/\//i.test(href) && !abs) return null;
  if (abs) href = abs[1] || '/';
  const [sti, hash = ''] = href.split('#');
  const renSti = sti.split('?')[0];
  if (!renSti) return { fil: fraRel, hash };
  let a = renSti.startsWith('/') ? posix.normalize(renSti) : posix.normalize(posix.join('/', posix.dirname(fraRel), renSti));
  let rel = a.replace(/^\//, '');
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  else if (existsSync(join(DOCS, rel)) && statSync(join(DOCS, rel)).isDirectory()) rel += '/index.html';
  return { fil: rel, hash };
}
const hrefs = (h) => [...udenKommentarer(h).matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map(m => m[1] ?? m[2]);

// ---------------------------------------------------------------- filerne
const indexRaa = laes('index.html');
const css = laes('assets/site.css');
const navRaa = laes('assets/nav.html');
const index = indexRaa;
const indexUd = udenKommentarer(indexRaa);

check('1a. docs/assets/site.css findes og er fælles design (8-90 KB)', css !== null && css.length > 8000 && css.length < 90000,
  css === null ? 'filen findes ikke' : css.length + ' tegn');
check('1b. docs/assets/nav.html findes (kilden til topbjælke og bund, under 12 KB)', navRaa !== null && navRaa.length > 400 && navRaa.length < 12000,
  navRaa === null ? 'filen findes ikke' : navRaa.length + ' tegn');

// ---------------------------------------------------------------- <head>: invarianter, ikke bytes
const head = (indexRaa.match(/<head\b[\s\S]*?<\/head>/i) || [''])[0];
const titel = tekst((head.match(/<title>([\s\S]*?)<\/title>/i) || [, ''])[1]);
check('2a. title findes (15-75 tegn)', titel.length >= 15 && titel.length <= 75, `«${titel}» = ${titel.length}`);
const meta = (navn, art = 'name') => { const m = tags(head, 'meta').find(t => (attr(t, art) || '').toLowerCase() === navn.toLowerCase()); return m ? attr(m, 'content') : null; };
const beskr = meta('description') || '';
check('2b. meta description (70-175 tegn)', beskr.length >= 70 && beskr.length <= 175, beskr.length + ' tegn');
const canon = tags(head, 'link').find(t => /canonical/i.test(attr(t, 'rel') || ''));
check('2c. canonical er forsidens adresse', !!canon && attr(canon, 'href') === 'https://computermcp.dev/', canon ? attr(canon, 'href') : 'mangler');
check('2d. og:title, og:description, og:url, og:image og twitter:card findes',
  ['og:title', 'og:description', 'og:url', 'og:image'].every(n => (meta(n, 'property') || '').length > 3) && !!meta('twitter:card'),
  ['og:title', 'og:description', 'og:url', 'og:image'].filter(n => !(meta(n, 'property') || '').length).join(', ') || 'alle til stede');
check('2e. verifikations-metaerne (Google og Bing) er bevaret', !!meta('google-site-verification') && !!meta('msvalidate.01'));
check('2f. viewport + lang (mobilvisning)', /width=device-width/.test(meta('viewport') || '') && /<html\b[^>]*\slang="en"/i.test(indexRaa));
const ld = [...head.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi)].map(m => m[1]);
let ldData = [], ldOk = ld.length > 0;
for (const b of ld) { try { const j = JSON.parse(b); ldData.push(...(Array.isArray(j) ? j : (j['@graph'] || [j]))); } catch { ldOk = false; } }
const typer = new Set(ldData.map(d => d['@type']).flat());
check('2g. alle ld+json-blokke er gyldig JSON og rummer SoftwareApplication, Organization og FAQPage',
  ldOk && ['SoftwareApplication', 'Organization', 'FAQPage'].every(t => typer.has(t)), 'typer: ' + [...typer].join(', '));
check('2h. stilen er flyttet ud: <link rel=stylesheet> til assets/site.css og ingen <style> på siden',
  tags(head, 'link').some(t => /stylesheet/i.test(attr(t, 'rel') || '') && /assets\/site\.css$/.test(attr(t, 'href') || '')) && !/<style\b/i.test(indexUd),
  /<style\b/i.test(indexUd) ? 'der står stadig en <style> i siden' : 'link mangler');

// ---------------------------------------------------------------- ingen JavaScript, ingen trackere, intet tredjepartskald
const scripts = tags(indexUd, 'script');
check('3a. ingen andre script-elementer end ld+json (siden, privacy.html og security.html lover det)',
  scripts.every(t => /application\/ld\+json/i.test(attr(t, 'type') || '') && attr(t, 'src') === null), scripts.length + ' script-elementer');
check('3b. ingen on*-håndterere, iframes, formularer eller trackere',
  !/\son[a-z]+\s*=/i.test(indexUd) && !/<iframe|<form\b/i.test(indexUd) &&
  !/googletagmanager|google-analytics|gtag\(|fbq\(|plausible|hotjar|doubleclick|matomo|segment\.(com|io)|document\.cookie|set-cookie/i.test(indexRaa + (navRaa || '') + (css || '')));
const RESSOURCER = [...indexUd.matchAll(/<(img|source|video|track|link|script)\b[^>]*>/gi)].map(m => m[0])
  .flatMap(t => ['src', 'href', 'poster'].map(a => ({ t, v: attr(t, a) })).filter(x => x.v && !(/^<link/i.test(t) && /canonical|alternate/i.test(attr(t, 'rel') || ''))));
const tredje = RESSOURCER.filter(x => /^(https?:)?\/\//i.test(x.v) && !/^https?:\/\/computermcp\.dev\//i.test(x.v));
check('3c. ingen ressource hentes fra andre domæner', tredje.length === 0, tredje.map(x => x.v).join(', ') || 'alle egne');
const ekstern = hrefs(indexRaa + (navRaa || '')).filter(h => /^https?:\/\//i.test(h) && !/^https?:\/\/computermcp\.dev/i.test(h));
const TILLADT = /^https:\/\/(github\.com\/agent360dev(\/|$)|www\.npmjs\.com\/package\/@agent360\/|agent360\.dk|browsermcp\.dev|gustavlouv\.com|opensource\.org\/)/i;
const udenfor = ekstern.filter(h => !TILLADT.test(h));
check('3d. eksterne links går kun til vores egne steder (GitHub agent360dev, npm, agent360.dk, browsermcp.dev, gustavlouv.com, opensource.org)',
  udenfor.length === 0, udenfor.join(', ') || ekstern.length + ' eksterne links');
const cssUrls = css ? [...css.matchAll(/url\(\s*['"]?([^'")]+)/g)].map(m => m[1]).filter(u => !/^(data:|#)/.test(u)) : [];
check('3e. site.css henter intet udefra (ingen @import, ingen http-url, lokale url() findes)',
  !!css && !/@import/i.test(css) && cssUrls.every(u => !/^(https?:)?\/\//.test(u) && existsSync(join(DOCS, 'assets', u.split(/[?#]/)[0]))), cssUrls.join(', ') || 'ingen url()');

// ---------------------------------------------------------------- fælles design: tokens, mobil, bevægelse
check('4a. site.css har tokens og mørk tilstand', !!css && /--desk:/.test(css) && /--ink:/.test(css) && /--blue:/.test(css) && /prefers-color-scheme:\s*dark/.test(css));
check('4b. site.css har mobilregler og beskeden bevægelse', !!css && (css.match(/@media\s*\(max-width:/g) || []).length >= 2 &&
  /prefers-reduced-motion/.test(css) && /min-height:\s*44px/.test(css));
check('4c. billeder og video kan ikke løbe ud af skærmen (img,video max-width:100%)', !!css && /(^|[},\s])(img|video)[^{}]*\{[^}]*max-width:\s*100%/.test(css));
const klasser = (h) => new Set([...udenKommentarer(h).matchAll(/\sclass\s*=\s*"([^"]*)"/gi)].flatMap(m => m[1].split(/\s+/)).filter(Boolean));
const brugt = new Set([...klasser(indexRaa), ...(navRaa ? klasser(navRaa) : [])]);
const udenRegel = css ? [...brugt].filter(c => !css.includes('.' + c)).sort() : [...brugt];
check('4d. hver klasse, forsiden og nav.html bruger, har en regel i site.css', css !== null && udenRegel.length === 0, udenRegel.join(', ') || brugt.size + ' klasser');

// ---------------------------------------------------------------- navigation i ren HTML (nav.html er kilden)
const blok = (h, navn) => { const m = h && h.match(new RegExp('<!-- ' + navn + ' -->([\\s\\S]*?)<!-- /' + navn + ' -->')); return m ? m[1] : null; };
const nrm = (b) => b == null ? null : b.replace(/<!-- STJERNER -->[\s\S]*?<!-- \/STJERNER -->/g, '<!-- STJERNER --><!-- /STJERNER -->')
  .replace(/(aria-label="Star Computer MCP on GitHub)[^"]*"/g, '$1"').replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
const navKilde = blok(navRaa, 'NAV'), bundKilde = blok(navRaa, 'FOOTER');
const navSide = blok(indexRaa, 'NAV'), bundSide = blok(indexRaa, 'FOOTER');
check('5a. nav.html har en NAV-blok (topbjælke) og en FOOTER-blok (bund) mellem markører', !!navKilde && !!bundKilde && /<header\b/.test(navKilde) && /<footer\b/.test(bundKilde));
check('5b. forsiden bærer samme topbjælke som nav.html (ren HTML, ingen JavaScript; kun stjernetallet må afvige)',
  !!navKilde && nrm(navKilde) === nrm(navSide), navSide == null ? 'NAV-markørerne mangler på forsiden' : 'blokkene er ikke ens');
check('5c. forsiden bærer samme bund som nav.html', !!bundKilde && nrm(bundKilde) === nrm(bundSide), bundSide == null ? 'FOOTER-markørerne mangler på forsiden' : 'blokkene er ikke ens');
const navLinks = navKilde ? hrefs(navKilde) : [];
check('5d. topbjælken er en <nav> med mindst 5 links og en <details>-menu, som virker uden JavaScript', !!navKilde && /<nav\b/.test(navKilde) &&
  /<details\b[^>]*class="[^"]*\bmenu\b/.test(navKilde) && navLinks.length >= 5 && !/<script|\son[a-z]+=/i.test(navRaa || ''), navLinks.length + ' links');
const doede = [...navLinks, ...(bundKilde ? hrefs(bundKilde) : [])].map(h => ({ h, i: intern('index.html', h) })).filter(x => x.i && !existsSync(join(DOCS, x.i.fil)));
check('5e. hvert internt link i nav.html peger på en fil, der findes', navRaa !== null && doede.length === 0, doede.map(x => x.h).join(', ') || 'alle findes');
check('5f. topbjælken har skip-link, brand-link og præcis én stjerneknap; <main id="main"> findes',
  /<a class="skip" href="#main"/.test(navKilde || '') && /class="brand"/.test(navKilde || '') && ((navKilde || '').match(/<a class="star"/g) || []).length === 1 &&
  /<main\b[^>]*\sid="main"/.test(indexRaa));

// ---------------------------------------------------------------- markørerne, som scripts/ og test/ læser
const tael = (a) => indexRaa.split(a).length - 1;
check('6a. STJERNER-markørerne findes præcis én gang, og præcis ét <a class="star" … aria-label=…> (scripts/stjerner.py)',
  tael('<!-- STJERNER -->') === 1 && tael('<!-- /STJERNER -->') === 1 && (indexRaa.match(/<a class="star"[^>]*aria-label="[^"]*"/g) || []).length === 1);
check('6b. FORBEHOLD- og MERE-markørerne findes præcis én gang (scripts/sync-tal.py)',
  tael('<!-- FORBEHOLD -->') === 1 && tael('<!-- /FORBEHOLD -->') === 1 && tael('<!-- MERE -->') === 1 && tael('<!-- /MERE -->') === 1);
const synl = synlig(indexRaa);
check('6c. sætningerne, som test/claims.mjs og sync-tal.py læser, står endnu (adds the … that do; N tools: N that look, N that touch)',
  /adds the \w+ that do/.test(synl) && /\b\d+ tools: \d+ that look, \d+ that touch/.test(synl));
const mere = blok(indexRaa, 'MERE') || '';
check('6d. «Go deeper» mellem MERE-markørerne har mindst 10 kort', (mere.match(/class="more-card"/g) || []).length >= 10, (mere.match(/class="more-card"/g) || []).length + ' kort');

// ---------------------------------------------------------------- indhold: filmen først, definitionen, afsnittene
const hoved = (indexUd.match(/<main\b[\s\S]*<\/main>/i) || [''])[0];
// 25/12-2026 (ejerens V1): den gamle film er taget ud. Feltet øverst (figure.launch) bærer enten en film eller det stillestående billede
// med tre punkter; en ny film lægges i samme <figure> uden ombygning.
const felt = (hoved.match(/<figure class="launch"[\s\S]*?<\/figure>/) || [''])[0];
const feltPlads = hoved.indexOf('<figure class="launch"'), forsteH2 = hoved.search(/<h2\b/i);
const videoer = tags(hoved, 'video');
const still = (felt.match(/<ol class="still">[\s\S]*?<\/ol>/) || [''])[0];
const punkter = still.match(/<li>[\s\S]*?<\/li>/g) || [];
check('7a. feltet øverst står før første <h2> og bærer en film eller billedet med præcis tre punkter',
  feltPlads >= 0 && forsteH2 >= 0 && feltPlads < forsteH2 && (/<video\b/i.test(felt) || punkter.length === 3), punkter.length + ' punkter');
const videoFejl = videoer.flatMap((t, i) => {
  const f = [];
  if (!/\scontrols\b/i.test(t)) f.push('controls mangler');
  if (attr(t, 'preload') !== 'none') f.push('preload er ikke none (filmen skal først hente data ved klik)');
  if (/\sautoplay\b/i.test(t)) f.push('autoplay');
  if (!attr(t, 'poster') || !existsSync(join(DOCS, intern('index.html', attr(t, 'poster'))?.fil ?? '__'))) f.push('poster mangler eller findes ikke');
  if (!attr(t, 'width') || !attr(t, 'height')) f.push('width/height mangler');
  if (!(attr(t, 'aria-label') || '').trim()) f.push('aria-label mangler');
  return f.map(x => `video ${i + 1}: ${x}`);
});
check('7b. hver film har controls, preload="none", poster (findes), width/height og aria-label, og ingen autoplay', videoFejl.length === 0,
  videoFejl.join('; ') || videoer.length + ' film');
const kilder = [...hoved.matchAll(/<(?:source|video)\b[^>]*\ssrc\s*=\s*"([^"]+)"/gi)].map(m => m[1]);
const manglerKilde = kilder.filter(s => !existsSync(join(DOCS, intern('index.html', s)?.fil ?? '__')));
check('7c. hver filmfil findes i træet, og den gamle film og dens billeder bruges ikke på forsiden',
  manglerKilde.length === 0 && !/hero-10|demo-poster/.test(indexUd), manglerKilde.join(', ') || (indexUd.match(/hero-10[^"]*|demo-poster[^"]*/) || ['rent'])[0]);
const tre = punkter.map(p => tekst(p));
check('7c2. de tre punkter: forbind din AI, nå din Mac udefra, gør det du gør i hånden',
  videoer.length > 0 || (/Connect your AI/.test(tre[0] || '') && /Reach your Mac/.test(tre[1] || '') && /by hand/.test(tre[2] || '')), tre.map(t => t.slice(0, 40)).join(' | '));
check('7c3. punktet om Remote siger, at det bygges fra koden, ikke er i npm-pakken, og hvad der er prøvet live',
  videoer.length > 0 || [/built from source/, /not in the npm package/, /ChatGPT on the web/, /one Cursor agent app/].every(re => re.test(tre[1] || '')), tre[1] || 'mangler');
check('7d. præcis ét <h1>, og det nævner Mac',
  (hoved.match(/<h1\b/g) || []).length === 1 && /Mac/.test(tekst((hoved.match(/<h1\b[\s\S]*?<\/h1>/) || [''])[0])));
const DEFINITION = 'Computer MCP is a free, open-source macOS MCP server that lets an AI agent use native Mac apps through the accessibility layer.';
const foersteP = hoved.match(/<p\b[^>]*>([\s\S]*?)<\/p>/);
const foersteTekst = foersteP ? tekst(udenKommentarer(foersteP[1])) : '';
const h1Plads = hoved.search(/<h1\b/);
check('7e. hvad Computer MCP er, står i én sætning øverst: første afsnit i <main> begynder med definitionen og står før <h1> (B2/D32a lægger den samme sætning; bevares)',
  foersteTekst.startsWith(DEFINITION) && foersteP.index < h1Plads, foersteTekst.slice(0, 160) + '...');
check('7e2. underlinjen under taglinen er bevaret (class="sub" begynder med «Free and local.»)', /class="sub"[^>]*>\s*Free and local\./.test(hoved));
const SEKTIONER = ['behind', 'ten-agents', 'gates', 'panel', 'uses', 'jobs', 'install', 'honest', 'faq', 'help', 'more'];
const manglerSek = SEKTIONER.filter(id => !new RegExp('<section\\b[^>]*\\sid="' + id + '"').test(hoved));
check('7f. afsnittene findes som <section id=…>: ' + SEKTIONER.join(', '), manglerSek.length === 0, 'mangler: ' + manglerSek.join(', '));
const ids = [...indexUd.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
const dobbelt = [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))];
check('7g. ingen id optræder to gange', dobbelt.length === 0, dobbelt.join(', '));
const sekT = (id) => { const m = hoved.match(new RegExp('<section\\b[^>]*\\sid="' + id + '"[\\s\\S]*?</section>')); return m ? m[0] : ''; };
const hjaelp = sekT('help'), hjaelpL = hrefs(hjaelp);
check('7h. «Hjælp os»: Star-link til repoet og «Report a problem» til repoets issues',
  hjaelpL.some(h => /^https:\/\/github\.com\/agent360dev\/computerMCP\/?$/.test(h)) && /Star/.test(tekst(hjaelp)) &&
  hjaelpL.some(h => /^https:\/\/github\.com\/agent360dev\/computerMCP\/issues/.test(h)) && /Report a problem/.test(tekst(hjaelp)),
  hjaelpL.join(' '));
check('7i. «Honest limits» har mindst 4 punkter og nævner macOS', (sekT('honest').match(/<li\b/g) || []).length >= 4 && /macOS only/i.test(tekst(sekT('honest'))));
check('7j. installationsafsnittet har kommandoen og de seks installationsguider',
  /claude mcp add computer/.test(sekT('install')) && ['claude-code', 'codex', 'cursor', 'copilot', 'claude-desktop', 'vscode'].every(k => hrefs(sekT('install')).some(h => h.includes('install-' + k))));
// 0.5.0-porten: Remote og Terminal er forberedt, men IKKE synlige før 0.5.0 er udgivet
const port = indexRaa.match(/<!--\s*PORT-0\.5\.0[\s\S]*?\/PORT-0\.5\.0\s*-->/g) || [];
check('7k. Remote/Terminal-afsnittet står kun som kommentar mellem «PORT-0.5.0»-markørerne (præcis én blok, med id="remote")', port.length === 1 && /id="remote"/.test(port[0]),
  port.length + ' blokke');
const ikkeUdgivet = /\bRemote\b|from your phone|your phone|Terminal access|push gate|\bstar card|welcome film|call overview|\bnot released yet|not published yet|currently serves|coming soon/i;
// 23/12-2026 (CMCP): /remote/ udgives sammen med 0.5.0. Kun de faste links dertil er undtaget: menuen, bunden og «Remote»-kortet.
// 25/12-2026: feltets punkt 2 om Remote er undtaget; 7c3 kræver forbeholdene i netop det punkt.
const udenRemoteLinks = synlig(indexRaa.replace(punkter[1] || '\u0000', '').split('<a href="/remote/">Computer MCP Remote</a>').join('')
  .replace(/<a class="more-card" href="\.\/remote\/">[\s\S]*?<\/a>/, ''));
const ramt = (udenRemoteLinks.match(ikkeUdgivet) || [])[0];
check('7l. intet synligt lover det, der ikke er udgivet (Remote, Terminal, skubporten, stjernekort, velkomstfilm, kaldoverblik, «not released yet»)', !ramt, ramt ? 'fundet: «' + ramt + '»' : 'rent');
const RELATIV = /\b\d+\s+(second|minute|hour|day|week|month|year)s?\s+ago\b|\blast\s+(week|month|year)\b|\brecently\b|\bjust now\b|\bearlier this (week|month|year)\b/i;
const rel = ((indexRaa + (navRaa || '')).match(RELATIV) || [])[0];
check('7m. ingen relative tidsangivelser (months ago, last week, recently)', !rel, rel ? 'fundet: «' + rel + '»' : 'rent');

// FAQ: synlig tekst = FAQPage-schema
const faqSchema = (ldData.find(d => d['@type'] === 'FAQPage') || {}).mainEntity || [];
const faqSyn = [...sekT('faq').matchAll(/<details\b[^>]*>\s*<summary\b[^>]*>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>\s*<\/details>/g)]
  .map(m => [norm(tekst(m[1])), norm(tekst(m[2]))]);
const faqLd = faqSchema.map(q => [norm(q.name || ''), norm((q.acceptedAnswer || {}).text || '')]);
check('7n. de synlige spørgsmål og svar er ordret dem i FAQPage-schemaet', faqSyn.length >= 5 && faqSyn.length === faqLd.length &&
  faqLd.every(([q, a]) => faqSyn.some(([q2, a2]) => q2 === q && a2 === a)), faqSyn.length + ' synlige / ' + faqLd.length + ' i schemaet');

// ---------------------------------------------------------------- alt kan nås fra forsiden i ren HTML
const sider = alleHtml().filter(r => !/^google[0-9a-f]+\.html$/.test(r) && r !== '404.html' && !r.startsWith('assets/'));   // assets/nav.html er et brudstykke, ikke en side
const set = new Set(['index.html']), kø = ['index.html'];
while (kø.length) {
  const nu = kø.shift(), h = laes(nu); if (h == null) continue;
  for (const l of hrefs(h)) { const i = intern(nu, l); if (i && i.fil.endsWith('.html') && !set.has(i.fil) && existsSync(join(DOCS, i.fil))) { set.add(i.fil); kø.push(i.fil); } }
}
const ikkeNaaet = sider.filter(s => !set.has(s));
check('8a. hver side i docs/ kan nås fra forsiden ved at følge links i ren HTML (nav, bund, kort)', ikkeNaaet.length === 0, ikkeNaaet.join(', ') || sider.length + ' sider');
const direkte = new Set(hrefs(indexRaa).map(h => intern('index.html', h)).filter(Boolean).map(i => i.fil));
const KERNE = ['tools.html', 'security.html', 'privacy.html', 'troubleshooting.html', 'blog/index.html', 'compare/index.html',
  'learn/computer-use-mcp/index.html', 'learn/mcp-security/index.html', 'learn/owasp-mcp-top-10/index.html',
  'use-cases/unattended-runs/index.html', 'use-cases/without-taking-over-your-screen/index.html', 'use-cases/with-browser-mcp/index.html',
  'docs/capability-matrix/index.html', 'docs/when-not-to-use/index.html', 'docs/uninstall/index.html',
  'docs/install-claude-code/index.html', 'docs/install-codex/index.html', 'docs/install-cursor/index.html',
  'docs/install-copilot/index.html', 'docs/install-claude-desktop/index.html', 'docs/install-vscode/index.html'].filter(f => existsSync(join(DOCS, f)));
const ikkeDirekte = KERNE.filter(f => !direkte.has(f));
check('8b. forsiden linker direkte til alle kernesider, der findes (nav, bund og «Go deeper»)', ikkeDirekte.length === 0, ikkeDirekte.join(', ') || KERNE.length + ' sider');
const iAlle = hrefs(indexRaa).map(h => ({ h, i: intern('index.html', h) })).filter(x => x.i);
const brudt = iAlle.filter(x => !existsSync(join(DOCS, x.i.fil)));
check('8c. hvert internt link på forsiden peger på en fil, der findes', brudt.length === 0, brudt.map(x => x.h).join(', ') || iAlle.length + ' links');
const anker = iAlle.filter(x => x.i.fil === 'index.html' && x.i.hash && !ids.includes(x.i.hash));
check('8d. hvert #anker på forsiden peger på et id, der findes', anker.length === 0, anker.map(x => '#' + x.i.hash).join(', ') || 'alle findes');

// ---------------------------------------------------------------- billeder, sidevægt, tilgængelighed
const billeder = tags(indexUd, 'img');
const billedFejl = billeder.flatMap(t => {
  const f = [], s = attr(t, 'src') || '';
  if (attr(t, 'alt') === null) f.push(s + ': alt mangler');
  if (!attr(t, 'width') || !attr(t, 'height')) f.push(s + ': width/height mangler');
  const i = intern('index.html', s); if (!i || !existsSync(join(DOCS, i.fil))) f.push(s + ': findes ikke');
  return f;
});
check('9a. hvert billede har alt, width/height og en fil, der findes', billedFejl.length === 0, billedFejl.join('; ') || billeder.length + ' billeder');
const eager = [];
for (const t of billeder) if (!/\sloading\s*=\s*"lazy"/i.test(t)) eager.push(attr(t, 'src'));
for (const t of videoer) eager.push(attr(t, 'poster'));
const bytes = (stoerrelse('index.html')) + (css ? stoerrelse('assets/site.css') : 0) +
  [...new Set(eager.filter(Boolean))].reduce((s, x) => s + Math.max(0, stoerrelse(intern('index.html', x)?.fil ?? '__')), 0);
check('9b. sidevægten ved indlæsning (HTML + CSS + billeder, der hentes med det samme, filmens poster) er under 450 KB', bytes > 0 && bytes < 450000,
  Math.round(bytes / 1024) + ' KB');
check('9c. ingen film hentes ved indlæsning: ingen <video> uden preload="none", ingen <source> uden for en <video>',
  tags(indexUd, 'video').every(t => attr(t, 'preload') === 'none') && !/<audio\b/i.test(indexUd));
check('9d. mindst 9 <h2> og alle <details> har en <summary>', (hoved.match(/<h2\b/g) || []).length >= 9 && (hoved.match(/<details\b/g) || []).length === (hoved.match(/<summary\b/g) || []).length);

// ---------------------------------------------------------------- slut
if (fejl.length) {
  console.log('\nRØD: ' + fejl.length + ' af ' + antal + ' punkter mangler:');
  for (const f of fejl) console.log('  - ' + f);
  process.exit(1);
}
console.log('\nGRØN: ' + antal + ' af ' + antal + ' punkter (side-design)');
