fn main() {
    // The app's one command, `bridge` (src/bridge.rs), gets an `allow-bridge` permission, which
    // the `web-app` capability (src/lib.rs) grants to the configured Otterflo address only.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["bridge"])),
    )
    .expect("the Tauri build step");
}
