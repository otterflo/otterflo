#!/usr/bin/env bash
# Builds Otterflo Drive Dev, the stand-in for the app while developing the drive extension
# (DevHost/DevHost.swift), only when asked: never from `tauri build`. It has ids and groups of its
# own (com.otterflo.desktop.dev, its extension com.otterflo.desktop.dev.drive), so its drives never
# get in the way of the real app's.
#
# Usage: build-dev-host.sh. Needs a team in Signing.local.xcconfig: unsigned, macOS won't load it.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="$(cd "$here/../../.." && pwd)"
out="$here/build"

. "$here/scripts/signing-identity.sh"
if [[ -z "$OTTERFLO_TEAM" ]]; then
  echo "build-dev-host: error: the dev host needs DEVELOPMENT_TEAM and OTTERFLO_SIGNING_IDENTITY in Signing.local.xcconfig." >&2
  exit 1
fi

MACOSX_DEPLOYMENT_TARGET=13.0 PROFILE=release "$repo/crates/otterflo-sync/scripts/swift-bindings.sh" "$here/Generated" >/dev/null
xcodebuild -project "$here/OtterfloDrive.xcodeproj" -scheme OtterfloDriveDev -configuration Debug \
  -derivedDataPath "$out/DevDerivedData" -allowProvisioningUpdates -quiet build

host="$out/DevDerivedData/Build/Products/Debug/OtterfloDriveDev.app"
for bundle in "$host" "$host/Contents/PlugIns/OtterfloDevDrive.appex"; do
  signed_by="$(codesign -dv "$bundle" 2>&1 | sed -n 's/^TeamIdentifier=//p')"
  if [[ "$signed_by" != "$OTTERFLO_TEAM" ]]; then
    echo "build-dev-host: error: $(basename "$bundle") is signed by team '$signed_by', not $OTTERFLO_TEAM" >&2
    exit 1
  fi
done
echo "build-dev-host: $host"
echo "build-dev-host: run $host/Contents/MacOS/OtterfloDriveDev (add, list, remove…; see DevHost/DevHost.swift)"
