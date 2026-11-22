# otterflo-storage

The storage service: the file tree, file contents (chunks in S3-compatible object storage), history (versions and Rewind) and the live change feed. The wire contracts are `contracts/storage-api.yaml`, `contracts/access-token.md` and `contracts/change-events.md` at the repository root.

## Running it

**In Docker** (the default): `make up`, or just this service with `docker compose -f .docker/docker-compose.dev.yml up -d --wait storage`. cargo-watch rebuilds it when the Rust sources change. Through nginx it is http://storage.otterflo.localhost:4300.

**On the host:** run `make infra`, copy `.env.example` to `.env` in this folder, then `cargo run -p otterflo-storage`. It listens on http://localhost:4303.

The service starts without the product API: it fetches the API's signing keys on the first request that needs them. `GET /health` answers as soon as the database is migrated.

## Environment

| Variable | Required | Meaning |
|---|---|---|
| `STORAGE_PORT` | no (4303) | HTTP port |
| `DATABASE_URL` | yes | Postgres. Tables live in the `storage` schema, created by the embedded migrations in `migrations/` on start |
| `REDIS_URL` | no | Change events are added to the Redis Stream `otterflo:changes`. Unset: they are not |
| `S3_ENDPOINT` | no | S3-compatible endpoint (versitygw locally, `https://<account>.r2.cloudflarestorage.com` for R2). Unset: AWS S3. Plain `http://` is allowed only for an `http://` endpoint |
| `S3_BUCKET` | yes | Bucket for chunks (`ws/<workspaceId>/chunks/<hash[0..2]>/<hash>`) |
| `S3_REGION` | no (`auto`) | Region for request signing. versitygw accepts only its own region (`us-east-1` by default), so local setups use `us-east-1`; R2 treats `us-east-1` as `auto` |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | no | Object storage credentials |
| `JWKS_URL` | yes, unless `DEV_JWKS_JSON` | The product API's public keys |
| `TOKEN_ISSUER`, `TOKEN_AUDIENCE` | no (`otterflo-api`, `otterflo-storage`) | Expected `iss` and `aud` |
| `SERVICE_TOKEN` | yes | Shared secret for `/internal/v1/*` |
| `CORS_ORIGINS` | no | Comma-separated origins allowed to call the API from a browser |
| `RUST_LOG` | no (`info,otterflo_storage=debug`) | Log filter |
| `DEV_JWKS_JSON` | development only | A JWK Set that replaces the `JWKS_URL` fetch. Debug builds only; release builds refuse to start with it set |
| `DEV_SIGNING_KEY` | development only | The private key `dev-token` signs with |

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

`dev-token` takes `--sub`, `--name`, `--agent <id>=<name>`, `--ttl <seconds>` and repeatable `--root <rootId or *>=list,read,write` (default: every root, every action). `cargo run -p otterflo-storage -- help` lists them. Remove the two lines from `.env` to use the API's keys again.

The dev commands and `DEV_JWKS_JSON` exist only in debug builds.

## Tests

```sh
make infra
cargo test --workspace
```

The integration tests need Postgres and Redis from `make infra` (or `DATABASE_URL` and `REDIS_URL`). Each test creates its own database on that server and drops it afterwards; the Redis test writes to a throwaway stream key. Object storage is in memory in tests.

## Layout

| Path | What |
|---|---|
| `src/routes/` | HTTP handlers, one file per area (tree, nodes, files, sync, internal, feed) |
| `src/ops.rs` | Changes to the tree: one transaction each, with its change event |
| `src/db.rs` | Queries |
| `src/ingest.rs` | Server-side chunking of uploads |
| `src/feed.rs` | The WebSocket feed and the `LISTEN otterflo_changes` fan-out |
| `src/relay.rs` | The Redis Stream relay (outbox table, at-least-once) |
| `src/auth.rs` | Access tokens (EdDSA JWTs, JWKS cache) and the service token |
| `src/dev.rs` | Development-only key and token tools |
| `migrations/` | The `storage` schema |
