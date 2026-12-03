#!/usr/bin/env bash
# Builds `otterflo-mcp` (apps/desktop/mcp) for the app bundle, which ships it at
# Contents/Helpers/otterflo-mcp (tauri.conf.json, bundle.macOS.files). Tauri runs this before it
# bundles (build.beforeBundleCommand), after build-hook.sh.
#
# The helper is signed on its own, with no entitlements, as the hook is: every agent's pointer
# file starts it, and it only asks the app for a token and talks to Otterflo with it. It is signed
# with the one identity macos/scripts/signing-identity.sh allows (the hardened runtime with a team;
# "-" to run locally).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$here/macos/scripts/signing-identity.sh"
cargo build --release --manifest-path "$here/src-tauri/Cargo.toml" -p otterflo-mcp
out="$here/src-tauri/target/mcp"
mkdir -p "$out"
cp "$here/src-tauri/target/release/otterflo-mcp" "$out/otterflo-mcp"
if [[ "$OTTERFLO_SIGNING_IDENTITY" == "-" ]]; then
  codesign --force --identifier com.otterflo.desktop.mcp --sign - "$out/otterflo-mcp"
else
  codesign --force --options runtime --timestamp --identifier com.otterflo.desktop.mcp --sign "$OTTERFLO_SIGNING_IDENTITY" "$out/otterflo-mcp"
fi
