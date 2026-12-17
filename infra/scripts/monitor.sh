#!/usr/bin/env bash
set -euo pipefail
: "${APP_HOST:?}" "${REDIRECT_HOST:?}" "${HTTPS_PORT:?}" "${TLS_DIR:?}"
: "${CANARY_SLUG:?}" "${EXPECTED_DESTINATION:?}" "${BACKUP_DIR:?}" "${COMPOSE_PROJECT_NAME:?}"
[[ $CANARY_SLUG == health/redirect || $CANARY_SLUG =~ ^[a-zA-Z0-9_-]+$ ]]
failures=()
probe() {
  local cert_dir="$TLS_DIR"
  if [[ $1 == "$APP_HOST" ]]; then cert_dir=${APP_TLS_DIR:-$TLS_DIR}; fi
  curl --silent --show-error --max-time 5 --noproxy '*' \
    --connect-to "$1:443:127.0.0.1:$HTTPS_PORT" --cacert "$cert_dir/fullchain.pem" \
    --output /dev/null --write-out '%{http_code} %{redirect_url}' "https://$1$2"
}
[[ $(probe "$APP_HOST" /api/v1/ready) == '200 '* ]] || failures+=(database)
[[ $(probe "$REDIRECT_HOST" "/$CANARY_SLUG") == "302 $EXPECTED_DESTINATION" ]] || failures+=(redirect)
openssl x509 -in "$TLS_DIR/fullchain.pem" -noout -checkend 1209600 >/dev/null || failures+=(certificate)
if [[ ${APP_TLS_DIR:-$TLS_DIR} != "$TLS_DIR" ]]; then
  openssl x509 -in "$APP_TLS_DIR/fullchain.pem" -noout -checkend 1209600 >/dev/null || failures+=(app-certificate)
fi
[[ -n $(find "$BACKUP_DIR" -maxdepth 1 -name "$COMPOSE_PROJECT_NAME.success" -mmin -1380 -print -quit) ]] || failures+=(backup)
df -P "$BACKUP_DIR" | awk 'END {exit ($5+0 >= 85)}' || failures+=(disk)
awk '/MemAvailable/ {ok=$2>524288} END {exit !ok}' /proc/meminfo || failures+=(memory)
awk -v cpus="$(nproc)" '{exit ($2 > cpus)}' /proc/loadavg || failures+=(load)
# Use a five-minute CPU sample from two consecutive calls.
read -r _ u n s idle wait irq softirq steal _ < /proc/stat
total=$((u+n+s+idle+wait+irq+softirq+steal))
state="$BACKUP_DIR/$COMPOSE_PROJECT_NAME.cpu"
if [[ -f $state ]]; then
  read -r prev rest < "$state"
  if (( total>prev && 100*(idle-rest) < 10*(total-prev) )); then failures+=(cpu); fi
fi
echo "$total $idle" > "$state"
docker compose logs --no-color --no-log-prefix --since 5m web |
  awk '$4 ~ /^5/ {bad++} $5+0 > 0.5 {slow++} END {exit (bad>0 || slow>5)}' || failures+=(http)
docker compose logs --no-color --no-log-prefix --since 5m api |
  awk '/"event":"analytics"/ {seen++; if (/"(droppedEvents|failedWrites)":[1-9]/) bad++} END {exit (!seen || bad)}' || failures+=(analytics)
if (( ${#failures[@]} )); then
  echo "Smart QR $COMPOSE_PROJECT_NAME failed: ${failures[*]}" >&2
  exit 1
fi
echo "Smart QR $COMPOSE_PROJECT_NAME healthy"
