# otterflo-storage

The storage service: the file tree, file contents (chunks in object storage: a local folder, AWS S3, Cloudflare R2, Backblaze B2 or another S3-compatible service), history (versions and Rewind) and the live change feed. The wire contracts are `contracts/storage-api.yaml`, `contracts/access-token.md`, `contracts/change-events.md` and `contracts/object-storage.md` at the repository root.

## Running it

**In Docker** (the default): `make up`, or just this service with `docker compose -f .docker/docker-compose.dev.yml up -d --wait storage`. cargo-watch rebuilds it when the Rust sources change. Through nginx it is http://storage.otterflo.localhost:4300.

**On the host:** run `make infra`, copy `.env.example` to `.env` in this folder, then `cargo run -p otterflo-storage`. It listens on http://localhost:4303.

The service starts without the product API: it fetches the API's signing keys on the first request that needs them. It does need its object storage: after migrating the database it writes, reads and deletes a probe object, and stops with a plain message naming the likely cause when a step fails ("Storage" below). `GET /health` answers once that check has passed.

## Environment

| Variable | Required | Meaning |
|---|---|---|
| `STORAGE_PORT` | no (4303) | HTTP port |
| `DATABASE_URL` | yes | Postgres. Tables live in the `storage` schema, created by the embedded migrations in `migrations/` on start |
| `REDIS_URL` | no | Change events are added to the Redis Stream `otterflo:changes`. Unset: they are not |
| `STORAGE_BACKEND` | no (`s3`) | Where chunks are kept: `local`, `s3`, `r2` or `b2` ("Storage" below) |
| `STORAGE_LOCAL_DIR` | with `local` | The folder chunks are kept in. Created if missing |
| `S3_BUCKET` | with `s3`, `r2`, `b2` | Bucket for chunks (`ws/<workspaceId>/chunks/<hash[0..2]>/<hash>`) |
| `S3_REGION` | with `b2`, and `s3` on AWS | The bucket's region. `s3` falls back to `AWS_REGION`, then to `us-east-1` with `S3_ENDPOINT`; `r2` uses `auto`. versitygw accepts only its own region (`us-east-1` by default) |
| `S3_ENDPOINT` | no | An S3-compatible service for `s3` (versitygw locally, MinIO, Wasabi). Unset: AWS S3. With `r2` or `b2`, replaces the endpoint the preset works out. Plain `http://` is allowed only for an `http://` endpoint |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | with `r2`, `b2` | Object storage keys, both or neither. Without them, `s3` uses the machine's own AWS credentials |
| `R2_ACCOUNT_ID` | with `r2` | The Cloudflare account ID. The endpoint is `https://<account>.r2.cloudflarestorage.com` |
| `R2_JURISDICTION` | no | `eu` or `fedramp`, for a bucket created with that jurisdiction |
| `JWKS_URL` | yes, unless `DEV_JWKS_JSON` | The product API's public keys |
| `TOKEN_ISSUER`, `TOKEN_AUDIENCE` | no (`otterflo-api`, `otterflo-storage`) | Expected `iss` and `aud` |
| `SERVICE_TOKEN` | yes | Shared secret for `/internal/v1/*`. Download links are signed with a key derived from it, so changing it ends every link |
| `CORS_ORIGINS` | no | Comma-separated origins allowed to call the API from a browser |
| `COMMIT_READBACK_LIMIT` | no (`8`) | Commits that may read their chunks back at once on this instance; more get `503` with `Retry-After` |
| `COMMIT_READBACK_LIMIT_PER_WORKSPACE` | no (`2`) | The same, per workspace |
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

Development uses `s3` with versitygw (`S3_ENDPOINT`): the `objects` service in `.docker/docker-compose.dev.yml`.

```sh
cargo run -p otterflo-storage -- check
```

runs the start-up storage check on its own: write, read, range read and delete of a probe object, with a plain message when a step fails.

```sh
cargo run -p otterflo-storage -- migrate --to target.env [--dry-run] [--workspace <id>]
```

copies every chunk to the backend `target.env` describes (the same variables; `--to KEY=VALUE` works too). It skips chunks the target already has, so it is safe to stop and run again, checks each chunk's hash as it reads it, and reads a sample back from the target at the end.

## Tokens without the product API (development only)

```sh
cargo run -p otterflo-storage -- dev-keygen
```

prints a `DEV_SIGNING_KEY` and the matching `DEV_JWKS_JSON`. Add both lines to `.env` in this folder (the Docker service reads it too) and restart. Then create a workspace and a share root with the service token, and mint a token for that workspace:

```sh
curl -X POST localhost:4303/internal/v1/workspaces -H 'authorization: Bearer local-only-service-token' \
  -H 'content-type: application/json' -d '{"workspaceId":"0b9c6c1e-0000-4000-8000-000000000001","name":"Northwind"}'
cargo run -p otterflo-storage -- dev-token --ws 0b9c6c1e-0000-4000-8000-000000000001
```

`dev-token` takes `--sub`, `--name`, `--agent <id>=<name>`, `--run <run id>` (with `--agent`), `--device <name>` (the `dev` claim, at most 64 characters), `--ttl <seconds>` and repeatable `--root <rootId or *>=list,read,write` (default: every root, every action). `cargo run -p otterflo-storage -- help` lists them. Remove the two lines from `.env` to use the API's keys again.

The dev commands and `DEV_JWKS_JSON` exist only in debug builds.

## Tests

```sh
make infra
cargo test --workspace
```

The integration tests need Postgres, Redis and versitygw from `make infra` (or `DATABASE_URL`, `REDIS_URL` and `OTTERFLO_TEST_S3_ENDPOINT`). Each test creates its own database on that server and drops it afterwards; the Redis test writes to a throwaway stream key. Object storage is in memory in most tests. `tests/backends.rs` runs the service on a local folder and on versitygw (under a new workspace's prefix in the dev bucket, deleted afterwards), checks the storage check's messages against a fake S3 (`tests/common/fake_s3.rs`), and migrates between a local folder and versitygw.

`tests/live_backends.rs` runs the check and `migrate` against real AWS S3, R2 and B2 buckets. It is opt-in: `#[ignore]`, and each provider needs a settings file named by `OTTERFLO_LIVE_S3`, `OTTERFLO_LIVE_R2` or `OTTERFLO_LIVE_B2` (its header says how). Ask before running it: it makes real requests with real keys.

## Layout

| Path | What |
|---|---|
| `src/routes/` | HTTP handlers, one file per area (tree, nodes, files, downloads, sync, internal, feed) |
| `src/ops.rs` | Changes to the tree: one transaction each, with its change event |
| `src/db.rs` | Queries |
| `src/ingest.rs` | Server-side chunking of uploads |
| `src/chunks.rs` | Storing uploaded chunks, and sweeping the ones no version uses |
| `src/backend.rs` | `STORAGE_BACKEND` and its presets; building the object store |
| `src/probe.rs` | The storage check and its plain-words explanations |
| `src/migrate.rs` | `otterflo-storage migrate` |
| `src/feed.rs` | The WebSocket feed and the `LISTEN otterflo_changes` fan-out |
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
- Commits that read chunks back (to check `contentHash`) hold up to about 80 MiB and a core each, so only `COMMIT_READBACK_LIMIT` run at once, and `COMMIT_READBACK_LIMIT_PER_WORKSPACE` per workspace. The rest get `503` with `Retry-After: 5`.
- Uploaded chunks that no version uses count toward the workspace's usage, and are deleted 24 hours after their last upload (swept every 10 minutes, one instance at a time).
- A change is announced to the other instances (`NOTIFY otterflo_changes`) after it commits, outside its transaction.
- The Redis Stream `otterflo:changes` is trimmed every 5 minutes to what its consumer groups haven't acknowledged (`contracts/change-events.md`).
- The token signing keys are fetched again in the background once they are 10 minutes old.
- The live feed takes its token as a WebSocket subprotocol (`bearer.<token>`), so it stays out of URLs and logs. `access_token` in the query string still works for one release, with a warning.
