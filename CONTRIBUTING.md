# Contributing to Otterflo

Thanks for helping. This page covers what we need from a pull request. [docs/development.md](docs/development.md) covers running the stack, and [AGENTS.md](AGENTS.md) lists every check.

## Before you start

- For anything bigger than a small fix, open an issue first, so we can agree on the approach before you spend the time.
- Security problems go through [SECURITY.md](SECURITY.md), never a public issue or pull request.

## The contributor agreement

Every outside pull request needs the [Contributor License Agreement](CLA.md). You keep the copyright; the agreement lets us ship your work under the repository's licenses and under the commercial licenses that fund the project. Check the agreement box in the pull request description (the template has it). The **Contributor agreement** check stays red until you do.

## Running it

```sh
make up      # the whole stack in Docker: http://app.otterflo.localhost:4300
make test    # spelling, then the Rust and TypeScript unit tests, in Docker
```

[docs/development.md](docs/development.md) has the ports, the environment variables and the end-to-end tests. The checks table in [AGENTS.md](AGENTS.md#checks) says what to run for each part.

## Pull requests

- **Title:** [Conventional Commits](https://www.conventionalcommits.org/), because pull requests are squash-merged with their title as the commit message and the changelog is built from those: `feat: …`, `fix(runner): …`, `docs: …`, `feat!: …` for a breaking change.
- **One change per pull request**, with tests. Unit tests go in a `__tests__` folder beside the file they test (Rust: cargo's conventions).
- **CI** runs once a maintainer approves it for your pull request. Every check must pass before it can merge.
- **Format only the files you changed.** Never run a formatter across the repository.

## Writing

- American English in code, comments, docs and UI text: color, license, center, canceled, gray. `make spelling` checks it.
- Sample people have short, neutral names (Alex Morgan, Sam Taylor, Dana Brooks), and the sample company is Acme on `acme.example`.
- Never commit secrets, real customer data or real people's details.

## Licensing

Your contribution is licensed under the license of the folder it's in ([LICENSING.md](LICENSING.md)): AGPL-3.0-only for most of the repository, MIT for the crates that say so. `ee/` isn't open to outside contributions.
