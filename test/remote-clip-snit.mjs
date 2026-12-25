// Integration del 3a (gl-47 21/11-2026): B11's snit på tekst, ejeren ser, skærer på HELE tegn (guidens `clip`), ikke på UTF-16-enheder.
//
// Hvorfor: `.slice(0, n)` kan klippe midt i et surrogatpar (et emoji er to enheder). Halvdelen bliver til U+FFFD, når teksten gemmes
// i køen eller skrives til status.json - en halv emoji i panelet og i ChatGPT's svar. Guiden (review 20/11 fund 1) rettede det for
// sine egne steder; B11 og panelet kom til efter guidens base og brugte stadig `.slice`. Her er stederne, hvor B11 skærer tekst, der vises.
//
// Hver prøve lægger et emoji PRÆCIS over grænsen: n-1 almindelige tegn, så emojiet, så en hale. Med `.slice(0, n)` giver det
// n-1 tegn og en halv emoji (U+FFFD efter lagring); med `clip(…, n)` giver det n tegn, og emojiet er helt.
//   C1  setLimit            limit_what, 40              (bridge.js)
//   C2  resumeFailed        resume_error, 300           (bridge.js)
//   C3  markUnreachable     blocked_reason, 300         (bridge.js)
//   C4  markStale           chattens navn, 40           (bridge.js)
//   C5  markStale           hele linjen, 300            (bridge.js)
//   C6  returnUnstarted     API-fejlens tekst, 40 og 24 (bridge.js), plus tredje forsøg
//   C7  toolRunningOf       værktøjets navn, 40         (overview.js)
//   C8  postbud             stderr fra `claude --bg --resume`, 300 (postbud.js - udtrykket fra kilden, kørt)
//   C9  modulet             «submit failed: …», 200     (register.ts - udtrykket fra kilden, kørt)
//   C10 plainLine           den ene linje, 100 (99 + «…»), også via queueLine (overview.js - integrationsreviewet 21/11 F3)
//   G   intet `.slice(0, …)` på tekst står tilbage i de fire filer - uanset grænsen (F3: vagten så kun 24|40|200|300 og overså
//       `max - 1`). Id-, hash- og listesnit og tekst, der kun læses af kode, er undtaget ved navn, ligesom de ældre visningssnit fra
//       live 27ad04b, hver med hvorfor. Et nyt snit på tekst er rødt, til det bruger clip eller får sin egen linje her.
//   K   kontrol: en tekst uden emoji ved grænsen skæres stadig præcis ved n (loftet er ikke ændret)
// Mutanterne (en rettelse tages tilbage ad gangen) står i OVERBLIK/mutanter-clip-snit.py.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const ROOT = process.env.CLIP_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
await import(join(ROOT, 'test', 'ryd-op.mjs')); await import(join(ROOT, 'test', 'egen-tilstand.mjs'));
const SRC = join(ROOT, 'mcp-server', 'remote');
const TMP = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'clip-')));
const REMOTE = join(TMP, 'remote'), PROJECTS = join(TMP, 'projects'), HOME = join(TMP, 'home');
for (const d of [REMOTE, PROJECTS, HOME, join(TMP, 'codex')]) mkdirSync(d, { recursive: true });
Object.assign(process.env, { CMCP_REMOTE_DIR: REMOTE, CMCP_CLAUDE_PROJECTS: PROJECTS, CMCP_CODEX_SESSIONS: join(TMP, 'codex'), HOME,
  CMCP_REMOTE_TEST: '1', CMCP_REMOTE_KEYCHAIN: '0', CMCP_MONITOR_NOTIFY: '0' });
const { clip } = await import(join(SRC, 'state.js'));
const { Bridge } = await import(join(SRC, 'bridge.js'));
const { toolRunningOf, plainLine, queueLine, ATTENTION_LINE } = await import(join(SRC, 'overview.js'));

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 900) : ''}`); if (!c) fails.push(l); };
const EMOJI = '😀';                                       // ét tegn, to UTF-16-enheder
const pad = (n, c = 'x') => c.repeat(n);
const broken = (s) => typeof s !== 'string' || s.includes('�') || !s.isWellFormed();
const show = (s) => JSON.stringify(String(s).length > 60 ? `…${String(s).slice(-44)}` : String(s));
const chars = (s) => Array.from(String(s)).length;

const b = new Bridge(REMOTE);
let n = 0;
const session = (label = 'chat') => {
  const sid = `${String(++n).padStart(8, '0')}-aaaa-4bbb-8ccc-0000000000cc`;
  b.db.prepare('INSERT INTO sessions (session_id, agent, label, registered_at) VALUES (?, ?, ?, ?)').run(sid, 'claude', label, Date.now());
  return sid;
};
const delivery = (sid, { status = 'pending', via = null, attempts = 0, ago = 7 * 3600_000 } = {}) => {
  const t = Date.now() - ago;
  return Number(b.db.prepare('INSERT INTO deliveries (agent, session_id, instruction, status, via, created_at, delivered_at, attempts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('claude', sid, 'Ordre', status, via, t, status === 'handed_over' ? t : null, attempts).lastInsertRowid);
};
const row = (id) => b.db.prepare('SELECT * FROM deliveries WHERE id = ?').get(id);

try {
  // ---- K kontrol først: uden emoji er loftet uændret ----
  { const sid = session(); b.setLimit(sid, { until: Date.now() + 3600_000, what: pad(50, 'w') });
    check('K a text without an emoji at the limit is still cut at exactly 40 (the cap is unchanged)', b.session(sid).limit_what === pad(40, 'w'), show(b.session(sid).limit_what)); }

  // ---- C1 setLimit ----
  { const sid = session(); b.setLimit(sid, { until: Date.now() + 3600_000, what: pad(39, 'w') + EMOJI + 'tail' });
    const got = b.session(sid).limit_what;
    check('C1 setLimit: an emoji on the 40th character is kept whole (never a half emoji / U+FFFD)', !broken(got) && got === pad(39, 'w') + EMOJI, show(got)); }

  // ---- C2 resumeFailed ----
  { const sid = session(); b.resumeFailed(sid, pad(299) + EMOJI + 'tail');
    const got = b.session(sid).resume_error;
    check('C2 resumeFailed: an emoji on the 300th character of the reopen error is kept whole', !broken(got) && got === pad(299) + EMOJI, show(got)); }

  // ---- C3 markUnreachable ----
  { const sid = session(), d = delivery(sid, { ago: 60_000 }); b.markUnreachable(sid, pad(299) + EMOJI + 'tail');
    const got = row(d).blocked_reason;
    check('C3 markUnreachable: an emoji on the 300th character of the reason is kept whole', row(d).blocked_kind === 'unreachable' && !broken(got) && got === pad(299) + EMOJI, show(got)); }

  // ---- C4 / C5 markStale ----
  { const label = pad(39, 'L') + EMOJI + 'tail', sid = session(label), d = delivery(sid);
    b.markStale(row(d), b.session(sid), 'its chat is closed - a reopen');
    const got = row(d).blocked_reason;
    check('C4 markStale: an emoji on the 40th character of the chat name is kept whole', row(d).blocked_kind === 'stale' && !broken(got) && got.includes(`to ${pad(39, 'L')}${EMOJI} and has not gone in`), show(got)); }
  { // C5: where the 300th UTF-16 unit of the whole line falls is measured, not guessed: the text before «where» is fixed
    const sid = session('chat'), dp = delivery(sid), dq = delivery(sid);
    b.markStale(row(dp), b.session(sid), 'PROBE');
    const P = row(dp).blocked_reason.indexOf('(PROBE') + 1;
    b.markStale(row(dq), b.session(sid), pad(299 - P, 'w') + EMOJI + pad(60, 'z'));
    const got = row(dq).blocked_reason;
    check('C5 markStale: the line is 300 characters, and an emoji on the 300th is kept whole', P > 40 && P < 200 && !broken(got) && got.endsWith(EMOJI) && chars(got) === 300, `P ${P} · ${show(got)} · ${chars(got)} characters`); }

  // ---- C6 returnUnstarted: API-fejlens tekst ----
  { const sid = session(), d = delivery(sid, { status: 'handed_over', via: 'prompt-hook' });
    b.returnUnstarted(sid, null, { limit: null, error: pad(39, 'E') + EMOJI + 'tail' });
    const got = row(d).error;
    check('C6a returnUnstarted: an emoji on the 40th character of an API error (no limit) is kept whole', !broken(got) && got.includes(`(${pad(39, 'E')}${EMOJI})`), show(got)); }
  { const sid = session(), d = delivery(sid, { status: 'handed_over', via: 'prompt-hook' });
    b.returnUnstarted(sid, null, { limit: { until: Date.now() + 3600_000, known: false, what: 'usage' }, error: pad(23, 'E') + EMOJI + 'tail' });
    const got = row(d).error;
    check('C6b returnUnstarted: an emoji on the 24th character of a limit with no reset time is kept whole', !broken(got) && got.includes(`(${pad(23, 'E')}${EMOJI}, no reset time)`), show(got)); }
  { const sid = session(), d = delivery(sid, { status: 'handed_over', via: 'prompt-hook', attempts: 2 });
    const out = b.returnUnstarted(sid, null, { limit: null, error: pad(39, 'E') + EMOJI + 'tail' });
    const r = row(d);
    check('C6c returnUnstarted: the third try (failed for the owner) keeps the emoji whole, in both columns', out.failed.includes(d) && r.status === 'failed' && !broken(r.error) && !broken(r.blocked_reason)
      && r.error.includes(`(${pad(39, 'E')}${EMOJI})`) && r.blocked_reason === r.error, `${r.status} · ${show(r.error)}`); }

  // ---- C7 overview.js: værktøjets navn ----
  { const f = join(PROJECTS, 'tool.jsonl');
    writeFileSync(f, JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: pad(39, 't') + EMOJI + 'tail', input: {} }] } }) + '\n');
    const got = toolRunningOf(f)?.name;
    check('C7 toolRunningOf: an emoji on the 40th character of a tool name is kept whole', !broken(got) && got === pad(39, 't') + EMOJI, show(got)); }

  // ---- C8 postbud.js: udtrykket fra kilden, kørt ----
  { const line = readFileSync(join(SRC, 'postbud.js'), 'utf8').split('\n').filter(l => /const why = `exit \$\{e\.code/.test(l));
    let got = null, why = '';
    if (line.length === 1) { try { got = new Function('clip', 'e', line[0].trim().replace(/^const why = /, 'return ')); why = got(clip, { code: 1, stderr: ` ${pad(299)}${EMOJI}tail \n` }); } catch (e) { why = `FEJL ${e.message}`; } }
    check('C8 postbud: an emoji on the 300th character of what `claude --bg --resume` printed is kept whole (the expression from postbud.js, run)',
      line.length === 1 && !broken(why) && why === `exit 1: ${pad(299)}${EMOJI}`, `${line.length} line(s) · ${show(why)}`); }

  // ---- C9 register.ts: udtrykket fra kilden, kørt, og modulet kan stadig indlæses ----
  { const src = readFileSync(join(SRC, 'bridge-mod', 'hooks', 'register.ts'), 'utf8');
    const m = /(`submit failed: \$\{[^}]*\}`)/.exec(src);
    let why = '';
    if (m) { try { why = new Function('err', `return ${m[1]};`)(pad(199) + EMOJI + 'tail'); } catch (e) { why = `FEJL ${e.message}`; } }
    check('C9 the mod: an emoji on the 200th character of «submit failed: …» is kept whole (the expression from register.ts, run)', !!m && !broken(why) && why === `submit failed: ${pad(199)}${EMOJI}`, show(why));
    let loads = false; try { const mod = await import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(src)).toString('base64')}`); loads = typeof mod.register === 'function'; } catch (e) { loads = e.message; }
    check('C9 ...and register.ts still loads as a module (types stripped)', loads === true, loads); }

  // ---- C10 overview.js plainLine: den ene linje i «Chats og kø» og i stemmens svar (integrationsreviewet 21/11 F3) ----
  { const t = pad(ATTENTION_LINE - 2) + EMOJI + ' resten af linjen', got = plainLine(t), q = queueLine({ state: 'blocked', reason: t, owner: 'systemet' });
    check('C10 plainLine: an emoji on the 99th character of the one line is kept whole, then «…» (100 characters)', !broken(got) && got === pad(ATTENTION_LINE - 2) + EMOJI + '…' && chars(got) === ATTENTION_LINE, show(got));
    check('C10 ...the same line through queueLine (the voice\'s and the panel\'s)', !broken(q) && q === got, show(q));
    check('C10 ...control: 150 plain characters are still cut at exactly 100 (the cap is unchanged)', plainLine(pad(150, 'y')) === pad(ATTENTION_LINE - 1, 'y') + '…' && ATTENTION_LINE === 100, show(plainLine(pad(150, 'y')))); }

  // ---- G kildevagt: ALLE `.slice(0, …)` i de fire filer, uanset grænsen ----
  // Undtaget ved navn, hver med hvorfor. Alt andet er tekst, der vises, og skal bruge clip (et nyt snit er rødt, til det står her).
  const EXEMPT = [
    // id'er (session-id'er, filnavne): ASCII, et surrogatpar kan ikke stå i dem
    [/\b(f|sid|succ|session_id|session|supersedes)\.slice\(0, 8\)|String\((oldId|sid|s\?\.session_id \|\| '')\)\.slice\(0, 8\)|\bf\.slice\(0, -6\)/g, 'id'],
    [/\.digest\('hex'\)\.slice\(0, \d+\)/g, 'hash (hex)'],
    // lister, ikke tekst
    [/\]\.slice\(0, 50\)|m\.chats\.slice\(0, 200\)|\.filter\(Boolean\)\.slice\(0, 5\)|\.sort\(\(a, b\) => b\[1\] - a\[1\]\)\.slice\(0, 50\)|\.sort\(\(a, b\) => b\.mtime - a\.mtime\)\.slice\(0, Math\.min\(100, limit\)\)|\.split\(' '\)\.filter\(Boolean\)\.slice\(0, 80\)|\.slice\(0, 3\)\.toLowerCase\(\)/g, 'liste / månedsnavn'],
    // tekst, der kun læses af kode (et mønster, et fingeraftryk), aldrig vises
    [/first\.slice\(0, 1500\)|String\(text \|\| ''\)\.slice\(0, 1500\)|const head = t\.slice\(0, 800\)|\.trim\(\)\.slice\(0, n\);/g, 'kun læst af kode'],
    // ældre visningssnit, der står på live 27ad04b - ikke B11's og ikke denne rettelses (STATUS-integration.md, «Rettelser efter fletningsreview»)
    [/detail: why\.slice\(0, 200\)|\.join\(', '\)\.slice\(0, 120\)|whole\.slice\(0, 12_000\)|String\(action \|\| ''\)\.trim\(\)\.slice\(0, 2000\)|title\.replace\(\/\\s\+\/g, ' '\)\.slice\(0, 140\)|t\.slice\(0, MESSAGE_CHARS\)|\.join\(' '\)\.trim\(\)\.slice\(0, 140\)/g, 'ældre, på live 27ad04b'],
  ];
  { const files = ['bridge.js', 'overview.js', 'postbud.js', join('bridge-mod', 'hooks', 'register.ts')];
    const hits = files.flatMap(f => readFileSync(join(SRC, f), 'utf8').split('\n').map((l, i) => [f, i + 1, l])
      .filter(([, , l]) => !/^\s*\/\//.test(l))
      // Array.from(…).slice is code points: whole characters; everything exempt by name is taken out of the line first
      .filter(([, , l]) => /\.slice\(0, ?[^)]/.test(EXEMPT.reduce((x, [re]) => x.replace(re, '∅'), l.replace(/Array\.from\([^;]*?\)\.slice\(0, \d+\)/g, '∅'))))
      .map(([f2, i, l]) => `${f2}:${i} ${l.trim().slice(0, 70)}`));
    check('G no `.slice(0, …)` is left on text in bridge.js, overview.js, postbud.js or register.ts, whatever the limit (a new one must use clip)', hits.length === 0, hits.join(' | '));
    // the guard itself can see: a line like the old plainLine is a hit (positive control - integration review F3)
    const probe = 'return t.length > max ? `${t.slice(0, max - 1)}…` : t;';
    check('G ...and it sees a cut like the old plainLine (`.slice(0, max - 1)`): positive control', /\.slice\(0, ?[^)]/.test(EXEMPT.reduce((x, [re]) => x.replace(re, '∅'), probe))); }
} catch (e) {
  check('the probe ran to the end', false, e.stack?.split('\n').slice(0, 3).join(' | ') || e.message);
}
b.close?.();
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join('; ')}` : '\nALT BESTAAET: CLIP-SNIT (B11\'s text cuts keep whole characters: queue, error lines, tool name, postbud, the mod)');
process.exit(fails.length ? 1 : 0);
