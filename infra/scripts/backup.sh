#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${BACKUP_DIR:?}" "${RECIPIENT:?use full GPG fingerprint}" "${COMPOSE_PROJECT_NAME:?}"
[[ $COMPOSE_PROJECT_NAME =~ ^smartqr-(local|stage|prod)$ && $RECIPIENT =~ ^[A-Fa-f0-9]{40}$ ]]
if [[ -n ${B2_KEY_FILE:-} ]]; then
  [[ $COMPOSE_PROJECT_NAME != smartqr-local && -z ${OFFSITE:-} && $B2_KEY_FILE == /*.key ]]
elif [[ $COMPOSE_PROJECT_NAME != smartqr-local ]]; then
  : "${OFFSITE:?configure an SSH target or B2_KEY_FILE}"
fi
mkdir -p "$BACKUP_DIR"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
name="$COMPOSE_PROJECT_NAME-$stamp.dump.gpg"
tmp=$(mktemp "$BACKUP_DIR/.partial.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
docker compose exec -T db pg_dump -U postgres -Fc --no-owner --no-acl smartqr |
  gpg --batch --trust-model always --recipient "$RECIPIENT" --encrypt > "$tmp"
test -s "$tmp"
test ! -e "$BACKUP_DIR/$name"
mv "$tmp" "$BACKUP_DIR/$name"
if [[ -n ${B2_KEY_FILE:-} ]]; then
  python3 -I "$(dirname "$0")/b2_upload.py" "$BACKUP_DIR/$name"
elif [[ -n ${OFFSITE:-} ]]; then
  [[ $OFFSITE =~ ^[a-zA-Z0-9_]+[a-zA-Z0-9_-]*:/[a-zA-Z0-9_/-]+$ ]]
  scp -o BatchMode=yes -o StrictHostKeyChecking=yes "$BACKUP_DIR/$name" "$OFFSITE/$name"
fi
touch -r "$BACKUP_DIR/$name" "$BACKUP_DIR/$COMPOSE_PROJECT_NAME.success"
# Restrict local rotation to this project's completed archives, after a successful copy.
find "$BACKUP_DIR" -maxdepth 1 -type f -name "$COMPOSE_PROJECT_NAME-????????T??????Z.dump.gpg" -mtime +6 -delete
printf '%s\n' "$name"
