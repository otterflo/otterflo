# The drive extension

Every Otterflo workspace as a drive in Finder: a File Provider extension (`NSFileProviderReplicatedExtension`), bundled in the Tauri app at `Contents/PlugIns/OtterfloDrive.appex`. The contract is `contracts/desktop.md` ("Drives", "The sync engine", "Signing the app"). The app's side, which adds and removes drives, is `apps/desktop/src-tauri/src/drives`.

## Layout

| Path | What |
|---|---|
| `OtterfloDriveKit/` | A Swift package with the logic, so `swift test` runs it: the engine protocol, items, badges, Finder's actions, links, the files shared with the app, storage tokens, the enumerators, and `DevEngine` |
| `Extension/` | The extension's target: the `NSFileProviderReplicatedExtension` class, `UniFFIEngine` (the sync engine, `crates/otterflo-sync`, behind the package's protocol) and the system services. Also its resources, which the target copies as they are: `Assets.xcassets` (the sidebar's otter, a custom symbol) and the folder glyphs, `badge-*.icns` |
| `DevHost/` | Otterflo Drive Dev: a stand-in for the app while developing (below) |
| `Config/` | Build settings, Info.plists and entitlements. `App-Info.plist` is merged into the Tauri app's |
| `Generated/` | The sync engine's Swift bindings (build output, not committed) |
| `scripts/build-extension.sh` | Builds everything the Tauri app bundles; `tauri build` runs it |
| `scripts/draw-badges.swift` | Draws the folder glyphs into `Extension/badge-*.icns` (`swift scripts/draw-badges.swift`) |

## Building

On the Mac, not in Docker. One command, also from a fresh clone:

```sh
apps/desktop/macos/scripts/build-extension.sh Debug
```

It builds the sync engine and its bindings (`crates/otterflo-sync/scripts/swift-bindings.sh`), then the extension with `xcodebuild`, into `macos/build/AppContents`, and writes the app's entitlements. After that, Xcode can open `OtterfloDrive.xcodeproj` too. `tauri build` runs it with `Release` (`Debug` for `--debug`).

Tests: `cd apps/desktop/macos/OtterfloDriveKit && swift test`.

## Signing

The extension only loads when the app and the extension are signed by the same team.

1. Copy `Signing.local.xcconfig.example` to `Signing.local.xcconfig` and fill in `DEVELOPMENT_TEAM` (developer.apple.com › Account › Membership) and `OTTERFLO_SIGNING_IDENTITY`: the SHA-1 that `security find-identity -v -p codesigning` lists for that team's certificate. Never a name: a Mac with several teams has more than one "Apple Development: <name>". `scripts/signing-identity.sh` refuses an identity of another team. The file is never committed.
2. Sign in to Xcode with that team (Xcode › Settings › Accounts).
3. Build once. Xcode's automatic signing registers the bundle ids, the App Group, the Keychain group and this Mac, and makes development profiles.
4. Sign the app with the same identity, by its SHA-1: `APPLE_SIGNING_IDENTITY=<OTTERFLO_SIGNING_IDENTITY> pnpm --filter @otterflo/desktop tauri:build:debug`. The build refuses any other.
5. The first time a drive is added, turn it on in System Settings › General › Login Items & Extensions, under File Providers (or answer macOS's prompt).

For Developer ID builds (releases), make two Developer ID provisioning profiles on developer.apple.com, for `com.otterflo.desktop` and `com.otterflo.desktop.drive`, and pass their paths in `OTTERFLO_APP_PROFILE` and `OTTERFLO_EXTENSION_PROFILE`, with the team's Developer ID Application certificate as the signing identity. `scripts/build-extension.sh` checks both profiles (`scripts/developer-id.sh`), builds the extension unsigned and signs it itself, with its profile, its entitlements filled in for the team, the hardened runtime and a secure timestamp.

## Releases

`scripts/release.sh <version> <out dir>` makes a release on a Mac with Apple silicon: the app signed with Developer ID inside out, notarized and stapled, the update (`.app.tar.gz`), the DMG (signed, notarized, stapled) and their `SHA256SUMS` (`contracts/desktop.md`, "Releases" and "Updates"). Its header lists the settings. `../scripts/release-feed.sh <version> <out dir>` then signs the update with the update key, checks the signature as the app's updater does (`../scripts/verify-update.mjs`) and writes the feed, `desktop/latest.json`. It runs on any OS with Node.

Otterflo's own releases split the two. This repository's `Desktop release` workflow (`.github/workflows/desktop-release.yml`) builds, signs and notarizes the tag's app on GitHub's Mac runners, in public, after a reviewer approves the run. It attaches the DMG and the update to the tag's GitHub release with build provenance. Otterflo Cloud's workflow checks that provenance, signs the update with the update key and publishes both to releases.otterflo.com. The update key never reaches this repository. To check a download:

```sh
gh attestation verify Otterflo_<version>_aarch64.dmg -R otterflo/otterflo
```

It says which workflow run, at which commit, built the file. `--unsigned` does everything but Apple's parts, to try a release on any Mac:

```sh
pnpm --dir apps/desktop exec tauri signer generate --ci -p "" -w /tmp/update.key
OTTERFLO_UPDATE_PUBKEY="$(cat /tmp/update.key.pub)" \
  apps/desktop/macos/scripts/release.sh --unsigned 0.0.2 /tmp/otterflo-release
TAURI_SIGNING_PRIVATE_KEY_PATH=/tmp/update.key TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" \
  OTTERFLO_UPDATE_PUBKEY="$(cat /tmp/update.key.pub)" \
  apps/desktop/scripts/release-feed.sh 0.0.2 /tmp/otterflo-release
OTTERFLO_RELEASE_DIR=/tmp/otterflo-release OTTERFLO_UPDATE_PUBKEY="$(cat /tmp/update.key.pub)" \
  cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --test updates_feed -- --ignored
```

The last command reads that feed with the app's own updater. `scripts/developer-id-check.sh` checks the profile and entitlement checks with stand-in profiles; nothing reaches Apple. A debug build looks for updates only at `OTTERFLO_UPDATE_FEED`, checked with `OTTERFLO_UPDATE_PUBKEY`.

## Trying it in Finder without the app

Otterflo Drive Dev (`DevHost/`) stands in for the app. It has ids and groups of its own (`com.otterflo.desktop.dev`, its extension `com.otterflo.desktop.dev.drive`, App Group and Keychain group `<team>.com.otterflo.desktop.dev`), so it never takes the real app's place with File Provider. Only `scripts/build-dev-host.sh` builds it, into `macos/build/DevDerivedData`; `tauri build` never does. Debug builds include a dev engine: a folder on this Mac plays the server, so a drive works without the stack.

```sh
apps/desktop/macos/scripts/build-dev-host.sh
dev=apps/desktop/macos/build/DevDerivedData/Build/Products/Debug/OtterfloDriveDev.app/Contents/MacOS/OtterfloDriveDev
$dev add u7Qm2Kx9 4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b "Acme Software"
$dev write u7Qm2Kx9.4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b Sales/pricing-faq.md "Changed in Otterflo"
$dev keep u7Qm2Kx9.4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b Marketing on
$dev list
$dev remove u7Qm2Kx9.4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b
```

`add` makes a drive with sample team folders and files. `write` changes a file as if in Otterflo. `keep` is Keep on this Mac, the way the app does it. `add-real` and `session` try the sync engine against the dev stack. `DevHost/DevHost.swift` lists every command. Its drives are a provider of their own: turn it on once in System Settings › General › Login Items & Extensions. The Tauri app makes dev drives too, with `OTTERFLO_DRIVE_ENGINE=dev`.

## Marks in Finder: a check by hand

The sidebar's icon and the folder glyphs (`contracts/desktop.md`, "Marks and locks on the drive") are drawn by Finder, so no test sees how they look. `ActionsTests` does compile the asset catalog and draw the otter at every weight and scale: Finder asks for the small and large scales, and in 0.13.0 the otter had only one drawing, so Finder crashed each time a window opened. After a change to them, look on a Mac with a dev build (signed, as in "Trying it in Finder without the app"):

1. `apps/desktop/macos/scripts/build-dev-host.sh`, then `add` a dev drive (its sample files have a tasks folder, a project and a design). The first time, turn the provider on in System Settings › General › Login Items & Extensions › File Providers.
2. **Sidebar:** the drive's row under Locations shows the otter (the `otterflo.otter` symbol), in the sidebar's tint, at the size of its neighbors' icons. If it shows a blank or generic icon, uncomment the `water.waves` line in `Config/Extension.xcconfig`, build again and look once more; note which one shipped. A sidebar icon can stay cached: removing the drive and adding it again, or `killall Finder`, shows the new one.
3. **Folder glyphs:** in the drive, in icon view and in list view, `Marketing/tasks` and `Marketing/projects/Spring launch/tasks` show the board, `Marketing/projects` and `Marketing/projects/Spring launch` the folder with a tick, `Marketing/Spring campaign` the shapes, each embossed on the folder icon; `Development/Tasks` shows the board too. Plain folders and team folders show none. If no glyph shows at all, check that the built extension holds `badge-*.icns` in `Contents/Resources` and that `lsregister -dump | grep badge.tasks` lists the type; if the types aren't registered from the extension, declaring them in the app's Info.plist too is the next thing to try.
4. **A mark that comes and goes:** `$dev write <domain id> "Sales/Deck/design.json" "{}"` gives `Sales/Deck` the shapes within a few seconds; deleting it from the server folder takes them away.
5. **Locks:** Finder offers no Rename, Move to Trash or editing for `Spring campaign/design.json` and `index.html`, and no Rename or Move to Trash for `Marketing/tasks` and `Marketing/projects` (new files in them work). In Terminal, `mv` or `rm` on them, or an edit saved to `design.json`, comes back within seconds. The artboards, `project.md` and the task files stay editable, and `Spring campaign` itself moves to the Trash with everything in it.
