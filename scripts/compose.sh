#!/bin/sh
# docker compose for the dev stack, with the repository's root .env for its settings
# (docs/development.md, "Environment variables"). Compose would look for .env in .docker/, the
# compose file's folder, so this names the root one. The file only fills in the settings
# .docker/docker-compose.dev.yml asks for by name: no container gets the whole file.
#
#   scripts/compose.sh up -d --wait runner
#   scripts/compose.sh -f .docker/docker-compose.hosted.yml up -d --wait app
#
# Runs from anywhere. Extra -f files are relative to the current folder, as with docker compose.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
if [ -f "$root/.env" ]; then
  exec docker compose --env-file "$root/.env" -f "$root/.docker/docker-compose.dev.yml" "$@"
fi
exec docker compose -f "$root/.docker/docker-compose.dev.yml" "$@"
