# Object storage

**Status: built (2026-11-28).** The storage service keeps file chunks in a local folder, AWS S3, Cloudflare R2, Backblaze B2 or another S3-compatible service, picked with `STORAGE_BACKEND`. It checks its storage on start, and `otterflo-storage migrate` moves the chunks to another backend. Live tests against real AWS, R2 and B2 buckets exist and are opt-in ("Tests"). How to set each one up: [docs/self-hosting/storage.md](../docs/self-hosting/storage.md).

Only the storage service (`apps/storage`) touches object storage. The product API, the runner, sandboxes and clients reach chunks through its routes (`storage-api.yaml`), so no other service needs storage credentials, and changing backends changes nothing for them.

## Objects

| Key | What | Written | Deleted |
|---|---|---|---|
| `ws/<workspaceId>/chunks/<hash[0..2]>/<hash>` | One chunk's bytes, raw. `hash` is its BLAKE3 hash, lowercase hex (`storage-api.yaml`) | When a chunk is uploaded or a file is chunked by the server | By the sweep, 24 hours after its last upload when no version uses it |
| `otterflo-probe/<uuid>` | 8 KiB the storage check writes | On start, and by `otterflo-storage check` | By the same check, at once |

- **Content-addressed and immutable.** A key's bytes never change: a chunk written again has the same bytes. So a copy is never stale, and a copy interrupted part way is finished by copying what is missing.
- **Nothing else** is kept in the bucket: no indexes, no metadata. Postgres (`storage` schema) records which chunks exist and which versions use them.

## What the service needs from a store

| Operation | Used for |
|---|---|
| Put an object (one request, at most 4 MiB, the largest chunk) | Storing chunks |
| Get an object, whole or a byte range (`Range: bytes=a-b`, answered `206`) | Downloads, sync, grep, commits reading their chunks back |
| Head an object | Checking a chunk is there |
| Delete objects in bulk (S3 `DeleteObjects`, `POST /?delete`) | The sweep |
| List a prefix | `migrate` only |

A store must read back what was just written (read-after-write consistency). AWS S3, R2, B2, MinIO and versitygw all do.

## Settings

`STORAGE_BACKEND` picks the backend. R2 and B2 speak the S3 API, so the three cloud backends share the `S3_*` names; their presets work out the endpoint and region from a value or two. Values are trimmed, and an empty value counts as unset.

| `STORAGE_BACKEND` | Required | Optional | Endpoint | Region |
|---|---|---|---|---|
| `local` | `STORAGE_LOCAL_DIR` | | none: files under that folder, at their keys | none |
| `s3` (the default) | `S3_BUCKET`; `S3_REGION` on AWS | `S3_ENDPOINT`; keys | AWS: `https://<bucket>.s3.<region>.amazonaws.com` (virtual-hosted; path-style for a bucket name with dots). With `S3_ENDPOINT`: `<endpoint>/<bucket>` (path-style) | `S3_REGION`, else `AWS_REGION`, else `AWS_DEFAULT_REGION`; with `S3_ENDPOINT` and none of them, `us-east-1` |
| `r2` | `R2_ACCOUNT_ID`, `S3_BUCKET`, keys | `R2_JURISDICTION` (`eu`, `fedramp`) | `https://<account>.r2.cloudflarestorage.com`, or `https://<account>.<jurisdiction>.r2.cloudflarestorage.com` (path-style) | `auto` |
| `b2` | `S3_REGION` (such as `us-west-004`), `S3_BUCKET`, keys | | `https://s3.<region>.backblazeb2.com` (path-style) | `S3_REGION` |

- **Keys** are `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`, both or neither. R2: an R2 API token's Access Key ID and Secret Access Key. B2: an application key's keyID and applicationKey (B2's master application key doesn't work with its S3 API).
- **The machine's own credentials (`s3` only).** Without keys, the service uses, in order: `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (with `AWS_SESSION_TOKEN`); a web identity (`AWS_WEB_IDENTITY_TOKEN_FILE` and `AWS_ROLE_ARN`, optionally `AWS_ROLE_SESSION_NAME` and `AWS_ENDPOINT_URL_STS`: EKS service accounts); container credentials (`AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` for ECS tasks, or `AWS_CONTAINER_CREDENTIALS_FULL_URI` with `AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE` for EKS Pod Identity); then the EC2 instance role (IMDSv2). `~/.aws` files and `AWS_PROFILE` are not read. No other `AWS_*` variable changes anything.
- **`S3_ENDPOINT`** must start with `https://`, or `http://` for a service on the same network (plain HTTP is allowed only then). With `s3` it points at MinIO, Wasabi, versitygw or another S3-compatible service. With `r2` and `b2` it replaces the preset's endpoint.
- **The explicit form.** `STORAGE_BACKEND` unset, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION` and keys: how the service was set up before the presets (the dev stack's versitygw, R2 with `S3_REGION=auto`). It still works, as `s3`.
- **Refused at start, with the setting named:** an unknown `STORAGE_BACKEND`; a missing required value; one key without the other; `S3_REGION=auto` on AWS (that is R2's region); an `R2_ACCOUNT_ID` that isn't letters and digits (a URL pasted in); an `R2_JURISDICTION` other than `eu` or `fedramp`; a B2 region that doesn't look like `us-west-004` (unless `S3_ENDPOINT` is set).
- **Never logged:** the secret. Logs and messages describe the place: "the B2 bucket `acme-files` in us-west-004".
- Other backends fit in as more `STORAGE_BACKEND` values with their own presets.

## The storage check

On start, after the database is migrated and before the service listens, and with `otterflo-storage check`:

| Step | Request | Passes when |
|---|---|---|
| 1. Write | Put `otterflo-probe/<uuid>` (8 KiB) | The store takes it |
| 2. Read | Get it whole | The bytes are the ones written |
| 3. Range read | Get bytes 1000–5095 | `206` with exactly those bytes |
| 4. Delete | Bulk delete of that key (the sweep's request) | The store takes it; "not found" is fine |
| 5. Gone? | Head it | `404`. Anything else is a warning in the log, never a failure |

- **Versions.** In a bucket that keeps versions (B2; S3 with versioning on) the delete leaves a delete marker (B2: a hide marker) and the probe reads as gone, so the check passes. The service never deletes versions. The probe's 8 KiB stays as an old version until the bucket's lifecycle rule removes it, like every deleted chunk; on B2 the service logs that reminder when the check passes.
- **The object is deleted even when a read fails**, so a failed check leaves nothing behind.
- **Quick to fail.** The check's requests retry twice within 20 seconds, with a 5-second connect timeout, so a wrong address fails in seconds. Serving uses object_store's usual retries (up to 10, within 3 minutes).
- **A failure stops the service** with one message: where (the place), the likely cause and the setting to look at, then what the store said. For example:

  ```
  Storage check failed for the B2 bucket `acme-files` in us-west-004: B2 rejected the key: is the region right? …
    (writing the probe object; the store said: … <Code>InvalidAccessKeyId</Code> …)
  ```

| What the store said | The message names |
|---|---|
| Host not found | `S3_REGION` (B2, AWS), `R2_ACCOUNT_ID` (R2), `S3_ENDPOINT` (others) |
| Connection refused, timeout, TLS failure | The endpoint, whether the service runs, `http://` versus `https://` |
| Nothing at the instance metadata address (no keys, `s3`) | No AWS credentials: set the keys or give the machine a role |
| `InvalidAccessKeyId`, `401` | The key; on B2 first the region ("B2 rejected the key: is the region right?") |
| `SignatureDoesNotMatch` | `S3_SECRET_ACCESS_KEY` |
| Redirect, `PermanentRedirect`, `AuthorizationHeaderMalformed` | `S3_REGION` |
| `NoSuchBucket` | `S3_BUCKET`, and the region or account |
| `AccessDenied` on a step | The permission that step needs (write, read, delete), by its name at that provider |
| `RequestTimeTooSkewed` | The machine's clock |
| A whole object for a range request | The store must support Range requests |
| Other bytes than written | Something between the machine and the store changes data |
| Local folder: permission denied, read-only, disk full | `STORAGE_LOCAL_DIR` and the cause |

## Moving to another backend

`otterflo-storage migrate --to <settings> [--to …] [--dry-run] [--workspace <id>] [--jobs <n>] [--sample <n>]` copies every chunk from the backend the environment describes (the service's own settings) to the one `--to` describes.

| Option | Meaning |
|---|---|
| `--to <file>` | A file of storage settings in the `.env` format. Variables that aren't storage settings are ignored, so a whole `.env` works |
| `--to KEY=VALUE` | One setting. Later values win over files. Secrets belong in a file, not on the command line |
| `--dry-run` | List and compare, copy nothing |
| `--workspace <id>` | Only that workspace's chunks; repeatable. Default: every workspace |
| `--jobs <n>` | Chunks copied at once, 1 to 256, default 16 |
| `--sample <n>` | Chunks read back from the target and checked by hash at the end, default 100; 0 checks none |

1. The target reads only the `--to` settings, never this process's environment, so the current settings can't leak into it. A target in the same place as the source is refused.
2. The target gets the storage check first, with the same messages.
3. Every object under `ws/` (or `ws/<id>/`) in the source is listed. One that isn't a chunk key is left alone and counted.
4. A chunk the target already has, at the same size, is skipped. Any other is read from the source, checked against its hash (a damaged one is left out and reported), and written to the target. Stopping and running again is safe: only what is missing is copied.
5. A random sample of the chunks (copied or skipped) is read back from the target and checked against its hash.
6. The report: chunks found, copied (and bytes), skipped (and bytes), left alone, failed (the first 20, with why), and the sample's result. The command exits non-zero when any chunk failed or any sampled chunk didn't match.

The service may keep running during a copy: chunks it adds meanwhile are copied by the next run. To switch: copy while it runs, stop it, run the same command again (it copies only what changed), switch the service's settings, start it. A chunk the sweep deletes from the source after it was copied stays in the target, where nothing uses or removes it; such chunks are few.

## Tests

| What | Where | Runs in `make test` |
|---|---|---|
| Presets, endpoints, refusals, secrets kept out of `Debug` | `apps/storage/src/backend.rs` | Yes |
| Error explanations, migrate's arguments, settings files, chunk keys, sampling | `src/probe.rs`, `src/migrate.rs` | Yes |
| The service on a local folder; the check on a local folder | `apps/storage/tests/backends.rs` | Yes |
| The service and the check on versitygw (`make infra`) | `tests/backends.rs` | Yes |
| The check's messages, against a fake S3 that fails on demand | `tests/backends.rs`, `tests/common/fake_s3.rs` | Yes |
| `migrate` between a local folder and versitygw: copy, skip, resume, dry run, sample; damaged chunks | `tests/backends.rs` | Yes |
| The check and `migrate` against real AWS S3, R2 and B2 buckets | `tests/live_backends.rs` | No: `#[ignore]`, and each needs `OTTERFLO_LIVE_S3`, `OTTERFLO_LIVE_R2` or `OTTERFLO_LIVE_B2` naming a settings file |
