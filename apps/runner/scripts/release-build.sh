#!/bin/sh
# The runner's release build: for this machine's architecture, otterflo-runner and otterflo-fuse
# built with Otterflo's release key, in one .tar.gz (nothing else in it: one SHA-256 and one
# signature per architecture), beside its SHA-256 and the install script.
# .github/workflows/release.yml runs it on each architecture, in a Debian 12 container, so the
# binaries run on glibc 2.36 and later.
#
#   apps/runner/scripts/release-build.sh build <version> <out dir>
#       Writes <out>/otterflo-runner-linux-<arch>.tar.gz and its .sha256 (and, from the x86_64
#       build only, install-runner.sh). <version> is the release's, 1.2.3 (a leading v is
#       dropped): it is stamped into this checkout's Cargo workspace for the build, never
#       committed, so the runner reports the release's version.
#   apps/runner/scripts/release-build.sh check
#       The install script's RELEASE_KEY= line and apps/runner/release-key.pub agree (CI runs it).
#   apps/runner/scripts/release-build.sh set-key <base64>
#       Writes Otterflo's release key (the raw 32-byte Ed25519 public key, base64) into both.
#
# The key's private half never comes near this repository: Otterflo's deploy signs each
# release's feed (the latest.json the install script and `otterflo-runner update` read). Until
# the key exists, release-key.pub is empty: the build is unsigned, and the install script and a
# runner built so check a release's SHA-256 only, and only when told to
# (OTTERFLO_ALLOW_UNSIGNED=1, --allow-unsigned).
set -eu

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
key_file="$root/apps/runner/release-key.pub"
script="$root/apps/runner/scripts/install-runner.sh"

die() {
	printf 'release-build: %s\n' "$*" >&2
	exit 1
}

committed_key() {
	[ -f "$key_file" ] || die "$key_file is missing"
	tr -d ' \n\r\t' <"$key_file"
}

script_key() {
	sed -n 's/^RELEASE_KEY="\(.*\)"$/\1/p' "$script" | head -n 1
}

valid_key() {
	# 32 bytes of base64: 43 characters and one "=".
	printf '%s' "$1" | grep -Eq '^[A-Za-z0-9+/]{43}=$'
}

check() {
	key=$(committed_key)
	grep -q '^RELEASE_KEY="' "$script" || die "the install script has no RELEASE_KEY= line"
	[ "$(script_key)" = "$key" ] || die "the install script's RELEASE_KEY and apps/runner/release-key.pub differ: run set-key"
	if [ -n "$key" ]; then
		valid_key "$key" || die "apps/runner/release-key.pub isn't a raw 32-byte Ed25519 public key in base64"
		echo "release-build: the release key is set, the same in both"
	else
		echo "release-build: no release key yet (releases are unsigned until it exists)"
	fi
}

set_key() {
	valid_key "$1" || die "not a raw 32-byte Ed25519 public key in base64: $1"
	printf '%s\n' "$1" >"$key_file"
	tmp="$script.tmp.$$"
	awk -v key="$1" 'done == 0 && /^RELEASE_KEY="/ { print "RELEASE_KEY=\"" key "\""; done = 1; next } { print }' "$script" >"$tmp"
	cat "$tmp" >"$script"
	rm -f "$tmp"
	check
}

build() {
	version=${1#v}
	out=$2
	printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$' || die "not a release version: $1"
	check
	key=$(committed_key)
	case $(uname -m) in
	x86_64 | amd64) arch=x86_64 ;;
	aarch64 | arm64) arch=arm64 ;;
	*) die "no release build for $(uname -m)" ;;
	esac
	mkdir -p "$out"
	out=$(cd "$out" && pwd)

	cd "$root"
	git rev-parse --git-dir >/dev/null 2>&1 || die "a release builds from a git checkout (in a container: git config --global --add safe.directory <repo>)"
	# The release's version, for this build only: the workspace's members inherit it, and Cargo.lock
	# changes only in their own version lines (checked below).
	sed -i.orig "/^\[workspace.package\]/,/^\[/ s/^version = \".*\"/version = \"$version\"/" Cargo.toml
	rm -f Cargo.toml.orig
	grep -q "^version = \"$version\"" Cargo.toml || die "couldn't stamp the version into Cargo.toml"

	if [ -n "$key" ]; then
		OTTERFLO_RELEASE_KEY=$key cargo build --release -p otterflo-runner -p otterflo-fuse
	else
		echo "::warning::No release key yet (apps/runner/release-key.pub): this release's runner is unsigned"
		cargo build --release -p otterflo-runner -p otterflo-fuse
	fi
	# Only the workspace's own versions may have moved in the lockfile, never a dependency.
	moved=$(git diff --unified=0 -- Cargo.lock | grep '^[-+][^-+]' | grep -v '^[-+]version = ' || true)
	[ -z "$moved" ] || die "the build changed Cargo.lock beyond the workspace's versions: $moved"

	name="otterflo-runner-linux-$arch.tar.gz"
	stage=$(mktemp -d)
	bin="${CARGO_TARGET_DIR:-target}/release"
	cp "$bin/otterflo-runner" "$bin/otterflo-fuse" "$stage/"
	chmod 755 "$stage/otterflo-runner" "$stage/otterflo-fuse"
	tar -czf "$out/$name" -C "$stage" otterflo-runner otterflo-fuse
	rm -rf "$stage"
	(cd "$out" && sha256sum "$name" >"$name.sha256")
	[ "$arch" = x86_64 ] && cp "$script" "$out/install-runner.sh"
	echo "release-build: $out/$name ($version, $arch)"
}

case ${1:-} in
check) check ;;
set-key) [ $# -eq 2 ] || die "usage: $0 set-key <base64>"; set_key "$2" ;;
build) [ $# -eq 3 ] || die "usage: $0 build <version> <out dir>"; build "$2" "$3" ;;
*) die "usage: $0 build <version> <out dir> | check | set-key <base64>" ;;
esac
