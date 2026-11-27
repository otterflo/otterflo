# AGENTS.md

Notes for coding agents working in this repository. The [README](README.md) lists what lives where.

## Read first

- [docs/development.md](docs/development.md): running the stack, ports, environment variables, the code layout and the rules for this repository.
- [docs/architecture.md](docs/architecture.md): which service owns what.
- [contracts/](contracts/): the wire contracts between the services and their clients. When you change an API, update its contract too.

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
- Use the app's name pattern: `*.spec.ts` in `apps/api` and `apps/otterflo-agent`, `*.test.ts` in `apps/web`.
- End-to-end and integration suites stay in their app's `test/` folder: `apps/api/test`, `apps/otterflo-agent/test`.
- Rust keeps cargo's conventions: unit tests in a `#[cfg(test)]` module in the file they test, integration tests in the crate's `tests/` folder.

## Checks

| What | Command |
|---|---|
| Type checks in every package | `pnpm turbo run check-types` |
| Unit tests in one package | `pnpm --filter <package> test` |
| American spelling in every tracked file | `make spelling` |
| Spelling, then Rust and TypeScript unit tests, in Docker | `make test` |
| API end-to-end tests (needs `make infra`) | `pnpm --filter @otterflo/api test:e2e` |
| The built-in agent's image over ACP (needs the image) | `pnpm --filter @otterflo/otterflo-agent test:image` |
| The runner with real sandboxes (needs Docker) | `OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test docker` |
| The running stack, through nginx (needs `make up`) | `make smoke` |

## Rules

- This repository is public. Never commit secrets, real customer names or internal notes. Sample data uses invented names.
- Write American English in code, comments, docs and UI text: color, license, center, summarize, canceled, gray. `make spelling` checks it.
- Format only the files you changed. Never run a formatter across the repository.
- Never rename a migration.
- `docs/development.md` has the full list.
