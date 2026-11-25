#!/usr/bin/env bash
# `tauri build` signed with the one identity macos/scripts/signing-identity.sh allows (the exact
# SHA-1 of DEVELOPMENT_TEAM's certificate, or "-" to sign to run locally without a team).
# Usage: scripts/tauri-build.sh [tauri build arguments], e.g. --debug --bundles app.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$here/macos/scripts/signing-identity.sh"
export APPLE_SIGNING_IDENTITY="$OTTERFLO_SIGNING_IDENTITY"
cd "$here"
exec tauri build "$@"
