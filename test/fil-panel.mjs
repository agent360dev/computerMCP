// FIL-PANELET (NSOpenPanel / NSSavePanel) er sin EGEN proces - og en tast til vaerten rammer vaerten, ikke panelet.
//
// ⛔ HVORFOR DEN FINDES (C1, 8/12-2026, designnote OVERBLIK/c1c4/C1-design.md)
//    MAALT 30/9, 23/10 og 7/12: en agent der skulle vaelge en fil i Chromes upload-panel, sendte tastetryk med app=Chrome og ramte
//    Chrome selv (cmd+shift+g aabnede Chromes soegelinje). Ruten der virkede, var app=com.apple.appkit.xpc.openAndSavePanelService
//    (escape, pile, return) og tekst sat gennem vaerten. Svaret sagde den aldrig, saa hver chat maatte finde den paa ny.
//    Nu siger svaret ruten, naar en panel-proces staar i den appliste porten alligevel har hentet - og to smaa porte hoerer til:
//      G1  to eller flere panel-processer med samme id: en tast/tekst til id'et afvises (leveringen tager den FOERSTE)
//      G2  Return/Enter til panelet spoerger hver gang (aabn / gem / erstat kan ikke ses paa tasten)
//    Afsendelsesvagten for Chrome lempes IKKE: en Return til Chrome afvises stadig, og afvisningen faar ruten med.
//    (G3, «personen bruger vaerten», er ikke bygget: den skal foerst maales paa et aegte aabent panel.)
//
//    Rigtig server, FALSK ikon (svarer ja/nej efter `ikonSvar`) og FALSK hjaelper med scriptet appliste. Ingen skaerm, intet panel.
//    Hvert tjek maaler hvad der NAAEDE hjaelperen: ingen `key` naar afvist eller afslaaet, praecis én `key ... --app =<id>` naar tilladt.
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lavFalskHjaelper, lavFalskSpoerger } from './falsk-hjaelper.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };

const STATE = mkdtempSync(join(tmpdir(), 'cmcp-filpanel-'));
const HJ = lavFalskHjaelper('cmcp-filpanel');
const SP = lavFalskSpoerger('ja', 'cmcp-filpanel-sp');

const PANEL = 'com.apple.appkit.xpc.openAndSavePanelService';
const CHROME_ID = 'com.google.Chrome';
const GRUND = 'Return in a file panel opens the highlighted file or saves, and can replace an existing file - which one cannot be told from the key.';
const HALE = ' If you allow it, this one action only.';
const TYPE_GRUND = 'A line break typed into a file panel presses Return, which opens the highlighted file or saves, and can replace an existing file.';
const FINDER = { name: 'Finder', bundleId: 'com.apple.finder', pid: 501, active: true };
const CHROME = { name: 'Google Chrome', bundleId: CHROME_ID, pid: 502, active: false };
const TJENESTE_A = { name: 'Open and Save Panel Service (Google Chrome)', bundleId: PANEL, pid: 611, active: false };
const TJENESTE_B = { name: 'Open and Save Panel Service (Safari)', bundleId: PANEL, pid: 612, active: false };
const LISTE_A = { apps: [FINDER, CHROME, TJENESTE_A] };               // Chrome + ét panel
const LISTE_B = { apps: [FINDER, CHROME] };                            // intet panel
const LISTE_C = { apps: [FINDER, CHROME, TJENESTE_A, TJENESTE_B] };   // to paneler med samme id
const UTITLET = { window: '', headings: [], field: {} };               // et vindue hvis titel ikke kan laeses (et ark over Chrome)
const SIDE = { window: 'Upload - Google Chrome', headings: [], field: {} };
const svar = (liste, ekstra = {}) => HJ.saetSvar({ apps: liste, samtale: SIDE, key: { took_screen: false }, type: { took_screen: false, method: 'keystrokes' }, ...ekstra });
svar(LISTE_A);

// Det falske ikon: svarer efter `ikonSvar`.
let ikonSvar = 'nej';
const spurgt = [];
await new Promise(res => createServer(sock => {
  let buf = '';
  sock.on('data', d => {
    buf += d; const i = buf.indexOf('\n'); if (i < 0) return;
    const q = JSON.parse(buf.slice(0, i)); spurgt.push(q);
    const m = ikonSvar === 'ja' ? { ok: true, verified: 'owner' } : { ok: true, verified: 'none' };
    sock.write(JSON.stringify({ nonce: q.nonce, ...m }) + '\n');
  });
  sock.on('error', () => {});
}).listen(join(STATE, 'ikon.sock'), res));

const srv = spawn('node', [join(ROOT, 'mcp-server', 'index.js')], {
  env: { ...process.env, CMCP_STATE_DIR: STATE, CMCP_MODE: 'allow', CMCP_HELPER: HJ.sti, CMCP_ASK_TIMEOUT: '3',
         CMCP_STATUS_IKON: '0', CMCP_OSASCRIPT: SP.sti, CMCP_BACKGROUND: '1', CMCP_WAIT_SEK: '0' },
  stdio: ['pipe', 'pipe', 'pipe'] });
let buf = ''; const v = new Map(); let n = 0;
srv.stdout.on('data', d => { buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1);
    try { const m = JSON.parse(l); v.get(m.id)?.(m); v.delete(m.id); } catch {} } });
const rpc = (method, params = {}) => new Promise((res, rej) => { const id = ++n; v.set(id, res);
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  setTimeout(() => rej(new Error('timeout ' + method)), 30000); });
const kald = async (name, args) => { const r = await rpc('tools/call', { name, arguments: args });
  return { fejl: !!r.result?.isError, tekst: r.result?.content?.[0]?.text || JSON.stringify(r.error || {}) }; };

// Hvad naaede hjaelperen? `key`-kald med deres combo og det bundne maal (`--app =<id>`).
const keys = () => HJ.kald().filter(k => k.argv[0] === 'key')
  .map(k => ({ combo: k.argv[k.argv.indexOf('--combo') + 1], app: k.argv[k.argv.indexOf('--app') + 1] }));
const typer = () => HJ.kald().filter(k => k.argv[0] === 'type').length;
const HINT_RE = /A file open\/save panel runs in its own process/;

try {
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fil-panel', version: '1' } });
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  // F1: escape til Chrome, med et panel i listen: leveret til CHROME (ingen omdirigering), og svaret siger ruten.
  svar(LISTE_A); ikonSvar = 'nej';
  let k0 = keys().length, q0 = spurgt.length;
  const f1 = await kald('computer_key', { app: 'Google Chrome', combo: 'escape' });
  const k1 = keys().slice(k0);
  check('F1 escape til Chrome med et panel i listen: leveret til Chrome - ikke omdirigeret - uden at spoerge',
        !f1.fejl && k1.length === 1 && k1[0].combo === 'escape' && k1[0].app === `=${CHROME_ID}` && spurgt.length === q0,
        JSON.stringify(k1) + ' ' + f1.tekst.slice(0, 80));
  check('F1 ...og svaret nævner panelets id, at tasten gik til Google Chrome selv, og ruten (app=<id>)',
        HINT_RE.test(f1.tekst) && f1.tekst.includes(`(${PANEL})`) && /Keys sent to Google Chrome go to Google Chrome itself, not to the panel\./.test(f1.tekst)
        && /Set text through Google Chrome \(computer_find, computer_set_value on the panel's field\)\./.test(f1.tekst)
        && f1.tekst.includes(`Send keys to the panel with app=${PANEL} (escape, arrows, return - return asks first).`), f1.tekst.slice(0, 200));
  check('F1 ...og påstår intet umålt: hverken cmd+shift+g eller type til panelet', !/cmd\+shift\+g|computer_type/i.test(f1.tekst), f1.tekst.slice(0, 120));

  // F2: samme kald, uden panel i listen: INTET hint (ingen falsk note) - men den almindelige note er der.
  svar(LISTE_B); k0 = keys().length;
  const f2 = await kald('computer_key', { app: 'Google Chrome', combo: 'escape' });
  check('F2 uden panel i listen: tasten leveres til Chrome, og svaret har intet hint', !f2.fejl && keys().length === k0 + 1
        && /The pointer stayed where the person left it/.test(f2.tekst) && !HINT_RE.test(f2.tekst) && !f2.tekst.includes(PANEL), f2.tekst.slice(0, 160));

  // F3: Return til panelet spoerger - med grundteksten - og et nej leverer INTET.
  svar(LISTE_A); ikonSvar = 'nej'; k0 = keys().length; q0 = spurgt.length;
  const f3 = await kald('computer_key', { app: PANEL, combo: 'return' });
  const q3 = spurgt[q0];
  check('F3 Return til panelet spoerger, og et nej leverer intet: ingen `key` naaede hjaelperen', f3.fejl && spurgt.length === q0 + 1 && keys().length === k0,
        `${spurgt.length - q0} spoergsmaal, ${keys().length - k0} key, ${f3.tekst.slice(0, 80)}`);
  check('F3 ...spoergsmaalet nævner Return og panelets id, og siger den ægte grund', /return/i.test(q3?.text || '') && q3?.target === PANEL
        && (q3?.scope || '').startsWith(GRUND), JSON.stringify(q3?.scope));
  check('F3 ...og AGENTENS svar siger samme grund (C1-C3-resten 8/12)', f3.tekst.includes(`Why it needs the person's yes: ${GRUND}`), f3.tekst.slice(0, 300));
  check('F3 ...hele grunden + «If you allow it, this one action only.» passer i ikonets 200 tegn (godkend.js kort)',
        q3?.scope === GRUND + HALE && (q3?.scope || '').length <= 200, `${(q3?.scope || '').length} tegn`);
  // F3b: ogsaa Enter og Return med modifikator spoerger (hjaelperen tager imod «enter» og «shift+return»).
  for (const combo of ['enter', 'shift+return', 'cmd+enter']) {
    k0 = keys().length; q0 = spurgt.length;
    const r = await kald('computer_key', { app: PANEL, combo });
    check(`F3b «${combo}» til panelet spoerger ogsaa, og uden ja leveres intet`, r.fejl && spurgt.length === q0 + 1 && keys().length === k0,
          `${spurgt.length - q0} spoergsmaal, ${keys().length - k0} key`);
  }

  // F4: samme Return, men ikonet svarer ja: PRAECIS én `key ... --app =<id>`.
  ikonSvar = 'ja'; k0 = keys().length; q0 = spurgt.length;
  const f4 = await kald('computer_key', { app: PANEL, combo: 'return' });
  const k4 = keys().slice(k0);
  check('F4 Return til panelet med ja: præcis én `key return --app =<panelets id>`', !f4.fejl && spurgt.length === q0 + 1
        && k4.length === 1 && k4[0].combo === 'return' && k4[0].app === `=${PANEL}`, JSON.stringify(k4) + ' ' + f4.tekst.slice(0, 80));

  // F5: navigation spoerger ikke. Og når panelet SELV er målet, er der ingen vært at pege fra: intet hint.
  ikonSvar = 'nej';
  for (const combo of ['right', 'escape', 'cmd+shift+g']) {
    k0 = keys().length; q0 = spurgt.length;
    const r = await kald('computer_key', { app: PANEL, combo });
    const kk = keys().slice(k0);
    check(`F5 «${combo}» til panelet leveres uden at spoerge`, !r.fejl && spurgt.length === q0 && kk.length === 1 && kk[0].combo === combo && kk[0].app === `=${PANEL}`,
          JSON.stringify(kk) + ' ' + r.tekst.slice(0, 80));
    check(`F5 ...og svaret til panelet selv har ikke «Keys sent to ... go to ... itself»-hintet`, !HINT_RE.test(r.tekst), r.tekst.slice(0, 120));
  }

  // F6: cmd+delete til panelet spoerger stadig (den eksisterende vagt, med sin egen grund) - regressionsvagt.
  k0 = keys().length; q0 = spurgt.length;
  const f6 = await kald('computer_key', { app: PANEL, combo: 'cmd+delete' });
  check('F6 cmd+delete til panelet spoerger (eksisterende vagt), og uden ja leveres intet', f6.fejl && spurgt.length === q0 + 1 && keys().length === k0
        && !(spurgt[q0]?.scope || '').startsWith(GRUND), `${spurgt.length - q0} spoergsmaal, ${keys().length - k0} key`);
  check('F6 ...og agentens svar har ingen «Why it needs»-linje (kun menu, knap og fil-panel faar den)', !/Why it needs/.test(f6.tekst), f6.tekst.slice(0, 200));

  // F7: to panel-processer med samme id: en tast og en tekst til id'et afvises, med begge navne, uden spoergsmaal og uden at noget leveres.
  svar(LISTE_C); ikonSvar = 'ja'; k0 = keys().length; q0 = spurgt.length; const t0 = typer();
  const f7 = await kald('computer_key', { app: PANEL, combo: 'escape' });
  check('F7 to panel-processer med samme id: escape til id\'et afvises, begge navne i svaret, intet leveret, ingen spurgt',
        f7.fejl && /^Refused:/.test(f7.tekst) && f7.tekst.includes(TJENESTE_A.name) && f7.tekst.includes(TJENESTE_B.name)
        && keys().length === k0 && spurgt.length === q0, `${keys().length - k0} key · ${f7.tekst.slice(0, 160)}`);
  const f7t = await kald('computer_type', { app: PANEL, text: 'x' });
  check('F7 ...det samme gaelder tekst (computer_type): afvist, intet skrevet', f7t.fejl && f7t.tekst.includes(TJENESTE_A.name) && f7t.tekst.includes(TJENESTE_B.name)
        && typer() === t0 && spurgt.length === q0, `${typer() - t0} type · ${f7t.tekst.slice(0, 100)}`);
  k0 = keys().length;
  const f7c = await kald('computer_key', { app: 'Google Chrome', combo: 'escape' });
  check('F7c ...men en tast til Chrome rammer ikke porten: leveret, med hintet', !f7c.fejl && keys().length === k0 + 1 && HINT_RE.test(f7c.tekst), f7c.tekst.slice(0, 120));

  // F8: Return til Chrome, panel i listen, vinduets titel kan ikke laeses: afsendelsesvagten afviser STADIG - og afvisningen har ruten.
  svar(LISTE_A, { samtale: UTITLET }); ikonSvar = 'ja'; k0 = keys().length; q0 = spurgt.length;
  const f8 = await kald('computer_key', { app: 'Google Chrome', combo: 'return' });
  check('F8 Return til Chrome med et panel over: stadig afvist af afsendelsesvagten (ikke lempet), intet leveret, ingen spurgt',
        f8.fejl && /could not be read from the screen/.test(f8.tekst) && keys().length === k0 && spurgt.length === q0, `${keys().length - k0} key · ${f8.tekst.slice(0, 120)}`);
  check('F8 ...og afvisningen peger paa ruten: panelets id, og at Return dér spoerger', HINT_RE.test(f8.tekst) && f8.tekst.includes(`app=${PANEL} (escape, arrows, return - return asks first)`),
        f8.tekst.slice(0, 260));

  // F9 (C1 review 8/12): et linjeskift i computer_type til panelet er ogsaa Return - det spoerger med sin egen grund, og uden ja skrives
  //    intet. Tekst uden linjeskift spoerger ikke.
  svar(LISTE_A); ikonSvar = 'nej';
  for (const tekst of ['rapport.pdf\n', 'a\rb']) {
    const t9 = typer(); q0 = spurgt.length;
    const r = await kald('computer_type', { app: PANEL, text: tekst });
    check(`F9 ${JSON.stringify(tekst)} til panelet spoerger, og et nej skriver intet`, r.fejl && spurgt.length === q0 + 1 && typer() === t9,
          `${spurgt.length - q0} spoergsmaal, ${typer() - t9} type, ${r.tekst.slice(0, 80)}`);
    check(`F9 ...grunden er linjeskiftets egen og passer i ikonets 200 tegn`, spurgt[q0]?.scope === TYPE_GRUND + HALE && spurgt[q0].scope.length <= 200,
          JSON.stringify(spurgt[q0]?.scope));
  }
  { const t9 = typer(); q0 = spurgt.length;
    const r = await kald('computer_type', { app: PANEL, text: 'rapport.pdf' });
    check('F9b tekst uden linjeskift til panelet skrives uden at spoerge', !r.fejl && spurgt.length === q0 && typer() === t9 + 1,
          `${spurgt.length - q0} spoergsmaal, ${typer() - t9} type, ${r.tekst.slice(0, 120)}`); }

  check('ingen dialog blev rejst i hele proeven', SP.gangeSpurgt() === 0, `${SP.gangeSpurgt()}`);
} finally {
  srv.kill();
}
console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
