#!/bin/bash
# Computer MCP Remote - put a tested commit into the live install on this Mac, with a way back.
#
#   deploy-local.sh <commit> [--dry-run]       back up, switch the live folder to <commit>, build
#   deploy-local.sh --rollback [--dry-run]     back to the commit before the last deploy (and its panel)
#
# B1 (Diff -> Staging -> Prod): a deploy goes only to a commit with a GREEN staging receipt for exactly that SHA, written by
# mcp-server/remote/staging.sh, whose base is the commit the live folder is on now and whose diff (sha256 of the full diff
# base..target, computed again here) is the one staging measured. Without it: STOP before anything changes. --rollback is the
# way back and never needs one (nor does --after-switch, the second half of a deploy that already passed this gate).
# THREAT MODEL (the coordinator's decision, 21/11): the gate catches accidents - a deploy without staging, of another commit or
# diff than staging measured, or after tests that failed. It is a process guard, not a wall: the receipt is NOT signed, and
# the receipt, the suite record and the deploy history can be written by anything that runs as the owner. Deliberate forgery is a
# known limit, not a bug to patch.
#
# It never starts, stops or restarts anything: the running panel and gateway keep their code in memory
# until the owner quits and reopens the panel. It refuses to run over uncommitted changes in the live folder
# (another agent's work), and it keeps: the previous commit (deploy-history.log), a copy of the state
# (credentials stay encrypted/hashed inside it), and the previous app as "Computer MCP Remote.app.previous".
# The panel is then put in Applications (/Applications, the owner 19/11): macOS ties Accessibility and Screen Recording to the app,
# and the copy there is the one that runs and the one System Settings lists. A rollback puts the previous panel there.
#
# review r1 middel 1 (19/11): steps 1-3 run with THIS script; once the live folder is on the target, steps 4-7 run with the
# TARGET's own deploy-local.sh (`--after-switch`), so a deploy always builds and installs the new way - also when the old
# script in the live folder is the one that was started. A target whose script does not know --after-switch (older than r1,
# e.g. a rollback to 1ed4e4f) is finished by this script. The way back is always the live folder's own script.
set -euo pipefail
LIVE="${CMCP_LIVE:-$HOME/computer-mcp-remote}"
STATE="${CMCP_STATE_ROOT:-$HOME/.local/state/computer-mcp}"
APPS="${CMCP_APPS_DIR:-/Applications}"   # a test points this at a temp folder; live it is always /Applications
BUILT="$LIVE/remote-panel/build/Computer MCP Remote.app"
INSTALLED="$APPS/Computer MCP Remote.app"
HIST="$STATE/remote/deploy-history.log"
LIVE_SCRIPT="$LIVE/mcp-server/remote/deploy-local.sh"   # the way back: never a worktree's or a pipe's copy of this script
RECEIPTS="${CMCP_STAGING_RECEIPTS:-$STATE/staging}"     # B1: staging.sh writes <full sha>.json here (the same default)
DRY=0; TARGET=""; MODE=deploy; AFTER=0
for a in "$@"; do case "$a" in --dry-run) DRY=1 ;; --rollback) MODE=rollback ;; --after-switch) AFTER=1 ;; *) TARGET="$a" ;; esac; done
run() { if [ $DRY = 1 ]; then echo "  [dry-run] $*"; else echo "  $*"; eval "$@"; fi; }
die() { echo "STOP: $*" >&2; exit 1; }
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

[ -d "$LIVE/.git" ] || [ -f "$LIVE/.git" ] || die "$LIVE is not a git checkout"
CUR="$(git -C "$LIVE" rev-parse HEAD)"
DIRTY="$(git -C "$LIVE" status --porcelain)"
[ -z "$DIRTY" ] || die "the live folder has uncommitted changes (another agent's work?) - nothing done:
$DIRTY"
# checked before anything changes: a deploy that cannot put the panel in Applications stops here, not after the switch
[ -d "$APPS" ] && [ -w "$APPS" ] || die "$APPS is not a folder this user can write to - the panel could not be put in $(L Programmer Applications); nothing done"

SWITCHED=0   # did THIS deploy move the live folder (then a failure after it says: --rollback)
RESUME=0     # was the live folder already on the target (a resumed run: a failure still says the way on - review r2 L2)
SWAPPED=0    # is the target's panel already in Applications (then a failure must not say «unchanged» - review r2 M1)
# the script a way-on text names: the live one, unless the target's own script is older than r1 (no step 6) - then the
# script that runs now, read from git (review r2 M2: «--rollback again» with 1ed4e4f's script left the new panel in Applications)
WAYON="$LIVE_SCRIPT"
if [ $AFTER = 1 ]; then
  # started by deploy-local.sh itself, right after it switched the live folder to the target
  [ $DRY = 0 ] || die "--after-switch is never a dry run"
  [ -n "${CMCP_DEPLOY_FROM:-}" ] && [ -n "${CMCP_DEPLOY_TARGET:-}" ] || die "--after-switch is only started by deploy-local.sh itself"
  [ "$CUR" = "$CMCP_DEPLOY_TARGET" ] || die "the live folder is on $CUR, not on $CMCP_DEPLOY_TARGET - nothing more done. Way back: $LIVE_SCRIPT --rollback"
  TARGET="$CUR"; CUR="$CMCP_DEPLOY_FROM"; BK="${CMCP_DEPLOY_BK:-}"
  if [ "$CUR" = "$TARGET" ]; then RESUME=1; else SWITCHED=1; fi
  echo "   steps 4-7 with the script of $TARGET: $LIVE_SCRIPT"
elif [ $MODE = rollback ]; then
  [ -f "$HIST" ] || die "no deploy history - nothing to roll back to"
  TARGET="$(tail -1 "$HIST" | awk '{print $3}')"
  echo "Rollback: $CUR -> $TARGET (from $HIST)"
  # review S2 (21/11): only to a commit that has stood live - a deploy target in an earlier line of the history, or what the live
  # folder was on before the first deploy in it. (The history is a file the owner's processes can write: a process guard, not a wall.)
  [[ "$TARGET" =~ ^[0-9a-f]{40}$ ]] || die "the rollback target in $HIST is not a commit sha (${TARGET:-empty}) - nothing done"
  # ...and the last line was written by a deploy: every deploy backs up the state under the same time stamp as its history line
  LASTTS="$(tail -1 "$HIST" | awk '{print $1}')"
  [ -f "$STATE/backups/remote-state-$LASTTS.tgz" ] || die "the last line in $HIST ($LASTTS) has no state backup from its deploy ($STATE/backups/remote-state-$LASTTS.tgz) - it was not written by deploy-local.sh. Nothing done"
  # (read into a variable first: `| grep -q` under pipefail can fail on a match - grep stops reading, sed gets SIGPIPE)
  LIVEBEFORE="$( { sed '$d' "$HIST" | awk '{print $2}'; head -1 "$HIST" | awk '{print $3}'; } )"
  if ! case $'\n'"$LIVEBEFORE"$'\n' in *$'\n'"$TARGET"$'\n'*) true ;; *) false ;; esac; then
    die "the rollback target $TARGET has never stood live according to $HIST (no earlier deploy went to it) - nothing done. A deploy to it needs a staging receipt: staging.sh $TARGET"
  fi
else
  [ -n "$TARGET" ] || die "usage: deploy-local.sh <commit> [--dry-run] | --rollback [--dry-run]"
  git -C "$LIVE" cat-file -e "$TARGET^{commit}" 2>/dev/null || die "commit $TARGET is not in the repository"
  TARGET="$(git -C "$LIVE" rev-parse "$TARGET^{commit}")"   # review S4: an annotated tag is the commit it names
  echo "Deploy: $CUR -> $TARGET"
fi

# B1: the full diff a receipt names, made exactly as staging.sh makes it (canon_diff is byte-identical in both scripts -
# test/remote-staging.mjs checks it): every option that a config could change is given, so two checkouts of the same
# repository give the same bytes for the same two commits.
canon_diff() {   # <repo> <base> <target> <out-file>
  git -C "$1" -c core.quotepath=false -c diff.noprefix=false -c diff.mnemonicPrefix=false -c diff.relative=false \
    diff --no-color --no-ext-diff --no-textconv --full-index --binary --no-renames --diff-algorithm=myers --indent-heuristic \
    --inter-hunk-context=0 -U3 --submodule=short --src-prefix=a/ --dst-prefix=b/ -O/dev/null "$2" "$3" -- > "$4"
}
sha256_of() { shasum -a 256 "$1" | awk '{print $1}'; }
json_field() { /usr/bin/plutil -extract "$2" raw -o - "$1" 2>/dev/null || true; }   # <file> <key.path>; empty when missing
json_typed() { /usr/bin/plutil -extract "$2" raw -expect "$3" -o - "$1" 2>/dev/null || echo "<not $3>"; }   # <file> <key> <type>
# A green receipt for exactly $TARGET, made against $1 (the base it must name; empty = a resumed run on the target: any base,
# but its diff must still be the one the receipt names). Anything else: STOP - before the backup, the history or the checkout.
staging_gate() {
  local want_base="$1" rf="$RECEIPTS/$TARGET.json" base dsha tmpd now
  [ -f "$rf" ] || die "no staging receipt for $TARGET (looked for $rf) - nothing done. First: mcp-server/remote/staging.sh $TARGET"
  echo "Staging receipt for $TARGET: $rf"
  echo "  NOT signed: anything running as you can write a receipt - this is a process guard$(L " (procesværn, ikke en mur)" ", not a wall"), it shows what staging measured, not who wrote it"
  # review S1 (21/11): a receipt is a plain file, not a symlink; its fields have their types; it ran tests; and the suite record
  # beside it (written by staging.sh) is the one it names by sha256 and says the same. The receipt is NOT signed - anything
  # running as the owner can write one; this binds it to a staging run's own record and shows it, it does not prove who wrote it.
  [ ! -L "$rf" ] || die "$rf is a symlink - a staging receipt is a plain file. Nothing done"
  [ "$(json_typed "$rf" v integer)" = 1 ] && [ "$(json_typed "$rf" sha string)" = "$TARGET" ] || die "$rf is not a staging receipt for $TARGET - nothing done"
  local total failed passed skipped sfile ssha
  total="$(json_typed "$rf" suite.total integer)"; failed="$(json_typed "$rf" suite.failed integer)"; passed="$(json_typed "$rf" suite.passed integer)"
  skipped="$(json_typed "$rf" suite.skipped integer)"; [[ "$skipped" =~ ^[0-9]+$ ]] || skipped=0
  [ "$(json_typed "$rf" green bool)" = true ] && [ "$failed" = 0 ] || die "the staging receipt for $TARGET is not green - nothing done"
  # review F2 (21/11): every test that ran passed - none failed, at least one passed (a receipt where all were skipped proves
  # nothing), the rest skipped by name - and the live-like run on the test ports was green
  [[ "$total" =~ ^[0-9]+$ ]] && [[ "$passed" =~ ^[0-9]+$ ]] && [ "$total" -gt 0 ] && [ "$passed" -gt 0 ] && [ $((passed + skipped)) -eq "$total" ] \
    || die "the staging receipt for $TARGET ran no tests, or not all of them passed (total ${total}, passed ${passed}, skipped ${skipped}) - nothing done"
  [ "$(json_typed "$rf" liveLike.ok bool)" = true ] || die "the staging receipt for $TARGET does not say the live-like run was green (liveLike.ok is $(json_typed "$rf" liveLike.ok bool)) - nothing done"
  sfile="$(json_typed "$rf" suite.file string)"; ssha="$(json_typed "$rf" suite.sha256 string)"
  [ -f "$sfile" ] && [ ! -L "$sfile" ] || die "the suite record the receipt names ($sfile) is not there (or is a symlink) - run staging.sh $TARGET again. Nothing done"
  [ "$(sha256_of "$sfile")" = "$ssha" ] || die "the suite record $sfile is not the one the receipt names (sha256) - nothing done"
  [ "$(json_typed "$sfile" total integer)" = "$total" ] && [ "$(json_typed "$sfile" failed integer)" = 0 ] && [ "$(json_typed "$sfile" passed integer)" = "$passed" ] \
    || die "the suite record $sfile does not say what the receipt says - nothing done"
  echo "Staging receipt $rf:"
  echo "  made $(json_field "$rf" at) · $passed of $total tests passed, $skipped skipped (a skip proves nothing) · live-like run: $(json_field "$rf" liveLike.ok)"
  if [ "$skipped" -gt 0 ]; then
    local i=0 names="" f
    while [ $i -lt "$total" ]; do
      [ "$(json_field "$rf" "suite.list.$i.outcome")" = skipped ] && { f="$(json_field "$rf" "suite.list.$i.file")"; names="$names ${f:-?}"; }
      i=$((i + 1))
    done
    echo "  SKIPPED (not measured):${names:- (the receipt does not name them)}"
  fi
  echo "  left out of the suite: $(/usr/bin/plutil -extract suite.leftOut json -o - "$rf" 2>/dev/null | tr -d '\n' | sed -E 's/"why":"[^"]*"//g; s/[{}"]//g; s/file://g; s/,,*/, /g' | cut -c1-400)"
  # 25/11 (release review R3): tests that need an installed whiteboard do not run without one and are not in the count above
  # (a receipt from before this has no such list: plutil says so with exit 1, which must not end the script under pipefail)
  local unm; unm="$( { /usr/bin/plutil -extract suite.unmeasured json -o - "$rf" 2>/dev/null || true; } | tr -d '\n' | sed -E 's/"why" *: *"[^"]*"//g; s/[][{}"]//g; s/file *: *//g; s/ *, *,*/, /g; s/^[ ,]*//; s/[ ,]*$//' | cut -c1-400)"
  [ -z "$unm" ] || echo "  NOT MEASURED (these need an installed whiteboard and did not run): $unm"
  echo "  suite record: $sfile (sha256 ${ssha:0:16}…) · logs: $(json_field "$rf" suite.logs)"
  base="$(json_field "$rf" base)"; dsha="$(json_field "$rf" diffSha256)"
  if [ -n "$want_base" ] && [ "$base" != "$want_base" ]; then
    die "the staging receipt for $TARGET was made against ${base:-?}, but the live folder is on $want_base: its diff is not this deploy's. Run staging.sh $TARGET again - nothing done"
  fi
  git -C "$LIVE" cat-file -e "$base^{commit}" 2>/dev/null || die "the staging receipt's base ${base:-?} is not a commit in $LIVE - nothing done"
  tmpd="$(mktemp -d "${TMPDIR:-/tmp}/cmcp-gate-XXXXXX")"
  canon_diff "$LIVE" "$base" "$TARGET" "$tmpd/d" || { rm -rf "$tmpd"; die "could not make the diff $base..$TARGET - nothing done"; }
  now="$(sha256_of "$tmpd/d")"; rm -rf "$tmpd"
  [ -n "$dsha" ] && [ "$now" = "$dsha" ] || die "the diff $base..$TARGET is not the one staging measured (sha256 now $now, in the receipt ${dsha:-none}) - nothing done"
  echo "Staging receipt: green for $TARGET, against $base, diff sha256 $now ($rf)"
}
if [ $AFTER = 0 ] && [ $MODE = deploy ]; then
  if [ "$CUR" = "$TARGET" ]; then staging_gate ""; else staging_gate "$CUR"; fi
fi
# Review L3 (21/11): git's login for github.com may go through this folder's skubport-helper (the owner's install line). A target
# without it would leave every fetch and push to GitHub without a login: stop first, and say how to take the gate out.
# review F4/F5 (21/11): every helper line git reads (system, global, the live folder's own; included files too) - credential.helper
# without a URL, gist.github.com or any other host - not only credential.https://github.com.helper.
GHHELPER="$(git -C "$LIVE" config --get-regexp '^credential\..*helper$' 2>/dev/null || true)"
GATEKEYS=""; while IFS= read -r l; do case "$l" in *skubport-helper*) GATEKEYS="$GATEKEYS ${l%% *}" ;; esac; done <<< "$GHHELPER"
if [ $AFTER = 0 ] && [ -n "$GATEKEYS" ] && ! git -C "$LIVE" cat-file -e "$TARGET:mcp-server/remote/skubport-helper" 2>/dev/null; then
  die "git's login goes through skubport-helper (${GATEKEYS# }), and $TARGET does not have it - GitHub would get no login. First take the gate out: for u in https://github.com https://gist.github.com; do git config --global --replace-all \"credential.\$u.helper\" '!/opt/homebrew/bin/gh auth git-credential' 'skubport-helper|^!/opt/homebrew/bin/gh auth git-credential\$'; done - and remove skubport-helper from any other of these lines. Nothing done"
fi

if [ $AFTER = 0 ]; then
  RESUME=0
  if [ "$CUR" = "$TARGET" ]; then echo "Already on $TARGET - finishing the install and build steps only."; RESUME=1; fi
  TS="$(date +%Y%m%d-%H%M%S)"
  BK="$STATE/backups/remote-state-$TS.tgz"
  if [ $RESUME = 0 ]; then
    echo "1. Back up the state (encrypted credentials, queue, boards) -> $BK"
    run "mkdir -p '$STATE/backups' && chmod 700 '$STATE/backups'"
    run "tar -czf '$BK' -C '$STATE' remote whiteboard 2>/dev/null || tar -czf '$BK' -C '$STATE' remote"
    run "chmod 600 '$BK'"
    echo "2. Record the way back"
    [ $MODE = deploy ] && run "echo \"$TS $TARGET $CUR\" >> '$HIST'" || run "echo \"$TS rollback-to $TARGET from $CUR\" >> '$HIST.rollbacks'"
    echo "3. Switch the live folder"
    # 25/11 (release review R3): a build.sh from before the helper fix takes a helper that is already built as it stands. Going
    # back to such a commit, it put THIS commit's helper inside the older panel, exit 0, without a word. When helper/ differs
    # between the two commits, the built helper is moved aside (kept beside itself), so the target's build makes its own.
    HELPER_BUILT="$LIVE/helper/.build/release/cmcp-helper"
    if [ -e "$HELPER_BUILT" ] && ! git -C "$LIVE" diff --quiet "$CUR" "$TARGET" -- helper 2>/dev/null; then
      echo "   helper/ differs between ${CUR:0:12} and ${TARGET:0:12}: the built helper is moved aside, the target builds its own"
      run "mv -f '$HELPER_BUILT' '$HELPER_BUILT.from-${CUR:0:12}'"
    fi
    run "git -C '$LIVE' checkout -q --detach $TARGET"
    SWITCHED=1
  else
    BK=""
  fi
  # the target's own script takes over from here (read from git, so a dry run can say it too)
  NEXT="$(git -C "$LIVE" show "$TARGET:mcp-server/remote/deploy-local.sh" 2>/dev/null || true)"
  # R3 B1 (8/12-2026): the way back to a target whose step 4 has no same_deps (fe76cdc and older) ran that script's `npm ci` for
  # a lock file that differs only in the package's own version line - and, back to a commit with whiteboard/, an `npm ci` and a
  # web build of the bundled board too. `npm ci` empties node_modules first, so without the network the way back left no
  # packages for a gateway of either version (measured 8/12: `npm ci --offline` in fe76cdc's mcp-server and whiteboard, exit 1
  # ENOTCACHED both). A rollback to such a target runs steps 4-7 with THIS script: same_deps, and no install or build of the
  # bundled board while the whiteboard runs a valid release (WBREL below).
  OWNSTEPS=0
  # (matched at the start of a line: the definition itself, not this test for it, which a copy of this script also carries)
  if [ $MODE = rollback ]; then case "$NEXT" in *$'\n''same_deps() {'*) ;; *) OWNSTEPS=1 ;; esac; fi
  case "$OWNSTEPS$NEXT" in
    0*'--after-switch) AFTER=1'*)
      echo "   steps 4-7 run with the script of $TARGET: $LIVE_SCRIPT --after-switch"
      if [ $DRY = 1 ]; then
        echo "  [dry-run] exec /bin/bash '$LIVE_SCRIPT' --after-switch   (shown below with this script's steps 4-7)"
      else
        export CMCP_DEPLOY_FROM="$CUR" CMCP_DEPLOY_TARGET="$TARGET" CMCP_DEPLOY_BK="$BK"
        if [ $MODE = rollback ]; then exec /bin/bash "$LIVE_SCRIPT" --after-switch --rollback; fi
        exec /bin/bash "$LIVE_SCRIPT" --after-switch
      fi ;;
    *) case "$NEXT" in
         *'--after-switch) AFTER=1'*) echo "   $TARGET's own deploy-local.sh has no same_deps (its step 4 would empty node_modules for a lock file that differs only in the version line): this script runs steps 4-7" ;;
         *) echo "   $TARGET's own deploy-local.sh does not take over (older than r1): this script runs steps 4-7" ;;
       esac
       if [ $OWNSTEPS = 1 ]; then MARK=$'\n''same_deps() {'; else MARK='--after-switch) AFTER=1'; fi
       # a way-on text must not name the target's old script (no step 6; in a rollback: no same_deps). It names a script that
       # has it, read from git: the commit the live folder came from, else the two in the last history line (a resumed run: CUR
       # is the old target itself). None of them (a worktree's script started on old commits): the started file itself
       if [ -f "$0" ] && [ "$0" != "$LIVE_SCRIPT" ]; then WAYON="bash '$0'"; fi
       for c in "$CUR" $( { tail -1 "$HIST" 2>/dev/null || true; } | awk '{print $2, $3}'); do
         OWN="$(git -C "$LIVE" show "$c:mcp-server/remote/deploy-local.sh" 2>/dev/null || true)"
         case "$OWN" in *"$MARK"*) WAYON="bash <(git -C '$LIVE' show $c:mcp-server/remote/deploy-local.sh)"; break ;; esac
       done ;;
  esac
fi

# delta-review lav B: a step after the switch that fails (dependencies, build, swap, quick check) says the way on, like
# failed6. An EXIT trap, not ERR: macOS' bash 3.2 does not run an ERR trap for a failure inside run's eval (measured 19/11).
# exec (the hand-over above) does not run it; failed6 says the way on itself (TOLD=1).
# review r2: says what is in Applications (M1 swapped, L4 none), names a script with step 6 (M2), also in a resumed run (L2),
# and never changes the exit code (L1: set +e, echo || true)
TOLD=0
after_switch_exit() {
  local rc=$? panel
  set +e
  if [ $rc -ne 0 ] && [ $DRY = 0 ] && [ $TOLD = 0 ] && { [ $SWITCHED = 1 ] || [ $RESUME = 1 ]; }; then
    if [ $SWAPPED = 1 ]; then panel="its panel IS in $APPS (the one before is gone)"
    elif [ -e "$INSTALLED" ]; then panel="the panel in $APPS is unchanged"
    else panel="there is NO panel in $APPS now (the next run puts the hidden copy back first)"; fi
    if [ $SWAPPED = 1 ] && [ $MODE = rollback ]; then echo "the quick check failed - the live folder is back on $TARGET and $panel" >&2 || true
    elif [ $SWAPPED = 1 ]; then echo "the quick check failed - the live folder is on $TARGET and $panel: to go back, run $WAYON --rollback" >&2 || true
    elif [ $MODE = rollback ]; then echo "a step after the switch failed - the live folder is back on $TARGET, $panel: run $WAYON --rollback again to finish (it resumes at the build)" >&2 || true
    else echo "a step after the switch failed - the live folder is on $TARGET, $panel: run $WAYON $TARGET again to finish, or $WAYON --rollback" >&2 || true; fi
  fi
  return 0
}
trap after_switch_exit EXIT
echo "4. Dependencies (where the lock file changed, or anything is missing - 8/11: a cleanup job had deleted them)"
# 25/11 (release review R3): every release changes the package's OWN version line in the lock file, and `npm ci` first empties
# node_modules - so a fetch that failed left the folder without packages, for a change that needed none. The two commits' lock
# files are compared without that line (the root's «version», twice); any other difference, or a file that cannot be read, installs.
same_deps() {
  node -e '
    const { execFileSync } = require("child_process");
    const [live, a, b, f] = process.argv.slice(1);
    const lock = (c) => { const j = JSON.parse(execFileSync("git", ["-C", live, "show", c + ":" + f], { encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "ignore"] }));
      delete j.version; if (j.packages && j.packages[""]) delete j.packages[""].version; return JSON.stringify(j); };
    process.exit(lock(a) === lock(b) ? 0 : 1);' "$LIVE" "$CUR" "$TARGET" "$1/package-lock.json" 2>/dev/null
}
# R3 B1 (8/12-2026): back to a commit with whiteboard/ whose starter runs the War Room release in <warroom>/current when it is
# valid (whiteboard/server/main.js, chooseRelease), the bundled board is not what runs - and its `npm ci` was the step of the
# way back that needs the network. wb_release prints the release's sha when it is valid by the starter's own rule: SHA is 40
# hex, the first line of ROEGTEST_OK is that SHA, and the release has its service (service.js, else main.js) and its own ws and
# @tldraw/sync-core. CMCP_WARROOM_BASE as in the starter (a test points it elsewhere).
wb_release() {
  local rel sha ok entry
  rel="$(cd "${CMCP_WARROOM_BASE:-$HOME/.local/share/warroom}/current" 2>/dev/null && pwd -P)" || return 1
  sha="$(cat "$rel/SHA" 2>/dev/null || true)"; sha="${sha#"${sha%%[![:space:]]*}"}"; sha="${sha%"${sha##*[![:space:]]}"}"
  ok="$(head -1 "$rel/ROEGTEST_OK" 2>/dev/null || true)"; ok="${ok#"${ok%%[![:space:]]*}"}"; ok="${ok%"${ok##*[![:space:]]}"}"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] && [ "$ok" = "$sha" ] || return 1
  entry="$rel/whiteboard/server/service.js"; [ -e "$entry" ] || entry="$rel/whiteboard/server/main.js"
  [ -e "$entry" ] && [ -e "$rel/whiteboard/node_modules/ws" ] && [ -e "$rel/whiteboard/node_modules/@tldraw/sync-core" ] || return 1
  echo "$sha"
}
WBREL=""   # a rollback whose target's board runs a valid release: that release's sha (then no npm ci and no web build of whiteboard/)
if [ $MODE = rollback ] && git -C "$LIVE" cat-file -e "$TARGET:whiteboard/package.json" 2>/dev/null; then
  case "$(git -C "$LIVE" show "$TARGET:whiteboard/server/main.js" 2>/dev/null || true)" in
    *'export function chooseRelease('*) WBREL="$(wb_release || true)" ;;
  esac
fi
for d in mcp-server whiteboard; do
  [ -f "$LIVE/$d/package-lock.json" ] || continue
  if [ $d = whiteboard ] && [ -n "$WBREL" ]; then echo "   whiteboard: it runs the release in current (${WBREL:0:12}), not the bundled board - no npm ci"; continue; fi
  if [ $DRY = 1 ] || ! same_deps "$d" || ! (cd "$LIVE/$d" && npm ls --depth=0 >/dev/null 2>&1); then
    run "(cd '$LIVE/$d' && npm ci --no-audit --no-fund >/dev/null)"
  fi
done
echo "5. Build the whiteboard app and the panel (the old panel is kept as .previous)"
# (#1200) a commit without a whiteboard/ folder (the whiteboard is installed separately) has no web build: said, not tried.
# Asked of the TARGET commit, not of the folder as it stands, so a dry run says what the real run does.
if [ -n "$WBREL" ]; then
  echo "   whiteboard: it runs the release in current (${WBREL:0:12}) - the bundled board is not built (it runs only if that release stops being valid)"
elif git -C "$LIVE" cat-file -e "$TARGET:whiteboard/package.json" 2>/dev/null; then
run "(cd '$LIVE/whiteboard' && npm run build >/dev/null)"
else echo "   whiteboard: not included in $TARGET (no whiteboard/ folder) - no web build"; fi
# r1: which commit built the app in build/ and the one in .previous (gitignored, next to them). A resumed deploy rebuilds,
# and build.sh then keeps THAT commit's panel as .previous - a rollback used to put it in Programmer. Now .previous is used
# only when it is recorded as the rollback target's; otherwise the target is built from its source. No record (deploys
# before r1): the app in build/ is taken to be the commit the live folder was on before this switch (VURDERET).
REC="$LIVE/remote-panel/build/.app-commit"
if [ $MODE = rollback ] && [ -d "$BUILT.previous" ] && [ "$(cat "$REC.previous" 2>/dev/null || true)" = "$TARGET" ]; then
  run "rm -rf '$BUILT.failed' && mv '$BUILT' '$BUILT.failed' && mv '$BUILT.previous' '$BUILT'"
  run "echo $TARGET > '$REC' && echo unknown > '$REC.previous'"
else
  if [ $MODE = rollback ]; then echo "   build/.previous is not recorded as $TARGET's panel - building $TARGET from its source instead"; fi
  BEFORE="$(cat "$REC" 2>/dev/null || true)"
  if [ -z "$BEFORE" ]; then if [ $SWITCHED = 1 ]; then BEFORE="$CUR"; else BEFORE=unknown; fi; fi
  run "'$LIVE/remote-panel/build.sh' >/dev/null"
  run "mkdir -p '$LIVE/remote-panel/build' && echo $TARGET > '$REC' && echo $BEFORE > '$REC.previous'"
fi

echo "6. Put the panel in $(L Programmer Applications): $INSTALLED (the one there is replaced)"
# copied aside under a hidden name, checked (signature + byte-identical to the build, every file), then swapped in
NEWAPP="$APPS/.Computer MCP Remote.app.new-$$"; OLDAPP="$APPS/.Computer MCP Remote.app.replaced-$$"
# r1 lav 5: what an interrupted run left behind. Died between the two renames: no panel in Applications - its old copy goes
# back first (so a failure below still leaves a panel there). Then every hidden copy goes (they carry the panel's bundle id).
leftovers() {
  local f last=""
  for f in "$APPS"/.Computer\ MCP\ Remote.app.replaced-*; do
    [ -e "$f" ] || continue
    if [ -z "$last" ] || [ "$f" -nt "$last" ]; then last="$f"; fi
  done
  if [ ! -e "$INSTALLED" ] && [ -n "$last" ]; then echo "  an interrupted run left no panel in $APPS - its previous copy goes back first"; mv "$last" "$INSTALLED"; fi
  for f in "$APPS"/.Computer\ MCP\ Remote.app.new-* "$APPS"/.Computer\ MCP\ Remote.app.replaced-*; do
    if [ -e "$f" ]; then rm -rf "$f"; fi
  done
}
failed6() {
  TOLD=1; rm -rf "$NEWAPP"
  echo "the copy in $APPS does not verify - the panel there is unchanged" >&2
  if [ $SWITCHED = 1 ] && [ $MODE = deploy ]; then echo "the live folder is already on $TARGET: to go back, run $WAYON --rollback" >&2
  elif [ $MODE = rollback ]; then echo "the live folder is back on $TARGET: run $WAYON --rollback again to finish (it resumes at the build)" >&2
  else echo "the live folder is on $TARGET: run $WAYON $TARGET again to finish, or $WAYON --rollback" >&2; fi
  exit 1
}
# the two renames in one go: the old panel aside, the new one in - the only moment without a panel in Applications is the
# time between two rename() calls in the same folder (the copying and checking happened before, under the hidden name)
swap_in() {
  if [ -e "$INSTALLED" ]; then
    mv "$INSTALLED" "$OLDAPP" || { rm -rf "$NEWAPP"; echo "the old panel in $APPS could not be moved aside - it is unchanged" >&2; exit 1; }
    mv "$NEWAPP" "$INSTALLED" || { mv "$OLDAPP" "$INSTALLED"; echo "the new panel could not be put in $APPS - the old one is back" >&2; exit 1; }
  else
    mv "$NEWAPP" "$INSTALLED" || { echo "the new panel could not be put in $APPS" >&2; exit 1; }
  fi
  SWAPPED=1
  rm -rf "$OLDAPP"
}
if [ $DRY = 1 ]; then echo "  [dry-run] leftovers: hidden .new-*/.replaced-* copies in $APPS are removed (a lost panel is put back first)"
else leftovers; fi
run "rm -rf '$NEWAPP' && ditto '$BUILT' '$NEWAPP'"
run "codesign --verify --strict '$NEWAPP' && diff -rq '$BUILT' '$NEWAPP' >/dev/null || failed6"
run "swap_in"
echo "7. Quick check of the code now in place (no screen, no network)"
if [ -f "$LIVE/test/remote-robust.mjs" ]; then run "(cd '$LIVE' && node --no-warnings test/remote-robust.mjs | tail -1)"
else run "(cd '$LIVE' && for f in mcp-server/remote/*.js; do node --check \"\$f\" || exit 1; done && echo 'syntax ok (older version without remote-robust.mjs)')"; fi
echo
echo "Done$([ $DRY = 1 ] && echo ' (dry run - nothing changed)'). The panel that is open now still runs the old code."
echo "Next (the owner): quit Computer MCP Remote (close its window) and open it from $APPS (\"$INSTALLED\")."
echo "Way back: $LIVE_SCRIPT --rollback   (state copy: ${BK:-none in this run})"
