#!/usr/bin/env bash
# Run as the unprivileged operator in the reviewed release directory.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
state="$HOME/smartqr-stage/private"
envfile="$state/stage.env"
mkdir -p "$state"
if [[ ! -f $envfile ]]; then
  app=${APP_HOST:-staging-qr.example.invalid}
  go=${REDIRECT_HOST:-go.staging-qr.example.invalid}
  [[ $app =~ ^[a-z0-9.-]+$ && $go =~ ^[a-z0-9.-]+$ && $app != "$go" ]]
  mkdir "$state/tls"
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 \
    -subj "/CN=$app" -addext "subjectAltName=DNS:$app,DNS:$go" \
    -keyout "$state/tls/privkey.pem" -out "$state/tls/fullchain.pem"
  chmod 755 "$state/tls"
  chmod 644 "$state/tls/fullchain.pem"
  cat > "$envfile" <<EOF
APP_HOST=$app
REDIRECT_HOST=$go
MAIL_FROM=accounts@mail.smart-qr.raed-alnen.com
RESEND_API_KEY=re_$(openssl rand -hex 32)
DB_PASSWORD=$(openssl rand -hex 32)
API_PASSWORD=$(openssl rand -hex 32)
TLS_DIR=$state/tls
INDEXABLE=false
HTTPS_PORT=18443
RELEASE=$(basename "$PWD")
EOF
  echo "Test-only mail placeholder. Delivery requires a verified staging key."
fi
dc=(sudo docker compose --env-file "$envfile" -p smartqr-stage -f compose.production.yaml)
sudo -v
sudo openssl x509 -in "$state/tls/fullchain.pem" -noout -checkend 86400
# Only the TLS key needs to be readable by the web container UID.
sudo chown 101:101 "$state/tls/privkey.pem"
if grep -Fxq 'APP_TLS_DIR=/etc/smartqr/smartqr-stage/tls' "$envfile"; then
  sudo test -s /etc/smartqr/smartqr-stage/tls/privkey.pem
  sudo openssl x509 -in /etc/smartqr/smartqr-stage/tls/fullchain.pem -noout -checkend 86400
elif sudo test -s /etc/letsencrypt/live/smartqr-stage/fullchain.pem; then
  mkdir -p "$state/app-tls"
  chmod 755 "$state/app-tls"
  for file in fullchain.pem privkey.pem; do
    sudo install -o 101 -g 101 -m 400 "/etc/letsencrypt/live/smartqr-stage/$file" "$state/app-tls/$file"
  done
  grep -q '^APP_TLS_DIR=' "$envfile" || echo "APP_TLS_DIR=$state/app-tls" >> "$envfile"
fi
"${dc[@]}" config --quiet
"${dc[@]}" up -d --build --wait --wait-timeout 180
"${dc[@]}" ps
echo 'Private staging is on 127.0.0.1:18443. No public ports opened.'
