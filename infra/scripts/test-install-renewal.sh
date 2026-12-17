#!/usr/bin/env bash
# Run only in a disposable networkless postgres:17 container with read-only fixtures.
set -euo pipefail
test -e /.dockerenv
test ! -e /etc/letsencrypt
test ! -e /etc/smartqr
test ! -e /var/run/docker.sock
cd /checks
bash -n install-stage-renewal.sh
bash -n stage.sh
mkdir -p /etc/letsencrypt/renewal-hooks/deploy /etc/letsencrypt/renewal /tmp/mock
for name in smartqr-stage smartqr-prod; do
  echo 'authenticator = standalone' > "/etc/letsencrypt/renewal/$name.conf"
done
cat >/tmp/mock/shim <<'MOCK'
#!/bin/bash
set -euo pipefail
case "${0##*/}" in
  ss) exit 0 ;;
  systemctl) echo active; exit 0 ;;
  curl)
    case "${!#}" in
      *go.staging-app*) echo 404 ;;
      */ready) echo '{"status":"ready"}' ;;
      *) echo 'X-Robots-Tag: noindex' ;;
    esac
    exit 0 ;;
esac
envfile=$HOME/smartqr-stage/private/stage.env
case "$1" in
  -v|mkdir|tee|touch|stat) if [[ $1 == tee ]]; then cat >/dev/null; fi ;;
  chown) [[ $3 == "$HOME/smartqr-stage/private/tls/privkey.pem" ]] ;;
  test) [[ $* == 'test -s /etc/smartqr/smartqr-stage/tls/privkey.pem' ]] ;;
  openssl)
    if [[ $* == "openssl x509 -in $HOME/smartqr-stage/private/tls/fullchain.pem -noout -checkend 86400" ]]; then
      touch "$HOME/redirect-checked"
      exit 0
    fi
    [[ $* == 'openssl x509 -in /etc/smartqr/smartqr-stage/tls/fullchain.pem -noout -checkend 86400' ]]
    touch "$HOME/managed" ;;
  install) [[ $2 == -o ]]; cp "${@: -2:1}" "$HOME/hook" ;;
  sha256sum) sha256sum "$HOME/hook" ;;
  env) echo 'smartqr-stage prepared' > "$HOME/status" ;;
  grep) grep "$2" "$3" "$HOME/status" ;;
  ln) [[ $* == 'ln -T /etc/smartqr/renew /etc/letsencrypt/renewal-hooks/deploy/90-smartqr' ]]; touch "$HOME/published" ;;
  certbot)
    [[ $* == *--dry-run* && $* == *--no-directory-hooks* ]]
    if [[ $* == *smartqr-stage* ]]; then
      [[ $* == *'--deploy-hook /etc/smartqr/renew --run-deploy-hooks'* ]]
      if [[ $scenario == failed ]]; then exit 1; fi
      echo 'smartqr-stage reloaded' > "$HOME/status"
    else
      [[ $* == *smartqr-prod* ]]
    fi ;;
  docker)
    case "$*" in
      *' ps -q api') echo aaaaaaaaaaaa ;;
      *' ps -q db') echo dddddddddddd ;;
      *' ps -q web') echo bbbbbbbbbbbb ;;
      *' config --quiet') ;;
      *' up -d --build --wait --wait-timeout 180'|*' ps') test -e "$HOME/managed" ;;
      *' up -d --no-build --pull never --no-deps --wait --wait-timeout 90 web')
        grep '^APP_TLS_DIR=' "$envfile" >> "$HOME/switches" ;;
      *' stop web api db') touch "$HOME/stopped" ;;
      'docker ps -q --filter label=com.docker.compose.project=smartqr-stage') ;;
      'docker volume inspect smartqr-stage_records '*) ;;
      'docker inspect '*'/var/lib/postgresql/data'*) echo smartqr-stage_records ;;
      'docker inspect '*'.RW'*) echo "$(sed -n 's/^APP_TLS_DIR=//p' "$envfile") /app-tls false" ;;
      'docker inspect '*'.State.Health.Status'*) echo healthy ;;
      'docker port '*) echo 127.0.0.1:18443 ;;
      *) exit 3 ;;
    esac ;;
  *) exit 4 ;;
esac
MOCK
chmod 755 /tmp/mock/shim
for name in curl ss systemctl sudo; do ln -s shim "/tmp/mock/$name"; done
for scenario in unknown failed active idle; do
  home="/tmp/$scenario"
  base=$home/smartqr-stage
  mkdir -p "$base/private" "$base/8d91cdf"
  cp /compose.production.yaml "$base/8d91cdf/"
  file=$base/private/stage.env
  cat > "$file" <<EOF
APP_HOST=staging-app.test
REDIRECT_HOST=go.staging-app.test
INDEXABLE=false
HTTPS_PORT=18443
RELEASE=8d91cdf
APP_TLS_DIR=$base/private/app-tls
TLS_DIR=$base/private/tls
EOF
  if [[ $scenario == unknown ]]; then echo INDEXABLE=true >> "$file"; fi
  chmod 600 "$file"
  chown -R postgres:postgres "$home"
  mode=--keep-running
  if [[ $scenario == idle ]]; then mode=--stop-idle; fi
  code=0
  runuser -u postgres -- env HOME="$home" PATH="/tmp/mock:$PATH" scenario="$scenario" \
    bash /checks/install-stage-renewal.sh "$mode" || code=$?
  if [[ $scenario == unknown ]]; then
    [[ $code != 0 && ! -f $home/hook ]]
  elif [[ $scenario == failed ]]; then
    [[ $code != 0 && ! -f $home/published && $(wc -l < "$home/switches") == 2 ]]
    cmp "$file" "$file.before-renewal"
  else
    [[ $code == 0 && -f $home/published && $(wc -l < "$home/switches") == 1 ]]
    grep -Fxq 'APP_TLS_DIR=/etc/smartqr/smartqr-stage/tls' "$file"
    runuser -u postgres -- env HOME="$home" PATH="/tmp/mock:$PATH" scenario="$scenario" bash /checks/stage.sh
    test -e "$home/managed"
    test -e "$home/redirect-checked"
    test ! -e "$base/private/app-tls"
    if [[ $scenario == idle ]]; then test -f "$home/stopped"; else test ! -e "$home/stopped"; fi
  fi
done
echo "Installer preflight, activation, failed renewal recovery and idle modes passed"
