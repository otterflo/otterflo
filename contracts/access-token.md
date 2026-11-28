# Access tokens

The product API (`apps/api`) issues short-lived access tokens. Clients send them to the storage service (`apps/storage`), which checks the signature with the API's public keys. The hot path never calls the API.

## Format

A JWT signed with Ed25519: header `{ "alg": "EdDSA", "typ": "JWT", "kid": "<key id>" }`.

| Claim | Type | Meaning |
|---|---|---|
| `iss` | string | Always `otterflo-api` |
| `aud` | string | Always `otterflo-storage` |
| `sub` | string | The person the token acts for (Better Auth user id) |
| `ws` | string (uuid) | The workspace. A token is valid for one workspace only |
| `name` | string | The person's display name, recorded on versions and events |
| `act` | object, optional | Set when an agent acts for `sub`: `{ "type": "agent", "id": "claude-code", "name": "Claude Code" }` |
| `run` | string (uuid), optional | Set only in a token the API mints for an agent run, always with `act`: the run's id. The storage service records it on every change made with the token (`by.runId` in change events, `runId` in `Author`). See "Agent runs" |
| `dev` | string, optional | Set only in a token the desktop app asked to label: the device the changes are made on, such as "Alex's Mac", 1 to 64 characters. The storage service records it on every change made with the token (`by.device` in change events, `device` in `Author`). See "Devices" |
| `roots` | object | Share root id → allowed actions, for example `{ "6f1c…": ["list", "read", "write"] }`. The key `"*"` means every root in the workspace |
| `fork` | string, optional | Reserved for agent sandboxes (forks). Not used yet |
| `iat`, `exp` | number | Seconds since the epoch. Tokens live 10 minutes |
| `jti` | string | Unique id |

Actions:

| Action | Allows |
|---|---|
| `list` | Seeing nodes in the tree with their metadata, and their change events |
| `read` | Reading content, manifests, chunks and versions |
| `write` | Creating, uploading, renaming, moving within the root, deleting and restoring |

Every node belongs to exactly one share root (its `rootId`, the top-level folder it sits in). Access to a root covers everything inside it. The storage service rejects a request when the token lacks the action for the node's root (`403`, code `forbidden`), and hides nodes the token can't `list`.

## Keys

- The API keeps Ed25519 key pairs in its database (table `signing_key`) and creates the first one on boot. Rotation adds a new key and keeps the old public key in the set until every token signed with it has expired.
- The API serves the public keys as a JWK Set at `GET /.well-known/jwks.json` (public, no auth). Each key: `{ "kty": "OKP", "crv": "Ed25519", "x": "<base64url>", "kid": "<key id>", "alg": "EdDSA", "use": "sig" }`.
- The storage service fetches the set from `JWKS_URL` and caches it. Once the cached set is 10 minutes old it is fetched again in the background, while requests go on using it, so a key dropped from the set stops working about 10 minutes later and a slow API never holds requests up. A token naming an unknown `kid` waits for one fetch (at most once every 30 seconds). While the set can't be fetched, the keys fetched before stay in use.
- Leeway for clock skew: 30 seconds.

## Passing the token

| Transport | How |
|---|---|
| HTTP | `Authorization: Bearer <token>` |
| WebSocket (browsers can't set headers) | A second subprotocol: `new WebSocket(url, ["otterflo.feed", "bearer.<token>"])` sends `Sec-WebSocket-Protocol: otterflo.feed, bearer.<token>`, and the server answers with `otterflo.feed`. The token stays out of the URL, which proxies log. Deprecated: `?access_token=<token>` on the feed URL, accepted for one more release |

## Service token

The `/internal/v1/*` routes take `Authorization: Bearer <service token>`: a shared secret from the environment (`STORAGE_SERVICE_TOKEN` in the API, `SERVICE_TOKEN` in the storage service). Only the API calls them. In production they are not reachable through the public proxy.

## Agents

An agent acting for a person gets a token with `act` set, and where possible fewer roots than the person has. It never gets more. The storage service records both the person and the agent on every version and event, so the UI can show "Claude Code for Alex", the run too when the token has `run`, and the device when it has `dev` ("Claude Code on Alex's Mac").

### Run tokens

The runner's storage tokens for a run (`POST /internal/runs/:runId/storage-token`) can `list` and `read` what the run's person can open, narrowed to what the people who will see the run's work can open, and `write` only where the run may change files (decided 2026-11-27; task runs narrowed 2026-11-28). The runner copies a task run's folder in with them, or lets the run's workspace view use them through its storage proxy (`contracts/workspace-view.md`, "Runs"), so the view shows the person's tree.

| Run | `list` and `read` | `write` |
|---|---|---|
| A task run | The share roots that every member of the task's team could open when the run started, of those its person can open. The task's own team folder is always one of them | The share root of the task's folder, as the task is now, where the person has `write` there. The runner changes files in the folder itself only |
| A chat run, in a chat only its person read when the run started | Every share root its person can open | None: a chat run changes files through the MCP server's tools, with their approvals |
| A chat run, in a chat already shared when the run started | The share roots that every reader of the chat could open then, of those its person can open | None |

- **A task run is narrowed to its team** (a lead decision, 2026-11-28). The whole team sees a task's run and what it writes (`contracts/agent-runs.md`, "Who can see runs"), so the run reads only folders every one of them can open, and its output can't carry what some of them can't see. The team's members are the people who can reach its team folder: every member of the workspace for General, else the team's members. Owners and admins narrow nothing, as they open every folder; the run's person counts whether or not they are in the team. It is worked out once, like a chat run's, and kept with the run (`run_storage_scopes`): someone who joins the team during the run doesn't narrow it. The same moment fixes the app accounts the run may use, those every member of the team could use, kept in the same row (`plugin_accounts`; `contracts/plugins.md`, "Task runs").
- **Narrowed at the start.** A chat run's readers are read once, when the runner first reads the run's context or asks for its first token, whichever comes first, and the narrowing is kept with the run (`run_storage_scopes`). It is the workspace map's rule, at the same moment (`contracts/workspace-map.md`, "The run context"): owners and admins narrow nothing, as they open every folder, and the run's person counts as a reader whether or not they are in the chat. Someone the chat is shared with during the run doesn't narrow it; what the run reads after that is reported, and hidden from them (`contracts/chat-sharing.md`, "Hidden parts").
- **Access now.** Every token is minted from what the person can open at that moment, within the narrowing, so a root they lost is gone from the next token.
- **No token** (`403`): its person left the workspace, or a task run's person can no longer reach the task's folder. A chat run whose narrowing leaves none of its person's roots gets a token with no roots: its view is empty. A task run's narrowing always holds its team folder.
- **Remote runners** (`contracts/remote-runners.md`) never mount the view, so their route keeps a task run's token to its folder's share root, as before, and gives chat runs none (`400`).
- **The MCP server's tokens are unchanged:** the calls a task run's agent makes with its run's token get the root of its task's team folder only, as the task is now. When the person can no longer reach that root, they get no token.

### Agent runs

Every storage token the API mints for an agent run carries the run's id in `run`: the runner's (`POST /internal/runs/:runId/storage-token`) and those the MCP server gets for a call made with the run's token (files, search, tasks, posts). So each change says exactly which run made it, and the API never has to guess from the person, the agent and the time.

- **Only the API sets it, only when it mints a run's token.** A person's token, an API key's and an agent's outside a run (an assistant over MCP with a workspace key) have none.
- **The storage service takes a change's run from the token alone.** A run id in a request body, header or query string is ignored: `POST /v1/nodes` with `{ "runId": … }`, `?runId=`, or a `by.runId` sent to the internal routes all record no run (or the token's run).
- **`run` needs `act`.** On a token without an agent in `act`, the storage service ignores `run`: a run's changes are its agent's.
- **A `run` that isn't a UUID makes the token invalid** (`401`), never a change recorded under some other run.
- **Tokens without `run` stay valid.** A token minted before the claim existed (they live 10 minutes) works as before, and its changes have `runId: null`. Consumers that need a change's run fall back to their old rule for those (`contracts/routines.md`, "Loop guard"; `contracts/product-api.md`, "Inbox").
- The claim grants nothing: what a token may do is still `roots`.

## Devices

The desktop app labels the storage tokens it asks for with the device they are used on, so a change says where it was made: "Claude Code on Alex's Mac", "Alex Morgan on Alex's Mac" (`contracts/desktop.md`, "Agent and device labels").

- **Only the API sets it, only for a session made by desktop sign-in** that asks with `{ device }` on `POST /v1/workspaces/:id/storage-token`. Every other token has none: a browser's, an API key's, a run's.
- **With or without `act`.** `dev` alone is the person on that device; with `act` (Claude Code), the agent on that device.
- **The storage service takes a change's device from the token alone.** A `device` in a request body, header or query string, or in the internal routes' `by`, is ignored.
- **A `dev` that isn't a string of 1 to 64 characters (counted as characters, not bytes), or that holds a control character, makes the token invalid** (`401`), never a change recorded with some other device.
- **Tokens without `dev` stay valid**, and their changes have `device: null`, as do changes from before the claim existed.
- The claim grants nothing: what a token may do is still `roots`.

## Move tickets

Moving a node into another share root needs a move ticket from the product API, so the API decides moves that change who can see something. Moves inside one root need none.

1. The client asks the API: `POST /v1/workspaces/:id/move-tickets` with `{ nodeId, parentId }` (`contracts/product-api.md`, "Move tickets"). The API checks that the person can write both roots and answers `{ ticket, expiresAt }`.
2. The client moves the node on the storage service with its access token, as usual, and adds the ticket: `PATCH /v1/nodes/{nodeId}` with `{ parentId, moveTicket }`.

A ticket is a JWT signed like an access token (EdDSA, the same keys and JWK Set):

| Claim | Meaning |
|---|---|
| `iss` | `otterflo-api` |
| `aud` | `otterflo-storage:move`. Not the access tokens' audience, so neither works as the other |
| `sub` | The person. Must be the access token's `sub` |
| `ws` | The workspace. Must be the access token's `ws` |
| `node` | The node to move |
| `fromRoot` | The share root the node is in now |
| `to` | The folder it moves into |
| `toRoot` | The share root of that folder |
| `iat`, `exp` | Tickets live 2 minutes. Leeway 30 seconds |
| `jti` | Unique id |

The storage service makes a cross-root move only when the ticket is valid, names this node, this folder and both roots as they are now, and the access token can `write` both roots. Otherwise it answers `403`: `cross_root_move` without a ticket, `invalid_move_ticket` for a ticket that is expired, badly signed or for another move, and `forbidden` when the token can't write one of the roots. A ticket allows its one move, as often as asked, until it expires.

## Download links

A download link lets something that can't send an access token fetch one file: the web app puts it in a drag (`DownloadURL`), so a file dragged out of the browser is saved on the computer as a copy and stays in Otterflo. The storage service makes the links itself; the product API isn't asked.

1. The client asks with its access token: `POST /v1/nodes/{nodeId}/download-link` (optionally `?version=`). The token needs `read` on the file's share root. The answer is `{ ticket, path, name, mediaType, size, version, expiresAt }` (`contracts/storage-api.yaml`).
2. Anyone with the ticket gets the file at `GET /v1/downloads/{ticket}`, without a token, as an attachment. Front ends serve that route on their own origin at `/_downloads/{ticket}`.

A ticket is a JWT signed with HMAC-SHA256 (`alg: HS256`). The key is BLAKE3 `derive_key("otterflo-storage 2026-11-24 download links", SERVICE_TOKEN)`, so only the storage service can make or check one, and changing `SERVICE_TOKEN` ends every link.

| Claim | Meaning |
|---|---|
| `iss` | `otterflo-storage` |
| `aud` | `otterflo-storage:download`. Neither an access token nor a move ticket works as one, nor one as them |
| `sub` | The person whose token asked for it |
| `ws` | The workspace |
| `node` | The file |
| `ver` | The version it downloads: the one asked for, else the latest when the link was made |
| `iat`, `exp` | Links live 2 minutes. Leeway 5 seconds |
| `jti` | Unique id |

- **It grants less than the token that asked for it**: one version of one file, to read, for 2 minutes. Access isn't checked again when it's used, as an access token isn't for its 10 minutes.
- **It stops working when the file is deleted** (`404`), and when it expires (`403 invalid_download_link`, as for a malformed or badly signed ticket).
- **It ends up in URLs**: the browser's download list and proxies' logs. The storage service logs the path as `/v1/downloads/…`, without the ticket, and a ticket is useless after 2 minutes.
