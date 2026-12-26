// K2 (D18): et nyt punkt i køen giver besked til KUN den ChatGPT-samtale, der senest har forbundet sig.
//
// Hvad prøven måler (kun D18's egen leverance: mcp-server/remote/events.js, klassen EventsHub; ingen anden dels fil kræves):
//   (a) med tre abonnementer (tre ChatGPT-samtaler) får kun det nyeste punktet - de to ældre får intet;
//   (b) svarer den nyeste ikke (fejl efter forsøgene, 410, forbindelsen væk), går punktet videre til den næstnyeste, og kun den;
//   (c) det samme punkt bliver aldrig taget af to: højst ét 2xx-svar pr. punkt, og intet gentages efter en genstart;
//   (d) en fornyelse gør en ældre samtale til den nyeste - uden at der kommer et fjerde abonnement;
//   (e) det der forlader Mac'en er uændret: punktets nummer, chatnavnet, art, et resumé på højst 200 tegn (hemmeligheder
//       fjernet) og antal ventende - samme felter og samme underskrift som før.
// Dertil de valg, byggeren ikke selv skal træffe: et abonnement der kun vil have spørgsmål (kind 'question') får aldrig en
// færdigmelding, men et godkendelseskrav; hastighedsgrænsen er ikke en fejl (punktet venter hos den nyeste, det går ikke videre);
// en blokering (godkendt besked der ikke kunne leveres) følger samme regel og sendes højst én gang, også efter en fornyelse.
//
// 22/12-2026 (SR11a, review a L1-L3): S9 en død nyeste abonnent må ikke forsinke den levende (rigtig HTTP kun på 127.0.0.1,
// tilfældige porte), S10 et nyt abonnement får efterslæbet, S11 en levering uden svar, der går videre, er mærket som mulig gentagelse.
//
// Rød = exit 1 med «RØD: ...»-linjer. Opsætningsfejl = exit 2. Kun Node's egne moduler, ingen net, alt i et eget tmp-træ.

import { mkdtempSync, realpathSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import http from 'node:http';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let BASE;
try { BASE = realpathSync(mkdtempSync(join(tmpdir(), 'remote-events-senest-'))); }
catch (e) { console.error(`OPSAETNING: kan ikke oprette tmp-mappe: ${e.message}`); process.exit(2); }
process.on('exit', () => { try { rmSync(BASE, { recursive: true, force: true }); } catch { /* ryddes af styresystemet */ } });
const REMOTE = join(BASE, 'remote'), STATE = join(BASE, 'state'), HOME = join(BASE, 'home');
for (const d of [REMOTE, STATE, HOME]) mkdirSync(d, { recursive: true });
// Alt der lander et sted ud fra miljøet, lander i BASE - før noget modul hentes.
process.env.HOME = HOME;
process.env.CMCP_REMOTE_DIR = REMOTE;
process.env.CMCP_STATE_DIR = STATE;
delete process.env.CMCP_VIA;

const fails = [];
const check = (label, ok, detail = '') => {
  if (ok) console.log(`OK   ${label}`);
  else { fails.push(label); console.log(`RØD: ${label}${detail ? ' - ' + String(detail).slice(0, 400) : ''}`); }
  return ok;
};
// Slår tiden ihjel, hvis byggerens kode hænger i en uendelig asynkron løkke.
const watchdog = setTimeout(() => { console.log('RØD: prøven fik ikke svar inden for 90 sekunder (hænger koden i en løkke?)'); process.exit(1); }, 90_000);

let E;
try { E = await import(pathToFileURL(join(ROOT, 'mcp-server', 'remote', 'events.js')).href); }
catch (e) {
  if (e?.code === 'ERR_UNKNOWN_BUILTIN_MODULE' || /node:sqlite/.test(String(e?.message))) { console.error(`OPSAETNING: Node mangler et indbygget modul: ${e.message}`); process.exit(2); }
  console.log(`RØD: events.js kan ikke indlæses: ${e?.message}`); process.exit(1);
}

// ---------- værktøj: urværk, abonnenter, modtager og kø ----------
const clock = { t: Date.parse('2026-12-21T12:00:00Z') };
const tick = (ms = 60_000) => { clock.t += ms; };
const WHO = ['A', 'B', 'C'];
const URLS = Object.fromEntries(WHO.map(w => [w, `https://chatgpt.com/c/${w}`]));
const SECRETS = Object.fromEntries(WHO.map(w => [w, 'whsec_' + randomBytes(32).toString('base64')]));
const CLIENTS = Object.fromEntries(WHO.map(w => [w, `client-${w}`]));
const whoOf = (url) => WHO.find(w => URLS[w] === url);

/// En ny, tom verden: modtagerne, en lagring i hukommelsen (står for den forseglede fil), køen og en EventsHub.
function world({ throttle = { perMinute: 1000, perHour: 10000 }, approvals = {}, blockers = () => [], gone = new Set() } = {}) {
  const w = { rows: [], posts: [], mode: { A: 200, B: 200, C: 200 }, waiting: 3, gone, file: null, subIds: {} };
  const store = { load: () => w.file && JSON.parse(w.file), save: (o) => { w.file = JSON.stringify(o); } };
  w.fetchImpl = async (url, o) => {
    const b = JSON.parse(o.body);
    const who = whoOf(url);
    if (b.type === 'verification') return new Response(JSON.stringify({ challenge: b.challenge }), { status: 200 });
    const m = w.mode[who];
    if (m === 'throw') { w.posts.push({ who, code: null, eventId: o.headers['webhook-id'], headers: o.headers, raw: o.body, body: b }); throw new Error('forbindelsen faldt'); }
    w.posts.push({ who, code: m, eventId: o.headers['webhook-id'], headers: o.headers, raw: o.body, body: b });
    return new Response('', { status: m });
  };
  w.mk = () => new E.EventsHub({ enabled: true, store, items: (after, n) => w.rows.filter(r => r.id > after).slice(0, n), maxItemId: () => 0,
    waiting: () => w.waiting, fetchImpl: w.fetchImpl, clientOk: (c) => !w.gone.has(c), approvalFor: (id) => approvals[id] || null, blockers: (since, sent) => blockers(since, sent),
    deliverOpts: { maxAttempts: 2, sleep: async () => {} }, throttle, now: () => clock.t });
  w.hub = w.mk();
  w.connect = async (who, args = {}) => { const r = await w.hub.subscribe({ name: E.EVENT_NAME, arguments: args, delivery: { mode: 'webhook', url: URLS[who], secret: SECRETS[who] } }, CLIENTS[who]); w.subIds[who] = r.id; tick(); return r; };
  w.to = (who, eventId) => w.posts.filter(p => p.who === who && (eventId == null || p.eventId === eventId));
  w.acked = (eventId) => w.posts.filter(p => p.eventId === eventId && p.code >= 200 && p.code < 300);
  w.ids = (who) => w.posts.filter(p => p.who === who && p.code >= 200 && p.code < 300).map(p => p.eventId);
  return w;
}
const row = (id, kind, summary, label, extra = {}) => ({ id, kind, summary, status: 'open', label, session_id: `sess-${id}`, agent: id % 2 ? 'claude' : 'codex', ...extra });
const body = (post) => { const { timestamp, ...rest } = post.body; return JSON.stringify(rest); };
const oracle = (r, w, approval = null) => { const { timestamp, ...rest } = E.itemEvent(r, { chat: r.label, waiting: w.waiting, cursor: r.id, approval }); return JSON.stringify(rest); };
const list = (a) => JSON.stringify(a);

async function scenario(navn, fn) {
  try { await fn(); }
  catch (e) { check(`${navn}: kørte uden at kaste`, false, e?.stack || e?.message || e); }
}

// ---------- S1 (a, c, e): tre samtaler, kun den nyeste får punkterne ----------
await scenario('S1', async () => {
  const w = world();
  await w.connect('A'); await w.connect('B'); await w.connect('C');
  const token = 'g' + 'hp_' + 'Q'.repeat(36);                      // en hemmelighed, bygget i prøven (ikke gemt som ægte nøgle)
  const long = `Token ${token} i konfigurationen. ` + 'Resten af meldingen fylder meget og skal klippes. '.repeat(12);
  w.rows.push(row(1, 'question', long, 'Chat Alpha'), row(2, 'done', 'trin færdigt', 'Chat Beta'), row(3, 'question', 'hvad nu?', 'Chat Gamma'));
  await w.hub.pump();
  check('(a) tre samtaler: den nyeste (C) får alle tre punkter, i rækkefølge', list(w.ids('C')) === list(['item-1', 'item-2', 'item-3']), list(w.posts.map(p => [p.who, p.eventId, p.code])));
  check('(a) de to ældre samtaler (A og B) får intet af punkterne', w.to('A').length === 0 && w.to('B').length === 0, `A fik ${w.to('A').length}, B fik ${w.to('B').length}`);
  check('(c) hvert punkt har højst ét 2xx-svar', [1, 2, 3].every(n => w.acked(`item-${n}`).length === 1), list([1, 2, 3].map(n => w.acked(`item-${n}`).length)));
  const c = w.to('C');
  // (e) indholdet er uændret: samme felter, samme tal, samme tekst som itemEvent bygger (uden tidsstemplet)
  check('(e) indholdet er uændret: punkt 1-3 er præcis det, itemEvent bygger', c.length === 3 && [0, 1, 2].every(i => body(c[i]) === oracle(w.rows[i], w)), c.map(body).join(' | '));
  const d1 = c[0]?.body?.data || {}, d2 = c[1]?.body?.data || {};
  check('(e) felterne er de samme som før: nummer, chat, art, session, agent, hast, resumé, antal ventende',
    list(Object.keys(d1).sort()) === list(['agent', 'chat', 'itemId', 'kind', 'priority', 'sessionId', 'summary', 'waiting']) && list(Object.keys(c[0]?.body || {}).sort()) === list(['cursor', 'data', 'eventId', 'name', 'timestamp']), list([Object.keys(d1), Object.keys(c[0]?.body || {})]));
  check('(e) punkt 2 er en færdigmelding med de rigtige værdier',
    list(d2) === list({ itemId: 2, chat: 'Chat Beta', kind: 'report', sessionId: 'sess-2', agent: 'codex', priority: 'normal', summary: 'trin færdigt', waiting: 3 }), list(d2));
  check('(e) resuméet er højst 200 tegn og hemmeligheden er fjernet', typeof d1.summary === 'string' && Array.from(d1.summary).length <= 200 && !c[0].raw.includes(token) && d1.summary.includes('[REDACTED]'), d1.summary);
  check('(e) underskriften er gyldig med C\'s egen hemmelighed og bærer C\'s abonnements-id',
    c.every(p => p.headers['webhook-signature'] === E.sign(SECRETS.C, p.headers['webhook-id'], p.headers['webhook-timestamp'], p.raw) && p.headers['X-MCP-Subscription-Id'] === w.subIds.C), '');
  // ingen gentagelse: en runde uden nyt, og efter en genstart (ny hub over den samme lagring)
  const before = w.posts.length;
  await w.hub.pump();
  const w2hub = w.mk(); await w2hub.pump();
  check('(c) en runde uden nyt og en genstart sender intet igen', w.posts.length === before, `${w.posts.length - before} ekstra`);
  // den nyeste huskes over en genstart (rækkefølgen ligger i lagringen)
  w.rows.push(row(4, 'done', 'efter genstart', 'Chat Delta'));
  await w2hub.pump();
  check('(a) efter genstarten er C stadig den nyeste: punkt 4 går kun til C', list(w.ids('C')) === list(['item-1', 'item-2', 'item-3', 'item-4']) && w.to('A').length === 0 && w.to('B').length === 0, list(w.posts.map(p => [p.who, p.eventId])));
});

// ---------- S2 (b, c): svarer den nyeste ikke, går punktet til den næstnyeste ----------
await scenario('S2', async () => {
  const w = world();
  await w.connect('A'); await w.connect('B'); await w.connect('C');
  w.mode.C = 503;
  w.rows.push(row(1, 'question', 'første?', 'Chat Alpha'));
  await w.hub.pump();
  check('(b) den nyeste (C) blev forsøgt først, og forsøgene mislykkedes', w.to('C', 'item-1').length === 2 && w.to('C', 'item-1').every(p => p.code === 503), list(w.to('C').map(p => p.code)));
  check('(b) så får den næstnyeste (B) punktet, underskrevet med B\'s hemmelighed og id',
    w.to('B', 'item-1').length === 1 && w.to('B', 'item-1')[0].code === 200 && w.to('B', 'item-1')[0].headers['webhook-signature'] === E.sign(SECRETS.B, 'item-1', w.to('B', 'item-1')[0].headers['webhook-timestamp'], w.to('B', 'item-1')[0].raw)
      && w.to('B', 'item-1')[0].headers['X-MCP-Subscription-Id'] === w.subIds.B, list(w.posts.map(p => [p.who, p.eventId, p.code])));
  check('(b) den ældste (A) får intet, når B tog det', w.to('A').length === 0, `A fik ${w.to('A').length}`);
  check('(c) punkt 1 har ét 2xx-svar, ikke to', w.acked('item-1').length === 1, w.acked('item-1').length);
  // det næste punkt, mens C stadig er nede
  w.rows.push(row(2, 'done', 'andet trin', 'Chat Beta'));
  await w.hub.pump();
  check('(b) punkt 2, mens C stadig er nede: B får det, A får intet, og højst ét 2xx', list(w.ids('B')) === list(['item-1', 'item-2']) && w.to('A').length === 0 && w.acked('item-2').length === 1, list(w.posts.map(p => [p.who, p.eventId, p.code])));
  // C kommer tilbage: kun det nye punkt, aldrig det der allerede er taget
  w.mode.C = 200;
  w.rows.push(row(3, 'question', 'tredje?', 'Chat Gamma'));
  await w.hub.pump();
  check('(a) C er tilbage: får kun det nye punkt 3 - ikke 1 og 2, som B tog', list(w.ids('C')) === list(['item-3']) && list(w.ids('B')) === list(['item-1', 'item-2']) && w.to('A').length === 0, list(w.posts.filter(p => p.code === 200).map(p => [p.who, p.eventId])));
  check('(c) intet punkt er taget af to', [1, 2, 3].every(n => w.acked(`item-${n}`).length === 1), list([1, 2, 3].map(n => w.acked(`item-${n}`).length)));
});

// ---------- S3: ingen svarer - punktet går ikke tabt og går til ÉN, den nyeste, når den er tilbage ----------
await scenario('S3', async () => {
  const w = world();
  await w.connect('A'); await w.connect('B'); await w.connect('C');
  w.mode.A = 503; w.mode.B = 'throw'; w.mode.C = 503;
  w.rows.push(row(1, 'question', 'er nogen der?', 'Chat Alpha'));
  await w.hub.pump();
  check('(b) når ingen svarer, kvitterer ingen, og punktet er ikke tabt', w.posts.length > 0 && w.acked('item-1').length === 0, list(w.posts.map(p => [p.who, p.code])));
  w.mode.A = 200; w.mode.B = 200; w.mode.C = 200;
  await w.hub.pump();
  check('(b) næste runde: samme punkt (samme id) går til den nyeste, og kun til den', w.acked('item-1').length === 1 && list(w.ids('C')) === list(['item-1']) && w.ids('A').length === 0 && w.ids('B').length === 0, list(w.posts.filter(p => p.code === 200).map(p => [p.who, p.eventId])));
});

// ---------- S4 (d): en fornyelse gør en ældre samtale til den nyeste ----------
await scenario('S4', async () => {
  const w = world();
  const a1 = await w.connect('A'); await w.connect('B'); await w.connect('C');
  const a2 = await w.connect('A');                                  // A forbinder sig igen (fornyelse)
  check('(d) fornyelsen er samme abonnement (samme id), ikke et fjerde', a1.id === a2.id && w.hub.summary().subscriptions.length === 3, `${a1.id} / ${a2.id} / ${w.hub.summary().subscriptions.length}`);
  w.rows.push(row(1, 'question', 'efter A\'s fornyelse', 'Chat Alpha'));
  await w.hub.pump();
  check('(d) efter A\'s fornyelse er A den nyeste: A får punktet, B og C får intet', list(w.ids('A')) === list(['item-1']) && w.to('B').length === 0 && w.to('C').length === 0, list(w.posts.map(p => [p.who, p.eventId, p.code])));
  await w.connect('B');                                             // nu fornyer B
  w.rows.push(row(2, 'done', 'efter B\'s fornyelse', 'Chat Beta'));
  await w.hub.pump();
  check('(d) efter B\'s fornyelse er B den nyeste: B får punkt 2, A og C får ikke det', list(w.ids('B')) === list(['item-2']) && list(w.ids('A')) === list(['item-1']) && w.to('C').length === 0, list(w.posts.map(p => [p.who, p.eventId, p.code])));
});

// ---------- S5: den nyeste er væk (forbindelsen trukket tilbage, eller 410) ----------
await scenario('S5a', async () => {
  const w = world();
  await w.connect('A'); await w.connect('B'); await w.connect('C');
  w.gone.add(CLIENTS.C);                                            // ChatGPT-forbindelsen er trukket tilbage (STOP, tilbagekaldt)
  w.rows.push(row(1, 'question', 'C er væk', 'Chat Alpha'));
  await w.hub.pump();
  check('(b) nyeste samtales forbindelse er væk: der sendes intet til den, og den næstnyeste (B) får punktet', w.to('C').length === 0 && list(w.ids('B')) === list(['item-1']) && w.to('A').length === 0, list(w.posts.map(p => [p.who, p.eventId, p.code])));
  check('(b) abonnementet for den væk-værende forbindelse er slettet', !w.hub.summary().subscriptions.some(s => s.id === w.subIds.C), '');
});
await scenario('S5b', async () => {
  const w = world();
  await w.connect('A'); await w.connect('B'); await w.connect('C');
  w.mode.C = 410;
  w.rows.push(row(1, 'question', 'C svarer 410', 'Chat Alpha'));
  await w.hub.pump();
  check('(b) nyeste svarer 410: dens abonnement slettes, og den næstnyeste (B) får punktet', !w.hub.summary().subscriptions.some(s => s.id === w.subIds.C) && list(w.ids('B')) === list(['item-1']) && w.to('A').length === 0 && w.to('C').length === 1, list(w.posts.map(p => [p.who, p.eventId, p.code])));
  w.rows.push(row(2, 'done', 'efter 410', 'Chat Beta'));
  await w.hub.pump();
  check('(a) punktet derefter går til B (nu den nyeste), ikke til A', list(w.ids('B')) === list(['item-1', 'item-2']) && w.to('A').length === 0, list(w.posts.map(p => [p.who, p.eventId, p.code])));
});

// ---------- S6: art - et abonnement der kun vil have spørgsmål får aldrig en færdigmelding ----------
await scenario('S6', async () => {
  const w = world({ approvals: { 3: { id: 'apr_x', risk: 'high' } } });
  await w.connect('A');                                             // vil have alt
  await w.connect('C', { kind: 'question' });                       // nyest, men vil kun have det der kræver ejeren
  w.rows.push(row(1, 'done', 'et færdigt trin', 'Chat Alpha'), row(2, 'question', 'et spørgsmål', 'Chat Beta'), row(3, 'done', 'et godkendelseskrav', 'Chat Gamma'));
  await w.hub.pump();
  check('art: en færdigmelding går ikke til et abonnement, der kun vil have spørgsmål - den går til den nyeste, der vil have den (A)', list(w.ids('A')) === list(['item-1']) && !w.ids('C').includes('item-1'), list(w.posts.map(p => [p.who, p.eventId, p.code])));
  check('art: et spørgsmål og et godkendelseskrav går til den nyeste (C), også selvom den kun vil have spørgsmål', list(w.ids('C')) === list(['item-2', 'item-3']) && !w.ids('A').includes('item-2') && !w.ids('A').includes('item-3'), list(w.posts.map(p => [p.who, p.eventId, p.code])));
  const ap = w.to('C', 'item-3')[0]?.body?.data;
  check('(e) godkendelseskravet bærer sit id og sin risiko som før', ap && ap.kind === 'approval' && ap.approvalId === 'apr_x' && ap.risk === 'high', list(ap));
  check('(c) hvert punkt har højst ét 2xx-svar', [1, 2, 3].every(n => w.acked(`item-${n}`).length === 1), list([1, 2, 3].map(n => w.acked(`item-${n}`).length)));
});

// ---------- S7: en blokering følger samme regel og sendes højst én gang ----------
await scenario('S7', async () => {
  let all = [{ id: 41, error: 'approval apr_x: the hand-over did not complete', label: 'Chat Beta' }];
  const w = world({ blockers: (since, sent) => all.filter(d => !sent.includes(d.id)) });
  await w.connect('A'); await w.connect('B'); await w.connect('C');
  await w.hub.pump();
  const b = w.to('C', 'blocker-delivery-41');
  const { timestamp, ...want } = E.blockerEvent(all[0], { chat: 'Chat Beta', waiting: w.waiting });
  check('(a) en blokering går kun til den nyeste (C), én gang, og med uændret indhold', b.length === 1 && w.to('A').length === 0 && w.to('B').length === 0 && body(b[0]) === JSON.stringify(want), list(w.posts.map(p => [p.who, p.eventId, p.code])));
  await w.hub.pump();
  await w.connect('C');                                             // en fornyelse må ikke få den til at gå igen
  await w.hub.pump();
  const w2 = w.mk(); await w2.pump();                               // og heller ikke en genstart
  check('(c) blokeringen sendes ikke igen - hverken ved næste runde, efter en fornyelse eller efter en genstart', w.acked('blocker-delivery-41').length === 1 && w.posts.length === 1, list(w.posts.map(p => [p.who, p.eventId, p.code])));
  w.mode.C = 503; all = [...all, { id: 42, error: 'approval apr_y: no session', label: 'Chat Gamma' }];
  await w2.pump();
  check('(b) er den nyeste nede, går den næste blokering til den næstnyeste (B) og kun til den', list(w.ids('B')) === list(['blocker-delivery-42']) && w.to('A').length === 0 && w.acked('blocker-delivery-42').length === 1, list(w.posts.map(p => [p.who, p.eventId, p.code])));
});

// ---------- S8: hastighedsgrænsen er ikke en fejl - punktet venter hos den nyeste ----------
await scenario('S8', async () => {
  const w = world({ throttle: { perMinute: 1, perHour: 100 } });
  await w.connect('A'); await w.connect('B'); await w.connect('C');
  w.rows.push(row(1, 'question', 'første', 'Chat Alpha'), row(2, 'question', 'andet', 'Chat Beta'));
  await w.hub.pump();
  check('grænsen: den nyeste (C) tager ét punkt i minuttet; punkt 2 venter, og går ikke til en ældre samtale', list(w.ids('C')) === list(['item-1']) && w.to('A').length === 0 && w.to('B').length === 0, list(w.posts.map(p => [p.who, p.eventId, p.code])));
  tick(61_000);
  await w.hub.pump();
  check('grænsen: et minut senere får C det ventende punkt 2 - og A og B stadig intet', list(w.ids('C')) === list(['item-1', 'item-2']) && w.to('A').length === 0 && w.to('B').length === 0, list(w.posts.map(p => [p.who, p.eventId, p.code])));
});

// ---------- S9 (L1): en død nyeste abonnent koster ikke den levende et minut ----------
/// Rigtige modtagere på 127.0.0.1 (tilfældig port): verifikationen besvares altid; en begivenhed besvares efter `delay` ms, eller aldrig (null).
async function receiver(delay) {
  const got = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
    const j = JSON.parse(b);
    if (j.type === 'verification') { res.writeHead(200); res.end(JSON.stringify({ challenge: j.challenge })); return; }
    got.push({ at: Date.now(), eventId: req.headers['webhook-id'], body: j });
    if (delay != null) setTimeout(() => { res.writeHead(200); res.end(); }, delay);
  }); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { got, url: `http://127.0.0.1:${srv.address().port}/hook`, close: () => { srv.closeAllConnections(); srv.close(); } };
}
/// En hub med de RIGTIGE standardværdier for leveringen (ingen deliverOpts), rigtig fetch og kun loopback.
function liveHub(rows) {
  let file = null;
  const hub = new E.EventsHub({ enabled: true, allowLoopback: true, store: { load: () => file && JSON.parse(file), save: (o) => { file = JSON.stringify(o); } },
    items: (after, n) => rows.filter(r => r.id > after).slice(0, n), maxItemId: () => 0, waiting: () => rows.length, throttle: { perMinute: 1000, perHour: 10000 }, now: () => clock.t });
  const connect = async (who, rcv) => { await hub.subscribe({ name: E.EVENT_NAME, arguments: {}, delivery: { mode: 'webhook', url: rcv.url, secret: SECRETS[who] } }, CLIENTS[who]); tick(); };
  return { hub, connect };
}
const sleepMs = (ms) => new Promise(r => setTimeout(r, ms));
const waitFor = async (fn, ms) => { const end = Date.now() + ms; while (!fn() && Date.now() < end) await sleepMs(20); return !!fn(); };

await scenario('S9', async () => {
  const live = await receiver(0), dead = await receiver(null);
  const rows = [row(1, 'question', 'er den levende her?', 'Chat Alpha')];
  const { hub, connect } = liveHub(rows);
  await connect('A', live); await connect('C', dead);             // den døde er nyest
  const start = Date.now();
  const first = hub.pump();
  await waitFor(() => live.got.length, 4000);
  const ms = live.got.length ? live.got[0].at - start : null;
  check('L1 (a) én død abonnent + én levende: den levende får begivenheden på under 2 s', ms != null && ms < 2000 && dead.got.length >= 1, ms == null ? 'intet efter 4 s' : `${ms} ms`);
  if (ms != null) {
    await first;
    const tried = dead.got.length;
    rows.push(row(2, 'question', 'og den næste?', 'Chat Beta'));
    const again = Date.now();
    const second = hub.pump();
    await waitFor(() => live.got.length >= 2, 4000);
    const ms2 = live.got.length >= 2 ? live.got[1].at - again : null;
    check('L1 (a2) den døde er markeret: næste begivenhed går direkte til den levende, uden at vente på den døde', ms2 != null && ms2 < 500 && dead.got.length === tried, `${ms2} ms, døde forsøg ${tried} -> ${dead.got.length}`);
    if (ms2 != null) await second;
  }
  live.close(); dead.close();
});

await scenario('S9b', async () => {
  const slow = await receiver(2500);                              // eneste abonnent, svarer langsomt, men svarer
  const { hub, connect } = liveHub([row(1, 'question', 'langsom?', 'Chat Alpha')]);
  await connect('A', slow);
  await hub.pump();
  const s = hub.summary().subscriptions[0];
  check('L1 (a3) er der ingen anden at gå til, afbrydes en langsom modtager ikke: kvitteret i første forsøg', s?.last?.status === 'acked' && s.last.attempts === 1 && s.cursor === 1 && slow.got.length === 1, list([s?.last, s?.cursor, slow.got.length]));
  slow.close();
});

// ---------- S10 (L2): et nyt abonnement får det, der stadig venter - det går ikke til en ældre samtale ----------
await scenario('S10', async () => {
  const w = world();
  let max = 0;
  w.hub.o.maxItemId = () => max;
  await w.connect('A');
  w.mode.A = 503;                                                 // A tager intet: punkterne venter
  w.rows.push(row(1, 'question', 'venter', 'Chat Alpha'), row(2, 'done', 'venter også', 'Chat Beta')); max = 2;
  await w.hub.pump();
  const r = await w.connect('B');                                 // B forbinder sig EFTER at punkterne kom
  w.mode.A = 200;
  await w.hub.pump();
  check('L2 (b) efterslæbet går til den senest forbundne (B), ikke til den ældre (A)', list(w.ids('B')) === list(['item-1', 'item-2']) && w.ids('A').length === 0 && r.cursor === '0', list([r.cursor, w.posts.map(p => [p.who, p.eventId, p.code])]));
  const fresh = world();
  fresh.hub.o.maxItemId = () => 7;
  const f = await fresh.connect('A');
  check('L2 (b) det allerførste abonnement starter stadig ved det nyeste punkt (ingen gammel historik)', f.cursor === '7', f.cursor);
});

// ---------- S11 (L3): mindst én gang - en gentagelse kan kendes ----------
await scenario('S11', async () => {
  const w = world();
  await w.connect('A'); await w.connect('B');
  w.mode.B = 'throw';                                             // intet svar: B kan have fået den
  w.rows.push(row(1, 'question', 'kom den frem?', 'Chat Alpha'));
  await w.hub.pump();
  const b = w.to('B', 'item-1')[0], a = w.to('A', 'item-1')[0];
  check('L3 (c) intet svar fra den ene, så går samme eventId til den næste, mærket data.redelivery = true', !!b && !!a && a.body.data.redelivery === true && b.body.data.redelivery === undefined && E.EVENT_SCHEMA.properties.redelivery?.type === 'boolean', list([b?.body.data, a?.body.data]));
  const no = world();
  await no.connect('A'); await no.connect('B');
  no.mode.B = 503;                                                // modtageren sagde nej: ikke modtaget
  no.rows.push(row(1, 'question', 'afvist', 'Chat Alpha'));
  await no.hub.pump();
  check('L3 (c) sagde modtageren nej (503), er det ikke en mulig gentagelse', no.to('A', 'item-1').length === 1 && no.to('A', 'item-1')[0].body.data.redelivery === undefined, list(no.to('A').map(p => p.body.data)));
  const later = world();
  await later.connect('A');
  later.mode.A = 'throw';
  later.rows.push(row(1, 'question', 'senere runde', 'Chat Alpha'));
  await later.hub.pump();
  later.mode.A = 200; later.posts.length = 0;
  await later.hub.pump();
  later.rows.push(row(2, 'question', 'ny', 'Chat Beta'));
  await later.hub.pump();
  check('L3 (c) mærket følger begivenheden til næste runde og smitter ikke af på den næste', later.to('A', 'item-1')[0]?.body.data.redelivery === true && later.to('A', 'item-2')[0]?.body.data.redelivery === undefined, list(later.posts.map(p => [p.eventId, p.body.data.redelivery])));
});

clearTimeout(watchdog);
console.log(fails.length ? `\n${fails.length} RØD` : '\nalt grønt');
process.exit(fails.length ? 1 : 0);
