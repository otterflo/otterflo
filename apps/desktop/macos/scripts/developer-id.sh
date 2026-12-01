#!/usr/bin/env bash
# Developer ID signing for the app and its drive extension (contracts/desktop.md, "Signing the
# app"): what scripts/build-extension.sh and scripts/release.sh share. Source it:
#
#   . apps/desktop/macos/scripts/developer-id.sh
#
#   otterflo_profile_check <profile> <bundle id> <team> <identity SHA-1>
#       The profile is a Developer ID one (no device list) for <team>.<bundle id>, not expired,
#       allowing the app's groups, and holding the certificate whose SHA-1 signs. Fails, saying
#       which.
#   otterflo_entitlements <template> <team> <bundle id> <out>
#       Config/*.entitlements with the team's App Group and Keychain group filled in, plus the
#       application and team identifiers a profile's entitlements need.
#   otterflo_sign <path> <identity SHA-1> [entitlements]
#       codesign with the hardened runtime and a secure timestamp.
#   otterflo_check_signed <path> <team>
#       Signed with a Developer ID Application certificate of <team>, the hardened runtime and a
#       timestamp.
#
# It prints nothing of a certificate or a key.

otterflo_bundle_prefix=com.otterflo.desktop

otterflo_developer_id_fail() {
  echo "developer-id: error: $*" >&2
  return 1
}

# Empty when the key isn't there (a profile without App Groups has none). Never fails: callers source this under
# `set -e`, where a failing assignment would end the script without a word.
otterflo_plist_value() {
  /usr/libexec/PlistBuddy -c "Print :$2" "$1" 2>/dev/null || true
}

otterflo_profile_check() {
  local profile="$1" bundle="$2" team="$3" identity="$4" name plist value expires now index certificate found=""
  name="$(basename "$profile")"
  [[ -f "$profile" ]] || { otterflo_developer_id_fail "no provisioning profile at $profile"; return 1; }
  [[ "$team" =~ ^[A-Z0-9]{10}$ ]] || { otterflo_developer_id_fail "\"$team\" isn't a team id"; return 1; }
  plist="$(mktemp)"
  if ! security cms -D -i "$profile" >"$plist" 2>/dev/null || ! plutil -lint -s "$plist" >/dev/null 2>&1; then
    rm -f "$plist"
    otterflo_developer_id_fail "$name isn't a provisioning profile"
    return 1
  fi
  value="$(otterflo_plist_value "$plist" TeamIdentifier:0)"
  if [[ "$value" != "$team" ]]; then
    rm -f "$plist"
    otterflo_developer_id_fail "$name is team ${value:-?}'s, not $team's"
    return 1
  fi
  value="$(otterflo_plist_value "$plist" Entitlements:com.apple.application-identifier)"
  if [[ "$value" != "$team.$bundle" ]]; then
    rm -f "$plist"
    otterflo_developer_id_fail "$name is for ${value:-?}, not $team.$bundle"
    return 1
  fi
  if [[ "$(otterflo_plist_value "$plist" ProvisionsAllDevices)" != "true" ]]; then
    rm -f "$plist"
    otterflo_developer_id_fail "$name isn't a Developer ID profile (it is for a list of devices). Make one under Distribution › Developer ID on developer.apple.com"
    return 1
  fi
  expires="$(plutil -extract ExpirationDate raw -o - "$plist" 2>/dev/null)"
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if [[ -z "$expires" || ! "$expires" > "$now" ]]; then
    rm -f "$plist"
    otterflo_developer_id_fail "$name expired (${expires:-no date})"
    return 1
  fi
  # The groups the app and the extension share. macOS allows an App Group that starts with the
  # team id without a profile listing it; a profile that lists groups must list this one. The
  # Keychain group must be the profile's (every profile has `<team>.*`).
  value="$(otterflo_plist_value "$plist" Entitlements:com.apple.security.application-groups)"
  if [[ -n "$value" ]] && ! grep -Eqx "[[:space:]]*$team\.(\*|${otterflo_bundle_prefix//./\.})" <<<"$value"; then
    rm -f "$plist"
    otterflo_developer_id_fail "$name lists App Groups without $team.$otterflo_bundle_prefix: add it to $bundle's App Groups, then make the profile again"
    return 1
  fi
  if ! otterflo_plist_value "$plist" Entitlements:keychain-access-groups | grep -Eqx "[[:space:]]*$team\.(\*|${otterflo_bundle_prefix//./\.})"; then
    rm -f "$plist"
    otterflo_developer_id_fail "$name allows no Keychain group $team.$otterflo_bundle_prefix"
    return 1
  fi
  index=0
  while certificate="$(plutil -extract "DeveloperCertificates.$index" raw -o - "$plist" 2>/dev/null)"; do
    if [[ "$(printf '%s' "$certificate" | base64 --decode | shasum -a 1 | cut -c1-40)" == "$(printf '%s' "$identity" | tr '[:upper:]' '[:lower:]')" ]]; then
      found=1
      break
    fi
    index=$((index + 1))
  done
  rm -f "$plist"
  [[ -n "$found" ]] || { otterflo_developer_id_fail "$name doesn't hold the signing certificate $identity: make the profile again with that certificate"; return 1; }
}

otterflo_entitlements() {
  local template="$1" team="$2" bundle="$3" out="$4" group
  [[ "$team" =~ ^[A-Z0-9]{10}$ ]] || { otterflo_developer_id_fail "\"$team\" isn't a team id"; return 1; }
  group="$team.$otterflo_bundle_prefix"
  sed -e "s/\$(OTTERFLO_APP_GROUP)/$group/g" -e "s/\$(OTTERFLO_KEYCHAIN_GROUP)/$group/g" "$template" >"$out"
  /usr/libexec/PlistBuddy \
    -c "Add :com.apple.application-identifier string $team.$bundle" \
    -c "Add :com.apple.developer.team-identifier string $team" \
    "$out" >/dev/null
  if grep -q '\$(' "$out"; then
    otterflo_developer_id_fail "$(basename "$template") names a setting this script doesn't fill in"
    return 1
  fi
  plutil -lint -s "$out" >/dev/null
}

otterflo_sign() {
  local path="$1" identity="$2" entitlements="${3:-}"
  if [[ -n "$entitlements" ]]; then
    codesign --force --options runtime --timestamp --entitlements "$entitlements" --sign "$identity" "$path"
  else
    codesign --force --options runtime --timestamp --sign "$identity" "$path"
  fi
}

otterflo_check_signed() {
  local path="$1" team="$2" info name
  name="$(basename "$path")"
  info="$(codesign -dvv --verbose=4 "$path" 2>&1)" || { otterflo_developer_id_fail "$name isn't signed"; return 1; }
  grep -qx "TeamIdentifier=$team" <<<"$info" || { otterflo_developer_id_fail "$name isn't signed by team $team"; return 1; }
  grep -q '^Authority=Developer ID Application: ' <<<"$info" || { otterflo_developer_id_fail "$name isn't signed with a Developer ID Application certificate"; return 1; }
  grep -q '^Timestamp=' <<<"$info" || { otterflo_developer_id_fail "$name has no secure timestamp"; return 1; }
  grep -q 'flags=.*runtime' <<<"$info" || { otterflo_developer_id_fail "$name isn't signed with the hardened runtime"; return 1; }
}
