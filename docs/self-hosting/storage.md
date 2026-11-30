# Where files are stored

Otterflo keeps the contents of files as chunks (about 1 MiB each) in object storage. The storage service is the only part that touches it. On a self-hosted install you pick where the chunks go with one setting, `STORAGE_BACKEND`:

| `STORAGE_BACKEND` | Where | Good for |
|---|---|---|
| `local` | A folder on the machine | One machine, no cloud account. Back up the folder |
| `s3` (the default) | AWS S3, or any S3-compatible service (MinIO, Wasabi …) at `S3_ENDPOINT` | AWS, or your own object storage |
| `r2` | Cloudflare R2 | No egress fees: every device and teammate downloads the files |
| `b2` | Backblaze B2 | Low storage prices |
| `otterflo-cloud` | Otterflo Cloud storage, for a server linked to Otterflo Cloud | No bucket to run: [otterflo-cloud.md](otterflo-cloud.md), "Storage" |

Any of them can keep the chunks **encrypted** with a key only your server holds ("Encryption" below): on by default with `otterflo-cloud`, one setting with the others.

The service checks its storage every time it starts (it writes, reads and deletes a small probe object) and stops with a plain message if something is wrong, such as "B2 rejected the key: is the region right?". [contracts/object-storage.md](../../contracts/object-storage.md) has the details, the full list of settings and what each message means.

Small files (64 KiB or less) are kept in Postgres with their versions, so back up Postgres as well as the chunks.

## A local folder

```sh
STORAGE_BACKEND=local
STORAGE_LOCAL_DIR=/var/lib/otterflo/objects
```

- The folder is created if it is missing. The service's user needs to read and write it.
- In Docker, put the folder on a volume (`-v otterflo-objects:/var/lib/otterflo/objects`), or the chunks go when the container does.
- Chunks are plain files at `<folder>/ws/<workspaceId>/chunks/<ab>/<hash>`, written once and never changed, so any file backup (rsync, restic, snapshots) works, and an incremental one copies only new chunks.
- Storage service instances on several machines need a bucket.

## AWS S3

1. Create a bucket. Leave "Block all public access" on: the service signs every request.
2. Give the service access to it, with this policy (`acme-files` is the bucket). `s3:ListBucket` is needed only by `migrate`.

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"], "Resource": "arn:aws:s3:::acme-files/*" },
       { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::acme-files" }
     ]
   }
   ```

3. Settings:

   ```sh
   STORAGE_BACKEND=s3
   S3_BUCKET=acme-files
   S3_REGION=us-east-1
   # Only when the machine has no credentials of its own:
   S3_ACCESS_KEY_ID=…
   S3_SECRET_ACCESS_KEY=…
   ```

- **Credentials.** Without `S3_ACCESS_KEY_ID`, the service uses the machine's own: the standard `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN` variables, an EKS service account (web identity), ECS task or EKS Pod Identity credentials, or the EC2 instance role. It doesn't read `~/.aws` files or `AWS_PROFILE`. `AWS_REGION` works in place of `S3_REGION`.
- **Versioning.** The service deletes chunks no file uses. With versioning on, AWS keeps (and bills) each deleted chunk as a noncurrent version. Leave versioning off, or add a lifecycle rule that permanently deletes noncurrent versions after a day or so, and expired delete markers. <!-- TODO(verify): the S3 console's names for those two lifecycle actions. -->

### Other S3-compatible services

MinIO, Wasabi, Ceph and the like use `s3` with an endpoint. Requests are path-style (`<endpoint>/<bucket>/<key>`).

```sh
STORAGE_BACKEND=s3
S3_ENDPOINT=https://minio.acme.example
S3_BUCKET=otterflo
S3_REGION=us-east-1
S3_ACCESS_KEY_ID=…
S3_SECRET_ACCESS_KEY=…
```

`S3_REGION` is `us-east-1` when unset with an endpoint; set it if your service signs for another region. `S3_ENDPOINT` may be `http://` only for a service on your own network.

## Cloudflare R2

1. In the Cloudflare dashboard, open R2 and create a bucket. Note the **account ID** on the R2 overview page.
2. Create an R2 API token (R2, "Manage API tokens") with **Object Read & Write**, limited to that bucket. <!-- TODO(verify): the dashboard's current label for R2 API tokens. --> Copy its **Access Key ID** and **Secret Access Key** (S3 clients use these, not the token value). The secret is shown once.
3. Settings:

   ```sh
   STORAGE_BACKEND=r2
   R2_ACCOUNT_ID=0123456789abcdef0123456789abcdef
   S3_BUCKET=acme-files
   S3_ACCESS_KEY_ID=…
   S3_SECRET_ACCESS_KEY=…
   ```

- The service works out the endpoint, `https://<account ID>.r2.cloudflarestorage.com`, and the region, `auto`.
- A bucket created with a jurisdiction (EU, FedRAMP) has its own endpoint: add `R2_JURISDICTION=eu` (`https://<account ID>.eu.r2.cloudflarestorage.com`) or `R2_JURISDICTION=fedramp`. <!-- TODO(verify): Cloudflare documents the `<account>.<jurisdiction>.r2.cloudflarestorage.com` pattern and shows the EU host; the FedRAMP host follows the pattern but isn't shown. -->
- R2 keeps no versions: a deleted chunk is gone.

## Backblaze B2

1. Create a bucket: **Private**. Its **Endpoint**, on the Buckets page, looks like `s3.us-west-004.backblazeb2.com`; the region is the middle part, `us-west-004`.
2. **Lifecycle settings: choose "Keep only the last version of the file".** B2 keeps every version of a file by default, and a delete through the S3 API only hides the file (a "hide marker"). Hidden files keep counting toward the storage B2 bills. With "Keep only the last version of the file", B2 removes a hidden file a day after it is hidden. (The same rule as JSON: `{"fileNamePrefix": "", "daysFromHidingToDeleting": 1, "daysFromUploadingToHiding": null}`.) The service reminds you of this each time it starts.
3. Create an application key (Application Keys, "Add a New Application Key") with **Read and Write** access, limited to the bucket if you like. Copy its **keyID** and **applicationKey**; the applicationKey is shown once. The master application key doesn't work with B2's S3 API.
4. Settings:

   ```sh
   STORAGE_BACKEND=b2
   S3_REGION=us-west-004
   S3_BUCKET=acme-files
   # The keyID, then the applicationKey:
   S3_ACCESS_KEY_ID=…
   S3_SECRET_ACCESS_KEY=…
   ```

- The service works out the endpoint, `https://s3.<region>.backblazeb2.com`.
- A key works only in its own account's region. "B2 rejected the key: is the region right?" usually means `S3_REGION` doesn't match the bucket's Endpoint.
- The key needs `writeFiles`, `readFiles` and `deleteFiles` (Read and Write access gives them), and `listFiles` for `migrate`.

## Encryption

With encryption on, the storage service encrypts every chunk before it leaves the server and decrypts it after reading, with a key only the server holds. The store (your bucket, or Otterflo Cloud) sees only ciphertext, under names it can't link to the content: not what a chunk holds, and not whether a known file is there. It still sees how many chunks there are, their sizes, and when they are written and read.

```sh
STORAGE_ENCRYPTION=on
STORAGE_ENCRYPTION_KEY_FILE=/var/lib/otterflo/storage-key
```

`on` is the default with `otterflo-cloud`, `off` with the other backends. The key file's path above is the default.

- **Turn it on before the first file**, or move the files: a store holds plain chunks or encrypted ones, never both. To encrypt a store that has files, `migrate` them to a new encrypted store ("Move to another backend"). The service refuses to start on a store of the other kind, and says so.
- **Small files** (64 KiB or less), file names, folders and history stay in Postgres, as without encryption: encrypt Postgres' disk and its backups the way you already do.
- **What it costs:** 16 bytes per 64 KiB, plus 16 per chunk: a 4 MiB chunk grows by 1,040 bytes, a 10 MB file by about 2.6 KB (0.026%). Reading a whole chunk reads that much more. A small range (a video player seeking, for example) reads the 64 KiB pieces that hold it, so 4 KiB from the middle of a file reads 64 KiB, or 128 KiB across a boundary. The service needs the same permissions as without encryption: write, read, delete. The encryption itself is AES-256-GCM, which current servers run in hardware.

### The key file

The first start with encryption on makes the key file (mode 600, readable only by the service's user) when it is missing and the store holds nothing encrypted yet, and logs that you must back it up. To make it ahead of time:

```sh
otterflo-storage key create
```

**Back the key up outside the server, now.** Losing it loses the files: nobody can read them without it, not this server, not Otterflo Cloud, not support. A server restored from a backup needs the same key file. This prints it, to copy into a password manager or an offline copy:

```sh
otterflo-storage key export
```

- **In Docker, put the key file's folder on a volume** (`-v otterflo-storage-key:/var/lib/otterflo`): `key rotate` and `key drop` replace the file in its folder, so mount the folder, not the file alone. A container that starts without its key file and finds encrypted files stops ("STORAGE_ENCRYPTION_KEY_FILE … is missing, but … holds files encrypted with a storage key. Restore the key file from its backup") instead of making a new key.
- **The file is plain text**: a format line, the name secret and one line per key version. Keep it out of repositories, tickets and chats.
- **Every start checks the key:** it opens a small object sealed with each version (`otterflo-key-check/<version>`). The wrong file stops the service: "The storage key doesn't open what is stored in … Is STORAGE_ENCRYPTION_KEY_FILE (/var/lib/otterflo/storage-key) the file this server used?" An older copy, from before a rotation, stops it too: "… holds files sealed with storage key version 3, which STORAGE_ENCRYPTION_KEY_FILE … doesn't have".

### Rotating the key

Rotate when you believe the key was exposed, or on a schedule you choose. Each step is safe while the service runs:

1. `otterflo-storage key rotate` adds version 2. The running service reads the file again within 10 seconds, and new chunks use version 2.
2. `otterflo-storage rekey --from 1 --dry-run` counts the chunks version 1 still seals.
3. `otterflo-storage rekey --from 1` rewrites them with version 2: the same files, new ciphertext.
4. `otterflo-storage key drop 1` removes version 1 from the file, once no chunk uses it.
5. `otterflo-storage key export`: back the new file up, and delete the old copies.

- `rekey` and `key drop` run with the service's settings (`DATABASE_URL`, the storage settings and the key file): they list the chunks from the database and read each chunk's 16-byte header. `rekey` reads and rewrites every chunk of that version, so on a big store it takes a while and counts as requests on your bill; it is safe to stop and run again. `--jobs <n>` (default 16) sets how many chunks at once.
- `key drop` refuses while any chunk still uses the version, and never drops the current one.
- Until you drop an old version, the key file still opens what it sealed, and so does every older copy of the file: a key believed exposed isn't retired until `key drop` and the old copies are gone.

## Check the settings

The service checks its storage on start. To check settings without starting it:

```sh
otterflo-storage check
```

It reads the same variables as the service, opens the storage key's check objects when encryption is on, writes, reads (whole and a range) and deletes a probe object, and prints what is wrong if a step fails:

```
Storage check failed for the B2 bucket `acme-files` in us-west-004: B2 rejected the key: is the region right? A B2 key works only in its account's region (S3_REGION=us-west-004 sends requests to s3.us-west-004.backblazeb2.com). Also check that S3_ACCESS_KEY_ID is the keyID, not the key's name
  (writing the probe object; the store said: … <Code>InvalidAccessKeyId</Code> …)
```

## Move to another backend

`otterflo-storage migrate` copies every chunk from the current backend (the service's settings, from the environment) to another. Put the new backend's settings in a file, in the same format:

```sh
# r2.env
STORAGE_BACKEND=r2
R2_ACCOUNT_ID=0123456789abcdef0123456789abcdef
S3_BUCKET=acme-files
S3_ACCESS_KEY_ID=…
S3_SECRET_ACCESS_KEY=…
```

First count what would be copied, then copy:

```sh
otterflo-storage migrate --to r2.env --dry-run
otterflo-storage migrate --to r2.env
```

```
Copied 48210 of 48213 chunks (46.2 GiB) to the R2 bucket `acme-files` at https://….r2.cloudflarestorage.com.
Skipped 3 already there (2.9 MiB).
Read back 100 chunks from the target and checked them by hash: 100 match.
```

- **Safe to stop and run again.** Chunks never change, so a chunk the target already has is skipped, and a second run copies only what is missing.
- **Checked.** Each chunk is checked against its hash as it is read; a damaged one is left out and reported. At the end, a sample (100 by default, `--sample <n>`) is read back from the target and checked again.
- **The target reads only `--to`**: a file, or `--to KEY=VALUE` for single settings (keep secrets in the file, out of your shell history). Several `--to` are fine; later ones win.
- `--workspace <id>` copies one workspace's chunks (repeatable). `--jobs <n>` sets how many chunks are copied at once (default 16).
- The command exits non-zero if any chunk failed; run it again.
- **Encrypted on either side.** Each side's `STORAGE_ENCRYPTION` and `STORAGE_ENCRYPTION_KEY_FILE` come from its own settings (the target's from `--to`; the default key file is the same path on both sides, so set the target's when it should have a key of its own). An encrypted source is decrypted as it is read, an encrypted target encrypts as it is written (and makes its key file if it has none), and every chunk is checked by hash on its plaintext. An encrypted source's chunks are listed from the database, so `DATABASE_URL` must be set. To encrypt an existing store, migrate it to a new bucket (or folder) with `STORAGE_ENCRYPTION=on` in the target's settings.

To switch with no lost writes:

1. Run `migrate` while the service runs. This copies nearly everything.
2. Stop the service.
3. Run the same `migrate` again. It copies only the chunks added meanwhile.
4. Change the service's settings to the new backend and start it. Its start-up check confirms it can use them.

Keep the old storage until you have used the new one for a while.
