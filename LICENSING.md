# Licensing

Copyright © 2026 The Otterflo Authors.

| What | License | File |
|---|---|---|
| Everything in this repository, unless a folder has its own license | GNU Affero General Public License v3.0 only (`AGPL-3.0-only`) | [LICENSE](LICENSE) |
| `crates/otterflo-chunk`: chunking and hashing, shared by every client | MIT | [crates/otterflo-chunk/LICENSE](crates/otterflo-chunk/LICENSE) |
| `crates/otterflo-sync`: the sync engine, used by the desktop app and the CLI | MIT | [crates/otterflo-sync/LICENSE](crates/otterflo-sync/LICENSE) |
| `crates/otterflo-fuse`: the lazy workspace view, mounted in agents' sandboxes (Linux FUSE) | MIT | [crates/otterflo-fuse/LICENSE](crates/otterflo-fuse/LICENSE) |
| `crates/otterflo-model-proxy`: the model proxy's rules (routes, request checks, headers, usage reading, pricing), shared by the runner and Otterflo Cloud's model gateway | MIT | [crates/otterflo-model-proxy/LICENSE](crates/otterflo-model-proxy/LICENSE) |
| `crates/otterflo-names`: how file and folder names compare (the name key), shared by the storage service and the runner | MIT | [crates/otterflo-names/LICENSE](crates/otterflo-names/LICENSE) |
| `packages/net-policy`: the addresses and host names off the public internet that servers refuse, shared by the API, the web app and the runner | MIT | [packages/net-policy/LICENSE](packages/net-policy/LICENSE) |
| `crates/otterflo-policy` and `packages/policy`: what Otterflo keeps out of what agents send (secrets in tool inputs, text shaped like an Anthropic credential), in Rust and in TypeScript | MIT | [crates/otterflo-policy/LICENSE](crates/otterflo-policy/LICENSE), [packages/policy/LICENSE](packages/policy/LICENSE) |
| `crates/otterflo-save-rules`: what an agent's run may save into a workspace, shared by the runner, the workspace view and the desktop app | MIT | [crates/otterflo-save-rules/LICENSE](crates/otterflo-save-rules/LICENSE) |
| `packages/cad`: CAD models in Design (the modeling API, the runtime and checks, STL, 3MF and GLB exports, and the `otterflo-cad` CLI with its renderer) | MIT | [packages/cad/LICENSE](packages/cad/LICENSE) |
| `packages/lookups`: the built-in lookups' catalog (tool names, input schemas, answer shapes, list prices), read by the product API and the lookup service | MIT | [packages/lookups/LICENSE](packages/lookups/LICENSE) |
| `packages/model-prices`: every model price Otterflo counts with, read by the model proxy crate, the runner and the product API, and the cases that pin their arithmetic | MIT | [packages/model-prices/LICENSE](packages/model-prices/LICENSE) |
| `packages/pcb`: circuit boards in Design (the circuit API, footprints, checks, the autorouter, fab files and the `otterflo-pcb` CLI) | MIT | [packages/pcb/LICENSE](packages/pcb/LICENSE) |
| `ee/`: enterprise features, once there are any | Source-available under a commercial license; production use needs a subscription | `ee/LICENSE`, added with the first feature |

Code that runs on people's machines and is meant to be embedded in other software will be MIT-licensed: the sync engine, the client core, the CLI and the SDKs. Each of those folders gets its own LICENSE file when its code is added.

## What the AGPL means here

- You can use, change and self-host Otterflo.
- If you run a modified version of the server or the web app for other people over a network, you must offer those people the source code of your version.

## Software Otterflo installs

Otterflo never bundles or redistributes third-party coding agents. Where it needs one, it installs it on the machine that runs it, from npm, pinned by Otterflo's own lockfiles (`sandbox/claude-code/` and `sandbox/codex/`: names, versions, npm URLs and integrity hashes, no package's bytes), or, for Antigravity, from Google's own storage, pinned by its version and hashes. Those packages keep their own licenses:

| What | License | Where Otterflo installs it |
|---|---|---|
| `@agentclientprotocol/claude-agent-acp`, Claude Code's ACP adapter | Apache-2.0 (Copyright 2025 Zed Industries, Inc. and contributors) | On a person's Mac when they press Install in the desktop app (`contracts/desktop.md`, "Installing the adapter"), and in each E2B sandbox that runs Claude Code (`contracts/agent-runs.md`, "Claude Code at sandbox start") |
| `@anthropic-ai/claude-agent-sdk`, the Claude Agent SDK, which the adapter needs | Anthropic's: "© Anthropic PBC. All rights reserved. Use is subject to the Legal Agreements" (code.claude.com/docs/en/legal-and-compliance), under Anthropic's Commercial Terms of Service | With the adapter. On a Mac without its native Claude Code binary (`--omit=optional`) |
| Claude Code | Anthropic's, as above | Never on a person's Mac: the desktop app runs the person's own, unmodified `claude`. In E2B sandboxes, the SDK's native binary for the sandbox's platform; in the Docker images you build on your own machine, which are never published (`sandbox/README.md`) |
| `@agentclientprotocol/codex-acp`, Codex's ACP adapter, with its dependencies (MIT, ISC and BSD-3-Clause) | Apache-2.0 (the Agent Client Protocol project) | On a person's Mac when they press Install in the desktop app (`contracts/desktop.md`, "Installing the adapter") |
| `@openai/codex`'s launcher script, which the adapter depends on | Apache-2.0 (OpenAI) | With the adapter, without its platform packages (`--omit=optional`): it never runs |
| Codex | Apache-2.0 (OpenAI) | Never on a person's Mac: the desktop app runs the person's own, unmodified `codex` (`CODEX_PATH`). In the Docker image you build on your own machine (`make sandbox-image-codex`), never published |
| Antigravity CLI (`agy`), Google's | Proprietary (Google's Antigravity terms, antigravity.google/terms) | On a person's Mac when they turn Antigravity on and press Install in the desktop app: Google's own archive from Google's storage, pinned by version and hash (`apps/desktop/src-tauri/src/antigravity/pin.json`; no byte of it in Otterflo), unmodified, into the app's folder (`contracts/desktop.md`, "Antigravity") |

## Trademarks

The licenses cover the code, not the Otterflo name or logo. See [TRADEMARK.md](TRADEMARK.md).

## Contributing

Outside contributions need the [Contributor License Agreement](CLA.md), agreed to in the pull request ([CONTRIBUTING.md](CONTRIBUTING.md)). It grants a license to the contribution; contributors keep their copyright.
