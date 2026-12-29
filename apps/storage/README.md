# otterflo-storage

The storage service: the file tree, file contents (chunks in object storage: a local folder, AWS S3, Cloudflare R2, Backblaze B2, Otterflo Cloud or another S3-compatible service, encrypted on the server when `STORAGE_ENCRYPTION` is on), history (versions and Rewind), the live change feed, and the live view: who is where, and pages several people edit at once. The wire contracts are `contracts/storage-api.yaml`, `contracts/access-token.md`, `contracts/change-events.md`, `contracts/object-storage.md` and `contracts/live.md` at the repository root.

## Running it

**In Docker** (the default): `make up`, or just this service with `scripts/compose.sh up -d --wait storage`. cargo-watch rebuilds it when the Rust sources change. Through nginx it is http://storage.otterflo.localhost:4300.

**On the host:** run `make infra`, copy the repository's `.env.example` to `.env` at the root (docs/development.md, "Environment variables"), then `cargo run -p otterflo-storage`. Debug builds read the root `.env`, then this folder's old `.env` while it's there. It listens on http://localhost:4303.

The service starts without the product API: it fetches the API's signing keys on the first request that needs them. It does need its object storage: after migrating the database it opens the storage key (with encryption on), writes, reads and deletes a probe object, and checks that a chunk the database records is in the store, and stops with a plain message naming the likely cause when a step fails ("Storage" below). `GET /health` answers once that check has passed.

## Environment

| Variable | Required | Meaning |
|---|---|---|
| `STORAGE_PORT` | no (4303) | HTTP port |
| `DATABASE_URL` | yes | Postgres. Tables live in the `storage` schema, created by the embedded migrations in `migrations/` on start |
| `REDIS_URL` | no | Change events are added to the Redis Stream `otterflo:changes`. Unset: they are not |
| `STORAGE_BACKEND` | no (`s3`) | Where chunks are kept: `local`, `s3`, `r2`, `b2` or `otterflo-cloud` ("Storage" below) |
| `STORAGE_LOCAL_DIR` | with `local` | The folder chunks are kept in. Created if missing |
| `S3_BUCKET` | with `s3`, `r2`, `b2` | Bucket for chunks (`ws/<workspaceId>/chunks/<hash[0..2]>/<hash>`) |
| `S3_REGION` | with `b2`, and `s3` on AWS | The bucket's region. `s3` falls back to `AWS_REGION`, then to `us-east-1` with `S3_ENDPOINT`; `r2` uses `auto`. versitygw accepts only its own region (`us-east-1` by default) |
| `S3_ENDPOINT` | no | An S3-compatible service for `s3` (versitygw locally, MinIO, Wasabi). Unset: AWS S3. With `r2` or `b2`, replaces the endpoint the preset works out. Plain `http://` is allowed only for an `http://` endpoint |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | with `r2`, `b2` | Object storage keys, both or neither. Without them, `s3` uses the machine's own AWS credentials |
| `R2_ACCOUNT_ID` | with `r2` | The Cloudflare account ID. The endpoint is `https://<account>.r2.cloudflarestorage.com` |
| `R2_JURISDICTION` | no | `eu` or `fedramp`, for a bucket created with that jurisdiction |
| `API_INTERNAL_URL` | no (`http://api:4302`) | With `otterflo-cloud`: where the storage service asks the product API for its bucket and short-lived keys (`POST /internal/cloud/storage-credentials`, with `SERVICE_TOKEN`) |
| `STORAGE_ENCRYPTION` | no (`on` with `otterflo-cloud`, else `off`) | Encrypt chunks before they leave the server ("Encryption" below) |
| `STORAGE_ENCRYPTION_KEY_FILE` | no (`/var/lib/otterflo/storage-key`) | The storage key, all its versions. Made on the first start with encryption on (mode 600). Never logged; back it up outside the server |
| `JWKS_URL` | yes, unless `DEV_JWKS_JSON` | The product API's public keys |
| `TOKEN_ISSUER`, `TOKEN_AUDIENCE` | no (`otterflo-api`, `otterflo-storage`) | Expected `iss` and `aud` |
| `SERVICE_TOKEN` | yes | Shared secret for `/internal/v1/*`. Download links are signed with a key derived from it, so changing it ends every link |
| `CORS_ORIGINS` | no | Comma-separated origins allowed to call the API from a browser |
| `COMMIT_READBACK_LIMIT` | no (`8`) | Commits that may read their chunks back at once on this instance; more get `503` with `Retry-After` |
| `COMMIT_READBACK_LIMIT_PER_WORKSPACE` | no (`2`) | The same, per workspace |
| `COMMIT_READBACK_BYTES_PER_MINUTE` | no (16 GiB) | Bytes one workspace's commits may read back a minute on this instance; past it, `503` with `Retry-After` |
| `WORKSPACE_STORAGE_LIMIT_BYTES` | no (none) | What one workspace may store, in bytes (`5000000000` is 5 GB): each chunk once and every version's inline content. At the limit, new chunks and inline versions get `403 plan_limit` |
| `LIVE` | no (`on`) | The live view (`GET /v1/live`, "Live view" below). `off`: the route answers `404` and the web app stays on versions |
| `RUST_LOG` | no (`info,otterflo_storage=debug`) | Log filter |
| `DEV_JWKS_JSON` | development only | A JWK Set that replaces the `JWKS_URL` fetch. Debug builds only; release builds refuse to start with it set |
| `DEV_SIGNING_KEY` | development only | The private key `dev-token` signs with |

## Storage

`STORAGE_BACKEND` picks where chunks are kept. [docs/self-hosting/storage.md](../../docs/self-hosting/storage.md) sets up each one; `contracts/object-storage.md` has every rule.

| `STORAGE_BACKEND` | Settings |
|---|---|
| `local` | `STORAGE_LOCAL_DIR` |
| `s3` (the default) | `S3_BUCKET`, `S3_REGION`; keys optional on AWS (instance role, web identity, `AWS_*` variables); `S3_ENDPOINT` for other S3-compatible services |
| `r2` | `R2_ACCOUNT_ID`, `S3_BUCKET`, keys |
| `b2` | `S3_REGION` (such as `us-west-004`), `S3_BUCKET`, keys. Set the bucket's lifecycle to "Keep only the last version of the file", or deleted chunks keep billing |
| `otterflo-cloud` | `SERVICE_TOKEN` (`API_INTERNAL_URL`): the bucket and keys come from the product API, refreshed 5 minutes before they expire ([docs/self-hosting/otterflo-cloud.md](../../docs/self-hosting/otterflo-cloud.md)) |

Development uses `s3` with versitygw (`S3_ENDPOINT`), without encryption: the `objects` service in `.docker/docker-compose.dev.yml`.

```sh
cargo run -p otterflo-storage -- check
```

runs the start-up storage check on its own: write, read, range read and delete of a probe object, with a plain message when a step fails.

```sh
cargo run -p otterflo-storage -- migrate --to target.env [--dry-run] [--workspace <id>]
```

copies every chunk to the backend `target.env` describes (the same variables; `--to KEY=VALUE` works too). It skips chunks the target already has, so it is safe to stop and run again, checks each chunk's hash as it reads it, and reads a sample back from the target at the end. Either side may be encrypted: an encrypted source is listed from the database (`DATABASE_URL`) and decrypted, an encrypted target encrypts, and hashes are checked on the plaintext.

### Encryption

With `STORAGE_ENCRYPTION=on`, `src/encryption/` seals every chunk before it reaches the store: AES-256-GCM in 64 KiB segments under a key for that chunk alone, at an HMAC name, so the store sees neither content nor hashes. Range reads fetch only the segments that hold the range. `contracts/object-storage.md`, "Encryption", is the exact format; [docs/self-hosting/storage.md](../../docs/self-hosting/storage.md), "Encryption", is the operator's guide.

| Command | What |
|---|---|
| `otterflo-storage key create` | Makes `STORAGE_ENCRYPTION_KEY_FILE` (version 1, mode 600) |
| `otterflo-storage key export` | Prints the key file, for a backup |
| `otterflo-storage key rotate` | Adds a version; the running service picks it up within 10 seconds |
| `otterflo-storage rekey --from <version> [--dry-run] [--jobs <n>]` | Rewrites that version's chunks with the current one (needs `DATABASE_URL`) |
| `otterflo-storage key drop <version>` | Removes an old version once no chunk uses it (needs `DATABASE_URL`) |

The crypto is aws-lc-rs's (AES-256-GCM, HKDF-SHA256, HMAC-SHA256), the library the service already uses for TLS: no new crate.

## Live view

`GET /v1/live` (`contracts/live.md`) is one WebSocket per tab: the workspace's presence and the rooms the tab joins. Its token travels as the subprotocol `bearer.<token>`, as on the feed, and the first frame must be `hello`.

- **Presence** (`src/live/presence.rs`): every session sees the others, cut for each viewer by what its token may list: which file someone has open goes only to sessions that can list its root. Each person present gets a color index (0 to 7). A dropped socket stays listed as `reconnecting` for 30 seconds, and a tab that comes back within them keeps its entry.
- **Rooms** (`src/live/room.rs`, one task each): awareness for any file, in the y-protocols format, with each entry's `user.userId` checked against its session. A page room (a markdown file of at most 2 MiB) also holds a Yjs document on `yrs`. Its first session with `write` seeds it from the file's latest version, exactly once per generation; one session, the writer, serializes it and sends `flush`, which saves a version as `PUT /v1/nodes/{id}/content` does, by the person who edited most recently, with everyone who edited in `editors`. Versions saved outside the room arrive from the feed's hub as `outside`, and the writer merges them.
- **Snapshots** (`src/live/snapshots.rs`): each page room's document is written to `storage.live_rooms` at most every 2 seconds while it changes and when it closes, so a restart keeps every room's generation. The row is also the room's lease: one instance holds a room, renewing every 10 seconds, and a join on another instance while the lease is live closes with 4409.
- Limits: 20 rooms a session, 50 sessions a room, 4 MiB frames, 2 MiB pages, 8 MiB of Yjs state; 60 sync frames a second (bursts of 120), 20 awareness frames and 5 `view` messages, and every other frame (unknown, invalid or oversized ones included) 20 a second. Past a rate the session gets `rate_limited` and close code 4429.
- Memory: 10 sockets a person and 1,000 a workspace (more close with 1013); 40 rooms a person across their sockets, 16 of them page rooms; 64 page rooms and 1,000 presence rooms in memory a workspace, counted apart, where empty ones close early to make way; pages charged at 60 times their Yjs state (the most any shape of page was measured to cost in memory), 512 MiB a workspace and 1.5 GiB an instance, sized for a 4 GiB host (a page that takes either past it leaves with `too_large`); 4 awareness client ids a session in a room, of at most 16 KiB each; 16 MiB waiting for a socket, which must take each frame within 10 seconds (otherwise the session ends, and its client reconnects).
- A move or a delete always reaches its room: when the room's inbox is full, it gets a flag to look its file up again on its next tick. A session closing (an expired token, say) leaves its rooms first, then sends what was already queued for at most a second.
- Updates that depend on changes the room doesn't have are refused (`error` `invalid`): the room never keeps them waiting. Everything yrs does with what a client sent runs under `catch_unwind`; a document yrs fails on is let go unsaved, and its sessions rejoin from the last snapshot.
- Logs record joins, seeds, saves and closes by node and session, never document text or awareness contents.

## Tokens without the product API (development only)

```sh
cargo run -p otterflo-storage -- dev-keygen
```

prints a `DEV_SIGNING_KEY` and the matching `DEV_JWKS_JSON`. Add both lines to the root `.env` (the Docker service gets these two by name) and restart. Then create a workspace and a share root with the service token, and mint a token for that workspace:

```sh
curl -X POST localhost:4303/internal/v1/workspaces -H 'authorization: Bearer local-only-service-token' \
  -H 'content-type: application/json' -d '{"workspaceId":"0b9c6c1e-0000-4000-8000-000000000001","name":"Acme"}'
cargo run -p otterflo-storage -- dev-token --ws 0b9c6c1e-0000-4000-8000-000000000001
```

`dev-token` takes `--sub`, `--name`, `--agent <id>=<name>`, `--run <run id>` (with `--agent`), `--device <name>` (the `dev` claim, at most 64 characters), `--ttl <seconds>` and repeatable `--root <rootId or *>=list,read,write` (default: every root, every action). `cargo run -p otterflo-storage -- help` lists them. Remove the two lines from the root `.env` to use the API's keys again.

The dev commands and `DEV_JWKS_JSON` exist only in debug builds.

## Tests

```sh
make infra
cargo test --workspace
```

The integration tests need Postgres, Redis and versitygw from `make infra` (or `DATABASE_URL`, `REDIS_URL` and `OTTERFLO_TEST_S3_ENDPOINT`). Each test creates its own database on that server and drops it afterwards; the Redis test writes to a throwaway stream key. Object storage is in memory in most tests. `tests/backends.rs` runs the service on a local folder and on versitygw (under a new workspace's prefix in the dev bucket, deleted afterwards), checks the storage check's messages against a fake S3 (`tests/common/fake_s3.rs`), and migrates between a local folder and versitygw.

`tests/encryption.rs` runs the service on an encrypted local folder, checks the key check's messages and the database check, rotates the key and runs `rekey` and `key drop` as a process, migrates between plain and encrypted stores (local folders and versitygw, with the same fixed test key in the shared dev bucket), and measures the format's overhead. `tests/cloud.rs` runs `otterflo-cloud` against a fake of the product API's credentials route (`tests/common/fake_api.rs`) and the fake S3: the start-up messages, the refresh before the credentials expire, and `503` once they run out.

`tests/live.rs` runs the live view over real WebSockets with a Yjs client: presence cut by access, one seed under concurrent joins, read-only sessions, saves with `createdBy` and `editors`, an agent's version as `outside`, a second instance (4409, then a restart that keeps the generation), token refresh, and the limits and close codes.

`tests/live_backends.rs` runs the check and `migrate` against real AWS S3, R2 and B2 buckets. It is opt-in: `#[ignore]`, and each provider needs a settings file named by `OTTERFLO_LIVE_S3`, `OTTERFLO_LIVE_R2` or `OTTERFLO_LIVE_B2` (its header says how). Ask before running it: it makes real requests with real keys.

## Layout

| Path | What |
|---|---|
| `src/routes/` | HTTP handlers, one file per area (tree, nodes, files, downloads, sync, internal, feed, live) |
| `src/ops.rs` | Changes to the tree: one transaction each, with its change event |
| `src/db.rs` | Queries |
| `src/ingest.rs` | Server-side chunking of uploads |
| `src/chunks.rs` | Storing uploaded chunks, and sweeping the ones no version uses |
| `src/backend.rs` | `STORAGE_BACKEND` and its presets; building the object store |
| `src/cloud.rs` | `otterflo-cloud`: credentials from the product API, kept fresh |
| `src/encryption/` | The encryption format (`format.rs`), the storage key and its derivations (`keys.rs`), the encrypting store layer (`store.rs`), the key check (`mod.rs`) |
| `src/store.rs` | Storage as the service opens it: backend, credentials, encryption, then the checks |
| `src/probe.rs` | The storage check and its plain-words explanations |
| `src/migrate.rs` | `otterflo-storage migrate` |
| `src/rekey.rs` | `otterflo-storage rekey`, and the scan `key drop` runs |
| `src/feed.rs` | The WebSocket feed and the `LISTEN otterflo_changes` fan-out |
| `src/live/` | The live view: sessions (`session.rs`), presence and each workspace's rooms (`presence.rs`), rooms and their Yjs documents (`room.rs`), awareness (`awareness.rs`), snapshots and leases (`snapshots.rs`), the messages (`wire.rs`) |
| `src/relay.rs` | The Redis Stream relay (outbox table, at-least-once) and stream trimming |
| `src/auth.rs` | Access tokens (EdDSA JWTs, JWKS cache) and the service token |
| `src/downloads.rs` | Download links: their tickets (HS256 JWTs the service signs itself) and `Content-Disposition` |
| `src/dev.rs` | Development-only key and token tools |
| `migrations/` | The `storage` schema |

## Migrations

Migrations only add: new tables, columns and indexes, never a drop or a rename. A binary older than the database skips the migrations it doesn't know, so rolling back is deploying the previous binary. Never rename or change a migration once it has run anywhere; add a new one.

## Limits and housekeeping

- Files and folders are at most 100 levels below their share root, and a file is at most 16 GiB (`contracts/storage-api.yaml`).
- A workspace's changes run one at a time. On each instance at most two hold a database connection; the others wait up to 5 seconds, then get `503`. A statement in a change may run 30 seconds, any other statement 60 seconds, and a commit 10 minutes.
- Commits that read chunks back (to check `contentHash`) hold up to about 80 MiB and a core each, so only `COMMIT_READBACK_LIMIT` run at once, and `COMMIT_READBACK_LIMIT_PER_WORKSPACE` per workspace. The rest get `503` with `Retry-After: 5`. They hash on a blocking thread, and a workspace's read back at most `COMMIT_READBACK_BYTES_PER_MINUTE`. A file over 64 MiB may be at most 16 times the bytes of its distinct chunks (`413 too_large`), so one chunk named thousands of times can't make a huge file to hash.
- `WORKSPACE_STORAGE_LIMIT_BYTES`, when set, caps what each workspace stores. Its total is read again at most every 30 seconds, so instances side by side may each let a few seconds' uploads past it.
- Uploaded chunks that no version uses count toward the workspace's usage, and are deleted 24 hours after their last upload (swept every 10 minutes, one instance at a time).
- A deleted file or folder keeps its versions and their chunks, which go on counting toward the workspace's usage. It can be brought back (`POST /v1/nodes/{nodeId}/undelete`) with what was deleted in the same change, up to 2,000 files, since the workspace's other changes wait meanwhile.
- A change is announced to the other instances (`NOTIFY otterflo_changes`) after it commits, outside its transaction.
- The Redis Stream `otterflo:changes` is trimmed every 5 minutes to what its consumer groups haven't acknowledged (`contracts/change-events.md`).
- The token signing keys are fetched again in the background once they are 10 minutes old.
- The live feed takes its token as a WebSocket subprotocol (`bearer.<token>`), so it stays out of URLs and logs. `access_token` in the query string still works for one release, with a warning.
- Live rooms' snapshots are swept every 10 minutes: clean ones a day after their room closed, or once their file is deleted, and ones with unsaved edits after 30 days.
