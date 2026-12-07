#!/bin/sh
# The web app's live client against the storage service's live server (contracts/live.md), opt-in
# and never in CI. Starts a throwaway Postgres in Docker, a stand-in key set (./jwks-server.mjs)
# and the storage service from a checkout, runs ./interop.test.ts, then stops all of it.
#
#   apps/web/test/live/run.sh [checkout with the server; default: this one]
#
# Ports (outside the stack's 4300 block): Postgres 5547, storage 5603, the key set 5604; set
# LIVE_INTEROP_PG_PORT, LIVE_INTEROP_STORAGE_PORT or LIVE_INTEROP_JWKS_PORT to move them. The
# server builds into the checkout's own target folder (CARGO_TARGET_DIR to put it elsewhere).
set -eu

here="$(cd "$(dirname "$0")" && pwd)"
web="$(cd "$here/../.." && pwd)"
server="$(cd "${1:-$web/../..}" && pwd)"
pg_port="${LIVE_INTEROP_PG_PORT:-5547}"
storage_port="${LIVE_INTEROP_STORAGE_PORT:-5603}"
jwks_port="${LIVE_INTEROP_JWKS_PORT:-5604}"
target="${CARGO_TARGET_DIR:-$server/target}"
work="$(mktemp -d)"
container="otterflo-live-interop-$$"
service_token="live-interop-$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
pids=""

cleanup() {
  for pid in $pids; do kill "$pid" 2>/dev/null || true; done
  docker rm -f "$container" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT INT TERM

echo "Postgres on $pg_port (throwaway container $container)"
docker run -d --rm --name "$container" -e POSTGRES_USER=interop -e POSTGRES_PASSWORD=interop -e POSTGRES_DB=interop \
  -p "127.0.0.1:$pg_port:5432" postgres:18-alpine >/dev/null
until docker exec "$container" pg_isready -U interop -d interop >/dev/null 2>&1; do sleep 1; done

echo "Building the storage service from $server"
(cd "$server" && CARGO_TARGET_DIR="$target" cargo build -q -p otterflo-storage)

echo "Key set on $jwks_port"
KEY_FILE="$work/key.json" JWKS_PORT="$jwks_port" node "$here/jwks-server.mjs" >"$work/jwks.log" 2>&1 &
pids="$pids $!"
until [ -s "$work/key.json" ]; do sleep 0.2; done

echo "Storage service on $storage_port (log: $work/storage.log while it runs)"
mkdir -p "$work/chunks"
env -i PATH="$PATH" HOME="$HOME" OTTERFLO_ROOT_ENV=off RUST_LOG="${RUST_LOG:-warn}" \
  STORAGE_PORT="$storage_port" DATABASE_URL="postgres://interop:interop@127.0.0.1:$pg_port/interop" \
  STORAGE_BACKEND=local STORAGE_LOCAL_DIR="$work/chunks" \
  JWKS_URL="http://127.0.0.1:$jwks_port/.well-known/jwks.json" SERVICE_TOKEN="$service_token" \
  "$target/debug/otterflo-storage" >"$work/storage.log" 2>&1 &
pids="$pids $!"
tries=0
until curl -fsS "http://127.0.0.1:$storage_port/health" >/dev/null 2>&1; do
  tries=$((tries + 1))
  if [ "$tries" -gt 120 ]; then
    echo "The storage service didn't start:" >&2
    tail -20 "$work/storage.log" >&2
    exit 1
  fi
  sleep 0.5
done

cd "$web"
status=0
LIVE_INTEROP_STORAGE_URL="http://127.0.0.1:$storage_port" LIVE_INTEROP_KEY_FILE="$work/key.json" \
  LIVE_INTEROP_SERVICE_TOKEN="$service_token" npx vitest run --config test/live/vitest.config.ts || status=$?
if [ "$status" -ne 0 ]; then
  echo "The storage service's log:" >&2
  tail -40 "$work/storage.log" >&2
fi
exit "$status"
