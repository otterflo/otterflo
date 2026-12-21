# Desktop app

Otterflo for macOS, Windows and Linux (`contracts/desktop.md`): the workbench from `apps/web` in a Tauri 2 window, every workspace as a drive in Finder (the Mac) or a workspace folder (every OS), and the person's own Claude Code working in them. What differs by OS is in `src-tauri/src/platform`; the user guide is `docs/guide/desktop-app.md`.

| Folder | What |
|---|---|
| `src-tauri` | The app (Rust): windows, accounts and sign-in, the Keychain, the bridge (`window.otterfloDesktop`), the menu bar extra, `otterflo://` links and Claude Code. `src-tauri/src/drives` registers the File Provider domains; `src-tauri/src/folders` runs workspace folders (the sync engine's mirror, repo folders cloned with the person's git, the generated workspace map); `src-tauri/src/mac_runs` runs the tasks and chats a person sends to this Mac with their own Claude Code, through its ACP adapter ("Run my tasks on this Mac") |
| `hook` | `otterflo-hook`, Claude Code's `PostToolUse` hook, and the protocol the app shares with it. Shipped in `Contents/Helpers`, signed without the app's entitlements |
| `mcp` | `otterflo-mcp`, the stdio MCP server every agent's pointer file starts: it gets the agent's token from the app over `mcp.sock` and bridges to the workspace's Streamable HTTP address. With `--local <serverId>` it starts one of the person's own MCP servers on this computer instead, as the app says to (`src-tauri/src/local_servers`). Shipped and signed as the hook is |
| `macos` | The File Provider extension (Swift) and its build and signing scripts |
| `scripts` | `tauri-build.sh` (`tauri build` with the one allowed signing identity), `build-hook.sh` and `build-mcp.sh` (the Mac's); `build-installers.sh` (Windows and Linux); `release-feed.sh` (signs every OS's updates and writes the feed) |
| `static` | A placeholder page for Tauri's `frontendDist`: the windows load the web app from its address |

The desktop-only pages are in `apps/web/src/features/desktop`. Building, running and testing it are in `docs/development.md`, "The desktop app".

## Windows and Linux

The same app, built on the computer it is for (Tauri builds no other OS's installers). The installers are unsigned: `tauri.bundle.conf.json` adds the helpers beside the app (`bundle.externalBin`) and the per-user NSIS installer, the `.deb`, the `.rpm` and the AppImage.

**Windows 11 (x64 or Arm):** Visual Studio 2022's C++ build tools (with the ARM64 ones on Arm), [Git for Windows](https://git-scm.com/download/win), Node and pnpm, and Rust from [rustup](https://rustup.rs). In Git Bash, from the repository:

```sh
pnpm install --frozen-lockfile --filter '@otterflo/desktop...'
cargo test --workspace --manifest-path apps/desktop/src-tauri/Cargo.toml
apps/desktop/scripts/build-installers.sh ~/otterflo-installers
```

It writes `Otterflo_<version>_x64-setup.exe` (or `_arm64-setup.exe`). `pnpm --filter @otterflo/desktop tauri dev` runs the app against the dev stack, as on the Mac.

**Linux (Ubuntu 22.04 or later, Debian 12, x64 or arm64):** the build files for WebKitGTK and the platform services, then the same commands:

```sh
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libdbus-1-dev pkg-config patchelf file
apps/desktop/scripts/build-installers.sh ~/otterflo-installers
```

It writes `Otterflo_<version>_amd64.deb` (`_arm64.deb`), `_x86_64.rpm` (`_aarch64.rpm`) and `_x86_64.AppImage` (`_aarch64.AppImage`). Fedora: `sudo dnf install webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel openssl-devel dbus-devel`. Build on the oldest system the packages are for (CI and releases use Ubuntu 22.04): a package built on a newer one needs its newer glibc.

**CI.** Every pull request lints and tests the app's crates and the sync engine on `windows-latest`, `windows-11-arm`, `ubuntu-24.04` and `ubuntu-24.04-arm` (`.github/workflows/ci.yml`, `desktop`), and builds the four installers' sets as the run's artifacts (`desktop-installers`): `otterflo-windows-x64`, `otterflo-windows-arm64`, `otterflo-linux-x64`, `otterflo-linux-arm64`. Releases build them in `.github/workflows/desktop-release.yml` beside the Mac's, never holding it back.

**Checking a build from this Mac.** `cargo check --target x86_64-pc-windows-msvc` and `--target aarch64-unknown-linux-gnu` need those systems' C headers for a few dependencies (aws-lc, SQLite, WebKitGTK); CI is where they really build.
