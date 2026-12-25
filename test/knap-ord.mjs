// En KNAP der sletter, rydder eller lukker, spoerger - som et menupunkt med samme ord.
//
// ⛔ HVORFOR DEN FINDES (1/10-2026, konsulent-panelet om skaerm-koeen)
//    README lover «Anything that deletes or clears asks every time, recognised from the
//    words in the action itself». Ordene blev kun laest paa menuer og genveje: et tryk
//    paa en knap der hed «Slet», eller et klik paa «Erase», spurgte aldrig.
// Intet startes, intet tager skaermen: attrap-hjaelper og attrap-samtykke.
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawn } from 'node:child_process';
import { writeFileSync, chmodSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lavFalskSpoerger } from './falsk-hjaelper.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };
const D = mkdtempSync(join(tmpdir(), 'cmcp-knapord-'));
const ARGV = join(D, 'argv.txt'), KNAP = join(D, 'knap.json'), AT = join(D, 'at.json'), STUB = join(D, 'stub.sh');
writeFileSync(STUB, `#!/bin/sh
printf '%s ' "$@" >> ${ARGV}; echo >> ${ARGV}
case "$1" in
  apps) echo '{"ok":true,"apps":[{"bundleId":"com.apple.TextEdit","name":"TextEdit","pid":4242,"active":false}]}' ;;
  resolve-app) echo '{"ok":true,"bundleId":"com.apple.TextEdit","running":true}' ;;
  press) case " $* " in *" --dry "*) cat ${KNAP} ;; *) echo '{"ok":true,"pressed":{}}' ;; esac ;;
  at) cat ${AT} ;;
  *) echo '{"ok":true}' ;;
esac
`);
chmodSync(STUB, 0o755);
const knap = (navn) => writeFileSync(KNAP, JSON.stringify({ ok: true, would_press: { name: navn, role: 'AXButton' } }));
const ved = (titel) => writeFileSync(AT, JSON.stringify({ ok: true, found: true, bundleId: 'com.apple.TextEdit', role: 'AXButton', title: titel, window_number: 4242 }));

const spoerger = lavFalskSpoerger('udloeb', 'cmcp-knapord');
const srv = spawn('node', [join(ROOT, 'mcp-server/index.js')], {
  env: { ...process.env, CMCP_HELPER: STUB, CMCP_STATUS_IKON: '0', CMCP_NO_PARENT_WATCH: '1',
         CMCP_STATE_DIR: join(D, 'state'), CMCP_BACKGROUND: '0', CMCP_MODE: 'allow',
         CMCP_ASK_TIMEOUT: '2', CMCP_OSASCRIPT: spoerger.sti },
  stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '', n = 0; const w = new Map();
srv.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); w.get(m.id)?.(m); } catch {} } });
const rpc = (m, p) => new Promise(r => { const id = ++n; w.set(id, r); srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: m, params: p }) + '\n'); });
const kald = async (navn, args) => (await rpc('tools/call', { name: navn, arguments: args })).result?.content?.[0]?.text || '';
await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'knapord', version: '1' } });
srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
const linjer = () => (existsSync(ARGV) ? readFileSync(ARGV, 'utf8') : '').split('\n');
const trykket = () => linjer().filter(l => l.startsWith('press ') && !l.includes('--dry')).length;
const klikket = () => linjer().filter(l => l.startsWith('click ')).length;

knap('Slet'); let f = trykket();
await kald('computer_press', { app: 'com.apple.TextEdit', title: 'Slet' });
check('1 en knap der hedder «Slet», trykkes IKKE uden et ja', trykket() === f);

knap('Erase'); f = trykket();
await kald('computer_press', { app: 'com.apple.TextEdit', contains: 'ras' });
check('2 knappens EGET navn afgør det, ikke det agenten søgte på («ras» -> «Erase»)', trykket() === f);

knap('Gem'); f = trykket();
await kald('computer_press', { app: 'com.apple.TextEdit', title: 'Gem' });
check('3 en harmløs knap («Gem») trykkes uden at spørge', trykket() === f + 1);

ved('Delete'); f = klikket();
await kald('computer_click', { app: 'com.apple.TextEdit', x: 100, y: 200 });
check('4 et klik der rammer «Delete», sker IKKE uden et ja', klikket() === f);

// ⛔ 2/10 (Opus-panelet): et klik rammer UANSET om opslaget her kan sige hvad
// der er på punktet - i modsætning til press, som slet ikke kan udføres uden
// et fundet element. Før fejlede disse tre tilfælde ÅBENT (ikke farligt).
writeFileSync(AT, JSON.stringify({ ok: true, found: false })); f = klikket();
await kald('computer_click', { app: 'com.apple.TextEdit', x: 10, y: 10 });
check('6 intet fundet på punktet: klikket sker IKKE uden et ja (fail closed)', klikket() === f);

writeFileSync(AT, JSON.stringify({ ok: true, found: true, bundleId: 'com.apple.TextEdit', role: 'AXUnknown', window_number: 4242 })); f = klikket();
await kald('computer_click', { app: 'com.apple.TextEdit', x: 10, y: 10 });
check('7 fundet, men uden navn eller beskrivelse: klikket sker IKKE uden et ja', klikket() === f);

const stubKilde = readFileSync(STUB, 'utf8');
writeFileSync(STUB, stubKilde.replace(/^  at\) cat .*$/m, '  at) exit 1 ;;')); f = klikket();
await kald('computer_click', { app: 'com.apple.TextEdit', x: 10, y: 10 });
check('8 opslaget selv fejler: klikket sker IKKE uden et ja', klikket() === f);
writeFileSync(STUB, stubKilde);

// ⛔ RETTET samme dag (CI fandt det, test/sende-port.mjs q9): en navnløs
// AXGroup er et helt almindeligt layout-lag, ikke en mulig "Slet"-knap -
// kun roller der plausibelt ER en knap (ukendt, Button, Image, Unknown)
// spørger når navnet mangler. Uden denne sondring spurgte porten på HVERT
// navnløst klik, også harmløse - for bredt.
writeFileSync(AT, JSON.stringify({ ok: true, found: true, bundleId: 'com.apple.TextEdit', role: 'AXGroup', window_number: 4242 })); f = klikket();
await kald('computer_click', { app: 'com.apple.TextEdit', x: 10, y: 10 });
check('9 fundet uden navn, men rollen er en harmløs gruppe: klikket sker UDEN at spørge', klikket() === f + 1);

// ⛔ review-security F5 (2/10), ejeren ja: samme klasse fejl som klikkets F1 i dag,
// bare paa tryk-grenen - et mislykket toerkoersels-opslag blev laest som "ufarligt".
// ⛔ 7/10 (panel R8, punkt I): toerkoersel og tryk bruger SAMME soegning, saa et maal
// toerkoerslen ikke kan vise, kan heller ikke trykkes. Foer spurgte porten om et ja til
// noget der ikke kunne ske. Nu: intet tryk OG intet spoergsmaal, med en grund.
let spurgt = spoerger.gangeSpurgt();
writeFileSync(KNAP, JSON.stringify({ ok: true })); f = trykket();
let svar = await kald('computer_press', { app: 'com.apple.TextEdit', title: 'Hvad Som Helst' });
check('11 dry-run finder intet at trykke (intet would_press): intet tryk, ingen spurgt', trykket() === f && spoerger.gangeSpurgt() === spurgt && /nobody was asked/.test(svar), svar.slice(0, 80));

const stubKilde2 = readFileSync(STUB, 'utf8');
writeFileSync(STUB, stubKilde2.replace(/^  press\) case.*$/m, '  press) exit 1 ;;')); f = trykket(); spurgt = spoerger.gangeSpurgt();
svar = await kald('computer_press', { app: 'com.apple.TextEdit', title: 'Noget' });
check('12 selve toerkoerslen fejler: intet tryk, ingen spurgt', trykket() === f && spoerger.gangeSpurgt() === spurgt && /nobody was asked/.test(svar), svar.slice(0, 80));
writeFileSync(STUB, stubKilde2);

// 13-14: hjaelperens egne afslag naar videre med den tekst og de kandidater, det
// rigtige tryk ville have givet - vaerktoejets loefte («a refusal, not a guess»).
writeFileSync(KNAP, JSON.stringify({ ok: false, error: 'nothing matched', code: 'not-found', count: 0 })); f = trykket(); spurgt = spoerger.gangeSpurgt();
svar = await kald('computer_press', { app: 'com.apple.TextEdit', title: 'Findes Ikke' });
check('13 not-found: intet tryk, ingen spurgt, hjaelperens grund', trykket() === f && spoerger.gangeSpurgt() === spurgt && /^Error \(not-found\): nothing matched/.test(svar), svar.slice(0, 80));
writeFileSync(KNAP, JSON.stringify({ ok: false, error: '2 elements match', code: 'ambiguous', count: 2, matches: [{ title: 'OK', index: 0 }, { title: 'OK', index: 1 }] })); f = trykket(); spurgt = spoerger.gangeSpurgt();
svar = await kald('computer_press', { app: 'com.apple.TextEdit', title: 'OK' });
check('14 ambiguous: intet tryk, ingen spurgt, kandidaterne med', trykket() === f && spoerger.gangeSpurgt() === spurgt && /^Error \(ambiguous\)/.test(svar) && /"matches"/.test(svar), svar.slice(0, 80));

// 16 (Opus R10, O1): toerkoerslen svarer ikke inden fristen (15 s). Grenen havde ingen
// proeve: erstattet med «ufarlig» trykkede serveren en «Delete» uden at spoerge.
const stubKilde3 = readFileSync(STUB, 'utf8');
writeFileSync(STUB, stubKilde3.replace(/^  press\) case " \$\* " in \*" --dry "\*\) cat /m, '  press) case " $* " in *" --dry "*) sleep 17; cat '));
knap('Delete'); f = trykket(); spurgt = spoerger.gangeSpurgt();
svar = await kald('computer_press', { app: 'com.apple.TextEdit', title: 'Delete' });
check('16 toerkoerslen naar ikke frem i tide: intet tryk, ingen spurgt, grunden siger det', trykket() === f && spoerger.gangeSpurgt() === spurgt
      && /took too long/.test(svar), svar.slice(0, 80));
writeFileSync(STUB, stubKilde3);

// 15: et klik UDEN app paa et punkt hvis ejer ikke kan slaas op - genmaalingen afviste
// det alligevel efter ja'et. Nu afvises det foer, uden spoergsmaal.
writeFileSync(AT, JSON.stringify({ ok: true, found: false, under: [] })); f = klikket(); spurgt = spoerger.gangeSpurgt();
svar = await kald('computer_click', { x: 10, y: 10 });
check('15 klik uden app, ukendt ejer: intet klik, ingen spurgt', klikket() === f && spoerger.gangeSpurgt() === spurgt && /could not be identified/.test(svar), svar.slice(0, 80));

// R27 (10/10): et klik med `app`, hvis punkt ikke kan bindes til et vindue i programmet (6: intet fundet,
// 8: opslaget fejler), afvises nu FOER spoergsmaalet - et ja til et klik der ikke kan bindes, var spildt.
check('10 kalibrering: porten spurgte et menneske om 1, 2, 4 og 7 - ikke om 6 og 8 (afvist foer spoergsmaalet, R27) eller 11-16', spoerger.gangeSpurgt() === 4, `spurgt ${spoerger.gangeSpurgt()} gange`);

// 17-20 (0.4.2, review-team F2.2, MAALT mod 12a997f): de knapper der mistede arbejde uden et spoergsmaal.
// Gennem den rigtige tryk-vej i `allow`, ikke kun ordlisten: intet tryk, og mennesket blev spurgt.
for (const [nr, navn] of [['17', 'Discard All Changes'], ['18', 'Discard All 3 Files'], ['19', 'Empty Bin'], ['20', 'Forkast ændringer']]) {
  knap(navn); f = trykket(); spurgt = spoerger.gangeSpurgt();
  await kald('computer_press', { app: 'com.apple.TextEdit', title: navn });
  check(`${nr} en knap der hedder «${navn}», trykkes IKKE uden et ja`, trykket() === f && spoerger.gangeSpurgt() === spurgt + 1,
        `tryk ${trykket() - f} · spurgt ${spoerger.gangeSpurgt() - spurgt}`);
}
ved('Replace All'); f = klikket(); spurgt = spoerger.gangeSpurgt();
await kald('computer_click', { app: 'com.apple.TextEdit', x: 100, y: 200 });
check('21 et klik der rammer «Replace All», sker IKKE uden et ja', klikket() === f && spoerger.gangeSpurgt() === spurgt + 1);
knap('Reverse'); f = trykket(); spurgt = spoerger.gangeSpurgt();
await kald('computer_press', { app: 'com.apple.TextEdit', title: 'Reverse' });
check('22 naer-ved-ordet «Reverse» trykkes uden at spoerge', trykket() === f + 1 && spoerger.gangeSpurgt() === spurgt);

// 23 (0.4.2 r2, uafhaengigt review 20/11, F7, LAEST): et menupunkt der spoerger, fordi det ERSTATTER, blev begrundet
//    med «This looks like it deletes or clears something». Grunden skal naevne det menupunktet goer, og den skal
//    sammen med « If you allow it, this one action only.» kunne staa i ikonets 200 tegn (godkend.js `kort`).
spurgt = spoerger.gangeSpurgt();
await kald('computer_menu', { app: 'com.apple.TextEdit', path: 'Edit > Find > Replace All' });
const menuTekst = spoerger.tekster().slice(spurgt).join(' ');
const menuGrund = (menuTekst.match(/This may delete[^\n]*?certain\./) || [''])[0];
check('23 menuens grund naevner erstat og kasser, og passer i ikonets 200 tegn',
      spoerger.gangeSpurgt() === spurgt + 1 && /replace/.test(menuGrund) && /discard/.test(menuGrund) && !/deletes or clears/.test(menuTekst)
        && (menuGrund + ' If you allow it, this one action only.').length <= 200,
      `${menuGrund.length} tegn: ${menuGrund || menuTekst.slice(0, 160)}`);

// 24-27 (delta-review 21/11, D1, MAALT paa 6f2b5c3): et LINK der kun indeholder «tilbage til» spurgte hver gang - i baggrund
//    ventede hvert klik paa «Tilbage til forsiden» i menulinjen. macOS' egne knapper med frasen som hele navnet spoerger stadig.
const link = (navn) => writeFileSync(KNAP, JSON.stringify({ ok: true, would_press: { name: navn, role: 'AXLink' } }));
const vedRolle = (titel, rolle) => writeFileSync(AT, JSON.stringify({ ok: true, found: true, bundleId: 'com.apple.TextEdit', role: rolle, title: titel, window_number: 4242 }));
link('Tilbage til forsiden'); f = trykket(); spurgt = spoerger.gangeSpurgt();
await kald('computer_press', { app: 'com.apple.TextEdit', title: 'Tilbage til forsiden' });
check('24 et tryk paa linket «Tilbage til forsiden» sker uden at spoerge', trykket() === f + 1 && spoerger.gangeSpurgt() === spurgt,
      `tryk ${trykket() - f} · spurgt ${spoerger.gangeSpurgt() - spurgt}`);
vedRolle('Gå tilbage til login', 'AXLink'); f = klikket(); spurgt = spoerger.gangeSpurgt();
await kald('computer_click', { app: 'com.apple.TextEdit', x: 100, y: 200 });
check('25 et klik paa linket «Gå tilbage til login» sker uden at spoerge', klikket() === f + 1 && spoerger.gangeSpurgt() === spurgt,
      `klik ${klikket() - f} · spurgt ${spoerger.gangeSpurgt() - spurgt}`);
knap('Vend tilbage'); f = trykket(); spurgt = spoerger.gangeSpurgt();
await kald('computer_press', { app: 'com.apple.TextEdit', title: 'Vend tilbage' });
check('26 knappen «Vend tilbage» (macOS\' Revert paa dansk) trykkes IKKE uden et ja', trykket() === f && spoerger.gangeSpurgt() === spurgt + 1,
      `tryk ${trykket() - f} · spurgt ${spoerger.gangeSpurgt() - spurgt}`);
vedRolle('Letzte Version', 'AXButton'); f = klikket(); spurgt = spoerger.gangeSpurgt();
await kald('computer_click', { app: 'com.apple.TextEdit', x: 100, y: 200 });
check('27 et klik paa knappen «Letzte Version» (macOS\' Revert paa tysk) sker IKKE uden et ja', klikket() === f && spoerger.gangeSpurgt() === spurgt + 1,
      `klik ${klikket() - f} · spurgt ${spoerger.gangeSpurgt() - spurgt}`);
// 28-30 (C3, 7/12, MÅLT i audit-loggen 09:26Z): et træk fra Finder spurgte uden at sige hvorfor - et klik eller træk spørger, når det
//    under (start)punktet ikke kan udelukkes som en farlig knap. Nu siger spørgsmålet grunden, og den passer i ikonets 200 tegn.
const grundTekst = (fra) => spoerger.tekster().slice(fra).join('\n');
const passer = (t, re) => { const m = t.match(re); return !!m && (m[0] + ' If you allow it, this one action only.').length <= 200; };
vedRolle('', 'AXButton'); f = klikket(); spurgt = spoerger.gangeSpurgt(); let fra = spoerger.tekster().length;
await kald('computer_click', { app: 'com.apple.TextEdit', x: 100, y: 200 });
let t = grundTekst(fra);
check('28 et klik på en navnløs knap spørger og siger «has no name of its own and may be a button» (≤ 200 tegn)',
      klikket() === f && spoerger.gangeSpurgt() === spurgt + 1 && passer(t, /The element under that point has no name of its own and may be a button[^\n"]*?something\./), t.slice(0, 260));
vedRolle('Delete', 'AXButton'); f = klikket(); spurgt = spoerger.gangeSpurgt(); fra = spoerger.tekster().length;
await kald('computer_click', { app: 'com.apple.TextEdit', x: 100, y: 200 });
t = grundTekst(fra);
check('29 et klik på knappen «Delete» siger «Its name looks like it may delete» - ikke «no name»',
      klikket() === f && passer(t, /Its name looks like it may delete[^\n"]*?name\./) && !/has no name/.test(t), t.slice(0, 260));
vedRolle('', 'AXButton'); spurgt = spoerger.gangeSpurgt(); fra = spoerger.tekster().length;
await kald('computer_drag', { fromX: 100, fromY: 200, toX: 300, toY: 200 });
t = grundTekst(fra);
check('30 et træk fra en navnløs knap spørger og siger «the start of the drag has no name» (≤ 200 tegn)',
      spoerger.gangeSpurgt() === spurgt + 1 && passer(t, /The element under the start of the drag has no name of its own[^\n"]*?something\./) && !linjer().some(l => l.startsWith('drag ')), t.slice(0, 260));
// 31-32 (C3 review 8/12, BØR 1+2): et navnløst ikon INDE I knappen «Delete» begrundes med knappens navn, ikke «no name» -
//    og «Replace All» begrundes med en tekst, der naevner replace.
writeFileSync(AT, JSON.stringify({ ok: true, found: true, bundleId: 'com.apple.TextEdit', role: 'AXImage', title: '', window_number: 4242,
                                   control: { role: 'AXButton', title: 'Delete' } }));
f = klikket(); spurgt = spoerger.gangeSpurgt(); fra = spoerger.tekster().length;
await kald('computer_click', { app: 'com.apple.TextEdit', x: 100, y: 200 });
t = grundTekst(fra);
check('31 et navnløst ikon i knappen «Delete» spørger og siger «Its name looks like it may delete» - ikke «no name»',
      klikket() === f && spoerger.gangeSpurgt() === spurgt + 1 && passer(t, /Its name looks like it may delete[^\n"]*?name\./) && !/has no name/.test(t), t.slice(0, 260));
vedRolle('Replace All', 'AXButton'); f = klikket(); spurgt = spoerger.gangeSpurgt(); fra = spoerger.tekster().length;
await kald('computer_click', { app: 'com.apple.TextEdit', x: 100, y: 200 });
t = grundTekst(fra);
check('32 et klik på «Replace All» spørger, og grunden naevner replace (≤ 200 tegn)',
      klikket() === f && spoerger.gangeSpurgt() === spurgt + 1 && passer(t, /Its name looks like it[^\n"]*?\breplace\b[^\n"]*?name\./), t.slice(0, 260));
// 33-34 (C3-rest 8/12): AGENTENS svar på et klik på en navnløs knap siger grunden; computer_drag-beskrivelsen og dok-siden siger reglen.
vedRolle('', 'AXButton'); f = klikket();
const svar33 = await kald('computer_click', { app: 'com.apple.TextEdit', x: 100, y: 200 });
check('33 agentens svar på et klik på en navnløs knap siger «Why it needs the person\'s yes: The element under that point has no name of its own»',
      klikket() === f && /Why it needs the person's yes: The element under that point has no name of its own/.test(svar33)
        && !/computer_menus/.test(svar33), svar33.slice(0, 400));
const { TOOLS: VAERKTOEJ } = await import(join(ROOT, 'mcp-server/tools.js'));
const traek = (VAERKTOEJ.find(v => v.name === 'computer_drag') || {}).description || '';
const dok = readFileSync(join(ROOT, 'docs/tools.html'), 'utf8');
// 34 (P-træk-retter 21/12): sætningen i værktøjet og på dok-siden naevner PRÆCIS de roller, som `kanVaereKnap` i index.js lader spørge - tages ud
//    af koden, ikke skrevet af i testen. Kommer en rolle til eller væk i koden, bliver tjekket rødt, til ordlyden er rettet.
const kode = readFileSync(join(ROOT, 'mcp-server/index.js'), 'utf8');
const kv = kode.match(/function kanVaereKnap\(rolle\) \{\s*return !rolle \|\| \/\^AX\(([A-Za-z|]+)\)\$\/\.test\(String\(rolle\)\);\s*\}/);
const koderoller = kv ? kv[1].split('|') : [];
// Parentesen efter «could be a button» skal have ét led pr. rolle i koden, og hvert led skal nævne sin rolle (Button, Image, Unknown).
const naevner = (tekst, hvem) => {
  const m = tekst.match(new RegExp(`a drag that starts on an element that has no name of its own and could be a button \\(([^)]*)\\) asks ${hvem} every time, also in allow mode`));
  const led = m ? m[1].split(/,\s*(?:or\s+)?/) : [];
  return !!m && koderoller.length > 0 && led.length === koderoller.length
    && koderoller.every(r => led.some(x => x.toLowerCase().includes(r.toLowerCase())));
};
check('34 computer_drag siger reglen: et startpunkt uden eget navn, der kan være en knap (rollerne fra kanVaereKnap i koden), spørger hver gang, også i allow - i værktøjet og på dok-siden',
      naevner(traek, 'the person') && naevner(dok, 'you'), `roller i koden: ${koderoller.join('|') || 'ikke fundet'} - ${traek.slice(-330)}`);
// 35 (P-træk-retter 21/12): den anden halvdel af reglen - et navnløst startpunkt, der IKKE kan være en knap (sidens eget eksempel «a row
//    into a new position»), spørger ikke, og trækket når hjælperen. Uden dette tjek kunne «asks every time» igen blive sagt om dem alle.
vedRolle('', 'AXRow'); spurgt = spoerger.gangeSpurgt(); const trukket = () => linjer().filter(l => l.startsWith('drag ')).length; f = trukket();
await kald('computer_drag', { fromX: 100, fromY: 200, toX: 300, toY: 200 });
check('35 et træk fra et navnløst element, der ikke kan være en knap, spørger ikke og sendes', spoerger.gangeSpurgt() === spurgt && trukket() === f + 1,
      `spurgt ${spoerger.gangeSpurgt() - spurgt} gange, træk sendt ${trukket() - f} gange`);
srv.kill();
console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
