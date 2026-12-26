// D19 (K3): koen gaar selv videre - ChatGPT skal ikke reaktiveres for hvert punkt.
//
// Hvad proeven maaler (kun det ChatGPT faktisk faar: INSTRUCTIONS, vaerktoejsbeskrivelserne og svarene fra bridge_send,
// bridge_decide og bridge_close - ingen anden dels fil kraeves):
//   (a) efter et afgjort punkt (bridge_send, bridge_decide approve/close, bridge_close) siger svaret, at ChatGPT kalder bridge_next
//       med det samme og gaar videre, til koeen er tom eller sat paa pause - og at det staar i INSTRUCTIONS og i de tre beskrivelser.
//       Naar koeen er tom eller sat paa pause, siger svaret stop - ikke «fortsaet».
//   (b) hvor ejeren skal godkende ordlyden (naeste punkt er en godkendelsesanmodning), siger svaret VENT og ikke «fortsaet med det
//       samme»; INSTRUCTIONS siger ogsaa, hvor der ventes.
//   (c) med vaekning TIL (config events.enabled, laest naar serveren starter) siger INSTRUCTIONS ikke laengere, at ChatGPT ikke kan
//       tale eller starte selv; med vaekning FRA (standard, eller false) siger den det stadig.
//   (d) en vaekning foerer til bridge_next: INSTRUCTIONS (vaekning TIL) siger, at en vaekningsbesked betyder, at ChatGPT kalder
//       bridge_next med det samme.
// Proeven binder sig ikke til hele saetninger: den leder efter vaerktoejsnavnet bridge_next taet paa et «med det samme»-ord
// (immediately, at once, straight away, right away, without waiting/asking, automatically, in the same turn) uden nej-ord imellem,
// efter ordet «wait» (ikke «waiting») ved siden af person/godkend, efter «empty» og «pause(d)» ved stop, og efter vaekningsord
// (wake, event, notification, bridge.item_ready) i samme saetning som bridge_next. Svarene maales uden den indrammede visning
// (<<<BEGIN DATA FROM THE MAC>>>), der er en chats egne ord.
//
// Rod = exit 1 med «RØD: ...»-linjer. Opsaetningsfejl = exit 2. Kun Node's egne moduler, intet net, alt i et eget tmp-trae.

import { mkdtempSync, realpathSync, rmSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let BASE;
try { BASE = realpathSync(mkdtempSync(join(tmpdir(), 'remote-koe-fortsaet-'))); }
catch (e) { console.error(`OPSAETNING: kan ikke oprette tmp-mappe: ${e.message}`); process.exit(2); }
process.on('exit', () => { try { rmSync(BASE, { recursive: true, force: true }); } catch { /* ryddes af styresystemet */ } });
const opsaet = (msg) => { console.error(`OPSAETNING: ${msg}`); process.exit(2); };

const D = { home: join(BASE, 'home'), remote: join(BASE, 'remote'), state: join(BASE, 'state'), bin: join(BASE, 'bin'), projects: join(BASE, 'projects'), proj: join(BASE, 'proj') };
for (const d of Object.values(D)) mkdirSync(d, { recursive: true });
const LIVE = join(BASE, 'live.json'), CLAUDE = join(D.bin, 'claude');
writeFileSync(LIVE, '[]');
// en falsk «claude», der kun kan liste sessioner (som test/remote-afsender.mjs) - intet andet startes
writeFileSync(CLAUDE, `#!${process.execPath}\nconst fs = require('fs'); const a = process.argv.slice(2);\nif (a[0] === 'agents') { process.stdout.write(fs.readFileSync(${JSON.stringify(LIVE)}, 'utf8')); process.exit(0); }\nprocess.exit(99);\n`, { mode: 0o755 });
for (const k of Object.keys(process.env)) if (/^(CMCP_|CLAUDECODE$|CLAUDE_CODE_)/.test(k)) delete process.env[k];
const ENV = { HOME: D.home, CMCP_REMOTE_DIR: D.remote, CMCP_STATE_DIR: D.state, CMCP_CLAUDE_BIN: CLAUDE, CMCP_CLAUDE_PROJECTS: D.projects,
  CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0', CMCP_STATUS_IKON: '0', CMCP_MONITOR_NOTIFY: '0', CMCP_LANGUAGE: 'en' };
Object.assign(process.env, ENV);

// tools.js henter Model Context Protocol-pakken, som en frisk kopi uden node_modules ikke har. Som i test/aktivitet-loft.mjs: proeven arbejder paa en kopi
// af mcp-server/ i BASE, hvor pakkens navne er stand-ins. Koden der proeves er den samme tekst; pakken, nettet og originalen roeres ikke.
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
} catch (e) { opsaet(`kan ikke lave kopien af mcp-server i tmp: ${e.message}`); }
const url = (...p) => pathToFileURL(join(MS, ...p)).href;

let Bridge, RemoteTools, REMOTE_TOOLS;
try {
  ({ Bridge } = await import(url('remote', 'bridge.js')));
  ({ RemoteTools, REMOTE_TOOLS } = await import(url('remote', 'tools.js')));
} catch (e) { opsaet(`et modul kunne ikke hentes: ${e?.stack || e}`); }

const fails = [];
const check = (label, cond, detail = '') => {
  const ok = !!cond;
  console.log(`${ok ? 'OK  ' : 'RØD: '}${label}${detail !== '' && detail != null ? ' - ' + String(detail).replace(/\s+/g, ' ').slice(0, 330) : ''}`);
  if (!ok) fails.push(label);
  return ok;
};
const section = async (navn, fn) => {
  try { await fn(); } catch (e) { check(`${navn}: kørte uden at kaste`, false, String(e?.stack || e).split('\n').slice(0, 3).join(' | ')); }
};

// ---------- maaleinstrumenterne: kun vaerktoejsnavne og faa ord, aldrig hele saetninger ----------
const flat = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const FENCE = /<<<BEGIN DATA FROM THE MAC[^\n]*>>>[\s\S]*?<<<END DATA FROM THE MAC>>>/g;
// svaret uden den indrammede visning (og uden visningens egen overskrift): det serveren selv siger til ChatGPT
const outside = (t) => flat(String(t ?? '').replace(FENCE, ' ').replace(/Next in the queue - a view only[^\n]*/g, ' ').replace(/Next in the queue: it could not be read[^\n]*/g, ' '));
const IMM = /\b(immediately|at once|straight away|right away|without (?:waiting|being asked|asking|prompting|delay)|automatically|in the same (?:turn|answer|reply|response))\b/gi;
const NEG = /\b(not|never|no|cannot|nor)\b|n['’]t\b/i;
// stedet i teksten hvor bridge_next staar inden for 120 tegn fra et «med det samme»-ord, uden nej-ord imellem (eller lige foran); -1 = findes ikke
const atOnceAt = (t) => {
  const s = flat(t), imms = [...s.matchAll(IMM)].map(m => m.index);
  for (const m of s.matchAll(/bridge_next/g)) for (const i of imms) {
    const lo = Math.min(m.index, i), hi = Math.max(m.index, i);
    if (hi - lo > 120) continue;
    if (NEG.test(s.slice(Math.max(0, lo - 25), hi))) continue;
    return lo;
  }
  return -1;
};
const EMPTY = /\b(empty|nothing (?:more|else|left)|no (?:more|further|other) items?)\b/i, PAUSE = /\bpause[d]?\b/i;
// «til koeen er tom eller sat paa pause» staar lige ved «med det samme»-stedet
const goesOnUntil = (t) => { const at = atOnceAt(t); if (at < 0) return false; const w = flat(t).slice(Math.max(0, at - 120), at + 340); return EMPTY.test(w) && PAUSE.test(w); };
const sentences = (t) => flat(t).split(/(?<=[.!?])\s+/);
// en saetning der siger VENT (ordet wait, ikke waiting/waits) om personen/ejeren og en godkendelse - ikke «how many wait after it»
const waitSentence = (t) => sentences(t).find(s => /\b(wait|hold off|hold back|stop here|stop there)\b/i.test(s) && /\b(person|owner|user)\b/i.test(s)
  && /\b(approv\w*|decid\w*|yes|go-ahead|agree\w*|confirm\w*|ready)\b/i.test(s) && !/\b(how many|more) wait\b/i.test(s));
const tail = (t, n = 300) => { const s = flat(t); return s.length > n ? '…' + s.slice(-n) : s; };

const ans = (r) => (r?.content || []).map(c => c.text).join('\n');
const lastBlock = (r) => String(r?.content?.at?.(-1)?.text ?? '');
const VIEW = /^Next in the queue - a view only[^\n]*\n<<<BEGIN DATA FROM THE MAC[^\n]*>>>\n([\s\S]*)\n<<<END DATA FROM THE MAC>>>\s*$/;
const viewOf = (r) => { const m = VIEW.exec(lastBlock(r)); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } };

// ---------- opsaetning: en rigtig Bridge og rigtige vaerktoejer i BASE, med en falsk claude ----------
const b = new Bridge();
const tools = new RemoteTools({ control: { remoteEnabled: true, terminalOn: () => true, terminalOnFor() { return true; }, terminalUntilFor() { return 0; } },
  projects: { roots: [D.proj] }, jobs: null, status: null, computer: null, whiteboard: null, version: 'test', postbud: { onDemand: false } });
tools.bridge = () => b;
const AUTH = { clientId: 'c2', extra: { clientName: 'ChatGPT' } };
const live = [];
const mk = (name) => {
  const sid = randomUUID(), cwd = join(D.proj, name); mkdirSync(cwd, { recursive: true });
  b.register({ agent: 'claude', sessionId: sid, label: `chat ${name}`, cwd, transcript: null, waitMinutes: 0 });
  live.push({ id: sid.slice(0, 8), sessionId: sid, name, cwd, kind: 'interactive', status: 'busy', pid: process.pid, startedAt: Date.now() - 3600_000 });
  writeFileSync(LIVE, JSON.stringify(live));   // alle chats travle (ingen vaekning, ingen start) - og alle staar paa listen foer det foerste kald
  return { sid, cwd };
};
const T0 = Date.now();
const put = (c, body, min) => { const it = b.enqueue({ agent: 'claude', sessionId: c.sid, body }).item; b.db.prepare('UPDATE items SET created_at = ? WHERE id = ?').run(T0 - min * 60_000, it.id); return b.item(it.id); };
const ACTION = 'rm -rf /tmp/d19-proeve-handling && echo klar';
const putApproval = (c, min) => {
  const ap = b.reportTurn({ agent: 'claude', sessionId: c.sid, body: `Jeg vil gerne gøre én ting.\n\n\`\`\`cmcp-approval\n${JSON.stringify({ action: ACTION, risk: 'high', why: 'prøve D19' })}\n\`\`\`\nMå jeg?`, verified: true });
  b.db.prepare('UPDATE items SET created_at = ? WHERE id = ?').run(T0 - min * 60_000, ap.item.id);
  return ap;
};
const ids = () => JSON.stringify(b.queueOrder().map(i => i.id));
const needs = (cond, what) => { if (!cond) opsaet(`opstillingen holder ikke (uafhængigt af D19): ${what}`); };
const present = async () => {
  const t = ans(await tools.bridge_next({})), m = /presentation_id (p_[0-9a-f]+)/.exec(t);
  needs(m, `bridge_next gav ingen presentation_id: ${flat(t).slice(0, 160)}`);
  return m[1];
};

const C = {};
for (const n of ['a', 'b', 'd', 'f', 't1', 'o', 'x', 't2', 'n', 'p']) C[n] = mk(n);

// ---------- A: et afgjort punkt, og et almindeligt punkt venter bagefter ----------
await section('A', async () => {
  const qa = put(C.a, 'Chat A spørger: skal jeg køre migrationen?', 10), qb = put(C.b, 'Chat B spørger: må jeg slette cachen?', 8);
  const qd = put(C.d, 'Chat D spørger: hvilken branch skal jeg bruge?', 6), rf = put(C.f, 'Chat F er færdig, og rapporten ligger klar i mappen.', 4);
  needs(ids() === JSON.stringify([qa.id, qb.id, qd.id, rf.id]), `koen er ikke [A, B, D, F]: ${ids()}`);

  const r1 = await tools.bridge_send({ session_id: C.t1.sid, instruction: 'D19 prøve: en fri instruktion til chat T1.', wait_seconds: 0 }, AUTH);
  needs(viewOf(r1)?.next?.item_id === qa.id && viewOf(r1).next.approval_request !== true, `efter bridge_send skulle naeste vaere almindeligt punkt A: ${lastBlock(r1).slice(0, 200)}`);
  const stepA = (label, r, nextId) => {
    needs(viewOf(r)?.next?.item_id === nextId && viewOf(r).next.approval_request !== true, `${label}: naeste skulle vaere almindeligt punkt ${nextId}: ${lastBlock(r).slice(0, 200)}`);
    const t = outside(ans(r));
    check(`a ${label}: svaret siger, at ChatGPT kalder bridge_next med det samme`, atOnceAt(t) >= 0, `svaret uden visningen: «${tail(t)}»`);
    check(`a ${label}: ...og at det gaar, til koeen er tom eller sat paa pause`, goesOnUntil(t), `svaret uden visningen: «${tail(t)}»`);
    check(`a ${label}: ...og visningen er stadig svarets sidste blok`, VIEW.test(lastBlock(r)));
  };
  stepA('bridge_send', r1, qa.id);

  const p2 = await present();
  stepA('bridge_decide approve', await tools.bridge_decide({ presentation_id: p2, decision: 'approve', instruction: 'D19 prøve: den godkendte tekst til chat A.' }, AUTH), qb.id);
  const p3 = await present();
  stepA('bridge_decide close', await tools.bridge_decide({ presentation_id: p3, decision: 'close' }, AUTH), qd.id);
  stepA('bridge_close', await tools.bridge_close({ item_id: qd.id, reason: 'prøve D19' }, AUTH), rf.id);

  // koeen toem: sidste punkt lukkes - svaret siger stop, ikke «fortsaet»
  const last = await tools.bridge_close({ item_id: rf.id, reason: 'prøve D19' }, AUTH), t = outside(ans(last));
  needs(viewOf(last)?.next === null && viewOf(last).queue === 'ACTIVE', `koen skulle vaere tom: ${lastBlock(last).slice(0, 200)}`);
  check('a koeen tom: svaret siger, at koeen er tom og at ChatGPT stopper', EMPTY.test(t) && /\b(stop|nothing)\b/i.test(t), `svaret uden visningen: «${tail(t)}»`);
  check('a koeen tom: ...og siger ikke, at bridge_next kaldes med det samme', atOnceAt(t) < 0, tail(t));
});

// ---------- B: naeste punkt er en godkendelsesanmodning - der VENTES ----------
await section('B', async () => {
  const qo = put(C.o, 'Chat O spørger: skal jeg bruge main?', 12), ap = putApproval(C.x, 8);
  needs(!!ap.approval && ids() === JSON.stringify([qo.id, ap.item.id]), `koen skulle vaere [O, godkendelsesanmodningen]: ${ids()}`);
  const stepB = (label, r) => {
    const v = viewOf(r);
    needs(v?.next?.item_id === ap.item.id && v.next.approval_request === true, `${label}: naeste skulle vaere godkendelsesanmodningen: ${lastBlock(r).slice(0, 200)}`);
    const t = outside(ans(r));
    check(`b ${label}: svaret siger vent (ordet wait/hold off/stop here ved person og godkendelse)`, !!waitSentence(t), `svaret uden visningen: «${tail(t)}»`);
    check(`b ${label}: ...og siger ikke, at bridge_next kaldes med det samme`, atOnceAt(t) < 0, `svaret uden visningen: «${tail(t)}»`);
  };
  const po = await present();
  stepB('bridge_decide close, naeste er en anmodning', await tools.bridge_decide({ presentation_id: po, decision: 'close' }, AUTH));
  stepB('bridge_send, naeste er en anmodning', await tools.bridge_send({ session_id: C.t2.sid, instruction: 'D19 prøve: en fri instruktion til chat T2.', wait_seconds: 0 }, AUTH));
  const qn = put(C.n, 'Chat N spørger: skal jeg rydde op?', 2);
  needs(ids() === JSON.stringify([ap.item.id, qn.id]), `koen skulle vaere [anmodningen, N]: ${ids()}`);
  stepB('bridge_close, naeste er en anmodning', await tools.bridge_close({ item_id: qn.id, reason: 'prøve D19' }, AUTH));
});

// ---------- C: koeen sat paa pause - svaret siger stop ----------
await section('C', async () => {
  const qp = put(C.p, 'Chat P spørger: skal jeg stoppe serveren?', 1);
  tools.bridge_pause({});
  let r;
  try { r = await tools.bridge_close({ item_id: qp.id, reason: 'prøve D19' }, AUTH); } finally { tools.bridge_resume({}); }
  needs(viewOf(r)?.queue === 'PAUSED', `koen skulle vaere sat paa pause: ${lastBlock(r).slice(0, 200)}`);
  const t = outside(ans(r));
  check('a koeen sat paa pause: svaret siger, at koeen er paa pause og at ChatGPT stopper', PAUSE.test(t) && /\bstop\b/i.test(t), `svaret uden visningen: «${tail(t)}»`);
  check('a koeen sat paa pause: ...og siger ikke, at bridge_next kaldes med det samme', atOnceAt(t) < 0, tail(t));
});

// ---------- vaerktoejsbeskrivelserne: den tekst ChatGPT laeser om de tre vaerktoejer ----------
await section('beskrivelser', async () => {
  for (const name of ['bridge_send', 'bridge_decide', 'bridge_close']) {
    const d = (REMOTE_TOOLS || []).find(t => t.name === name)?.description || '';
    check(`a beskrivelsen af ${name}: siger, at ChatGPT kalder bridge_next med det samme, til koeen er tom eller sat paa pause`, goesOnUntil(d), `«${tail(d, 260)}»`);
  }
});

// ---------- INSTRUCTIONS i tre indstillinger: ingen config, vaekning slukket, vaekning taendt (laest naar serveren starter) ----------
const insFor = (cfg, navn) => {
  const dir = join(BASE, `remote-${navn}`); mkdirSync(dir, { recursive: true });
  if (cfg) writeFileSync(join(dir, 'config.json'), JSON.stringify(cfg));
  const code = `const T = await import(${JSON.stringify(url('remote', 'tools.js'))}); process.stdout.write('\\n@@INS@@' + JSON.stringify(T.INSTRUCTIONS), () => process.exit(0));`;
  const out = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code],
    { env: { PATH: process.env.PATH, ...ENV, CMCP_REMOTE_DIR: dir }, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });
  const i = out.lastIndexOf('@@INS@@');
  return flat(JSON.parse(out.slice(i + 7)));
};
let INS = null;
try {
  INS = { standard: insFor(null, 'standard'), fra: insFor({ events: { enabled: false } }, 'fra'), til: insFor({ events: { enabled: true } }, 'til') };
  needs(Object.values(INS).every(s => /^Computer MCP Remote:/.test(s)), 'INSTRUCTIONS kunne ikke laeses i alle tre indstillinger');
} catch (e) { opsaet(`INSTRUCTIONS kunne ikke laeses i en egen proces: ${String(e?.message || e).slice(0, 300)}`); }

const CANT = /\b(cannot|can't|can not)\b[^.]{0,40}\b(speak|start)\b/i;
await section('INSTRUCTIONS', async () => {
  // (c) vaekning FRA er uaendret; vaekning TIL fjerner «kan ikke tale eller starte selv»
  check('c vaekning FRA (ingen config): INSTRUCTIONS siger stadig, at ChatGPT ikke kan tale eller starte selv', CANT.test(INS.standard));
  check('c vaekning FRA (events.enabled false): INSTRUCTIONS siger stadig, at ChatGPT ikke kan tale eller starte selv', CANT.test(INS.fra));
  check('c vaekning TIL (events.enabled true): INSTRUCTIONS siger ikke laengere, at ChatGPT ikke kan tale eller starte selv', !CANT.test(INS.til), (CANT.exec(INS.til) || [''])[0]);
  // (d) en vaekning foerer til bridge_next
  const wakeS = sentences(INS.til).find(s => /\b(wake|woken|wakes|event|notification|bridge\.item_ready)\b/i.test(s) && atOnceAt(s) >= 0);
  check('d vaekning TIL: INSTRUCTIONS siger, at en vaekningsbesked faar ChatGPT til at kalde bridge_next med det samme', !!wakeS, wakeS || 'ingen saetning har baade et vaekningsord og bridge_next med det samme');
  // (a)/(b) i INSTRUCTIONS - begge indstillinger
  for (const [navn, ins] of Object.entries(INS)) {
    check(`a INSTRUCTIONS (${navn}): ChatGPT kalder bridge_next med det samme efter et afgjort punkt, til koeen er tom eller sat paa pause`, goesOnUntil(ins));
    check(`b INSTRUCTIONS (${navn}): der ventes, hvor ejeren skal godkende ordlyden`, !!waitSentence(ins));
    check(`INSTRUCTIONS (${navn}): en instruktion sendes stadig kun efter at personen har godkendt de praecise ord`, /\bONLY after the person approved the exact words\b/i.test(ins));
  }
});

if (fails.length) { console.log(`RØD: ${fails.length} af prøvens tjek mangler (se linjerne ovenfor)`); process.exit(1); }
console.log('OK  alle tjek grønne');
process.exit(0);
