# Sandbox images

What the runner (`apps/runner`) starts agents in. One container per run, on a network of its own (`docs/development.md`, "Sandboxes").

| File | What it is |
|---|---|
| `versions.ts` | The agents' versions, each set here and nowhere else. The Makefile, `apps/runner/build.rs` and `scripts/smoke.sh` read its `export const NAME = '…';` lines as text; nothing imports it |
| `Dockerfile` | The coding agents' images, one target each: `opencode`, `claude-code`, `codex` |
| `python-requirements.txt` | The Python document and data libraries in the sandbox images (`python-docx`, `openpyxl`, `python-pptx`, `pypdf`, `pandas`, `numpy`, `matplotlib` and their dependencies), pinned with their hashes, each at least 7 days old (`contracts/documents.md`, "Sandbox images") |
| `python-tools.txt` | uv, beside pip in the same environment, pinned with its hashes ("Package managers", below) |
| `claude-code/package.json`, `claude-code/package-lock.json` | Claude Code as E2B sandboxes install it at start, pinned: Otterflo's own lockfile, names, URLs and hashes only ("Claude Code on E2B", below) |
| `codex/package.json`, `codex/package-lock.json` | Codex's ACP adapter as the desktop app installs it on a person's Mac, pinned the same way, without Codex itself ("Codex's adapter on a Mac", below) |
| `agent.Dockerfile` | The built-in agent's image (`apps/agent`, `contracts/builtin-agent.md`), on `Dockerfile`'s base stage, plus `fd-find` for its find tool. It builds our own code, so its context is the repository root; `agent.Dockerfile.dockerignore` keeps that small |
| `fixtures/scripted-model.mjs`, `fixtures/scripted-anthropic.mjs` | Scripted models (OpenAI-style Chat Completions and Anthropic Messages) for the smoke test, so no real model is called |

Build the images from the repository root:

| Image | Command | Publish |
|---|---|---|
| `otterflo-sandbox:opencode-<OPENCODE_VERSION>` | `make sandbox-image` | OpenCode is MIT: the image may be published |
| `otterflo-sandbox:claude-code-<CLAUDE_CODE_VERSION>` | `make sandbox-image-claude-code` | Never. It installs Claude Code, under its own license |
| `otterflo-sandbox:codex-<CODEX_VERSION>` | `make sandbox-image-codex` | Never. It installs the Codex CLI, under its own license |
| `otterflo-sandbox:agent-<OTTERFLO_AGENT_VERSION>` | `make sandbox-image-agent` | Ours (AGPL-3.0-only): it may be published |

The runner offers an agent only while its image is on the machine, and never pulls one.

The coding agents' images have Python 3 (Debian's 3.13) in a virtual environment at `/opt/otterflo-python`, first on `PATH`, with the document libraries above, so agents can make and read Office files and PDFs with scripts. It adds about 98 MB to each image (the OpenCode image went from 643 MB to 741 MB). The environment is read-only like the rest of the image: a run with internet access that needs another package installs it with `pip install --target` into its workdir, or makes its own environment with `python3 -m venv --system-site-packages`. To raise a library, take the newest version at least 7 days old and put its wheels' hashes (x86_64 and aarch64 for the ones with native code) in the file.

## Package managers

The coding agents' images (the `base` stage, so OpenCode, Claude Code and Codex alike) carry the package managers repos' installs and agents use (decided 2026-11-28; `contracts/agent-runs.md`, "Templates"). On a sandbox without the internet they reach the public registries through the runner's registry proxy ("Registry proxy" there).

| Addition | What | Adds (arm64 image) |
|---|---|---|
| uv 0.13.9 (2026-11-17) | From `python-tools.txt`, into `/opt/otterflo-python`, beside pip | 33.6 MB |
| Corepack 0.36.0 (2026-08-28) | From npm (Node 26 no longer ships it), with its `pnpm` and `yarn` shims in `/usr/local/bin`. It fetches the version a repo's `packageManager` names, else the one it pins (`COREPACK_DEFAULT_TO_LATEST=0`), from registry.npmjs.org on first use, into the user's home (pnpm 12.22.0: 58 MB) | 2.1 MB |
| `gcc`, `libc6-dev` | A C compiler and linker: Cargo links with it, and crates' build scripts compile C with it | 184 MB |
| Rust 1.100.0 | Debian's `rustup` (its `cargo`, `rustc`, `rustfmt` and clippy proxies in `/usr/bin`) and the toolchain this repository pins, rustup's minimal profile plus `rustfmt` and `clippy` (about 23 MB of it), in `/opt/rustup` (`RUSTUP_HOME`), read-only. Cargo's home stays the user's `~/.cargo`, where its registry cache goes | 559 MB (the toolchain 527 MB: LLVM 157 MB, rustc 105 MB, the standard library 163 MB, the binaries 71 MB) |
| **In all** | | **777 MB** |

| Image | Before | After |
|---|---|---|
| `otterflo-sandbox:opencode-2.3.2` | 741 MB | 1,518 MB |
| `otterflo-sandbox:claude-code-0.109.1` | 917 MB | 1,695 MB |
| `otterflo-sandbox:codex-2.9.0` | 844 MB | 1,720 MB (its own layer also grew 99 MB, from its npm dependencies, which aren't pinned) |

- **Left out**, measured the same way: Go 1.27.4 (the official tarball) would add 239 MB; Ruby (Debian's 3.3, with `ruby-bundler` and `ruby-dev` for native gems) 44 MB. Neither is needed for Otterflo's own repos, which are Rust and TypeScript.
- Yarn and Corepack are pointed at registry.npmjs.org (`YARN_REGISTRY`, `YARN_NPM_REGISTRY_SERVER`, `COREPACK_NPM_REGISTRY`): repo.yarnpkg.com, where Corepack fetches Yarn 2 and later by default, isn't a host the registry proxy reaches. A Yarn 1 `yarn.lock` whose `resolved` URLs name registry.yarnpkg.com (Yarn 1's default) fetches from there, and the registry proxy reaches that host too (decided 2026-11-28), so it installs without the internet.
- A repo whose `rust-toolchain.toml` names this toolchain (with `rustfmt` and `clippy`) needs no download; another toolchain or component makes rustup fetch it from static.rust-lang.org, which the registry proxy doesn't reach.
- The sizes are the arm64 images built on a Mac; the x86_64 images and E2B templates are about the same.

On E2B (`SANDBOX_PROVIDER=e2b`) each image is an E2B template instead, built from the same steps: `apps/runner/src/e2b_templates.rs` mirrors these Dockerfiles, so change both together (`apps/runner/README.md`, "E2B"); its tests check that the base stage's steps match. The coding agents' templates add what the workspace view needs, which the Docker images never get: `fuse3` (a setuid `fusermount3`), `user_allow_other`, the system user `otterflo-view`, and `otterflo-fuse`, built in the template from `crates/otterflo-chunk`, `crates/otterflo-sync` and `crates/otterflo-fuse` (`contracts/workspace-view.md`, "Runs").

## Claude Code on E2B

The `otterflo-claude-code` E2B template holds no Claude Code (decided 2026-11-28: its license doesn't yet clear putting it in a template). Each run's sandbox installs it as it starts, from npm, as root into `/opt/otterflo/claude-code` (`contracts/agent-runs.md`, "Claude Code at sandbox start"; `apps/runner/src/agent_install.rs`), with `npm ci` from the two files in `claude-code/`: the adapter at `CLAUDE_CODE_VERSION`, and every package it pulls in pinned by version and `sha512` integrity, for Linux on x86_64 and arm64. The runner builds them in, and its tests check the adapter's version matches `versions.ts`. The Docker image (`make sandbox-image-claude-code`) still installs it at build time, on your own machine. The desktop app installs the same pin on a person's Mac when they press Install (`contracts/desktop.md`, "Installing the adapter"), from these same two files and without the SDK's native binary (`--omit=optional`): raising the version here raises it there too.

To raise the version, set `CLAUDE_CODE_VERSION`, put the same version in `claude-code/package.json`, and make the lockfile again in a throwaway container, with nothing newer than the version's own release (here 0.109.1, released 2026-11-21T15:37Z), so every package is at least as old as it:

```
cd sandbox/claude-code && rm package-lock.json && docker run --rm -v "$PWD":/w -w /w node:26.13.1-trixie-slim npm install --package-lock-only --ignore-scripts --no-audit --no-fund --no-update-notifier --before=2026-11-21T15:40:00Z
```

The lockfile in the repository was made that way on 2026-11-28 (npm 11.20.0): 116 entries, every one from registry.npmjs.org with its integrity, none with an install script, `@anthropic-ai/claude-agent-sdk` 0.3.330 with its native binaries as optional packages (one per platform; npm installs only the sandbox's). On 2026-12-29 `hono` in it went to 4.13.28, for a security fix; a lockfile made again with a newer adapter brings its own.

## Codex's adapter on a Mac

The desktop app's Install for Codex (`contracts/desktop.md`, "Installing the adapter") runs `npm ci --omit=dev --omit=optional --ignore-scripts` from the two files in `codex/`, built into the app: `@agentclientprotocol/codex-acp` at `CODEX_VERSION`, and every package it pulls in pinned by version and `sha512` integrity. `--omit=optional` leaves out `@openai/codex`'s platform packages, the Codex binaries, so the only Codex on the Mac is the person's own, which the adapter always runs (`CODEX_PATH`). The `codex` image above still installs the adapter globally at build time, without this lockfile.

To raise the version, set `CODEX_VERSION` (at least 7 days old), put the same version in `codex/package.json`, and make the lockfile again in a throwaway container, with nothing newer than the version's own release (here 2.9.0, released 2026-11-21T15:34Z):

```
cd sandbox/codex && rm package-lock.json && docker run --rm -v "$PWD":/w -w /w node:26.13.1-trixie-slim npm install --package-lock-only --ignore-scripts --no-audit --no-fund --no-update-notifier --before=2026-11-21T15:40:00Z
```

The lockfile in the repository was made that way on 2026-11-28: 30 entries, every one from registry.npmjs.org with its integrity, none with an install script, `@openai/codex` 0.171.0 with its six platform packages as optional ones. Installed without them it is 24 packages, 17 MB.
