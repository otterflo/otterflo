# The runner

Hosted Otterflo runs on the internet, so it can't reach a database that has only a private address: `10.x.x.x`, `192.168.x.x`, `172.16.x.x` to `172.31.x.x`, `localhost`, or a name ending in `.internal`. The runner is a small program you install on a machine that can reach the database. It connects out to Otterflo over HTTPS and asks for work, so nothing needs to reach it: no open port, no tunnel.

## What you need

- A Linux machine, x86_64 or arm64, with systemd, that can reach the database.
- Docker Engine 24 or later. The script says how to install it when it's missing, and doesn't install it.
- `curl`, `openssl` 3 (to check the release's signature), and root or `sudo`.
- An owner or admin of the workspace, to approve it.

## Install

On that machine:

```sh
curl -fsSL https://app.otterflo.com/install/runner | sh
```

The script:

1. Checks the machine: Linux, systemd, Docker Engine 24 or later.
2. Downloads `otterflo-runner` from the release Otterflo names, and checks its SHA-256 and its signature against Otterflo's release key, which is in the script.
3. Makes its system users, `otterflo-runner` and `otterflo-view`, its data folder, `/var/lib/otterflo-runner`, and its settings file, `/etc/otterflo-runner/env`, which only root can read.
4. Signs the runner in with a code you approve in a browser (next section).
5. Offers `fuse3` and gVisor (stronger isolation), then starts `otterflo-runner.service` and a daily update check.
6. Runs `otterflo-runner doctor` and says what's next.

It sends nothing but what it needs, and no telemetry. Run it again to repair or upgrade the install. The server is named after its host name; to pick another: `curl -fsSL https://app.otterflo.com/install/runner | OTTERFLO_RUNNER_NAME=db-box sh`.

## Approve its code

The script prints:

```
On a computer signed in to Otterflo, open https://app.otterflo.com/runner and enter WDJB-MJHT. This server will be called db-box.
```

1. Open https://app.otterflo.com/runner and type the code. **Connect db-box?** shows what asked: its system, its address and when.
2. Pick the workspace. Then choose the option named after it, **Acme**: "A team server: routines and teammates' runs, on this server's own API keys." Not **Just me**: a server that is only yours serves no databases. Only owners and admins can add a team server.
3. Check its **Name** and choose **Approve**. The page says **db-box is connected**.

A code lasts 10 minutes and works once. Only approve a code shown on a server you set up yourself just now.

The script's last line says to add model keys to `/etc/otterflo-runner/env`. Those are for agents the server runs: serving a database needs none.

## Connect a database from it

1. In Otterflo, open Plugins and choose **Connect** on Postgres. Under **Connect from**, pick **From your network**, which comes first on app.otterflo.com. **From the internet** is for a database with a public address: a private one typed there, or refused when checked, leads back here.
2. **Runner:** pick the runner. While the workspace has none, the page shows the install command from above and waits; once the runner connects, it is picked for you. **Install the runner on another machine** shows the command again, for a database the first runner can't reach.
3. **Database:** the address as the runner reaches it, without a password, such as `postgresql://otterflo_reader@db.internal:5432/prod?sslmode=require`.
4. **Put it in a team folder:** the team folder, and the database's **Name**. Whoever can open the folder can use the database.
5. **Put this on db-box:** choose **Save it to get its id**, then **Copy**. Put the entry in the runner's sources file, `/var/lib/otterflo-runner/sources.json` for a runner the script installed. The `otterflo-runner` user must be able to read it. One file holds every database the runner serves, each under its id, and edits apply at once.

   ```json
   { "sources": {
     "<source id>": {
       "host": "db.internal", "port": 5432, "database": "prod",
       "user": "otterflo_reader", "passwordEnv": "PROD_PASSWORD", "sslMode": "require"
     }
   } }
   ```

6. Add the password as a line in `/etc/otterflo-runner/env`, under the name the entry gives it (`PROD_PASSWORD=…`). Edit the file as root, for example with `sudoedit`. Then restart the runner, so it reads the line:

   ```sh
   sudo systemctl restart otterflo-runner
   ```

7. Back in Otterflo, choose **Check**: **Runner has the settings**, **Reachable** and **Read-only role**. Then choose **Connect and set masking**.

Use a login that can only read. **Setup script**, beside the entry, copies SQL that makes one, `otterflo_reader`.

## Why it's safe

- **Outbound only.** The runner connects out over HTTPS. Nothing connects in.
- **The password never leaves the machine.** It stays in `/etc/otterflo-runner/env`. Otterflo keeps no connection for the database, only which runner serves it.
- **Every query is read-only.** One `SELECT`, in a read-only transaction that is rolled back, with time and row limits.
- **Masking per audience.** Each person, and each agent working for them, sees only the columns their audience may. The runner refuses hidden columns and masks masked ones before anything leaves it.
- **Checked releases.** The script and `otterflo-runner update` install a release only after its SHA-256 and its signature from Otterflo's release key check out.
- **Its own system user.** The service runs as `otterflo-runner`, with systemd's protections. That user is in the `docker` group, which is root on that machine.
- **Removing it stops it.** Settings › Runners (or **Runners** in the Plugins side panel) › the runner › **···** › **Remove**: its token stops working at once, its runs end, and its databases are unreachable until you give them another runner.

## Other ways to run it

Without systemd, or in a container: Settings › Runners › **Add a runner** shows a token once and the commands to start the runner with it, `docker run … otterflo-runner remote` among them. `sudo otterflo-runner login --token-file <file>` signs an installed runner in with such a token instead of a code.

## Updates and checks

- The daily check updates the runner once no run is going. `sudo otterflo-runner update` updates it now, and `--check` only says whether there is a newer release. The list in Settings › Runners says when a runner needs an update, and which are online.
- A runner's own page says what it serves (agents, model keys, databases, whether Docker answers) and shows its newest runs. **Rename** and **Remove** are in its **···** menu.
- `sudo otterflo-runner doctor` checks Docker, the network to Otterflo, disk space, the images, the token and the service, and prints a fix for each problem it finds. It changes nothing.
