# Sandbox images

What the runner (`apps/runner`) starts agents in. One container per run, on a network of its own (`docs/development.md`, "Sandboxes").

| File | What it is |
|---|---|
| `versions.ts` | The agents' versions, each set here and nowhere else. The Makefile, `apps/runner/build.rs` and `scripts/smoke.sh` read its `export const NAME = '…';` lines as text; nothing imports it |
| `Dockerfile` | The coding agents' images, one target each: `opencode`, `claude-code`, `codex` |
| `otterflo-agent.Dockerfile` | The built-in agent's image (`apps/otterflo-agent`, `contracts/builtin-agent.md`). It builds our own code, so its context is the repository root; `otterflo-agent.Dockerfile.dockerignore` keeps that small |
| `fixtures/scripted-model.mjs`, `fixtures/scripted-anthropic.mjs` | Scripted models (OpenAI-style Chat Completions and Anthropic Messages) for the smoke test, so no real model is called |

Build the images from the repository root:

| Image | Command | Publish |
|---|---|---|
| `otterflo-sandbox:opencode-<OPENCODE_VERSION>` | `make sandbox-image` | OpenCode is MIT: the image may be published |
| `otterflo-sandbox:claude-code-<CLAUDE_CODE_VERSION>` | `make sandbox-image-claude-code` | Never. It installs Claude Code, under its own license |
| `otterflo-sandbox:codex-<CODEX_VERSION>` | `make sandbox-image-codex` | Never. It installs the Codex CLI, under its own license |
| `otterflo-sandbox:otterflo-agent-<OTTERFLO_AGENT_VERSION>` | `make sandbox-image-otterflo-agent` | Ours (AGPL-3.0-only): it may be published |

The runner offers an agent only while its image is on the machine, and never pulls one.
