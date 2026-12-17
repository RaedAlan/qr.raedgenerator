#!/usr/bin/env bash
# Networkless disposable container. No host Docker socket, certificates or services.
set -euo pipefail
test -e /.dockerenv
test ! -e /etc/letsencrypt
test ! -e /etc/smartqr
test ! -e /var/run/docker.sock
test ! -e /usr/bin/docker
hook=$(dirname "$0")/renew.sh
export RENEWED_LINEAGE=/etc/letsencrypt/live/smartqr-stage
root=/etc/smartqr/smartqr-stage
dest=$root/tls
mkdir -p "$dest" "$RENEWED_LINEAGE"
echo app.test > "$root/hosts"
touch "$root/enabled"
cat >/usr/bin/docker <<'EOF'
#!/bin/bash
set -eu
action=${FAIL:-}
case "$1" in
  ps)
    [[ $* == *project=${RENEWED_LINEAGE##*/}* && $* == *service=web* ]]
    if [[ $action == idle ]]; then exit 0; fi
    echo web1
    if [[ $action == duplicate ]]; then echo web2; fi ;;
  inspect)
    if [[ $RENEWED_LINEAGE == */smartqr-prod ]]; then echo /etc/smartqr/smartqr-prod/tls /tls false; fi
    echo "/etc/smartqr/${RENEWED_LINEAGE##*/}/tls" /app-tls "$([[ $action == writable ]] && echo true || echo false)" ;;
  port)
    if [[ $action == public ]]; then echo 192.0.2.1:443; fi
    if [[ $action == wildcard ]]; then echo 0.0.0.0:443; fi
    echo 127.0.0.1:18443 ;;
  top) echo 1 nginx; echo "$(cat /tmp/worker) nginx" ;;
  exec)
    [[ $2 == web1 && $3 == nginx ]]
    if [[ $4 == -t ]]; then [[ $action != config ]]; exit; fi
    [[ $4 == -s && $5 == reload && $action != reload ]]
    echo $(( $(cat /tmp/worker) + 1 )) > /tmp/worker ;;
  *) exit 1 ;;
esac
EOF
chmod 755 /usr/bin/docker
echo 2 >/tmp/worker
make_pair() {
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 5 \
    -keyout "$RENEWED_LINEAGE/privkey.pem" -out "$RENEWED_LINEAGE/fullchain.pem" \
    -subj /CN=app.test -addext "subjectAltName=DNS:app.test,DNS:go.test" 2>/dev/null
}
make_pair
RENEWED_LINEAGE=/etc/letsencrypt/live/other bash "$hook"
test ! -e "$dest/current"
bash "$hook" --initialize
test "$(stat -Lc %u:%a "$dest/privkey.pem")" = 101:400
test "$(readlink "$dest/current")" = a
if bash "$hook" --initialize >/dev/null; then exit 1; fi
sha256sum "$dest"/*.pem >/tmp/prior
openssl s_server -quiet -www -accept 127.0.0.1:18443 -cert "$dest/fullchain.pem" -key "$dest/privkey.pem" >/dev/null 2>&1 &
pid=$!
trap 'kill "$pid" || true' EXIT
make_pair
for failure in duplicate writable config reload wrong-served-pair public wildcard; do
  if FAIL=$failure bash "$hook" >/dev/null 2>&1; then echo "Unexpected success $failure"; exit 1; fi
  sha256sum --check --status /tmp/prior
  test "$(readlink "$dest/current")" = a
done
cp "$dest/privkey.pem" "$RENEWED_LINEAGE/privkey.pem"
if bash "$hook" >/dev/null; then exit 1; fi
sha256sum --check --status /tmp/prior
cp "$dest/fullchain.pem" "$RENEWED_LINEAGE/fullchain.pem"
bash "$hook"
grep -q 'smartqr-stage reloaded' "$root/status"
test "$(readlink "$dest/current")" = b
make_pair
FAIL=idle bash "$hook"
grep -q 'smartqr-stage prepared' "$root/status"
cmp "$dest/fullchain.pem" "$RENEWED_LINEAGE/fullchain.pem"
export RENEWED_LINEAGE=/etc/letsencrypt/live/smartqr-prod
root=/etc/smartqr/smartqr-prod
mkdir -p "$root/tls" "$RENEWED_LINEAGE"
make_pair
bash "$hook"
test ! -e "$root/tls/current"
touch "$root/enabled"
printf 'app.test\nwrong.test\n' > "$root/hosts"
if bash "$hook" --initialize >/dev/null; then exit 1; fi
printf 'app.test\ngo.test\n' > "$root/hosts"
bash "$hook" --initialize
grep -q 'smartqr-prod prepared' "$root/status"
if FAIL=public bash "$hook" >/dev/null; then exit 1; fi
echo 192.0.2.1 > "$root/public-ip"
if FAIL=wildcard bash "$hook" >/dev/null; then exit 1; fi
kill "$pid"
wait "$pid" || true
openssl s_server -quiet -www -accept 127.0.0.1:18443 -cert "$root/tls/fullchain.pem" -key "$root/tls/privkey.pem" >/dev/null 2>&1 &
pid=$!
FAIL=public bash "$hook"
grep -q 'smartqr-prod reloaded' "$root/status"
echo 'Scoped reload, atomic rollback, permissions, served TLS, idle renewal and hostname checks passed'
