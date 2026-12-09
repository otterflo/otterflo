# The Mac app and drive

The Otterflo app for Mac puts each workspace in Finder as a drive, keeps its files in sync with Otterflo both ways, and lets your own agents, such as Claude Code, work in them.

## Download

- In Otterflo, in a browser: the Help menu (the **?** at the right end of the bottom row, or at the bottom of the bar on the left while the side panel is hidden) › **Get the Mac app**. It is also in Settings › Account › Devices, and on Home while a workspace has no files. It downloads the latest DMG, https://releases.otterflo.com/desktop/Otterflo.dmg.
- Each release's DMG is also on its GitHub release, https://github.com/otterflo/otterflo/releases/latest: the file `Otterflo_<version>_aarch64.dmg`.

The app needs a Mac with Apple silicon (M1 or later) and macOS 13 or later. There is no build for Intel Macs, Windows or Linux yet.

Each DMG is built, signed and notarized in public, on GitHub. To check one came from there: `gh attestation verify Otterflo_<version>_aarch64.dmg -R otterflo/otterflo`.

## Install and sign in

1. Open the DMG and drag **Otterflo** to **Applications**, then open it from there.
2. **Set up this Mac** takes three steps. First, **Sign in with your browser**: the browser asks **Sign in to Otterflo on Alex's Mac?**, after you sign in there if you need to. Choose **Continue**. The app never sees your password.
3. **Choose your drives:** each of your workspaces becomes a drive unless you turn it off.
4. **Keep files on this Mac?** **Online-only until opened**, the default, uses almost no space. **Keep on this Mac** downloads everything and works offline. Then choose **Open Finder**.

## Turn the drive on

The first time, macOS asks whether to allow Otterflo's drive: allow it. If you missed the prompt, turn Otterflo on in System Settings › General › Login Items & Extensions, under **File Providers**.

## The drive in Finder

Each workspace is a drive under **Locations** in Finder's sidebar, with the otter, and at `~/Otterflo/<workspace>`. Inside are the team folders you can open, and new ones appear by themselves. A file downloads when you open it.

| Mark | Means |
|---|---|
| Finder's cloud | Online-only: not downloaded yet |
| Checkmark | On this Mac |
| Arrows | Syncing |
| Warning, with **Changed here and in Otterflo** | A conflict. Otterflo's version stays, and yours is saved beside it: `plan.md` becomes `plan (Alex's Mac).md` |
| **Kept on this Mac**, beside the name | Kept downloaded |

Right-click a file or folder for:

| Action | Does |
|---|---|
| **Open in Otterflo** | Opens it in the app |
| **Open in Claude Code** | Opens your terminal or editor there, for Claude Code |
| **Keep on this Mac** | Downloads it and keeps it |
| **Remove download** | Frees the space. It stays in Otterflo |
| **Copy Otterflo link** | Copies its link |

Beside your team folders, **Private** holds your own files: only you see it (it was called My files before December 2026). A team's `Tasks` and `Projects` folders, and designs, carry Otterflo's glyph. Those two folders can't be renamed or deleted from Finder, though what's in them can. A file you delete in Finder can be restored from its history in Otterflo. A GitHub repo folder is a clone made by your own git in `~/Otterflo/.repos`, linked at its place in the drive.

## Favorites in Finder

While you have starred something in Otterflo, the drive and the workspace folder show a **Favorites** folder at the top. It holds a link to each file and folder you starred, at its real place: opening `Favorites/plan.md` opens `Marketing/plan.md` itself, and a change there is a change to that file. Chats and routines stay in the app.

- Finder lists the links by name. Two starred items with the same name show as `plan.md` and `plan 2.md`, in your favorites order.
- Delete a link to unstar the item. The file itself stays where it is. Deleting the whole folder unstars nothing: it comes back.
- Star things in Otterflo. Putting a file in Favorites doesn't star it: the file stays on this Mac only, and a file moved there leaves its folder in Otterflo (restore it from its history).
- Something you can no longer open leaves Favorites within a minute. The folder goes when nothing is starred.
- Favorites never syncs: it is this Mac's view of your stars, and agents on this Mac are told to skip it.

### Shared with you

While someone has shared something from their Private with you ([Share a private file with people](sharing.md)), the drive has a **Shared with you** folder at its top, beside the team folders. Each item in it is the shared item itself, not a copy, under the name you see in the app (`Offsite plan (Sam Taylor).md` when two have the same name).

- **Can edit:** your changes sync to its owner like any change. Inside a shared folder you can add, rename, move and delete.
- **Can view:** it is read only, and a change made anyway is put back.
- The items themselves can't be renamed, moved or deleted from Finder, and nothing can be added at the top of **Shared with you**.
- When sharing ends, the item leaves the folder, and the folder goes with the last one. Changes from others arrive within a couple of minutes.

A workspace folder shows **Shared with you** the same way.

## A workspace folder instead

For developers, a workspace can be a real folder instead of a drive: every file downloaded, documents syncing both ways, and each GitHub repo folder a clone made by your own git.

1. In Settings › This Mac › **Drives**, open the workspace's menu and choose **Use a workspace folder…**
2. Pick **A workspace folder**, then the folder. Otterflo suggests `~/Code/<workspace address>`. It must be empty, or this workspace's folder from before, and outside iCloud Drive, Dropbox, other synced folders and git repos.
3. Choose **Use this folder**. The drive turns off first, and its last changes upload.

On one Mac a workspace is a drive or a folder, never both. **Stop syncing this folder** leaves every file where it is.

## What syncs

Everything in the team folders you can open syncs both ways. These never sync, on a drive or in a folder: `.DS_Store`, `._*` files, Finder's `Icon` files, `.localized`, `.Trashes`, `.claude/settings.local.json`, and editors' swap and backup files (`*.swp`, `*~`, `.#*`).

A workspace folder also never syncs:

- repo folders and any other git checkout;
- `node_modules` and other generated folders, such as `.next`, `.venv` and `__pycache__`;
- build output beside its project file, such as `target`, `dist` and `build`, and virtual environments;
- anything a `.gitignore` covers;
- team folders you leave out on this Mac, and the files at the folder's root, such as the `AGENTS.md` and `CLAUDE.md` Otterflo writes there for agents;
- the **Favorites** folder (on a drive too).

**Pause syncing** is in the menu bar's otter.

## Agents on this Mac

- **Agents**, in Settings › This Mac: a switch for each agent, such as Claude Code, Codex and Cursor. On, Otterflo writes the agent's settings file in the drive or folder, read only, and the agent reaches Otterflo through the app with your account, with nothing to sign in to. The row says what to do once, such as "Start claude in ~/Code/acme and allow otterflo".
- **Run my tasks on this Mac**, in Settings › This Mac: tasks and chats you start yourself can run here, in your own Claude Code or Codex, on your own plan. Only you can send work here: routines and teammates' requests never come. Otterflo never sees your Claude login. It needs the workspace on this Mac, and offers **Install** when an agent's adapter is missing. With no sandbox here, commands and edits outside the drive ask you first; edits in the drive, or in the conversation's own copy of a repo, run on their own ([What agents do on their own](agent-rules.md#on-your-mac)). Your own Claude Code allow rules and hooks don't apply to these runs.
- Runs that Otterflo starts itself, such as routines and teammates' requests, use the workspace's model keys, never your Claude Code.

## Updates

The app looks for a new version a minute after it starts and every 6 hours, and downloads it in the background. The menu bar's otter then shows **Restart to update to _version_**: choose it, or quit the app, and the new version is in place. **Check for updates…** looks now.
