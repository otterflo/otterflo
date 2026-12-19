# Otterflo Cloud on a self-hosted server

Otterflo Cloud is four optional services a self-hosted Otterflo server can use with one link: **plugins** (app accounts through Otterflo's own verified apps), **models** (Otterflo Cloud models with your plan's usage, and agents' built-in lookups, web search and pages included, [lookups.md](lookups.md)), **github** (Otterflo's GitHub App) and **storage** (file contents in Otterflo Cloud instead of your own bucket). Each one is optional, and your server works without any of them. The design is in [contracts/cloud-services.md](../../contracts/cloud-services.md).

A server admin links the server in **Settings › Otterflo Cloud** and picks the services. This page covers linking, then each service's setup on the server as it ships.

## Linking the server

**Status:** in this release: the product API's side (`/v1/server/cloud…`) and the Settings › Otterflo Cloud screens (a Server group under Spend: link the server, paste a key, turn each service on or off, rotate the key, unlink, and the Storage page with the storage key). `OTTERFLO_CLOUD_KEY` links it from the server's settings instead.

### Who links

**Server admins**: the people whose verified email is in `SERVER_ADMIN_EMAILS` (comma-separated) in the API's settings, or, when it is unset, the owners of the server's oldest workspace. Everyone else sees whether the server is linked and which services are on, nothing more. The link covers the whole server: every workspace on it can use the services that are on.

### Three ways to link

| Way | How | When |
|---|---|---|
| Sign in and come back | **Link this server** (`POST /v1/server/cloud/link`) opens app.otterflo.com in a new tab: sign in or sign up, pick a plan, untick the services you don't want, and **Link**. The browser comes back to your server (`<API_PUBLIC_URL>/v1/server/cloud/link/return`), which exchanges a one-time code for the key (PKCE: the code is useless without the secret only your server holds) | The usual way |
| Paste a key | On app.otterflo.com, Linked servers › **Add a server with a key** shows a key once (`ofck_live_…`). Paste it in **Paste a key instead** (`PUT /v1/server/cloud/key`); the server checks it with Otterflo Cloud before keeping it | An admin who can't open a browser on the server's address |
| From the settings | `OTTERFLO_CLOUD_KEY=ofck_live_…` in the API's environment. It wins over any other key, is never stored, and Settings shows "Linked by this server's settings" with no Unlink or Rotate | Infrastructure as code |

The return goes to `API_PUBLIC_URL`, so it must be the address browsers reach the API at. Behind a proxy, route `/v1/server/cloud/link/return`, `/v1/server/cloud/approve/return` (the way back after the account approves another service) and `/v1/plugins/connect/return/` to the API as plain browser `GET`s.

### The key

- Sealed on your server with the same encryption as secrets: a key from `ENCRYPTION_KEYS`, or derived from `BETTER_AUTH_SECRET` without it ([encryption-keys.md](encryption-keys.md)). Keep the key that sealed it, or the server can't open its key and needs linking again.
- It never leaves the product API: never sent to a runner, a sandbox or the storage service, never logged, never shown again after linking (only its last 4).
- **Rotate key** (`POST /v1/server/cloud/key/rotate`) gets a new key; the old one stops at the new one's first use, at most 24 hours later.
- A pasted key binds to the first server that uses it; another server using it later is refused.

### What leaves your server when you link

Only what each service needs, and only for the services that are on:

| Always | Plugins | Models | GitHub | Storage |
|---|---|---|---|---|
| The server's id, name, web and API addresses and release; each workspace's id, name and address (registered on first use) | Each app account's id, provider and owner tag (an opaque hash, never a name or email); each call's API and input | Prompts and answers, passed to the model provider and not stored. Agents' web searches and the pages they read, passed through and kept only in a short cache for their workspace | Git traffic and API calls for repositories through Otterflo's GitHub App, not stored | Encrypted file chunks (below) |

The names and emails of your server's people never go to Otterflo Cloud, except the Otterflo account that linked it. IMAP mailboxes stay on your server, linked or not: their passwords never leave it.

### Events

Things that happen in the cloud first (an account the provider revoked, a sign-in finished in a tab that never came back, a GitHub delivery) wait in a queue for your server. The API reads it with an outbound long poll, so the server needs no inbound port and no public address for it; one API instance reads at a time (a Postgres advisory lock), and every event is handled once. Without events at all it still checks its accounts and link every hour.

### Unlinking

**Unlink** (`DELETE /v1/server/cloud`) revokes the key at once: app accounts through the cloud become disconnected, and the services stop. It waits while the storage service keeps files in Otterflo Cloud storage: move them out first (below). If the Otterflo account revokes the server on app.otterflo.com instead, Settings shows when, with **Link again**.

### Settings

| Variable (API) | What |
|---|---|
| `OTTERFLO_CLOUD` | `live` (the default), `fake` (in memory, for development; refused in production) or `off` (never talks to the cloud) |
| `OTTERFLO_CLOUD_URL`, `OTTERFLO_CLOUD_WEB_URL` | Default `https://cloud.otterflo.com` and `https://app.otterflo.com` |
| `OTTERFLO_CLOUD_KEY` | A key from the environment (above) |
| `SERVER_ADMIN_EMAILS` | Who manages the link (above) |

The API needs outbound HTTPS to `cloud.otterflo.com`; the runner and the storage service to `git.otterflo.com` and `storage.otterflo.com` when those services are on. Sandboxes reach none of them.

## Storage

With storage on, the storage service keeps file chunks in Otterflo Cloud storage (`storage.otterflo.com`, in front of Backblaze B2) instead of a bucket you run. Your server encrypts every chunk before it leaves, with a key only your server holds, so Otterflo Cloud stores ciphertext it can't read.

**Status:** in this release: the storage service's side (below) and the product API's route that hands it its credentials (`POST /internal/cloud/storage-credentials`). The encryption works with every backend ([storage.md](storage.md), "Encryption").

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

3. **Back up the storage key** as soon as the service has started: `otterflo-storage key export` prints it, or a server admin downloads it in Settings › Otterflo Cloud (`POST /v1/server/storage-key/export`, within 10 minutes of signing in; every download is recorded). Settings keeps a banner up until a server admin confirms they kept a copy. Store it in a password manager or an offline copy.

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
