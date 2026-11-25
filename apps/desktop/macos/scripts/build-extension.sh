#!/usr/bin/env bash
# Builds the drive extension for the Tauri app to bundle (contracts/desktop.md, "Signing the app").
#
# `tauri build` runs this before bundling (build.beforeBundleCommand); bundle.macOS.files copies
# macos/build/AppContents into Otterflo.app/Contents. A fresh clone builds with this one command.
# It runs, in order:
#
#   1. crates/otterflo-sync/scripts/swift-bindings.sh: the sync engine's static library (release)
#      and its Swift bindings in macos/Generated, which the extension compiles and links;
#   2. xcodebuild: the extension, and OtterfloAppProfile, a target that is never run, so Xcode
#      makes the app's provisioning profile. The dev host is never built here
#      (scripts/build-dev-host.sh).
#
# The Claude Code hook helper is apps/desktop/scripts/build-hook.sh's (Contents/Helpers).
#
# and leaves:
#
#   build/AppContents/PlugIns/OtterfloDrive.appex   the extension, signed by Xcode
#   build/AppContents/embedded.provisionprofile     the app's profile (signed builds only)
#   build/Otterflo.entitlements                     the app's entitlements
#
# Signed builds: put the team and the exact signing identity in macos/Signing.local.xcconfig
# (DEVELOPMENT_TEAM, OTTERFLO_SIGNING_IDENTITY = the certificate's SHA-1), and run `tauri build`
# with APPLE_SIGNING_IDENTITY set to that same SHA-1. scripts/signing-identity.sh refuses any
# other identity, or one of another team. The app needs a provisioning profile, because it shares
# the Keychain group with the extension:
#   - by default Xcode makes a development profile for com.otterflo.desktop (this Mac only), by
#     building OtterfloAppProfile, which has the app's bundle id and entitlements;
#   - for Developer ID builds, set OTTERFLO_APP_PROFILE to a Developer ID profile for
#     com.otterflo.desktop made on developer.apple.com.
# Without a team, everything is signed to run locally and macOS won't load the extension.
#
# Usage: build-extension.sh [Debug|Release]. Default: Debug for `tauri build --debug`, else Release.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="$(cd "$here/../../.." && pwd)"
out="$here/build"
configuration="${1:-}"
if [[ -z "$configuration" ]]; then
  if [[ "${TAURI_ENV_DEBUG:-false}" == "true" ]]; then configuration=Debug; else configuration=Release; fi
fi

# The team and its exact identity, checked before anything is signed.
. "$here/scripts/signing-identity.sh"
team="$OTTERFLO_TEAM"
if [[ -n "$team" && -n "${TAURI_ENV_PLATFORM:-}" && -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then
  echo "build-extension: error: run tauri build with APPLE_SIGNING_IDENTITY=$OTTERFLO_SIGNING_IDENTITY (Signing.local.xcconfig), so the app and its extension are signed by one team." >&2
  exit 1
fi

scheme=OtterfloDrive
if [[ -n "$team" ]]; then
  signing=(-allowProvisioningUpdates)
  echo "build-extension: $configuration, signed by team $team"
else
  signing=(CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER=)
  echo "build-extension: $configuration, signed to run locally (no team in Signing.local.xcconfig)"
fi

# The architectures of the app being bundled.
archs=()
case "${TAURI_ENV_TARGET_TRIPLE:-}" in
  aarch64-apple-darwin) archs=(ARCHS=arm64 ONLY_ACTIVE_ARCH=NO) ;;
  x86_64-apple-darwin) archs=(ARCHS=x86_64 ONLY_ACTIVE_ARCH=NO) ;;
  universal-apple-darwin) archs=("ARCHS=arm64 x86_64" ONLY_ACTIVE_ARCH=NO) ;;
esac

# 1. The sync engine and its bindings.
MACOSX_DEPLOYMENT_TARGET=13.0 PROFILE=release "$repo/crates/otterflo-sync/scripts/swift-bindings.sh" "$here/Generated" >/dev/null

# 2. The extension.
xcodebuild \
  -project "$here/OtterfloDrive.xcodeproj" \
  -scheme "$scheme" \
  -configuration "$configuration" \
  -derivedDataPath "$out/DerivedData" \
  "${signing[@]}" "${archs[@]+"${archs[@]}"}" \
  -quiet build

products="$out/DerivedData/Build/Products/$configuration"
# Xcode's automatic signing picks the team's identity; check that it did.
if [[ -n "$team" ]]; then
  for bundle in "$products/OtterfloDrive.appex" "$products/OtterfloAppProfile.app"; do
    [[ -e "$bundle" ]] || continue
    signed_by="$(codesign -dv "$bundle" 2>&1 | sed -n 's/^TeamIdentifier=//p')"
    if [[ "$signed_by" != "$team" ]]; then
      echo "build-extension: error: $(basename "$bundle") is signed by team '$signed_by', not $team" >&2
      exit 1
    fi
  done
fi
contents="$out/AppContents"
rm -rf "$contents"
mkdir -p "$contents/PlugIns"
# ditto keeps the bundle exactly as signed.
ditto "$products/OtterfloDrive.appex" "$contents/PlugIns/OtterfloDrive.appex"
codesign --verify --strict "$contents/PlugIns/OtterfloDrive.appex"

entitlements="$out/Otterflo.entitlements"
if [[ -n "$team" && -n "${OTTERFLO_APP_PROFILE:-}" ]]; then
  # Developer ID: the founder's profile, and the entitlements it allows.
  cp "$OTTERFLO_APP_PROFILE" "$contents/embedded.provisionprofile"
  cat > "$entitlements" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.application-identifier</key>
	<string>$team.com.otterflo.desktop</string>
	<key>com.apple.developer.team-identifier</key>
	<string>$team</string>
	<key>com.apple.security.application-groups</key>
	<array>
		<string>$team.com.otterflo.desktop</string>
	</array>
	<key>keychain-access-groups</key>
	<array>
		<string>$team.com.otterflo.desktop</string>
	</array>
</dict>
</plist>
EOF
elif [[ -n "$team" ]]; then
  # Development: the profile Xcode made for com.otterflo.desktop, and what it signed with.
  host="$products/OtterfloAppProfile.app"
  cp "$host/Contents/embedded.provisionprofile" "$contents/embedded.provisionprofile"
  codesign -d --entitlements - --xml "$host" 2>/dev/null | plutil -convert xml1 -o "$entitlements" -
  # Nothing else with the app's bundle id stays around for Launch Services to find.
  rm -rf "$host"
else
  cat > "$entitlements" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict/>
</plist>
EOF
fi
plutil -lint -s "$entitlements"
echo "build-extension: $contents"
