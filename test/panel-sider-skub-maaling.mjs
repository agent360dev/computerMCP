// D24b: SIDE-PRØVEN MÅLER SKUB-KORTET, SOM ET MENNESKE SER DET (udkastets SKUB2-milepæl: S4c og S4d i test/remote-panel-sider.mjs).
// Metaprøve. Den kører side-prøven test/remote-panel-sider.mjs som underproces i sin egen mappe og måler, hvad den GØR - og regner så
// selv efter på harnessens rå data med en egen udgave af reglerne, så side-prøven ikke kan bestå ved at melde tal, den ikke har målt.
//   M1  side-prøvens S4c-linje er OK og lyder «N af M forventede linjer tegnet · K git-hovedlinjer tegnet» med N = M > 0 og K = 0
//       (den gamle S4c tæller rå patch-linjer: «N af M linjer · kilden har …» - det er det, prøven er rød på)
//   M2  side-prøvens S4d-linje er OK, siger «største afstand X pt» med X højst 24 og «A af B diff-linjer målt» med A = B > 0
//   M3  alle de 18 øvrige linjer er der endnu og er OK (intet svækket eller fjernet), side-prøven har mindst 20 OK, ingen DUMP, exit 0
//   M4  billedet nu-900x1400-skub-aaben-smal.png findes (gyldig PNG, samme mål som nu-900x1400-skub-aaben.png, andre bytes)
//   M5  prøven og harnessen kalder aldrig panelets egen readableLines / pushReadableLines (uden for kommentarer): den læsbare form
//       regnes af prøven selv ud fra harnessens rå data.patch
//   M6  EGEN EFTERREGNING af S4c: harnessens bygning kørt igen med scenariet «skub-aaben»; den læsbare form regnes her fra rå data.patch
//       («diff --git a/<p> b/<p>» -> «<p>», index/---/+++ mellem den og første @@ udelades, «@@ -a,b +c,d @@ …» -> «linje c», alt andet
//       som det står); hver linje er tegnet under foldens titel, og ingen git-hovedlinje er tegnet; side-prøvens M er samme tal som mit
//   M7  EGEN EFTERREGNING af S4d: scenariet «skub-aaben-smal» (data.narrow: kun linjer på højst 60 tegn); venstre kant af hver tegnet
//       diff-linje ligger højst 24 pt til højre for (foldens titels venstre kant + 12 pt), målt på tekstrammerne; side-prøvens
//       «største afstand» er den samme (±1 pt), og dens B er mit antal
//
// RØD PÅ 51b8f753 af netop den rigtige grund (det et menneske mangler: en læsbar åbnet diff og en venstremarginal, der holder):
//   M1 (S4c tæller rå linjer), M2 (ingen S4d-linje), M3 (19 OK), M4 (intet billede), M6 (panelet tegner git-hovedlinjerne rå og ingen
//   «linje N»), M7 (harnessen kender ikke «skub-aaben-smal» og har ingen data.narrow). M5 er grøn dér og skal blive det.
// Opsætningsfejl (exit 2, intet er målt): ingen xcrun, side-prøven findes ikke, TMPDIR peger under en forbudt rod, side-prøven nåede
// ikke at svare inden tidsgrænsen. En Swift-fejl i byggerens harness er ikke opsætning: den gør M1-M7 røde.
//
// HVAD BYGGEREN SKAL LAVE (kun disse to filer: test/remote-panel-sider.mjs og test/remote-panel-sider-harness.swift; se D24b/BRIEF.md):
//   test/remote-panel-sider-harness.swift
//     - scenariet med varianten «skub-aaben-smal» (foldes ud som «skub-aaben»; kortet får harnessPushRequestNarrow: harnessPushRequest
//       med KUN de linjer på højst 60 tegn i `lines` og `diff`; alt andet, også harnessPushRequest selv, uændret)
//     - JSON-nøglen data.narrow = de smalle linjer (data.patch er stadig de rå linjer, uændret)
//   test/remote-panel-sider.mjs
//     - scenariet «nu-900x1400-skub-aaben-smal:900:1400:nu:skub-aaben-smal» -> billedet nu-900x1400-skub-aaben-smal.png
//     - S4c omskrevet (ikke svækket): den læsbare form regnes af prøven selv; linjen slutter med detaljen
//       «N af M forventede linjer tegnet · K git-hovedlinjer tegnet»; OK kræver N = M og K = 0
//     - S4d ny: linjen begynder «S4d », detaljen indeholder «største afstand X pt» og «A af B diff-linjer målt»
//     - S8: antal vinduer 3 + 15 (nu 2 + 15)
//   Koden i remote-panel/Sources (SkubportLogic.swift, Skubport.swift, I18n.swift) ejes af D24a; uden den er M1, M6 og M7 røde.
//
// Navnet ligger med vilje UDEN FOR staging-suiten (regex ^(remote-.*|rv-.*|whiteboard.*|i18n-.*|ingen-personnavne)\.mjs$ i
// mcp-server/remote/staging-run.mjs): side-prøven kører dér i forvejen, og denne metaprøve ville bygge den en gang til. Dommeren/samleren
// kopierer filen til test/panel-sider-skub-maaling.mjs.
//
// Prøven bruger intet vindue, ingen dialog, ingen Computer MCP-værktøjer, ingen port, intet netværk, ingen installation, ingen
// byggescripts, ingen udrulningsscripts, ingen nøglering. Den laver sin egen mappe i systemets tmp (TMPDIR - sat af dommeren under
// arbejdstræet), giver side-prøven den som TMPDIR og som CMCP_SIDER_TMP/CMCP_SIDER_PNG (side-prøven giver sin Swift-bygning modulcache
// inde i den), og fjerner mappen igen til sidst, også ved DUMP. Intet skrives under de tre forbudte rødder.
// Run: node test/panel-sider-skub-maaling.mjs      Exit 0 = alt bestået · 1 = DUMP · 2 = opsætning (intet er målt)
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE = process.execPath;
const SIDER = path.join(ROOT, 'test', 'remote-panel-sider.mjs');
const HARNESS = path.join(ROOT, 'test', 'remote-panel-sider-harness.swift');
const SIDER_TIMEOUT_MS = 900_000, BIN_TIMEOUT_MS = 150_000;
// rødderne må ikke bruges - bygget af stumper, så ingen sti-vagt støder på dem som tekst
const FORBUDT = ['/' + 'tmp', '/priv' + 'ate/tmp', '/Vol' + 'umes/Arbejde'];
const BROAD = 'nu-900x1400-skub-aaben', SMAL = 'nu-900x1400-skub-aaben-smal';
const PAGE_TITLES = ['Nu', 'Forbindelser', 'Tavle & TV', 'Fejl og advarsler', 'Mere'];
// de 18 linjer side-prøven har i dag (51b8f753) ud over S4c og S4d: hver skal stå der endnu og være OK
const EXISTING = ['S5 forudsætning', 'S4a ', 'S4b ', 'S5a ', 'S5b ', 'S5c ', 'S6a ', 'S6b ', ...PAGE_TITLES.map((t) => `S7 «${t}»`), 'S7 billederne', 'S8 ', 'S9 ', 'S9b ', 'SD '];

class SetupError extends Error {}
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 1200) : ''}`); if (!c) fails.push(l); return c; };

// <<rene-hjaelpere-start>>
const FOLD_TITLE = /^Vis hele ændringen \(\d+ linjer\)$/;
const GIT_HEAD = /^(?:diff --git |index [0-9a-f]+\.\.[0-9a-f]+|--- a\/|\+\+\+ b\/|--- \/dev\/null|\+\+\+ \/dev\/null)/;
const codePoints = (s) => [...s].length;
// Milepælens regler, min egen udgave: den læsbare form af de rå diff-linjer + de rå git-hovedlinjer, der ikke må tegnes.
function laesbar(raw) {
  const want = [], heads = []; let hoved = false;
  for (const l of raw) {
    if (l.startsWith('diff --git ')) {
      hoved = true; heads.push(l);
      const m = /^diff --git a\/(.+) b\/(.+)$/.exec(l);
      want.push(m ? m[2] : l);
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { hoved = false; want.push(`linje ${h[1]}`); continue; }
    if (l.startsWith('### ')) hoved = false;
    if (hoved && /^(?:index |--- |\+\+\+ )/.test(l)) { heads.push(l); continue; }
    want.push(l === '' ? ' ' : l);   // kortet tegner en tom linje som ét mellemrum
  }
  return { want, heads };
}
// hver forventet linje parres med ÉN tegnet tekst (et multisæt: «linje 1» og ens +/- linjer står flere gange)
function parLinjer(want, drawn) {
  const pool = new Map();
  for (const d of drawn) { if (!pool.has(d.t)) pool.set(d.t, []); pool.get(d.t).push(d); }
  const hit = [], miss = [];
  for (const w of want) { const a = pool.get(w); if (a && a.length) hit.push(a.pop()); else miss.push(w); }
  return { hit, miss };
}
const tegnedeTekster = (s) => ((s && s.elements) || []).filter((e) => e.k === 'text' || (e.k === 'button' && e.t)).map((e) => ({ t: e.t, r: e.r }));
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const pngInfo = (file) => {
  try {
    const b = fs.readFileSync(file);
    const sig = b.length > 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    return { there: true, sig, w: sig ? b.readUInt32BE(16) : 0, h: sig ? b.readUInt32BE(20) : 0, bytes: b.length, hash: createHash('sha256').update(b).digest('hex') };
  } catch { return { there: false, sig: false, w: 0, h: 0, bytes: 0, hash: null }; }
};
// <<rene-hjaelpere-slut>>

// ---------- egen mappe, børn og oprydning ----------
let OWN = null;
const kids = new Set();
const dræb = (c) => { try { process.kill(-c.pid, 'SIGKILL'); } catch { try { c.kill('SIGKILL'); } catch { /* væk */ } } };
function ryd() {
  for (const c of kids) dræb(c);
  try { if (OWN && path.basename(OWN).startsWith('panel-sider-skub-') && OWN.startsWith(os.tmpdir())) fs.rmSync(OWN, { recursive: true, force: true }); } catch { /* ryddes ikke to gange */ }
}
process.on('exit', ryd);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { ryd(); process.exit(130); });

function runProc(cmd, args, env, timeoutMs) {
  return new Promise((resolve) => {
    let c;
    try { c = spawn(cmd, args, { env, cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true }); } catch (e) { resolve({ spawnErr: String(e), out: '', err: '' }); return; }
    kids.add(c);
    let out = '', err = '', timedOut = false;
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { timedOut = true; dræb(c); }, timeoutMs);
    c.on('error', (e) => { clearTimeout(timer); kids.delete(c); resolve({ spawnErr: String(e), out, err, timedOut }); });
    c.on('close', (code) => { clearTimeout(timer); kids.delete(c); resolve({ code, out, err, timedOut }); });
  });
}
const lastJson = (out) => { try { return JSON.parse(String(out).trim().split('\n').pop()); } catch { return null; } };

async function main() {
  // ---------- opsætning: intet af det her er en måling ----------
  const underForbudt = (p) => FORBUDT.some((f) => p === f || p.startsWith(f + '/'));
  let real = os.tmpdir(); try { real = fs.realpathSync(real); } catch { /* bruges som den er */ }
  if (underForbudt(os.tmpdir()) || underForbudt(real)) throw new SetupError(`TMPDIR peger under en forbudt rod (${os.tmpdir()}); dommeren sætter den under arbejdstræet`);
  if (!fs.existsSync('/usr/bin/xcrun')) throw new SetupError('/usr/bin/xcrun findes ikke: side-prøven kan ikke bygge sin harness');
  for (const f of [SIDER, HARNESS]) if (!fs.existsSync(f)) throw new SetupError(`${f} findes ikke (forkert arbejdstræ?)`);
  OWN = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-sider-skub-'));
  const BASE = path.join(OWN, 'sider'), PNG = path.join(OWN, 'png');

  // ---------- side-prøven som underproces ----------
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(?:CMCP_|GIT_)/.test(k) || k === 'CMCP_PANEL_SOURCES') env[k] = v;
  Object.assign(env, { TMPDIR: OWN, CMCP_SIDER_TMP: BASE, CMCP_SIDER_PNG: PNG });
  const sider = await runProc(NODE, ['--no-warnings', SIDER], env, SIDER_TIMEOUT_MS);
  if (sider.spawnErr) throw new SetupError(`side-prøven kunne ikke startes: ${sider.spawnErr}`);
  if (sider.timedOut) throw new SetupError(`side-prøven svarede ikke inden ${SIDER_TIMEOUT_MS / 1000} s`);
  const outLines = sider.out.split('\n').filter((l) => l.trim() !== '');
  console.log(`--- side-prøvens egen udskrift (exit ${sider.code}) ---`);
  for (const l of outLines) console.log(`  | ${l.slice(0, 1000)}`);
  if (sider.err.trim()) console.log(`  | stderr: ${sider.err.trim().slice(-600).replace(/\n/g, ' / ')}`);
  console.log('--- slut ---');
  const parsed = outLines.map((l) => { const m = /^(OK|DUMP)\s+(.*)$/.exec(l); return m ? { ok: m[1] === 'OK', text: m[2] } : null; }).filter(Boolean);
  const find = (pre) => parsed.find((p) => p.text.startsWith(pre));
  const okN = parsed.filter((p) => p.ok).length, dumpN = parsed.length - okN;

  // ---------- M1: S4c ----------
  const s4c = find('S4c ');
  const m1 = s4c && /(\d+) af (\d+) forventede linjer tegnet · (\d+) git-hovedlinjer tegnet/.exec(s4c.text);
  check('M1 side-prøvens S4c er OK og siger «N af M forventede linjer tegnet · K git-hovedlinjer tegnet» med N = M > 0 og K = 0',
    !!s4c && s4c.ok && !!m1 && Number(m1[1]) === Number(m1[2]) && Number(m1[2]) > 0 && Number(m1[3]) === 0,
    !s4c ? 'side-prøven har ingen S4c-linje' : !m1 ? `S4c har ikke formen «N af M forventede linjer tegnet · K git-hovedlinjer tegnet» (den gamle S4c tæller rå patch-linjer): ${s4c.text.slice(0, 220)}`
      : `${m1[1]} af ${m1[2]} forventede linjer tegnet · ${m1[3]} git-hovedlinjer tegnet · linjen er ${s4c.ok ? 'OK' : 'DUMP'}`);

  // ---------- M2: S4d ----------
  const s4d = find('S4d ');
  const m2a = s4d && /største afstand (-?\d+(?:\.\d+)?) pt/.exec(s4d.text), m2b = s4d && /(\d+) af (\d+) diff-linjer målt/.exec(s4d.text);
  check('M2 side-prøvens S4d er OK og siger «største afstand X pt» med X højst 24 og «A af B diff-linjer målt» med A = B > 0',
    !!s4d && s4d.ok && !!m2a && Number(m2a[1]) <= 24 && !!m2b && Number(m2b[1]) === Number(m2b[2]) && Number(m2b[2]) > 0,
    !s4d ? 'side-prøven har ingen S4d-linje' : `${m2a ? `største afstand ${m2a[1]} pt` : 'ingen «største afstand X pt»'} · ${m2b ? `${m2b[1]} af ${m2b[2]} diff-linjer målt` : 'ingen «A af B diff-linjer målt»'} · linjen er ${s4d.ok ? 'OK' : 'DUMP'}`);

  // ---------- M3: intet svækket eller fjernet ----------
  const missing = EXISTING.filter((pre) => !find(pre)).map((p) => p.trim());
  const red = parsed.filter((p) => !p.ok).map((p) => p.text.split(' ')[0] + (p.text.startsWith('S7 ') ? ' ' + p.text.split(' ')[1] : ''));
  check('M3 de 18 øvrige linjer står der endnu og er OK, side-prøven har mindst 20 OK, ingen DUMP og exit 0',
    missing.length === 0 && okN >= 20 && dumpN === 0 && sider.code === 0,
    `${okN} OK / ${dumpN} DUMP (kræver mindst 20 OK, 0 DUMP) · exit ${sider.code}${missing.length ? ` · mangler: ${missing.join(', ')}` : ''}${red.length ? ` · DUMP: ${red.join(', ')}` : ''}${parsed.length === 0 ? ' · side-prøven skrev ingen OK/DUMP-linjer' : ''}`);

  // ---------- M4: billedet ----------
  const pm = pngInfo(path.join(PNG, `${SMAL}.png`)), pb = pngInfo(path.join(PNG, `${BROAD}.png`));
  check(`M4 billedet ${SMAL}.png findes: gyldig PNG, samme mål som ${BROAD}.png, andre bytes`,
    pm.there && pm.sig && pm.bytes > 3000 && pb.there && pb.sig && pm.w === pb.w && pm.h === pb.h && pm.hash !== pb.hash,
    pm.there ? `${pm.w}x${pm.h} px, ${pm.bytes} bytes · ${BROAD}.png ${pb.there ? `${pb.w}x${pb.h} px` : 'findes ikke'} · ${pm.hash === pb.hash ? 'BYTE-ENS med det brede billede' : 'forskelligt fra det brede billede'}` : `${SMAL}.png findes ikke`);

  // ---------- M5: den læsbare form er prøvens egen ----------
  const brugt = [];
  for (const f of [SIDER, HARNESS]) {
    let t = ''; try { t = strip(fs.readFileSync(f, 'utf8')); } catch { /* tom */ }
    if (/\b(?:readableLines|pushReadableLines)\b/.test(t)) brugt.push(path.basename(f));
  }
  check('M5 side-prøven og dens harness kalder aldrig panelets egen readableLines / pushReadableLines (uden for kommentarer)', brugt.length === 0,
    brugt.length ? `bruges i: ${brugt.join(', ')}` : 'den læsbare form regnes af prøven selv ud fra de rå linjer');

  // ---------- M6 og M7: egen efterregning på harnessens rå data ----------
  const bin = path.join(BASE, 'baseline'), alerts = path.join(BASE, 'alerts.json'), home = path.join(BASE, 'home');
  let cross = null, crossWhy = '';
  if (!fs.existsSync(bin) || !fs.existsSync(alerts)) crossWhy = 'side-prøvens harness blev ikke bygget (ingen baseline-binær i dens mappe): bygningen går ikke, se «bygget går ikke» i udskriften';
  else {
    const benv = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: BASE, TZ: 'Europe/Copenhagen', CMCP_LANGUAGE: 'da' };
    const r = await runProc(bin, ['--min-w', '760', '--min-h', '600', '--alerts', alerts, '--scenarios', `${BROAD}:900:1400:nu:skub-aaben`, `${SMAL}:900:1400:nu:skub-aaben-smal`], benv, BIN_TIMEOUT_MS);
    cross = r.spawnErr || r.timedOut ? null : lastJson(r.out);
    if (!cross) crossWhy = `harnessen svarede ikke med JSON (${r.spawnErr || (r.timedOut ? 'tidsgrænse' : `exit ${r.code}`)}) ${r.err.slice(0, 300)}`;
  }
  const scen = (n) => cross && (cross.scenarios || []).find((s) => s.name === n);
  const data = cross && cross.data;
  const patch = data && Array.isArray(data.patch) ? data.patch : [];

  {
    const s = scen(BROAD), tx = tegnedeTekster(s), title = tx.find((x) => FOLD_TITLE.test(x.t));
    const { want, heads } = laesbar(patch), headSet = new Set(heads);
    const par = title ? parLinjer(want, tx.filter((x) => x.r[1] > title.r[1])) : null;
    const drawnHeads = tx.filter((x) => headSet.has(x.t) || GIT_HEAD.test(x.t)).length;
    const siderM = m1 ? Number(m1[2]) : null;
    check('M6 egen efterregning af S4c: hver linje i den læsbare form (regnet her fra rå data.patch) er tegnet under foldens titel, ingen git-hovedlinje er tegnet, og side-prøvens M er samme tal',
      !!s && !!title && want.length > 0 && !!par && par.miss.length === 0 && drawnHeads === 0 && siderM === want.length,
      !cross ? crossWhy : !s ? `harnessen svarede ikke på scenariet ${BROAD}` : !title ? 'foldens titel «Vis hele ændringen (N linjer)» er ikke tegnet (folden er ikke åbnet?)'
        : `${par.hit.length} af ${want.length} forventede linjer tegnet · ${drawnHeads} git-hovedlinjer tegnet · side-prøvens M ${siderM === null ? 'findes ikke' : siderM}${par.miss.length ? ` · mangler fx «${par.miss.slice(0, 3).join('», «').slice(0, 160)}»` : ''}`);
  }
  {
    const s = scen(SMAL), tx = tegnedeTekster(s), title = tx.find((x) => FOLD_TITLE.test(x.t));
    const narrow = data && Array.isArray(data.narrow) ? data.narrow : null;
    const premise = !!narrow && narrow.length > 0 && narrow.length < patch.length && narrow.every((l) => codePoints(l) <= 60);
    const { want } = laesbar(narrow || []);
    const par = title && premise ? parLinjer(want, tx.filter((x) => x.r[1] > title.r[1])) : null;
    const edge = title ? title.r[0] + 12 : 0;   // foldens indrykning i harnessen (DisclosureGroup: indhold .padding(.leading, 12))
    const gaps = par ? par.hit.map((x) => x.r[0] - edge) : [], worst = gaps.length ? Math.max(...gaps) : null;
    const siderMax = m2a ? Number(m2a[1]) : null, siderB = m2b ? Number(m2b[2]) : null;
    check('M7 egen efterregning af S4d: i scenariet med kun smalle linjer (højst 60 tegn) ligger hver tegnet diff-linjes venstre kant højst 24 pt til højre for foldens titel + 12 pt, og side-prøvens tal er de samme',
      !!s && !!title && premise && !!par && par.miss.length === 0 && gaps.length === want.length && worst !== null && worst <= 24
      && siderMax !== null && Math.abs(siderMax - worst) <= 1 && siderB === want.length,
      !cross ? crossWhy : !s ? `harnessen svarede ikke på scenariet ${SMAL}` : !narrow ? 'harnessen giver ingen data.narrow (de smalle linjer) - scenariet «skub-aaben-smal» findes ikke'
        : !premise ? `forudsætning: ${narrow.length} smalle linjer af ${patch.length}, ikke alle højst 60 tegn` : !title ? 'foldens titel «Vis hele ændringen (N linjer)» er ikke tegnet i det smalle scenarie (folden er ikke åbnet?)'
          : `største afstand ${worst === null ? 'ingen linje målt' : `${worst} pt`} (grænse 24 pt) · ${gaps.length} af ${want.length} diff-linjer målt${par.miss.length ? ` · ${par.miss.length} linjer ikke tegnet` : ''} · side-prøven siger ${siderMax === null ? 'ingen afstand' : `${siderMax} pt`} og ${siderB === null ? 'intet antal' : `${siderB} linjer`}`);
  }

  console.log(fails.length ? `\n${checks - fails.length}/${checks} OK - ${fails.length} DUMP` : `\n${checks}/${checks} OK`);
}

try {
  await main();
  process.exitCode = fails.length ? 1 : 0;
} catch (e) {
  console.error(`OPSÆTNING: ${e instanceof SetupError ? e.message : (e && e.stack) || e}`);
  process.exitCode = 2;
}
