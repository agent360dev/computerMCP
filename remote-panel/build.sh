#!/bin/bash
# Builds "Computer MCP Remote.app" - the native control panel for the remote gateway
# (contract: mcp-server/remote/PROTOCOL.md). No Xcode project: swiftc + a hand-written Info.plist.
# The app starts the gateway itself, so the node binary and the gateway script are baked in here.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
NODE="${CMCP_NODE:-$(command -v node || true)}"
[ -n "$NODE" ] && [ -x "$NODE" ] || { echo "node not found - set CMCP_NODE=/path/to/node" >&2; exit 1; }
SCRIPT="$REPO/mcp-server/remote/cli.js"
# (#1200) the whiteboard is installed separately. What the panel starts is Remote's own starter, always present: it runs the
# installed release, or starts nothing and says «not installed». CMCP_WHITEBOARD_SCRIPT names another starter (empty or unset =
# this one). Nothing about node's version is checked here: the starter checks it when a release is about to start.
WB_SCRIPT="${CMCP_WHITEBOARD_SCRIPT:-$REPO/mcp-server/remote/whiteboard-starter/main.js}"
OUT="${CMCP_PANEL_OUT:-$HERE/build}"   # a sandbox build can be put elsewhere; the live panel is always $HERE/build
APP="$OUT/Computer MCP Remote.app"
# G5 (#236): signed with a FIXED identity, so macOS ties Accessibility and Screen Recording to the certificate, not to this
# one build's code hash - one − and + holds for every later build. Ad hoc ('-') only when asked for in so many words.
# CMCP_SIGN_IDENTITY names the identity. 25/11 (release review): without it, the panel is signed as the panel in Applications is
# signed NOW - the certificate those permissions are tied to - so an update needs no name. Before, a fixed name stood here as the
# default (24/11, #1199: a neutral one), which is in nobody's keychain: every update stopped at this line and was rolled back.
SIGN="${CMCP_SIGN_IDENTITY:-}"
INSTALLED_PANEL="${CMCP_APPS_DIR:-/Applications}/Computer MCP Remote.app"
if [ -z "$SIGN" ] && [ -d "$INSTALLED_PANEL" ]; then
  # the first Authority line is the certificate that signed it; an unsigned or ad-hoc panel has none (and codesign may exit 1)
  SIGN="$( (codesign -dvv "$INSTALLED_PANEL" 2>&1 || true) | awk '/^Authority=/{ sub(/^Authority=/, ""); print; exit }')"
  # on stderr: deploy-local.sh runs this script with its stdout thrown away, and an update is where this line matters (re-read R5 2-C)
  [ -z "$SIGN" ] || echo "no CMCP_SIGN_IDENTITY: signing as the panel in $(dirname "$INSTALLED_PANEL") is signed (\"$SIGN\")" >&2
fi
if [ -z "$SIGN" ]; then
  echo "no signing identity - not building. Name yours in CMCP_SIGN_IDENTITY (a name or a SHA-1 fingerprint from: security find-identity -v -p codesigning). There is no panel in $(dirname "$INSTALLED_PANEL") signed with a certificate to take it from. CMCP_SIGN_IDENTITY=- builds ad hoc on purpose." >&2; exit 1
fi
# a name in quotes or a SHA-1 fingerprint (review 2a #5); grep >/dev/null, not -q, so security is never cut off mid-write.
# 25/11 (re-read R5 2-B): the fingerprint form only for 40 hex digits - « $SIGN » also found a NAME inside another identity's
# name, and the build then signed with the other certificate (codesign takes a common name that CONTAINS the string) and said
# it signed as the installed panel. find-identity -v lists valid identities only: an expired one is «not valid» too.
# R6 6-B: a fingerprint in lower case is the same fingerprint - written as find-identity lists it (upper case), for the check and codesign
FP=""; if [[ "$SIGN" =~ ^[0-9A-Fa-f]{40}$ ]]; then SIGN="$(printf '%s' "$SIGN" | tr 'abcdef' 'ABCDEF')"; FP=" $SIGN "; fi
if [ "$SIGN" != "-" ] && ! security find-identity -v -p codesigning | grep -F -e "\"$SIGN\"" ${FP:+-e "$FP"} >/dev/null; then
  echo "the signing identity \"$SIGN\" is not a valid identity in the keychain (missing or expired) - not building (an ad-hoc panel loses its macOS permissions on every build). CMCP_SIGN_IDENTITY=- builds ad hoc on purpose." >&2; exit 1
fi
xml() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' <<<"$1"; }

# Built aside and swapped in at the end: a build that fails must never leave the person without a panel
# (and so without its STOP button).
mkdir -p "$OUT"
STAGE="$OUT/.staging-$$"
NEW="$STAGE/Computer MCP Remote.app"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$NEW/Contents/MacOS" "$NEW/Contents/Resources"
# -framework AVKit: the welcome sheet's film is SwiftUI's VideoPlayer. `import AVKit` alone links only _AVKit_SwiftUI, and the panel
# then aborts the moment the film is to be shown ("failed to demangle superclass of VideoPlayerView", measured 24 December 2026).
swiftc -O -swift-version 5 -parse-as-library \
  -target "$(uname -m)-apple-macos14.0" -framework AVKit \
  -o "$NEW/Contents/MacOS/ComputerMCPRemote" "$HERE"/Sources/*.swift

# The Computer MCP helper travels INSIDE the app (7/11: a helper in another folder vanished under the
# running panel, and the screen tools stopped). 25/11: it is built from THIS checkout's helper/ on every panel build. Before,
# a helper that was already built (helper/.build/release, or mcp-server/vendor) was taken as it stood - so a deploy that
# changed helper/ put the OLD helper inside the new panel, and nothing said so. swift build is incremental: when helper/ has
# not changed since the last build, it compiles nothing. A build that fails stops here - never a panel with an older helper.
HELPER="$REPO/helper/.build/release/cmcp-helper"
HLOG="$STAGE/helper-build.log"
echo "building cmcp-helper from this checkout (swift build -c release in helper/)…"
(cd "$REPO/helper" && swift build -c release --product cmcp-helper >"$HLOG" 2>&1) || {
  tail -n 20 "$HLOG" >&2 || true
  echo "cmcp-helper could not be built from $REPO/helper - the screen tools would not work; not installing a panel without it (and never with an older helper)." >&2; exit 1
}
[ -x "$HELPER" ] || { echo "cmcp-helper could not be built - the screen tools would not work; not installing a panel without it." >&2; exit 1; }
cp "$HELPER" "$NEW/Contents/Resources/cmcp-helper"
chmod 755 "$NEW/Contents/Resources/cmcp-helper"

# A5: the launch film the welcome sheet plays (Sources/Velkomst.swift) travels INSIDE the app - nothing is fetched from the net. A5b later
# changes which file is copied here (the finished launch film), not the name inside the app (welcome-film.mp4, VelkomstLogic.swift).
# The film is tracked, so a checkout without it is broken and the build stops; CMCP_PANEL_UDEN_FILM=1 builds without it on purpose
# (the sheet then shows its four cards without the film).
FILM="$REPO/docs/hero-10.mp4"
if [ -f "$FILM" ]; then
  cp "$FILM" "$NEW/Contents/Resources/welcome-film.mp4"
elif [ "${CMCP_PANEL_UDEN_FILM:-}" = 1 ]; then
  echo "no launch film at $FILM and CMCP_PANEL_UDEN_FILM=1 - the welcome sheet will show without it." >&2
  FILM=""
else
  echo "no launch film at $FILM - not installing a panel without it (docs/hero-10.mp4 is tracked: restore it, or set CMCP_PANEL_UDEN_FILM=1 to build without it on purpose)." >&2
  exit 1
fi

cat >"$NEW/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>da</string>
  <key>CFBundleLocalizations</key><array><string>da</string></array>
  <key>CFBundleIdentifier</key><string>dk.agent360.computer-mcp.remote</string>
  <key>CFBundleName</key><string>Computer MCP Remote</string>
  <key>CFBundleDisplayName</key><string>Computer MCP Remote</string>
  <key>CFBundleExecutable</key><string>ComputerMCPRemote</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.2.0</string>
  <key>CFBundleVersion</key><string>2</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>CMCPNode</key><string>$(xml "$NODE")</string>
  <key>CMCPRemoteScript</key><string>$(xml "$SCRIPT")</string>
  <key>CMCPWhiteboardScript</key><string>$(xml "$WB_SCRIPT")</string>
</dict>
</plist>
PLIST

# Nested code first, then the bundle (--deep is deprecated and signs inside-out wrongly).
codesign -s "$SIGN" --force "$NEW/Contents/Resources/cmcp-helper"
codesign -s "$SIGN" --force "$NEW"
codesign --verify --strict "$NEW" || { echo "the signature does not verify - not installing" >&2; exit 1; }
[ -d "$APP" ] && { rm -rf "$APP.previous"; mv "$APP" "$APP.previous"; }
mv "$NEW" "$APP"
echo "built: $APP"
echo "signed: $SIGN · $(codesign -d -r- "$APP" 2>&1 | grep -o 'designated => .*')"
echo "helper: inside the app (from $HELPER)"
if [ -n "$FILM" ]; then echo "welcome film: inside the app (from $FILM)"; else echo "welcome film: none - the welcome sheet shows without it"; fi
echo "node:  $NODE"
echo "gateway script: $SCRIPT$([ -f "$SCRIPT" ] || echo '  (not there yet)')"
echo "whiteboard starter: $WB_SCRIPT$([ -f "$WB_SCRIPT" ] || echo '  (not there yet)')"
