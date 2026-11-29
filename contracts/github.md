# GitHub

**Status: backend built 2026-11-27 (stream S3), with the `direct` and `fake` providers; nothing here is on until a provider is set up. The `cloud` provider, Otterflo Cloud's GitHub App and git proxy, replaced the `primaryapi` placeholder and is built 2026-11-28 (stream OF-2), with `GITHUB_PROVIDER=auto` as the default: `contracts/cloud-services.md`, "GitHub" and "As built (OF-2)"; "Providers" below. Otterflo Cloud's GitHub service and git proxy are built 2026-11-28 too (`otterflo-cloud`, stream CS4), and the `cloud` provider and its fake are checked against them: "As built (Otterflo Cloud, 2026-11-28)" below. Screens W113–W115 built 2026-11-27 (stream UI-GH), and the reads they need (stream S3b): "Reads".** The architecture is in `docs/architecture.md`, "Mounted tools". Runs, approvals and rule keys are in `contracts/agent-runs.md` ("Git proxy"); GitHub triggers for routines in `contracts/routines.md`.

**GitHub is a plugin** (2026-11-28, `contracts/plugins.md`): the link is listed with every other plugin in `GET /v1/workspaces/:id/plugins` (`kind: "github"`), its screens are under Settings › Plugins (was Settings › Connections), and its routes moved under `/v1/workspaces/:id/plugins/github`, `/v1/workspaces/:id/plugins/repos` and `/v1/plugins/repos/:mountId`, with no aliases ("REST"). Bodies and answers didn't change. **Unchanged, because GitHub has them registered:** `GET /v1/github/setup` (the App's Setup URL and Callback URL) and `POST /v1/github/webhooks` (its webhook URL); also `GET /v1/tasks/:taskId/pull-requests` and the runner's `/internal/runs/:runId/github/*`.

A team connects GitHub once. Each repo is **mounted at a real path** in the workspace tree: `acme/app` can live at `/Engineering/projects/acme/app`. A task run whose folder holds a repo gets a git checkout at that same path inside `/workspace`, on a branch of its own. Its work leaves as commits, a push and a pull request.

The rules above everything else:

- **The GitHub token never enters the sandbox.** The sandbox fetches and pushes through the runner's git proxy with a token for its run; the runner adds the provider's short-lived header on the way out.
- **Git owns the files inside a repo folder; Otterflo owns the rest.** Otterflo's file tools never write inside a repo folder, and a run never saves files there as versions.
- **Every push follows the rule `git_push`:** Ask by default, never opened by Accept edits (`contracts/agent-runs.md`, "Git proxy"), and always to the run's own branch only.

## Providers

Everything that talks to GitHub for Otterflo goes through one **provider** (`GithubProvider`, `apps/api/src/github/lib/github-provider.ts`), chosen by `GITHUB_PROVIDER`. Three seams go through it:

| Seam | What | `direct` | `cloud` (built 2026-11-28) |
|---|---|---|---|
| (a) Git upstream | Where the runner's git proxy and mirror fetch from and push to, and the one `Authorization` header it adds (`gitUpstream`) | GitHub itself, `<GITHUB_URL>/<owner>/<name>.git`, with an installation token for that repo alone, as Basic auth | Otterflo Cloud's git proxy, `https://git.otterflo.com/<installation>/<owner>/<name>.git` (DNS only with a public certificate, not proxied through Cloudflare; git traffic free for now, metered only: **Decided 2026-11-28**), with a git token for the run, repo and branch (`ofcg_…`), so the installation token never leaves the cloud. Hosted's runners get GitHub itself with an installation token, as `direct` (**Decided 2026-11-28**) |
| (b) REST | Link a workspace, list and read repos, check a branch, open and find pull requests, read checks, comment; the reads' fallback: branches, pull requests, a folder, a file, a compare ("Reads") | GitHub's REST API with installation tokens | The same calls, sent to the cloud's pass-through (`/v1/github/installations/:id/api/<GitHub path>`, an allowlist of exactly these, each with its own query parameters) with the server's key; GitHub's answers come back as they are (`Otterflo-Upstream: github`), so both providers share the REST code |
| (c) Webhooks | Intake at `POST /v1/github/webhooks`, returning `{ deliveryId, event, payload }` in GitHub's own shape (`readWebhook`) | GitHub's own signature (`X-Hub-Signature-256`) | GitHub delivers to the cloud, which routes by installation; the server reads them as `github.delivery` events over its outbound long poll and handles them as this route does. `readWebhook` answers null |

**Linking under `cloud`:** `installUrl({ state, workspaceId })` is async (`Promise<string>`, for every provider): it asks the cloud for an install session, and GitHub's Setup URL is the cloud's, which proves the person can open the installation, binds it to the workspace and sends the browser to this server's `GET /v1/github/setup` with `cloud_session` (and `error` when it failed); `confirmLink` reads that session (`verifiedPerson: true`). An installation belongs to one workspace across Otterflo Cloud (`installation_in_use`; **Decided 2026-11-28**): the browser comes back to Settings › Plugins with `?github=error&code=installation_in_use&account=<login>&reason=<words>` (**PINT, 2026-11-28**: the web app reads `code` and `account` for W134's card, never the sentence; `account` is left out when the cloud's session doesn't name it), and `reason` says "acme is linked to another Otterflo workspace. Remove it there first." A return this server refuses after the cloud bound the installation releases it again. All of it: `contracts/cloud-services.md`, "GitHub" and "As built (OF-2)".

**The interface** (`GithubProvider`, built 2026-11-28): `isConfigured()` (async: the `cloud` provider is on while the server is linked with `github` on), `installUrl({ state, workspaceId })`, `confirmLink({ installationId, workspaceId, code?, cloudSession? })`, `forget(link)` (optional: the cloud unbinds the installation when the workspace disconnects), `gitUpstream(link, repo, access, actingFor, run?)` (`run`: `{ runId, branch }`, which a write through the cloud needs), the REST calls and reads (one class, `GithubRest`, for both `direct` and `cloud`), and `readWebhook`.

| `GITHUB_PROVIDER` | What |
|---|---|
| `auto` (the default, built 2026-11-28; **Proposed** until the founder confirms) | `direct` when `GITHUB_APP_ID` is set, else `cloud` (on while the server is linked to Otterflo Cloud with `github` on; off otherwise), else, with `OTTERFLO_CLOUD=off`, `direct` (off without an App). Chosen at start |
| `direct` | The server's own GitHub App: the self-hosted option ("The direct provider") |
| `cloud` | Otterflo Cloud's GitHub App ("Otterflo", acting as the App), through the server's link; hosted Otterflo uses it with its service token |
| `fake` | GitHub in memory, for the e2e suites and development (`apps/api/src/github/services/fake-github.provider.ts`): tests seed installations, repos and branches and read the pull requests it opened; it reads webhooks signed as GitHub signs them, with `GITHUB_WEBHOOK_SECRET`. In development, `GITHUB_FAKE_SEED` names a JSON file it starts with (`{ installations: [{ id, login }], repos: [{ installationId, repo, defaultBranch?, private?, description?, language?, gitUrl?, branches?: { <name>: { files: { <path>: <text> }, ahead?, date? } }, pulls?, checks? }] }`); a repo's `gitUrl` (a local bare repo, `file:///…`) is the upstream it gives the runner, so mirrors, reads and checkouts work against it. Refused when `NODE_ENV=production` |
| (`primaryapi`) | Gone 2026-11-28, replaced by `cloud`. The plugins' catalog leaves the connect service's own GitHub account out, so GitHub shows once, as this plugin (`contracts/plugins.md`, "The catalog") |

- **Who the agent acts as on GitHub.** A provider acts as the **App** (`actsAs: "app"`: installation tokens) or as a **person** (`actsAs: "person"`: user-to-server tokens, acting as whoever connected). Every call that writes says whom it is for (the run's person), so a person-acting provider can use that person's own connection. **Commits are authored as "<agent> for <person>" either way**: the runner writes the author into the checkout, whatever token pushes.

| | `direct` | `cloud` |
|---|---|---|
| Pushes, as GitHub records the pusher | The App's bot, `<slug>[bot]` | Otterflo's App's bot, `otterflo[bot]` (`actsAs: "app"`, **Decided 2026-11-28**, as the direct provider) |
| Pull requests open as | The App's bot | `otterflo[bot]` |
| Commits' author | "Claude Code for Alex Morgan" | The same |

A person-acting provider (user-to-server tokens) stays possible behind the same seam later; none is planned for v1.

- The git proxy, its mirrors, the checkouts, the branch-only rule and push approvals are Otterflo's runner's under every provider ("Runs"); they never move to a provider.
- The workspace's link remembers the provider that made it (`github_installations.provider`): a link made by another provider than the configured one counts as no link.

### As built (Otterflo Cloud, 2026-11-28)

The cloud's GitHub service (`otterflo-cloud` `apps/connect/src/github`, `packages/contracts/src/github.ts`) and git proxy (`apps/git-proxy`), as the `cloud` provider and its fake (`lib/fake-cloud-github.ts`) now take them. The details are in `contracts/cloud-services.md`, "The three seams" and "The git proxy".

| Route (key with `github`) | Workspace route | What |
|---|---|---|
| `POST /v1/github/install-sessions` `{ state, returnUrl }` | Yes | `201` `{ id, url, expiresAt }`, 30 minutes. `returnUrl` is `<the registered apiUrl>/v1/github/setup` (`409` before `PUT /v1/instance`; hosted: any `https` one ending `/v1/github/setup`) |
| `GET /v1/github/install-sessions/:id` | Yes | `{ id, status: "pending" \| "bound" \| "failed" \| "expired", setupAction, installation, verifiedPerson, error, expiresAt }` |
| `GET /v1/github/installations` | No | `{ installations: [{ installationId, workspaceId, account, repositorySelection, suspended, boundAt }] }`: the floor |
| `GET`, `DELETE /v1/github/installations/:installationId` | Yes | One installation, or `204` releasing it (another workspace may then install it; GitHub keeps the App installed). `404` when it isn't this workspace's |
| `/v1/github/installations/:installationId/api/<GitHub path>` | Yes | The REST pass-through (the allowlist) |
| `POST /v1/github/installations/:installationId/git-tokens` `{ repo, access, runId?, branch? }` | Yes | `201` `{ upstreamUrl, authorization, expiresAt }`. A write needs `runId` and `branch` (`400` without), never the default branch (`400` `default_branch`) or a protected one (`409` `protected_branch`); a read may name neither. Tokens last an hour; rotating the key doesn't end them |
| `GET /v1/github/deliveries/:deliveryId/payload` | No | A delivery over 256 KB as GitHub sent it, 7 days (`payloadUrl` is this path, relative to `OTTERFLO_CLOUD_URL`) |

- **A failed install** comes back to the server's setup route as `?error=<code>&state=…&cloud_session=…`, `code` one of `installation_in_use`, `not_your_installation`, `oauth_missing`, `oauth_refused`, `installation_not_found`, `install_requested`, `expired`, `github_unavailable` (`lib/cloud-github.ts`, `INSTALL_SESSION_ERRORS`, with people's words for each). The cloud binds the installation at its Setup URL, before the server's own checks: a return the server refuses releases it.
- **GitHub's own answers** carry `Otterflo-Upstream: github` and pass as they are; GitHub's `401` becomes the cloud's `503` (`github_refused_token`), a redirect its `404` `moved`; the cloud's other refusals are in `contracts/cloud-services.md`, "As built (OF-2)", "REST". `github.api_calls` is the one GitHub meter a plan limits (`403 plan_limit` on the pass-through); git never is.
- **Deliveries:** `installation.created` and anything for an installation bound to no workspace is ignored (the install session binds it); `installation.deleted` still reaches the server, then the binding goes.
- **Setup and webhook addresses** of Otterflo's App: `https://cloud.otterflo.com/v1/github/setup` and `https://cloud.otterflo.com/v1/webhooks/github`.

## The direct provider

One GitHub App serves the whole deployment. Each workspace installs it once, on one GitHub account or organization.

| Variable (API) | What |
|---|---|
| `GITHUB_PROVIDER` | `auto` (the default), `direct`, `cloud` or `fake` ("Providers"). With `direct`, or `auto` and `GITHUB_APP_ID` set, the three below go together |
| `GITHUB_APP_ID` | The App's id |
| `GITHUB_APP_PRIVATE_KEY_PATH` | A file holding the App's private key (PEM). Read at start; never logged or returned |
| `GITHUB_WEBHOOK_SECRET` | The App's webhook secret: `X-Hub-Signature-256` is checked with it |
| `GITHUB_APP_SLUG` | The App's name in its URL (`https://github.com/apps/<slug>`), for the install link |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Optional, together: the App's OAuth client, to prove the person who installed the App can open the installation ("Install"). Required when `NODE_ENV=production` |
| `GITHUB_API_URL` | Default `https://api.github.com`. Tests point it at a fake GitHub |
| `GITHUB_URL` | Default `https://github.com`: install pages, and the git remote `<GITHUB_URL>/<owner>/<name>.git` the runner pushes to |
| `GIT_PROXY_URL` | The runner's git proxy as sandboxes reach it. Default: the model proxy's host on port 4311, `http://models.otterflo.internal:4311`. A runner's own `GIT_PROXY_URL` wins, as `SANDBOX_MCP_URL` does for MCP; an E2B runner's `GIT_PROXY_PUBLIC_URL` (`contracts/agent-runs.md`, "E2B sandboxes") |
| `GIT_COMMIT_EMAIL` | The email address on agents' commits. Default `agents@otterflo.invalid` |

- The direct provider is **on** when `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH` and `GITHUB_WEBHOOK_SECRET` are set (all three, or none: the API refuses to start otherwise): `GET /v1/workspaces/:id/plugins/github` says `configured: true`. Otherwise every GitHub route answers `503` `unavailable` ("GitHub isn't set up on this server."), the webhook too, and runs get no repos.
- **Tokens.** The API signs a JWT for the App (RS256, 9 minutes), and from it mints **installation tokens, one repo at a time**: `POST /app/installations/:id/access_tokens` with `repositories: [<name>]` and only the permissions the call needs (`contents: write` for the runner's git proxy; `pull_requests: write` to open a pull request). They live an hour; the runner keeps one until 5 minutes before it expires. Nothing stores them.
- **The App's permissions:** Contents read and write, Pull requests read and write, Checks read, Metadata read. **Its events:** Pull request, Push, Check suite, Check run, Issue comment (plus Installation, which every App gets).

### Install

1. An owner or admin asks for the install link: `POST /v1/workspaces/:id/plugins/github/install` answers `{ url }`, GitHub's `<GITHUB_URL>/apps/<slug>/installations/new?state=<state>`. `state` is signed by the API (HMAC with a key derived from `BETTER_AUTH_SECRET`), names the workspace and the person, and lasts 10 minutes.
2. GitHub sends the browser back to the App's **Setup URL**, `GET <API_PUBLIC_URL>/v1/github/setup?installation_id=…&setup_action=install&state=…` (with `code` when the OAuth client is set).
3. The API checks, in order:
   - `state` is signed, unexpired, and its person is the one signed in, and still an owner or admin of its workspace;
   - with the OAuth client: `code` becomes a user token, and `GET /user/installations` lists the installation, so the person can open it. Without it (development and tests only): the installation must not belong to any workspace yet;
   - the App's JWT reads the installation (`GET /app/installations/:id`): its account and repository selection;
   - the workspace has no other installation, and the installation belongs to no other workspace (else the browser goes back with an error).
4. It saves the installation and sends the browser to Settings › Plugins, `<WEB_URL>/w/<workspace slug>/settings/plugins?github=connected`, or `?github=error&reason=<one sentence>` (built with `app-links.ts`, `contracts/web-addresses.md`); an installation another workspace has adds `code=installation_in_use&account=<login>`.

- `DELETE /v1/workspaces/:id/plugins/github` forgets the installation. GitHub keeps the App installed until someone uninstalls it there. Mounts stay, `disconnected`, until it is installed again.
- The `installation` webhook keeps it current: `deleted` forgets it, `suspend` and `unsuspend` set `suspended`.

## Repo mounts

| Field | Notes |
|---|---|
| `kind` | `repo`: what the tree shows it as (the workspace map reads it) |
| `id` | UUID |
| `workspaceId` | |
| `teamId` | The team folder it is mounted in. Who can read that folder can use the repo; owners and admins read every folder |
| `path` | Its workspace path, such as `/Engineering/projects/acme/app`: the team folder's name, then `subpath`. A team folder that is renamed moves its mounts with it |
| `subpath` | The path inside the team folder, `projects/acme/app`. 1 to 10 names |
| `name` | The last name of the path, `app`: the tree's label |
| `repo` | `owner/name`, as GitHub spells it |
| `defaultBranch` | The repo's default branch when it was mounted: what branches start from and pull requests go to |
| `installationId` | GitHub's id of the installation that serves it |
| `private` | |
| `status` | `connected`, or `disconnected` while the workspace has no installation with that id, or it is suspended |
| `createdBy` | `{ userId, name }` or null |
| `createdAt` | |

**Rules, checked when a repo is mounted:**

- **Inside a team folder**, at least one name below it: `/Engineering/acme-app`, not `/Engineering`. Names follow the storage service's rules (no `/`, not `.` or `..`, at most 255 bytes) and none is `tasks` or `.git`.
- **No repo inside a repo:** the path is not inside another mount, and no other mount is inside it. A repo is mounted once per workspace.
- **No mount over Otterflo's files:** the path must be free in the storage service, or an empty folder (`409`: "/Engineering/app already holds files. Pick an empty folder or a new path."). A file there is refused too.
- The installation must see the repo (the provider reads it: the direct provider with an installation token): else `400` "The GitHub App can't see acme/app. Add it to the App's repositories on GitHub."
- **A real folder.** Mounting makes the folder at the path, and any missing folders above it, as the person, so the tree has it where it is mounted. It stays empty in storage: the repo's files live in git. Unmounting leaves the folder.
- The API lists the mounts, as it lists data sources (`contracts/data-sources.md`, "Placement"); the workspace map marks their folders `kind: "repo"` (`contracts/workspace-map.md`, "Repository folders") with `RepoFoldersService.forWorkspace`.

**Inside a repo folder, git owns the files.**

- **The storage service refuses every write inside one, from every client** (built 2026-11-27): the web app, a desktop drive, a desktop workspace folder, an agent's or a person's token, and the API's own service token. Making a file or folder there, saving or restoring a file there, moving something into or out of one, and renaming, moving or deleting the repo folder itself answer `409` with the code **`repo_folder`**: "This folder is the GitHub repo acme/web. Changes go through a task's branch." Renaming, moving or deleting a folder that holds one answers `409` **`holds_repo_folder`**: "This folder holds the GitHub repo acme/web, at /Engineering/web. Unmount the repo in Otterflo first." (renaming or archiving the team folder is fine). Both carry `repo` and `path` (the repo folder's) in `error`, beside `code` and `message`, so a client can offer what board W114c shows: put it **beside the repo**, or **into the repo**, which goes through a task's branch. Reading is left alone (`contracts/storage-api.yaml`, "Repo folders").
- **How storage knows.** Mounting marks the folder (`PUT /internal/v1/workspaces/:id/repo-folders/:nodeId`, the service token), which storage accepts only for an empty folder below a team folder, not in or around another repo folder; the mount remembers the folder (`repo_mounts.node_id`). Unmounting unmarks it first (`DELETE`), so the folder takes writes again. Mounts made before storage knew (their `node_id` is null) aren't enforced there: unmount and mount them again.
- **The MCP tools** `write_file` and `restore_version` refuse a path inside a repo folder before it reaches storage, with a tool error that points an agent to its checkout: "/Engineering/projects/acme/app is the GitHub repo acme/app. Git owns the files there, so Otterflo doesn't save them as versions. Change them in your checkout at /workspace/projects/acme/app, commit, and they leave as a pull request." The checkout's path is where the run has it: under the run's folder copied in (`/workspace/projects/acme/app` for a run on `/Engineering`), or at the repo's own path in the workspace view (`/workspace/Engineering/projects/acme/app`), which the API knows from the run's `run.started` (`workspaceView`, `contracts/agent-runs.md`, "Events"). (For an API key: "… Change them in a git checkout of acme/app and push.")
- **Runs** copy nothing in from a repo folder and save nothing back from it: its checkout is git's ("Checkouts").
- **Desktop** (`contracts/desktop.md`, "Workspace folder"): sync never uploads anything inside a repo folder, which the person's own git clones; a drive doesn't check repos out. Storage refusing those writes is the backstop, not the plan: a client that tried anyway gets `repo_folder` and must not retry.

### REST

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/plugins/github` | Members | | `200` `{ configured, provider, actsAs, installation, reason }`. `installation`: `{ id, account: { login, type }, repositorySelection, suspended, installedBy: { userId, name } \| null, createdAt }` or null. `reason` (2026-11-28): null, or why GitHub is off or limited here, in the plugins catalog's words: `github_not_set_up` (no App of the server's own and no Otterflo Cloud link with `github`), `service_off`, `plan_limit` (REST calls only), `cloud_unreachable` |
| `POST /v1/workspaces/:id/plugins/github/install` | Owners, admins | | `200` `{ url }` ("Install"). `409` when the workspace has an installation |
| `GET /v1/github/setup` | The person who asked, signed in | Query: `installation_id`, `setup_action`, `state`, `code?`; under `cloud`, `cloud_session` and `error?` | `302` to the web app ("Install") |
| `DELETE /v1/workspaces/:id/plugins/github` | Owners, admins | | `204` |
| `GET /v1/workspaces/:id/plugins/github/repositories?q=` | Owners, admins | | `200` `[{ repo, private, defaultBranch, mounted, description, language, pushedAt }]`: what the installation can see, up to 1,000, by name; `q` keeps names that contain it. `description`, `language` (GitHub's main language, `TypeScript`) and `pushedAt` (the last push) are null when GitHub doesn't say |
| `GET /v1/workspaces/:id/plugins/repos?teamId=` | Members | | `200` RepoMount[]: the mounts whose folder the caller can read, by path |
| `POST /v1/workspaces/:id/plugins/repos` | Owners, admins | `{ repo, path }`: `path` is the workspace path, starting with a team folder | `201` RepoMount. `400` for a path or repo the rules refuse, `409` for a taken path, a repo already mounted, or files at the path |
| `GET /v1/plugins/repos/:mountId` | Who can read its folder | | `200` RepoMount |
| `DELETE /v1/plugins/repos/:mountId` | Owners, admins | | `204`. Its branches' links go with it; pull requests on GitHub stay |
| `GET /v1/tasks/:taskId/pull-requests?workspaceId=` | Who can see the task | | `200` TaskBranch[], by repo |
| `GET /v1/plugins/repos/:mountId/branches`, `…/pull-requests`, `…/tree`, `…/file` | Who can read its folder | | "Reads" |

- A mount in a folder the caller can't read: `404` when they can't see it at all, as for sources.
- RepoMount also has `openPullRequests`: how many pull requests are open on the repo, or null when GitHub can't be read now (GitHub off, the link gone or suspended, GitHub out of reach). It comes from the cached list "Reads" keeps, so listing mounts costs at most one GitHub call per repo every 15 seconds.
- TaskBranch: `{ mountId, repo, path, branch, baseBranch, pushedSha, pushedAt, pullRequest, commitsAhead, checks }`. `pullRequest` is `{ number, url, title, state, draft, headSha, mergedAt }` (`state` `open`, `closed` or `merged`) or null. `commitsAhead`: the branch's commits that `baseBranch` doesn't have, or null while it isn't on GitHub or can't be read. `checks`: Check[] ("Reads") on the branch's head (the pull request's `headSha`, else `pushedSha`), or null when it has no head or GitHub can't be read.

## Branches and pull requests

- **The branch.** A task gets one branch per repo, the first time a run works on it: `otterflo/<TASK-ID>-<slug>`, such as `otterflo/DEV-12-fix-the-login-page`, the slug made from the title (lowercase letters, digits and dashes, at most 40 characters). It never changes after, so a task's later runs, and a routine's follow-ups, push to the same branch and the same pull request. It starts from the mount's `defaultBranch`.
- **The pull request opens at run end, through the API**, never from the sandbox: when a task run ends (any status), for each of its task's branches the run worked on that exists on GitHub and has no open pull request, the API opens one through the provider, for the run's person (the direct provider: as the App, with an installation token for `pull_requests: write`): title `<TASK-ID> <task title>`, base the default branch, body the run's summary, a link to the task, and "Opened by Otterflo for <person>". It is a draft when the run failed or was stopped. The run-ended listener is tried again until it succeeds.
- **Linking.** A pull request is linked to its task when Otterflo opened it, or when a `pull_request` webhook names a head branch `otterflo/<TASK-ID>-…` of a task in the mount's team folder (a person opened it from that branch). One branch row per task and repo keeps the link.
- **Merged moves the task to Done.** A `pull_request` `closed` webhook with `merged: true` moves its task to Done as "GitHub for <person>", the person whose run started the branch, while they can still reach the folder; a task already Done or Canceled stays. Closed without merging changes nothing on the task.
- `pull_request` `opened`, `reopened`, `synchronize`, `edited` and `ready_for_review` keep the link's `state`, `title`, `draft` and `headSha` current.

## Webhooks

`POST /v1/github/webhooks`: GitHub's deliveries for every installation of the App. Public, like routines' webhooks: no session, only the signature.

- **Signature.** `X-Hub-Signature-256: sha256=<hex>`, HMAC-SHA256 of the raw body with `GITHUB_WEBHOOK_SECRET`, compared in constant time. Missing or wrong: `401`. The body is read raw (`app.setup.ts`), at most 25 MB (`413` beyond; GitHub sends no more).
- **Once.** `X-GitHub-Delivery` is kept in Redis for a day (`otterflo:github:delivery:<id>`); a delivery seen already answers `200` `{ status: "duplicate" }` and does nothing again. Redis down: `503`, and GitHub may redeliver.
- **Answers** `200` `{ status: "handled" | "ignored" | "duplicate" }` once checked, whatever the event did: an installation, repo or task Otterflo doesn't know is `ignored`.
- The workspace is the one whose installation is `installation.id`; the mount, the one with the payload's `repository.full_name`.

| Event (`X-GitHub-Event`) | Actions | What it does |
|---|---|---|
| `pull_request` | `opened`, `reopened`, `edited`, `ready_for_review`, `synchronize`, `closed` | Links and updates the task's branch ("Branches and pull requests"); `closed` with `merged` moves the task to Done |
| `issue_comment` | `created`, on a pull request | Fires routines' `pull_request.comment` triggers for the linked task (`contracts/routines.md`, "GitHub") |
| `check_suite` | `completed` | `conclusion` `failure` or `timed_out`: fires `check.failed` triggers for each linked pull request in `check_suite.pull_requests` |
| `check_run` | `completed` | The same, for a check run, so CI that reports check runs only still counts. One firing per routine and head commit, whichever comes first |
| `push` | | Updates `headSha` of a linked branch |
| `installation` | `deleted`, `suspend`, `unsuspend` | As "Install" says |

- **Loop guard.** A comment from a bot (`sender.type: "Bot"`), the App's own included, never fires a routine.
- The comment's text and the check's names go to the agent as data from outside Otterflo, fenced like a routine webhook's body.
- **Proxies.** nginx sends `/v1/github/webhooks` to the API like any API path (its `client_max_body_size` is 20 MB in development). A production proxy must route it with no session check in front, keep the body and its `Content-Type` as they are, pass `X-Hub-Signature-256`, `X-GitHub-Event` and `X-GitHub-Delivery`, and allow 25 MB.

## Runs

A **task run** whose folder holds one or more repo mounts, or is one, gets them in its context (`contracts/agent-runs.md`, "Runner protocol"), on server runners: `repos: [{ mountId, path, repo, baseBranch, branch, gitProxyUrl, gitToken, author: { name, email }, commitMessage }]`.

| Field | Notes |
|---|---|
| `path` | The mount's workspace path. The checkout goes at that path relative to the run's folder, inside the run's working folder: for a run on `/Engineering`, `/workspace/projects/acme/app` when the folder is copied in, and `/workspace/Engineering/projects/acme/app` with the workspace view, whose working folder is the folder's own path under `/workspace` (`contracts/workspace-view.md`, "A run with the view") |
| `repo` | `owner/name` |
| `baseBranch`, `branch` | Where the task's branch starts, and the branch ("Branches and pull requests") |
| `gitProxyUrl` | The repo on the git proxy: `<GIT_PROXY_URL>/<owner>/<name>.git` |
| `gitToken` | A token for this run and repo on the git proxy (`ofg_…`): an HMAC of the run and mount ids with a key derived from `AGENTS_SERVICE_TOKEN`. **Never a GitHub token.** The runner's proxy takes it only while the run is active there |
| `author` | `{ name: "<agent> for <person>", email }`: commits are authored as the agent for the person. `email` is `GIT_COMMIT_EMAIL` (default `agents@otterflo.invalid`), never the person's own address |
| `commitMessage` | `<TASK-ID> <task title>`: for the commit the runner makes of uncommitted work at the end |

- Chat runs, the built-in agent's runs, remote runners' runs (a person's Mac included), a workspace without a connected installation, and a server where GitHub is off get `repos: []`.
- The person must still read the mount's folder when each token is minted.

### Internal routes (the runner, with the agents service token)

| Method and path | Body | Returns |
|---|---|---|
| `POST /internal/runs/:runId/github/upstream` | `{ mountId }` | `200` `{ repo, upstreamUrl, authorization, expiresAt }`: the provider's seam (a): where the git proxy fetches from and pushes to, and the `Authorization` header's value it adds (direct: `<GITHUB_URL>/<owner>/<name>.git` with an installation token for that one repo, `contents: write`, as Basic auth; cloud: Otterflo Cloud's git proxy and a write git token for this run and the task's branch, `Bearer ofcg_…`). Never logged, never given to a sandbox. `409` once the run's last event is stored, or before the run's context made its branch; `403` when the person can no longer reach the folder; `404` for a mount the run's folder doesn't hold; `503` when the provider refuses or can't be reached |
| `POST /internal/runs/:runId/github/pushes` | `{ mountId, branch, before, after, commits, forced }` | `204`. The proxy pushed: the branch's `pushedSha` and `pushedAt` |

### Checkouts

The runner, at the start of a task run with repos (`contracts/agent-runs.md`, "Git proxy"):

1. Refreshes its **mirror** of each repo, a bare repo on its own disk per workspace and repo, fetching only what is new upstream (heads and tags), with the provider's header for that repo.
2. After copying the folder in (which leaves out everything inside repo folders), makes the checkout in the sandbox at the repo's path: `git init`, a remote `origin` at `gitProxyUrl`, a **blobless partial clone** fetch (`--filter=blob:none`: files' contents come on demand, through the proxy), then the task's branch: from `origin/<branch>` when it is on GitHub already, else a new branch from `origin/<baseBranch>`.
   - **Sparse when the repo is huge:** more than 20,000 files, or more than 256 MiB of files, at the tip of the base branch (the sandbox's workdir is 1 GiB). Then only the top-level files are checked out (`git sparse-checkout`, cone mode), and the agent is told to add the folders it needs with `git sparse-checkout add <folder>`.
   - The token goes in a file of the run's settings, `/etc/otterflo/run/git/<mountId>.config` (read-only to the agent), as an `http.<url>.extraHeader`, with `user.name` and `user.email`; the checkout's `.git/config` includes it. The URL in `git remote -v` holds no secret.
   - **With sessions** (a sandbox kept between a task's runs), a checkout that is there already is kept as it is, with the agent's work: the runner writes the new run's token file and fetches. Nothing is reset.
   - **Dependencies** are then restored from the repo's cache, or installed, before the agent starts (`contracts/agent-runs.md`, "Dependency caches"). A repo can say how in `.otterflo/setup`.
3. Adds to the agent's instruction where each repo is, on which branch, and that pushes ask the person first.
4. When the agent finished (not when it failed or was stopped): commits what it left uncommitted (`git add -A`, as the author above, with `commitMessage`), then pushes the branch if it is ahead of GitHub, through the proxy, so the push asks like any other. Then the pull request opens, at run end, through the API.

## Web app (boards W113–W115)

**Status: screens built 2026-11-27 (stream UI-GH), in `apps/web/src/features/github/`. They read the REST routes above and the reads in "Reads" (built 2026-11-27, stream S3b).**

| Screen | Board | What it reads | What it does |
|---|---|---|---|
| Settings › Plugins, GitHub | W113a, W113b | `GET …/plugins/github`, `GET …/plugins/github/repositories` (owners and admins), `GET …/plugins/repos` | Not connected: "Install on GitHub" (`POST …/plugins/github/install`, then the browser goes to `url`). Connected: each repo the App sees, where it is in Files, its open pull requests, and "Add to Files" for one that isn't. "Manage on GitHub"; ⋯ › Disconnect (`DELETE …/plugins/github`). `?github=connected` or `?github=error&reason=` from "Install" shows a toast once |
| Add to Files | W113c | The tree's team folders, `GET …/plugins/repos` | A folder picker; the suggested folder is the team folder plus the repo's name, new. "Add to Files" sends `POST …/plugins/repos` `{ repo, path }`, then opens the repo folder with a toast whose Undo sends `DELETE /v1/plugins/repos/:mountId` |
| A repo folder in Files | W113d, W114a | `GET …/plugins/repos`; "Reads" | The tree shows the folder with the repo's mark, its branch and its open pull requests; open, it lists the repo's files at the branch. Its tab shows the repo, open pull requests with their checks, the files on the branch, and the branches tasks made |
| Code at a branch | W114b | "Reads" | Read-only, with a branch menu: the repo's branches, which task made each, and its pull request |
| A document dropped on a repo | W114c | `GET …/plugins/repos`; storage's `409 repo_folder` (its `repo` and `path`) | Asks before anything uploads. "Put it beside the repo" (the default) uploads it to the repo folder's parent. "Add it to the repo" uploads it there too and makes a task, "Add <file> to <repo>", whose agent adds it through the task's branch, a push the person approves, and a pull request |
| A task with code changes | W115a, W115b | `GET /v1/tasks/:taskId/pull-requests`, the run's events | The task's Code card: each branch, its pull request, and its checks. The run's `git_push` card ("Push 3 commits and open a pull request?") shows the branch → its base, the commits, the files they change, and the rule. Once pushed: "Pushed 3 commits, opened #482". A failed check shows on the run with "Fix the failing check", which a person presses (no automatic retries): a new run on the task, on the same branch, marked as a check fix ("Fixing a failed check") |

**The `git_push` card.** Its input is the runner's (`contracts/agent-runs.md`, "Git proxy"): `{ repo, branch, baseBranch, commits: [{ sha, subject }], commitCount, files, fileCount, fileChanges: [{ path, additions, deletions, binary }], additions, deletions, forced }`. The card shows the branch → `baseBranch`, the commits, and "3 files · +142 −8" from `fileCount`, `additions` and `deletions` (lines over the whole push). Cards from runners before 2026-11-27 have no `baseBranch`, `additions`, `deletions` or `fileChanges`: the card then takes the TaskBranch's base and leaves the counts out. Push and open is `allow_once`, Not now is `deny`; there is no Always allow on this card. Only the person the run acts for sees the buttons.

## Reads

**Status: built 2026-11-27 (stream S3b).** What the screens read about a mounted repo: its branches, pull requests, files and code. Each is served from a runner's **mirror** of the repo when one has it (no GitHub call, and it works while GitHub is out of reach), else from the provider's REST calls, cached.

| Method and path | Who | Query | Returns |
|---|---|---|---|
| `GET /v1/plugins/repos/:mountId/branches` | Who can read its folder | | `200` RepoBranch[]: the default branch, then the branches tasks made (newest first), then the others GitHub has (newest commit first), up to 100 in all |
| `GET /v1/plugins/repos/:mountId/pull-requests` | Who can read its folder | `state`: `open` (the default), `closed` or `all` | `200` RepoPull[]: newest first, up to 50 |
| `GET /v1/plugins/repos/:mountId/tree` | Who can read its folder | `ref` (default: the mount's `defaultBranch`), `path` (default: the top), `cursor`, `limit` (1 to 1,000, default 200) | `200` RepoTree: one folder of the repo at `ref`, a page at a time |
| `GET /v1/plugins/repos/:mountId/file` | Who can read its folder | `ref`, `path` | `200` RepoFile: one file at `ref` |

- **Who.** Every read checks, as the person, that they can read the mount's team folder (owners and admins read every folder), exactly as `GET /v1/plugins/repos/:mountId` does: `404` when they can't, and for a mount that isn't there. The reads go to GitHub, or to a mirror, as the workspace's link, never as a token the caller sees.
- **When.** GitHub off on this server: `503 unavailable`. The workspace's link gone, suspended, or not the mount's (`status: "disconnected"`): `503 unavailable` "GitHub isn't connected for acme/app right now. An owner or admin installs the App again in Settings › Plugins." (a mirror isn't read for it either: the link is what lets Otterflo read the repo). GitHub out of reach with no mirror and nothing cached: `503`.
- **`ref`** is a branch, a tag or a full commit sha (at most 255 characters, git's rules for names: `400` otherwise). One that isn't there: `404` "acme/app has no branch, tag or commit nope.". **`path`** is relative to the repo's top, without `..` or `.git` names (`400` otherwise); one that isn't there: `404`; a file read as a folder or a folder read as a file: `404` too, saying which it is.

| Shape | Fields |
|---|---|
| RepoBranch | `name`; `default` (it is the mount's `defaultBranch`); `sha` (its commit, or null for a task's branch that isn't on GitHub yet); `ahead` and `behind` (commits it has that the default branch doesn't, and the reverse; for a task's branch not on GitHub yet, `ahead` is what its waiting push holds; null when not known); `updatedAt` (its newest commit's date, or null); `waitingPush` (a run's `git_push` card for it waits for a person); `waitingCommits` (the commits that waiting push holds, the card's `commitCount`: only those not on GitHub yet, where `ahead` counts against the default branch; null when no push waits or its card doesn't say); `task`: `{ id, title }` or null; `by`: MadeBy or null; `pullRequest`: PullRequest or null |
| RepoPull | `number`, `url`, `title`; `state` (`open`, `closed` or `merged`); `draft`; `branch` (its head) and `baseBranch`; `headSha`; `by`: MadeBy or null; `task`: `{ id, title }` or null; `checks`: Check[] (on its head; open ones only, else `[]`); `checkSummary`: `{ total, passed, failed, running }`, or null when the checks weren't read; `createdAt`, `updatedAt` |
| RepoTree | `ref` (as asked, or the default branch); `sha` (the commit `ref` is at); `path` (`""` at the top); `lastCommit`: `{ sha, message, author, date }` of the newest commit that changed the folder, or null; `entries`: RepoEntry[], folders first, then by name; `total` (entries in the folder); `nextCursor` (pass it as `cursor` for the next page, or null) |
| RepoEntry | `name`; `path` (from the repo's top); `kind` (`folder` or `file`: a symlink or a submodule is a `file`); `size` (bytes, null for a folder or a submodule); `lastCommit`: `{ sha, message, date }` or null; `change` (`added` or `modified` when the file differs from the default branch, else null; folders are always null) |
| RepoFile | `ref`, `sha`, `path`; `size` (bytes); `binary`; `text` (the file as UTF-8, its first 1 MiB; null when it is binary); `truncated` (it is longer than what `text` holds); `change` (as RepoEntry's); `addedLines` (line numbers of `text` that `ref` added or changed, against the default branch; `[]` on the default branch) |
| MadeBy | `{ name, agent: { id, name } \| null }`: "Claude Code for Alex Morgan" is `{ name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } }`. A task's branch, and a pull request from one: the person whose run started the branch, and the agent of its newest run. Others: the pull request's author (their GitHub login), else the branch's newest commit's author (mirror only) |
| Check | `{ name, status, conclusion, url, completedAt, summary }`: GitHub's check runs on a commit, at most 100. `status` is `queued`, `in_progress` or `completed`; `conclusion` GitHub's word (`success`, `failure`, `timed_out`, `skipped`, …) or null. `failure` and `timed_out` count as failed, here and for "Fix the failing check". `summary` is the check's output title and summary, at most 400 characters, as data from outside Otterflo |

- **Changes against the default branch** compare with the point where `ref` left it (git's `default...ref`, as a pull request's diff does), so what the default branch gained since doesn't show as the branch's.
- **A task's branch** is a branch row of a task in the mount's team folder (`github_task_branches`), else a name `otterflo/<TASK-ID>-…` of a task there. Its `task` and `by` come from Otterflo, the rest from git.
- **`waitingPush`** is true while an approval for `git_push` on that repo and branch is `pending`.

### Where reads come from

1. **A runner's mirror** (`contracts/agent-runs.md`, "Git proxy"), the same bare repo the git proxy fetches from: branches, trees, files, their last commits and their changes against the default branch. The API asks the server runners over Redis ("Mirror reads") and waits at most 5 seconds.
   - **Fresh.** A request carries the provider's upstream for the repo (read access, `gitUpstream`) when the API hasn't seen the mirror fetched in the last 30 seconds; the runner then fetches what is new (at most every 10 seconds, as for runs) and waits up to 2 seconds for it before it answers, from what it has. A `push` webhook for the repo and every push through the proxy make the next read fetch. With GitHub out of reach, the mirror answers from what it has.
   - **No mirror yet** (a repo just mounted, or a runner that never fetched it): the runner starts one in the background, from the request's upstream, and the API answers from GitHub's REST meanwhile. A mirror is ready once its default branch is there.
   - No server runner reading, or none answering in 5 seconds: REST. Remote runners and the desktop app never serve reads.
2. **The provider's REST calls**, for what a mirror can't say (pull requests, checks, a repo's description, language and last push) and when no mirror answers. The direct provider (cached in each API instance's memory):
   - Answers are kept 15 seconds; after that the call goes with `If-None-Match` and the kept ETag, and GitHub's `304`, which doesn't count against its rate limit, keeps them another 15 seconds. Answers about a commit sha (its tree, a file, a compare) are kept for 10 minutes. At most 32 MiB of answers per API instance, the oldest dropped first.
   - **Rate limits.** The provider reads GitHub's `x-ratelimit-remaining` and `x-ratelimit-reset` on every answer. Below 100 calls left for an installation, or after GitHub answers `403` or `429` for its rate limit (`retry-after` is respected), reads use what is kept, however old, until the reset; without anything kept they answer `503` "GitHub's rate limit for acme/app is used up until 14:05 UTC. Try again then."
   - Installation tokens for reads are kept in memory until 5 minutes before they expire, one per repo and set of permissions, so a read costs one call, not two. Tokens with write access aren't kept.
   - REST can't say what a mirror can for free, so without a mirror: `ahead`/`behind` only for the default branch, tasks' branches and branches with an open pull request (one compare each, at most 20; others null); entries' `lastCommit` null (the folder's own `lastCommit` costs one call); `change` from one compare, which lists at most 300 files; a file over 1 MiB is read in its first 1 MiB.
   - The `fake` provider answers the same reads from what tests seed ("Providers").

### Mirror reads (API to runner)

The API asks the server runners for mirror reads over Redis, as for data sources (`contracts/data-sources.md`, "API to runner"), and never connects to a runner.

| Key | From → to | What |
|---|---|---|
| `otterflo:git-readers` (sorted set) | runners → API | Each server runner that serves mirror reads: its consumer name, scored by the time (ms) until which it does. It renews every 10 seconds for 30. Empty: the API goes to REST at once |
| `otterflo:git-requests` (stream, consumer group `runner`) | API → runners | `id` (UUID) and `sealed`: the request |
| `otterflo:git-replies:<id>` (list, expires after 60 seconds) | runner → API | One entry, `sealed`: the reply. The API waits on it with `BLPOP` |

- **Sealed** with the data sources' key (HKDF-SHA256 of `AGENTS_SERVICE_TOKEN`), with `git-request:<id>` or `git-reply:<id>` as additional data, so a git read and a source request can't be swapped. A request may carry the upstream's `Authorization` header, which must not sit in Redis in the clear.
- **Request:** `{ id, expiresAt, op, workspaceId, repo, defaultBranch, upstream?: { url, authorization }, ref?, path?, offset?, limit?, base?, heads? }`.

| `op` | Takes | `result` |
|---|---|---|
| `branches` | | `[{ name, sha, date, author, ahead, behind }]`: every branch (at most 1,000), `ahead` and `behind` against `defaultBranch` |
| `tree` | `ref`, `path`, `offset`, `limit` | `{ sha, lastCommit, entries: [{ name, path, kind, size, lastCommit, change }], total }`: RepoTree's fields without `ref`, `path` and `nextCursor` |
| `file` | `ref`, `path` | `{ sha, size, binary, text, truncated, change, addedLines }` |
| `compare` | `base`, `heads` (at most 100 branch names) | `{ <head>: { sha, ahead, behind } }`, for each head that is there |

- **Reply:** `{ ok: true, result, fetchedAt }` (`fetchedAt`: when the mirror last fetched from upstream, ISO 8601, or null), or `{ ok: false, error: { code, message, warming? } }` with `code` `no_mirror` (the runner has none ready; `warming` when it started one), `not_found` (the ref or path isn't there: the API answers `404` with `message`), `invalid` (`400`) or `failed` (the API goes to REST).
- A runner drops a request past its `expiresAt`, and one it can't open. It never logs an upstream header, a path or a file. It runs `git` with the mirror's clean environment, refs resolved to commit ids before use and paths as literal pathspecs, so a name can never be read as an option or a pattern.
- **What it costs the runner.** At most 8 requests at once, and one fetch at a time per mirror: a read that comes while one is under way answers from what the mirror has, without waiting. A tree's last commits come from one walk of at most 2,000 commits that touched the folder; entries not met in it have `lastCommit: null`. A file is read in its first 1 MiB.

### Progress while a repo is mounted (W113d)

W113d draws "Getting the files from GitHub" with "1,204 of 1,880 files". **The bar shows progress without a count** (stream S3b found the count isn't cheap): nothing copies a repo's files when it is mounted (git owns them, and the mount's folder stays empty in storage), so there is no file count to report. The one thing that is fetched is a runner's mirror, in the background, and `git fetch` reports objects (every commit, folder and file in the history), not the files on a branch; turning those into "files" would be a guess, and passing fetch progress from the runner to the browser would need a channel of its own. The tab shows the step as under way until the first tree read answers.

## Fixing a failed check

**Status: built 2026-11-27 (stream UI-GH).** "Fix the failing check" (W115b) starts a task run that is **marked** as fixing that check, so secrets kept for fixing failed checks reach it, as they reach a routine's `check.failed` run (`contracts/secrets.md`, "Which runs"). A person presses it; nothing retries on its own.

`POST /v1/tasks/:taskId/runs` (`contracts/tasks-api.md`) takes `fixesCheck: { pullRequest, check }`: a pull request number and a check's name (1 to 200 characters). Before anything starts, the API checks the claim, so a client can't mark a run falsely:

| Check | Refused with |
|---|---|
| GitHub is set up on this server | `503 unavailable` |
| The pull request is linked to this task (a `github_task_branches` row of the task with that `pr_number`) | `400` "Pull request #2 isn't linked to DEV-1." |
| It is open | `400` "Pull request #482 is merged, so there is no check to fix on it." |
| The workspace's link is the one that serves the repo, and isn't suspended | `400` |
| GitHub lists the check on the pull request's head commit (`head_sha`, else `pushed_sha`), `completed` with `failure` or `timed_out` (the provider's `checks`) | `400` "The check \"lint\" hasn't failed on #482's latest commit, so there is nothing to fix." GitHub unreachable: `503` |

Then the run starts as any task run does, on the task's branch, and:

- **The run keeps the claim it checked**, `runs.fixes_check`: `{ mountId, repo, branch, pullRequest, headSha, check: { name, conclusion, url } }`. Every other run has null. Clients don't see it on Run yet.
- **The agent is told**, after the task's own instruction: "A person pressed "Fix the failing check": a check failed on pull request #482 of acme/web. Find out why it failed, fix it on the task's branch, …, and push", then the check as JSON, fenced as data from outside Otterflo (as a routine's GitHub firing is).
- **Secrets** count the run as `fixing_failed_checks`.
- The check is read when the run starts; a check that passes later doesn't unmark the run.
- RunsModule doesn't depend on the GitHub module: the GitHub module sets the verifier (`CheckFixes`, `apps/api/src/runs/services/check-fixes.ts`) as it adds `repos` to contexts. Without GitHub, every claim is refused.

## Errors

`{ "error": { "code", "message" } }` as everywhere (`contracts/product-api.md`).

| Status, code | When |
|---|---|
| `400 invalid` | A path or repo the mount rules refuse; a repo the installation can't see; a read's `ref` or `path` that isn't well formed |
| `401 unauthorized` | A webhook without a valid signature |
| `403 forbidden` | Mounting, unmounting or installing as a member |
| `404 not_found` | A mount the caller can't see; an unknown mount for a run; a read's `ref` or `path` that isn't in the repo |
| `409 conflict` | A second installation; a taken path, a repo mounted already, or files at the path |
| `413 invalid` | A webhook body over 25 MB |
| `503 unavailable` | GitHub isn't set up on this server; a read of a mount whose link is gone or suspended; GitHub can't be reached (and a read has no mirror or kept answer) or its rate limit is used up; Redis can't be reached (webhooks) |

## What is stored

| Table | What |
|---|---|
| `github_installations` | One per workspace (unique), and an installation belongs to one workspace (unique `installation_id`): its account, repository selection, `suspended_at`, who installed it |
| `repo_mounts` | One per mount: `team_id`, `subpath`, `repo`, `default_branch`, `installation_id`, `private`, `node_id` (its storage folder); unique on (workspace, repo) and on (team, lower(subpath)) |
| `storage.repo_folders` (the storage service's) | The folders storage refuses writes inside: `node_id`, `workspace_id`, `repo` |
| `runs.fixes_check` | A run "Fix the failing check" started: the claim the API checked ("Fixing a failed check"), else null |
| `github_task_branches` | One per task and mount: `branch` (unique per mount), `base_branch`, `started_by`, `last_run_id`, `pushed_sha`, `pushed_at`, and the linked pull request's `pr_number`, `pr_url`, `pr_title`, `pr_state`, `pr_draft`, `head_sha`, `merged_at` |
| `routine_firings.github` | A GitHub firing's event, PR and task (`contracts/routines.md`) |

## What the founder creates for dogfooding

A GitHub App (github.com › Settings › Developer settings › GitHub Apps › New):

| Setting | Value |
|---|---|
| Homepage URL | The web app, `WEB_URL` |
| Callback URL | `<API_PUBLIC_URL>/v1/github/setup`, with "Request user authorization (OAuth) during installation" on |
| Setup URL | `<API_PUBLIC_URL>/v1/github/setup`, with "Redirect on update" on |
| Webhook | Active, URL `<API_PUBLIC_URL>/v1/github/webhooks`, a secret (random, 32 bytes or more), SSL verification on |
| Repository permissions | Contents: Read and write. Pull requests: Read and write. Checks: Read-only. Metadata: Read-only (required) |
| Organization and account permissions | None |
| Events | Pull request, Push, Check suite, Check run, Issue comment |
| Where it can be installed | Any account (or "Only on this account" while dogfooding) |

Then, for the API: `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, the private key saved to a file at `GITHUB_APP_PRIVATE_KEY_PATH` (generated on the App's page), `GITHUB_WEBHOOK_SECRET`, and the App's `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. The webhook URL must be reachable from GitHub (a tunnel in development).

## Not in v1

- Proposed 2026-11-28 (`contracts/agents-anywhere.md`, "GitHub tools"): MCP tools for every caller to list and open pull requests, read checks and comment, through the provider and the same rules.
- Checkouts for runs on remote runners and on a person's Mac (their contexts get `repos: []`). A desktop workspace folder's repo folders are the person's own git clones (`contracts/desktop.md`, "Workspace folder").
- A person-acting provider.
- More than one installation per workspace; GitHub Enterprise Server (`GITHUB_API_URL` and `GITHUB_URL` are a start).
- Review comments (`pull_request_review_comment`) and reviews as triggers.
- Pruning runners' mirrors of repos nobody mounts any more.
