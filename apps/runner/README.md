# Runner

The one program that carries out every agent run. Rust.

It holds one or both kinds of connection:

- **Server:** inside an Otterflo deployment, taking runs for every workspace from the job queue.
- **Remote:** on a company's own machine or network, or as the desktop app on a person's Mac, dialing out to the API with a token for one workspace or one person. Next to the company's database and tools, it gives agents read-only, masked access without credentials ever leaving that network.

For each run it starts a sandbox, starts the agent inside it (the built-in agent too, as its own image speaking ACP), serves the model proxy, relays approvals and streams events back.

Status: server mode runs every run: the built-in agent (its own image, `apps/agent`) and the coding agents (OpenCode and Claude Code), all over ACP. Codex is wired but not offered. Remote mode (`otterflo-runner remote`) runs the runs sent to one runner of one workspace, and serves that workspace's data sources whose settings live on its machine ("Remote mode", below, and [contracts/remote-runners.md](../../contracts/remote-runners.md)). See "Runners" in [docs/architecture.md](../../docs/architecture.md).

## Running it

**In Docker:** `make up` starts it with the stack. The `runner` service uses the storage service's Rust image, has the Docker socket (no other Rust service does), and cargo-watch rebuilds it when `apps/runner` or `sandbox/versions.ts` changes. `make logs` shows its log. A rebuild ends the runs in progress, and the new process fails them with a clear message. A stop (`make down`) lets it end them first, saving the files they changed.

**On the host** (not tried yet): `make infra`, the API on the host (port 4302), then `cargo run -p otterflo-runner` with the variables below. Debug builds also read the repository's root `.env`, then this folder's old `.env` while it's there; variables already set win. Leave `SANDBOX_NETWORK` unset: sandboxes then use the egress network and reach this machine as `host.docker.internal` (add `SANDBOX_EXTRA_HOSTS=host.docker.internal:host-gateway` on Linux), so set `MODEL_PROXY_HOST=0.0.0.0`, `MODEL_PROXY_URL=http://host.docker.internal:4310` and `SANDBOX_MCP_URL=http://host.docker.internal:4302/internal/mcp` (the context's MCP address is on `localhost`, which a sandbox doesn't reach).

## What a run gets

- **One claim.** Runners read `otterflo:runs` with one consumer group, `runner`, so each run goes to one of them, and a claim makes sure it starts once. A run whose context can't be read (its person left the workspace, or the API stayed out of reach) ends with `run.failed`. The runner writes `otterflo:run-events` and follows `otterflo:run-control` (stops, approval answers, holds, a plan's approved rules) as [contracts/agent-runs.md](../../contracts/agent-runs.md) has them.
- **Its session's sandbox** ([contracts/agent-runs.md](../../contracts/agent-runs.md), "Sessions"). A sandbox belongs to a chat or a task plus its person: the session's next run wakes it instead of making a new one, refreshes the folder's copy (only files whose version changed, never the sandbox's own unsaved edits) and goes on with the agent's ACP session (`session/load`) when the agent offers it. Between runs it is paused after `SESSION_IDLE_SECONDS`, and removed once unused for `SESSION_TTL_HOURS`, or when the API ends the session (Start fresh, a deleted chat or task, lost access). Records are in Redis (`otterflo:runner:sessions`); a restart keeps them and reconnects. Remote runners keep one sandbox per run.
- **A sandbox with a network of its own** (`SANDBOX_NETWORK=per-run`): an internal network with a /28 from `SANDBOX_SUBNETS`, where the sandbox reaches only `mcp.otterflo.internal` (the MCP gateway) and `models.otterflo.internal` (this runner's model proxy). Runs whose `webfetch` rule is Allowed also get the egress network when `SANDBOX_EGRESS=true`. Both go with the run.
- **A disk of a fixed size.** The image's files are read only. The sandbox writes only to tmpfs volumes of its own, which count toward its memory and go with it: the workdir (1 GiB), the agent's home (512 MiB), `/tmp` (512 MiB), `/var/tmp` (256 MiB), `/run/lock`, and the folders where the runner puts the agents' settings (`/etc/otterflo/run`, `/etc/claude-code`).
- **A model proxy** with a token per run. It forwards only the model API routes, and only known request fields, client tools and a few `anthropic-beta` values (prompt caching, context windows, context management). It refuses MCP connectors, code execution and other provider-side tools, and lets web search and fetch through only when the run's `webfetch` rule is Allowed (searches are counted). It counts tokens in streams and plain answers, prices them with Otterflo's price table (`packages/model-prices/prices.json`, which the model proxy crate reads when it compiles; `src/prices.rs`), and holds back calls that could go past the spending limit: at most 4 calls at once per run, each with its worst case reserved. Claude Code runs with its tool search and experimental betas off, so its calls fit. The server's development keys serve only runs that no provider of the workspace serves and that have no address of their own; a saved key the server can't read fails the run. A run on Otterflo Cloud's models (`providerId: "cloud"`) goes to the cloud's model gateway at the context's `baseUrl`, whatever its provider, with the run's `ofcm_…` token as the key; it counts at the cloud's prices, its long-context tiers included, and the gateway's `plan_limit` refusal stops it as a spent budget does ([contracts/cloud-services.md](../../contracts/cloud-services.md), "As built (OF-2)").
- **Model routes for five providers:** Anthropic, OpenAI, Google (through its OpenAI-compatible endpoint, `generativelanguage.googleapis.com/v1beta/openai`), Mistral and OpenAI-compatible addresses. Coding agents take every provider but Google; the built-in agent takes all five.
- **Approvals** with their ids, events and expiry as the contract has them (the context's `approvalTimeoutSeconds`, default 300), and its limits: a message to carry on with, and a stop after two expired ones. Every refusal says why in the permission answer's `_meta.otterflo`: `code` (`plan_pending`, `rule_off`, `expired`, `expired_limit` or `denied`) and `reason`, the words for the agent's model (a person's own no keeps their words), for an agent that goes on before the runner's follow-up note.
- **Plan first** ([contracts/agent-runs.md](../../contracts/agent-runs.md), "Plan first"). While a run plans, its context's `rules` have every change tool Off and its `plan` (`{ status: "planning", rules }`) holds the rules it gets once the person approves the plan. Its live rules also turn `*` Off, with the sandbox's reads written out, so a tool with no rule of its own that doesn't only read waits for the plan too, whatever `*` allows. The agent's own settings keep what the two agree on, ask where they differ and keep an Off of the approved rules, and the runner answers its questions by the run's live rules: a change, or a push through the git proxy, is refused with words that send the agent to `propose_plan`, at once, or after waiting up to 30 seconds for the approval when a call the MCP server held for the run (its plan card) was answered in the last minute. The approval comes as a `rules` control (`rules` is JSON text in the stream entry, an object in a remote runner's work poll and between runners): the run's sandbox tools and pushes follow those rules from then on, without restarting the agent. Dependency installs, the sandbox's network and what the agent is told about pushes go by `plan.rules` from the start.
- **Its steps**, each classed by its tool and sent with its input: every string or string-list argument, each cut to 4,096 characters, and the paths the agent reports. A path of the agent's own tools under the sandbox's workdir becomes the run folder's path, so chat sharing can place the step. A step with any other path (outside the workdir, or any path in a chat run, which copies nothing in) is sent without input, so it counts as every folder. MCP tools' arguments are workspace paths already and pass as they are.
- **Spend borrowed from the workspace's budgets.** Besides the run's own budget, the proxy borrows spend in slices from the workspace's monthly budgets (workspace, team and person) through the API, and settles what it didn't use when the run ends. When a slice is refused, calls already running finish, no new call starts, and the run stops with a summary that names the budget ([contracts/spend.md](../../contracts/spend.md)).
- **Turns, for a lead or a helper** ([contracts/agent-swarms.md](../../contracts/agent-swarms.md), "Runner protocol"). A run whose context has `swarm` tells the API when each of its agent's prompts ends (`turn-ended`, with the run's totals so far), and does what it answers: finish, prompt the agent again in the same session, or **park** while the agents it started work. A parked run saves its files back, closes its tokens, leaves this runner's records and frees its place; its sandbox stays with its session (which doesn't expire while it waits) and it sends no last event, only `run.parked`. What its next claim carries on from (usage, working time, spend, files) is kept in Redis (`otterflo:runner:parked:<runId>`; a remote runner's in its record file). Woken, it comes back as a queued run, claimed once per wake; its agent loads its session, or hears the run's history first, and is prompted with the wake's text. A `yield` ends a lead's turn after `HELPERS_YIELD_SECONDS` of working time if it keeps working after `wait_for_helpers`; a `steer` ends a helper's turn at once (ACP `session/cancel`), and its lead's message is its next prompt. Claude Code's own subagents (`Agent`, `Workflow`) and `SendMessage` are denied in its managed settings on the workspace's keys.
- **A helper's scope.** A helper's copy saves only what is in its scope's `write` paths: other changes are reported as not saved ("outside this helper's scope"; its `shared` files change only through `write_file`). Its view is mounted with each `write` path as `--write-under`, and its pushes are refused when their commits change files outside its scope in the repo, naming them. A helper with nothing to write gets a copy, not the view. As the deployment's git proxy, the runner holds a server's helper to its scope the same way, with the scope the API gives with the run (`helperScope`, asked for with `scopes=1`). Which files are inside a scope follows one rule (`src/repo_scope.rs`), which the API's check of a push keeps too: both sides' tests read `src/testdata/repo-scope.json` ([contracts/github.md](../../contracts/github.md), "Agents a run starts").
- **Its files saved back** as new versions, with conflicts reported instead of overwritten. First the agent's processes are stopped, so nothing changes files while they are read. A file that can't be read or saved is reported with the reason and the rest are saved, up to 10,000 files and 500 MiB, changed files first. A file renamed only in case is renamed in the workspace too. The summary says what was not saved, after the agent's own words. When storage stays out of reach, a session's sandbox keeps the files for its next run; a run without a session keeps its sandbox for an hour so the files can be recovered, and restarts leave it alone until then. Save-back writes with a storage token asked for when it starts, never one kept from earlier in the run. Once a run used its person's own account, that token can't write where others can read and says why (`sharedWrites`): the files storage refuses for it go on one `save_shared` card to the person, and when they allow it, save-back runs again for those with a token asked for after their OK. Otherwise they stay unsaved, each saying why (a session's sandbox keeps them for its next save-back).

## The built-in agent

The built-in agent is a sandbox image like the coding agents' (`otterflo-sandbox:agent-<version>`, from `apps/agent` on the coding agents' base stage; `make sandbox-image-agent`). Its contract is [contracts/builtin-agent.md](../../contracts/builtin-agent.md). It gets a coding agent's sandbox: the workspace view or the folder's copy at `/workspace`, a writable home with its scratch folder (`/home/agent/scratch`), the registry proxy, and the internet only when the run's `webfetch` rule allows it. The runner differs for it in three ways:

- **A run file.** The runner writes `/etc/otterflo/run/run.json` (read only): the run, its instruction, the chat history, the person, the workspace, the folder, the rules, a lead's or a helper's `swarm`, `effort`, the model (provider, id, API, the proxy's address and the run's proxy token), and its `sandbox`: its working folder and scratch folder, what the working folder holds (`view`: `full` for the workspace view, `folder` for the folder's copy, `none` for no workspace files) and whether what it writes there is saved (`saved`: `folder` for a task's folder, `none` for a chat's, whose view is read only and whose folder on Docker is scratch). With `saved: none` it delivers files with `save_file`. The prompt is the image's.
- **Steps by `_meta`.** Its steps are classed by `_meta.otterflo.tool`, never by title: an MCP tool, or with server `sandbox` one of its sandbox tools by the rule key (`shell`, `edit`, `read`, `glob`, `grep`), which its `session/request_permission` is answered by, as a coding agent's is. A code mode script's calls carry the script's id (`parentToolCallId`), which goes on `step.started` as `parentStepId`. It reports the files it saved through MCP (`_meta.otterflo.changedPaths`) and the approvals refused at the MCP server (`_meta.otterflo.approval`). Its `fetch_file` and `save_file` copy files between the workspace and the sandbox through the MCP server's `read_file` and `write_file` (base64): they are Otterflo's tools to the runner (server `otterflo`), titled and placed by the workspace file their ACP `locations` name. Coding agents' `_meta` is ignored.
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

- **The channel.** It says hello with its first heartbeat (the API answers with its id and name; its sandboxes are labeled `remote-<id>`), then sends one every 15 seconds and long-polls `GET /v1/runner/work` for runs, source requests and control messages (stops, approval answers, holds, a plan's approved rules). At its `RUNNER_CONCURRENCY` it polls with `runs=0`.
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

## E2B

In the hosted cloud a server runner makes its sandboxes on E2B (Firecracker microVMs, paused with their memory between a session's runs) instead of Docker: `SANDBOX_PROVIDER=e2b`. Docker stays the default, for development and self-hosting, and remote runners always use it. [contracts/agent-runs.md](../../contracts/agent-runs.md), "E2B sandboxes", has how each sandbox operation maps to E2B. Status: built (`src/e2b.rs`), tested against a fake E2B, and the live spike ran on 2026-11-28: OpenCode ran a task end to end in an E2B sandbox through temporary tunnels.

- **No SDK.** E2B has none for Rust, so `src/e2b.rs` speaks E2B's platform API (`https://api.e2b.app`, `X-API-Key`) and each sandbox's envd (`https://49983-<id>.e2b.app`: processes over the Connect protocol, files over HTTP) with reqwest.
- **The key.** `E2B_API_KEY`, in development in the repository's root `.env` (debug builds read it, and the dev stack hands the runner's container this name and its other settings, never the rest of the file). It is never logged and never sent to a sandbox.
- **Public addresses.** An E2B sandbox runs in E2B's cloud, so it can't reach the model proxy or the MCP gateway on the runner's network. Both need a public HTTPS address on port 443 that takes a run's token and nothing else: `MODEL_PROXY_PUBLIC_URL` (TLS in front of `MODEL_PROXY_PORT`) and `SANDBOX_MCP_PUBLIC_URL` (TLS in front of the MCP gateway's `/mcp`), and `GIT_PROXY_PUBLIC_URL` for the git proxy when sandboxes check repos out. They stand in for `MODEL_PROXY_URL` and `SANDBOX_MCP_URL`.
- **Networks.** An `internal` sandbox reaches only those hosts: E2B's `allowOut` names them, `denyOut` is everything else, and there is no DNS server (the runner pins the hosts in `/etc/hosts`). An `egress` sandbox reaches the internet. E2B never lets a sandbox reach a private address. Every sandbox is made with `allowPublicTraffic: false`.
- **Templates.** Each agent's image is an E2B template, `otterflo-opencode:<version>-<n>` (raise `n` when the template changes and OpenCode doesn't), `otterflo-claude-code:start-4` (with `bubblewrap`, for people's cloud machines) and `otterflo-agent:<version>`, its steps mirroring the Dockerfile (`src/e2b_templates.rs`; change both together). `cargo run -p otterflo-runner -- e2b-templates` prints them; `-- e2b-templates --build opencode claude-code otterflo` builds those on E2B. Nothing is published.
- **Claude Code at sandbox start.** The Claude Code template holds no Claude Code: each run's sandbox installs it from npm as it starts (`src/agent_install.rs`), as root into `/opt/otterflo/claude-code`, with `npm ci` from `sandbox/claude-code`'s lockfile, through the registry proxy on `internal` ([contracts/agent-runs.md](../../contracts/agent-runs.md), "Claude Code at sandbox start"). About 10 s on a sandbox's first run (measured 2026-11-28), nothing on a session's later ones. Without `REGISTRY_PROXY_PUBLIC_URL` the runner doesn't offer Claude Code on E2B. `tests/e2b_spike.rs`'s `claude_code_installs_at_sandbox_start` measures it live; `tests/docker.rs` runs the same install through the registry proxy on Docker.
- **Limits.** E2B's plan caps how long a sandbox runs without a pause (1 hour on Hobby, 24 on Pro), how many run at once (10 on Hobby, 100 on Pro) and how fast they are made (1 a second on Hobby, 5 on Pro; the runner waits out a `429`).

| Variable | Required | Meaning |
|---|---|---|
| `SANDBOX_PROVIDER` | no (`docker`) | `docker` or `e2b` |
| `E2B_API_KEY` | with `e2b` | The E2B team's API key |
| `MODEL_PROXY_PUBLIC_URL`, `SANDBOX_MCP_PUBLIC_URL` | with `e2b` | The model proxy and the MCP gateway as E2B sandboxes reach them: `https`, port 443 |
| `GIT_PROXY_PUBLIC_URL` | no | The git proxy, likewise |
| `RUN_HOST_NAMES` | no (`off`) | `on`: each sandbox reaches the model, git and storage proxies only at its own `<label>.<host>` names, the MCP server through the model proxy's `/mcp`, and the proxies take a run's token only on its sandbox's name, as the edge passes it ([contracts/agent-runs.md](../../contracts/agent-runs.md), "Run host names"). Needs the edge's wildcard names first |
| `RUN_HOST_HEADER` | no (`x-otterflo-server-name`) | The header the edge sets to the TLS server name a request came in on |
| `E2B_API_URL` | no (`https://api.e2b.app`) | |
| `E2B_DOMAIN` | no (`e2b.app`) | Where sandboxes' envd answers, when E2B names no domain |
| `E2B_SANDBOX_TIMEOUT_SECONDS` | no (900) | A running sandbox's time to live, renewed while the runner holds it |
| `E2B_MAX_TIMEOUT_SECONDS` | no (3600) | The plan's longest time to live: 3600 on Hobby, 86400 on Pro |
| `E2B_PAUSED_RETENTION_SECONDS` | no (604800) | How long E2B keeps a paused sandbox nobody resumes, at least 3600 |
| `E2B_SANDBOX_URL` | tests only | Sends every envd call there, with E2B's sandbox headers |

With `e2b`, `SANDBOX_IMAGES` names templates instead of images (`opencode=otterflo-opencode:2.3.2-2`), and `SANDBOX_NETWORK`, `SANDBOX_MCP_GATEWAY`, `SANDBOX_RUNNER_CONTAINER` and `SANDBOX_SUBNETS` aren't used. `SANDBOX_EGRESS` is still the ceiling for `egress`.

**In development**, `.docker/docker-compose.dev.yml` passes `SANDBOX_PROVIDER`, `MODEL_PROXY_PUBLIC_URL` and `SANDBOX_MCP_PUBLIC_URL` through to the runner. A dev stack has no public addresses, so only the spike uses E2B there, through temporary tunnels (below).

### The workspace view (`WORKSPACE_VIEW=fuse`)

**Built 2026-11-27; E2B's default since 2026-11-28.** With `SANDBOX_PROVIDER=e2b`, a coding agent's sandbox mounts the person's whole tree at `/workspace` with `otterflo-fuse` (`crates/otterflo-fuse`), read on demand, instead of copying a task run's folder in: [contracts/workspace-view.md](../../contracts/workspace-view.md), "Runs". The coding agents' E2B templates have FUSE (a setuid `fusermount3`, `user_allow_other`, the `otterflo-view` user and the binary); a run in an older template without them fails before the agent starts, saying so. `WORKSPACE_VIEW=copy` makes E2B runs copy. Docker sandboxes always copy, with no device and no capability: `fuse` with Docker is ignored with a warning.

- `src/workspace_view.rs` starts the daemon as the system user `otterflo-view` (as root, like the E2B lockdown), writes its token file and map files, adds repo holes, asks for the roots it touched every 2 seconds (sent as `view.roots`) and fails the run when it stops answering, and saves back through its control socket.
- `src/storage_proxy.rs` is the storage proxy the daemon reaches: view tokens signed by the runner, the run's storage token from the API swapped in every 20 seconds, the view's routes only ([contracts/agent-runs.md](../../contracts/agent-runs.md), "Storage proxy").

| Variable | Required | Meaning |
|---|---|---|
| `WORKSPACE_VIEW` | no (`fuse` with `e2b`, else `copy`) | `copy` or `fuse` |
| `STORAGE_PROXY_PUBLIC_URL` | with `fuse` | The storage proxy as E2B sandboxes reach it: `https`, port 443, at the root of its host. It joins an internal sandbox's hosts. Without it the view stays off, with a warning |
| `STORAGE_PROXY_PORT` | no (4312) | Where the storage proxy listens; 0 turns it off, and the view with it |
| `STORAGE_PROXY_HOST` | no (`MODEL_PROXY_HOST`) | |

### The registry proxy

**Built 2026-11-28.** `src/registry_proxy.rs`: sandboxes on `internal` (no internet) install packages from npm (`registry.yarnpkg.com` included, for Yarn 1 lockfiles), PyPI, crates.io, the Go module proxy and RubyGems through a `CONNECT` proxy in the runner that opens tunnels to those hosts only, on 443, and never reads inside them ([contracts/agent-runs.md](../../contracts/agent-runs.md), "Registry proxy"). Each run and each dependency cache build gets its own token, in the proxy address's user info; the agent's process and a build's installs get `HTTPS_PROXY` and the other variables, with the runner's own hosts in `NO_PROXY`. A token opens at most 128 tunnels at once, and pnpm is told to download 16 packages at a time (`pnpm_config_network_concurrency`): from version 12 on, its own default opens over 100 tunnels for one large install. Hosts it refused go in the run's summary.

| Variable | Required | Meaning |
|---|---|---|
| `REGISTRY_PROXY_PORT` | no (4313) | Where it listens; 0 turns it off |
| `REGISTRY_PROXY_HOST` | no (`MODEL_PROXY_HOST`) | |
| `REGISTRY_PROXY_URL` | no (`MODEL_PROXY_URL`'s host on `REGISTRY_PROXY_PORT`) | The proxy as Docker sandboxes reach it, such as `http://models.otterflo.internal:4313` |
| `REGISTRY_PROXY_PUBLIC_URL` | no | On E2B: TLS in front of the proxy's port that passes the connection on as it is (a TCP proxy after TLS, such as nginx's `stream` module), `https`, port 443. It joins an internal sandbox's hosts. Without it internal E2B sandboxes reach no registry, and Claude Code isn't offered |

### People's cloud machines (`MACHINES=on`)

**Building (M1, 2026-11-28).** On E2B, a person who runs Claude Code on their own Claude plan gets a machine of their own per workspace, an E2B sandbox kept paused between runs, where they sign in to Claude themselves ([contracts/agent-runs.md](../../contracts/agent-runs.md), "A person's cloud machine"). The runner never reads or writes its Claude Code config folder (`/var/lib/otterflo-claude`).

- `src/machines.rs`: the machine records in Redis (`otterflo:runner:machines`), making, waking, pausing (the sweep) and forgetting machines, the API's control stream (`otterflo:machine-control`), the account probe (`claude auth status`), and a run's machine (`coding.rs` opens it before the harness and closes it after). Token-shaped text (`sk-ant-…`) is masked in a machine run's events, kept out of its save-back and refused in its pushes.
- `src/machine_box.rs`: a box per conversation (its own mount and process namespaces, home, `/tmp` and managed settings), and in each box one command namespace (`bwrap`, as the agent's user) that every command Claude Code runs joins through `/usr/local/libexec/otterflo-command` (`CLAUDE_CODE_SHELL_PREFIX`). The wrapper refuses to run a command when that namespace is gone.
- `src/machine_terminal.rs`: the sign-in terminal, `claude auth login --claudeai` in a pseudo-terminal, relayed to the API instance holding the person's stream, kept nowhere.
- `src/machine_network.rs`: on `internal`, the runner's public hosts and Anthropic's three (`api.anthropic.com`, `claude.ai`, `platform.claude.com`), pinned, again every 10 minutes.

| Variable | Required | Meaning |
|---|---|---|
| `MACHINES` | no (`off`) | `on` offers machines; needs `SANDBOX_PROVIDER=e2b` |
| `MACHINE_IDLE_SECONDS` | no (120) | Paused after this long with no run and no terminal, 10 to 86400 |
| `MACHINE_RETENTION_DAYS` | no (30) | Forgotten, with a sign-out first, after this many days unused, 1 to 3650. Set it the same as the API's |
| `MACHINE_RUNS` | no (2) | Runs at once on one machine, 1 to 8 |
| `MACHINE_MEMORY_MB` | no (the template's) | A machine's memory; 0 keeps the template's |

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
| `GIT_PROXY_PORT` | no (4311) | The git proxy's port, for task runs' repos (`contracts/agent-runs.md`, "Git proxy"). 0 turns it off: runs with repos then fail, saying so |
| `GIT_PROXY_HOST` | no (`MODEL_PROXY_HOST`) | Where the git proxy listens |
| `GIT_PROXY_URL` | no (`MODEL_PROXY_URL`'s host on `GIT_PROXY_PORT`) | The git proxy as sandboxes reach it, such as `http://models.otterflo.internal:4311`: the runner's container, which sandboxes reach as the model proxy's host. Not on E2B, whose sandboxes reach it at `GIT_PROXY_PUBLIC_URL` (443 only); without that the proxy is off there |
| `GIT_MIRROR_DIR` | no (a folder in the temp dir) | Where the runner keeps its mirrors of repos, one per workspace and repo. A cache: removing it costs a fetch |
| `HELPERS_YIELD_SECONDS` | no (60) | The working time a lead's turn may go on after `wait_for_helpers` told it to end its turn, 1 to 3600 ([contracts/agent-swarms.md](../../contracts/agent-swarms.md), "Waiting and waking") |
| `SESSION_IDLE_SECONDS` | no (120) | A session's sandbox with no run for this long is paused, 0 to 86400. 0 pauses it as soon as its run ends |
| `SESSION_TTL_HOURS` | no (24) | A session unused for this long ends and its sandbox is removed, 1 to 720. Keep it the same as the API's |
| `SESSION_WARM_POOL` | no (0) | Paused, empty sandboxes kept ready per agent image, 0 to 20, so a new session needn't make one |
| `SESSION_MAX_PAUSED` | no (20) | Docker only: most paused session sandboxes this runner keeps, 0 (no limit) to 10000. Past it, the least recently used are saved and removed; their sessions start in new sandboxes next time |
| `SESSION_PAUSED_MEMORY_MB` | no (0: no limit) | Docker only: most memory its paused sandboxes hold together, in MiB, as Docker measures each as it pauses. E2B keeps paused sandboxes on its own machines, so neither limit applies there |
| `DEP_CACHE` | no (`on`) | `off`: no dependency caches and no builds of them ([contracts/agent-runs.md](../../contracts/agent-runs.md), "Dependency caches") |
| `DEP_CACHE_KEEP` | no (3) | Ready caches kept per workspace and repo, 1 to 50 |
| `DEP_CACHE_BUILDS` | no (1) | Cache builds at once on this runner, 1 to 8. On E2B each is a running sandbox |
| `DEP_CACHE_BUILD_TIMEOUT_SECONDS` | no (900) | The longest a build's installs take, 60 to 7200 |
| `DEP_CACHE_MAX_MB` | no (768 on Docker, 4096 on E2B) | The largest cache kept. On Docker a run copies its cache into the workdir's 1 GiB tmpfs |
| `DEP_CACHE_RETRY_SECONDS` | no (3600) | How long a failed build waits before its key is built again |
| `RUST_LOG` | no (`info,otterflo_runner=debug`) | Log filter |

The sandbox images: `make sandbox-image` (OpenCode), `make sandbox-image-claude-code` and `make sandbox-image-agent` (the built-in agent). The runner offers a coding agent once its image is on the machine; a built-in run without its image fails, saying the image is not on this machine. It reads their versions from `sandbox/versions.ts` when it is built (`build.rs`), so a version bump there is picked up on the next build.

## Tests

```sh
cargo test -p otterflo-runner
```

runs the unit tests, with fakes for Docker, the API, storage and the models. These need Docker and call no model:

```sh
OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test docker
```

Claude Code's own subagents ([contracts/agent-swarms.md](../../contracts/agent-swarms.md), "An agent's own subagents inside one run", the check) run in its image (`make sandbox-image-claude-code`) against a scripted model started in the same sandbox: with the runner's managed settings `Agent`, `Workflow`, `SendMessage` and `EnterWorktree` are refused (in a git repo, where `EnterWorktree` makes a worktree once the deny is lifted); with `Agent` allowed and the later settings, a managed deny holds inside the subagent, and it prints what it found, such as whether the turn waited for the subagent:

```sh
OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test claude_subagents -- --nocapture
```

and, against the development `demo-db`:

```sh
OTTERFLO_SOURCES_PG=1 cargo test -p otterflo-runner --test sources_postgres
```

The E2B spike is opt-in too, and costs a little E2B time (it needs `E2B_API_KEY` in the root `.env` and the templates):

```sh
OTTERFLO_RUNNER_E2B=1 cargo test -p otterflo-runner --test e2b_spike -- --nocapture --test-threads=1
```

It prints `SPIKE` lines: how long a sandbox takes to make from each template; whether FUSE mounts in a sandbox, as root and as a system user, for the agent's user to read (`scripts/e2b-fuse-hello`, fuser's hello example, built in the sandbox); pause and resume times at 2, 4 and 8 GB with this repository's packages installed and a process holding memory; whether a sandbox can be limited to two hosts; a burst of 10 creates, then how many run at once (up to `E2B_SPIKE_MAX_CONCURRENT`, 30); and how long Claude Code's install at sandbox start takes (it reaches npm). `scripts/e2b-spike.sh` runs it all from the host: it builds the templates, runs the tests, then opens two temporary cloudflared quick tunnels (development only) to the model proxy and the MCP gateway, runs OpenCode on a task in an E2B sandbox through them (`SMOKE_SANDBOX=e2b` with the smoke test), puts the runner back on Docker, and closes the tunnels, saying what was exposed and for how long.

The workspace view's and the registry proxy's live test is opt-in the same way (`E2B_API_KEY` in the root `.env`, the OpenCode template built): `scripts/e2b-view.sh` opens two temporary cloudflared quick tunnels (development only), one to the storage proxy the test starts on port 4312 in the runner's container and a TCP one to the registry proxy it starts on port 4314, and runs `tests/e2b_view.rs` there against the dev stack. The sandbox is the product's OpenCode template, on `internal`. The test mounts the view the way a `WORKSPACE_VIEW=fuse` run does, checks reads are lazy (the daemon's counters), reads a file outside the task's folder as the agent's user, writes one inside it, saves back, checks the read reaches `run_roots`, and checks the agent's user can neither unmount the view nor signal its daemon. Then, with the tunnel's client in the sandbox standing in for the TLS that fronts the registry proxy in production, npm, pip, uv, Cargo and Corepack install through the proxy, while `curl https://example.com` fails through it and around it. It prints `VIEW` lines, removes its sandbox, and the script closes the tunnels, saying what was exposed and for how long.

`tests/docker.rs` checks the registry proxy on Docker too (`OTTERFLO_RUNNER_DOCKER=1`, the OpenCode image): installs on an `internal` network through it, and through TLS in front of it with an `https://` proxy address, as on E2B.

Dependency caches, with real sandboxes (they reach npm's registry; no model is called):

```sh
OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test dep_cache -- --nocapture --test-threads=1
OTTERFLO_RUNNER_E2B=1 cargo test -p otterflo-runner --test dep_cache -- --nocapture --test-threads=1
```

On Docker, a small Node repo in the OpenCode image and a small Rust repo in `otterflo-rust-dev:local` each get a first run that starts at once and queues a cache build, then a second run that starts from the cache. On E2B it builds one cache template from the Node repo, starts sandboxes from it, then deletes the template and its sandboxes. `DEP_CACHE_MEDIUM=1` and `DEP_CACHE_LARGE=1` use heavier Node repos (the large one's lockfile is resolved when it runs, from versions at least 30 days old). Each prints `DEPCACHE` lines: the time to ready with and without the cache.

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
- `coding.rs`: one run, coding or built-in, from context to the last event, or to its park. `segment.rs`: its budget, approvals, holds and stop reasons. `turns.rs`: a lead's and a helper's turns (`turn-ended`, `yield`, `steer`) and what a woken lead carries on from.
- `acp.rs`, `agents.rs`, `harness.rs`: the agents over ACP, their config files, and the run in a sandbox.
- `sessions.rs`: sessions' sandboxes (reuse, pause, sweeps, the warm pool) and refreshing a session's copy of its folder.
- `dep_cache.rs`: dependency caches for runs' repos: lockfiles and setup files read from the mirrors, cache builds (Docker volumes, E2B snapshots), and restoring a ready one before the agent starts. A run never waits for an install.
- `docker.rs`, `sandbox.rs`: sandboxes and their networks through the Docker Engine API.
- `e2b.rs`, `e2b_templates.rs`, `backend.rs`: sandboxes on E2B, the agents' E2B templates, and which provider a server runner uses.
- `proxy.rs`, `prices.rs`, `endpoints.rs`: the model proxy, its prices and private endpoints. Its request allowlist, routes, header rules, token counting, price table and pricing arithmetic are in `crates/otterflo-model-proxy` (MIT), which Otterflo Cloud's model gateway shares; the table itself is `packages/model-prices/prices.json`.
- `workspace.rs`, `storage.rs`: files in and out of the sandbox, as versions. `workspace_view.rs`, `storage_proxy.rs`: the workspace view instead (`WORKSPACE_VIEW=fuse`), and its storage proxy. `registry_proxy.rs`: package installs from sandboxes without the internet.
- `sources/`: data sources. `postgres.rs` the connector, `checker.rs` the read-only and masking check, `mask.rs` the masks, `errors.rs` value-free errors, `protocol.rs` the sealed requests over Redis.
- `api.rs`, `protocol.rs`, `events.rs`, `text.rs`, `rules.rs`, `titles.rs`, `config.rs`: the API client, the wire formats, event text and the run's tool rules.
- `remote/`: remote mode. `mod.rs` the work poll, claims, heartbeats and restarts; `client.rs` the channel and each run's lease; `store.rs` the record file; `relay.rs` the MCP relay; `sources.rs` the sources file.
