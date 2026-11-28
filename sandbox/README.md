# Sandbox images

What the runner (`apps/runner`) starts agents in. One container per run, on a network of its own (`docs/development.md`, "Sandboxes").

| File | What it is |
|---|---|
| `versions.ts` | The agents' versions, each set here and nowhere else. The Makefile, `apps/runner/build.rs` and `scripts/smoke.sh` read its `export const NAME = '…';` lines as text; nothing imports it |
| `Dockerfile` | The coding agents' images, one target each: `opencode`, `claude-code`, `codex` |
| `python-requirements.txt` | The Python document libraries in the coding agents' images (`python-docx`, `openpyxl`, `python-pptx`, `pypdf` and their dependencies), pinned with their hashes, each at least 7 days old (`contracts/documents.md`, "Sandbox images") |
| `python-tools.txt` | uv, beside pip in the same environment, pinned with its hashes ("Package managers", below) |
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
- Yarn and Corepack are pointed at registry.npmjs.org (`YARN_REGISTRY`, `YARN_NPM_REGISTRY_SERVER`, `COREPACK_NPM_REGISTRY`): Yarn's default, registry.yarnpkg.com, and repo.yarnpkg.com, where Corepack fetches Yarn 2 and later by default, aren't hosts the registry proxy reaches. A Yarn 1 `yarn.lock` whose `resolved` URLs name registry.yarnpkg.com still fetches from there, so its install needs the internet.
- A repo whose `rust-toolchain.toml` names this toolchain (with `rustfmt` and `clippy`) needs no download; another toolchain or component makes rustup fetch it from static.rust-lang.org, which the registry proxy doesn't reach.
- The sizes are the arm64 images built on a Mac; the x86_64 images and E2B templates are about the same.

On E2B (`SANDBOX_PROVIDER=e2b`) each image is an E2B template instead, built from the same steps: `apps/runner/src/e2b_templates.rs` mirrors these Dockerfiles, so change both together (`apps/runner/README.md`, "E2B"); its tests check that the base stage's steps match. The coding agents' templates add what the workspace view needs, which the Docker images never get: `fuse3` (a setuid `fusermount3`), `user_allow_other`, the system user `otterflo-view`, and `otterflo-fuse`, built in the template from `crates/otterflo-chunk`, `crates/otterflo-sync` and `crates/otterflo-fuse` (`contracts/workspace-view.md`, "Runs").
