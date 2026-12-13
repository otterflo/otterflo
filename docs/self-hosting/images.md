# Production images

`.docker/Dockerfile` builds Otterflo's production images from the repository root. Each one is small and runs as a numeric, unprivileged user on a read-only root file system (plus a `/tmp` tmpfs, and a volume where it keeps data). Each builds for `linux/amd64` and `linux/arm64`. Node and Rust compile on the builder's own platform (Rust cross-compiles), so only the last stages run on the target's. No image has an entrypoint: its program is on `PATH`, so `docker run <image> otterflo-storage check` or `docker exec <runner> otterflo-runner drain` runs any of its commands.

| Target | What | Base | User | Port | Health check | Writes to |
|---|---|---|---|---|---|---|
| `api` | The product API (NestJS): `node --enable-source-maps dist/main.js` | Distroless `cc` (Debian 13) with Node's own binary: no shell, no npm | 65532 | 4302 | `node` fetches `/health` | Nothing (`/tmp`) |
| `migrate` | The API's migrations (TypeORM), run to the end before a new API starts | As `api` | 65532 | — | — | Nothing |
| `storage` | The storage service: `otterflo-storage` | Debian 13 slim with curl | 65532 | 4303 | `curl` `/health` | A volume for `STORAGE_BACKEND=local`; else nothing |
| `runner` | The runner: `otterflo-runner`, `otterflo-fuse` beside it, and git (its git proxy runs `git http-backend` and `receive-pack`) | Debian 13 slim with curl | 10001 | 4310 to 4313 | `curl` the model proxy | `/var/lib/otterflo-runner` (a volume: mirrors, caches, records) |
| `web` | The web app's static build, behind nginx | nginx (Alpine) | 101 | 8080 | `wget` `/healthz` | `/tmp` (pid and temp files) |

The renderer has its own Dockerfile (`apps/renderer/Dockerfile`).

## Building

```sh
docker buildx build -f .docker/Dockerfile --target api --platform linux/arm64 -t otterflo-api:1.2.3 --load .
```

- **Both platforms at once** need a registry to push to: `--platform linux/amd64,linux/arm64 --push`. `--load` takes one platform at a time.
- **`runner`** and **`storage`** take `--build-arg OTTERFLO_VERSION=1.2.3`, the release's version, stamped into that build alone, as `apps/runner/scripts/release-build.sh` does. The runner gets Otterflo's release key from `apps/runner/release-key.pub` when it has one.
- **`web`** needs the addresses it calls, which its build bakes into its code and its Content-Security-Policy (`apps/web/src/csp.ts`):

  ```sh
  docker buildx build -f .docker/Dockerfile --target web \
    --build-arg VITE_API_URL=https://api.otterflo.example \
    --build-arg VITE_STORAGE_URL=https://files.otterflo.example \
    -t otterflo-web:1.2.3 --load .
  ```

  `VITE_DOWNLOADS_URL` is optional: by default the app downloads from `/_downloads/` on its own address (below).
- The build context leaves out every `.env` file, keys, build output, `.git` and the apps no image here holds (`.dockerignore`).

## Running

Every image takes the same hardening:

```sh
docker run --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges …
```

- **`migrate`** before every new `api`: `docker run --rm -e DATABASE_URL=… otterflo-migrate:1.2.3`. It applies what is missing and exits 0. Every migration works with the release before it, so the old API keeps running meanwhile.
- **`api`** takes its settings as `.env.example` at the repository's root lists them under "Product API" (and the shared ones above it). It answers `GET /health` (its health check) without touching the database.
- **`storage`** takes `docs/self-hosting/storage.md`'s settings. It migrates its own schema as it starts.
- **`runner`** takes `apps/runner/README.md`'s settings. With Docker sandboxes it needs the Docker socket (`-v /var/run/docker.sock:/var/run/docker.sock`, and `--group-add` the socket's group); with E2B (`SANDBOX_PROVIDER=e2b`) it needs nothing of the host. Keep `/var/lib/otterflo-runner` on a volume. `GIT_MIRROR_DIR` and `RUNNER_DATA_DIR` point there.
  - **Stopping drains:** on SIGTERM the runner claims no new run and lets the runs at work finish, up to `RUNNER_DRAIN_SECONDS` (1800 in the image), then stops. Give it longer (`docker stop -t 1860`, or compose's `stop_grace_period: 31m`), or drain it first and stop it once it says it is drained: `docker exec <runner> otterflo-runner drain --wait 1800`. `otterflo-runner drain --cancel` takes a drain back.
  - **Its next process** must keep the same `RUNNER_CONSUMER`, so it takes the runs queued meanwhile.
  - **E2B templates:** `otterflo-runner e2b-templates --prune --keep 2` removes each agent's older template tags, keeping the one this runner starts from. Building templates (`--build`) reads the repository, so it runs from a checkout, not from this image.
- **`web`** serves the app on 8080: hashed files under `/assets/` cached for a year, everything else checked each time, and any path the app routes itself answered with `index.html`. Every page refuses to be framed except `/kind-sandbox.html`, the CAD and PCB sandbox, which the app frames itself: a host in front that adds frame headers of its own must leave that path to the app's own origin (`docs/design.md`, "The sandbox"). `GET /healthz` is its health check. It serves nothing else, so the host in front of it routes these elsewhere, as `.docker/nginx/default.conf` does in development:

  | Path | To |
  |---|---|
  | `/install/runner` | The API (the runner's install script for this server) |
  | `/_downloads/…` | The storage service's `/v1/downloads/…` (unlogged: the ticket is in the path) |
  | `/link`, `/link/…`, `/account/…` | Otterflo Cloud's account pages, on hosted Otterflo |

## Base images

Each base is pinned by digest (`ARG …_IMAGE` at the top of the Dockerfile) to a build at least 7 days old, the repository's rule for every package. Debian packages come from `snapshot.debian.org` as they were on `DEBIAN_SNAPSHOT`, so a build installs the same ones every time. To raise one:

- **Docker's official images** (`node`, `rust`, `debian`, `nginx`): `github.com/docker-library/repo-info` keeps every digest a tag had (`repos/<image>/remote/<tag>.md`, its history). Take one published at least 7 days ago, and check its date with `docker buildx imagetools inspect <image>@<digest>`.
- **Distroless** (`gcr.io/distroless/cc-debian13`): `https://gcr.io/v2/distroless/cc-debian13/tags/list` gives each digest's upload time. Its `nonroot-<commit>` tags name one build.
- **The Debian snapshot:** any day at least 7 days ago, written `YYYYMMDDT000000Z`.

A security fix newer than 7 days goes in by naming its digest or package version on purpose, with a note saying why.
