#!/bin/bash
# First installation on the reviewed 8d91cdf staging release. Run as the SSH operator.
set -euo pipefail
umask 077
[[ $EUID != 0 && ${1:-} =~ ^--(keep-running|stop-idle)$ ]]
mode=$1
source_hook=$(dirname "$(realpath "$0")")/renew.sh
expected=a530c9f528c08e12b1844870afa865df35e26c928887f8e6eea85a880e3fc68a
base=$HOME/smartqr-stage
envfile=$base/private/stage.env
prior=$envfile.before-renewal
config=/etc/smartqr
root=$config/smartqr-stage
hook=$config/renew
deploy=/etc/letsencrypt/renewal-hooks/deploy
target=$deploy/90-smartqr
cd "$base/8d91cdf"
test "$(sha256sum compose.production.yaml | cut -d' ' -f1)" = ea95311acf1068c93ac622035e0b407a5fc20942031622016a2ad16e52150ed6
test "$(sha256sum "$source_hook" | cut -d' ' -f1)" = "$expected"
[[ ! -e $prior && ! -L $prior && ! -L $envfile && $(stat -c %u:%a "$envfile") == "$UID:600" ]]
get() { sed -n "s/^$1=//p" "$envfile"; }
app=$(get APP_HOST)
go=$(get REDIRECT_HOST)
port=$(get HTTPS_PORT)
[[ $app =~ ^staging-[a-z0-9.-]+$ && $go == "go.$app" && $port == 18443 ]]
[[ $(get RELEASE) == 8d91cdf && $(get INDEXABLE) == false ]]
[[ $(get APP_TLS_DIR) == "$base/private/app-tls" && $(get TLS_DIR) == "$base/private/tls" ]]
sudo -v
log=$(mktemp "$base/renewal.XXXXXXXX")
echo "Private report $log"
exec > "$log" 2>&1
date -u
[[ ! -e $config && ! -L $config && ! -e $target && ! -L $target ]]
[[ ! -L $deploy && $(stat -c %u:%a "$deploy") == 0:755 ]]
for name in smartqr-stage smartqr-prod; do
  renewal=/etc/letsencrypt/renewal/$name.conf
  grep -Fxq 'authenticator = standalone' "$renewal"
  if grep -Eq '^[[:space:]]*[^# ]*hook' "$renewal"; then exit 1; fi
done
systemctl is-active snap.certbot.renew.timer
dc=(sudo docker compose --env-file "$envfile" -p smartqr-stage -f compose.production.yaml)
"${dc[@]}" config --quiet
api=$("${dc[@]}" ps -q api)
db=$("${dc[@]}" ps -q db)
web=$("${dc[@]}" ps -q web)
for id in "$api" "$db" "$web"; do
  [[ $id =~ ^[a-f0-9]{12,64}$ ]]
  sudo docker inspect -f '{{.Name}} {{.State.StartedAt}} {{.State.Health.Status}}' "$id"
done
check() {
  test "$("${dc[@]}" ps -q api)" = "$api"
  test "$("${dc[@]}" ps -q db)" = "$db"
  test "$(sudo docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' "$db")" = smartqr-stage_records
  local current
  current=$("${dc[@]}" ps -q web)
  test "$(sudo docker port "$current" 8443/tcp)" = "127.0.0.1:$port"
  sudo docker inspect -f '{{range .Mounts}}{{println .Source .Destination .RW}}{{end}}' "$current" |
    grep -Fxq "$1 /app-tls false"
  curl --noproxy '*' -fsS --max-time 8 --resolve "$app:$port:127.0.0.1" "https://$app:$port/api/v1/ready" | grep -Fq '"status":"ready"'
  curl --noproxy '*' -fsSI --max-time 8 --resolve "$app:$port:127.0.0.1" "https://$app:$port/" | grep -iq '^X-Robots-Tag: noindex'
  test "$(curl --noproxy '*' -sS --max-time 8 --cacert "$base/private/tls/fullchain.pem" --resolve "$go:$port:127.0.0.1" \
    -o /dev/null -w '%{http_code}' "https://$go:$port/api/v1/ready")" = 404
  echo "Validated $1, private HTTPS, noindex, redirect isolation, unchanged API, DB and volume"
}
check "$base/private/app-tls"
dry_run() {
  if ss -lntH | awk '$4 ~ /:80$/ {used=1} END {exit !used}'; then echo 'Port 80 in use'; exit 1; fi
  sudo certbot renew --dry-run --cert-name "$1" --no-directory-hooks --no-random-sleep-on-renew "${@:2}"
}
dry_run smartqr-prod
sudo mkdir -m 0700 "$config" "$root"
sudo mkdir -m 0755 "$root/tls"
sudo install -o root -g root -m 0750 "$source_hook" "$hook"
test "$(sudo sha256sum "$hook" | cut -d' ' -f1)" = "$expected"
printf '%s\n' "$app" | sudo tee "$root/hosts" >/dev/null
sudo touch "$root/enabled"
sudo env RENEWED_LINEAGE=/etc/letsencrypt/live/smartqr-stage "$hook" --initialize
sudo grep -q 'smartqr-stage prepared' "$root/status"
cp -p "$envfile" "$prior"
temp=$(mktemp "$base/private/.renew-env.XXXXXXXX")
sed "s|^APP_TLS_DIR=.*|APP_TLS_DIR=$root/tls|" "$envfile" > "$temp"
switch_web() {
  "${dc[@]}" up -d --no-build --pull never --no-deps --wait --wait-timeout 90 web
}
restore() {
  trap - EXIT
  echo 'Activation failed. Restoring original mount.'
  cp -p "$prior" "$temp"
  mv -T "$temp" "$envfile"
  switch_web
  check "$base/private/app-tls"
  exit 1
}
trap restore EXIT
mv -T "$temp" "$envfile"
switch_web
check "$root/tls"
dry_run smartqr-stage --deploy-hook "$hook" --run-deploy-hooks
sudo grep -F 'smartqr-stage reloaded' "$root/status"
check "$root/tls"
# Link only after the explicit dry run has succeeded. Never replace another hook.
sudo ln -T "$hook" "$target"
trap - EXIT
sudo stat -c '%n %u:%g %a' "$target"
sudo stat -Lc '%n %u:%g %a' "$root/tls/privkey.pem"
sudo sha256sum "$target"
systemctl is-active snap.certbot.renew.timer
if [[ $mode == --stop-idle ]]; then
  "${dc[@]}" stop web api db
  test -z "$(sudo docker ps -q --filter label=com.docker.compose.project=smartqr-stage)"
  sudo docker volume inspect smartqr-stage_records --format '{{.Name}} retained'
fi
echo "Scoped staging renewal installed and tested $mode"
date -u
