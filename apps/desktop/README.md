# Desktop app

Otterflo for macOS (`contracts/desktop.md`): the workbench from `apps/web` in a Tauri 2 window, every workspace as a drive in Finder, and the person's own Claude Code working in those drives. Windows and Linux come later.

| Folder | What |
|---|---|
| `src-tauri` | The app (Rust): windows, accounts and sign-in, the Keychain, the bridge (`window.otterfloDesktop`), the menu bar extra, `otterflo://` links and Claude Code. `src-tauri/src/drives` registers the File Provider domains |
| `hook` | `otterflo-hook`, Claude Code's `PostToolUse` hook, and the protocol the app shares with it. Shipped in `Contents/Helpers`, signed without the app's entitlements |
| `macos` | The File Provider extension (Swift) and its build and signing scripts |
| `scripts` | `tauri-build.sh` (`tauri build` with the one allowed signing identity) and `build-hook.sh` |
| `static` | A placeholder page for Tauri's `frontendDist`: the windows load the web app from its address |

The desktop-only pages are in `apps/web/src/features/desktop`. Building, running and testing it are in `docs/development.md`, "The desktop app".
