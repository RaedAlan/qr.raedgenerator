#!/usr/bin/env bash
# Private operator rehearsal for the reviewed 8d91cdf release only.
set -euo pipefail
umask 077
root=$HOME/smartqr-stage
base=8d91cdf
envfile=$root/private/stage.env
project=smartqr-stage
cd "$root/$base"
test "$(sha256sum compose.production.yaml | cut -d' ' -f1)" = ea95311acf1068c93ac622035e0b407a5fc20942031622016a2ad16e52150ed6
get() { sed -n "s/^$1=//p" "$envfile"; }
app=$(get APP_HOST)
go=$(get REDIRECT_HOST)
port=$(get HTTPS_PORT)
[[ $app =~ ^staging-[a-z0-9.-]+$ && $go == "go.$app" && $port == 18443 ]]
[[ $(get RELEASE) == "$base" && $(get INDEXABLE) == false && $(get TLS_DIR) == "$root/private/tls" ]]
upgrade=false
if [[ ${1:-} == --upgrade ]]; then
  upgrade=true
  next=${2:?candidate revision}
  [[ $next =~ ^[a-f0-9]{7,40}$ && $next != "$base" && ${3:-} == --stop-idle ]]
  [[ $(get APP_TLS_DIR) == /etc/smartqr/smartqr-stage/tls ]]
  for f in compose.production.yaml packages/database/prisma infra/docker/grants.sql; do
    diff -qr "$root/$base/$f" "$root/$next/$f"
  done
  cd "$root/$next"
  sha256sum --check --status "$root/$next.sha256"
  echo "0b0d66e839379d4995302f36d991df085cd6e5aeb045a96e325bf727f573c495  $root/tools-8d91cdf/stage-snapshot.sh" | sha256sum -c --status
  echo "3008e27e8e22c0608757660400f7676d6b84437b3ac2b3a6be0fe3c28192fb75  $root/tools-8d91cdf/mapping.sql" | sha256sum -c --status
  sudo -v
  # Original containers must be idle. Only start the database before the encrypted export.
  test -z "$(sudo docker ps -q --filter label=com.docker.compose.project=smartqr-stage)"
  for svc in db api web; do
    test "$(sudo docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$project-$svc-1")" = "$project"
  done
  for cert in "$root/private/tls/fullchain.pem" /etc/smartqr/smartqr-stage/tls/fullchain.pem; do
    sudo openssl x509 -in "$cert" -noout -checkend 86400
  done
  start_existing() {
    sudo docker start "$project-$1-1"
    for i in {1..60}; do
      if [[ $(sudo docker inspect -f '{{.State.Health.Status}}' "$project-$1-1") == healthy ]]; then return; fi
      sleep 2
    done
    return 1
  }
  stop_existing() { sudo docker stop "$project-web-1" "$project-api-1" "$project-db-1"; }
  trap stop_existing EXIT
  start_existing db
  bash "$root/tools-8d91cdf/stage-snapshot.sh" 0000000000000000000000000000000000000000
  start_existing api
  start_existing web
else
  [[ ${1:-} =~ ^[0-9a-f]{64}$ && ${2:-} == --stop-idle ]]
  next="$base-drill-$(date -u +%Y%m%d%H%M%S)"
fi
manifest=$(find "$root/snapshots" -maxdepth 1 -type f -name 'smartqr-stage-*.manifest' -print | sort | tail -1)
read -r tag checksum expected extra < "$manifest"
[[ $tag =~ ^smartqr-stage-[0-9]{8}T[0-9]{6}Z$ && $checksum =~ ^[a-f0-9]{64}$ && $expected =~ ^[a-f0-9]{64}$ && -z $extra ]]
if [[ $upgrade == true ]]; then
  read -r _ restored_hash restored_mapping < "$root/snapshots/smartqr-stage-20261215T202943Z.manifest"
  [[ $restored_hash == 5506b81ba1adf6440f9e3215add2fce5430b52004be86144535999bd1b8f4868 && $restored_mapping == "$expected" ]]
else
  test "$checksum" = "$1"
fi
test "$(sha256sum "$root/snapshots/$tag.dump.gpg" | cut -d' ' -f1)" = "$checksum"
test -n "$(find "$manifest" -mmin -1380 -print)"
sudo -v
docker_cmd() { sudo docker "$@"; }
compose() {
  local release=$1
  shift
  sudo env RELEASE="$release" docker compose --env-file "$envfile" -p "$project" -f compose.production.yaml "$@"
}
db="$project-db-1"
dbid=$(docker_cmd inspect -f '{{.Id}}' "$db")
volume='{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}'
declare -A images
for svc in api web; do
  images[$base-$svc]=$(docker_cmd image inspect -f '{{.Id}}' "$project-$svc:$base")
done
verify() {
  local release=$1 svc actual
  test "$(docker_cmd inspect -f '{{.Id}}' "$db")" = "$dbid"
  test "$(docker_cmd inspect -f "$volume" "$db")" = smartqr-stage_records
  test "$(docker_cmd port "$project-web-1" 8443/tcp)" = "127.0.0.1:$port"
  for svc in api web; do
    test "$(docker_cmd inspect -f '{{.Image}}' "$project-$svc-1")" = "${images[$release-$svc]}"
  done
  actual=$(docker_cmd exec -i "$db" psql -qXAt -v ON_ERROR_STOP=1 -U postgres smartqr \
    < "$root/tools-8d91cdf/mapping.sql" | sha256sum | cut -d' ' -f1)
  test "$actual" = "$expected"
  if [[ $upgrade == true ]]; then
    local slug
    slug=$(docker_cmd exec "$db" psql -qXAt -U postgres smartqr -c "SELECT slug FROM links WHERE status='DISABLED' ORDER BY slug LIMIT 1")
    [[ $slug =~ ^[A-Za-z0-9_-]+$ ]]
    local -a go_test=(curl --noproxy '*' -sS --max-time 8 --cacert "$root/private/tls/fullchain.pem" --resolve "$go:$port:127.0.0.1")
    test "$("${go_test[@]}" -o /dev/null -w '%{http_code}' "https://$go:$port/$slug")" = 410
    if [[ $release == "$next" ]]; then
      test "$("${go_test[@]}" -o /dev/null -w '%{http_code} %{redirect_url}' "https://$go:$port/health/redirect")" = "302 https://$app/status"
    else
      test "$("${go_test[@]}" -o /dev/null -w '%{http_code}' "https://$go:$port/health/redirect")" = 404
    fi
    echo "Verified disabled resource and release-specific redirect behavior for $release"
  fi
  curl --noproxy '*' -fsS --max-time 8 --resolve "$app:$port:127.0.0.1" "https://$app:$port/api/v1/ready" | grep -q '"status":"ready"'
  curl --noproxy '*' -fsSI --max-time 8 --resolve "$app:$port:127.0.0.1" "https://$app:$port/" | grep -iq '^X-Robots-Tag: noindex'
  test "$(curl --noproxy '*' -sS --max-time 8 --cacert "$root/private/tls/fullchain.pem" --resolve "$go:$port:127.0.0.1" \
    -o /dev/null -w '%{http_code}' "https://$go:$port/api/v1/ready")" = 404
  echo "Verified $release images, private HTTPS, readiness, redirect isolation, volume and mappings"
}
switch_to() {
  local start=$SECONDS
  compose "$1" up -d --no-build --pull never --no-deps --wait --wait-timeout 100 api web
  verify "$1"
  echo "Switch to $1 verified in $((SECONDS-start)) seconds"
}
recover() {
  trap - EXIT
  echo 'Switch failed. Reapplying original images.' >&2
  switch_to "$base"
  exit 1
}
verify "$base"
if [[ $upgrade == true ]]; then
  compose "$next" build api web
fi
for svc in api web; do
  if [[ $upgrade == false ]]; then
    printf 'FROM %s\nLABEL smartqr.rehearsal="%s"\n' "$project-$svc:$base" "$next" |
      docker_cmd build --network none --pull=false -t "$project-$svc:$next" -
  fi
  images[$next-$svc]=$(docker_cmd image inspect -f '{{.Id}}' "$project-$svc:$next")
  if [[ $svc == api || $upgrade == false ]]; then
    test "${images[$next-$svc]}" != "${images[$base-$svc]}"
  fi
done
trap recover EXIT
switch_to "$next"
switch_to "$base"
trap - EXIT
compose "$base" stop web api db
test -z "$(docker_cmd ps -q --filter label=com.docker.compose.project=smartqr-stage)"
docker_cmd volume inspect smartqr-stage_records --format '{{.Name}} retained'
echo 'Private staging stopped'
