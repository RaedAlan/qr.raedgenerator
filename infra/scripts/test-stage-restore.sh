#!/usr/bin/env bash
# Git Bash + Docker Desktop, using only the local benchmark project.
set -euo pipefail
umask 077
export MSYS_NO_PATHCONV=1 MSYS2_ENV_CONV_EXCL=GNUPGHOME
scripts=$(cd "$(dirname "$0")" && pwd)
db=smartqr-local-db-1
test "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$db")" = smartqr-local
sql=(docker exec -i "$db" psql -qXAt -v ON_ERROR_STOP=1 -U postgres smartqr)
"${sql[@]}" < "$scripts/samples.sql"
work=$(mktemp -d /tmp/smartqr-test.XXXXXXXX)
[[ $work == /tmp/smartqr-test.???????? ]]
export LOCALAPPDATA="$work"
mkdir -p "$work/SmartQR/stage/"{keys,archives}
cd "$work/SmartQR/stage"
export GNUPGHOME=./keys
cleanup() {
  gpgconf --kill gpg-agent || true
  cd /
  rm -rf -- "$work"
}
trap cleanup EXIT
gpg --batch --pinentry-mode loopback --passphrase '' --quick-generate-key fixture@example.test rsa2048 encr 1d
tag=$(date -u +smartqr-stage-%Y%m%dT%H%M%SZ)
mapping=$("${sql[@]}" < "$scripts/mapping.sql" | sha256sum | cut -d' ' -f1)
docker exec "$db" pg_dump -U postgres -Fc --no-acl --no-owner smartqr |
  gpg --batch --recipient fixture@example.test --encrypt > sample.gpg
hash=$(sha256sum sample.gpg | cut -d' ' -f1)
(
  source "$scripts/stage-copy.sh"
  cd archives
  fetch_archive() { cp ../sample.gpg "$2"; }
  accept_stage_copy "$tag $hash $mapping"
)
bash "$scripts/restore-stage.sh"
test -z "$(docker ps -aq --filter label=smartqr.drill=stage-restore)"
