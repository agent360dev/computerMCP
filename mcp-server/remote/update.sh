#!/bin/bash
# Computer MCP Remote - update: deploy a tested commit, restart the panel and its gateway, check that /healthz says the
# commit, and roll back by itself when it does not (B10, plan v7 line 59: after the owner's yes - deploy, restart the gateway,
# and check that the expected SHA answers; if that fails, roll back automatically).
#
#   update.sh <commit>
#
# 1. Measure before: is Remote on (the gateway that status.json names answers /healthz as itself, with remoteEnabled), which
#    commit it runs, the panel's pid, terminal access, the approved connections, and the whiteboard's sha + pid (read only).
#    That gateway runs and does not answer: it is asked again until CMCP_UPDATE_ASK_S (90) seconds have passed - each question
#    waits up to 3 s, then 1 s before the next, so under load one turn takes 4-10 s and the last answer can come a few seconds
#    after the 90 (7/12-2026: the live gateway stalled up to 24 s, under memory pressure 32 s, and one 3-s question read Remote
#    as off - the update then left it off). Still no answer: STOP, nothing done (exit 2), and the line names the way through:
#    switch Remote off in the panel, run the update (exit 3), switch it on again. A gateway whose status.json says it is closing
#    (shuttingDownAt: gateway.js shutdown writes it with remoteEnabled false, closes its port at once, and its cleanup can take
#    up to 30 s more) is off at once, as before and as state.js remoteState reads it - checked each round, like the pid; not
#    remoteEnabled false alone, which a gateway that is still starting can say. status.json alone never counts as on: it is
#    the gateway's own last word and lags the owner's switch (the panel writes «off» to control.json, then stops the gateway) -
#    a guess of on could switch on what the owner switched off.
# 2. deploy-local.sh <commit> - the LIVE folder's own script (B1: no deploy without a green staging receipt).
#    Refused before the switch: STOP, nothing changed or restarted (exit 2). Failed after the switch: deploy-local.sh
#    --rollback; nothing was restarted, so what runs is unchanged (exit 1).
# 3. Restart: the gateway first (SIGTERM - its own shutdown, which keeps the OAuth credentials on disk), then the panel
#    (SIGTERM), then open the panel from Applications - with --start-remote only when Remote was on before (the owner 7/11: nothing
#    switches remote access on by itself; the update restores what they had, after their yes to the update).
# 4. /healthz must say commit <commit>, with Remote on, within CMCP_UPDATE_WAIT_S seconds (90). Otherwise: deploy-local.sh
#    --rollback, restart again, and /healthz must say the commit the live folder went back to.
# 5. The approved connections (B10 addendum, gl-db 21/11): right before the gateway is stopped, the login store
#    (clients.json, tokens.json and events.json - oauth.js/state.js PATHS; pending approvals live in memory only) is copied to
#    a 0700 folder in $TMPD, and the STOP counter (stopEpoch in control.json) is read at the start. When the new gateway lists
#    fewer approved connections than before AND nobody pressed STOP, the new gateway is stopped (SIGTERM), the copy is put
#    back, the panel is restarted the same way, and the connections are counted again. The STOP counter goes up by itself
#    once each time this update stops a gateway: «EOF/SIGTERM is revocation too» (gateway.js shutdown publishes stopEpoch+1).
#    That step is measured after each such stop and counted as the update's own; any other step is a STOP - the owner's - and
#    then nothing is put back, and the line says so. A STOP that lands just before the old gateway's own close makes the
#    same single step (the gateway then publishes none of its own), so the counter alone cannot tell; but it deletes the
#    store, and the gateway's own close never does - a file of the store that was there when the update began and is gone
#    when the gateway is gone counts as a STOP. The copy is deleted at the end with $TMPD; no token is ever printed
#    (the files hold only hashes and sealed text, and only their count is said).
# 6. A STOP during the update never ends with Remote on (B10 addendum 2, gl-46 21/11 - the owner 7/11: nothing switches remote
#    access on by itself, and a STOP means off). The same STOP measure (5.) runs before EVERY restart that would open the panel
#    with --start-remote - the first, the one that puts the store back, and the one after a rollback - and again each time a
#    gateway has answered. A STOP: the panel is opened WITHOUT --start-remote (a gateway that answers with Remote on is stopped,
#    and the panel opened without it), nothing is put back, and the line says «STOP pressed during the update: Remote stays
#    off, approve the connections again» (exit 2). The commit: the one a gateway answered before the STOP was seen, when one
#    did; else «not measured (Remote off after STOP)» - without Remote no gateway runs (the panel starts it only with Remote on).
# One line says the outcome: it starts with «UPDATE» (in Danish «OPDATER»). Exit 0 updated and measured · 1 rolled back (the
# old commit answers again, or the deploy failed after the switch) · 2 STOP (refused - also when the gateway runs and did not
# answer before -, the way back did not answer, or a STOP was pressed during the update) · 3 deployed but not measured (Remote
# was off before: switch it on in the panel, then /healthz says the commit).
#
# Why SIGTERM and not «quit» (measured in the code, B10 1a-c):
#  - quit runs the panel's applicationWillTerminate: shutdownChild writes stopEpoch+1 BEFORE the gateway sees its stdin close.
#    A gateway tick that reads the file first runs an emergency STOP (gateway.js applyControl -> emergencyStop ->
#    oauth.wipeAll): every OAuth credential is deleted, and ChatGPT must be approved again. With the gateway stopped first by
#    its own SIGTERM, its shutdown sets «stopping» before it writes its own STOP file, and no gateway is left to read a later
#    one - the credentials stay, whatever the panel does when it goes.
#  - quit also stops the whiteboard service (Whiteboard.stop); B10 never restarts the whiteboard (its own chat owns it). A
#    SIGTERM ends the panel without applicationWillTerminate (the panel installs no SIGTERM handler, and AppKit has none by
#    default - only measurable live, with the real panel), and the service runs in its own session (posix_spawn SETSID), so it
#    keeps running. Its purge key (B7) was the old panel's: «delete for ever» needs the whiteboard's Restart in the panel
#    after an update. (Should the panel run applicationWillTerminate after all, the gateway is already gone: the credentials
#    stay; only the whiteboard would restart.)
#  - quit is an Apple Event to another app (it may ask for Automation permission); kill is not.
# The panel never restarts its gateway by itself, and it has no control call for it: a new gateway starts only when the
# switch is turned on, or at launch with --start-remote (App.swift). Terminal access is never on after a start (state.js
# Control; the panel starts at terminalUntil 0): it needs Touch ID again, and the line says so when it was on.
#
# Environment (tests): CMCP_LIVE, CMCP_STATE_ROOT, CMCP_APPS_DIR, CMCP_STAGING_RECEIPTS (passed on to deploy-local.sh),
# CMCP_REMOTE_DIR (status.json; default <state root>/remote), CMCP_WHITEBOARD_DIR (default <state root>/whiteboard),
# CMCP_OPEN (default /usr/bin/open), CMCP_UPDATE_WAIT_S (90), CMCP_UPDATE_ASK_S (90).
# THREAT MODEL as B1: accidents, not a hostile local process. The processes are told by status.json and checked by their start
# time (the gateway) and their command line (the panel), as the panel itself does (Panel.swift emergencyStop).
#
# The whole script is one function, read in full before it runs: deploy-local.sh switches the live folder under it, and this
# file may lie there.
main() {
  set -uo pipefail
  local LIVE STATE APPS INSTALLED EXE REMOTE_DIR STATUS WB_DIR OPEN WAIT ASK DL WANT CUR TMPD
  LIVE="${CMCP_LIVE:-$HOME/computer-mcp-remote}"
  STATE="${CMCP_STATE_ROOT:-$HOME/.local/state/computer-mcp}"
  APPS="${CMCP_APPS_DIR:-/Applications}"
  INSTALLED="$APPS/Computer MCP Remote.app"
  EXE="$INSTALLED/Contents/MacOS/ComputerMCPRemote"
  REMOTE_DIR="${CMCP_REMOTE_DIR:-$STATE/remote}"
  STATUS="$REMOTE_DIR/status.json"
  WB_DIR="${CMCP_WHITEBOARD_DIR:-$STATE/whiteboard}"
  OPEN="${CMCP_OPEN:-/usr/bin/open}"
  WAIT="${CMCP_UPDATE_WAIT_S:-90}"
  ASK="${CMCP_UPDATE_ASK_S:-90}"   # 1.: how long a gateway that runs may stay silent before the update stops
  DL="$LIVE/mcp-server/remote/deploy-local.sh"   # the live folder's own script, read anew each time (after a switch: the target's)

  # The language of what a person reads (#1199): English by default, Danish as a choice - the rule of mcp-server/remote/i18n.js.
  # CMCP_LANGUAGE (da or en; trimmed, any case), else "language": "da" in config.json in the Remote folder (CMCP_REMOTE_DIR, else
  # ~/.local/state/computer-mcp/remote), else English. node reads the file with the expression i18n.js uses, so a file that is
  # missing, unreadable or not JSON - or no node to read it - gives English, and the script goes on. Each script carries its own
  # copy of these lines (it runs alone, also beside an older version of the others); test/i18n-bash.mjs holds the copies equal.
  DANISH="${CMCP_LANGUAGE:-}"; DANISH="${DANISH#"${DANISH%%[![:space:]]*}"}"; DANISH="${DANISH%"${DANISH##*[![:space:]]}"}"
  case "$DANISH" in
    [dD][aA]) DANISH=1 ;;
    [eE][nN]) DANISH=0 ;;
    *) DANISH=0; if [ "$(node -e 'const fs=require("fs"),p=require("path"),os=require("os");try{process.stdout.write(JSON.parse(fs.readFileSync(p.join(process.env.CMCP_REMOTE_DIR||p.join(os.homedir(),".local","state","computer-mcp","remote"),"config.json"),"utf8"))?.language==="da"?"da":"en")}catch{}' </dev/null 2>/dev/null)" = da ]; then DANISH=1; fi ;;
  esac
  # L <dansk> <English> [value ...]: the text in the chosen language. Each {} is a value, in the same order in both texts; the
  # values go in as they are (paths, shas and numbers are never translated).
  L() {
    local t="$2" o=""
    if [ "$DANISH" = 1 ]; then t="$1"; fi
    shift 2
    while [ $# -gt 0 ]; do
      case "$t" in *'{}'*) o="$o${t%%\{\}*}$1"; t="${t#*\{\}}"; shift ;; *) break ;; esac
    done
    printf '%s' "$o$t"
  }
  say() { echo "$*"; }
  line() { echo; echo "$*"; }   # the one line with the outcome
  stop2() { line "$(L "OPDATERING STOP: {}" "UPDATE STOP: {}" "$*")"; exit 2; }
  [ $# -eq 1 ] || stop2 "$(L "brug: update.sh <commit>" "usage: update.sh <commit>")"
  [ -f "$DL" ] || stop2 "$(L "{} findes ikke - intet gjort" "{} does not exist - nothing done" "$DL")"
  WANT="$(git -C "$LIVE" rev-parse --verify --quiet "$1^{commit}" 2>/dev/null || true)"
  [[ "$WANT" =~ ^[0-9a-f]{40}$ ]] || stop2 "$(L "{} er ikke en commit i {} - intet gjort" "{} is not a commit in {} - nothing done" "$1" "$LIVE")"
  CUR="$(git -C "$LIVE" rev-parse HEAD)"
  TMPD="$(mktemp -d "${TMPDIR:-/tmp}/cmcp-update-XXXXXX")" || stop2 "$(L "ingen midlertidig mappe" "no temporary folder")"
  trap "rm -rf '$TMPD'" EXIT   # expanded now: the trap runs when main's locals may be gone

  jf() { /usr/bin/plutil -extract "$2" raw -o - "$1" 2>/dev/null || true; }   # <json file> <key.path>; empty when missing/null
  alive() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -gt 1 ] && kill -0 "$1" 2>/dev/null; }
  pso() { LC_ALL=en_US.UTF-8 /bin/ps -ww -o "$1=" -p "$2" 2>/dev/null | sed -e 's/^ *//' -e 's/ *$//'; }
  # <port> -> $TMPD/hz (the gateway's /healthz on this Mac's own address: only there it says its commit)
  hz() { rm -f "$TMPD/hz"; [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -gt 0 ] && /usr/bin/curl --silent --fail --noproxy '*' --max-time 3 -o "$TMPD/hz" "http://127.0.0.1:$1/healthz" 2>/dev/null; }
  # the gateway status.json names, when it is that very process (pid alive, same start time); prints its pid
  gateway_pid() {
    local p s; p="$(jf "$STATUS" pid)"; s="$(jf "$STATUS" processStart)"
    alive "$p" && [ -n "$s" ] && [ "$(pso lstart "$p")" = "$s" ] && case "$(pso comm "$p")" in *node*) echo "$p" ;; esac
  }
  is_panel_args() { case "$1" in "$EXE"|"$EXE "*|*/Contents/MacOS/ComputerMCPRemote|*/Contents/MacOS/ComputerMCPRemote\ *) return 0 ;; esac; return 1; }
  # every running panel: the one whose gateway status.json names (any copy of the app), and every process of the app in Applications.
  # 7/12-2026 (measured): the list of every process is 2 MB on a busy Mac (lines up to 78 KB: chats with long command lines), and
  # bash's read takes a pipe one byte per system call - 14.5 s for one scan, over 80 s under load, and an update scans 3 times or more.
  # awk (one pass in C, on bytes: LC_ALL=C) lets through only the lines whose args - what read leaves after the pid and the blanks
  # (space, tab) - begin with $EXE, handed over in the environment (awk -v would read backslashes in it). The case decides, as before.
  panel_pids() {
    local pp out="" pid args
    pp="$(jf "$STATUS" panelPid)"
    if [ -n "$(gateway_pid)" ] && alive "$pp" && is_panel_args "$(pso args "$pp")"; then out="$pp"; fi
    while read -r pid args; do
      case "$args" in "$EXE"|"$EXE "*) case " $out " in *" $pid "*) ;; *) out="$out $pid" ;; esac ;; esac
    done < <(LC_ALL=en_US.UTF-8 /bin/ps -axww -o pid=,args= 2>/dev/null | CMCP_PANEL_EXE="$EXE" LC_ALL=C /usr/bin/awk '{ s = $0; sub(/^[ \t]*[^ \t]+[ \t]+/, "", s) } index(s, ENVIRON["CMCP_PANEL_EXE"]) == 1')
    echo $out
  }
  wait_gone() {   # <pid> <seconds>
    local end=$((SECONDS + $2)); while alive "$1" && [ $SECONDS -lt $end ]; do sleep 0.3; done; ! alive "$1"
  }
  # Remote is on: the gateway status.json names answers /healthz as itself, with remoteEnabled true. remote_on <seconds>: while
  # that gateway runs and does not answer, ask again - each question waits up to 3 s (hz), then 1 s - until <seconds> have
  # passed (none: one question, as before). Each round reads the gateway anew: gone, or its status.json says it is closing
  # (shuttingDownAt), is off at once. SILENT = the pid of a gateway that ran to the end and never answered (step 1. stops then),
  # else empty
  remote_on() {
    local p end=$((SECONDS + ${1:-0})); SILENT=""
    while p="$(gateway_pid)"; [ -n "$p" ]; do
      if hz "$(jf "$STATUS" port)"; then [ "$(jf "$TMPD/hz" pid)" = "$p" ] && [ "$(jf "$TMPD/hz" remoteEnabled)" = true ]; return; fi
      [[ "$(jf "$STATUS" shuttingDownAt)" =~ ^[1-9][0-9]*$ ]] && return 1
      if [ $SECONDS -ge $end ]; then SILENT="$p"; return 1; fi
      sleep 1
    done
    return 1
  }
  count_clients() { local n=0; while [ -n "$(jf "$STATUS" "clients.$n.clientId")" ]; do n=$((n + 1)); done; echo $n; }
  # the approved connections the NEW gateway lists: its status.json is written a moment after /healthz says Remote on (the same
  # tick sets remoteEnabled and the clients), so wait for that file first (at most 15 s)
  clients_after() {
    local end=$((SECONDS + 15))
    while [ $SECONDS -lt $end ] && ! { [ "$(jf "$STATUS" pid)" = "$1" ] && [ "$(jf "$STATUS" remoteEnabled)" = true ]; }; do sleep 0.5; done
    count_clients
  }
  wb() {   # the whiteboard service, read only: «sha <12> pid <pid>», or that it does not answer
    local port; port="$(jf "$WB_DIR/status.json" port)"
    # (#1200) the whiteboard is installed separately: nothing answers and its starter recorded «not-installed» -> say that
    if ! hz "$port" && [ "$(jf "$WB_DIR/starter.json" state)" = not-installed ]; then echo "$(L "ikke installeret" "not installed")"; return 0; fi
    if hz "$port" && [ -n "$(jf "$TMPD/hz" pid)" ]; then echo "sha $(jf "$TMPD/hz" sha | cut -c1-12) pid $(jf "$TMPD/hz" pid)"; else echo "$(L "svarer ikke" "does not answer")"; fi
  }

  # ep: the STOP counter - stopEpoch in control.json (its payload is base64 JSON); 0 when there is none
  ep() {
    local p e=""; p="$(jf "$REMOTE_DIR/control.json" payload)"
    [ -n "$p" ] && e="$(printf '%s' "$p" | /usr/bin/base64 -D 2>/dev/null | /usr/bin/plutil -extract stopEpoch raw -o - - 2>/dev/null)"
    if [[ "$e" =~ ^[0-9]+$ ]]; then echo "$e"; else echo 0; fi
  }
  # save_logins: the login store, copied right before the gateway is stopped, into a 0700 folder (the files keep their 0600)
  save_logins() {
    local f
    (umask 077; mkdir -p "$TMPD/logins") || return 1
    for f in $STORE; do if [ -f "$REMOTE_DIR/$f" ]; then cp -p "$REMOTE_DIR/$f" "$TMPD/logins/$f" || return 1; fi; done
    chmod 600 "$TMPD/logins"/* 2>/dev/null; return 0
  }
  store_now() { local f o=""; for f in $STORE; do if [ -f "$REMOTE_DIR/$f" ]; then o="$o $f"; fi; done; echo $o; }
  # stop_seen <counter|store>: a STOP - the owner's - since the update began. The STOP counter beyond this update's own gateway
  # stops; with «store» (at a restart, when the gateways are gone) also a file of the login store that was there when the update
  # began and is gone now: no gateway's own close deletes it (gateway.js shutdown), a STOP does (the panel's, or the gateway's on
  # a STOP it read) - also a STOP the counter shows as only the update's own step, because it came just before that gateway's
  # own close. «counter» only, where the store may be short without a STOP: after a new gateway answered (it may have lost it -
  # the case 5. repairs). Sets STOPTXT.
  stop_seen() {
    local e f; e="$(ep)"
    if [ "$e" -gt "$EPOK" ]; then STOPTXT="$(L "STOP-tælleren steg fra {} til {} (heraf {} fra opdateringens egne genstarter)" "the STOP counter rose from {} to {} ({} of it from the update's own restarts)" "$EP0" "$e" "$((EPOK - EP0))")"; return 0; fi
    if [ "$1" = store ]; then
      for f in $STORE0; do if [ ! -f "$REMOTE_DIR/$f" ]; then STOPTXT="$(L "login-lageret ({}) var slettet, da gatewayen var lukket - det gør kun et nødstop, ikke dens egen nedlukning" "the login store ({}) was deleted when the gateway had closed - only an emergency stop does that, not its own shutdown" "$f")"; return 0; fi; done
    fi
    return 1
  }
  # put_back: the hook restart runs while neither gateway nor panel runs - the copy goes back (each file by rename). Never after
  # a STOP: restart looks first, and then runs no hook
  put_back() {
    local f
    for f in $STORE; do
      [ -f "$TMPD/logins/$f" ] || continue
      (umask 077; cp -p "$TMPD/logins/$f" "$REMOTE_DIR/.$f.update-$$") && mv -f "$REMOTE_DIR/.$f.update-$$" "$REMOTE_DIR/$f" || { WHY="$(L "{} kunne ikke lægges tilbage" "{} could not be put back" "$f")"; return 1; }
    done
    return 0
  }

  # restart <with-remote 1|0> [hook]: the gateway, then the panel, then open it; the hook runs in between, when neither runs.
  # With Remote: a STOP since the update began (stop_seen) opens the panel WITHOUT --start-remote, runs no hook (nothing is put
  # back) and sets STOPPED=1 (addendum 2). 0 = open ran; 1 = a process would not go, or the hook said no (text in $WHY)
  restart() {
    local g p pids s r e
    local on=$1 off="$(L "Remote var slået fra og forbliver slået fra" "Remote was off and stays off")"
    [ $STOPPED = 1 ] && off="$(L "STOP trykket under opdateringen: Remote forbliver slukket" "STOP pressed during the update: Remote stays off")"
    g="$(gateway_pid)"
    if [ -n "$g" ]; then
      s="$(pso lstart "$g")"
      say "$(L "   stopper gatewayen (pid {}) - dens egen nedlukning beholder de godkendte forbindelser" "   stopping the gateway (pid {}) - its own shutdown keeps the approved connections" "$g")"
      kill -TERM "$g" 2>/dev/null
      if ! wait_gone "$g" 45; then
        [ "$(pso lstart "$g")" = "$s" ] && kill -KILL "$g" 2>/dev/null
        wait_gone "$g" 10 || { WHY="$(L "gatewayen (pid {}) ville ikke stoppe" "the gateway (pid {}) would not stop" "$g")"; return 1; }
      fi
      # its own close publishes one step of the STOP counter: that step is this update's; any further step is a STOP
      e="$(ep)"; if [ "$e" -eq $((EPOK + 1)) ]; then EPOK=$e; fi
    fi
    pids="$(panel_pids)"
    for p in $pids; do say "$(L "   stopper panelet (pid {})" "   stopping the panel (pid {})" "$p")"; kill -TERM "$p" 2>/dev/null; done
    for p in $pids; do
      if ! wait_gone "$p" 15; then
        is_panel_args "$(pso args "$p")" && kill -KILL "$p" 2>/dev/null
        wait_gone "$p" 5 || { WHY="$(L "panelet (pid {}) ville ikke stoppe" "the panel (pid {}) would not stop" "$p")"; return 1; }
      fi
    done
    [ -z "$(panel_pids)" ] || { WHY="$(L "et panel kører stadig ({})" "a panel is still running ({})" "$(panel_pids)")"; return 1; }
    # the STOP measure before every open with Remote: the gateways are gone (their own steps counted), no panel runs
    if [ "$on" = 1 ] && stop_seen "$STOPHOW"; then
      on=0; STOPPED=1; off="$(L "STOP trykket under opdateringen: {} - Remote forbliver slukket, og intet lægges tilbage" "STOP pressed during the update: {} - Remote stays off, and nothing is put back" "$STOPTXT")"
    fi
    if [ $STOPPED = 0 ] && [ -n "${2:-}" ]; then "$2" || return 1; fi
    if [ "$on" = 1 ]; then
      say "$(L "   åbner panelet med Remote tændt: {}" "   opening the panel with Remote on: {}" "$INSTALLED")"; "$OPEN" -g -a "$INSTALLED" --args --start-remote; r=$?
    else
      say "$(L "   åbner panelet ({}): {}" "   opening the panel ({}): {}" "$off" "$INSTALLED")"; "$OPEN" -g -a "$INSTALLED"; r=$?
    fi
    [ $r -eq 0 ] || { WHY="$(L "panelet kunne ikke åbnes (open exit {})" "the panel could not be opened (open exit {})" "$r")"; return 1; }
    return 0
  }
  # wait_commit <sha> <old gateway pid> <seconds>: a NEW gateway answers /healthz as itself with commit <sha> and Remote on.
  # It says another commit: no use waiting (WHY says which). Sets GOT (the commit) and GOTPID (that gateway).
  wait_commit() {
    local end=$((SECONDS + $3)) p c
    GOT=""; GOTPID=""
    while [ $SECONDS -lt $end ]; do
      p="$(gateway_pid)"
      if [ -n "$p" ] && [ "$p" != "$2" ] && hz "$(jf "$STATUS" port)" && [ "$(jf "$TMPD/hz" pid)" = "$p" ]; then
        c="$(jf "$TMPD/hz" commit)"
        if [ -n "$c" ] && [ "$c" != "$1" ]; then GOT="$c"; WHY="$(L "gatewayen svarer commit {}, ikke {}" "the gateway answers commit {}, not {}" "${c:0:12}" "${1:0:12}")"; return 1; fi
        if [ "$c" = "$1" ] && [ "$(jf "$TMPD/hz" remoteEnabled)" = true ]; then GOT="$c"; GOTPID="$p"; return 0; fi
      fi
      sleep 1
    done
    WHY="$(L "gatewayen svarede ikke med commit {} og Remote tændt inden for {} s" "the gateway did not answer with commit {} and Remote on within {} s" "${1:0:12}" "$3")"; return 1
  }
  # stopped <the commit, as far as measured>: the end after a STOP (addendum 2). Remote stays off: a gateway that still answers
  # with Remote on (a STOP seen only after it answered) is stopped, and the panel opened without it. Nothing is put back. Exit 2.
  stopped() {
    STOPPED=1
    if remote_on; then
      say "$(L "   STOP'et blev set, efter at Remote var tændt igen - gatewayen stoppes, og panelet åbnes uden Remote" "   the STOP was seen after Remote was on again - the gateway is stopped, and the panel is opened without Remote")"
      restart 0 || stop2 "$(L "STOP trykket under opdateringen, men Remote kunne ikke slukkes: {} - slå Remote fra i panelet" "STOP pressed during the update, but Remote could not be switched off: {} - turn Remote off in the panel" "$WHY")"
    fi
    stop2 "$(L "STOP trykket under opdateringen: Remote forbliver slukket, godkend forbindelserne igen - {} - {}; {} · godkendte forbindelser før opdateringen: {} · tavlen: {}" "STOP pressed during the update: Remote stays off, approve the connections again - {} - {}; {} · approved connections before the update: {} · the whiteboard: {}" "$STOPTXT" "$WHERE" "$1" "$NCLI" "$(wb)")"
  }
  # after_answer <commit>: a gateway answered <commit> with Remote on. A STOP seen now (pressed while it started) must not leave
  # Remote on. The counter only: a new gateway may have lost the store without a STOP (that is what 5. repairs)
  after_answer() { if stop_seen counter; then stopped "$(L "gatewayen svarede {} med Remote tændt, før STOP'et blev set" "the gateway answered {} with Remote on before the STOP was seen" "${1:0:12}")"; fi; }
  # secure_logins <commit> <approved connections now>: fewer than before, and no STOP -> stop the new gateway, put the copy back,
  # restart the same way, wait for <commit>, count again. Sets LOGTXT (the connections part of the line); stops (exit 2) when the
  # restart or the answer after it fails, and after a STOP (stopped).
  secure_logins() {
    local n=$2 g n2
    after_answer "$1"
    LOGTXT="$(L "godkendte forbindelser: {} før, {} efter" "approved connections: {} before, {} after" "$NCLI" "$n")"
    [ "$n" -lt "$NCLI" ] || return 0
    if [ -z "$(ls -A "$TMPD/logins" 2>/dev/null)" ]; then
      LOGTXT="$(L "{} - {} MISTET, og der var intet login-lager fra før at lægge tilbage - godkend igen i panelet" "{} - {} LOST, and there was no login store from before to put back - approve again in the panel" "$LOGTXT" "$((NCLI - n))")"; return 0
    fi
    say "$(L "5. {} godkendte forbindelser mangler efter genstarten, og intet STOP er set - lageret fra før lægges tilbage, og der genstartes igen" "5. {} approved connections are missing after the restart, and no STOP was seen - the store from before is put back, and there is one more restart" "$((NCLI - n))")"
    g="$GOTPID"; WHY=""
    STOPHOW=counter   # the new gateway lost the store without a STOP: from here only the counter can tell a STOP
    restart 1 put_back || stop2 "$(L "{} svarer, men {} af {} godkendte forbindelser manglede efter genstarten, og genstarten, der skulle lægge lageret tilbage, stoppede: {}" "{} answers, but {} of {} approved connections were missing after the restart, and the restart that was to put the store back stopped: {}" "${1:0:12}" "$((NCLI - n))" "$NCLI" "$WHY")"
    [ $STOPPED = 1 ] && stopped "$(L "gatewayen svarede {} med {} af {} godkendte forbindelser, før STOP'et blev set; lageret er ikke lagt tilbage, og efter genstarten er gatewayens commit ikke målt (Remote slukket efter STOP)" "the gateway answered {} with {} of {} approved connections before the STOP was seen; the store was not put back, and after the restart the gateway's commit is not measured (Remote off after STOP)" "${1:0:12}" "$n" "$NCLI")"
    wait_commit "$1" "$g" "$WAIT" || stop2 "$(L "{} svarede, men {} godkendte forbindelser manglede; lageret fra før er lagt tilbage, men efter genstarten svarer gatewayen ikke: {} - se gateway.log i {}" "{} answered, but {} approved connections were missing; the store from before was put back, but after the restart the gateway does not answer: {} - see gateway.log in {}" "${1:0:12}" "$((NCLI - n))" "$WHY" "$REMOTE_DIR")"
    n2="$(clients_after "$GOTPID")"
    after_answer "$1"
    LOGTXT="$(L "godkendte forbindelser: {} før, {} efter genstarten - lageret fra før er lagt tilbage, og efter en genstart mere: {}{}" "approved connections: {} before, {} after the restart - the store from before was put back, and after one more restart: {}{}" "$NCLI" "$n" "$n2" "$([ "$n2" -lt "$NCLI" ] && L " - stadig {} MISTET, godkend igen i panelet" " - still {} LOST, approve again in the panel" "$((NCLI - n2))")")"
  }

  # ---------- 1. before ----------
  local ON=0 OLDGW="" OLDC="" TERM_ON=0 NCLI=0 PANEL_RAN=0 WB0 now tu SILENT=""
  if remote_on "$ASK"; then
    ON=1; OLDGW="$(jf "$TMPD/hz" pid)"; OLDC="$(jf "$TMPD/hz" commit)"; NCLI="$(count_clients)"
    now=$(( $(date +%s) * 1000 )); tu="$(jf "$STATUS" terminalUntil)"; [[ "$tu" =~ ^[0-9]+$ ]] && [ "$tu" -gt "$now" ] && TERM_ON=1
  elif [ -n "$SILENT" ]; then
    stop2 "$(L "gatewayen (pid {}) kører, men /healthz svarede ikke inden for {} s - om Remote er tændt, kan ikke måles, og en opdatering kunne efterlade den slukket; intet gjort - prøv igen om lidt, eller slå Remote fra i panelet, kør opdateringen, og slå den til igen" "the gateway (pid {}) runs, but /healthz did not answer within {} s - whether Remote is on cannot be measured, and an update could leave it off; nothing done - try again in a moment, or switch Remote off in the panel, run the update, and switch it on again" "$SILENT" "$ASK")"
  fi
  [ -n "$(panel_pids)" ] && PANEL_RAN=1
  WB0="$(wb)"
  # the STOP measure's start (5., 6.): the counter and the login store that is there now. EPOK = where this update's own gateway
  # stops put the counter (one step each, measured in restart)
  local STORE="clients.json tokens.json events.json" EP0 EPOK STORE0 LOGTXT="" STOPTXT="" STOPHOW=store STOPPED=0 WHERE=""
  EP0="$(ep)"; EPOK=$EP0; STORE0="$(store_now)"
  say "$(L "Opdatering til {}" "Update to {}" "$WANT")"
  say "$(L "  før: live-mappen på {} · Remote {} · panelet {} · tavlen: {}" "  before: the live folder on {} · Remote {} · the panel {} · the whiteboard: {}" "${CUR:0:12}" "$([ $ON = 1 ] && L "tændt, gatewayen svarer {} (pid {}), {} godkendte forbindelser" "on, the gateway answers {} (pid {}), {} approved connections" "${OLDC:0:12}" "$OLDGW" "$NCLI" || L "slået fra" "off")" "$([ $PANEL_RAN = 1 ] && L kører "is running" || L "kører ikke" "is not running")" "$WB0")"

  # ---------- 2. deploy ----------
  say "1. deploy-local.sh $WANT"
  local rc NOW
  bash "$DL" "$WANT"; rc=$?
  NOW="$(git -C "$LIVE" rev-parse HEAD)"
  if [ $rc -ne 0 ]; then
    if [ "$NOW" = "$CUR" ] && [ "$CUR" != "$WANT" ]; then
      stop2 "$(L "udrulningen af {} blev afvist før skiftet (deploy-local exit {}, se ovenfor) - intet ændret, intet genstartet" "the deploy of {} was refused before the switch (deploy-local exit {}, see above) - nothing changed, nothing restarted" "${WANT:0:12}" "$rc")"
    fi
    say "$(L "2. deploy-local fejlede efter skiftet (exit {}) - vejen tilbage: deploy-local.sh --rollback" "2. deploy-local failed after the switch (exit {}) - the way back: deploy-local.sh --rollback" "$rc")"
    if ! bash "$DL" --rollback; then
      stop2 "$(L "udrulningen af {} fejlede efter skiftet, og --rollback fejlede også (se ovenfor) - intet er genstartet; kør {} --rollback igen" "the deploy of {} failed after the switch, and --rollback failed too (see above) - nothing was restarted; run {} --rollback again" "${WANT:0:12}" "$DL")"
    fi
    NOW="$(git -C "$LIVE" rev-parse HEAD)"
    line "$(L "OPDATERING RULLET TILBAGE: udrulningen af {} fejlede efter skiftet (deploy-local exit {}) - live-mappen og panelet i Programmer er tilbage på {}; intet var genstartet, så det, der kører, er uændret{} · tavlen: {}" "UPDATE ROLLED BACK: the deploy of {} failed after the switch (deploy-local exit {}) - the live folder and the panel in Applications are back on {}; nothing had been restarted, so what runs is unchanged{} · the whiteboard: {}" "${WANT:0:12}" "$rc" "${NOW:0:12}" "$([ $ON = 1 ] && remote_on && L " (gatewayen svarer stadig {})" " (the gateway still answers {})" "$(jf "$TMPD/hz" commit | cut -c1-12)")" "$(wb)")"
    exit 1
  fi
  [ "$NOW" = "$WANT" ] || stop2 "$(L "deploy-local sluttede uden fejl, men live-mappen står på {}, ikke {} - intet genstartet" "deploy-local ended without an error, but the live folder is on {}, not {} - nothing restarted" "${NOW:0:12}" "${WANT:0:12}")"

  # ---------- 3. restart, 4. check ----------
  if [ $PANEL_RAN = 0 ] && [ $ON = 0 ]; then
    line "$(L "OPDATERET, IKKE MÅLT: live-mappen og panelet i Programmer er på {}. Panelet kørte ikke, og intet er startet - åbn panelet og slå Remote til, så siger /healthz commit'en · tavlen: {}" "UPDATED, NOT MEASURED: the live folder and the panel in Applications are on {}. The panel was not running, and nothing was started - open the panel and turn Remote on, then /healthz says the commit · the whiteboard: {}" "${WANT:0:12}" "$(wb)")"
    exit 3
  fi
  say "$(L "2. genstart" "2. restart")"
  WHY=""; WHERE="$(L "live-mappen og panelet i Programmer er på {}" "the live folder and the panel in Applications are on {}" "${WANT:0:12}")"
  # the login store, right before the gateway is stopped: a copy, and the count it holds (while the same gateway still runs)
  if [ $ON = 1 ]; then
    if [ "$(gateway_pid)" = "$OLDGW" ]; then NCLI="$(count_clients)"; fi
    save_logins || say "$(L "   ingen kopi af login-lageret kunne laves - et tab kan ikke lægges tilbage" "   no copy of the login store could be made - a loss cannot be put back")"
  fi
  if ! restart $ON; then stop2 "$(L "genstarten stoppede: {} - live-mappen er på {}; vejen tilbage: {} --rollback" "the restart stopped: {} - the live folder is on {}; the way back: {} --rollback" "$WHY" "${WANT:0:12}" "$DL")"; fi
  [ $STOPPED = 1 ] && stopped "$(L "gatewayens commit: ikke målt (Remote slukket efter STOP)" "the gateway's commit: not measured (Remote off after STOP)")"
  if [ $ON = 0 ]; then
    line "$(L "OPDATERET, IKKE MÅLT: live-mappen og panelet er på {}, og panelet er genstartet. Remote var slået fra før opdateringen og er stadig slået fra - slå Remote til i panelet, så siger /healthz commit'en · tavlen: {}" "UPDATED, NOT MEASURED: the live folder and the panel are on {}, and the panel was restarted. Remote was off before the update and is still off - turn Remote on in the panel, then /healthz says the commit · the whiteboard: {}" "${WANT:0:12}" "$(wb)")"
    exit 3
  fi
  local TERMTXT=""
  [ $TERM_ON = 1 ] && TERMTXT="$(L " · terminaladgang er slået fra efter genstarten - slå den til med Touch ID, hvis du skal bruge den" " · terminal access is off after the restart - turn it on with Touch ID if you need it")"
  say "$(L "3. venter på /healthz med commit {} (højst {} s)" "3. waiting for /healthz with commit {} (at most {} s)" "${WANT:0:12}" "$WAIT")"
  if wait_commit "$WANT" "$OLDGW" "$WAIT"; then
    secure_logins "$WANT" "$(clients_after "$GOTPID")"
    line "$(L "OPDATERING OK: gatewayen svarer {} (før {}), og Remote er tændt igen · {}{} · tavlen: {}" "UPDATE OK: the gateway answers {} (before {}), and Remote is on again · {}{} · the whiteboard: {}" "${WANT:0:12}" "${OLDC:0:12}" "$LOGTXT" "$TERMTXT" "$(wb)")"
    exit 0
  fi
  local FAIL="$WHY" NEWGW
  NEWGW="$(gateway_pid)"
  say "$(L "4. {} - vejen tilbage: deploy-local.sh --rollback, og genstart igen" "4. {} - the way back: deploy-local.sh --rollback, and a restart again" "$FAIL")"
  if ! bash "$DL" --rollback; then
    stop2 "$(L "{} svarede ikke rigtigt ({}), og --rollback fejlede (se ovenfor) - kør {} --rollback igen" "{} did not answer correctly ({}), and --rollback failed (see above) - run {} --rollback again" "${WANT:0:12}" "$FAIL" "$DL")"
  fi
  local BACK; BACK="$(git -C "$LIVE" rev-parse HEAD)"
  WHERE="$(L "{} svarede ikke rigtigt ({}), og live-mappen og panelet i Programmer er rullet tilbage til {}" "{} did not answer correctly ({}), and the live folder and the panel in Applications are rolled back to {}" "${WANT:0:12}" "$FAIL" "${BACK:0:12}")"
  if ! restart 1; then stop2 "$(L "{} svarede ikke rigtigt ({}); live-mappen er rullet tilbage til {}, men genstarten stoppede: {}" "{} did not answer correctly ({}); the live folder is rolled back to {}, but the restart stopped: {}" "${WANT:0:12}" "$FAIL" "${BACK:0:12}" "$WHY")"; fi
  [ $STOPPED = 1 ] && stopped "$(L "gatewayens commit: ikke målt (Remote slukket efter STOP)" "the gateway's commit: not measured (Remote off after STOP)")"
  if wait_commit "$BACK" "$NEWGW" "$WAIT"; then
    secure_logins "$BACK" "$(clients_after "$GOTPID")"
    line "$(L "OPDATERING RULLET TILBAGE: {} svarede ikke rigtigt ({}) - rullet tilbage til {}, og gatewayen svarer {} igen med Remote tændt · {}{} · tavlen: {}" "UPDATE ROLLED BACK: {} did not answer correctly ({}) - rolled back to {}, and the gateway answers {} again with Remote on · {}{} · the whiteboard: {}" "${WANT:0:12}" "$FAIL" "${BACK:0:12}" "${BACK:0:12}" "$LOGTXT" "$TERMTXT" "$(wb)")"
    exit 1
  fi
  stop2 "$(L "{} svarede ikke rigtigt ({}); live-mappen er rullet tilbage til {}, men heller ikke den svarer: {} - se gateway.log i {}" "{} did not answer correctly ({}); the live folder is rolled back to {}, but that one does not answer either: {} - see gateway.log in {}" "${WANT:0:12}" "$FAIL" "${BACK:0:12}" "$WHY" "$REMOTE_DIR")"
}
main "$@"
exit $?
