#!/usr/bin/env bash
# Run in Git Bash. Restored records live only in the disposable container's tmpfs.
set -euo pipefail
umask 077
export MSYS_NO_PATHCONV=1 MSYS2_ENV_CONV_EXCL=GNUPGHOME
scripts=$(cd "$(dirname "$0")" && pwd)
if (( $# > 1 )); then exit 2; fi
if (( $# == 1 )); then
  [[ -f "$1" && ! -L "$1" ]] || exit 2
  downloaded=$(realpath -- "$1")
fi
cd "$(cygpath -u "$LOCALAPPDATA")/SmartQR/stage"
export GNUPGHOME=./keys
tag=$(cat archives/latest)
[[ $tag =~ ^smartqr-stage-[0-9]{8}T[0-9]{6}Z$ ]]
read -r name hash expected < "archives/$tag.manifest"
archive=${downloaded:-"archives/$tag.dump.gpg"}
[[ ${archive##*/} == "$tag.dump.gpg" ]] || exit 2
test "$name" = "$tag"
test "$(sha256sum < "$archive" | cut -d' ' -f1)" = "$hash" || {
  echo "Staging archive checksum mismatch" >&2
  exit 1
}
started=$(date +%s)
db=$(docker run --rm -d --network none --label smartqr.drill=stage-restore --tmpfs /var/lib/postgresql/data:rw \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 32)" postgres:17-alpine)
trap 'docker stop --time 5 "$db" >/dev/null' EXIT
for i in {1..60}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null
docker exec "$db" createdb -U postgres smartqr
gpg --batch --decrypt "$archive" |
  docker exec -i "$db" pg_restore --exit-on-error --no-owner --no-acl -U postgres -d smartqr
sql=(docker exec -i "$db" psql -qXAt -v ON_ERROR_STOP=1 -U postgres smartqr)
actual=$("${sql[@]}" < "$scripts/mapping.sql" | sha256sum | cut -d' ' -f1)
test "$actual" = "$expected"
docker exec -i -e API_PASSWORD="$(openssl rand -hex 32)" "$db" psql -qX -v ON_ERROR_STOP=1 \
  -U postgres smartqr < "$scripts/../docker/grants.sql"
test "$("${sql[@]}" -c "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")" = 3
test "$("${sql[@]}" -c "SELECT has_table_privilege('smartqr_api','slug_reservations','DELETE')")" = f
test "$("${sql[@]}" -c "SELECT count(*) FROM pg_trigger WHERE tgrelid='links'::regclass AND NOT tgisinternal AND tgenabled='O'")" -gt 0
"${sql[@]}" -c "SELECT (SELECT count(*) FROM links), (SELECT count(*) FROM qr_codes), (SELECT count(*) FROM slug_reservations)"
echo "Database restore, mapping hash, migration history, trigger and grants passed in $(( $(date +%s)-started )) seconds"
