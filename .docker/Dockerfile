# syntax=docker/dockerfile:1
#
# Otterflo images. The build context is the repository root (.dockerignore keeps it small).
# Targets:
#   dev        Node + pnpm toolchain. Sources are bind-mounted and pm2 runs the api and web
#              apps (.docker/docker-compose.dev.yml).
#   rust-dev   Rust toolchain with cargo-watch, for the storage service.
# Production (docs/self-hosting/images.md has how to build and run each). Each runs as a numeric,
# unprivileged user, on a read-only root, with its program on PATH and no entrypoint, so
# `docker run <image> <program> <command>` runs any of its commands:
#   api        The product API (NestJS): `node`.
#   migrate    The API's schema migrations (TypeORM), run before a new API starts: `node`.
#   storage    The storage service (Rust): `otterflo-storage`, and curl for health checks.
#   runner     The runner (Rust): `otterflo-runner` and `otterflo-fuse`, git for its git proxy,
#              and curl.
#   web        The web app's static build behind nginx on 8080; the URLs it calls are build
#              arguments (VITE_API_URL, VITE_STORAGE_URL).
# Every production target builds for linux/amd64 and linux/arm64: Node and Rust compile on the
# builder's own platform (Rust cross-compiles), and only the last stages run on the target's.

ARG NODE_VERSION=26.13.1
ARG RUST_VERSION=1.100.0

# Production base images, pinned by digest to builds at least 7 days old (the repository's
# package-age rule). The tag says what each is; the digest is what's used. Raising one: pick a
# digest at least 7 days old (docs/self-hosting/images.md, "Base images").
ARG NODE_IMAGE=node:26.13.1-trixie-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc
ARG RUST_IMAGE=rust:1.100.0-trixie@sha256:223cc32ddca8f3ee90c436dbc94b6b5f052ea7f9653c5201e9612f08ad7d21b8
ARG DEBIAN_IMAGE=debian:trixie-slim@sha256:a72b4433de1cf7d6bae0c4cee74d0547f58601a643b3375f070c51600d63b6b2
ARG DISTROLESS_CC_IMAGE=gcr.io/distroless/cc-debian13:nonroot@sha256:cb87acc574abe719b6e5c547384defa2f7b1f24af9605d3f618cf852495d8be2
ARG NGINX_IMAGE=nginx:1.30.7-alpine@sha256:caf4e1e032a20f9c3c5e28fc7f25ffd768ad8677b4975c54193075997b3a97e3
# Debian packages from snapshot.debian.org as they were on this day (at least 7 days ago), so a
# build installs the same packages every time.
ARG DEBIAN_SNAPSHOT=20261120T000000Z

# ---------------------------------------------------------------------------
# Node toolchain
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-trixie-slim AS dev
# procps provides `ps`, which `nest start --watch` needs to stop the old process on reload.
RUN apt-get update \
 && apt-get install -y --no-install-recommends procps ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV PNPM_STORE_DIR=/pnpm/store \
    TURBO_TELEMETRY_DISABLED=1
# pnpm at the version package.json's packageManager names. Node 26 no longer ships Corepack, so it
# comes from npm.
# Its install script puts pnpm's native binary in place: allowed by name, as npm asks.
COPY package.json /tmp/package.json
RUN npm install --global --allow-scripts=pnpm --no-fund --no-audit --no-update-notifier \
      "pnpm@$(node -p "require('/tmp/package.json').packageManager.split('@')[1].split('+')[0]")" \
 && npm cache clean --force \
 && rm /tmp/package.json \
 && pnpm --version
WORKDIR /repo

# ---------------------------------------------------------------------------
# Rust toolchain
# ---------------------------------------------------------------------------
FROM rust:${RUST_VERSION}-trixie AS rust-dev
# The components rust-toolchain.toml asks for. Without them in the image, every fresh container
# downloads them when cargo first runs.
RUN rustup component add rustfmt clippy
RUN cargo install cargo-watch --locked
WORKDIR /repo

# ===========================================================================
# Production
# ===========================================================================

# ---------------------------------------------------------------------------
# Node builds: pnpm from the lockfile, on the builder's platform
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS node-build
ENV PNPM_STORE_DIR=/pnpm/store \
    TURBO_TELEMETRY_DISABLED=1 \
    CI=1
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# pnpm at the version package.json names (packageManager), from npm, its install script allowed
# by name, as npm asks.
RUN npm install --global --allow-scripts=pnpm --no-fund --no-audit --no-update-notifier \
      "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1].split('+')[0]")" \
 && npm cache clean --force
COPY packages/typescript-config packages/typescript-config
COPY packages/agent-registry packages/agent-registry
COPY packages/net-policy packages/net-policy
COPY packages/model-prices packages/model-prices
COPY packages/lookups packages/lookups
COPY packages/policy packages/policy
COPY packages/diff packages/diff
COPY packages/design/package.json packages/design/
COPY packages/cad/package.json packages/cad/
COPY packages/pcb/package.json packages/pcb/
COPY packages/ui/package.json packages/ui/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

# The API: its build and @otterflo/design's, @otterflo/cad's and @otterflo/pcb's (the API writes
# their starter files only, from dist/starter.js), then its production packages alone. Nothing native
# is among them, so the files built here run on either platform (checked).
FROM node-build AS api-build
RUN --mount=type=cache,id=otterflo-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @otterflo/api...
COPY packages/design packages/design
COPY packages/cad packages/cad
COPY packages/pcb packages/pcb
COPY apps/api apps/api
COPY apps/runner/scripts/install-runner.sh /out-extra/runner/install-runner.sh
RUN --mount=type=cache,id=otterflo-pnpm-store,target=/pnpm/store \
    pnpm --filter @otterflo/api... run build \
 && pnpm --filter @otterflo/api deploy --legacy --prod /out \
 && rm -rf /out/src /out/test /out/tsconfig*.json /out/vitest.config*.ts /out/nest-cli.json \
 && find /out -name '*.tsbuildinfo' -delete \
 && if find /out -name '*.node' | grep -q .; then \
      echo "The API's production packages hold native code: build them on the target platform" >&2; \
      find /out -name '*.node' >&2; exit 1; \
    fi \
 && mkdir -p /out/runner \
 && cp /out-extra/runner/install-runner.sh /out/runner/install-runner.sh

# The web app: a static build for the API and storage it is given.
FROM node-build AS web-build
ARG VITE_API_URL
ARG VITE_STORAGE_URL
ARG VITE_DOWNLOADS_URL=""
RUN --mount=type=cache,id=otterflo-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @otterflo/web...
COPY packages/design packages/design
COPY packages/cad packages/cad
COPY packages/pcb packages/pcb
COPY packages/ui packages/ui
COPY apps/web apps/web
RUN test -n "$VITE_API_URL" && test -n "$VITE_STORAGE_URL" \
      || { echo "Build the web image with --build-arg VITE_API_URL=https://api… and VITE_STORAGE_URL=https://files…" >&2; exit 1; } \
 && cd apps/web \
 && VITE_API_URL="$VITE_API_URL" VITE_STORAGE_URL="$VITE_STORAGE_URL" VITE_DOWNLOADS_URL="$VITE_DOWNLOADS_URL" \
      pnpm run build

# ---------------------------------------------------------------------------
# Node on distroless: the official build's `node` binary on glibc, no shell, no npm
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS node-binary
# The one library Node links that distroless `cc` lacks (libatomic, on arm64), at its own path.
RUN set -eu; mkdir -p /out; \
    for lib in $(ldd /usr/local/bin/node | awk '/=>/ { print $3 }'); do \
      case "$lib" in */libatomic.so.*) \
        dir="/out$(dirname "$(realpath "$lib")")"; mkdir -p "$dir"; cp -L "$lib" "$dir/" ;; esac; \
    done; \
    ls -R /out

FROM ${DISTROLESS_CC_IMAGE} AS node-runtime
COPY --from=node-binary /out/ /
COPY --from=node-binary /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production
# Distroless's `nonroot`.
USER 65532:65532

# ---------------------------------------------------------------------------
# api: the product API
# ---------------------------------------------------------------------------
FROM node-runtime AS api
COPY --from=api-build /out /opt/otterflo/api
WORKDIR /opt/otterflo/api
# The runner's install script the API serves at /install/runner, from this release.
ENV API_PORT=4302 \
    RUNNER_INSTALL_SCRIPT=/opt/otterflo/api/runner/install-runner.sh
LABEL org.opencontainers.image.title="Otterflo API" \
      org.opencontainers.image.source="https://github.com/otterflo/otterflo" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
EXPOSE 4302
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.API_PORT || 4302) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/main.js"]

# ---------------------------------------------------------------------------
# migrate: the API's migrations, with the API's own build. Runs to the end, then exits.
# ---------------------------------------------------------------------------
FROM api AS migrate
LABEL org.opencontainers.image.title="Otterflo API migrations"
HEALTHCHECK NONE
CMD ["node", "--enable-source-maps", "node_modules/typeorm/cli.js", "migration:run", "-d", "dist/database/data-source.js"]

# ---------------------------------------------------------------------------
# The Rust workspace's manifests, each crate's sources stood in for by empty programs: what
# rust-build compiles the dependencies from. Its output changes only with a manifest (or a source
# file added or removed), so the layer of compiled dependencies below is reused across releases.
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM ${RUST_IMAGE} AS rust-manifests
WORKDIR /src
COPY crates crates
COPY apps/storage apps/storage
COPY apps/runner apps/runner
RUN set -eu; \
    find crates apps -name Cargo.toml -exec sh -c 'mkdir -p "/manifests/${1%/*}" && cp "$1" "/manifests/$1"' _ {} \; ; \
    find crates apps -name '*.rs' -exec sh -c 'mkdir -p "/manifests/${1%/*}" && printf "#![allow(warnings)]\nfn main() { }\n" >"/manifests/$1"' _ {} \;

# ---------------------------------------------------------------------------
# Rust builds: cross-compiled from the builder's platform to the target's
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM ${RUST_IMAGE} AS rust-build
ARG TARGETARCH
ARG BUILDARCH
ARG DEBIAN_SNAPSHOT
# A cross linker for a target other than the builder's, from the pinned snapshot.
RUN set -eu; \
    case "$TARGETARCH" in amd64) triple=x86_64-unknown-linux-gnu; gnu=x86-64-linux-gnu; deb=amd64 ;; \
                          arm64) triple=aarch64-unknown-linux-gnu; gnu=aarch64-linux-gnu; deb=arm64 ;; \
                          *) echo "no build for $TARGETARCH" >&2; exit 1 ;; esac; \
    echo "$triple" > /triple; \
    if [ "$TARGETARCH" != "$BUILDARCH" ]; then \
      rm -f /etc/apt/sources.list.d/debian.sources; \
      printf 'Types: deb\nURIs: http://snapshot.debian.org/archive/debian/%s\nSuites: trixie trixie-updates\nComponents: main\nSigned-By: /usr/share/keyrings/debian-archive-keyring.gpg\nCheck-Valid-Until: no\n\nTypes: deb\nURIs: http://snapshot.debian.org/archive/debian-security/%s\nSuites: trixie-security\nComponents: main\nSigned-By: /usr/share/keyrings/debian-archive-keyring.gpg\nCheck-Valid-Until: no\n' "$DEBIAN_SNAPSHOT" "$DEBIAN_SNAPSHOT" > /etc/apt/sources.list.d/snapshot.sources; \
      apt-get update -qq; \
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "gcc-$gnu" "libc6-dev-$deb-cross" "binutils-$gnu" >/dev/null; \
      rm -rf /var/lib/apt/lists/*; \
    fi; \
    rustup target add "$triple"
ENV CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER=x86_64-linux-gnu-gcc \
    CC_x86_64_unknown_linux_gnu=x86_64-linux-gnu-gcc \
    AR_x86_64_unknown_linux_gnu=x86_64-linux-gnu-ar \
    CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER=aarch64-linux-gnu-gcc \
    CC_aarch64_unknown_linux_gnu=aarch64-linux-gnu-gcc \
    AR_aarch64_unknown_linux_gnu=aarch64-linux-gnu-ar \
    CARGO_PROFILE_RELEASE_STRIP=symbols \
    CARGO_TERM_COLOR=never
WORKDIR /repo
# The dependencies, in a layer of their own that the image cache keeps (a cache mount isn't kept
# between CI runs): built from the manifests alone, so a release compiles only the workspace's own
# crates. Same command, target and profile as the build below, so cargo takes them as they are.
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
COPY --from=rust-manifests /manifests/ ./
RUN set -eu; triple=$(cat /triple); \
    if [ "$TARGETARCH" = "$BUILDARCH" ]; then \
      unset CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER \
            CC_x86_64_unknown_linux_gnu CC_aarch64_unknown_linux_gnu AR_x86_64_unknown_linux_gnu AR_aarch64_unknown_linux_gnu; \
    fi; \
    cargo build --release --target "$triple" -p otterflo-storage -p otterflo-runner -p otterflo-fuse
COPY crates crates
COPY apps/storage apps/storage
COPY apps/runner apps/runner
# The model proxy crate reads Otterflo's model prices as it builds (its build.rs checks them).
COPY packages/model-prices/prices.json packages/model-prices/
# The runner reads the agents' versions as it builds (build.rs) and embeds Claude Code's pinned
# install (agent_install.rs).
COPY sandbox/versions.ts sandbox/
COPY sandbox/claude-code/package.json sandbox/claude-code/package-lock.json sandbox/claude-code/
# The addresses it refuses (endpoints.rs), from the file the API and the web app import too, and
# the API's tool rules it falls back on (rules.rs, acp.rs), which the API's tests write.
COPY packages/net-policy/blocked.json packages/net-policy/
COPY packages/agent-registry/tools.json packages/agent-registry/
# Which files a turn's changes show collapsed (contracts/git-changes.md), from the file @otterflo/diff reads too.
COPY packages/diff/generated-files.json packages/diff/
# The release's version (1.2.3), stamped into this build's workspace only. Empty: the
# repository's own. Declared here, after the dependencies: a build argument changes every RUN after
# it, and the version changes with every release.
ARG OTTERFLO_VERSION=""
# Built natively, a target's linker is the system's own `cc`. Every source file is touched first:
# the stand-ins above were built after these files were last changed, and cargo decides what to
# rebuild by those times. The target folder goes at the end, so the layer holds only the binaries.
RUN set -eu; triple=$(cat /triple); \
    if [ "$TARGETARCH" = "$BUILDARCH" ]; then \
      unset CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER \
            CC_x86_64_unknown_linux_gnu CC_aarch64_unknown_linux_gnu AR_x86_64_unknown_linux_gnu AR_aarch64_unknown_linux_gnu; \
    fi; \
    if [ -n "$OTTERFLO_VERSION" ]; then \
      sed -i "/^\[workspace.package\]/,/^\[/ s/^version = \".*\"/version = \"${OTTERFLO_VERSION#v}\"/" Cargo.toml; \
    fi; \
    find crates apps -type f -exec touch {} +; \
    key=$(tr -d ' \r\t' < apps/runner/release-key.pub 2>/dev/null | grep -v '^$' | paste -sd, - || true); \
    if [ -n "$key" ]; then export OTTERFLO_RELEASE_KEY="$key"; fi; \
    cargo build --release --target "$triple" -p otterflo-storage -p otterflo-runner -p otterflo-fuse; \
    mkdir -p /out; \
    cp "target/$triple/release/otterflo-storage" "target/$triple/release/otterflo-runner" "target/$triple/release/otterflo-fuse" /out/; \
    rm -rf target

# ---------------------------------------------------------------------------
# Debian with curl (health checks) and CA certificates, from the pinned snapshot
# ---------------------------------------------------------------------------
FROM ${DEBIAN_IMAGE} AS debian-runtime
ARG DEBIAN_SNAPSHOT
ARG PACKAGES="curl ca-certificates"
RUN set -eu; \
    rm -f /etc/apt/sources.list.d/debian.sources; \
    printf 'Types: deb\nURIs: http://snapshot.debian.org/archive/debian/%s\nSuites: trixie trixie-updates\nComponents: main\nSigned-By: /usr/share/keyrings/debian-archive-keyring.gpg\nCheck-Valid-Until: no\n\nTypes: deb\nURIs: http://snapshot.debian.org/archive/debian-security/%s\nSuites: trixie-security\nComponents: main\nSigned-By: /usr/share/keyrings/debian-archive-keyring.gpg\nCheck-Valid-Until: no\n' "$DEBIAN_SNAPSHOT" "$DEBIAN_SNAPSHOT" > /etc/apt/sources.list.d/snapshot.sources; \
    apt-get update -qq; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends $PACKAGES >/dev/null; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt /var/log/dpkg.log

# ---------------------------------------------------------------------------
# storage: the storage service
# ---------------------------------------------------------------------------
FROM debian-runtime AS storage
RUN groupadd --system --gid 65532 nonroot \
 && useradd --system --uid 65532 --gid nonroot --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin nonroot
COPY --from=rust-build /out/otterflo-storage /usr/local/bin/otterflo-storage
ENV STORAGE_PORT=4303
LABEL org.opencontainers.image.title="Otterflo storage service" \
      org.opencontainers.image.source="https://github.com/otterflo/otterflo" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
# Numeric, so a key file can be given to this user alone.
USER 65532:65532
EXPOSE 4303
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=6 \
  CMD ["curl", "-fsS", "-o", "/dev/null", "http://127.0.0.1:4303/health"]
CMD ["otterflo-storage"]

# ---------------------------------------------------------------------------
# runner: the runner, with git (its git proxy runs git http-backend and receive-pack)
# ---------------------------------------------------------------------------
FROM debian-runtime AS runner
RUN set -eu; \
    apt-get update -qq; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends git >/dev/null; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt /var/log/dpkg.log; \
    groupadd --system --gid 10001 otterflo; \
    useradd --system --uid 10001 --gid otterflo --home-dir /var/lib/otterflo-runner --no-create-home --shell /usr/sbin/nologin otterflo; \
    install -d -o otterflo -g otterflo -m 0700 /var/lib/otterflo-runner
COPY --from=rust-build /out/otterflo-runner /out/otterflo-fuse /usr/local/bin/
# Its mirrors, dependency caches and records go to /var/lib/otterflo-runner: a volume, with the
# root file system read only.
ENV HOME=/var/lib/otterflo-runner \
    GIT_MIRROR_DIR=/var/lib/otterflo-runner/git-mirrors \
    RUNNER_DATA_DIR=/var/lib/otterflo-runner \
    RUNNER_DRAIN_SECONDS=1800
LABEL org.opencontainers.image.title="Otterflo runner" \
      org.opencontainers.image.source="https://github.com/otterflo/otterflo" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
USER 10001:10001
WORKDIR /var/lib/otterflo-runner
# The model, git, storage and registry proxies.
EXPOSE 4310 4311 4312 4313
# SIGTERM drains first: the runs at work finish, up to RUNNER_DRAIN_SECONDS, so give
# `docker stop` longer, or drain with `otterflo-runner drain --wait` before stopping it.
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=6 \
  CMD ["curl", "-sS", "-o", "/dev/null", "http://127.0.0.1:4310/"]
CMD ["otterflo-runner"]

# ---------------------------------------------------------------------------
# web: the web app behind nginx, unprivileged, on a read-only root
# ---------------------------------------------------------------------------
FROM ${NGINX_IMAGE} AS web
COPY .docker/web/nginx.conf /etc/nginx/nginx.conf
COPY --from=web-build /repo/apps/web/dist /usr/share/nginx/html
LABEL org.opencontainers.image.title="Otterflo web app" \
      org.opencontainers.image.source="https://github.com/otterflo/otterflo" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
# nginx's own unprivileged user (101); its pid and temp files go to /tmp (a tmpfs).
USER 101:101
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]
# nginx itself, not the image's entrypoint script, which edits files on start.
ENTRYPOINT []
CMD ["nginx", "-g", "daemon off;"]
