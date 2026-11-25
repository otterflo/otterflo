# syntax=docker/dockerfile:1
#
# The design renderer (apps/design-renderer): headless Chromium for design screenshots and
# exports (contracts/design.md, "Screenshots and export"). Build it from the repository root,
# which is its context (Dockerfile.dockerignore keeps the context to what the build needs):
#
#   docker build -f apps/design-renderer/Dockerfile -t otterflo-design-renderer:local .
#
# The dev stack builds it as the `design-renderer` service. It runs in Playwright's image, whose
# browser matches playwright-core's version: keep PLAYWRIGHT_VERSION and apps/design-renderer's
# playwright-core pin the same.

ARG NODE_IMAGE=node:24.22.1-trixie-slim
ARG PLAYWRIGHT_VERSION=1.65.0

# ---------------------------------------------------------------------------------------
# Build: install the renderer's packages from the lockfile, compile, and keep the production ones
# ---------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/typescript-config packages/typescript-config
COPY packages/design/package.json packages/design/
COPY apps/design-renderer/package.json apps/design-renderer/
RUN pnpm install --frozen-lockfile --filter @otterflo/design-renderer...
COPY packages/design packages/design
COPY apps/design-renderer apps/design-renderer
RUN pnpm --filter @otterflo/design-renderer... run build \
 && pnpm --filter @otterflo/design-renderer deploy --legacy --prod /out \
 && rm -rf /out/src /out/test /out/tsconfig*.json /out/vitest.config*.ts /out/Dockerfile*

# ---------------------------------------------------------------------------------------
# The image: Playwright's, with its Chromium, run as its unprivileged user
# ---------------------------------------------------------------------------------------
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble AS design-renderer
COPY --from=build /out /opt/design-renderer
ENV NODE_ENV=production \
    RENDERER_PORT=4304
LABEL org.opencontainers.image.title="Otterflo design renderer" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
USER pwuser
WORKDIR /opt/design-renderer
EXPOSE 4304
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.RENDERER_PORT || 4304) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/main.js"]
