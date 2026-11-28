#!/usr/bin/env bash
# The workspace view on E2B, live (contracts/workspace-view.md, "Runs"; apps/runner/tests/e2b_view.rs).
# Run it from anywhere, with the stack up (make up) and E2B_API_KEY in apps/runner/.env:
#
#   apps/runner/scripts/e2b-view.sh
#
# 1. Development only: opens a temporary cloudflared quick tunnel (no account; it ends when its
#    container stops) to the storage proxy the test starts in the runner's container on port 4312.
#    The proxy takes a run's view token and nothing else, and forwards only the routes the view uses.
# 2. Runs apps/runner/tests/e2b_view.rs there: an E2B sandbox given FUSE as a template would have
#    it, the runner's WORKSPACE_VIEW=fuse path on it, and the read recorded in run_roots.
# 3. Always: stops the tunnel, and says what was exposed and for how long.
#
# It turns nothing on in the product: the runner stays WORKSPACE_VIEW=copy. It costs a little E2B
# time and never prints the key. The report goes to target/e2b-view/.
set -euo pipefail

cd "$(dirname "$0")/../../.."
compose="docker compose -p otterflo -f .docker/docker-compose.dev.yml"
# Released 2026-11-17: at least 7 days old (docs/development.md, "Package age").
CLOUDFLARED_IMAGE=cloudflare/cloudflared:2026.11.1
TUNNEL=otterflo-e2b-view-tunnel
PORT=4312
mkdir -p target/e2b-view
report="target/e2b-view/report-$(date +%Y%m%d-%H%M%S).txt"
say() { printf '%s\n' "$*" | tee -a "$report"; }

opened=""
finish() {
  if [ -n "$opened" ]; then
    docker rm -f "$TUNNEL" >/dev/null 2>&1 || true
    closed=$(date +%s)
    say "Tunnel closed. Exposed: the test's storage proxy (http://runner:$PORT) at ${url:-?}, from $(date -r "$opened" '+%H:%M:%S' 2>/dev/null || date -d "@$opened" '+%H:%M:%S') to $(date -r "$closed" '+%H:%M:%S' 2>/dev/null || date -d "@$closed" '+%H:%M:%S') ($((closed - opened)) seconds)."
  fi
  say "Report: $report"
}
trap finish EXIT

say "== E2B workspace view, $(date -u '+%Y-%m-%d %H:%M UTC')"
opened=$(date +%s)
docker run -d --rm --name "$TUNNEL" --network otterflo_default "$CLOUDFLARED_IMAGE" tunnel --no-autoupdate --url "http://runner:$PORT" >/dev/null
url=""
for _ in $(seq 1 60); do
  url=$(docker logs "$TUNNEL" 2>&1 | grep -o 'https://[a-z0-9]*-[a-z0-9-]*\.trycloudflare\.com' | head -1 || true)
  if [ -n "$url" ]; then break; fi
  sleep 1
done
if [ -z "$url" ]; then say "Stopped: no tunnel to the storage proxy"; exit 1; fi
say "  storage proxy: $url"

$compose exec -T -e CARGO_TARGET_DIR=/repo/target/e2b-view -e OTTERFLO_RUNNER_E2B=1 -e E2B_VIEW_STORAGE_PROXY_URL="$url" -e E2B_VIEW_PROXY_PORT="$PORT" runner \
  cargo test -q -p otterflo-runner --test e2b_view -- --nocapture 2>&1 | tee -a "$report"
