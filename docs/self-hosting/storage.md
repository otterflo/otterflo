# Where files are stored

Otterflo keeps the contents of files as chunks (about 1 MiB each) in object storage. The storage service is the only part that touches it. On a self-hosted install you pick where the chunks go with one setting, `STORAGE_BACKEND`:

| `STORAGE_BACKEND` | Where | Good for |
|---|---|---|
| `local` | A folder on the machine | One machine, no cloud account. Back up the folder |
| `s3` (the default) | AWS S3, or any S3-compatible service (MinIO, Wasabi …) at `S3_ENDPOINT` | AWS, or your own object storage |
| `r2` | Cloudflare R2 | No egress fees: every device and teammate downloads the files |
| `b2` | Backblaze B2 | Low storage prices |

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

## Check the settings

The service checks its storage on start. To check settings without starting it:

```sh
otterflo-storage check
```

It reads the same variables as the service, writes, reads (whole and a range) and deletes a probe object, and prints what is wrong if a step fails:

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

To switch with no lost writes:

1. Run `migrate` while the service runs. This copies nearly everything.
2. Stop the service.
3. Run the same `migrate` again. It copies only the chunks added meanwhile.
4. Change the service's settings to the new backend and start it. Its start-up check confirms it can use them.

Keep the old storage until you have used the new one for a while.
