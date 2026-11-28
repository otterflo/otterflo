# The built-in agent over ACP

How a runner (`apps/runner`) starts Otterflo's built-in agent (`apps/otterflo-agent`) in a sandbox and talks to it. The agent speaks the Agent Client Protocol (ACP) version 1, the agent side, over stdio, so the runner starts it like any coding agent ("Agents" and "Runners" in `docs/architecture.md`). Run events, approvals and budgets are in `contracts/agent-runs.md`.

The agent is a Mastra agent with the workspace's Otterflo MCP tools. It works only through those tools: it has no workspace files, so the runner copies nothing in and saves nothing back.

## Image

- `otterflo-sandbox:otterflo-agent-<OTTERFLO_AGENT_VERSION>`. The version is set in one place, `export const OTTERFLO_AGENT_VERSION = '…';` in `sandbox/versions.ts`, beside the coding agents' versions. The runner's `build.rs` and the Makefile read it from there.
- Built with `make sandbox-image-otterflo-agent`, from `sandbox/otterflo-agent.Dockerfile` with the repository as its context. The image is ours (AGPL-3.0-only), so it may be published.
- The command is `otterflo-agent`, run as the `agent` user (uid 1000, gid 1000), with `HOME=/home/agent` and the working directory `/home/agent`.

## Sandbox

The runner starts it with a read-only root filesystem. The agent writes nothing but its stdout and stderr: no caches, logs or temporary files. The writable places are tmpfs volumes at `/home/agent`, `/tmp`, `/var/tmp`, `/run/lock` and `/etc/otterflo/run`. They start empty, so the image keeps nothing it needs under them. There is no `/workspace`.

The sandbox reaches two hosts only: the MCP gateway (`mcp.otterflo.internal`) and the model proxy (`models.otterflo.internal:4310`). The agent calls nothing else.

## Environment

| Variable | Value |
|---|---|
| `OTTERFLO_RUN_FILE` | The run file. Default `/etc/otterflo/run/run.json` |

The agent reads no keys or settings from its environment. The image sets `NODE_ENV=production` itself.

## Run file

The runner writes it before the agent starts: JSON, owned by root, mode `0640`, readable by the `agent` group. The agent reads it at `session/new`. It never holds a real provider key.

```jsonc
{
  "version": 1,
  "run": { "id": "…", "kind": "chat", "chatId": "…", "taskId": null, "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, … },
  "instruction": "Tidy the launch notes.",          // also sent as the prompt (below)
  "history": [{ "role": "user", "content": "…", "name": "Alex Morgan" }, { "role": "assistant", "content": "…", "name": "Otterflo" }],
  "person": { "userId": "…", "name": "Alex Morgan" },
  "workspace": { "id": "…", "name": "Acme" },
  "folder": null,
  "rules": { "*": "ask" },
  "approvalTimeoutSeconds": 300,
  "model": {
    "provider": "anthropic",                          // anthropic | openai | google | mistral | openai-compatible
    "id": "claude-sonnet-5-5",
    "api": "anthropic",                               // the wire format: "anthropic" or "openai"
    "baseUrl": "http://models.otterflo.internal:4310/v1",
    "apiKey": "ofp_…",                                // the run's proxy token
    "fastId": null
  },
  "mcpToolTimeoutMs": 360000,
  "maxSteps": 50,                                     // optional
  "workspaceMap": "# Workspace map\n\n…"              // or null
}
```

- `run`, `instruction`, `history`, `person`, `workspace`, `folder`, `rules`, `approvalTimeoutSeconds` and `workspaceMap` are the API context's own values (`contracts/agent-runs.md`, "Context, in full").
- The agent uses `run.kind`, `run.taskId`, `run.posts`, `run.agent.name`, `person.name`, `workspace.name`, `history` and `workspaceMap` for its prompt. It ignores `folder`, `rules` (the MCP server applies them), `approvalTimeoutSeconds` (see `mcpToolTimeoutMs`) and `fastId`.
- `model.api` is the wire format. `anthropic`: Anthropic Messages, `POST {baseUrl}/messages`, the token as `x-api-key`. `openai`: Chat Completions, `POST {baseUrl}/chat/completions`, the token as a bearer token. Google, Mistral and OpenAI-compatible models all use `openai`, and so does OpenAI itself: the agent never calls `/responses`. Calls stream. The proxy counts usage and holds the budget, so the agent reports no usage.
- `mcpToolTimeoutMs`: (`approvalTimeoutSeconds` + 60) × 1000. The agent keeps each MCP call open at least this long, because a call under Ask waits at the API's MCP server until it is answered.
- `maxSteps`: the most model calls one prompt makes. Default 50.
- `workspaceMap`: the inline workspace map (`contracts/workspace-map.md`, "The run context"), or null. The agent puts it at the end of its system prompt, after a line saying it is the layout when the run started and that `workspace_map`, `describe_folder` and `list_files` show more. A run file without it, or with one that isn't text, has no map in the prompt.

A run file that is missing, isn't JSON, or has another `version` fails `session/new` (see "Errors").

## Messages

One JSON-RPC 2.0 message per line, each way. The agent writes only protocol messages to stdout. Anything else goes to stderr (the runner keeps its last 4,000 characters and shows them if the process dies); it never holds the token, the run file or tool inputs.

### initialize

The runner sends `{ protocolVersion: 1, clientCapabilities, clientInfo }`. The agent answers:

```json
{
  "protocolVersion": 1,
  "agentCapabilities": {
    "loadSession": false,
    "promptCapabilities": { "image": false, "audio": false, "embeddedContext": false },
    "mcpCapabilities": { "http": true, "sse": false }
  },
  "authMethods": [],
  "agentInfo": { "name": "otterflo-agent", "title": "Otterflo", "version": "<OTTERFLO_AGENT_VERSION>" }
}
```

No `authenticate`, modes or config options.

### session/new

```json
{
  "cwd": "/home/agent",
  "mcpServers": [{ "type": "http", "name": "otterflo", "url": "http://mcp.otterflo.internal/mcp", "headers": [{ "name": "Authorization", "value": "Bearer ofr_…" }] }]
}
```

The agent reads the run file, connects to every HTTP server in `mcpServers` with its headers (`@mastra/mcp`), and lists their tools. It answers `{ "sessionId": "<uuid>" }`. `cwd` is ignored. A server it can't reach, or a server that isn't `http`, fails the call (see "Errors"). One session per process.

### session/prompt

`{ sessionId, prompt: [{ type: "text", text }] }`, once per run, with the run's instruction. The agent joins the prompt's text blocks into the person's message, after the run file's `history`, and runs its tool loop: model call, tool calls, model call, until the model answers without a tool call or the loop hits `maxSteps`. It answers `{ "stopReason": … }` when the loop ends ("Stop reasons").

The prompt logic belongs to the agent: its system prompt (who it works for, the workspace, chat or task, and the workspace map last) and how `history` becomes messages (another person's message starts with their name).

**Runs with `posts`** (`run.posts: true`, `contracts/agent-runs.md`, "Posts and the session"). The MCP server lists `post_message` for them, and the system prompt says: people see only what you post with `post_message`; post a result, a question or a decision for them, in plain words; your own text is your working notes, which people see only when they open your steps; a run that posts nothing has its final answer posted for it. Nothing else changes: the agent's text still goes out as `agent_message_chunk`, which the API keeps in the session.

### session/cancel

A notification, `{ sessionId }`. The agent aborts the model call and its MCP calls (the MCP server then cancels a card it was holding), and answers the pending `session/prompt` with `stopReason: "cancelled"` within 5 seconds. The runner ends the process after that.

The process exits when stdin closes.

## Updates

Sent as `session/update` notifications, `{ sessionId, update }`.

### Text

```json
{ "sessionUpdate": "agent_message_chunk", "messageId": "msg_2", "content": { "type": "text", "text": "I saved the notes." } }
```

Each model call's text is one message, with a new `messageId` (`msg_1`, `msg_2`, …). The run's summary is the last message. The agent sends no thoughts and no plans.

### Tool call

When the model calls a tool, before the MCP call goes out:

```json
{
  "sessionUpdate": "tool_call",
  "toolCallId": "call_1",
  "title": "Save launch-notes.md",
  "kind": "edit",
  "status": "in_progress",
  "rawInput": { "path": "/Marketing/launch-notes.md", "content": "…", "baseVersion": 3 },
  "_meta": { "otterflo": { "tool": "write_file", "server": "otterflo" } }
}
```

- `toolCallId`: the model's id for the call.
- `title`: the step's title (`stepTitle`: "Read Q4 roadmap.md", "Save plan.md", "Search for \"launch\"", or the tool's own title). For people only.
- `kind`: `read` (read_file, list_files, list_versions, list_tasks, get_task, next_task, read_document), `search` (search_files), `edit` (write_file, restore_version, create_task, update_task, convert_document), `move` (move_file, move), `delete` (delete_file, delete), else `read` for a tool the server marks read-only (`readOnlyHint`) and `other` for the rest. For display only.
- `rawInput`: the tool's arguments, redacted as approval cards are: keys that name secrets become `"[removed]"`, NUL and half characters go, and JSON past 64 KiB is cut and carries `"inputTruncated": true`.
- `_meta.otterflo.tool`: the MCP tool's name as its server lists it; `_meta.otterflo.server`: the server's `name` from `session/new`. The runner classifies the step by these, never by `title` or `kind`, and takes `step.started`'s `input` (the arguments chat sharing reads) from `rawInput`. When `rawInput` has `inputTruncated`, a location may be missing from it: the runner then sends no `input`, so the step counts as using every folder the person can open.

### Tool result

```json
{
  "sessionUpdate": "tool_call_update",
  "toolCallId": "call_1",
  "status": "completed",
  "content": [{ "type": "content", "content": { "type": "text", "text": "Saved version 4" } }],
  "_meta": { "otterflo": { "tool": "write_file", "server": "otterflo", "changedPaths": ["/Marketing/launch-notes.md"] } }
}
```

- `status`: `completed` when the MCP call succeeded, `failed` when it returned `isError` or threw (a timeout, the server unreachable).
- `content`: one short text. `completed`: the step's summary (`stepSummary`: "Saved version 4", "3 items", "Done"). `failed`: the first line of the error, at most 300 characters.
- `_meta.otterflo.changedPaths`: on a `completed` call of a tool the server doesn't mark read-only, the workspace paths it changed (the result's `path`, `from` and `to`, else the arguments'). The runner adds them to the run's `changedFiles`. Left out when there are none.
- `_meta.otterflo.approval`: `denied`, `expired` or `canceled`, when the MCP result says why the call did not run (its `_meta.otterflo.approval`, see "Approvals"). The runner then finishes the step as `denied`. Left out otherwise.

Every `tool_call` gets one `tool_call_update` with `completed` or `failed`, also when the prompt is canceled (`failed`, "Stopped").

## Approvals

The agent never sends `session/request_permission`. Every tool is an Otterflo MCP tool, so the API's MCP server applies the run's rules to each call made with the run's token: Off tools are not listed, and a call under Ask waits at the server for the person's answer (it posts the approval card itself). The agent keeps the call open for up to `mcpToolTimeoutMs`.

- Allowed: the call runs and its result comes back.
- Denied, expired, or the run ended first: the call comes back as a tool error (`isError`) whose text tells the agent what happened and to carry on. The agent passes it to the model like any tool result (the MCP result as JSON), and goes on.

The MCP server marks those errors with `_meta: { "otterflo": { "approval": "denied" | "expired" | "canceled" } }` (built; `contracts/agent-runs.md`, "Rules on the MCP server"): `denied` when the person said no, `expired` when nobody answered in time, `canceled` when the run ended first. The text is unchanged. The agent copies the field to the `tool_call_update` (above). Other tool errors have no `approval`.

Nothing but the answer to a call's own card lets it through: there are no approval grants.

## Stop reasons

| `stopReason` | When |
|---|---|
| `end_turn` | The model answered without a tool call |
| `max_turn_requests` | The loop made `maxSteps` model calls and the model still wanted a tool |
| `max_tokens` | The last model call stopped at its output limit |
| `refusal` | The provider stopped the answer (a content filter) |
| `cancelled` | After `session/cancel` |

The agent sends no notes. For `max_turn_requests` and `max_tokens` the runner adds "The agent stopped at its limit for one turn, so the work may be unfinished." after the summary, as for every ACP agent (`notes` in `contracts/agent-runs.md`).

## Errors

A request that fails answers a JSON-RPC error. Its `message` is plain text a person can read; the runner shows it as the run's error.

| Code | When | Message |
|---|---|---|
| `-32600` | A request out of order: `session/prompt` before `session/new`, a second prompt while one runs | Says which |
| `-32602` | Params that don't fit (an unknown `sessionId`, no text in the prompt, an MCP server that isn't `http`) | Says which |
| `-32603` | The run file can't be read or has another `version` | "The agent could not read its run file: …" |
| `-32603` | An MCP server can't be reached at `session/new` | "The agent could not reach the workspace's tools: …" |
| `-32603` | A model call fails | "The call to <provider> failed: <the proxy's or provider's message>", or, without one, by status: 401 "The model proxy refused the run's token.", 404 "<provider> doesn't know the model <id>.", 429 "<provider> is limiting requests for this key. Try again later.", 5xx "<provider> had a problem (<status>). Try again later." |
| `-32601` | A method the agent doesn't offer | "Otterflo's agent does not offer <method>." |
| `-32700` | A line that isn't JSON (answered with `id: null`) | "The agent could not read a message: it is not JSON." |

Unknown notifications are ignored. A failed `session/prompt` doesn't end the process; the runner ends the run.
