# Local development. Everything runs in Docker (.docker/docker-compose.dev.yml).
# docs/development.md lists the ports and hostnames.

COMPOSE := docker compose -f .docker/docker-compose.dev.yml
SVC ?= app

# Who runs coding agents' runs: ts, the agent worker (the default), or rust, the runner
# (apps/runner). `make up CODING_RUNNER=rust` starts the runner; `make up` stops it again.
CODING_RUNNER ?= ts
ifeq ($(filter ts rust,$(CODING_RUNNER)),)
$(error CODING_RUNNER must be ts or rust, not "$(CODING_RUNNER)")
endif
export CODING_RUNNER

# Sandbox images for coding agents (packages/sandbox/docker/Dockerfile). Each version is set in one
# place, packages/sandbox/src/opencode/version.ts or src/agents/acp-agents.ts, and read from there.
SANDBOX_DOCKERFILE := packages/sandbox/docker
sandbox_version = $(shell sed -n "s/^export const $(1) = '\(.*\)';/\1/p" packages/sandbox/src/$(2))
OPENCODE_VERSION ?= $(call sandbox_version,OPENCODE_VERSION,opencode/version.ts)
CLAUDE_CODE_VERSION ?= $(call sandbox_version,CLAUDE_CODE_VERSION,agents/acp-agents.ts)
CODEX_VERSION ?= $(call sandbox_version,CODEX_VERSION,agents/acp-agents.ts)

.PHONY: up infra down logs ps restart sh deps migrate test smoke sandbox-image sandbox-image-claude-code sandbox-image-codex

## Build and start the whole stack. CODING_RUNNER=rust adds the runner.
## Without it, the runner stops (ending its runs) and its container goes, so nothing restarts it
## next to a worker that runs coding agents itself.
up:
ifeq ($(CODING_RUNNER),rust)
	$(COMPOSE) --profile runner up --build -d --wait --remove-orphans
else
	$(COMPOSE) --profile runner down runner
	$(COMPOSE) up --build -d --wait --remove-orphans
endif

## Start only Postgres, Redis, object storage and Mailpit (for running apps on the host).
infra:
	$(COMPOSE) up -d --wait postgres redis objects mailpit

down:
	$(COMPOSE) --profile runner down --remove-orphans

logs:
	$(COMPOSE) logs -f

ps:
	$(COMPOSE) ps

## Restart one service: make restart SVC=storage
restart:
	$(COMPOSE) restart $(SVC)

sh:
	$(COMPOSE) exec $(SVC) sh

## Reinstall dependencies and run migrations.
deps:
	$(COMPOSE) run --rm deps

migrate:
	$(COMPOSE) exec app pnpm --filter @otterflo/api db:migrate

test:
	$(COMPOSE) exec storage cargo test --workspace
	$(COMPOSE) exec app pnpm test

## End-to-end smoke test against the running stack. SMOKE_OPENCODE=1 adds a real OpenCode run.
smoke:
	scripts/smoke.sh

## The OpenCode sandbox image (MIT). The agent worker turns OpenCode on once it is here.
sandbox-image:
	docker build --target opencode --build-arg OPENCODE_VERSION=$(OPENCODE_VERSION) -t otterflo-sandbox:opencode-$(OPENCODE_VERSION) $(SANDBOX_DOCKERFILE)

## Claude Code and Codex images install third-party tools under their own licenses: build them
## on your own machine only, and never publish them (docs/development.md, "Sandboxes").
sandbox-image-claude-code:
	docker build --target claude-code --build-arg CLAUDE_AGENT_ACP_VERSION=$(CLAUDE_CODE_VERSION) -t otterflo-sandbox:claude-code-$(CLAUDE_CODE_VERSION) $(SANDBOX_DOCKERFILE)

sandbox-image-codex:
	docker build --target codex --build-arg CODEX_ACP_VERSION=$(CODEX_VERSION) -t otterflo-sandbox:codex-$(CODEX_VERSION) $(SANDBOX_DOCKERFILE)
