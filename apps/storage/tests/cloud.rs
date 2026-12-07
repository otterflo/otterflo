//! `STORAGE_BACKEND=otterflo-cloud` (`contracts/object-storage.md`, "Otterflo Cloud
//! credentials"), against a fake of the product API's credentials route
//! (`tests/common/fake_api.rs`) and the fake S3: the bucket and keys come from the API,
//! encryption is on by default, the start-up messages, the refresh before expiry, and `503`
//! once the credentials run out.

mod common;

use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;

use axum::http::StatusCode;
use chrono::Utc;
use common::fake_api::{self, FakeApi};
use common::fake_s3::FakeS3;
use common::{Options, TestApp, id, random_bytes};
use otterflo_storage::cloud::Timing;
use otterflo_storage::encryption::Encryption;
use otterflo_storage::store::{self, Purpose, Storage};
use otterflo_storage::{backend::StorageSettings, migrate};
use uuid::Uuid;

/// A folder that is removed when the test ends.
struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("otterflo-cloud-{}", Uuid::new_v4())))
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn in_hours(hours: i64) -> chrono::DateTime<Utc> {
    Utc::now() + chrono::Duration::hours(hours)
}

/// `STORAGE_BACKEND=otterflo-cloud` settings, as the service reads them.
fn cloud(api: &str, key_file: &std::path::Path, token: &str) -> Storage {
    let vars: HashMap<&str, String> = [
        ("STORAGE_BACKEND", "otterflo-cloud".to_string()),
        ("API_INTERNAL_URL", api.to_string()),
        ("SERVICE_TOKEN", token.to_string()),
        (
            "STORAGE_ENCRYPTION_KEY_FILE",
            key_file.display().to_string(),
        ),
    ]
    .into_iter()
    .collect();
    Storage::from_lookup(|name| vars.get(name).cloned()).unwrap()
}

/// Short waits, so the tests don't take minutes.
fn quick(margin: Duration) -> Timing {
    Timing {
        margin,
        retry: Duration::from_millis(200),
        start_wait: Duration::from_secs(1),
        start_retry: Duration::from_millis(100),
    }
}

async fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
    for _ in 0..100 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("timed out waiting until {what}");
}

#[tokio::test]
async fn the_bucket_and_keys_come_from_the_api_and_chunks_are_encrypted() {
    let temp = TempDir::new();
    let (s3, endpoint) = FakeS3::start().await;
    let (api, api_url) =
        FakeApi::start(fake_api::grant(&endpoint, "ins_test", "AK1", in_hours(1))).await;
    let storage = cloud(&api_url, &temp.0.join("storage-key"), fake_api::TOKEN);
    assert!(
        matches!(storage.encryption, Encryption::On { .. }),
        "on by default"
    );
    assert_eq!(storage.describe(), "Otterflo Cloud storage, encrypted");
    let opened = store::open(&storage, Purpose::Serve).await.unwrap();
    assert_eq!(api.calls(), 1);
    assert!(temp.0.join("storage-key").is_file(), "the key is made");
    assert!(
        s3.keys()
            .contains(&"ins_test/otterflo-key-check/1".to_string()),
        "{:?}",
        s3.keys()
    );
    let signed = s3.take_signed();
    assert!(!signed.is_empty());
    assert!(
        signed
            .iter()
            .all(|(key, token)| key == "AK1" && token.as_deref() == Some("session-for-AK1")),
        "{signed:?}"
    );

    let app = TestApp::with(Options {
        objects: Some(opened.objects.clone()),
        ..Options::default()
    })
    .await;
    let root = app.root("Legal").await;
    let data = random_bytes(91, 1_500_000);
    let node = id(&app
        .upload(&app.token(), root, "contract.pdf", None, &data)
        .await["node"]["id"]);
    let read = app
        .get(&format!("/v1/nodes/{node}/content"), &app.token())
        .await;
    assert!(read.body == data, "the file reads back");
    let prefix = format!("ins_test/ws/{}/chunks/", app.workspace_id);
    let stored: Vec<_> = s3
        .keys()
        .into_iter()
        .filter(|k| k.starts_with(&prefix))
        .collect();
    assert!(!stored.is_empty());
    for key in &stored {
        let bytes = s3.object(key).unwrap();
        assert_eq!(&bytes[..4], b"OFE1", "{key}");
        assert!(!bytes.windows(32).any(|w| w == &data[700_000..700_032]));
    }
}

#[tokio::test]
async fn the_start_explains_what_the_api_said() {
    let temp = TempDir::new();
    let key = temp.0.join("storage-key");
    let cases = [
        (
            fake_api::error(403, "service_off", "Storage is off for this server."),
            fake_api::TOKEN,
            "Otterflo Cloud storage isn't available to this server: Storage is off for this \
             server. (service_off). Check Settings › Otterflo Cloud",
        ),
        (
            fake_api::error(401, "instance_revoked", "The account revoked this server."),
            fake_api::TOKEN,
            "The account revoked this server. (instance_revoked). Link the server again",
        ),
        (
            fake_api::grant("http://127.0.0.1:9", "b", "AK", in_hours(1)),
            "wrong-token",
            "refused the storage service's token: SERVICE_TOKEN must match the API's \
             STORAGE_SERVICE_TOKEN",
        ),
        (
            fake_api::error(503, "unavailable", "Otterflo Cloud can't be reached."),
            fake_api::TOKEN,
            "gave no Otterflo Cloud storage credentials in 1 second: the product API answered \
             503: Otterflo Cloud can't be reached.. Is the API running",
        ),
    ];
    for (answer, token, expected) in cases {
        let (_, api_url) = FakeApi::start(answer).await;
        let err = store::open_with(
            &cloud(&api_url, &key, token),
            Purpose::Serve,
            quick(Duration::from_secs(300)),
        )
        .await
        .err()
        .unwrap();
        assert!(err.to_string().contains(expected), "{expected}\n{err:#}");
    }
    // An API without the route: 404, as Nest answers for a route it doesn't have.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let other = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, axum::Router::new()).await });
    let err = store::open_with(
        &cloud(&other, &key, fake_api::TOKEN),
        Purpose::Serve,
        quick(Duration::from_secs(300)),
    )
    .await
    .err()
    .unwrap();
    assert!(
        err.to_string().contains("has no storage-credentials route"),
        "{err:#}"
    );
    // Nothing listening.
    // Port 1: nothing listens there, and it is never handed out to a test's server (they bind
    // port 0, which picks from the ephemeral range). A port bound and dropped here could be, and
    // then a fake S3 answered.
    let closed = "http://127.0.0.1:1".to_string();
    let err = store::open_with(
        &cloud(&closed, &key, fake_api::TOKEN),
        Purpose::Serve,
        quick(Duration::from_secs(300)),
    )
    .await
    .err()
    .unwrap();
    assert!(
        err.to_string().contains(&format!(
            "can't reach {closed}/internal/cloud/storage-credentials"
        )),
        "{err:#}"
    );
    assert!(!key.exists(), "no key is made before the store is reached");
}

#[tokio::test]
async fn the_start_waits_for_the_api() {
    let temp = TempDir::new();
    let (s3, endpoint) = FakeS3::start().await;
    let (api, api_url) = FakeApi::start(fake_api::error(503, "unavailable", "Starting.")).await;
    let storage = cloud(&api_url, &temp.0.join("storage-key"), fake_api::TOKEN);
    let mut timing = quick(Duration::from_secs(300));
    timing.start_wait = Duration::from_secs(10);
    let opening =
        tokio::spawn(async move { store::open_with(&storage, Purpose::Serve, timing).await });
    wait_until("the API was asked twice", || api.calls() >= 2).await;
    api.answer(fake_api::grant(&endpoint, "ins_test", "AK1", in_hours(1)));
    opening.await.unwrap().unwrap();
    assert!(!s3.keys().is_empty());
}

#[tokio::test]
async fn credentials_are_refreshed_before_they_expire() {
    let temp = TempDir::new();
    let (s3, endpoint) = FakeS3::start().await;
    // Expiring in the margin plus a second: the next ask is a second away.
    let margin = Duration::from_secs(300);
    let expires = Utc::now() + chrono::Duration::seconds(301);
    let (api, api_url) =
        FakeApi::start(fake_api::grant(&endpoint, "ins_test", "AK1", expires)).await;
    let storage = cloud(&api_url, &temp.0.join("storage-key"), fake_api::TOKEN);
    let opened = store::open_with(&storage, Purpose::Serve, quick(margin))
        .await
        .unwrap();
    api.answer(fake_api::grant(&endpoint, "ins_test", "AK2", in_hours(1)));
    let credentials = opened.cloud.clone().unwrap();
    wait_until("the credentials were refreshed", || {
        credentials.grant().access_key_id() == "AK2"
    })
    .await;
    assert_eq!(api.calls(), 2);
    s3.take_signed();
    let app = TestApp::with(Options {
        objects: Some(opened.objects.clone()),
        ..Options::default()
    })
    .await;
    let root = app.root("Ops").await;
    app.upload(
        &app.token(),
        root,
        "runbook.pdf",
        None,
        &random_bytes(92, 200_000),
    )
    .await;
    let signed = s3.take_signed();
    assert!(!signed.is_empty());
    assert!(signed.iter().all(|(key, _)| key == "AK2"), "{signed:?}");

    // Another bucket in a later answer isn't used: the store keeps the one it started with.
    api.answer(fake_api::grant(&endpoint, "ins_other", "AK3", in_hours(1)));
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(credentials.grant().bucket, "ins_test");
}

#[tokio::test]
async fn when_the_api_is_down_the_keys_last_until_they_expire_then_requests_get_503() {
    let temp = TempDir::new();
    let (_s3, endpoint) = FakeS3::start().await;
    // Inside the margin already: the refresh runs every retry.
    let expires = Utc::now() + chrono::Duration::seconds(3);
    let (api, api_url) =
        FakeApi::start(fake_api::grant(&endpoint, "ins_test", "AK1", expires)).await;
    let storage = cloud(&api_url, &temp.0.join("storage-key"), fake_api::TOKEN);
    let opened = store::open_with(&storage, Purpose::Serve, quick(Duration::from_secs(300)))
        .await
        .unwrap();
    api.answer(fake_api::error(
        503,
        "unavailable",
        "Otterflo Cloud can't be reached.",
    ));
    let app = TestApp::with(Options {
        objects: Some(opened.objects.clone()),
        ..Options::default()
    })
    .await;
    let root = app.root("Ops").await;
    let data = random_bytes(93, 200_000);
    let node = id(&app
        .upload(&app.token(), root, "runbook.pdf", None, &data)
        .await["node"]["id"]);
    let calls = api.calls();
    wait_until("the refresh was tried again", || api.calls() > calls + 1).await;
    // Still the old keys: reads work.
    let read = app
        .get(&format!("/v1/nodes/{node}/content"), &app.token())
        .await;
    assert_eq!(read.status, StatusCode::OK);

    // Past the expiry: 503, in plain words.
    let wait = (expires - Utc::now()).to_std().unwrap_or_default() + Duration::from_millis(200);
    tokio::time::sleep(wait).await;
    let upload = app
        .upload_raw(
            &app.token(),
            root,
            "second.pdf",
            None,
            &random_bytes(94, 200_000),
        )
        .await;
    assert_eq!(
        upload.status,
        StatusCode::SERVICE_UNAVAILABLE,
        "{}",
        upload.text()
    );
    assert!(
        upload
            .text()
            .contains("Otterflo Cloud storage can't be reached"),
        "{}",
        upload.text()
    );

    // The API is back: so is storage.
    api.answer(fake_api::grant(&endpoint, "ins_test", "AK4", in_hours(1)));
    let credentials = opened.cloud.clone().unwrap();
    wait_until("new credentials came", || {
        credentials.grant().access_key_id() == "AK4"
    })
    .await;
    let read = app
        .get(&format!("/v1/nodes/{node}/content"), &app.token())
        .await;
    assert!(read.body == data);
}

#[tokio::test]
async fn migrates_into_otterflo_cloud_and_out_again() {
    let temp = TempDir::new();
    let (s3, endpoint) = FakeS3::start().await;
    let (_api, api_url) =
        FakeApi::start(fake_api::grant(&endpoint, "ins_test", "AK1", in_hours(1))).await;
    let local = Storage::plain(StorageSettings::Local {
        dir: temp.0.join("local"),
    });
    let opened = store::open(&local, Purpose::Serve).await.unwrap();
    let app = TestApp::with(Options {
        objects: Some(opened.objects.clone()),
        ..Options::default()
    })
    .await;
    let root = app.root("Design").await;
    let data = random_bytes(95, 2 * 1024 * 1024);
    let node = id(&app
        .upload(&app.token(), root, "poster.ai", None, &data)
        .await["node"]["id"]);
    let options = migrate::Options {
        workspaces: vec![app.workspace_id],
        ..migrate::Options::default()
    };

    // In: encrypted on the way, with a key made for it.
    let into = cloud(&api_url, &temp.0.join("cloud-key"), fake_api::TOKEN);
    let report = migrate::run(&local, &into, &options, None, |_| {})
        .await
        .unwrap();
    assert!(report.ok(), "{report:?}");
    assert!(
        report.copied >= 1 && report.verified == report.copied,
        "{report:?}"
    );
    let prefix = format!("ins_test/ws/{}/chunks/", app.workspace_id);
    let stored: Vec<_> = s3
        .keys()
        .into_iter()
        .filter(|k| k.starts_with(&prefix))
        .collect();
    assert_eq!(stored.len() as u64, report.copied);
    assert!(
        stored
            .iter()
            .all(|k| &s3.object(k).unwrap()[..4] == b"OFE1")
    );

    // Out: listed from the storage schema, decrypted.
    let out = Storage::plain(StorageSettings::Local {
        dir: temp.0.join("out"),
    });
    let report = migrate::run(&into, &out, &options, Some(&app.db.pool), |_| {})
        .await
        .unwrap();
    assert!(report.ok(), "{report:?}");
    let back = store::open(&out, Purpose::Serve).await.unwrap();
    let mut app = app;
    let mut state = app.state.clone();
    state.objects = back.objects.clone();
    app.router = otterflo_storage::router(state);
    let read = app
        .get(&format!("/v1/nodes/{node}/content"), &app.token())
        .await;
    assert!(read.body == data, "the file reads back from the copy");
}
