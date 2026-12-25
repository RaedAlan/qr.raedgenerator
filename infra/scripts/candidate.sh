#!/usr/bin/env bash
set -euo pipefail
umask 077
bash infra/scripts/test-stage-copy.sh
bash infra/scripts/test-stage-rollback.sh
python3 -B infra/scripts/test-b2.py
python3 -B infra/scripts/test-heartbeat.py
python3 -B infra/scripts/test-production-env.py
node --test infra/scripts/test-release-ports.mjs
bash infra/scripts/test-backup-transfer.sh
bash infra/scripts/test-run.sh
docker run --rm --network none -v "$PWD/infra:/work/infra:ro" -w /work --entrypoint bash postgres:17 infra/scripts/test-private-check.sh
python3 infra/scripts/test-stage-mail.py
docker run --rm --network none -v "$PWD/infra/scripts:/checks:ro" --entrypoint bash postgres:17 /checks/test-monitor.sh
docker run --rm --network none -v "$PWD/infra/scripts:/checks:ro" --entrypoint bash postgres:17 /checks/test-renew.sh
docker run --rm --network none -v "$PWD/infra/scripts:/checks:ro" \
  -v "$PWD/compose.production.yaml:/compose.production.yaml:ro" --entrypoint bash postgres:17 /checks/test-install-renewal.sh
export COMPOSE_FILE=compose.production.yaml COMPOSE_PROJECT_NAME=smartqr-local
export COMPOSE_ENV_FILES="$(mktemp -d)/release.env"
tls="$(dirname "$COMPOSE_ENV_FILES")/tls"
mkdir "$tls"
if docker volume inspect smartqr-local_records >/dev/null 2>&1; then
  echo "Use a fresh runner. Refusing to touch an existing candidate."
  exit 1
fi
openssl req -x509 -newkey rsa:2048 -nodes -days 3 -subj /CN=app.test \
  -addext subjectAltName=DNS:app.test,DNS:go.test -keyout "$tls/privkey.pem" -out "$tls/fullchain.pem"
chmod 755 "$tls"
chmod 644 "$tls/fullchain.pem"
chmod 400 "$tls/privkey.pem"
sudo chown 101 "$tls/privkey.pem"
docker run --rm --network none --user 101 \
  -v "$tls:/tls:ro" --entrypoint sh postgres:17 -ec 'test -r /tls/privkey.pem && test -r /tls/fullchain.pem'
cat > "$COMPOSE_ENV_FILES" <<EOF
APP_HOST=app.test
REDIRECT_HOST=go.test
MAIL_FROM=accounts@mail.example.test
RESEND_API_KEY=re_$(openssl rand -hex 24)
DB_PASSWORD=$(openssl rand -hex 32)
API_PASSWORD=$(openssl rand -hex 32)
TLS_DIR=$tls
INDEXABLE=false
HTTPS_PORT=19443
RELEASE=test
EOF
trap 'docker compose down' EXIT
docker compose config --quiet
docker compose up -d --build --wait
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres smartqr < infra/scripts/fixtures.sql
docker compose exec -T -e SMARTQR_DRILL=isolated api node --input-type=module < infra/scripts/moderation-drill.mjs
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres smartqr < infra/scripts/samples.sql
node --env-file="$COMPOSE_ENV_FILES" infra/scripts/smoke.mjs --fixtures
node --env-file="$COMPOSE_ENV_FILES" infra/scripts/benchmark.mjs --quick
# Production indexing is exercised only inside the disposable loopback project.
INDEXABLE=true RELEASE=index-check docker compose build web
INDEXABLE=true RELEASE=index-check docker compose up --no-deps --no-build -d --wait web
INDEXABLE=true node --env-file="$COMPOSE_ENV_FILES" infra/scripts/smoke.mjs --fixtures
docker compose up --no-deps --no-build -d --wait web
node --env-file="$COMPOSE_ENV_FILES" infra/scripts/smoke.mjs --fixtures
docker compose restart db
for attempt in {1..30}; do
  if curl --noproxy '*' --cacert "$tls/fullchain.pem" --connect-to app.test:443:127.0.0.1:19443 \
      --max-time 3 --fail --silent https://app.test/api/v1/ready >/dev/null; then break; fi
  sleep 2
done
node --env-file="$COMPOSE_ENV_FILES" infra/scripts/smoke.mjs --fixtures

# Optional release mode runs only in the trusted publish job. Reuse the isolated
# database, replacing test origins and the web image before recording IDs.
if [[ -n ${RELEASE_APP:-} ]]; then
  [[ $RELEASE_APP =~ ^[a-z0-9.-]+$ && $RELEASE_GO =~ ^[a-z0-9.-]+$ ]]
  export APP_HOST="$RELEASE_APP" REDIRECT_HOST="$RELEASE_GO" INDEXABLE=false
  if [[ $APP_HOST == smart-qr.raed-alnen.com && $REDIRECT_HOST == qr.raed-alnen.com ]]; then
    export INDEXABLE=true
  fi
  docker compose stop web
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$APP_HOST" \
    -addext "subjectAltName=DNS:$APP_HOST,DNS:$REDIRECT_HOST" \
    -keyout "$tls/new.key" -out "$tls/fullchain.pem"
  chmod 400 "$tls/new.key"
  sudo chown 101 "$tls/new.key"
  mv -f "$tls/new.key" "$tls/privkey.pem"
  docker compose build web
  docker compose up --no-deps --no-build -d --wait api web
  node --env-file="$COMPOSE_ENV_FILES" infra/scripts/smoke.mjs --fixtures
  for service in api web; do
    id=$(docker inspect --format '{{.Image}}' "$(docker compose ps -q "$service")")
    echo "$service=$id" >> "$GITHUB_OUTPUT"
  done
fi
