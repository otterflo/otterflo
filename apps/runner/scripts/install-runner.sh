#!/bin/sh
# Installs the Otterflo runner on a Linux server of your own or your team's
# (contracts/run-locations.md, "Install"):
#
#   curl -fsSL https://app.otterflo.com/install/runner | sh
#
# 1. Checks the machine: Linux on x86_64 or arm64, systemd, Docker Engine 24 or later.
# 2. Downloads otterflo-runner (and otterflo-fuse, the workspace view's daemon, when the release's
#    build is a .tar.gz of both) from the release the Otterflo server names, and checks its
#    SHA-256 and its signature against Otterflo's release key, which is in this script.
# 3. Makes its users (otterflo-runner, in the docker group; otterflo-view, for the workspace view)
#    and folders, and reserves host user ids for profiles.
# 4. Signs the runner in with a code you approve in a browser signed in to Otterflo.
# 5. Offers fuse3 (the workspace view) and gVisor (stronger isolation; preselected on a team
#    server), then starts otterflo-runner.service (a network per sandbox, reached at each
#    network's gateway), otterflo-view-helper.service (the view's root part) and the daily
#    update check.
#
# It sends nothing but what it needs: the release, its download, the sign-in code and, when you
# take them, the packages it offers. No telemetry. Run it again to repair or upgrade an install.
#
# Optional settings:
#   OTTERFLO_API_URL         The Otterflo API (the server that serves this script fills it in)
#   OTTERFLO_RUNNER_NAME     What Otterflo calls this server (default: its host name)
#   OTTERFLO_FUSE=yes|no     Install fuse3 without asking
#   OTTERFLO_GVISOR=yes|no   Install gVisor without asking
#   OTTERFLO_YES=1           Take every default without asking
#   OTTERFLO_ALLOW_UNSIGNED=1  Only for a development script with no release key: SHA-256 only

# The programs given to `sh -c` and awk are single-quoted on purpose: values reach them as
# arguments, never spliced into their text.
# shellcheck disable=SC2016
set -eu

# The Otterflo API this script is for. The server that serves it writes its own address here.
DEFAULT_API_URL="https://api.otterflo.com"
# Otterflo's release keys: Ed25519, each the raw 32-byte public key in base64, comma-separated;
# a signature any one of them verifies is enough (two while the key is rotated). The release
# build writes them here and into the runner.
RELEASE_KEY="EGlw80sel3aWhEiXb9JI8oPMuYDG1/3CZafCQ3rtKOo="

# gVisor, pinned: the release the spikes tested, with its published SHA-512s.
GVISOR_RELEASE="20261116.0"
GVISOR_SHA512_X86_64="c87d792d5842efb70c38ee822124cfe0821a547715e7abcf3f2b14997cd02784edaa0b91e238ec5c27a25a1b9e00bf98113398eb62a0778d8d20d4e222f8b0e0"
GVISOR_SHA512_AARCH64="a64ce2d5ba6825a0a6459ee6a9ce40164749c2d276a945b885673988c4e545e66b2f4ef3a08e068a26cca676061c8c5e8ba982156feb786f0eab995f5b8b854d"

BINARY=/usr/local/bin/otterflo-runner
FUSE_BINARY=/usr/local/bin/otterflo-fuse
DATA_DIR=/var/lib/otterflo-runner
ETC_DIR=/etc/otterflo-runner
ENV_FILE=$ETC_DIR/env
RUNNER_USER=otterflo-runner
VIEW_USER=otterflo-view
PROFILE_UID_BASE=200000
PROFILE_UID_COUNT=65536
UNIT_DIR=/etc/systemd/system

say() { printf '%s\n' "$*"; }
die() {
	printf 'The runner was not installed: %s\n' "$*" >&2
	exit 1
}

as_root() {
	if [ "$(id -u)" = 0 ]; then
		"$@"
	elif command -v sudo >/dev/null 2>&1; then
		sudo "$@"
	else
		die "it needs root. Run it as root, or install sudo."
	fi
}

# ask "question" default(yes|no) override  -> exit 0 for yes
ask() {
	case "${3:-}" in
	yes | y | 1 | true) return 0 ;;
	no | n | 0 | false) return 1 ;;
	esac
	if [ "${OTTERFLO_YES:-}" != 1 ] && (: </dev/tty) 2>/dev/null; then
		if [ "$2" = yes ]; then hint="[Y/n]"; else hint="[y/N]"; fi
		printf '%s %s ' "$1" "$hint" >/dev/tty
		read -r reply </dev/tty || reply=""
		case "$reply" in
		[Yy]*) return 0 ;;
		[Nn]*) return 1 ;;
		esac
	fi
	[ "$2" = yes ]
}

# Flattens JSON on standard input to path=value lines (assets.0.arch=x86_64). Values with
# control characters, and anything that isn't JSON, fail it.
flatten_json() {
	awk '
	function ws(   c) {
		while (i <= n) { c = substr(s, i, 1); if (c == " " || c == "\t" || c == "\n" || c == "\r") i++; else break }
	}
	function str(   out, c, e) {
		out = ""; i++
		while (i <= n) {
			c = substr(s, i, 1)
			if (c == "\\") {
				e = substr(s, i + 1, 1); i += 2
				if (e == "\"" || e == "\\" || e == "/") out = out e
				else { bad = 1; return out }
				continue
			}
			if (c == "\"") { i++; return out }
			if (c == "\n" || c == "\r" || c == "\t") { bad = 1; return out }
			out = out c; i++
		}
		bad = 1; return out
	}
	function value(path,   c, k, idx, lit) {
		if (bad) return
		ws(); c = substr(s, i, 1)
		if (c == "{") {
			i++; ws()
			if (substr(s, i, 1) == "}") { i++; return }
			while (i <= n && !bad) {
				ws(); if (substr(s, i, 1) != "\"") { bad = 1; return }
				k = str(); ws()
				if (substr(s, i, 1) != ":") { bad = 1; return }
				i++
				value((path == "") ? k : (path "." k)); ws()
				c = substr(s, i, 1); i++
				if (c == "}") return
				if (c != ",") { bad = 1; return }
			}
			bad = 1; return
		}
		if (c == "[") {
			i++; ws(); idx = 0
			if (substr(s, i, 1) == "]") { i++; return }
			while (i <= n && !bad) {
				value(path "." idx); idx++; ws()
				c = substr(s, i, 1); i++
				if (c == "]") return
				if (c != ",") { bad = 1; return }
			}
			bad = 1; return
		}
		if (c == "\"") { lit = str(); if (!bad) print path "=" lit; return }
		lit = ""
		while (i <= n) { c = substr(s, i, 1); if (c ~ /[A-Za-z0-9.+-]/) { lit = lit c; i++ } else break }
		if (lit == "") { bad = 1; return }
		print path "=" lit
	}
	{ s = s $0 "\n" }
	END { n = length(s); i = 1; bad = 0; ws(); if (substr(s, i, 1) != "{") exit 1; value(""); ws(); if (bad || i <= n) exit 1 }
	'
}

json_get() { awk -v k="$1" 'index($0, k "=") == 1 { print substr($0, length(k) + 2); exit }' "$2"; }

sha256_of() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | cut -d' ' -f1
	else
		openssl dgst -sha256 -r "$1" | cut -d' ' -f1
	fi
}

# Sets KEY=value in the settings file, replacing its line or adding one. Root only.
env_set() {
	as_root sh -c '
		file=$1 key=$2 value=$3
		tmp=$(mktemp "$file.XXXXXX")
		chmod 600 "$tmp"
		if [ -f "$file" ]; then
			awk -v k="$key" -v line="$key=$value" '\''index($0, k "=") == 1 { if (!done) print line; done = 1; next } { print } END { if (!done) print line }'\'' "$file" >"$tmp"
		else
			printf "%s=%s\n" "$key" "$value" >"$tmp"
		fi
		mv "$tmp" "$file"
	' sh "$ENV_FILE" "$1" "$2"
}

env_has() { as_root sh -c 'grep -q "^$2=" "$1" 2>/dev/null' sh "$ENV_FILE" "$1"; }

pkg_install() {
	if command -v apt-get >/dev/null 2>&1; then
		as_root env DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null &&
			as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null
	elif command -v dnf >/dev/null 2>&1; then
		as_root dnf install -y -q "$@"
	elif command -v yum >/dev/null 2>&1; then
		as_root yum install -y -q "$@"
	elif command -v zypper >/dev/null 2>&1; then
		as_root zypper --non-interactive install "$@"
	else
		return 1
	fi
}

# 1. The machine ------------------------------------------------------------------------------

check_machine() {
	[ "$(uname -s)" = Linux ] || die "the runner installs on Linux only. A Mac runs runs from the Otterflo app instead."
	case "$(uname -m)" in
	x86_64 | amd64) ARCH=x86_64 GVISOR_ARCH=x86_64 GVISOR_SHA512=$GVISOR_SHA512_X86_64 ;;
	aarch64 | arm64) ARCH=arm64 GVISOR_ARCH=aarch64 GVISOR_SHA512=$GVISOR_SHA512_AARCH64 ;;
	*) die "Otterflo has runner builds for x86_64 and arm64, not $(uname -m)." ;;
	esac
	if [ ! -d /run/systemd/system ] || ! command -v systemctl >/dev/null 2>&1; then
		die "this machine has no systemd. Run the runner in a container instead: docker run ... otterflo-runner remote (apps/runner/README.md, \"Remote mode\")."
	fi
	command -v curl >/dev/null 2>&1 || die "curl is needed."
	command -v docker >/dev/null 2>&1 || die "Docker Engine 24 or later is needed, and isn't installed. Install it (https://docs.docker.com/engine/install/), then run this again."
	docker_version=$(as_root docker version --format '{{.Server.Version}}' 2>/dev/null) ||
		die "Docker is installed but isn't answering. Start it with: sudo systemctl start docker"
	docker_major=${docker_version%%.*}
	case "$docker_major" in '' | *[!0-9]*) docker_major=0 ;; esac
	[ "$docker_major" -ge 24 ] || die "Docker Engine $docker_version is older than 24. Upgrade it: https://docs.docker.com/engine/install/"
	as_root getent group docker >/dev/null 2>&1 || die "Docker's socket has no docker group here, so the runner's user can't be given access to it."
	say "This machine: Linux on $ARCH, systemd, Docker Engine $docker_version."
}

# 2. The binary --------------------------------------------------------------------------------

check_release() {
	json=$tmp/release.json flat=$tmp/release.flat
	curl -fsSL --proto '=https,http' "$API_URL/v1/runner/release" -o "$json" ||
		die "the Otterflo server at $API_URL didn't say which runner release to install."
	flatten_json <"$json" >"$flat" || die "the release the Otterflo server named can't be read."
	VERSION=$(json_get version "$flat")
	case "$VERSION" in '' | [!0-9]* | *[!0-9A-Za-z.+-]*) die "the release the Otterflo server named has no plain version." ;; esac
	signed=$tmp/release.signed
	idx=0 ASSET_URL="" ASSET_SHA256=""
	{
		printf 'otterflo-runner release\nversion %s\n' "$VERSION"
		while :; do
			arch=$(json_get "assets.$idx.arch" "$flat")
			[ -n "$arch" ] || break
			sha=$(json_get "assets.$idx.sha256" "$flat")
			printf 'asset %s %s\n' "$arch" "$sha"
			idx=$((idx + 1))
		done | LC_ALL=C sort
	} >"$signed"
	idx=0
	while :; do
		arch=$(json_get "assets.$idx.arch" "$flat")
		[ -n "$arch" ] || break
		if [ "$arch" = "$ARCH" ]; then
			ASSET_URL=$(json_get "assets.$idx.url" "$flat")
			ASSET_SHA256=$(json_get "assets.$idx.sha256" "$flat")
		fi
		idx=$((idx + 1))
	done
	[ -n "$ASSET_URL" ] || die "release $VERSION has no build for $ARCH."
	case "$ASSET_SHA256" in *[!0-9a-f]*) die "release $VERSION's $ARCH build has no SHA-256." ;; esac
	[ "${#ASSET_SHA256}" -eq 64 ] || die "release $VERSION's $ARCH build has no SHA-256."
	case "$ASSET_URL" in https://*) ;; http://*) [ "$PLAIN_HTTP" = 1 ] || die "release $VERSION's download isn't HTTPS." ;; *) die "release $VERSION's download has no http(s) address." ;; esac

	keys=$(printf '%s' "$RELEASE_KEY" | tr -s ', \t' '\n' | grep -v '^$' || true)
	if [ -z "$keys" ]; then
		[ "${OTTERFLO_ALLOW_UNSIGNED:-}" = 1 ] || die "this script has no release key, so it can't check the release's signature. Download the script from your Otterflo server, or set OTTERFLO_ALLOW_UNSIGNED=1 for a development build."
		say "This script has no release key: checking the SHA-256 only (OTTERFLO_ALLOW_UNSIGNED=1)."
		return
	fi
	command -v openssl >/dev/null 2>&1 || die "openssl 3 is needed to check the release's signature. Install it (apt install openssl), then run this again."
	signature=$(json_get signature "$flat")
	[ -n "$signature" ] || die "release $VERSION isn't signed."
	printf '%s' "$signature" | openssl base64 -d -A >"$tmp/release.sig" 2>/dev/null || die "release $VERSION's signature isn't base64."
	verified=""
	for key in $keys; do
		printf '%s\n' "-----BEGIN PUBLIC KEY-----" "MCowBQYDK2VwAyEA$key" "-----END PUBLIC KEY-----" >"$tmp/release-key.pem"
		if openssl pkeyutl -verify -pubin -inkey "$tmp/release-key.pem" -rawin -in "$signed" -sigfile "$tmp/release.sig" >/dev/null 2>&1; then
			verified=1
			break
		fi
	done
	[ -n "$verified" ] || die "the signature of release $VERSION doesn't match Otterflo's release key."
	say "Release $VERSION is signed with Otterflo's release key."
}

install_binary() {
	if [ -x "$BINARY" ] && [ "$("$BINARY" version 2>/dev/null)" = "otterflo-runner $VERSION" ]; then
		say "otterflo-runner $VERSION is installed already."
		return
	fi
	say "Downloading otterflo-runner $VERSION for $ARCH…"
	curl -fsSL --proto '=https,http' "$ASSET_URL" -o "$tmp/release" || die "the download at $ASSET_URL failed."
	got=$(sha256_of "$tmp/release")
	[ "$got" = "$ASSET_SHA256" ] || die "the download's SHA-256 is $got, not the release's $ASSET_SHA256."
	# The build is the runner alone, or a .tar.gz with the workspace view's daemon beside it.
	if [ "$(head -c 2 "$tmp/release" | od -An -tx1 | tr -d ' \n')" = 1f8b ]; then
		mkdir -p "$tmp/unpacked"
		tar -tvzf "$tmp/release" >"$tmp/listing" 2>/dev/null || die "the release's archive can't be read."
		while read -r line; do
			entry=${line##* }
			entry=${entry#./}
			case "$line" in -*) ;; *) die "the release's archive holds $entry, which isn't a plain file." ;; esac
			case "$entry" in otterflo-runner | otterflo-fuse) ;; *) die "the release's archive holds $entry, not just otterflo-runner and otterflo-fuse." ;; esac
		done <"$tmp/listing"
		tar -xzf "$tmp/release" -C "$tmp/unpacked" --no-same-owner --no-same-permissions || die "the release's archive couldn't be unpacked."
		[ -f "$tmp/unpacked/otterflo-runner" ] || die "the release's archive has no otterflo-runner."
		mv "$tmp/unpacked/otterflo-runner" "$tmp/otterflo-runner"
		[ -f "$tmp/unpacked/otterflo-fuse" ] && mv "$tmp/unpacked/otterflo-fuse" "$tmp/otterflo-fuse"
	else
		mv "$tmp/release" "$tmp/otterflo-runner"
	fi
	chmod 755 "$tmp/otterflo-runner"
	[ "$("$tmp/otterflo-runner" version 2>/dev/null)" = "otterflo-runner $VERSION" ] ||
		die "the downloaded runner doesn't run here, or isn't $VERSION."
	as_root install -d -m 755 "$(dirname "$BINARY")"
	as_root install -m 755 -o root -g root "$tmp/otterflo-runner" "$BINARY.new"
	as_root mv -f "$BINARY.new" "$BINARY"
	if [ -f "$tmp/otterflo-fuse" ]; then
		as_root install -m 755 -o root -g root "$tmp/otterflo-fuse" "$FUSE_BINARY.new"
		as_root mv -f "$FUSE_BINARY.new" "$FUSE_BINARY"
		say "Installed $BINARY and $FUSE_BINARY ($VERSION, SHA-256 checked)."
	else
		say "Installed $BINARY ($VERSION, SHA-256 checked)."
	fi
}

# 3. Users and folders -------------------------------------------------------------------------

nologin_shell() {
	for shell in /usr/sbin/nologin /sbin/nologin /usr/bin/false /bin/false; do
		[ -x "$shell" ] && { printf '%s' "$shell"; return; }
	done
	printf '/bin/false'
}

# The first block of PROFILE_UID_COUNT ids from PROFILE_UID_BASE up that no user and no
# subordinate range uses, or the one reserved before.
reserve_profile_ids() {
	for file in /etc/subuid /etc/subgid; do as_root touch "$file"; done
	reserved=$(as_root awk -F: -v u="$RUNNER_USER" '$1 == u { print $2; exit }' /etc/subuid)
	if [ -z "$reserved" ]; then
		base=$PROFILE_UID_BASE
		while :; do
			end=$((base + PROFILE_UID_COUNT))
			taken=$(as_root awk -F: -v b="$base" -v e="$end" '
				FILENAME ~ /passwd$/ { if ($3 >= b && $3 < e) t = 1; next }
				{ if ($2 < e && $2 + $3 > b) t = 1 }
				END { print t + 0 }' /etc/passwd /etc/subuid /etc/subgid)
			[ "$taken" = 0 ] && break
			base=$end
			[ "$base" -lt 2000000000 ] || die "no free block of user ids was found for profiles."
		done
		for file in /etc/subuid /etc/subgid; do
			as_root sh -c 'printf "%s:%s:%s\n" "$2" "$3" "$4" >>"$1"' sh "$file" "$RUNNER_USER" "$base" "$PROFILE_UID_COUNT"
		done
		reserved=$base
	fi
	PROFILE_UID_BASE=$reserved
}

make_users_and_folders() {
	shell=$(nologin_shell)
	if ! id "$RUNNER_USER" >/dev/null 2>&1; then
		as_root useradd --system --user-group --home-dir "$DATA_DIR" --no-create-home --shell "$shell" "$RUNNER_USER"
	fi
	as_root usermod -aG docker "$RUNNER_USER"
	if ! id "$VIEW_USER" >/dev/null 2>&1; then
		as_root useradd --system --user-group --home-dir / --no-create-home --shell "$shell" "$VIEW_USER"
	fi
	reserve_profile_ids
	# 0711: otterflo-view passes through to its mount points under views/, and lists nothing.
	as_root install -d -m 711 -o "$RUNNER_USER" -g "$RUNNER_USER" "$DATA_DIR"
	as_root chown "$RUNNER_USER:$RUNNER_USER" "$DATA_DIR"
	as_root chmod 711 "$DATA_DIR"
	as_root install -d -m 711 -o root -g root "$DATA_DIR/profiles"
	as_root install -d -m 755 -o root -g root "$ETC_DIR"
	if ! as_root test -f "$ENV_FILE"; then
		as_root sh -c 'umask 077; cat >"$1"' sh "$ENV_FILE" <<'SETTINGS'
# The Otterflo runner's settings (apps/runner/README.md, "Environment"). A team server's model
# keys go here too, such as ANTHROPIC_API_KEY=... Then: sudo systemctl restart otterflo-runner
SETTINGS
	fi
	as_root chmod 600 "$ENV_FILE"
	as_root chown root:root "$ENV_FILE"
	env_set OTTERFLO_API_URL "$API_URL"
	env_set RUNNER_DATA_DIR "$DATA_DIR"
	env_set PROFILE_UID_BASE "$PROFILE_UID_BASE"
	env_has RUNNER_AUTO_UPDATE || env_set RUNNER_AUTO_UPDATE on
	# A network per sandbox, and the runner on the host: each sandbox reaches it at its own
	# network's gateway, by the proxies' name, through a relay there; the proxies listen on
	# loopback only (contracts/run-locations.md, "Sandboxes on a server").
	proxy_url=$(as_root sh -c 'sed -n "s/^MODEL_PROXY_URL=//p" "$1"' sh "$ENV_FILE")
	case "$proxy_url" in
	'' | http://[0-9]*)
		env_set SANDBOX_NETWORK per-run
		env_set SANDBOX_RUNNER_ON_HOST true
		env_set MODEL_PROXY_HOST 127.0.0.1
		env_set MODEL_PROXY_URL http://models.otterflo.internal:4310
		;;
	esac
	say "Users $RUNNER_USER (in the docker group, which is root on this host) and $VIEW_USER; data in $DATA_DIR; settings in $ENV_FILE; user ids from $PROFILE_UID_BASE kept for profiles."
}

# 4. Sign-in -----------------------------------------------------------------------------------

sign_in() {
	if as_root test -s "$DATA_DIR/token"; then
		say "This runner is signed in already. To sign it in again: sudo otterflo-runner login --force"
		return
	fi
	name=${OTTERFLO_RUNNER_NAME:-}
	if [ -n "$name" ]; then
		as_root env RUNNER_DATA_DIR="$DATA_DIR" "$BINARY" login --api "$API_URL" --name "$name"
	else
		as_root env RUNNER_DATA_DIR="$DATA_DIR" "$BINARY" login --api "$API_URL"
	fi
}

runner_kind() {
	if as_root grep -q '"kind": *"workspace"' "$DATA_DIR/runner.json" 2>/dev/null; then
		printf workspace
	elif as_root grep -q '"kind": *"server"' "$DATA_DIR/runner.json" 2>/dev/null; then
		printf server
	fi
}

# 5. The workspace view, gVisor, the service ---------------------------------------------------

offer_fuse() {
	if ! command -v fusermount3 >/dev/null 2>&1; then
		if ask "Install fuse3, so runs read the workspace's files as they need them?" yes "${OTTERFLO_FUSE:-}"; then
			pkg_install fuse3 || say "fuse3 wasn't installed: install it with your package manager. Runs copy their files in and out until then."
		else
			say "Skipped fuse3: runs here copy their files in and out."
			return
		fi
	fi
	if command -v fusermount3 >/dev/null 2>&1; then
		as_root touch /etc/fuse.conf
		if ! as_root grep -q '^user_allow_other' /etc/fuse.conf; then
			if as_root grep -q '^#[[:space:]]*user_allow_other' /etc/fuse.conf; then
				as_root sed -i 's/^#[[:space:]]*user_allow_other/user_allow_other/' /etc/fuse.conf
			else
				as_root sh -c 'printf "user_allow_other\n" >>/etc/fuse.conf'
			fi
		fi
		[ -e /dev/fuse ] || say "fuse3 is here, but /dev/fuse isn't: runs copy their files in and out until it is."
	fi
	# The view runs on the host, started by its root helper: with FUSE, user_allow_other and
	# otterflo-fuse, runs mount it; otherwise they copy their files in and out.
	if command -v fusermount3 >/dev/null 2>&1 && [ -e /dev/fuse ] && [ -x "$FUSE_BINARY" ] &&
		as_root grep -q '^user_allow_other' /etc/fuse.conf; then
		env_has WORKSPACE_VIEW || env_set WORKSPACE_VIEW fuse
		say "The workspace view mounts on this host (fuse3, user_allow_other, otterflo-fuse)."
	else
		env_has WORKSPACE_VIEW || env_set WORKSPACE_VIEW copy
		[ -x "$FUSE_BINARY" ] || say "This release has no otterflo-fuse: runs copy their files in and out."
	fi
}

runsc_registered() { as_root docker info --format '{{range $name, $_ := .Runtimes}}{{$name}} {{end}}' 2>/dev/null | grep -qw runsc; }

offer_gvisor() {
	kind=$1
	if runsc_registered; then
		env_set SANDBOX_RUNTIME runsc
		say "Sandboxes run under gVisor (runsc is registered with Docker)."
		return
	fi
	if [ "$kind" = workspace ]; then default=yes; else default=no; fi
	if ! ask "Install gVisor $GVISOR_RELEASE, so sandboxes get a kernel of their own? (Profiles on a team server need it.)" "$default" "${OTTERFLO_GVISOR:-}"; then
		env_has SANDBOX_RUNTIME || env_set SANDBOX_RUNTIME runc
		say "Sandboxes run on runc. To change that later: install gVisor, then set SANDBOX_RUNTIME=runsc in $ENV_FILE."
		return
	fi
	command -v bzip2 >/dev/null 2>&1 || pkg_install bzip2 || die "bzip2 is needed to unpack gVisor."
	base="https://storage.googleapis.com/gvisor/releases/release/$GVISOR_RELEASE/$GVISOR_ARCH"
	say "Downloading gVisor $GVISOR_RELEASE…"
	curl -fsSL "$base/gvisor.tar.bz2" -o "$tmp/gvisor.tar.bz2" || die "gVisor's download failed."
	got=$( (sha512sum "$tmp/gvisor.tar.bz2" 2>/dev/null || openssl dgst -sha512 -r "$tmp/gvisor.tar.bz2") | cut -d' ' -f1)
	[ "$got" = "$GVISOR_SHA512" ] || die "gVisor's download doesn't match its pinned SHA-512."
	mkdir -p "$tmp/gvisor"
	tar -xjf "$tmp/gvisor.tar.bz2" -C "$tmp/gvisor"
	if [ ! -x "$tmp/gvisor/runsc" ] || [ ! -d "$tmp/gvisor/gvisor-bin" ]; then
		die "gVisor's release doesn't have runsc and its gvisor-bin folder."
	fi
	# runsc looks for its gvisor-bin folder beside itself.
	as_root install -m 755 -o root -g root "$tmp/gvisor/runsc" /usr/local/bin/runsc
	[ -x "$tmp/gvisor/containerd-shim-runsc-v1" ] && as_root install -m 755 -o root -g root "$tmp/gvisor/containerd-shim-runsc-v1" /usr/local/bin/containerd-shim-runsc-v1
	as_root rm -rf /usr/local/bin/gvisor-bin
	as_root cp -R "$tmp/gvisor/gvisor-bin" /usr/local/bin/gvisor-bin
	as_root chown -R root:root /usr/local/bin/gvisor-bin
	as_root /usr/local/bin/runsc install >/dev/null
	# Docker reads its runtimes again on reload, without stopping its containers.
	as_root systemctl reload docker 2>/dev/null || as_root systemctl restart docker
	i=0
	until runsc_registered; do
		i=$((i + 1))
		[ "$i" -lt 20 ] || die "Docker didn't take gVisor's runtime. See /etc/docker/daemon.json."
		sleep 1
	done
	env_set SANDBOX_RUNTIME runsc
	say "Sandboxes run under gVisor $GVISOR_RELEASE."
}

write_units() {
	as_root sh -c 'cat >"$1"' sh "$UNIT_DIR/otterflo-runner.service" <<EOF
# Installed by Otterflo's install script (apps/runner/scripts/install-runner.sh).
[Unit]
Description=Otterflo runner
After=network-online.target docker.service otterflo-view-helper.service
Wants=network-online.target docker.service otterflo-view-helper.service

[Service]
Type=simple
User=$RUNNER_USER
Group=$RUNNER_USER
SupplementaryGroups=docker
EnvironmentFile=$ENV_FILE
Environment=RUNNER_DATA_DIR=$DATA_DIR
ExecStart=$BINARY remote
Restart=always
RestartSec=5
TimeoutStopSec=60
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=$DATA_DIR -/run/otterflo-view
ProtectHome=yes
PrivateTmp=yes
RuntimeDirectory=otterflo-runner
RuntimeDirectoryMode=0700

[Install]
WantedBy=multi-user.target
EOF
	# The workspace view's root helper: the daemons run on the host as otterflo-view, which the
	# runner's own service (NoNewPrivileges) can't start. No namespacing here: its mounts must be
	# the host's, for Docker to bind them into sandboxes. Its daemons outlive a restart of it.
	as_root sh -c 'cat >"$1"' sh "$UNIT_DIR/otterflo-view-helper.service" <<EOF
# Installed by Otterflo's install script (apps/runner/scripts/install-runner.sh).
[Unit]
Description=Otterflo runner's workspace view helper
After=local-fs.target
Before=otterflo-runner.service

[Service]
Type=simple
ExecStart=$BINARY view-helper --data-dir $DATA_DIR
Restart=always
RestartSec=2
KillMode=process
RuntimeDirectory=otterflo-view-helper
RuntimeDirectoryPreserve=yes

[Install]
WantedBy=multi-user.target
EOF
	as_root sh -c 'cat >"$1"' sh "$UNIT_DIR/otterflo-runner-update.service" <<EOF
# Installed by Otterflo's install script. It updates the runner once no run is going.
[Unit]
Description=Otterflo runner update
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
EnvironmentFile=$ENV_FILE
ExecStart=$BINARY update --when-idle
EOF
	as_root sh -c 'cat >"$1"' sh "$UNIT_DIR/otterflo-runner-update.timer" <<EOF
# Installed by Otterflo's install script. Checks for a runner release once a day.
[Unit]
Description=Daily check for an Otterflo runner release

[Timer]
OnCalendar=daily
RandomizedDelaySec=1h
Persistent=true

[Install]
WantedBy=timers.target
EOF
	as_root systemctl daemon-reload
	as_root systemctl enable --quiet otterflo-view-helper.service otterflo-runner.service otterflo-runner-update.timer
	as_root systemctl restart otterflo-view-helper.service
	as_root systemctl restart otterflo-runner.service
	as_root systemctl start otterflo-runner-update.timer
	say "Started otterflo-runner.service, its workspace view helper and its daily update check (otterflo-runner-update.timer)."
}

main() {
	API_URL=${OTTERFLO_API_URL:-$DEFAULT_API_URL}
	API_URL=${API_URL%/}
	PLAIN_HTTP=0
	case "$API_URL" in
	https://*) ;;
	http://*)
		PLAIN_HTTP=1
		say "The Otterflo API at $API_URL is plain HTTP: only for development."
		;;
	*) die "OTTERFLO_API_URL must be an http(s) address." ;;
	esac
	tmp=$(mktemp -d)
	trap 'rm -rf "$tmp"' EXIT INT TERM

	check_machine
	check_release
	install_binary
	make_users_and_folders
	sign_in
	kind=$(runner_kind)
	offer_fuse
	offer_gvisor "$kind"
	write_units

	say ""
	as_root "$BINARY" doctor || true
	say ""
	name=$(as_root sed -n 's/^ *"name": *"\(.*\)",*$/\1/p' "$DATA_DIR/runner.json" 2>/dev/null | head -n 1)
	name=${name:-This server}
	case "$kind" in
	server) say "$name is your server now. Sign in to Claude Code on it: sudo otterflo-runner sign-in claude" ;;
	workspace) say "$name is a team server now. Add its model keys to $ENV_FILE (such as ANTHROPIC_API_KEY=...), then: sudo systemctl restart otterflo-runner" ;;
	*) say "$name is installed. sudo otterflo-runner doctor checks it again any time." ;;
	esac
}

# Everything runs from here, so a download cut short runs nothing.
main "$@"
