// S1 (review a, spor P): en HØJ-alarm må ikke gå tabt, når activity.jsonl roterer.
//
// state.js omdøber activity.jsonl til activity.jsonl.1 ved loftet, og den nye fil får en ny inode. Monitoren (monitor.js readNew)
// husker (inode, offset) af den fil, den læste sidst. Linjer skrevet efter dens sidste læsning og før rotationen står nu i .1 -
// og blev før rettelsen aldrig vurderet: STOP, tamper, refresh-reuse og unsigned-loosening vistes hverken i panelet eller som besked.
//
// Hvad prøven måler (alt i et eget tmp-træ; ingen af ejerens filer røres; CMCP_MONITOR_NOTIFY=0, så ingen besked vises):
//   1. Én rotation, STOP-linjen ligger i .1: monitoren rejser HIGH «stop», og hver ordinær linje (i .1 efter mærket og i den nye fil)
//      læses præcis én gang - en kørsel bagefter læser intet og rejser intet igen.
//   2. Én rotation, de tre andre HØJE regler ligger i .1: tamper, unsigned-loosening og refresh-reuse rejses alle tre.
//   3. Mærket blev sat, mens filen ikke fandtes (første kørsel, ingen log endnu): STOP i .1 efter rotationen rejses stadig.
//   4. Modprøven til 3: en .1 der fandtes FØR mærket (en gammel, allerede læst log) læses ikke igen, når den nye fil dukker op.
//   5. Dobbelt rotation mellem to læsninger: linjerne i den ældste fil er væk fra disken og kan ikke vurderes (Senere-punkt). Prøven
//      påstår kun, at monitoren ikke kaster og vurderer den nyeste fil - den påstår intet om de tabte linjer.
//   6. 22/12 (SR5, SENERE 68): to rotationer mellem to læsninger - .1 (skrevet efter mærket) vurderes, og linjerne fra den mærkede fil,
//      der er væk fra disken, meldes som advarslen «log-gap» med deres antal. Tre rotationer og et mærke sat uden en log ligeså.
//      6e: findes der ingen log endnu, melder gentagne kørsler intet hul. 6f: læser monitoren mellem omdøbningen og den første nye
//      linje, beholdes mærket, så en ulæst STOP i .1 rejses ved næste kørsel - og præcis én gang.
//   7. 22/12 (SR5, L4): 60 ukvitterede HØJE fylder ikke listen så meget, at en ny MIDDEL holdes ude af alerts.json.
//   8. 22/12 (SR5, L10): Remote genstartet lige efter en rotation husker taint fra .1.
//
// Kør: node test/aktivitet-rotation.mjs    Exit 0 = grøn, 1 = rød («RØD: ...»-linjer), 2 = opsætning. Kun Node's egne moduler, intet net.

import { mkdtempSync, realpathSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let BASE;
try {
  const TMP = realpathSync(tmpdir());
  if (TMP.includes('/.local/state/computer-mcp')) { console.error(`OPSAETNING: TMPDIR ${TMP} ligger i den levende tilstandsmappe`); process.exit(2); }
  BASE = realpathSync(mkdtempSync(join(TMP, 'aktivitet-rotation-')));
} catch (e) { console.error(`OPSAETNING: kan ikke oprette tmp-mappe: ${e.message}`); process.exit(2); }
process.on('exit', () => { try { rmSync(BASE, { recursive: true, force: true }); } catch { /* ryddes af styresystemet */ } });

const REMOTE = join(BASE, 'remote'), STATE = join(BASE, 'state'), HOME = join(BASE, 'home');
for (const d of [REMOTE, STATE, HOME]) mkdirSync(d, { recursive: true });
// Alt der lander et sted ud fra miljøet, lander i BASE - før noget modul hentes.
process.env.HOME = HOME;
process.env.CMCP_REMOTE_DIR = REMOTE;
process.env.CMCP_STATE_DIR = STATE;
process.env.CMCP_MONITOR_NOTIFY = '0';
delete process.env.CMCP_VIA;
process.env.CMCP_ACTIVITY_MAX_BYTES = '4096';   // lille loft: en rotation kræver en snes linjer, ikke 5 MiB

let ST, MON;
try {
  ST = await import(pathToFileURL(join(ROOT, 'mcp-server', 'remote', 'state.js')).href);
  MON = await import(pathToFileURL(join(ROOT, 'mcp-server', 'remote', 'monitor.js')).href);
} catch (e) { console.error(`OPSAETNING: et modul kunne ikke hentes: ${e?.stack || e}`); process.exit(2); }

const fails = [];
const check = (label, cond, detail = '') => {
  const ok = !!cond;
  console.log(`${ok ? 'OK  ' : 'RØD: '}${label}${detail !== '' && detail != null ? ' - ' + String(detail).slice(0, 300) : ''}`);
  if (!ok) fails.push(label);
  return ok;
};
const section = async (navn, fn) => {
  try { await fn(); } catch (e) { check(`${navn}: kørte uden at kaste`, false, String(e?.stack || e).split('\n').slice(0, 3).join(' | ')); }
};

const ACT = ST.PATHS.activity, ONE = ACT + '.1';
const text = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const nLines = (s) => s.split('\n').filter(l => l.trim()).length;
const ino = (p) => { try { return statSync(p).ino; } catch { return null; } };
const rules = (r) => (r.new || []).map(a => `${a.severity}:${a.rule}`).sort();

// Hvert tilfælde starter uden logfiler og uden monitor-tilstand.
const reset = () => {
  for (const f of readdirSync(REMOTE)) if (/^(activity\.jsonl(\.\d+)?|monitor-state\.json|alerts\.jsonl?|alerts-ack\.json)$/.test(f)) rmSync(join(REMOTE, f), { force: true });
};
const filler = (i) => ({ tool: 'start', outcome: 'ok', detail: `fyld ${i} ${'f'.repeat(80)}` });
/// Skriv fyldlinjer, til activity.jsonl er roteret (ny inode og en .1) - højst én rotation af gangen.
const rotate = (s, fra) => {
  const forste = ino(ACT);
  for (let i = 0; i < 400; i++) {
    s.activity(filler(fra + i));
    if (existsSync(ONE) && ino(ACT) !== forste) return fra + i + 1;
  }
  return -1;
};

// ---------- 1. én rotation: STOP-linjen ligger i .1 ----------
await section('1 stop i .1', async () => {
  reset();
  const s = new ST.Status({});
  s.activity({ tool: 'start', outcome: 'ok', detail: 'før mærket' });
  const gammel = ino(ACT);
  const m0 = MON.runOnce({ now: Date.now(), live: [] });
  check('1 første kørsel sætter blot mærket (loggen findes, ingen alarm)', m0.baseline === true && m0.new.length === 0);
  const mark = statSync(ACT).size;
  s.activity({ tool: 'STOP', outcome: 'ok', detail: 'emergency stop pressed' });
  const n = rotate(s, 0);
  s.activity(filler(900)); s.activity(filler(901));
  check('1 forudsætning: loggen roterede én gang - .1 har den gamle inode, og STOP-linjen står i .1 og ikke i den nye fil',
    n > 0 && ino(ONE) === gammel && ino(ACT) !== gammel && /"tool":"STOP"/.test(text(ONE)) && !/"tool":"STOP"/.test(text(ACT)) && !existsSync(ONE.replace(/\.1$/, '.2')),
    `rotate=${n} .1ino=${ino(ONE)} gammel=${gammel} ny=${ino(ACT)}`);
  const forventet = nLines(readFileSync(ONE).subarray(mark).toString('utf8')) + nLines(text(ACT));
  const r1 = MON.runOnce({ now: Date.now(), live: [] });
  check('1 STOP-linjen i .1 giver en HØJ «stop»-alarm', rules(r1).includes('HIGH:stop'), JSON.stringify(rules(r1)));
  check('1 hver ordinær linje (resten af .1 efter mærket + hele den nye fil) er læst præcis én gang', r1.read?.activity === forventet, `læst ${r1.read?.activity}, forventet ${forventet}`);
  check('1 alarmen står i alerts.json (det panelet og security_alerts læser)', MON.readAlerts().alerts.some(a => a.rule === 'stop' && a.severity === 'HIGH'));
  const r2 = MON.runOnce({ now: Date.now() + 1000, live: [] });
  check('1 en kørsel bagefter læser intet og rejser intet igen', r2.read?.activity === 0 && r2.new.length === 0 && r2.updated.length === 0, JSON.stringify(r2.read));
});

// ---------- 2. én rotation: de tre andre HØJE regler ligger i .1 ----------
await section('2 de andre HØJE regler i .1', async () => {
  reset();
  const s = new ST.Status({});
  s.activity({ tool: 'start', outcome: 'ok', detail: 'før mærket' });
  MON.runOnce({ now: Date.now(), live: [] });
  s.activity({ client: 'ChatGPT', tool: 'terminal_run', outcome: 'refused', detail: 'refused: aimed at the remote access controls (own controls)' });
  s.error('control', 'unsigned change ignored');
  s.error('oauth', 'refresh token reused');
  const n = rotate(s, 1000);
  s.activity(filler(1900));
  check('2 forudsætning: de tre linjer står i .1 og ikke i den nye fil', n > 0 && /own controls/.test(text(ONE)) && /unsigned change ignored/.test(text(ONE)) && /reused/.test(text(ONE)) && !/own controls|unsigned change|reused/.test(text(ACT)));
  const r = MON.runOnce({ now: Date.now(), live: [] });
  const got = rules(r);
  check('2 tamper, unsigned-loosening og refresh-reuse rejses alle tre', ['HIGH:tamper', 'HIGH:unsigned-loosening', 'HIGH:refresh-reuse'].every(x => got.includes(x)), JSON.stringify(got));
});

// ---------- 3. mærket blev sat, mens loggen ikke fandtes ----------
await section('3 mærke uden log', async () => {
  reset();
  const m0 = MON.runOnce({ now: Date.now(), live: [] });
  check('3 forudsætning: første kørsel uden en log sætter blot mærket', m0.baseline === true && !existsSync(ACT));
  const s = new ST.Status({});
  s.activity({ tool: 'STOP', outcome: 'ok', detail: 'emergency stop pressed' });
  const n = rotate(s, 2000);
  s.activity(filler(2900));
  check('3 forudsætning: STOP-linjen står i .1 efter rotationen', n > 0 && /"tool":"STOP"/.test(text(ONE)) && !/"tool":"STOP"/.test(text(ACT)));
  const r = MON.runOnce({ now: Date.now(), live: [] });
  check('3 STOP-linjen i .1 giver en HØJ «stop»-alarm, også når mærket blev sat uden en log', rules(r).includes('HIGH:stop'), JSON.stringify(rules(r)));
});

// ---------- 4. modprøve: en .1 der fandtes før mærket læses ikke igen ----------
await section('4 gammel .1 læses ikke igen', async () => {
  reset();
  writeFileSync(ONE, JSON.stringify({ at: 1, tool: 'STOP', outcome: 'ok', detail: 'emergency stop pressed (gammel, allerede læst)' }) + '\n', { mode: 0o600 });
  const m0 = MON.runOnce({ now: Date.now(), live: [] });
  check('4 forudsætning: mærket sat med en .1 men uden en aktiv log', m0.baseline === true && existsSync(ONE) && !existsSync(ACT));
  const s = new ST.Status({});
  s.activity({ client: 'ChatGPT', tool: 'terminal_run', outcome: 'ok', detail: 'sudo ls · 0.1 s' });
  const r = MON.runOnce({ now: Date.now(), live: [] });
  check('4 den gamle STOP-linje i .1 rejses ikke igen', !rules(r).includes('HIGH:stop'), JSON.stringify(rules(r)));
  check('4 den nye linje i den aktive log læses stadig', r.new.some(a => a.summary === 'Risky terminal command: sudo') && r.read?.activity === 1, JSON.stringify(r.read));
});

// ---------- 5. dobbelt rotation: kun «kaster ikke og vurderer den nyeste fil» ----------
await section('5 dobbelt rotation', async () => {
  reset();
  const s = new ST.Status({});
  s.activity({ tool: 'start', outcome: 'ok', detail: 'før mærket' });
  MON.runOnce({ now: Date.now(), live: [] });
  const a = rotate(s, 3000);
  const b = rotate(s, 4000);
  s.activity({ client: 'ChatGPT', tool: 'terminal_run', outcome: 'ok', detail: 'launchctl list · 0.1 s' });
  check('5 forudsætning: loggen roterede to gange mellem to læsninger (den ældste fil er væk fra disken)', a > 0 && b > 0 && existsSync(ONE) && !existsSync(ONE.replace(/\.1$/, '.2')));
  let r = null, kastede = '';
  try { r = MON.runOnce({ now: Date.now(), live: [] }); } catch (e) { kastede = String(e?.message || e); }
  check('5 monitoren kaster ikke og vurderer den nyeste fil', r !== null && r.new.some(x => x.summary === 'Risky terminal command: launchctl'), kastede || JSON.stringify(rules(r || {})));
});

// ---------- 6. to (og tre) rotationer mellem to læsninger: intet tabes uden at det siges ----------
const gaps = (r) => (r.new || []).filter(a => a.rule === 'log-gap');
const tal = (r) => gaps(r).map(a => Number(/^(\d+) /.exec(a.summary)?.[1]));
await section('6a to rotationer', async () => {
  reset();
  const s = new ST.Status({});
  s.activity({ tool: 'start', outcome: 'ok', detail: 'før mærket' });
  MON.runOnce({ now: Date.now(), live: [] });
  const vedMaerket = nLines(text(ACT));
  s.activity({ tool: 'STOP', outcome: 'ok', detail: 'emergency stop pressed' });
  const a = rotate(s, 5000);
  const tabt = nLines(text(ONE)) - vedMaerket;                              // resten af den mærkede fil: væk efter næste rotation
  s.activity({ client: 'ChatGPT', tool: 'terminal_run', outcome: 'refused', detail: 'refused: aimed at the remote access controls (own controls)' });
  const b = rotate(s, 6000);
  check('6a forudsætning: to rotationer, tamper-linjen står i .1, STOP-linjen er væk fra disken',
    a > 0 && b > 0 && tabt > 0 && /own controls/.test(text(ONE)) && !/"tool":"STOP"/.test(text(ONE) + text(ACT)), `tabt=${tabt}`);
  const r = MON.runOnce({ now: Date.now(), live: [] });
  check('6a linjen i .1 (den mellemste fil) vurderes: HØJ «tamper»', rules(r).includes('HIGH:tamper'), JSON.stringify(rules(r)));
  check('6a hullet meldes som én MIDDEL «log-gap» med antallet af tabte linjer', gaps(r).length === 1 && gaps(r)[0].severity === 'MEDIUM' && tal(r)[0] === tabt,
    `${JSON.stringify(gaps(r).map(x => x.summary))} forventet ${tabt}`);
  const r2 = MON.runOnce({ now: Date.now() + 1000, live: [] });
  check('6a en kørsel bagefter læser intet og melder intet hul igen', r2.read?.activity === 0 && gaps(r2).length === 0, JSON.stringify(r2.read));
});

await section('6b tre rotationer', async () => {
  reset();
  const s = new ST.Status({});
  s.activity({ tool: 'start', outcome: 'ok', detail: 'før mærket' });
  MON.runOnce({ now: Date.now(), live: [] });
  const vedMaerket = nLines(text(ACT));
  rotate(s, 7000); const f0 = nLines(text(ONE));
  rotate(s, 8000); const f1 = nLines(text(ONE));
  rotate(s, 9000);
  const r = MON.runOnce({ now: Date.now(), live: [] });
  check('6b resten af den mærkede fil og hele den næste tælles med', gaps(r).length === 1 && tal(r)[0] === f0 - vedMaerket + f1, `${JSON.stringify(tal(r))} forventet ${f0 - vedMaerket + f1}`);
});

await section('6c mærke uden log, to rotationer', async () => {
  reset();
  MON.runOnce({ now: Date.now(), live: [] });
  const s = new ST.Status({});
  rotate(s, 10000); const f0 = nLines(text(ONE));
  rotate(s, 11000);
  const r = MON.runOnce({ now: Date.now(), live: [] });
  check('6c hele den første fil efter mærket meldes som tabt', gaps(r).length === 1 && tal(r)[0] === f0, `${JSON.stringify(tal(r))} forventet ${f0}`);
});

await section('6d én rotation er intet hul', async () => {
  reset();
  const s = new ST.Status({});
  s.activity({ tool: 'start', outcome: 'ok', detail: 'før mærket' });
  MON.runOnce({ now: Date.now(), live: [] });
  rotate(s, 12000);
  const r = MON.runOnce({ now: Date.now(), live: [] });
  check('6d ingen «log-gap» efter én rotation', r.read?.activity > 0 && gaps(r).length === 0, JSON.stringify(rules(r)));
});

await section('6e ingen log endnu', async () => {
  reset();
  const rs = [0, 1000, 2000].map(d => MON.runOnce({ now: Date.now() + d, live: [] }));
  check('6e forudsætning: der er ingen log', !existsSync(ACT) && !existsSync(ONE) && rs[0].baseline === true);
  check('6e tre kørsler uden en log melder intet', rs.every(r => r.new.length === 0) && MON.readAlerts().alerts.length === 0, JSON.stringify(rs.map(rules)));
});

await section('6f læst mellem omdøbning og ny fil', async () => {
  reset();
  const s = new ST.Status({});
  s.activity({ tool: 'start', outcome: 'ok', detail: 'før mærket' });
  MON.runOnce({ now: Date.now(), live: [] });
  s.activity({ tool: 'STOP', outcome: 'ok', detail: 'emergency stop pressed' });
  renameSync(ACT, ONE);                                                     // state.js har omdøbt, men endnu ikke skrevet den næste linje
  const r1 = MON.runOnce({ now: Date.now() + 1000, live: [] });
  const r2 = MON.runOnce({ now: Date.now() + 2000, live: [] });
  s.activity(filler(14000));
  check('6f forudsætning: STOP står i .1, og den nye fil findes først nu', /"tool":"STOP"/.test(text(ONE)) && nLines(text(ACT)) === 1);
  const r3 = MON.runOnce({ now: Date.now() + 3000, live: [] });
  const r4 = MON.runOnce({ now: Date.now() + 4000, live: [] });
  const alle = [r1, r2, r3, r4];
  check('6f STOP-linjen i .1 rejses præcis én gang', alle.flatMap(rules).filter(x => x === 'HIGH:stop').length === 1, JSON.stringify(alle.map(rules)));
  check('6f der meldes intet hul', alle.every(r => gaps(r).length === 0), JSON.stringify(alle.map(rules)));
  check('6f næste kørsel læser intet igen', r4.read?.activity === 0, JSON.stringify(r4.read));
});

// ---------- 7. L4: en ny MIDDEL kommer med, også når HØJE fylder listen ----------
await section('7 MIDDEL bag 60 HØJE', async () => {
  reset();
  const s = new ST.Status({});
  s.activity({ tool: 'start', outcome: 'ok', detail: 'før mærket' });
  MON.runOnce({ now: Date.now(), live: [] });
  const par = Array.from({ length: 60 }, (_, i) => { const sid = `l4${String(i).padStart(6, '0')}-aaaa-4bbb-8ccc-000000000001`;
    return [{ pid: 50000 + i * 2, sessionId: sid, name: `a${i}` }, { pid: 50001 + i * 2, sessionId: sid, name: `b${i}` }]; }).flat();
  const r0 = MON.runOnce({ now: Date.now(), live: par });
  check('7 forudsætning: 60 HØJE alarmer', r0.new.filter(a => a.severity === 'HIGH').length === 60);
  s.activity({ client: 'ChatGPT', tool: 'terminal_run', outcome: 'ok', detail: 'sudo ls · 0.1 s' });
  const r = MON.runOnce({ now: Date.now() + 1000, live: [] });
  const list = MON.readAlerts().alerts;
  check('7 den nye MIDDEL står i alerts.json, listen holder stadig 50, resten er HØJE', r.new.some(a => a.severity === 'MEDIUM')
    && list.some(a => a.summary === 'Risky terminal command: sudo') && list.length === 50 && list.filter(a => a.severity === 'HIGH').length === 49, `${list.length} / ${list.filter(a => a.severity === 'HIGH').length} HØJ`);
  MON.runOnce({ now: Date.now() + 2000, live: [] });
  check('7 den står der også efter næste kørsel', MON.readAlerts().alerts.some(a => a.summary === 'Risky terminal command: sudo'));
});

// ---------- 8. L10: taint efter en rotation og en genstart ----------
await section('8 taint efter rotation', async () => {
  reset();
  rmSync(join(REMOTE, 'taint.json'), { force: true });
  const { RemoteTools } = await import(pathToFileURL(join(ROOT, 'mcp-server', 'remote', 'tools.js')).href);
  const rt = () => new RemoteTools({});
  const navn = 'project_read_file';
  check('8 forudsætning: værktøjet er en taint-kilde', rt().isTaintSource(navn));
  const s = new ST.Status({});
  s.activity({ client: 'ChatGPT', clientId: 'c_taint', tool: navn, outcome: 'ok', detail: 'læst', argBytes: 2 });
  check('8 forudsætning: rotationen flyttede taint-linjen til .1', rotate(s, 13000) > 0 && /c_taint/.test(text(ONE)) && !/c_taint/.test(text(ACT)));
  const t = rt().taintOf('c_taint');
  check('8 en genstartet Remote husker taint fra .1', t?.tool === navn, JSON.stringify(t));
});

console.log(fails.length ? `\nRØD: ${fails.length} punkt(er) - ${fails.join(' | ')}` : '\nALT GRØNT');
process.exit(fails.length ? 1 : 0);
