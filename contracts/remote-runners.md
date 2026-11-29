# Remote runners

**Status: built (2026-11-24), backend and runner; web screens 2026-11-25** (Settings › Runners, the "where" picker, a run's waiting and ended states, Postgres from a runner). Owners and admins manage runners; members don't see them, and only owners and admins send runs to them. The architecture is in `docs/architecture.md`, "Runners". **A person's own Mac** (a runner token for one person, W119 and D19): built 2026-11-27, "A person's Mac" below.

A remote runner is the same Rust program as the deployment's runners (`apps/runner`), started in remote mode (`otterflo-runner remote`) on a customer's own server or Mac. It dials out to the API over HTTPS with a token for one workspace, runs the runs sent to it in sandboxes on that machine, and serves the workspace's data sources whose credentials live only there. It never accepts a connection.

The rule above everything else: **a remote runner is not trusted.** It only ever sees the runs sent to it and the data for them, and every call it makes for a run carries a credential for that run alone.

## Tokens

| Token | Prefix | What it opens | Stored |
|---|---|---|---|
| Runner token | `ofrn_` | The runner's channel: heartbeats, the work poll, claims, source replies. Nothing of any run | SHA-256 only, with its first 12 characters (`tokenStart`) to tell tokens apart |
| Run lease | `ofrl_` | One run's calls: its context, events, storage tokens, approval expiry, slices, and (with the run's MCP token) the MCP relay | SHA-256 only. Minted once, when the runner claims the run |
| Run token (MCP) | `ofr_` | The MCP server, as today (`contracts/agent-runs.md`, "Runner protocol") | Not stored (HMAC-signed) |

- Each is `<prefix>` plus 43 characters of base64url (32 random bytes). They are shown once: a runner token in the answer that creates it, a lease in the claim's answer.
- A runner token is scoped to one workspace. It stops working when the runner is revoked.
- A lease works until its run's last event is stored (a stopped run's runner still ends it with the lease) and while its runner isn't revoked, for that run's paths only. Another run's id with it answers `404`; after the last event its calls answer `409`.
- None of them is a workspace API key: the REST API (`/v1/…` outside `/v1/runner`) refuses them as it refuses any unknown bearer token (`401`).

## Managing runners

Owners and admins; members get `403`.

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/runners` | | `200` Runner[], by name. Revoked runners are left out |
| `POST /v1/workspaces/:id/runners` | `{ name }` | `201` Runner plus `token`: the runner token, shown this once. `409` for a name in use; `400` past 50 runners |
| `PATCH /v1/runners/:runnerId` | `{ name }` | `200` Runner |
| `DELETE /v1/runners/:runnerId` | | `204`. Revokes it: see "Revoking" |

Runner:

| Field | Notes |
|---|---|
| `id`, `workspaceId` | |
| `name` | 1 to 60 characters, unique among the workspace's runners regardless of case |
| `tokenStart` | `ofrn_` and the next 7 characters |
| `status` | `online` (a heartbeat or a poll in the last 60 seconds) or `offline` |
| `lastSeenAt` | Or null before it first connected |
| `version` | The runner's version, from its heartbeat, or null |
| `serves` | From its last heartbeat: `{ agents: string[], models: string[], sandbox: boolean, sources: [{ id, name }] }`. `agents` are harness ids whose image is on the machine (`otterflo` for the built-in agent); `models` are the model providers it has keys or an address for; `sources` are the workspace's sources it serves that it has settings for |
| `activeRuns` | Its runs that are queued, running or waiting for an approval |
| `createdBy` | `{ userId, name }` or null |
| `createdAt` | |

## The channel

Every call here sends `Authorization: Bearer ofrn_…` and is answered `401` once the token is revoked or unknown. All of it is under `/v1/runner`, on the API's public host: a remote runner never reaches `/internal`.

| Method and path | Body | Returns |
|---|---|---|
| `POST /v1/runner/heartbeat` | `{ version, agents, models, sandbox, sources, runs }` | `200` `{ runner: { id, name, workspaceId }, heartbeatSeconds: 15 }`. `runs` lists the run ids it holds now (working on them, or on its record) |
| `GET /v1/runner/work?wait=&after=&runs=` | | `200` `{ cursor, items }`, as soon as there is work, or after `wait` seconds (0 to 30, default 25) with none |
| `POST /v1/runner/runs/:runId/claim` | | `200` `{ runId, lease }`. `404` for a run that isn't this runner's; `409` once it was claimed, stopped or ended |
| `POST /v1/runner/source-requests/:requestId/reply` | the reply (below) | `204`. `404` for a request this runner wasn't sent or that expired |

- **Heartbeats** every 15 seconds. A heartbeat or a poll makes the runner `online` for 60 seconds.
- **The work poll** answers items, oldest first:
  - `{ type: "run", runId }`: a queued run sent to this runner that no runner claimed. Every poll lists them all again until they are claimed, so `runs=0` leaves them out (a runner at its concurrency asks with it).
  - `{ type: "source", request }`: a data source request ("Sources on a runner").
  - `{ type: "control", control }`: `{ runId, type: "stop" | "resume" | "hold" | "release", approvalId?, decision?, message?, by? }`, as on `otterflo:run-control` (`contracts/agent-runs.md`, "Runner protocol"), for this runner's runs only.
  - `{ type: "session", session: { id, action: "end", reason } }`: a session of this server's that the API ended (`contracts/run-locations.md`, "Sessions on a server"). A poll without `after` also lists the ones that ended in the last day.

  `cursor` goes back as `after` on the next poll. Without `after`, a poll starts from now. Source requests and control messages wait for the runner for a day at most; a source request past its `expiresAt` is dropped by the runner.
- **Claims** happen once. A claim sets the run's `claimedAt` (from then on a stop goes to the runner, as for server runners) and mints its lease. A lease that never reached the runner leaves the run claimed but not held: the next heartbeat, 30 seconds on, ends it ("Lost runs").

## A run on a remote runner

The run's calls are the server runners' internal calls (`contracts/agent-runs.md`, "Runner protocol") at public paths, with `Authorization: Bearer ofrl_…`:

| Remote runner | Server runner |
|---|---|
| `GET /v1/runner/runs/:runId/context` | `GET /internal/runs/:runId/context` |
| `POST /v1/runner/runs/:runId/events` `{ events: [{ seq, type, data }] }` (at most 100, in order) → `202` `{ accepted, duplicates, lastSeq }` | `XADD otterflo:run-events` |
| `POST /v1/runner/runs/:runId/storage-token` | `POST /internal/runs/:runId/storage-token` |
| `POST /v1/runner/runs/:runId/approvals/:approvalId/expire` | the same under `/internal/runs` |
| `POST /v1/runner/runs/:runId/spend/borrow` | the same under `/internal/runs` |
| Control items in the work poll | `otterflo:run-control` |
| `POST` and `DELETE /v1/runner/mcp`, with the run's MCP token and `Otterflo-Run-Lease: ofrl_…` | `/internal/mcp` through the sandbox gateway |

The answers are the same, with these differences:

- **The context has no model key.** `model.apiKey`, `model.baseUrl` and `model.providerId` are null and `model.keyUnreadable` false, whatever the workspace saved: the runner calls models with its own keys ("Models"). `mcp.url` is `<API_PUBLIC_URL>/v1/runner/mcp`, `storageUrl` is `STORAGE_PUBLIC_URL`.
- **A session only on a server that keeps them.** The context's `session` is null (one sandbox per run), unless the runner is a server whose heartbeat says `sessions: true` (`contracts/run-locations.md`, "Sessions on a server"). `repos` and `secrets` are a server's as "Repos on a server" and "Secrets on a server" there say, and `[]` on a Mac.
- **Storage tokens are narrower,** unless the runner mounts the workspace view: a task run's token covers its folder's share root only, and a chat run gets none (`400`). A server whose heartbeat says `view: true` gets a server runner's, chat runs included (`contracts/run-locations.md`, "The workspace's files there"), which lists and reads every root its person can open (`contracts/access-token.md`, "Run tokens").
- **Event numbers.** The runner numbers each run's events, 1, 2, 3…, as `seq`, going up within a batch, and sends an event again with the same number when it didn't get an answer. The API stores each number once, in one step with its check (a Redis script over the run's numbers and its stream):
  - the same number with the same event (type and data) is taken and ignored: `duplicates` counts it;
  - the same number with another event, or a new number at or below the run's last, refuses the whole batch: `409` with `reason: "seq"`, `seq` and `lastSeq`, and nothing of it is stored. A runner that restarted counts from 1 again, so it goes on after `lastSeq`;
  - an event without a whole `seq` above the one before it is `400`.
  Server runners need no numbers: they retry only a run's last event, and the API stores nothing after a run's last event, so nothing is stored twice.
- **Events.** A remote runner sends `run.started`, `message.delta`, `message.completed`, `step.started`, `step.finished`, `approval.requested`, `run.finished` and `run.failed`; any other type is `400`, and the batch is refused whole. The API, not the runner, writes `approval.resolved`, `run.stopped` and `post.created`. Before the events join the run's stream:
  - `step.started` loses `input`, so each step counts as using every folder the run's person can open (`contracts/chat-sharing.md`, "Hidden parts"): a runner can't narrow what a shared chat hides.
  - `approval.requested` is the runner's own card (`source: "worker"`): it can't stand in for a card the MCP server holds.
  - `run.finished` and `run.failed` keep only the `changedFiles` and `conflicts` inside a task run's folder, and none for a chat run.
  - The rest is cleaned as every runner's events are (`apps/api/src/runs/lib/run-event-data.ts`). `usage` is recorded as reported: it settles the run's slices as a server runner's does.
  - Once the run's last event is stored, `409`.
- **The MCP relay.** Sandboxes on a remote runner reach the runner's model proxy and nothing else: the proxy also answers `/mcp` and relays it to `/v1/runner/mcp` with the run's lease. The API takes a run token there only with a lease for the same run, from the runner the run was sent to (`403` otherwise), and refuses API keys there (`403`). Run tokens still get `403` on the public `/mcp`.

## Rate limits

Each runner may make, in a minute (fixed windows, counted in Redis): 30 heartbeats, 120 work polls, 60 claims, 600 source replies, 600 session calls (a server's state reports and eviction tokens), and 3,000 calls with its runs' leases (context, events, storage tokens, approval expiry and slices, all its runs together). Past one, `429` `rate_limited` until the next minute; the runner backs off and tries again (it counts `429` like an API that is down). The MCP relay's calls count against the run token's own limit (600 a minute, `contracts/agent-runs.md`). While Redis can't count, calls go through uncounted.

## Where a run goes

A run names a runner with `where: "runner:<runnerId>"`. Its `sandbox` is then `{ kind: "runner", runnerId }`.

| Start | Field |
|---|---|
| `POST /v1/tasks/:taskId/runs` | `where`: `docker`, `runner`, `desktop`, `hosted` as before, or `runner:<id>` |
| `POST /v1/chats/:chatId/messages` | `agent.where`: `runner:<id>`, for that message's run. The chat keeps the agent, not where |
| `POST` and `PATCH /v1/workspaces/:id/routines` | `agent.where`: `runner:<id>`, kept with the routine's agent and used by each firing |

The built-in agent may run on a named runner too (its image on that machine); it still takes no other `where`.

**Owners and admins only.** A run that names a runner is refused for a member with `403` `forbidden`, "Only owners and admins can send runs to a runner.", before anything about the runner is looked up, so a member learns nothing about which runners exist. The role is that of the person the run acts for: the person starting a task run or sending the message, and for a routine its owner, both when the routine is saved (`POST` and `PATCH` that leave it on a runner) and at each firing, with the owner's role then. An owner or admin made a member keeps their routines, but their firings on a runner fail to start (`failed_to_start`, with the message) until the routine goes back to the deployment's runners (`agent.where: null`).

Then, checked at start, before anything is saved (`400` with the message):

1. The runner is in the run's workspace and not revoked: "There is no runner <id> in this workspace."
2. It has connected at least once: "The runner <name> hasn't connected yet, so Otterflo doesn't know what it can run. Start it with its token first."
3. Its last heartbeat lists the agent's harness: "<agent> can't run on the runner <name>: its image isn't on that machine." The agent must also be verified in the registry, as on server runners; Otterflo's own runners need not have it.
4. Its last heartbeat lists the run's model provider (unless the agent uses the person's own sign-in, `personalSignIn`):
   - when the workspace has no model provider for the model, the model is one of the deployment's included models: "<model> is one of this deployment's included models, which run only on its own runners. Pick a model the runner <name> has a key for (<providers>)."
   - otherwise: "The runner <name> has no <Provider> key. Add it to the runner's settings, or pick a model it has a key for (<providers>)."

An offline runner still takes runs: they wait for it ("Offline"). A default runner for a workspace or a team comes later.

## Models

- The API never sends a model key to a remote runner: not the workspace's, never the deployment's. The runner calls models with keys or local endpoints set on its machine (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `MISTRAL_API_KEY`, `GOOGLE_API_KEY`, `OPENAI_COMPATIBLE_URL` with `OPENAI_COMPATIBLE_API_KEY`), and reports which providers it has as `models`. A coding agent's own sign-in on that machine (`personalSignIn`) needs none.
- Its model proxy works as on any runner: no key enters a sandbox, calls are counted, priced with its table and the context's `model.prices`, and held to `maxCostCents`.
- **Budgets still apply.** The proxy borrows the run's money in slices over HTTPS (`/v1/runner/runs/:runId/spend/borrow`) when the context's `spend` says so, and the run's last event settles it with the usage the runner reports. A remote runner calls models on its owner's keys, so what it reports is recorded as reported.

## Offline

| When | What happens |
|---|---|
| No heartbeat or poll for 60 seconds | The runner shows `offline` |
| A queued run for it waited 10 minutes unclaimed | `run.failed`: "The runner <name> is offline." when it is offline then; "The runner <name> didn't pick up this run within 10 minutes." when it is online (busy) |
| A run it claimed, while it has been offline 10 minutes | `run.failed`: "The runner <name> is offline." |
| A source request for it while it is offline | `503`: "The runner <name> is offline, so <source> can't be read." |

The API checks every 15 seconds; one instance at a time does it (a Redis lock).

## Restarts

- The runner keeps a record of the runs it holds in its data folder (`runs.json`, readable by its user only): the same record server runners keep in Redis, plus each run's lease, so it can end them after a restart.
- **Stopped on purpose** (a restart, `docker stop`, SIGTERM): it ends the runs it is working on before it exits, as server runners do on a deploy, with `run.failed`, "The runner stopped while <agent> was working on this run. It can't pick up where it left off yet, so start the run again.", followed by " The file it changed was saved." or " The <n> files it changed were saved." when it saved some (`interrupted_message` in `apps/runner/src/records.rs`). Server runners end runs with the same sentence, so a client reads it as the runner's doing only for a run whose `sandbox` names a remote runner.
- After a restart it ends each recorded run with `run.failed`, "The runner restarted while <agent> was working on this run. Start the run again.", and removes the sandboxes it left behind. Picking a run back up in its sandbox isn't possible yet: an ACP agent's connection ends with the process that held it. A run whose sandbox could be reattached would carry on instead, and no harness can today.
- **Lost runs.** A heartbeat that doesn't list a run the runner claimed more than 30 seconds earlier ends it the same way ("The runner <name> restarted or lost this run. Start the run again."), so a runner whose record was lost, or whose claim answer never arrived, leaves nothing hanging.

## Revoking

`DELETE /v1/runners/:runnerId`:

- its token stops working at once, and a poll waiting on it answers `401`;
- its open runs end: queued and running alike get `run.failed`, "The runner <name> was removed, so this run ended.", their leases stop working, and so do their MCP tokens (the run ended);
- sources it served stay, `unreachable` until an owner or admin gives them another runner (`PATCH /v1/plugins/databases/:databaseId { runnerId }`) or a connection.

## Sources on a runner

A data source can be served by a runner instead of the deployment (`contracts/data-sources.md`):

- `POST /v1/workspaces/:id/plugins/databases` with `runnerId` and no `connection`; `PATCH /v1/plugins/databases/:databaseId` with `runnerId` (a runner, or `null` together with a `connection`). The API then stores no connection: the source shows `connection: null` and `runner: { id, name, status }`. Changing it sets the source back to `untested`.
- The runner keeps each source's settings in its sources file, by source id: `{ "sources": { "<id>": { "host", "port", "database", "user", "password" | "passwordEnv", "sslMode" } } }`. `passwordEnv` names an environment variable that holds the password. The file is read for every request, so edits apply at once.
- The API sends the source's test, introspect and query requests to that runner only, as `source` items in its work poll, and waits for its reply as it waits for server runners' (25 seconds for a query, 30 for a test). The request is today's without `connection`; the runner fills it in from its file and refuses a source it has no settings for (`unreachable`: "This runner has no settings for the source <id>. Add it to its sources file.").
- **The login role.** The API doesn't know the login the runner uses: the setup script (`GET /v1/plugins/databases/:databaseId/setup-script`) names `otterflo_reader`. Use that login in the runner's sources file, or edit the script's role names before running it.
- The asker's levels still come from the API, and both masking layers run in the runner as today: the column check (b) and, under `enforcement: "database"`, the audience's role and views (a).
- In Redis the request and the reply stay sealed with the key derived from `AGENTS_SERVICE_TOKEN`, as for server runners: the API instance that answers the poll opens the request, and the one that takes the reply seals it. Between the API and the runner they travel over HTTPS with the runner token.
- Server runners never get a runner's sources' requests, and a remote runner never gets another source's.

## The runner in remote mode

`otterflo-runner remote` (`apps/runner/README.md`, "Remote mode"). It needs no Redis, no `AGENTS_SERVICE_TOKEN` and no MCP gateway:

| Variable | Meaning |
|---|---|
| `OTTERFLO_API_URL` | The API's public address, such as `https://api.otterflo.example` |
| `OTTERFLO_RUNNER_TOKEN` | Its runner token (`ofrn_…`) |
| `RUNNER_DATA_DIR` | Where it keeps `runs.json` and, unless `RUNNER_SOURCES_FILE` says otherwise, `sources.json`. Default `~/.otterflo-runner` |
| Model keys | As in "Models" |
| Sandboxes | `DOCKER_HOST`, `SANDBOX_NETWORK=per-run` (this runner is the only container attached to each sandbox's network), `SANDBOX_SUBNETS`, `SANDBOX_EGRESS`, `MODEL_PROXY_*`, `RUNNER_CONCURRENCY`, as for server runners |

## Guards

| Guard | Where |
|---|---|
| Runner tokens and leases are stored as SHA-256 only and compared by hash | `apps/api/src/runners` |
| A runner token works for its own workspace's channel only, and not once revoked | `RunnerAuthGuard` |
| A server runner never gets a remote runner's run (not on `otterflo:runs`; `/internal/runs/:runId/context` answers `404`), nor a remote runner a server runner's | `RunsService.enqueue`, `RunsService.context` |
| Events are stored once by their number; a clash is refused whole | `RemoteRunEventsService` |
| Each runner's calls are capped per minute (`429`) | `RunnersService.limit`, `RunLeaseGuard` |
| Runner calls are `@Public()`: no session or API key works on them, and their tokens work nowhere else | the guards, `apiKeyFromHeaders` |
| A lease works for its own run only, until the run's last event is stored, and not once its runner is revoked | `RunLeaseGuard` |
| Claims: only runs sent to this runner, queued and unclaimed, once | `RunnersService.claim` |
| The work poll lists only this runner's runs, control messages and source requests | `RunnerChannelService` |
| The context sends no model key, provider id or base URL to a remote runner | `RunsService.context(…, { remote: true })` |
| Events: the runner's own types only; no step `input`; cards are the runner's own; changed files inside the run's folder | `apps/api/src/runs/lib/remote-events.ts` |
| The MCP relay path takes a run token only with its own run's lease; the public `/mcp` still refuses run tokens | `McpController` |
| Source replies only for requests sent to this runner, and only once | `RunnerChannelService.reply` |
| Starts to a runner: owners and admins only (`403` for a member, the routine's owner for its saves and firings), then in the workspace, not revoked, connected, has the agent and the model provider | `RunnerTargetsService.runner`, from `RunsService.prepare` and `RoutinesService.agentFor` |
| Server runners' queue sweep leaves runner runs to the runners' sweep | `RunEventsConsumer.sweepQueued` |
| A Mac takes only its own person's task and chat runs, never a routine's (`403`), and only the agents a Mac runs (`MAC_AGENTS`: Claude Code and Codex) that its heartbeat lists; a Mac is never a workspace runner (`runner:<id>`, sources) | `RunnerTargetsService.mac`, `requireMacAgent`, `RunnersService.inWorkspace`, `RoutinesService.agentFor` |
| A Mac's token works only while its person is a member of its workspace | `RunnersService.authenticate` |
| Only its person lists, creates, renames and turns off a Mac; owners and admins don't see it | `RunnersService.listMine`, `createMine`, `managed` |
| A Mac's run charges nothing: no money, no budgets, `costCents` stored as 0 | `RunsService.prepare`, `remoteEventData` |

## A person's Mac

**Built 2026-11-27** (W119 and D19 on the "Web app · Repos, secrets and your Mac" page, approved 2026-11-27); **more than one agent, Codex the second, built 2026-11-28** (stream MX, the founder's "codex yes"); **Antigravity, for chats only, added 2026-11-28 (stream AG)**, the way T3 Code runs it, with the guardrails below. A person can send a task or a chat run they start to **their own Mac**, where the Otterflo app runs it with **their own agent, signed in on their own plan**: Claude Code on their Claude plan, Codex on their ChatGPT plan (or their own OpenAI API key), or Antigravity (Google's `agy acp`) on their Google plan for chats they type, in the workspace on that Mac (a workspace folder or the drive). The desktop side is in `contracts/desktop.md`, "Run my tasks on this Mac".

The rule above everything else here, an approved default and Anthropic's and OpenAI's terms both: **only tasks and chats the person starts themselves run on their Mac.** Never a routine's run, never a run someone else starts, never a run started for a teammate. Otterflo never touches the person's Claude, ChatGPT or Google login or tokens: the app starts their own, unmodified `claude`, `codex` or `agy`, which talks to Anthropic, OpenAI or Google directly. No account is pooled or switched to. Antigravity is narrower still (Google's FAQ says wrapping `agy` in third-party apps isn't supported on consumer plans): only **chats the person types themselves**, signed in, never a task run.

**The agents a Mac runs** (`MAC_AGENTS`, `apps/api/src/runners/lib/runner-types.ts`):

| Harness | Agent | The run's model | Its plan, as clients say it | Runs |
|---|---|---|---|---|
| `claude-code` | Claude Code | `{ provider: "anthropic", id: "default" }` | "Your Claude plan" | Tasks and chats |
| `codex` | Codex | `{ provider: "openai", id: "default" }` | "Your ChatGPT plan"; "Your OpenAI API key" when the Mac's heartbeat says `method: "apiKey"` | Tasks and chats |
| `antigravity` | Antigravity | `{ provider: "google", id: "default" }` | "Your Google plan" | Chats you type only |

An agent added here is one row: its harness, model provider, plan words (`plan`, and `planByMethod` by the sign-in method its heartbeat reports), the kinds of runs it takes (an agent for chats only refuses any other start, "Where a run goes" check 0), `mcpHoldSeconds` (the longest the MCP server holds its run's call under Ask) and `cloud: false` (never finishes in Otterflo cloud). Each agent's own entry in the registry decides nothing here: Codex and Antigravity aren't verified for Otterflo cloud, and still run on a Mac. **The cloud and the shared runners never run Antigravity on a personal sign-in**: its registry entry is unverified, no workspace key serves it, and its Mac row's `cloud: false` refuses "Finish in Otterflo cloud" whatever the registry says (added 2026-11-28, stream AG).

**Its cloud counterpart** (decided 2026-11-28, proven on E2B; the runner's part built, the API's and the web app's not yet): a person's **cloud machine**, an E2B sandbox of their own where they sign in to Claude themselves, takes the same runs under the same rules (`where: "machine"`, `contracts/agent-runs.md`, "A person's cloud machine"). It is no runner: the server's own runners drive it, and it never appears in `GET /v1/workspaces/:id/runners/mine`.

### A personal runner

A Mac is a runner row with a person (`runners.personal_user_id`): the same token (`ofrn_…`), channel, claims, leases and run calls as any remote runner, with these differences.

| | A workspace runner | A person's Mac |
|---|---|---|
| Who manages it | Owners and admins | Its person only. Owners and admins don't list it, and get `404` on it |
| Who sends runs to it | Owners and admins, and routines of owners and admins | Its person, for task and chat runs they start themselves. Never a routine |
| Where it is named | `where: "runner:<id>"` | `where: "mac:<id>"`. `runner:<id>` naming a Mac answers as for any id that isn't a workspace runner (`400`, "There is no runner …") |
| Agents | What its images hold | The person's own Claude Code, Codex or Antigravity, those its heartbeat lists |
| Models and money | Its own keys; budgets and slices apply | The person's own plan (Claude, ChatGPT or Google) or own OpenAI API key: no model key from Otterflo, no model proxy, no budgets, no slices. The run charges the workspace nothing |
| Sandbox | Docker, one per run | None: the person's own machine ("No sandbox", `contracts/desktop.md`) |
| Sources | The ones it has settings for | None. A source can't name it (`400`, as for an unknown runner) |
| Offline | Its runs end after 10 minutes | Its runs wait up to a day ("When the Mac is away") |
| Its token | Until revoked | Until turned off, or until its person leaves the workspace (`401`) |

Managing your Macs, signed in (a browser or desktop session). An API key or a run token answers `403`: "Turn on Run my tasks on this Mac in the Otterflo app on that Mac."

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/runners/mine` | | `200` Runner[]: the caller's own Macs in the workspace, by name. Any member |
| `POST /v1/workspaces/:id/runners/mine` | `{ name }`: the Mac's name, as the app's device name ("Alex's MacBook Pro"), 1 to 60 characters | `201` Runner plus `token`, shown this once. A Mac of the caller's with the same name (regardless of case) is turned off first, as `DELETE` does: the app on a Mac that was set up again replaces its old token. `400` past 10 Macs a person in a workspace |
| `PATCH /v1/runners/:runnerId` | `{ name?, whenAway? }` | `200` Runner. Its person only (`404` for anyone else). `whenAway` on a workspace runner is `400` |
| `DELETE /v1/runners/:runnerId` | | `204`. Turns it off: as "Revoking", with the message below. Its person only |

Runner gains four fields (null on a workspace runner):

| Field | Notes |
|---|---|
| `person` | `{ userId, name }`: whose Mac it is |
| `whenAway` | `ask` (the default) or `wait`: D19's "If this Mac sleeps". `ask`: the person's waiting run offers "Finish in Otterflo cloud" (W119); `wait`: it only waits. It changes nothing in the API's own handling |
| `accounts` | `{ "<harness>": { version, plan, email, method } }` from the Mac's last heartbeat (added 2026-11-28), one entry for each agent its `agents` lists, each field a string or null: the CLI's version, and the plan, email and sign-in method its own CLI reports (`claude auth status`: "Max", "alex@acme.example", `claude.ai`; Codex's `account/read`: "Plus", "alex@acme.example", `chatgpt` or `apiKey`; Antigravity: `{ version, plan: null, email: null, method: "oauth-personal" }`). Never a token, never a credential. Shown as "Your own Claude Code · Max plan · alex@acme.example", "Your own Codex · Plus plan · alex@acme.example", or "Your own Codex · OpenAI API key" (W119) |
| `claudeCode` | Deprecated: `accounts["claude-code"]` without `method`, or null. Kept for web builds from before 2026-11-28 |

- The heartbeat takes `accounts: { "<harness>": { version?, plan?, email?, method? } }` beside the usual fields; a workspace runner's is ignored. Only the harnesses of `MAC_AGENTS` are kept, each only while `agents` lists it. `version` is a version (`^[\w.+-]{1,40}$`), `plan` at most 40 letters, digits, spaces, dots, dashes and underscores, `email` an address of at most 254 characters, `method` at most 40 letters, digits, dots, dashes and underscores; anything else is left out. The older `claudeCode: { version?, plan?, email? }` still works: it stands for `accounts["claude-code"]` when `accounts` has none (an app from before 2026-11-28). A Mac sends `agents: ["claude-code", "codex", "antigravity"]` (each one whose CLI and ACP adapter the app finds there), `models: []`, `sandbox: false` and `sources: []`; the API keeps only `MAC_AGENTS`' harnesses in `agents`, and ignores a Mac's `models`, `sandbox` and `sources`.
- Workspace runners' limit (50) doesn't count Macs, and `GET /v1/workspaces/:id/runners` leaves them out. Names are unique among a person's Macs in a workspace (regardless of case), not against the workspace's runners or other people's Macs.

### Where a run goes: `mac:<runnerId>`

| Start | Field |
|---|---|
| `POST /v1/tasks/:taskId/runs` | `where: "mac:<id>"` |
| `POST /v1/chats/:chatId/messages` | `agent.where: "mac:<id>"`, for that message's run. The chat keeps the agent, not where |
| `POST` and `PATCH /v1/workspaces/:id/routines` | Refused: `403` `forbidden`, "Routines never run on someone's Mac. They run in Otterflo cloud or on one of the workspace's runners." A firing checks again (`failed_to_start` with the same message) |

Checked at start, in this order, before anything is saved:

0. An agent for chats only (`antigravity`, added 2026-11-28, stream AG), found by its id (the registry's harness, then its `MAC_AGENTS` row; no Mac is looked up, so it tells nothing about anyone's Macs): a task run, a routine's run, or a start made with an API key or by an agent's run token is `400` `invalid`, "Antigravity runs on your Mac only for chats you type yourself." It comes before 1 and 2, so those starts hear this sentence. Only `POST /v1/chats/:chatId/messages` by its person, signed in, starts it there: no other start passes a Mac `where` for a chat (comments, spend requests and "Finish in Otterflo cloud" pass none).
1. A routine's run: `403`, the message above.
2. Started by the person themselves, signed in (a browser or the app): a start made with an API key, or by an agent's run token acting for them (an MCP tool), is `403`, "Only you can send work to your Mac, from Otterflo itself: not with an API key, and not from an agent."
3. The Mac is one of the starting person's own, in the run's workspace, and not turned off. Otherwise (someone else's Mac, a workspace runner, an unknown id): `403` `forbidden`, "You can send work only to your own Mac." Nothing about other people's Macs is told.
4. The agent is one a Mac runs (`MAC_AGENTS`: harness `claude-code`, `codex` or `antigravity`): otherwise `400`, "Only agents you've set up on your Mac run there, on your own plan: Claude Code, Codex or Antigravity. Pick one of them, or run <agent> in Otterflo cloud." (Until 2026-11-28: "Only Claude Code runs on your Mac, …", then "…: Claude Code or Codex. …".) A workspace that turned the agent off refuses it as everywhere (`400`).
5. The Mac connected at least once: otherwise `400`, "<name> hasn't connected yet. Turn on Run my tasks on this Mac in the Otterflo app there."
6. Its last heartbeat lists the agent's harness: otherwise `400`, "The Otterflo app on <name> didn't find <agent> and its ACP adapter. Set them up there, then try again." ("…didn't find Codex and its ACP adapter…")
7. The workspace's `maxRunMode` caps the mode, as for every run (`403`).

An asleep or offline Mac still takes the run: it waits ("When the Mac is away"). The picker doesn't offer an away Mac (W119), so this happens when the Mac sleeps between the pick and the claim. The pickers offer a Mac for each agent its heartbeat lists, with that agent's account under the control ("Your own Codex · Plus plan · alex@acme.example"; screenshot MX9, 2026-11-28), and say the check 6 sentence for one it doesn't ("Codex isn't set up there"). An agent the cloud can't run yet, such as Codex, can still start on the person's Mac.

The run is an ordinary chat or task run acting for its person, with:

- `sandbox: { kind: "mac", runnerId, name, plan }`, `name` being the Mac's name when the run started (what teammates see: "on Alex's Mac"), and `plan` the words clients show instead of a cost, fixed at start (added 2026-11-28, stream AG): the row's `planByMethod[method]` when the Mac's last heartbeat has `accounts[harness].method` (Codex on the person's own key, `apiKey`: "Your OpenAI API key"), else the row's `plan` ("Your Claude plan", "Your ChatGPT plan", "Your Google plan"). A Mac run started before has no `plan`;
- `model`: the agent's row in `MAC_AGENTS`, `{ provider: "anthropic", id: "default" }` for Claude Code, `{ provider: "openai", id: "default" }` for Codex or `{ provider: "google", id: "default" }` for Antigravity: the agent on the Mac uses the model the person's own CLI picks. A `model` in the start is ignored;
- no money: it charges no budget, borrows no slices, and `budget_spent`, `model_unpriced` and the included models' checks don't apply. `budget` is stored as for any run, and the Mac doesn't enforce it;
- `usage`: the tokens the Mac reports, when the agent reports them, with `costCents` stored as `0` whatever the Mac sends: it is the person's plan, not the workspace's money. Clients show `sandbox.plan` instead of a cost.

Its context is a remote runner's: no model key, no session, no repos and no secrets (`repos: []`, `secrets: []`), `spend: null`, `mcp.url` the relay path (`<API_PUBLIC_URL>/v1/runner/mcp`), which the person's agent calls itself with the run's token and lease. The context's `run.agent` (`{ id, name, harness }`) tells the app which agent to start. Every run's context also has `instructionParts: { text, notes }` (added 2026-11-28, stream AG): `text` the run's own instruction (the person's words), `notes` Otterflo's own lines in order (the "Attached: …" line, then the posting note); `instruction` stays `[text, ...notes].join("\n\n")`, as before.

An Antigravity run's tool call under Ask is held at most **150 seconds** (the smaller of that and `MCP_APPROVAL_TIMEOUT_SECONDS`; added 2026-11-28, stream AG): `agy` gives an MCP call a fixed 3 minutes. Its card's `expiresAt` and the "Nobody answered … within 150 seconds" text say so; a plugin card's call is held as long, its card still waits 24 hours. The context's `approvalTimeoutSeconds` stays as for any run: the app's own ACP permission cards aren't MCP calls. Its events are cleaned as a remote runner's (`step.started` loses `input`, cards are the runner's own, changed files only inside a task run's folder), and the API keeps answering its approvals, stops and controls the same way.

### When the Mac is away

A Mac that sleeps or loses its network stops its heartbeats; the app and Claude Code pause with it and carry on when it wakes.

| When | What happens |
|---|---|
| No heartbeat or poll for 60 seconds | The Mac shows `offline`: "Alex's Mac is asleep. Open the lid to use it." (W119's picker) |
| A queued run for it, unclaimed | Waits. After a day (24 hours from when it was made): `run.failed`, "<name> was away for a day, so this run ended. Start it again, or run it in Otterflo cloud." |
| A run it claimed, while it is away | Waits: "Waiting for Alex's Mac · picks up when it wakes" (W119). After a day away: `run.failed`, the same message |
| The app quit while a run was going | It ends the run first: "The Otterflo app on <name> quit while Claude Code was working on this run. Start the run again." |
| The app came back without the run (it crashed, or was reinstalled) | The lost-run check ends it, as for any runner: "The Otterflo app on <name> restarted or lost this run. Start the run again." |
| The person turned the Mac off (`DELETE`), or turned it on again with the same name | Its open runs end: "Run my tasks on this Mac was turned off on <name>, so this run ended." |

A day matches the run's MCP token, which lives 24 hours plus `maxMinutes` ("Runner protocol", `contracts/agent-runs.md`).

**Finish in Otterflo cloud** (W119), for the run's person while it waits:

`POST /v1/runs/:runId/finish-in-cloud` → `201` the new Run.

- **Who.** Only the person the run acts for, signed in: anyone else who can see the run gets `403`, anyone who can't `404`. An API key gets `403`.
- **Which runs.** A Mac's run that hasn't ended (`queued`, `running` or `waiting_approval`): otherwise `409`, "This run isn't waiting for a Mac." The Mac may be away or not: the button shows only while it is away, and the person decides.
- **Only when the cloud can run it.** The run's agent must be able to start in Otterflo cloud now: verified, on in the workspace, with a server runner that has its image, and a model of its provider (Claude Code: Anthropic; Codex: OpenAI), as the agents list's entry for it lists them (`models`: the workspace's models of that provider, the deployment's included ones, or, for a workspace without a provider of its own, the default model the runner's development key serves). Otherwise `400`, saying what is missing ("Claude Code can't start in Otterflo cloud right now…", "Claude Code needs an Anthropic model in Otterflo cloud…", "Codex needs an OpenAI model in Otterflo cloud…"), and nothing changes. The web app shows the button only then: that entry has `available: true` and a model. Codex isn't verified in the cloud yet (2026-11-28), so a Codex run on a Mac never offers the button, and the call answers `400` ("Codex can't start in Otterflo cloud right now, so the run keeps waiting for <name>.").
- **Never for Antigravity.** Its Mac row says `cloud: false`, checked before the registry: `400`, "Antigravity runs only on your Mac, so the run keeps waiting for <name>." (added 2026-11-28, stream AG).
- **What it does.** It stops the Mac's run, as the person (`run.stopped`; the Mac ends it when it wakes, or the API after 10 minutes), then starts a new run on the same task or chat, acting for the same person, with the same agent in Otterflo cloud: the workspace's model for it (its default model when that is the agent's provider's, else the first model of that provider it has), the Mac run's mode, the workspace's default budget, and the same instruction followed by: "Claude Code started this on <name>, which went to sleep before it finished. Carry on from what is in the folder now: changes it made on that Mac after it went to sleep aren't here yet." (the agent's own name). A task stays In progress; a chat run uses the Mac run's message again (no new message), and the message then names the new run (`runId`), so the chat shows it there.
- **It costs the workspace:** "The cloud uses Acme's keys, so it costs Acme, not your plan" (W119). Its budgets, caps and included-models checks apply as for any cloud run; their refusals answer as at any start, after the Mac's run was stopped.

"Wait" (W119) changes nothing: the run keeps waiting.

### Guards for Macs

The Guards table above has them; in short:

- a Mac's token is scoped to one person in one workspace, and stops with their membership;
- only `mac:<id>` reaches a Mac, and only from its own person's task or chat start (Antigravity: only a chat they type, signed in);
- no routine ever reaches a Mac, saved or fired;
- a Mac never gets a workspace runner's run, a source request, a model key, a secret or a repo token;
- a Mac's usage never costs the workspace money.

## Later

- A default runner for a workspace or a team (Paper first). Proposed 2026-11-28 (`contracts/run-locations.md`): a person's run order with fallbacks (`where: "auto"`), the workspace's `otterfloStarts` and `defaultOrder`, a person's own server (`runners.kind`, `server:<id>`, a sign-in code), sessions and the workspace view on remote runners, repos and secrets on servers, each teammate's own profile for their plan on a team server, and `move` for any place.
- Server runners on the same HTTP calls, so no runner needs a token that opens every run.
- Reattaching to a sandbox after a restart, which needs an agent connection that outlives the runner's process.
- Both connections in one process (a runner that serves its deployment and a cloud workspace).
- A workspace setting that requires runners for sources, so no source's credentials are ever held by the deployment.
