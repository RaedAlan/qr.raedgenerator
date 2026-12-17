#!/usr/bin/env bash
# Run in a disposable Linux container without network or Docker socket access.
set -euo pipefail
export BACKUP_DIR=/tmp/checks TLS_DIR=/tmp/checks
export APP_HOST=app.test REDIRECT_HOST=go.test HTTPS_PORT=19443
export CANARY_SLUG=canary EXPECTED_DESTINATION=https://example.test/
export COMPOSE_PROJECT_NAME=smartqr-local
mkdir -p "$BACKUP_DIR"
touch "$BACKUP_DIR/$COMPOSE_PROJECT_NAME.success"
curl() {
  if [[ $* == *"/api/v1/ready"* ]]; then
    [[ $* == *"--cacert ${APP_TLS_DIR:-$TLS_DIR}/fullchain.pem"* ]] || return 1
    printf '%s ' "${READY:-200}"
  else
    [[ $* == *"--cacert $TLS_DIR/fullchain.pem"* ]] || return 1
    printf '302 %s' "${LOCATION:-$EXPECTED_DESTINATION}"
  fi
}
docker() {
  case "${!#}" in
    api) echo "{\"event\":\"analytics\",\"droppedEvents\":${DROPS:-0},\"failedWrites\":0}" ;;
    web) echo "2026-12-15T12:00:00Z go.test GET ${HTTP:-302} 0.010" ;;
    *) return 1 ;;
  esac
}
openssl() {
  [[ $* == *'-checkend 1209600'* ]] || return 1
  if [[ $* == *"/tmp/app/fullchain.pem"* ]]; then [[ ${APP_CERT_OK:-1} == 1 ]]
  else [[ ${CERT_OK:-1} == 1 ]]; fi
}
export -f curl docker openssl
probe=$(dirname "$0")/monitor.sh
bash "$probe"
CANARY_SLUG=health/redirect bash "$probe"
export APP_TLS_DIR=/tmp/app
bash "$probe"
if message=$(APP_CERT_OK=0 bash "$probe" 2>&1); then exit 1; fi
[[ $message == *'failed: app-certificate' ]]
if message=$(CERT_OK=0 bash "$probe" 2>&1); then exit 1; fi
[[ $message == *'failed: certificate' ]]
unset APP_TLS_DIR
touch -d '25 hours ago' "$BACKUP_DIR/$COMPOSE_PROJECT_NAME.success"
if message=$(READY=503 LOCATION=https://example.test/other CERT_OK=0 HTTP=503 DROPS=1 bash "$probe" 2>&1); then
  echo "Missing alarm" >&2
  exit 1
fi
for alert in database redirect certificate backup http analytics; do
  [[ " $message " == *" $alert "* ]] || { echo "Missed $alert" >&2; exit 1; }
done
[[ $message != *example.test* ]]
echo "Failure alerts detected without printing canary URL"
