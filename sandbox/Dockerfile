# syntax=docker/dockerfile:1
#
# Sandbox images for coding agents' runs. The runner (apps/runner) starts one container per run.
#
# Every image has a non-root user, `agent` (uid 1000), the workdir /workspace, and tini as
# PID 1, so background processes are reaped and `docker stop` is quick. Each target adds one
# coding agent at a pinned version. The versions are set in one place, sandbox/versions.ts;
# the Makefile reads them from there and passes them in, so build with make. The built-in
# agent's image is agent.Dockerfile, beside this one, on this file's base stage.
#
# Targets (from the repository root):
#   opencode     make sandbox-image
#   claude-code  make sandbox-image-claude-code
#   codex        make sandbox-image-codex
#
# OpenCode is MIT, so its image may be published. Claude Code and the Codex CLI are
# installed from npm at build time under their own licenses: build those images on your
# own machine and never publish them. This file does not include them.

ARG NODE_IMAGE=node:26.13.1-trixie-slim

# ---------------------------------------------------------------------------------------
# Shared base: tools agents use, and the agent user
# ---------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base

# git: agents use it, and OpenCode needs it for snapshots. ripgrep: agents' search tools.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git procps ripgrep tini \
 && rm -rf /var/lib/apt/lists/*

# Python 3 with document libraries (contracts/documents.md, "Sandbox images"), so agents make
# and read .docx, .xlsx, .pptx and .pdf files with scripts: python-docx, openpyxl, python-pptx
# and pypdf, and for data work and charts pandas, numpy and matplotlib, from wheels only, pinned
# with their hashes in python-requirements.txt. They live in a virtual environment first on PATH,
# so `python3` and `pip` are its. Charts draw without a display (MPLBACKEND).
COPY python-requirements.txt /opt/otterflo-python-requirements.txt
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/otterflo-python \
 && /opt/otterflo-python/bin/pip install --no-cache-dir --disable-pip-version-check --require-hashes --only-binary=:all: --no-deps -r /opt/otterflo-python-requirements.txt \
 && /opt/otterflo-python/bin/pip check --disable-pip-version-check \
 && /opt/otterflo-python/bin/python -c "import docx, openpyxl, pptx, pypdf, numpy, pandas, matplotlib"
# The image is read-only in a sandbox: Python doesn't try to write bytecode next to the libraries.
ENV PATH=/opt/otterflo-python/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    MPLBACKEND=Agg

# Package managers (contracts/agent-runs.md, "Templates"), for repos' installs and the agents'
# own, which reach the registries through the runner's registry proxy on a sandbox without the
# internet ("Registry proxy"). sandbox/README.md has what each adds to the image.
#
# uv, beside pip, in the same environment: pinned with its hashes in python-tools.txt.
COPY python-tools.txt /opt/otterflo-python-tools.txt
RUN /opt/otterflo-python/bin/pip install --no-cache-dir --disable-pip-version-check --require-hashes --only-binary=:all: --no-deps -r /opt/otterflo-python-tools.txt \
 && /opt/otterflo-python/bin/uv --version

# pnpm and Yarn through Corepack, from npm (Node 26 no longer ships it). Its shims are in
# /usr/local/bin. On first use it fetches the version a repo's packageManager names, else the one
# it pins (COREPACK_DEFAULT_TO_LATEST=0), from registry.npmjs.org into the user's home. Corepack
# and Yarn are pointed at registry.npmjs.org: repo.yarnpkg.com, where Corepack would fetch Yarn 2+
# from, isn't a host the registry proxy reaches. (registry.yarnpkg.com is, for Yarn 1 lockfiles.)
RUN npm install --global --no-fund --no-audit --no-update-notifier corepack@0.36.0 \
 && corepack enable pnpm yarn \
 && npm cache clean --force \
 && corepack --version
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    COREPACK_ENABLE_AUTO_PIN=0 \
    COREPACK_DEFAULT_TO_LATEST=0 \
    COREPACK_NPM_REGISTRY=https://registry.npmjs.org \
    YARN_NPM_REGISTRY_SERVER=https://registry.npmjs.org \
    YARN_REGISTRY=https://registry.npmjs.org

# A C compiler and linker: Cargo links with it, and crates' build scripts compile C with it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends gcc libc6-dev \
 && rm -rf /var/lib/apt/lists/*

# Rust: Debian's rustup, whose cargo, rustc, rustfmt and clippy proxies are in /usr/bin, and the
# toolchain this repository pins (rust-toolchain.toml), with rustfmt and clippy, in /opt/rustup,
# read-only like the rest of the image, so a repo pinning it needs no download. Cargo's own home
# stays the user's (~/.cargo), where its registry cache goes.
ENV RUSTUP_HOME=/opt/rustup
RUN export RUSTUP_HOME=/opt/rustup \
 && apt-get update \
 && apt-get install -y --no-install-recommends rustup \
 && rm -rf /var/lib/apt/lists/* \
 && CARGO_HOME=/tmp/cargo-home rustup toolchain install 1.100.0 --profile minimal --component rustfmt,clippy \
 && rustup default 1.100.0 \
 && rm -rf /tmp/cargo-home /opt/rustup/downloads /opt/rustup/tmp \
 && chmod -R a+rX /opt/rustup \
 && cargo --version && cargo clippy --version && rustfmt --version

# The base image's `node` user (uid 1000) becomes `agent`.
# /etc/otterflo is owned by root: the harness writes the run's agent config there, so the
# agent can read it but not change it.
RUN groupmod --new-name agent node \
 && usermod --login agent --home /home/agent --move-home node \
 && mkdir -p /workspace /etc/otterflo/opencode \
 && chown agent:agent /workspace

LABEL org.opencontainers.image.title="Otterflo sandbox" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sleep", "infinity"]

# ---------------------------------------------------------------------------------------
# Claude Code, through the ACP adapter for the Claude Agent SDK (Apache-2.0)
# ---------------------------------------------------------------------------------------
FROM base AS claude-code
ARG CLAUDE_AGENT_ACP_VERSION
RUN test -n "$CLAUDE_AGENT_ACP_VERSION" || { echo 'Build with make sandbox-image-claude-code, which passes the version.' >&2; exit 1; }
RUN npm install --global --no-fund --no-audit --no-update-notifier "@agentclientprotocol/claude-agent-acp@${CLAUDE_AGENT_ACP_VERSION}" \
 && npm cache clean --force \
 && mkdir -p /etc/claude-code
# The harness writes the run's rules to /etc/claude-code/managed-settings.json, which outranks
# any .claude/settings.json in the workspace files. No self-updates, telemetry or error
# reports from inside a sandbox.
ENV DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
LABEL dev.otterflo.agent="claude-code" dev.otterflo.agent.version="${CLAUDE_AGENT_ACP_VERSION}"
USER agent
WORKDIR /workspace

# ---------------------------------------------------------------------------------------
# Codex, through the ACP adapter for the Codex app server (Apache-2.0)
# ---------------------------------------------------------------------------------------
FROM base AS codex
ARG CODEX_ACP_VERSION
RUN test -n "$CODEX_ACP_VERSION" || { echo 'Build with make sandbox-image-codex, which passes the version.' >&2; exit 1; }
RUN npm install --global --no-fund --no-audit --no-update-notifier "@agentclientprotocol/codex-acp@${CODEX_ACP_VERSION}" \
 && npm cache clean --force
# No browser sign-in inside a sandbox: API keys only.
ENV NO_BROWSER=1
LABEL dev.otterflo.agent="codex" dev.otterflo.agent.version="${CODEX_ACP_VERSION}"
USER agent
WORKDIR /workspace

# ---------------------------------------------------------------------------------------
# OpenCode (MIT). The last stage, so it is what a plain `docker build` makes.
# ---------------------------------------------------------------------------------------
FROM base AS opencode
ARG OPENCODE_VERSION
RUN test -n "$OPENCODE_VERSION" || { echo 'Build with make sandbox-image, which passes the version.' >&2; exit 1; }
# The npm package links the native binary for the platform into bin/ in a postinstall
# script (allowed by name, as npm asks). npm also installs the other libc variant, so the
# platform packages are removed once the binary is in place (about 240 MB).
RUN npm install --global --allow-scripts=@opencode/cli --no-fund --no-audit --no-update-notifier "@opencode/cli@${OPENCODE_VERSION}" \
 && rm -rf /usr/local/lib/node_modules/@opencode/cli/node_modules \
 && npm cache clean --force \
 && opencode --version
# OpenCode defaults for every run. The harness adds the run's own config file.
# - No self-updates and no free hosted models.
# - No project config from the workspace files: it could add plugins, providers or MCP
#   servers to someone else's run.
# - Its global config folder is a root-owned empty folder.
ENV OPENCODE_DISABLE_AUTOUPDATE=1 \
    OPENCODE_DISABLE_FREE_MODELS=1 \
    OPENCODE_DISABLE_PROJECT_CONFIG=1 \
    OPENCODE_CONFIG_DIR=/etc/otterflo/opencode
LABEL dev.otterflo.agent="opencode" dev.otterflo.agent.version="${OPENCODE_VERSION}"
USER agent
WORKDIR /workspace
