#!/usr/bin/env bash
# Builds the sync engine for the Mac and writes its Swift bindings where the File Provider
# extension reads them (apps/desktop/macos/Generated):
#
#   OtterfloSync.swift          the API, `import OtterfloSync`
#   OtterfloSyncFFI.h           the C declarations it calls
#   OtterfloSyncFFI.modulemap   the C module, for the Swift compiler
#
# The extension links the static library this builds:
#   target/aarch64-apple-darwin/<profile>/libotterflo_sync.a
#
# Usage: crates/otterflo-sync/scripts/swift-bindings.sh [output folder]
#   PROFILE=debug|release (default release), TARGET (default aarch64-apple-darwin),
#   MACOSX_DEPLOYMENT_TARGET (default 13.0).
# Runs on the Mac itself, not in Docker.
set -euo pipefail

crate="$(cd "$(dirname "$0")/.." && pwd)"
repo="$(cd "$crate/../.." && pwd)"
out="${1:-$repo/apps/desktop/macos/Generated}"
profile="${PROFILE:-release}"
target="${TARGET:-aarch64-apple-darwin}"
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-13.0}"

cd "$repo"
flags=(--target "$target")
if [ "$profile" = release ]; then flags+=(--release); fi
cargo build -p otterflo-sync --lib "${flags[@]}"

target_dir="$(cargo metadata --format-version 1 --no-deps | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')"
lib_dir="$target_dir/$target/$profile"
library="$lib_dir/libotterflo_sync.dylib"
[ -f "$library" ] || { echo "no $library: the build didn't make the cdylib" >&2; exit 1; }

mkdir -p "$out"
cargo run -q -p otterflo-sync --features bindgen --bin uniffi-bindgen -- \
  generate --library "$library" --language swift --out-dir "$out"

echo "Swift bindings: $out"
ls -1 "$out"
echo "Static library: $lib_dir/libotterflo_sync.a"
