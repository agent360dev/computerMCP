// #1199 D1: the panel (remote-panel, Swift) in English by default, Danish as a choice - the same rule as mcp-server/remote/i18n.js.
// The panel's own logic files and I18n.swift are compiled with test/i18n-panel-harness.swift (no window) and run:
//   E1  CMCP_LANGUAGE=en: a representative set of the panel's texts (guide, sidebar, Oversigt's cards, the queue, the trash,
//       permissions, the push gate) comes out in English - the exact English
//   E2  ...and no key asked for in English lacks a translation (panelMissingEnglish() is empty)
//   E3  every L("…") in remote-panel/Sources (read from the source, \(…) -> {}) and every Danish title shown through L(da:) has
//       its English in the dictionary - nothing in the panel can fall back to Danish in English
//   E4  every entry keeps its values: the same number of {} in English as in Danish; no Danish letter in an English text
//   D1  CMCP_LANGUAGE=da: the same texts are byte for byte what the panel showed before #1199 (the Danish is the key)
//   P1  the choice: CMCP_LANGUAGE first (trimmed, any case), else config.json `language` ("da"), else English
//   S1  the app reads config.json's `language` (App.swift, with Paths); I18n.swift itself has no Paths, so a harness can compile it alone
//   I1  (0.5.5, question 5 «ét sprog») no fixed text outside the translation: every place the panel shows a text is read from the
//       source, and every literal with letters in it goes through L() - only «Emergency STOP», the app's name and ChatGPT stay as they
//       are; the instrument is calibrated on planted texts first. With E2-E4 that is: all Danish when Danish is chosen, all English
//       when English is
// Run: node --no-warnings test/i18n-panel.mjs   Exit 0 = all passed · 1 = DUMP
//   At 0 DUMP the test removes its own i18np-* work folder; at DUMP the folder stays.
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'i18np-')));
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };

// ---------- the harness: the panel's own files, nothing copied ----------
const FILES = ['I18n.swift', 'ApprovalLogic.swift', 'ConnectGuideLogic.swift', 'NavigationLogic.swift', 'QueueLogic.swift', 'PurgeLogic.swift',
  'PermissionLogic.swift', 'ProcessRun.swift', 'CodeIdentity.swift', 'SkubportLogic.swift', 'NowLogic.swift', 'TerminalLogic.swift', 'WhiteboardLogic.swift'];
const H = join(BASE, 'i18n-harness');
execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
  '-module-cache-path', join(BASE, 'swift-cache'), '-o', H, ...FILES.map(f => join(SRC, f)), join(ROOT, 'test', 'i18n-panel-harness.swift')],
  { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });
const baseEnv = { ...process.env }; delete baseEnv.CMCP_LANGUAGE; delete baseEnv.FAKE_CONFIG_LANGUAGE;
const run = (env, args = []) => JSON.parse(execFileSync(H, args, { env: { ...baseEnv, ...env }, encoding: 'utf8', timeout: 120_000 }).trim().split('\n').pop());
const EN = run({ CMCP_LANGUAGE: 'en' }), DA = run({ CMCP_LANGUAGE: 'da' });

// what each text says, in the order: [the harness's value, Danish before #1199, English]
const pick = (R) => [
  R.guide.quickOffNote, R.guide.measured, R.guide.notTried, R.guide.chatgptStep0, R.guide.claudeCodeLabel, R.guide.macLine, R.guide.hintOther,
  R.guide.placeholder, R.guide.tokenCommand, R.guide.namedCopy, ...R.approveShown, ...R.pages, ...R.now, ...R.steps, ...R.waited,
  R.summary, ...R.mayNames, R.commonLabel, R.purge.confirm, R.purge.touchID, R.purge.gone409, R.purge.unclear500, R.purge.empty,
  R.perm.note, R.perm.refusal, R.perm.placement, R.perm.settings, ...R.touch,
];
const DANISH = [
  'Slå Remote access til. Så står den midlertidige adresse her.', 'Målt og virker', 'Ikke prøvet live endnu', 'Åbn chatgpt.com/plugins i en browser.', '1 · Tilføj',
  'På Mac\'en: anmodningen dukker op øverst på «Nu» under «Venter på dig» med «Sender koden til chatgpt.com». Tjek, at koden er den samme som i browseren, og tryk «Godkend - kun læse» eller «Godkend med udførelse». Begge kræver Touch ID eller Mac\'ens adgangskode.',
  'Navnet har klienten selv valgt og er ikke bevist. Kun adressen siger, hvor koden går hen.',
  '‹adressen›', "printf 'Tunnel-token (vises ikke): '; read -rs T; echo; printf '%s' \"$T\" | '/n' '/c.js' set-tunnel-token; unset T",
  '"tunnel": { "mode": "named", "publicUrl": "https://mac.ditdomæne.dk" }', 'Godkend - kun læse', 'Godkend med udførelse',
  'Nu', 'Forbindelser', 'Tavle & TV', 'Fejl og advarsler', 'Mere',
  '2 chats', '3 tryk', 'Terminal: fra for alle', 'Terminal: til for ChatGPT til 16.00', 'Terminal står til for 1 platform uden forbindelse', 'Midlertidig adresse: den skifter, når Remote startes igen.',
  'ChatGPT kan ikke sende til chats eller vække dem: Terminal er fra.', '3 tavler · på skærmen: Plan · 1 skærm forbundet', 'Start', 'ChatGPT · læse + udføre · sidst set 14.02',
  '2 åbne chats står uden for køen · 1 venter på dig',
  'sendt', 'modtaget', 'i gang', 'blokeret', 'under 1 min', '12 min', '2 t 5 min', '3 døgn',
  '1 venter på dig · 1 arbejder + 1 ukendt · 0 inaktive', 'Se', 'Sende', 'Vække', 'Alle chats:',
  '«Plan» slettes permanent, med alle versioner. Det kan ikke fortrydes.', 'slette tavlen «Plan» permanent. Det kan ikke fortrydes',
  '«Plan» ligger ikke i papirkurven (409) - den er måske lagt tilbage. Intet er slettet.', 'Tavle-tjenesten meldte en fejl (500): «boom».', 'Intet er slettet for altid endnu.',
  'givet i macOS, men panelet skal genstartes, før den virker', 'Kun appen dk.agent360.computer-mcp.remote kan rette sin egen tilladelse - denne kører som x.y. Intet er ændret.',
  'Panelet kører fra /Users/x/A.app. Det skal ligge i Programmer (/Applications/Computer MCP Remote.app): macOS knytter tilladelserne til appen, og installationen (deploy-local.sh) lægger den dér.',
  'Systemindstillinger › Anonymitet og sikkerhed › Tilgængelighed',
  '2 timer', 'Tændt til kl. 16.00', 'slå terminal, Claude Code og Codex til for ChatGPT (abcdefgh) i 2 timer',
  'holde ChatGPT (abcdefgh) forbundet, til du fjerner den - den slutter stadig efter 30 dage uden brug', 'med udførelse: terminal, Claude Code, Codex, handlinger i apps',
];
const ENGLISH = [
  'Turn on Remote access. Then the temporary address appears here.', 'Measured and working', 'Not tried live yet', 'Open chatgpt.com/plugins in a browser.', '1 · Add',
  'On the Mac: the request appears at the top of «Now» under «Waiting for you» with «Redirects to chatgpt.com». Check that the code is the same as in the browser, and press «Approve - read only» or «Approve with execution». Both require Touch ID or the Mac\'s password.',
  'The client chose the name itself, and it is not proven. Only the address says where the code goes.',
  '‹the address›', "printf 'Tunnel token (not shown): '; read -rs T; echo; printf '%s' \"$T\" | '/n' '/c.js' set-tunnel-token; unset T",
  '"tunnel": { "mode": "named", "publicUrl": "https://mac.example.com" }', 'Approve - read only', 'Approve with execution',
  'Now', 'Connections', 'Whiteboard & TV', 'Errors and alerts', 'More',
  '2 chats', '3 to press', 'Terminal: off for every platform', 'Terminal: on for ChatGPT until 16:00', 'Terminal is on for 1 platform without a connection', 'Temporary address: it changes when Remote starts again.',
  'ChatGPT cannot send to chats or wake them: Terminal is off.', '3 boards · on screen: Plan · 1 display connected', 'Start', 'ChatGPT · read + execute · last seen 14.02',
  '2 open chats are outside the queue · 1 waiting for you',
  'sent', 'received', 'in progress', 'blocked', 'under 1 min', '12 min', '2 h 5 min', '3 days',
  '1 waiting for you · 1 working + 1 unknown · 0 inactive', 'See', 'Send', 'Wake', 'All chats:',
  '«Plan» will be deleted permanently, with all versions. This cannot be undone.', 'delete the board «Plan» permanently. This cannot be undone',
  '«Plan» is not in the trash (409) - it may have been put back. Nothing was deleted.', 'The whiteboard service reported an error (500): «boom».', 'Nothing has been deleted permanently yet.',
  'granted in macOS, but the panel must restart before it works', 'Only the app dk.agent360.computer-mcp.remote can fix its own permission - this one runs as x.y. Nothing was changed.',
  'The panel runs from /Users/x/A.app. It belongs in Applications (/Applications/Computer MCP Remote.app): macOS ties the permissions to the app, and the installation (deploy-local.sh) puts it there.',
  'System Settings › Privacy & Security › Accessibility',
  '2 hours', 'On until 16:00', 'turn on terminal, Claude Code and Codex for ChatGPT (abcdefgh) for 2 hours',
  'keep ChatGPT (abcdefgh) connected until you remove it - it still ends after 30 days without use', 'with execution: terminal, Claude Code, Codex, acting in apps',
];
const diff = (got, want) => got.map((g, i) => g === want[i] ? null : `#${i}: ${JSON.stringify(g)} != ${JSON.stringify(want[i])}`).filter(Boolean);

// ---------- E1-E2: English ----------
const en = pick(EN), da = pick(DA);
check(`E1 English: ${en.length} representative texts (guide, sidebar, cards, queue, trash, permissions) are the exact English`,
  en.length === ENGLISH.length && diff(en, ENGLISH).length === 0, diff(en, ENGLISH).join(' | '));
check('E1 ...the guide\'s prompt is English around the address and the Touch ID line (two values, the placeholder English too)',
  EN.guide.chatgptPrompt.startsWith('Guide me step by step') && EN.guide.chatgptPrompt.includes('the address is https://mac.example.org/mcp.')
  && EN.guide.chatgptPrompt.endsWith('You cannot make that press for me.') && EN.guide.hintLocal.startsWith('Sends back to localhost') && EN.guide.hintLocal.includes(EN.guide.hintOther), EN.guide.chatgptPrompt);
check('E1 ...and the push gate\'s notice and the live steps', /^The push gate guards against agents/.test(EN.pushNotice) && EN.guide.quickSteps.length === 4 && EN.guide.quickSteps[0].startsWith('Turn on «Remote access» at the top of the window.'), JSON.stringify(EN.guide.quickSteps));
check('E2 no key asked for in English lacks English (panelMissingEnglish() is empty)', Array.isArray(EN.missing) && EN.missing.length === 0, JSON.stringify(EN.missing));

// ---------- E3-E4: the dictionary against the source ----------
// a Swift single-line literal at s[i] == '"': the runtime key (escapes decoded, each \(…) -> {}) and where it ends
function swiftLiteral(s, i) {
  let key = '', j = i + 1;
  for (;;) {
    const c = s[j];
    if (c === undefined || c === '\n') throw new Error(`unterminated literal: ${s.slice(i, i + 60)}`);
    if (c === '\\') {
      const n = s[j + 1];
      if (n === '(') {
        let depth = 1, k = j + 2;
        while (depth) { const ch = s[k]; if (ch === '"') { k = swiftLiteral(s, k).end; continue; } if (ch === '(') depth++; else if (ch === ')') depth--; k++; }
        key += '{}'; j = k; continue;
      }
      if (n === 'u') { const m = /^\\u\{([0-9a-fA-F]+)\}/.exec(s.slice(j)); key += String.fromCodePoint(parseInt(m[1], 16)); j += m[0].length; continue; }
      key += { n: '\n', t: '\t', r: '\r', 0: '\0', '"': '"', "'": "'", '\\': '\\' }[n]; j += 2; continue;
    }
    if (c === '"') return { key, end: j + 1 };
    key += c; j++;
  }
}
const used = new Map();
for (const f of readdirSync(SRC).filter(f => f.endsWith('.swift') && f !== 'I18n.swift').sort()) {
  const s = readFileSync(join(SRC, f), 'utf8');
  for (let i = s.indexOf('L("'); i >= 0; i = s.indexOf('L("', i + 1)) {
    if (/[A-Za-z0-9_]/.test(s[i - 1] || '')) continue;
    const { key } = swiftLiteral(s, i + 2);
    if (!used.has(key)) used.set(key, `${f}:${s.slice(0, i).split('\n').length}`);
  }
}
const READ_ONLY_LINE = 'project files in your home folder, chat text, screenshots';   // English in both languages, on purpose: no entry in I18n.swift
const dict = EN.dictionary, viaDa = DA.approveTitles;   // the Danish titles App.swift and the guide show through L(da:)
const untranslated = [...used].filter(([k]) => !(k in dict)).map(([k, at]) => `${at} ${JSON.stringify(k)}`);
check(`E3 every L("…") in the panel's source has English (${used.size} keys in ${new Set([...used.values()].map(v => v.split(':')[0])).size} files)`,
  used.size > 250 && untranslated.length === 0, untranslated.join(' | '));
check('E3 ...and so do the Danish titles shown through L(da:) (ApprovalLogic.swift\'s buttons and caption)', viaDa.length === 4 && viaDa.includes(READ_ONLY_LINE) && viaDa.every(k => k in dict || k === READ_ONLY_LINE), JSON.stringify(viaDa));
const count = (t) => t.split('{}').length - 1;
const badValues = Object.entries(dict).filter(([da, en]) => count(da) !== count(en)).map(([da]) => da);
const danishLeft = Object.entries(dict).filter(([, en]) => /[æøåÆØÅ]/.test(en)).map(([da]) => da);
check(`E4 every one of ${Object.keys(dict).length} entries keeps its values ({} as many in English as in Danish), and no English text has a Danish letter`,
  badValues.length === 0 && danishLeft.length === 0, [...badValues, ...danishLeft].join(' | '));

// ---------- D1: Danish = the key = what the panel showed ----------
check(`D1 Danish: the same ${da.length} texts are byte for byte what the panel showed before #1199`, da.length === DANISH.length && diff(da, DANISH).length === 0, diff(da, DANISH).join(' | '));
check('D1 ...Danish records no missing English', DA.missing.length === 0, JSON.stringify(DA.missing));

// ---------- P1: who chooses ----------
const probe = (env) => run(env, ['--probe']);
const P = {
  envEn: probe({ CMCP_LANGUAGE: 'en' }), envDa: probe({ CMCP_LANGUAGE: 'da' }), envDaLoose: probe({ CMCP_LANGUAGE: ' DA ' }),
  cfgDa: probe({ FAKE_CONFIG_LANGUAGE: 'da' }), cfgEn: probe({ FAKE_CONFIG_LANGUAGE: 'en' }), cfgNone: probe({}), cfgOdd: probe({ FAKE_CONFIG_LANGUAGE: 'Danish' }),
  envWins: probe({ CMCP_LANGUAGE: 'en', FAKE_CONFIG_LANGUAGE: 'da' }), envOther: probe({ CMCP_LANGUAGE: 'fr', FAKE_CONFIG_LANGUAGE: 'da' }),
};
const isDa = (p) => p.danish === true && p.probe === 'Intet kører.', isEn = (p) => p.danish === false && p.probe === 'Nothing is running.';
check('P1 CMCP_LANGUAGE=en -> English, =da -> Danish, « DA » too (trimmed, any case, as i18n.js)', isEn(P.envEn) && isDa(P.envDa) && isDa(P.envDaLoose), JSON.stringify(P));
check('P1 without CMCP_LANGUAGE: config.json `language` "da" -> Danish; "en", none or anything else -> English (the default)',
  isDa(P.cfgDa) && isEn(P.cfgEn) && isEn(P.cfgNone) && isEn(P.cfgOdd), JSON.stringify(P));
check('P1 CMCP_LANGUAGE wins over config.json; a value that is neither da nor en leaves it to config.json', isEn(P.envWins) && isDa(P.envOther), JSON.stringify(P));

// ---------- S1: where config.json is read ----------
const app = readFileSync(join(SRC, 'App.swift'), 'utf8'), i18n = readFileSync(join(SRC, 'I18n.swift'), 'utf8');
check('S1 the app hands I18n.swift config.json\'s `language` (Paths), at start, before the window', /PanelLanguage\.configLanguage = \{\s*\(try\? Data\(contentsOf: Paths\.file\("config\.json"\)\)\)[^\n]*\?\["language"\] as\? String\s*\}/.test(app)
  && app.indexOf('PanelLanguage.configLanguage') < app.indexOf('PanelApp.main()'));
check('S1 ...and I18n.swift has no Paths and reads no file itself (a harness compiles it alone)', !/Paths\.|contentsOf|FileManager/.test(i18n.replace(/\/\/.*$/gm, '')));

// ---------- I1 (0.5.5, question 5 «ét sprog»): no fixed text outside the translation ----------
// Every place the panel shows a text - a view (Text, Label, Button, Section, Toggle, Picker, DisclosureGroup, ProgressView, Link, Menu,
// TextField, .help), a notice, a notification (post), a Touch ID reason (authenticate), a menu choice (TerminalChoice) and a returned
// text (return "…") - is read from the source, and every literal in it with letters must be inside L("…") / L(da: …). Exempt by the
// owner's own choice: «Emergency STOP» (the same name in both languages); and names: the app's own, ChatGPT. A comparison (== "x"),
// an SF Symbol (systemImage:) and an id are no texts.
const SINK = /\b(Text|Label|Button|Section|Toggle|Picker|DisclosureGroup|ProgressView|Link|Menu|TextField|QueuePill|post|authenticate|TerminalChoice)\(|\.help\(|\bnotice = |\breturn (?=")/g;
const EXEMPT = new Set(['Emergency STOP', 'Computer MCP Remote', 'ChatGPT']);
const noComments = (s) => s.split('\n').map(l => { let q = false; for (let i = 0; i < l.length; i++) { if (l[i] === '\\') { i++; continue; } if (l[i] === '"') q = !q; if (!q && l[i] === '/' && l[i + 1] === '/') return l.slice(0, i); } return l; }).join('\n');
// the text of a sink's argument: to its closing parenthesis (a view, a call), to the end of the statement (a notice), or the one literal (return)
function sinkArg(s, at, kind) {
  if (kind === 'return') { const e = swiftLiteral(s, at).end; return s.slice(at, e); }
  let d = kind === 'notice' ? 0 : 1, j = at;
  for (; j < s.length; j++) {
    const c = s[j];
    if (c === '"') { j = swiftLiteral(s, j).end - 1; continue; }
    if (c === '(') d++; else if (c === ')') { d--; if (d === 0 && kind !== 'notice') break; if (d < 0) break; }
    else if ((c === '\n' || c === ';' || c === '}') && kind === 'notice' && d === 0) break;
  }
  return s.slice(at, j);
}
function outsideL(s) {
  const found = [], code = noComments(s);
  for (const m of code.matchAll(SINK)) {
    const kind = m[0].startsWith('return') ? 'return' : m[0].startsWith('notice') ? 'notice' : 'call';
    const a = sinkArg(code, m.index + m[0].length, kind);
    // what is not a text: L(…)'s own key, a comparison, an SF Symbol, an id
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== '"') continue;
      const { key, end } = swiftLiteral(a, i), before = a.slice(Math.max(0, i - 16), i);
      const si = a.lastIndexOf('systemImage:', i), inSymbol = si >= 0 && !a.slice(si, i).includes(',');   // the SF Symbol's expression
      if (inSymbol || /(^|[^A-Za-z0-9_])L\($|L\(da: $|[=!]= $|\bid: $|forInfoDictionaryKey: $|separator: $/.test(before)) { i = end - 1; continue; }
      const t = key.replace(/\{\}/g, ' ').trim();
      if (/[A-Za-zæøåÆØÅ]{2,}/.test(t) && !EXEMPT.has(t)) found.push({ line: code.slice(0, m.index).split('\n').length, text: key });
      i = end - 1;
    }
  }
  return found;
}
// calibration: the instrument flags a planted text in every kind of sink, and nothing that is translated, compared or a symbol
const planted = 'Text("Hello there")\nnotice = "Something went wrong"\npost("A new thing", L("ok"))\nfunc f() -> String { return "Plain words" }\n'
  + 'Text(L("Intet kører."))\nLabel(L("ok"), systemImage: "checkmark.circle")\nLabel(c.title, systemImage: c.level == "ok" ? "checkmark.circle.fill" : c.level == "warn" ? "exclamationmark.triangle.fill" : "xmark.octagon.fill")\nif x == "owner" { }\nButton(a ? L("Ja") : "Nej") { }\nTerminalChoice(hours: 1, title: "1 hour")\n.help("tip text")\nLabel("Emergency STOP", systemImage: "stop")\n';
const cal = outsideL(planted).map(f => f.text);
check('I1 calibration: the instrument flags a planted fixed text in each kind of place (view, notice, notification, return, a branch, a menu choice, a tooltip) - and nothing translated, compared, a symbol or «Emergency STOP»',
  JSON.stringify(cal) === JSON.stringify(['Hello there', 'Something went wrong', 'A new thing', 'Plain words', 'Nej', '1 hour', 'tip text']), JSON.stringify(cal));
const outside = [], sinks = { n: 0 };
for (const f of readdirSync(SRC).filter(f => f.endsWith('.swift') && f !== 'I18n.swift').sort()) {
  const s = readFileSync(join(SRC, f), 'utf8');
  sinks.n += (noComments(s).match(SINK) || []).length;
  for (const x of outsideL(s)) outside.push(`${f}:${x.line} ${JSON.stringify(x.text)}`);
}
check(`I1 no fixed text outside the translation: every text the panel shows (${sinks.n} places in the views, notices, notifications, Touch ID reasons, menu choices and returned texts) goes through L() - only «Emergency STOP», the app's name and ChatGPT stay as they are`,
  sinks.n > 150 && outside.length === 0, outside.join(' | '));

// 0 DUMP: the test removes its own work folder (the harness binary and swift-cache). Only a folder it made itself directly in TMPDIR;
// at DUMP it stays, so the failure can be looked into.
if (fails.length === 0 && basename(BASE).startsWith('i18np-') && dirname(BASE) === realpathSync(process.env.TMPDIR || '/tmp')) rmSync(BASE, { recursive: true, force: true });
console.log(fails.length ? `\nDUMPET: ${fails.length} of ${checks} checks` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
