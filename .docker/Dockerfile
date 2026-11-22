# syntax=docker/dockerfile:1
#
# Otterflo images. The build context is the repository root.
# Targets:
#   dev        Node + pnpm toolchain. Sources are bind-mounted and pm2 runs the api and web
#              apps (.docker/docker-compose.dev.yml).
#   rust-dev   Rust toolchain with cargo-watch, for the storage service.
# Production targets are added with the first deploy.

ARG NODE_VERSION=24
ARG RUST_VERSION=1.93.1

# ---------------------------------------------------------------------------
# Node toolchain
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-trixie-slim AS dev
# procps provides `ps`, which `nest start --watch` needs to stop the old process on reload.
RUN apt-get update \
 && apt-get install -y --no-install-recommends procps ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_STORE_DIR=/pnpm/store \
    TURBO_TELEMETRY_DISABLED=1
# Pin pnpm to package.json#packageManager.
COPY package.json /tmp/package.json
RUN corepack enable \
 && corepack prepare "$(node -p "require('/tmp/package.json').packageManager")" --activate \
 && rm /tmp/package.json \
 && pnpm --version
WORKDIR /repo

# ---------------------------------------------------------------------------
# Rust toolchain
# ---------------------------------------------------------------------------
FROM rust:${RUST_VERSION}-trixie AS rust-dev
RUN cargo install cargo-watch --locked
WORKDIR /repo
