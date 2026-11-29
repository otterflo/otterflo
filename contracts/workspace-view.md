# Workspace view

**Status: crate built (2026-11-27); wired into runs (2026-11-27); FUSE in the E2B templates and on by default on E2B (2026-11-28).** `crates/otterflo-fuse` mounts the view on Linux through FUSE, on top of the sync engine (`crates/otterflo-sync`). On E2B (`SANDBOX_PROVIDER=e2b`) `WORKSPACE_VIEW` defaults to `fuse`: the runner mounts this view in coding agents' sandboxes ("Runs"). Docker sandboxes always copy their folder in (`contracts/agent-runs.md`, "A coding agent's run"), with no device and no capability, and `WORKSPACE_VIEW=copy` makes E2B runs copy too.

A run's sandbox sees the whole tree its person can open, mounted as a folder. Nothing is downloaded up front: at start only the token is checked; a folder is listed when something looks in it; a file's bytes are fetched chunk by chunk when they are first read. Every change goes to a draft on the sandbox's disk, and save-back turns the draft into versions with the conflict rule runs use today.

## The view

| Path | What |
|---|---|
| `/` | The workspace. Its folders are the share roots (team folders) the token can `list` |
| `/<team folder>/…` | Folders and files from storage, listed on demand |
| `/AGENTS.md`, `/CLAUDE.md` | The workspace map, virtual and read-only ("Virtual files") |
| A repo folder, such as `/Engineering/api` | A hole: a git worktree at the same path ("Repo folders") |

- **One person's view.** It uses storage tokens with that person's roots (`contracts/access-token.md`). Storage hides nodes the token can't `list`, so the view never sees them.
- **Modes follow the token.** In a root with `write`, files are `0644` and folders `0755`; without it, `0444` and `0555`, and every change there is refused at once (`EACCES`), not at save-back. A root with `list` but not `read` shows its files, and opening one is refused (`EACCES`).
- **Listed on demand.** A folder is listed (`GET /v1/tree?under=<id>&depth=1`; the root with `depth=1` alone) the first time something looks in it, and again when its listing is older than the folder TTL (30 s, `--folder-ttl`). A node keeps its inode number across listings. While storage can't be reached, a folder listed before keeps its last listing.
- **Names compare exactly**, as on Linux. Storage compares them without case, which save-back handles ("Save-back", step 3).
- **Owner, modes and times.** Every entry belongs to the view's owner (`--uid`, `--gid`: the agent's user). Storage keeps no modes: `chmod` and `utimes` change the view only and are never saved. A file's mtime is its `updatedAt`.
- **Hidden names** (`--hide`) never show from storage and are never saved back. For Claude Code's sandbox they are `.claude` and `.mcp.json`, as today.

## Reads

| Step | Requests to storage |
|---|---|
| `open` | None. The open pins the version the listing showed |
| First read of a small file (64 KiB or less) | None when the chunk cache has its content hash; else its manifest (`GET /v1/nodes/:id/manifest?version=`), which carries the content inline |
| First read of a range of a large file | Its manifest, once per version (kept in memory), then `GET /v1/chunks/:hash` for each chunk the range touches that isn't cached |
| Later reads | The kernel's page cache, then recent chunks in memory (64 MiB), then the chunk cache on disk |

- **The chunk cache is the sync engine's**: `<cache dir>/chunks`, indexed in its SQLite state, by BLAKE3 hash, 2 GB by default (`--cache-mb`), least recently used first. A small file's content is kept there under its content hash, so a later mount reads it without a request. A chunk is checked against its hash when it is downloaded and when it is read from the cache; a damaged one is dropped and downloaded again.
- **One download per chunk at a time.** Reads that need the same chunk (or manifest) wait for one fetch.
- **A file opened at a version keeps reading that version**, even after someone saves a newer one, until it is opened again. The kernel keeps a file's pages across opens while its version stays the same.

## Writes: the draft

Every change lands in the draft, a folder on the sandbox's own disk (`--draft`). Storage changes only at save-back.

| Change | In the draft |
|---|---|
| Write to a storage file, or truncate it | Copy-up, at the first write or truncate (not at `open`): its content is downloaded into the draft first, once. Truncating to 0 (`O_TRUNC`, `truncate`) downloads nothing. Opening to write checks the token's `write` at once |
| Create a file, folder or symbolic link | In the draft only |
| Delete a storage file or empty folder | It leaves the view: a whiteout keeps later listings from bringing it back. Save-back reports it, every time, and keeps it |
| Make an entry where one was deleted | It takes the deleted entry's place: a file there is saved as the deleted file's next version, and a folder made again holds what storage had, minus what was deleted from it |
| Rename a file | The file moves in the view. Save-back makes it a new file at its new path and reports the old path deleted, as today; a rename only in letter case renames it in storage |
| Rename onto a storage file (an editor's "write a temporary file, then rename it over the original") | The new content takes the original's place: save-back saves it as the original's next version, based on the version it replaced |
| Rename a folder from storage | Refused (`EXDEV`); tools then copy and delete. Folders made in the draft rename freely |
| `chmod`, `utimes` | In the view only |

- The draft holds at most `--max-draft-mb` (1 GiB by default); past it, writes fail with `ENOSPC`.
- The draft lives as long as the daemon. It isn't journaled: a daemon that dies loses the map of what changed (the files stay in `<draft>/objects`).

### Write scope

`--write-under <path>` (repeatable) keeps changes at or under those view paths, compared exactly. Elsewhere the view is as a root without `write`: files `0444`, folders `0555`, and every change refused at once (`EACCES`). Save-back skips anything outside them anyway ("This run can change files only in /Marketing/Spring launch."). Without the flag, changes go wherever the token has `write`. A task run's view is kept to its folder ("Runs").

## Save-back

`save_back()` turns the draft into versions. It applies the runner's rule (`contracts/agent-runs.md`, "A coding agent's run", step 5) to what the draft holds, so nothing is listed or read from storage to find changes:

1. **A changed file** is committed with the version it was based on (`baseVersion`): the one it was copied up from, or the one it replaced. If someone saved since (`409 conflict`), the agent's version is **not** saved: the path goes in `conflicts` ("Someone saved version 7 during the run.") and its draft stays. A file deleted or moved in storage meanwhile (`404`) is a conflict too ("It was moved or deleted during the run.").
2. A changed file whose content is its base's is not committed. A file renamed without changes is committed from the chunks storage already has: nothing is downloaded or uploaded again.
3. **A new file** is committed into its folder, making the folders the draft made. A name someone took meanwhile (`409 name_taken`) is a conflict ("Someone created a file with this name during the run."), or skipped when the view has another file with the same name in another case ("Another file has the same name in a different case, and the workspace treats them as one name.").
4. **Deleted files** are reported in `deleted` and kept. Every save-back reports them again, as a session's runs do (`contracts/agent-runs.md`, "Sessions"), until they are discarded.
5. **Limits**, the runner's: changed files first, then new ones, each in path order; at most 10,000 files and 500 MiB, and 100 MiB a file. Past them, files go in `skipped` with the reason.
6. **Not saved, silently:** names on the never-saved list (`.git`, `node_modules`, `.venv`, `__pycache__`, `.DS_Store`), hidden names, and everything in a repo folder.
7. **Not saved, in `skipped`:** files at the top of the view ("Files go inside a team folder."), files in new team folders ("A run can not create new team folders."), symbolic links ("Symbolic links are not saved."), and changes outside the write scope ("Write scope").
8. **Storage out of reach** (after the engine's retries) stops it: `error` says why, and the rest of the answer is what it did first.

After a save, a saved file's draft is clean: the view shows the new version and keeps its copy until it changes again. Conflicts and skipped files keep their drafts. `discard(paths)` (and `discard-all`) drops drafts: a changed file shows storage's version again, a new one goes, and a deleted one comes back.

`changes()` lists what a save-back would do, without a request:

| Field | |
|---|---|
| `path` | The view path, which is the storage path |
| `kind` | `changed`, `created` or `deleted` |
| `nodeId`, `baseVersion` | The storage file changed or deleted, and the version a change is based on |
| `size` | Bytes |
| `draft` | Where the content is in the draft; `null` for a file moved without changes |
| `renamedFrom` | For a rename only in letter case: the path storage has |

Save-back's answer:

| Field | |
|---|---|
| `saved`, `created`, `deleted` | Paths |
| `conflicts`, `skipped` | `[path, reason]` pairs |
| `error` | Set when save-back stopped early |

## Repo folders

A repo folder is a hole in the view at its real path: the view shows nothing from storage at or under it and saves nothing back from it. Git owns it (`contracts/github.md`, "Checkouts").

| Hole | What the view shows there |
|---|---|
| `--hole <path>=<local folder>` | The local folder, passed through: reads and writes go straight to it (a worktree checked out in the sandbox) |
| `--hole <path>` | An empty, read-only folder, to mount a worktree over (`mount --bind`, after the view is mounted, and unmounted before it) |

- `<path>` is a view path, such as `/Engineering/api`, whose folder storage has. A storage entry at that name is hidden while the hole is there.
- Holes are set when the view mounts, and added or removed while mounted: `View::add_hole` and `View::remove_hole`, or the control socket's `hole` and `unhole`. Adding one where the draft has changes is refused.
- **A dependency cache's files** (`contracts/agent-runs.md`, "Dependency caches", "With the workspace view"). A run's sandbox made from a cache's snapshot has the repo's dependency paths at the checkout's path on its own disk, which the mount would cover. So before a new daemon mounts, the runner moves what the disk has at each repo folder's path under `/workspace` into its local folder, when that folder is empty, and gives it to `otterflo-view` (the daemon reads and writes a repo folder as itself). A session's daemon that is still mounted keeps its folders as they are.
- Renaming into or out of a repo folder fails with `EXDEV`. Names in a repo folder must be UTF-8.

## Virtual files

`/AGENTS.md` and `/CLAUDE.md` are the workspace map (`contracts/workspace-map.md`, "Coding agents": at the view's root, `AGENTS.md` is the map and `CLAUDE.md` says to read it). Each comes from a file outside the view (`--virtual AGENTS.md=<file>`), read again whenever that file changes; without the file, the virtual file isn't there. They are read-only (`0444`): writing, truncating, deleting or renaming one is refused (`EACCES`), and a team folder with the same name is hidden. Since 2026-11-28 their text is the run context's `agentFiles` when it has them (`contracts/agents-anywhere.md`, "In a run"): none when it is null, the map when the API sends no `agentFiles` at all.

## Access and revocation

- **Checked every TTL.** An open, a listing, a lookup or a read from storage that comes more than the access TTL (30 s, `--access-ttl`) after the last check mints a token for it (`Engine::fresh_access`) and uses its roots. So access revoked in the API refuses opens within the TTL (`EACCES`). Storage tokens live 10 minutes; the view doesn't wait for them.
- **"Not signed in"** from the token callback refuses everything that opens or lists (`EACCES`).
- **Files already open** read nothing more from storage after a revocation; what the kernel has cached stays readable until the file is closed.
- **When the callback can't be reached,** the last roots are used for one more TTL, then opens fail (`EIO`) until it answers.

## Reporting reads

A shared chat hides what came after an agent read a folder some reader can't open (`contracts/chat-sharing.md`, "Hidden parts"). Reads through the view count, so the daemon keeps the share roots the view touched, and the control socket's `roots` hands them over: each root once, since the last `roots`. The runner asks every 2 seconds and sends what's new to the API ("Runs", step 4).

| Touched | Not touched |
|---|---|
| A folder in the root listed (`readdir`, or a listing for a lookup) | The view's root listed, and a team folder looked up from it: they show only the names of the folders the token lists, which the run's map shows already |
| An entry in the root looked up | A check the token refused: nothing was shown |
| A file in it opened, read or changed, a folder made in it, anything in it renamed or deleted | Virtual files and repo folders, which belong to no share root |
| **At every `roots`**, the roots of files open now: a file kept open can be read again through the kernel's cache without the daemon seeing it | |

A cached listing or file still costs an `open`, which the daemon sees, so a later run of a session that reads the same file again reports it again.

## Errors

| errno | When |
|---|---|
| `ENOENT` | Not in the view, or not any more |
| `EACCES` | The token doesn't allow it (no `read`, no `write`, revoked), a virtual file, or a repo folder's mount point |
| `EEXIST` | Making an entry over a name in use, or a rename with `RENAME_NOREPLACE` onto one |
| `ENOTEMPTY`, `EISDIR`, `ENOTDIR` | As usual |
| `EXDEV` | Renaming a folder from storage, or into or out of a repo folder |
| `ENOSPC` | The draft is full |
| `EFBIG` | Past 16 GiB a file |
| `EINVAL` | A name that isn't UTF-8 or that storage doesn't allow, `RENAME_EXCHANGE` |
| `EIO` | Storage or the token callback can't be reached after retries, or a chunk failed its hash twice |

## The daemon

```sh
otterflo-fuse mount --workspace <id> --cache <dir> --draft <dir> \
  (--token-url <url> | --token-file <file>) [--storage-url <url>] \
  [--uid <n> --gid <n>] [--allow-other] [--hide <name>]... \
  [--hole <path>[=<dir>]]... [--virtual <name>=<file>]... [--write-under <path>]... \
  --control <socket> <mountpoint>
```

It prints one JSON line when the view is mounted, `{ "mounted": "<mountpoint>", "ms": 38.2 }`, and unmounts on `SIGINT`, `SIGTERM` or the control socket's `unmount`. The crate's README has every flag.

### Tokens

| Flag | The callback |
|---|---|
| `--token-url <url>` | `POST <url>` with `{}`. `200` `{ "token": "…", "storageUrl"?: "…" }`; `401` or `403` means not signed in |
| `--token-file <file>` | The file holds `{ "token", "storageUrl"? }` or the bare token, read again on every refresh. Replace it whole (write a new file, then rename it over the old one) before the token expires. A missing or empty file means not signed in |
| `--api-url <url>`, with `OTTERFLO_API_KEY` | Development and tests only: mints tokens from the product API with a workspace key |

`--storage-url` replaces the answers' `storageUrl`. A token is asked for when the last is a minute from expiry, after a `401`, and at every access check.

### Control socket

`--control <socket>`: a Unix socket, `0600`, one JSON request per line, one JSON answer per line. `otterflo-fuse <command> --control <socket>` sends one and prints the answer.

| Request | Command | Answer |
|---|---|---|
| `{ "op": "status" }` | `status` | Counters: `inodes`, `listings`, `manifests`, `chunkDownloads`, `bytesDownloaded`, `chunkDiskHits`, `chunkMemoryHits`, `smallFileCacheHits`, `accessChecks`, `copyUps`, `draftFiles`, `draftBytes` |
| `{ "op": "changes" }` | `changes` | `{ changes: [Change] }` |
| `{ "op": "save-back" }` | `save-back` | The save-back answer. One runs at a time |
| `{ "op": "discard", "paths": [...] }` | `discard <path>...` | `{ discarded: [path] }` |
| `{ "op": "discard-all" }` | `discard-all` | `{ discarded: [path] }` |
| `{ "op": "hole", "path", "local"? }` | `hole <path> [<dir>]` | `{ ok: true }` or `{ error }` |
| `{ "op": "unhole", "path" }` | `unhole <path>` | `{ ok: true }` or `{ error }` |
| `{ "op": "roots" }` | `roots` | `{ roots: [rootId] }`: the share roots touched since the last `roots` ("Reporting reads") |
| `{ "op": "unmount" }` | `unmount` | `{ ok: true }`, then the daemon unmounts and exits |

A request that can't be parsed answers `{ "error": "not a request: …" }`.

## Runs

**Built 2026-11-27; the default on E2B since 2026-11-28** (`WORKSPACE_VIEW=fuse`, decided by the founder: FUSE in E2B only). `copy` copies a task run's folder in as before (`contracts/agent-runs.md`, "A coding agent's run"); it is Docker's only way, and E2B's with `WORKSPACE_VIEW=copy`. `fuse` mounts this view instead, for coding agents' runs in E2B sandboxes. Docker sandboxes always copy: they get no devices and no capabilities, and `fuse` with Docker is ignored with a warning. The built-in agent never gets a view: it works through the MCP server's tools only. Proposed 2026-11-28 (`contracts/run-locations.md`, "The workspace's files there"): on a person's or team's server, the daemon runs on the host and the sandbox bind-mounts its folder, still with no device or capability.

| What wiring the view in needs | |
|---|---|
| 1. FUSE in the sandbox | Built 2026-11-28. The coding agents' E2B templates have a setuid `fusermount3` (the `fuse3` package), `user_allow_other` in `/etc/fuse.conf`, the system user `otterflo-view` and the `otterflo-fuse` binary; E2B's kernel has `/dev/fuse` (`contracts/agent-runs.md`, "Templates"). A template without them (an older build) fails the run before the agent starts ("This sandbox can't mount the workspace view: its template has no FUSE…"). The agent's processes get no capability: only the daemon mounts, as `otterflo-view`, through the setuid helper, so the agent's user can read and write through the view but can't unmount it or signal the daemon |
| 2. The daemon apart from the agent | Built. As root, the runner makes the system user `otterflo-view` when the template has none, and its folders: `/var/lib/otterflo-view` (`0700`: the cache, the draft, repo folders) and `/run/otterflo-view` (`0700`: the token file, the control socket, the log, the map). It starts the daemon with `setsid -f runuser -u otterflo-view -- otterflo-fuse mount …`, with `--uid` and `--gid` of the agent's user and `--allow-other`. So the agent reads and writes through the view, and can't read the cache or the token, write the draft around the view, or reach the socket |
| 3. No storage credentials in the sandbox | Built: the runner's storage proxy (`contracts/agent-runs.md`, "Storage proxy"). The daemon's `--token-file` holds a view token for the proxy, and `--storage-url` is the proxy |
| 4. Run tokens with the person's roots | Built (`contracts/access-token.md`, "Run tokens") |
| 5. Revocation | Every 20 seconds the runner asks the API for a new storage token for the run, with no cache, and writes the view token made from it. A root the person lost is gone from the next one, and the view reads the file again at its next access check: opens there stop within about 50 seconds (20 plus the access TTL). The proxy swaps in the same storage token, so storage refuses the root then too. A refusal (the person left the workspace, or lost the task's folder) empties the token file, and everything that opens or lists is refused (`EACCES`) |
| 6. Start and end of a run | Built: "A run with the view", below |
| 7. Repo folders | Built: a hole for each of the run's repo mounts onto `/var/lib/otterflo-view/repos/<mount id>`, at mount (`--hole`) or with `hole` for one a later run of the session has. The checkout steps run as they are. Not tried live yet |
| 8. The workspace map | Built: `--virtual AGENTS.md=… --virtual CLAUDE.md=…`, from files the runner writes for every run in `/run/otterflo-view/map` |
| 9. Claude Code | `--hide .claude --hide .mcp.json` |
| 10. Images | Built 2026-11-28, with item 1: the binary (it links only libc), built in the template, and `fuse3` for the setuid helper. The runner makes the folders above at mount |

### A run with the view

1. **Mount.** The runner opens the run on its storage proxy and writes the run's first view token into the token file. Its daemon may be mounted already: a session's sandbox keeps it between runs, with its draft, so the runner first asks the control socket for `status` (as root). Without an answer it starts the daemon at `/workspace`, with the run's holes and virtual files, and waits up to 15 seconds for the mount. A daemon that doesn't mount fails the run with the end of its log.
2. **Where the agent works.** The view is the whole tree at `/workspace`. A task run's agent starts in its folder, such as `/workspace/Marketing/Spring launch`; a chat run's in `/workspace`. Every path under `/workspace` is the workspace path after it, so a coding agent's file tools name their folders in `step.started` `input`, in chat runs too.
3. **Writes.** A task run changes files in its folder only (`--write-under`, "Write scope"); its token writes only the folder's share root anyway. A chat run changes nothing through the view, whose token has no `write`: it changes files through the MCP server's tools, with their approvals.
4. **Reads reported.** Every 2 seconds, and before save-back, the runner asks for `roots` and sends the roots it hasn't sent for the run in `view.roots` (`contracts/agent-runs.md`, "Events"); the API records them in `run_roots`. The same request tells the runner the daemon is alive: after three in a row without an answer (about 6 seconds), the agent is stopped and the run fails: "The workspace view stopped working, so the agent could no longer read or save files. What it changed since the last save is lost."
5. **Save-back.** The agent's processes are stopped first (`SIGSTOP`, as in copy mode); then `save-back` through the socket, whose answer is the run's: `saved`, `created`, `deleted`, `conflicts` and `skipped` as they are, and `error` as the run's "The changed files could not be saved: …". Conflicts and skipped files stay in the draft, for the session's next run.
6. **End.** The run closes on the proxy and the token file is emptied, so nothing the agent left running reads or saves anything until the next run of the session writes a new token.
7. A daemon that is gone at the start of a later run (a sandbox resumed from its disk, without its memory) is started again. Its draft's map of changes is lost ("Writes: the draft"): what an earlier run couldn't save is not saved.

A session's sandbox made with the other `WORKSPACE_VIEW` is replaced at its next run, as one with another image is (`contracts/agent-runs.md`, "Which session a run gets").

## Measurements

`OTTERFLO_FUSE_BENCH=1` (crate README, "Tests") mounts a synthetic workspace on the dev stack: 100,000 small files (1 to 16 KiB) and 24 files of 128 MiB in 1,104 folders, about 4.1 GB. On 2026-11-27 it mounted in 38 ms, read a small file the first time in 1.4 ms (one manifest) and again in 0.04 ms, and listed every folder (101,133 entries) in 2.8 s with the daemon at 198 MiB. The crate's README has the rest.
