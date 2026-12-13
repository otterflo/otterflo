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
# The Claude Code hook helper is apps/desktop/scripts/build-hook.sh's, and the agents' MCP helper
# build-mcp.sh's (both in Contents/Helpers).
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
#   - Developer ID builds (releases, scripts/release.sh): set OTTERFLO_APP_PROFILE and
#     OTTERFLO_EXTENSION_PROFILE to the Developer ID profiles for com.otterflo.desktop and
#     com.otterflo.desktop.drive made on developer.apple.com, and sign with the team's Developer ID
#     Application certificate. Xcode then builds without signing, and this signs the extension
#     itself: its profile in the bundle, Config/OtterfloDrive.entitlements with the team's groups
#     and identifiers (scripts/developer-id.sh), the hardened runtime and a secure timestamp. Both
#     profiles are checked first.
# Without a team, everything is signed to run locally and macOS won't load the extension.
#
# OTTERFLO_VERSION (release.sh sets it) is the extension's version, as it is the app's.
#
# Usage: build-extension.sh [Debug|Release]. Default: Debug for `tauri build --debug`, else Release.
set -Eeuo pipefail
trap 'echo "build-extension: error: line $LINENO failed (exit $?)" >&2' ERR

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="$(cd "$here/../../.." && pwd)"
out="$here/build"
configuration="${1:-}"
if [[ -z "$configuration" ]]; then
  if [[ "${TAURI_ENV_DEBUG:-false}" == "true" ]]; then configuration=Debug; else configuration=Release; fi
fi

# The team and its exact identity, checked before anything is signed.
. "$here/scripts/signing-identity.sh"
. "$here/scripts/developer-id.sh"
team="$OTTERFLO_TEAM"
if [[ -n "$team" && -n "${TAURI_ENV_PLATFORM:-}" && -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then
  echo "build-extension: error: run tauri build with APPLE_SIGNING_IDENTITY=$OTTERFLO_SIGNING_IDENTITY (Signing.local.xcconfig), so the app and its extension are signed by one team." >&2
  exit 1
fi

# Developer ID: both profiles, for this team and this certificate.
developer_id=""
if [[ -n "${OTTERFLO_APP_PROFILE:-}" || -n "${OTTERFLO_EXTENSION_PROFILE:-}" ]]; then
  if [[ -z "$team" || -z "${OTTERFLO_APP_PROFILE:-}" || -z "${OTTERFLO_EXTENSION_PROFILE:-}" ]]; then
    echo "build-extension: error: a Developer ID build needs a team (Signing.local.xcconfig, or OTTERFLO_SIGNING_FILE) and both OTTERFLO_APP_PROFILE and OTTERFLO_EXTENSION_PROFILE." >&2
    exit 1
  fi
  otterflo_profile_check "$OTTERFLO_APP_PROFILE" "$otterflo_bundle_prefix" "$team" "$OTTERFLO_SIGNING_IDENTITY" || exit 1
  otterflo_profile_check "$OTTERFLO_EXTENSION_PROFILE" "$otterflo_bundle_prefix.drive" "$team" "$OTTERFLO_SIGNING_IDENTITY" || exit 1
  developer_id=1
fi

scheme=OtterfloDrive
if [[ -n "$developer_id" ]]; then
  signing=(CODE_SIGNING_ALLOWED=NO CODE_SIGN_IDENTITY= DEVELOPMENT_TEAM="$team")
  echo "build-extension: $configuration, Developer ID, team $team"
elif [[ -n "$team" ]]; then
  signing=(-allowProvisioningUpdates)
  echo "build-extension: $configuration, signed by team $team"
else
  # Xcode won't sign the groups' entitlements without a profile, so it builds unsigned and the
  # extension is signed to run locally below, without them (it can't load without a team anyway).
  signing=(CODE_SIGNING_ALLOWED=NO CODE_SIGN_IDENTITY= DEVELOPMENT_TEAM=)
  echo "build-extension: $configuration, signed to run locally (no team in Signing.local.xcconfig)"
fi
version=()
if [[ -n "${OTTERFLO_VERSION:-}" ]]; then
  version=(MARKETING_VERSION="$OTTERFLO_VERSION")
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
  "${signing[@]}" "${archs[@]+"${archs[@]}"}" "${version[@]+"${version[@]}"}" \
  -quiet build

products="$out/DerivedData/Build/Products/$configuration"
# Xcode's automatic signing picks the team's identity; check that it did.
if [[ -n "$team" && -z "$developer_id" ]]; then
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
appex="$contents/PlugIns/OtterfloDrive.appex"
if [[ -n "$developer_id" ]]; then
  # Developer ID: the extension's profile and entitlements, then its signature, inside out.
  rm -rf "$products/OtterfloAppProfile.app"
  cp "$OTTERFLO_EXTENSION_PROFILE" "$appex/Contents/embedded.provisionprofile"
  otterflo_entitlements "$here/Config/OtterfloDrive.entitlements" "$team" "$otterflo_bundle_prefix.drive" "$out/OtterfloDrive.entitlements"
  if [[ -d "$appex/Contents/Frameworks" ]]; then
    find "$appex/Contents/Frameworks" -depth \( -name '*.dylib' -o -name '*.framework' \) -print0 \
      | while IFS= read -r -d '' nested; do otterflo_sign "$nested" "$OTTERFLO_SIGNING_IDENTITY"; done
  fi
  otterflo_sign "$appex" "$OTTERFLO_SIGNING_IDENTITY" "$out/OtterfloDrive.entitlements"
  otterflo_check_signed "$appex" "$team"
elif [[ -z "$team" ]]; then
  rm -rf "$products/OtterfloAppProfile.app"
  codesign --force --sign - "$appex"
fi
codesign --verify --strict "$appex"

entitlements="$out/Otterflo.entitlements"
if [[ -n "$developer_id" ]]; then
  # Developer ID: the app's profile, and Config/App.entitlements with what the profile allows.
  cp "$OTTERFLO_APP_PROFILE" "$contents/embedded.provisionprofile"
  otterflo_entitlements "$here/Config/App.entitlements" "$team" "$otterflo_bundle_prefix" "$entitlements"
elif [[ -n "$team" ]]; then
  # Development: the profile Xcode made for com.otterflo.desktop, and what it signed with.
  host="$products/OtterfloAppProfile.app"
  cp "$host/Contents/embedded.provisionprofile" "$contents/embedded.provisionprofile"
  codesign -d --entitlements - --xml "$host" 2>/dev/null | plutil -convert xml1 -o "$entitlements" -
  # Nothing else with the app's bundle id stays around for Launch Services to find.
  rm -rf "$host"
else
  # Signed to run locally: no groups (they need a team), but "Open in Claude Code" still drives
  # Terminal and iTerm, and dictation still records from the microphone.
  cat > "$entitlements" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.security.automation.apple-events</key>
	<true/>
	<key>com.apple.security.device.audio-input</key>
	<true/>
</dict>
</plist>
EOF
fi
plutil -lint -s "$entitlements"
echo "build-extension: $contents"
