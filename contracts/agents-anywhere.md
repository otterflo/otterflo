# Agents anywhere

**Status: Accepted 2026-11-28 (stream SEAM). Stream 1, the authorization server, built 2026-11-28 (`apps/api/src/agent-connections`, migration `1795913602561-AgentConnections`): "Built (stream 1)". Stream 3, the generated files' API, built 2026-11-28 (`apps/api/src/agent-files`): "Built (stream 3)". Stream 4, instructions, built 2026-11-28 (`apps/api/src/instructions`, migration `1795913800100-AgentInstructions`): "Built (stream 4)". The rest not yet.** Every question was decided the same day ("Decided"), and the spikes (stream 0) ran the same day; their results are in this contract, and two changes they suggest wait for the lead's OK ("Spike results", "Needs an OK"). The founder's requirement, 2026-11-28: "I essentially need it to be seamless whether someone is using local agents or remote workspace." An agent gets the same files and paths, the same workspace map, the same Otterflo tools, the same rules and approvals, and the same attribution whether it runs in a person's own terminal on their synced folder (Claude Code, Codex, Cursor, VS Code with Copilot, Gemini CLI, OpenCode, Antigravity, Kiro, …) or in an Otterflo run (a cloud sandbox, or the person's Mac).

Five changes make that true:

1. **Agents sign in.** Otterflo's MCP server takes OAuth, per the current MCP authorization spec, so an agent on someone's machine connects without a key in any file ("Signing agents in: OAuth for `/mcp`").
2. **A local session is the person's.** Calls made with that sign-in follow the person's rules, as a run they started does, and ask in the terminal or in the Inbox ("A local session is the person's").
3. **Otterflo writes the same files everywhere.** The folder's root on a Mac and a run's sandbox get the same generated, read-only `AGENTS.md` (with "Your access", the instruction layers and the map), and each connected agent gets one pointer to one MCP server ("The generated files").
4. **Read only stays read only** on the computer, so nothing gets stuck failing to upload ("Read only on the computer").
5. **GitHub through MCP**, for every caller ("GitHub tools").

The pieces it builds on: the MCP server and API keys (`contracts/product-api.md`, "MCP server", "API keys"), runs, rules and approvals (`contracts/agent-runs.md`), plugins (`contracts/plugins.md`), the workspace map (`contracts/workspace-map.md`), the workspace view (`contracts/workspace-view.md`), the desktop app's workspace folder and Claude Code (`contracts/desktop.md`), GitHub (`contracts/github.md`), and hidden parts (`contracts/chat-sharing.md`).

## The same everywhere

| | A local session: the person's own agent in their terminal or editor | A run on their Mac (`contracts/desktop.md`, "Run my tasks on this Mac") | A cloud run (a sandbox) |
|---|---|---|---|
| Files and paths | The workspace folder (or the drive): workspace paths under its root, `<root>/Marketing/plan.md` is `/Marketing/plan.md` | The same folder | `/workspace`: the view, at the same workspace paths (`contracts/workspace-view.md`) |
| `AGENTS.md`, `CLAUDE.md` | Generated at the root for the person, read only ("The generated files") | The same files: the run works in that folder | Virtual, read-only files at `/workspace`, compiled by the same code for the run |
| The MCP server | One, named `otterflo` (Gemini CLI: `otterflo-<slug>`, "Needs an OK", 2): `<API_PUBLIC_URL>/mcp/w/<workspaceId>`, signed in with OAuth | One, named `otterflo`, with the run's token (it replaces the folder's own entry for that session: "Mac runs on the same folder") | One, named `otterflo`, with the run's token, through the sandbox gateway |
| Tools | Every Otterflo tool, one list (`contracts/product-api.md`, "MCP server"), plus `get_instructions`, `update_instructions` and the GitHub tools | The same | The same |
| Rules | The person's rules, with the connection's mode and the workspace's cap | The run's rules | The run's rules |
| Ask | In the terminal (elicitation), else a card in the Inbox and the desktop app | A card in the web and the app | A card in the web |
| Attribution | "Claude Code on Alex's Mac" | "Claude Code on Alex's Mac" | "Claude Code for Alex Morgan" |
| Git | The person's own git and credentials | The person's own git | The runner's git proxy; every push asks (`git_push`) |
| Pull requests, checks, comments | `open_pull_request` and the GitHub tools | The same | Opened at run end, and the same tools |

### Words

- **Local session:** an agent the person runs themselves, outside any Otterflo run, connected to the MCP server with OAuth (or an API key, "API keys").
- **Connection:** one sign-in of one agent (an OAuth client) for one person in one workspace. It holds the agent, the device and the mode, and it is what "Connected agents" lists and revokes.
- **The root:** a workspace folder's top folder (`~/Code/acme`), or a drive's (`~/Otterflo/Acme`), where only team folders sync and everything else is this Mac's own (`contracts/desktop.md`, "What never syncs in a workspace folder").

## Signing agents in: OAuth for `/mcp`

### The spec

The MCP specification's current revision is **2026-07-28** (modelcontextprotocol.io/specification/2026-07-28, "Authorization"; its changelog). Otterflo serves it, and **2025-11-25** for clients that haven't moved yet. What matters here:

| | 2026-07-28 | What Otterflo does |
|---|---|---|
| Protected resource metadata (RFC 9728) | Required; found from the `401`'s `WWW-Authenticate: … resource_metadata="…"` or at the well-known path | Both ("Discovery") |
| Authorization server metadata | RFC 8414 or OpenID Connect discovery; clients try both | RFC 8414, from Better Auth (OpenID discovery needs the `openid` scope, which Otterflo doesn't offer) |
| Client registration | Pre-registered (SHOULD), then Client ID Metadata Documents (SHOULD), then dynamic client registration (MAY, **deprecated**) | All three, in that order of preference ("Registering a client") |
| PKCE | `S256`, always; a client refuses a server whose metadata lacks `code_challenge_methods_supported` | Required for every client |
| Resource indicators (RFC 8707) | `resource` on the authorization and token requests; the server checks the token's audience and never passes a token on | Each workspace is its own resource ("The server's addresses") |
| `iss` in the authorization response (RFC 9207) | SHOULD, and advertised | Sent and advertised |
| Refresh tokens for public clients | MUST rotate | Rotated on every use |
| Step-up | `403` with `error="insufficient_scope"` | One scope for now, so not used ("Authorizing") |
| Sessions | No `initialize`, no `Mcp-Session-Id`: every request carries `_meta` (the protocol version and the client's capabilities); `server/discover` | Served ("Protocol versions") |
| Elicitation | Multi round-trip requests: the server answers `resultType: "input_required"` with `inputRequests` and a signed `requestState`, and the client calls again with `inputResponses`; form and URL modes | Used for Ask with 2026-07-28 clients that declare it; 2025-11-25 clients wait on the card ("Asking") |

### The server's addresses

| Address | Takes | Workspace |
|---|---|---|
| `<API_PUBLIC_URL>/mcp/w/<workspaceId>` (new) | OAuth tokens whose audience is this address; API keys of this workspace (another workspace's key: `403`) | Fixed by the address. What every generated pointer file names |
| `<API_PUBLIC_URL>/mcp` | API keys, as today; OAuth tokens whose audience is `/mcp` | The key's; for OAuth, the one picked on the consent page. For clients that take one address for everything (a claude.ai or ChatGPT connector) |
| `/internal/mcp`, `/v1/runner/mcp` | Run tokens, unchanged | The run's |

- **Why one address per workspace.** Agents keep their saved sign-in per server address. With one shared address, a person with two workspaces in two folders on one Mac would get the first workspace's token in the second folder. A workspace's own address also makes its id the token's audience, so a token for Acme can't be used on Harbor.
- `<workspaceId>` is the UUID, not the slug: slugs can change (`contracts/product-api.md`, "Workspace addresses"), and a pointer file must keep working.
- A path with any other suffix answers `404`. Run tokens on the public paths still get `403` (`contracts/product-api.md`, "MCP server").

### Discovery

| Method and path | Auth | Returns |
|---|---|---|
| `GET /.well-known/oauth-protected-resource/mcp/w/:workspaceId` | None | `200` `{ resource: "<API_PUBLIC_URL>/mcp/w/<id>", authorization_servers: ["<issuer>"], scopes_supported: ["workspace"], bearer_methods_supported: ["header"], resource_name: "Otterflo" }`. Any UUID answers the same document, so the route says nothing about which workspaces exist |
| `GET /.well-known/oauth-protected-resource/mcp` | None | The same, for `/mcp` |
| `GET /.well-known/oauth-authorization-server/api/auth` | None | Better Auth's authorization server metadata (RFC 8414, the issuer's path inserted after the well-known name, as MCP clients ask for it). The issuer is `<API_PUBLIC_URL>/api/auth`, Better Auth's base URL; the JWT plugin's issuer is the same string (a different one breaks some clients). It advertises `code_challenge_methods_supported: ["S256"]`, `authorization_response_iss_parameter_supported`, `client_id_metadata_document_supported`, the registration endpoint and `token_endpoint_auth_methods_supported` with `none` (spike 1) |

- **A request without a token** on `/mcp` or `/mcp/w/:id` answers `401` with `WWW-Authenticate: Bearer realm="otterflo", resource_metadata="<the matching well-known URL>", scope="workspace"` and the message "Sign in to Otterflo from your agent, or send a workspace API key: Authorization: Bearer ofk_…".
- **An expired, revoked or wrong-audience token** answers `401` with `error="invalid_token"`, so the client refreshes or signs in again.
- The well-known documents and the `401`'s headers are served with `Access-Control-Allow-Origin: *` and `Access-Control-Expose-Headers: WWW-Authenticate`, for browser-based clients (the MCP Inspector). Desktop agents don't need it. A security setting, decided 2026-11-28 ("Decided", 11c).
- Otterflo's own `GET /.well-known/jwks.json` stays the storage service's key set for access tokens (`contracts/access-token.md`, "Keys"). Better Auth's JWT plugin serves its own at `/api/auth/jwks`.

### Registering a client

In the spec's order of preference:

| How | Who | What the consent page knows |
|---|---|---|
| **Made by the Otterflo app** (pre-registered) | The desktop app, when the person turns an agent's Connect on ("Connect, per agent"): `POST /v1/workspaces/:id/agent-clients`. A public, native client (no secret), one per person, workspace, agent and device, named "Claude Code on Alex's Mac", with the agent's own redirect addresses. The API makes it with Better Auth's `adminCreateOAuthClient` and the person's own session, so the person owns it; its `metadata` holds the agent, the device and the workspace (spike 2). A pointer file several agents read gets one client for all of them ("Needs an OK", 1) | The agent and the device, for certain: "Set up by the Otterflo app on Alex's Mac". Only that person can authorize it |
| **Client ID Metadata Document** | The agent: its `client_id` is an `https` URL of a JSON document that names it (`@better-auth/cimd`) | The agent's own claim, and the document's host ("claude.ai"). One `client_id` is shared by every install of that agent |
| **Dynamic client registration** (deprecated by the spec, kept for agents that still use it: Cursor, Gemini CLI, Kiro and Grok Build without the app's client, older versions of others) | The agent, at `POST /api/auth/oauth2/register`, unauthenticated, as a public client (`token_endpoint_auth_method: "none"`) | The name it gave itself, marked as its own claim |

- **Redirect addresses.** Loopback only (`http://127.0.0.1:<port>/…`, `http://localhost:<port>/…`, `http://[::1]:<port>/…`), `https`, and the private-use schemes of agents the registry knows (`cursor://`, `vscode://`). For a native client Better Auth takes a registered loopback address on any port, with the same path (spike 1). A client made by the app registers its agent's exact ones ("The pointer files"): a port the app picks for Claude Code (`/callback`), Codex (`/callback/<id>`, where `<id>` is the base64url of the first 9 bytes of the SHA-256 of the server's address), Gemini CLI and Kiro (`/oauth/callback`) and OpenCode (`/mcp/oauth/callback`); Cursor's fixed `http://localhost:8787/callback`; VS Code's `http://127.0.0.1:33418/`, `https://vscode.dev/redirect` and `https://insiders.vscode.dev/redirect`; Antigravity's fixed `https://antigravity.google/oauth-callback`.
- **Fetching a metadata document** uses the CIMD plugin's own transport, `fetchClientMetadataResource` from `@better-auth/cimd/node` (spike 1): it resolves the host once, refuses any address that isn't public, pins the connection to the address it checked and never follows a redirect, which a guard around `fetch` can't do. `metadataProfile: "mcp-2026-07-28"`, cached for an hour (`metadataRevalidationInterval`). A document whose `client_id` isn't its own URL, or whose redirect addresses break the rule above, is refused.
- **Dynamic registration** (`allowDynamicClientRegistration` and `allowUnauthenticatedClientRegistration`; registered clients get `clientRegistrationDefaultScopes: ["workspace", "offline_access"]`) takes 10 registrations an hour from one client address (Better Auth's `rateLimit.register`, `{ window: 3600, max: 10 }`; its default is 5 a minute; `429`; Better Auth's limiter runs in production only, and counts per API instance). An agent that leaves out `application_type` registers as a native app when its callback is loopback or a custom scheme (`clientRegistrationDefaultApplicationType: "infer"`: Cursor, older Claude Code). A client an agent registered, or found from its metadata document, with no connection for 30 days is deleted ("The daily cleanup").
- **Agents.** The connection's agent is the registry's (`packages/agent-registry`): the app's client names it; otherwise the client's name and `software_id`, then the first `clientInfo` the client sends, are matched as `mcpClientNames` are today. A client the registry doesn't know keeps its own name, as now.

### Authorizing

1. The agent finds the issuer from the resource's metadata and opens `<issuer>/oauth2/authorize?response_type=code&client_id=…&redirect_uri=…&code_challenge=…&code_challenge_method=S256&state=…&scope=workspace offline_access&resource=<the server's address>` in the person's browser.
2. Better Auth sends the browser to the web app's consent page, `<WEB_URL>/authorize` ("The consent page"), signing the person in first when they aren't. The page is Better Auth's **post-login page** (`postLogin`: `page`, `shouldRedirect`, `consentReferenceId`) and its **consent page** at once.
3. **Allow** makes or reuses the connection (one per person, client and workspace), then calls `POST /api/auth/oauth2/continue` `{ postLogin: true, oauth_query }`, whose `consentReferenceId` answers the connection's id, then `POST /api/auth/oauth2/consent` `{ accept: true, oauth_query }`: one click, two calls. Better Auth stores the consent and the grant's tokens under that reference, and redirects to the client with `code`, `state` and `iss`. **Cancel** redirects with `error=access_denied` (spike 2).
4. The client trades the code at `<issuer>/oauth2/token` with its verifier and the same `resource`, and gets an access token, a refresh token and `expires_in`.

- `resource` must be `/mcp` or `/mcp/w/<id>` of this server (`400` `invalid_target` otherwise), and for `/mcp/w/<id>`, a workspace the person is a member of (the consent page says so: "You're not in this workspace.").
- **Scopes.** One scope, `workspace`: "act as you in one workspace, as your agent rules allow". The rules decide tool by tool, so finer scopes would add nothing a person could follow. `offline_access` gives the refresh token, and Better Auth gives one only with it; the spec tells clients not to ask for it from hints, and they don't (Claude Code asks for the hint's `workspace`). So a `before` hook on `/oauth2/authorize` adds `offline_access` to a request that asks for `workspace` without it, and a request with no scope gets the client's registered ones, which include it (spike 3).

### Tokens

| Token | Lifetime | Notes |
|---|---|---|
| Access token | 10 minutes | A JWT signed by Better Auth's JWT plugin: `iss`, `sub` (the person), `aud` (the resource), `azp` (the client), `scope`, `exp`, and Otterflo's `ofc` (the connection's id) and `ws` (the workspace's id) |
| Refresh token | 30 days after its last use | Rotated on every use, keeping the reference (`ofc`) and the resource. `refreshTokenReuseInterval: 30`: the same token used again within 30 seconds (a client's retry) gets the same answer; later, it is a replay, which ends **every** grant of that client for that person (spike 3) |
| The connection | Until revoked, or 90 days without use | Ends with the person's membership in the workspace |

Better Auth builds the access token with `customAccessTokenClaims({ referenceId, resources, metadata })`: `ofc` is the reference, `ws` the workspace id read from the resource, `agent` the app-made client's. JWT access tokens aren't stored and can't be revoked (`/oauth2/revoke` answers `unsupported_token_type`); refresh tokens can (RFC 7009), and revoking a connection deletes its `oauth_refresh_tokens` rows by `reference_id` (spike 3).

**Every MCP request** with an OAuth token checks, in order: the signature, `exp`, that `aud` is the address the request came to, then the connection (cached 5 seconds: live, not revoked, the same person and workspace), then the person's membership, as for API keys. So **revoking works at once**, though a JWT can't be recalled: the connection check refuses it on its next request. Requests count against the connection's own budget, 600 a minute (`429` `rate_limited`), as a key's.

### The consent page

`<WEB_URL>/authorize` (a global page, `contracts/web-addresses.md`), built in code in the family of desktop sign-in's page (D10c): one centered card.

| Part | Shows |
|---|---|
| Who asks | The agent's logo (the registry's, else a generic one) and "Claude Code wants to work in Otterflo as you" |
| Where it comes from | A client made by the app: "Set up by the Otterflo app on Alex's Mac", with a check. Otherwise: "It calls itself Claude Code · from claude.ai" (a metadata document's host) or "· signing in on this computer (localhost:52914)" (a loopback redirect), and "Only continue if you just started this." The redirect's host is always shown, as the spec asks for loopback ones |
| Workspace | Fixed when the resource names one ("Acme"); a picker of the person's workspaces for `/mcp`, the last active first |
| Device | A client made by the app: fixed. Otherwise "Which computer is this?", a field (1 to 64 characters, the device-name rules of `contracts/desktop.md`, "Signing in"), suggesting the person's devices that signed in to the Otterflo app, and remembered for the connection |
| What it can do | Three plain lines: "Read and change what you can open in Acme, as your agent rules allow", "Use your plugins, asking you first where your rules say", "Ask you in your agent or your Inbox before anything your rules say to ask" |
| Buttons | Cancel (Esc), Allow (⌘↵) |

- **States:** signed out (the sign-in page first, then back here); "You're not in this workspace."; a client the server can't read or refused ("This sign-in link isn't valid. Start again from your agent."); a client the app made for someone else ("This connection was set up for Alex Morgan."); expired ("This sign-in link expired. Start again from your agent.").
- **Safety:** the page can't be framed (`frame-ancestors 'none'`), its form posts with the session's CSRF check, and nothing redirects without the person's click. The consent is recorded per person, client and workspace, so an agent signing in again later asks again only when it asks for more.
- Better Auth calls it with its signed query (`oauth_query`); the page reads the client's public details (`/oauth2/public-client`) and answers with `/oauth2/continue` and `/oauth2/consent` ("Authorizing"). Consent is stored per connection (the reference), so an agent that signs in again for a live connection isn't asked again unless it asks for more.

### Connected agents

Settings › Access › "API keys and agents" gains a **Connected agents** section above Keys, built in code like the keys' table: each row the agent's logo, "Claude Code on Alex's Mac", how it was set up ("By the Otterflo app" or "Signed in from claude.ai"), its mode ("Asks before changes"), when it was connected and last used, and **Revoke** (an inline confirm: "Claude Code on Alex's Mac stops working in Acme until it signs in again."). Owners and admins switch to "Everyone's", as for keys, and can revoke any.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/agent-connections?scope=mine\|all` | Members (`all`: owners and admins; members `403`) | | `200` AgentConnection[], newest use first |
| `PATCH /v1/workspaces/:id/agent-connections/:connectionId` | Its person | `{ device?, mode? }` | `200` AgentConnection. `mode` above the workspace's `maxRunMode` answers `403`, as for runs |
| `DELETE /v1/workspaces/:id/agent-connections/:connectionId` | Its person; owners and admins | | `204`. Deletes the connection; its consent and its refresh and access tokens go with it (their `reference_id` cascades), and its held calls end ("The run ended" wording becomes "The connection was revoked, so <tool> did not run.") |
| `GET /v1/agent-connections/consent?oauthQuery=` | A signed-in person (not an API key) | | `200` ConsentInfo, for the consent page: `{ client: { id, name, agent, kind, host, redirectHost, madeByAppOn }, workspace, workspaces, device, deviceSuggestions }`. `workspace` is the one the address names, or null for `/mcp`, with `workspaces` to pick from. Nothing is written. `400` "This sign-in link isn't valid. Start again from your agent."; `403` "You're not in this workspace." or "This connection was set up for Alex Morgan." |
| `POST /v1/agent-connections/consent` | The same | `{ oauthQuery, workspaceId?, device? }` | `200` `{ connectionId }`: the connection for this person, client and workspace, made or reused, marked for this browser session's consent for 10 minutes (a newer one replaces it). `device` is needed for a client the app didn't make, the first time; `workspaceId` for `/mcp`. Then the page calls `/oauth2/continue` and `/oauth2/consent` ("Authorizing") |

AgentConnection: `{ id, agent: { id, name, logo }, device, client: { id, kind: "app" | "metadata" | "registered", host }, mode, createdAt, lastUsedAt, person: { userId, name } }`. Only connections someone allowed are listed (they have a consent).

- A connection ends when its person leaves or is removed from the workspace, with their keys: `agent_connections` and `agent_clients` hang on the membership (`(workspace_id, user_id)` → `workspace_members`, cascading). Signing out the other devices (`POST /api/auth/revoke-other-sessions`) and changing the password end every connection of the person's too, in every workspace (Better Auth keeps refresh tokens through both, so Otterflo ends them itself).
- Owners and admins see that a connection exists and when it was used, never what it did, as with someone else's chat runs (`contentHidden`).

### API keys

API keys keep working for scripts, CI and agents that can't sign in, on `/mcp` and on `/mcp/w/<their workspace>`. **A key's calls follow the same rules as a local session** ("A local session is the person's"), so there is one door, not an ungated one beside a gated one (decided 2026-11-28, "Decided", 2). The desktop app stops making keys: Connect signs the agent in instead, and an existing "Claude Code on <device>" key is replaced the next time the app starts ("Upgrading a folder").

### Better Auth: what fits

**Fits: Better Auth's OAuth provider**, with Client ID Metadata Documents and the JWT plugin, **all at 1.7.27** (published 2026-11-20, 8 days before this contract; 1.7.28 and 1.7.29 are newer than 7 days):

| Package | Version | Why |
|---|---|---|
| `better-auth` | 1.7.27 (from 1.7.26) | The plugins need the same version; 1.7.27 also fixes a signed OAuth query broken by a proxy that decodes it, and refresh-token fixes. Read its "Action required" notes (`originBoundFields`, the JWKS algorithm) when bumping |
| `@better-auth/api-key` | 1.7.27 (from 1.7.26) | Moves with `better-auth` |
| `@better-auth/oauth-provider` | 1.7.27 (new) | The authorization server: authorization code with PKCE (S256 only; `plain` and none refused), rotating refresh tokens, dynamic registration (off unless turned on), RFC 8707 resources as `oauthResource` rows, RFC 8414 discovery, `iss` in the response, revocation, introspection, consent records per reference, a custom login, post-login and consent page |
| `@better-auth/cimd` | 1.7.27 (new) | Client ID Metadata Documents, with `@better-auth/cimd/node`'s pinned transport; 1.7.27 fixes a refused `client_uri` on another origin |
| `jwt` (in `better-auth/plugins`) | with `better-auth` | Access tokens as JWTs when a `resource` is sent. Set `disableSettingJwtHeader: true` and disable its `/token` path, so no response hands a token to page scripts (`contracts/desktop.md`, "Bearer tokens") |

- **Not `@better-auth/mcp`.** It is the OAuth provider preconfigured for **one** MCP resource (its `resource` option), serving that one resource's metadata and checking its tokens (`requireMcpAuth`). Otterflo has a resource per workspace, its own protected resource metadata and its own token check, so it configures `oauthProvider()` itself (spike 1). Its OIDC provider plugin was removed in 1.7.
- **The settings (spikes 1 to 3):** `scopes: ["workspace", "offline_access"]`; no `resources` (the rows are Otterflo's: `/mcp`'s and one per workspace, "A resource per workspace"); `enforcePerClientResources: false` (any client may ask for a workspace's resource; the consent page checks membership); `accessTokenExpiresIn: 600`; `refreshTokenReuseInterval: 30`; `postLogin` and `customAccessTokenClaims` ("Authorizing", "Tokens"); `loginPage` and `consentPage` both the web app's `<WEB_URL>/authorize` (the consent page signs a signed-out person in itself, then carries on with the same query); the dynamic registration settings above; `jwt({ disableSettingJwtHeader: true, jwt: { issuer: <the issuer> } })` and `disabledPaths: ["/token"]`; the `before` hook that adds `offline_access`.
- **A resource per workspace.** An `oauth_resources` row with the workspace's address, inserted right after Better Auth makes the workspace (its `afterCreateOrganization`; `createOrganization` is no single transaction, so the row can't share one), and, at every start, for `/mcp` and any workspace without one (`OAuthResourcesService`: workspaces made before, or a changed `API_PUBLIC_URL`). Better Auth's own `adminCreateOAuthResource` works too but needs a signed-in session, so the API inserts the row itself. A resource Better Auth doesn't have answers `invalid_target`, and so does the same address with a trailing slash: matching is exact (spike 1).
- **Gaps to cover in Otterflo's code:**
  - deleting a consent in 1.7.x leaves its tokens working (fixed only in 1.8): revoking a connection deletes its refresh token rows itself, by `reference_id` (JWT access tokens die with the connection check);
  - a refresh replay revokes every grant of that client for the person, other connections included (seen in spike 3): with app-made clients that is one device's; for a shared metadata-document client it signs out the person's other installs of that agent, said on the Connected agents row. The 30-second reuse window keeps a client's retry from counting as one;
  - expired tokens are never deleted: a daily cleanup of its own deletes them ("The daily cleanup");
  - refresh tokens survive "sign out the others" and a password change: ended by Otterflo ("Connected agents").
- **Its tables** (`oauthClient`, `oauthResource`, `oauthClientResource`, `oauthRefreshToken`, `oauthAccessToken`, `oauthConsent`, `oauthClientAssertion`, and the JWT plugin's `jwks`) get snake_case names through the plugins' `schema` option, as `AUTH_TABLES` does today, in a new migration. Otterflo's own `agent_connections` and `agent_clients` sit beside them.
- **Routes.** Its endpoints are under `/api/auth/oauth2/*`. The guardrails' browser routes (`BROWSER_ROUTES` in `src/auth/lib/auth.options.ts`) gain `/oauth2/authorize`, `/oauth2/continue`, `/oauth2/consent`, `/oauth2/public-client`, `/oauth2/token`, `/oauth2/register` and `/oauth2/revoke`; `/oauth2/get-consents` and `/oauth2/delete-consent` stay closed (Connected agents goes through the product API). Nest routes the root `/.well-known/oauth-authorization-server/…` to Better Auth's handler. A security guard change, decided 2026-11-28 ("Decided", 11a).

### Protocol versions

The MCP server answers 2026-07-28 clients (no `initialize`, `server/discover`, `_meta` on each request, the `Mcp-Method` and `Mcp-Name` headers) and 2025-11-25 ones (`initialize`), on the same addresses. `@modelcontextprotocol/sdk` 1.32.2, today's, knows protocols up to 2025-11-25 only, so the server moves to **`@modelcontextprotocol/server` 2.4.0** with `@modelcontextprotocol/node` 2.1.2 (both published 2026-10-23), as decided after spike 4:

- **One handler for both eras:** `createMcpHandler(factory, { legacy: "stateless", responseMode: "auto" })`, called as `handler.fetch(toWebRequest(req), { authInfo })` with the caller Otterflo's own check found (the connection, the key or the run). The factory gets `{ era, authInfo }` and builds the person's tools, as `createMcpServer` does today. (`toNodeHandler`'s third argument is a parsed body, not options: the spike's first try passed `authInfo` there.)
- **2026-07-28:** `server/discover` answers `supportedVersions: ["2026-07-28"]`; `tools/list` and `tools/call` need no session; the client's name, version and capabilities come with every request (`_meta`: `io.modelcontextprotocol/clientInfo`, `…/clientCapabilities`). Claude Code 2.1.332 already speaks it: its first request is `server/discover`, as `claude-code`, declaring `elicitation: { form, url }` (spike 5).
- **2025-11-25:** served statelessly, one fresh server per request. It keeps no session: the SDK issues no `Mcp-Session-Id`, and it doesn't remember what the client declared at `initialize`. Otterflo keeps its own small session for these clients, as today (the `initialize`'s `clientInfo` for a key's agent label), and the 50-session cap stays theirs only. OpenCode 1.18.9 is one (spike 5).
- **Progress** goes out on the call's own stream in both eras: a call that sends a notification before its result turns into Server-Sent Events by itself (`auto`), and SSE keep-alives are sent every 15 seconds.
- For an OAuth connection the agent comes from the connection, not from `clientInfo`, so it is the same agent whatever the protocol.

### Built (stream 1)

**Built 2026-11-28.** `apps/api/src/agent-connections` (the module, its entities, services and controllers), `lib/oauth-options.ts` and `lib/oauth-hooks.ts` (the Better Auth plugins `auth.options.ts` lists), and migration `1795913602561-AgentConnections`:

| Table | What |
|---|---|
| `jwks`, `oauth_clients`, `oauth_resources`, `oauth_client_resources`, `oauth_refresh_tokens`, `oauth_access_tokens`, `oauth_consents`, `oauth_client_assertions` | Better Auth's, under snake_case names, with the column types its own generator gives Postgres (`jsonb` for lists). The tokens' and consents' `reference_id` is a `uuid` that references `agent_connections`, cascading |
| `agent_clients` | `{ workspace_id, user_id, client_id, agent, device }`, one per person, workspace, agent and device; it goes with its membership and with its OAuth client |
| `agent_connections` | `{ workspace_id, user_id, client_id, agent, agent_name, device, client_kind, client_host, mode, pending_session_id, pending_until, created_at, last_used_at }`, one per person, workspace and client; it goes with its membership and with its client |

- **The consent's connection.** `POST /v1/agent-connections/consent` sets `pending_session_id` (the browser's Better Auth session) and `pending_until`; `postLogin.shouldRedirect` sends the browser to the consent page until it is set, and `consentReferenceId` answers that connection's id. A `before` hook on `/oauth2/continue` and `/oauth2/consent` refuses a signed query for another client than the session's newest prepared one (`400`, "Another sign-in started in this browser since. Start again from your agent."). **Cancel goes through for any sign-in** (decided 2026-11-28): `/oauth2/consent` with `accept: false` skips the check (`isDenial`), since a denial grants nothing, so the agent hears `access_denied` even when the browser allowed another agent in the last 10 minutes. It ends only its own `oauth_query`: the other sign-in's pending mark and connection stay as they were, and Allow for the denied client still needs its own prepared sign-in.
- **The login page is the consent page.** `loginPage` is `<WEB_URL>/authorize` too: a signed-out person signs in on the consent page itself (email codes, or email and password; Google comes back there), which then carries on with the same signed query.
- **Migrations first.** Better Auth 1.7 checks its whole schema on every request and refuses every auth call while any of its plugins' tables is missing, so migration `1795913602561` must run before an API with this stream starts, in development and in hosting, and an API started before it needs a restart (it remembers a failed check). Better Auth seeds no resources at start (no `resources` option): `/mcp`'s row is the start-up sync's too, so a missing table only logs a warning there.
- **A new workspace's resource row** never fails the workspace: the insert in `afterCreateOrganization` logs a failure, and the start-up sync adds the row.
- **The token's claims** (`customAccessTokenClaims`): `ofc`, `ws` and `agent`, read from the connection.
- **Ending connections:** deleting a connection's row; an `after` hook on `/revoke-other-sessions` and `/change-password`, and `emailAndPassword.onPasswordReset`, delete every connection of the person.
- **Discovery** is `OAuthMetadataController`; its CORS is `lib/public-cors.ts`, ahead of the app's own CORS in `app.setup.ts`.
- **The daily cleanup** (`OAuthCleanupService`, its own Redis lock `otterflo:oauth-cleanup:daily`, in batches like the retention sweep): tokens a day past their expiry or revocation, expired client assertions, connections nobody allowed after a day, connections unused for 90 days, clients an agent registered (or found from a metadata document) with no connection for 30 days, and app-made clients whose `agent_clients` row went (their person left).
- **Left for stream 2** (built: "Built (stream 2)"): the `401` on `/mcp` and `/mcp/w/:id` with its `WWW-Authenticate` and that response's CORS, checking a token on each MCP request (signature, audience, the connection, the membership), and `last_used_at`.
- **Tests:** unit tests beside each `lib/` file; `apps/api/test/agent-connections.e2e-spec.ts` (16): discovery and its CORS, a workspace's resource, dynamic registration, the code flow through the consent page's calls with `iss`, a signed-out person signing in on the consent page and carrying on, Cancel's `access_denied`, the token's audience and claims, refresh with rotation and the reuse window, Connected agents (list, label, mode and its cap, revoke), an unknown resource and a trailing slash, a person outside the workspace, `/mcp` with a picked workspace, the app's clients (once per agent and device, desktop sessions only, each agent's callback addresses, someone else refused), Connect off, signing out the other devices, leaving, the newest sign-in winning, Cancel for another sign-in going through while the allowed one is untouched, and the routes that stay closed.

### Built (stream 6, first part)

**Built 2026-11-28**, in code from the existing components (no Paper): the consent page and Connected agents, `apps/web/src/features/agent-connections`, with one route line in `router.tsx` and one section in `features/settings/api-keys-page.tsx`.

- **The consent page** (`consent-page.tsx`, `consent-frame.tsx`), D10c's family: the app icon over one card. It reads the signed query once from the address bar, as it is, and refuses one in a frame. The agent's logo (the registry's, else the wand tile), a dashed arrow, the workspace's square (the otter for `/mcp` until one is picked); "Claude Code wants to work in Otterflo as you"; the source line ("Set up by the Otterflo app on Alex's Mac" with a check, and "Returns to localhost:47312"; otherwise the client's claim and "Only continue if you just started this."); the person ("Not you? Use another account"), the workspace (fixed, or a picker for `/mcp`), the device (fixed for the app's client or one named before; otherwise "Which computer is this?", with the person's Otterflo app devices as suggestions); the three lines; Cancel (Esc) and Allow (⌘↵). The note under the card: "Disconnect it any time in Settings › API keys and agents."
- **Allow** is `POST /v1/agent-connections/consent`, then `/oauth2/continue` and, when it answers this page again, `/oauth2/consent` with the same `oauth_query`; then "Cursor is connected to Acme. You can go back to Cursor." while the browser goes to the agent's callback. A live connection signing in again isn't shown the page: Better Auth answers the agent at once.
- **States:** signed out (the sign-in card with "An agent is signing in"); not a member and someone else's client (the API's sentence, "You're signed in as …", **Use another account**, and **Cancel the sign-in**, which sends `access_denied`); invalid ("This sign-in link isn't valid."); expired (`exp` past at load, Better Auth's `invalid_signature`, or "This sign-in expired."); done; canceled. If a Cancel can't reach Better Auth, the page says to stop the sign-in in the agent.
- **Connected agents** (`connected-agents-section.tsx`) sits between "Connect an agent" and Keys, in the keys' table pattern: the agent's logo, "Claude Code on Alex's Mac" over "By the Otterflo app · Connected today" ("Signed in from claude.ai" for a metadata document, "Signed in by the agent itself" for a loopback or registered one); Person for owners and admins, who see everyone's (`scope=all`); Mode, a picker on one's own rows with the modes above the workspace's `maxRunMode` shown off ("Off in Acme"), text on others'; Last used; the row menu: **Rename computer** (one's own: a dialog, the device rules) and **Revoke** (an alert dialog, as for keys: "It's Sam Taylor's agent. Cursor on Sam's ThinkPad stops working in Acme until it signs in again."). Empty: "No agents signed in yet. Connect one above, and it shows here." Mode names are Agent rules' ("Ask before changes").
- **Tests:** `__tests__/consent-link.test.ts` (the signed query, its expiry, Better Auth's answers, why Allow failed) and `__tests__/labels.test.ts` (the source line, the device rules, Settings' words, the cap).
- **Not yet** (stream 6's other parts): the approval page, Settings › Agents beyond Connected agents, the Inbox rows, team instructions.

### Built (stream 2)

**Built 2026-11-28.** `apps/api/src/mcp` on `@modelcontextprotocol/server` 2.4.0 (the 1.x SDK stays for the e2e tests' clients only, with `@modelcontextprotocol/client` 2.4.0 beside it), and migration `1795918102471-McpLocalSessions`.

- **Two eras, one server.** A 2026-07-28 request goes to `createMcpHandler` (`legacy: "reject"`, `responseMode: "auto"`): no session, the client's `_meta` on each request. A 2025-11-25 request (`isLegacyRequest`) is served beside it on a fresh stateless server, as JSON, or as Server-Sent Events for a `tools/call` that sent a `progressToken`, so a held call's progress reaches it; Otterflo's own session (`Mcp-Session-Id`, Redis) stays for those clients' `clientInfo`. Each request's server is built from the request (`authInfo.extra`), with the same tool sets in the same order, the Off-tool answer before the SDK, the cloud machine's token refusal, the instruction tools and every run-token path as they were.
- **Addresses.** `/mcp`, `/mcp/w/:workspaceId` (a UUID, else `404`; any other suffix `404`), `/internal/mcp` and `/v1/runner/mcp`. A key on another workspace's address: `403`. Run tokens on the public addresses: `403`, as before.
- **The `401`.** No credential, or one that doesn't work, on a public address: `WWW-Authenticate: Bearer realm="otterflo", resource_metadata="<API_PUBLIC_URL>/.well-known/oauth-protected-resource/mcp[/w/<id>]", scope="workspace"`, with `error="invalid_token"` for a token that doesn't work, `Access-Control-Allow-Origin: *` (unless the app's CORS set one) and `Access-Control-Expose-Headers` with `WWW-Authenticate`.
- **Tokens** (`McpConnectionsService`, `lib/jwt.ts`): the signature against Better Auth's `jwks` rows (read every minute, or at once for a key id not seen yet; Node's crypto, the key's own algorithm), `iss`, `aud` equal to the address the request came to, `exp`; then the connection (`ofc`, read every 5 seconds: the token's person and workspace), then the membership. Any failure is `401` `invalid_token`. 600 requests a minute per connection (`429`). `last_used_at` at most once a minute; the first use publishes `agent-connections`, as revoking does.
- **The caller.** A connection acts as its person, with `Actor.connection` `{ id, agent, device, mode }` and `apiKey` set to the connection's workspace (so whatever refuses keys refuses it too). Storage tokens carry the connection's agent and device (`act`, `dev`): "Cursor on Alex's Mac".
- **Rules.** A connection's or a key's calls follow the person's rules as a chat run of theirs would (`RunsService.rulesFor` with the connection's mode; a key's: Ask before changes), kept 5 seconds like a run's. `LocalToolGate`: Off is refused, Allowed runs, Ask makes a card (`approvals.connection_id` or `api_key_id`, `run_id` null, exactly one of the three, with `agent` for the Inbox), published as `approval` on `GET /v1/me/events`.
- **Asking.** A 2026-07-28 client that declared form elicitation gets `input_required` with the decision form and a signed `requestState` (`createRequestStateCodec`, key derived from `BETTER_AUTH_SECRET`, bound to the method and the session, valid for the card's 10 minutes; the card and a hash of the call); its retry answers the card as the person and runs that exact call once (another call's arguments: refused; a changed state: `-32602`). One that declared only URL elicitation gets the card's page, `<WEB_URL>/w/<slug>/approvals/<id>`, then waits on the card. Every other call waits on the card.
- **Waiting.** Held for the shorter of `MCP_APPROVAL_TIMEOUT_SECONDS` and the client's tool timeout less 10 seconds (`AGENT_TOOL_TIMEOUT_SECONDS`: 600 for Claude Code, Codex, Gemini CLI, OpenCode and Antigravity; 50 seconds for a key or another client), with progress every 15 seconds; then `{ status: "waiting", approvalId, message }`. `check_approval { approvalId }` (read only; local sessions only) holds again, then runs the card's call once when allowed, or answers the refusal, `waiting`, or that it expired. A card expires after 10 minutes (each instance ends such cards every 30 seconds); two of a session's in a row make its asks answer at once for 15 minutes.
- **Approvals API.** `GET …/approvals` lists local cards too (`run: null`, `agent`); `GET /v1/approvals/:id` reads one for its own page (its person only); `POST /v1/approvals/:id` answers them, signed in only.
- **Writes to app accounts** (built 2026-11-28, after stream 2): a connection's or a key's `run_plugin_api` under Ask gets a write card as a run's does (`approvals.plugin`, 24 hours, `agent` naming who asks, `run_id` null), held for as long as the client waits; allowed meanwhile it goes out at once, else it answers `waiting` and stays a waiting action, which the API sends when the person allows it (the decision path runs it as the card's person, from `approvals.requested_for`). `check_approval` on such a card waits, then answers the call's outcome from the account's actions: `{ status: "done" | "failed" | …, approvalId, summary, requestIds }`. At most 20 of a session's writes wait at once.
- **Not yet:** the card's own page (stream 6); a key's call held by Antigravity's ACP limit is a run's matter (`macHoldSeconds`, unchanged).
- **Tests:** unit tests for the token check, the local session's words, the gate, and `__tests__/mcp.spec.ts` on the 2.x client; `apps/api/test/mcp-local-sessions.e2e-spec.ts` (6): the `401` and its CORS, the addresses, an OAuth token at its own address only and after a revoke, a form answered in the terminal (once, that call only, a changed state refused), a 2025-11-25 call held then run through `check_approval`, and nobody answering.

## A local session is the person's

### Rules

A call made with an OAuth token (and with an API key: "Decided", 2) follows **the person's rules as a chat run they started would**: the same rule keys (`contracts/agent-runs.md`, "Rule keys"), a person's own rule over the workspace's, the workspace's Off always holding, with the connection's **mode** applied (`ask_before_changes` by default; `accept_edits` or `full_access`, set on the Connected agents row, never above the workspace's `maxRunMode`, and lowered with it). The MCP server applies them as it does for a run token (`contracts/agent-runs.md`, "Rules on the MCP server"): an Off tool isn't listed and is refused; an Allowed one runs; an Ask one asks ("Asking").

| | A local session |
|---|---|
| What it reaches | What its person can open, as a chat run does: files, tasks, data sources as their audience, routines, designs, the map |
| Plugins | Each account's abilities and the `run_plugin_api` rule, as for runs (`contracts/plugins.md`, "Rules"). Its person's own accounts and the workspace accounts a whole-team entry gives them. A write that asks gets a card, as a run's does (built 2026-11-28: "Built (stream 2)") |
| `query_source` | Asks by default, as for runs: its rows go to the agent's model |
| Budgets | A tool that spends money charges the person's budgets (`contracts/spend.md`). None does today (plugin calls through Otterflo Cloud count no money; a local agent's model is its own); a warehouse query will, and asks first |
| `git_push` | Not Otterflo's: the person's own git pushes from their machine. Only `open_pull_request` and the other GitHub tools go through Otterflo ("GitHub tools") |
| Secrets | Never: secrets reach runs' sandboxes only, through the runner (`contracts/secrets.md`). "Your access" lists the names a run of theirs could use |
| `post_message` | Not offered: a local session has no chat |
| `create_routine` | As for a chat run: the routine acts for the person |

### Asking

An Ask makes an approval card for the person (`contracts/agent-runs.md`, "Approvals"), shown in their Inbox and pushed to the Otterflo app on their machines ("Keeping them current"). How the agent waits depends on what the client can do and what the card is about:

| The card | Answered in the terminal (form elicitation) | Answered on the card (URL elicitation, or the Inbox) |
|---|---|---|
| A tool rule the person could change themselves (writing a file, a task, restoring, a query, opening a pull request) | Yes, when a 2026-07-28 client declares form elicitation | Always possible |
| A write to an app account (send, post, refund…), money (`spend`, a warehouse query's cost), an account the person doesn't rule, a card whose input was cut (`inputTruncated`) | **No**: the client draws a form and answers it, and some answer by themselves (Copilot CLI's Autopilot; Codex's approval policy can), which would open what only the account's people may open | Yes: the card shows exactly what goes out (W125), and edits work there |

**With a 2026-07-28 client** (multi round-trip requests):

1. The `tools/call` answers at once with `resultType: "input_required"`, an `inputRequests` entry and a `requestState`.
   - **Form:** "Otterflo: Save /General/plan.md? (write_file)" with `requestedSchema` `{ decision: enum allow_once | always_allow | deny ("Allow once", "Always allow", "Deny"), note?: string }`.
   - **URL:** "Otterflo needs you to approve this on the card." and `url: <WEB_URL>/w/<slug>/approvals/<approvalId>` ("Screens"): a page that needs the person signed in as the card's person, with no token in the address.
2. The client calls again with `inputResponses`. A form's `accept` answers the card as the person (`allow_once`, `always_allow`, or `deny` with the note), recorded as "Answered in Claude Code on Alex's Mac"; `decline` and `cancel` deny. A URL's `accept` only says the page was opened: the call then waits for the card ("Waiting").
3. **`requestState`** is the SDK's `createRequestStateCodec` (HMAC-SHA256 under a key derived from `BETTER_AUTH_SECRET` with its own label; signed, not encrypted, so it carries no secret): the approval's id and a SHA-256 of the tool and its arguments, valid until the card's expiry (`ttlSeconds`), and bound (`bind`) to the method and the connection. The server checks it before the handler runs (`requestState.verify`): a changed one answers `-32602` "Invalid or expired requestState", and the handler refuses an answer for other arguments, so the answer lets exactly that call through, once (spike 4).
4. **Only to a client that declared it.** A form elicitation goes only to a request whose `clientCapabilities.elicitation` has `form`, a URL one only with `url`; the SDK answers `-32021` otherwise, so the server checks first and waits on the card instead.

**With a 2025-11-25 client** there is no elicitation: served statelessly, the server doesn't know what the client declared at `initialize` and has nowhere to receive its answer (the SDK refuses both its push-style `elicitInput` and `inputRequired` there: spike 4). The call waits on the card, as below. A sessionful bridge (keeping each session's capabilities and routing the client's answer over Redis) isn't built: Claude Code is on 2026-07-28 already.

**Without elicitation**, or for a card only the card can answer, the call waits for the card.

#### Waiting

- **How long a call is held:** the shorter of `MCP_APPROVAL_TIMEOUT_SECONDS` (300) and the client's tool timeout less 10 seconds. The registry gives each agent's timeout as Otterflo's pointer file sets it (600 seconds where the file can say: "The pointer files"); a key or an unknown client gets 50 seconds (Codex and Zed default to 60). While it holds, the call answers as a stream and sends a progress notification every 15 seconds when the client sent a `progressToken`, which keeps Claude Code's idle timeout from firing and lets Copilot CLI wait up to ten times its timeout.
- **When the hold ends unanswered,** the call answers (not as an error) `{ status: "waiting", approvalId, message }`: "Alex Morgan hasn't answered yet. The card waits in their Inbox for 10 minutes. Call check_approval with this approvalId to wait for the answer; don't call write_file again."
- **`check_approval { approvalId }`** (a new tool, read only, for connections and keys) holds again the same way, then answers: the original call's own result, when the card was allowed (the call runs then, exactly as it was asked, once); the refusal ("The person you work for said no to write_file: … Don't try it again; carry on without it."); or "Nobody answered … within 10 minutes, so it did not run." A card is answered once and its call runs once.
- **A local session's card waits 10 minutes**, then expires. A write to an app account keeps its 24 hours and runs when allowed, as today (`contracts/plugins.md`, "Waiting actions"); `check_approval` then answers its result from the account's actions.
- **Two cards of one connection expiring in a row** make its next asks, for 15 minutes, answer at once: "Nobody is answering approvals for Claude Code on Alex's Mac right now, so write_file did not run."

### Attribution

- **Files.** Storage tokens the MCP server mints for a connection carry `act` (the agent) and `dev` (the connection's device), so versions show "Claude Code on Alex's Mac" with Keep and Rewind (`contracts/desktop.md`, "Agent and device labels"). The server sets them from the connection, never from what the client says; a label still grants nothing. The agent's own file edits in a workspace folder (not through MCP) upload as today: labeled for Claude Code by its hook, as the person for other agents until their hooks are wired ("Later").
- **Everything else** an MCP call writes (tasks, comments, routines, designs, plugin actions, approvals) is recorded as "<agent> on <device> for <person>", shown "Claude Code on Alex's Mac".
- **Approvals** gain `connection: { id, agent, device }` beside `run`; exactly one of the two is set (`approvals.run_id` becomes nullable, with a check). The Inbox shows "Claude Code on Alex's Mac asks: Save plan.md?". The desktop app's notification answers with `POST /v1/approvals/:id` and the app's session.

### What others see

A local session has no chat and no readers, so nothing in it is hidden or shown to anyone else: its cards and answers are its person's alone, and owners and admins see only the connection's row. **What it writes where others read** (a file in a team folder, a task comment, a message an account sends) **is the person's own writing**, as if they had typed it, with the agent's label. Chat sharing's hidden parts (`contracts/chat-sharing.md`) apply to runs, unchanged.

### Mac runs on the same folder

A run on the person's Mac starts their own Claude Code in this same folder, where the root's `.mcp.json` names `otterflo` with OAuth. **The run's own server wins for that session:** the app passes `otterflo` with the run's token and lease (`contracts/desktop.md`, "A run on this Mac", step 3), and that session must not also load the folder's entry under the same name, so the run's rules and approvals apply, not the local session's. For stream MC to confirm: whether `claude-agent-acp`'s `session/new` servers replace a project server of the same name, or the app has to start the session without project servers.

## The generated files

### Otterflo owns the root's generated files

The root's generated files are **Otterflo's, read only on disk, and configured in Otterflo's UI**. This replaces `contracts/desktop.md`'s "The person's own files win" for the root ("Upgrading a folder"). A file is generated when the app's record says so: `<root>/.otterflo-sync/generated.json` (`{ version: 1, files: { <path>: { sha256, kind } } }`), in the engine's own folder, never synced. Markdown and TOML files also start with the marker line, for people: `<!-- Generated by Otterflo. Don't edit: change it in Otterflo (see the top of AGENTS.md). -->` (TOML: a `#` comment); `.mcp.json` carries it as a top-level `"$comment"`, which Claude Code accepts (spike 5); other JSON files carry none.

| File | What | How it changes |
|---|---|---|
| `AGENTS.md` | Compiled by the API for this person: the header, how the folder works, Your access, the instructions, the map ("AGENTS.md") | Through `update_instructions` or Settings › Agents; then the app rewrites it within seconds. Never directly, by the person or an agent |
| `CLAUDE.md` | `@AGENTS.md`, then Claude Code's own lines: Otterflo's tools are `mcp__otterflo__*`; never edit `CLAUDE.md` or `AGENTS.md`; save notes with `update_instructions` (`scope: "personal"`) | Never |
| `.otterflo/MAP.md` | The map, when `AGENTS.md` can't hold it inline | Computed |
| The MCP pointer files | One entry, `otterflo`, in each connected agent's own project format ("The pointer files") | Only by the app's Connect switches |

- **Never synced.** Every one is at the root, where nothing syncs, so a local change never reaches teammates, the cloud or storage. Each person's files are their own: nobody sees another's access list or personal instructions.
- **Never inside a repo folder.** The root is never inside a git checkout (`folder_in_repo`, `contracts/desktop.md`, "Choosing the folder"), and nothing is written below it.
- **The agents' own user-level files stay the person's** (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, their user-level MCP servers and settings): Otterflo never reads or changes them, except its own entries the person said yes to: the edit-labeling hook (`contracts/desktop.md`, "Labeling Claude Code's edits") and the URL-only entry of "Also when started in a subfolder".
- **One MCP server.** Every pointer file holds a single entry, Otterflo's server; files, search, tasks, databases, plugins (`find_plugin_apis` → `run_plugin_api`), GitHub, routines and designs are all reached through it. A person's other MCP servers belong in their agent's user-level settings, which agents merge with the project file (Claude Code's user and local scopes, Codex's `~/.codex/config.toml`, Cursor's `~/.cursor/mcp.json`, …).

### `AGENTS.md`

Built by `GET /v1/workspaces/:id/agent-files` ("REST") with the person's session, so it is exactly what they can open, and by the same code for a run's context ("In a run"). Sections, in order, each with a budget; the whole file stays under 32,000 characters:

| Section | Budget | What |
|---|---|---|
| Header | — | "Generated by Otterflo for Alex Morgan on Alex's Mac. Don't edit this file or CLAUDE.md: they are read only, and Otterflo rewrites them. To change what agents are told, use the MCP tool update_instructions (personal notes: scope personal, applied at once; the team's or the workspace's: they ask first), or Settings › Agents. Otterflo's tools are on the MCP server otterflo; they hold the live answer: access can change while you work." |
| How this folder works | 1,200 characters | Today's note (`folders/map_files.rs`, `note`): documents sync both ways with history, repo folders are git clones, what never syncs, read-only folders |
| Your access | 3,000 characters | "Your access" |
| Instructions for every agent | 8,000 characters (the layer's own limit) | The workspace layer ("Instructions") |
| Your teams' instructions | 4,000 characters each, 12,000 in all | Each of the person's teams' `AGENTS.md` (General's first), in full while it fits, else its first lines and "the rest is in /Marketing/AGENTS.md" |
| Your own instructions | 4,000 characters | The personal layer |
| The workspace map | 8,000 characters (the inline map's own cap) | `contracts/workspace-map.md`, "The inline map"; moved to `.otterflo/MAP.md`, with a line saying to read it, when the file would pass 32,000 characters |

#### Your access

Near the top, compact and plain, for this person (a run: for its reach, "In a run"):

```markdown
## Your access

Alex Morgan · member of Acme · teams Marketing, Development. Check live with workspace_map, describe_folder, list_sources and list_plugins.

- Folders: /General (can edit), /Marketing (can edit), /Development (can edit), /Finance (read only)
- Repos: /Development/web · acme/web (main), /Development/api · acme/api (main). Push with your own git; pull requests through open_pull_request (asks first)
- Databases: Orders in /General (postgres, as Everyone; some columns are masked)
- Plugins: hello@acme.example (Gmail, the workspace's): read Allowed, send Asks first, delete Off · alex@acme.example (Gmail, yours): read Allowed, send Asks first
- Secrets Otterflo runs may use: STRIPE_TEST_KEY, SENTRY_DSN (names only; never in this folder)
- Rules: writing files asks first, queries ask first, reading runs. Mode: Ask before changes
```

- **Who:** name, role, teams.
- **Folders** they can open, "can edit" or "read only" ("Read only on the computer"); past 12, the first 12 and "… and 8 more (workspace_map)".
- **Repos** and their mount paths, with the push rule: the person's own git locally; `git_push` asks in runs.
- **Databases** they can query, by name and folder, as their audience, "some columns are masked" when any are; past 10, a count.
- **Plugin accounts** they can use (their own and the workspace's), each ability's rule (Allowed, Asks first, Off); past 10, a count per provider.
- **Secret names** a run of theirs may use, only where the run would be allowed one (`contracts/secrets.md`); names only.
- **Rules:** one line from the person's rules and mode, by group ("writing files asks first").
- **Never in it:** column names, rows, account contents, folders they can't open, secrets' values.

#### Instructions

Three layers, plus the map, which is computed and not editable:

| Layer | Stored | Who changes it | Reaches |
|---|---|---|---|
| **Workspace:** "Instructions for every agent" | Otterflo (`agent_instructions`, versioned) | Owners and admins in Settings › Agents; anyone's agent through `update_instructions`, which asks them | Every member's files, and every run |
| **Team** | **The team folder's own synced `AGENTS.md`** (`/Marketing/AGENTS.md`), as today: the folder's note in the map (`contracts/workspace-map.md`, "Folder notes") | The team's people, in Files, as any document (versioned, restorable); agents only through `update_instructions` | The team's members' files, the team's task runs (the folder is in their sandbox), and agents working in that folder natively |
| **Personal** | Otterflo (`agent_instructions`, per person and workspace, versioned) | The person, in Settings › Agents; their agents through `update_instructions`, at once | Only that person's files on their own machines, and the runs that act for them |

- **Why the team layer is the folder's file** (recommended over a team layer in Otterflo): it exists today, is versioned and restorable, is already in the map and in the team's task runs' sandboxes, and agents read nested `AGENTS.md` files natively when they work in the folder; a second store would be two sources of truth for one team. Agents can't edit it around the approval: `write_file`, `convert_document` and `restore_version` refuse a team folder's top `AGENTS.md` for agents ("/Marketing/AGENTS.md is the Marketing team's instructions. Change it with update_instructions."), and a run's save-back skips it with that note. People keep editing it in Files.
- **Personal instructions in shared places.** They reach every run that acts for the person ("Decided", 9); the editor says "Your agents read these in your own runs too. What a run says in a shared chat or a team's task, others there can read."

**MCP tools, for every caller** (local sessions, keys, run tokens):

| Tool | Input | Result | Rule key, group, with no rule |
|---|---|---|---|
| `get_instructions` | `{ scope?: "personal" \| "team" \| "workspace", team? }` | `{ layers: [{ scope, team, content, version, updatedAt, updatedBy: { person, agent, device, runId }, change: "now" \| "asks" \| "off" }] }`: the layers the caller reaches (a task run: its team's and the workspace's; the personal layer is its person's). The map isn't a layer | `get_instructions`, `read`, Allowed |
| `update_instructions` | `{ scope, team?, content?, patch?: [{ find, replace }], baseVersion?, reason }`: `content` replaces the layer; `patch` replaces each `find` (which must match exactly once); not both. `reason` is one sentence the card and the version show | `{ status: "done", version }`, `{ status: "waiting", requestId, message }`, or a tool error (a stale `baseVersion`, a `find` that doesn't match once, over the layer's limit, a team the caller can't reach) | `update_instructions`, a new group `instructions` "Change agent instructions" (after `routines`), Ask |

- **Personal:** applied at once, whatever the rule (Off turns the tool off entirely).
- **Team and workspace:** the rule decides. Allowed: applied at once. Ask: an `instructions_request` for the approvers, **the workspace's owners and admins** (Otterflo has no team admins yet), the first answer counting. When the caller is one of them, it is their own card, answered as any card ("Asking"). When it is someone else's, the call doesn't hold: it answers `waiting` at once ("Dana Brooks or another admin approves changes to the workspace's instructions. It waits in their Inbox; carry on."), and the asker's Inbox gets the outcome. A request expires after 7 days. Off: refused.
- A run a routine started can't change team or workspace instructions (a tool error), as it can't make routines.
- **Versions.** Every change of a stored layer is a version: `{ version, content, reason, createdAt, createdBy: { userId, name, agent, device, runId, connectionId } }`, viewable and restorable (a restore is a new version). Workspace: Settings › Agents; personal: the person's own section there; team: the file's version history in Files, linked from the team's settings.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/instructions` | Members | | `{ workspace: Layer, personal: Layer }`. Layer: `{ content, version, updatedAt, updatedBy }` |
| `PUT /v1/workspaces/:id/instructions/workspace` | Owners, admins | `{ content, baseVersion? }` | `200` Layer. `409` for a stale `baseVersion`; `400` over 8,000 characters |
| `PUT /v1/workspaces/:id/instructions/personal` | Each person, their own | `{ content, baseVersion? }` | `200` Layer; `400` over 4,000 characters |
| `GET /v1/workspaces/:id/instructions/:scope/versions?limit=` | As for the layer | | `200` `[{ version, reason, createdAt, createdBy }]`, newest first |
| `POST /v1/workspaces/:id/instructions/:scope/restore` | As for `PUT` | `{ version }` | `200` Layer |
| `POST /v1/workspaces/:id/instructions/requests` | Signed in: members for `workspace`; anyone on the team for `team` | `{ scope: "workspace" \| "team", teamId?, content, baseVersion?, reason }` | `201` `{ requestId, message }`: a person's "Suggest a change" from Settings, waiting for the owners and admins as an agent's request does. `400` for an owner or admin suggesting to the workspace's (they change it themselves), no reason, nothing changed or over the limit; `404` for a team they aren't on; `409` for a stale `baseVersion` |
| `GET /v1/workspaces/:id/inbox/instructions?status=&since=&limit=` | Owners and admins see requests; everyone their own outcomes | | `200` InstructionsRequest[]: `{ id, kind: "instructions_request" \| "instructions_outcome", scope, team, diff, reason, asker: { person, agent, device }, status, decidedBy, createdAt, handledAt }` |
| `POST /v1/workspaces/:id/instructions/requests/:requestId/approve`, `…/deny` | Owners, admins | `{ message? }` | `200`. `409` once answered or expired; a request whose layer changed since applies against the new text, or answers `409` "The instructions changed since this was asked." when a `find` no longer matches |

Inbox kinds (`contracts/product-api.md`, "Inbox") gain `instructions_request` (owners and admins; until answered or expired) and `instructions_outcome` (the asker; until marked done).

#### Built (stream 4)

**Built 2026-11-28.** `apps/api/src/instructions`; tables `agent_instructions` (every version of the workspace's layer and each person's own, which goes with their membership) and `instruction_requests` (it hangs on the asker's membership too).

- **Shapes.** Layer: `{ scope, team, content, version, updatedAt, updatedBy }`, version 0 before the first. `updatedBy` and a version's `createdBy` are one shape, `{ userId, name, agent, device, runId, connectionId }`; a version also has `restoredFrom` and `approvedBy`. `…/versions` items carry `content`, so a version can be viewed. A team's version is its file's.
- **Routes beyond the table:** `GET …/instructions/requests/:requestId` (its owners and admins, and its asker) and `POST /v1/workspaces/:id/inbox/instructions/done` `{ requestIds? | all }` → `{ requestIds }`, the asker's answered or expired requests. The Inbox item also has `message`, `version` (what approving made), `expiresAt` and `doneAt`; `diff` is lines: `- ` removed, `+ ` added, two spaces kept, `…` for kept lines left out. Changing, restoring, approving and denying are for people signed in (API keys `403`).
- **Limits:** workspace 8,000, personal 4,000, a team's file 16,000 through `update_instructions` (people may write it longer in Files; AGENTS.md shows 4,000 of it).
- **Approving** applies the change to the layer as it is then, written as the asker with their agent's label (a team's file: "Claude Code for Sam Taylor"), `approvedBy` on a stored version. A patch that no longer matches is `409` and the request stays pending. An owner's or admin's own answer to their own request needs no "done".
- **Asking, by caller.** A member: a request, `waiting` at once. An owner or admin through a run token: the run's own card (`McpApprovalsService`), then applied. An owner or admin through an API key (not gated yet): a request in their own Inbox, which they may approve. A run kept to one folder (`writeScope`) can't change shared layers either.
- **The guard** is in `WorkspaceFiles.writeFile` and `restoreVersion` (`mcp/lib/workspace-files.ts`), so `convert_document` gets it too. Not yet: the runner's save-back skipping a team folder's `AGENTS.md`.
- **Wiring.** `createMcpServer` takes the instruction tools as its last argument; the MCP controller passes `() => this.instructionTools.for({ actor, agent, run, team, signal })`.
- **Tests:** unit tests beside each file; `apps/api/test/instructions.e2e-spec.ts` (12).

### The pointer files

Each agent's project file at the root, holding only Otterflo's entry with the workspace's address (`U` below: `<API_PUBLIC_URL>/mcp/w/<workspaceId>`), the app-made client (`C`) and its callback port (`P`) where the agent takes them, and the tool timeout raised to 600 seconds where the file can say, so approvals can wait. Checked against each agent's docs and, where it is open source, its code at its latest release, on 2026-11-28 (spike 5); "Run here" marks what the installed CLI showed in a scratch folder with its own empty settings, signed out and calling no model.

| Agent (registry id) | File at the root | The entry | Before first use | Protocol and elicitation | Tool timeout | Keeps its sign-in by |
|---|---|---|---|---|---|---|
| Claude Code (`claude-code`) | `.mcp.json` | `{"$comment":"Generated by Otterflo …","mcpServers":{"otterflo":{"type":"http","url":U,"oauth":{"clientId":C,"callbackPort":P},"timeout":600000}}}`. Run here (2.1.332): `claude mcp get` shows "OAuth: client_id configured, callback_port P" and "Timeout: 600000ms"; a top-level `$comment`, `oauthClientId`, `oauthPublicClient` and `auth` are accepted; **`tools: ["*"]` is refused** ("expected object"), which skips the whole entry | Claude Code asks once to use the folder's server ("Pending approval"), then the person signs in (`/mcp` or `claude mcp login otterflo`). `enabledMcpjsonServers: ["otterflo"]` in the root's `.claude/settings.local.json` approves it ahead, but only in a folder the person has trusted in Claude Code (run here) | 2026-07-28; form and URL (run here) | Its own `timeout`, a hard limit; 5 minutes idle, reset by progress | Not documented: a live check |
| VS Code with Copilot (`github-copilot`) | Reads the same root `.mcp.json` (its `oauth.clientId` wins over `oauthClientId`; it drops keys it doesn't know). No `.vscode/mcp.json`: VS Code would list a second `otterflo` ("Needs an OK", 1) | | Server trust | Form and URL | None of its own | The authorization server and the resource |
| Grok Build (`grok-build`) | Reads the same `.mcp.json`, after its own `.grok/config.toml` | | Not documented | Not documented | 6,000 seconds | Not documented |
| GitHub Copilot CLI (`github-copilot`) | Needs `"tools":["*"]` in its entry, which Claude Code refuses, and a root `.mcp.json` shadows its `.github/mcp.json`. Until a live check shows it takes the shared entry without `tools`, it gets the "copy the address" row | `{"type":"http","url":U,"tools":["*"],"timeout":600000,"oauthClientId":C,"oauthPublicClient":true}` | Folder trust | Form and URL (Autopilot answers them itself) | 30 to 180 seconds (its docs and changelog differ), up to 10 times with progress | The address and the client (inferred) |
| Codex (`codex`) | `.codex/config.toml` | `[mcp_servers.otterflo]` `url = U`, `tool_timeout_sec = 600`; `[mcp_servers.otterflo.oauth]` `client_id = C`, `callback_port = P` (`codex-rs/config/src/mcp_types.rs`). Never `oauth_resource`, which sends `resource` twice | Only in a project the person trusts in Codex | Form and URL | 300 seconds in its code (its docs say 60) | Name and address |
| Cursor (`cursor`) | `.cursor/mcp.json` | `{"mcpServers":{"otterflo":{"url":U,"auth":{"CLIENT_ID":C}}}}`; its callback is fixed at `http://localhost:8787/callback`. Run here, the installed `cursor-agent` (2025.09.12) listed no servers signed out: a live check | Not documented | Supported (modes not documented) | Not documented | Not documented |
| Gemini CLI (`gemini-cli`) | `.gemini/settings.json` | `{"mcpServers":{"otterflo-<slug>":{"type":"http","url":U,"oauth":{"clientId":C,"redirectUri":"http://localhost:P/oauth/callback"},"timeout":600000}},"context":{"fileName":["AGENTS.md"]}}` (`httpUrl` is deprecated). Named per workspace because it keeps sign-ins by server name alone ("Needs an OK", 2) | Folder trust, when the person turned it on | Dynamic registration only; no elicitation | 600 seconds | Name alone |
| OpenCode (`opencode`) | `opencode.json` | `{"$schema":"https://opencode.ai/config.json","mcp":{"otterflo":{"type":"remote","url":U,"oauth":{"clientId":C,"callbackPort":P},"timeout":600000}}}`. Run here (1.18.9): listed as "needs authentication"; the newer `mcp.servers` form is refused by 1.18.9 | Not documented | 2025-11-25 (run here); no elicitation | 12 hours | Name, checked against the address |
| Antigravity (`antigravity`) | `.agents/mcp_config.json` | `{"mcpServers":{"otterflo":{"serverUrl":U,"oauth":{"clientId":C},"timeoutSeconds":600}}}`; its callback is fixed at `https://antigravity.google/oauth-callback` | Not documented | Not documented | 180 seconds (3 minutes, fixed, for servers an ACP client sends) | Not documented |
| Kiro (`kiro`) | `.kiro/settings/mcp.json` | `{"mcpServers":{"otterflo":{"url":U,"oauth":{"clientId":C,"redirectUri":"http://127.0.0.1:P/oauth/callback"}}}}` | Not documented | Form, or a link with Open | Not documented (its `timeout` is for connecting) | Not documented |

Sources: code.claude.com/docs/en/mcp, /memory and /settings; learn.chatgpt.com/docs/extend/mcp and /config-file/config-reference, and openai/codex (rust-v0.172.0); cursor.com/docs/context/mcp; code.visualstudio.com/docs/copilot/reference/mcp-configuration (11/25/2026) and microsoft/vscode (1.148.0); docs.github.com Copilot CLI "add MCP servers" and its command reference, and the Copilot CLI changelog (1.0.117); geminicli.com/docs/tools/mcp-server and google-gemini/gemini-cli (v0.71.1); opencode.ai/docs/mcp-servers and anomalyco/opencode (v1.19.6); antigravity.google/docs/mcp; kiro.dev/docs/mcp/configuration (2026-11-27); docs.x.ai/build/features/mcp-servers.

- **What the discovery looks like** (run here, Claude Code 2.1.332 and OpenCode 1.18.9 against a stub of the server): a `POST` to `U` that gets `401` with the `WWW-Authenticate` above, then `GET /.well-known/oauth-protected-resource/mcp/w/<id>`, then `GET /.well-known/oauth-authorization-server/api/auth`; with the client id in the file, neither tried to register. Both then said the server "needs authentication", and nothing more without a sign-in.
- **Not yet:** GitHub Copilot CLI (above), Pi, Muse Code and fx (no documented project file), Zed (its project file is its whole `.zed/settings.json`, which people use for other settings) and Windsurf/Devin (`.devin/mcp_config.local.json` would fit). Their Connect rows say "Add Otterflo in <agent>'s settings" with the address to copy.
- **Shared files.** `.mcp.json` serves Claude Code, VS Code and Grok Build, so it is written while any of their switches is on, with Claude Code's keys, which the other two read.
- **Start at the root.** Agents find project files from where they start: started inside a team folder or a repo folder, most stop at that folder or at the repo's git root and don't see the root's file. "Open in <agent>" starts at the root; the Connect row's "Also when started in a subfolder" (off by default, "Decided", 13) adds the same entry, URL only, to the agent's user-level settings, named `otterflo-<slug>` (for Claude Code: `claude mcp add --scope local` per repo folder, which stays in `~/.claude.json`).

#### Connect, per agent

Settings › This Mac gets an **Agents** card for the workspace (built in code, in the family of the Claude Code card, D16): one row per agent the registry has a pointer file for, its logo, "Found · 2.1.331" (or "Not found on this Mac", with its install link), its state, and a switch.

| State | Shown |
|---|---|
| `off` | "Not connected" |
| `waiting` | "Connected · sign in from Claude Code" (the pointer is written; no connection yet), with one line on what to do once ("Start claude in ~/Code/acme, allow otterflo, then /mcp") |
| `signedIn` | "Signed in · last used 2 minutes ago" (the app's client has a live connection) |
| `failed` | Why, in one sentence (the file couldn't be written, the client couldn't be made) |

- **On:** `POST /v1/workspaces/:id/agent-clients` `{ agent, device }` (or the client it has), then the pointer file(s), locked ("Locking and restoring"). **Off:** the entry or the file goes, then `DELETE …/agent-clients/:clientId`, which ends its connections, so the agent's saved sign-in stops working.
- The bridge gains `agents(workspaceId)` and `setAgentConnected(workspaceId, agentId, on, { userId })`; `connect` and `disconnect` stay as aliases for Claude Code for one release.
- Turning the folder off, or signing the account out, turns every switch off.

### Locking and restoring

| Where | How |
|---|---|
| **A drive** (File Provider) | The generated files are items the extension adds at the drive's root (from `<domain id>/generated/` in the App Group container, written by the app), with no write, delete, rename or reparent capabilities, so Finder and every app refuse to change them. A drive gets them for the first time (today it gets none) |
| **A workspace folder** | Each file is `0444` with the user-immutable flag (`chflags uchg`), so editors, agents and the Finder (it shows a lock) can't change, rename or delete it. An FSEvents watcher on the root restores anything that still changes (a file whose flag someone cleared, a deleted one, a changed hash) within 2 seconds, at most once every 5 seconds per file; after 10 restores of one file in a minute it stops and D18b says "Something keeps changing AGENTS.md on this Mac." Folders such as `.cursor/` and `.vscode/` stay the person's: only the files are locked |
| **A cloud run** | Virtual, read-only files in the workspace view (`0444`, `EACCES`), as the map's are today; with copy, written as root and `0444`. Save-back skips them (`contracts/workspace-map.md`, "Coding agents") |

- **The app clears its own flags** (`chflags nouchg`) to rewrite a file, and when the folder is turned off or the account is signed out, then removes the files. A crash leaves them; the next start puts them right.
- **By hand** (the app uninstalled first): `chflags nouchg ~/Code/acme/AGENTS.md ~/Code/acme/CLAUDE.md ~/Code/acme/.mcp.json` (and the other pointer files), then delete them. `apps/desktop/README.md` will say so.

### Upgrading a folder

A root that already holds the person's own files (no record in `generated.json`):

1. **`AGENTS.md` or `CLAUDE.md`:** moved to `<root>/.otterflo/your-files/`, never synced and never locked, with a notice on the folder's page and a toast: "Otterflo writes AGENTS.md here now. Yours is kept in .otterflo/your-files. Add it to your instructions?" with **Add to my instructions** (its text becomes a personal version, "From your old AGENTS.md") and **Not now**.
2. **A pointer file the person wrote** (`.mcp.json`, `.cursor/mcp.json`, …), when that agent's switch is turned on: moved the same way, and the row says where their other servers belong ("Add them in Claude Code with claude mcp add --scope user"). Nothing of theirs is deleted.
3. **The key-based Claude Code connection** (`claude mcp add --scope local … otterflo-<slug>` with a key): removed (`claude mcp remove`), its key deleted, and Claude Code's switch turned on with OAuth, saying "Claude Code now signs in to Otterflo: run /mcp in it once."

### Keeping them current

The files follow the person's access live. **An access change pushes an event to their devices**, and the app rebuilds within seconds; the 30-minute timer stays as a fallback.

| Module | Touches, for | When |
|---|---|---|
| `members` | The person | Role changed; left or removed (the app then stops the folder) |
| `teams` | The team's members (General: everyone) | A member added or removed; a team made, renamed or deleted |
| `sources` | Who can query it | A database added, removed or moved; audiences or column rules changed |
| `plugins` | Who can use it | An account connected, reconnected or disconnected; `usedBy` or an ability's rule changed |
| `github` | Who can read the folder | A repo mounted or unmounted; the installation linked, removed or suspended |
| `secrets` | Who a run could give it to | A secret made or deleted, or its scope changed |
| `tool-rules`, `agent-settings` | The person (personal rules); everyone (workspace rules, `maxRunMode`) | A rule or the cap changed |
| `instructions` | Everyone (workspace layer); the person (personal) | A version saved or restored |
| `workspace-map` (its change-events consumer) | The team's members | A team folder's top `AGENTS.md` changed |

- **The notifier.** A small service (`AgentFilesNotifier`, `apps/api/src/agent-files`) that each module calls after its change commits: `touch(workspaceId, people | "everyone", reason)`. It raises a generation per person and workspace in Redis (`otterflo:agent-files:gen:<workspaceId>:<userId>`), and publishes once things are quiet for 2 seconds, at most 10 seconds after the first change (`otterflo:agent-files`, pub/sub), so a burst is one event.
- **The channel.** `GET /v1/me/events`, Server-Sent Events, for desktop sessions only (`ofd_`; others `403`), with a comment every 25 seconds. Events: `agent-files` `{ workspaceId, generation, reasons }`; `agent-connections` `{ workspaceId }` (a connection made or revoked: the Connect rows' states); `approval` `{ workspaceId, approvalId }` (a card for this person: the app's notification). Reconnecting sends `Last-Event-ID`; a gap makes the app rebuild once. The storage service's change feed stays as it is: it knows nothing of access.
- **The app** rebuilds a workspace's files at most once every 5 seconds per folder, a file only when its text changed, and also, as today, after a pass that made, moved or removed folders.
- **Cloud runs** read the files at their start ("In a run"); a run already going keeps what it started with, and the tools hold the live answer.

### REST

| Method and path | Who | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/agent-files?target=folder\|drive&device=` | The person: a desktop session (a browser session for a preview) | `200` `{ generation, builtAt, files: [{ path, content }] }`: `AGENTS.md`, `CLAUDE.md`, and `.otterflo/MAP.md` when needed. `ETag` is the generation; `If-None-Match` answers `304`. The pointer files are the app's own, from the table above |
| `POST /v1/workspaces/:id/agent-clients` | A desktop session | `{ agent, device }` → `201` (`200` when it exists) `{ clientId, agent, device, redirectUris, callbackPort }`. `400` for an agent without a pointer file; one per person, workspace, agent and device |
| `GET /v1/workspaces/:id/agent-clients` | A desktop session | `200` the person's app-made clients, with each one's connection state (`waiting`, `signedIn`) |
| `DELETE /v1/workspaces/:id/agent-clients/:clientId` | A desktop session, its person | `204`, ending its connections |
| `GET /v1/me/events` | A desktop session | The event stream above |

### In a run

The run's context (`GET /internal/runs/:runId/context`, `contracts/agent-runs.md`, "Runner protocol") gains **`agentFiles: { files: [{ path, content }], generation }`**, compiled by the same code for the run's person and reach: a task run's "Your access" is what the whole team can open (its token's reach, `contracts/access-token.md`, "Run tokens"); a chat run in a chat already shared is narrowed as its map is (`contracts/workspace-map.md`, "The run context"). `workspaceMap` stays, for the built-in agent and older runners.

- **The runner** serves `AGENTS.md` and `CLAUDE.md` from it as the view's virtual files (`--virtual`), or writes them read only with copy; the map goes inline, or as `.otterflo/MAP.md`, exactly as on a Mac. The header names the run instead of a device ("Generated by Otterflo for this run of Claude Code for Alex Morgan").
- **No pointer files in a sandbox.** The agent there already gets the one server, `otterflo`, from the runner over ACP with the run's token (the view hides `.mcp.json` and `.claude` today); a pointer file would add a second entry that would try to sign in. The agent sees the same server name and the same tools.
- **Personal instructions** go into the runs that act for their person ("Decided", 9).

**Built in the runner 2026-11-28 (stream 10).**

- **Copy mode** (`workspace::write_agent_files`): each file is written at the run's folder in the sandbox (`/workspace`), owned by root and `0444`, so the agent's writes, appends, truncations and `chmod` fail. The workspace map isn't written beside them: `AGENTS.md` has it. A folder's own file with the same name stays as the workspace has it.
- **The view:** `AGENTS.md` and `CLAUDE.md` are its two virtual files, from the same text (`workspace_view::virtual_files`). `.otterflo/MAP.md` isn't served there: the view's virtual files are its root's only, so a run on the view whose `AGENTS.md` points to it doesn't find it yet.
- **Save-back** never saves them: a changed one, or one the agent deleted and wrote again (its folder is the agent's), is reported skipped ("Otterflo made it for this run, so it isn't saved."). It never saves a team folder's own `AGENTS.md` (`/Marketing/AGENTS.md`) either, changed, new or deleted: "A team's AGENTS.md changes through update_instructions or Settings › Agents, so a run's change to it isn't saved." On the view, that file is the daemon's to skip, which it doesn't yet.
- **`agentFiles` null:** nothing is served, and a session's earlier run's files are removed. **Missing** (an API from before it): the workspace map is served, as before.

### Built (stream 3)

**Built 2026-11-28.** `apps/api/src/agent-files` (a global module; Redis only, no migration):

- **ETag** is `"<generation>-<hash of the files>"`, not the generation alone: the map changes with any file change, which touches nobody, so the app's rebuild after a folder pass still gets new files. `generation` only grows: the last one plus one, or the time in milliseconds when larger, so it keeps growing if Redis forgets it.
- **Your access** also has a Budgets line (a run's limit or the role's cap, and the limits of the monthly budgets that charge the person's runs; never what is spent). A run's "who" line names only the teams it reaches, and its Rules line adds its sandbox's tools (shell, edits, `git_push`, `webfetch`). Disconnected accounts are left out.
- **Instructions:** `InstructionLayers.use(source)`; a source's `read({ workspaceId, userId, teams })` answers `{ workspace, teams: [{ teamId, name, path, content }], personal }` (`lib/instructions.ts`). None until stream 4. A failing source makes a person's files `500`; a run's are built without them.
- **Events:** `MeEventsHub.publish(type, [{ userId, data }])` numbers each event in its person's sequence (`otterflo:me-events:seq:<userId>`, the SSE `id`) and publishes all three types on `otterflo:agent-files`; streams 1 and 2 publish `agent-connections` and `approval` through it. A stream starts with `id: <the person's last number>` and no event; a `Last-Event-ID` other than that number gets one `agent-files` per workspace, `reasons: ["missed"]`, first. Ten streams per person and instance (`429`). `reasons`: `lib/notify.ts`.
- **In a run:** `agentFiles` comes through `RunContextParts`, so `RunContext` in `runs.service.ts` doesn't name it yet. Null when the run's person left or its task has no file.
- **Not touched yet** (the app's 30-minute rebuild covers them): connecting or reconnecting an account (`connect-flows.service.ts`), GitHub's `installation` webhook (suspended, deleted), rules that a connection test gives new columns, and monthly budgets (`spend`, not in "Keeping them current").
- **Tests:** unit tests beside each file; `apps/api/test/agent-files.e2e-spec.ts` (7) and `agent-files-events.e2e-spec.ts` (9: the stream, one event per burst, a missed reconnect, and the touch points of members, teams, sources, plugins, GitHub, secrets, tool rules, agent settings and a team's `AGENTS.md`).

### Built (stream 7)

**Built 2026-11-28.** `apps/desktop/src-tauri/src/agent_files` (the manager; `generated`, `lock`, `pointers`, `client`, `upgrade`), `src/state/agent_actions.rs`, and the mirror's modes (`crates/otterflo-sync/src/mirror/modes.rs`). `folders/map_files.rs` and `claude_code/mcp.rs` are gone.

- **Record.** `.otterflo-sync/generated.json` (`{ version: 1, files: { <path>: { sha256, kind } } }`): only the files in it are rewritten or removed. A person's own file at a generated path moves to `.otterflo/your-files/<path>` (numbered when taken) and is offered on the Agents card. Old map files (their marker) are replaced in place.
- **Locking** is as above, except that the watcher polls every 2 seconds instead of using FSEvents (no new crate). A rebuild runs at most once every 5 seconds per place, and a drive's files are fetched again every 30 minutes.
- **Drives:** the files are staged in `Drives/<domain id>/generated/` in the App Group, beside the drive's other shared files, for the extension ("Built (stream 8)").
- **Events:** one `GET /v1/me/events` per account with a place. `Last-Event-ID` is kept across reconnects, and 60 seconds without a frame reconnects. `agent-files` rebuilds that workspace; `agent-connections` reads the clients' states.
- **Clients:** one `POST …/agent-clients` per pointer file and device. The switches live in `<data dir>/agents.json`. Turning one off removes the file first, then deletes the client once no agent that reads that file is still on. The app doesn't write `.claude/settings.local.json`, so Claude Code asks once to approve the folder's server.
- **Bridge:**
  - `agents(workspaceId)` → `{ workspaceId, target, root, serverUrl, agents: [{ id, name, file, found, version, installUrl, on, state: off|waiting|signedIn|failed, message, firstSteps, server }], problem, moved: [{ path, to, message, instructions }], notice }`.
  - `setAgentConnected(workspaceId, agentId, on)`, `addMovedToInstructions(workspaceId, path)` and `dismissMovedFile(workspaceId, path)` answer with the same view.
  - The change event is `agents`.
- **Upgrade:** at start, each key-based Claude Code connection is upgraded: `claude mcp remove --scope local` runs, its key is deleted, the switch is turned on and a notice appears on the card. One that fails is retried at the next start.
- **Read only:** this covers roots without `write` in the storage token (`Engine::writes_root`; with no token yet, a root counts as writable). Modes change only where they differ. What the folder's rules leave out keeps its modes. Write bits come back when `write` returns or the team folder is left out. `MirrorReport.read_only` and `read_only_teams` reach D18b's rows as `readOnly` and `cantSync: [{ path, message }]`.
- **The shared client's callbacks** (closed 2026-11-28, with stream 2): `appClientRedirects('claude-code')`, the root `.mcp.json`'s client, also registers VS Code's (`http://127.0.0.1:33418/`, `https://vscode.dev/redirect`, `https://insiders.vscode.dev/redirect`), and a client made before gets them when the app asks for it again. The consent page and the connection name the agent from the callback the sign-in uses: VS Code's addresses are "VS Code" (`github-copilot`'s logo), the others Claude Code. Grok Build's own callback isn't documented: with the file's `oauth.callbackPort` it calls back where Claude Code does, and the live check (stream 11) confirms it.
- **Tests:** unit tests in each file. `tests/folder_live.rs` runs against `make up` and covers the locked files, a deleted `AGENTS.md` being put back, and the Codex and shared `.mcp.json` clients, both on and off.

### Built (stream 8)

**Built 2026-11-28.** `apps/desktop/macos/OtterfloDriveKit/Sources/OtterfloDriveKit/GeneratedItems.swift` (`GeneratedEngine`, around the sync engine in `DriveSetup.swift`) and `Engine::set_repo_folders` (`crates/otterflo-sync/src/engine.rs`, `DriveEngine.setRepoFolders` over UniFFI).

- **Items:** each file in the drive's `generated/` record becomes an item at the root, with ids `generated:<path>` (`generated:.codex/config.toml`) and folders for the pointer files' folders. Their version is the record's `sha256`, and they can only be read. They never reach the engine or Otterflo.
- **Putting back:** a modify answers with the item as it is, and with content changes the system fetches Otterflo's file again. A delete is `deletionRejected`, so the system puts the item back. Nothing can be made inside a generated folder.
- **Keeping current:** the app signals the working set after it writes, removes or moves a drive's files (`DriveHost::signal_working_set`). The anchor is `g1.<generated>.<repos>.<engine cursor>`. When the files changed, the changes report them updated, and report the ones gone (and every known path) deleted. An older anchor gets them once.
- **Repo folders:** the app writes `repos.json` (`{ version: 1, repos: [paths] }`, from `GET …/plugins/repos`) beside `generated/` when they change, on each rebuild of the drive's files. The extension passes them to the engine, which gives a repo folder and everything in it no write, rename, reparent, delete or add-children capabilities. A folder holding one can't be renamed, moved or deleted. When they change, the anchor expires (`syncAnchorExpired`) and the system lists the drive again. `DevEngine` does the same.
- **Removing a drive** clears the locked files first (`SharedContainer::forget`).
- **Tests:** `GeneratedItemsTests.swift` (7) and `repo_folders_and_what_holds_them_are_read_only_on_a_drive`. The unsigned extension build passes.

## Read only on the computer

Folders and files a person can only view must be read only on their computer too, so a local edit (theirs or a local agent's) never sits failing to upload.

**Today:**

- Every team folder a person can open, they can also change (`rootGrants`: owners and admins every root; members General and their teams, all with `write`), so view-only access comes up in four places: a root whose `write` goes away while they work, repo folders (git's, `409 repo_folder`), the generated files, and view-only sharing and guests, later.
- **A drive** already shows a root without `write` read only: the engine gives its items no write, rename, reparent or delete capabilities (`Engine::to_item`, `crates/otterflo-sync/src/engine.rs`), and the extension maps them (`DriveItem.swift`), so Finder refuses. A repo folder on a drive has no such marking yet.
- **A workspace folder** doesn't: the mirror writes every file with the usual modes. An edit or a new file in a root without `write` fails to upload on every pass (`report.errors`, shown as "Some documents can't sync"), and stays changed here; a delete there is `NotPermitted`, forgotten, and downloaded again.
- **A cloud run's view** already follows the token: `0444` and `0555` without `write`, `EACCES` at once (`contracts/workspace-view.md`, "The view").

**The rule:**

| Where | What can't be written | How |
|---|---|---|
| A drive | Roots without `write`; repo folders (new) | No write, rename, reparent, delete or add-children capabilities. Finder says "… can't be modified" |
| A workspace folder | Roots without `write` | The mirror sets `0444` on their files and `0555` on their folders, and the usual modes again when `write` comes back. A change that still happens (someone ran `chmod`) is put back from Otterflo at the next pass; a changed file is kept beside it as `<name> (changed on Alex's Mac).<ext>`, which never uploads; a new file stays, listed under "Can't sync: Finance is read only for you", with Show in Finder. Repo folders stay the person's own clones, writable |
| A cloud run | Roots without `write` | As built |

- **Messages.** D18b marks such a team folder "Read only for you"; the app's notification, once per file: "Finance is read only for you, so your change to budget.xlsx stayed on this Mac as budget (changed on Alex's Mac).xlsx." "Your access" marks the folders "read only".

## GitHub tools

For every caller (local sessions, keys, run tokens), through the workspace's GitHub provider (`direct` or `cloud`, `contracts/github.md`, "Providers": the REST seam (b) has these calls in its allowlist) and the same rules. `git` itself stays the person's own on their machine; in a run, the git proxy and `git_push` as today.

| Tool | Input | Result | Rule key, group, with no rule |
|---|---|---|---|
| `list_pull_requests` | `{ path \| repo, state?: "open" \| "closed" \| "all", branch? }` | Pull requests of a mounted repo: `{ number, title, state, draft, branch, baseBranch, headSha, url, author, task }`, newest first, at most 50 | `list_pull_requests`, `read`, Allowed |
| `get_pull_request` | `{ path \| repo, number }` | The pull request, its checks on the head commit (`contracts/github.md`, "Reads", Check), its comment count and its linked task | `get_pull_request`, `read`, Allowed |
| `get_checks` | `{ path \| repo, ref }` (a branch or commit) | Check[] | `get_checks`, `read`, Allowed |
| `open_pull_request` | `{ path \| repo, branch, base?, title, body?, draft? }` | `{ number, url }`. The branch must be on GitHub (pushed by the person's git, or by the run), not the default branch; `base` defaults to the mount's default branch | `open_pull_request`, `git`, Ask |
| `comment_on_pull_request` | `{ path \| repo, number, body }` | `{ id, url }` | `comment_on_pull_request`, `git`, Ask |

- **Which repos:** mounted ones whose folder the caller can read (a task run: its task's team folder); `repo` is `owner/name`, `path` its mount path. Anything else: "acme/site isn't a repo in a folder you can open."
- **As whom.** The App opens and comments (`otterflo[bot]`, as `actsAs: "app"`), with a footer: "Opened by Claude Code on Alex's Mac for Alex Morgan, through Otterflo." A pull request from a branch `otterflo/<TASK-ID>-…` links to its task, as a person's does today (`contracts/github.md`, "Branches and pull requests").
- **A task run** may open one only from its own task's branch (another branch: a tool error); its run-end pull request opens as today, and skips one already open.
- **Loops.** Comments from the App never fire routines (the bot rule, `contracts/github.md`, "Webhooks"), so an agent's comment can't start its own follow-up.
- **Limits.** Under `cloud`, the plan's `github.api_calls` meter applies (`plan_limit`: "This server's plan has used its GitHub calls for November."); GitHub off on the server: "GitHub isn't set up on this server."
- The `git` group's title becomes "GitHub" (it covered pushes only).

### Built (stream 5)

**Built 2026-11-28.** `apps/api/src/github/lib/mcp-tools.ts` (the five tools), `services/github-tools.service.ts` (what they do, through the workspace's GitHub provider), one line in `src/mcp/lib/mcp-server.ts` (after the document tools, inside the gate's record), and `GITHUB_TOOLS` in the tool catalog: the three reads in `read` (Allowed), `open_pull_request` and `comment_on_pull_request` in `git` (Ask), whose title is now "GitHub".

- **Which repo:** `repo` (`owner/name`, any letter case) or `path` (the mount's folder or a path inside it), among the mounts the caller can read (`RepoMountsService.list`); a task run, its task's team's only.
- **Reads:** `list_pull_requests` and `get_pull_request` come from the repo reads (`RepoReadsService.pulls`, a runner's mirror first); `get_pull_request` adds the head commit's checks. Its comment count isn't there: the provider's reads don't give one.
- **`open_pull_request`:** refuses the default branch, a branch not on GitHub ("push it first"), and for a task run any branch but its own task's; a branch with one open answers it (`alreadyOpen: true`). Opened as the App with the footer "Opened by Claude Code on Alex's Mac for Alex Morgan, through Otterflo."
- **`comment_on_pull_request`** answers `{ repo, number, commented: true }`, not `{ id, url }`: the provider's comment call returns nothing. Footer: "By Claude Code on Alex's Mac for Alex Morgan, through Otterflo."
- **Errors:** the provider's own refusals (Otterflo Cloud's plan limit, GitHub off) as the API says them; a 404 as "GitHub found no such thing in acme/site."; GitHub not set up on the server: the installations' message.
- **Tests:** `src/github/services/__tests__/github-tools.service.spec.ts`, the catalog's spec, and `apps/api/test/github.e2e-spec.ts` ("gives agents the GitHub tools…").

## The person's own plan

The same tools, files and rules in every lane where an agent draws on someone's own subscription (briefs in the research notes: Claude, Codex, Antigravity):

| Lane | Who starts the agent | Its MCP server | Rules and cards | Files it reads |
|---|---|---|---|---|
| Their own terminal or editor (this contract) | The person | `otterflo`, OAuth | The person's, with the connection's mode | The root's generated files |
| Their Mac, sent from Otterflo (stream MC: Claude Code now; Codex next; Antigravity for chats the person types) | Otterflo, through their own CLI's ACP adapter | `otterflo`, the run's token and lease (`/v1/runner/mcp`) | The run's | The same root files: the run works in that folder |
| Their own cloud sandbox on their plan (stream CP) | Otterflo, in a sandbox of theirs | `otterflo`, the run's token, through the gateway | The run's | `agentFiles`, as virtual files ("In a run") |
| An Otterflo run on the workspace's keys | The runner | The same | The run's | The same |

- **Antigravity:** a server sent over ACP has a fixed 3-minute tool timeout, so a held call there waits at most 170 seconds, then answers `waiting`; a denial ends the turn, with no prompt written by Otterflo (the Antigravity brief's rule).
- **For stream CP:** its sandbox gets `agentFiles` and one `otterflo` server, never a pointer file.

## Later: handing a session over (sketch)

- **From a terminal to the cloud.** A tool `hand_off { instruction, title? }` from a local session makes a task (or a chat) whose first message is the agent's summary of the session (what it did, what is left, the files it touched) and starts a run on it. Documents already sync; for a repo, the person's git pushes the branch first, and the run checks out that branch (a task linked to `otterflo/<TASK-ID>-…`, or a new "continue on branch" field). The conversation itself never moves: the summary is the context.
- **From the cloud to a terminal.** "Open on this Mac" on a run: the app fetches the task's branch in the person's clone, checks it out, and opens their agent at the root with the run's summary as its first prompt.
- Needs: repos in chat runs, a branch a run continues on, and summaries a person can edit before handing over.

## Screens

Built in code, matching the neighbors (the founder, 2026-11-28: no Paper for the platform). Screenshots of every state for review:

| Screen | Where | States |
|---|---|---|
| Consent | `<WEB_URL>/authorize` | App-made client; a client's own claim; workspace picker; device field; signed out; not a member; invalid; someone else's client; expired; after Allow ("You can go back to Claude Code.") |
| Connected agents | Settings › API keys and agents | Empty; mine; everyone's (owners and admins); revoke confirm; mode picker |
| An approval card's own page | `<WEB_URL>/w/<slug>/approvals/<approvalId>` (URL elicitation) | Pending (the Inbox's card, W125 for plugin writes); answered; expired; not yours |
| Settings › Agents | `<WEB_URL>/w/<slug>/settings/agents` (a new page under Access) | "Instructions for every agent" (owners and admins edit, members read), "Only for you", each with versions and Restore |
| Inbox rows | `instructions_request` (the diff, Approve, Deny), `instructions_outcome` | |
| Team settings | The team's dialog | "Team instructions: /Marketing/AGENTS.md", Open, History |
| The Agents card (desktop) | Settings › This Mac | Each Connect state; not found; a person's file moved aside |
| The folder's page (D18b) | Settings › This Mac › Drives | "Read only for you"; "Can't sync" rows; "Something keeps changing AGENTS.md" |

## What changes elsewhere

| Contract | Change |
|---|---|
| `contracts/product-api.md` | Auth: OAuth for MCP clients; "MCP server": `/mcp/w/:workspaceId`, OAuth tokens, the new tools; "API keys": keys follow the person's rules ("Decided", 2); Inbox: the two `instructions_*` kinds |
| `contracts/agent-runs.md` | "Rules on the MCP server": OAuth connections (and keys) are gated; Approvals: `connection` beside `run`; the context's `agentFiles`; rule keys `get_instructions`, `update_instructions` (group `instructions`), `check_approval`, and the GitHub tools |
| `contracts/plugins.md` | "Agent tools": a key's or a connection's write under Ask gets a card instead of being refused |
| `contracts/desktop.md` | "The workspace map": Otterflo owns the root; "Claude Code", Connect: OAuth and pointer files instead of a key; the drive gets the generated files; the Agents card; `GET /v1/me/events`; read-only modes in workspace folders |
| `contracts/workspace-map.md`, `contracts/workspace-view.md` | The generated files come from `agentFiles`; a team folder's top `AGENTS.md` is its instructions |
| `contracts/github.md` | The GitHub tools; "Not in v1" loses PR tools |
| `contracts/web-addresses.md` | `/authorize`, `/w/{ws}/approvals/{id}`, `settings/agents` |

Each of those contracts has a one-line pointer here until this is built.

## Building it

Streams in order; each owns its files and keeps edits to shared ones small. Sizes: S about a day, M two or three, L about a week, XL more.

| # | Stream | Owns | Size | After |
|---|---|---|---|---|
| 0 | **Spikes** (no product code; standalone projects outside the repo). Done 2026-11-28: "Spike results" | — | M | — |
| 1 | **The authorization server** (built 2026-11-28: "Built (stream 1)"): Better Auth 1.7.27 and its plugins, the migration for their tables, the workspaces' resource rows, well-known routes, `BROWSER_ROUTES`, `agent_clients` and `agent_connections`, the connection and consent routes, the daily cleanup (its order: "Streams 1 and 3") | `apps/api/src/agent-connections/**` (new module), `src/auth/lib/auth.options.ts` (shared: one plugin block and the route list), `apps/api/package.json`, a migration | L | 0 |
| 2 | **The MCP server** (built 2026-11-28: "Built (stream 2)"): the move to `@modelcontextprotocol/server` 2.4.0 first, on its own (every tool and e2e test as today, both eras), then `/mcp/w/:id`, OAuth tokens, the session gate, connections on approvals (migration), holds sized per client with progress, `check_approval`, and elicitation for 2026-07-28 clients (none for 2025-11-25: spike 4) | `apps/api/src/mcp/**` (a hot spot), `src/approvals` entity, a migration | XL | 1 |
| 3 | **The generated files, API** (built 2026-11-28: "Built (stream 3)"): the compiler, Your access, `agent-files`, the notifier and its touch points, `GET /v1/me/events`, `agentFiles` in contexts (its order: "Streams 1 and 3") | `apps/api/src/agent-files/**` (new), one call in each of members, teams, sources, plugins, github, secrets, tool-rules, agent-settings, workspace-map; `src/runs` context (one field) | L | 0 |
| 4 | **Instructions** (built 2026-11-28: "Built (stream 4)"): the layers, versions, REST, `get_instructions` and `update_instructions`, requests in the Inbox, the team file guard in the file tools | `apps/api/src/instructions/**` (new), `src/tool-rules/lib/tool-catalog.ts` (the group), `src/mcp/lib/workspace-files.ts` (the guard) | L | 3 (2 for cards) |
| 5 | **GitHub tools** (built 2026-11-28: "Built (stream 5)") | `apps/api/src/github/lib/mcp-tools.ts` (new), one line in `src/mcp/lib/mcp-server.ts`, `tool-catalog.ts` | M | 2 |
| 6 | **Web** (consent and Connected agents built 2026-11-28: "Built (stream 6, first part)"): consent, Connected agents, the approval page, Settings › Agents, the Inbox rows, team instructions | `apps/web/src/features/agent-connections/**`, `features/instructions/**` (new), `router.tsx` and `settings-layout.tsx` (a line each) | L | 1, 4 |
| 7 | **Desktop, the folder**: the files manager (fetch, write, lock, watch, restore, upgrade, cleanup), the event stream, app-made clients, pointer files per agent, the Agents card's bridge, the key connection's upgrade, read-only modes in the mirror | `apps/desktop/src-tauri/src/agent_files/**` (new), `folders/map_files.rs` (replaced), `claude_code/mcp.rs` (retired), `bridge.rs` (methods), `crates/otterflo-sync/src/mirror.rs` (modes) | XL | 3, 1 |
| 8 | **Desktop, the drive**: the generated items at a drive's root, repo folders read only | `apps/desktop/macos/**`, `crates/otterflo-sync/src/engine.rs` (capabilities) | M | 7 |
| 9 | **Desktop web pages**: the Agents card, D18b's additions | `apps/web/src/features/desktop/agents-*.tsx` (new) | M | 7 |
| 10 | **Runner**: `agentFiles` as virtual or read-only files, the same header | `apps/runner/src/workspace.rs` (a hot spot: one function) | S | 3 |
| 11 | **Integration and live checks** (PINT): e2e over the fake GitHub and fake cloud, `make smoke`, live sign-in with real agents on the founder's Mac | `apps/api/test/agents-anywhere*.e2e-spec.ts` | M | all |

**Parallel:** 1 and 3 after the spikes; then 2, 4 and 6; 5 after 2; 7 after 3 (and 1 for clients); 8, 9 and 10 last. MC's Mac runs and CP's sandboxes take `agentFiles` and the one-server rule as they land.

**Streams 1 and 3** start together after the spikes: neither needs the other (stream 3 needs no sign-in; stream 1 no generated file), and they share no file. Stream 1 goes first in the lockfile, since only it adds packages.

| Stream 1, in order | |
|---|---|
| 1. The bump alone | `better-auth` and `@better-auth/api-key` 1.7.26 → 1.7.27 through `scripts/pnpm-locked.sh`, with 1.7.27's "Action required" notes (`originBoundFields`, the JWKS algorithm) read and handled; type checks, unit tests and the whole e2e suite as they are today. Its own commit |
| 2. The plugins and their tables | `@better-auth/oauth-provider` and `@better-auth/cimd` 1.7.27, the JWT plugin, with the settings in "Better Auth: what fits"; their tables under snake_case names through the plugins' `schema` option, so the unit test that checks `AUTH_TABLES` finds nothing unmapped; one migration for those tables, `agent_clients`, `agent_connections` and an `oauth_resources` row per workspace |
| 3. A resource per workspace | The workspace's row in the same transaction that makes it |
| 4. Routes and guards | The well-known routes (the root `/.well-known/oauth-authorization-server/api/auth` to Better Auth's handler; the protected resource metadata Otterflo's own), CORS on them, `BROWSER_ROUTES` with `/oauth2/continue` among the rest |
| 5. Connections | The consent's two calls and `consentReferenceId`, `customAccessTokenClaims`, the `offline_access` hook; `POST`, `GET`, `DELETE …/agent-clients` (with `adminCreateOAuthClient` and the person's session) and `…/agent-connections`; revoking by `reference_id`; the sign-out and password hooks; the retention sweep's expired tokens |
| 6. Tests | Unit tests for the hook, the claims and the revocation; an e2e suite with a scripted public client doing what spike 1 did: dynamic registration, an app-made client, the code flow with the consent's two calls, the token's claims and audience, refresh with rotation and the reuse window, an unknown resource, revoking a connection |

| Stream 3, in order | |
|---|---|
| 1. The compiler | `apps/api/src/agent-files`: the header, how the folder works, Your access (from teams, sources and their audiences, plugins and their abilities, repo mounts, secrets' names and the person's rules), the map, the budgets; instruction sections read through an interface stream 4 fills (`InstructionLayers.for(person, workspace)`), empty until it lands |
| 2. The REST route | `GET /v1/workspaces/:id/agent-files` with its generation and `ETag` |
| 3. Runs | `agentFiles` in the run context (one field in `src/runs`), for a task run's team reach and a shared chat's narrowed map |
| 4. The notifier and the channel | `AgentFilesNotifier` (Redis generations, 2-second debounce, 10-second cap, pub/sub) and `GET /v1/me/events` for desktop sessions |
| 5. Touch points | One call after each change commits, in members, teams, sources, plugins, github, secrets, tool-rules, agent-settings and the map's change-events consumer, each with a unit test that the event goes out |
| 6. Tests | Unit tests for every section and budget (past N items, summaries), e2e for the route, the events (one per burst) and the context field |

**Tests.** Unit tests beside each file (`__tests__`), e2e in `apps/api/test` with the fake GitHub and fake cloud (a scripted MCP client does the OAuth flow, MRTR elicitation and `check_approval`), the desktop's Rust tests with a temporary root (locking, restoring, upgrading, modes), no paid model or API calls. One live check with real agents, at the end of stream 11 ("Decided", 16).

## Decided (2026-11-28)

The founder answered every question on the decisions page on 2026-11-28, each with the recommendation. The four security changes were confirmed one by one.

| # | Decision |
|---|---|
| 1 | **One address per workspace**, `/mcp/w/<workspaceId>`, for local agents; `/mcp` for connectors that take one address |
| 2 | **API keys follow the person's rules too:** Off is off, Ask asks, with `waiting` and `check_approval` for scripts. Existing keys start asking before writes |
| 3 | **The app pre-registers a client per agent and device** ("Set up by the Otterflo app on Alex's Mac") |
| 4 | **Clients not made by the app:** the consent page asks "Which computer is this?" once per connection |
| 5 | **The terminal answers only for rules the person could set themselves;** plugin writes, money and accounts they don't rule go to the card (URL elicitation, or the Inbox) |
| 6 | **A mode per connection,** Ask before changes by default, capped by `maxRunMode` |
| 7 | **Team instructions are the team folder's own `AGENTS.md`,** which agents change only through `update_instructions` |
| 8 | **The workspace's owners and admins approve** team and workspace changes, the first answer counting, for 7 days; team admins later |
| 9 | **Personal instructions reach every run that acts for the person,** with the warning in the editor |
| 10 | **Upgrading** moves a person's own root `AGENTS.md`, `CLAUDE.md` or pointer file to `.otterflo/your-files/`, offered as personal instructions |
| 11a | Security: **the OAuth routes join Better Auth's browser route list** (`BROWSER_ROUTES`) |
| 11b | Security: **open dynamic client registration,** rate limited |
| 11c | Security: **CORS on the well-known documents** (and the `401`'s `WWW-Authenticate`) |
| 11d | Security: **the public `/mcp/w/:id` path and the consent page** |
| 12 | **Better Auth 1.7.27,** with the OAuth provider, Client ID Metadata Documents and the JWT plugin |
| 13 | **Agents started below the root:** the Connect row's "Also when started in a subfolder", off by default |
| 14 | **The MCP server moves to the 2.x SDK** for the 2026-07-28 protocol, after the spike |
| 15 | **Signing out the other devices and changing the password end agent connections too** |
| 16 | **One live check with real agents** on the founder's Mac, at the end of stream 11 |
| 17 | **Later agents** (Pi, Muse Code, fx, Zed, Windsurf/Devin) get a "copy the address" row until their project files are confirmed |

The status stays Proposed until the spikes report; then it becomes Accepted, with what they change.

## Spike results

Run on 2026-11-28 as small projects outside the repository, with only `better-auth` 1.7.27, its OAuth provider and CIMD plugins, and `@modelcontextprotocol/server` 2.4.0 and its companions installed (each project with a 7-day `minimumReleaseAge`), on localhost, with no sign-in and no model call. What they changed is in the sections above; in short:

| Spike | What works | What it changed |
|---|---|---|
| 1. A resource per workspace | `oauthResource` rows, seeded or made while running; `enforcePerClientResources: false`; the token's `aud` is the workspace's address, verified with `jose` against it, and Acme's token is refused for Harbor's audience; an unknown resource, or a trailing slash, is `invalid_target`; open dynamic registration of a public client (`201`); RFC 8414 metadata at the issuer's path with S256, `iss` and CIMD advertised; a native client's loopback address on another port | `oauthProvider()` itself, not `@better-auth/mcp` (one resource only); the API inserts the resource rows; RFC 8414 only; CIMD documents through `@better-auth/cimd/node` |
| 2. The connection on the grant | `postLogin` with `consentReferenceId`: the consent page's `/oauth2/continue`, then `/oauth2/consent`; `customAccessTokenClaims` gets `referenceId`, `resources` and the client's `metadata`, so the token carries `ofc`, `ws` and `agent`, still there after a refresh; consent stored per reference; an app-made public client from `adminCreateOAuthClient` with the person's session (owned by them, with its metadata); PKCE required, `plain` refused | `/oauth2/continue` joins the browser routes; the consent page makes two calls |
| 3. Refresh, `iss`, revoking | No refresh token without `offline_access`; a `before` hook that adds it gives one; `iss` in the response; rotation keeps the reference and the audience; RFC 7009 revokes a refresh token; deleting a reference's rows ends it; a JWT access token can't be revoked (`unsupported_token_type`); a replayed refresh token ends **every** grant of that client for the person, other connections included, unless it comes within `refreshTokenReuseInterval` | The hook; `refreshTokenReuseInterval: 30`; revoking by `reference_id` |
| 4. The 2.x SDK | One `createMcpHandler` for both eras; 2026-07-28: `server/discover`, no session, `inputRequired` form and URL elicitation, the retry with `inputResponses` runs the call, an answer for other arguments is refused, a changed `requestState` is `-32602`, a held call turns into SSE with progress; 2025-11-25: `initialize`, `tools/list`, progress over SSE | 2025-11-25 clients get no elicitation (no capabilities and no answer path when served statelessly; the SDK refuses both ways), so no Redis bridge; `requestState` is the SDK's signed codec; elicitation only to a request that declares it (`-32021` otherwise); Otterflo keeps its own small session for 2025 clients |
| 5. The pointer files | Claude Code 2.1.332 reads `.mcp.json` with `oauth.clientId`, `oauth.callbackPort` and `timeout`, approves ahead with `enabledMcpjsonServers` in a trusted folder, discovers the server exactly as designed, and speaks 2026-07-28 with form and URL elicitation; OpenCode 1.18.9 reads the older `mcp.<name>` form with `oauth.clientId` and `callbackPort`, on 2025-11-25 | Claude Code refuses Copilot CLI's `tools` key, so Copilot CLI waits for a live check; no `.vscode/mcp.json`; Codex's, Gemini CLI's, Kiro's and OpenCode's exact keys and callback paths; Gemini CLI's entry named per workspace; `$comment` marks `.mcp.json` |

### Needs an OK

Two changes the spikes suggest, beyond what was decided:

1. **One app-made client per pointer file and device, not per agent.** `.mcp.json` is read by Claude Code, VS Code and Grok Build, which all take its one client id, so that file's client is registered with each of their callback addresses. The consent page still names the agent, from the callback address it uses (each agent's is different), and the connection's agent is confirmed by the `clientInfo` of its first request. Files read by one agent keep one client for that agent, as decided.
2. **Gemini CLI's entry is named `otterflo-<slug>`**, not `otterflo`: Gemini CLI keeps sign-ins by server name alone, so two workspaces on one Mac named `otterflo` would overwrite each other's. Its tools then read `otterflo-acme`; every other agent's entry stays `otterflo`.

### The live check (stream 11)

What only a real sign-in on the founder's Mac shows, done once at the end ("Decided", 16):

| Agent | To see |
|---|---|
| Claude Code | The whole sign-in with the app-made client and `callbackPort`; that it sends `resource`; how it keeps tokens (per address, so two workspaces don't mix); a form elicitation answered in the terminal and a URL one opening the card; a 5-minute hold kept alive by progress |
| VS Code (1.148) | That it reads the root `.mcp.json` without its experimental setting, uses `oauth.clientId`, and calls back on `127.0.0.1:33418` |
| GitHub Copilot CLI | Whether it takes the shared entry without `tools`, and its callback address; else it stays a "copy the address" row |
| Codex | A trusted project's `.codex/config.toml`, its `/callback/<id>` address, `resource`, and elicitation in its terminal |
| Cursor (the editor and a current `cursor-agent`) | `.cursor/mcp.json` with `auth.CLIENT_ID` and the `8787` callback |
| Gemini CLI, OpenCode, Kiro, Antigravity, Grok Build | Each one's sign-in with the app-made client (Gemini CLI under `otterflo-<slug>`; Antigravity through its `https` callback; Grok Build's callback, unknown) |
| Any agent that uses a Client ID Metadata Document | A real document fetched through `@better-auth/cimd/node` |

## Later

- Labels for other agents' own file edits in a workspace folder, through their hooks where they have them (as `otterflo-hook` does for Claude Code).
- Team admins, and approving team changes there.
- Finer OAuth scopes (read only, no plugins) if people ask for them.
- The tasks extension (`io.modelcontextprotocol/tasks`) for calls that wait on a person, once clients support it.
- Handing a session over ("Later: handing a session over (sketch)").
