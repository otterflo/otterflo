# Local development. Everything runs in Docker (.docker/docker-compose.dev.yml).
# docs/development.md lists the ports and hostnames.

COMPOSE := docker compose -f .docker/docker-compose.dev.yml
SVC ?= app

# Sandbox images for coding agents (packages/sandbox/docker/Dockerfile). Keep the versions in step
# with packages/sandbox/src/opencode/version.ts and src/agents/acp-agents.ts.
SANDBOX_DOCKERFILE := packages/sandbox/docker
OPENCODE_VERSION ?= 2.3.2
CLAUDE_CODE_VERSION ?= 0.109.1
CODEX_VERSION ?= 2.9.0

.PHONY: up infra down logs ps restart sh deps migrate test smoke sandbox-image sandbox-image-claude-code sandbox-image-codex

## Build and start the whole stack.
up:
	$(COMPOSE) up --build -d --wait --remove-orphans

## Start only Postgres, Redis, object storage and Mailpit (for running apps on the host).
infra:
	$(COMPOSE) up -d --wait postgres redis objects mailpit

down:
	$(COMPOSE) down --remove-orphans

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
