// A1 (D11): kaldene frem og tilbage tælles og gemmes - med et loft.
//
// Hvad prøven måler (kun D11's egen leverance; ingen anden dels fil kræves):
//   1. activity.jsonl har et loft og en rotation: ved loftet omdøbes filen til activity.jsonl.1 (én gammel fil, aldrig .2),
//      en ny begynder, og begge filer er 0600. En allerede for stor fil (målt 17 MB) roteres ved næste linje.
//   2. Hvert kald i activity-loggen bærer svarets størrelse (resBytes) ved siden af argBytes, og kun størrelsen - aldrig svaret.
//      Rækkerne i status.json "recent" (som panelets Alle kald-fane læser) bærer ms, argBytes og resBytes.
//   3. Tællerne: lokale kald (stdio, auditloggen) i usage-local.json, Remote-kald i usage-remote.json - kun tal og datoer.
//      Flere auditposter for ét kald (samme kalds-id) tæller ét kald; afviste og fejlede kald og livscykluslinjer tæller ikke;
//      en server startet af Remote (CMCP_VIA=remote) tæller ikke selv (Remote tæller kaldet), og dens auditlinjer siger via:'remote'.
//   4. Auditkæden holder stadig, og monitoren læser videre efter en rotation (regressionstjek af monitor.js, som ikke ændres).
//
// Rød = exit 1 med «RØD: ...»-linjer. Opsætningsfejl = exit 2. Kun Node's egne moduler, ingen net, alt i et eget tmp-træ.

import { mkdtempSync, realpathSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let BASE;
try { BASE = realpathSync(mkdtempSync(join(tmpdir(), 'aktivitet-loft-'))); }
catch (e) { console.error(`OPSAETNING: kan ikke oprette tmp-mappe: ${e.message}`); process.exit(2); }
process.on('exit', () => { try { rmSync(BASE, { recursive: true, force: true }); } catch { /* ryddes af styresystemet */ } });

const REMOTE = join(BASE, 'remote'), STATE = join(BASE, 'state'), HOME = join(BASE, 'home');
for (const d of [REMOTE, STATE, HOME]) mkdirSync(d, { recursive: true });
// Alt der lander et sted ud fra miljøet, lander i BASE - før noget modul hentes.
process.env.HOME = HOME;
process.env.CMCP_REMOTE_DIR = REMOTE;
process.env.CMCP_STATE_DIR = STATE;
process.env.CMCP_MONITOR_NOTIFY = '0';
delete process.env.CMCP_VIA;
delete process.env.CMCP_ACTIVITY_MAX_BYTES;

// Gatewayens tools.js henter Model Context Protocol-pakken, som en frisk kopi uden node_modules ikke har. Prøven arbejder derfor på en kopi
// af mcp-server/ i BASE, hvor pakkens syv navne er stand-ins (kun det tools.js, tavle-mcp.js og oauth.js henter ved indlæsning). Koden
// der prøves er den samme tekst; prøven rører ikke pakken, nettet eller originalen.
const MS = join(BASE, 'ms');
try {
  cpSync(join(ROOT, 'mcp-server'), MS, { recursive: true, filter: (s) => !/[\\/]node_modules([\\/]|$)/.test(s) });
  const SDK = join(MS, 'node_modules', '@modelcontextprotocol', 'sdk');
  const put = (rel, text) => { const f = join(SDK, rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };
  put('package.json', JSON.stringify({ name: '@modelcontextprotocol/sdk', version: '0.0.0', type: 'module' }));
  put('client/index.js', 'export class Client {}\n');
  put('client/stdio.js', 'export class StdioClientTransport {}\n');
  put('server/index.js', 'export class Server {}\n');
  put('server/stdio.js', 'export class StdioServerTransport {}\n');
  put('types.js', 'export const CallToolRequestSchema = {}; export const ListToolsRequestSchema = {};\n');
  put('server/auth/errors.js', ['InvalidGrantError', 'InvalidTokenError', 'InvalidClientMetadataError', 'InvalidTargetError', 'InvalidRequestError']
    .map(n => `export class ${n} extends Error { toResponseObject() { return { error: '${n}' }; } }`).join('\n') + '\n');
} catch (e) { console.error(`OPSAETNING: kan ikke lave kopien af mcp-server i tmp: ${e.message}`); process.exit(2); }

const url = (...p) => pathToFileURL(join(MS, ...p)).href;
let AUD, ST, TL, MON;
try {
  AUD = await import(url('audit.js'));
  ST = await import(url('remote', 'state.js'));
  TL = await import(url('remote', 'tools.js'));
  MON = await import(url('remote', 'monitor.js'));
} catch (e) { console.error(`OPSAETNING: et modul kunne ikke hentes: ${e?.stack || e}`); process.exit(2); }

const fails = [];
const check = (label, cond, detail = '') => {
  const ok = !!cond;
  console.log(`${ok ? 'OK  ' : 'RØD: '}${label}${detail !== '' && detail != null ? ' - ' + String(detail).slice(0, 240) : ''}`);
  if (!ok) fails.push(label);
  return ok;
};
const section = async (navn, fn) => {
  try { await fn(); } catch (e) { check(`${navn}: kørte uden at kaste`, false, String(e?.stack || e).split('\n').slice(0, 3).join(' | ')); }
};
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const lines = (p) => { try { return readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return { _raw: l }; } }); } catch { return []; } };
const size = (p) => { try { return statSync(p).size; } catch { return -1; } };
const mode = (p) => { try { return statSync(p).mode & 0o777; } catch { return -1; } };
const dag = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const startMs = Date.now();
const idag = (d) => d === dag(startMs) || d === dag(Date.now());
const COUNTER_KEYS = ['days', 'okCalls', 'since', 'updatedAt', 'usageDays', 'v'];
const keysOk = (o) => !!o && JSON.stringify(Object.keys(o).sort()) === JSON.stringify(COUNTER_KEYS);
const inBand = (n, lo, slack) => Number.isFinite(n) && n >= lo && n <= lo + slack;

const ACT = ST.PATHS?.activity ?? join(REMOTE, 'activity.jsonl');
const USAGE_LOCAL = join(STATE, 'usage-local.json');
const USAGE_REMOTE = join(REMOTE, 'usage-remote.json');

// ---------- 0. navne og stier ----------
await section('0 navne', async () => {
  check('0 audit.js: USAGE_PATH er usage-local.json i CMCP_STATE_DIR', AUD.USAGE_PATH === USAGE_LOCAL, String(AUD.USAGE_PATH));
  check('0 state.js: PATHS.usage er usage-remote.json i CMCP_REMOTE_DIR', ST.PATHS?.usage === USAGE_REMOTE, String(ST.PATHS?.usage));
  check('0 audit.js udleverer bumpUsage og readUsageFile; state.js udleverer readUsage', typeof AUD.bumpUsage === 'function' && typeof AUD.readUsageFile === 'function' && typeof ST.readUsage === 'function');
  check('0 loftet har en rimelig standard (1-10 MiB)', Number.isFinite(ST.ACTIVITY_MAX_BYTES) && ST.ACTIVITY_MAX_BYTES >= (1 << 20) && ST.ACTIVITY_MAX_BYTES <= (10 << 20), String(ST.ACTIVITY_MAX_BYTES));
});

// ---------- 1. lokale kald: auditloggen, ét kald = én optælling ----------
const AUDIT_URL = url('audit.js');
const childEnv = (extra = {}) => ({ PATH: process.env.PATH, HOME, CMCP_STATE_DIR: STATE, ...extra });
const runAudit = (code, extra) => execFileSync(process.execPath, ['--input-type=module', '-e', `const A = await import(${JSON.stringify(AUDIT_URL)});\n${code}`],
  { env: childEnv(extra), encoding: 'utf8', timeout: 30_000 });
const LOKAL_KODE = `
await A.iKald(async () => { A.record({ tool: 'computer_apps', decision: 'allowed', reason: 'read' }); A.record({ tool: 'computer_apps', phase: 'executing' }); A.record({ tool: 'computer_apps', outcome: 'ok' }); });
await A.iKald(async () => { A.record({ tool: 'computer_apps', decision: 'allowed' }); A.record({ tool: 'computer_apps', outcome: 'ok' }); A.record({ tool: 'computer_apps', outcome: 'ok' }); });
await A.iKald(async () => { A.record({ tool: 'computer_click', decision: 'denied', reason: 'the person said no' }); });
await A.iKald(async () => { A.record({ tool: 'computer_click', decision: 'allowed' }); A.record({ tool: 'computer_click', outcome: 'error', error: 'boom' }); });
await A.iKald(async () => { A.record({ tool: 'computer_click', outcome: 'refused', reason: 'another agent is working' }); });
console.log(JSON.stringify({ kaede: A.kaedenHolder() }));
`;
await section('1 lokale kald', async () => {
  const out = JSON.parse(runAudit(LOKAL_KODE).trim().split('\n').pop());
  const u = readJson(USAGE_LOCAL);
  check('1 usage-local.json findes efter lokale kald', !!u, u ? 'filen findes' : 'filen mangler');
  check('1 to lykkede lokale kald (det ene med to ok-linjer) tæller 2 - afviste, fejlede og nægtede kald tæller ikke', u?.okCalls === 2, `okCalls ${u?.okCalls}`);
  check('1 brugsdagen er i dag, én dag', u?.days?.length === 1 && idag(u.days[0]) && u.usageDays === 1, JSON.stringify(u?.days));
  check('1 tællerfilen rummer kun tal og datoer (v, okCalls, usageDays, days, since, updatedAt)', keysOk(u), u ? Object.keys(u).join(',') : '');
  check('1 tællerfilen er 0600', mode(USAGE_LOCAL) === 0o600, mode(USAGE_LOCAL).toString(8));
  check('1 auditkæden holder stadig efter optællingen', out.kaede?.ok === true, JSON.stringify(out.kaede));
  const a = lines(AUD.AUDIT_PATH ?? join(STATE, 'audit.jsonl'));
  check('1 ingen lokal auditlinje har via-mærket', a.length >= 10 && a.every(l => !('via' in l)), `${a.length} linjer`);

  // En server som Remote har startet: samme kald, men CMCP_VIA=remote.
  const REMOTE_KODE = `
await A.iKald(async () => { A.record({ tool: 'computer_apps', decision: 'allowed' }); A.record({ tool: 'computer_apps', outcome: 'ok' }); });
await A.iKald(async () => { A.record({ tool: 'computer_apps', decision: 'allowed' }); A.record({ tool: 'computer_apps', outcome: 'ok' }); });
console.log(JSON.stringify({ kaede: A.kaedenHolder() }));
`;
  const before = a.length;
  const out2 = JSON.parse(runAudit(REMOTE_KODE, { CMCP_VIA: 'remote' }).trim().split('\n').pop());
  const u2 = readJson(USAGE_LOCAL), a2 = lines(AUD.AUDIT_PATH ?? join(STATE, 'audit.jsonl')).slice(before);
  check('1 en server startet af Remote tæller ikke selv (Remote tæller kaldet): okCalls er stadig 2', u2?.okCalls === 2, `okCalls ${u2?.okCalls}`);
  check('1 dens auditlinjer siger via:"remote" (alle fire)', a2.length === 4 && a2.every(l => l.via === 'remote'), JSON.stringify(a2.map(l => l.via)));
  check('1 auditkæden holder også med via-linjerne', out2.kaede?.ok === true, JSON.stringify(out2.kaede));
});

// ---------- 2. tællerens regler: dage, loft på dage, ødelagt fil ----------
await section('2 brugsdage', async () => {
  if (!check('2 bumpUsage findes', typeof AUD.bumpUsage === 'function')) return;
  const p = join(BASE, 'dage', 'tæller.json');                               // mappen findes ikke: bumpUsage opretter den
  const d1 = new Date(2026, 11, 20, 23, 59).getTime(), d2 = new Date(2026, 11, 21, 0, 1).getTime();
  AUD.bumpUsage(p, d1); AUD.bumpUsage(p, d1 + 1000); const sidste = AUD.bumpUsage(p, d2);
  const u = readJson(p);
  check('2 tre kald på to dage: okCalls 3, to datoer, usageDays 2', u?.okCalls === 3 && JSON.stringify(u?.days) === '["2026-12-20","2026-12-21"]' && u?.usageDays === 2, JSON.stringify(u));
  check('2 since er det første kald, updatedAt det sidste, og filen rummer kun tal og datoer', u?.since === d1 && u?.updatedAt === d2 && keysOk(u), JSON.stringify(u));
  check('2 bumpUsage svarer med det der blev skrevet', sidste?.okCalls === 3, JSON.stringify(sidste));
  check('2 filen er 0600', mode(p) === 0o600, mode(p).toString(8));
  check('2 readUsageFile læser tal: okCalls, days, since', (() => { const r = AUD.readUsageFile(p); return r.okCalls === 3 && r.days.length === 2 && r.since === d1; })());
  const tom = AUD.readUsageFile(join(BASE, 'findes-ikke.json'));
  check('2 en manglende fil læses som nul', tom.okCalls === 0 && tom.days.length === 0 && tom.since == null, JSON.stringify(tom));
  const ode = join(BASE, 'ødelagt.json'); writeFileSync(ode, '{ikke json');
  AUD.bumpUsage(ode, d1);
  check('2 en ødelagt tællerfil begynder forfra i stedet for at kaste', readJson(ode)?.okCalls === 1);
  const q = join(BASE, 'mange.json');
  for (let i = 0; i < 450; i++) AUD.bumpUsage(q, new Date(2025, 0, 1 + i, 12).getTime());
  const m = readJson(q);
  check('2 højst 400 datoer gemmes (de nyeste); okCalls tæller alle 450', m?.days?.length === 400 && m.okCalls === 450 && m.days.at(-1) === dag(new Date(2025, 0, 450, 12).getTime()) && m.usageDays === 400, `${m?.days?.length} / ${m?.okCalls}`);
});

// ---------- 3. Remote: resBytes, recent og tæller ----------
const ANSWER = 'ANSWER-MARKER-' + 'x'.repeat(100);
const status = new ST.Status();
const rt = new TL.RemoteTools({
  control: { remoteEnabled: true, stopEpoch: 0, terminalOn: () => false, terminalOnFor() { return false; }, terminalUntilFor() { return 0; } },
  projects: { list: () => [] }, status, version: 't',
  computer: { call: async (name, args) => {
    if (args?.boom) throw new Error('helper blew up');
    if (args?.shot) return { content: [{ type: 'image', data: 'A'.repeat(4000), mimeType: 'image/png' }] };
    if (args?.big) return { content: [{ type: 'text', text: 'y'.repeat(50_000) }] };
    return { content: [{ type: 'text', text: ANSWER }] };
  } },
  whiteboard: { find: async () => null, listTools: async () => [], notInstalled: () => true },
});
const AUTH = { scopes: ['read', 'execute'], clientId: 'c-gpt', extra: { clientName: 'ChatGPT' } };
const READ = { scopes: ['read'], clientId: 'c-gpt', extra: { clientName: 'ChatGPT' } };
const txt = (r) => (r?.content || []).map(c => c.text ?? c.data ?? '').join('');
const bytes = (r) => Buffer.byteLength(txt(r));
await section('3 Remote-kald', async () => {
  const at0 = lines(ACT).length;
  const r1 = await rt.call('computer_apps', {}, AUTH);
  const r2 = await rt.call('computer_apps', { big: true }, AUTH);
  const r3 = await rt.call('computer_screenshot', { shot: true }, AUTH);
  const rRef = await rt.call('computer_click', { app: 'Finder' }, READ);              // skrivende værktøj på en læse-forbindelse: afvist
  const rErr = await rt.call('computer_apps', { boom: true }, AUTH);                   // hjælperen kaster: fejl
  const rUkendt = await rt.call('no_such_tool', {}, AUTH);                              // findes ikke: afvist
  status.activity({ tool: 'start', outcome: 'ok', detail: 'gateway up' });             // livscykluslinjer er ikke kald
  status.activity({ client: 'ChatGPT', tool: 'connect', outcome: 'ok', detail: 'approved on the Mac' });
  status.error('tool', 'noget gik galt');
  const calls = lines(ACT).slice(at0).filter(l => typeof l.argBytes === 'number');
  check('3 seks kald giver seks kaldlinjer (fra og med argBytes)', calls.length === 6, `${calls.length}`);
  const [l1, l2, l3, lRef, lErr, lUk] = calls;
  check('3 hver kaldlinje bærer resBytes som tal', calls.every(l => Number.isFinite(l.resBytes) && l.resBytes >= 0), JSON.stringify(calls.map(l => l.resBytes)));
  check('3 et lykket svar: resBytes er svarets størrelse (bytes af den tekst chatten får)', r1.isError !== true && inBand(l1?.resBytes, bytes(r1), 200) && bytes(r1) > ANSWER.length, `${l1?.resBytes} mod ${bytes(r1)}`);
  check('3 et stort svar (50.000 tegn) tælles med sin fulde størrelse, ikke en afkortet', inBand(l2?.resBytes, bytes(r2), 200) && l2?.resBytes >= 50_000, `${l2?.resBytes}`);
  check('3 et billedsvar tælles med billedets data (4.000)', l3?.resBytes >= 4000 && l3.resBytes <= 4400, `${l3?.resBytes}`);
  check('3 en afvisning har sin tekst som svar-størrelse', lRef?.outcome === 'refused' && inBand(lRef?.resBytes, bytes(rRef), 200) && lRef.resBytes > 0, `${lRef?.outcome} ${lRef?.resBytes} mod ${bytes(rRef)}`);
  check('3 en fejl har sin tekst som svar-størrelse', lErr?.outcome === 'error' && inBand(lErr?.resBytes, bytes(rErr), 200) && lErr.resBytes > 0, `${lErr?.outcome} ${lErr?.resBytes} mod ${bytes(rErr)}`);
  check('3 et ukendt værktøj (afvist) har sin tekst som svar-størrelse', lUk?.outcome === 'refused' && inBand(lUk?.resBytes, bytes(rUkendt), 200) && lUk.resBytes > 0, `${lUk?.resBytes}`);
  check('3 argBytes og ms står stadig ved siden af', calls.every(l => Number.isFinite(l.argBytes) && Number.isFinite(l.ms)));

  const logText = readFileSync(ACT, 'utf8');
  check('3 selve svaret står aldrig i loggen', !logText.includes('ANSWER-MARKER') && !logText.includes('yyyyyyyyyy') && !logText.includes('AAAAAAAAAA'));

  status.flush(true);
  const st = readJson(ST.PATHS.status);
  const rows = (st?.recent || []).filter(r => r.tool === 'computer_apps' && r.outcome === 'ok');
  check('3 status.json: recent-rækkerne for kald bærer ms, argBytes og resBytes som tal', rows.length === 2 && rows.every(r => Number.isFinite(r.ms) && Number.isFinite(r.argBytes) && Number.isFinite(r.resBytes)), JSON.stringify(rows[0]));
  check('3 status.json: resBytes i recent er det samme tal som i loggen', rows.some(r => r.resBytes === l1?.resBytes) && rows.some(r => r.resBytes === l2?.resBytes));
  check('3 recent beholder sine gamle felter (at, client, tool, outcome, detail)', rows.every(r => r.at && r.client === 'ChatGPT' && r.tool && r.outcome && typeof r.detail === 'string'));
  check('3 recent har stadig højst 50 rækker', (st?.recent || []).length <= 50);

  const u = readJson(USAGE_REMOTE);
  check('3 usage-remote.json findes', !!u, u ? 'filen findes' : 'filen mangler');
  check('3 tre lykkede Remote-kald tæller 3 - afvist, fejl, ukendt, start, connect og error-linjen tæller ikke', u?.okCalls === 3, `okCalls ${u?.okCalls}`);
  check('3 Remote-brugsdagen er i dag og filen rummer kun tal og datoer', u?.days?.length === 1 && idag(u.days[0]) && keysOk(u), JSON.stringify(u));
  check('3 tællerfilen er 0600', mode(USAGE_REMOTE) === 0o600, mode(USAGE_REMOTE).toString(8));
  check('3 tællerfilen rummer ikke svaret', !readFileSync(USAGE_REMOTE, 'utf8').includes('ANSWER'));

  const total = ST.readUsage?.();
  const lok = readJson(USAGE_LOCAL)?.okCalls ?? 0;
  check('3 readUsage lægger lokale og Remote-kald sammen uden at tælle noget to gange', total?.okCalls === lok + 3 && total?.localOk === lok && total?.remoteOk === 3, JSON.stringify(total));
  check('3 readUsage: samme dag i begge tællere er én brugsdag', total?.usageDays === 1 && total.days?.length === 1 && idag(total.days[0]), JSON.stringify(total?.days));
});

// ---------- 4. Computer MCP-serveren som Remote starter ----------
await section('4 proxyEnv', async () => {
  if (!check('4 tools.js udleverer proxyEnv', typeof TL.proxyEnv === 'function')) return;
  const e = TL.proxyEnv({ PATH: '/bin', CMCP_REMOTE_DIR: '/x', CMCP_REMOTE_PORT: '1', CMCP_STATE_DIR: '/s', CMCP_CLIENT: 'c' });
  check('4 proxyEnv: CMCP_VIA=remote, ingen CMCP_REMOTE*, resten bevaret', e.CMCP_VIA === 'remote' && !Object.keys(e).some(k => /^CMCP_REMOTE/.test(k)) && e.PATH === '/bin' && e.CMCP_STATE_DIR === '/s' && e.CMCP_CLIENT === 'c', JSON.stringify(e));
  const d = TL.proxyEnv();
  check('4 proxyEnv uden argument bygger på processens miljø', d.CMCP_VIA === 'remote' && !('CMCP_REMOTE_DIR' in d) && d.HOME === HOME);
  const src = readFileSync(join(MS, 'remote', 'tools.js'), 'utf8');
  check('4 ComputerProxy.client() bygger serverens miljø med proxyEnv()', /async client\(\)[\s\S]{0,900}proxyEnv\(/.test(src));
});

// ---------- 5. loft og rotation ----------
const filer = () => readdirSync(REMOTE).filter(f => /^activity\.jsonl/.test(f)).sort();
await section('5 loft og rotation', async () => {
  process.env.CMCP_ACTIVITY_MAX_BYTES = '4096';
  const CAP = 4096, LINJE = 700;                                               // en linje er under 700 bytes
  const sImg = new ST.Status();
  // 5a: en allerede alt for stor fil (som de 17 MB) roteres ved næste linje
  for (const f of filer()) rmSync(join(REMOTE, f), { force: true });
  writeFileSync(ACT, Array.from({ length: 300 }, (_, i) => JSON.stringify({ at: 1, tool: 'old', outcome: 'ok', n: i, detail: 'OLD-LINE-' + i })).join('\n') + '\n', { mode: 0o600 });
  const gammelStr = size(ACT);
  sImg.activity({ tool: 'start', outcome: 'ok', detail: 'NY-EFTER-ROTATION' });
  const nu = lines(ACT);
  check('5a en fil over loftet roteres: activity.jsonl.1 har den gamle fil, og den nye begynder med den nye linje', size(ACT + '.1') === gammelStr && nu.length === 1 && nu[0].detail?.startsWith('NY-EFTER-ROTATION'), `.1=${size(ACT + '.1')} mod ${gammelStr}, ny fil ${nu.length} linjer`);
  // 5b: en lang kørsel - aldrig mere end to filer, begge under loftet + en linje
  let sidste = '';
  for (let i = 0; i < 400; i++) {
    sidste = 'LAST-' + i;
    if (i % 7 === 0) sImg.error('tool', `boom ${i} ` + 'e'.repeat(60));
    sImg.activity({ client: 'ChatGPT', clientId: 'c_x', tool: 'project_files', outcome: 'refused', detail: sidste + ' ' + 'z'.repeat(90) });
  }
  sImg.error('tool', 'SLUT-FEJL');
  check('5b efter 400 linjer findes højst activity.jsonl og activity.jsonl.1 (aldrig .2)', JSON.stringify(filer()) === '["activity.jsonl","activity.jsonl.1"]', filer().join(','));
  check('5b hver af de to filer er under loftet plus én linje - loggen vokser ikke længere uden loft', size(ACT) <= CAP + LINJE && size(ACT + '.1') <= CAP + LINJE && size(ACT) > 0, `${size(ACT)} / ${size(ACT + '.1')}`);
  check('5b den nyeste linje står i activity.jsonl (også en fejllinje), den gamle kørsel er rykket til .1', lines(ACT).some(l => l.detail?.startsWith(sidste) || l.message?.startsWith('SLUT-FEJL')) && lines(ACT + '.1').length > 0);
  check('5b begge filer er 0600', mode(ACT) === 0o600 && mode(ACT + '.1') === 0o600, `${mode(ACT).toString(8)} / ${mode(ACT + '.1').toString(8)}`);
  check('5b rotationen rører ikke tælleren', readJson(USAGE_REMOTE)?.okCalls === 3, `okCalls ${readJson(USAGE_REMOTE)?.okCalls}`);
  delete process.env.CMCP_ACTIVITY_MAX_BYTES;
});

// ---------- 6. monitoren læser videre efter en rotation (regressionstjek - monitor.js ejes af en anden del) ----------
await section('6 monitor efter rotation', async () => {
  for (const f of filer()) rmSync(join(REMOTE, f), { force: true });
  writeFileSync(ACT, '');
  const m0 = MON.runOnce({ now: Date.now(), live: [] });
  check('6 monitorens første kørsel sætter blot mærket', m0.baseline === true && m0.new.length === 0, JSON.stringify(m0.read));
  process.env.CMCP_ACTIVITY_MAX_BYTES = '4096';
  const s = new ST.Status();
  const ino0 = statSync(ACT).ino;
  let roteret = false;
  for (let i = 0; i < 200 && !roteret; i++) {
    s.activity({ tool: 'start', outcome: 'ok', detail: 'fyld ' + i + ' ' + 'f'.repeat(80) });
    roteret = existsSync(ACT + '.1') && statSync(ACT).ino !== ino0;
  }
  check('6 logfilen blev roteret under kørslen (ny fil, ny inode, og en .1)', roteret);
  s.activity({ client: 'ChatGPT', clientId: 'c_x', tool: 'terminal_run', outcome: 'ok', detail: 'sudo ls · 0.1 s' });
  delete process.env.CMCP_ACTIVITY_MAX_BYTES;
  const m1 = MON.runOnce({ now: Date.now(), live: [] });
  check('6 monitoren læser den nye fil fra start efter rotationen og ser den nye linje', m1.new.some(a => a.summary === 'Risky terminal command: sudo') && m1.read?.activity >= 1, JSON.stringify(m1.read));
  const m2 = MON.runOnce({ now: Date.now() + 1000, live: [] });
  check('6 og en kørsel uden nye linjer lægger intet til', m2.new.length === 0 && m2.read?.activity === 0, JSON.stringify(m2.read));
});

// ---------- 7. alt blev i prøvens eget træ ----------
await section('7 isolation', async () => {
  check('7 prøvens mapper ligger i tmp-træet', ST.DIR === REMOTE && AUD.AUDIT_PATH === join(STATE, 'audit.jsonl') && REMOTE.startsWith(BASE) && STATE.startsWith(BASE), `${ST.DIR} ${AUD.AUDIT_PATH}`);
});

console.log(fails.length ? `\nRØD: ${fails.length} punkt(er) - ${fails.join(' | ')}` : '\nALT GRØNT');
process.exit(fails.length ? 1 : 0);
