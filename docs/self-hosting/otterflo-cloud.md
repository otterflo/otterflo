# Otterflo Cloud on a self-hosted server

Otterflo Cloud is four optional services a self-hosted Otterflo server can use with one link: **plugins** (app accounts through Otterflo's own verified apps), **models** (Otterflo Cloud models with your plan's usage), **github** (Otterflo's GitHub App) and **storage** (file contents in Otterflo Cloud instead of your own bucket). Each one is optional, and your server works without any of them. The design is in [contracts/cloud-services.md](../../contracts/cloud-services.md).

A server admin links the server in **Settings › Otterflo Cloud** and picks the services. This page covers each service's setup on the server as it ships; storage is first.

## Storage

With storage on, the storage service keeps file chunks in Otterflo Cloud storage (`storage.otterflo.com`, in front of Backblaze B2) instead of a bucket you run. Your server encrypts every chunk before it leaves, with a key only your server holds, so Otterflo Cloud stores ciphertext it can't read.

**Status:** the storage service's side (below) is in this release. Linking a server, and the product API's route that hands the storage service its credentials, come with Settings › Otterflo Cloud; until then the storage service stops at start with "the product API … has no storage-credentials route". The encryption works with every backend today ([storage.md](storage.md), "Encryption").

### Turning it on

1. Link the server with **storage** on (Settings › Otterflo Cloud).
2. Set the storage service's settings and restart it:

   ```sh
   STORAGE_BACKEND=otterflo-cloud
   ```

   That is all most servers need. The rest have defaults:

   | Setting | Default | What |
   |---|---|---|
   | `SERVICE_TOKEN` | (already set) | The storage service's token; the product API takes it as `STORAGE_SERVICE_TOKEN` |
   | `API_INTERNAL_URL` | `http://api:4302` | Where the storage service asks the product API for storage credentials, on the internal network |
   | `STORAGE_ENCRYPTION` | `on` | Encryption ([storage.md](storage.md), "Encryption"). `off` stores chunks unencrypted, named by their hashes; the server shows a warning |
   | `STORAGE_ENCRYPTION_KEY_FILE` | `/var/lib/otterflo/storage-key` | The storage key. In Docker, keep `/var/lib/otterflo` on a volume |

3. **Back up the storage key** as soon as the service has started: `otterflo-storage key export` prints it (Settings › Otterflo Cloud asks a server admin to do this, and keeps a banner up until they confirm). Store it in a password manager or an offline copy.

There are no storage keys to copy: the storage service asks the product API for short-lived credentials (an hour), and asks again 5 minutes before they expire. They live only in the service's memory, never in a file or an environment, and end with the link.

**Start order.** The storage service waits up to 5 minutes for the product API to answer, so the two may start in any order.

### Losing the key loses the files

Nobody can read the files without the storage key: not your server, not Otterflo Cloud, not support. A server restored from a backup needs the same key file. Rotating it, and what an older copy can still open: [storage.md](storage.md), "Rotating the key".

### Moving files in and out

Put the Otterflo Cloud settings in a file and copy with `migrate` while the service runs on your current storage:

```sh
# cloud.env
STORAGE_BACKEND=otterflo-cloud
API_INTERNAL_URL=http://api:4302
SERVICE_TOKEN=…
STORAGE_ENCRYPTION_KEY_FILE=/var/lib/otterflo/storage-key
```

```sh
otterflo-storage migrate --to cloud.env --dry-run
otterflo-storage migrate --to cloud.env
```

The chunks are encrypted on the way in (the key file is made if it doesn't exist yet) and checked by hash. Then stop the service, run the same command again, switch the service's settings to `STORAGE_BACKEND=otterflo-cloud` and start it ([storage.md](storage.md), "Move to another backend").

Moving out is the same command, run with the Otterflo Cloud settings and a `--to` file for your own bucket: the chunks are decrypted on the way out (the command lists them from the database, so `DATABASE_URL` must be set). **Unlinking waits for it:** Settings › Otterflo Cloud won't unlink the server while the storage service uses Otterflo Cloud storage.

### When something is wrong

The storage service checks everything on start and stops with a plain message:

| It says | What to do |
|---|---|
| "the product API refused the storage service's token: `SERVICE_TOKEN` must match the API's `STORAGE_SERVICE_TOKEN`" | Make the two the same |
| "Otterflo Cloud storage isn't available to this server: …" | The link has no storage, or was revoked: Settings › Otterflo Cloud. Or pick another `STORAGE_BACKEND` |
| "the product API … has no storage-credentials route" | The product API is older than the storage service: update it |
| "the product API … gave no Otterflo Cloud storage credentials in 5 minutes …" | The API isn't running, `API_INTERNAL_URL` is wrong, or the API can't reach Otterflo Cloud |
| "The storage key doesn't open what is stored in Otterflo Cloud storage. Is `STORAGE_ENCRYPTION_KEY_FILE` … the file this server used?" | Restore the key file from its backup |
| "`STORAGE_ENCRYPTION_KEY_FILE` … is missing, but Otterflo Cloud storage holds files encrypted with a storage key" | Restore the key file from its backup; the service won't make a new key over encrypted files |

While it runs:

| What fails | What happens |
|---|---|
| Otterflo Cloud storage can't be reached | Opening, downloading and saving file content that no cache holds fails; the tree, names, history, small files and what devices already have keep working |
| The product API can't give new credentials | The service keeps the ones it has until they expire (up to an hour), then answers `503` ("Otterflo Cloud storage can't be reached right now") until the API answers again |
| A plan limit on stored data is reached | New uploads are refused; reads and deletes work |

### What Otterflo Cloud sees

How many chunks each workspace has, their sizes, and when they are written and read. Not their content, their hashes or any file name: names, folders, history and small files (64 KiB or less) stay in your server's Postgres.
