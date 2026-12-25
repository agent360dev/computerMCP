#!/usr/bin/env python3
"""G1: one broken rule per isolated copy, red at the named HTTP assertion, then restored green.
TMPDIR="$PWD/.tmp" python3 -B test/remote-decisions-mutanter.py --logs <report>/mutanter
--check checks anchors/syntax only; --only selects comma-separated mutant names.
"""
import argparse
import importlib.util
from pathlib import Path
import sys

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("http_mutations", Path(__file__).with_name("remote-koe-http-mutanter.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
runner.TEST_FILE = "test/remote-decisions-http.mjs"
runner.SELECT_ENV = "DECISIONS_HTTP_ONLY"
TOOLS = runner.REMOTE + "tools.js"
STATE = runner.REMOTE + "state.js"
runner.MUTANTS = []


def mutant(name, case, before, after, assertion):
    runner.MUTANTS.append((name, case, TOOLS, before, after, "DUMP G1 " + assertion))


mutant('open', 'open', 'points.push({ id: p.id, chat: p.chat, status: p.status, kategori: p.kategori,',
       "points.push({ id: p.id, chat: p.chat, status: p.status, kategori: 'wrong',", 'open points and manager fields survive HTTP')
mutant('closed', 'closed', 'if (closed.has(p.status.trim().toLowerCase()) ||', 'if (false ||', 'closed statuses never appear')
mutant('chat', 'filters', 'a.chat && p.chat !== a.chat', 'false', 'chat filter is exact')
mutant('kategori', 'filters', 'a.kategori && p.kategori !== a.kategori', 'false', 'kategori filter combines with chat')
mutant('unique', 'unique', '{ session_id: active[0].session_id,', "{ session_id: 'wrong-session',", 'exactly one live label gives its session id')
mutant('missing', 'missing', 'const named = sessions.filter(s => s.label === name);', 'const named = sessions.filter(s => s.label.startsWith(name));', 'unknown label never guesses a session')
mutant('ambiguous', 'ambiguous', 'active.length === 1 ?', 'active.length >= 1 ?', 'duplicate live labels have no session id')
mutant('dead', 'dead', "live?.some(l => l.sessionId === s.session_id)", 'true', 'inactive registration has no session id')
mutant('unknown', 'unknown', "const unknown = live === null && named.some(s => s.agent === 'claude');", 'const unknown = false;', 'unavailable process list never guesses')
mutant('untrusted', 'untrusted', "const render = () => untrusted(T('Åbne beslutningspunkter", "const render = () => ((label, data) => label + '\\n' + data)(T('Åbne beslutningspunkter", 'all source text is fenced as untrusted data')
mutant('read-scope', 'readonly', "{ name: 'bridge_decisions', scope: 'read',", "{ name: 'bridge_decisions', scope: 'execute',", 'read scope advertises READONLY and can read')
mutant('annotations', 'readonly', "annotations: { ...READONLY, title: 'Open decisions from project chats' }", "annotations: { ...ACTING, title: 'Open decisions from project chats' }", 'read scope advertises READONLY and can read')
mutant('no-write', 'readonly', 'bridge_decisions(a) {', "bridge_decisions(a) {\n    this.bridge().db.prepare(\"INSERT INTO deliveries (session_id, instruction) VALUES ('fixture', 'unauthorized')\").run();", 'read creates no delivery and leaves source intact')
mutant('project-list', 'project', 'PROJECT_TV.has(t.name) || PROJECT_PRIVATE.has(t.name)', 'PROJECT_TV.has(t.name)', 'project chat cannot discover decisions')
mutant('project-call', 'project', 'if (own && who.projectChat && PROJECT_PRIVATE.has(name))', 'if (false)', 'project chat direct call is refused without data')
mutant('source', 'source', "return text(T('Beslutningskilden er ikke sat op: config.decisionsDir mangler. Ingen status-filer er læst.'));", "return text('Ingen åbne punkter.');", 'unconfigured source is stated honestly')
mutant('unreadable', 'source', "return text(T('Beslutningskilden kan ikke læses. Kontrollér config.decisionsDir; åbne punkter er ukendte.'));", "return text('Ingen åbne punkter.');", 'unreadable source is not an empty decision list')
mutant('count', 'count', 'MAX_POINTS = 50', 'MAX_POINTS = 500', 'point ceiling and pagination keep every point')
mutant('pagination', 'count', 'out.next_offset = next < points.length ? next : null;', 'out.next_offset = null;', 'point ceiling and pagination keep every point')
mutant('chars', 'chars', 'MAX_CHARS = 24000', 'MAX_CHARS = 240000', 'character ceiling preserves JSON and complete words')
mutant('redaction-size', 'chars', 'if (render().length > MAX_CHARS - 64)', 'if (JSON.stringify(out).length > MAX_CHARS - 64)', 'character ceiling preserves JSON and complete words')
mutant('files', 'invalid', 'MAX_FILE = 1024 * 1024', 'MAX_FILE = 2 * 1024 * 1024', 'bad oversized and linked sources do not leak')
mutant('execute', 'gates', 'if (!auth?.scopes?.includes(scope)) {', "if (!auth?.scopes?.includes(scope) && !['bridge_send', 'bridge_decide'].includes(name)) {", 'decisions do not bypass execute gates')
mutant('terminal', 'gates', 'if (own?.terminal && !control.terminalOn()) {', 'if (false) {', 'existing send and decide still require Terminal access')

mutant('decision-col', 'realdata', '  if (col) return col[1];', '  if (col && false) return col[1];', 'review L3: tekst is the decision column, with recommendation, deadline and what happens if nothing is done')
mutant('advice', 'realdata', "...(typeof p.mig === 'string' && p.mig.trim() ? { anbefaling: clip(p.mig, 300) } : {}),", '', 'review L3: tekst is the decision column, with recommendation, deadline and what happens if nothing is done')
mutant('elsewhere', 'realdata', "p.ord?.match(WORDS_ELSEWHERE)", "null", 'review L4: words that point to another chat, a gl-name or the press window get no session id')
mutant('gl-name', 'realdata', "|\\bgl-[0-9a-z]{2,3}\\b|trykvindue", "", 'review L4: words that point to another chat, a gl-name or the press window get no session id')
mutant('cwd', 'realdata', "...(active[0].cwd ? { chat_cwd: active[0].cwd } : {})", '', "review L4: words for THIS chat (or with no target) keep the owner\'s session id")
mutant('struck', 'realdata', " || /^~~/.test(String(p.kolonner['#'] ?? '').trim())", '', 'review: a struck-through row is not open')
mutant('exported', 'realdata', "exported_at: exported, ", '', 'review L8: the export time is shown per file')
runner.MUTANTS.append(('tilde', 'tilde', STATE, "  if (typeof c.decisionsDir === 'string') c.decisionsDir = c.decisionsDir.replace(/^~(?=$|\\/)/, homedir());   // review L7\n", '', 'DUMP G1 review L7: ~ in decisionsDir is the home folder'))
mutant('codex', 'codex', ": s.agent === 'codex' && !openCodex.includes(s));", ": heldOpenBy(s.transcript).length > 0);", 'review L5: a registered Codex chat that is not open can receive, so it is routed')

mutant('mixed', 'routing', "const elsewhere = p.ord?.match(WORDS_ELSEWHERE)", "const elsewhere = /denne chat/.test(p.ord || '') ? null : p.ord?.match(WORDS_ELSEWHERE)", 'mixed negated and foreign labels never get a session id')
mutant('negation', 'routing', " || p.ord?.match(WORDS_NEGATED)", "", 'mixed negated and foreign labels never get a session id')
mutant('foreign-label', 'routing', "(foreign ? [foreign.label] : null)", "null", 'mixed negated and foreign labels never get a session id')
mutant('registered', 'routing', "registered_at: new Date(active[0].registered_at).toISOString(), ", "", 'renamed target exposes registration time and cwd')
mutant('metadata-count', 'metadata', "[...pageFiles].slice(0, 16)", "[...pageFiles]", 'metadata count ceiling is sixteen entries')
mutant('metadata-size', 'metadata', "if (render().length > MAX_CHARS) { delete exported[file]; break; }", "", 'metadata is bounded without displacing any of 128 points')
mutant('metadata-page', 'metadata', "[...pageFiles].slice(0, 16)", "[...exportTimes.keys()].slice(0, 16)", 'metadata describes only the current page')

selection = argparse.ArgumentParser(add_help=False)
selection.add_argument('--only')
args, rest = selection.parse_known_args()
sys.argv = [sys.argv[0], *rest]
if args.only:
    names = set(args.only.split(','))
    unknown = names - {m[0] for m in runner.MUTANTS}
    if unknown:
        selection.error('Unknown mutants: ' + ', '.join(sorted(unknown)))
    runner.MUTANTS = [m for m in runner.MUTANTS if m[0] in names]

if __name__ == '__main__':
    raise SystemExit(runner.main())
