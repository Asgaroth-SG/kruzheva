#!/usr/bin/env bash
# Synthetic deployment drill. Never run this against the demo or a persistent runner.
set -Eeuo pipefail
umask 077
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
  printf '%s\n' 'This drill requires a disposable GitHub-hosted runner.' >&2
  exit 2
fi
root=$(git -C "$(dirname -- "$0")" rev-parse --show-toplevel)
scratch=$(mktemp -d)
first="$scratch/first/kruzheva"
second="$scratch/restored/kruzheva"
tag="kruzheva-ci-$(basename -- "$scratch" | tr '[:upper:]' '[:lower:]' | tr -cd '[:alnum:]')"
proxy="$tag-caddy"
network="$tag-proxy"
has_proxy_net=0
has_mail_net=0
caddy_started=0
original_started=0
restore_started=0
compose() {
  local project=$1 directory=$2
  shift 2
  docker compose -p "$project" --project-directory "$directory" -f "$directory/compose.server.yaml" "$@"
}
clean() {
  local rc=$?
  trap - EXIT
  set +e
  if (( rc != 0 )); then
    (( caddy_started == 0 )) || docker logs --tail 25 "$proxy"
    (( original_started == 0 )) || compose "$tag-first" "$first" logs --tail 25
    (( restore_started == 0 )) || compose "$tag-restored" "$second" logs --tail 25
  fi
  (( restore_started == 0 )) || compose "$tag-restored" "$second" down --timeout 5
  (( original_started == 0 )) || compose "$tag-first" "$first" down --timeout 5
  (( caddy_started == 0 )) || docker rm -f "$proxy" >/dev/null
  (( has_proxy_net == 0 )) || docker network rm "$network" >/dev/null
  (( has_mail_net == 0 )) || docker network rm mail_net >/dev/null
  rm -rf -- "$scratch"
  exit "$rc"
}
trap clean EXIT
if docker network inspect mail_net >/dev/null 2>&1 || docker image inspect kruzheva-api:local >/dev/null 2>&1; then
  echo 'Refusing to use a runner with a pre-existing mail network or application image.' >&2
  exit 2
fi
bash "$root/scripts/package-kruzheva.sh" HEAD > "$scratch/kit.tar.gz"
mkdir "$scratch/first" "$scratch/restored"
tar --no-same-owner -xzf "$scratch/kit.tar.gz" -C "$scratch/first"
tar --no-same-owner -xzf "$scratch/kit.tar.gz" -C "$scratch/restored"
mkdir "$first/data" "$second/data"
docker network create "$network" >/dev/null
has_proxy_net=1
docker network create --internal mail_net >/dev/null
has_mail_net=1

# Test the shipping Caddy routes with a local CA; no public DNS or ports.
{ printf '{\n  admin off\n  skip_install_trust\n}\n'
  sed 's/^test\.asgaroth\.ru {/https:\/\/localhost {\n    tls internal/' "$second/Caddyfile.site.example"
} > "$scratch/Caddyfile"
chmod 644 "$scratch/Caddyfile"
docker run -d --name "$proxy" --network "$network" --network-alias caddy \
  -p 127.0.0.1::443 \
  --mount "type=bind,src=$scratch/Caddyfile,dst=/etc/caddy/Caddyfile,readonly" \
  --mount "type=bind,src=$second/dist,dst=/srv/kruzheva,readonly" caddy:2 >/dev/null
caddy_started=1
port=$(docker port "$proxy" 443/tcp | sed -n 's/^127\.0\.0\.1:\([0-9][0-9]*\)$/\1/p')
test -n "$port"
for attempt in {1..30}; do
  if docker cp "$proxy:/data/caddy/pki/authorities/local/root.crt" "$scratch/root.crt" 2>/dev/null; then break; fi
  sleep 1
done
test -s "$scratch/root.crt"
export SITE_ORIGIN="https://localhost:$port"
export CADDY_NETWORK="$network" CADDY_CLIENT_IP_PROXY=caddy SMTP_ENABLED=false
export ADMIN_PASSWORD="$(openssl rand -hex 24)"
export RESTORE_CA="$scratch/root.crt"

ready() {
  for attempt in {1..25}; do
    if curl --silent --fail --cacert "$RESTORE_CA" --resolve "localhost:$port:127.0.0.1" \
      --max-time 4 "$SITE_ORIGIN/api/health" -o "$scratch/health.json"; then break; fi
    sleep 1
  done
  test -s "$scratch/health.json"
  python3 -c 'import json,sys; assert json.load(sys.stdin)["ok"] is True' < "$scratch/health.json"
  rm -- "$scratch/health.json"
}
original_started=1
compose "$tag-first" "$first" up -d --build
ready
python3 "$root/scripts/docker-recovery-fixture.py" seed
sudo python3 "$first/scripts/backup-kruzheva-db.py" \
  "$first/data/kruzheva.sqlite" "$scratch/snapshot.sqlite"
compose "$tag-first" "$first" down --timeout 5
original_started=0
sudo install -m 600 "$scratch/snapshot.sqlite" "$second/data/kruzheva.sqlite"
restore_started=1
compose "$tag-restored" "$second" up -d --no-build
ready
python3 "$root/scripts/docker-recovery-fixture.py" verify

container=$(compose "$tag-restored" "$second" ps -q kruzheva-api)
test -n "$container"
test "$(docker inspect --format '{{len .HostConfig.PortBindings}}' "$container")" = '0'
curl -fsS --cacert "$RESTORE_CA" --resolve "localhost:$port:127.0.0.1" "$SITE_ORIGIN/invitation.html" -D "$scratch/headers" -o "$scratch/invitation"
cmp "$scratch/invitation" "$second/dist/invitation.html"
grep -qiE '^x-robots-tag:.*noindex' "$scratch/headers"
grep -qiE '^content-security-policy:.*script-src' "$scratch/headers"
echo 'Verified packaged Compose deployment, trusted local HTTPS, API without published port, and SQLite restoration.'

# Rehearse switching back to the currently deployed demo API image. Keep the
# restored bind mount in place: a code rollback must not rewind its bookings.
baseline=1904a0f6bf6d02aa3afe9dfa8770ff89236565b7
git -C "$root" merge-base --is-ancestor "$baseline" HEAD
mkdir "$scratch/baseline"
bash "$root/scripts/package-kruzheva.sh" "$baseline" > "$scratch/old.tar.gz"
tar --no-same-owner -xzf "$scratch/old.tar.gz" -C "$scratch/baseline"
old_path="$scratch/baseline/kruzheva"
docker build --tag "$tag-rollback:local" -f "$old_path/server/Dockerfile" "$old_path"
docker tag kruzheva-api:local "$tag-candidate:local"
old_id=$(docker image inspect --format '{{.Id}}' "$tag-rollback:local")
candidate_id=$(docker image inspect --format '{{.Id}}' "$tag-candidate:local")
test "$old_id" != "$candidate_id"

switch_api() {
  local image=$1 expected=$2 started actual inner
  started=$(date +%s)
  compose "$tag-restored" "$second" stop --timeout 5 kruzheva-api
  docker tag "$image" kruzheva-api:local
  compose "$tag-restored" "$second" up -d --force-recreate --no-deps --no-build kruzheva-api
  ready
  inner=$(compose "$tag-restored" "$second" ps -q kruzheva-api)
  test -n "$inner"
  actual=$(docker inspect --format '{{.Image}}' "$inner")
  test "$actual" = "$expected"
  python3 "$root/scripts/docker-recovery-fixture.py" verify
  printf 'Verified %s against the unchanged restored volume in %s s.\n' "$image" "$(( $(date +%s) - started ))"
}

switch_api "$tag-rollback:local" "$old_id"
switch_api "$tag-candidate:local" "$candidate_id"
