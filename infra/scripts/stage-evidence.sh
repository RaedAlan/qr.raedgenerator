#!/usr/bin/env bash
# Run from the operator's own interactive SSH terminal. No global renewal or reconfiguration.
set -euo pipefail
umask 077
root="$HOME/smartqr-stage"
cd "$root"
release=$(sed -n 's/^RELEASE=//p' private/stage.env)
[[ $release =~ ^[a-f0-9]{7,40}$ ]]
cd "$release"
dc=(sudo docker compose --env-file "$root/private/stage.env" -p smartqr-stage -f compose.production.yaml)
sudo -v
out=$(mktemp "$root/checks.XXXXXXXX")
echo "Private report $out"
exec >"$out" 2>&1
date -u
systemctl is-active snap.certbot.renew.timer
for name in smartqr-stage smartqr-prod; do
  echo "$name"
  sudo openssl x509 -noout -dates -ext subjectAltName -in "/etc/letsencrypt/live/$name/fullchain.pem"
done
"${dc[@]}" ps --format '{{.Service}} {{.Status}} {{.Ports}}'
"${dc[@]}" exec -T web nginx -t
for service in api web db; do
  id=$("${dc[@]}" ps -q "$service")
  sudo docker inspect --format '{{.Name}} {{.HostConfig.RestartPolicy.Name}} {{.HostConfig.LogConfig.Type}} {{.HostConfig.LogConfig.Config}}' "$id"
  sudo docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}' "$id"
done
sudo docker inspect --format '{{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}}{{end}}' "$("${dc[@]}" ps -q db)"
"${dc[@]}" exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres smartqr <<'SQL'
BEGIN READ ONLY;
SHOW max_connections;
SELECT count(*) AS connections FROM pg_stat_activity;
SELECT rolname,rolsuper,rolcreatedb,rolcreaterole,rolconnlimit FROM pg_roles WHERE rolname='smartqr_api';
SELECT has_table_privilege('smartqr_api','slug_reservations','DELETE') AS can_forget_slugs;
SELECT count(*) AS applied FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;
COMMIT;
SQL
"${dc[@]}" logs --no-color --no-log-prefix --tail 5 api | grep -E '^\{"event":"analytics","pending":[0-9]+,"droppedEvents":[0-9]+,"failedWrites":[0-9]+\}$' | tail -1 || true
if ss -lntH | awk '$4 ~ /:80$/ {used=1} END {exit !used}'; then
  echo "Port 80 is in use. Skipping standalone validation."
  exit 1
fi
for name in smartqr-stage smartqr-prod; do
  echo "Dry run $name"
  sudo certbot renew --dry-run --cert-name "$name" --no-directory-hooks --no-random-sleep-on-renew
done
date -u
echo "Checks finished"
