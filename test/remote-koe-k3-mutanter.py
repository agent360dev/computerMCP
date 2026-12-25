#!/usr/bin/env python3
"""K3 mutations through the real hooks and bridge_delivery over HTTP.

TMPDIR="$PWD/.tmp" python3 test/remote-koe-k3-mutanter.py --logs <report>/mutanter
Uses the existing isolated-copy runner, including disk checks and signal cleanup.
Each mutant must fail its named assertion, then pass after restoring the source.
"""
import importlib.util
from pathlib import Path
import argparse
import sys

spec = importlib.util.spec_from_file_location("http_mutations", Path(__file__).with_name("remote-koe-http-mutanter.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
BRIDGE = runner.REMOTE + "bridge.js"
HOOK = runner.REMOTE + "bridge-hook.js"
GREEN = "    const green = (bell.ring && bell.why === 'status' && !bell.needsOwner) && !asksOwner(item.body);"
runner.MUTANTS = [
    ("terminal-off-reason", "TerminalOff", runner.REMOTE + "tools.js",
     "    if (this.rt.control && !this.rt.control.terminalOn()) return `the chat is ${closed ? 'closed' : 'idle'} and Terminal access is off - Computer MCP starts nothing then (no wake, no reopening); it enters when the owner switches Terminal access on in the panel, or writes in the chat`;\n", "",
     "DUMP TerminalOff HTTP off replaces background promise with Terminal access is off"),
    ("terminal-off-refresh", "TerminalOff", BRIDGE,
     "    if (d?.blocked_at && d.blocked_kind === 'delivery' && !d.completed_at && shape(d.blocked_reason) !== shape(r))\n"
     "      return this.db.prepare(\"UPDATE deliveries SET blocked_reason = ? WHERE id = ? AND blocked_kind = 'delivery'\").run(r, Number(id)).changes;\n", "",
     "DUMP TerminalOff HTTP off replaces background promise with Terminal access is off"),
    ("K3-done", "K3plain", HOOK, "b.markOutcome(sid, turn.item, { stopped: true })", "b.markOutcome(sid, turn.item)",
     "DUMP K3 plain Stop is answered over HTTP"),
    ("K3-same", "K3plain", BRIDGE, "const outcomeAt = plainStop ? now() : item.created_at;", "const outcomeAt = item.created_at;",
     "DUMP K3 a later delivery can receive the same answer text"),
    ("K3-question", "K3ask", BRIDGE, "const answered = plainStop && !bell.needsOwner && !asksOwner(item.body);", "const answered = plainStop;",
     "DUMP K3 question waits for the owner, including words without a question mark"),
    ("K3-anchor", "K3anchor", BRIDGE, GREEN, "    const green = !questionLike(item.body);",
     "DUMP K3 anchor keeps its existing meaning"),
    ("K3-failure", "K3failure", HOOK, "const mode = process.argv[2];",
     "const mode = process.argv[2] === 'claude-stop-failure' ? 'claude-stop' : process.argv[2];",
     "DUMP K3 StopFailure never completes or saves an outcome"),
    ("K3-limit", "K3failure", HOOK, "if (turn?.item && !lim) b.markOutcome", "if (turn?.item) b.markOutcome",
     "DUMP K3 usage-limit Stop has no outcome"),
    ("K3-newest", "K3older", BRIDGE,
     "SELECT * FROM deliveries WHERE session_id = ? AND started_at IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT 1",
     "SELECT * FROM deliveries WHERE session_id = ? AND started_at IS NOT NULL ORDER BY started_at DESC, id DESC",
     "DUMP K3 only the newest started delivery gets the outcome"),
    ("K3-repeat", "K3older", BRIDGE,
     "SELECT * FROM deliveries WHERE session_id = ? AND started_at IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT 1",
     "SELECT * FROM deliveries WHERE session_id = ? AND started_at IS NOT NULL AND completed_at IS NULL AND answered_at IS NULL AND COALESCE(blocked_kind, '') != 'answer' ORDER BY started_at DESC, id DESC LIMIT 1",
     "DUMP K3 repeated Stop never falls back to an older delivery"),
    ("K3-entered", "K3entry", BRIDGE,
     "AND NOT (status = 'handed_over' AND via = 'mod' AND entered_at IS NULL)",
     "AND NOT (status = 'handed_over' AND via = 'mod')",
     "DUMP K3 Stop after mod-enter is answered before mod-done arrives"),
    ("K3-unentered", "K3entry", BRIDGE,
     "AND NOT (status = 'handed_over' AND via = 'mod' AND entered_at IS NULL)", "",
     "DUMP K3 an unentered mod prompt has no outcome"),
    ("K3-text", "K3text", BRIDGE, "outcome_text: d.outcome_text || null", "outcome_text: null",
     "DUMP K3 outcome_text is persisted and exposed over HTTP"),
    ("K3-redact", "K3text", BRIDGE, "clip(redactMarked(item.body).trim(), 600)", "clip(item.body.trim(), 600)",
     "DUMP K3 outcome_text redacts plain and marked keys before clipping"),
    ("K3-summary", "K3text", runner.REMOTE + "tools.js", "clip(redactMarked(r.summary || ''), 200)", "clip(r.summary || '', 200)",
     "DUMP K3 bridge_delivery answer summary also hides marked keys"),
    ("K3-unicode", "K3text", BRIDGE, "clip(redactMarked(item.body).trim(), 600)", "redactMarked(item.body).trim().slice(0, 600)",
     "DUMP K3 outcome_text keeps the first 600 whole characters"),
    ("K3-working", "K3working", BRIDGE, GREEN, GREEN.replace("(bell.ring", "(plainStop || bell.ring"),
     "DUMP K3 anchorless answer keeps its dependent behind the gate"),
    ("K3-fence", "K3text", runner.REMOTE + "tools.js", "return text(untrusted(`Delivery #${d.id} and its receipts", "return text(((l, x) => x)(`Delivery #${d.id} and its receipts",
     "DUMP K3 review L2: bridge_delivery fences the chat-written text as data"),
    ("hook-reason", "HookReason", HOOK, " && b.pendingFor(sid)?.id === w.id ? L`Computer MCP: levering #${w.id} venter:", " ? L`Computer MCP: levering #${w.id} venter:",
     "DUMP hook: ...and an older waiting delivery is still named as the reason"),
    ("hook-reason-held", "HookReason", HOOK, "        : w.status === 'pending' && w.error && b.pendingFor(sid)?.id === w.id ? L`Computer MCP: levering #${w.id} venter:", "        : false ? L`Computer MCP: levering #${w.id} venter:",
     "DUMP hook: a held hand-over names its reason, not an older delivery"),
    ("terminal-off-sweep", "TerminalOff", runner.REMOTE + "tools.js",
     "if (d.status === 'pending' && (!d.blocked_at || d.blocked_kind === 'delivery')) {",
     "if (d.status === 'pending' && !d.blocked_at) {", "DUMP TerminalOff HTTP off replaces background promise with Terminal access is off"),
    ("K3-answered-state", "K3plain", BRIDGE, "d.answered_at ? 'answered' :", "d.answered_at ? 'started' :",
     "DUMP K3 plain Stop is answered over HTTP"),
    ("K3-send-notice", "K3plain", runner.REMOTE + "tools.js", "if (lc.state === 'answered') note =", "if (false) note =",
     "DUMP K3 bridge_send shows the answer and its unfinished notice"),
    ("K3-delivery-notice", "K3plain", runner.REMOTE + "tools.js", "...(lc.state === 'answered' ? { notice:", "...(false ? { notice:",
     "DUMP K3 bridge_delivery shows its unfinished notice"),
    ("K3-task-progress", "K3task", runner.REMOTE + "tasks.js", "lc.state === 'answered' ? 'started' : lc.state", "lc.state === 'answered' ? 'queued' : lc.state",
     "DUMP K3 answered task reaches started without locking the card"),
    ("K3-task-lock", "K3task", runner.REMOTE + "tools.js", "if (!now.done_at && now.sent_state === 'completed')", "if (!now.done_at && ['completed', 'answered'].includes(lc.state))",
     "DUMP K3 answered task reaches started without locking the card"),
    ("hook-error-pending", "HookInjection", HOOK, "untrusted(T('Leveringens fejl (data):'), String(w.error).slice(0, 160))", "String(w.error).slice(0, 160)",
     "DUMP hook: raw errors are fenced in pending"),
    ("hook-error-failed", "HookInjection", HOOK, "untrusted(T('Leveringens fejl (data):'), String(w.error).slice(0, 80))", "String(w.error).slice(0, 80)",
     "DUMP hook: raw errors are fenced in failed"),
    ("K3-reset", "K3reset", BRIDGE, "completed_at = NULL, answered_at = NULL, outcome_item = NULL", "completed_at = NULL, outcome_item = NULL",
     "DUMP K3 returned hand-over clears the old answered receipt"),
    ("K3-positive", "K3anchor", BRIDGE, GREEN, "    const green = false;",
     "DUMP K3 anchor keeps its existing meaning"),
    ("K3-gate", "K3working", BRIDGE, "open: state === 'completed', waitsFor:", "open: ['completed', 'answered'].includes(state), waitsFor:",
     "DUMP K3 anchorless answer keeps its dependent behind the gate"),
    ("K3-pending", "K3working", BRIDGE, "return d && this.gateOf(d).open ? d : null;", "return d;",
     "DUMP K3 anchorless answer keeps its dependent behind the gate"),
    ("dependency-refresh", "DependencyReason", runner.REMOTE + "tools.js",
     "if (d.status === 'pending' && (!d.blocked_at || d.blocked_kind === 'delivery') && d.depends_on) {",
     "if (d.status === 'pending' && !d.blocked_at && d.depends_on) {",
     "DUMP dependency blocker keeps its gate reason on later sweeps"),
    ("K3-canned", "K3empty", BRIDGE, " || CANNED.test(item.body)) return 0;", ") return 0;",
     "DUMP K3 empty or canned wake replies never complete a delivery"),
]

# The unchanged B11 scenarios have their own runner; K3's baseline covers the selected scenarios.
selection = argparse.ArgumentParser(add_help=False)
selection.add_argument('--only', help='Comma-separated mutant names; default: all K3 mutants')
args, rest = selection.parse_known_args()
sys.argv = [sys.argv[0], *rest]
if args.only:
    names = set(args.only.split(','))
    unknown = names - {m[0] for m in runner.MUTANTS}
    if unknown:
        selection.error('Unknown mutants: ' + ', '.join(sorted(unknown)))
    runner.MUTANTS = [m for m in runner.MUTANTS if m[0] in names]
run = runner.run
runner.run = lambda tree, logs, name, only=None: run(tree, logs, name, only or ','.join(dict.fromkeys(m[1] for m in runner.MUTANTS)))

if __name__ == "__main__":
    raise SystemExit(runner.main())
