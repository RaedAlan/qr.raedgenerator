#!/bin/bash
# Install root-owned. No shell configuration or operator-writable paths.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
case "${RENEWED_LINEAGE:-}" in
  /etc/letsencrypt/live/smartqr-prod) project=smartqr-prod ;;
  /etc/letsencrypt/live/smartqr-stage) project=smartqr-stage ;;
  *) exit 0 ;;
esac
root="/etc/smartqr/$project"
dest="$root/tls"
[[ -f "$root/enabled" ]] || exit 0
for dir in /etc/smartqr "$root" "$dest"; do
  [[ ! -L $dir && $(stat -c %u "$dir") == 0 && -z $(find "$dir" -maxdepth 0 -perm /022 -print) ]]
done
exec 9>"$root/renew.lock"
flock -w 15 9
mapfile -t hosts < "$root/hosts"
if [[ $project == smartqr-stage ]]; then
  [[ ${#hosts[@]} == 1 ]]
else
  [[ ${#hosts[@]} == 2 && ${hosts[0]} != "${hosts[1]}" ]]
fi
previous=
slot=a
if [[ -L "$dest/current" ]]; then
  previous=$(readlink "$dest/current")
  [[ $previous == a || $previous == b ]]
  if [[ $previous == a ]]; then slot=b; fi
fi
install -d -m 0755 "$dest/$slot"
for file in fullchain.pem privkey.pem; do
  install -o 101 -g 101 -m 0400 "$RENEWED_LINEAGE/$file" "$dest/$slot/$file"
  if [[ ! -L "$dest/$file" ]]; then ln -s "current/$file" "$dest/$file"; fi
  test "$(readlink "$dest/$file")" = "current/$file"
done
chain="$dest/$slot/fullchain.pem"
openssl x509 -in "$chain" -checkend 86400 -noout
for host in "${hosts[@]}"; do
  [[ $host =~ ^[a-z0-9][a-z0-9.-]+$ ]]
  openssl x509 -in "$chain" -noout -checkhost "$host" | grep -Fq ' does match certificate'
done
cert=$(openssl x509 -in "$chain" -pubkey -noout)
key=$(openssl pkey -in "$dest/$slot/privkey.pem" -pubout)
[[ -n $cert && $cert == "$key" ]]
fingerprint=$(openssl x509 -in "$chain" -noout -sha256 -fingerprint)
if [[ ${1:-} == --initialize ]]; then
  # Seed the new directory before the operator switches the web bind mount.
  [[ -z $previous ]]
  web=
else
  web=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=web")
fi
[[ "$web" != *$'\n'* ]]
workers() { docker top "$web" -eo pid,comm | awk '$2=="nginx"{print $1}'; }
if [[ -n $web ]]; then
  [[ -n $previous ]]
  mounts=$(docker inspect -f '{{range .Mounts}}{{println .Source .Destination .RW}}{{end}}' "$web")
  grep -Fxq "$dest /app-tls false" <<< "$mounts"
  if [[ $project == smartqr-prod ]]; then grep -Fxq "$dest /tls false" <<< "$mounts"; fi
  bind=$(docker port "$web" 8443/tcp)
  port=
  seen_public=false
  while IFS= read -r endpoint; do
    if [[ $endpoint =~ ^127\.0\.0\.1:([0-9]{1,5})$ && -z $port ]]; then
      port=${BASH_REMATCH[1]}
    else
      [[ $project == smartqr-prod && $seen_public == false && -f $root/public-ip ]]
      ip=$(cat "$root/public-ip")
      [[ $ip =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ && $ip != 0.0.0.0 && $endpoint == "$ip:443" ]]
      seen_public=true
    fi
  done <<< "$bind"
  [[ -n $port ]]
  before=$(workers)
  [[ -n $before ]]
fi
activate() {
  ln -sfnT "$1" "$dest/.next"
  mv -Tf "$dest/.next" "$dest/current"
}
rollback() {
  trap - EXIT
  echo "Smart QR certificate check failed for $project. Restoring previous pair." >&2
  activate "$previous"
  if [[ -n $web ]]; then
    docker exec "$web" nginx -t && docker exec "$web" nginx -s reload || echo 'Manual Nginx recovery required' >&2
  fi
  exit 1
}
if [[ -n $previous ]]; then trap rollback EXIT; fi
activate "$slot"
if [[ -n $web ]]; then
  docker exec "$web" nginx -t
  docker exec "$web" nginx -s reload
  changed=false
  for attempt in {1..20}; do
    sleep 0.5
    after=$(workers)
    if [[ -n $after ]] && grep -Fvxq -f <(printf '%s\n' "$before") <<< "$after"; then
      changed=true
      break
    fi
  done
  [[ $changed == true ]]
  for host in "${hosts[@]}"; do
    served=$(timeout 8 openssl s_client -connect "127.0.0.1:$port" -servername "$host" </dev/null 2>/dev/null |
      openssl x509 -noout -fingerprint -sha256)
    test "$served" = "$fingerprint"
  done
  result=reloaded
else
  result=prepared
fi
printf '%s %s %s %s\n' "$(date -u +%FT%TZ)" "$project" "$result" "$fingerprint" > "$root/.status"
mv -Tf "$root/.status" "$root/status"
trap - EXIT
echo "$project TLS $result"
