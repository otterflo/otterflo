# The desktop app

The Otterflo app for Mac, Windows and Linux keeps your workspaces on your computer, in sync with Otterflo both ways, and lets your own agents, such as Claude Code and Codex, work in them. On a Mac each workspace can be a drive in Finder; on every computer it can be a workspace folder.

## Download

In Otterflo, in a browser: the Help menu (the **?** at the right end of the bottom row, or above your workspace's square while the side panel is hidden) › **Get the Mac app**, **Get the Windows app** or **Get the Linux app**, for the computer you are on (**Get the desktop app** on any other). It is also in Settings › Account › Devices, and under **Finish setting up** on [a new workspace's Home](getting-started.md#your-first-day). Every file is also on each release's GitHub page, https://github.com/otterflo/otterflo/releases/latest.

| Computer | File | Latest |
|---|---|---|
| Mac with Apple silicon (M1 or later), macOS 13 or later | `Otterflo_<version>_aarch64.dmg` | https://releases.otterflo.com/desktop/Otterflo.dmg |
| Windows 11, x64 | `Otterflo_<version>_x64-setup.exe` | https://releases.otterflo.com/desktop/Otterflo_x64-setup.exe |
| Windows 11 on Arm | `Otterflo_<version>_arm64-setup.exe` | https://releases.otterflo.com/desktop/Otterflo_arm64-setup.exe |
| Ubuntu 22.04 or later, Debian 12, x64 | `Otterflo_<version>_amd64.deb` | https://releases.otterflo.com/desktop/Otterflo_amd64.deb |
| Ubuntu 22.04 or later, Debian 12, Arm | `Otterflo_<version>_arm64.deb` | https://releases.otterflo.com/desktop/Otterflo_arm64.deb |
| Fedora 40 or later, x64 | `Otterflo_<version>_x86_64.rpm` | https://releases.otterflo.com/desktop/Otterflo_x86_64.rpm |
| Fedora 40 or later, Arm | `Otterflo_<version>_aarch64.rpm` | https://releases.otterflo.com/desktop/Otterflo_aarch64.rpm |
| Any other Linux, x64 or Arm | `Otterflo_<version>_x86_64.AppImage`, `_aarch64.AppImage` | https://releases.otterflo.com/desktop/Otterflo_x86_64.AppImage, `…_aarch64.AppImage` |

There is no build for Intel Macs yet.

Every file is built in public, on GitHub. To check one came from there: `gh attestation verify <file> -R otterflo/otterflo`. The Mac app is signed and notarized by Apple. The Windows and Linux apps aren't signed yet, so Windows warns about them once (below).

## Install

**Mac.** Open the DMG and drag **Otterflo** to **Applications**, then open it from there.

**Windows.** Open `Otterflo_<version>_x64-setup.exe` (or `_arm64-setup.exe`). It installs for you only, with no administrator needed. Because the app isn't signed yet, Windows shows a blue window, **Windows protected your PC**, "Microsoft Defender SmartScreen prevented an unrecognized app from starting". Choose **More info**, check that the app is `Otterflo_<version>_x64-setup.exe`, then choose **Run anyway**. Windows asks once per download. Otterflo is then in the Start menu, and starts when you sign in to Windows (**Open at login** in the tray's menu turns that off).

**Ubuntu and Debian.** Install the package with its dependencies:

```sh
sudo apt install ./Otterflo_<version>_amd64.deb
```

**Fedora.**

```sh
sudo dnf install ./Otterflo_<version>_x86_64.rpm
```

**AppImage**, on any other Linux: make it runnable, then open it.

```sh
chmod +x Otterflo_<version>_x86_64.AppImage
./Otterflo_<version>_x86_64.AppImage
```

On Linux, Otterflo keeps your sign-in in the desktop's keyring (GNOME Keyring or KWallet). Without one, you sign in again each time it starts, and it says so once. Its icon is in the panel on KDE, Cinnamon, Xfce and Ubuntu; on GNOME without the AppIndicator extension there is no icon, and closing the window minimizes it instead.

## Sign in

1. **Set up this computer** starts with **Sign in with your browser**: the browser asks **Sign in to Otterflo on Alex's Mac?** (your computer's name), after you sign in there if you need to. Choose **Continue**. The app never sees your password.
2. On a Mac, **Choose your drives**: each of your workspaces becomes a drive unless you turn it off. Then **Keep files on this computer?** **Online-only until opened**, the default, uses almost no space. **Keep on this Mac** downloads everything and works offline. Then choose **Open Finder**.
3. On Windows and Linux, **Choose your workspaces**, then each one's folder: Otterflo suggests `C:\Users\<you>\Otterflo\<workspace>` on Windows and `~/Otterflo/<workspace>` on Linux. Then choose **Open File Explorer** (or **Open Files**).

## The drive in Finder (Mac)

The first time, macOS asks whether to allow Otterflo's drive: allow it. If you missed the prompt, turn Otterflo on in System Settings › General › Login Items & Extensions, under **File Providers**.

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

Beside your team folders, **Private** holds your own files: only you see it (it was called My files before December 2026). A team's `Tasks` and `Projects` folders, and designs, carry Otterflo's glyph. Those two folders can't be renamed or deleted from Finder, though what's in them can. A file you delete in Finder can be brought back from [History](history.md) in Otterflo. A GitHub repo folder is a clone made by your own git in `~/Otterflo/.repos`, linked at its place in the drive. Until it is there, Settings › This computer › Drives lists it under its drive, with why: cloning, waiting for another repo, git's message when the clone failed, or what's in the way at its path.

A clone that fails tries again on its own after 1, 5, 15 and 60 minutes, then every hour, and soon after your computer is back online. One blocked by files at its path clones, or appears in the drive, as soon as you move them. **Try again** doesn't wait. This is the same in a workspace folder.

## Favorites

On a Mac and on Linux, while you have starred something in Otterflo, the drive and the workspace folder show a **Favorites** folder at the top. It holds a link to each file and folder you starred, at its real place: opening `Favorites/plan.md` opens `Marketing/plan.md` itself, and a change there is a change to that file. Chats and routines stay in the app. On Windows there is no Favorites folder yet.

- Finder lists the links by name. Two starred items with the same name show as `plan.md` and `plan 2.md`, in your favorites order.
- Delete a link to unstar the item. The file itself stays where it is. Deleting the whole folder unstars nothing: it comes back.
- Star things in Otterflo. Putting a file in Favorites doesn't star it: the file stays on this computer only, and a file moved there leaves its folder in Otterflo (restore it from its history).
- Something you can no longer open leaves Favorites within a minute. The folder goes when nothing is starred.
- Favorites never syncs: it is this computer's view of your stars, and agents on this computer are told to skip it.

A team folder named **Favorites**, **Shared with you** or **Skills** from before those names were kept shows as `Favorites (team)` (and so on) on your computer, and keeps its name in Otterflo.

## Shared with you

While someone has shared something from their Private with you ([Share a private file with people](sharing.md)), the drive and the workspace folder have a **Shared with you** folder at the top, beside the team folders. Each item in it is the shared item itself, not a copy, under the name you see in the app (`Offsite plan (Sam Taylor).md` when two have the same name).

- **Can edit:** your changes sync to its owner like any change. Inside a shared folder you can add, rename, move and delete.
- **Can view:** it is read only, and a change made anyway is put back.
- The items themselves can't be renamed, moved or deleted here, and nothing can be added at the top of **Shared with you**.
- When sharing ends, the item leaves the folder, and the folder goes with the last one. Changes from others arrive within a couple of minutes.

## A workspace folder

A workspace can be a real folder: every file downloaded, documents syncing both ways, and each GitHub repo folder a clone made by your own git. It is the only kind on Windows and Linux, and on a Mac it is for developers.

1. In Settings › This computer › Drives, open the workspace's **···** menu and choose **Use a workspace folder…**. On Windows and Linux, choose **Set up a folder** in Settings › This computer.
2. Pick **A workspace folder**, then the folder. Otterflo suggests `~/Code/<workspace address>` on a Mac, `C:\Users\<you>\Otterflo\<workspace address>` on Windows and `~/Otterflo/<workspace address>` on Linux. It must be empty, or this workspace's folder from before, and outside iCloud Drive, OneDrive, Dropbox, Google Drive, Box, Nextcloud, other synced folders and git repos: another app syncing it a second time can break git repos.
3. Choose **Use this folder**. On a Mac with the drive on, the drive turns off first, and its last changes upload.

On one computer a workspace is a drive or a folder, never both. **Stop syncing this folder** leaves every file where it is. A repo folder that couldn't be cloned tries again on its own, as on a drive. Repo folders need git: on Windows, install [Git for Windows](https://git-scm.com/download/win); on Linux, `sudo apt install git` or `sudo dnf install git`.

## What syncs

Everything in the team folders you can open syncs both ways. These never sync, on a drive or in a folder: `.DS_Store`, `._*` files, Finder's `Icon` files, `.localized`, `.Trashes`, Windows' `desktop.ini` and `Thumbs.db`, `.claude/settings.local.json`, and editors' swap and backup files (`*.swp`, `*~`, `.#*`).

A workspace folder also never syncs:

- repo folders and any other git checkout;
- `node_modules` and other generated folders, such as `.next`, `.venv` and `__pycache__`;
- build output beside its project file, such as `target`, `dist` and `build`, and virtual environments;
- anything a `.gitignore` covers;
- team folders you leave out on this computer, and the files at the folder's root, such as the `AGENTS.md` and `CLAUDE.md` Otterflo writes there for agents (hidden in Finder on a Mac, in a drive too: agents still read them);
- the **Favorites** folder (on a drive too).

**Files with keys stay here.** A new `.env`, `.npmrc`, SSH key or certificate (`.pem`, `.p12`, `.pfx`) that you put in a drive or a folder isn't uploaded by itself: its name says it holds keys. To share one with everyone who can open the folder, upload it in the web app. One that is in Otterflo already syncs as before.

**Names Windows can't hold.** A name with `< > : " \ | ? *` in it, one that ends in a dot or a space, or a name Windows keeps for itself, such as `CON` or `aux.txt`, shows on Windows with a look-alike character: `Q1: plan.md` is `Q1꞉ plan.md`, `CON.txt` is `ＣON.txt`. It keeps its own name in Otterflo and on other computers. Two files whose names differ only in capital letters, such as `Plan.md` and `plan.md`, can't share a folder on Windows (or on most Macs): the second shows as `Plan (2).md` here, and keeps its own name in Otterflo. Nothing is overwritten.

**Pause syncing** is in the menu bar's otter on a Mac and the tray's on Windows and Linux.

## Agents on this computer

- **Agents**, in Settings › This computer: a switch for each agent, such as Claude Code, Codex and Cursor. They're on by default in every workspace's drive or folder: Claude Code's always, and each other agent's once it's installed on this computer. Where you keep your own settings file for an agent, such as your own `.mcp.json`, its switch stays off until you turn it on; Otterflo then keeps yours in `.otterflo/your-files`. On, Otterflo writes the agent's settings file in the drive or folder, read only, and the agent reaches Otterflo through the app with your account, with nothing to sign in to. The row says what to do once, such as "Start claude in ~/Code/acme and allow otterflo". A switch you turn off stays off for that workspace.
- **MCP servers on this computer**, in Plugins › On this computer: your own MCP servers, added to the same settings files, so only agents on this computer see them. Secret values stay in this computer's keychain ([MCP servers on this computer](teamspace-plugins.md#mcp-servers-on-this-computer)).
- **Run my tasks on this computer**, in Settings › This computer: tasks and chats you start yourself can run here, in your own Claude Code or Codex, on your own plan. Only you can send work here: routines and teammates' requests never come. Otterflo never sees your Claude login. It needs the workspace on this computer, and offers **Install** when an agent's adapter is missing. With no sandbox here, commands and edits outside the drive or folder ask you first; edits in it, or in the conversation's own copy of a repo, run on their own ([What agents do on their own](agent-rules.md#on-your-own-computer)). Your own Claude Code allow rules and hooks don't apply to these runs. Antigravity is on the Mac only.
- **Private files**: an agent here can use a repo's `.env.local` and other files git skips, once you add them on the repo's page ([Private files](code.md#private-files)).
- Runs that Otterflo starts itself, such as routines and teammates' requests, use the workspace's model keys, never your Claude Code.

## Zoom

**⌘+**, **⌘−** and **⌘0** on a Mac (**Ctrl** on Windows and Linux) zoom the app in, out and back to 100%, from 50% to 200%, as a browser does; **⌘=** and the numpad's keys work too. They are also in View › **Zoom In**, **Zoom Out** and **Actual Size** (in the tray's menu on Windows and Linux). The level stays for every window until you change it, after restarts too.

## Updates

The app looks for a new version a minute after it starts and every 6 hours, and downloads it in the background. The menu (the menu bar's otter on a Mac, the tray's on Windows and Linux) then shows **Restart to update to _version_**: choose it, or quit the app, and the new version is in place. **Check for updates…** looks now.

The Windows app and the AppImage update themselves the same way. A `.deb` or `.rpm` belongs to your package manager: the menu says **A new version is ready: download it**, which downloads the new package; install it as above.
