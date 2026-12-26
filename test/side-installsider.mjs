// INSTALLSIDER E3 (D43): fire nye install-sider - OpenCode, Gemini CLI, Windsurf (Devin Desktop) og Cline.
//
// HVORFOR (the owner 21/12-2026 kl. 11.28): «Vi burde ogsaa for websitet lave noget seo, geo, aeo saa vi
// ranker paa alt relevant.» Klient-varianter («computer mcp opencode», «... gemini cli», «... windsurf»,
// «... cline») er soegeord, der kan ranke, og en side der paastaar en konfiguration der ikke virker, er
// vaerre end ingen side. Derfor binder proeven (1) hver klients konfiguration til klientens EGNE docs
// (maalt 21/12-2026, se FAKTA.md) og (2) hver paastand om Computer MCP til den udgivne version.
//
// Proeven laeser KUN filer (node:fs). Intet net, intet skrevet, ingen midlertidig mappe.
//
// D41 (E1) ER EN AFHAENGIGHED (B, C): siderne bygges oven paa D32a og D41. Proeven KRAEVER docs/assets/site.css og
// docs/assets/nav.html (OPSÆTNING, exit 2, hvis de mangler), og den tjekker
//   - at hver side bærer D41's topbjælke og bund ordret (blokkene <!-- NAV --> og <!-- FOOTER --> fra nav.html),
//     og at <main class="wrap" id="main"> findes, saa «Skip to content» (#main) rammer noget;
//   - at hver klasse siden bruger findes i site.css eller i sidens egen <style> (kun det site.css ikke har: .subhero,
//     .sh-text, .viz, .term, .crumb, .lede, .meta, .scroll, .rel, .box ...), at den egne <style> ikke definerer
//     tokens (:root), topbjælke (.top, .brand) eller bund (footer), og at den er hoejst 9500 byte;
//   - at siden IKKE har noget script ud over JSON-LD (A): D41 laver bevidst ingen site.js, og privacy.html og
//     security.html lover, at det eneste script paa siden er JSON-LD.
// INGEN FILM: filmblokken og docs/film/ paa installationssiderne er C2's (chattens afgoerelse 21/12-2026 ca. 15.5x, som for D42b).
// Proeven kraever derfor, at siderne IKKE har <video>/<audio>/<source>/<track>, poster= eller link til /film/ eller en MP4-fil.
//
// Exit 0 = groen, 1 = roed (linjer der starter med «RØD:»), 2 = opsaetning (en fil proeven selv skal bruge mangler,
// eller proeven selv gik ned - en nedbrud staar aldrig som roed).
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
const SITE = 'https://computermcp.dev';
const DATO_ISO = '2026-12-21';          // dagen klientens docs blev tjekket (FAKTA.md)
const DATO_TEKST = '21 December 2026';

// «udgivet»: den version klientens seneste udgivelse havde paa maaledagen (FAKTA.md, «Udgivne versioner», 21/12-2026).
// Kildelinjen skal nævne den og linke til udgivelsens tag. Windsurf/Devin Desktop har intet versionsnummer paa sine docs-sider.
const SIDER = [
  { dir: 'install-opencode', navn: 'OpenCode', docs: ['https://opencode.ai/docs/mcp-servers/', 'https://opencode.ai/v1/docs/mcp-servers/'],
    udgivet: { tag: 'v2.6.6', url: 'https://github.com/anomalyco/opencode/releases/tag/v2.6.6' } },
  { dir: 'install-gemini-cli', navn: 'Gemini CLI', docs: ['https://geminicli.com/docs/tools/mcp-server/'],
    udgivet: { tag: 'v0.74.1', url: 'https://github.com/google-gemini/gemini-cli/releases/tag/v0.74.1' } },
  { dir: 'install-windsurf', navn: 'Windsurf', docs: ['https://docs.devin.ai/windsurf/plugins/cascade/mcp', 'https://docs.devin.ai/desktop/cascade/mcp'],
    omdoebning: 'https://devin.ai/blog/windsurf-is-now-devin-desktop/' },
  { dir: 'install-cline', navn: 'Cline', docs: ['https://docs.cline.bot/mcp/configuring-mcp-servers'],
    udgivet: { tag: 'v4.1.30', url: 'https://github.com/cline/cline/releases/tag/v4.1.30' } },
];
// Klasser, som site.css (D41) ikke har, og som siden maa definere i sin egen <style> (som D42c).
const EGNE_KLASSER = new Set(['subhero', 'sh-text', 'viz', 'term', 'crumb', 'lede', 'meta', 'scroll', 'rel', 'box', 'human', 'p', 'm', 'o']);

const fails = [];
const check = (label, cond, detail = '') => {
  console.log(`${cond ? 'OK   ' : 'RØD: '}${label}${detail ? ' - ' + detail : ''}`);
  if (!cond) fails.push(label);
};

// ---------- smaa vaerktoejer ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', rarr: '→', larr: '←', mdash: '—', ndash: '–', hellip: '…', copy: '©', times: '×', check: '✓' };
const afkod = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : m;
  }
  return ENT[e.toLowerCase()] ?? m;
});
const fjernTags = (s) => s.replace(/<[^>]+>/g, ' ');
const samlMellemrum = (s) => s.replace(/\s+/g, ' ').trim();
const stram = (s) => s.replace(/\s+/g, '');
const synlig = (html) => samlMellemrum(afkod(fjernTags(html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' '))));
const ratTekst = (html) => afkod(fjernTags(html.replace(/<style\b[\s\S]*?<\/style>/gi, ' ')));   // inkl. JSON-LD
const attrs = (s) => {
  const o = {};
  for (const m of s.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    o[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return o;
};
const udenKommentar = (h) => h.replace(/<!--[\s\S]*?-->/g, ' ');
const lister = (n) => `${n.length ? n.join(' | ') : ''}`;
const gaa = (v, fn) => { fn(v); if (v && typeof v === 'object') for (const x of Object.values(v)) gaa(x, fn); };

function alleHtml(dir, ud = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) alleHtml(p, ud); else if (e.name.endsWith('.html')) ud.push(p);
  }
  return ud;
}
function hoved(html) {
  const t = html.match(/<title>([\s\S]*?)<\/title>/i);
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const d = html.match(/<meta\b[^>]*\bname="description"[^>]*>/i);
  const c = html.match(/<link\b[^>]*\brel="canonical"[^>]*>/i);
  return {
    titel: t ? samlMellemrum(afkod(t[1])) : null,
    h1: h1 ? samlMellemrum(afkod(fjernTags(h1[1]))) : null,
    beskrivelse: d ? afkod(attrs(d[0].slice(5, -1)).content ?? '') : null,
    canonical: c ? attrs(c[0].slice(5, -1)).href ?? null : null,
  };
}
function skud(tekst) {
  const w = tekst.toLowerCase().match(/[a-z0-9_@/.\-]+/g) || [];
  const s = new Set();
  for (let i = 0; i + 8 <= w.length; i++) s.add(w.slice(i, i + 8).join(' '));
  return s;
}

// ---------- hvad proeven selv udleder (aldrig skrevet ind) ----------
function opsaetning() {
  for (const f of ['mcp-server/package.json', 'mcp-server/tools.js']) {
    if (!existsSync(join(ROOT, f))) { console.error(`OPSÆTNING: ${f} findes ikke`); process.exit(2); }
  }
  if (!existsSync(DOCS)) { console.error('OPSÆTNING: docs/ findes ikke'); process.exit(2); }
  for (const f of ['docs/assets/site.css', 'docs/assets/nav.html']) {
    if (!existsSync(join(ROOT, f))) { console.error(`OPSÆTNING: ${f} findes ikke (D41 skal være bygget; siderne bygges oven på D32a og D41)`); process.exit(2); }
  }
  const pkg = JSON.parse(readFileSync(join(ROOT, 'mcp-server/package.json'), 'utf8')).name;
  const src = readFileSync(join(ROOT, 'mcp-server/tools.js'), 'utf8');
  const N = (src.match(/tier:\s*TIER\./g) || []).length;
  const L = (src.match(/tier:\s*TIER\.READ\b/g) || []).length;
  if (!pkg || N < 10 || L < 1) { console.error(`OPSÆTNING: pakkenavn/vaerktoejstal kunne ikke udledes (${pkg}, ${N}, ${L})`); process.exit(2); }
  return { pkg, N, L };
}
const ORD = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'twenty-one', 'twenty-two', 'twenty-three',
  'twenty-four', 'twenty-five', 'twenty-six', 'twenty-seven', 'twenty-eight', 'twenty-nine', 'thirty', 'thirty-one', 'thirty-two',
  'thirty-three', 'thirty-four', 'thirty-five', 'thirty-six', 'thirty-seven', 'thirty-eight', 'thirty-nine', 'forty'];

function hoved_alt() {
  const { pkg, N, L } = opsaetning();
  const NPX = `${pkg}@latest`;
  const andre = alleHtml(DOCS);
  const nyeFiler = new Set(SIDER.map((s) => join(DOCS, 'docs', s.dir, 'index.html')));
  const bestaaende = andre.filter((f) => !nyeFiler.has(f)).map((f) => ({ f, ...hoved(readFileSync(f, 'utf8')) }));
  const installDirs = readdirSync(join(DOCS, 'docs')).filter((n) => /^install-/.test(n));

  // Findes de fire sider?
  const sider = [];
  for (const s of SIDER) {
    const fil = join(DOCS, 'docs', s.dir, 'index.html');
    const findes = existsSync(fil);
    check(findes ? `${s.dir}: docs/docs/${s.dir}/index.html findes` : `${s.dir}: docs/docs/${s.dir}/index.html findes ikke`, findes);
    if (findes) sider.push({ ...s, fil, html: readFileSync(fil, 'utf8') });
  }

  for (const s of sider) proevSide(s, { pkg, N, L, NPX, bestaaende, installDirs });

  // Mellem siderne: ingen dubletter, hver side har eget indhold.
  if (sider.length === SIDER.length) {
    const hs = sider.map((s) => ({ dir: s.dir, ...hoved(s.html) }));
    for (const felt of ['titel', 'h1', 'beskrivelse', 'canonical']) {
      const set = new Set(hs.map((h) => (h[felt] || '').toLowerCase()));
      check(`de fire sider har hver sin ${felt}`, set.size === hs.length);
    }
    const S = sider.map((s) => skud(synlig((s.html.match(/<main\b[\s\S]*?<\/main>/i) || [s.html])[0])));   // kun sidens eget indhold, ikke de fælles blokke
    let hoejeste = 0, par = '';
    for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
      let fael = 0; for (const x of S[i]) if (S[j].has(x)) fael++;
      const jac = fael / (S[i].size + S[j].size - fael);
      if (jac > hoejeste) { hoejeste = jac; par = `${sider[i].dir} / ${sider[j].dir}`; }
    }
    check('ingen to sider ligner hinanden for meget (8-ords-sekvenser, Jaccard under 0,65)', hoejeste < 0.65, `højeste ${hoejeste.toFixed(2)} (${par})`);
    sider.forEach((s, i) => {
      const andreSkud = new Set(); S.forEach((x, k) => { if (k !== i) for (const y of x) andreSkud.add(y); });
      let egne = 0; for (const x of S[i]) if (!andreSkud.has(x)) egne++;
      const andel = egne / Math.max(1, S[i].size);
      check(`${s.dir}: mindst 25 % af indholdet er sidens eget (ikke fælles med de tre andre)`, andel >= 0.25, `${(andel * 100).toFixed(0)} %`);
    });
  }
}

function proevSide(s, { pkg, N, L, NPX, bestaaende, installDirs }) {
  const { dir, navn, html } = s;
  const K = (l, c, d = '') => check(`${dir}: ${l}`, c, d);
  const canon = `${SITE}/docs/${dir}/`;
  const vis = synlig(html);
  const rat = ratTekst(html);
  const stramVis = stram(vis);
  const har = (frase) => stramVis.includes(stram(frase));

  // --- 1. head ---
  K('<html lang="en"> med charset og viewport', /<html[^>]*\blang="en"/i.test(html) && /<meta\s+charset="utf-8"/i.test(html) && /<meta\s+name="viewport"/i.test(html));
  const h = hoved(html);
  K('title er 20-70 tegn og nævner klienten og Computer MCP', !!h.titel && h.titel.length >= 20 && h.titel.length <= 70 && h.titel.includes(navn) && h.titel.includes('Computer MCP'), h.titel ? `${h.titel.length} tegn: ${h.titel}` : 'mangler');
  K('meta description er 70-170 tegn', !!h.beskrivelse && h.beskrivelse.length >= 70 && h.beskrivelse.length <= 170, h.beskrivelse ? `${h.beskrivelse.length} tegn` : 'mangler');
  K(`canonical er præcis ${canon}`, h.canonical === canon, String(h.canonical));
  const meta = {};
  for (const m of html.matchAll(/<meta\b([^>]*)>/gi)) { const a = attrs(m[1]); const k = a.property ?? a.name; if (k && a.content !== undefined) meta[k] = afkod(a.content); }
  K('og:type er article, og og:url er canonical', meta['og:type'] === 'article' && meta['og:url'] === canon);
  K('og:title og twitter:title nævner klienten', (meta['og:title'] || '').includes(navn) && (meta['twitter:title'] || '').includes(navn));
  K('og:description og twitter:description er 70-200 tegn', ['og:description', 'twitter:description'].every((k) => (meta[k] || '').length >= 70 && (meta[k] || '').length <= 200));
  K('og:image og twitter:image er /og-image.jpg, og filen findes', meta['og:image'] === `${SITE}/og-image.jpg` && meta['twitter:image'] === `${SITE}/og-image.jpg` && existsSync(join(DOCS, 'og-image.jpg')));
  K('twitter:card er summary_large_image', meta['twitter:card'] === 'summary_large_image');
  const dubletter = [];
  for (const o of bestaaende) {
    if (o.titel && h.titel && o.titel.toLowerCase() === h.titel.toLowerCase()) dubletter.push(`title = ${o.f.replace(DOCS, 'docs')}`);
    if (o.h1 && h.h1 && o.h1.toLowerCase() === h.h1.toLowerCase()) dubletter.push(`h1 = ${o.f.replace(DOCS, 'docs')}`);
    if (o.beskrivelse && h.beskrivelse && o.beskrivelse === h.beskrivelse) dubletter.push(`description = ${o.f.replace(DOCS, 'docs')}`);
    if (o.canonical && o.canonical === h.canonical) dubletter.push(`canonical = ${o.f.replace(DOCS, 'docs')}`);
  }
  K('title, h1, description og canonical er ikke brugt af nogen anden side i docs/', dubletter.length === 0, lister(dubletter.slice(0, 3)));

  // --- 2. overskrifter ---
  K('præcis én <h1>, og den nævner klienten', (html.match(/<h1\b/gi) || []).length === 1 && (h.h1 || '').includes(navn), h.h1 || 'mangler');
  const h2 = [...html.matchAll(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/gi)].map((m) => ({ id: attrs(m[1]).id, tekst: samlMellemrum(afkod(fjernTags(m[2]))) }));
  const ankre = (html.match(/<h2>The whole thing, in three steps<\/h2>/g) || []).length;
  K('<h2>The whole thing, in three steps</h2> findes præcis én gang, uden attributter (scripts/sync-tal.py bruger den som anker)', ankre === 1, `${ankre} gange`);
  for (const n of [1, 2, 3]) {
    const x = h2.find((e) => e.id === `step-${n}`);
    K(`<h2 id="step-${n}"> findes og starter med «Step ${n}»`, !!x && x.tekst.startsWith(`Step ${n}`), x ? x.tekst : 'mangler');
  }
  for (const t of ['Other clients', 'FAQ', 'Related']) K(`<h2>${t}</h2> findes`, h2.some((e) => e.tekst === t));

  // --- 3. JSON-LD ---
  const noder = [];
  let ldFejl = 0;
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*"application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(m[1]);
      const flad = (x) => (Array.isArray(x) ? x.flatMap(flad) : x && x['@graph'] ? flad(x['@graph']) : x ? [x] : []);
      noder.push(...flad(j));
    } catch { ldFejl++; }
  }
  K('al JSON-LD kan parses', ldFejl === 0 && noder.length > 0, ldFejl ? `${ldFejl} script(s) er ugyldige` : '');
  const type = (t) => noder.filter((n) => n['@type'] === t);
  for (const t of ['BreadcrumbList', 'HowTo', 'TechArticle', 'FAQPage']) K(`JSON-LD har præcis én ${t}`, type(t).length === 1, `${type(t).length}`);
  const ider = noder.map((n) => n['@id']);
  K('hver JSON-LD-node har et unikt @id, der begynder med canonical#', ider.every((i) => typeof i === 'string' && i.startsWith(`${canon}#`)) && new Set(ider).size === ider.length, lister(ider.map(String)));
  const bc = type('BreadcrumbList')[0];
  if (bc) {
    const li = bc.itemListElement || [];
    K('BreadcrumbList: mindst 3 led med position 1..n, første led er forsiden og sidste led er canonical',
      li.length >= 3 && li.every((x, i) => x.position === i + 1 && x.name) && li[0].item === `${SITE}/` && li[li.length - 1].item === canon);
  }
  const ht = type('HowTo')[0];
  if (ht) {
    const st = ht.step || [];
    K('HowTo: mindst 3 trin med name, text og url mod #step-N, og totalTime er ISO', st.length >= 3 && st.every((x, i) => x.name && x.text && x.url === `${canon}#step-${i + 1}`) && /^PT\d+M$/.test(ht.totalTime || ''));
  }
  const ta = type('TechArticle')[0];
  if (ta) {
    // 22/12-2026 (SENERE 39): dateModified er dagen SIDEN sidst blev rettet, ikke dagen klientens docs blev tjekket (den staar i den synlige <time>
    // nedenfor). a5c2f25 rettede Windows/Linux-svaret paa alle fire sider 22/12, saa dateModified maa vaere paa eller efter maaledagen og ikke i fremtiden.
    const IMORGEN_ISO = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    K('TechArticle: url er canonical, inLanguage en, dateModified er en rigtig dato fra maaledagen og ikke i fremtiden, headline er h1, forfatter Agent360',
      ta.url === canon && ta.inLanguage === 'en' && /^\d{4}-\d{2}-\d{2}$/.test(ta.dateModified) && ta.dateModified >= DATO_ISO && ta.dateModified <= IMORGEN_ISO && ta.headline === h.h1 && ta.author?.name === 'Agent360', `dateModified ${ta.dateModified}`);
  }
  const fq = type('FAQPage')[0];
  if (fq) {
    const sp = fq.mainEntity || [];
    // kun sidens <main>: D41's topbjælke har selv en <details>-menu, som ikke er et FAQ-spørgsmål
    const indhold = (html.match(/<main\b[\s\S]*?<\/main>/i) || [''])[0];
    const summaries = [...indhold.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/gi)].map((m) => samlMellemrum(afkod(fjernTags(m[1]))));
    const detaljer = (indhold.match(/<details\b/gi) || []).length;
    K('FAQ: mindst 5 spørgsmål, og de er ordret de synlige <summary> i samme rækkefølge', sp.length >= 5 && detaljer === sp.length && sp.map((q) => q.name).join('\n') === summaries.join('\n'), `${sp.length} i JSON-LD, ${summaries.length} synlige`);
    const mangler = sp.filter((q) => !stramVis.includes(stram(samlMellemrum(afkod(fjernTags(q.acceptedAnswer?.text || '')))))).map((q) => q.name);
    K('FAQ: hvert svar i JSON-LD står også ordret på siden', sp.every((q) => q.acceptedAnswer?.text) && mangler.length === 0, lister(mangler.slice(0, 2)));
  }
  const ldItems = [];
  gaa(noder, (v) => { if (v && typeof v === 'object') for (const k of ['item', 'url']) if (typeof v[k] === 'string' && v[k].startsWith(SITE)) ldItems.push(v[k]); });
  const doede = ldItems.filter((u) => !intern(u.slice(SITE.length) || '/').ok);
  K('interne adresser i JSON-LD peger på filer, der findes', doede.length === 0, lister(doede.slice(0, 3)));

  // --- 4. kodeblokke ---
  const blokke = [...html.matchAll(/<pre\b[^>]*>\s*<code\b[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi)].map((m) => afkod(fjernTags(m[1]).replace(/[ \t]+\n/g, '\n')));
  K('mindst 2 kodeblokke (<pre><code>)', blokke.length >= 2, `${blokke.length}`);
  const jsonFejl = [], jsons = [];
  blokke.forEach((b, i) => {
    const m = b.match(/\{[\s\S]*\}/);
    if (!m) return;
    try { jsons.push(JSON.parse(m[0])); } catch (e) { jsonFejl.push(`blok ${i + 1}: ${String(e.message).slice(0, 60)}`); }
  });
  K('hver JSON i en kodeblok kan parses', jsonFejl.length === 0, lister(jsonFejl.slice(0, 2)));
  const opsKode = blokke.filter((b) => /mcpServers|"servers"|--add-mcp|mcp add/.test(b));
  K(`hver opsætningsblok indeholder pakkenavnet ${pkg}`, opsKode.length >= 2 && opsKode.every((b) => b.includes(pkg)), `${opsKode.length} opsætningsblokke`);

  // --- 5. klientens konfiguration (kilde: klientens egne docs, FAKTA.md) ---
  const npxArgs = (srv) => srv && srv.command === 'npx' && Array.isArray(srv.args) && srv.args.length === 2 && srv.args[0] === '-y' && srv.args[1] === NPX;
  const mcpServers = jsons.map((j) => j?.mcpServers?.computer).filter(Boolean);
  const alle = (arr, f) => arr.length > 0 && arr.every(f);
  if (dir === 'install-opencode') {
    const v2 = jsons.map((j) => j?.mcp?.servers?.computer).filter(Boolean);
    const v1 = jsons.map((j) => j?.mcp?.computer).filter(Boolean);
    const lokal = (x) => x.type === 'local' && Array.isArray(x.command) && x.command.join(' ') === `npx -y ${NPX}`;
    K('V2-blok: mcp.servers.computer med type local og command som én liste (npx -y pakken@latest)', alle(v2, lokal));
    K('V1-blok: mcp.computer med type local, samme command og enabled true', alle(v1, (x) => lokal(x) && x.enabled === true));
    K('skrivebeskyttet V2-blok: environment.CMCP_MODE er readonly (OpenCode bruger environment, ikke env)', v2.some((x) => x.environment?.CMCP_MODE === 'readonly') && !v2.concat(v1).some((x) => 'env' in x));
    K('kommandoen opencode mcp add computer -- npx -y pakken@latest står i en kodeblok', blokke.some((b) => b.includes(`opencode mcp add computer -- npx -y ${NPX}`)));
    K('den skrivebeskyttede kommando bruger --env CMCP_MODE=readonly før --', blokke.some((b) => b.includes(`opencode mcp add computer --env CMCP_MODE=readonly -- npx -y ${NPX}`)));
    for (const t of ['opencode mcp list', '/mcps', '--global', 'opencode.json', '~/.config/opencode/opencode.json']) K(`teksten nævner ${t}`, har(t));
  } else {
    K('mcpServers.computer bruger command npx og args ["-y", "pakken@latest"] i alle blokke', alle(mcpServers, npxArgs));
    K('en skrivebeskyttet blok har env.CMCP_MODE = readonly', mcpServers.some((x) => x.env?.CMCP_MODE === 'readonly'));
    if (dir === 'install-gemini-cli') {
      let trust = false; gaa(jsons, (v) => { if (v && typeof v === 'object' && v.trust === true) trust = true; });
      K('trust sættes aldrig til true (i ingen blok og ingen tekst)', !trust && !/"trust"\s*:\s*true/.test(html));
      for (const t of ['~/.gemini/settings.json', '.gemini/settings.json', 'gemini mcp list', '/mcp', 'gemini trust']) K(`teksten nævner ${t}`, har(t));
    }
    if (dir === 'install-windsurf') {
      for (const t of ['~/.config/devin/mcp_config.json', '.devin/mcp_config.json', '.devin/mcp_config.local.json', '~/.codeium/windsurf/mcp_config.json',
        'Open MCP config file', 'Install MCPs for', 'renamed Devin Desktop on 2 June 2026']) K(`teksten nævner ${t}`, har(t));
      K('siden kender begge navne og begge docs-sider: Windsurf/Cascade og Devin Desktop/Devin Local', har('Cascade') && har('Devin Local') && har('Devin Desktop'));
      // D: kun det, kilderne siger. Disse formuleringer staar ikke i nogen af de tre kilder (FAKTA.md) eller er relative.
      const forbudt = ['now called', 'Older Windsurf', 'older builds', 'next place the docs', 'successor', 'legacy', 'deprecated', 'is now called', 'formerly'];
      const fundet = forbudt.filter((t) => vis.toLowerCase().includes(t.toLowerCase()));
      K('Windsurf-siden bruger ingen relativ eller opfundet omtale af omdøbningen (now called, Older Windsurf builds, next place the docs, successor, legacy)', fundet.length === 0, lister(fundet));
      K('«open the config file from there» står ikke (docs-siden for Devin Local siger det ikke)', !har('open the config file from there'));
    }
    if (dir === 'install-cline') {
      K('autoApprove er en tom liste og disabled er false i hver blok', alle(mcpServers, (x) => Array.isArray(x.autoApprove) && x.autoApprove.length === 0 && x.disabled === false));
      K('autoApprove er aldrig fyldt noget sted på siden, heller ikke i terminal-figuren (viz)', !/"autoApprove"\s*:\s*\[\s*[^\]\s]/.test(afkod(html)));
      K('alwaysAllow nævnes ikke (det er ikke Clines felt)', !/alwaysAllow/.test(html));
      for (const t of ['cline_mcp_settings.json', 'CLINE_MCP_SETTINGS_PATH', '~/.cline/data/settings/cline_mcp_settings.json', 'autoApprove']) K(`teksten nævner ${t}`, har(t));
    }
  }
  // tilladelser: hvilken app det er, sagt ærligt
  K('Step 2 nævner Accessibility, Screen Recording og System Settings', has3(vis));
  K('«Something we have not tested, and would rather say so» med link til issue #4', har('Something we have not tested, and would rather say so') && html.includes('https://github.com/agent360dev/computerMCP/issues/4'));
  K('FAQ siger ærligt: «We have not yet measured this from a machine with permissions reset»', har('We have not yet measured this from a machine with permissions reset'));
  K('app-navnet er klientens rigtige (terminal-app for terminal-klienter, editor-app for editor-klienter)',
    dir === 'install-windsurf' ? har('editor app') : dir === 'install-cline' ? har('editor') && har('terminal app') : har('terminal app'));

  // --- 6. kilde og dato ---
  K(`«Checked against ... documentation on ${DATO_TEKST}» står synligt`, new RegExp(`Checked against[^.]{0,140}documentation on ${DATO_TEKST}`).test(vis));
  K(`<time datetime="${DATO_ISO}">${DATO_TEKST}</time>`, new RegExp(`<time\\s+datetime="${DATO_ISO}"[^>]*>\\s*${DATO_TEKST}\\s*</time>`).test(html));
  K('«documentation check, not a test run» (vi har ikke kørt Computer MCP i klienten for denne side)', har('documentation check, not a test run'));
  for (const u of s.docs) K(`linker til klientens egen dokumentation ${u}`, html.includes(`href="${u}"`));
  // E: kildelinjen nævner den udgivne version og linker til udgivelsens tag - eller siger åbent, at kilden ingen version har.
  const metaLinje = samlMellemrum((html.match(/<p class="meta">[\s\S]*?<\/p>/) || [''])[0]);
  if (s.udgivet) {
    const { tag, url } = s.udgivet;
    K(`kildelinjen nævner ${navn} ${tag} og linker til udgivelsens tag ${url}`,
      metaLinje.includes(`</a> on <time datetime="${DATO_ISO}">${DATO_TEKST}</time>, when the latest ${navn} release was <a href="${url}">${tag}</a>`), metaLinje.slice(0, 160));
  } else {
    K('kildelinjen siger, at dokumentationssiderne ikke nævner noget versionsnummer, og at siden derfor ikke nævner et', har('The documentation pages name no version number, so this page names none'));
  }
  if (s.omdoebning) {
    K('kildelinjen linker til BEGGE docs-sider (Cascade-siden og Devin Local-siden)', s.docs.every((u) => metaLinje.includes(`href="${u}"`)), lister(s.docs.filter((u) => !metaLinje.includes(`href="${u}"`))));
    K(`omdøbningen 2 June 2026 har sin kilde: linket ${s.omdoebning} står i kildelinjen`, metaLinje.includes(`href="${s.omdoebning}"`) && har('The rename on 2 June 2026 is from'));
  }

  // --- 7. tal (kun udgivne tal, udledt af koden) ---
  const forkerte = [];
  for (const m of rat.matchAll(/\b(\d+) tools\b/gi)) if (Number(m[1]) !== N) forkerte.push(m[0]);
  for (const m of rat.matchAll(/\b(\d+) read tools\b/gi)) if (Number(m[1]) !== L) forkerte.push(m[0]);
  for (const m of rat.matchAll(/\b([a-z]+(?:-[a-z]+)?) tools\b/gi)) { const i = ORD.indexOf(m[1].toLowerCase()); if (i >= 0 && i !== N) forkerte.push(m[0]); }
  for (const m of rat.matchAll(/\b([a-z]+(?:-[a-z]+)?) read tools\b/gi)) { const i = ORD.indexOf(m[1].toLowerCase()); if (i >= 0 && i !== L) forkerte.push(m[0]); }
  for (const m of rat.matchAll(/\b([a-z]+(?:-[a-z]+)?) write tools\b/gi)) { const i = ORD.indexOf(m[1].toLowerCase()); if (i >= 0 && i !== N - L) forkerte.push(m[0]); }
  K(`værktøjstallene stemmer med koden (${N} tools, ${L} read tools, ${N - L} write tools)`, forkerte.length === 0, lister(forkerte.slice(0, 3)));
  K(`siden siger «${N} tools», «${L} read tools» og en tabel over CMCP_MODE`, new RegExp(`\\b${N} tools\\b`).test(rat) && new RegExp(`\\b${L} read tools\\b`).test(rat) && /<table[\s\S]*CMCP_MODE[\s\S]*<\/table>/.test(html));

  // --- 8. forbudt ---
  const relTid = /\b(recently|currently|lately|nowadays|these days|at the moment|last (week|month|year)|(days?|weeks?|months?|years?) ago|not released yet|not yet released|coming soon|now called)\b/i;
  const rt = rat.replace(/@latest/g, '').match(relTid);
  K('ingen relative tider eller «not released yet»', !rt, rt ? `«${rt[0]}»` : '');
  // 23/12-2026 (CMCP): menuens link til /remote/ staar paa alle sider fra 0.5.0; kun netop det link er undtaget.
  const udenMenulink = html.split('<a href="/remote/">Computer MCP Remote</a>').join('');
  // 25/12-2026 (CMCP): the version in the structured data is the published one, the same as on the front page; only that field is exempt.
  const udgivet = (readFileSync(join(ROOT, 'docs', 'index.html'), 'utf8').match(/"softwareVersion": "([^"]+)"/) || [])[1];
  const sideVersioner = [...html.matchAll(/"softwareVersion": "([^"]+)"/g)].map((m) => m[1]);
  K('versionen i de strukturerede data er den samme som på forsiden', !!udgivet && sideVersioner.every((v) => v === udgivet), `${sideVersioner} mod ${udgivet}`);
  const ikkeUdgivet = udenMenulink.split(`"softwareVersion": "${udgivet}"`).join('').match(/\b(Remote|Terminal)\b|0\.5\.0|computer_terminal/);
  K('intet om Remote/Terminal/0.5.0 (ikke udgivet)', !ikkeUdgivet, ikkeUdgivet ? `«${ikkeUdgivet[0]}»` : '');
  const tracker = html.match(/googletagmanager|google-analytics|\bgtag\(|\bfbq\(|hotjar|plausible|clarity\.ms|matomo|mixpanel|document\.cookie/i);
  K('ingen trackere og ingen cookies', !tracker, tracker ? `«${tracker[0]}»` : '');
  const jura = rat.match(/\b(GDPR|cookie|cookies|disclaimer|liable|liability|legal advice)\b/i);
  K('ingen ny jura-tekst (GDPR, cookie, disclaimer, ansvar, juridisk rådgivning)', !jura, jura ? `«${jura[0]}»` : '');
  const medie = html.match(/<iframe|youtube|youtu\.be|vimeo|\bautoplay\b/i);
  K('ingen iframe, YouTube, Vimeo eller autoplay', !medie, medie ? `«${medie[0]}»` : '');
  K('ingen target="_blank" (interne links åbner i samme fane)', !/target\s*=\s*["']?_blank/i.test(html));

  // --- 9. ingen film (den er C2's; C2 laegger filerne og filmblokken bagefter, efter D42b's moenster) ---
  const udenLd = udenKommentar(html).replace(/<script\b[^>]*type\s*=\s*"application\/ld\+json"[^>]*>[\s\S]*?<\/script>/gi, ' ');
  const filmTags = ['video', 'audio', 'source', 'track'].filter((n) => new RegExp(`<${n}\\b`, 'i').test(udenLd));
  const poster = /<[a-z][^>]*\sposter(?=[\s=>/])/i.test(udenLd);
  K('ingen film på siden: ingen <video>, <audio>, <source> eller <track> og intet poster= (filmen er C2\'s)', filmTags.length === 0 && !poster,
    filmTags.length || poster ? lister(filmTags.map((n) => `<${n}>`).concat(poster ? ['poster='] : [])) : '');
  const filmLink = [...udenKommentar(html).matchAll(/\b(?:href|src|srcset|data-src|poster|content|contentUrl|embedUrl|thumbnailUrl)\s*=\s*"([^"]*)"|"(?:contentUrl|embedUrl|thumbnailUrl)"\s*:\s*"([^"]*)"/gi)]
    .map((m) => afkod(m[1] ?? m[2] ?? '').trim()).filter((u) => /(^|\/|https?:\/\/[^/]+\/)film\//i.test(u) || /\.(mp4|webm|m4v|mov|vtt)([?#]|$)/i.test(u));
  K('ingen link eller src til /film/ eller en MP4-, WebM- eller VTT-fil (filmen er C2\'s)', filmLink.length === 0, lister(filmLink.slice(0, 3)));

  // --- 10. de faelles filer (D41) - henvisningen, ikke filerne ---
  K('<link rel="stylesheet" href="/assets/site.css"> præcis én gang, og ingen anden ekstern CSS', (html.match(/<link\b[^>]*\brel="stylesheet"[^>]*>/gi) || []).length === 1 && html.includes('<link rel="stylesheet" href="/assets/site.css">') && !/@import|url\(\s*["']?https?:/i.test(html));
  // A: D41 laver ingen site.js (privacy.html og security.html lover, at det eneste script er JSON-LD). Derfor: intet script ud over JSON-LD.
  const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)].map((m) => attrs(m[1]));
  const uaerlige = scripts.filter((a) => a.type !== 'application/ld+json' || 'src' in a);
  K('intet <script> ud over type="application/ld+json" (ingen site.js, ingen eksterne eller indlejrede scripts)', scripts.length >= 1 && uaerlige.length === 0, uaerlige.length ? `${uaerlige.length} script(s) som ikke er JSON-LD` : `${scripts.length} JSON-LD`);
  K('site.js nævnes ingen steder på siden', !/site\.js/i.test(html));
  K('ingen hændelses-attributter (onclick, onload ...) og ingen javascript:-adresser', !/<[a-z][^>]*\son[a-z]+\s*=/i.test(udenKommentar(html)) && !/javascript:/i.test(udenKommentar(html)));
  K('hvert <img> har alt, og siden er under 120 KB', [...html.matchAll(/<img\b([^>]*)>/gi)].every((m) => 'alt' in attrs(m[1])) && Buffer.byteLength(html) < 120 * 1024, `${Buffer.byteLength(html)} byte`);
  K('synlig tekst er mindst 4000 tegn (ingen tynd side)', vis.length >= 4000, `${vis.length} tegn`);

  // --- 11. D41's topbjælke og bund ordret (B), og klasserne (C) ---
  // nav.html er kilden: siden bærer NAV- og FOOTER-blokken ordret som ren HTML, så linkene virker uden JavaScript og alle sider er ens.
  // Samme sammenligning som D41 (5b/5c) og D42: stjernetallet (STJERNER) og aria-current må afvige; intet andet.
  const navKilde = readFileSync(join(ROOT, 'docs/assets/nav.html'), 'utf8');
  const cssRaa = readFileSync(join(ROOT, 'docs/assets/site.css'), 'utf8');
  for (const blokNavn of ['NAV', 'FOOTER']) {
    const kilde = blok(navKilde, blokNavn), side = blok(html, blokNavn);
    const ens = kilde != null && side != null && nrm(kilde) === nrm(side);
    K(`${blokNavn}-blokken står mellem <!-- ${blokNavn} --> og <!-- /${blokNavn} --> og er ordret den fra docs/assets/nav.html`, ens,
      ens ? '' : side == null ? `markørerne <!-- ${blokNavn} --> mangler` : kilde == null ? 'nav.html mangler markørerne' : 'blokkene er ikke ens');
  }
  K('<main class="wrap" id="main"> findes præcis én gang (skip-linket #main i topbjælken rammer det)', (html.match(/<main\b[^>]*>/gi) || []).length === 1 && /<main class="wrap" id="main">/.test(html) && html.includes('href="#main"'));
  K('præcis én <header> og én <footer> (topbjælke og bund kommer kun fra de fælles blokke)', (html.match(/<header\b/gi) || []).length === 1 && (html.match(/<footer\b/gi) || []).length === 1);
  const stile = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
  const egenCss = stile.join('\n').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const siteCss = cssRaa.replace(/\/\*[\s\S]*?\*\//g, ' ');
  K('præcis én egen <style>, og den er højst 9500 byte (det gamle indlejrede design er fjernet)', stile.length === 1 && Buffer.byteLength(stile.join('')) <= 9500, `${Buffer.byteLength(stile.join(''))} byte`);
  K('egen <style> definerer ikke tokens (:root), topbjælke (.top, .brand) eller bund (footer)',
    !/:root\s*\{/.test(egenCss) && !/(^|[}\s,])(header\s*)?\.top\b[^{]*\{/.test(egenCss) && !/\.brand\b[^{]*\{/.test(egenCss) && !/(^|[}\s,])footer\b[^{]*\{/.test(egenCss));
  K('egen <style> definerer ikke det, site.css har til trinnene og spørgsmålene (.steps, .faq, details, summary)', !/\.steps\b|\.faq\b|(^|[}\s,])(details|summary)\b[^{]*\{/.test(egenCss));
  const klasseFindes = (c, css) => new RegExp(`(?<!\\d)\\.${c.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')}(?![\\w-])`).test(css);
  const brugt = new Set([...udenKommentar(html).matchAll(/<[a-z][^>]*?\sclass\s*=\s*"([^"]*)"/gi)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean));
  const udenRegel = [...brugt].filter((c) => !klasseFindes(c, siteCss) && !klasseFindes(c, egenCss)).sort();
  K('hver klasse siden bruger har en regel i docs/assets/site.css (D41) eller i sidens egen <style>', udenRegel.length === 0, lister(udenRegel.slice(0, 6)));
  const kunEgne = [...brugt].filter((c) => !klasseFindes(c, siteCss) && klasseFindes(c, egenCss) && !EGNE_KLASSER.has(c)).sort();
  K('egen <style> definerer kun det, site.css ikke har (.subhero, .sh-text, .viz, .term, .crumb, .lede, .meta, .scroll, .rel, .box ...)', kunEgne.length === 0, lister(kunEgne.slice(0, 6)));

  // --- 12. links ---
  const udenKode = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|pre)\b[\s\S]*?<\/\1>/gi, ' ');
  const doede2 = [], http = [], anker = [], relative = [];
  for (const m of udenKode.matchAll(/\b(?:href|src|poster)\s*=\s*"([^"]*)"/gi)) {
    const u = afkod(m[1]);
    if (/^(mailto|tel|data|javascript):/i.test(u)) continue;
    if (u.startsWith('#')) { if (u.length > 1 && !html.includes(`id="${u.slice(1)}"`)) anker.push(u); continue; }
    if (/^http:\/\//i.test(u) || u.startsWith('//')) { http.push(u); continue; }
    if (/^https:\/\//i.test(u)) {
      if (u === SITE || u.startsWith(`${SITE}/`)) { const r = intern(u.slice(SITE.length) || '/'); if (!r.ok) doede2.push(u); }
      continue;
    }
    if (!u.startsWith('/')) { relative.push(u); continue; }
    if (!intern(u).ok) doede2.push(u);
  }
  K('alle interne links og billeder peger på filer, der findes', doede2.length === 0, lister([...new Set(doede2)].slice(0, 4)));
  K('ingen http://-adresser og ingen relative adresser (alle interne adresser begynder med /)', http.length === 0 && relative.length === 0, lister(http.concat(relative).slice(0, 3)));
  K('alle #anker-links peger på et id på siden', anker.length === 0, lister(anker.slice(0, 3)));
  const maal = [...new Set([...installDirs, ...SIDER.map((x) => x.dir)])].filter((d) => d !== dir);
  const savnede = maal.filter((d) => !html.includes(`href="/docs/${d}/"`) && !html.includes(`href="${SITE}/docs/${d}/"`));
  K('siden linker til alle de andre install-sider (de seks eksisterende og de tre nye)', savnede.length === 0, savnede.length ? lister(savnede) : `${maal.length} sider`);
}

// Blokken mellem <!-- NAVN --> og <!-- /NAVN --> (samme markører som D41's nav.html og forsiden).
function blok(h, navn) { const m = h.match(new RegExp(`<!-- ${navn} -->([\\s\\S]*?)<!-- /${navn} -->`)); return m ? m[1] : null; }
// Som D41 (5b/5c) og D42c: stjernetallet og aria-current er det eneste, der må afvige; mellemrum er ligegyldige.
function nrm(b) {
  return b.replace(/<!-- STJERNER -->[\s\S]*?<!-- \/STJERNER -->/g, '<!-- STJERNER --><!-- /STJERNER -->')
    .replace(/(aria-label="Star Computer MCP on GitHub)[^"]*"/g, '$1"')
    .replace(/\saria-current\s*=\s*("[^"]*"|'[^']*')/gi, '').replace(/\saria-current(?=[\s>])/gi, '')
    .replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
}
function has3(vis) {
  const t = stram(vis);
  return ['Accessibility', 'ScreenRecording', 'SystemSettings'].every((x) => t.includes(x));
}
function norm(u) { return u.startsWith(`${SITE}/`) || u === SITE ? (u.slice(SITE.length) || '/') : u; }
// Findes den interne adresse? Ingen undtagelser: siderne peger ikke paa /film/ (C2's), og /assets/ (D41) skal findes.
function intern(p) {
  const ren = decodeURI(p.split('#')[0].split('?')[0]);
  const sti = join(DOCS, ren);
  if (!sti.startsWith(DOCS)) return { ok: false };
  if (existsSync(sti)) return { ok: statSync(sti).isFile() || existsSync(join(sti, 'index.html')) };
  return { ok: false };
}

try {
  hoved_alt();
} catch (e) {
  console.error(`OPSÆTNING: proeven selv gik ned (ikke en rød side): ${e && e.stack ? e.stack.split('\n').slice(0, 6).join('\n') : e}`);
  process.exit(2);
}
if (fails.length) {
  console.log(`\nRØD: ${fails.length} af kravene er ikke opfyldt (første: ${fails[0]})`);
  process.exit(1);
}
console.log('\nGRØN: fire install-sider (OpenCode, Gemini CLI, Windsurf, Cline) holder alle krav');
process.exit(0);
