# Desktop app

Otterflo for macOS: the workbench in a Mac window, every workspace as a drive in Finder, and the person's own Claude Code working in those drives. Windows and Linux come later. The boards are D10 to D17 on the "Desktop" page of the design file, approved on 2026-11-25.

Decided on 2026-11-25:

- Several Otterflo accounts can be signed in at once. Each workspace can be a drive in Finder (macOS File Provider), named after the workspace, with the account's email added when two signed-in accounts have workspaces with the same name.
- Files are online-only until opened. "Keep on this Mac" keeps a drive or a folder downloaded. Every team folder syncs. There is no terminal inside the app.
- Claude Code is the person's own: the official, unmodified binary, signed in through Anthropic's own flow on the person's own plan. Otterflo never offers a Claude sign-in, and never reads, stores or passes on a Claude login or token. It starts work in the person's Claude Code only for tasks and chats the person starts themselves and sends to this Mac ("Run my tasks on this Mac", decided 2026-11-27): never a routine, never a teammate's request, never a run started for someone else. Runs that Otterflo starts use the workspace's model provider keys (`contracts/agent-runs.md`).

## The pieces

| Piece | Where | What |
|---|---|---|
| The app | `apps/desktop` (Tauri 2, Rust) | Windows, accounts, the menu bar extra, the bridge to the web UI, Claude Code, File Provider domains, workspace folders (`src-tauri/src/folders`) |
| The drive extension | `apps/desktop/macos` (Swift) | The File Provider extension (`NSFileProviderReplicatedExtension`), one domain per drive, calling the sync engine |
| The sync engine | `crates/otterflo-sync` (Rust) | Items, enumeration, downloads, uploads, conflicts and the change feed, over the storage API. Exposed to Swift through UniFFI. The app links it for workspace folders, and the CLI will use it too |
| The web UI | `apps/web` | The workbench, unchanged, plus the desktop-only pages (Settings › This Mac: Overview, Drives, Claude Code) and the account menu with several accounts, shown when the bridge is there |
| The API and storage | `apps/api`, `apps/storage` | Desktop sign-in, agent and device labels on storage tokens, and recording the device on versions |

## Signing in

The app signs in through the browser, so it never sees a password. Each account is a Better Auth session of its own, used as a bearer token.

1. The app makes a PKCE verifier (RFC 7636: 43 to 128 characters of `A–Z a–z 0–9 - . _ ~`) and a random `state` (1 to 128 of the same characters), and opens `<WEB_URL>/desktop/sign-in?challenge=<S256 challenge>&state=<state>&device=<device name>` in the default browser. The challenge is base64url of the verifier's SHA-256, without padding (43 characters). The device name is the Mac's name, such as "Alex's Mac": trimmed, 1 to 64 characters, with no control characters and none of the characters that reorder text (bidirectional overrides and isolates, line and paragraph separators).
2. The page (board D10c) signs the person in as usual if they aren't already, with a "For Alex's Mac" chip, then asks "Sign in to Otterflo on Alex's Mac?" with Cancel (Esc) and Continue (⌘↵). Continue calls `POST /v1/desktop/grants` `{ challenge, device }` with the browser's session and gets `{ code, expiresAt }`: single-use, valid for 2 minutes. The page never redirects on its own: only Continue does.
3. The page redirects to `otterflo://signed-in?code=<code>&state=<state>` and shows "You're signed in on Alex's Mac", with "Didn't open? Open it", which opens the same link again until the code expires. Cancel redirects to `otterflo://signed-in?error=access_denied&state=<state>`, so the app can stop waiting.
4. The app checks `state` and calls `POST /v1/desktop/token` `{ code, verifier }`, with no session. The answer is `{ token, expiresAt, user: { id, name, email } }`. `token` is the bearer token (`ofd_…`) of a new Better Auth session made for this device, with the user agent `Otterflo/<version> (macOS; <device>)`, where `<version>` comes from the token request's own `User-Agent` (`Otterflo/<version> …`; `unknown` without one). It lists in Settings › Account › Devices as "the Otterflo app on Alex's Mac".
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

## Workspace folder

**Status: built 2026-11-27 (stream S9), boards D18a and D18b on the "Web app · Repos, secrets and your Mac" page, approved 2026-11-27. Extras built 2026-11-28 (stream DX), boards D20b, D21, D22b, D23b, D24b, D25 and D26–D28 on the "Desktop · Extras" page, approved 2026-11-28: the Drives row and its menu, the stop-syncing confirm, This Mac's folder card, D18a's footer and error line, more repo states, the menu bar, and leaving a team folder out.** A workspace can live on this Mac as a **real folder** instead of a drive: the same tree as in Otterflo, every file downloaded, documents syncing both ways, and each GitHub repo folder (`contracts/github.md`, "Repo mounts") a real git clone made by the person's own git. It is for developers, whose editor, terminal and agents need real files; the drive stays the choice for everyone else ("A drive in Finder … Best for most people").

### Two modes, one per workspace

| | A drive in Finder | A workspace folder |
|---|---|---|
| Where | `~/Otterflo/<Workspace>`, File Provider | A folder the person picks, such as `~/Code/acme` |
| Files | Online-only until opened | All on this Mac |
| Repo folders | Not checked out (open them in the browser) | Cloned by the person's git |
| Who syncs | The drive extension | The app itself, with the engine's mirror |

- **One mode per workspace and account.** A person can have the drive for one workspace and a folder for another, but never both for the same workspace: two copies of one tree on one Mac would each upload what the other downloads, and every edit made in one would come back to the other as a conflict copy. The app refuses a second mode (`mode_taken`), and D18a switches instead: with the drive on, "Use this folder" turns the drive off first (its changes not uploaded yet upload, or macOS keeps them, as "Turning drives on and off" says), then starts the folder; "Keep the drive" leaves things as they are.
- **Turning the folder off** stops syncing and leaves the folder and everything in it on the Mac, repos and their unpushed work included. Only the generated files ("The workspace map") go. Using the same folder again picks up where it stopped. The confirm (D21) draws it: the folder ("stays here") and Otterflo ("unchanged") with the link between them cut, then one line per thing that stays or goes: every file stays (repos and unpushed work too; changes here stop uploading), Claude Code's connection ends (only when connected; its key is deleted), Run my tasks on this Mac turns off (only while it is on; a run going here ends), and the generated `CLAUDE.md` and `AGENTS.md` go (the person's own stay). Its footer says "Using it again picks up where it stopped."
- **Signing out** stops the account's folders the same way: their files stay.

### Choosing the folder (D18a)

The app suggests `~/Code/<workspace slug>` (`~/Code/acme`, then `acme 2` when taken). "Choose…" opens the macOS folder picker. The app checks the folder when it is picked and again when it is used, and says what is wrong in one sentence (D23b adds a picture and a fix, below the table):

| The folder | Answer |
|---|---|
| Missing, with a parent the person can write | Allowed: made when used |
| Empty (never-synced names such as `.DS_Store` don't count) | Allowed |
| This workspace's folder from before: its `.otterflo-sync/folder.json` names this workspace | Allowed: picks up where it stopped |
| Holding only folders named like the workspace's team folders the person can open (and never-synced names, `CLAUDE.md`, `AGENTS.md`) | Allowed: what is there merges as the mirror does (the same content is one file; different content is kept both ways) |
| Holding anything else | `folder_not_empty`: "~/Code has other files in it. Pick an empty folder, or this workspace's folder from before." |
| Another workspace's folder, or another sync's (a `.otterflo-sync` naming another workspace, or none) | `folder_taken`: "~/Code/acme is the folder of another workspace or sync on this Mac." |
| Inside or holding another workspace's folder, or a drive's | `folder_nested`: "~/Code/acme overlaps the folder of Kestrel Studio on this Mac." |
| The home folder itself, a folder holding it, or anything outside the home folder and external volumes (`/Volumes/<name>/…`) | `folder_refused`: "Pick a folder in your home folder or on an external drive." A file: "~/notes is a file. Pick a folder." |
| In iCloud Drive (`~/Library/Mobile Documents`) | `folder_synced`: "That folder is in iCloud Drive, which would sync it a second time and can break git repos." |
| In Desktop or Documents while iCloud's "Desktop & Documents Folders" is on (Finder's `FXICloudDriveDesktop`, `FXICloudDriveDocuments`) | `folder_synced`: "Your Documents folder syncs to iCloud Drive, which would sync it a second time and can break git repos. Pick a folder outside Desktop and Documents, such as ~/Code." |
| Under `~/Library/CloudStorage` (Dropbox, Google Drive, OneDrive, Box), or in a folder another sync app marks (`.dropbox`, `.dropbox.cache`) | `folder_synced`: "That folder is in Dropbox, which would sync it a second time and can break git repos." (named after the provider's folder) |
| An Otterflo drive (`~/Otterflo/<Workspace>` or its folder in `~/Library/CloudStorage`) | `folder_synced`: "That folder is an Otterflo drive. Pick a folder outside ~/Otterflo and the drives." |
| Inside a git checkout (an ancestor has `.git`), or one itself | `folder_in_repo`: "~/Code/site is a git repo: git there would see the whole workspace. Pick a folder outside it." |

- Two problems with these folders: the other sync uploads every file a second time, repos' `.git` folders and `node_modules` included, and iCloud's "Optimize Mac Storage" can evict files git needs, which corrupts repos. Folders merely beside such places (`~/Code`) are fine.
- **The error line (D23b).** A folder another app syncs (`folder_synced`, except an Otterflo drive) shows the clash as a picture, "iCloud + (the otter) = synced twice", with a short line beside it ("Documents syncs to iCloud Drive. That can break git repos."; "That folder is in Dropbox. …"), and the field turns red. The check's `clash` is `{ app, line }` (`app`: `iCloud`, `Dropbox`, `Google Drive`, `OneDrive`, `Box`, or the provider folder's name). Other refusals keep their one red sentence. When the suggested folder passes, any refusal also offers it in one click: "Use ~/Code/acme instead" (`folderPlan`'s `suggestion`).
- **The footer (D23b).** With the workspace folder picked and the drive on, the footer says "The drive turns off first. Its last changes upload." beside Keep the drive and Use this folder (not while the check fails). With "A drive in Finder" picked and the drive on, the panel is one row: "Acme Software is a drive now", its path, and Keep the drive. Cancel with Use this folder, and Cancel with Use the drive, stay as they were for a workspace not on this Mac yet.
- D18a's preview is the workspace map (`GET /v1/workspaces/:id/map?depth=10`, the person's own view): the team folders, and the folders on the way to each repo folder with their siblings, repo folders marked "git clone · <default branch>". "About 2.4 GB" is the map's `size` at `/`: the documents the person can open. Repos add their own size when cloned.

### Syncing both ways

The app runs the sync engine's mirror (`otterflo_sync::Mirror`, the crate's README) for each folder, in the app itself: no File Provider extension takes part.

- **The engine's state** and chunk cache are in `<folder>/.otterflo-sync` (never synced), with `folder.json` (`{ "version": 1, "userId", "workspaceId" }`) naming whose folder it is.
- **Passes.** A pass when files change here (FSEvents through `notify`), when the change feed says something changed in Otterflo, and every 30 seconds, exactly as the mirror runs for the demo.
- **Storage tokens** come from the account's desktop session, as for a drive: `POST /v1/workspaces/:id/storage-token` with `{ device }` (and `{ agent: "claude-code", device }` for Claude Code's edits), through `ApiCredentials`.
- **The mirror's rules apply** (`crates/otterflo-sync/README.md`, "The demo"; `src/mirror.rs`):
  - changed only in Otterflo: downloaded, moved, renamed or deleted here;
  - changed only here: uploaded, or soft-deleted in Otterflo (restorable from version history);
  - changed on both sides: "Keep both", the drive's rule: Otterflo's version stays at the path and this Mac's goes beside it as `<name> (<device>).<ext>`, in both places. The app lists these like the drive's conflicts (D15);
  - a rename here is a delete and a create, so the file starts a new history;
  - team folders are made in Otterflo: a new folder at the top of the workspace folder stays here.
- **Claude Code's edits** are labeled as on a drive: the hook's `drive-roots` lists each folder, and the app records an edit with `record_agent_edit(<folder>/.otterflo-sync, <path>, "claude-code")`. Edits inside a repo folder, or anywhere that never syncs, are neither recorded nor shown in "Changes from this Mac".
- **Pause syncing** pauses folders too: no passes until it is resumed.
- **A folder that goes away** (moved, deleted, or on a drive that isn't connected) never reads as every file deleted: without its `.otterflo-sync`, no pass runs, and the app doesn't make the folder again when it starts. D18b says "Some documents can't sync"; choosing the folder again (D18a) picks up where it stopped.

### What never syncs in a workspace folder

Everything on the drive's "Never synced" list, plus these. The engine keeps them in one place, `crates/otterflo-sync/src/folder_rules.rs`, with tests; the drive is unchanged.

| What | Rule |
|---|---|
| Repo folders | The folder at each repo mount's path, and everything in it. The storage service refuses writes there anyway (`409 repo_folder`, `contracts/github.md`, "Repo mounts"): the backstop, so a change that reaches it is a bug, shown as not synced, never retried |
| Git checkouts | Any folder holding `.git` (a folder or a file), and everything in it, mounted or not: a repo unmounted in Otterflo keeps its clone here, and nothing in it uploads. `.git`, `.hg` and `.svn` themselves |
| Generated folders, anywhere | `node_modules`, `.next`, `.nuxt`, `.svelte-kit`, `.turbo`, `.parcel-cache`, `.cache`, `__pycache__`, `.venv`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache`, `.tox`, `.gradle`, `.terraform`, `.dart_tool`, `.build`, `DerivedData`, `.expo`, `.angular` (exact names) |
| Build output, beside its project file | `target` beside `Cargo.toml` or `pom.xml`; `dist` and `build` beside `package.json`, `pyproject.toml` or `setup.py`; `build` beside `build.gradle`, `build.gradle.kts` or `CMakeLists.txt`; `out` and `coverage` beside `package.json`. A `dist` folder of documents with no project file beside it syncs |
| Virtual environments | Any folder holding `pyvenv.cfg`, whatever its name |
| What a `.gitignore` covers | Every `.gitignore` in a synced folder applies to that folder and below, as git reads it: patterns, `!` to re-include, a leading or middle `/` to anchor, a trailing `/` for folders only, case-insensitive as on a Mac. A deeper file wins over a shallower one; nothing comes back from inside an ignored folder. A `.gitignore` at the folder's root is this Mac's own (root files never sync) |
| Team folders left out on this Mac | D18b's "Left out on this Mac", with **Add** to bring one back; leaving one out is its row's menu ("Leaving a team folder out"). A team folder being left out still syncs until its changes here have uploaded |
| The folder's root | Everything but the team folders, as in the mirror: the generated `CLAUDE.md`, `AGENTS.md` and `.otterflo/` among them |

- **Both ways.** What never syncs is never uploaded from here and never downloaded here: a `node_modules` someone uploaded from the web stays in Otterflo.
- **Something synced that becomes covered** (a new `.gitignore` line) stops syncing and stays as it is on both sides. Something moved in Otterflo into a place that never syncs leaves this folder, as if deleted there, unless it changed here.
- **`.gitignore` files are read from this Mac's copy.** One that arrives from Otterflo is downloaded first in its pass, so it applies to what comes with it.

### Repo folders

The app lists the workspace's repo mounts with `GET /v1/workspaces/:id/plugins/repos` (the person's session; only mounts whose folder they can read) when the folder starts, every 5 minutes, and when D18b opens. A server without GitHub (`503`) has none.

- **Cloning.** The app runs the person's own `git`, found on the login shell's `PATH` as `claude` is:
  1. It picks the address their git can reach: `git ls-remote git@github.com:<owner>/<name>.git HEAD`, else `https://github.com/<owner>/<name>.git`.
  2. It runs `git clone --progress <address> <folder>/.otterflo-sync/clones/<mount id>`, then moves the finished clone to the repo's path, so a half-made clone never sits there. The branch is the repo's default.
  3. One clone at a time per folder, in the order of the mounts' paths.
- **Credentials are the person's.** Git runs with `GIT_TERMINAL_PROMPT=0`, no terminal and no input, so it never asks: it uses their SSH keys, ssh-agent or credential helper as their terminal would. The app never reads, stores, passes or configures git credentials, and runs nothing but `git ls-remote`, `clone`, `status`, `fetch` and `pull` (fast-forward only).
- **The path must be free.** Missing, or an empty folder (never-synced names don't count): cloned. Already a checkout whose `origin` is that repo on GitHub: used as it is. Anything else: `blocked`, "~/Code/acme/Development/web isn't empty. Move what's there, then try again."
- **State** (D18b's "On this Mac"), from `git status --porcelain=v2 --branch` every 2 minutes and when D18b asks, and `git fetch --quiet` every 10 minutes and when D18b opens (at most once a minute):

| `state` | Shown | When |
|---|---|---|
| `waiting` | "Waiting to clone" | Another repo is cloning first |
| `cloning` | "Cloning" and a bar (`progress`, 0 to 1, from git's "Receiving objects") | |
| `changes` | "4 changed files, yours" | Files changed here and not committed (staged, unstaged, new or unmerged): `changed` |
| `behind` | "2 new commits on GitHub" and **Pull** | Commits on GitHub not here, with nothing changed here |
| `ahead` | "3 commits to push", with an up arrow (D24b) | Commits here not pushed, nothing else |
| `upToDate` | "Up to date" | |
| `blocked` | "Folder isn't empty", **Show in Finder** (the repo's path) and **Try again** (D24b); the sentence in `message` is its tooltip | The path isn't free |
| `failed` | Git's last line, and **Try again** | Git failed (its last line, without any address that holds a password) |

  `branch` is the checkout's branch ("git · alex/rate-limits"), or its short commit when detached.
- **Pull** runs `git pull --ff-only`. When it can't fast-forward, it fails with git's message, and the person pulls in Terminal.
- **The sync never enters a repo folder**, either way, so Otterflo never writes inside one. A repo unmounted in Otterflo leaves its clone in place ("What never syncs in a workspace folder").

### The workspace map (`CLAUDE.md`, `AGENTS.md`)

**Proposed 2026-11-28 (`contracts/agents-anywhere.md`, "The generated files"):** Otterflo owns the root's generated files, read only on disk and locked; `AGENTS.md` is compiled by the API (Your access, the instruction layers, the map) and changes only through Otterflo; a drive gets them too; the person's own root files move to `.otterflo/your-files/` on upgrade. That replaces "The person's own files win" below once built.

The folder's root gets the workspace map (`contracts/workspace-map.md`), so Claude Code and other agents started there know the layout, the way a run's sandbox does ("Coding agents"):

- **What.** A short note on how the folder works (documents sync, repos are git's, what never syncs), then `GET /v1/workspaces/:id/map?format=markdown` with the person's session: the map as they can open it.
- **When.** When the folder starts, after a pass that made, moved or removed folders, when the repo mounts change, and every 30 minutes; at most once a minute. A file is rewritten only when its text changes.
- **Never synced back.** The files are at the folder's root, where nothing syncs, and each starts with `<!-- Generated by Otterflo for this folder. It is never saved to the workspace. -->`.
- **The person's own files win.** A root `AGENTS.md` or `CLAUDE.md` without that first line is the person's: the app never changes or removes it. Unlike a run's sandbox, nothing is added to it:

| At the folder's root (names compare without case) | `AGENTS.md` | `CLAUDE.md` | `.otterflo/MAP.md` |
|---|---|---|---|
| Neither of the person's own | Generated: the note and the map | Generated: `@AGENTS.md` | Not written |
| The person's own `AGENTS.md` or `CLAUDE.md`, or both | Theirs; or, when they have none, generated: read `CLAUDE.md` and `.otterflo/MAP.md` | Theirs; or, when they have none, generated: `@AGENTS.md` and `@.otterflo/MAP.md` | Generated: the note and the map |

- Turning the folder off removes the generated files (only those still starting with the marker).

### The folder's page (D18b)

Settings › This Mac › Drives › the workspace (`/w/<slug>/settings/this-mac/drives/<userId>.<workspaceId>`), which shows D18a until the workspace is a folder: the folder (Show in Finder, Open in Terminal), then the tree on this Mac: each team folder, and under a team folder with repos, its folders on the way to them, with who keeps each one ("Otterflo sync" or "git · <branch>") and its state. Team folders show "Up to date", "Syncing N files" (files changed here that no pass has finished), "N changes upload first" while being left out, or "Left out on this Mac" with **Add**. A folder that is itself a git checkout of the person's own is git's, not faded: "git · your own clone" and "Not synced: git keeps it" (D24b; row state `checkout`).

- **Getting there (D20b).** D17's column is "Sync". A folder's row says "Workspace folder · syncs both ways" under its name and shows its path in the Files column; a workspace that is neither says "Not on this Mac". The row menu (250 wide, one line an item) has "Use a workspace folder…" (D18a), or "Workspace folder" for a folder (D18b), Show in Finder, Remove Claude Code connection, and "Stop syncing this folder" with an unlink icon. The switch turned off, or that item, asks first (D21, "Turning the folder off").
- **This Mac (D22b).** Settings › This Mac's card for a folder has the folder page's header: the folder as Finder draws it, its path, "Workspace folder · all files synced · 2.4 GB", Pause syncing and Show in Finder. Under it, a strip: each team folder's square (left-out ones faded), "3 team folders · 1 left out", then "3 repos · 1 to pull" (or "… can't clone", "… still copying", "… to push", the first that applies), and "The tree on this Mac ›" to D18b. The Claude Code card says "Connected to this folder".
- **The status bar** shows a folder like a drive: "All files synced · ~/Code/acme". **The menu bar extra** (D25) shows a folder with a folder glyph and its path ("Acme Software ~/Code/acme"), with Open folder and Open in Claude Code.

### Leaving a team folder out (D26–D28)

**Status: built 2026-11-28 (stream DX).** Any team folder can be left out on this Mac, General included. It stays in Otterflo, and the person can add it back anytime.

- **Where (D26).** A team folder's row in D18b has a "…" menu (on hover): Show in Finder, Open in Terminal, then "Leave out on this Mac…", with "It stays in Otterflo. Add it back anytime." under it. Rows left out have **Add** instead; a team folder that is the person's own git checkout has no menu.
- **The confirm (D27).** "Leave Marketing out on this Mac?", with a picture: the team folder and its neighbors in the folder here (Marketing dashed and struck through) and in Otterflo (Marketing kept). Then: "3 changes upload first / Then Marketing stops syncing here" (only when changes wait), "Its files here stay as they are / Nothing new comes down, nothing goes up", and "Nothing changes in Otterflo / Add it back anytime to catch up". Last, unticked, "Also move its files here to the Trash · 1.2 GB" (the team folder's bytes here, once counted), offered only when neither a repo folder nor a git checkout is inside; ticked, the second line says "Its files here go to the Trash / Once its changes have uploaded". Cancel (Esc), Leave out (⌘↵).
- **Changes upload first.** Leaving one out never strands a change. The team folder is *leaving* (the sync engine's `FolderRules::leaving`, kept in `folders.json` so it carries on after a restart or a pause): it keeps syncing both ways, and the first pass that ends with no error in it and nothing in it here waiting to upload (a file or folder Otterflo doesn't have, a file changed since it synced, or one gone here that Otterflo still has) leaves it out. A change that can't upload (offline, an error, a file it can't read) keeps it syncing, and the row says "3 changes upload first" until it can. Left out, the engine forgets what it had synced there, so its files stay as they are on both sides: a file deleted here later stays in Otterflo.
- **The Trash.** Ticked, once the folder is left out, the app moves its folder here to the person's Trash (Finder's Move to Trash: they can put it back), unless a git checkout is inside by then; then the files stay. Nothing in Otterflo changes either way.
- **The result (D28).** The row reads "Left out on this Mac · Add", highlighted while a toast says "Marketing is left out on this Mac", with "3 changes uploaded first" when there were some, and **Undo**.
- **Adding it back** (Add, Undo) works while it is leaving or once it is left out: it syncs again, what Otterflo has comes down, and what was made here meanwhile merges as the mirror does (the same content is one file; different content is kept both ways).
- **Canceling** (built 2026-11-28, stream PINT, without a board): while a team folder is leaving, for instance stuck because its changes can't upload, its row says "3 changes upload first" with **Cancel**, and its menu has **Keep it on this Mac** ("It keeps syncing here, as before.") in place of Leave out. Either is `setLeftOut(…, false)`, as Add: the folder stays and keeps syncing (its changes keep trying to upload), with a toast "Marketing stays on this Mac". No toast says it was left out.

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

The app works with the Claude Code installed on the Mac. It never installs, changes or signs in to it. For a run the person sends to this Mac, it starts it through Claude Code's ACP adapter ("Run my tasks on this Mac"), which the app installs, pinned, into a folder of its own when the person presses Install ("Installing the adapter"; decided 2026-11-28). Claude Code itself is never installed, bundled or shipped by Otterflo.

- **Finding it.** The app looks for `claude` on the login shell's `PATH` and in the usual install places, and shows the version from `claude --version`. Not found shows "Get Claude Code", which links to Anthropic's install page.
- **Its sign-in, as Claude Code reports it.** For "Runs with: Your Claude Code · Max plan" (D19, W119), the app runs `claude auth status` and keeps only what it prints about the account: `authMethod`, the email and the plan (`subscriptionType`). Never a token, a key or a credential file. A Claude Code without the command, or signed out, shows no plan.
- **Connecting a drive** (or a workspace folder: everything here works the same in the folder's root). Proposed 2026-11-28: Connect becomes a switch per agent that writes a secret-free pointer file at the root and signs the agent in with OAuth, with no key (`contracts/agents-anywhere.md`, "Connect, per agent"). Today, Connect does three things:
  1. It creates a workspace API key named "Claude Code on <device>", using the account's session token and the API keys endpoint (`contracts/product-api.md`, "API keys").
  2. In the drive's folder, it runs `claude mcp add --scope local --transport http otterflo-<workspace slug> <API_URL>/mcp --header "Authorization: Bearer <key>"`. That puts the connection in Claude Code's own per-machine settings for that folder, never in a synced file.
  3. It keeps the key's id, so Remove can delete the key and run `claude mcp remove`.
- **Opening.** "Open in Claude Code" opens the person's chosen app in the drive's folder, or at a workspace folder's root, where the generated `CLAUDE.md` gives Claude Code the workspace map:
  - **Terminal or iTerm:** a new window that runs `claude` there.
  - **VS Code or Cursor:** opens the folder (`code` or `cursor`), where the person starts Claude Code themselves.
- **Labeling Claude Code's edits.** With the person's OK when they connect (on by default), the app adds a `PostToolUse` hook for Claude Code's file tools (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`) to the person's own `~/.claude/settings.json`. The hook runs a small helper inside the app bundle, `otterflo-hook`. The helper reads the tool's input and tells the app, over a local socket, which file Claude Code changed. It ignores paths outside Otterflo drives, and it never blocks Claude Code: it exits 0 at once, even if the app isn't running. The engine commits the next change to that file within 2 minutes with a storage token labeled for Claude Code ("Agent and device labels"), so Otterflo shows it as "Claude Code on Alex's Mac", with Keep and Rewind.
  - **The helper** is `Contents/Helpers/otterflo-hook` (its own crate, `apps/desktop/hook`), and the hook's command is that path, quoted, then `|| true`. When the app moves, it updates the entry on its next start. Adding or removing the entry parses the file, changes only the app's own entry (a command naming `otterflo-hook`), keeps everything else as it was, and copies the file to `settings.json.otterflo-backup-<time>` first. A file that isn't JSON the app understands is left alone. The entry goes when the last drive is disconnected. `CLAUDE_CONFIG_DIR` moves the file, as it does for Claude Code.
  - **The socket** is `~/Library/Application Support/Otterflo/hook.sock` (0600, in a 0700 folder), not the App Group container, so the helper, which has no entitlements, reaches it without a prompt. Beside it, `drive-roots` lists the drives' folders, one a line, each `~/Otterflo` link and the folder it points to, and each workspace folder. The helper sends one JSON line, `{ "path", "tool", "session" }`, for a file inside one of them, and nothing else.
  - **The labels** the engine reads are `agent-edits.json` in the App Group container: `[{ "domainId", "path", "agent": "claude-code", "at" }]`, the edits of the last 2 minutes, `path` inside the drive, `at` in Unix seconds.

## Codex

**Status: built 2026-11-28 (stream MX; the founder: "codex yes").** The app works with the Codex CLI installed on the Mac, which the person signed in to themselves (`codex login`, or the Codex app). It never installs, changes, signs in to or signs out of it, and never reads its login. For a run the person sends to this Mac, it starts it through the Codex ACP adapter, `codex-acp` ("Run my tasks on this Mac"), which the app installs, pinned, into a folder of its own when the person presses Install ("Installing the adapter"). Codex itself is never installed, bundled or shipped by Otterflo. "Sign in with ChatGPT" (Otterflo holding the person's ChatGPT tokens) isn't built.

- **Finding it.** `codex` on the login shell's `PATH`, then `/opt/homebrew/bin`, `/usr/local/bin`, `~/.npm-global/bin`, `~/.local/bin`, `~/.bun/bin`, `~/.volta/bin`, and the Codex app's own (`/Applications/Codex.app/Contents/Resources/codex`). The version is from `codex --version` ("codex-cli 0.171.0" is `0.171.0`). Not found, the card says nothing of Codex.
- **Its sign-in and limits, as Codex reports them (the account probe).** The app starts the person's own `codex app-server` for a moment, in an empty folder of its own and with a run's environment ("A run on this Mac"), and sends `initialize` (`clientInfo: { name: "otterflo-desktop", title: "Otterflo", version }`), `initialized`, `account/read { refreshToken: false }` and `account/rateLimits/read`; then it ends the app-server and its process group. At most 20 seconds.
  - **What it keeps:** from `account/read`, `account.type` (`chatgpt` or `apiKey`), `email` and `planType`; from the limits, each window's `usedPercent`, `windowDurationMins` and `resetsAt`, and the snapshot's `rateLimitReachedType`. Nothing else, and never a token: the app never reads `$CODEX_HOME/auth.json` (`~/.codex/auth.json`) or the Keychain item `Codex Auth`, and never calls `getAuthStatus`, `account/login/*`, `account/logout` or `account/chatgptAuthTokens/*`. Codex asks OpenAI itself; Otterflo never calls OpenAI with the person's login.
  - **When:** every 5 minutes while Run my tasks on this Mac is on, when D19's card opens (at most once a minute), and right after a run hits a limit. Otherwise only the paths and the version are looked up.
  - **Plans by name:** `free` Free, `go` Go, `plus` Plus, `pro`, `prolite` and `promax` Pro, `team`, `business` and `self_serve_business_…` Business, `enterprise`, `ent26` and `enterprise_…` Enterprise, `edu…` Edu; any other in words ("sci_plus" is "Sci Plus"), at most 40 characters. `account.type: "apiKey"` is "OpenAI API key": the person's own key in their own Codex, never the workspace's.
  - **Measured 2026-11-28** (codex-cli 0.153.4, the Codex app's, with an empty temporary `CODEX_HOME`, so no login could be found): `initialize` answered in about 240 ms, `account/read` and `account/rateLimits/read` a few milliseconds later. Signed out, `account/read` is `{ account: null, requiresOpenaiAuth: true }` and `account/rateLimits/read` is the error `-32600` "codex account authentication required to read rate limits". The app-server exits as soon as its input closes but leaves its start-up work running in its process group (`git ls-remote https://github.com/openai/plugins.git HEAD`, `xcodebuild -find git`), so the probe always ends the group.

## Agent and device labels

- `POST /v1/workspaces/:id/storage-token` takes an optional body `{ agent?: "claude-code" | "codex", device?: string }`, accepted only for a session made by desktop sign-in. A browser session, an API key or a run that sends either answers `400` `invalid`; no body, or `{}`, works for everyone as before.
  - `agent` puts `act: { type: "agent", id: "claude-code", name: "Claude Code" }` in the token, or `act: { type: "agent", id: "codex", name: "Codex" }` for `codex` (added 2026-11-28, for a Codex run on this Mac). Any other value answers `400`.
  - `device` adds a new claim, `dev` (`contracts/access-token.md`, "Devices"): the device name, trimmed, 1 to 64 characters, with the same rules as the sign-in link's (`400` otherwise).
- The storage service records `dev` on versions and change events (`by.device`, and `device` in `Author`; `null` without one). The web app shows "Claude Code on <device>" (or "Codex on <device>") for a version with both, and "<person> on <device>" for one with only the device.
- A label is only a label: it never grants anything. The token's roots are the person's, as without one. Versions labeled with an agent count as an agent's changes for Keep and Rewind (`contracts/product-api.md`, "File reviews").

## Run my tasks on this Mac

**Status: built 2026-11-27 (stream RM), boards D19 (this page) and W119 (the web's picker), approved 2026-11-27. More than one agent, Codex the second, built 2026-11-28 (stream MX).** A person can start a task or a chat run that runs **on their own Mac, with their own signed-in agent** on their own plan, in the workspace on this Mac: its workspace folder ("Workspace folder") or its drive. The agents a Mac runs are **Claude Code** (on the person's Claude plan) and **Codex** (on their ChatGPT plan), each the person's own and each through its ACP adapter; the app reports the ones it finds ready. The API side is `contracts/remote-runners.md`, "A person's Mac".

**The rule:** only tasks and chats the person starts themselves, and sends to this Mac, run here. Never a routine, never a run someone else starts, never a run for a teammate: the API refuses those (`403`), and the app takes only what its token is sent. Otterflo never touches the person's Claude or ChatGPT login or tokens: the app starts their own unmodified `claude` or `codex`, which talks to Anthropic or OpenAI directly. There is no account pooling and no switching between accounts: each agent runs as whatever its own CLI is signed in to on this Mac.

**One more agent** (Antigravity is next, `research_notes`' brief) is a harness id, an entry in the app's list of Mac agents (`src/mac_runs/agents.rs`: its CLI, adapter, command, sign-in and limit words), a model provider in the API's list (`MAC_AGENTS`, `apps/api/src/runners/lib/runner-types.ts`), optionally "chats only", and a row on D19's card; the heartbeat, the start checks and the card take it as they are. The same rules hold for a person's cloud machine (decided 2026-11-28, not built: `contracts/agent-runs.md`, "A person's cloud machine"), which uses this page's environment for Claude Code and its plan limits.

### The switch (D19)

Settings › This Mac › Overview, for the workspace the page is about, under the sync card: "Run my tasks on this Mac" (New), with its switch. Below it, while on: "Who can send work here: Only you", "Runs with: Your Claude Code · <plan> plan" (one line per agent ready here: "Your Codex · Plus plan" below it) and "If this Mac sleeps" (Ask me to finish in the cloud, or Wait for this Mac). Then "Runs Otterflo starts" (routines, teammates' requests and anything sent to Otterflo cloud use the workspace's API key, never your Claude Code or Codex) and the existing "Run agents on this Mac" row, which stays the workspace runner (Settings › Runners), with the workspace's keys, in sandboxes.

- **Turning it on** needs the workspace on this Mac (a drive or a workspace folder: `not_a_drive` otherwise) and at least one agent ready: its CLI found (none: `agent_not_found`, "Neither Claude Code nor Codex is installed on this Mac."; apps before 2026-11-28 answered `claude_not_found`) and its ACP adapter found (a CLI found without its adapter: `adapter_not_found`; the card offers Install, "Installing the adapter"). An agent set up later is reported by the next heartbeat; nothing needs turning on again. The app then makes a Mac for this account and workspace, `POST /v1/workspaces/:id/runners/mine` `{ name: <device name> }`, with the account's desktop session, keeps the token in the Keychain (service `com.otterflo.desktop.runner`, account `<userId>.<workspaceId>`, the same access group as sessions), and starts its channel. Its record (runner id, name, `whenAway`) is in `mac-runs.json` in the app's data folder; never the token.
- **Turning it off** ends the runs going on here (Claude Code stops), calls `DELETE /v1/runners/:id`, which ends them in Otterflo ("Run my tasks on this Mac was turned off on <name>, so this run ended."), and forgets the token. When the API can't be told (offline, or the session ended), the app ends them itself with the same sentence. Signing out of the account, or turning the workspace's drive or folder off, turns it off the same way. A token the API refuses (`401`: turned off elsewhere, or the person left the workspace) turns it off here too, saying so.
- **If this Mac sleeps** is `PATCH /v1/runners/:id { whenAway: "ask" | "wait" }`.
- The switch is per account and workspace, so each signed-in account's workspace on this Mac has its own Mac token. One app runs at most 2 runs at once, all its tokens together; the work poll asks without runs (`runs=0`) when it is full.
- **The card's additions (built 2026-11-28, stream MC; in code without a board, the founder's decision the same day, matching the card's design; screenshots MC1 to MC7 for review):**
  - **Install**, a row under the title while Claude Code is found and its adapter isn't: "Claude Code's ACP adapter isn't installed" (or "needs an update", when the app's folder has another version's copy), "Runs here go through it. Otterflo installs version 0.109.1 from npm; your own Claude Code does the work.", and **Install** (**Update**). While it installs: "Installing version 0.109.1 from npm…" and a busy button, the switch held. A failure shows on the card's alert line with **Try again**. A refused turn-on (`adapter_not_found`) says nothing more there: the row says it.
  - **Your Claude plan**, while on: one line per window the adapter reported in a run here, "Session 62% · resets 3:40 PM", "Weekly 31% · resets Tue 9:00 AM" (`five_hour` is "Session"; `seven_day` "Weekly"; `seven_day_opus` and `seven_day_sonnet` "Weekly · Opus" and "Weekly · Sonnet"), in the warning color once its `status` is `rejected`, without the percent when the adapter sent none. Each line goes when its window resets; nothing shows before a run reports one ("Plan limits").
- **The card with more than one agent (built 2026-11-28, stream MX; in code, matching the card, screenshots MX1 to MX8 for review):**
  - The description names the agents found: "Tasks you start can run here with your own Claude Code or Codex. Pick “Alex’s MacBook Pro” when you start one."
  - **Install** is one row per agent whose CLI is found and whose adapter isn't, in the agents' order (Claude Code, then Codex), each with its own words: "Codex's ACP adapter isn't installed", "Runs here go through it. Otterflo installs version 2.9.0 from npm; your own Codex does the work."
  - **Runs with** lists each agent ready here, with its mark: "Your Claude Code · Max plan", "Your Codex · Plus plan" (or "Your Codex · OpenAI API key"). An agent whose CLI is older than its adapter expects says so in gray under it: "Codex 0.153.4 is older than 0.171.0, which its adapter is built for. Update Codex if runs fail."
  - **Your ChatGPT plan**, while on: Codex's windows from the account probe, "Session 62% · resets 3:40 PM", "Weekly 31% · resets Tue 9:00 AM" (a window of a day or less is "Session", of a week "Weekly", of 28 days or more "Monthly"), shown before any run, in the warning color at 100% or when Codex says a limit was reached.

### Why the app talks to the API itself

The app makes the runner's calls itself instead of embedding or launching `otterflo-runner remote`. A run on a Mac has no sandbox, no model proxy, no budgets, no save-back and no data sources, which is most of what the runner's remote mode is, and that mode needs Docker. What is left is a handful of HTTPS calls (heartbeat, work poll, claim, context, events, approval expiry) and one ACP client: about as much code as a launcher would need to set up, watch and update a second program, without bundling a binary that links Docker, Redis and Postgres clients into the app, or a second cargo workspace into its build. The MCP relay needs no code here: Claude Code calls `/v1/runner/mcp` itself.

### The channel

The same calls as a remote runner (`contracts/remote-runners.md`, "The channel" and "A run on a remote runner"), with the Mac's token and each run's lease:

- **Heartbeat** every 15 seconds: `{ version: <app version>, agents: [...], models: [], sandbox: false, sources: [], runs: <its runs>, accounts: { "<harness>": { version, plan, email, method } }, claudeCode: { version, plan, email } }`. `agents` lists each agent whose CLI and adapter are both found (`claude-code`, `codex`), else `[]`; `accounts` has an entry for each of those, as its CLI reports it (`method`: Claude Code's `authMethod`, Codex's `account.type`); `claudeCode` repeats `accounts["claude-code"]` for an API from before 2026-11-28 (deprecated).
- **The work poll** waits 25 seconds; `runs=0` when the app is full. A `run` item is claimed, then its context read with the lease. `control` items stop a run, or answer one of its approval cards (`resume`). `hold` and `release` change nothing on a Mac: there is no clock to stop.
- **Events** are numbered from 1 (`seq`), sent in order, and sent again with the same numbers when an answer didn't come ("Event numbers").
- A network error backs off (1 second, doubling to 30) and tries again. A `429` waits for the next minute.

### A run on this Mac

1. **The folder.** The workspace on this Mac: its workspace folder, or its drive's folder (`~/Otterflo/<Workspace>`). A task run works in its folder there (`<root><context.folder>`), a chat run at the root. The folder must exist and stay inside the root once symbolic links are resolved; otherwise the run fails: "The folder /Development/web isn't on Alex's Mac yet. Wait for it to sync, then start the run again." A drive's online-only files download as Claude Code opens them.
2. **Claude Code.** The app starts Claude Code's ACP adapter, `claude-agent-acp`, found on the login shell's `PATH` as `claude` is (or beside `claude`), else the one Install put in the app's folder ("Installing the adapter"), with `CLAUDE_CODE_EXECUTABLE` set to the `claude` the app found, so the adapter runs the person's own installed Claude Code and never one of its own. It runs in the run's folder, with the person's own environment and the login shell's `PATH`, and **nothing added but `CLAUDE_CODE_ENTRYPOINT=otterflo`** (decided 2026-11-28), which tells Anthropic which app started the session: no API key, no base URL, no model, no settings file. Claude Code signs in as it always does on this Mac, with the person's own plan, and calls Anthropic itself. Debug builds only: `OTTERFLO_CLAUDE_ACP=<program>` starts that program instead (the live check's scripted agent, "Tests").
   - **Without a parent session.** The variables a parent Claude Code session exports are taken out of the adapter's environment first: `CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_HOST_SESSION_ID`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_SESSION_ATTENDED`, `CLAUDE_CODE_MESSAGING_SOCKET`, `CLAUDE_CODE_MESSAGING_TOKEN`, `CLAUDE_CODE_EXECPATH`, `CLAUDE_CODE_DESKTOP_APP_VERSION`, `CLAUDE_EFFORT`, `CLAUDE_PID` and `CLAUDE_AGENT_SDK_VERSION`, and (since 2026-11-28) a parent Codex session's, below. When the app (or `pnpm tauri dev`) starts from inside a Claude Code or Codex session, the `claude` it runs would otherwise join that session or run its commands as that session's. Taking them out adds nothing.
   - **The entrypoint reaches `claude`.** `claude-agent-acp` (read in 0.109.1, the pinned version, and 0.113.0) hands Claude Code its own environment as it is (`{ ...process.env, … }`, adding only `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS` and `CLAUDE_CODE_STARTUP_FAILURE_RESULTS`), and the Agent SDK (0.3.330) sets `CLAUDE_CODE_ENTRYPOINT=sdk-ts`, and `CLAUDE_AGENT_SDK_VERSION`, only when they are unset. Checked on 2026-11-28 by running the pinned adapter against a stand-in `claude`: it was started with `CLAUDE_CODE_ENTRYPOINT=otterflo`, for the session and for the `claude auth status --json` the adapter runs itself. An organization's managed settings (`env`, which the adapter applies first) can still set it.
   - **Codex** (the run's agent is `codex`). The app starts Codex's ACP adapter, `codex-acp`, found on the login shell's `PATH`, else beside `codex`, else the one Install put in the app's folder, with `CODEX_PATH` set to the `codex` the app found, so the adapter runs the person's own Codex (`codex app-server`) and never the copy its npm package names. It runs in the run's folder with the person's own environment and the login shell's `PATH`, and **nothing added**: no API key, no `CODEX_CONFIG`, no `MODEL_PROVIDER`, no `-c` overrides, no `INITIAL_AGENT_MODE`, no `DEFAULT_AUTH_REQUEST`, and the app never sends ACP `authenticate`. Codex signs in as it always does on this Mac and calls OpenAI itself. Debug builds only: `OTTERFLO_CODEX_ACP=<program>` starts that program instead.
     - **Taken out of its environment first:** what a parent Codex session exports (`CODEX_SESSION_ID`, `CODEX_THREAD_ID`, `CODEX_TOOL_CALL_ID`, `CODEX_SANDBOX`, `CODEX_SANDBOX_NETWORK_DISABLED`, `CODEX_EXEC_SERVER_NOISE_AUTH_TOKEN`, `CODEX_INTERNAL_ORIGINATOR_OVERRIDE`), so the app (or `pnpm tauri dev`) started from inside Codex never joins that session or speaks as another originator; a parent Claude Code session's (above); and the key variables (`CODEX_API_KEY`, `OPENAI_API_KEY`, `CODEX_ACCESS_TOKEN`), so a key in the app's own environment never reaches Codex and never stands in for the person's sign-in. The account probe's app-server starts with the same environment. Taking them out adds nothing.
     - **Who started it.** `codex-acp` (read in 2.9.0, the pinned version) passes the ACP `clientInfo` on to the app-server's `initialize` (`CodexAcpClient.initialize`), and Codex takes its originator from `clientInfo.name`: OpenAI sees `otterflo-desktop`, title `Otterflo`. Codex has no entrypoint variable for clients: `CODEX_INTERNAL_ORIGINATOR_OVERRIDE` is internal to Codex, and the app never sets it.
     - **What the adapter does on its own** (2.9.0): when a session can't start with an error that says to log out or names cloud requirements (a refresh token already used; a workspace's requirements), it signs the person out of their own Codex (`account/logout`) and says "You have been logged out. Please try again." Otterflo can't turn that off without changing the adapter; the run fails with those words, and the person runs `codex login` again, as they would have to anyway.
3. **ACP.** `initialize` (protocol 1, no file system or terminal capabilities: the agent works on the real files itself), `session/new` with the folder as `cwd` and one MCP server, Otterflo's for this run: `{ type: "http", name: "otterflo", url: <context.mcp.url>, headers: [Authorization: Bearer <run token>, Otterflo-Run-Lease: <lease>] }`, then the mode, then `session/prompt` with the run's instruction, as the runner sends a coding agent's (the chat's history isn't sent; the agent reads what it needs through the MCP server). A mode option (`configOptions`, its options flat or in groups) is used when the adapter offers one, else `session/set_mode`; an adapter without the mode runs in its own.
   - **Claude Code's mode** is `default` (Claude Code asks before edits and commands).
   - **Codex's mode** comes from the run's rules, as the runner's `codex_mode` picks it: `workspace-write` when shell, edit and web fetch are all Allowed, else `read-only` (Codex asks before edits, network access and commands that need more than reading). `codex-acp`'s own default, `agent` ("Auto review"), is never kept. Its modes in 2.9.0: `read-only`, `workspace-write`, `agent`, `agent-full-access`, and `permission-profile:<id>` for each of the person's permission profiles.
   - **Codex's prompt** is the run's text as it is, except that text whose first character (after spaces) is `/` goes in a second text block, after one that holds only a line break (`codex-acp` reads a command only from the first block, trimmed), so it is never read as one of the adapter's commands (`/logout` would sign the person out; `/review`, `/compact`, `/status` and the rest would run instead of the task).
4. **Events.** `run.started` first; Claude Code's text as `message.delta`, and `message.completed` before each approval and at the end; each tool call as `step.started` and `step.finished` (`ok`, `error` or `denied`), its title as Claude Code gives it.
5. **Permissions** follow the run's `rules`, as the runner applies them (`contracts/agent-runs.md`, "Rule keys": `execute` is `shell`; `edit`, `delete` and `move` are `edit`; `read` and `search` are `read`; `fetch` is `webfetch`; Otterflo's own MCP tools are Allowed here, because the MCP server applies the run's rules to them):
   - **Allowed:** allowed once, with no card. **Off:** rejected, with no card.
   - **Ask:** an approval card (`approval.requested`, an id of the app's own) for the person, in the web and in this app's window, the Inbox included. Their answer comes back as a `resume` control item. Always allow answers this ask and later asks for the same tool in this run. Nobody answering within `approvalTimeoutSeconds` expires it (`POST /v1/runner/runs/:runId/approvals/:id/expire`), and the app uses the decision that call returns; an expired or denied ask is rejected, and Claude Code hears why in the next prompt, as on the runner.
   - What the person's own Claude Code settings allow never reaches the app: Claude Code runs it without asking, the same as when they run `claude` themselves. The same holds for Codex's own rules and its sandbox: what `read-only` lets Codex run (commands that only read, inside Codex's sandbox) runs without a card, as on the runner (`docs/specs/coding-harness-spike.md`).
   - **Codex's asks** (`codex-acp` 2.9.0, for a client without its own elicitation): a command is `kind: "execute"`, `rawInput: { command, cwd }`, titled with the command; network access for a command is the same with `rawInput.url`, titled "https network access to <host>"; a file change is `kind: "edit"` with the files in `locations` (its diffs came with the step); an MCP tool's call is `kind: "execute"`, titled `mcp.<server>.<tool>` with `rawInput: { server, tool, arguments }`, and its approval names the same call (or, standalone, "MCP tool call approval" with `rawInput.serverName`). Options are `allow_once`, `allow_always` and `reject_once` (and `reject_always` for a blocked host). The app reads an MCP call by its `server` and `tool` (Otterflo's own is Allowed), and answers every ask with `allow_once` or `reject_once`, so nothing is remembered in the person's Codex.
6. **Edits** sync as the person's own Claude Code's edits do: each file the agent's tool calls report changing (ACP `locations` and diffs) is recorded as the hook records an edit ("Labeling Claude Code's edits"), with the agent, so the sync uploads it labeled "Claude Code on <device>" or "Codex on <device>", with Keep and Rewind. Codex reports a file change as one tool call (`kind: "edit"`, "Editing files") whose `content` holds a diff per file with its absolute `path`. Edits inside a repo folder, or anywhere that never syncs, stay git's, as for the hook. `changedFiles` lists the workspace paths of the files it recorded.
7. **Stopping.** A `stop` control item sends `session/cancel`; the run ends with `run.finished`, status `stopped`.
8. **The end.** `run.finished` with `status`, `summary` (the agent's last message, cut to 2,000 characters, or "Claude Code finished." / "Codex finished."), `usage`, `changedFiles` and `conflicts: []`; or `run.failed` with the reason (the adapter didn't start, exited, the agent said it can't sign in: "Claude Code on Alex's Mac isn't signed in. Run claude there and sign in, then start the run again.", "Codex on Alex's MacBook Pro isn't signed in. Run codex login there, then start the run again.", or the plan's limit ran out: "Your Claude plan's 5-hour limit ran out on Alex's MacBook Pro. It resets at 3:40 PM.", "Your ChatGPT plan's weekly limit ran out on Alex's MacBook Pro. It resets on Tuesday at 9:00 AM.", "Plan limits"). Any other error of the adapter's says its `data.details` too ("Internal error: Claude Code process exited with code 1"). Then the adapter is ended, with its process group.
9. **Usage.** When the prompt's answer reports tokens (ACP `usage`; Codex's `usage: { totalTokens, inputTokens, cachedReadTokens, cachedWriteTokens, outputTokens, thoughtTokens }`, the same counts in `_meta.quota.token_count`), the run's usage gets the input and output tokens, with `costCents: 0` (the API stores 0 whatever is sent): it is the person's plan. Otherwise the usage is zeros. Codex's `usage_update` (`{ used, size }`) is its context window, not usage, and isn't read.

- **No sandbox of Otterflo's.** A run on a Mac has none. It is the person's own agent on their own machine, with their files, their tools, their git and their network, exactly as when they run `claude` or `codex` themselves in that folder (Codex keeps its own sandbox, as it does in a terminal). Otterflo's rules decide what the agent asks about, and its MCP server applies the run's rules to Otterflo's tools; nothing else is held back.
- **What else the agent has.** The person's own Claude Code or Codex settings, hooks and MCP servers apply as they always do, the Otterflo server that Connect added with the person's API key among them. Those act as the person, as when they run it themselves. `codex-acp` marks the run's folder trusted for the session (`projects.<folder>.trust_level`, in the session's config, not in the person's files).
- **The run's MCP token** reaches Claude Code on its command line (the adapter passes a session's MCP servers to `claude` that way), where other macOS users of the same Mac can read it while the run goes on; Codex gets it in the session's config over the app-server's standard input. It works for that run only, and stops when the run ends.
- **Sleep.** The app and the agent pause with the Mac, and the run carries on when it wakes. Meanwhile the API keeps it waiting, up to a day (`contracts/remote-runners.md`, "When the Mac is away").
- **The app quit** (Quit, a restart, a logout) while runs were going: it ends each first, with `run.failed`, "The Otterflo app on <device> quit while Claude Code was working on this run. Start the run again." (or "while Codex was working"), and ends their adapters. A crash leaves them to the API's lost-run check.

### Plan limits

**Status: built 2026-11-28 (stream MC; the card's windows approved by the founder the same day).** When a run hits one of the person's Claude plan limits, it ends with a `run.failed` reason that says which window ran out and when it resets, and D19's card shows the windows the adapter reported. **Only from what the adapter passes on:** Otterflo never calls Anthropic's usage endpoints, never with the person's login, and never runs the adapter's `/usage` command or the SDK's usage call, which would.

**What `claude-agent-acp` passes through** (read in 0.109.1 and 0.113.0, v1 of its ACP), from the Agent SDK's `rate_limit_event` (`SDKRateLimitInfo`, "rate limit information for claude.ai subscription users"):

| Where | When | Shape |
|---|---|---|
| `session/update`, `update.sessionUpdate: "usage_update"`, `update._meta["_claude/rateLimit"]` | Each time the info changes, with the next usage report (a turn refused before any usage has none) | The info, below |
| The `session/prompt` error: code `-32603`, message `Internal error: <Claude Code's words>` ("You've hit your limit · resets 3:40pm (America/Los_Angeles)") | A turn that ends at the limit | `data: { errorKind: "rate_limit", rateLimit: <the turn's latest info> }`; `{ errorKind: "rate_limit" }` when none came in the turn; no `data` when Claude Code's message had no error kind (its words then start with one of the SDK's `USAGE_LIMIT_ERROR_PREFIXES`) |

| Field of the info | Meaning |
|---|---|
| `rateLimitType` | The window: `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, `seven_day_overage_included` or `overage`. One window an event: the one that applies now |
| `status` | `allowed`, `allowed_warning` or `rejected` |
| `resetsAt` | Unix seconds (`overageResetsAt` for `overage`) |
| `utilization` | 0 to 1; optional |
| `isUsingOverage`, `overageStatus`, `surpassedThreshold`, … | Not read |

- **The reason.** A prompt that fails with `errorKind: "rate_limit"`, or with Claude Code's usage-limit words, ends the run: "Your Claude plan's 5-hour limit ran out on Alex's MacBook Pro. It resets at 3:40 PM." The window is the error's info, else the last one the run's usage reports carried; "weekly limit", "weekly Opus limit", "weekly Sonnet limit", "extra usage", or "usage limit" without one. The reset is in the Mac's time: "at 3:40 PM", "tomorrow at 9:00 AM", "on Tuesday at 9:00 AM", "on December 2 at 9:00 AM". Without a reset time it quotes Claude Code ("Claude Code said: …"). A `rate_limit` with neither plan info nor those words is an API rate limit: "Claude Code on Alex's MacBook Pro was rate limited (…). Wait a few minutes, then start the run again." The step it was on ends `error`, "The Claude plan's limit ran out"; usage and changed files go with it as for any failure.
- **The card's windows** (`claudeCode.limits`, "The bridge") are the latest info of each window the app's runs heard, for the Claude Code account `claude auth status` reports (another account forgets them), in memory only, each until its `resetsAt`. The heartbeat doesn't send them: they stay on this Mac.
- **What the adapter doesn't pass on:** the windows it hasn't reported (one an event, so the weekly window shows only once it applies), anything before the first run, and the names of the model-scoped weekly windows (`seven_day_overage_included` has none in the event, so the card leaves it out). Those would take Claude Code's usage call, which Otterflo doesn't make.

#### Codex's limits

**Status: built 2026-11-28 (stream MX).** A Codex run that hits one of the person's ChatGPT plan limits ends with a reason that says which window ran out and when it resets; D19's card shows the windows. **Only from what Codex reports** to the account probe ("Codex"): Otterflo never asks OpenAI itself.

**What `codex-acp` passes on** (2.9.0, v1 of its ACP, a client without typed session failures): the windows only as text in its `/status` command, which Otterflo never sends; `_meta.quota` holds token counts only. A turn that ends at a limit fails the prompt with code `-32603`, its message the readable words, and `data: { message, codexErrorInfo: "usageLimitExceeded", additionalDetails? }`, after a text chunk with the same words. Other `codexErrorInfo` values (`rateLimitExceeded`, `serverOverloaded`, `contextWindowExceeded`, `unauthorized`, …) only come as that text chunk, and the turn ends as usual.

**What the probe reads** (`account/rateLimits/read`, Codex's app-server protocol in 0.171.0):

| Field | Meaning |
|---|---|
| `rateLimits.primary`, `rateLimits.secondary` | The windows: `{ usedPercent, windowDurationMins, resetsAt }`, `resetsAt` in Unix seconds. On Plus, `primary` is 5 hours (300) and `secondary` a week (10,080) |
| `rateLimitsByLimitId` | The same per metered limit; only `codex` (or the one without an id) is read |
| `rateLimits.rateLimitReachedType` | `rate_limit_reached`, `workspace_owner_credits_depleted`, `workspace_member_credits_depleted`, `workspace_owner_usage_limit_reached` or `workspace_member_usage_limit_reached`, when a limit was reached |
| `credits`, `individualLimit`, `planType`, `rateLimitResetCredits`, `rateLimitUpsell` | Not read |

- **The reason.** A prompt that fails with `codexErrorInfo: "usageLimitExceeded"` probes the limits again, then ends the run with the window whose `usedPercent` is 100 (else the fuller one): "Your ChatGPT plan's 5-hour limit ran out on Alex's MacBook Pro. It resets at 3:40 PM." A window of 300 minutes is the "5-hour limit", of a week or more the "weekly limit", of 28 days or more the "monthly limit", any other "the <n>-hour limit". The reset is in the Mac's time, as for Claude. A `rateLimitReachedType` that starts with `workspace_` says "Your ChatGPT workspace is out of credits on Alex's MacBook Pro. Ask its owner to add credits, then start the run again." (`…_credits_depleted`) or "Your ChatGPT workspace reached its usage limit on Alex's MacBook Pro. …" (`…_usage_limit_reached`). Without an answer from the probe it quotes Codex ("Codex said: …"). The step it was on ends `error`, "The ChatGPT plan's limit ran out".
- **The card's windows** (`agents[].limits` for `codex`) are the probe's latest, replaced by each probe, in memory only, each until its `resetsAt`; another Codex account (its email) forgets them. The heartbeat doesn't send them.

### Installing the adapter

**Status: built 2026-11-28 (stream MC), approved by the founder the same day.** Installing and signing in to Claude Code is all a person needs: the card's **Install** puts the adapter in the app's own folder (`installClaudeAdapter`, "The bridge"; `src/claude_code/adapter_install.rs`), the way E2B sandboxes install it at start (`contracts/agent-runs.md`, "Claude Code at sandbox start").

| | |
|---|---|
| What | `@agentclientprotocol/claude-agent-acp` at `CLAUDE_CODE_VERSION` (0.109.1), with its dependencies, the Agent SDK's JavaScript (`@anthropic-ai/claude-agent-sdk`) among them: 107 packages, 72 MB on disk |
| Never | **A Claude Code of its own.** `--omit=optional` leaves out the SDK's native package (a Claude Code binary for each platform; 363 MB for Linux on arm64): the adapter always runs the person's own `claude` (`CLAUDE_CODE_EXECUTABLE`), so none is needed. Never bundled in the app or shipped in a build; Otterflo stores none of it |
| Pinned how | Otterflo's own `sandbox/claude-code/package.json` and `package-lock.json`, the same files E2B sandboxes install from (names, versions, npm URLs and `sha512` integrity; no package's bytes), built into the app. `npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund`: every Mac gets the same bytes, checked by npm, and no install script runs |
| Where | `~/Library/Application Support/com.otterflo.desktop/claude-agent-acp`, the app's own. Made in `claude-agent-acp.installing` beside it and put in place only once it works, so a failed install leaves the old copy as it was. npm's cache goes to a folder beside it, removed after; the person's `~/.npmrc` applies (their registry or mirror), none of the app's own `npm_config_*` variables do |
| With what | The login shell's `npm` and `node`. The adapter needs Node.js 22 or later: without it, `node_not_found`, "Installing Claude Code's ACP adapter needs Node.js 22 or later, with npm. Install Node.js, then try again." (or "…; this Mac has Node.js 20.11.0. Update Node.js, then try again.") |
| Checked | The adapter says its own version (`claude-agent-acp --version`) before it is used, then a stamp, `.otterflo-installed`, holds the version and the lockfile's SHA-256. The app uses the folder's copy only while its stamp is this app's pin; an app with a new pin shows **Update** |
| Which one runs | `OTTERFLO_CLAUDE_ACP` (debug builds), then `claude-agent-acp` on the login shell's `PATH`, then beside `claude`, then the app's folder: the person's own install overrides the app's |
| How long | Measured 2026-11-28 on a Mac with an empty npm cache: about 1 s for `npm ci`. At most 5 minutes |
| Failure | `install_failed`, "Claude Code's ACP adapter couldn't be installed: npm ci failed (exit 1): <npm's last lines>", with any address's user info taken out. The card keeps it until the next try |

- **Licenses.** The adapter is Apache-2.0 (Copyright 2025 Zed Industries, Inc. and contributors). The Agent SDK is Anthropic's ("© Anthropic PBC. All rights reserved. Use is subject to the Legal Agreements", code.claude.com/docs/en/legal-and-compliance, under Anthropic's Commercial Terms of Service). npm downloads both onto the person's Mac when they press Install, as `npm install -g` would; Otterflo doesn't redistribute either ([LICENSING.md](../LICENSING.md), "Software Otterflo installs").
- **Raising the version** is raising `CLAUDE_CODE_VERSION` (`sandbox/README.md`, "Claude Code on E2B"): the next app build installs the new pin.

**Codex's adapter** (built 2026-11-28, stream MX; the brief's Stream 5, with the founder's "codex yes") installs the same way, with the same code (`installAdapter(workspaceId, "codex")`), from its own pin:

| | |
|---|---|
| What | `@agentclientprotocol/codex-acp` at `CODEX_VERSION` (2.9.0, released 2026-11-21, the E2B image's pin too), with its dependencies: 24 packages, 17 MB on disk |
| Never | **A Codex of its own.** `--omit=optional` leaves out `@openai/codex`'s platform packages (`@openai/codex-darwin-arm64` and the rest, the Codex binaries): what is left of `@openai/codex` is its 20 KB launcher script, which never runs, because the adapter is always started with `CODEX_PATH` naming the person's own `codex`. The app never looks for a `codex` in its own folder |
| Pinned how | `sandbox/codex/package.json` and `package-lock.json` (30 entries, every one from registry.npmjs.org with its `sha512` integrity, none with an install script; made 2026-11-28 with npm 11 and `--before=2026-11-21T15:40:00Z`, so nothing in it is newer than the adapter), built into the app. The same `npm ci` flags as Claude Code's |
| Where | `~/Library/Application Support/com.otterflo.desktop/codex-acp`, the app's own, made in `codex-acp.installing` beside it |
| With what | The login shell's `npm` and `node`, Node.js 22 or later ("Installing Codex's ACP adapter needs Node.js 22 or later, with npm. …") |
| Checked | `codex-acp --version` says `@agentclientprotocol/codex-acp 2.9.0` (its last word must be the pin), then the stamp |
| Which one runs | `OTTERFLO_CODEX_ACP` (debug builds), then `codex-acp` on the login shell's `PATH`, then beside `codex`, then the app's folder |
| How long | Measured 2026-11-28 with an empty npm cache: about 2.4 s. At most 5 minutes |
| Failure | `install_failed`, "Codex's ACP adapter couldn't be installed: …" |

- **Licenses.** The adapter is Apache-2.0 (the Agent Client Protocol project); `@openai/codex`'s launcher is Apache-2.0 (OpenAI); the rest are MIT, ISC and BSD-3-Clause ([LICENSING.md](../LICENSING.md), "Software Otterflo installs").
- **Raising the version** is raising `CODEX_VERSION` in `sandbox/versions.ts`, the version in `sandbox/codex/package.json`, and making the lockfile again (`sandbox/README.md`, "Codex's adapter on a Mac"). Only versions at least 7 days old.
- **Codex's own version.** The adapter is built against `@openai/codex` 0.171 (its dependency). A person's `codex` older than that still runs, but the card says so ("Codex 0.153.4 is older than 0.171.0, which its adapter is built for. Update Codex if runs fail."), since the adapter may call what an older app-server lacks.

### Where it lives, and tests

The code is `apps/desktop/src-tauri/src/mac_runs` (the switch, the channel, a run, the ACP client, the rules, the events' numbering, the plan's limits, and `agents.rs`, the agents a Mac runs), `src/claude_code/account.rs` (`claude auth status` and finding the adapter), `src/codex/` (finding Codex and its adapter, and the account probe) and `src/claude_code/adapter_install.rs` (Install, for both adapters). The adapter runs in its own process group, which the app ends (TERM, then KILL) when the run ends.

- **Unit tests** (`cargo test --workspace --manifest-path src-tauri/Cargo.toml`, in `apps/desktop`): the rules a permission request falls under, the events' numbers (retries keep them; a `409` with `reason: "seq"` moves on), a whole run against a scripted Claude Code over an in-memory pipe (its MCP server and headers, a card answered, an edit recorded, usage, a denial's words in the next prompt, an expiry and a decision that landed just in time, a stop, a Claude Code that isn't signed in, the plan's limit with and without the error's info), the folder staying inside the workspace, `claude auth status` keeping only the email and the plan, and the switch's refusals. A scripted adapter as a real process checks the entrypoint, that none of a parent session's variables reach it, and a run failing at the plan's limit; the command's environment is checked variable by variable. The reason's words and reset times, and the card's windows, are tested in a fixed time zone. Install runs the real `npm ci` against a local registry the test serves (a stand-in package made in the test, its lockfile with its integrity; npm's settings pointed at it, never the network): installing, replacing an older pin, a tarball that isn't what the lockfile says (the old copy stays), and Node.js missing or too old. Every test uses the scripted adapter, never a Claude login or a model.
- **Codex's tests** (the same command): a whole run against a scripted Codex adapter over the in-memory pipe (`read-only` from the rules, or `workspace-write` with shell, edit and fetch Allowed; Otterflo's MCP tool allowed by its `server`, a command's card, a file change's diff recorded as Codex's edit, usage, a `/` task sent after a line break, a Codex that isn't signed in, `usageLimitExceeded` with the probe's windows and with a workspace out of credits); the account probe against a scripted app-server as a real process (what it keeps and what it drops, a token in its answer never kept, the 20 seconds, its process group ended); the command's environment variable by variable (`CODEX_PATH`, `PATH`, the parent session's and key variables taken out, nothing else added); finding `codex` and `codex-acp`; plan names and the windows' words in a fixed time zone; and Install of the Codex pin against the local registry. A scripted adapter as a real process (`OTTERFLO_CODEX_ACP`'s kind, with an empty temporary `CODEX_HOME`) checks what reaches the adapter. Never a Codex login or a model.
- **The live check** (`tests/mac_runs_live.rs`, the same command, against `make up`): a new person signs in as the app does, turns it on, starts a task run with `where: "mac:<id>"`, and the app runs it with a scripted adapter (`OTTERFLO_CLAUDE_ACP`, a small `node` program that speaks ACP): never the real `claude`, never a model. It checks the card (answered through the API), the run's end, `changedFiles`, `costCents: 0`, the edit recorded for the sync's label, the adapter's folder and `CLAUDE_CODE_EXECUTABLE`, Otterflo's MCP server answering the run's token and lease, and turning it off. Without the stack, or while the API answers `404` for `/v1/workspaces/:id/runners/mine`, it says so and passes.

## The bridge

The web UI runs in the app's webview, built from `apps/web`. The app points it at the configured Otterflo address (dev: `http://app.otterflo.localhost:4300`). The app exposes `window.otterfloDesktop`:

- **Accounts:** `accounts()`, `activeAccount()`, `switchAccount(userId)`, `addAccount()`, `signOut(userId)`, `authHeader()`.
- **Drives:** `drives()`, `setDrive(workspaceId, on)`, `keepOnThisMac(path, on)`, `revealInFinder(path)`, `openTerminal(path)`.
- **Workspace folders:** `folderPlan(workspaceId, path)`, `chooseFolder(path)`, `setFolder(workspaceId, path)`, `folderStatus(workspaceId)`, `pullRepo(workspaceId, path)`, `cloneRepo(workspaceId, path)`, `setLeftOut(workspaceId, path, leftOut, { trash })`.
- **Claude Code:** `claudeCode()` (installed, version, path), `connect(workspaceId)`, `disconnect(workspaceId)`, `openIn(workspaceId, app)`.
- **This Mac:** `syncStatus()` (per drive: state, pending, conflicts, space used), `pauseSync(on)`.
- **Run my tasks on this Mac (D19):** `macRuns(workspaceId)`, `setMacRuns(workspaceId, on)`, `setWhenAway(workspaceId, whenAway)`, `installAdapter(workspaceId, agent)`, and `installClaudeAdapter(workspaceId)` (the same for `claude-code`).

The desktop-only pages (D13, D16, D17, D18a, D18b) and the account menu with several accounts (D11) check for `window.otterfloDesktop` and never show in a browser.

The details (`apps/web/src/features/desktop/bridge.ts` has the types):

- Every method returns a promise. A refusal rejects with an `Error` whose `code` says why: `signed_out`, `not_a_drive`, `agent_not_found`, `claude_not_found`, `adapter_not_found`, `node_not_found`, `install_failed`, `claude_failed`, `claude_settings` (the person's `settings.json` isn't JSON the app can merge into; it is left alone), `invalid`, `network`, `failed`, and for folders `mode_taken`, `not_a_folder`, `git_not_found`, `git_failed` and the folder checks' codes ("Choosing the folder").
- `accounts()` lists `{ userId, name, email, image, active, needsSignIn, workspaces: [{ id, name, slug, role, logo, color }] }`, in the order the accounts were added. The app reads each account's `GET /v1/me` again at most every 30 seconds.
- `addAccount()` resolves with the account once the browser comes back, or `null` when the person said Cancel there; the UI shows a quiet "Sign-in canceled." A second `addAccount()` replaces the first, which rejects with `replaced` (shown as nothing).
- `authHeader()` is `"Bearer ofd_…"` for the active account, or `null`. The web app adds it to every product API request (`credentials: "omit"`), never as a cookie.
- `setDrive`, `connect`, `disconnect`, `openIn` and the folder methods that take a `workspaceId` take a last argument `{ userId }` for a workspace two signed-in accounts share; without it, the active account's. `connect(workspaceId, { labelEdits })` adds the hook only with `labelEdits: true`, after the person said yes. `openIn(workspaceId, app)` takes `"terminal"`, `"iterm"`, `"vscode"` or `"cursor"`, or `null` for the one chosen last.
- `drives()` lists every signed-in account's workspaces: `{ id, userId, email, workspace, name, on, mode, path, displayPath, keepOnThisMac, kept, onThisMac, total, claudeCode: { server, connectedAt } | null }`. `on` is true for a drive or a workspace folder; `mode` says which (`"drive"`, `"folder"`, or `null`). For a folder, `path` and `displayPath` are the folder, `onThisMac` its bytes, and `keepOnThisMac`, `kept` and `total` are `false`, `[]` and `null`. `setDrive(workspaceId, true)` for a workspace with a folder answers `mode_taken`.
- `folderPlan(workspaceId, path?)` is D18a: `{ path, displayPath, check: { ok, code, message, clash }, size, tree: [{ name, path, depth, kind: "folder" | "repo", repo: { repo, defaultBranch } | null }], drive, suggestion }`. Without `path`, the suggestion. `drive` is whether the drive is on, so "Use this folder" replaces it. `size` is the map's at `/`. `clash` is `{ app, line }` for a folder another app syncs, else null (D23b). `suggestion` is `{ path, displayPath }` when the check fails and the suggested folder passes, else null.
- `chooseFolder(path?)` opens the macOS folder picker at `path` (or its nearest existing parent) and resolves with the folder picked, or `null`.
- `setFolder(workspaceId, path, { userId, replaceDrive })` starts the folder at `path` after checking it again (the check's code otherwise). With the drive on, it needs `replaceDrive: true` (`mode_taken` otherwise) and turns the drive off first. `setFolder(workspaceId, null)` stops it; the files stay.
- `folderStatus(workspaceId, { userId, refresh })` is D18b: `{ driveId, path, displayPath, state, pending, spaceUsed, conflicts, repos: { total, copying }, rows }`. `state` and `conflicts` are as in `syncStatus()`. Each row is `{ name, path, depth, kind: "team" | "folder" | "repo", keptBy: "otterflo" | "git" | null, state, pending, branch, changed, ahead, behind, progress, message, bytes, repoInside }`, in tree order: team folders, and under a team folder with repos, its folders on the way to them. A team or folder row's `state` is `upToDate`, `syncing` (with `pending`), `leaving` (being left out: its changes upload first; `pending` as for `syncing`), `leftOut`, or `checkout` (the person's own git checkout, `keptBy: "git"`); a repo row's is a repo state ("Repo folders"). A team row's `bytes` are its files here once counted (else null) and `repoInside` says a repo folder or a git checkout is inside. `refresh: true` reads the repo mounts and checks every repo now, fetching when the last fetch is over a minute old. (Apps before 2026-11-28 sent a checkout as `leftOut` with a `message`.)
- `pullRepo(workspaceId, path)` and `cloneRepo(workspaceId, path)` ("Try again") take a repo row's `path`; `git_failed` carries git's last line. `setLeftOut(workspaceId, path, leftOut, { userId, trash })` leaves a team folder out (its changes upload first) or adds it back (Add, Undo), and resolves at once: the row's `state` says when it is out. `trash: true` (only with `leftOut: true`) moves its files here to the Trash once it is left out, refused with `repo_inside` when a repo folder or a git checkout is inside. Only a team folder's path (`/Marketing`) is accepted (`invalid`).
- `openTerminal(path)` opens a Terminal window at a drive's or a folder's path (D18b's "Open in Terminal"), without starting anything there.
- `claudeCode({ checkAgain? })` is `{ installed, version, path, labelsEdits, openWith, connected, device }`.
- `macRuns(workspaceId, { userId })` is D19's card: `{ on, runnerId, name, whenAway, state, message, claudeCode: { installed, version, adapter, plan, email, limits, install }, runs }`. `limits` are the plan's windows the adapter reported in this app's runs, `[{ window, percent, status, resetsAt }]` ("Plan limits": `window` is `five_hour`, `seven_day`, `seven_day_opus` or `seven_day_sonnet`, `percent` 0 to 100 or null, `resetsAt` RFC 3339), each until it resets. `install` is `{ state: "idle" | "installing" | "failed", message, version, update }`: `message` says why for `failed`, `version` is the one Install installs, `update` is whether the app's folder has another pin's copy (not used). `state` is `off`, `connecting` (on, no answer from the API yet), `online`, `offline` (the API out of reach; it keeps trying) or `error` (`message` says why, such as a token the API refused). `adapter` is whether `claude-agent-acp` was found; `plan` and `email` are from `claude auth status`, or null. `runs` counts the runs going on here for this workspace.
  - **`agents`** (added 2026-11-28, stream MX) is the same for every agent a Mac runs, in the agents' order: `[{ id, name, installed, version, adapter, ready, plan, email, method, note, limits, install }]`. `id` is the harness (`claude-code`, `codex`), `name` its name ("Codex"), `ready` whether its CLI and adapter are both found (what the heartbeat lists), `method` how its CLI says it is signed in (Codex: `chatgpt` or `apiKey`; Claude Code: its `authMethod`), `note` a line for the card or null ("Codex 0.153.4 is older than 0.171.0, which its adapter is built for. Update Codex if runs fail."), `limits` its windows (Claude Code's as above; Codex's from the probe, `window` `five_hour`, `seven_day`, `monthly` or `<n>_hour`, "Codex's limits"), and `install` its own Install state. `claudeCode` is `agents`' `claude-code` entry in its old shape, for web builds from before 2026-11-28.
- `setMacRuns(workspaceId, on, { userId })` turns it on or off and resolves with `macRuns`. Refusals: `not_a_drive` (the workspace isn't on this Mac), `agent_not_found` (neither CLI found), `adapter_not_found` (a CLI found, none with its adapter: "Claude Code's ACP adapter isn't installed. Install it, then turn this on.", or Codex's), `signed_out`, `network`, `failed`.
- `installAdapter(workspaceId, agent, { userId })` installs that agent's ACP adapter (`"claude-code"` or `"codex"`) into the app's folder ("Installing the adapter") and resolves with `macRuns` once it is done (seconds; at most 5 minutes). Refusals: `invalid` (an agent with no adapter to install), `node_not_found`, `install_failed`. A second call while that agent's adapter installs resolves at once with its `install.state: "installing"`. `installClaudeAdapter(workspaceId, { userId })` is `installAdapter(workspaceId, "claude-code", { userId })`. Apps from before 2026-11-28 have only `installClaudeAdapter`, or neither.
- `setWhenAway(workspaceId, "ask" | "wait", { userId })` saves "If this Mac sleeps" and resolves with `macRuns`.
- `syncStatus()` lists `{ driveId, state, pending, conflicts: [{ path, copy, at }], spaceUsed, claudeCodeEdits: [{ path, changes, lastAt, newFile }] }`, paths inside the drive. `claudeCodeEdits` are today's, for "Changes from this Mac" (D14); since 2026-11-28 they include a Codex run's edits on this Mac too (the name is kept).
- `keepOnThisMac` takes only paths inside a drive; `revealInFinder` and `openTerminal` take paths inside a drive or a workspace folder (`not_a_drive` otherwise); D18b's row menu and a blocked repo's Show in Finder pass the row's folder.
- When something changes, the app dispatches `otterflo-desktop` on `window`, with `detail.what`: `accounts` (with `active`), `drives`, `claude-code`, `sync`, `mac-runs` (D19's card changed: on, off, online, a run started or ended), or `navigate` (with `page`: `this-mac`, `drives`, `claude-code`, `changes`, `conflict`). A page that shows another account than the active one loads again.
- The bridge exists only in pages from the configured address: the app's `bridge` command is allowed for that origin alone, and its windows never navigate elsewhere (links open in the browser).

## The menu bar extra

The drives and workspace folders, grouped by account, with their status, Open folder and Open in Claude Code for each; a workspace folder shows a folder glyph and its path (D25). Then Pause syncing, Open Otterflo, Add an account, Drives and settings, and Quit (D12).

- The otter is a template image, so macOS tints it for light, dark and highlighted menu bars. A click shows the panel: a small window under the otter with the web app's `/desktop/menu-bar` page, which closes when the person clicks elsewhere. A right-click shows a short native menu (Open Otterflo, Drives and settings, Quit) that works even when the page can't load.
- The panel's own actions are `window.otterfloDesktopShell`: `openWindow(page?)`, `hideMenuBar()`, `resize(height)` and `quit()`. They are not part of the bridge.
- Pause syncing pauses every drive and every workspace folder; it has no durations.
- The otter's tooltip says the same first line as the panel: "Otterflo: All files synced", "Otterflo: Syncing", "Otterflo: Syncing paused".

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
- Proposed 2026-11-28 (`contracts/run-locations.md`, "Keeping a Mac awake"): "Keep this Mac awake for runs" (a power assertion), `sleeping` and `quitting` heartbeats, agents held on sleep until the API confirms on wake, `history` and sessions per chat on Mac runs, and "If this Mac sleeps" becoming the person's run order.
- Several accounts in the web app.
- "Run agents on this Mac": the remote runner bundled with the app (D16 shows the switch; for now it opens Settings › Runners).
- The `otterflo` CLI on the same engine.
- Choosing which team folders sync, on a drive. A workspace folder can leave team folders out (D26–D28); D18a's preview has no checkboxes for it before the first sync (decided 2026-11-28: the row menu only).
