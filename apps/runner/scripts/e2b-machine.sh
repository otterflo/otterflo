#!/usr/bin/env bash
# A person's cloud machine on E2B, proven before it is built (contracts/agent-runs.md, "A person's
# cloud machine"; apps/runner/tests/e2b_machine.rs). Run it from the repo root, with the stack up
# (make up), the Claude Code template built (otterflo-runner e2b-templates --build claude-code)
# and E2B_API_KEY in apps/runner/.env:
#
#   apps/runner/scripts/e2b-machine.sh             M0: boxes, the view, the network, the terminal
#   apps/runner/scripts/e2b-machine.sh m1          the runner's own machine code, end to end
#   apps/runner/scripts/e2b-machine.sh hardening   commands kept from Claude Code's sign-in
#   apps/runner/scripts/e2b-machine.sh sign-in     the founder's one real sign-in, by hand
#
# M0, m1 and hardening open temporary cloudflared quick tunnels (development only; no account; each
# ends when its container stops) to proxies the test starts in the runner's container: the
# storage proxy (port 4315), which takes a run's view token and nothing else, and, for hardening,
# the registry proxy (TCP, port 4316), which takes a run's token and reaches package registries
# only. When the script ends it stops them and says what was exposed and for how long.
#
# sign-in opens no tunnel and keeps no report of the screen: Claude Code's sign-in shows only in
# your terminal. It keeps only its summary (signed in or not, the method, the plan, whether the
# sign-in's end is reported, the machine gone) and your answer to one question, in
# target/e2b-machine/sign-in-<time>.txt.
#
# Every mode costs a little E2B time, never prints the key, never calls a model, and removes its
# machines when it ends (and, as a last step, any machine a run of this file left).
set -euo pipefail

cd "$(dirname "$0")/../../.."
mode="${1:-m0}"
compose="docker compose -p otterflo -f .docker/docker-compose.dev.yml"
# Released 2026-11-17: at least 7 days old (docs/development.md, "Package age").
CLOUDFLARED_IMAGE=cloudflare/cloudflared:2026.11.1
TUNNEL=otterflo-e2b-machine-tunnel
REGISTRY_TUNNEL=otterflo-e2b-machine-registry
PORT=4315
REGISTRY_PORT=4316
TARGET=/repo/target/e2b-machine
stamp=$(date +%Y%m%d-%H%M%S)
mkdir -p target/e2b-machine
report="target/e2b-machine/report-$stamp.txt"
say() { printf '%s\n' "$*" | tee -a "$report"; }
run_test() {
  $compose exec -T -e CARGO_TARGET_DIR=$TARGET -e OTTERFLO_RUNNER_E2B=1 "$@"
}

case "$mode" in
  m0|m1|hardening|sign-in) ;;
  *) echo "Usage: apps/runner/scripts/e2b-machine.sh [m1|hardening|sign-in]" >&2; exit 2 ;;
esac

opened=""
finish() {
  if [ -n "$opened" ]; then
    docker rm -f "$TUNNEL" "$REGISTRY_TUNNEL" >/dev/null 2>&1 || true
    closed=$(date +%s)
    say "Tunnels closed. Exposed: the test's storage proxy (http://runner:$PORT) at ${url:-?}${registry:+, and the registry proxy (tcp://runner:$REGISTRY_PORT) at $registry}, from $(date -r "$opened" '+%H:%M:%S' 2>/dev/null || date -d "@$opened" '+%H:%M:%S') to $(date -r "$closed" '+%H:%M:%S' 2>/dev/null || date -d "@$closed" '+%H:%M:%S') ($((closed - opened)) seconds)."
  fi
  run_test -e E2B_MACHINE_CLEANUP=1 runner cargo test -q -p otterflo-runner --test e2b_machine leaves_no_machine_behind -- --exact --nocapture 2>&1 | grep 'MACHINE cleanup' || true
  if [ "$mode" != "sign-in" ]; then say "Report: $report"; fi
}
trap finish EXIT

tunnel_to() {
  local name="$1" target="$2" found=""
  docker run -d --rm --name "$name" --network otterflo_default "$CLOUDFLARED_IMAGE" tunnel --no-autoupdate --url "$target" >/dev/null
  for _ in $(seq 1 60); do
    found=$(docker logs "$name" 2>&1 | grep -o 'https://[a-z0-9]*-[a-z0-9-]*\.trycloudflare\.com' | head -1 || true)
    if [ -n "$found" ]; then break; fi
    sleep 1
  done
  printf '%s' "$found"
}

if [ "$mode" = "sign-in" ]; then
  if [ ! -t 0 ] || [ ! -t 1 ]; then echo "Run this in a terminal: it attaches the machine's sign-in to it." >&2; exit 1; fi
  summary="$TARGET/sign-in-$stamp.txt"
  kept="target/e2b-machine/sign-in-$stamp.txt"
  echo "Building the test first (no E2B time yet)…"
  run_test runner cargo test -q -p otterflo-runner --test e2b_machine --no-run >/dev/null 2>&1
  cat <<'STEPS'

Your one real sign-in, in a fresh cloud machine (E2B), by hand:

  1. The test makes a fresh machine, installs Claude Code in it, and limits its network to
     api.anthropic.com, claude.ai and platform.claude.com. About 30 seconds.
  2. Claude Code's own sign-in (claude auth login --claudeai) then runs in that machine, in your
     terminal. Open the link it shows, sign in at claude.ai with your own account, and paste the
     code claude.ai shows you back into this terminal. Ctrl-C stops it.
  3. The test then asks Claude Code whether it is signed in, and prints only: yes or no, the
     method, the plan, and whether it says when the sign-in ends. Never your email.
  4. It signs that machine out (Claude Code's own claude auth logout: only that machine's
     sign-in) and removes the machine, and checks that it is gone.
  5. One question at the end, for the record.

Nothing on the sign-in screen is logged or kept. No model is called and no prompt is sent.

STEPS
  read -r -p "Press Enter to start, or Ctrl-C to stop. " _
  $compose exec -e CARGO_TARGET_DIR=$TARGET -e OTTERFLO_RUNNER_E2B=1 -e E2B_MACHINE_SIGNIN=1 \
    -e E2B_MACHINE_SUMMARY="$summary" -e TERM="${TERM:-xterm-256color}" runner \
    cargo test -q -p otterflo-runner --test e2b_machine the_founder_signs_in_to_a_fresh_machine_by_hand -- --exact --nocapture || true
  stty sane 2>/dev/null || true
  echo
  answer=""
  while [ "$answer" != "y" ] && [ "$answer" != "n" ]; do
    read -r -p "One question, for the record: after you signed in, did claude.ai show you a code to paste back into the terminal? [y/n] " answer
  done
  $compose exec -T runner cat "$summary" > "$kept" 2>/dev/null || true
  printf 'claude.ai showed a code to paste back: %s\n' "$([ "$answer" = y ] && echo yes || echo no)" >> "$kept"
  echo
  echo "Kept in $kept:"
  cat "$kept"
  exit 0
fi

say "== E2B cloud machine, $mode, $(date -u '+%Y-%m-%d %H:%M UTC')"
opened=$(date +%s)
url=$(tunnel_to "$TUNNEL" "http://runner:$PORT")
if [ -z "$url" ]; then say "Stopped: no tunnel to the storage proxy"; exit 1; fi
say "  storage proxy: $url"
registry=""
extra=()
if [ "$mode" = "hardening" ]; then
  registry=$(tunnel_to "$REGISTRY_TUNNEL" "tcp://runner:$REGISTRY_PORT")
  if [ -z "$registry" ]; then say "Stopped: no tunnel to the registry proxy"; exit 1; fi
  say "  registry proxy (TCP): $registry"
  # The tunnel's client for the machine (E2B's machines are x86_64), into the runner's container,
  # whose target folder is a volume of its own.
  client=$TARGET/cloudflared-amd64
  if ! $compose exec -T runner test -x "$client"; then
    docker pull -q --platform linux/amd64 "$CLOUDFLARED_IMAGE" >/dev/null
    holder=$(docker create --platform linux/amd64 "$CLOUDFLARED_IMAGE")
    docker cp "$holder:/usr/local/bin/cloudflared" - | $compose exec -T runner sh -c "mkdir -p $TARGET && tar -x -C $TARGET && mv $TARGET/cloudflared $client"
    docker rm "$holder" >/dev/null
  fi
  extra=(-e E2B_MACHINE_HARDENING=1 -e E2B_MACHINE_REGISTRY_TUNNEL="$registry" -e E2B_MACHINE_REGISTRY_PORT="$REGISTRY_PORT" -e E2B_MACHINE_CLOUDFLARED="$client")
  test=commands_claude_code_runs_cannot_reach_its_sign_in
elif [ "$mode" = "m1" ]; then
  extra=(-e E2B_MACHINE_M1=1)
  test=the_runners_own_machine_code_makes_boxes_signs_in_pauses_and_forgets
else
  test=a_persons_machine_holds_boxes_a_sign_in_terminal_and_its_own_network
fi

run_test -e E2B_MACHINE_STORAGE_PROXY_URL="$url" -e E2B_MACHINE_PROXY_PORT="$PORT" ${extra[@]+"${extra[@]}"} runner \
  cargo test -q -p otterflo-runner --test e2b_machine "$test" -- --exact --nocapture 2>&1 | tee -a "$report"
