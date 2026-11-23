# Product API

What `apps/api` serves to the web app, the desktop app and MCP clients.

- **Base URL:** `API_PUBLIC_URL` (development: http://api.otterflo.localhost:4300).
- **Format:** JSON. The OpenAPI document is served at `/docs/openapi.json` and browsable at `/docs`.
- **Auth:** Better Auth cookie sessions for the web app (cookie prefix `otterflo`). Workspace API keys (`Authorization: Bearer ofk_…`) for MCP clients and scripts.
- **Errors:** `{ "error": { "code": "not_found", "message": "…" } }` with the matching HTTP status. Codes: `unauthorized`, `forbidden`, `not_found`, `invalid`, `conflict`, `last_owner` (409: the change would leave a workspace without an owner), `storage_unavailable`, `unavailable` (503: something the API needs, such as the agent queue, is down for a moment; try again), `rate_limited` (429), `internal` (500).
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

Browsers may call only the Better Auth routes the web app uses. Every other route answers `404`, naming the product API route to use where there is one: workspaces, members, teams, invitations and API keys go through the product API. The routes:

- Signing up, in and out: `/sign-up/email`, `/sign-in/email`, `/sign-in/social`, `/callback/:id`, `/sign-out`, `/error`.
- Links in emails: `/verify-email`, `/request-password-reset`, `/reset-password`, `/reset-password/:token`.
- The session and the account settings: `/get-session`, `/list-sessions`, `/revoke-other-sessions`, `/update-user`, `/change-password`, `/list-accounts`, `/link-social`, `/unlink-account`.
- The active workspace and the invitation page: `/organization/set-active`, `/organization/get-invitation`, `/organization/accept-invitation`, `/organization/reject-invitation`.

The API calls Better Auth's other routes itself, from the server.

`GET /v1/auth/providers` (public, no session needed) says which sign-in methods there are besides email and password, so the sign-in page can show them: `{ "google": boolean }`.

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
- Removing someone deletes their team memberships and their API keys for the workspace, and stops the runs they started in it, as stopped by the person who removed them. Their keys for other workspaces stay. The workspace is no longer active in their sessions, and their sessions stop working there, because every request checks membership.
- Better Auth's `organization.removeMember`, `organization.updateMemberRole` and `organization.leave` answer `404`: they would skip this cleanup.

### Invitations

Better Auth organization invitations. The email goes out over `SMTP_URL` (Mailpit in development) with a link to `WEB_URL/invite/:invitationId`. Invitations expire after 7 days.

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/invitations` | | owner, admin | Pending invitations |
| `POST /v1/workspaces/:id/invitations` | `{ "email", "role": "admin" \| "member", "teamIds"?: [] }` | owner, admin | `201` Invitation |
| `DELETE /v1/workspaces/:id/invitations/:invitationId` | | owner, admin | `204`. `409` when the invitee already accepted or declined it |

Invitation: `{ id, email, role, teamIds, status, expiresAt, createdAt, invitedBy: { userId, name } }`. `createdAt` is when it was sent. The invitee accepts with the Better Auth client (`organization.acceptInvitation`); accepting adds them to `teamIds`. Creating an invitation needs a signed-in person (Better Auth requires a session); API keys can list and cancel invitations.

- `role` is exactly `admin` or `member`. Nothing creates an invitation for an owner, Better Auth's own calls included.
- Only the person an invitation is for (by email) can read, accept or decline it (`organization.getInvitation`, `acceptInvitation`, `rejectInvitation`). Anyone else gets `403`. An invitation that expired, was canceled or was answered can't be accepted (`400`).
- Canceling changes only a pending invitation, even when the invitee answers at the same moment. One they already accepted or declined answers `409`; one already canceled answers `204` again.
- Inviting an address that has a pending invitation cancels it and sends a new one, with the new role and teams.
- Better Auth's `organization.inviteMember`, `organization.listInvitations`, `organization.cancelInvitation` and `organization.getFullOrganization` answer `404`.

## Teams (team folders)

Each team owns one share root, its folder in the storage service. **General** is a team that every member belongs to implicitly: there are no membership rows for it, and `teamIds` lists never include it.

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/teams` | | members | `Team[]` |
| `POST /v1/workspaces/:id/teams` | `{ "name", "color", "icon"?, "key"? }` | owner, admin | `201` Team |
| `PATCH /v1/workspaces/:id/teams/:teamId` | `{ "name"?, "color"?, "icon"?, "key"? }` | owner, admin | Team |
| `POST /v1/workspaces/:id/teams/:teamId/members` | `{ "userId" }` | owner, admin | `204` |
| `DELETE /v1/workspaces/:id/teams/:teamId/members/:userId` | | owner, admin | `204` |

Team: `{ id, name, key, color, icon, rootId, isGeneral, memberCount, isMember }`. Renaming a team renames its folder. `key` is the prefix of the team's task IDs (`MKT` in `MKT-12`); see `contracts/tasks-api.md`.

`color` is one of `indigo`, `violet`, `magenta`, `red`, `orange` or `saffron`. The web app maps each to a gradient square (packages/ui `team-colors`). General starts saffron; General teams made before this keep their colour.

`icon` is what the team's square shows: `home`, `megaphone`, `chart`, `code`, `data`, `support`, `design`, `money`, `legal`, `briefcase` or `people`. A new team without one gets the icon its name suggests, as the sample teams do:

| Team | `icon` |
|---|---|
| General | `home` |
| Marketing (and brand, growth, content, social) | `megaphone` |
| Sales (and revenue, deals, partners) | `chart` |
| Development (and engineering, code, platform, infra, product) | `code` |
| Customer data (and analytics, insights, research) | `data` |
| Customer success (and support, service, help) | `support` |
| Design, creative, UX, UI | `design` |
| Finance, accounting, billing | `money` |
| Legal, compliance, contracts | `legal` |
| Operations, business | `briefcase` |
| Anything else | `people` |

New icons need no migration: the API checks the list (`src/teams/lib/team-icons.ts`).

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
| `GET /v1/chats/:chatId/messages?before=&limit=` | | `Message[]`, oldest first. Without either, every message. `limit` (1–200): the newest that many. `before` (a message id): only the messages before it, 50 unless `limit` says otherwise; page back with the id of the oldest message you have, until a page comes back short. `400` when `before` is not a message in this chat |
| `POST /v1/chats/:chatId/messages` | `{ "content", "attachments"?: [{ "nodeId" }], "agent"?: { "id", "model"? } }` | `201` Message. Starts a run when an agent answers in the chat (`contracts/agent-runs.md`); `409` while one is still going; `503` `unavailable` when the run could not be queued (the message is kept, the run fails) |

- Chat: `{ id, workspaceId, title: string | null, createdBy, agentId: string | null, createdAt, updatedAt, activeRun }`. `title` is null until set; the UI shows "New chat". `agentId` is the agent that answers here: the last one a message named, or null for the workspace's default agent. `activeRun` is `{ id, status }` of the chat's run that is still going (`queued`, `running` or `waiting_approval`), or null: for the "working" dot. A person's own runs, chat and task runs alike, are in `GET /v1/workspaces/:id/runs?startedBy=me` (`contracts/agent-runs.md`).
- Message: `{ id, chatId, role: "user" | "assistant" | "tool", content, attachments: [{ nodeId }], author: { userId, agent: { id, name } | null, name }, runId: string | null, createdAt }`. `runId` is the run a person's message started, or the run an agent's message came from.

## Agents

`GET /v1/workspaces/:id/agents` lists every agent Otterflo knows, for pickers: what this server can start, the workspace's switch, logos and models. `PATCH /v1/workspaces/:id/agents/:agentId` with `{ enabled }` turns one on or off for the workspace. Both are in `contracts/agent-runs.md`, "Agents list".

## File reviews (Keep and Rewind)

What each person did with an agent's changes to a file: kept them, or rewound them. Stored on the server, so review state follows the person across browsers and devices. A person reads and writes only their own.

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/file-reviews?nodeIds=` | | `200` FileReview[], the caller's, newest first. `nodeIds`: node ids separated by commas (at most 500); without it, every review of the caller's in the workspace (at most 5000) |
| `PUT /v1/workspaces/:id/file-reviews/:nodeId` | `{ "version", "decision": "kept" \| "rewound", "agent"?: { "id", "name" }, "rewoundTo"? }` | `200` FileReview |

- FileReview: `{ nodeId, version, decision, agent, rewoundTo, decidedAt }`. `version` is the newest version reviewed: it and every version before it count as reviewed, as the web app's local `kept` map did (`{ [nodeId]: version }`). `agent` is the agent whose changes these were, as the client saw them on the versions. `rewoundTo` is, for `rewound`, the version the file went back to.
- A PUT keeps the newest version: an older `version` changes nothing and answers the record as it is; the same version takes the new decision.
- The file must be one the caller can see now, and `version` (and `rewoundTo`) must exist: `404` for a file they can't see or that is gone, `400` for a folder, a version that doesn't exist yet, or `rewoundTo` with `kept`.
- Rewind itself is still the storage service's restore (`POST /v1/nodes/{nodeId}/restore`); this only records what the person did.

## Move tickets

Moving a node into another team folder needs a move ticket (`contracts/access-token.md`, "Move tickets"). Moves inside one team folder need none.

| Method and path | Body | Returns |
|---|---|---|
| `POST /v1/workspaces/:id/move-tickets` | `{ "nodeId", "parentId" }` | `201` `{ "ticket", "expiresAt" }`. Tickets live 2 minutes |

- The API reads both nodes as the caller and checks they can write both team folders. A node or folder they can't see answers `404`; `403` when they can see a team folder but not change it.
- `400` for a team folder itself (it doesn't move), a target that is a file, or a move within one team folder.
- The client then moves the node on the storage service with its access token and the ticket: `PATCH /v1/nodes/{nodeId}` `{ "parentId", "moveTicket" }`.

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
- A person's keys for a workspace are deleted when they leave it or are removed from it.

## MCP server

`/mcp`: the MCP Streamable HTTP transport. Auth is `Authorization: Bearer <workspace API key>`. Agent runs use a run token instead (`Bearer ofr_…`, minted per run; `contracts/agent-runs.md`), which acts as the run's person and agent. The server acts as the key's owner, with the agent taken from the MCP client's `initialize` request (`clientInfo.name`, for example `claude-code`). A client the agent registry knows, by its id or another name it goes by (`codex-mcp-client` is Codex, `claude-ai` is Claude), is that agent, so the tasks assigned to it reach it through `next_task`. Every write is recorded as "<agent> for <person>".

- **Sessions.** `initialize` answers with an `Mcp-Session-Id`. A key or a run token keeps at most 50 sessions: opening another ends the one used least recently, which then answers `404`, and the client starts a new one. A key's session lasts 7 days past its last use. A run token's lasts no longer than the token, and ends with the run. A session sent with another key or token answers `404`, on `POST` and `DELETE`.
- **Requests.** A run token gets the same budget as an API key: 600 requests a minute, then `429` `rate_limited`.
- **Task runs.** A task run's token reaches its task's team only, as the task is now. Its file tools get a storage token for that team's folder alone. `list_tasks`, `next_task` and `create_task` work in that team; naming another team is a tool error. `get_task` and `update_task` answer a tool error for a task outside it. A chat run's token reaches what its person does.

Tools. Paths are workspace paths; the first segment is the team folder, as in `/General/notes.md`.

| Tool | Input | Result |
|---|---|---|
| `list_files` | `{ path?: "/", depth?: 1–5 (default 2) }` | Folders and files with size, version and updated time, as a tree reads. At most 500, the shallowest levels first; `truncated: true` when there were more. A file's path lists that file. The storage service lists them (`GET /v1/tree?under=&depth=&limit=`), so the whole tree is never fetched |
| `read_file` | `{ path, version? }` | UTF-8 text. Binary files return metadata only. A version over 1 MiB, the latest or an earlier one, returns its details and a note, and is never read. A `version` the file doesn't have is a tool error |
| `write_file` | `{ path, content, baseVersion? }` | Creates or updates the file and returns the new version. A stale `baseVersion` returns an error with the current version |
| `search_files` | `{ query }` | Files and folders whose name contains the query, ignoring case. At most 50, the shallowest first; `truncated: true` when there were more (`GET /v1/tree?match=&limit=`) |
| `list_versions` | `{ path }` | Versions, with who made each and when |
| `restore_version` | `{ path, version }` | Rewinds the file (adds a new version) |

To connect Claude Code:

```
claude mcp add --transport http otterflo http://api.otterflo.localhost:4300/mcp --header "Authorization: Bearer ofk_…"
```

Codex and other clients: add a Streamable HTTP MCP server with the same URL and header.

## Health

`GET /health` returns `{ "status": "ok" }`.
