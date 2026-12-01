#!/usr/bin/env bash
# A release of the desktop app (contracts/desktop.md, "Releases"), on a Mac, Apple silicon:
#
#   1. builds Otterflo.app at <version> (tauri build; the drive extension and the hook helper
#      with it), signed with the team's Developer ID Application certificate, inside out: the
#      extension and the helper, then the app, each with the hardened runtime and a secure
#      timestamp (scripts/build-extension.sh, scripts/developer-id.sh);
#   2. notarizes the app with Apple's notary service, staples the ticket and asks Gatekeeper;
#   3. packs the stapled app as the update (a .tar.gz) and signs it with the update key, for
#      that version (`tauri signer sign --app-version`), so the app's updater
#      (src-tauri/src/updates.rs) takes it only as that version;
#   4. makes the DMG people download, signs, notarizes and staples it;
#   5. writes the update feed, latest.json, and SHA256SUMS.
#
# Usage: release.sh [--unsigned] <version> <out dir>
#
# The out dir holds what goes to releases.otterflo.com, at the same paths:
#   desktop/<version>/Otterflo_<version>_aarch64.dmg
#   desktop/<version>/Otterflo_<version>_aarch64.app.tar.gz (and .sig)
#   desktop/<version>/SHA256SUMS
#   desktop/latest.json                       the feed; uploaded last
#
# Settings (the workflow that runs it sets them; a person can too):
#   OTTERFLO_SIGNING_FILE          an xcconfig with DEVELOPMENT_TEAM and OTTERFLO_SIGNING_IDENTITY
#                                  (default macos/Signing.local.xcconfig; scripts/signing-identity.sh)
#   OTTERFLO_APP_PROFILE           the Developer ID profile for com.otterflo.desktop
#   OTTERFLO_EXTENSION_PROFILE     the Developer ID profile for com.otterflo.desktop.drive
#   OTTERFLO_NOTARY_KEY_PATH       an App Store Connect API key (.p8) for notarytool,
#   OTTERFLO_NOTARY_KEY_ID           its key id,
#   OTTERFLO_NOTARY_ISSUER           and its issuer id
#   TAURI_SIGNING_PRIVATE_KEY      the update key (or TAURI_SIGNING_PRIVATE_KEY_PATH),
#   TAURI_SIGNING_PRIVATE_KEY_PASSWORD  and its password
#   OTTERFLO_RELEASES_URL          where the files are served (default https://releases.otterflo.com)
#   OTTERFLO_RELEASE_NOTES         a file with the feed's notes (default "Otterflo <version>")
#
# The update key's public half is tauri.conf.json's `plugins.updater.pubkey`, built into the app:
# the release refuses to go on while it is empty, or when the update is signed with another key.
#
# --unsigned: everything but Apple, to try the release on any Mac. The app is signed to run
# locally, nothing is notarized, and OTTERFLO_UPDATE_PUBKEY may stand in for the update key's
# public half (it is built into this build too). Never for people.
#
# The version is stamped into this checkout's tauri.conf.json and Cargo.toml for the build, then
# put back.
set -Eeuo pipefail
trap 'echo "release: error: line $LINENO failed (exit $?)" >&2' ERR

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
desktop="$(cd "$here/.." && pwd)"
. "$here/scripts/developer-id.sh"

die() {
  echo "release: error: $*" >&2
  exit 1
}
say() { echo "release: $*"; }

unsigned=""
if [[ "${1:-}" == "--unsigned" ]]; then
  unsigned=1
  shift
fi
[[ $# -eq 2 ]] || die "usage: release.sh [--unsigned] <version> <out dir>"
version="${1#v}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "not a release version: $1"
mkdir -p "$2"
out="$(cd "$2" && pwd)"
releases="${OTTERFLO_RELEASES_URL:-https://releases.otterflo.com}"
releases="${releases%/}"
name="Otterflo_${version}_aarch64"
dir="$out/desktop/$version"
conf="$desktop/src-tauri/tauri.conf.json"
manifest="$desktop/src-tauri/Cargo.toml"
lock="$desktop/src-tauri/Cargo.lock"
tauri="$desktop/node_modules/.bin/tauri"

[[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || die "releases build on a Mac with Apple silicon (the drive extension is arm64 only)"
[[ -x "$tauri" ]] || die "no Tauri CLI: pnpm install --frozen-lockfile --filter @otterflo/desktop"
[[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}${TAURI_SIGNING_PRIVATE_KEY_PATH:-}" ]] || die "no update key: set TAURI_SIGNING_PRIVATE_KEY (and TAURI_SIGNING_PRIVATE_KEY_PASSWORD)"

# The update key's public half, as the app will hold it.
pubkey="$(node -p "require(process.argv[1]).plugins.updater.pubkey" "$conf")"
config=()
if [[ -n "$unsigned" && -n "${OTTERFLO_UPDATE_PUBKEY:-}" ]]; then
  pubkey="$OTTERFLO_UPDATE_PUBKEY"
  config=(--config "$(node -e 'console.log(JSON.stringify({ plugins: { updater: { pubkey: process.argv[1] } } }))' "$pubkey")")
fi
[[ -n "$pubkey" ]] || die "tauri.conf.json has no update key (plugins.updater.pubkey): the app couldn't check this release. Put the update key's public half there first (runbooks/desktop-release.md in otterflo-cloud)"

if [[ -n "$unsigned" ]]; then
  say "$version, UNSIGNED: signed to run locally, not notarized. Never for people."
  export OTTERFLO_SIGNING_FILE=/dev/null
  unset OTTERFLO_APP_PROFILE OTTERFLO_EXTENSION_PROFILE
  team=""
  identity="-"
else
  . "$here/scripts/signing-identity.sh"
  team="$OTTERFLO_TEAM"
  identity="$OTTERFLO_SIGNING_IDENTITY"
  [[ -n "$team" ]] || die "no team: set DEVELOPMENT_TEAM and OTTERFLO_SIGNING_IDENTITY in OTTERFLO_SIGNING_FILE (or Signing.local.xcconfig)"
  [[ -n "${OTTERFLO_APP_PROFILE:-}" && -n "${OTTERFLO_EXTENSION_PROFILE:-}" ]] || die "set OTTERFLO_APP_PROFILE and OTTERFLO_EXTENSION_PROFILE to the Developer ID profiles"
  otterflo_profile_check "$OTTERFLO_APP_PROFILE" "$otterflo_bundle_prefix" "$team" "$identity" || exit 1
  otterflo_profile_check "$OTTERFLO_EXTENSION_PROFILE" "$otterflo_bundle_prefix.drive" "$team" "$identity" || exit 1
  for setting in OTTERFLO_NOTARY_KEY_PATH OTTERFLO_NOTARY_KEY_ID OTTERFLO_NOTARY_ISSUER; do
    [[ -n "${!setting:-}" ]] || die "set $setting for notarization"
  done
  [[ -f "$OTTERFLO_NOTARY_KEY_PATH" ]] || die "no notary key at OTTERFLO_NOTARY_KEY_PATH"
  say "$version, Developer ID, team $team"
fi

# The version, for this build only: the app's (tauri.conf.json) and the one it reports
# (CARGO_PKG_VERSION), so both say the release's.
saved="$(mktemp -d)"
cp "$conf" "$manifest" "$lock" "$saved/"
restore() {
  cp "$saved/tauri.conf.json" "$conf"
  cp "$saved/Cargo.toml" "$manifest"
  cp "$saved/Cargo.lock" "$lock"
  rm -rf "$saved"
}
trap restore EXIT
node -e '
  const fs = require("fs");
  const [file, version] = process.argv.slice(1);
  const conf = JSON.parse(fs.readFileSync(file, "utf8"));
  conf.version = version;
  fs.writeFileSync(file, JSON.stringify(conf, null, 2) + "\n");
' "$conf" "$version"
sed -i '' "/^\[package\]/,/^\[/ s/^version = \".*\"/version = \"$version\"/" "$manifest"
grep -q "^version = \"$version\"" "$manifest" || die "couldn't stamp the version into Cargo.toml"

# 1. The app. Tauri notarizes on its own when Apple's sign-in variables are set: this does it
# below instead, once, for the app it then packs.
say "building Otterflo $version"
(
  unset APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH
  export OTTERFLO_VERSION="$version"
  export PATH="$desktop/node_modules/.bin:$PATH"
  cd "$desktop"
  bash scripts/tauri-build.sh --bundles app "${config[@]+"${config[@]}"}"
)
# Only the app's own version may have moved in the lockfile, never a dependency.
moved="$(diff "$saved/Cargo.lock" "$lock" | grep '^[<>]' | grep -v '^[<>] version = ' || true)"
[[ -z "$moved" ]] || die "the build changed Cargo.lock beyond the app's version: $moved"
app="$desktop/src-tauri/target/release/bundle/macos/Otterflo.app"
[[ -d "$app" ]] || die "no Otterflo.app at $app"
built="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")"
[[ "$built" == "$version" ]] || die "the app says version $built, not $version"
[[ -d "$app/Contents/PlugIns/OtterfloDrive.appex" ]] || die "the app has no drive extension"
[[ -x "$app/Contents/Helpers/otterflo-hook" ]] || die "the app has no hook helper"

notarize() {
  local file="$1" result id status
  say "notarizing $(basename "$file") (this waits for Apple)"
  result="$(xcrun notarytool submit "$file" --key "$OTTERFLO_NOTARY_KEY_PATH" --key-id "$OTTERFLO_NOTARY_KEY_ID" \
    --issuer "$OTTERFLO_NOTARY_ISSUER" --wait --timeout 1h --output-format json)" || true
  id="$(node -p 'JSON.parse(process.argv[1]).id || ""' "$result" 2>/dev/null || true)"
  status="$(node -p 'JSON.parse(process.argv[1]).status || ""' "$result" 2>/dev/null || true)"
  if [[ "$status" != "Accepted" ]]; then
    if [[ -n "$id" ]]; then
      xcrun notarytool log "$id" --key "$OTTERFLO_NOTARY_KEY_PATH" --key-id "$OTTERFLO_NOTARY_KEY_ID" --issuer "$OTTERFLO_NOTARY_ISSUER" >&2 || true
    fi
    die "notarization of $(basename "$file") ended ${status:-without an answer} ${id:+(submission $id)}"
  fi
  say "notarized $(basename "$file") (submission $id)"
}

if [[ -z "$unsigned" ]]; then
  # 1, again: the app's own signature, with its entitlements, the hardened runtime and a timestamp
  # whatever Tauri passed; the extension and the helper are signed already, inside it.
  otterflo_sign "$app" "$identity" "$here/build/Otterflo.entitlements"
  for code in "$app/Contents/Helpers/otterflo-hook" "$app/Contents/PlugIns/OtterfloDrive.appex" "$app"; do
    otterflo_check_signed "$code" "$team" || exit 1
  done
  codesign --verify --deep --strict --verbose=2 "$app"
  signed="$(mktemp)"
  for code in "$app" "$app/Contents/PlugIns/OtterfloDrive.appex"; do
    codesign -d --entitlements - --xml "$code" >"$signed" 2>/dev/null
    otterflo_plist_value "$signed" com.apple.security.application-groups | grep -q "$team\.$otterflo_bundle_prefix" \
      || die "$(basename "$code")'s signature has no App Group $team.$otterflo_bundle_prefix"
  done
  rm -f "$signed"

  # 2. Notarized and stapled.
  zip="$(mktemp -d)/Otterflo.zip"
  ditto -c -k --keepParent "$app" "$zip"
  notarize "$zip"
  xcrun stapler staple "$app"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=2 "$app"
fi

# 3. The update: the (stapled) app, as Tauri's updater unpacks it, signed for this version.
rm -rf "$dir"
mkdir -p "$dir"
update="$dir/$name.app.tar.gz"
COPYFILE_DISABLE=1 tar -czf "$update" -C "$(dirname "$app")" Otterflo.app
"$tauri" signer sign --app-version "$version" "$update" >/dev/null
[[ -s "$update.sig" ]] || die "the update wasn't signed"
# The key id in the signature is the key id of the public half the app holds (both minisign).
key_id() { base64 --decode <<<"$1" | sed -n 2p | base64 --decode | xxd -p -s 2 -l 8; }
[[ "$(key_id "$(cat "$update.sig")")" == "$(key_id "$pubkey")" ]] \
  || die "the update is signed with another key than the one in tauri.conf.json (plugins.updater.pubkey)"

# 4. The DMG: the app and a link to Applications.
stage="$(mktemp -d)/Otterflo"
mkdir -p "$stage"
ditto "$app" "$stage/Otterflo.app"
ln -s /Applications "$stage/Applications"
dmg="$dir/$name.dmg"
hdiutil create -volname Otterflo -srcfolder "$stage" -fs HFS+ -format UDZO -ov -quiet "$dmg"
if [[ -z "$unsigned" ]]; then
  codesign --force --timestamp --sign "$identity" "$dmg"
  notarize "$dmg"
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
fi

# 5. The feed and the sums.
notes="Otterflo $version"
if [[ -n "${OTTERFLO_RELEASE_NOTES:-}" ]]; then
  notes="$(cat "$OTTERFLO_RELEASE_NOTES")"
fi
node -e '
  const fs = require("fs");
  const [file, version, url, signature, notes] = process.argv.slice(1);
  const feed = {
    version,
    notes,
    pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    platforms: { "darwin-aarch64": { url, signature: fs.readFileSync(signature, "utf8").trim() } },
  };
  fs.writeFileSync(file, JSON.stringify(feed, null, 2) + "\n");
' "$out/desktop/latest.json" "$version" "$releases/desktop/$version/$name.app.tar.gz" "$update.sig" "$notes"
(cd "$dir" && shasum -a 256 "$name.dmg" "$name.app.tar.gz" "$name.app.tar.gz.sig" >SHA256SUMS)

say "done: $out/desktop"
find "$out/desktop" -type f | sed "s|^$out/||" | sort
