# Development

## Ports and hostnames

Otterflo uses the local port block 4300.

| Port | What | Through nginx |
|---|---|---|
| 4300 | nginx, the entry point | |
| 4301 | Web app (Vite dev server) | http://app.otterflo.localhost:4300 |
| 4302 | Product API (NestJS) | http://api.otterflo.localhost:4300 |
| 4303 | Storage service (Rust) | http://storage.otterflo.localhost:4300 |
| 4325, 4326 | Mailpit SMTP and inbox | http://localhost:4326 |
| 4332 | Postgres | |
| 4371 | Object storage (S3-compatible, versitygw) | |
| 4379 | Redis | |
| 4310 | The agent worker's model proxy, inside Docker only | |

Inside Docker, services talk on their standard ports (Postgres 5432, Redis 6379, object storage 7070, Mailpit 1025). Docker publishes only nginx, Postgres, Redis, object storage and Mailpit to the host.

`*.localhost` names resolve to 127.0.0.1 in browsers, so no `/etc/hosts` entries are needed.

nginx answers `404` for `/internal` on `api.otterflo.localhost`, in any letter case, as the production proxy must. Those routes are for services inside the network: the agent worker reaches the API at `http://api:4302` without nginx. `make smoke` checks both.

## Two ways to run

**Everything in Docker** (the default): `make up`, then open http://app.otterflo.localhost:4300.

**Shared services in Docker, apps on the host** (fastest while changing one app): run `make infra`, then start the app you are working on with the host values below.

| App | Command | URL |
|---|---|---|
| Storage service | `cargo run -p otterflo-storage` | http://localhost:4303 |
| Product API | `pnpm --filter @otterflo/api dev` | http://localhost:4302 |
| Web app | `pnpm --filter @otterflo/web dev` | http://localhost:4301 |
| Agent worker | `pnpm --filter @otterflo/agents dev` | none (it reads Redis streams). Its model proxy listens on 4310 when it runs coding agents |

Each app reads a `.env` file next to it. Its `.env.example` holds working host values; copy it to `.env`. The worker's type checks and tests use `packages/sandbox`'s build: run `pnpm --filter @otterflo/sandbox build` after changing it.

## Environment variables

### Product API (`apps/api`)

| Variable | Docker value | Host value |
|---|---|---|
| `DATABASE_URL` | `postgres://otterflo:otterflo@postgres:5432/otterflo` | `postgres://otterflo:otterflo@localhost:4332/otterflo` |
| `REDIS_URL` | `redis://redis:6379` | `redis://localhost:4379` |
| `API_PORT` | `4302` | `4302` |
| `API_PUBLIC_URL` | `http://api.otterflo.localhost:4300` | `http://localhost:4302` |
| `WEB_URL` | `http://app.otterflo.localhost:4300` | `http://localhost:4301` |
| `CORS_ORIGINS` | `http://app.otterflo.localhost:4300` | `http://localhost:4301` |
| `AUTH_COOKIE_DOMAIN` | `otterflo.localhost` | unset (host-only cookies) |
| `AUTH_COOKIE_PREFIX` | `otterflo` | `otterflo` |
| `TRUST_PROXY` | `uniquelocal` (behind nginx) | unset |
| `BETTER_AUTH_SECRET` | from `apps/api/.env` | from `apps/api/.env` |
| `STORAGE_INTERNAL_URL` | `http://storage:4303` | `http://localhost:4303` |
| `STORAGE_PUBLIC_URL` | `http://storage.otterflo.localhost:4300` | `http://localhost:4303` |
| `STORAGE_SERVICE_TOKEN` | `local-only-service-token` | `local-only-service-token` |
| `SMTP_URL` | `smtp://mailpit:1025` | `smtp://localhost:4325` |
| `MAIL_FROM` | `Otterflo <hello@otterflo.localhost>` | same |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional | optional |
| `AGENTS_SERVICE_TOKEN` | `local-only-agents-service-token` | `local-only-agents-service-token` |
| `API_INTERNAL_URL` | `http://api:4302` | unset (the API uses `API_PUBLIC_URL`) |
| `ALLOW_PRIVATE_MODEL_ENDPOINTS` | unset (`true`) | unset (`true`). See "Private model endpoints" below |
| `MCP_APPROVAL_TIMEOUT_SECONDS` | unset (`300`) | unset (`300`). How long the MCP server holds an agent's tool call under Ask for the person's answer; at most 540 |
| `DEV_VERIFIED_AGENTS` | unset | unset. Development only: coding agents to treat as verified, comma-separated (`codex`), so a run can start them before the registry marks them verified. Ignored when `NODE_ENV=production` |

### Storage service (`apps/storage`)

| Variable | Docker value | Host value |
|---|---|---|
| `STORAGE_PORT` | `4303` | `4303` |
| `DATABASE_URL` | `postgres://otterflo:otterflo@postgres:5432/otterflo` | `postgres://otterflo:otterflo@localhost:4332/otterflo` |
| `REDIS_URL` | `redis://redis:6379` | `redis://localhost:4379` |
| `S3_ENDPOINT` | `http://objects:7070` | `http://localhost:4371` |
| `S3_BUCKET` | `otterflo-dev` | `otterflo-dev` |
| `S3_REGION` | `us-east-1` | `us-east-1` (Cloudflare R2 treats it as `auto`; the local versitygw rejects `auto`) |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | `otterflo`, `local-only-objects-secret` | same |
| `JWKS_URL` | `http://api:4302/.well-known/jwks.json` | `http://localhost:4302/.well-known/jwks.json` |
| `TOKEN_ISSUER`, `TOKEN_AUDIENCE` | `otterflo-api`, `otterflo-storage` | same |
| `SERVICE_TOKEN` | `local-only-service-token` | same |
| `CORS_ORIGINS` | `http://app.otterflo.localhost:4300` | `http://localhost:4301` |

### Agent worker (`apps/agents`)

The agent worker runs agent runs (`contracts/agent-runs.md`). In Docker it runs in its own container, `agents`: it has the Docker socket, to start a sandbox for each coding agent run, and the API and the web app must never see the socket. tsx restarts it on change. It loads `packages/sandbox` from its source (`NODE_OPTIONS=--conditions=@otterflo/source`), so changes there need no build.

| Variable | Docker value | Host value |
|---|---|---|
| `API_INTERNAL_URL` | `http://api:4302` | `http://localhost:4302` |
| `AGENTS_SERVICE_TOKEN` | `local-only-agents-service-token` (must match the API's) | same |
| `REDIS_URL` | `redis://redis:6379` | `redis://localhost:4379` |
| `DATABASE_URL` | `postgres://otterflo:otterflo@postgres:5432/otterflo` | `postgres://otterflo:otterflo@localhost:4332/otterflo` |
| `AGENTS_DB_SCHEMA` | `agents` | `agents` |
| `AGENTS_CONCURRENCY` | `4` | `4` |
| `AGENTS_CONSUMER` | unset (`agents-<hostname>`) | unset |
| `ALLOW_PRIVATE_MODEL_ENDPOINTS` | unset (`true`) | unset (`true`). Keep it the same as the API's |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | optional, from `apps/agents/.env` | optional, from `apps/agents/.env` |
| `LOG_LEVEL` | `info` | `info` |
| `SANDBOX_PROVIDER` | `docker` | unset (`none`: no coding agents) |
| `DOCKER_HOST` | `unix:///var/run/docker.sock` (mounted) | unset (the usual socket) |
| `SANDBOX_NETWORK` | `per-run`: a network for each sandbox | unset (sandboxes use the egress network, which needs `SANDBOX_EGRESS=true`) |
| `SANDBOX_MCP_GATEWAY` | `otterflo-mcp-gateway-1`: the gateway's container, attached to each sandbox's network | unset |
| `SANDBOX_WORKER_CONTAINER` | unset (this container: its host name) | unset |
| `SANDBOX_SUBNETS` | unset (`10.213.0.0/16`): where each sandbox network's /28 comes from | unset |
| `SANDBOX_EGRESS` | `${SANDBOX_EGRESS:-false}`: the most a sandbox may reach | `true` to run coding agents on the host; unset (`false`), the worker won't start with `SANDBOX_PROVIDER=docker` |
| `SANDBOX_EGRESS_NETWORK` | unset (`otterflo-sandbox-egress`) | unset |
| `SANDBOX_MCP_URL` | `http://mcp.otterflo.internal/mcp` | see "Sandboxes" |
| `SANDBOX_EXTRA_HOSTS`, `SANDBOX_IMAGES` | unset | unset |
| `MODEL_PROXY_HOST`, `MODEL_PROXY_PORT` | `0.0.0.0`, `4310` | `127.0.0.1`, `4310` |
| `MODEL_PROXY_URL` | `http://models.otterflo.internal:4310` | see "Sandboxes" |
| `MODEL_PROXY_ANTHROPIC_URL` | unset (`https://api.anthropic.com`) | unset. Tests point it at a scripted model |

- The model keys are a development fallback, used only when a workspace has no model provider for a run's model. They cost money; leave them empty unless you want real model calls. `apps/agents/.env` is never committed.
- Without a key, a run fails at once with a message that says so. That is how the smoke test checks the pipeline.
- Tests never call a model provider. `pnpm --filter @otterflo/agents test` runs the unit tests, the model proxy's included. `pnpm --filter @otterflo/agents test:runs` runs whole runs with mock models and a fake coding harness against `make infra` (its own database `otterflo_agents_test` and Redis database 13).
- Restarting the worker ends the runs it was working on (they fail with a message). The built-in agent's runs waiting for an approval carry on: their state is in Postgres. Coding agents' runs end too, even while they wait for an approval ("Sandboxes" below).

## Sandboxes

Coding agents (OpenCode, Claude Code, Codex) run in a Docker container per run, made from a sandbox image (`packages/sandbox/docker/Dockerfile`). The worker tells the API which agents it can run: those whose image is on the machine, with `SANDBOX_PROVIDER=docker`. It checks the images every minute, so building one turns its agent on without a restart. The API starts only agents the registry marks verified (`packages/agent-registry`): Codex isn't yet, so it stays off even with its image. To try it end to end in development, set `DEV_VERIFIED_AGENTS=codex` for the API (in `apps/api/.env`); production ignores it.

Build the OpenCode image with:

```
make sandbox-image
```

`make sandbox-image-claude-code` and `make sandbox-image-codex` build the other two. Those images install Claude Code and the Codex CLI, which come under their own licenses: build them on your own machine only, and never publish them. The OpenCode image (MIT) may be published later.

### What a sandbox can reach

Each sandbox gets an internal Docker network of its own (`SANDBOX_NETWORK=per-run`), with no route out. The worker makes it with the sandbox, named like it (`otterflo-sandbox-…`), and removes it with the sandbox. It attaches two containers to it, and on it the sandbox reaches two names and nothing else:

| Name | What answers |
|---|---|
| `mcp.otterflo.internal` | The `mcp-gateway` container (nginx, `.docker/mcp-gateway`), attached as the host of `SANDBOX_MCP_URL`. It forwards `/mcp` with a run token (`Bearer ofr_…`) to the API's internal path, `http://api:4302/internal/mcp`, and answers `401` or `404` for anything else. The API refuses a sandboxed run's token on its public `/mcp` (`403`) |
| `models.otterflo.internal:4310` | The worker's model proxy: the worker attaches its own container, as the host of `MODEL_PROXY_URL`. It takes the run's proxy token and calls the model with the workspace's real key |

Sandboxes never share a network, so they can't reach each other. The API, storage, Postgres, Redis, the host and the internet are out of reach.

- **Subnets.** Each network is a /28 from `SANDBOX_SUBNETS` (default `10.213.0.0/16`, 4096 networks), not from Docker's address pools, which hold only a few dozen networks. Pick another range if that one is in use on your network.
- **The worker** reaches the agent's server in a sandbox (OpenCode's, on port 4096) at the sandbox's address on its network, so no port is published on the host.
- **Internet access follows the run's `webfetch` rule.** With `SANDBOX_EGRESS=true` (for example `SANDBOX_EGRESS=true make up`), a run whose `webfetch` rule is Allowed (or whose mode allows every tool) also joins `otterflo-sandbox-egress`, a bridge network with the internet and with traffic between its containers off. Ask and Off mean no internet: a sandbox can't ask before each connection. `SANDBOX_EGRESS` stays the ceiling: without it, no sandbox gets the internet. Egress reaches the open internet, the host's network and cloud metadata addresses too, so keep it off unless runs need it (package installs, web fetches). The model provider's web search and fetch follow the same rule: the model proxy refuses them otherwise (`contracts/agent-runs.md`, "Model proxy").
- **Disk.** Every folder the sandbox user can write is a tmpfs volume of its own, removed with the sandbox: `/workspace` (1 GiB), the home `/home/agent` (512 MiB), `/tmp` (512 MiB), `/var/tmp` (128 MiB) and `/run/lock` (1 MiB). So a run can't fill the host's disk. What they hold counts toward the sandbox's memory limit (2 GiB). They are volumes, not tmpfs mounts, because Docker's archive API, which copies files in and out, can't reach a tmpfs mount. Docker doesn't copy the image's home into its volume, so the sandbox copies in `/etc/skel` when it starts.
- **Leftovers.** A worker that starts again removes the sandboxes and networks it left behind, by its label. A sandbox kept because its files could not be saved (renamed `<name>-kept-<until>`) stays for its hour; every worker removes the ones whose time is up every 5 minutes.

No model key and no MCP token for another run ever enters a sandbox. The run's MCP token does: the agent's shell can read it, and the MCP server applies the run's rules to every call made with it.

### A worker on the host

To run coding agents from `pnpm --filter @otterflo/agents dev` on the host, set `SANDBOX_PROVIDER=docker` and `SANDBOX_EGRESS=true`, and leave `SANDBOX_NETWORK` unset. Sandboxes then always use the egress network, whatever the `webfetch` rule, and reach the host as `host.docker.internal` (Docker Desktop and OrbStack; on Linux add `SANDBOX_EXTRA_HOSTS=host.docker.internal:host-gateway` and listen on `0.0.0.0`). Without `SANDBOX_EGRESS=true` the worker won't start: it never gives sandboxes the internet unless told to. This is for development only:

```
SANDBOX_EGRESS=true
SANDBOX_MCP_URL=http://host.docker.internal:4302/internal/mcp
MODEL_PROXY_URL=http://host.docker.internal:4310
```

`/internal/mcp` is the MCP server's path for sandboxes, which reach the API directly here with no gateway in between. The API refuses a sandboxed run's token on the public `/mcp`.

The worker reaches OpenCode's server through a port published on `127.0.0.1`.

### The Docker socket

The worker needs the Docker socket to start sandboxes, and the socket is root on the Docker host: whoever controls the worker controls that machine. In development that is your machine.

**Self-hosting:** run the agent worker, its sandboxes and the MCP gateway on a machine set aside for them, with nothing else on it that matters. Give that machine only what the worker needs: the API's internal address, Redis and Postgres. Don't run the worker on the machine that holds your database or your files. A socket proxy that lets the worker call only the Docker endpoints it uses (containers, exec, archives, networks, images) is future work. Even then it would narrow the API, not make a boundary: the worker could still start any container.

### Tests with real sandboxes

They are opt-in and never call a model provider: a scripted model (`packages/sandbox/test/fixtures/scripted-model.mjs`) answers instead.

| Command | What it runs |
|---|---|
| `OTTERFLO_SANDBOX_E2E=1 pnpm --filter @otterflo/sandbox test` | OpenCode and Claude Code in the sandbox images, driven by the harnesses |
| `OTTERFLO_SANDBOX_E2E=1 pnpm --filter @otterflo/api test:e2e` | OpenCode on a task through the API, a real worker (a child process) and Docker: approval cards, files saved back, In review. Needs Docker Desktop or OrbStack |
| `SMOKE_OPENCODE=1 make smoke` | The same against the running stack: the internal network, the MCP gateway and the worker's container. The scripted model runs in the `agents` container |

Each needs the OpenCode image. Their containers and networks are named `otterflo-sandbox-*` and are removed when the run ends.

### Private model endpoints

`ALLOW_PRIVATE_MODEL_ENDPOINTS` says whether model providers may sit on a private network. It is `true` unless set, so a self-hosted install can use a local model server, such as Ollama at `http://localhost:11434/v1`. The smoke test relies on it: its provider points at `127.0.0.1`.

Set it to `false` on a server that many workspaces share. Then a provider's base URL is refused when its host is, or resolves to, a private, loopback or link-local address (or another address that isn't on the public internet, IPv4 or IPv6):

- The API refuses it when the provider is saved (`400`).
- The agent worker checks again before each call, since a host name can point somewhere else later. The run fails with the reason.
- The model proxy checks each coding agent's call when it connects to the provider, so a name can't point somewhere private between the check and the call. It answers the agent `403`.

Set the same value for the API and the worker. In Docker the `app` and `agents` containers both read `apps/api/.env`, so one line there sets both.

### Web app (`apps/web`)

| Variable | Docker value | Host value |
|---|---|---|
| `VITE_API_URL` | `http://api.otterflo.localhost:4300` | `http://localhost:4302` |
| `VITE_STORAGE_URL` | `http://storage.otterflo.localhost:4300` | `http://localhost:4303` |
| `VITE_HMR_CLIENT_PORT` | `4300` | unset |

The values above are for local development only. Production secrets never go in the repository.

## Database

One Postgres database, three owners:

| Schema | Owner | Migrations |
|---|---|---|
| `public` | Product API (Better Auth tables and TypeORM entities) | `apps/api/src/database/migrations` |
| `storage` | Storage service | `apps/storage/migrations` (sqlx) |
| `agents` | Agent worker (Mastra's tables and `otterflo_run_state`) | created by the worker when it starts |

Neither service queries the other's schema. They talk through the contracts in `contracts/`.

## Code layout

### Product API (`apps/api/src`)

Each module is a folder with `<name>.module.ts` at its root. Inside it, one folder per kind of file, made only when the module has that kind:

| Folder | What goes in it |
|---|---|
| `controllers/` | `*.controller.ts` |
| `services/` | Anything `@Injectable()` that isn't a guard, interceptor or filter: services, consumers, factories and clients. A file that exports an injectable and plain helpers goes here too |
| `entities/` | `*.entity.ts`. The TypeORM CLI finds them with `src/**/*.entity.{ts,js}` |
| `dto/` | `*.dto.ts`: every request and response class, never one inside a controller file |
| `guards/`, `decorators/`, `interceptors/`, `filters/` | As needed |
| `lib/` | Plain TypeScript with no Nest decorators: helpers, parsers, constants and types |

For example:

```
src/users/
  users.module.ts
  controllers/me.controller.ts
  services/users.service.ts
  dto/me.dto.ts
  entities/user.entity.ts
```

- `src/common/` follows the same layout.
- `main.ts`, `app.module.ts`, `app.setup.ts` and `openapi.ts` stay at the top of `src/`.
- `src/database/` keeps `data-source.ts` and `migrations/` in place: the CLI's globs are relative to `data-source.ts`. Never rename a migration.
- Imports are relative and end in `.js`. There are no path aliases.

### Tests

- A unit test goes in a `__tests__` folder inside the folder that holds the file it tests, in every TypeScript app and package. `apps/api/src/tasks/lib/__tests__/rank.spec.ts` tests `apps/api/src/tasks/lib/rank.ts`.
- Test files are named `*.spec.ts` in `apps/api` and `apps/agents`, and `*.test.ts` in `apps/web` and `packages/sandbox`.
- Suites that start the app or need running services stay in their app's `test/` folder: the API's end-to-end suites (`apps/api/test`), the worker's run tests (`apps/agents/test`) and the sandbox tests that start real containers (`packages/sandbox/test`).
- Builds leave tests out.
- Rust keeps cargo's conventions: unit tests in a `#[cfg(test)]` module in the file they test, integration tests in the crate's `tests/` folder.

## Rules for this repository

- This repository will be public. Never commit secrets, real customer names or internal business notes. Sample data uses invented names.
- Format only the files you changed. Never run a formatter across the whole repository.
- Install packages through `scripts/pnpm-locked.sh` when more than one person or agent is working at once. It holds a lock so installs never race on the lockfile.
- When the dev server runs in Docker, create a new file before adding the import that uses it. Docker on macOS can miss "file created" events, and the dev server then caches "module not found".
