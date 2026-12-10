# otterflo-fuse

A lazy, per-person view of an Otterflo workspace as a folder, for agents' sandboxes: the whole tree the person can open, listed on demand, read by chunk, written to a draft that saves back as versions. Linux, through FUSE. The contract is `contracts/workspace-view.md`.

License: MIT (`LICENSE`), like `crates/otterflo-chunk` and `crates/otterflo-sync`.

It is built on the sync engine (`crates/otterflo-sync`): the engine's storage client (retries, `401` refresh), its tokens and its chunk cache. The engine's `engine/view.rs` adds what a view needs: listings stored nowhere, manifests, checked chunks, a fresh token's roots, and commits that report conflicts instead of keeping both.

The runner mounts it in E2B sandboxes with `WORKSPACE_VIEW=fuse`, E2B's default since 2026-11-28, when FUSE went into the product's E2B templates: the contract's "Runs" has how, and what is still to do.

## Layout

| File | What |
|---|---|
| `src/view.rs` | `View`: the tree of inodes, listings, the draft, repo folders, virtual files, and every operation by inode (no FUSE types) |
| `src/save.rs` | `changes()`, `save_back()`, `discard()`: the draft to versions, with the runs' conflict rule and what a run may save (`crates/otterflo-save-rules`, the same as the runner's copy mode) |
| `src/reader.rs` | Reads by chunk: manifests and chunks in memory, the engine's cache on disk, one download per chunk at a time |
| `src/access.rs` | Access checks every TTL, from a token minted for the check: revocation |
| `src/config.rs` | `ViewConfig`, its limits, holes and virtual files |
| `src/fs.rs` | The FUSE front end (`fuser`, Linux only) |
| `src/credentials.rs` | Storage tokens from a URL or a file |
| `src/control.rs` | The control socket |
| `src/bin/otterflo-fuse.rs` | The daemon and the control commands |
| `src/testing.rs` | A fake storage service and fake credentials, for the unit tests |
| `tests/mount.rs` | Real mounts against the dev stack, and the benchmark |

## The daemon

```sh
otterflo-fuse mount --workspace <id> --cache <dir> --draft <dir> --token-file <file> \
  --storage-url <url> --control <socket> <mountpoint>
otterflo-fuse save-back --control <socket>
```

| Flag | Default | What |
|---|---|---|
| `--workspace <id>` | required | The workspace; tokens for another are refused |
| `--cache <dir>` | required | The engine's state and chunk cache. Keep it between mounts: chunks and small files are read from it without a request |
| `--draft <dir>` | required | Where changes go until save-back |
| `--token-url <url>` | | Tokens: `POST <url>` with `{}` answers `{ token, storageUrl? }`; `401`/`403` is "not signed in" |
| `--token-file <file>` | | Tokens: the file holds `{ token, storageUrl? }` or the token, read again on every refresh; gone or empty is "not signed in" |
| `--api-url <url>` | | Development only: mints tokens with `OTTERFLO_API_KEY` |
| `--storage-url <url>` | the token's | The storage service (in a sandbox, the runner's storage proxy) |
| `--cache-mb <n>` | 2000 | The chunk cache's cap |
| `--max-draft-mb <n>` | 1024 | The draft's cap (`ENOSPC` past it) |
| `--uid <n>`, `--gid <n>` | this process's | The owner every entry shows: the agent's user |
| `--folder-ttl <s>` | 30 | A folder is listed again after this long |
| `--access-ttl <s>` | 30 | Access is checked again after this long: a revoked root's opens stop within it |
| `--hide <name>` | | Never shown from storage, never saved (`.claude`, `.mcp.json` for Claude Code: `otterflo_save_rules::hidden_for`, which copy mode hides too) |
| `--hole <path>[=<dir>]` | | A repo folder: `<dir>` passed through, or an empty mount point |
| `--virtual <name>=<file>` | | A read-only file at the root, read again when `<file>` changes (`AGENTS.md`, `CLAUDE.md`) |
| `--write-under <path>` | anywhere the token writes | Changes only at or under this view path (repeatable): a task run's folder |
| `--control <socket>` | | The control socket (`status`, `changes`, `save-back`, `discard`, `discard-all`, `hole`, `unhole`, `roots`, `unmount`) |
| `--allow-other` | off | Let other users (the agent's) use the mount |
| `--threads <n>` | 4 | Threads reading FUSE requests; the work runs on Tokio |

On mount it prints `{ "mounted": "<mountpoint>", "ms": … }` and unmounts on `SIGINT`, `SIGTERM` or `unmount`. `RUST_LOG=otterflo_fuse=debug` logs more. On macOS the library and its tests build and run; `mount` says it needs Linux.

## Tests

```sh
cargo test -p otterflo-fuse
```

The unit tests (`src/view/tests.rs` and each module's) run a real engine against a fake storage service that counts every request: listing only what is looked at, reads fetching only the chunks they touch (and each once), the cache across mounts (and a damaged chunk), copy-up at the first write and truncation without a download, draft writes and save-back, conflicts (someone saved, a name taken, a file gone), deletes reported and kept, what a run may save (a team's AGENTS.md, memory files and icon lines kept as storage has them, and the cases `crates/otterflo-save-rules` shares with the runner's copy mode and the API), a folder removed and made again, renames (onto a file, in case, folders refused), revocation within the TTL, read-only team folders, the write scope, the share roots reported as touched, virtual files, repo folders, hidden and never-saved names, the limits, the draft's cap, discard, the token callbacks and the control socket. `make test` runs them.

### Mount tests

They mount for real, so they need `/dev/fuse` and the right to mount. Give those to a throwaway test container only, never to the product's compose services or sandboxes. From the repository root, with the dev stack up (`make up`):

```sh
docker run --rm --device /dev/fuse --cap-add SYS_ADMIN --network otterflo_default \
  -v "$PWD":/repo -v otterflo_cargo-registry:/usr/local/cargo/registry -v otterflo_cargo-target:/repo/target \
  -e OTTERFLO_FUSE_TESTS=1 -w /repo otterflo-rust-dev:local \
  cargo test -p otterflo-fuse --test mount -- --nocapture
```

Without `OTTERFLO_FUSE_TESTS=1` they say so and pass. Each signs up a new person with a workspace of their own on the dev stack's API (`OTTERFLO_API_URL`, default `http://api:4302`) and reaches storage directly (`OTTERFLO_STORAGE_URL`, default `http://storage:4303`):

- **A mounted view**: listings, a 4 KiB read of a 6 MiB file (at most 2 chunks), writes and an editor's rename-over in the draft, `EXDEV` and `EACCES` where they belong, a repo folder, save-back's lists checked in storage, unmount.
- **A revoked token**: `--token-file` with `--access-ttl 1`; once the file is gone, opens fail with `EACCES` within about a second.

### The benchmark

Add `OTTERFLO_FUSE_BENCH=1` (and build with `--release`) to the command above, with `bench` as the filter. The first run makes the synthetic workspace on the dev stack, which takes a while and leaves its account in `target/tmp/otterflo-fuse-bench.json` for the next runs: 4 team folders, 1,104 folders, 100,000 small files (1 to 16 KiB, `.gz`, so search doesn't read them) and 24 files of 128 MiB. It prints a JSON report and writes it to `target/tmp/otterflo-fuse-bench-report.json`.

Measured on 2026-11-27 (a Mac's Docker VM, release build, the dev stack in the same VM):

| What | Measured |
|---|---|
| The workspace | 100,024 files in 1,104 folders: 100,000 small (870 MB) and 24 of 128 MiB (3.2 GB) |
| Mount: the process started to the view mounted | 38 ms (35 ms in the daemon: one token minted, nothing listed) |
| A new mount on the same cache | 20 ms |
| First `ls` of the root (one listing) | 89 ms, of which storage's root listing is about 60 ms |
| First `ls` of a folder of 100 files | 7.8 ms (p50), 13 ms (p95) |
| First read of a small file, its folder listed | 1.4 ms (p50), 4.5 ms (p95): one manifest |
| The same file again (the kernel's cache) | 0.04 ms (p50), 0.07 ms (p95) |
| The same file on a new mount (the chunk cache on disk, no request) | 0.12 ms (p50), 0.21 ms (p95) |
| First 64 KiB at an offset in a 128 MiB file | 5.0 ms (p50), 7.8 ms (p95): its manifest and one chunk |
| The same 64 KiB again | 0.003 ms |
| A 128 MiB file read in order, cold / warm | 257 MB/s / 8.9 GB/s |
| Every folder listed and every entry stat'ed (`find`, 101,133 entries) | 2.8 s, 1,110 listings |
| The daemon's memory: mounted / after the reads / after the walk (peak) | 10 MiB / 157 MiB / 198 MiB (216 MiB). The reads fill the 64 MiB of chunks kept in memory; each listed entry costs about 0.5 KiB |

Nothing is downloaded up front: the mount's only request is the token, so its time doesn't grow with the workspace. Sequential reads fetch one chunk at a time (no read-ahead of chunks yet), which is what bounds the cold throughput.

## Not yet

- A journal for the draft: a daemon that dies loses the map of its changes (the files stay in `<draft>/objects`).
- The change feed: folders are listed again after their TTL rather than when they change.
- Moving or renaming folders from storage in place (`EXDEV` for now), and moves that keep a file's history (a rename is a new file and a delete, as runs save today).
- Prefetching the next chunks of a file read in order.
