# syntax=docker/dockerfile:1
#
# Otterflo's built-in agent (apps/otterflo-agent) as a sandbox image: it speaks ACP on stdin and
# stdout, so the runner starts it like any coding agent (contracts/builtin-agent.md). Build it
# from the repository root, which is its context (otterflo-agent.Dockerfile.dockerignore keeps
# the context to what the build needs):
#
#   make sandbox-image-otterflo-agent
#
# The version is set in sandbox/versions.ts (OTTERFLO_AGENT_VERSION); the Makefile reads it from
# there and passes it in. The agent is ours (AGPL-3.0-only), and its
# packages are open source, so the image may be published.
#
# The runner starts it with a read-only root filesystem: the agent writes only to stdout and
# stderr. Its home and /etc/otterflo/run are empty tmpfs volumes at run time, so nothing the agent
# needs lives there.

ARG NODE_IMAGE=node:26.13.1-trixie-slim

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
COPY apps/otterflo-agent/package.json apps/otterflo-agent/
RUN pnpm install --frozen-lockfile --filter @otterflo/otterflo-agent...
COPY apps/otterflo-agent apps/otterflo-agent
RUN pnpm --filter @otterflo/otterflo-agent build \
 && pnpm --filter @otterflo/otterflo-agent deploy --legacy --prod /out \
 && rm -rf /out/src /out/test /out/tsconfig*.json /out/vitest.config*.ts

# ---------------------------------------------------------------------------------------
# The image: Node, tini as PID 1, and the agent user
# ---------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS otterflo-agent
ARG OTTERFLO_AGENT_VERSION
RUN test -n "$OTTERFLO_AGENT_VERSION" || { echo 'Build with make sandbox-image-otterflo-agent, which passes the version.' >&2; exit 1; }
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/*
# The base image's `node` user (uid 1000) becomes `agent`, as in the other sandbox images.
# /etc/otterflo/run is where the runner mounts the run file's volume.
RUN groupmod --new-name agent node \
 && usermod --login agent --home /home/agent --move-home node \
 && mkdir -p /etc/otterflo/run
COPY --from=build /out /opt/otterflo-agent
RUN printf '#!/bin/sh\nexec node /opt/otterflo-agent/dist/main.js "$@"\n' > /usr/local/bin/otterflo-agent \
 && chmod 0755 /usr/local/bin/otterflo-agent
ENV NODE_ENV=production \
    MASTRA_TELEMETRY_DISABLED=1 \
    OTTERFLO_RUN_FILE=/etc/otterflo/run/run.json \
    OTTERFLO_AGENT_VERSION=${OTTERFLO_AGENT_VERSION}
LABEL org.opencontainers.image.title="Otterflo built-in agent" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      dev.otterflo.agent="otterflo" \
      dev.otterflo.agent.version="${OTTERFLO_AGENT_VERSION}"
USER agent
WORKDIR /home/agent
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sleep", "infinity"]
