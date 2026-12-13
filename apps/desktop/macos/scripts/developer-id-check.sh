#!/usr/bin/env bash
# Checks scripts/developer-id.sh on this Mac, with stand-ins: a throwaway self-signed certificate
# and provisioning profiles made with it (CMS, as Apple's are). Nothing is signed with a real
# identity, nothing reaches Apple, and no keychain is touched.
#
#   apps/desktop/macos/scripts/developer-id-check.sh
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$here/scripts/developer-id.sh"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
team=ABCDE12345
failures=0
pass() { echo "ok: $*"; }
fail() { echo "FAILED: $*" >&2; failures=$((failures + 1)); }

openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/key.pem" -out "$work/cert.pem" -days 2 \
  -subj "/CN=Developer ID Application: Acme (ABCDE12345)/OU=$team" 2>/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/other-key.pem" -out "$work/other.pem" -days 2 \
  -subj "/CN=Developer ID Application: Acme (ABCDE12345)/OU=$team" 2>/dev/null
der() { openssl x509 -in "$1" -outform DER | base64; }
identity="$(openssl x509 -in "$work/cert.pem" -outform DER | shasum -a 1 | cut -c1-40 | tr '[:lower:]' '[:upper:]')"

# profile <name> <application identifier> <team> <all devices: true|false> <expires> <app group, or "" for none listed>
#         <certificate pem> [<keychain group>]
profile() {
  local name="$1" app_id="$2" profile_team="$3" all="$4" expires="$5" group="$6" certificate="$7" keychain="${8:-$3.*}" devices="" groups=""
  if [[ "$all" == true ]]; then
    devices="<key>ProvisionsAllDevices</key><true/>"
  else
    devices="<key>ProvisionedDevices</key><array><string>00008103-001A2B3C4D5E6F70</string></array>"
  fi
  if [[ -n "$group" ]]; then
    groups="<key>com.apple.security.application-groups</key><array><string>$group</string></array>"
  fi
  cat >"$work/$name.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Name</key><string>$name</string>
	<key>TeamIdentifier</key><array><string>$profile_team</string></array>
	<key>ExpirationDate</key><date>$expires</date>
	$devices
	<key>DeveloperCertificates</key><array><data>$(der "$certificate")</data></array>
	<key>Entitlements</key>
	<dict>
		<key>com.apple.application-identifier</key><string>$app_id</string>
		<key>com.apple.developer.team-identifier</key><string>$profile_team</string>
		$groups
		<key>keychain-access-groups</key><array><string>$keychain</string></array>
	</dict>
</dict>
</plist>
EOF
  openssl cms -sign -in "$work/$name.plist" -signer "$work/cert.pem" -inkey "$work/key.pem" -outform DER -nodetach -binary -out "$work/$name.provisionprofile"
}

later="$(date -u -v+1y +%Y-%m-%dT%H:%M:%SZ)"
earlier="$(date -u -v-1d +%Y-%m-%dT%H:%M:%SZ)"
group="$team.com.otterflo.desktop"
profile app "$team.com.otterflo.desktop" "$team" true "$later" "" "$work/cert.pem"
profile drive "$team.com.otterflo.desktop.drive" "$team" true "$later" "" "$work/cert.pem"
profile listed "$team.com.otterflo.desktop" "$team" true "$later" "$group" "$work/cert.pem" "$group"
profile other-team "ZYXWV98765.com.otterflo.desktop" ZYXWV98765 true "$later" "ZYXWV98765.com.otterflo.desktop" "$work/cert.pem"
profile devices "$team.com.otterflo.desktop" "$team" false "$later" "$group" "$work/cert.pem"
profile expired "$team.com.otterflo.desktop" "$team" true "$earlier" "$group" "$work/cert.pem"
profile no-group "$team.com.otterflo.desktop" "$team" true "$later" "$team.com.example.other" "$work/cert.pem"
profile no-keychain "$team.com.otterflo.desktop" "$team" true "$later" "" "$work/cert.pem" "$team.com.example.other"
profile other-cert "$team.com.otterflo.desktop" "$team" true "$later" "$group" "$work/other.pem"
printf 'not a profile' >"$work/junk.provisionprofile"

expect_ok() {
  if otterflo_profile_check "$@" 2>"$work/err"; then pass "$(basename "$1") $2"; else fail "$(basename "$1") $2: $(cat "$work/err")"; fi
}
expect_refused() {
  local words="$1"
  shift
  if otterflo_profile_check "$@" 2>"$work/err"; then
    fail "$(basename "$1") was taken"
  elif grep -q "$words" "$work/err"; then
    pass "$(basename "$1") refused: $(sed 's/^developer-id: error: //' "$work/err")"
  else
    fail "$(basename "$1") refused, but said: $(cat "$work/err")"
  fi
}

expect_ok "$work/app.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_ok "$work/listed.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_ok "$work/drive.provisionprofile" com.otterflo.desktop.drive "$team" "$(printf '%s' "$identity" | tr '[:upper:]' '[:lower:]')"
expect_refused "is for $team.com.otterflo.desktop.drive, not $team.com.otterflo.desktop" "$work/drive.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_refused "is team ZYXWV98765's, not $team's" "$work/other-team.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_refused "isn't a Developer ID profile" "$work/devices.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_refused "expired" "$work/expired.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_refused "lists App Groups without $group" "$work/no-group.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_refused "allows no Keychain group $group" "$work/no-keychain.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_refused "doesn't hold the signing certificate" "$work/other-cert.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_refused "isn't a provisioning profile" "$work/junk.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_refused "no provisioning profile at" "$work/missing.provisionprofile" com.otterflo.desktop "$team" "$identity"
expect_refused "isn't a team id" "$work/app.provisionprofile" com.otterflo.desktop "abcde" "$identity"

# The entitlements each bundle is signed with.
value() { /usr/libexec/PlistBuddy -c "Print :$2" "$1" 2>/dev/null; }
otterflo_entitlements "$here/Config/App.entitlements" "$team" com.otterflo.desktop "$work/app.entitlements"
otterflo_entitlements "$here/Config/OtterfloDrive.entitlements" "$team" com.otterflo.desktop.drive "$work/drive.entitlements"
check_value() {
  local file="$1" key="$2" want="$3" got
  got="$(value "$file" "$key" | tr -d '[:space:]')"
  if [[ "$got" == "$want" ]]; then pass "$(basename "$file") $key"; else fail "$(basename "$file") $key is \"$got\", not \"$want\""; fi
}
check_value "$work/app.entitlements" com.apple.application-identifier "$team.com.otterflo.desktop"
check_value "$work/app.entitlements" com.apple.developer.team-identifier "$team"
check_value "$work/app.entitlements" com.apple.security.application-groups "Array{$group}"
check_value "$work/app.entitlements" keychain-access-groups "Array{$group}"
check_value "$work/app.entitlements" com.apple.security.automation.apple-events true
check_value "$work/app.entitlements" com.apple.security.device.audio-input true
check_value "$work/drive.entitlements" com.apple.application-identifier "$team.com.otterflo.desktop.drive"
check_value "$work/drive.entitlements" com.apple.developer.team-identifier "$team"
check_value "$work/drive.entitlements" com.apple.security.app-sandbox true
check_value "$work/drive.entitlements" com.apple.security.network.client true
check_value "$work/drive.entitlements" com.apple.security.application-groups "Array{$group}"
check_value "$work/drive.entitlements" keychain-access-groups "Array{$group}"
if otterflo_entitlements "$here/Config/App.entitlements" "not-a-team" com.otterflo.desktop "$work/bad.entitlements" 2>/dev/null; then
  fail "entitlements for a team id that isn't one"
else
  pass "entitlements refuse a team id that isn't one"
fi

# A binary signed to run locally isn't a Developer ID one.
cp /usr/bin/true "$work/helper"
codesign --force --sign - "$work/helper" 2>/dev/null
if otterflo_check_signed "$work/helper" "$team" 2>"$work/err"; then
  fail "an ad-hoc signature passed as Developer ID"
else
  pass "an ad-hoc signature isn't Developer ID: $(sed 's/^developer-id: error: //' "$work/err")"
fi

if [[ "$failures" -gt 0 ]]; then
  echo "$failures failed" >&2
  exit 1
fi
echo "developer-id: all checks passed"
