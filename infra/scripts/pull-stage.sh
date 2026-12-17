#!/usr/bin/env bash
# Run with Git Bash on the independent recovery PC. No remote Docker access.
set -euo pipefail
umask 077
export MSYS_NO_PATHCONV=1
openssh="$(cygpath -u "$WINDIR")/System32/OpenSSH"
source "$(dirname "$0")/stage-copy.sh"
cd "$(cygpath -u "$LOCALAPPDATA")/SmartQR/stage"
mkdir -p archives
cd archives
ssh_opts=(-o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=12)
fetch_archive() {
  "$openssh/scp.exe" -S "$WINDIR/System32/OpenSSH/ssh.exe" "${ssh_opts[@]}" \
    "server:smartqr-stage/snapshots/$1" "$2" </dev/null
}
line=$("$openssh/ssh.exe" -n "${ssh_opts[@]}" server \
  'cd ~/smartqr-stage/snapshots && set -o pipefail && cat smartqr-stage-*.manifest | LC_ALL=C sort | tail -1')
accept_stage_copy "$line"
