#!/usr/bin/env bash
# The update half of a desktop release (contracts/desktop.md, "Releases" and "Updates"), on any OS with Node: signs the
# update that macos/scripts/release.sh packed with the update key, for its version (`tauri signer sign --app-version`,
# so the app's updater, src-tauri/src/updates.rs, takes it only as that version), checks the signature as the updater
# does (scripts/verify-update.mjs), and writes the feed and the sums.
#
# Usage: release-feed.sh <version> <out dir>      <out dir> is release.sh's
#
# Reads   desktop/<version>/Otterflo_<version>_aarch64.app.tar.gz and .dmg
# Writes  desktop/<version>/Otterflo_<version>_aarch64.app.tar.gz.sig
#         desktop/<version>/SHA256SUMS            the DMG, the update and its signature
#         desktop/latest.json                     the feed; published last
#
# Settings:
#   TAURI_SIGNING_PRIVATE_KEY      the update key (or TAURI_SIGNING_PRIVATE_KEY_PATH),
#   TAURI_SIGNING_PRIVATE_KEY_PASSWORD  and its password
#   OTTERFLO_RELEASES_URL          where the files are served (default https://releases.otterflo.com)
#   OTTERFLO_RELEASE_NOTES         a file with the feed's notes (default "Otterflo <version>")
#   OTTERFLO_UPDATE_PUBKEY         the public half to check against, in place of tauri.conf.json's
#                                  plugins.updater.pubkey: only to try a release with a throwaway key
#
# Otterflo's own releases run it in otterflo-cloud's desktop workflow, which holds the update key: the key never
# reaches the public build that made the app.
set -Eeuo pipefail
trap 'echo "release-feed: error: line $LINENO failed (exit $?)" >&2' ERR

die() {
  echo "release-feed: error: $*" >&2
  exit 1
}
say() { echo "release-feed: $*"; }

desktop="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[[ $# -eq 2 ]] || die "usage: release-feed.sh <version> <out dir>"
version="${1#v}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "not a release version: $1"
[[ -d "$2" ]] || die "no out dir at $2"
out="$(cd "$2" && pwd)"
releases="${OTTERFLO_RELEASES_URL:-https://releases.otterflo.com}"
releases="${releases%/}"
name="Otterflo_${version}_aarch64"
dir="$out/desktop/$version"
update="$dir/$name.app.tar.gz"
dmg="$dir/$name.dmg"
tauri="$desktop/node_modules/.bin/tauri"

[[ -s "$update" ]] || die "no update at $update (macos/scripts/release.sh makes it)"
[[ -s "$dmg" ]] || die "no DMG at $dmg"
[[ -x "$tauri" ]] || die "no Tauri CLI: pnpm install --frozen-lockfile --filter @otterflo/desktop"
[[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}${TAURI_SIGNING_PRIVATE_KEY_PATH:-}" ]] || die "no update key: set TAURI_SIGNING_PRIVATE_KEY (and TAURI_SIGNING_PRIVATE_KEY_PASSWORD)"

pubkey="${OTTERFLO_UPDATE_PUBKEY:-$(node -p "require(process.argv[1]).plugins.updater.pubkey" "$desktop/src-tauri/tauri.conf.json")}"
[[ -n "$pubkey" ]] || die "tauri.conf.json has no update key (plugins.updater.pubkey)"

rm -f "$update.sig"
"$tauri" signer sign --app-version "$version" "$update" >/dev/null
[[ -s "$update.sig" ]] || die "the update wasn't signed"
node "$desktop/scripts/verify-update.mjs" "$update" "$update.sig" "$pubkey" "$version" >/dev/null \
  || die "the update's signature doesn't check out against the app's update key"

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
node -e '
  const fs = require("fs");
  const crypto = require("crypto");
  const [dir, ...names] = process.argv.slice(1);
  const sums = names.map((n) => `${crypto.createHash("sha256").update(fs.readFileSync(`${dir}/${n}`)).digest("hex")}  ${n}\n`);
  fs.writeFileSync(`${dir}/SHA256SUMS`, sums.join(""));
' "$dir" "$name.dmg" "$name.app.tar.gz" "$name.app.tar.gz.sig"

say "signed $name.app.tar.gz for $version; the feed: $out/desktop/latest.json"
