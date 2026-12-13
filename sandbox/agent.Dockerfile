# syntax=docker/dockerfile:1
#
# Otterflo's built-in agent (apps/agent) as a sandbox image: it speaks ACP on stdin and
# stdout, so the runner starts it like any coding agent (contracts/builtin-agent.md). Build it
# from the repository root, which is its context (agent.Dockerfile.dockerignore keeps
# the context to what the build needs):
#
#   make sandbox-image-agent
#
# The version is set in sandbox/versions.ts (OTTERFLO_AGENT_VERSION); the Makefile reads it from
# there and passes it in. The agent is ours (AGPL-3.0-only), and its
# packages are open source, so the image may be published.
#
# It is built on the coding agents' shared base (sandbox/Dockerfile, the `base` stage), so the
# agent has what they have: Python with the document and data libraries, uv, Node with pnpm and
# Yarn, git, ripgrep, a C compiler and Rust. The Makefile builds that stage first, tagged
# otterflo-sandbox:agent-base-<OTTERFLO_AGENT_VERSION>, and passes it in as SANDBOX_BASE.
#
# The runner starts it as it starts a coding agent's (contracts/builtin-agent.md, "Sandbox"): a
# read-only root filesystem, the workspace at /workspace, and a writable home with the agent's
# scratch folder. Nothing the agent needs lives in its home.

ARG NODE_IMAGE=node:26.13.1-trixie-slim
ARG SANDBOX_BASE=otterflo-sandbox:agent-base-built-by-make

# ---------------------------------------------------------------------------------------
# Build: install the app's packages from the lockfile, compile, and keep the production ones
# ---------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# pnpm at the version package.json names (packageManager). Node 26 no longer ships Corepack, so it
# comes from npm.
# Its install script puts pnpm's native binary in place: allowed by name, as npm asks.
RUN npm install --global --allow-scripts=pnpm --no-fund --no-audit --no-update-notifier \
      "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1].split('+')[0]")" \
 && npm cache clean --force
COPY packages/typescript-config packages/typescript-config
# What the agent keeps out of its steps' input (@otterflo/policy): plain JavaScript, no build.
COPY packages/policy packages/policy
COPY apps/agent/package.json apps/agent/
RUN pnpm install --frozen-lockfile --filter @otterflo/agent...
COPY apps/agent apps/agent
RUN pnpm --filter @otterflo/agent build \
 && pnpm --filter @otterflo/agent deploy --legacy --prod /out \
 && rm -rf /out/src /out/test /out/tsconfig*.json /out/vitest.config*.ts
# The design kinds' command-line tools (contracts/design.md, "Kinds"): otterflo-cad and
# otterflo-pcb, each one bundled dist/cli.js with the kernel's .wasm beside it, no native parts.
# Their lines in the image stage below and DESIGN_CLIS in apps/runner/src/e2b_templates.rs go
# together (its tests hold the three together). The build stage's COPYs must stay the E2B template's too.
COPY packages/cad packages/cad
COPY packages/pcb packages/pcb
RUN pnpm install --frozen-lockfile --filter @otterflo/cad... --filter @otterflo/pcb... \
 && pnpm --filter @otterflo/cad build \
 && pnpm --filter @otterflo/pcb build \
 && test -f packages/cad/dist/cli.js && test -f packages/pcb/dist/cli.js

# ---------------------------------------------------------------------------------------
# The image: the shared sandbox base, fd for Pi's find tool, and the agent
# ---------------------------------------------------------------------------------------
FROM ${SANDBOX_BASE} AS otterflo-agent
ARG OTTERFLO_AGENT_VERSION
RUN test -n "$OTTERFLO_AGENT_VERSION" || { echo 'Build with make sandbox-image-agent, which passes the version.' >&2; exit 1; }
# Pi's find tool runs fd (Debian's fd-find, as `fdfind`); its grep tool runs the base's ripgrep.
# Neither is ever downloaded at run time (PI_OFFLINE).
RUN apt-get update \
 && apt-get install -y --no-install-recommends fd-find \
 && rm -rf /var/lib/apt/lists/* \
 && fdfind --version
COPY --from=build /out /opt/otterflo-agent
# The design kinds' CLIs on PATH (with the build stage's lines above).
COPY --from=build /repo/packages/cad/dist /opt/otterflo-cad
COPY --from=build /repo/packages/pcb/dist /opt/otterflo-pcb
RUN printf '#!/bin/sh\nexec node /opt/otterflo-cad/cli.js "$@"\n' > /usr/local/bin/otterflo-cad \
 && printf '#!/bin/sh\nexec node /opt/otterflo-pcb/cli.js "$@"\n' > /usr/local/bin/otterflo-pcb \
 && chmod 0755 /usr/local/bin/otterflo-cad /usr/local/bin/otterflo-pcb
# Pi's own folder (PI_CODING_AGENT_DIR), empty and root's, as OpenCode's config is: Pi runs an fd or
# rg it finds in its bin folder before the system's, and puts that folder first on every command's
# PATH, so it must be one no command in the sandbox can write to (by default it is ~/.pi/agent).
RUN printf '#!/bin/sh\nexec node /opt/otterflo-agent/dist/main.js "$@"\n' > /usr/local/bin/otterflo-agent \
 && chmod 0755 /usr/local/bin/otterflo-agent \
 && mkdir -m 0755 -p /etc/otterflo/pi
# No network of Pi's own: no model catalog refresh, no tool downloads, no version check.
ENV NODE_ENV=production \
    PI_OFFLINE=1 \
    PI_SKIP_VERSION_CHECK=1 \
    PI_CODING_AGENT_DIR=/etc/otterflo/pi \
    OTTERFLO_RUN_FILE=/etc/otterflo/run/run.json \
    OTTERFLO_AGENT_VERSION=${OTTERFLO_AGENT_VERSION}
LABEL org.opencontainers.image.title="Otterflo built-in agent" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      dev.otterflo.agent="otterflo" \
      dev.otterflo.agent.version="${OTTERFLO_AGENT_VERSION}"
USER agent
WORKDIR /workspace
