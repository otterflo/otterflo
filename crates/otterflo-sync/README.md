# otterflo-sync

Otterflo's sync engine. It shows every workspace as a drive in Finder (macOS File Provider, through UniFFI), and the `otterflo` CLI will use it too. It works over the storage API (`contracts/storage-api.yaml`) with storage tokens it asks the app for, and keeps its state in SQLite, one file per drive. The contract is `contracts/desktop.md`, "The sync engine".

License: MIT (`LICENSE`), like `crates/otterflo-chunk`.

## Layout

| File | What |
|---|---|
| `src/engine.rs` | `Engine`: one drive. Items, enumeration, downloads, uploads, conflicts |
| `src/ffi.rs` | `DriveEngine`: the engine for Swift, on its own Tokio runtime, and the free functions |
| `src/token.rs` | `Credentials` (the callback that mints tokens), the token cache |
| `src/api_credentials.rs` | `ApiCredentials`: `Credentials` for Rust callers, with an API key or a desktop session token |
| `src/client.rs` | The storage API over HTTP: retries, `401` refresh, error mapping |
| `src/state.rs` | The SQLite state: items, versions held, the cursor, the chunk index, conflicts, labels used |
| `src/labels.rs` | Claude Code's labels: `agent-edits.json`, read before each commit |
| `src/cache.rs` | The chunk cache, 2 GB by default, least recently used first |
| `src/feed.rs` | The live feed (`/v1/feed`) as a "changes available" signal |
| `src/never_synced.rs` | The "Never synced" list, the only place it lives |
| `src/names.rs` | Name rules, conflict copy names, media types |
| `src/local_names.rs` | Names in a workspace folder that differ from Otterflo's: Windows' look-alikes (`NameRules`), aliases for names that clash only in case |
| `src/mirror.rs` | `Mirror`: a two-way mirror into a plain folder (the demo, the CLI's start, the desktop app's workspace folders) |
| `src/folder_rules.rs` | What else never syncs in a workspace folder: repos, git checkouts, generated folders, `.gitignore` |
| `src/shared.rs` | Shared with you: items others shared with the person, as a folder at the root (`contracts/person-shares.md`, "On the Mac") |
| `src/marks.rs` | Marks and locks: the folders a drive draws with Otterflo's glyphs, and what is Otterflo's own |
| `src/lock.rs` | Locking a file Otterflo owns on this computer: `0444` and `chflags uchg` (the app's generated files, a workspace folder's design files) |
| `src/bin/otterflo-sync-demo.rs` | The demo |
| `scripts/swift-bindings.sh` | Builds for the Mac and writes the Swift bindings |
| `tests/` | Integration tests against the dev stack |

## The model

- **One engine per drive.** A drive is a File Provider domain, `<userId>.<workspaceId>`. Give each its own `state_dir`, such as `<App Group>/Sync/<userId>.<workspaceId>`.
- **Item ids** are node ids. The drive's root is `"root"` (`rootItemId()`): map `NSFileProviderItemIdentifier.rootContainer` to it and back. The root's children are the team folders, whose `parent_id` is `"root"`.
- **Versions** (`ItemVersion`, two strings; store them as UTF-8 `Data` in `NSFileProviderItemVersion`):
  - `content`: a file's storage version (`"3"`); a folder's change counter, bumped when something directly in it comes, goes or is renamed.
  - `metadata`: bumped when the item's name, folder or media type changes.
  - `modify_item` commits content against `base_version.content`, so pass back what the system gives you.
- **Anchors** are `t1:<tree cursor>`. Store them as UTF-8 `Data` in `NSFileProviderSyncAnchor`.
- **Team folders** can't be created, renamed, moved or deleted from a drive (`capabilities` says so; the engine answers `NotPermitted`).
- **Shared with you** (`src/shared.rs`; `contracts/person-shares.md`, "On the Mac"): items others shared with the person (the storage token's `items`) sit in a folder at the root, beside the team folders, only while there are some. The folder is a view with the fixed id `"shared-with-you"` (never a node's, the same after a restart); each item's own node is its child, named as the token names it ("Offsite plan (Sam Taylor).md" on a clash), so paths are the storage service's `/Shared with you/<as>/…`. Nothing is added at the folder's top; items are never renamed, moved or deleted from the Mac (put back, `DeletionRejected`); an item given to view, and everything in it, is read only (a workspace folder's `0444` files, a change kept beside it as for a read-only team folder). When the token's items change, `enumerate_changes` answers `AnchorExpired`, so the tree is read whole and what was unshared leaves. The feed doesn't carry items, so `start_feed` signals `changes_available` every 2 minutes while the person has some.
- **Marks and locks** (`contracts/desktop.md`, "Marks and locks on the drive"; `src/marks.rs`). Each item carries `mark` (a folder's glyph: `tasks` for a folder named `tasks` below a team folder, `projects` for the team's `projects` folder, `project` for a folder holding `project.md`, `design` for one holding `design.json` or named `<name>.design`) and `lock` (`otterflosFile` for a design's `design.json` and `index.html`; `fixedFolder` for a team's `tasks` and `projects` folders). The engine works them out from its tree, names compared without regard to case; team folders are never marked. `capabilities` leave out what a lock forbids (a fixed folder still takes new files). A change that reaches `modify_item` anyway comes back as the item as it is (with `shouldFetchContent` for new content), and `delete_item` answers `DeletionRejected`: the system puts it back. A design is deleted as a whole. When a `design.json` or `project.md` comes, goes or is renamed, `enumerateChanges` reports its folder (and a design's own files) again; the metadata version carries the mark and the lock, so the system reads them as new.

## API

The Swift names are what UniFFI generates (`import OtterfloSync`). Every `async` call runs on the engine's runtime: await it from any task. A canceled Swift task stops the work.

| Swift (`DriveEngine`) | File Provider | What it does |
|---|---|---|
| `init(config:credentials:)` | domain setup | Opens the drive's state. Nothing is fetched yet |
| `rootItem()` | `item(for: .rootContainer)` | The workspace, named `config.displayName` |
| `item(id:)` | `item(for:)` | One item, fresh from the server; the stored one while offline |
| `enumerateItems(containerId:page:)` | `enumerateItems` of a folder | A page of a folder's children (`"root"`: the team folders). The first page (`page: nil`) lists the folder from the server; pass `nextPage` back for more |
| `enumerateWorkingSet(page:)` | `enumerateItems` of `.workingSet` | Every item of the drive. The first page reads the whole tree and sets the cursor to match |
| `currentAnchor()` | `currentSyncAnchor` | The stored cursor, or the server's position now |
| `enumerateChanges(anchor:)` | `enumerateChanges(from:)` | `ChangeSet`: `updated` (parents first), `deleted` ids, the next `anchor`. `moreComing` is always false; report `updated` in batches if you like |
| `fetchContents(id:version:progress:)` | `fetchContents(for:version:)` | Downloads into a new file in `config.tempDir` (`FetchedContents.path`, yours to move) and returns the item at that version |
| `createItem(parentId:name:kind:contentsPath:agent:progress:)` | `createItem(basedOn:...)` | A folder, or a file from `contentsPath` (empty when nil) |
| `modifyItem(id:baseVersion:changes:agent:progress:)` | `modifyItem(...)` | Rename (`changes.name`), move (`changes.parentId`) and/or new content (`changes.contentsPath`). Other changed fields (dates, tags, xattrs) aren't stored: pass none and the item comes back as is |
| `deleteItem(id:baseVersion:)` | `deleteItem(identifier:baseVersion:...)` | A soft delete in Otterflo (restorable from version history), with everything in a folder |
| `startFeed(listener:)`, `stopFeed()` | `signalEnumerator(for: .workingSet)` | `listener.changesAvailable()` when the workspace changed (debounced); `feedStatus` reports `connecting`, `live`, `offline(message)`, `stopped` |
| `neverSyncs(parentId:name:)` | before `createItem` | Whether that name in that folder is on the "Never synced" list |
| `conflicts()`, `dismissConflict(id:)` | | Conflicts "Keep both" resolved, newest first. A conflict leaves the list once its copy (or the file) is deleted, however that happens |
| `resolveConflict(id:choice:)` | D15 | `useOtterflo`: deletes the copy. `useThisMac`: saves the copy's content as the file's next version (any file type: the commit names the copy's chunks, nothing is downloaded), then deletes the copy. `keepBoth`: leaves both and stops listing it |
| `noteAgentEdit(path:agent:)` | | Claude Code changed the file at `path` (a storage path): its next commit within 2 minutes is labeled for the agent |
| `status()` | | Cursor, items, conflicts, cache bytes and cap |

`WriteOutcome` (from create and modify): `item`, `shouldFetchContent` and `conflict`. Pass `shouldFetchContent` to the completion handler's `shouldFetchContent`.

Free functions: `rootItemId()`, `isNeverSynced(path:)`, `neverSyncedList()`, `conflictCopyName(name:device:)`, and two for the app, which opens the same state file as the extension: `recordAgentEdit(stateDir:path:agent:)` and `readConflicts(stateDir:)`.

`EngineConfig`: `workspaceId`; `stateDir`; `tempDir` (use `NSFileProviderManager.temporaryDirectoryURL()`; `<stateDir>/tmp` when nil); `deviceName` ("Alex's Mac", at most 64 characters used); `cacheMaxBytes` (2 GB when nil); `displayName` (the workspace's name).

In Rust, `Engine` has the same methods (`Engine::open(config, credentials)`), plus `refresh()` (bring the state up to date from the stored cursor) and `held(id)`. `start_feed(engine, listener)` returns a `FeedHandle`.

### For a lazy view (`crates/otterflo-fuse`)

`src/engine/view.rs` adds what a mounted view of the workspace needs (`contracts/workspace-view.md`), on the same client, tokens and chunk cache. None of it touches the drive's SQLite items:

| Rust | What |
|---|---|
| `list_folder(folder)` | What is directly in a folder (`None`: the share roots), from the server, as `Node`s |
| `node(id)`, `node_at(path)` | One node, from the server |
| `manifest(id, version)` | A version's manifest, checked |
| `chunk(hash)`, `cached_chunk(hash)`, `keep_chunk(hash, bytes)` | Chunks through the chunk cache, checked against their hash both ways; a damaged cached chunk is dropped |
| `fresh_access()`, `access()` | The roots of a token minted now (revocation), or of the current one. A token without roots allows nothing |
| `save_file(target, name, content)` | A commit the runs' way: against a base version, answering `Conflict`, `NameTaken` or `Gone` instead of keeping both. `SaveContent::Node` commits a stored version's chunks without downloading them |
| `ensure_folder(parent, name)`, `rename_node(id, name)` | A folder made or found; a rename in place |

### Callbacks Swift implements

- **`Credentials`** (async):
  - `storageToken(request:)`: `POST /v1/workspaces/:id/storage-token` with the account's session token (`Authorization: Bearer ofd_…`) and the body `{ agent?, device? }` from `TokenRequest`. Return the answer's `token` and `storageUrl`. The engine reads `exp` and `roots` from the token, keeps it until a minute before it expires, asks again after a `401`, and refuses a token for another workspace. Throw `CredentialsError.NotSignedIn` when the session is gone.
  - `moveTicket(nodeId:parentId:)`: `POST /v1/workspaces/:id/move-tickets` `{ nodeId, parentId }`, returning `ticket`. Only moves into another team folder ask.
- **`ProgressListener`** (sync, optional per call): `progress(completed:total:)` in bytes. Return `false` to cancel; the call fails with `Canceled`.
- **`ChangeListener`**: see `startFeed`.

### Labels

Every token request carries `device: config.deviceName`. A content commit of a file Claude Code changed asks for `{ agent: "claude-code", device }` (`contracts/desktop.md`, "Agent and device labels"): when the call passed `agent: "claude-code"`, or when the app recorded Claude Code's edit of that path less than 2 minutes before. The extension passes `agent: nil`; the engine looks the label up itself, right before the commit (after the chunks upload, so a label the hook writes meanwhile still counts). Each label is used once.

The labels are JSON, `[{ "domainId", "path", "agent": "claude-code", "at" }]` (`path` inside the drive, `at` in Unix seconds), and the engine reads two files:

- `<stateDir>/agent-edits.json`, the drive's own: `recordAgentEdit(stateDir:path:agent:)` (or `record_agent_edit` in Rust, or `noteAgentEdit` on the engine) appends to it, under a lock. The app calls it with the drive's engine folder (`engine_state_dir(id)`). Labels used are removed from it.
- `agent-edits.json` at the top of the App Group container, which the app writes whole with every drive's labels. The engine finds it from the contract's layout (its `stateDir` is `<container>/Drives/<domainId>/engine`) and takes its own drive's entries. It never writes that file: labels used from it are remembered in the state (10 minutes), so a rewrite doesn't label a second commit.

Paths compare Unicode-normalized and without regard to case. Only `claude-code` is taken from the files (the API refuses other agents). Only desktop sessions may send labels; `ApiCredentials` leaves them out for API keys.

## Behavior

- **Downloads** read the version's manifest and take chunks from the cache or the server (4 at a time), checking each chunk's hash and the whole file's. A damaged cached chunk is dropped and downloaded again.
- **Uploads** chunk the file with `otterflo-chunk` (64 KiB or less goes inline), ask which chunks are missing (`/v1/uploads`), upload those (4 at a time), then commit with `baseVersion`. A file that changes while it uploads fails with `Local` ("try again"). Content the same as the base version is not committed again. If the server lost uploaded chunks (`422 missing_chunks`), they are uploaded once more.
- **Conflicts, "Keep both".** A `409` on a content commit: Otterflo's version stays the item (`shouldFetchContent`), and this device's content is saved next to it as `<name> (<device>).<ext>` (`<name> (<device> 2).<ext>` when taken), then reported in `conflict` and kept in `conflicts()`. If both sides saved the same content, there is no conflict. A conflict ends when its copy is deleted (D15's "Use Otterflo's" and "Use this Mac's" both delete it, whether through `resolveConflict` or the web app's own calls) or the file is: the engine drops it as soon as it sees the delete, so `conflicts()` and `readConflicts(stateDir:)` stop listing it. Creating a file whose name is taken: the same content uses the existing file, different content is kept both ways (the outcome's item is the copy, so the system renames its file). Creating a folder whose name is taken uses the existing folder.
- **Moves, renames and deletes** go through `PATCH` and `DELETE /v1/nodes/:id`; a move into another team folder gets a move ticket first. A delete based on an older version than Otterflo's fails with `DeletionRejected`, and the file stays. An item already gone counts as deleted.
- **Never synced** (`src/never_synced.rs`): `.DS_Store`, `._*`, `Icon\r`, `.localized`, `.Trashes`, `.claude/settings.local.json`, `*.swp`, `*~`, `.#*`, and Windows' `desktop.ini` and `Thumbs.db`, compared without regard to ASCII case. Anything inside a listed folder stays too. Creating or renaming to such a name fails with `NeverSynced`; such files in Otterflo (put there some other way) never show in enumerations or changes.
- **The chunk cache** lives in `<stateDir>/chunks`, capped at `cacheMaxBytes`, least recently used first.
- **State** is `<stateDir>/state.sqlite3` (WAL, busy timeout 5 s), schema version in `PRAGMA user_version` (2). Tables: `meta` (the cursor), `items`, `versions` (what this device holds), `chunks`, `conflicts`, `used_labels`.
- **The feed** connects to `/v1/feed?since=<cursor>` with the token as the `bearer.<token>` subprotocol, reconnects after `4401` with a fresh token and after `4410` from the server's position now, and retries with a growing pause (at most 30 s) while offline.

## Errors

`SyncError` cases, and the `NSFileProviderError` each one maps to:

| `SyncError` | Swift | When |
|---|---|---|
| `NotSignedIn` | `.notAuthenticated` | No token: signed out, or the session ended |
| `Offline` | `.serverUnreachable` | No answer, or the service asked to try later |
| `NotFound` | `.noSuchItem` | The item isn't in Otterflo (or never syncs) |
| `NotPermitted` | `CocoaError(.fileWriteNoPermission)` | Team folders, the root, a read-only team folder |
| `NameTaken` | `.filenameCollision` | A rename or move into a taken name |
| `NeverSynced` | `.excludedFromSync` | A name on the "Never synced" list |
| `DeletionRejected` | `.deletionRejected` | The file changed in Otterflo after the base version |
| `AnchorExpired` | `.syncAnchorExpired` | The anchor can't be used: enumerate the working set again |
| `Canceled` | `CocoaError(.userCancelled)` | A progress listener returned false |
| `TooLarge` | `.insufficientQuota` | Over 16 GiB |
| `Invalid`, `Server`, `Local` | `.cannotSynchronize` | Anything else |

## Swift bindings

```sh
crates/otterflo-sync/scripts/swift-bindings.sh
```

It builds the crate for `aarch64-apple-darwin` (release; `PROFILE=debug` for debug) and writes `OtterfloSync.swift`, `OtterfloSyncFFI.h` and `OtterfloSyncFFI.modulemap` into `apps/desktop/macos/Generated/`. To use them in Xcode:

- Compile `OtterfloSync.swift` in the extension's target, in Swift 5 mode (UniFFI 0.32's async callback helpers don't pass Swift 6's strict data-race checks).
- Point the C module at the modulemap: `OTHER_SWIFT_FLAGS = -Xcc -fmodule-map-file=$(SRCROOT)/Generated/OtterfloSyncFFI.modulemap` and `SWIFT_INCLUDE_PATHS = $(SRCROOT)/Generated`.
- Link `target/aarch64-apple-darwin/release/libotterflo_sync.a` and the frameworks `CoreFoundation`, `CoreServices`, `Security` and `SystemConfiguration`.
- `MACOSX_DEPLOYMENT_TARGET` defaults to 13.0 in the script; set it to the extension's.

Run the script again after changing the engine's API. The generated files are build output.

## The demo

`otterflo-sync-demo` mirrors one workspace into a plain folder, both ways, and keeps watching: local changes (`notify`), the change feed, and a pass every 30 seconds.

```sh
OTTERFLO_API_KEY=ofk_... cargo run -p otterflo-sync --bin otterflo-sync-demo -- --workspace <workspace id> ~/Otterflo-demo
```

Options: `--api <url>` (default `http://api.otterflo.localhost:4300`), `--device <name>`, `--cache-mb <n>`, `--once` (one pass, then print what it did). `OTTERFLO_SESSION_TOKEN` works instead of an API key. The engine's state goes in `<folder>/.otterflo-sync`.

The folder holds the team folders, as a drive does. A new folder at the top stays local (team folders are made in Otterflo). A rename here is a delete and a create, so the file starts a new history; renames in Otterflo move the local file. Both sides changing one file keeps both, as in the drive.

## A workspace folder

The desktop app keeps a workspace in a real folder with a mirror and `FolderRules` (`contracts/desktop.md`, "Workspace folder"): `Mirror::with_rules(engine, root, FolderRules { repos, left_out, leaving })`, and `update_rules` (or `set_rules`) when the repo mounts or the team folders left out change. Without rules a mirror works as before.

- **Leaving a team folder out uploads first.** `FolderRules::leave_out` puts it in `leaving`: it keeps syncing, and at the end of the first pass with no error in it and nothing in it here waiting to upload (new, changed, or gone here but not yet in Otterflo), the mirror moves it to `left_out`, forgets what it had synced there and lists it in `MirrorReport::left_out`. A change that can't upload (offline, an error) keeps it syncing, so nothing is stranded. `add_back` undoes either. `sync_soon` asks a running mirror for a pass now.

- **What never syncs** (`src/folder_rules.rs`, on top of the "Never synced" list): repo folders and any folder holding `.git`; generated folders by exact name (`node_modules`, `.next`, `__pycache__`, `.venv`, …); build output beside its project file (`target` beside `Cargo.toml`, `dist` beside `package.json`, …); any folder holding `pyvenv.cfg`; what a `.gitignore` covers, read as git reads it (the `ignore` crate, case-insensitive); and team folders left out. Both ways: none of it uploads, and none of it comes down.
- **Each pass**, before the rest: `.gitignore` files new in Otterflo come down first, then everything the rules cover leaves the pass. A held item now covered stops syncing and stays on both sides; one moved in Otterflo into a covered place leaves the folder, unless it changed here. Files at the folder's top stay quietly (the app's generated `CLAUDE.md` and `AGENTS.md`).
- **A folder that went away** (no `.otterflo-sync` in it: moved, deleted, unmounted) fails each pass instead of reading as every file deleted here.
- **Otterflo's own** (`src/mirror/owned.rs`): a design's `design.json` and `index.html` are locked like the app's generated files (`0444`, `chflags uchg`, `src/lock.rs`). The mirror unlocks one to write, move or remove it and locks it again at the end of the pass; one changed here anyway is put back from Otterflo and never uploads; one deleted here comes back unless its whole design went. A team's `tasks` or `projects` folder renamed or moved inside the folder goes back to its path (by its inode, kept in the state); one deleted or moved out comes back from Otterflo with everything in it. `mirror::release_locks(root)` unlocks them for a folder the app stops keeping.
- **Names here** (`src/local_names.rs`). Every path goes through `Mirror::local_path(storage_path)` and `Mirror::storage_path_of(local)`; the app uses them too, for repo folders, "Show in Explorer" and Claude Code's labels.
  - On Windows (`NameRules::for_this_os()`, or `Mirror::with_name_rules(NameRules::Windows)` to try it anywhere), what Windows can't hold becomes a look-alike, both ways and without loss: `< > : " \ | ? *` are `﹤ ﹥ ꞉ ʺ ⧵ ∣ ﹖ ∗`, control characters U+0001–U+001F are U+2401–U+241F, a last `.` is `․` (U+2024) and a last space a no-break space. A look-alike already in a name in Otterflo is marked with word joiners (U+2060) so it reads back as itself. A device name (`CON`, `PRN`, `AUX`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9`, `COM¹²³`, `LPT¹²³`, `CONIN$`, `CONOUT$`, before the first dot) gets a full-width first letter: `CON.txt` is `ＣON.txt`. Names never get longer in UTF-16 units than they are in bytes, so they fit Windows' 255. Linux and macOS keep names as they are.
  - On a disk that ignores case (Windows, most Macs; the mirror checks once with a probe in `.otterflo-sync`), two items that differ only in case can't both be there. The one that arrives second (of two new in one pass, the later in byte order) gets ` (2)` before its extension, or the first free number, and keeps syncing with its own item: `MirrorReport::renamed_here` lists it as `(storage path, local path)`. What is already here keeps its name; nothing is overwritten. The aliases are kept in `.otterflo-sync/local-names.json`, `{ "version": 1, "aliases": { "/Marketing/plan.md": "Marketing/plan (2).md" } }`; an alias on a folder covers what is in it, and one goes when its item is gone from Otterflo. A file that can't be read stops the mirror, so aliased files are never read by their plain names.
  - Links and Windows junctions are left alone. The root is made absolute (not `\\?\`), so long paths work on Windows and the watcher's paths read back.
- **`Mirror::run_with(stop, listener)`** runs it like `run`, telling a `MirrorListener` the paths the watcher saw change (`changed_here`), the feed's status, and when each pass starts and ends, with its report.

## Tests

```sh
cargo test -p otterflo-sync
```

- Unit tests in each module: the "Never synced" list, conflict names, the token cache, the state, the chunk cache's eviction, anchors, error mapping. `src/local_names.rs` checks every Windows rule one by one and, with a seeded generator, 25,000 names each way: back and forth is the same name, every name is one Windows takes and fits, and different names stay different. `src/mirror.rs` checks Windows' names through a mirror, a clash only in case (on a disk that ignores case), aliases kept across a restart and paths over 260 characters, without a server.
- `tests/engine.rs` and `tests/mirror.rs` run against the dev stack (`make up`), through nginx: each test signs up a new person with a workspace and two team folders. They cover downloads (and the cache), uploads of new and changed files, renames, moves (across team folders too), deletes and a deleted folder that is brought back, two writers (keep both), the "Never synced" list, the cursor across a restart, the feed, Claude Code's labels (end to end once the API has desktop sign-in), the UniFFI object from a non-Tokio executor, and the mirror both ways, after a restart and unattended. `tests/folder.rs` runs a workspace folder: documents both ways, a real `git clone` at a repo folder's path that never uploads, generated folders, build output, `.gitignore` (one from Otterflo first), a team folder left out and added, leaving one out (its changes upload first, a change that can't upload holds it, Undo), a folder that went away (nothing deleted), a design's own files and the team's tasks folder kept in place, and the listener. `tests/engine.rs` also checks that Otterflo's own items carry their mark and lock and are put back. Without the stack they say so and pass. `OTTERFLO_API_URL` and `OTTERFLO_WEB_URL` point them elsewhere.

## Not yet

- Per-item sync state (uploading, downloading) for Finder badges: File Provider tracks transfers itself; conflicts are in `conflicts()`.
- Choosing which team folders sync.
- File Provider is macOS only; on Windows and Linux the mirror keeps a workspace in a folder.
