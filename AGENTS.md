# AGENTS.md

Notes for coding agents working in this repository. The [README](README.md) lists what lives where.

## Read first

- [docs/development.md](docs/development.md): running the stack, ports, environment variables, the code layout and the rules for this repository.
- [docs/architecture.md](docs/architecture.md): which service owns what.
- Specs: the wire contracts between the services and their clients live in the team's private `otterflo-cloud` repository, in `specs/`. When you change an API, update its spec there too. A code comment that cites `contracts/<name>` means `specs/<name>` there.
- [docs/guide](docs/guide/README.md): the user guide, for people who use Otterflo. Help › Docs opens it. When you change a screen it describes, update the page.

## Code layout

- **Product API (`apps/api/src`).** One folder per Nest module, with `<name>.module.ts` at its root. Inside it, one folder per kind of file, made only when the module needs it:
  - `controllers/`: `*.controller.ts`
  - `services/`: anything `@Injectable()` that isn't a guard, interceptor or filter
  - `entities/`: `*.entity.ts`
  - `dto/`: `*.dto.ts`, for every request and response class (none inside controller files)
  - `guards/`, `decorators/`, `interceptors/`, `filters/`: as needed
  - `lib/`: plain TypeScript with no Nest decorators (helpers, parsers, constants, types)
- `apps/api/src/common/` follows the same layout. `docs/development.md` lists the files that stay put, such as `data-source.ts` and the migrations.
- API imports are relative and end in `.js`. There are no path aliases.
- Other apps and packages keep the layout they have.

## Tests

- Every unit test goes in a `__tests__` folder inside the folder that holds the file it tests. `apps/api/src/tasks/lib/__tests__/rank.spec.ts` tests `apps/api/src/tasks/lib/rank.ts`.
- Use the app's name pattern: `*.spec.ts` in `apps/api` and `apps/agent`, `*.test.ts` in `apps/web`.
- End-to-end and integration suites stay in their app's `test/` folder: `apps/api/test`, `apps/agent/test`.
- Rust keeps cargo's conventions: unit tests in a `#[cfg(test)]` module in the file they test, integration tests in the crate's `tests/` folder.

## Checks

| What | Command |
|---|---|
| Type checks in every package | `pnpm turbo run check-types` |
| Unit tests in one package | `pnpm --filter <package> test` |
| Every migration after the frozen version's (`FROZEN_TAG` in `.github/workflows/frozen-database.yml`) only adds to the database, the API's and the storage service's, read as text. One that has to do more goes into `ALLOWED` in `apps/api/src/database/lib/__tests__/additions-only.spec.ts`, with what the frozen version does with the change | `pnpm --filter @otterflo/api test` |
| The frozen version's own end-to-end suite on the database this checkout's migrations make (needs Docker; it starts its own Postgres and Redis on 127.0.0.1, ports 5551 to 5558, and removes them; about 4 minutes; CI runs it once for each set of migrations) | `scripts/frozen-database.sh` (`--help` lists its options) |
| The secret and credential rules in both languages, against the cases they share (`packages/policy/README.md`) | `pnpm --filter @otterflo/policy test` and `cargo test -p otterflo-policy` |
| American spelling in every tracked file | `make spelling` |
| Spelling, then Rust and TypeScript unit tests, in Docker | `make test` |
| API end-to-end tests (needs `make infra`) | `pnpm --filter @otterflo/api test:e2e`. About half an hour, one file at a time; CI runs them in 8 parts on machines of their own (`--shard=2/8` for one part, evened out by `apps/api/test/setup/parts.ts`). Otterflo Cloud (the link, its events and the connect service) and plugins run on the fake cloud and the fake mail client (`OTTERFLO_CLOUD=fake`, `IMAP_PLUGIN=fake`, also the Docker stack's defaults): no test calls Otterflo Cloud or a mail server (`docs/development.md`, "Otterflo Cloud and plugins in development") |
| The API's live Otterflo Cloud clients against the cloud's contract stack (opt-in: `make contract-up` in otterflo-cloud first; mock providers and fakes only, never a provider, a model or GitHub) | `make contract` (`docs/development.md`, "Contract tests with Otterflo Cloud") |
| The built-in agent's image over ACP (needs the image) | `pnpm --filter @otterflo/agent test:image` |
| The runner with real sandboxes (needs Docker), the registry proxy included: installs from an internal network, and nothing else reached | `OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test docker` |
| Claude Code's own subagents and worktrees with the runner's managed settings, in its image against a scripted model (needs Docker and the image; no model call) | `OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test claude_subagents -- --nocapture` |
| Dependency caches with real sandboxes (needs Docker; reaches npm's registry) | `OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test dep_cache -- --nocapture --test-threads=1` |
| The runner on E2B (opt-in: E2B time, temporary tunnels) | `apps/runner/scripts/e2b-spike.sh` (`apps/runner/README.md`, "Tests") |
| The lazy workspace view with real FUSE mounts (a throwaway container with `/dev/fuse`) | `crates/otterflo-fuse/README.md`, "Mount tests" |
| The runner's workspace view path and registry proxy in a live E2B sandbox (opt-in: E2B time and temporary tunnels) | `apps/runner/scripts/e2b-view.sh` |
| A person's cloud machine on E2B (opt-in: E2B time and temporary tunnels; never calls a model): boxes, the view in one, the adapter signed out, the sign-in terminal up to its prompt, the network change, a pause and a resume; `m1`: the runner's own machine code end to end, the sign-in terminal through a fake API instance included; `hardening`: commands kept from Claude Code's sign-in, four ways, and `SendMessage`, against a scripted model; `sign-in`: the founder's one real sign-in, by hand, in a terminal | `apps/runner/scripts/e2b-machine.sh [m1\|hardening\|sign-in]` |
| A runner on a person's or a team's own Linux server, on an E2B stand-in (opt-in: E2B time): proxies reached from a runner on the host, the view through the root helper (denied before its daemon starts, gone when it dies), a pause and a restart, a repo checked out and pushed through the deployment's git proxy after one card, under runc and gVisor | `apps/runner/scripts/e2b-server.sh` |
| The storage service's own tests: a local folder and versitygw, the storage check's messages against a fake S3, `migrate` between them, encryption (the key check, rotation, `rekey`, plain↔encrypted `migrate`) and `otterflo-cloud` against a fake of the API's credentials route (needs `make infra`; `make test` runs them) | `cargo test -p otterflo-storage` |
| The storage check alone, against the service's settings: writes, reads and deletes a probe object | `cargo run -p otterflo-storage -- check` (`docs/self-hosting/storage.md`) |
| The storage check and `migrate` against real S3, R2 and B2 buckets (opt-in: real requests with real keys, ask first) | `cargo test -p otterflo-storage --test live_backends -- --ignored` (its header says which settings files) |
| The running stack, through nginx (needs `make up`) | `make smoke` |
| Real runs in sandboxes against scripted models (needs the sandbox images and `make up`) | `SMOKE_OPENCODE=1 SMOKE_BUILTIN=1 make smoke`, and Claude Code's: `docs/development.md`, "Tests with real sandboxes" |
| The desktop app's Rust tests, on the Mac (its live checks use `make up`, and pass without it) | `cargo test --workspace --manifest-path apps/desktop/src-tauri/Cargo.toml` |
| The desktop app on Windows and Linux: the same tests and clippy, and the sync engine's, on those systems (CI's `desktop` jobs run them on every pull request; its `desktop-installers` jobs build the unsigned installers) | `apps/desktop/README.md`, "Windows and Linux" |
| The drive extension's Swift logic, on the Mac | `cd apps/desktop/macos/OtterfloDriveKit && swift test` |
| The drive extension compiles, unsigned, on the Mac | `docs/development.md`, "The desktop app" |
| The desktop release's Developer ID checks (profiles, entitlements, signatures) with stand-in profiles, on the Mac; nothing reaches Apple | `apps/desktop/macos/scripts/developer-id-check.sh` |
| A desktop release without Apple's parts, and its feed read by the app's own updater, on the Mac | `apps/desktop/macos/README.md`, "Releases" |
| `grep_files` at scale against the dev stack (a benchmark) | `scripts/grep-benchmark.mjs` (its header says how) |
| The CAD and PCB design sandbox in a real headless Chrome (needs Google Chrome; Vite on 4394, a counting server on 4396, a production build on 4398 with `--preview`): the gallery's checks, the frame's own document probed, no request leaving the browser | `node apps/web/test/sandbox/run.mjs [--preview]` (`docs/design.md`, "The sandbox") |
| The web app's live client against the storage service's live server (opt-in: Docker for a throwaway Postgres, ports 5547, 5603 and 5604) | `apps/web/test/live/run.sh` (`apps/web/test/live/README.md`) |

## Rules

- This repository is public. Never commit secrets, real customer names or internal notes. Sample data uses invented names.
- Write American English in code, comments, docs and UI text: color, license, center, summarize, canceled, gray. `make spelling` checks it.
- Format only the files you changed. Never run a formatter across the repository.
- Never rename a migration.
- `docs/development.md` has the full list.
