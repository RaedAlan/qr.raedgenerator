#!/usr/bin/env bash
# Use a disposable postgres:17 container without host configuration.
set -euo pipefail
[[ -e /.dockerenv && ! -e /etc/smartqr && ! -e /var/run/docker.sock ]]
export COMPOSE_FILE=compose.production.yaml COMPOSE_PROJECT_NAME=smartqr-prod
export COMPOSE_ENV_FILES=/etc/smartqr/prod/release.env
mkdir -p /etc/smartqr/{prod,smartqr-prod/tls}
touch /etc/smartqr/smartqr-prod/tls/fullchain.pem
umask 077
sed -e "s/^DB_PASSWORD=.*/DB_PASSWORD=$(openssl rand -hex 32)/" \
  -e "s/^API_PASSWORD=.*/API_PASSWORD=$(openssl rand -hex 32)/" \
  -e 's/^RESEND_API_KEY=.*/RESEND_API_KEY=re_synthetic_fixture/' \
  -e '/^#/d' infra/production.env.example > "$COMPOSE_ENV_FILES"
export PATH=/tmp:$PATH
cat >/tmp/docker <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$*" in
  'compose config --format json') echo model ;;
  *'--network none'*)
    [[ $(cat) == model && $* == *--private-compose-stdin && $* != *docker.sock* ]]
    [[ -z ${INVALID:-} ]] ;;
  *'--network host'*)
    [[ $* != *release.env* && $* != *privkey* && $* != *PASSWORD* && $* != *RESEND* ]]
    [[ $* == *APP_HOST=smart-qr.raed-alnen.com* ]]
    echo smoke >> /tmp/results ;;
  *) exit 1 ;;
esac
MOCK
chmod +x /tmp/docker
check=infra/scripts/private-check.sh
bash "$check" validate
bash "$check" smoke
if INVALID=yes bash "$check" smoke; then exit 1; fi
if APP_TLS_DIR=/tmp bash "$check" smoke; then exit 1; fi
echo INDEXABLE=true >> "$COMPOSE_ENV_FILES"
if bash "$check" smoke; then exit 1; fi
[[ $(cat /tmp/results) == smoke ]]
echo 'Private wrapper checks passed'
