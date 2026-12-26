#!/usr/bin/env node
// test/bidrag-flader.mjs - D31 (planens del B1): opfordr til issues, oensker og bidrag.
//
// Maaler KUN det, B1 selv leverer paa de fem flader (+ npm-README'en, som er afledt af README):
//   .github/ISSUE_TEMPLATE/idea.yml    - den ENE feature-request-skabelon (udvidet, ingen ny ved siden af)
//   .github/ISSUE_TEMPLATE/bug.yml     - bevarer sine felter, faar ét nyt, peger paa ønskeformularen
//   .github/ISSUE_TEMPLATE/config.yml  - peger på sikkerhedsvejen og ønskelisten; IKKE på Discussions, som er slået fra på repoet (404 målt 24/12)
//   CONTRIBUTING.md, README.md         - hver en kort sektion «Help us»: fejl, ønsker, en stjerne
//   mcp-server/README.md               - npm-README'en = README med claims-45's to omskrivninger
//
// Skrivebeskyttet: ingen vindue, intet net, ingen node_modules, ingen temp-filer.
// Exit 0 = grøn · 1 = RØD (mindst én kontrol fejlede) · 2 = opsætningsproblem (træet eller selve instrumentet).
//
// Instrumentet proever sig selv foerst: en lille YAML-linter, en linkfinder og en forbudt-tekst-finder
// koeres mod plantede daarlige proever. Rapporterer de ikke fejl, er instrumentet brudt (exit 2) -
// ellers kunne en kontrol staa groen, fordi den ikke kunne se noget.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'https://github.com/agent360dev/computerMCP';

// ---------------------------------------------------------------------------------------------
// Mini-YAML (kun den delstoerrelse, GitHubs issue-formularer her bruger). Alt andet kaster en fejl
// med linjenummer - saa en formular, instrumentet ikke kan laese, bliver RØD, ikke stiltiende groen.
// ---------------------------------------------------------------------------------------------
function parseScalar(raw, no) {
  const v = raw.trim();
  if (v === '') return null;
  if (v[0] === '"') {
    const m = v.match(/^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/);
    if (!m) throw new Error(`linje ${no}: ugyldig dobbeltciteret tekst`);
    try { return JSON.parse('"' + m[1] + '"'); } catch { throw new Error(`linje ${no}: ugyldig escape i citeret tekst`); }
  }
  if (v[0] === "'") {
    const m = v.match(/^'((?:[^']|'')*)'\s*(?:#.*)?$/);
    if (!m) throw new Error(`linje ${no}: ugyldig enkeltciteret tekst`);
    return m[1].replace(/''/g, "'");
  }
  if (v[0] === '[') {
    if (!/\]\s*$/.test(v)) throw new Error(`linje ${no}: flow-liste uden slut paa samme linje`);
    const inner = v.replace(/^\[/, '').replace(/\]\s*$/, '');
    const out = []; let cur = ''; let q = null;
    for (const ch of inner) {
      if (q) { cur += ch; if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
      if (ch === ',') { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    if (q) throw new Error(`linje ${no}: citat uden slut i flow-liste`);
    if (cur.trim() !== '') out.push(cur);
    return out.map(x => parseScalar(x, no));
  }
  if (/^[|>]/.test(v)) throw new Error(`linje ${no}: blok-tekst kan ikke staa her`);
  if (/^[*&!@`%{]/.test(v)) throw new Error(`linje ${no}: tekst starter med et YAML-tegn og skal citeres`);
  if (/: /.test(v) || /:$/.test(v)) throw new Error(`linje ${no}: ucitert tekst med kolon - citer den`);
  if (/ #/.test(v)) throw new Error(`linje ${no}: ucitert tekst med « #» - bliver til en kommentar, citer den`);
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  return v;
}

function parseYaml(text) {
  const tabLinje = text.split('\n').findIndex(l => /^ *\t/.test(l));
  if (tabLinje >= 0) throw new Error(`linje ${tabLinje + 1}: tabulator i indrykningen`);
  const raw = text.replace(/\r\n/g, '\n').split('\n');
  const L = raw.map((t, i) => ({ no: i + 1, indent: t.match(/^ */)[0].length, text: t.trim(), raw: t }));
  let i = 0;
  const skip = () => { while (i < L.length && (L[i].text === '' || L[i].text[0] === '#')) i++; };

  function blockScalar(parentIndent, style) {
    const lines = [];
    while (i < L.length && (L[i].text === '' || L[i].indent > parentIndent)) { lines.push(L[i]); i++; }
    while (lines.length && lines[lines.length - 1].text === '') lines.pop();
    const ind = Math.min(...lines.filter(l => l.text !== '').map(l => l.indent));
    const body = lines.map(l => (l.text === '' ? '' : l.raw.slice(ind)));
    return style === '|' ? body.join('\n') : body.join(' ').replace(/ {2,}/g, ' ');
  }

  function parseBlock(indent) {
    skip();
    if (i >= L.length || L[i].indent < indent) return null;
    return L[i].text === '-' || L[i].text.startsWith('- ') ? parseSeq(L[i].indent) : parseMap(L[i].indent);
  }

  function parseSeq(indent) {
    const out = [];
    for (;;) {
      skip();
      if (i >= L.length || L[i].indent !== indent || !(L[i].text === '-' || L[i].text.startsWith('- '))) break;
      const rest = L[i].text === '-' ? '' : L[i].text.slice(2).trim();
      if (rest === '') { i++; out.push(parseBlock(indent + 1)); continue; }
      if (/^[A-Za-z0-9_-]+:(\s|$)/.test(rest)) {
        // "- key: value" -> behandles som en map, der starter to tegn inde
        L[i] = { no: L[i].no, indent: indent + 2, text: rest, raw: ' '.repeat(indent + 2) + rest };
        out.push(parseMap(indent + 2));
        continue;
      }
      out.push(parseScalar(rest, L[i].no)); i++;
    }
    return out;
  }

  function parseMap(indent) {
    const out = {};
    for (;;) {
      skip();
      if (i >= L.length || L[i].indent !== indent) break;
      const line = L[i];
      if (line.text === '-' || line.text.startsWith('- ')) break;
      const m = line.text.match(/^([A-Za-z0-9_-]+):(?:\s+(.*))?$/);
      if (!m) throw new Error(`linje ${line.no}: forventede «noegle: vaerdi»`);
      const key = m[1]; const rest = (m[2] ?? '').trim();
      if (Object.prototype.hasOwnProperty.call(out, key)) throw new Error(`linje ${line.no}: noeglen «${key}» er der to gange`);
      i++;
      if (rest === '' || rest[0] === '#') {
        skip();
        if (i < L.length && (L[i].indent > indent || (L[i].indent === indent && L[i].text.startsWith('- ')))) out[key] = parseBlock(L[i].indent);
        else out[key] = null;
      } else if (/^[|>][+-]?\s*(#.*)?$/.test(rest)) {
        const t = blockScalar(indent, rest[0]);
        out[key] = rest.includes('-') ? t : t + '\n';
      } else out[key] = parseScalar(rest, line.no);
    }
    return out;
  }

  skip();
  if (i >= L.length) throw new Error('tom fil');
  const doc = parseBlock(L[i].indent);
  skip();
  if (i < L.length) throw new Error(`linje ${L[i].no}: uventet indhold efter dokumentet`);
  return doc;
}

const ID_RE = /^[A-Za-z0-9_-]+$/;
const TYPER = new Set(['markdown', 'textarea', 'input', 'dropdown', 'checkboxes']);
const isStr = v => typeof v === 'string' && v.trim() !== '';

// GitHubs regler for en issue-formular, saa langt de kan laeses af filen.
function lintForm(doc) {
  const p = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['roden er ikke et map'];
  if (!isStr(doc.name)) p.push('name mangler');
  if (!isStr(doc.description)) p.push('description mangler');
  if (doc.labels != null && !(Array.isArray(doc.labels) && doc.labels.every(isStr))) p.push('labels er ikke en liste af tekster');
  if (!Array.isArray(doc.body) || doc.body.length === 0) return [...p, 'body er tom'];
  const ids = new Set(); let ikkeMarkdown = 0;
  doc.body.forEach((it, n) => {
    const hvor = `body[${n}]`;
    if (!it || typeof it !== 'object') { p.push(`${hvor} er ikke et map`); return; }
    if (!TYPER.has(it.type)) { p.push(`${hvor}: ukendt type «${it.type}»`); return; }
    const a = it.attributes;
    if (!a || typeof a !== 'object') { p.push(`${hvor}: attributes mangler`); return; }
    if (it.type === 'markdown') {
      if (!isStr(a.value)) p.push(`${hvor}: markdown uden value`);
      return;
    }
    ikkeMarkdown++;
    if (!isStr(a.label)) p.push(`${hvor} (${it.id ?? '?'}): label mangler`);
    if (it.id != null) {
      if (!ID_RE.test(String(it.id))) p.push(`${hvor}: id «${it.id}» maa kun have bogstaver, tal, - og _`);
      if (ids.has(it.id)) p.push(`${hvor}: id «${it.id}» er brugt to gange`);
      ids.add(it.id);
    }
    if (it.validations != null && typeof it.validations.required !== 'boolean') p.push(`${hvor}: validations.required skal vaere true/false`);
    if (it.type === 'dropdown') {
      const o = a.options;
      if (!Array.isArray(o) || o.length < 2 || !o.every(isStr)) p.push(`${hvor} (${it.id}): dropdown skal have mindst to tekst-valg`);
      else {
        if (new Set(o).size !== o.length) p.push(`${hvor} (${it.id}): dropdown har to ens valg`);
        if (a.default != null && !(Number.isInteger(a.default) && a.default >= 0 && a.default < o.length)) p.push(`${hvor} (${it.id}): default peger uden for valgene`);
      }
    }
    if (it.type === 'checkboxes' && !(Array.isArray(a.options) && a.options.length && a.options.every(o => o && isStr(o.label)))) p.push(`${hvor}: checkboxes uden valg med label`);
  });
  if (ikkeMarkdown === 0) p.push('formularen har intet felt at udfylde (kun markdown)');
  return p;
}

// ---------------------------------------------------------------------------------------------
// Markdown-hjaelpere
// ---------------------------------------------------------------------------------------------
function udenKodeblokke(md) {
  const ud = []; let inde = false;
  for (const l of md.split('\n')) {
    if (/^\s*(```|~~~)/.test(l)) { inde = !inde; ud.push(''); continue; }
    ud.push(inde ? '' : l);
  }
  return ud;
}
const overskrifter = md => udenKodeblokke(md).map(l => l.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)).filter(Boolean).map(m => ({ niveau: m[1].length, tekst: m[2] }));
function slug(tekst) {
  return tekst.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_~]/g, c => (c === '_' ? '_' : ''))
    .toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
}
// Afsnittet under en overskrift (til næste overskrift af samme eller højere niveau).
function afsnit(md, niveau, tekst) {
  const rader = udenKodeblokke(md); const orig = md.split('\n');
  const start = rader.findIndex(l => new RegExp(`^#{${niveau}}\\s+${tekst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`).test(l));
  if (start < 0) return null;
  let slut = rader.length;
  for (let j = start + 1; j < rader.length; j++) { const m = rader[j].match(/^(#{1,6})\s/); if (m && m[1].length <= niveau) { slut = j; break; } }
  return orig.slice(start + 1, slut).join('\n');
}
const ord = t => t.replace(/\]\([^)]*\)/g, ']').replace(/[`*#>\-\[\]|]/g, ' ').split(/\s+/).filter(Boolean).length;
const antalH2 = (md, tekst) => overskrifter(md).filter(h => h.niveau === 2 && h.tekst === tekst).length;
const linkMaal = md => [...udenKodeblokke(md).join('\n').matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map(m => m[1]);

// Relative links og lokale ankre, der ikke peger paa noget. Returnerer en liste af fund.
function braekkedeLinks(md, baseDir, filnavnForAnker) {
  const fund = []; const ankre = new Set(overskrifter(md).map(h => slug(h.tekst)));
  for (const mal of linkMaal(md)) {
    if (/^(https?:|mailto:|tel:)/i.test(mal)) continue;
    if (mal.startsWith('#')) { if (!ankre.has(mal.slice(1).toLowerCase())) fund.push(`${filnavnForAnker}: anker ${mal} findes ikke som overskrift`); continue; }
    const sti = decodeURIComponent(mal.replace(/[?#].*$/, ''));
    if (sti === '') continue;
    if (!existsSync(resolve(baseDir, sti))) fund.push(`${filnavnForAnker}: ${mal} findes ikke`);
  }
  return fund;
}

const FORBUDT = [
  [/\b(?:\d+|a|an|one|two|three|few|several)\s+(?:minutes?|hours?|days?|weeks?|months?|years?)\s+ago\b/i, 'relativ tid («… ago»)'],
  [/\blast\s+(?:week|month|year|night)\b/i, 'relativ tid («last …»)'],
  [/\brecently\b/i, 'relativ tid («recently»)'],
  [/\bnot\s+(?:been\s+)?(?:released|published|available)\s+yet\b/i, '«ikke udgivet endnu»-tekst'],
  [/\bcoming\s+soon\b/i, '«coming soon»'],
  [/\b50\s+(?:requests?|calls?|tool calls?)\b/i, 'stjerne-kortet efter 50 kald er ikke udgivet'],
  [/\bstar\s+card\b/i, 'stjerne-kort er ikke udgivet'],
  [/\bwelcome\s+(?:sheet|film|video|screen)\b/i, 'velkomstfilm er ikke udgivet'],
  [/\bAll\s+calls\b/, 'panelet «All calls» er ikke udgivet'],
  [/\bReport\s+it\b/, 'panelknappen «Report it» er ikke udgivet'],
  [/\bMeld\s+det\b/i, 'panelknappen «Meld det» er ikke udgivet'],
];
const forbudtIn = tekst => FORBUDT.filter(([re]) => re.test(tekst)).map(([, hvad]) => hvad);

// ---------------------------------------------------------------------------------------------
// Instrumentet proever sig selv (plantede daarlige proever). Brudt instrument = exit 2.
// ---------------------------------------------------------------------------------------------
function selvProeve() {
  const fejl = [];
  const godt = 'name: "T"\ndescription: "d"\nbody:\n  - type: markdown\n    attributes:\n      value: |\n        hej\n  - type: input\n    id: a\n    attributes:\n      label: A\n  - type: dropdown\n    id: b\n    attributes:\n      label: B\n      options:\n        - "x"\n        - "y"\n';
  const lint = t => { try { return lintForm(parseYaml(t)); } catch (e) { return ['parse: ' + e.message]; } };
  if (lint(godt).length) fejl.push('linter: en god formular blev afvist: ' + lint(godt).join('; '));
  const daarlige = {
    'dublet-id': godt.replace('id: b', 'id: a'),
    'input uden label': godt.replace('      label: A\n', '      placeholder: z\n'),
    'dropdown-dublet': godt.replace('- "y"', '- "x"'),
    'dropdown med ét valg': godt.replace('        - "y"\n', ''),
    'tabulator': godt.replace('  - type: input', '\t- type: input'),
    'ucitert kolon': godt.replace('name: "T"', 'name: Feature: request'),
    'ukendt type': godt.replace('type: input', 'type: checkbox'),
    'ugyldigt id': godt.replace('id: a', 'id: "a b"'),
  };
  for (const [navn, t] of Object.entries(daarlige)) if (lint(t).length === 0) fejl.push(`linter: «${navn}» blev ikke set`);
  const cfg = parseYaml('blank_issues_enabled: true\ncontact_links:\n  - name: N\n    url: https://x.test/a\n    about: "A"\n');
  if (cfg.blank_issues_enabled !== true || cfg.contact_links?.[0]?.url !== 'https://x.test/a') fejl.push('parser: config-formen blev laest forkert');

  const md = '# T\n\n## Help us\n\n[a](#help-us) [b](#findes-ikke) [c](./ikke-en-fil.md)\n\n```\n## ikke en overskrift\n```\n\n## Next\n';
  if (afsnit(md, 2, 'Help us') === null) fejl.push('afsnit: «Help us» blev ikke fundet');
  if (braekkedeLinks(md, ROOT, 'x').length !== 2) fejl.push('linkfinder: forventede præcis to brudte links i den plantede prøve');
  if (antalH2(md, 'ikke en overskrift') !== 0) fejl.push('overskrifter: kodeblok blev talt som overskrift');
  if (slug('What it does `not` do') !== 'what-it-does-not-do') fejl.push('slug: forkert anker');
  for (const t of ['made 3 days ago', 'recently added', 'not released yet', 'coming soon', 'after 50 calls', 'the star card', 'the All calls tab', 'press Report it', 'Meld det']) {
    if (forbudtIn(t).length === 0) fejl.push(`forbudt-tekst: «${t}» blev ikke set`);
  }
  if (forbudtIn('Report a bug. Ask for a feature. Give it a star.').length) fejl.push('forbudt-tekst: ren tekst blev afvist');
  return fejl;
}

// ---------------------------------------------------------------------------------------------
// Opsætning
// ---------------------------------------------------------------------------------------------
const laes = rel => { try { return readFileSync(join(ROOT, rel), 'utf8'); } catch { return null; } };
for (const rel of ['README.md', 'mcp-server/package.json']) {
  if (laes(rel) === null) { console.error(`OPSÆTNING: ${rel} findes ikke under ${ROOT} - er prøven kopieret til test/ i repoet?`); process.exit(2); }
}
let pkg;
try { pkg = JSON.parse(laes('mcp-server/package.json')); } catch (e) { console.error('OPSÆTNING: mcp-server/package.json er ikke JSON: ' + e.message); process.exit(2); }
const repoUrl = String(pkg?.repository?.url ?? pkg?.repository ?? '').replace(/^git\+/, '').replace(/\.git$/, '');
if (!/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(repoUrl)) { console.error(`OPSÆTNING: kan ikke udlede repo-adressen af package.json (fik «${repoUrl}»)`); process.exit(2); }
const selv = selvProeve();
if (selv.length) { console.error('OPSÆTNING: instrumentet er brudt (selvprøven fejlede):\n  ' + selv.join('\n  ')); process.exit(2); }

// ---------------------------------------------------------------------------------------------
// Kontroller
// ---------------------------------------------------------------------------------------------
const TEMPLATE_DIR = '.github/ISSUE_TEMPLATE';
const resultater = [];
function check(id, navn, fn) {
  let fund;
  try { fund = fn(); } catch (e) { fund = [`kontrollen faldt: ${e.message}`]; }
  const fejl = (Array.isArray(fund) ? fund : fund ? [fund] : []).filter(Boolean);
  resultater.push({ id, navn, fejl });
  if (fejl.length === 0) console.log(`OK   ${id} ${navn}`);
  else console.log(`RØD: ${id} ${navn} - ${fejl.join(' | ')}`);
}

const form = rel => {
  const t = laes(rel);
  if (t === null) return { fejl: [`${rel} findes ikke`] };
  try { const doc = parseYaml(t); return { doc, tekst: t, fejl: lintForm(doc).map(f => `${rel}: ${f}`) }; }
  catch (e) { return { tekst: t, fejl: [`${rel}: kan ikke laeses som YAML (${e.message})`] }; }
};
const felt = (doc, id) => (doc?.body ?? []).find(x => x && x.id === id);
const markdownTekst = doc => (doc?.body ?? []).filter(x => x?.type === 'markdown').map(x => x.attributes?.value ?? '').join('\n');
const skabeloner = existsSync(join(ROOT, TEMPLATE_DIR)) ? readdirSync(join(ROOT, TEMPLATE_DIR)).sort() : [];

// --- A. skabelonerne ---
check('A1', 'der er kun én feature-request-skabelon, og den hedder idea.yml', () => {
  const p = [];
  if (!skabeloner.includes('idea.yml')) p.push('idea.yml mangler');
  for (const f of skabeloner) {
    if (f === 'idea.yml' || f === 'config.yml') continue;
    if (/feature|request|wish/i.test(f)) p.push(`${f} er en anden ønskeskabelon ved siden af idea.yml`);
    const t = laes(`${TEMPLATE_DIR}/${f}`) ?? '';
    if (/^labels:.*\benhancement\b/m.test(t)) p.push(`${f} har labelen enhancement, som idea.yml ejer`);
    if (/^name:\s*["']?feature request/im.test(t)) p.push(`${f} hedder «Feature request», som idea.yml ejer`);
  }
  return p;
});

const idea = form(`${TEMPLATE_DIR}/idea.yml`);
const bug = form(`${TEMPLATE_DIR}/bug.yml`);
const alleForms = skabeloner.filter(f => /\.ya?ml$/.test(f) && f !== 'config.yml');

check('A2', 'alle issue-formularer er gyldige (mini-linter efter GitHubs regler)', () => {
  const p = [];
  for (const f of alleForms) { const r = form(`${TEMPLATE_DIR}/${f}`); p.push(...r.fejl); }
  return p;
});

check('A3', 'idea.yml er ønskeformularen: «Feature request», label enhancement, de gamle felter bevaret', () => {
  if (!idea.doc) return idea.fejl;
  const d = idea.doc; const p = [];
  if (!/^feature request/i.test(String(d.name ?? ''))) p.push(`name skal begynde med «Feature request» (er «${d.name}»)`);
  if (!/^Feature request: /.test(String(d.title ?? ''))) p.push(`title skal begynde med «Feature request: » (er «${d.title}»)`);
  if (!(d.labels ?? []).includes('enhancement')) p.push('labels skal indeholde enhancement');
  for (const id of ['problem', 'idea', 'measured', 'gates', 'build']) if (!felt(d, id)) p.push(`feltet ${id} er væk (det bruges af links og af de eksisterende ønsker)`);
  const t = { problem: 'textarea', idea: 'textarea', measured: 'textarea', gates: 'dropdown', build: 'dropdown' };
  for (const [id, type] of Object.entries(t)) if (felt(d, id) && felt(d, id).type !== type) p.push(`${id} skal blive ved med at være ${type}`);
  for (const id of ['problem', 'idea', 'gates']) if (felt(d, id) && felt(d, id).validations?.required !== true) p.push(`${id} skal stadig være påkrævet`);
  return p;
});

check('A4', 'idea.yml spørger efter MCP-klient og version (valgfrie), peger på søgning og ikke på Discussions (slået fra på repoet)', () => {
  if (!idea.doc) return idea.fejl;
  const d = idea.doc; const p = [];
  const klient = felt(d, 'client');
  if (!klient) p.push('feltet client mangler'); else {
    if (klient.type !== 'dropdown') p.push('client skal være en dropdown');
    if ((klient.attributes?.options ?? []).length < 3) p.push('client skal have mindst tre klienter at vælge imellem');
    if (!(klient.attributes?.options ?? []).some(o => /another|other/i.test(o))) p.push('client skal have et «Another client»-valg');
    if (klient.validations?.required === true) p.push('client må ikke være påkrævet');
  }
  const v = felt(d, 'versions');
  if (!v) p.push('feltet versions mangler'); else {
    if (v.type !== 'input') p.push('versions skal være et input');
    if (v.validations?.required === true) p.push('versions må ikke være påkrævet i ønskeformularen');
  }
  const md = markdownTekst(d);
  if (/discussions/i.test(md)) p.push('teksten må ikke pege på Discussions: det er slået fra på repoet, så linket er dødt');
  if (!md.includes(`${REPO}/issues`)) p.push(`teksten skal bede om at søge i ${REPO}/issues først`);
  return p;
});

check('A5', 'bug.yml: gamle felter bevaret, nyt valgfrit felt «flagged», peger på ønskeformularen', () => {
  if (!bug.doc) return bug.fejl;
  const d = bug.doc; const p = [];
  if (!(d.labels ?? []).includes('bug')) p.push('labels skal indeholde bug');
  const t = { what: 'textarea', audit: 'textarea', learning: 'textarea', versions: 'input' };
  for (const [id, type] of Object.entries(t)) { const f = felt(d, id); if (!f) p.push(`feltet ${id} er væk`); else if (f.type !== type) p.push(`${id} skal være ${type}`); }
  for (const id of ['what', 'versions']) if (felt(d, id) && felt(d, id).validations?.required !== true) p.push(`${id} skal stadig være påkrævet`);
  const fl = felt(d, 'flagged');
  if (!fl) p.push('feltet flagged mangler'); else {
    if (fl.type !== 'input') p.push('flagged skal være et input');
    if (fl.validations?.required === true) p.push('flagged må ikke være påkrævet');
  }
  if (!markdownTekst(d).includes(`${REPO}/issues/new?template=idea.yml`)) p.push(`teksten skal linke til ${REPO}/issues/new?template=idea.yml`);
  if (!/never\s+stores\s+what\s+was\s+on\s+screen/.test(markdownTekst(d))) p.push('privatlivslinjen om hvad auditloggen indeholder skal blive stående');
  return p;
});

check('A6', 'config.yml: tomme issues tilladt, sikkerhedsvejen + ønskelisten, og ikke Discussions (slået fra på repoet)', () => {
  const t = laes(`${TEMPLATE_DIR}/config.yml`);
  if (t === null) return ['config.yml findes ikke'];
  let d; try { d = parseYaml(t); } catch (e) { return [`config.yml kan ikke laeses (${e.message})`]; }
  const p = [];
  if (d.blank_issues_enabled !== true) p.push('blank_issues_enabled skal blive true');
  const links = Array.isArray(d.contact_links) ? d.contact_links : [];
  for (const [n, l] of links.entries()) {
    if (!l || !isStr(l.name) || !isStr(l.about)) p.push(`contact_links[${n}] mangler name eller about`);
    if (!l || !/^https:\/\/[^\s]+$/.test(String(l.url ?? ''))) p.push(`contact_links[${n}].url skal være en https-adresse`);
  }
  const urls = links.map(l => l?.url);
  for (const u of [`${REPO}/security/advisories/new`, `${REPO}/blob/main/WISHLIST.md`]) if (!urls.includes(u)) p.push(`contact_links skal pege på ${u}`);
  if (/discussions/i.test(t)) p.push('config.yml må ikke pege på Discussions: det er slået fra på repoet, så linket er dødt');
  if (new Set(urls).size !== urls.length) p.push('to contact_links har samme adresse');
  return p;
});

// --- B. CONTRIBUTING og README ---
const contributing = laes('CONTRIBUTING.md');
const readme = laes('README.md');
const stjerneJs = laes('mcp-server/stjerne.js');
const stjerneUrl = stjerneJs ? (stjerneJs.match(/STJERNE_LINJE\s*=\s*'[^']*?(https:\/\/github\.com\/[^\s']+)'/) ?? [])[1] : null;

function helpUsFund(md, navn, maxOrd) {
  if (md === null) return [`${navn} findes ikke`];
  const p = [];
  const n = antalH2(md, 'Help us');
  if (n !== 1) return [`${navn} skal have præcis én «## Help us» (har ${n})`];
  const s = afsnit(md, 2, 'Help us');
  const bugLink = `${repoUrl}/issues/new?template=bug.yml`; const ideaLink = `${repoUrl}/issues/new?template=idea.yml`;
  if (!s.includes(`](${bugLink})`)) p.push(`${navn}: «Help us» skal linke til ${bugLink}`);
  if (!s.includes(`](${ideaLink})`)) p.push(`${navn}: «Help us» skal linke til ${ideaLink}`);
  if (!s.includes(`](${repoUrl})`)) p.push(`${navn}: «Help us» skal linke stjernen til ${repoUrl}`);
  if (!/\bstar\b/i.test(s)) p.push(`${navn}: «Help us» skal bede om en stjerne (ordet «star»)`);
  if (!/\bbug\b/i.test(s)) p.push(`${navn}: «Help us» skal nævne fejl (ordet «bug»)`);
  if (!/\bfeature\b/i.test(s)) p.push(`${navn}: «Help us» skal nævne ønsker (ordet «feature»)`);
  if (ord(s) > maxOrd) p.push(`${navn}: «Help us» er ${ord(s)} ord - højst ${maxOrd} (en kort sektion)`);
  if (/^#{3,6}\s/m.test(s)) p.push(`${navn}: «Help us» skal være ét afsnit uden underoverskrifter`);
  return p;
}
check('B1', 'CONTRIBUTING.md har én kort «## Help us» med fejl-, ønske- og stjerne-link', () => helpUsFund(contributing, 'CONTRIBUTING.md', 100));
check('B2', 'README.md har én kort «## Help us» med fejl-, ønske- og stjerne-link', () => helpUsFund(readme, 'README.md', 100));

check('B3', 'stjerne-linket er det samme som package.json og stjerne.js bruger', () => {
  const p = [];
  if (stjerneJs !== null && stjerneUrl == null) p.push('kan ikke læse adressen i STJERNE_LINJE (mcp-server/stjerne.js)');
  if (stjerneUrl && stjerneUrl !== repoUrl) p.push(`stjerne.js peger på ${stjerneUrl}, package.json på ${repoUrl}`);
  return p;
});

check('B4', 'README: «Help us» står før «Who makes this», og den gamle «Contributing»-sektion er afløst', () => {
  if (readme === null) return ['README.md findes ikke'];
  const h = overskrifter(readme).filter(x => x.niveau === 2).map(x => x.tekst);
  const p = [];
  const a = h.indexOf('Help us'); const b = h.indexOf('Who makes this');
  if (a < 0) p.push('«## Help us» mangler');
  if (b < 0) p.push('«## Who makes this» er væk');
  if (a >= 0 && b >= 0 && a > b) p.push('«## Help us» skal stå før «## Who makes this»');
  if (h.includes('Contributing')) p.push('«## Contributing» findes stadig ved siden af «Help us» - saml dem i én sektion');
  if (!readme.includes('](CONTRIBUTING.md)')) p.push('README skal stadig linke til CONTRIBUTING.md');
  if (!readme.includes(`${repoUrl}/labels/good%20first%20issue`)) p.push('linket til «good first issue» skal blive stående i README');
  return p;
});

check('B5', 'intet eksisterende afsnit er røget (README og CONTRIBUTING)', () => {
  const p = [];
  if (contributing === null || readme === null) return ['en af filerne findes ikke'];
  const hc = overskrifter(contributing).filter(x => x.niveau === 2).map(x => x.tekst);
  for (const t of ['Why this one actually needs you', 'Start here', 'Two things to know before you change code', 'Running things', 'What CI can and cannot tell you']) if (!hc.includes(t)) p.push(`CONTRIBUTING mangler «## ${t}»`);
  const hr = overskrifter(readme).filter(x => x.niveau === 2).map(x => x.tekst);
  for (const t of ['Install', 'The three gates', 'Permissions', 'What it does not do', 'Building from source', 'Testing', 'Help build it', 'Sister project', 'Who makes this', 'Privacy', 'Licence']) if (!hr.includes(t)) p.push(`README mangler «## ${t}»`);
  if (hr.length < 15) p.push(`README har ${hr.length} H2-afsnit, skal have mindst 15 (der var 18)`);
  if (!contributing.includes('add an app to the redaction list')) p.push('CONTRIBUTING: «Start here»-listen er skåret ned');
  return p;
});

check('B6', 'alle links i CONTRIBUTING og README peger på noget, der findes (filer og ankre)', () => {
  if (contributing === null || readme === null) return ['en af filerne findes ikke'];
  return [...braekkedeLinks(contributing, ROOT, 'CONTRIBUTING.md'), ...braekkedeLinks(readme, ROOT, 'README.md')];
});

check('B7', 'hvert template=…-link på fladerne peger på en formular, der findes', () => {
  const p = [];
  const kilder = { 'README.md': readme, 'CONTRIBUTING.md': contributing, 'idea.yml': idea.tekst ?? null, 'bug.yml': bug.tekst ?? null, 'config.yml': laes(`${TEMPLATE_DIR}/config.yml`) };
  let antal = 0;
  for (const [navn, t] of Object.entries(kilder)) {
    if (t === null) { p.push(`${navn} findes ikke`); continue; }
    for (const m of t.matchAll(/[?&]template=([A-Za-z0-9._-]+)/g)) { antal++; if (!existsSync(join(ROOT, TEMPLATE_DIR, m[1]))) p.push(`${navn}: template=${m[1]} findes ikke i ${TEMPLATE_DIR}`); }
  }
  if (antal < 4) p.push(`kun ${antal} template=-links på fladerne - der skal være mindst fire (bug+idea i README og CONTRIBUTING)`);
  return p;
});

check('B8', 'npm-README\'en er README.md afledt med claims-45\'s to omskrivninger', () => {
  const npm = laes('mcp-server/README.md');
  if (npm === null || readme === null) return ['mcp-server/README.md eller README.md findes ikke'];
  const vent = readme.replace(/<img src="docs\/[^>]*>\n\n/, '').replace(/\]\((?!https?:|mailto:|#)/g, `](${repoUrl}/blob/main/`);
  if (npm === vent) return [];
  return [npm.length === vent.length ? 'samme længde, andet indhold' : `npm-README er ${npm.length} tegn, afledt README er ${vent.length}`];
});

check('B9', 'ingen relative tider, «ikke udgivet»-tekst eller uudgivne panel-løfter på fladerne', () => {
  const p = [];
  const filer = ['README.md', 'CONTRIBUTING.md', 'mcp-server/README.md', ...alleForms.map(f => `${TEMPLATE_DIR}/${f}`), `${TEMPLATE_DIR}/config.yml`];
  for (const rel of new Set(filer)) { const t = laes(rel); if (t === null) { p.push(`${rel} findes ikke`); continue; } for (const hvad of forbudtIn(t)) p.push(`${rel}: ${hvad}`); }
  return p;
});

// ---------------------------------------------------------------------------------------------
const roede = resultater.filter(r => r.fejl.length);
console.log('');
if (roede.length) {
  console.log(`RØD: ${roede.length} af ${resultater.length} kontroller fejlede (${roede.map(r => r.id).join(', ')})`);
  process.exit(1);
}
console.log(`GRØN: ${resultater.length} kontroller`);
process.exit(0);
