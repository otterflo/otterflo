# Secrets

**Status: built 2026-11-27 (stream S6) for server runners, Docker and E2B sandboxes.** The web app's screens are Settings › Secrets (`apps/web/src/features/secrets`, Paper boards W117a to W117c) and the chat's approval card. Runs, approvals and rule keys are in `contracts/agent-runs.md`.

Teams keep secrets (API keys, passwords, webhook addresses) in Otterflo instead of `.env` files in the workspace. A run that may use a secret gets it as an **environment variable of its agent's process**, in its sandbox, when it starts. People never see a value again once it is saved.

The rules above everything else:

- **Values are write-only.** The API never returns a value after it is saved, and never logs it. It leaves the API only to a server runner, for one run, right before that run's sandbox starts ("API to runner").
- **What runs send back is masked.** The runner replaces every value with `[secret: NAME]` in everything a run sends: streamed text, messages, steps and their input, approval cards and summaries. It never writes a value to its records or its logs.
- **The agent can read it.** A secret that enters a sandbox can be read by the agent there, and by anything the agent runs: it can print it, write it into a file, send it to its model provider, or send it anywhere its sandbox can reach. Masking hides it from people reading the run; it doesn't stop the agent. What protects a secret is who may use it: its scope, the runs it allows (`uses`), the approval card in chats, and the sandbox's own limits (`docs/development.md`, "What a sandbox can reach"), which this feature doesn't change. Give a run only the secrets it needs, and prefer keys that can do little (a test-mode key, a read-only token).

## The secret

| Field | Notes |
|---|---|
| `id` | UUID |
| `workspaceId` | |
| `name` | The environment variable: `^[A-Z][A-Z0-9_]*$`, 1 to 128 characters, such as `STRIPE_SECRET_KEY`. Unique per scope ("Names") |
| `scope` | Where it works: `{ kind: "workspace", path: null }`, `{ kind: "folder", path, teamId }` or `{ kind: "repo", path, teamId, mountId, repo }`. See "Scope" |
| `uses` | The runs that may use it, one or more of `tasks_that_change_it`, `fixing_failed_checks`, `routines`, `chats` ("Which runs") |
| `routines` | `[{ id, name }]`: the routines that may use it, or null for every routine. Only with `routines` in `uses`; null otherwise |
| `createdBy` | `{ userId, name }` or null (that person was deleted) |
| `updatedBy` | `{ userId, name }` of whoever last saved its value, or null |
| `createdAt` | |
| `updatedAt` | When its value was last saved |
| `lastUsedAt` | When a run last got it, or null ("Not yet") |

There is no `value` field. A value is 8 to 16,384 characters, with no NUL; a line break at its end is dropped. At least 8, so masking it can't swallow ordinary words.

- **Encrypted at rest** like model provider keys (`apps/api/src/model-providers/lib/provider-key-crypto.ts`): AES-256-GCM, with a key derived from `BETTER_AUTH_SECRET` (HKDF-SHA256, info `otterflo/secret-value/v1`) and the secret's id bound in as additional data, so a sealed value can't be moved to another row. Keep `BETTER_AUTH_SECRET` the same between restarts: a new one makes every value unreadable (each then reaches no run, and the run is told: "Not given"). AWS KMS comes later, with hosting.
- **Never in logs.** The API logs a secret's id and name at most; request bodies with values are not logged.

### Names

- Names are unique per workspace and scope (`409` "STRIPE_SECRET_KEY is already set for /Development/web."). The same name may be set for several scopes, such as a test key for the workspace and a live key for one repo: a run gets the one with the **narrowest scope** that applies to it (a repo or a deeper folder before a shallower one, the whole workspace last).
- **Reserved names** (`400`), because the runner and the agents set them: `PATH`, `HOME`, `USER`, `SHELL`, `PWD`, `TERM`, `LANG`, `TMPDIR`, `HOSTNAME`, `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`, `NODE_OPTIONS`, and any name starting with `OTTERFLO_`, `ANTHROPIC_`, `OPENAI_`, `CLAUDE_`, `OPENCODE_`, `CODEX_`, `MCP_`, `GIT_`, `E2B_`, `LD_` or `DYLD_`. The runner also never lets a secret replace a variable the agent's process already gets.

### Scope

| `scope.kind` | Set with | Applies to a run when |
|---|---|---|
| `workspace` | `{ kind: "workspace" }` | Always |
| `folder` | `{ kind: "folder", path }`: a workspace path in a team folder, such as `/Marketing` or `/Development/projects/billing` | The run's folder is that folder or inside it |
| `repo` | `{ kind: "repo", mountId }`: a repo mount (`contracts/github.md`, "Repo mounts") | The run's folder is the repo's folder or inside it, or the run has a checkout of the repo (`repos` in its context: a task run whose folder holds it) |

- **A folder** is kept as its team and the path below the team folder, so it follows the team folder when it is renamed. It needn't exist in storage yet. Deleting the team deletes its secrets.
- **A repo** is kept by its mount. While the mount is gone (unmounted), the secret shows `path: null` and applies to no run, until it is changed or deleted.
- **A chat run** has no folder: it is offered the workspace's secrets and those of every folder and repo its person can open, and asks for each ("Chats"). A routine's chat run counts its routine's team folder as its folder.
- Paths compare without case, as storage's do.

### Which runs

Each run is one kind of use:

| `uses` value | On W117b | The runs |
|---|---|---|
| `tasks_that_change_it` | Tasks that change this repo (or folder) | A task run a person started (Start, or a message in the task's chat) |
| `fixing_failed_checks` | Fixing a failed check | A task run that works on a failed check: started by a routine firing for `check.failed` (`contracts/routines.md`, "GitHub"), or a run the "Fix the failing check" button starts, which the API marks only after checking its pull request and check on GitHub (`runs.fixes_check`; `contracts/github.md`, "Fixing a failed check") |
| `routines` | Routines | Any other run a routine started, chat or task. `routines` narrows it to those routines |
| `chats` | Chats | A chat run a person started. Asks each time ("Chats") |

- **The built-in agent's runs get no secrets.** It works only through Otterflo's MCP tools, with no shell to use them in.
- **A person's Mac gets no secrets.** Servers' runs (a person's own server, a team's server) get them as `secretsOnServers` allows (`contracts/run-locations.md`, "Secrets on a server"; built 2026-11-28).
- A secret's `uses` must hold at least one value. W117b's defaults: Tasks and Fixing a failed check on, Routines and Chats off.

### Chats

Approved default (2026-11-27): secrets in chats are **off unless picked** (`chats` in `uses`), and then **each use asks**.

- When a chat run would get secrets, the runner asks its person first, one card per secret, before the agent starts: "Use STRIPE_SECRET_KEY in this chat?" (tool `use_secret`). The card waits like any of the runner's cards (`contracts/agent-runs.md`, "Approvals"); the run's clock stops meanwhile.
- **Allow** gives the secret to this run only. The next run in the chat asks again. **Always allow** isn't offered: answered anyway, it counts as Allow once and saves no rule.
- **Deny**, or no answer in time: the run starts without it, and the agent is told it wasn't given.
- The rule key **`use_secret`** ("Use a secret in a chat", group `secrets`, "Use secrets") is **Ask** or **Off**. Off: chat runs get no secrets and no cards. It never becomes Allowed: `PUT /v1/workspaces/:id/tool-rules` answers `400` for `allowed`, and neither a `*` of Allowed nor a run mode (Full access) opens it; a `*` of Off turns it off. The API applies it as it builds the context's `secrets`; runs' `rules` carry it only as stored, and nothing in the sandbox reads it. Task runs and routines don't follow it: whoever set the secret picked them.

## Endpoints (product API)

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/secrets` | Members | | `200` Secret[], by name, then by scope's path. Never values |
| `POST /v1/workspaces/:id/secrets` | Owners, admins | `{ name, value, scope, uses, routineIds? }` | `201` Secret. `400` for a name, value, scope or `uses` the rules refuse, or a routine not in the workspace; `409` for a name set for that scope already |
| `PATCH /v1/workspaces/:id/secrets/:secretId` | Owners, admins | `{ name?, value?, scope?, uses?, routineIds? }`: "Replace value" sends `value`; the "Change" links send `scope`, or `uses` and `routineIds` | `200` Secret. A new value sets `updatedAt` and `updatedBy`. `routineIds: null` means every routine |
| `DELETE /v1/workspaces/:id/secrets/:secretId` | Owners, admins | | `204`. Its value is deleted with it; its uses stay in the audit trail |
| `GET /v1/workspaces/:id/secrets/:secretId/uses?limit=` | Owners, admins | | `200` `[{ runId, kind, use, agent: { id, name }, startedBy: { userId, name }, chatId, taskId, routineId, approvalId, usedAt }]`, newest first; `limit` 1–200, default 50 |

- **Owners and admins manage secrets: decided by the founder on 2026-11-28.** W117a's footer said "Only owners add and change secrets"; the founder kept owners and admins, as built, so this is the rule, not a departure from W117. The page's footer says "Only owners and admins add and change secrets."
- Members get `403` for the routes that change secrets and for `uses`. A workspace they aren't in answers `404`, as everywhere.
- An API key acts as its owner.
- `scope` in a body: `{ kind: "workspace" }`, `{ kind: "folder", path }` or `{ kind: "repo", mountId }`. A folder path must start with a team folder of the workspace (`400` "Marketing2 isn't a team folder in this workspace."), with names as storage allows them.

## API to runner

The value never sits in the run's context. The context names the secrets the run may get; the runner fetches their values over the internal API, with the agents service token, right before the agent's process starts.

1. **Context.** `GET /internal/runs/:runId/context` gains `secrets: [{ name, valueRef, ask, scope }]`:
   - `valueRef` is opaque to the runner (today the secret's id).
   - `ask` is true for a chat run: the runner asks first ("Chats").
   - `scope` is the path the secret is set for, or null for the whole workspace, for the card's words.
   - `[]` for the built-in agent, a person's Mac, a chat whose `use_secret` rule is Off, and a run no secret applies to. A server's run lists the ones `secretsOnServers` keeps from it too, with `ask: false`, so its instruction names them.
2. **Cards.** For each entry with `ask`, the runner sends `approval.requested` with `tool: "use_secret"`, `title` "Use STRIPE_SECRET_KEY in this chat?", `details` "<agent> would get STRIPE_SECRET_KEY as an environment variable in its sandbox for this run. Nobody sees its value." and `input: { name, scope }`, then waits for the answer.
3. **Values.** `POST /internal/runs/:runId/secrets` (agents service token) `{ refs: [valueRef] }` answers `200` `{ secrets: [{ name, valueRef, value }], refused: [{ name, valueRef, reason }] }`. The API checks each ref again as it answers:
   - it still applies to the run (scope, `uses`, routines), as the context would now say;
   - for a chat run, the run has an allowed `use_secret` card for that name;
   - it can be decrypted.

   `reason` is `not_allowed`, `not_approved`, `unreadable` or `not_on_servers` (a server's run: the entry adds `message`, what the agent is told, such as "Acme doesn't send secrets to personal servers").  A server's run fetches its values at `POST /v1/runner/runs/:runId/secrets` with its lease instead. Each value given is a **use**: recorded for the audit trail ("Audit trail"), with `lastUsedAt`. `404`: the run is gone (or a remote runner's); `409`: the run's last event is stored; `403`: its person left the workspace. The runner tries again while the API is down, for about a minute, as for the context; then the run fails ("The run's secrets could not be read: …").
4. **The sandbox.** The runner sets the values it got as environment variables of the agent's process (Docker exec's or E2B process's env), never in the sandbox's own configuration, so they aren't in `docker inspect` of the container and don't outlive the run. The agent's own variables win over a secret's.
5. **Sessions.** A session's sandbox is kept between runs (`contracts/agent-runs.md`, "Sessions"), but every run starts a new agent process, with the secrets that run got: a secret no longer allowed is gone from the next run, and a replaced value is new. Processes the agent left running in the sandbox keep the variables they started with until the session ends.
6. **The agent is told** in its instruction which variables it has, that people never see them, and not to print them or write them into files; and which ones it wasn't given, and why ("Not given: STRIPE_SECRET_KEY (Alex Morgan said no)").

## Masking

The runner keeps the run's values in memory only, and masks everything the run sends to the API (`otterflo:run-events`):

- every string in every event's data: `message.delta`, `message.completed`, `step.started` (`title`, `input`), `step.finished` (`summary`), approval cards (`title`, `details`, `input`), `run.finished` and `run.failed` (`summary`, `error`), and any other;
- each value, and its JSON-escaped form when that differs, becomes `[secret: NAME]`; longer values first, so a value inside another is masked as the longer one;
- **streamed text** is masked across chunks: the runner holds back the end of the text that could be the start of a value until the next chunk shows whether it is one, and sends it at the latest with the next event or the run's end;
- the run's last event is masked before it is kept to be sent again later.

The runner never writes values to its records (`otterflo:runner:*`) or its logs; errors it logs are masked first. Values leave its memory when the run ends.

## Audit trail

`secret_uses`: one row per secret given to a run: the workspace, the secret's id and name, the run, the approval that allowed it (chats), and when. Rows stay when the secret is deleted, and go with the workspace. `GET /v1/workspaces/:id/secrets/:secretId/uses` lists them.

## What is stored

| Table | What |
|---|---|
| `secrets` | One per secret: `name`, `scope_kind`, `team_id` and `subpath` (a folder, or the repo's folder when it was set), `mount_id` and `repo` (a repo), `scope_key` (unique with the workspace and name), `uses`, `routine_ids`, `value_sealed`, `created_by`, `updated_by`, `created_at`, `updated_at`, `last_used_at` |
| `secret_uses` | The audit trail, above |

## Not in v1

- The desktop app ("Run on my Mac") getting secrets.
- AWS KMS envelope encryption (with hosting).
- Secrets for plugins or databases: these are environment variables for sandboxes only. Plugins and databases keep their own credentials (`contracts/plugins.md`, `contracts/data-sources.md`).
- Masking values the agent changed (encoded, split or reversed): only the value as saved, and its JSON-escaped form, are masked.
