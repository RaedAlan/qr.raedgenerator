#!/usr/bin/env bash
set -euo pipefail
umask 077
work=$(mktemp -d /tmp/smartqr-cron.XXXXXXXX)
[[ $work == /tmp/smartqr-cron.???????? ]]
trap 'rm -rf -- "$work"' EXIT
cp "$(dirname "$0")/run" "$work/run"
cd "$work"
mkdir -p infra/scripts
export PATH="$work:$PATH"
unset BACKUP_HEARTBEAT_FILE MONITOR_HEARTBEAT_FILE
echo 'RELEASE_DIR=$PWD' > ops.env
printf '%s\n' '#!/bin/bash' 'echo "$*" >> events' > logger
chmod 700 logger
echo 'echo ran >> calls; exit "${RESULT:-0}"' > infra/scripts/backup.sh
cp infra/scripts/{backup,monitor}.sh
cat > infra/scripts/heartbeat.py <<'PY'
import sys
assert sys.argv[1:] in [["/backup.key","ok"], ["/monitor.key","fail"]]
sys.exit(int(sys.argv[1] == "/monitor.key"))
PY
check() {
  local code=0
  bash run "$1" || code=$?
  [[ $code == "$2" && $(tail -1 events) == "-t smartqr -- job=$1 exit=$2 heartbeat=$3" ]]
}
check backup 1 failed
export BACKUP_HEARTBEAT_FILE=/backup.key MONITOR_HEARTBEAT_FILE=/monitor.key
check backup 0 sent
RESULT=42 check monitor 42 failed
(
  exec 8>backup.lock
  flock -n 8
  check backup 75 skipped
)
[[ $(wc -l < calls) == 3 ]]
echo 'Cron delivery, failure and contention checks passed'
