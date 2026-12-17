#!/usr/bin/env bash
set -euo pipefail
umask 077
scripts=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d /tmp/smartqr-switch.XXXXXXXX)
[[ $work == /tmp/smartqr-switch.???????? ]]
trap 'rm -rf -- "$work"' EXIT
export HOME=$work PATH="$work:$PATH"
root=$work/smartqr-stage
mkdir -p "$root"/{private,snapshots,8d91cdf,tools-8d91cdf}
cp "$scripts/../../compose.production.yaml" "$root/8d91cdf/"
touch "$root/tools-8d91cdf/mapping.sql"
cat > "$root/private/stage.env" <<EOF
APP_HOST=staging-app.test
REDIRECT_HOST=go.staging-app.test
HTTPS_PORT=18443
INDEXABLE=false
RELEASE=8d91cdf
TLS_DIR=$root/private/tls
EOF
tag=smartqr-stage-20261215T202943Z
printf fixture > "$root/snapshots/$tag.dump.gpg"
hash=$(sha256sum "$root/snapshots/$tag.dump.gpg" | cut -d' ' -f1)
echo "$tag $hash $hash" > "$root/snapshots/$tag.manifest"
cat > "$work/sudo" <<'MOCK'
#!/usr/bin/env bash
set -eu
echo "$*" >> "$HOME/log"
case "$*" in
  -v) ;;
  "docker inspect -f {{index "*) echo smartqr-stage;;
  "docker inspect -f {{.State.Health.Status}}"*) echo healthy;;
  "docker start smartqr-stage-"*|"docker stop smartqr-stage-"*|"openssl x509 "*|"env RELEASE=5de261f "*" build api web") ;;
  "docker image inspect "*) echo "${!#}";;
  "docker inspect -f {{.Id}}"*) echo db-id;;
  "docker inspect -f {{range "*) echo smartqr-stage_records;;
  "docker inspect -f {{.Image}}"*) echo "${!#%-1}:$(cat "$HOME/current")";;
  "docker port "*) echo 127.0.0.1:18443;;
  "docker exec "*) printf fixture;;
  "docker build "*) cat >/dev/null;;
  "env RELEASE="*" up "*"api web")
    echo "${2#RELEASE=}" > "$HOME/current"
    if [[ $2 == *drill* && -f $HOME/fail ]]; then exit 2; fi;;
  "env RELEASE=8d91cdf "*" stop web api db"|"docker ps "*|"docker volume inspect "*) ;;
  *) exit 3;;
esac
MOCK
cat > "$work/curl" <<'MOCK'
#!/usr/bin/env bash
case "$*" in
  *go.staging-*/fixture) echo 410;;
  *go.staging-*/health/redirect)
    if [[ $(cat "$HOME/current") == 5de261f ]]; then echo "302 https://staging-app.test/status"; else echo 404; fi;;
  *go.staging-*) echo 404;;
  */ready) echo '{"status":"ready"}';;
  *) echo 'X-Robots-Tag: noindex';;
esac
MOCK
chmod 700 "$work/sudo" "$work/curl"
[[ $(command -v sudo) == "$work/sudo" && $(command -v curl) == "$work/curl" ]]
echo 8d91cdf > "$work/current"
drill() { bash "$scripts/stage-rollback.sh" "$1" --stop-idle; }
if drill "$(printf %064d 0)"; then exit 1; fi
test ! -e "$work/log"
touch "$work/fail"
if drill "$hash"; then exit 1; fi
test "$(cat "$work/current")" = 8d91cdf
grep -q 'RELEASE=8d91cdf-drill-' "$work/log"
grep -q 'RELEASE=8d91cdf .* up ' "$work/log"
if grep -q ' stop ' "$work/log"; then exit 1; fi
rm "$work/fail"
drill "$hash"
test "$(cat "$work/current")" = 8d91cdf
grep -q ' stop web api db' "$work/log"
echo "Mock rollback, digest refusal and failure recovery passed"
mkdir -p "$root"/{8d91cdf,5de261f}/{packages/database/prisma,infra/docker}
touch "$root"/{8d91cdf,5de261f}/infra/docker/grants.sql
cp "$root/8d91cdf/compose.production.yaml" "$root/5de261f/"
(cd "$root/5de261f" && sha256sum compose.production.yaml > ../5de261f.sha256)
cp "$scripts"/{stage-snapshot.sh,mapping.sql} "$root/tools-8d91cdf/"
echo 'APP_TLS_DIR=/etc/smartqr/smartqr-stage/tls' >> "$root/private/stage.env"
echo "$tag 5506b81ba1adf6440f9e3215add2fce5430b52004be86144535999bd1b8f4868 $hash" > "$root/snapshots/$tag.manifest"
echo fixture > "$root/recovery-stage.asc"
cat > "$work/gpg" <<'MOCK'
#!/bin/bash
if [[ $* == *--show-keys* ]]; then echo 'fpr:::::::::0000000000000000000000000000000000000000:'; else cat; fi
MOCK
chmod 700 "$work/gpg"
touch "$root/5de261f/packages/database/prisma/changed"
if bash "$scripts/stage-rollback.sh" --upgrade 5de261f --stop-idle >/dev/null; then exit 1; fi
rm "$root/5de261f/packages/database/prisma/changed"
bash "$scripts/stage-rollback.sh" --upgrade 5de261f --stop-idle
test "$(cat "$work/current")" = 8d91cdf
grep -q 'RELEASE=5de261f .* up ' "$work/log"
echo "Candidate upgrade and schema drift refusal passed"
