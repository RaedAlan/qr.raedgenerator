#!/usr/bin/env bash
set -euo pipefail
umask 077
dir=$(mktemp -d)
trap 'rm -f "$dir/key" "$dir/hosts"; rmdir "$dir"' EXIT
printf '%s\n' "${DEPLOY_KEY:?}" > "$dir/key"
printf '%s\n' "${KNOWN_HOSTS:?}" > "$dir/hosts"
unset DEPLOY_KEY KNOWN_HOSTS
# Only gh needs the token in its environment. Keep it out of SSH and browser probes.
export -n GH_TOKEN
main_sha() {
  GH_TOKEN="$GH_TOKEN" gh api repos/RaedAlan/qr.raedgenerator/commits/main --jq .sha
}
head_sha=$(main_sha)
[[ $head_sha == "$GITHUB_SHA" && $APP_HOST =~ ^[a-z0-9.-]+$ ]]
# The receiver rolls back on timeout or EOF before confirmation.
coproc SWITCH { ssh -F /dev/null -T -i "$dir/key" -o BatchMode=yes -o IdentitiesOnly=yes \
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$dir/hosts" -o ConnectTimeout=10 \
  -o ServerAliveInterval=10 -o ServerAliveCountMax=3 "qr-release@$APP_HOST" release; }
pid=$SWITCH_PID
printf '%s %s %s %s\n%s\n' "$GITHUB_SHA" "$GITHUB_RUN_ID" "$API_DIGEST" "$WEB_DIGEST" "$GH_TOKEN" >&"${SWITCH[1]}"
read -rt 480 -r state <&"${SWITCH[0]}"
[[ $state == "READY $GITHUB_SHA" ]]
if node infra/scripts/live-check.mjs --public &&
  current=$(main_sha) && [[ $current == "$GITHUB_SHA" ]]; then
  unset GH_TOKEN
  printf 'confirm\n' >&"${SWITCH[1]}"
  wait "$pid"
  printf 'Confirmed run=%s sha=%s api=%s web=%s\n' \
    "$GITHUB_RUN_ID" "$GITHUB_SHA" "$API_DIGEST" "$WEB_DIGEST" | tee -a "$GITHUB_STEP_SUMMARY"
else
  unset GH_TOKEN
  echo "::error::Live check or authenticated main verification failed. Requesting rollback."
  printf 'rollback\n' >&"${SWITCH[1]}"
  wait "$pid" || echo "::error::Inspect receiver recovery log"
  node infra/scripts/live-check.mjs
  exit 1
fi
