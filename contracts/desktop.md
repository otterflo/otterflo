# Desktop app

Otterflo for macOS: the workbench in a Mac window, every workspace as a drive in Finder, and the person's own Claude Code working in those drives. Windows and Linux come later. The boards are D10 to D17 on the "Desktop" page of the design file, approved on 2026-11-25.

Decided on 2026-11-25:

- Several Otterflo accounts can be signed in at once. Each workspace can be a drive in Finder (macOS File Provider), named after the workspace, with the account's email added when two signed-in accounts have workspaces with the same name.
- Files are online-only until opened. "Keep on this Mac" keeps a drive or a folder downloaded. Every team folder syncs. There is no terminal inside the app.
- Claude Code is the person's own: the official, unmodified binary, signed in through Anthropic's own flow on the person's own plan. Otterflo never offers a Claude sign-in, never reads, stores or passes on a Claude login or token, and never starts work in the person's Claude Code. Runs that Otterflo starts use the workspace's model provider keys (`contracts/agent-runs.md`).

## The pieces

| Piece | Where | What |
|---|---|---|
| The app | `apps/desktop` (Tauri 2, Rust) | Windows, accounts, the menu bar extra, the bridge to the web UI, Claude Code, File Provider domains |
| The drive extension | `apps/desktop/macos` (Swift) | The File Provider extension (`NSFileProviderReplicatedExtension`), one domain per drive, calling the sync engine |
| The sync engine | `crates/otterflo-sync` (Rust) | Items, enumeration, downloads, uploads, conflicts and the change feed, over the storage API. Exposed to Swift through UniFFI. The CLI will use it too |
| The web UI | `apps/web` | The workbench, unchanged, plus the desktop-only pages (Settings › This Mac: Overview, Drives, Claude Code) and the account menu with several accounts, shown when the bridge is there |
| The API and storage | `apps/api`, `apps/storage` | Desktop sign-in, agent and device labels on storage tokens, and recording the device on versions |

## Signing in

The app signs in through the browser, so it never sees a password. Each account is a Better Auth session of its own, used as a bearer token.

1. The app makes a PKCE verifier (RFC 7636: 43 to 128 characters of `A–Z a–z 0–9 - . _ ~`) and a random `state` (1 to 128 of the same characters), and opens `<WEB_URL>/desktop/sign-in?challenge=<S256 challenge>&state=<state>&device=<device name>` in the default browser. The challenge is base64url of the verifier's SHA-256, without padding (43 characters). The device name is the Mac's name, such as "Priya's Mac": trimmed, 1 to 64 characters, with no control characters and none of the characters that reorder text (bidirectional overrides and isolates, line and paragraph separators).
2. The page (board D10c) signs the person in as usual if they aren't already, with a "For Priya's Mac" chip, then asks "Sign in to Otterflo on Priya's Mac?" with Cancel (Esc) and Continue (⌘↵). Continue calls `POST /v1/desktop/grants` `{ challenge, device }` with the browser's session and gets `{ code, expiresAt }`: single-use, valid for 2 minutes. The page never redirects on its own: only Continue does.
3. The page redirects to `otterflo://signed-in?code=<code>&state=<state>` and shows "You're signed in on Priya's Mac", with "Didn't open? Open it", which opens the same link again until the code expires. Cancel redirects to `otterflo://signed-in?error=access_denied&state=<state>`, so the app can stop waiting.
4. The app checks `state` and calls `POST /v1/desktop/token` `{ code, verifier }`, with no session. The answer is `{ token, expiresAt, user: { id, name, email } }`. `token` is the bearer token (`ofd_…`) of a new Better Auth session made for this device, with the user agent `Otterflo/<version> (macOS; <device>)`, where `<version>` comes from the token request's own `User-Agent` (`Otterflo/<version> …`; `unknown` without one). It lists in Settings › Account › Devices as "the Otterflo app on Priya's Mac".
5. The app keeps the token in the Keychain, in an access group the drive extension shares, one item per account. It sends `Authorization: Bearer <token>` on every request, to the product API and to Better Auth's routes alike, and the session refreshes like any other (7 days, extended once a day while it is used). The token doesn't change when the session refreshes.

- A wrong or used code, a wrong verifier, or an expired code answers `400` with `invalid_grant`. The code is spent by the first try, right or wrong, so a wrong verifier ends it too. A body that isn't `{ code, verifier }` strings answers `400` `invalid`.
- A link works once: a second grant for the same challenge answers `409` `conflict`, and the page shows "This sign-in link expired." (D10c's expired state), as it does for a malformed link and once the code has expired. The app starts again with a new link.
- `POST /v1/desktop/grants` takes a browser's cookie session only: an API key, a run token or a desktop session answers `403`, a request from an origin the API doesn't trust `403`, and no session `401`. A challenge or device name that doesn't fit, or any other field, answers `400` `invalid`.
- Both routes take 3 requests every 10 seconds from one client address, like Better Auth's sign-in routes (`429` `rate_limited`, with `Retry-After`). The counts are in Redis, shared by every API instance.
- The API keeps only the code's SHA-256, with the challenge, the device name and the times, in `desktop_grants`. Rows a day old or more are deleted when the next grant is made, and with their person. (The session itself keeps the device name like any session record: `contracts/product-api.md`, "Data retention".)
- Signing out of one account is Better Auth's sign-out with that token: `POST /api/auth/sign-out` with `Authorization: Bearer <token>`. The app then removes that account's drives (their downloaded files go with them; nothing on the server changes) and its Keychain item. Other accounts stay signed in. Settings › Account's "Sign out the others" in a browser signs the app out too.
- With several accounts signed in, the web UI asks the bridge which account is active and calls the API with that account's token, not cookies.

### Bearer tokens

Only sessions made by desktop sign-in work as bearer tokens (`contracts/product-api.md`, "Auth"):

- A desktop token is `ofd_<session token>.<MAC>`: the MAC is an HMAC-SHA256 under the API's auth secret (`BETTER_AUTH_SECRET`), with a label of its own, so it is neither the session cookie's signature nor anything a browser session has. Only `POST /v1/desktop/token` makes one. A browser session's token or cookie value sent as a bearer token is refused (`401`).
- The session row says which device it is for (`sessions.desktop_device`); nothing else sets it.
- An `ofd_` bearer token always decides the request's session: a bad or ended one leaves the request signed out, even when a cookie came with it. API keys (`ofk_`) and run tokens (`ofr_`) are unchanged.
- No response ever hands a session token to page scripts (no `set-auth-token` header, unlike Better Auth's `bearer` plugin, which Otterflo doesn't use).
- A desktop session can't make grants (`403`), so a stolen token can't mint more sessions without a browser.

## Drives

- **One File Provider domain per account and workspace.** The domain's identifier is `<userId>.<workspaceId>`. Its display name is the workspace's name, with the account's email added when another signed-in account has a workspace of the same name.
- **Turning drives on and off.** The Drives page (D17) adds and removes domains. Removing a domain removes its local files after a warning if any change hasn't synced yet.
- **The folder.** macOS keeps the folder under `~/Library/CloudStorage`. The app also makes `~/Otterflo/<Workspace>` as a symbolic link to it, the way Dropbox works, and that is the path the app shows and opens.
- **Online-only and Keep on this Mac.** Online-only items are placeholders until opened. "Keep on this Mac" on a drive or folder pins it, so the system downloads it and keeps it.
- **`.design` folders** are declared as a package type (UTI `com.otterflo.design`, conforming to `com.apple.package`), so Finder shows a design as one item.
- **Task and project files** are ordinary `.md` files in their team folders, as on the server.

### Finder's actions and badges (D12)

- **Actions** (the extension's `NSExtensionFileProviderActions`), all opened through the app, since the extension is sandboxed:
  - **Open in Otterflo:** `otterflo://open?path=/w/<slug>/files/<name>-<id>&user=<userId>&ws=<workspaceId>&node=<nodeId>`. The app opens `path` (a page of the web app) as that account.
  - **Open in Claude Code:** `otterflo://claude-code?user=&ws=&node=`. The app opens the person's chosen app for Claude Code ("Opening").
  - **Keep on this Mac** and **Remove download:** the extension changes `pins.json` itself; Remove download also evicts the downloaded content.
  - **Copy Otterflo link:** the item's web address (`contracts/web-addresses.md`) on the pasteboard.
- **Badges** (item decorations): On this Mac (checkmark), Syncing, and Conflict (warning, with "Changed here and in Otterflo" beside the name); "Kept on this Mac" beside a kept item's name. Online-only items show Finder's own cloud.

### What the app and the extension share

In the App Group container, `~/Library/Group Containers/<team>.com.otterflo.desktop/Drives/`:

| File | Written by | What |
|---|---|---|
| `drives.json` | The app | Every drive: `domainId`, `userId`, `email`, `workspaceId`, `workspaceName`, `workspaceSlug`, `displayName`, `apiUrl`, `webUrl`, `device`. The extension reads its drive's record when it starts, so the app writes it before adding the domain |
| `<domain id>/pins.json` | Both, under `flock(2)` on `pins.lock` | `{ "version": 1, "kept": [<identifier>…] }`: items kept on this Mac, by File Provider identifier (the node id, or `NSFileProviderRootContainerItemIdentifier` for the whole drive). After a change the app signals the working set |
| `<domain id>/status.json` | The extension | `state` (`upToDate`, `syncing`, `offline`, `signedOut`, `error`), `pending`, `conflicts` and `conflictList` (`path`, `copy`, `at`; paths relative to the drive's folder), `updatedAt` |
| `paused` | The app | Present while syncing is paused; the app also disconnects each domain |
| `<domain id>/engine/` | The extension | The sync engine's state and chunk cache |

The extension reads each account's session token from the Keychain item in "Signing in" (service `com.otterflo.desktop.session`, account = user id, group `<team>.com.otterflo.desktop`).

## The sync engine

The engine works through the storage API (`contracts/storage-api.yaml`) with a storage token for the domain's workspace (`POST /v1/workspaces/:id/storage-token`, refreshed a minute before it expires). The extension mints tokens itself with the account's session token from the shared Keychain.

- **Items.** An item's identifier is its node id. The root is the workspace and its top-level children are the team folders. An item's version is the node's version; for a folder, it's the folder's change counter.
- **Enumerating.** Folders list with `GET /v1/tree?under=&depth=1`. Changes come from `GET /v1/tree?since=<cursor>`, and the live feed (`/v1/feed`) tells the system to enumerate again (`signalEnumerator`), so changes appear in Finder within seconds.
- **Downloading** reads the version's manifest and fetches the chunks it lacks, keeping a chunk cache per domain in the App Group container, capped at 2 GB, least recently used first.
- **Uploading** chunks the file (`crates/otterflo-chunk`), asks which chunks are missing (`/v1/uploads`), uploads them and commits with `baseVersion`.
- **Conflicts.** A `409` on commit means the file changed in Otterflo too. The engine downloads Otterflo's version as the item and saves the local one next to it as `<name> (<device>).<ext>`. That is "Keep both" on D15. The app then shows the conflict so the person can pick one instead.
- **Moves, renames and deletes** go through the node endpoints. A delete in Finder is a soft delete in Otterflo, restorable from version history.
- **Local state** is a SQLite file per domain in the App Group container: items, versions and the tree cursor.

### Never synced

These stay on the Mac and never upload: `.DS_Store`, `._*` (AppleDouble files), `Icon\r`, `.localized`, `.Trashes`, `.claude/settings.local.json`, and editors' swap and backup files (`*.swp`, `*~`, `.#*`). The engine keeps the list in one place, with tests.

## Claude Code

The app works with the Claude Code installed on the Mac. It never installs, changes, wraps or signs in to it.

- **Finding it.** The app looks for `claude` on the login shell's `PATH` and in the usual install places, and shows the version from `claude --version`. Not found shows "Get Claude Code", which links to Anthropic's install page.
- **Connecting a drive.** Connect does three things:
  1. It creates a workspace API key named "Claude Code on <device>", using the account's session token and the API keys endpoint (`contracts/product-api.md`, "API keys").
  2. In the drive's folder, it runs `claude mcp add --scope local --transport http otterflo-<workspace slug> <API_URL>/mcp --header "Authorization: Bearer <key>"`. That puts the connection in Claude Code's own per-machine settings for that folder, never in a synced file.
  3. It keeps the key's id, so Remove can delete the key and run `claude mcp remove`.
- **Opening.** "Open in Claude Code" opens the person's chosen app in the drive's folder:
  - **Terminal or iTerm:** a new window that runs `claude` there.
  - **VS Code or Cursor:** opens the folder (`code` or `cursor`), where the person starts Claude Code themselves.
- **Labeling Claude Code's edits.** With the person's OK when they connect (on by default), the app adds a `PostToolUse` hook for Claude Code's file tools (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`) to the person's own `~/.claude/settings.json`. The hook runs a small helper inside the app bundle, `otterflo-hook`. The helper reads the tool's input and tells the app, over a local socket, which file Claude Code changed. It ignores paths outside Otterflo drives, and it never blocks Claude Code: it exits 0 at once, even if the app isn't running. The engine commits the next change to that file within 2 minutes with a storage token labeled for Claude Code ("Agent and device labels"), so Otterflo shows it as "Claude Code on Priya's Mac", with Keep and Rewind.
  - **The helper** is `Contents/Helpers/otterflo-hook` (its own crate, `apps/desktop/hook`), and the hook's command is that path, quoted, then `|| true`. When the app moves, it updates the entry on its next start. Adding or removing the entry parses the file, changes only the app's own entry (a command naming `otterflo-hook`), keeps everything else as it was, and copies the file to `settings.json.otterflo-backup-<time>` first. A file that isn't JSON the app understands is left alone. The entry goes when the last drive is disconnected. `CLAUDE_CONFIG_DIR` moves the file, as it does for Claude Code.
  - **The socket** is `~/Library/Application Support/Otterflo/hook.sock` (0600, in a 0700 folder), not the App Group container, so the helper, which has no entitlements, reaches it without a prompt. Beside it, `drive-roots` lists the drives' folders, one a line, each `~/Otterflo` link and the folder it points to. The helper sends one JSON line, `{ "path", "tool", "session" }`, for a file inside one of them, and nothing else.
  - **The labels** the engine reads are `agent-edits.json` in the App Group container: `[{ "domainId", "path", "agent": "claude-code", "at" }]`, the edits of the last 2 minutes, `path` inside the drive, `at` in Unix seconds.

## Agent and device labels

- `POST /v1/workspaces/:id/storage-token` takes an optional body `{ agent?: "claude-code", device?: string }`, accepted only for a session made by desktop sign-in. A browser session, an API key or a run that sends either answers `400` `invalid`; no body, or `{}`, works for everyone as before.
  - `agent` puts `act: { type: "agent", id: "claude-code", name: "Claude Code" }` in the token. Claude Code is the only one for now; any other value answers `400`.
  - `device` adds a new claim, `dev` (`contracts/access-token.md`, "Devices"): the device name, trimmed, 1 to 64 characters, with the same rules as the sign-in link's (`400` otherwise).
- The storage service records `dev` on versions and change events (`by.device`, and `device` in `Author`; `null` without one). The web app shows "Claude Code on <device>" for a version with both, and "<person> on <device>" for one with only the device.
- A label is only a label: it never grants anything. The token's roots are the person's, as without one. Versions labeled with an agent count as an agent's changes for Keep and Rewind (`contracts/product-api.md`, "File reviews").

## The bridge

The web UI runs in the app's webview, built from `apps/web`. The app points it at the configured Otterflo address (dev: `http://app.otterflo.localhost:4300`). The app exposes `window.otterfloDesktop`:

- **Accounts:** `accounts()`, `activeAccount()`, `switchAccount(userId)`, `addAccount()`, `signOut(userId)`, `authHeader()`.
- **Drives:** `drives()`, `setDrive(workspaceId, on)`, `keepOnThisMac(path, on)`, `revealInFinder(path)`.
- **Claude Code:** `claudeCode()` (installed, version, path), `connect(workspaceId)`, `disconnect(workspaceId)`, `openIn(workspaceId, app)`.
- **This Mac:** `syncStatus()` (per drive: state, pending, conflicts, space used), `pauseSync(on)`.

The desktop-only pages (D13, D16, D17) and the account menu with several accounts (D11) check for `window.otterfloDesktop` and never show in a browser.

The details (`apps/web/src/features/desktop/bridge.ts` has the types):

- Every method returns a promise. A refusal rejects with an `Error` whose `code` says why: `signed_out`, `not_a_drive`, `claude_not_found`, `claude_failed`, `claude_settings` (the person's `settings.json` isn't JSON the app can merge into; it is left alone), `invalid`, `network`, `failed`.
- `accounts()` lists `{ userId, name, email, image, active, needsSignIn, workspaces: [{ id, name, slug, role, logo, color }] }`, in the order the accounts were added. The app reads each account's `GET /v1/me` again at most every 30 seconds.
- `addAccount()` resolves with the account once the browser comes back, or `null` when the person said Cancel there; the UI shows a quiet "Sign-in canceled." A second `addAccount()` replaces the first, which rejects with `replaced` (shown as nothing).
- `authHeader()` is `"Bearer ofd_…"` for the active account, or `null`. The web app adds it to every product API request (`credentials: "omit"`), never as a cookie.
- `setDrive`, `connect`, `disconnect` and `openIn` take a last argument `{ userId }` for a workspace two signed-in accounts share; without it, the active account's. `connect(workspaceId, { labelEdits })` adds the hook only with `labelEdits: true`, after the person said yes. `openIn(workspaceId, app)` takes `"terminal"`, `"iterm"`, `"vscode"` or `"cursor"`, or `null` for the one chosen last.
- `drives()` lists every signed-in account's workspaces: `{ id, userId, email, workspace, name, on, path, displayPath, keepOnThisMac, kept, onThisMac, total, claudeCode: { server, connectedAt } | null }`.
- `claudeCode({ checkAgain? })` is `{ installed, version, path, labelsEdits, openWith, connected, device }`.
- `syncStatus()` lists `{ driveId, state, pending, conflicts: [{ path, copy, at }], spaceUsed, claudeCodeEdits: [{ path, changes, lastAt, newFile }] }`, paths inside the drive. `claudeCodeEdits` are today's, for "Changes from this Mac" (D14).
- `keepOnThisMac` and `revealInFinder` take only paths inside a drive (`not_a_drive` otherwise).
- When something changes, the app dispatches `otterflo-desktop` on `window`, with `detail.what`: `accounts` (with `active`), `drives`, `claude-code`, `sync`, or `navigate` (with `page`: `this-mac`, `drives`, `claude-code`, `changes`, `conflict`). A page that shows another account than the active one loads again.
- The bridge exists only in pages from the configured address: the app's `bridge` command is allowed for that origin alone, and its windows never navigate elsewhere (links open in the browser).

## The menu bar extra

The drives, grouped by account, with their status, Open folder and Open in Claude Code for each. Then Pause syncing, Open Otterflo, Add an account, Drives and settings, and Quit (D12).

- The otter is a template image, so macOS tints it for light, dark and highlighted menu bars. A click shows the panel: a small window under the otter with the web app's `/desktop/menu-bar` page, which closes when the person clicks elsewhere. A right-click shows a short native menu (Open Otterflo, Drives and settings, Quit) that works even when the page can't load.
- The panel's own actions are `window.otterfloDesktopShell`: `openWindow(page?)`, `hideMenuBar()`, `resize(height)` and `quit()`. They are not part of the bridge.
- Pause syncing pauses every drive; it has no durations.

## Links (`otterflo://`)

Any web page or app can open these, so the app reads them strictly: a known target, exactly its parameters (none twice, no others), ids and codes of unreserved URL characters (at most 256), and no encoded `/`, `\`, `.` or NUL. Anything else, and anything naming an account that isn't signed in or a drive that isn't on, is dropped without a word.

| Link | What the app does |
|---|---|
| `otterflo://signed-in?code=&state=` | Finishes the sign-in whose `state` it is ("Signing in") |
| `otterflo://signed-in?error=access_denied&state=` | Ends that sign-in quietly ("Sign-in canceled.") |
| `otterflo://open?path=/w/<slug>/…[&user=&ws=&node=]` | Shows that page, as the signed-in account with that workspace (`user` and `ws` when given), switching accounts if needed. `path` is a web app address only: plain characters, no `..` |
| `otterflo://claude-code?user=&ws=[&node=]` | Opens the person's chosen app for Claude Code in the drive's folder, or in the folder holding `node` when the drive can tell where it is. The folder comes from the drive itself and must stay inside it once symbolic links are resolved; it reaches Terminal, iTerm or the editor as one argument, never inside a shell string |

## Signing the app

File Provider extensions only load in a signed app. The team id comes from a local, uncommitted file (`apps/desktop/macos/Signing.local.xcconfig`, with `DEVELOPMENT_TEAM = …`). The App Group and Keychain access group are named after the bundle id prefix `com.otterflo.desktop`. Without a team id, everything still builds, and the extension just can't be loaded.

- **Bundle ids:** the app `com.otterflo.desktop`, the extension `com.otterflo.desktop.drive` (in `Contents/PlugIns/OtterfloDrive.appex`). Both are signed by the same team. The dev host (`apps/desktop/macos/DevHost`) uses `com.otterflo.desktop.dev` and `com.otterflo.desktop.dev.drive`, with groups of its own, so it never stands in for the app with File Provider.
- **The app needs a provisioning profile.** Sharing the Keychain group takes `keychain-access-groups` and an application identifier, which macOS allows only with a profile (with the App Group alone, Keychain calls fail with `errSecMissingEntitlement`). `apps/desktop/macos/scripts/build-extension.sh` puts the profile and the matching entitlements in the bundle: a development profile Xcode makes, or a Developer ID profile from `OTTERFLO_APP_PROFILE`.
- **Helpers are signed without the app's entitlements.** Tauri signs every binary in `Contents/MacOS` with them, and a helper can't hold them, so `otterflo-hook` ships in `Contents/Helpers`, signed on its own.

## Later

- Windows and Linux.
- Several accounts in the web app.
- "Run agents on this Mac": the remote runner bundled with the app (D16 shows the switch; for now it opens Settings › Runners).
- The `otterflo` CLI on the same engine.
- Choosing which team folders sync.
