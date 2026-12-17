#!/usr/bin/env bash
set -euo pipefail
umask 077
archive=${1:?encrypted dump}
checks=${2:?path to read-only sample assertions}
test -s "$archive" && test -s "$checks" || exit 1
started=$(date +%s)
# No published ports, durable volumes or connection to application networks.
db=$(docker run --rm -d --network none --tmpfs /var/lib/postgresql/data:rw \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 32)" postgres:17-alpine)
trap 'docker stop --time 5 "$db" >/dev/null' EXIT
for i in {1..60}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
docker exec "$db" createdb -U postgres drill
gpg --batch --decrypt "$archive" |
  docker exec -i "$db" pg_restore --exit-on-error --no-owner --no-acl -U postgres -d drill
docker exec -i -e PGOPTIONS=-cdefault_transaction_read_only=on "$db" \
  psql -X -v ON_ERROR_STOP=1 -U postgres drill < "$checks"
echo "Isolated restore and checks passed in $(( $(date +%s) - started )) seconds"
