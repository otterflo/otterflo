#!/bin/sh
# A runner installed on a server, checked on an E2B stand-in for one (contracts/run-locations.md,
# "A personal or team server"): tests/server.rs, as root on Debian 13 with systemd, Docker
# Engine (Debian's), gVisor (the install script's pinned release) and bindfs. Opt in: it costs a
# little E2B time (E2B_API_KEY in apps/runner/.env), and the stand-in reaches Debian's mirrors,
# gVisor's release and Docker Hub (busybox). Nothing is installed on this computer: the test is
# built for x86_64 in a throwaway container (Debian's cross toolchain, a volume of its own), and
# the stand-in is removed when it ends.
#
#   apps/runner/scripts/e2b-server.sh
set -eu

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
standin="python3 -I $here/e2b-standin.py"
work=$(mktemp -d)
export E2B_STANDIN_STATE="$work/standin.json"
cleanup() {
	[ -f "$E2B_STANDIN_STATE" ] && $standin kill || true
	rm -rf "$work"
}
trap cleanup EXIT INT TERM

echo "== tests/server.rs for x86_64 Linux, in a throwaway container"
docker volume create otterflo-x86-check-target >/dev/null
docker run --rm -v "$repo":/repo:ro -v otterflo_cargo-registry:/usr/local/cargo/registry \
	-v otterflo-x86-check-target:/target -v "$work":/out -e CARGO_TARGET_DIR=/target \
	-e CARGO_PROFILE_DEV_DEBUG=0 -w /repo rust:1.100.0-trixie sh -c '
	set -e
	apt-get update -qq >/dev/null
	DEBIAN_FRONTEND=noninteractive apt-get install -y -qq gcc-x86-64-linux-gnu libc6-dev-amd64-cross binutils-x86-64-linux-gnu >/dev/null
	rustup target add x86_64-unknown-linux-gnu >/dev/null 2>&1
	export CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER=x86_64-linux-gnu-gcc CC_x86_64_unknown_linux_gnu=x86_64-linux-gnu-gcc AR_x86_64_unknown_linux_gnu=x86_64-linux-gnu-ar
	built=$(cargo test --locked -q -p otterflo-runner --test server --no-run --target x86_64-unknown-linux-gnu --message-format=json 2>/dev/null | grep "\"kind\":\[\"test\"\]" | grep "\"name\":\"server\"" | sed -n "s/.*\"executable\":\"\([^\"]*\)\".*/\1/p" | tail -n 1)
	[ -n "$built" ] || { echo "tests/server.rs did not build" >&2; exit 1; }
	x86_64-linux-gnu-strip -o /out/server "$built"'

echo "== the stand-in server"
$standin create
cat >"$work/setup.sh" <<'EOF'
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null
apt-get install -y -qq docker.io docker-cli fuse3 bindfs bzip2 iproute2 procps >/dev/null
base=https://storage.googleapis.com/gvisor/releases/release/20261116.0/x86_64
mkdir -p /tmp/gv && cd /tmp/gv
curl -fsSLO $base/gvisor.tar.bz2 && curl -fsSLO $base/gvisor.tar.bz2.sha512 && sha512sum -c gvisor.tar.bz2.sha512 >/dev/null
tar -xjf gvisor.tar.bz2
install -m 0755 runsc /usr/local/bin/runsc && rm -rf /usr/local/bin/gvisor-bin && cp -R gvisor-bin /usr/local/bin/gvisor-bin
/usr/local/bin/runsc install >/dev/null
systemctl restart docker
for i in $(seq 30); do docker info >/dev/null 2>&1 && break; sleep 1; done
grep -qs '^user_allow_other' /etc/fuse.conf || echo user_allow_other >>/etc/fuse.conf
for user in otterflo-runner otterflo-view; do id "$user" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$user"; done
docker pull -q busybox:1.37.0 >/dev/null
printf 'FROM busybox:1.37.0\nUSER 65534:65534\n' | docker build -q -t otterflo-server-test:nobody - >/dev/null
echo "docker $(docker version --format '{{.Server.Version}}'), $(runsc --version | head -n 1), $(bindfs --version | head -n 1)"
EOF
$standin run "$work/setup.sh" 900
$standin upload "$work/server" /root/server
$standin sh 'chmod 755 /root/server && cd /root && OTTERFLO_RUNNER_SERVER=1 ./server --nocapture --test-threads=1' 900
