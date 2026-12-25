// D24d: TO PANELPRØVER SVARER ÆRLIGT (udkastets PROEVER-milepæl). Metaprøve: den kører de to prøver som underprocesser og måler,
// hvad de GØR - ikke hvad deres kommentarer siger.
//   A1  test/remote-panel-topfelt.mjs mod en KONSTRUERET rød kilde: HEADs egne kilder (remote-panel/Sources i arbejdstræet), kopieret
//       til denne prøves egen mappe, med netop commit 17fa99d's ændring vendt i App.swift (se «Den røde kilde» nedenfor). Udfaldet er
//       «rød: ja» (V er DUMP ved 760x600), og prøven SKAL så slutte med exit 1 (før D24d sluttede den med exit 0, så staging.sh ikke
//       stoppede, og staging-run.mjs talte den som bestået)
//   A2  ...mod HEADs egne kilder: udfaldet er «rød: nej», exit 0
//   A3  ...mod HEADs kilder med ét anker fjernet (.toggleStyle(.switch) i App.swift): «ugyldig kontrol», exit 1 - vagt mod at rette for
//       meget (ugyldig kontrol må aldrig give exit 0)
//   C   topfelts kommentarer siger, hvad koden gør: ingen «whatever V says»; ordene «exit 1» og «BASE/png» står i kommentarerne
//   B1  test/i18n-panel.mjs ved 0 DUMP fjerner sin egen i18np-mappe i sin TMPDIR (finding N5: den efterlod én pr. kørsel)
//   B2  ...og ved DUMP (en plantet L("…") uden engelsk i en kopi af kilderne) bliver mappen stående, så fejlen kan undersøges
// Den røde kilde (A1). Ikke en gammel commit: 17b7bfc3 er fra 9/12, før topfelt-prøven fandtes, og giver «ugyldig kontrol» (T0 er rød dér,
// målt af dommeren). Heller ikke ceabfb5 (= 17fa99d^, hvor prøven blev født og V var rød): det er en fast gammel kildemappe, der skal
// passe til den harness, prøven har NU, og den følger ikke med, når en søsterdel ændrer harnessen eller kilderne. I stedet vendes præcis
// rettelsen tilbage i en kopi af HEADs kilder: `git show 17fa99d -- remote-panel/Sources` ændrer kun App.swift, linjen
//   -.frame(minHeight: 400, maxHeight: .infinity)  ->  +.frame(maxHeight: .infinity)      (hunk @@ -116,9 +116,10 @@, før .formStyle(.grouped))
// og kopien får linjen med minHeight: 400 tilbage. Alt andet er HEADs kilder, så harnessen bygger og T0/K0/I/P/SD er som på HEAD, og
// V er rød af samme grund som dengang: 17fa99d's egen besked måler «20 OK, 0 DUMP (før 19 OK, 1 DUMP «V 760x600»)».
//
// Rød på 51b8f753 af netop D24d's to grunde: topfelt-prøven (A1: exit 0 ved «rød: ja»; C: kommentarerne l.16-18 og billedmappen siger
// noget andet end koden) og i18n-panel (B1: i18np-mappen står tilbage). A2, A3 og B2 er grønne dér og skal blive det: de vogter mod
// at rette for meget (exit 0 ved «rød: nej», exit 1 ved «ugyldig kontrol», mappen bliver stående ved DUMP).
//
// Hvad byggeren skal gøre: ret KUN test/remote-panel-topfelt.mjs og test/i18n-panel.mjs (se D24d/BRIEF.md). Byggeren opretter INTET
// nyt: denne fil kopieres af dommeren/samleren til test/panelproever-exit-d24d.mjs. Navnet ligger med vilje UDEN FOR staging-suiten
// (regex ^(remote-.*|rv-.*|whiteboard.*|i18n-.*|ingen-personnavne)\.mjs$ i test/staging-run.mjs): den er en prøve af prøverne, ikke af
// panelet, og den bygger flere Swift-harnesses (topfelt og i18n-panel to gange hver).
//
// Prøven bruger intet vindue, ingen dialog, ingen Computer MCP-værktøjer, ingen port, intet netværk, ingen installation. Den laver
// sin egen mappe i systemets tmp (TMPDIR - sat af dommeren under arbejdstræet), giver hver underproces sin egen TMPDIR derunder
// (swiftc får sin modulcache i den), og fjerner mappen igen til sidst. Intet skrives under de tre forbudte rødder (se FORBUDT).
// Run: node --no-warnings test/panelproever-exit-d24d.mjs      Exit 0 = alt bestået · 1 = DUMP · 2 = opsætning (intet er målt)
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NODE = process.execPath;
const CHILD_TIMEOUT_MS = 900_000;
// rødderne må ikke bruges - bygget af stumper, så ingen sti-vagt støder på dem som tekst
const FORBUDT = ['/' + 'tmp', '/priv' + 'ate/tmp', '/Vol' + 'umes/Arbejde'];

class SetupError extends Error {}
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 1200) : ''}`); if (!c) fails.push(l); return c; };
const tail = (s, n = 500) => String(s || '').trim().slice(-n);

// ---------- ren miljø til underprocesserne: ingen CMCP_*, ingen GIT_* fra vores egen kørsel ----------
const baseEnv = {};
for (const [k, v] of Object.entries(process.env)) if (!/^(CMCP_|GIT_)/.test(k)) baseEnv[k] = v;

function runNode(script, env, tmpDir) {
  mkdirSync(tmpDir, { recursive: true });
  return new Promise((resolve) => {
    const c = spawn(NODE, ['--no-warnings', join(ROOT, 'test', script)], {
      cwd: ROOT, env: { ...baseEnv, ...env, TMPDIR: tmpDir }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = '', err = '', timedOut = false;
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { timedOut = true; try { process.kill(-c.pid, 'SIGKILL'); } catch { try { c.kill('SIGKILL'); } catch {} } }, CHILD_TIMEOUT_MS);
    c.on('error', (e) => { clearTimeout(timer); resolve({ code: null, out, err: String(e), timedOut }); });
    c.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err, timedOut }); });
  });
}

async function main(T) {
  // ---------- opsætning: alt der mangler er exit 2, aldrig exit 1 ----------
  for (const f of ['test/remote-panel-topfelt.mjs', 'test/i18n-panel.mjs', 'test/remote-panel-topfelt-harness.swift', 'test/i18n-panel-harness.swift', 'remote-panel/Sources/App.swift']) {
    if (!existsSync(join(ROOT, f))) throw new SetupError(`${f} findes ikke i ${ROOT}`);
  }
  const HEAD_SRC = join(ROOT, 'remote-panel', 'Sources');
  // A1: HEADs kilder med 17fa99d's ændring vendt: minimumshøjden på 400 pt sidder igen på detaljekolonnens Form (se «Den røde kilde»)
  const RED_SRC = join(T, 'src-roed');
  cpSync(HEAD_SRC, RED_SRC, { recursive: true });
  const redApp = readFileSync(join(RED_SRC, 'App.swift'), 'utf8');
  const FIXED = /\.frame\(maxHeight: \.infinity\)(\s*\n\s*)\.formStyle\(\.grouped\)/g;
  const nFixed = (redApp.match(FIXED) || []).length;
  if (nFixed !== 1) throw new SetupError(`App.swift har ${nFixed} steder med «.frame(maxHeight: .infinity)» lige før «.formStyle(.grouped)», ikke ét - A1 kan ikke laves (17fa99d's ændring kan ikke vendes)`);
  writeFileSync(join(RED_SRC, 'App.swift'), redApp.replace(FIXED, (m, ws) => `.frame(minHeight: 400, maxHeight: .infinity)${ws}.formStyle(.grouped)`));
  // A3: HEADs kilder med Remote-kontaktens anker væk (topfelts anker-tjek skal så melde «ugyldig kontrol» uden at bygge)
  const MANG = join(T, 'src-mangler-anker');
  cpSync(HEAD_SRC, MANG, { recursive: true });
  const app = readFileSync(join(MANG, 'App.swift'), 'utf8');
  if (!app.includes('.toggleStyle(.switch)')) throw new SetupError('App.swift har ikke ankeret .toggleStyle(.switch) - A3 kan ikke laves');
  writeFileSync(join(MANG, 'App.swift'), app.split('.toggleStyle(.switch)').join('.toggleStyle(.checkbox)'));
  // B2: en kopi af kilderne med en L("…") uden engelsk oversættelse i en fil, der IKKE kompileres (E3 læser alle .swift i mappen)
  const PLANT = join(T, 'src-plantet');
  cpSync(HEAD_SRC, PLANT, { recursive: true });
  writeFileSync(join(PLANT, 'ZzPlantet.swift'), 'let plantet = L("Plantet tekst uden engelsk oversaettelse")\n');

  // ---------- de fem kørsler, parallelt, hver med sin egen TMPDIR ----------
  const [a1, a2, a3, b1, b2] = await Promise.all([
    runNode('remote-panel-topfelt.mjs', { CMCP_PANEL_SOURCES: RED_SRC }, join(T, 'tmp-a1')),
    runNode('remote-panel-topfelt.mjs', {}, join(T, 'tmp-a2')),
    runNode('remote-panel-topfelt.mjs', { CMCP_PANEL_SOURCES: MANG }, join(T, 'tmp-a3')),
    runNode('i18n-panel.mjs', {}, join(T, 'tmp-b1')),
    runNode('i18n-panel.mjs', { CMCP_PANEL_SOURCES: PLANT }, join(T, 'tmp-b2')),
  ]);
  const udfald = (r) => (/^udfald: (rød: ja|rød: nej|ugyldig kontrol)/m.exec(r.out) || [])[1] || null;
  const topfeltInfo = (r) => `exit ${r.code}, udfald: ${udfald(r) || 'ingen'} - ${tail(r.out.split('\n').filter((l) => /^(kontrol|udfald): |OK - \d+ DUMP/.test(l)).join(' | '), 400)}`;
  const i18nDone = (r) => /^all \d+ checks passed$/m.test(r.out) || /^DUMPET: \d+ of \d+ checks$/m.test(r.out);
  for (const [navn, r] of [['A1', a1], ['A2', a2], ['A3', a3], ['B1', b1], ['B2', b2]]) {
    if (r.timedOut) throw new SetupError(`${navn}: underprocessen nåede ikke at blive færdig på ${CHILD_TIMEOUT_MS / 1000} s`);
  }
  // forudsætninger: prøverne giver overhovedet et svar, og den konstruerede røde kilde er rigtigt rød (V rød, kontrollen grøn)
  if (!udfald(a1)) throw new SetupError(`A1: topfelt mod den konstruerede røde kilde skrev ingen «udfald:»-linje (exit ${a1.code}): ${tail(a1.out + a1.err)}`);
  if (udfald(a1) !== 'rød: ja') throw new SetupError(`A1: forudsætningen er brudt - topfelt mod den konstruerede røde kilde (HEADs kilder med 17fa99d's ændring vendt) giver «${udfald(a1)}», ikke «rød: ja»: ${topfeltInfo(a1)}`);
  if (!udfald(a2)) throw new SetupError(`A2: topfelt mod HEADs kilder skrev ingen «udfald:»-linje (exit ${a2.code}): ${tail(a2.out + a2.err)}`);
  if (!udfald(a3)) throw new SetupError(`A3: topfelt mod kilderne uden anker skrev ingen «udfald:»-linje (exit ${a3.code}): ${tail(a3.out + a3.err)}`);
  for (const [navn, r] of [['B1', b1], ['B2', b2]]) {
    if (!i18nDone(r)) throw new SetupError(`${navn}: i18n-panel nåede ikke til sin slutlinje (exit ${r.code}): ${tail(r.out + r.err)}`);
  }

  // ---------- A: topfelt ----------
  check('A1 topfelt slutter med exit 1, når udfaldet er «rød: ja» (HEADs kilder med rettelsen fra 17fa99d vendt)', a1.code === 1, topfeltInfo(a1));
  check('A2 topfelt slutter med exit 0 og udfaldet «rød: nej» på HEADs egne kilder', a2.code === 0 && udfald(a2) === 'rød: nej', topfeltInfo(a2));
  check('A3 topfelt slutter med exit 1 ved «ugyldig kontrol» (et anker mangler i kilden) - og aldrig med exit 0', a3.code === 1 && udfald(a3) === 'ugyldig kontrol', topfeltInfo(a3));

  // ---------- C: kommentarerne siger, hvad koden gør ----------
  const tf = readFileSync(join(ROOT, 'test', 'remote-panel-topfelt.mjs'), 'utf8');
  const kommentarer = tf.split('\n').map((l) => { const i = l.indexOf('//'); return i < 0 ? '' : l.slice(i); }).join('\n');
  const cMangler = [];
  if (/whatever V says/.test(tf)) cMangler.push('«whatever V says» står stadig (l.16-18 påstår exit 0 uanset V)');
  if (/exit code is 0 when the control is green/i.test(kommentarer)) cMangler.push('«The exit code is 0 when the control is green» står stadig');
  if (!kommentarer.includes('exit 1')) cMangler.push('kommentaren nævner ikke «exit 1»');
  if (!kommentarer.includes('BASE/png')) cMangler.push('kommentaren nævner ikke «BASE/png» (billedmappens standard, når CMCP_TOPFELT_TMP er sat og CMCP_TOPFELT_PNG er tom)');
  if (!kommentarer.includes('rød: ja')) cMangler.push('kommentaren nævner ikke «rød: ja»');
  check('C topfelts kommentarer siger, hvad koden gør: exit 1 ved «rød: ja», og billederne i BASE/png når kun CMCP_TOPFELT_TMP er sat', cMangler.length === 0, cMangler.join('; '));

  // ---------- B: i18n-panel ----------
  const left = (d) => readdirSync(d).filter((n) => n.startsWith('i18np-'));
  const b1Left = left(join(T, 'tmp-b1'));
  check('B1 i18n-panel består (exit 0) og fjerner sin egen i18np-mappe ved 0 DUMP',
    b1.code === 0 && b1Left.length === 0,
    `${b1.code === 0 ? 'exit 0' : 'exit ' + b1.code + ' - i18n-panel er selv rød på HEAD: ' + tail(b1.out, 300)}; i18np-mapper efter kørslen: ${b1Left.length ? b1Left.join(', ') : 'ingen'}; alt der står i TMPDIR: ${readdirSync(join(T, 'tmp-b1')).join(', ') || 'tomt'}`);
  const b2Left = left(join(T, 'tmp-b2'));
  check('B2 i18n-panel ved DUMP (plantet L("…") uden engelsk) giver exit 1 med «DUMP E3» og lader i18np-mappen stå',
    b2.code === 1 && /^DUMP E3 /m.test(b2.out) && b2Left.length === 1,
    `exit ${b2.code}; ${/^DUMP E3 /m.test(b2.out) ? 'DUMP E3 set' : 'ingen DUMP E3'}; i18np-mapper efter kørslen: ${b2Left.length ? b2Left.join(', ') : 'ingen'}`);
}

// ---------- kør, ryd op, afslut ----------
let exitCode = 2, T = null;
try {
  const sysTmp = realpathSync(os.tmpdir());
  const forbudt = FORBUDT.find((r) => sysTmp === r || sysTmp.startsWith(r + '/'));
  if (forbudt) throw new SetupError(`systemets tmp (${sysTmp}) ligger under ${forbudt} - sæt TMPDIR til en mappe under arbejdstræet og kør igen`);
  T = realpathSync(mkdtempSync(join(sysTmp, 'panelproever-exit-')));
  await main(T);
  console.log(fails.length ? `\nDUMPET: ${fails.length} of ${checks} checks` : `\nall ${checks} checks passed`);
  exitCode = fails.length ? 1 : 0;
} catch (e) {
  console.log(`\nOPSÆTNING (exit 2, intet er målt): ${e instanceof SetupError ? e.message : (e && e.stack) || e}`);
  exitCode = 2;
} finally {
  if (T) rmSync(T, { recursive: true, force: true });
}
process.exit(exitCode);
