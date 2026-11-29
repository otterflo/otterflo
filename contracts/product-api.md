# Product API

What `apps/api` serves to the web app, the desktop app and MCP clients.

- **Base URL:** `API_PUBLIC_URL` (development: http://api.otterflo.localhost:4300).
- **Format:** JSON. The OpenAPI document is served at `/docs/openapi.json` and browsable at `/docs`.
- **Auth:** Better Auth cookie sessions for the web app (cookie prefix `otterflo`). The desktop app's sessions as bearer tokens (`Authorization: Bearer ofd_…`, "Desktop sign-in"). Workspace API keys (`Authorization: Bearer ofk_…`) for MCP clients and scripts.
- **Errors:** `{ "error": { "code": "not_found", "message": "…" } }` with the matching HTTP status. Codes: `unauthorized`, `forbidden`, `not_found`, `invalid`, `conflict`, `last_owner` (409: the change would leave a workspace without an owner), `storage_unavailable`, `unavailable` (503: something the API needs, such as the agent queue or a free database connection, is not there for a moment; try again), `rate_limited` (429), `invalid_grant` (400: a desktop sign-in code that is wrong, used or expired, or a wrong verifier), `internal` (500).
- **Calls made with an API key** act as the key's owner. Storage tokens and chat messages record them as `<key name> for <person>` (agent id `api-key`).
- **IDs:** Better Auth ids are strings. Workspace ids are UUIDs, because the storage service keys on them.

## Auth

Better Auth, mounted at `/api/auth`. The web app uses the Better Auth React client with the organization and API key client plugins.

| Feature | Behavior |
|---|---|
| Email and password | Sign up, sign in, sign out. Email verification is off in development |
| Google | Enabled when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set |
| Session | `GET /api/auth/get-session` |
| Desktop app | Desktop sign-in ("Desktop sign-in", below) makes a session per device, used as a bearer token (`Authorization: Bearer ofd_…`) on the product API and on Better Auth's routes. Only those sessions work as bearer tokens; Better Auth's `bearer` plugin is not used |
| Active workspace | `organization.setActive` (the session's `activeOrganizationId`). The web app keeps it in step with the workspace in the URL; requests never depend on it ("One workspace per request", below) |

Browsers may call only the Better Auth routes the web app uses. Every other route answers `404`, naming the product API route to use where there is one: workspaces, members, teams, invitations and API keys go through the product API. The routes:

- Signing up, in and out: `/sign-up/email`, `/sign-in/email`, `/sign-in/social`, `/callback/:id`, `/sign-out`, `/error`.
- Email codes (`contracts/onboarding.md`, "Sign up"): `/email-otp/send-verification-otp` (only `type: "sign-in"`; any other type answers `400`) and `/sign-in/email-otp`, which makes a verified account for a new address.
- Links in emails: `/verify-email`, `/request-password-reset`, `/reset-password`, `/reset-password/:token`.
- The session and the account settings: `/get-session`, `/revoke-other-sessions`, `/update-user`, `/change-password`, `/list-accounts`, `/link-social`, `/unlink-account`. `/list-sessions` answers `404` ("Your devices are listed by GET /v1/me/devices."): it would hand every session's token to the page.

The fields people set themselves are checked before Better Auth sees them, on `/sign-up/email` and `/update-user`. A value that doesn't fit answers `400` with `code: "INVALID_FIELD"` and a message that says why:

- `name`: trimmed, then 1 to 100 characters.
- `image`: `null` for none, or an `http` or `https` URL of at most 2048 characters.
- `email` (sign-up): at most 254 characters.
- Only each route's own fields: `name` and `image` on `/update-user`; `name`, `email`, `password`, `image`, `callbackURL` and `rememberMe` on `/sign-up/email`; `email`, `otp` and `name` on `/sign-in/email-otp`. Anything else (`emailVerified`, say) answers `400`.
- A name and picture from Google are made to fit instead: the name cut to 100 characters, a picture that isn't an http(s) URL dropped.
- The active workspace and the invitation page: `/organization/set-active`, `/organization/get-invitation`, `/organization/accept-invitation`, `/organization/reject-invitation`.

The API calls Better Auth's other routes itself, from the server.

**A busy database.** A request waits at most 5 seconds for a database connection. Past that it answers `503`: `unavailable` on the product API, and `{ "code": "UNAVAILABLE", "message" }` (Better Auth's own error shape) on `/api/auth`. Try again in a moment. A connection the database ends (a restart, a failover) fails only the request using it; the next one gets a new connection. The server also ends a session left idle inside a transaction for 60 seconds.

### Desktop sign-in

The desktop app signs in through the browser with PKCE (`contracts/desktop.md`, "Signing in", which has the whole flow and the rules).

| Method and path | Auth | Body | Returns |
|---|---|---|---|
| `POST /v1/desktop/grants` | A browser's cookie session only | `{ "challenge", "device" }` | `201` `{ "code", "expiresAt" }`. The code is single-use and works for 2 minutes |
| `POST /v1/desktop/token` | None | `{ "code", "verifier" }` | `200` `{ "token", "expiresAt", "user": { "id", "name", "email" } }`: a new session for the device, `token` its bearer token (`ofd_…`) |

- `challenge`: the PKCE S256 challenge, 43 base64url characters. `device`: the device name, trimmed, 1 to 64 characters, without control characters or characters that reorder text. Otherwise `400` `invalid`.
- Grants: `403` for an API key, a run token or a desktop session; `409` `conflict` when the challenge was granted before (the link was used).
- Token: `400` `invalid_grant` for a wrong, used or expired code or a wrong verifier; the first try spends the code.
- Each route takes 3 requests every 10 seconds from one address (`429` `rate_limited` with `Retry-After`).
- A desktop session is listed in Devices as "the Otterflo app on <device>", and only it may label storage tokens ("Storage access tokens").

`GET /v1/auth/providers` (public, no session needed) says which sign-in methods there are besides email and password, so the sign-in page can show them: `{ "google": boolean }`.

**Google's tokens at rest** (decided 2026-11-25). The access, refresh and id tokens Google sign-in returns are stored encrypted in `accounts`, with `BETTER_AUTH_SECRET` (XChaCha20-Poly1305): Better Auth's `account.encryptOAuthTokens` encrypts the access and refresh tokens, and an account hook encrypts the id token the same way (`src/auth/lib/oauth-tokens.ts`), since Better Auth stores that one as given. Otterflo never reads them. Migration `1795413300300` cleared the plain tokens stored before; the next Google sign-in stores fresh, encrypted ones. Sign-in, connecting and disconnecting Google work as before. Changing `BETTER_AUTH_SECRET` makes stored tokens unreadable, which nothing needs; rotate with `BETTER_AUTH_SECRETS` instead.

### Data retention

A daily sweep (`src/retention`) keeps only what the Privacy Policy says (its "How long we keep information"; the policy is on the website, in its own repository, `otterflo/otterflo-website`):

| What | When | How |
|---|---|---|
| Sign-in session records, with their IP address and browser | Within 90 days after they end | Signing out (or Sign out the others) deletes a session at once; an expired one is deleted by 90 days after its `expires_at` |
| A company lookup's email address and client address (`contracts/onboarding.md`, "Company lookup") | Up to 30 days after the lookup | Cleared on a lookup a workspace was made from, which keeps its row; any other lookup is deleted |
| A plugin action: what an agent did with an app account, in a line (`contracts/plugins.md`, "Actions") | 90 days after the call | Deleted |

The sweep runs once a day, so it takes what is a day short of each limit (sessions that ended 89 days ago or more, lookups 29 days old or more, plugin actions 89 days old or more): whatever reaches the limit is gone by then.

- Every API instance checks each hour. The one that takes the Redis lock `otterflo:retention:daily` (for 23 hours) sweeps, so one sweep runs a day however many instances there are. While Redis is down, no instance sweeps; they check again in an hour.
- Each statement changes at most 1,000 rows, chosen `FOR UPDATE SKIP LOCKED`, and runs again until fewer are left. A step that fails is logged and tried the next day; the other steps still run.

### Settings · Account

Each row of the Account page, and what the web app calls for it. Better Auth's routes are at `/api/auth`, with the Better Auth client.

| Row | Read | Change |
|---|---|---|
| Name | `GET /v1/me` (`user.name`) | `POST /api/auth/update-user` `{ name }` |
| Password | `GET /api/auth/list-accounts`: a `credential` account means they have one | `POST /api/auth/change-password` `{ currentPassword, newPassword, revokeOtherSessions? }` (`400` `INVALID_PASSWORD` for a wrong current one). Without a password (Google only): `POST /api/auth/request-password-reset` `{ email, redirectTo }`, whose emailed link sets one and signs them out everywhere |
| Google | `GET /v1/auth/providers` (`google`: the server offers it) and `GET /api/auth/list-accounts` (a `google` account: connected) | Connect: `POST /api/auth/link-social` `{ provider: "google", callbackURL }`. Disconnect: `POST /api/auth/unlink-account` `{ accountId }`, the `google` account's `id`. It needs a session from the last 24 hours (`403` `SESSION_NOT_FRESH`: sign in again), and refuses the last way to sign in (`400` `FAILED_TO_UNLINK_LAST_ACCOUNT`) |
| Devices | `GET /v1/me/devices` | Sign out the others: `POST /api/auth/revoke-other-sessions` |
| Suggest me to colleagues on my domain | `GET /v1/me/settings` (`suggestToColleagues`, `true` by default) | `PATCH /v1/me/settings` `{ suggestToColleagues }`. Off, onboarding never suggests them to colleagues (`contracts/onboarding.md`, "People"). Signed-in people only: an API key gets `403` |

Better Auth's `GET /api/auth/list-sessions` is closed to browsers (`404`): it returned every session's token and needed a session from the last 24 hours. The Devices row uses `GET /v1/me/devices`.

## Me

`GET /v1/me`

```json
{
  "user": { "id": "u_…", "name": "Alex Morgan", "email": "alex@example.com", "image": null },
  "workspaces": [{ "id": "0b9c…", "name": "Acme", "slug": "acme", "role": "owner", "plan": null, "logo": "http://api.otterflo.localhost:4300/v1/workspaces/0b9c…/avatar?v=1795500000000", "color": "#1F7A4D", "lastActiveAt": "2026-11-24T09:12:00.000Z" }],
  "activeWorkspaceId": "0b9c…"
}
```

- `slug`, `plan`, `logo` and `color` are as on Workspace (below). `slug` is the workspace's address in the web app, `WEB_URL/w/{slug}` (`contracts/web-addresses.md`).
- `lastActiveAt`: when the caller last made a request in the workspace, as Member's `lastActiveAt` ("Members"), or null. The workspace picker (W90) shows it.
- `activeWorkspaceId`: the session's active workspace. The web app keeps it in step with the workspace in the URL, for older clients, and never decides by it: each tab acts in the workspace in its URL.

### One workspace per request

Every request that acts in a workspace names it: in its path (`/v1/workspaces/:id/…`), by the item it names (a chat, a run, a routine, a plugin belongs to one workspace), or with `?workspaceId=` (task routes, by readable ID). A session's active workspace never decides, so two tabs on two workspaces each act in their own. An API key and a run token act in their own workspace.

- `/v1/tasks/:taskId…` (`contracts/tasks-api.md`): a signed-in person in more than one workspace must pass `?workspaceId=` (`400` `invalid` otherwise); someone in one workspace may leave it out.
- `lastActiveAt` counts a session request for the workspace in its path or its `?workspaceId=` ("Members").

### Devices

`GET /v1/me/devices`: where the signed-in person is signed in, for Settings · Account.

```json
{
  "count": 2,
  "devices": [
    { "name": "Chrome on macOS", "lastActiveAt": "2026-11-23T09:12:00.000Z", "current": true },
    { "name": "Safari on iPhone", "lastActiveAt": "2026-11-22T18:40:00.000Z", "current": false }
  ]
}
```

- Their live sessions, one device per user agent: two sessions in one browser are one device. `count` is how many devices, this one included.
- `name` comes from the user agent: "Chrome on macOS", "Safari on iPhone", "Edge on Windows". A session made by desktop sign-in is "the Otterflo app on Alex's Mac", after the device it was made for, and its sessions are one device per device name. Another user agent that names Otterflo is "the Otterflo app"; one that says nothing useful is "Unknown device".
- `lastActiveAt` is when one of its sessions last signed in or refreshed, to within a day (sessions refresh once a day). `current` marks the device of this request; it comes first, then the most recently active.
- Only the caller's own sessions, and no tokens, session ids or addresses, so it needs no fresh sign-in. Signed-in people only: an API key gets `403`.
- Signing out the other devices is Better Auth's `POST /api/auth/revoke-other-sessions`.

## Workspaces

A workspace is a Better Auth organization. Creating one through this endpoint also creates its storage workspace and the **General** team folder, and makes it the active workspace.

| Method and path | Body | Returns |
|---|---|---|
| `POST /v1/workspaces` | `{ "name": "Acme", "slug"?: "acme" }` | `201` Workspace |
| `GET /v1/workspaces/:id` | | Workspace |
| `PATCH /v1/workspaces/:id` | `{ "name"?, "slug"? }` (owner, admin) | Workspace. A new `slug` follows "Workspace addresses" (below) |
| `GET /v1/workspace-addresses/check?slug=&workspaceId=` | | `{ slug, available, reason }` ("Workspace addresses") |
| `GET /v1/workspace-addresses/:slug` | | Address ("Workspace addresses") |
| `POST /v1/workspace-addresses/:slug/join-requests` | | `201` JoinRequest ("Asking to join") |
| `GET /v1/workspaces/:id/members` | | `Member[]`, oldest membership first |
| `PATCH /v1/workspaces/:id/members/:userId` | `{ "role": "owner" \| "admin" \| "member" }` (owner, admin) | Member |
| `DELETE /v1/workspaces/:id/members/:userId` | (owner, admin; anyone for themselves) | `204` |

Workspace: `{ id, name, slug, role, plan, logo, color, createdAt }`. Roles: `owner`, `admin`, `member`. `plan` is `string | null`. It is `null` until billing exists; nothing stores it yet.

- `logo`: the workspace's avatar, set in onboarding (`contracts/onboarding.md`, "Company"): the absolute URL of `GET /v1/workspaces/:id/avatar`, which serves it to members from the storage service, with a version (`?v=…`) that changes with the logo. Null when it has none: show the name's initial.
- `color`: its brand color, `#RRGGBB`, set in onboarding. Null when unset.
- Onboarding (the company lookup, the workspace it sets up, teams, people, domain join and the first result) is in `contracts/onboarding.md`.

### Workspace addresses

A workspace's `slug` is its address in the web app, `WEB_URL/w/{slug}`; every workspace page and every link into one carries it (`contracts/web-addresses.md`). Owners and admins change it in Settings › General (W88) with `PATCH /v1/workspaces/:id` `{ slug }`; onboarding picks one (`contracts/onboarding.md`, "Company").

- **The rules** (`400` `invalid`, with a message that says which): 1 to 48 lowercase letters, digits and dashes, starting and ending with a letter or digit. Some are reserved, for the app's own names and the public pages' domains to come: `admin`, `api`, `app`, `apps`, `assets`, `auth`, `billing`, `blog`, `docs`, `help`, `invite`, `login`, `mail`, `new`, `otterflo`, `settings`, `signin`, `signup`, `static`, `status`, `support`, `w`, `www`, `workspaces`, and `check` (the address check's own path, below). Workspaces that had one before keep it; nobody can take one now.
- **Taken** (`409` `conflict`): another workspace's slug, now or before.
- **Old slugs are kept forever** (`workspace_slugs`: every slug each workspace has had, its current one included; migration `1795390000100`). A changed slug's old one keeps opening the workspace (`/w/old` redirects to `/w/new`), and no other workspace can ever take it, by any path (the database refuses it). The workspace itself can take an old slug of its own back.
- A slug made from a name (`POST /v1/workspaces` without one, onboarding) skips taken and reserved slugs, adding a suffix (`acme-k3x9`).

`GET /v1/workspace-addresses/check?slug=&workspaceId=` checks a slug as someone types it (W88c, W91c). Signed-in people (`403` for an API key).

```json
{ "slug": "acme-hq", "available": false, "reason": "taken" }
```

- `reason` is null when it's available, else `invalid` (it breaks the rules), `reserved` or `taken`.
- With `workspaceId` (a workspace the caller is in; `404` otherwise), that workspace's own slug, now or before, counts as available.
- At most 60 checks and resolves together a minute per person; then `429` `rate_limited` with `Retry-After`.

`GET /v1/workspace-addresses/:slug` resolves an address, for the web app's `/w/{slug}` pages. Signed-in people (`403` for an API key); the same budget as checks.

```json
{
  "slug": "acme",
  "currentSlug": "acme-hq",
  "member": true,
  "workspace": { "id": "0b9c…", "name": "Acme Software", "slug": "acme-hq", "role": "owner", "plan": null, "logo": null, "color": "#4A12E0", "lastActiveAt": null },
  "joinRequest": null
}
```

- `slug` is the one asked about, `currentSlug` the workspace's slug now: different when `slug` is an old one. The web app then opens the same page under `currentSlug`.
- `member: true`: `workspace` is as in `GET /v1/me`.
- `member: false`: `workspace` is null. A non-member learns only that the address exists and its current slug, never the workspace's name, logo, members or id. `joinRequest` is their newest request to join it, as JoinRequest ("Asking to join"), or null.
- `404` `not_found` when no workspace has or had the slug, or it isn't one (W89c b).
- The answer never opens anything: every request in the workspace checks membership as before.

### Asking to join

Someone signed in who opens a link to a workspace they aren't in can ask to join (W89). Owners and admins see the request in their Inbox (`join_request`, "Inbox") and approve or deny it; approving adds them as a member.

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `POST /v1/workspace-addresses/:slug/join-requests` | | Signed in, not a member | `201` JoinRequest; `200` with the one pending already |
| `GET /v1/workspaces/:id/inbox/join-requests?status=&since=&limit=` | | Owners, admins (members get `[]`) | `200` InboxJoinRequest[], newest first |
| `POST /v1/workspaces/:id/join-requests/:requestId/approve` | | Owners, admins, signed in | `200` InboxJoinRequest |
| `POST /v1/workspaces/:id/join-requests/:requestId/deny` | | Owners, admins, signed in | `200` InboxJoinRequest |

- JoinRequest, what the person asking sees: `{ id, status, createdAt, expiresAt, answeredAt }`. `status` is `pending`, `approved`, `denied` or `expired`. A request is `expired` 30 days after it was made, unanswered.
- InboxJoinRequest, what owners and admins see: `{ kind: "join_request", request: { id, status, person: { userId, name, email, image, emailVerified }, createdAt, expiresAt, answeredAt, answeredBy: { userId, name } | null }, handledAt }`. `emailVerified` says whether the address is proven, so approvers know whom they let in.
- **Asking:** one pending request per person and workspace: asking again answers the pending one (`200`). A member gets `409` `conflict`. After a denial they can ask again 7 days later (`409` before, with a message that says so). At most 10 new requests a day per person, across workspaces (`429` `rate_limited`). `404` for an address no workspace has or had. An API key gets `403`.
- **Emails.** A new request emails each owner and admin (`SMTP_URL`) with a link to `WEB_URL/w/{slug}/inbox`. Approving emails the person a link to `WEB_URL/w/{slug}`.
- **Inbox:** `status=open` lists pending requests (Needs you); `handled` the ones the caller answered (`handledAt` is when); `all` (the default) both. `since`: only items made (handled ones: answered) at or after it. `limit` 1–200, default 100. An answer by another owner or admin, or an expiry, takes a request out of Needs you.
- **Approving** adds the person as `member`, in General only, as joining by domain does, and lifts a removal's domain join block (`workspace_join_blocks`), as an invitation does. Someone who became a member meanwhile stays as they are; the request is still marked approved.
- **Answering** a request that isn't pending answers `409` `conflict` (`error.details.status` says which: `approved`, `denied` or `expired`); one that isn't this workspace's, `404`. Approving and denying need a signed-in person: an API key gets `403`.

### Members

Member: `{ userId, name, email, image, role, teamIds, lastActiveAt }`.

- `teamIds`: their teams besides General, among the teams the caller can see. As with folder access, owners and admins see every team's members, and a member sees only the teams they belong to.
- `lastActiveAt`: when they last made a request in this workspace, or `null`. A session request counts for the workspace in its path (`/v1/workspaces/:id/…`), else for its `?workspaceId=`; other session requests don't count (the session's active workspace never decides: "One workspace per request"). An API key counts for its own workspace, over REST and MCP. Run tokens (`ofr_…`) and Better Auth's routes don't count. It is written at most once per 5 minutes per member, so it can be up to 5 minutes behind.

Changing roles and removing people needs a signed-in person, not an API key.

| Who | Changes roles of | Removes |
|---|---|---|
| Owner | Anyone, to any role | Anyone |
| Admin | Members and admins, to admin or member | Members and admins |
| Member | Nobody | Only themselves (leaving) |

- A workspace always keeps an owner. Demoting or removing the last owner, themselves included, answers `409` `last_owner`. Other changes the table doesn't allow answer `403` `forbidden`.
- Anyone can leave (`DELETE` with their own `userId`): members, admins, and owners while another owner stays. The last owner gets `409` `last_owner`, with the message "You are the only owner. Make someone else an owner before you leave." for the settings page to show.
- Removing someone, or their leaving, deletes their team memberships and their API keys for the workspace, so their keys leave everyone's list (`scope=all`) and stop working. It stops the runs they started in it, as stopped by the person who removed them. Their keys for other workspaces stay. The workspace is no longer active in their sessions, and their sessions stop working there, because every request checks membership.
- Better Auth's `organization.removeMember`, `organization.updateMemberRole` and `organization.leave` answer `404`: they would skip this cleanup.

### Invitations

Better Auth organization invitations. The email goes out over `SMTP_URL` (Mailpit in development) with a link to `WEB_URL/invite/:invitationId`. Invitations expire after 7 days.

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/invitations` | | owner, admin | Pending invitations |
| `POST /v1/workspaces/:id/invitations` | `{ "email", "role": "admin" \| "member", "teamIds"?: [] }` | owner, admin | `201` Invitation |
| `DELETE /v1/workspaces/:id/invitations/:invitationId` | | owner, admin | `204`. `409` when the invitee already accepted or declined it |

Invitation: `{ id, email, role, teamIds, status, expiresAt, createdAt, invitedBy: { userId, name } }`. `teamIds` are in the order the invitation gave them, without General and repeats. `createdAt` is when it was sent. The invitee accepts with the Better Auth client (`organization.acceptInvitation`); accepting adds them to `teamIds`. Creating an invitation needs a signed-in person (Better Auth requires a session); API keys can list and cancel invitations.

- `role` is exactly `admin` or `member`. Nothing creates an invitation for an owner, Better Auth's own calls included.
- Only the person an invitation is for (by email) can read, accept or decline it (`organization.getInvitation`, `acceptInvitation`, `rejectInvitation`). Anyone else gets `403`. An invitation that expired, was canceled or was answered can't be accepted (`400`).
- Canceling changes only a pending invitation, even when the invitee answers at the same moment. One they already accepted or declined answers `409`; one already canceled answers `204` again.
- Inviting an address that has a pending invitation cancels it and sends a new one, with the new role and teams.
- Better Auth's `organization.inviteMember`, `organization.listInvitations`, `organization.cancelInvitation` and `organization.getFullOrganization` answer `404`.

#### Invite preview

`GET /v1/invitations/:invitationId` (public: signed in or not) is what the invite page (`WEB_URL/invite/:invitationId`) shows. Accepting and declining stay with Better Auth.

```json
{
  "id": "5f0c…",
  "status": "pending",
  "expiresAt": "2026-11-30T09:00:00.000Z",
  "role": "member",
  "workspace": { "id": "0b9c…", "name": "Acme", "slug": "acme" },
  "invitedBy": { "name": "Alex Morgan", "image": null },
  "emailHint": "s•••@acme.example",
  "forYou": true,
  "alreadyMember": false,
  "teams": [
    { "id": "…", "name": "General", "color": "saffron", "icon": "home", "isGeneral": true },
    { "id": "…", "name": "Design", "color": "magenta", "icon": "design", "isGeneral": false }
  ],
  "people": { "count": 6, "sample": [{ "name": "Alex Morgan", "image": null }] },
  "agents": { "count": 2, "sample": [{ "id": "otterflo", "name": "Otterflo", "logo": null, "kind": "builtin", "builtIn": true }] }
}
```

- Always: `id`, `status`, `expiresAt`, `role`, `workspace`, `invitedBy` (whatever the status), `emailHint`, `forYou`, `alreadyMember`.
- `status` is `pending`, `accepted`, `canceled`, `rejected` or `expired`: a pending invitation past `expiresAt` is `expired`.
- `emailHint` is the invited address, always masked: its first character, then `•••`, then the domain. People without a name appear by their masked address too, never the address itself.
- `forYou`: the signed-in person (a session, not an API key) is the one invited, by email. `alreadyMember`: they are in the workspace already. Both `false` when signed out.
- Only when `forYou` and `pending`:
  - `teams`: the teams they join on accepting, General first, then the invitation's teams by name. `icon` is the team's icon slug.
  - `people`: the workspace's members, `count` and a `sample` of at most 4, longest-standing first.
  - `agents`: the agents that work on the workspace's tasks: the built-in agent and the coding agents this server can start, leaving out those the workspace turned off. `sample` has at most 4, the built-in agent first; `logo` is the registry's logo slug. Assistants over MCP aren't counted.
- An unknown id, or anything that isn't one, answers `404`.
- At most 30 requests a minute per client address, unknown ids included; then `429` `rate_limited` with `Retry-After`. Responses are `Cache-Control: private, no-store`.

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

`color` is one of `indigo`, `violet`, `magenta`, `red`, `orange` or `saffron`. The web app maps each to a gradient square (packages/ui `team-colors`). General is saffron: General teams that still had the old default, `indigo`, were made saffron by a migration (`1795370000200`). A General someone gave another color keeps it.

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

| Method and path | Body | Returns |
|---|---|---|
| `POST /v1/workspaces/:id/storage-token` | Optional: `{ "agent"?: "claude-code", "device"?: string }`, desktop sessions only | `200` `{ "token", "expiresAt", "storageUrl" }` |
| `GET /.well-known/jwks.json` (public) | | JWK Set |

The token format is in `contracts/access-token.md`. Roots granted:

| Role | `roots` |
|---|---|
| owner, admin | `{ "*": ["list", "read", "write"] }` |
| member | General plus each team they belong to: `["list", "read", "write"]` |

Clients refresh the token a minute before `expiresAt`.

The desktop app labels its tokens (`contracts/desktop.md`, "Agent and device labels"): `agent: "claude-code"` puts Claude Code in `act`, and `device` puts the device in the `dev` claim (`contracts/access-token.md`, "Devices"), recorded on the versions and change events the token makes. Only a session made by desktop sign-in may send them: a browser session, an API key or a run gets `400` `invalid`, as does another agent or a device name that doesn't fit. A label grants nothing; the roots are the person's either way.

## Chats

A message can start an agent run, and the agent's replies are saved as messages. A chat is its creator's, who can share it with members of the workspace to view or to reply: `contracts/chat-sharing.md` has who can do what, the members endpoints and the parts hidden from each reader. Runs, their events and approvals are in `contracts/agent-runs.md`.

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/chats` | Query: `file`, `path` (optional) | The caller's chats and those shared with them, most recently active first (at most 500). With `file` (a node id), only those with a message that attached it or, with `path`, a run that changed that path (the Files side panel's "This file"). `400` for a `file` that isn't a UUID |
| `POST /v1/workspaces/:id/chats` | `{ "title"? }` | `201` Chat |
| `GET /v1/chats/:chatId` | | Chat. `403` with `details.creator` for a member of the workspace it isn't shared with |
| `PATCH /v1/chats/:chatId` | `{ "title": string \| null }` | Chat. Only its creator renames it (`403` for members it is shared with); `null` clears the title. It keeps its place in the list (`updatedAt` doesn't move) |
| `GET /v1/chats/:chatId/messages?before=&limit=` | | A page of `Message[]`, oldest first: the newest `limit` messages (1–200, default 200), and with `before` (a message id) the ones before it. The `X-Has-More` response header is `true` when older messages remain (`false` otherwise): page back with the id of the oldest message you have. Browsers on the web app's origin can read it (CORS `Access-Control-Expose-Headers`). A page shorter than `limit` also means none are left, for clients that don't read headers. `400` when `before` is not a message in this chat. Hidden parts apply on every page |
| `POST /v1/chats/:chatId/messages` | `{ "content", "attachments"?: [{ "nodeId" }], "agent"?: { "id", "model"? } }` | `201` Message, from the chat's creator or a member with `reply` (`403` for `view`). Starts a run that acts for the sender when an agent answers in the chat (`contracts/agent-runs.md`); `409` while one is still going; `503` `unavailable` when the run could not be queued (the message is kept, the run fails). Each attachment must be a file or folder the sender can open (`400`); `503` `storage_unavailable` while the storage service is down |

- Chat: `{ id, workspaceId, title: string | null, createdBy, agentId: string | null, createdAt, updatedAt, activeRun, access, memberCount }`. `title` is null until set; the UI shows "New chat". `agentId` is the agent that answers here: the last one a message named, or null for the workspace's default agent. `activeRun` is `{ id, status }` of the chat's run that is still going (`queued`, `running` or `waiting_approval`), or null: for the "working" dot. `access` is the caller's: `owner` (they created it), `reply` or `view`. `memberCount` is how many people it is shared with, not counting its creator. A person's own runs, chat and task runs alike, are in `GET /v1/workspaces/:id/runs?startedBy=me` (`contracts/agent-runs.md`).
- Message: `{ id, chatId, role: "user" | "assistant" | "tool", content, attachments: [{ nodeId }], author: { userId, agent: { id, name } | null, name }, runId: string | null, source, model, createdAt }`. `runId` is the run a person's message started, or the run an agent's message came from. `source` says how an agent's message came to be: `post` (the agent posted it with `post_message`), `final_answer` (a run that posted nothing; its last words were posted for it) or `legacy` (a run without `posts` saved its text as it went); null for a person's message. `model` is `{ provider, id }`, the model of the run that posted it, or null (people's and legacy messages). See `contracts/agent-runs.md`, "Posts and the session". For a reader who can't open a folder it came from, or may not see a data source as its run did, an agent's message has `content: ""`, `hidden: true`, `sources` (the folders' names) and `dataSources` (the data sources' names), and an attachment is `{ hidden: true, name }` (`contracts/chat-sharing.md`, "Hidden parts").
- Paging: the web app shows a chat's newest 200 messages; "Load earlier" asks for `?before=<oldest id>` until `X-Has-More` is `false` (or a page comes back shorter than `limit`). Before 2026-11-23 a request without `before` or `limit` returned every message.

## Search

`GET /v1/workspaces/:id/search?q=&kind=&team=&limit=&cursor=` finds files, tasks and chats, each person only in what they may open, without the parts of shared chats hidden from them. `POST /v1/workspaces/:id/search/reindex` (owners and admins) rebuilds the index. Both are in `contracts/search.md`.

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

## Inbox

The Inbox puts together what agents need from a person: their pending approvals (`GET /v1/workspaces/:id/approvals`, `contracts/agent-runs.md`) and their reviews, below. "Handled today" is the approvals they answered (`?status=allowed,denied,expired&since=<start of today>`) and the reviews they handled (`?status=handled&since=<start of today>`).

Each kind of item comes from its own list, and the web app puts them together:

| Kind | What it is | Needs you until | List |
|---|---|---|---|
| `approval` | An agent's tool call waiting for the person a run acts for. A write to an app account waits up to 24 hours, past its run's end (`contracts/plugins.md`, "Waiting actions") | It is answered or expires | `GET /v1/workspaces/:id/approvals` |
| `review` | A run of theirs that ended with changed files, or a task run that finished | Marked done, or every file kept or rewound | `GET /v1/workspaces/:id/inbox/reviews` |
| `access_request` | Someone asks for access to a chat the caller answers for: its creator, or owners and admins once the creator has left (`contracts/chat-sharing.md`, "Requesting access") | It is approved, denied, withdrawn or expires | `GET /v1/workspaces/:id/inbox/access-requests` |
| `access_denied` | A request of the caller's for access to a chat was denied | Marked done | `GET /v1/workspaces/:id/inbox/access-requests` |
| `budget_warning` | A monthly budget reached 80% of its limit. Owners and admins (`contracts/spend.md`, "At 80% and 100%") | Marked done | `GET /v1/workspaces/:id/inbox/budgets` |
| `budget_spent` | A monthly budget reached 100%, or refused a run or a slice. Owners and admins | Marked done | `GET /v1/workspaces/:id/inbox/budgets` |
| `spend_request` | Someone asks to go over a monthly budget that refused their run. Owners and admins, never the asker (`contracts/spend.md`, "Asking to go over") | It is allowed, raised, denied or expires | `GET /v1/workspaces/:id/inbox/spend-requests` |
| `spend_outcome` | A request of the caller's to go over a budget was allowed, raised, denied or expired | Marked done | `GET /v1/workspaces/:id/inbox/spend-requests` |
| `routine_paused` | Otterflo paused a routine (`failures`, `lost_access`, `taken_over`, `plugin_disconnected`: an account it used was disconnected, `contracts/plugins.md`, "Disconnecting"): for its owner. One whose owner left (`owner_left`): for the owners and admins (`contracts/routines.md`, "Pausing") | Marked done | `GET /v1/workspaces/:id/inbox/routines` |
| `join_request` | Someone who isn't in the workspace asks to join (W89). Owners and admins ("Asking to join") | It is approved, denied or expires | `GET /v1/workspaces/:id/inbox/join-requests` |
| `new_columns` | A database's introspection found columns it didn't have, with the rules they got (or none, under "hidden until reviewed"). Owners and admins (`contracts/data-sources.md`, "New columns") | Marked done | `GET /v1/workspaces/:id/inbox/new-columns` |
| `cloud_limit` | This server reached a plan limit of Otterflo Cloud's (`usage.limit` `reached`): what stopped, what keeps working, who can change the plan. Owners and admins, and server admins, while the limit holds; self-hosted servers only (`contracts/cloud-services.md`, "The Inbox at a plan limit") | Marked done (once, for every workspace) | `GET /v1/workspaces/:id/inbox/cloud-limits` |

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/inbox/reviews?status=&since=&limit=` | | `200` InboxReview[], the caller's, newest first. `status`: `open` (Needs you), `handled`, or `all` (the default). `since`: only reviews handled at or after it (open ones: whose run ended then). `limit` 1–200, default 100 |
| `POST /v1/workspaces/:id/inbox/done` | `{ "runIds"?: string[] }` or `{ "all": true }` | `200` `{ runIds }`: the reviews this marked done. `all` is Mark all done: every review still open. Runs that aren't the caller's, haven't ended, or are done already are left out. `400` with neither |
| `DELETE /v1/workspaces/:id/inbox/done/:runId` | | `204`: back to open (unless every file is reviewed). `404` for a run that isn't the caller's or hasn't ended |
| `GET /v1/workspaces/:id/inbox/access-requests?status=&since=&limit=` | | `200` InboxAccessRequest[], the caller's `access_request` and `access_denied` items, newest first. `status`: `open` (Needs you), `handled`, or `all` (the default). `since`: only items handled at or after it (open ones: asked, or denied, then). `limit` 1–200, default 100 |
| `GET /v1/workspaces/:id/inbox/budgets?status=&since=&limit=` | | `200` InboxBudgetNotice[], for owners and admins (members get `[]`), newest first. `status`: `open` (Needs you), `handled`, or `all` (the default). `since`: only items created (handled ones: marked done) at or after it. `limit` 1–200, default 100 |
| `POST /v1/workspaces/:id/inbox/budgets/done` | `{ "noticeIds"?: string[] }` or `{ "all": true }` | `200` `{ noticeIds }`: the items this marked done, for the caller. `400` with neither |
| `POST /v1/workspaces/:id/inbox/access-requests/done` | `{ "requestIds"?: string[] }` or `{ "all": true }` | `200` `{ requestIds }`: the `access_denied` items this marked done. Requests that aren't the caller's, weren't denied, or are done already are left out. `400` with neither |
| `GET /v1/workspaces/:id/inbox/spend-requests?status=&since=&limit=` | | `200` SpendRequest[] (`contracts/spend.md`, "Asking to go over"), newest first: with `role: "approver"`, others' requests the caller can answer (open) or answered (handled); with `role: "asker"`, the caller's own, open until marked done (pending ones included, which wait on others). `status`: `open`, `handled`, or `all` (the default). `limit` 1–200, default 100 |
| `POST /v1/workspaces/:id/inbox/spend-requests/done` | `{ "requestIds"?: string[] }` or `{ "all": true }` | `200` `{ requestIds }`: the caller's answered or expired requests this marked done. `400` with neither |
| `GET /v1/workspaces/:id/inbox/routines?status=&since=&limit=` | | `200` InboxRoutineNotice[], the caller's `routine_paused` items, newest first. `status`: `open`, `handled`, or `all` (the default). `since`: only items created (handled ones: marked done) at or after it. `limit` 1–200, default 100. The shape is in `contracts/routines.md`, "Endpoints" |
| `POST /v1/workspaces/:id/inbox/routines/done` | `{ "noticeIds"?: string[] }` or `{ "all": true }` | `200` `{ noticeIds }`: the items this marked done, for the caller. `400` with neither |
| `GET /v1/workspaces/:id/inbox/join-requests?status=&since=&limit=` | | `200` InboxJoinRequest[] ("Asking to join"), for owners and admins (members get `[]`), newest first. Answered with `POST /v1/workspaces/:id/join-requests/:requestId/approve` or `/deny` |
| `GET /v1/workspaces/:id/inbox/new-columns?status=&since=&limit=` | | `200` InboxNewColumns[] (`contracts/data-sources.md`, "New columns"), for owners and admins (members get `[]`), newest first. `status`: `open`, `handled`, or `all` (the default). `since`: only items made (handled ones: marked done) at or after it. `limit` 1–200, default 100 |
| `POST /v1/workspaces/:id/inbox/new-columns/done` | `{ "noticeIds"?: string[] }` or `{ "all": true }` | `200` `{ noticeIds }`: the items this marked done, for the caller. `400` with neither |
| `GET /v1/workspaces/:id/inbox/cloud-limits?status=&since=&limit=` | | `200` InboxCloudLimit[] (`contracts/cloud-services.md`, "The Inbox at a plan limit"), for owners, admins and server admins (others get `[]`), newest first. `status`, `since` and `limit` as for new columns |
| `POST /v1/workspaces/:id/inbox/cloud-limits/done` | `{ "noticeIds"?: string[] }` or `{ "all": true }` | `200` `{ noticeIds }`: the items this marked done, for the caller. `400` with neither |

- A review is one of the caller's runs that ended having changed files, or a task run that finished (it put its task in review). They come from the caller's newest 500 such runs.
- InboxReview: `{ runId, kind, taskId, chatId, agent: { id, name }, status, finishedAt, files, kept, rewound, lines: { added, removed } | null, doneAt, reviewedAt, handledAt }`.
  - `files` is how many files the run changed. `kept` and `rewound` count those the caller kept or rewound (`PUT …/file-reviews/:nodeId`) at the run's version of the file or a later one: "Kept 2 of 3 files". They are null until the run's changes are counted, and for a run that changed no file.
  - `lines`: lines added and removed by the run across its files, from the version before its first save of each file to its last. Null until counted, or when no file could be compared (not text, or over 1 MiB).
  - The API counts a run's changes once it ends (a run-ended listener), from the versions the run saved: those whose `createdBy.runId` is the run's (`contracts/change-events.md`, `by.runId`). A version without a run id (saved before runs were recorded, or with a token minted before) counts when the run's agent saved it for the run's person while the run went, give or take a minute. A changed path it can't find (moved, deleted, or never saved by the run) can't be reviewed, so such a review stays open until marked done.
  - `doneAt`: when the caller marked it done. `reviewedAt`: when the last of its files was kept or rewound, once every one has been. `handledAt` is the earlier of the two, and null while the review is open.
- Each person sees and marks only their own reviews. Approvals are answered, never marked done.
- InboxBudgetNotice: `{ id, kind, budget: { id, scope, name, teamId, userId }, month, limitCents, spentCents, createdAt, doneAt }`. `kind` is `budget_warning` or `budget_spent`. Each person marks their own done.
- InboxAccessRequest: `{ kind, request, chat: { id, title, creator: { userId, name } }, handledAt }`.
  - `kind` is `access_request` or `access_denied`; `request` is the AccessRequest (`contracts/chat-sharing.md`, "Requesting access").
  - `access_request`: open requests the caller can answer now (Needs you), and the ones they answered (handled, `handledAt` is when). Someone else's answer, a withdrawal or an expiry takes it out of their Inbox.
  - `access_denied`: the caller's requests that were denied. Needs you until marked done (`POST …/inbox/access-requests/done`); `handledAt` is when.
  - `chat.title` is shown to the chat's creator only. Owners and admins answering for a creator who left, and requesters, get null: they can't read the chat.
  - Who answers is worked out each time the list is read, so a request waiting on a creator who leaves the workspace moves to the owners and admins at once.

## Routines

Runs that start by themselves, on a schedule, a change in a folder or a task, or a webhook, acting for their owner: `GET`, `POST /v1/workspaces/:id/routines`; `GET`, `PATCH`, `DELETE /v1/routines/:routineId` and its `pause`, `resume`, `run`, `take-over`, `webhook-secret` and `firings`; and the public `POST /v1/hooks/:hookId`, signed with the routine's secret. All in `contracts/routines.md`.

## Plugins

Everything external a workspace's agents use: app accounts (through Otterflo Cloud's connect service, or an IMAP mailbox on Otterflo's own client), GitHub and its repos, and databases. The server's link to Otterflo Cloud and its four services are in `contracts/cloud-services.md` (2026-11-28; the link built the same day, replacing the PrimaryAPI link). All in `contracts/plugins.md`, which also has the old routes each one replaces ("Routes: old and new"); GitHub's and databases' own rules stay in `contracts/github.md` and `contracts/data-sources.md`.

| Method and path | Returns |
|---|---|
| `GET /v1/workspaces/:id/plugins`, `GET /v1/workspaces/:id/plugins/catalog` | Every plugin the caller can see, by group; what can be connected here |
| `GET`, `PATCH`, `DELETE /v1/server/cloud`, `POST /v1/server/cloud/link`, `GET`, `DELETE …/link/:id`, `PUT …/key`, `POST …/key/rotate` | The server's Otterflo Cloud link: its mode and services, linking by sign-in and return or a pasted key, rotation, unlinking (`contracts/cloud-services.md`). Replaced `GET`, `PUT`, `DELETE /v1/workspaces/:id/plugins/primaryapi` |
| `GET /v1/server/storage-key`, `POST /v1/server/storage-key/export`, `POST /v1/server/storage-key/kept` | The storage key's versions, its file for a backup (server admins signed in within 10 minutes; recorded), and the word that a copy was kept (`contracts/cloud-services.md`, "Product API routes") |
| `GET /v1/workspaces/:id/plugins/accounts`, `POST …/accounts/connect`, `POST …/accounts/imap`, `POST …/accounts/key`; `GET`, `PATCH`, `DELETE /v1/plugins/accounts/:accountId` and its `reconnect`, `test` and `actions`; `GET`, `DELETE /v1/plugins/connect-flows/:flowId` | App accounts: connecting, rules, who can use them, their actions, disconnecting |
| `GET /v1/approvals/:approvalId/media?url=` | An image a pending write card's post shows from another site, fetched by the API for the people who see the card, so the web app's Content-Security-Policy stays strict: that card's own image URLs only, PNG, JPEG, GIF or WebP by their bytes, at most 5 MB, never from a private address, no cookies or credentials sent, kept 5 minutes (`contracts/plugins.md`, "Images on a card") |
| `/v1/workspaces/:id/plugins/databases`, `/v1/plugins/databases/:databaseId…` | Databases (were `/sources`) |
| `/v1/workspaces/:id/plugins/github…`, `/v1/workspaces/:id/plugins/repos`, `/v1/plugins/repos/:mountId…` | GitHub and repo mounts (were `/github` and `/repos`) |
| `GET /v1/plugins/connect/return/:state`, `GET /v1/server/cloud/link/return` | Public: a provider sign-in's return; a server link's return. (`POST /v1/plugins/primaryapi/events[/:hookId]` and `GET /oauth/:provider/callback` are gone: Otterflo Cloud's events come over an outbound long poll) |

## Spend

Monthly budgets, model prices and usage are in `contracts/spend.md`:

| Method and path | Returns |
|---|---|
| `GET`, `PUT /v1/workspaces/:id/budgets`, `DELETE /v1/workspaces/:id/budgets/:budgetId` | The workspace's, teams' and people's monthly budgets, with this month's spend. Changes by owners and admins |
| `GET`, `PUT /v1/workspaces/:id/model-prices`, `DELETE /v1/workspaces/:id/model-prices/:priceId` | Prices for OpenAI-compatible models. Changes by owners and admins |
| `GET /v1/workspaces/:id/usage?month=YYYY-MM` | `200` Usage: totals by team, person, agent and model, and the top runs. Owners and admins see the workspace; members only their own runs |

Plugin calls through Otterflo Cloud are part of the plan (**Decided 2026-11-28**, until priced): they count no money in budgets, and Usage counts them (`contracts/plugins.md`, "Spend"). Otterflo Cloud models count in money at the cloud's rates, as model calls do (`contracts/cloud-services.md`, "Billing hooks").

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
| `GET /v1/workspaces/:id/api-keys?scope=` | | `ApiKey[]`, newest first, without secrets. `scope` is `mine` (the default: the caller's keys) or `all` (everyone's keys in the workspace, owners and admins only; members get `403`). Only members' keys: the keys of someone who left or was removed are deleted with their membership |
| `POST /v1/workspaces/:id/api-keys` | `{ "name" }` | `201` `{ id, name, key, createdAt }`; `key` is shown once |
| `DELETE /v1/workspaces/:id/api-keys/:keyId` | | `204`. Members delete their own keys; owners and admins delete any key in the workspace. Someone else's key answers `404` to a member |

ApiKey: `{ id, name, start, createdAt, lastUsedAt, lastUsedBy, createdBy: { userId, name } }`.

- `start` is the key's first characters (`ofk_3f9a`), so people can tell keys apart.
- `createdBy` is the person who made the key, whom it acts as.
- `lastUsedBy` is `{ id, name }` of the agent that last used the key, from the MCP client's `clientInfo` (`{ "id": "claude-code", "name": "Claude Code" }`). It is `null` when the key was last used over plain REST, or never.
- Keys are created and deleted by a signed-in person (a browser session or the desktop app's), not with an API key. The desktop app names the key it makes for Claude Code "Claude Code on <device>" (`contracts/desktop.md`, "Claude Code"). Proposed 2026-11-28: the app signs agents in with OAuth instead, and keys stay for scripts (`contracts/agents-anywhere.md`, "API keys").
- A person's keys for a workspace are deleted when they leave it or are removed from it. Keys left behind by removals before that were deleted by a migration (`1795370000201`).

## MCP server

`/mcp`: the MCP Streamable HTTP transport. The same server answers on `/internal/mcp` for the sandbox gateway (and for sandboxes of a runner on the host); public proxies never route `/internal`. Every run works in a sandbox, so a run token works only on `/internal/mcp`: on `/mcp` it gets `403` `forbidden`. Auth is `Authorization: Bearer <workspace API key>`. Agent runs use a run token instead (`Bearer ofr_…`, minted per run; `contracts/agent-runs.md`), which acts as the run's person and agent. The server acts as the key's owner, with the agent taken from the MCP client's `initialize` request (`clientInfo.name`, for example `claude-code`). A client the agent registry knows, by its id or one of the `clientInfo.name` values its product sends (the registry's `mcpClientNames`: `openai-mcp` is ChatGPT, `claude-ai` is Claude, `codex-mcp-client` is Codex, `Visual Studio Code` is GitHub Copilot), is that agent, so the tasks assigned to `agent:<id>` reach it through `next_task`. Names compare without case or punctuation (`clientNameKey`), and mcp-remote's " (via mcp-remote x.y.z)" is ignored. Any other client keeps its own name, read the same way (`Acme Sync` is `acme-sync`). Every write is recorded as "<agent> for <person>".

**Built 2026-11-28 (`contracts/agents-anywhere.md`, "Built (stream 2)"):** OAuth access tokens for agents (Better Auth's OAuth provider), a server address per workspace (`/mcp/w/<workspaceId>`, which takes that workspace's keys and tokens only), a `401` that says where to sign in, the 2026-07-28 protocol beside 2025-11-25, the person's rules applied to OAuth connections and keys (decided 2026-11-28: a key's writes ask now), approvals answered in the agent's terminal through elicitation, and `check_approval`. Still to come there: the GitHub tools.

- **Sessions.** `initialize` answers with an `Mcp-Session-Id`. A key or a run token keeps at most 50 sessions: opening another ends the one used least recently, which then answers `404`, and the client starts a new one. A key's session lasts 7 days past its last use. A run token's lasts no longer than the token, and ends with the run. A session sent with another key or token answers `404`, on `POST` and `DELETE`.
- **Requests.** A run token gets the same budget as an API key: 600 requests a minute, then `429` `rate_limited`.
- **Cost of a call.** A run token's call reads its run, its person and their membership in one query. The run's rules, its team and its storage token are kept for 5 seconds between calls: a rule or highest-mode change made through the same API instance applies to the next call at once, others within those seconds. A membership read for a request is reused within that request for 2 seconds, so a call held for an approval reads it again when it goes on.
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
| `search` | `{ query, kind?, team?, limit?, cursor? }` | Files, tasks and chats by their words, best first, with snippets (`contracts/search.md`) |
| `grep_files` | `{ pattern, path?, ignoreCase?, maxMatches? }` | Lines matching a regular expression in the text files under a folder, from the storage service (`contracts/search.md`) |
| `workspace_map`, `describe_folder` | `{ path?, depth? }`, `{ path }` | The layout of the folders the person can open, as Markdown, top levels first and at most about 2,000 tokens; one folder in full, as JSON (`contracts/workspace-map.md`). Both only read |
| `post_message` | `{ text, attachments?: [path] }` | Only for a run token whose run has `posts`. Posts to the people in the run's own chat (a task run: a comment on its own task). At most 20 a run. `contracts/agent-runs.md`, "Posts and the session" |
| `list_sources`, `describe_source`, `query_source` | See `contracts/data-sources.md` | The data sources the run's person can query, their tables and columns as that person's audience sees them, and read-only query results with masking applied. `query_source` asks by default |
| `list_plugins`, `find_plugin_apis`, `describe_plugin_api`, `run_plugin_api`, `get_plugin_result` | See `contracts/plugins.md`, "Agent tools" | The plugins the run can use, the APIs its app accounts offer, and running them through Otterflo (never the server's Otterflo Cloud key). Reads run; a write follows its account's rules, by default an approval card that shows exactly what goes out, and waits up to 24 hours. The group `plugins`, "Use plugins" |
| `list_routines`, `create_routine`, `update_routine` | See `contracts/routines.md`, "MCP tools" | The routines the person can see; a new one that acts for the run's person (or the key's owner); changes, pause and resume. Making and changing ask by default, and a run a routine started can't do either. No webhook secret is ever returned |
| `list_comments`, `add_comment`, `reply_comment`, `resolve_comment` | See `contracts/design.md`, "Comments" | The comment threads on a design or file the person can see, as their path resolves with the file tools' token (a task run: its team only); a new thread, pinned to an artboard or layer on a design; a reply; resolving a thread. Writing them is Allowed by default (the `design` group), and their agent mentions start no run |
| `design_create`, `design_get_info`, `design_get_layers`, `design_get_html`, `design_check`, `design_create_artboard`, `design_write_html`, `design_update_styles`, `design_set_text`, `design_rename_nodes`, `design_move_nodes`, `design_duplicate_nodes`, `design_delete_nodes`, `design_add_asset` | See `contracts/design.md`, "Agents: the design tools" | Designs (`.design` folders of HTML artboards) as the person, with the file tools' token (a task run: its team only; a run kept to one folder writes there only). Writes go through the sanitizer and answer what it removed and brand warnings; each call publishes `design.activity` on the design's activity stream. The read tools are in the `read` group; the others are in `design`, Allowed by default |
| `design_screenshot`, `design_bind_data`, `design_unbind` | See `contracts/design.md`, "Agents: the design tools", "Live data" | A PNG of an artboard or one element (MCP image content) from the design renderer, with bound elements as placeholders, never values. Binding checks the query as the run's person (or the key's owner) through the data sources' path, kept to a task run's team folder, and answers column names and a row count only. `design_screenshot` is in the `read` group; the binding tools are in `design`, Allowed by default |
| `read_document`, `convert_document` | See `contracts/documents.md` | The text of a PDF, Word, Excel, PowerPoint or CSV file as Markdown (headings, lists, tables, sheet cells by address), in parts with limits; Markdown, HTML or text saved as a `.docx` or `.pdf` (printed by the design renderer), CSV or a JSON table as an `.xlsx`, Markdown slides as a `.pptx`. Both parse in worker threads with size, zip-bomb, memory and time limits. `read_document` is in the `read` group; `convert_document` saves a new file or version as "<agent> for <person>", in the `write` group, and asks by default like `write_file` |

To connect Claude Code:

```
claude mcp add --transport http otterflo http://api.otterflo.localhost:4300/mcp --header "Authorization: Bearer ofk_…"
```

Codex and other clients: add a Streamable HTTP MCP server with the same URL and header.

## Health

`GET /health` returns `{ "status": "ok" }`.
