# Development

## Ports and hostnames

Otterflo uses the local port block 4300.

| Port | What | Through nginx |
|---|---|---|
| 4300 | nginx, the entry point | |
| 4301 | Web app (Vite dev server) | http://app.otterflo.localhost:4300 |
| 4302 | Product API (NestJS) | http://api.otterflo.localhost:4300 |
| 4303 | Storage service (Rust) | http://storage.otterflo.localhost:4300 |
| 4325, 4326 | Mailpit SMTP and inbox | http://localhost:4326 |
| 4332 | Postgres | |
| 4371 | Object storage (S3-compatible, versitygw) | |
| 4379 | Redis | |
| 4310 | The runner's model proxy, inside Docker only | |
| 4311 | The runner's git proxy, for repo checkouts and pushes, inside Docker only: `contracts/agent-runs.md`, "Git proxy" | |
| 4312 | The runner's storage proxy, for the workspace view, with `WORKSPACE_VIEW=fuse` only (E2B's default): `contracts/agent-runs.md`, "Storage proxy" | |
| 4313 | The runner's registry proxy: sandboxes without the internet install packages through it, inside Docker only: `contracts/agent-runs.md`, "Registry proxy" | |
| none | `demo-db`, the demo data source (Postgres), inside Docker only: see "Demo database" | |
| 4304 | `renderer`, design screenshots and exports (headless Chromium), on an internal network only: see "Renderer" | |

Inside Docker, services talk on their standard ports (Postgres 5432, Redis 6379, object storage 7070, Mailpit 1025). Docker publishes only nginx, Postgres, Redis, object storage and Mailpit to the host.

`*.localhost` names resolve to 127.0.0.1 in browsers, so no `/etc/hosts` entries are needed.

nginx answers `404` for `/internal` on `api.otterflo.localhost`, in any letter case, as the production proxy must. Those routes are for services inside the network: the runner reaches the API at `http://api:4302` without nginx. `make smoke` checks both.

nginx proxies storage's two WebSockets, the change feed (`/v1/feed`) and the live view (`/v1/live`), with an hour's read timeout and no access log: their clients offer the access token as a subprotocol, in a header. A production front end must proxy both the same way.

nginx also sends `/_downloads/` on `app.otterflo.localhost` to storage's `/v1/downloads/`, and logs neither path. Those are download links (`contracts/access-token.md`, "Download links"): the web app puts one in a file dragged out of the browser, and Chromium may refuse a dragged download from another origin. Whatever serves a front end must route `/_downloads/` to storage's `/v1/downloads/` the same way, production hosting included.

## Two ways to run

**Everything in Docker** (the default): `make up`, then open http://app.otterflo.localhost:4300.

**Shared services in Docker, apps on the host** (fastest while changing one app): run `make infra`, then start the app you are working on with the host values below.

| App | Command | URL |
|---|---|---|
| Storage service | `cargo run -p otterflo-storage` | http://localhost:4303 |
| Product API | `pnpm --filter @otterflo/api dev` | http://localhost:4302 |
| Web app | `pnpm --filter @otterflo/web dev` | http://localhost:4301 |
| Runner | `cargo run -p otterflo-runner` (not tried yet: `apps/runner/README.md`, "On the host") | none (it reads Redis streams). Its model proxy listens on 4310 |

Settings live in one file, `.env` at the repository's root ("Environment variables" below).

### Tools on the host

Apps on the host, the checks in `AGENTS.md` and `scripts/pnpm-locked.sh` need:

- **Node 26.** `.nvmrc` says `26`, so `nvm install` and `nvm use` pick it; `engines` in `package.json` asks for `>=26`. The Docker images use 26.13.1.
- **pnpm 12.** pnpm runs the exact version that `packageManager` in `package.json` names (12.22.0), and downloads it the first time, so any pnpm 12 on the host works, `scripts/pnpm-locked.sh` included. Node 26 no longer ships Corepack, so `corepack enable` is gone: install pnpm with `npm install -g pnpm@12.22.0` or pnpm's standalone installer. The Docker images install it from npm at the version `packageManager` names, so to change pnpm, change `packageManager` only.

### Package age

pnpm installs no package version published less than 7 days ago: `minimumReleaseAge: 10080` (minutes) in `pnpm-workspace.yaml`. A hijacked release is usually caught and pulled within days, so this keeps one out of the lockfile. pnpm applies it when it resolves a version and when it checks the lockfile on every install, `--frozen-lockfile` and the Docker builds included. When upgrading, take the newest version that is at least 7 days old.

- **An urgent security fix** that can't wait: add its exact version to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`, such as `- 'some-package@1.2.4'`, install, and remove the entry once that version is 7 days old. Entries name exact versions (`name@1.2.3 || 1.2.4`), never a whole package, so nothing else gets in with them. Never turn the rule off.
- The list also holds the versions that were already locked when the rule came in (2026-11-25). All of them are 7 days old by 2026-12-01, after which their entries can go.
- The sandbox images' agent CLIs (`sandbox/versions.ts`) are installed with npm, outside pnpm: give them the same 7 days by hand when raising them.

### Known vulnerabilities

GitHub's Dependabot alerts and `pnpm audit` list the packages with a known vulnerability. Most go with an update inside the range the packages above them allow: `pnpm update -r <package> --depth 50 --lockfile-only`, then `pnpm install`. When a package pins the old version, or allows none that is fixed, replace it with an entry in `overrides` in `pnpm-workspace.yaml` that names the version it replaces (`cross-spawn@7.0.6: 7.1.2`), try what uses it, and remove the entry once that version is gone. The package age rule holds for these too.

- **A Python library in the sandbox images** (`sandbox/python-requirements.txt`), or a change in the built-in agent, reaches hosted sandboxes only under new template tags: raise `OTTERFLO_AGENT_VERSION` in `sandbox/versions.ts`, and `OPENCODE_TEMPLATE_TAG` and `CLAUDE_CODE_TEMPLATE_TAG` in `apps/runner/src/e2b_templates.rs`.
- **Open, with no fixed version we can take** (2026-12-29): Pillow 13.0.0 (`ImageMath` divides by -1), which can only stop a script an agent runs in its own sandbox; and `glib` 0.18 (`VariantStrIter`) in the desktop app on Linux, which the GTK 3 bindings under Tauri hold there.

## Environment variables

**One file: the root `.env`** (gitignored). `cp .env.example .env` at the repository's root, then set `BETTER_AUTH_SECRET` (`openssl rand -base64 32`) and anything else you want; `.env.example` lists every setting by service, with working host values.

- **Apps on the host** read the whole file: the API (`src/config/lib/env-files.ts`, also preloaded by its `typeorm` and `cli` scripts), the storage service's and the runner's debug builds (and the runner's opt-in E2B tests and scripts), and the web app's dev server, which takes only its `VITE_` names. A value already in your shell wins.
- **Docker** never hands a container the whole file. `make` runs Compose through `scripts/compose.sh`, which names the root `.env` (Compose alone would look in `.docker/`). `.docker/docker-compose.dev.yml` sets the stack's own values (the tables below) and lists, per service, the names it takes from the file with no value (`NAME:`), so the API gets its secrets and the runner gets its E2B and model keys and its own settings, never `BETTER_AUTH_SECRET` or the Google and Microsoft clients. Unset in the file: unset in the container. Run Compose yourself with `scripts/compose.sh` rather than `docker compose -f …` for any service that takes settings (`app`, `runner`, `storage`). Containers set `OTTERFLO_ROOT_ENV=off`, so the apps' own loaders skip the root file through the bind mount. Check what a service gets, names only: `scripts/compose.sh config --format json | jq '.services.runner.environment | keys'`.
- **The old per-app files** (`apps/api/.env`, `apps/runner/.env`, `apps/storage/.env`, `apps/web/.env`) are still read after the root one, for the names it doesn't set, on the host and in the API's and the runner's containers as before. That fallback goes once everyone has moved (2026-11-30); then delete them.
- **One name per meaning.** Names the apps share mean the same thing and take one value: `DATABASE_URL` and `REDIS_URL` (the API, the storage service and the runner use one database and one Redis in development), `CORS_ORIGINS`, `API_INTERNAL_URL`, `AGENTS_SERVICE_TOKEN`, `MACHINES` (`true` or `false`, which both the API and the runner take), `MACHINE_RETENTION_DAYS`, `SESSION_TTL_HOURS`, `ALLOW_PRIVATE_MODEL_ENDPOINTS` and `RUST_LOG` (one filter for both Rust services). The storage service's `SERVICE_TOKEN` and the API's `STORAGE_SERVICE_TOKEN` are one token under two names: give them the same value. The ports have a name each (`API_PORT`, `STORAGE_PORT`; the Compose overrides `NGINX_PORT`, `POSTGRES_PORT` and the like only move the ports Docker publishes).

### Product API (`apps/api`)

| Variable | Docker value | Host value |
|---|---|---|
| `DATABASE_URL` | `postgres://otterflo:otterflo@postgres:5432/otterflo` | `postgres://otterflo:otterflo@localhost:4332/otterflo` |
| `REDIS_URL` | `redis://redis:6379` | `redis://localhost:4379` |
| `DATABASE_IAM_AUTH` | unset (`false`) | unset (`false`). IAM database authentication for Amazon RDS and Aurora: every Postgres connection (the API's pools, the run events' reader, the migrations CLI) signs a short-lived token with the instance's AWS role instead of a password. `DATABASE_URL` then has no password and needs `sslmode=verify-full` or `verify-ca` (`docs/self-hosting/database.md`) |
| `ENCRYPTION_KEYS` | unset | unset: values are sealed and tokens signed with keys derived from `BETTER_AUTH_SECRET`, as before the keyring. `kid:key` entries, newest first, each key 32 random bytes in base64 (or `kid:kms:<ciphertext>` on AWS): the first seals and signs, all of them open and verify. `node dist/cli.js keys reseal` moves stored values onto the newest key ([docs/self-hosting/encryption-keys.md](self-hosting/encryption-keys.md)). A bad entry stops the API at start |
| `ENCRYPTION_KMS_KEY_ID` | unset | unset. Optional: the KMS key `kid:kms:` entries must have been wrapped by |
| `DATABASE_IAM_REGION` | unset | unset. The region tokens are signed for; unset, `AWS_REGION`, then `AWS_DEFAULT_REGION` |
| `API_PORT` | `4302` | `4302` |
| `API_PUBLIC_URL` | `http://api.otterflo.localhost:4300` | `http://localhost:4302` |
| `WEB_URL` | `http://app.otterflo.localhost:4300` | `http://localhost:4301` |
| `CORS_ORIGINS` | `http://app.otterflo.localhost:4300,http://app.otterflo.localhost:4405` (the web app, and Otterflo Cloud's account pages in the cloud's dev stack, which read this server's session) | `http://localhost:4301` |
| `AUTH_COOKIE_DOMAIN` | `otterflo.localhost` | unset (host-only cookies) |
| `AUTH_COOKIE_PREFIX` | `otterflo` | `otterflo` |
| `TRUST_PROXY` | `uniquelocal` (behind nginx) | unset |
| `BETTER_AUTH_SECRET` | from the root `.env` | from the root `.env` |
| `STORAGE_INTERNAL_URL` | `http://storage:4303` | `http://localhost:4303` |
| `STORAGE_PUBLIC_URL` | `http://storage.otterflo.localhost:4300` | `http://localhost:4303` |
| `STORAGE_SERVICE_TOKEN` | `local-only-service-token` | `local-only-service-token` |
| `SMTP_URL` | `smtp://mailpit:1025` | `smtp://localhost:4325` |
| `MAIL_FROM` | `Otterflo <hello@otterflo.localhost>` | same |
| `MAIL_REPLY_TO` | unset | unset. The `Reply-To` of every email (`contracts/product-api.md`, "Reply-To"); unset, `SUPPORT_EMAIL`, then `ALERTS_EMAIL`, else none |
| `SUPPORT_EMAIL` | unset | unset. The deployment's support inbox: people's feedback from the Help menu on hosted Otterflo (`contracts/product-api.md`, "Feedback (hosted)") and the default `Reply-To`; unset, `ALERTS_EMAIL` |
| `ALERTS_EMAIL` | unset | unset. The operator's alerts address: feedback and `Reply-To` fall back to it |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional | optional |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | optional | optional. Sign in with Microsoft, both or neither: an app registration in Microsoft Entra ([self-hosting](self-hosting/microsoft-sign-in.md)). Its redirect URI is `<API_PUBLIC_URL>/api/auth/callback/microsoft`; Entra takes plain `http` for `localhost` only, so try it locally with the API on `http://localhost:4302` |
| `MICROSOFT_TENANT_ID` | unset (`common`) | unset (`common`). Who may sign in with Microsoft: `common` (work, school and personal accounts), `organizations` (work and school), `consumers` (personal), or one tenant's id or domain |
| `GITHUB_PROVIDER` | unset (`auto`) | unset (`auto`). What talks to GitHub (`contracts/github.md`, "Providers"): `auto` (`direct` when `GITHUB_APP_ID` is set, else `cloud`), `direct` (the server's own GitHub App), `cloud` (Otterflo's App through Otterflo Cloud: on while the server is linked with `github` on; in development, the fake cloud's) or `fake` (in memory; the e2e suite uses it; never in production) |
| `GITHUB_FAKE_SEED` | unset | unset. With `GITHUB_PROVIDER=fake`, a JSON file of installations, repos, branches, pull requests and checks the fake starts with (`contracts/github.md`, "Providers"). A repo's `gitUrl` can be a local bare repo the runner can read (`file:///…`), so mirrors and reads work against it in development |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH`, `GITHUB_WEBHOOK_SECRET` | unset | unset. The direct provider's GitHub App, all three or none: GitHub is off without them. The key is a file; never commit it. Registering the App, its permissions and events: [self-hosting](self-hosting/github.md) |
| `GITHUB_APP_SLUG`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | unset | unset. The App's name in its URL (the install link), and its OAuth client (proves who installed it; required in production) |
| `GITHUB_API_URL`, `GITHUB_URL` | unset (`https://api.github.com`, `https://github.com`) | the same |
| `GIT_PROXY_URL` | unset (`http://models.otterflo.internal:4311`) | unset. The runner's git proxy as sandboxes reach it; the runner's own `GIT_PROXY_URL` wins |
| `GIT_PROXY_PUBLIC_URL` | unset | unset. The deployment's git proxy at its public address, for runs on a person's or a team's own server (`contracts/run-locations.md`, "Repos on a server"). Unset, those runs work without repos and say so in the run ([self-hosting](self-hosting/github.md)) |
| `GIT_COMMIT_EMAIL` | unset (`agents@otterflo.invalid`) | the same. The address on agents' commits |
| `OTTERFLO_CLOUD` | `fake` (`${OTTERFLO_CLOUD:-fake}`) | unset (`live`). Which Otterflo Cloud the server talks to (`contracts/cloud-services.md`, "Settings"): `live` (cloud.otterflo.com, once a server admin links the server), `fake` (in memory, for tests and development; refused when `NODE_ENV=production`) or `off` (never: only GitHub, databases and IMAP; Settings › Otterflo Cloud hidden) |
| `OTTERFLO_CLOUD_URL`, `OTTERFLO_CLOUD_WEB_URL` | unset (`https://cloud.otterflo.com`, `https://app.otterflo.com`) | the same. The cloud's services, and its link and account pages |
| `OTTERFLO_CLOUD_KEY` | unset | unset. A key from the environment links the server (`ofck_live_…`). Never stored, returned or logged; Settings shows no link, rotate or unlink then |
| `OTTERFLO_CLOUD_SERVICE_TOKEN` | unset; `local-only-hosted-service-token` with `make up HOSTED=1` or `make hosted` | unset. Hosted Otterflo only: the service token instead of a link (`mode: hosted`). To preview hosted mode locally, `make up HOSTED=1` (the whole stack) or `make hosted` (only the app container) runs the API with a dev token on the fake cloud (`.docker/docker-compose.hosted.yml`), which makes its hosted instance for it: Settings has no Server group and no self-hosted badge. `make self-hosted` (or `make up`) puts it back, unlinked (the hosted link is dropped at start). Without `HOSTED`, compose passes the root `.env`'s value, so one there still applies |
| `OTTERFLO_CLOUD_FAKE_SEED` | unset | unset. With `OTTERFLO_CLOUD=fake`, a JSON file: `cloud.storage` (what the fake's storage credentials answer, such as the dev stack's versitygw), `cloud.models` (`gatewayUrl`: where the fake's run tokens send cloud runs; `models`), `cloud.github` (the fake GitHub behind the fake GitHub service, as `GITHUB_FAKE_SEED`), `cloud.web` (the fake web service's `results` by query and `pages` by address) and `connect` (`providers`, `apis` the fake connect service starts with) |
| `WEB_SERVICE_URL`, `WEB_SERVICE_TOKEN` | unset | unset. A web service of the server's own for agents' `web_search` and `web_fetch` and the other built-in lookups (`contracts/web-tools.md`, `contracts/lookups.md`; [docs/self-hosting/lookups.md](self-hosting/lookups.md)), both or neither: the API posts to `<url>/search`, `<url>/fetch` and `<url>/lookups/<lookup>`, and reads `<url>/lookups/availability`, with the token. Unset: Otterflo Cloud's, on hosted Otterflo and on a server linked with `models` on (in development, the fake cloud's); else the tools aren't listed. The token is never stored, returned or logged |
| `WEB_SEARCH_PRICE_CENTS`, `WEB_FETCH_PRICE_CENTS` | unset (`0.2`, `0.2`) | unset (`0.2`, `0.2`). What the web tools cost in the budgets, in cents, at cost: a search per 10 results (from its `limit`, rounded up), a page per call (`contracts/web-tools.md`, "Spend"); `0` counts them at nothing |
| `SERVER_ADMIN_EMAILS` | unset | unset. Who manages the server (its link, sign-ups, suspensions), comma-separated verified emails; unset, the owners of the oldest workspace. **Required on hosted Otterflo** (`OTTERFLO_CLOUD_SERVICE_TOKEN`), which never falls back and never exports the storage key |
| `SIGNUP_MODE` | unset (`open`) | unset (`open`). Who may sign up (`contracts/product-api.md`, "Sign-ups"): `open`, anyone; `invite`, only the addresses below, the list server admins keep (`/v1/server/sign-ups`), server admins, and people with a pending invitation. People with an account always sign in |
| `SIGNUP_ALLOWED_EMAILS`, `SIGNUP_ALLOWED_DOMAINS` | unset | unset. With `invite`: addresses, and whole domains (`acme.example`), comma-separated, that may sign up |
| `SIGNUP_WAITLIST_URL` | unset | unset. With `invite`: where the invite-only page sends a refused person |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | unset (off) | unset (off; hosted Otterflo sets both). Cloudflare Turnstile on sign-up (`contracts/product-api.md`, "Turnstile"): with both, a code by email and a password sign-up need a token from the widget, checked with Cloudflare before any code or email goes out. The site key is public (the web app reads it from `GET /v1/onboarding/capabilities`); the secret never leaves the API. One without the other stops the API at start |
| `POSTHOG_PROJECT_TOKEN` | unset (off) | unset (off). Error tracking with PostHog ([self-hosting](self-hosting/error-tracking.md); `contracts/product-api.md`, "Error tracking"): a PostHog project's token turns on reports of the API's unhandled `5xx`, of handled failures that hide their cause (GitHub's refusals, with GitHub's own words) and of the web app's errors, which the browser sends to the API (`POST /v1/error-reports`) and the API relays. Ids, route patterns, the environment and the version only, everything scrubbed of token-shaped text and the server's own secrets. Unset: no client, PostHog's library is never loaded, nothing is sent, and the web app loads no reporter |
| `POSTHOG_HOST` | unset | unset (`https://us.i.posthog.com`). Where reports go: `https://eu.i.posthog.com`, or a PostHog of your own |
| `OTTERFLO_VERSION` | unset | unset (Otterflo's wire release, such as `2026.12.0`). The release named on each error report; a deploy sets it to the image's tag |
| `TURNSTILE_VERIFY_URL` | unset (Cloudflare's) | unset (`https://challenges.cloudflare.com/turnstile/v0/siteverify`). Where tokens are checked; the e2e tests point it at a fake |
| `AUTH_RATE_LIMIT` | unset (off) | unset (on in production). Better Auth's limits on sign-in, sign-up, email codes and password resets, counted in Redis for every instance at once (`contracts/product-api.md`, "Rate limits"): `on` or `off` |
| `MAIL_CODES_PER_ADDRESS_HOUR`, `MAIL_CODES_PER_CLIENT_HOUR`, `MAIL_INVITATIONS_PER_WORKSPACE_DAY` | unset (no caps) | unset: 5, 30 and 100 where the sign-in limits are on (`AUTH_RATE_LIMIT`, else production). Email caps, counted in Redis (`contracts/product-api.md`, "Email caps"): sign-in codes to one address an hour, codes asked for from one client address an hour, invitations one workspace sends a day. `0`: no cap |
| `MAIL_DAILY_LIMIT` | unset | unset (no ceiling). Emails the whole deployment sends a day (UTC); set it below the mail provider's plan. Past it no email goes out, and codes and invitations answer `429` until midnight UTC |
| `IMAP_PLUGIN` | `fake` (`${IMAP_PLUGIN:-fake}`) | unset (`direct`). What serves IMAP mailboxes (`contracts/plugins.md`, "IMAP mailboxes"): `direct` (Otterflo's own IMAP and SMTP client, in the API; self-hosted servers, linked or not), `cloud` (Otterflo Cloud's connect service, as on hosted Otterflo), `fake` (in memory; tests and development only) or `off` |
| `ALLOW_PRIVATE_MAIL_HOSTS` | unset (`true`) | unset (`true`). `false` refuses IMAP and SMTP hosts on private, loopback or link-local addresses: set it on a server many workspaces share |
| `ALLOW_PRIVATE_MCP_SERVERS` | unset (`false`) | unset (`false`). `true` lets custom plugins (remote MCP servers) be on private, loopback, link-local or internal addresses, and on plain `http`: for a server on your own network. Off, a custom plugin's server, its sign-in and every redirect must be on the public internet, over `https` |
| `AGENTS_SERVICE_TOKEN` | `local-only-agents-service-token` | `local-only-agents-service-token` |
| `API_INTERNAL_URL` | `http://api:4302` | unset (the API uses `API_PUBLIC_URL`) |
| `RENDERER_URL` | `http://renderer:4304` | unset (design screenshots and PNG, JPEG, PDF and slides exports answer `503`; SVG exports still work). See "Renderer" |
| `ALLOW_PRIVATE_MODEL_ENDPOINTS` | unset (`true`) | unset (`true`). See "Private model endpoints" below |
| `MCP_APPROVAL_TIMEOUT_SECONDS` | unset (`300`) | unset (`300`). How long the MCP server holds an agent's tool call under Ask for the person's answer; at most 540 |
| `SESSION_TTL_HOURS` | unset (`24`) | unset (`24`). How long a session lasts without a run (`contracts/agent-runs.md`, "Sessions"); then the next run starts a new one. Set it the same as the runner's |
| `MACHINES` | unset (`false`) | unset (`false`). People's cloud machines: Claude Code on a person's own Claude plan, in an E2B sandbox of their own (`contracts/agent-runs.md`, "A person's cloud machine"). `true` needs an E2B runner with `MACHINES=on` |
| `MACHINE_RETENTION_DAYS` | unset (`30`) | unset (`30`). A machine unused this many days is forgotten, with a sign-out first. Set it the same as the runner's |
| `MACHINES_WORKSPACES` | unset | unset. With `MACHINES` on, the workspaces that get machines: ids or slugs, comma-separated. Unset: every workspace. A workspace taken off has its machines turned off, as with `MACHINES` off |
| `SANDBOX_EGRESS_WORKSPACES` | unset | unset. The workspaces whose runs on this server's own runners may reach the internet (a `webfetch` rule of Allowed, under the runner's `SANDBOX_EGRESS`): ids or slugs, comma-separated; any other workspace's runs there get `webfetch` Off. Unset: every workspace. Remote runners' runs aren't affected |
| `WORKSPACE_SANDBOX_LIMIT` | unset (none) | unset: none, or `2` on hosted Otterflo (`OTTERFLO_CLOUD_SERVICE_TOKEN`). At most this many of a workspace's runs take this server's own sandboxes at once; the rest stay queued until one ends (`contracts/agent-runs.md`, "Sandboxes per workspace"). `0`: none |
| `PERSON_SANDBOX_LIMIT` | unset (none) | unset: none, or `2` on hosted Otterflo. At most this many of one person's runs, across all their workspaces, take this server's own sandboxes at once; the rest wait, queued. `0`: none |
| `WORKSPACES_PER_PERSON` | unset (none) | unset: none, or `3` on hosted Otterflo. Workspaces one person may make; past it `403` with `reason: "workspace_limit"`. `0`: none |
| `API_INSTANCE_URL` | unset (`API_INTERNAL_URL`) | unset (`API_INTERNAL_URL`). This API instance as the runner and the other API instances reach it, for the machines' sign-in terminals it holds: set it per instance when several run (no sticky routing needed: `contracts/agent-runs.md`, "Several API instances") |
| `ROUTINE_JITTER_SECONDS` | unset (`120`) | unset (`120`). Scheduled routine firings start up to this many seconds after their slot, a fixed delay per routine (`contracts/routines.md`, "Jitter"). `0` turns it off |
| `MEMORY_ENABLED` | unset (`true`) | unset (`true`). Memory on this server (`contracts/memory.md`, "Settings"): `false` turns off loading, the `remember` and `recall` tools, extraction and the screens; MEMORY.md files stay ordinary files |
| `MEMORY_QUIET_MINUTES` | unset (`10`) | unset (`10`). How long a chat or task stays quiet before Otterflo reads it for memories |
| `MEMORY_MAX_WAIT_MINUTES` | unset (`120`) | unset (`120`). The longest a chat or task waits for extraction while it keeps changing |
| `MEMORY_LOAD_TOKENS` | unset (`1500`) | unset (`1500`). The run-start budget for memories, counted as characters ÷ 4 |
| `MEMORY_EXTRACTIONS_PER_PERSON_PER_DAY` | unset (`40`) | unset (`40`). Extraction model calls one person's work may make a day |
| `MEMORY_EMBEDDINGS` | unset (`off`) | unset (`off`). Embeddings for large workspaces (phase 2): `off`, `openai-compatible` or `otterflo-cloud`. Nothing reads it yet |
| `SKILLS_ENABLED` | unset (`true`) | unset (`true`). Skills on this server (`contracts/skills.md`, "Settings"): `false` leaves skills out of every run (no list, no copies, no skill tools); `SKILL.md` folders stay ordinary files |
| `SKILLS_LIST_TOKENS` | unset (`1000`) | unset (`1000`). The run-start budget for the list of skills, counted as characters ÷ 4 |
| `SKILLS_MATERIALIZE_MAX` | unset (`60`) | unset (`60`). Skills copied into a coding agent's skills folder per run, and to a person's Mac |
| `SKILLS_IMPORTS` | unset (`github,upload`) | unset (`github,upload`). Which ways skills come in from outside: `github`, `upload`, both, or `none` |
| `DEV_VERIFIED_AGENTS` | unset | unset. Development only: coding agents to treat as verified, comma-separated (`codex`), so a run can start them before the registry marks them verified. Ignored when `NODE_ENV=production` |
| `INCLUDED_MODELS_PROVIDER` | `openai-compatible` (the scripted model, below) | unset. Included models (`contracts/agent-runs.md`, "Model resolution and included models"): the provider (`anthropic`, `openai`, `google`, `mistral` or `openai-compatible`) of the models the deployment includes for workspaces without a provider of their own. Unset: none, as on a self-hosted install |
| `INCLUDED_MODELS_API_KEY` | unset | unset. Their key. Required except for `openai-compatible`. Read from the environment only: never stored, returned, logged or sent to a remote runner |
| `INCLUDED_MODELS_BASE_URL` | `http://app:9999/v1` | unset. Their address: required for `openai-compatible`, allowed for `openai` |
| `INCLUDED_MODELS` | `scripted-model` | unset. The models, comma-separated; the first is a new workspace's default model |
| `INCLUDED_FAST_MODEL` | unset | unset. Their fast model; else the run's model |
| `INCLUDED_IMAGE_MODELS` | unset | unset. Image models the included Google key makes images with for `generate_image` (`contracts/model-routing.md`, "Images"), comma-separated: `gemini-nano-banana-3`, `gemini-nano-banana-2.1`. Needs `INCLUDED_MODELS_PROVIDER=google`; Google's key must be on its paid tier. Unset: included models make no images |
| `INCLUDED_PRICE_INPUT_USD_PER_MTOK`, `INCLUDED_PRICE_OUTPUT_USD_PER_MTOK` | `0`, `0` | unset. The price of included models the price table (`packages/model-prices/prices.json`) doesn't have, in US dollars per million tokens. One without a price doesn't run |
| `INCLUDED_MONTHLY_CENTS` | unset (`500`) | unset (`500`). Each workspace's included allowance a month, in cents (`contracts/spend.md`, "Included AI") |
| `INCLUDED_DAILY_CENTS` | unset (`10000`) | unset (`10000`). The whole deployment's included spend a day, in cents |
| `ROUTER_CLASSIFIER_KEY` | unset | unset. Auto's decision model (`contracts/model-routing.md`, "Classifier"; "Auto's decision model" below): set alone, it turns on TypeSafe's `jev-latest`. Unset: Auto classifies messages with its own heuristic. Read from the environment only: never stored, returned or logged; it reaches only a server runner's model proxy, in a run's context, never a sandbox or a remote runner |
| `ROUTER_CLASSIFIER_PROVIDER` | unset (`typesafe`) | unset (`typesafe`). Who serves it: `typesafe`, or `openrouter` (OpenRouter's System One endpoint, with an OpenRouter key) |
| `ROUTER_CLASSIFIER_MODEL` | unset (`jev-latest`) | unset (`jev-latest`). Its model: `jev-latest`, `jev-1.14` or `jev-1.13` (on OpenRouter also `typesafe/jev-1.14` and the like). A model the price table doesn't have turns the classifier off |
| `ROUTER_CLASSIFIER_BASE_URL` | unset | unset. Its API root (System One answers at `<root>/systemone`). Default: `https://api.typesafe.ai/v1` for `typesafe`, `https://openrouter.ai/api/v1` for `openrouter` |

### Storage service (`apps/storage`)

| Variable | Docker value | Host value |
|---|---|---|
| `STORAGE_PORT` | `4303` | `4303` |
| `DATABASE_URL` | `postgres://otterflo:otterflo@postgres:5432/otterflo` | `postgres://otterflo:otterflo@localhost:4332/otterflo` |
| `REDIS_URL` | `redis://redis:6379` | `redis://localhost:4379` |
| `STORAGE_BACKEND` | `s3` | `s3` (or `local` with `STORAGE_LOCAL_DIR`, and no versitygw) |
| `S3_ENDPOINT` | `http://objects:7070` | `http://localhost:4371` |
| `S3_BUCKET` | `otterflo-dev` | `otterflo-dev` |
| `S3_REGION` | `us-east-1` | `us-east-1` (the local versitygw rejects R2's `auto`) |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | `otterflo`, `local-only-objects-secret` | same |
| `JWKS_URL` | `http://api:4302/.well-known/jwks.json` | `http://localhost:4302/.well-known/jwks.json` |
| `TOKEN_ISSUER`, `TOKEN_AUDIENCE` | `otterflo-api`, `otterflo-storage` | same |
| `SERVICE_TOKEN` | `local-only-service-token` | same |
| `CORS_ORIGINS` | `http://app.otterflo.localhost:4300` | `http://localhost:4301` |
| `LIVE` | unset (`on`) | unset (`on`). `off` turns the live view off: `GET /v1/live` answers `404` and the web app stays on versions (`contracts/live.md`, "Hosting") |

`STORAGE_BACKEND` picks where chunks are kept: `local` (a folder), `s3` (AWS S3 or an S3-compatible service such as versitygw), `r2`, `b2` or `otterflo-cloud`. [docs/self-hosting/storage.md](self-hosting/storage.md) sets up each one; `STORAGE_ENCRYPTION=on` encrypts the chunks (off in development). On start the service writes, reads and deletes a probe object, and stops with a plain message naming the likely cause if a step fails; `cargo run -p otterflo-storage -- check` runs that check alone. Its integration tests use versitygw too (`apps/storage/README.md`, "Tests").

### Runner (`apps/runner`)

The runner carries out every agent run (`contracts/agent-runs.md`), the built-in agent's too. In Docker it runs in its own container, `runner`: it has the Docker socket, to start a sandbox for each run, and the API and the web app must never see the socket. cargo-watch rebuilds it when `apps/runner` or `sandbox/versions.ts` changes. `apps/runner/README.md` lists its variables; the Docker values are in `.docker/docker-compose.dev.yml`:

| Variable | Docker value |
|---|---|
| `API_INTERNAL_URL` | `http://api:4302` |
| `AGENTS_SERVICE_TOKEN` | `local-only-agents-service-token` (must match the API's) |
| `REDIS_URL` | `redis://redis:6379` |
| `RUNNER_CONSUMER` | `runner-dev`: stable, so a restart finds what it left behind |
| `DOCKER_HOST` | `unix:///var/run/docker.sock` (mounted) |
| `SANDBOX_NETWORK` | `per-run`: a network for each sandbox |
| `SANDBOX_MCP_GATEWAY` | `otterflo-mcp-gateway-1`: the gateway's container, attached to each sandbox's network |
| `SANDBOX_EGRESS` | `${SANDBOX_EGRESS:-false}`: the most a sandbox may reach |
| `SANDBOX_MCP_URL` | `http://mcp.otterflo.internal/mcp` |
| `MODEL_PROXY_HOST`, `MODEL_PROXY_PORT` | `0.0.0.0`, `4310` |
| `MODEL_PROXY_URL` | `http://models.otterflo.internal:4310` |
| `MODEL_PROXY_ANTHROPIC_URL` | `${MODEL_PROXY_ANTHROPIC_URL:-https://api.anthropic.com}`. The Claude Code smoke points it at a scripted model |
| `SANDBOX_PROVIDER` | `${SANDBOX_PROVIDER:-docker}`: `docker`, or `e2b` for sandboxes on E2B (`apps/runner/README.md`, "E2B"), with `E2B_API_KEY` in the root `.env` |
| `MODEL_PROXY_PUBLIC_URL`, `SANDBOX_MCP_PUBLIC_URL` | `${…:-}`, unset: the model proxy and the MCP gateway at public addresses, for E2B sandboxes. `apps/runner/scripts/e2b-spike.sh` sets them to temporary tunnels |
| `ALLOW_PRIVATE_SOURCES` | `true`: data sources may be on private networks, as `demo-db` is. Set it to `false` on a server many workspaces share, so a source can't point at the deployment's own databases (`contracts/data-sources.md`) |

- `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` are a development fallback, used only when a workspace has no model provider for a run's model. They cost money; leave them unset unless you want real model calls. Set them in the root `.env`, which is never committed: the runner's debug builds read it on the host, and the dev stack hands the runner's container these names.
- Without a key, a run fails at once with a message that says so. That is how the smoke test checks the pipeline.
- Tests never call a model provider. `cargo test -p otterflo-runner` runs the unit tests (also part of `make test`), with fakes for Docker, the API, storage and the models.
- Restarting the runner ends the runs it was working on: a stop (`make down`) ends them first, saving the files they changed; after a rebuild, the new process fails them with a message.

## Sandboxes

Every run works in a Docker container, made from a sandbox image (`sandbox/`) and shared by the runs of its session: a chat or a task plus its person, paused between runs (`contracts/agent-runs.md`, "Sessions"). The image is the built-in agent's, or a coding agent's (OpenCode, Claude Code, Codex). The runner tells the API which coding agents it can run: those whose image is on the machine. It checks the images every minute, so building one turns its agent on without a restart. The API starts only agents the registry marks verified (`packages/agent-registry`): Codex isn't yet, so it stays off even with its image. To try it end to end in development, set `DEV_VERIFIED_AGENTS=codex` for the API (in the root `.env`); production ignores it.

Build the OpenCode image with:

```
make sandbox-image
```

`make sandbox-image-claude-code` and `make sandbox-image-codex` build the other two. Those images install Claude Code and the Codex CLI, which come under their own licenses: build them on your own machine only, and never publish them. The OpenCode image (MIT) may be published later.

`make sandbox-image-agent` builds the built-in agent's image, `otterflo-sandbox:agent-<version>`, from `apps/agent` (`sandbox/agent.Dockerfile`, with the repository as its context), on the coding agents' base stage, which it builds first as `otterflo-sandbox:agent-base-<version>`. It speaks ACP, so the runner starts it like any coding agent (`contracts/builtin-agent.md`). It is ours, so it may be published. Without it, the built-in agent's runs fail, saying the image is not on this machine.

Every agent's version is set in `sandbox/versions.ts` (`sandbox/README.md`).

### What a sandbox can reach

Each sandbox gets an internal Docker network of its own (`SANDBOX_NETWORK=per-run`), with no route out. The runner makes it with the sandbox, and removes it with the sandbox. It attaches two containers to it, and on it the sandbox reaches these and nothing else:

| Name | What answers |
|---|---|
| `mcp.otterflo.internal` | The `mcp-gateway` container (nginx, `.docker/mcp-gateway`), attached as the host of `SANDBOX_MCP_URL`. It forwards `/mcp` with a run token (`Bearer ofr_…`) to the API's internal path, `http://api:4302/internal/mcp`, and answers `401` or `404` for anything else. The API refuses run tokens on its public `/mcp` (`403`) |
| `models.otterflo.internal:4310` | The runner's model proxy: the runner attaches its own container, as the host of `MODEL_PROXY_URL`. It takes the run's proxy token and calls the model with the workspace's real key |
| `models.otterflo.internal:4311` | The runner's git proxy (`GIT_PROXY_URL`), on the same container: a task run's repo checkouts fetch and push through it, with a token per run (`contracts/agent-runs.md`, "Git proxy") |
| `models.otterflo.internal:4313` | The runner's registry proxy (`REGISTRY_PROXY_URL`), on the same container: package managers install from npm, PyPI, crates.io, the Go module proxy and RubyGems through it, with a token per run, and reach no other host (`contracts/agent-runs.md`, "Registry proxy") |

Sandboxes never share a network, so they can't reach each other. The API, storage, Postgres, Redis, the host and the internet are out of reach.

- **Subnets.** Each network is a /28 from `SANDBOX_SUBNETS` (default `10.213.0.0/16`, 4096 networks), not from Docker's address pools, which hold only a few dozen networks. Pick another range if that one is in use on your network.
- **Internet access follows the run's `webfetch` rule.** With `SANDBOX_EGRESS=true` (for example `SANDBOX_EGRESS=true make up`), a run whose `webfetch` rule is Allowed (or whose mode allows every tool) also joins `otterflo-sandbox-egress`, a bridge network with the internet and with traffic between its containers off. Ask and Off mean no internet: a sandbox can't ask before each connection. `SANDBOX_EGRESS` stays the ceiling: without it, no sandbox gets the internet. Egress reaches the open internet, the host's network and cloud metadata addresses too, so keep it off unless runs need it (package installs, web fetches). The model provider's web search and fetch follow the same rule: the model proxy refuses them otherwise (`contracts/agent-runs.md`, "Model proxy").
- **Disk.** The image's files are read only. Every folder the sandbox can write is a tmpfs volume of its own, removed with the sandbox: the workdir (1 GiB), the agent's home (512 MiB), `/tmp` (512 MiB), `/var/tmp` (256 MiB), `/run/lock`, and the folders where the runner puts the agents' settings (`/etc/otterflo/run`, `/etc/claude-code`). So a run can't fill the host's disk. What they hold counts toward the sandbox's memory limit.
- **Leftovers.** A runner that starts again removes the sandboxes and networks it left behind, by its label, except its sessions': the next run in each session reconnects to its sandbox. A sandbox kept because its files could not be saved stays for its hour, so they can be recovered.

No model key and no MCP token for another run ever enters a sandbox. The run's MCP token does: the agent's shell can read it, and the MCP server applies the run's rules to every call made with it.

### A runner on the host

`apps/runner/README.md`, "On the host", has the settings for a runner outside Docker. Sandboxes then use the egress network and reach the host as `host.docker.internal`, so it is for development only.

### The Docker socket

The runner needs the Docker socket to start sandboxes, and the socket is root on the Docker host: whoever controls the runner controls that machine. In development that is your machine.

**Self-hosting:** run the runner, its sandboxes and the MCP gateway on a machine set aside for them, with nothing else on it that matters. Give that machine only what the runner needs: the API's internal address and Redis. Don't run the runner on the machine that holds your database or your files. A socket proxy that lets the runner call only the Docker endpoints it uses (containers, exec, archives, networks, images) is future work. Even then it would narrow the API, not make a boundary: the runner could still start any container.

### Tests with real sandboxes

They are opt-in and never call a model provider: scripted models (`sandbox/fixtures`) answer instead.

| Command | What it runs |
|---|---|
| `OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test docker` | Real sandboxes through the Docker socket: networks, disk limits, files in and out, installs through the registry proxy, and OpenCode, Claude Code and the built-in agent starting in their images (`apps/runner/README.md`, "Tests") |
| `OTTERFLO_RUNNER_DOCKER=1 cargo test -p otterflo-runner --test dep_cache -- --nocapture --test-threads=1` | Dependency caches (`contracts/agent-runs.md`, "Dependency caches"): a Node and a Rust repo whose second run starts from the cache. It reaches npm's registry. With `OTTERFLO_RUNNER_E2B=1` too, a cache template on E2B (it costs a little E2B time) |
| `SMOKE_OPENCODE=1 SMOKE_BUILTIN=1 make smoke` | OpenCode on a task and the built-in agent in a chat, against the running stack: the runner, the internal network and the MCP gateway. The scripted model runs in the `app` container |
| `SMOKE_SWARM=1 make smoke` | Agents a run starts (`contracts/agent-swarms.md`): the built-in agent leads a task, starts one agent through `start_helpers` after its card, parks while that agent works in a sandbox of its own and saves a note, and is woken by its end. The scripted model plays both (`SCRIPTED_SWARM`). Needs the built-in agent's image |
| `scripts/compose.sh -f .docker/docker-compose.cloud-models.yml up -d --wait app`, then `SMOKE_BUILTIN=1 SMOKE_CLOUD_MODELS=1 make smoke` | A run on Otterflo Cloud's models (`contracts/cloud-services.md`, "Models"): the API on the fake cloud, linked by a fake key, with no included models; the built-in agent's calls go through the runner's model proxy to a fake model gateway in the `app` container (`sandbox/fixtures/fake-model-gateway.mjs`), which takes only the run's `ofcm_` token and passes them to the scripted model; then the gateway refuses a used-up allowance and the run stops. `make up` afterwards puts the API back |
| `MODEL_PROXY_ANTHROPIC_URL=http://app:9997 make up`, then `SMOKE_CLAUDE_CODE=1 make smoke` | Claude Code on a task, with the runner's model proxy sending Anthropic calls to a scripted model in the `app` container. `make up` afterwards puts the real address back |
| `apps/runner/scripts/e2b-spike.sh` | Opt-in, costs a little E2B time (`E2B_API_KEY` in the root `.env`): the E2B templates and sandboxes, then OpenCode on a task in an E2B sandbox (`SMOKE_SANDBOX=e2b make smoke`) through temporary tunnels it closes again (`apps/runner/README.md`, "Tests") |
| `apps/runner/scripts/e2b-view.sh` | Opt-in, the same way: the workspace view and the registry proxy in a live E2B sandbox, through temporary tunnels to the storage proxy and the registry proxy (`contracts/workspace-view.md`, "Runs"; `contracts/agent-runs.md`, "Registry proxy") |
| `pnpm --filter @otterflo/agent test:image` | The built-in agent's image over ACP, started as the runner starts it (read-only, tmpfs volumes, no capabilities), against a scripted model and a fake MCP server that holds calls for approvals |

Each needs the images it runs, and skips without them. Their containers and networks are removed when they end: the smoke test's runs keep their sessions' sandboxes until its Start fresh removes them.

### Included models in development

The Docker stack includes the scripted model (`sandbox/fixtures/scripted-model.mjs`) as its included model, so onboarding's company knowledge run and first answer can be walked without a model key and without paid calls. Start the scripted model in the `app` container first:

```
docker compose -p otterflo -f .docker/docker-compose.dev.yml exec -d -T -e SCRIPTED_HOST=0.0.0.0 -e SCRIPTED_PORT=9999 -e SCRIPTED_MCP_PORT=0 app node /repo/sandbox/fixtures/scripted-model.mjs
```

It answers every run the same scripted way, at no cost, and a question in search (the ⌘K palette) with its first source's first sentence, cited (`contracts/search.md`, "Answers"). To include real models, set `INCLUDED_MODELS_PROVIDER`, `INCLUDED_MODELS_API_KEY` and `INCLUDED_MODELS` for the API (`make up` passes them through), and unset `INCLUDED_MODELS_BASE_URL`. A workspace that adds a model provider of its own stops using them.

### Auto's decision model

Auto (`contracts/model-routing.md`) picks a model for each message from the class of work it asks for: quick, writing, analysis, reasoning, design or vision. By default the built-in agent finds the class with its own heuristic (`apps/agent/src/routing/heuristic.ts`), with no model call. A deployment can give it TypeSafe's Jev instead, a decision model that speaks the System One protocol. The key is all it needs:

```
ROUTER_CLASSIFIER_KEY=<the deployment's TypeSafe key>
```

That is TypeSafe's `jev-latest`, always the newest Jev. `ROUTER_CLASSIFIER_MODEL` picks another (`jev-1.14`, `jev-1.13`), `ROUTER_CLASSIFIER_PROVIDER=openrouter` uses OpenRouter's System One endpoint with an OpenRouter key instead (its ids, such as `typesafe/jev-1.14`, work too), and `ROUTER_CLASSIFIER_BASE_URL` changes the address (`make up` passes all four through).

- **Priced per token, like every model.** Jev is in the runner's price table (`apps/runner/src/prices.rs`): $0.042 a million input tokens, text and images alike, and output free (TypeSafe's pricing, read 2026-12-10), whichever service serves it. Each call holds its input estimated from its size (its body's bytes ÷ 4, rounded up) and counts the answer's `usage.input_tokens` and `usage.output_tokens`, or the estimate when the answer reports none, against the run's budgets.
- **It never stops the API.** Settings it can't use turn the classifier off with one warning in the API's log, and Auto uses its heuristic: a provider, model or address without the key; a provider other than `typesafe` or `openrouter`; an address that isn't http(s); a model the price table doesn't have, so no call goes unpriced. `ROUTER_CLASSIFIER_CENTS_PER_CALL`, which earlier builds read, is ignored with a warning.
- The key stays in the API's environment and the runner's memory: the run's context carries it to a server runner, whose model proxy adds it to the agent's calls (`POST /systemone`), so the agent only ever holds the run's proxy token. A remote runner's runs never get it, and when it fails or answers too slowly the agent falls back to its heuristic.

### Private model endpoints

`ALLOW_PRIVATE_MODEL_ENDPOINTS` says whether model providers may sit on a private network. It is `true` unless set, so a self-hosted install can use a local model server, such as Ollama at `http://localhost:11434/v1`. The smoke test relies on it: its provider points at `127.0.0.1`.

Set it to `false` on a server that many workspaces share. Then a provider's base URL is refused when its host is, or resolves to, a private, loopback or link-local address (or another address that isn't on the public internet, IPv4 or IPv6):

- The API refuses it when the provider is saved (`400`).
- The runner's model proxy checks each call when it connects to the provider, since a host name can point somewhere else later, so a name can't point somewhere private between the check and the call. It answers the agent `403`.

The API and the runner read the same name from the root `.env`, so one value serves both.

### Otterflo Cloud and plugins in development

The Docker stack runs the API with `OTTERFLO_CLOUD=fake` and `IMAP_PLUGIN=fake` (`make up` with `OTTERFLO_CLOUD=live` reaches the real cloud), so linking (`contracts/cloud-services.md`, "Linking a self-hosted server"), the connect flow (`contracts/plugins.md`, "Connecting an account") and the agent tools work with no Otterflo Cloud and no mail server:

- **Linking:** a server admin (the oldest workspace's owners, or `SERVER_ADMIN_EMAILS`) starts a link; its address is the fake link page, `GET /v1/server/cloud/fake/link`, which links at once (`?deny=1` says no, `?error=expired` and `plan_required` too) and comes back to the server as app.otterflo.com would. Or paste any fake key, `ofck_test_<name>_<letters and digits>` (`ofck_test_dev_0001`): keys with the same `<name>` share one fake instance; `ofck_test_refused_0000` is refused.
- **Approving a service** the key lacks: `PATCH /v1/server/cloud` answers `202` with the fake's approval page, `GET /v1/server/cloud/fake/approve`, which approves at once, queues `instance.updated` and comes back through the server's `/v1/server/cloud/approve/return` as app.otterflo.com would (`?deny=1` says no).
- **Providers:** the fake lists IMAP, Notion (the first provider back in the connect service's catalog) and made-up `sample-*` providers for what Notion doesn't do: `sample-app` connects with a pasted key and has an API that writes only sometimes (`sample-app.request`: `list…` and `get…` methods only read), a post with media and a spend change; `sample-review` is in the provider's review (gray in the catalog) and `sample-off` isn't set up (left out). `OTTERFLO_CLOUD_FAKE_SEED`'s `connect` adds providers and APIs.
- **Connecting:** the fake's sign-in, `GET /v1/plugins/cloud/fake/consent/:sessionId`, connects a made-up account (`?account=hello@acme.example`), says no (`?deny=1`) or plays an organization whose admin must approve Otterflo first (`?admin=1`: the flow ends `admin_consent_required` with the admin's link), and comes back to Otterflo as Otterflo Cloud would. A key provider connects with any pasted key of 16 characters or more (`rejected` in it is refused).
- **Reconnecting:** an account the connect service marks `needs_reconnect` says why on its row and page. `engine_changed` is an account whose provider the connect service now connects another way: it asks to reconnect the provider once it's back in the catalog; `revoked`, one whose provider stopped the sign-in. `account.reconnected` (a refresh that worked again) makes it active.
- **Events** queue in the fake cloud; the events reader long-polls them in development as it would the real queue.
- **Plugin events for routines:** `POST /v1/routines/fake/plugin-events` with `{ accountId, type, item }` (`type` such as `email.received`, `item` such as `{ "from": "Riley Hayes <riley@globex.example>", "subject": "Pricing for 40 seats" }`) puts the item in the fake account's mailbox and queues its thin `provider.event`, so a routine's plugin trigger fires about a minute later (`contracts/routines.md`, "Plugin"). Signed in, as a member of the account's workspace.
- **GitHub through Otterflo Cloud:** with no `GITHUB_APP_ID`, `GITHUB_PROVIDER=auto` is the `cloud` provider, on once the server is linked with `github` on. Install on GitHub goes to the fake install page, `GET /v1/github/cloud/fake/install/:sessionId` (`?installation_id=` picks one of the fake GitHub's, `?deny=1` or `?error=installation_in_use` fail), which comes back to `GET /v1/github/setup` as Otterflo Cloud's Setup URL would. Seed the fake GitHub with `OTTERFLO_CLOUD_FAKE_SEED`'s `cloud.github` (`GITHUB_FAKE_SEED`'s shape; a repo's `gitUrl` is the upstream its git tokens give the runner).
- **Web tools:** while the server is linked with `models` on (or `make hosted`), agents get `web_search` and `web_fetch` from the fake web service, which reaches nothing (`contracts/web-tools.md`, "The fake"): made-up results on `*.acme.example` for any query (`unavailable` answers `503`), and a made-up page for any public address, or `OTTERFLO_CLOUD_FAKE_SEED`'s `cloud.web` ones. Hosts that play the failures: `blocked.acme.example`, `missing.acme.example`, `slow.acme.example`, `big-file.acme.example`, `video.acme.example`, `down.acme.example`, `huge.acme.example` (a page of 120,000 characters, cut at 50,000) and `redirect.acme.example` (ends at `10.0.0.7`, so the API drops it). With the fake, `*.example` names resolve to a public address (the example.com network's) and `private.acme.example` to `10.0.0.7`, so the address checks run offline. A search counts in the budgets at `WEB_SEARCH_PRICE_CENTS` per 10 results, a page at `WEB_FETCH_PRICE_CENTS`.
- **Built-in lookups:** on the same link, agents get each available lookup as a tool of its own from the fake lookup service (`apps/api/src/lookups/lib/fake-cloud-lookups.ts`, `contracts/lookups.md`, "The fake"), which reaches nothing: the first wave (`site_crawl`, `web_answer`, `company_lookup`, `person_lookup`, `people_search`, `company_search`, `news_search`, `company_news`) is available at its list prices and answers made-up data on `acme.example` and the sample people; the rest is "Coming soon". `OTTERFLO_CLOUD_FAKE_SEED`'s `cloud.lookups` sets `available` (more ids), `off` (paused ids) and `answers` (`{ "<id>": { …fields } }`). An input of `nothing` answers `found: false`, `unavailable` a `503`, `slow` waits 30 seconds and `pricey` a `409 price_changed`; `news_search` and `company_news` answer two pages through a cursor. Calls count in the budgets and in `lookup_usage` (Plugins › Lookups' numbers and the monthly cap). The catalog is `packages/lookups` (`@otterflo/lookups`): add a lookup there first (its README says how).
- **Models:** a workspace with no provider of its own runs on Otterflo Cloud's models only without included models (the stack's scripted included model wins otherwise); `.docker/docker-compose.cloud-models.yml` starts the API that way for the smoke test ("Tests with real sandboxes").
- **Images:** the fake's model list has its image models (`images`) and its tokens a Google address, so `generate_image` is listed for a workspace on Otterflo Cloud's models; the address goes nowhere unless `OTTERFLO_CLOUD_FAKE_SEED`'s `cloud.models.gatewayUrl` points at something. To make a real image in development, add a Google key of your own on Google's paid tier to the workspace (Settings › Models): the API calls Google itself, and nothing reaches the sandbox. The unit tests use a fake image provider (`apps/api/src/images/lib/__tests__`) and never call Google.
- **Dictation:** the fake's model list has Otterflo Cloud's dictation (`transcription`: `otterflo-dictation`), so a workspace on Otterflo Cloud's models with no engine of its own gets server dictation (`contracts/product-api.md`, "Dictation"); the address its tokens give goes nowhere unless `OTTERFLO_CLOUD_FAKE_SEED`'s `cloud.models.gatewayUrl` points at something, and a recording then fails plainly. To transcribe for real in development, add a key of your own to the workspace in Settings › Models: a speech provider's (ElevenLabs, AssemblyAI or Deepgram) or OpenAI's. The API calls the provider itself with the recording and drops it (`apps/api/src/dictation/lib/engines`). Without one, Chrome, Edge and Safari dictate with their own speech recognition, and Firefox shows no microphone. The unit tests and the e2e suite (`test/dictation.e2e-spec.ts`) use fake providers and a fake gateway, never a real one.
- **Storage:** the fake's storage credentials are made up unless `OTTERFLO_CLOUD_FAKE_SEED`'s `cloud.storage` points them at a store (the dev stack's versitygw: `{"cloud":{"storage":{"endpoint":"http://objects:7070","bucket":"otterflo-dev","region":"us-east-1","accessKeyId":"otterflo","secretAccessKey":"local-only-objects-secret"}}}`).
- **IMAP:** the form's settings lookup goes through the fake connect service while the server is linked (any domain has `imap.<domain>`; Gmail and Outlook.com take no password, and offer no sign-in instead while neither is in the catalog; `nomail.<domain>` finds nothing), else this server's own lookup, which reads real DNS. The fake mail client takes the password `correct-app-password`; `wrong`, `app-password-required`, `imap-disabled` and `too-many-attempts` fail as their names say, and the host `closed.acme.example` is unreachable.
- The fakes keep everything in memory; restarting the API forgets them (a link stored in Postgres then binds a new fake instance on its next request). Tests never call Otterflo Cloud. Neither fake runs in production.

### Contract tests with Otterflo Cloud

The fakes answer as the contracts say. The contract suite checks that the real cloud does too: the API's live clients (`CloudLink`, the `ConnectClient`, the events reader, the storage service's credentials and GitHub through Otterflo's App) against Otterflo Cloud's own services, running locally in mock mode. Every provider is the cloud's mock, GitHub the cloud's mock over its `.git-mock/`, and the model provider a fake, so nothing reaches a provider, a model or GitHub. Opt-in: `pnpm test:e2e` never runs it.

1. `make up` here (its network, `otterflo_default`, and its Postgres and Redis).
2. `make contract-up` in otterflo-cloud (its `docs/development.md`, "Contract tests with the product"): its dev stack in mock mode, joined to this network, with an empty database each time.
3. `make contract` here (`E2E_DATABASE_NAME=otterflo_api_test_<you>` for a database of your own; default `otterflo_api_contract`). It boots the API in a one-off container on this network with `OTTERFLO_CLOUD=live` pointed at `cloud.otterflo.test:4400` and `app.otterflo.test:4405`, on its own database and Redis database 15, as the e2e suites do (`apps/api/test/contract/cloud.contract-spec.ts`, `apps/api/vitest.config.contract.ts`).

The suite plays the browser: app.otterflo.com's link and approval pages through their own API (the account pages fake the product's sign-in with the code `424242`), the cloud's sign-in and install pages, and this server's returns. Its server is `http://api.otterflo.localhost:4399` to the cloud, which allows only `*.localhost` returns outside production. GitHub's owner is `globex` (the cloud's own check installs `acme`), and the suite lets the installation go at the end. `make up` in otterflo-cloud puts its dev stack back.

### Web app (`apps/web`)

| Variable | Docker value | Host value |
|---|---|---|
| `VITE_API_URL` | `http://api.otterflo.localhost:4300` | `http://localhost:4302` |
| `VITE_STORAGE_URL` | `http://storage.otterflo.localhost:4300` | `http://localhost:4303` |
| `VITE_HMR_CLIENT_PORT` | `4300` | unset |
| `VITE_DOWNLOADS_URL` | unset | unset |
| `VITE_LIVE` | `on` | unset (`on`) |
| `VITE_MAC_APP_URL` | unset | unset. Where "Get the Mac app" goes (the Help menu, Settings › Account, "Finish setting up" on Home). Unset: the latest release's DMG, `https://releases.otterflo.com/desktop/Otterflo.dmg` |
| `VITE_HELP_DOCS_URL` | unset | unset. Where Help › Docs goes. Unset: the user guide, `docs/guide`, on GitHub |

`VITE_LIVE` turns the live view on (the default: presence and editing together through storage's `/v1/live`, `contracts/live.md`, whenever it answers), `off`, or `fake`: a live server inside the tab that speaks the same messages, saves versions through storage and hears outside writes from the change feed, for trying live editing without the storage service's own. Pages keep working on versions whenever live is off or unreachable.

`VITE_DOWNLOADS_URL` is where the front end's host serves storage's `/v1/downloads/`, for files dragged out of the browser. Unset, it is `/_downloads` on the page's origin, which nginx routes. On the host values (Vite at `localhost:4301`, no nginx) dragging a file out doesn't work.

The logo at the top of every email is a picture the web app serves, `WEB_URL/brand/otterflo-email.png` (`apps/web/public`). `node apps/web/scripts/email-logo.mjs <logo.svg>` draws it again from the logo's SVG, with Google Chrome.

The app's icon for browsers and for the desktop app is drawn the same way, in every size: `node apps/desktop/scripts/icons.mjs`, after a change to one of its two SVGs ([docs/design.md](design.md), "The otter").

The values above are for local development only. Production secrets never go in the repository.

## Demo database

`demo-db` is the demo data source (`contracts/data-sources.md`): Postgres 18, like `postgres`, with Larkspur Analytics, an invented B2B SaaS company. Every name, company, address, email and number in it is made up. It holds about 750 rows: 30 accounts, 120 contacts with emails and phones, subscriptions, 180 invoices, support tickets and product events.

- **Reach.** It publishes no port. The runner reaches it as `demo-db:5432` on the stack's network; sandboxes, each on a network of its own, can't. For a shell: `docker compose -p otterflo -f .docker/docker-compose.dev.yml exec demo-db psql -U demo_admin larkspur`.
- **Seed.** Its disk is a tmpfs, so it is seeded from `.docker/demo-db/*.sql` each time it starts: `00-schema.sql`, `10-seed.sql` (rows from arithmetic on the row number, so the same every time), `20-otterflo-setup.sql` and `30-roles.sql`. Start or reseed it alone with `docker compose -p otterflo -f .docker/docker-compose.dev.yml up -d --force-recreate demo-db`.
- **Roles.** `otterflo_reader` (password `local-only-demo-reader`) is the demo source's role: it reads nothing itself, and the runner switches to an audience's role, `otterflo_support`, `otterflo_finance` or `otterflo_default`, to read its masked views. That is masking layer (a), under the runner's column check (b). `demo_readonly` is a plain read-only role on the tables, for a source with the column check alone; `demo_writer` can change `accounts`, so the connection test has a login to warn about (a login that can write is allowed: every query still runs read-only). The passwords are local only.
- **The rules** are in `.docker/demo-db/demo-source.json`: the source's settings, its two audiences (Support for the team Customer success, Finance for Finance) and each column's levels. `20-otterflo-setup.sql` is the API's setup script for them; after changing the rules, write it again with `cd apps/api && node --import @swc-node/register/esm-register ../../.docker/demo-db/generate-setup.mjs`.
- **Add it to a workspace:** `OTTERFLO_EMAIL=… OTTERFLO_PASSWORD=… node .docker/demo-db/add-demo-source.mjs`, signed in as an owner or admin: an API key can't set what people see of a database. It works in the workspace you made or joined last (`OTTERFLO_WORKSPACE`, a workspace's address, names another), makes the team folders Customer data, Customer success and Finance when it has none by those names, adds the source in Customer data with its audiences and rules, and tests it. Put people in those teams to see one query visible, masked or refused. `OTTERFLO_API_URL` defaults to `http://api.otterflo.localhost:4300`, and `OTTERFLO_WEB_URL` to `http://app.otterflo.localhost:4300`.
- **Tests.** The runner's connector tests read it, opt-in: `docker compose -p otterflo -f .docker/docker-compose.dev.yml exec -T -e OTTERFLO_SOURCES_PG=1 storage cargo test -p otterflo-runner --test sources_postgres`. The API's `test/sources.e2e-spec.ts` reads it through a source worker it starts in the `runner` container (`otterflo-runner sources --until-stdin-closes`, on the suites' Redis database), and is skipped, saying why, without `demo-db` or the runner.

## Renderer

`renderer` (`apps/renderer`) draws design artboards with headless Chromium, for `design_screenshot` and the PNG, JPEG, PDF and slides exports (`contracts/design.md`, "Screenshots and export"), and prints the PDFs `convert_document` makes (`contracts/documents.md`, "The renderer's paged PDFs"). It runs `playwright-core` 1.65.1 in Playwright's image `mcr.microsoft.com/playwright:v1.65.1-noble`, whose browser matches it: change both together (`apps/renderer/package.json` and the `PLAYWRIGHT_VERSION` in its Dockerfile).

- **Reach.** It is on the compose network `renderer` (`internal: true`), with the `app` container and nothing else, so it has no way out. It publishes no port and nginx has no route to it. The API reaches it at `RENDERER_URL`.
- **Its key.** The API signs each call with a short-lived token, keyed by BLAKE3 `derive_key("otterflo-design-renderer 2026-11-25 render calls", STORAGE_SERVICE_TOKEN)`, the way download links derive theirs. The renderer gets that key as `RENDERER_KEY` (64 hex characters) and never the service token. For another token: `printf %s "$STORAGE_SERVICE_TOKEN" | docker run --rm -i otterflo-renderer:local node dist/derive-key.js`.
- **What it does with a call.** JavaScript is off, every request the page makes is refused except the call's own assets and fonts (served from memory under `https://design.invalid/`), and it sanitizes each artboard again. A new browser context per call, 30 s a call, 4 at once and 32 waiting, then `503`; a body of at most 64 MiB. The container is read-only with a tmpfs `/tmp`, no capabilities, 2 GiB of memory, and Chromium gets none of the service's environment.
- **Changing it.** The dev stack builds the image; after changing `apps/renderer` or `packages/design`: `docker compose -p otterflo -f .docker/docker-compose.dev.yml up -d --build renderer`.
- **Tests.** `pnpm --filter @otterflo/renderer test` runs the unit tests with a fake browser. `OTTERFLO_RENDERER_DOCKER=1 pnpm --filter @otterflo/renderer test:docker` builds the image and draws with real Chromium: PNG, JPEG, PDF page sizes, one element, `maxSide`, the key, and that a page reaches nothing outside the call. The API's `test/design-data-export.e2e-spec.ts` uses a fake renderer that checks the API's tokens.

## A remote runner

The compose profile `remote-runner` runs the runner in remote mode (`contracts/remote-runners.md`), as a customer would on their own machine: it dials out to `http://api.otterflo.localhost:4300` through the host's nginx with a runner token, gets no `AGENTS_SERVICE_TOKEN` and no Redis, and is the only container on its sandboxes' networks. Its model calls go to `OPENAI_COMPATIBLE_URL`, which defaults to an address nothing listens on (`REMOTE_RUNNER_MODEL_URL` sets another), so its runs never cost money. Its data folder is the volume `remote-runner-data`.

1. A runner token, with an owner's or admin's API key (`ofk_…`) for workspace `$WS`:

   ```
   curl -sS -X POST http://api.otterflo.localhost:4300/v1/workspaces/$WS/runners -H "authorization: Bearer $OTTERFLO_API_KEY" -H 'content-type: application/json' -d '{"name":"Dev box"}'
   ```

   The answer's `token` (`ofrn_…`) is shown this once.
2. Start it with the token, and check that it is online:

   ```
   OTTERFLO_RUNNER_TOKEN=ofrn_… docker compose -p otterflo -f .docker/docker-compose.dev.yml --profile remote-runner up -d remote-runner
   curl -sS http://api.otterflo.localhost:4300/v1/workspaces/$WS/runners -H "authorization: Bearer $OTTERFLO_API_KEY"
   ```

3. A task run on it: `POST /v1/tasks/<task id>/runs?workspaceId=$WS` with `{"agent":"otterflo","model":{"provider":"openai-compatible","id":"local-model"},"where":"runner:<runner id>"}`. It needs the built-in agent's image (`make sandbox-image-agent`); against the default model address it ends with `run.failed`.
4. demo-db through it: add a source with `"runnerId":"<runner id>"` and no `connection`, then give the runner its settings, which never reach the API:

   ```
   echo '{"sources":{"<source id>":{"host":"demo-db","port":5432,"database":"larkspur","user":"otterflo_reader","password":"local-only-demo-reader","sslMode":"disable"}}}' \
     | docker compose -p otterflo -f .docker/docker-compose.dev.yml exec -T remote-runner sh -c 'cat > /var/lib/otterflo-runner/sources.json'
   ```

   Test and query the source as usual; set its audiences and rules as "Demo database" says.
5. Stop it when done: `docker compose -p otterflo -f .docker/docker-compose.dev.yml --profile remote-runner stop remote-runner`. Revoking the runner (`DELETE /v1/runners/<runner id>`) ends its runs and makes it exit.

`apps/api/test/remote-runners.e2e-spec.ts` plays the runner over HTTP, and its last block starts `otterflo-runner remote` in the `runner` container against demo-db (skipped, saying why, without them).

A person's own Mac (`contracts/remote-runners.md`, "A person's Mac") is a runner token for one person, made by the desktop app when they turn on Run my tasks on this Mac; it needs no compose profile. `apps/api/test/mac-runs.e2e-spec.ts` plays the app on a Mac over HTTP, and the desktop app's `tests/mac_runs_live.rs` runs a task on it against `make up` with a scripted Claude Code ("The desktop app").

## The desktop app

The Otterflo app for macOS (`apps/desktop`, `contracts/desktop.md`) is the one part that builds and runs on the host Mac, not in Docker: it is a Mac app, signed with the Mac's keys, with a File Provider extension. The same app builds for Windows and Linux on those systems (`apps/desktop/README.md`, "Windows and Linux"), and CI tests it there on every pull request. It needs Xcode, the Rust toolchain in `rust-toolchain.toml` and the Node and pnpm above. Its Rust code is a cargo workspace of its own (`apps/desktop/src-tauri`, with `apps/desktop/hook`), outside the repository's, so `make test` in Docker never builds it.

| What | Command, in `apps/desktop` |
|---|---|
| A debug app, `src-tauri/target/debug/bundle/macos/Otterflo.app` | `pnpm tauri:build:debug` |
| A release build | `pnpm tauri:build` |
| Unit tests (the app and the hook helper), a workspace folder against the dev stack (`src-tauri/tests/folder_live.rs`), and a task run on this Mac with a scripted Claude Code (`src-tauri/tests/mac_runs_live.rs`, which needs `node`). The live ones say so and pass without `make up` | `cargo test --workspace --manifest-path src-tauri/Cargo.toml` |
| Lints | `cargo clippy --workspace --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings` |
| The drive extension's Swift logic | `cd macos/OtterfloDriveKit && swift test` |
| The drive extension compiles, unsigned (no signing identity needed) | `bash ../../crates/otterflo-sync/scripts/swift-bindings.sh`, then in `macos`: `xcodebuild -project OtterfloDrive.xcodeproj -scheme OtterfloDrive -configuration Debug -derivedDataPath build/DerivedData CODE_SIGNING_ALLOWED=NO CODE_SIGN_IDENTITY="" build` (its output goes to `macos/build`, which git ignores; the scheme, not `-target`, so Xcode builds the `OtterfloDriveKit` package first) |

- **Which Otterflo.** The windows load the web app from its address, and the app calls the API at `api.` beside it: `OTTERFLO_WEB_URL` and `OTTERFLO_API_URL`, read when the app starts or, failing that, when it is built. Debug builds default to the dev stack (`http://app.otterflo.localhost:4300`), release builds to `https://app.otterflo.com`. The web app isn't bundled; whatever serves it must be built for the same API (`VITE_API_URL`, `VITE_STORAGE_URL`). App Transport Security allows plain HTTP to `*.otterflo.localhost` only (`src-tauri/Info.plist`).
- **Signing.** Builds sign with the one identity `macos/scripts/signing-identity.sh` allows: the SHA-1 in `macos/Signing.local.xcconfig` (`OTTERFLO_SIGNING_IDENTITY`), whose certificate must belong to `DEVELOPMENT_TEAM`. Never a name such as "Apple Development": a Mac can hold several teams' identities. Without a team, the app is signed to run locally, accounts go in the login keychain, and the drive extension can't load (`contracts/desktop.md`, "Signing the app").
- **Signing in** goes through the browser and comes back on `otterflo://signed-in`, so it needs the bundled app, registered with Launch Services (opening it once does that; `lsregister -f <app>` does it without opening).
- **Logs** go to the terminal and to a file, `~/Library/Logs/Otterflo/otterflo.log` on a Mac (Help › Show Log shows it in Finder), `%LOCALAPPDATA%\com.otterflo.desktop\logs` on Windows and `~/.local/state/com.otterflo.desktop/logs` on Linux: 2 MB a file, four files kept, each line scrubbed of passwords and tokens (`src-tauri/src/logs.rs`). Repo folders' clone, link and pull failures are there at `warn`, with the drive's or folder's id, the mount, the repo and git's line. For more, run `Otterflo.app/Contents/MacOS/otterflo-desktop` from a terminal with `OTTERFLO_LOG=info,otterflo_desktop=debug`. Debug builds also log the pages' errors and every bridge call.
- **Debug builds only:**

| Variable | What |
|---|---|
| `OTTERFLO_OPEN_WITH=<program>` | Opens links (the sign-in page) with that program instead of the default browser, which may hold your own session. Tests capture the sign-in address this way and open it in a browser of their own |
| `OTTERFLO_DRIVES=folders` | Drives as plain folders under `~/Otterflo`, without the File Provider extension |
| `OTTERFLO_OPEN_MENU_BAR=1` | Opens the menu bar extra's panel once, a few seconds after start, the way a click does |
| `OTTERFLO_CLAUDE_ACP=<program>` | Starts that program, which must speak ACP, instead of Claude Code's adapter for a run sent to this Mac ("Run my tasks on this Mac"). The live check uses a scripted one, so no run calls a model or uses your Claude login |
| `OTTERFLO_CODEX_ACP=<program>`, `OTTERFLO_ANTIGRAVITY_ACP=<program>` | The same for Codex's adapter, and instead of Antigravity's `agy` (started with `agy`'s arguments, `acp --gemini-dir …`): no run uses your ChatGPT or Google login |
| `OTTERFLO_UPDATE_FEED=<url>`, `OTTERFLO_UPDATE_PUBKEY=<key>` | Look for updates at that feed, checked with that public key (else the one in `tauri.conf.json`). Without a feed, debug builds never look, so a development build never replaces itself with a release. Release builds ignore both |

- **Releases.** `macos/scripts/release.sh <version> <out dir>` builds, signs with the Developer ID, notarizes and packs a release; `scripts/release-feed.sh` signs its update with the update key and writes the feed. `--unsigned` skips Apple's parts, to try it on any Mac. Otterflo's own releases build in public (`.github/workflows/desktop-release.yml`, with build provenance) and are signed for updates in Otterflo Cloud (`apps/desktop/macos/README.md`, "Releases").

- **Claude Code.** The app runs `claude --version`, `claude auth status` (it keeps only the email and the plan) and `claude mcp add|remove`. For a task or chat run the person sends to this Mac, it also starts `claude-agent-acp` (Claude Code's ACP adapter: the person's own on `PATH`, else the one Install put in the app's data folder, `claude-agent-acp`, with `npm ci` from `sandbox/claude-code/`; `contracts/desktop.md`, "Installing the adapter") with `CLAUDE_CODE_EXECUTABLE` naming their own `claude` and `CLAUDE_CODE_ENTRYPOINT=otterflo`, without a parent Claude Code session's variables, so it runs on their own Claude plan. To try Install again, delete that folder. To try Run my tasks on this Mac without your Claude login, use a debug build with `OTTERFLO_CLAUDE_ACP` (above). To try Connect without touching your own Claude Code, start the app with `CLAUDE_CONFIG_DIR` set to an empty folder: `claude mcp …` and the hook's `settings.json` then go there, and `CLAUDE_CONFIG_DIR=<that folder> claude mcp list`, run in the drive's folder, shows the connection.
- **Antigravity.** Turning it on and pressing Install downloads Google's `agy` 1.5.14 (about 86 MB, pinned in `src/antigravity/pin.json`, checked by size, SHA-512 and SHA-256) into the app's data folder, `antigravity/versions/`; Sign in runs it with `acp --login` in a profile of the app's own per account (`antigravity/profiles/`), where `agy` keeps its Google sign-in (`contracts/desktop.md`, "Antigravity"). To try Install again, delete `antigravity/versions/` (it is read-only: `chmod -R u+w` first). To try it without your Google account, use a debug build with `OTTERFLO_ANTIGRAVITY_ACP` (above). Its tests use a stand-in `agy` and a local server, never Google. Raising the pin: a release at least 7 days old, its `version`, `url` and `sha512` from Google's manifest while it is the current one (`https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/darwin_arm64.json` and `darwin_amd64.json`), the size and SHA-256 from the download; before going past 1.5.15, check two accounts each keep their own sign-in (1.5.16 changed how `agy` keeps one over SSH).
- **The microphone.** Dictation records in the web view (`getUserMedia`). The web app's own pages may record without the web view's prompt, and nothing else may (`src/windows.rs`, `permission`); macOS asks once for the app, with `NSMicrophoneUsageDescription` (`macos/Config/App-Info.plist`), and the hardened runtime needs `com.apple.security.device.audio-input` (`macos/Config/App.entitlements`, and the local signature's in `macos/scripts/build-extension.sh`). To see the prompt again, `tccutil reset Microphone com.otterflo.desktop`. WebKit offers `getUserMedia` only to a secure context, so a build against the dev stack's plain-HTTP `app.otterflo.localhost` may have no microphone; try dictation in a release build against HTTPS, or in a browser.
- **MCP servers on this computer** (`src-tauri/src/local_servers`, `src-tauri/src/agent_files/local.rs`): the person's own, kept per account and workspace in `local-mcp.json` in the app's data folder, with values marked secret in the keychain under `com.otterflo.desktop.local-mcp` (one item per server). Each one that is on is one more entry in the root's pointer files, starting `otterflo-mcp … --local <serverId>`: the helper asks the app over `mcp.sock` how to start it (program, arguments, environment with the secrets and the login shell's `PATH`) and becomes it, so no file holds a command line or a secret. The workspace's `allowLocal` (`GET /v1/workspaces/:id/plugin-policy`, allowed when the route isn't there) is read at most once a minute; while it's off the entries go and the helper is refused. Test starts the server and lists its tools over stdio. Their tests use temporary folders and an in-memory keychain, never your own agents' settings; the web pages are `apps/web/src/features/plugins/custom/local`.
- **The web pages** for the app (`apps/web/src/features/desktop`) run in the dev server like the rest of the web app, and show only when `window.otterfloDesktop` is there.
- **Workspace folders** (`contracts/desktop.md`, "Workspace folder") sync in the app itself, not in the drive extension: the app links the sync engine (`crates/otterflo-sync`, a path dependency, so its Rust dependencies are in the app's `Cargo.lock` too, at the versions the repository's lock has). Their repo folders are cloned with your own `git`: to try them without touching your own setup, give the app a `GIT_CONFIG_GLOBAL` of its own. Try a workspace folder in a temporary folder, never in a project you work in.

## Webhooks

Routines can be fired by a webhook: `POST /v1/hooks/:hookId` on the API's host (`contracts/routines.md`, "Webhook"). It is the one public route that takes requests from outside any session, so each layer lets it through on purpose:

- **The API.** The route is `@Public()`: no session or API key, only its HMAC signature (`Otterflo-Signature`). `configureApp` (`apps/api/src/app.setup.ts`) reads its body raw, whatever its content type, before any other parser, so the signature covers exactly the bytes sent; more than 256 KB answers `413`.
- **nginx.** `.docker/nginx/default.conf` sends `location /v1/hooks/` on `api.otterflo.localhost` to the API with `client_max_body_size 256k`, so a big body is cut off before it reaches the API. A production proxy must do the same: route `/v1/hooks/` with no auth in front of it, keep the body and its `Content-Type` as they are (no rewriting, no decompressing), pass `Otterflo-Signature` on, and cap the body at 256 KB. Try it locally with `curl -X POST http://api.otterflo.localhost:4300/v1/hooks/<hookId> -H 'content-type: application/json' -H "otterflo-signature: t=$(date +%s),v1=<hex>" -d '{}'`.
- **GitHub's webhooks** come to `POST /v1/github/webhooks` the same way: `@Public()`, signed (`X-Hub-Signature-256`), read raw by `configureApp`, at most 25 MB (`contracts/github.md`, "Webhooks"). In development they need a tunnel from GitHub; the e2e suite signs its own with the fake provider (`GITHUB_PROVIDER=fake`).
- **Sign-in returns** are public browser GETs: `GET /v1/plugins/connect/return/:state` (back from a provider's sign-in through Otterflo Cloud) and `GET /v1/server/cloud/link/return` (back from linking the server on app.otterflo.com). A production proxy routes `/v1/plugins/connect/return/` and `/v1/server/cloud/link/return` to the API as plain GETs. Otterflo Cloud's events need no route: the API reads them with an outbound long poll.
- **The scheduler.** Every API instance runs the routines' scheduler every 15 seconds and reads `otterflo:changes` with the group `api-routines`; they share the work through Postgres (`FOR UPDATE SKIP LOCKED`) and Redis, so add instances freely.

## Data retention

The API deletes what the Privacy Policy says it keeps for a limited time (`contracts/product-api.md`, "Data retention"; `apps/api/src/retention`):

- **Sign-in sessions** within 90 days after they end (expire). Signing out deletes one at once.
- **Company lookups' email address and client address** within 30 days after the lookup: cleared on a lookup a workspace was made from, and any other lookup deleted.
- **Plugin actions** (what an agent did with an app account, in a line: `contracts/plugins.md`, "Actions") 90 days after the call.
- **Agents' asks for plugins and members' requests to an admin** (`contracts/plugins.md`, "Agents asked for", "Asking an admin") 90 days after they were last made.

The sweep takes what is a day short of each limit (89, 29 and 89 days), since it runs once a day.

Every API instance checks each hour, starting a minute after it starts, and the one that takes the Redis lock `otterflo:retention:daily` sweeps; the lock lasts 23 hours, so one sweep runs a day. To sweep now in development, delete the lock (`docker compose -p otterflo -f .docker/docker-compose.dev.yml exec redis redis-cli del otterflo:retention:daily`) and wait for the next hourly check, or restart the API. The e2e suite `test/retention.e2e-spec.ts` calls the sweep directly.

Google's and Microsoft's sign-in tokens are stored encrypted with `BETTER_AUTH_SECRET` (`contracts/product-api.md`, "Auth"). Keep that secret the same between restarts and machines that share a database: a new one makes the stored tokens unreadable. Nothing needs them, and sign-in works on, but to change it, use `BETTER_AUTH_SECRETS` (Better Auth's key rotation).

## Database

One Postgres database, two owners:

| Schema | Owner | Migrations |
|---|---|---|
| `public` | Product API (Better Auth tables and TypeORM entities) | `apps/api/src/database/migrations` |
| `storage` | Storage service | `apps/storage/migrations` (sqlx) |

The runner keeps its records in Redis, not Postgres. Migration `1795370000203` drops the `agents` schema the TypeScript worker used to keep.

**The frozen version.** v0.33.3 (`FROZEN_TAG` in `.github/workflows/frozen-database.yml`) has to keep running on a database a newer version migrated, so that going back to it is a deploy and nothing else. So migrations only add: new tables, columns that may be null or have a default, indexes. `apps/api/src/database/lib/__tests__/additions-only.spec.ts` reads them and says what it refuses and why, and `scripts/frozen-database.sh` runs that version's own end-to-end suite on the new database.

**Health and readiness.** `GET /health` says the process answers and touches nothing else. `GET /ready` says it can serve: `200` `{ status: "ready", checks: { database, migrations, auth, redis, storage }, pendingMigrations }`, each check `ok`, or `503` with the same body and the failing ones `failing`. `migrations` fails while any migration of this build isn't applied (one a newer release ran doesn't count), `auth` while Better Auth's schema check fails (below), `storage` while the storage service's `/health` doesn't answer. Each check gives up after 2 seconds; answers are reused for a second; why a check failed is logged, never sent. Blue/green deploys start traffic on a new color once its `/ready` answers `200`.

**The host's command.** `src/cli.ts` (`node dist/cli.js` in the API and migrate images; `pnpm --filter @otterflo/api cli` here) suspends and resumes a workspace from the database alone, for when the web app or sign-in is down (`contracts/product-api.md`, "Suspended workspaces"). It reads `DATABASE_URL` and the IAM settings, nothing else; the running API applies a suspension within 30 seconds.

**Migrate before a new API starts, in development and in hosting.** Better Auth 1.7 checks its whole schema on every request: while any table of its plugins is missing (the OAuth server's, `contracts/agents-anywhere.md`, "Built (stream 1)", among them), it refuses every `/api/auth` call ("Database schema mismatch"), so sign-in, sign-up and sessions all fail. It remembers a failed check, so an API started before the migration ran needs a restart after it.

Neither service queries the other's schema. They talk through the contracts in `contracts/`.

## Code layout

### Product API (`apps/api/src`)

Each module is a folder with `<name>.module.ts` at its root. Inside it, one folder per kind of file, made only when the module has that kind:

| Folder | What goes in it |
|---|---|
| `controllers/` | `*.controller.ts` |
| `services/` | Anything `@Injectable()` that isn't a guard, interceptor or filter: services, consumers, factories and clients. A file that exports an injectable and plain helpers goes here too |
| `entities/` | `*.entity.ts`. The TypeORM CLI finds them with `src/**/*.entity.{ts,js}` |
| `dto/` | `*.dto.ts`: every request and response class, never one inside a controller file |
| `guards/`, `decorators/`, `interceptors/`, `filters/` | As needed |
| `lib/` | Plain TypeScript with no Nest decorators: helpers, parsers, constants and types |

For example:

```
src/users/
  users.module.ts
  controllers/me.controller.ts
  services/users.service.ts
  dto/me.dto.ts
  entities/user.entity.ts
```

- `src/common/` follows the same layout.
- `main.ts`, `app.module.ts`, `app.setup.ts` and `openapi.ts` stay at the top of `src/`.
- `src/database/` keeps `data-source.ts` and `migrations/` in place: the CLI's globs are relative to `data-source.ts`. Never rename a migration.
- Imports are relative and end in `.js`. There are no path aliases.

### Shared packages (`packages/`)

`@otterflo/design` (`packages/design`, `contracts/design.md`) is the core of Design: the artboard sanitizer, parser and serializer, `applyOps`, the manifest, the brand kit and templates. Both sides use it, each its own way:

- **The API** (Node, `nest build`) imports its build, `packages/design/dist`, through the package's `exports`. Build it with `pnpm --filter @otterflo/design build`, or keep it built with `pnpm --filter @otterflo/design dev`. `pnpm turbo run check-types`, `test` and `dev` build it first; `pnpm --filter @otterflo/api …` alone doesn't, so build it once after a checkout.
- **The web app** (Vite, its type checks and its tests) reads its source, `packages/design/src/index.ts`, through an alias in `vite.config.ts`, `vitest.config.ts` and `tsconfig.json`: a change shows without a build.
- **In Docker** the `deps` service builds it before the app starts, and the `app` container's `design` process (`tsc --watch`, under pm2) rebuilds it on change. The API loads the new build when it restarts: `make restart` if a change to the API itself hasn't restarted it already.
- Its tests use vitest (`*.test.ts`): `pnpm --filter @otterflo/design test`.

`@otterflo/net-policy` (`packages/net-policy`, MIT) holds the addresses and host names off the public internet (`blocked.json`): the API's private-network checks (model endpoints, web_fetch, mail hosts, the company lookup) and the web app's hint for a database host import it, plain JavaScript with no build (the web app through an alias, as for `step-names`), and the runner reads `blocked.json` as it builds (`apps/runner/src/endpoints.rs`). The runner's, the API's and the web app's tests all read its `cases.json`: change a rule there, and add cases for it.

`packages/agent-registry/tools.json` is the API's tool catalog as the runner and the Mac app read it as they build: each tool's default rule, agents' names for their own tools, the arguments that name files, the size limits and the media types. The API's test `src/tool-rules/lib/__tests__/tools-file.spec.ts` writes it, and fails when it is out of date: after a change to the catalog (`tool-catalog.ts`, `tool-names.ts`) or those tables, `pnpm --filter @otterflo/api exec vitest run src/tool-rules --update` writes it again.

Two file or folder names, or two paths, compare by the storage service's name key: `crates/otterflo-names` (MIT) in Rust and the API's `src/common/lib/name-key.ts`, whose tests both read `crates/otterflo-names/cases.json`. Use them wherever names are compared, never a fold of your own.
`@otterflo/policy` (`packages/policy`) is what Otterflo keeps out of what agents send: a tool call's input as cards show and store it, secrets removed and at most 64 KiB, and text shaped like an Anthropic credential. Plain JavaScript with types, so the API and the built-in agent import it without a build. `crates/otterflo-policy` is the same rules in Rust, for the runner and the Mac app. Its README is the rule, and `packages/policy/cases` pins it: both languages' tests read those cases, so a change to a rule changes both implementations and the cases together.

`@otterflo/diff` (`packages/diff`, MIT) is what a change looks like (`contracts/git-changes.md`, "Shapes"): the diff types the API builds and the web app draws, git's patch text read into them, and which files a diff shows collapsed (`generated-files.json`, which the runner embeds as it builds). Plain JavaScript with types and no build: the API and the web app depend on it as a workspace package. Its tests and the runner's read the same cases (`packages/diff/cases`).

`@otterflo/pcb` (`packages/pcb`, MIT) is circuit boards in Design: the circuit API `circuit.js` is written against, the footprint library, `layout.json`, the compiled board, ERC and DRC, the autorouter, the fab files and the `otterflo-pcb` CLI ([its README](../packages/pcb/README.md)). Plain TypeScript with no dependencies. Its runtime (`@otterflo/pcb/runtime`) runs a design's `circuit.js` inside the design's sandbox in the browser, and the CLI runs it in agents' sandboxes, never in the app's origin or on a server; `@otterflo/pcb/starter` is a new PCB's files. `pnpm --filter @otterflo/pcb build` writes the library to `dist/` and bundles the CLI into one file, `dist/cli.js`, with the README beside it; its tests: `pnpm --filter @otterflo/pcb test`.

`@otterflo/model-prices` (`packages/model-prices`, MIT) is every model price Otterflo counts with, in one file, `prices.json`, and its README says how to add a model. The model proxy crate reads it when it compiles (its build script checks it), the runner prices with it, and the API imports the package: plain JavaScript and types, no build step. `cases.json` pins the arithmetic: the crate's tests and the API's run the same cases. In Docker the runner restarts when `prices.json` changes, and the API when it restarts.

`@otterflo/cad` (`packages/cad`, MIT) is CAD models in Design: the modeling API `model.js` is written against, the runtime that builds it, the checks, the STL, 3MF and GLB exports, the starter and the `otterflo-cad` CLI with its software renderer ([its README](../packages/cad/README.md)). Its runtime (`@otterflo/cad/runtime`) runs a design's `model.js` inside the design's sandbox in the browser, with the geometry kernel's WebAssembly handed in as bytes (`assets[KERNEL_WASM]`), and the CLI runs it in agents' sandboxes, never in the app's origin or on a server. The web app and its tests read its source. The API imports `@otterflo/cad/starter`, a new model's files, from its build, without the kernel. `pnpm --filter @otterflo/cad build` writes `dist/`: the CLI in one file, `dist/cli.js`, with the kernel's `.wasm`, the README and the third-party licenses beside it, and `dist/starter.js`; its tests: `pnpm --filter @otterflo/cad test`.

### Tests

- A unit test goes in a `__tests__` folder inside the folder that holds the file it tests, in every TypeScript app and package. `apps/api/src/tasks/lib/__tests__/rank.spec.ts` tests `apps/api/src/tasks/lib/rank.ts`.
- Test files are named `*.spec.ts` in `apps/api` and `apps/agent`, and `*.test.ts` in `apps/web`.
- Suites that start the app or need running services stay in their app's `test/` folder: the API's end-to-end suites (`apps/api/test`), its contract suite against Otterflo Cloud (`apps/api/test/contract`, `*.contract-spec.ts`) and the built-in agent's image test (`apps/agent/test`). Rust's integration tests, such as the runner's real-Docker tests, are in each crate's `tests/` folder.
- Tests read no settings file: the API's loader (`src/config/lib/env-files.ts`) skips the root `.env` and `apps/api/.env` under Vitest and with `NODE_ENV=test`, so a run sees only what its suite sets (`test/setup/test-app.ts`) and what you pass in. Run the e2e suites in the `app` container with only their own settings too, since that container carries the dev stack's included model, which changes what a run start answers: `docker exec -w /repo/apps/api otterflo-app-1 sh -c 'env -i PATH="$PATH" HOME="$HOME" E2E_ADMIN_DATABASE_URL=postgres://otterflo:otterflo@postgres:5432/postgres E2E_DATABASE_NAME=otterflo_api_test_<you> E2E_REDIS_URL=redis://redis:6379/<n> npx vitest run --config ./vitest.config.e2e.ts'`.
- Each e2e suite file runs on its own database, a copy of the migrated `E2E_DATABASE_NAME` made before the file starts (`<name>__file_<n>`, dropped when the run ends), and on an emptied Redis database, so nothing one file leaves reaches another (`test/setup/file-state.ts`). A suite whose answers depend on the day (a day's spend) fixes the clock for itself with `vi.useFakeTimers({ toFake: ['Date'] })`. Wait for a condition (`eventually`), never for a time.
- Builds leave tests out.
- Rust keeps cargo's conventions: unit tests in a `#[cfg(test)]` module in the file they test, integration tests in the crate's `tests/` folder.

## Rules for this repository

- This repository will be public. Never commit secrets, real customer names or internal business notes. Sample data uses invented names.
- Write American English in code, comments, docs and UI text (color, license, center, summarize, canceled, gray). `make spelling` checks every tracked file, and `make test` runs it first. A line that must keep a British word, such as an alias for what people type, says `spelling: allow`.
- Format only the files you changed. Never run a formatter across the whole repository.
- Install packages through `scripts/pnpm-locked.sh` when more than one person or agent is working at once. It holds a lock so installs never race on the lockfile.
- New package versions wait 7 days before they come in ("Package age").
- When the dev server runs in Docker, create a new file before adding the import that uses it. Docker on macOS can miss "file created" events, and the dev server then caches "module not found".
