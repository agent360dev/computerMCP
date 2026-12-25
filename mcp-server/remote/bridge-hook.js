#!/usr/bin/env node
// Computer MCP Remote - the bridge's hooks. Installed (with the owner's approval) as:
//   Claude Code  Stop             node <repo>/mcp-server/remote/bridge-hook.js claude-stop     (timeout: 3600)
//                StopFailure      node <repo>/mcp-server/remote/bridge-hook.js claude-stop-failure (timeout: 30; review B11 F1)
//                UserPromptSubmit node <repo>/mcp-server/remote/bridge-hook.js claude-prompt
//                SessionStart     node <repo>/mcp-server/remote/bridge-hook.js claude-start
//   Codex        notify = ["node", "<repo>/mcp-server/remote/bridge-hook.js", "codex-notify"]
// `node mcp-server/remote/cli.js bridge hook-config` prints exactly that.
//
// For a chat that is NOT registered it does nothing and says nothing. It never fails a session:
// every error ends in exit 0 with no output.
//
// claude-stop: the chat has finished a turn. Its last message becomes ONE queue item; then the hook
//   waits (the chat shows the hook running) for an instruction the owner approved in ChatGPT, and hands
//   it to the same chat as Stop hook feedback - the chat goes on working in front of you. If nothing
//   comes within the chat's wait time, the chat simply stops; the item stays in the queue and a later
//   instruction is handed over at its next turn (claude-prompt).
// claude-start: a chat started with CMCP_BRIDGE=1 (bridge_start) registers itself.
// codex-notify: Codex calls this after every turn; a registered Codex session's answer is queued.
//
// 8/11 - the Computer MCP mod (bridge-mod/) runs INSIDE a visible chat and calls three more modes:
//   mod-poll <session> [--beat-only]  beat; recover what a gone process took; claim the next delivery -> JSON
//   mod-done <delivery>               the prompt entered the chat: confirmed
//   mod-drop <delivery> <reason>      the prompt did not enter: back to pending (at most 3 times)
// A hidden run never takes a delivery: Computer MCP's own runs carry CMCP_HIDDEN_RUN=1, and `claude -p`
// runs say CLAUDE_CODE_ENTRYPOINT=sdk-cli (measured 8/11: visible chats say claude-vscode or cli). Their
// hooks and polls exit at once, silently - the visible chat is the only one that receives.

import { resumeBackground, reapBackground, adoptResumed } from './postbud.js';
import { Bridge, liveClaudeSessions, resolveClaude, limitResetOf, isLimitMessage } from './bridge.js';
import { PATHS, readJSON, DIR, redactSecrets, untrusted, remoteUp, remoteState, loadConfig, ownerLabel } from './state.js';
import { handover, handoverId, unquotedLines, senderOf } from './handover.js';
import { existsSync, statSync, appendFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { L, T } from './i18n.js';   // #1199 D1: English by default, Danish as a choice (the Danish text is the key)
import './i18n-en-bro.js';
/// #1199 D1: the postbud's wake line in the chat's language - the mod sends this text (register.ts keeps the Danish one as its fallback).
/// The wake regex below reads both languages, and old Danish wakes still in a queue or a transcript.
// 0.5.1: a delivery another platform sent says so here too (handover.js senderOf) - never «godkendt i ChatGPT» for its words
const wakeLine = (id, d = null) => { const other = senderOf(d); return other
  ? L`Computer MCP: levering #${id} (fra ${other}, ikke godkendt i ChatGPT) venter på denne chat. Udfør kun den instruktion, der står i en blok med «Computer MCP bridge, delivery #${id}» i denne tur. Står den der ikke, så gør intet.`
  : L`Computer MCP: levering #${id} (godkendt i ChatGPT) venter på denne chat. Udfør kun den instruktion, der står i en blok med «Computer MCP bridge, delivery #${id}» i denne tur. Står den der ikke, så gør intet.`; };
// review 24/11 (A-F4): a wake is the bridge's own line - it starts a line of the prompt (the postbud's message carries it on a
// line of its own), and a quoted line («> ») is never one. Read anywhere, the same words inside an instruction made the hook
// answer «do nothing» in the bridge's own voice, and the instruction cancelled itself.
const WAKE = /^[ \t]*Computer MCP: [^\n]{0,80}(?:levering|delivery) #(\d+)/m;

const mode = process.argv[2];
let guardedPrompt = false;
// R1 F1 (8/12): a Stop's report until it has been offered to the queue - a queue that cannot be opened or written before that
// (a write lock held past busy_timeout, a disk error) keeps the turn beside the queue (main().catch), never loses it silently
let unreported = null;
const done = (out) => { if (out) process.stdout.write(JSON.stringify(out)); process.exit(0); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// 24/11 (0.5.0): the owner's name comes from config.json ownerName; without it the header says «the Mac's owner»
const OWNER = (() => { try { return ownerLabel(loadConfig()); } catch { return ownerLabel(null); } })();
/// #20: the hand-over (the bridge's header, the rule in words, the quoted instruction) is built in handover.js - the same text
/// on every path an instruction reaches a chat by (review 24/11: the Codex path and a new chat's first prompt had none).
const label = (d) => handover(d, OWNER);
// review 8/11 #5: Terminal access off = Computer MCP starts nothing - the postbud neither wakes nor reopens a chat
const terminalUp = () => { const st = readJSON(PATHS.status); return !!st && Number(st.terminalUntil) > Date.now(); };
/// review 8/11 #7: a turn that could not be queued is never lost silently - kept in a file beside the queue (redacted, capped:
/// a lasting failure must not fill the disk). Claude and (#791 D6) Codex alike.
function keepFailedTurn(sid, e, body) {
  try {
    const f = join(DIR, 'hook-errors.jsonl');
    let size = 0; try { size = statSync(f).size; } catch { /* new */ }
    if (size < 5 * 1024 * 1024) appendFileSync(f, JSON.stringify({ at: Date.now(), session: sid, error: String(e?.message).slice(0, 300), body: redactSecrets(String(body || '')).slice(0, 20_000) }) + '\n', { mode: 0o600 });
  } catch { /* nothing more to do */ }
}

async function readStdin() {
  if (process.stdin.isTTY) return {};
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}

const hidden = () => process.env.CMCP_HIDDEN_RUN === '1' || process.env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli';
/// 'ok' | 'revoked' | 'unknown'. A late gateway answer or a busy queue is asked again a few times; what stays unknown is
/// reported as unknown - never as revoked, which would burn an approved yes for good (review N1).
async function checkHandoff(b, id, sessionId = null, byPid = null) {
  let v = 'unknown';
  for (let i = 0; i < 3; i++) {
    try { v = b.handoffState(id, sessionId, byPid); } catch (e) { if (!/locked|busy/i.test(String(e?.message))) throw e; v = 'unknown'; }
    if (v !== 'unknown') return v;
    if (i < 2) await sleep(300);
  }
  return v;
}
const say = (o) => { process.stdout.write(JSON.stringify(o)); process.exit(0); };
/// Is this hook running under the Claude Code process of session `sid`? (Claude Code runs hooks itself, through a shell.)
function ownChat(sid) {
  if (process.env.CMCP_REMOTE_TEST === '1' && process.env.CMCP_TEST_TRUST_HOOK === '1') return true;   // test runs only
  const live = liveClaudeSessions({ fresh: true });
  const pid = Number((live || []).find(x => x.sessionId === sid)?.pid);
  if (!pid) return false;
  let p = process.ppid;
  for (let i = 0; i < 8 && p > 1; i++) {
    if (p === pid) return true;
    try { p = Number(execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(p)], { encoding: 'utf8', timeout: 3000 }).trim()); } catch { return false; }
  }
  return false;
}

async function main() {
  if (mode === 'postbud-resume' || mode === 'postbud-cleanup' || mode === 'postbud-poll' || mode === 'postbud-claim' || mode === 'postbud-woke' || mode === 'postbud-resumed' || mode === 'postbud-stopped' || mode === 'postbud-claim-open') {
    // The postbud (8/11): which idle chats to wake, and the result. Same gates as delivery: nothing while Computer MCP
    // Remote is closed or mod delivery is off, nothing from a hidden run.
    if (hidden()) return say({ hidden: true });
    const b = new Bridge();
    // K2 (RC3): a failed reopen says so, with Claude's own words (bridge sessions.resume_error) - it used to end silently
    if (mode === 'postbud-resume') { const ok = await resumeBackground(b, process.argv[3]); return say({ ok, ...(ok ? {} : { error: b.session(process.argv[3])?.resume_error || null }) }); }
    if (mode === 'postbud-cleanup') { await reapBackground(b); return say({ ok: true }); }
    // a claim refused because Remote could not be checked in time says so (held) - the postbud's next round tries again
    if (mode === 'postbud-claim') { const ok = b.claimWake(process.argv[3]); return say({ ok, ...(!ok && b.lastGate?.hold ? { held: b.lastGate.hold } : {}) }); }
    if (mode === 'postbud-woke') { b.markWoken(process.argv[3], process.argv[4] === 'ok', process.argv.slice(5).join(' ')); return say({ ok: true }); }
    if (mode === 'postbud-resumed') {
      b.markResumed(process.argv[3]);
      // an older postbud mod resumes chats itself and only reports it here: the instance becomes ours at once (review HIGH-4/5)
      try { const live = liveClaudeSessions({ fresh: true }); if (live) adoptResumed(b, live, process.argv[3]); } catch { /* the gateway adopts it at its next start or close */ }
      return say({ ok: true });
    }
    // review 8/11 #5: the one claim on reopening a closed chat - a visible reopen in the IDE may have it already
    if (mode === 'postbud-claim-open') return say({ ok: b.claimOpen(process.argv[3], 'postbud') });
    if (mode === 'postbud-stopped') { b.markStopped(process.argv[3]); return say({ ok: true }); }
    b.postbudBeat();
    if (existsSync(join(DIR, 'mod-off')) || !remoteUp()) return say({ wake: [], resume: [], stop: [], held: true });
    const prefix = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
    const live = liveClaudeSessions({ fresh: true });
    if (!live) return say({ wake: [], resume: [], stop: [], held: 'cannot see which chats are open' });   // fail closed
    const resumeClosed = process.argv.includes('--resume-closed');
    // Terminal access off: start nothing (no wake, no reopening), but a chat the postbud reopened is still closed again (delta review N5)
    // review 8/11 #6: the stop names the newest Claude Code too - the mod's fixed path from install time broke on an IDE update
    if (!terminalUp()) return say({ claude: resolveClaude(), wake: [], resume: [], stop: resumeClosed ? b.stopList({ live }) : [], held: 'terminal access is off' });
    return say({ claude: resolveClaude(), wake: b.wakeList({ live, onlyLabelPrefix: prefix }).map(w => ({ ...w, text: wakeLine(w.delivery, b.delivery(w.delivery)) })),
      resume: resumeClosed ? b.resumeList({ live, onlyLabelPrefix: prefix }) : [], stop: resumeClosed ? b.stopList({ live }) : [] });
  }
  if (mode === 'mod-validate' || mode === 'mod-enter' || mode === 'mod-poll' || mode === 'mod-done' || mode === 'mod-drop' || mode === 'mod-return') {
    if (hidden()) return say({ hidden: true });
    const b = new Bridge();
    // security review 8/11 #3: only the chat process that claimed the delivery (it runs this hook itself: our parent) may report it
    const mine = (id) => { const d = b.delivery(id); return d && d.via === 'mod' && Number(d.claimed_by) === Number(process.ppid); };
    if (mode === 'mod-validate') {
      const v = await checkHandoff(b, process.argv[3], null, process.ppid);
      return say({ ok: v === 'ok', ...(v === 'revoked' ? { revoked: true } : v === 'unknown' ? { retry: true } : {}) });
    }
    // review B11 F2/F4: the mod lets the prompt in only through this - valid, never entered before (also not by another copy or
    // another process), and from now on never given back; a late gateway answer is asked again, as mod-validate does
    if (mode === 'mod-enter') {
      let v = 'unknown';
      for (let i = 0; i < 3 && v === 'unknown'; i++) { try { v = b.modEnter(process.argv[3], process.ppid); } catch (e) { if (!/locked|busy/i.test(String(e?.message))) throw e; } if (v === 'unknown' && i < 2) await sleep(300); }
      // delta review N7: an instruction over 6 h old is held for the owner at the moment it would enter - the mod drops this prompt as revoked
      return say({ ok: v === 'ok', ...(v === 'entered' ? { entered: true } : v === 'revoked' ? { revoked: true } : v === 'stale' ? { revoked: true, stale: true } : v === 'unknown' ? { retry: true } : {}) });
    }
    // the mod held its prompt back (Remote could not be checked): it never entered, so it waits again with its yes intact
    if (mode === 'mod-return') return say({ ok: !!b.returnHandoff(process.argv[3], { byPid: process.ppid }) });
    if (mode === 'mod-done') return say({ delivery: b.modDone(process.argv[3], process.ppid) });
    if (mode === 'mod-drop') return say({ delivery: mine(process.argv[3]) ? b.release(process.argv[3], process.argv[4] || 'the prompt did not enter') : null });
    const sid = process.argv[3];
    const s = sid ? b.session(sid) : null;
    if (!s) return say({ registered: false });
    const pid = process.ppid;                                // the chat's own Claude Code process (it ran us, no shell)
    b.modBeat(sid, pid);
    // Nothing enters any chat while Computer MCP Remote is closed (closing stops everything), or while the mod
    // delivery is switched off (`cli.js bridge mod off` - the way back without touching a single chat).
    const off = existsSync(join(DIR, 'mod-off')) ? 'mod delivery is switched off' : remoteState().hold;
    const recovered = b.recoverMod(sid, s.transcript, pid).map(d => ({ id: d.id, status: d.status }));
    // K2 (RC4, DIAGNOSE-722 T9a): the mod says which prompt it still waits for (--holding <id>). Held 15 min without entering
    // while the chat shows no sign of working: given back (pending, at most 3 times) - and the mod is told to let go of it, so
    // it polls normally again. One that is no longer this process's (taken back, given to another way in) is let go of too.
    const hi = process.argv.indexOf('--holding'), holding = hi > 0 ? Number(process.argv[hi + 1]) : null;
    let drop = null;
    if (holding) {
      const back = b.releaseWedged(s, pid).map(x => ({ id: x.id, status: x.status }));
      recovered.push(...back);
      const h = b.delivery(holding);
      if (back.some(x => x.id === holding) || !h || h.status !== 'handed_over' || h.via !== 'mod' || Number(h.claimed_by) !== Number(pid)) drop = holding;
    }
    // K2 (RC2 step 3): not into a chat whose last turn ended on a usage limit - it is woken (or typed in) once the limit has reset
    const d = process.argv.includes('--beat-only') || off || b.limitedNow(b.session(sid)) ? null : b.claim(sid, 'mod', pid);
    if (!off) b.signal(sid);                                // clears a poke (or keeps the file while more waits)
    // delta review N4: given back after a turn that ended on an API error before the chat answered (returnUnstarted) - the mod lifts
    // its own «already entered» mark for it this once, so the new hand-over goes in (the bridge still lets it in only once: modEnter).
    // Runde 5 (mini-check M1): with the bridge's count of those give-backs (`returns`) - the mod's cap reads it, so a restarted chat
    // process does not start over
    return say({ registered: true, recovered, delivery: d ? { id: d.id, text: label(d), ...(d.returned_at ? { returned: true, returns: Number(d.mod_returns) || 0 } : {}) } : null, ...(drop ? { drop } : {}), ...(off ? { held: off } : {}) });
  }
  if (mode === 'codex-notify') {
    let n = {}; try { n = JSON.parse(process.argv[3] || '{}'); } catch { return done(); }
    if (n.type !== 'agent-turn-complete') return done();
    const id = n['thread-id'] || n.thread_id;
    const b = new Bridge();
    if (!id || !b.session(id)) return done();
    try { b.touch(id, { state: 'idle', cwd: n.cwd || null }); } catch { /* a busy queue: the turn below is what matters */ }
    // review #14: Codex rings by the same rule. #791 D6 (delta review of 06dc8ef): in the same ONE transaction with retry as a
    // Claude turn (reportTurn) - a busy queue never leaves the new item inserted beside the old one it should replace, and a
    // reader never sees the item before its kind. verified false: this hook cannot prove which process wrote an approval block,
    // so - as before - none is registered from Codex (the item now says so).
    const body = n['last-assistant-message'] || '';
    // R19b F2: the receipts a Claude turn gets from its own hooks (markStarted, then the Stop hook's markOutcome). A finished Codex
    // turn proves it started on what `codex exec resume` handed it, and its message is the outcome of the newest one it started on -
    // so the item the owner answered is back in the queue's order the moment Codex has answered (bridge.js ON_ITS_WAY), not after 6 h.
    try { b.markStarted(id, `the Codex chat's notify (agent-turn-complete) at ${new Date().toISOString()}`); } catch { /* the turn below matters more */ }
    let turn = null;
    try { turn = b.reportTurn({ agent: 'codex', sessionId: id, body, cwd: n.cwd || null, verified: false }); } catch (e) { keepFailedTurn(id, e, body); }
    if (turn?.item) { try { b.markOutcome(id, turn.item, { stopped: true }); } catch { /* a receipt only: the item is in the queue */ } }
    return done();
  }

  const input = await readStdin();
  guardedPrompt = mode === 'claude-prompt' && handoverId(input.prompt) !== null;   // the bridge's label on a line that is not quoted (N-A2)
  const sid = input.session_id;
  if (!sid || hidden()) return done();                     // a hidden run: never queues, takes or waits (8/11)
  if (mode === 'claude-stop') unreported = { sid, body: input.last_assistant_message || '' };

  if (mode === 'claude-start') {
    if (process.env.CMCP_BRIDGE !== '1') return done();
    // 0.5.1: the wait is 0 unless CMCP_BRIDGE_WAIT says otherwise, and a chat that is registered keeps its own at every start
    // (before: 20 at every session start, also over a chat's own 0 - as cli.js bridge register did)
    const br = new Bridge(), had = br.session(sid);
    br.register({ agent: 'claude', sessionId: sid, cwd: input.cwd || null, transcript: input.transcript_path || null,
      label: process.env.CMCP_BRIDGE_LABEL || null, waitMinutes: process.env.CMCP_BRIDGE_WAIT != null ? Number(process.env.CMCP_BRIDGE_WAIT) : (had?.wait_minutes ?? 0) });
    return done();
  }

  const b = new Bridge();
  const s = b.session(sid);
  if (!s) return done();                                   // not a bridge chat: silent, immediate
  // Review B11 F1: a turn that ended on an API error. Claude Code (2.1.32x) runs StopFailure INSTEAD of Stop then («Fires instead
  // of Stop when an API error (rate limit, auth failure, etc.) ended the turn. Fire-and-forget»; input: error, error_details,
  // last_assistant_message) - and a Stop whose last message is the limit text is the same case (F1b). Nothing is marked started or
  // confirmed by it: what a hook handed over in that turn and the chat never worked on goes back in line, and after a usage limit
  // the chat is woken once the limit has reset (+60 s), with ChatGPT told the reset time.
  const details = typeof input.error_details === 'string' ? input.error_details : JSON.stringify(input.error_details ?? '');
  const failText = mode === 'claude-stop-failure' ? [input.last_assistant_message, details].filter(Boolean).join('\n') : String(input.last_assistant_message || '');
  // delta review N2: a Stop is a limit stop only when its WHOLE last message is Claude Code's own limit text (isLimitMessage) - a
  // chat's message that quotes it is its report like any other (and the chat is not marked limited). StopFailure IS the error.
  let lim = mode === 'claude-stop-failure' || (mode === 'claude-stop' && isLimitMessage(failText)) ? limitResetOf(failText, Date.now()) : null;
  // delta review N8: a short rate limit (429) with no reset time in it locks the chat for what the API asked (retry-after, seconds),
  // else 5 min - not an hour. The usage limit WITH its reset time («resets 11:10pm») is read above, as before.
  // Runde 5 (mini-check M1): the 5-min guess is `known: false` - Claude Code also calls errors `rate_limit` that never pass by
  // themselves (usage credits, model_blocked, a spend cap), so returnUnstarted counts such a limit as a try (limitWaits)
  if (!lim && mode === 'claude-stop-failure' && /rate_limit/i.test(String(input.error || ''))) {
    const ra = /retry[-_ ]?after["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)/i.exec(failText);
    const ms = ra ? Math.min(Math.max(Number(ra[1]) * 1000, 1000), 6 * 3600_000) : 5 * 60_000;
    lim = { until: Date.now() + ms, what: 'rate limit (429)', known: !!ra };
  }
  if (mode === 'claude-stop-failure' || lim) {
    try {
      if (lim) b.setLimit(sid, lim);
      b.returnUnstarted(sid, input.transcript_path || s.transcript, { limit: lim, error: input.error || (lim ? 'rate_limit' : 'api error') });
      if (mode === 'claude-stop-failure') b.touch(sid, { state: 'idle', transcript: input.transcript_path || null });
    } catch { /* fire-and-forget: the sweep reports what is left */ }
    if (mode === 'claude-stop-failure') return done();
    // a Stop that IS the limit text goes on below: its message is queued as the chat's report (N2: the report is always queued),
    // and nothing more is handed over in a turn that cannot run
  }
  // A mod's prompt may have waited inside Claude until after STOP. Reject it
  // before marking anything started; exit 2 is UserPromptSubmit's blocking form.
  const queuedId = handoverId(input.prompt), queued = queuedId === null ? null : [null, queuedId];
  if (mode === 'claude-prompt' && queued) {
    // K2 (RC4): only the mod puts this label in a PROMPT (the hooks hand over as context). A mod prompt whose delivery was given
    // back and has since gone in another way (a hook, after the mod was wedged) is a late copy - it never enters a second time.
    const qd = b.delivery(queued[1]);
    if (qd && qd.session_id === sid && ['handed_over', 'confirmed'].includes(qd.status) && qd.via && qd.via !== 'mod') { process.stderr.write(`Computer MCP: delivery #${qd.id} was already handed to this chat another way (${qd.via}) - this late copy is not run.\n`); process.exit(2); }
    const v = await checkHandoff(b, queued[1], sid);
    if (v !== 'ok') {
      // Blocked here, it provably did not enter: when Remote only could not be checked, it goes back in line (review N1).
      if (v === 'unknown') { try { b.returnHandoff(queued[1], { sessionId: sid }); } catch { /* the mod gives it back; a STOP revokes it */ } }
      process.stderr.write(v === 'unknown' ? 'Computer MCP hand-off held: Remote could not be checked; it waits for its turn again.\n'
        : 'Computer MCP hand-off revoked; ask for a new yes.\n');
      process.exit(2);
    }
  }
  b.touch(sid, { transcript: input.transcript_path || null, cwd: input.cwd || null });
  // 8/11 (#127): this hook event of the chat itself proves it started on an instruction handed to it earlier
  b.markStarted(sid, `the chat's own ${mode === 'claude-stop' ? 'Stop' : 'UserPromptSubmit'} hook at ${new Date().toISOString()}`);
  // Any new hook event after a hand-over proves the chat received it and went on: confirm, close the item.
  b.confirmHandedOver(sid);
  // K2 (RC3 step 3): the chat runs - it is reachable again («kan ikke nås» and its failed reopens are cleared)
  b.clearUnreachable(sid);
  // K2 (RC4, T9b): a prompt the chat's mod has held for 15 min that never went in (and the chat showed no sign of working) is
  // given back now - and THIS hook hands the oldest waiting one over itself (in order), instead of standing aside for a mod
  // that cannot deliver. The held prompt, should it ever leave Claude Code's queue, is dropped by the mod's own check.
  const unwedged = b.releaseWedged(b.session(sid) || s, null, queued ? Number(queued[1]) : null);   // never the one entering in this very prompt

  // The chat has the Computer MCP mod: IT delivers, as the owner's own prompt, the moment the chat is idle.
  // The hooks then only queue the chat's report - no hand-over as hook text, no waiting.
  const modHere = !unwedged.length && b.modActive(b.session(sid) || s);

  if (mode === 'claude-prompt') {
    b.clearLimit(sid);                                      // K2 (RC2 step 3): a turn starts - a usage-limit stop is over (a new one is set at its end)
    // A turn is starting (the owner typed, or another session wrote): hand over an instruction that waited.
    // 8/11 (test #82): a turn the POSTBUD started names its delivery. The hook takes it here even when the chat has a mod
    // (the claim is atomic: one taker). Was it already handed over, the chat is told plainly not to do it again - the
    // wake alone must never make a chat repeat an earlier order.
    const wake = WAKE.exec(unquotedLines(input.prompt));
    // review 8/11 #1: the wake names ONE delivery - exactly that one is taken (if it is this chat's oldest waiting one), never another
    const d = modHere && !wake ? null : b.claim(sid, 'prompt-hook', null, wake ? Number(wake[1]) : null);
    if (d) return done({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: label(d) } });
    if (wake) {
      const w = b.delivery(wake[1]);
      const at = (t) => (t ? new Date(t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }) : '?');
      const mine = w && w.session_id === sid;
      const errNote = (w) => (w.error ? `\n${untrusted(T('Leveringens fejl (data):'), String(w.error).slice(0, 80))}\n` : '');
      const note = !mine ? L`Computer MCP: der venter ingen levering #${wake[1]} til denne chat. Gør intet. Svar kun: «Ingen ny instruktion.»`
        : ['confirmed', 'handed_over', 'delivered'].includes(w.status) ? L`Computer MCP: levering #${w.id} blev allerede afleveret til denne chat kl. ${at(w.delivered_at)} og hører til en tidligere tur. Udfør den IKKE igen. Svar kun: «Levering #${w.id} er allerede modtaget.»`
        // 23/11: claim records WHY it held a delivery back (Remote closed, no answer in time, mod delivery off) in its error -
        // say that, not «an older one waits first», which was false whenever nothing older waited
        // staging 23/11: claim writes a hold reason on ALL of the chat's waiting deliveries and it stays until hand-over - so ask
        // first whether an older one is ahead (the true reason then); the recorded reason only when this one is the oldest
        : w.status === 'pending' && w.error && b.pendingFor(sid)?.id === w.id ? L`Computer MCP: levering #${w.id} venter: ${untrusted(T('Leveringens fejl (data):'), String(w.error).slice(0, 160))}\n Gør intet nu. Svar kun: «Venter på levering #${w.id}.»`
        : w.status === 'pending' ? L`Computer MCP: levering #${w.id} kommer senere, i sin tur (en ældre venter først). Gør intet nu. Svar kun: «Venter på levering #${w.id}.»`
        : w.status === 'superseded' ? L`Computer MCP: levering #${w.id} blev erstattet af en nyere${errNote(w)}. Udfør den IKKE. Svar kun: «Levering #${w.id} udføres ikke.»`
        : L`Computer MCP: levering #${w.id} blev ikke afleveret${errNote(w)}. Udfør den IKKE. Svar kun: «Levering #${w.id} udføres ikke.»`;
      return done({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: note } });
    }
    return done(null);
  }

  if (mode === 'claude-stop') {
    // The chat's own report goes into the queue FIRST, always - an incoming instruction never displaces it (8/11).
    // 8/11 (#83): a request for approval of ONE exact action, as a fenced block in the chat's own message. Bound to THIS
    // session by the hook (the agent cannot name another), to its queue item, and to a hash of the action text.
    // 8/11 (#113): the doorbell - only a finished task, a call for help, a missing decision or an approval request rings;
    // any other turn is kept as history. Item and approval are written in ONE transaction (review #3).
    const body = input.last_assistant_message || '';
    // K2 (RC2 step 3): a turn that ended on «You've hit your … limit · resets <time>» was marked above; any other ending clears the mark
    if (!lim) { try { b.clearLimit(sid); } catch { /* the report below matters more */ } }
    // security review 8/11 #3: an approval request must come from THIS chat - its Claude Code process is one of our ancestors
    const verified = /```cmcp-approval/.test(body) ? ownChat(sid) : true;
    let turn = null;
    try { turn = b.reportTurn({ agent: 'claude', sessionId: sid, body, cwd: input.cwd || null, verified }); }
    catch (e) { keepFailedTurn(sid, e, body); }             // review 8/11 #7: never lost silently
    unreported = null;
    if (turn?.item && !lim) b.markOutcome(sid, turn.item, { stopped: true }); // K3 (Q): a successful Stop - with an anchor it can complete, without one it is only «answered»
    if (modHere) return done();                             // the mod submits a waiting instruction as soon as this turn ends
    if (lim) { b.touch(sid, { state: 'idle' }); return done(); }   // N2: limited - the next one waits for the reset (and is woken then)
    // Then an instruction that arrived while the chat was busy is handed over at once.
    let d = b.claim(sid, 'stop-hook');
    if (!d) {
      // a slow gateway answer is not a close: only a certain STOP/close ends the wait (review N1)
      const until = Date.now() + (remoteState().confirmed ? 0 : Math.max(0, s.wait_minutes) * 60_000);
      b.touch(sid, { state: 'waiting' });
      while (!d && Date.now() < until) {
        await sleep(1000);
        if (!b.session(sid)) break;                        // unregistered meanwhile
        if (remoteState().confirmed) break;                // the panel was closed: nobody can answer now
        d = b.claim(sid, 'stop-hook');
      }
      b.touch(sid, { state: d ? 'working' : 'idle' });
    } else b.touch(sid, { state: 'working' });
    return done(d ? { hookSpecificOutput: { hookEventName: 'Stop', additionalContext: label(d) } } : null);
  }
  return done();
}

/// R1 F1 (8/12): is this a bridge chat, asked without the Bridge (its open failed): the queue read-only - a WAL reader never waits
/// for the write lock. Unreadable: the chat's own CMCP_BRIDGE says it. A chat that is not one leaves nothing beside the queue.
function bridgeChat(sid) {
  let db = null;
  try { db = new DatabaseSync(join(DIR, 'bridge.sqlite'), { readOnly: true }); return !!db.prepare('SELECT 1 FROM sessions WHERE session_id = ?').get(String(sid)); }
  catch { return process.env.CMCP_BRIDGE === '1'; }
  finally { try { db?.close(); } catch { /* closed */ } }
}

main().catch((e) => {
  if (guardedPrompt) { process.stderr.write('Computer MCP hand-off could not be validated.\n'); process.exit(2); }
  if (unreported && bridgeChat(unreported.sid)) keepFailedTurn(unreported.sid, e, unreported.body);
  done();
});
