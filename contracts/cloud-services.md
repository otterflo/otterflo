# Otterflo Cloud services

**Status: contract, 2026-11-28 (stream CC). The server's side of linking, the key, identity, the events reader, the connect client, the storage service's credentials, the storage key for Settings and the fake cloud are built 2026-11-28 (stream OF-1, `apps/api/src/cloud`, `apps/api/src/plugins`); "As built (OF-1)" lists what the build settled or reads differently. Not built yet: the models service and the GitHub `cloud` provider (stream OF-2), the screens (stream OF-3, boards W126 to W135b).** It replaces the PrimaryAPI link in `contracts/plugins.md` and the `primaryapi` placeholder in `contracts/github.md`, adds Otterflo Cloud models (`contracts/agent-runs.md`) and `STORAGE_BACKEND=otterflo-cloud` (`contracts/object-storage.md`). **Decisions of 2026-11-28 are applied** (the founder's and the lead's, "Decisions"): each is marked **Decided 2026-11-28**. Values still marked **Proposed** are defaults nobody has confirmed yet. The cloud side is built in the private `otterflo-cloud` repository (its `docs/port-from-primaryapi.md`); nothing there is needed to self-host. Screens need Paper boards first ("Screens").

Otterflo Cloud is four optional services that a self-hosted Otterflo server can use with one key, and that hosted Otterflo (app.otterflo.com) uses internally:

| Service | What the server gets | What it uses without it |
|---|---|---|
| `plugins` | App accounts (Gmail, Microsoft mail, Slack, Meta, Stripe, Shopify…) through Otterflo's own verified apps: consent, tokens and the calls to each provider | IMAP mailboxes on its own mail client, GitHub, databases |
| `models` | Otterflo Cloud models with the plan's included usage, for workspaces with no model provider of their own | Its own model keys (and the operator's `INCLUDED_MODELS_*`) |
| `github` | Otterflo's GitHub App and a git proxy, so the server registers no GitHub App | Its own GitHub App (`GITHUB_PROVIDER=direct`) |
| `storage` | Otterflo Cloud storage for file chunks (`STORAGE_BACKEND=otterflo-cloud`) | Its own bucket: a local folder, S3, R2 or B2 |

The rules above everything else:

- **Each service is optional.** A server with no key, or with a service off, works as it does today. Nothing in the open-source product needs the cloud to start.
- **Otterflo stays the gatekeeper.** Rules, approval cards, budgets and who-can-use-what run on the Otterflo server before anything goes to the cloud. The cloud adds only plan limits and its own safety checks (it can't trust a server it doesn't run).
- **Keys never enter sandboxes.** The instance key stays in the product API. Runners get tokens for one run; sandboxes get only Otterflo's own run tokens, as today.
- **Sign-in screens say "Otterflo".** Every provider app is registered in Otterflo's name. There are no Plugin Connector apps for Otterflo, and PrimaryAPI's name appears nowhere.
- **The cloud learns what it needs, no more.** The server's name and address, its workspaces' ids and names, and each plugin account's handle at its provider. Never the names or emails of the server's people, except the Otterflo account that linked it.

## Names and addresses

The lead's defaults of 2026-11-28 (**Proposed**; `git.otterflo.com`'s setup is **Decided 2026-11-28**). People never need a separate cloud console: one Otterflo account serves hosted and self-hosted customers.

| Address | For | What |
|---|---|---|
| `https://otterflo.com` | People | The website: sign up, plans. It never handles sign-ins or links |
| `https://app.otterflo.com` | People | The hosted app, and the same account's Billing, Linked servers and `/link` (linking a server, "Linking a self-hosted server") pages |
| `https://api.otterflo.com` | Servers | The instance API (`/v1/instance…`), the connect service (`/v1/providers`, `/v1/apis`, `/v1/accounts…`, `/v1/sessions…`, `/v1/calls…`, `/v1/uploads`), the GitHub service (`/v1/github…`), model tokens (`/v1/models…`), the model gateway (`/models/…`), provider webhooks (`/v1/webhooks/<provider>`) |
| `https://git.otterflo.com` | Runners | The git proxy. **Decided 2026-11-28:** DNS only, with a public certificate on our own host, not proxied through Cloudflare (git's large, long requests stay direct) |
| `https://storage.otterflo.com` | Storage services | The storage gateway (S3-compatible) |
| `https://api.otterflo.com/oauth/<provider>/callback` | Providers | Where Otterflo's apps send people back after consent |

- **Terms.** An **Otterflo account** is a person's Otterflo account (app.otterflo.com) (the hosted product's sign-in). A **linked server** (an **instance**, in the cloud's code) is a self-hosted Otterflo server tied to one Otterflo account, which pays for what it uses. **Hosted** is Otterflo's own deployment at app.otterflo.com.
- **Development (Decided 2026-11-28; the ports were checked free):** the cloud's dev stack listens on ports 4400–4419 (`api.otterflo-cloud.localhost:4400`, git proxy 4401, model gateway 4403, storage gateway 4404, account pages 4405). The product's tests and dev stack never reach it: they use the fake ("Settings").

## Linking a self-hosted server

### Who links

**Server admins** (**Decided 2026-11-28**): the people whose verified email is in `SERVER_ADMIN_EMAILS`, else the owners of the server's oldest workspace. Only they see Settings › Otterflo Cloud's buttons; every other member sees the link's state, read-only. The link covers the whole server: every workspace on it uses the services that are on.

### Sign-in and return

The preferred way, like an OAuth sign-in with PKCE.

1. **Start.** A server admin presses **Link this server**. `POST /v1/server/cloud/link` `{ services? }` (default all four) makes a link request: a `state` (32 random bytes, base64url, stored as its SHA-256) and a PKCE `verifier` (stored sealed), and answers `{ id, url, expiresAt }` (30 minutes). `url` is `https://app.otterflo.com/link?server=<serverId>&name=<server name>&host=<WEB_URL host>&return=<API_PUBLIC_URL>/v1/server/cloud/link/return&state=<state>&challenge=<S256(verifier)>&services=plugins,models,github,storage&version=<release>`. The web app opens it in a new tab (a blank tab on the click, then pointed at `url`, as for plugin sign-ins).
2. **At app.otterflo.com.** The person signs in or signs up, picks a plan (or keeps theirs), and sees what each service sends to the cloud ("Security and privacy"), with the server's name and host large ("Link Acme's server at otterflo.acme.example?"). They can untick services. **Link** confirms.
3. **Return.** The cloud makes the instance and a one-time code (10 minutes, single use) and sends the browser to `return?code=<code>&state=<state>`, or `?error=<code>&state=<state>` (`access_denied`, `expired`, `plan_required`). `return` must be `https`; `http` to `localhost` and `*.localhost` is allowed only by a development flag of the cloud's, refused in production. **Every link makes a new instance, even for the same server** (the server then revokes the old one, below); the approved services live on the instance, not on the key.
4. **Exchange.** `GET /v1/server/cloud/link/return` (public: the state is the authority) finds the request by `state`, then calls `POST https://api.otterflo.com/v1/instance/link-codes/exchange` `{ code, verifier, serverId }`, and gets `{ instanceId, key, account: { name }, plan: { name }, services, eventsSecret }`. It seals and stores the key ("The key"), registers the server's workspaces ("Identity"), and answers `302` to `WEB_URL/link-done?status=linked` (a tab that tells the first one over the `otterflo-cloud` `BroadcastChannel` and closes, as `/plugins/connected` does), or `?status=error&reason=`.
5. **Back in Otterflo.** Settings › Otterflo Cloud polls `GET /v1/server/cloud/link/:id` every 2 seconds while it waits, then shows the server linked.

- The request lasts 30 minutes, then ends `expired`. Cancel: `DELETE /v1/server/cloud/link/:id`.
- The person who returns must be signed in on the server as the server admin who started it; otherwise the return answers `302` with `reason=wrong_person` and keeps nothing.
- A server linked already can link again (to another account): the old key is revoked once the new one is stored.

### Pasting a key

The fallback, for a server whose admin can't open a browser on it. On app.otterflo.com, Linked servers › **Add a server with a key** names the server, picks the services and shows the key once. The admin pastes it in Settings › Otterflo Cloud › **Paste a key instead**: `PUT /v1/server/cloud/key` `{ key }`. The server checks it with `GET /v1/instance` before keeping it (`400` when the cloud refuses it, `503` when it can't be reached; nothing is kept). A pasted key binds to the first server that uses it (`Otterflo-Server`, "Identity"); another server using it later gets `403` `server_mismatch`.

### From the environment

`OTTERFLO_CLOUD_KEY` in the API's environment links the server too (infrastructure as code). It wins over a stored key, is never stored, returned or logged, and Settings shows "Linked by this server's settings" with no Unlink.

### The key

- **Format:** `ofck_live_` plus 40 random base62 characters. The cloud stores only its SHA-256 (with a pepper) and its last 4.
- **On the server:** sealed with the secrets' crypto (`apps/api/src/secrets/lib/secret-crypto.ts`, AES-256-GCM, key from `BETTER_AUTH_SECRET`), additional data `cloud-key:<serverId>`. Never returned, logged or sent to a runner or a sandbox. Only the product API uses it.
- **What it can do** is the services the account approved. A route of a service the key lacks answers `403` `service_off`.

| Service | The key can | The key can't |
|---|---|---|
| (always) | Read its instance (`GET /v1/instance`), register and remove its workspaces, read its events and usage, rotate itself, unlink | Reach another instance's anything |
| `plugins` | Connect, read and disconnect its workspaces' accounts; run calls; upload media | Read a token |
| `models` | List the cloud's models; mint and revoke a run's model token | Call a model itself: only a run's token can |
| `github` | Start installs; read its installations; make the REST calls on the allowlist; mint git tokens | Push or fetch itself: only a git token can |
| `storage` | Mint short-lived storage credentials for its own prefix | Reach another instance's objects |

### Rotation and revoking

| Who | What | Effect |
|---|---|---|
| Server admin | **Rotate key** (`POST /v1/server/cloud/key/rotate`) | The server asks `POST /v1/instance/keys`, stores the new key and uses it at once. The old key stops at the new key's first use or after 24 hours, whichever comes first. An instance has at most two live keys (the one that asked and the new one; any other stops at once). `Idempotency-Key` doesn't replay a rotation: a repeat mints a newer key |
| Server admin | **Unlink** (`DELETE /v1/server/cloud`) | `DELETE /v1/instance`: the key is revoked at once ("What unlinking does"). Refused (`409` `storage_in_use`) while `STORAGE_BACKEND=otterflo-cloud`: move the files first (`otterflo-storage migrate`) |
| The account | **Revoke** on app.otterflo.com, Linked servers | The key is revoked at once. The server's next call gets `401` `instance_revoked`; Settings shows "Unlinked from Otterflo Cloud by the account on Nov 28" with Link again |
| The cloud | Abuse or a key seen leaked | The same as Revoke, with a reason |

**What unlinking does:** accounts through `plugins` become `disconnected` (the cloud revokes their tokens at the providers within the hour); the GitHub link through `github` is forgotten (mounts stay, `disconnected`); runs on cloud models stop at their next call; storage, after a Revoke, stays readable for 30 days, then is deleted. Usage records stay for billing.

### What the server shows

| Where | Not linked | Linked |
|---|---|---|
| Settings › Otterflo Cloud (`/w/{ws}/settings/otterflo-cloud`) | The four services and what each replaces; **Link this server**; **Paste a key instead**; "Your server works without it." Members see "Not linked" only | The account and plan, who linked it and when, the key's last 4 and where it came from, each service's switch with this month's usage, **Manage on app.otterflo.com**, **Rotate key**, **Unlink**. Members see "Linked to Otterflo Cloud by Alex Morgan" and the services |
| Settings › Plugins (W120) | App accounts' Connect chips gray, with "Link this server to Otterflo Cloud to connect Gmail, Slack and more" (replaces W124a); IMAP, GitHub and databases work | As W120 |
| Model providers | As today | A read-only "Otterflo Cloud" row while the workspace has no provider of its own ("Models") |
| GitHub (W113a) | Its own App, or "GitHub isn't set up on this server" | "Connect GitHub" through Otterflo's App when the server has none of its own ("GitHub") |
| Banners | None | `revoked`, `key_refused`, `unreachable` (after 5 minutes), a plan limit reached ("Billing hooks") |

### Identity

| What | How |
|---|---|
| The server | `serverId`: a UUID the API makes on its first start and keeps (`server_identity`). Sent on every request as `Otterflo-Server`. The instance is bound to it at link |
| The instance | `instanceId` (`ins_` plus 26 base32 characters), the cloud's; given at link. The key names it |
| Its address | `WEB_URL` and `API_PUBLIC_URL`, given at link and on every start (`PUT /v1/instance` `{ name, webUrl, apiUrl, version }`). Sign-in returns are allowed only to `API_PUBLIC_URL` |
| A workspace | Its Otterflo UUID, sent as `Otterflo-Workspace` on workspace routes. Registered with `PUT /v1/instance/workspaces/:workspaceId` `{ name, slug }` at link, when one is made or renamed, and on first use; `DELETE` when one is deleted, which revokes its accounts and forgets its GitHub link. **As built:** at link, in the hourly floor, and before each API instance's first workspace route for it, again whenever its name or address changed since (a rename is sent with its next request); workspaces can't be deleted yet, so nothing sends `DELETE` |
| A plugin account | Its Otterflo UUID (`plugin_accounts.id`), sent as `accountId`. The cloud keys everything by (instance, workspace, account) |

### Product API routes

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /v1/server/cloud` | Members (server admins see every field) | | `200` CloudLink |
| `POST /v1/server/cloud/link` | Server admins, signed in | `{ services? }` | `201` `{ id, url, expiresAt }`. `409` with `OTTERFLO_CLOUD_KEY` set or `OTTERFLO_CLOUD=off` |
| `GET /v1/server/cloud/link/:id` | Its person | | `200` `{ id, status: "pending" \| "linked" \| "failed" \| "expired" \| "canceled", reason }` |
| `DELETE /v1/server/cloud/link/:id` | Its person | | `204` |
| `GET /v1/server/cloud/link/return` | Public (a browser) | The cloud's query | `302` to `WEB_URL/link-done?status=` |
| `PUT /v1/server/cloud/key` | Server admins, signed in | `{ key }` | `200` CloudLink. `400`, `409`, `503` as above |
| `PATCH /v1/server/cloud` | Server admins, signed in | `{ name?, services?: { plugins?, models?, github?, storage? } }` | `200` CloudLink. Turning a service off works at once. Turning on one the instance lacks answers `202` `{ url }` and keeps the switch on: the account approves it on app.otterflo.com (`/link?server=&instance=&services=&approve=1`, **as built**: the same instance, no new link), and `instance.updated` brings the approval back |
| `POST /v1/server/cloud/key/rotate` | Server admins, signed in | | `200` CloudLink |
| `DELETE /v1/server/cloud` | Server admins, signed in | | `204`. `409` `storage_in_use` |
| `GET /v1/server/storage-key` | Server admins, signed in | | `200` StorageKey (below). `Cache-Control: no-store` |
| `POST /v1/server/storage-key/export` | Server admins, signed in within the last 10 minutes | | `200` the key file (`text/plain`, `Content-Disposition: attachment; filename="otterflo-storage-key.txt"`, `Cache-Control: no-store`). `403` `forbidden` with `reason: "reauthenticate"` for an older sign-in; `429` past 5 an hour per person; `400` with encryption off. Every download is recorded (`storage_key_events`) |
| `POST /v1/server/storage-key/kept` | Server admins, signed in | `{ version }` | `200` StorageKey: the admin kept a copy of that version outside the server, which ends the backup banner |

CloudLink:

| Field | Notes |
|---|---|
| `mode` | `hosted` (`OTTERFLO_CLOUD_SERVICE_TOKEN`), `self_hosted` or `off` (`OTTERFLO_CLOUD=off`) |
| `status` | `none`, `linked`, `key_refused`, `revoked`, `unreachable` (no answer for 5 minutes) or `upgrade_required` (**as built**: the cloud answered `426`) |
| `statusAt`, `statusReason` | **As built:** when `status` last changed ("Unlinked … on Nov 28", "since 10:42"), and why: `account` for a revoke; null otherwise |
| `checkedAt` | **As built:** the last answer from the cloud or event read |
| `limits` | **As built:** `[{ service, meter, state: "warning" \| "reached", resetsAt }]` from `usage.limit`, for the banners; a `reached` one makes its service's `state` `plan_limit` |
| `canManage` | The caller is a server admin |
| `server` | `{ id, name, host }` |
| `account` | `{ name, plan: { name } }` or null |
| `linkedBy`, `linkedAt` | `{ userId, name }` (on this server) and when; null for a key from the environment |
| `key` | `{ last4, source: "link" \| "pasted" \| "environment" }` or null. Server admins |
| `services` | `{ plugins, models, github, storage }`, each `{ on, approved, state, message }`. `state`: `ok`, `off`, `not_approved`, `plan_limit` or `unavailable`. `storage` adds `inUse` (`STORAGE_BACKEND=otterflo-cloud`) |
| `usage` | This calendar month (UTC), from `GET /v1/instance/usage`: `{ plugins: { calls }, models: { inputTokens, outputTokens, allowance: { used, limit } }, github: { gitBytes }, storage: { bytes } }`. Server admins |
| `links` | `{ manage, billing }`: the account's pages on app.otterflo.com |

In `hosted` and `off` mode every field but `mode`, `status`, `services` and `limits` is null.

StorageKey (**built**, for W135a and W135b): `{ encryption: "on" | "off", versions: [{ version, madeAt, current }] (newest first, never key material), kept: { by: { userId, name }, at, version } | null, lastExport: { by: { userId, name }, at } | null, needsBackup }`. `needsBackup` is true while encryption is on and nobody said they kept the current version. The product API reads the versions and the file from the storage service (`contracts/object-storage.md`, "For Settings › Otterflo Cloud"); the file passes through the API only on its way to the admin's browser, never stored or logged.

### Hosted Otterflo

Hosted's product API has `OTTERFLO_CLOUD_SERVICE_TOKEN` in its environment (`mode: hosted`). It calls the same routes with `Authorization: Bearer <service token>` and `Otterflo-Workspace`, as the one instance `hosted`, over the private network (**Proposed:** the service token is refused on the public host). Hosted's models go through the gateway and its storage uses its own bucket directly (**Decided 2026-11-28**: "Models", "Storage"). Every hosted workspace gets the services its plan has; there is no link screen, and Settings shows no key. The token is a list in the cloud's environment, so it rotates without downtime.

## The wire

What every service shares.

| | |
|---|---|
| Base | `OTTERFLO_CLOUD_URL` (default `https://api.otterflo.com`), paths under `/v1` |
| Auth | `Authorization: Bearer <instance key>`, `Otterflo-Server: <serverId>`, and `Otterflo-Workspace: <uuid>` on workspace routes. Hosted: the service token instead of the key |
| Version | `Otterflo-Version: <release>`. A release older than the cloud's oldest supported one gets `426` `upgrade_required` ("Otterflo Cloud needs Otterflo 2027.1 or later on this server.") |
| Idempotency | `Idempotency-Key` on every write; a repeat within 24 hours gets the first answer |
| Timeouts | 30 seconds a request (a call with `Prefer: wait=25`: 55); no redirects followed |
| Logs | Neither side logs a key, a token, an input or an output |
| Errors | `{ "error": { "code", "message", "details"? } }`, as in `contracts/product-api.md`. The model gateway answers in the providers' own error shape instead ("Models") |

| Status, code | When |
|---|---|
| `400 invalid` | A body or input that doesn't fit (the API's own words in `message`; `details.issues` lists the fields), or a key's request without `Otterflo-Server` |
| `400 invalid_grant` | A link code that is wrong, used or expired, the wrong verifier, or another server's code: any refused exchange |
| `401 unauthorized`, `401 instance_revoked` | No key or a wrong one; a revoked instance |
| `403 server_mismatch` | The key is bound to another `Otterflo-Server` |
| `403 service_off` | The key lacks the service, or the server turned it off |
| `403 plan_limit` | A plan limit is reached ("Billing hooks"). `details`: `{ service, meter, limit, used, resetsAt, manageUrl }`. Never charged |
| `403 account_needs_reconnect`, `403 missing_capability` | A plugin account's provider refused its token, or lacks what the call needs |
| `404 not_found` | Anything of another instance or workspace, or nothing there. A workspace route for a workspace the instance hasn't registered answers `details.workspace: "not_registered"`: the server registers it and tries once more |
| `409 conflict` | A state that doesn't allow it (`storage_in_use`, `installation_in_use`) |
| `426 upgrade_required` | The server's release is too old |
| `429 rate_limited`, `429 account_rate_limited` | The instance's request rate; a plugin account's provider limit or its share of Otterflo's app quota (`details.reason`: `provider_limit` or `shared_quota`, with `retryAfterSeconds` and `providerNote`) |
| `500 internal` | A bug on the cloud's side |
| `503 unavailable` | The cloud or a provider can't be reached. Try again later |

Every answer carries `Otterflo-Request-Id` (the cloud's id for the request, for support); the server logs it with what went wrong, never a body.

### Names

**Decided 2026-11-28: renamed, no legacy names.** The connect service's API uses Otterflo's words from the start: a provider account connected through it is an **account** (as in Settings › Plugins), a sign-in is a **session**, running an API is a **call**. Nothing says "connection", "connected app", "custom id" or "invite". PrimaryAPI's public names and what replaces them:

| PrimaryAPI | Otterflo Cloud |
|---|---|
| Connected app, connection | Account (`account`), keyed by `accountId` |
| `connection` (an API's input), `connectionId`, `customId` | `accountId` (Otterflo's own UUID for the account); no custom id |
| `/v1/connected-apps`, `/v1/connected-apps/:id`, `/v1/connected-apps/by-custom-id/:customId` | `/v1/accounts`, `/v1/accounts/:accountId` |
| `/v1/connected-apps/providers` | `/v1/providers` |
| `/v1/connected-apps/:provider/invites`, `/v1/connected-apps/invites/:id`, `/v1/connect/:token`, `…/go`, `/v1/connected-apps/:provider/start`, `link`, `flows/:id/go` | `/v1/sessions`, `/v1/sessions/:id`, and the one-time address a session answers (`GET /v1/sign-in/:code`) |
| `/v1/connected-apps/:provider/api-key` | `/v1/accounts/key` |
| `/v1/connected-apps/imap/credentials`, `/v1/connected-apps/imap/discover` | `/v1/accounts/credentials`, `/v1/mail-discovery` |
| `/v1/connected-apps/:provider/client-credentials` | `/v1/accounts/client-credentials` |
| `/v1/connected-apps/:id/git-proxy-token` | `/v1/github/installations/:installationId/git-tokens` |
| `/v1/connected-apps/callback/<provider>` (through `<web>/_api`) | `https://api.otterflo.com/oauth/<provider>/callback` |
| `/v1/apps/webhooks/<provider>[/<appId>]` | `/v1/webhooks/<provider>` |
| `/v1/catalog`, `/v1/apis/:sku`; `sku` | `/v1/apis`, `/v1/apis/:api`; `api` |
| `/v1/quote/:sku`, `/v1/run/:sku`, `/v1/requests/:id`, `/v1/results/:id`; `requestId` | `/v1/calls/check`, `/v1/calls`, `/v1/calls/:callId`; `callId` |
| `/v1/uploads` | `/v1/uploads` |
| Status `needs_reauth`; `meta.reauthReason` | `needs_reconnect`; `reason` |
| Errors `connection_required`, `connection_needs_reauth`, `connection_rate_limited`, `connection_access_off`, `approval_required` | `404 not_found` (no such account) or `403 missing_capability`; `403 account_needs_reconnect`; `429 account_rate_limited`; none (no agent rules here) |
| Events `connected_app.connected`, `.needs_reauth`, `.revoked_at_provider`, `.disconnected`, `.invite_expired` | `account.connected`, `account.needs_reconnect` (`reason: "revoked_at_provider"`, …), `account.disconnected`, `session.ended` |
| Headers `PrimaryAPI-Signature`, `PrimaryAPI-Event-Id`, `X-PrimaryAPI-Error` | `Otterflo-Signature`, the event's `id`, `Otterflo-Error` (the git proxy's refusals) |
| Scopes `connections:use`, `connections:manage`; key field `connectionsAccess` | The key's `services` |

The cloud repository's internal names (modules, tables, classes, environment, KMS labels) follow the same words (`otterflo-cloud/docs/port-from-primaryapi.md`, "Names").

## Events from the cloud

Some things happen in the cloud first: an account a provider revoked, a sign-in that finished in a tab that never came back, a GitHub webhook. The cloud keeps a queue per instance; the server reads it.

**Built first (Decided 2026-11-28): an outbound long poll.** The server opens the connection, so it works behind any firewall and needs no inbound port or public address. Hosted reads the same way. One API instance at a time reads (the one holding a Postgres advisory lock, as for `otterflo:run-events`):

`GET /v1/instance/events?after=<seq>&wait=25&limit=100` answers `{ events: [Event], next, resync }` as soon as there are events, or empty after `wait` seconds (`wait` defaults to 0 and is at most 25; `limit` at most 100). `after` acknowledges everything up to it. The server stores `next` (`cloud_links.events_cursor`) after it has handled the events, so they arrive at least once; handlers are safe to repeat (the event `id`). Events are kept 7 days. `resync: true` when `after` is past the newest event or behind the 7-day floor: the server re-reads its accounts, installations and services ("The floor") and reads on from `next`.

**As built (OF-1):** one API instance reads, the one holding the session-level advisory lock `(0x6f66636c, 1)` on a connection of its own; the others wait and try again every 15 seconds. Each event's id is kept in Redis for 7 days (`otterflo:cloud:event:<id>`), so it is handled once; an event whose handler fails stops the batch there and is read again, up to 5 tries, then passed over with an error in the log. Handlers register by type (`CloudEventsService.on(type, handler)`; the floor's parts with `onFloor`): plugins take `account.*` and `session.ended`, GitHub `github.delivery`, the cloud module `instance.updated` and `usage.limit`; `provider.event` has no handler in v1.

**Later, only if a customer needs it:** signed pushes to a public server, `POST <API_PUBLIC_URL>/v1/server/cloud/events` with `Otterflo-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">` keyed with the `eventsSecret` from the link, `t` within 5 minutes, as routines' webhooks are checked.

**The floor:** with no events at all, the server still syncs every hour, and at most once a minute when someone opens Settings › Plugins or Otterflo Cloud: its accounts (`GET /v1/accounts?ids=`, 100 at a time), its GitHub installations and its instance.

Event: `{ id, seq, type, workspaceId, at, data }`.

| `type` | `data` | The server |
|---|---|---|
| `account.connected` | `{ accountId, sessionId, refreshed, fromSession? }` (`fromSession` a boolean, on a consent's other assets) | Completes the connect flow, as its return would |
| `account.needs_reconnect` | `{ accountId, reason }` (`revoked_at_provider`, `token_refused`, `idle`, `credentials_rejected`, `app_replaced`) | The account becomes `needs_reconnect` |
| `account.disconnected` | `{ accountId, reason }` | The account becomes `disconnected`, with `contracts/plugins.md` "Disconnecting"'s effects |
| `session.ended` | `{ sessionId, status: "connected" \| "failed" \| "expired", error }` | Ends the flow |
| `provider.event` | `{ accountId, provider, type, providerType, resource: { kind, id }, occurredAt }`: thin, never content (`email.received`, `chat.message.created`, `social.*`, `commerce.*`, `payments.*`…) | Ignored in v1; routine triggers later |
| `github.delivery` | `{ installationId, deliveryId, event, payload }` in GitHub's own shape, or `payloadUrl` (readable 7 days with the key) for a payload over 256 KB | Handled as a GitHub webhook ("GitHub") |
| `instance.updated` | `{ services, plan }` | Refreshes CloudLink |
| `usage.limit` | `{ service, meter, state: "warning" \| "reached", resetsAt }` | Shows the banner (CloudLink `limits`); tells server admins in the Inbox at `reached` (**not built**: the Inbox item needs its board) |

## Plugins: the connect service

The connect service takes PrimaryAPI's place in `contracts/plugins.md`. It is PrimaryAPI's connection engine, moved into Otterflo Cloud and cut down to what Otterflo uses ("Plugins" in `otterflo-cloud/docs/port-from-primaryapi.md`).

### The client

The API still reaches it through one interface, PLG-A's, renamed: `PrimaryApiClient` becomes **`ConnectClient`** (`apps/api/src/plugins/lib/connect-client.ts`), with `live-connect-client.ts` and `fake-connect-client.ts`. The key argument goes: the client holds the link (key or service token, server and workspace headers).

| PLG-A's method | `ConnectClient` | Route | What changes |
|---|---|---|---|
| `providers(key)` | `providers(ws)` | `GET /v1/providers` | Availability is this instance's and plan's (a provider in review is `available: false` with `reason: "in_review"`). Adds `group` |
| `catalog()` | `apis(ws, { provider? })` | `GET /v1/apis?provider=` (with `ETag`) | Each API carries `ability` (Otterflo's ability id: `read`, `send`, `post`…), `writes` (`never`, `always`, `sometimes`), `writesIf` and `inputRoles`, so `abilities.ts`'s map and its preview map go ("Until PrimaryAPI offers it" items 3, 9, 10) |
| (`GET /v1/apis/:sku`) | `api(ws, api)` | `GET /v1/apis/:api` | |
| `quote(key, sku, input)` | `check(ws, { api, accountId, input })` | `POST /v1/calls/check` | Free and unmetered. `{ valid, problem, writes, items: { max } }`: `writes` is for this input (item 2). No credits |
| `run(key, sku, input, options)` | `call(ws, { api, accountId, input, fields?, maxItems? }, { idempotencyKey, waitSeconds })` | `POST /v1/calls` | `accountId` replaces the `connection` input. Answers `{ status: "done", callId, output: { found, data, reason? }, items, nextCursor }` or `202` `{ status: "running", callId, retryAfterSeconds }`. No credits |
| `request(key, id, trim)` | `result(ws, callId, trim)` | `GET /v1/calls/:callId?fields=&maxItems=` | Readable 24 hours |
| `createInvite(key, provider, …)` | `startSession(ws, { accountId, provider, owner, reconnect, redirectUrl })` | `POST /v1/sessions` | `{ id, url, expiresAt }`: `url` goes straight to the provider's consent screen, with no page between (item 4). No `customId`, no invite |
| `revokeInvite(key, id)` | `endSession(ws, id)` | `DELETE /v1/sessions/:id` | |
| (`GET` an invite) | `session(ws, id)` | `GET /v1/sessions/:id` | `{ id, status, accountId, refreshed, error }`: what the return reads, never the query |
| `connectedApp(key, id)` | `account(ws, accountId)`; `accounts(ws, ids)` | `GET /v1/accounts/:accountId`, `GET /v1/accounts?ids=` | ConnectAccount (below) |
| `setCustomId(…)` | (gone) | | Accounts are keyed by Otterflo's own id |
| `revokeConnectedApp(key, id)` | `disconnect(ws, accountId)` | `DELETE /v1/accounts/:accountId` | Revokes at the provider where it can |
| `connectWithKey(…)` | `connectWithKey(ws, { accountId, provider, owner, apiKey })` | `POST /v1/accounts/key` | |
| `connectWithCredentials(…)` | `connectMailbox(ws, { accountId, owner, login, dryRun })` | `POST /v1/accounts/credentials` | The IMAP check's steps come as `checks` (item 13) |
| (none) | `connectWithClientCredentials(ws, { accountId, provider, owner, … })` | `POST /v1/accounts/client-credentials` | Shopify's merchant app; its screen needs a board |
| (none) | `upload(ws, { name, size, contentType }, stream)` | `POST /v1/uploads`, then `PUT` its `putUrl` | Media from a workspace file: `{ uploadId }` in a call's input (item 12). 24 hours, at most 96 MB |
| `checkKey`, `balance` | `instance()`, `usage(month)` | `GET /v1/instance`, `GET /v1/instance/usage` | The link's account, plan, services and usage (items 6, 7). No balance: no credits |
| `webhookSecret`, `createWebhookEndpoint`, `deleteWebhookEndpoint` | `events(after, wait)` | `GET /v1/instance/events` | The long poll replaces webhook endpoints ("Events from the cloud") |

ConnectAccount: `{ accountId, provider, handle, accountKind, resources: [{ kind, count }], status: "active" | "needs_reconnect" | "revoked", reason, connectedAt }`. Never a token.

### What else changes

| | PrimaryAPI (built) | The connect service |
|---|---|---|
| Auth | A PrimaryAPI key per workspace, or one per deployment | The server's instance key, or hosted's service token ("Linking a self-hosted server") |
| Account mapping | One connected app per Otterflo account, named `customId` `of:<ws>:<w\|u>:<account>` in one PrimaryAPI workspace | Keyed by (instance, workspace, `accountId`). The session carries an `owner` tag: `workspace`, or `person:<opaque>` (an HMAC of the person's id with a key derived from `BETTER_AUTH_SECRET`): no names, no emails |
| Same account twice | Refused across Otterflo workspaces (`bound_elsewhere`, item 1) | Allowed: each workspace and each server connects on its own. In the same workspace, the same provider account with the same `owner` refreshes that account (`refreshed: true`, its id); with the other owner the session fails `bound_in_workspace`. A provider that keeps one grant per app per account (Shopify's store) fails `provider_single_grant` until shared grants are built |
| Several accounts from one consent (Meta's Pages and ad accounts) | One connected app per asset | **Proposed:** the session's first asset is its account; each other asset comes as `account.connected` with a cloud-made `accountId` and `fromSession`, which the server adds with the session's owner and `usedBy` |
| Events | Signed webhooks to `/v1/plugins/primaryapi/events[/:hookId]`, which a private server never gets | The long poll; the hourly sync stays as the floor |
| IMAP | Hosted: through PrimaryAPI (`IMAP_PLUGIN=primaryapi`) | Hosted: `IMAP_PLUGIN=cloud`, the connect service's mail client, with its watcher for new mail (`provider.event` `email.received`). **Self-hosted, linked or not (Decided 2026-11-28): `direct`, on the server**, so passwords stay there; `cloud` is a choice |
| Approvals | Otterflo's cards; PrimaryAPI's REST calls skipped its own agent rules (item 14) | The connect service has no agent rules at all. Otterflo's card is the only approval |
| Money | Credits per call, held and settled in Otterflo's budgets (`PLUGIN_CREDIT_CENTS`) | **Decided 2026-11-28, until plugin pricing is set with the cloud's prices:** plugin calls are part of the plan: no money in Otterflo's budgets, a usage record per call, plan limits in the cloud ("Billing hooks"). Providers that charge per call (X) stay off until priced |
| Your own OAuth apps (W124b) | Registered in PrimaryAPI, with the server's `/oauth/:provider/callback` forwarder | **Decided 2026-11-28: not in v1.** Every sign-in uses Otterflo's app; the forwarder goes. The smaller rules for own apps that PrimaryAPI's research proposed are accepted for when they come |
| GitHub as an account | Left out of the catalog | Still left out: GitHub is its own service ("GitHub") |

### Engine settings carried over

**Decided 2026-11-28** (the founder confirmed PrimaryAPI's open values; the port keeps them):

| Setting | Value |
|---|---|
| Fair share of a provider's quota on Otterflo's apps | 0.25: one workspace (hosted) or one server (self-hosted) may use at most a quarter of a quota Otterflo's app shares with every customer; past it, `429 account_rate_limited` with `reason: "shared_quota"`, free |
| Meta's deauthorize callback | Disconnects the person's accounts **and deletes their stored results** (as the data-deletion callback does) |
| Slack results | Kept 1 day, then deleted (and at once on disconnect) |
| Microsoft | Otterflo's managed app signs in with a **client secret** (no certificate) |
| Outlook attachments | At most 5 MB read, 25 MB sent (Graph's upload session above 3 MB) |
| Gmail over IMAP | Refused: a Gmail or Google Workspace mailbox on the connect service's IMAP answers `use_oauth` ("Connect Gmail instead"). No app passwords. (The server's own mail client, `IMAP_PLUGIN=direct`, is unchanged) |
| Mail settings lookup | Thunderbird's ISPDB is bundled (MPL-2.0; its notice ships with it), with RFC 6186 SRV records after it; never queried live |
| Watched mailboxes (new-mail events) | Metered (`plugins.watched_mailboxes`, daily); priced later |
| An app replaced (a new Otterflo app or client for a provider) | Each account made with the old one becomes `needs_reconnect` (`reason: "app_replaced"`), and the server tells the account's person (their own) or the workspace's owners and admins (the workspace's), in the Inbox and by email. Built |
| PrimaryAPI's Wave 0 values (providers, capabilities, auth methods, scopes, the research's `TODO(founder)` values) | Kept as they are; only the environment names change (`CONNECT_*`, the port's "Provider settings") |

### What crosses the wire

| Server → cloud | Cloud → server |
|---|---|
| Workspace ids and names; account ids, providers and owner tags; each call's API, account and input; a pasted key, an IMAP login or a merchant's client credentials (connected at once, never kept by the server); media bytes for uploads | Providers and API contracts; sign-in URLs; account handles, kinds and statuses; call outputs; events |

The browser goes to the provider and back through `api.otterflo.com/oauth/<provider>/callback`; tokens never pass the server.

### What the cloud stores

| What | How long |
|---|---|
| Tokens, pasted keys, IMAP passwords, client secrets | Sealed ("Security and privacy") until the account is disconnected, its workspace deleted or the server unlinked; then revoked at the provider and deleted. An account unused for 90 days is retired (**Proposed**: revoked at the provider, `account.needs_reconnect` with `idle`, kept so it can be reconnected) |
| Sessions | 30 minutes, then a day as `expired` |
| Call results (outputs) and their inputs, sealed | 24 hours, for `GET /v1/calls/:callId`; deleted at once when the account is disconnected; shorter where a provider's rules say (Google: deleted at disconnect; YouTube: at most 30 days; Slack and Discord: 1 day; Meta: deleted on its deauthorize or data-deletion callback) |
| Call records: API, account, items, outcome, duration | 400 days, as usage ("Billing hooks"). Never inputs or outputs |
| Provider events: the raw body sealed, then the thin event | 7 days |
| Uploads | 24 hours |

### Metered

One usage record per call answered (`plugins.calls`, with provider, API and `writes`), per item for APIs that count results (`plugins.items`), a daily count of connected accounts (`plugins.accounts`), events delivered (`plugins.events`), upload bytes (`plugins.upload_bytes`) and a daily count of watched mailboxes (`plugins.watched_mailboxes`). Invalid input, refusals, `found: false` and failures are recorded but not counted toward limits.

### When it fails

| What fails | What stops | What keeps working |
|---|---|---|
| The cloud can't be reached | Plugin calls through it (tool error: "Otterflo Cloud can't be reached right now. Try again in a minute."), new connects, reconnects | IMAP on the server, GitHub through its own App, databases; accounts keep their last status; events wait in the queue |
| A provider is down or limits an account | That provider's calls (`503`, or `429` `account_rate_limited` with when to try again) | Every other provider |
| A plan limit is reached | New plugin calls (`403` `plan_limit`: "This server's plan has used its plugin calls for November. A server admin can change the plan on app.otterflo.com.") | Reads of results already made; everything else |
| The key is revoked | Every plugin call; accounts become `disconnected` | The rest of the server |

### Hosted

The same service with the service token. Hosted workspaces' accounts are keyed under the instance `hosted`. Hosted's mailboxes use the connect service's mail client (`IMAP_PLUGIN=cloud`) and private mail hosts are always refused there.

## Models: the model gateway

A model gateway the runner's model proxy uses as its upstream. The runner still filters, counts and budgets every call; the gateway holds the providers' keys.

### How a run uses it

1. **Which models.** `GET /v1/models` (key with `models`) answers `{ models: [{ id, provider, name, fast, default, prices: { input, output, cachedInput, cacheWrite } }], fastModel }`. The server caches it for 10 minutes. `prices` are the per-token rates Otterflo's budgets count with (US dollars per million tokens), set by the cloud.
2. **Resolution** (`contracts/agent-runs.md`, "Model resolution and included models"): a workspace with no model provider of its own runs on **Otterflo Cloud models** when the server is linked with `models` on. The operator's own `INCLUDED_MODELS_*` win over them when both are set. Once the workspace adds a provider of its own, its own models win, as today. Only verified email addresses run them, as included models.
3. **A token for the run.** When the runner reads a run's context, the API mints `POST /v1/models/tokens` `{ workspaceId, runId, models: [<model>, <fast model>], maxCostCents, expiresAt }` and gets `{ id, token, expiresAt, baseUrls: { anthropic, openai } }`. `token` is `ofcm_…`; it lives the run's 24 hours plus `maxMinutes`, and the API revokes it when the run ends (`DELETE /v1/models/tokens/:id`).
4. **The context** carries `model: { provider, id, apiKey: <ofcm token>, baseUrl: <the gateway's base for that provider>, providerId: "cloud", keyUnreadable: false, prices }`. The run token, never the instance key, reaches the runner. The sandbox still gets only the runner's `ofp_…` token.
5. **The runner's model proxy** forwards to `baseUrl` for every provider when `providerId` is `cloud` (today only OpenAI-compatible providers take a `baseUrl`), with the run token as the provider key (`x-api-key` for Anthropic, `Authorization: Bearer` for OpenAI-style). Everything else in "Model proxy" stays: the allowlist of fields and tools, reserving the worst case, slices, counting from the stream.

### The gateway

**Decided 2026-11-28:** written in Rust (`otterflo-cloud/apps/model-gateway`), sharing the request filter and the usage reading with the runner's model proxy through a crate the product publishes under MIT, so both apply the same rules.

| Base | Routes |
|---|---|
| `https://api.otterflo.com/models/anthropic` | `POST /v1/messages`, `POST /v1/messages/count_tokens`, `GET /v1/models` |
| `https://api.otterflo.com/models/openai/v1` | `POST /chat/completions`, `POST /responses` (and `/responses/compact`, `GET /responses/:id`, `POST /responses/:id/cancel`), `GET /models` |

- **It checks each call again**, because it can't trust a runner it doesn't run: the token is live, the model is one of the token's, the body passes the same allowlist as the model proxy's ("What a call may hold"), and the call's worst case fits both the token's `maxCostCents` (counted by the gateway itself) and the account's plan allowance.
- **Refusals** come in the provider's own error shape, so SDKs read them: `{ "type": "error", "error": { "type": "permission_error", "code": "plan_limit", "message": "This month's Otterflo Cloud model allowance is used up. A server admin can change the plan on app.otterflo.com, or add a model provider of the workspace's own." } }` (OpenAI-style: `{ "error": { "type", "code", "message" } }`). The runner stops the run as it does for a spent budget, with that message.
- **Streams pass through** as they come; the gateway reads the same usage the proxy reads.
- **Nothing is stored** of a prompt or an answer. Each call leaves a usage record.

### Metered

Per call: `models.input_tokens`, `models.output_tokens`, `models.cache_read_tokens`, `models.cache_write_tokens`, `models.web_searches`, with the model, and `models.cost_micros` at the cloud's rates (what the plan's allowance counts).

### When it fails

| What fails | What stops | What keeps working |
|---|---|---|
| The gateway can't be reached | Runs on Otterflo Cloud models, at their next model call: "Otterflo Cloud's models can't be reached right now. The run stopped; start it again in a few minutes." | Runs on the workspace's own providers |
| The plan's allowance is used up | New calls on cloud models (above) | Own providers |
| The run's token is revoked or expires | That run | Other runs |

- **Remote runners** and a person's Mac never get a run token in v1, as for included models today: a run on a cloud model sent to one answers `400`.
- **Hosted** mints tokens with the service token and stops using `INCLUDED_MODELS_*`: the providers' keys live only in the gateway (**Decided 2026-11-28**).

## GitHub: the `cloud` provider

`GITHUB_PROVIDER=cloud` replaces `primaryapi` (`contracts/github.md`, "Providers"): Otterflo's GitHub App, registered and held by Otterflo Cloud, so a self-hosted server registers none. **Proposed:** `GITHUB_PROVIDER` defaults to `auto`: `direct` when `GITHUB_APP_ID` is set, else `cloud` when the server is linked with `github` on, else GitHub is off.

- **The App:** name "Otterflo" (slug `otterflo`, **Proposed**), the direct provider's permissions and events (Contents read and write, Pull requests read and write, Checks read, Metadata read; Pull request, Push, Check suite, Check run, Issue comment). Setup and Callback URL `https://api.otterflo.com/v1/github/setup`, webhook URL `https://api.otterflo.com/v1/webhooks/github`.
- **Acts as the App** (`actsAs: "app"`, **Decided 2026-11-28**, as the direct provider does): pushes and pull requests show as `otterflo[bot]`; commits stay authored "<agent> for <person>".
- **One workspace per installation (Decided 2026-11-28):** an installation is bound to one (instance, workspace) across Otterflo Cloud; binding it again elsewhere answers `409` `installation_in_use` ("acme is linked to another Otterflo workspace. Remove it there first.").

### The three seams

| Seam | The `cloud` provider |
|---|---|
| Linking | `installUrl(state)` becomes async (an interface change for the GitHub module): `POST /v1/github/install-sessions` `{ state, returnUrl: <API_PUBLIC_URL>/v1/github/setup }` answers `{ id, url }` (GitHub's install page for Otterflo's App). GitHub returns to the cloud's Setup URL; the cloud proves the person can open the installation (the App's OAuth code, `GET /user/installations`), binds it, and sends the browser to `returnUrl?installation_id=…&setup_action=install&state=<the server's state>&cloud_session=<id>`. The server's setup route checks its state as today, then `confirmLink({ installationId, code: cloud_session })` reads `GET /v1/github/install-sessions/:id`: the account, the repository selection and `verifiedPerson: true` |
| (a) Git upstream | `gitUpstream(link, repo, access, actingFor)` asks `POST /v1/github/installations/:installationId/git-tokens` `{ repo, access: "read" \| "write", runId, branch }` and answers `{ upstreamUrl: "https://git.otterflo.com/<installationId>/<owner>/<name>.git", authorization: "Bearer ofcg_…", expiresAt }`. The runner's git proxy, mirrors, branch rule and push approvals are unchanged: it adds that header on the way out, as it adds the installation token today |
| (b) REST | The direct provider's own calls, sent to `https://api.otterflo.com/v1/github/installations/:installationId/api/<GitHub path>` with the key instead of an installation token. The cloud mints the installation token (only the permissions the call needs), forwards to GitHub and answers GitHub's answer as it is, headers included (`ETag`, `x-ratelimit-*`), so the direct provider's mapping and caching code serves both. The allowlist is exactly what the direct provider calls: `GET /installation/repositories`, `GET /repos/{repo}`, `GET /repos/{repo}/branches`, `GET /repos/{repo}/branches/{branch}`, `GET`, `POST /repos/{repo}/pulls`, `GET /repos/{repo}/commits/{ref}`, `GET /repos/{repo}/commits?path=`, `GET /repos/{repo}/commits/{ref}/check-runs`, `GET /repos/{repo}/contents/{path}`, `GET /repos/{repo}/compare/{base}...{head}`, `POST /repos/{repo}/issues/{number}/comments`. Anything else is `404` |
| (c) Webhooks | GitHub delivers to the cloud, which checks `X-Hub-Signature-256`, routes by installation to its (instance, workspace), and queues `github.delivery` ("Events from the cloud"). The server hands each one to its webhook handling as `POST /v1/github/webhooks` does after its signature check; `readWebhook` answers null under `cloud` (the server's own webhook route takes nothing). `installation` events (`deleted`, `suspend`, `unsuspend`) keep the link current, as today. GitHub doesn't retry failed deliveries, so the cloud asks GitHub to redeliver its failed ones for 3 days |

### The git proxy

At `git.otterflo.com`: DNS only, with a public certificate on the git proxy's own host, not proxied through Cloudflare (**Decided 2026-11-28**). PrimaryAPI's group F design, kept: git smart HTTP in front of github.com, streaming both ways, a push read up to its ref-update commands and decided per ref before anything reaches GitHub, LFS batch and locks proxied with the same checks, refusals printed by git as `! [remote rejected] <ref> (<reason>)`.

- **Tokens (`ofcg_…`)** are sealed claims (AES-256-GCM): instance, workspace, installation, the repo's GitHub id (a rename changes nothing), `read` or `write`, the one branch it may push, and an expiry of at most an hour (the runner keeps one until 5 minutes before). Every request checks again that the key is live, `github` is on, the installation is still bound to that workspace and still sees the repo.
- **Push rules in the token:** only `refs/heads/<branch>`, the run's branch, may be updated, and a forced push on it is allowed (it is the run's own). Tags, deletes and every other ref are refused. No approval hook: Otterflo's runner asks before a push, as today. This is the cloud's own fence, so a server can't push to `main` with Otterflo's App.
- **Upstream:** an installation token for that repo, minted in the cloud (`contents: read` for fetches, `write` for pushes) and never returned.
- Limits are GitHub's (a push under 2 GB, files under 100 MB) and the instance's request rate; git traffic has no plan limit while it is free.

### Stored, metered

- **Stored:** each installation's binding and account; queued deliveries for 7 days; one audit row per git operation for 90 days (instance, installation, repo id, service, refs and ids, bytes, duration, GitHub's status, the decision). Never a token, never a body.
- **Metered:** `github.git_operations`, `github.git_bytes_in`, `github.git_bytes_out`, `github.api_calls`, `github.installations` (daily). **Git traffic is free for now (Decided 2026-11-28):** metered only, never limited by the plan.

### When it fails

| What fails | What stops | What keeps working |
|---|---|---|
| The cloud can't be reached | Mirror fetches (runs check out what the mirror has), pushes (git prints "Otterflo Cloud can't be reached. Try the push again."), reads with no mirror, opening pull requests (the run-ended listener tries again, up to an hour apart, as today) | Reads from runners' mirrors; the tree; runs without repos. Webhooks wait in the cloud |
| GitHub is down or its rate limit is used | As with the direct provider | As with the direct provider |

**Hosted** uses `GITHUB_PROVIDER=cloud` with the service token, because one App has one webhook URL and the cloud routes it. Hosted's runners are Otterflo's own, so for them (**Decided 2026-11-28**) `git-tokens` answers GitHub itself as `upstreamUrl` with an installation token for that repo, as the direct provider does, and their git traffic makes no extra hop.

## Storage: `STORAGE_BACKEND=otterflo-cloud`

A backend of the storage service, beside `local`, `s3`, `r2` and `b2` (`contracts/object-storage.md`). Only the storage service touches it, so nothing else changes. **The storage service's side, the encryption layer and its key commands are built (2026-11-28, stream SE)**; `contracts/object-storage.md` ("Encryption", "Otterflo Cloud credentials") has the exact format and every answer the API's route must give. The route itself is the API's (OF-1). **Decided 2026-11-28:** a Cloudflare Workers gateway in front of B2; chunks encrypted by the Otterflo server before upload, on by default; subscription tiers with overage in credits.

### Settings and credentials

| Variable (storage service) | What |
|---|---|
| `STORAGE_BACKEND` | `otterflo-cloud` |
| `API_INTERNAL_URL` | Where it asks for credentials. Default `http://api:4302` |
| `SERVICE_TOKEN` | As today; the API takes it on this route too |
| `STORAGE_ENCRYPTION` | `on` (the default with `otterflo-cloud`) or `off`. With any other backend the default is `off`, and `on` works there too ("Encryption on the server") |
| `STORAGE_ENCRYPTION_KEY_FILE` | The storage key's file. Default `/var/lib/otterflo/storage-key` (`0600`, the storage service's user's) |

- The storage service gets short-lived S3 credentials from the product API, `POST /internal/cloud/storage-credentials` (its service token), which asks the cloud `POST /v1/storage/credentials` with the key (`storage` on): `{ endpoint: "https://storage.otterflo.com", bucket: "<instanceId>", region: "auto", accessKeyId, secretAccessKey, sessionToken, expiresAt }`, for an hour. It asks again 5 minutes before they expire; while it can't, it keeps the ones it has until they expire, then requests fail `503`. No storage credential sits in an environment or a file, and they rotate with the link.
- It asks for credentials until the API answers (up to 5 minutes at start), then opens the storage key ("Encryption on the server") and runs the storage check as for any backend.
- **Objects** keep the layout `ws/<workspaceId>/chunks/<name[0..2]>/<name>`, where `name` is the chunk's hash, or with encryption on an HMAC of it; the gateway puts them under the instance's prefix, so one instance never reaches another's.
- **Moving in and out:** `otterflo-storage migrate --to <file>` with `STORAGE_BACKEND=otterflo-cloud`, `API_INTERNAL_URL`, `SERVICE_TOKEN` and `STORAGE_ENCRYPTION_KEY_FILE` in the file copies the chunks in, encrypting them; the same command with another backend copies them out, decrypting them. Unlinking waits for that ("Rotation and revoking").

### Encryption on the server

**Decided 2026-11-28: on by default.** The storage service encrypts every chunk before it leaves the server and decrypts it after reading, with a key only the server holds. Otterflo Cloud only ever stores ciphertext; B2's server-side encryption stays on underneath.

- **The storage key:** 32 random bytes with a version, in `STORAGE_ENCRYPTION_KEY_FILE`. The storage service makes it on its first start with encryption on when the file is missing (or `otterflo-storage key create` makes it ahead of time). It never leaves the server, except as the backup its admin takes.
- **Derived keys** (HKDF-SHA256 from the storage key): a content key and a name key per workspace (info `otterflo/storage/v1/content/<workspaceId>`, `…/names/<workspaceId>`), and from the content key one key per chunk (salt: the chunk's hash). So no two chunks share a key, and one workspace's keys open nothing of another's.
- **Object names** are `hex(HMAC-SHA256(name key, hash))`: the cloud can't tell which content a chunk holds, or test whether a known file is there. The name key stays the first version's, so names never change.
- **Format:** a 16-byte header (`OFE1`, the key version, the segment size), then the chunk in 64 KiB segments, each sealed with AES-256-GCM under the chunk's key (the nonce is the segment's index; the additional data is the header, the index and whether it is the last segment, so a cut or reordered object fails to open). A 4 MiB chunk grows by 1,040 bytes. The same chunk always encrypts to the same bytes, so a repeated upload changes nothing and an interrupted copy finishes by copying what is missing, as today.
- **Range reads** still read only what they need: a range of the chunk maps to the segments that hold it; the service gets those bytes (`Range` on the stored object, offset by the header and the tags), opens them and cuts the range. At most one segment more is read at each end. Clients see no difference: they talk to the storage service.
- **Small files** (64 KiB or less) are stored inline with their version in the server's Postgres, never in object storage, so this doesn't touch them. File names, folders and versions stay in Postgres too.
- **The key check:** on start the service opens a small object it wrote with each key version (`otterflo-key-check/<version>`). If it can't, it refuses to start: "The storage key doesn't open what is stored in Otterflo Cloud storage. Is `STORAGE_ENCRYPTION_KEY_FILE` the file this server used?" The storage check's probe is encrypted like any chunk and must read back as written.
- **`migrate`** decrypts what it reads from an encrypted store and encrypts what it writes to one, and checks each chunk's hash on its plaintext. An encrypted store's names are HMACs, so `migrate` takes the list of chunks from the storage schema instead of parsing the names it lists. The sample read-back checks plaintext hashes too.
- **Rotation:** `otterflo-storage key rotate` adds a version to the key file; new chunks are written with it, and older ones keep opening with theirs (the header says which). `otterflo-storage rekey --from <version>` rewrites every chunk of an old version (the same name and plaintext, new ciphertext), after which `otterflo-storage key drop <version>` removes it from the file. A key believed exposed: rotate, rekey, drop. Rekeying reads and writes every chunk, so it counts as requests.
- **Losing the key loses the files.** Nobody can read them then: not the server, not Otterflo Cloud, not support. When storage is turned on, Settings › Otterflo Cloud asks a server admin to back the key up outside the server (a password manager or an offline copy), with **Download the storage key** (server admins, signed in within the last 10 minutes; each download is recorded) or `otterflo-storage key export` on the server, and to confirm they kept it; until they do, it shows a banner. A server restored from a backup needs the same key file.
- **What the cloud still sees:** how many chunks each workspace has, their sizes, and when they are written and read. Not their content, their hashes or any file name.
- **Turned off** (`STORAGE_ENCRYPTION=off`, with a warning on the screen): chunks are stored as on any backend, named by their hash. A store holds one kind or the other: switching is a `migrate` to a store set up the other way.

### The gateway

**Decided 2026-11-28:** a Cloudflare Worker at `storage.otterflo.com` in front of one Backblaze B2 bucket.

- It checks each request's SigV4 signature against the temporary key (the cloud keeps issued keys in the Worker's key store: instance, secret, expiry), allows only the requests the storage service makes (`contracts/object-storage.md`, "What the service needs from a store": a put of at most 4 MiB plus the encryption's overhead, a whole or ranged get, a head, a bulk delete, a list of the instance's prefix), re-signs them for B2 with a key scoped to that bucket, and streams them.
- B2 to Cloudflare costs no egress, so serving files costs none.
- The bucket keeps only the last version (a lifecycle rule), so deleted chunks don't stay as hidden versions. B2's server-side encryption is on for the bucket.
- It counts bytes and requests per instance and workspace (from the key's `ws/<id>/`) into the usage records.

### Stored, metered, billed

- **Stored:** the chunks, until the server's sweep deletes them; after a Revoke, 30 days read-only, then deleted.
- **Metered:** `storage.bytes` (a daily gauge per workspace, kept by the gateway from puts and deletes and checked monthly by listing the prefix), `storage.egress_bytes`, `storage.requests` (puts and lists apart from gets and heads).
- **Billed (Decided 2026-11-28):** subscription tiers, each with its included storage; use above a tier's is overage, paid in the account's credits. The values are billing's, not this contract's.

### When it fails

| What fails | What stops | What keeps working |
|---|---|---|
| The gateway or B2 can't be reached | Reading content that no cache holds (opening, downloading, grep over content, runs copying a folder in, the view's first reads) and saving new content. Settings › Otterflo Cloud says so plainly before anyone links storage: "While Otterflo Cloud storage is down, files that aren't on your devices can't be opened." | The tree, names, versions and history (Postgres); small files (inline); files the desktop app already has; the storage service's chunk caches |
| The storage key is missing or wrong | The storage service doesn't start ("The key check") | Nothing that needs file content; the product API's other parts |
| A plan limit on stored GB is reached with no credits left | New uploads (`403` `plan_limit`, shown by the clients as a full disk) | Reads, deletes |

**Hosted** (**Decided 2026-11-28**) keeps its own bucket directly, with its own keys, and no gateway: its storage service is Otterflo's. Its usage comes from the storage schema's own sizes. The encryption layer is the product's, so hosted can use it too; whether it does is a hosting choice outside this contract.

## Billing hooks

The cloud repo's billing owns plans, their limits and what they cost. This contract fixes only what is reported and where limits are checked; it sets no price.

**Usage records** (append-only, one per event, idempotent on `ref`): `{ id, instanceId, workspaceId, service, meter, quantity, unit, dimensions, at, ref }`.

| Service | Meters | Unit | `dimensions` |
|---|---|---|---|
| `plugins` | `calls`, `items`, `accounts` (daily), `events`, `upload_bytes`, `watched_mailboxes` (daily) | count, bytes | `provider`, `api`, `writes` |
| `models` | `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `web_searches`, `cost_micros` | tokens, count, micro-dollars at the cloud's rates | `model`, `runTokenId` |
| `github` | `git_operations`, `git_bytes_in`, `git_bytes_out`, `api_calls`, `installations` (daily) | count, bytes | `installationId`, `repoId` |
| `storage` | `bytes` (daily gauge), `egress_bytes`, `requests` | bytes, count | `class` (`a`, `b`) |

- **Who pays:** a linked server's records belong to its Otterflo account; hosted's belong to each workspace's plan.
- **Where limits are enforced:** in the cloud, in each service, before it serves: the service asks billing's limits (`limits.check(payer, service, meter, quantity)`, cached for a minute) and refuses with `403` `plan_limit` ("The wire"). At 80% and at 100% the instance gets `usage.limit` ("Events from the cloud").
- **On the server:** Otterflo's own budgets still cap runs. Cloud model calls count at the cloud's `prices` in every monthly budget, as model calls do. Plugin calls through the cloud count no money (**Decided 2026-11-28**, until plugin pricing is set with the cloud's prices: they are in the plan). `GET /v1/instance/usage?month=` is what Settings › Otterflo Cloud and Usage show.
- **Paid upstreams** (X charges per post): off until the founder prices them.
- **Git traffic:** free, metered only ("GitHub").
- **Storage:** tiers with overage in credits ("Storage").
- **Plugin calls:** priced later, with the cloud's prices; until then in the plan.

## Security and privacy

### What Otterflo Cloud holds

| Data | Where and how | How long |
|---|---|---|
| Plugin accounts' tokens, pasted keys, IMAP passwords, client secrets | The connect database, each sealed (AES-256-GCM, its additional data the instance, workspace, provider, account and field) with the account's own random data key; only the data key wrapped by AWS KMS is stored | Until disconnected, the workspace deleted or the server unlinked; revoked at the provider then |
| Call inputs and outputs | Sealed in the connect database | 24 hours, or less by the provider's rules; deleted at disconnect |
| Provider events | The raw body sealed; the thin event in the instance's queue | 7 days |
| Media uploads | Object storage | 24 hours |
| Model prompts and answers | Not stored: streamed through | None |
| Git traffic | Not stored: streamed through; audit rows without content | 90 days (audit) |
| GitHub webhook payloads | The instance's queue | 7 days |
| File chunks (storage) | B2: encrypted by the server before upload with keys only the server holds (unless a server admin turned it off), and server-side encrypted by B2 underneath | Until the server deletes them; 30 days after a Revoke |
| Instance keys | SHA-256 with a pepper, and the last 4 | While the instance lasts |
| The server: name, addresses, release, workspaces' ids and names | The instance tables | While linked; 30 days after |
| Usage records | Billing | 400 days |
| Request logs | Metadata only: route, status, duration, instance, workspace. No keys, tokens, inputs, outputs or bodies | 30 days |

### Keys and isolation

- **KMS.** A KMS key of Otterflo Cloud's own (alias `otterflo-cloud/account-tokens`; encryption context `{ purpose: "otterflo-account-token", instance, workspace, provider, account }`), in an AWS account apart from PrimaryAPI's. Unwrapped data keys are cached in memory for 5 minutes. KMS refusing is a failure of the call, never a reason to wipe. **Disabling the key stops every token from opening at once: the kill switch.** Production refuses to start without it.
- **The vault** (session state, events secrets, sealed inputs and results) has its own keys, themselves wrapped by KMS at start (`purpose: "otterflo-vault-key"`).
- **Isolation.** Every row carries its instance and workspace, and every query is scoped to the caller's. A key reaches only its instance; tests prove another instance's ids answer `404`.
- **Tokens never leave.** No route answers a provider token, a GitHub installation token for a self-hosted caller, or a model provider key.
- **Provider sign-ins** return to `api.otterflo.com/oauth/<provider>/callback` and then only to the instance's registered `API_PUBLIC_URL`.
- **Abuse:** a rate limit per instance and per workspace on every service, and the cloud can revoke a key.

### The privacy policy's processor line

Proposed text for otterflo.com/privacy (the operator is Program Alpha, Inc.), and the same facts in `docs/self-hosting/otterflo-cloud.md`:

> **Otterflo Cloud.** When a self-hosted Otterflo server is linked to Otterflo Cloud, Program Alpha, Inc. processes data for that server's operator, as its processor, only for the services the operator turns on: the sign-in tokens of the app accounts connected through it and the results of their calls; model prompts and answers, passed to the model provider and not stored; Git traffic for repositories reached through Otterflo's GitHub App, passed to GitHub and not stored; and the files kept in Otterflo Cloud storage, which the server encrypts before upload by default with a key Program Alpha, Inc. never holds, so it can't read them. Hosted Otterflo uses the same services. Subprocessors: Amazon Web Services (hosting, key management), Cloudflare (network, storage gateway), Backblaze (file storage), GitHub, and the model and app providers the workspace uses.

## Settings

| Variable (API) | What |
|---|---|
| `OTTERFLO_CLOUD` | `live` (the default), `fake` (in memory, for tests and development; refused when `NODE_ENV=production`) or `off` (never talks to the cloud; Settings › Otterflo Cloud is hidden) |
| `OTTERFLO_CLOUD_URL` | Default `https://api.otterflo.com` |
| `OTTERFLO_CLOUD_WEB_URL` | Default `https://app.otterflo.com`: the link page and the account's pages |
| `OTTERFLO_CLOUD_KEY` | A key from the environment ("From the environment"). Never stored, returned or logged |
| `OTTERFLO_CLOUD_SERVICE_TOKEN` | Hosted only: makes `mode: hosted` |
| `OTTERFLO_CLOUD_FAKE_SEED` | With `fake`: a JSON file it starts with. **As built:** `{ "cloud": { "storage": { endpoint, bucket?, region?, accessKeyId, secretAccessKey, sessionToken? } }, "connect": { "providers": [...], "apis": [...] } }`; models and installations come with OF-2 |
| `SERVER_ADMIN_EMAILS` | Who manages the link (**Decided 2026-11-28**), comma-separated; unset, the owners of the oldest workspace |
| `IMAP_PLUGIN` | `direct` (the default), `cloud` (hosted), `fake` or `off` |
| `GITHUB_PROVIDER` | `auto` (**Proposed** default), `direct`, `cloud` or `fake` |

**Removed:** `PRIMARYAPI_PROVIDER`, `PRIMARYAPI_URL`, `PRIMARYAPI_WEB_URL`, `PRIMARYAPI_CALLBACK_URL`, `PRIMARYAPI_API_KEY`, `PRIMARYAPI_WEBHOOK_SECRET`, `PRIMARYAPI_FAKE_SEED`, `PLUGIN_CREDIT_CENTS`; `IMAP_PLUGIN=primaryapi` and `GITHUB_PROVIDER=primaryapi`.

**The fake** (`OTTERFLO_CLOUD=fake`, the Docker stack's default): the cloud in memory, answering at the wire (`apps/api/src/cloud/lib/fake-cloud.ts`, a transport the real clients send their requests to, so the tests exercise them). A fake link page (`GET /v1/server/cloud/fake/link`) links at once, or says no with `?deny=1` (`?error=expired` and `plan_required` too); a fake approval page (`GET /v1/server/cloud/fake/approve`) approves services at once; fake keys are `ofck_test_<name>_<letters and digits>`, made an instance on first use (`ofck_test_refused_0000` is refused); a fake consent page (`GET /v1/plugins/cloud/fake/consent/:sessionId`, `?account=`, `?also=` for a second asset of the same consent, or `?deny=1`) connects a made-up account; fake models answer through the scripted model and fake installations work as `GITHUB_FAKE_SEED`'s do (OF-2: they mount on the fake with `FakeCloud.mount`). **No test calls Otterflo Cloud.**

**Proxies:** route `/v1/server/cloud/link/return` and `/v1/plugins/connect/return/` to the API as plain browser GETs, as today. The runner and the storage service need outbound HTTPS to `api.otterflo.com`, `git.otterflo.com` and `storage.otterflo.com` when those services are on; sandboxes reach none of them.

### What is stored on the server

| Table | What |
|---|---|
| `server_identity` | One row: `server_id`, `created_at` |
| `cloud_links` | One row while linked (and with a key from the environment or the service token, for the events cursor): `instance_id`, `key_sealed`, `key_last4`, `key_source` (`link`, `pasted`, `environment`, `service`), `name`, `account_name`, `plan_name`, `services` (jsonb: on, approved), `linked_by`, `linked_at`, `status`, `status_at`, `status_reason`, `checked_at`, `events_cursor`, `events_secret_sealed`, `limits`, `storage_used_at` (the storage service's last ask for credentials) |
| `cloud_link_requests` | `id`, `user_id`, `state_hash`, `verifier_sealed`, `services`, `status`, `reason`, `expires_at`, `created_at` |
| `plugin_primaryapi_links` | Dropped (a new migration; nobody uses it) |
| `plugin_accounts.connected_app_id` | Dropped: the account's own id names it in the cloud. `via` becomes `cloud` or `direct` |
| `plugin_connect_flows.invite_id` | Becomes `session_id` (a new column; the old one dropped) |
| `storage_key_events` | **Built:** each download of the storage key by a server admin (`exported`) and each word that they kept a copy (`kept`): `kind`, `user_id`, `user_name`, `key_version`, `created_at`. Never the key |

## What changes in the product

| Where | Change |
|---|---|
| `contracts/plugins.md` | The connect service replaces PrimaryAPI ("Otterflo Cloud" in its "What changed" list) |
| `contracts/github.md` | `cloud` replaces `primaryapi`; `installUrl` becomes async; `GITHUB_PROVIDER=auto` |
| `contracts/agent-runs.md` | Otterflo Cloud models in model resolution; `providerId: "cloud"` and `baseUrl` for every provider in the model proxy |
| `contracts/object-storage.md` | `STORAGE_BACKEND=otterflo-cloud`; the encryption layer (`STORAGE_ENCRYPTION`, `STORAGE_ENCRYPTION_KEY_FILE`) and its effect on object names, range reads and `migrate` |
| `contracts/spend.md`, `contracts/product-api.md` | Plugin calls through the cloud count no money; the new routes |
| `contracts/web-addresses.md` | `/w/{ws}/settings/otterflo-cloud`; `/link-done` (global) |
| `apps/api/src/cloud/` (new module) | The link, the key, identity, workspace registration, the events reader, `CloudClient` (the base client the four services use), the internal storage-credentials route |
| `apps/api/src/plugins/` | `ConnectClient` and its fake; routes and tables above; events from the reader; spend without money |
| `apps/api/src/model-providers/`, `apps/api/src/runs/` | The "Otterflo Cloud" row; run tokens in the context |
| `apps/api/src/github/` | `CloudGithubProvider` (replacing `primaryapi-github.provider.ts`), a transport seam in the direct provider so both share its REST code, deliveries from the reader |
| `apps/runner` (model proxy) | `baseUrl` for every provider when `providerId` is `cloud` |
| `apps/storage` (`backend.rs` and a new encryption layer) | The `otterflo-cloud` preset and its refreshing credentials; encryption of chunks in 64 KiB segments, HMAC names, the key file, the key check, `key create`, `key export`, `key rotate`, `rekey`, `key drop`; `migrate` across encrypted and plain stores |
| `apps/web` | The screens below, from their boards |
| `docs/architecture.md`, `docs/development.md`, `docs/self-hosting/` | Otterflo Cloud for PrimaryAPI; the variables; a new `otterflo-cloud.md` ("What leaves your server when you link") |

## Screens

None is drawn yet. Each needs a Paper board and the founder's approval before UI code.

| # | Screen | What it must show |
|---|---|---|
| 1 | Settings › Otterflo Cloud, not linked (server admin) | The four services, each with what it replaces and what it sends to the cloud (icons, not paragraphs); **Link this server**; **Paste a key instead**; "Your server works without it." Replaces W124a's key form |
| 2 | Waiting for the link | "Finish in the new tab", Open again, Cancel; the failure cases (`access_denied`, `expired`, `wrong_person`) |
| 3 | Paste a key | The field, where to get one (Linked servers on app.otterflo.com), the errors (refused, bound to another server, can't reach the cloud) |
| 4 | Settings › Otterflo Cloud, linked | The account and plan, linked by and when, the key's last 4 and source, a switch per service with its state and this month's usage, Manage on app.otterflo.com, Rotate key, Unlink (its confirm says what stops, and refuses while storage is in use). Replaces W124b |
| 5 | The same, for a member who isn't a server admin | Linked or not, by whom, which services; no buttons |
| 6 | Banners and states | Revoked by the account, key refused, unreachable, a plan limit near and reached, a service not approved yet (approve on app.otterflo.com) |
| 7 | Settings › Plugins, server not linked | W120 with app accounts' chips gray and one line to link; IMAP, GitHub and databases normal |
| 8 | Model providers with Otterflo Cloud models | The read-only row, the allowance used this month, what happens when a provider of the workspace's own is added |
| 9 | Connect GitHub through Otterflo's App | W113a's variant for `cloud`: the install goes through Otterflo Cloud; the `installation_in_use` error |
| 10 | Storage in Otterflo Cloud | Where files live; the outage warning; the storage key: backing it up (Download, or the command), confirming it was kept, its versions and Rotate; turning encryption off, with what that means; how to move in or out (the command) |
| 11 | app.otterflo.com/link (cloud side) | Sign in or sign up, then: the server's name and host, large; the plan to pick; each service with what it sends; Link; the errors (expired request, a return address that isn't allowed); "Returning you to your server" |
| 12 | Linked servers (app.otterflo.com) | Each server's name, host, services, usage this month and last seen; Add a server with a key (the key shown once); a server's page with usage per service and per workspace; Revoke (its confirm says what stops) |
| 13 | Billing (app.otterflo.com) | The plan's included usage per service and the meters against it; the billing stream draws it with its plans |

## As built (OF-1)

Built 2026-11-28 by stream OF-1. What the build settled where this contract left it open, or reads it differently; the rest is as above.

**The link.**

- **The return's endings** (`WEB_URL/link-done?status=…`): `linked`; `error` with `reason` `access_denied`, `expired`, `plan_required` (the cloud's), `wrong_person` (not signed in here as the admin who started it: the request stays pending, so the right person can still come back), `invalid_grant` (a refused exchange), `unreachable`, `not_found` (no such request) or `internal`; and `approved` from the fake's approval page.
- **Linking again** (a link or a pasted key for another instance): the new key is stored first, then the old instance is unlinked with its own key (`DELETE /v1/instance`), and every account through the old link becomes `disconnected` on the server at once, with "Link it again, then reconnect it". A revoke the server learns of (`401 instance_revoked`) does the same.
- **Storage in use** (unlink's `409 storage_in_use`, CloudLink `services.storage.inUse`): the storage service asked for credentials within the last 2 hours (it asks every hour). The product API can't read the storage service's settings, so a server that moved its files out can unlink 2 hours after its storage service stopped asking.
- **`unreachable`** comes after 5 minutes without an answer, counted by each API instance from its first failure; any answer clears it.
- **The release** sent as `Otterflo-Version` and at link: `2026.12.0`, a constant in `apps/api/src/cloud/lib/cloud-wire.ts` until releases are numbered.
- **The owner tag** is an HMAC of the workspace's and the person's ids (`person:` plus 32 base64url characters), so one person has a different tag in each workspace and the cloud can't tie them together.
- **Idempotency keys** on every write: `of-<what>-<uuid>`; a plugin call's `of-<action id>-<n>`, so a retried call never runs twice.

**The connect service's wire, as the server reads it** (`apps/api/src/plugins/lib/live-connect-client.ts`; the fake answers the same):

| Route | Request | Answer |
|---|---|---|
| `GET /v1/providers` | | `{ providers: [{ id, name, group, available, reason, authMethods }] }` (`items` is read too) |
| `GET /v1/apis` | | `{ apis: [ConnectApi] }`, with `ETag`; `GET /v1/apis/:api` answers one ConnectApi. ConnectApi: `{ api, title, summary, provider, ability, writes, writesIf, inputRoles: { <field>: <role> }, inputSchema, outputSchema, examples, notes }`; the roles are the cloud's (`recipients`, `cc`, `bcc`, `subject`, `body`, `body_html`, `text`, `title`, `media`, `attachments`, `visibility`, `channel`, `thread`, `target`, `amount`) |
| `POST /v1/sessions` | `{ accountId, provider, owner, reconnect, redirectUrl }` | `201` `{ id, url, expiresAt }` |
| `GET /v1/sessions/:id` | | `{ id, status, accountId, refreshed, error: { code, message } \| null }` (a string `error` is read as its code). `wrong_account`'s `message` names the account signed in as |
| `GET /v1/accounts?ids=` | Up to 100 ids | `{ accounts: [ConnectAccount] }`, only those of this instance and workspace |
| `POST /v1/accounts/key` | `{ accountId, provider, owner, apiKey }` | `201` `{ account: ConnectAccount, refreshed }` |
| `POST /v1/accounts/credentials` | `{ accountId, owner, dryRun }` and the mail login's fields beside them (`email`, `displayName?`, `password`, `imap`, `smtp?`) | `{ dryRun, ok, reason, checks, account? }`; a failed check is `400 invalid` with `details: { reason, checks }` |
| `POST /v1/calls/check` | `{ api, accountId, input }` | `{ valid, problem, writes, items: { max } }` |
| `POST /v1/calls` | `{ api, accountId, input, fields?, maxItems? }`, `Prefer: wait=25` | `200` `{ status: "done", callId, output, items, nextCursor }` or `202` `{ status: "running", callId, retryAfterSeconds }` |
| `GET /v1/calls/:callId?fields=&maxItems=` | | As `POST /v1/calls` |
| `POST /v1/uploads` | `{ name, size, contentType }` | `201` `{ uploadId, putUrl, expiresAt }`; then a `PUT` of the bytes to `putUrl`, with no key unless `putUrl` is under `OTTERFLO_CLOUD_URL` |
| `GET /v1/mail-discovery?email=` | | `{ imap, smtp, source }` |

Every connect route is a workspace route (`Otterflo-Workspace`). The client is built and exercised; the server doesn't use `upload`, `mailDiscovery` or `connectWithClientCredentials` yet (media by `{ path }`, a settings lookup in the IMAP form and Shopify's merchant app wait for their screens and wiring).

**For other streams:**

| Stream | Uses |
|---|---|
| OF-2 (models, GitHub) | `CloudService.client` (`apps/api/src/cloud/services/cloud.service.ts`): every request with the link's credentials and headers, `CloudError` on refusals; `CloudService.block(service)` (`null`, or `off`, `not_linked`, `service_off`, `plan_limit`, `cloud_unreachable`); `CloudEventsService.on(type, handler)` and `.onFloor(hook)`; `CloudService.fake?.mount(prefixes, handler, { service, workspace })` for the fake's models and GitHub routes. `github.delivery` already goes to `GithubWebhooksService.handle` (`apps/api/src/github/services/github-cloud-events.service.ts`) for any provider but `direct`, reading `payloadUrl` with the key |
| OF-3 (screens) | The routes above, CloudLink (with `statusAt`, `statusReason`, `checkedAt`, `limits`), StorageKey, the catalog's `cloud: { mode, ready, canLink }` and `reason`s (`contracts/plugins.md`), and the `/link-done` page the return sends the browser to (not built: a tab that tells the first one over the `otterflo-cloud` `BroadcastChannel` and closes) |
| SE (storage) | `POST /internal/cloud/storage-credentials`, as `contracts/object-storage.md` says |

**Not built:** the Inbox item for server admins at `usage.limit` `reached` (its board first); signed event pushes (not in v1); the models and GitHub services (OF-2); the screens (OF-3).

## Decisions

**Decided 2026-11-28**, by the founder (1 to 6) and the lead (7 to 16), and applied above:

1. **Storage gateway:** a Cloudflare Worker in front of B2 ("The gateway").
2. **Storage encryption:** on by default, done by the Otterflo server before upload with a key only it holds; B2's server-side encryption stays on underneath ("Encryption on the server").
3. **Storage billing:** subscription tiers with overage in credits.
4. **`git.otterflo.com`:** DNS only, with a public certificate, not proxied through Cloudflare. Git traffic is free for now, metered only.
5. **Names:** renamed, no legacy "connection" names in the connect service's API ("Names").
6. **PrimaryAPI's engine settings** carried over ("Engine settings carried over"). **Plugin pricing** is set later with the cloud's prices; until then plugin calls are part of the plan, with no money in Otterflo's budgets, and providers that charge per call (X) stay off.
7. Your own OAuth apps (W124b): not in v1.
8. Who links: `SERVER_ADMIN_EMAILS`, else the owners of the oldest workspace; the link covers the whole server.
9. Events: the outbound long poll first; signed pushes only on demand; the hourly sync as the floor.
10. Self-hosted IMAP stays on the server, linked or not.
11. GitHub through the cloud acts as the App (`otterflo[bot]`), as the direct provider does; commits are authored "<agent> for <person>"; one workspace per installation; hosted's runners get installation tokens directly.
12. Hosted: models through the gateway; storage in its own bucket, directly.
13. The model gateway in Rust, sharing an MIT crate with the runner's model proxy.
14. The account pages in otterflo-cloud's `apps/account`.
15. The cloud's code layout (`otterflo-cloud/docs/port-from-primaryapi.md`, "The target layout").
16. Dev ports 4400–4419 (checked free).

**Still proposed:** the addresses on otterflo.com (but `git.`, decided), `GITHUB_PROVIDER=auto`, the App's slug, several accounts from one consent, retiring accounts unused for 90 days, the service token refused on the public host, the retention periods in "Security and privacy".

## Open items for counsel

1. **Model providers' terms** on serving our model access, through the gateway, to servers we don't run. Before `models` is offered to self-hosted servers.
2. **Claude Code installed at sandbox start from npm**, not baked into the sandbox templates, until counsel says how it may be distributed.
3. Carried from PrimaryAPI's research, to read again for Otterflo: Google's Workspace AI Tools Addendum (from 2027-02-01), YouTube's API policies, X's Developer Agreement, LinkedIn's API Terms, Slack's terms. Those providers wait for it.

## Hosting to-dos

1. **Static egress addresses** for the connect service, for Shopify's (and any provider's) allowlists.
2. **Git proxy bandwidth:** every self-hosted clone and push through `git.otterflo.com` leaves our host. It is free to customers for now and metered (`github.git_bytes_*`): watch it, and size the host for it.
3. `git.otterflo.com`: its own DNS record and public certificate on the git proxy's host (no Cloudflare proxy), no request buffering, 2 GB bodies, long timeouts.
4. A KMS key in Otterflo Cloud's own AWS account, and the hosted service token's private route.

## Registering Otterflo's provider apps

**Decided 2026-11-28 (lead).** Every provider app is registered under the name "Otterflo". One redirect per provider id; Google's products share one OAuth client and one callback. The connect service serves `/oauth/<provider>/callback` at `api.otterflo.com` and the webhooks at `api.otterflo.com`. Redirect URIs can be registered before anything is hosted; URLs a provider checks when they are saved (Slack's Request URL, Discord's Interactions URL, Meta's webhooks) are saved only after the connect service is deployed with that provider's secrets.

| Provider app | Redirect (OAuth callback) | Webhooks and other URLs |
|---|---|---|
| Google (one OAuth client: Gmail, Drive, Calendar, YouTube, Ads, Analytics, Search Console, Tag Manager, Business Profile) | `https://api.otterflo.com/oauth/google/callback` | Authorized domain `otterflo.com`; Gmail push (Pub/Sub) later |
| Microsoft (Entra) | `https://api.otterflo.com/oauth/microsoft/callback` | Publisher domain `otterflo.com` via `https://otterflo.com/.well-known/microsoft-identity-association.json`; Graph subscriptions are created by the service at `https://api.otterflo.com/v1/webhooks/microsoft/<subscription>` |
| Slack | `https://api.otterflo.com/oauth/slack/callback` | Events Request URL `https://api.otterflo.com/v1/webhooks/slack` |
| Discord | `https://api.otterflo.com/oauth/discord/callback` | Interactions Endpoint URL and Webhook Events URL `https://api.otterflo.com/v1/webhooks/discord` |
| Meta (Facebook Login for Business) | `https://api.otterflo.com/oauth/facebook/callback`, `https://api.otterflo.com/oauth/instagram/callback`, `https://api.otterflo.com/oauth/meta-ads/callback` | Webhooks `https://api.otterflo.com/v1/webhooks/facebook`, `…/instagram`, `…/meta-ads`; data deletion `https://api.otterflo.com/v1/webhooks/meta/data-deletion`; deauthorize `https://api.otterflo.com/v1/webhooks/meta/deauthorize` |
| GitHub App "Otterflo" | Callback and Setup URL `https://api.otterflo.com/v1/github/setup` | Webhook `https://api.otterflo.com/v1/webhooks/github` |
| LinkedIn (after counsel) | `https://api.otterflo.com/oauth/linkedin/callback` | |
| X (after counsel) | `https://api.otterflo.com/oauth/x/callback` | `https://api.otterflo.com/v1/webhooks/x` |
| TikTok (later) | `https://api.otterflo.com/oauth/tiktok/callback`, `https://api.otterflo.com/oauth/tiktok-business/callback` | |
| Stripe, Shopify | None in v1: Stripe connects with a restricted key, Shopify with the merchant's own app | Per-account endpoints the service creates itself |

Development uses separate "Otterflo Dev" apps whose redirects point at the local connect service, so production apps never list a localhost URL.

## Not in v1

- Signed event pushes (the long poll is enough).
- Your own OAuth apps through the connect service; GitHub as an app account (its APIs for issues and reviews); person-acting GitHub.
- Cloud models on remote runners and on a person's Mac.
- Shared provider grants (one Shopify store in two workspaces).
- Per-workspace choice of services on one server.
- A relay that lets devices reach a server behind a firewall through the cloud.
