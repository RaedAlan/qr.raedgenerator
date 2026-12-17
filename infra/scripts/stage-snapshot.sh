#!/usr/bin/env bash
# Interactive staging exercise. Only the public recipient is needed on the VPS.
set -euo pipefail
umask 077
cd "$HOME/smartqr-stage"
mkdir -p snapshots
test -s recovery-stage.asc
export GNUPGHOME="$HOME/smartqr-stage/snapshots/gpg"
mkdir -p "$GNUPGHOME"
recipient=$(gpg --batch --with-colons --show-keys recovery-stage.asc 2>/dev/null |
  awk -F: '$1=="fpr"{print $10}')
[[ $recipient == "${1:?expected staging fingerprint}" && $recipient =~ ^[0-9A-F]{40}$ ]]
sudo -v
db=smartqr-stage-db-1
test "$(sudo docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$db")" = smartqr-stage
tag="smartqr-stage-$(date -u +%Y%m%dT%H%M%SZ)"
dest="snapshots/$tag.dump.gpg"
test ! -e "$dest"
mapping() {
  sudo docker exec -i "$db" psql -qXAt -v ON_ERROR_STOP=1 -U postgres smartqr \
    < tools-8d91cdf/mapping.sql | sha256sum | cut -d' ' -f1
}
before=$(mapping)
partial=$(mktemp snapshots/.encrypted.XXXXXXXX)
trap 'rm -f -- "$partial"' EXIT
sudo docker exec "$db" pg_dump -U postgres -Fc --no-acl --no-owner smartqr |
  gpg --batch --no-options --recipient-file recovery-stage.asc --encrypt > "$partial"
test -s "$partial"
test "$(mapping)" = "$before"
mv "$partial" "$dest"
hash=$(sha256sum "$dest" | cut -d' ' -f1)
printf '%s %s %s\n' "$tag" "$hash" "$before" > "snapshots/$tag.manifest"
echo "Encrypted staging snapshot $tag ready for pull"
