# Product API

What `apps/api` serves to the web app, the desktop app and MCP clients.

- **Base URL:** `API_PUBLIC_URL` (development: http://api.otterflo.localhost:4300).
- **Format:** JSON. The OpenAPI document is served at `/docs/openapi.json` and browsable at `/docs`.
- **Auth:** Better Auth cookie sessions for the web app (cookie prefix `otterflo`). Workspace API keys (`Authorization: Bearer ofk_…`) for MCP clients and scripts.
- **Errors:** `{ "error": { "code": "not_found", "message": "…" } }` with the matching HTTP status. Codes: `unauthorized`, `forbidden`, `not_found`, `invalid`, `conflict`, `last_owner` (409: the change would leave a workspace without an owner), `storage_unavailable`, `rate_limited` (429), `internal` (500).
- **Calls made with an API key** act as the key's owner. Storage tokens and chat messages record them as `<key name> for <person>` (agent id `api-key`).
- **IDs:** Better Auth ids are strings. Workspace ids are UUIDs, because the storage service keys on them.

## Auth

Better Auth, mounted at `/api/auth`. The web app uses the Better Auth React client with the organization and API key client plugins.

| Feature | Behaviour |
|---|---|
| Email and password | Sign up, sign in, sign out. Email verification is off in development |
| Google | Enabled when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set |
| Session | `GET /api/auth/get-session` |
| Active workspace | `organization.setActive` (the session's `activeOrganizationId`) |

## Me

`GET /v1/me`

```json
{
  "user": { "id": "u_…", "name": "Priya Shah", "email": "priya@example.com", "image": null },
  "workspaces": [{ "id": "0b9c…", "name": "Northwind", "slug": "northwind", "role": "owner", "plan": null }],
  "activeWorkspaceId": "0b9c…"
}
```

`plan` is as on Workspace (below).

## Workspaces

A workspace is a Better Auth organization. Creating one through this endpoint also creates its storage workspace and the **General** team folder, and makes it the active workspace.

| Method and path | Body | Returns |
|---|---|---|
| `POST /v1/workspaces` | `{ "name": "Northwind", "slug"?: "northwind" }` | `201` Workspace |
| `GET /v1/workspaces/:id` | | Workspace |
| `PATCH /v1/workspaces/:id` | `{ "name"?, "slug"? }` (owner, admin) | Workspace |
| `GET /v1/workspaces/:id/members` | | `Member[]`, oldest membership first |
| `PATCH /v1/workspaces/:id/members/:userId` | `{ "role": "owner" \| "admin" \| "member" }` (owner, admin) | Member |
| `DELETE /v1/workspaces/:id/members/:userId` | (owner, admin; anyone for themselves) | `204` |

Workspace: `{ id, name, slug, role, plan, createdAt }`. Roles: `owner`, `admin`, `member`. `plan` is `string | null`. It is `null` until billing exists; nothing stores it yet.

### Members

Member: `{ userId, name, email, image, role, teamIds, lastActiveAt }`.

- `teamIds`: their teams besides General, among the teams the caller can see. As with folder access, owners and admins see every team's members, and a member sees only the teams they belong to.
- `lastActiveAt`: when they last made a request in this workspace, or `null`. A session request counts for the workspace in its path (`/v1/workspaces/:id/…`), else for the session's active workspace. An API key counts for its own workspace, over REST and MCP. Run tokens (`ofr_…`) and Better Auth's routes don't count. It is written at most once per 5 minutes per member, so it can be up to 5 minutes behind.

Changing roles and removing people needs a signed-in person, not an API key.

| Who | Changes roles of | Removes |
|---|---|---|
| Owner | Anyone, to any role | Anyone |
| Admin | Members and admins, to admin or member | Members and admins |
| Member | Nobody | Only themselves (leaving) |

- A workspace always keeps an owner. Demoting or removing the last owner, themselves included, answers `409` `last_owner`. Other changes the table doesn't allow answer `403` `forbidden`.
- Removing someone deletes their team memberships and stops the runs they started in the workspace, as stopped by the person who removed them. The workspace is no longer active in their sessions. Their API keys are kept; the keys and their sessions stop working there, because every request checks membership.
- Better Auth's `organization.removeMember`, `organization.updateMemberRole` and `organization.leave` answer `404`: they would skip this cleanup.

### Invitations

Better Auth organization invitations. The email goes out over `SMTP_URL` (Mailpit in development) with a link to `WEB_URL/invite/:invitationId`. Invitations expire after 7 days.

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/invitations` | | owner, admin | Pending invitations |
| `POST /v1/workspaces/:id/invitations` | `{ "email", "role": "admin" \| "member", "teamIds"?: [] }` | owner, admin | `201` Invitation |
| `DELETE /v1/workspaces/:id/invitations/:invitationId` | | owner, admin | `204` |

Invitation: `{ id, email, role, teamIds, status, expiresAt, createdAt, invitedBy: { userId, name } }`. `createdAt` is when it was sent. The invitee accepts with the Better Auth client (`organization.acceptInvitation`); accepting adds them to `teamIds`. Creating an invitation needs a signed-in person (Better Auth requires a session); API keys can list and cancel invitations.

## Teams (team folders)

Each team owns one share root, its folder in the storage service. **General** is a team that every member belongs to implicitly: there are no membership rows for it, and `teamIds` lists never include it.

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/teams` | | members | `Team[]` |
| `POST /v1/workspaces/:id/teams` | `{ "name", "color", "key"? }` | owner, admin | `201` Team |
| `PATCH /v1/workspaces/:id/teams/:teamId` | `{ "name"?, "color"?, "key"? }` | owner, admin | Team |
| `POST /v1/workspaces/:id/teams/:teamId/members` | `{ "userId" }` | owner, admin | `204` |
| `DELETE /v1/workspaces/:id/teams/:teamId/members/:userId` | | owner, admin | `204` |

Team: `{ id, name, key, color, rootId, isGeneral, memberCount, isMember }`. Renaming a team renames its folder. `key` is the prefix of the team's task IDs (`MKT` in `MKT-12`); see `contracts/tasks-api.md`.

`color` is one of `indigo`, `violet`, `magenta`, `red`, `orange` or `saffron`. The web app maps each to a gradient square (packages/ui `team-colors`).

## Storage access tokens

| Method and path | Returns |
|---|---|
| `POST /v1/workspaces/:id/storage-token` | `200` `{ "token", "expiresAt", "storageUrl" }` |
| `GET /.well-known/jwks.json` (public) | JWK Set |

The token format is in `contracts/access-token.md`. Roots granted:

| Role | `roots` |
|---|---|
| owner, admin | `{ "*": ["list", "read", "write"] }` |
| member | General plus each team they belong to: `["list", "read", "write"]` |

Clients refresh the token a minute before `expiresAt`.

## Chats

A message can start an agent run, and the agent's replies are saved as messages. Runs, their events and approvals are in `contracts/agent-runs.md`.

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/chats` | | The caller's chats, most recently active first |
| `POST /v1/workspaces/:id/chats` | `{ "title"? }` | `201` Chat |
| `GET /v1/chats/:chatId` | | Chat |
| `GET /v1/chats/:chatId/messages` | | `Message[]`, oldest first |
| `POST /v1/chats/:chatId/messages` | `{ "content", "attachments"?: [{ "nodeId" }], "agent"?: { "id", "model"? } }` | `201` Message. Starts a run when an agent answers in the chat (`contracts/agent-runs.md`); `409` while one is still going |

- Chat: `{ id, workspaceId, title: string | null, createdBy, agentId: string | null, createdAt, updatedAt }`. `title` is null until set; the UI shows "New chat". `agentId` is the agent that answers here: the last one a message named, or null for the workspace's default agent.
- Message: `{ id, chatId, role: "user" | "assistant" | "tool", content, attachments: [{ nodeId }], author: { userId, agent: { id, name } | null, name }, runId: string | null, createdAt }`. `runId` is the run a person's message started, or the run an agent's message came from.

## API keys (for MCP clients)

Better Auth API key plugin. Each key belongs to one person and one workspace (`metadata.workspaceId`). Prefix `ofk_`.

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/api-keys?scope=` | | `ApiKey[]`, newest first, without secrets. `scope` is `mine` (the default: the caller's keys) or `all` (everyone's keys in the workspace, owners and admins only; members get `403`) |
| `POST /v1/workspaces/:id/api-keys` | `{ "name" }` | `201` `{ id, name, key, createdAt }`; `key` is shown once |
| `DELETE /v1/workspaces/:id/api-keys/:keyId` | | `204`. Members delete their own keys; owners and admins delete any key in the workspace. Someone else's key answers `404` to a member |

ApiKey: `{ id, name, start, createdAt, lastUsedAt, lastUsedBy, createdBy: { userId, name } }`.

- `start` is the key's first characters (`ofk_3f9a`), so people can tell keys apart.
- `createdBy` is the person who made the key, whom it acts as.
- `lastUsedBy` is `{ id, name }` of the agent that last used the key, from the MCP client's `clientInfo` (`{ "id": "claude-code", "name": "Claude Code" }`). It is `null` when the key was last used over plain REST, or never.
- Keys are created and deleted by a signed-in person, not with an API key.

## MCP server

`/mcp`: the MCP Streamable HTTP transport. Auth is `Authorization: Bearer <workspace API key>`. Agent runs use a run token instead (`Bearer ofr_…`, minted per run; `contracts/agent-runs.md`), which acts as the run's person and agent. The server acts as the key's owner, with the agent taken from the MCP client's `initialize` request (`clientInfo.name`, for example `claude-code`). Every write is recorded as "<agent> for <person>".

Tools. Paths are workspace paths; the first segment is the team folder, as in `/General/notes.md`.

| Tool | Input | Result |
|---|---|---|
| `list_files` | `{ path?: "/", depth?: 1–5 (default 2) }` | Folders and files with size, version and updated time |
| `read_file` | `{ path, version? }` | UTF-8 text. Binary files return metadata only |
| `write_file` | `{ path, content, baseVersion? }` | Creates or updates the file and returns the new version. A stale `baseVersion` returns an error with the current version |
| `search_files` | `{ query }` | Files and folders whose name matches |
| `list_versions` | `{ path }` | Versions, with who made each and when |
| `restore_version` | `{ path, version }` | Rewinds the file (adds a new version) |

To connect Claude Code:

```
claude mcp add --transport http otterflo http://api.otterflo.localhost:4300/mcp --header "Authorization: Bearer ofk_…"
```

Codex and other clients: add a Streamable HTTP MCP server with the same URL and header.

## Health

`GET /health` returns `{ "status": "ok" }`.
