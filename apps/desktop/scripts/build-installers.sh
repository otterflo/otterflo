#!/usr/bin/env bash
# The Otterflo app for Windows or Linux, unsigned (docs/guide/desktop-app.md says what people see):
# the helpers (`otterflo-hook`, `otterflo-mcp`) built for this computer, then `tauri build` with
# tauri.bundle.conf.json, which ships them beside the app (`bundle.externalBin`), and the installers
# copied to <out dir> under the names releases use:
#
#   Windows  Otterflo_<version>_x64-setup.exe, Otterflo_<version>_arm64-setup.exe   (NSIS, per user)
#   Linux    Otterflo_<version>_amd64.deb, _arm64.deb; Otterflo_<version>_x86_64.rpm, _aarch64.rpm;
#            Otterflo_<version>_x86_64.AppImage, _aarch64.AppImage
#
# Usage: scripts/build-installers.sh <out dir> [<version>]
#   With a version (a release), it goes into tauri.conf.json and src-tauri/Cargo.toml for the build,
#   as macos/scripts/release.sh does, and back afterwards. Without one, the checked-in version.
#
# Runs on a Windows computer (Git Bash) or a Linux one, with Rust, Node and pnpm, and on Linux
# WebKitGTK's build files (apps/desktop/README.md, "Windows and Linux"). Nothing is signed: the
# update key signs releases' updates later, in otterflo-cloud's desktop workflow.
set -Eeuo pipefail
trap 'echo "build-installers: error: line $LINENO failed (exit $?)" >&2' ERR

die() {
  echo "build-installers: error: $*" >&2
  exit 1
}
say() { echo "build-installers: $*"; }

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[[ $# -ge 1 && $# -le 2 ]] || die "usage: build-installers.sh <out dir> [<version>]"
mkdir -p "$1"
out="$(cd "$1" && pwd)"
version="${2:-}"
version="${version#v}"
[[ -z "$version" || "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "not a release version: $2"

triple="$(rustc -vV | sed -n 's/^host: //p')"
case "$triple" in
  *-windows-msvc) os=windows exe=.exe bundles=nsis ;;
  *-linux-gnu) os=linux exe= bundles=deb,rpm,appimage ;;
  *) die "builds Windows and Linux installers only, not $triple (the Mac's: macos/scripts/release.sh)" ;;
esac
case "$triple" in
  x86_64-*) arch=x86_64 nsis_arch=x64 deb_arch=amd64 ;;
  aarch64-*) arch=aarch64 nsis_arch=arm64 deb_arch=arm64 ;;
  *) die "no installer for $triple" ;;
esac
tauri="$here/node_modules/.bin/tauri"
[[ -x "$tauri" || -x "$tauri.cmd" ]] || die "no Tauri CLI: pnpm install --frozen-lockfile --filter @otterflo/desktop"

conf="$here/src-tauri/tauri.conf.json"
cargo_toml="$here/src-tauri/Cargo.toml"
lock="$here/src-tauri/Cargo.lock"

# The helpers first, while Cargo.toml still matches Cargo.lock: a release's version (below) moves
# the app's own line in the lock, and `--locked` refuses any change to it.
say "helpers for $triple"
cargo build --release --locked --manifest-path "$cargo_toml" -p otterflo-hook -p otterflo-mcp
helpers="$here/src-tauri/target/helpers"
mkdir -p "$helpers"
for helper in otterflo-hook otterflo-mcp; do
  cp "$here/src-tauri/target/release/$helper$exe" "$helpers/$helper-$triple$exe"
done

if [[ -n "$version" ]]; then
  cp "$conf" "$out/.tauri.conf.json.keep"
  cp "$cargo_toml" "$out/.Cargo.toml.keep"
  cp "$lock" "$out/.Cargo.lock.keep"
  restore() {
    cp "$out/.tauri.conf.json.keep" "$conf"
    cp "$out/.Cargo.toml.keep" "$cargo_toml"
    cp "$out/.Cargo.lock.keep" "$lock"
    rm -f "$out/.tauri.conf.json.keep" "$out/.Cargo.toml.keep" "$out/.Cargo.lock.keep"
  }
  trap restore EXIT
  node -e '
    const fs = require("fs");
    const [file, version] = process.argv.slice(1);
    const conf = JSON.parse(fs.readFileSync(file, "utf8"));
    conf.version = version;
    fs.writeFileSync(file, JSON.stringify(conf, null, 2) + "\n");
  ' "$conf" "$version"
  # The package's own version line only (the first `version =` in the file).
  node -e '
    const fs = require("fs");
    const [file, version] = process.argv.slice(1);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^version = ".*"$/m, `version = "${version}"`));
  ' "$cargo_toml" "$version"
fi
version="$(node -p "require(process.argv[1]).version" "$conf")"

say "Otterflo $version: $bundles"
(cd "$here" && "$tauri" build --ci --config src-tauri/tauri.bundle.conf.json --bundles "$bundles")
if [[ -e "$out/.Cargo.lock.keep" ]]; then
  # The build may move the app's own version in Cargo.lock and nothing else (as macos/scripts/release.sh checks).
  # Line endings aside: a Windows checkout has the lock in CRLF, and Cargo writes it back in LF.
  moved="$(diff --strip-trailing-cr "$out/.Cargo.lock.keep" "$lock" | grep '^[<>]' | grep -v '^[<>] version = ' || true)"
  [[ -z "$moved" ]] || die "the build changed Cargo.lock beyond the app's version: $moved"
fi

bundle="$here/src-tauri/target/release/bundle"
copy() {
  local from="$1" to="$2"
  [[ -s "$from" ]] || die "no $(basename "$from") in $bundle"
  cp "$from" "$out/$to"
  say "  $to"
}
if [[ $os == windows ]]; then
  copy "$bundle/nsis/Otterflo_${version}_${nsis_arch}-setup.exe" "Otterflo_${version}_${nsis_arch}-setup.exe"
else
  copy "$(ls "$bundle"/deb/*.deb | head -n 1)" "Otterflo_${version}_${deb_arch}.deb"
  copy "$(ls "$bundle"/rpm/*.rpm | head -n 1)" "Otterflo_${version}_${arch}.rpm"
  copy "$(ls "$bundle"/appimage/*.AppImage | head -n 1)" "Otterflo_${version}_${arch}.AppImage"
  chmod +x "$out/Otterflo_${version}_${arch}.AppImage"
fi
say "done: $out"
