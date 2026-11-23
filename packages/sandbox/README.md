# @otterflo/sandbox

Sandboxes for agent runs, and the coding harnesses that run in them: OpenCode (over its HTTP API, or ACP), Claude Code and Codex (over the Agent Client Protocol). The agent worker (`apps/agents`) uses it to run coding agents on tasks. The interfaces are in `contracts/agent-runs.md`, under "Agent kinds"; how we chose them is in `docs/specs/coding-harness-spike.md`.

## What a run gets

A harness makes one sandbox per run, copies the run's workspace folder in, runs the agent, saves the files it changed back as versions (a file someone else saved meanwhile comes back in `conflicts`), and removes the sandbox. The worker gives each run:

- its model through the worker's model proxy: a per-run token and base URL, and the fast model for the agent's small, quick calls (`model.fastId`; Claude Code's small fast model). No real model key enters a sandbox.
- the Otterflo MCP server, with the run's token. The MCP server enforces the run's rules for its tools.
- the rules for the sandbox's own tools (`shell`, `edit`, `read`, `glob`, `grep`, `skill`, `webfetch`), which the harness applies through the agent's own permissions and the run's approvals. An approval nobody answers in time comes back with `expired`: the agent hears that nobody answered and carries on.
- its network (`network`): the internet only when the run's `webfetch` rule allows it.

## Networks

`DockerSandboxProvider` puts a sandbox on one of three networks:

| `network` | What the sandbox reaches |
|---|---|
| `none` | Nothing |
| `internal` | Only its own network (`runNetworks`), with no route out, made with the sandbox and removed with it. The containers in `runNetworks.attach` join it under their alias: the MCP gateway and the worker's model proxy |
| `egress` | Its own network, when there are `runNetworks`, plus `egressNetwork`: the internet, with traffic between sandboxes off |

Sandboxes never share a network, so they can't reach each other. Each network is a /28 from `runNetworks.subnets` (default `10.213.0.0/16`). With `runNetworks.worker`, the worker's own container is one of those attached, and it reaches ports in a sandbox at its address there; otherwise ports are published on `127.0.0.1`. `removeWhere` and `removeStale` remove the networks with their sandboxes, except a sandbox kept with `keep(until)` (renamed `<name>-kept-<until>`), which stays until then; `removeExpiredKept` removes kept sandboxes whose time is up. `docs/development.md`, "Sandboxes", has the development setup.

## Images

`docker/Dockerfile` has one target per agent. Build them from the repository root. Each version is set in one place, `src/opencode/version.ts` or `src/agents/acp-agents.ts`, and the Makefile reads it from there:

| Image | Command | Publish |
|---|---|---|
| `otterflo-sandbox:opencode-<OPENCODE_VERSION>` | `make sandbox-image` | OpenCode is MIT: the image may be published |
| `otterflo-sandbox:claude-code-<CLAUDE_CODE_VERSION>` | `make sandbox-image-claude-code` | Never. It installs Claude Code, under its own license |
| `otterflo-sandbox:codex-<CODEX_VERSION>` | `make sandbox-image-codex` | Never. It installs the Codex CLI, under its own license |

Build the Claude Code and Codex images on your own machine only. The provider never pulls these images: the agent worker turns an agent on only while its image is on the machine.

## Tests

- `pnpm --filter @otterflo/sandbox test`: unit tests with fakes for Docker, OpenCode, ACP agents and storage, plus `test/docker.integration.test.ts` when Docker is there.
- `OTTERFLO_SANDBOX_E2E=1 pnpm --filter @otterflo/sandbox test`: OpenCode and Claude Code for real in their images, against the scripted model in `test/fixtures`. No model provider is called.

The worker loads this package from its source in development (the `@otterflo/source` export condition). Type checks and tests elsewhere use the build: `pnpm --filter @otterflo/sandbox build`.
