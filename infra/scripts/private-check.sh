#!/usr/bin/env bash
# Run from the trusted release directory on Linux in a clean root shell.
set -euo pipefail
[[ $# == 1 && ( $1 == validate || $1 == smoke ) ]]
file=/etc/smartqr/prod/release.env
tls=/etc/smartqr/smartqr-prod/tls
[[ $EUID == 0 && -f $file && ! -L $file && $(stat -c %u:%a "$file") == 0:600 ]]
[[ $COMPOSE_FILE == compose.production.yaml && $COMPOSE_PROJECT_NAME == smartqr-prod && $COMPOSE_ENV_FILES == "$file" ]]
grep -Fxq "TLS_DIR=$tls" "$file"
grep -Fxq INDEXABLE=false "$file"
# Reject duplicate keys, interpolation, alternate mounts and shell overrides.
declare -A config
while IFS= read -r line || [[ -n $line ]]; do
  [[ $line =~ ^([A-Z_]+)=([A-Za-z0-9_@./+-]+)$ ]]
  key=${BASH_REMATCH[1]}
  case "$key" in
    APP_HOST|REDIRECT_HOST|HTTPS_PORT|TLS_DIR|INDEXABLE|MAIL_FROM|RELEASE|RESOURCE_LIMIT|DB_PASSWORD|API_PASSWORD|RESEND_API_KEY) ;;
    *) exit 1 ;;
  esac
  [[ ! -v $key && ! -v config[$key] ]]
  config[$key]=${BASH_REMATCH[2]}
done < "$file"
[[ ${#config[@]} == 11 && ! -v APP_TLS_DIR && ! -v PUBLIC_IPV4 && ! -v PUBLIC_HTTPS_PORT ]]
run=(docker run --rm --pull never --read-only --cap-drop ALL --security-opt no-new-privileges
  -v "$PWD/infra/scripts:/checks:ro")
image=node:24-alpine
docker compose config --format json |
  "${run[@]}" -i --network none --cap-add DAC_OVERRIDE -v "$file:$file:ro" -v "$tls:$tls:ro" \
    -e COMPOSE_FILE -e COMPOSE_PROJECT_NAME -e COMPOSE_ENV_FILES \
    "$image" node /checks/check-env.mjs "$file" prod --private-compose-stdin
if [[ $1 == smoke ]]; then
  # The networked process receives only public values and the public chain.
  "${run[@]}" --network host -v "$(realpath "$tls/fullchain.pem"):/cert/fullchain.pem:ro" \
    -e TLS_DIR=/cert -e INDEXABLE=false -e "APP_HOST=${config[APP_HOST]}" \
    -e "REDIRECT_HOST=${config[REDIRECT_HOST]}" -e "HTTPS_PORT=${config[HTTPS_PORT]}" \
    "$image" node /checks/smoke.mjs
fi
