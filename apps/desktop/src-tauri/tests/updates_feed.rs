//! Updates against a local feed (src/updates.rs; contracts/desktop.md, "Updates"): the updater
//! plugin as the app sets it up, in a mock app, reading a feed and a download from a server on
//! this Mac. Nothing reaches releases.otterflo.com.
//!
//! `fixtures/updates` holds a stand-in release, `Otterflo.app.tar.gz`, signed for version 0.2.0
//! with a throwaway key (`update.key.pub`; `other.key.pub` is a second one). Their private halves
//! were thrown away. To make new ones:
//!
//! ```sh
//! tauri signer generate --ci -p "" -w /tmp/update.key
//! tauri signer sign --app-version 0.2.0 -f /tmp/update.key -p "" Otterflo.app.tar.gz
//! ```
//!
//! The ignored test checks a release's own output (apps/desktop/macos/scripts/release.sh, then
//! apps/desktop/scripts/release-feed.sh) the same way, with the key its update is signed with:
//!
//! ```sh
//! OTTERFLO_RELEASE_DIR=<release.sh's out dir> OTTERFLO_UPDATE_PUBKEY=<the update key> \
//!   cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --test updates_feed -- --ignored
//! ```

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use otterflo_desktop::updates::{self, Source};
use serde_json::{Value, json};
use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use url::Url;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/updates")
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(fixtures().join(name)).unwrap()
}

fn key(name: &str) -> String {
    String::from_utf8(fixture(name)).unwrap().trim().to_string()
}

/// A mock app at `version`, with the updater set up as tauri.conf.json sets it up.
fn app(version: &str, pubkey: &str) -> tauri::App<MockRuntime> {
    let mut context = mock_context(noop_assets());
    let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let mut updater = conf["plugins"]["updater"].clone();
    updater["pubkey"] = json!(pubkey);
    context.config_mut().plugins.0.insert("updater".into(), updater);
    context.package_info_mut().version = version.parse().unwrap();
    mock_builder().plugin(tauri_plugin_updater::Builder::new().build()).build(context).unwrap()
}

/// A feed announcing `version`, for this computer (the Mac's `darwin-aarch64`, or Windows' and
/// Linux's keys: the updater reads the one for where it runs), with the stand-in release and
/// `signature`.
fn feed(base: &str, version: &str, signature: &str) -> Vec<u8> {
    let entry = json!({ "url": format!("{base}/desktop/{version}/Otterflo.app.tar.gz"), "signature": signature });
    let platforms: serde_json::Map<String, serde_json::Value> = ["darwin-aarch64", "windows-x86_64", "windows-aarch64", "linux-x86_64", "linux-aarch64"]
        .into_iter()
        .map(|platform| (platform.to_string(), entry.clone()))
        .collect();
    serde_json::to_vec(&json!({
        "version": version,
        "notes": "Stand-in release",
        "pub_date": "2026-11-29T12:00:00Z",
        "platforms": platforms
    }))
    .unwrap()
}

/// A local feed announcing `version`, with `release` as its download.
async fn local(version: &str, signature: &str, release: Vec<u8>) -> Source {
    let files = Files::default();
    let base = serve(files.clone()).await;
    let mut files = files.lock().await;
    files.insert("/desktop/latest.json".to_string(), feed(&base, version, signature));
    files.insert(format!("/desktop/{version}/Otterflo.app.tar.gz"), release);
    Source { endpoints: Some(vec![Url::parse(&format!("{base}/desktop/latest.json")).unwrap()]), pubkey: None }
}

type Files = Arc<tokio::sync::Mutex<HashMap<String, Vec<u8>>>>;

/// Serves `files` by path on this Mac (filled in after it starts, since the feed names its
/// address); anything else is a 404.
async fn serve(files: Files) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let files = files.clone();
            tokio::spawn(async move {
                let mut request = vec![0u8; 8192];
                let read = socket.read(&mut request).await.unwrap_or(0);
                let head = String::from_utf8_lossy(&request[..read]);
                let path = head.split_whitespace().nth(1).unwrap_or("/").to_string();
                let body = files.lock().await.get(&path).cloned();
                let (status, body) = match body {
                    Some(body) => ("200 OK", body),
                    None => ("404 Not Found", Vec::new()),
                };
                let head = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nContent-Type: application/octet-stream\r\nConnection: close\r\n\r\n", body.len());
                let _ = socket.write_all(head.as_bytes()).await;
                let _ = socket.write_all(&body).await;
            });
        }
    });
    format!("http://{address}")
}

fn signature() -> String {
    String::from_utf8(fixture("Otterflo.app.tar.gz.sig")).unwrap().trim().to_string()
}

#[tokio::test]
async fn a_newer_release_is_found_downloaded_and_checked() {
    let app = app("0.1.0", &key("update.key.pub"));
    let source = local("0.2.0", &signature(), fixture("Otterflo.app.tar.gz")).await;
    let update = updates::find(app.handle(), &source).await.unwrap().expect("0.2.0 is newer than 0.1.0");
    assert_eq!(update.version, "0.2.0");
    assert_eq!(update.current_version, "0.1.0");
    // The feed's entry for this computer (darwin-aarch64 on the Mac).
    assert_eq!(update.download_url.path(), "/desktop/0.2.0/Otterflo.app.tar.gz");
    let bytes = updates::download(&update).await.unwrap();
    assert_eq!(bytes, fixture("Otterflo.app.tar.gz"));
}

#[tokio::test]
async fn the_same_or_an_older_release_is_no_update() {
    let source = local("0.2.0", &signature(), fixture("Otterflo.app.tar.gz")).await;
    assert!(updates::find(app("0.2.0", &key("update.key.pub")).handle(), &source).await.unwrap().is_none());
    assert!(updates::find(app("0.3.1", &key("update.key.pub")).handle(), &source).await.unwrap().is_none());
}

#[tokio::test]
async fn a_feed_that_pairs_a_new_version_with_an_older_build_is_refused() {
    // The download is genuine and validly signed, but for 0.2.0, not the 0.3.0 the feed says.
    let app = app("0.1.0", &key("update.key.pub"));
    let source = local("0.3.0", &signature(), fixture("Otterflo.app.tar.gz")).await;
    let update = updates::find(app.handle(), &source).await.unwrap().unwrap();
    let error = updates::download(&update).await.unwrap_err();
    assert!(matches!(error, tauri_plugin_updater::Error::SignedVersionMismatch { .. }), "{error:?}");
}

#[tokio::test]
async fn a_changed_download_is_refused() {
    let app = app("0.1.0", &key("update.key.pub"));
    let mut changed = fixture("Otterflo.app.tar.gz");
    let last = changed.len() - 1;
    changed[last] ^= 0x01;
    let source = local("0.2.0", &signature(), changed).await;
    let update = updates::find(app.handle(), &source).await.unwrap().unwrap();
    let error = updates::download(&update).await.unwrap_err();
    assert!(matches!(error, tauri_plugin_updater::Error::Minisign(_)), "{error:?}");
}

#[tokio::test]
async fn a_release_signed_with_another_key_is_refused() {
    let app = app("0.1.0", &key("other.key.pub"));
    let source = local("0.2.0", &signature(), fixture("Otterflo.app.tar.gz")).await;
    let update = updates::find(app.handle(), &source).await.unwrap().unwrap();
    let error = updates::download(&update).await.unwrap_err();
    assert!(matches!(error, tauri_plugin_updater::Error::Minisign(_)), "{error:?}");
}

#[tokio::test]
async fn a_feed_that_isnt_there_is_an_error_not_an_update() {
    let app = app("0.1.0", &key("update.key.pub"));
    let base = serve(Files::default()).await;
    let source = Source { endpoints: Some(vec![Url::parse(&format!("{base}/desktop/latest.json")).unwrap()]), pubkey: None };
    assert!(updates::find(app.handle(), &source).await.is_err());
}

#[tokio::test]
async fn the_app_reads_otterflos_feed_with_the_signed_version_required() {
    let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    assert_eq!(conf["plugins"]["updater"]["endpoints"], json!(["https://releases.otterflo.com/desktop/latest.json"]));
    assert_eq!(conf["plugins"]["updater"]["requireSignedVersion"], json!(true));
    // The archive the release makes is the one the updater installs (`bundle.createUpdaterArtifacts`
    // stays off: release-feed.sh signs the archive after release.sh notarized the app in it).
    assert_ne!(conf["bundle"]["createUpdaterArtifacts"], json!(true));
}

/// A release's own feed and download (release.sh's and release-feed.sh's out dir), checked with the update key.
#[tokio::test]
#[ignore = "needs OTTERFLO_RELEASE_DIR and OTTERFLO_UPDATE_PUBKEY: a release's output"]
async fn a_releases_own_feed_checks_out() {
    let dir = PathBuf::from(std::env::var("OTTERFLO_RELEASE_DIR").expect("OTTERFLO_RELEASE_DIR"));
    let pubkey = std::env::var("OTTERFLO_UPDATE_PUBKEY").expect("OTTERFLO_UPDATE_PUBKEY");
    let published: Value = serde_json::from_slice(&std::fs::read(dir.join("desktop/latest.json")).unwrap()).unwrap();
    let version = published["version"].as_str().unwrap().to_string();
    let entry = &published["platforms"]["darwin-aarch64"];
    let url = Url::parse(entry["url"].as_str().unwrap()).unwrap();
    assert_eq!(url.scheme(), "https");
    let download = std::fs::read(dir.join(url.path().trim_start_matches('/'))).expect("the feed's download is in the release");

    // The same feed, pointing at this Mac.
    let files = Files::default();
    let base = serve(files.clone()).await;
    let mut local_feed = published.clone();
    local_feed["platforms"]["darwin-aarch64"]["url"] = json!(format!("{base}{}", url.path()));
    files.lock().await.insert("/desktop/latest.json".into(), serde_json::to_vec(&local_feed).unwrap());
    files.lock().await.insert(url.path().to_string(), download.clone());

    let app = app("0.0.0", &pubkey);
    let source = Source { endpoints: Some(vec![Url::parse(&format!("{base}/desktop/latest.json")).unwrap()]), pubkey: None };
    let update = updates::find(app.handle(), &source).await.unwrap().expect("a release is newer than 0.0.0");
    assert_eq!(update.version, version);
    assert_eq!(updates::download(&update).await.unwrap(), download);
}
