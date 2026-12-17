#!/usr/bin/env bash
# No Docker socket, live credentials or network access needed.
set -euo pipefail
umask 077
scripts=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d /tmp/smartqr-transfer.XXXXXXXX)
[[ $work == /tmp/smartqr-transfer.???????? ]]
trap 'rm -rf -- "$work"' EXIT
export BACKUP_DIR="$work/copies" PATH="$work:$PATH" COMPOSE_PROJECT_NAME=smartqr-stage
export B2_KEY_FILE="$work/upload.key" RECIPIENT=0000000000000000000000000000000000000000
unset OFFSITE
mkdir "$BACKUP_DIR"
cat > "$work/docker" <<'MOCK'
#!/usr/bin/env bash
echo fixture
MOCK
cat > "$work/gpg" <<'MOCK'
#!/usr/bin/env bash
read -r line
[[ $line == fixture ]] || exit 1
echo ciphertext
MOCK
cat > "$work/python3" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ $1 == -I && $2 == */b2_upload.py && $(cat "$3") == ciphertext ]]
[[ ${FAIL:-} != yes ]]
MOCK
cat > "$work/scp" <<'MOCK'
#!/usr/bin/env bash
[[ $* == *StrictHostKeyChecking=yes* && ${!#} == archive:/private/smartqr-stage-*.dump.gpg ]]
MOCK
for name in docker gpg python3 scp; do
  chmod 700 "$work/$name"
  test "$(command -v "$name")" = "$work/$name"
done
backup() { bash "$scripts/backup.sh"; }
old="$BACKUP_DIR/smartqr-stage-20200101T000000Z.dump.gpg"
marker="$BACKUP_DIR/smartqr-stage.success"
touch -d '10 days ago' "$old" "$marker"
if OFFSITE=archive:/private backup; then exit 1; fi
if FAIL=yes backup; then exit 1; fi
test -f "$old"
test "$(stat -c %Y "$marker")" = "$(stat -c %Y "$old")"
test "$(find "$BACKUP_DIR" -name '*.dump.gpg' | wc -l)" -eq 2
export BACKUP_DIR="$work/accepted"
backup
test -f "$BACKUP_DIR/smartqr-stage.success"
export BACKUP_DIR="$work/ssh"
unset B2_KEY_FILE
OFFSITE=archive:/private backup
test -f "$BACKUP_DIR/smartqr-stage.success"
echo 'Failed transfers preserve old files and marker. Both transfer modes passed with mocks.'
