# Coding harness spike

Status: **done**, 2026-11-22. The spike's TypeScript code has since been ported to the runner (`apps/runner`) and removed; the sandbox images are in `sandbox/`.

We tried OpenCode, Claude Code and Codex for real, inside the sandbox image, with no calls to paid model APIs. A scripted model and MCP server run inside the container instead (now `sandbox/fixtures`).

## In short

- OpenCode 2.3.2 works headless over its HTTP API: sessions, streamed events, permission asks with replies, stop, usage, and MCP servers with headers. This is the default OpenCode harness.
- The Agent Client Protocol (ACP) covers almost every popular coding agent, natively or through a maintained adapter. One ACP client in the worker, plus a small config per agent, runs OpenCode, Claude Code and Codex.
- Claude Code (through `claude-agent-acp`) ran end to end in the sandbox. Codex (through `codex-acp`) starts, signs in with an API key and opens a session.
- Rules map onto each agent's own permission system, and the harness answers what still asks. ACP has no field for a denial's reason, so the harness sends the reason as the next prompt.
- The main risk: everything inside the sandbox is readable by the agent's shell, including the model key and the MCP token.

## What we ran

| Agent | Version | How | Result |
|---|---|---|---|
| OpenCode | `@opencode/cli` 2.3.2 | HTTP API (`opencode serve`) | Full run: text, steps, two approvals, MCP call, a file saved back, usage |
| OpenCode | 2.3.2 | ACP (`opencode acp`) | The same full run |
| Claude Code | `@agentclientprotocol/claude-agent-acp` 0.109.1 (Claude Agent SDK 0.3.330) | ACP, scripted Anthropic endpoint via `ANTHROPIC_BASE_URL` | The same full run |
| Codex | `@agentclientprotocol/codex-acp` 2.9.0 (`@openai/codex` 0.171) | ACP | Starts, `authenticate` with `api-key`, `session/new`. Not prompted: that needs a scripted Responses API |

The end-to-end tests were in the TypeScript sandbox package; today the runner's real-Docker tests and the smoke test cover the same (`docs/development.md`, "Tests with real sandboxes"). Images: `make sandbox-image`, `make sandbox-image-claude-code`, `make sandbox-image-codex` (`sandbox/Dockerfile`).

## OpenCode

**Versions.** OpenCode 2 is the current line: `@opencode/cli` 2.3.2 (2026-11-18), MIT, at [github.com/anomalyco/opencode](https://github.com/anomalyco/opencode) (`sst/opencode` redirects there). OpenCode 1 (`opencode-ai` 1.19.6) is still published, with a different config and server API. The v2 OpenAPI file calls itself an "Experimental HttpApi surface".

**Headless server.** `opencode serve --stdio --hostname 0.0.0.0 --port 4096`.
- HTTP Basic auth: user `opencode`, password from `OPENCODE_PASSWORD`. Without it every route answers `401`.
- `--stdio` removes the password from the environment that tools inherit, prints `{"url": …}`, and stops the server when stdin closes. The harness holds stdin open with `tail -f /dev/null`.
- It starts with no network too: the model catalog (119 models) is bundled.

**Endpoints the harness uses.**

| Call | Use |
|---|---|
| `GET /api/info` | Ready check, version |
| `POST /api/session` `{ title, agent, model: { providerID, id }, location: { directory }, permissions }` | One session per run, with the run's rules |
| `POST /api/session/:id/prompt` `{ text }` | The instruction. Returns at once; the work streams as events |
| `POST /api/session/:id/permission/:requestID/reply` `{ decision: once \| always \| reject, message? }` | Answers an ask (`204`) |
| `POST /api/session/:id/interrupt` | Stop. `{ interrupted }` |
| `GET /api/session/:id` | Final `cost`, `tokens` and `outcome` |
| `GET /api/session/:id/permission` | Pending asks, after an event stream reconnect |
| `DELETE /api/session/:id/form/:formID` | Cancels MCP input forms nobody can fill |

**Events.** `GET /api/event` streams `data:` lines of JSON `{ id, type, data }` and `: heartbeat` comments. There is no replay, so the harness subscribes before it prompts. The events it reads:

| OpenCode event | Run event |
|---|---|
| `session.text.delta` | `message.delta` (a blank line between text blocks) |
| `session.tool.input.started` (`name`), then `session.tool.called` (`input`) | `step.started` |
| `session.tool.success` (`metadata.exit` for shell), `session.tool.failed` | `step.finished` |
| `permission.asked` (`action`, `resources`, `source.id` = the tool call, `metadata.input`) | `requestApproval` |
| `session.usage.updated` (`cost` in USD, `tokens` for the session so far) | budget check, usage |
| `session.execution.succeeded`, `failed` (`error.type`, `error.message`), `interrupted` (`reason`) | end of run |

**Config.** The harness writes one root-owned file and points `OPENCODE_CONFIG` at it. Keys: `model` (`provider/model`), `providers.<id>.settings.apiKey` and `baseURL`, a custom provider for `openai-compatible` (`package: "@opencode/ai/providers/openai-compatible"`), `mcp.servers.<name>` (`type: "remote"`, `url`, `headers`, `oauth: false`, `codemode: false`), `permissions`, `policies`, plus `share: "disabled"`, `update: "disable"`, `snapshots: false` and `websearch: false`.

The image sets `OPENCODE_DISABLE_PROJECT_CONFIG=1`: we checked that a workspace's own `opencode.json`, `.opencode/plugins` and `.opencode/agents` are then ignored. Otherwise a teammate's file could add plugins or MCP servers to someone else's run.

**Permissions** ([docs](https://opencode.ai/docs/permissions), source `packages/core/src/permission.ts`).
- Rules are `{ action, resource, effect: allow | ask | deny }`, and the last match wins. Session rules come after the agent's, so they win.
- A `deny` on resource `*` removes the tool: we checked that `edit` off hides both edit and write.
- `reply: reject` without a message stops the whole execution (`interrupted`, reason `shutdown`). With a message, the tool fails with that text and the model carries on. So the harness always sends one.
- `policies` with `tool.use` hard-deny a tool for every agent, including subagents. Subagents use their own agent's rules, not the session's, so the harness turns them off.
- Denying `execute` (Code Mode) lists MCP tools directly, but also 45 desktop `browser_*` tools, so `browser` and `opencode_*` are denied too.

**Usage** (source `packages/core/src/session/usage.ts`). `tokens.input` leaves out cache reads, and `output` leaves out reasoning. `cost` is what the endpoint reports, or the catalog price. A custom model without a price costs 0, so only the time budget applies to it.

**Failures.** An unreachable model is retried about ten times over 80 seconds, then `session.execution.failed` with `provider.transport`. Stop kills a running command (`shell.exited`, status `killed`) and ends with `interrupted`, reason `user`.

## ACP

ACP v1 is JSON-RPC 2.0, one message per line, over the agent's stdin and stdout ([spec](https://agentclientprotocol.com/protocol/v1/overview); schema tag `schema-v1.34.1`; TypeScript SDK `@agentclientprotocol/sdk` 2.9.1). The harness implements the client side itself, in about 200 lines (`src/acp/connection.ts`). It uses:
- `initialize` (`protocolVersion: 1`, no client file system or terminals: agents use their own in the sandbox);
- `authenticate`;
- `session/new` (`cwd`, MCP servers as `{ type: "http", name, url, headers: [{ name, value }] }`);
- `session/set_config_option` (model and mode);
- `session/prompt` and `session/cancel`;
- `session/request_permission`;
- `session/update`.

There is an official [registry](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json) of 46 agents with launch commands, which the agent configs follow.

**Text and steps.**

| ACP | Run event |
|---|---|
| `agent_message_chunk` (text) | `message.delta`, with a blank line when `messageId` changes |
| `tool_call`, `tool_call_update` | `step.started` once its input is known. The title comes from `name`, `kind` and `rawInput` |
| `tool_call_update` with `status: completed` or `failed` | `step.finished` |
| `usage_update` (`cost: { amount, currency: "USD" }`) | usage and the budget check |
| `PromptResponse.usage` (unstable; OpenCode and Claude Code send it) | tokens |

Tool kinds `think` and `switch_mode`, and Claude Code's `ToolSearch`, are not shown as steps. Tool names differ by agent: OpenCode sends `shell` and `otterflo_read_file`, Claude Code `Bash` and `mcp__otterflo__read_file`. `src/acp/tools.ts` reads all of these.

**Approvals.** `session/request_permission` offers options of kind `allow_once`, `allow_always`, `reject_once` and `reject_always`.

| Otterflo | ACP answer |
|---|---|
| Rule Allowed | `allow_once`, with no card |
| Rule Off | `reject_once`, with no card |
| Rule Ask: Allow once | `allow_once` |
| Rule Ask: Always allow | `allow_once`, and the harness answers later asks for that tool itself. Not the agent's `allow_always`: Grok and Kiro save that for the whole project |
| Rule Ask: Deny, with or without a message | `reject_once`. ACP has no field for the reason, so the harness sends it as the next prompt. OpenCode ends its turn on a reject (`stopReason: canceled`), and the next prompt carries on |
| Stop | `session/cancel`. Pending requests are answered `cancelled`, as ACP requires, and the agent returns `cancelled` |

**Per agent, as run in the sandbox.**
- **OpenCode** (`opencode acp`): `mcpCapabilities.http`; config options `model` (`provider/model`), `effort` and `mode` (`build`, `plan`). Rules go in its config file, as with the HTTP API.
- **Claude Code** (`claude-agent-acp`): needs no `authenticate` when `ANTHROPIC_API_KEY` is set. Its modes are `default` ("Manual"), `acceptEdits`, `plan`, `auto` and `bypassPermissions`, and it starts in **`auto`**, where Claude decides for itself, so the harness sets `default`. The model option lists aliases (`opus`, `sonnet`), so the exact model goes in `ANTHROPIC_MODEL`.
  - Rules go in `/etc/claude-code/managed-settings.json`, which outranks a workspace's `.claude/settings.json` ([docs](https://code.claude.com/docs/en/managed-settings)). They set `permissions.allow`, `ask` and `deny`, plus `allowManagedPermissionRulesOnly`, `allowManagedHooksOnly`, and `disableBypassPermissionsMode` and `disableAutoMode` set to `"disable"`. Claude Code checks deny, then ask, then allow ([docs](https://code.claude.com/docs/en/permissions)), so each tool goes in exactly one list.
  - MCP tools sit behind `ToolSearch` until the model loads them.
- **Codex** (`codex-acp`): needs `authenticate` with `api-key` (`CODEX_API_KEY`) before `session/new`, which otherwise fails with `-32000`. Its modes are `read-only` (asks before edits and network access), `workspace-write`, `agent` (the default, an AI review) and `agent-full-access`. The harness uses `read-only` unless shell, edit and web fetch are all Allowed. Codex never asks before a command that only reads, so Ask on `shell` is coarse there.

## Agents

| Agent | ACP | API key | Subscription login | Models | In this package |
|---|---|---|---|---|---|
| OpenCode | native `opencode acp` | provider keys in config | `opencode auth login` | any provider | HTTP harness (default), ACP |
| Claude Code | adapter `@agentclientprotocol/claude-agent-acp` | `ANTHROPIC_API_KEY`, Bedrock, Vertex, a gateway | `claude auth login` | Claude only | ACP |
| Codex | adapter `@agentclientprotocol/codex-acp` | `CODEX_API_KEY`, `OPENAI_API_KEY` | `codex login` (ChatGPT) | OpenAI, Responses-API providers | ACP |
| Gemini CLI | native `gemini --acp` | `GEMINI_API_KEY`, Vertex | Google, for Gemini Code Assist Standard and Enterprise only: "Login with Google" ended for consumer plans (Code Assist for individuals, Google AI Pro and Ultra) on June 18, 2026, and Google points them to Antigravity | Gemini | later |
| Cursor | native `cursor-agent acp` | `CURSOR_API_KEY` | Cursor account | Cursor's catalog | later |
| Grok Build | native `grok agent stdio`, with xAI extensions | `XAI_API_KEY` | `grok login` | xAI, own endpoints | later |
| Kiro | native `kiro-cli acp --agent-engine=v3` | `KIRO_API_KEY` (paid tiers) | `kiro-cli login` | Kiro's catalog | later |
| Antigravity | native `agy acp` | `gemini-api-key` (`GEMINI_API_KEY`), `agent-platform` (Google Cloud credentials: ADC with `GOOGLE_CLOUD_PROJECT` and `GOOGLE_CLOUD_LOCATION`) | Google: `oauth-personal` (Google's FAQ: wrapping `agy` in third-party apps isn't supported on consumer plans), `oauth-business` (Gemini Enterprise), `terminal-login` | Every model on the person's plan to every ACP client, from `agy` 1.5.1 (the registry's separate `antigravity-acp` binary offers Gemini only to clients Google hasn't allowlisted) | ACP on a person's Mac, chats only, signed in with `oauth-personal` in a profile of the app's own (built 2026-11-28, `contracts/desktop.md`, "Antigravity"); in the cloud, later |
| Muse Code | native `muse acp`, experimental | `META_API_KEY` | `muse login` | Muse | later |
| fx | native `fx acp` (not in the registry) | AI Gateway or provider keys | `fx login` | many providers | later |
| Pi | adapter `pi-acp` | provider keys | `/login` in pi | many providers | needs its own adapter |
| GitHub Copilot CLI | native `copilot --acp` | not checked | GitHub account | Copilot's catalog | later |

Agent details come from the registry and each agent's docs (sources below). We only ran OpenCode, Claude Code and Codex.

**Agents that need their own adapter, and why.**
- **OpenCode:** we keep the HTTP adapter as the default. It takes a reason with each denial, reports exit codes and cost per step, and leaves a server in the sandbox that a restarted worker could reconnect to. ACP stays as a fallback.
- **Pi:** it never asks before a tool runs, and `pi-acp` only forwards extension dialogs, so Ask rules can't hold over ACP. It needs an adapter that hooks its tool calls (T3 Code injects a pi extension).
- **Codex, later:** ACP works, but its approvals are coarse. The `codex app-server` asks per command and per file change, which is why T3 Code drives it directly.
- **Claude Code, maybe later:** ACP works end to end. The Agent SDK directly would add deny messages and session-wide allows (`canUseTool`), which ACP can't carry.
- **Cursor and Muse Code:** re-test before building. Cursor's forum reported MCP servers sent in `session/new` being ignored (March 2026, said to be fixed by June) and unreliable model switching. Muse Code's ACP is experimental. T3 Code uses their SDKs.
- **The rest** (Gemini CLI, Grok, Kiro, Antigravity, fx, Copilot) need only a small config each: launch command, auth method, mode ids.

## How T3 Code does it

Read from [github.com/pingdotgg/t3code](https://github.com/pingdotgg/t3code) at `c1fbdf6` (MIT): `docs/user/providers-acp.md`, `docs/user/permission-modes.md` and `docs/internals/adding-a-provider.md`.

| Provider | T3 Code drives it with |
|---|---|
| Codex | `codex app-server`, JSON-RPC over stdio. Approvals per command, file change and permission |
| Claude | The Claude Agent SDK (`query()` with `canUseTool`) |
| Cursor | `@cursor/sdk` in a worker process. No approvals: the SDK's sandbox and Cursor's own review |
| OpenCode | `opencode serve`, HTTP and SSE through `@opencode/client` |
| Pi | `pi --mode rpc`, plus an injected extension that asks before tool calls |
| Muse Code | `@muse-code/sdk` (`muse serve`) |
| Grok, Antigravity, Kiro, fx | One shared ACP adapter, with a small "flavor" per agent: launch flags, auth method, modes, which approval buttons to show |
| Any registry agent | The same shared ACP adapter |

Sign-in is each agent's own CLI login on the machine that runs it. T3 Code never resells tokens. A typed reply declines a pending ask and redirects the agent; for ACP agents, Otterflo does the same with the next prompt.

## Sign-in and where it works

| | Desktop app (the person's Mac) | Runner | Docker (self-host) | Hosted sandbox |
|---|---|---|---|---|
| Workspace API key | Yes | Yes | Yes | Yes |
| The person's own subscription login | Yes | Only a runner one person owns | No | No |

A subscription login is a long-lived token for one person. Inside a shared install or a hosted sandbox, it would act as that person for every call, from a machine that runs agents for others. Anthropic's Agent SDK terms also don't let third-party products offer claude.ai login unless Anthropic approves it. Sandboxes here are fresh for every run, so they only use API keys. Using a login on the desktop or a runner means mounting the agent's own credential folder (`~/.claude`, `~/.codex`); that is not built.

## Run modes

T3 Code's four permission modes, as rules (`src/presets.ts`). `docs/architecture.md` names three run modes. The workspace's Off always wins (`rulesForPreset`).

| T3 Code | Otterflo mode | Rules |
|---|---|---|
| Supervised | Ask before changes (default) | `*`: ask. `read`, and with it `glob`, `grep` and `skill`: allowed. The Otterflo MCP tools that only read: allowed |
| Auto-accept edits | Accept edits | The same, plus `edit`: allowed |
| Auto | none | It leans on each vendor's AI reviewer (Codex auto review, Claude `auto`). Otterflo has no reviewer of its own, so the harness turns those modes off |
| Full access | Full access | `*`: allowed |

## Risks

1. **Secrets in the sandbox.**
   - The model key sits in the agent's config or environment, and the MCP token in its config.
   - OpenCode's password still shows in `/proc/<pid>/environ`, which the same user can read.
   - An agent with an allowed shell can therefore read all three, call the MCP server directly past its Ask rules, and answer its own approval requests.
   - Fixes: keep `shell` on Ask by default, enforce the run's rules in the MCP server for the run's token, and add a model proxy in the worker so real keys never enter a sandbox.
2. **The Docker socket is root on the host.** The worker needs it in development and self-host. Put a socket proxy in front that allows only containers, exec, archive, networks and images.
3. **Egress is the open internet.** Sandboxes can't reach each other (the bridge network has inter-container traffic off), but they can reach the host, the local network and cloud metadata. Blocking those needs `DOCKER-USER` firewall rules.
4. **OpenCode 2 moves fast.** 2.0.0 shipped in September 2026 and 2.3.2 in November, and its HTTP API is marked experimental. The version is pinned; bump it with the end-to-end test.
5. **Agents differ.** Tool names, input shapes, what asks and what a reject does all vary by agent. Codex can't ask before read-only commands, and Pi asks nothing.
6. **Cost.** A model without a price in the agent's catalog reports 0, so only the time budget applies.
7. **No reattach yet.** A worker restart ends a harness run, even one waiting for an approval. `removeStale` cleans up its sandbox. OpenCode's HTTP server could support reattach; ACP over stdio can't, because its process ends with the connection.
8. **Instructions in workspace files.** `AGENTS.md` and `CLAUDE.md` from a shared folder reach the agent as instructions. Project config is off for OpenCode, and Claude Code's managed settings outrank project settings, but the instructions still apply.

## Open questions

1. **How do sandboxes reach the API's MCP server in development?** `api.otterflo.localhost` resolves to the sandbox itself, and nginx routes by host name. One way: an extra host entry pointing at the Docker host.
2. Which rule keys will the API's tool rules use for sandbox tools? This package reads `shell`, `edit`, `read`, `glob`, `grep`, `skill` and `webfetch`.
3. Should the worker send rules with defaults filled in, from MCP `readOnlyHint`? Until it does, the harness treats the four Otterflo read tools as read-only.
4. For harness runs, should the worker recount cost from tokens with its own price table? `inputTokens` here includes cache reads.
5. Who builds and publishes the sandbox images? The Claude Code image installs a proprietary CLI at build time.

## Since the spike

Coding agents now run tasks through the runner (`apps/runner`), which took over from the TypeScript worker on 2026-11-23. What became of the risks and questions above:

- **Risk 1, secrets.** The model key no longer enters a sandbox: the runner's model proxy holds it, and the agent gets a token for the run (`contracts/agent-runs.md`, "Model proxy"). The MCP server enforces the run's rules for the run's token, so a call from the agent's shell meets the same Off and Ask as the agent's own (`contracts/agent-runs.md`, "Rules on the MCP server"). The MCP token and OpenCode's password are still readable in the sandbox; the token works only for that run's rules, until the run ends.
- **Risk 2, the Docker socket.** In development, only the runner's own container (`runner`) has the socket. Self-hosting gives the runner a machine of its own (`docs/development.md`, "The Docker socket"). A filtering socket proxy is future work; it would narrow the API but still let the runner start any container.
- **Risk 3, egress.** Each sandbox now has an internal network of its own, with no route out, where it reaches only the MCP gateway and the model proxy, so sandboxes can't reach each other. A run gets the internet only when its `webfetch` rule is Allowed and the server allows egress (`SANDBOX_EGRESS`). Egress still reaches the host, the local network and cloud metadata.
- **Risk 6, cost.** The runner counts every call's tokens at the proxy and prices them with its own table; what the agent reports is not added.
- **Codex.** Still not run on a task end to end: the registry keeps it unverified, so the API never starts it, even with its image.
- **Risk 7, reattach.** Still not built. `contracts/agent-runs.md`, "Agent kinds", says exactly what happens to a run whose runner stops.
- **Question 1.** Through an MCP gateway on the internal network: `mcp.otterflo.internal`, which forwards only `/mcp` with a run token.
- **Question 2.** The same keys, in the same rules: `contracts/agent-runs.md`, "Rule keys".
- **Question 3.** The MCP server applies the defaults from `readOnlyHint` itself, and the harness leaves the Otterflo tools to it (`otterflo:*` Allowed, Off tools Off), so there is one card per call.
- **Question 4.** Yes: the proxy's counts and the runner's price table.
- **Question 5.** Each person builds them on their own machine (`make sandbox-image`). The OpenCode image may be published; the Claude Code and Codex images never are.

## Sources

- OpenCode: [repo at v2.3.2](https://github.com/anomalyco/opencode/tree/v2.3.2) (`packages/protocol/openapi.json`, `packages/cli/src/server-process.ts`, `packages/core/src/permission.ts`, `packages/core/src/session/usage.ts`), docs on [the server](https://opencode.ai/docs/cli/web), [permissions](https://opencode.ai/docs/permissions), [policies](https://opencode.ai/docs/policies), [MCP servers](https://opencode.ai/docs/mcp-servers), [config](https://opencode.ai/docs/config), [providers](https://opencode.ai/docs/providers) and [migrating from v1](https://opencode.ai/docs/migrate-v1), and [npm](https://www.npmjs.com/package/@opencode/cli).
- ACP: [spec](https://agentclientprotocol.com/protocol/v1/overview), [schema](https://github.com/agentclientprotocol/agent-client-protocol/tree/schema-v1.34.1/schema), [registry](https://github.com/agentclientprotocol/registry).
- Adapters: [claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp), [codex-acp](https://github.com/agentclientprotocol/codex-acp), [pi-acp](https://github.com/svkozak/pi-acp).
- Claude Code: [permissions](https://code.claude.com/docs/en/permissions), [managed settings](https://code.claude.com/docs/en/managed-settings).
- Other agents: [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/v0.70.0/docs/cli/acp-mode.md), [Cursor](https://cursor.com/docs/cli/acp), [Grok Build](https://docs.x.ai/build/cli/headless-scripting.md), [Kiro](https://kiro.dev/docs/cli/acp/), [Antigravity](https://antigravity.google/docs/ide/extensions/acp), [Muse Code](https://dev.meta.ai/docs/muse-code), [fx](https://fx.sh/docs/using-fx/acp).
- T3 Code: [repo](https://github.com/pingdotgg/t3code).
