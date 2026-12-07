#!/usr/bin/env bash
# The one identity that signs Otterflo on this Mac. Source it from build scripts:
#
#   . apps/desktop/macos/scripts/signing-identity.sh
#
# It reads apps/desktop/macos/Signing.local.xcconfig (or OTTERFLO_SIGNING_FILE) and sets:
#   OTTERFLO_TEAM               DEVELOPMENT_TEAM, or empty for builds signed to run locally
#   OTTERFLO_SIGNING_IDENTITY   the SHA-1 of the signing certificate, or "-" without a team
#
# A Mac can hold identities of several teams with the same name ("Apple Development: <name>"),
# and codesign picks the first one a name matches. So the identity is always the exact SHA-1, and
# this refuses to go on unless that certificate belongs to DEVELOPMENT_TEAM (its subject's OU), or
# when APPLE_SIGNING_IDENTITY (what `tauri build` signs the app with) names another identity.
# It reads only the certificate's subject and prints nothing of the certificate.
#
# Every reader in a pipe here reads to the end (no `exit` in awk, no `head`): scripts that source
# this run with `pipefail`, and a writer cut off early (`security` listing the keychain) dies of
# SIGPIPE, which ended release builds with exit 141 and no message.

otterflo_signing_fail() {
  echo "signing: error: $*" >&2
  exit 1
}

otterflo_signing_setting() {
  local file="$1" key="$2"
  [[ -f "$file" ]] || return 0
  sed -n "s/^[[:space:]]*$key[[:space:]]*=[[:space:]]*\\([A-Za-z0-9]*\\).*/\\1/p" "$file" | awk 'NR == 1'
}

# The OU (team id) of the certificate whose SHA-1 is $1, from the keychains on the search list.
otterflo_certificate_team() {
  local sha
  sha="$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]')"
  security find-certificate -a -Z -p 2>/dev/null \
    | awk -v sha="$sha" '
        /^SHA-1 hash:/ { current = toupper($3) }
        /-----BEGIN CERTIFICATE-----/ { if (current == sha && !done) copying = 1 }
        copying { print }
        /-----END CERTIFICATE-----/ { if (copying) { copying = 0; done = 1 } }
      ' \
    | openssl x509 -noout -subject -nameopt multiline 2>/dev/null \
    | sed -n 's/^[[:space:]]*organizationalUnitName[[:space:]]*=[[:space:]]*//p' \
    | awk 'NR == 1'
}

otterflo_signing_file="${OTTERFLO_SIGNING_FILE:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/Signing.local.xcconfig}"
OTTERFLO_TEAM="$(otterflo_signing_setting "$otterflo_signing_file" DEVELOPMENT_TEAM)"
OTTERFLO_SIGNING_IDENTITY="$(otterflo_signing_setting "$otterflo_signing_file" OTTERFLO_SIGNING_IDENTITY)"

if [[ -z "$OTTERFLO_TEAM" ]]; then
  OTTERFLO_SIGNING_IDENTITY="-"
else
  if [[ ! "$OTTERFLO_SIGNING_IDENTITY" =~ ^[0-9A-Fa-f]{40}$ ]]; then
    otterflo_signing_fail "set OTTERFLO_SIGNING_IDENTITY in $otterflo_signing_file to the SHA-1 of team $OTTERFLO_TEAM's signing certificate (security find-identity -v -p codesigning). A name such as \"Apple Development\" can match another team's identity."
  fi
  otterflo_identity_team="$(otterflo_certificate_team "$OTTERFLO_SIGNING_IDENTITY")"
  if [[ -z "$otterflo_identity_team" ]]; then
    otterflo_signing_fail "no certificate with SHA-1 $OTTERFLO_SIGNING_IDENTITY in the keychains."
  elif [[ "$otterflo_identity_team" != "$OTTERFLO_TEAM" ]]; then
    otterflo_signing_fail "OTTERFLO_SIGNING_IDENTITY $OTTERFLO_SIGNING_IDENTITY belongs to team $otterflo_identity_team, not DEVELOPMENT_TEAM $OTTERFLO_TEAM. Refusing to sign."
  fi
  if [[ -n "${APPLE_SIGNING_IDENTITY:-}" && "$(printf '%s' "$APPLE_SIGNING_IDENTITY" | tr '[:lower:]' '[:upper:]')" != "$(printf '%s' "$OTTERFLO_SIGNING_IDENTITY" | tr '[:lower:]' '[:upper:]')" ]]; then
    otterflo_signing_fail "APPLE_SIGNING_IDENTITY must be exactly OTTERFLO_SIGNING_IDENTITY ($OTTERFLO_SIGNING_IDENTITY), not \"$APPLE_SIGNING_IDENTITY\"."
  fi
fi
export OTTERFLO_TEAM OTTERFLO_SIGNING_IDENTITY
