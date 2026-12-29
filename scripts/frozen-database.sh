#!/usr/bin/env bash
# The frozen version's own end-to-end suite, on the database this checkout makes. The frozen version
# (FROZEN_TAG, .github/workflows/frozen-database.yml) has to keep running on a database a newer one
# migrated, so that going back to it is a deploy and nothing else.
#
# How: this checkout's migrations go into the template1 of an empty server, which Postgres copies for
# every new database. The databases the frozen suite makes for itself then start with the newest
# tables, and its own migrate step finds nothing left to run.
#
#   scripts/frozen-database.sh                              the whole suite, in 4 parts at the same time
#   scripts/frozen-database.sh --parts 6                    in 6 parts
#   scripts/frozen-database.sh --part 2/4                   the second of 4 parts alone, for a CI matrix
#   scripts/frozen-database.sh test/chats.e2e-spec.ts       these suites only (paths from apps/api)
#   scripts/frozen-database.sh --frozen <folder>            in a clean checkout of the tag you have, not a temporary one
#   scripts/frozen-database.sh --baseline <suites>          on the frozen version's own database: do they fail there too?
#
# It writes to template1, so it only talks to servers it started: no option or variable takes an
# address, and each run makes up a database user that no other server has. Every part has its own
# Postgres and Redis (the API's Redis channels reach every database of one server), on 127.0.0.1
# from port 5551 up, two a part; FROZEN_PORTS_FROM moves them. They go when the script ends, however
# it ends.
#
# One test is skipped, UNFIT below, and dates that have come since the release are moved, CAME below.
# The suites that need the dev stack's runner and demo database skip themselves, as in ci.yml: Docker
# is out of the tests' reach, so a dev stack that is up is neither used nor touched. Any other skipped
# test, or a suite that didn't run, fails the check.
set -euo pipefail

# It deletes the newest migration's row and expects `/ready` to miss it. On a newer database that row
# is one the frozen version doesn't know, and rightly doesn't miss.
UNFIT="readiness (e2e) > isn't while a migration of this build hasn't run"
# Their blocks, by the start of their tests' names.
NEED_DEV_STACK='["data sources (e2e) > ", "design live data and export (e2e) > ", "remote runners (e2e) > with the runner in remote mode > "]'

# ci.yml's.
POSTGRES_IMAGE=postgres:18.7-alpine
REDIS_IMAGE=redis:8.10.3-alpine

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tag="${FROZEN_TAG:-$(sed -n 's/^  FROZEN_TAG: //p' "$root/.github/workflows/frozen-database.yml")}"
ports_from="${FROZEN_PORTS_FROM:-5551}"

die() {
  echo "$*" >&2
  exit 1
}
usage() { sed -n '2,/^set -/s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"; }

frozen="" parts="" part="" baseline="" suites=()
while [ $# -gt 0 ]; do
  case "$1" in
    --frozen | --parts | --part)
      [ $# -ge 2 ] || die "$1 needs a value."
      case "$1" in
        --frozen) frozen="$2" ;;
        --parts) parts="$2" ;;
        --part) part="$2" ;;
      esac
      shift 2
      ;;
    --baseline) baseline=yes && shift ;;
    -h | --help) usage && exit 0 ;;
    -*) die "There is no option $1 (--help lists them)." ;;
    *) suites+=("${1#apps/api/}") && shift ;;
  esac
done

# `numbers`: the parts to run now, out of `of`.
if [ -n "$part" ]; then
  [ -z "$parts" ] || die "--part names one part of its own count: leave out --parts."
  [[ "$part" =~ ^([1-9][0-9]*)/([1-9][0-9]*)$ ]] && [ "${BASH_REMATCH[1]}" -le "${BASH_REMATCH[2]}" ] || die "--part takes a part and how many there are, such as 2/4, not $part."
  numbers=("${BASH_REMATCH[1]}") of="${BASH_REMATCH[2]}"
else
  of="${parts:-4}"
  [[ "$of" =~ ^[1-9][0-9]*$ ]] || die "--parts takes a number, not $of."
  if [ "${#suites[@]}" -gt 0 ] && [ "${#suites[@]}" -lt "$of" ]; then of="${#suites[@]}"; fi
  numbers=()
  for ((number = 1; number <= of; number++)); do numbers+=("$number"); done
fi
[[ "$ports_from" =~ ^[1-9][0-9]*$ ]] || die "FROZEN_PORTS_FROM takes a port, not $ports_from."
[ -n "$tag" ] || die "No FROZEN_TAG in .github/workflows/frozen-database.yml."
[ -d "$root/apps/api/node_modules" ] || die "This checkout's migrations need its packages: pnpm install."
docker info >/dev/null 2>&1 || die "Docker isn't running."

work="$(mktemp -d "${TMPDIR:-/tmp}/otterflo-frozen.XXXXXX")"
work="$(cd "$work" && pwd -P)"
run="otterflo-frozen-$$"
role="frozen_$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
password="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
groups="" temporary=""
mkdir "$work/logs" "$work/reports" "$work/tmp"

remove_servers() {
  local left
  left="$(docker ps -aq --filter "label=$run" 2>/dev/null)" || return 0
  # shellcheck disable=SC2086
  if [ -n "$left" ]; then docker rm -f -v $left >/dev/null 2>&1 || true; fi
}
cleanup() {
  local status=$? group
  trap '' INT TERM HUP
  # Each part is a process group: the tests, their workers and whatever those started.
  for group in $groups; do kill -KILL -- "-$group" 2>/dev/null || true; done
  for group in $groups; do wait "$group" 2>/dev/null || true; done
  remove_servers
  # An interrupted `docker run` can leave a server that shows up a moment later.
  if [ "$status" -ge 128 ]; then sleep 1 && remove_servers; fi
  if [ -n "$temporary" ]; then git -C "$root" worktree remove --force "$frozen" 2>/dev/null || true; fi
  rm -rf "$work/reports" "$work/tmp" "$work/frozen"
  if [ "$status" -eq 0 ] || [ "$status" -ge 128 ] || [ -z "$(ls -A "$work/logs")" ]; then
    rm -rf "$work"
  else
    echo "Logs: $work/logs" >&2
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

# quietly <log> <command>: its output goes to the log. When it fails, what a failed migration says comes here, or the end.
quietly() {
  local log="$work/logs/$1.log"
  shift
  if ! "$@" >"$log" 2>&1; then
    grep -E '^(query failed:|Migration .* failed,)' "$log" >&2 || tail -n 40 "$log" >&2
    return 1
  fi
}

if [ -n "$frozen" ]; then
  frozen="$(cd "$frozen" && pwd -P)"
  [ "$(git -C "$frozen" rev-parse HEAD)" = "$(git -C "$frozen" rev-parse -q --verify "refs/tags/$tag^{commit}")" ] || die "$frozen isn't at $tag."
  [ -z "$(git -C "$frozen" status --porcelain)" ] || die "$frozen has changes or files of its own: it must be $tag as it was released."
else
  git -C "$root" rev-parse -q --verify "refs/tags/$tag^{commit}" >/dev/null || die "There is no tag $tag here: git fetch origin tag $tag"
  frozen="$work/frozen" temporary=yes
  echo "Checking out $tag"
  quietly checkout git -C "$root" worktree add --detach "$frozen" "$tag" || die "Couldn't check out $tag."
fi
if [ ! -d "$frozen/apps/api/node_modules" ]; then
  echo "Installing $tag's packages"
  (cd "$frozen" && quietly install pnpm install --frozen-lockfile) || die "Couldn't install $tag's packages."
fi
# What the API imports, as in ci.yml.
if [ ! -d "$frozen/packages/design/dist" ] || [ ! -d "$frozen/packages/cad/dist" ] || [ ! -d "$frozen/packages/pcb/dist" ]; then
  echo "Building what $tag's API imports"
  (cd "$frozen" && quietly build pnpm turbo run build --filter=@otterflo/design --filter=@otterflo/cad --filter=@otterflo/pcb) || die "Couldn't build $tag's packages."
fi

# The frozen version's own config, and one thing more: dates its suites took for far off. They come,
# and then a test fails on any database (--baseline shows it). Each reads as one that stays far off.
cat >"$work/vitest.config.mjs" <<'JS'
const api = process.cwd();
const { default: frozen } = await import(`${api}/vitest.config.e2e.ts`);

// { suite: 'test/<name>.e2e-spec.ts', from: '2026-12-28T12:00:00', to: '2096-12-28T12:00:00' }, with why. None has come since the release.
const CAME = [];

export default {
  ...frozen,
  plugins: [
    ...(frozen.plugins ?? []),
    {
      name: 'dates-that-came',
      enforce: 'pre',
      transform(code, id) {
        const here = CAME.filter(({ suite }) => id === `${api}/${suite}`);
        for (const { suite, from, to } of here) {
          if (!code.includes(from)) throw new Error(`${suite} doesn't say ${from}: take it out of CAME in scripts/frozen-database.sh.`);
          code = code.replaceAll(from, to);
        }
        return here.length ? { code, map: null } : null;
      },
    },
  ],
};
JS

if [ "${#suites[@]}" -gt 0 ]; then
  for suite in "${suites[@]}"; do [ -f "$frozen/apps/api/$suite" ] || die "$tag has no suite apps/api/$suite."; done
  files="${#suites[@]}"
else
  files="$(find "$frozen/apps/api/test" -name '*.e2e-spec.ts' | wc -l | tr -d ' ')"
fi
[ "$of" -le "$files" ] || die "There are $files suites: too few for $of parts."

if [ -n "$baseline" ]; then
  echo "$tag on its own database, without this checkout's migrations"
else
  migrations=apps/api/src/database/migrations
  newer="$(comm -13 <(ls "$frozen/$migrations" | sort) <(ls "$root/$migrations" | sort))"
  echo "$tag on this checkout's database. Migrations newer than its own:"
  echo "${newer:-none}" | sed 's/^/  /'
fi

# start <name> <port on this machine> <port inside> <options and image> -- <command>
start() {
  local name="$run-$1" port="$2" inside="$3" options=()
  shift 3
  while [ "$1" != -- ]; do options+=("$1") && shift; done
  shift
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then die "Port $port is taken: FROZEN_PORTS_FROM=<port> starts somewhere else."; fi
  # Killed outright (SIGKILL, a crash), this script removes nothing: the servers then end by themselves.
  docker run -d -q --rm --name "$name" --label "$run" -p "127.0.0.1:$port:$inside" "${options[@]}" \
    timeout -s KILL 7200 docker-entrypoint.sh "$@" >/dev/null || die "Couldn't start $name."
}
port="$ports_from"
for number in "${numbers[@]}"; do
  # Nothing here outlives the run, so nothing waits for the disk.
  start "postgres-$number" "$port" 5432 -e "POSTGRES_USER=$role" -e "POSTGRES_PASSWORD=$password" "$POSTGRES_IMAGE" -- \
    postgres -c fsync=off -c synchronous_commit=off -c full_page_writes=off
  start "redis-$number" "$((port + 1))" 6379 "$REDIS_IMAGE" -- redis-server --save ''
  port=$((port + 2))
done

# run_part <number> <its first port>
run_part() {
  local number="$1" port="$2" tries=0 server
  server="postgres://$role:$password@127.0.0.1:$port"
  # Over TCP: the image's setup runs a server of its own first, on the socket alone.
  until docker exec "$run-postgres-$number" pg_isready -q -h 127.0.0.1 >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -lt 240 ] || die "Part $number's Postgres didn't start."
    sleep 0.25
  done
  if [ -z "$baseline" ]; then
    # NODE_ENV=test keeps the settings files out (apps/api/src/config/lib/env-files.ts).
    cd "$root/apps/api"
    quietly "migrate-$number" env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL="$server/template1" pnpm db:migrate || die "This checkout's migrations failed on an empty database."
  fi
  cd "$frozen/apps/api"
  # Only the suites' own settings (docs/development.md, "Tests"), ci.yml's fakes, and a Docker that isn't there.
  env -i PATH="$PATH" HOME="$HOME" TMPDIR="$work/tmp" TZ=UTC CI=1 NO_COLOR=1 DOCKER_HOST=tcp://127.0.0.1:9 \
    OTTERFLO_CLOUD=fake IMAP_PLUGIN=fake \
    E2E_ADMIN_DATABASE_URL="$server/postgres" E2E_REDIS_URL="redis://127.0.0.1:$((port + 1))/15" \
    node_modules/.bin/vitest run --config "$work/vitest.config.mjs" --shard="$number/$of" -t "^(?!$(sed 's/[()]/\\&/g' <<<"$UNFIT")\$)" \
    --reporter=default --reporter=json --outputFile.json="$work/reports/$number.json" ${suites[@]+"${suites[@]}"} 2>&1 |
    tee "$work/logs/part-$number.log" |
    if [ "${#numbers[@]}" -eq 1 ]; then cat; else awk -v part="$number" '/^ (✓|❯|×|↓) test\/[^ ]+ \(/ { print "[" part "]" $0; fflush() }'; fi
}

echo "$files suites in $of parts, $([ "${#numbers[@]}" -eq 1 ] && echo "part ${numbers[0]} here" || echo "all at the same time")"
SECONDS=0
port="$ports_from"
for number in "${numbers[@]}"; do
  # A process group each, for cleanup.
  set -m
  run_part "$number" "$port" </dev/null &
  set +m
  groups="$groups $!"
  port=$((port + 2))
done
failed=""
for group in $groups; do wait "$group" || failed=yes; done

node - "$work/reports" "$files" "$of" "$frozen/apps/api/" "$UNFIT" "$NEED_DEV_STACK" "$baseline" "${numbers[@]}" <<'JS' || failed=yes
const { existsSync, readFileSync } = require('node:fs');
const [dir, files, of, base, unfit, needDevStack, baseline, ...numbers] = process.argv.slice(2);
const problems = [];
const ran = [];
// Vitest gives the first parts one suite more when they don't divide evenly.
const share = (number) => Math.floor(files / of) + (number <= files % of ? 1 : 0);
for (const number of numbers) {
  const report = `${dir}/${number}.json`;
  if (!existsSync(report)) {
    problems.push(`Part ${number} ended without a report.`);
    continue;
  }
  const { testResults } = JSON.parse(readFileSync(report, 'utf8'));
  if (testResults.length !== share(Number(number))) problems.push(`Part ${number} ran ${testResults.length} suites, not ${share(Number(number))}.`);
  ran.push(...testResults);
}
if (new Set(ran.map((file) => file.name)).size !== ran.length) problems.push('A suite ran in two parts.');

const tests = ran.flatMap((file) => file.assertionResults.map((test) => ({ ...test, file: file.name.replace(base, ''), name: [...test.ancestorTitles, test.title].join(' > ') })));
const first = (text) => text.split('\n').slice(0, 12).map((line) => `    ${line}`).join('\n');
for (const test of tests.filter((test) => test.status === 'failed')) console.log(`\nFAILED ${test.file} > ${test.name}\n${first(test.failureMessages.join('\n'))}`);
for (const file of ran.filter((file) => file.status === 'failed' && !file.assertionResults.some((test) => test.status === 'failed'))) console.log(`\nFAILED ${file.name.replace(base, '')}\n${first(file.message)}`);

const here = tests.filter((test) => test.status !== 'passed' && test.status !== 'failed' && test.name === unfit);
const themselves = tests.filter((test) => test.status === 'skipped' && JSON.parse(needDevStack).some((block) => test.name.startsWith(block)));
const others = tests.filter((test) => test.status !== 'passed' && test.status !== 'failed' && !here.includes(test) && !themselves.includes(test));
const unfitHere = ran.some((file) => file.name.endsWith('/test/readiness.e2e-spec.ts')) ? 1 : 0;
if (here.length !== unfitHere) problems.push(`The test to skip was skipped ${here.length} times, not ${unfitHere}.`);
// A suite whose setup failed skips its tests: the failure above says so already.
const broken = new Set(ran.filter((file) => file.status === 'failed').map((file) => file.name.replace(base, '')));
for (const test of others.filter((test) => !broken.has(test.file))) problems.push(`Skipped, and shouldn't be: ${test.file} > ${test.name}`);

const count = (list, status) => list.filter((item) => item.status === status).length;
console.log(`\nSuites: ${ran.length} ran of ${files}: ${count(ran, 'passed')} passed, ${count(ran, 'failed')} failed`);
console.log(`Tests:  ${tests.length}: ${count(tests, 'passed')} passed, ${count(tests, 'failed')} failed, ${here.length + themselves.length + others.length} skipped`);
console.log(`        skipped here: ${here.length}. Skipped by themselves without the dev stack: ${themselves.length}. Others: ${others.length}`);
for (const problem of problems) console.log(problem);
if (count(ran, 'failed') && !baseline) console.log("Run what failed again with --baseline, on the frozen version's own database: what fails there too isn't these migrations' doing.");
process.exit(problems.length || count(ran, 'failed') ? 1 : 0);
JS
echo "Time:   $((SECONDS / 60)) min $((SECONDS % 60)) s"
[ -z "$failed" ] || die "Failed."
echo "Passed."
