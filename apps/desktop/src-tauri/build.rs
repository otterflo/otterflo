fn main() {
    // The app's one command, `bridge` (src/bridge.rs), gets an `allow-bridge` permission, which
    // the `web-app` capability (src/lib.rs) grants to the configured Otterflo address only.
    let mut attributes = tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["bridge"]));
    // Windows: our own manifest, in the app and in every test binary (Tauri's goes in the app
    // only, and a test binary without common controls 6 doesn't start).
    let windows_msvc = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    if windows_msvc {
        attributes = attributes.windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
    tauri_build::try_build(attributes).expect("the Tauri build step");
}
