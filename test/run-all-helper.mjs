// Koer den uændrede loeber i et kasseret trae. Proever og fixturebygning er
// attrapper der noterer opstart; ingen Swift-bygning, skaerm, port eller net.
// Den faste liste er kortlagt fra proeverne og integrationens del3b-resultat.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as vent } from 'node:timers/promises';

const runner = readFileSync(new URL('./run-all.sh', import.meta.url), 'utf8');
const alle = [...runner.matchAll(/^run .*?test\/([^" ]+)/gm)].map(m => m[1]);
const helper = `redaction-unit.py server-e2e.mjs claims.mjs sikker-frigivelse.mjs
release-fejlmatrix.mjs errors.mjs stille-vej.mjs vaelger.mjs skriv-ankommer.mjs
baggrund-mus.mjs billede-placering.mjs web-bagved.mjs chrome-side-live.mjs
chrome-dyb-side-live.mjs chrome-mcp-live.mjs chrome-popup-live.mjs chrome-vault-live.mjs
chrome-tom-side-live.mjs vault-adresse.mjs chrome-lille-popup-live.mjs menu-vagt.mjs
genaabn.mjs giv-tilbage.mjs brugsscenarier.mjs baggrund-stille.mjs e2e-forloeb.mjs
samtidige-agenter.mjs larmende-veje.mjs optagelse-udelukker.mjs argumenter.mjs
launch-lukket.mjs optagelse.mjs attrap-faste-opslag.mjs usynlige-navne.mjs paste-stop.mjs omveje.mjs`.split(/\s+/);
const ikoner = ['status-ikon.mjs', 'ikon-menu.mjs', 'ikon-boks.mjs', 'release-fejlmatrix.mjs'];
const mappe = mkdtempSync(join(tmpdir(), 'cmcp-runner-'));
const boern = new Set();
let fejl = 0, tjek = 0, afbrudt = false;
const check = (navn, ok, detalje = '') => {
  tjek++;
  console.log(`${ok ? 'OK  ' : 'DUMP'} ${navn}${ok ? '' : ' - ' + detalje}`);
  if (!ok) fejl++;
};
const samme = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const laes = p => existsSync(p) ? readFileSync(p, 'utf8') : '';
const signal = (pid, sig) => { try { process.kill(pid, sig); } catch (e) { if (e.code !== 'ESRCH') throw e; } };
async function ryd() {
  for (const barn of boern) signal(barn.pid, 'SIGTERM'); // loeberens egen trap stopper dens proevegrupper
  await Promise.all([...boern].map(b => b.slut));
  rmSync(mappe, { recursive: true, force: true });
}
for (const [sig, code] of [['SIGTERM', 143], ['SIGHUP', 129], ['SIGINT', 130]]) {
  process.once(sig, () => { afbrudt = true; ryd().finally(() => process.exit(code)); });
}

function scenarie(navn, slags = 'mangler', modus = '', ikon = true) {
  if (afbrudt) throw new Error('Proeven blev afbrudt; starter ingen flere processer');
  const rod = join(mappe, navn);
  for (const d of ['test', 'scripts', 'bin', 'tmp', 'helper/Sources', 'mcp-server/vendor']) mkdirSync(join(rod, d), { recursive: true });
  writeFileSync(join(rod, 'test/run-all.sh'), runner);
  const kilde = join(rod, 'helper/Sources/eksempel.swift');
  writeFileSync(kilde, '// ingen bygning\n');
  utimesSync(kilde, new Date(1000), new Date(1000));
  writeFileSync(join(rod, 'scripts/byg-fixtures.sh'), 'printf "fixtures\\n" >> "$SPOR"\n[ "$MODUS" != bygfejl ]\n');
  const fake = `#!/bin/bash
if [ "$1" = -e ]; then exec "$AEGTE_NODE" "$@"; fi
printf '%s\\n' "$*" >> "$SPOR"
if [ "$MODUS" = haeng ] && [ "$1" = test/run-all-helper.mjs ]; then
  sleep 60 & echo $! > "$BARN_PID"; wait
fi
if [ "$1" = test/bundet-maal.mjs ]; then
  case "$MODUS" in
    fejl) echo 'DUMP uafhaengig proeve'; exit 7 ;;
    spring) echo 'SPRUNGET OVER: 1 (kontrol)'; exit 0 ;;
    umaalt) echo 'UMAALT: delmaaling'; exit 0 ;;
    umaalt-dk) echo 'UMÅLT: delmåling'; exit 0 ;;
    laast) echo 'UMÅLT: skaermen er laast (kontrol)'; exit 75 ;;
    tavs75) echo 'intet at sige'; exit 75 ;;
  esac
fi
echo 'OK attrap'
`;
  for (const navn of ['node', 'python3']) writeFileSync(join(rod, 'bin', navn), fake, { mode: 0o755 });
  const hj = join(rod, 'mcp-server/vendor/cmcp-helper');
  if (slags === 'mappe') mkdirSync(hj);
  else if (slags !== 'mangler') writeFileSync(hj, `#!/bin/sh
printf 'helper:%s\\n' "$*" >> "$SPOR"
${slags === 'langsom' ? 'sleep 8' : ':'}
exit ${slags === 'defekt' ? 7 : 0}
`, { mode: slags === 'ikke-eksekverbar' ? 0o644 : 0o755 });
  if (slags === 'gammel') utimesSync(kilde, new Date(Date.now() + 60000), new Date(Date.now() + 60000));
  if (ikon) {
    const d = join(rod, 'mcp-server/vendor/ComputerMCPStatus.app/Contents/MacOS');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'cmcp-status'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  const spor = join(rod, 'spor');
  const pidFil = join(rod, 'barn.pid');
  const barn = spawn('/bin/bash', [join(rod, 'test/run-all.sh')], {
    detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PATH: `${join(rod, 'bin')}:${process.env.PATH}`, TMPDIR: join(rod, 'tmp'),
      // 22/12-2026 (SR2b, SENERE 61): ikke CMCP_DIALOGS=1 - barnet koerer attrapper og viser ingen dialog, saa det maa
      // ikke sige det. CMCP_SUITE_ATTRAP skriver kvitteringen i en egen fil, som release.sh aldrig laeser.
      CMCP_STATE_DIR: join(rod, 'state'), CMCP_DIALOGS: '', CMCP_SUITE_ATTRAP: '1', AEGTE_NODE: process.execPath,
      SPOR: spor, MODUS: modus, BARN_PID: pidFil },
  });
  let ud = '';
  barn.stdout.on('data', b => { ud += b; });
  barn.stderr.on('data', b => { ud += b; });
  // 22/12-2026 (SR2b): kun et haengevaern. 60 s var kortere end et helt barn under belastning (MAALT load 100+: exit 130,
  // og H5-tjekkene faldt paa fristen, ikke paa loeberen). 600 s var ogsaa for kort ved load 400-500. Rammes fristen, siger
  // udskriften det, saa det ikke ligner en fejl i loeberen.
  const frist = setTimeout(() => { ud += '\nFRIST: barnet blev stoppet af proevens haengevaern efter 30 minutter\n'; signal(barn.pid, 'SIGTERM'); }, 1800000);
  const noedstop = setTimeout(() => signal(-barn.pid, 'SIGKILL'), 1805000);
  barn.slut = new Promise((resolve, reject) => {
    barn.on('error', reject);
    barn.on('close', (rc, sig) => {
      clearTimeout(frist); clearTimeout(noedstop); boern.delete(barn);
      const sporLinjer = laes(spor).trim().split('\n').filter(Boolean);
      resolve({ rc, sig, ud, spor: sporLinjer,
        koert: sporLinjer.filter(l => l.startsWith('test/')).map(l => l.slice(5)),
        kvittering: existsSync(join(rod, '.dialog-kvittering-attrap')),
        aegteKvittering: existsSync(join(rod, '.dialog-kvittering')),
        ryddet: !existsSync(join(rod, 'tmp')) || !readDir(rod).some(n => n.startsWith('s.')) });
    });
  });
  boern.add(barn);
  return { barn, pidFil };
}
const readDir = rod => readdirSync(join(rod, 'tmp'));
function helperListe(ud) {
  const linjer = ud.split('\n').filter(l => l.startsWith('UMÅLT: hjælperen er ikke bygget,'));
  const m = linjer[0]?.match(/, (\d+) prøver sprunget over: (.*)$/);
  return linjer.length === 1 && m && Number(m[1]) === helper.length && samme(m[2].split(' '), helper);
}

try {
  for (const slags of ['mangler', 'ikke-eksekverbar', 'mappe', 'defekt']) {
    const r = await scenarie(slags, slags).barn.slut;
    check(`H1 ${slags}: exit 2 og ingen kvittering`, r.rc === 2 && !r.kvittering, `exit=${r.rc}\n${r.ud}`);
    check(`H2 ${slags}: een praecis UMAALT-linje, ingen helperproever/bygning, resten koerer`,
      helperListe(r.ud) && samme(r.koert, alle.filter(n => !helper.includes(n))) && !r.spor.includes('fixtures') && r.ryddet, r.ud);
  }
  const groen = await scenarie('groen', 'klar').barn.slut;
  check('H3 koerselsdygtig hjaelper: version foerst, fixtures og alle proever; exit 0 + kvittering',
    groen.rc === 0 && groen.spor[0] === 'helper:version' && groen.spor[1] === 'fixtures'
    && samme(groen.koert, alle) && groen.kvittering && groen.ryddet, groen.ud);
  // 23/12-2026: at load 23 -> 59 the 5 s deadline on `version` expired, and a ready helper was called "ikke bygget".
  const langsom = await scenarie('langsom', 'langsom').barn.slut;
  check('H11 langsom hjaelper (8 s om version): stadig klar, alle proever koerer, ingen UMAALT-linje',
    langsom.rc === 0 && samme(langsom.koert, alle) && !/hjælperen er ikke bygget/.test(langsom.ud), langsom.ud);
  const defekt = await scenarie('fejl-og-mangler', 'mangler', 'fejl').barn.slut;
  check('H9 attrap-koerslen paastaar ikke aegte dialoger og skriver aldrig den rigtige kvittering',
    !/CMCP_DIALOGS=1/.test(groen.ud) && !/aegte dialoger/.test(groen.ud) && !groen.aegteKvittering && /attrapper/.test(groen.ud) && !/porten er bevist/.test(groen.ud), groen.ud);
  // Den rigtige kvittering kraever stadig CMCP_DIALOGS=1, og attrap-grenen kan kun vaelge sin egen fil.
  check('H10 run-all.sh: rigtig kvittering kun med CMCP_DIALOGS=1, attrap-kvittering i egen fil',
    /^KVIT="\$ROOT\/\.dialog-kvittering"$/m.test(runner)
    && /^\[ "\$\{CMCP_SUITE_ATTRAP:-\}" = "1" \] && KVIT="\$ROOT\/\.dialog-kvittering-attrap"$/m.test(runner)
    && /^if \{ \[ "\$\{CMCP_DIALOGS:-\}" = "1" \] \|\| \[ "\$\{CMCP_SUITE_ATTRAP:-\}" = "1" \]; \} && \[ \$rc -eq 0 \]; then$/m.test(runner), 'kvitteringslinjerne');
  check('H4 rigtig proevefejl bevares trods manglende hjaelper: exit 1',
    defekt.rc === 1 && /DUMP uafhaengig proeve/.test(defekt.ud) && helperListe(defekt.ud) && !defekt.kvittering, defekt.ud);
  for (const modus of ['spring', 'umaalt', 'umaalt-dk']) {
    const spring = await scenarie('delvist-' + modus, 'klar', modus).barn.slut;
    check(`H5 ${modus}: proevens delmaaling bevares synlig med exit 0 og kvittering`,
      spring.rc === 0 && spring.kvittering && /BESTAAET \(se proevens UMAALT\)/.test(spring.ud), spring.ud);
  }
  const laast = await scenarie('laast', 'klar', 'laast').barn.slut;
  check('H12 en UMÅLT proeve (exit 75): exit 2, talt for sig, aldrig bestaaet eller dumpet, ingen kvittering',
    laast.rc === 2 && !laast.kvittering && /UMÅLT \(UMÅLT: skaermen er laast/.test(laast.ud) && /^UMÅLT: 1 prøver kunne ikke måle[^\n]*bundet maal$/m.test(laast.ud)
    && !/DUMPET/.test(laast.ud) && samme(laast.koert, alle), laast.ud);
  const tavs = await scenarie('tavs75', 'klar', 'tavs75').barn.slut;
  check('H13 exit 75 uden en UMÅLT-linje er en dumpet proeve: exit 1', tavs.rc === 1 && /DUMPET \(exit 75\)/.test(tavs.ud) && !tavs.kvittering, tavs.ud);
  const bygfejl = await scenarie('bygfejl', 'klar', 'bygfejl').barn.slut;
  check('H5 fixturebygning fejler: exit 1 uden kvittering', bygfejl.rc === 1 && !bygfejl.kvittering, bygfejl.ud);
  const gammel = await scenarie('gammel', 'gammel').barn.slut;
  check('H6 en gammel binaer er stadig et stop foer fixtures/proever',
    gammel.rc === 1 && /AELDRE end kilden/.test(gammel.ud) && gammel.koert.length === 0 && !gammel.spor.includes('fixtures'), gammel.ud);
  const udenIkon = await scenarie('uden-ikon', 'klar', '', false).barn.slut;
  check('H7 alle ikonproever har egen UMAALT-grund; oevrige helperproever koerer',
    udenIkon.rc === 2 && /UMÅLT: statusikonet er ikke bygget, 4 prøver/.test(udenIkon.ud)
    && !/UMÅLT: hjælperen/.test(udenIkon.ud) && samme(udenIkon.koert, alle.filter(n => !ikoner.includes(n))), udenIkon.ud);
  const begge = await scenarie('uden-begge', 'mangler', 'umaalt', false).barn.slut;
  check('H7 begge binaerer mangler: alle krav opregnes og exit 2 uden kvittering',
    begge.rc === 2 && !begge.kvittering && helperListe(begge.ud)
    && /UMÅLT: statusikonet er ikke bygget, 4 prøver/.test(begge.ud)
    && samme(begge.koert, alle.filter(n => !helper.includes(n) && !ikoner.includes(n))) && begge.ryddet, begge.ud);
  for (const sig of ['SIGTERM', 'SIGHUP']) {
    const s = scenarie(sig, 'klar', 'haeng');
    // 23/12-2026: wait for the number, not just for the file: the shell creates the file before it writes the pid (pid=0 seen).
    for (let i = 0; i < 4800 && !(Number(laes(s.pidFil)) > 0); i++) await vent(25);
    const pid = Number(laes(s.pidFil));
    signal(s.barn.pid, sig);
    const r = await s.barn.slut;
    let lever = false;
    if (pid) { try { process.kill(pid, 0); lever = true; } catch {} }
    check(`H8 ${sig}: proevens barn stoppet og suitemappen fjernet`, pid > 0 && !lever && r.rc !== 0 && r.ryddet, `pid=${pid}, lever=${lever}, exit=${r.rc}\n${r.ud}`);
    if (lever) signal(pid, 'SIGKILL');
  }
} finally { await ryd(); }
console.log(fejl ? `DUMPET: ${fejl} af ${tjek} tjek` : `Alle ${tjek} tjek bestaaet.`);
process.exitCode = fejl ? 1 : 0;
