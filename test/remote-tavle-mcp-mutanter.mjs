// B8 · mutants for the project-chat adapter (mcp-server/remote/tavle-mcp.js): each one removes ONE rule, and the end-to-end
// test (test/remote-tavle-mcp.mjs) must turn red on the check that guards that rule - not on a crash, not on another check.
//
//   TAVLE_RELEASE=<test board folder> node --no-warnings test/remote-tavle-mcp-mutanter.mjs
//
// A mutant is a COPY next to the adapter (mcp-server/remote/.tavle-mcp-mutant-<id>.js, so its own imports resolve), run with
// CMCP_TAVLE_MCP=<copy>, and deleted afterwards. The adapter itself is never touched: its sha256 is checked before and after.
// MUTANT_PAR (default 4) runs that many at once.

import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REMOTE = join(ROOT, 'mcp-server', 'remote');
const SRC = join(REMOTE, 'tavle-mcp.js');
const TEST = join(ROOT, 'test', 'remote-tavle-mcp.mjs');
const orig = readFileSync(SRC, 'utf8');
const sha = (t) => createHash('sha256').update(t).digest('hex');
const before = sha(orig);

/// [id, what is removed, the check that must turn red, [[find, replace], ...] - every find must match exactly once]
const MUTANTS = [
  ['M1', 'det faste præfiks «Chat · » fjernet', /^A2 /, [["export const ACTOR_PREFIX = 'Chat · ';", "export const ACTOR_PREFIX = '';"]]],
  ['M2', 'taint falsk', /^T1 /, [['proxy.call(name, p.args, actor, { taint: true })', 'proxy.call(name, p.args, actor, { taint: false })']]],
  ['M3', 'genlæsning af service.json fjernet (læst én gang)', /^R3 /, [['const proxy = new TavleProxy();', 'const proxy = new TavleProxy(); { let s0 = null; const svc0 = proxy.svc.bind(proxy); proxy.svc = () => (s0 ??= svc0()); }']]],
  ['M4', 'værktøjsfilteret fjernet', /^L1 /, [['.filter((t) => t && ALLOWED.has(t.name))', '.filter((t) => t)'], ['if (!ALLOWED.has(name)) return', 'if (false) return']]],
  ['M5', 'whose: <ejerens stak>-afvisningen fjernet', /^W1 /, [["if (Object.hasOwn(a0, 'whose') && a0.whose === OWNER_STACK) return { refuse: WHOSE_REFUSAL };", '']]],
  ['M6', 'modellens actor/_meta i args stoles på', /^A6 /, [['proxy.call(name, p.args, actor, { taint: true })', 'proxy.call(name, p.args, args?.actor ?? actor, args?._meta ?? { taint: true })']]],
  ['M7', 'navnet renses ikke («·» og længde)', /^A3 /, [['return ACTOR_PREFIX + cleanName(name);', 'return ACTOR_PREFIX + (name || NO_NAME);']]],
  ['M8', 'det ene nye forsøg fjernet', /^R1 /, [['for (let t = 0; t < 2000 && stamp(proxy) === before; t += 100) await sleep(100);\n    return await fn();', 'throw e;']]],
  ['M9', 'artifact_set må bruge ejerens markering', /^S1 /, [["if (name === 'artifact_set' && !(typeof a.artifact === 'string' && a.artifact.trim() && typeof a.component === 'string' && a.component.trim())) return { refuse: SELECTION_REFUSAL };", '']]],
  ['M10', 'tilladt-listen gjort til en skjult-liste', /^L3 /, [['.filter((t) => t && ALLOWED.has(t.name))', '.filter((t) => t && !HIDDEN.has(t.name))'], ['if (!ALLOWED.has(name)) return', 'if (HIDDEN.has(name)) return']]],
  ['M11', 'whose bliver i skemaet', /^L6 /, [["if ('whose' in props) {", 'if (false) {']]],
  ['M12', 'whose tvinges ikke til "assistant"', /^L6 /, [["a.whose = 'assistant';", '']]],
  ['M13', 'svarene indhegnes ikke som data', /^K2 /, [['untrusted(`Tavlen · ${name}`, scrub(proxy, c.text))', 'c.text']]],
  ['M14', 'en tavle, der ikke kører, siges ikke klart', /^N1 /, [["if (e?.code === 'ENOENT' || /not running/.test(e?.message || '') || e?.cause?.code === 'ECONNREFUSED') return DOWN;", '']]],
  ['M15', 'ingen besked, når tavlen kommer igen', /^N2 /, [['if (watching) return;', 'return;']]],
  ['M16', 'tools/list fejler, mens tavlen er nede', /^N1 /, [['watch(); return { tools: [] }; }', 'throw e; }']]],
  ['M17', 'whiteboard_open og whiteboard_zoom tilladt igen', /^O1 /, [["  'whiteboard_create', 'whiteboard_update',", "  'whiteboard_create', 'whiteboard_open', 'whiteboard_zoom', 'whiteboard_update',"], ["  ...['whiteboard_open', 'whiteboard_zoom'].map(", "  ...[].map("]]],
  // ---------- the review's findings (20/11), built as fixes: each one removed again ----------
  ['M18', 'F1: artifact_set tjekker med String() (false/0 slipper igennem)', /^S2 /, [["typeof a.artifact === 'string' && a.artifact.trim() && typeof a.component === 'string' && a.component.trim()", "String(a.artifact ?? '').trim() && String(a.component ?? '').trim()"]]],
  ['M19', 'F2: tavlen på skærmen/TV\'et spærrer ikke', /^V1 /, [['return b.onDisplay && !b.private ?', 'return false ?']]],
  ['M20', 'F2: delbare artefakter kan ændres (revise-vagten væk)', /^V3 /, [['if (g?.macOnly === true) return null;', 'return null;']]],
  ['M21', 'F2: kan tilstanden ikke måles, skrives der alligevel', /^V6 /, [['const no = await displayGuard(proxy, actor, name, p.args, tool);', 'const no = await displayGuard(proxy, actor, name, p.args, tool).catch(() => null);']]],
  ['M22', 'F2: tilstanden huskes i stedet for at blive målt', /^(V1|V4) /, [['export async function displayGuard(proxy, actor, name, args, tool) {', "const _cached = new Map();\nexport async function displayGuard(proxy, actor, name, args, tool) { const k = name + '|' + JSON.stringify([args.whiteboard, args.artifact]); if (_cached.has(k)) return _cached.get(k); const v = await displayGuard0(proxy, actor, name, args, tool); _cached.set(k, v); return v; }\nasync function displayGuard0(proxy, actor, name, args, tool) {"]]],
  ['M23', 'F3: whiteboard_decide og task_prepare tilladt igen', /^O3 /, [["  'whiteboard_privacy',\n]);", "  'whiteboard_privacy', 'whiteboard_decide', 'task_prepare',\n]);"], ["  ...['whiteboard_decide', 'task_prepare'].map(", "  ...[].map("]]],
  ['M24', 'F4: et ulæseligt svar sendes igen', /^X7d /, [['const notReached = (e) => e?.beforeSend === true ||', 'const notReached = (e) => e instanceof SyntaxError || e?.beforeSend === true ||']]],
  ['M25', 'F5: navnet er ikke en tilladt-liste', /^A7 /, [['if (/[\\p{L}\\p{N}_.-]/u.test(ch)) {', 'if (!/\\p{M}/u.test(ch)) {']]],
  ['M26', 'F6: omdøbning tilladt', /^U1 /, [["if (name === 'whiteboard_update' && Object.hasOwn(a, 'name')) return { refuse: RENAME_REFUSAL };", '']]],
  ['M27', 'review R1: nøglen renses ikke', /^K4 /, [["if (typeof k === 'string' && k.length >= 16) s = s.split(k).join('[nøgle]');", 'void k;']]],
  ['M28', 'review R2: genprøvning, efter tavlen fik kaldet (forbindelsen døde)', /^X7c /, [["|| e?.cause?.code === 'ECONNREFUSED' || /answered 401\\b/.test(e?.message || '');", "|| e?.cause?.code === 'ECONNREFUSED' || e?.cause?.code === 'UND_ERR_SOCKET' || /answered 401\\b/.test(e?.message || '');"]]],
  ['M29', 'review R3: tavlens afvisninger indhegnes ikke', /^K5 /, [["(c?.type === 'text' ? {", "(c?.type === 'text' && !r?.isError ? {"]]],
  // ---------- the delta review (87f3285) ----------
  ['M30', 'delta RD1: artifact_create regnes som «ny» og slipper TV-vagten', /^V1 /, [["export const WRITE_TARGET = { whiteboard_create: 'new',", "export const WRITE_TARGET = { whiteboard_create: 'new', artifact_create: 'new',"]]],
  ['M31', 'delta N1: vagten citerer tavlens navn igen', /^V7 /, [['idOf(b.id, /^b_[0-9a-f]{12}$/)', "String(b.name ?? '')"]]],
  ['M32', 'delta N6: en tavle, der ikke findes, siges som «kunne ikke måle»', /^V8 /, [["if (/^Refused: No whiteboard\\b/.test(t)) throw", 'if (false) throw']]],
];

const PAR = Number(process.env.MUTANT_PAR) || 4;
const results = [];
// measured 20/11: the job gate's emergency brake (memory pressure 4) killed a run halfway and left six copies behind. A copy
// of THIS run's mutants left by an earlier, killed run goes at the start; a stop signal takes the running tests and the copies
// this run made. Never another run's copies: five runners side by side once deleted each other's mutants mid-test (20/11).
const made = new Set();
const fileOf = (id) => join(REMOTE, `.tavle-mcp-mutant-${id}.js`);
const kids = new Set();
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { for (const c of kids) { try { c.kill('SIGTERM'); } catch { /* gone */ } } for (const f of made) rmSync(f, { force: true }); process.exit(130); });
function runOne([id, what, must, edits]) {
  let text = orig;
  for (const [f, r] of edits) {
    const n = text.split(f).length - 1;
    if (n !== 1) return Promise.resolve({ id, what, ok: false, why: `ankeret findes ${n} gange: ${f.slice(0, 60)}` });
    text = text.replace(f, () => r);
  }
  const file = fileOf(id);
  writeFileSync(file, text); made.add(file);
  return new Promise((res) => {
    const c = spawn(process.execPath, ['--no-warnings', TEST], { env: { ...process.env, CMCP_TAVLE_MCP: file }, stdio: ['ignore', 'pipe', 'pipe'] });
    kids.add(c);
    let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('exit', (code) => {
      kids.delete(c); rmSync(file, { force: true });
      const dumps = out.split('\n').filter((l) => l.startsWith('DUMP ')).map((l) => l.slice(5));
      const hit = dumps.some((l) => must.test(l));
      // the check that guards the rule must be red. A crash LATER (a step that leaned on the removed rule) does not make it
      // survive - but a crash alone, without that check red, never counts (it is a red that proves nothing)
      const crash = dumps.some((l) => /^kørsel uden undtagelse/.test(l));
      try { writeFileSync(join(process.env.TMPDIR || '/tmp', `mutant-${id}-proeve.log`), out); } catch { /* the verdict stands without it */ }
      res({ id, what, code, ok: code === 1 && hit, why: code === 1 ? (hit ? '' : `rød på noget andet: ${dumps.join(' | ').slice(0, 200)}`) : `exit ${code} - ${code === 0 ? 'GRØN: mutanten overlevede' : 'prøven kørte ikke'}`, crash, dumps });
    });
  });
}
// MUTANT_IDS=M1,M3 runs only those (one job each through the job gate, so a brake costs one mutant, not the run)
const only = (process.env.MUTANT_IDS || '').split(',').map((x) => x.trim()).filter(Boolean);
const queue = MUTANTS.filter(([id]) => !only.length || only.includes(id));
if (only.length && queue.length !== only.length) { console.log(`ukendt mutant i MUTANT_IDS=${only.join(',')}`); process.exit(2); }
for (const [id] of queue) rmSync(fileOf(id), { force: true });
await Promise.all(Array.from({ length: PAR }, async () => { while (queue.length) { const m = queue.shift(); const r = await runOne(m); results.push(r); console.log(`${r.ok ? 'DRÆBT    ' : 'OVERLEVER'} ${r.id} ${r.what}${r.ok ? ` - rød på ${r.dumps.length} tjek, heriblandt det forventede${r.crash ? ' (og et følgenedbrud bagefter)' : ''}` : ` - ${r.why}`}`); } }));

const after = sha(readFileSync(SRC, 'utf8'));
const left = [...made].filter((f) => existsSync(f));   // this run's copies; another run's are its own business
console.log(`\nadapteren urørt: ${after === before ? 'ja' : 'NEJ'} (sha256 ${after.slice(0, 12)}) · mutantfiler tilbage: ${left.length}`);
const bad = results.filter((r) => !r.ok);
console.log(bad.length || after !== before || left.length ? `\nIKKE ALLE DRÆBT: ${bad.map((r) => r.id).join(', ')}` : `\nALLE ${results.length} MUTANTER DRÆBT`);
process.exit(bad.length || after !== before || left.length || !existsSync(SRC) ? 1 : 0);
