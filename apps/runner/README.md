# Runner

The one program that carries out every agent run. Rust.

It holds one or both kinds of connection:

- **Server:** inside an Otterflo deployment, taking runs for every workspace from the job queue.
- **Remote:** on a company's own machine or network, or as the desktop app on a person's Mac, dialing out to the API with a token for one workspace or one person. Next to the company's database and tools, it gives agents read-only, masked access without credentials ever leaving that network.

For each run it starts a sandbox, starts the agent inside it (the built-in agent too, as its own image speaking ACP), serves the model proxy, relays approvals and streams events back.

Status: server mode runs every run: the built-in agent (its own image, `apps/otterflo-agent`) and the coding agents (OpenCode and Claude Code), all over ACP. Codex is wired but not offered. Remote mode (`otterflo-runner remote`) runs the runs sent to one runner of one workspace, and serves that workspace's data sources whose settings live on its machine ("Remote mode", below, and [contracts/remote-runners.md](../../contracts/remote-runners.md)). See "Runners" in [docs/architecture.md](../../docs/architecture.md).

## Running it

**In Docker:** `make up` starts it with the stack. The `runner` service uses the storage service's Rust image, has the Docker socket (no other Rust service does), and cargo-watch rebuilds it when `apps/runner` or `sandbox/versions.ts` changes. `make logs` shows its log. A rebuild ends the runs in progress, and the new process fails them with a clear message. A stop (`make down`) lets it end them first, saving the files they changed.

**On the host** (not tried yet): `make infra`, the API on the host (port 4302), then `cargo run -p otterflo-runner` with the variables below. Debug builds also read `.env` in this folder; variables already set win. Leave `SANDBOX_NETWORK` unset: sandboxes then use the egress network and reach this machine as `host.docker.internal` (add `SANDBOX_EXTRA_HOSTS=host.docker.internal:host-gateway` on Linux), so set `MODEL_PROXY_HOST=0.0.0.0`, `MODEL_PROXY_URL=http://host.docker.internal:4310` and `SANDBOX_MCP_URL=http://host.docker.internal:4302/internal/mcp` (the context's MCP address is on `localhost`, which a sandbox doesn't reach).

## What a run gets

- **One claim.** Runners read `otterflo:runs` with one consumer group, `runner`, so each run goes to one of them, and a claim makes sure it starts once. A run whose context can't be read (its person left the workspace, or the API stayed out of reach) ends with `run.failed`. The runner writes `otterflo:run-events` and follows `otterflo:run-control` (stops, approval answers, holds) as [contracts/agent-runs.md](../../contracts/agent-runs.md) has them.
- **A sandbox with a network of its own** (`SANDBOX_NETWORK=per-run`): an internal network with a /28 from `SANDBOX_SUBNETS`, where the sandbox reaches only `mcp.otterflo.internal` (the MCP gateway) and `models.otterflo.internal` (this runner's model proxy). Runs whose `webfetch` rule is Allowed also get the egress network when `SANDBOX_EGRESS=true`. Both go with the run.
- **A disk of a fixed size.** The image's files are read only. The sandbox writes only to tmpfs volumes of its own, which count toward its memory and go with it: the workdir (1 GiB), the agent's home (512 MiB), `/tmp` (512 MiB), `/var/tmp` (256 MiB), `/run/lock`, and the folders where the runner puts the agents' settings (`/etc/otterflo/run`, `/etc/claude-code`).
- **A model proxy** with a token per run. It forwards only the model API routes, and only known request fields, client tools and a few `anthropic-beta` values (prompt caching, context windows, context management). It refuses MCP connectors, code execution and other provider-side tools, and lets web search and fetch through only when the run's `webfetch` rule is Allowed (searches are counted). It counts tokens in streams and plain answers, prices them with the table in `src/prices.rs`, and holds back calls that could go past the spending limit: at most 4 calls at once per run, each with its worst case reserved. Claude Code runs with its tool search and experimental betas off, so its calls fit. The server's development keys serve only runs that no provider of the workspace serves and that have no address of their own; a saved key the server can't read fails the run.
- **Model routes for five providers:** Anthropic, OpenAI, Google (through its OpenAI-compatible endpoint, `generativelanguage.googleapis.com/v1beta/openai`), Mistral and OpenAI-compatible addresses. Coding agents take every provider but Google; the built-in agent takes all five.
- **Approvals** with their ids, events and expiry as the contract has them (the context's `approvalTimeoutSeconds`, default 300), and its limits: a message to carry on with, and a stop after two expired ones.
- **Its steps**, each classed by its tool and sent with its input: every string or string-list argument, each cut to 4,096 characters, and the paths the agent reports. A path of the agent's own tools under the sandbox's workdir becomes the run folder's path, so chat sharing can place the step. A step with any other path (outside the workdir, or any path in a chat run, which copies nothing in) is sent without input, so it counts as every folder. MCP tools' arguments are workspace paths already and pass as they are.
- **Spend borrowed from the workspace's budgets.** Besides the run's own budget, the proxy borrows spend in slices from the workspace's monthly budgets (workspace, team and person) through the API, and settles what it didn't use when the run ends. When a slice is refused, calls already running finish, no new call starts, and the run stops with a summary that names the budget ([contracts/spend.md](../../contracts/spend.md)).
- **Its files saved back** as new versions, with conflicts reported instead of overwritten. First the agent's processes are stopped, so nothing changes files while they are read. A file that can't be read or saved is reported with the reason and the rest are saved, up to 10,000 files and 500 MiB, changed files first. A file renamed only in case is renamed in the workspace too. The summary says what was not saved, after the agent's own words. When storage stays out of reach, the sandbox is kept for an hour so the files can be recovered; restarts leave it alone until then.

## The built-in agent

The built-in agent is a sandbox image like the coding agents' (`otterflo-sandbox:otterflo-agent-<version>`, from `apps/otterflo-agent`; `make sandbox-image-otterflo-agent`). Its contract is [contracts/builtin-agent.md](../../contracts/builtin-agent.md). The runner differs for it in four ways:

- **No workspace.** Nothing is copied in or saved back. It works in its home, `/home/agent`, and reaches files only through the MCP server's tools.
- **A run file.** The runner writes `/etc/otterflo/run/run.json` (read only): the run, its instruction, the chat history, the person, the workspace, the folder, the rules, and the model (provider, id, API, the proxy's address and the run's proxy token). The prompt is the image's.
- **Steps by `_meta`.** Its steps are classed by `_meta.otterflo.tool`, never by title. It reports the files it saved (`_meta.otterflo.changedPaths`) and the approvals refused at the MCP server (`_meta.otterflo.approval`). Coding agents' `_meta` is ignored.
- **Its own errors.** A JSON-RPC error from it fails the run with its message.

Its approvals wait at the API's MCP server, not in the runner, so the runner relays nothing for them. The API holds the run while a call waits (the `hold` and `release` control messages), so the run keeps going and doesn't count toward `RUNNER_CONCURRENCY`.

On start the runner ends the runs it still has on record with a clear `run.failed` and removes every sandbox and network it left behind. A runner whose heartbeat stops has its runs ended by another runner. Picking a run back up after a restart isn't possible yet: an ACP agent's connection ends with the process that held it.

## Data sources

The runner also serves the workspace's data sources ([contracts/data-sources.md](../../contracts/data-sources.md)): Postgres today. The API sends each request (list, describe, a read-only query) over Redis, sealed with a key derived from `AGENTS_SERVICE_TOKEN`, and the runner answers the same way, so it opens no port. A remote runner serves the sources whose settings are on its machine the same way, through its channel ("Remote mode"). Queries never run inside a sandbox. Each one passes a read-only SQL check and a masking check against the source's schema, runs in a read-only transaction with a statement timeout and row and size caps, and comes back with masking applied again and errors stripped of values. `otterflo-runner sources` serves data sources alone, without runs.

## Remote mode

`otterflo-runner remote` is a remote runner: the same program, on a customer's own server or Mac, for one workspace. It dials out to the API's public address over HTTPS with a runner token (`ofrn_…`, made by an owner or admin with `POST /v1/workspaces/:id/runners`) and never accepts a connection. It needs no Redis, no `AGENTS_SERVICE_TOKEN` and no MCP gateway.

```sh
OTTERFLO_API_URL=https://api.otterflo.example \
OTTERFLO_RUNNER_TOKEN=ofrn_… \
MODEL_PROXY_HOST=0.0.0.0 MODEL_PROXY_URL=http://host.docker.internal:4310 \
ANTHROPIC_API_KEY=… \
cargo run -p otterflo-runner -- remote
```

- **The channel.** It says hello with its first heartbeat (the API answers with its id and name; its sandboxes are labelled `remote-<id>`), then sends one every 15 seconds and long-polls `GET /v1/runner/work` for runs, source requests and control messages (stops, approval answers, holds). At its `RUNNER_CONCURRENCY` it polls with `runs=0`.
- **A run.** It claims the run (`POST …/claim`), which gives it the run's lease (`ofrl_…`). Every call for the run, its context, events, storage tokens, approval expiry and slices, carries that lease and nothing else: the same calls server runners make under `/internal/runs`, under `/v1/runner/runs`. The run then goes exactly as on a server runner (`Coding::run`). Each event carries its number in the run (`seq`), kept when it is sent again, so the API stores it once; after a restart the API's `409` (`reason: "seq"`, `lastSeq`) tells it where to go on. A `429` (the API's per-runner limits) is waited out like an API that is down.
- **What it never receives:** `AGENTS_SERVICE_TOKEN`, model keys (the context has none), other runs, other workspaces, and source passwords (it has its own).
- **Models.** Its own keys and endpoint: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `MISTRAL_API_KEY`, `GOOGLE_API_KEY`, `OPENAI_COMPATIBLE_URL` (with `OPENAI_COMPATIBLE_API_KEY`), never development fallbacks. Its heartbeat reports which providers it has; the API refuses a run whose model it can't call. Budgets still apply: the proxy borrows slices with the run's lease.
- **MCP.** Its sandboxes reach its model proxy and nothing else, so the proxy also answers `/mcp`: a call with a run's MCP token (`ofr_…`) goes on to `/v1/runner/mcp` with that run's lease. `SANDBOX_NETWORK=per-run` attaches only this runner's container to each sandbox's network.
- **Its record.** `runs.json` in `RUNNER_DATA_DIR` (default `~/.otterflo-runner`, folder `0700`, file `0600`): the runs it holds, with their leases. After a restart it ends each with `run.failed`, "The runner restarted while <agent> was working on this run. Start the run again.", and removes the sandboxes it left behind; one it can't end yet stays on record and is tried again every 30 seconds. Picking a run back up in its sandbox isn't possible: an ACP agent's connection is the stdio of a process in the sandbox, which ends with the runner that held it.
- **A revoked token.** The API answers `401`: the runner stops its runs (the API ended them already) and exits, saying the token was revoked or isn't valid.
- **Data sources.** A source served by this runner has no connection at the API. Its settings live in the sources file (`RUNNER_SOURCES_FILE`, default `<data dir>/sources.json`), by source id, read for every request:

  ```json
  { "sources": { "<source id>": { "host": "db.internal", "port": 5432, "database": "app", "user": "otterflo_reader", "passwordEnv": "APP_DB_PASSWORD", "sslMode": "require" } } }
  ```

  `password` may stand in for `passwordEnv`. The API's requests come through the work poll without a connection; the runner fills it in from the file (the file always wins), runs the same read-only and masking checks as server runners, and posts the reply. A source it has no settings for is answered `unreachable`, naming the file.

| Variable | Required | Meaning |
|---|---|---|
| `OTTERFLO_API_URL` | yes | The API's public address |
| `OTTERFLO_RUNNER_TOKEN` | yes | Its runner token, `ofrn_…` |
| `RUNNER_DATA_DIR` | no (`~/.otterflo-runner`) | Where `runs.json` and, by default, `sources.json` are |
| `RUNNER_SOURCES_FILE` | no | Its data sources' settings |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `MISTRAL_API_KEY`, `GOOGLE_API_KEY` | no | Its model keys |
| `OPENAI_COMPATIBLE_URL`, `OPENAI_COMPATIBLE_API_KEY` | no | A local model server, such as Ollama at `http://localhost:11434/v1` |
| `MODEL_PROXY_URL` and the sandbox variables below | as for server mode | `SANDBOX_MCP_GATEWAY` and `SANDBOX_MCP_URL` aren't used: MCP goes through the proxy |

## Environment

| Variable | Required | Meaning |
|---|---|---|
| `API_INTERNAL_URL` | no (`http://localhost:4302`) | The API: run contexts, storage tokens, approval expiry |
| `AGENTS_SERVICE_TOKEN` | yes | Shared secret for the API's `/internal/runs` routes, at least 16 characters |
| `REDIS_URL` | yes | The streams, run records and heartbeats |
| `RUNNER_CONSUMER` | no (`runner-<host name>`) | Its name in the consumer group and on its sandboxes. Keep it stable across restarts |
| `RUNNER_CONCURRENCY` | no (4) | Runs at work at once, 1 to 100. Runs waiting for a person don't count |
| `ALLOW_PRIVATE_MODEL_ENDPOINTS` | no (true) | Whether model calls may go to private networks. Keep it the same as the API's |
| `ALLOW_PRIVATE_SOURCES` | no (true) | Whether data sources may be on private networks, as the development `demo-db` is. Set it to false on a server many workspaces share |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | development only | Used when a workspace has no provider for a run's model |
| `DOCKER_HOST` | no (the usual socket) | `unix:///var/run/docker.sock` or `tcp://host:2375` (no TLS) |
| `SANDBOX_NETWORK` | no | `per-run`: a network per sandbox, as above. Unset: sandboxes use the egress network |
| `SANDBOX_MCP_GATEWAY` | with `per-run` | The MCP gateway's container, attached to each run's network as the host of `SANDBOX_MCP_URL` |
| `SANDBOX_RUNNER_CONTAINER` | no (this host name) | This runner's container, attached to each run's network as the host of `MODEL_PROXY_URL` |
| `SANDBOX_SUBNETS` | no (`10.213.0.0/16`) | Where the run networks' /28 subnets come from |
| `SANDBOX_EGRESS` | no (false) | true lets runs whose `webfetch` rule is Allowed reach the internet |
| `SANDBOX_EGRESS_NETWORK` | no (`otterflo-sandbox-egress`) | The bridge for egress, created when missing with traffic between sandboxes off |
| `SANDBOX_MCP_URL` | with `per-run` | The MCP endpoint as sandboxes reach it: the gateway (`http://mcp.otterflo.internal/mcp`, which forwards to the API's `/internal/mcp`), or the API's `/internal/mcp` on the host. Default: the context's `mcp.url`, the API's `/internal/mcp` at the address the API knows itself by, which a sandbox may not reach |
| `SANDBOX_EXTRA_HOSTS` | no | Extra `/etc/hosts` entries for sandboxes, comma-separated, such as `host.docker.internal:host-gateway` |
| `SANDBOX_IMAGES` | no | Images by agent over the defaults: `opencode=otterflo-sandbox:opencode-2.3.2,claude-code=…` |
| `MODEL_PROXY_HOST` | no (`127.0.0.1`) | Where the model proxy listens. `0.0.0.0` in a container |
| `MODEL_PROXY_PORT` | no (4310) | Its port. 0 picks a free one |
| `MODEL_PROXY_URL` | yes | The proxy as sandboxes reach it, such as `http://models.otterflo.internal:4310` |
| `MODEL_PROXY_ANTHROPIC_URL` | no (`https://api.anthropic.com`) | Where Anthropic calls go. The smoke test points it at a scripted model |
| `RUST_LOG` | no (`info,otterflo_runner=debug`) | Log filter |

The sandbox images: `make sandbox-image` (OpenCode), `make sandbox-image-claude-code` and `make sandbox-image-otterflo-agent` (the built-in agent). The runner offers a coding agent once its image is on the machine; a built-in run without its image fails, saying the image is not on this machine. It reads their versions from `sandbox/versions.ts` when it is built (`build.rs`), so a version bump there is picked up on the next build.

## Tests

```sh
cargo test -p otterflo-runner
```

runs the unit tests, with fakes for Docker, the API, storage and the models. These need Docker and call no model:

```sh
OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test docker
```

and, against the development `demo-db`:

```sh
OTTERFLO_SOURCES_PG=1 cargo test -p otterflo-runner --test sources_postgres
```

The first checks real sandboxes: a run's network reaches the gateway by name and nothing else, leftovers are removed with their networks, files and listings come through byte for byte, every writable folder stops at its size while the image stays read only, the agent's processes stop before save-back, and OpenCode, Claude Code and the built-in agent start that way (busybox:1.37.0, plus the sandbox images, each test skipped without its image).

End to end, against scripted models:

```sh
make up
SMOKE_OPENCODE=1 SMOKE_BUILTIN=1 make smoke
MODEL_PROXY_ANTHROPIC_URL=http://app:9997 make up
SMOKE_CLAUDE_CODE=1 make smoke
make up
```

## Layout

- `runner.rs`: the streams, claims, control messages, reports and the restart sweep. `records.rs`: run records and heartbeats in Redis.
- `coding.rs`: one run, coding or built-in, from context to the last event. `segment.rs`: its budget, approvals, holds and stop reasons.
- `acp.rs`, `agents.rs`, `harness.rs`: the agents over ACP, their config files, and the run in a sandbox.
- `docker.rs`, `sandbox.rs`: sandboxes and their networks through the Docker Engine API.
- `proxy.rs`, `calls.rs`, `usage.rs`, `prices.rs`, `endpoints.rs`: the model proxy, its request allowlist, token counting and prices.
- `workspace.rs`, `storage.rs`: files in and out of the sandbox, as versions.
- `sources/`: data sources. `postgres.rs` the connector, `checker.rs` the read-only and masking check, `mask.rs` the masks, `errors.rs` value-free errors, `protocol.rs` the sealed requests over Redis.
- `api.rs`, `protocol.rs`, `events.rs`, `text.rs`, `rules.rs`, `titles.rs`, `config.rs`: the API client, the wire formats, event text and the run's tool rules.
- `remote/`: remote mode. `mod.rs` the work poll, claims, heartbeats and restarts; `client.rs` the channel and each run's lease; `store.rs` the record file; `relay.rs` the MCP relay; `sources.rs` the sources file.
