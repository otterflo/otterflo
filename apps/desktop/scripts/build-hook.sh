#!/usr/bin/env bash
# Builds `otterflo-hook` (apps/desktop/hook) for the app bundle, which ships it at
# Contents/Helpers/otterflo-hook (tauri.conf.json, bundle.macOS.files). Tauri runs this before it
# bundles (build.beforeBundleCommand).
#
# The helper is signed on its own, with no entitlements: Claude Code starts it on every edit, and
# it only tells the app which file changed. It is signed with the one identity
# macos/scripts/signing-identity.sh allows (the hardened runtime with a team; "-" to run locally).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$here/macos/scripts/signing-identity.sh"
cargo build --release --manifest-path "$here/src-tauri/Cargo.toml" -p otterflo-hook
out="$here/src-tauri/target/hook"
mkdir -p "$out"
cp "$here/src-tauri/target/release/otterflo-hook" "$out/otterflo-hook"
if [[ "$OTTERFLO_SIGNING_IDENTITY" == "-" ]]; then
  codesign --force --identifier com.otterflo.desktop.hook --sign - "$out/otterflo-hook"
else
  codesign --force --options runtime --timestamp --identifier com.otterflo.desktop.hook --sign "$OTTERFLO_SIGNING_IDENTITY" "$out/otterflo-hook"
fi
