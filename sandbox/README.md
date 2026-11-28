# Sandbox images

What the runner (`apps/runner`) starts agents in. One container per run, on a network of its own (`docs/development.md`, "Sandboxes").

| File | What it is |
|---|---|
| `versions.ts` | The agents' versions, each set here and nowhere else. The Makefile, `apps/runner/build.rs` and `scripts/smoke.sh` read its `export const NAME = '…';` lines as text; nothing imports it |
| `Dockerfile` | The coding agents' images, one target each: `opencode`, `claude-code`, `codex` |
| `python-requirements.txt` | The Python document libraries in the coding agents' images (`python-docx`, `openpyxl`, `python-pptx`, `pypdf` and their dependencies), pinned with their hashes, each at least 7 days old (`contracts/documents.md`, "Sandbox images") |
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

On E2B (`SANDBOX_PROVIDER=e2b`) each image is an E2B template instead, built from the same steps: `apps/runner/src/e2b_templates.rs` mirrors these Dockerfiles, so change both together (`apps/runner/README.md`, "E2B").
