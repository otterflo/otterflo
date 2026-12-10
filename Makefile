# Local development. Everything runs in Docker (.docker/docker-compose.dev.yml).
# docs/development.md lists the ports and hostnames.

# scripts/compose.sh: docker compose with the dev stack's file and the settings in the root .env.
COMPOSE := scripts/compose.sh
SVC ?= app
# HOSTED=1: the API runs as hosted Otterflo on the fake cloud (.docker/docker-compose.hosted.yml).
ifeq ($(HOSTED),1)
COMPOSE += -f .docker/docker-compose.hosted.yml
endif

# Sandbox images (sandbox/). Each agent's version is set in one place, sandbox/versions.ts, and
# read from there.
SANDBOX_DOCKERFILE := sandbox
sandbox_version = $(shell sed -n "s/^export const $(1) = '\(.*\)';/\1/p" sandbox/versions.ts)
OPENCODE_VERSION ?= $(call sandbox_version,OPENCODE_VERSION)
CLAUDE_CODE_VERSION ?= $(call sandbox_version,CLAUDE_CODE_VERSION)
CODEX_VERSION ?= $(call sandbox_version,CODEX_VERSION)
OTTERFLO_AGENT_VERSION ?= $(call sandbox_version,OTTERFLO_AGENT_VERSION)

.PHONY: up hosted self-hosted infra down logs ps restart sh deps migrate test spelling contract smoke sandbox-image sandbox-image-claude-code sandbox-image-codex sandbox-image-agent

## Build and start the whole stack, the runner (apps/runner) included.
up:
	$(COMPOSE) up --build -d --wait --remove-orphans

## Preview hosted Otterflo locally: recreates only the app container with a dev service token.
hosted:
	scripts/compose.sh -f .docker/docker-compose.hosted.yml up -d --wait app

## Back to a self-hosted server (the default): recreates only the app container.
self-hosted:
	scripts/compose.sh up -d --wait app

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

test: spelling
	$(COMPOSE) exec storage cargo test --workspace
	$(COMPOSE) exec app pnpm test

## American spelling in every tracked file (scripts/check-spelling.pl says what it leaves alone).
spelling:
	scripts/check-spelling.pl

## The contract tests against Otterflo Cloud's contract stack (`make contract-up` in otterflo-cloud first): the API's
## live clients on this stack's network, with a database of their own and Redis database 15 (docs/development.md,
## "Contract tests with Otterflo Cloud"). E2E_DATABASE_NAME=otterflo_api_test_<you> for your own.
E2E_DATABASE_NAME ?= otterflo_api_contract
contract:
	$(COMPOSE) run --rm --no-deps -T \
	  -e E2E_ADMIN_DATABASE_URL=postgres://otterflo:otterflo@postgres:5432/postgres \
	  -e E2E_DATABASE_NAME=$(E2E_DATABASE_NAME) -e E2E_REDIS_URL=redis://redis:6379/15 \
	  app sh -c "cd apps/api && npx vitest run --config ./vitest.config.contract.ts"

## End-to-end smoke test against the running stack. SMOKE_BUILTIN=1, SMOKE_OPENCODE=1 and
## SMOKE_CLAUDE_CODE=1 add real runs in sandboxes (docs/development.md, "Tests with real sandboxes").
smoke:
	scripts/smoke.sh

## The OpenCode sandbox image (MIT). The runner turns OpenCode on once it is here.
sandbox-image:
	docker build --target opencode --build-arg OPENCODE_VERSION=$(OPENCODE_VERSION) -t otterflo-sandbox:opencode-$(OPENCODE_VERSION) $(SANDBOX_DOCKERFILE)

## Claude Code and Codex images install third-party tools under their own licenses: build them
## on your own machine only, and never publish them (docs/development.md, "Sandboxes").
sandbox-image-claude-code:
	docker build --target claude-code --build-arg CLAUDE_AGENT_ACP_VERSION=$(CLAUDE_CODE_VERSION) -t otterflo-sandbox:claude-code-$(CLAUDE_CODE_VERSION) $(SANDBOX_DOCKERFILE)

sandbox-image-codex:
	docker build --target codex --build-arg CODEX_ACP_VERSION=$(CODEX_VERSION) -t otterflo-sandbox:codex-$(CODEX_VERSION) $(SANDBOX_DOCKERFILE)

## Otterflo's built-in agent over ACP, for the runner (contracts/builtin-agent.md). Ours, so it may be published.
## It builds on the coding agents' base stage, built first under a tag of its own.
sandbox-image-agent:
	docker build --target base -t otterflo-sandbox:agent-base-$(OTTERFLO_AGENT_VERSION) $(SANDBOX_DOCKERFILE)
	docker build -f $(SANDBOX_DOCKERFILE)/agent.Dockerfile --build-arg SANDBOX_BASE=otterflo-sandbox:agent-base-$(OTTERFLO_AGENT_VERSION) --build-arg OTTERFLO_AGENT_VERSION=$(OTTERFLO_AGENT_VERSION) -t otterflo-sandbox:agent-$(OTTERFLO_AGENT_VERSION) .
