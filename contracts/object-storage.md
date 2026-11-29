# Object storage

**Status: built (2026-11-28).** The storage service keeps file chunks in a local folder, AWS S3, Cloudflare R2, Backblaze B2 or another S3-compatible service, picked with `STORAGE_BACKEND`. It checks its storage on start, and `otterflo-storage migrate` moves the chunks to another backend. Live tests against real AWS, R2 and B2 buckets exist and are opt-in ("Tests"). How to set each one up: [docs/self-hosting/storage.md](../docs/self-hosting/storage.md). **Built 2026-11-28 (stream SE):** a fifth backend, **`otterflo-cloud`** (Otterflo Cloud storage for a linked server, with short-lived credentials from the product API), and **an encryption layer** for chunks, on by default with it and available with every backend (**Decided 2026-11-28**), with its key commands ("Encryption", "Otterflo Cloud credentials"). **Built 2026-11-28 (stream OF-1):** the product API's side, `POST /internal/cloud/storage-credentials`, and the storage key's routes for Settings › Otterflo Cloud ("For Settings › Otterflo Cloud"). **Built 2026-11-28 in `otterflo-cloud` (stream CS5):** the cloud's credentials route and the storage gateway; this contract is checked against them ("Otterflo Cloud credentials", "As built (Otterflo Cloud, 2026-11-28)").

Only the storage service (`apps/storage`) touches object storage. The product API, the runner, sandboxes and clients reach chunks through its routes (`storage-api.yaml`), so no other service needs storage credentials, and changing backends changes nothing for them.

## Objects

| Key | What | Written | Deleted |
|---|---|---|---|
| `ws/<workspaceId>/chunks/<hash[0..2]>/<hash>` | One chunk's bytes, raw. `hash` is its BLAKE3 hash, lowercase hex (`storage-api.yaml`) | When a chunk is uploaded or a file is chunked by the server | By the sweep, 24 hours after its last upload when no version uses it |
| `otterflo-probe/<uuid>` | 8 KiB the storage check writes | On start, and by `otterflo-storage check` | By the same check, at once |
| `ws/<workspaceId>/chunks/<name[0..2]>/<name>`, with encryption on | One chunk, encrypted. `name` is the hex HMAC-SHA256 of its hash with the workspace's name key, so the store never sees the hash ("Encryption") | As a chunk | As a chunk |
| `otterflo-key-check/<version>`, with encryption on | A small object sealed with each key version, which the service opens on start | When a key version is first used | With `otterflo-storage key drop` |

- **Content-addressed and immutable.** A key's bytes never change: a chunk written again has the same bytes. (With encryption on, the same holds for its plaintext; only `otterflo-storage rekey` writes new ciphertext under the same name.) So a copy is never stale, and a copy interrupted part way is finished by copying what is missing.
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
| `otterflo-cloud` | The server linked to Otterflo Cloud with `storage` on; `SERVICE_TOKEN` | `API_INTERNAL_URL` (default `http://api:4302`) | From the product API, with the bucket and short-lived keys ("Otterflo Cloud credentials"). Path-style | From the product API (`auto`) |

- **Keys** are `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`, both or neither. R2: an R2 API token's Access Key ID and Secret Access Key. B2: an application key's keyID and applicationKey (B2's master application key doesn't work with its S3 API).
- **The machine's own credentials (`s3` only).** Without keys, the service uses, in order: `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (with `AWS_SESSION_TOKEN`); a web identity (`AWS_WEB_IDENTITY_TOKEN_FILE` and `AWS_ROLE_ARN`, optionally `AWS_ROLE_SESSION_NAME` and `AWS_ENDPOINT_URL_STS`: EKS service accounts); container credentials (`AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` for ECS tasks, or `AWS_CONTAINER_CREDENTIALS_FULL_URI` with `AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE` for EKS Pod Identity); then the EC2 instance role (IMDSv2). `~/.aws` files and `AWS_PROFILE` are not read. No other `AWS_*` variable changes anything.
- **`S3_ENDPOINT`** must start with `https://`, or `http://` for a service on the same network (plain HTTP is allowed only then). With `s3` it points at MinIO, Wasabi, versitygw or another S3-compatible service. With `r2` and `b2` it replaces the preset's endpoint.
- **The explicit form.** `STORAGE_BACKEND` unset, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION` and keys: how the service was set up before the presets (the dev stack's versitygw, R2 with `S3_REGION=auto`). It still works, as `s3`.
- **Refused at start, with the setting named:** an unknown `STORAGE_BACKEND`; a missing required value; one key without the other; `S3_REGION=auto` on AWS (that is R2's region); an `R2_ACCOUNT_ID` that isn't letters and digits (a URL pasted in); an `R2_JURISDICTION` other than `eu` or `fedramp`; a B2 region that doesn't look like `us-west-004` (unless `S3_ENDPOINT` is set).
- **Never logged:** the secret. Logs and messages describe the place: "the B2 bucket `acme-files` in us-west-004".
- Other backends fit in as more `STORAGE_BACKEND` values with their own presets.

## Encryption

**Built 2026-11-28. Decided 2026-11-28: on by default with `STORAGE_BACKEND=otterflo-cloud`.** The storage service encrypts each chunk before it leaves the server and decrypts it after reading, with a key only the server holds. The design is in `contracts/cloud-services.md`, "Encryption on the server"; this section is the exact format. The code is `apps/storage/src/encryption/`; it uses only aws-lc-rs (AES-256-GCM, HKDF-SHA256, HMAC-SHA256), the crypto library the service already uses for TLS.

| Setting | What |
|---|---|
| `STORAGE_ENCRYPTION` | `on` or `off`. Default `on` with `otterflo-cloud`, `off` with every other backend (where `on` works too). Any other value is refused at start |
| `STORAGE_ENCRYPTION_KEY_FILE` | The storage key, all its versions. Default `/var/lib/otterflo/storage-key`, mode `0600`. Made on the first start with encryption on when it is missing and the store holds nothing encrypted, or by `otterflo-storage key create`. Never logged, never sent anywhere |

A store holds one kind of chunk or the other: switching `STORAGE_ENCRYPTION` on a store that has chunks is a `migrate` to a store set up the other way.

### The key file

Plain text, so it fits in a password manager:

```
# Otterflo storage key. Keep a copy outside this server …
otterflo-storage-key 1
names 3q2+7w…=
key 1 2026-11-28T10:00:00Z q83vEj…=
key 2 2027-02-01T09:30:00Z 0Wl1tL…=
```

| Line | What |
|---|---|
| `otterflo-storage-key 1` | The format. Required, before the other lines |
| `names <base64>` | The name secret: HKDF-Extract (RFC 5869) of version 1's key with the salt `otterflo/storage/v1/names`. Kept on its own line so object names survive dropping version 1. While version 1 is in the file, the two must agree |
| `key <version> <made> <base64>` | One per version: a whole number from 1, when it was made (RFC 3339, UTC) and 32 random bytes. The highest version is the current one: new chunks are sealed with it |

Lines starting with `#` and blank lines are ignored. A file that can't be read, or doesn't follow this, stops the service with the line at fault. Group or other permissions on it are a warning in the log.

### Keys

Everything is HKDF-SHA256 or HMAC-SHA256 (RFC 5869, RFC 2104). `<ws>` is the workspace's UUID, lowercase with hyphens.

| Key | Derived from |
|---|---|
| Content key (version `v`, workspace) | HKDF: key material version `v`'s key, salt `otterflo/storage/v1/content`, info `otterflo/storage/v1/content/<ws>`, 32 bytes |
| Name key (workspace) | HKDF-Expand of the name secret, info `otterflo/storage/v1/names/<ws>`, 32 bytes |
| Chunk key (version, workspace, chunk) | HKDF: key material the content key, salt the chunk's 32-byte BLAKE3 hash, info `otterflo/storage/v1/chunk`, 32 bytes (AES-256) |
| Object key (version, path), for the objects outside `ws/` (the probe, key checks) | HKDF: key material version `v`'s key, salt `otterflo/storage/v1/object`, info `otterflo/storage/v1/object/<path>`, 32 bytes |
| A chunk's object name | `hex(HMAC-SHA256(name key, hash))`, at `ws/<ws>/chunks/<name[0..2]>/<name>` |

So no two chunks share a key, one workspace's keys open nothing of another's, and the store can't tell which content a chunk holds or test whether a known file is there. A chunk's key comes from its hash, so the service seals only bytes that hash to the name they are written under (it checks, whoever asks), and outside `ws/` it seals only probes and key checks, whose bytes follow from their names: the same key and nonce never seal two different plaintexts.

### The format

| Bytes | What |
|---|---|
| 0–3 | `OFE1` |
| 4–7 | The key version, big-endian |
| 8–11 | The segment size, big-endian: 65,536 (the only one this release reads) |
| 12–15 | Zero |
| Then, per segment | The segment's ciphertext (65,536 bytes, the last one shorter), then its 16-byte AES-256-GCM tag |

- **Nonce:** 4 zero bytes, then the segment's index (from 0) as 8 bytes big-endian. **Additional data:** the 16-byte header, the index (8 bytes big-endian) and one byte, 1 for the last segment and 0 for the others. So a changed byte, a cut, a reordered or an appended segment, a changed version or another key all fail to open, and the read fails rather than returning other bytes.
- **An empty object** is one empty segment (header and a tag). Chunks are never empty; the format allows it.
- **Deterministic:** the same chunk with the same key version always gives the same bytes, so a repeated upload changes nothing and an interrupted copy finishes by copying what is missing.
- **Size:** `16 + n + 16 × max(1, ⌈n / 65,536⌉)` bytes for `n` bytes of plaintext. A 4 MiB chunk (the largest) grows by 1,040 bytes (0.025%); a 1 MiB chunk (the average) by 272. **A 10 MB file** (10,000,000 random bytes) is 8 chunks of 157 segments in all, and stores 10,002,640 bytes: 2,640 more (0.026%; `tests/encryption.rs` measures it with the clients' chunker).
- **Head and listing sizes:** the service reports a chunk's plaintext size, worked out from the stored size; a stored size the formula can't give is a damaged object.

### Range reads

| Plaintext range `a..b` | What the service gets from the store |
|---|---|
| Starts in segment 0 | Bytes `0 .. 16 + (j + 1) × 65,552`, where `j = ⌊(b − 1) / 65,536⌋`: the header and segments 0 to `j` |
| Starts in segment `i > 0` | Bytes `16 + i × 65,552 .. 16 + (j + 1) × 65,552`: segments `i` to `j`, without the header |

- One request (`Range`), whose answer also gives the stored object's whole size (`Content-Range`), so the service knows which segment is the last. The store clips the end to the object.
- **Without the header,** the version is found by opening the first segment with each version in the key file, newest first: a tag fails for every other version. No second request.
- **Only the segments that hold the range are read:** never more than one partial segment at each end. Read amplification for 4 KiB (4,096 bytes): within one segment, 65,552 bytes read (16×; plus 16 for the header in segment 0); across a segment boundary, 131,104 (32×). Whole-chunk reads, the common case (sync, grep, commits, and downloads of whole files), read 0.025% more than without encryption.
- The store must still support Range requests: the storage check fails when it ignores one.

### The key check

On start, before the storage check, and with `otterflo-storage check`, with encryption on:

| Step | Request | Passes when |
|---|---|---|
| 1. The key file | Read `STORAGE_ENCRYPTION_KEY_FILE` | It is there and well formed. Missing: Head `otterflo-key-check/1`. Found: stop ("missing, but the store holds encrypted files"). Not found: the store holds nothing encrypted, so the service makes the file (version 1, `0600`) and logs that it must be backed up. `otterflo-storage check` makes none: it checks with a throwaway key and says the service will make one |
| 2. Each version | Get `otterflo-key-check/<version>` | It opens with that version's object key and holds `otterflo storage key check, version <version>`. Not found: the version's first use, so the service writes it |
| 3. A newer version? | Head `otterflo-key-check/<current + 1>` | Not found. Found means the key file is an older copy: stop |
| 4. The storage check | As in "The storage check", with the probe encrypted | As there |

The service needs no list permission for any of this.

| What is wrong | The service stops with |
|---|---|
| The key doesn't open a key check object | "The storage key doesn't open what is stored in Otterflo Cloud storage (or: the B2 bucket `acme-files` in us-west-004). Is `STORAGE_ENCRYPTION_KEY_FILE` (/var/lib/otterflo/storage-key) the file this server used? Restore it from its backup; a new key can't read these files" |
| The file is missing and the store holds encrypted files | "`STORAGE_ENCRYPTION_KEY_FILE` (/var/lib/otterflo/storage-key) is missing, but … holds files encrypted with a storage key. Restore the key file from its backup (docs/self-hosting/storage.md). Without it, nobody can read those files" |
| The store has a newer version than the file | "… holds files sealed with storage key version 3, which `STORAGE_ENCRYPTION_KEY_FILE` (…) doesn't have: is it an older copy? Use the latest copy of the key file" |
| The file can't be read or is malformed | "Can't read `STORAGE_ENCRYPTION_KEY_FILE` (…): permission denied. The storage service's user must be able to read it (mode 600)", or "… isn't a storage key file: line 4: …" |

**The database check** (on start, after the key check): one chunk the storage schema records is looked for where the settings say it is. When it isn't there, the service looks where the other kind of store would keep it: a plain chunk at its hash in a store set up for encryption stops the service ("… holds chunks stored without encryption, but `STORAGE_ENCRYPTION` is on …: use `otterflo-storage migrate`"), and `otterflo-key-check/1` in a store set up without it stops the service too ("… holds encrypted chunks: set `STORAGE_ENCRYPTION=on` and its key file"). Neither: a warning, since the chunk may simply be gone ("is this the bucket the server used?").

### Commands

| Command | What | Needs |
|---|---|---|
| `otterflo-storage key create` | Makes `STORAGE_ENCRYPTION_KEY_FILE` with version 1 (`0600`, the folder made `0700` if missing). Refuses when the file exists | The key file setting |
| `otterflo-storage key export` | Prints the key file on stdout, for a backup; a reminder of where to keep it goes to stderr | The key file setting |
| `otterflo-storage key rotate` | Adds the next version. The running service reads the key file again within 10 seconds, so new chunks use it without a restart | The key file setting |
| `otterflo-storage rekey --from <version> [--jobs <n>] [--dry-run]` | Rewrites every chunk sealed with `<version>` with the current version: the same name and plaintext, new ciphertext. It lists the chunks from the storage schema, reads each chunk's 16-byte header (a range read), and rewrites only those of that version, checking each one's hash on its plaintext. Safe to stop and run again. Refuses when `<version>` is the current one ("rotate first") | The service's settings: `DATABASE_URL`, the storage settings, the key file |
| `otterflo-storage key drop <version>` | Removes an old version from the key file, after reading every chunk's header to check none uses it ("rekey first" otherwise, with how many do). Deletes `otterflo-key-check/<version>`. Refuses the current version | The service's settings |

- **A key believed exposed:** `key rotate`, `rekey --from <old>`, `key drop <old>`. Back the file up again after each change.
- **The running service follows the file:** writes look at its modification time every 10 seconds and read it again when it changed, and a read that meets a version the service doesn't have reads it again too. So a `rekey` run while the service runs never leaves it with chunks it can't open.
- **Rekeying reads and writes every chunk of that version,** and dropping reads every chunk's header, so both count as requests. `--jobs` (default 16, 1 to 256) sets how many chunks at once.
- **Losing the key loses the files:** nothing can read them without it, Otterflo Cloud included. Back it up outside the server.
- **Small files** (inline in Postgres) and file names never reach the store, so they aren't affected.

### For Settings › Otterflo Cloud

**Built 2026-11-28 (stream OF-1; approved by the lead, as the founder approved board W135b with its Download button).** The approved boards show key versions in Settings and a **Download the storage key** button (`contracts/cloud-services.md`, "Encryption on the server"). The product API can't read the key file, so the storage service has two internal routes (service token, like `/internal/v1/*`; `apps/storage/src/routes/storage_key.rs`):

| Method and path | Returns |
|---|---|
| `GET /internal/v1/storage-key` | `200` `{ "encryption": "on" \| "off", "versions": [{ "version", "madeAt", "current" }] }`, newest first. No key material. `409` `conflict` when encryption is on and the key file is missing |
| `POST /internal/v1/storage-key/export` | `200` the key file's text (`text/plain; charset=utf-8`, `Cache-Control: no-store`). `409` `conflict` with encryption off or the file missing |

- Neither logs the key or puts it in an error; a key file that can't be read answers `500` `internal`, with only its path in the log.
- The product API exposes them to server admins only (`contracts/cloud-services.md`, "Product API routes": `GET /v1/server/storage-key`, `POST /v1/server/storage-key/export`, `POST /v1/server/storage-key/kept`): a download needs a sign-in within the last 10 minutes (else `403` with `reason: "reauthenticate"`), is recorded (`storage_key_events`), is limited to 5 an hour per person, and answers `Cache-Control: no-store`.

### What else changes

- **The storage check** (below) runs through the encryption: the probe is sealed like any object (with its object key), and must read back whole and in part as written. A probe that doesn't open fails the check as "returned other bytes than were written".
- **`migrate`** decrypts from an encrypted source and encrypts into an encrypted target (each side's key file comes from its own settings), checks hashes on the plaintext, and lists an encrypted source's chunks from the storage schema (`DATABASE_URL`, the service's own), since their names are HMACs. "Already there, at the same size" compares plaintext sizes. The sample read-back checks plaintext hashes.
- **The sweep** deletes encrypted chunks by their names, as it does plain ones.
- **The store is told nothing new:** no metadata, no tags. Listing chunks through the encryption layer is refused (their names can't be turned back into hashes); `migrate`, `rekey` and `key drop` list from the storage schema.

## Otterflo Cloud credentials

With `STORAGE_BACKEND=otterflo-cloud`, the storage service gets its bucket, endpoint and short-lived S3 credentials from the product API, which asks Otterflo Cloud (`contracts/cloud-services.md`, "Storage"). **Both sides are built** (the API's route by stream OF-1, `apps/api/src/cloud`). What the route does:

`POST {API_INTERNAL_URL}/internal/cloud/storage-credentials`, on the internal network only (never through nginx), with `Authorization: Bearer <SERVICE_TOKEN>` (the API's `STORAGE_SERVICE_TOKEN`), `Content-Type: application/json` and the body `{}`. The storage service waits 30 seconds for an answer and follows no redirects.

| Answer | Body | What the storage service does |
|---|---|---|
| `200`, `Cache-Control: no-store` | `{ "endpoint": "https://storage.otterflo.com", "bucket": "<instanceId>", "region": "auto", "accessKeyId", "secretAccessKey", "sessionToken" (or `null`), "expiresAt": "2026-11-28T11:00:00Z" }` | Uses them (path-style requests, the session token as `x-amz-security-token`). Asks again 5 minutes before `expiresAt` (at least 30 seconds after it got them) |
| `401` `unauthorized` | The usual error body | At start: stops ("the product API refused the storage service's token: `SERVICE_TOKEN` must match the API's `STORAGE_SERVICE_TOKEN`"). Later: keeps the credentials it has, tries again in 30 seconds |
| `403` `service_off`, `401` `instance_revoked`, `403` `server_mismatch`, `426` `upgrade_required`, `409` | The usual error body; `message` is shown | At start: stops, with the API's message ("Otterflo Cloud storage isn't available to this server: …"). Later: as for `401` |
| `404` | | At start: stops ("this product API has no storage-credentials route: update it, or pick another `STORAGE_BACKEND`") |
| `5xx`, no answer, refused connection | | At start: tries again every 2 seconds for up to 5 minutes (20 seconds for `otterflo-storage check`), so the API may start after the storage service. Later: keeps what it has, tries again every 30 seconds |

- `endpoint` is `https://`, or `http://` for a service on the same network (the cloud's dev stack and the tests). `bucket` and `region` are required; `expiresAt` must be in the future. Any other answer counts as no answer, with the reason in the log.
- **When the credentials run out** with no new ones, every request to the store fails, and the storage service answers `503` `unavailable` ("Otterflo Cloud storage can't be reached right now") until the API answers again.
- The credentials live only in the storage service's memory. Nothing is written to a file or an environment, and nothing logs them.
- An answer with another `endpoint` or `bucket` than the first is logged as an error and not used: the service keeps the store it started with until it is restarted.
- **Encryption** is on by default with this backend ("Encryption"). Its key never goes to the cloud, and to the API only as a server admin's download ("For Settings › Otterflo Cloud").
- **As built (the API):** `409` also when the server isn't linked (`conflict`), on hosted Otterflo and with `OTTERFLO_CLOUD=off`; `403` `service_off` when storage is off on the server or not approved. Every answered ask marks storage in use for 2 hours, which keeps a server admin from unlinking while files are there (`contracts/cloud-services.md`, "As built (OF-1)").

### As built (Otterflo Cloud, 2026-11-28)

What the cloud's side does (`otterflo-cloud` `apps/connect/src/storage`, `apps/storage-gateway`, `packages/contracts/src/storage.ts` and `storage-credentials.ts`):

- **`POST /v1/storage/credentials`** (the key, `storage` on) answers `200`, `Cache-Control: no-store`, with the body above: `endpoint` the gateway, `bucket` the instance's id, `region` `auto`, `accessKeyId` (`OFSK` plus 20 base32 characters), `secretAccessKey`, `sessionToken` (always a string from the cloud; `null` only from the fake's seed for a local store) and `expiresAt`, an hour on. Hosted's service token gets `409 conflict` (`details.reason: "hosted"`); a key without `storage`, `403 service_off`.
- **Stateless:** nothing per credential is looked up. The session token carries the credential's claims (key id, instance, expiry, `rw` or `ro`), signed with a key the connect service and the gateway share; the secret is derived from it. A fresh credential works on every edge at once, so the storage check can run right after the ask. `ro` (no new uploads) when the plan's stored bytes were used up at the ask.
- **The gateway's refusals** come in S3's XML error shape: a put past the plan's stored bytes is `403` with the S3 code `plan_limit` (reads and deletes go on); once the link ends or `storage` is taken away (`revoked`, `service_off`), every put and delete is `403 AccessDenied` and reads go on until the credentials expire. The storage service answers the `plan_limit` code as its own `403` `plan_limit`, "This plan's Otterflo Cloud storage is full, so new files can't be uploaded. A server admin can change the plan on app.otterflo.com." (`apps/storage/src/error.rs`, built 2026-11-28, PINT), which the clients show as a full disk; every other refusal of the store stays `500`.
- **Metered:** `storage.requests` with `class` `a` (puts, lists, deletes, multipart) or `b` (gets, heads), `storage.egress_bytes`, and the daily `storage.bytes` gauge per workspace (from the key's `ws/<id>/`).
- **Not built:** 30 days read-only after a Revoke (the gateway serves reads only until the last credentials expire, an hour at most).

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
3. Every object under `ws/` (or `ws/<id>/`) in the source is listed. One that isn't a chunk key is left alone and counted. **An encrypted source** is listed from the storage schema instead (`storage.chunks`, through `DATABASE_URL`), since its names are HMACs; nothing is left alone then.
4. A chunk the target already has, at the same size, is skipped. Any other is read from the source, checked against its hash (a damaged one is left out and reported), and written to the target. Stopping and running again is safe: only what is missing is copied. With encryption on either side, sizes and hashes are the plaintext's: an encrypted source is decrypted as it is read, an encrypted target encrypts as it is written ("Encryption").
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
| The encryption format: sizes, segments, ranges at segment edges, versions, tampering (changed, cut, reordered, appended, another key); key derivations and names; the key file | `src/encryption/format.rs`, `src/encryption/keys.rs`, `src/encryption/store.rs` | Yes |
| The service on an encrypted store; the key check's messages; rotation, `rekey` and `key drop`; read amplification; a 10 MB file's stored size | `tests/encryption.rs` | Yes |
| `migrate` between plain and encrypted stores, on a local folder and versitygw, both ways and between two keys | `tests/encryption.rs` | Yes |
| `otterflo-cloud`: credentials from a fake of the API's route, the start-up messages, the refresh, and `503` once they run out | `tests/cloud.rs`, `tests/common/fake_api.rs` | Yes |
| The check and `migrate` against real AWS S3, R2 and B2 buckets | `tests/live_backends.rs` | No: `#[ignore]`, and each needs `OTTERFLO_LIVE_S3`, `OTTERFLO_LIVE_R2` or `OTTERFLO_LIVE_B2` naming a settings file |
