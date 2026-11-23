# Agent runs

How the product API (`apps/api`), the agent worker (`apps/agents`) and clients talk about agent runs. The architecture is in `docs/architecture.md`, under "Agents".

## Run

A run is one agent working for one person, on a chat message or a task.

| Field | Notes |
|---|---|
| `id` | UUID |
| `workspaceId` | |
| `kind` | `chat` or `task` |
| `chatId` or `taskId` | Whichever started it |
| `agent` | `{ id, name, harness }`. Both ids are plain strings from the agent registry, `packages/agent-registry` (read by the API and the worker), so a new agent needs no migration. `harness` is `otterflo` for the built-in Mastra agent; coding agents (`claude-code`, `codex`, `opencode`, …) name their own harness |
| `model` | `{ provider, id }`, for example `{ "provider": "anthropic", "id": "claude-opus-5-5" }` |
| `startedBy` | `{ userId, name }`: the person the run acts for. Its access is the ceiling for the agent's access |
| `status` | `queued`, `running`, `waiting_approval`, `finished`, `failed` or `stopped` |
| `mode` | `ask_before_changes` (the default), `accept_edits` or `full_access`: see "Run modes" |
| `budget` | `{ maxCostCents, maxMinutes }`. Default `{ 500, 30 }` |
| `usage` | `{ inputTokens, outputTokens, costCents }`. `costCents` is null when the model has no price in the worker's price table |
| `sandbox` | `{ kind }`: `docker` (development and self-host), `runner`, `desktop` or `hosted`, from a task run's `where`. Null for the built-in agent, which needs none |
| `summary` | Set when the run finishes |
| `error` | Set when the run failed |
| `changedFiles` | Workspace paths the agent changed, set when the run ends |
| `conflicts` | Workspace paths someone else saved during the run, so the agent's version was not saved. Set when the run ends |
| `contentHidden` | True for an owner or admin looking at someone else's chat run: `summary`, `error`, `changedFiles` and `conflicts` are left out (null or empty), and its events can't be read. See "Who can see runs" |
| `createdAt`, `startedAt`, `finishedAt` | `finishedAt` is set with the run's last event |

## Endpoints (product API)

| Method and path | Body | Returns |
|---|---|---|
| `POST /v1/chats/:chatId/messages` | `{ content, attachments?, agent?: { id, model? } }` | `201` Message. If an agent is named, or the chat has a default agent, it also starts a run, and the response includes `runId`. A named agent becomes the chat's (`Chat.agentId`); without one, the workspace's `defaultAgent` answers. `409` while a run is still going in the chat; `400` for an unknown agent, one this server can't start, or one the workspace turned off ("<agent> is turned off for this workspace…") |
| `POST /v1/tasks/:taskId/runs` | `{ agent, model?, where?, budget?, mode? }` | `201` Run, with `kind: "task"`. The task moves to In progress, assigned to the agent, and to In review when the run finishes, assigned back to the person. `409` while a run is on the task; `403` for a mode above the workspace's `maxRunMode`; `503` `unavailable` when the run could not be queued. Details in `contracts/tasks-api.md`, "Agent runs" |
| `GET /v1/runs/:runId` | | Run, for those who can see it ("Who can see runs"). In a shared chat, a reader gets `summary` and `error` null once the run used a folder they can't open, and `changedFiles` and `conflicts` without the paths in such folders (`contracts/chat-sharing.md`) |
| `GET /v1/runs/:runId/events?since=<seq>` | | Server-sent events (below), with a shared chat's hidden parts for the reader. `403` for an owner or admin on a chat run whose chat isn't shared with them |
| `POST /v1/runs/:runId/stop` | | `202`. `403` for someone who can see the run but may not stop it (a task's team; a member a chat is shared with, unless the run acts for them) |
| `GET /v1/workspaces/:id/runs?status=&limit=&startedBy=` | owner or admin; anyone with `startedBy=me` | `200` Run[], newest first. `status` is `active` (queued, running or waiting for an approval), `all` (the default), or statuses separated by commas; `limit` 1–200 (default 100). `startedBy=me`: only the runs the caller started, chat and task runs alike; every member may ask for that. Someone else's chat runs come with `contentHidden: true`. Members asking for more than their own get `403` |
| `GET /v1/workspaces/:id/approvals?status=&since=&limit=` | | The caller's approvals, for the Inbox, newest first by when each was answered or ended (a pending one: when it was asked). `status`: `pending` (the default), `all`, or statuses separated by commas (`allowed,denied,expired` for what they handled); `400` for an unknown one. `since`: only those answered or ended (pending: asked) at or after it, such as the start of today. `limit` 1–200, default 200 |
| `POST /v1/approvals/:approvalId` | `{ decision: "allow_once" \| "always_allow" \| "deny", message? }` | `200`. Only the person the run acts for, signed in: anyone else gets `404`, and an API key `403`. `409` when it was answered already, the run ended, or it expired (its status, or past its `expiresAt`). `503` `unavailable` when the answer can't reach the run: the card stays pending, so try again. `503` with "Your answer is saved…" when the run's events have the answer but the worker hasn't heard it yet |
| `GET /v1/workspaces/:id/model-providers` | | `[{ id, provider, label, baseUrl, models, isDefault, hasKey, addedBy, createdAt }]`. Keys are never returned. `isDefault` marks the provider that serves the workspace's default model. `addedBy` is `{ userId, name }` of the person who added it, or `null` for providers added before this was recorded (or when that person was deleted). `POST` returns the same shape |
| `POST /v1/workspaces/:id/model-providers` | `{ provider, apiKey?, baseUrl?, label?, models? }`, owner or admin | `201`. `provider` is `anthropic`, `openai`, `google`, `mistral` or `openai-compatible`. The key is stored encrypted. `apiKey` is required except for `openai-compatible`. `baseUrl` is required for `openai-compatible`, allowed for `openai` (a proxy) and refused for the others. `models` lists an `openai-compatible` endpoint's models; known providers list their own. With `ALLOW_PRIVATE_MODEL_ENDPOINTS=false`, a `baseUrl` on a private network answers `400` ("Private model endpoints") |
| `DELETE /v1/workspaces/:id/model-providers/:providerId` | owner or admin | `204` |
| `GET` and `PATCH /v1/workspaces/:id/agent-settings` | `{ defaultAgent, defaultModel, fastModel, defaultBudget, maxRunMode }`; `PATCH` by owners and admins, `null` resets a field | Settings, with the defaults filled in. `maxRunMode` is the highest mode a run may start in: `ask_before_changes`, `accept_edits` or `full_access` (the default). `fastModel` (`{ provider, id }` or `null`) is the "Fast model" row next to the model providers: see "Fast model". `defaultAgent` must be an agent this server can start and the workspace has on (`400` otherwise; an assistant over MCP can't be one). Deprecated: `agents`, `[{ id, name, harness, builtIn, enabled }]` for the built-in and coding agents, where `enabled` means this server can start the agent now; use `GET /v1/workspaces/:id/agents` |
| `GET /v1/workspaces/:id/agents` | any member | `200` AgentEntry[]: every agent in the registry, for pickers and the agent settings ("Agents list") |
| `PATCH /v1/workspaces/:id/agents/:agentId` | `{ enabled }`, owner or admin | `200` AgentEntry. Turns the agent on or off for the workspace. `400` for the built-in agent (`otterflo` can't be turned off); `409` for the workspace's `defaultAgent` ("Choose another default agent first."); `404` for an unknown agent |
| `GET /v1/workspaces/:id/tool-rules` | | `{ workspace: Rule[], personal: Rule[], defaults, tools, overrides? }`: the workspace's rules and the caller's own. Rule: `{ tool, rule, personal, updatedAt }`. `tools` lists the tools rules cover, for a settings page: `[{ tool, title, source: "otterflo" \| "sandbox", readOnly, follows?, group: { id, title }, default, takes }]`, by group in the page's order ("Rule keys"). `default` is the tool's rule when nothing is set (no rule of its own, no `*`); `takes` lists the rules it can be set to. For owners and admins, `overrides` lists the other members' personal rules, read only, by person and then tool: `[{ tool, rule, user: { userId, name, image } }]`. Members get no `overrides` field |
| `PUT /v1/workspaces/:id/tool-rules` | `{ tool, rule: "allowed" \| "ask" \| "off", personal? }` | `200` Rule. A workspace rule needs an owner or admin; `tool` may be `*`. A personal rule is the caller's own. `webfetch` takes `allowed` or `off` only: `ask` answers `400` |
| `DELETE /v1/workspaces/:id/tool-rules/:tool?personal=` | | `204`. The tool goes back to the default |

## Events

Server-sent events. Each has an `event:` name, an `id:` (its `seq`) and JSON `data:` that includes `seq`, numbered per run. A client reconnects with `?since=<last seq>` or the `Last-Event-ID` header. The stream ends after the run's last event, `run.finished` or `run.failed`; a client stops reconnecting then.

| Event | Data |
|---|---|
| `run.started` | `{ run }` |
| `message.delta` | `{ text }`: the assistant's text as it streams |
| `message.completed` | `{ messageId, text }`. The message is also saved to the chat, as the agent for the person, with `runId`. The worker sends `{ text }`; the API adds `messageId` (null for task runs). The text since the last `message.completed` makes one message, so a run has one before each approval and one at the end |
| `step.started` | `{ stepId, tool: { name, server }, title }`. The title is short and plain, for example "Read Q4 roadmap.md". The worker also sends `input`: the call's arguments that are strings or lists of strings, each cut to 4,096 characters (a list of more than 100 items is left out). The API reads where the call works from it, for a shared chat's hidden parts (`contracts/chat-sharing.md`), and never stores it or sends it to clients. A step without it (an older worker, or a coding agent's harness step) counts as using every folder its person can open |
| `step.finished` | `{ stepId, status: "ok" \| "error" \| "denied", summary }` |
| `approval.requested` | `{ approval }` (below) |
| `approval.resolved` | `{ approvalId, status, decision, by, message }`. `status` is `allowed`, `denied` or `expired`. `message` is what the person said with the answer (a denial's reason, as the agent hears it), or null; replaying the events later gives the same. Written by the API when the person answers, and by the MCP server when a call it held expires (`decision`, `by` and `message` are then null) |
| `run.finished` | `{ status, summary, usage, changedFiles, conflicts }`. `status` is `finished`, or `stopped` when a person stopped the run or a budget ran out (`summary` says which). `conflicts` lists the files someone else saved during the run, which the agent's version did not overwrite; the summary names them too. After `run.stopped` the status stays `stopped`, even when the worker says `finished` (the agent finished as the stop came) |
| `run.failed` | `{ error }`, plus `usage`, `changedFiles`, `conflicts` and `summary` when the worker sends them: they are kept on the run and in the event. After `run.stopped` the run stays `stopped`, with the error |
| `run.stopped` | `{ by }`: who asked to stop. Written by the API at once, so the run shows `stopped`; the worker then ends the run with `run.finished` (status `stopped`). A queued run that no worker has read yet ends right away; once a worker has read its context, the stop goes to that worker. A stopped run the worker never ends gets `run.finished` (status `stopped`) from the API after 10 minutes without an event |

In a shared chat, each reader gets these events with the parts they can't open hidden: a step that used such a folder as `{ stepId, hidden: true, source }`, and once the run used one, its `message.delta`, `message.completed`, approval cards and `run.finished` or `run.failed` with `hidden: true` and `sources` in place of what the agent wrote (`contracts/chat-sharing.md`, "Hidden parts"). The API's own `roots` on stored events never reaches a client.

## Agents list

`GET /v1/workspaces/:id/agents` lists every agent in the registry (`packages/agent-registry`), for pickers and the agent settings. AgentEntry:

| Field | Notes |
|---|---|
| `id`, `name` | |
| `kind` | `builtin` (Otterflo's own agent), `coding` (started on a task, in a sandbox) or `mcp` (an assistant that works over MCP: assigned, never started) |
| `logo` | A file name, without its extension, in the brand kit's agent logos (`glyphs/` or `tiles/`). Null for the built-in agent, which uses the Otterflo mark |
| `builtIn` | |
| `available` | Otterflo can start it on this server now: the built-in agent always; a coding agent when it is verified, the sandbox provider is Docker and a worker has its image. Always false for `mcp` |
| `unavailableReason` | Why a coding agent can't start: `unverified` (it hasn't run a task end to end through Otterflo yet, as Codex), `no_sandbox` (no worker runs sandboxes), `not_installed` (no worker has its image). Null when it is available, and for `builtin` and `mcp` |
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

## Fast model

Some agents make small, quick calls next to their main ones (Claude Code's "small fast model": titles, summaries, quick checks). They go to the run's fast model:

1. the agent settings' `fastModel`, when it is on the run's provider (the run's key and endpoint serve both);
2. else the provider's small model: `claude-haiku-5-5` for Anthropic, `gpt-6-luna` for OpenAI, `gemini-3.8-flash` for Google, `mistral-small-2603` for Mistral;
3. else the run's model.

The run's context carries it as `fastModel`. The model proxy sends a call that names it there, and counts its tokens at its own price against the run's budget ("Model proxy"). The setting is the "Fast model" row on the model providers screen; it lives in the agent settings.

## Who can see runs

| Who | Chat runs | Task runs |
|---|---|---|
| The person the run acts for | See, stop, answer approvals | See, stop, answer approvals |
| The chat's creator | See the run and its events, with hidden parts, and stop it | |
| Members the chat is shared with | See the run and its events, with hidden parts. Stopping answers `403` | |
| Owners and admins | See that the run exists, with its agent, status and cost, and stop it. Not its content: `contentHidden: true`, and its events answer `403`, unless the chat is shared with them | See and stop |
| Anyone who can reach the task's team | | See the run and its events. Stopping answers `403` |
| Everyone else | | Nothing |

- "See" covers `GET /v1/runs/:runId` and its events, and for owners and admins `GET /v1/workspaces/:id/runs`. A run someone can't see answers `404`, as if it didn't exist.
- Only the person a run acts for answers its approvals, and only they get its approval cards. In a shared chat that is whoever sent the message that started the run.
- A task run belongs to the file that owns the task's ID, in the team folder the ID is bound to (`contracts/tasks-api.md`, "Index"). A copy that claims the ID in another team doesn't make the run visible there.

## Run modes

A run picks a mode on top of the tool rules. The context's `rules` already have it applied, so the worker follows `rules` as it always does, and the MCP server applies the same rules to the run's calls.

| Mode | Value | What changes |
|---|---|---|
| Ask before changes | `ask_before_changes` (default) | Nothing: the person's rules as they are |
| Accept edits | `accept_edits` | Edit tools run without asking: `write_file`, `create_task`, `update_task`, and the sandbox's `edit`. `restore_version` and the sandbox's `shell` still ask |
| Full access | `full_access` | Every tool runs without asking (`*` is Allowed), except tools that are Off |

- A mode only lets more run. Off always holds.
- When the workspace's `*` rule is Off, a mode changes nothing: it can't open what the workspace did not allow itself.
- The workspace's `maxRunMode` caps the mode. A start above it answers `403`, saying how far the workspace goes. A run already going when an owner or admin lowers the cap follows the lower mode from its next context and its next MCP call.
- The sandbox's approval presets use the same modes with dashes (`ask-before-changes`, `accept-edits`, `full-access`) for a harness's own tools. The worker passes the context's `rules`, which already have the mode applied.
- Chat runs use the default mode.

## Rule keys

One set of rules, in the same settings, covers every tool a run can use:

| Key | Tool | Enforced by | With no rule |
|---|---|---|---|
| `list_files`, `read_file`, `search_files`, `list_versions`, `list_tasks`, `get_task`, `next_task` | Otterflo MCP tools that only read (`readOnlyHint`) | The MCP server | Allowed |
| `write_file`, `restore_version`, `create_task`, `update_task` | Otterflo MCP tools that change something | The MCP server | Ask |
| `shell` | A coding agent's commands in its sandbox | The harness | Ask |
| `edit` | Writing, editing and patching files in the sandbox's copy (saved as versions when the run ends) | The harness | Ask |
| `read` | Reading files in the sandbox | The harness | Allowed |
| `glob`, `grep`, `skill` | Finding and searching files, loading skills | The harness | Follow `read` |
| `webfetch` | Fetching web pages. Allowed also gives the run's sandbox the internet, when the server allows it (`SANDBOX_EGRESS`); Off gives it none. A rule set for it is Allowed or Off: a sandbox can't ask before each connection, so `ask` answers `400`, and a `*` of Ask makes it Off. Full access, or a `*` of Allowed, opens it like any tool that isn't Off | The harness | Off |
| `*` | Every tool without a rule of its own | Both | |
| any other name | MCP tools of connections, as they appear | The MCP server that offers them | Ask, unless read-only |

- A person's own rule wins over the workspace's, except that the workspace's Off always holds.
- A run's `rules` always settle `webfetch`: the API writes it out as Off when nothing allows it (no rule and no `*`, a `*` of Ask, or an Ask stored before `ask` was refused), so the worker, the runner and the harnesses never fall back to Ask for it. It is left out only when it follows a `*` of Allowed (Full access) or Off. Migration `1795370000202` turned stored `ask` rules for it into `off`.
- `GET /v1/workspaces/:id/tool-rules` lists these tools in `tools`, with `source` (`otterflo` or `sandbox`), `readOnly`, `follows` for the ones that follow another tool, and `group`, the section of Settings · Agent rules it belongs in. `tools` comes by group, in this order; a group without tools is left out:

| `group.id` | `group.title` | Tools |
|---|---|---|
| `read` | Read files and tasks | `list_files`, `read_file`, `search_files`, `list_versions`, `list_tasks`, `get_task`, `next_task`, `read`, `glob`, `grep`, `skill` |
| `write` | Write files | `write_file` |
| `move` | Move, rename and delete | none yet, so it is left out |
| `restore` | Restore old versions | `restore_version` |
| `tasks` | Create and update tasks | `create_task`, `update_task` |
| `shell` | Run shell commands | `shell` |
| `code` | Edit code | `edit` |
| `web` | Fetch web pages | `webfetch`: Allowed or Off only |
- The harness also reads `bash` for `shell`, and `write` and `patch` for `edit`, and `<server>:<tool>` or `<server>:*` for MCP tools. The API's rules use the plain names above.

## Approvals

`Approval`: `{ id, runId, tool, title, details, input, requestedFor, createdAt, status, expiresAt }`, plus `decision`, `message`, `decidedAt` and `run: { kind, chatId, taskId, agent }` for the Inbox.
- `requestedFor` is `{ userId, name }`. `status` is `pending`, `allowed`, `denied`, `canceled` (the run ended first) or `expired` (nobody answered in time).
- `details` is one plain sentence. On cards the MCP server makes, `title` is at most 80 characters and `details` at most 240.
- `input` has secrets and masked data removed. It keeps up to 64 KiB of the tool's input, as JSON. When anything was cut, it has `inputTruncated: true`: a card then says the person isn't seeing all of it, or doesn't offer Allow.
- Text in a card is stored without NUL characters or half emoji: a lone surrogate becomes U+FFFD.
- `expiresAt` is when the card expires if nobody answers: for a call the MCP server holds, and for a coding agent's own ask. Null when the run waits as long as it takes (the built-in agent).

Rules:
- The agent's tools come from the Otterflo MCP server (files, tasks, connections) and, for coding agents, from the sandbox (shell, file edits, running code).
- Each tool call follows the run's rule for it ("Rule keys", with the run's mode):
  - **Allowed:** it runs.
  - **Ask:** an approval is created and the run waits until the person answers.
    - The built-in agent waits durably (a Mastra workflow suspend). The wait survives restarts and resumes when the approval is answered.
    - A coding agent's sandbox tools wait in the worker's process, like a call the MCP server holds: up to `MCP_APPROVAL_TIMEOUT_SECONDS` (default 300, so 5 minutes). Then the card expires (`approval.resolved` with `status: "expired"`), and the agent hears the MCP server's words: "Nobody answered the approval for <tool> within 5 minutes, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message." A decision that lands at the last moment still counts. After two of the run's approvals expired, its next asks are refused at once, with no card.
    - A call to the MCP server with a run token waits in the MCP server ("Rules on the MCP server").
  - **Off:** the tool is never offered to the agent, and a call to it anyway is refused.
- An approval goes only to the person the run acts for, and only they answer it, signed in. An API key can list approvals but not answer them (`403`).
- A card past its `expiresAt` can't be answered (`409`), even before anything marks it `expired`.
- `always_allow` saves a rule for that person and tool in the workspace, once the answer stands: for a worker's card, once it is in the run's events. An answer that can't reach the run is put back, and no rule is saved.
- Rules (`GET /internal/runs/:runId/context` sends them as `rules`, by tool name): a person's own rule wins over the workspace's, except that the workspace's Off always holds. `*` is the workspace's rule for tools with none of their own. A tool with no rule at all: read-only tools (MCP `readOnlyHint`) are allowed, every other tool asks, so `write_file`, `restore_version`, moves, deletes and destructive tools ask by default. The run's mode is applied on top ("Run modes").
- `deny` sends `message` back to the agent as the reason.

### Rules on the MCP server

The MCP server applies the run's rules, with the run's mode and the workspace's cap, to every tool call made with a run token (`ofr_…`), as the rules are when the call is made. Workspace API keys (`ofk_…`) act as their owner and are not gated.

- **Off:** the tool is left out of `tools/list`. A call to it anyway answers the tool error "<tool> is turned off in this workspace, so this run can't use it. Carry on without it."
- **Ask:** the server creates an approval card for the person (`approval.requested`, with `source` `mcp` and `expiresAt`), tells the worker it holds a call (`hold`, below), and keeps the call open until:
  - the person allows it: the tool runs, and the call answers with its result;
  - the person denies it: the tool error "The person you work for said no to <tool>: <message> Don't try it again; carry on without it.";
  - the run ends: the tool error "The run ended before anyone answered, so <tool> did not run.";
  - **`MCP_APPROVAL_TIMEOUT_SECONDS` pass (default 300, so 5 minutes; at most 540):** the approval expires, and the call answers the tool error "Nobody answered the approval for <tool> within 5 minutes, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message."
  - the agent hangs up: the approval expires.
- After two approvals of a run expired, its calls that need an approval are refused at once, so an unattended run doesn't wait again and again.
- The timeout stays below the agents' own MCP call timeout (10 minutes: OpenCode's config, `MCP_TOOL_TIMEOUT` for Claude Code), so the agent hears the server's answer. Codex's default is 60 seconds and can't be set over ACP yet.
- **Allowed:** the tool runs.
- **Approval grants.** The built-in agent asks before it calls (its durable wait). When it resumes after an allow, it sends the approval's id in `X-Otterflo-Approval`. A call with an allowed, unused approval of the same run and tool runs once without a second card. Only runs without a sandbox (the built-in agent) may send it: a sandboxed run's header is ignored wherever its call comes from, and the MCP gateway removes it from sandboxes' calls too. Sandboxed runs' tokens reach the MCP server only on its internal path, `/internal/mcp`, through the gateway; on the public `/mcp` they get `403`.
- Coding agents don't ask before the Otterflo MCP tools themselves (the harness gets `otterflo:*` Allowed, and the Off tools Off), so a call makes one card, held by the server.
- Approvals the server holds are answered like any other: `POST /v1/approvals/:id`. The decision reaches the holding API instance over Redis pub/sub (`otterflo:mcp-approvals`); the held call also reads the approval every 2 seconds.
- **Task runs** reach their task's team only, files and tasks alike: the storage token behind the file tools covers that team's folder, and the task tools work in that team (`contracts/product-api.md`, "MCP server"). Chat runs reach what their person does.
- A run token's MCP sessions end with the run, and last no longer than the token. Its requests count against the same budget as an API key's: 600 a minute.

## Agent worker (`apps/agents`)

- A Node service built on Mastra, used as a library. Its core is Apache-2.0; never import anything under Mastra's `ee/` folder. Its state lives in the Postgres schema `agents`.
- It takes runs from the product API: the API enqueues them on the Redis stream `otterflo:runs`.
- It reports progress by appending events to the Redis stream `otterflo:run-events`. The API serves those to clients and writes messages and steps to its own tables.
- It acts with tokens the API mints for the run: a storage token narrowed to what the run needs, and MCP access as "<agent> for <person>".
- Model providers come from the workspace's settings. A development fallback reads `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` from `apps/agents/.env`, which is never committed. Tests use mock models.
  - The fallback serves only a model the workspace has no provider for (the context's `model.providerId` is null), at the provider's own address. It never serves a workspace that added its own provider, and never goes to a `baseUrl` a workspace chose.
  - A workspace key the API can't decrypt (`model.keyUnreadable`) fails the run: "The <provider> key saved for this workspace can't be read, so the run can't call the model. An owner or admin can add the key again under model providers."
- It enforces the budget: when `maxCostCents` or `maxMinutes` is reached, it stops the run with status `stopped` and a reason.
- It runs coding agents when `SANDBOX_PROVIDER=docker` ("Agent kinds"), with a model proxy so no real key enters a sandbox ("Model proxy").

## Private model endpoints

`ALLOW_PRIVATE_MODEL_ENDPOINTS` (default `true`) says whether model providers may use addresses on private networks, such as a local model server on a self-hosted install. Set it the same in the API and the worker.

- When it is `false`, a `baseUrl` (OpenAI-compatible, or OpenAI through a proxy) is refused if its host is, or resolves to, an address that is private, loopback, link-local (where cloud metadata lives), unspecified, carrier-grade NAT, multicast or reserved, in IPv4 or IPv6, including IPv4 inside IPv6. A host counts as private when any of its addresses is.
- The API checks when a provider is saved (`400`). The worker checks again before each segment of a run calls the model, because a name can point somewhere else by then; the run fails with the reason.
- The model proxy checks each coding agent's call as it connects to the provider, so a name can't change between the check and the call. The agent gets `403`.
- The built-in agent's calls to such a `baseUrl` go through the same kind of proxy, inside the worker on `127.0.0.1`, with the same check as it connects. Neither proxy follows a redirect: a provider's `3xx` goes back to the caller as it is.

## Worker protocol

The API and the worker talk through three Redis streams and two internal endpoints.

| Stream | From → to | Entry fields |
|---|---|---|
| `otterflo:runs` | API → worker (consumer group `agents`) | `runId` |
| `otterflo:run-control` | API → worker (consumer group `agents`) | `runId`, `type` (`resume`, `stop`, `hold` or `release`), `approvalId`, `decision`, `message`, `by`. `resume` has all four (`by` is JSON `{ userId, name }`, `message` is empty when there is none). `hold` and `release` have `approvalId`: the MCP server holds one of the run's tool calls for that approval, or no longer does, and the worker stops the run's clock meanwhile |
| `otterflo:run-events` | worker → API (consumer group `api`) | `runId`, `type` (an event name from "Events"), `data` (a JSON string). The API adds its own events (`approval.resolved`, `run.stopped`, and the MCP server's `approval.requested`) here too, so a run's events are numbered in one order |

- **Context.** The worker reads what a run needs with `GET /internal/runs/:runId/context`, using the agents service token (`AGENTS_SERVICE_TOKEN`). It returns `{ run, instruction, history, model: { provider, id, apiKey, baseUrl, providerId, keyUnreadable }, mcp: { url, token }, rules, budget }`. The decrypted key stays in the worker's memory. It is never logged, never written to Redis, and never enters a sandbox.
  - `model.providerId` is the workspace's model provider that serves the run's model, or null when it has none: only then may the worker's development key serve it ("Agent worker"). `model.keyUnreadable` is true when that provider has a key the API can't decrypt; `apiKey` is null then, and the run fails with a message saying so.
  - The worker tries the context again while the API is unreachable or answers `5xx` (an API restart), for about a minute, with waits that double up to 10 seconds. Any other answer is final.
- **Storage tokens.** `POST /internal/runs/:runId/storage-token` (agents service token) returns `{ token, expiresAt }`: a storage token for a task run's agent, as "<agent> for <person>", for the share root of the run's folder only. Tokens live 10 minutes; the worker asks again as it needs, and tries again for about a minute while the API is down, as for the context. `404`: the run is gone; `409`: the run's last event is stored; `400`: a chat run; `403`: the person left the workspace or can no longer reach the folder.
- **Approvals that time out.** `POST /internal/runs/:runId/approvals/:approvalId/expire` (agents service token): a coding agent's approval nobody answered within `approvalTimeoutSeconds`. The card expires and the API adds `approval.resolved` with `status: "expired"`. It returns `{ status: "expired", decision: null, message: null, expired }`, or, when the person decided first, `{ status: "allowed" | "denied", decision, message, expired }`, and the worker uses that decision. `expired` counts the run's expired approvals, this one included. A card not stored yet expires when it is. `404` for ids that aren't UUIDs.
- **`/internal` is never public.** The worker calls the API inside the network (`API_INTERNAL_URL`, `http://api:4302` in Docker). The public proxy answers `404` for `/internal` on the API's host, in any letter case, in development as in production.
- **Numbering.** The API numbers events (`seq`) as it stores them. The worker sends them in order and does not number them.
- **Approval ids.** The worker creates approval ids (UUIDs) and sends them in `approval.requested`, so it can match the `resume` that answers each one. The MCP server makes its own for the calls it holds; it answers those itself, so no `resume` goes to the worker for them.
- **MCP access.** `mcp.token` is a short-lived token the API mints for the run. With it, the API's MCP server acts as the person who started the run, applies the run's rules ("Rules on the MCP server"), and records changes as "<agent name> for <person>".
  - The built-in agent waits for one MCP tool call up to `approvalTimeoutSeconds` plus a minute (6 minutes by default), longer than the server holds a call for an approval, so it hears the server's answer.
  - Format: `ofr_…` (HMAC-signed by the API). Only the MCP server takes it, not the REST API.
  - It lives the run's `maxMinutes` (at most 4 hours) plus 10 minutes, and stops working as soon as the run ends (or is asked to stop). The worker gets a fresh one with each context, at the start and at each resume.
  - A run in a sandbox gets one token for the whole run, because the agent can't fetch another: it lives 24 hours plus `maxMinutes`, and stops working when the run ends.
  - `mcp.url` is `API_INTERNAL_URL` (else `API_PUBLIC_URL`) plus `/mcp` for the built-in agent's runs, and plus `/internal/mcp` for sandboxed runs, whose tokens get `403` on `/mcp`. When `SANDBOX_MCP_URL` is set, sandboxes use it instead: the MCP gateway, which forwards to the API's `/internal/mcp`.
- **Context, in full.** `{ run, instruction, history, model: { provider, id, apiKey, baseUrl, providerId, keyUnreadable }, mcp: { url, token, expiresAt }, rules, budget, person: { userId, name }, workspace: { id, name }, folder, storageUrl, fastModel, approvalTimeoutSeconds }`. `fastModel` is `{ provider, id }`: where an agent's small, quick calls go ("Fast model"). `approvalTimeoutSeconds` is `MCP_APPROVAL_TIMEOUT_SECONDS`: how long a coding agent's card waits. `history` is the chat's earlier messages, oldest first: `[{ role: "user" | "assistant", content, name }]`, as the run's person reads the chat: agents' messages hidden from them in a shared chat are left out (`contracts/chat-sharing.md`). `instruction` adds the paths of attached files. `rules` have the run's mode applied, capped at the workspace's `maxRunMode`. `folder` is the workspace folder a task run works in (its project folder, or its team folder), as the task is now, such as `/Marketing/Spring launch`; it is null for chat runs. A harness's `files.folder` comes from it. `storageUrl` is the storage service as the API reaches it (`STORAGE_INTERNAL_URL`). `404`: the run is gone; `403`: its person left the workspace.
- **Several API instances.** One instance at a time reads `otterflo:run-events`: the one holding a Postgres advisory lock, which it also writes with. Every instance serves server-sent events, told of new events over Redis pub/sub (`otterflo:run-events:live`). Its connection uses TCP keepalives on both ends and a statement timeout, so a network partition frees the lock within about a minute.
- **What is stored.** Text in events loses NUL and any half character (a lone UTF-16 surrogate becomes U+FFFD), and is cut by characters, never in the middle of one. The worker keeps at most 200,000 characters of one message: past that, it sends "[Otterflo cut this message here: it was longer than 200,000 characters.]" once as the message's last `message.delta`, and drops the rest of it. The run's summary is made from at most the first 10,000 characters of the last message. A coding agent's text for the summary is capped the same way. An entry Postgres still can't store is kept aside in `run_event_failures`, acknowledged, and the stream moves on; a run's last event that can't be stored is replaced by one that ends the run, without what was lost.
- **Run ended.** Inside the API, `RunsService.onRunEnded(listener)` gets `{ runId, workspaceId, kind, chatId?, taskId?, status, summary, changedFiles, startedBy }` once a run's last event is stored. The instance that reads the stream calls the listeners beside its event loop, a few runs at a time, so a slow listener holds up no events. They are called at least once: when one throws, or the instance stops first, all of the run's listeners are called again later (after 30 seconds, then twice as long each time, up to an hour), until every one succeeds. Listeners must be safe to repeat, and should throw only for what another try can fix.
- **The worker's state.** Besides Mastra's tables, the worker keeps `agents.otterflo_run_state`: usage, working time, changed files and the approval a run waits on. Claims on it make a start and a resume happen once, whichever worker reads them. Restarting a worker ends the runs it was working on (`run.failed`); the built-in agent's runs waiting for an approval carry on.
- **Workers that stop answering.** Each worker writes a heartbeat to `otterflo_run_state` every 15 seconds and renews the Redis key `otterflo:agents:alive:<worker>` with it, for 90 seconds; it removes the key when it stops. Another worker takes a run whose heartbeat is 90 seconds old only when the run's worker has no key left (it is gone, not only slow to write to Postgres), and only if the run is still that worker's. The run fails as interrupted (`run.failed`, with its usage and changed files).
- **Stops while a run suspends.** A stop that reaches the worker while a run's segment suspends for an approval (after the segment checked for a stop) ends the run once the segment is put away, as a stop while waiting does: `run.finished` with status `stopped` and "Stopped while it waited for an approval." A worker that hears another's stop broadcast also ends a run waiting for an approval, once, whichever worker claims it.
- **Stops while a run starts or resumes.** A stop that reaches a worker while no worker has the run's segment in its list (it was claimed, and its context is being read) leaves the Redis key `otterflo:agents:stop:<run id>` for 10 minutes. The segment checks for it as soon as it is in its worker's list, and the run ends with `run.finished`, status `stopped`, before anything runs: a resume doesn't run the approved tool, and Mastra's snapshot of the run is dropped.
- **Resumes that fail.** A run that can't resume after an approval (its context can't be read) fails with `run.failed`, its `usage` and `changedFiles` so far, and `conflicts: []`.
- **What the workers can run.** Each worker keeps the Redis hash `otterflo:agents:available` up to date: field `<harness id>|<worker>`, value until when (ms since the epoch) it can run that harness, and `sandbox:docker|<worker>` while it can start sandboxes (Docker answers). It renews them every 30 seconds, for 90 seconds, and takes its fields back when it stops. The API turns a verified coding agent on while one of its fields is current, and says `no_sandbox` while no worker reports `sandbox:docker` ("Agents list").
- **Budgets.** `maxMinutes` counts working time only, not time waiting for an approval: not the worker's own waits, and not calls the MCP server holds (`hold` to `release`). Cost comes from token usage and the price table in `apps/agents/src/models/prices.ts`; a model without a price has `costCents: null`, and only its time budget applies. A coding agent's calls reserve their worst case before they go out, so calls going at once can't pass `maxCostCents` ("Model proxy").
- **Queued too long.** A run no worker picks up within 10 minutes fails, with a message saying so.
- **Claims.** Reading the context of a queued run claims it for the worker: from then on a stop goes to the worker (`stop` on `otterflo:run-control`) instead of ending the run at once. A run stopped before a worker read it reads as `stopped`, and the worker leaves it.
- **Stopped, never ended.** A run that is `stopped` with no `finishedAt` and no event for 10 minutes (a lost stop) gets `run.finished` with status `stopped` from the API, so its listeners run.
- **Cards left behind.** An MCP card still pending a minute past `expiresAt` (the API instance holding its call stopped) gets `approval.resolved` with status `expired` from the API, so the run moves on and the Inbox clears.
- **Answers that got lost.** When a run did nothing since a person answered one of the worker's cards (its last event is still that `approval.resolved`, a minute on), the API sends the `resume` again, at most every 5 minutes. A `resume` that arrives twice does nothing the second time: the worker claims each one once.
- **Concurrency.** `AGENTS_CONCURRENCY` counts runs at work. A coding agent's run waiting for a person keeps its sandbox but takes no place, like the built-in agent's durable waits.

## Model proxy

Coding agents call their model through a proxy in the worker, so the real key never enters a sandbox.

- For each run, the worker makes a random token (`ofp_…`), kept only in its memory, and gives the agent the token as its API key and the proxy as its base URL: the root for Anthropic (Claude Code adds `/v1/messages`), and the root plus `/v1` for OpenAI-style APIs. The token works only while the run is active in that worker, and stops when it ends.
- The proxy forwards only model calls: Anthropic `POST /v1/messages`, `POST /v1/messages/count_tokens`, `GET /v1/models`; OpenAI-style `POST /chat/completions`, `POST /responses` (and `/responses/compact`, `GET /responses/:id`, `POST /responses/:id/cancel`), `GET /models`. With or without a `/v1` prefix. Anything else answers `404`.
- It checks the token (`401` when it is wrong or its run ended), refuses calls once the run's cost budget is spent or the run stopped (`403`), puts the run's model in every call, injects the workspace's key (or the development key) and forwards the call to the provider: Anthropic, OpenAI, Mistral, or the workspace's OpenAI-compatible base URL. Google models aren't offered to coding agents yet.
- A call that names the run's fast model keeps it ("Fast model"): that is how an agent's small, quick calls (Claude Code's small fast model) reach it. Every other call gets the run's model, whatever the agent asked for.
- **What a call may hold.** The proxy reads each call's body and passes only what it knows, so the provider can't reach the internet for the sandbox:
  - Top-level fields: the messages or input, the model, the sampling and output limits, tools and tool choice, streaming, reasoning, metadata, prompt caching. Others are left out, as is a `service_tier` billed above the price table (`priority`).
  - Tools: the agent's own (Anthropic tools with no type or `custom`; OpenAI `function`, and `custom` for the Responses API).
  - Content: text, images and documents sent inline, tool calls and results, thinking.
  - Refused with `400` and the reason: `mcp_servers` and MCP tools or blocks, code execution, other server tools, tool types it doesn't know, files kept on the provider's side, stored prompts (`prompt`) and background responses (`background: true`, which can't be counted while they run).
  - The provider's web search and web fetch, and content it fetches from a URL, pass only when the run may use the web: its `webfetch` rule is Allowed and the server allows sandboxes the internet (`SANDBOX_EGRESS`). Otherwise `400`. Web search passes only where it has a price (Anthropic's: $10 per 1,000 searches), with at most 5 uses a call unless the call says otherwise; web fetch with at most 5 uses and 20,000 tokens a page. A URL counts in every form a provider reads one: an `image_url` given as a plain string (Mistral fetches it) or as `{ url }`, an `input_image`'s `image_url`, an `input_file`'s `file_url`, and inline data (`input_audio`, `file_data`) that is a URL instead of base64. Content parts are checked in messages, in tool outputs (`function_call_output`, `custom_tool_call_output`) and in a prediction. `data:` URLs pass. An `image_url`, `input_audio` or `file` object with a key the API doesn't define is refused, and so is an `image_url` that is neither text nor an object with a `url`.
  - A Responses call that continues a stored response (`previous_response_id`) or refers to stored items (`item_reference`) passes only when the run streamed that response through the proxy, which then knows what it holds ("The budget can't be overspent"). Otherwise `400` ("This call refers to the stored response <id> the run didn't stream through Otterflo's model proxy, so what it costs can't be counted. Send the conversation in the call instead."). The agents we run don't need either: OpenCode 2.3.2 sends the whole conversation over HTTP (it uses `previous_response_id` only in its WebSocket transport and its compaction code, and never `item_reference`). The Rust runner's proxy refuses both fields instead.
- **Headers.** Only `content-type`, `accept`, `user-agent`, a well-formed `anthropic-version`, and the `anthropic-beta` values for prompt caching and the context window (`prompt-caching-*`, `extended-cache-ttl-*`, `context-1m-*`, `context-management-*`; `web-search-*` and `web-fetch-*` when the run may use the web) go on. Other betas and every `openai-beta` are left out. The agent's own credentials and cookies are never passed on; provider errors are passed back as they are.
- **The budget can't be overspent.**
  - A run has at most 4 model calls going at once; more wait for a place.
  - Before a call goes out, it reserves its worst case: its `max_tokens` (or 128,000 when it names none) for each choice it asks for (Chat Completions' `n`) at the model's highest output price, plus its input (its size in bytes, divided by 4, at the highest input price, as if all of it were written to Anthropic's prompt cache for an hour), what its web tools may add, and what it continues on the provider's side: a stored response's input and output, and for each stored item the output of the response that made it. A call goes only while what the run spent plus what its calls in flight reserved stays within `maxCostCents`. Otherwise it waits for the calls in flight; with none left, it answers `403` ("This model call could cost up to $X, more than the $Y left of the run's spending limit of $Z, so Otterflo stopped the run.") and the run stops at its spending limit.
  - Every model call is counted, whatever the size of its answer. A successful call of a priced model whose final counts the proxy couldn't read (an answer without usage, a stream cut short, an agent that hung up) counts at its worst case. Reading a stored response (`GET /responses/:id`), counting tokens and listing models cost nothing and aren't counted.
- Streaming answers pass through as they come. On the way, the proxy reads the token counts (Anthropic's `message_start` and `message_delta`, Chat Completions' last chunk, which it asks for with `stream_options.include_usage`, and the Responses API's `response.completed`) and adds them to the run's usage, priced with the worker's table at the model that made the call. Anthropic's prompt-cache writes cost 1.25 times the input price for five minutes and twice for an hour (every write counts as an hour's when the answer doesn't split them); its web searches $0.01 each. What the agent reports about its own cost is not counted.
- Its errors have the shape `{ "type": "error", "error": { "type", "code", "message" } }`, which both SDKs read.
- It listens on `MODEL_PROXY_HOST:MODEL_PROXY_PORT`; sandboxes reach it at `MODEL_PROXY_URL`.

## Agent kinds

The built-in agent (`otterflo`) runs inside the worker. Coding harnesses (`opencode`, `claude-code` and `codex`) run inside a sandbox. Both plug into the run through the same interface. The interface is exported by `packages/sandbox` (`@otterflo/sandbox`):

- Agent and harness ids are open-ended strings, listed in one registry, `packages/agent-registry` (`{ id, name, kind, harness, builtIn, verified, available, logo, personalSignIn, modelProviders, mcpClientNames, mcpClientNamePrefixes }`, and `clients`, deprecated: the same as `mcpClientNames`). A coding agent is one entry there. Its `available` is off by default; `agentsWith` and `findAgentWith` turn a verified one on while an agent worker reports that it can run it: `SANDBOX_PROVIDER=docker`, and the agent's image is on the machine (`otterflo:agents:available`). Otherwise starting it answers `400` ("<agent> can't run tasks on this server yet"). Outside production, `DEV_VERIFIED_AGENTS` (comma-separated, such as `codex`) has the API treat those coding agents as verified, to try one end to end; with `NODE_ENV=production` it is ignored, with a warning at boot.
- `verified` is separate from the image: it says the agent ran a task end to end through Otterflo. OpenCode and Claude Code are verified. Codex is wired but not verified, so it stays off even when a worker has its image; set `verified` in the registry once it has run a task end to end.
- Assistants that work over MCP are entries too (`kind: "mcp"`, `harness: null`): ChatGPT, Claude, Gemini, Grok, Grok Bot, Muse, Kimi, DeepSeek, Manus, Perplexity Computer, Cue, Replit Agent, Claude Duet, OpenClaw, Hermes Agent, NanoClaw and Paperclip. They are never started; starting one answers `400`. Open-source ones (OpenClaw, Hermes Agent, NanoClaw) can become coding agents later.
- The worker runs agents by harness id through its own seam (`apps/agents/src/kinds`): the built-in agent, and an adapter that runs any `Harness` (`harnessKind`). A run whose harness the worker doesn't have fails with a message.

```ts
type Rule = 'allowed' | 'ask' | 'off';

interface HarnessRun {
  runId: string;
  instruction: string;            // what to do, in plain words
  workdir: string;                // the folder the agent works in, inside the sandbox
  model: { provider: string; id: string; apiKey?: string; baseUrl?: string;
    fastId?: string };            // fastId: added, the model for the agent's small, quick calls
  mcpServers: { name: string; url: string; headers: Record<string, string> }[];
  rules: Record<string, Rule>;    // by tool name, with '*' as the default
  budget: { maxCostCents: number; maxMinutes: number };
  files?: {                       // added: the workspace folder the run works on
    storageUrl: string;           // the storage service, as the worker reaches it
    folder: string;               // copied into workdir at the start, for example "/Marketing/Spring launch"
    token(): Promise<string>;     // a current storage token for the run (tokens live 10 minutes)
  };
  network?: 'none' | 'internal' | 'egress'; // added: the sandbox's network for this run
}

interface HarnessCallbacks {
  onEvent(event:
    | { type: 'message.delta'; text: string }
    | { type: 'step.started'; stepId: string; tool: { name: string; server: string }; title: string }
    | { type: 'step.finished'; stepId: string; status: 'ok' | 'error' | 'denied'; summary: string }): void;
  requestApproval(request: { tool: string; title: string; details: string;
      input: unknown }):          // input: secrets hidden, at most 64 KiB, `inputTruncated: true` on it when cut
    Promise<{ decision: 'allow_once' | 'always_allow' | 'deny'; message?: string;
      expired?: boolean }>;       // expired: added, nobody answered in time; message tells the agent to carry on
  signal: AbortSignal;            // aborts when the run is stopped or out of budget
}

interface HarnessResult {
  status: 'finished' | 'failed' | 'stopped';
  summary: string;
  usage: { inputTokens: number; outputTokens: number; costCents: number };
  changedFiles: string[];         // workspace paths
  conflicts?: string[];           // added: workspace paths someone else saved during the run; the agent's version was not saved
  skipped?: { path: string; reason: string }[]; // added: files changed or created but not saved, and why
  deleted?: string[];             // added: files the agent deleted in the sandbox, kept in the workspace
  saveError?: string;             // added: why the changed files could not be saved at all; the sandbox is kept for an hour
  notes?: string[];               // added: what the run's summary says after the agent's words, such as that it stopped at its limit for one turn
}

interface Harness {
  id: string;                     // a harness id from packages/agent-registry
  run(run: HarnessRun, callbacks: HarnessCallbacks): Promise<HarnessResult>;
}

interface Sandbox {
  id: string;
  workdir: string;
  exec(command: string[], options?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number;
    stdin?: string | Uint8Array }):                                  // stdin: added
    Promise<{ exitCode: number; stdout: string; stderr: string;
      truncated?: boolean }>;                                        // truncated: added, the output was cut at the provider's limit
  stop(): Promise<void>;
  // Added after the coding harness spike (docs/specs/coding-harness-spike.md):
  spawn(command: string[], options?: { cwd?: string; env?: Record<string, string> }): Promise<SandboxProcess>;
  writeFiles(files: { path: string; content: string | Uint8Array; mode?: number; readOnly?: boolean }[]): Promise<void>;
  readFile(path: string, options?: { maxBytes?: number }): Promise<Uint8Array>; // too_large past maxBytes (default 128 MiB)
  endpoint(port: number): Promise<string>;  // the base URL where the worker reaches `port` inside the sandbox
  keep?(until: Date): Promise<void>;          // added: the provider's clean-ups leave it alone until then (its files could not be saved)
}

interface SandboxProcess {        // added: a process that keeps running, for agents that speak over stdio
  stdin: NodeJS.WritableStream;
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  exit: Promise<number>;
  kill(): Promise<void>;
}

interface SandboxProvider {
  kind: 'docker' | 'runner' | 'desktop' | 'hosted';
  create(options: {
    image?: string; env?: Record<string, string>;
    network?: 'none' | 'internal' | 'egress';                    // 'internal': added
    workdir?: string; ports?: number[];                          // added
    limits?: { cpus?: number; memoryMb?: number; pids?: number }; // added
    labels?: Record<string, string>;                             // added
  }): Promise<Sandbox>;
}
```

- **Harnesses.** `createHarness(id, options)` from `@otterflo/sandbox` returns one for `opencode` (OpenCode's HTTP API; `opencode: 'acp'` runs it over ACP instead), `claude-code` and `codex` (both over the Agent Client Protocol). Other ids return undefined. Ids match `packages/agent-registry`.
- **What was added, and why.**
  - `files` and `conflicts`: the harness copies the folder in, then saves each changed file with the version it read, so a file someone saved meanwhile comes back in `conflicts` instead of being overwritten. Files the agent deleted come back in `deleted` and are kept.
  - `skipped`, `deleted` and `saveError`: what save-back did not do, for the run's summary ("Coding agents in the worker"). The harness's own `summary` is the agent's.
  - `truncated` on an exec's result: its output was longer than the provider keeps (10 MiB a stream for Docker). A file listing that was cut fails save-back instead of taking the missing files as deleted.
  - `readFile`'s `maxBytes`: Docker sends a file as a tar archive, all at once, so the read stops past the limit.
  - `writeFiles` and `readFile` move files in and out. A `readOnly` file is root-owned, so the agent can read its config but not change its own rules.
  - `endpoint` and `create({ ports })`: the worker reaches OpenCode's server in the sandbox. `spawn`: ACP agents speak JSON-RPC over stdio.
  - `network: 'internal'`: the sandbox joins only a network of its own, made and removed with it, where it reaches the MCP gateway and the model proxy by name (`DockerSandboxProvider`'s `runNetworks`). Sandboxes never share one, so they can't reach each other. `egress` adds the internet. `docs/development.md`, "Sandboxes", has the development setup.
  - `HarnessRun.network`: each run picks its network ("Coding agents in the worker").
  - `model.fastId`: the fast model ("Fast model"). Claude Code gets it as its small fast model.
  - `expired` on an approval's answer: nobody answered in time. OpenCode's HTTP API gets the message with the reject; over ACP the harness sends it as the next prompt, saying nobody answered rather than that someone said no.
- **Rule keys a harness reads.**
  - `*`.
  - Sandbox tools: `shell`, `edit` (also covers write and patch), `read`, `glob`, `grep`, `skill`, `webfetch`. `glob`, `grep` and `skill` follow `read` unless set.
  - MCP tools: by name (`write_file`), or as `<server>:<tool>` and `<server>:*`.
  - A tool with no rule and no `*`: the read tools and the Otterflo MCP tools that only read run; the rest ask. Approvals carry the same key in `tool`, so `always_allow` saves a rule the next run reads.
  - Over ACP, a tool call is matched by its name, then by its kind (`execute` is `shell`), and only then by a title that names an MCP tool: a title can be the command itself, so a command titled `otterflo_read_file` is still `shell`.
- **Budgets in a harness.** The harness can stop itself at `maxMinutes` of working time (approval waits don't count) and at `maxCostCents` of the cost the agent reports. OpenCode and Claude Code price their own calls; `costCents` is 0 when an agent reports nothing. `inputTokens` includes cache reads and writes, and `outputTokens` includes reasoning tokens.
- **Denials.** OpenCode's HTTP API takes the person's `message` with a denial. ACP has no field for it, so the ACP harness sends the reason as the next prompt.
- **What a sandbox sends.** An ACP message over 16 MiB, an OpenCode event over 16 million characters, or an OpenCode API answer over 32 MiB ends that connection, and the harness keeps none of it: an ACP run fails with the reason; OpenCode's event stream reconnects and catches up. ACP's output is split into lines as bytes and its stderr decoded as a stream, so a character split between two reads stays whole.
- **Files.** At the start, the run's folder is copied from storage into the sandbox. At the end, the files the agent changed are saved back through the storage service as the person and agent, so each one becomes a version that can be kept or rewound.

### Coding agents in the worker

When a run's agent is a coding agent, `harnessKind` runs it like this:

1. It finds where the run's model calls go ("Model proxy"), with the workspace's key or the development key ("Agent worker"). A run with no key, a key that can't be read, or a provider coding agents can't use, fails before any sandbox is made.
2. It opens a proxy token for the run, and builds the `HarnessRun`:
   - `model`: the run's provider and model, with the proxy token as `apiKey`, the proxy's base URL as `baseUrl`, and the context's `fastModel` as `fastId` when it differs from the run's model;
   - `network`: `egress` when the run's `webfetch` rule is Allowed (its own rule, the workspace's, or the mode's) and the server allows it (`SANDBOX_EGRESS`), else `internal`. A worker on the host, without a network per sandbox (`SANDBOX_NETWORK` unset), starts only with `SANDBOX_EGRESS=true`, and then always uses `egress`: it never falls back to the internet on its own;
   - `mcpServers`: the Otterflo MCP server at `SANDBOX_MCP_URL` (else `mcp.url`), with the run's token;
   - `rules`: the context's rules for `*` and the sandbox tools, `otterflo:*` Allowed (the MCP server enforces those) and the Off MCP tools Off;
   - `budget`: no limits, because the worker enforces the run's budget itself (approval waits and held calls don't count, and cost comes from the proxy);
   - `files`: the context's `folder`, from `storageUrl`, with storage tokens from `POST /internal/runs/:runId/storage-token`;
   - `workdir`: `/workspace`.
3. The harness makes the sandbox (labelled with the run and the worker) on a network of its own, copies the folder in, and runs the agent. Its events become the run's events; its approval requests become approval cards and wait in the worker's process until `resume` answers them or they expire ("Approvals").
   - Every folder the sandbox user can write is a tmpfs volume of its own, removed with the sandbox: `/workspace` (1 GiB), its home `/home/agent` (512 MiB), `/tmp` (512 MiB), `/var/tmp` (128 MiB) and `/run/lock` (1 MiB). So a run can't fill the Docker host's disk. They count toward the sandbox's memory limit (2 GiB). The home starts with the image's `/etc/skel` files.
   - Claude Code's sandbox gets no `.claude/` folder or `.mcp.json` from the workspace's files, and saves none back: they would set its MCP servers, settings and hooks. Claude Code runs with tool search and experimental betas off (`ENABLE_TOOL_SEARCH=false`, `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`), as on the Rust runner: the model proxy would refuse what they send.
4. A stop, or a spent budget, aborts the harness. The harness saves the changed files back and removes the sandbox and its network. The run ends with `run.finished`, with `changedFiles` and `conflicts`, or `run.failed`. The proxy token closes.
   - Save-back first stops every process of the sandbox's user (`SIGSTOP`), so nothing the agent left running changes files while they are read.
   - A file that can't be read or saved is skipped, with the reason, and the rest are still saved. So are files past the run's limits: 100 MiB a file, and 10,000 files or 500 MiB in all, changed files first. A file renamed only in case is renamed in the workspace (and its folder, when every file in it moved), not saved as a new file. Two new files whose names differ only in case can't both be saved: the second is skipped.
   - A storage call is tried again while the storage service (or the API, for a token) is down. When it stays down, or Docker can't be reached, save-back stops: the run fails (`saveError`), and its sandbox is kept for an hour so the files can be recovered, then removed. The kept sandbox is renamed `<name>-kept-<until, ms since the epoch>`, so a worker that starts again leaves it and its network alone until then; every worker removes the kept sandboxes whose time is up every 5 minutes.
   - The run's summary says what was not saved: "Not saved: <path> (<reason>)", "Deleted in the sandbox but kept in the workspace: <paths>", and "The changed files could not be saved: <why>", after the notes on conflicts. A list names three files at most, and how many more.
   - Before those, the harness's `notes` follow the summary, however the run ends (finished, failed or stopped): an ACP agent that stopped at its limit for one turn (`max_tokens`, `max_turn_requests`) adds "The agent stopped at its limit for one turn, so the work may be unfinished." A finished run's summary keeps only the agent's first paragraph, so a note inside it would be lost.

**Not built yet: reattach.** A harness waits in the worker's process, so nothing picks a coding agent's run up after its worker stops. What happens:

- **The worker stops on purpose** (a deploy, `SIGTERM`, a dev restart): it aborts its harnesses, which save the files changed so far and remove their sandboxes, for up to 15 seconds. The run fails with "The agent worker stopped while <agent> was working on this run. Coding agents can't pick up where they left off yet, so start the run again." (plus "The file it changed was saved." when there were some). Its approval cards are canceled.
- **The worker crashes:** the run stays `running` until the same worker starts again, or another worker notices it sent no heartbeat for 90 seconds and its Redis key is gone ("Workers that stop answering"). Then it fails with "The agent worker stopped while it was working on this run. Start it again." The files changed in the sandbox are lost. The worker that starts again removes the sandboxes and networks it left behind (by its label); the worker that notices removes the run's sandbox and network.
- Both: a run waiting for an approval ends too, and its MCP token and proxy token stop working once it has failed.

## What changed for chat sharing (2026-11-23)

- Chats can be shared (`contracts/chat-sharing.md`). A chat run acts for whoever sent its message; the chat's readers see its runs and events with the parts they can't open hidden, and the chat's creator can stop them. The context's `history` is the chat as the run's person reads it.
- `step.started` gains `input` from the worker (the call's string arguments), which the API reads for the share roots each chat step uses and never stores or forwards. The API records those roots, and an approval card's, as it stores the event. Coding agents' harness steps (TypeScript worker and Rust runner) carry no `input` yet, so in a chat run they count as using every folder the run's person can open.
- `approval.resolved` gains `message`, the person's words with the answer (a denial's reason).
- `GET /v1/workspaces/:id/approvals` takes several statuses separated by commas, `since` and `limit`, and lists newest answered first.
- A run's changes are counted once it ends: each file's versions and the lines added and removed, for the Inbox's reviews (`contracts/product-api.md`, "Inbox").

## What changed in the review fixes (2026-11-23)

- Event text is cleaned before it is stored (no NUL, no half characters, cut by characters). An entry that still can't be stored is set aside in `run_event_failures` instead of stopping the stream; a run's last event is replaced so the run still ends ("What is stored").
- `run.failed` keeps `usage`, `changedFiles`, `conflicts` and `summary` in its event. After `run.stopped`, `run.finished` and `run.failed` leave the run `stopped`.
- A stop for a queued run a worker has already read goes to the worker ("Claims"). A stopped run the worker never ends is ended by the API after 10 minutes without events.
- Run-ended listeners run beside the event loop and are called again until they succeed.
- MCP cards an API instance left pending are expired, and lost answers to the worker's cards are sent again ("Cards left behind", "Answers that got lost").
- A run that can't be queued answers `503` with the code `unavailable`.
- In the worker and `@otterflo/sandbox`:
  - The model proxy passes only the call fields, tools and content it knows, and refuses with `400` what would have the provider reach the internet; web tools follow the run's `webfetch` rule. It forwards only the betas it needs, caps a run's calls in flight at 4, reserves each call's worst case before it goes out, counts every answer (at its worst case when its counts can't be read), and refuses background responses ("Model proxy"). Anthropic's cache writes and web searches are priced. It finds a URL to fetch in every form one takes (a plain-string `image_url`, inline data that is a URL, tool outputs), reserves the output of every choice (`n`), and lets `previous_response_id` and `item_reference` through only for responses the run streamed through it, reserving what they hold.
  - The context's `model` gains `providerId` and `keyUnreadable`: the development key serves only a workspace without a provider of that kind, never a custom `baseUrl`, and an unreadable key fails the run ("Agent worker").
  - With `ALLOW_PRIVATE_MODEL_ENDPOINTS=false`, the built-in agent's calls to a workspace's own address go through a proxy in the worker that checks each address as it connects and follows no redirect.
  - A stop that comes while a run suspends ends it, and so does one that comes while a run starts or resumes (`otterflo:agents:stop:<run id>`): a resume then doesn't run the approved tool. A stale run is taken only once its worker's Redis key is gone. A run that can't resume fails with its usage and changed files. Contexts and storage tokens are tried for about a minute during an API restart. The built-in agent's MCP calls wait `approvalTimeoutSeconds` plus a minute ("Worker protocol").
  - Save-back stops the sandbox user's processes first, skips (and reports) files it can't read or save and files past the run's limits, handles renames that change only case, fails instead of guessing when a listing was cut, and keeps the sandbox for an hour when it can't save at all, renamed so a worker that starts again leaves it alone until then. The run's summary says what was not saved; `HarnessResult` gains `skipped`, `deleted` and `saveError` ("Coding agents in the worker"). `HarnessResult` also gains `notes`: the turn-limit note now follows the summary however the run ends, instead of being cut with the summary's later paragraphs.
  - Every folder the sandbox user can write is a size-limited volume (`/workspace`, the home, `/tmp`, `/var/tmp`, `/run/lock`); `readFile` stops past `maxBytes`; an exec says when its output was cut (`truncated`). A worker without a network per sandbox starts only with `SANDBOX_EGRESS=true`. Claude Code's sandbox leaves out the workspace's `.claude/` and `.mcp.json`.
  - Approval inputs keep up to 64 KiB, with `input.inputTruncated` when cut. Every string the worker writes to an event is free of NUL and half characters, and a message keeps at most 200,000 characters, then says it was cut. ACP and OpenCode output is capped, and ACP tool calls are matched by name and kind before their title ("Agent kinds").

## What changed on 2026-11-22

- Coding agents run tasks: the worker runs OpenCode, Claude Code and Codex in sandboxes, and the registry turns each on while a worker can run it ("Agent kinds"). Codex is wired but not yet tried end to end.
- The model proxy keeps real keys out of sandboxes ("Model proxy").
- The MCP server enforces the run's rules for run tokens: Off tools are hidden and refused, Ask calls are held for an approval up to `MCP_APPROVAL_TIMEOUT_SECONDS`, and approval grants let the built-in agent's resumed call through ("Rules on the MCP server").
- Approvals gain `expiresAt` and the status `expired`; `approval.resolved` gains `status`.
- The sandbox's tool keys are part of the same rules, and `GET /v1/workspaces/:id/tool-rules` lists the tools in `tools` ("Rule keys"). Accept edits now covers the sandbox's `edit`.
- Agent settings gain `maxRunMode`: a start above it answers `403`, and contexts and MCP calls are capped at it.
- Owners and admins see chat runs without their content (`contentHidden`), and can stop them; `GET /v1/workspaces/:id/runs` lists a workspace's runs for them.
- Runs gain `conflicts`; `run.finished` and `run.failed` carry them.
- The worker protocol gains `hold` and `release` control messages, `POST /internal/runs/:runId/storage-token`, the context's `storageUrl`, a 24-hour MCP token for runs in a sandbox, and the `otterflo:agents:available` hash.
- `SandboxProvider.create` takes `network: 'internal'`.
- The worker runs in its own container in development, `agents`, with the Docker socket.

## What changed in the follow-ups (2026-11-22)

- `GET /v1/workspaces/:id/agents` lists every agent with `kind`, `logo`, `available`, `unavailableReason`, `enabled`, `personalSignIn`, `models` and `modelProviders`; `PATCH /v1/workspaces/:id/agents/:agentId` turns one on or off for the workspace, and a turned-off agent can't start (`400`). Agent settings' `agents` is deprecated.
- The registry gains `kind`, `verified`, `logo`, `personalSignIn`, `modelProviders` and `clients`, and the assistants over MCP; its `enabled` is now `available`. Codex stays off until it is verified. The coding agents `gemini` and `grok` are now `gemini-cli` and `grok-build`: `gemini` and `grok` are the assistants. Muse Code, Antigravity, fx and GitHub Copilot are listed as coding agents, not yet built.
- MCP clients the registry knows act as that agent (`codex-mcp-client` is Codex, `claude-ai` is Claude).
- Agent settings gain `fastModel`. The context gains `fastModel` and `approvalTimeoutSeconds`. The model proxy sends fast model calls there and prices each call by the model that made it.
- A coding agent's approval cards expire after `MCP_APPROVAL_TIMEOUT_SECONDS`, like the calls the MCP server holds, and carry `expiresAt`. The worker expires them with `POST /internal/runs/:runId/approvals/:approvalId/expire`.
- Each sandbox gets a network of its own, so sandboxes can't reach each other. Its internet access follows the run's `webfetch` rule, with `SANDBOX_EGRESS` as the ceiling. `HarnessRun` gains `network` and `model.fastId`; approval answers gain `expired`.
- Workers report `sandbox:docker|<worker>` in `otterflo:agents:available`.
- `GET /v1/workspaces/:id/runs` takes `startedBy=me`, for every member.
