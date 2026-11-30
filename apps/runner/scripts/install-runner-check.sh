#!/bin/sh
# Checks install-runner.sh in a throwaway Linux container with systemd and Docker inside
# (contracts/run-locations.md, "Install"). Nothing is installed on this computer: the runner is
# built in the dev stack's Rust container (`make up`), in a target folder of its own
# (target/install-check, inside the container's volume), with a release key made for this check
# alone; the container is removed when it ends (KEEP=1 keeps it for a look).
#
#   apps/runner/scripts/install-runner-check.sh
#
# Against a fake Otterflo API inside the container (install-runner-fake-api.py), it checks:
#   - a team server's install, from `curl … | sh`: the machine's checks, the signed release, the
#     users, folders and their modes, the profiles' ids, the sign-in with a code, fuse3, gVisor
#     (and a sandbox under it), the units, and the service heartbeating with the token from its
#     file; only the calls it needs, and no address in the script but those;
#   - `otterflo-runner doctor` there;
#   - that running it again changes nothing and doesn't sign in again;
#   - that a release whose SHA-256 or signature doesn't match is refused, by the script and by
#     `otterflo-runner update`, and the runner is left as it was;
#   - `otterflo-runner update` to a newer signed release, with the service restarted on it;
#   - a personal server's sign-in and its next step;
#   - that a machine without systemd is turned away first thing.
# The container reaches the internet for Debian's packages, gVisor's release and busybox only.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
compose="docker compose -p otterflo -f $repo/.docker/docker-compose.dev.yml"
name=otterflo-install-check
image=otterflo-install-check:local
api=http://127.0.0.1:8080
work=$(mktemp -d)
failures=0

pass() { printf 'CHECK ok    %s\n' "$*"; }
fail() {
	printf 'CHECK FAIL  %s\n' "$*"
	failures=$((failures + 1))
}
inside() { docker exec "$name" sh -c "$1"; }
check() {
	if inside "$2" >/dev/null 2>&1; then pass "$1"; else fail "$1"; fi
}
cleanup() {
	[ "${KEEP:-}" = 1 ] || docker rm -f -v "$name" >/dev/null 2>&1 || true
	rm -rf "$work"
}
trap cleanup EXIT INT TERM

say() { printf '\n== %s\n' "$*"; }

say "A Linux runner with a test release key, built in the dev stack's Rust container"
$compose exec -T storage sh -c '
	set -e
	d=/repo/target/install-check
	mkdir -p "$d"
	[ -f "$d/test-release-key.pem" ] || openssl genpkey -algorithm ed25519 -out "$d/test-release-key.pem"
	[ -f "$d/test-old-key.pem" ] || openssl genpkey -algorithm ed25519 -out "$d/test-old-key.pem"
	# Two keys, as during a rotation: an old one that signs nothing here, then the test key, which
	# signs every release. The second of two verifying is enough, for the script and the runner.
	old=$(openssl pkey -in "$d/test-old-key.pem" -pubout -outform DER | tail -c 32 | base64 -w0)
	new=$(openssl pkey -in "$d/test-release-key.pem" -pubout -outform DER | tail -c 32 | base64 -w0)
	printf "%s,%s" "$old" "$new" >"$d/test-release-key.pub"
	OTTERFLO_RELEASE_KEY=$(cat "$d/test-release-key.pub") CARGO_TARGET_DIR="$d" cargo build -q -p otterflo-runner -p otterflo-fuse'
for file in debug/otterflo-runner debug/otterflo-fuse test-release-key.pem test-release-key.pub; do
	$compose cp "storage:/repo/target/install-check/$file" "$work/$(basename "$file")" >/dev/null 2>&1
done

say "A throwaway Debian 13 with systemd and Docker"
docker build -q -t "$image" - >/dev/null <<'EOF'
FROM debian:trixie
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
      systemd systemd-sysv dbus docker.io docker-cli curl ca-certificates openssl python3 procps iproute2 shellcheck >/dev/null \
    && rm -rf /var/lib/apt/lists/*
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
EOF
docker rm -f -v "$name" >/dev/null 2>&1 || true
docker run -d --name "$name" --hostname acme-build --privileged --cgroupns=host \
	-v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock \
	--mount type=volume,dst=/var/lib/docker \
	-v "$work:/work:ro" -v "$here:/scripts:ro" "$image" >/dev/null
inside 'systemctl is-system-running --wait >/dev/null 2>&1 || true; for i in $(seq 60); do docker info >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1' ||
	{ fail "Docker started in the container"; exit 1; }
pass "systemd and Docker $(inside "docker version --format '{{.Server.Version}}'") are up in the container"

check "the script passes shellcheck" 'shellcheck -s sh /scripts/install-runner.sh'
urls=$(grep -o 'https\{0,1\}://[A-Za-z0-9][^ "]*' "$here/install-runner.sh" | sed 's/[)\\.,]*$//' | sort -u | tr '\n' ' ')
expected='http://models.otterflo.internal:4310 https://api.otterflo.com https://app.otterflo.com/install/runner https://docs.docker.com/engine/install/ https://storage.googleapis.com/gvisor/releases/release/$GVISOR_RELEASE/$GVISOR_ARCH '
if [ "$urls" = "$expected" ]; then pass "the script names no address but the API's, gVisor's release, Docker's docs and the proxies' name inside sandboxes"; else fail "addresses in the script: $urls"; fi

inside '
	mkdir -p /srv/fake/assets
	cp /work/test-release-key.pub /srv/fake/release-key.pub
	cp /work/otterflo-runner /srv/fake/real-runner && chmod 755 /srv/fake/real-runner
	mkdir -p /srv/fake/build && cp /work/otterflo-runner /work/otterflo-fuse /srv/fake/build/ && chmod 755 /srv/fake/build/*
	tar -czf /srv/fake/release.tar.gz -C /srv/fake/build otterflo-runner otterflo-fuse
	echo workspace >/srv/fake/kind'
docker exec -d "$name" python3 /scripts/install-runner-fake-api.py --dir /srv/fake --script /scripts/install-runner.sh --port 8080
inside "for i in \$(seq 30); do curl -fs $api/health >/dev/null && exit 0; sleep 0.2; done; exit 1"

# publish VERSION FILE [sha|signature]: a release of FILE, signed with the test key; `sha` serves
# other bytes than it signed, `signature` names another binary's SHA-256 under the same signature.
publish() {
	inside "
		set -e
		cd /srv/fake
		case \$(uname -m) in x86_64) arch=x86_64 ;; *) arch=arm64 ;; esac
		cp '$2' assets/otterflo-runner-$1
		sha=\$(sha256sum assets/otterflo-runner-$1 | cut -d' ' -f1)
		printf 'otterflo-runner release\nversion %s\nasset %s %s\n' '$1' \"\$arch\" \"\$sha\" >signed.txt
		sig=\$(openssl pkeyutl -sign -inkey /work/test-release-key.pem -rawin -in signed.txt | base64 -w0)
		case '${3:-}' in
		sha) printf 'not the runner\n' >>assets/otterflo-runner-$1 ;;
		signature) printf '#!/bin/sh\necho evil\n' >assets/otterflo-runner-$1; sha=\$(sha256sum assets/otterflo-runner-$1 | cut -d' ' -f1) ;;
		esac
		printf '{\"version\":\"%s\",\"assets\":[{\"arch\":\"%s\",\"url\":\"$api/assets/otterflo-runner-%s\",\"sha256\":\"%s\"}],\"signature\":\"%s\"}' '$1' \"\$arch\" '$1' \"\$sha\" \"\$sig\" >release.json"
}

version=$(inside '/work/otterflo-runner version' | cut -d' ' -f2)
# The first release is a .tar.gz of the runner and the view's daemon, as the release build makes it.
publish "$version" /srv/fake/release.tar.gz

say "A team server's install: curl $api/install/runner | sh"
if docker exec -e OTTERFLO_YES=1 "$name" sh -c "curl -fsSL $api/install/runner | sh" >"$work/install.log" 2>&1; then
	pass "the install finished"
else
	fail "the install finished"
fi
sed 's/^/    | /' "$work/install.log"
token=$(inside 'cat /srv/fake/token')
log() { grep -q "$1" "$work/install.log"; }
if log "enter WDJB-MJHT. This server will be called acme-build."; then pass "it showed the code and the server's name"; else fail "it showed the code"; fi
if log "acme-build is connected to Acme as a team server."; then pass "it said what it is connected to"; else fail "it said what it is connected to"; fi
if log "Release $version is signed with Otterflo's release key."; then pass "it checked the release's signature"; else fail "it checked the release's signature"; fi
if grep -q "$token" "$work/install.log"; then fail "it printed the token"; else pass "it never printed the token"; fi
check "the binary is root's, 0755, and says its version" "[ \"\$(stat -c '%a %U:%G' /usr/local/bin/otterflo-runner)\" = '755 root:root' ] && [ \"\$(otterflo-runner version)\" = 'otterflo-runner $version' ]"
check "the data folder is otterflo-runner's, 0711 (otterflo-view passes through to its mount points)" "[ \"\$(stat -c '%a %U:%G' /var/lib/otterflo-runner)\" = '711 otterflo-runner:otterflo-runner' ]"
check "otterflo-fuse came with the runner from the release's archive" "[ \"\$(stat -c '%a %U:%G' /usr/local/bin/otterflo-fuse)\" = '755 root:root' ] && cmp -s /usr/local/bin/otterflo-fuse /work/otterflo-fuse"
check "sandboxes get a network each and reach the runner on the host; the proxies listen on loopback; the view mounts" "grep -qx 'SANDBOX_NETWORK=per-run' /etc/otterflo-runner/env && grep -qx 'SANDBOX_RUNNER_ON_HOST=true' /etc/otterflo-runner/env && grep -qx 'MODEL_PROXY_HOST=127.0.0.1' /etc/otterflo-runner/env && grep -qx 'MODEL_PROXY_URL=http://models.otterflo.internal:4310' /etc/otterflo-runner/env && grep -qx 'WORKSPACE_VIEW=fuse' /etc/otterflo-runner/env"
check "the view helper runs as root, its socket the runner's group's, and views is a shared mount" "systemctl is-active -q otterflo-view-helper && [ \"\$(stat -c '%a %U:%G' /run/otterflo-view-helper/helper.sock)\" = '660 root:otterflo-runner' ] && findmnt -no PROPAGATION /var/lib/otterflo-runner/views | grep -q shared"
check "the token is otterflo-runner's, 0600" "[ \"\$(stat -c '%a %U:%G' /var/lib/otterflo-runner/token)\" = '600 otterflo-runner:otterflo-runner' ] && [ \"\$(cat /var/lib/otterflo-runner/token)\" = '$token' ]"
check "runner.json is otterflo-runner's, 0600, and says a team server" "[ \"\$(stat -c '%a %U:%G' /var/lib/otterflo-runner/runner.json)\" = '600 otterflo-runner:otterflo-runner' ] && grep -q '\"kind\": \"workspace\"' /var/lib/otterflo-runner/runner.json"
check "profiles/ is root's, 0711" "[ \"\$(stat -c '%a %U:%G' /var/lib/otterflo-runner/profiles)\" = '711 root:root' ]"
check "the settings are root's, 0600, with the API, the data folder, gVisor and the profiles' ids" "[ \"\$(stat -c '%a %U:%G' /etc/otterflo-runner/env)\" = '600 root:root' ] && grep -qx 'OTTERFLO_API_URL=$api' /etc/otterflo-runner/env && grep -qx 'RUNNER_DATA_DIR=/var/lib/otterflo-runner' /etc/otterflo-runner/env && grep -qx 'SANDBOX_RUNTIME=runsc' /etc/otterflo-runner/env && grep -qx 'PROFILE_UID_BASE=200000' /etc/otterflo-runner/env"
check "otterflo-runner is a system user in the docker group, and otterflo-view a system user" "id -nG otterflo-runner | grep -qw docker && [ \$(id -u otterflo-runner) -lt 1000 ] && id otterflo-view"
check "user ids 200000 to 265535 are reserved for profiles" "grep -qx 'otterflo-runner:200000:65536' /etc/subuid && grep -qx 'otterflo-runner:200000:65536' /etc/subgid"
check "fuse3 is installed, with user_allow_other" "command -v fusermount3 && grep -qx 'user_allow_other' /etc/fuse.conf"
check "gVisor is installed with its gvisor-bin folder and registered with Docker" "[ -x /usr/local/bin/runsc ] && [ -d /usr/local/bin/gvisor-bin ] && docker info --format '{{range \$k, \$_ := .Runtimes}}{{\$k}} {{end}}' | grep -qw runsc"
if inside 'docker pull -q busybox:1.37.0 >/dev/null && docker run --rm --runtime=runsc busybox:1.37.0 dmesg' >"$work/runsc.log" 2>&1 && grep -qi gvisor "$work/runsc.log"; then
	pass "a sandbox runs under gVisor: $(head -n 1 "$work/runsc.log")"
else
	fail "a sandbox runs under gVisor: $(tail -n 2 "$work/runsc.log" | tr '\n' ' ')"
fi
check "the service and the daily update check are enabled and running" "systemctl is-enabled otterflo-runner.service && systemctl is-active otterflo-runner.service && systemctl is-enabled otterflo-runner-update.timer && systemctl is-active otterflo-runner-update.timer"
check "the service runs as otterflo-runner with NoNewPrivileges and ProtectSystem=strict" "[ \"\$(systemctl show -p User --value otterflo-runner)\" = otterflo-runner ] && [ \"\$(systemctl show -p NoNewPrivileges --value otterflo-runner)\" = yes ] && [ \"\$(systemctl show -p ProtectSystem --value otterflo-runner)\" = strict ] && [ \"\$(systemctl show -p Restart --value otterflo-runner)\" = always ]"
if inside 'for i in $(seq 60); do [ -s /srv/fake/heartbeat.json ] && exit 0; sleep 1; done; exit 1'; then
	pass "the service heartbeats with the token from its file: $(inside 'cat /srv/fake/heartbeat.json')"
else
	fail "the service heartbeats"
	inside 'journalctl -u otterflo-runner --no-pager -n 30' | sed 's/^/    | /'
fi
check "its heartbeat says it keeps sessions and mounts the view on its host" "python3 -c \"import json, sys; h = json.load(open('/srv/fake/heartbeat.json')); sys.exit(0 if h.get('sessions') is True and h.get('view') is True else 1)\""
calls=$(inside "python3 -c \"
import json
seen = sorted({(l['method'], l['path'], l['token']) for l in map(json.loads, open('/srv/fake/requests.log'))})
print(' '.join(f'{m}:{p}:{t}' for m, p, t in seen))\"")
expected="GET:/assets/otterflo-runner-$version:False GET:/health:False GET:/install/runner:False GET:/v1/runner/me:True GET:/v1/runner/release:False GET:/v1/runner/work:True POST:/v1/runner/device-codes:False POST:/v1/runner/device-codes/token:False POST:/v1/runner/heartbeat:True"
if [ "$calls" = "$expected" ]; then pass "only the calls it needs reached the API: $calls"; else fail "calls: $calls"; fi

say "otterflo-runner doctor"
inside 'otterflo-runner doctor' >"$work/doctor.log" 2>&1 || true
sed 's/^/    | /' "$work/doctor.log"
for line in "acme-build, a team server in Acme" "Docker Engine" "Sandboxes run under gVisor (runsc version release-20261116.0)." "The workspace view can mount here: FUSE, user_allow_other, otterflo-fuse and the otterflo-view user." "The API at $api answers" "The API takes this runner's token: acme-build, a team server in Acme." "The service is running, and its daily update check is on." "This is the latest runner, $version."; do
	if grep -qF "$line" "$work/doctor.log"; then pass "doctor: $line"; else fail "doctor: $line"; fi
done

say "Running the script again"
before=$(inside 'sha256sum /var/lib/otterflo-runner/token /etc/otterflo-runner/env /usr/local/bin/otterflo-runner')
if docker exec -e OTTERFLO_YES=1 "$name" sh -c "curl -fsSL $api/install/runner | sh" >"$work/again.log" 2>&1 &&
	grep -q "installed already" "$work/again.log" && grep -q "signed in already" "$work/again.log" &&
	[ "$before" = "$(inside 'sha256sum /var/lib/otterflo-runner/token /etc/otterflo-runner/env /usr/local/bin/otterflo-runner')" ] &&
	[ "$(inside 'grep -c ^otterflo-runner: /etc/subuid')" = 1 ]; then
	pass "a second run changes nothing and doesn't sign in again"
else
	fail "a second run"
	sed 's/^/    | /' "$work/again.log"
fi

say "Releases that don't check out"
inside 'printf "#!/bin/sh\nif [ \"\${1:-}\" = version ]; then echo \"otterflo-runner 99.0.0\"; exit 0; fi\nexec /srv/fake/real-runner \"\$@\"\n" >/srv/fake/newer-runner && chmod 755 /srv/fake/newer-runner'
for how in sha signature; do
	publish 99.0.0 /srv/fake/newer-runner "$how"
	if docker exec -e OTTERFLO_YES=1 "$name" sh -c "curl -fsSL $api/install/runner | sh" >"$work/bad.log" 2>&1; then
		fail "the script refuses a release whose $how doesn't match"
	elif case $how in sha) grep -q "SHA-256 is" "$work/bad.log" ;; *) grep -q "doesn't match Otterflo's release key" "$work/bad.log" ;; esac; then
		pass "the script refuses a release whose $how doesn't match: $(tail -n 1 "$work/bad.log")"
	else
		fail "the script's refusal: $(tail -n 1 "$work/bad.log")"
	fi
	if inside 'otterflo-runner update' >"$work/bad.log" 2>&1; then
		fail "update refuses a release whose $how doesn't match"
	else
		pass "update refuses a release whose $how doesn't match: $(tail -n 1 "$work/bad.log")"
	fi
	check "the runner is left as it was" "[ \"\$(otterflo-runner version)\" = 'otterflo-runner $version' ] && systemctl is-active otterflo-runner"
done

say "otterflo-runner update to a newer signed release"
publish 99.0.0 /srv/fake/newer-runner
inside 'rm -f /srv/fake/heartbeat.json'
check "update --check says it is out, and changes nothing" "otterflo-runner update --check | grep -q 'otterflo-runner 99.0.0 is out' && [ \"\$(otterflo-runner version)\" = 'otterflo-runner $version' ]"
check "the timer's update does nothing with RUNNER_AUTO_UPDATE=off" "RUNNER_AUTO_UPDATE=off otterflo-runner update --when-idle | grep -q 'Updates are off'"
if inside 'otterflo-runner update' >"$work/update.log" 2>&1 && grep -q "Updated otterflo-runner from $version to 99.0.0." "$work/update.log"; then
	pass "update swapped in 99.0.0: $(tr '\n' ' ' <"$work/update.log")"
else
	fail "update: $(tr '\n' ' ' <"$work/update.log")"
fi
check "the old binary stays as otterflo-runner.previous" "cmp -s /usr/local/bin/otterflo-runner.previous /srv/fake/real-runner && [ \"\$(otterflo-runner version)\" = 'otterflo-runner 99.0.0' ]"
if inside 'for i in $(seq 60); do [ -s /srv/fake/heartbeat.json ] && systemctl is-active -q otterflo-runner && exit 0; sleep 1; done; exit 1'; then
	pass "the service restarted on the new binary and heartbeats"
else
	fail "the service after the update"
fi

say "A personal server's sign-in"
inside 'systemctl stop otterflo-runner; rm -f /var/lib/otterflo-runner/token /var/lib/otterflo-runner/runner.json; echo server >/srv/fake/kind'
if docker exec -e OTTERFLO_YES=1 "$name" sh -c "curl -fsSL $api/install/runner | sh" >"$work/personal.log" 2>&1 &&
	grep -q "acme-build is connected to Acme as your server." "$work/personal.log" &&
	grep -q "Sign in to Claude Code on it: sudo otterflo-runner sign-in claude" "$work/personal.log"; then
	pass "a personal server signs in, and is told to sign in to Claude Code next"
else
	fail "a personal server"
	sed 's/^/    | /' "$work/personal.log"
fi

say "otterflo-runner logout"
if inside 'otterflo-runner logout' >"$work/logout.log" 2>&1 &&
	grep -q "Removed acme-build, your server in Acme from Otterflo." "$work/logout.log" &&
	grep -q "Stopped and turned off otterflo-runner.service, otterflo-runner-update.timer and otterflo-view-helper.service." "$work/logout.log"; then
	pass "logout removes the runner from Otterflo and stops its service: $(tr '\n' ' ' <"$work/logout.log")"
else
	fail "logout: $(tr '\n' ' ' <"$work/logout.log")"
fi
check "the token and runner.json are gone, the records stay, and the service is off" "[ ! -e /var/lib/otterflo-runner/token ] && [ ! -e /var/lib/otterflo-runner/runner.json ] && [ -d /var/lib/otterflo-runner/profiles ] && ! systemctl is-active -q otterflo-runner && ! systemctl is-enabled -q otterflo-runner"
check "the API was told with the runner's own token, and takes it no more" "grep -q '\"method\": \"DELETE\", \"path\": \"/v1/runner/me\", \"token\": true' /srv/fake/requests.log && [ \"\$(curl -s -o /dev/null -w '%{http_code}' -H \"authorization: Bearer \$(cat /srv/fake/token)\" $api/v1/runner/me)\" = 401 ]"

say "A machine without systemd"
if docker run --rm -v "$here:/scripts:ro" debian:trixie sh /scripts/install-runner.sh >"$work/nosystemd.log" 2>&1; then
	fail "a machine without systemd is turned away"
elif grep -q "this machine has no systemd" "$work/nosystemd.log"; then
	pass "a machine without systemd is turned away: $(cat "$work/nosystemd.log")"
else
	fail "without systemd: $(cat "$work/nosystemd.log")"
fi

printf '\n%s\n' "$([ "$failures" = 0 ] && echo "All checks passed." || echo "$failures checks failed.")"
[ "$failures" = 0 ]
