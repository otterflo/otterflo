# Agent runs

How the product API (`apps/api`), the runner (`apps/runner`) and clients talk about agent runs. The architecture is in `docs/architecture.md`, under "Agents" and "Runners".

## Run

A run is one agent working for one person, on a chat message or a task.

| Field | Notes |
|---|---|
| `id` | UUID |
| `workspaceId` | |
| `kind` | `chat` or `task` |
| `chatId` or `taskId` | Whichever started it |
| `agent` | `{ id, name, harness }`. Both ids are plain strings from the agent registry, `packages/agent-registry` (read by the API and the web app), so a new agent needs no migration. `harness` is `otterflo` for the built-in agent (Mastra, in its own sandbox image: `contracts/builtin-agent.md`); coding agents (`claude-code`, `codex`, `opencode`, …) name their own harness |
| `model` | `{ provider, id }`, for example `{ "provider": "anthropic", "id": "claude-opus-5-5" }` |
| `startedBy` | `{ userId, name }`: the person the run acts for. Its access is the ceiling for the agent's access |
| `status` | `queued`, `running`, `waiting_approval`, `finished`, `failed` or `stopped` |
| `mode` | `ask_before_changes` (the default), `accept_edits` or `full_access`: see "Run modes" |
| `budget` | `{ maxCostCents, maxMinutes }`. Default `{ 500, 30 }`. `maxCostCents` is capped by the person's role (`runBudgetCaps`), and the run also spends only what fits in the monthly budgets that charge it (`contracts/spend.md`) |
| `usage` | `{ inputTokens, outputTokens, costCents }`. `costCents` is null when the model has no price in the runner's price table |
| `sandbox` | `{ kind }`: `docker` (development and self-host), `runner`, `desktop` or `hosted`, from a task run's `where`: where a coding agent runs. `{ kind: "runner", runnerId }` for a run sent to a remote runner (`where: "runner:<id>"`, `contracts/remote-runners.md`), whatever its agent. `{ kind: "mac", runnerId, name }` for a run its person sent to their own Mac (`where: "mac:<id>"`: Claude Code on their Claude plan, `contracts/remote-runners.md`, "A person's Mac"). Not built yet: `{ kind: "machine", machineId }` for a run its person sent to their own cloud machine (`where: "machine"`, "A person's cloud machine"). Null for the built-in agent on the server's own runner |
| `summary` | Set when the run finishes |
| `error` | Set when the run failed |
| `changedFiles` | Workspace paths the agent changed, set when the run ends |
| `conflicts` | Workspace paths someone else saved during the run, so the agent's version was not saved. Set when the run ends |
| `contentHidden` | True for an owner or admin looking at someone else's chat run: `summary`, `error`, `changedFiles` and `conflicts` are left out (null or empty), and its events can't be read. See "Who can see runs" |
| `posts` | True when the workspace's `agentPosts` was on as the run was created: the agent talks to people with `post_message`, and its events are its session ("Posts and the session"). It never changes after |
| `routineId`, `firingId` | The routine and its firing that started the run (`contracts/routines.md`), or null. A routine's run is an ordinary chat or task run acting for the routine's owner |
| `sessionId` | The session whose sandbox the run works in ("Sessions"), or null (a run sent to a remote runner that keeps no sessions, or from before sessions) |
| `createdAt`, `startedAt`, `finishedAt` | `finishedAt` is set with the run's last event |

## Endpoints (product API)

| Method and path | Body | Returns |
|---|---|---|
| `POST /v1/chats/:chatId/messages` | `{ content, attachments?, agent?: { id, model?, where? } }`. `agent.where` (`runner:<id>`) sends that message's run to a remote runner, `mac:<id>` to the sender's own Mac (`contracts/remote-runners.md`) | `201` Message. If an agent is named, or the chat has a default agent, it also starts a run, and the response includes `runId`. A named agent becomes the chat's (`Chat.agentId`); without one, the workspace's `defaultAgent` answers. `409` while a run is still going in the chat; `400` for an unknown agent, one this server can't start, or one the workspace turned off ("<agent> is turned off for this workspace…") |
| `POST /v1/tasks/:taskId/runs` | `{ agent, model?, where?, budget?, mode?, fixesCheck? }` (`fixesCheck`: `contracts/github.md`, "Fixing a failed check"). `where` is `docker`, `runner`, `desktop`, `hosted`, `runner:<id>`: a remote runner, checked at start (`contracts/remote-runners.md`, "Where a run goes"), or `mac:<id>`: the person's own Mac (`contracts/remote-runners.md`, "A person's Mac") | `201` Run, with `kind: "task"`. The task moves to In progress, assigned to the agent, and to In review when the run finishes, assigned back to the person. `409` while a run is on the task; `403` for a mode above the workspace's `maxRunMode`; `403` `run_budget_over_cap` for a `budget.maxCostCents` above the person's role cap, `403` `budget_spent` when a monthly budget that charges the run is spent, `400` `model_unpriced` for a model with no price when one charges it (`contracts/spend.md`, "Starting a run"); `503` `unavailable` when the run could not be queued. Details in `contracts/tasks-api.md`, "Agent runs" |
| `GET /v1/runs/:runId` | | Run, for those who can see it ("Who can see runs"). In a shared chat, a reader gets `summary` and `error` null once the run used a folder they can't open, and `changedFiles` and `conflicts` without the paths in such folders (`contracts/chat-sharing.md`) |
| `GET /v1/runs/:runId/events?since=<seq>` | | Server-sent events (below), with a shared chat's hidden parts for the reader. `403` for an owner or admin on a chat run whose chat isn't shared with them |
| `POST /v1/runs/:runId/finish-in-cloud` | | `201` the new Run: a run waiting for its person's Mac stops, and carries on in Otterflo cloud (`contracts/remote-runners.md`, "When the Mac is away"). Its person only |
| `POST /v1/runs/:runId/stop` | | `202`. `403` for someone who can see the run but may not stop it (a task's team; a member a chat is shared with, unless the run acts for them) |
| `GET /v1/workspaces/:id/runs?status=&limit=&startedBy=` | owner or admin; anyone with `startedBy=me` | `200` Run[], newest first. `status` is `active` (queued, running or waiting for an approval), `all` (the default), or statuses separated by commas; `limit` 1–200 (default 100). `startedBy=me`: only the runs the caller started, chat and task runs alike; every member may ask for that. Someone else's chat runs come with `contentHidden: true`. Members asking for more than their own get `403` |
| `GET /v1/workspaces/:id/approvals?status=&since=&limit=` | | The caller's approvals, for the Inbox, newest first by when each was answered or ended (a pending one: when it was asked). `status`: `pending` (the default), `all`, or statuses separated by commas (`allowed,denied,expired` for what they handled); `400` for an unknown one. `since`: only those answered or ended (pending: asked) at or after it, such as the start of today. `limit` 1–200, default 200 |
| `GET /v1/approvals/:approvalId` | | `200` the card, for its own page (`<WEB_URL>/w/<slug>/approvals/<id>`, the link an agent's terminal shows: contracts/agents-anywhere.md, "Asking"). Only the person it asks: anyone else, and an id that isn't a card, get `404`. A pending card past its `expiresAt` is expired |
| `POST /v1/approvals/:approvalId` | `{ decision: "allow_once" \| "always_allow" \| "deny", message? }` | `200`. Only the person the run acts for, signed in: anyone else gets `404`, and an API key `403`. `409` when it was answered already, the run ended, or it expired (its status, or past its `expiresAt`). `503` `unavailable` when the answer can't reach the run: the card stays pending, so try again. `503` with "Your answer is saved…" when the run's events have the answer but the runner hasn't heard it yet |
| `GET /v1/workspaces/:id/model-providers` | | `[{ id, provider, label, baseUrl, models, isDefault, hasKey, addedBy, createdAt }]`. Keys are never returned. `isDefault` marks the provider that serves the workspace's default model. `addedBy` is `{ userId, name }` of the person who added it, or `null` for providers added before this was recorded (or when that person was deleted). `POST` returns the same shape |
| `POST /v1/workspaces/:id/model-providers` | `{ provider, apiKey?, baseUrl?, label?, models? }`, owner or admin | `201`. `provider` is `anthropic`, `openai`, `google`, `mistral` or `openai-compatible`. The key is stored encrypted. `apiKey` is required except for `openai-compatible`. `baseUrl` is required for `openai-compatible`, allowed for `openai` (a proxy) and refused for the others. `models` lists an `openai-compatible` endpoint's models; known providers list their own. With `ALLOW_PRIVATE_MODEL_ENDPOINTS=false`, a `baseUrl` on a private network answers `400` ("Private model endpoints") |
| `DELETE /v1/workspaces/:id/model-providers/:providerId` | owner or admin | `204` |
| `GET` and `PATCH /v1/workspaces/:id/agent-settings` | `{ defaultAgent, defaultModel, fastModel, defaultBudget, maxRunMode, runBudgetCaps, agentPosts }`; `PATCH` by owners and admins (`runBudgetCaps` by owners only: `403` for admins), `null` resets a field | Settings, with the defaults filled in. `agentPosts` (default `false`) turns on posts for runs created from then on ("Posts and the session"). `runBudgetCaps` is `{ member, admin, owner }`: the largest `maxCostCents` a run of each role may start with (`contracts/spend.md`, "Role caps for one run"). `maxRunMode` is the highest mode a run may start in: `ask_before_changes`, `accept_edits` or `full_access` (the default). `fastModel` (`{ provider, id }` or `null`) is the "Fast model" row next to the model providers: see "Fast model". `defaultAgent` must be an agent this server can start and the workspace has on (`400` otherwise; an assistant over MCP can't be one). Deprecated: `agents`, `[{ id, name, harness, builtIn, enabled }]` for the built-in and coding agents, where `enabled` means this server can start the agent now; use `GET /v1/workspaces/:id/agents` |
| `GET /v1/workspaces/:id/agents` | any member | `200` AgentEntry[]: every agent in the registry, for pickers and the agent settings ("Agents list") |
| `PATCH /v1/workspaces/:id/agents/:agentId` | `{ enabled }`, owner or admin | `200` AgentEntry. Turns the agent on or off for the workspace. `400` for the built-in agent (`otterflo` can't be turned off); `409` for the workspace's `defaultAgent` ("Choose another default agent first."); `404` for an unknown agent |
| `GET /v1/workspaces/:id/tool-rules` | | `{ workspace: Rule[], personal: Rule[], defaults, tools, overrides? }`: the workspace's rules and the caller's own. Rule: `{ tool, rule, personal, updatedAt }`. `tools` lists the tools rules cover, for a settings page: `[{ tool, title, source: "otterflo" \| "sandbox", readOnly, follows?, group: { id, title }, default, takes }]`, by group in the page's order ("Rule keys"). `default` is the tool's rule when nothing is set (no rule of its own, no `*`); `takes` lists the rules it can be set to. For owners and admins, `overrides` lists the other members' personal rules, read only, by person and then tool: `[{ tool, rule, user: { userId, name, image } }]`. Members get no `overrides` field |
| `PUT /v1/workspaces/:id/tool-rules` | `{ tool, rule: "allowed" \| "ask" \| "off", personal? }` | `200` Rule. A workspace rule needs an owner or admin; `tool` may be `*`. A personal rule is the caller's own. `webfetch` takes `allowed` or `off` only: `ask` answers `400` |
| `DELETE /v1/workspaces/:id/tool-rules/:tool?personal=` | | `204`. The tool goes back to the default |

## Events

Server-sent events. Each has an `event:` name, an `id:` (its `seq`) and JSON `data:` that includes `seq`, numbered per run. A client reconnects with `?since=<last seq>` or the `Last-Event-ID` header. The stream ends after the run's last event, `run.finished` or `run.failed`; a client stops reconnecting then.

| Event | Data |
|---|---|
| `run.started` | `{ run }`, plus `workspaceView: true` when the run's sandbox mounts the workspace view (`contracts/workspace-view.md`, "Runs"): the runner sends it, and the API keeps it with the event, so the MCP server's answers can name the run's paths in the view |
| `message.delta` | `{ text }`: the assistant's text as it streams |
| `message.completed` | `{ messageId, text }`. The message is also saved to the chat, as the agent for the person, with `runId`. The runner sends `{ text }`; the API adds `messageId` (null for task runs). The text since the last `message.completed` makes one message, so a run has one before each approval and one at the end. A run with `posts` saves none: its text is its session, and `messageId` is null |
| `step.started` | `{ stepId, tool: { name, server }, title }`. The title is short and plain, for example "Read Q4 roadmap.md". The runner also sends `input`: the call's arguments that are strings or lists of strings, each cut to 4,096 characters (a list of more than 100 items is left out). The API reads where the call works from it, for a shared chat's hidden parts (`contracts/chat-sharing.md`), and never stores it or sends it to clients. For a coding agent's own tools, paths become workspace paths (ACP `locations` included), and there is no `input` when such a path stands for no workspace path: outside the run's folder, or in a chat run that copies nothing in. With the workspace view, a chat run's paths under `/workspace` are workspace paths (`contracts/workspace-view.md`, "A run with the view"). For the built-in agent, `input` comes from its step's `rawInput`, and there is none when that was cut. A step without it counts as using every folder its person can open |
| `step.finished` | `{ stepId, status: "ok" \| "error" \| "denied", summary }`, plus `answer` for a chat run's Otterflo `query_source` or `describe_source` step that worked: what the call returned to the agent ("Database answers", below) |
| `approval.requested` | `{ approval }` (below) |
| `approval.resolved` | `{ approvalId, status, decision, by, message }`. `status` is `allowed`, `denied` or `expired`. `message` is what the person said with the answer (a denial's reason, as the agent hears it), or null; replaying the events later gives the same. Written by the API when the person answers, and by the MCP server when a call it held expires (`decision`, `by` and `message` are then null) |
| `run.finished` | `{ status, summary, usage, changedFiles, conflicts }`. `status` is `finished`, or `stopped` when a person stopped the run or a budget ran out (`summary` says which). `conflicts` lists the files someone else saved during the run, which the agent's version did not overwrite; the summary names them too. After `run.stopped` the status stays `stopped`, even when the runner says `finished` (the agent finished as the stop came) |
| `run.failed` | `{ error }`, plus `usage`, `changedFiles`, `conflicts` and `summary` when the runner sends them: they are kept on the run and in the event. After `run.stopped` the run stays `stopped`, with the error |
| `post.created` | `{ messageId, text, attachments: [{ nodeId }], source: "post" }`: the agent posted in its chat with `post_message` (chat runs with `posts` only). The MCP server adds it to the run's events; the API saves the message as it stores the event, so it has `messageId`. Readers who can't open a folder the post depends on get `{ messageId, source, hidden: true, sources, dataSources }` |
| `plugin.used` | `{ accounts: [accountId] }`: a chat run's `run_plugin_api` or `get_plugin_result` call picked this app account, before anything went to it (`contracts/plugins.md`, "Shared chats"). The MCP server adds it to the run's events; the API records it in `run_roots` as a step named `plugin` at the event's `seq`, and stores the event for the order of hidden parts, but **never sends it to clients**: their `seq`s skip it, as `view.roots`'s. In a chat run, everything after it counts as having used the account (`contracts/chat-sharing.md`, "Plugins") |
| `view.roots` | `{ roots: [rootId] }`, 1 to 500 share root ids: folders the run's workspace view touched that the runner hasn't reported for the run yet ("Storage proxy", `contracts/workspace-view.md`, "Reporting reads"). Runner to API only: the API records them in `run_roots`, for chat and task runs, as a step at the event's `seq` named `workspace-view`, and stores the event for the order of hidden parts, but **never sends it to clients**: their `seq`s skip it. In a chat run, everything after it counts as having used those folders (`contracts/chat-sharing.md`) |
| `run.stopped` | `{ by }`: who asked to stop. Written by the API at once, so the run shows `stopped`; the runner then ends the run with `run.finished` (status `stopped`). A queued run that no runner has read yet ends right away; once a runner has read its context, the stop goes to that runner. A stopped run the runner never ends gets `run.finished` (status `stopped`) from the API after 10 minutes without an event |

In a shared chat, each reader gets these events with the parts they can't open hidden (and a hidden post as above): a step that used such a folder as `{ stepId, hidden: true, source }` (or, for a data source looked at more openly than the reader may see it now, `{ stepId, hidden: true, dataSource }`), and once the run used one, its `message.delta`, `message.completed`, approval cards and `run.finished` or `run.failed` with `hidden: true`, `sources` and `dataSources` in place of what the agent wrote (`contracts/chat-sharing.md`, "Hidden parts"). The API's own `roots`, `sourceUses`, `answerKey` and `answerUse` on stored events never reach a client.

### Database answers

A chat's `query_source` and `describe_source` steps show what the call returned (W40), so people see the rows the agent worked from.

- **What is kept.** The MCP server keeps what each of a chat run's calls to those two tools returned to the agent, already masked for the run's person, with the audience and levels the call ran with (`run_source_answers`), before it answers the call. When the run's `step.finished` for that call arrives with `status: "ok"`, the API moves it into the event as `answer`. **Answers are stored with the run's events** (`run_events`), for as long as the run's events are kept. An answer no step took (the step failed, or never said which call it was) is deleted when the run ends. Task runs and API keys keep none.
- **Capped.** At most 200 rows and 256 KB of JSON; a value longer than 4,096 characters is cut, with "…". `shown` says how many rows were kept, `rowCount` how many came back ("First 200 of 250 rows").
- **Which step.** A step and its call are matched by a key made from the tool and the call's `source`, and its `sql` (or `table`), each read up to 4,000 characters: the runner's `input` on `step.started` and the call's own arguments give the same key. The API keeps only that key with the step (`answerKey`), never the input. A step whose input can't tell (none, `inputTruncated`, no `source`) gets no answer. The answer must come from a source the step was recorded on (any, when its source couldn't be told), and the oldest such answer of the run is taken, so no two steps share one.
- **Who sees it.** Whoever may see the step (`contracts/chat-sharing.md`, "Data sources"), who may also see what the call ran as (`answerUse`, checked at every read), and from whom nothing the run used before it is hidden (its SQL is the agent's own words, and can select what the agent read elsewhere as a literal, so it follows the rule for the agent's messages): they get the same masked rows the person got. Anyone else gets the step's `step.finished` as the hidden marker, without rows, columns or SQL. A run's `GET /v1/runs/:runId` never carries answers, and search never reads them.
- **Not over Redis.** The live channel (`otterflo:run-events:live`) carries an event with an answer without it, marked `reload`; each stream reads the event from the table instead.
- `answer` for `query_source`: `{ tool: "query_source", source: { id, name }, sql, columns: [{ name, type, masked }], rows, rowCount, shown, truncated, audience: { id, name }, elapsedMs }`. `rows` holds the first `shown` rows; `truncated` is the query's own cut (its `maxRows` or the runner's byte limit).
- `answer` for `describe_source`: `{ tool: "describe_source", source: { id, name }, audience: { id, name }, table, tables: [{ name, rows, columns: [{ name, masked, type? }] }], tableCount }`. `table` is the table the call asked for, or null; `type` only when it named one, as the agent was told. `tables` keeps as many as fit in 256 KB, of `tableCount`.

## Agents list

`GET /v1/workspaces/:id/agents` lists every agent in the registry (`packages/agent-registry`), for pickers and the agent settings. AgentEntry:

| Field | Notes |
|---|---|
| `id`, `name` | |
| `kind` | `builtin` (Otterflo's own agent), `coding` (started on a task, in a sandbox) or `mcp` (an assistant that works over MCP: assigned, never started) |
| `logo` | A file name, without its extension, in the brand kit's agent logos (`glyphs/` or `tiles/`). Null for the built-in agent, which uses the Otterflo mark |
| `builtIn` | |
| `available` | Otterflo can start it on this server now: the built-in agent always; a coding agent when it is verified and a runner with Docker has its image. Always false for `mcp` |
| `unavailableReason` | Why a coding agent can't start: `unverified` (it hasn't run a task end to end through Otterflo yet, as Codex), `no_sandbox` (no runner runs sandboxes), `not_installed` (no runner has its image). Null when it is available, and for `builtin` and `mcp` |
| `enabled` | The workspace's switch, on by default. Always true for the built-in agent |
| `personalSignIn` | It uses the person's own account or plan, on their machine or a runner, not the workspace's model keys: the assistants over MCP, and coding agents such as Cursor or Kiro that work only with their own sign-in |
| `models` | `[{ id, name, provider }]`: the models a run of the agent can pick here, from the workspace's model providers that it can use (the default model when the workspace added none). Empty for `mcp` agents and agents that bring their own |
| `modelProviders` | Model provider ids its runs can use, as in model providers: `claude-code` `["anthropic"]`, `codex` `["openai"]`, `opencode` what the model proxy serves (`anthropic`, `openai`, `mistral`, `openai-compatible`). Empty when the agent brings its own models |

- `PATCH /v1/workspaces/:id/agents/:agentId` with `{ enabled }` turns an agent on or off for the workspace (owners and admins). The workspace keeps the ones it turned off (`disabledAgents` in its agent settings), so agents added to the registry later start on.
- A turned-off agent can't start: a task run or a chat message for it answers `400`, "<agent> is turned off for this workspace. An owner or admin can turn it on in the agent settings." Runs already going carry on. It can't be the `defaultAgent` either.
- The built-in agent can't be turned off (`400`), nor the workspace's `defaultAgent` (`409`, "<agent> is the default agent. Choose another default agent first.").
- For `mcp` agents the switch only decides whether pickers offer them for assignment. It can't block an MCP client: `clientInfo` is self-reported, so a client can call itself anything. Tasks can still be assigned to a turned-off assistant.
- MCP clients the registry knows act as that agent, so a task assigned to `agent:<id>` reaches it through `next_task`: by the agent's id, or by a `clientInfo.name` its product sends (`mcpClientNames`, such as `openai-mcp` for ChatGPT or `codex-mcp-client` for Codex; Grok Build's `grok-shell-<server>` by prefix, `mcpClientNamePrefixes`). Names compare without case or punctuation. Products whose name couldn't be found (Gemini, Grok, Cue, Claude Duet, NanoClaw, Muse Code) keep the name they send; names shared by many products (`mcp`, `google-adk`, `mcporter`) aren't mapped.
- The registry gives each name's source; a name marked unverified there comes only from third-party logs of real requests, not from the product's own docs or code.

## Model resolution and included models

Which model a run uses, and whose key pays for it:

1. The model the run asks for (`agent.model`, `model`), else the workspace's default model: the agent settings' `defaultModel`, else the first model of its oldest model provider, else, for a workspace with no provider of its own, the first **included model**, else Otterflo Cloud's default model (2026-11-28, `contracts/cloud-services.md`, "Models"), else `anthropic/claude-sonnet-5-5`.
2. The key: the workspace's provider that serves the model. A workspace with **no model provider of its own** runs the deployment's included models with the deployment's key; without included models, and on a server linked to Otterflo Cloud with `models` on, Otterflo Cloud's models with a token for the run (`providerId: "cloud"`). Once it adds a provider, its own models and default win, and neither serves it any more.
3. Without any of them, the runner's development key serves it (development only, `docs/development.md`).

**Included models** (2026-11-24) are set by the deployment's operator only, in the API's environment (`INCLUDED_MODELS_*`, `docs/development.md`). They are off unless configured, so a self-hosted install behaves as before.

- The key is read from the environment. It is never stored in the database, never returned, and never logged; it reaches only a server runner, in the run's context, as a workspace's key does. A remote runner never gets it: a run on an included model sent to a remote runner answers `400` ("…one of this deployment's included models, which run only on its own runners…").
- Only people whose email address is verified run included models: anyone else gets `403` `email_unverified`.
- `GET /v1/workspaces/:id/model-providers` lists them as one read-only row: `{ id: "included", provider, label: "Included", baseUrl: null, models, isDefault, hasKey: true, addedBy: null, createdAt: null, included: true }`. `isDefault` is true while the workspace has no provider of its own. It can't be deleted (`404`). The agents list's `models` and the agent settings' `defaultModel` include them the same way.
- Their fast model is `INCLUDED_FAST_MODEL`, else the run's model. Their prices come from the runner's table, else `INCLUDED_PRICE_INPUT_USD_PER_MTOK` and `INCLUDED_PRICE_OUTPUT_USD_PER_MTOK` (`0` is a price), carried in the context's `model.prices`, which the runner's model proxy prices every call with. **Every included run is priced:** an included model with neither price doesn't start, whatever starts it (a chat message, a task run, a routine's firing, onboarding), with `400` `model_unpriced` ("…one of this deployment's included models but has no price…"); onboarding then counts the workspace as having no model.
- They cost the workspace its monthly included allowance and count toward the deployment's daily cap, on top of every monthly budget (`contracts/spend.md`, "Included AI").

## Fast model

Some agents make small, quick calls next to their main ones (Claude Code's "small fast model": titles, summaries, quick checks). They go to the run's fast model:

1. the agent settings' `fastModel`, when it is on the run's provider (the run's key and endpoint serve both); for a run on included models, `INCLUDED_FAST_MODEL` ("Model resolution and included models");
2. else the provider's small model: `claude-haiku-5-5` for Anthropic, `gpt-6-luna` for OpenAI, `gemini-3.8-flash` for Google, `mistral-small-2603` for Mistral;
3. else the run's model.

The run's context carries it as `fastModel`. The model proxy sends a call that names it there, and counts its tokens at its own price against the run's budget ("Model proxy"). The setting is the "Fast model" row on the model providers screen; it lives in the agent settings.

## Posts and the session

`docs/specs/conversation-and-session.md` (decided 2026-11-23). A workspace turns it on with agent settings' `agentPosts` (owners and admins; off by default). Runs created while it is on have `posts: true`; runs created before keep the old way, so one chat can hold both.

- **The conversation** is what people and agents say on purpose: people's messages, and agents' posts. An agent posts by calling `post_message`.
- **The session** is how the agent got there: the run's events (`GET /v1/runs/:runId/events`), with its own text (`message.*`), its steps, its approval cards and how it ended. Everyone who reads the chat may open it, with the parts hidden from them as `contracts/chat-sharing.md` says.

### `post_message`

An Otterflo MCP tool (`contracts/product-api.md`, "MCP server"), listed for a run token whose run has `posts`, and for nothing else: not for other runs, never for API keys.

| Input | Notes |
|---|---|
| `text` | 1 to 20,000 characters, Markdown. What people read |
| `attachments` | Optional, at most 10 workspace paths (`/General/plan.md`): files or folders the run's person can open now, through what the run reaches (a task run: its task's team folder). One it can't open is a tool error, and nothing is posted |

- **A chat run** adds an agent's message to its own chat (`source: "post"`, the run's `runId` and `model`), as "<agent> for <person>", and `post.created` to its events. The message is saved when the event is stored, after every event the runner sent before the call, so its hidden parts count every step the agent took before it ("Hidden parts" in `contracts/chat-sharing.md`).
- **A task run** adds a comment to its own task, as "<agent> for <person>", with the attachments' paths after the text. Its run's events get no `post.created`.
- **At most 20 posts a run.** The 21st call is a tool error: "This run has posted 20 times, the most one run may. Don't post again: finish the work, and say anything else in your last post." Nothing is posted.
- It answers `{ posted: true, count, left }`: how many the run posted, and how many it may still post.
- Its rule key is `post_message`, in the group `post`, Allowed when nothing is set: it writes only where the run already works. A workspace or person can set it to Ask or Off like any tool.
- Coding agents (Claude Code, OpenCode, Codex) reach it on the same MCP server. A run with `posts` adds to their instruction: "People see only what you post with the otterflo tool post_message: post your result, a question or a decision for them, in plain words. If you post nothing, your final answer is posted for you." (for a task run: "… Each post becomes a comment on the task."). The built-in agent's own prompt says it (`contracts/builtin-agent.md`).

### A run that posts nothing

- When a chat run with `posts` ends with `run.finished` status `finished` without having posted, the API saves its **final answer** as its post, in the same transaction: the text the agent wrote after its last step (its `message.delta` events after its last `step.*` event), trimmed and cut to 20,000 characters, with `source: "final_answer"`. Blank text saves nothing. A run that posted at least once gets none, so a run never posts twice.
- A run that fails or is stopped never gets one: clients show a short line ("Codex stopped: budget spent") from the run itself.
- Task runs get none: their summary is on the task already.

### What changes for a run with `posts`

- `message.completed` saves no message (`messageId` is null). The run's text is its session only.
- `history` in the context (`GET /internal/runs/:runId/context`) is the conversation as the run's person reads it: people's messages and agents' messages (posts, final answers, and older runs' messages), never other runs' sessions; and after each earlier run with `posts` in the chat that ended, `{ role: "assistant", name: <agent>, content: "<agent>'s run ended: <summary>\nChanged: <paths>" }` when the person may see its summary (the run used no folder they can't open now) and it had a summary or changed files.
- Nothing changes for the runner: ACP events stay as they are, and the API decides what becomes a post.

## Who can see runs

| Who | Chat runs | Task runs |
|---|---|---|
| The person the run acts for | See, stop, answer approvals | See, stop, answer approvals |
| The chat's creator | See the run and its events, with hidden parts, and stop it | |
| Members the chat is shared with | See the run and its events, with hidden parts. Stopping answers `403` | |
| Owners and admins | See that the run exists, with its agent, status and cost, and stop it. Not its content: `contentHidden: true`, and its events answer `403`, unless the chat is shared with them | See and stop, with what it drew from someone's own app account hidden |
| Anyone who can reach the task's team | | See the run and its events, with what it drew from someone's own app account hidden. Stopping answers `403` |
| Everyone else | | Nothing |

- "See" covers `GET /v1/runs/:runId` and its events, and for owners and admins `GET /v1/workspaces/:id/runs`. A run someone can't see answers `404`, as if it didn't exist.
- Only the person a run acts for answers its approvals, and only they get its approval cards. In a shared chat that is whoever sent the message that started the run.
- A task run belongs to the file that owns the task's ID, in the team folder the ID is bound to (`contracts/tasks-api.md`, "Index"). A copy that claims the ID in another team doesn't make the run visible there.
- **Someone's own app account in a task run** (2026-11-28): only a one-person team's run uses its person's own account, and owners and admins outside the team see it. What the run drew from that account (the call's step, then its messages, approval cards, summary and error) shows only to that person, as a shared chat's hidden parts do (`contracts/plugins.md`, "Task runs", "What people see").

## Run modes

A run picks a mode on top of the tool rules. The context's `rules` already have it applied, so the runner follows `rules` as it always does, and the MCP server applies the same rules to the run's calls.

| Mode | Value | What changes |
|---|---|---|
| Ask before changes | `ask_before_changes` (default) | Nothing: the person's rules as they are |
| Accept edits | `accept_edits` | Edit tools run without asking: `write_file`, `convert_document` (`contracts/documents.md`), `create_task`, `update_task`, and the sandbox's `edit`. `restore_version`, the sandbox's `shell` and `git_push` still ask |
| Full access | `full_access` | Every tool runs without asking (`*` is Allowed), except tools that are Off |

- A mode only lets more run. Off always holds.
- When the workspace's `*` rule is Off, a mode changes nothing: it can't open what the workspace did not allow itself.
- The workspace's `maxRunMode` caps the mode. A start above it answers `403`, saying how far the workspace goes. A run already going when an owner or admin lowers the cap follows the lower mode from its next context and its next MCP call.
- The runner applies the context's `rules`, which already have the mode applied, to a coding agent's own tools.
- Chat runs use the default mode, except a routine's, which use the routine's `mode` (`contracts/routines.md`).

## Rule keys

One set of rules, in the same settings, covers every tool a run can use:

| Key | Tool | Enforced by | With no rule |
|---|---|---|---|
| `list_files`, `read_file`, `search_files`, `list_versions`, `search`, `grep_files`, `workspace_map`, `describe_folder`, `read_document`, `list_tasks`, `get_task`, `next_task`, `list_sources`, `describe_source`, `list_routines` | Otterflo MCP tools that only read (`readOnlyHint`) | The MCP server | Allowed |
| `query_source` | A read-only query on a data source (`contracts/data-sources.md`). It only reads, but its rows go to the agent's model provider | The MCP server | Ask |
| `write_file`, `convert_document`, `restore_version`, `create_task`, `update_task` | Otterflo MCP tools that change something (`convert_document`: `contracts/documents.md`) | The MCP server | Ask |
| `create_routine`, `update_routine` | Make or change a routine, which acts for the run's person (`contracts/routines.md`, "MCP tools"). A run a routine started gets a tool error instead | The MCP server | Ask |
| `post_message` | Posting to people: the run's own chat, or a comment on a task run's own task ("Posts and the session"). Offered to runs with `posts` only | The MCP server | Allowed: it writes only where the run already works |
| `shell` | A coding agent's commands in its sandbox | The runner | Ask |
| `edit` | Writing, editing and patching files in the sandbox's copy (saved as versions when the run ends) | The runner | Ask |
| `read` | Reading files in the sandbox | The runner | Allowed |
| `glob`, `grep`, `skill` | Finding and searching files, loading skills | The runner | Follow `read` |
| `webfetch` | Fetching web pages. Allowed also gives the run's sandbox the internet, when the server allows it (`SANDBOX_EGRESS`); Off gives it none. A rule set for it is Allowed or Off: a sandbox can't ask before each connection, so `ask` answers `400`, and a `*` of Ask makes it Off. Full access, or a `*` of Allowed, opens it like any tool that isn't Off | The runner | Off |
| `git_push` | A push to GitHub from a task run's checkout, through the runner's git proxy ("Git proxy"). It leaves Otterflo: GitHub's history, CI and people's notifications can't be rewound from here | The runner | Ask |
| `use_secret` | A chat run getting one of the workspace's secrets as an environment variable (`contracts/secrets.md`, "Chats"). Ask or Off only: never Allowed, and no mode or `*` of Allowed opens it | The API (the context's `secrets`) and the runner (the card) | Ask |
| `*` | Every tool without a rule of its own | Both | |
| any other name | MCP tools of connections, as they appear | The MCP server that offers them | Ask, unless read-only |

- A person's own rule wins over the workspace's, except that the workspace's Off always holds.
- A run's `rules` always settle `webfetch`: the API writes it out as Off when nothing allows it (no rule and no `*`, a `*` of Ask, or an Ask stored before `ask` was refused), so the runner and the agents never fall back to Ask for it. It is left out only when it follows a `*` of Allowed (Full access) or Off. Migration `1795370000202` turned stored `ask` rules for it into `off`.
- `GET /v1/workspaces/:id/tool-rules` lists these tools in `tools`, with `source` (`otterflo` or `sandbox`), `readOnly`, `follows` for the ones that follow another tool, and `group`, the section of Settings · Agent rules it belongs in. `tools` comes by group, in this order; a group without tools is left out:

| `group.id` | `group.title` | Tools |
|---|---|---|
| `read` | Read files and tasks | `list_files`, `read_file`, `search_files`, `list_versions`, `search`, `grep_files`, `workspace_map`, `describe_folder`, `list_tasks`, `get_task`, `next_task`, `read`, `glob`, `grep`, `skill`, `read_document` |
| `write` | Write files | `write_file`, `convert_document` |
| `move` | Move, rename and delete | none yet, so it is left out |
| `restore` | Restore old versions | `restore_version` |
| `tasks` | Create and update tasks | `create_task`, `update_task` |
| `data` | Query data sources | `list_sources`, `describe_source`, `query_source` |
| `routines` | Routines | `list_routines`, `create_routine`, `update_routine` |
| `shell` | Run shell commands | `shell` |
| `code` | Edit code | `edit` |
| `git` | Push to GitHub | `git_push` |
| `secrets` | Use secrets | `use_secret`: Ask or Off only |
| `web` | Fetch web pages | `webfetch`: Allowed or Off only |
| `post` | Post to people | `post_message` |
- The runner also reads `bash` for `shell`, and `write` and `patch` for `edit`, and `<server>:<tool>` or `<server>:*` for MCP tools. The API's rules use the plain names above.

## Approvals

`Approval`: `{ id, runId, tool, title, details, input, requestedFor, createdAt, status, expiresAt }`, plus `decision`, `message`, `decidedAt` and `run: { kind, chatId, taskId, agent }` for the Inbox. A local session's card (an agent signed in with OAuth, or an API key's client, outside any run: `contracts/agents-anywhere.md`, "Asking") has `runId` and `run` null and `agent: { id, name, device }` ("Claude Code on Alex's Mac"); a run's card has `agent` null.
- `requestedFor` is `{ userId, name }`. `status` is `pending`, `allowed`, `denied`, `canceled` (the run ended first) or `expired` (nobody answered in time).
- `details` is one plain sentence. On cards the MCP server makes, `title` is at most 80 characters and `details` at most 240.
- `input` has secrets and masked data removed. It keeps up to 64 KiB of the tool's input, as JSON. When anything was cut, it has `inputTruncated: true`: a card then says the person isn't seeing all of it, or doesn't offer Allow.
- Text in a card is stored without NUL characters or half emoji: a lone surrogate becomes U+FFFD.
- `expiresAt` is when the card expires if nobody answers: for a call the MCP server holds, and for a coding agent's own ask. Cards from before every card had an expiry have none.

Rules:
- The agent's tools come from the Otterflo MCP server (files, tasks, connections) and, for coding agents, from the sandbox (shell, file edits, running code).
- Each tool call follows the run's rule for it ("Rule keys", with the run's mode):
  - **Allowed:** it runs.
  - **Ask:** an approval is created and the run waits until the person answers.
    - A coding agent's sandbox tools wait in the runner, like a call the MCP server holds: up to `MCP_APPROVAL_TIMEOUT_SECONDS` (default 300, so 5 minutes). Then the card expires (`approval.resolved` with `status: "expired"`), and the agent hears the MCP server's words: "Nobody answered the approval for <tool> within 5 minutes, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message." A decision that lands at the last moment still counts. After two of the run's approvals expired, its next asks are refused at once, with no card.
    - A call to the MCP server with a run token waits in the MCP server ("Rules on the MCP server"). The built-in agent's tools are all MCP tools, so all its calls wait there.
  - **Off:** the tool is never offered to the agent, and a call to it anyway is refused.
- An approval goes only to the person the run acts for, and only they answer it, signed in. An API key can list approvals but not answer them (`403`).
- A card past its `expiresAt` can't be answered (`409`), even before anything marks it `expired`.
- `always_allow` saves a rule for that person and tool in the workspace, once the answer stands: for a runner's card, once it is in the run's events. An answer that can't reach the run is put back, and no rule is saved.
- Rules (`GET /internal/runs/:runId/context` sends them as `rules`, by tool name): a person's own rule wins over the workspace's, except that the workspace's Off always holds. `*` is the workspace's rule for tools with none of their own. A tool with no rule at all: read-only tools (MCP `readOnlyHint`) are allowed, and so are `post_message` and the `design` group's tools (`contracts/design.md`); `query_source` asks and `webfetch` is off; every other tool asks, so `write_file`, `restore_version`, moves, deletes and destructive tools ask by default. The run's mode is applied on top ("Run modes").
- `deny` sends `message` back to the agent as the reason.

### Rules on the MCP server

The MCP server applies the run's rules, with the run's mode and the workspace's cap, to every tool call made with a run token (`ofr_…`), as the rules are when the call is made. Workspace API keys (`ofk_…`) act as their owner and are not gated. (Proposed 2026-11-28, `contracts/agents-anywhere.md`, "A local session is the person's": OAuth connections, and keys, follow their person's rules the same way, with approvals that carry a `connection` instead of a `run`.)

- **Off:** the tool is left out of `tools/list`. A call to it anyway answers the tool error "<tool> is turned off in this workspace, so this run can't use it. Carry on without it."
- **Ask:** the server creates an approval card for the person (`approval.requested`, with `source` `mcp` and `expiresAt`), tells the runner it holds a call (`hold`, below), and keeps the call open until:
  - the person allows it: the tool runs, and the call answers with its result;
  - the person denies it: the tool error "The person you work for said no to <tool>: <message> Don't try it again; carry on without it.";
  - the run ends: the tool error "The run ended before anyone answered, so <tool> did not run.";
  - **`MCP_APPROVAL_TIMEOUT_SECONDS` pass (default 300, so 5 minutes; at most 540):** the approval expires, and the call answers the tool error "Nobody answered the approval for <tool> within 5 minutes, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message."
  - the agent hangs up: the approval expires.
  - The three refusals (denied, the run ended, expired) also carry `_meta: { "otterflo": { "approval": "denied" | "canceled" | "expired" } }` beside the text, so a client can show the step as refused rather than failed (the built-in agent's runner does: `contracts/builtin-agent.md`). Agents still read why from the text. Other tool errors carry no `approval`.
- After two approvals of a run expired, its calls that need an approval are refused at once, so an unattended run doesn't wait again and again.
- The timeout stays below the agents' own MCP call timeout (10 minutes: OpenCode's config, `MCP_TOOL_TIMEOUT` for Claude Code; `approvalTimeoutSeconds` plus a minute for the built-in agent), so the agent hears the server's answer. Codex's default is 60 seconds and can't be set over ACP yet.
- **Allowed:** the tool runs.
- **Only the card's own answer.** Nothing lets a held call through but the answer to its own card: there are no grants a call can carry. Every run works in a sandbox, so run tokens reach the MCP server only on its internal path, `/internal/mcp`, through the gateway; on the public `/mcp` they get `403`.
- Agents don't ask before the Otterflo MCP tools themselves (the runner gives coding agents `otterflo:*` Allowed, and the Off tools Off; the built-in agent never asks), so a call makes one card, held by the server.
- Approvals the server holds are answered like any other: `POST /v1/approvals/:id`. The decision reaches the holding API instance over Redis pub/sub (`otterflo:mcp-approvals`); the held call also reads the approval every 2 seconds.
- **Task runs** reach their task's team only, files and tasks alike: the storage token behind the file tools covers that team's folder, and the task tools work in that team (`contracts/product-api.md`, "MCP server"). Chat runs reach what their person does.
- A run token's MCP sessions end with the run, and last no longer than the token. Its requests count against the same budget as an API key's: 600 a minute.

## Runner (`apps/runner`)

- One Rust program, the runner, carries out every run (`docs/architecture.md`, "Runners"). Several runners can share the work. Its settings are in `apps/runner/README.md`.
- It takes runs from the product API, which enqueues them on the Redis stream `otterflo:runs`, and reports progress by appending events to `otterflo:run-events` ("Runner protocol"). The API serves those to clients and writes messages and steps to its own tables.
- **Remote mode** (`otterflo-runner remote`, `contracts/remote-runners.md`): the same program on a customer's machine, for the runs sent to it (`where: "runner:<id>"`). It dials out over HTTPS with a runner token, claims each run, and makes the same calls with the run's lease at public paths (`/v1/runner/runs/:runId/…`) instead of the service token and Redis. A run sent to a remote runner never goes on `otterflo:runs`, and its context has no model key: the runner uses its own.
- Every run gets a sandbox. The built-in agent is its own image speaking ACP (`contracts/builtin-agent.md`); coding agents run in theirs ("Agent kinds").
- It acts with tokens the API mints for the run: MCP access as "<agent> for <person>", and storage tokens that read what the person can open and write only where the run may change files (`contracts/access-token.md`, "Run tokens").
- Model providers come from the workspace's settings, and every model call goes through the runner's model proxy, so no real key enters a sandbox ("Model proxy"). A development fallback reads `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` from the runner's environment (in development, `apps/runner/.env`, which is never committed). Tests use scripted models.
  - The fallback serves only a model the workspace has no provider for (the context's `model.providerId` is null), at the provider's own address. It never serves a workspace that added its own provider, and never goes to a `baseUrl` a workspace chose.
  - A workspace key the API can't decrypt (`model.keyUnreadable`) fails the run: "The <provider> key saved for this workspace can't be read, so the run can't call the model. An owner or admin can add the key again under model providers."
- It enforces the budget: when `maxCostCents` or `maxMinutes` is reached, it stops the run with status `stopped` and a reason. It borrows the run's money from the workspace's monthly budgets in slices, and stops the run when a slice is refused (`contracts/spend.md`, "Slices").

## Private model endpoints

`ALLOW_PRIVATE_MODEL_ENDPOINTS` (default `true`) says whether model providers may use addresses on private networks, such as a local model server on a self-hosted install. Set it the same in the API and the runner.

- When it is `false`, a `baseUrl` (OpenAI-compatible, or OpenAI through a proxy) is refused if its host is, or resolves to, an address that is private, loopback, link-local (where cloud metadata lives), unspecified, carrier-grade NAT, multicast or reserved, in IPv4 or IPv6, including IPv4 inside IPv6. A host counts as private when any of its addresses is.
- The API checks when a provider is saved (`400`). The runner's model proxy checks each call as it connects to the provider, so a name can't point somewhere else between the check and the call; the agent gets `403`. The proxy never follows a redirect: a provider's `3xx` goes back to the agent as it is.

## Runner protocol

The API and the runners talk through three Redis streams and three internal endpoints.

| Stream | From → to | Entry fields |
|---|---|---|
| `otterflo:runs` | API → runner (consumer group `runner`) | `runId` |
| `otterflo:run-control` | API → runner (consumer group `runner`) | `runId`, `type` (`resume`, `stop`, `hold` or `release`), `approvalId`, `decision`, `message`, `by`. `resume` has all four (`by` is JSON `{ userId, name }`, `message` is empty when there is none). `hold` and `release` have `approvalId`: the MCP server holds one of the run's tool calls for that approval, or no longer does, and the runner stops the run's clock meanwhile |
| `otterflo:run-events` | runner → API (consumer group `api`) | `runId`, `type` (an event name from "Events"), `data` (a JSON string). The API adds its own events (`approval.resolved`, `run.stopped`, and the MCP server's `approval.requested`) here too, so a run's events are numbered in one order |

- **Context.** The runner reads what a run needs with `GET /internal/runs/:runId/context`, using the agents service token (`AGENTS_SERVICE_TOKEN`). The decrypted key stays in the runner's memory. It is never logged, never written to Redis, and never enters a sandbox.
  - `model.providerId` is the workspace's model provider that serves the run's model, or null when it has none: only then may the runner's development key serve it ("Runner"). `model.keyUnreadable` is true when that provider has a key the API can't decrypt; `apiKey` is null then, and the run fails with a message saying so.
  - The runner tries the context again while the API is unreachable or answers `5xx` (an API restart), for about a minute. A run whose context can't be read ends with `run.failed`.
- **Context, in full.** `{ run, instruction, history, model: { provider, id, apiKey, baseUrl, providerId, keyUnreadable, prices }, mcp: { url, token, expiresAt }, rules, budget, spend, person: { userId, name }, workspace: { id, name }, folder, storageUrl, fastModel, approvalTimeoutSeconds, session, repos, secrets, workspaceMap }`. `workspaceMap` is the inline workspace map, as Markdown, or null: a task run's team folder; a chat run's folders its person can open, narrowed in an already shared chat to what every reader can open, which count as used from the run's start (`contracts/workspace-map.md`, "The run context"). The runner reads the context before it sends `run.started`. `session` is `{ id, key }`: the run's session ("Sessions"), or null. `repos` is the GitHub repos mounted in a task run's folder, each with its branch and a token for the git proxy (`contracts/github.md`, "Runs"), or `[]`. `secrets` is `[{ name, valueRef, ask, scope }]`: the workspace's secrets the run may get, by reference, never their values; the runner fetches the values right before the agent starts (`contracts/secrets.md`, "API to runner"), or `[]`. `model.prices` is the workspace's prices for the provider's models, `[{ model, input, output, cachedInput }]` in US dollars per million tokens, for models the runner's table doesn't price. `spend` is `{ borrow: true, sliceCents }` when the run spends money from the workspace's budgets, else null (`contracts/spend.md`, "Slices"). `fastModel` is `{ provider, id }`: where an agent's small, quick calls go ("Fast model"). `approvalTimeoutSeconds` is `MCP_APPROVAL_TIMEOUT_SECONDS`: how long a card waits. `history` is the chat's earlier messages, oldest first: `[{ role: "user" | "assistant", content, name }]`, as the run's person reads the chat: agents' messages hidden from them in a shared chat are left out (`contracts/chat-sharing.md`), and earlier runs with `posts` add their summaries ("Posts and the session"). `instruction` adds the paths of attached files, and for a coding agent's run with `posts`, the line about `post_message` ("Posts and the session"). `rules` have the run's mode applied, capped at the workspace's `maxRunMode`. `folder` is the workspace folder a task run works in (its project folder, or its team folder), as the task is now, such as `/Marketing/Spring launch`; it is null for chat runs. A coding agent's run copies it in. `storageUrl` is the storage service as the API reaches it (`STORAGE_INTERNAL_URL`). `404`: the run is gone; `403`: its person left the workspace.
- **Storage tokens.** `POST /internal/runs/:runId/storage-token` (agents service token) returns `{ token, expiresAt }`: a storage token for the run's agent, as "<agent> for <person>", with `list` and `read` on what the person can open, narrowed for a task run to what every member of its team can open and for a chat already shared when the run started to what every reader can open, and `write` only on a task run's folder's share root (`contracts/access-token.md`, "Run tokens"). Tokens live 10 minutes; the runner asks again as it needs, and tries again for about a minute while the API is down, as for the context. `404`: the run is gone; `409`: the run's last event is stored; `403`: the person left the workspace, or can no longer reach a task run's folder. Chat runs get tokens too since 2026-11-27 (before, `400`), for their workspace view; one whose narrowing leaves no root gets a token with none. A remote runner's route (`POST /v1/runner/runs/:runId/storage-token`) is unchanged: a task run's folder's root only, and `400` for a chat run, as a remote runner never mounts the view.
- **Approvals that time out.** `POST /internal/runs/:runId/approvals/:approvalId/expire` (agents service token): a card of the runner's that nobody answered within `approvalTimeoutSeconds`. The card expires and the API adds `approval.resolved` with `status: "expired"`. It returns `{ status: "expired", decision: null, message: null, expired }`, or, when the person decided first, `{ status: "allowed" | "denied", decision, message, expired }`, and the runner uses that decision. `expired` counts the run's expired approvals, this one included. A card not stored yet expires when it is. `404` for ids that aren't UUIDs.
- **`/internal` is never public.** The runner calls the API inside the network (`API_INTERNAL_URL`, `http://api:4302` in Docker). The public proxy answers `404` for `/internal` on the API's host, in any letter case, in development as in production.
- **Numbering.** The API numbers events (`seq`) as it stores them. The runner sends them in order and does not number them.
- **Approval ids.** The runner creates the ids of its own cards (UUIDs, for coding agents' own tools) and sends them in `approval.requested`, so it can match the `resume` that answers each one. The MCP server makes its own for the calls it holds; it answers those itself, so no `resume` goes to the runner for them.
- **MCP access.** `mcp.token` is a token the API mints for the run. With it, the API's MCP server acts as the person who started the run, applies the run's rules ("Rules on the MCP server"), and records changes as "<agent name> for <person>".
  - Format: `ofr_…` (HMAC-signed by the API). Only the MCP server takes it, not the REST API.
  - Every run works in a sandbox, and its agent can't fetch another token, so it gets one for the whole run: it lives 24 hours plus `maxMinutes`, and stops working as soon as the run ends (or is asked to stop).
  - `mcp.url` is `API_INTERNAL_URL` (else `API_PUBLIC_URL`) plus `/internal/mcp`; run tokens get `403` on the public `/mcp`. When `SANDBOX_MCP_URL` is set, sandboxes use it instead: the MCP gateway, which forwards to the API's `/internal/mcp`.
  - The agents keep one MCP call open longer than the server holds a call for an approval, so they hear the server's answer: the built-in agent `approvalTimeoutSeconds` plus a minute (`contracts/builtin-agent.md`), coding agents 10 minutes.
- **Several API instances.** One instance at a time reads `otterflo:run-events`: the one holding a Postgres advisory lock, which it also writes with. Every instance serves server-sent events, told of new events over Redis pub/sub (`otterflo:run-events:live`). Its connection uses TCP keepalives on both ends and a statement timeout, so a network partition frees the lock within about a minute.
- **What is stored.** Text in events loses NUL and any half character (a lone UTF-16 surrogate becomes U+FFFD), and is cut by characters, never in the middle of one. The runner keeps and streams at most 204,800 UTF-16 units of one message; the rest is dropped. An entry Postgres still can't store is kept aside in `run_event_failures`, acknowledged, and the stream moves on; a run's last event that can't be stored is replaced by one that ends the run, without what was lost.
- **Run ended.** Inside the API, `RunsService.onRunEnded(listener)` gets `{ runId, workspaceId, kind, chatId?, taskId?, status, summary, changedFiles, startedBy }` once a run's last event is stored. The instance that reads the stream calls the listeners beside its event loop, a few runs at a time, so a slow listener holds up no events. They are called at least once: when one throws, or the instance stops first, all of the run's listeners are called again later (after 30 seconds, then twice as long each time, up to an hour), until every one succeeds. Listeners must be safe to repeat, and should throw only for what another try can fix.
- **The runner's records.** Each runner keeps a record of its runs and a heartbeat in Redis (`otterflo:runner:*`, its own keys). A claim makes a run start once, whichever runner reads it. A runner that starts again ends the runs it still has on record (`run.failed`, "The runner stopped while <agent> was working on this run. It can't pick up where it left off yet, so start the run again.") and removes the sandboxes and networks it left behind, except its sessions' ("Sessions", "Runner restarts").
- **Runners that stop answering.** Each runner renews its heartbeat every 15 seconds. Another runner takes a runner whose heartbeat is 90 seconds old as gone, and ends its runs the same way.
- **What the runners can run.** Each runner keeps the Redis hash `otterflo:agents:available` up to date: field `<harness id>|<runner>`, value until when (ms since the epoch) it can run that harness, and `sandbox:docker|<runner>` while it can start sandboxes (Docker answers). It renews them every 30 seconds. The API turns a verified coding agent on while one of its fields is current, and says `no_sandbox` while no runner reports `sandbox:docker` ("Agents list"). The built-in agent is always on.
- **Budgets.** `maxMinutes` counts working time only, not time waiting for an approval: not the runner's own cards, and not calls the MCP server holds (`hold` to `release`). Cost comes from token usage, counted by the model proxy and priced with the runner's table (`apps/runner/src/prices.rs`); a model without a price has `costCents: null`, and only its time budget applies (a run with a monthly budget can't start on one: `contracts/spend.md`). Each call reserves its worst case before it goes out, so calls going at once can't pass `maxCostCents` ("Model proxy").
- **Slices.** `POST /internal/runs/:runId/spend/borrow` (agents service token) `{ spentCents, minCents, wantCents }`: the run borrows money from the monthly budgets that charge it. `200` `{ grantedCents, borrowedCents, heldCents }`; `403` `budget_spent` with `summary` when no grant of `minCents` fits; `409` once the run has ended. The run's last event settles it. `contracts/spend.md`, "Slices", has the rules.
- **Queued too long.** A run no runner picks up within 10 minutes fails, with a message saying so. A run sent to a remote runner is left to the runners' sweep, which names the runner ("The runner <name> is offline.": `contracts/remote-runners.md`, "Offline").
- **Claims.** Reading the context of a queued run claims it for the runner: from then on a stop goes to the runner (`stop` on `otterflo:run-control`) instead of ending the run at once. A run stopped before a runner read it reads as `stopped`, and the runner leaves it.
- **Stopped, never ended.** A run that is `stopped` with no `finishedAt` and no event for 10 minutes (a lost stop) gets `run.finished` with status `stopped` from the API, so its listeners run.
- **Cards left behind.** An MCP card still pending a minute past `expiresAt` (the API instance holding its call stopped) gets `approval.resolved` with status `expired` from the API, so the run moves on and the Inbox clears.
- **Answers that got lost.** When a run did nothing since a person answered one of the runner's cards (its last event is still that `approval.resolved`, a minute on), the API sends the `resume` again, at most every 5 minutes. A `resume` that arrives twice does nothing the second time.
- **Concurrency.** `RUNNER_CONCURRENCY` counts runs at work. A run waiting for a person (a card, or a call the MCP server holds) keeps its sandbox but takes no place, nor does a session between runs ("Sessions").

## Model proxy

Every agent calls its model through a proxy in the runner, so the real key never enters a sandbox.

- For each run, the runner makes a random token (`ofp_…`), kept only in its memory, and gives the agent the token as its API key and the proxy as its base URL: the root for Claude Code (it adds `/v1/messages`), and the root plus `/v1` for OpenAI-style coding agents and for the built-in agent (`contracts/builtin-agent.md`). The token works only while the run is active in that runner, and stops when it ends.
- The proxy forwards only model calls: Anthropic `POST /v1/messages`, `POST /v1/messages/count_tokens`, `GET /v1/models`; OpenAI-style `POST /chat/completions`, `POST /responses` (and `/responses/compact`, `GET /responses/:id`, `POST /responses/:id/cancel`), `GET /models`. With or without a `/v1` prefix. Anything else answers `404`.
- It checks the token (`401` when it is wrong or its run ended), refuses calls once the run's cost budget is spent, a monthly budget refused its slice, or the run stopped (`403`), puts the run's model in every call, injects the workspace's key (or the development key) and forwards the call to the provider: Anthropic, OpenAI, Google (through its OpenAI-compatible endpoint), Mistral, or the workspace's OpenAI-compatible base URL. Coding agents take every provider but Google; the built-in agent takes all five.
- A call that names the run's fast model keeps it ("Fast model"): that is how an agent's small, quick calls (Claude Code's small fast model) reach it. Every other call gets the run's model, whatever the agent asked for.
- **What a call may hold.** The proxy reads each call's body and passes only what it knows, so the provider can't reach the internet for the sandbox:
  - Top-level fields: the messages or input, the model, the sampling and output limits, tools and tool choice, streaming, reasoning, metadata, prompt caching. Others are left out, as is a `service_tier` billed above the price table (`priority`).
  - Tools: the agent's own (Anthropic tools with no type or `custom`; OpenAI `function`, and `custom` for the Responses API).
  - Content: text, images and documents sent inline, tool calls and results, thinking.
  - Refused with `400` and the reason: `mcp_servers` and MCP tools or blocks, code execution, other server tools, tool types it doesn't know, files kept on the provider's side, stored prompts (`prompt`) and background responses (`background: true`, which can't be counted while they run).
  - The provider's web search and web fetch, and content it fetches from a URL, pass only when the run may use the web: its `webfetch` rule is Allowed and the server allows sandboxes the internet (`SANDBOX_EGRESS`). Otherwise `400`. Web search passes only where it has a price (Anthropic's: $10 per 1,000 searches), with at most 5 uses a call unless the call says otherwise; web fetch with at most 5 uses and 20,000 tokens a page. A URL counts in every form a provider reads one (an `image_url` as text or `{ url }`, an `input_image`'s or `input_file`'s URL, inline data that is a URL instead of base64), in messages, tool outputs and predictions; `data:` URLs pass.
  - A Responses call that continues a conversation kept on the provider's side (`previous_response_id`, `conversation`) or refers to stored items (`item_reference`) is refused (`400`): the provider bills the stored conversation in full, but the proxy can count only what a call sends. The agents don't need them: OpenCode 2.3.2 sends the whole conversation over HTTP, and the built-in agent speaks Chat Completions.
- **Headers.** Only `content-type`, `accept`, `user-agent`, a well-formed `anthropic-version`, and the `anthropic-beta` values for prompt caching and the context window (`prompt-caching-*`, `extended-cache-ttl-*`, `context-1m-*`, `context-management-*`; `web-search-*` and `web-fetch-*` when the run may use the web) go on. Other betas and every `openai-beta` are left out. The agent's own credentials and cookies are never passed on; provider errors are passed back as they are.
- **The budget can't be overspent.**
  - A run has at most 4 model calls going at once; more wait for a place.
  - Before a call goes out, it reserves its worst case: its `max_tokens` (or 128,000 when it names none) for each choice it asks for (Chat Completions' `n`) at the model's highest output price, plus its input (its size in bytes, divided by 4, at the highest input price, as if all of it were written to Anthropic's prompt cache for an hour) and what its web tools may add. A call goes only while what the run spent plus what its calls in flight reserved stays within `maxCostCents`. Otherwise it waits for the calls in flight; with none left, it answers `403` ("This model call could cost up to $X, more than the $Y left of the run's spending limit of $Z, so Otterflo stopped the run.") and the run stops at its spending limit.
  - When the run's context has `spend`, the worst case must also fit in what the run borrowed from the monthly budgets. When it doesn't, the proxy borrows the difference, at least a slice (`contracts/spend.md`, "Slices"), one borrow at a time for the run. A refused slice lets the calls in flight finish and starts no other; then the waiting call answers `403` with the API's message, and the run stops, its summary naming the budget ("Stopped: Marketing's budget for November is spent."). An API that stays out of reach for about a minute counts as a refusal.
  - Every model call is counted, whatever the size of its answer. A successful call of a priced model whose final counts the proxy couldn't read (an answer without usage, a stream cut short, an agent that hung up) counts at its worst case. Reading a stored response (`GET /responses/:id`), counting tokens and listing models cost nothing and aren't counted.
- Streaming answers pass through as they come. On the way, the proxy reads the token counts (Anthropic's `message_start` and `message_delta`, Chat Completions' last chunk, which it asks for with `stream_options.include_usage`, and the Responses API's `response.completed`) and adds them to the run's usage, priced with the runner's table (`apps/runner/src/prices.rs`) at the model that made the call. Anthropic's prompt-cache reads cost the model's cached-input price, and its writes 1.25 times the input price for five minutes and twice for an hour (every write counts as an hour's when the answer doesn't split them); its web searches $0.01 each. A model the table doesn't have is priced with the context's `model.prices`. What the agent reports about its own cost is not counted.
- Its errors have the shape `{ "type": "error", "error": { "type", "code", "message" } }`, which both SDKs read.
- It listens on `MODEL_PROXY_HOST:MODEL_PROXY_PORT`; sandboxes reach it at `MODEL_PROXY_URL`, or at `MODEL_PROXY_PUBLIC_URL` on E2B ("E2B sandboxes").

## Git proxy

A task run whose folder holds a GitHub repo works on a git checkout of it (`contracts/github.md`, "Checkouts"). The sandbox reaches GitHub only through the runner's **git proxy**, a git smart-HTTP server like the model proxy, so no GitHub token enters it.

- **Where.** It listens on `GIT_PROXY_HOST:GIT_PROXY_PORT` (default `0.0.0.0:4311` in Docker, `127.0.0.1:4311` elsewhere), on the runner's container, which sandboxes reach as the model proxy's host. A repo's address there is `<GIT_PROXY_URL>/<owner>/<name>.git`. **On E2B** ("E2B sandboxes") sandboxes reach allowed hosts on port 443 only, so they reach it at `GIT_PROXY_PUBLIC_URL` instead, whose host joins the hosts an internal sandbox may reach; without it the proxy stays off there. Off with `GIT_PROXY_PORT=0`: then a run with repos fails, saying the runner can't check repos out.
- **Who.** Every request carries the run's token for that repo (`gitToken`, `Authorization: Bearer ofg_…`, from the checkout's settings file). It works only while the run is active in that runner, and only for its own repo: anything else is `401`. Paths other than `info/refs`, `git-upload-pack` and `git-receive-pack` of the repo are `404`.
- **Fetches** (`git-upload-pack`, protocol v0, v1 and v2, partial clone filters) are served from the runner's **mirror** of the repo: a bare repo per workspace and repo on the runner's disk (`GIT_MIRROR_DIR`). Before it answers, the proxy fetches what is new from GitHub into the mirror, at most every 10 seconds per mirror, with the upstream and header the API's GitHub provider gives for that repo alone (`POST /internal/runs/:runId/github/upstream`; `contracts/github.md`, "Providers"). Mirrors are never shared between workspaces.
- **Pushes** (`git-receive-pack`):
  1. **The run's branch only.** One update, of `refs/heads/<branch>` (`otterflo/<TASK-ID>-<slug>`). A delete, a tag, another branch or several updates at once are refused before anything is received, as `ng <ref> <reason>`, which git shows as "! [remote rejected] … (pushes go to otterflo/DEV-12-fix-the-login-page only)". The branch may be rewritten (a forced push): it is the run's own.
  2. The pack goes into a scratch repo of the run's, beside the mirror (its objects borrowed from the mirror), never into the mirror. Packs are checked (`receive.fsckObjects`), and a push holds at most 1 GiB.
  3. **The rule `git_push`** ("Rule keys"): Off refuses; Allowed goes on; **Ask** makes an approval card, "Push 3 commits to otterflo/DEV-12-fix-the-login-page", with the repo, the branch and the branch it goes to (`baseBranch`), the commits (sha and subject, at most 50), the files they change (at most 50, with each one's added and deleted lines in `fileChanges`), the lines added and deleted over the whole push (`additions`, `deletions`: git's `--numstat` from what the branch was, or from where it left the base branch; binary files count none) and whether it rewrites the branch, and waits like any of the runner's cards ("Approvals"): the run's clock stops meanwhile, and nobody answering in time refuses it. While it waits, git shows "Otterflo: waiting for Alex Morgan to approve this push…" every 20 seconds. An `always_allow` lets the run's later pushes go without asking, and saves the person's rule.
  4. Then the runner pushes the commits upstream with the provider's header (GitHub itself for the direct provider), with a lease on what the branch was there, so it never overwrites someone else's push. GitHub's refusal (a protected branch, a push someone made meanwhile) is passed back as `ng` with GitHub's reason. The mirror takes the new commit, and the API hears of the push (`POST /internal/runs/:runId/github/pushes`).
- **Accept edits doesn't cover `git_push`** (decided 2026-11-27): a push leaves Otterflo, can't be rewound from it, starts the repo's CI with its secrets, and notifies people, like the shell commands Accept edits still asks for. Full access covers it, as every tool that isn't Off.
- **When the run ends** the runner pushes what the agent committed and didn't push, and commits first what it left uncommitted, through the same proxy and the same rule (`contracts/github.md`, "Checkouts"). The pull request opens through the API.
- Nothing of the run's GitHub access outlives it: the proxy forgets its tokens and removes its scratch repos when the run ends. With sessions, the next run gets new tokens in the checkout's settings file.

## Storage proxy

**Built 2026-11-27, used only with `WORKSPACE_VIEW=fuse`** (`contracts/workspace-view.md`, "Runs"). The workspace view in a run's sandbox reads and saves files through the runner's storage proxy, as the agent calls its model through the model proxy, so no storage token enters the sandbox.

- **Where.** It listens on `STORAGE_PROXY_HOST:STORAGE_PROXY_PORT` (default port 4312; the host defaults to the model proxy's), and runs only with `WORKSPACE_VIEW=fuse`; `STORAGE_PROXY_PORT=0` turns it off, and the view with it. Docker sandboxes would reach it at `STORAGE_PROXY_URL` (default: the model proxy's URL with port 4312), but they always copy. **On E2B** sandboxes reach it at `STORAGE_PROXY_PUBLIC_URL` (`https`, port 443, at the root of its host), whose host joins the hosts an internal sandbox may reach. `fuse` on E2B without it leaves the view off, with a warning: runs copy.
- **View tokens.** For each run, the proxy holds the run's storage token from the API, and gives the sandbox view tokens in its place: JWTs signed with HMAC-SHA256 by a key the runner makes when it starts and keeps in memory only, with the storage token's `sub`, `ws`, `roots`, `run` and `exp`, plus `iss: "otterflo-runner"`, `aud: "otterflo-storage-proxy"`, `iat` and `jti`. The view reads `ws`, `exp` and `roots` from them, as from a storage token; storage refuses one (it isn't signed by the API).
- **Fresh every 20 seconds.** While a run is open on the proxy, the runner asks the API for a new storage token for it every 20 seconds, with no cache, keeps it for the proxy, and writes a view token made from it into the sandbox's token file (`/run/otterflo-view/token.json`, `0600`, the daemon's user's). So a root the person lost leaves the view within the view's access TTL, and leaves storage at the same time. When the API refuses (`403`, `404`, `409`), the proxy drops the run's storage token (requests get `401`) and the runner empties the file. While the API is out of reach, the last storage token is used until it expires.
- **Requests.** Each carries `Authorization: Bearer <view token>`. The proxy checks the signature, `aud`, `exp` (with 5 seconds of leeway) and that its run is open in this runner, else `401` (`{ "error": { "code": "unauthorized", … } }`). It forwards only the routes the view uses, with the run's storage token in place of the view token, to the storage service as the runner reaches it (the context's `storageUrl`): `GET /v1/tree`, `GET /v1/nodes/:id`, `GET /v1/resolve`, `GET /v1/nodes/:id/manifest`, `GET /v1/chunks/:hash`, and for save-back `POST /v1/uploads`, `PUT /v1/chunks/:hash`, `POST /v1/commit`, `POST /v1/nodes`, `PATCH /v1/nodes/:id`. Anything else is `404` (`not_found`), before the token is looked at. Request bodies hold at most 64 MiB.
- **Headers.** Only `content-type`, `accept` and `content-length` go on, and the query string as it is; storage's answer comes back as it is, with its status, `content-type`, `content-length`, `retry-after` and `etag`. Cookies and other headers are dropped both ways. Tokens are never logged.
- **When the run ends** it closes on the proxy: its view tokens stop working at once, and the runner empties the token file. A session's next run gets new ones.

## Registry proxy

**Built 2026-11-28** (decided by the founder the same day; `registry.yarnpkg.com` added the same day, also the founder's). A sandbox without the internet (`internal`) still installs packages: its package managers reach the public package registries through the runner's **registry proxy**, an HTTP `CONNECT` proxy that opens tunnels to those hosts and nothing else. It never reads inside a tunnel: TLS goes from the package manager to the registry, end to end, so no certificate of Otterflo's is involved and no package is changed on the way.

| Registry | Hosts, on port 443 only |
|---|---|
| npm (npm, pnpm, Yarn, Corepack) | `registry.npmjs.org`, `registry.yarnpkg.com` (Yarn's name for the same registry, which Yarn 1 lockfiles name) |
| PyPI (pip, uv) | `pypi.org`, `files.pythonhosted.org` |
| crates.io (Cargo) | `index.crates.io`, `static.crates.io`, `crates.io` |
| The Go module proxy | `proxy.golang.org`, `sum.golang.org` |
| RubyGems | `rubygems.org`, `index.rubygems.org` |

- **Where.** It listens on `REGISTRY_PROXY_HOST:REGISTRY_PROXY_PORT` (default port 4313, beside the storage proxy's 4312; the host defaults to the model proxy's). Docker sandboxes reach it at `REGISTRY_PROXY_URL` (default: the model proxy's URL with port 4313), on their own network, as they reach the model proxy. **On E2B** sandboxes reach allowed hosts by name on port 443 only, so they reach it at `REGISTRY_PROXY_PUBLIC_URL` (`https`, port 443), whose host joins the hosts an internal sandbox may reach ("What an E2B sandbox reaches"). That address is TLS in front of the proxy's port that passes the connection on as it is (a TCP proxy after TLS, such as nginx's `stream` module), not an HTTP proxy: the `CONNECT` must reach the runner. Without it, E2B sandboxes get no registry proxy. `REGISTRY_PROXY_PORT=0` turns it off.
- **Who.** Each run, and each dependency cache build ("Builds"), gets its own token (`ofi_…`), kept only in the runner's memory. It rides in the proxy's address as its user info, `http://otterflo:ofi_…@models.otterflo.internal:4313`, so package managers send it as `Proxy-Authorization: Basic`. It works only while its run or build is going in that runner; then it stops, and the tunnels it opened close. A missing or wrong token is `407`.
- **What passes.** `CONNECT <host>:443` for a host in the table, compared without letter case: not an IP address, not another port. The proxy looks the host up itself and connects only to a public address (never a private, loopback, link-local or reserved one: the rule for private model endpoints), then answers `200` and copies the bytes both ways. At most 64 tunnels at once per token; a tunnel idle for 5 minutes closes.
- **What is refused,** with `403` and the reason as the status line's text ("Otterflo: github.com is not a package registry this sandbox can reach"): any other host or port, an IP address, and any request that isn't `CONNECT` (plain-HTTP fetches through the proxy). A registry that can't be reached is `502`. The proxy keeps the hosts it refused for each token, for the run's events ("How a person sees a refusal").
- **Which sandboxes.** A coding agent's sandbox on `internal` (and an `internal` cache build) gets the proxy, through these variables on the agent's process and on the runner's installs:

| Variable | Value | Read by |
|---|---|---|
| `HTTPS_PROXY`, `https_proxy` | The proxy's address with the token | curl, pip, uv, Cargo, Corepack, Go, Bundler, git |
| `npm_config_https_proxy` | The same | npm, pnpm, Yarn 1 |
| `YARN_HTTPS_PROXY` | The same | Yarn 2 and later |
| `NO_PROXY`, `no_proxy` | The runner's own hosts (the model proxy, the MCP gateway, the git proxy, the storage proxy), `localhost`, `127.0.0.1`, `::1` | The same tools, and the agents' own clients, so model and MCP calls never go through it |
| `NODE_USE_ENV_PROXY` | `1` | Node's own `fetch` and `http`, which follow the variables above only with it: Corepack's downloads |

  A sandbox on `egress` has the internet and gets none of them: its installs go straight to the registries, git dependencies included. The built-in agent's sandbox gets none (it installs nothing). No `HTTP_PROXY`: the registries are HTTPS, and Otterflo's own addresses on Docker are plain HTTP.
- **Never a way around the rules.** The proxy doesn't decide `webfetch`: a run whose `webfetch` is Off still installs packages through it, as a run's own install step does ("Dependency caches"). It reaches registries only, so it gives no web access: a page, an API or a model provider is refused like any other host.

### What is blocked

The proxy reaches the hosts above and nothing else, so on `internal` these fail, with the tool's own error naming the proxy's `403`:

| What | For example | What to do |
|---|---|---|
| Git dependencies | npm `git+https://github.com/…` or `github:owner/repo`, Cargo `git = "…"`, pip `git+https://…`, a Go module fetched from its repo (`GOPROXY=…,direct`) | Publish it to its registry, or vendor it; or let the run use the web (`webfetch` Allowed, with `SANDBOX_EGRESS`) |
| Private registries and mirrors | `npm.pkg.github.com`, a company's Artifactory, pip's `--extra-index-url`, Cargo's alternative registries | The same. Their credentials would be the workspace's secrets, which installs never get |
| Downloads outside the registries | `node-gyp`'s Node headers from nodejs.org, browsers for Playwright or Puppeteer, binaries an install script fetches from GitHub releases | The same |
| Toolchains | rustup fetching a toolchain or a component a repo's `rust-toolchain.toml` names that the image doesn't have (static.rust-lang.org); Corepack fetching Yarn from repo.yarnpkg.com | The images carry Rust 1.100.0 with `rustfmt` and `clippy`, and point Corepack and Yarn at registry.npmjs.org (`COREPACK_NPM_REGISTRY`, `YARN_NPM_REGISTRY_SERVER`, `npm_config_registry`), so the usual cases need neither |

**Yarn 1 lockfiles install as they are** (decided by the founder 2026-11-28). Yarn 1 fetches each package from the URL its `yarn.lock` names, and Yarn 1's default writes `registry.yarnpkg.com` there, Yarn's own name for the npm registry, so that host is on the list too, and only that one: `repo.yarnpkg.com` (Corepack's default for Yarn 2 and later, above) and every other `yarnpkg.com` host stay refused. The images still point Corepack and Yarn at `registry.npmjs.org`, so Corepack fetches Yarn 1 itself (`packageManager: "yarn@1.22.22"`) and Yarn 2 and later from there. `tests/docker.rs` installs from a Yarn 1 lockfile with `registry.yarnpkg.com` URLs on `internal`.

### How a person sees a refusal

- **In the install step.** When the runner's install ("Dependency caches", "Run events") fails after the proxy refused a host, its summary names it: "npm ci failed (exit 1): … The sandbox reaches package registries only, and github.com isn't one: git dependencies and private registries need the web for this run (Fetch web pages, Allowed). The agent can install them itself."
- **In the run's summary.** A run whose sandbox was refused hosts ends with a note, after the agent's own words: "This run's sandbox reaches package registries only, so it could not reach github.com, nodejs.org." At most three hosts, and how many more.
- **For the agent.** Its instructions say installs reach the package registries only, and its shell commands get the tools' own errors, which carry the proxy's reason where the tool shows it.

## Agent kinds

The runner runs every agent in a sandbox, over ACP: the built-in agent (`otterflo`, its own image: `contracts/builtin-agent.md`), OpenCode and Claude Code, and Codex, wired but not offered. The sandbox images and the agents' versions are in `sandbox/`.

- Agent and harness ids are open-ended strings, listed in one registry, `packages/agent-registry` (`{ id, name, kind, harness, builtIn, verified, available, logo, personalSignIn, modelProviders, mcpClientNames, mcpClientNamePrefixes }`, and `clients`, deprecated: the same as `mcpClientNames`). A coding agent is one entry there. Its `available` is off by default; `agentsWith` and `findAgentWith` turn a verified one on while a runner reports that it can run it: it has Docker, and the agent's image is on the machine (`otterflo:agents:available`). Otherwise starting it answers `400` ("<agent> can't run tasks on this server yet"). Outside production, `DEV_VERIFIED_AGENTS` (comma-separated, such as `codex`) has the API treat those coding agents as verified, to try one end to end; with `NODE_ENV=production` it is ignored, with a warning at boot.
- `verified` is separate from the image: it says the agent ran a task end to end through Otterflo. OpenCode and Claude Code are verified. Codex is wired but not verified, so it stays off even when a runner has its image; set `verified` in the registry once it has run a task end to end.
- Assistants that work over MCP are entries too (`kind: "mcp"`, `harness: null`): ChatGPT, Claude, Gemini, Grok, Grok Bot, Muse, Kimi, DeepSeek, Manus, Perplexity Computer, Cue, Replit Agent, Claude Duet, OpenClaw, Hermes Agent, NanoClaw and Paperclip. They are never started; starting one answers `400`. Open-source ones (OpenClaw, Hermes Agent, NanoClaw) can become coding agents later.
- A run whose agent the runner can't run fails with a message: a built-in run without its image says the image is not on this machine.
- **Rule keys the runner reads** for a coding agent's own tools:
  - `*`.
  - Sandbox tools: `shell` (also `bash`), `edit` (also covers write and patch), `read`, `glob`, `grep`, `skill`, `webfetch`. `glob`, `grep` and `skill` follow `read` unless set.
  - MCP tools: by name (`write_file`), or as `<server>:<tool>` and `<server>:*`. Coding agents get `otterflo:*` Allowed and the Off MCP tools Off: the MCP server applies the run's rules to those calls itself.
  - A tool with no rule and no `*`: the read tools and the Otterflo MCP tools that only read run; the rest ask. Approvals carry the same key in `tool`, so `always_allow` saves a rule the next run reads.
  - A tool call is matched by its name, then by its kind (`execute` is `shell`), and only then by a title that names an MCP tool: a title can be the command itself, so a command titled `otterflo_read_file` is still `shell`. The built-in agent's steps are matched by `_meta.otterflo.tool` only; coding agents' `_meta` is never trusted.
- **Denials and expiries.** ACP has no field for a reason, so the runner sends the person's words, or that nobody answered, as the next prompt.

### A coding agent's run

1. The runner finds where the run's model calls go ("Model proxy"), with the workspace's key or the development key ("Runner"). A run with no key, a key that can't be read, or a provider coding agents can't use, fails before any sandbox is made.
2. It opens a proxy token for the run and starts the sandbox, or wakes the one its session already has ("Sessions"):
   - the model as the proxy's token and base URL, with the context's `fastModel` for the agent's small, quick calls when it differs from the run's model;
   - the network: `egress` when the run's `webfetch` rule is Allowed (its own rule, the workspace's, or the mode's) and the server allows it (`SANDBOX_EGRESS`), else `internal`: a network of its own, where the sandbox reaches the MCP gateway and the model proxy by name, and the public package registries through the registry proxy ("Registry proxy"), and nothing else;
   - the Otterflo MCP server at `SANDBOX_MCP_URL`, with the run's token;
   - the context's `folder`, copied in from `storageUrl` with storage tokens from `POST /internal/runs/:runId/storage-token`, into `/workspace`. A session's later runs refresh it instead ("Sessions", "Files"). On E2B the person's whole tree is mounted at `/workspace` instead (`WORKSPACE_VIEW=fuse`, E2B's default since 2026-11-28), read on demand, for task and chat runs; a task run's agent starts in its folder there (`contracts/workspace-view.md`, "Runs"). Its storage requests go through the storage proxy ("Storage proxy").
   - the context's `workspaceMap`, written into `/workspace` after the copy: as `AGENTS.md` and `CLAUDE.md`, or in `.otterflo/MAP.md` with a line added to the folder's own `AGENTS.md` or `CLAUDE.md`. Generated files say so in their first line and are never saved back, nor is the added line (`contracts/workspace-map.md`, "Coding agents").
3. The image's files are read only. The sandbox writes only to tmpfs volumes of its own, which count toward its memory limit and go with it: the workdir (1 GiB), the agent's home (512 MiB), `/tmp` (512 MiB), `/var/tmp` (256 MiB), `/run/lock`, and the folders where the runner puts the agents' settings. So a run can't fill the Docker host's disk.
   - Claude Code's sandbox gets no `.claude/` folder or `.mcp.json` from the workspace's files, and saves none back: they would set its MCP servers, settings and hooks. Claude Code runs with tool search and experimental betas off (`ENABLE_TOOL_SEARCH=false`, `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`): the model proxy would refuse what they send.
4. The agent's events become the run's events; its permission requests become approval cards and wait in the runner until `resume` answers them or they expire ("Approvals").
5. A stop, or a spent budget, cancels the agent. The runner saves the changed files back and keeps the sandbox for the session's next run (a run without a session: removes it and its network). The run ends with `run.finished`, with `changedFiles` and `conflicts`, or `run.failed`. The proxy token closes.
   - Save-back first stops the agent's processes, so nothing changes files while they are read.
   - A file that can't be read or saved is skipped, with the reason, and the rest are still saved, up to 10,000 files and 500 MiB, changed files first. A file renamed only in case is renamed in the workspace, not saved as a new file.
   - When the storage service stays out of reach, the run fails. A session's sandbox keeps the files, and its next run saves them ("The changed files could not be saved: … They stay in the session's sandbox, and its next run saves them."). A run without a session keeps its sandbox for an hour so the files can be recovered; a runner that starts again leaves it alone until then.
   - The run's summary is the agent's own words, then its notes (an agent that stopped at its limit for one turn: "The agent stopped at its limit for one turn, so the work may be unfinished."), then what was not saved: "Not saved: <path> (<reason>)", "Deleted in the sandbox but kept in the workspace: <paths>", and "The changed files could not be saved: <why>", after the notes on conflicts. A list names three files at most, and how many more. This holds however the run ends.

The built-in agent's run differs: nothing is copied in or saved back (it works only through the MCP server's tools), the runner writes its run file, and its approvals all wait at the MCP server ("Rules on the MCP server"). `contracts/builtin-agent.md` has the rest.

**Not built yet: reattach.** An ACP agent's connection ends with the process that held it, so nothing picks a run up after its runner stops. A runner that stops on purpose (`make down`) ends its runs first, saving the files they changed; one that crashes or is rebuilt has its runs failed when it starts again, or by another runner once its heartbeat is stale ("The runner's records"). Their cards are canceled, and their MCP and proxy tokens stop working. Their sessions stay ("Sessions", "Runner restarts").

## Sessions

**Status: built 2026-11-27** for server runners with Docker sandboxes; the E2B provider implements the same sandbox interface (`apps/runner/src/e2b.rs`). Remote runners keep one sandbox per run, and their runs' contexts have no `session`, unless they are servers that keep sessions (built 2026-11-28: `contracts/run-locations.md`, "Sessions on a server"). Proposed 2026-11-28 (`contracts/run-locations.md`, "Continuity"): sessions on remote runners, session keys per place, `session.missed` for a session another place ran past, and Run's `location`, `fallback` and `waiting`.

A sandbox belongs to a **session**, not to one run: one session per chat and person, and one per task and person. The session's runs share its sandbox, which is paused between them instead of made again for every message.

### Session

| Field | Notes |
|---|---|
| `id` | UUID. A session that starts over (Start fresh, a new folder) gets a new one |
| `workspaceId` | |
| `kind` | `chat` or `task` |
| `chatId` or `taskId` | Whichever it belongs to |
| `person` | `{ userId, name }`: whom its runs act for. Only they see it |
| `state` | `ready`, `paused`, `resuming` or `gone` (below) |
| `agent` | `{ id, name }` of its last run |
| `folder` | The workspace folder its sandbox holds a copy of (a task run's folder), or null |
| `lastRunId` | |
| `lastUsedAt` | When a run last started or ended in it |
| `stateSince` | When its `state` began, such as when it paused ("Paused since 4:12 PM"). A runner report that changes nothing is not saved, so it stays put |
| `expiresAt` | `lastUsedAt` plus `SESSION_TTL_HOURS`, or null once it is `gone` |
| `createdAt`, `endedAt`, `endReason` | `endReason`: `start_fresh`, `expired`, `deleted` (its chat or task), `access_lost`, `folder_changed`, `sandbox_lost`, `machine_gone` (its person's cloud machine went: "A person's cloud machine"), or null while it lasts |

### States

| State | What it means |
|---|---|
| `resuming` | A run is starting it: making its sandbox, or waking a paused one |
| `ready` | Its sandbox is running: a run works in it, or it waits for the next one |
| `paused` | Its sandbox is paused: no CPU, its disk kept (and its memory where the provider can: Docker can) |
| `gone` | It ended. The next run in its chat or task, for its person, starts a new session |

### Lifetime

- **Pause.** A session's sandbox is paused once it has had no run for `SESSION_IDLE_SECONDS` (default 120). The next run wakes it (`resuming`, then `ready`).
- **Evict.** A runner keeps a limited number of paused sandboxes ("Paused cap"). Past it, the least recently used ones are saved and removed; their sessions last, and their next runs start in new sandboxes.
- **End.** A session ends (`gone`), and its sandbox is removed, when:
  - it was not used for `SESSION_TTL_HOURS` (default 24): `expired`;
  - its person asks to start fresh: `start_fresh`;
  - its chat or task is deleted: `deleted`;
  - its person loses access to the chat, the task's folder or the workspace: `access_lost`;
  - its sandbox is gone (Docker restarted, the provider removed it): `sandbox_lost`.
- **What carries over between runs.** The sandbox's disk (the workdir with the folder's copy, the agent's home, its temporary folders) and, where the provider can, its memory: processes the agent left running keep running once it wakes. The agent's conversation goes on through ACP `session/load` when the agent offers it (`agentCapabilities.loadSession`): the runner loads the session the last run used, with the new run's MCP server and token, and nothing the agent replays while loading becomes an event. Otherwise each run starts a new ACP session, with the context's `history`, as before. The run's MCP token, proxy token and settings files are new for every run: nothing of an earlier run's access carries over.
- **Concurrency.** A session between runs, paused or not, takes no place in `RUNNER_CONCURRENCY`. One run works in a session at a time.

### Which session a run gets

The API finds or makes the session as it creates the run, by its **key**: `chat:<chatId>:<userId>` or `task:<workspaceId>:<taskId>:<userId>`. The run's context carries it ("Runner protocol").

- **A changed person or folder never reuses a session.** The person is part of the key. A task run whose folder (its path or its share root) differs from its session's starts a new session; the old one ends with `folder_changed`.
- A run for another agent, or with another network (its `webfetch` rule changed, or the server's `SANDBOX_EGRESS`), or on a runner with another `WORKSPACE_VIEW`, keeps the session but gets a new sandbox: the runner removes the old one first. Its agent's conversation starts again, with `history`.
- A run sent to a remote runner has none, unless the runner is a server that keeps sessions (`contracts/run-locations.md`, "Sessions on a server"): its key is then the server's own.

### Files

- **The first run** copies the folder in, as a run always did ("A coding agent's run").
- **A later run** refreshes the copy from storage before the agent starts, against the versions the session last synced (the copy-in, then each save-back):
  - a file whose version changed in the workspace is written into the sandbox, when the sandbox's copy is still the one last synced;
  - a file the sandbox changed and never saved (its own unsaved edit) is never overwritten: it counts as a conflict when save-back saves it, as today;
  - a file deleted or moved in the workspace is removed from the sandbox, unless the sandbox changed it (then save-back reports it as a conflict: "It was moved or deleted during the run.");
  - files whose version didn't change are left alone, and nothing else is read.
- **Save-back** at the end of each run works as today, and records the versions it saved for the next refresh.
- A file the sandbox deleted stays deleted there: each run's summary says "Deleted in the sandbox but kept in the workspace" again, until someone starts fresh.

### Start fresh

The web app shows a person's own session in the chat or task header (W118): Ready, Paused (with "Paused since …") or Resuming, and nothing once it is gone. Start fresh sits in the chat's and the task's menu, behind a confirmation of what stays (the chat, saved files, branch and commits) and what is cleared (installed tools, unsaved scratch work, open programs). The screens never say "sandbox".

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/chats/:chatId/session` | | `200` `{ session }`: the caller's own session in the chat, or `null`. `404` for a chat the caller can't open |
| `DELETE /v1/chats/:chatId/session` | | `204`: "Start fresh". The caller's session in the chat ends (`start_fresh`) and its sandbox is removed; the next message starts a new one. `204` also when there is none. `409` while a run is going in it |
| `GET /v1/tasks/:taskId/session?workspaceId=` | | `200` `{ session }`, as for a chat. `404` for a task the caller can't see |
| `DELETE /v1/tasks/:taskId/session?workspaceId=` | | `204`, as for a chat. `409` while a run is going on the task for the caller |

### Runner protocol for sessions

- **Context.** `session`: `{ id, key }`, or null (a run on a remote runner that keeps no sessions, or a run from before sessions).
- **State.** `POST /internal/sessions/:sessionId/state` (agents service token) `{ state, sandboxId, reason }`: the runner says what became of a session's sandbox. `state` is `resuming`, `ready`, `paused` or `gone`; `reason` goes with `gone` (`expired`, `sandbox_lost`). `204`; `404` for an unknown session. An ended session stays ended: later reports are ignored.
- **Ended.** The API adds each session it ends to the Redis sorted set `otterflo:sessions:ended` (member: the session id, score: when, in ms since the epoch). The runner holding it removes its sandbox and takes the entry out; entries no runner holds go after `SESSION_TTL_HOURS`.
- **The runner's records.** Each session's record is in the Redis hash `otterflo:runner:sessions` (field: the key; value: JSON with the session id, the runner that holds it, the provider, the sandbox id, its image, network and workdir, its state, when it was last used, the folder and the versions last synced, and the agent's ACP session id). The warm pool is in `otterflo:runner:warm` (field: the sandbox id). Only runners read them.
- **Sweeps.** Each runner sweeps its sessions every 10 seconds: it pauses those idle for `SESSION_IDLE_SECONDS`, removes those unused for `SESSION_TTL_HOURS` or ended by the API, and takes over the sessions of a runner whose heartbeat is stale. A session's sandbox carries the label `dev.otterflo.session` (the session id, or the warm sandbox's own id) instead of `dev.otterflo.run`.
- **Storage for an evicted session.** `POST /internal/sessions/:sessionId/storage-token` (agents service token) returns `{ token, expiresAt }`: a storage token for the session's person, as "<agent> for <person>" (the session's last agent), for the share root of its folder only: unlike a run's (`contracts/access-token.md`, "Run tokens"), it reaches no other root. The runner saves an evicted session's unsaved edits with it ("Paused cap"). `404`: no such session, or it ended; `400`: a chat's session, which holds no folder; `403`: its person left the workspace or can no longer reach the folder.
- **Runner restarts.** A runner that starts again keeps its sessions and reconnects to their sandboxes when their next run comes. It removes only the sandboxes no record holds: those of runs without a session, and orphaned session sandboxes. A run cut short by a crash leaves its unsaved edits in the session's sandbox, and the session's next run saves them.

### Warm pool

`SESSION_WARM_POOL` (default 0, also in development) keeps that many paused, empty sandboxes for each agent image the runner can run, on the internal network. A new session takes one when its run's image and network match, instead of making a sandbox; the runner makes another to fill the pool. Warm sandboxes are removed after `SESSION_TTL_HOURS`, and when their image is no longer the agent's.

### Paused cap

Paused Docker sandboxes keep their memory (and their tmpfs files, which count as memory), so a runner keeps only so many of them. **Docker only:** E2B pauses sandboxes on its own machines, with their memory there, so a runner on E2B has no cap; E2B's plan sets how many sandboxes may be paused, and its paused retention how long.

- **Limits.** `SESSION_MAX_PAUSED` (default 20; 0: no limit) paused sandboxes per runner, and `SESSION_PAUSED_MEMORY_MB` (default 0: no limit) for the memory they hold together, as Docker measures each one as it pauses (its memory use, less the file cache it can drop).
- **Who goes.** After each sweep, while a runner is over either limit, it evicts its paused sessions that were used longest ago first. A session a run works in, or that is waking, is never evicted.
- **Eviction.** The runner wakes the sandbox and saves what it holds that was never saved, as save-back does at the end of a run, with a storage token for the session ("Storage for an evicted session"): edits a save-back couldn't save (the storage service was down) are saved, and a file someone else changed since is left as it is, a conflict, and goes with the sandbox. Then it removes the sandbox. When the save can't be done (the storage service is out of reach), the sandbox stays, paused, until a later sweep saves it, and the next least recently used goes instead.
- **After.** The session lasts, with its key, id and record, and the API still reads it as `paused`. Its next run starts in a new sandbox, with the folder copied in again and a new ACP session (with `history`), so it takes a little longer. Its sandbox's agent conversation, installed tools and running programs are gone, as after Start fresh.

### Settings

| Variable | Default | Where |
|---|---|---|
| `SESSION_IDLE_SECONDS` | `120` | Runner |
| `SESSION_TTL_HOURS` | `24` | Runner and API: set it the same in both |
| `SESSION_WARM_POOL` | `0` | Runner |
| `SESSION_MAX_PAUSED` | `20` (0: no limit) | Runner, Docker only ("Paused cap") |
| `SESSION_PAUSED_MEMORY_MB` | `0` (no limit) | Runner, Docker only |

## E2B sandboxes

**Status: built 2026-11-27; the spike ran against E2B on 2026-11-28** (`apps/runner/README.md`, "E2B": FUSE, pause and resume, the allowlist and a coding agent's run through tunnels all work). **2026-11-28:** the templates have FUSE, and runs on E2B mount the workspace view by default ("Templates"; `contracts/workspace-view.md`, "Runs"). Docker stays the default, for development and self-hosting, and always copies, with no new privileges. `SANDBOX_PROVIDER=e2b` runs a server runner's sandboxes on E2B instead. Remote runners always use Docker.

In the hosted cloud, many customers' code shares machines, so each sandbox is a Firecracker microVM at E2B, not a container. The runner stays in charge of everything else: the model proxy, approvals, budgets, sessions and save-back. Nothing about a run changes for the API or for the agents.

### How the runner drives E2B

E2B has no Rust SDK, so the runner speaks E2B's two HTTP APIs itself (`apps/runner/src/e2b.rs`):

| API | Address | Auth | What the runner uses |
|---|---|---|---|
| Platform | `E2B_API_URL` (`https://api.e2b.app`) | `X-API-Key` | `POST` and `GET /v2/sandboxes`, `GET` and `DELETE /sandboxes/:id`, `POST /sandboxes/:id/pause`, `POST /v2/sandboxes/:id/connect`, `POST /sandboxes/:id/timeout`, `PUT /sandboxes/:id/paused-retention`, `GET /templates/aliases/:name`, `GET /templates/:id/tags/exists`, `GET /health`; for dependency caches, `POST /sandboxes/:id/snapshots` and `DELETE /templates/:id` ("Dependency caches") |
| envd, inside each sandbox | `https://49983-<sandbox id>.<domain>` | `X-Access-Token` from the create or connect answer. `Authorization: Basic` names the user (root, or by default the template's user) | `process.Process/Start` (Connect protocol, JSON, server streaming over HTTP/1.1), `SendInput`, `CloseStdin`, `SendSignal`; `GET` and `POST /files` |

### The sandbox interface on E2B

| `Sandbox` or `SandboxProvider` | On E2B |
|---|---|
| `create` | `POST /v2/sandboxes` from the agent's template, then the lockdown ("Root", below), with: the network ("What an E2B sandbox reaches"); the env vars, after the template's own `ENV` steps (E2B gives those to the template's build steps only, so without them the agents' settings, such as `OPENCODE_DISABLE_PROJECT_CONFIG`, and the package managers' `PATH` and `RUSTUP_HOME` would be missing; found and fixed 2026-11-28); the labels as metadata, plus `dev.otterflo.sandbox=1`, the workdir and the network; a time to live of `E2B_SANDBOX_TIMEOUT_SECONDS`; auto-pause on timeout; and a paused retention of `E2B_PAUSED_RETENTION_SECONDS`. `429` waits for `Retry-After`. A template E2B doesn't have fails like a missing image |
| `exec` | `Start` with the command as given (no shell), wrapped in `timeout` when it has one, as on Docker |
| `spawn` | `Start` with stdin open. What the runner writes goes through `SendInput`, in order; closing stdin sends `CloseStdin` |
| `write_files` | One tar archive per 64 MiB, uploaded and unpacked as root, so each file gets its owner and mode as on Docker: the sandbox user's, or root's for read-only files (`0640`, the user's group) |
| `read_file` | `GET /files` as root, read only up to the limit |
| `keep_until` | Sets the time to live to the time kept (at most `E2B_MAX_TIMEOUT_SECONDS`), and the paused retention to an hour, so E2B removes the sandbox after that |
| `stop` | `DELETE /sandboxes/:id`. A sandbox that is gone already is fine |
| `pause` | `POST /sandboxes/:id/pause`, with memory. A busy node (`503`) is tried again for about 15 seconds |
| `connect` | `GET /sandboxes/:id`, which must carry `dev.otterflo.sandbox=1`, then `POST /v2/sandboxes/:id/connect`, which resumes a paused one. A snapshot E2B can't restore with its memory is resumed from its disk, without its processes. `NotFound` when it is gone |
| `capabilities` | `pause` and `memory_snapshot` |

- **Time to live.** While the runner holds a sandbox, it renews its time to live every third of `E2B_SANDBOX_TIMEOUT_SECONDS`. A runner that stops leaves its sandboxes to time out: E2B pauses them, and deletes a paused sandbox nobody resumes after its retention.
- **Runtime.** E2B caps how long a sandbox runs without a pause: 1 hour on its Hobby plan, 24 hours on Pro. A run can't go longer.
- **Root.** E2B's template build ends by adding its own user, `user`, with passwordless sudo and no password, and by making /usr/local world-writable; no template step can undo either, and through either the agent's user could become root. So the runner, as root, locks `user`, removes its sudo and makes /usr/local root's again when it makes a sandbox, before any agent runs (about 0.2 s). The spike checks it: `su user` fails, and nothing under /usr/local is writable.
- **Disk.** The VM's disk is its own (10 GiB on Hobby, 20 GiB on Pro), so a run can't fill anyone else's; there are no tmpfs volumes. The image's files belong to root, and the sandbox user writes only where it may: the workdir, its home and the temporary folders.
- **Limits.** A sandbox gets its template's 2 vCPUs and 2 GiB unless the run asks for others. E2B has no process limit: the VM bounds them.
- **Sweeps.** The runner's sweeps list sandboxes by metadata and remove them, except a kept one (its time to live is far off) and, after a restart, its sessions' ("Runner restarts"): their `dev.otterflo.session` is in the metadata too. Kept sandboxes need no sweep after a restart: E2B removes them.

### What an E2B sandbox reaches

A sandbox runs in E2B's cloud, so it can't reach a model proxy or an MCP gateway on a private network, and E2B drops every sandbox's traffic to private and link-local addresses. So both get a public address, with TLS on port 443, that takes a run's token and nothing else:

| Variable | What it is | Without a run's token |
|---|---|---|
| `MODEL_PROXY_PUBLIC_URL` | The model proxy, such as `https://models.otterflo.example`: TLS in front of `MODEL_PROXY_HOST:MODEL_PROXY_PORT`. It stands in for `MODEL_PROXY_URL`: agents get it as their model's base URL | `401` |
| `SANDBOX_MCP_PUBLIC_URL` | The MCP gateway, such as `https://mcp.otterflo.example/mcp`: TLS in front of the gateway (`.docker/mcp-gateway`), which forwards `/mcp` with a run token to the API's `/internal/mcp`. It stands in for `SANDBOX_MCP_URL` | `401`, and `404` for any other path |
| `GIT_PROXY_PUBLIC_URL` | Optional: the git proxy ("Git proxy"), when E2B sandboxes check repos out. It joins the hosts an `internal` sandbox reaches | `401` |
| `STORAGE_PROXY_PUBLIC_URL` | Required with `WORKSPACE_VIEW=fuse`, E2B's default: the storage proxy ("Storage proxy"), for the workspace view. It joins the hosts an `internal` sandbox reaches | `401`, and `404` for any route the view doesn't use |
| `REGISTRY_PROXY_PUBLIC_URL` | Optional: the registry proxy ("Registry proxy"), so `internal` sandboxes install packages. TLS in front of it that passes the connection on as it is. It joins the hosts an `internal` sandbox reaches | `407`; `403` for any host not on its list |

| Network | E2B settings | The sandbox reaches |
|---|---|---|
| `internal` | `allowOut`: those hosts; `denyOut`: `0.0.0.0/0`; no DNS servers. The runner pins the hosts in the sandbox's `/etc/hosts` and empties `/etc/resolv.conf` | The model proxy and the MCP gateway (and the git, storage and registry proxies when set), by name over TLS: E2B matches the name the TLS handshake asks for (SNI) on port 443. No DNS, no other host, no bare IP address. Package registries only through the registry proxy, whose tunnels E2B sees as TLS to the proxy's host |
| `egress` | No limits | The internet, those hosts included. Never a private network |
| `none` | `allow_internet_access: false`, no DNS servers | Nothing |

- Every sandbox is made with `allowPublicTraffic: false`: its ports answer only with its traffic token, and its envd only with its access token. The runner keeps both in memory and never logs them.
- The run's `webfetch` rule and `SANDBOX_EGRESS` choose `internal` or `egress`, as on Docker ("A coding agent's run"). The built-in agent's sandbox is `internal`.
- The run's tokens (the proxy token `ofp_…`, the MCP token `ofr_…`) cross the internet, over TLS, and work only while the run is going, as on Docker. No model key, GitHub token or storage credential enters a sandbox.

### Templates

Each agent's sandbox image is an E2B template, named for the agent and tagged with its version from `sandbox/versions.ts`, except Claude Code's, which holds no Claude Code ("Claude Code at sandbox start"). The runner offers an agent while its template's tag has a ready build, checked every minute, as it checks images on Docker.

| Template | Mirrors | Built with |
|---|---|---|
| `otterflo-opencode:<OPENCODE_VERSION>` | `sandbox/Dockerfile`, target `opencode` | `otterflo-runner e2b-templates --build opencode` |
| `otterflo-claude-code:start-2` | `sandbox/Dockerfile`, target `claude-code`, without Claude Code itself: its settings folder and variables only, plus `bubblewrap` ("Bubblewrap, on E2B only"). The tag doesn't follow `CLAUDE_CODE_VERSION`, so a new Claude Code needs no new template; `start-` sets it apart from the old tags, whose builds would have held Claude Code (none was ever built: checked 2026-11-28). `start-2` (built 2026-11-28) added `bubblewrap`; `start-1` didn't have it | `otterflo-runner e2b-templates --build claude-code` |
| `otterflo-agent:<OTTERFLO_AGENT_VERSION>` | `sandbox/otterflo-agent.Dockerfile` | `otterflo-runner e2b-templates --build otterflo` |

- E2B builds a template from steps (`RUN`, `COPY`, `ENV`, `USER`, `WORKDIR`), with no build stages, so each template lists the same steps as its Dockerfile's stages (`apps/runner/src/e2b_templates.rs`). Change both together.
- **FUSE, on E2B only** (decided 2026-11-28). The coding agents' templates add what the workspace view needs (`contracts/workspace-view.md`, "Runs"): `fuse3`, whose `fusermount3` is setuid root, `user_allow_other` in `/etc/fuse.conf`, the system user `otterflo-view`, and `otterflo-fuse` at `/usr/local/bin`, built in the template from `crates/otterflo-fuse` at this repository's commit (its sources are COPY steps) with the template's own Rust, its build folder removed after. E2B's kernel has `/dev/fuse`. The Docker images get none of it: Docker sandboxes keep no devices, no capabilities and `no-new-privileges`, and copy. The built-in agent's template gets none either: it never mounts the view.
- **Bubblewrap, on E2B only** (decided 2026-11-28): the Claude Code template adds Debian's `bubblewrap`, for the command namespace of each box on a person's cloud machine ("A person's cloud machine", "Hardening"). The Docker image doesn't get it: no Docker sandbox makes namespaces.
- **Package managers** (decided 2026-11-28), in the coding agents' Docker images and templates alike: Node's npm, with pnpm and Yarn through Corepack; Python's pip and uv; Rust 1.100.0 (rustup's minimal profile, with `rustfmt` and `clippy`) and a C compiler and linker for crates' build scripts. Go and Ruby are left out. `sandbox/README.md` has what each adds to an image's size.
- `otterflo-runner e2b-templates` with no flag prints the steps and builds nothing. `--build` needs `E2B_API_KEY`, and builds only the templates it names.
- Templates stay private to the E2B team: nothing is published. No template installs third-party software under its own license: Claude Code is installed in each sandbox as it starts (below), never on E2B's builders.

### Claude Code at sandbox start

**Built 2026-11-28** (decided by the founder the same day: Claude Code's license doesn't yet clear putting it in an E2B template, and counsel will look). On E2B, each Claude Code run's sandbox installs Claude Code from npm itself, as a person installs it, so Otterflo stores and redistributes nothing of it (`apps/runner/src/agent_install.rs`). Docker images keep it in the image, as before (`make sandbox-image-claude-code`, built on your own machine).

| | |
|---|---|
| What | `@agentclientprotocol/claude-agent-acp` at `CLAUDE_CODE_VERSION` (`sandbox/versions.ts`), with Claude Code's SDK and its native binary for the sandbox's platform (`@anthropic-ai/claude-agent-sdk-linux-x64` on E2B): 108 packages, about 440 MB on disk, a 175 MB download |
| Pinned how | `sandbox/claude-code/package.json` and its `package-lock.json`, Otterflo's own files: every package's name, version, npm URL and `sha512` integrity, no install scripts, no package's bytes. The runner holds them (built in) and runs `npm ci --omit=dev --ignore-scripts` from them, so every sandbox gets the same bytes, checked by npm. The lockfile covers Linux on x86_64 and arm64; it was made with `npm install --package-lock-only --before=<the version's release>`, so nothing in it is newer than the version itself (`sandbox/README.md`, "Claude Code on E2B") |
| When | In the run's sandbox, after its files (the copy or the view), checkouts and dependencies, right before the agent starts, and before its settings and tokens are written |
| As whom, where | As root (envd's root user), into `/opt/otterflo/claude-code`, root's, with `claude-agent-acp` linked into `/usr/local/bin`: the agent's user runs it and can change neither (the lockdown keeps `/usr/local` root's, "Root"). npm's cache goes to `/tmp` and is removed after |
| Through what | On `internal`, the registry proxy with the run's own token ("Registry proxy"): `registry.npmjs.org` only. On `egress`, straight to npm |
| How long | At most 5 minutes. Measured 2026-11-28 on E2B (`egress`, the OpenCode template, which has the same base steps): **10.1 s** for the whole install the first time (`npm ci` alone 6.7 s cold, 5.3 s with npm's cache warm: writing 440 MB, not the download, takes most of it), 0.6 s for the adapter to start, 1.3 s to make the sandbox. On Docker, through the registry proxy on an internal network: 3.1 s |
| Once per sandbox | A stamp, `/opt/otterflo/claude-code/.otterflo-installed`, holds the version and the lockfile's SHA-256, written last. A session's later runs find it (0.2 s) and install nothing; another version or lockfile installs again. A warm sandbox ("Warm pool") holds none, so the run that takes it installs it |
| Failure | The run fails before the agent starts: "The run failed: Claude Code couldn't be installed in the sandbox: npm ci failed (exit 1): <its last lines>", with any address's user info (the proxy token) taken out. A stop ends the install. It is no step of the run: a runner step would hide everything after it in a shared chat (`contracts/chat-sharing.md`, "It fails closed"), so it goes to the runner's log only |
| Without the registry proxy | An E2B runner without `REGISTRY_PROXY_PUBLIC_URL` (or with `REGISTRY_PROXY_PORT=0`) doesn't offer Claude Code: its `internal` sandboxes couldn't reach npm. It says so once in its log |

- **Never in a template or a snapshot.** Only a run's sandbox installs it. A dependency cache's build never does ("Dependency caches", "Builds"), so no snapshot template (`otterflo-deps-<id>`) holds it, and a run that starts from one installs it after. Caching the install would mean a snapshot of a sandbox that has it, which is a template like any other, so it isn't done; a cache of npm's download alone would save about 1.4 s of the 6.7 s. **For counsel:** a session's sandbox keeps its own copy while it is paused, at E2B, for at most its paused retention (`E2B_PAUSED_RETENTION_SECONDS`, 7 days), as any installed tool; it is that sandbox's disk, never shared or started from.
- **Raising the version:** set `CLAUDE_CODE_VERSION`, make the lockfile again (`sandbox/README.md`), and rebuild the Docker image. The E2B template stays.
- Each sandbox's install downloads 175 MB. On `internal` it goes through the runner's registry proxy (one tunnel per package, never read), so it counts against the runner's bandwidth.

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `SANDBOX_PROVIDER` | `docker` | `docker` or `e2b` |
| `E2B_API_KEY` | | Required with `e2b`. Read from the runner's environment (in development, `apps/runner/.env`); never logged, never sent to a sandbox |
| `MODEL_PROXY_PUBLIC_URL`, `SANDBOX_MCP_PUBLIC_URL` | | Required with `e2b`: `https`, port 443 |
| `GIT_PROXY_PUBLIC_URL` | | Optional, as above |
| `WORKSPACE_VIEW` | `fuse` with `e2b`, else `copy` | `copy` or `fuse`: how a coding agent's sandbox gets the workspace's files (`contracts/workspace-view.md`, "Runs"). `fuse` takes effect on E2B only: with Docker it is ignored, with a warning |
| `STORAGE_PROXY_PUBLIC_URL` | | Required with `WORKSPACE_VIEW=fuse`, as above. Without it, runs copy, with a warning |
| `REGISTRY_PROXY_PUBLIC_URL` | | Optional, as above: without it, `internal` E2B sandboxes reach no package registry, and the runner doesn't offer Claude Code ("Claude Code at sandbox start") |
| `REGISTRY_PROXY_HOST`, `REGISTRY_PROXY_PORT`, `REGISTRY_PROXY_URL` | the model proxy's host, `4313` (`0`: off), the model proxy's URL with that port | Where the registry proxy listens, and where Docker sandboxes reach it ("Registry proxy") |
| `STORAGE_PROXY_HOST`, `STORAGE_PROXY_PORT`, `STORAGE_PROXY_URL` | the model proxy's host, `4312`, the model proxy's URL with that port | Where the storage proxy listens, and where Docker sandboxes would reach it ("Storage proxy") |
| `E2B_API_URL` | `https://api.e2b.app` | |
| `E2B_DOMAIN` | `e2b.app` | Where sandboxes' envd answers, when E2B's answer names no domain |
| `E2B_SANDBOX_TIMEOUT_SECONDS` | `900` | A running sandbox's time to live, renewed while the runner holds it |
| `E2B_MAX_TIMEOUT_SECONDS` | `3600` | The longest time to live E2B takes: the plan's limit (3600 on Hobby, 86400 on Pro) |
| `E2B_PAUSED_RETENTION_SECONDS` | `604800` (7 days) | How long E2B keeps a paused sandbox nobody resumes; at least 3600 |
| `SANDBOX_IMAGES` | | With `e2b`, templates by agent over the defaults: `opencode=otterflo-opencode:2.3.2,…` |

- An E2B runner reports `sandbox:docker|<runner>` while E2B answers, as a Docker runner does while Docker answers ("Runner protocol"): the field means the runner can start sandboxes.

## A person's cloud machine

**Status: decided 2026-11-28; proven on E2B the same day (M0: `apps/runner/tests/e2b_machine.rs`, run by `apps/runner/scripts/e2b-machine.sh`), the founder's real sign-in included; the runner's part built and run on E2B (M1, "Build"), the API's and the web app's to come.** Decided by the founder the same day, with the lead's picks (the model below, the network change, retention, hardening in v1): a person can run Claude Code **on their own Claude plan in Otterflo cloud**, in an E2B sandbox of their own where they signed in to Claude themselves. It is the cloud's counterpart of a person's Mac (`contracts/remote-runners.md`, "A person's Mac"; `contracts/desktop.md`, "Run my tasks on this Mac"), with the same rule above everything else. The screens say "Your cloud machine", never "sandbox". "Measured" below means the spike and M0's test of 2026-11-28 on this E2B team, which never signed in and never called a model, the founder's one real sign-in by hand the same day ("Signing in"), and M1's test of the runner's own code the same day (`apps/runner/scripts/e2b-machine.sh m1`, also never signed in, no model).

Anthropic's terms for hosting Claude Code are at code.claude.com/docs/en/legal-and-compliance ("Can customers offer Claude Code in their products?", "Authentication and credential use"). The rules here follow them and the founder's decisions:

1. **One machine per person per workspace,** never shared: no one else's run, terminal or session ever uses it, and it is never handed to anyone else. A person in two workspaces has two machines and signs in to each.
2. **The person signs in themselves, inside the machine, through Claude Code's own sign-in** (`claude auth login`, "Signing in"). Otterflo never asks for, uploads, copies, reads, moves, backs up or injects a Claude credential: no `claude setup-token`, no `CLAUDE_CODE_OAUTH_TOKEN`, no API key, base URL or `apiKeyHelper` for Claude Code. The credentials stay in that machine's Claude Code config folder, written and read by Claude Code alone.
3. **Only chat and task runs the person starts themselves** run on it ("Which runs"). Never a routine's run, a teammate's, an API key's, an agent's over MCP, or one Otterflo starts on its own.
4. **No Otterflo charge for what the plan pays,** and no workspace budget counts it.
5. **The unmodified Claude Code,** installed from npm as published and pinned by Otterflo's lockfile ("Claude Code at sandbox start"). Otterflo never turns off or restricts one of its sign-in methods: the machine's managed settings hold the run's rules only, never `forceLoginMethod`, `forceLoginOrgUUID` or `apiKeyHelper`.
6. **Naming.** The screens say "Otterflo, powered by Claude", and plain text may say the machine runs Claude Code. No screen, setting or feature is named after Claude Code.

### Machine

| Field | Notes |
|---|---|
| `id` | UUID |
| `workspaceId` | |
| `person` | `{ userId, name }`: whose machine it is. Only they see it; owners and admins don't list it, and get `404` on it |
| `state` | `creating`, `ready`, `paused`, `resuming` or `gone` ("States") |
| `signIn` | `signed_out`, `signing_in` (a sign-in terminal is open) or `signed_in`, from the last account probe ("The account") |
| `account` | `{ method, email, plan, loginExpiresAt }` from the probe: the first three each a string or null ("claude.ai", "alex@acme.example", "Max"), and `loginExpiresAt` the latest date Claude Code expects its sign-in to end (RFC 3339), or null when it doesn't say; or null while signed out. Never a token, never a credential |
| `claudeCodeVersion` | `claude --version` of the Claude Code installed in it, or null |
| `runs` | Its runs going now (`[runId]`) |
| `lastUsedAt` | When a run or a sign-in last started or ended in it |
| `expiresAt` | `lastUsedAt` plus `MACHINE_RETENTION_DAYS` ("Retention"), or null once it is `gone` |
| `off` | `{ reason, since, deletesAt, message }` while the server or the workspace turned machines off ("Turned off"), or null |
| `createdAt`, `endedAt`, `endReason` | `endReason`: `forgotten`, `expired`, `sandbox_lost`, `access_lost` (its person left the workspace), `turned_off` (still off 7 days after the workspace turned Claude Code off or the server stopped offering machines, "Turned off"), or null while it lasts |

The E2B sandbox's id, its access tokens and its traffic token stay in the runner's memory and records: the API never stores or returns them.

### States

| State | What it means |
|---|---|
| `creating` | The runner is making its sandbox and installing Claude Code in it (about 1 s and 10 s, "Claude Code at sandbox start") |
| `ready` | Running: a run or a sign-in works in it, or it waits for one |
| `paused` | Paused with its memory: no CPU, its disk and processes kept at E2B |
| `resuming` | A run or a sign-in is waking it (about 0.7 s) |
| `gone` | It ended. A new one can be set up, and signed in to again |

### Endpoints

Signed in (a browser or desktop session) only. An API key or a run token answers `403`: "Only you can set up your cloud machine, from Otterflo itself." Anyone but its person gets `404`.

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/machines/mine` | | `200 { machine, offered }`: the caller's machine in the workspace; else the one that went last, `gone` with its `endReason`, within `MACHINE_RETENTION_DAYS`, so the card can say why; else `null`. `offered`: whether this server offers machines (`MACHINES`), so clients show nothing of them when it doesn't |
| `POST /v1/workspaces/:id/machines/mine` | | `201` Machine, `creating`; `200` with the one the caller has. `400` `machines_off` ("This server doesn't offer cloud machines.") or `claude_code_unavailable` (no runner can start Claude Code on E2B, or the workspace turned it off) |
| `POST /v1/machines/:machineId/sign-in` | | `201 { terminal: { id, expiresAt } }`: starts Claude Code's sign-in in the machine ("Signing in"). `409` `signed_in` ("You're signed in to Claude already. Sign out first to use another account."), except within 3 days of `loginExpiresAt`, when it renews the sign-in; `409` `terminal_open` with the open terminal's id |
| `GET /v1/machines/:machineId/terminals/:terminalId` | | Server-sent events: `output` `{ data }` (the terminal's bytes, base64, as they come) and `ended` `{ reason, signIn, message? }` (`exited`, `closed`, `expired`, `machine_gone`; `message` when the terminal couldn't open, in the person's words), after which the stream ends. The person's first stream also gets the prompt that came before it connected. Answered with `Cache-Control: no-store`. No `since`: what was sent is not kept, so a reconnect gets only what comes after it |
| `POST /v1/machines/:machineId/terminals/:terminalId/input` | `{ data?, cols?, rows? }`: keystrokes as UTF-8 text (at most 4 KiB a request), or the terminal's size | `204`. `409` once the terminal ended |
| `DELETE /v1/machines/:machineId/terminals/:terminalId` | | `204`: the terminal closes and the sign-in stops, as Ctrl-C would |
| `POST /v1/machines/:machineId/sign-out` | | `202`: Claude Code's own `claude auth logout` in the machine, which removes and revokes its sign-in; `signIn` becomes `signed_out`. The machine and its conversations stay. `409` while runs go on it |
| `DELETE /v1/machines/:machineId` | | `202`: "Forget this machine" ("Signing out and forgetting"). Runs going on it end first |

### Conversations on a machine

A machine holds **many conversations, each in a box of its own.** A session ("Sessions") whose runs go to the machine is a box in it instead of a sandbox: one box per chat and person, and one per task and person, as sessions are today. The person's Claude Code sign-in is the machine's; everything else is the box's.

| | Each box's own | The machine's, shared by its boxes |
|---|---|---|
| Files | `/workspace`: its own workspace view (`contracts/workspace-view.md`), with its own daemon, draft, write scope and reported reads; its repo checkouts | |
| Home | The agent's home and `/tmp`, `/var/tmp`: what the agent installs for itself (`npm -g` with a prefix in its home, `pip --user`) and its scratch files | |
| Claude Code | Its conversations and memory: its own `projects` folder, mounted over the config folder's, so `session/load` goes on with the box's own | The config folder, `CLAUDE_CONFIG_DIR=/var/lib/otterflo-claude` (the agent's user's, `0700`, outside every home): its sign-in, its settings and its `.claude.json`, which Claude Code keeps there (measured); and its install (`/opt/otterflo/claude-code`, root's, read only) |
| Processes | What the agent left running, which only the box's processes see | |

- **Why boxes.** A task run reads only what every member of its team can open, and a shared chat's run only what every reader can open (`contracts/access-token.md`, "Run tokens"; `contracts/chat-sharing.md`). Files, notes or memories one conversation left in a shared home would carry what it read into another, past that narrowing. A box keeps each conversation as apart as its own sandbox is today.
- **How.** A box is a mount and process namespace the runner makes as root in the machine (`unshare`, `nsenter`, `setpriv` from the template's util-linux), with the box's folders bind-mounted over the machine's: the agent and everything it starts run as the agent's user inside it and see no other box. Its view daemon mounts inside the box's namespace only.
- **Proven on E2B (M0, measured).** A box's process 1 is a `sleep` in a mount and process namespace of its own (`unshare --mount --pid --fork --mount-proc --propagation private`), joined with `nsenter --target <it> --mount --pid` and, for the agent, `setpriv` to its user. The box's home, `/tmp`, `/var/tmp`, Claude Code `projects` folder and the view's `/var/lib/otterflo-view` and `/run/otterflo-view` are folders of its own bind-mounted over the machine's, and a tmpfs hides every box's folders. From another box the agent's user finds none of its files, mounts or processes (its `/proc` lists its own four), can't `nsenter` anywhere ("Operation not permitted"), and reads the shared config folder. The runner's own `workspace_view::mount` works in a box unchanged, through a sandbox that runs its root commands there: `/workspace` is mounted in that box and in no other, nor on the machine. Two boxes take about 0.9 s to make; a pause and a resume keep them, their processes, files and the view's mount.
- **At once.** At most `MACHINE_RUNS` (default 2) runs work on one machine at a time, from any of its boxes; one run at a time in a box, as in a session. A run past that waits, `queued`, with "Waiting for your cloud machine: 2 of your runs are going on it", and starts when one ends. It waits at most an hour, then fails: "Your cloud machine was busy for an hour, so this run didn't start. Start it again." The 10-minute rule for queued runs ("Queued too long") doesn't apply while it waits for its machine.
- **Start fresh** ends the box: its view and draft, its home, its Claude Code conversations and its processes. The machine and the Claude sign-in stay; the confirmation says so ("Your Claude sign-in stays.").
- **No warm pool and no dependency caches.** A machine is its person's own, so none is made ahead; caches start sandboxes from snapshots, which a machine never is ("Never"). A task run's agent installs its repos' dependencies itself, in its box, which keeps them for the box's later runs; the runner's install step doesn't run on a machine.
- A box lasts as a session does (`SESSION_TTL_HOURS` without a run), and ends with it.

### Signing in

The machine's card (Settings, and the picker's "Sign in to Claude") starts it:

1. **The person presses Sign in to Claude.** `POST /v1/machines/:machineId/sign-in`. The API puts `{ type: "terminal.open", machineId, terminalId, apiInstance }` on `otterflo:machine-control` (ids only), and opens the terminal's stream to the person.
2. **The runner holding the machine** wakes it, and starts in a terminal (a pseudo-terminal through E2B's envd, 100 by 30), as the agent's user, with the machine's Claude Code environment ("The agent's environment") and nothing else: `claude auth login --claudeai`. Claude Code's sign-in needs a terminal: without one it prints nothing (measured). The terminal runs that command only, never a shell, and ends when it exits.
3. **Claude Code says what to do,** in the terminal: "Opening browser to sign in… If the browser didn't open, visit: https://claude.ai/oauth/authorize?… Paste code here if prompted >". The terminal shows its link as a link, which opens claude.ai in a new tab.
4. **The person signs in at claude.ai, in their own browser**: their password, single sign-on and 2-step verification are between them and Anthropic. claude.ai then shows them a code to paste ("If your browser shows a login code instead of redirecting back after you sign in, paste it into the terminal", Anthropic's authentication docs).
5. **The person pastes the code into the terminal.** Claude Code, in the machine, completes the sign-in with Anthropic itself and saves it in its config folder, as on any computer.
6. **"Login successful."** The command exits, the terminal ends (`ended`, `exited`), and the runner runs the account probe ("The account"). The card shows "Signed in to Claude · Max · alex@acme.example".

A terminal closes after 10 minutes, when its person closes it, or when the command exits. A machine has at most one open. A sign-in that failed (a wrong code, a closed tab) ends the same way; Sign in again starts a new one.

**Measured: the founder's one real sign-in** (2026-11-28, by hand, `apps/runner/scripts/e2b-machine.sh sign-in`, a fresh machine on Anthropic's three hosts only): claude.ai showed a code to paste back, as step 4 says; Claude Code then read signed in, method `claude.ai`, plan `max`, with `loginExpiresAt` reported; Claude Code's own `claude auth logout` exited 0; and the machine was removed, none left. Nothing of the screen was kept.

**What passes through Otterflo, and only in memory:**

| Direction | What | Where it goes |
|---|---|---|
| Machine to person | Claude Code's terminal output: its prompt, its sign-in link (claude.ai with one opaque handle in it: 79 characters, no OAuth parameters, measured), "Login successful" or its error | Through the runner and the API instance holding the person's stream, to the browser |
| Person to machine | What the person types into the terminal: the code claude.ai showed them | The other way, to the command's standard input |
| Never | The person's Claude password, single sign-on or 2-step steps (claude.ai, in their browser); the tokens Claude Code gets for the code, and its credentials file (in the machine) | |

This is Claude Code's own sign-in, which Anthropic's terms ask for ("sign-in to a Claude account must complete through Anthropic's own flow"): the page is claude.ai's, Anthropic shows the code to the person, and the unmodified Claude Code in the machine trades it for its sign-in and keeps it where it always does. Otterflo carries a terminal's keystrokes and output, as SSH or an editor's terminal would; it is ACP's terminal sign-in, which Claude Code's ACP adapter offers itself (its `authMethods`: `claude-ai-login`, "Claude Subscription", `type: "terminal"`, measured). Otterflo never reads the code out of the input, never sends it anywhere but the terminal, and keeps none of it.

**The relay keeps nothing:**

- The terminal's bytes are never in a run's events, a Redis stream or channel, the database, a log (the API's, the runner's or the proxy's: request bodies are never logged) or an error report. The control entry carries ids only.
- The API instance that holds the person's stream relays it: the runner holding the machine connects to that instance (`apiInstance`) at `/internal/machines/:machineId/terminals/:terminalId` (agents service token), one stream each way, and the two are joined in memory. Nothing is kept for a reconnect.
- The web app keeps nothing of it (no storage, no history), and clears the terminal when it closes.

### The account

The **account probe** is Claude Code's own `claude auth status`, run in the machine as the agent's user: after a sign-in terminal ends, when the machine wakes for a run (before its agent starts), and after a sign-out. The runner keeps what the Mac keeps (`apps/desktop/src-tauri/src/claude_code/account.rs`): `authMethod`, the email and the plan (`subscriptionType`, as "Max"), with the heartbeat's limits on each (`contracts/remote-runners.md`, "A personal runner": `claudeCode`), and `loginExpiresAt`, a date (decided 2026-11-28). Everything else it prints (`orgName`, `configDirectory`, …) is dropped where it is read, and it never prints a token. `loggedIn: false` is `signed_out`. Signed out, it reads `configDirectory` `/var/lib/otterflo-claude` and `loginExpiresAt` null (measured).

**Before the sign-in ends.** Using Claude Code doesn't extend a sign-in (Anthropic's authentication docs, "Check when a stored login ends"). From 3 days before `loginExpiresAt`, the machine's card and the picker say "Your Claude sign-in ends on December 2. Sign in again before then.", as Claude Code warns itself, and Sign in to Claude renews it.

`POST /internal/machines/:machineId/state` (agents service token) `{ state?, signIn?, account?, claudeCodeVersion?, reason? }`: the runner says what became of the machine. `204`; `404` for an unknown machine. A `gone` machine stays gone.

During a run, the adapter's own reports say the same (`_auth/status_update`, `{ kind: "none" }` when signed out, measured), and a prompt refused for want of a sign-in (`authRequired`) makes it `signed_out` ("A run on the machine").

### Signing out and forgetting

- **Sign out** (`POST …/sign-out`) runs Claude Code's `claude auth logout` in the machine: Claude Code removes its sign-in and revokes it with Anthropic. The machine, its boxes and their files stay; the next run asks to sign in again.
- **Forget this machine** (`DELETE /v1/machines/:machineId`) ends its runs ("Your cloud machine was forgotten, so this run ended."), closes its terminal, runs `claude auth logout` in it (at most 15 seconds; a machine that can't be woken skips it), then deletes the sandbox at E2B: its disk, its memory, its boxes, what was installed in them and Claude Code's sign-in go with it. Its sessions end (`machine_gone`), and it is `gone` (`forgotten`). The confirmation says what goes.
- Otterflo forgets a machine the same way, sign-out first, when its person leaves the workspace (`access_lost`, at once) and after `MACHINE_RETENTION_DAYS` unused (`expired`).

### Turned off

**Decided 2026-11-28 (the lead): a change of a setting never wipes anyone's sign-in at once.** When the server stops offering machines (`MACHINES` off) or the workspace turns Claude Code off, each machine there is **off**, not forgotten:

- **Off:** it pauses (the runner's idle pause; runs already going end as they would) and takes no runs and no sign-in (`409`, with the notice below). Sign out and Forget this machine still work.
- **The notice:** the machine's `off` reads `{ reason, since, deletesAt, message }`, `reason` `server` or `workspace`, and its person sees the message on the machine's card: "Your cloud machine is off because this workspace turned Claude Code off. It's deleted on December 5, 2026 unless it's turned back on." (or "…because this server stopped offering cloud machines…"). The day is in UTC.
- **Back on within 7 days:** the machine is as it was, its boxes and its Claude sign-in included; `off` is null again.
- **Still off after 7 days** (from the first day it went off, whichever reason holds then): forgotten, sign-out first, `turned_off`.
- The API's sweep decides it every minute, on one instance at a time, after it forgets the machines of people who left.

### Network

A machine runs on `internal` unless a run on it may use the web (as "A coding agent's run" decides: its `webfetch` rule and `SANDBOX_EGRESS`). It reaches Anthropic **itself, directly**: Claude Code talks to Anthropic from the machine as it would from the person's computer, never through Otterflo's proxies.

| On `internal`, a machine reaches | How |
|---|---|
| The MCP gateway, and the storage, git and registry proxies | As every `internal` E2B sandbox ("What an E2B sandbox reaches") |
| **`api.anthropic.com`, `claude.ai` and `platform.claude.com`** | **New for machines only**: named in E2B's `allowOut` (matched by name on port 443), their addresses pinned in the machine's `/etc/hosts` by the runner when a run or a sign-in starts and every 10 minutes while one goes, with no DNS server. Claude Code's model calls, its account and feature checks (`api.anthropic.com`), and its sign-in's exchange and refresh (`platform.claude.com`, `claude.ai`: Anthropic's network requirements, code.claude.com/docs/en/network-config) |

- **Nothing else.** Not the model proxy (a machine's runs don't use it). Not `claude.com` or `sso.claude.com`: only the person's browser opens them. Not `mcp-proxy.anthropic.com`: claude.ai's connectors are off in machines (`ENABLE_CLAUDEAI_MCP_SERVERS=false`), so a run's MCP servers are Otterflo's and the run's own. Not `downloads.claude.ai` (`DISABLE_AUTOUPDATER=1`), nor Anthropic's telemetry hosts (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`). Measured: with those three hosts allowed, each answers and every other host is refused, by name and pinned alike.
- **Not through the registry proxy.** `NO_PROXY` gains the three hosts, so Claude Code's own calls never go to the registry proxy, which would refuse them ("Registry proxy").
- **Set for each run.** The runner sets the machine's network before the agent starts (E2B's `PUT /sandboxes/:id/network`, which applies to a running sandbox at once, measured), so a machine never has to be made again for another network. Its runs at once share one network: a run whose network differs from the runs going waits for them, as for `MACHINE_RUNS`. Between runs, and while signing in, it is `internal`.
- **Its ports.** Made with `allowPublicTraffic: false`: its ports answer only with its traffic token, which only the runner holds. `exposeLocalhostPorts: false` would also keep loopback services off its URLs (Claude Code's sign-in listens on 127.0.0.1 while it waits, measured), but E2B refuses it for this template today: E2B's builds put envd 0.11.1 in it, `start-2` (built 2026-11-28) too, and the setting needs 0.12.0 (measured). The runner asks for it on every machine and, when E2B refuses it for that reason, makes the machine without it (measured in M1), so it takes effect once E2B's builds carry a newer envd.
- On `egress` the machine has the internet, those hosts included, as any `egress` sandbox.

### Retention

- **Paused when idle.** With no run and no terminal for `MACHINE_IDLE_SECONDS` (default 120), the runner pauses the machine with its memory (0.6 s, measured with little memory in use; E2B says about 4 s per GiB). The next run or sign-in wakes it (0.7 s, measured), its processes and Claude Code's sign-in as they were. Auto-resume is off: only the runner wakes it. E2B pauses it on its own when its time to live runs out (`E2B_SANDBOX_TIMEOUT_SECONDS`), as a backstop.
- **How long E2B keeps it.** A paused E2B sandbox is kept with no end unless it has a paused retention (`pausedRetentionSeconds`: null keeps it, else 1 hour to 100 years, its clock starting again each time it pauses; measured: E2B takes 3,153,600,000 and null, and refuses 1,800). Paused sandboxes cost no compute and don't count toward E2B's limit on sandboxes running at once. A machine's retention is `MACHINE_RETENTION_DAYS` plus a day, a backstop behind Otterflo's own sweep, which forgets it at `MACHINE_RETENTION_DAYS` with a sign-out first ("Signing out and forgetting").
- **Running time.** E2B caps how long a sandbox runs without a pause: 1 hour on Hobby (this team's plan: a 2-hour time to live is refused, measured) and 24 hours on Pro. A pause starts it again, so the runner pauses a machine between runs whenever it can; a run longer than the plan allows fails, as any E2B run.
- **When a machine is gone,** the next run or sign-in says so: "Your cloud machine was removed after 30 days without use. Set it up again and sign in to Claude." A machine E2B lost ends `sandbox_lost`, with "Your cloud machine was lost. Set it up again and sign in to Claude."
- **Claude's own sign-in ends too,** on Anthropic's clock, not Otterflo's: the probe reads `signed_out`, and the card says "Your Claude sign-in in your cloud machine ended. Sign in again."

### Which runs

`where: "machine"` (`POST /v1/tasks/:taskId/runs`) or `agent.where: "machine"` (`POST /v1/chats/:chatId/messages`, for that message's run). Routines can't name it (`POST` and `PATCH /v1/workspaces/:id/routines`: `403`). Checked at start, in this order, before anything is saved:

1. A routine's run: `403` `forbidden`, "Routines never run on someone's Claude plan. They run in Otterflo cloud on the workspace's keys, or on one of the workspace's runners." A firing checks again (`failed_to_start`).
2. Started by the person themselves, signed in: a start with an API key, or by an agent's run token acting for them (an MCP tool), is `403`, "Only you can send work to your cloud machine, from Otterflo itself: not with an API key, and not from an agent."
3. The server offers machines (`MACHINES=on`): otherwise `400` `machines_off`.
4. The agent is Claude Code (harness `claude-code`): otherwise `400`, "Only Claude Code runs on your cloud machine, with your own Claude plan. Pick Claude Code, or run <agent> in Otterflo cloud." A workspace that turned Claude Code off refuses it as everywhere.
5. The person has a machine in the run's workspace that isn't `gone`: otherwise `400` `no_machine`, "Set up your cloud machine and sign in to Claude first." A machine that is off ("Turned off") refuses it: `409`, with its notice.
6. Its last probe says `signed_in`: otherwise `400` `machine_signed_out`, "Sign in to Claude in your cloud machine first." The runner checks again when the run starts.
7. The workspace's `maxRunMode` caps the mode, as for every run (`403`).

The run is an ordinary chat or task run acting for its person, on the server's own runners, with:

- `sandbox: { kind: "machine", machineId }`; teammates who see the run see "on Alex's Claude plan";
- `model: { provider: "anthropic", id: "default" }`: Claude Code uses the model the person's own Claude Code picks. A `model` in the start is ignored;
- **no money**, as a Mac's run: it charges no budget, borrows no slices, and `budget_spent`, `model_unpriced` and the included models' checks don't apply. `usage` has the tokens Claude Code reports, with `costCents` stored as `0`. Clients show "Your Claude plan". `budget.maxMinutes` still holds (the runner's clock, as for every run), `maxCostCents` has nothing to count;
- the context of a server runner's run ("Runner protocol"), with `model.apiKey`, `model.baseUrl` and `model.providerId` null, `fastModel` the run's own model (`anthropic`/`default`, nothing of the workspace's), `spend: null`, and `machine: { id }` (null for every other run). `secrets` leaves out any named `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL` or `CLAUDE_CODE_OAUTH_TOKEN`, which would take Claude Code off the person's plan (new secrets can't take those names anyway: `ANTHROPIC_` and `CLAUDE_` are reserved, `contracts/secrets.md`);
- its session's key with the machine in it: `machine:<machineId>:chat:<chatId>` or `machine:<machineId>:task:<taskId>` ("Which session a run gets"), so a chat's runs on the machine and in Otterflo cloud keep sessions of their own. `GET /v1/chats/:chatId/session` and `GET /v1/tasks/:taskId/session` answer the caller's session for where the latest run went; Start fresh ends both.

**The picker** (the task's run menu and the chat's agent menu), for Claude Code and its person only: "Your cloud machine · Your Claude plan · Otterflo sandbox time" while signed in, "Sign in to Claude…" while not (it opens the sign-in), and nothing when the server doesn't offer machines or the person has none. It is the `machine` Place of `GET /v1/workspaces/:id/places` (`contracts/run-locations.md`): `ready`, `signed_out` ("Sign in to Claude in your cloud machine first."), `unavailable` for another agent or while off (with its notice), `off` when the workspace turned cloud machines off. Setting a machine up adds it to the person's run order, before Otterflo cloud. A working run moves onto it (`POST /v1/runs/:runId/move { where: "machine" }`, `contracts/run-locations.md`) under a start's rules: the person's own machine, signed in, not off, never a routine's run; otherwise the move says why ("Set up your cloud machine and sign in to Claude first.", "Sign in to Claude in your cloud machine first.", the off notice). Its runs' location is "Your cloud machine". A routine's form never offers it. The screens are built in code beside the ones they join (the founder, 2026-11-28), with screenshots of every state for review.

### A run on the machine

As "A coding agent's run", with these differences:

1. **No model route.** No proxy token, no key, no base URL: the run never fails for want of a model provider.
2. **The machine.** The runner holding it wakes it (a run on a `gone` machine fails, saying so), sets its network and pins ("Network"), installs Claude Code again only when the pin changed (the stamp, "Claude Code at sandbox start"; the config folder isn't touched), and runs the probe: signed out ends the run before its agent starts: "Claude Code in your cloud machine isn't signed in. Sign in to Claude again, then start the run again."
3. **The box.** It enters the session's box, or makes it, and mounts the box's view, holes and map as "A run with the view" does (`contracts/workspace-view.md`).
4. **The agent's environment** is the Mac's ("nothing added but `CLAUDE_CODE_ENTRYPOINT=otterflo`", `contracts/desktop.md`, "A run on this Mac") plus what Otterflo cloud needs and nothing about a model or a key: `CLAUDE_CONFIG_DIR=/var/lib/otterflo-claude` (the machine's config folder, as for its sign-in terminal and its probe), `MCP_TOOL_TIMEOUT` and `CLAUDE_AGENT_ACP_PROTOCOL` as today, `DISABLE_AUTOUPDATER=1`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, `ENABLE_CLAUDEAI_MCP_SERVERS=false`, the registry proxy's variables with the Anthropic hosts in `NO_PROXY`, and the run's secrets. Never `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL` or `CLAUDE_CODE_OAUTH_TOKEN`, which Claude Code's own credential order puts above the person's sign-in, nor `ANTHROPIC_MODEL`: the person's own Claude Code picks the model. Measured: with this environment and no key, the adapter in a box offers the terminal sign-in (`claude-ai-login`, `console-login`), says "Not logged in", and starts a session.
5. **Its settings.** The run's rules go in `/etc/claude-code/managed-settings.json`, as today, and its instructions in `/etc/claude-code/CLAUDE.md`, Claude Code's place for managed instructions on Linux, so the runner writes nothing in the person's Claude Code folder.
6. **The plan's limits** end the run as on a Mac (`contracts/desktop.md`, "Plan limits": the same events, windows and words), "Your Claude plan's 5-hour limit ran out. It resets in 2 hours 10 minutes.", and `run.failed` gains `planLimit: { window, resetsAt }` so clients show the time in the reader's own zone. Otterflo never asks Anthropic for usage.
7. **A prompt refused for want of a sign-in** (`authRequired`) ends the run with the message of step 2, and the machine reads `signed_out`.
8. **The end** saves back and closes the run's tokens as any run; the box stays for the session's next run, and the machine pauses once it is idle.

### Runner protocol for machines

- **Control.** `otterflo:machine-control` (API to runner, consumer group `runner`): `machineId`, `type` (`create`, `terminal.open`, `terminal.close`, `sign-out`, `forget`), and `terminalId` and `apiInstance` for terminals. Never a terminal's bytes.
- **State.** `POST /internal/machines/:machineId/state` ("The account").
- **Terminals.** `/internal/machines/:machineId/terminals/:terminalId` on the API instance the control entry names ("Signing in"), with the agents service token, two streams for one terminal:
  - `POST …/output`: the runner's streamed body of the terminal's bytes, as they come; it ends when the terminal does.
  - `GET …/input`: the API's streamed answer of lines, each `{ "data": "<base64 keystrokes>" }`, `{ "cols": 120, "rows": 40 }` or `{ "close": true }`. When it ends, or says `close`, the terminal ends.
  - The runner keeps neither stream's bytes. A terminal takes a place on the machine beside its runs (`MACHINE_RUNS` plus one), on their network, never while the machine pauses; after 10 minutes it ends. When it ends the runner reads the account and posts `state`.
- **The runner's records.** `otterflo:runner:machines` (field: the machine id; value: JSON with the runner that holds it, the sandbox id, its state, network and boxes). Only runners read it. Each runner sweeps its machines every 10 seconds, as its sessions ("Sweeps"), and takes over a stale runner's.
- **Concurrency.** A machine between runs takes no place in `RUNNER_CONCURRENCY`; its runs count as runs at work.

### Never

- **The person's Claude credentials are never touched.** The runner never reads or writes a file in the machine's Claude Code config folder (`/var/lib/otterflo-claude`): its file calls refuse paths there, and a box's own `projects` folder is a folder of the box's, mounted over the machine's, which the runner never reads. Save-back and the view never reach the agent's home; a machine is never snapshotted (no dependency cache, no template), never given an E2B volume, and its disk is never copied anywhere. E2B holds its disk and memory as it holds every sandbox's.
- **Nothing that would take Claude Code off the person's sign-in** is ever set for it ("A run on the machine", step 4), and nothing that restricts how it signs in.
- **Never `claude setup-token`,** never Claude Code's `/usage` or Anthropic's usage endpoints, never a sign-in Otterflo starts for anyone but the machine's person.
- **No run but its person's own** (rule 3), and never a routine's.
- **The sign-in terminal runs `claude auth login` only,** keeps nothing, and is never a shell. Measured: envd starts Claude Code itself in the pseudo-terminal (`…/claude auth login --claudeai`, no shell and no child process), its prompt comes in about 0.5 s, a resize answers, and Ctrl-C ends it (exit 130), with no credentials file made.

### Hardening

**Decided 2026-11-28, in v1 (M1).** Claude Code runs its tools as the agent's user, as itself, so without more a command the agent runs could reach the sign-in. Measured on E2B: such a command reads the config folder; and E2B's kernel has no Yama, so a process of the agent's user reads the environment and memory (`/proc/<pid>/mem`) of any other, Claude Code's included.

1. **Commands can't reach the sign-in.** Every command Claude Code runs for the agent runs in a namespace of its own, where the config folder is an empty folder and only the commands' own processes exist (their own `/proc`), so neither the credentials file nor Claude Code's memory is there to read. Claude Code's own file tools get deny rules for the folder in the managed settings (`Read(//var/lib/otterflo-claude/**)`, `Edit(…)`; measured: "File is in a directory that is denied by your permission settings.").
   - **Decided 2026-11-28 (the lead): one command namespace per box, which every command joins** (the hardening spike, `E2B_MACHINE_HARDENING=1`, measured the same day). When a box is made, the runner starts in it, as the agent's user, a `bwrap` holder (`--unshare-user --disable-userns --unshare-pid --bind / / --proc /proc --tmpfs /var/lib/otterflo-claude`) and records its process in a root-owned file the agent's user can read but not change. Claude Code runs every command through a wrapper (`CLAUDE_CODE_SHELL_PREFIX`, which also covers hooks, the status line and stdio MCP servers) that joins that namespace (`nsenter --user --mount --pid --preserve-credentials`) and runs the command there with no capabilities. Measured with Claude Code's real Bash tool and a scripted model (no sign-in, no model): the config folder empty, Claude Code's process and every other one outside the namespace not there, a new user namespace refused, `umount` refused; git (a new repo and an existing one), npm through the registry proxy, the workspace view, the home folder, `/tmp`, a local web server on `127.0.0.1` all work, and what a command leaves running lives on for the next. About 3 ms a command; the template gains `bubblewrap`. **The wrapper refuses to run a command** ("Otterflo's command sandbox isn't running, so this command didn't run.") when the holder is gone or the recorded process isn't in a namespace of its own: never a command outside it. The runner starts the holder again at the box's next run. **Measured with the runner's own code (M1):** the view mounted in the box after its namespace started reaches the namespace (the box's mounts propagate into it), the config folder there holds only the box's shell snapshots, read only, Claude Code's process isn't there, what a command leaves running lives on; with the holder killed, Claude Code's next command is refused (exit 126, the message above), and the runner's next `ensure_holder` starts it again.
   - **Against Claude Code's own sandbox** (`sandbox.enabled`, `failIfUnavailable`, `allowUnsandboxedCommands: false`, `filesystem.denyRead`, measured at 2.1.330): it hides the folder and Claude Code's process too, and npm works through its proxy to the registry proxy; but each command gets a network namespace of its own (a local web server is out of reach), what a command leaves running ends with it, its domains duplicate the registry proxy's list, and a command costs about 140 ms more. A `bwrap` per command (without joining) also ends what a command leaves running.
2. **No messages to other sessions** (decided 2026-11-28, the lead). A machine run's managed settings also deny `SendMessage`, which could carry what one box read into the person's other Claude Code sessions, past the box's narrowing (`contracts/agent-swarms.md`), and `ListAgents`, which finds those sessions, the first half of such a message. Claude Code's own subagents, `Agent` and `Workflow`, are left as they are: on the person's own plan they stay Claude Code's own feature, also once runs on the workspace's keys deny them. Measured (the hardening spike and M1, the runner's own settings for a run whose rules allow everything, against a scripted model, agent teams on): without the denies, both calls run (`ListAgents` names the run's own session, "the name other sessions use to message it"; `SendMessage` answers "No agent named 'team-lead' is reachable."); with them, Claude Code has no such tools and refuses both calls ("No such tool available: ListAgents. ListAgents is disabled for this session, in subagents as well as here."); `Agent` is offered either way.
3. **Token-shaped text is refused at Otterflo's doors.** Text shaped like an Anthropic credential (`sk-ant-` and what follows it) never leaves the machine through Otterflo: masked in the run's events, as secrets are; a tool error from `write_file` and every other MCP tool that writes, posts and plugin calls; left out of MCP results the API keeps; a file holding it isn't saved back (skipped, with the reason); and a push holding it is refused (`ng`, with the reason). Measured (M1): a file the agent wrote with `sk-ant-…` in it was dropped from the view's draft and skipped ("It holds text shaped like an Anthropic credential, which never leaves your cloud machine."), and the run's other new file was saved.

### Build

| Milestone | What | Status |
|---|---|---|
| **M0** | Proven on E2B before anything is built: boxes, the view in a box, the adapter signed out, the sign-in terminal, the network change, pause and resume; the hardening spike; the founder's real sign-in (`apps/runner/tests/e2b_machine.rs`) | Done 2026-11-28 |
| **M1: the runner** | `apps/runner/src/machines.rs` (records, the machine's lifecycle, sweeps, the control stream, the account probe, a run's machine), `machine_box.rs` (boxes, the command namespace and its wrapper, the box as a sandbox), `machine_terminal.rs` (the sign-in terminal and its relay), `machine_network.rs` (Anthropic's hosts, pins, the run's network). Small edits beside them: the template (`bubblewrap`, tag `start-2`), `agents.rs` (the environment and settings of "A run on the machine"), `sandbox.rs` and `e2b.rs` (pseudo-terminals, the network change, machines' create settings, pins), and routing in `harness.rs`, `coding.rs`, `acp.rs`, `protocol.rs`, `config.rs`, `runner.rs`, `api.rs` and `secrets.rs`. Hardening's runner side: commands kept from the sign-in, and token-shaped text masked in the run's events, kept out of save-back and refused in pushes | Built 2026-11-28, not committed; run on E2B by `apps/runner/scripts/e2b-machine.sh m1`: the machine's create settings, boxes and their command namespaces, the view in a box, a signed-out run, Claude Code through the runner's settings and wrapper, save-back's refusal, the sign-in terminal through a fake API instance, the sweep's pause and a wake, and forgetting |
| **M2: the API** | The `machines` module and its endpoints, `POST /internal/machines/:machineId/state`, the terminal's relay (the API's side), `where: "machine"` and its checks, sessions' machine keys, routines' refusal, `planLimit`; hardening's API side: token-shaped text refused by `write_file` and the other MCP tools that write, posts and plugin calls, and left out of MCP results the API keeps | Building: the `machines` module (endpoints, internal state, the relay, the sweep for `access_lost` and the 7 days off of "Turned off", migrations `1795913900100-Machines` and `1795913900200-MachineOff`) the token-shaped refusal of MCP calls, sessions' `machine:` keys (a chat's or task's session where its latest run went; Start fresh ends both; migration `1795913900300-SessionMachineGone`) and a forgotten machine's runs ended first, then its sessions (`machine_gone`), are built and tested (`apps/api/test/machines.e2e-spec.ts`, `machines-off.e2e-spec.ts`); and the runs step: `where: "machine"` for task runs and chats' `agent.where` with checks 1 to 6 in order (`MachinesService.forRun`), the sandbox `{ kind: "machine", machineId, plan }`, the model, no money (`costCents` 0), the context's `machine` with no key and the secrets filter, `planLimit` kept on `run.failed`, an off machine refused with its notice. Routines' `403` at save and at each firing. Built 2026-11-28, not committed |
| **M3: the web app** | Settings › Cloud machine (`apps/web/src/features/machines`, shown while the server offers machines): the card in every state (setting up, ready, paused, waking up, signing in, off with its notice and date, gone with why), the account with the 3-day warning, Sign in to Claude, Sign out, Forget this machine with a confirm; the sign-in terminal (xterm.js: its link opens claude.ai in a new tab, a field for the code, resize, close, how it ended); the picker's "Your cloud machine" place (the API's `/places` lists it, and the run order gains it when it's set up), "Sign in to Claude…" while signed out; a plan-limit failure's line (`planLimitLine`). Every state in `/dev/machines` (development only) | Built 2026-11-28, not committed: the run cards (chats and tasks) show the plan-limit line under the error, and picking a signed-out machine opens Settings › Cloud machine with its sign-in started (`?signIn=1`) |

### Settings

| Variable | Default | Where |
|---|---|---|
| `MACHINES` | `off` | API and runner: `on` offers cloud machines (the API's `MACHINES=true`). Needs an E2B runner (`SANDBOX_PROVIDER=e2b`) with `REGISTRY_PROXY_PUBLIC_URL` ("Claude Code at sandbox start"). The runner reports `sandbox:machines|<runner>` in `otterflo:agents:available` beside `claude-code|<runner>`, and the API sets a machine up only while one does (`claude_code_unavailable` otherwise). Turned off on the API, every machine is off for 7 days, then forgotten ("Turned off") |
| `API_INSTANCE_URL` | `API_INTERNAL_URL` | API: this instance as the runner reaches it, the `apiInstance` of its terminals. A terminal lives in the memory of the instance that opened it: with several instances, each sets its own, and a person's terminal requests reach the instance that opened it (sticky by machine) |
| `MACHINE_IDLE_SECONDS` | `120` | Runner |
| `MACHINE_RETENTION_DAYS` | `30` | API and runner: set it the same in both |
| `MACHINE_RUNS` | `2` | Runner: runs at once on one machine |
| `MACHINE_MEMORY_MB` | the template's (2048) | Runner: a machine's memory, within the E2B plan's limit |

### Self-hosted servers

A self-hosted server with its own E2B team gets the same with `MACHINES=on`: its people's machines run in that E2B account, and no part of Otterflo outside the server (Otterflo Cloud included) sees them. The server's operator then hosts Claude Code for their people, under Anthropic's terms (above). Docker runners, remote runners and Macs never have machines.

### Not in v1

- Machines on Docker, and on a person's own Linux server.
- Several Claude accounts in one machine.
- "Finish in Otterflo cloud" (`contracts/remote-runners.md`, "When the Mac is away") onto the person's machine.
- The plan's windows on the machine's card, as D19's card shows them for a Mac.

## Dependency caches

**Status: built 2026-11-27 (stream DC)** for server runners, on Docker and on E2B (`apps/runner/src/dep_cache.rs`). Runs on remote runners and on a person's Mac get no checkouts (`repos: []`), so they have none. Nothing changes for the API.

A task run's repo checkout starts with its dependencies installed (`node_modules`, Rust's `target/`, Python's `.venv` and so on), instead of installing them in every run. The runner keeps a **cache** per repo and lockfiles: the same lockfiles mean the same ready dependencies, and only a changed lockfile means an install. A session keeps its task's sandbox between runs ("Sessions"), so caches matter most for a task's first run and for new tasks on the same repo.

### Key

A cache is found by its key: the SHA-256 of the parts below. Its first 24 hex digits name it, `otterflo-deps-<id>` (a Docker volume, or an E2B snapshot template).

| Part | What |
|---|---|
| Workspace | Caches are never shared between workspaces, as mirrors aren't |
| Repo | `owner/name` |
| Base branch | The mount's `defaultBranch`, which the task's branch starts from |
| Checkout path | Where the repo is in the sandbox, such as `/workspace/projects/acme/app`. Some dependency folders hold absolute paths (a virtual environment's scripts, Cargo's fingerprints), so the same repo checked out at another path is another cache |
| Agent image | The agent's image or E2B template, with its version: `otterflo-sandbox:opencode-2.3.2`. On E2B also a fingerprint of the template's steps (`e2b_templates.rs`): a snapshot holds the template's whole disk, so a changed template needs new caches |
| Network | `egress`, `registries` or `none`: what the install could reach ("Builds") |
| Lockfiles | The path and SHA-256 of each lockfile at the tip of the base branch, plus the files the setup file names with `key:` |
| Setup | The install commands and dependency paths, detected or from the setup file, and the setup file's warnings |

The base branch's commit is not part of it: a newer commit with the same lockfiles uses the same cache.

**Lockfiles** are found anywhere in the repo's tree, at most 32 of them and 5 folders deep, outside folders named `node_modules`, `vendor`, `target`, `.venv` and `.git`: `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lock` (and the older `bun.lockb`), `Cargo.lock`, `poetry.lock`, `uv.lock`, `requirements*.txt`, `go.sum` and `Gemfile.lock`. A repo with neither lockfiles nor a setup file has no cache and no install.

### Installs

Detected from the lockfiles, one install per folder and ecosystem, run in the lockfile's folder:

| Lockfile | Install | Dependency paths (in its folder) |
|---|---|---|
| `pnpm-lock.yaml` | `pnpm install --frozen-lockfile`. Without pnpm in the image: `npx --yes pnpm@<version> …`, with the version `packageManager` in `package.json` names | Every `node_modules` below the folder |
| `yarn.lock` | `yarn install --frozen-lockfile` (Yarn 1), or `yarn install --immutable` when the folder has `.yarnrc.yml`. Without yarn: `npx --yes yarn@<version> …`, as for pnpm | Every `node_modules`; `.yarn/cache`, `.yarn/unplugged`, `.pnp.cjs`, `.pnp.loader.mjs` |
| `bun.lock`, `bun.lockb` | `bun install --frozen-lockfile` | Every `node_modules` |
| `package-lock.json` | `npm ci --no-audit --no-fund` | Every `node_modules` |
| `Cargo.lock` | `cargo fetch --locked && cargo build --locked` | `target`; `~/.cargo/registry` and `~/.cargo/git` |
| `uv.lock` | `uv sync --frozen` | `.venv` |
| `poetry.lock` | `poetry install --no-root --no-interaction`, with `POETRY_VIRTUALENVS_IN_PROJECT=true` | `.venv` |
| `requirements*.txt` | `python3 -m venv .venv && .venv/bin/pip install --disable-pip-version-check -r <each file>` | `.venv` |
| `go.sum` | `go mod download` | `~/go/pkg/mod` |
| `Gemfile.lock` | `bundle config set --local path vendor/bundle && bundle install` | `vendor/bundle`, `.bundle` |

- One Node install per folder: `pnpm-lock.yaml` first, then `yarn.lock`, `bun.lock`, `package-lock.json`. One Python install per folder: `uv.lock`, then `poetry.lock`, then the `requirements*.txt` files together.
- `~/` is the sandbox user's home. Every other path is relative to the lockfile's folder.
- The coding agents' images carry git, Node with npm, pnpm and Yarn (through Corepack, which fetches the version `packageManager` names from registry.npmjs.org on first use), Python 3 with pip and uv, and Rust's Cargo ("Templates"). Go, Bundler and Poetry aren't in them: their installs fail, saying so, unless the setup file installs the tool.

### The setup file

A repo states its own install in **`.otterflo/setup`**, at its root on the base branch. Without it, a fenced block with the info string `otterflo-setup` in the root `AGENTS.md` counts the same (the first such block). Each line is `<word>: <value>`; blank lines and lines starting with `#` are skipped.

```
# .otterflo/setup: how Otterflo installs this repo's dependencies.
run: corepack pnpm install --frozen-lockfile
run: pnpm --filter @acme/db generate
cache: node_modules
cache: packages/*/node_modules
cache: ~/.cache/ms-playwright
key: .nvmrc
```

| Word | What |
|---|---|
| `run:` | A shell command, run with `sh -c` from the repo's root. Several run in order. Any `run:` replaces the detected installs |
| `cache:` | A dependency path to keep, beside the detected ones: relative to the repo's root, or `~/` for the home. `*` matches one name; a path starting with `**/` means every folder of that name below the root, not inside another |
| `key:` | A file whose content joins the key, such as `.nvmrc` or `rust-toolchain.toml`, beside the lockfiles |
| `off` | On a line of its own: no cache and no install for this repo |

- At most 16 `run:`, 32 `cache:` and 16 `key:` lines; a file of at most 64 KiB. Paths are relative, without `..`, spaces or a leading `/`.
- A line the runner doesn't understand is left out, and the install's step says so ("Run events").
- The setup file is read from the base branch, never from the task's branch: a change to it takes effect once it is merged, so a run can't change the install that later runs and other tasks get.

### Which cache a run gets

As a task run with repos starts (after its mirrors are refreshed, "Git proxy"), the runner works out each checkout's key from its mirror, without a sandbox, and looks up the cache:

| The cache is | The run |
|---|---|
| Ready | Starts from it ("Docker", "E2B") |
| Building, started less than `DEP_CACHE_BUILD_TIMEOUT_SECONDS` ago | Installs in its own sandbox |
| Failed less than `DEP_CACHE_RETRY_SECONDS` ago | Installs in its own sandbox; its step says why the cache failed |
| Not there, failed earlier, or building for too long | Installs in its own sandbox, then queues a build of the cache |

- **A repo too big to check out whole** (a sparse checkout, `contracts/github.md`, "Checkouts") gets neither a cache nor an install.
- **On E2B** a sandbox starts from one template, so a run with several repos starts from the first one's cache (by path) and installs the others. On Docker every repo's cache is restored.
- A run that starts from a cache takes no warm sandbox ("Warm pool"): a warm sandbox holds no cache.
- A session's later run reuses its sandbox, which has the dependencies already: nothing is restored, and nothing is installed unless the lockfiles changed.

### In the run's sandbox

After the checkout ("Checkouts" in `contracts/github.md`), before the agent starts, for each repo:

1. **Restored.** On Docker, the cache's dependency paths are copied into the checkout (and the home) from its volume. On E2B the sandbox was made from the cache, so they are in place; with the workspace view, the view moves the first repo's into its repo folder as it mounts (`contracts/workspace-view.md`, "Repo folders"). Either way the runner checks they are there: a cache whose dependency paths aren't in the checkout counts as not restored, and its step says so ("The dependency cache's files weren't in the sandbox.").
2. **Fresh?** The runner hashes the checkout's lockfiles (the task's branch may have changed them) and compares them with the cache's. The same: done, nothing is installed.
3. **Installed** when there was no cache or the lockfiles differ: the installs above, in the sandbox, on top of what was restored, with the run's network, for at most `DEP_INSTALL_TIMEOUT_SECONDS`. A stop ends it. On `internal` they reach the package registries through the registry proxy, with the run's token ("Registry proxy"). Without the internet, package managers are told not to retry (`npm_config_fetch_retries=0`, `PIP_RETRIES=0`, `CARGO_NET_RETRY=0` and short timeouts), so an install that needs a host the proxy refuses fails in seconds, not minutes, and its step names the host ("How a person sees a refusal").
4. The dependency paths go into the checkout's `.git/info/exclude`, so the commit Otterflo makes at the end never holds them, and `.git/otterflo-deps` records the lockfiles' hash, so a session's next run knows what is installed.

- **It never blocks the run.** An install that fails, a cache that is missing, a restore that can't be done: the step says so and the agent starts anyway, and can install them itself.
- **It is the runner's step, not the agent's.** It runs as the sandbox user, before the agent's own settings files (the MCP and model proxy tokens) are written, without the run's secrets, and with the run's network. It needs no `shell` approval; a run whose `shell` rule is Off gets the cache restored, but nothing installed and no build queued.
- Save-back never reads dependency paths: they are inside the repo's folder, which is git's (`contracts/github.md`, "Checkouts"), and `node_modules` and `.venv` are left out everywhere.

### Builds

A build makes the cache for one key, in the background, on the runner that queued it. At most `DEP_CACHE_BUILDS` at once per runner; across runners, a lock in Redis makes one runner build a key.

1. A sandbox from the agent's image or template, on the network the run had: `egress` when the run's sandbox has the internet; else `internal`, reaching the package registries through the registry proxy with a token of the build's own (`registries` in the key); else, with the registry proxy off, `none` (no network at all: an install then reaches no package registry, so most builds fail, unless the dependencies are vendored or there are none). Labeled with the runner, so a runner that restarts removes it with its other leftovers.
2. The repo's files at the base branch's tip, from the runner's mirror (`git archive`): never the workspace's own files. Repos too big to check out whole aren't built.
3. The installs, as the sandbox user, for at most `DEP_CACHE_BUILD_TIMEOUT_SECONDS`.
4. Everything but the dependency paths is removed: the repo's own files, `.env` and `.env.*` files inside dependency paths, the install's other leftovers in the home (`~/.npm`, `~/.cache`, anything new at the home's top that isn't a dependency path) and the sandbox user's files in `/tmp` and `/var/tmp`.
5. A cache larger than `DEP_CACHE_MAX_MB` fails ("too large to restore into a sandbox"). Otherwise it is kept ("Docker", "E2B"), recorded as ready, and older caches of the repo are cleaned up ("Cleanup").

**Builds never get secrets.** No workspace secret, model key, MCP token, storage token or git token enters a build sandbox: it has the repo's committed files, the network rule and, on `internal`, its registry proxy token, which reaches the public registries only, nothing else.

A build that fails is recorded with its reason (the install's last lines, at most 300 characters, or why it was refused) and tried again after `DEP_CACHE_RETRY_SECONDS`. Runs meanwhile install in their own sandboxes, and their step says why there is no cache. A build that ends after the run that queued it has no event in that run: the next run's step says how it went.

### Docker

The cache is a named Docker volume, `otterflo-deps-<id>`, labeled `dev.otterflo.deps=<id>` (never `dev.otterflo.sandbox`, so no sweep of sandboxes removes it).

- **The build** mounts it as its workdir, `/workspace`, in place of the workdir's tmpfs, so the installs write straight into it at the checkout's own path. Docker gives a new volume the image's ownership of `/workspace`, so the sandbox user can write it. Dependency paths in the home are moved into the volume's `.otterflo-deps/home`, and `.otterflo-deps/manifest` lists every kept path. While the build runs, the runner checks the volume's size every 5 seconds and stops the build past twice `DEP_CACHE_MAX_MB`: the volume is on the Docker host's disk, not a tmpfs.
- **A run** mounts each cache it starts from read-only at `/opt/otterflo/deps/<n>` and copies its paths into the checkout and the home (`cp -a`). The copies count toward the workdir's and the home's tmpfs sizes like any file, which is why `DEP_CACHE_MAX_MB` defaults to 768 on Docker.
- A cache whose volume is gone (someone removed it) restores nothing: the run installs, and the record goes.

### E2B

The cache is an E2B snapshot template of the build's sandbox, named `otterflo-deps-<id>`: `POST /sandboxes/:id/snapshots` with that name and `memory: false`, private to the E2B team like every template.

- A run whose cache is ready makes its sandbox from the snapshot (`templateID` is the snapshot's id) instead of the agent's template; the lockdown ("Root"), the network and everything else are as for any sandbox. The dependency paths are already at their places, so nothing is copied.
- **Disk only.** A sandbox made from the snapshot boots from its disk, without the build's processes, in about 4 seconds. Snapshots that kept the build's memory resumed in 2 to 3 seconds, but their sandboxes then stalled for seconds as their memory came in (with 400 MB of dependencies: 8 to 10 seconds), so disk-only snapshots were ready sooner (live test, 2026-11-27).
- A build's sandbox is `egress`, `internal` or `none`, as its key says, and a run starts only from a cache built on its own network. A run from the snapshot sets up its network as usual; for `internal` the runner pins its hosts again, replacing the build's lines in `/etc/hosts`.
- Snapshots count toward the E2B team's storage, not its running sandboxes. Builds do count while they run (10 at once on Hobby), which is why `DEP_CACHE_BUILDS` defaults to 1.
- Removing a cache deletes its template (`DELETE /templates/:templateID`).
- **No snapshot holds Claude Code.** A build's sandbox is made from the agent's template and runs only the installs, never the agent, so a Claude Code task's cache has no Claude Code in it: the run made from it installs Claude Code after, as any run does ("Claude Code at sandbox start").

### Cleanup

- After each build, a runner keeps the newest `DEP_CACHE_KEEP` ready caches of the repo (per workspace and repo, by when a run last used them, then when they were made) and removes the rest: their volume or template, then their record.
- Failed records older than `DEP_CACHE_RETRY_SECONDS` go at the same time; their key is built again by the next run that needs it.

### Run events

Each repo's dependencies are one step in the run's events, made by the runner itself: `step.started` with `tool: { name: "install_dependencies", server: "runner" }` and the title "Install dependencies for acme/app", then `step.finished`:

| `status` | `summary`, for example |
|---|---|
| `ok` | "Restored from the dependency cache in 1.4 s." |
| `ok` | "Restored from the dependency cache, then installed again because the lockfiles differ from the cache's (npm ci, 6.2 s)." |
| `ok` | "Installed in 8.3 s (npm ci). No cache yet: one is being built for the next runs." |
| `ok` | "Already installed in this task's session." |
| `error` | "npm ci failed (exit 1): npm ERR! code ETARGET. The agent can install them itself." |
| `error` | "npm ci failed (exit 1): npm error code ENOTFOUND. The sandbox has no internet for this run, so nothing could be downloaded." |
| `error` | "npm ci failed (exit 1): npm error code E403 … The sandbox reaches package registries only, and github.com isn't one: git dependencies and private registries need the web for this run (Fetch web pages, Allowed). The agent can install them itself." |
| `ok` | "Not installed: the shell rule is Off for this run." |

A failed earlier build adds "The dependency cache couldn't be built: <reason>. It is tried again after <time>." Lines the setup file had that the runner left out add "Left out of .otterflo/setup: <line>".

### What is stored

| Where | What |
|---|---|
| Redis hash `otterflo:runner:dep-caches` | Field: the cache's id. Value: JSON with the key's parts (workspace, repo, base branch, checkout path, image, network), the lockfiles' hash, the provider, `state` (`building`, `ready` or `failed`), the volume or template, its size, how long the build took, who built it, when it was made and last used, and a failed build's reason. Only runners read it |
| Redis key `otterflo:runner:dep-cache-build:<id>` | The build lock, for `DEP_CACHE_BUILD_TIMEOUT_SECONDS` plus a minute |
| Docker | The volumes `otterflo-deps-<id>` |
| E2B | The snapshot templates `otterflo-deps-<id>` |

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `DEP_CACHE` | `on` | `off`: no caches, no builds and no installs at run start |
| `DEP_CACHE_KEEP` | `3` | Ready caches kept per workspace and repo, 1 to 50 |
| `DEP_CACHE_BUILDS` | `1` | Builds at once per runner, 1 to 8 |
| `DEP_CACHE_BUILD_TIMEOUT_SECONDS` | `900` | The longest a build's installs take, 60 to 7200 |
| `DEP_CACHE_MAX_MB` | `768` on Docker, `4096` on E2B | The largest cache kept |
| `DEP_CACHE_RETRY_SECONDS` | `3600` | How long a failed build waits before its key is built again, 60 to 604800 |
| `DEP_INSTALL_TIMEOUT_SECONDS` | `600` | The longest a run's own install takes, 30 to 3600 |

### With the workspace view

On E2B runs mount the workspace view at `/workspace` by default (`contracts/workspace-view.md`, "Runs"), and a repo's checkout sits in the view's repo folder, at the repo's workspace path under `/workspace` (`/workspace/Engineering/api`), not under the run's folder copied in. So a view run's plans use that path, which is part of the key: view runs and copying runs never share a cache. A view run's sandbox starts from its first repo's snapshot as any E2B run does; the snapshot's files at the checkout's path sit under the view's mount point, so the view moves them into the repo folder before it mounts, and the check in step 1 confirms them.

### Not in v1

- Caches for repos too big to check out whole, and for remote runners.
- Sharing one cache between repos (a monorepo's packages mounted one by one).

## What changed for a person's cloud machine (2026-11-28, decided, proven on E2B, the runner's part built)

Decided by the founder on 2026-11-28, with the lead's picks; the contract is "A person's cloud machine". Proven on E2B the same day (M0: `apps/runner/tests/e2b_machine.rs`). The runner's part is built (M1, run on E2B); the API's and the web app's aren't yet.

- **Machines:** one E2B sandbox per person per workspace, long lived and paused when idle, where the person signs in to Claude themselves through Claude Code's own `claude auth login`, relayed as a terminal that keeps nothing. New endpoints under `/v1/workspaces/:id/machines/mine` and `/v1/machines/:machineId` (sign-in terminal, sign-out, forget), `POST /internal/machines/:machineId/state`, the stream `otterflo:machine-control` and the runner's `otterflo:runner:machines`.
- **Runs:** `where: "machine"` and `agent.where: "machine"`, for Claude Code and its person only, never routines; `sandbox: { kind: "machine", machineId }`; no money; the context gains `machine`; `run.failed` gains `planLimit` for such runs; session keys gain `machine:<machineId>:` for them.
- **Sessions on a machine are boxes** in it (their own view, home and processes), sharing only Claude Code's sign-in and install.
- **Network:** a machine on `internal` also reaches `api.anthropic.com`, `claude.ai` and `platform.claude.com` directly, by name, pinned, with no DNS, and `NO_PROXY` names them. No other sandbox's network changes.
- The machine's Claude Code config folder is `CLAUDE_CONFIG_DIR=/var/lib/otterflo-claude`; the account keeps `loginExpiresAt` and warns 3 days before it. `exposeLocalhostPorts: false` waits for E2B's envd 0.12.0. Hardening (commands kept from the sign-in, token-shaped text refused at Otterflo's doors) is in v1.
- New settings: `MACHINES` (off by default), `MACHINE_IDLE_SECONDS`, `MACHINE_RETENTION_DAYS`, `MACHINE_RUNS`, `MACHINE_MEMORY_MB`.
- **Runner protocol:** the sign-in terminal's relay, `POST …/output` and `GET …/input` on the API instance ("Runner protocol for machines"). The Claude Code template is now `otterflo-claude-code:start-2`, with `bubblewrap`. A machine run's managed settings deny `SendMessage` and `ListAgents`.

## What changed for someone's own account in task runs, and cards' images (2026-11-28)

- **Task runs** record `plugin.used`, their plugin steps' accounts and their write cards' accounts for someone's own app account only (a one-person team's run), and hide what followed from everyone but that person, owners and admins included: in `GET /v1/runs/:runId` and its events, `GET /v1/workspaces/:id/runs` and a task's activity ("Who can see runs"; `contracts/plugins.md`, "Task runs", "What people see"). Every reader of a task run, its person included, now gets its events through the hidden-parts view, which hides nothing from that person and leaves out the API's own fields (`pluginUses`).
- **`GET /v1/approvals/:approvalId/media?url=`**: an image a pending write card's post shows from another site, fetched by the API for the people who see the card (`contracts/plugins.md`, "Images on a card").

## What changed for Yarn 1 and Claude Code on E2B (2026-11-28)

Both decided by the founder on 2026-11-28. Nothing changes for the API.

- **Yarn 1.** The registry proxy reaches `registry.yarnpkg.com` too, and only that `yarnpkg.com` host, so a Yarn 1 `yarn.lock` with its default URLs installs on `internal` as it is ("Registry proxy", "What is blocked").
- **Claude Code on E2B** is installed in each run's sandbox as it starts, from npm, pinned by Otterflo's lockfile (`sandbox/claude-code`), as root into `/opt/otterflo/claude-code`, through the registry proxy on `internal`: about 10 s on a sandbox's first run, nothing on a session's later ones ("Claude Code at sandbox start"). Its template, now `otterflo-claude-code:start-1`, holds no Claude Code, and no dependency cache's snapshot does either. An E2B runner without `REGISTRY_PROXY_PUBLIC_URL` doesn't offer Claude Code. Docker images are unchanged.

## What changed for Otterflo Cloud (2026-11-28, built by stream OF-2)

A self-hosted server linked to Otterflo Cloud, and hosted Otterflo, can run models through Otterflo Cloud's model gateway (`contracts/cloud-services.md`, "Models"; what the build settled: "As built (OF-2)"). For runs:

- **Model resolution:** a workspace with no model provider of its own runs on **Otterflo Cloud models** when the server is linked with `models` on; the operator's `INCLUDED_MODELS_*` win when both are set, and the workspace's own providers win over both, as today. `GET …/model-providers` shows them as one read-only row, `{ id: "cloud", label: "Otterflo Cloud", included: true, … }`. Only verified email addresses run them.
- **The context:** `model.providerId` is `cloud`, `model.apiKey` is a token for this run from the cloud (`ofcm_…`, minted when the runner reads the context, revoked when the run ends; a context read again gets a new one and the one before stops), never the server's key, and `model.baseUrl` is the gateway's base for the model's provider. `model.prices` are the cloud's rates, and they win over the runner's price table. A refused mint answers the context with the refusal (`403 plan_limit`, `403 service_off`, `409`, `503`), and the run fails with its words.
- **Starting one:** only on the server's own runners, for a verified email (`403 email_unverified`), and refused while the plan's allowance is used up (`403 plan_limit`) or the cloud can't be reached (`503`). The fast model is one the cloud serves ("Fast model").
- **The model proxy** sends every call of a `cloud` run to `model.baseUrl`, whatever the provider (Anthropic: `<baseUrl>/v1/messages`; OpenAI-style: `<baseUrl>/chat/completions`), with the run token as the provider key (`x-api-key`, or `Authorization: Bearer`), never the development key. Everything else in "Model proxy" stays; the gateway checks each call again, and answers `404` for stored responses.
- **A refusal from the gateway** comes in the provider's own error shape and reaches the agent as a model error; `plan_limit` (the plan's model allowance is used up) also stops the run as a spent budget does, its summary "Stopped: " and the gateway's words.
- **Remote runners and a person's Mac** never get a cloud model in v1: a run on one sent there answers `400`, as for included models.
- **Git:** under the `cloud` GitHub provider (`GITHUB_PROVIDER=auto` with no App of the server's own, or `cloud`), `POST /internal/runs/:runId/github/upstream` answers Otterflo Cloud's git proxy and a write git token for the run's repo and the task's branch; the git proxy here works as today (`contracts/github.md`, "Providers").

## What changed for plugins (2026-11-28)

App accounts, GitHub and databases are plugins now (`contracts/plugins.md`). For runs:

- **Five tools** on the MCP server, for every agent, the built-in one included: `list_plugins`, `find_plugin_apis`, `describe_plugin_api` and `get_plugin_result` (they only read: Allowed with no rule), and `run_plugin_api` (Allowed with no rule: each account's own rules decide). They are a group of their own in `GET …/tool-rules`: `plugins`, "Use plugins", after `data`.
- **`run_plugin_api` applies two rules together**, so a call makes one card, never two: the run's rule for `run_plugin_api` (with its mode applied, as for any tool) and the account's rule for the call's ability (reads run, changes ask), which no run mode opens. The stricter wins; Off on either refuses the call. A key's agent (no run) can't ask: a call under Ask is refused, saying why.
- **Approval** gains `plugin`: a write to an app account's account, API, ability, preview of what goes out, rule, notes and `waitsUntil`; null on every other card. Its `input` is `run_plugin_api`'s own (`{ api, input }` or `{ api, inputs }`).
- **`POST /v1/approvals/:approvalId`** takes `inputs` on these cards only: the edited calls, in order, `null` to drop one; checked before the answer is saved (`400`). `always_allow` counts as `allow_once` on them and saves no rule.
- **Waiting actions.** A write card expires 24 hours after it was made, not when its call's hold ends (`MCP_APPROVAL_TIMEOUT_SECONDS`): the call then answers `{ status: "waiting", approvalId, message }`, the card gets `plugin.waiting: true`, `approval.resolved` is sent with `status: "waiting"` (no decision), and the run goes back to `running`. A pending card with `plugin` is **not canceled when its run ends** (stopped, finished or failed). Allowed later, the API runs the call itself as the run's person.
- **Shared chats:** the event `plugin.used`, from the MCP server, records the app account a chat run's call picked, in `run_roots`, and is never sent to clients; what follows it is hidden from readers who couldn't use the account (`contracts/chat-sharing.md`, "Plugins"). Hidden parts gain `plugins`, and a hidden step's marker `plugin`.
- **Task runs** use only the app accounts every member of the task's team could use (someone's own account only in a one-person team), worked out once with the run's storage narrowing and kept in `run_storage_scopes.plugin_accounts`, as the team's folders are (`contracts/access-token.md`, "Run tokens"). The plugin tools offer only those, and refuse the others saying why. A routine's task runs do the same; chat runs are unchanged. A write card of a task run allowed after its hold runs only if every member of the team, as it is then, could still use its account; else its action ends `canceled` with a `reason` (`contracts/plugins.md`, "Task runs").
- **Spend:** a run's plugin calls hold and spend money apart from its model spend (`run_spend.plugin_held_cents`, `plugin_spent_cents`), and the run's own limit covers both: the runner's slices get what is left after them (`contracts/plugins.md`, "Spend").

## What changed for the sandboxes' network and images (2026-11-28)

- **Registry proxy.** `internal` sandboxes install packages from npm, PyPI, crates.io, the Go module proxy and RubyGems through the runner's registry proxy, a `CONNECT` proxy for those hosts only, with a token per run and per build ("Registry proxy"). New settings: `REGISTRY_PROXY_HOST`, `REGISTRY_PROXY_PORT`, `REGISTRY_PROXY_URL`, `REGISTRY_PROXY_PUBLIC_URL` (E2B). Refused hosts show in the install step and in the run's summary.
- **Dependency caches** for `internal` runs build on `internal` through the proxy (`registries` in the key) instead of `none`, so they no longer fail for want of a download; E2B keys carry the template's fingerprint; a restore is checked before it counts; runs with the workspace view use caches too ("With the workspace view"). The "Not in v1" item for a registry proxy is done.
- **Images.** The coding agents' images and templates gain pnpm and Yarn through Corepack, uv, and Rust with a C toolchain; the E2B templates gain FUSE and `otterflo-fuse` ("Templates").
- **The workspace view** is the default on E2B (`WORKSPACE_VIEW=fuse`); `run.started` says when a run mounts it (`workspaceView`).
- **Task runs' storage tokens** read only what every member of the task's team can open (`contracts/access-token.md`, "Run tokens").

## What changed for dependency caches (2026-11-27)

- A task run's repo checkouts start with their dependencies installed, from a cache per repo and lockfiles that the runner builds in the background: a Docker volume, or an E2B snapshot template ("Dependency caches").
- A repo can state its install in `.otterflo/setup`, or in an `otterflo-setup` block in its `AGENTS.md`.
- Runs get a runner step, `install_dependencies` (server `runner`), per repo.
- Sandbox providers' create options gain named volumes (`apps/runner/src/sandbox.rs`), which Docker mounts and E2B ignores; E2B gains snapshots and template deletion.
- New runner settings: `DEP_CACHE`, `DEP_CACHE_KEEP`, `DEP_CACHE_BUILDS`, `DEP_CACHE_BUILD_TIMEOUT_SECONDS`, `DEP_CACHE_MAX_MB`, `DEP_CACHE_RETRY_SECONDS`, `DEP_INSTALL_TIMEOUT_SECONDS`.
- Nothing changes for the API.

## What changed for Run on my Mac (2026-11-27)

- `where: "mac:<runnerId>"` (task runs) and `agent.where: "mac:<runnerId>"` (chat messages) send a run to the starting person's own Mac, where the Otterflo app runs it with their own Claude Code on their Claude plan (`contracts/remote-runners.md`, "A person's Mac"; `contracts/desktop.md`, "Run my tasks on this Mac"). Routines never can (`403`), nor anyone but the Mac's person (`403`).
- Such a run has `sandbox: { kind: "mac", runnerId, name }`, `model: { provider: "anthropic", id: "default" }`, charges no money, and its `usage.costCents` is always 0. Clients show "Your Claude plan" for it instead of a cost.
- `POST /v1/runs/:runId/finish-in-cloud` stops a Mac's run and carries it on in Otterflo cloud.

## What changed for the workspace view (2026-11-27)

- `WORKSPACE_VIEW=fuse|copy` (default `copy`): with `fuse`, an E2B sandbox mounts the person's tree at `/workspace` as a lazy workspace view instead of copying a task run's folder in, for task and chat runs (`contracts/workspace-view.md`, "Runs"). It stayed `copy` until FUSE was in the product's E2B templates; since 2026-11-28 `fuse` is E2B's default ("What changed for the sandboxes' network and images"). Docker always copies.
- The runner's storage proxy ("Storage proxy"), with `STORAGE_PROXY_PUBLIC_URL` among E2B's allowed hosts.
- `POST /internal/runs/:runId/storage-token` gives every run a token, chat runs included, with `list` and `read` on what its person can open and `write` only on a task run's folder's root (`contracts/access-token.md`, "Run tokens"). A migration adds `run_storage_scopes`.
- The event `view.roots`: the folders a run's view touched, recorded in `run_roots` and never sent to clients.

## What changed for secrets (2026-11-27)

- The context gains `secrets`, by reference (`contracts/secrets.md`). The runner fetches their values with `POST /internal/runs/:runId/secrets`, sets them as environment variables of the agent's process, and masks them in every event it sends.
- The rule key `use_secret` (Ask or Off, group `secrets`, "Use secrets"): a chat run's card "Use NAME in this chat?" before the agent starts. `always_allow` on it saves no rule.
- Nothing changes for remote runners or the built-in agent: their contexts' `secrets` are `[]`.

## What changed for the workspace map (2026-11-27)

- The context gains `workspaceMap` (`contracts/workspace-map.md`, "The run context"). A chat run's map counts as used from its start: a `run_roots` row at seq 0, copied onto its stored `run.started` (`contracts/chat-sharing.md`, "The workspace map").
- The runner writes it into a coding agent's `/workspace` and skips it in save-back ("A coding agent's run"); the built-in agent's run file carries it (`contracts/builtin-agent.md`).
- New MCP tools `workspace_map` and `describe_folder`, Allowed by default (rule keys of their own, in the "Read files and tasks" group).

## What changed for E2B sandboxes (2026-11-27)

- `SANDBOX_PROVIDER=e2b` runs a server runner's sandboxes on E2B ("E2B sandboxes"). Docker stays the default.
- New runner settings: `SANDBOX_PROVIDER`, `E2B_*`, `MODEL_PROXY_PUBLIC_URL`, `SANDBOX_MCP_PUBLIC_URL` and `GIT_PROXY_PUBLIC_URL`.
- `otterflo-runner e2b-templates` prints the agents' E2B templates, and builds them with `--build`.
- Nothing changes for the API.

## What changed for GitHub (2026-11-27)

- Repo mounts, branches and pull requests linked to tasks, and GitHub's webhooks: `contracts/github.md`.
- The context gains `repos` for task runs whose folder holds a repo mount.
- The runner's git proxy ("Git proxy"), and the rule key `git_push` (Ask by default, not covered by Accept edits), in the group `git`, "Push to GitHub".
- New internal routes: `POST /internal/runs/:runId/github/upstream` and `POST /internal/runs/:runId/github/pushes`.

## What changed for sessions (2026-11-27)

- A sandbox belongs to a session (a chat or a task, plus its person) and is paused between runs instead of removed ("Sessions"). Later runs refresh the folder's copy instead of copying it in again.
- The context gains `session`. The runner reports sessions' states with `POST /internal/sessions/:sessionId/state`; the API ends sessions through `otterflo:sessions:ended`.
- `GET` and `DELETE /v1/chats/:chatId/session` and `/v1/tasks/:taskId/session`: a person's session, and Start fresh.
- Sandbox providers gain `pause`, `connect` and `capabilities` (`apps/runner/src/sandbox.rs`); sandboxes gain `memory_bytes`, with a default of "not known".
- A Docker runner caps its paused sandboxes (`SESSION_MAX_PAUSED`, `SESSION_PAUSED_MEMORY_MB`) and evicts the least recently used, saving them first with `POST /internal/sessions/:sessionId/storage-token` ("Paused cap").
- A migration adds the table `agent_sessions` (the name `sessions` is Better Auth's sign-in sessions) and `runs.session_id`.

## What changed for database answers (2026-11-24)

- `step.finished` gains `answer` for a chat run's `query_source` and `describe_source` steps ("Database answers"). Answers are stored with the run's events, capped at 200 rows and 256 KB.
- The MCP server keeps each of a chat run's source calls' answers until its step takes it (`run_source_answers`, migration `1795380001100`); the API keeps the step's `answerKey` on `step.started`, never its input.
- Live events that carry an answer go over Redis without it, marked `reload`, and streams read them from the table.
- Nothing changes for the runner.

## What changed for remote runners (2026-11-24)

- Remote runners (`contracts/remote-runners.md`): runner tokens (`ofrn_`), run leases (`ofrl_`), the channel under `/v1/runner`, and a run's runner calls at `/v1/runner/runs/:runId/…`.
- `where` takes `runner:<id>` on task runs, chat messages (`agent.where`) and routines (`agent.where`); such a run's `sandbox` is `{ kind: "runner", runnerId }`, the built-in agent's too. It never goes on `otterflo:runs`, and `GET /internal/runs/:runId/context` answers `404` for it.
- The MCP server also answers on `/v1/runner/mcp`, for remote runners' sandboxes: a run token there needs its own run's lease (`Otterflo-Run-Lease`).
- Migration `1795380001400` adds `runners`, `runner_leases`, `runs.runner_id` and `sources.runner_id`, and lets `sources.connection` be null.

## What changed for routines (2026-11-23)

- Runs gain `routineId` and `firingId`: the routine and firing that started a run (`contracts/routines.md`). Every rule for runs applies to them; they act for the routine's owner.
- The MCP tools `list_routines` (read-only, Allowed), `create_routine` and `update_routine` (Ask), in the rules group `routines`. The runner counts `list_routines` among the Otterflo tools that only read. A run a routine started can't create or change routines.
- Migration `1795380000500` added `runs.automation_id` and `runs.firing_id`; `1795400000100` renamed the first to `runs.routine_id` (with the tables, when automations became routines).

## What changed for posts (2026-11-23)

- Agent settings gain `agentPosts` (off by default). Runs gain `posts`, set as they are created ("Posts and the session").
- The MCP tool `post_message`, for run tokens of runs with `posts`: rule key `post_message`, group `post`, Allowed by default. At most 20 posts a run.
- The event `post.created`. A run with `posts` saves no message for `message.completed`; a chat run that finished without posting gets its final answer posted (`source: "final_answer"`).
- The context's `history` gains earlier runs' summaries, and a coding agent's `instruction` a line about posting, for runs with `posts`.
- Migration `1795380000900` adds `agent_settings.agent_posts`, `runs.posts`, `runs.post_count`, `chat_messages.source` and `chat_messages.model`.

## What changed when the runner took every run (2026-11-23)

- The runner (`apps/runner`) carries out every run, the built-in agent's too, and the TypeScript worker is gone. The built-in agent is its own sandbox image speaking ACP (`contracts/builtin-agent.md`). The runners' consumer group is `runner`.
- Every run works in a sandbox: every run's context points at the MCP server's `/internal/mcp`, every run token gets `403` on the public `/mcp`, and every run's MCP token lives 24 hours plus `maxMinutes`.
- There are no approval grants any more: a call under Ask is let through only by the answer to its own card. The built-in agent's tools all wait at the MCP server ("Rules on the MCP server").
- The MCP server's refusals of a held call carry `_meta.otterflo.approval` (`denied`, `expired` or `canceled`).
- Messages say "the runner" where they said "the agent worker", such as "No runner picked up this run within 10 minutes." Migration `1795370000203` drops the worker's `agents` schema (Mastra's tables and its run state).

## What changed for chat sharing (2026-11-23)

- Chats can be shared (`contracts/chat-sharing.md`). A chat run acts for whoever sent its message; the chat's readers see its runs and events with the parts they can't open hidden, and the chat's creator can stop them. The context's `history` is the chat as the run's person reads it.
- `step.started` gains `input` (the call's string arguments), which the API reads for the share roots each chat step uses and never stores or forwards. The API records those roots, and an approval card's, as it stores the event. A coding agent's own file tools use the folders of the paths they name; its shell, web and unknown tools count as using every folder the run's person can open.
- `approval.resolved` gains `message`, the person's words with the answer (a denial's reason).
- `GET /v1/workspaces/:id/approvals` takes several statuses separated by commas, `since` and `limit`, and lists newest answered first.
- A run's changes are counted once it ends: each file's versions and the lines added and removed, for the Inbox's reviews (`contracts/product-api.md`, "Inbox").

## What changed in the review fixes (2026-11-23)

- Event text is cleaned before it is stored (no NUL, no half characters, cut by characters). An entry that still can't be stored is set aside in `run_event_failures` instead of stopping the stream; a run's last event is replaced so the run still ends ("What is stored").
- `run.failed` keeps `usage`, `changedFiles`, `conflicts` and `summary` in its event. After `run.stopped`, `run.finished` and `run.failed` leave the run `stopped`.
- A stop for a queued run a runner has already read goes to the runner ("Claims"). A stopped run the runner never ends is ended by the API after 10 minutes without events.
- Run-ended listeners run beside the event loop and are called again until they succeed.
- MCP cards an API instance left pending are expired, and lost answers to the runner's cards are sent again ("Cards left behind", "Answers that got lost").
- A run that can't be queued answers `503` with the code `unavailable`.
- The context's `model` gains `providerId` and `keyUnreadable`: the development key serves only a workspace without a provider of that kind, never a custom `baseUrl`, and an unreadable key fails the run ("Runner").
- Approval inputs keep up to 64 KiB, with `input.inputTruncated` when cut.

## What changed on 2026-11-22

- Coding agents run tasks in sandboxes, and the registry turns each on while a runner can run it ("Agent kinds"). Codex is wired but not yet tried end to end.
- The model proxy keeps real keys out of sandboxes ("Model proxy").
- The MCP server enforces the run's rules for run tokens: Off tools are hidden and refused, and Ask calls are held for an approval up to `MCP_APPROVAL_TIMEOUT_SECONDS` ("Rules on the MCP server").
- Approvals gain `expiresAt` and the status `expired`; `approval.resolved` gains `status`.
- The sandbox's tool keys are part of the same rules, and `GET /v1/workspaces/:id/tool-rules` lists the tools in `tools` ("Rule keys"). Accept edits now covers the sandbox's `edit`.
- Agent settings gain `maxRunMode`: a start above it answers `403`, and contexts and MCP calls are capped at it.
- Owners and admins see chat runs without their content (`contentHidden`), and can stop them; `GET /v1/workspaces/:id/runs` lists a workspace's runs for them.
- Runs gain `conflicts`; `run.finished` and `run.failed` carry them.
- The runner protocol gains `hold` and `release` control messages, `POST /internal/runs/:runId/storage-token`, the context's `storageUrl`, a 24-hour MCP token for runs in a sandbox, and the `otterflo:agents:available` hash.

## What changed in the follow-ups (2026-11-22)

- `GET /v1/workspaces/:id/agents` lists every agent with `kind`, `logo`, `available`, `unavailableReason`, `enabled`, `personalSignIn`, `models` and `modelProviders`; `PATCH /v1/workspaces/:id/agents/:agentId` turns one on or off for the workspace, and a turned-off agent can't start (`400`). Agent settings' `agents` is deprecated.
- The registry gains `kind`, `verified`, `logo`, `personalSignIn`, `modelProviders` and `clients`, and the assistants over MCP; its `enabled` is now `available`. Codex stays off until it is verified. The coding agents `gemini` and `grok` are now `gemini-cli` and `grok-build`: `gemini` and `grok` are the assistants. Muse Code, Antigravity, fx and GitHub Copilot are listed as coding agents, not yet built.
- MCP clients the registry knows act as that agent (`codex-mcp-client` is Codex, `claude-ai` is Claude).
- Agent settings gain `fastModel`. The context gains `fastModel` and `approvalTimeoutSeconds`. The model proxy sends fast model calls there and prices each call by the model that made it.
- A coding agent's approval cards expire after `MCP_APPROVAL_TIMEOUT_SECONDS`, like the calls the MCP server holds, and carry `expiresAt`. The runner expires them with `POST /internal/runs/:runId/approvals/:approvalId/expire`.
- Each sandbox gets a network of its own, so sandboxes can't reach each other. Its internet access follows the run's `webfetch` rule, with `SANDBOX_EGRESS` as the ceiling.
- Runners report `sandbox:docker|<runner>` in `otterflo:agents:available`.
- `GET /v1/workspaces/:id/runs` takes `startedBy=me`, for every member.

## What changed for spend (2026-11-23)

- Monthly budgets for the workspace, its teams and its people, a ledger that totals spend, and `GET /v1/workspaces/:id/usage` (`contracts/spend.md`).
- The model proxy borrows a run's money in slices (`POST /internal/runs/:runId/spend/borrow`), and the run stops, with a summary naming the budget, when one is refused. The run's last event settles it.
- Agent settings gain `runBudgetCaps`, set by owners: a run above its person's cap answers `403` `run_budget_over_cap`. A run whose monthly budget is spent answers `403` `budget_spent`; an unpriced model under a budget, `400` `model_unpriced`.
- The context gains `spend` and `model.prices` (the workspace's prices for OpenAI-compatible models).
