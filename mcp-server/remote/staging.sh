#!/bin/bash
# Computer MCP Remote - Staging (B1: Diff -> Staging -> Prod, masterplan v7 A16-A19).
#
#   staging.sh <commit> [--keep]
#
# 1. A FROZEN copy of <commit>: its own clone (git clone --shared: it reads this repository's objects, it never writes in it -
#    no worktree is added), checked out detached on the commit, clean - and checked again after the suite: still on the
#    commit, still clean. node_modules are cloned from a checkout with a byte-identical package-lock.json (cp -c), or
#    installed with npm ci. Its own state folders; never ~/.local/state, the live folder, /Applications or the warroom.
# 2. The whole suite of that copy (staging-run.mjs suite): every test/remote-*, rv-* and whiteboard* test except the live
#    ones (*-live.mjs, or a first line «// LIVE») and the browser test (listed, with why). Each test's full log is kept.
#    A candidate that still has a whiteboard/ folder gets its web build first, as deploy-local.sh makes it; a candidate
#    without one (#1200: the whiteboard is installed separately) has nothing to build - «whiteboard: not included».
# 3. A live-like run on the test ports 47396 (the board) and 47397 (the gateway): the gateway and the whiteboard starter start
#    from the copy, the gateway's /healthz says <commit>, and an MCP client gets its calls answered through OAuth
#    (staging-run.mjs probe). The whiteboard itself comes from a release (a copy) - or is not measured, and the record says so.
# 4. The full diff against what runs live - MEASURED: git HEAD of the live folder (read only), then git diff live..<commit> in
#    the copy, made exactly as deploy-local.sh makes it again (canon_diff) - as a .diff file and a table file.
# 5. Only when ALL of it is green: a receipt <full sha>.json with the sha256 of that diff. deploy-local.sh deploys nothing
#    without it. Red: exit 1, and no receipt (an older receipt for the same commit is removed).
#
# Environment (tests and dry use): CMCP_STAGING_ROOT (where the run folder goes; default $TMPDIR), CMCP_STAGING_REPO (the
# repository; default this script's checkout), CMCP_LIVE (default ~/computer-mcp-remote, only read), CMCP_STATE_ROOT /
# CMCP_STAGING_RECEIPTS (where the receipt goes; default ~/.local/state/computer-mcp/staging - the same as deploy-local.sh),
# CMCP_STAGING_NM_FROM (colon-separated checkouts to clone node_modules from; default the repository itself),
# CMCP_STAGING_RUNNER_FROM (a reviewed staging-run.mjs; default the live folder's - see S3 below),
# STAGING_PARALLEL (tests side by side, 6), STAGING_TEST_TIMEOUT_MIN (per test, 20).
#
# THREAT MODEL (the coordinator's decision, 21/11): staging catches accidents - a red test, a copy that changed, a commit that
# leaves out its own test. It is not a wall against a process that forges a receipt (see deploy-local.sh).
set -euo pipefail
die() { echo "STOP: $*" >&2; exit 1; }
preflight() { echo "PRE-FLIGHT: $* - nothing was made" >&2; exit 2; }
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
[ $# -ge 1 ] || die "usage: staging.sh <commit> [--keep]"
KEEP=0; IN=""
for a in "$@"; do case "$a" in --keep) KEEP=1 ;; -*) die "unknown option $a" ;; *) IN="$a" ;; esac; done
[ -n "$IN" ] || die "usage: staging.sh <commit> [--keep]"

HERE="$(cd "$(dirname "$0")" 2>/dev/null && pwd -P || true)"
[ -n "$HERE" ] && [ -f "$HERE/staging.sh" ] || die "staging.sh runs from a checkout, not from a pipe"
SRC="${CMCP_STAGING_REPO:-$(git -C "$HERE" rev-parse --show-toplevel 2>/dev/null || true)}"
[ -n "$SRC" ] && git -C "$SRC" rev-parse --git-dir >/dev/null 2>&1 || die "no repository to stage from (CMCP_STAGING_REPO)"
SHA="$(git -C "$SRC" rev-parse --verify --quiet "$IN^{commit}" || true)"
[ -n "$SHA" ] || die "$IN is not a commit in $SRC"
LIVE="${CMCP_LIVE:-$HOME/computer-mcp-remote}"
# review S3 (21/11): the runner - and with it the FIXED list of tests staging leaves out - is never the staged commit's own copy:
# it is the live folder's (what runs now: reviewed and deployed), or a reviewed copy named by CMCP_STAGING_RUNNER_FROM (kept in
# plans: for the first staging before the live folder has one, or for a commit that changes the list itself). So a staging.sh
# started from the commit's own checkout still measures with the live list; a runner inside the repository's checkout (other
# than the live folder) is refused. The runner is resolved as a FILE (/bin/realpath), not only its folder: a file symlink in plans
# to the commit's own runner is the commit's own runner (review S3-a).
RUNNER="${CMCP_STAGING_RUNNER_FROM:-$LIVE/mcp-server/remote/staging-run.mjs}"
[ -f "$RUNNER" ] || die "no staging-run.mjs at $RUNNER - staging takes the runner and its list of left-out tests from the live folder ($LIVE), never from the commit under test. Before the live folder has one: CMCP_STAGING_RUNNER_FROM=<a reviewed copy, e.g. in plans>"
RUNP="$(/bin/realpath "$RUNNER")"; SRCP="$(cd "$SRC" && pwd -P)"; LIVEP0="$( [ -d "$LIVE" ] && cd "$LIVE" && pwd -P || echo "$LIVE")"
case "$RUNP" in "$SRCP"/*) [ "$SRCP" = "$LIVEP0" ] || die "the runner $RUNNER lies in the repository's own checkout $SRC - that may be the commit's own list. Use the live folder's, or a reviewed copy (CMCP_STAGING_RUNNER_FROM)" ;; esac
STATE_ROOT="${CMCP_STATE_ROOT:-$HOME/.local/state/computer-mcp}"
RECEIPTS="${CMCP_STAGING_RECEIPTS:-$STATE_ROOT/staging}"
ROOTDIR="${CMCP_STAGING_ROOT:-${TMPDIR:-}}"

# ---------- pre-flight: every folder this run writes in, measured as the physical path ----------
# the physical path of $1, also when it does not exist yet (its nearest existing parent, resolved, + the rest)
phys() {
  local p="$1" rest=""
  while [ ! -d "$p" ]; do rest="/$(basename "$p")$rest"; p="$(dirname "$p")"; done
  echo "$(cd "$p" && pwd -P)$rest"
}
inside() { [ "$1" = "$2" ] || case "$1" in "$2"/*) return 0 ;; *) return 1 ;; esac; }   # $1 is $2 or below it
[ -n "$ROOTDIR" ] && [ -d "$ROOTDIR" ] || preflight "no folder for the run: set CMCP_STAGING_ROOT or TMPDIR to an existing folder"
ROOTP="$(phys "$ROOTDIR")"; RECP="$(phys "$RECEIPTS")"; LIVEP="$(phys "$LIVE")"; STP="$(phys "$STATE_ROOT")"
for live in "$(phys "$HOME/.local/state")" "$(phys "$HOME/.local/share/warroom")" "$(phys "$HOME/computer-mcp-remote")" "$LIVEP" /Applications "$(phys /Applications)"; do
  inside "$ROOTP" "$live" && preflight "the run folder $ROOTP is inside $live (live)"
  inside "$live" "$ROOTP" && preflight "the run folder $ROOTP holds $live (live)"
done
for live in "$STP/remote" "$STP/whiteboard" "$STP/backups" "$(phys "$HOME/.local/share/warroom")" "$(phys "$HOME/computer-mcp-remote")" "$LIVEP" /Applications "$(phys /Applications)"; do
  inside "$RECP" "$live" && preflight "the receipt folder $RECP is inside $live (live state or code)"
done
inside "$ROOTP" "$(phys "$SRC")" && preflight "the run folder $ROOTP is inside the repository $SRC"

TS="$(date +%Y%m%d-%H%M%S)"
RUN="$ROOTP/staging-${SHA:0:12}-$TS-$$"
COPY="$RUN/kopi"; ST="$RUN/state"; LOGS="$RUN/logs"
mkdir -p "$RUN" "$ST" "$LOGS"; chmod 700 "$RUN" "$ST"
echo "Staging $SHA"
echo "  run folder: $RUN"
echo "  runner (the fixed list of left-out tests, never the commit's own): $RUNP (sha256 $(shasum -a 256 "$RUNP" | cut -c1-16)…)"

# the node child runs in the background, so a TERM to this script reaches it (bash waits for a foreground child first)
CHILD=""
trap '[ -n "$CHILD" ] && kill -TERM "$CHILD" 2>/dev/null; exit 130' INT TERM HUP
runchild() { "$@" & CHILD=$!; local rc=0; wait "$CHILD" || rc=$?; CHILD=""; return $rc; }
nogitcfg() { git -c core.hooksPath=/dev/null -c advice.detachedHead=false "$@"; }   # no hook of anyone's runs in the copy

# B1: the full diff, made exactly as deploy-local.sh makes it again - this function is byte-identical in both scripts
# (test/remote-staging.mjs checks it): every option a config could change is given.
canon_diff() {   # <repo> <base> <target> <out-file>
  git -C "$1" -c core.quotepath=false -c diff.noprefix=false -c diff.mnemonicPrefix=false -c diff.relative=false \
    diff --no-color --no-ext-diff --no-textconv --full-index --binary --no-renames --diff-algorithm=myers --indent-heuristic \
    --inter-hunk-context=0 -U3 --submodule=short --src-prefix=a/ --dst-prefix=b/ -O/dev/null "$2" "$3" -- > "$4"
}
sha256_of() { shasum -a 256 "$1" | awk '{print $1}'; }

RED=""   # what was red, one line each
red() { RED="$RED$1
"; echo "RED: $1"; }
frozen() {   # <when> : the copy is on $SHA and clean (nothing tracked changed, nothing new that is not ignored)
  local head st
  head="$(git -C "$COPY" rev-parse HEAD 2>/dev/null || echo none)"
  st="$(GIT_OPTIONAL_LOCKS=0 git -C "$COPY" status --porcelain --untracked-files=all 2>&1 || echo 'status failed')"
  if [ "$head" = "$SHA" ] && [ -z "$st" ]; then echo "  frozen copy $1: on $SHA, clean"; return 0; fi
  red "the copy is not frozen $1: HEAD $head$( [ -n "$st" ] && printf ', changed:\n%s' "$(echo "$st" | head -20)")"; return 1
}

echo "1. The frozen copy"
nogitcfg clone -q --shared --no-checkout "$SRC" "$COPY"
nogitcfg -C "$COPY" checkout -q --detach "$SHA"
FROZEN_BEFORE=ok; frozen "before the suite" || FROZEN_BEFORE=red
for d in mcp-server whiteboard; do
  [ -f "$COPY/$d/package-lock.json" ] || continue
  done_nm=""
  IFS=: read -r -a cands <<< "${CMCP_STAGING_NM_FROM:-$SRC}"
  for c in "${cands[@]}"; do
    [ -n "$c" ] && [ -d "$c/$d/node_modules" ] && cmp -s "$c/$d/package-lock.json" "$COPY/$d/package-lock.json" || continue
    from="$(cd "$c/$d/node_modules" && pwd -P)"
    cp -cR "$from" "$COPY/$d/node_modules" 2>/dev/null || { rm -rf "$COPY/$d/node_modules"; cp -R "$from" "$COPY/$d/node_modules"; }
    echo "  $d/node_modules: cloned from $from (package-lock.json byte-identical)"; done_nm=1; break
  done
  if [ -z "$done_nm" ]; then
    echo "  $d/node_modules: no checkout with the same package-lock.json - npm ci"
    (cd "$COPY/$d" && npm ci --no-audit --no-fund >"$LOGS/npm-ci-$d.log" 2>&1) || red "npm ci in $d failed (see $LOGS/npm-ci-$d.log)"
  fi
done
# the whiteboard's web build, as deploy-local.sh step 5 makes it (20/11 measured: test/whiteboard.mjs reads the editor page
# from whiteboard/dist - without the build it is red for a reason that is not the code). dist/ is ignored by git.
# (#1200) a candidate without a whiteboard/ folder: nothing to build - said here and in the receipt
WB_INCLUDED="not included"
if [ ! -f "$COPY/whiteboard/package.json" ]; then
  echo "  whiteboard: not included (the candidate has no whiteboard/ folder) - no web build"
fi
if [ -f "$COPY/whiteboard/package.json" ]; then
  WB_INCLUDED="included"
  echo "  whiteboard/dist: building (npm run build, as deploy-local.sh does)"
  (cd "$COPY/whiteboard" && npm run build >"$LOGS/whiteboard-build.log" 2>&1) || red "the whiteboard build failed (see $LOGS/whiteboard-build.log)"
fi

echo "2. The whole suite (logs: $LOGS)"
SUITE_RC=0; runchild node "$RUNNER" suite "$COPY" "$ST" "$LOGS" "$RUN/suite.json" || SUITE_RC=$?
[ $SUITE_RC = 0 ] || red "the suite is not green (exit $SUITE_RC) - $RUN/suite.json"
FROZEN_AFTER=ok; frozen "after the suite" || FROZEN_AFTER=red

echo "3. Live-like on the test ports 47396 (board) and 47397 (gateway)"
mkdir -p "$ST/probe"; chmod 700 "$ST/probe"
PROBE_RC=0; runchild node "$RUNNER" probe "$COPY" "$SHA" "$ST/probe" "$RUN/probe.json" || PROBE_RC=$?
[ $PROBE_RC = 0 ] || red "the live-like run is not green (exit $PROBE_RC) - $RUN/probe.json"

echo "4. The full diff against what runs live"
BASE=""; DIFF=""; TABLE=""; DSHA=""
if [ -d "$LIVE/.git" ] || [ -f "$LIVE/.git" ]; then BASE="$(git -C "$LIVE" rev-parse --verify --quiet HEAD || true)"; fi
LIVEDIRTY="$( [ -n "$BASE" ] && GIT_OPTIONAL_LOCKS=0 git -C "$LIVE" status --porcelain 2>/dev/null | head -5 || true)"
if [ -z "$BASE" ]; then red "the live folder $LIVE is not a git checkout - what runs live could not be measured"
elif ! git -C "$COPY" cat-file -e "$BASE^{commit}" 2>/dev/null; then red "the live commit $BASE is not in $SRC - the diff cannot be made"
else
  echo "  runs live now: $BASE (git HEAD of $LIVE, measured now)$( [ -n "$LIVEDIRTY" ] && echo ' - NOTE: the live folder has uncommitted changes; deploy-local.sh will refuse it')"
  mkdir -p "$RECEIPTS"; chmod 700 "$RECEIPTS"
  DIFF="$RECEIPTS/${SHA}.diff"; TABLE="$RECEIPTS/${SHA}.md"
  canon_diff "$COPY" "$BASE" "$SHA" "$DIFF.tmp-$$" && mv "$DIFF.tmp-$$" "$DIFF" || red "the diff $BASE..$SHA could not be made"
  [ -f "$DIFF" ] && DSHA="$(sha256_of "$DIFF")"
  # the table: «runs now» -> new, every commit, one row per file of --stat (binary files with their size)
  {
    gq() { git -C "$COPY" -c core.quotepath=false "$@"; }
    nfiles="$(gq diff --no-renames --name-only "$BASE" "$SHA" -- | wc -l | tr -d ' ')"
    nums="$(gq diff --no-renames --numstat "$BASE" "$SHA" -- | awk '$1!="-"{a+=$1; d+=$2} END{printf "+%d -%d", a, d}')"
    echo "# Staging-diff ${BASE:0:12} → ${SHA:0:12}"
    echo
    echo "$(L "**Kører nu (målt i \`{}\`):** \`{}\` → **ny:** \`{}\` · {} filer · {} linjer · sha256 af diffen \`{}\`" "**Runs now (measured in \`{}\`):** \`{}\` → **new:** \`{}\` · {} files · {} lines · sha256 of the diff \`{}\`" "$LIVE" "$BASE" "$SHA" "$nfiles" "$nums" "$DSHA")"
    echo
    echo "$(L "Den ordrette diff: \`{}\`" "The verbatim diff: \`{}\`" "$DIFF")"
    echo
    echo "$(L "## Commits ({} nye{}" "## Commits ({} new{})" "$(git -C "$COPY" rev-list --count "$BASE..$SHA")" "$( n="$(git -C "$COPY" rev-list --count "$SHA..$BASE")"; [ "$n" != 0 ] && L ", {} på live som ikke er i den nye" ", {} on live that are not in the new one" "$n")")"
    echo
    echo "$(L "| SHA | Hvad det gør |" "| SHA | What it does |")"; echo "|---|---|"
    git -C "$COPY" log --reverse --format='%h%x09%s' "$BASE..$SHA" -- | awk -F'\t' '{ s = $2; gsub(/\|/, "/", s); printf "| %s | %s |\n", $1, s }'
    echo
    echo "$(L "## Filer (én række pr. fil i --stat)" "## Files (one row per file in --stat)")"
    echo
    echo "$(L "| Fil | Ændring | Hvad det er | Hvad brugeren mærker |" "| File | Change | What it is | What the user notices |")"; echo "|---|---|---|---|"
    gq diff --no-renames --numstat "$BASE" "$SHA" -- | while IFS="$(printf '\t')" read -r add del path; do
      st="$(gq diff --no-renames --name-status "$BASE" "$SHA" -- "$path" | cut -c1)"
      case "$st" in A) kind="$(L "ny" "new")"; at="$SHA" ;; D) kind="$(L "slettet" "deleted")"; at="$BASE" ;; *) kind="$(L "ændret" "changed")"; at="$SHA" ;; esac
      if [ "$add" = "-" ]; then
        size="$(git -C "$COPY" cat-file -s "$at:$path" 2>/dev/null || echo '?')"; ch="$(L "{}, binær ({} byte)" "{}, binary ({} bytes)" "$kind" "$size")"
      else ch="$kind, +$add -$del"; fi
      case "$path" in
        test/*) what="$(L "prøve" "test")"; feel="$(L "ingen synlig ændring" "no visible change")" ;;
        remote-panel/*) what="$(L "panelet (appen)" "the panel (the app)")"; feel="$(L "(beskrives ved review)" "(described at review)")" ;;
        mcp-server/remote/*) what="$(L "gatewayen / deploy-værktøjet" "the gateway / the deploy tool")"; feel="$(L "(beskrives ved review)" "(described at review)")" ;;
        whiteboard/*) what="$(L "tavlen" "the whiteboard")"; feel="$(L "(beskrives ved review)" "(described at review)")" ;;
        *.md) what="$(L "dokumentation" "documentation")"; feel="$(L "ingen synlig ændring" "no visible change")" ;;
        *) what="$(L "andet" "other")"; feel="$(L "(beskrives ved review)" "(described at review)")" ;;
      esac
      echo "| \`$path\` | $ch | $what | $feel |"
    done
  } > "$TABLE.tmp-$$" && mv "$TABLE.tmp-$$" "$TABLE"
  echo "  diff:  $DIFF  (sha256 $DSHA)"
  echo "  table: $TABLE"
fi

echo "5. The receipt"
RF="$RECEIPTS/$SHA.json"
if [ -n "$RED" ]; then
  if [ -f "$RF" ]; then rm -f "$RF" "$RECEIPTS/$SHA.suite.json" "$RECEIPTS/$SHA.probe.json"; echo "  an older receipt for $SHA was removed: this run is red"; fi
  echo
  echo "STAGING RED for $SHA - no receipt, deploy-local.sh will refuse it:"
  printf '%s' "$RED" | sed 's/^/  - /'
  echo "  run folder (kept): $RUN"
  exit 1
fi
mkdir -p "$RECEIPTS"; chmod 700 "$RECEIPTS"
# review S1 (21/11): the suite's and the live-like run's own records go beside the receipt (a run folder in $TMPDIR may be gone
# by the time the owner deploys), and the receipt names them by sha256 - deploy-local.sh checks the suite record
cp "$RUN/suite.json" "$RECEIPTS/$SHA.suite.json.tmp-$$" && mv "$RECEIPTS/$SHA.suite.json.tmp-$$" "$RECEIPTS/$SHA.suite.json"
cp "$RUN/probe.json" "$RECEIPTS/$SHA.probe.json.tmp-$$" && mv "$RECEIPTS/$SHA.probe.json.tmp-$$" "$RECEIPTS/$SHA.probe.json"
chmod 600 "$RECEIPTS/$SHA.suite.json" "$RECEIPTS/$SHA.probe.json"
node - "$RF.tmp-$$" "$SHA" "$BASE" "$DSHA" "$DIFF" "$TABLE" "$RECEIPTS/$SHA.suite.json" "$RECEIPTS/$SHA.probe.json" "$LOGS" "$FROZEN_BEFORE" "$FROZEN_AFTER" "$RUNP" "$WB_INCLUDED" <<'NODE'
const fs = require('fs'), crypto = require('crypto');
const [out, sha, base, diffSha256, diffFile, tableFile, suiteFile, probeFile, logs, fb, fa, runner, whiteboard] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(suiteFile, 'utf8')), p = JSON.parse(fs.readFileSync(probeFile, 'utf8'));
const h = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const r = { v: 1, green: true, sha, base, diffSha256, diffFile, tableFile, at: new Date().toISOString(), node: process.version,
  suite: { passed: s.passed, failed: s.failed, skipped: s.skipped, total: s.total, logs, file: suiteFile, sha256: h(suiteFile),
           list: s.results.map(x => ({ file: x.file, outcome: x.outcome, ms: x.ms })), leftOut: s.leftOut,
           // 25/11 (release review R3): the tests that need an installed whiteboard and did not run - not in `total`, so said here
           unmeasured: (s.unmeasured || []).map(x => ({ file: x.file, why: x.why })) },
  frozen: { before: fb, after: fa }, runner: { file: runner, sha256: h(runner) },
  // #1200: «not included» = the candidate has no whiteboard/ folder; liveLike.whiteboard = what the live-like run says it measured
  whiteboard,
  liveLike: { ok: p.ok, ports: p.ports, checks: p.checks, file: probeFile, sha256: h(probeFile), whiteboard: p.whiteboard ?? null } };
fs.writeFileSync(out, JSON.stringify(r, null, 1) + '\n', { mode: 0o600 });
NODE
mv "$RF.tmp-$$" "$RF"
echo "  whiteboard: $WB_INCLUDED"
echo "  GREEN: $RF"
echo "  deploy (the owner): $LIVE/mcp-server/remote/deploy-local.sh $SHA"
if [ $KEEP = 0 ]; then rm -rf "$COPY"; echo "  the copy is removed (--keep keeps it); logs: $LOGS"; fi
