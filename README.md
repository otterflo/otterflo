<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/readme-banner-dark.png">
    <img alt="Otterflo. Six otters float side by side and hold on to each other." src="docs/brand/readme-banner-light.png" width="100%">
  </picture>
</p>

# Otterflo

One shared workspace for a team and its AI agents. Team folders, synced tools and chats live in one file tree. Any agent (Claude Code, Codex, OpenCode, Cursor, Gemini CLI or your own) works in it with the access of the person who asked. Every change is in History, and can be undone there.

**Status:** pre-alpha. Expect breaking changes.

## Using it

Otterflo runs at https://app.otterflo.com. The [guide](docs/guide/README.md) covers the first steps for people who use it:

- [Getting started](docs/guide/getting-started.md): an account, your first workspace and your first day.
- [Connect Claude Code](docs/guide/connect-claude-code.md) and other agents to your workspace.
- [The desktop app](docs/guide/desktop-app.md): every workspace on your computer, as a drive in Finder or a workspace folder. For Macs with Apple silicon on macOS 13 or later ([DMG](https://releases.otterflo.com/desktop/Otterflo.dmg)), Windows 11 on x64 and Arm ([x64](https://releases.otterflo.com/desktop/Otterflo_x64-setup.exe), [Arm](https://releases.otterflo.com/desktop/Otterflo_arm64-setup.exe); unsigned for now), and Linux on x64 and Arm (.deb, .rpm and AppImage); every file is also on each [GitHub release](https://github.com/otterflo/otterflo/releases/latest).
- [The runner](docs/guide/runner.md): a database on your own network, read through a runner next to it.

## Repository layout

Things you run or ship live in `apps/`. Shared libraries live in `crates/` (Rust) and `packages/` (TypeScript). The sandbox images agents run in live in `sandbox/`.

| Path | What it is | Stack | Status |
|---|---|---|---|
| `apps/web` | The workbench: file tree, chat and previews. The same bundle runs inside the desktop app | React, Vite, shadcn/ui | In progress |
| `apps/api` | Product API: accounts, workspaces, teams, chats, plugins (app accounts through Otterflo Cloud's connect service or on the server, GitHub, databases), the Otterflo Cloud link, access tokens and the MCP server | NestJS | In progress |
| `apps/storage` | Storage service: file tree, uploads, versions, undo and the live change feed, on a local folder, S3, R2 or B2 | Rust, axum | In progress |
| `apps/agent` | The built-in agent as its own sandbox image, speaking ACP to the runner | TypeScript, Pi SDK | In progress |
| `apps/runner` | Carries out every agent run: a sandbox per conversation (a chat or a task, plus its person), paused between runs, the model, git, storage and package registry proxies, events and approvals. Later it also runs inside a company's own network, next to its database and tools, and gives agents read-only, masked access | Rust | In progress |
| `apps/desktop` | Desktop app for macOS, Windows and Linux: the workbench, with the workspace mounted as a folder | Tauri, Rust | In progress: macOS (Apple silicon) ships with each release |
| `apps/ios` | iPhone and iPad app | SwiftUI | Planned |
| `apps/android` | Android app | Kotlin, Jetpack Compose | Planned |
| `apps/cli` | Command line: sign in, mount, sync and run agents | Rust | Planned |
| `sandbox` | The sandbox images agents run in, their versions, and the scripted models the smoke test uses | Docker | In progress |
| `crates/otterflo-chunk` | Chunking, hashing and the version format, shared by every client and the server | Rust | In progress |
| `crates/otterflo-sync` | Sync engine shared by the desktop app and the CLI | Rust | Planned |
| `crates/otterflo-fuse` | The lazy, per-person workspace view for agents' sandboxes: listed on demand, read by chunk, saved back from a draft | Rust, FUSE (Linux) | In progress: E2B runs mount it by default |
| `crates/otterflo-policy` | What Otterflo keeps out of what agents send: secrets in tool inputs on cards and steps, text shaped like an Anthropic credential. The same rules as `packages/policy` | Rust | In progress: the runner and the Mac app use it |
| `crates/otterflo-save-rules` | What an agent's run may save into a workspace, for the runner, the workspace view and the desktop app | Rust | In progress |
| `crates/otterflo-core` | Client core for the desktop and mobile apps, with Swift and Kotlin bindings | Rust, UniFFI | Planned |
| `packages/lookups` | The built-in lookups' catalog: categories, tools, input schemas and list prices, read by the API and the lookup service | JSON | In progress |
| `packages/model-prices` | Every model price Otterflo counts with, in one file the runner and the API both read | JSON | In progress |
| `packages/ui` | shadcn/ui components with the Otterflo theme | React, Tailwind | In progress |
| `packages/policy` | The same rules as `crates/otterflo-policy`, written down in its README and pinned by cases both read | TypeScript | In progress: the API and the built-in agent use it |
| `packages/typescript-config` | Shared TypeScript settings | | |
| `ee/` | Enterprise features under a commercial license | | Planned |
| `docs/` | The user guide (`docs/guide`), and architecture, design and development notes | | |

## Running it locally

Everything runs in Docker. You need Docker (Docker Desktop or OrbStack) and `make`.

| Command | What it does |
|---|---|
| `make up` | Builds and starts the whole stack |
| `make logs` | Follows the logs |
| `make down` | Stops the stack |

Then open http://app.otterflo.localhost:4300. [docs/development.md](docs/development.md) lists the ports, hostnames and environment variables.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers pull requests and the [contributor agreement](CLA.md). Report security problems privately: [SECURITY.md](SECURITY.md).

## License

Otterflo is licensed under the [GNU Affero General Public License v3.0](LICENSE). Libraries meant to be embedded in other software, such as `crates/otterflo-chunk`, are MIT-licensed. [LICENSING.md](LICENSING.md) lists what is under which license, and [TRADEMARK.md](TRADEMARK.md) covers the name and logo.
