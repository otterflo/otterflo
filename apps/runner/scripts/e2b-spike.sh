#!/usr/bin/env bash
# The E2B spike, live (contracts/agent-runs.md, "E2B sandboxes"; apps/runner/README.md, "E2B").
# Run it from anywhere, with the stack up (make up) and E2B_API_KEY in apps/runner/.env:
#
#   apps/runner/scripts/e2b-spike.sh
#
# 1. Builds the OpenCode and built-in agent templates on E2B, private to the E2B team (Claude
#    Code's too with E2B_SPIKE_CLAUDE_CODE=1; it holds no Claude Code, which each sandbox installs
#    as it starts, so it is left out only to save build time).
# 2. Runs apps/runner/tests/e2b_spike.rs: create times, FUSE, pause and resume at 2, 4 and 8 GB,
#    the network allowlist, a burst of creates, and Claude Code's install at sandbox start.
# 3. Development only: opens two temporary cloudflared quick tunnels (no account; each ends when
#    its container stops) to the runner's model proxy and to the MCP gateway. Both take a run's
#    token and nothing else. An internal E2B sandbox checks it reaches both. Then the runner
#    restarts with SANDBOX_PROVIDER=e2b, and the smoke test runs OpenCode on a task against the
#    scripted model, in an E2B sandbox, through the tunnels.
# 4. Always: puts the runner back on Docker, stops the tunnels, and says what was exposed and for
#    how long.
#
# It costs a little E2B time and never prints the key. The report goes to target/e2b-spike/.
set -euo pipefail

cd "$(dirname "$0")/../../.."
compose="docker compose -p otterflo -f .docker/docker-compose.dev.yml"
# Released 2026-11-17: at least 7 days old (docs/development.md, "Package age").
CLOUDFLARED_IMAGE=cloudflare/cloudflared:2026.11.1
TUNNELS=(otterflo-e2b-tunnel-models otterflo-e2b-tunnel-mcp)
mkdir -p target/e2b-spike
report="target/e2b-spike/report-$(date +%Y%m%d-%H%M%S).txt"
say() { printf '%s\n' "$*" | tee -a "$report"; }
# The spike builds in a target folder of its own, so it never waits for the runner's cargo-watch.
cargo_in_runner() { $compose exec -T -e CARGO_TARGET_DIR=/repo/target/e2b-spike "$@"; }

opened=""
switched=0
finish() {
  if [ -n "$opened" ]; then
    docker rm -f "${TUNNELS[@]}" >/dev/null 2>&1 || true
    closed=$(date +%s)
    say "Tunnels closed. Exposed: the model proxy (http://runner:4310) at ${models:-?} and the MCP gateway (http://mcp-gateway:80) at ${mcp:-?}, from $(date -r "$opened" '+%H:%M:%S' 2>/dev/null || date -d "@$opened" '+%H:%M:%S') to $(date -r "$closed" '+%H:%M:%S' 2>/dev/null || date -d "@$closed" '+%H:%M:%S') ($((closed - opened)) seconds)."
  fi
  if [ "$switched" = 1 ]; then
    $compose up -d --wait runner >/dev/null 2>&1 || say "  the runner did not come back: make up"
    say "Runner back on Docker at $(date '+%H:%M:%S') (switched to E2B at $switched_at)"
    cargo_in_runner -e OTTERFLO_RUNNER_E2B=1 -e E2B_SPIKE_REMOVE_RUNNER=runner-dev runner \
      cargo test -q -p otterflo-runner --test e2b_spike removes_a_runners_e2b_sandboxes -- --nocapture 2>&1 | grep SPIKE | tee -a "$report" || true
  fi
  say "Report: $report"
}
trap finish EXIT

say "== E2B spike, $(date -u '+%Y-%m-%d %H:%M UTC')"

say "== 1. Templates"
templates=(opencode otterflo)
if [ "${E2B_SPIKE_CLAUDE_CODE:-0}" = 1 ]; then templates+=(claude-code); fi
built="target/e2b-spike/templates.log"
if ! cargo_in_runner runner cargo run -q -p otterflo-runner -- e2b-templates --build "${templates[@]}" 2>&1 | tee "$built" | tee -a "$report"; then
  if grep -q "E2B_API_KEY is not set" "$built"; then
    say "Stopped: E2B_API_KEY is not set. Put it in apps/runner/.env."
  elif grep -q "The build of" "$built"; then
    say "Stopped: $(grep -m1 "The build of" "$built" | sed 's/^Error: //'). E2B's build log is above."
  else
    say "Stopped: the templates did not build: $(tail -1 "$built")"
  fi
  exit 1
fi

say "== 2. The spike's tests (points 1 to 5)"
cargo_in_runner -e OTTERFLO_RUNNER_E2B=1 runner cargo test -q -p otterflo-runner --test e2b_spike -- \
  --nocapture --test-threads=1 --skip reaches_the_runner_through_the_tunnels --skip removes_a_runners_e2b_sandboxes 2>&1 | tee -a "$report" || say "  some spike tests failed: see above"

say "== 3. Tunnels (development only)"
start_tunnel() {
  docker run -d --rm --name "$1" --network otterflo_default "$CLOUDFLARED_IMAGE" tunnel --no-autoupdate --url "$2" >/dev/null
  for _ in $(seq 1 60); do
    url=$(docker logs "$1" 2>&1 | grep -o 'https://[a-z0-9]*-[a-z0-9-]*\.trycloudflare\.com' | head -1 || true)
    if [ -n "$url" ]; then echo "$url"; return 0; fi
    sleep 1
  done
  return 1
}
opened=$(date +%s)
models=$(start_tunnel otterflo-e2b-tunnel-models http://runner:4310) || { say "Stopped: no tunnel to the model proxy"; exit 1; }
mcp=$(start_tunnel otterflo-e2b-tunnel-mcp http://mcp-gateway:80) || { say "Stopped: no tunnel to the MCP gateway"; exit 1; }
say "  model proxy: $models"
say "  MCP gateway: $mcp/mcp"
# A new quick tunnel takes a few seconds to answer. Without a run's token both answer 401.
for _ in $(seq 1 60); do
  a=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$models/v1/models" || true)
  b=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -X POST "$mcp/mcp" || true)
  if [ "$a" = 401 ] && [ "$b" = 401 ]; then break; fi
  sleep 2
done
say "  from here, without a token: model proxy $a, MCP gateway $b"

cargo_in_runner -e OTTERFLO_RUNNER_E2B=1 -e E2B_SPIKE_MODEL_PROXY_URL="$models" -e E2B_SPIKE_MCP_URL="$mcp/mcp" runner \
  cargo test -q -p otterflo-runner --test e2b_spike reaches_the_runner_through_the_tunnels -- --nocapture 2>&1 | tee -a "$report" || say "  the tunnel check failed"

say "== 4. A coding agent's run on E2B, through the tunnels (point 6)"
# Other builders share the dev stack: the runner is on E2B only for this smoke run.
switched=1
switched_at=$(date '+%H:%M:%S')
say "Runner switching to E2B at $switched_at"
SANDBOX_PROVIDER=e2b MODEL_PROXY_PUBLIC_URL="$models" SANDBOX_MCP_PUBLIC_URL="$mcp/mcp" $compose up -d --wait runner >/dev/null
if SMOKE_OPENCODE=1 SMOKE_SANDBOX=e2b scripts/smoke.sh 2>&1 | tee -a "$report"; then
  say "SPIKE 6 run: GO: OpenCode ran a task end to end in an E2B sandbox, through the tunnels"
else
  say "SPIKE 6 run: NO-GO: the smoke run failed (above, and: $compose logs runner)"
fi
