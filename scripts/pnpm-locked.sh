#!/bin/sh
# Runs pnpm while holding a repo-wide lock, so parallel installs never race on
# pnpm-lock.yaml or node_modules. Example:
#   scripts/pnpm-locked.sh --filter @otterflo/web add sonner
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
lock="$root/.pnpm-mutex"
until mkdir "$lock" 2>/dev/null; do sleep 3; done
trap 'rmdir "$lock"' EXIT INT TERM
cd "$root"
pnpm "$@"
