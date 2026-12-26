#!/bin/sh
# Puts the npm release date of 0.5.0 everywhere it is still a placeholder. Usage: tools/set-release-date.sh 2026-12-31
set -eu
cd "$(dirname "$0")/.."
echo "$1" | grep -Eq '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' || { echo "usage: $0 YYYY-MM-DD" >&2; exit 2; }
text=$(LC_ALL=C date -j -f %Y-%m-%d "$1" '+%e %B %Y' | sed 's/^ //')
p='UDGIVELSESDATO'
git grep -lF "[$p" -- docs test | while IFS= read -r f; do
  sed -i '' -e "s/\\[$p-TEKST\\]/$text/g" -e "s/\\[$p\\]/$1/g" "$f"
done
if git grep -nF "[$p" -- docs test; then echo "placeholders left" >&2; exit 1; fi
echo "release date set: $1 ($text)"
