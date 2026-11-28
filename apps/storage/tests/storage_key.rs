//! The storage key's internal routes for Settings › Otterflo Cloud (contracts/object-storage.md):
//! versions without key material, and the key file for a backup, on the service token only.

mod common;

use axum::http::{Method, StatusCode};
use common::*;
use otterflo_storage::encryption::Encryption;
use otterflo_storage::encryption::keys::{self, StorageKey};
use serde_json::Value;

#[tokio::test]
async fn storage_key_versions_and_export() {
    let mut app = TestApp::new().await;

    // Encryption off: no versions, and nothing to export.
    let off = app
        .internal(Method::GET, "/internal/v1/storage-key", Value::Null)
        .await;
    assert_eq!(off.status, StatusCode::OK, "{}", off.text());
    assert_eq!(off.json()["encryption"], "off");
    let none = app
        .internal(Method::POST, "/internal/v1/storage-key/export", Value::Null)
        .await;
    assert_eq!(none.status, StatusCode::CONFLICT);

    let dir = std::env::temp_dir().join(format!("otterflo-storage-key-{}", uuid::Uuid::new_v4()));
    let path = dir.join("storage-key");
    let mut key = StorageKey::generate().unwrap();
    key.rotate().unwrap();
    keys::create(&path, &key).unwrap();
    app.state.encryption = Encryption::On {
        key_file: path.clone(),
    };
    app.router = otterflo_storage::router(app.state.clone());

    let wrong = app
        .send(
            Method::GET,
            "/internal/v1/storage-key",
            Some("nope"),
            None,
            "",
        )
        .await;
    assert_eq!(wrong.status, StatusCode::UNAUTHORIZED);
    let wrong = app
        .send(
            Method::POST,
            "/internal/v1/storage-key/export",
            Some("nope"),
            None,
            "",
        )
        .await;
    assert_eq!(wrong.status, StatusCode::UNAUTHORIZED);

    let listed = app
        .internal(Method::GET, "/internal/v1/storage-key", Value::Null)
        .await;
    assert_eq!(listed.status, StatusCode::OK);
    let body = listed.json();
    assert_eq!(body["encryption"], "on");
    let versions = body["versions"].as_array().unwrap();
    assert_eq!(versions.len(), 2);
    assert_eq!(versions[0]["version"], 2);
    assert_eq!(versions[0]["current"], true);
    assert_eq!(versions[1]["current"], false);
    assert!(versions[0]["madeAt"].as_str().unwrap().contains('T'));
    // No key material in the list.
    let text = key.to_text();
    for line in text
        .lines()
        .filter(|line| line.starts_with("names ") || line.starts_with("key "))
    {
        if let Some(secret) = line.split_whitespace().last() {
            assert!(
                !listed.text().contains(secret),
                "the list holds key material"
            );
        }
    }

    let exported = app
        .internal(Method::POST, "/internal/v1/storage-key/export", Value::Null)
        .await;
    assert_eq!(exported.status, StatusCode::OK);
    assert_eq!(exported.headers.get("cache-control").unwrap(), "no-store");
    assert_eq!(exported.text(), text);
    assert_eq!(StorageKey::parse(&exported.text()).unwrap(), key);

    // A missing file: a plain conflict, never the path's contents.
    std::fs::remove_file(&path).unwrap();
    let missing = app
        .internal(Method::GET, "/internal/v1/storage-key", Value::Null)
        .await;
    assert_eq!(missing.status, StatusCode::CONFLICT);
    std::fs::remove_dir_all(&dir).unwrap();
}
