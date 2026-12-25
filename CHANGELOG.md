# Changelog

Newest first. Where a claim has a test, the test is named; what is not measured
says so.

## 0.5.0

**On npm this version follows 0.4.1.** 0.4.2 (below) was not on npm on 23 December 2026, so its changes come with this version.
The numbers 0.5.1 to 0.5.5 in the text below are internal builds. None of them was published, and what they changed is in 0.5.0.

**A settings file that cannot be read stops the start instead of giving the defaults.** Remote reads the owner's choices in
`config.json`. A file that was there but could not be used (a typo, a half-written file, no read permission) gave the defaults
without a word: the whole home folder as project folder, no ceiling on Terminal's hours, two agent runs, the postbud on demand.
Now only a missing file gives the defaults. Otherwise `computer-mcp-remote serve` ends with code 78 and one line that names the
file and never quotes it, nothing listens, and the panel says which file to correct and leaves Remote off. A gateway that already
runs goes on with what it read at its start; a call that reads the file again (`claude_code_run`, `codex_run`,
`bridge_decisions`, a start of the postbud) refuses and says why. `computer-mcp-remote stop` still works, also for a postbud in
the owner's own folder. (`test/remote-config-ulaeselig.mjs`, new: 39
checks, 26 of the first 36 red on the code before; five mutants, all caught.) Not closed: a valid file with a value of the wrong kind, such
as a text where `projectRoots` needs a list, still gives the default for that value.

**Emergency STOP deletes a login that a client renews in the same moment.** The STOP deletes the two files that hold the
logins, but the gateway still had them in memory: a running one until its next look for a STOP (it looks every 400 ms), a
closing one until it was gone. A renewal under way at that moment wrote the file again, and the old logins worked when the
owner switched Remote on. Now the gateway asks for a waiting STOP before and after every save, deletes what it had just
written, and clears its memory when it closes on a STOP. An ordinary Quit keeps the logins, as before.
(`test/remote-stop-logins.mjs`: 23 checks, 14 of them red on the code before; three mutants, all caught.) Not measured: the
same moment with the real panel and the gateway as its own process. Not closed, read in the code and not provoked: logins
can still be left by a STOP during an update that is restoring them (`update.sh`), and by a STOP while a closing gateway
waits for the queue's lock with a renewal under way.

**The push gate sees an open panel as open, also when the disk is slow.** (Reported 23 December 2026.) The panel said that it was open
by rewriting a file, `skubport/panel.alive`, every second on its main thread. With the disk under pressure that write hung for up to
46 seconds: the window hung with it, the file grew older than the 5 seconds the push gate accepts, and three pushes the owner had
approved were refused with «the panel was closed before it answered». Now the panel answers the push gate itself, from memory, on a
Unix socket (`skubport/panel.sock`, reachable only by the owner's own account) and a thread of its own; nothing is written every second. The
limits are the same: no whole answer within 5 seconds is «not open», a waiting push is given up after 10 seconds without an answer,
and any error, half answer or dead process is «not open». A STOP is in the panel's answer before `control.json` is written, a stop
epoch in `control.json` that the panel has not taken up yet refuses a push too, and a STOP is looked at before a yes that already lies
there. A quit closes the gate first, before it writes anything. The gate asks whether the panel's process answers, not whether its
window is free: a yes still needs Touch ID or the Mac's password in the window, and the panel's signature. The panel and the push gate
must be of the same version: a mixed pair refuses every push. (`test/v051-livstegn.mjs`; `test/remote-skubport.mjs`, K3, K13 and K23. Part N of the
first test holds the push gate's own rules against stand-ins for the panel; part S runs the panel's own code with a slowed disk and with a
main thread that is blocked for 20 seconds.)

**The panel's window comes back when something waits for a yes.** A window that was minimised, hidden or ordered out was not found: the
panel looked for a window that can become main, and in those states macOS answers that it cannot (measured 24 December 2026). A request
then waited behind a window nobody could see. The window is now found by its title alone, when a new request arrives and before Touch ID.
A window on a desktop that is not shown, for example behind a full-screen app, stayed there; when a new request arrives, it now comes to
a desktop that is shown (measured with a small test app on 24 December 2026, with one screen not in full screen; not measured when every
screen shows a full-screen app). (`test/remote-panel-navigation.mjs`, N5e.)

**The panel's automatic «off» never goes out without the queue's lock.** (Review R9b KAN 2, 9 December 2026; round 5.) Round 4 let the
panel's own «off» for an ended platform (`clearEndedTerminal`) go out at once, without the lock, when it tightened and the queue's
write lock was held. `cli.js stop` holds that lock while it writes the STOP file and revokes the credentials, and the panel's write
re-reads the file shortly before its rename: a STOP landing in those few milliseconds would have been overwritten in the file by the
panel's own state (the old stop epoch, Remote on). The revocation and the stop epoch in the database still commit, and the panel's next
write takes the database's epoch up again (Control.swift) - but until then the STOP file would not have said STOP. Now an automatic write that cannot get
the lock throws «busy» at once: the panel keeps its state, shows no notice, and tries again on its next read of the status. It costs
nothing: the gateway already shows the platform off, and the queue's Terminal gate needs both the gateway's status and the file
(`bridge.js`, `gated`), so the platform's stale end in the file opens nothing. A write the owner presses (STOP, Remote off, a platform
off) that tightens still goes out without the lock, as before. The window itself was never provoked - only the two fixed orders were
measured by the reviewer (STOP file written before and after the panel's clear). (`test/remote-panel-terminal-ryd.mjs` L3 now asserts
the opposite of round 4's L3 - control.json byte for byte as it was, R kept in the panel's own ends, no notice - and L4: the next read
writes it when the lock is let go; L3 red on e310303's panel, 16 checks green; mutant PANELRYD7, caught; PANELRYD1 and PANELRYD2 now name
the new L3. The panel's «off» mutants PANELRYD1-7 and TERMSLUT15-17: 10 of 10 caught, in three runs of the mutant tool, the machine being
restarted in between.)

**An automatic «off» that fails for another reason than a held lock no longer makes the panel forget the platform.** (Review R9b KAN 1,
9 December 2026; round 5.) The panel takes the ended platform out of its own ends and counts its sequence number up before it writes.
After «busy» it put that back (R9 KAN 2); after any other failure - control.json or bridge.sqlite could not be written - it did not.
The file still had the platform, the gateway had not used up the signed end (only a signed write does), and the next clear found
nothing, because it reads the platform from the panel's own ends: the owner's first «until I switch it off» was the same signed end
again - Touch ID, and nothing; the second press worked. Now the panel puts its state back after any failure of an automatic write, and
tries again on the next read; the notice «control.json kunne ikke skrives» is still shown, on every read while the fault lasts. A write
the owner pressed keeps what the owner chose. (`test/remote-panel-terminal-ryd.mjs` E1-E2: a folder where the panel's temporary file
goes, so the write fails with EISDIR and not with «busy» - E1 and E2 red on 735ba8e, 15 checks green; mutant PANELRYD6, caught.) Not
measured: a failure in `BEGIN IMMEDIATE` that is not «busy» still counts as «busy» and is retried without a notice (Control.swift reads
every failure of BEGIN as a held lock; the reviewer's optional narrowing is not made).

**The panel's automatic «off» is tested by what it does.** (Review R9 KAN 4, 9 December 2026.) Two of its mutants - `refresh()` no
longer calling `clearEndedTerminal`, and the clear without its key guard - were caught only by a text match on `Panel.swift`.
`test/remote-panel-terminal-ryd.mjs` now runs R9's sequences C1 and C5 with the real panel and a real gateway: a connection runs out
at the gateway (its clock moved past the grant's end by a test-only preload), the panel writes «off» for that platform only, and
«until I switch it off» chosen again switches it on; and K: with a gateway it did not start (no key) the panel writes nothing. Both
mutants (TERMSLUT15, TERMSLUT16) are now caught by that behaviour; 13 checks in the file.

**The panel's automatic «off» never waits for the queue's lock.** (Review R9 KAN 2, 9 December 2026; new in round 3.) The panel
writes «off» by itself for a platform the gateway shows off (R8 BØR 1, `clearEndedTerminal`) - on its main thread, on every read of
the gateway's status, without the owner pressing anything. While another process held the queue's write lock, that write waited:
5 s when a foreign writer had already taken the platform out of the file, and then the panel said «control.json kunne ikke skrives»;
1 s when the file still had it. Now it does not wait at all: it is left for the next read, with nothing changed in the panel and no
notice (round 4 let a write that tightens go out at once without the lock; R9b KAN 2, above, took that back). The write is still
made when the file already lacks the platform: since R9 KAN 1 it is what uses up the end the panel signed, so R9's proposal (merge
the file first and skip the write) would leave «until I switch it off» doing nothing after a foreign «off» - kept as mutant
PANELRYD5, and caught. (`test/remote-panel-terminal-ryd.mjs`, new: the real `Panel.swift` and `Control.swift` in the no-window
harness against a real gateway the panel started; F1-F2 and L1-L3; with 39f1242's panel L1 (5.1 s, with the notice), L2 and L3
(1.4 s) are red; 5 mutants PANELRYD1-5, all caught.) Not in `test/run-all.sh`, like the other tests that compile the panel.

**A foreign «off» for a platform with Terminal on no longer lets the panel's next file switch it back on.** (Review R9 KAN 1,
9 December 2026; older than round 3.) An unsigned write without a platform (`cli.js stop` writes one; any local writer can), or a
replayed older signed file, switches that platform's Terminal access off - and it also used up the end the panel had signed for it.
The panel's next signed file with that end still in it (one written before the panel read the «off», or its last file put back)
was then a new end: Terminal back on, without Touch ID. Now only a signed write uses the signed end up; the applied end still always
goes down. The panel's own signed «off» for it (`clearEndedTerminal`) still uses it up, so «until I switch it off» can be given again.
(`test/remote-terminal-adgang-slut.mjs` T7: R9's three sequences S6, S6b and C2b, all three red on 39f1242; and the same choice again
after the panel's «off», green on both; mutant TERMSLUT17, caught. With the real panel: `test/remote-panel-terminal-ryd.mjs` F1-F2.)

**The gateway keeps answering `/healthz` and its heartbeat while the queue is large (the freeze of 8 December 2026).** Measured on a test copy
of a queue the size of the live one (43 MB): the gateway with the eight session indexes still answered
`/healthz` 0 of 11 times within 8 s, the longest gap 304 s; a sample of its main thread was 1 957 of 2 069 samples in one row loop,
mostly in `toLocaleTimeString` building a new ICU formatter per row, with the queue's own reads under it. Its timers (the chat overview,
the lifecycle sweep, the board, the agents round, the postbud check) each ran in ONE synchronous stretch. Now each long job is written
once as a generator (`mcp-server/remote/slice.js`) that is run at once for a tool's answer and in slices for the timer - the event loop
goes round between chats, rows and deliveries - and a round that finds the previous one still going is skipped. The sweep reads the
waiting list once, not once per head of line; the board reads the queue without a write lock and gives up a round that meets one; the
clock texts of every row loop use one cached `Intl.DateTimeFormat` per zone, language and shape (the same text); four partial indexes
serve the questions that are not about one chat (`CREATE INDEX IF NOT EXISTS`, ignored by an older version of the file). `status.json`
now carries `loopDelayMaxMs`, `loopDelayP99Ms` and `timerJobs` (runs, skipped, longest stretch without a hand-back per job), and a
job whose longest stretch is over 500 ms leaves a `slow-tick` line in the log. A sweep step now reads its delivery again by id, so a
delivery a hook handed over or gave back between two slices is not given a false «queued for N min» or loses its pause's reason. What a
tool returns does not change. (`test/remote-healthz-stor-koe.mjs` runs the real gateway on a queue of 120 chats, 40 000 items, 12 000
deliveries of which 2 000 pending, with every heavy job on a round of 0.5-2 s and a second process writing, and judges it by the real
limits: no `/healthz` answer slower than 8 s, never 45 s without one, 99 % within 5 s; a heartbeat never 6 s old, 99 % under 5 s; every
job did its work in the window; sync and sliced answers equal, also through the tool; a delivery changed between two slices; the formatters
not rebuilt; nine mutants. Measured 8 December on the internal disk at load 15-34: the fix `/healthz` at most 1.8 s, heartbeat at most 2.2 s (3.7 s in
a 30-s window at load 30, where the postbud check's first pass over 2 000 pending deliveries held the thread 3.6 s);
the gateway before it on the same queue 17 answers in 60 s, 44 s without one, heartbeat 45 s old. On a machine too busy to tell (a
5-chat gateway already late) the two timing lines are SKIPPED, printed with their numbers, and everything else still decides.) Still
synchronous in one piece: the postbud check's list of deliveries that need waking (1.3-1.7 s with 2 000-3 600 pending), and a single SQLite
statement cannot be cut; the fix on the live Remote itself is not measured.

**A held write lock no longer holds the postbud's round for 5 s per list.** (Review R8 KAN 6, 9 December 2026.) The round reads the
stop list once at the start and again before each `claude stop` (R1 F3), and that read can write - on the gateway's own thread, with
the queue's full 5-s wait. Both reads now use the queue's short wait, and a busy lock reads as «no list»: nothing is stopped as idle,
the record is kept, there is no error, and the next round asks again. The same round also runs in the Stop hook's cleanup
(`bridge-hook.js postbud-cleanup`, a process of its own): it too now waits 250 ms, not 5 s, and under a held lock stops nothing as
idle - the gateway's 15-s round does it instead (R9 KAN 3). A close or STOP is unchanged. (`test/remote-postbud-genkontrol.mjs`
L0-L2, 12 checks in all: with a second connection to the queue holding the write lock the round is back in about 0.3-0.5 s; on d14b310 L0-L2 are red
at 5.4-5.6 s with «database is locked»; 4 mutants PBLAAS1-4, all caught, and the 4 earlier ones still caught.)

**The log no longer says Terminal access «expired» when it was ended before its time.** (Review R8 KAN 4, 9 December 2026.) When
the last platform's Terminal access went, the tick always wrote «terminal access expired» - also when the panel switched it off,
Remote was switched off, or the last platform's connection ended (then next to that platform's own line with the reason). It now
says «expired» only when the end it last had did run out, and «terminal access ended» otherwise. (`test/remote-terminal-udloeb-timer.mjs`
L1-L2, L1 red on 0a39b77; 3 mutants UDLOEB4-6, all caught.)

**A connection that runs out loses its Terminal access within a minute.** (Review R8 KAN 3, 9 December 2026.) The gateway itself
never swept: a connection that ran out was removed, and its Terminal access ended, only when a token was issued or a «keep» was let
go. Until then its end still counted - in `status.json`, for the postbud and the hooks' Terminal gates, and for the platform's own
running job, which the tick does not cancel while its platform has Terminal access. The gateway's minute round now sweeps too, and a
sweep that ended a connection saves `tokens.json`. (`test/remote-terminal-udloeb-timer.mjs`: a real gateway, its clock moved past the
grant's end by a test-only preload, nobody asking for a token - the platform is off within the round, with the log line that says
why, and the grant is gone from the saved file; U2 and U3 red on c868f2b; 3 mutants UDLOEB1-3, all caught.)

**«Until I switch it off» can be given again after a platform's connection ended.** (Review R8 BØR 1, 9 December 2026.) Since the
change below, the gateway ends a platform's Terminal access when its connection ends, and keeps the end the panel signed, so the
same end written again switches nothing on. «Until I switch it off» is always the same end (1 January 2100), so when the owner chose
it again after the platform was approved again, the gateway saw the same signed end: Touch ID, and the switch stayed off. Only a
period with a new end worked, or Remote off and on. Now the panel writes «off» for a platform once the gateway has read the panel's
latest write and shows that platform off while the panel's own end still lies ahead (`terminalEndsToClear`, `clearEndedTerminal`),
and a signed «off» for a platform whose Terminal access the gateway already ended now also uses up the end the panel signed. The
next choice, also «until I switch it off», is then a new end, with Touch ID as before. The same file again, a write for another platform, and an
unsigned write followed by the panel's file (the old end still in it) still switch nothing on - for a platform whose Terminal access had
already ended; for one that was still on, only since R9 KAN 1 above. (`test/remote-terminal-adgang-slut.mjs`
T2b and T6b, 4 new checks, 2 red on c868f2b; `test/remote-terminaltid.mjs` T5 and T6, the panel's logic compiled alone and its use in
`Panel.swift`; 8 mutants TERMSLUT9-16, all caught.)

**A platform's Terminal access now ends with its connection, so approving it again starts with Terminal off.** (Review R2 F1,
8 December 2026.) Terminal access is kept per platform (its OAuth client id) and only the panel's «Remove» cleared it. A connection
that died outside the panel - a reused refresh token revoked it, it ran out, a STOP wiped it - left its Terminal end in place, and when
the same platform asked again and the owner pressed «Approve with execution» (a Touch ID for the connection) it could run code on the
old Terminal time without a Touch ID of its own. Now the gateway ends a platform's Terminal access when it has no live connection left:
at a revocation, at the sweep of a connection that ran out, and before every new connection (a connection that ran out stays stored
until the next sweep). The end the panel signed is kept, so the panel writing the same end again switches nothing on; a new end, with
Touch ID, does. A platform whose connection is alive keeps its Terminal access when it is approved again. With a fresh gateway the
panel shows the lower of its own and the gateway's end (`terminalShownUntil`), so the switch reads off; that the same «until I switch
it off» could then not be given again is the entry above.
(`test/remote-terminal-adgang-slut.mjs`, 12 checks, 8 mutants, all caught; 7 of the 12 red on e68ec5a.)

**Cursor / Grok Bot can no longer close an approval request, and a closed item names who closed it.** (Review R2 F2, 8 December
2026.) Cursor's agents may answer an ordinary queue item with `bridge_decide`; the owner's rule for an approval request
covered «approve» and «deny» only, so «close» went through - the request expired and left the owner's queue before he saw it, and the
item said «closed by the owner in ChatGPT». «close» on an approval request now follows the same rule (ChatGPT and Claude only; others
are refused and told to use «later», which stays open to them), and a close names the caller's platform from its registration: «the
owner in ChatGPT», «the owner in Claude», «Cursor / Grok Bot», or «another platform» when none is given. An ordinary item Grok Bot may
still close. (`test/remote-afsender.mjs` A11, 6 checks, 8 mutants, all caught; 5 of the 6 red on e68ec5a.)

**A gateway that starts while another process holds the queue's write lock now starts.** (Review R1 F1, the gateway's half, 8 December
2026.) Right after it opens the queue the gateway records STOP (`observeStop`, gateway.js); with the write lock held past `busy_timeout`
that threw, `serve()` rejected and Remote did not start. Now a busy lock there is passed over and said in the gateway's log; STOP holds
meanwhile (every claim and gated write records it under the lock before it acts), and each 400-ms tick tries again without waiting
(`Bridge.observeStopNow`: `busy_timeout` 0 for that one try, then set back) until it is recorded, with a line in the log - a 5-s wait on
every tick would have held up /healthz for as long as the lock is held. Any other error still ends the start.
(`test/remote-gateway-laast-stop.mjs`, 9 checks, 9 mutants, all caught; on e68ec5a the gateway exited with «database is locked».)

**A queue whose write lock is held no longer keeps the queue from opening, and a chat's report is no longer lost when it cannot be
queued.** (Review R1 F1, 8 December 2026.) Recording STOP at open (`observeStop`) needs the write lock; held past `busy_timeout` by
another process, it made the `Bridge` constructor throw «database is locked» - after the index build had already been made to survive
the same lock. Now a busy lock there is passed over and said in the log (STOP is still recorded by every claim and by the next open),
and a Stop hook whose queue cannot be opened, or written before its report, keeps the report in `hook-errors.jsonl` - for a bridge chat
only, asked read-only. `test/remote-bridge-indeks.mjs` I5 now also requires that STOP is recorded at open when the lock comes free
within the wait (mutant INDEKS4). (`test/remote-bridge-laast-stop.mjs`, 9 checks, 6 mutants, all caught.) The gateway's own
`observeStop()` right after it opens the queue (gateway.js): the entry above.

**The postbud's round no longer stops a chat that got work while the round waited.** (Review R1 F3, 8 December 2026.) The round chose
the idle chats to stop on one list and then stopped them one after another, each stop waiting for a new list (up to 60 s in the
gateway's 15-s round) - a chat that turned busy or got a delivery meanwhile was stopped on the old verdict. `stopPostbud` now asks
again on each new list, right before each `claude stop`: a chat no longer on the stop list is left running and its record kept for
the next round. A close or STOP still stops everything owned. (`test/remote-postbud-genkontrol.mjs`, 9 checks, 4 mutants, all caught.)

**STOP, Remote off and Terminal off are no longer overtaken by a call that was already waiting.** (Review R2 F3, 8 December 2026.)
The gates in `RemoteTools.call` ran once, when a call arrived. `bridge_start`, `bridge_open_visible` and `claude_code_run` (resume)
then waited up to 15 s for Claude Code's list, and `task_send` and a project chat's board write waited for the whiteboard - and then
opened a Terminal window, an IDE tab, a job or an approval request without asking again. Each now asks again right before it starts
anything (`recheckFor`: the STOP the call arrived under, the gateway closing, Remote on, this platform's Terminal on), and the job runner
refuses every start once STOP or shutdown has closed it (`Jobs.close`). (`test/remote-stop-ventende-kald.mjs`, 19 checks, 13 mutants, all caught.)

**Remote panel: a gateway that has run for a while and does not answer says SVARER IKKE («NOT RESPONDING»), not STARTER («STARTING»).**
Measured on the live Remote on 8 December 2026: the gateway had run for 23 hours, but its main thread was blocked in synchronous
SQLite reads, so its probe of the public address failed (`online` false) and its heartbeat sometimes came more than 6 s late. The word
at the top said STARTING, and the owner believed Remote kept starting and stopping; nothing was starting. Now, when `status.json`'s
`startedAt` is more than 90 s ago and the gateway does not answer - either alive with a fresh heartbeat but not online (the tunnel's
own «error» still reads OFFLINE), or alive with a heartbeat that is late - the word is SVARER IKKE, in orange, with the line «Remote
kører, men svarer ikke lige nu. Sidste svar: 10.04.» (the time from `tunnel.lastProbeOkAt`; left out when it never answered). The first
90 s, a status file without `startedAt`, a gateway that says it is closing, and a heartbeat silent for more than 10 minutes (the pid may
belong to another process by now) keep the word they had. The rule is a pure function, `remote-panel/Sources/ConnLogic.swift`.
(`test/remote-panel-conn.mjs`, 24 checks, with five mutants.) Not measured yet: the panel app itself, rebuilt and looked at on a gateway that really blocks.

**`deploy-local.sh --rollback` to an older commit no longer empties `node_modules` for a version number, and does not rebuild a
whiteboard that is not used.** Measured on 8 December 2026 in a copy of the live folder: going back from 0.5.0 to the 0.4.1 commit
handed steps 4-7 to that commit's own script, which runs `npm ci` whenever the lock file differs at all. Between the two, the
`mcp-server` lock file differs only in the package's own version line, and 0.5.0 has no whiteboard at all, so its lock file counts
as changed. `npm ci` empties `node_modules` before it fetches, and offline it failed in both folders (`npm ci --offline`, exit 1,
ENOTCACHED): without the network, the way back stopped with `node_modules` emptied. Now, when the target's own script has no
`same_deps`, the script you started runs steps 4-7 itself, with `same_deps`. When the target's whiteboard runs the release in
`~/.local/share/warroom/current` (`chooseRelease`), and that release is valid (a 40-character SHA, `ROEGTEST_OK` naming the same SHA,
an entry file, and `ws` and `@tldraw/sync-core` installed), the bundled whiteboard is neither installed nor built, and the output says
which release runs. Updates forward are unchanged. (`test/remote-deploy-local-programmer.mjs` D17, with five mutants.) Not measured
yet: a rollback on the live Mac.

**A file open/save panel is reached through its own id, and the answer now says so.** Measured on 7 December 2026 (the audit log of
that day): the panel a browser opens for an upload runs as its own process, `com.apple.appkit.xpc.openAndSavePanelService`, and
keys sent to Google Chrome went to Chrome, not to the panel (`cmd+shift+g` opened Chrome's search bar). Keys sent with `app` set to
the panel's id did reach it - `escape`, `right` and `return`, 8 calls over two sessions - and setting the «Go to folder» field
through Chrome with `computer_set_value` worked. Now, when the app list the gate has already fetched for the call shows such a
process, the answer to a key, text, click or scroll sent to another app ends with that route, and so does the refusal the
send-guard gives a Return to a browser; the guard itself is not loosened. Two small gates come with it: a key or text for the
panel's id is refused, naming the processes, when two or more panel processes run (the helper delivers to the first of them, which
may not be the panel in front of the person), and `return` or `enter` sent to the panel - also with a modifier - asks every time,
even in `allow`, because the same key opens the highlighted file, saves, or replaces a file and the key does not say which. Text
with a line break typed into the panel's id (`computer_type`) asks the same way, because the line break is a Return.
`escape`, arrows, other keys and text without a line break are not asked. (`test/fil-panel.mjs` F1-F9, with eight mutants.) Not measured yet:
`cmd+shift+g`, `/`, `~` and text typed into the panel's id are not claimed to work; whether the panel process
goes away when the panel closes; two real panels at once; and the wait that keeps a step out of the app the person is using still
looks at the named app - the panel's process, not the host app. That is unchanged here and not measured.

**`computer_find`, `computer_wait_for`, `computer_press` and `computer_set_value` take `window`: only the windows whose title
contains that text are searched.** Measured on 7 December 2026: `computer_find` in Google Chrome spent its 10 seconds in another
Chrome window (a claude.ai page) and never reached the window the agent meant (`stopped_early`). The filter is applied before the
walk, so the time goes to the window you name. It matches the same title `computer_windows` lists, case does not matter, and in a
browser that title carries the tab group name. No window matching is its own answer - `window_not_found`, nothing searched - not an
empty result. For a press, the consent gate's lookup and the press itself search the same window. The text travels on stdin like
`title` and `contains`, and the audit log does not keep it in clear. (`test/vindue-filter.mjs`: the rule compiled on its own, the
helper's call sites, and the server sending it to a stand-in helper.) Not measured yet: a search in a real Chrome with two windows.

**The consent question says the real reason it asks.** When a menu item could not be found in the app's menu, the question said
the item might delete or quit something, «a guess from its name or shortcut»; now it says the item was not found and is treated as
one that may, and when the app's menu could not be read at all, it says that. A click or a drag on an element without a name of its
own, on a page that could not be ruled out as a password manager page, or on an element whose name looks like it may delete, clear,
discard, replace, close, quit or sign out something now says which, and for a drag it speaks of the start of the drag. A nameless
icon inside a button with such a name is asked about with the button's name, not as nameless. The agent's answer to such a call -
refused, or still waiting for the person - now carries the same reason (`Why it needs the person's yes: …`), and for a menu item that
could not be found or read it adds that `computer_menus` shows the paths the app really has; before, the agent only learnt that the
person said no. The `computer_drag` description now says that a drag starting on an element that has no name of its own and could
be a button (a button, an image, or an element of unknown kind) asks every time, also in `allow`. Which calls ask and which go
through is unchanged. (`test/menu-genvej.mjs` 6-10, `test/knap-ord.mjs` 28-35, `test/fil-panel.mjs` F3 and F6.)

**Remote: an update no longer reads Remote as off because the gateway was slow to answer.** `update.sh` decides whether Remote
was on before the update by asking the gateway's `/healthz` (3 s at most), and only then opens the new panel with Remote on. The
gateway it replaces stalls: measured on 7 December 2026, its `status.json` heartbeat had gaps up to 24 s, and 34 of 59 s were older
than 6 s, and under memory pressure its longest gap was 32 s - one question could read Remote as off while it was on, and the
update then left it off. Now a gateway that runs and does not answer is asked again until 90 s have passed: each question waits up
to 3 s, then 1 s before the next, so under load one round takes 4-10 s and the last answer can come a few seconds after the 90. One
that still has not answered stops the update before anything is done (exit 2), and the line says the way through: «the gateway
(pid …) runs, but /healthz did not answer within 90 s … nothing done - try again in a moment, or switch Remote off in the panel,
run the update, and switch it on again». What counts as on is unchanged: the gateway answers as itself with Remote on.
`status.json` alone never counts, because it lags the owner's switch (the panel writes «off», then stops the gateway; a stalled
gateway still says on). No gateway running, one that answers off, and one whose `status.json` says it is closing (`shuttingDownAt`:
its port closes at once, and its cleanup can take up to 30 s more) are off at once, as before; a gateway that goes away during the
wait is off as soon as it is gone. (`test/remote-update-slow-healthz.mjs`, the real `update.sh` with a stand-in gateway: one that
answers only 40 s after the first question counts as on, also when its `status.json` says off (W1); one that never answers while `status.json` says on stops the update
after the 90 s, with the way through, and nothing is deployed or opened (W2); no gateway (nothing asked) and an answer of off stay
off (W3); an answer of on at once is on, asked once (W4); a closing gateway is off at once (W5); one that dies 12 s into the wait is
off once it is gone (W6); the same stop reads word for word in Danish, with a window of 5 s (W7); mutants PROBE1-PROBE10. Not measured: an update against
the owner's own stalling gateway.)

**Remote: `update.sh` no longer spends 10-15 s or more each time it looks for the panel on a busy Mac.** Measured on 7 December
2026: the list of every process was 2 MB, its longest lines 75-78 KB (chats with long command lines), and bash's `read` takes a
pipe one byte per system call - one look for the panel took 14.5 s, and an update looks at least three times. Under load each
`update.sh` call in `test/i18n-bash.mjs` took over 80 s, and the staging run of this release timed out on that test (2705 s,
against 116 s a few hours before). `awk` now picks, in one pass, the lines whose command begins with the panel's executable, before
the loop; the loop decides as before, so the same panels are found. With a 2.3 MB stand-in list, the shell's own CPU time for one
look went from 0.94-1.04 s to 0.01 s, and one look from 10.8 s to 0.6 s at normal priority. Nothing else changes for the user.
(`test/remote-update-ps-scan.mjs`: exactly the panels of the app in Applications are found - with arguments, after a tab, with
blanks at the end, one listed twice counted once, under UTF-8 and `LC_ALL=C` (P1); a longer path that begins with the executable,
the path inside another process's argument (also in a 77 KB line) and the app copy in another folder are not (P2); `ps` is asked
once, as before (P3); the shell's own CPU time stays under 0.25 s (P4); a `ps` that fails finds what it found before (P5); mutants
PS-SCAN1-PS-SCAN4.)

**Tests: the board's clock is checked on both sides of midnight.** `test/i18n-overview.mjs` expected the time alone for a chat
that had been quiet for 25 min, so it went red between 00.00 and 00.25, when that time is yesterday and the board rightly shows the date
(staging on 7 December 2026 at 00.08). The expected text now follows the board's own rule, and a new check reads the board two days
later, so the date is tested at any time of day (one day later is still the same date between 00.25 and 01.00 on the night the
clocks go back; mutant OVERBLIK-DATO1 is caught). Nothing changes for the user.

**Remote: a chat with a long history of completed deliveries no longer costs the overview more than a short one - what stayed of the freeze.**
Measured on 6 December 2026: with the indexes below, the gateway kept answering under memory pressure (82 of 84 /healthz within
8 s, longest gap 32 s), but 37 % of its main thread was still in one kind of call, a single row read from the queue. Five of the
overview's per-chat questions asked for a status or a newest time, and SQLite answered them by walking that chat's whole history
back through the chat index: the newest open item (when none was open, as for most chats), the newest word, the deliveries waiting,
the one on its way and the failed or held one - 32 to 705 times slower for a chat with 20 000 items and 6 000 deliveries than for
one with 200 and 60. The queue has five more indexes (status and time per chat, id last, so the newest is read off the index), and
the three questions that combine states are asked one state at a time; the newest open item is asked the same way by the doorbell,
by an instruction's carried questions and by `bridge_take`. Same answers as before. Not cured: a chat's old failed, blocked or
never-completed deliveries are still walked back, as before (a review measured 88-136 times slower for 6 000 such deliveries than
for 60, as before the change). The first start after the update builds the five indexes: 3.4 s on a 49.7 MB queue, the next start
12 ms (measured). (`test/remote-bridge-indeks.mjs`: for confirmed and completed deliveries, no per-chat statement costs more for a
long chat than for a short one (I6, measured, as a query plan reads the same for a walk and a lookup),
the rewritten questions give the same row as the forms they replace on a queue with every combination (I7), no file asks for the
newest open item by walking back (I8), and the five indexes exist on a new queue and are built on an existing one; mutants
INDEKS5-INDEKS11. Not measured: the gateway on the owner's own queue under memory pressure with the fix.)

**Remote: the chat overview no longer reads whole tables for every chat - a large queue froze the gateway.**
Seen on the owner's Mac on 4 and 5 December 2026: Remote stopped answering, also on 127.0.0.1 (/healthz silent for 20 s, the panel
showed «starting»), and a sample of the gateway had its main thread in the chat overview's per-chat queries, each reading a whole
table from disk (a 44 MB queue, about 100 chats). The overview runs every 10 seconds, on the board and for `bridge_overview`. The
queue now has three indexes by chat (`items`, `deliveries`, `approvals`), built at the first open after the update; if the write
lock is busy for longer than the queue waits (5 s), that open goes on without them and says so in the log, and the next open of
the queue - a chat's hook, a command or the next start - builds them (a lock still held through the open's next 5-s wait stops
the open, as before the update). The old code runs unchanged with them. (`test/remote-bridge-indeks.mjs`: on a queue of that size no per-chat query reads a whole table, the indexes exist on a new
and an existing queue, the overview is the same with and without them and at least 5 times faster with them, and a write lock
held past the wait does not stop the queue from opening, and the open says so in the log; mutants INDEKS1-INDEKS4 and INDEKS12. Not measured: the build time on the owner's own queue.)

**Remote: the gateway, the board adapter and the staging runner survive «setTypeOfService EINVAL» inside Node's own fetch.**
Seen on the owner's Mac on 3 December 2026: the gateway died once (gateway.log: «setTypeOfService EINVAL … at writeH1», Node
25.9.0), and every connection went with it. undici 7.x - the fetch in Node 24 and 25 - calls `socket.setTypeOfService()` in
`writeH1` without a try/catch; a connection reset at that moment throws from undici's own path, where no caller can catch it
(nodejs/undici#5547, fixed in undici 8.8.0, not in 7.x). `mcp-server/remote/tos-vaern.js` wraps that one call: EINVAL from it is
swallowed, every other error is thrown as before, and on Node 22 (undici 6, no such call) nothing changes. The gateway and
`tavle-mcp.js` switch it on first; `staging-run.mjs` does when `tos-vaern.js` is beside it, and a lone copy of it runs without
the guard and says so (S3). (`test/remote-tos-vaern.mjs`: a real reset connection ends a process
without the guard and not one with it, the real gateway lives on and answers /healthz, a successful call still returns the socket;
mutants TOS1-TOS7, all caught. Not measured: the owner's own Mac after the change.)

**Remote: `bridge_start` no longer reports a chat that is up as «verified live: NO» when its check runs to the deadline.**
Found by a new test before release. `verifyStart`'s last round sleeps past the deadline and asks for the list of Claude chats with
no time left, which answers «not known»; that overwrote the list read a second before, and a chat seen and still alive was reported
as a failed start. A round whose list is not known now keeps the last list read in the same window; an empty list still counts as
the chat gone. Codex starts are unchanged. (`test/remote-bridge-start-deadline.mjs`: the real gateway over HTTP with a stand-in
claude, four checks of one start - red on the old code, green on the new; a precondition not met under load answers «UMÅLT», not a
verdict; mutant BRO1, caught. Not measured: a real Claude Code start.)

**Remote: a chat that asked and then went on into a long tool call stands as working, not «kræver dig».** Seen on the
owner's Mac on 1 December 2026: of 8 chats under «Kræver» in the panel, 1 had its process at work. In the overview (`overview.js` chatOverview) the rule «an
unanswered question» stood before the rule «the process works in a long tool call» (busy, the conversation quiet for over 10
minutes, a tool call open for at most 2 hours), so the question won. The tool-call rule now stands first and, when a question waits, carries the mark the
10-minute rule already gives («dens seneste besked ventede på ejeren»): the panel's «Chats og kø», the voice and the board show the
chat as working, and no notification is made for it. The question is back as «kræver dig» when the chat is busy and quiet with no call open, or when its
turn has ended - under the same notification key (`i:<item>`), so a question never announced is announced then. A conversation
written again while the process is busy is the 10-minute rule, as before: working. A pending approval is never passed
by: it stays «kræver dig» with its notification. The chats outside the bridge have no question rule and are unchanged.
(`test/remote-overview.mjs` L32: 7 checks, 3 of them red before the change; mutants L32-spoergsmaalet-foer-vaerktoejskaldet and
L32-godkendelse-skjules-af-vaerktoejskald, both caught. Not measured: the owner's own Mac after the change. Not changed: an approval in a chat
that is busy and wrote within 10 minutes stands as ARBEJDER under «Venter på dig», as before, and the notification does not
announce it while so.)

**Remote: an item answered in a Codex chat comes back when Codex has answered, or at once when its run fails.** Codex has no
Stop hook, so a delivery its `codex exec resume` run confirmed after 15 seconds never got an outcome, and the item the owner had
answered stayed out of the queue's order for the full 6 hours of the 0.5.4 rule - also when the run failed after those 15 seconds,
with nothing saying why (found by an independent review, R19b). Codex's notify hook now gives a finished turn the receipts a Claude
turn gets from its own hooks: started, then the turn's message as the outcome of the newest instruction it started on (completed
with a 🟢 anchor, answered without one, blocked on the owner when it asks). A run that ends without exit 0 after its delivery was
confirmed - an exit code, a STOP, its 30-minute limit - blocks that delivery with why («codex exited 3»), unless it already has an
outcome. (`test/remote-next-in-reply.mjs` N22: the real codexDeliver and job runner with a stand-in codex that runs past the 15
seconds, and the real notify hook; 2 checks, both red before; mutants NEXT23 and NEXT24, both caught. Not measured: a real Codex. Not changed: a
run that is still going when the gateway stops has no end the gateway sees; the 6-hour limit still brings its item back.)

**Remote: the queue's view counts and offers every item still being discussed, never reads -1, and never stands still or writes.**
Found by independent reviews (R19, R19b) of 0.5.4:
- `history_open` in `bridge_status` was one too low - -1 when nothing else was open - while the owner's answer to the item being
  discussed was on its way; it is now the open items that are not in the line (R19 F5).
- When `bridge_next` went past the item being discussed because the answer to it was on its way, and presented the next, the first
  was neither counted nor offered again when its delivery failed - not until its presentation lapsed 30 minutes later, and not at all
  once the newer one was approved. Every item still being discussed (presented, undecided, under 30 minutes) is now counted in
  `awaiting_delivery` while its answer is on its way, counted in `waiting` behind the newest one once its answer has an outcome, and
  offered again, newest first, before a new item is taken (R19 F6).
- The view at the end of an answer (`Bridge#peek`) waits at most 250 ms for the queue's write lock - not the connection's 5 seconds -
  on the gateway's one thread; a writer elsewhere makes it say «could not be read just now». It no longer marks run-out approval
  requests after its rollback (one SELECT instead), and the order reads the line - which marks them - before it asks which items an
  instruction answers, so a run-out request does not let its item be offered once while a free instruction to its chat is on its way
  (R19 F8). An index on `deliveries` was measured and not added: on a queue of 3,000 items, 230 open and 2,000 deliveries, SQLite
  already builds an automatic index for the query, `queueOrder` took 7 ms and `peek` 21 ms without one (one run at load 31,
  with a probe kept outside this repository).
- The texts the AI reads no longer say the person «has already answered» a skipped item: any instruction to its chat made after it
  counts as its answer, whatever it says, and the texts say so (R19 F9).
- A hand-over the chat's own mod holds while the chat is working (it goes in when the turn ends) is no longer marked «delivered but
  the chat showed no sign of starting» after 3 minutes - that mark brought the item back as `next` until the turn ended (R19b F3).
(`test/remote-next-in-reply.mjs` N12d, N18b, N23 (4 checks), N24 (3), N25 and N16c (R19 F7: a mark from before the start is no outcome once the chat
started - already so since 0.5.4's round 5, locked here); mutants NEXT25-NEXT33, and NEXT20 re-anchored: all ten
caught. Not measured: the live queue, ChatGPT or Grok Bot reading the new words.)

**Remote: `bridge_status` counts the items being discussed the way `bridge_next` offers them.** When the owner's answer to
the item being discussed was on its way, `bridge_next` went past it and presented the next; if that answer then failed, the first
waited again behind the new one - `bridge_next` said «1 waits after it», but `bridge_status` showed `waiting` 0 and left it out of
`questions` and `oldest_waiting_since`. And `being_discussed` named the newest item being discussed even when its answer was on its
way and `bridge_next` offered an older one. Both now come from the same rule as `bridge_next`. Found by the review of the queue.
`test/remote-next-in-reply.mjs` N23b, N23d (red on the code before), control mutants K1-status-taeller-kun-ordenen,
K1-nyeste-diskuterede.

**Tests: the checks that compared two moments, or waited a fixed time under load, no longer turn red without a fault.**
Staging of 0.5.4 on 1 December 2026 (load about 50) was red on checks whose minutes moved while the run took over a minute, or
whose wait ran out under load. Each now compares at one moment, or waits for a state, and still turns red on a real fault:
`test/remote-overview-a43.mjs` A4, A5, A6, A9 and A12 compare the answer with the queue's own speech computed at the answer's
own `at`; `test/remote-panel-koe.mjs` Q4, Q5 and Q10 compute the panel's and the voice's lines each at its own moment and compare
them word for word, clock words too; `test/remote-next-in-reply.mjs` N1 and N9 allow the minutes the run itself took (R19 F11),
and N21 rewrites and reads each row inside one transaction, so the gateway's sweep cannot mark it in between (R19b F5);
`test/remote-c-stop.mjs` waits for the gateway to listen, to record the postbud and for the launch to show (60 s each, ending
at once if the gateway exits) instead of 8 s from the spawn; `test/remote-stop-e2e.mjs` waits on through macOS' EPERM for a
process group that holds only ended processes, until kill(2) says the group is gone. The mutants A43-saetningen-med-andet-ur,
PANEL-KOE-stemmen-med-andet-ur, PANEL-KOE-svarets-tid-passer-ikke, NEXT34, NEXT35 and C-STOP-postbuddet-starter-aldrig
(all six caught) are there to show that each can still be red. `test/remote-stop-e2e.mjs` (it builds a Swift harness) passed all its checks with the change and without it, run one after the other on 2 December 2026 at load about 25; at load 74 two of its five
scenarios had failed in their set-up, waiting for the postbud to start. Two
mutants, G2 and G4, named code changed on 25 November 2026 (Terminal access per platform; «until switched off») and could not
run; they are anchored on the same lines again, and both are caught.

**Remote: the same refresh sent twice within 60 seconds no longer disconnects the AI, and every refresh is logged.**
Until now the first second use of a refresh token revoked the whole connection (`oauth.js`); ChatGPT and Grok Bot were both
disconnected that way on 29 November. Why they sent a used token again is not known: an answer lost on the way under load is a
hypothesis, not proven. Now the same client sending the refresh token it has just used again, within 60 seconds of that use
(`REFRESH_REPEAT_MS`, its length set by the security review), gets the same answer - the same new access and
refresh token - and nothing new is issued; two requests at once both get it. The answer is kept only in the gateway's memory, for
those 60 seconds and at most 64 at a time, never on disk; after a restart none is kept, and a repeat then revokes, as before. A refresh whose new tokens could not be
saved (a full disk) hands nothing out and leaves the refresh token unused, so the client's retry is a first use, not a reuse.
Everything else is the rule from before: another client with the token gets «Invalid refresh token», and a second use after the
window, after the answer's new refresh token has been used, after the connection ended, or asking for a wider scope or another
resource revokes the connection; a connection revoked or stopped on the Mac answers no repeat at all. Every refresh is now a line in the activity log - its time, the client, the connection
and the outcome (renewed, repeated, revoked and why, refused, failed), never a token or a hash of one - so the next revocation can
be explained. The monitor's alert says «not as a repeat within its window». `test/remote-oauth-refresh.mjs` (F0-F10, G1-G4),
`test/remote-gateway.mjs`.

**Remote: a revocation while the disk is full is still logged and still raises its alert; a pair that could not be saved is not kept.**
When a reused refresh token revoked a connection and the revocation could not be saved (a full disk), neither the
error line «refresh token reused» nor the refresh's «revoked» line was written, so the monitor raised no HIGH alert. Both are now
written whether or not the save succeeds. And a new pair whose save failed no longer stays in memory: it reached no one, and before, each
retry on a full disk added one more. Found by the review of the refresh window. `test/remote-oauth-refresh.mjs` F10b, F10c (red
on the code before), control mutants OR-O2-ugemt-par, OR-O1-fejl-efter-gem, OR-O1-linje-uden-finally.

**Remote panel: five pages, and everything that waits for the owner on one of them, «Nu».** Seven pages became five: «Nu»
(Now), «Forbindelser», «Tavle & TV», «Fejl og advarsler» and «Mere» (More). «Nu» is the start page: on top, «Venter på dig» holds a
request to connect or to push (the window jumps to «Nu» when a new one comes), a HIGH alert with the way to «Fejl og advarsler», a
macOS permission that is missing with its own button, a stopped whiteboard with «Start tavlen», and then the chats that wait - the
first marked «NÆSTE», the order the voice reads aloud. Under it «Arbejder» (Working): a chat whose state cannot be told stands last
there with a grey UKENDT mark and its reason, counted apart in the heading («Arbejder 3 + 1 ukendt») - not under «Venter på dig», not
in the number in the sidebar, and without sound; when Claude Code's process list cannot be read at all, one orange line on top of
«Nu» says so. Then «Inaktive» folded, and the open chats the bridge does not know as one folded line that opens by itself when one of
them waits. Above every page: the state, the Remote switch, the address, the terminal in one line, a platform without a connection
with its switch, and Emergency STOP with one line under it. «Tilladelser» and the activity are under «Mere»; the guide to connect a
new AI is one closed fold under «Forbindelser». What ChatGPT cannot do is said in words, once, and on a chat only where it differs; a
delivery's whole chain only when it is blocked; the diagnosis' ok checks fold away. One number in the sidebar for «Nu» and one for
«Fejl og advarsler». The request card, Touch ID, Revoke, the terminal per platform, the trash and the push card keep their logic and
their steps. No press that matters for safety takes more presses than before (`test/remote-panel-navigation.mjs` N10 measures the
click table). (`test/remote-panel-nu.mjs`, `test/remote-panel-navigation.mjs`, `test/remote-panel-koe.mjs` Q12-Q14,
`test/remote-panel-fejl.mjs` F7, `test/remote-panel-whiteboard.mjs` W7.)

**Remote: an open chat the bridge does not know that waits for the owner in its own window is shown as waiting, and announced
with sound.** The panel made Claude Code's «waiting» «idle» for such a chat, and the notification left it out, while
ChatGPT's `bridge_overview` (0.5.4) already said «heraf 1 kræver dig». The panel's overview now takes these chats from the same
rule as ChatGPT's `not_registered` (`outsideBridge`, with the same list of conversations), each with its state and one line, and the
gateway's attention round announces one that waits. (`test/remote-panel-koe.mjs` Q13, red with the three files of 0.5.4.)

**Remote panel: one language.** With Danish chosen, about 30 of the panel's own texts stood in English beside the Danish
(the section names, the STOP lines, «Remote access», «Revoke», the notices, the Touch ID questions, the notification for a new
connection). Every text the panel shows now goes through its translation; «Emergency STOP» keeps its name in both languages. The
English is what the panel said before. The diagnosis' checks come from the tools and stay as they are. (`test/i18n-panel.mjs` I1
reads every place the panel shows a text and fails on one outside the translation.)

**Panel: Emergency STOP and the approve buttons stay visible when the panel's window is not the active one; Touch ID comes at once after a press.** The buttons used `.borderedProminent`, which draws its colour only in the key window. macOS 14 brings the panel forward for a new request without activating it, so the bezel turned light grey under a white label and STOP and «Godkend» were nearly invisible until a click into the window. They now use one solid style (`SolidButton.swift`: STOP red, approve blue, fixed colours) in every window state. Pressing a button that asks for Touch ID now makes the panel active first, because macOS shows the Touch ID sheet for the active app; a new request still never makes the panel active by itself. Proof: the page drawn off screen (an inactive window) before and after; the Touch ID part is measured live in the accept-test window, not before.

**Panel: «Nu» no longer says «Intet venter på dig.» while a chat outside the bridge waits for the owner.** An open chat the bridge does not know, waiting in its own window, gave the notification with sound and a 1 in the sidebar, while the page itself said «0 venter på dig» on top and «Intet venter på dig.» in the first group; the chat stood only in the folded line at the bottom. The sentence on top, the heading's «N chats» and the sidebar now count ONE number: the presses, the chats in the queue that wait, and the open chats outside the queue that wait. When only such a chat waits, «Venter på dig» says where it stands, in the folded line's own words («1 åben chat står uden for køen · 1 venter på dig», orange), instead of «Intet venter på dig.». The chat is counted, not moved: it stays in the one folded line that opens by itself, so nothing is shown twice. The voice's summary is unchanged (it names these chats apart). (`test/remote-panel-koe.mjs` Q15, Q2; `test/remote-panel-nu.mjs` T10.)

**Panel: «Intet venter på dig.» is said only when the overview is read.** «Nu» is the start page, and the first reading of the overview can take up to 30 seconds under load. In that time, and after a first reading that failed, «Venter på dig» said «Intet venter på dig.» although a chat could be waiting. The group now says «Læser …» until the overview is read, and «Overblikket kunne ikke læses: …» with the reason when the first reading failed. A press that waits (an approval, a permission) is shown at once as before, because it does not come from the overview. (`test/remote-panel-nu.mjs` T11.)

**Panel: the orange line on «Nu» follows the switch at once.** After the owner switched Remote (or the Terminal) on, the top of the window said ONLINE / «Terminal: til …» at once, but the orange line «ChatGPT kan ikke se chats, sende til dem eller vække dem: Remote er ikke tændt …» stood until the overview was read again, up to 60 seconds later: two lines on one page that contradicted each other. The window now reads the overview again when Remote changes (the owner's switch, and what the gateway itself says), when the connection changes (OFFLINE / STARTER / ONLINE), and when a Terminal end changes. Nothing that moves by itself is in that key, so there is no extra reading without a reason. (`test/remote-panel-nu.mjs` T12.)

**Panel: no English tail in the Danish line when Remote is off.** The orange line on «Nu» read «ChatGPT kan ikke se chats, sende til dem eller vække dem: Remote er ikke tændt: Computer MCP Remote is closed.» (or «Remote access is off», «Emergency STOP is active»): the gateway's reason for that rule ends in a fixed English text, set into the Danish sentence after a second colon. Remote off now has short words in the panel, as Terminal off already had: «… : Remote er slukket.» («Remote is off.» in English), for every reason the gateway gives. The test feeds the line the gateway's own answers for four states (nothing runs, Emergency STOP, switched off, closing), not a text written in the test. (`test/remote-panel-nu.mjs` T6.)

**Panel: «Start tavlen» on «Nu» says what happened.** The row «Tavlen kører ikke.» on «Nu» has the button «Start tavlen». When the start failed, the reason stood only on the page «Tavle & TV»; on «Nu» nothing happened, and the row just stayed, as if the press did nothing. The board's own message is now drawn right under the row with the button, from the same place «Tavle & TV» reads it. (`test/remote-panel-whiteboard.mjs` W8.)

**Panel: an UKENDT chat in «Arbejder» has no queue number.** The rows in «Arbejder» were numbered by their place in the list, so a chat whose state cannot be told, standing last there, got the next number («4», «5» …) as if it stood in line, while the heading counts it apart («Arbejder 3 + 1 ukendt») and the voice numbers only the chats that work. Now only the chats that work are numbered, 1..n without gaps, the same numbers as the voice's; an UKENDT row has an empty place of the same width, so the rows still stand in line. Where it stands, its grey mark and that it gives no sound are unchanged. (`test/remote-panel-nu.mjs` T13; `test/remote-panel-koe.mjs` F8.)

**Remote: a start no longer fails without a word when the port is still taken.** A gateway that was closing stopped its heartbeat at once but let go of its port only at the very end, after a cleanup that can take up to 30 seconds (`claude agents` and `claude stop` for the postbud). A gateway the panel started in that time died on «listen EADDRINUSE», said only in gateway.log, and the switch fell back to off: «STARTER» for a second, then «OFFLINE», nothing at the top. The gateway now lets go of the port right after it has said it is off; everything is refused from that moment anyway. When the port is still taken (another program, or an old gateway that hangs), `serve` ends with its own exit code (48), and the panel says «Remote kunne ikke starte: porten er optaget. Prøver igen om et øjeblik …» and tries once more five seconds later, unless the owner switched off; a second failure is said too («… porten er stadig optaget. Slå Remote til igen om lidt.»), and the panel stops there. The panel also waits for a closing gateway before it starts a new one (the next paragraph). (`test/remote-gateway.mjs` G15 holds the cleanup and binds the port during it; `test/remote-panel-port.mjs` P1-P3, the real Panel without a window, as in `test/remote-stop-e2e.mjs`.)

**Remote: the panel never starts a gateway beside the previous one while it is closing.** Since the gateway lets go of its port before its cleanup, a new one could start while the old one was still cleaning up; the old one could then stop a postbud the new one had started, and its last write to status.json could stand over the new one's. When the owner switches Remote on, the panel now looks at the process in status.json first: as long as it still lives, is the same process (its pid and its start time, so a pid the system has given to another program does not count) and is not the panel's own, the panel starts nothing - also when its heartbeat is old - and says «Den forrige Remote er ved at lukke - starter om et øjeblik.» It starts by itself as soon as the process is gone. If it is still there after 35 seconds, the panel says «Den forrige Remote er ikke lukket efter 35 sekunder, så Remote er ikke startet. Slå Remote til igen om lidt.» and starts nothing. A gateway that runs normally (fresh heartbeat, not closing) is refused as before; the port retry above stays as a safety net. (`remote-panel/Sources/GatewayStartLogic.swift`; `test/remote-panel-port.mjs` P4 measures the decision case by case, P5-P6 the real Panel without a window.)

**Remote: `bridge_send` gives its receipt within seconds when Claude Code's list of sessions is slow to read - and a list that has
not answered is said as «not known yet» and starts nothing.** The call waited for the list twice, each time up to the
reader's 15 s: before it chose the receipt's wording, and before it decided whether to ask for the postbud. With every read at
20 s the receipt - the delivery's number and its state - came after 33 s, 3 s of them the wait for the chat's own hook. And when a
wait ran out, «not known» was read as an empty list: the receipt said the chat «is not open on the Mac right now» and «NOT
activated: nothing can start …», and the postbud was asked for on whatever list the gateway had, up to 30 s old. Now the first
list is read while the call waits those 3 s for the hook, and the list after the hand-over - still a read started after that
point, as in 0.5.3 - is waited for at most 3 s (`RECEIPT_LIST_MS` in `remote/tools.js`); so is the read after the wait for the
start. A list that has not answered by then is «not known yet», and the receipt says that: «Whether <chat> is open on the Mac is
not known yet: Claude Code's list of sessions has not answered» and «NOT decided yet: nothing is started for <chat> on a list that
is not known - delivery #N stays queued, and whether something must start the chat is decided when the list has been read». No
postbud is asked for on it. The same question is put when a read started after the send has answered (`whenClaudeSessions` in
`remote/bridge.js`), by the rule the call itself uses: only while the delivery still waits, never for a chat that is working, has
the mod or waits for a usage limit, and not while a postbud checks the queue. A list that stays unknown starts nothing; the
gateway's own 30-s round decides, as before. With a list that answers in time the call decides and says what it did before.
`bridge_decide` and a task approval use the same receipt text; they ask for no postbud. Not changed: the reader's 15-s wait for
every other caller (`bridge_delivery`, `bridge_status`, `bridge_decisions`, `bridge_start`, the hook, the CLI), the wait for the
chat's hook (3 s; 20 s for a chat with the mod or one registered as waiting) and `wait_seconds` (default 45, at most 90).
`test/remote-send-receipt-slow-list.mjs` now judges the time. K1: the receipt within 10 s while every read sleeps 20 s - 3 s for
the hook and at most 3 s for the list, 4 s to spare on a loaded Mac; one wait of the old length gives 18 s. New: K1c (the receipt
says «not known yet», and does not call the chat closed, open or working), K6 (no postbud is asked for when the receipt comes, nor
before a read that started after the send has ended - the postbud is a stand-in that writes one line, and the gateway's own round
is switched off in the test) and K7 (once that list is read, the postbud is asked for: postponed, not dropped). K2-K5 now cover
the 25 s after the instruction is sent; «while the instruction is being sent», as the paragraph below has it, is about 6 s now.
Measured on 2 December 2026: red on `d8f6251` with this test (K1 33.0 s, K1c and K7; load 6), green with the fix (K1 6.0 s; the
postbud was asked for 35 s after the send, after two reads had ended; load 7). Four new mutants in
`.github/mutanter-gateway.json`: SLOW3 (15 s again: K1, the receipt after 30.0 s), SLOW4 («not known» read as closed: K1c), SLOW5
(the postbud asked for on a list that is not known: K6) and SLOW6 (the postponed decision dropped: K7); SLOW1 and SLOW2 name K2-K5
by their new labels. 6 of 6 caught, and the test green again each time the file was restored. Sister tests on this build: 21 of 21
passed - `remote-bridge`, `remote-bridge-withdraw`, `remote-gateway`, `remote-next-in-reply`, `remote-stop-e2e`,
`remote-agents-async`, `remote-postbud-ondemand`, `remote-koe-k2`, `remote-koe-http`, `remote-koe-791`,
`remote-panel-overview-porte`, `remote-afsender`, `remote-decisions-http`, `remote-doorbell-e2e`, `remote-gateway-gates`,
`remote-b11-delta`, `remote-bridge-b11`, `remote-questions`, `remote-tasks`, `remote-whiteboard-not-installed` and
`remote-postbud-zombie`; the two `-live` tests, which need a real Claude Code, were not run. This replaces the sentence in the
paragraph below that the time of `bridge_send` is shown and not held fast. Not built: an upper limit for the whole call - with the
defaults it can still wait 3 + 3 + 45 + 3 = 54 s, and 20 + 3 + 45 + 3 = 71 s for a chat with the mod (computed from the code, not
measured; 93 s and 110 s before). Not changed either: `bridge_delivery` waits up to 15 s for the list (K1b shows 15.0 s and does
not judge it). Not measured: ChatGPT or Cursor against the live gateway.

**Tests: the gateway keeps answering - a request to connect, a token refresh, the connection's next call - while every read of
Claude Code's list of sessions takes 20 s.** Reported by the owner on 1-2 December 2026: an AI connected to Remote
repeatedly showed no visible approval and gave no receipt for an instruction it had sent. Counted in the gateway's own log
(`activity.jsonl`, 1 December 12:00 to 2 December 03:00, local time): 13 calls reached the tunnel and got no answer - 11 to
`/mcp`, 2 to `/token`, 8 of them between 01:27 and 01:44. The log does not say why, and nothing here claims that those 13 calls
met a slow read. The build running then (`fe76cdc`, deployed on 28 November) read the list synchronously (`claude agents --json`,
15-s timeout) from its timers and twice inside `bridge_send`; 0.5.3 reads it with one asynchronous process at a time (the
paragraph on that below). `test/remote-send-receipt-slow-list.mjs` holds the consequence fast, on the real gateway (`cli.js serve
--enable`, port 0, its own folders) with a scripted `claude` whose `agents` sleeps 20 s on every read and a connected AI
(OAuth/PKCE, the SDK's client) that sends an instruction to a closed chat. While the instruction is being sent: `/healthz` answers
within 1.5 s in at least 80 % of the probes and never twice slow in a row (K2; a plain node server beside it is the control); a
new AI's request to connect, made 2 s in, is in `status.json` - what the panel shows under «Venter på dig» - within 5 s (K3); the
connected AI's next call, 4 s in, is answered within 3 s (K4); another AI's token refresh, 6 s in, within 3 s (K5). The receipt of
`bridge_send` (K1: the delivery's number and its state) and `bridge_delivery(N)` (K1b) are checked for what they say; their time
is shown, not judged. Measured on 2 December 2026: red on `fe76cdc` (K2: 9 of 10 probes slow; K3: no request in 120 s; K4: 71.8 s;
K5: 84.8 s), green on `20e5203` and on `5bad6ee` and on this build. Two control mutants in `.github/mutanter-gateway.json`: SLOW1
(the reader switched off, so every read is the old synchronous one) and SLOW2 (the awaited read of a tool call synchronous again,
as `bridge_send` has it twice) - both are red on K2, K3, K4 and K5 and green again once the file is restored (2 of 2 caught on 2
December 2026; the other mutants in the file were not run for this change, no product code was touched). Not changed, not
promised: the time `bridge_send` takes to answer - with every read at 20 s it still comes after about 33 s on this code (45 s on
`fe76cdc`) because it waits for the list twice; K1 shows that time and does not hold it fast. Not measured: ChatGPT or Cursor
against the live gateway, and what held the gateway at the 13 failed calls - the log has no trace of the reads themselves.

**`terminal_run` without a project starts in an empty folder of its own, not in the home folder.** One command started that way (a `find` with no path) walked through the home folder for nine minutes and touched Music, Photos, the Desktop, Contacts and other apps' data; macOS stopped it at a permission window for each, on the Mac, while the conversation went on elsewhere. The folder is made with `mkdtemp` in the temp folder (mode 700, a new name, the same folder for as long as the gateway runs) and deliberately not inside Remote's own state folder, so a relative path cannot step around the guard on Remote's controls. A path the AI names (`~/Documents`, `cd ~`) is reached as before, and macOS still asks when something asks for a protected folder. The tool description says so, and so does the Remote page. Test: `remote-gateway.mjs` M1-M6; mutants MAPPE1 (back to the home folder) and MAPPE2 (the description stays silent).

**Remote: `bridge takeover` waits up to 60 seconds for the list of running chats on a loaded Mac, instead of failing closed after
15.** On 2 December at 00.52, two dry runs in a row said «cannot see which chats are running right now - not taken over
(fail closed)» at load 109; one `claude agents --json` had taken 19 s at load 72-106 the day before. Takeover decides on that list (a
chat that still runs is never taken over) and runs in its own short process, so it used the synchronous read with its 15-s limit. It
now starts one asynchronous read of its own (never a cached list), waits up to 60 s, says on stderr after 5 s that the read is slow,
and ends the read's process at the limit. A read that fails or never answers still fails closed with the same line and exit 3. The
hooks keep their 15-s read, so they never hold Claude Code for a minute. `test/remote-takeover-slow-list.mjs` T1-T6, C1, C2 (red on
20e5203: T1, T2, T5, T6), control mutants TAKEOVER1-TAKEOVER6 (6 of 6 caught); `remote-bridge`, `remote-b11-delta` and
`remote-doorbell-e2e` green at load 12-16.

**computer_click's description no longer promises that a menu it opened is always closed.** It said «it is closed again
with Escape and the answer says so». The helper tries Escape and answers one of three things: closed; closing did not work, so the
menu may still be open; or whether it is still open could not be checked (`helper/Sources/cmcp-helper/Skaerm.swift`). The
description now says that, in the README's own words. Found by an independent review of 0.4.2 (R16); the sentence had stood
since 0.4.1. Only the description changed, not what the tool does.

**Remote: an item the owner has already answered is not offered again while his instruction is on its way - `bridge_next` skips it too.**
An instruction to a chat closes the item it is tied to only when its delivery is confirmed, and an instruction that names no item (the
way ChatGPT mostly sends one) closes nothing - the chat's own next report replaces the item. So for a chat that was closed or had no
mod, the question the owner had just answered stayed in the queue and was put to him again, by `bridge_next` and as `next` at the end
of the answer (measured before this change: `test/remote-next-in-reply.mjs`, the first N15). Now `queueOrder` - the one order that
`bridge_next`, the `next` at the end of an answer and `bridge_status` read, and in the code also the board's queue and the
count of waiting items in the events - leaves out an open item, and the item being discussed, when an instruction to its chat was
made after it, is free or tied to it or to a newer item, and has no outcome yet: it waits, is handed over, or it has been confirmed
(by the mod, a hook or Codex) and the chat is working on it (with the mod, a free instruction is confirmed at the start of the chat's turn and closes nothing,
so without that the item the owner had just answered came back as `next` in the very answer of `bridge_send`). It is back in the
order by itself, with no new state, the moment the instruction has an outcome - completed, answered, blocked as «recovery» or,
before it started, as «unreachable», «stale» or «delivery» (the marks the failure events and the overview already read), failed
or withdrawn - and at the
latest 6 hours after the instruction was made (the queue's own STALE_MS), so an instruction nothing hands over again, or a chat that
died after it started, cannot hide an item for good. The skipped items are counted, so none disappears: `awaiting_delivery` in the
`next` view, in `bridge_status` and, in words, in `bridge_next`'s answer (also when nothing else waits: «The queue is empty. 1
answered item(s) are not offered again …»). `waiting` in `bridge_status` no longer counts them (nor does `history_open`). An approval request is never
skipped: only its own decision answers it. A free instruction that has nothing to do with the item hides it too until that
instruction has an outcome - the same risk the queue already accepts for its other rules. The overview, which works out a chat's
state by itself, is not changed. (`test/remote-next-in-reply.mjs` N15-N21: N20 with a mod-confirmed instruction, N21 the 6-hour
limit with a 5-hour control, both red before; mutants NEXT13-NEXT22 in `.github/mutanter-gateway.json`. All 22 NEXT mutants were run on this code
on 1 December 2026 and caught; NEXT18 (an instruction tied to an older item hides a newer one) is caught by N4, the first check
the rule reaches, where it had named N17, which the mutated run never gets to. Found by independent reviews (R19, R19b). Not measured: the live queue, the board, the events' count, and the time `queueOrder` takes on 230 open items.)

**Remote: the answers of bridge_send, bridge_decide and bridge_close end with the next item of the queue.** `bridge_next`
exists, but the connected AIs hardly ever call it: counted in the gateway's own log on 30 November 2026 (calls since 7 November),
4 calls of `bridge_next` against 2,009 of `bridge_send` (not re-counted here). So the next item now stands in an answer the AI gets
anyway. Each of the three answers ends with one more text block, fenced as data (`text` is a chat's own words): `next` - `item_id`,
`chat`, `type` (`question` or `report`), `text` (the item's own summary, at most 140 characters), `age_minutes` and
`being_discussed` - or `null`, and `remaining`: how many wait after it (as bridge_next's «N more wait after it»). It is the item
`bridge_next` would present at that moment: `Bridge#peek` runs `present()` itself inside a transaction that is rolled back - the
way `bridge tidy --dry-run` is built - so the order (questions first, oldest first, never the same chat twice in a row while
another waits), the 30-minute lapse and the PAUSED answer are `bridge_next`'s own, not a copy. While the queue is PAUSED the view
says so, in `bridge_next`'s own sentence, `next` is `null` and `remaining` is the whole count. An item the person has already
answered, whose instruction to its chat has no outcome yet, is not `next` (the paragraph above). It is only a view: nothing is taken, sent, closed or decided, no presentation id exists until `bridge_next` is called, and it carries no
session id, path, command or body; an approval request is named as one, without its action (only `bridge_next` shows that). The
tool descriptions and the server's instructions tell the AI to put `next` to the person and discuss it with them, unless they stop,
and that `next` is not an answer or an approval: only the person decides it. A view that cannot be read says so; it never reads as
an empty queue. `bridge_close` now returns a chat's words, so it left the list of tools that return nothing from the Mac: its
answer taints the connection, as `bridge_send`'s does. (`test/remote-next-in-reply.mjs`, through a started gateway on port 0:
27 checks for this paragraph (the file has more, for the paragraph above), 23 of them red without the change (on `db0c917`) and all
green with it, and 12 mutants for it in `.github/mutanter-gateway.json` (all 12 caught on the build of this paragraph; NEXT5 and NEXT6 were re-anchored for the
paragraph above and have not been run since). Not measured: ChatGPT or Grok Bot following `next`, and how often an AI goes on to the next item
because of it.)

**Remote: the diagnosis' alerts line says how the alerts split.** On 29 November 2026 «50 unacknowledged alert(s)», with
only the newest one's title («Risky terminal command: osascript») below it, was read as 50 osascript alerts; there were 2, among
10 HIGH, 19 MEDIUM and 21 INFO. The line now reads «10 HIGH · 19 MEDIUM · 21 INFO · newest: …»: the unacknowledged alerts by
severity. alerts.json keeps the newest 50, acknowledged ones included; when it holds 50, older alerts may have fallen off, so the
count of unacknowledged ones gets a «+» - «50+», or «47+» when 3 of the 50 are acknowledged. `cli.js diagnose` shows the whole
line; the panel's «Fejl og advarsler» shows at most 2 lines of the detail, so a long «newest: …» can be cut there;
`computer_mcp_status` carries the title (and the fix), not the detail. (`test/remote-robust.mjs`: 3 checks, red before the change.
Not measured: the panel's window itself.)

**Remote: ChatGPT's overview names the open chats the bridge does not know, apart from the queue.** Measured on one Mac:
on 28 November 2026 the panel listed 60 chats, 9 of them not registered in the bridge; on 29 November the «Agenter» board carried
97 to 100 cards (52 chats were registered when counted the night after). `bridge_overview` answered "all my chats" with the registered ones and no word
that more existed. It now carries `not_registered`, computed as the board computes its cards (the same list of conversations, the
same number read, observed states only - never green on a guess): `count` is the number of cards the board marks as not
registered; `chats` names the open ones - those in Claude Code's own list of sessions (an entry there counts as open even without
a pid), the panel's «Ikke i køen» - in the board's state; `without_process` counts the rest, the conversations of the last 24 hours
that are not in that list: a closed chat, a `codex exec` run, but also an open Codex chat (its process cannot be seen, and the
panel's «Ikke i køen» does not list it either), and every Claude chat while Claude Code's list cannot be read
(`process_list_known: false` at the top). On 30 November 34 of the 42 unregistered among the 60 newest conversations were
`codex exec` runs, so they are counted, not named. The postbud's own background sessions in Claude Code's list are
not chats: by the panel's own rule (the same function, so the two cannot drift apart) they are never named or said aloud, only
counted (`postbud_sessions`), so `count` stays the board's. The postbud runs only as a background session, so its name alone
hides nothing: a chat Claude Code lists as another kind - one the owner named «computer-mcp-postbud-rettelse» - is shown, in the panel
as in ChatGPT's answer (before, the panel hid it too). The sentence to read aloud ends with the open ones: "…; 9 open
ones are not registered in the bridge, 1 of them needing you." The queue itself - `chats`, `counts`, `queue`, `actions` and the
count line outside the data fence - is computed without them and is unchanged, so the voice and the panel still count the same
queue; with no open one to name, the sentence is word for word the one before. A list of conversations that cannot be read is said
(`known: false`, and in the sentence), never shown as 0; that answer has every field the readable one has, each null or
empty (`postbud_sessions: null` too). The same answer comes when Claude Code's process list is unknown - every chat outside the
bridge would be «unknown», and `open: 0` would read as «none» (found by independent reviews, R12 and R19; `test/remote-overview-a43.mjs`
A9c). `cli.js bridge overview --json` carries the same `not_registered`.
(`test/remote-overview-a43.mjs`: 27 checks, 21 of them red before the change, and 6 with the postbud running, 5 of them red
before the postbud rule, and 2 for the `known: false` answer (its fields, A9b; an unknown process list, A9c), both red before, and 4 for a chat with a postbud-like name, 3 of them red before; `test/remote-panel-koe.mjs`, whose two pinned checks
were rewritten for this, 68 of 68 green on 30 November. Not measured: the answer through a started gateway and ChatGPT itself. Not
changed: the board still shows `codex exec` runs and the postbud's own background sessions as cards.)

**Remote: the gateway answers while Claude Code's list of sessions is slow.** Measured on one Mac on 30 November 2026 (load
about 62, swap 8.4 of 9.2 GB): one `claude agents --json` took 24.6 s, and the gateway read it synchronously from its timers with a
15-s timeout, so it listened on its port but answered nothing - `/healthz` silent, the public address 502, the panel «starting».
The gateway now reads the list with one asynchronous process at a time (60-s timeout), and no reader holds the gateway: a tool
call waits for a list as fresh as before (read after the call began, or within 5 s), the timers take a list read within the last
30 s, and a stop, a launch or a reopen is judged on a list read after it - else «not known», and nothing acts on a list that is
not known. Two places that read «not known» as «nothing listed» now start nothing: the
gateway's postbud on demand and `cli.js bridge postbud start`. Short-lived commands and the hooks keep the synchronous read.
`test/remote-agents-async.mjs`: `/healthz` and `/mcp` answer within 1.5 s while every read sleeps 20 s (red before this change),
and a list that is not known starts no postbud, adopts no session and stops nothing (with a positive control). Not changed and not
measured under load: the gateway's other synchronous calls (`lsof`, `ps`, `open`).

**Remote: one list of the questions that wait for the owner, with hints, and a one-off tidy of old piles.** Measured on
one Mac on 27 November 2026: 47 open questions sat among 227 open reports, some 19 days old, from chats that never reported again -
a chat's older items close only at its next turn. `bridge_questions` (read only: it writes nothing) lists every open item whose own
message asks the owner and every item with a pending or approved approval request: one entry per row of its «Dit valg» or «Your
choice» tables, else one, with the chat's own recommendation, its `answer_word` (only when the chat quoted exactly one), its age,
"urgent" over 20 minutes, and `flags` - hints found in the text after Unicode, invisible-character and HTML-entity normalisation:
payment, mitid, mail_out, login, press, deletion, refused, approval, the same outside a status table (`_outside`), `clipped` (the
middle of a long message was not stored) and `unclear` (no answer word). Flags are hints, never permission: an entry without a flag
is not one a helper may answer by that fact. The questions a chat's newer turns carry come as ONE entry per chat, with every one of
their `item_ids` and `carried_on` (the chat's newest open item without a pending or approved approval request, when it is newer
than all of them and the chat is registered; else null), found by the queue's own rule - so a question stays listed when the item
that carried it is closed. The list shows how things stand; it never says how or whether to answer. Besides the hints, each entry
has its chat's `session_id`, `registered` (the chat is registered for the bridge), `successor_session_id` (the session that took the
chat over, or null) and `approval`: the newest approval request's state as stored - for carried questions the newest among them -
with a pending one past its expiry read as expired and an approved one as lapsed, or null when there is none; nothing is expired
or written to read it. An instruction to a chat closes every row of its item and every question it carries; if any of them is not
yours to answer, leave the whole chat to the owner. A chat is read with `bridge_read(session_id)`, which writes nothing; it also
finds a Claude chat older than the 100 newest by its own file name, never through a symlinked file. Oldest first, so urgent first;
`limit` (default 100, at most 500) and `cursor` (the last entry's place in the order) page the list, every page carries the whole
list's `fingerprint` and the cursor carries it too, so a page asked after the list changed says so in its header. The hint patterns
read a long message in linear time (20,000 dashes took 7.3 s before; every shape found is under 300 ms on 20,000 characters, Q11):
a listed word's further letters are at most four parts joined by `-` or `'`, the rest of a token after «prod» at most 80
characters, and an amount starts only at the first digit of its run. Known limits: the queue counts only an instruction to the
question's own session as its answer, so a taken-over chat's questions stay listed after its successor got one; and a chat taken
over twice shows no successor for its first session (the link went with the middle session's registration).
`cli.js bridge tidy [--dry-run]` closes every chat's older open items onto its newest by the queue's own rule (an item whose
approval request is pending or approved stays, every unanswered question is carried, nothing is deleted) and names each question it
closes without carrying it - one that an instruction reached the chat after; `--dry-run` is the same run rolled back.
`test/remote-questions.mjs` Q0-Q15; since 0.5.4 also through the gateway's HTTP ingress on a read-only
connection, the whole list page by page (`test/remote-questions-http.mjs`).

**Remote: an instruction that waits behind another one says so, and one that landed another way can be withdrawn.**
The bridge hands a chat only its oldest waiting instruction. When that one waits for an earlier instruction that is
blocked (the chat needs the owner's answer), every younger instruction to the same chat waits too - and until now their
reason said "the postbud wakes it within about 10 seconds". Measured on one Mac, 23-26 November 2026: four instructions
waited 2.5 days behind one whose dependency was blocked. Now the waiting list and the sweep say "it waits behind
delivery #N, and #N waits for delivery #M, which is blocked", and the instruction at the front says what it waits for.
`cli.js bridge withdraw <id> [<id> ...] --why "<reason>"` withdraws instructions that were never handed over: the same
state a replacing instruction gives (read as "withdrawn"), with the reason kept. One that went in is history and is not
changed, and neither is one that was handed over and came back to the queue after an API error or a limit (it may be in
the chat's conversation; send a replacing instruction instead). One that another waiting instruction depends on is
withdrawn only together with it, because alone it would hold that one for good. Behind an instruction that is merely in
progress, an old "postbud" reason is cleared instead of kept. `test/remote-bridge-withdraw.mjs` W1-W12.

**Remote: only ChatGPT and Claude speak to the chats in the owner's name.** Measured on one Mac on 26 November 2026:
Grok Bot, connected through Cursor's callback, sent instructions that opened as the owner's own answer to a chat's open
choices and settled a chat's choices. The nine tools that speak to the chats in the owner's voice (`bridge_send`,
`bridge_decide`, `task_send`, `bridge_start`, `bridge_open_visible`, `bridge_close`, `bridge_pause`, `bridge_resume`,
`bridge_register`) now work only for ChatGPT and Claude, with one exception the owner chose: Cursor's agents, such as Grok
Bot, may send answers (`bridge_send`, and `bridge_decide` on an ordinary item), each named in the chat as from Cursor / Grok
Bot, not approved in ChatGPT; they do not decide an approval request. A client counts as ChatGPT or Claude only when every callback it
registered is that vendor's exact one. A client chooses its own callbacks, so any Cursor callback makes it Cursor, and a
loopback callback (Claude Code, or a program such as Grok Bot on this Mac) or any other address gets no voice. A yes through
Claude Code is refused too. This is a default, not proof: a client that sets out to pose as ChatGPT can register ChatGPT's
callback and, once approved on the Mac, read as ChatGPT. Every instruction records its sender on every path (send, decide,
task, start), and one written before senders were recorded is handed over as from another platform. A headless run
another platform asks for names it. A withdrawal is all or none. Not covered by this: Terminal access and the tools that
click and type can still reach a chat as a program on this Mac. `test/remote-afsender.mjs` A7-A9, `test/remote-klient-slags.mjs` K1c and K7,
`test/remote-bridge-withdraw.mjs` W13.

**Remote: an instruction says which platform sent it.** Every instruction a chat received read "Instruction from <owner>,
approved in ChatGPT", also one that another connected platform sent. Measured on one Mac on 26 November 2026: an agent
connected through Cursor's callback sent four. The bridge now stores the sender's platform with the instruction (the one
its login's callback shows, not the name it gives itself), and the header and the postbud's wake line say "Instruction
from Cursor / Grok Bot, not approved in ChatGPT - sent through <owner>'s connection". ChatGPT's own instructions keep
their header. The word fence now also catches a forged approval header that names another platform.
`test/remote-afsender.mjs`, `test/remote-bridge.mjs`.

**Remote: Grok Bot is shown as «Cursor / Grok Bot», and its login is measured.** Measured on one Mac on 26 November
2026: Grok Bot (xAI's agent app) registered with Cursor's callback and `http://localhost:8787/callback`, was approved on
the Mac and used the tools. With a loopback callback beside Cursor's, the gateway named it Claude Code. It is now its own
kind, «Cursor / Grok Bot», and keeps the project chats' rules that a loopback callback gives. `test/remote-klient-slags.mjs`
K1b, `test/remote-oauth-redirect.mjs` R2c.

**Remote: `cli.js bridge register` no longer sets a 20-minute wait by accident.** Every register from the command line
gave a chat 20 minutes of waiting after each turn - also a register that only meant to fix its name - while
`bridge_register` (the tool) defaults to 0. Now a new chat gets 0, a registered chat keeps its own wait, and
`--wait 0-55` sets it. The same holds for a chat started with `CMCP_BRIDGE=1`, which registered itself with 20 minutes
at every session start. `test/remote-cli-register.mjs`, `test/remote-bridge.mjs`.

**Tests that no longer depend on this Mac.** `test/remote-permissions.mjs` read the Mac's real system log, so a fresh
"older build" line from macOS turned two checks red whatever the code did. The test now gives its own log lines (the
gateway still reads the real log). In `test/remote-panel-koe.mjs` one comparison used the wrong owner word (`the owner`
instead of `owner`), so that part of the check could not fail. It is corrected, but it follows from the first part of
the same check (a chat stands in one group only), so no test change can make it fail on its own.

**One stderr line, once, asking for a star.** The first run prints a single line to stderr and writes a marker at `~/Library/Application Support/agent360/computer-mcp/.star-hint` (Linux: `~/.config/agent360/computer-mcp/.star-hint`, or `$XDG_CONFIG_HOME` when that is set to an absolute path). It does not touch stdout, does not call the network, and does not send anything. `COMPUTER_MCP_NO_HINTS=1` turns it off, and so does `CI`. `test/stjerne.mjs` checks that stdout stays empty and that the line shows up only on the first run.

**A click behind still has to close the menu it opened, on a loaded Mac.** Run
46405677313 (after the previous attempt) showed the click does land: the point
`{-19930.5, 20593.5}` is the center of the probe's pop-up, and choosing an item
there in the same run closed the menu by the accessibility action (7b) with no
emergency stop. Escape in the click path did not (5a `menu_closed: false`; the
probe's 3 s stop closed it, `noed 1`). That cancel now runs first, with 0.35 s
instead of 0.05 s, on the focused element and on a pop-up's own menu. The suite
failure in 5g was the test reading the counter in the middle of the emergency
callback (`noed` is published before `menuDidClose` adds `lukket`). The test
now waits until those two agree. Not measured live here.

**The helper may take 800 ms to exit after a stop on GitHub's Mac.** The
pull-back itself is eight steps of 8 ms. F2 (button released, `screen-taken-back`)
passed in 46405677313 while F2b measured 575 ms until the process was gone. The
same check was over 500 ms in 4 of 13 runs before 1 November (517–546 ms), with
the button released every time. 800 ms is still under the 2 s force-quit, so a
helper that ignores the stop stays red.

**A background action retries a frontmost-app lookup that did not answer.**
With 10 agents at once, Finder's menu step got one unreadable lookup and
stopped (`could not be seen which app the person is in just before acting`).
The same step passed with 5 agents and with 15. An unreadable lookup is tried
twice more. A lookup that says the person is in that app still stops the action.

**The npm package changes beyond 0.4.2** in the server's own files (`mcp-server/index.js` and `mcp-server/audit.js` among
them) and in the helper (0.4.2 is below). Some of it is in the entries above. Also:
- `computer_type`, `computer_paste` and `computer_key` (when the key writes text) answer `focus-unknown` and write nothing
  when the app names only itself (`AXApplication`) as the thing with focus. Before, that counted as an ordinary field, also
  when the focus was in a password field (seen on a locked screen, 23 December). `test/fokus-program.mjs` checks the rule and
  that these three tools use it; no real app on an unlocked screen has been measured.
- `computer_menu` judges the field with focus before it chooses an item that pastes, and answers `focus-unknown` or
  `secure-field` like `computer_paste`. The item is known by its shortcut (Cmd+V, also with Shift, Option or Control) or by
  its action (`paste:`), not by its title, so the language does not matter. Before, «Edit > Paste» was chosen without that
  check. An item that pastes and has neither mark is still chosen without it. `test/menu-indsaet.mjs` checks the rule and that
  the focus is judged before the item is chosen; no real app has been measured.
- `computer_inspect` with JSON output now passes on the helper's `tree_building` and `note`, so an agent can tell a
  Chrome page that is still being built from an empty one. `test/inspect-json.mjs` (8 checks); with `--mutant` it
  removes the fix in an isolated copy, and four checks fail.
- The Computer MCP Remote panel (below) is on the same never-touch list as the menu bar icon. A `computer_press` on
  `Computer MCP Remote` or `dk.agent360.computer-mcp.remote` gets the icon-protection refusal, also when ChatGPT
  sends it through Remote, and the audit line names the panel with its own bundle ID. `test/remote-gateway.mjs`, the two
  "hardening" checks, and `test/status-ikon.mjs` for the audit line.
- `computer_launch` with `background: true` no longer hides the app it starts. A hidden app refused `computer_type` and a
  screenshot of itself, and a lookup in it took 10.7 s against 0.4 s (Calculator, 10 December 2026). The answer's `hidden`
  is measured after the start: true only when the app is hidden anyway, and then a note says what that means.
  `test/launch-uskjult.mjs` checks the source and the texts; it starts no app.

**The local usage counter** (`usage-local.json`, numbers and dates only) no longer counts a call whose answer is an
error; the audit log records such a call as before. Several processes write the counter, so a write takes a lock file
first, without sleeping while the server runs; a lock left by a dead process, one that cannot be read and one over
2 seconds old are broken. A count that has waited 30 seconds, or 1 second at exit, is written without the lock and can
then overwrite another. SIGKILL loses the counts still waiting. `test/audit-taeller.mjs`.

**Computer MCP Remote is in this repository, not in the npm package.** It is an opt-in add-on in `mcp-server/remote/`
and `remote-panel/`, described in `REMOTE.md`. ChatGPT reaches a gateway on the Mac (127.0.0.1, behind a
Cloudflare tunnel, OAuth 2.1). From there it can read your projects, hand work to Claude Code or Codex and use Computer
MCP. Terminal commands run only after you switch the terminal on in the panel. It
is off by default, also for a connection that has the execute permission (`test/remote-gateway.mjs`, test 5). Setup,
and the live tests only a person can do, are in `REMOTE.md`.
The whiteboard is not included in this version; it is installed separately when it is available. Without it the panel
says «The whiteboard is not installed», and the whiteboard tools answer the same (`test/remote-whiteboard-not-installed.mjs`).
- Cursor's agents (cursor.com/agents) may register: their callback `https://www.cursor.com/agents/mcp/oauth/callback` is
  allowed exactly, like ChatGPT's and Claude's (no other path, no query), and the board names a registration with that callback «Cursor (…)». The callback
  is the one Cursor sent; the login after it is not measured. `test/remote-oauth-redirect.mjs` R2c, `test/remote-klient-slags.mjs` K1.
- Terminal access can stay on longer: the panel offers 1, 2, 4, 8 and 24 hours, 7 and 30 days, and «Until I switch it off»,
  each with Touch ID. The gateway keeps the period (until now it cut it to 12 hours); `config.json` `terminalMaxHours` is a
  ceiling you may set (1-720 hours). The board, the panel and the diagnosis show the date when it ends on a later day.
  `test/remote-terminaltid.mjs`.
- Terminal access is set **for each connected client**, in its row under Connected clients. One client having it gives no
  other client anything: every tool call asks for its own caller's access, and a client's switch-off or run-out cancels only
  its own jobs. Revoke ends that client's access; Remote off, STOP and quitting end it for every client; nothing is switched
  on while Remote is off. Touch ID's question names the client. An instruction a client already put in the queue does not record
  who put it there: switching every client's Terminal access off stops the postbud from waking or reopening a chat for it, but
  a chat that is already open takes it at its next turn while Remote is on. Remote off or STOP holds it. `test/remote-terminaltid.mjs` T7 and T8, `test/remote-gateway-gates.mjs`
  G9 (a client without its own access is refused while another client has it), `test/remote-panel-quit.mjs` T (two clients
  through the real panel and gateway).
- **Keep connected until I remove it**, per client, with Touch ID: such a connection ends after 30 days (`grantDays`) without
  use instead of 30 days after its approval. Switching it off brings back the normal end at once. A keep request in
  `control.json` that the panel did not sign is ignored, and the panel never signs one on. `test/remote-forbindelse-pr-platform.mjs`,
  `test/remote-stop-e2e.mjs` (the real panel, gateway and OAuth grant).

**The bridge: instructions from ChatGPT to your Claude Code chats.**
- An instruction counts as completed only when the chat ends its turn with a 🟢 status line. A turn that ends without
  one marks the instruction "answered" and keeps the reply text. Instructions that wait for it stay closed, and its
  whiteboard card stays open until it is completed. `test/remote-koe-http.mjs` (116 checks over real HTTP and OAuth against `cli.js serve`),
  `test/remote-koe-k3-mutanter.py` and `test/remote-bridge-k3-mutanter.py` (every changed lifecycle check red, then
  green).
- `bridge_decisions` reads the manager's exported decisions (off by default). It gives an exact chat only when
  exactly one live registered chat has that label. A mixed, negated or ambiguous target gets no chat, so approved
  words are not routed by a guess. `test/remote-decisions-http.mjs`, `test/remote-decisions-mutanter.py`.
- The receipt is honest when Terminal access is off. It says so, instead of saying the work continues in the
  background. An instruction blocked by another one keeps the reason it waits. `test/remote-koe-http.mjs`
  (TerminalOff), with two mutants in `test/remote-koe-k3-mutanter.py`.
- The header a chat sees names the Mac's owner from `config.json` `ownerName` (letters, spaces and . ' ’ -, at most 40
  characters); without it the header says "the Mac's owner". A free instruction or whiteboard task that carries the
  bridge's approval header is refused whatever the name or case, while an ordinary sentence about approval is not.
  `test/remote-bridge.mjs` (owner name), `test/remote-tasks.mjs` (N12, N14).
- A delivery's error text reaches the chat fenced as untrusted data, with the hook's own instructions outside the
  fence, and only for that chat's own pending delivery. `test/remote-koe-http.mjs` (HookReason, on both deliveries).
- The postbud starts under load. When the gateway was too busy to answer its health check within a second, the
  starter took "could not be checked" as "the gateway is closing" and exited without starting anything. It now
  decides from its files and process ids. `test/remote-postbud-zombie.mjs` (T1c, deterministic with a constructed
  delay; the mutant is red).
- The postbud's folder is `config.json` `postbud.dir` (or `CMCP_POSTBUD_DIR`), an absolute path or one that begins with
  `~/`; without either it is a folder in Remote's own state folder. Whether Claude Code asks once to trust a new folder
  before a background session runs there is not measured. A start replaces `<folder>/mod` only when that is the
  postbud's own copy or is not there: a folder of yours with that name stops the start and is not touched.
  `test/remote-bridge.mjs` (#17).
- The gateway's log says why a postbud did not start: the reason on one line (its first 300 characters), also when Claude Code's own error
  has more than one, and when the start itself fails (a folder that cannot be written). The old copy of the mod is
  moved aside in one step, so a start that dies half-way leaves no copy the next start would refuse.
  `test/remote-postbud-zombie.mjs` (T1a, T2b).
- The agents' cards on the whiteboard name the Mac's owner by the word «owner», never by a name. A whiteboard from
  before that word refuses the snapshot while a chat waits for the owner; the gateway says so once in plain words and
  tries the same snapshot again every 10 minutes. `test/remote-agents.mjs` (D13, D14), `test/remote-agents-gateway.mjs`.
- The gateway's log says "no start needed (a postbud checks the queue)" only when the postbud reported that it is
  already running. `test/remote-postbud-ondemand.mjs`.
- The bridge database waits for a lock instead of failing at once with "database is locked". The wait is set before
  the journal mode, so it also covers that step. `test/remote-bridge-db-lock.mjs`: on a fresh database the old order
  fails with "database is locked", and the new one waits about two seconds and opens.
- An instruction reaches a chat as quoted lines. The bridge's header and one rule line are the only unquoted lines, and
  every line of the instruction begins with «> » - in the hook's text, the chat module's prompt, a Codex resume, the
  first prompt of a new chat, a headless run and a whiteboard task. A line inside an instruction therefore cannot pass
  as a bridge header or as an approval, whatever it looks like. Control characters and characters a reader cannot see
  (the Unicode TAG block, zero-width space, byte-order mark, bidi controls) arrive as U+FFFD. A hand-over is known by
  the bridge's label on an unquoted line only. `test/remote-bridge.mjs` (the #20 checks), `test/remote-tasks.mjs` (#20).

**A plugin you approved can ask again after Emergency STOP.** The STOP still deletes every client's login. What an
approved client said about itself when it registered (its name, its callback addresses and the id it was given - no secret, no
contact address, no token, no permission) is kept for 90 days from your last approval, for at most 30 clients, in a
sealed file of its own. The same client can then ask again with the id it has: its registration comes back as a public
client with nothing granted, and it gets nothing until you approve it on the Mac again. A client you revoke on the Mac
is forgotten, also when you revoked it while the gateway was not running, and it is refused when it asks again. Without
this, ChatGPT's «Reconnect» answered `invalid_client` after a STOP and the plugin could not be used again (measured
24 November). `test/remote-oauth-redirect.mjs` (R9, C1-C7).

**The panel's build takes its helper from the same code, and its signature from the installed panel.**
`remote-panel/build.sh` builds the Computer MCP helper from `helper/` on every run and puts it inside the app. Before,
it took a helper that was already built as it stood, so an update that changed `helper/` left the older helper inside
the new panel. A helper that does not build stops the panel's build. Without `CMCP_SIGN_IDENTITY` the panel is signed
with the identity that signed the panel in `/Applications`, so an update needs no name, and macOS keeps the panel's
permissions while the panel is signed with the same certificate. If no valid identity of that name is in the keychain
(also when another identity's name only contains it), or no panel there is signed with a certificate, the build stops
and says how to name one. A new certificate made under the old name is used, and macOS then asks for the permissions
again. `test/remote-panel-build-helper.mjs`
(the real script with stand-ins for the compilers, `codesign` and `security`; a mutant of each rule fails it).

**Updating with the repository's scripts** (`deploy-local.sh`, `update.sh`, `staging.sh`; the developers' own way, see
`REMOTE.md`).
- Packages are installed only when the dependencies changed. Every release changes the package's own version line in
  the lock file, and `npm ci` empties `node_modules` before it fetches; a download that failed then left the folder
  without packages. `test/remote-deploy-local-programmer.mjs` (D16).
- When `helper/` differs between the two commits, the helper built in `helper/.build` is moved aside before the switch,
  so the build of an older commit builds its own (D15). A helper that `scripts/build-release.sh` left in
  `mcp-server/vendor/` is not moved, and a `build.sh` from before this release takes that one first.
- What an earlier build left in `whiteboard/` is ignored by the repository's own rules. Before, only a private global
  ignore file hid it, and an update stopped right after the switch (D15).
- Staging runs the language tests and the name guard too, and counts a skip wherever a test says it, also on a long
  last line. The caller's switches are left out of the tests' environment and the live-like run's: every `CMCP_*` name,
  the tests' own switches, and the names git, bash, node and the loader take code or a repository from (`GIT_*`,
  `BASH_ENV`, `NODE_*`, `DYLD_*`); a test that reads a new name turns S9 red. The tests staging could not measure are written into the receipt, and the deploy names them. `test/remote-staging.mjs` (S9), `test/remote-staging-tavle.mjs` (S4),
  `test/remote-deploy-local-programmer.mjs` (G18).

**The panel shows what was deleted, and sends who approved it.** The deletion log reads `/api/purge/log` with the
purge key, and the panel's connection refuses every redirect. A permanent deletion carries who approved it - the
owner's name from `ownerName`, the channel (the panel's Touch ID prompt; macOS also accepts the Mac's password there,
and the line says «Touch ID» either way) and the request - and the panel cannot send one without it; the log shows
that line when the whiteboard stores it. `test/remote-panel-purge.mjs`,
`test/remote-panel-purge-log-mutanter.py` and the Swift harnesses `test/remote-panel-purge-harness.swift` (15 redirect
callbacks, no network) and `test/remote-panel-purge-chain-harness.swift`.

**Measured, and not measured.** Measured on 26 November, on the release as one commit, in a clone without the history it
was made in (as a stranger gets it): the whole Remote suite passed, 74 of 74 tests, and the live-like run passed against
the installed whiteboard release. The npm package and the Claude Desktop bundle were built from a clean clone of the release
on top of `main` and started (`test/pakke-filer.mjs`, `test/pakken-starter.mjs`, `test/mcpb-start.mjs`); the helper inside
is universal and says 0.5.0; `claims-offline`, `readme-log`, the page check and `ingen-personnavne` passed on that tree. The
server's own suite (`test/run-all.sh`) passed with the built helper on 25 November: 83 test files and 1,631 checks; 58 checks
that need the screen, a real recording or a dialog were not run, and the code has changed since (see above). Several
independent reviews read the release and the fixes after them; every finding is fixed or written down with a reason. Each
rule for Terminal access and «keep connected» per client has a mutant that turns its check red, with one exception: the
panel's own merge of a file it re-reads is masked by the gateway's rule that the same signed end never switches anything on.
`test/remote-koe-http.mjs` and `test/remote-permissions.mjs` are timing- or machine-sensitive: the first failed now and then
under load on the release before these changes too; the second reads the Mac's real permission log. Not measured: the live
tests in `REMOTE.md` that only a person can do (ChatGPT, Claude, Claude Code and Cursor through the tunnel, and MCP Events
reaching a ChatGPT Work chat), the panel on a Mac other than the one it was built on (the app is not notarised), and macOS's
own dialog contract for the server's questions (`CMCP_DIALOGS=1`, run once before the release).

**Known limits.**
- Opening a closed chat in the IDE gives up after 15 seconds. Under heavy memory pressure the bridge test saw that
  refusal once (24 November). The rerun passed.
- The panel app is not notarised. How macOS treats it on another Mac is not measured.
- The header a chat sees for an instruction names ChatGPT, whichever client the instruction came through.

## 0.4.2

**A typo in `CMCP_MODE` no longer hands over the controls.** `read-only`,
`readonly ` (with a space) and `ask ` all ran as `allow` in 0.4.1 - every write
tool listed and carried out without a question - because the value was not
trimmed and anything unknown fell back to `allow`. Now case and surrounding
spaces do not matter, unset or empty is still `allow`, and any other value runs
`readonly`. The server says so in one stderr line that names the value and the
valid ones, in `computer_permissions` (`modeWarning`), in the reason a refused
write gives, and in its instructions to the model.
`test/tilstand-tastefejl.mjs` checks all of it through a stub helper, including
the refusal a write call gets.

**More buttons that lose work now ask.** "Discard All Changes", "Discard All 3
Files", "Forkast ændringer", "Kassér", "Empty Bin", "Move to Bin", "Papierkorb
entleeren", "Replace", "Erstat", "Revert" and "Wipe" went through in 0.4.1: for
a button the name is the only thing the gate can judge. A second word list,
matched on whole words without regard to case or accents, adds discard, revert,
wipe, replace, overwrite, empty, bin, purge, destroy and don't save, the Danish
forkast, kassér, erstat, overskriv, tøm and gem ikke, and German words for the
same and for delete, remove, reset, quit, close, sign out and uninstall. The
English words also count in their -ing and past forms ("Discarding…",
"Overwriting", "Wiped", "Discarded" and so on), and "Do Not Save" asks like
"Don't Save"; whole words still, so "Replacement" and "Reversed" do not ask.
"Replaced", "Overwritten" and "Destroyed" ask only as the whole name, so a status
such as "Replaced 3 occurrences" does not, and the -s forms are not on the list:
"Baby Wipes" and "Replaces part #123" are nouns and descriptions, not buttons. On
purpose, "Replace All" in a find bar and "Don't Save" in a save dialog ask too:
one question too many is cheaper than lost work. It is still a word list - a
destructive button with a name it does not know goes through - and the README
now says exactly that instead of "Anything that deletes or clears asks every
time". `test/farlige-ord.mjs` holds the names and the near misses that must stay
quiet (Reverse, Combine, Tømrer, Erstatning); `test/knap-ord.mjs` 17-22 presses
and clicks them through the server.

**macOS's own Danish and German buttons are on the list.** AppKit names "Discard
Changes" "Annuller ændringer" in Danish, the Revert button "Vend tilbage" and
"Letzte Version", and the Revert To menu "Tilbage til" - and those went through.
They are matched as whole phrases, so "Annuller" (Cancel) and "Tilbage" (Back)
alone still do not ask. "Vend tilbage", "Tilbage til" and "Letzte Version" ask
only when the phrase is the whole name of the button or a whole step of the menu
path, so a link such as "Tilbage til forsiden", "Gå tilbage til login" or "Letzte
Version herunterladen" does not. macOS's own Revert commands with a longer name
are on the list as whole names too: "Tilbage til gemt", "Tilbage til original",
"Vend tilbage til snapshot…", "Zurück zur letzten Version", "Zurück zum Original"
and the like, the Apple menu's "Log <name> ud…" (not a login such as "Log ind
for at tjekke ud"), and "Annuller ændring" (Discard Change), which a longer name
such as Notes' "Annuller ændring af rækkefølge på kolonne" (Cancel reorder
column) does not trigger. Punctuation around a name does not make it another
name ("Vend tilbage." still asks, and so does a back link with an arrow, "←
Vend tilbage"). Where Apple
translates Revert as "Tilbage", "Zurück", "Abbrechen" or "Standard" alone, a word
list cannot tell it from Back, Cancel and Default, and it does not ask.
`test/farlige-ord.mjs` 6 checks the list against the words of AppKit and of the
apps in /System/Applications, AppKit, HIToolbox and Finder on the Mac it runs on
(6g, 6n: every title whose English is a Revert command); `test/knap-ord.mjs` 24-27 presses and clicks such links and buttons
through the server.

**A name is compared the way a person reads it.** "Gem ikke", "Don't Save" and
"Nicht sichern" went through when written with a no-break space (macOS uses one
in some German buttons), two spaces, an invisible character such as a zero-width
space or a soft hyphen, or full-width letters - and so did "Delete" and "Slet"
from the older list. Names are now NFKC-normalised, invisible characters are
tried both removed and as a space, and runs of spaces count as one. Letters from
another alphabet that look Latin (a Cyrillic "с" in "Discard") are not folded.
The consent question for a menu item now says it may delete, clear, discard,
replace, close, quit or sign out something, instead of only "deletes or clears".

**`CMCP_BUDGET_SEK` can no longer switch off or weaken a redaction fallback.**
`nan` and `inf` were accepted, and a comparison with `nan` is never true, so a
window the scan had not reached in time was not blacked out whole, and a very
large number did the same. The server now accepts a plain number of seconds from
0 up (digits and one decimal point, nothing else), uses 30 for anything above 30
(the time a helper call may take), and the default 10 for anything else, with
one stderr line. The helper applies the same rule to the same characters itself,
so `1e2`, `0x10`, `+5` and `-0` get the default in both, and so does a value with
an invisible character in it, such as a zero-width space; only ordinary spaces,
tabs and line breaks around the number are ignored. Up to 30 s counts for
`computer_find` and `computer_inspect`. Redaction keeps its own 10 s, whatever
the value: a window it reaches later than 10 s into the scan is blacked out
whole, so a higher budget cannot bring back the precise but possibly incomplete
scan that was rolled back on 24 September 2026. A lower value still makes
redaction stricter: 0 blacks out every window whole. `test/budget-graense.mjs`.

**Programs added to the lists.** Ask once per session: Alacritty under its real
ID `org.alacritty` (0.4.1 only had `io.alacritty`, so Alacritty never asked),
IntelliJ IDEA and PyCharm Community, VSCodium and VSCodium Insiders. Ask every
time and black out: KeePassXC, Enpass (both the download from enpass.io and the
Mac App Store version, which has its own ID) and the Proton Pass app. Each ID is
taken from the maker's own source, listed in `test/app-lister.mjs`. GoLand, Rider,
CLion, PhpStorm, Android Studio, Strongbox, Keeper and NordPass are not on the
lists yet: their IDs could not be confirmed from such a source. None of the new
IDs has been measured on a running copy of the app.

## 0.4.1

**The first npm release since 0.1.0.** 0.2.1, 0.2.2 and 0.4.0 were never published to npm (0.2.0 only as a GitHub
release); everything in their sections below ships in 0.4.1. The notes in this section are what changed since the 0.4.0
section was written.

**The consent box no longer says password apps ask while the agent works in the
background.** In the background they are refused outright, but the box said
"Password apps still always ask". It now says "Password apps stay refused while
it works in the background." The text shown in the foreground was already true.
`test/ikon-godkend.mjs` D2 checks the wording, and fails with the old text.

**The MIT license ships with the package.** The npm package did not carry
`LICENSE`; it does now (`npm pack` lists it), and the MCPB bundle copies the same
file list.

**The lockfile was renewed on 1 November.** An `npx` install has no lockfile and
resolves the newest versions in range; on 1 November that was MCP SDK 1.32.2,
with no `npm audit` findings. 0.4.0's lockfile, which the tests and the MCPB
bundle install from, had SDK 1.32.1 and five audit findings (zod, body-parser,
@hono/node-server, fast-uri, qs). It was replaced that day by a fresh
resolution of this version's `package.json`; newer releases in range can
appear after it. The SDK also has to be at least 1.32.1.

**Several agents at once.** In `test/parallel.mjs`, 5, 10 and 15 agents work in
the background while another test types into TextEdit. An agent that opens a
Finder window brings Finder forward for a moment, and the front is handed
straight back - the longest one that was handed back lasted 2.8 seconds. In
eleven completed runs on GitHub's Mac, on macOS 15.7 and 15.8 alike, it happened twice at
32 of 33 levels; the recording on the front page shows the same thing. In one
of 65 such moments the front could not be handed back: Finder stayed in front
for the rest of that round (at least 40 seconds), and the reply said so
(`gave_back: false`). Under load an agent can also stop and wait when it cannot
tell which app the person is in - it then does nothing - and one run hung until
GitHub's time limit; the cause of the hang is not found. None of this is fixed
in this version. Every word the typing test sent into TextEdit was verified by
the helper (4,939 of 4,939 across the eleven runs); whether keys typed by hand
during such a moment land in Finder is not measured. The test used to blame
whichever agent happened to start during the moment - even one that only
reads - and now judges it on GitHub's Mac the way it already did on a person's
own Mac.

**Tests.** `test/stille-vej.mjs` gives `scroll --app` a point, as 0.4.0's helper
requires; on a foreign Mac that check had failed on 0.4.0. The mutation gate now
prints the last lines of a test that fails before anything is mutated.
`scripts/release.sh` looks for the CI run in the last 100 runs, not 20.

**Known limits found while measuring 0.4.1.** The mutation gate on GitHub's Mac
runs `test/baggrund-mus.mjs` after the many-agents test, and there a menu
opened by a click behind is not closed again (`menu_closed: false` in the
reply) - with Finder in front, and in two runs that put Script Editor in front
first, with Script Editor in front - though these menu checks pass in the
suite. The cause is not found. Its 38 mutants are therefore not proven on a
foreign Mac. In `test/sikker-frigivelse.mjs`, the check that the helper process
ends within 500 ms of a stop (F2b) failed in 4 of 13 completed runs by
1 November (517-546 ms), on 0.4.0 and 0.4.1 alike; the mouse button was
released in all of them (F2).

**Corrected.** The 0.2.1 notes below said "Password managers ask every single
time, in every mode." In background mode they are refused, not asked; in the
foreground they ask every time. The 0.4.0 notes say "A click behind never leaves
a menu over your work." In the mutation gate on GitHub's Mac a menu opened by a
click behind was left open, and the reply said so (`menu_closed: false`).

**The web goes through the Chrome you already use.** The instructions the server sends with it now say that a step
on the web uses the Chrome the person normally uses and is signed in to - not Safari, a new profile or another
browser - and that the agent asks the person when it cannot tell which profile a task belongs to. This server does
not do the work inside pages as well as Browser MCP does (this server reads Chrome pages through the accessibility
layer; Browser MCP acts in the page itself), so when Browser MCP's tools are in the session, the work inside the page is theirs, in the
profile where their extension is installed; when they are not and the task is mostly in web pages, the agent says
once that Browser MCP does that, with its install line, and never installs it itself. Test: `test/laering.mjs`
1c-1h.

**Chrome pages are visible, and their password fields are blacked out.** The switch
we set to make apps build their accessibility tree is Electron's; Chrome does not
have it (asked for it by name, macOS answers -1728). Chrome's own is the one a screen
reader sets, `AXEnhancedUserInterface`, and the helper now sets it in Google Chrome
(every channel, Chrome for Testing included) and in Edge, Brave, Arc, Vivaldi, Opera
and Chromium - not in other apps, where it animates window moves. Measured on Chrome
156: a test page went from 0 page elements to 6, its password field found as secure;
writing into a page's text field verified; writing into the password field refused
(`secure-field`); the redaction scan of a heavy everyday Chrome took 0.14 to 0.54 s.
Chrome builds the page in the background, 3 to 15 seconds after it is first switched
on. While a Chrome window's page is not readable - still building, or empty - a search
that finds nothing says `tree_building`, and screenshots black that window out whole -
and now say why: the helper's `redaction_note` reaches the agent instead of being
dropped by the server (`test/redaction-note.mjs`, both directions mutation-proven).
Costs and changes, written in the README: Chrome keeps full accessibility mode until
it quits; its windows may animate when moved (not measured); password managers that
run inside a browser are treated like the native ones (see below); `CMCP_INGEN_ELECTRON=1` leaves Chrome off too.
Only Google Chrome is measured. Tests against a real Chrome: `test/chrome-side-live.mjs`,
`test/chrome-dyb-side-live.mjs` (a password field deeper than the scan reaches blacks
the window out), `test/chrome-popup-live.mjs` and `test/chrome-mcp-live.mjs` (through
the MCP server; red on a helper without the switch) - all green twice on 5 Nov. Four
mutants turn them red: the gate blacks out nothing, an empty web area counts as built,
Chrome is never recognised, the depth-and-lookup rule removed. Two do not: turning off
the "switched on just now" flag (the search's own check gives the same signal), and the
rule for windows that are not ordinary browser windows (no such window with a page could
be made: Chrome does not load an unpacked extension from the command line). Evidence in
the 5 Nov run logs. `test/claims-offline.mjs` 8b-8f checks that the code and the shipped
binary carry the switch.
After a second review (two reviewers, 5 Nov) the gate fails closed in more places: a
Chrome window passes only when the search for its pages reached the end and no lookup
answered "don't know" (a timeout, an element Chrome rebuilt mid-scan, a failure); a
window with a web area needs content whatever its role; every Chrome window of at
least 200x120 goes through the gate whatever its role, so an extension popup of that
size is covered from the moment it opens and Chrome's own large bubbles are blacked
out while they are open (the note names a browser panel without a page as one possible
reason); and on the call that switches Chrome on,
small windows go through it too. A popup smaller than 200x120 is covered once its page
exists in the tree, not in the moment before. The
screenshot note names the reasons per app, `secure-rects` returns them
(`whole_window`), and `version` lists `chrome-page-redaction`, so an agent can tell
which helper it runs. The Chrome tests say `SPRUNGET OVER` - proved nothing - when the
screen is locked, instead of passing.

**Password managers inside a browser are kept out, like the native ones.** Once Chrome
pages were readable, so were 1Password's and Bitwarden's popups, web vaults and Chrome's
own password page. Now a web area whose address is the browser's password page, a known
web vault (1Password, Bitwarden, LastPass, Dashlane, Proton Pass, Keeper, NordPass,
RoboForm, Avira, Google Passwords) or one of eighteen known password-manager extensions
in Chrome and Edge - each id checked against Chrome Web Store or Edge Add-ons on 5 Nov -
is never returned by `computer_find`, `computer_inspect`, `computer_focused` or the
click gate's lookup (the answer says what was left out), its window is blacked out whole
in screenshots, typing (also the direct accessibility route) is refused, and a click is
refused - with or without an app named, and also when the page could not be ruled out, and
nobody is asked. Four review rounds measured why asking was not enough: a yes to a blind click
could not be tied to the page (a second lookup could see an ordinary button; process, frame and
reason survive a navigation), and browsers outside the send gate's list clicked after a yes. A
click without an app is judged by ONE lookup of the point, in every browser (`test/bundet-maal.mjs`
12d, 12f, 12i, 12i2, and 12e1-12e6 for every reason a page could not be ruled out; 12l checks that
an ordinary click in Chrome still goes through; switching the refusal off turns ten of them red),
and a point that became such a page while an ordinary click waited is not clicked (12k). A drag is judged
too: one with an end in such a page is refused (13c, 13c2, 13d), and its start point is judged exactly like a click there -
the send gate, the dangerous-button rule, the same single lookup and the recheck under the lock - since the mouse goes
down on it and the helper's stop path lets it up in the same place (13a, 13b, 13h, 13i; a guess at «the same element»
was measured to be bypassed and to block sliders and text selection, so it was dropped: 13f, 13g, and 13e for an
ordinary drag, still go through). The send verdict is taken for the app under the start point, also when the
consent is for the riskier app at the other end (a drag from a Send in Chrome to Terminal: 13j), and the recheck under
the lock requires that same app under the start point (13k; start and end swapping owners while it waited; 13s for a
click; 13t for a drag whose start becomes a Send under the lock). When the consent is for another app than the one the
message is sent from, the question names both (13u: a drag from a Send to 1Password). The
dangerous-button rule is taken again on every lookup made under the lock, for clicks and drags: OK when judged and
Delete at any recheck is not clicked (13l, 13m; 13n with an app; 13q in a browser with an app, where the point is looked
up twice; 13o and 13r, an unchanged OK, still go through). A button that turns dangerous AFTER the last lookup is not
caught - nothing can see that without clicking. A dangerous button the person approved must still be the same
button (name and role) at every lookup under the lock - a yes to «Delete» is not a click on «Erase all» (13w) - and the
question now names it: «Click on screen at 10, 10 - on «Delete» in Finder» (13w, 13x; 13v holds every lookup, not only
the last). Clicking the TEXT inside a button (B7) is judged as the button: the helper now gives a point's pressable ancestor
(`control`), so the text in a web chat's Send asks with the recipient and the message (13z1) and the text in «Delete» asks every
time and names it (13z2); an older helper without the field behaves as before. The ancestor can only make a verdict
stricter, never milder: a nameless icon inside a button called «Open» is still asked about, as it was before (13z3), and a
name the page puts on several lines is shown on one line in the question (13z4). A name is only a name when it has a
visible letter or digit: a space, a line break or an invisible mark (`aria-label=" "`, U+200E, a Hangul filler) no longer counts, so it cannot
switch off the «we don't know what this is» rule (13z5-13z9). Known cost: the text of a link whose name
looks dangerous («Slut med …», «Delete …») now asks like a click on the link itself, in a web chat or webmail the text
of a link with a send word, far from the text field, is refused like an untied Send, and a named element inside a
button that has no name (common in Electron and web apps) is now asked about too. In the send gate, a recipient or a message
made only of blank or invisible marks (U+200E, Hangul fillers, the braille blank, lone accents and the like) counts as
unreadable, so nothing is sent, while «👍» is still asked about; a browser window whose title is blank or invisible is
treated as a chat, so Return there asks. Known limits, for 0.4.2: `computer_press` does not ask about
a nameless or icon-only button the way a click does, and its question shows what the agent searched for, not the element's
own name. The npm package carries the helper that the live Chrome tests proved; the binary attached to the GitHub release and
the .mcpb bundle are built by CI from the tag. Opera GX, Comet and Dia (Chromium), Orion and
DuckDuckGo (WebKit) and Zen (Gecko) are browsers for both the helper's password-page gate and the send gate - their ids read
from Homebrew's cask data, not measured on an installed copy. A search that stopped early now also names the password manager
pages it skipped (as not-found already did), and a blur answer says how many windows it reached (`windows_scanned`). The
send gate now knows every browser the helper knows - Chrome Beta, Dev and for Testing, Edge's three channels, Brave
Beta and Nightly, Firefox Nightly - compared without case, so a web chat's Send there is judged like in Chrome
(`test/claims-offline.mjs` keeps the two lists in step). A web page whose address cannot be read - in any app, since the address rule applies
to web areas everywhere - or an element whose role cannot be read in a browser counts as
one that cannot be ruled out.
`version` lists `browser-password-pages`; `vault-url --url` answers the address rule on its
own, and `test/vault-adresse.mjs` checks every entry both ways (two mutants turn it red).
Rules with no behavioural test of their own (read in the code, not measured): the page
search must reach its end, the extra "don't know" error codes, the baseline taken before
the gate, a failed window lookup counting as unreadable, the segment rule for other Chrome
channels, the size rule regardless of role, the role and app checks in the focus walk, and
the two small-window rules - Chrome makes `window.open` popups at least 520x446 (measured),
so no test can reach a smaller one - the role checks that skip a browser branch in find and
inspect (and mark the answer incomplete, so a write never picks the one match left), and
the empty role in a password-page answer for older servers. The click gate's recheck just
before the click has a test of its own (`test/bundet-maal.mjs` 12a-12c and 12b2: an unchanged
point is clicked, a point that became a password page, could no longer be ruled out, or cannot
be looked up again is not;
two mutants turn it red). The check sits on the
web area, not the window, so a suggestion menu inside another page is covered too, and
it applies in any browser that exposes the address (extension pages: Chrome and Edge only). Not covered: self-hosted vaults,
unlisted extensions, Safari's and Firefox's extension pages, window and menu titles (as
for native apps), Chrome's own password bubbles and autofill rows (native panels, not
pages), screen recordings, and a vault navigated away from in the instant between
capture and scan. It is a guard against accidents, not a fence: non-text keys,
developer tools and the clipboard are not covered. Test: `test/chrome-vault-live.mjs` against a real vault address (`https://vault.bitwarden.com`, served locally over HTTPS and pointed at with `--host-resolver-rules`; Chrome does not open its own password page from the command line). Every whole-window and skipped-page reason tied to an app now carries the process it came from (`Google Chrome [pid 4321] (...)`, and `pid` on inspect's denied password-page node), because two Chrome processes share one name: the test requires each signal to come from its own Chrome process and matches the vault reason's exact wording (not the "role could not be read" reason); a check before and after, which an unreadable window elsewhere could fool, was dropped. `test/chrome-dyb-side-live.mjs` binds its depth reason the same way.

After the third review (R7-R9, 5 Nov): `computer_press`, `computer_set_value` and
`computer_wait_for` say when they skipped a password manager page and then found nothing or ran out of time (`skipped_password_pages`)
instead of only "nothing matched", so an agent does not keep searching (`test/chrome-vault-live.mjs`
4-5); a write into a focus inside such a page says what it is rather than "a secure field"; a
host written with a final dot (`vault.bitwarden.com.`) and doubled slashes in the path are the
same page (`test/vault-adresse.mjs`); an app without a bundle id counts as a possible browser in
find and inspect, as it already did for the focus; a page whose address cannot be read marks the
search incomplete, as an unreadable role does, so a write never picks the one match left; and a write that stops because part of a
browser's tree could not be read says that, not that the search ran out of time.

**The screen without a question, if you want it.** Set `CMCP_SCREEN_ASK=0` and an
agent that needs the screen borrows it with no question and no Touch ID - at once, or
eight seconds after another agent's loan ends, so the one before has had time to stop
(a server killed outright can still leave a helper running: known limit). While it
waits, the box offers only `Deny`. It is still the same loan: one agent at a time per
menu bar icon, each step waits while you use the keyboard or mouse, and `Take the
screen back now` takes it back - so do Esc and `⌃⌥⌘.` when the icon could register
them. Take it back, and that agent is refused for two minutes with the words to stop
and tell you in the chat, and its next loan asks you; no agent gets the screen without
a question for those two minutes - on a clock that does not jump, and kept if the menu
bar icon restarts (not across a restart of the Mac). A server that is closed mid-step
(its client ends, a signal, or the client is gone) now stops what it is doing before it goes: it
refuses new calls that type, click or start a recording, gives its writing helpers a moment, ends
one that hangs and lets go of a held drag - measured well inside the four seconds the MCP
SDK's own client allows (a helper that is only looking can outlive it); the menu bar icon also says why a loan ended, so a take-back
in the loan's last second is still a stop. A typo keeps the question. The audit log says whether
you were asked. (`test/skaerm-laan.mjs` 14-16, `test/ikon-menu.mjs` 3f-3h,
`test/ikon-boks.mjs` 5z)

## 0.4.0 (never published - included in 0.4.1)

**A stop lets go of the mouse button and starts nothing new.** A drag holds the
button down for up to a few seconds, and a click or a key is down for a moment.
If the screen loan ended or you pressed `Stop all agents now` in that moment, the
helper used to end on the spot - and the button could stay held down for the
whole Mac. Now the helper looks for the stop right before the first click, key or
text and between them: a step that had not started is not sent; a drag that had
started is moved back to where it began and released there (stopped in its first
brief hold, that is a click on the starting point); a click series stops between
two clicks; typing stops between two characters; and the answer says how far it
got. A helper that hangs is ended two seconds later, and if it was dragging and
the button is still held down, a fresh helper moves it back to where the drag
began and releases it there - if you happen to be dragging something yourself at
that very moment, what you hold is carried there and dropped too.
(`test/sikker-frigivelse.mjs`)

**Stop from the keyboard.** `⌃⌥⌘.` (Control-Option-Command-period) stops every
agent at once, the same as `Stop all agents now`, whatever app is in front - while
the menu bar icon runs, that is while an agent is connected (the icon quits ten
seconds after the last one, and "Hide this icon" quits it too). While Computer MCP runs it keeps `⌃⌥⌘.` for itself (and `Esc`, during
a screen loan), so another app's shortcut on the same keys stays quiet in that
time. The icon's menu shows the shortcut only when it works: if another app
holds it (macOS can use the same keys for Increase Contrast, if you turned that
on), the menu does not show it and the menu item and the box are the way to stop.
While an agent has the screen, `Esc` on its own does the same and hands the screen
back - and only then; the box says so, unless Esc could not be claimed. An agent
cannot press either for you: the helper has no key for the period, and no agent
can send `Esc` to the whole Mac - only to an app (`computer_key` with `app`).
(`test/stop-alle.mjs` S18-S19)

**Stop every agent with one click.** `Stop all agents now` is in the icon's menu
while an agent is connected or has the screen (unless you hid the icon), and in the box while one is working or has the
screen. Every Computer MCP agent on this Mac that uses the same state folder sees the
stop at its next check (twice a second, not a hard limit) and stops, also those working in apps behind your
window (a recording that is just starting is ended as soon as it has): a call that
is waiting is never carried out, a question still waiting in the box is
withdrawn and a yes you gave it no longer counts, every "yes for the rest of this
session" is withdrawn, a recording stops, an unredacted screenshot being taken is
not handed over, a screen loan is handed back, and a step already running is
stopped the same way as when you take the screen back. A dialog that is already
open stays until you close it, but its answer no longer counts. For two minutes
anything that writes - including starting a recording or an unredacted
screenshot - is refused with "Stopped", and the agent is told to ask you in the
chat before it goes on; after that it can act again. Reading still works. Each
stop is in the log. (`test/stop-alle.mjs`, `test/svar-senere.mjs` 15)

**The agent waits for you instead of giving up.** When an agent wanted to act in
the app you are working in, it was refused at once and had to try again itself;
with the screen lent, a step waited only 5 seconds for you to pause. Now the step
itself waits - for you to leave that app, or to pause on the keyboard and mouse -
for up to about 40 seconds, shown in the box. If you leave, it carries on in the
same call; just before it acts, it checks again that you have not gone back to
that app. If you are still there - or it cannot see which app you are in - it
answers "Waiting" (not a refusal) and does nothing. The agent's client can cancel
the wait. (`test/vent-paa-mennesket.mjs`)

**A call has one time budget.** Waiting for you, for another agent in the same
app and for an answer in the box used to have separate limits that could add up
to more than a minute - longer than clients such as Codex wait. Now a call has
about 50 seconds in all, and every wait takes from what is left - except a
request for the screen, which still waits up to five minutes for you.

**A call you cancel is never carried out later.** When a client cancelled a call
that was still waiting - for another agent working in the same app, for a pause in
your typing, or for your answer in the box - the server used to carry on and do
it anyway once the wait was over. Now the cancellation follows the call: the wait
stops, a question still in the box is withdrawn, and the last check before acting
refuses a cancelled call - also a request for the screen and a question to you.
A step the helper has already started finishes; for `computer_type` that is the
whole text. (`test/afbrydelse.mjs`)

**You see the agent's questions.** In the log since 30 September, 24 of 26
requests for the screen ran out unanswered, and none of the 10 other questions
in the menu bar got a yes - most likely because the orange icon was not noticed. Now a banner
says so by default, if macOS lets Computer MCP show notifications (you are asked
once; turn it off in the menu). The banner never has an Allow button - an agent
can click a banner - so clicking it only shows the question in the box (also if
the box is turned off, for two minutes), and a yes is still given only there,
with Touch ID where it takes one. A banner is removed when its question is
answered or expires. (`test/ikon-boks.mjs` 9a-9e)

**A question waits about ten minutes instead of one.** A call used to wait up to
60 seconds and then give up - and clients such as Codex cut a tool call off at 60
seconds anyway. Now the call answers after about 45 seconds with "has not
answered yet" (not a refusal), the question stays in the box for about ten
minutes, and the agent tells you in the chat. When it calls again with exactly
the same tool and arguments, your answer is collected. A yes is used once, for
exactly the action the box showed - not for another index, text or target. A
yes to one action can never be reused as a yes for the session; a yes the box
showed as "for the rest of this session" covers what it said. Requests for the screen still wait up
to five minutes as before. (`test/svar-senere.mjs`)

### Also in 0.4.0: work in apps behind yours (first planned as 0.3.0)

**A greyed-out button is no longer reported as pressed.** `computer_press` on a
disabled element answered «ok». Now it answers `disabled` and presses nothing.
Measured on Save in a save panel of an app behind: it stayed disabled, so saving
through a save panel behind your work goes through the person (or a screen loan);
Cancel in the same panel works. (`test/baggrund-mus.mjs` 8a-8c)

**A pop-up behind your work can be chosen in.** `computer_set_value` on a pop-up
button now chooses the item with that name, the way a person does: its menu opens
and the item is pressed. The menu is on your screen while that happens - in our
two-item test about 0.15 s, longer for a long menu - so it only starts when you
have not touched the keyboard or mouse for 2 seconds (otherwise `person-active`
with `idle_seconds`). If you start using them while the menu is open, before the
item is pressed, nothing is chosen; after, the answer says so
(`input_during_menu`). Two items with the same name answer `ambiguous`, a
greyed-out item `disabled`, a missing one `no-such-item`, a menu that did not
show `menu-not-seen`, a slow app `app-busy` - nothing is chosen in any of them.
The answer says how the menu closed (`menu_closed`, `closed_by`) and what the
pop-up shows now (`value_now`), never claims a menu closed that it did not see
open, and the log records that the screen was used. (`test/baggrund-mus.mjs` 7a-7e,
`test/bundet-maal.mjs` 9g)

**A web page behind your work can be filled in.** In a WebKit page (Safari's
engine) in an app behind, the agent could already read the page, press buttons
and follow links - but `computer_set_value` in a text field answered «ignored»:
the field only takes a value while it has focus. Now, when a field ignores the
value, the agent focuses that same field inside the app (nothing comes forward)
and writes again, then reads it back. Password fields on the page still never
get text. (`test/web-bagved.mjs`)

**A click reaches an app behind your window.** `computer_click` with an `app`
was sent to that app's own queue and answered «sent» - but measured, it did not
land: the app threw it away (Calculator's display stayed at 0). The click now
carries the window it is for, and it lands in an app behind the one you are in,
without moving your pointer or bringing anything forward (measured in AppKit apps;
Chromium not yet). And because it now lands, the gate judges what it lands on: the
element under the point IN that app, not whatever window happens to be on top. A
«Delete» in a covered window asks first; a point outside the app's windows is
refused; and the click is bound to the window that was judged - if another window
of the app moved there meanwhile, nothing is sent. (`test/baggrund-mus.mjs`,
`test/bundet-maal.mjs` 8a-8e, `test/e2e-forloeb.mjs`)
When macOS cannot say what is under a point (a window off screen), the gate
looks only in the window the click goes to, and if two elements cover the point
without one lying inside the other, or the search runs out of time, it does not
guess: nothing is judged, so nothing is clicked - and the answer says why and
points to `computer_press`, rather than sending the agent back to the same point.
(`test/baggrund-mus.mjs` 1d-1g, `test/bundet-maal.mjs` 8f)

**A screenshot of one app shows its windows where they are.** Measured on macOS
26.4.1: `computer_screenshot` with an `app` put the app's content in the image's
top-left corner (Calculator at (405, 516) on screen was at (0, 0) in the image).
A point read off that image and clicked landed somewhere else, and the blackout
over password fields - drawn where the field really is - sat next to the content
it was meant to cover. The capture now takes the whole display as its source, so
windows sit at their real place, also when they are behind another window.
And on a display that is not Retina (measured on a second, 1x display), the
image claimed 2 pixels per point while the content sat at 1, so the blackout
again missed the field: the image now follows each display's own scale.
(`test/billede-placering.mjs`, 6a-6c on a second display)

**A click behind never leaves a menu over your work.** Measured: now that a
click lands in an app behind, a right-click there - or a click on a pop-up
button - opened the menu on YOUR screen, and an open menu holds your mouse and
keyboard until it closes. The answer still said it had not taken the screen.
Such clicks are now refused in the background, before anything is sent (use
`computer_request_screen` first). And as a net under that: if a click behind
opens a menu anyway, it is closed at once with Escape in that app's own queue,
and the answer says a menu opened. The same holds for `computer_press` (a press
on a pop-up behind used to leave its menu open over your work until you closed
it - in every earlier version), and for keys and typing when the focus in that
app is on a pop-up. The net only acts when the screen is not lent: during a loan
a menu may open and stays open. It sends Escape only if the menu is still open,
and when it cannot tell, it says so rather than claiming the menu closed - also in
the answer the agent gets, which then does not claim that nothing came forward either. After a key it only looks when the key can open a menu
(space, return, up/down, ctrl), so ordinary keys are not slowed down.
(`test/bundet-maal.mjs` 9a-9j, `test/baggrund-mus.mjs` 5a-5i)

**A click behind that brings its app forward hands the front back.** Now that a
click lands behind, it can hit a link or a button that brings the app to the
front - and the answer said it had not taken the screen. A click now does what a
press does: the front is handed straight back, and the answer says so.
And when the click brings ANOTHER app forward that was already running - a link
that opens the browser - the front is left with it (it could be the person who
switched), but the answer says the screen was taken, unless the person clicked,
scrolled, used a modifier key or a trackpad gesture in the last 1.5 seconds (so a
switch through Spotlight or by voice can be put down to the click). (`test/giv-tilbage.mjs` 2d-2h on a machine that is not
the person's, `test/bundet-maal.mjs` 9k)

**A scroll reaches an app behind, at a point.** Measured: `computer_scroll` with
an `app` carried no point, so it was sent at the person's own pointer position -
and it did not land in an app behind ("Scrolled", with nothing scrolled). It now
takes `x` and `y` (or uses the middle of the app's front window) and carries the
window, the same way a click does, without moving the pointer. A point outside
the app's windows sends nothing; a point without `app`, or half a point, is
refused (without `app` the scroll goes where the pointer is, and that is where it
is judged). The answer says the scroll was sent, not that something scrolled.
(`test/baggrund-mus.mjs` 6a-6f, `test/bundet-maal.mjs` 10a-10e)

## 0.2.2

The first version on npm since 0.1.0. It also contains everything under 0.2.1
below: 0.2.1 was held back in its last live test on 9 October and was never
published on its own.

**It does not ask about what cannot happen.** `computer_press` first runs the
same search as a dry run. If nothing matches, more than one thing matches, or the
lookup does not answer in time, the press is refused and nobody is asked - a yes
to something that could not be pressed was a wasted consent. A click at a point
whose app cannot be identified is refused the same way. (`test/knap-ord.mjs`
11-16, `test/klik-ejer.mjs` 9a/9b)
**Read-only says read-only.** In `readonly` mode a write is refused for that
reason before the send port or the press lookup looks at the screen, so the log
gives the real reason. (`test/readonly-foerst.mjs`)
**Every menu bar question is measured in the log.** Each line where the menu bar
icon asked carries `presence`: seconds since the last keyboard or mouse input
when it was asked and when it ended (`answered` if the answer was yes), the server and icon
versions, whether the box is on, and how many agent sessions were running. Idle
time is input activity, not proof that someone saw the question.
(`test/tilstede.mjs`)
**A sound for each new question.** Each new question plays one sound - not again
if the same question is sent twice, and not when it expires. It can be switched
off in the icon's menu. (`test/ikon-lyd.mjs`)
**A box in the corner of the screen you are working on.** While an agent works,
a box in the top-right corner shows which agents are working, in which app and
what they are doing - on the screen with the window you are using, not the one
the pointer is on, and it follows you between screens. When a question waits, it
turns orange and shows the whole question - who, what, where it lands and how
long a yes counts - with the menu's own buttons: `Allow (Touch ID)` and `Deny`;
the buttons wait a second after a new question appears. Allowing still asks for Touch ID every time; for a
question longer than 280 characters, `Allow` is only in the menu. (`test/ikon-boks.mjs`)
**A screenshot of one app shows its windows where they are.** Measured on macOS
26.4.1: `computer_screenshot` with an `app` put the app's content in the image's
top-left corner (Calculator at (405, 516) on screen was at (0, 0) in the image),
so a point read off the image was clicked in the wrong place and the blackout over
password fields sat next to the content. On a display that is not Retina, the
image claimed 2 pixels per point while the content sat at 1, with the same result.
The capture now takes the whole display as its source at that display's own
scale. (`test/billede-placering.mjs`)
**A pop-up behind your work stays shut.** Measured: `computer_press` on a pop-up
button in an app behind opened its menu on your screen, and it stayed there -
holding your mouse and keyboard, so a Return chose an item in the app behind -
until you closed it. That has been so since `computer_press` existed. In the
background, a press on a pop-up, menu button or combo box is now refused before
anything is sent, and so are keys and typing when that app's focus is on one;
during a screen loan they work as before. (`test/menu-vagt.mjs`)
**A search that ran out of time no longer picks for you.** When an app answers so
slowly that `computer_find` stops before it has seen the whole app, the answer now
says `stopped_early` - before, it looked exactly like an empty app. And
`computer_set_value` and `computer_press` will not pick the one match they found
after such a search, because a second, identical field may be in the part they did
not reach: they refuse with `search-incomplete` unless you pass an `index`.
(`test/skriv-ankommer.mjs` 7-7d)
**macOS's own password signal stops typing and pasting.** A browser switches on
macOS's secure input for a password field, also when the accessibility layer only
sees the page around it. While it is on, `computer_type` types nothing - not
through the accessibility layer and not as key presses - and `computer_paste`,
which had no field check at all, now judges the field in front like `type` does:
an unknown focus or a password field is refused. The signal only ever adds a no.
(`test/skriv-ankommer.mjs` 5, 5k, 6a-6d)
**The box now actually appears.** The server starts the status app hidden, so it
cannot take your focus - and a hidden app shows no windows, so the box never came
up when the server had started it (measured 9 October: not on screen, on no
desktop). The app now makes itself visible without becoming active right before it
shows the box: the box comes up, and the app you are in stays in front.
(`test/ikon-boks.mjs` 5y; measured live: on screen, layer 25, focus unchanged)
**The whole loan question fits in the box.** A screen-loan question longer than
the 280 characters the box shows in full is refused before anyone is asked, so
`Allow` is always in the box when you are asked; `reason` has room for 248
characters. The stop button sits on its own row, so a do-it-yourself question
during a loan keeps all its buttons, and `Follow` works during a loan. `key` with
a letter, a digit or `cmd+v` writes text, so it is judged like `computer_type`,
and `computer_set_value` on the focused field also listens to macOS's password
signal. (`test/skaerm-laan.mjs` 9b-9c, `test/ikon-boks.mjs` 5r-5x,
`test/skriv-ankommer.mjs` 3t, 5t, 5r, 6e-6g, 7e)
**The screen loan is in the box, with its stop button.** While an agent has your
screen, the box says who and how many minutes are left, with `Take the screen back
now` first - also while the agent is quiet and also when the box is switched off.
The button works at once: no pause, no Touch ID, whichever question the box is
showing. Before, a quiet loan could only be seen in the menu bar. The box now sits
on the status bar's layer, so another app's floating panel cannot cover it, and
the agent is told to send you to the box. (`test/ikon-boks.mjs` 6e, 7a-7c, 4c,
5n-5p, 5r-5x, 8a-8c)
**WhatsApp by its name.** WhatsApp's name starts with an invisible character
(U+200E, on disk and in the running app), so `app: "WhatsApp"` found nothing:
starting it in the background was refused as an unknown app, and so was every
action in it. Names are now compared without invisible formatting characters,
on the server and in the helper alike - an exact name still wins, and if more
than one app fits, none is chosen and the action is refused. Once the gate has
judged a running app, everything after it is bound to that exact app: if it quits
in between, nothing happens. A name whose bundle id another running process
shares under a different name (macOS runs services such as AutoFill once per app,
under one id) is refused rather than guessed. An app without a bundle id is found by its process
for reading; acting in it is still treated as an unknown app.
(`test/usynlige-navne.mjs`, `test/bundet-maal.mjs`)
**A step during a screen loan waits for you.** If you are using the keyboard or
mouse, the step now waits up to five seconds for a pause instead of telling the
agent to call again; if you keep going, it is refused and nothing moves.
(`test/skaerm-laan.mjs` D1-D4)
**One file for Claude Desktop, and a plugin for Claude Code.** The GitHub release
carries `computer-mcp.mcpb` and its checksum; the release workflow builds it and
checks that it starts from the unpacked bundle with npm offline. The repo is a
Claude Code plugin marketplace: `/plugin marketplace add Agent360dk/computerMCP`,
then `/plugin install computer-mcp@agent360`. The plugin is pinned to the newest
version on npm and raised after each release. (`test/mcpb-start.mjs`,
`test/plugin-manifest.mjs`)
**The README shows the log as it is.** Lines from an isolated run, byte for
byte, with the chain checked. (`test/readme-log.mjs`)
**For contributors:** the five lookups a gate verdict depends on (what is in
front, what is under a point, what has focus, what a press would hit, and how
long since the last input) get fixed answers in the stand-in helper unless a
test asks for the real ones; every test the suite runs that starts a server gets
its own state folder (the manual Touch ID test deliberately does not); and the
release tooling says when it cannot tell and can be resumed after a failure.
(`test/attrap-faste-opslag.mjs`, `test/tilstand-isoleret.mjs`,
`test/release-fejlmatrix.mjs`, `test/efter-udgivelsen.mjs`)

## 0.2.1

Never published on its own - it ships inside 0.2.2. A `v0.2.0` tag exists on
GitHub from 20 September, but that version was never published to npm either;
everything below is new relative to 0.1.0.

**Typing reaches an app in the background.** `computer_type` with an `app` now
writes into the field that app has focus in and reads it back, instead of sending
keystrokes an app without a key window can drop (text sent to Finder's search
field arrived nowhere). A field that does not accept that still gets
keystrokes, and the answer says the text was not confirmed. A password field gets
nothing: `computer_type` now refuses it as `computer_set_value` always did, and
checks before every character, so a Tab in "user<Tab>password" - or a click, or a
field that moves on by itself - stops the typing at the password field.
**It says where it can be walked around.** The consent gate guards this
server's own calls; an agent with `osascript` or browser automation in its
client's allow list never reaches it. `computer_permissions` now names those
rules (Claude Code settings; other clients are not read) - only the ones that
allow anything: a wildcard or a script on stdin, not an exact command that runs
one fixed thing (on a real Mac: 22 of 127 matching rules) - and SECURITY.md says
plainly what the gate is and is not.
**A waiting question says so on screen.** Measured on a real Mac: four screen
loans expired unanswered while the icon correctly turned orange - the box on
screen only said how many agents were working, on another display. It now says
`Needs you: click the orange menu bar icon`, and moves to the screen you are
on when a question arrives (text only; the box never gets a button).
**The screen can be lent, and taken back.** Background mode kept seven tools
out of reach unless you restarted with `CMCP_BACKGROUND=0`, per server.
`computer_request_screen` now asks in the menu bar: you lend this one agent the
screen with Touch ID for at most 15 minutes, only one agent at a time. Those
tools then appear for it; each step waits while you are using the keyboard or
mouse (a step already running finishes), and `Take the screen back now` ends
the loan at once and stops a step that is still running. Setting `CMCP_BACKGROUND`
locks it out. Consent in the foreground now goes through the menu bar icon too
(Touch ID); the dialog is only the fallback when the icon is not running. A no in
the menu bar, a question already waiting, or an action too long to show in full
is a no - never a dialog instead.
**A message to a real person asks every time.** Until now, pressing Send in
WhatsApp went through in `allow` without anyone being asked. In messaging apps,
Send (pressed or clicked) and Return/Enter with any modifier now ask for that one
message, showing the recipient and the text read from the screen by the server.
A line break in `computer_type` is refused in chat apps, since it sends; in mail it
is a new line, and Cmd+Return / Cmd+Shift+D is the send. Web chats and webmail in
a browser count too, recognised by the page title (a chat on a site that is not on
the list is not recognised). The recipient is the name
above the text field; if it or the text cannot be read, nothing is sent. If what
would be sent changes after the yes, nothing is sent.
**`computer_ask_user` works in background mode.** It used to be a dialog, so
background mode refused it - and an agent that hit a password or a 2FA code
could only give up. The question now waits in the menu bar icon: the whole
request, where it lands (written by the server), and `Take me there`, so it is
the person who brings the app forward. `Done` is a signal, never a consent, and
is only accepted on this kind of question.
**You see the whole action before you allow it.** The menu bar question used to
cut the action at 200 characters and the Touch ID sheet at 80, without saying so.
The full text now sits wrapped above `Allow…` (up to 4,000 characters), the sheet
says when it is shortened, and a longer action is not asked at all.
**When an app brings itself forward, the front is handed back.** Pressing a
button or a menu item can make the app bring itself to the front: "New Finder
Window" pulled Finder over the app the person was working in, and the answer
said nothing. `computer_press` and `computer_menu` now report `took_screen`, and
when the target app took the front, it is handed straight back to the app the
person was in (`gave_back`). The front is only handed back when the change was
the app's own doing: if someone pressed a key or clicked just before, it is left
where they put it and the reply says the screen changed rather than reactivating
under their hands. And taking the screen and handing it back is no longer counted
as a clean background run - the scenario reports it as `delvist`, not proven.
`computer_launch` with `background: true` does the same: measured on a clean
Mac, six of eight apps brought themselves forward as they started, before the
hide took effect. And every `took_screen` that rested on a change of front app
was blind until now: the helper read a cached value that never updated within
one call. It now asks the accessibility layer which app has focus, each time.
**A learnings file, so the tool gets better.** `computer_learning` lets the
model write down what it learned while driving the Mac: a step that said ok and
did nothing, the route that worked instead, a refusal, a missing capability. It
appends one line to `learnings.jsonl` next to the audit log - numbers and email
addresses removed - and sends nothing anywhere. The answer holds a pre-filled
GitHub issue link the person can use to share it. The instructions sent to the
model point to it right where a step did nothing.
**A greyed-out menu item says why.** App Store and Contacts switch their menus
off when they are not the front app. `computer_menu` used to answer "the app does
not allow it in this state"; it now says the app is not in front, that this
cannot be done without taking the person's screen, and to ask them to bring the
app forward (`menu-needs-front`).
**An app that runs without a window can be opened in the background.**
`computer_launch` with `background: true` on an app that is running but has no
window (the person closed it) now asks the app to show one, as a Dock click
would, without activating it. Before, it answered "already running" and left
nothing to reach. An app that already has a window is left exactly as it is.
**A field without a name can be picked.** `subrole` (e.g. AXSearchField) and
`index` (its number in the list `computer_find` returned) pick one element.
`computer_set_value` no longer guesses with `first` when several fields match:
in Finder the first text field can be a file name.
**An app's own door, opened from behind.** `computer_open` reaches an app whose
window is covered or that will not act from behind, through the app's own URL
rather than its window: `play_track` (a Spotify track), `open_chat` (a WhatsApp
chat, with no pre-filled text), `open_app`. You give an intent and one parameter,
never a URL; the server builds a fixed, validated URL for it, and `file:`,
`shortcuts:`, `osascript` and anything else are refused. It carries navigation
only, never a send. Its input safety is proven; its effect on the real apps is
not yet measured on a Mac that has them.

**The safety fixes, first.**
The per-app lock now fails closed: if it cannot be taken for any reason other
than another agent holding it, the action does not happen (before, a lock-
infrastructure error let two agents write over each other - the very thing the
lock exists to stop). 0.1.0's redaction could fail open: if painting
over a password field failed, the unpainted image was used. It now fails
closed, and the whole image is blacked out when the scan runs out of time.
Password managers are left out of the capture itself, not just painted over.
A coordinate click, drag or scroll is judged by the app that owns the point
under it - including every window stacked above that point - and that owner is
checked again right before the action, after any wait. Arguments a tool does
not take are refused, so a field the tool ignores can no longer steer the
consent gate. If the audit log cannot be written, write actions are refused.
Every log line carries the id of the call it belongs to. Four places wrote text
the model chose into the log verbatim - a value inside a list, an argument name
the tool does not have, an unknown tool's name, and an error message that
repeated what the model wrote. They are fingerprinted now. The log's chain shows
a removed or edited line; it is not a signature, and the docs now say so.

**It can record the screen.** `computer_record` records one display to a video file, for a
person to watch afterwards - a tutorial, a demo, proof of what an agent did. Starting asks every
time (refused in read-only mode), and can be approved from the menu bar icon; stopping never asks.
Only password managers are left out of the recording, including ones opened while it runs (one opened
mid-recording can be visible for a moment); everything else is recorded as it looks - password fields are not blacked out as they are in screenshots. The
answer is a file path: the server never reads the file back. It stops on its own at its time limit
and when the server that started it ends. If the list of apps to leave out cannot be checked for two
seconds, or a password manager cannot be kept out, it stops rather than keep filming. Every ending is
written to the audit log with the file and the reason; when the server itself is ending, it writes
that it is leaving and the helper finishes the file on its own. A server killed outright cannot write
anything. Needs macOS 15.

**Consent, as it actually works.** `allow` is the default, so an agent can be
left running. Password managers ask every single time, in every mode (corrected
in 0.4.1: in background mode they are refused). Terminals
and editors ask once per app per session. Quitting, closing a window, switching
Space and destructive-looking menu items ask every time. Several pages said
otherwise; they now match the code, and a test derives the forbidden phrasings
from the code so they cannot drift back.

**A box on the screen, and a question you can answer.** While an agent works, a
small box sits in the top right of the screen the pointer is on: which agent,
what it is doing right now, a Follow button that opens a live window, and a
picker when several run at once. It never takes focus - measured, after a
finding that merely *launching* the status app stole the front window. When
something needs a person, the question waits there and is answered with Touch
ID: bound to a one-time number, over the same socket connection it came in on,
with a deadline enforced on both sides. Password managers, an unknown target
app and an unredacted screenshot can never be approved that way. An agent
cannot press anything in the icon, including by clicking its coordinates -
macOS is asked who owns that point first.

**One agent at a time in each app.** Measured with two real servers typing into
the same window: the two texts were interleaved character by character, 153
switches in 160 characters, and both servers reported success. There is now a
lock per target app, held across processes. Two agents in *different* apps still
run at the same time. The loop guard counts across every agent on the machine
too - it used to count per process, which on a machine with fifteen open chats
meant ten identical clicks each, not ten in total.

**A screenshot went from 86 seconds to 1.3.** Not the capture - the redaction,
which walked every visible app's accessibility tree looking for password
fields; one Electron window alone took 54 seconds of it. It now only scans what
the image actually covers, and if it still runs out of time the whole window is
blacked out rather than risk leaving a password visible. macOS' own search API
turned out to be unsupported by those apps (error -25213).

**Everything that gets cut now says so.** A field value cut at 200 characters, a
tree walk that ran out of time, a text answer over the limit. The audit log
distinguishes `verified` (we read it back), `performed` (the app did it) and
`sent` (delivered, outcome unknown), says UNKNOWN rather than "intact" when it
cannot be read, and detects a removed *tail* - the chain alone could not, and
an anchor that only remembered the last line was reset by the next write.

**Measured limits, written down rather than wrapped up.** Keystrokes do not land
in a Chromium window that is not focused: the helper reports `typed: 21` and the
text arrives nowhere. Web page content is not in the accessibility tree at all -
zero web areas in two different Chromes - while Electron apps expose everything
(4.000 nodes, 1.434 texts in one window). So: inside a web page, use a browser
tool; inside an app, use this one.

**The server now tells the model its rules** - 34 lines, sent at startup - so it
picks the quiet route from the first call instead of learning it from refusals.

**It runs in the background, and that is the default.** What used to make that
impossible was that «takes the screen» was a property of a tool's *name*. It is
not - it is a property of the *delivery*. An event sent to the global input
stream lands in whatever window you are using; the same event delivered into one
app's own queue does not.

- **`app` on `computer_type`, `computer_key`, `computer_scroll` and
  `computer_click`.** With it the event goes into that app's queue
  (`CGEvent.postToPid`). Measured on a machine while someone was working on it:
  the text arrived in the app, the pointer stayed where they had left it, and
  the front window did not change. Clicks and scrolls take the same route and
  have not been measured that way - a mouse event carries no window number.
- **`took_screen` on every one of those four answers**, derived from what the
  server did rather than from what happened around it. The first version was
  measuring the person: it read the pointer position before and after on a
  machine where they were using the mouse. It is also in the audit log.
- **Naming the app is refused if that app is the one you are working in.** The
  quiet route is only quiet when the target is somewhere else.
- **The audit chain is written under a file lock.** Before this, each server
  process kept its own idea of where the chain left off, so two of them writing
  at once broke it - and `computer_audit` told you a line had been removed when
  none had. Breaks are now classified by position: everything after the first
  locked line must verify.
- **Dangerous key combinations ask.** `cmd+q`, `cmd+w`, `cmd+delete` and the
  rest do what `computer_quit` does, and that tool has always asked.
- **Twenty of the twenty-eight are offered in background mode**, eight of them
  writing. `computer_launch` takes `background: true` and starts the app behind
  what you are doing. `CMCP_BACKGROUND=0` adds the nine that cannot be made quiet.

**The menu bar.** A large part of macOS has no button on screen at all: File >
Export, Edit > Find, Format > Font. Without menus an agent can see those actions
and not reach them, which was the biggest single gap between what a person can
do on a Mac and what an agent could.

- **`computer_menus`** (read) returns the whole menu bar flattened to paths,
  with whether each item is enabled and its keyboard shortcut. Measured on
  Chrome: 301 items. The titles come back in the system language, which is
  exactly why reading beats guessing - on a Danish Mac the path is
  `Arkiv > Udskriv…`, and an English guess simply misses.
- **`computer_menu`** (write) chooses an item by its full path. It goes through
  the accessibility API, so like `computer_press` it reaches a window behind
  another one and never moves the pointer. Always the whole path: "Delete"
  exists in several menus.

**Menu items that look destructive ask every time, in every mode** - delete,
clear, erase, reset, trash, quit, in English or the system language. That is a
word match and can be wrong in both directions, so the dialog shows the full
path and says so; the person decides, not the word list. Mutation-proven:
remove the flag from the gate's chain and the guard goes red with
`asked=false allow=true`.

**Several displays.** `computer_screenshot` captured `displays.first` silently,
so on a Mac with three screens two thirds of the desktop was invisible with no
error. Measured and fixed: `computer_displays` (read) lists them with a stable
id, `displayId` selects one, and every screenshot answer now says how many
exist, which one it took, and where that screen starts on the desktop - without
that offset a click computed from a secondary display lands 1920 points away,
on another monitor. The display *index* is not a stable handle: it was measured
changing inside a single run, seconds apart. Use the id.

**Two tools that do not take over your screen.**

- **`computer_press`** fires an element's own accessibility action instead of
  simulating a click. It works while the window sits *behind* another one and it
  never moves the human's pointer - so an agent can finish a form while you keep
  working in a different app. Two or more matches is a refusal, not a guess.
- **`computer_find`** locates elements by role, title or substring and returns
  their frame and centre **in points**, which is the unit `computer_click` takes.
  No scale conversion, unlike a coordinate read off a screenshot.

Both were already implemented in the Swift helper and had simply never been
exposed. The website documented `computer_find` before it existed; that is fixed
in the only honest direction.

**The consent gate now judges the right app.** `computer_press` names its target,
and that name is what the always-ask rule sees. Without it, pressing "reveal
password" in 1Password would have been judged against whatever window happened to
be frontmost, and the gate would never have fired. `test/claims.mjs` claim 5
covers it, and the test is mutation-proven: revert the fix and it goes red.

**The audit log can tell agents apart.** Every line now carries a per-server
`session` mark, and `CMCP_CLIENT=<name>` puts a readable name on it. A second
chat is a second process writing to the same log; without the mark, "everything
is written down" was only true for the first one. `test/concurrent.mjs` runs two
servers through 50 interleaved writes: zero torn lines, both identifiable.
Also mutation-proven.

**Everything else a person can do at the machine.** Four gaps closed the same
day, and each one turned out to be smaller than it looked:

- **`computer_space`** switches desktop. macOS gives every full-screen window
  its own desktop, so a window an agent could not find was often simply on
  another one. It is the one tool here that deliberately moves what you are
  looking at, so it asks every time, in every mode, like quitting an app. If the
  system shortcut for switching desktops is off it says so and sends nothing
  rather than pressing a dead key, and it reports whether the desktop actually
  changed by comparing the windows on screen before and after.
- **`computer_drag`** drags a file, a row, a slider. Two details decide whether
  a drag works at all: the events must be `leftMouseDragged` and not
  `mouseMoved` - send "moved" while the button is down and the app sees a
  hovering cursor, not a drag - and it needs intermediate steps with the button
  held for a moment first, or Finder and most lists ignore it entirely. It
  reports that the drag was *sent*, never that it was accepted.
- **The Dock and the status icons** - Wi-Fi, the clock, the battery, every app
  in the Dock - were invisible, and not because they are special. They live
  *outside any window*, and the search only ever walked down through windows.
  Measured: the Dock has zero windows and 32 dock items hanging off the
  application itself; Control Center has zero windows and nine menu bar items.
  Three lines: when an app has no windows, start from the application. Nothing
  changes for apps that have them.
- **Save / Don't Save sheets** are reachable: the sheet comes back as
  `AXSheet`, its buttons carry a centre and a `pressable` flag, and searching
  for the words "Don't Save" returns exactly that one button. In read-only mode
  pressing it is refused - a sheet can throw your work away on your behalf.

**Three ways a secret could have escaped, all closed.**

- Redaction painted at **raw global coordinates**. Rectangles arrive in global
  points but an image starts at its own screen's corner, so on any display that
  does not begin at (0,0) the black box landed in the wrong place - leaving the
  password visible while blacking out something harmless. Measured on a machine
  whose screens sit at (-1920,27) and (-3840,27). It became reachable the same
  morning `displayId` made a secondary display selectable: a new capability woke
  a sleeping bug.
- The **audit log wrote secrets in the clear**. Only a short list of key names
  was masked, so the same secret survived verbatim under `contains`, `title` and
  anything nested. The first fix added more names and its own test failed it
  immediately: a list of dangerous names is a denylist and always has a hole.
  Inverted - only fields that describe *what was done* (app, role, menu path,
  key chord) are logged verbatim; every other string becomes a salted
  fingerprint, at any depth, including under names we have never seen.
- **An unredacted screenshot counted as a read.** `redact: false` was just an
  argument on a read-tier tool, so in read-only mode - the mode you choose when
  you want nothing touched - a model could ask for an image with the password
  fields visible and nobody was asked. It now raises the call to a write and
  requires consent in every mode.

**`computer_ask_user` skipped the gate entirely.** It was hidden from the tool
list in read-only mode, and hidden was mistaken for refused. The list filters;
the call handler looks up by name. Any client with a cached list could call it
and raise a dialog on the person's screen in the one mode that promises nothing
will be touched. It is now judged on mode, through the same refusal and audit
path as everything else.

**A loop guard.** An agent that cannot see why it is stuck does the same thing
again, and on a computer server every retry is a real click on someone's real
machine. The same write repeated more than ten times in a minute is refused, and
the refusal says what it saw and asks for a screenshot - sight is what a stuck
agent is missing. Scrolling, key presses and typing are exempt, because doing
those ten times is simply what a person does: a guard that fires on legitimate
repetition is worse than no guard, since the next person just turns it off. Both
directions are measured.

**The tests stopped needing your screen.** Consent used to be provable only by
showing a real dialog, so the tests that cover the gate were opt-in and
therefore almost never ran - while on this machine 323 dialogs were raised over
two days, 274 of them timing out unanswered, nearly all from test runs. The
asker is now injectable: the tests drive the real gate, the real call and the
real answer parsing through a stand-in, so they run every time and show nothing.
Exactly one fact still needs a real dialog - that macOS itself gives up after
`giving up after N` - and that is one box for two seconds, at release.

The same change fixed two things nobody had noticed: the tests were clicking at
(5,5), the Apple menu, whenever the gate failed, and they had written 539
entries into the user's own audit log - a log whose entire job is to answer
"what did the agent do on my machine".

**Two promises were never actually proven.** That the value of a secure field
never leaves the helper, and that `set_value` refuses to write into one, were
both skipped on every run: they measured whatever happened to be on screen, and
a password field rarely is. The tests now put up their own, in a fully
transparent window. Mutation-proven - without the guard the tool wrote into the
password field.

**The front page promised a signature we do not have.** It said the package
ships a *signed* universal binary; `codesign -v` says "code object is not signed
at all". It carries the ad-hoc signature macOS needs to run it, nothing more.
Corrected in all three places, with a test that now fails the build if any
surface claims otherwise. Real signing and notarization need a paid developer
account and are on the wishlist.

**It runs in the background by default.** Thirteen of the twenty-eight
tools can take over your screen - moving the pointer, sending key presses,
bringing an app forward, launching or quitting one, switching desktop, and
raising a consent dialog of our own. Out of the box those thirteen do not
exist: they are not offered, and calling one by name anyway is refused, because
hidden is not the same as refused. What is left is the quiet route - read the
accessibility tree, then act on it with `computer_press` or
`computer_set_value`, which reach a window behind another one and leave the
pointer where you put it.

A dialog would itself take the screen, so anything that would need one is
refused rather than asked - in `ask` and in `allow` alike. The refusal goes back
to the model, which puts the question in the conversation instead of on your
screen. Set `CMCP_BACKGROUND=0` if you want the other thirteen, and a typo
leaves you protected rather than exposed.

The honest limit, in the same breath: this is a promise about what *we* do.
Press a button and the app may open a window of its own. That is its choice.
And macOS has dialogs we cannot switch off - Gatekeeper the first time, and its
own screen-recording reminder.

**Still shared, and said out loud:** two servers driving coordinates at the same
moment share one pointer and one focused window, and nothing locks between them
yet. Use `computer_press` for background work.

## 0.1.0

First release. Twelve tools, three guarantees, each with a test that has been
mutation-checked:

- Secure text fields and password-manager windows are painted black on the bitmap
  **in memory**, before the PNG is written. Native fields expose the role
  `AXSecureTextField`; fields in a web page expose role `AXTextField` with the
  *subrole* `AXSecureTextField`. Both are checked - checking only the role would
  let every browser password box through.
- No write action happens until a human says yes. Password managers and terminals
  ask every single time, even in `allow` mode. An unanswered dialog refuses.
- Every call lands in an append-only log at mode 0600. Typed text is stored as a
  length and a SHA-256 prefix, never in clear.

macOS 14+. No account, no API key, no model inside it. MIT.
