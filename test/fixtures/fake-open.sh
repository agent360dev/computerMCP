#!/bin/bash
# Stand-in for /usr/bin/open in test/remote-update.mjs (CMCP_OPEN): `open [-g] -a <app> [--args ...]` starts the stand-in panel
# (fake-remote-panel.mjs) for that app in the background and returns at once, as LaunchServices does. Its argv[0] is the app's
# executable, so update.sh sees it as a process of that app (ps args «<app>/Contents/MacOS/ComputerMCPRemote …»).
# Its output goes to CMCP_FAKE_PANEL_OUT (never to update.sh's pipes: the test waits for those to close).
APP=""
while [ $# -gt 0 ]; do
  case "$1" in
    -g) shift ;;
    -a) APP="$2"; shift 2 ;;
    --args) shift; break ;;
    *) echo "fake open: unknown argument $1" >&2; exit 1 ;;
  esac
done
[ -d "$APP" ] || { echo "fake open: no app at $APP" >&2; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node)"
nohup bash -c 'exec -a "$0" "$@"' "$APP/Contents/MacOS/ComputerMCPRemote" "$NODE" "$HERE/fake-remote-panel.mjs" "$APP" "$@" \
  </dev/null >>"${CMCP_FAKE_PANEL_OUT:-/dev/null}" 2>&1 &
exit 0
