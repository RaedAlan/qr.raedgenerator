# shellcheck shell=bash
# Sourced by pull-stage.sh in a private directory. Caller provides fetch_archive.
accept_stage_copy() (
  set -euo pipefail
  export LC_ALL=C
  local line=$1 tag hash stamp epoch age file tmp old
  if [[ ! $line =~ ^(smartqr-stage-[0-9]{8}T[0-9]{6}Z)\ ([0-9a-f]{64})\ [0-9a-f]{64}$ ]]; then
    echo 'Invalid staging manifest' >&2
    exit 1
  fi
  tag=${BASH_REMATCH[1]}
  hash=${BASH_REMATCH[2]}
  stamp=${tag#smartqr-stage-}
  epoch=$(date -u -d "${stamp:0:8} ${stamp:9:2}:${stamp:11:2}:${stamp:13:2}" +%s)
  age=$(( $(date -u +%s) - epoch ))
  if (( age < -300 || age >= 82800 )); then echo "Stale or invalid backup timestamp" >&2; exit 1; fi
  if [[ -f latest && $(cat latest) > $tag ]]; then echo 'Older than latest copy' >&2; exit 1; fi
  if [[ -f $tag.manifest && $(cat "$tag.manifest") != "$line" ]]; then
    echo 'Conflicting manifest' >&2
    exit 1
  fi
  file="$tag.dump.gpg"
  tmp=$(mktemp -d .partial.XXXXXXXX)
  trap 'rm -f -- "$tmp/copy" "$tmp/manifest" "$tmp/latest"; rmdir "$tmp"' EXIT
  if [[ ! -e $file ]]; then
    fetch_archive "$file" "$tmp/copy"
    test -s "$tmp/copy"
    test "$(sha256sum "$tmp/copy" | cut -d' ' -f1)" = "$hash"
    mv "$tmp/copy" "$file"
  fi
  test -s "$file"
  test "$(sha256sum "$file" | cut -d' ' -f1)" = "$hash"
  printf '%s\n' "$line" > "$tmp/manifest"
  mv "$tmp/manifest" "$tag.manifest"
  printf '%s\n' "$tag" > "$tmp/latest"
  mv "$tmp/latest" latest
  echo "Verified encrypted copy age $age seconds"
  while IFS= read -r -d '' old; do
    [[ $old =~ ^\./smartqr-stage-[0-9]{8}T[0-9]{6}Z\.dump\.gpg$ ]] || continue
    [[ $old < ./$file && -f ${old%.dump.gpg}.manifest ]] || continue
    rm -- "$old" "${old%.dump.gpg}.manifest"
  done < <(find . -maxdepth 1 -type f -name 'smartqr-stage-*.dump.gpg' -mtime +29 -print0)
)
