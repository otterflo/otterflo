#!/usr/bin/env bash
# The workspace view and the registry proxy on E2B, live (contracts/workspace-view.md, "Runs";
# contracts/agent-runs.md, "Registry proxy"; apps/runner/tests/e2b_view.rs). Run it from anywhere,
# with the stack up (make up), the OpenCode template built
# (otterflo-runner e2b-templates --build opencode) and E2B_API_KEY in apps/runner/.env:
#
#   apps/runner/scripts/e2b-view.sh
#
# 1. Development only: opens two temporary cloudflared quick tunnels (no account; each ends when
#    its container stops): one to the storage proxy the test starts in the runner's container on
#    port 4312, which takes a run's view token and nothing else and forwards only the routes the
#    view uses; and a TCP one to the registry proxy the test starts on port 4314, which takes a
#    run's token and opens tunnels to the package registries only. Its client, cloudflared for
#    linux/amd64 (from the same image), runs in the sandbox, standing in for the TLS that fronts
#    the registry proxy in production.
# 2. Runs apps/runner/tests/e2b_view.rs there: an internal E2B sandbox from the product's
#    template, the runner's WORKSPACE_VIEW=fuse path on it, lazy reads, the read recorded in
#    run_roots, the view out of the agent's reach, and installs through the registry proxy.
# 3. Always: stops the tunnels, and says what was exposed and for how long.
#
# It costs a little E2B time and never prints the key. The report goes to target/e2b-view/.
set -euo pipefail

cd "$(dirname "$0")/../../.."
compose="docker compose -p otterflo -f .docker/docker-compose.dev.yml"
# Released 2026-11-17: at least 7 days old (docs/development.md, "Package age").
CLOUDFLARED_IMAGE=cloudflare/cloudflared:2026.11.1
TUNNEL=otterflo-e2b-view-tunnel
REGISTRY_TUNNEL=otterflo-e2b-view-registry
PORT=4312
REGISTRY_PORT=4314
mkdir -p target/e2b-view
report="target/e2b-view/report-$(date +%Y%m%d-%H%M%S).txt"
say() { printf '%s\n' "$*" | tee -a "$report"; }

opened=""
finish() {
  if [ -n "$opened" ]; then
    docker rm -f "$TUNNEL" "$REGISTRY_TUNNEL" >/dev/null 2>&1 || true
    closed=$(date +%s)
    say "Tunnels closed. Exposed: the test's registry proxy (tcp://runner:$REGISTRY_PORT) at ${registry:-?}, and the test's storage proxy (http://runner:$PORT) at ${url:-?}, from $(date -r "$opened" '+%H:%M:%S' 2>/dev/null || date -d "@$opened" '+%H:%M:%S') to $(date -r "$closed" '+%H:%M:%S' 2>/dev/null || date -d "@$closed" '+%H:%M:%S') ($((closed - opened)) seconds)."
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
docker run -d --rm --name "$REGISTRY_TUNNEL" --network otterflo_default "$CLOUDFLARED_IMAGE" tunnel --no-autoupdate --url "tcp://runner:$REGISTRY_PORT" >/dev/null
registry=""
for _ in $(seq 1 60); do
  registry=$(docker logs "$REGISTRY_TUNNEL" 2>&1 | grep -o 'https://[a-z0-9]*-[a-z0-9-]*\.trycloudflare\.com' | head -1 || true)
  if [ -n "$registry" ]; then break; fi
  sleep 1
done
if [ -z "$registry" ]; then say "Stopped: no tunnel to the registry proxy"; exit 1; fi
say "  registry proxy (TCP): $registry"
# The tunnel's client for the sandbox (E2B's machines are x86_64), into the runner's container,
# whose target folder is a volume of its own.
client=/repo/target/e2b-view/cloudflared-amd64
if ! $compose exec -T runner test -x "$client"; then
  docker pull -q --platform linux/amd64 "$CLOUDFLARED_IMAGE" >/dev/null
  holder=$(docker create --platform linux/amd64 "$CLOUDFLARED_IMAGE")
  docker cp "$holder:/usr/local/bin/cloudflared" - | $compose exec -T runner sh -c "mkdir -p /repo/target/e2b-view && tar -x -C /repo/target/e2b-view && mv /repo/target/e2b-view/cloudflared $client"
  docker rm "$holder" >/dev/null
fi

$compose exec -T -e CARGO_TARGET_DIR=/repo/target/e2b-view -e OTTERFLO_RUNNER_E2B=1 -e E2B_VIEW_STORAGE_PROXY_URL="$url" -e E2B_VIEW_PROXY_PORT="$PORT" \
  -e E2B_VIEW_REGISTRY_TUNNEL="$registry" -e E2B_VIEW_REGISTRY_PORT="$REGISTRY_PORT" -e E2B_VIEW_CLOUDFLARED="$client" runner \
  cargo test -q -p otterflo-runner --test e2b_view -- --nocapture 2>&1 | tee -a "$report"
