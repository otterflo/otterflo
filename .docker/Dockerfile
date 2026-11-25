# syntax=docker/dockerfile:1
#
# Otterflo images. The build context is the repository root.
# Targets:
#   dev        Node + pnpm toolchain. Sources are bind-mounted and pm2 runs the api and web
#              apps (.docker/docker-compose.dev.yml).
#   rust-dev   Rust toolchain with cargo-watch, for the storage service.
# Production targets are added with the first deploy.

ARG NODE_VERSION=26.13.1
ARG RUST_VERSION=1.100.0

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
