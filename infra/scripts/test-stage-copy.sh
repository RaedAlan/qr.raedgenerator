#!/usr/bin/env bash
set -euo pipefail
umask 077
scripts=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
printf 'fixture' > sample
hash=$(sha256sum sample | cut -d' ' -f1)
tag() { date -u -d "$1" +smartqr-stage-%Y%m%dT%H%M%SZ; }
first=$(tag '1 hour ago')
now=$(tag now)
old=$(tag '40 days ago')
touch -d '40 days ago' "$old.dump.gpg" "$old.manifest" unrelated.dump.gpg
# A fresh Bash process keeps errexit enabled even for expected failures.
copy() {
  bash -ec 'source "$1/stage-copy.sh"
    fetch_archive() { cp sample "$2"; echo fetch >> calls; }
    accept_stage_copy "$2"' bash "$scripts" "$1"
}
reject() {
  if copy "$1" >/dev/null 2>&1; then echo 'Bad copy accepted' >&2; exit 1; fi
  test "$(cat latest)" = "$first"
  test -z "$(find . -name '.partial.*' -print -quit)"
}
copy "$first $hash $hash"
copy "$first $hash $hash"
test "$(wc -l < calls)" -eq 1
test ! -f "$old.dump.gpg"
test ! -f "$old.manifest"
test -f unrelated.dump.gpg
reject ''
reject "../$now $hash $hash"
reject "$now $hash $hash"$'\nextra'
reject "$(tag '23 hours ago') $hash $hash"
reject "$(tag '10 minutes') $hash $hash"
reject "$(tag '2 hours ago') $hash $hash"
reject "$now $(printf %064d 0) $hash"
test ! -f "$now.dump.gpg"
copy "$now $hash $hash"
test "$(cat latest)" = "$now"
echo "Staging copy checks passed"
