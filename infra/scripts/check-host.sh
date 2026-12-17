#!/usr/bin/env bash
# Read-only host assessment and disposable test with synthetic TLS material.
set -euo pipefail
umask 077
[[ $EUID != 0 ]]
cd "$(dirname "$(realpath "$0")")"
sha256sum --check --strict <<'EOF'
a530c9f528c08e12b1844870afa865df35e26c928887f8e6eea85a880e3fc68a  renew.sh
d85b1112dd2bc8699df0c9396a7833104710b4a6d748e8f95a31989e3cd72fcf  test-renew.sh
EOF
sudo -v
hook=/etc/smartqr/renew
deploy=/etc/letsencrypt/renewal-hooks/deploy/90-smartqr
check_prior() {
  sudo test "$hook" -ef "$deploy"
  for file in "$hook" "$deploy"; do
    sudo test ! -L "$file"
    [[ $(sudo stat -c %u:%g:%a "$file") == 0:0:750 ]]
    [[ $(sudo sha256sum "$file" | cut -d' ' -f1) == b131563a560812241831fdecef51811623ae93f8178b75a8800ebd65eb4ee996 ]]
  done
  echo 'Original renewal hook and hard link intact'
}
check_prior
for cert in smartqr-stage smartqr-prod; do
  sudo openssl x509 -in "/etc/letsencrypt/live/$cert/fullchain.pem" -noout -dates -ext subjectAltName -checkend 1209600
done
sudo docker system df
sudo docker ps --format '{{.Names}} {{.Ports}}'
sudo ufw status verbose
sudo nft list ruleset | sha256sum
ss -ltn
df -h /
free -m
sudo docker run --rm --network none --memory 256m --cpus 1 --pids-limit 96 \
  --mount "type=bind,src=$PWD/renew.sh,dst=/checks/renew.sh,readonly" \
  --mount "type=bind,src=$PWD/test-renew.sh,dst=/checks/test-renew.sh,readonly" \
  --entrypoint bash postgres:17 /checks/test-renew.sh
check_prior
